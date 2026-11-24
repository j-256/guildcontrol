import { AsyncLocalStorage } from "node:async_hooks"
import { isDeepStrictEqual, types as silentTypes } from "node:util"
import { projectApplicationPrivilegedIntents } from "./application-posture.js"
import { hasSilentEmbedDeliverySelection, captureSilentEmbedPublicationValue, captureSilentEmbedPublicationRequestOptions, canonicalSilentEmbedPublicationId } from "./silent-embed-publication.js"
import { writeResourceTarget, type WriteCoordinator } from "./write-coordination.js"
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto"

import type {
  ActivityStore,
  EmbedMessageActivity,
  EmbedMessageActivityStatus,
} from "./activity-log.js"
import {
  compileNormalizedEmbedLayout,
  embedLayoutText,
  embedPresentationsEqual,
  isExplicitOffsetIso8601Timestamp,
  parseDiscordEmbedPresentation,
  reviewEmbedPresentation,
  reviewNormalizedEmbedPresentation,
  type EmbedLayoutCounts,
  type EmbedLayoutInput,
  type EmbedPresentationReview,
  type NormalizedEmbedPresentation,
} from "./embed-layout.js"
import {
  DISCORD_CHANNEL_TYPES,
  DISCORD_LIMITS,
  DISCORD_MESSAGE_REFERENCE_TYPES,
  DISCORD_MESSAGE_FLAGS,
  DISCORD_MESSAGE_TYPES,
  DISCORD_SNOWFLAKE_MAX,
  DISCORD_SNOWFLAKE_PATTERN,
  SCHEMA_VERSION,
} from "./constants.js"
import type {
  CreateEmbedMessageInput,
  DiscordClient,
  EditEmbedMessageInput,
} from "./discord-client.js"
import {
  EmbedMessageEvidenceError,
  EmbedMessageExecutionError,
  EmbedMessageOperationConflictError,
  EmbedMessagePlanChangedError,
  DiscordApiError,
  PolicyError, InteractionRateLimitError, WriteCoordinationConflictError, WriteCoordinationQuarantinedError,
} from "./errors.js"
import { InteractionLimiter } from "./interaction-limiter.js"
import {
  discordAllowedMentions,
  discordMentionedUserIds,
  discordReviewedNotificationAuthorization,
  type DiscordNotificationAuthorization,
} from "./message-safety.js"
import { discordMessageUrl } from "./normalize.js"
import {
  type OperationReceipt,
  type OperationStore,
  operationKeyHash,
} from "./operation-store.js"
import {
  DISCORD_PERMISSIONS,
  evaluateBotChannelPermissions,
  type BotChannelPermissionResult,
  type DiscordPermissionName,
} from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import {
  createReviewedPlanKey,
  REVIEWED_PLAN_DIGEST_PATTERN,
  reviewedPlanDigest,
} from "./reviewed-plan.js"
import type {
  DiscordChannel,
  DiscordGuild,
  DiscordGuildMember,
  DiscordMessage,
  DiscordRole,
  DiscordThreadMember,
  RequestOptions,
} from "./types.js"

export const EMBED_MESSAGE_ACTIONS = [
  "create",
  "edit",
] as const

export type EmbedMessageAction = typeof EMBED_MESSAGE_ACTIONS[number]
export type EmbedMessageContentIntentStatus = "disabled" | "enabled" | "unknown"

const STATE_UNAVAILABLE = "embed-message-state-unavailable"
const TEXT_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const EMBED_MESSAGE_CHANNEL_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.announcementThread,
  DISCORD_CHANNEL_TYPES.privateThread,
  DISCORD_CHANNEL_TYPES.publicThread,
  DISCORD_CHANNEL_TYPES.text,
])
const THREAD_CHANNEL_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcementThread,
  DISCORD_CHANNEL_TYPES.privateThread,
  DISCORD_CHANNEL_TYPES.publicThread,
])
const THREAD_PARENT_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.text,
])
const REPLY_MESSAGE_TYPES: ReadonlySet<number> = new Set([0, 19])
const PRIVACY_OMITTED_FIELDS = [
  "attachmentUrls",
  "embedLayouts",
  "embedText",
  "messageContent",
  "mentionProfiles",
  "nonce",
  "notificationUserIds",
  "parsedUserMentionIds",
  "rawOperationKey",
  "rawPayloads",
  "replyAuthorId",
] as const
const CREATE_REQUEST_KEYS: ReadonlySet<string> = new Set([
  "action",
  "channelId",
  "content",
  "embeds",
  "notifyReplyAuthor",
  "notifyUserIds",
  "operationKey",
  "replyToMessageId",
])
const EDIT_REQUEST_KEYS: ReadonlySet<string> = new Set([
  "action",
  "channelId",
  "content",
  "embeds",
  "messageId",
  "notifyUserIds",
  "operationKey",
])

export interface EmbedMessageRequest {
  delivery?: "silent"
  action: EmbedMessageAction
  channelId: string
  content?: string
  embeds: readonly EmbedLayoutInput[]
  messageId?: string
  notifyReplyAuthor?: boolean
  notifyUserIds?: readonly string[]
  operationKey: string
  replyToMessageId?: string
}

export interface NormalizedEmbedMessageRequest {
  delivery?: "silent"
  action: EmbedMessageAction
  channelId: string
  messageId: string | null
  notifyReplyAuthor: boolean
  notifyUserIds: string[]
  operationKey: string
  operationKeyHash: string
  presentation: NormalizedEmbedPresentation
  replyToMessageId: string | null
  review: EmbedPresentationReview
}

export interface EmbedMessagePrivacyProjection {
  durableRecords: "content-free"
  omittedFields: typeof PRIVACY_OMITTED_FIELDS
  planPersistence: "none"
  rawPayloads: "omitted"
}

export interface EmbedMessagePermissionEvidence {
  administrator: boolean
  appliedRoleIds: string[]
  canReadMessages: true
  confidence: "complete"
  effectivePermissionNames: DiscordPermissionName[]
  effectivePermissions: string
  permissionSourceChannelId: string
  privateThreadAccess: "lookup-succeeded" | "not-applicable"
  requiredPermissionNames: DiscordPermissionName[]
}

export interface EmbedMessagePlan {
  delivery?: "silent"
  action: EmbedMessageAction
  applicationId: string
  botId: string
  channel: {
    guildId: string
    id: string
    parentId: string | null
    type: number
  }
  createdAt: string
  current: {
    flags: number
    messageId: string
    parsedUserMentionIds: string[]
    pinned: boolean
    presentation: NormalizedEmbedPresentation
    preview: string
    timestamp: string
  } | null
  digest: string
  guild: {
    id: string
    name: string
  }
  messageContentIntent: "enabled"
  notificationAuthorization: DiscordNotificationAuthorization
  notificationUserIds: string[]
  notifyReplyAuthor: boolean
  operationKeyHash: string
  permission: EmbedMessagePermissionEvidence
  privacy: EmbedMessagePrivacyProjection
  reply: {
    authorId: string
    messageId: string
    type: number
  } | null
  schemaVersion: number
  status: "already-current" | "planned"
  target: {
    aggregateCharacters: number
    contentCharacters: number
    counts: EmbedLayoutCounts
    messageId: string | null
    presentation: NormalizedEmbedPresentation
    preview: string
    requestBytes: number
    suppressedUserMentionIds: string[]
  }
  warnings: string[]
  writeRequired: boolean
}

export interface EmbedMessageResult {
  action: EmbedMessageAction
  activityId: string | null
  channelId: string
  guildId: string
  messageId: string
  operationKeyHash: string
  planDigest: string
  readbackMatched: true
  responseMatched: true
  schemaVersion: number
  status: "already-current" | "completed"
  url: string
}

export type EmbedMessageVerificationReason =
  | "message-missing"
  | "message-state-mismatch"
  | "operation-failed"
  | "operation-not-found"
  | "operation-pending"
  | "operation-uncertain"
  | "receipt-target-mismatch"
  | "request-mismatch"

export interface EmbedMessageVerificationResult {
  action: EmbedMessageAction
  activityId: string | null
  channelId: string
  guildId: string | null
  messageId: string | null
  operationKeyHash: string
  planDigest: string | null
  readbackMatched: boolean
  reason: EmbedMessageVerificationReason | null
  receiptStatus: OperationReceipt["status"] | null
  requestMatched: boolean
  schemaVersion: number
  status: "blocked" | "drifted" | "not-found" | "verified"
  timestamp: string | null
  url: string | null
}

export interface EmbedMessageServiceClient extends Pick<
  DiscordClient,
  | "createEmbedMessage"
  | "editEmbedMessage"
  | "getChannel"
  | "getGuild"
  | "getGuildMember"
  | "getGuildRoles"
  | "getMessage"
  | "getThreadMember"
> {
  createSilentEmbedMessage?: DiscordClient["createSilentEmbedMessage"]
  getSilentEmbedMessage?: DiscordClient["getSilentEmbedMessage"]
  getCurrentApplication?: DiscordClient["getCurrentApplication"]
  getCurrentUser?: DiscordClient["getCurrentUser"]
}

export interface EmbedMessageServiceOptions {
  silentIdentity?: Readonly<{applicationId:string;botId:string}>
  writeCoordinator?: WriteCoordinator
  activityStore: ActivityStore
  client: EmbedMessageServiceClient
  clock?: () => Date
  limiter: InteractionLimiter
  operationStore: OperationStore
  planKey?: Uint8Array
  policy: ScopePolicy
  randomId?: () => string
  verificationKey?: Uint8Array
}

interface ExistingEmbedMessage {
  editedTimestamp: string | null
  flags: number
  message: DiscordMessage
  parsedUserMentionIds: string[]
  pinned: boolean
  presentation: NormalizedEmbedPresentation
  timestamp: string
}

interface EmbedMessageState {
  botMember: DiscordGuildMember
  channel: DiscordChannel
  current: ExistingEmbedMessage | null
  guild: DiscordGuild
  guildId: string
  notificationAuthorization: DiscordNotificationAuthorization
  parent: DiscordChannel | null
  permission: BotChannelPermissionResult & { confidence: "complete" }
  reply: DiscordMessage | null
  roles: DiscordRole[]
}

interface BuiltEmbedMessagePlan {
  plan: EmbedMessagePlan
  state: EmbedMessageState
}

interface EmbedMessageStateOptions {
  allowOperationReceipt?: boolean
  includeCurrent?: boolean
  permissionMode?: EmbedMessagePermissionMode
}

type EmbedMessagePermissionMode = "read" | "write"

function evidenceError(message: string, cause?: unknown): EmbedMessageEvidenceError {
  return new EmbedMessageEvidenceError(
    message,
    cause === undefined ? undefined : { cause },
  )
}

