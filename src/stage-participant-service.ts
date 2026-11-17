import { randomUUID } from "node:crypto"
import { isDeepStrictEqual, types as utilTypes } from "node:util"
import type { ActivityEntry, ActivityStore } from "./activity-log.js"
import { DISCORD_CHANNEL_FLAGS, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import { encodeDiscordAuditReason, type DiscordClient } from "./discord-client.js"
import { DiscordApiError, MemberVoiceEvidenceError, MemberVoiceExecutionError, MemberVoicePlanChangedError } from "./errors.js"
import { exactIsoTimestampInstant, normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import { withMemberVoiceTargetLock } from "./member-voice-service.js"
import { operationKeyHash, type OperationReceipt, type OperationStore } from "./operation-store.js"
import { evaluateGuildMemberPermissions, evaluatePrincipalPermissions, unknownDiscordPermissionBits, type DiscordPermissionName } from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, REVIEWED_PLAN_DIGEST_PATTERN, reviewedPlanDigest } from "./reviewed-plan.js"
import { captureStageParticipantValue, captureStageParticipantRequestOptions, normalizeStageParticipantIds, snapshotStageParticipantVoice, stageParticipantVoiceView, compileStageParticipantPostcondition, compareStageParticipantVoice, type StageParticipantBotKind, type StageParticipantVoiceSnapshot, type StageParticipantVoiceView, type StageParticipantPostcondition, type StageParticipantVoiceComparison } from "./stage-participant.js"
import type { DiscordChannel, DiscordGuildMember, DiscordRole, RequestOptions } from "./types.js"

export interface StageParticipantAuditRequest { guildId: string; channelId: string; userId: string }
export interface StageParticipantChangeRequest extends StageParticipantAuditRequest { action: "set-suppressed"; suppressed: boolean; auditReason: string; operationKey: string }
export interface NormalizedStageParticipantChangeRequest extends StageParticipantChangeRequest { operationKeyHash: string }
type BotObservation = { state: "omitted" } | { state: "reported"; value: boolean }
type ChangeReason = "allowed" | "write-policy" | "missing-mute-members" | "owner" | "administrator" | "hierarchy" | "pending-member" | "pending-state-unavailable" | "transport-unavailable"
export interface StageParticipantAuditResult {
  applicationId: string
  botId: string
  guild: { id: string }
  channel: { id: string; name: string; type: "stage" }
  member: { id: string; bot: BotObservation }
  state: StageParticipantVoiceView
  canChange: { allowed: boolean; reason: ChangeReason; localPolicy: true }
  permission: { requiredReadPermissions: readonly ["VIEW_CHANNEL", "CONNECT"]; requiredChangePermission: "MUTE_MEMBERS"; effectivePermissionNames: DiscordPermissionName[]; effectivePermissions: string; unknownPermissionBits: "0" }
  privacy: { persistence: "content-free-outcomes-only"; profiles: "omitted"; session: "private-witness-only"; unknownValues: "omitted"; text: "selected-transient-untrusted" }
  reviewReasonSentToDiscord: false
  schemaVersion: number
  status: "ok"
}
export interface StageParticipantChangePlan extends Omit<StageParticipantAuditResult, "status"> {
  action: "set-suppressed"
  requestedSuppressed: boolean
  auditReason: string
  createdAt: string
  digest: string
  operationKeyHash: string
  writeRequired: boolean
  postcondition: StageParticipantPostcondition
  status: "planned" | "already-current"
  risks: readonly string[]
  warnings: readonly string[]
}
export interface StageParticipantChangeResult {
  action: "set-suppressed"
  activityId: string | null
  guildId: string
  channelId: string
  userId: string
  requestedSuppressed: boolean
  observed: StageParticipantVoiceView
  postconditionObserved: StageParticipantVoiceComparison
  responseMatched: boolean
  readbackMatched: true
  reviewReasonSentToDiscord: false
  operationKeyHash: string
  planDigest: string
  schemaVersion: number
  status: "already-current" | "completed"
}
export interface StageParticipantServiceClient extends Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getGuild" | "getGuildMember" | "getGuildRoles" | "getChannel"> {
  getStageParticipantVoiceState?: (guildId: string, userId: string, options?: RequestOptions) => Promise<unknown>
  setStageParticipantSuppressed?: (guildId: string, userId: string, input: { channelId: string; suppressed: boolean }, options?: RequestOptions) => Promise<void>
}
export interface StageParticipantServiceOptions {
  client: StageParticipantServiceClient
  policy: Pick<ScopePolicy, "assertStageParticipantAuditable" | "assertStageParticipantChangeable">
  activityStore: ActivityStore
  operationStore: OperationStore
  expectedApplicationId?: string
  expectedBotId?: string
  clock?: () => Date
  planKey?: Uint8Array
  randomId?: () => string
}
type Data = Record<string, unknown>
interface State { audit: StageParticipantAuditResult; voice: StageParticipantVoiceSnapshot; botKind: StageParticipantBotKind; witness: unknown }
interface Review { plan: StageParticipantChangePlan; state: State }
interface Reserved { receipt: Readonly<OperationReceipt>; requestDigest: string }
const KIND = "stage-participant-change"
const PLAN_DOMAIN = "guildcontrol-stage-participant-plan.v1"
const REQUEST_DOMAIN = "guildcontrol-stage-participant-request.v1"
const UNAVAILABLE = "stage-participant-state-unavailable"
const READ_PERMISSIONS = Object.freeze(["VIEW_CHANNEL", "CONNECT"] as const)
const ABORT = AbortSignal.prototype.throwIfAborted
const PRIVACY = Object.freeze({ persistence: "content-free-outcomes-only", profiles: "omitted", session: "private-witness-only", unknownValues: "omitted", text: "selected-transient-untrusted" } as const)
function fail(): never { throw new MemberVoiceEvidenceError("Discord Stage participant evidence is invalid or unavailable") }
function id(value: unknown): string { if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail(); return value }
function data(value: unknown, keys?: readonly string[]): Data { if (!value || typeof value !== "object" || Array.isArray(value)) fail(); const valueData = value as Data; if (keys && Reflect.ownKeys(valueData).some(key => typeof key !== "string" || !keys.includes(key))) fail(); return valueData }
function own(value: Data, key: string): unknown { if (!Object.hasOwn(value, key)) fail(); return value[key] }
function text(value: unknown, maximum: number): string { if (typeof value !== "string" || value.length > maximum) fail(); return value }
function abort(options: RequestOptions): void { if (options.signal) ABORT.call(options.signal) }
function bits(value: unknown, known = false): string { if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,19})$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX || known && unknownDiscordPermissionBits(BigInt(value)) !== 0n) fail(); return value }
function flag(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) fail(); return value }
function botObservation(user: Data): BotObservation { if (!Object.hasOwn(user, "bot")) return { state: "omitted" }; const value = user.bot; if (typeof value !== "boolean") fail(); return { state: "reported", value } }
function member(raw: unknown, userId: string, roleIds: ReadonlySet<string>, guildId: string, connector: boolean): { raw: DiscordGuildMember; witness: unknown; bot: BotObservation } {
  const value = data(raw), user = data(own(value, "user"))
  if (id(own(user, "id")) !== userId || Object.hasOwn(user, "system") && user.system !== false || Object.hasOwn(value, "guild_id") && value.guild_id !== guildId) fail()
  const bot = botObservation(user)
  if (connector && (bot.state !== "reported" || bot.value !== true)) fail()
  const roles = own(value, "roles")
  if (!Array.isArray(roles) || roles.length > DISCORD_LIMITS.guildRoles || roles.some(role => !roleIds.has(id(role)) || role === guildId) || new Set(roles).size !== roles.length) fail()
  const pending = Object.hasOwn(value, "pending") ? value.pending : null
  if (Object.hasOwn(value, "pending") && typeof pending !== "boolean") fail()
  const timeout = own(value, "communication_disabled_until")
  const until = timeout === null ? null : normalizeExactIsoTimestamp(timeout)
  return { raw: value as unknown as DiscordGuildMember, bot, witness: { userId, bot, roles: [...roles].sort(), pending, timeoutUntil: until } }
}
function roles(raw: unknown, guildId: string): DiscordRole[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > DISCORD_LIMITS.guildRoles) fail()
  const seen = new Set<string>()
  const result = raw.map(item => { const row = data(item); const roleId = id(own(row, "id")); if (seen.has(roleId) || typeof own(row, "managed") !== "boolean") fail(); seen.add(roleId); bits(own(row, "permissions")); flag(own(row, "position")); text(own(row, "name"), 256); return row as unknown as DiscordRole })
  const everyone = result.find(role => role.id === guildId)
  if (!everyone || everyone.position !== 0 || everyone.managed || everyone.name !== "@everyone") fail()
  return result
}
function channel(raw: unknown, guildId: string, channelId: string, type: 4 | 13, roleIds: ReadonlySet<string>): DiscordChannel {
  const value = data(raw)
  if (id(own(value, "id")) !== channelId || id(own(value, "guild_id")) !== guildId || own(value, "type") !== type || (BigInt(flag(own(value, "flags"))) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n) fail()
  text(own(value, "name"), 256)
  const parentId = own(value, "parent_id")
  if (parentId !== null && (id(parentId) === channelId || type === 4)) fail()
  const overwrites = own(value, "permission_overwrites")
  if (!Array.isArray(overwrites) || overwrites.length > DISCORD_LIMITS.channelPermissionOverwrites) fail()
  const seen = new Set<string>()
  for (const item of overwrites) {
    const row = data(item, ["id", "type", "allow", "deny"]), rowId = id(own(row, "id")), rowType = own(row, "type")
    const allow = bits(own(row, "allow"), true), deny = bits(own(row, "deny"), true)
    if (rowType !== 0 && rowType !== 1 || rowType === 0 && !roleIds.has(rowId) || (BigInt(allow) & BigInt(deny)) !== 0n || seen.has(`${rowType}:${rowId}`)) fail()
    seen.add(`${rowType}:${rowId}`)
  }
  return value as unknown as DiscordChannel
}
function api(error: unknown): { status: number; code: number | "unknown" } | null {
  if (!error || typeof error !== "object" || utilTypes.isProxy(error) || Object.getPrototypeOf(error) !== DiscordApiError.prototype) return null
  const status = Object.getOwnPropertyDescriptor(error, "status"), code = Object.getOwnPropertyDescriptor(error, "code")
  if (!status || !("value" in status) || !Number.isSafeInteger(status.value) || status.value < 100 || status.value > 599) return null
  return { status: status.value as number, code: code && "value" in code && Number.isSafeInteger(code.value) && code.value >= 0 ? code.value as number : "unknown" }
}
function receipt(activityId: string, request: NormalizedStageParticipantChangeRequest, digest: string, timestamp: string, status: OperationReceipt["status"], acknowledged: boolean, error: string | null = null): OperationReceipt {
  return { kind: KIND, activityId, guildId: request.guildId, operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: 1, timestamp, status, error, verification: status === "completed" ? "match" : null, resourceId: status === "completed" || status === "uncertain" && acknowledged ? request.userId : null }
}
function activity(activityId: string, request: NormalizedStageParticipantChangeRequest, digest: string, timestamp: string, status: "pending" | "failed" | "uncertain" | "completed", error: string | null = null): ActivityEntry {
  return { kind: KIND, action: request.action, channelId: request.channelId, guildId: request.guildId, userId: request.userId, requestedSuppressed: request.suppressed, id: activityId, operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION, timestamp, status, error, verification: status === "completed" ? "match" : null }
}
export function normalizeStageParticipantAuditRequest(value: unknown): StageParticipantAuditRequest { return normalizeStageParticipantIds(value) }
export function normalizeStageParticipantChangeRequest(value: unknown): NormalizedStageParticipantChangeRequest {
  try {
    const input = data(captureStageParticipantValue(value), ["action", "guildId", "channelId", "userId", "suppressed", "auditReason", "operationKey"])
    const ids = normalizeStageParticipantIds({ guildId: own(input, "guildId"), channelId: own(input, "channelId"), userId: own(input, "userId") })
    if (own(input, "action") !== "set-suppressed" || typeof own(input, "suppressed") !== "boolean" || typeof own(input, "auditReason") !== "string" || typeof own(input, "operationKey") !== "string") fail()
    const auditReason = input.auditReason as string, operationKey = input.operationKey as string
    encodeDiscordAuditReason(auditReason)
    return Object.freeze({ ...ids, action: "set-suppressed", suppressed: input.suppressed as boolean, auditReason, operationKey, operationKeyHash: operationKeyHash(operationKey) })
  } catch { throw new RangeError("Stage participant change request is invalid") }
}

export class StageParticipantService {
  readonly #client: StageParticipantServiceClient
  readonly #policy: StageParticipantServiceOptions["policy"]
  readonly #activity: ActivityStore
  readonly #operations: OperationStore
  readonly #applicationId: string | undefined
  readonly #botId: string | undefined
  readonly #clock: () => Date
  readonly #key: Uint8Array
  readonly #randomId: () => string
  constructor(options: StageParticipantServiceOptions) { this.#client = options.client; this.#policy = options.policy; this.#activity = options.activityStore; this.#operations = options.operationStore; this.#applicationId = options.expectedApplicationId; this.#botId = options.expectedBotId; this.#clock = options.clock ?? (() => new Date()); this.#randomId = options.randomId ?? randomUUID; this.#key = options.planKey ? new Uint8Array(options.planKey) : createReviewedPlanKey() }
  #timestamp(): string { return normalizeExactIsoTimestamp(this.#clock().toISOString()) }
  #requestDigest(applicationId: string, botId: string, request: NormalizedStageParticipantChangeRequest): string { return reviewedPlanDigest(this.#key, { domain: REQUEST_DOMAIN, applicationId, botId, request }) }
  async #read<T>(read: () => Promise<T>, options: RequestOptions): Promise<T> { try { abort(options); const value = captureStageParticipantValue(await read()); abort(options); return value } catch { fail() } }
  async #stored(request: NormalizedStageParticipantChangeRequest): Promise<OperationReceipt | undefined> { const value = await this.#operations.get(KIND, request.operationKeyHash); return value === undefined ? undefined : captureStageParticipantValue(value) }
  async #state(applicationId: string, botId: string, ids: StageParticipantAuditRequest, options: RequestOptions, request?: NormalizedStageParticipantChangeRequest, reserved?: Reserved): Promise<State> {
    if (id(applicationId) !== id(this.#applicationId) || id(botId) !== id(this.#botId) || ids.userId === botId) fail()
    abort(options)
    this.#policy.assertStageParticipantAuditable(ids.guildId, ids.channelId)
    let writePolicy = true
    if (request) this.#policy.assertStageParticipantChangeable(ids.guildId, ids.channelId, ids.userId)
    else { try { this.#policy.assertStageParticipantChangeable(ids.guildId, ids.channelId, ids.userId) } catch { writePolicy = false } }
    if (!this.#client.getStageParticipantVoiceState || request && !this.#client.setStageParticipantSuppressed) fail()
    if (request) { const stored = await this.#stored(request); if (reserved ? !isDeepStrictEqual(stored, reserved.receipt) || reserved.requestDigest !== this.#requestDigest(applicationId, botId, request) : stored !== undefined) fail() }
    const app = data(await this.#read(() => this.#client.getCurrentApplication(options), options)), user = data(await this.#read(() => this.#client.getCurrentUser(options), options)), appBot = data(own(app, "bot"))
    if (id(own(app, "id")) !== applicationId || id(own(user, "id")) !== botId || own(user, "bot") !== true || id(own(appBot, "id")) !== botId || own(appBot, "bot") !== true || Object.hasOwn(user, "system") && user.system !== false || Object.hasOwn(appBot, "system") && appBot.system !== false) fail()
    const [rawGuild, rawBot, rawTarget, rawRoles, rawChannel] = await Promise.all([
      this.#read(() => this.#client.getGuild(ids.guildId, options), options), this.#read(() => this.#client.getGuildMember(ids.guildId, botId, options), options), this.#read(() => this.#client.getGuildMember(ids.guildId, ids.userId, options), options), this.#read(() => this.#client.getGuildRoles(ids.guildId, options), options), this.#read(() => this.#client.getChannel(ids.channelId, options), options),
    ])
    const guild = data(rawGuild); if (id(own(guild, "id")) !== ids.guildId) fail(); const ownerId = id(own(guild, "owner_id")), roleInventory = roles(rawRoles, ids.guildId), roleIds = new Set(roleInventory.map(role => role.id))
    const bot = member(rawBot, botId, roleIds, ids.guildId, true), target = member(rawTarget, ids.userId, roleIds, ids.guildId, false), stage = channel(rawChannel, ids.guildId, ids.channelId, 13, roleIds)
    const botWitness = data(bot.witness)
    if (botWitness.pending !== false || botWitness.timeoutUntil !== null && exactIsoTimestampInstant(botWitness.timeoutUntil) > BigInt(this.#clock().getTime()) * 1_000_000n) fail()
    const parent = stage.parent_id === null ? null : channel(await this.#read(() => this.#client.getChannel(stage.parent_id!, options), options), ids.guildId, stage.parent_id!, 4, roleIds)
    const botGuild = evaluateGuildMemberPermissions({ guildId: ids.guildId, member: bot.raw, roles: roleInventory }), targetGuild = evaluateGuildMemberPermissions({ guildId: ids.guildId, member: target.raw, roles: roleInventory })
    if (!botGuild.complete || !targetGuild.complete || unknownDiscordPermissionBits(BigInt(botGuild.effectivePermissions)) !== 0n || unknownDiscordPermissionBits(BigInt(targetGuild.effectivePermissions)) !== 0n) fail()
    const permission = evaluatePrincipalPermissions({ channel: stage, permissionChannel: stage, guildId: ids.guildId, guildOwnerId: ownerId, roles: roleInventory, subject: { id: botId, kind: "member", member: bot.raw }, requestedPermissions: [...READ_PERMISSIONS, "MUTE_MEMBERS"] })
    if (permission.confidence !== "complete" || permission.unknownPermissionBits !== "0" || !READ_PERMISSIONS.every(name => permission.effectivePermissionNames.includes(name)) || READ_PERMISSIONS.some(name => permission.ineffectivePermissions.includes(name))) fail()
    const reason: ChangeReason = !writePolicy ? "write-policy" : !this.#client.setStageParticipantSuppressed ? "transport-unavailable" : ids.userId === ownerId ? "owner" : targetGuild.administrator ? "administrator" : botGuild.highestRolePosition <= targetGuild.highestRolePosition ? "hierarchy" : data(target.witness).pending === true ? "pending-member" : data(target.witness).pending === null ? "pending-state-unavailable" : !permission.effectivePermissionNames.includes("MUTE_MEMBERS") || permission.ineffectivePermissions.includes("MUTE_MEMBERS") ? "missing-mute-members" : "allowed"
    if (request && reason !== "allowed") fail()
    const voice = snapshotStageParticipantVoice(await this.#read(() => this.#client.getStageParticipantVoiceState!(ids.guildId, ids.userId, options), options), { guildId: ids.guildId, channelId: ids.channelId, userId: ids.userId })
    const botKind: StageParticipantBotKind = target.bot.state === "omitted" ? "unknown" : target.bot.value ? "bot" : "non-bot"
    const audit: StageParticipantAuditResult = { applicationId, botId, guild: { id: ids.guildId }, channel: { id: ids.channelId, name: stage.name!, type: "stage" }, member: { id: ids.userId, bot: target.bot }, state: stageParticipantVoiceView(voice), canChange: { allowed: reason === "allowed", reason, localPolicy: true }, permission: { requiredReadPermissions: READ_PERMISSIONS, requiredChangePermission: "MUTE_MEMBERS", effectivePermissionNames: [...permission.effectivePermissionNames], effectivePermissions: permission.effectivePermissions, unknownPermissionBits: "0" }, privacy: PRIVACY, reviewReasonSentToDiscord: false, schemaVersion: SCHEMA_VERSION, status: "ok" }
    return Object.freeze({ audit, voice, botKind, witness: { guildId: ids.guildId, ownerId, bot: bot.witness, target: target.witness, roles: roleInventory.map(role => ({ id: role.id, permissions: role.permissions, position: role.position, managed: role.managed })), stage: { id: stage.id, name: stage.name, type: stage.type, guildId: stage.guild_id, parentId: stage.parent_id, flags: stage.flags, overwrites: stage.permission_overwrites }, parent: parent === null ? null : { id: parent.id, type: parent.type, flags: parent.flags, parentId: parent.parent_id, overwrites: parent.permission_overwrites }, voice, permission: audit.permission } })
  }
  async #review(applicationId: string, botId: string, request: NormalizedStageParticipantChangeRequest, options: RequestOptions, reserved?: Reserved): Promise<Review> {
    const state = await this.#state(applicationId, botId, request, options, request, reserved), createdAt = this.#timestamp(), writeRequired = !(request.suppressed && state.voice.suppressed && state.voice.requestToSpeakTimestamp.state === "null")
    const postcondition = compileStageParticipantPostcondition({ suppressed: request.suppressed, botKind: state.botKind })
    const warnings = ["Suppression controls do not prove audio transmission or uninterrupted voice occupancy", "Request timestamp effects are observed under a reviewed local acceptance rule; server time and causation are unverified", "Channel labels and observed request timestamps are transient untrusted Discord content"]
    const risks = ["One exact non-retried Stage voice-state PATCH; no automatic rejoin, repair or rollback", "An uncertain outcome quarantines subsequent same-member voice changes"]
    const digest = reviewedPlanDigest(this.#key, { domain: PLAN_DOMAIN, applicationId, botId, request, state: state.witness, postcondition, writeRequired })
    const { status: _status, ...audit } = state.audit
    return { state, plan: { ...audit, action: request.action, requestedSuppressed: request.suppressed, auditReason: request.auditReason, createdAt, digest, operationKeyHash: request.operationKeyHash, writeRequired, postcondition, status: writeRequired ? "planned" : "already-current", warnings, risks } }
  }
  async audit(applicationId: string, botId: string, value: StageParticipantAuditRequest, suppliedOptions: RequestOptions = {}): Promise<StageParticipantAuditResult> { const ids = normalizeStageParticipantAuditRequest(value), options = captureStageParticipantRequestOptions(suppliedOptions); try { return (await this.#state(applicationId, botId, ids, options)).audit } catch { fail() } }
  async plan(applicationId: string, botId: string, value: StageParticipantChangeRequest, suppliedOptions: RequestOptions = {}): Promise<StageParticipantChangePlan> { const request = normalizeStageParticipantChangeRequest(value), options = captureStageParticipantRequestOptions(suppliedOptions); try { return (await this.#review(applicationId, botId, request, options)).plan } catch { fail() } }
  execute(applicationId: string, botId: string, value: StageParticipantChangeRequest, digest: string, suppliedOptions: RequestOptions = {}): Promise<StageParticipantChangeResult> {
    const request = normalizeStageParticipantChangeRequest(value), options = captureStageParticipantRequestOptions(suppliedOptions)
    if (typeof digest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(digest)) throw new RangeError("Stage participant plan digest is invalid")
    return withMemberVoiceTargetLock(this.#operations, request.guildId, request.userId, () => this.#execute(applicationId, botId, request, digest, options), () => new MemberVoiceExecutionError("Stage participant is blocked by an uncertain prior same-member voice operation", { action: request.action, guildId: request.guildId, channelId: request.channelId, userId: request.userId, operationKeyHash: request.operationKeyHash, planDigest: digest, status: "blocked-prior-uncertain", schemaVersion: SCHEMA_VERSION }))
  }
  async #execute(applicationId: string, botId: string, request: NormalizedStageParticipantChangeRequest, digest: string, options: RequestOptions): Promise<StageParticipantChangeResult> {
    let reviewed: Review
    try { reviewed = await this.#review(applicationId, botId, request, options) } catch { throw new MemberVoicePlanChangedError(digest, UNAVAILABLE) }
    if (reviewed.plan.digest !== digest) throw new MemberVoicePlanChangedError(digest, reviewed.plan.digest)
    const base = { action: request.action, guildId: request.guildId, channelId: request.channelId, userId: request.userId, requestedSuppressed: request.suppressed, operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION, reviewReasonSentToDiscord: false as const }
    const selection = { suppressed: request.suppressed, botKind: reviewed.state.botKind }
    if (!reviewed.plan.writeRequired) return { ...base, activityId: null, observed: reviewed.plan.state, postconditionObserved: compareStageParticipantVoice(reviewed.state.voice, reviewed.state.voice, selection), responseMatched: false, readbackMatched: true, status: "already-current" }
    let activityId: string, pending: Readonly<OperationReceipt>, reserved: Reserved
    try { activityId = text(this.#randomId(), 128); if (!/^[A-Za-z0-9_-]+$/u.test(activityId)) fail(); pending = captureStageParticipantValue(receipt(activityId, request, digest, this.#timestamp(), "pending", false)); reserved = Object.freeze({ receipt: pending, requestDigest: this.#requestDigest(applicationId, botId, request) }) } catch { fail() }
    const owns = (stored: unknown) => isDeepStrictEqual(stored, pending) && reserved.requestDigest === this.#requestDigest(applicationId, botId, request)
    let reservationCreated = false, owned = false, audited = false, auditAttempted = false, started = false, acknowledged = false
    let observed: StageParticipantVoiceSnapshot | null = null, comparison: StageParticipantVoiceComparison | null = null
    try {
      const reservation = data(captureStageParticipantValue(await this.#operations.reserve(captureStageParticipantValue({ ...pending }))), ["created", "receipt"])
      if (own(reservation, "created") !== true || !isDeepStrictEqual(own(reservation, "receipt"), pending)) fail()
      reservationCreated = true
      owned = false; auditAttempted = true
      await this.#activity.append(captureStageParticipantValue(activity(activityId, request, digest, this.#timestamp(), "pending")))
      audited = true
      owned = false
      reviewed = await this.#review(applicationId, botId, request, options, reserved)
      if (reviewed.plan.digest !== digest || !reviewed.plan.writeRequired) throw new MemberVoicePlanChangedError(digest, reviewed.plan.digest)
      const mutation = this.#client.setStageParticipantSuppressed!.bind(this.#client), input = Object.freeze({ channelId: request.channelId, suppressed: request.suppressed })
      owned = false
      const stored = await this.#stored(request)
      if (!owns(stored)) fail()
      owned = true
      abort(options)
      started = true
      const response: unknown = await mutation(request.guildId, request.userId, input, options)
      if (response !== undefined) fail()
      acknowledged = true
      abort(options)
      observed = snapshotStageParticipantVoice(await this.#read(() => this.#client.getStageParticipantVoiceState!(request.guildId, request.userId, options), options), { guildId: request.guildId, channelId: request.channelId, userId: request.userId })
      comparison = compareStageParticipantVoice(reviewed.state.voice, observed, selection)
      abort(options)
    } catch (error) {
      const provider = api(error), errorCode = provider ? `DiscordApiError.${provider.status}.${provider.code}` : "StageParticipantVerificationError"
      let status: "failed" | "uncertain" = !started || !acknowledged && provider !== null && provider.status >= 400 && provider.status < 500 && provider.status !== 408 && provider.status !== 429 ? "failed" : "uncertain"
      let operationRecordError: string | null = "ReservationOwnershipUnconfirmed", activityRecordError: string | null = null
      owned = false
      if (reservationCreated) {
        try { const terminal = receipt(activityId, request, digest, this.#timestamp(), status, acknowledged, errorCode), finish = this.#operations.finish.bind(this.#operations); const stored = await this.#stored(request); if (owns(stored)) { owned = true; await finish(terminal); operationRecordError = null } } catch { operationRecordError = owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed" }
      }
      if (!owned) status = "uncertain"
      if (audited) { try { await this.#activity.append(activity(activityId, request, digest, this.#timestamp(), status, errorCode)) } catch { activityRecordError = "ActivityRecordError" } }
      throw new MemberVoiceExecutionError("Stage participant change did not complete with a verified outcome", { ...base, activityId, error: errorCode, operationRecordError, activityRecordError, status: auditAttempted && !audited && owned ? "blocked-audit-failed" : status, ...(auditAttempted && !audited ? { auditStatus: "blocked-audit-failed" } : {}), responseMatched: acknowledged })
    }
    const result: StageParticipantChangeResult = { ...base, activityId, observed: stageParticipantVoiceView(observed!), postconditionObserved: comparison!, responseMatched: true, readbackMatched: true, status: "completed" }
    try { owned = false; const terminal = receipt(activityId, request, digest, this.#timestamp(), "completed", true), finish = this.#operations.finish.bind(this.#operations); const stored = await this.#stored(request); if (!owns(stored)) fail(); owned = true; await finish(terminal) }
    catch { try { await this.#activity.append(activity(activityId, request, digest, this.#timestamp(), "uncertain", "OperationRecordError")) } catch {} throw new MemberVoiceExecutionError("Stage participant change completed but its operation record failed", { ...result, status: owned ? "completed-operation-record-failed" : "uncertain", operationRecordError: owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed" }) }
    try { await this.#activity.append(activity(activityId, request, digest, this.#timestamp(), "completed")) } catch { throw new MemberVoiceExecutionError("Stage participant change completed but final activity recording failed", { ...result, status: "completed-audit-failed", activityRecordError: "ActivityRecordError" }) }
    return result
  }
}
