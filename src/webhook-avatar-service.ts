import { randomUUID } from "node:crypto"
import { isDeepStrictEqual, types as utilTypes } from "node:util"

import type { ActivityEntry, ActivityStore } from "./activity-log.js"
import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import { encodeDiscordAuditReason, type DiscordClient, type WebhookAvatarCredentialSink } from "./discord-client.js"
import { DiscordApiError, WebhookChangeExecutionError, WebhookChangePlanChangedError, WebhookCreationExecutionError, WebhookCreationPlanChangedError } from "./errors.js"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"
import { operationKeyHash, type OperationReceipt, type OperationStore } from "./operation-store.js"
import { DISCORD_CHANNEL_PERMISSION_NAMES, discordPermissionBitfield, evaluateBotChannelPermissions, unknownDiscordPermissionBits } from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, REVIEWED_PLAN_DIGEST_PATTERN, reviewedPlanDigest } from "./reviewed-plan.js"
import type { DiscordChannel, DiscordGuild, DiscordGuildMember, DiscordRole, RequestOptions } from "./types.js"
import { captureWebhookAvatarData, captureWebhookAvatarRequestOptions, captureWebhookAvatarValue, copyWebhookAvatarBytes, normalizeWebhookAvatarAction, projectWebhookAvatarState, WebhookAvatarTransportEvidenceError, type DiscordWebhookAvatarState, type WebhookAvatarAction, type WebhookAvatarPublicObservation, type WebhookAvatarUpload } from "./webhook-avatar.js"
import { readWebhookAvatarImageFileSnapshot, webhookAvatarPublicFileMetadata, type WebhookAvatarImageFileSnapshot, type WebhookAvatarPublicFileMetadata } from "./webhook-avatar-file.js"
import type { WebhookCredentialStore } from "./webhook-credential-store.js"
import { normalizeWebhookName, type WebhookPermissionEvidence } from "./webhook-service.js"

export interface WebhookAvatarCreationRequest { auditReason: string; channelId: string; name: string; operationKey: string; avatar: WebhookAvatarAction }
export interface WebhookAvatarChangeRequest { auditReason: string; channelId: string; webhookId: string; operationKey: string; avatar: WebhookAvatarAction }
export interface NormalizedWebhookAvatarCreationRequest extends WebhookAvatarCreationRequest { mode: "avatar"; kind: "creation"; operationKeyHash: string; requestedFields: readonly ["avatar"] }
export interface NormalizedWebhookAvatarChangeRequest extends WebhookAvatarChangeRequest { mode: "avatar"; kind: "change"; operationKeyHash: string; requestedFields: readonly ["avatar"] }
type Request = NormalizedWebhookAvatarCreationRequest | NormalizedWebhookAvatarChangeRequest
export interface WebhookAvatarPlan {
  mode: "avatar"
  kind: "creation" | "change"
  action: "create" | "update" | "none"
  applicationId: string
  botId: string
  auditReason: string
  channel: { id: string; guildId: string; name: string; parentId: string | null; type: number }
  guild: { id: string; name: string }
  createdAt: string
  digest: string
  operationKeyHash: string
  requestedFields: readonly ["avatar"]
  avatarAction: "set" | "clear"
  webhookId: string | null
  name?: string
  current: WebhookAvatarPublicObservation | null
  currentWebhook: { name: string | null; applicationId: string | null; creatorObserved: boolean; creatorUserId: string | null; type: "incoming" } | null
  desired: { isSet: boolean }
  file?: WebhookAvatarPublicFileMetadata
  permission: WebhookPermissionEvidence
  inventory: { returned: number; safetyLimit: number }
  credentialCustodyRequired: boolean
  status: "already-current" | "planned"
  writeRequired: boolean
  schemaVersion: number
  warnings: readonly string[]
}
export interface WebhookAvatarResult {
  mode: "avatar"
  kind: "creation" | "change"
  activityId: string | null
  channelId: string
  guildId: string
  webhookId: string
  operationKeyHash: string
  planDigest: string
  avatar: WebhookAvatarPublicObservation
  responseMatched: boolean
  readbackMatched: boolean
  inventoryMatched: boolean
  credentialStored: boolean | null
  schemaVersion: number
  status: "already-current" | "completed"
}
export interface WebhookAvatarServiceClient extends Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getChannel" | "getGuild" | "getGuildMember" | "getGuildRoles">, Partial<Pick<DiscordClient, "createWebhookWithAvatar" | "modifyWebhookAvatar" | "getWebhookAvatarState" | "listChannelWebhookAvatarStates">> {}
export interface WebhookAvatarServiceOptions {
  client: WebhookAvatarServiceClient
  policy: Pick<ScopePolicy, "assertChannelWebhookAvatarCreatable" | "assertChannelWebhookAvatarChangeable" | "assertChannelWebhookCreatable" | "assertChannelWebhookChangeable">
  activityStore: ActivityStore
  operationStore: OperationStore
  credentialStore?: Pick<WebhookCredentialStore, "write">
  fileRoots: readonly string[]
  expectedApplicationId?: string
  expectedBotId?: string
  clock?: () => Date
  planKey?: Uint8Array
  randomId?: () => string
}
export type WebhookAvatarEvidenceReason = "state-evidence" | "file-evidence" | "reservation-evidence" | "operation-spent"
export class WebhookAvatarEvidenceError extends Error {
  override name = "WebhookAvatarEvidenceError"
  readonly reasonCode: WebhookAvatarEvidenceReason
  constructor(reasonCode: WebhookAvatarEvidenceReason = "state-evidence") { super("Webhook avatar authority, input, or verification evidence is invalid or unavailable"); this.reasonCode = reasonCode }
}