function positiveSnowflake(value: unknown): value is string {
  return typeof value === "string"
    && DISCORD_SNOWFLAKE_PATTERN.test(value)
    && BigInt(value) >= 1n
    && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}

function assertPositiveSnowflake(value: unknown, name: string): asserts value is string {
  if (!positiveSnowflake(value)) {
    throw new RangeError(`${name} must be an exact Discord snowflake`)
  }
}

function validTimestamp(value: unknown): value is string {
  return isExplicitOffsetIso8601Timestamp(value)
}

function validText(value: unknown, maximum: number): value is string {
  if (
    typeof value !== "string"
    || [...value].length < 1
    || [...value].length > maximum
    || TEXT_CONTROL_PATTERN.test(value)
  ) return false
  try {
    encodeURIComponent(value)
    return true
  } catch {
    return false
  }
}

function onlyKnownKeys(
  value: Record<string, unknown>,
  keys: ReadonlySet<string>,
): boolean {
  return Object.keys(value).every((key) => keys.has(key))
}

function hasOwnSilentEmbedDelivery(request: EmbedMessageRequest | NormalizedEmbedMessageRequest): boolean {
  if (silentTypes.isProxy(request)) throw silentEvidence()
  if (!Object.hasOwn(request,"delivery")) return false
  const descriptor = Object.getOwnPropertyDescriptor(request,"delivery")!
  if (!Object.hasOwn(descriptor,"value") || !descriptor.enumerable || descriptor.value !== "silent") throw new RangeError("Silent embed delivery requires an exact create request")
  return true
}

export function normalizeEmbedMessageRequest(
  request: EmbedMessageRequest,
): NormalizedEmbedMessageRequest {
  const silent = hasSilentEmbedDeliverySelection(request)
  if (silent) {
    request = captureSilentEmbedPublicationValue(request)
    if (!hasOwnSilentEmbedDelivery(request) || request.action !== "create") throw new RangeError("Silent embed delivery requires an exact create request")
  }
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new RangeError("Discord embed-message request must be an object")
  }
  if (!EMBED_MESSAGE_ACTIONS.includes(request.action)) {
    throw new RangeError("Discord embed-message action must be create or edit")
  }
  const allowedKeys = silent ? new Set([...CREATE_REQUEST_KEYS,"delivery"]) : request.action === "create" ? CREATE_REQUEST_KEYS : EDIT_REQUEST_KEYS
  if (!onlyKnownKeys(request as unknown as Record<string, unknown>, allowedKeys)) {
    throw new RangeError("Discord embed-message request contains unsupported action fields")
  }
  assertPositiveSnowflake(request.channelId, "Discord embed-message channel ID")
  const messageId = request.messageId ?? null
  const replyToMessageId = request.replyToMessageId ?? null
  if (request.action === "edit") {
    assertPositiveSnowflake(messageId, "Discord embed-message edit target ID")
  } else if (messageId !== null) {
    throw new RangeError("Discord embed-message create request cannot include a message ID")
  }
  if (replyToMessageId !== null) {
    assertPositiveSnowflake(replyToMessageId, "Discord embed-message reply target ID")
  }
  if (
    request.notifyReplyAuthor !== undefined
    && typeof request.notifyReplyAuthor !== "boolean"
  ) {
    throw new RangeError("Discord embed-message reply notification must be a boolean")
  }
  if (request.notifyReplyAuthor && replyToMessageId === null) {
    throw new RangeError("Discord embed-message reply notification requires a reply target")
  }
  const review = reviewEmbedPresentation(
    { content: request.content, embeds: request.embeds },
    request.notifyUserIds,
  )
  if (silent) for (const value of [request.channelId,...(replyToMessageId ? [replyToMessageId] : []),...review.notificationUserIds]) canonicalSilentEmbedPublicationId(value)
  return {
    ...(silent ? {delivery:"silent" as const} : {}),
    action: request.action,
    channelId: request.channelId,
    messageId,
    notifyReplyAuthor: request.notifyReplyAuthor ?? false,
    notifyUserIds: review.notificationUserIds,
    operationKey: request.operationKey,
    operationKeyHash: operationKeyHash(request.operationKey),
    presentation: review.presentation,
    replyToMessageId,
    review,
  }
}

export function embedMessageNonce(
  channelId: string,
  operationKey: string,
  delivery?: "silent",
): string {
  return createHash("sha256")
    .update(delivery === "silent" ? "guildcontrol-silent-embed-message-nonce.v1\0" : "guildcontrol-embed-message.v1\0")
    .update(channelId)
    .update("\0")
    .update(operationKey)
    .digest("base64url")
    .slice(0, DISCORD_LIMITS.messageNonceCharacters)
}

export function embedMessageVerificationKey(token: string): Uint8Array {
  if (typeof token !== "string" || !token.trim()) {
    throw new RangeError("Discord embed-message verification requires a non-empty secret")
  }
  return createHmac("sha256", token)
    .update("guildcontrol-embed-message-verification-key.v1\0")
    .digest()
}

export function embedMessageRequestDigest(
  key: Uint8Array,
  applicationId: string,
  botId: string,
  request: NormalizedEmbedMessageRequest,
): string {
  assertPositiveSnowflake(applicationId, "Discord connector application ID")
  assertPositiveSnowflake(botId, "Discord connector bot ID")
  return reviewedPlanDigest(key, {
    applicationId,
    botId,
    domain: hasOwnSilentEmbedDelivery(request) ? "guildcontrol-silent-embed-message-request.v1" : "guildcontrol-embed-message-request.v1",
    request: {
      ...(hasOwnSilentEmbedDelivery(request) ? {delivery:"silent"} : {}),
      action: request.action,
      channelId: request.channelId,
      messageId: request.messageId,
      notifyReplyAuthor: request.notifyReplyAuthor,
      notifyUserIds: request.notifyUserIds,
      operationKeyHash: request.operationKeyHash,
      presentation: request.presentation,
      replyToMessageId: request.replyToMessageId,
    },
  })
}

function matchingDigest(left: string, right: string): boolean {
  if (
    !REVIEWED_PLAN_DIGEST_PATTERN.test(left)
    || !REVIEWED_PLAN_DIGEST_PATTERN.test(right)
  ) return false
  return timingSafeEqual(Buffer.from(left), Buffer.from(right))
}

function channelSnapshot(channel: DiscordChannel) {
  return {
    guildId: channel.guild_id ?? null,
    id: channel.id,
    parentId: channel.parent_id ?? null,
    permissionOverwrites: channel.permission_overwrites ?? null,
    threadMetadata: channel.thread_metadata ?? null,
    type: channel.type,
  }
}

function roleSnapshot(roles: readonly DiscordRole[]) {
  return roles.map((role) => ({
    id: role.id,
    managed: role.managed,
    name: role.name,
    permissions: role.permissions,
    position: role.position,
  }))
}

function referenceSnapshot(message: DiscordMessage) {
  const reference = message.message_reference
  return reference === undefined
    ? null
    : {
        channelId: reference.channel_id ?? null,
        guildId: reference.guild_id ?? null,
        messageId: reference.message_id ?? null,
        type: reference.type ?? DISCORD_MESSAGE_REFERENCE_TYPES.default,
      }
}

function exactChannel(
  channel: DiscordChannel,
  channelId: string,
  description: string,
): DiscordChannel {
  if (
    !channel
    || typeof channel !== "object"
    || Array.isArray(channel)
    || channel.id !== channelId
    || !positiveSnowflake(channel.id)
    || !positiveSnowflake(channel.guild_id)
    || !Number.isSafeInteger(channel.type)
    || !EMBED_MESSAGE_CHANNEL_TYPES.has(channel.type)
    || (channel.parent_id !== undefined
      && channel.parent_id !== null
      && !positiveSnowflake(channel.parent_id))
    || (channel.permission_overwrites !== undefined
      && !Array.isArray(channel.permission_overwrites))
  ) {
    throw evidenceError(`Discord returned invalid ${description} channel evidence`)
  }
  if (THREAD_CHANNEL_TYPES.has(channel.type)) {
    const metadata = channel.thread_metadata
    if (
      !positiveSnowflake(channel.parent_id)
      || !metadata
      || metadata.archived !== false
      || metadata.locked !== false
      || !validTimestamp(metadata.archive_timestamp)
      || !Number.isInteger(metadata.auto_archive_duration)
    ) {
      throw evidenceError("Discord embed-message thread must be active and unlocked")
    }
  }
  return channel
}

function expectedParentTypes(threadType: number): ReadonlySet<number> {
  if (threadType === DISCORD_CHANNEL_TYPES.announcementThread) {
    return new Set([DISCORD_CHANNEL_TYPES.announcement])
  }
  if (threadType === DISCORD_CHANNEL_TYPES.privateThread) {
    return new Set([DISCORD_CHANNEL_TYPES.text])
  }
  return new Set([
    DISCORD_CHANNEL_TYPES.forum,
    DISCORD_CHANNEL_TYPES.media,
    DISCORD_CHANNEL_TYPES.text,
  ])
}

function exactParent(
  parent: DiscordChannel,
  thread: DiscordChannel,
  guildId: string,
): DiscordChannel {
  if (
    !parent
    || typeof parent !== "object"
    || Array.isArray(parent)
    || parent.id !== thread.parent_id
    || !positiveSnowflake(parent.id)
    || parent.guild_id !== guildId
    || !Number.isSafeInteger(parent.type)
    || !THREAD_PARENT_TYPES.has(parent.type)
    || !expectedParentTypes(thread.type).has(parent.type)
    || !Array.isArray(parent.permission_overwrites)
  ) {
    throw evidenceError("Discord returned invalid embed-message thread parent evidence")
  }
  return parent
}

function exactGuild(guild: DiscordGuild, guildId: string): DiscordGuild {
  if (
    !guild
    || typeof guild !== "object"
    || Array.isArray(guild)
    || guild.id !== guildId
    || !validText(guild.name, DISCORD_LIMITS.channelNameCharacters)
    || !positiveSnowflake(guild.owner_id)
  ) {
    throw evidenceError("Discord returned invalid embed-message guild evidence")
  }
  return guild
}

function exactBotMember(
  member: DiscordGuildMember,
  botId: string,
): DiscordGuildMember {
  if (
    !member
    || typeof member !== "object"
    || Array.isArray(member)
    || !Array.isArray(member.roles)
    || member.roles.length > DISCORD_LIMITS.guildRoles
    || new Set(member.roles).size !== member.roles.length
    || member.roles.some((roleId) => !positiveSnowflake(roleId))
    || !member.user
    || member.user.id !== botId
    || member.user.bot !== true
  ) {
    throw evidenceError("Discord returned invalid embed-message bot member evidence")
  }
  return member
}

