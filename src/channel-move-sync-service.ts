import { randomUUID } from "node:crypto"
import { isDeepStrictEqual, types as utilTypes } from "node:util"
import type { ActivityEntry, ActivityStore } from "./activity-log.js"
import { CONNECTOR_LIMITS, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import { encodeDiscordAuditReason, type DiscordClient } from "./discord-client.js"
import { ChannelOrderingEvidenceError, ChannelOrderingExecutionError, ChannelOrderingPlanChangedError, DiscordApiError } from "./errors.js"
import type { GatewayChannelLayoutSource } from "./gateway-channel-layout.js"
import { withChannelOrderingGuildLock } from "./channel-ordering-service.js"
import { normalizeExactIsoTimestamp, exactIsoTimestampInstant } from "./exact-iso-timestamp.js"
import { operationKeyHash, type OperationReceipt, type OperationStore } from "./operation-store.js"
import { discordPermissionNames, evaluateGuildMemberPermissions, evaluatePrincipalPermissions, unknownDiscordPermissionBits, type DiscordPermissionName } from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, reviewedPlanDigest, REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import { CHANNEL_MOVE_SYNC_LIMITS, captureChannelMoveSyncValue, captureChannelMoveSyncRequestOptions, canonicalChannelMoveSyncId, diffChannelMoveSyncOverwrites, snapshotChannelMoveSyncChannel, assertChannelMoveSyncManagement, collectChannelMoveSyncEvidence, channelMoveSyncCapacity, expectedChannelMoveSyncTopology, ChannelMoveSyncWatch, type ChannelMoveSyncOverwrite, type ChannelMoveSyncChannelSnapshot, type ChannelMoveSyncOverwriteDiff, type ChannelMoveSyncCapacity, type ChannelMoveSyncGuildEvidence } from "./channel-move-sync.js"
import type { DiscordChannel, DiscordGuildMember, DiscordRole, RequestOptions } from "./types.js"

export interface ChannelMoveSyncRequest {
  guildId: string; channelId: string; destinationCategoryId: string
  acknowledgeReparenting: true; acknowledgeOverwriteReplacement: true; acknowledgeFutureParentPropagation: true; acknowledgeConcurrentPermissionChangesStopped: true
  auditReason: string; operationKey: string
}
export interface NormalizedChannelMoveSyncRequest extends ChannelMoveSyncRequest { operationKeyHash: string }
interface Authority { effectivePermissions: string; effectivePermissionNames: DiscordPermissionName[]; confidence: "complete"; unknownPermissionBits: "0" }
interface ChannelView { id: string; name: string; type: number; parentId: string | null; position: number }
interface OverwriteView { targetId: string; targetType: "role" | "member"; allow: string; deny: string; allowPermissions: string[]; denyPermissions: string[] }
export interface ChannelMoveSyncPlan {
  action: "move-and-sync"; applicationId: string; botId: string; guild: { id: string }; channel: ChannelView
  sourceCategory: { id: string; name: string } | null; destinationCategory: { id: string; name: string }; sourceCategoryId: string | null; destinationCategoryId: string
  policy: { before: OverwriteView[]; after: OverwriteView[]; changes: ChannelMoveSyncOverwriteDiff["changes"]; changedMemberIds: readonly string[]; structuralOnly: true }
  capacity: ChannelMoveSyncCapacity
  permission: { guild: Authority; currentChild: Authority; prospectiveChild: Authority; destinationCategory: Authority; sourceCategory: Authority | null }
  layout: ChannelMoveSyncGuildEvidence["view"]
  managementCoverage: { visibleModeledChannelCount: number; opaqueTopologyCount: number; unknownFieldCount: number; excludedVolatileFieldCount: number; survivorsPreserved: true }
  acknowledgeReparenting: true; acknowledgeOverwriteReplacement: true; acknowledgeFutureParentPropagation: true; acknowledgeConcurrentPermissionChangesStopped: true
  auditReason: string; createdAt: string; digest: string; operationKeyHash: string; writeRequired: boolean; status: "planned" | "already-current"; risks: readonly string[]; warnings: readonly string[]; privacy: { persistence: "content-free-outcomes-only"; unknownValues: "omitted"; hiddenMetadata: "omitted"; labels: "transient-untrusted" }; schemaVersion: number
}
export interface ChannelMoveSyncResult {
  action: "move-and-sync"; activityId: string | null; guildId: string; channelId: string; sourceCategoryId: string | null; destinationCategoryId: string; overwriteChangeCount: number
  responseMatched: boolean; readbackMatched: true; layoutMatched: true; destinationPolicyMatched: true; managementMatched: true
  operationKeyHash: string; planDigest: string; schemaVersion: number; status: "already-current" | "completed"
}
export interface ChannelMoveSyncServiceClient extends Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getGuild" | "getGuildMember" | "getGuildRoles"> {
  getChannelForMoveSync?: (channelId: string, options?: RequestOptions) => Promise<unknown>
  getGuildChannelsForMoveSync?: (guildId: string, options?: RequestOptions) => Promise<unknown>
  modifyChannelMoveSync?: (channelId: string, input: { parentId: string; permissionOverwrites: readonly ChannelMoveSyncOverwrite[] }, auditReason: string, options?: RequestOptions) => Promise<unknown>
}
export interface ChannelMoveSyncServiceOptions {
  client: ChannelMoveSyncServiceClient; policy: Pick<ScopePolicy, "assertChannelMoveSyncAllowed" | "assertChannelReadable" | "assertUserNotProtected">
  activityStore: ActivityStore; operationStore: OperationStore; layoutSource: GatewayChannelLayoutSource
  expectedApplicationId?: string; expectedBotId?: string; clock?: () => Date; planKey?: Uint8Array; randomId?: () => string; verificationTimeoutMs?: number
}
type Data = Record<string, unknown>
interface State { child: ChannelMoveSyncChannelSnapshot; source: ChannelMoveSyncChannelSnapshot | null; destination: ChannelMoveSyncChannelSnapshot; evidence: ChannelMoveSyncGuildEvidence; snapshots: Map<string, ChannelMoveSyncChannelSnapshot>; diff: ChannelMoveSyncOverwriteDiff; capacity: ChannelMoveSyncCapacity; permission: ChannelMoveSyncPlan["permission"]; support: unknown }
interface Review { state: State; plan: ChannelMoveSyncPlan }
interface Reserved { receipt: Readonly<OperationReceipt>; requestDigest: string }
const KIND = "channel-move-sync", PLAN_DOMAIN = "guildcontrol-channel-move-sync-plan.v1", REQUEST_DOMAIN = "guildcontrol-channel-move-sync-request.v1"
const ABORT = AbortSignal.prototype.throwIfAborted
const MODELED = new Set([0, 2, 4, 5, 13, 15, 16])
const ACKS = ["acknowledgeReparenting", "acknowledgeOverwriteReplacement", "acknowledgeFutureParentPropagation", "acknowledgeConcurrentPermissionChangesStopped"] as const
const PRIVACY = Object.freeze({ persistence: "content-free-outcomes-only", unknownValues: "omitted", hiddenMetadata: "omitted", labels: "transient-untrusted" } as const)
function fail(): never { throw new ChannelOrderingEvidenceError("Discord channel move-sync evidence is invalid or unavailable") }
function data(value: unknown, keys?: readonly string[]): Data { if (!value || typeof value !== "object" || Array.isArray(value)) fail(); const d = value as Data; if (keys && Reflect.ownKeys(d).some(k => typeof k !== "string" || !keys.includes(k))) fail(); return d }
function own(value: Data, key: string): unknown { if (!Object.hasOwn(value, key)) fail(); return value[key] }
function abort(options: RequestOptions): void { if (options.signal) ABORT.call(options.signal) }
function bits(value: unknown): string { if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,19})$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX || unknownDiscordPermissionBits(BigInt(value)) !== 0n) fail(); return value }
function roleInventory(raw: unknown, guildId: string): DiscordRole[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > DISCORD_LIMITS.guildRoles) fail()
  const seen = new Set<string>()
  const result = raw.map(item => { const r = data(item), id = canonicalChannelMoveSyncId(own(r, "id")); if (seen.has(id) || typeof own(r, "name") !== "string" || typeof own(r, "managed") !== "boolean" || !Number.isSafeInteger(own(r, "position")) || (r.position as number) < 0) fail(); seen.add(id); bits(own(r, "permissions")); return r as unknown as DiscordRole })
  const everyone = result.find(r => r.id === guildId); if (!everyone || everyone.position !== 0 || everyone.managed || everyone.name !== "@everyone") fail(); return result
}
function botMember(raw: unknown, botId: string, guildId: string, roles: readonly DiscordRole[], now: number): { raw: DiscordGuildMember; witness: unknown } {
  const r = data(raw), user = data(own(r, "user")); if (canonicalChannelMoveSyncId(own(user, "id")) !== botId || own(user, "bot") !== true || Object.hasOwn(user, "system") && user.system !== false || Object.hasOwn(r, "guild_id") && r.guild_id !== guildId || own(r, "pending") !== false) fail()
  const ids = own(r, "roles"), known = new Set(roles.map(r => r.id)); if (!Array.isArray(ids) || ids.length > DISCORD_LIMITS.guildRoles || new Set(ids).size !== ids.length || ids.some(id => !known.has(canonicalChannelMoveSyncId(id)) || id === guildId)) fail()
  const timeout = own(r, "communication_disabled_until"), until = timeout === null ? null : normalizeExactIsoTimestamp(timeout); if (until !== null && exactIsoTimestampInstant(until) > BigInt(now) * 1_000_000n) fail()
  return { raw: r as unknown as DiscordGuildMember, witness: { userId: botId, bot: true, pending: false, roles: [...ids].sort(), timeoutUntil: until } }
}
function overwriteView(rows: readonly ChannelMoveSyncOverwrite[]): OverwriteView[] { return rows.map(r => ({ targetId: r.id, targetType: r.type === 0 ? "role" : "member", allow: r.allow, deny: r.deny, allowPermissions: discordPermissionNames(BigInt(r.allow)), denyPermissions: discordPermissionNames(BigInt(r.deny)) })) }
function api(error: unknown): { status: number; code: number | "unknown" } | null { if (!error || typeof error !== "object" || utilTypes.isProxy(error) || Object.getPrototypeOf(error) !== DiscordApiError.prototype) return null; const s = Object.getOwnPropertyDescriptor(error, "status"), c = Object.getOwnPropertyDescriptor(error, "code"); if (!s || !("value" in s) || !Number.isSafeInteger(s.value) || s.value < 100 || s.value > 599) return null; return { status: s.value, code: c && "value" in c && Number.isSafeInteger(c.value) && c.value >= 0 ? c.value : "unknown" } }
export function normalizeChannelMoveSyncRequest(value: unknown): NormalizedChannelMoveSyncRequest {
  try { const r = data(captureChannelMoveSyncValue(value), ["guildId", "channelId", "destinationCategoryId", "auditReason", "operationKey", ...ACKS]); const guildId = canonicalChannelMoveSyncId(own(r, "guildId")), channelId = canonicalChannelMoveSyncId(own(r, "channelId")), destinationCategoryId = canonicalChannelMoveSyncId(own(r, "destinationCategoryId")); if (channelId === destinationCategoryId || ACKS.some(k => own(r, k) !== true) || typeof own(r, "auditReason") !== "string" || typeof own(r, "operationKey") !== "string") fail(); encodeDiscordAuditReason(r.auditReason as string); return Object.freeze({ guildId, channelId, destinationCategoryId, acknowledgeReparenting: true, acknowledgeOverwriteReplacement: true, acknowledgeFutureParentPropagation: true, acknowledgeConcurrentPermissionChangesStopped: true, auditReason: r.auditReason as string, operationKey: r.operationKey as string, operationKeyHash: operationKeyHash(r.operationKey as string) }) } catch { throw new RangeError("Channel move-sync request is invalid") }
}
export class ChannelMoveSyncService {
  readonly #client: ChannelMoveSyncServiceClient; readonly #policy: ChannelMoveSyncServiceOptions["policy"]; readonly #activity: ActivityStore; readonly #operations: OperationStore; readonly #layout: GatewayChannelLayoutSource; readonly #app: string | undefined; readonly #bot: string | undefined; readonly #clock: () => Date; readonly #key: Uint8Array; readonly #random: () => string; readonly #timeout: number
  constructor(o: ChannelMoveSyncServiceOptions) { this.#client = o.client; this.#policy = o.policy; this.#activity = o.activityStore; this.#operations = o.operationStore; this.#layout = o.layoutSource; this.#app = o.expectedApplicationId; this.#bot = o.expectedBotId; this.#clock = o.clock ?? (() => new Date()); this.#random = o.randomId ?? randomUUID; this.#key = o.planKey ? new Uint8Array(o.planKey) : createReviewedPlanKey(); this.#timeout = o.verificationTimeoutMs ?? CHANNEL_MOVE_SYNC_LIMITS.defaultTimeoutMs; if (!Number.isSafeInteger(this.#timeout) || this.#timeout < 1 || this.#timeout > CHANNEL_MOVE_SYNC_LIMITS.maximumTimeoutMs) throw new RangeError("Channel move-sync verification timeout is invalid") }
  #sample(): number { const n = this.#clock().getTime(); if (!Number.isSafeInteger(n)) fail(); return n }
  #timestamp(): string { return normalizeExactIsoTimestamp(this.#clock().toISOString()) }
  #requestDigest(app: string, bot: string, r: NormalizedChannelMoveSyncRequest): string { return reviewedPlanDigest(this.#key, { domain: REQUEST_DOMAIN, applicationId: app, botId: bot, request: r }) }
  async #read<T>(fn: () => Promise<T>, options: RequestOptions): Promise<T> { try { abort(options); const result = captureChannelMoveSyncValue(await fn()); abort(options); return result } catch { fail() } }
  async #stored(r: NormalizedChannelMoveSyncRequest): Promise<OperationReceipt | undefined> { const value = await this.#operations.get(KIND, r.operationKeyHash); return value === undefined ? undefined : captureChannelMoveSyncValue(value) }
  #receipt(id: string, r: NormalizedChannelMoveSyncRequest, digest: string, status: OperationReceipt["status"], acknowledged: boolean, error: string | null = null): OperationReceipt { return { kind: KIND, activityId: id, guildId: r.guildId, operationKeyHash: r.operationKeyHash, planDigest: digest, schemaVersion: 1, timestamp: this.#timestamp(), status, error, verification: status === "completed" ? "match" : null, resourceId: status === "completed" || status === "uncertain" && acknowledged ? r.channelId : null } }
  #entry(id: string, r: NormalizedChannelMoveSyncRequest, plan: ChannelMoveSyncPlan, status: "pending" | "failed" | "uncertain" | "completed", error: string | null = null): ActivityEntry { return { kind: KIND, action: "move-and-sync", guildId: r.guildId, channelId: r.channelId, sourceCategoryId: plan.sourceCategoryId, destinationCategoryId: r.destinationCategoryId, overwriteChangeCount: plan.policy.changes.length, id, operationKeyHash: r.operationKeyHash, planDigest: plan.digest, schemaVersion: SCHEMA_VERSION, timestamp: this.#timestamp(), status, error, verification: status === "completed" ? "match" : null } }
  async #state(app: string, botId: string, r: NormalizedChannelMoveSyncRequest, options: RequestOptions, reserved?: Reserved, after = false, sourceCategoryId?: string | null): Promise<State> {
    if (canonicalChannelMoveSyncId(app) !== canonicalChannelMoveSyncId(this.#app) || canonicalChannelMoveSyncId(botId) !== canonicalChannelMoveSyncId(this.#bot)) fail()
    abort(options)
    // Local exact-scope preflight precedes reads; full observed resource checks follow below
    if (this.#policy.assertChannelMoveSyncAllowed({ id: r.channelId, guild_id: r.guildId, type: 0 }, { id: r.destinationCategoryId, guild_id: r.guildId, type: 4 }) !== r.guildId) fail()
    if (!this.#client.getChannelForMoveSync || !this.#client.getGuildChannelsForMoveSync || !this.#client.modifyChannelMoveSync) fail()
    if (!after) { const stored = await this.#stored(r); if (reserved ? !isDeepStrictEqual(stored, reserved.receipt) || reserved.requestDigest !== this.#requestDigest(app, botId, r) : stored !== undefined) fail() }
    const application = data(await this.#read(() => this.#client.getCurrentApplication(options), options)), user = data(await this.#read(() => this.#client.getCurrentUser(options), options)), appBot = data(own(application, "bot"))
    if (canonicalChannelMoveSyncId(own(application, "id")) !== app || canonicalChannelMoveSyncId(own(appBot, "id")) !== botId || own(appBot, "bot") !== true || canonicalChannelMoveSyncId(own(user, "id")) !== botId || own(user, "bot") !== true || Object.hasOwn(appBot, "system") && appBot.system !== false || Object.hasOwn(user, "system") && user.system !== false) fail()
    const [rawGuild, rawBot, rawRoles, rawChild, rawDest, evidence] = await Promise.all([
      this.#read(() => this.#client.getGuild(r.guildId, options), options), this.#read(() => this.#client.getGuildMember(r.guildId, botId, options), options), this.#read(() => this.#client.getGuildRoles(r.guildId, options), options), this.#read(() => this.#client.getChannelForMoveSync!(r.channelId, options), options), this.#read(() => this.#client.getChannelForMoveSync!(r.destinationCategoryId, options), options), collectChannelMoveSyncEvidence(r.guildId, this.#layout, () => this.#read(() => this.#client.getGuildChannelsForMoveSync!(r.guildId, options), options)),
    ])
    const guild = data(rawGuild); if (canonicalChannelMoveSyncId(own(guild, "id")) !== r.guildId) fail(); const ownerId = canonicalChannelMoveSyncId(own(guild, "owner_id")), roles = roleInventory(rawRoles, r.guildId), member = botMember(rawBot, botId, r.guildId, roles, this.#sample()), roleIds = new Set(roles.map(role => role.id))
    const child = snapshotChannelMoveSyncChannel(rawChild, r.guildId, r.channelId, "child"), destination = snapshotChannelMoveSyncChannel(rawDest, r.guildId, r.destinationCategoryId, "category")
    if (this.#policy.assertChannelMoveSyncAllowed(child.raw, destination.raw) !== r.guildId) fail()
    const sourceId = after && sourceCategoryId !== undefined ? sourceCategoryId : child.raw.parent_id
    const source = sourceId === null ? null : sourceId === destination.raw.id ? destination : snapshotChannelMoveSyncChannel(await this.#read(() => this.#client.getChannelForMoveSync!(sourceId, options), options), r.guildId, sourceId, "category")
    if (source) this.#policy.assertChannelReadable(source.raw)
    const snapshots = new Map<string, ChannelMoveSyncChannelSnapshot>()
    for (const raw of evidence.channels) if (MODELED.has(raw.type)) { const snap = snapshotChannelMoveSyncChannel(raw, r.guildId, raw.id, raw.type === 4 ? "category" : "child"); for (const row of snap.raw.permission_overwrites) if (row.type === 0 && !roleIds.has(row.id)) fail(); snapshots.set(raw.id, snap) }
    for (const snap of [child, destination, ...(source ? [source] : [])]) { const inv = snapshots.get(snap.raw.id); if (!inv || !isDeepStrictEqual(inv.raw, snap.raw)) fail() }
    const capacity = channelMoveSyncCapacity(evidence.layout, r.channelId, r.destinationCategoryId), diff = diffChannelMoveSyncOverwrites(child.raw.permission_overwrites, destination.raw.permission_overwrites)
    if (diff.changes.length > CONNECTOR_LIMITS.permissionSyncChangedTargets) fail(); for (const userId of diff.changedMemberIds) this.#policy.assertUserNotProtected(userId)
    const guildPermission = evaluateGuildMemberPermissions({ guildId: r.guildId, member: member.raw, roles }); if (!guildPermission.complete || unknownDiscordPermissionBits(BigInt(guildPermission.effectivePermissions)) !== 0n) fail()
    const guildAuthority: Authority = { effectivePermissions: guildPermission.effectivePermissions, effectivePermissionNames: discordPermissionNames(BigInt(guildPermission.effectivePermissions)), confidence: "complete", unknownPermissionBits: "0" }
    const authority = (channel: DiscordChannel, required: readonly DiscordPermissionName[]): Authority => { const p = evaluatePrincipalPermissions({ channel, permissionChannel: channel, guildId: r.guildId, guildOwnerId: ownerId, roles, subject: { id: botId, kind: "member", member: member.raw }, requestedPermissions: ["VIEW_CHANNEL", "MANAGE_CHANNELS", "MANAGE_ROLES"] }); if (p.confidence !== "complete" || p.unknownPermissionBits !== "0" || required.some(name => !p.effectivePermissionNames.includes(name) || p.ineffectivePermissions.includes(name))) fail(); return { effectivePermissions: p.effectivePermissions, effectivePermissionNames: p.effectivePermissionNames, confidence: "complete", unknownPermissionBits: "0" } }
    const currentChild = authority(child.raw, ["VIEW_CHANNEL", "MANAGE_CHANNELS", "MANAGE_ROLES"]), destinationCategory = authority(destination.raw, ["VIEW_CHANNEL"]), sourceCategory = source ? authority(source.raw, ["VIEW_CHANNEL"]) : null
    const guildMovement = guildAuthority.effectivePermissionNames.includes("MANAGE_CHANNELS")
    if (!guildMovement && (!sourceCategory || !sourceCategory.effectivePermissionNames.includes("MANAGE_CHANNELS") || !destinationCategory.effectivePermissionNames.includes("MANAGE_CHANNELS"))) fail()
    const prospectiveChild = authority({ ...child.raw, parent_id: destination.raw.id, permission_overwrites: destination.raw.permission_overwrites }, ["VIEW_CHANNEL", "MANAGE_CHANNELS", "MANAGE_ROLES"])
    const outgoing = destination.raw.permission_overwrites.reduce((n, row) => n | BigInt(row.allow!) | BigInt(row.deny!), 0n); if ((outgoing & ~BigInt(destinationCategory.effectivePermissions)) !== 0n) fail()
    return Object.freeze({ child, source, destination, evidence, snapshots, diff, capacity, permission: { guild: guildAuthority, currentChild, prospectiveChild, destinationCategory, sourceCategory }, support: { guildId: r.guildId, ownerId, member: member.witness, roles } })
  }
  async #review(app: string, bot: string, r: NormalizedChannelMoveSyncRequest, options: RequestOptions, reserved?: Reserved): Promise<Review> {
    const state = await this.#state(app, bot, r, options, reserved), writeRequired = state.child.raw.parent_id !== r.destinationCategoryId || state.diff.changes.length !== 0
    const digest = reviewedPlanDigest(this.#key, { domain: PLAN_DOMAIN, applicationId: app, botId: bot, request: r, support: state.support, management: [...state.snapshots].map(([id, snap]) => ({ id, raw: snap.raw })), layout: state.evidence.layout, view: state.evidence.view, permission: state.permission, capacity: state.capacity, desired: state.destination.raw.permission_overwrites, writeRequired })
    const c = state.child.raw, d = state.destination.raw, all = [...state.snapshots.values()]
    const plan: ChannelMoveSyncPlan = { action: "move-and-sync", applicationId: app, botId: bot, guild: { id: r.guildId }, channel: { id: c.id, name: c.name, type: c.type, parentId: c.parent_id, position: c.position }, sourceCategory: state.source ? { id: state.source.raw.id, name: state.source.raw.name } : null, destinationCategory: { id: d.id, name: d.name }, sourceCategoryId: c.parent_id, destinationCategoryId: d.id, policy: { before: overwriteView(c.permission_overwrites), after: overwriteView(d.permission_overwrites), changes: state.diff.changes, changedMemberIds: state.diff.changedMemberIds, structuralOnly: true }, capacity: state.capacity, permission: state.permission, layout: state.evidence.view, managementCoverage: { visibleModeledChannelCount: all.length, opaqueTopologyCount: state.evidence.layout.channels.length - all.length, unknownFieldCount: all.reduce((n, s) => n + s.unknownFieldCount, 0), excludedVolatileFieldCount: all.reduce((n, s) => n + s.excludedVolatileFieldCount, 0), survivorsPreserved: true }, acknowledgeReparenting: true, acknowledgeOverwriteReplacement: true, acknowledgeFutureParentPropagation: true, acknowledgeConcurrentPermissionChangesStopped: true, auditReason: r.auditReason, createdAt: this.#timestamp(), digest, operationKeyHash: r.operationKeyHash, writeRequired, status: writeRequired ? "planned" : "already-current", schemaVersion: SCHEMA_VERSION, privacy: PRIVACY, risks: ["Complete destination policy replaces every child overwrite, including deleted denies and broad role or everyone effects", "Equal policies can propagate later category changes; cross-actor races are not prevented", "One non-retried PATCH with no rollback, positional repair or completed-with-drift"], warnings: ["Impact is structural only, not complete effective member audience analysis", "Raw positions must remain exact; provider normalization produces uncertainty rather than a rank guarantee", "Complete topology and bounded visible management evidence do not prove uninterrupted provider continuity", "Unknown private values are freshness witnesses only; hidden metadata is omitted"] }
    return { state, plan }
  }
  async plan(app: string, bot: string, value: ChannelMoveSyncRequest, supplied: RequestOptions = {}): Promise<ChannelMoveSyncPlan> { const r = normalizeChannelMoveSyncRequest(value), options = captureChannelMoveSyncRequestOptions(supplied); try { return (await this.#review(app, bot, r, options)).plan } catch { fail() } }
  execute(app: string, bot: string, value: ChannelMoveSyncRequest, digest: string, supplied: RequestOptions = {}): Promise<ChannelMoveSyncResult> { const r = normalizeChannelMoveSyncRequest(value), options = captureChannelMoveSyncRequestOptions(supplied); canonicalChannelMoveSyncId(app); canonicalChannelMoveSyncId(bot); if (typeof digest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(digest)) throw new RangeError("Channel move-sync digest is invalid"); return withChannelOrderingGuildLock(r.guildId, () => this.#execute(app, bot, r, digest, options), () => new ChannelOrderingExecutionError("Channel move sync is blocked by an uncertain prior same-guild ordering operation", { guildId: r.guildId, channelId: r.channelId, destinationCategoryId: r.destinationCategoryId, status: "blocked-prior-uncertain", planDigest: digest, operationKeyHash: r.operationKeyHash, schemaVersion: SCHEMA_VERSION })) }
  #assertAfter(before: State, after: State, r: NormalizedChannelMoveSyncRequest): void {
    if (!isDeepStrictEqual(before.support, after.support) || before.evidence.view.httpMode !== after.evidence.view.httpMode || before.snapshots.size !== after.snapshots.size || !isDeepStrictEqual(expectedChannelMoveSyncTopology(before.evidence.layout, r.channelId, r.destinationCategoryId).channels, after.evidence.layout.channels)) fail()
    for (const [id, snap] of before.snapshots) { const observed = after.snapshots.get(id); if (!observed) fail(); assertChannelMoveSyncManagement(snap, observed, id === r.channelId ? { allowParentAndPolicyChange: true, expectedParentId: r.destinationCategoryId, expectedOverwrites: before.destination.raw.permission_overwrites } : undefined) }
    for (const id of before.diff.changedMemberIds) this.#policy.assertUserNotProtected(id)
  }
  async #execute(app: string, bot: string, r: NormalizedChannelMoveSyncRequest, digest: string, options: RequestOptions): Promise<ChannelMoveSyncResult> {
    let reviewed: Review; try { reviewed = await this.#review(app, bot, r, options) } catch { throw new ChannelOrderingPlanChangedError(digest, "channel-move-sync-state-unavailable") }
    if (reviewed.plan.digest !== digest) throw new ChannelOrderingPlanChangedError(digest, reviewed.plan.digest)
    const original = reviewed, base = { action: "move-and-sync" as const, guildId: r.guildId, channelId: r.channelId, sourceCategoryId: reviewed.plan.sourceCategoryId, destinationCategoryId: r.destinationCategoryId, overwriteChangeCount: reviewed.plan.policy.changes.length, operationKeyHash: r.operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION }
    if (!reviewed.plan.writeRequired) return { ...base, activityId: null, responseMatched: false, readbackMatched: true, layoutMatched: true, destinationPolicyMatched: true, managementMatched: true, status: "already-current" }
    let activityId: string, pending: Readonly<OperationReceipt>, reserved: Reserved
    try { activityId = this.#random(); if (typeof activityId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(activityId)) fail(); pending = captureChannelMoveSyncValue(this.#receipt(activityId, r, digest, "pending", false)); reserved = Object.freeze({ receipt: pending, requestDigest: this.#requestDigest(app, bot, r) }) } catch { fail() }
    const owns = (stored: unknown) => isDeepStrictEqual(stored, pending) && reserved.requestDigest === this.#requestDigest(app, bot, r)
    let created = false, owned = false, audited = false, auditAttempted = false, started = false, acknowledged = false, responseMatched = false, watch: ChannelMoveSyncWatch | null = null
    try {
      const reservation = data(captureChannelMoveSyncValue(await this.#operations.reserve(captureChannelMoveSyncValue({ ...pending }))), ["created", "receipt"]); if (own(reservation, "created") !== true || !isDeepStrictEqual(own(reservation, "receipt"), pending)) fail(); created = true
      auditAttempted = true; owned = false; await this.#activity.append(captureChannelMoveSyncValue(this.#entry(activityId, r, original.plan, "pending"))); audited = true
      watch = new ChannelMoveSyncWatch(this.#layout, original.state.evidence.layout, { channelId: r.channelId, destinationCategoryId: r.destinationCategoryId }, this.#timeout)
      owned = false; reviewed = await this.#review(app, bot, r, options, reserved); if (reviewed.plan.digest !== digest || !reviewed.plan.writeRequired) throw new ChannelOrderingPlanChangedError(digest, reviewed.plan.digest)
      const mutation = this.#client.modifyChannelMoveSync!.bind(this.#client), body = captureChannelMoveSyncValue({ parentId: r.destinationCategoryId, permissionOverwrites: reviewed.state.destination.raw.permission_overwrites })
      watch.arm(); const assertBeforeDispatch = watch.assertBeforeDispatch.bind(watch); owned = false
      const stored = await this.#stored(r); if (!owns(stored)) fail(); owned = true
      assertBeforeDispatch(); abort(options); started = true
      const response = await mutation(r.channelId, body, r.auditReason, options); acknowledged = true
      const responseSnapshot = snapshotChannelMoveSyncChannel(captureChannelMoveSyncValue(response), r.guildId, r.channelId, "child")
      assertChannelMoveSyncManagement(reviewed.state.child, responseSnapshot, { allowParentAndPolicyChange: true, expectedParentId: r.destinationCategoryId, expectedOverwrites: reviewed.state.destination.raw.permission_overwrites }); responseMatched = true
      abort(options); await watch.wait(options.signal)
      const after = await this.#state(app, bot, r, options, undefined, true, reviewed.plan.sourceCategoryId); this.#assertAfter(reviewed.state, after, r); watch.assertCurrent(after.evidence.layout); abort(options); watch.close()
    } catch (error) {
      const provider = api(error), errorCode = provider ? `DiscordApiError.${provider.status}.${provider.code}` : "ChannelMoveSyncVerificationError"
      let status: "failed" | "uncertain" = !started || !acknowledged && provider !== null && provider.status >= 400 && provider.status < 500 && provider.status !== 408 && provider.status !== 429 ? "failed" : "uncertain"
      let operationRecordError: string | null = "ReservationOwnershipUnconfirmed", activityRecordError: string | null = null; owned = false
      if (created) { try { const terminal = this.#receipt(activityId, r, digest, status, acknowledged, errorCode), finish = this.#operations.finish.bind(this.#operations), stored = await this.#stored(r); if (owns(stored)) { owned = true; await finish(terminal); operationRecordError = null } } catch { operationRecordError = owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed" } }
      if (!owned) status = "uncertain"
      if (audited) { try { await this.#activity.append(this.#entry(activityId, r, original.plan, status, errorCode)) } catch { activityRecordError = "ActivityRecordError" } }
      throw new ChannelOrderingExecutionError("Channel move sync did not complete with a verified outcome", { ...base, activityId, error: errorCode, responseMatched, operationRecordError, activityRecordError, status: auditAttempted && !audited && owned ? "blocked-audit-failed" : status, ...(auditAttempted && !audited ? { auditStatus: "blocked-audit-failed" } : {}) })
    } finally { try { watch?.close() } catch {} }
    const result: ChannelMoveSyncResult = { ...base, activityId, responseMatched: true, readbackMatched: true, layoutMatched: true, destinationPolicyMatched: true, managementMatched: true, status: "completed" }
    try { owned = false; const terminal = this.#receipt(activityId, r, digest, "completed", true), finish = this.#operations.finish.bind(this.#operations), stored = await this.#stored(r); if (!owns(stored)) fail(); owned = true; await finish(terminal) } catch { try { await this.#activity.append(this.#entry(activityId, r, original.plan, "uncertain", "OperationRecordError")) } catch {} throw new ChannelOrderingExecutionError("Channel move sync completed but its operation record failed", { ...result, status: owned ? "completed-operation-record-failed" : "uncertain", operationRecordError: owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed" }) }
    try { await this.#activity.append(this.#entry(activityId, r, original.plan, "completed")) } catch { throw new ChannelOrderingExecutionError("Channel move sync completed but final activity recording failed", { ...result, status: "completed-audit-failed", activityRecordError: "ActivityRecordError" }) }
    return result
  }
}
