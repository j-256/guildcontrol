import { randomUUID } from "node:crypto"
import { isDeepStrictEqual, types as utilTypes } from "node:util"
import type { ActivityEntry, ActivityStore } from "./activity-log.js"
import { DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import { encodeDiscordAuditReason, type DiscordClient } from "./discord-client.js"
import { DiscordApiError, MemberVoiceEvidenceError, MemberVoiceExecutionError, MemberVoicePlanChangedError } from "./errors.js"
import { exactIsoTimestampInstant, normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import { withMemberVoiceTargetLock } from "./member-voice-service.js"
import { operationKeyHash, type OperationReceipt, type OperationStore } from "./operation-store.js"
import { evaluateGuildMemberPermissions, evaluatePrincipalPermissions, unknownDiscordPermissionBits, type DiscordPermissionName } from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, REVIEWED_PLAN_DIGEST_PATTERN, reviewedPlanDigest } from "./reviewed-plan.js"
import { captureStageSelfValue, captureStageSelfRequestOptions, normalizeStageSelfIds, normalizeStageSelfSelection, snapshotStageSelfVoice, stageSelfVoiceView, compileStageSelfPostcondition, compareStageSelfVoice, stageSelfSelectionMatches, assertStageSelfRequestDeadline, assertStageSelfDispatchDeadline, type StageSelfSelection, type StageSelfSelectedField, type StageSelfVoiceSnapshot, type StageSelfVoiceView, type StageSelfPostcondition, type StageSelfVoiceComparison } from "./stage-self.js"
import { parseStageVoiceMember, parseStageVoiceRoles, parseStageVoiceChannel } from "./stage-voice-authority.js"
import type { RequestOptions } from "./types.js"

export interface StageSelfAuditRequest { guildId: string; channelId: string }
export interface StageSelfChangeRequest extends StageSelfAuditRequest, StageSelfSelection { action: "set-state"; auditReason: string; operationKey: string }
export interface NormalizedStageSelfChangeRequest extends StageSelfChangeRequest { operationKeyHash: string }
type ChangeReason = "allowed" | "write-policy" | "missing-mute-members" | "missing-request-to-speak" | "transport-unavailable"
type Eligibility = { allowed: boolean; reason: ChangeReason }
export interface StageSelfAuditResult {
  applicationId: string
  botId: string
  guild: { id: string }
  channel: { id: string; name: string; type: "stage" }
  member: { id: string; bot: { state: "reported"; value: true } }
  state: StageSelfVoiceView
  canChange: { suppress: Eligibility; unsuppress: Eligibility; setRequest: Eligibility; clearRequest: Eligibility; localPolicy: true }
  permission: { requiredReadPermissions: readonly ["VIEW_CHANNEL", "CONNECT"]; conditionalPermissions: { unsuppress: "MUTE_MEMBERS"; setRequest: "REQUEST_TO_SPEAK" }; effectivePermissionNames: DiscordPermissionName[]; effectivePermissions: string; unknownPermissionBits: "0" }
  privacy: { persistence: "content-free-outcomes-only"; profiles: "omitted"; session: "private-witness-only"; unknownValues: "omitted"; text: "selected-transient-untrusted" }
  reviewReasonSentToDiscord: false
  schemaVersion: number
  status: "ok"
}
export interface StageSelfChangePlan extends Omit<StageSelfAuditResult, "status"> {
  action: "set-state"
  requested: StageSelfSelection
  selectedFields: StageSelfSelectedField[]
  auditReason: string
  createdAt: string
  digest: string
  operationKeyHash: string
  writeRequired: boolean
  postcondition: StageSelfPostcondition
  status: "planned" | "already-current"
  risks: readonly string[]
  warnings: readonly string[]
}
export interface StageSelfChangeResult {
  action: "set-state"
  activityId: string | null
  guildId: string
  channelId: string
  userId: string
  requested: StageSelfSelection
  observed: StageSelfVoiceView
  postconditionObserved: StageSelfVoiceComparison
  responseMatched: boolean
  readbackMatched: true
  reviewReasonSentToDiscord: false
  operationKeyHash: string
  planDigest: string
  schemaVersion: number
  status: "already-current" | "completed"
}
export interface StageSelfServiceClient extends Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getGuild" | "getGuildMember" | "getGuildRoles" | "getChannel"> {
  getCurrentStageVoiceState?: (guildId: string, options?: RequestOptions) => Promise<unknown>
  setCurrentStageState?: (guildId: string, input: { channelId: string; suppressed?: boolean; requestToSpeakTimestamp?: string | null }, options?: RequestOptions) => Promise<void>
}
export interface StageSelfServiceOptions {
  client: StageSelfServiceClient
  policy: Pick<ScopePolicy, "assertStageSelfAuditable" | "assertStageSelfChangeable">
  activityStore: ActivityStore
  operationStore: OperationStore
  expectedApplicationId?: string
  expectedBotId?: string
  clock?: () => Date
  planKey?: Uint8Array
  randomId?: () => string
}
type Data = Record<string, unknown>
interface State { audit: StageSelfAuditResult; voice: StageSelfVoiceSnapshot; witness: unknown }
interface Review { plan: StageSelfChangePlan; state: State }
interface Reserved { receipt: Readonly<OperationReceipt>; requestDigest: string }
const KIND = "stage-self-change"
const PLAN_DOMAIN = "guildcontrol-stage-self-plan.v1"
const REQUEST_DOMAIN = "guildcontrol-stage-self-request.v1"
const TIMESTAMP_DOMAIN = "guildcontrol-stage-self-request-timestamp.v1"
const UNAVAILABLE = "stage-self-state-unavailable"
const READ_PERMISSIONS = Object.freeze(["VIEW_CHANNEL", "CONNECT"] as const)
const ABORT = AbortSignal.prototype.throwIfAborted
const PRIVACY = Object.freeze({ persistence: "content-free-outcomes-only", profiles: "omitted", session: "private-witness-only", unknownValues: "omitted", text: "selected-transient-untrusted" } as const)
function fail(): never { throw new MemberVoiceEvidenceError("Discord self Stage evidence is invalid or unavailable") }
function id(value: unknown): string { if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail(); return value }
function data(value: unknown, keys?: readonly string[]): Data { if (!value || typeof value !== "object" || Array.isArray(value)) fail(); const result = value as Data; if (keys && Reflect.ownKeys(result).some(key => typeof key !== "string" || !keys.includes(key))) fail(); return result }
function own(value: Data, key: string): unknown { if (!Object.hasOwn(value, key)) fail(); return value[key] }
function text(value: unknown, maximum: number): string { if (typeof value !== "string" || value.length > maximum) fail(); return value }
function abort(options: RequestOptions): void { if (options.signal) ABORT.call(options.signal) }
function selection(request: StageSelfSelection): StageSelfSelection { return Object.freeze({ ...(Object.hasOwn(request, "suppressed") ? { suppressed: request.suppressed } : {}), ...(Object.hasOwn(request, "requestToSpeakTimestamp") ? { requestToSpeakTimestamp: request.requestToSpeakTimestamp } : {}) }) }
function api(error: unknown): { status: number; code: number | "unknown" } | null {
  if (!error || typeof error !== "object" || utilTypes.isProxy(error) || Object.getPrototypeOf(error) !== DiscordApiError.prototype) return null
  const status = Object.getOwnPropertyDescriptor(error, "status"), code = Object.getOwnPropertyDescriptor(error, "code")
  if (!status || !("value" in status) || !Number.isSafeInteger(status.value) || status.value < 100 || status.value > 599) return null
  return { status: status.value as number, code: code && "value" in code && Number.isSafeInteger(code.value) && code.value >= 0 ? code.value as number : "unknown" }
}
function receipt(activityId: string, botId: string, request: NormalizedStageSelfChangeRequest, digest: string, timestamp: string, status: OperationReceipt["status"], acknowledged: boolean, error: string | null = null): OperationReceipt {
  return { kind: KIND, activityId, guildId: request.guildId, operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: 1, timestamp, status, error, verification: status === "completed" ? "match" : null, resourceId: status === "completed" || status === "uncertain" && acknowledged ? botId : null }
}
export function normalizeStageSelfAuditRequest(value: unknown): StageSelfAuditRequest { return normalizeStageSelfIds(value) }
export function normalizeStageSelfChangeRequest(value: unknown): NormalizedStageSelfChangeRequest {
  try {
    const input = data(captureStageSelfValue(value), ["action", "guildId", "channelId", "suppressed", "requestToSpeakTimestamp", "auditReason", "operationKey"])
    const ids = normalizeStageSelfIds({ guildId: own(input, "guildId"), channelId: own(input, "channelId") })
    if (own(input, "action") !== "set-state" || typeof own(input, "auditReason") !== "string" || typeof own(input, "operationKey") !== "string") fail()
    const selected = normalizeStageSelfSelection(selection(input as StageSelfSelection)), auditReason = input.auditReason as string, operationKey = input.operationKey as string
    encodeDiscordAuditReason(auditReason)
    return Object.freeze({ ...ids, ...selected, action: "set-state", auditReason, operationKey, operationKeyHash: operationKeyHash(operationKey) })
  } catch { throw new RangeError("Self Stage change request is invalid") }
}