function exactRoles(value: readonly DiscordRole[], guildId: string): DiscordRole[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > DISCORD_LIMITS.guildRoles) {
    throw evidenceError("Discord returned an invalid bounded embed-message role inventory")
  }
  const ids = new Set<string>()
  const roles = value.map((role) => {
    if (
      !role
      || typeof role !== "object"
      || Array.isArray(role)
      || !positiveSnowflake(role.id)
      || !validText(role.name, DISCORD_LIMITS.roleNameCharacters)
      || typeof role.permissions !== "string"
      || !/^(0|[1-9][0-9]*)$/.test(role.permissions)
      || typeof role.managed !== "boolean"
      || !Number.isInteger(role.position)
      || role.position < 0
      || ids.has(role.id)
    ) {
      throw evidenceError("Discord returned invalid or duplicate embed-message role evidence")
    }
    ids.add(role.id)
    return role
  })
  const everyone = roles.find((role) => role.id === guildId)
  if (
    !everyone
    || everyone.name !== "@everyone"
    || everyone.managed
    || everyone.position !== 0
  ) {
    throw evidenceError("Discord returned invalid embed-message @everyone role evidence")
  }
  return [...roles].sort((left, right) => left.id.localeCompare(right.id))
}

function exactPrivateThreadMember(
  member: DiscordThreadMember,
  threadId: string,
  botId: string,
): void {
  if (
    !member
    || typeof member !== "object"
    || Array.isArray(member)
    || member.id !== threadId
    || member.user_id !== botId
    || !Number.isSafeInteger(member.flags)
    || member.flags < 0
    || !validTimestamp(member.join_timestamp)
  ) {
    throw evidenceError("Discord returned mismatched private-thread embed-message membership")
  }
}

function requiredPermissions(
  channel: DiscordChannel,
  mode: EmbedMessagePermissionMode = "write",
): DiscordPermissionName[] {
  const readPermissions: DiscordPermissionName[] = [
    "VIEW_CHANNEL",
    "READ_MESSAGE_HISTORY",
  ]
  return mode === "read"
    ? readPermissions
    : [
        ...readPermissions,
        "EMBED_LINKS",
        THREAD_CHANNEL_TYPES.has(channel.type)
          ? "SEND_MESSAGES_IN_THREADS"
          : "SEND_MESSAGES",
      ]
}

function exactPermissions(
  permission: BotChannelPermissionResult,
  channel: DiscordChannel,
  mode: EmbedMessagePermissionMode = "write",
): BotChannelPermissionResult & { confidence: "complete" } {
  if (permission.confidence !== "complete" || permission.canReadMessages !== true) {
    throw evidenceError(
      `Discord returned incomplete embed-message permission evidence: ${permission.warnings.join("; ")}`,
    )
  }
  const required = requiredPermissions(channel, mode)
  const effective = BigInt(permission.effectivePermissions)
  const missing = permission.administrator
    ? []
    : required.filter((name) => (
      (effective & DISCORD_PERMISSIONS[name]) !== DISCORD_PERMISSIONS[name]
    ))
  if (missing.length > 0) {
    throw evidenceError(
      `Discord connector bot lacks embed-message permissions: ${missing.join(", ")}`,
    )
  }
  return permission as BotChannelPermissionResult & { confidence: "complete" }
}

function exactReply(
  message: DiscordMessage,
  channelId: string,
  guildId: string,
  messageId: string,
): DiscordMessage {
  if (
    !message
    || typeof message !== "object"
    || Array.isArray(message)
    || message.id !== messageId
    || message.channel_id !== channelId
    || (message.guild_id !== undefined && message.guild_id !== guildId)
    || !positiveSnowflake(message.id)
    || !positiveSnowflake(message.author?.id)
    || !validTimestamp(message.timestamp)
    || !REPLY_MESSAGE_TYPES.has(message.type)
  ) {
    throw evidenceError("Discord returned invalid embed-message reply evidence")
  }
  return message
}

function emptyArray(value: unknown): boolean {
  return value === undefined || Array.isArray(value) && value.length === 0
}

function exactParsedUserMentionIds(message: DiscordMessage): string[] {
  if (
    message.mention_everyone !== false
    || !Array.isArray(message.mention_roles)
    || message.mention_roles.length !== 0
    || !Array.isArray(message.mentions)
    || message.mentions.length > DISCORD_LIMITS.allowedMentionUsers
  ) {
    throw evidenceError("Discord embed message has unsafe parsed mention state")
  }
  const ids = message.mentions.map((mention) => {
    if (
      !mention
      || typeof mention !== "object"
      || Array.isArray(mention)
      || !positiveSnowflake(mention.id)
    ) {
      throw evidenceError("Discord embed message has invalid parsed user mentions")
    }
    return mention.id
  })
  if (new Set(ids).size !== ids.length) {
    throw evidenceError("Discord embed message has duplicate parsed user mentions")
  }
  return ids.sort()
}

function exactMessageBase(
  message: DiscordMessage,
  botId: string,
  channelId: string,
  guildId: string,
  messageId: string,
): void {
  if (
    !message
    || typeof message !== "object"
    || Array.isArray(message)
    || message.id !== messageId
    || message.channel_id !== channelId
    || (message.guild_id !== undefined && message.guild_id !== guildId)
    || !positiveSnowflake(message.id)
    || !validTimestamp(message.timestamp)
    || message.author?.id !== botId
    || message.author.bot !== true
    || message.webhook_id !== undefined
    || typeof message.content !== "string"
    || !Array.isArray(message.attachments)
    || message.attachments.length !== 0
    || !Array.isArray(message.embeds)
    || message.embeds.length < 1
    || !emptyArray(message.components)
    || !emptyArray(message.sticker_items)
    || !emptyArray(message.stickers)
    || message.poll !== undefined
    || message.tts !== false
  ) {
    throw evidenceError("Discord returned mismatched embed-message evidence")
  }
}

function exactFlags(flags: unknown): number {
  if ((flags ?? 0) !== 0) {
    throw evidenceError("Discord embed message must have exact default message flags")
  }
  return 0
}

function exactPresentation(message: DiscordMessage): NormalizedEmbedPresentation {
  try {
    return parseDiscordEmbedPresentation(message.content, message.embeds)
  } catch (error) {
    throw evidenceError("Discord embed message has unsupported static presentation", error)
  }
}

function assertParsedMentionsVisible(
  presentation: NormalizedEmbedPresentation,
  parsedUserMentionIds: readonly string[],
): void {
  const visibleUserMentionIds = new Set(discordMentionedUserIds([
    presentation.content ?? "",
    embedLayoutText(presentation.embeds),
  ].join("\n")))
  if (parsedUserMentionIds.some((userId) => !visibleUserMentionIds.has(userId))) {
    throw evidenceError(
      "Discord embed message contains a parsed user mention absent from its presentation",
    )
  }
}

function exactExistingMessage(
  message: DiscordMessage,
  botId: string,
  channelId: string,
  guildId: string,
  messageId: string,
): ExistingEmbedMessage {
  exactMessageBase(message, botId, channelId, guildId, messageId)
  if (
    message.type !== DISCORD_MESSAGE_TYPES.default
    || message.message_reference !== undefined
    || typeof message.pinned !== "boolean"
    || message.pinned
    || !(message.edited_timestamp === undefined
      || message.edited_timestamp === null
      || validTimestamp(message.edited_timestamp))
  ) {
    throw evidenceError("Discord edit target is not an exact default embed message")
  }
  const presentation = exactPresentation(message)
  const parsedUserMentionIds = exactParsedUserMentionIds(message)
  assertParsedMentionsVisible(presentation, parsedUserMentionIds)
  return {
    editedTimestamp: message.edited_timestamp ?? null,
    flags: exactFlags(message.flags),
    message,
    parsedUserMentionIds,
    pinned: message.pinned,
    presentation,
    timestamp: message.timestamp,
  }
}

function exactReplyReference(
  message: DiscordMessage,
  channelId: string,
  guildId: string,
  replyToMessageId: string | null,
): void {
  const reference = message.message_reference
  if (replyToMessageId === null) {
    if (reference !== undefined) {
      throw evidenceError("Discord created an unexpected embed-message reply reference")
    }
    return
  }
  if (
    !reference
    || reference.message_id !== replyToMessageId
    || (reference.channel_id !== undefined && reference.channel_id !== channelId)
    || (reference.guild_id !== undefined && reference.guild_id !== guildId)
    || (reference.type !== undefined
      && reference.type !== DISCORD_MESSAGE_REFERENCE_TYPES.default)
  ) {
    throw evidenceError("Discord embed-message reply reference does not match the plan")
  }
}

function exactCreatedMessage(
  message: DiscordMessage,
  botId: string,
  request: NormalizedEmbedMessageRequest,
  guildId: string,
  expectedMessageId: string,
  expectedParsedUserMentionIds: readonly string[],
  requireNonce: boolean,
): ExistingEmbedMessage {
  exactMessageBase(message, botId, request.channelId, guildId, expectedMessageId)
  const expectedType = request.replyToMessageId === null
    ? DISCORD_MESSAGE_TYPES.default
    : 19
  if (
    message.type !== expectedType
    || (hasOwnSilentEmbedDelivery(request) ? !Object.hasOwn(message,"flags") || message.flags !== DISCORD_MESSAGE_FLAGS.suppressNotifications || !Object.hasOwn(message,"tts") : exactFlags(message.flags) !== 0)
    || typeof message.pinned !== "boolean"
    || message.pinned
    || !(message.edited_timestamp === undefined || message.edited_timestamp === null)
  ) {
    throw evidenceError("Discord created embed-message state that does not match the plan")
  }
  const nonce = embedMessageNonce(request.channelId, request.operationKey, hasOwnSilentEmbedDelivery(request) ? "silent" : undefined)
  if (message.nonce !== nonce && (requireNonce || message.nonce !== undefined)) {
    throw evidenceError("Discord embed-message nonce does not match the operation key")
  }
  exactReplyReference(
    message,
    request.channelId,
    guildId,
    request.replyToMessageId,
  )
  const presentation = exactPresentation(message)
  if (!embedPresentationsEqual(presentation, request.presentation)) {
    throw evidenceError("Discord created embed presentation that differs from the plan")
  }
  const parsedUserMentionIds = exactParsedUserMentionIds(message)
  if (
    JSON.stringify(parsedUserMentionIds)
    !== JSON.stringify([...new Set(expectedParsedUserMentionIds)].sort())
  ) {
    throw evidenceError("Discord created parsed user mentions that differ from the plan")
  }
  assertParsedMentionsVisible(presentation, request.notifyUserIds)
  return {
    editedTimestamp: null,
    flags: hasOwnSilentEmbedDelivery(request) ? DISCORD_MESSAGE_FLAGS.suppressNotifications : 0,
    message,
    parsedUserMentionIds,
    pinned: false,
    presentation,
    timestamp: message.timestamp,
  }
}

