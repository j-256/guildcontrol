import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto"

import { types as utilTypes } from "node:util"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"
import { projectApplicationPrivilegedIntents } from "./application-posture.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { captureComponentMediaValue, canonicalComponentMediaId, hasComponentMediaSelection, componentMediaResponseView, componentMediaResponseWitness, componentMediaResponseMatches, componentMediaDisplayProjection, snapshotComponentMediaResponse, compileComponentMediaLayout, COMPONENT_MEDIA_BUTTON_VERSION, type ComponentMediaResponseSnapshot, type ComponentMediaDisplay, type ComponentMediaReview } from "./component-media-layout.js"
import { eligibleComponentMediaFlags, ordinaryComponentMediaProvenance } from "./component-media-validation.js"
import { assertComponentMediaNativeInput } from "./discord-client.js"
import { signComponentMediaButtons, componentMediaSourceProofDigest, createComponentMediaButtonVerifier, verifyComponentMediaSource } from "./component-media-proof.js"
import { normalizeComponentMediaMessageRequest, COMPONENT_MEDIA_FORMAT, type ComponentMediaMessageRequest, type NormalizedComponentMediaMessageRequest } from "./component-media-request.js"
import { copyMediaKey, expectedMediaInventory, mediaAttachmentMetadata, mediaBoundary, mediaDisplayEvidence, mediaErrorCode, mediaMethod, mediaReadPort, mediaRequestIdentity, mediaStatus, mediaUnavailable, prepareMediaAttachments, validateMediaPermissionInputs, type MediaAttachmentReview } from "./component-media-message-service.js"
import { writeResourceTarget, type WriteCoordinator } from "./write-coordination.js"
import type { RequestButtonScope } from "./request-button.js"
import type {
  ActivityStore,
  ComponentMessageActivity,
  ComponentMessageActivityStatus,
} from "./activity-log.js"
import {
  compileComponentLayout,
  componentLayoutHasRequestButtons,
  componentLayoutText,
  componentLayoutsEqual,
  parseDiscordManagedComponentLayout,
  reviewComponentLayout,
  type ComponentLayoutCounts,
  type ComponentLayoutInput,
  type ComponentLayoutRequestButtonBinding,
  type ComponentLayoutRequestButtonVerification,
  type ComponentLayoutReview,
  type NormalizedComponentLayout,
  type ParsedManagedComponentLayout,
} from "./component-layout.js"
import {
  DISCORD_CHANNEL_TYPES,
  DISCORD_LIMITS,
  DISCORD_MESSAGE_FLAGS,
  DISCORD_MESSAGE_REFERENCE_TYPES,
  DISCORD_MESSAGE_TYPES,
  DISCORD_SNOWFLAKE_MAX,
  DISCORD_SNOWFLAKE_PATTERN,
  SCHEMA_VERSION,
} from "./constants.js"
import type {
  CreateComponentMessageInput,
  DiscordClient,
  EditComponentMessageInput,
} from "./discord-client.js"
import {
  ComponentMessageEvidenceError,
  ComponentMessageExecutionError,
  ComponentMessageOperationConflictError,
  ComponentMessagePlanChangedError,
  DiscordApiError,
} from "./errors.js"
import { InteractionLimiter } from "./interaction-limiter.js"
import {
  discordAllowedMentions,
  discordMentionedUserIds,
  discordReviewedNotificationAuthorization,
  type DiscordNotificationAuthorization,
} from "./message-safety.js"
import { discordMessageUrl, stableString } from "./normalize.js"
import {
  captureComponentMediaMessageReceipt,
  type ComponentMediaMessageOperationReceipt,
  type OperationReceipt,
  type OperationStore,
  operationKeyHash,
} from "./operation-store.js"
import type { NativeInteractionRequestButtonReadiness } from "./native-interaction-broker.js"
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
import { requestButtonRouteHash } from "./request-button.js"
import type {
  DiscordChannel,
  DiscordGuild,
  DiscordGuildMember,
  DiscordMessage,
  DiscordRole,
  DiscordThreadMember,
  RequestOptions,
} from "./types.js"

export const COMPONENT_MESSAGE_ACTIONS = [
  "create",
  "edit",
] as const

export type ComponentMessageAction = typeof COMPONENT_MESSAGE_ACTIONS[number]
export type ComponentMessageContentIntentStatus = "disabled" | "enabled" | "unknown"

function mediaEffectProof(key: Uint8Array, sourceProofDigest: string, envelope: object): string {
  return "hmac-sha256:" + createHmac("sha256", key).update("guildcontrol-component-media-effect.v1\0").update(stableString({ sourceProofDigest, envelope })).digest("hex")
}