const STATE_UNAVAILABLE = "webhook-avatar-state-unavailable"
const REQUEST_DOMAIN = "guildcontrol-webhook-avatar-request.v1"
const PLAN_DOMAIN = "guildcontrol-webhook-avatar-plan.v1"
const SIGNAL_ABORT = AbortSignal.prototype.throwIfAborted
const CHANNEL_PERMISSION_MASK = discordPermissionBitfield(DISCORD_CHANNEL_PERMISSION_NAMES)
const STATE_KEYS = ["webhook", "avatarHash", "creatorObserved", "guildObserved", "unknownFieldCount"]
const WEBHOOK_KEYS = ["applicationId", "channelId", "creatorUserId", "guildId", "id", "name", "sourceChannelId", "sourceGuildId", "type"]
const REASONS: readonly WebhookAvatarEvidenceReason[] = ["state-evidence", "file-evidence", "reservation-evidence", "operation-spent"]
type Data = Record<string, unknown>
interface State { application: unknown; user: unknown; channel: DiscordChannel; guild: DiscordGuild; member: DiscordGuildMember; roles: DiscordRole[]; inventory: DiscordWebhookAvatarState[]; permission: WebhookPermissionEvidence; current: DiscordWebhookAvatarState | null }
interface Review { plan: WebhookAvatarPlan; state: State; file: WebhookAvatarImageFileSnapshot | null }
interface Reserved { receipt: OperationReceipt; requestDigest: string }
function fail(reason: WebhookAvatarEvidenceReason = "state-evidence"): never { throw new WebhookAvatarEvidenceError(reason) }
function id(value: unknown): string { if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail(); return value }
function object(value: unknown, keys?: readonly string[]): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const data = value as Data
  if (keys && (Object.keys(data).length !== keys.length || !keys.every(key => Object.hasOwn(data, key)))) fail()
  return data
}
function required(data: Data, keys: readonly string[]): void { if (!keys.every(key => Object.hasOwn(data, key))) fail() }
function text(value: unknown, maximum: number, minimum = 1): string {
  if (typeof value !== "string" || value.length > maximum || [...value].length < minimum || /[\u0000-\u001F\u007F]/u.test(value)) fail()
  try { encodeURIComponent(value) } catch { fail() }
  return value
}
function permissionBits(value: unknown): bigint {
  if (typeof value !== "string" || value.length > 64 || !/^(0|[1-9][0-9]*)$/u.test(value)) fail()
  const bits = BigInt(value)
  if (unknownDiscordPermissionBits(bits) !== 0n) fail()
  return bits
}
function observation(value: DiscordWebhookAvatarState): WebhookAvatarPublicObservation { return { observed: true, isSet: value.avatarHash !== null, verification: "metadata-only" } }
function abort(options: RequestOptions): void { if (options.signal) SIGNAL_ABORT.call(options.signal) }
function safePlanError(error: unknown): WebhookAvatarEvidenceError {
  if (error && typeof error === "object" && !utilTypes.isProxy(error) && Object.getPrototypeOf(error) === WebhookAvatarEvidenceError.prototype) {
    const reason = Object.getOwnPropertyDescriptor(error, "reasonCode")
    if (reason && "value" in reason && REASONS.includes(reason.value as WebhookAvatarEvidenceReason)) return new WebhookAvatarEvidenceError(reason.value as WebhookAvatarEvidenceReason)
  }
  return new WebhookAvatarEvidenceError()
}
function normalize(value: unknown, kind: "creation" | "change"): Request {
  try {
    const keys = kind === "creation" ? ["auditReason", "channelId", "name", "operationKey", "avatar"] : ["auditReason", "channelId", "webhookId", "operationKey", "avatar"]
    const data = object(captureWebhookAvatarData(value), keys)
    const channelId = id(data.channelId)
    if (typeof data.auditReason !== "string") fail()
    encodeDiscordAuditReason(data.auditReason)
    const avatar = normalizeWebhookAvatarAction(data.avatar)
    const hash = operationKeyHash(data.operationKey as string)
    const common = { mode: "avatar" as const, auditReason: data.auditReason, channelId, operationKey: data.operationKey as string, operationKeyHash: hash, requestedFields: ["avatar"] as const, avatar }
    return captureWebhookAvatarValue(kind === "creation" ? { ...common, kind, name: normalizeWebhookName(data.name) } : { ...common, kind, webhookId: id(data.webhookId) })
  } catch { throw new RangeError("Webhook avatar request must contain exact supported own fields") }
}
export function normalizeWebhookAvatarCreationRequest(value: WebhookAvatarCreationRequest): NormalizedWebhookAvatarCreationRequest { return normalize(value, "creation") as NormalizedWebhookAvatarCreationRequest }
export function normalizeWebhookAvatarChangeRequest(value: WebhookAvatarChangeRequest): NormalizedWebhookAvatarChangeRequest { return normalize(value, "change") as NormalizedWebhookAvatarChangeRequest }
function stateValue(value: unknown, channelId: string, guildId: string): DiscordWebhookAvatarState {
  const data = object(captureWebhookAvatarData(value), STATE_KEYS)
  const webhook = object(data.webhook, WEBHOOK_KEYS)
  if (typeof data.creatorObserved !== "boolean" || typeof data.guildObserved !== "boolean" || typeof data.unknownFieldCount !== "number" || !Number.isSafeInteger(data.unknownFieldCount) || data.unknownFieldCount < 0 || data.unknownFieldCount > 256) fail()
  const raw = { id: webhook.id, type: webhook.type, channel_id: webhook.channelId, application_id: webhook.applicationId, name: webhook.name, avatar: data.avatarHash,
    ...(data.guildObserved ? { guild_id: webhook.guildId } : {}),
    ...(data.creatorObserved ? { user: webhook.creatorUserId === null ? null : { id: webhook.creatorUserId } } : {}),
    ...(webhook.sourceChannelId === null ? {} : { source_channel: { id: webhook.sourceChannelId } }),
    ...(webhook.sourceGuildId === null ? {} : { source_guild: { id: webhook.sourceGuildId } }),
  }
  const canonical = projectWebhookAvatarState(raw, channelId, guildId)
  const projected = { ...canonical, unknownFieldCount: data.unknownFieldCount }
  if (!isDeepStrictEqual(captureWebhookAvatarData(projected), data)) fail()
  return captureWebhookAvatarValue(projected)
}
function safeKnownId(value: unknown): string | null {
  try {
    if (!value || typeof value !== "object" || utilTypes.isProxy(value)) return null
    const descriptor = Object.getOwnPropertyDescriptor(value, "webhook")
    if (!descriptor || !("value" in descriptor) || !descriptor.value || typeof descriptor.value !== "object" || utilTypes.isProxy(descriptor.value)) return null
    const identity = Object.getOwnPropertyDescriptor(descriptor.value, "id")
    return identity && "value" in identity ? id(identity.value) : null
  } catch { return null }
}
function inventoryValue(value: unknown, channelId: string, guildId: string): DiscordWebhookAvatarState[] {
  const data = captureWebhookAvatarData(value)
  if (!Array.isArray(data) || data.length > DISCORD_LIMITS.webhooksPerChannel) fail()
  const ids = new Set<string>()
  return data.map(value => { const state = stateValue(value, channelId, guildId); if (ids.has(state.webhook.id)) fail(); ids.add(state.webhook.id); return state }).sort((a, b) => BigInt(a.webhook.id) < BigInt(b.webhook.id) ? -1 : 1)
}
function apiError(error: unknown): { status: number; code: number | "unknown" } | null {
  if (!error || typeof error !== "object" || utilTypes.isProxy(error) || Object.getPrototypeOf(error) !== DiscordApiError.prototype) return null
  const status = Object.getOwnPropertyDescriptor(error, "status")
  const code = Object.getOwnPropertyDescriptor(error, "code")
  if (!status || !("value" in status) || !Number.isSafeInteger(status.value) || status.value < 100 || status.value > 599) return null
  return { status: status.value as number, code: code && "value" in code && typeof code.value === "number" && Number.isSafeInteger(code.value) && code.value >= 0 ? code.value : "unknown" }
}
function transportError(error: unknown): { webhookId: string | null; credentialStored: boolean } | null {
  if (!error || typeof error !== "object" || utilTypes.isProxy(error) || Object.getPrototypeOf(error) !== WebhookAvatarTransportEvidenceError.prototype) return null
  const knownId = Object.getOwnPropertyDescriptor(error, "webhookId")
  const stored = Object.getOwnPropertyDescriptor(error, "credentialStored")
  if (!knownId || !("value" in knownId) || !stored || !("value" in stored) || typeof stored.value !== "boolean") return null
  try { return { webhookId: knownId.value === null ? null : id(knownId.value), credentialStored: stored.value } } catch { return null }
}
function receipt(activityId: string, request: Request, plan: WebhookAvatarPlan, status: OperationReceipt["status"], timestamp: string, webhookId: string | null, error: string | null = null): OperationReceipt {
  return { activityId, error, guildId: plan.guild.id, kind: request.kind === "creation" ? "webhook-creation" : "webhook-change", operationKeyHash: request.operationKeyHash, planDigest: plan.digest, resourceId: status === "completed" || status === "uncertain" ? webhookId : null, schemaVersion: 1, status, timestamp, verification: status === "completed" ? "match" : null }
}
function activity(activityId: string, request: Request, plan: WebhookAvatarPlan, status: "pending" | "failed" | "uncertain" | "completed", timestamp: string, webhookId: string | null, error: string | null = null): ActivityEntry {
  const common = { avatarAction: request.avatar.action, channelId: request.channelId, error, guildId: plan.guild.id, id: activityId, operationKeyHash: request.operationKeyHash, planDigest: plan.digest, schemaVersion: SCHEMA_VERSION, status, timestamp, verification: status === "completed" ? "match" as const : null }
  return request.kind === "creation" ? { ...common, kind: "webhook-creation", webhookId } : { ...common, kind: "webhook-change", webhookId: request.webhookId, destinationChannelId: null }
}

