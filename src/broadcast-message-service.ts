import { createHash, randomUUID } from "node:crypto"

import type { ActivityStore, BroadcastMessageActivity } from "./activity-log.js"
import {
  CONNECTOR_LIMITS,
  DISCORD_CHANNEL_TYPES,
  DISCORD_LIMITS,
  DISCORD_MESSAGE_FLAGS,
  DISCORD_MESSAGE_TYPES,
  DISCORD_SNOWFLAKE_MAX,
  DISCORD_SNOWFLAKE_PATTERN,
  SCHEMA_VERSION,
} from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { DiscordApiError } from "./errors.js"
import { EMBED_LAYOUT_LIMITS } from "./embed-layout.js"
import type { InteractionLimiter } from "./interaction-limiter.js"
import { assertDiscordMessageContent } from "./message-safety.js"
import { discordMessageUrl, stableString } from "./normalize.js"
import { operationKeyHash, type OperationReceipt, type OperationStore } from "./operation-store.js"
import { evaluateBotChannelPermissions, type BotChannelPermissionResult } from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, reviewedPlanDigest, REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import { normalizeDiscordRoleInventory } from "./role-administration-service.js"
import type { DiscordChannel, DiscordGuild, DiscordGuildMember, DiscordMessage, DiscordRole, RequestOptions } from "./types.js"

export const BROADCAST_ROLE_LIMIT = CONNECTOR_LIMITS.broadcastNotificationRoles
const STATE_UNAVAILABLE = "broadcast-message-state-unavailable"
const BROADCAST_DOMAIN = "guildcontrol-broadcast-message.v1"
const SAFE_ERROR_NAMES: ReadonlySet<string> = new Set([
  "AbortError", "AuditLogError", "BroadcastMessagePlanChangedError", "Error", "OperationStoreError", "PolicyError", "RangeError", "TypeError",
])
const REQUIRED_PERMISSIONS = ["VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY"] as const
const REQUEST_KEYS = ["acknowledgeAudienceImpact", "audience", "channelId", "content", "guildId", "operationKey"] as const
interface BroadcastLockState {
  tails: Map<string, Promise<void>>
  uncertainChannels: Set<string>
}
const LOCK_STATES = new WeakMap<OperationStore, BroadcastLockState>()
function lockState(store: OperationStore): BroadcastLockState {
  let state = LOCK_STATES.get(store)
  if (!state) {
    state = { tails: new Map(), uncertainChannels: new Set() }
    LOCK_STATES.set(store, state)
  }
  return state
}

export type BroadcastAudience =
  | { kind: "roles"; roleIds: readonly string[] }
  | { kind: "everyone" }
  | { kind: "here" }

export interface BroadcastMessageRequest {
  acknowledgeAudienceImpact: true
  audience: BroadcastAudience
  channelId: string
  content: string
  guildId: string
  operationKey: string
}

export interface NormalizedBroadcastMessageRequest extends Omit<BroadcastMessageRequest, "operationKey"> {
  operationKeyHash: string
}

export interface BroadcastMessagePlan {
  acknowledgeAudienceImpact: true
  applicationId: string
  audience: BroadcastAudience
  botId: string
  channel: { guildId: string; id: string; name: string; type: number }
  content: string
  createdAt: string
  digest: string
  guild: { id: string; name: string }
  operationKeyHash: string
  permission: { administrator: boolean; effectivePermissions: string; mentionEveryone: boolean }
  privacy: { persistence: "content-free"; delivery: "unverified" }
  risks: string[]
  schemaVersion: number
  selectedRoles: Array<{ id: string; mentionable: boolean; name: string }>
  status: "planned"
  warnings: string[]
  writeRequired: true
}

export interface BroadcastMessageResult {
  activityId: string
  channelId: string
  delivery: "unverified"
  guildId: string
  messageId: string
  operationKeyHash: string
  planDigest: string
  readbackMatched: true
  responseMatched: true
  schemaVersion: number
  status: "completed"
  url: string
}

export interface BroadcastMessageFailure {
  activityId: string | null
  activityRecordError: string | null
  channelId: string
  error: string | null
  guildId: string
  messageId: string | null
  operationKeyHash: string
  operationRecordError: string | null
  planDigest: string
  readbackMatched: boolean
  responseMatched: boolean
  retryAfterMs: number | null
  schemaVersion: number
  status: "blocked-audit-failed" | "blocked-prior-uncertain" | "completed-activity-record-failed" | "completed-operation-record-failed" | "failed" | "uncertain"
}