const MEDIA_DATE_ISO = Date.prototype.toISOString
const STATE_UNAVAILABLE = "component-message-state-unavailable"
const ISO_8601_TIMESTAMP_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})$/
const TEXT_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const COMPONENT_CHANNEL_TYPES: ReadonlySet<number> = new Set([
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
  "componentLayouts",
  "componentText",
  "embeds",
  "generatedComponentIds",
  "mentionProfiles",
  "nonce",
  "notificationUserIds",
  "parsedUserMentionIds",
  "rawOperationKey",
  "rawPayloads",
  "requestButtonCustomIds",
  "requestButtonRoutes",
  "replyAuthorId",
] as const
const CREATE_REQUEST_KEYS: ReadonlySet<string> = new Set([
  "action",
  "channelId",
  "components",
  "notifyReplyAuthor",
  "notifyUserIds",
  "operationKey",
  "replyToMessageId",
])
const EDIT_REQUEST_KEYS: ReadonlySet<string> = new Set([
  "action",
  "channelId",
  "components",
  "messageId",
  "notifyUserIds",
  "operationKey",
])

export interface ComponentMessageRequest {
  action: ComponentMessageAction
  channelId: string
  components: readonly ComponentLayoutInput[]
  messageId?: string
  notifyReplyAuthor?: boolean
  notifyUserIds?: readonly string[]
  operationKey: string
  replyToMessageId?: string
}

export interface NormalizedComponentMessageRequest {
  action: ComponentMessageAction
  channelId: string
  components: NormalizedComponentLayout
  messageId: string | null
  notifyReplyAuthor: boolean
  notifyUserIds: string[]
  operationKey: string
  operationKeyHash: string
  replyToMessageId: string | null
  review: ComponentLayoutReview
}

export interface ComponentMessagePrivacyProjection {
  durableRecords: "content-free"
  omittedFields: typeof PRIVACY_OMITTED_FIELDS
  planPersistence: "none"
  rawPayloads: "omitted"
}

export interface ComponentMessagePermissionEvidence {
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

export interface ComponentMessageRequestButtonIngress {
  authorizedUserIds: string[]
  commandId: string
  commandVersion: string
  gatewayDelivery: "verified"
  guildId: string
  phase: "ready"
  ready: true
  schemaVersion: number
}

export interface ComponentMessagePlan {
  action: ComponentMessageAction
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
    layout: NormalizedComponentLayout
    messageId: string
    parsedUserMentionIds: string[]
    pinned: boolean
    preview: string
    requestButtonCount: number
    requestButtonRouteHash: string | null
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
  permission: ComponentMessagePermissionEvidence
  privacy: ComponentMessagePrivacyProjection
  reply: {
    authorId: string
    messageId: string
    type: number
  } | null
  requestButtons: {
    count: number
    ingress: ComponentMessageRequestButtonIngress | null
  }
  schemaVersion: number
  status: "already-current" | "planned"
  target: {
    counts: ComponentLayoutCounts
    layout: NormalizedComponentLayout
    linkOrigins: string[]
    linkUrls: string[]
    messageId: string | null
    preview: string
    suppressedUserMentionIds: string[]
    textCharacters: number
  }
  warnings: string[]
  writeRequired: boolean
}

export interface ComponentMessageResult {
  action: ComponentMessageAction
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

export type ComponentMessageVerificationReason =
  | "message-missing"
  | "message-state-mismatch"
  | "operation-failed"
  | "operation-not-found"
  | "operation-pending"
  | "operation-uncertain"
  | "receipt-target-mismatch"
  | "request-mismatch"

export interface ComponentMessageVerificationResult {
  action: ComponentMessageAction
  activityId: string | null
  channelId: string
  guildId: string | null
  messageId: string | null
  operationKeyHash: string
  planDigest: string | null
  readbackMatched: boolean
  reason: ComponentMessageVerificationReason | null
  receiptStatus: OperationReceipt["status"] | null
  requestMatched: boolean
  schemaVersion: number
  status: "blocked" | "drifted" | "not-found" | "verified"
  timestamp: string | null
  url: string | null
}

type CommonRequest = Pick<NormalizedComponentMediaMessageRequest, "action" | "channelId" | "messageId" | "notifyReplyAuthor" | "notifyUserIds" | "operationKeyHash" | "replyToMessageId">
type MediaNative = Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getComponentMediaMessage" | "createComponentMediaMessage" | "editComponentMediaMessage">
type StateReader = Pick<DiscordClient, "getChannel" | "getGuild" | "getGuildMember" | "getGuildRoles" | "getMessage" | "getThreadMember">
type MediaFiles = Awaited<ReturnType<typeof prepareMediaAttachments>>
type MediaReceipt = Readonly<ComponentMediaMessageOperationReceipt>
type MediaFileMetadata = ReturnType<typeof mediaAttachmentMetadata>
export type ComponentMediaMessageResult = ComponentMessageResult & { layoutFormat: "media" }
export type ComponentMediaMessageVerificationResult = ComponentMessageVerificationResult & { layoutFormat: "media" }
export interface ComponentMediaMessagePlan extends Omit<ComponentMessagePlan, "target" | "current" | "notificationUserIds"> {
  layoutFormat: "media"
  requestDigest: string
  requestButtons: {
    count: number
    ingress: (ComponentMessageRequestButtonIngress & { componentMediaProofVersion: typeof COMPONENT_MEDIA_BUTTON_VERSION }) | null
  }
  notificationUserIds: readonly string[]
  current: {
    messageId: string
    flags: number
    pinned: boolean
    timestamp: string
    editedTimestamp: string | null
    layout: ComponentMediaDisplay["components"] | NormalizedComponentLayout
    parsedUserMentionIds: readonly string[]
    attachments: readonly MediaFileMetadata[]
  } | null
  target: ComponentMediaReview & {
    messageId: string | null
    resolvedLayout: ComponentMediaDisplay
    finalAttachments: readonly MediaAttachmentReview[]
    removedAttachmentIds: readonly string[]
    uploadBytes: number
    compiledComponentBytes: number
  }
}
interface MediaContext {
  applicationId: string
  botId: string
  read: StateReader & Pick<MediaNative, "getCurrentApplication" | "getCurrentUser" | "getComponentMediaMessage">
  policy: ScopePolicy
  get: OperationStore["get"]
  options: Readonly<RequestOptions>
  key: Uint8Array
  buttonKey: Uint8Array
  approved: WeakSet<object>
  sourceReader?: NonNullable<OperationStore["getComponentMediaButtonSource"]>
}
interface MediaCurrent {
  snapshot: ComponentMediaResponseSnapshot | null
  flags: number
  pinned: boolean
  timestamp: string
  editedTimestamp: string | null
  mentions: string[]
  view: NonNullable<ComponentMediaMessagePlan["current"]>
  witness: unknown
  mediaUrls: readonly string[]
  linkOrigins: readonly string[]
}
interface MediaPrepared {
  plan: ComponentMediaMessagePlan
  state: ComponentMessageState
  current: MediaCurrent | null
  files: MediaFiles
  signed: ReturnType<typeof signComponentMediaButtons>
  compiled: ReturnType<typeof compileComponentMediaLayout>
}

export interface ComponentMessageServiceClient extends Pick<
  DiscordClient,
  | "createComponentMessage"
  | "editComponentMessage"
  | "getChannel"
  | "getGuild"
  | "getGuildMember"
  | "getGuildRoles"
  | "getMessage"
  | "getThreadMember"
>, Partial<MediaNative> {}

export interface ComponentMessageServiceOptions {
  activityStore: ActivityStore
  attachmentRoots?: readonly string[]
  attachmentMaxBytes?: number
  mediaVerificationKey?: Uint8Array
  writeCoordinator?: Pick<WriteCoordinator, "run">
  client: ComponentMessageServiceClient
  clock?: () => Date
  limiter: InteractionLimiter
  operationStore: OperationStore
  planKey?: Uint8Array
  policy: ScopePolicy
  randomId?: () => string
  requestButtonKey?: Uint8Array
  requestButtonReadiness?: (
    guildId: string,
  ) => NativeInteractionRequestButtonReadiness | Promise<NativeInteractionRequestButtonReadiness>
  verificationKey?: Uint8Array
}

interface ExistingComponentMessage {
  editedTimestamp: string | null
  flags: number
  layout: NormalizedComponentLayout
  message: DiscordMessage
  parsedUserMentionIds: string[]
  pinned: boolean
  requestButtonCount: number
  requestButtonRouteHash: string | null
  timestamp: string
}

interface ComponentMessageState {
  botMember: DiscordGuildMember
  channel: DiscordChannel
  current: ExistingComponentMessage | null
  membership: DiscordThreadMember | null
  guild: DiscordGuild
  guildId: string
  notificationAuthorization: DiscordNotificationAuthorization
  parent: DiscordChannel | null
  permission: BotChannelPermissionResult & { confidence: "complete" }
  reply: DiscordMessage | null
  roles: DiscordRole[]
}

interface BuiltComponentMessagePlan {
  plan: ComponentMessagePlan
  state: ComponentMessageState
}

interface ComponentMessageStateOptions {
  allowOperationReceipt?: boolean
  includeCurrent?: boolean
  media?: MediaContext
  permissionMode?: ComponentMessagePermissionMode
}

type ComponentMessagePermissionMode = "read" | "write"

function evidenceError(message: string, cause?: unknown): ComponentMessageEvidenceError {
  return new ComponentMessageEvidenceError(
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
  return typeof value === "string"
    && ISO_8601_TIMESTAMP_PATTERN.test(value)
    && !Number.isNaN(Date.parse(value))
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

export function normalizeComponentMessageRequest(
  request: ComponentMessageRequest,
): NormalizedComponentMessageRequest {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new RangeError("Discord component-message request must be an object")
  }
  if (!COMPONENT_MESSAGE_ACTIONS.includes(request.action)) {
    throw new RangeError("Discord component-message action must be create or edit")
  }
  const allowedKeys = request.action === "create" ? CREATE_REQUEST_KEYS : EDIT_REQUEST_KEYS
  if (!onlyKnownKeys(request as unknown as Record<string, unknown>, allowedKeys)) {
    throw new RangeError("Discord component-message request contains unsupported action fields")
  }
  assertPositiveSnowflake(request.channelId, "Discord component-message channel ID")
  const messageId = request.messageId ?? null
  const replyToMessageId = request.replyToMessageId ?? null
  if (request.action === "edit") {
    assertPositiveSnowflake(messageId, "Discord component-message edit target ID")
  } else if (messageId !== null) {
    throw new RangeError("Discord component-message create request cannot include a message ID")
  }
  if (replyToMessageId !== null) {
    assertPositiveSnowflake(replyToMessageId, "Discord component-message reply target ID")
  }
  if (
    request.notifyReplyAuthor !== undefined
    && typeof request.notifyReplyAuthor !== "boolean"
  ) {
    throw new RangeError("Discord component-message reply notification must be a boolean")
  }
  if (request.notifyReplyAuthor && replyToMessageId === null) {
    throw new RangeError("Discord component-message reply notification requires a reply target")
  }
  const review = reviewComponentLayout(request.components, request.notifyUserIds)
  return {
    action: request.action,
    channelId: request.channelId,
    components: review.layout,
    messageId,
    notifyReplyAuthor: request.notifyReplyAuthor ?? false,
    notifyUserIds: review.notificationUserIds,
    operationKey: request.operationKey,
    operationKeyHash: operationKeyHash(request.operationKey),
    replyToMessageId,
    review,
  }
}

export function componentMessageNonce(
  channelId: string,
  operationKey: string,
): string {
  return createHash("sha256")
    .update("guildcontrol-component-message.v1\0")
    .update(channelId)
    .update("\0")
    .update(operationKey)
    .digest("base64url")
    .slice(0, DISCORD_LIMITS.messageNonceCharacters)
}

export function componentMessageVerificationKey(token: string): Uint8Array {
  if (typeof token !== "string" || !token.trim()) {
    throw new RangeError("Discord component-message verification requires a non-empty secret")
  }
  return createHmac("sha256", token)
    .update("guildcontrol-component-message-verification-key.v1\0")
    .digest()
}

export function componentMessageRequestDigest(
  key: Uint8Array,
  applicationId: string,
  botId: string,
  request: NormalizedComponentMessageRequest,
): string {
  assertPositiveSnowflake(applicationId, "Discord connector application ID")
  assertPositiveSnowflake(botId, "Discord connector bot ID")
  return reviewedPlanDigest(key, {
    applicationId,
    botId,
    domain: "guildcontrol-component-message-request.v1",
    request: {
      action: request.action,
      channelId: request.channelId,
      components: request.components,
      messageId: request.messageId,
      notifyReplyAuthor: request.notifyReplyAuthor,
      notifyUserIds: request.notifyUserIds,
      operationKeyHash: request.operationKeyHash,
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
    || !COMPONENT_CHANNEL_TYPES.has(channel.type)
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
      throw evidenceError("Discord component-message thread must be active and unlocked")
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
    throw evidenceError("Discord returned invalid component-message thread parent evidence")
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
    throw evidenceError("Discord returned invalid component-message guild evidence")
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
    throw evidenceError("Discord returned invalid component-message bot member evidence")
  }
  return member
}

function exactRoles(value: readonly DiscordRole[], guildId: string): DiscordRole[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > DISCORD_LIMITS.guildRoles) {
    throw evidenceError("Discord returned an invalid bounded component-message role inventory")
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
      throw evidenceError("Discord returned invalid or duplicate component-message role evidence")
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
    throw evidenceError("Discord returned invalid component-message @everyone role evidence")
  }
  return [...roles].sort((left, right) => left.id.localeCompare(right.id))
}

function exactPrivateThreadMember(
  member: DiscordThreadMember,
  threadId: string,
  botId: string,
): DiscordThreadMember {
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
    throw evidenceError("Discord returned mismatched private-thread component-message membership")
  }
  return member
}

function requiredPermissions(
  channel: DiscordChannel,
  mode: ComponentMessagePermissionMode = "write",
): DiscordPermissionName[] {
  const readPermissions: DiscordPermissionName[] = [
    "VIEW_CHANNEL",
    "READ_MESSAGE_HISTORY",
  ]
  return mode === "read"
    ? readPermissions
    : [
        ...readPermissions,
        THREAD_CHANNEL_TYPES.has(channel.type)
          ? "SEND_MESSAGES_IN_THREADS"
          : "SEND_MESSAGES",
      ]
}

function exactPermissions(
  permission: BotChannelPermissionResult,
  channel: DiscordChannel,
  mode: ComponentMessagePermissionMode = "write",
): BotChannelPermissionResult & { confidence: "complete" } {
  if (permission.confidence !== "complete" || permission.canReadMessages !== true) {
    throw evidenceError(
      `Discord returned incomplete component-message permission evidence: ${permission.warnings.join("; ")}`,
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
      `Discord connector bot lacks component-message permissions: ${missing.join(", ")}`,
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
    throw evidenceError("Discord returned invalid component-message reply evidence")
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
    throw evidenceError("Discord component message has unsafe parsed mention state")
  }
  const ids = message.mentions.map((mention) => {
    if (
      !mention
      || typeof mention !== "object"
      || Array.isArray(mention)
      || !positiveSnowflake(mention.id)
    ) {
      throw evidenceError("Discord component message has invalid parsed user mentions")
    }
    return mention.id
  })
  if (new Set(ids).size !== ids.length) {
    throw evidenceError("Discord component message has duplicate parsed user mentions")
  }
  return ids.sort()
}

function exactMessageBase(
  message: DiscordMessage,
  botId: string,
  channelId: string,
  guildId: string,
  messageId: string,
  allowAttachments = false,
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
    || message.content !== ""
    || !Array.isArray(message.attachments)
    || !allowAttachments && message.attachments.length !== 0
    || !Array.isArray(message.embeds)
    || message.embeds.length !== 0
    || !emptyArray(message.sticker_items)
    || !emptyArray(message.stickers)
    || message.poll !== undefined
    || message.tts !== false
  ) {
    throw evidenceError("Discord returned mismatched or legacy component-message evidence")
  }
}

function exactFlags(flags: unknown): number {
  if (
    !Number.isSafeInteger(flags)
    || (flags as number) < 0
    || (flags as number) > 0xFF_FF_FF_FF
    || ((flags as number) & DISCORD_MESSAGE_FLAGS.isComponentsV2) === 0
  ) {
    throw evidenceError("Discord component message lacks a valid irreversible V2 flag")
  }
  return flags as number
}

function exactManagedLayout(
  components: unknown,
  verification: ComponentLayoutRequestButtonVerification,
  message: string,
): ParsedManagedComponentLayout {
  try {
    return parseDiscordManagedComponentLayout(components, verification)
  } catch (error) {
    throw evidenceError(message, error)
  }
}

function exactExistingMessage(
  message: DiscordMessage,
  botId: string,
  channelId: string,
  guildId: string,
  messageId: string,
  requestButtonVerification: ComponentLayoutRequestButtonVerification,
): ExistingComponentMessage {
  exactMessageBase(message, botId, channelId, guildId, messageId)
  if (
    message.type !== DISCORD_MESSAGE_TYPES.default
    || message.message_reference !== undefined
    || typeof message.pinned !== "boolean"
    || !(message.edited_timestamp === undefined
      || message.edited_timestamp === null
      || validTimestamp(message.edited_timestamp))
  ) {
    throw evidenceError("Discord edit target is not an exact default component message")
  }
  const parsedLayout = exactManagedLayout(
    message.components,
    requestButtonVerification,
    "Discord edit target has an unsupported component layout",
  )
  const layout = parsedLayout.layout
  const parsedUserMentionIds = exactParsedUserMentionIds(message)
  const visibleUserMentionIds = new Set(
    discordMentionedUserIds(componentLayoutText(layout)),
  )
  if (parsedUserMentionIds.some((userId) => !visibleUserMentionIds.has(userId))) {
    throw evidenceError("Discord edit target contains a parsed user mention absent from its layout")
  }
  return {
    editedTimestamp: message.edited_timestamp ?? null,
    flags: exactFlags(message.flags),
    layout,
    message,
    parsedUserMentionIds,
    pinned: message.pinned,
    requestButtonCount: parsedLayout.requestButtons.length,
    requestButtonRouteHash: parsedLayout.route === null
      ? null
      : requestButtonRouteHash(parsedLayout.route),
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
      throw evidenceError("Discord created an unexpected component-message reply reference")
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
    throw evidenceError("Discord component-message reply reference does not match the plan")
  }
}

function exactCreatedMessage(
  message: DiscordMessage,
  botId: string,
  request: NormalizedComponentMessageRequest,
  guildId: string,
  expectedMessageId: string,
  expectedParsedUserMentionIds: readonly string[],
  requireNonce: boolean,
  requestButtonVerification: ComponentLayoutRequestButtonVerification,
): ExistingComponentMessage {
  exactMessageBase(message, botId, request.channelId, guildId, expectedMessageId)
  const expectedType = request.replyToMessageId === null ? 0 : 19
  if (
    message.type !== expectedType
    || exactFlags(message.flags) !== DISCORD_MESSAGE_FLAGS.isComponentsV2
    || typeof message.pinned !== "boolean"
    || message.pinned
    || !(message.edited_timestamp === undefined || message.edited_timestamp === null)
  ) {
    throw evidenceError("Discord created component-message state that does not match the plan")
  }
  const nonce = componentMessageNonce(request.channelId, request.operationKey)
  if (message.nonce !== nonce && (requireNonce || message.nonce !== undefined)) {
    throw evidenceError("Discord component-message nonce does not match the operation key")
  }
  exactReplyReference(
    message,
    request.channelId,
    guildId,
    request.replyToMessageId,
  )
  const parsedLayout = exactManagedLayout(
    message.components,
    requestButtonVerification,
    "Discord created an unsupported component layout",
  )
  const layout = parsedLayout.layout
  if (!componentLayoutsEqual(layout, request.components)) {
    throw evidenceError("Discord created a component layout that differs from the plan")
  }
  const parsedUserMentionIds = exactParsedUserMentionIds(message)
  if (
    JSON.stringify(parsedUserMentionIds)
    !== JSON.stringify([...new Set(expectedParsedUserMentionIds)].sort())
  ) {
    throw evidenceError("Discord created parsed user mentions that differ from the plan")
  }
  return {
    editedTimestamp: null,
    flags: DISCORD_MESSAGE_FLAGS.isComponentsV2,
    layout,
    message,
    parsedUserMentionIds,
    pinned: false,
    requestButtonCount: parsedLayout.requestButtons.length,
    requestButtonRouteHash: parsedLayout.route === null
      ? null
      : requestButtonRouteHash(parsedLayout.route),
    timestamp: message.timestamp,
  }
}

function exactEditedMessage(
  message: DiscordMessage,
  botId: string,
  request: NormalizedComponentMessageRequest,
  guildId: string,
  current: ExistingComponentMessage,
  requestButtonVerification: ComponentLayoutRequestButtonVerification,
): ExistingComponentMessage {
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
    throw evidenceError("Discord edited component-message state differs from the reviewed identity")
  }
  const parsedLayout = exactManagedLayout(
    message.components,
    requestButtonVerification,
    "Discord edited an unsupported component layout",
  )
  const layout = parsedLayout.layout
  if (!componentLayoutsEqual(layout, request.components)) {
    throw evidenceError("Discord edited component layout differs from the plan")
  }
  const parsedUserMentionIds = exactParsedUserMentionIds(message)
  if (
    JSON.stringify(parsedUserMentionIds)
    !== JSON.stringify(request.notifyUserIds)
  ) {
    throw evidenceError("Discord edited parsed user mentions that differ from the plan")
  }
  return {
    editedTimestamp: message.edited_timestamp,
    flags: current.flags,
    layout,
    message,
    parsedUserMentionIds,
    pinned: current.pinned,
    requestButtonCount: parsedLayout.requestButtons.length,
    requestButtonRouteHash: parsedLayout.route === null
      ? null
      : requestButtonRouteHash(parsedLayout.route),
    timestamp: current.timestamp,
  }
}

function exactReadbackMatch(
  response: ExistingComponentMessage,
  readback: ExistingComponentMessage,
): void {
  if (
    response.flags !== readback.flags
    || response.pinned !== readback.pinned
    || response.timestamp !== readback.timestamp
    || response.editedTimestamp !== readback.editedTimestamp
    || response.requestButtonCount !== readback.requestButtonCount
    || response.requestButtonRouteHash !== readback.requestButtonRouteHash
    || JSON.stringify(response.parsedUserMentionIds)
      !== JSON.stringify(readback.parsedUserMentionIds)
    || !componentLayoutsEqual(response.layout, readback.layout)
  ) {
    throw evidenceError("Discord component-message readback differs from the mutation response")
  }
}

function privacyProjection(): ComponentMessagePrivacyProjection {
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
): ComponentMessagePermissionEvidence {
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
  if (receipt.schemaVersion === 3 && receipt.kind === "component-message") return { status: "existing-or-unowned-operation" }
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
  plan: Pick<ComponentMessagePlan, "channel" | "digest">
  request: CommonRequest
  status: ComponentMessageActivityStatus
  timestamp: string
  verification?: "match" | null
}): ComponentMessageActivity {
  return {
    channelId: options.request.channelId,
    error: options.error ?? null,
    guildId: options.plan.channel.guildId,
    id: options.activityId,
    kind: options.request.action === "create"
      ? "component-message-create"
      : "component-message-edit",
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
  plan: ComponentMessagePlan
  requestDigest: string
  request: NormalizedComponentMessageRequest
  status: OperationReceipt["status"]
  timestamp: string
  verification?: "match" | null
}): OperationReceipt {
  return {
    activityId: options.activityId,
    error: options.error ?? null,
    guildId: options.plan.channel.guildId,
    kind: "component-message",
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

function requestButtonBinding(
  key: Uint8Array,
  applicationId: string,
  botId: string,
  request: NormalizedComponentMessageRequest,
  guildId: string,
): ComponentLayoutRequestButtonBinding | undefined {
  return componentLayoutHasRequestButtons(request.components)
    ? {
        binding: {
          applicationId,
          botId,
          channelId: request.channelId,
          guildId,
          operationKeyHash: request.operationKeyHash,
        },
        key,
      }
    : undefined
}

function requestButtonVerification(
  key: Uint8Array,
  applicationId: string,
  botId: string,
  channelId: string,
  guildId: string,
  operationKeyHash?: string,
): ComponentLayoutRequestButtonVerification {
  return {
    key,
    ...(operationKeyHash === undefined ? {} : { operationKeyHash }),
    scope: {
      applicationId,
      botId,
      channelId,
      guildId,
    },
  }
}

function exactRequestButtonIngress(
  readiness: NativeInteractionRequestButtonReadiness,
  guildId: string,
  authorizedUserIds: readonly string[],
): ComponentMessageRequestButtonIngress {
  const exactAuthorizedUserIds = [...authorizedUserIds]
  if (
    !readiness
    || typeof readiness !== "object"
    || Array.isArray(readiness)
    || readiness.guildId !== guildId
    || readiness.phase !== "ready"
    || readiness.ready !== true
    || !positiveSnowflake(readiness.commandId)
    || !positiveSnowflake(readiness.commandVersion)
    || readiness.gatewayDelivery !== "verified"
    || readiness.schemaVersion !== SCHEMA_VERSION
    || exactAuthorizedUserIds.length < 1
    || exactAuthorizedUserIds.some((userId) => !positiveSnowflake(userId))
    || new Set(exactAuthorizedUserIds).size !== exactAuthorizedUserIds.length
    || JSON.stringify(exactAuthorizedUserIds)
      !== JSON.stringify([...exactAuthorizedUserIds].sort())
  ) {
    throw evidenceError(
      "Discord request-button publication requires a ready, verified native Interaction ingress for the exact guild",
    )
  }
  return {
    authorizedUserIds: exactAuthorizedUserIds,
    commandId: readiness.commandId,
    commandVersion: readiness.commandVersion,
    gatewayDelivery: "verified",
    guildId,
    phase: "ready",
    ready: true,
    schemaVersion: SCHEMA_VERSION,
  }
}

function createInput(
  applicationId: string,
  botId: string,
  requestButtonKey: Uint8Array,
  request: NormalizedComponentMessageRequest,
  guildId: string,
): CreateComponentMessageInput {
  return {
    allowedMentions: discordAllowedMentions(
      request.notifyUserIds,
      request.notifyReplyAuthor,
    ),
    components: compileComponentLayout(
      request.components,
      requestButtonBinding(
        requestButtonKey,
        applicationId,
        botId,
        request,
        guildId,
      ),
    ),
    nonce: componentMessageNonce(request.channelId, request.operationKey),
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
  applicationId: string,
  botId: string,
  requestButtonKey: Uint8Array,
  request: NormalizedComponentMessageRequest,
  current: ExistingComponentMessage,
  guildId: string,
): EditComponentMessageInput {
  return {
    allowedMentions: discordAllowedMentions(request.notifyUserIds, false),
    components: compileComponentLayout(
      request.components,
      requestButtonBinding(
        requestButtonKey,
        applicationId,
        botId,
        request,
        guildId,
      ),
    ),
    flags: current.flags,
  }
}

function expectedCreateParsedUserMentionIds(
  request: CommonRequest,
  reply: DiscordMessage | null,
): string[] {
  return [...new Set([
    ...request.notifyUserIds,
    ...(request.notifyReplyAuthor && reply ? [reply.author.id] : []),
  ])].sort()
}

export class ComponentMessageService {
  readonly #activityStore: ActivityStore
  readonly #client: ComponentMessageServiceClient
  readonly #clock: () => Date
  readonly #limiter: InteractionLimiter
  readonly #operationStore: OperationStore
  readonly #planKey: Uint8Array
  readonly #policy: ScopePolicy
  readonly #randomId: () => string
  readonly #requestButtonKey: Uint8Array
  readonly #requestButtonReadiness: ((
    guildId: string,
  ) => NativeInteractionRequestButtonReadiness | Promise<NativeInteractionRequestButtonReadiness>) | undefined
  readonly #mediaKey: Uint8Array | undefined
  readonly #mediaButtonKey: Uint8Array | undefined
  readonly #mediaPlanKey: Uint8Array | undefined
  readonly #roots: readonly string[]
  readonly #maxBytes: number
  readonly #coordinator: Pick<WriteCoordinator, "run"> | undefined
  readonly #verificationKey: Uint8Array

  constructor(options: ComponentMessageServiceOptions) {
    if (utilTypes.isProxy(options) || ![null, Object.prototype].includes(Object.getPrototypeOf(options))) throw mediaUnavailable()
    for (const key of ["activityStore", "client", "clock", "limiter", "operationStore", "planKey", "policy", "randomId", "requestButtonKey", "requestButtonReadiness", "verificationKey", "mediaVerificationKey", "attachmentRoots", "attachmentMaxBytes", "writeCoordinator"]) {
      const field = Object.getOwnPropertyDescriptor(options, key)
      if (field ? !Object.hasOwn(field, "value") || !field.enumerable : key in options) throw mediaUnavailable()
    }
    if (options.mediaVerificationKey && [options.clock, options.randomId, options.requestButtonReadiness].some(fn => fn !== undefined && (typeof fn !== "function" || utilTypes.isProxy(fn)))) throw mediaUnavailable()
    this.#activityStore = options.activityStore
    this.#client = options.client
    this.#clock = options.clock || (() => new Date())
    this.#limiter = options.limiter
    this.#operationStore = options.operationStore
    this.#planKey = options.planKey || createReviewedPlanKey()
    this.#policy = options.policy
    this.#randomId = options.randomId || randomUUID
    this.#requestButtonKey = options.requestButtonKey || this.#planKey
    this.#requestButtonReadiness = options.requestButtonReadiness
    this.#verificationKey = options.verificationKey || this.#planKey
    this.#mediaKey = options.mediaVerificationKey && copyMediaKey(options.mediaVerificationKey)
    this.#mediaButtonKey = this.#mediaKey && options.requestButtonKey && copyMediaKey(options.requestButtonKey)
    this.#mediaPlanKey = this.#mediaKey && copyMediaKey(this.#planKey)
    this.#roots = captureComponentMediaValue(options.attachmentRoots ?? [])
    this.#maxBytes = options.attachmentMaxBytes ?? 0
    this.#coordinator = options.writeCoordinator
  }

  async #state(
    applicationId: string,
    botId: string,
    intent: ComponentMessageContentIntentStatus,
    request: CommonRequest,
    options: RequestOptions,
    stateOptions: ComponentMessageStateOptions = {},
  ): Promise<ComponentMessageState> {
    const client = stateOptions.media?.read ?? this.#client
    const policy = stateOptions.media?.policy ?? this.#policy
    assertPositiveSnowflake(applicationId, "Discord connector application ID")
    assertPositiveSnowflake(botId, "Discord connector bot ID")
    if (intent !== "enabled") {
      throw evidenceError(
        "Discord component-message planning requires confirmed Message Content intent",
      )
    }
    if (!stateOptions.allowOperationReceipt) {
      const receipt = await this.#operationStore.get(
        "component-message",
        request.operationKeyHash,
      )
      if (receipt) {
        throw new ComponentMessageOperationConflictError(receiptView(receipt))
      }
    }
    const channel = exactChannel(
      await client.getChannel(request.channelId, options),
      request.channelId,
      "component-message target",
    )
    const guildId = stateOptions.media && stateOptions.permissionMode === "read"
      ? policy.assertChannelReadable(channel)
      : policy.assertChannelMessagePublishable(channel)
    let parent: DiscordChannel | null = null
    let membership: DiscordThreadMember | null = null
    if (THREAD_CHANNEL_TYPES.has(channel.type)) {
      parent = exactParent(
        await client.getChannel(channel.parent_id as string, options),
        channel,
        guildId,
      )
      if (policy.assertChannelReadable(parent) !== guildId) {
        throw evidenceError("Discord component-message parent belongs to another guild")
      }
      if (channel.type === DISCORD_CHANNEL_TYPES.privateThread) {
        membership = exactPrivateThreadMember(
          await client.getThreadMember(channel.id, botId, options),
          channel.id,
          botId,
        )
      }
    }

    const [rawGuild, rawMember, rawRoles, rawReply, rawCurrent] = await Promise.all([
      client.getGuild(guildId, options),
      client.getGuildMember(guildId, botId, options),
      client.getGuildRoles(guildId, options),
      request.replyToMessageId === null
        ? Promise.resolve(null)
        : client.getMessage(request.channelId, request.replyToMessageId, options),
      request.messageId === null || stateOptions.includeCurrent === false
        ? Promise.resolve(null)
        : client.getMessage(request.channelId, request.messageId, options),
    ])
    const guild = exactGuild(rawGuild, guildId)
    const botMember = exactBotMember(rawMember, botId)
    const roles = exactRoles(rawRoles, guildId)
    if (stateOptions.media) validateMediaPermissionInputs(parent ?? channel, botMember, roles)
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
      throw evidenceError("Discord returned invalid component-message permission evidence", error)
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
      policy,
      reply && request.notifyReplyAuthor ? reply.author.id : undefined,
    )
    const current = rawCurrent === null
      ? null
      : exactExistingMessage(
          rawCurrent,
          botId,
          request.channelId,
          guildId,
          request.messageId as string,
          requestButtonVerification(
            this.#requestButtonKey,
            applicationId,
            botId,
            request.channelId,
            guildId,
          ),
        )
    return {
      botMember,
      channel,
      current,
      membership,
      guild,
      guildId,
      notificationAuthorization,
      parent,
      permission,
      reply,
      roles,
    }
  }

  #mediaContext(applicationId: string, botId: string, intent: ComponentMessageContentIntentStatus, options: RequestOptions): MediaContext {
    canonicalComponentMediaId(applicationId)
    canonicalComponentMediaId(botId)
    const captured = Object.freeze(Object.assign(Object.create(null) as RequestOptions, captureNativeRequestOptions(options)))
    if (!this.#mediaKey || !this.#mediaButtonKey || !this.#mediaPlanKey || intent === "disabled") throw mediaUnavailable()
    const read = {
      getChannel: mediaReadPort(mediaMethod(this.#client, "getChannel")),
      getGuild: mediaReadPort(mediaMethod(this.#client, "getGuild")),
      getGuildMember: mediaReadPort(mediaMethod(this.#client, "getGuildMember")),
      getGuildRoles: mediaReadPort(mediaMethod(this.#client, "getGuildRoles")),
      getMessage: mediaReadPort(mediaMethod(this.#client, "getComponentMediaMessage")),
      getThreadMember: mediaReadPort(mediaMethod(this.#client, "getThreadMember")),
      getCurrentApplication: mediaReadPort(mediaMethod(this.#client, "getCurrentApplication")),
      getCurrentUser: mediaReadPort(mediaMethod(this.#client, "getCurrentUser")),
      getComponentMediaMessage: mediaReadPort(mediaMethod(this.#client, "getComponentMediaMessage")),
    }
    const policy = {
      assertChannelMessagePublishable: mediaMethod(this.#policy, "assertChannelMessagePublishable"),
      assertChannelReadable: mediaMethod(this.#policy, "assertChannelReadable"),
      assertChannelAttachmentAllowed: mediaMethod(this.#policy, "assertChannelAttachmentAllowed"),
      assertMessageAttachmentEditAllowed: mediaMethod(this.#policy, "assertMessageAttachmentEditAllowed"),
      assertComponentMediaOrigins: mediaMethod(this.#policy, "assertComponentMediaOrigins"),
      assertComponentLinkOrigins: mediaMethod(this.#policy, "assertComponentLinkOrigins"),
      assertNativeInteractionTargetAllowed: mediaMethod(this.#policy, "assertNativeInteractionTargetAllowed"),
      notificationAuthorization: mediaMethod(this.#policy, "notificationAuthorization"),
    } as ScopePolicy
    return {
      applicationId, botId, read, policy, get: mediaReadPort(mediaMethod(this.#operationStore, "get")), options: captured,
      key: this.#mediaKey, buttonKey: this.#mediaButtonKey, approved: new WeakSet(),
      ...("getComponentMediaButtonSource" in this.#operationStore
        ? { sourceReader: mediaReadPort(mediaMethod(this.#operationStore, "getComponentMediaButtonSource")) } : {}),
    }
  }

  async #mediaBoundary<T>(ctx: MediaContext, run: () => Promise<T>): Promise<T> {
    try { return await run() } catch (error) {
      if (error && typeof error === "object" && ctx.approved.has(error)) throw error
      throw mediaBoundary(error)
    }
  }

  #mediaFailure(ctx: MediaContext, error: Error): never {
    Object.freeze(error)
    ctx.approved.add(error)
    throw error
  }

  #mediaTime(): string {
    const date = this.#clock()
    if (!utilTypes.isDate(date) || utilTypes.isProxy(date) || Object.getPrototypeOf(date) !== Date.prototype || Reflect.ownKeys(date).length) throw mediaUnavailable()
    return MEDIA_DATE_ISO.call(date)
  }

  async #mediaUnspent(ctx: MediaContext, request: NormalizedComponentMediaMessageRequest): Promise<void> {
    if (await ctx.get("component-message", request.operationKeyHash) !== undefined) {
      this.#mediaFailure(ctx, new ComponentMessageOperationConflictError(Object.freeze({ status: "existing-or-unowned-operation" })))
    }
  }

  async #mediaAuthority(ctx: MediaContext, request: NormalizedComponentMediaMessageRequest, mode: ComponentMessagePermissionMode) {
    captureNativeRequestOptions(ctx.options)
    ctx.policy.assertComponentMediaOrigins(request.review.mediaUrls)
    ctx.policy.assertComponentLinkOrigins(request.review.linkOrigins)
    const [app, user] = await Promise.all([ctx.read.getCurrentApplication(ctx.options), ctx.read.getCurrentUser(ctx.options)])
    if (app.id !== ctx.applicationId || app.bot?.id !== ctx.botId || app.bot.bot !== true || user.id !== ctx.botId || user.bot !== true
      || user.system !== undefined && user.system !== false || app.bot.system !== undefined && app.bot.system !== false
      || projectApplicationPrivilegedIntents(app).messageContent !== "enabled") throw mediaUnavailable()
    const state = await this.#state(ctx.applicationId, ctx.botId, "enabled", request, ctx.options, {
      media: ctx, includeCurrent: false, allowOperationReceipt: true, permissionMode: mode,
    })
    if (request.replyToMessageId !== null && state.reply === null) throw mediaUnavailable()
    if (state.channel.guild_id !== state.guildId || state.permission.unknownPermissionBits !== "0" || state.botMember.pending !== undefined && state.botMember.pending !== false || state.botMember.user?.system !== undefined && state.botMember.user.system !== false) throw mediaUnavailable()
    const timeout = state.botMember.communication_disabled_until
    // A timeout preserves VIEW_CHANNEL and READ_MESSAGE_HISTORY when granted
    if (timeout != null && (!isExplicitOffsetIso8601Timestamp(timeout)
      || mode === "write" && Date.parse(timeout) > Date.parse(this.#mediaTime()))) throw mediaUnavailable()
    return { state, identity: { applicationId: app.id, botId: user.id, flags: app.flags ?? null, flagsNew: app.flags_new ?? null } }
  }

  #mediaLocal(ctx: MediaContext, request: NormalizedComponentMediaMessageRequest, state: ComponentMessageState, current: MediaCurrent | null, readOnly = false): void {
    if (ctx.policy.assertChannelReadable(state.channel) !== state.guildId || state.parent && ctx.policy.assertChannelReadable(state.parent) !== state.guildId) throw mediaUnavailable()
    ctx.policy.assertComponentMediaOrigins([...request.review.mediaUrls, ...(current?.mediaUrls ?? [])])
    ctx.policy.assertComponentLinkOrigins([...request.review.linkOrigins, ...(current?.linkOrigins ?? [])])
    if (!readOnly) {
      if (ctx.policy.assertChannelMessagePublishable(state.channel) !== state.guildId) throw mediaUnavailable()
      if (request.action === "create" && request.intent.attachments.length && ctx.policy.assertChannelAttachmentAllowed(state.channel) !== state.guildId) throw mediaUnavailable()
      if (request.action === "edit" && (request.intent.attachments.length || current?.view.attachments.length || request.acknowledgeRemovedAttachmentIds?.length)
        && ctx.policy.assertMessageAttachmentEditAllowed(state.channel) !== state.guildId) throw mediaUnavailable()
      if (request.review.requestButtons.length) {
        const ids = ctx.policy.assertNativeInteractionTargetAllowed(state.guildId, request.channelId)
        if (ids.length === 0) throw mediaUnavailable()
      }
    }
    const notifications = discordReviewedNotificationAuthorization(request.notifyUserIds, ctx.policy, state.reply && request.notifyReplyAuthor ? state.reply.author.id : undefined)
    if (stableString(notifications) !== stableString(state.notificationAuthorization)) throw mediaUnavailable()
    captureNativeRequestOptions(ctx.options)
  }

  #mediaEnvelope(raw: DiscordMessage, scope: RequestButtonScope, messageId: string): number {
    exactMessageBase(raw, scope.botId, scope.channelId, scope.guildId, messageId, true)
    if (!ordinaryComponentMediaProvenance(raw, scope.channelId, scope.guildId)
      || typeof raw.pinned !== "boolean" || !Object.hasOwn(raw, "edited_timestamp")
      || !(raw.edited_timestamp === null || validTimestamp(raw.edited_timestamp))) throw mediaUnavailable()
    if (!isExplicitOffsetIso8601Timestamp(raw.timestamp) || raw.edited_timestamp !== null && !isExplicitOffsetIso8601Timestamp(raw.edited_timestamp)) throw mediaUnavailable()
    if (!eligibleComponentMediaFlags(raw.flags)) throw mediaUnavailable()
    return raw.flags
  }

  async #mediaCurrent(ctx: MediaContext, scope: RequestButtonScope, messageId: string): Promise<MediaCurrent> {
    const raw = await ctx.read.getComponentMediaMessage(scope.channelId, messageId, ctx.options)
    const flags = this.#mediaEnvelope(raw, scope, messageId)
    if (raw.type !== DISCORD_MESSAGE_TYPES.default || raw.message_reference !== undefined || raw.referenced_message != null) throw mediaUnavailable()
    const mentions = exactParsedUserMentionIds(raw)
    const common = { flags, pinned: raw.pinned!, timestamp: raw.timestamp, editedTimestamp: raw.edited_timestamp!, mentions }
    const viewBase = { flags, pinned: common.pinned, timestamp: common.timestamp, editedTimestamp: common.editedTimestamp, messageId, parsedUserMentionIds: mentions }
    let snapshot: ComponentMediaResponseSnapshot
    try { snapshot = snapshotComponentMediaResponse(raw.components, raw.attachments, scope.channelId) } catch {
      const old = exactExistingMessage(raw, scope.botId, scope.channelId, scope.guildId, messageId, requestButtonVerification(ctx.buttonKey, scope.applicationId, scope.botId, scope.channelId, scope.guildId))
      if (old.requestButtonCount === 0) throw mediaUnavailable()
      const review = reviewComponentLayout(old.layout, [])
      return { ...common, view: { ...viewBase, layout: old.layout, attachments: [] }, snapshot: null, mediaUrls: [], linkOrigins: review.linkOrigins,
        witness: { ...common, layout: old.layout, components: raw.components, routeHash: old.requestButtonRouteHash } }
    }
    const view = componentMediaResponseView(snapshot)
    let source: { operationKeyHash: string; sourceProofDigest: string } | null = null
    if (view.route !== null) {
      if (!ctx.sourceReader) throw mediaUnavailable()
      const verifier = createComponentMediaButtonVerifier(ctx.key, ctx.buttonKey, { getComponentMediaButtonSource: ctx.sourceReader })
      const receipt = await verifier.verifyMessage(scope, messageId, snapshot)
      if (!receipt) throw mediaUnavailable()
      source = { operationKeyHash: receipt.operationKeyHash, sourceProofDigest: receipt.sourceProofDigest }
    }
    const { text, linkOrigins } = mediaDisplayEvidence(view.display)
    if (mentions.some(id => !discordMentionedUserIds(text).includes(id))) throw mediaUnavailable()
    return { ...common, snapshot, view: { ...viewBase, layout: view.display.components, attachments: view.attachments.map(mediaAttachmentMetadata) },
      witness: { ...common, response: componentMediaResponseWitness(snapshot), source },
      mediaUrls: view.occurrences.flatMap(row => row.source.kind === "remote" ? [row.source.url] : []), linkOrigins }
  }

  async #mediaBuild(ctx: MediaContext, request: NormalizedComponentMediaMessageRequest, check = async () => { captureNativeRequestOptions(ctx.options) }, stagedFiles?: MediaFiles): Promise<MediaPrepared> {
    const createdAt = this.#mediaTime()
    const { state, identity } = await this.#mediaAuthority(ctx, request, "write")
    const scope = { applicationId: ctx.applicationId, botId: ctx.botId, channelId: request.channelId, guildId: state.guildId }
    const current = request.messageId === null ? null : await this.#mediaCurrent(ctx, scope, request.messageId)
    this.#mediaLocal(ctx, request, state, current)
    const permission = permissionEvidence(state.permission, state.channel)
    const required: DiscordPermissionName[] = []
    if (request.intent.occurrences.length || current?.snapshot && componentMediaResponseView(current.snapshot).occurrences.length) required.push("EMBED_LINKS")
    if (request.intent.attachments.some(file => file.kind === "upload")) required.push("ATTACH_FILES")
    const effective = BigInt(permission.effectivePermissions)
    if (!permission.administrator && required.some(key => (effective & DISCORD_PERMISSIONS[key]) !== DISCORD_PERMISSIONS[key])) throw mediaUnavailable()
    permission.requiredPermissionNames.push(...required)
    let ingress: ComponentMediaMessagePlan["requestButtons"]["ingress"] = null
    if (request.review.requestButtons.length) {
      if (!ctx.sourceReader || !this.#requestButtonReadiness || utilTypes.isProxy(this.#requestButtonReadiness)) throw mediaUnavailable()
      const readiness = captureComponentMediaValue(await this.#requestButtonReadiness(state.guildId))
      if (!Object.hasOwn(readiness, "componentMediaProofVersion") || Reflect.get(readiness, "componentMediaProofVersion") !== COMPONENT_MEDIA_BUTTON_VERSION) throw mediaUnavailable()
      ingress = { ...exactRequestButtonIngress(readiness, state.guildId, ctx.policy.assertNativeInteractionTargetAllowed(state.guildId, request.channelId)), componentMediaProofVersion: COMPONENT_MEDIA_BUTTON_VERSION }
    }
    const before = current?.snapshot ? componentMediaResponseView(current.snapshot).attachments : []
    const files = stagedFiles ?? await prepareMediaAttachments(request, before, this.#roots, this.#maxBytes, this.#mediaPlanKey!, check)
    const signed = signComponentMediaButtons(ctx.buttonKey, scope, request.operationKeyHash, request.intent, files.files.map(({ ref, filename }) => ({ ref, filename })))
    const compiled = compileComponentMediaLayout(signed.layout, signed.customIds)
    const writeRequired = !current?.snapshot || files.uploads.length > 0 || !!signed.routeHash || !componentMediaResponseMatches(signed.layout, current.snapshot)
      || !expectedMediaInventory(files.files, before.map(row => row.id), before) || current.mentions.length > 0 || request.notifyUserIds.length > 0
    const requestDigest = mediaRequestIdentity(ctx.key, ctx.applicationId, ctx.botId, request)
    const channel = { id: state.channel.id, guildId: state.guildId, type: state.channel.type, parentId: state.channel.parent_id ?? null }
    const reply = state.reply && { authorId: state.reply.author.id, messageId: state.reply.id, type: state.reply.type }
    const target = { ...request.review, messageId: request.messageId, resolvedLayout: componentMediaDisplayProjection(signed.layout), finalAttachments: files.files,
      removedAttachmentIds: files.removedIds, uploadBytes: files.totalBytes, compiledComponentBytes: Buffer.byteLength(JSON.stringify(compiled)) }
    const digest = reviewedPlanDigest(this.#mediaPlanKey!, { domain: "guildcontrol-component-media-plan.v1", scope, requestDigest, identity,
      custody: files.uploads.length ? { roots: this.#roots, maximum: this.#maxBytes } : null, current: current?.witness ?? null,
      channel: channelSnapshot(state.channel), parent: state.parent && channelSnapshot(state.parent), guild: { id: state.guildId, name: state.guild.name, owner: state.guild.owner_id },
      membership: state.membership && { id: state.membership.id, userId: state.membership.user_id, flags: state.membership.flags, joinedAt: state.membership.join_timestamp },
      member: { roles: [...state.botMember.roles].sort(), timeout: state.botMember.communication_disabled_until ?? null, pending: state.botMember.pending ?? null, system: state.botMember.user?.system ?? null }, roles: roleSnapshot(state.roles), permission,
      notificationAuthorization: state.notificationAuthorization, reply: state.reply && { ...reply, timestamp: state.reply.timestamp, reference: referenceSnapshot(state.reply) },
      target, files: files.witnesses, routeHash: signed.routeHash, ingress, writeRequired })
    const plan: ComponentMediaMessagePlan = captureComponentMediaValue({
      layoutFormat: COMPONENT_MEDIA_FORMAT, action: request.action, applicationId: scope.applicationId, botId: scope.botId, channel, guild: { id: state.guildId, name: state.guild.name },
      createdAt, current: current?.view ?? null, digest, requestDigest, messageContentIntent: "enabled", notificationAuthorization: state.notificationAuthorization,
      notificationUserIds: request.notifyUserIds, notifyReplyAuthor: request.notifyReplyAuthor, operationKeyHash: request.operationKeyHash, permission, privacy: privacyProjection(), reply,
      requestButtons: { count: request.review.requestButtons.length, ingress }, schemaVersion: SCHEMA_VERSION, status: writeRequired ? "planned" : "already-current",
      target, warnings: [...request.review.warnings, "The completed proof covers the observed attachment identities, descriptions, sizes and layout. Remote bytes and local file availability may change."], writeRequired,
    })
    this.#mediaLocal(ctx, request, state, current)
    return { plan, state, current, files, signed, compiled }
  }

  async #mediaPlan(ctx: MediaContext, request: NormalizedComponentMediaMessageRequest): Promise<ComponentMediaMessagePlan> {
    await this.#mediaUnspent(ctx, request)
    return (await this.#mediaBuild(ctx, request)).plan
  }

  #mediaObserved(ctx: MediaContext, request: NormalizedComponentMediaMessageRequest, state: ComponentMessageState, message: DiscordMessage, id: string, current: MediaCurrent | null, mutation: boolean) {
    const scope = { applicationId: ctx.applicationId, botId: ctx.botId, guildId: state.guildId, channelId: request.channelId }
    const flags = this.#mediaEnvelope(message, scope, id)
    exactReplyReference(message, scope.channelId, scope.guildId, request.replyToMessageId)
    if (request.action === "create") {
      if (message.type !== (request.replyToMessageId === null ? DISCORD_MESSAGE_TYPES.default : DISCORD_MESSAGE_TYPES.reply)
        || flags !== DISCORD_MESSAGE_FLAGS.isComponentsV2 || message.pinned !== false || message.edited_timestamp !== null
        || (mutation || message.nonce !== undefined) && message.nonce !== componentMessageNonce(request.channelId, request.operationKey)) throw mediaUnavailable()
    } else if (id !== request.messageId || message.type !== DISCORD_MESSAGE_TYPES.default || message.referenced_message != null
      || current && (flags !== current.flags || message.pinned !== current.pinned || message.timestamp !== current.timestamp)) throw mediaUnavailable()
    const mentions = exactParsedUserMentionIds(message)
    if (stableString(mentions) !== stableString(expectedCreateParsedUserMentionIds(request, state.reply))) throw mediaUnavailable()
    const snapshot = snapshotComponentMediaResponse(message.components, message.attachments, request.channelId)
    return { snapshot, envelope: { flags, type: message.type, pinned: message.pinned, timestamp: message.timestamp, editedTimestamp: message.edited_timestamp, reference: referenceSnapshot(message), mentions } }
  }

  async #mediaVerify(ctx: MediaContext, request: NormalizedComponentMediaMessageRequest): Promise<ComponentMediaMessageVerificationResult> {
    const base: ComponentMediaMessageVerificationResult = {
      layoutFormat: COMPONENT_MEDIA_FORMAT, action: request.action, channelId: request.channelId, operationKeyHash: request.operationKeyHash, schemaVersion: SCHEMA_VERSION,
      activityId: null, guildId: null, messageId: null, planDigest: null, readbackMatched: false, reason: "operation-not-found", receiptStatus: null,
      requestMatched: false, status: "not-found", timestamp: null, url: null,
    }
    const blocked = (reason: ComponentMessageVerificationReason): ComponentMediaMessageVerificationResult => ({ ...base, status: "blocked", reason })
    let receipt: MediaReceipt
    try {
      const raw = await ctx.get("component-message", request.operationKeyHash)
      if (raw === undefined) return base
      receipt = captureComponentMediaMessageReceipt(raw)
    } catch { return blocked("receipt-target-mismatch") }
    if (receipt.applicationId !== ctx.applicationId || receipt.botId !== ctx.botId || receipt.channelId !== request.channelId
      || receipt.action !== request.action || receipt.operationKeyHash !== request.operationKeyHash || request.action === "edit" && request.messageId !== receipt.resourceId) return blocked("receipt-target-mismatch")
    if (!matchingDigest(mediaRequestIdentity(ctx.key, ctx.applicationId, ctx.botId, request), receipt.requestDigest)) return blocked("request-mismatch")
    if (receipt.status !== "completed") return blocked(receipt.status === "pending" ? "operation-pending" : receipt.status === "failed" ? "operation-failed" : "operation-uncertain")
    const id = receipt.resourceId
    if (!id) return blocked("receipt-target-mismatch")
    let readingMessage = false
    try {
      const { state } = await this.#mediaAuthority(ctx, request, "read")
      if (state.guildId !== receipt.guildId) return blocked("receipt-target-mismatch")
      readingMessage = true
      const message = await ctx.read.getComponentMediaMessage(request.channelId, id, ctx.options)
      readingMessage = false
      const { snapshot, envelope } = this.#mediaObserved(ctx, request, state, message, id, null, false)
      const scope = { applicationId: ctx.applicationId, botId: ctx.botId, channelId: request.channelId, guildId: state.guildId }
      if (!verifyComponentMediaSource(ctx.key, ctx.buttonKey, scope, id, snapshot, receipt) || !receipt.sourceProofDigest || !receipt.effectProofDigest
        || !matchingDigest(receipt.effectProofDigest, mediaEffectProof(ctx.key, receipt.sourceProofDigest, envelope))) throw mediaUnavailable()
      if (receipt.routeHash) {
        if (!ctx.sourceReader) throw mediaUnavailable()
        const verifier = createComponentMediaButtonVerifier(ctx.key, ctx.buttonKey, { getComponentMediaButtonSource: ctx.sourceReader })
        const source = await verifier.verifyMessage(scope, id, snapshot)
        if (!source || stableString(source) !== stableString(receipt)) throw mediaUnavailable()
      }
      const last = captureComponentMediaMessageReceipt(await ctx.get("component-message", request.operationKeyHash))
      if (stableString(last) !== stableString(receipt)) return blocked("receipt-target-mismatch")
      this.#mediaLocal(ctx, request, state, null, true)
      return { ...base, activityId: receipt.activityId, guildId: receipt.guildId, messageId: id, planDigest: receipt.planDigest,
        receiptStatus: receipt.status, timestamp: receipt.timestamp, reason: null, requestMatched: true, readbackMatched: true,
        status: "verified", url: discordMessageUrl(state.guildId, request.channelId, id) }
    } catch (error) {
      return { ...base, status: "drifted", reason: readingMessage && mediaStatus(error) === 404 ? "message-missing" : "message-state-mismatch" }
    }
  }

  #mediaNoWriteResult(request: NormalizedComponentMediaMessageRequest, plan: ComponentMediaMessagePlan): ComponentMediaMessageResult {
    if (plan.writeRequired || request.action !== "edit" || !request.messageId) throw mediaUnavailable()
    const base = { layoutFormat: COMPONENT_MEDIA_FORMAT, action: request.action, channelId: request.channelId, guildId: plan.channel.guildId,
      operationKeyHash: request.operationKeyHash, planDigest: plan.digest, schemaVersion: SCHEMA_VERSION } as const
    return { ...base, activityId: null, messageId: request.messageId, status: "already-current", readbackMatched: true, responseMatched: true,
      url: discordMessageUrl(base.guildId, base.channelId, request.messageId) }
  }

  #mediaMutation(request: NormalizedComponentMediaMessageRequest, fresh: MediaPrepared) {
    const common = { components: fresh.compiled, uploads: Object.freeze(fresh.files.uploads.map(upload => Object.freeze(upload))),
      allowedMentions: captureComponentMediaValue(discordAllowedMentions(request.notifyUserIds, request.notifyReplyAuthor)) }
    return request.action === "create"
      ? Object.freeze({ action: "create" as const, body: Object.freeze({ ...common, nonce: componentMessageNonce(request.channelId, request.operationKey),
          ...(request.replyToMessageId ? { reply: Object.freeze({ guildId: fresh.plan.guild.id, messageId: request.replyToMessageId }) } : {}) }) })
      : Object.freeze({ action: "edit" as const, body: Object.freeze({ ...common, retained: Object.freeze(fresh.files.files.flatMap(file => file.retainedId === null ? [] : [Object.freeze({ id: file.retainedId, filename: file.filename })])), flags: fresh.current!.flags }) })
  }

  async #mediaExecute(ctx: MediaContext, request: NormalizedComponentMediaMessageRequest, expectedDigest: string): Promise<ComponentMediaMessageResult> {
    if (typeof expectedDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) throw mediaUnavailable()
    const create = request.action === "create" ? mediaReadPort(mediaMethod(this.#client, "createComponentMediaMessage")) : null
    const edit = request.action === "edit" ? mediaReadPort(mediaMethod(this.#client, "editComponentMediaMessage")) : null
    const reserve = mediaReadPort(mediaMethod(this.#operationStore, "reserve"))
    const finish = mediaMethod(this.#operationStore, "finish")
    const ensureRoute = request.review.requestButtons.length ? mediaMethod(this.#operationStore, "ensureComponentMediaButtonRoute") : null
    const append = mediaMethod(this.#activityStore, "append")
    const limit = mediaMethod(this.#limiter, "reserve")
    const coordinate = this.#coordinator && mediaMethod(this.#coordinator, "run")
    await this.#mediaUnspent(ctx, request)
    const { plan } = await this.#mediaBuild(ctx, request)
    if (expectedDigest !== plan.digest) this.#mediaFailure(ctx, new ComponentMessagePlanChangedError(expectedDigest, plan.digest))
    if (!plan.writeRequired) return this.#mediaNoWriteResult(request, plan)
    const base = { layoutFormat: COMPONENT_MEDIA_FORMAT, action: request.action, channelId: request.channelId, guildId: plan.channel.guildId,
      operationKeyHash: request.operationKeyHash, planDigest: plan.digest, schemaVersion: SCHEMA_VERSION } as const
    if (!coordinate) throw mediaUnavailable()
    let entered = false
    let active = true
    let result: ComponentMediaMessageResult | undefined
    const targets = [writeResourceTarget("channel", request.channelId)]
    if (request.messageId) targets.push(writeResourceTarget("message", request.messageId))
    try {
      const returned = await coordinate({ kind: "component-message", operationKeyHash: request.operationKeyHash, planDigest: plan.digest, targets }, async () => {
        if (entered || !active) throw mediaUnavailable()
        entered = true
        await this.#mediaUnspent(ctx, request)
        const initial = await this.#mediaBuild(ctx, request)
        if (initial.plan.digest !== expectedDigest) this.#mediaFailure(ctx, new ComponentMessagePlanChangedError(expectedDigest, initial.plan.digest))
        const preflight = this.#mediaMutation(request, initial)
        assertComponentMediaNativeInput(request.channelId, preflight.action, preflight.body)
        limit(request.channelId)
        const activityId = this.#randomId()
        const pending = captureComponentMediaMessageReceipt({
          kind: "component-message", schemaVersion: 3, status: "pending", action: request.action, applicationId: ctx.applicationId,
          botId: ctx.botId, guildId: plan.channel.guildId, channelId: request.channelId, resourceId: request.messageId, timestamp: this.#mediaTime(),
          operationKeyHash: request.operationKeyHash, planDigest: plan.digest, requestDigest: plan.requestDigest, activityId, routeHash: initial.signed.routeHash,
          sourceProofDigest: null, effectProofDigest: null, verification: null, error: null,
        })
        captureNativeRequestOptions(ctx.options)
        if (!active) throw mediaUnavailable()
        const reservation = await reserve(pending)
        if (!reservation || Object.keys(reservation).length !== 2 || reservation.created !== true || stableString(captureComponentMediaMessageReceipt(reservation.receipt)) !== stableString(pending)) {
          this.#mediaFailure(ctx, new ComponentMessageOperationConflictError(Object.freeze({ status: "reservation-mismatch" })))
        }
        let ownershipLost = false
        const owned = async () => {
          try {
            const stored = captureComponentMediaMessageReceipt(await ctx.get("component-message", request.operationKeyHash))
            if (stableString(stored) !== stableString(pending)) throw mediaUnavailable()
          } catch { ownershipLost = true; throw mediaUnavailable() }
        }
        const checked = async () => { await owned(); if (!active) throw mediaUnavailable(); captureNativeRequestOptions(ctx.options) }
        const journal = (receipt: MediaReceipt) => append(activityEntry({
          request, plan, activityId, timestamp: receipt.timestamp, messageId: receipt.status === "pending" || receipt.status === "failed" ? null : receipt.resourceId, status: receipt.status,
          error: receipt.error, verification: receipt.verification,
        }))
        let dispatched = false, acknowledged = false, pendingAuditFailed = false
        let messageId = request.messageId
        let responseMatched: true | null = null, readbackMatched: true | null = null
        let completed: MediaReceipt
        try {
          await checked()
          try { await journal(pending) } catch { pendingAuditFailed = true; throw mediaUnavailable() }
          await checked()
          if (ensureRoute) { await ensureRoute(pending); await checked() }
          const staged = await this.#mediaBuild(ctx, request, checked)
          if (staged.plan.digest !== expectedDigest) throw mediaUnavailable()
          await checked()
          const fresh = await this.#mediaBuild(ctx, request, checked, staged.files)
          if (fresh.plan.digest !== expectedDigest) throw mediaUnavailable()
          const mutation = this.#mediaMutation(request, fresh)
          await checked()
          if (ensureRoute) { await ensureRoute(pending); await checked() }
          this.#mediaLocal(ctx, request, fresh.state, fresh.current)
          if (initial.plan.requestButtons.ingress && stableString(ctx.policy.assertNativeInteractionTargetAllowed(base.guildId, request.channelId)) !== stableString(initial.plan.requestButtons.ingress.authorizedUserIds)) throw mediaUnavailable()
          if (!active) throw mediaUnavailable()
          dispatched = true
          const raw = mutation.action === "create" ? await create!(request.channelId, mutation.body, ctx.options) : await edit!(request.channelId, request.messageId!, mutation.body, ctx.options)
          acknowledged = true
          if (request.action === "create") messageId = canonicalComponentMediaId(raw.id)
          if (!messageId) throw mediaUnavailable()
          const beforeIds = fresh.current?.view.attachments.map(row => row.id) ?? []
          const prove = (raw: DiscordMessage, mutation: boolean) => {
            const observed = this.#mediaObserved(ctx, request, fresh.state, raw, messageId!, fresh.current, mutation)
            const view = componentMediaResponseView(observed.snapshot)
            if (!expectedMediaInventory(fresh.files.files, beforeIds, view.attachments)) throw mediaUnavailable()
            const proof = componentMediaSourceProofDigest(ctx.key, ctx.buttonKey, pending, messageId!, fresh.signed.layout, observed.snapshot)
            return { proof, envelope: observed.envelope }
          }
          const response = prove(raw, true)
          responseMatched = true
          const readback = prove(await ctx.read.getComponentMediaMessage(request.channelId, messageId, ctx.options), false)
          if (stableString(response) !== stableString(readback)) throw mediaUnavailable()
          readbackMatched = true
          completed = captureComponentMediaMessageReceipt({ ...pending, status: "completed", resourceId: messageId, timestamp: this.#mediaTime(), verification: "match", sourceProofDigest: readback.proof, effectProofDigest: mediaEffectProof(ctx.key, readback.proof, readback.envelope) })
          await checked()
        } catch (error) {
          const statusCode = mediaStatus(error)
          let failureAt: string | null = null
          try { failureAt = this.#mediaTime() } catch { /* Preserve the pending operation when the clock is unavailable */ }
          try { await owned() } catch { /* Ownership loss forbids terminal writes */ }
          const definite = !dispatched || !acknowledged && statusCode !== null && statusCode < 500 && statusCode !== 408 && statusCode !== 429
          const status = !ownershipLost && definite ? "failed" : "uncertain"
          const errorCode = mediaErrorCode(error)
          if (status === "failed" && request.action === "create") messageId = null
          let operationRecordError: string | null = null, activityRecordError: string | null = null
          if (ownershipLost || !failureAt) operationRecordError = "ComponentMessageEvidenceError"
          else {
            const failure = captureComponentMediaMessageReceipt({ ...pending, status, resourceId: messageId, timestamp: failureAt, error: errorCode })
            try { await finish(failure) } catch { operationRecordError = "OperationStoreError" }
            try { await journal(failure) } catch { activityRecordError = "ActivityLogError" }
          }
          this.#mediaFailure(ctx, new ComponentMessageExecutionError("Discord component media execution did not complete", captureComponentMediaValue({
            ...base, activityId, status: pendingAuditFailed && status === "failed" ? "blocked-audit-failed" : status, messageId, responseMatched, readbackMatched, operationRecordError, activityRecordError, error: errorCode,
          })))
        }
        const verified: ComponentMediaMessageResult = { ...base, activityId, messageId: messageId!, status: "completed", responseMatched: true, readbackMatched: true,
          url: discordMessageUrl(base.guildId, request.channelId, messageId!) }
        try {
          await finish(completed)
          if (stableString(captureComponentMediaMessageReceipt(await ctx.get("component-message", request.operationKeyHash))) !== stableString(completed)) throw mediaUnavailable()
        } catch {
          let activityRecordError: string | null = null
          try {
            await journal({ ...pending, status: "uncertain", resourceId: messageId, timestamp: completed.timestamp, error: "OperationStoreError" })
          } catch { activityRecordError = "ActivityLogError" }
          this.#mediaFailure(ctx, new ComponentMessageExecutionError("Discord component media terminal receipt failed", captureComponentMediaValue({
            ...verified, status: "completed-operation-record-failed", operationRecordError: "OperationStoreError", activityRecordError,
          })))
        }
        try { await journal(completed) } catch {
          this.#mediaFailure(ctx, new ComponentMessageExecutionError("Discord component media terminal activity failed", captureComponentMediaValue({
            ...verified, status: "completed-audit-failed", activityRecordError: "ActivityLogError",
          })))
        }
        result = captureComponentMediaValue(verified)
        return result
      })
      if (!result || returned !== result) throw mediaUnavailable()
      return result
    } finally { active = false }
  }


  async #buildPlan(
    applicationId: string,
    botId: string,
    intent: ComponentMessageContentIntentStatus,
    request: NormalizedComponentMessageRequest,
    options: RequestOptions,
  ): Promise<BuiltComponentMessagePlan> {
    assertPositiveSnowflake(applicationId, "Discord connector application ID")
    this.#policy.assertComponentLinkOrigins(request.review.linkOrigins)
    const state = await this.#state(applicationId, botId, intent, request, options)
    let requestButtonIngress: ComponentMessageRequestButtonIngress | null = null
    if (componentLayoutHasRequestButtons(request.components)) {
      const authorizedUserIds = this.#policy.assertNativeInteractionTargetAllowed(
        state.guildId,
        request.channelId,
      )
      if (!this.#requestButtonReadiness) {
        throw evidenceError(
          "Discord request-button publication requires a paired native Interaction broker",
        )
      }
      requestButtonIngress = exactRequestButtonIngress(
        await this.#requestButtonReadiness(state.guildId),
        state.guildId,
        authorizedUserIds,
      )
    }
    const writeRequired = request.action === "create"
      || state.current === null
      || !componentLayoutsEqual(state.current.layout, request.components)
      || state.current.parsedUserMentionIds.length > 0
      || request.notifyUserIds.length > 0
    const status = writeRequired ? "planned" : "already-current"
    const privacy = privacyProjection()
    const permission = permissionEvidence(state.permission, state.channel)
    const warnings = [
      ...request.review.warnings,
      ...(state.permission.administrator
        ? ["Discord connector bot has ADMINISTRATOR; replace it with the exact channel permissions listed in this plan"]
        : []),
      ...(request.action === "edit"
        ? ["Editing preserves the target message's irreversible V2 flag and observed non-layout identity"]
        : ["Create uses a deterministic Discord nonce, but its reviewed operation key remains one-shot"]),
      ...(writeRequired
        ? [
            "Execution sends one non-retried Discord mutation and performs an exact fresh readback",
            "The operation key cannot be reused after reservation, including after an uncertain outcome",
          ]
        : ["The exact notification-free edit is a record-free no-op that does not reserve the operation key"]),
      ...(requestButtonIngress === null
        ? []
        : [
            "Each request Button creates only a private bounded broker request after fresh authenticated source-message validation",
            "Request Buttons grant no write or administration authority and accept clicks only from the exact configured user scope",
          ]),
      "Durable records omit component text, component trees, link destinations, request-button IDs and routes, notification IDs, raw payloads, and the raw operation key",
    ]
    const currentSnapshot = state.current === null
      ? null
      : {
          editedTimestamp: state.current.editedTimestamp,
          flags: state.current.flags,
          layout: state.current.layout,
          messageId: state.current.message.id,
          parsedUserMentionIds: state.current.parsedUserMentionIds,
          pinned: state.current.pinned,
          requestButtonCount: state.current.requestButtonCount,
          requestButtonRouteHash: state.current.requestButtonRouteHash,
          reference: referenceSnapshot(state.current.message),
          timestamp: state.current.timestamp,
          type: state.current.message.type,
        }
    const digest = reviewedPlanDigest(this.#planKey, {
      action: request.action,
      applicationId,
      botId,
      botMemberRoleIds: [...state.botMember.roles].sort(),
      channel: channelSnapshot(state.channel),
      current: currentSnapshot,
      domain: "guildcontrol-component-message-plan.v1",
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
      requestButtons: {
        count: request.review.counts.requestButtons,
        ingress: requestButtonIngress,
      },
      request: {
        action: request.action,
        channelId: request.channelId,
        components: request.components,
        messageId: request.messageId,
        notifyReplyAuthor: request.notifyReplyAuthor,
        notifyUserIds: request.notifyUserIds,
        operationKeyHash: request.operationKeyHash,
        replyToMessageId: request.replyToMessageId,
      },
      roles: roleSnapshot(state.roles),
      warnings,
      writeRequired,
    })
    const plan: ComponentMessagePlan = {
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
            layout: state.current.layout,
            messageId: state.current.message.id,
            parsedUserMentionIds: state.current.parsedUserMentionIds,
            pinned: state.current.pinned,
            preview: reviewComponentLayout(state.current.layout, []).preview,
            requestButtonCount: state.current.requestButtonCount,
            requestButtonRouteHash: state.current.requestButtonRouteHash,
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
      requestButtons: {
        count: request.review.counts.requestButtons,
        ingress: requestButtonIngress,
      },
      schemaVersion: SCHEMA_VERSION,
      status,
      target: {
        counts: request.review.counts,
        layout: request.components,
        linkOrigins: request.review.linkOrigins,
        linkUrls: request.review.linkUrls,
        messageId: request.messageId,
        preview: request.review.preview,
        suppressedUserMentionIds: request.review.suppressedUserMentionIds,
        textCharacters: request.review.textCharacters,
      },
      warnings,
      writeRequired,
    }
    return { plan, state }
  }

  plan(applicationId: string, botId: string, intent: ComponentMessageContentIntentStatus, request: ComponentMediaMessageRequest, options?: RequestOptions): Promise<ComponentMediaMessagePlan>
  plan(applicationId: string, botId: string, intent: ComponentMessageContentIntentStatus, request: ComponentMessageRequest, options?: RequestOptions): Promise<ComponentMessagePlan>
  plan(applicationId: string, botId: string, intent: ComponentMessageContentIntentStatus, request: ComponentMessageRequest | ComponentMediaMessageRequest, options?: RequestOptions): Promise<ComponentMessagePlan | ComponentMediaMessagePlan>
  plan(
    applicationId: string,
    botId: string,
    intent: ComponentMessageContentIntentStatus,
    request: ComponentMessageRequest | ComponentMediaMessageRequest,
    options: RequestOptions = {},
  ): Promise<ComponentMessagePlan | ComponentMediaMessagePlan> {
    if (hasComponentMediaSelection(request)) {
      const normalized = normalizeComponentMediaMessageRequest(request)
      const context = this.#mediaContext(applicationId, botId, intent, options)
      return this.#mediaBoundary(context, () => this.#mediaPlan(context, normalized))
    }
    return this.#buildPlan(
      applicationId,
      botId,
      intent,
      normalizeComponentMessageRequest(request as ComponentMessageRequest),
      options,
    ).then(({ plan }) => plan)
  }

  verify(applicationId: string, botId: string, intent: ComponentMessageContentIntentStatus, request: ComponentMediaMessageRequest, options?: RequestOptions): Promise<ComponentMediaMessageVerificationResult>
  verify(applicationId: string, botId: string, intent: ComponentMessageContentIntentStatus, request: ComponentMessageRequest, options?: RequestOptions): Promise<ComponentMessageVerificationResult>
  verify(applicationId: string, botId: string, intent: ComponentMessageContentIntentStatus, request: ComponentMessageRequest | ComponentMediaMessageRequest, options?: RequestOptions): Promise<ComponentMessageVerificationResult | ComponentMediaMessageVerificationResult>
  async verify(
    applicationId: string,
    botId: string,
    intent: ComponentMessageContentIntentStatus,
    request: ComponentMessageRequest | ComponentMediaMessageRequest,
    options: RequestOptions = {},
  ): Promise<ComponentMessageVerificationResult | ComponentMediaMessageVerificationResult> {
    if (hasComponentMediaSelection(request)) {
      const normalized = normalizeComponentMediaMessageRequest(request)
      const context = this.#mediaContext(applicationId, botId, intent, options)
      return this.#mediaBoundary(context, () => this.#mediaVerify(context, normalized))
    }
    const normalized = normalizeComponentMessageRequest(request as ComponentMessageRequest)
    this.#policy.assertComponentLinkOrigins(normalized.review.linkOrigins)
    if (intent !== "enabled") {
      throw evidenceError(
        "Discord component-message verification requires confirmed Message Content intent",
      )
    }
    const requestDigest = componentMessageRequestDigest(
      this.#verificationKey,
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
    const receipt = await this.#operationStore.get(
      "component-message",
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
    if (receipt.kind !== "component-message") {
      throw evidenceError("Discord returned a mismatched component-message operation receipt")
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
        receiptStatus: receipt.schemaVersion === 3 ? null : receipt.status,
        requestMatched: false,
        status: "blocked",
        timestamp: null,
        url: null,
      }
    }
    if (receipt.status !== "completed") {
      const reason: ComponentMessageVerificationReason = receipt.status === "pending"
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
      applicationId,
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

    const completedRequestButtonVerification = requestButtonVerification(
      this.#requestButtonKey,
      applicationId,
      botId,
      normalized.channelId,
      state.guildId,
      normalized.operationKeyHash,
    )

    try {
      const rawMessage = await this.#client.getMessage(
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
          completedRequestButtonVerification,
        )
      } else {
        const current = exactExistingMessage(
          rawMessage,
          botId,
          normalized.channelId,
          state.guildId,
          messageId,
          completedRequestButtonVerification,
        )
        if (
          !componentLayoutsEqual(current.layout, normalized.components)
          || JSON.stringify(current.parsedUserMentionIds)
            !== JSON.stringify(normalized.notifyUserIds)
        ) {
          throw evidenceError(
            "Discord component-message verification found changed layout or mention state",
          )
        }
      }
    } catch (error) {
      if (
        error instanceof ComponentMessageEvidenceError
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

  async executeMediaNoWrite(applicationId: string, botId: string, intent: ComponentMessageContentIntentStatus, input: ComponentMediaMessageRequest, expectedDigest: string, options: RequestOptions = {}): Promise<ComponentMediaMessageResult> {
    const request = normalizeComponentMediaMessageRequest(input)
    if (request.action !== "edit" || typeof expectedDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) throw mediaUnavailable()
    const ctx = this.#mediaContext(applicationId, botId, intent, options)
    return this.#mediaBoundary(ctx, async () => {
      await this.#mediaUnspent(ctx, request)
      const { plan, state, current } = await this.#mediaBuild(ctx, request)
      if (plan.digest !== expectedDigest) this.#mediaFailure(ctx, new ComponentMessagePlanChangedError(expectedDigest, plan.digest))
      const result = this.#mediaNoWriteResult(request, plan)
      await this.#mediaUnspent(ctx, request)
      this.#mediaLocal(ctx, request, state, current)
      return result
    })
  }

  execute(applicationId: string, botId: string, intent: ComponentMessageContentIntentStatus, request: ComponentMediaMessageRequest, expectedDigest: string, options?: RequestOptions): Promise<ComponentMediaMessageResult>
  execute(applicationId: string, botId: string, intent: ComponentMessageContentIntentStatus, request: ComponentMessageRequest, expectedDigest: string, options?: RequestOptions): Promise<ComponentMessageResult>
  execute(applicationId: string, botId: string, intent: ComponentMessageContentIntentStatus, request: ComponentMessageRequest | ComponentMediaMessageRequest, expectedDigest: string, options?: RequestOptions): Promise<ComponentMessageResult | ComponentMediaMessageResult>
  async execute(
    applicationId: string,
    botId: string,
    intent: ComponentMessageContentIntentStatus,
    request: ComponentMessageRequest | ComponentMediaMessageRequest,
    expectedDigest: string,
    options: RequestOptions = {},
  ): Promise<ComponentMessageResult | ComponentMediaMessageResult> {
    if (hasComponentMediaSelection(request)) {
      const normalized = normalizeComponentMediaMessageRequest(request)
      const context = this.#mediaContext(applicationId, botId, intent, options)
      return this.#mediaBoundary(context, () => this.#mediaExecute(context, normalized, expectedDigest))
    }
    const normalized = normalizeComponentMessageRequest(request as ComponentMessageRequest)
    const requestDigest = componentMessageRequestDigest(
      this.#verificationKey,
      applicationId,
      botId,
      normalized,
    )
    if (!REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) {
      throw new RangeError("Discord component-message plan digest is invalid")
    }
    let built: BuiltComponentMessagePlan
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
        error instanceof ComponentMessageEvidenceError
        || error instanceof DiscordApiError && error.status === 404
      ) {
        throw new ComponentMessagePlanChangedError(expectedDigest, STATE_UNAVAILABLE)
      }
      throw error
    }
    const { plan, state } = built
    if (plan.digest !== expectedDigest) {
      throw new ComponentMessagePlanChangedError(expectedDigest, plan.digest)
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
    const reservation = await this.#operationStore.reserve(operationReceipt({
      activityId,
      plan,
      requestDigest,
      request: normalized,
      status: "pending",
      timestamp: this.#clock().toISOString(),
    }))
    if (!reservation.created) {
      throw new ComponentMessageOperationConflictError(receiptView(reservation.receipt))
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
        await this.#operationStore.finish(operationReceipt({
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
      throw new ComponentMessageExecutionError(
        "Discord component message was blocked because pending activity could not be recorded",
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
    const completedRequestButtonVerification = requestButtonVerification(
      this.#requestButtonKey,
      applicationId,
      botId,
      normalized.channelId,
      state.guildId,
      normalized.operationKeyHash,
    )
    try {
      let response: ExistingComponentMessage
      if (normalized.action === "create") {
        const created = await this.#client.createComponentMessage(
          normalized.channelId,
          createInput(
            applicationId,
            botId,
            this.#requestButtonKey,
            normalized,
            state.guildId,
          ),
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
          completedRequestButtonVerification,
        )
      } else {
        if (!state.current || !normalized.messageId) {
          throw evidenceError("Discord component-message edit state is unavailable")
        }
        const edited = await this.#client.editComponentMessage(
          normalized.channelId,
          normalized.messageId,
          editInput(
            applicationId,
            botId,
            this.#requestButtonKey,
            normalized,
            state.current,
            state.guildId,
          ),
          options,
        )
        mutationResolved = true
        response = exactEditedMessage(
          edited,
          botId,
          normalized,
          state.guildId,
          state.current,
          completedRequestButtonVerification,
        )
      }
      responseMatched = true
      if (!messageId) {
        throw evidenceError("Discord component-message response omitted its exact message ID")
      }
      const rawReadback = await this.#client.getMessage(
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
            completedRequestButtonVerification,
          )
        : exactEditedMessage(
            rawReadback,
            botId,
            normalized,
            state.guildId,
            state.current as ExistingComponentMessage,
            completedRequestButtonVerification,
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
        await this.#operationStore.finish(operationReceipt({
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
      throw new ComponentMessageExecutionError(
        "Discord component message did not complete with exact response and readback state",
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
      throw new ComponentMessageExecutionError(
        "Discord component message completed without an exact message ID",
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
    const result: ComponentMessageResult = {
      ...baseResult,
      activityId,
      messageId,
      readbackMatched: true,
      responseMatched: true,
      status: "completed",
      url: discordMessageUrl(state.guildId, normalized.channelId, messageId),
    }
    try {
      await this.#operationStore.finish(operationReceipt({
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
      throw new ComponentMessageExecutionError(
        "Discord component message completed but the operation receipt failed",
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
      throw new ComponentMessageExecutionError(
        "Discord component message completed but the final activity record failed",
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