function exactEditedMessage(
  message: DiscordMessage,
  botId: string,
  request: NormalizedEmbedMessageRequest,
  guildId: string,
  current: ExistingEmbedMessage,
): ExistingEmbedMessage {
  const messageId = request.messageId as string
  exactMessageBase(message, botId, request.channelId, guildId, messageId)
  if (
    message.type !== DISCORD_MESSAGE_TYPES.default
    || exactFlags(message.flags) !== current.flags
    || message.pinned !== current.pinned
    || message.timestamp !== current.timestamp
    || JSON.stringify(referenceSnapshot(message))
      !== JSON.stringify(referenceSnapshot(current.message))
    || !(message.edited_timestamp === null || validTimestamp(message.edited_timestamp))
  ) {
    throw evidenceError("Discord edited embed-message state differs from the reviewed identity")
  }
  const presentation = exactPresentation(message)
  if (!embedPresentationsEqual(presentation, request.presentation)) {
    throw evidenceError("Discord edited embed presentation differs from the plan")
  }
  const parsedUserMentionIds = exactParsedUserMentionIds(message)
  if (JSON.stringify(parsedUserMentionIds) !== JSON.stringify(request.notifyUserIds)) {
    throw evidenceError("Discord edited parsed user mentions that differ from the plan")
  }
  assertParsedMentionsVisible(presentation, parsedUserMentionIds)
  return {
    editedTimestamp: message.edited_timestamp,
    flags: current.flags,
    message,
    parsedUserMentionIds,
    pinned: current.pinned,
    presentation,
    timestamp: current.timestamp,
  }
}

function exactReadbackMatch(
  response: ExistingEmbedMessage,
  readback: ExistingEmbedMessage,
): void {
  if (
    response.flags !== readback.flags
    || response.pinned !== readback.pinned
    || response.timestamp !== readback.timestamp
    || response.editedTimestamp !== readback.editedTimestamp
    || JSON.stringify(response.parsedUserMentionIds)
      !== JSON.stringify(readback.parsedUserMentionIds)
    || !embedPresentationsEqual(response.presentation, readback.presentation)
  ) {
    throw evidenceError("Discord embed-message readback differs from the mutation response")
  }
}
function privacyProjection(): EmbedMessagePrivacyProjection {
  return {
    durableRecords: "content-free",
    omittedFields: PRIVACY_OMITTED_FIELDS,
    planPersistence: "none",
    rawPayloads: "omitted",
  }
}

function permissionEvidence(
  permission: BotChannelPermissionResult & { confidence: "complete" },
  channel: DiscordChannel,
): EmbedMessagePermissionEvidence {
  return {
    administrator: permission.administrator,
    appliedRoleIds: permission.appliedRoleIds,
    canReadMessages: true,
    confidence: "complete",
    effectivePermissionNames: permission.effectivePermissionNames,
    effectivePermissions: permission.effectivePermissions,
    permissionSourceChannelId: permission.permissionSourceChannelId,
    privateThreadAccess: permission.privateThreadAccess,
    requiredPermissionNames: requiredPermissions(channel),
  }
}

function safeErrorCode(error: unknown): string {
  if (error instanceof DiscordApiError) {
    return `DiscordApiError.${error.status}.${error.code ?? "unknown"}`
  }
  const name = error instanceof Error ? error.name : "UnknownError"
  const normalized = name.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 128)
  return normalized || "UnknownError"
}

function receiptView(receipt: OperationReceipt) {
  return {
    activityId: receipt.activityId,
    error: receipt.error,
    guildId: receipt.guildId,
    messageId: receipt.resourceId,
    operationKeyHash: receipt.operationKeyHash,
    status: receipt.status,
    timestamp: receipt.timestamp,
    verification: receipt.verification,
  }
}

function activityEntry(options: {
  activityId: string
  error?: string | null
  messageId?: string | null
  plan: EmbedMessagePlan
  request: NormalizedEmbedMessageRequest
  status: EmbedMessageActivityStatus
  timestamp: string
  verification?: "match" | null
}): EmbedMessageActivity {
  return {
    channelId: options.request.channelId,
    error: options.error ?? null,
    guildId: options.plan.channel.guildId,
    id: options.activityId,
    kind: options.request.action === "create"
      ? "embed-message-create"
      : "embed-message-edit",
    messageId: options.messageId ?? null,
    operationKeyHash: options.request.operationKeyHash,
    planDigest: options.plan.digest,
    replyToMessageId: options.request.replyToMessageId,
    schemaVersion: SCHEMA_VERSION,
    status: options.status,
    timestamp: options.timestamp,
    verification: options.verification ?? null,
  }
}

function operationReceipt(options: {
  activityId: string
  error?: string | null
  messageId?: string | null
  plan: EmbedMessagePlan
  requestDigest: string
  request: NormalizedEmbedMessageRequest
  status: OperationReceipt["status"]
  timestamp: string
  verification?: "match" | null
}): OperationReceipt {
  return {
    activityId: options.activityId,
    error: options.error ?? null,
    guildId: options.plan.channel.guildId,
    kind: "embed-message",
    operationKeyHash: options.request.operationKeyHash,
    planDigest: options.plan.digest,
    requestDigest: options.requestDigest,
    resourceId: options.messageId ?? null,
    schemaVersion: 2,
    status: options.status,
    timestamp: options.timestamp,
    verification: options.verification ?? null,
  }
}

function createInput(
  request: NormalizedEmbedMessageRequest,
  guildId: string,
): CreateEmbedMessageInput {
  return {
    allowedMentions: discordAllowedMentions(
      request.notifyUserIds,
      request.notifyReplyAuthor,
    ),
    ...(request.presentation.content === null
      ? {}
      : { content: request.presentation.content }),
    embeds: compileNormalizedEmbedLayout(request.presentation.embeds),
    nonce: embedMessageNonce(request.channelId, request.operationKey, hasOwnSilentEmbedDelivery(request) ? "silent" : undefined),
    ...(request.replyToMessageId === null
      ? {}
      : {
          reply: {
            guildId,
            messageId: request.replyToMessageId,
          },
        }),
  }
}

function editInput(
  request: NormalizedEmbedMessageRequest,
): EditEmbedMessageInput {
  return {
    allowedMentions: discordAllowedMentions(request.notifyUserIds, false),
    content: request.presentation.content ?? "",
    embeds: compileNormalizedEmbedLayout(request.presentation.embeds),
  }
}

function expectedCreateParsedUserMentionIds(
  request: NormalizedEmbedMessageRequest,
  reply: DiscordMessage | null,
): string[] {
  return [...new Set([
    ...request.notifyUserIds,
    ...(request.notifyReplyAuthor && reply ? [reply.author.id] : []),
  ])].sort()
}

interface SilentSavedFailure { kind:"execution"|"plan"|"conflict"; value?:unknown; expected?:string; actual?:string }
interface SilentEmbedContext {
  client:EmbedMessageServiceClient; policy:ScopePolicy; store:OperationStore
  planKey:Uint8Array; verificationKey:Uint8Array; identity:Readonly<{applicationId:string;botId:string}>
  identityWitness?:unknown; options:Readonly<RequestOptions>; admitted:WeakMap<object,SilentSavedFailure>
  coordinate?:WriteCoordinator["run"]; append?:ActivityStore["append"]; limit?:InteractionLimiter["reserve"]
}
const SILENT_RUNTIME_LIMITS = Object.freeze({keyBytes:32,prototypeDepth:16})
const SILENT_CLAIM = /^claim_[a-f0-9]{32}$/
const SILENT_BYTES_PROTOTYPE = Object.getPrototypeOf(Uint8Array.prototype) as object
const SILENT_BYTE_LENGTH = Object.getOwnPropertyDescriptor(SILENT_BYTES_PROTOTYPE,"byteLength")!.get!
const SILENT_BUFFER = Object.getOwnPropertyDescriptor(SILENT_BYTES_PROTOTYPE,"buffer")!.get!
const SILENT_SET = Uint8Array.prototype.set
function silentEvidence():EmbedMessageEvidenceError { return new EmbedMessageEvidenceError("Silent embed publication evidence is invalid or unavailable") }
function silentKey(value:Uint8Array):Uint8Array {
  try {
    if (silentTypes.isProxy(value) || !silentTypes.isUint8Array(value) || ![Uint8Array.prototype,Buffer.prototype].includes(Object.getPrototypeOf(value)) || SILENT_BYTE_LENGTH.call(value) !== SILENT_RUNTIME_LIMITS.keyBytes || silentTypes.isSharedArrayBuffer(SILENT_BUFFER.call(value))) throw silentEvidence()
    const result = new Uint8Array(SILENT_RUNTIME_LIMITS.keyBytes); SILENT_SET.call(result,value); return result
  } catch { throw silentEvidence() }
}
function silentOwn(value:object,key:string):unknown { const descriptor=Object.getOwnPropertyDescriptor(value,key);return descriptor && Object.hasOwn(descriptor,"value") ? descriptor.value as unknown : undefined }
function silentMetadata(error:unknown):{status:number|null;code:number|null;kind:string} {
  if (!error || typeof error !== "object" || silentTypes.isProxy(error)) return {status:null,code:null,kind:"Error"}
  const prototype=Object.getPrototypeOf(error),status=silentOwn(error,"status"),code=silentOwn(error,"code")
  if (prototype === DiscordApiError.prototype && typeof status === "number" && Number.isSafeInteger(status) && status>=100 && status<=599) return {status,code:typeof code === "number" && Number.isSafeInteger(code) && code>=0 ? code : null,kind:"DiscordApiError"}
  return {status:null,code:null,kind:prototype === PolicyError.prototype ? "PolicyError" : prototype === InteractionRateLimitError.prototype ? "InteractionRateLimitError" : prototype === EmbedMessageEvidenceError.prototype ? "EmbedMessageEvidenceError" : "Error"}
}
function silentErrorCode(error:unknown):string { const value=silentMetadata(error);return value.status === null ? value.kind : `DiscordApiError.${value.status}.${value.code ?? "unknown"}` }
function silentBoundary(error:unknown):Error {
  const value=silentMetadata(error)
  if (value.status !== null) return new DiscordApiError(Object.assign(Object.create(null) as {status:number;method:string;route:string;message:string;code?:number},{status:value.status,method:"POST",route:"/channels/{channel.id}/messages",message:"Discord silent embed request failed",...(value.code === null ? {} : {code:value.code})}))
  if (value.kind === "PolicyError") return new PolicyError("Silent embed publication policy is denied or unavailable")
  if (value.kind === "InteractionRateLimitError" && error && typeof error === "object") { const retry=silentOwn(error,"retryAfterMs");if(typeof retry === "number" && Number.isSafeInteger(retry) && retry>=0)return new InteractionRateLimitError(retry) }
  if (error && typeof error === "object" && !silentTypes.isProxy(error)) {
    const prototype=Object.getPrototypeOf(error),claim=silentOwn(error,"claimId")
    if (typeof claim === "string" && SILENT_CLAIM.test(claim)) {
      if (prototype === WriteCoordinationConflictError.prototype) return new WriteCoordinationConflictError(claim)
      if (prototype === WriteCoordinationQuarantinedError.prototype) return new WriteCoordinationQuarantinedError(claim)
    }
  }
  return silentEvidence()
}
function silentRestore(saved:SilentSavedFailure):Error {
  return Object.freeze(saved.kind === "execution" ? new EmbedMessageExecutionError("Silent embed publication did not complete with a verified outcome",captureSilentEmbedPublicationValue(saved.value)) : saved.kind === "plan" ? new EmbedMessagePlanChangedError(saved.expected!,saved.actual!) : new EmbedMessageOperationConflictError({status:"existing-or-unowned-operation"}))
}
function silentPort<T extends (...args:never[])=>unknown>(object:unknown,name:string,capture:boolean):T {
  if (!object || typeof object !== "object" || silentTypes.isProxy(object)) throw silentEvidence()
  let current:object|null=object,descriptor:PropertyDescriptor|undefined
  for(let depth=0;current && current!==Object.prototype && depth<SILENT_RUNTIME_LIMITS.prototypeDepth;depth++) {if(silentTypes.isProxy(current))throw silentEvidence();descriptor=Object.getOwnPropertyDescriptor(current,name);if(descriptor)break;current=Object.getPrototypeOf(current) as object|null}
  if (!descriptor || !Object.hasOwn(descriptor,"value") || typeof descriptor.value !== "function" || silentTypes.isProxy(descriptor.value)) throw silentEvidence()
  const method=descriptor.value as (...args:unknown[])=>unknown,apply=Reflect.apply
  return ((...args:unknown[])=>{
    if (!capture) return apply(method,object,args)
    return (async()=>{try {const value=await apply(method,object,args);return value === undefined ? undefined : captureSilentEmbedPublicationValue(value)} catch(error) {throw silentBoundary(error)}})()
  }) as unknown as T
}