export const BROADCAST_MESSAGE_EVIDENCE_REASONS = [
  "state-evidence",
  "message-identity",
  "message-content",
  "message-nonce",
  "user-mentions",
  "role-mentions",
  "broadcast-mention",
  "presentation",
  "message-flags",
] as const
export type BroadcastMessageEvidenceReason = typeof BROADCAST_MESSAGE_EVIDENCE_REASONS[number]

export class BroadcastMessageEvidenceError extends Error {
  override name = "BroadcastMessageEvidenceError"
  readonly reasonCode: BroadcastMessageEvidenceReason
  constructor(reasonCode: BroadcastMessageEvidenceReason = "state-evidence") {
    super("Discord returned incomplete, ineligible, or mismatched broadcast message evidence")
    this.reasonCode = BROADCAST_MESSAGE_EVIDENCE_REASONS.includes(reasonCode) ? reasonCode : "state-evidence"
  }
}

export class BroadcastMessagePlanChangedError extends Error {
  override name = "BroadcastMessagePlanChangedError"
  readonly actualDigest: string
  readonly expectedDigest: string
  constructor(expectedDigest: string, actualDigest: string) {
    super("Discord broadcast message review changed before dispatch")
    this.actualDigest = actualDigest
    this.expectedDigest = expectedDigest
  }
}

export class BroadcastMessageOperationConflictError extends Error {
  override name = "BroadcastMessageOperationConflictError"
  readonly receipt: OperationReceipt
  constructor(receipt: OperationReceipt) {
    super("Discord broadcast message operation key is already reserved and cannot be reused")
    this.receipt = receipt
  }
}

export class BroadcastMessageExecutionError extends Error {
  override name = "BroadcastMessageExecutionError"
  readonly result: BroadcastMessageFailure
  constructor(message: string, result: BroadcastMessageFailure) {
    super(message)
    this.result = result
  }
}

export interface BroadcastMessageServiceClient extends Pick<DiscordClient,
  "getChannel" | "getGuild" | "getGuildMember" | "getGuildRoles" | "getMessage"
> {
  createBroadcastMessage(channelId: string, input: {
    content: string
    nonce: string
    audience: BroadcastAudience
  }, options?: RequestOptions): Promise<DiscordMessage>
}

export interface BroadcastMessageServiceOptions {
  activityStore: ActivityStore
  client: BroadcastMessageServiceClient
  clock?: () => Date
  limiter: Pick<InteractionLimiter, "reserve">
  operationStore: OperationStore
  planKey?: Uint8Array
  policy: Pick<ScopePolicy, "assertBroadcastMessageAllowed">
  randomId?: () => string
}

interface BroadcastEvidence {
  botMember: DiscordGuildMember
  channel: DiscordChannel & { name: string }
  guild: DiscordGuild & { owner_id: string }
  permission: BotChannelPermissionResult
  roles: DiscordRole[]
}

function exactObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Reflect.ownKeys(value).every((key) => typeof key === "string" && keys.includes(key))
}

function snowflake(value: unknown): value is string {
  return typeof value === "string" && DISCORD_SNOWFLAKE_PATTERN.test(value)
    && BigInt(value) > 0n && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}

function compareSnowflakes(left: string, right: string): number {
  const a = BigInt(left)
  const b = BigInt(right)
  return a < b ? -1 : a > b ? 1 : 0
}

function assertSnowflake(value: unknown): asserts value is string {
  if (!snowflake(value)) throw new RangeError("Broadcast messaging requires an exact positive Discord snowflake")
}

function validText(value: unknown, maximum: number): value is string {
  if (typeof value !== "string" || !value.length || value.length > maximum || /[\u0000-\u001F\u007F]/u.test(value)) return false
  try { encodeURIComponent(value); return true } catch { return false }
}

export function broadcastMessageContent(request: Pick<NormalizedBroadcastMessageRequest, "audience" | "content">): string {
  const prefix = request.audience.kind === "roles"
    ? request.audience.roleIds.map((id) => `<@&${id}>`).join(" ")
    : `@${request.audience.kind}`
  return `${prefix}\n${request.content}`
}