export class StageSelfService {
  readonly #client: StageSelfServiceClient
  readonly #policy: StageSelfServiceOptions["policy"]
  readonly #activity: ActivityStore
  readonly #operations: OperationStore
  readonly #applicationId: string | undefined
  readonly #botId: string | undefined
  readonly #clock: () => Date
  readonly #key: Uint8Array
  readonly #randomId: () => string
  constructor(options: StageSelfServiceOptions) { this.#client = options.client; this.#policy = options.policy; this.#activity = options.activityStore; this.#operations = options.operationStore; this.#applicationId = options.expectedApplicationId; this.#botId = options.expectedBotId; this.#clock = options.clock ?? (() => new Date()); this.#randomId = options.randomId ?? randomUUID; this.#key = options.planKey ? new Uint8Array(options.planKey) : createReviewedPlanKey() }
  #sample(): number { const value = this.#clock().getTime(); if (!Number.isSafeInteger(value)) fail(); return value }
  #timestamp(): string { return normalizeExactIsoTimestamp(this.#clock().toISOString()) }
  #requestDigest(applicationId: string, botId: string, request: NormalizedStageSelfChangeRequest): string { return reviewedPlanDigest(this.#key, { domain: REQUEST_DOMAIN, applicationId, botId, request }) }
  #activityEntry(activityId: string, botId: string, request: NormalizedStageSelfChangeRequest, digest: string, timestamp: string, status: "pending" | "failed" | "uncertain" | "completed", error: string | null = null): ActivityEntry {
    return { kind: KIND, action: request.action, channelId: request.channelId, guildId: request.guildId, userId: botId, requestedSelfSuppressed: Object.hasOwn(request, "suppressed") ? request.suppressed! : null, requestTimestampAction: !Object.hasOwn(request, "requestToSpeakTimestamp") ? "preserve" : request.requestToSpeakTimestamp === null ? "clear" : "set", requestTimestampHash: typeof request.requestToSpeakTimestamp === "string" ? reviewedPlanDigest(this.#key, { domain: TIMESTAMP_DOMAIN, timestamp: request.requestToSpeakTimestamp }) : null, id: activityId, operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION, timestamp, status, error, verification: status === "completed" ? "match" : null }
  }
  async #read<T>(read: () => Promise<T>, options: RequestOptions): Promise<T> { try { abort(options); const value = captureStageSelfValue(await read()); abort(options); return value } catch { fail() } }
  async #stored(request: NormalizedStageSelfChangeRequest): Promise<OperationReceipt | undefined> { const value = await this.#operations.get(KIND, request.operationKeyHash); return value === undefined ? undefined : captureStageSelfValue(value) }
  async #state(applicationId: string, botId: string, ids: StageSelfAuditRequest, options: RequestOptions, request?: NormalizedStageSelfChangeRequest, reserved?: Reserved): Promise<State> {
    if (id(applicationId) !== id(this.#applicationId) || id(botId) !== id(this.#botId)) fail()
    abort(options)
    this.#policy.assertStageSelfAuditable(ids.guildId, ids.channelId)
    let writePolicy = true
    if (request) this.#policy.assertStageSelfChangeable(ids.guildId, ids.channelId)
    else { try { this.#policy.assertStageSelfChangeable(ids.guildId, ids.channelId) } catch { writePolicy = false } }
    if (!this.#client.getCurrentStageVoiceState || request && !this.#client.setCurrentStageState) fail()
    if (request) { const stored = await this.#stored(request); if (reserved ? !isDeepStrictEqual(stored, reserved.receipt) || reserved.requestDigest !== this.#requestDigest(applicationId, botId, request) : stored !== undefined) fail() }
    const app = data(await this.#read(() => this.#client.getCurrentApplication(options), options)), user = data(await this.#read(() => this.#client.getCurrentUser(options), options)), appBot = data(own(app, "bot"))
    if (id(own(app, "id")) !== applicationId || id(own(user, "id")) !== botId || own(user, "bot") !== true || id(own(appBot, "id")) !== botId || own(appBot, "bot") !== true || Object.hasOwn(user, "system") && user.system !== false || Object.hasOwn(appBot, "system") && appBot.system !== false) fail()
    const [rawGuild, rawBot, rawRoles, rawChannel] = await Promise.all([
      this.#read(() => this.#client.getGuild(ids.guildId, options), options), this.#read(() => this.#client.getGuildMember(ids.guildId, botId, options), options), this.#read(() => this.#client.getGuildRoles(ids.guildId, options), options), this.#read(() => this.#client.getChannel(ids.channelId, options), options),
    ])
    const guild = data(rawGuild); if (id(own(guild, "id")) !== ids.guildId) fail()
    const ownerId = id(own(guild, "owner_id")), roleInventory = parseStageVoiceRoles(rawRoles, ids.guildId), roleIds = roleInventory.map(role => role.id)
    const bot = parseStageVoiceMember(rawBot, botId, roleIds, ids.guildId, true), stage = parseStageVoiceChannel(rawChannel, ids.guildId, ids.channelId, 13, roleIds)
    if (bot.witness.pending !== false || bot.witness.timeoutUntil !== null && exactIsoTimestampInstant(bot.witness.timeoutUntil) > BigInt(this.#sample()) * 1_000_000n) fail()
    const parent = stage.parent_id === null ? null : parseStageVoiceChannel(await this.#read(() => this.#client.getChannel(stage.parent_id!, options), options), ids.guildId, stage.parent_id!, 4, roleIds)
    const botGuild = evaluateGuildMemberPermissions({ guildId: ids.guildId, member: bot.raw, roles: roleInventory })
    if (!botGuild.complete || unknownDiscordPermissionBits(BigInt(botGuild.effectivePermissions)) !== 0n) fail()
    const permission = evaluatePrincipalPermissions({ channel: stage, permissionChannel: stage, guildId: ids.guildId, guildOwnerId: ownerId, roles: roleInventory, subject: { id: botId, kind: "member", member: bot.raw }, requestedPermissions: [...READ_PERMISSIONS, "MUTE_MEMBERS", "REQUEST_TO_SPEAK"] })
    const has = (name: DiscordPermissionName) => permission.effectivePermissionNames.includes(name) && !permission.ineffectivePermissions.includes(name)
    if (permission.confidence !== "complete" || permission.unknownPermissionBits !== "0" || !READ_PERMISSIONS.every(has)) fail()
    const eligibility = (needed?: "MUTE_MEMBERS" | "REQUEST_TO_SPEAK"): Eligibility => { const reason: ChangeReason = !writePolicy ? "write-policy" : !this.#client.setCurrentStageState ? "transport-unavailable" : needed && !has(needed) ? needed === "MUTE_MEMBERS" ? "missing-mute-members" : "missing-request-to-speak" : "allowed"; return { allowed: reason === "allowed", reason } }
    const canChange: StageSelfAuditResult["canChange"] = { suppress: eligibility(), unsuppress: eligibility("MUTE_MEMBERS"), setRequest: eligibility("REQUEST_TO_SPEAK"), clearRequest: eligibility(), localPolicy: true }
    if (request && (Object.hasOwn(request, "suppressed") && !(request.suppressed ? canChange.suppress.allowed : canChange.unsuppress.allowed) || Object.hasOwn(request, "requestToSpeakTimestamp") && !(request.requestToSpeakTimestamp === null ? canChange.clearRequest.allowed : canChange.setRequest.allowed))) fail()
    const voice = snapshotStageSelfVoice(await this.#read(() => this.#client.getCurrentStageVoiceState!(ids.guildId, options), options), { guildId: ids.guildId, channelId: ids.channelId, userId: botId })
    const audit: StageSelfAuditResult = { applicationId, botId, guild: { id: ids.guildId }, channel: { id: ids.channelId, name: stage.name!, type: "stage" }, member: { id: botId, bot: { state: "reported", value: true } }, state: stageSelfVoiceView(voice), canChange, permission: { requiredReadPermissions: READ_PERMISSIONS, conditionalPermissions: { unsuppress: "MUTE_MEMBERS", setRequest: "REQUEST_TO_SPEAK" }, effectivePermissionNames: [...permission.effectivePermissionNames], effectivePermissions: permission.effectivePermissions, unknownPermissionBits: "0" }, privacy: PRIVACY, reviewReasonSentToDiscord: false, schemaVersion: SCHEMA_VERSION, status: "ok" }
    return Object.freeze({ audit, voice, witness: { guildId: ids.guildId, ownerId, bot: bot.witness, roles: roleInventory.map(role => ({ id: role.id, permissions: role.permissions, position: role.position, managed: role.managed })), stage: { id: stage.id, name: stage.name, type: stage.type, guildId: stage.guild_id, parentId: stage.parent_id, flags: stage.flags, overwrites: stage.permission_overwrites }, parent: parent === null ? null : { id: parent.id, name: parent.name, type: parent.type, flags: parent.flags, parentId: parent.parent_id, overwrites: parent.permission_overwrites }, voice, permission: audit.permission } })
  }
  async #review(applicationId: string, botId: string, request: NormalizedStageSelfChangeRequest, options: RequestOptions, reserved?: Reserved): Promise<Review> {
    const state = await this.#state(applicationId, botId, request, options, request, reserved), requested = selection(request)
    assertStageSelfRequestDeadline(requested, this.#sample())
    const createdAt = this.#timestamp(), writeRequired = !stageSelfSelectionMatches(state.voice, requested), postcondition = compileStageSelfPostcondition(requested)
    const warnings = ["Selected effects and preservation are a local acceptance rule, not an undocumented provider guarantee", "A reviewed request instant may become stale in transit; it is never rebased or rounded", "Session observations do not prove uninterrupted occupancy or audio transmission", "Channel labels and observed request timestamps are transient untrusted content"]
    const risks = ["One exact non-retried self Stage PATCH; no automatic join, audio connection, repair or rollback", "Compound provider precedence and precision are unverified; both desired values must read back exactly", "An uncertain outcome quarantines subsequent same-member voice changes"]
    const digest = reviewedPlanDigest(this.#key, { domain: PLAN_DOMAIN, applicationId, botId, request, state: state.witness, postcondition, writeRequired })
    const { status: _status, ...audit } = state.audit
    return { state, plan: { ...audit, action: request.action, requested, selectedFields: postcondition.selectedFields, auditReason: request.auditReason, createdAt, digest, operationKeyHash: request.operationKeyHash, writeRequired, postcondition, status: writeRequired ? "planned" : "already-current", warnings, risks } }
  }
  async audit(applicationId: string, botId: string, value: StageSelfAuditRequest, suppliedOptions: RequestOptions = {}): Promise<StageSelfAuditResult> { const ids = normalizeStageSelfAuditRequest(value), options = captureStageSelfRequestOptions(suppliedOptions); try { return (await this.#state(applicationId, botId, ids, options)).audit } catch { fail() } }
  async plan(applicationId: string, botId: string, value: StageSelfChangeRequest, suppliedOptions: RequestOptions = {}): Promise<StageSelfChangePlan> { const request = normalizeStageSelfChangeRequest(value), options = captureStageSelfRequestOptions(suppliedOptions); try { return (await this.#review(applicationId, botId, request, options)).plan } catch { fail() } }
  execute(applicationId: string, botId: string, value: StageSelfChangeRequest, digest: string, suppliedOptions: RequestOptions = {}): Promise<StageSelfChangeResult> {
    const request = normalizeStageSelfChangeRequest(value), options = captureStageSelfRequestOptions(suppliedOptions)
    if (typeof digest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(digest)) throw new RangeError("Self Stage plan digest is invalid")
    id(applicationId); id(botId)
    return withMemberVoiceTargetLock(this.#operations, request.guildId, botId, () => this.#execute(applicationId, botId, request, digest, options), () => new MemberVoiceExecutionError("Self Stage change is blocked by an uncertain prior same-member voice operation", { action: request.action, guildId: request.guildId, channelId: request.channelId, userId: botId, operationKeyHash: request.operationKeyHash, planDigest: digest, status: "blocked-prior-uncertain", schemaVersion: SCHEMA_VERSION }))
  }
  async #execute(applicationId: string, botId: string, request: NormalizedStageSelfChangeRequest, digest: string, options: RequestOptions): Promise<StageSelfChangeResult> {
    let reviewed: Review
    try { reviewed = await this.#review(applicationId, botId, request, options) } catch { throw new MemberVoicePlanChangedError(digest, UNAVAILABLE) }
    if (reviewed.plan.digest !== digest) throw new MemberVoicePlanChangedError(digest, reviewed.plan.digest)
    const requested = selection(request), base = { action: request.action, guildId: request.guildId, channelId: request.channelId, userId: botId, requested, operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION, reviewReasonSentToDiscord: false as const }
    if (!reviewed.plan.writeRequired) return { ...base, activityId: null, observed: reviewed.plan.state, postconditionObserved: compareStageSelfVoice(reviewed.state.voice, reviewed.state.voice, requested), responseMatched: false, readbackMatched: true, status: "already-current" }
    let activityId: string, pending: Readonly<OperationReceipt>, reserved: Reserved
    try { activityId = text(this.#randomId(), 128); if (!/^[A-Za-z0-9_-]+$/u.test(activityId)) fail(); pending = captureStageSelfValue(receipt(activityId, botId, request, digest, this.#timestamp(), "pending", false)); reserved = Object.freeze({ receipt: pending, requestDigest: this.#requestDigest(applicationId, botId, request) }) } catch { fail() }
    const owns = (stored: unknown) => isDeepStrictEqual(stored, pending) && reserved.requestDigest === this.#requestDigest(applicationId, botId, request)
    let reservationCreated = false, owned = false, audited = false, auditAttempted = false, started = false, acknowledged = false
    let observed: StageSelfVoiceSnapshot | null = null, comparison: StageSelfVoiceComparison | null = null
    try {
      const reservation = data(captureStageSelfValue(await this.#operations.reserve(captureStageSelfValue({ ...pending }))), ["created", "receipt"])
      if (own(reservation, "created") !== true || !isDeepStrictEqual(own(reservation, "receipt"), pending)) fail()
      reservationCreated = true
      owned = false; auditAttempted = true
      await this.#activity.append(captureStageSelfValue(this.#activityEntry(activityId, botId, request, digest, this.#timestamp(), "pending")))
      audited = true
      owned = false
      reviewed = await this.#review(applicationId, botId, request, options, reserved)
      if (reviewed.plan.digest !== digest || !reviewed.plan.writeRequired) throw new MemberVoicePlanChangedError(digest, reviewed.plan.digest)
      const mutation = this.#client.setCurrentStageState!.bind(this.#client), input = Object.freeze({ channelId: request.channelId, ...requested })
      owned = false
      const stored = await this.#stored(request)
      if (!owns(stored)) fail()
      owned = true
      abort(options)
      assertStageSelfDispatchDeadline(requested)
      started = true
      const response: unknown = await mutation(request.guildId, input, options)
      if (response !== undefined) fail()
      acknowledged = true
      abort(options)
      observed = snapshotStageSelfVoice(await this.#read(() => this.#client.getCurrentStageVoiceState!(request.guildId, options), options), { guildId: request.guildId, channelId: request.channelId, userId: botId })
      comparison = compareStageSelfVoice(reviewed.state.voice, observed, requested)
      abort(options)
    } catch (error) {
      const provider = api(error), errorCode = provider ? `DiscordApiError.${provider.status}.${provider.code}` : "StageSelfVerificationError"
      let status: "failed" | "uncertain" = !started || !acknowledged && provider !== null && provider.status >= 400 && provider.status < 500 && provider.status !== 408 && provider.status !== 429 ? "failed" : "uncertain"
      let operationRecordError: string | null = "ReservationOwnershipUnconfirmed", activityRecordError: string | null = null
      owned = false
      if (reservationCreated) {
        try { const terminal = receipt(activityId, botId, request, digest, this.#timestamp(), status, acknowledged, errorCode), finish = this.#operations.finish.bind(this.#operations); const stored = await this.#stored(request); if (owns(stored)) { owned = true; await finish(terminal); operationRecordError = null } } catch { operationRecordError = owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed" }
      }
      if (!owned) status = "uncertain"
      if (audited) { try { await this.#activity.append(this.#activityEntry(activityId, botId, request, digest, this.#timestamp(), status, errorCode)) } catch { activityRecordError = "ActivityRecordError" } }
      throw new MemberVoiceExecutionError("Self Stage change did not complete with a verified outcome", { ...base, activityId, error: errorCode, operationRecordError, activityRecordError, status: auditAttempted && !audited && owned ? "blocked-audit-failed" : status, ...(auditAttempted && !audited ? { auditStatus: "blocked-audit-failed" } : {}), responseMatched: acknowledged })
    }
    const result: StageSelfChangeResult = { ...base, activityId, observed: stageSelfVoiceView(observed!), postconditionObserved: comparison!, responseMatched: true, readbackMatched: true, status: "completed" }
    try { owned = false; const terminal = receipt(activityId, botId, request, digest, this.#timestamp(), "completed", true), finish = this.#operations.finish.bind(this.#operations); const stored = await this.#stored(request); if (!owns(stored)) fail(); owned = true; await finish(terminal) }
    catch { try { await this.#activity.append(this.#activityEntry(activityId, botId, request, digest, this.#timestamp(), "uncertain", "OperationRecordError")) } catch {} throw new MemberVoiceExecutionError("Self Stage change completed but its operation record failed", { ...result, status: owned ? "completed-operation-record-failed" : "uncertain", operationRecordError: owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed" }) }
    try { await this.#activity.append(this.#activityEntry(activityId, botId, request, digest, this.#timestamp(), "completed")) } catch { throw new MemberVoiceExecutionError("Self Stage change completed but final activity recording failed", { ...result, status: "completed-audit-failed", activityRecordError: "ActivityRecordError" }) }
    return result
  }
}