export class EmbedMessageService {
  readonly #activityStore: ActivityStore
  readonly #client: EmbedMessageServiceClient
  readonly #clock: () => Date
  readonly #limiter: InteractionLimiter
  readonly #operationStore: OperationStore
  readonly #planKey: Uint8Array
  readonly #policy: ScopePolicy
  readonly #randomId: () => string
  readonly #verificationKey: Uint8Array
  readonly #silentIdentity: Readonly<{applicationId:string;botId:string}> | null
  readonly #silentPlanKey: Uint8Array | null
  readonly #silentVerificationKey: Uint8Array | null
  readonly #silentCoordinator: WriteCoordinator | undefined
  readonly #silentContext = new AsyncLocalStorage<SilentEmbedContext>()

  constructor(options: EmbedMessageServiceOptions) {
    if (silentTypes.isProxy(options)) throw silentEvidence()
    const selectedOption = (key:string):unknown => {
      const descriptor=Object.getOwnPropertyDescriptor(options,key)
      if (!descriptor) return undefined
      if (!Object.hasOwn(descriptor,"value") || !descriptor.enumerable) throw silentEvidence()
      return descriptor.value as unknown
    }
    const silentIdentity=selectedOption("silentIdentity"),silentCoordinator=selectedOption("writeCoordinator")
    if (silentIdentity !== undefined) {
      if (![Object.prototype,null].includes(Object.getPrototypeOf(options))) throw silentEvidence()
      for (const key of ["client","policy","operationStore","activityStore","limiter","planKey","verificationKey","clock","randomId"]) {
        selectedOption(key)
        if (!Object.hasOwn(options,key) && key in options) throw silentEvidence()
      }
    }
    this.#activityStore = options.activityStore
    this.#client = options.client
    this.#clock = options.clock || (() => new Date())
    this.#limiter = options.limiter
    this.#operationStore = options.operationStore
    this.#planKey = options.planKey || createReviewedPlanKey()
    this.#policy = options.policy
    this.#randomId = options.randomId || randomUUID
    this.#verificationKey = options.verificationKey || this.#planKey
    this.#silentCoordinator = silentCoordinator as WriteCoordinator | undefined
    try {
      const identity = captureSilentEmbedPublicationValue(silentIdentity) as Record<string,unknown> | undefined
      this.#silentIdentity = identity && Object.keys(identity).sort().join("\0") === "applicationId\0botId" ? Object.freeze({applicationId:canonicalSilentEmbedPublicationId(identity.applicationId),botId:canonicalSilentEmbedPublicationId(identity.botId)}) : null
    } catch { this.#silentIdentity = null }
    try { this.#silentPlanKey = silentKey(this.#planKey) } catch { this.#silentPlanKey = null }
    try { this.#silentVerificationKey = options.verificationKey ? silentKey(options.verificationKey) : null } catch { this.#silentVerificationKey = null }
  }

  #clientForRequest(): EmbedMessageServiceClient { return this.#silentContext.getStore()?.client ?? this.#client }
  #policyForRequest(): ScopePolicy { return this.#silentContext.getStore()?.policy ?? this.#policy }
  #storeForRequest(): OperationStore { return this.#silentContext.getStore()?.store ?? this.#operationStore }
  #planKeyForRequest(): Uint8Array { return this.#silentContext.getStore()?.planKey ?? this.#planKey }
  #verificationKeyForRequest(): Uint8Array { return this.#silentContext.getStore()?.verificationKey ?? this.#verificationKey }

  #withSilent<T>(applicationId:string,botId:string,options:RequestOptions,execute:boolean,operation:(captured:RequestOptions)=>Promise<T>):Promise<T> {
    if (!this.#silentIdentity || !this.#silentPlanKey || !this.#silentVerificationKey || canonicalSilentEmbedPublicationId(applicationId) !== this.#silentIdentity.applicationId || canonicalSilentEmbedPublicationId(botId) !== this.#silentIdentity.botId) throw silentEvidence()
    const captured = captureSilentEmbedPublicationRequestOptions(options)
    const client = Object.create(null) as Record<string,unknown>
    for (const name of ["getCurrentApplication","getCurrentUser","getChannel","getGuild","getGuildMember","getGuildRoles","getThreadMember"]) client[name]=silentPort(this.#client,name,true)
    client.getMessage=silentPort(this.#client,"getSilentEmbedMessage",true)
    if (execute) client.createSilentEmbedMessage=silentPort(this.#client,"createSilentEmbedMessage",true)
    const policy=Object.create(null) as Record<string,unknown>
    for (const name of ["assertChannelEmbedMessageAllowed","assertChannelReadable","assertNotificationUsers","notificationAuthorization"]) policy[name]=silentPort(this.#policy,name,false)
    const store=Object.create(null) as Record<string,unknown>
    for (const name of execute ? ["get","reserve","finish"] : ["get"]) store[name]=silentPort(this.#operationStore,name,true)
    const context:SilentEmbedContext={client:client as unknown as EmbedMessageServiceClient,policy:policy as unknown as ScopePolicy,store:store as unknown as OperationStore,planKey:this.#silentPlanKey,verificationKey:this.#silentVerificationKey,admitted:new WeakMap(),identity:this.#silentIdentity,options:captured,
      ...(execute ? {coordinate:silentPort(this.#silentCoordinator,"run",false),append:silentPort(this.#activityStore,"append",false),limit:silentPort(this.#limiter,"reserve",false)} : {})}
    return this.#silentContext.run(context,async()=>{try{return await operation(captured)}catch(error){if(error && typeof error === "object" && !silentTypes.isProxy(error)){const saved=context.admitted.get(error);if(saved)throw silentRestore(saved)}throw silentBoundary(error)}})
  }

  #admitSilent<T extends Error>(error:T):T {
    const context=this.#silentContext.getStore()
    if (!context) return error
    if (Object.getPrototypeOf(error) === EmbedMessageExecutionError.prototype) context.admitted.set(error,{kind:"execution",value:captureSilentEmbedPublicationValue((error as unknown as EmbedMessageExecutionError).result)})
    else if (Object.getPrototypeOf(error) === EmbedMessagePlanChangedError.prototype) {const value=error as unknown as EmbedMessagePlanChangedError;context.admitted.set(error,{kind:"plan",expected:value.expectedDigest,actual:value.actualDigest})}
    else context.admitted.set(error,{kind:"conflict"})
    return error
  }

  async #freshSilentIdentity():Promise<void> {
    const context=this.#silentContext.getStore()
    if (!context) return
    const app=await context.client.getCurrentApplication!(context.options),user=await context.client.getCurrentUser!(context.options)
    if (canonicalSilentEmbedPublicationId(app.id) !== context.identity.applicationId || !Object.hasOwn(app,"bot") || app.bot?.id !== context.identity.botId || app.bot.bot !== true || canonicalSilentEmbedPublicationId(user.id) !== context.identity.botId || user.bot !== true || user.system !== undefined && user.system !== false || projectApplicationPrivilegedIntents(app).messageContent !== "enabled") throw silentEvidence()
    context.identityWitness={applicationId:app.id,botId:user.id,flags:app.flags ?? null,flagsNew:app.flags_new ?? null}
  }

  async #state(
    botId: string,
    intent: EmbedMessageContentIntentStatus,
    request: NormalizedEmbedMessageRequest,
    options: RequestOptions,
    stateOptions: EmbedMessageStateOptions = {},
  ): Promise<EmbedMessageState> {
    assertPositiveSnowflake(botId, "Discord connector bot ID")
    if (this.#silentContext.getStore()) { await this.#freshSilentIdentity(); intent = "enabled" }
    if (intent !== "enabled") {
      throw evidenceError(
        "Discord embed-message planning requires confirmed Message Content intent",
      )
    }
    if (!stateOptions.allowOperationReceipt) {
      const receipt = await this.#storeForRequest().get(
        "embed-message",
        request.operationKeyHash,
      )
      if (receipt) {
        throw new EmbedMessageOperationConflictError(receiptView(receipt))
      }
    }
    const channel = exactChannel(
      await this.#clientForRequest().getChannel(request.channelId, options),
      request.channelId,
      "embed-message target",
    )
    const guildId = this.#policyForRequest().assertChannelEmbedMessageAllowed(channel)
    if (hasOwnSilentEmbedDelivery(request) && this.#policyForRequest().assertChannelReadable(channel) !== guildId) throw silentEvidence()
    let parent: DiscordChannel | null = null
    if (THREAD_CHANNEL_TYPES.has(channel.type)) {
      parent = exactParent(
        await this.#clientForRequest().getChannel(channel.parent_id as string, options),
        channel,
        guildId,
      )
      if (this.#policyForRequest().assertChannelReadable(parent) !== guildId) {
        throw evidenceError("Discord embed-message parent belongs to another guild")
      }
      if (channel.type === DISCORD_CHANNEL_TYPES.privateThread) {
        exactPrivateThreadMember(
          await this.#clientForRequest().getThreadMember(channel.id, botId, options),
          channel.id,
          botId,
        )
      }
    }

    const [rawGuild, rawMember, rawRoles, rawReply, rawCurrent] = await Promise.all([
      this.#clientForRequest().getGuild(guildId, options),
      this.#clientForRequest().getGuildMember(guildId, botId, options),
      this.#clientForRequest().getGuildRoles(guildId, options),
      request.replyToMessageId === null
        ? Promise.resolve(null)
        : this.#clientForRequest().getMessage(request.channelId, request.replyToMessageId, options),
      request.messageId === null || stateOptions.includeCurrent === false
        ? Promise.resolve(null)
        : this.#clientForRequest().getMessage(request.channelId, request.messageId, options),
    ])
    const guild = exactGuild(rawGuild, guildId)
    const botMember = exactBotMember(rawMember, botId)
    const roles = exactRoles(rawRoles, guildId)
    let rawPermission: BotChannelPermissionResult
    try {
      rawPermission = evaluateBotChannelPermissions({
        botId,
        channel,
        guildId,
        member: botMember,
        permissionChannel: parent ?? channel,
        roles,
      })
    } catch (error) {
      throw evidenceError("Discord returned invalid embed-message permission evidence", error)
    }
    const permission = exactPermissions(
      rawPermission,
      channel,
      stateOptions.permissionMode,
    )
    const reply = rawReply === null
      ? null
      : exactReply(
          rawReply,
          request.channelId,
          guildId,
          request.replyToMessageId as string,
        )
    const notificationAuthorization = discordReviewedNotificationAuthorization(
      request.notifyUserIds,
      this.#policyForRequest(),
      reply && request.notifyReplyAuthor ? reply.author.id : undefined,
    )
    if (hasOwnSilentEmbedDelivery(request)) this.#policyForRequest().assertNotificationUsers([...request.notifyUserIds,...(reply && request.notifyReplyAuthor ? [reply.author.id] : [])])
    const current = rawCurrent === null
      ? null
      : exactExistingMessage(
          rawCurrent,
          botId,
          request.channelId,
          guildId,
          request.messageId as string,
        )
    return {
      botMember,
      channel,
      current,
      guild,
      guildId,
      notificationAuthorization,
      parent,
      permission,
      reply,
      roles,
    }
  }

  async #buildPlan(
    applicationId: string,
    botId: string,
    intent: EmbedMessageContentIntentStatus,
    request: NormalizedEmbedMessageRequest,
    options: RequestOptions,
    stateOptions: EmbedMessageStateOptions = {},
  ): Promise<BuiltEmbedMessagePlan> {
    assertPositiveSnowflake(applicationId, "Discord connector application ID")
    const state = await this.#state(botId, intent, request, options,stateOptions)
    const writeRequired = request.action === "create"
      || state.current === null
      || !embedPresentationsEqual(state.current.presentation, request.presentation)
      || state.current.parsedUserMentionIds.length > 0
      || request.notifyUserIds.length > 0
    const status = writeRequired ? "planned" : "already-current"
    const privacy = privacyProjection()
    const permission = permissionEvidence(state.permission, state.channel)
    const warnings = [
      ...request.review.warnings,
      ...(hasOwnSilentEmbedDelivery(request) ? [`Silent requests SUPPRESS_NOTIFICATIONS (${DISCORD_MESSAGE_FLAGS.suppressNotifications}); push and desktop notifications are suppressed by the documented contract, badges may remain, and actual delivery is unverified`, "Silent does not authorize any user or reply-author notification"] : []),
      ...(state.permission.administrator
        ? ["Discord connector bot has ADMINISTRATOR; replace it with the exact channel permissions listed in this plan"]
        : []),
      ...(request.action === "edit"
        ? ["Editing preserves the target's exact default flags, identity, timestamp, pin state, and reply reference"]
        : ["Create uses a deterministic Discord nonce, but its reviewed operation key remains one-shot"]),
      ...(writeRequired
        ? [
            "Execution sends one non-retried Discord mutation and performs an exact fresh readback",
            "The operation key cannot be reused after reservation, including after an uncertain outcome",
          ]
        : ["The exact notification-free edit is a record-free no-op that does not reserve the operation key"]),
      "Durable records omit message content, embed layouts, notification IDs, URLs, raw payloads, and the raw operation key",
    ]
    const currentSnapshot = state.current === null
      ? null
      : {
          editedTimestamp: state.current.editedTimestamp,
          flags: state.current.flags,
          messageId: state.current.message.id,
          parsedUserMentionIds: state.current.parsedUserMentionIds,
          pinned: state.current.pinned,
          presentation: state.current.presentation,
          reference: referenceSnapshot(state.current.message),
          timestamp: state.current.timestamp,
          type: state.current.message.type,
        }
    const digest = reviewedPlanDigest(this.#planKeyForRequest(), {
      action: request.action,
      applicationId,
      botId,
      botMemberRoleIds: [...state.botMember.roles].sort(),
      channel: channelSnapshot(state.channel),
      current: currentSnapshot,
      domain: hasOwnSilentEmbedDelivery(request) ? "guildcontrol-silent-embed-message-plan.v1" : "guildcontrol-embed-message-plan.v1",
      ...(hasOwnSilentEmbedDelivery(request) ? {silentState:{state,identity:this.#silentContext.getStore()?.identityWitness}} : {}),
      guild: {
        id: state.guild.id,
        name: state.guild.name,
        ownerId: state.guild.owner_id,
      },
      messageContentIntent: "enabled",
      notificationAuthorization: state.notificationAuthorization,
      parent: state.parent === null ? null : channelSnapshot(state.parent),
      permission,
      privacy,
      reply: state.reply === null
        ? null
        : {
            authorId: state.reply.author.id,
            channelId: state.reply.channel_id,
            guildId: state.reply.guild_id ?? null,
            id: state.reply.id,
            timestamp: state.reply.timestamp,
            type: state.reply.type,
          },
      request: {
        ...(hasOwnSilentEmbedDelivery(request) ? {delivery:"silent"} : {}),
        action: request.action,
        channelId: request.channelId,
        messageId: request.messageId,
        notifyReplyAuthor: request.notifyReplyAuthor,
        notifyUserIds: request.notifyUserIds,
        operationKeyHash: request.operationKeyHash,
        presentation: request.presentation,
        replyToMessageId: request.replyToMessageId,
      },
      roles: roleSnapshot(state.roles),
      warnings,
      writeRequired,
    })
    const plan: EmbedMessagePlan = {
      ...(hasOwnSilentEmbedDelivery(request) ? {delivery:"silent" as const} : {}),
      action: request.action,
      applicationId,
      botId,
      channel: {
        guildId: state.guildId,
        id: state.channel.id,
        parentId: state.channel.parent_id ?? null,
        type: state.channel.type,
      },
      createdAt: this.#clock().toISOString(),
      current: state.current === null
        ? null
        : {
            flags: state.current.flags,
            messageId: state.current.message.id,
            parsedUserMentionIds: state.current.parsedUserMentionIds,
            pinned: state.current.pinned,
            presentation: state.current.presentation,
            preview: reviewNormalizedEmbedPresentation(
              state.current.presentation,
              [],
            ).preview,
            timestamp: state.current.timestamp,
          },
      digest,
      guild: { id: state.guild.id, name: state.guild.name },
      messageContentIntent: "enabled",
      notificationAuthorization: state.notificationAuthorization,
      notificationUserIds: request.notifyUserIds,
      notifyReplyAuthor: request.notifyReplyAuthor,
      operationKeyHash: request.operationKeyHash,
      permission,
      privacy,
      reply: state.reply === null
        ? null
        : {
            authorId: state.reply.author.id,
            messageId: state.reply.id,
            type: state.reply.type,
          },
      schemaVersion: SCHEMA_VERSION,
      status,
      target: {
        aggregateCharacters: request.review.aggregateCharacters,
        contentCharacters: request.review.contentCharacters,
        counts: request.review.counts,
        messageId: request.messageId,
        presentation: request.presentation,
        preview: request.review.preview,
        requestBytes: request.review.requestBytes,
        suppressedUserMentionIds: request.review.suppressedUserMentionIds,
      },
      warnings,
      writeRequired,
    }
    return { plan, state }
  }

  plan(
    applicationId: string,
    botId: string,
    intent: EmbedMessageContentIntentStatus,
    request: EmbedMessageRequest,
    options: RequestOptions = {},
  ): Promise<EmbedMessagePlan> {
    if (!hasSilentEmbedDeliverySelection(request) && this.#silentContext.getStore()) return this.#silentContext.exit(()=>this.plan(applicationId,botId,intent,request,options))
    if (hasSilentEmbedDeliverySelection(request) && !this.#silentContext.getStore()) {
      request = captureSilentEmbedPublicationValue(request)
      const normalized = normalizeEmbedMessageRequest(request)
      return this.#withSilent(applicationId,botId,options,false,captured=>this.#buildPlan(applicationId,botId,"enabled",normalized,captured).then(({plan})=>plan))
    }
    return this.#buildPlan(
      applicationId,
      botId,
      intent,
      normalizeEmbedMessageRequest(request),
      options,
    ).then(({ plan }) => plan)
  }

  async verify(
    applicationId: string,
    botId: string,
    intent: EmbedMessageContentIntentStatus,
    request: EmbedMessageRequest,
    options: RequestOptions = {},
  ): Promise<EmbedMessageVerificationResult> {
    if (!hasSilentEmbedDeliverySelection(request) && this.#silentContext.getStore()) return this.#silentContext.exit(()=>this.verify(applicationId,botId,intent,request,options))
    if (hasSilentEmbedDeliverySelection(request) && !this.#silentContext.getStore()) {
      request = captureSilentEmbedPublicationValue(request)
      normalizeEmbedMessageRequest(request)
      return this.#withSilent(applicationId,botId,options,false,captured=>this.verify(applicationId,botId,"enabled",request,captured))
    }
    const normalized = normalizeEmbedMessageRequest(request)
    if (intent !== "enabled") {
      throw evidenceError(
        "Discord embed-message verification requires confirmed Message Content intent",
      )
    }
    const requestDigest = embedMessageRequestDigest(
      this.#verificationKeyForRequest(),
      applicationId,
      botId,
      normalized,
    )
    const base = {
      action: normalized.action,
      channelId: normalized.channelId,
      operationKeyHash: normalized.operationKeyHash,
      schemaVersion: SCHEMA_VERSION,
    }
    const receipt = await this.#storeForRequest().get(
      "embed-message",
      normalized.operationKeyHash,
    )
    if (!receipt) {
      return {
        ...base,
        activityId: null,
        guildId: null,
        messageId: null,
        planDigest: null,
        readbackMatched: false,
        reason: "operation-not-found",
        receiptStatus: null,
        requestMatched: false,
        status: "not-found",
        timestamp: null,
        url: null,
      }
    }
    if (receipt.kind !== "embed-message") {
      throw evidenceError("Discord returned a mismatched embed-message operation receipt")
    }
    if (!matchingDigest(receipt.requestDigest, requestDigest)) {
      return {
        ...base,
        activityId: null,
        guildId: null,
        messageId: null,
        planDigest: null,
        readbackMatched: false,
        reason: "request-mismatch",
        receiptStatus: receipt.status,
        requestMatched: false,
        status: "blocked",
        timestamp: null,
        url: null,
      }
    }
    if (receipt.status !== "completed") {
      const reason: EmbedMessageVerificationReason = receipt.status === "pending"
        ? "operation-pending"
        : receipt.status === "failed"
          ? "operation-failed"
          : "operation-uncertain"
      return {
        ...base,
        activityId: receipt.activityId,
        guildId: receipt.guildId,
        messageId: receipt.resourceId,
        planDigest: receipt.planDigest,
        readbackMatched: false,
        reason,
        receiptStatus: receipt.status,
        requestMatched: true,
        status: "blocked",
        timestamp: receipt.timestamp,
        url: null,
      }
    }
    const messageId = receipt.resourceId
    if (
      !positiveSnowflake(messageId)
      || normalized.action === "edit" && normalized.messageId !== messageId
    ) {
      return {
        ...base,
        activityId: receipt.activityId,
        guildId: receipt.guildId,
        messageId,
        planDigest: receipt.planDigest,
        readbackMatched: false,
        reason: "receipt-target-mismatch",
        receiptStatus: receipt.status,
        requestMatched: true,
        status: "blocked",
        timestamp: receipt.timestamp,
        url: null,
      }
    }

    const state = await this.#state(
      botId,
      intent,
      normalized,
      options,
      {
        allowOperationReceipt: true,
        includeCurrent: false,
        permissionMode: "read",
      },
    )
    if (receipt.guildId !== state.guildId) {
      return {
        ...base,
        activityId: receipt.activityId,
        guildId: receipt.guildId,
        messageId,
        planDigest: receipt.planDigest,
        readbackMatched: false,
        reason: "receipt-target-mismatch",
        receiptStatus: receipt.status,
        requestMatched: true,
        status: "blocked",
        timestamp: receipt.timestamp,
        url: null,
      }
    }

    try {
      const rawMessage = await this.#clientForRequest().getMessage(
        normalized.channelId,
        messageId,
        options,
      )
      if (normalized.action === "create") {
        exactCreatedMessage(
          rawMessage,
          botId,
          normalized,
          state.guildId,
          messageId,
          expectedCreateParsedUserMentionIds(normalized, state.reply),
          false,
        )
      } else {
        const current = exactExistingMessage(
          rawMessage,
          botId,
          normalized.channelId,
          state.guildId,
          messageId,
        )
        if (
          !embedPresentationsEqual(current.presentation, normalized.presentation)
          || JSON.stringify(current.parsedUserMentionIds)
            !== JSON.stringify(normalized.notifyUserIds)
        ) {
          throw evidenceError(
            "Discord embed-message verification found changed layout or mention state",
          )
        }
      }
    } catch (error) {
      if (
        error instanceof EmbedMessageEvidenceError
        || error instanceof DiscordApiError && error.status === 404
      ) {
        return {
          ...base,
          activityId: receipt.activityId,
          guildId: state.guildId,
          messageId,
          planDigest: receipt.planDigest,
          readbackMatched: false,
          reason: error instanceof DiscordApiError
            ? "message-missing"
            : "message-state-mismatch",
          receiptStatus: receipt.status,
          requestMatched: true,
          status: "drifted",
          timestamp: receipt.timestamp,
          url: null,
        }
      }
      throw error
    }

    return {
      ...base,
      activityId: receipt.activityId,
      guildId: state.guildId,
      messageId,
      planDigest: receipt.planDigest,
      readbackMatched: true,
      reason: null,
      receiptStatus: receipt.status,
      requestMatched: true,
      status: "verified",
      timestamp: receipt.timestamp,
      url: discordMessageUrl(state.guildId, normalized.channelId, messageId),
    }
  }

  async #executeSilent(applicationId:string,botId:string,request:NormalizedEmbedMessageRequest,expectedDigest:string,options:RequestOptions):Promise<EmbedMessageResult> {
    const context=this.#silentContext.getStore()!
    const conflict=()=>this.#admitSilent(new EmbedMessageOperationConflictError({status:"existing-or-unowned-operation"}))
    if (await context.store.get("embed-message",request.operationKeyHash) !== undefined) throw conflict()
    const built=await this.#buildPlan(applicationId,botId,"enabled",request,options)
    if (built.plan.digest !== expectedDigest) throw this.#admitSilent(new EmbedMessagePlanChangedError(expectedDigest,built.plan.digest))
    const plan=captureSilentEmbedPublicationValue(built.plan)
    const requestDigest=embedMessageRequestDigest(context.verificationKey,applicationId,botId,request)
    return context.coordinate!({kind:"embed-message",operationKeyHash:request.operationKeyHash,planDigest:plan.digest,targets:[writeResourceTarget("channel",request.channelId)]},async()=>{
      if (await context.store.get("embed-message",request.operationKeyHash) !== undefined) throw conflict()
      context.limit!(request.channelId)
      const activityId=this.#randomId()
      if (typeof activityId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(activityId)) throw silentEvidence()
      const pending=captureSilentEmbedPublicationValue(operationReceipt({activityId,plan,request,requestDigest,status:"pending",timestamp:this.#clock().toISOString()}))
      const reserved=await context.store.reserve(pending)
      if (!reserved || reserved.created !== true || !isDeepStrictEqual(captureSilentEmbedPublicationValue(reserved.receipt),pending)) throw conflict()
      const base={action:request.action,activityId,channelId:request.channelId,guildId:plan.channel.guildId,operationKeyHash:request.operationKeyHash,planDigest:plan.digest,schemaVersion:SCHEMA_VERSION}
      let dispatched=false,returned=false,ownershipLost=false,messageId:string|null=null,responseMatched:true|null=null,readbackMatched:true|null=null
      const assertOwned=async()=>{
        try {const receipt=await context.store.get("embed-message",request.operationKeyHash);if(!isDeepStrictEqual(captureSilentEmbedPublicationValue(receipt),pending)){ownershipLost=true;throw conflict()}return receipt}
        catch(error){ownershipLost=true;throw error}
      }
      try {
        await context.append!(activityEntry({activityId,plan,request,status:"pending",timestamp:pending.timestamp}))
        const fresh=await this.#buildPlan(applicationId,botId,"enabled",request,options,{allowOperationReceipt:true})
        if (fresh.plan.digest !== expectedDigest) throw this.#admitSilent(new EmbedMessagePlanChangedError(expectedDigest,fresh.plan.digest))
        const proof=reviewedPlanDigest(context.planKey,{domain:"guildcontrol-silent-embed-message-stage.v1",request,plan:plan.digest,pending,state:fresh.state})
        const last = await assertOwned()
        if (!matchingDigest(proof,reviewedPlanDigest(context.planKey,{domain:"guildcontrol-silent-embed-message-stage.v1",request,plan:plan.digest,pending:last,state:fresh.state}))) throw silentEvidence()
        if (context.policy.assertChannelEmbedMessageAllowed(fresh.state.channel) !== plan.channel.guildId || context.policy.assertChannelReadable(fresh.state.channel) !== plan.channel.guildId) throw silentEvidence()
        if (fresh.state.parent) context.policy.assertChannelReadable(fresh.state.parent)
        context.policy.assertNotificationUsers([...request.notifyUserIds,...(fresh.state.reply && request.notifyReplyAuthor ? [fresh.state.reply.author.id] : [])])
        captureSilentEmbedPublicationRequestOptions(options)
        dispatched=true
        const raw=await context.client.createSilentEmbedMessage!(request.channelId,createInput(request,plan.channel.guildId),options)
        returned=true
        if (Object.hasOwn(raw,"id")) {try{messageId=canonicalSilentEmbedPublicationId(raw.id)}catch{}}
        const expectedMentions=expectedCreateParsedUserMentionIds(request,fresh.state.reply)
        const response=exactCreatedMessage(raw,botId,request,plan.channel.guildId,canonicalSilentEmbedPublicationId(raw.id),expectedMentions,true)
        responseMatched=true
        const readback=exactCreatedMessage(await context.client.getMessage(request.channelId,messageId!,options),botId,request,plan.channel.guildId,messageId!,expectedMentions,false)
        exactReadbackMatch(response,readback)
        readbackMatched=true
        captureSilentEmbedPublicationRequestOptions(options)
        await assertOwned()
        captureSilentEmbedPublicationRequestOptions(options)
      } catch(error) {
        if (!ownershipLost) {try{await assertOwned()}catch{ownershipLost=true}}
        const metadata=silentMetadata(error),definite=dispatched && !returned && metadata.status!==null && metadata.status>=400 && metadata.status<500 && metadata.status!==408 && metadata.status!==429
        const status=ownershipLost ? "uncertain" : !dispatched || definite ? "failed" : "uncertain"
        if(status === "failed")messageId=null
        let operationRecordError:string|null=ownershipLost?"EmbedMessageOperationConflictError":null,activityRecordError:string|null=null
        if(!ownershipLost){
          try {await context.store.finish(operationReceipt({activityId,plan,request,requestDigest,status,error:silentErrorCode(error),messageId,timestamp:this.#clock().toISOString()}))}catch(failure){operationRecordError=silentErrorCode(failure)}
          try {await context.append!(activityEntry({activityId,plan,request,status,error:silentErrorCode(error),messageId,timestamp:this.#clock().toISOString()}))}catch(failure){activityRecordError=silentErrorCode(failure)}
        }
        throw this.#admitSilent(new EmbedMessageExecutionError("Silent embed publication did not complete with a verified outcome",captureSilentEmbedPublicationValue({...base,status,messageId,responseMatched,readbackMatched,operationRecordError,activityRecordError,error:silentErrorCode(error)})))
      }
      const result:EmbedMessageResult={...base,messageId:messageId!,status:"completed",responseMatched:true,readbackMatched:true,url:discordMessageUrl(plan.channel.guildId,request.channelId,messageId!)}
      try{await context.store.finish(operationReceipt({activityId,plan,request,requestDigest,status:"completed",messageId,timestamp:this.#clock().toISOString(),verification:"match"}))}catch(error){throw this.#admitSilent(new EmbedMessageExecutionError("Silent embed publication receipt failed",captureSilentEmbedPublicationValue({...result,status:"completed-operation-record-failed",operationRecordError:silentErrorCode(error)})))}
      try{await context.append!(activityEntry({activityId,plan,request,status:"completed",messageId,timestamp:this.#clock().toISOString(),verification:"match"}))}catch(error){throw this.#admitSilent(new EmbedMessageExecutionError("Silent embed publication activity failed",captureSilentEmbedPublicationValue({...result,status:"completed-audit-failed",activityRecordError:silentErrorCode(error)})))}
      return result
    })
  }

  async execute(
    applicationId: string,
    botId: string,
    intent: EmbedMessageContentIntentStatus,
    request: EmbedMessageRequest,
    expectedDigest: string,
    options: RequestOptions = {},
  ): Promise<EmbedMessageResult> {
    if (!hasSilentEmbedDeliverySelection(request) && this.#silentContext.getStore()) return this.#silentContext.exit(()=>this.execute(applicationId,botId,intent,request,expectedDigest,options))
    if (hasSilentEmbedDeliverySelection(request)) {
      request = captureSilentEmbedPublicationValue(request)
      const normalized = normalizeEmbedMessageRequest(request)
      if (typeof expectedDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) throw silentEvidence()
      return this.#withSilent(applicationId,botId,options,true,captured=>this.#executeSilent(applicationId,botId,normalized,expectedDigest,captured))
    }
    const normalized = normalizeEmbedMessageRequest(request)
    const requestDigest = embedMessageRequestDigest(
      this.#verificationKeyForRequest(),
      applicationId,
      botId,
      normalized,
    )
    if (!REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) {
      throw new RangeError("Discord embed-message plan digest is invalid")
    }
    let built: BuiltEmbedMessagePlan
    try {
      built = await this.#buildPlan(
        applicationId,
        botId,
        intent,
        normalized,
        options,
      )
    } catch (error) {
      if (
        error instanceof EmbedMessageEvidenceError
        || error instanceof DiscordApiError && error.status === 404
      ) {
        throw new EmbedMessagePlanChangedError(expectedDigest, STATE_UNAVAILABLE)
      }
      throw error
    }
    const { plan, state } = built
    if (plan.digest !== expectedDigest) {
      throw new EmbedMessagePlanChangedError(expectedDigest, plan.digest)
    }
    const baseResult = {
      action: normalized.action,
      channelId: normalized.channelId,
      guildId: state.guildId,
      operationKeyHash: normalized.operationKeyHash,
      planDigest: plan.digest,
      schemaVersion: SCHEMA_VERSION,
    }
    if (!plan.writeRequired) {
      return {
        ...baseResult,
        activityId: null,
        messageId: normalized.messageId as string,
        readbackMatched: true,
        responseMatched: true,
        status: "already-current",
        url: discordMessageUrl(
          state.guildId,
          normalized.channelId,
          normalized.messageId as string,
        ),
      }
    }

    this.#limiter.reserve(normalized.channelId)
    const activityId = this.#randomId()
    const reservation = await this.#storeForRequest().reserve(operationReceipt({
      activityId,
      plan,
      requestDigest,
      request: normalized,
      status: "pending",
      timestamp: this.#clock().toISOString(),
    }))
    if (!reservation.created) {
      throw new EmbedMessageOperationConflictError(receiptView(reservation.receipt))
    }
    try {
      await this.#activityStore.append(activityEntry({
        activityId,
        plan,
        request: normalized,
        status: "pending",
        timestamp: this.#clock().toISOString(),
      }))
    } catch (error) {
      let operationRecordError: string | null = null
      try {
        await this.#storeForRequest().finish(operationReceipt({
          activityId,
          error: safeErrorCode(error),
          plan,
          requestDigest,
          request: normalized,
          status: "failed",
          timestamp: this.#clock().toISOString(),
        }))
      } catch (receiptError) {
        operationRecordError = safeErrorCode(receiptError)
      }
      throw new EmbedMessageExecutionError(
        "Discord embed message was blocked because pending activity could not be recorded",
        {
          ...baseResult,
          activityId,
          error: safeErrorCode(error),
          messageId: null,
          operationRecordError,
          status: "blocked-audit-failed",
        },
        { cause: error },
      )
    }

    let mutationResolved = false
    let messageId: string | null = normalized.action === "edit"
      ? normalized.messageId
      : null
    let responseMatched: true | null = null
    let readbackMatched: true | null = null
    const expectedParsedUserMentionIds = normalized.action === "create"
      ? expectedCreateParsedUserMentionIds(normalized, state.reply)
      : normalized.notifyUserIds
    try {
      let response: ExistingEmbedMessage
      if (normalized.action === "create") {
        const created = await this.#clientForRequest().createEmbedMessage(
          normalized.channelId,
          createInput(normalized, state.guildId),
          options,
        )
        mutationResolved = true
        if (positiveSnowflake(created?.id)) messageId = created.id
        response = exactCreatedMessage(
          created,
          botId,
          normalized,
          state.guildId,
          created.id,
          expectedParsedUserMentionIds,
          true,
        )
      } else {
        if (!state.current || !normalized.messageId) {
          throw evidenceError("Discord embed-message edit state is unavailable")
        }
        const edited = await this.#clientForRequest().editEmbedMessage(
          normalized.channelId,
          normalized.messageId,
          editInput(normalized),
          options,
        )
        mutationResolved = true
        response = exactEditedMessage(
          edited,
          botId,
          normalized,
          state.guildId,
          state.current,
        )
      }
      responseMatched = true
      if (!messageId) {
        throw evidenceError("Discord embed-message response omitted its exact message ID")
      }
      const rawReadback = await this.#clientForRequest().getMessage(
        normalized.channelId,
        messageId,
        options,
      )
      const readback = normalized.action === "create"
        ? exactCreatedMessage(
            rawReadback,
            botId,
            normalized,
            state.guildId,
            messageId,
            expectedParsedUserMentionIds,
            false,
          )
        : exactEditedMessage(
            rawReadback,
            botId,
            normalized,
            state.guildId,
            state.current as ExistingEmbedMessage,
          )
      exactReadbackMatch(response, readback)
      readbackMatched = true
    } catch (error) {
      const deterministicClientFailure = !mutationResolved
        && error instanceof DiscordApiError
        && error.status >= 400
        && error.status < 500
        && error.status !== 408
        && error.status !== 429
      const status = deterministicClientFailure ? "failed" : "uncertain"
      if (status === "failed") messageId = null
      const errorCode = safeErrorCode(error)
      let operationRecordError: string | null = null
      try {
        await this.#storeForRequest().finish(operationReceipt({
          activityId,
          error: errorCode,
          messageId,
          plan,
          requestDigest,
          request: normalized,
          status,
          timestamp: this.#clock().toISOString(),
        }))
      } catch (receiptError) {
        operationRecordError = safeErrorCode(receiptError)
      }
      let activityRecordError: string | null = null
      try {
        await this.#activityStore.append(activityEntry({
          activityId,
          error: errorCode,
          messageId,
          plan,
          request: normalized,
          status,
          timestamp: this.#clock().toISOString(),
        }))
      } catch (activityError) {
        activityRecordError = safeErrorCode(activityError)
      }
      throw new EmbedMessageExecutionError(
        "Discord embed message did not complete with exact response and readback state",
        {
          ...baseResult,
          activityId,
          activityRecordError,
          error: errorCode,
          messageId,
          operationRecordError,
          readbackMatched,
          responseMatched,
          retryAfterMs: error instanceof DiscordApiError
            ? error.retryAfterMs ?? null
            : null,
          status,
        },
        { cause: error },
      )
    }

    if (!messageId) {
      throw new EmbedMessageExecutionError(
        "Discord embed message completed without an exact message ID",
        {
          ...baseResult,
          activityId,
          messageId: null,
          readbackMatched,
          responseMatched,
          status: "uncertain",
        },
      )
    }
    const result: EmbedMessageResult = {
      ...baseResult,
      activityId,
      messageId,
      readbackMatched: true,
      responseMatched: true,
      status: "completed",
      url: discordMessageUrl(state.guildId, normalized.channelId, messageId),
    }
    try {
      await this.#storeForRequest().finish(operationReceipt({
        activityId,
        messageId,
        plan,
        requestDigest,
        request: normalized,
        status: "completed",
        timestamp: this.#clock().toISOString(),
        verification: "match",
      }))
    } catch (error) {
      let activityRecordError: string | null = null
      try {
        await this.#activityStore.append(activityEntry({
          activityId,
          error: safeErrorCode(error),
          messageId,
          plan,
          request: normalized,
          status: "uncertain",
          timestamp: this.#clock().toISOString(),
        }))
      } catch (activityError) {
        activityRecordError = safeErrorCode(activityError)
      }
      throw new EmbedMessageExecutionError(
        "Discord embed message completed but the operation receipt failed",
        {
          ...result,
          activityRecordError,
          operationRecordError: safeErrorCode(error),
          status: "completed-operation-record-failed",
        },
        { cause: error },
      )
    }
    try {
      await this.#activityStore.append(activityEntry({
        activityId,
        messageId,
        plan,
        request: normalized,
        status: "completed",
        timestamp: this.#clock().toISOString(),
        verification: "match",
      }))
    } catch (error) {
      throw new EmbedMessageExecutionError(
        "Discord embed message completed but the final activity record failed",
        {
          ...result,
          activityRecordError: safeErrorCode(error),
          status: "completed-audit-failed",
        },
        { cause: error },
      )
    }
    return result
  }
}