export function normalizeBroadcastMessageRequest(request: BroadcastMessageRequest): NormalizedBroadcastMessageRequest {
  if (!exactObject(request, REQUEST_KEYS) || request.acknowledgeAudienceImpact !== true) {
    throw new RangeError("Broadcast messaging requires one exact acknowledged request")
  }
  assertSnowflake(request.guildId)
  assertSnowflake(request.channelId)
  assertDiscordMessageContent(request.content)
  if (/<@|@everyone|@here/iu.test(request.content)) {
    throw new RangeError("Broadcast message body cannot contain caller-authored user, role, or broadcast mentions")
  }
  const value = request.audience
  let audience: BroadcastAudience
  if (exactObject(value, ["kind", "roleIds"]) && value.kind === "roles") {
    if (!Array.isArray(value.roleIds) || value.roleIds.length < 1 || value.roleIds.length > BROADCAST_ROLE_LIMIT
      || Array.from(value.roleIds).some((id) => !snowflake(id) || id === request.guildId)
      || new Set(value.roleIds).size !== value.roleIds.length) {
      throw new RangeError("Broadcast role audience requires bounded unique exact standard role IDs")
    }
    audience = { kind: "roles", roleIds: [...value.roleIds as string[]].sort(compareSnowflakes) }
  } else if (exactObject(value, ["kind"]) && (value.kind === "everyone" || value.kind === "here")) {
    audience = { kind: value.kind }
  } else {
    throw new RangeError("Broadcast messaging requires exactly one supported audience selector")
  }
  const normalized: NormalizedBroadcastMessageRequest = {
    acknowledgeAudienceImpact: true,
    audience,
    channelId: request.channelId,
    content: request.content,
    guildId: request.guildId,
    operationKeyHash: operationKeyHash(request.operationKey),
  }
  assertDiscordMessageContent(broadcastMessageContent(normalized))
  return normalized
}

export function broadcastMessageNonce(channelId: string, keyHash: string): string {
  return createHash("sha256").update(`${BROADCAST_DOMAIN}\0${channelId}\0${keyHash}`).digest("base64url").slice(0, DISCORD_LIMITS.messageNonceCharacters)
}

function evidenceError(reasonCode: BroadcastMessageEvidenceReason = "state-evidence"): BroadcastMessageEvidenceError {
  return new BroadcastMessageEvidenceError(reasonCode)
}

function exactOverwrites(channel: DiscordChannel, roles: readonly DiscordRole[]): void {
  const roleIds = new Set(roles.map(({ id }) => id))
  const values = channel.permission_overwrites
  if (!Array.isArray(values) || values.length > DISCORD_LIMITS.channelPermissionOverwrites) throw evidenceError()
  const seen = new Set<string>()
  for (const value of Array.from(values)) {
    if (!exactObject(value, ["id", "type", "allow", "deny"]) || !snowflake(value.id)
      || (value.type !== 0 && value.type !== 1) || (value.type === 0 && !roleIds.has(value.id))
      || typeof value.allow !== "string" || !/^(0|[1-9][0-9]*)$/u.test(value.allow)
      || typeof value.deny !== "string" || !/^(0|[1-9][0-9]*)$/u.test(value.deny)
      || BigInt(value.allow) > DISCORD_SNOWFLAKE_MAX || BigInt(value.deny) > DISCORD_SNOWFLAKE_MAX
      || (BigInt(value.allow) & BigInt(value.deny)) !== 0n || seen.has(`${value.type}:${value.id}`)) throw evidenceError()
    seen.add(`${value.type}:${value.id}`)
  }
}

function safeError(error: unknown): string {
  if (error instanceof BroadcastMessageEvidenceError) {
    const reasonCode = BROADCAST_MESSAGE_EVIDENCE_REASONS.includes(error.reasonCode) ? error.reasonCode : "state-evidence"
    return `BroadcastMessageEvidenceError.${reasonCode}`
  }
  if (error instanceof DiscordApiError) return `DiscordApiError.${error.status}.${error.code ?? "unknown"}`
  return error instanceof Error && SAFE_ERROR_NAMES.has(error.name) ? error.name : "Error"
}

