import { randomUUID } from "node:crypto"
import { isDeepStrictEqual, types as utilTypes } from "node:util"
import type { ActivityStore, StageInstanceActivity } from "./activity-log.js"
import { DISCORD_CHANNEL_PERMISSION_NAMES, discordPermissionBitfield, evaluatePrincipalPermissions, unknownDiscordPermissionBits, type DiscordPermissionName } from "./permissions.js"
import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import { encodeDiscordAuditReason, StageAssociationTransportEvidenceError, type DiscordClient } from "./discord-client.js"
import { DiscordApiError, InteractionRateLimitError, StageInstanceEvidenceError, StageInstanceExecutionError, StageInstanceOperationConflictError, StageInstancePlanChangedError } from "./errors.js"
import type { InteractionLimiter } from "./interaction-limiter.js"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"
import { operationKeyHash, type OperationReceipt, type OperationStore } from "./operation-store.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, REVIEWED_PLAN_DIGEST_PATTERN, reviewedPlanDigest } from "./reviewed-plan.js"
import { withStageInstanceChannelLock, type StageInstancePermissionEvidence } from "./stage-instance-service.js"
import { captureStageAssociationData, captureStageAssociationValue, captureStageAssociationRequestOptions, projectAssociatedStage, snapshotStageAssociationEvent, stageAssociationEventView, compileStageAssociationMatrix, compareStageAssociationEvent } from "./stage-event-association.js"
import type { DiscordChannel, DiscordGuild, DiscordGuildMember, DiscordRole, RequestOptions } from "./types.js"

