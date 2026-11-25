import { DiscordApiError, PolicyError } from "./errors.js"
import { assertGuildOverviewNotAborted, canonicalGuildOverviewId, GuildOverviewEvidenceError } from "./guild-overview.js"
import { validCandidateLabel, CANDIDATE_LIMITS } from "./guild-resource-candidates.js"
import { throwGlobalResourceReadError, groupActiveMetadata, snapshotThreadDiscoveryRow, type ActiveMetadataReadClient, type ActiveThreadMetadataObservation, type ActiveThreadMetadataParent, type ActiveThreadMetadataReason, type ActiveThreadMetadataRequest, type ActiveThreadMetadataRow } from "./thread-discovery.js"
import { isDeepStrictEqual, types as utilTypes } from "node:util"
import { DISCORD_CHANNEL_FLAGS, DISCORD_CHANNEL_TYPES, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import { projectApplicationPrivilegedIntents } from "./application-posture.js"
import { DiscordClient } from "./discord-client.js"
import { evaluatePrincipalPermissions, type DiscordPermissionName } from "./permissions.js"
import { exactIsoTimestampInstant } from "./exact-iso-timestamp.js"
import type { ScopePolicy } from "./policy.js"
import type { DiscordApplication, DiscordChannel, DiscordGuildMember, DiscordRole, RequestOptions } from "./types.js"
import { ThreadDiscoveryEvidenceError, THREAD_DISCOVERY_LIMITS, captureThreadDiscoveryValue, captureThreadDiscoveryRequestOptions, canonicalThreadDiscoveryId, normalizeListThreadsRequest, normalizeSearchThreadsRequest, assertThreadDiscoveryContinuation, threadArchiveNativeQuery, threadSearchNativeQuery, parseThreadDiscoveryMetadataPage, parseThreadSearchResponse, projectThreadDiscoveryPage, projectThreadSearchPage, assertThreadDiscoveryOutputSize, type ListThreadsRequest, type SearchThreadsRequest, type NormalizedListThreadsRequest, type NormalizedSearchThreadsRequest, type ThreadDiscoveryRow, type ThreadDiscoveryPage, type ThreadSearchPage, type ThreadSearchNotReadyPage } from "./thread-discovery.js"
export { normalizeListThreadsRequest, normalizeSearchThreadsRequest } from "./thread-discovery.js"
export type ListThreadDiscoveryRequest = ListThreadsRequest
export type SearchThreadDiscoveryRequest = SearchThreadsRequest
export interface ThreadDiscoveryServiceClient extends Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getGuild" | "getGuildMember" | "getGuildRoles"> {
  getChannelForThreadDiscovery?: (channelId: string, options?: RequestOptions) => Promise<unknown>
  getActiveThreadsForDiscovery?: (guildId: string, options?: RequestOptions) => Promise<unknown>
  getArchivedThreadsForDiscovery?: (channelId: string, query: ReturnType<typeof threadArchiveNativeQuery>, options?: RequestOptions) => Promise<unknown>
  searchThreadsForDiscovery?: (channelId: string, query: ReturnType<typeof threadSearchNativeQuery>, options?: RequestOptions) => Promise<{ status: 200 | 202; body: unknown }>
  getThreadMembershipForDiscovery?: (threadId: string, botId: string, options?: RequestOptions) => Promise<unknown>
}
export interface ThreadDiscoveryServiceOptions { client: ThreadDiscoveryServiceClient; policy: Pick<ScopePolicy, "assertThreadDiscoveryAllowed" | "assertChannelReadable" | "channelIdReadable">; expectedApplicationId?: string; expectedBotId?: string }
interface Common { mode: "list" | "search"; application: { id: string; botId: string }; guildId: string; channel: { id: string; name: string; type: 0 | 5 | 15 | 16 }; messageContentIntent: "enabled" | "disabled" | "unknown"; authorization: { refreshed: true; scopeDiscarded: number; privateMembershipUnverified: number; membershipProofReads: number; membershipProofBound: number; membershipProofBoundReached: boolean; withheldRawObservations: number; duplicateObservationCount: number; conflictingObservationGroups: number; partialReasons: readonly ("scope-filtered" | "private-membership-unverified" | "membership-proof-bound" | "conflicting-observations")[] }; schemaVersion: number }
export interface ThreadDiscoveryListResult extends Common { mode: "list"; page: ThreadDiscoveryPage; status: "ok" | "partial" }
export interface ThreadDiscoverySearchResult extends Common { mode: "search"; page: ThreadSearchPage | ThreadSearchNotReadyPage; status: "ok" | "partial" | "index-not-ready" }
type Reason = "unavailable" | "authority" | "content-intent" | "output-limit" | "cursor-context"
const REASONS: readonly Reason[] = Object.freeze(["unavailable", "authority", "content-intent", "output-limit", "cursor-context"])
export class ThreadDiscoveryReadEvidenceError extends Error { readonly reasonCode: Reason; constructor(reason: Reason = "unavailable") { const safe = REASONS.includes(reason) ? reason : "unavailable"; super(`Discord thread discovery evidence is unavailable: ${safe}`); this.name = "ThreadDiscoveryReadEvidenceError"; this.reasonCode = safe } }
function fail(reason: Reason = "unavailable"): never { throw new ThreadDiscoveryReadEvidenceError(reason) }
function sanitized(error: unknown): ThreadDiscoveryReadEvidenceError { if (error && typeof error === "object" && !utilTypes.isProxy(error) && Object.getPrototypeOf(error) === ThreadDiscoveryReadEvidenceError.prototype) { const p = Object.getOwnPropertyDescriptor(error, "reasonCode"); if (p && "value" in p && REASONS.includes(p.value as Reason)) return new ThreadDiscoveryReadEvidenceError(p.value as Reason) } if (error && typeof error === "object" && !utilTypes.isProxy(error) && Object.getPrototypeOf(error) === ThreadDiscoveryEvidenceError.prototype) { const p = Object.getOwnPropertyDescriptor(error, "reasonCode"); if (p && "value" in p && (p.value === "cursor-context" || p.value === "output-limit")) return new ThreadDiscoveryReadEvidenceError(p.value) } return new ThreadDiscoveryReadEvidenceError() }
type Data = Record<string, unknown>
function data(value: unknown): Data { if (!value || typeof value !== "object" || Array.isArray(value)) fail(); return value as Data }
function own(row: Data, key: string): unknown { if (!Object.hasOwn(row, key)) fail(); return row[key] }
function unsigned(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) fail(); return value }
function bits(value: unknown): string { if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,19})$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail(); return value }
const NATIVE_DATE = Date
const NATIVE_NOW = Date.now
const ABORT = AbortSignal.prototype.throwIfAborted
const PARENTS = new Set<number>([DISCORD_CHANNEL_TYPES.text, DISCORD_CHANNEL_TYPES.announcement, DISCORD_CHANNEL_TYPES.forum, DISCORD_CHANNEL_TYPES.media])
const THREADS = new Set<number>([DISCORD_CHANNEL_TYPES.announcementThread, DISCORD_CHANNEL_TYPES.publicThread, DISCORD_CHANNEL_TYPES.privateThread])
const REQUIRED: readonly DiscordPermissionName[] = Object.freeze(["VIEW_CHANNEL", "READ_MESSAGE_HISTORY"])
function abort(options: RequestOptions): void { if (options.signal) ABORT.call(options.signal) }
type Request = NormalizedListThreadsRequest | NormalizedSearchThreadsRequest
interface Anchor { parent: DiscordChannel & { name: string; type: 0 | 5 | 15 | 16 }; messageContentIntent: Common["messageContentIntent"]; manageThreads: boolean }
interface Filter { candidateIds: Set<string>; memberIds: Set<string>; membershipProofReads: number; membershipProofBoundReached: boolean }
export { throwGlobalResourceReadError } from "./thread-discovery.js"
function activePort<T extends object, K extends keyof T>(owner: T, key: K): NonNullable<T[K]> {
  let proto: object | null = owner
  for (let depth = 0; proto && depth < 16; depth++) {
    if (utilTypes.isProxy(proto)) break
    const descriptor = Object.getOwnPropertyDescriptor(proto, key)
    if (descriptor) {
      if (typeof descriptor.value !== "function" || utilTypes.isProxy(descriptor.value)) break
      return Function.prototype.bind.call(descriptor.value, owner)
    }
    proto = Object.getPrototypeOf(proto) as object | null
  }
  throw new Error("Discord active thread metadata requires complete selected client support")
}