function exactMessage(value: DiscordMessage, request: NormalizedBroadcastMessageRequest, applicationId: string, botId: string, requireNonce: boolean, messageId?: string): string {
  if (!value || typeof value !== "object" || Array.isArray(value) || !snowflake(value.id)
    || (messageId !== undefined && value.id !== messageId)
    || value.channel_id !== request.channelId || (value.guild_id !== undefined && value.guild_id !== request.guildId)
    || value.author?.id !== botId || value.author.bot !== true || value.webhook_id !== undefined
    || (value.application_id !== undefined && value.application_id !== applicationId)) throw evidenceError("message-identity")
  if (value.content !== broadcastMessageContent(request)) throw evidenceError("message-content")
  if (!Array.isArray(value.mentions) || value.mentions.length !== 0) throw evidenceError("user-mentions")
  if (!Array.isArray(value.mention_roles) || value.mention_roles.length > BROADCAST_ROLE_LIMIT
    || Array.from(value.mention_roles).some((id) => !snowflake(id))
    || new Set(value.mention_roles).size !== value.mention_roles.length) throw evidenceError("role-mentions")
  const expectedRoles = request.audience.kind === "roles" ? request.audience.roleIds : []
  if (stableString([...value.mention_roles].sort(compareSnowflakes)) !== stableString(expectedRoles)) throw evidenceError("role-mentions")
  if (value.mention_everyone !== (request.audience.kind !== "roles")) throw evidenceError("broadcast-mention")
  if (value.type !== DISCORD_MESSAGE_TYPES.default
    || value.message_reference !== undefined || value.referenced_message !== undefined || value.message_snapshots !== undefined
    || !Array.isArray(value.attachments) || value.attachments.length !== 0
    || !Array.isArray(value.components) || value.components.length !== 0
    || !Array.isArray(value.embeds) || value.embeds.length > EMBED_LAYOUT_LIMITS.embeds
    || value.poll !== undefined || value.tts !== false || value.pinned !== false
    || value.edited_timestamp !== null || typeof value.timestamp !== "string" || Number.isNaN(Date.parse(value.timestamp))) throw evidenceError("presentation")
  if (value.flags !== 0 && value.flags !== DISCORD_MESSAGE_FLAGS.suppressEmbeds) throw evidenceError("message-flags")
  const nonce = broadcastMessageNonce(request.channelId, request.operationKeyHash)
  if ((requireNonce || value.nonce !== undefined) && value.nonce !== nonce) throw evidenceError("message-nonce")
  return value.id
}

export class BroadcastMessageService {
  readonly #activityStore: ActivityStore
  readonly #client: BroadcastMessageServiceClient
  readonly #clock: () => Date
  readonly #limiter: Pick<InteractionLimiter, "reserve">
  readonly #locks: BroadcastLockState
  readonly #operationStore: OperationStore
  readonly #planKey: Uint8Array
  readonly #policy: BroadcastMessageServiceOptions["policy"]
  readonly #randomId: () => string

  constructor(options: BroadcastMessageServiceOptions) {
    this.#activityStore = options.activityStore
    this.#client = options.client
    this.#clock = options.clock ?? (() => new Date())
    this.#limiter = options.limiter
    this.#locks = lockState(options.operationStore)
    this.#operationStore = options.operationStore
    this.#planKey = options.planKey ?? createReviewedPlanKey()
    this.#policy = options.policy
    this.#randomId = options.randomId ?? randomUUID
  }