type Action = "start" | "update" | "end"
interface BaseRequest { guildId: string; channelId: string; scheduledEventId: string; acknowledgeScheduledEventEffects: true; auditReason: string; operationKey: string }
export type StageEventAssociationRequest = BaseRequest & ({ action: "start"; topic: string; sendStartNotification?: boolean } | { action: "update"; topic: string } | { action: "end" })
export type NormalizedStageEventAssociationRequest = BaseRequest & { mode: "scheduled-event"; operationKeyHash: string } & ({ action: "start"; topic: string; sendStartNotification: boolean } | { action: "update"; topic: string } | { action: "end" })
type Stage = ReturnType<typeof projectAssociatedStage>
type Event = ReturnType<typeof snapshotStageAssociationEvent>
type EventView = ReturnType<typeof stageAssociationEventView>
type Matrix = ReturnType<typeof compileStageAssociationMatrix>
type Comparison = ReturnType<typeof compareStageAssociationEvent>
export interface StageEventAssociationPlan {
  mode: "scheduled-event"
  action: Action
  effect: "create" | "update" | "delete" | "none"
  applicationId: string
  botId: string
  auditReason: string
  channel: { id: string; guildId: string; name: string; type: "stage" }
  guild: { id: string; name: string }
  scheduledEventId: string
  currentStage: Stage | null
  desired: { topic: string; privacyLevel: 2; scheduledEventId: string } | null
  eventBefore: EventView
  eventEffects: Matrix
  permission: StageInstancePermissionEvidence
  eventPermission: { creatorObserved: boolean; creatorId: string | null; authority: "create-events" | "manage-events"; localPolicy: true }
  notificationRequested: boolean
  createdAt: string
  digest: string
  operationKeyHash: string
  schemaVersion: number
  status: "planned" | "already-current"
  writeRequired: boolean
  warnings: readonly string[]
}
export interface StageEventAssociationResult {
  mode: "scheduled-event"
  action: Action
  activityId: string | null
  channelId: string
  guildId: string
  scheduledEventId: string
  stageInstanceId: string | null
  observed: Stage | null
  eventBefore: EventView
  eventAfter: EventView
  eventEffectsObserved: Comparison
  responseMatched: boolean
  readbackMatched: boolean
  eventMatched: boolean
  finalStageMatched: boolean
  notificationRequested: boolean
  notificationDispatched: boolean
  eventCausationVerified: false
  atomicCrossResourceSnapshot: false
  operationKeyHash: string
  planDigest: string
  schemaVersion: number
  status: "already-current" | "completed"
}
export interface StageEventAssociationServiceClient extends Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getChannel" | "getGuild" | "getGuildMember" | "getGuildRoles">, Partial<Pick<DiscordClient, "getStageInstanceForAssociation" | "getStageAssociationScheduledEvent" | "createAssociatedStageInstance" | "modifyAssociatedStageInstance" | "deleteAssociatedStageInstance">> {}
export interface StageEventAssociationServiceOptions {
  client: StageEventAssociationServiceClient
  policy: Pick<ScopePolicy, "assertStageEventAssociationAllowed" | "assertStageInstanceChangeAllowed">
  activityStore: ActivityStore
  operationStore: OperationStore
  limiter: InteractionLimiter
  expectedApplicationId?: string
  expectedBotId?: string
  clock?: () => Date
  planKey?: Uint8Array
  randomId?: () => string
}
interface State { identity: unknown; channel: DiscordChannel; guild: DiscordGuild; member: DiscordGuildMember; roles: DiscordRole[]; current: Stage | null; event: Event; permission: StageInstancePermissionEvidence; eventPermission: StageEventAssociationPlan["eventPermission"] }
interface Review { plan: StageEventAssociationPlan; state: State }
interface Reserved { receipt: Readonly<OperationReceipt>; requestDigest: string }
type Data = Record<string, unknown>
const REQUEST_DOMAIN = "guildcontrol-stage-event-association-request.v1"
const PLAN_DOMAIN = "guildcontrol-stage-event-association-plan.v1"
const UNAVAILABLE = "stage-event-association-state-unavailable"
const SIGNAL_ABORT = AbortSignal.prototype.throwIfAborted
const CHANNEL_MASK = discordPermissionBitfield(DISCORD_CHANNEL_PERMISSION_NAMES)
const REQUIRED: readonly DiscordPermissionName[] = ["VIEW_CHANNEL", "CONNECT", "MANAGE_CHANNELS", "MUTE_MEMBERS", "MOVE_MEMBERS"]
function freezeOwned<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeOwned(child)
    Object.freeze(value)
  }
  return value
}
function fail(): never { throw new StageInstanceEvidenceError("Stage event association authority or verification evidence is unavailable") }
function id(value: unknown): string { if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail(); return value }
function record(value: unknown, keys?: readonly string[]): Data { if (!value || typeof value !== "object" || Array.isArray(value)) fail(); const data = value as Data; if (keys && (Object.keys(data).length !== keys.length || keys.some(key => !Object.hasOwn(data, key)))) fail(); return data }
function own(value: Data, keys: readonly string[]): void { if (keys.some(key => !Object.hasOwn(value, key))) fail() }
function text(value: unknown, max: number): string { if (typeof value !== "string" || !value.length || value.length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value)) fail(); try { encodeURIComponent(value) } catch { fail() }; return value }
function bits(value: unknown): bigint { if (typeof value !== "string" || value.length > 64 || !/^(0|[1-9][0-9]*)$/u.test(value)) fail(); const result = BigInt(value); if (unknownDiscordPermissionBits(result) !== 0n) fail(); return result }
function abort(options: RequestOptions): void { if (options.signal) SIGNAL_ABORT.call(options.signal) }
function notify(request: NormalizedStageEventAssociationRequest): boolean { return request.action === "start" && request.sendStartNotification }
function api(error: unknown): { status: number; code: number | "unknown" } | null {
  if (!error || typeof error !== "object" || utilTypes.isProxy(error) || Object.getPrototypeOf(error) !== DiscordApiError.prototype) return null
  const status = Object.getOwnPropertyDescriptor(error, "status"), code = Object.getOwnPropertyDescriptor(error, "code")
  if (!status || !("value" in status) || !Number.isSafeInteger(status.value) || status.value < 100 || status.value > 599) return null
  return { status: status.value as number, code: code && "value" in code && typeof code.value === "number" && Number.isSafeInteger(code.value) && code.value >= 0 ? code.value : "unknown" }
}
function safeId(value: unknown): string | null {
  try { if (!value || typeof value !== "object" || utilTypes.isProxy(value)) return null; const field = Object.getOwnPropertyDescriptor(value, "id"); return field && "value" in field ? id(field.value) : null } catch { return null }
}
export function normalizeStageEventAssociationRequest(value: unknown): NormalizedStageEventAssociationRequest {
  try {
    const input = record(captureStageAssociationData(value))
    const action = input.action
    if (action !== "start" && action !== "update" && action !== "end") fail()
    const keys = ["action", "guildId", "channelId", "scheduledEventId", "acknowledgeScheduledEventEffects", "auditReason", "operationKey", ...(action === "end" ? [] : ["topic"]), ...(action === "start" && Object.hasOwn(input, "sendStartNotification") ? ["sendStartNotification"] : [])]
    record(input, keys)
    if (input.acknowledgeScheduledEventEffects !== true || typeof input.auditReason !== "string") fail()
    encodeDiscordAuditReason(input.auditReason)
    const base = { mode: "scheduled-event" as const, guildId: id(input.guildId), channelId: id(input.channelId), scheduledEventId: id(input.scheduledEventId), acknowledgeScheduledEventEffects: true as const, auditReason: input.auditReason, operationKey: input.operationKey as string, operationKeyHash: operationKeyHash(input.operationKey as string) }
    if (action === "end") return captureStageAssociationValue({ ...base, action })
    const topic = text(input.topic, 100)
    if (!topic.trim()) fail()
    if (action === "update") return captureStageAssociationValue({ ...base, action, topic })
    if (Object.hasOwn(input, "sendStartNotification") && typeof input.sendStartNotification !== "boolean") fail()
    return captureStageAssociationValue({ ...base, action, topic, sendStartNotification: input.sendStartNotification === true })
  } catch { throw new RangeError("Stage event association request must contain exact supported own data") }
}
function receipt(activityId: string, request: NormalizedStageEventAssociationRequest, digest: string, timestamp: string, status: OperationReceipt["status"], stageId: string | null, error: string | null = null): OperationReceipt {
  return { activityId, error, guildId: request.guildId, kind: "stage-instance-change", operationKeyHash: request.operationKeyHash, planDigest: digest, resourceId: status === "pending" || status === "failed" ? null : stageId, schemaVersion: SCHEMA_VERSION, status, timestamp, verification: status === "completed" ? "match" : null }
}
function activity(activityId: string, request: NormalizedStageEventAssociationRequest, digest: string, timestamp: string, status: "pending" | "completed" | "failed" | "uncertain", stageId: string | null, error: string | null = null): StageInstanceActivity {
  return { action: request.action, channelId: request.channelId, scheduledEventId: request.scheduledEventId, error, guildId: request.guildId, id: activityId, kind: "stage-instance-change", operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION, stageInstanceId: status === "pending" || status === "failed" ? null : stageId, status, timestamp, verification: status === "completed" ? "match" : null }
}