export class WebhookAvatarService {
  readonly #client: WebhookAvatarServiceClient
  readonly #policy: WebhookAvatarServiceOptions["policy"]
  readonly #activity: ActivityStore
  readonly #operations: OperationStore
  readonly #credentials: WebhookAvatarServiceOptions["credentialStore"]
  readonly #roots: readonly string[]
  readonly #expectedApplicationId: string | undefined
  readonly #expectedBotId: string | undefined
  readonly #clock: () => Date
  readonly #key: Uint8Array
  readonly #randomId: () => string
  constructor(options: WebhookAvatarServiceOptions) {
    this.#client = options.client; this.#policy = options.policy; this.#activity = options.activityStore; this.#operations = options.operationStore; this.#credentials = options.credentialStore
    this.#roots = Object.freeze([...options.fileRoots]); this.#expectedApplicationId = options.expectedApplicationId; this.#expectedBotId = options.expectedBotId
    this.#clock = options.clock ?? (() => new Date()); this.#key = options.planKey ? new Uint8Array(options.planKey) : createReviewedPlanKey(); this.#randomId = options.randomId ?? randomUUID
  }
  async #read<T>(read: () => Promise<T>, options: RequestOptions): Promise<T> {
    try { abort(options); const value = captureWebhookAvatarValue(await read()); abort(options); return value } catch { fail() }
  }
  async #stored(request: Request): Promise<OperationReceipt | undefined> {
    try { const value = await this.#operations.get(request.kind === "creation" ? "webhook-creation" : "webhook-change", request.operationKeyHash); return value === undefined ? undefined : captureWebhookAvatarValue(value) } catch { fail("reservation-evidence") }
  }
  #requestDigest(applicationId: string, botId: string, request: Request): string { return reviewedPlanDigest(this.#key, { domain: REQUEST_DOMAIN, applicationId, botId, request }) }
  async #state(applicationId: string, botId: string, request: Request, options: RequestOptions, reserved?: Reserved): Promise<State> {
    if (id(applicationId) !== id(this.#expectedApplicationId) || id(botId) !== id(this.#expectedBotId)) fail()
    if (request.kind === "creation") this.#policy.assertChannelWebhookAvatarCreatable(request.channelId)
    else this.#policy.assertChannelWebhookAvatarChangeable(request.channelId)
    const mutation = request.kind === "creation" ? this.#client.createWebhookWithAvatar : this.#client.modifyWebhookAvatar
    if ([this.#client.getWebhookAvatarState, this.#client.listChannelWebhookAvatarStates, mutation].some(method => typeof method !== "function") || request.kind === "creation" && typeof this.#credentials?.write !== "function") fail()
    const stored = await this.#stored(request)
    if (reserved) {
      if (!isDeepStrictEqual(stored, reserved.receipt) || reserved.requestDigest !== this.#requestDigest(applicationId, botId, request)) fail("reservation-evidence")
    } else if (stored) fail("operation-spent")
    const application = object(await this.#read(() => this.#client.getCurrentApplication(options), options))
    const user = object(await this.#read(() => this.#client.getCurrentUser(options), options))
    required(application, ["id", "bot"]); required(user, ["id", "bot"])
    const appBot = object(application.bot); required(appBot, ["id", "bot"])
    if (id(application.id) !== applicationId || id(user.id) !== botId || user.bot !== true || id(appBot.id) !== botId || appBot.bot !== true || Object.hasOwn(user, "system") && user.system !== false || Object.hasOwn(appBot, "system") && appBot.system !== false) fail()
    const rawChannel = await this.#read(() => this.#client.getChannel(request.channelId, options), options)
    const channel = object(rawChannel)
    required(channel, ["id", "guild_id", "type", "name", "parent_id", "permission_overwrites"])
    if (id(channel.id) !== request.channelId || !Number.isSafeInteger(channel.type)) fail()
    const guildId = id(channel.guild_id)
    text(channel.name, DISCORD_LIMITS.channelNameCharacters)
    if (channel.parent_id !== null) id(channel.parent_id)
    const policyGuild = request.kind === "creation" ? this.#policy.assertChannelWebhookCreatable(rawChannel) : this.#policy.assertChannelWebhookChangeable(rawChannel)
    if (policyGuild !== guildId) fail()
    const rawGuild = await this.#read(() => this.#client.getGuild(guildId, options), options)
    const guild = object(rawGuild); required(guild, ["id", "name", "owner_id"])
    if (id(guild.id) !== guildId) fail(); id(guild.owner_id); text(guild.name, DISCORD_LIMITS.guildNameCharacters)
    const rawMember = await this.#read(() => this.#client.getGuildMember(guildId, botId, options), options)
    const member = object(rawMember); required(member, ["user", "roles", "communication_disabled_until"])
    const memberUser = object(member.user); required(memberUser, ["id", "bot"])
    if (id(memberUser.id) !== botId || memberUser.bot !== true || Object.hasOwn(memberUser, "system") && memberUser.system !== false || Object.hasOwn(member, "guild_id") && id(member.guild_id) !== guildId || Object.hasOwn(member, "pending") && member.pending !== false) fail()
    if (member.communication_disabled_until !== null && (!isExplicitOffsetIso8601Timestamp(member.communication_disabled_until) || Date.parse(member.communication_disabled_until) > this.#clock().getTime())) fail()
    if (!Array.isArray(member.roles) || member.roles.length > DISCORD_LIMITS.guildRoles || new Set(member.roles.map(id)).size !== member.roles.length) fail()
    const roles = await this.#read(() => this.#client.getGuildRoles(guildId, options), options)
    if (!Array.isArray(roles) || !roles.length || roles.length > DISCORD_LIMITS.guildRoles) fail()
    const roleIds = new Set<string>()
    for (const value of roles) {
      const role = object(value); required(role, ["id", "permissions", "position", "managed"])
      const roleId = id(role.id)
      if (roleIds.has(roleId) || typeof role.managed !== "boolean" || !Number.isSafeInteger(role.position) || (role.position as number) < 0) fail()
      permissionBits(role.permissions); roleIds.add(roleId)
    }
    if (!roleIds.has(guildId) || member.roles.some(roleId => !roleIds.has(roleId as string))) fail()
    if (!Array.isArray(channel.permission_overwrites) || channel.permission_overwrites.length > DISCORD_LIMITS.channelPermissionOverwrites) fail()
    const overwriteIds = new Set<string>()
    for (const value of channel.permission_overwrites) {
      const overwrite = object(value); required(overwrite, ["id", "type", "allow", "deny"])
      const target = id(overwrite.id)
      if (overwrite.type !== 0 && overwrite.type !== 1 || overwriteIds.has(target) || overwrite.type === 0 && !roleIds.has(target)) fail()
      const allow = permissionBits(overwrite.allow); const deny = permissionBits(overwrite.deny)
      if ((allow & deny) !== 0n || ((allow | deny) & ~CHANNEL_PERMISSION_MASK) !== 0n) fail()
      overwriteIds.add(target)
    }
    const evaluated = evaluateBotChannelPermissions({ botId, channel: rawChannel, guildId, member: rawMember, permissionChannel: rawChannel, roles })
    if (evaluated.confidence !== "complete" || unknownDiscordPermissionBits(BigInt(evaluated.effectivePermissions)) !== 0n || !evaluated.effectivePermissionNames.includes("VIEW_CHANNEL") || !evaluated.effectivePermissionNames.includes("MANAGE_WEBHOOKS")) fail()
    const permission: WebhookPermissionEvidence = { administrator: evaluated.administrator, confidence: "complete", effectivePermissions: evaluated.effectivePermissions, manageWebhooks: true, permissionSourceChannelId: request.channelId, viewChannel: true }
    const inventory = inventoryValue(await this.#read(() => this.#client.listChannelWebhookAvatarStates!(request.channelId, options), options), request.channelId, guildId)
    const current = request.kind === "change" ? inventory.find(value => value.webhook.id === request.webhookId) ?? null : null
    if (request.kind === "change" && (!current || current.webhook.type !== 1 || current.webhook.channelId !== request.channelId || current.webhook.guildId !== guildId || !current.guildObserved)) fail()
    if (request.kind === "creation" && inventory.length >= DISCORD_LIMITS.webhooksPerChannel) fail()
    return { application, user, channel: rawChannel, guild: rawGuild, member: rawMember, roles, inventory, permission, current }
  }
  async #build(applicationId: string, botId: string, request: Request, options: RequestOptions, reserved?: Reserved): Promise<Review> {
    const state = await this.#state(applicationId, botId, request, options, reserved)
    let file: WebhookAvatarImageFileSnapshot | null = null
    if (request.avatar.action === "set") {
      try { if (!this.#roots.length) fail(); file = await readWebhookAvatarImageFileSnapshot({ filePath: request.avatar.filePath, planKey: this.#key, roots: this.#roots }); abort(options) } catch { fail("file-evidence") }
    }
    const writeRequired = request.kind === "creation" || request.avatar.action === "set" || state.current?.avatarHash !== null
    const digest = reviewedPlanDigest(this.#key, { domain: PLAN_DOMAIN, applicationId, botId, request, state, file: file ? { binding: file.binding, contentDigest: file.contentDigest, review: file.review } : null })
    const plan: WebhookAvatarPlan = { mode: "avatar", kind: request.kind, action: request.kind === "creation" ? "create" : writeRequired ? "update" : "none", applicationId, botId, auditReason: request.auditReason,
      channel: { id: request.channelId, guildId: state.guild.id, name: state.channel.name!, parentId: state.channel.parent_id ?? null, type: state.channel.type }, guild: { id: state.guild.id, name: state.guild.name }, createdAt: this.#clock().toISOString(), digest, operationKeyHash: request.operationKeyHash, requestedFields: ["avatar"], avatarAction: request.avatar.action, webhookId: request.kind === "change" ? request.webhookId : null,
      ...(request.kind === "creation" ? { name: request.name } : {}), current: state.current ? observation(state.current) : null, currentWebhook: state.current ? { name: state.current.webhook.name, applicationId: state.current.webhook.applicationId, creatorObserved: state.current.creatorObserved, creatorUserId: state.current.webhook.creatorUserId, type: "incoming" } : null, desired: { isSet: request.avatar.action === "set" }, ...(file ? { file: webhookAvatarPublicFileMetadata(file) } : {}), permission: state.permission, inventory: { returned: state.inventory.length, safetyLimit: DISCORD_LIMITS.webhooksPerChannel }, credentialCustodyRequired: request.kind === "creation", schemaVersion: SCHEMA_VERSION, status: writeRequired ? "planned" : "already-current", writeRequired,
      warnings: ["Verification compares returned avatar metadata, not uploaded or CDN bytes; unchanged hashes may be valid", "No CDN image is fetched, and clear does not prove erasure of previous remote objects", "Only the reviewed local static-image subset is supported", "Creation credentials remain private and custody failure means unconfirmed storage, not known absence", "The operation is one-shot with no automatic retry or rollback", "Existing standard receipt completion-record and terminal-activity cleanup limits remain; no new durable outcome guard is provided"],
    }
    return { plan: captureWebhookAvatarValue(plan), state, file }
  }
  async planCreation(applicationId: string, botId: string, request: WebhookAvatarCreationRequest, options: RequestOptions = {}): Promise<WebhookAvatarPlan> {
    const normalized = normalizeWebhookAvatarCreationRequest(request); const captured = captureWebhookAvatarRequestOptions(options)
    try { return (await this.#build(applicationId, botId, normalized, captured)).plan } catch (error) { throw safePlanError(error) }
  }
  async planChange(applicationId: string, botId: string, request: WebhookAvatarChangeRequest, options: RequestOptions = {}): Promise<WebhookAvatarPlan> {
    const normalized = normalizeWebhookAvatarChangeRequest(request); const captured = captureWebhookAvatarRequestOptions(options)
    try { return (await this.#build(applicationId, botId, normalized, captured)).plan } catch (error) { throw safePlanError(error) }
  }
  executeCreation(applicationId: string, botId: string, request: WebhookAvatarCreationRequest, digest: string, options: RequestOptions = {}): Promise<WebhookAvatarResult> { return this.#execute(applicationId, botId, normalizeWebhookAvatarCreationRequest(request), digest, captureWebhookAvatarRequestOptions(options)) }
  executeChange(applicationId: string, botId: string, request: WebhookAvatarChangeRequest, digest: string, options: RequestOptions = {}): Promise<WebhookAvatarResult> { return this.#execute(applicationId, botId, normalizeWebhookAvatarChangeRequest(request), digest, captureWebhookAvatarRequestOptions(options)) }
  #changed(request: Request, expected: string, actual: string): Error { return request.kind === "creation" ? new WebhookCreationPlanChangedError(expected, actual) : new WebhookChangePlanChangedError(expected, actual) }
  #executionError(request: Request, result: unknown): Error { return request.kind === "creation" ? new WebhookCreationExecutionError("Webhook avatar operation did not complete with the reported verified settlement", result) : new WebhookChangeExecutionError("Webhook avatar operation did not complete with the reported verified settlement", result) }
  async #execute(applicationId: string, botId: string, request: Request, digest: string, options: RequestOptions): Promise<WebhookAvatarResult> {
    if (typeof digest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(digest)) throw new RangeError("Webhook avatar reviewed digest is invalid")
    let reviewed: Review
    try { reviewed = await this.#build(applicationId, botId, request, options) } catch { throw this.#changed(request, digest, STATE_UNAVAILABLE) }
    if (reviewed.plan.digest !== digest) throw this.#changed(request, digest, reviewed.plan.digest)
    const plan = reviewed.plan
    if (!plan.writeRequired && reviewed.state.current) return { mode: "avatar", kind: request.kind, activityId: null, channelId: request.channelId, guildId: plan.guild.id, webhookId: reviewed.state.current.webhook.id, operationKeyHash: request.operationKeyHash, planDigest: digest, avatar: observation(reviewed.state.current), responseMatched: false, readbackMatched: true, inventoryMatched: true, credentialStored: null, schemaVersion: SCHEMA_VERSION, status: "already-current" }
    const activityId = this.#randomId()
    const pending = captureWebhookAvatarValue(receipt(activityId, request, plan, "pending", this.#clock().toISOString(), null))
    const requestDigest = this.#requestDigest(applicationId, botId, request)
    const proof = (value: unknown) => reviewedPlanDigest(this.#key, { domain: REQUEST_DOMAIN, applicationId, botId, request, plan, receipt: value })
    const pendingProof = proof(pending)
    let reserved = false
    let pendingAudit = false
    let started = false
    let acknowledged = false
    let webhookId: string | null = request.kind === "change" ? request.webhookId : null
    const custody: { stored: boolean | null; webhookId: string | null } = { stored: request.kind === "creation" ? false : null, webhookId: null }
    let finalState: DiscordWebhookAvatarState | null = null
    let sinkCalls = 0
    const base = { mode: "avatar" as const, kind: request.kind, activityId, channelId: request.channelId, guildId: plan.guild.id, operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION }
    try {
      const reservation = object(captureWebhookAvatarData(await this.#operations.reserve(captureWebhookAvatarValue(pending))), ["created", "receipt"])
      if (reservation.created !== true || !isDeepStrictEqual(reservation.receipt, pending)) fail("reservation-evidence")
      reserved = true
      await this.#activity.append(activity(activityId, request, plan, "pending", this.#clock().toISOString(), request.kind === "change" ? request.webhookId : null))
      pendingAudit = true
      reviewed = await this.#build(applicationId, botId, request, options, captureWebhookAvatarValue({ receipt: pending, requestDigest }))
      if (reviewed.plan.digest !== digest || !reviewed.plan.writeRequired) throw this.#changed(request, digest, reviewed.plan.digest)
      const upload: WebhookAvatarUpload = request.avatar.action === "clear" ? { kind: "clear" } : { kind: "image", bytes: copyWebhookAvatarBytes(reviewed.file!.bytes), format: reviewed.file!.review.format }
      const create = this.#client.createWebhookWithAvatar
      const modify = this.#client.modifyWebhookAvatar
      const input = request.kind === "creation" ? { name: request.name, avatar: upload } : { avatar: upload }
      const sink: WebhookAvatarCredentialSink = async (identity, token) => {
        acknowledged = true
        if (++sinkCalls !== 1) fail()
        const value = object(captureWebhookAvatarData(identity), ["webhookId", "channelId", "guildId", "type"])
        const known = id(value.webhookId)
        webhookId = known
        if (id(value.channelId) !== request.channelId || id(value.guildId) !== plan.guild.id || value.type !== 1 || typeof token !== "string" || !token || token.length > DISCORD_LIMITS.webhookTokenCharacters || /\s|[\u0000-\u001F\u007F]/u.test(token)) fail()
        if (reviewed.state.inventory.some(value => value.webhook.id === known)) fail()
        custody.webhookId = known
        await this.#credentials!.write(known, token)
        custody.stored = true
      }
      const stored = await this.#stored(request)
      if (!isDeepStrictEqual(stored, pending) || proof(stored) !== pendingProof) fail("reservation-evidence")
      abort(options)
      started = true
      const raw = await (request.kind === "creation" ? Reflect.apply(create!, this.#client, [request.channelId, input, sink, request.auditReason, options]) : Reflect.apply(modify!, this.#client, [request.webhookId, input, request.auditReason, options])).then((value: unknown) => { acknowledged = true; if (request.kind === "creation" && webhookId === null) webhookId = safeKnownId(value); return captureWebhookAvatarData(value) })
      const response = stateValue(raw, request.channelId, plan.guild.id)
      if (response.webhook.type !== 1 || response.webhook.channelId !== request.channelId || response.webhook.guildId !== plan.guild.id || (response.avatarHash === null) !== (request.avatar.action === "clear")) fail()
      if (request.kind === "creation") {
        if (custody.stored !== true || sinkCalls !== 1 || custody.webhookId !== response.webhook.id || response.webhook.name !== request.name || reviewed.state.inventory.some(value => value.webhook.id === webhookId)) fail()
      } else {
        if (response.webhook.id !== request.webhookId || !reviewed.state.current || !isDeepStrictEqual(captureWebhookAvatarData({ ...response, avatarHash: reviewed.state.current.avatarHash }), reviewed.state.current)) fail()
      }
      const exact = stateValue(await this.#read(() => this.#client.getWebhookAvatarState!(webhookId!, options), options), request.channelId, plan.guild.id)
      if (!isDeepStrictEqual(response, exact)) fail()
      const inventory = inventoryValue(await this.#read(() => this.#client.listChannelWebhookAvatarStates!(request.channelId, options), options), request.channelId, plan.guild.id)
      const wanted = request.kind === "creation" ? [...reviewed.state.inventory, response] : reviewed.state.inventory.map(value => value.webhook.id === webhookId ? response : value)
      wanted.sort((a, b) => BigInt(a.webhook.id) < BigInt(b.webhook.id) ? -1 : 1)
      if (!isDeepStrictEqual(inventory, wanted)) fail()
      abort(options)
      finalState = exact
    } catch (error) {
      const custodyError = transportError(error)
      if (custodyError) { if (webhookId === null && custodyError.webhookId !== null) webhookId = custodyError.webhookId }
      const api = apiError(error)
      const status = !started || !acknowledged && api !== null && api.status >= 400 && api.status < 500 && api.status !== 408 && api.status !== 429 ? "failed" : "uncertain"
      const errorCode = api ? `DiscordApiError.${api.status}.${api.code}` : "WebhookAvatarVerificationError"
      let operationRecordError: string | null = null
      let activityRecordError: string | null = null
      const reservationUnproven = !reserved || safePlanError(error).reasonCode === "reservation-evidence"
      if (reservationUnproven) operationRecordError = "ReservationOwnershipUnconfirmed"
      else try { await this.#operations.finish(receipt(activityId, request, plan, status, this.#clock().toISOString(), webhookId, errorCode)) } catch { operationRecordError = "OperationRecordError" }
      if (reserved) try { await this.#activity.append(activity(activityId, request, plan, status, this.#clock().toISOString(), webhookId, errorCode)) } catch { activityRecordError = "ActivityRecordError" }
      throw this.#executionError(request, { ...base, webhookId, credentialStored: custody.stored, credentialCustody: request.kind === "creation" ? custody.stored ? "confirmed" : "unconfirmed" : "not-applicable", error: errorCode, operationRecordError, activityRecordError, status: reserved && !pendingAudit ? "blocked-audit-failed" : status })
    }
    const result: WebhookAvatarResult = { ...base, webhookId: finalState!.webhook.id, avatar: observation(finalState!), responseMatched: true, readbackMatched: true, inventoryMatched: true, credentialStored: custody.stored, status: "completed" }
    try { await this.#operations.finish(receipt(activityId, request, plan, "completed", this.#clock().toISOString(), result.webhookId)) } catch {
      let activityRecordError: string | null = null
      try { await this.#activity.append(activity(activityId, request, plan, "completed", this.#clock().toISOString(), result.webhookId)) } catch { activityRecordError = "ActivityRecordError" }
      throw this.#executionError(request, { ...result, status: "completed-operation-record-failed", operationRecordError: "OperationRecordError", activityRecordError })
    }
    try { await this.#activity.append(activity(activityId, request, plan, "completed", this.#clock().toISOString(), result.webhookId)) } catch { throw this.#executionError(request, { ...result, status: "completed-audit-failed", activityRecordError: "ActivityRecordError" }) }
    return result
  }
}