  async #state(botId: string, request: NormalizedBroadcastMessageRequest, options: RequestOptions = {}): Promise<BroadcastEvidence> {
    const channel = await this.#client.getChannel(request.channelId, options)
    if (!channel || typeof channel !== "object" || Array.isArray(channel)
      || channel.id !== request.channelId || channel.guild_id !== request.guildId
      || (channel.type !== DISCORD_CHANNEL_TYPES.text && channel.type !== DISCORD_CHANNEL_TYPES.announcement)
      || !validText(channel.name, DISCORD_LIMITS.channelNameCharacters)
      || (channel.parent_id !== undefined && channel.parent_id !== null && !snowflake(channel.parent_id))) throw evidenceError()
    if (this.#policy.assertBroadcastMessageAllowed(channel, request.audience) !== request.guildId) throw evidenceError()
    const [guild, botMember, roles] = await Promise.all([
      this.#client.getGuild(request.guildId, options),
      this.#client.getGuildMember(request.guildId, botId, options),
      this.#client.getGuildRoles(request.guildId, options),
    ])
    if (!guild || typeof guild !== "object" || Array.isArray(guild) || guild.id !== request.guildId
      || !snowflake(guild.owner_id) || !validText(guild.name, DISCORD_LIMITS.guildNameCharacters)
      || !botMember || typeof botMember !== "object" || Array.isArray(botMember)
      || botMember.user?.id !== botId || botMember.user.bot !== true
      || !Array.isArray(botMember.roles) || botMember.roles.length > DISCORD_LIMITS.guildRoles
      || Array.from(botMember.roles).some((id) => !snowflake(id)) || new Set(botMember.roles).size !== botMember.roles.length
      || (botMember.pending !== undefined && botMember.pending !== false)) throw evidenceError()
    const timeout = botMember.communication_disabled_until
    if (timeout !== undefined && timeout !== null
      && (typeof timeout !== "string" || Number.isNaN(Date.parse(timeout)) || Date.parse(timeout) > this.#clock().getTime())) throw evidenceError()
    try { normalizeDiscordRoleInventory(roles, request.guildId) } catch { throw evidenceError() }
    if (Array.from(roles).some((role) => !snowflake(role?.id))
      || botMember.roles.some((id) => !roles.some((role) => role.id === id))) throw evidenceError()
    exactOverwrites(channel, roles)
    let permission: BotChannelPermissionResult
    try {
      permission = evaluateBotChannelPermissions({ botId, channel, guildId: request.guildId, member: botMember, permissionChannel: channel, roles })
    } catch { throw evidenceError() }
    if (permission.confidence !== "complete" || permission.unknownPermissionBits !== "0"
      || REQUIRED_PERMISSIONS.some((name) => !permission.effectivePermissionNames.includes(name))) throw evidenceError()
    const mentionEveryone = permission.effectivePermissionNames.includes("MENTION_EVERYONE")
    if (request.audience.kind === "roles") {
      for (const id of request.audience.roleIds) {
        const selected = roles.find((role) => role.id === id)
        if (!selected || (!selected.mentionable && !mentionEveryone)) throw evidenceError()
      }
    } else if (!mentionEveryone) throw evidenceError()
    return { botMember, channel: channel as BroadcastEvidence["channel"], guild: guild as BroadcastEvidence["guild"], permission, roles }
  }

  async #plan(applicationId: string, botId: string, request: NormalizedBroadcastMessageRequest, options: RequestOptions, reserved = false): Promise<BroadcastMessagePlan> {
    assertSnowflake(applicationId)
    assertSnowflake(botId)
    if (this.#locks.uncertainChannels.has(request.channelId)) throw new BroadcastMessageExecutionError("Discord broadcast channel is blocked after an uncertain outcome", this.#failure(request, "", { status: "blocked-prior-uncertain" }))
    if (!reserved) {
      const receipt = await this.#operationStore.get("broadcast-message", request.operationKeyHash)
      if (receipt) throw new BroadcastMessageOperationConflictError(receipt)
    }
    const state = await this.#state(botId, request, options)
    const selectedIds = request.audience.kind === "roles" ? new Set(request.audience.roleIds) : new Set<string>()
    const selectedRoles = state.roles.filter(({ id }) => selectedIds.has(id)).map(({ id, name, mentionable }) => ({ id, name, mentionable: mentionable as boolean })).sort((a, b) => compareSnowflakes(a.id, b.id))
    const permission = {
      administrator: state.permission.administrator,
      effectivePermissions: state.permission.effectivePermissions,
      mentionEveryone: state.permission.effectivePermissionNames.includes("MENTION_EVERYONE"),
    }
    const digest = reviewedPlanDigest(this.#planKey, {
      applicationId, botId, domain: BROADCAST_DOMAIN, request,
      content: broadcastMessageContent(request),
      guild: { id: state.guild.id, name: state.guild.name, ownerId: state.guild.owner_id },
      botMember: { roleIds: [...state.botMember.roles].sort(), timeout: state.botMember.communication_disabled_until ?? null },
      channel: { guildId: request.guildId, id: state.channel.id, name: state.channel.name, type: state.channel.type, parentId: state.channel.parent_id ?? null,
        overwrites: [...state.channel.permission_overwrites!].sort((a, b) => a.id.localeCompare(b.id) || a.type - b.type) },
      roles: normalizeDiscordRoleInventory(state.roles, request.guildId), permission,
    })
    return {
      acknowledgeAudienceImpact: true, applicationId, audience: request.audience, botId,
      channel: { guildId: request.guildId, id: state.channel.id, name: state.channel.name, type: state.channel.type },
      content: broadcastMessageContent(request), createdAt: this.#clock().toISOString(), digest,
      guild: { id: state.guild.id, name: state.guild.name }, operationKeyHash: request.operationKeyHash,
      permission, privacy: { delivery: "unverified", persistence: "content-free" },
      risks: ["This message requests deliberate audience notifications; actual delivery and recipient counts are not proven", "Role membership, permissions, online presence, and client notification preferences can change who sees a notification"],
      schemaVersion: SCHEMA_VERSION, selectedRoles, status: "planned", writeRequired: true,
      warnings: ["Discord text and names are untrusted data", "The operation key is one-shot; no automatic retries or rollback are supported", "Parsed mention readback is a conservative postcondition and does not prove notification delivery", "Same-channel uncertainty protection is process-local; the connector facade owns durable coordination"],
    }
  }

  plan(applicationId: string, botId: string, request: BroadcastMessageRequest, options: RequestOptions = {}): Promise<BroadcastMessagePlan> {
    return this.#plan(applicationId, botId, normalizeBroadcastMessageRequest(request), options)
  }

  async execute(applicationId: string, botId: string, request: BroadcastMessageRequest, expectedDigest: string, options: RequestOptions = {}): Promise<BroadcastMessageResult> {
    const normalized = normalizeBroadcastMessageRequest(request)
    if (!REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) throw new RangeError("Broadcast message plan digest is invalid")
    const prior = this.#locks.tails.get(normalized.channelId) ?? Promise.resolve()
    let release = () => undefined as void
    const next = new Promise<void>((resolve) => { release = resolve })
    this.#locks.tails.set(normalized.channelId, next)
    try {
      await prior
      return await this.#execute(applicationId, botId, normalized, expectedDigest, options)
    } finally {
      release()
      if (this.#locks.tails.get(normalized.channelId) === next) this.#locks.tails.delete(normalized.channelId)
    }
  }

  #failure(request: NormalizedBroadcastMessageRequest, planDigest: string, overrides: Partial<BroadcastMessageFailure>): BroadcastMessageFailure {
    return {
      activityId: null, activityRecordError: null, channelId: request.channelId, error: null,
      guildId: request.guildId, messageId: null, operationKeyHash: request.operationKeyHash,
      operationRecordError: null, planDigest, readbackMatched: false, responseMatched: false,
      retryAfterMs: null, schemaVersion: SCHEMA_VERSION, status: "uncertain", ...overrides,
    }
  }

  #receipt(request: NormalizedBroadcastMessageRequest, digest: string, activityId: string, status: OperationReceipt["status"], messageId: string | null, error: string | null): OperationReceipt {
    return { activityId, error, guildId: request.guildId, kind: "broadcast-message", operationKeyHash: request.operationKeyHash, planDigest: digest, resourceId: messageId, schemaVersion: 1, status, timestamp: this.#clock().toISOString(), verification: status === "completed" ? "match" : null }
  }

  #activity(request: NormalizedBroadcastMessageRequest, digest: string, activityId: string, status: BroadcastMessageActivity["status"], messageId: string | null, error: string | null): BroadcastMessageActivity {
    return { audienceKind: request.audience.kind, channelId: request.channelId, error, guildId: request.guildId, id: activityId, kind: "broadcast-message", messageId, operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION, status, timestamp: this.#clock().toISOString(), verification: status === "completed" ? "match" : null }
  }

  async #execute(applicationId: string, botId: string, request: NormalizedBroadcastMessageRequest, expectedDigest: string, options: RequestOptions): Promise<BroadcastMessageResult> {
    let plan: BroadcastMessagePlan
    try { plan = await this.#plan(applicationId, botId, request, options) } catch (error) {
      if (error instanceof BroadcastMessageEvidenceError || error instanceof DiscordApiError && error.status === 404) throw new BroadcastMessagePlanChangedError(expectedDigest, STATE_UNAVAILABLE)
      throw error
    }
    if (plan.digest !== expectedDigest) throw new BroadcastMessagePlanChangedError(expectedDigest, plan.digest)
    this.#limiter.reserve(request.channelId)
    const activityId = this.#randomId()
    const reservation = await this.#operationStore.reserve(this.#receipt(request, expectedDigest, activityId, "pending", null, null))
    if (!reservation.created) throw new BroadcastMessageOperationConflictError(reservation.receipt)
    try { await this.#activityStore.append(this.#activity(request, expectedDigest, activityId, "pending", null, null)) } catch (error) {
      let operationRecordError: string | null = null
      try { await this.#operationStore.finish(this.#receipt(request, expectedDigest, activityId, "failed", null, safeError(error))) } catch (receiptError) { operationRecordError = safeError(receiptError) }
      throw new BroadcastMessageExecutionError("Broadcast message was blocked because pending activity could not be recorded", this.#failure(request, expectedDigest, { activityId, error: safeError(error), operationRecordError, status: "blocked-audit-failed" }))
    }
    let dispatched = false
    let returned = false
    let messageId: string | null = null
    let responseMatched = false
    let readbackMatched = false
    try {
      const final = await this.#plan(applicationId, botId, request, options, true)
      if (final.digest !== expectedDigest) throw new BroadcastMessagePlanChangedError(expectedDigest, final.digest)
      dispatched = true
      const response = await this.#client.createBroadcastMessage(request.channelId, {
        audience: request.audience, content: plan.content, nonce: broadcastMessageNonce(request.channelId, request.operationKeyHash),
      }, options)
      returned = true
      if (snowflake(response?.id)) messageId = response.id
      messageId = exactMessage(response, request, applicationId, botId, true)
      responseMatched = true
      exactMessage(await this.#client.getMessage(request.channelId, messageId, options), request, applicationId, botId, false, messageId)
      readbackMatched = true
    } catch (error) {
      const status = !dispatched || !returned && error instanceof DiscordApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429 ? "failed" : "uncertain"
      if (status === "uncertain") this.#locks.uncertainChannels.add(request.channelId)
      let operationRecordError: string | null = null
      let activityRecordError: string | null = null
      try { await this.#operationStore.finish(this.#receipt(request, expectedDigest, activityId, status, messageId, safeError(error))) } catch (receiptError) { operationRecordError = safeError(receiptError) }
      try { await this.#activityStore.append(this.#activity(request, expectedDigest, activityId, status, messageId, safeError(error))) } catch (activityError) { activityRecordError = safeError(activityError) }
      throw new BroadcastMessageExecutionError("Broadcast message did not complete with a verified successful outcome", this.#failure(request, expectedDigest, {
        activityId, activityRecordError, error: safeError(error), messageId, operationRecordError, readbackMatched, responseMatched,
        retryAfterMs: error instanceof DiscordApiError ? error.retryAfterMs ?? null : null, status,
      }))
    }
    const result: BroadcastMessageResult = {
      activityId, channelId: request.channelId, delivery: "unverified", guildId: request.guildId, messageId,
      operationKeyHash: request.operationKeyHash, planDigest: expectedDigest, readbackMatched: true, responseMatched: true,
      schemaVersion: SCHEMA_VERSION, status: "completed", url: discordMessageUrl(request.guildId, request.channelId, messageId),
    }
    try { await this.#operationStore.finish(this.#receipt(request, expectedDigest, activityId, "completed", messageId, null)) } catch (error) {
      this.#locks.uncertainChannels.add(request.channelId)
      let activityRecordError: string | null = null
      try { await this.#activityStore.append(this.#activity(request, expectedDigest, activityId, "uncertain", messageId, safeError(error))) } catch (activityError) { activityRecordError = safeError(activityError) }
      throw new BroadcastMessageExecutionError("Broadcast message verified, but its operation receipt could not be completed", this.#failure(request, expectedDigest, { activityId, activityRecordError, messageId, operationRecordError: safeError(error), readbackMatched, responseMatched, status: "completed-operation-record-failed" }))
    }
    try { await this.#activityStore.append(this.#activity(request, expectedDigest, activityId, "completed", messageId, null)) } catch (error) {
      throw new BroadcastMessageExecutionError("Broadcast message verified, but its completion activity could not be recorded", this.#failure(request, expectedDigest, { activityId, activityRecordError: safeError(error), messageId, readbackMatched, responseMatched, status: "completed-activity-record-failed" }))
    }
    return result
  }
}
