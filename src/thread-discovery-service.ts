import { isDeepStrictEqual, types as utilTypes } from "node:util"
import { DISCORD_CHANNEL_FLAGS, DISCORD_CHANNEL_TYPES, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import { projectApplicationPrivilegedIntents } from "./application-posture.js"
import type { DiscordClient } from "./discord-client.js"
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
export class ThreadDiscoveryService {
  readonly #client: ThreadDiscoveryServiceClient; readonly #policy: ThreadDiscoveryServiceOptions["policy"]; readonly #applicationId: string | undefined; readonly #botId: string | undefined
  constructor(options: ThreadDiscoveryServiceOptions) { this.#client = options.client; this.#policy = options.policy; this.#applicationId = options.expectedApplicationId; this.#botId = options.expectedBotId }
  #pins(applicationId: string, botId: string): void { if (canonicalThreadDiscoveryId(applicationId) !== canonicalThreadDiscoveryId(this.#applicationId) || canonicalThreadDiscoveryId(botId) !== canonicalThreadDiscoveryId(this.#botId)) fail("authority") }
  #local(request: Request): void { if (this.#policy.assertThreadDiscoveryAllowed({ id: request.channelId, guild_id: request.guildId, type: DISCORD_CHANNEL_TYPES.text }, request.mode) !== request.guildId) fail("authority") }
  async #read<T>(fn: () => Promise<T>, options: RequestOptions): Promise<T> { abort(options); const value = captureThreadDiscoveryValue(await fn()); abort(options); return value }
  async #parentRead(channelId: string, options: RequestOptions): Promise<unknown> { const value = await this.#read(() => this.#client.getChannelForThreadDiscovery!(channelId, options), options); if (Buffer.byteLength(JSON.stringify(value), "utf8") > THREAD_DISCOVERY_LIMITS.parentResponseBytes) fail(); return value }
  async #searchRead(fn: () => Promise<{ status: 200 | 202; body: unknown }>, options: RequestOptions): Promise<{ status: 200 | 202; body: unknown }> {
    abort(options); const raw = await fn()
    if (!raw || typeof raw !== "object" || utilTypes.isProxy(raw) || Array.isArray(raw) || Object.getPrototypeOf(raw) !== Object.prototype && Object.getPrototypeOf(raw) !== null) fail()
    const keys = Reflect.ownKeys(raw), status = Object.getOwnPropertyDescriptor(raw, "status"), body = Object.getOwnPropertyDescriptor(raw, "body")
    if (keys.length !== 2 || keys.some(key => key !== "status" && key !== "body") || !status || !("value" in status) || !status.enumerable || status.value !== 200 && status.value !== 202 || !body || !("value" in body) || !body.enumerable) fail()
    const captured = captureThreadDiscoveryValue(body.value); abort(options); return Object.freeze({ status: status.value, body: captured })
  }
  async #anchor(applicationId: string, botId: string, request: Request, options: RequestOptions): Promise<Anchor> {
    this.#pins(applicationId, botId); abort(options); this.#local(request)
    if (!this.#client.getChannelForThreadDiscovery) fail()
    const application = data(await this.#read(() => this.#client.getCurrentApplication(options), options)), user = data(await this.#read(() => this.#client.getCurrentUser(options), options)), applicationBot = data(own(application, "bot"))
    for (const u of [user, applicationBot]) if (canonicalThreadDiscoveryId(own(u, "id")) !== botId || own(u, "bot") !== true || Object.hasOwn(u, "system") && u.system !== false) fail("authority")
    if (canonicalThreadDiscoveryId(own(application, "id")) !== applicationId) fail("authority")
    const messageContentIntent = projectApplicationPrivilegedIntents(application as unknown as DiscordApplication).messageContent
    if (request.mode === "search" && request.includeStarterMessages && messageContentIntent !== "enabled") fail("content-intent")
    const [rawGuild, rawMember, rawRoles, rawParent] = await Promise.all([this.#read(() => this.#client.getGuild(request.guildId, options), options), this.#read(() => this.#client.getGuildMember(request.guildId, botId, options), options), this.#read(() => this.#client.getGuildRoles(request.guildId, options), options), this.#parentRead(request.channelId, options)])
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