export class StageEventAssociationService {
  readonly #client: StageEventAssociationServiceClient
  readonly #policy: StageEventAssociationServiceOptions["policy"]
  readonly #activity: ActivityStore
  readonly #operations: OperationStore
  readonly #limiter: InteractionLimiter
  readonly #expectedApplicationId: string | undefined
  readonly #expectedBotId: string | undefined
  readonly #clock: () => Date
  readonly #key: Uint8Array
  readonly #randomId: () => string
  constructor(options: StageEventAssociationServiceOptions) {
    this.#client = options.client; this.#policy = options.policy; this.#activity = options.activityStore; this.#operations = options.operationStore; this.#limiter = options.limiter
    this.#expectedApplicationId = options.expectedApplicationId; this.#expectedBotId = options.expectedBotId
    this.#clock = options.clock ?? (() => new Date()); this.#key = options.planKey ? new Uint8Array(options.planKey) : createReviewedPlanKey(); this.#randomId = options.randomId ?? randomUUID
  }
  #now(): Date { try { const now = new Date(Date.prototype.getTime.call(this.#clock())); if (!Number.isFinite(now.getTime())) fail(); return now } catch { fail() } }
  #timestamp(): string { return this.#now().toISOString() }
  #activityId(): string { try { return text(this.#randomId(), 128) } catch { fail() } }
  async #read<T>(read: () => Promise<T>, options: RequestOptions): Promise<T> { try { abort(options); const value = captureStageAssociationValue(await read()); abort(options); return value } catch { fail() } }
  async #stored(request: NormalizedStageEventAssociationRequest): Promise<OperationReceipt | undefined> { try { const value = await this.#operations.get("stage-instance-change", request.operationKeyHash); if (value === undefined) return undefined; return record(captureStageAssociationValue(value)) as unknown as OperationReceipt } catch { fail() } }
  #requestDigest(applicationId: string, botId: string, request: NormalizedStageEventAssociationRequest): string { return reviewedPlanDigest(this.#key, { domain: REQUEST_DOMAIN, applicationId, botId, request }) }
  async #stage(request: NormalizedStageEventAssociationRequest, options: RequestOptions): Promise<Stage | null> {
    const value = record(await this.#read(() => this.#client.getStageInstanceForAssociation!(request.channelId, options), options))
    if (value.kind === "absent") { record(value, ["kind", "status", "code"]); if (value.status !== 404 || value.code !== 10067) fail(); return null }
    record(value, ["kind", "raw"])
    if (value.kind !== "present") fail()
    const stage = projectAssociatedStage(value.raw, { guildId: request.guildId, channelId: request.channelId, scheduledEventId: request.scheduledEventId })
    if (stage.unknownFieldCount !== 0) fail()
    return stage
  }
  async #state(applicationId: string, botId: string, request: NormalizedStageEventAssociationRequest, options: RequestOptions, now: Date, reserved?: Reserved, ownership?: (owned: boolean) => void): Promise<State> {
    if (reserved) ownership?.(false)
    abort(options)
    if (id(applicationId) !== id(this.#expectedApplicationId) || id(botId) !== id(this.#expectedBotId)) fail()
    this.#policy.assertStageEventAssociationAllowed(request.guildId, request.channelId, request.scheduledEventId, notify(request))
    const mutation = request.action === "start" ? this.#client.createAssociatedStageInstance : request.action === "update" ? this.#client.modifyAssociatedStageInstance : this.#client.deleteAssociatedStageInstance
    if ([mutation, this.#client.getStageInstanceForAssociation, this.#client.getStageAssociationScheduledEvent].some(method => typeof method !== "function")) fail()
    const stored = await this.#stored(request)
    if (reserved) { if (!isDeepStrictEqual(stored, reserved.receipt) || reserved.requestDigest !== this.#requestDigest(applicationId, botId, request)) fail(); ownership?.(true) }
    else if (stored) throw new StageInstanceOperationConflictError({ status: "spent-operation" })
    const application = record(await this.#read(() => this.#client.getCurrentApplication(options), options)), user = record(await this.#read(() => this.#client.getCurrentUser(options), options))
    own(application, ["id", "bot"]); own(user, ["id", "bot"])
    const appBot = record(application.bot); own(appBot, ["id", "bot"])
    if (id(application.id) !== applicationId || id(user.id) !== botId || user.bot !== true || id(appBot.id) !== botId || appBot.bot !== true || Object.hasOwn(user, "system") && user.system !== false || Object.hasOwn(appBot, "system") && appBot.system !== false) fail()
    const channel = await this.#read(() => this.#client.getChannel(request.channelId, options), options), c = record(channel)
    own(c, ["id", "guild_id", "name", "type", "parent_id", "permission_overwrites"])
    if (id(c.id) !== request.channelId || id(c.guild_id) !== request.guildId || c.type !== 13) fail()
    text(c.name, DISCORD_LIMITS.channelNameCharacters); if (c.parent_id !== null) id(c.parent_id)
    if (this.#policy.assertStageInstanceChangeAllowed(channel, notify(request)) !== request.guildId) fail()
    const guild = await this.#read(() => this.#client.getGuild(request.guildId, options), options), g = record(guild)
    own(g, ["id", "name", "owner_id"]); if (id(g.id) !== request.guildId) fail(); id(g.owner_id); text(g.name, DISCORD_LIMITS.guildNameCharacters)
    const member = await this.#read(() => this.#client.getGuildMember(request.guildId, botId, options), options), m = record(member)
    own(m, ["user", "roles", "communication_disabled_until"]); const memberUser = record(m.user); own(memberUser, ["id", "bot"])
    if (id(memberUser.id) !== botId || memberUser.bot !== true || Object.hasOwn(memberUser, "system") && memberUser.system !== false || Object.hasOwn(m, "pending") && m.pending !== false || Object.hasOwn(m, "guild_id") && m.guild_id !== request.guildId) fail()
    if (!Array.isArray(m.roles) || m.roles.length > DISCORD_LIMITS.guildRoles || new Set(m.roles).size !== m.roles.length) fail()
    const memberRoles = m.roles.map(id)
    if (m.communication_disabled_until !== null && (!isExplicitOffsetIso8601Timestamp(m.communication_disabled_until) || Date.parse(m.communication_disabled_until) > now.getTime())) fail()
    const roles = await this.#read(() => this.#client.getGuildRoles(request.guildId, options), options)
    if (!Array.isArray(roles) || !roles.length || roles.length > DISCORD_LIMITS.guildRoles) fail()
    const roleIds = new Set<string>()
    for (const raw of roles) { const role = record(raw); own(role, ["id", "permissions", "position", "managed"]); const key = id(role.id); if (roleIds.has(key) || !Number.isSafeInteger(role.position) || (role.position as number) < 0 || typeof role.managed !== "boolean") fail(); bits(role.permissions); roleIds.add(key) }
    if (!roleIds.has(request.guildId) || memberRoles.some(role => !roleIds.has(role))) fail()
    if (!Array.isArray(c.permission_overwrites) || c.permission_overwrites.length > DISCORD_LIMITS.channelPermissionOverwrites) fail()
    const overwriteIds = new Set<string>()
    for (const raw of c.permission_overwrites) { const row = record(raw); own(row, ["id", "type", "allow", "deny"]); const key = id(row.id); if (overwriteIds.has(key) || row.type !== 0 && row.type !== 1 || row.type === 0 && !roleIds.has(key)) fail(); const allow = bits(row.allow), deny = bits(row.deny); if ((allow & deny) !== 0n || ((allow | deny) & ~CHANNEL_MASK) !== 0n) fail(); overwriteIds.add(key) }
    const required = [...REQUIRED, ...(notify(request) ? ["MENTION_EVERYONE" as const] : [])]
    const evaluated = evaluatePrincipalPermissions({ guildId: request.guildId, guildOwnerId: g.owner_id as string, channel, permissionChannel: channel, roles, now, requestedPermissions: REQUIRED, subject: { id: botId, kind: "connector", member } })
    if (evaluated.confidence !== "complete" || evaluated.unknownPermissionBits !== "0" || evaluated.allowed !== true || required.some(name => !evaluated.effectivePermissionNames.includes(name))) fail()
    const permission: StageInstancePermissionEvidence = { administrator: evaluated.administrator, appliedRoleIds: evaluated.appliedRoleIds, confidence: "complete", effectivePermissionNames: evaluated.effectivePermissionNames, effectivePermissions: evaluated.effectivePermissions, guildOwner: evaluated.guildOwner, missingPermissions: [], requiredPermissions: required, unknownPermissionBits: "0", warnings: evaluated.warnings }
    const current = await this.#stage(request, options)
    const rawEvent = record(await this.#read(() => this.#client.getStageAssociationScheduledEvent!(request.guildId, request.scheduledEventId, options), options))
    const event = snapshotStageAssociationEvent(rawEvent, { guildId: request.guildId, channelId: request.channelId, scheduledEventId: request.scheduledEventId })
    const creatorObserved = Object.hasOwn(rawEvent, "creator_id"), creatorId = creatorObserved && rawEvent.creator_id !== null ? id(rawEvent.creator_id) : null
    const has = (name: DiscordPermissionName) => evaluated.effectivePermissionNames.includes(name)
    const authority = creatorId === botId && has("CREATE_EVENTS") ? "create-events" : has("MANAGE_EVENTS") ? "manage-events" : null
    if (authority === null) fail()
    return freezeOwned({ identity: { application, user }, channel, guild, member, roles, current, event, permission, eventPermission: { creatorObserved, creatorId, authority, localPolicy: true as const } })
  }
  async #review(applicationId: string, botId: string, request: NormalizedStageEventAssociationRequest, options: RequestOptions, reserved?: Reserved, ownership?: (owned: boolean) => void): Promise<Review> {
    if (reserved) ownership?.(false)
    const now = this.#now()
    const state = await this.#state(applicationId, botId, request, options, now, reserved, ownership)
    const status = state.event.status
    let effect: StageEventAssociationPlan["effect"]
    if (request.action === "start") {
      if (state.current) { if (state.current.topic !== request.topic || status !== 1 && status !== 2) fail(); effect = "none" }
      else { if (status !== 1) fail(); effect = "create" }
    } else {
      if (!state.current) fail()
      if (request.action === "update") { if (status !== 1 && status !== 2) fail(); effect = state.current.topic === request.topic ? "none" : "update" }
      else effect = "delete"
    }
    const eventEffects = compileStageAssociationMatrix({ action: request.action, before: state.event, ...(request.action === "end" ? {} : { topic: request.topic }), mutates: effect !== "none" })
    const digest = reviewedPlanDigest(this.#key, { domain: PLAN_DOMAIN, applicationId, botId, request, state, eventEffects, effect })
    const plan: StageEventAssociationPlan = freezeOwned({ mode: "scheduled-event", action: request.action, effect, applicationId, botId, auditReason: request.auditReason,
      channel: { id: request.channelId, guildId: request.guildId, name: state.channel.name!, type: "stage" }, guild: { id: request.guildId, name: state.guild.name }, scheduledEventId: request.scheduledEventId,
      currentStage: state.current, desired: request.action === "end" ? null : { topic: request.topic, privacyLevel: 2, scheduledEventId: request.scheduledEventId }, eventBefore: stageAssociationEventView(state.event), eventEffects,
      permission: state.permission, eventPermission: state.eventPermission, notificationRequested: notify(request), createdAt: now.toISOString(), digest, operationKeyHash: request.operationKeyHash, schemaVersion: SCHEMA_VERSION,
      status: effect === "none" ? "already-current" : "planned", writeRequired: effect !== "none",
      warnings: ["Accepted event changes are a fixed local observation policy, not guaranteed effects or provider causation", "Stage and event reads are finite sequential observations, not an atomic cross-resource snapshot", "No separate event mutation, polling until match, automatic retry or rollback is performed", "Notification delivery and immediate scheduled-event activation or completion are not verified", "Embedded creator profiles and subscriber counts are outside event preservation coverage", "Existing standard receipt and terminal-activity completion limits remain; no new durable outcome guard is provided"] })
    return { plan, state }
  }
  async plan(applicationId: string, botId: string, value: StageEventAssociationRequest, suppliedOptions: RequestOptions = {}): Promise<StageEventAssociationPlan> {
    const request = normalizeStageEventAssociationRequest(value), options = captureStageAssociationRequestOptions(suppliedOptions)
    try { return (await this.#review(applicationId, botId, request, options)).plan } catch (error) {
      if (error && typeof error === "object" && !utilTypes.isProxy(error) && Object.getPrototypeOf(error) === StageInstanceOperationConflictError.prototype) throw new StageInstanceOperationConflictError({ status: "spent-operation" })
      fail()
    }
  }
  async execute(applicationId: string, botId: string, value: StageEventAssociationRequest, digest: string, suppliedOptions: RequestOptions = {}): Promise<StageEventAssociationResult> {
    const request = normalizeStageEventAssociationRequest(value), options = captureStageAssociationRequestOptions(suppliedOptions)
    if (typeof digest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(digest)) throw new RangeError("Stage event association plan digest is invalid")
    return withStageInstanceChannelLock(this.#operations, request.channelId, () => this.#execute(applicationId, botId, request, digest, options), () => new StageInstanceExecutionError("Stage channel is blocked by an uncertain prior lifecycle operation", { mode: "scheduled-event", action: request.action, guildId: request.guildId, channelId: request.channelId, scheduledEventId: request.scheduledEventId, status: "uncertain", operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION }))
  }
  async #execute(applicationId: string, botId: string, request: NormalizedStageEventAssociationRequest, digest: string, options: RequestOptions): Promise<StageEventAssociationResult> {
    let reviewed: Review
    try { reviewed = await this.#review(applicationId, botId, request, options) } catch { throw new StageInstancePlanChangedError(digest, UNAVAILABLE) }
    if (reviewed.plan.digest !== digest) throw new StageInstancePlanChangedError(digest, reviewed.plan.digest)
    const plan = reviewed.plan
    const base = { mode: "scheduled-event" as const, action: request.action, channelId: request.channelId, guildId: request.guildId, scheduledEventId: request.scheduledEventId, operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION }
    if (!plan.writeRequired) return { ...base, activityId: null, stageInstanceId: reviewed.state.current!.id, observed: reviewed.state.current, eventBefore: plan.eventBefore, eventAfter: plan.eventBefore, eventEffectsObserved: compareStageAssociationEvent(plan.eventEffects, reviewed.state.event, reviewed.state.event, {}), responseMatched: false, readbackMatched: true, eventMatched: true, finalStageMatched: true, notificationRequested: notify(request), notificationDispatched: false, eventCausationVerified: false, atomicCrossResourceSnapshot: false, status: "already-current" }
    if (notify(request)) {
      try { this.#limiter.reserve(request.channelId, "durable") } catch (error) {
        if (error && typeof error === "object" && !utilTypes.isProxy(error) && Object.getPrototypeOf(error) === InteractionRateLimitError.prototype) {
          const retry = Object.getOwnPropertyDescriptor(error, "retryAfterMs")
          if (retry && "value" in retry && Number.isSafeInteger(retry.value) && retry.value >= 0) throw new InteractionRateLimitError(retry.value as number)
        }
        fail()
      }
    }
    const activityId = this.#activityId()
    const pending = captureStageAssociationValue(receipt(activityId, request, digest, this.#timestamp(), "pending", null))
    const requestDigest = this.#requestDigest(applicationId, botId, request)
    const proof = (value: unknown) => reviewedPlanDigest(this.#key, { domain: REQUEST_DOMAIN, applicationId, botId, request, digest, receipt: value })
    const pendingProof = proof(pending)
    let reservationCreated = false, owned = false, auditAttempted = false, audited = false, started = false, acknowledged = false
    let stageId: string | null = reviewed.state.current?.id ?? null
    let observed: Stage | null = null
    let eventAfter: Event | null = null
    let eventEffectsObserved: Comparison | null = null
    const ownership = (value: boolean) => { owned = value }
    try {
      const reservation = record(captureStageAssociationValue(await this.#operations.reserve(captureStageAssociationValue(pending))), ["created", "receipt"])
      if (reservation.created !== true || !isDeepStrictEqual(reservation.receipt, pending)) fail()
      reservationCreated = true
      owned = false
      auditAttempted = true
      await this.#activity.append(activity(activityId, request, digest, this.#timestamp(), "pending", stageId))
      audited = true
      const reserved = captureStageAssociationValue({ receipt: pending, requestDigest })
      owned = false
      reviewed = await this.#review(applicationId, botId, request, options, reserved, ownership)
      if (reviewed.plan.digest !== digest || !reviewed.plan.writeRequired) throw new StageInstancePlanChangedError(digest, reviewed.plan.digest)
      const mutation = request.action === "start" ? this.#client.createAssociatedStageInstance : request.action === "update" ? this.#client.modifyAssociatedStageInstance : this.#client.deleteAssociatedStageInstance
      const args = request.action === "start" ? [{ channelId: request.channelId, scheduledEventId: request.scheduledEventId, topic: request.topic, sendStartNotification: request.sendStartNotification }, request.auditReason, options]
        : request.action === "update" ? [request.channelId, { topic: request.topic }, request.auditReason, options] : [request.channelId, request.auditReason, options]
      owned = false
      const stored = await this.#stored(request)
      if (!isDeepStrictEqual(stored, pending) || proof(stored) !== pendingProof) fail()
      owned = true
      abort(options)
      started = true
      const raw = await Reflect.apply(mutation!, this.#client, args).then((value: unknown) => {
        acknowledged = true
        if (request.action === "end") { if (value !== undefined) fail(); return null }
        if (stageId === null) stageId = safeId(value)
        return captureStageAssociationData(value)
      })
      let response: Stage | null = null
      if (request.action !== "end") {
        response = projectAssociatedStage(raw, { guildId: request.guildId, channelId: request.channelId, scheduledEventId: request.scheduledEventId })
        if (response.unknownFieldCount !== 0 || response.topic !== request.topic || request.action === "update" && !isDeepStrictEqual(response, { ...reviewed.state.current, topic: request.topic })) fail()
        stageId = response.id
      }
      observed = await this.#stage(request, options)
      if (request.action === "end" ? observed !== null : !isDeepStrictEqual(observed, response)) fail()
      eventAfter = snapshotStageAssociationEvent(await this.#read(() => this.#client.getStageAssociationScheduledEvent!(request.guildId, request.scheduledEventId, options), options), { guildId: request.guildId, channelId: request.channelId, scheduledEventId: request.scheduledEventId })
      eventEffectsObserved = compareStageAssociationEvent(reviewed.plan.eventEffects, reviewed.state.event, eventAfter, response ? { returnedStage: response } : {})
      const finalStage = await this.#stage(request, options)
      if (!isDeepStrictEqual(finalStage, observed)) fail()
      abort(options)
    } catch (error) {
      if (error && typeof error === "object" && !utilTypes.isProxy(error) && Object.getPrototypeOf(error) === StageAssociationTransportEvidenceError.prototype) {
        const known = Object.getOwnPropertyDescriptor(error, "knownStageInstanceId")
        if (stageId === null && known && "value" in known) { try { stageId = id(known.value) } catch {} }
        acknowledged = true
      }
      const provider = api(error)
      const errorCode = provider ? `DiscordApiError.${provider.status}.${provider.code}` : "StageEventAssociationVerificationError"
      const status = !started || !acknowledged && provider !== null && provider.status >= 400 && provider.status < 500 && provider.status !== 408 && provider.status !== 429 ? "failed" : "uncertain"
      const settlement = !owned && started ? "uncertain" : status
      let operationRecordError: string | null = owned ? null : "ReservationOwnershipUnconfirmed", activityRecordError: string | null = null
      if (reservationCreated && auditAttempted && !audited && !started) {
        owned = false
        try {
          const finish = this.#operations.finish
          const terminal = captureStageAssociationValue(receipt(activityId, request, digest, this.#timestamp(), "failed", stageId, errorCode))
          const stored = await this.#stored(request)
          if (isDeepStrictEqual(stored, pending) && proof(stored) === pendingProof) {
            owned = true
            operationRecordError = null
            await Reflect.apply(finish, this.#operations, [terminal])
          }
        } catch { operationRecordError = owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed" }
      } else if (owned) { try { await this.#operations.finish(receipt(activityId, request, digest, this.#timestamp(), settlement, stageId, errorCode)) } catch { operationRecordError = "OperationRecordError" } }
      if (audited) { try { await this.#activity.append(activity(activityId, request, digest, this.#timestamp(), settlement, stageId, errorCode)) } catch { activityRecordError = "ActivityRecordError" } }
      throw new StageInstanceExecutionError("Stage event association did not complete with the reported verified settlement", { ...base, activityId, stageInstanceId: stageId, error: errorCode, operationRecordError, activityRecordError, notificationRequested: notify(request), notificationDispatched: started && notify(request) ? null : false, status: auditAttempted && !audited && !started ? "blocked-audit-failed" : settlement })
    }
    const result: StageEventAssociationResult = { ...base, activityId, stageInstanceId: stageId, observed, eventBefore: plan.eventBefore, eventAfter: stageAssociationEventView(eventAfter!), eventEffectsObserved: eventEffectsObserved!, responseMatched: true, readbackMatched: true, eventMatched: true, finalStageMatched: true, notificationRequested: notify(request), notificationDispatched: notify(request), eventCausationVerified: false, atomicCrossResourceSnapshot: false, status: "completed" }
    try { await this.#operations.finish(receipt(activityId, request, digest, this.#timestamp(), "completed", stageId)) } catch { throw new StageInstanceExecutionError("Stage association completed but its operation record failed", { ...result, operationRecordError: "OperationRecordError", status: "completed-operation-record-failed" }) }
    try { await this.#activity.append(activity(activityId, request, digest, this.#timestamp(), "completed", stageId)) } catch { throw new StageInstanceExecutionError("Stage association completed but its activity record failed", { ...result, activityRecordError: "ActivityRecordError", status: "completed-audit-failed" }) }
    return result
  }
}