export class ThreadDiscoveryService {
  #activeClient?: ActiveMetadataReadClient
  readonly #client: ThreadDiscoveryServiceClient; readonly #policy: ThreadDiscoveryServiceOptions["policy"]; readonly #applicationId: string | undefined; readonly #botId: string | undefined
  constructor(options: ThreadDiscoveryServiceOptions) { this.#client = options.client; this.#policy = options.policy; this.#applicationId = options.expectedApplicationId; this.#botId = options.expectedBotId }
  #pins(applicationId: string, botId: string): void { if (canonicalThreadDiscoveryId(applicationId) !== canonicalThreadDiscoveryId(this.#applicationId) || canonicalThreadDiscoveryId(botId) !== canonicalThreadDiscoveryId(this.#botId)) fail("authority") }
  #local(request: Request): void { if (this.#policy.assertThreadDiscoveryAllowed({ id: request.channelId, guild_id: request.guildId, type: DISCORD_CHANNEL_TYPES.text }, request.mode) !== request.guildId) fail("authority") }
  async #read<T>(fn: () => Promise<T>, options: RequestOptions): Promise<T> { abort(options); const value = captureThreadDiscoveryValue(await fn()); abort(options); return value }
  async #parentRead(channelId: string, options: RequestOptions, client: ThreadDiscoveryServiceClient | ActiveMetadataReadClient = this.#client): Promise<unknown> { const value = await this.#read(() => client.getChannelForThreadDiscovery!(channelId, options), options); if (Buffer.byteLength(JSON.stringify(value), "utf8") > THREAD_DISCOVERY_LIMITS.parentResponseBytes) fail(); return value }
  async #searchRead(fn: () => Promise<{ status: 200 | 202; body: unknown }>, options: RequestOptions): Promise<{ status: 200 | 202; body: unknown }> {
    abort(options); const raw = await fn()
    if (!raw || typeof raw !== "object" || utilTypes.isProxy(raw) || Array.isArray(raw) || Object.getPrototypeOf(raw) !== Object.prototype && Object.getPrototypeOf(raw) !== null) fail()
    const keys = Reflect.ownKeys(raw), status = Object.getOwnPropertyDescriptor(raw, "status"), body = Object.getOwnPropertyDescriptor(raw, "body")
    if (keys.length !== 2 || keys.some(key => key !== "status" && key !== "body") || !status || !("value" in status) || !status.enumerable || status.value !== 200 && status.value !== 202 || !body || !("value" in body) || !body.enumerable) fail()
    const captured = captureThreadDiscoveryValue(body.value); abort(options); return Object.freeze({ status: status.value, body: captured })
  }
  async #anchorIdentity(applicationId: string, botId: string, options: RequestOptions, client: ThreadDiscoveryServiceClient | ActiveMetadataReadClient) {
    if (!client.getChannelForThreadDiscovery) fail()
    const application = data(await this.#read(() => client.getCurrentApplication(options), options)), user = data(await this.#read(() => client.getCurrentUser(options), options)), applicationBot = data(own(application, "bot"))
    for (const u of [user, applicationBot]) if (canonicalThreadDiscoveryId(own(u, "id")) !== botId || own(u, "bot") !== true || Object.hasOwn(u, "system") && u.system !== false) fail("authority")
    if (canonicalThreadDiscoveryId(own(application, "id")) !== applicationId) fail("authority")
    const messageContentIntent = projectApplicationPrivilegedIntents(application as unknown as DiscordApplication).messageContent
    return messageContentIntent
  }
  async #anchor(applicationId: string, botId: string, request: Request, options: RequestOptions, active = false): Promise<Anchor> {
    this.#pins(applicationId, botId); abort(options); this.#local(request)
    let messageContentIntent: Anchor["messageContentIntent"]
    const client = active ? this.#activeClient! : this.#client
    try { messageContentIntent = await this.#anchorIdentity(applicationId, botId, options, client) }
    catch (error) {
      if (!active) throw error
      throwGlobalResourceReadError(error, options)
      throw new PolicyError("Discord active thread pinned identity could not be verified")
    }
    if (request.mode === "search" && request.includeStarterMessages && messageContentIntent !== "enabled") fail("content-intent")
    const reads = [
      () => this.#read(() => client.getGuild(request.guildId, options), options),
      () => this.#read(() => client.getGuildMember(request.guildId, botId, options), options),
      () => this.#read(() => client.getGuildRoles(request.guildId, options), options),
      () => this.#parentRead(request.channelId, options, client),
    ] as const
    const [rawGuild, rawMember, rawRoles, rawParent] = active
      ? [await reads[0](), await reads[1](), await reads[2](), await reads[3]()]
      : await Promise.all(reads.map(read => read()))
    const guild = data(rawGuild), ownerId = canonicalThreadDiscoveryId(own(guild, "owner_id")); if (canonicalThreadDiscoveryId(own(guild, "id")) !== request.guildId) fail("authority")
    if (!Array.isArray(rawRoles) || rawRoles.length < 1 || rawRoles.length > DISCORD_LIMITS.guildRoles) fail()
    const roleIds = new Set<string>(), roles = rawRoles.map(value => { const role = data(value), id = canonicalThreadDiscoveryId(own(role, "id")); if (roleIds.has(id)) fail(); roleIds.add(id); unsigned(own(role, "position")); bits(own(role, "permissions")); return role as unknown as DiscordRole })
    if (!roleIds.has(request.guildId)) fail()
    const member = data(rawMember), memberUser = data(own(member, "user")), memberRoles = own(member, "roles")
    if (canonicalThreadDiscoveryId(own(memberUser, "id")) !== botId || own(memberUser, "bot") !== true || Object.hasOwn(memberUser, "system") && memberUser.system !== false || Object.hasOwn(member, "guild_id") && canonicalThreadDiscoveryId(member.guild_id) !== request.guildId || !Array.isArray(memberRoles) || memberRoles.length > DISCORD_LIMITS.guildRoles || new Set(memberRoles).size !== memberRoles.length || memberRoles.some(id => !roleIds.has(canonicalThreadDiscoveryId(id)) || id === request.guildId)) fail("authority")
    if (Object.hasOwn(member, "pending") && typeof member.pending !== "boolean") fail("authority")
    let timeoutKnown = Object.hasOwn(member, "communication_disabled_until") && member.communication_disabled_until === null, timeoutInstant: bigint | null = null
    if (Object.hasOwn(member, "communication_disabled_until") && member.communication_disabled_until !== null) { try { timeoutInstant = exactIsoTimestampInstant(member.communication_disabled_until); timeoutKnown = true } catch {} }
    const permissionMember = timeoutKnown ? member : { ...member, communication_disabled_until: null }, now = NATIVE_NOW()
    const parent = data(rawParent), type = own(parent, "type"), overwrites = own(parent, "permission_overwrites")
    if (canonicalThreadDiscoveryId(own(parent, "id")) !== request.channelId || canonicalThreadDiscoveryId(own(parent, "guild_id")) !== request.guildId || typeof type !== "number" || !PARENTS.has(type) || typeof own(parent, "name") !== "string" || (BigInt(unsigned(own(parent, "flags"))) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n || !Array.isArray(overwrites) || overwrites.length > DISCORD_LIMITS.channelPermissionOverwrites) fail("authority")
    const seen = new Set<string>(); for (const value of overwrites) { const row = data(value), id = canonicalThreadDiscoveryId(own(row, "id")), kind = own(row, "type"), allow = bits(own(row, "allow")), deny = bits(own(row, "deny")); if (Object.keys(row).length !== 4 || kind !== 0 && kind !== 1 || kind === 0 && !roleIds.has(id) || seen.has(`${kind}:${id}`) || (BigInt(allow) & BigInt(deny)) !== 0n) fail(); seen.add(`${kind}:${id}`) }
    if (this.#policy.assertThreadDiscoveryAllowed(parent as unknown as DiscordChannel, request.mode) !== request.guildId) fail("authority")
    if (request.mode === "list" && request.visibility !== "public" && type !== DISCORD_CHANNEL_TYPES.text) fail("authority")
    const p = evaluatePrincipalPermissions({ guildId: request.guildId, guildOwnerId: ownerId, roles, subject: { id: botId, kind: "member", member: permissionMember as unknown as DiscordGuildMember }, now: new NATIVE_DATE(now), channel: parent as unknown as DiscordChannel, permissionChannel: parent as unknown as DiscordChannel, requestedPermissions: [...REQUIRED, "MANAGE_THREADS"] })
    if (p.confidence !== "complete" || p.unknownPermissionBits !== "0" || REQUIRED.some(name => !p.effectivePermissionNames.includes(name) || p.ineffectivePermissions.includes(name))) fail("authority")
    const manageThreads = timeoutKnown && (timeoutInstant === null || timeoutInstant <= BigInt(now) * 1_000_000n || p.administrator || p.guildOwner) && p.effectivePermissionNames.includes("MANAGE_THREADS") && !p.ineffectivePermissions.includes("MANAGE_THREADS")
    if (request.mode === "list" && request.visibility === "private" && !manageThreads) fail("authority")
    return { parent: parent as unknown as Anchor["parent"], messageContentIntent, manageThreads }
  }
  #readable(row: ThreadDiscoveryRow, request: Request): boolean { if (!this.#policy.channelIdReadable(row.raw.id, THREADS.has(row.raw.type) ? row.raw.parent_id : undefined)) return false; try { return this.#policy.assertChannelReadable(row.raw as DiscordChannel) === request.guildId } catch { return false } }
  #groups(rows: readonly ThreadDiscoveryRow[]): Map<string, ThreadDiscoveryRow[]> { const groups = new Map<string, ThreadDiscoveryRow[]>(); for (const row of rows) { const group = groups.get(row.raw.id); if (group) group.push(row); else groups.set(row.raw.id, [row]) }; return groups }
  async #filter(rows: readonly ThreadDiscoveryRow[], anchor: Anchor, request: Request, botId: string, options: RequestOptions): Promise<Filter> {
    const candidateIds = new Set<string>(), memberIds = new Set<string>(); let membershipProofReads = 0, membershipProofBoundReached = false
    for (const [id, group] of this.#groups(rows)) { if (!group.every(row => this.#readable(row, request))) continue; candidateIds.add(id)
      if (!group.some(row => row.raw.type === DISCORD_CHANNEL_TYPES.privateThread) || anchor.manageThreads) continue
      if (membershipProofReads >= THREAD_DISCOVERY_LIMITS.membershipProofs) { membershipProofBoundReached = true; continue }
      if (!this.#client.getThreadMembershipForDiscovery) continue
      membershipProofReads++
      try { const member = data(await this.#read(() => this.#client.getThreadMembershipForDiscovery!(id, botId, options), options)); if (canonicalThreadDiscoveryId(own(member, "id")) !== id || canonicalThreadDiscoveryId(own(member, "user_id")) !== botId || typeof own(member, "join_timestamp") !== "string") continue; exactIsoTimestampInstant(member.join_timestamp); unsigned(own(member, "flags")); memberIds.add(id) } catch { abort(options) }
    }
    return { candidateIds, memberIds, membershipProofReads, membershipProofBoundReached }
  }
  #final(rows: readonly ThreadDiscoveryRow[], filter: Filter, after: Anchor, request: Request): { ids: string[]; authorization: Common["authorization"]; partial: boolean } {
    const ids: string[] = []; let scopeDiscarded = 0, privateMembershipUnverified = 0, withheldRawObservations = 0, duplicateObservationCount = 0, conflictingObservationGroups = 0, partial = false
    for (const [id, group] of this.#groups(rows)) { duplicateObservationCount += group.length - 1; if (group.some(row => !isDeepStrictEqual(row.raw, group[0]!.raw) || !isDeepStrictEqual(row.view, group[0]!.view))) { conflictingObservationGroups++; partial = true }; if (!filter.candidateIds.has(id) || !group.every(row => this.#readable(row, request))) { scopeDiscarded++; withheldRawObservations += group.length; continue }; if (group.some(row => row.raw.type === DISCORD_CHANNEL_TYPES.privateThread) && !after.manageThreads && !filter.memberIds.has(id)) { privateMembershipUnverified++; withheldRawObservations += group.length; continue }; ids.push(id); if (group.some(row => !row.view.completeSupportedProjection)) partial = true }
    return { ids, authorization: { refreshed: true, scopeDiscarded, privateMembershipUnverified, membershipProofReads: filter.membershipProofReads, membershipProofBound: THREAD_DISCOVERY_LIMITS.membershipProofs, membershipProofBoundReached: filter.membershipProofBoundReached, withheldRawObservations, duplicateObservationCount, conflictingObservationGroups, partialReasons: [...(scopeDiscarded ? ["scope-filtered" as const] : []), ...(privateMembershipUnverified ? ["private-membership-unverified" as const] : []), ...(filter.membershipProofBoundReached ? ["membership-proof-bound" as const] : []), ...(conflictingObservationGroups ? ["conflicting-observations" as const] : [])] }, partial: partial || scopeDiscarded > 0 || privateMembershipUnverified > 0 }
  }
  #common(applicationId: string, botId: string, request: Request, anchor: Anchor, authorization: Common["authorization"]): Common { return { mode: request.mode, application: { id: applicationId, botId }, guildId: request.guildId, channel: { id: request.channelId, name: anchor.parent.name, type: anchor.parent.type }, messageContentIntent: anchor.messageContentIntent, authorization, schemaVersion: SCHEMA_VERSION } }
  #output<T>(value: T, options: RequestOptions): T { try { assertThreadDiscoveryOutputSize(value) } catch { fail("output-limit") }; abort(options); return value }
  prepareActiveMetadata(): ThreadDiscoveryService {
    if (this.#activeClient) return this
    const client = !utilTypes.isProxy(this.#client) && this.#client instanceof DiscordClient
      ? activePort(this.#client, "prepareActiveMetadataClient")()
      : this.#client
    const policy = this.#policy
    const captured: ActiveMetadataReadClient = {
      getCurrentApplication: activePort(client, "getCurrentApplication"),
      getCurrentUser: activePort(client, "getCurrentUser"),
      getGuild: activePort(client, "getGuild"),
      getGuildMember: activePort(client, "getGuildMember"),
      getGuildRoles: activePort(client, "getGuildRoles"),
      getChannelForThreadDiscovery: activePort(client, "getChannelForThreadDiscovery"),
      getActiveThreadsForDiscovery: activePort(client, "getActiveThreadsForDiscovery"),
      getThreadMembershipForDiscovery: activePort(client, "getThreadMembershipForDiscovery"),
    }
    const prepared = new ThreadDiscoveryService({
      client: this.#client,
      policy: {
        assertThreadDiscoveryAllowed: activePort(policy, "assertThreadDiscoveryAllowed"),
        channelIdReadable: activePort(policy, "channelIdReadable"),
        assertChannelReadable: activePort(policy, "assertChannelReadable"),
      },
      ...(this.#applicationId ? { expectedApplicationId: this.#applicationId } : {}),
      ...(this.#botId ? { expectedBotId: this.#botId } : {}),
    })
    prepared.#activeClient = captured
    return prepared
  }

  async observeActiveMetadata(
    applicationId: string,
    botUserId: string,
    raw: ActiveThreadMetadataRequest,
    supplied: RequestOptions = {},
  ): Promise<ActiveThreadMetadataObservation> {
    return this.prepareActiveMetadata().#observeActive(applicationId, botUserId, raw, supplied)
  }

  async #observeActive(
    applicationId: string,
    botUserId: string,
    raw: ActiveThreadMetadataRequest,
    supplied: RequestOptions,
  ): Promise<ActiveThreadMetadataObservation> {
    const options = captureThreadDiscoveryRequestOptions(supplied)
    const input = data(captureThreadDiscoveryValue(raw))
    const guildId = canonicalGuildOverviewId(own(input, "guildId"))
    const ids = own(input, "parentChannelIds")
    if (
      Object.keys(input).length !== 2 || !Array.isArray(ids) || !ids.length ||
      ids.length > CANDIDATE_LIMITS.parents || new Set(ids).size !== ids.length
    ) fail()
    const requests = ids.map((id) =>
      normalizeListThreadsRequest({ guildId, channelId: canonicalGuildOverviewId(id) })
    )
    this.#pins(applicationId, botUserId)
    const witnesses: ThreadDiscoveryRow["raw"][] = []
    const parentTypes = new Map<string, number>()
    const readable = (row: ThreadDiscoveryRow["raw"]) =>
      this.#policy.channelIdReadable(row.id, THREADS.has(row.type) ? row.parent_id : undefined) &&
      this.#policy.assertChannelReadable(row as DiscordChannel) === guildId
    const assertCurrent = () => {
      assertGuildOverviewNotAborted(options)
      try {
        for (const request of requests) {
          const type = parentTypes.get(request.channelId) ?? DISCORD_CHANNEL_TYPES.text
          if (
            this.#policy.assertThreadDiscoveryAllowed(
              { id: request.channelId, guild_id: guildId, type },
              "list",
            ) !== guildId
          ) fail("authority")
        }
        if (witnesses.every(readable)) return
      } catch { /* Local policy errors can contain private fields */ }
      throw new PolicyError("Discord active thread read scope could not be verified")
    }
    const parents = requests.map(({ channelId }): ActiveThreadMetadataParent => ({
      parentChannelId: channelId,
      status: "observed",
      rows: [],
      observedCount: 0,
      withheldCount: 0,
      membershipProofReads: 0,
      reasons: [],
    }))
    const sections = new Map(parents.map((p) => [p.parentChannelId, p]))
    const unavailable = (p: ActiveThreadMetadataParent, reason: ActiveThreadMetadataReason) => {
      Object.assign(p, {
        status: "unavailable",
        rows: [],
        observedCount: null,
        withheldCount: null,
        reasons: [reason],
      })
    }
    const failure = (error: unknown) => {
      throwGlobalResourceReadError(error, options)
      assertCurrent()
      return error && typeof error === "object" && !utilTypes.isProxy(error) &&
          [
            ThreadDiscoveryReadEvidenceError.prototype,
            ThreadDiscoveryEvidenceError.prototype,
            GuildOverviewEvidenceError.prototype,
          ].includes(Object.getPrototypeOf(error))
        ? "invalid-evidence"
        : "provider-unavailable"
    }
    const partial = (p: ActiveThreadMetadataParent, reason: ActiveThreadMetadataReason, count = true) => {
      p.status = "partial"
      if (!p.reasons.includes(reason)) p.reasons.push(reason)
      if (count) p.withheldCount!++
    }
    assertCurrent()
    const before = new Map<string, Anchor>()
    for (const request of requests) {
      try {
        const anchor = await this.#anchor(applicationId, botUserId, request, options, true)
        before.set(request.channelId, anchor)
        parentTypes.set(request.channelId, anchor.parent.type)
      } catch (error) {
        unavailable(sections.get(request.channelId)!, failure(error))
      }
      assertCurrent()
    }
    let groups: ReturnType<typeof groupActiveMetadata> = []
    if (before.size) {
      try {
        groups = groupActiveMetadata(
          await this.#activeClient!.getActiveThreadsForDiscovery(guildId, options),
          guildId,
        )
      } catch (error) {
        const reason = failure(error)
        for (const id of before.keys()) unavailable(sections.get(id)!, reason)
      }
      assertCurrent()
    }
    let proofReads = 0
    const managedOnly = new Set<string>()
    for (const group of groups) {
      const first = group[0]!
      const parentIds = new Set(group.map((r) => r.identity.parent_id))
      const groupReadable = group.every(({ identity }) => {
        if (!before.has(identity.parent_id)) return false
        try {
          return readable(identity)
        } catch {
          return false
        }
      })
      for (const parentId of parentIds) {
        const section = sections.get(parentId), anchor = before.get(parentId)
        if (!anchor || !section || section.status === "unavailable") continue
        const local = group.filter((row) => row.identity.parent_id === parentId)
        try {
          const rows = local.map((row) => snapshotThreadDiscoveryRow(row.data, { guildId, channelId: parentId }))
          if (
            rows.some(({ view }) =>
              view.metadata.state === "reported" && view.metadata.value.archived.state === "reported" &&
              view.metadata.value.archived.value
            )
          ) {
            unavailable(section, "invalid-evidence")
            continue
          }
          if (!groupReadable) {
            partial(section, "scope-filtered", false)
            if (parentIds.size > 1) partial(section, "conflicting-observations", false)
            continue
          }
          witnesses.push(...rows.map((row) => row.raw))
          if (parentIds.size > 1 || rows.some((row) => !isDeepStrictEqual(row, rows[0]))) {
            partial(section, "conflicting-observations")
            continue
          }
          const { raw, view } = rows[0]!
          const type = view.type
          const supported = type === 10
            ? anchor.parent.type === 5
            : type === 12
            ? anchor.parent.type === 0
            : type === 11 && anchor.parent.type !== 5
          if (
            !type || !supported || view.unknownEnumCount !== 0 || view.flags.state !== "reported" || view.metadata.state !== "reported" ||
            view.metadata.value.archived.state !== "reported" || view.name.state !== "reported" ||
            !validCandidateLabel(view.name.value)
          ) {
            partial(section, "unsupported-metadata")
            continue
          }
          if (type === DISCORD_CHANNEL_TYPES.privateThread) {
            if (anchor.manageThreads) managedOnly.add(raw.id)
            else {
              if (proofReads >= THREAD_DISCOVERY_LIMITS.membershipProofs) {
                partial(section, "membership-proof-bound")
                continue
              }
              proofReads++
              section.membershipProofReads++
              try {
                assertCurrent()
                const member = data(
                  await this.#read(() =>
                    this.#activeClient!.getThreadMembershipForDiscovery(raw.id, botUserId, options), options),
                )
                if (own(member, "id") !== raw.id || own(member, "user_id") !== botUserId) fail()
                exactIsoTimestampInstant(own(member, "join_timestamp"))
                unsigned(own(member, "flags"))
              } catch (error) {
                throwGlobalResourceReadError(error, options)
                partial(section, "private-membership-unverified")
                continue
              } finally {
                assertCurrent()
              }
            }
          }
          const row: ActiveThreadMetadataRow = {
            id: first.identity.id,
            parentChannelId: parentId,
            type,
            name: view.name.value,
          }
          section.rows.push(row)
        } catch (error) {
          unavailable(section, failure(error))
        }
      }
    }
    for (const request of requests) {
      const parentId = request.channelId, section = sections.get(parentId)!
      if (section.status === "unavailable") continue
      assertCurrent()
      try {
        const after = await this.#anchor(applicationId, botUserId, request, options, true)
        if (after.parent.type !== before.get(parentId)!.parent.type) {
          throw new PolicyError("Discord thread parent changed")
        }
        if (!after.manageThreads && section.rows.some((row) => managedOnly.has(row.id))) {
          throw new PolicyError("Discord private thread management authority changed")
        }
        section.observedCount = section.rows.length
      } catch (error) {
        if (
          error && typeof error === "object" && !utilTypes.isProxy(error) &&
          ((Object.getPrototypeOf(error) === ThreadDiscoveryReadEvidenceError.prototype &&
            Object.getOwnPropertyDescriptor(error, "reasonCode")?.value === "authority")
            || (Object.getPrototypeOf(error) === DiscordApiError.prototype &&
              Object.getOwnPropertyDescriptor(error, "status")?.value === 403))
        ) throw new PolicyError("Discord active thread parent authority changed")
        unavailable(section, failure(error))
      }
      assertCurrent()
    }
    assertCurrent()
    return { applicationId, botUserId, guildId, parents, assertCurrent }
  }

  async list(applicationId: string, botId: string, value: ListThreadDiscoveryRequest, supplied: RequestOptions = {}): Promise<ThreadDiscoveryListResult> {
    try { const request = normalizeListThreadsRequest(value), options = captureThreadDiscoveryRequestOptions(supplied); this.#pins(applicationId, botId); this.#local(request); abort(options)
      if (!this.#client.getArchivedThreadsForDiscovery || request.includeActive && !this.#client.getActiveThreadsForDiscovery) fail()
      const digest = assertThreadDiscoveryContinuation({ applicationId, botId }, request), before = await this.#anchor(applicationId, botId, request, options), expected = { guildId: request.guildId, channelId: request.channelId, parentType: before.parent.type }, query = threadArchiveNativeQuery(request)
      const [activeRaw, archiveRaw] = await Promise.all([request.includeActive ? this.#read(() => this.#client.getActiveThreadsForDiscovery!(request.guildId, options), options) : Promise.resolve(undefined), this.#read(() => this.#client.getArchivedThreadsForDiscovery!(request.channelId, query, options), options)])
      const active = activeRaw === undefined ? null : parseThreadDiscoveryMetadataPage(activeRaw, { ...expected, kind: "active" }), archive = parseThreadDiscoveryMetadataPage(archiveRaw, { ...expected, kind: request.visibility }), rows = [...(active?.rows ?? []), ...archive.rows], filter = await this.#filter(rows, before, request, botId, options), after = await this.#anchor(applicationId, botId, request, options), final = this.#final(rows, filter, after, request), page = projectThreadDiscoveryPage(active, archive, final.ids, digest, request)
      return this.#output({ ...this.#common(applicationId, botId, request, after, final.authorization), mode: "list" as const, page, status: final.partial || page.coverage.partial ? "partial" : "ok" }, options)
    } catch (error) { throw sanitized(error) }
  }
  async search(applicationId: string, botId: string, value: SearchThreadDiscoveryRequest, supplied: RequestOptions = {}): Promise<ThreadDiscoverySearchResult> {
    try { const request = normalizeSearchThreadsRequest(value), options = captureThreadDiscoveryRequestOptions(supplied); this.#pins(applicationId, botId); this.#local(request); abort(options); if (!this.#client.searchThreadsForDiscovery) fail()
      const digest = assertThreadDiscoveryContinuation({ applicationId, botId }, request), before = await this.#anchor(applicationId, botId, request, options), response = await this.#searchRead(() => this.#client.searchThreadsForDiscovery!(request.channelId, threadSearchNativeQuery(request), options), options), sample = parseThreadSearchResponse(response, { guildId: request.guildId, channelId: request.channelId, parentType: before.parent.type, includeStarterMessages: request.includeStarterMessages }), rows = sample.kind === "page" ? sample.rows : [], filter = await this.#filter(rows, before, request, botId, options), after = await this.#anchor(applicationId, botId, request, options), final = this.#final(rows, filter, after, request), page = projectThreadSearchPage(sample, final.ids, digest, request, before.parent.type)
      return this.#output({ ...this.#common(applicationId, botId, request, after, final.authorization), mode: "search" as const, page, status: sample.kind === "index-not-ready" ? "index-not-ready" : final.partial || page.kind === "search" && page.coverage.partial ? "partial" : "ok" }, options)
    } catch (error) { throw sanitized(error) }
  }
}
