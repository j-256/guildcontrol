import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto"
import { AsyncLocalStorage } from "node:async_hooks"
import { basename, isAbsolute } from "node:path"
import { isDeepStrictEqual, types as utilTypes } from "node:util"

import {
  compileNormalizedEmbedLayout,
  embedLayoutsEqual,
  embedLayoutText,
  normalizeEmbedLayout,
  parseDiscordEmbedResponse,
  type EmbedLayoutInput,
  type NormalizedEmbedLayout,
} from "./embed-layout.js"
import {
  captureDirectRichEmbedValue, normalizeDirectRichEmbedLayout, DIRECT_RICH_EMBED_LIMITS,
  compileNormalizedDirectRichEmbedLayout, reviewDirectRichEmbedLayout,
  snapshotDirectRichEmbedResponse, directRichEmbedResponseView,
  directRichEmbedResponseWitness, matchDirectRichEmbedResponse,
  type DirectRichEmbedInput, type NormalizedDirectRichEmbedLayout,
  type DirectRichEmbedResponseView, type DirectRichEmbedResponseSnapshot,
} from "./direct-rich-embed.js"
import {
  DIRECT_RUNTIME_EMBED_LAYOUT_VERSION, normalizeDirectRuntimeEmbedLayout,
  reviewDirectRuntimeEmbedLayout, resolveDirectRuntimeEmbedLayout,
  candidateDirectRuntimeEmbedLayout, matchDirectRuntimeEmbedResponse,
  type DirectRuntimeEmbedInput, type NormalizedDirectRuntimeEmbedLayout,
} from "./direct-runtime-embed.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"

import type {
  ActivityStore,
  DirectMessageActivity,
  DirectMessageActivityStatus,
} from "./activity-log.js"
import {
  AttachmentFileError,
  readDirectAttachmentFileSnapshot,
  type AttachmentFileReview,
  type AttachmentFileSnapshot,
} from "./attachment-file.js"
import {
  compileComponentLayout,
  componentLayoutHasRequestButtons,
  componentLayoutsEqual,
  parseDiscordComponentLayout,
  reviewComponentLayout,
  type ComponentLayoutInput,
  type NormalizedComponentLayout,
} from "./component-layout.js"
import {
  CONNECTOR_LIMITS,
  DISCORD_LIMITS,
  DISCORD_MESSAGE_FLAGS,
  DISCORD_MESSAGE_REFERENCE_TYPES,
  DISCORD_MESSAGE_TYPES,
  DISCORD_SNOWFLAKE_MAX,
  DISCORD_SNOWFLAKE_PATTERN,
  SCHEMA_VERSION,
} from "./constants.js"
import type {
  DiscordClient,
  DiscordDirectMessageChannelEvidence,
  DiscordDirectMessageUserEvidence,
} from "./discord-client.js"
import {
  PolicyError,
  InteractionRateLimitError,
  WriteCoordinationConflictError,
  WriteCoordinationQuarantinedError,
  WriteCoordinationStateError,
  DirectMessageEvidenceError,
  DirectMessageExecutionError,
  DirectMessageOperationConflictError,
  DirectMessagePlanChangedError,
  DiscordApiError,
} from "./errors.js"
import { InteractionLimiter } from "./interaction-limiter.js"
import { assertDiscordMessageContent } from "./message-safety.js"
import {
  type DirectMessageAction,
  type DirectMessageFormat,
  type DirectMessageOperationReceipt,
  type DirectMessageOperationStore,
  type DirectMessageReceiptStage,
  type OperationStore,
  operationKeyHash,
} from "./operation-store.js"
import type { ScopePolicy } from "./policy.js"
import {
  createReviewedPlanKey,
  REVIEWED_PLAN_DIGEST_PATTERN,
  reviewedPlanDigest,
} from "./reviewed-plan.js"
import type {
  DiscordApplication,
  DiscordMessage,
  DiscordUser,
  RequestOptions,
} from "./types.js"
import {
  writeResourceTarget,
  type WriteCoordinator,
} from "./write-coordination.js"

export type DirectMessageChangeRequest =
  | DirectMessageDeleteRequest
  | DirectMessageEditRequest
  | DirectMessageReplyRequest
  | DirectMessageSendRequest

interface DirectMessageRequestBase {
  action: DirectMessageAction
  operationKey: string
  recipientId: string
  reviewReason: string
}

export interface DirectMessageTextBody {
  content: string
  kind: "text"
}

export interface DirectMessageComponentBody {
  components: readonly ComponentLayoutInput[]
  kind: "components-v2"
}

export interface DirectMessageAttachmentBody {
  content?: string
  description?: string
  filePath: string
  filename?: string
  kind: "attachment"
}

export interface DirectMessageEmbedBody {
  kind: "embeds"
  embeds: readonly EmbedLayoutInput[]
  content?: string
}

export interface DirectMessageRichEmbedBody {
  kind: "rich-embeds"
  embeds: readonly DirectRichEmbedInput[]
  content?: string
}

export interface DirectMessageTimedEmbedBody {
  kind: "timed-embed"
  timestampMode: "execution-now"
  embed: DirectRuntimeEmbedInput
  content?: string
}

export interface DirectMessageEmbedCaptionBody {
  kind: "embed-caption"
  content: string
}

export type DirectMessageReplyBody =
  | DirectMessageAttachmentBody
  | DirectMessageComponentBody
  | DirectMessageTextBody

export type DirectMessageBody =
  | DirectMessageTimedEmbedBody
  | DirectMessageRichEmbedBody
  | DirectMessageEmbedBody
  | DirectMessageAttachmentBody
  | DirectMessageComponentBody
  | DirectMessageTextBody

export type DirectMessageEditableBody =
  | DirectMessageTimedEmbedBody
  | DirectMessageEmbedCaptionBody
  | DirectMessageRichEmbedBody
  | DirectMessageEmbedBody
  | DirectMessageComponentBody
  | DirectMessageTextBody

export interface DirectMessageSendRequest extends DirectMessageRequestBase {
  acknowledgeExpectedRecipientContact: true
  action: "send"
  message: DirectMessageBody
}

export interface DirectMessageReplyRequest extends DirectMessageRequestBase {
  acknowledgeExpectedRecipientContact: true
  action: "reply"
  channelId: string
  message: DirectMessageReplyBody
  replyToMessageId: string
}

export interface DirectMessageEditRequest extends DirectMessageRequestBase {
  action: "edit"
  channelId: string
  message: DirectMessageEditableBody
  messageId: string
}

export interface DirectMessageDeleteRequest extends DirectMessageRequestBase {
  acknowledgeIrreversibleDeletion: true
  action: "delete"
  channelId: string
  messageId: string
}

export type NormalizedDirectMessageChangeRequest =
  | NormalizedDirectMessageDeleteRequest
  | NormalizedDirectMessageEditRequest
  | NormalizedDirectMessageReplyRequest
  | NormalizedDirectMessageSendRequest

interface NormalizedDirectMessageRequestBase {
  action: DirectMessageAction
  operationKeyHash: string
  recipientId: string
  reviewReason: string
}

export interface NormalizedDirectMessageTextBody {
  content: string
  kind: "text"
}

export interface NormalizedDirectMessageComponentBody {
  components: NormalizedComponentLayout
  kind: "components-v2"
}

export interface NormalizedDirectMessageAttachmentBody {
  content: string | null
  description: string | null
  filePath: string
  filename: string
  kind: "attachment"
}

export interface NormalizedDirectMessageEmbedBody {
  kind: "embeds"
  embeds: NormalizedEmbedLayout
  content: string | null
  contentMode: "preserve" | "replace"
}

export interface NormalizedDirectMessageRichEmbedBody {
  kind: "rich-embeds"
  layout: NormalizedDirectRichEmbedLayout
  content: string | null
  contentMode: "preserve" | "replace"
}

export interface NormalizedDirectMessageTimedEmbedBody {
  kind: "timed-embed"
  timestampMode: "execution-now"
  embed: NormalizedDirectRuntimeEmbedLayout["embed"]
  content: string | null
  contentMode: "preserve" | "replace"
}

export interface NormalizedDirectMessageEmbedCaptionBody {
  kind: "embed-caption"
  content: string
}

type NormalizedDirectMessageReviewBody = NormalizedDirectMessageBody | NormalizedDirectMessageEmbedCaptionBody

export type NormalizedDirectMessageReplyBody =
  | NormalizedDirectMessageAttachmentBody
  | NormalizedDirectMessageComponentBody
  | NormalizedDirectMessageTextBody

export type NormalizedDirectMessageBody =
  | NormalizedDirectMessageTimedEmbedBody
  | NormalizedDirectMessageRichEmbedBody
  | NormalizedDirectMessageEmbedBody
  | NormalizedDirectMessageAttachmentBody
  | NormalizedDirectMessageComponentBody
  | NormalizedDirectMessageTextBody

export type NormalizedDirectMessageEditableBody =
  | NormalizedDirectMessageTimedEmbedBody
  | NormalizedDirectMessageEmbedCaptionBody
  | NormalizedDirectMessageRichEmbedBody
  | NormalizedDirectMessageEmbedBody
  | NormalizedDirectMessageComponentBody
  | NormalizedDirectMessageTextBody

export interface NormalizedDirectMessageSendRequest
  extends NormalizedDirectMessageRequestBase {
  acknowledgeExpectedRecipientContact: true
  action: "send"
  message: NormalizedDirectMessageBody
}

export interface NormalizedDirectMessageReplyRequest
  extends NormalizedDirectMessageRequestBase {
  acknowledgeExpectedRecipientContact: true
  action: "reply"
  channelId: string
  message: NormalizedDirectMessageReplyBody
  replyToMessageId: string
}

export interface NormalizedDirectMessageEditRequest
  extends NormalizedDirectMessageRequestBase {
  action: "edit"
  channelId: string
  message: NormalizedDirectMessageEditableBody
  messageId: string
}

export interface NormalizedDirectMessageDeleteRequest
  extends NormalizedDirectMessageRequestBase {
  acknowledgeIrreversibleDeletion: true
  action: "delete"
  channelId: string
  messageId: string
}

export type DirectMessageType =
  | "chat-input-command"
  | "context-menu-command"
  | "default"
  | "reply"

export type DirectMessagePresentation =
  | "rich-embeds"
  | "static-embeds"
  | "single-attachment"
  | "static-components-v2"
  | "text"
  | "unsupported-rich"

export interface DirectMessageView {
  attachment: {
    description: string | null
    filename: string
    id: string
    sizeBytes: number
  } | null
  attachmentCount: number
  author: "connector" | "recipient"
  authorId: string
  channelId: string
  componentCount: number
  componentLayout: NormalizedComponentLayout | null
  componentPreview: string | null
  content: string
  editedTimestamp: string | null
  embedCount: number
  richEmbed?: DirectRichEmbedResponseView
  embedLayout?: NormalizedEmbedLayout | null
  flags: number
  id: string
  mentionEveryone: boolean
  mentionedRoleCount: number
  mentionedUserCount: number
  pinned: boolean
  presentation: DirectMessagePresentation
  reactionCount: number
  replyToMessageId: string | null
  stickerCount: number
  timestamp: string
  type: DirectMessageType
}

export interface DirectMessagePage {
  channelId: string
  messages: DirectMessageView[]
  nextBeforeMessageId: string | null
  recipientId: string
  schemaVersion: number
}

export interface DirectMessagePlan {
  action: DirectMessageAction
  applicationId: string
  botId: string
  channel: {
    exactOneToOne: true
    id: string
    unknownFieldCount: number
  } | null
  createdAt: string
  current: DirectMessageView | null
  desired: {
    linkOrigins: string[]
    linkUrls: string[]
    message: NormalizedDirectMessageReviewBody | null
    preview: string | null
    replyToMessageId: string | null
  }
  digest: string
  effect: "change" | "none"
  file: (AttachmentFileReview & {
    description: string | null
    filename: string
    maxBytes: number
  }) | null
  mentionPolicy: {
    parse: readonly []
    repliedUser: false
    roles: readonly []
    users: readonly []
  }
  operationKeyHash: string
  privacy: {
    omittedFields: readonly [
      "attachment-bytes",
      "attachment-urls",
      "avatars",
      "generated-component-ids",
      "local-file-paths",
      "profile-names",
      "raw-discord-objects",
      "raw-operation-key",
    ]
    persistence: "content-free-records-only"
  }
  rateLimit: {
    globalWritesPerMinute: number
    minimumRecipientIntervalMs: number
  }
  recipient: {
    bot: false
    eligible: true
    id: string
    system: false
    unknownFieldCount: number
  }
  reviewReason: string
  risks: string[]
  schemaVersion: number
  status: "already-current" | "planned"
  warnings: string[]
  writeRequired: boolean
}

export type DirectMessageVerificationReason =
  | "message-drifted"
  | "operation-failed"
  | "operation-not-found"
  | "operation-pending"
  | "operation-uncertain"
  | "receipt-target-mismatch"
  | "request-mismatch"
  | "verified"

export interface DirectMessageVerificationResult {
  action: DirectMessageAction
  activityId: string | null
  channelId: string | null
  messageId: string | null
  operationKeyHash: string
  planDigest: string | null
  readbackMatched: boolean
  reason: DirectMessageVerificationReason
  receiptStage: DirectMessageReceiptStage | null
  receiptStatus: DirectMessageOperationReceipt["status"] | null
  recipientId: string
  requestMatched: boolean
  schemaVersion: number
  status: "blocked" | "drifted" | "not-found" | "verified"
  timestamp: string | null
}

export interface DirectMessageChangeResult {
  action: DirectMessageAction
  activityId: string | null
  channelId: string | null
  messageId: string | null
  operationKeyHash: string
  planDigest: string
  recipientId: string
  recovered: boolean
  schemaVersion: number
  status: "already-current" | "completed"
}

export interface DirectMessageServiceClient {
  editDirectEmbedCaptionMessage?: DiscordClient["editDirectEmbedCaptionMessage"]
  createDirectRichEmbedMessage?: DiscordClient["createDirectRichEmbedMessage"]
  editDirectRichEmbedMessage?: DiscordClient["editDirectRichEmbedMessage"]
  createDirectEmbedMessage?: DiscordClient["createDirectEmbedMessage"]
  editDirectEmbedMessage?: DiscordClient["editDirectEmbedMessage"]
  createDirectAttachmentMessage: DiscordClient["createDirectAttachmentMessage"]
  createDirectMessage: DiscordClient["createDirectMessage"]
  createDirectComponentMessage: DiscordClient["createDirectComponentMessage"]
  createDirectMessageChannel: DiscordClient["createDirectMessageChannel"]
  deleteDirectMessage: DiscordClient["deleteDirectMessage"]
  editDirectMessage: DiscordClient["editDirectMessage"]
  editDirectComponentMessage: DiscordClient["editDirectComponentMessage"]
  getCurrentApplication: DiscordClient["getCurrentApplication"]
  getCurrentUser: DiscordClient["getCurrentUser"]
  getDirectMessage: DiscordClient["getDirectMessage"]
  getDirectMessageChannel: DiscordClient["getDirectMessageChannel"]
  getDirectMessageUser: DiscordClient["getDirectMessageUser"]
  listDirectMessages: DiscordClient["listDirectMessages"]
}

export interface DirectMessageServiceOptions {
  activityStore: ActivityStore
  attachmentMaxBytes?: number
  attachmentRoots?: readonly string[]
  client: DirectMessageServiceClient
  clock?: () => Date
  limiter?: InteractionLimiter
  operationStore: OperationStore
  planKey?: Uint8Array
  policy: ScopePolicy
  randomId?: () => string
  verificationKey: Uint8Array
  writeCoordinator: WriteCoordinator
}

interface PlanEvidence {
  channel: DiscordDirectMessageChannelEvidence | null
  current: DirectMessageView | null
  file: AttachmentFileSnapshot | null
  recipient: DiscordDirectMessageUserEvidence
}

const REVIEW_REASON_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const MESSAGE_CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u
const ATTACHMENT_DESCRIPTION_CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u
const ATTACHMENT_FILENAME_CONTROL_OR_SEPARATOR_PATTERN = /[\\/\u0000-\u001F\u007F]/u
const STATIC_DM_MESSAGE_ABSENCE = Object.freeze({ httpStatus: 404, discordCode: 10008 })
const RICH_PROTOTYPE_LIMIT = 16
const TIMED_STAGE_DOMAIN = "guildcontrol-direct-message-runtime-embed-stage.v1"
const CAPTION_STAGE_DOMAIN = "guildcontrol-direct-message-embed-caption-stage.v1"
const RICH_STAGE_DOMAIN = "guildcontrol-direct-message-rich-embed-stage.v1"
const RICH_COORDINATION_CLAIM_PATTERN = /^claim_[a-f0-9]{32}$/
const SUPPORTED_DELETE_EVIDENCE_ERROR = "Discord direct-message deletion requires an exact supported connector-authored message"
const RICH_WIRE_BYTE_ERROR = "Rich embed DM complete request exceeds its local byte bound"
const RICH_SAFE_EVIDENCE_MESSAGES = new Set([SUPPORTED_DELETE_EVIDENCE_ERROR,RICH_WIRE_BYTE_ERROR])
const DISCORD_MESSAGE_FLAGS_MAX = 0xFFFF_FFFF
const SUPPORTED_MESSAGE_TYPES: Readonly<Record<number, DirectMessageType>> = Object.freeze({
  [DISCORD_MESSAGE_TYPES.chatInputCommand]: "chat-input-command",
  [DISCORD_MESSAGE_TYPES.contextMenuCommand]: "context-menu-command",
  [DISCORD_MESSAGE_TYPES.default]: "default",
  [DISCORD_MESSAGE_TYPES.reply]: "reply",
})
const PRIVACY = Object.freeze({
  omittedFields: Object.freeze([
    "attachment-bytes",
    "attachment-urls",
    "avatars",
    "generated-component-ids",
    "local-file-paths",
    "profile-names",
    "raw-discord-objects",
    "raw-operation-key",
  ] as const),
  persistence: "content-free-records-only" as const,
})
const MENTION_POLICY = Object.freeze({
  parse: Object.freeze([]) as readonly [],
  repliedUser: false as const,
  roles: Object.freeze([]) as readonly [],
  users: Object.freeze([]) as readonly [],
})
const UNAVAILABLE_PLAN_DIGEST =
  "hmac-sha256:0000000000000000000000000000000000000000000000000000000000000000"

function exactKeys(
  record: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(record).sort()
  const normalized = [...expected].sort()
  return actual.length === normalized.length
    && actual.every((key, index) => key === normalized[index])
}

function exactOptionalKeys(
  record: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
): boolean {
  const allowed = new Set([...required, ...optional])
  return required.every((key) => Object.hasOwn(record, key))
    && Object.keys(record).every((key) => allowed.has(key))
}

function assertSnowflake(value: unknown, name: string): asserts value is string {
  if (
    typeof value !== "string"
    || !DISCORD_SNOWFLAKE_PATTERN.test(value)
    || BigInt(value) < 1n
    || BigInt(value) > DISCORD_SNOWFLAKE_MAX
  ) {
    throw new RangeError(`${name} must be a positive Discord snowflake ID`)
  }
}

function assertValidUnicode(value: string, name: string): void {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0xD800 || code > 0xDFFF) continue
    const next = value.charCodeAt(index + 1)
    if (code <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) {
      index += 1
      continue
    }
    throw new RangeError(`${name} contains invalid Unicode`)
  }
}

function normalizeReviewReason(value: unknown): string {
  if (
    typeof value !== "string"
    || value.length < 1
    || value.length > CONNECTOR_LIMITS.directMessageReviewReasonCharacters
    || value.trim() !== value
    || REVIEW_REASON_CONTROL_PATTERN.test(value)
  ) {
    throw new RangeError(
      `Discord direct-message review reason must contain 1-${CONNECTOR_LIMITS.directMessageReviewReasonCharacters} trimmed characters without controls`,
    )
  }
  assertValidUnicode(value, "Discord direct-message review reason")
  return value
}

function normalizeBase(record: Record<string, unknown>) {
  assertSnowflake(record.recipientId, "Discord direct-message recipient ID")
  return {
    operationKeyHash: operationKeyHash(record.operationKey as string),
    recipientId: record.recipientId,
    reviewReason: normalizeReviewReason(record.reviewReason),
  }
}

function normalizedAttachmentFilename(
  filePath: string,
  value: unknown,
): string {
  const filename = value === undefined ? basename(filePath) : value
  if (
    typeof filename !== "string"
    || filename.length < 1
    || filename.length > DISCORD_LIMITS.attachmentFilenameCharacters
    || filename.trim() !== filename
    || filename === "."
    || filename === ".."
    || ATTACHMENT_FILENAME_CONTROL_OR_SEPARATOR_PATTERN.test(filename)
  ) {
    throw new RangeError("Discord direct-message attachment filename is invalid")
  }
  assertValidUnicode(filename, "Discord direct-message attachment filename")
  return filename
}

function normalizedAttachmentDescription(value: unknown): string | null {
  if (value === undefined) return null
  if (
    typeof value !== "string"
    || !value.trim()
    || value.length > DISCORD_LIMITS.attachmentDescriptionCharacters
    || ATTACHMENT_DESCRIPTION_CONTROL_PATTERN.test(value)
  ) {
    throw new RangeError(
      `Discord direct-message attachment description must contain 1-${DISCORD_LIMITS.attachmentDescriptionCharacters} characters without unsupported controls`,
    )
  }
  assertValidUnicode(value, "Discord direct-message attachment description")
  return value
}

function normalizeDirectMessageAttachmentBody(
  record: Record<string, unknown>,
): NormalizedDirectMessageAttachmentBody {
  if (
    !exactOptionalKeys(
      record,
      ["filePath", "kind"],
      ["content", "description", "filename"],
    )
    || typeof record.filePath !== "string"
    || record.filePath.length < 1
    || record.filePath.length > CONNECTOR_LIMITS.attachmentPathCharacters
    || record.filePath.trim() !== record.filePath
    || record.filePath.includes("\0")
    || !isAbsolute(record.filePath)
  ) {
    throw new RangeError(
      "Discord direct-message attachment body requires one exact absolute file path and optional content metadata",
    )
  }
  assertValidUnicode(record.filePath, "Discord direct-message attachment path")
  const content = record.content ?? null
  if (content !== null) {
    if (typeof content !== "string") {
      throw new RangeError("Discord direct-message attachment content must be text")
    }
    assertDiscordMessageContent(content)
  }
  return {
    content,
    description: normalizedAttachmentDescription(record.description),
    filePath: record.filePath,
    filename: normalizedAttachmentFilename(record.filePath, record.filename),
    kind: "attachment",
  }
}

function richErrorMetadata(value: unknown): {name:string;status:number|null;code:number|null} {
  if (value && typeof value === "object" && !utilTypes.isProxy(value)) {
    let current: object | null = value
    for (let depth=0;current && depth<RICH_PROTOTYPE_LIMIT;depth++) {
      if (utilTypes.isProxy(current)) break
      if (current === DiscordApiError.prototype) {
        const status = Object.getOwnPropertyDescriptor(value,"status"), code = Object.getOwnPropertyDescriptor(value,"code")
        const httpStatus: unknown = status && Object.hasOwn(status,"value") ? status.value : undefined
        const providerCode: unknown = code && Object.hasOwn(code,"value") ? code.value : undefined
        return {name:"DiscordApiError",status:typeof httpStatus === "number" && Number.isSafeInteger(httpStatus) && httpStatus>=100 && httpStatus<=599 ? httpStatus : null,code:typeof providerCode === "number" && Number.isSafeInteger(providerCode) && providerCode>=0 ? providerCode : null}
      }
      if (current === WriteCoordinationConflictError.prototype) return {name:"WriteCoordinationConflictError",status:null,code:null}
      if (current === WriteCoordinationQuarantinedError.prototype) return {name:"WriteCoordinationQuarantinedError",status:null,code:null}
      if (current === WriteCoordinationStateError.prototype) return {name:"WriteCoordinationStateError",status:null,code:null}
      if (current === InteractionRateLimitError.prototype) return {name:"InteractionRateLimitError",status:null,code:null}
      if (current === PolicyError.prototype) return {name:"PolicyError",status:null,code:null}
      if (current === DirectMessageEvidenceError.prototype) return {name:"DirectMessageEvidenceError",status:null,code:null}
      if (current === DirectMessagePlanChangedError.prototype) return {name:"DirectMessagePlanChangedError",status:null,code:null}
      if (current === DirectMessageOperationConflictError.prototype) return {name:"DirectMessageOperationConflictError",status:null,code:null}
      current=Object.getPrototypeOf(current) as object | null
    }
  }
  return {name:"Error",status:null,code:null}
}
function richErrorCode(value: unknown): string {
  const data=richErrorMetadata(value)
  return data.name === "DiscordApiError" ? `DiscordApiError.${data.status ?? "unknown"}.${data.code ?? "unknown"}` : data.name
}
function richKnownFailure(value: unknown): boolean {
  const data=richErrorMetadata(value)
  return data.status !== null && data.status>=400 && data.status<500 && data.status!==408 && data.status!==429
}
function richPortError(value: unknown, method: string): Error {
  const data=richErrorMetadata(value)
  return data.name === "DiscordApiError" && data.status !== null ? new DiscordApiError(Object.assign(Object.create(null) as {status:number;code?:number;method:string;route:string;message:string},{status:data.status,...(data.code === null ? {} : {code:data.code}),method,route:"/direct-messages/{resource.id}",message:"Rich embed DM provider request failed"})) : new DirectMessageEvidenceError("Rich embed DM evidence is invalid or unavailable")
}
function richBoundaryError(value: unknown): Error {
  const data = richErrorMetadata(value)
  if (data.name === "PolicyError") return new PolicyError("Rich embed DM policy is unavailable or denied")
  if (data.name === "WriteCoordinationStateError") return new WriteCoordinationStateError("Rich embed DM coordination state is unavailable")
  if (value && typeof value === "object" && !utilTypes.isProxy(value)) {
    if (data.name === "DirectMessageEvidenceError") {
      const message = Object.getOwnPropertyDescriptor(value,"message")
      if (message && Object.hasOwn(message,"value") && typeof message.value === "string" && RICH_SAFE_EVIDENCE_MESSAGES.has(message.value)) return new DirectMessageEvidenceError(message.value)
    }
    if (data.name === "WriteCoordinationConflictError" || data.name === "WriteCoordinationQuarantinedError") {
      const claim = Object.getOwnPropertyDescriptor(value,"claimId")
      if (claim && Object.hasOwn(claim,"value") && typeof claim.value === "string" && RICH_COORDINATION_CLAIM_PATTERN.test(claim.value)) return data.name === "WriteCoordinationConflictError" ? new WriteCoordinationConflictError(claim.value) : new WriteCoordinationQuarantinedError(claim.value)
    }
    if (data.name === "InteractionRateLimitError") {
      const retry = Object.getOwnPropertyDescriptor(value,"retryAfterMs")
      if (retry && Object.hasOwn(retry,"value") && typeof retry.value === "number" && Number.isSafeInteger(retry.value) && retry.value>=0) return new InteractionRateLimitError(retry.value)
    }
  }
  return richPortError(value,"GET")
}
function assertRichWireBudget(body: NormalizedDirectMessageRichEmbedBody, action: "send" | "edit"): void {
  const embeds=compileNormalizedDirectRichEmbedLayout(body.layout),allowed_mentions={parse:[],users:[],roles:[],replied_user:false}
  const wire=action === "send" ? {...(body.content === null ? {} : {content:body.content}),embeds,allowed_mentions,nonce:"0".repeat(DISCORD_LIMITS.messageNonceCharacters),enforce_nonce:true} : {content:body.content ?? "",embeds,allowed_mentions}
  if (Buffer.byteLength(JSON.stringify(wire))>DIRECT_RICH_EMBED_LIMITS.requestBytes) throw new DirectMessageEvidenceError(RICH_WIRE_BYTE_ERROR)
}

function ownSelector(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) throw new DirectMessageEvidenceError("Rich embed DM input is invalid")
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) throw new DirectMessageEvidenceError("Rich embed DM input is invalid")
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor) { if (key in value) throw new DirectMessageEvidenceError("Rich embed DM input is invalid"); return undefined }
  if (!Object.hasOwn(descriptor,"value") || !descriptor.enumerable) throw new DirectMessageEvidenceError("Rich embed DM input is invalid")
  return descriptor.value
}
function captureRichOptions(value: RequestOptions): Readonly<RequestOptions> {
  ownSelector(value,"signal")
  return captureNativeRequestOptions(value)
}
function captureRichRequest<T extends DirectMessageChangeRequest>(value: T): T {
  const action = ownSelector(value,"action"), message = ownSelector(value,"message")
  return action === "delete" || message && ["rich-embeds","embed-caption","timed-embed"].includes(ownSelector(message,"kind") as string) ? captureDirectRichEmbedValue(value) : value
}
function isRichRequest(request: NormalizedDirectMessageChangeRequest): boolean {
  return request.action !== "delete" && request.message.kind === "rich-embeds"
}
function isTimedRequest(request: NormalizedDirectMessageChangeRequest): request is (NormalizedDirectMessageSendRequest | NormalizedDirectMessageEditRequest) & {message: NormalizedDirectMessageTimedEmbedBody} {
  return (request.action === "send" || request.action === "edit") && request.message.kind === "timed-embed"
}
function timedLayout(body: NormalizedDirectMessageTimedEmbedBody): NormalizedDirectRuntimeEmbedLayout {
  return {version:DIRECT_RUNTIME_EMBED_LAYOUT_VERSION,timestampMode:body.timestampMode,embed:body.embed}
}
function assertTimedWireBudget(body: NormalizedDirectMessageTimedEmbedBody, action: "send" | "edit"): void {
  const review = reviewDirectRuntimeEmbedLayout(timedLayout(body))
  const timestampBytes = Buffer.byteLength(JSON.stringify({timestamp:"2000-01-01T00:00:00.000Z"})) - 2 + (review.layoutBytes > 4 ? 1 : 0)
  const base = {content:body.content ?? "",embeds:[],allowed_mentions:{parse:[],users:[],roles:[],replied_user:false},...(action === "send" ? {nonce:"0".repeat(DISCORD_LIMITS.messageNonceCharacters),enforce_nonce:true} : {})}
  if (Buffer.byteLength(JSON.stringify(base)) - 2 + review.layoutBytes + timestampBytes > DIRECT_RICH_EMBED_LIMITS.requestBytes) throw new DirectMessageEvidenceError(RICH_WIRE_BYTE_ERROR)
}
function isCaptionRequest(request: NormalizedDirectMessageChangeRequest): request is NormalizedDirectMessageEditRequest & { message: NormalizedDirectMessageEmbedCaptionBody } {
  return request.action === "edit" && request.message.kind === "embed-caption"
}
function isStrictEmbedRequest(request: NormalizedDirectMessageChangeRequest): request is NormalizedDirectMessageSendRequest | NormalizedDirectMessageEditRequest {
  return isEmbedRequest(request) || isRichRequest(request) || isCaptionRequest(request) || isTimedRequest(request)
}
const RICH_OBSERVATIONS = new WeakMap<DirectMessageView, DirectRichEmbedResponseSnapshot>()

function normalizeDirectMessageBody(value: unknown, action: "send"): NormalizedDirectMessageBody
function normalizeDirectMessageBody(value: unknown, action: "edit" | "reply"): NormalizedDirectMessageReviewBody
function normalizeDirectMessageBody(
  value: unknown,
  action: "send" | "edit" | "reply",
): NormalizedDirectMessageReviewBody {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord direct-message body must be an exact object")
  }
  const selectedKind = ownSelector(value,"kind")
  const rich = selectedKind === "rich-embeds"
  const caption = selectedKind === "embed-caption"
  const timed = selectedKind === "timed-embed"
  const record = { ...(rich || caption || timed ? captureDirectRichEmbedValue(value) : value) } as Record<string, unknown>
  if (timed) {
    if (action === "reply" || !exactOptionalKeys(record,["kind","timestampMode","embed"],["content"]) || record.timestampMode !== "execution-now" || Object.hasOwn(record,"content") && typeof record.content !== "string") throw new RangeError("Timed embed DM requires an exact send or edit body")
    const layout = normalizeDirectRuntimeEmbedLayout(record.embed), content = record.content === "" ? undefined : record.content
    if (content !== undefined) assertStaticPlaintext(content)
    const normalized: NormalizedDirectMessageTimedEmbedBody = {kind:"timed-embed",timestampMode:"execution-now",embed:layout.embed,content:typeof content === "string" ? content : null,contentMode:action === "edit" && content === undefined ? "preserve" : "replace"}
    assertTimedWireBudget(normalized,action)
    return normalized
  }
  if (caption) {
    if (action !== "edit" || !exactKeys(record,["kind","content"]) || typeof record.content !== "string") throw new RangeError("Embed caption DM requires an exact edit-only caption")
    assertStaticPlaintext(record.content)
    return {kind:"embed-caption",content:record.content}
  }
  if (rich) {
    if (action === "reply") throw new RangeError("Rich embed reply creation is unsupported")
    if (!exactOptionalKeys(record,["kind","embeds"],["content"]) || Object.hasOwn(record,"content") && typeof record.content !== "string") throw new RangeError("Rich embed DM body is invalid")
    const content = record.content === "" ? undefined : record.content
    if (content !== undefined) assertStaticPlaintext(content)
    const layout = normalizeDirectRichEmbedLayout(record.embeds)
    if (/<@&|@everyone|@here/i.test(reviewDirectRichEmbedLayout(layout).text)) throw new RangeError("Rich embed DM mentions are unsupported")
    const normalized: NormalizedDirectMessageRichEmbedBody = {kind:"rich-embeds",layout,content:typeof content === "string" ? content : null,contentMode:action === "edit" && content === undefined ? "preserve" : "replace"}
    assertRichWireBudget(normalized,action)
    return normalized
  }
  if (record.kind === "embeds") {
    if (action === "reply") throw new RangeError("Static embed reply creation is unsupported")
    if (!exactOptionalKeys(record, ["kind", "embeds"], ["content"])
      || Object.hasOwn(record, "content") && typeof record.content !== "string") {
      throw new RangeError("Static embed DM body requires exact embeds and optional text")
    }
    const content = record.content === "" ? undefined : record.content
    const embeds = normalizeEmbedLayout(record.embeds)
    if (content !== undefined) assertStaticPlaintext(content)
    if (/<@&|@everyone|@here/i.test(embedLayoutText(embeds))) throw new RangeError("Static embed DM cannot contain role or broadcast mentions")
    return { embeds, content: typeof content === "string" ? content : null, kind: "embeds", contentMode: action === "edit" && content === undefined ? "preserve" : "replace" }
  }
  if (record.kind === "attachment") {
    return normalizeDirectMessageAttachmentBody(record)
  }
  if (record.kind === "text") {
    if (
      !exactKeys(record, ["content", "kind"])
      || typeof record.content !== "string"
    ) {
      throw new RangeError(
        "Discord direct-message text body requires exact kind and content",
      )
    }
    assertDiscordMessageContent(record.content)
    return { content: record.content, kind: "text" }
  }
  if (record.kind === "components-v2") {
    if (!exactKeys(record, ["components", "kind"])) {
      throw new RangeError(
        "Discord direct-message Components V2 body requires exact kind and components",
      )
    }
    const layout = reviewComponentLayout(record.components, []).layout
    if (componentLayoutHasRequestButtons(layout)) {
      throw new RangeError(
        "Discord direct-message Components V2 cannot contain request buttons",
      )
    }
    return {
      components: layout,
      kind: "components-v2",
    }
  }
  throw new RangeError(
    "Discord direct-message body kind must be attachment, text, or components-v2",
  )
}

export function normalizeDirectMessageChangeRequest(
  request: DirectMessageChangeRequest,
): NormalizedDirectMessageChangeRequest {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new RangeError("Discord direct-message request must be an exact object")
  }
  const record = { ...captureRichRequest(request) } as unknown as Record<string, unknown>
  if (record.action === "send") {
    if (
      !exactKeys(record, [
        "acknowledgeExpectedRecipientContact",
        "action",
        "message",
        "operationKey",
        "recipientId",
        "reviewReason",
      ])
      || record.acknowledgeExpectedRecipientContact !== true
    ) {
      throw new RangeError(
        "Discord direct-message send requires exact body, recipient, operation, review, and contact acknowledgement",
      )
    }
    return {
      ...normalizeBase(record),
      acknowledgeExpectedRecipientContact: true,
      action: "send",
      message: normalizeDirectMessageBody(record.message, "send"),
    }
  }
  if (record.action === "reply") {
    if (
      !exactKeys(record, [
        "acknowledgeExpectedRecipientContact",
        "action",
        "channelId",
        "message",
        "operationKey",
        "recipientId",
        "replyToMessageId",
        "reviewReason",
      ])
      || record.acknowledgeExpectedRecipientContact !== true
    ) {
      throw new RangeError(
        "Discord direct-message reply requires exact body, identities, operation, review, and contact acknowledgement",
      )
    }
    assertSnowflake(record.channelId, "Discord direct-message channel ID")
    assertSnowflake(record.replyToMessageId, "Discord direct-message reply target ID")
    const message = normalizeDirectMessageBody(record.message, "reply")
    if (message.kind === "embeds" || message.kind === "rich-embeds" || message.kind === "embed-caption" || message.kind === "timed-embed") throw new RangeError("Embed reply creation is unsupported")
    return {
      ...normalizeBase(record),
      acknowledgeExpectedRecipientContact: true,
      action: "reply",
      channelId: record.channelId,
      message,
      replyToMessageId: record.replyToMessageId,
    }
  }
  if (record.action === "edit") {
    if (
      !exactKeys(record, [
        "action",
        "channelId",
        "message",
        "messageId",
        "operationKey",
        "recipientId",
        "reviewReason",
      ])
    ) {
      throw new RangeError(
        "Discord direct-message edit requires exact body, identities, operation, and review",
      )
    }
    assertSnowflake(record.channelId, "Discord direct-message channel ID")
    assertSnowflake(record.messageId, "Discord direct-message message ID")
    const message = normalizeDirectMessageBody(record.message, "edit")
    if (message.kind === "attachment") {
      throw new RangeError(
        "Discord direct-message attachment bodies are valid only for send and reply",
      )
    }
    return {
      ...normalizeBase(record),
      action: "edit",
      channelId: record.channelId,
      message,
      messageId: record.messageId,
    }
  }
  if (record.action === "delete") {
    if (
      !exactKeys(record, [
        "acknowledgeIrreversibleDeletion",
        "action",
        "channelId",
        "messageId",
        "operationKey",
        "recipientId",
        "reviewReason",
      ])
      || record.acknowledgeIrreversibleDeletion !== true
    ) {
      throw new RangeError(
        "Discord direct-message deletion requires exact identities, operation, review, and irreversible acknowledgement",
      )
    }
    assertSnowflake(record.channelId, "Discord direct-message channel ID")
    assertSnowflake(record.messageId, "Discord direct-message message ID")
    return {
      ...normalizeBase(record),
      acknowledgeIrreversibleDeletion: true,
      action: "delete",
      channelId: record.channelId,
      messageId: record.messageId,
    }
  }
  throw new RangeError(
    "Discord direct-message action must be send, reply, edit, or delete",
  )
}

export function directMessageVerificationKey(token: string): Uint8Array {
  if (typeof token !== "string" || !token.trim()) {
    throw new RangeError(
      "Discord direct-message verification requires a non-empty secret",
    )
  }
  return createHmac("sha256", token)
    .update("guildcontrol-direct-message-verification-key.v1\0")
    .digest()
}

export function directMessageRequestDigest(
  key: Uint8Array,
  applicationId: string,
  botId: string,
  request: NormalizedDirectMessageChangeRequest,
): string {
  assertSnowflake(applicationId, "Discord connector application ID")
  assertSnowflake(botId, "Discord connector bot ID")
  return reviewedPlanDigest(key, {
    applicationId,
    botId,
    domain: isTimedRequest(request) ? "guildcontrol-direct-message-runtime-embed-request.v1" : isCaptionRequest(request) ? "guildcontrol-direct-message-embed-caption-request.v1" : isRichRequest(request) ? "guildcontrol-direct-message-rich-embed-request.v1" : "guildcontrol-direct-message-request.v3",
    request,
  })
}

function embedRequestDigest(key: Uint8Array, applicationId: string, botId: string,
  request: NormalizedDirectMessageChangeRequest, body: NormalizedDirectMessageEmbedBody, replyToMessageId: string | null): string {
  return reviewedPlanDigest(key, { applicationId, botId, domain: "guildcontrol-direct-message-embed-effective-request.v1", request,
    desired: { content: body.content, embeds: body.embeds, replyToMessageId } })
}

function staticEmbedDeletionRequestDigest(
  key: Uint8Array,
  applicationId: string,
  botId: string,
  request: NormalizedDirectMessageDeleteRequest,
): string {
  return reviewedPlanDigest(key, {
    applicationId,
    botId,
    domain: "guildcontrol-direct-message-static-embed-delete-request.v1",
    request,
  })
}

function richEmbedRequestDigest(key: Uint8Array, applicationId: string, botId: string, request: NormalizedDirectMessageChangeRequest, body: NormalizedDirectMessageRichEmbedBody, replyToMessageId: string | null): string {
  return reviewedPlanDigest(key,{applicationId,botId,domain:"guildcontrol-direct-message-rich-embed-effective-request.v1",request,desired:{content:body.content,layout:body.layout,replyToMessageId}})
}
function timedEmbedRequestDigest(key: Uint8Array, applicationId: string, botId: string, request: NormalizedDirectMessageChangeRequest, body: NormalizedDirectMessageRichEmbedBody, replyToMessageId: string | null): string {
  return reviewedPlanDigest(key,{applicationId,botId,domain:"guildcontrol-direct-message-runtime-embed-effective-request.v1",request,desired:{content:body.content,layout:body.layout,replyToMessageId}})
}
function timedMessageMatches(request: NormalizedDirectMessageChangeRequest, body: NormalizedDirectMessageRichEmbedBody | undefined, observed: DirectMessageView): boolean {
  if (!isTimedRequest(request)) return true
  const snapshot = RICH_OBSERVATIONS.get(observed)
  return !!body && !!snapshot && matchDirectRuntimeEmbedResponse(timedLayout(request.message),body.layout,snapshot)
}
function richEmbedDeletionRequestDigest(key: Uint8Array, applicationId: string, botId: string, request: NormalizedDirectMessageDeleteRequest): string {
  return reviewedPlanDigest(key,{applicationId,botId,domain:"guildcontrol-direct-message-rich-embed-delete-request.v1",request})
}

function captionLayout(message: DirectMessageView): NormalizedDirectRichEmbedLayout {
  if (message.richEmbed) return message.richEmbed.layout
  if (message.embedLayout?.length) return directRichEmbedResponseView(snapshotDirectRichEmbedResponse(compileNormalizedEmbedLayout(message.embedLayout))).layout
  throw new DirectMessageEvidenceError("Embed caption DM requires retained modeled embeds")
}

function captionPreservation(message: DirectMessageView) {
  return { authorId: message.authorId, channelId: message.channelId, id: message.id, layout: captionLayout(message), replyToMessageId: message.replyToMessageId, timestamp: message.timestamp, type: message.type }
}

function captionRequestDigest(key: Uint8Array, applicationId: string, botId: string, request: NormalizedDirectMessageChangeRequest, current: DirectMessageView): string {
  return reviewedPlanDigest(key,{applicationId,botId,domain:"guildcontrol-direct-message-embed-caption-effective-request.v1",request,preservation:captionPreservation(current)})
}

function matchingDigest(left: string, right: string): boolean {
  if (
    !REVIEWED_PLAN_DIGEST_PATTERN.test(left)
    || !REVIEWED_PLAN_DIGEST_PATTERN.test(right)
  ) return false
  return timingSafeEqual(Buffer.from(left), Buffer.from(right))
}

function collectionCount(value: unknown, name: string): number {
  if (value === undefined) return 0
  if (!Array.isArray(value) || value.length > DISCORD_LIMITS.channelMessages) {
    throw new DirectMessageEvidenceError(
      `Discord direct-message ${name} evidence is invalid`,
    )
  }
  return value.length
}

function projectSingleAttachment(
  value: unknown,
): NonNullable<DirectMessageView["attachment"]> {
  if (!Array.isArray(value) || value.length !== 1) {
    throw new DirectMessageEvidenceError(
      "Discord direct-message attachment evidence is not singular",
    )
  }
  const attachment = value[0]
  if (!attachment || typeof attachment !== "object" || Array.isArray(attachment)) {
    throw new DirectMessageEvidenceError(
      "Discord direct-message attachment evidence is invalid",
    )
  }
  const record = attachment as Record<string, unknown>
  try {
    assertSnowflake(record.id, "Discord direct-message attachment ID")
  } catch {
    throw new DirectMessageEvidenceError(
      "Discord direct-message attachment identity is invalid",
    )
  }
  if (
    typeof record.filename !== "string"
    || record.filename.length < 1
    || record.filename.length > DISCORD_LIMITS.attachmentFilenameCharacters
    || record.filename.trim() !== record.filename
    || record.filename === "."
    || record.filename === ".."
    || ATTACHMENT_FILENAME_CONTROL_OR_SEPARATOR_PATTERN.test(record.filename)
    || !Number.isSafeInteger(record.size)
    || (record.size as number) < 1
    || (record.size as number) > DISCORD_LIMITS.attachmentBytes
    || !(
      record.description === undefined
      || record.description === null
      || typeof record.description === "string"
        && record.description.length > 0
        && record.description.length <= DISCORD_LIMITS.attachmentDescriptionCharacters
        && Boolean(record.description.trim())
        && !ATTACHMENT_DESCRIPTION_CONTROL_PATTERN.test(record.description)
    )
  ) {
    throw new DirectMessageEvidenceError(
      "Discord direct-message attachment metadata is invalid",
    )
  }
  try {
    assertValidUnicode(record.filename, "Discord direct-message attachment filename")
    if (typeof record.description === "string") {
      assertValidUnicode(record.description, "Discord direct-message attachment description")
    }
  } catch {
    throw new DirectMessageEvidenceError(
      "Discord direct-message attachment metadata is invalid",
    )
  }
  return {
    description: typeof record.description === "string" ? record.description : null,
    filename: record.filename,
    id: record.id as string,
    sizeBytes: record.size as number,
  }
}

function projectedMessageType(value: unknown): DirectMessageType {
  if (typeof value !== "number" || SUPPORTED_MESSAGE_TYPES[value] === undefined) {
    throw new DirectMessageEvidenceError(
      "Discord direct-message type is unsupported",
    )
  }
  return SUPPORTED_MESSAGE_TYPES[value]
}

function projectedReplyTarget(
  message: DiscordMessage,
  channelId: string,
  type: DirectMessageType,
): string | null {
  const reference = message.message_reference
  if (type !== "reply") {
    if (reference !== undefined) {
      throw new DirectMessageEvidenceError(
        "Discord direct-message reference is unsupported for this message type",
      )
    }
    return null
  }
  if (
    !reference
    || reference.type !== undefined
      && reference.type !== DISCORD_MESSAGE_REFERENCE_TYPES.default
    || reference.channel_id !== undefined && reference.channel_id !== channelId
    || reference.guild_id !== undefined
  ) {
    throw new DirectMessageEvidenceError(
      "Discord direct-message reply reference is invalid",
    )
  }
  assertSnowflake(
    reference.message_id,
    "Discord direct-message reply target ID",
  )
  return reference.message_id
}

function validateReadContent(content: unknown): asserts content is string {
  if (
    typeof content !== "string"
    || content.length > DISCORD_LIMITS.messageContentCharacters
    || MESSAGE_CONTROL_PATTERN.test(content)
  ) {
    throw new DirectMessageEvidenceError(
      "Discord direct-message content evidence is invalid",
    )
  }
  try {
    assertValidUnicode(content, "Discord direct-message content")
  } catch {
    throw new DirectMessageEvidenceError(
      "Discord direct-message content evidence is invalid",
    )
  }
}

function assertStaticPlaintext(value: unknown): asserts value is string {
  if (typeof value !== "string"
    || value.length > DISCORD_LIMITS.messageContentCharacters
    || MESSAGE_CONTROL_PATTERN.test(value)
    || /https?:\/\//iu.test(value)
    || /<@&|@everyone|@here/iu.test(value)) {
    throw new RangeError("Static embed DM plaintext is invalid")
  }
  assertValidUnicode(value, "Static embed DM plaintext")
}

function assertCanonicalId(value: unknown): asserts value is string {
  assertSnowflake(value, "Static embed DM identity")
  if (!/^[1-9][0-9]*$/.test(value)) throw new DirectMessageEvidenceError("Static embed DM identity is invalid")
}

function assertStaticChannel(channel: DiscordDirectMessageChannelEvidence, channelId: string, recipientId: string): void {
  assertCanonicalId(channelId)
  if (channel.id !== channelId || channel.type !== 1 || !Number.isSafeInteger(channel.unknownFieldCount) || channel.unknownFieldCount < 0
    || channel.recipient?.id !== recipientId || channel.recipient.bot !== false || channel.recipient.system !== false
    || !Number.isSafeInteger(channel.recipient.unknownFieldCount) || channel.recipient.unknownFieldCount < 0) {
    throw new DirectMessageEvidenceError("Static embed DM channel evidence is incomplete")
  }
}

function assertStaticEnvelope(message: DiscordMessage): void {
  const raw = message as unknown as Record<string, unknown>
  for (const key of ["id", "channel_id", "author", "type", "content", "timestamp"]) {
    if (!Object.hasOwn(raw, key)) throw new DirectMessageEvidenceError("Static embed DM message evidence is incomplete")
  }
  if (!message.author || !Object.hasOwn(message.author, "id")) throw new DirectMessageEvidenceError("Static embed DM author evidence is incomplete")
  for (const key of ["attachments", "components", "embeds", "mentions", "mention_roles"]) {
    const value = raw[key]
    if (!Object.hasOwn(raw, key) || !Array.isArray(value)
      || value.length > DISCORD_LIMITS.channelMessages
      || Array.from({ length: value.length }, (_, index) => Object.hasOwn(value, index)).some((present) => !present)) {
      throw new DirectMessageEvidenceError("Static embed DM array evidence is incomplete")
    }
    if (key !== "embeds" && value.length !== 0) throw new DirectMessageEvidenceError("Static embed DM contains unsupported decoration")
  }
  for (const key of ["pinned", "tts", "mention_everyone"]) {
    if (!Object.hasOwn(raw, key) || raw[key] !== false) throw new DirectMessageEvidenceError("Static embed DM boolean evidence is incomplete")
  }
  if (!Object.hasOwn(raw, "flags") || raw.flags !== 0
    || !Object.hasOwn(raw, "edited_timestamp")
    || !(raw.edited_timestamp === null || isExplicitOffsetIso8601Timestamp(raw.edited_timestamp))
    || !isExplicitOffsetIso8601Timestamp(raw.timestamp)
    || message.type !== DISCORD_MESSAGE_TYPES.default && message.type !== DISCORD_MESSAGE_TYPES.reply) {
    throw new DirectMessageEvidenceError("Static embed DM state evidence is incomplete")
  }
  assertCanonicalId(message.id)
  assertCanonicalId(message.channel_id)
  assertCanonicalId(message.author?.id)
  if (message.author?.system !== undefined && message.author.system !== false) throw new DirectMessageEvidenceError("Static embed DM author evidence is invalid")
  for (const key of ["poll", "call", "activity", "interaction", "interaction_metadata", "application", "application_id", "webhook_id", "guild_id", "thread"]) {
    if (Object.hasOwn(raw, key)) throw new DirectMessageEvidenceError("Static embed DM contains unsupported decoration")
  }
  for (const key of ["message_snapshots", "sticker_items", "stickers", "reactions"]) {
    if (Object.hasOwn(raw, key) && (!Array.isArray(raw[key]) || (raw[key] as unknown[]).length !== 0)) {
      throw new DirectMessageEvidenceError("Static embed DM contains unsupported decoration")
    }
  }
  if (message.type === DISCORD_MESSAGE_TYPES.reply) {
    const reference = message.message_reference
    if (!reference || !exactOptionalKeys(reference as unknown as Record<string, unknown>, ["message_id"], ["channel_id", "type"])
      || reference.type !== undefined && reference.type !== DISCORD_MESSAGE_REFERENCE_TYPES.default
      || reference.channel_id !== undefined && reference.channel_id !== message.channel_id) throw new DirectMessageEvidenceError("Static embed DM reference is invalid")
    assertCanonicalId(reference.message_id)
  } else if (Object.hasOwn(raw, "message_reference") || Object.hasOwn(raw, "referenced_message")) {
    throw new DirectMessageEvidenceError("Static embed DM reference is unsupported")
  }
}

function assertStaticEnvelopeEvidenceView(message: DirectMessageView): void {
  if (message.presentation !== "static-embeds" || message.embedLayout === undefined) throw new DirectMessageEvidenceError("Static embed DM evidence is unavailable")
}

function isEmbedRequest(request: NormalizedDirectMessageChangeRequest): request is NormalizedDirectMessageSendRequest | NormalizedDirectMessageEditRequest {
  return request.action !== "delete" && request.message.kind === "embeds"
}

function frozenSnapshot<T>(value: T): T {
  const cloned = structuredClone(value)
  function freeze(item: unknown): void {
    if (item && typeof item === "object") {
      for (const child of Object.values(item)) freeze(child)
      Object.freeze(item)
    }
  }
  freeze(cloned)
  return cloned
}

function strictSafeError(error: unknown): string {
  if (error instanceof DiscordApiError) {
    const status = Number.isSafeInteger(error.status) && error.status >= 100 && error.status <= 599 ? error.status : "unknown"
    const code = Number.isSafeInteger(error.code) && (error.code as number) >= 0 ? error.code : "unknown"
    return `DiscordApiError.${status}.${code}`
  }
  if (error instanceof DirectMessageEvidenceError) return "DirectMessageEvidenceError"
  if (error instanceof DirectMessagePlanChangedError) return "DirectMessagePlanChangedError"
  if (error instanceof DirectMessageOperationConflictError) return "DirectMessageOperationConflictError"
  return "Error"
}

function strictMessageAbsent(error: unknown): boolean {
  return error instanceof DiscordApiError
    && error.status === STATIC_DM_MESSAGE_ABSENCE.httpStatus
    && error.code === STATIC_DM_MESSAGE_ABSENCE.discordCode
}

function strictKnownFailure(error: unknown): boolean {
  return error instanceof DiscordApiError && Number.isSafeInteger(error.status)
    && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429
}

function projectDirectMessage(
  message: DiscordMessage,
  channelId: string,
  botId: string,
  recipientId: string,
  expectedMessageId?: string,
): DirectMessageView {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    throw new DirectMessageEvidenceError(
      "Discord returned invalid direct-message evidence",
    )
  }
  assertSnowflake(message.id, "Discord direct-message message ID")
  if (
    message.channel_id !== channelId
    || expectedMessageId !== undefined && message.id !== expectedMessageId
    || message.guild_id !== undefined
    || message.webhook_id !== undefined
    || !message.author
    || typeof message.author !== "object"
  ) {
    throw new DirectMessageEvidenceError(
      "Discord returned a message outside the exact direct-message boundary",
    )
  }
  const authorId = message.author.id
  const author = authorId === botId && message.author.bot === true
    ? "connector"
    : authorId === recipientId
      && message.author.bot !== true
      && message.author.system !== true
      ? "recipient"
      : null
  if (author === null) {
    throw new DirectMessageEvidenceError(
      "Discord direct-message author is outside the two verified participants",
    )
  }
  validateReadContent(message.content)
  if (
    typeof message.timestamp !== "string"
    || Number.isNaN(Date.parse(message.timestamp))
    || !(
      message.edited_timestamp === undefined
      || message.edited_timestamp === null
      || typeof message.edited_timestamp === "string"
        && !Number.isNaN(Date.parse(message.edited_timestamp))
    )
    || message.poll !== undefined
    || message.call !== undefined
    || message.activity !== undefined
    || !(message.pinned === undefined || typeof message.pinned === "boolean")
    || !(message.tts === undefined || typeof message.tts === "boolean")
    || collectionCount(message.message_snapshots, "snapshot") > 0
    || (
      message.flags !== undefined
      && (
        !Number.isSafeInteger(message.flags)
        || message.flags < 0
        || message.flags > DISCORD_MESSAGE_FLAGS_MAX
        || (message.flags & DISCORD_MESSAGE_FLAGS.hasSnapshot) !== 0
      )
    )
  ) {
    throw new DirectMessageEvidenceError(
      "Discord direct-message state is unsupported or malformed",
    )
  }
  const type = projectedMessageType(message.type)
  const attachmentCount = collectionCount(message.attachments, "attachment")
  const componentCount = collectionCount(message.components, "component")
  const embedCount = collectionCount(message.embeds, "embed")
  const flags = message.flags ?? 0
  const stickerCount = Math.max(
    collectionCount(message.sticker_items, "sticker item"),
    collectionCount(message.stickers, "legacy sticker"),
  )
  const mentionEveryone = message.mention_everyone === true
  const mentionedRoleCount = collectionCount(message.mention_roles, "role mention")
  const mentionedUserCount = collectionCount(message.mentions, "user mention")
  const pinned = message.pinned ?? false
  const reactionCount = collectionCount(message.reactions, "reaction")
  let richEmbed: DirectRichEmbedResponseView | undefined
  let richObservation: DirectRichEmbedResponseSnapshot | undefined
  let embedLayout: NormalizedEmbedLayout | null = null
  let componentLayout: NormalizedComponentLayout | null = null
  let componentPreview: string | null = null
  let attachment: DirectMessageView["attachment"] = null
  let presentation: DirectMessagePresentation = "unsupported-rich"
  if (embedCount > 0) {
    try {
      assertStaticEnvelope(message)
      assertStaticPlaintext(message.content)
      embedLayout = parseDiscordEmbedResponse(message.embeds)
      presentation = "static-embeds"
    } catch {
      embedLayout = null
      try {
        message = captureDirectRichEmbedValue(message)
        assertStaticEnvelope(message)
        assertStaticPlaintext(message.content)
        richObservation = snapshotDirectRichEmbedResponse(message.embeds)
        richEmbed = directRichEmbedResponseView(richObservation)
        presentation = "rich-embeds"
      } catch { richObservation = undefined; richEmbed = undefined }
    }
  } else if (
    flags === DISCORD_MESSAGE_FLAGS.isComponentsV2
    && message.content === ""
    && attachmentCount === 0
    && componentCount > 0
    && embedCount === 0
    && stickerCount === 0
    && message.tts !== true
  ) {
    try {
      componentLayout = parseDiscordComponentLayout(message.components)
      componentPreview = reviewComponentLayout(componentLayout, []).preview
      presentation = "static-components-v2"
    } catch {
      componentLayout = null
      componentPreview = null
    }
  } else if (
    flags === 0
    && attachmentCount === 1
    && componentCount === 0
    && embedCount === 0
    && !mentionEveryone
    && mentionedRoleCount === 0
    && mentionedUserCount === 0
    && !pinned
    && reactionCount === 0
    && stickerCount === 0
    && message.tts !== true
  ) {
    try {
      attachment = projectSingleAttachment(message.attachments)
      presentation = "single-attachment"
    } catch {
      attachment = null
    }
  } else if (
    (flags & DISCORD_MESSAGE_FLAGS.isComponentsV2) === 0
    && message.content.trim().length > 0
    && attachmentCount === 0
    && componentCount === 0
    && embedCount === 0
    && stickerCount === 0
    && message.tts !== true
  ) {
    presentation = "text"
  }
  const projected: DirectMessageView = {
    ...(richEmbed === undefined ? {} : {richEmbed}),
    attachment,
    attachmentCount,
    author,
    authorId,
    channelId,
    componentCount,
    componentLayout,
    componentPreview,
    content: message.content,
    editedTimestamp: message.edited_timestamp ?? null,
    embedCount,
    ...(embedLayout === null ? {} : { embedLayout }),
    flags,
    id: message.id,
    mentionEveryone,
    mentionedRoleCount,
    mentionedUserCount,
    pinned,
    presentation,
    reactionCount,
    replyToMessageId: projectedReplyTarget(message, channelId, type),
    stickerCount,
    timestamp: message.timestamp,
    type,
  }
  if (richObservation) RICH_OBSERVATIONS.set(projected,richObservation)
  return projected
}

function projectRichMessage(message: DiscordMessage, channelId: string, botId: string, recipientId: string, expectedMessageId?: string): DirectMessageView {
  const owned = captureDirectRichEmbedValue(message)
  assertStaticEnvelope(owned)
  assertStaticPlaintext(owned.content)
  const projected = projectDirectMessage(owned,channelId,botId,recipientId,expectedMessageId)
  if (!['text','static-embeds','rich-embeds'].includes(projected.presentation)) throw new DirectMessageEvidenceError("Rich embed DM message evidence is unsupported")
  if (owned.embeds!.length) RICH_OBSERVATIONS.set(projected,snapshotDirectRichEmbedResponse(owned.embeds))
  return projected
}

function messageMatchesBody(
  message: DirectMessageView,
  body: NormalizedDirectMessageReviewBody,
  replyToMessageId: string | null,
  attachmentSizeBytes: number | null = null,
  captionCurrent?: DirectMessageView,
): boolean {
  if (body.kind === "timed-embed") return false
  if (body.kind === "embed-caption") {
    if (!captionCurrent) return false
    return messageMatchesBody(message,{kind:"rich-embeds",layout:captionLayout(captionCurrent),content:body.content,contentMode:"replace"},replyToMessageId)
      && isDeepStrictEqual(captionPreservation(message),captionPreservation(captionCurrent))
  }
  const bodyMatches = body.kind === "rich-embeds"
    ? message.flags === 0 && message.content === (body.content ?? "") && RICH_OBSERVATIONS.has(message)
      && matchDirectRichEmbedResponse(body.layout,RICH_OBSERVATIONS.get(message)!)
    : body.kind === "embeds"
    ? message.presentation === "static-embeds" && message.flags === 0
      && message.content === (body.content ?? "") && message.embedLayout != null
      && embedLayoutsEqual(message.embedLayout, body.embeds)
    : body.kind === "text"
    ? message.presentation === "text"
      && message.flags === 0
      && message.content === body.content
      && message.componentLayout === null
    : body.kind === "components-v2"
      ? message.presentation === "static-components-v2"
        && message.flags === DISCORD_MESSAGE_FLAGS.isComponentsV2
        && message.content === ""
        && message.componentLayout !== null
        && componentLayoutsEqual(message.componentLayout, body.components)
      : message.presentation === "single-attachment"
        && message.flags === 0
        && message.content === (body.content ?? "")
        && message.componentLayout === null
        && message.attachment !== null
        && message.attachment.filename === body.filename
        && message.attachment.description === body.description
        && message.attachment.sizeBytes === attachmentSizeBytes
  return bodyMatches
    && message.author === "connector"
    && message.replyToMessageId === replyToMessageId
    && message.attachmentCount === (body.kind === "attachment" ? 1 : 0)
    && message.embedCount === (body.kind === "rich-embeds" ? body.layout.embeds.length : body.kind === "embeds" ? body.embeds.length : 0)
    && !message.mentionEveryone
    && message.mentionedRoleCount === 0
    && message.mentionedUserCount === 0
    && !message.pinned
    && message.reactionCount === 0
    && message.stickerCount === 0
    && message.type === (replyToMessageId === null ? "default" : "reply")
}

function presentationForBody(
  body: NormalizedDirectMessageBody,
): DirectMessagePresentation {
  return body.kind === "timed-embed" || body.kind === "rich-embeds" ? "rich-embeds" : body.kind === "embeds" ? "static-embeds" : body.kind === "text"
    ? "text"
    : body.kind === "components-v2"
      ? "static-components-v2"
      : "single-attachment"
}

function assertEditableBotMessage(
  message: DirectMessageView,
  body: NormalizedDirectMessageEditableBody,
): void {
  if (body.kind === "embeds" || body.kind === "rich-embeds" || body.kind === "embed-caption" || body.kind === "timed-embed") {
    if (message.author !== "connector" || !(body.kind === "embed-caption" ? ["static-embeds","rich-embeds"] : body.kind === "rich-embeds" || body.kind === "timed-embed" ? ["text", "static-embeds", "rich-embeds"] : ["text", "static-embeds"]).includes(message.presentation)
      || message.flags !== 0 || message.attachmentCount !== 0 || message.componentCount !== 0
      || message.mentionEveryone || message.mentionedRoleCount !== 0 || message.mentionedUserCount !== 0
      || message.pinned || message.reactionCount !== 0 || message.stickerCount !== 0
      || !["default", "reply"].includes(message.type)) throw new DirectMessageEvidenceError("Static embed edit requires an exact ordinary connector message")
    return
  }
  if (
    message.author !== "connector"
    || !["default", "reply"].includes(message.type)
    || message.attachmentCount !== 0
    || message.embedCount !== 0
    || message.flags !== (body.kind === "text"
      ? 0
      : DISCORD_MESSAGE_FLAGS.isComponentsV2)
    || message.mentionEveryone
    || message.mentionedRoleCount !== 0
    || message.mentionedUserCount !== 0
    || message.pinned
    || message.presentation !== presentationForBody(body)
    || message.reactionCount !== 0
    || message.stickerCount !== 0
  ) {
    throw new DirectMessageEvidenceError(
      "Discord direct-message edit requires an exact same-format connector-authored message",
    )
  }
}

function assertDeletableBotMessage(message: DirectMessageView): void {
  const attachment = message.presentation === "single-attachment"
  if (
    message.author !== "connector"
    || !["default", "reply"].includes(message.type)
    || !["single-attachment", "static-components-v2", "static-embeds", "rich-embeds", "text"].includes(
      message.presentation,
    )
    || message.attachmentCount !== (attachment ? 1 : 0)
    || attachment !== (message.attachment !== null)
    || message.embedCount !== (message.presentation === "rich-embeds" ? message.richEmbed?.layout.embeds.length : message.presentation === "static-embeds" ? message.embedLayout?.length : 0)
    || message.flags !== (message.presentation === "text"
      ? 0
      : message.presentation === "static-components-v2"
        ? DISCORD_MESSAGE_FLAGS.isComponentsV2
        : 0)
    || message.mentionEveryone
    || message.mentionedRoleCount !== 0
    || message.mentionedUserCount !== 0
    || message.pinned
    || message.reactionCount !== 0
    || message.stickerCount !== 0
  ) {
    throw new DirectMessageEvidenceError(
      SUPPORTED_DELETE_EVIDENCE_ERROR,
    )
  }
}

function assertPinnedIdentity(
  application: DiscordApplication,
  user: DiscordUser,
  applicationId: string,
  botId: string,
): void {
  if (
    !application
    || typeof application !== "object"
    || application.id !== applicationId
    || application.bot?.id !== undefined && application.bot.id !== botId
    || !user
    || typeof user !== "object"
    || user.id !== botId
    || user.bot !== true
  ) {
    throw new DirectMessageEvidenceError(
      "Discord returned evidence for a different connector identity",
    )
  }
}

function assertEligibleRecipient(
  recipient: DiscordDirectMessageUserEvidence,
  recipientId: string,
): void {
  if (
    recipient.id !== recipientId
    || recipient.bot
    || recipient.system
  ) {
    throw new DirectMessageEvidenceError(
      "Discord direct-message recipient is not an eligible ordinary user",
    )
  }
}

function directMessageOperationStore(
  store: OperationStore,
): DirectMessageOperationStore {
  if (
    !store.checkpointDirectMessage
    || !store.finishDirectMessage
    || !store.getDirectMessage
    || !store.reserveDirectMessage
  ) {
    throw new DirectMessageExecutionError(
      "Discord direct messages require a direct-message operation store",
      { status: "blocked-operation-store-incompatible" },
    )
  }
  return store as DirectMessageOperationStore
}

function directMessageNonce(
  request: NormalizedDirectMessageChangeRequest,
  channelId: string,
): string {
  return createHash("sha256")
    .update(isTimedRequest(request) ? "guildcontrol-direct-message-runtime-embed-nonce.v1\0" : isRichRequest(request) ? "guildcontrol-direct-message-rich-embed-nonce.v1\0" : "guildcontrol-direct-message-nonce.v3\0")
    .update(request.action)
    .update("\0")
    .update(request.recipientId)
    .update("\0")
    .update(channelId)
    .update("\0")
    .update(request.operationKeyHash)
    .digest("base64url")
    .slice(0, DISCORD_LIMITS.messageNonceCharacters)
}

function safeErrorCode(error: unknown): string {
  if (error instanceof DiscordApiError) {
    return `DiscordApiError.${error.status}.${error.code ?? "unknown"}`
  }
  const name = error instanceof Error ? error.name : "UnknownError"
  const normalized = name.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 128)
  return normalized || "UnknownError"
}

function receiptView(receipt: DirectMessageOperationReceipt) {
  return {
    action: receipt.action,
    activityId: receipt.activityId,
    attachmentSizeBytes: receipt.attachmentSizeBytes,
    channelId: receipt.channelId,
    error: receipt.error,
    messageFormat: receipt.messageFormat,
    messageId: receipt.messageId,
    operationKeyHash: receipt.operationKeyHash,
    planDigest: receipt.planDigest,
    recipientId: receipt.recipientId,
    replyToMessageId: receipt.replyToMessageId,
    stage: receipt.stage,
    status: receipt.status,
    timestamp: receipt.timestamp,
    verification: receipt.verification,
  }
}

function requestMessageFormat(
  request: NormalizedDirectMessageChangeRequest,
): DirectMessageFormat | null {
  return request.action === "delete" ? null : request.message.kind
}

function directMessageBodyPreview(
  body: NormalizedDirectMessageReviewBody,
): string | null {
  return body.kind === "timed-embed" ? reviewDirectRuntimeEmbedLayout(timedLayout(body)).text : body.kind === "rich-embeds" ? reviewDirectRichEmbedLayout(body.layout).text : body.kind === "embeds" ? embedLayoutText(body.embeds) : body.kind !== "components-v2"
    ? null
    : reviewComponentLayout(body.components, []).preview
}

function requestChannelId(
  request: NormalizedDirectMessageChangeRequest,
): string | null {
  return request.action === "send" ? null : request.channelId
}

function requestMessageId(
  request: NormalizedDirectMessageChangeRequest,
): string | null {
  return request.action === "edit" || request.action === "delete"
    ? request.messageId
    : null
}

function operationReceipt(options: {
  activityId: string
  channelId?: string | null
  error?: string | null
  messageId?: string | null
  plan: DirectMessagePlan
  request: NormalizedDirectMessageChangeRequest
  requestDigest: string
  stage: DirectMessageReceiptStage
  status: DirectMessageOperationReceipt["status"]
  timestamp: string
  verification?: "match" | null
}): DirectMessageOperationReceipt {
  const attachmentSizeBytes = options.request.action !== "delete"
    && options.request.message.kind === "attachment"
      ? options.plan.file?.sizeBytes ?? null
      : null
  if (
    options.request.action !== "delete"
    && options.request.message.kind === "attachment"
    && attachmentSizeBytes === null
  ) {
    throw new DirectMessageEvidenceError(
      "Discord direct-message receipt lacks reviewed attachment size evidence",
    )
  }
  return {
    action: options.request.action,
    activityId: options.activityId,
    attachmentSizeBytes,
    channelId: options.channelId === undefined
      ? requestChannelId(options.request)
      : options.channelId,
    error: options.error ?? null,
    kind: "direct-message-change",
    messageFormat: requestMessageFormat(options.request),
    messageId: options.messageId === undefined
      ? requestMessageId(options.request)
      : options.messageId,
    operationKeyHash: options.request.operationKeyHash,
    planDigest: options.plan.digest,
    recipientId: options.request.recipientId,
    replyToMessageId: options.request.action === "reply"
      ? options.request.replyToMessageId
      : options.request.action === "edit"
        ? options.plan.current?.replyToMessageId ?? null
        : null,
    requestDigest: options.requestDigest,
    schemaVersion: 2,
    stage: options.stage,
    status: options.status,
    timestamp: options.timestamp,
    verification: options.verification ?? null,
  }
}

function activityEntry(
  receipt: DirectMessageOperationReceipt,
): DirectMessageActivity {
  return {
    action: receipt.action,
    channelId: receipt.channelId,
    error: receipt.error,
    id: receipt.activityId,
    kind: "direct-message-change",
    messageFormat: receipt.messageFormat,
    messageId: receipt.messageId,
    operationKeyHash: receipt.operationKeyHash,
    planDigest: receipt.planDigest,
    recipientId: receipt.recipientId,
    replyToMessageId: receipt.replyToMessageId,
    requestDigest: receipt.requestDigest,
    schemaVersion: SCHEMA_VERSION,
    stage: receipt.stage,
    status: receipt.status as DirectMessageActivityStatus,
    timestamp: receipt.timestamp,
    verification: receipt.verification === "match" ? "match" : null,
  }
}

function knownFailure(error: unknown): boolean {
  return error instanceof DiscordApiError
    && error.status >= 400
    && error.status < 500
    && error.status !== 429
}

type AdmittedRichFailure =
  | {readonly kind:"execution";readonly message:string;readonly result:unknown}
  | {readonly kind:"conflict";readonly receipt:unknown}
  | {readonly kind:"plan";readonly expectedDigest:string;readonly actualDigest:string}

function restoreRichFailure(snapshot: AdmittedRichFailure): Error {
  const error = snapshot.kind === "execution" ? new DirectMessageExecutionError(snapshot.message,frozenSnapshot(snapshot.result)) : snapshot.kind === "conflict" ? new DirectMessageOperationConflictError(frozenSnapshot(snapshot.receipt)) : new DirectMessagePlanChangedError(snapshot.expectedDigest,snapshot.actualDigest)
  return Object.freeze(error)
}

export class DirectMessageService {
  readonly #richContext = new AsyncLocalStorage<{client:DirectMessageServiceClient;admitted:WeakMap<object,AdmittedRichFailure>}>()
  readonly #activityStore: ActivityStore
  readonly #attachmentMaxBytes: number
  readonly #attachmentRoots: readonly string[]
  readonly #client: DirectMessageServiceClient
  readonly #clock: () => Date
  readonly #limiter: InteractionLimiter
  readonly #operationStore: DirectMessageOperationStore
  readonly #planKey: Uint8Array
  readonly #policy: ScopePolicy
  readonly #randomId: () => string
  readonly #verificationKey: Uint8Array
  readonly #writeCoordinator: WriteCoordinator

  constructor(options: DirectMessageServiceOptions) {
    this.#activityStore = options.activityStore
    this.#attachmentMaxBytes = options.attachmentMaxBytes
      ?? DISCORD_LIMITS.attachmentBytes
    this.#attachmentRoots = options.attachmentRoots ?? []
    if (
      !Number.isSafeInteger(this.#attachmentMaxBytes)
      || this.#attachmentMaxBytes < 1
      || this.#attachmentMaxBytes > DISCORD_LIMITS.attachmentBytes
    ) {
      throw new RangeError(
        "Discord direct-message attachment byte limit is invalid",
      )
    }
    this.#client = options.client
    this.#clock = options.clock ?? (() => new Date())
    this.#limiter = options.limiter ?? new InteractionLimiter({
      maxWritesPerMinute: CONNECTOR_LIMITS.directMessageMaxWritesPerMinute,
      minWriteIntervalMs: CONNECTOR_LIMITS.directMessageMinWriteIntervalMs,
    })
    this.#operationStore = directMessageOperationStore(options.operationStore)
    this.#planKey = options.planKey ?? createReviewedPlanKey()
    this.#policy = options.policy
    this.#randomId = options.randomId ?? randomUUID
    this.#verificationKey = options.verificationKey
    this.#writeCoordinator = options.writeCoordinator
  }

  #clientForRequest(): DirectMessageServiceClient { return this.#richContext.getStore()?.client ?? this.#client }

  #admitFailure<T extends Error>(error: T): T {
    const context=this.#richContext.getStore()
    if (context) {
      const prototype=Object.getPrototypeOf(error)
      if (prototype === DirectMessageExecutionError.prototype) context.admitted.set(error,Object.freeze({kind:"execution",message:error.message,result:captureDirectRichEmbedValue((error as unknown as DirectMessageExecutionError).result)}))
      else if (prototype === DirectMessageOperationConflictError.prototype) context.admitted.set(error,Object.freeze({kind:"conflict",receipt:captureDirectRichEmbedValue((error as unknown as DirectMessageOperationConflictError).receipt)}))
      else if (prototype === DirectMessagePlanChangedError.prototype) {
        const value=error as unknown as DirectMessagePlanChangedError
        if (typeof value.expectedDigest !== "string" || typeof value.actualDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(value.expectedDigest) || !REVIEWED_PLAN_DIGEST_PATTERN.test(value.actualDigest)) throw new DirectMessageEvidenceError("Rich embed DM plan evidence is invalid")
        context.admitted.set(error,Object.freeze({kind:"plan",expectedDigest:value.expectedDigest,actualDigest:value.actualDigest}))
      }
    }
    return error
  }

  #withRichContext<T>(options: RequestOptions, action: DirectMessageAction | "get" | "list", operation: (captured: RequestOptions) => Promise<T>, caption = false): Promise<T> {
    const capturedOptions = captureRichOptions(options)
    const selected: Record<string, unknown> = Object.create(null) as Record<string,unknown>
    const names = ["getCurrentApplication","getCurrentUser","getDirectMessageChannel",
      ...(action === "list" ? ["listDirectMessages"] : ["getDirectMessage"]),
      ...(action === "send" ? ["getDirectMessageUser","createDirectMessageChannel","createDirectRichEmbedMessage"] : []),
      ...(action === "edit" ? [caption ? "editDirectEmbedCaptionMessage" : "editDirectRichEmbedMessage"] : []),
      ...(action === "delete" ? ["deleteDirectMessage"] : [])]
    for (const name of names) {
      let current: object | null = this.#client
      let descriptor: PropertyDescriptor | undefined
      for (let depth=0; current && current !== Object.prototype && depth<RICH_PROTOTYPE_LIMIT; depth++) {
        if (utilTypes.isProxy(current)) throw new DirectMessageEvidenceError("Rich embed DM selected transport is invalid")
        descriptor = Object.getOwnPropertyDescriptor(current,name)
        if (descriptor) break
        current = Object.getPrototypeOf(current) as object | null
      }
      if (!descriptor) throw new DirectMessageEvidenceError("Rich embed DM selected transport is unavailable")
      if (!Object.hasOwn(descriptor,"value") || typeof descriptor.value !== "function" || utilTypes.isProxy(descriptor.value)) throw new DirectMessageEvidenceError("Rich embed DM selected transport is invalid")
      const port = descriptor.value as (...args: unknown[]) => Promise<unknown>, client = this.#client, apply = Reflect.apply
      selected[name] = async (...args: unknown[]) => {
        captureRichOptions(capturedOptions)
        try {
          const result: unknown = await apply(port,client,args)
          captureRichOptions(capturedOptions)
          return name === "deleteDirectMessage" ? result : captureDirectRichEmbedValue(result)
        } catch(error) { throw richPortError(error,name.startsWith("create") ? "POST" : name.startsWith("edit") ? "PATCH" : name.startsWith("delete") ? "DELETE" : "GET") }
      }
    }
    const context = {client:Object.freeze(selected) as unknown as DirectMessageServiceClient,admitted:new WeakMap<object,AdmittedRichFailure>()}
    return this.#richContext.run(context, async () => {
      try { return await operation(capturedOptions) }
      catch(error) {
        if (error && typeof error === "object" && !utilTypes.isProxy(error)) { const snapshot=context.admitted.get(error); if (snapshot) throw restoreRichFailure(snapshot) }
        throw richBoundaryError(error)
      }
    })
  }

  #assertActionPolicy(request: NormalizedDirectMessageChangeRequest): void {
    if (isCaptionRequest(request) && typeof this.#clientForRequest().editDirectEmbedCaptionMessage !== "function") throw new DirectMessageEvidenceError("Embed caption DM write transport is unavailable")
    if ((isRichRequest(request) || isTimedRequest(request)) && typeof this.#clientForRequest()[request.action === "send" ? "createDirectRichEmbedMessage" : "editDirectRichEmbedMessage"] !== "function") throw new DirectMessageEvidenceError("Rich embed DM write transport is unavailable")
    if (isEmbedRequest(request) && typeof this.#clientForRequest()[request.action === "send" ? "createDirectEmbedMessage" : "editDirectEmbedMessage"] !== "function") throw new DirectMessageEvidenceError("Static embed DM write transport is unavailable")
    if (
      request.action !== "delete"
      && request.message.kind === "components-v2"
    ) {
      this.#policy.assertComponentLinkOrigins(
        reviewComponentLayout(request.message.components, []).linkOrigins,
      )
    }
    if (request.action === "send" || request.action === "reply") {
      if (request.message.kind === "attachment") {
        this.#policy.assertDirectMessageAttachmentAllowed(request.recipientId)
      } else {
        this.#policy.assertDirectMessageDeliveryAllowed(request.recipientId)
      }
    } else if (request.action === "edit") {
      this.#policy.assertDirectMessageEditingAllowed(request.recipientId)
    } else {
      this.#policy.assertDirectMessageDeletionAllowed(request.recipientId)
    }
  }

  #file(
    request: NormalizedDirectMessageChangeRequest,
  ): Promise<AttachmentFileSnapshot | null> {
    if (
      request.action === "delete"
      || request.message.kind !== "attachment"
    ) return Promise.resolve(null)
    return readDirectAttachmentFileSnapshot({
      filePath: request.message.filePath,
      maxBytes: this.#attachmentMaxBytes,
      planKey: this.#planKey,
      roots: this.#attachmentRoots,
    })
  }

  async #identity(
    applicationId: string,
    botId: string,
    options: RequestOptions,
    strict = false,
  ): Promise<void> {
    assertSnowflake(applicationId, "Discord connector application ID")
    assertSnowflake(botId, "Discord connector bot ID")
    if (strict) {
      assertCanonicalId(applicationId)
      assertCanonicalId(botId)
    }
    const application = await this.#clientForRequest().getCurrentApplication(options)
    const user = await this.#clientForRequest().getCurrentUser(options)
    assertPinnedIdentity(application, user, applicationId, botId)
    if (strict && (application.bot?.id !== botId || application.bot.bot !== true || user.system !== undefined && user.system !== false)) throw new DirectMessageEvidenceError("Static embed DM connector identity is incomplete")
  }

  async #channel(
    recipientId: string,
    channelId: string,
    options: RequestOptions,
  ): Promise<DiscordDirectMessageChannelEvidence> {
    const channel = await this.#clientForRequest().getDirectMessageChannel(
      channelId,
      recipientId,
      options,
    )
    assertEligibleRecipient(channel.recipient, recipientId)
    return channel
  }

  async #buildPlan(
    applicationId: string,
    botId: string,
    request: NormalizedDirectMessageChangeRequest,
    options: RequestOptions,
  ): Promise<{ evidence: PlanEvidence; plan: DirectMessagePlan }> {
    this.#assertActionPolicy(request)
    if (isStrictEmbedRequest(request)) {
      for (const id of [applicationId, botId, request.recipientId, ...(request.action === "edit" ? [request.channelId, request.messageId] : [])]) assertCanonicalId(id)
    }
    await this.#identity(applicationId, botId, options, isStrictEmbedRequest(request))
    let channel: DiscordDirectMessageChannelEvidence | null = null
    let current: DirectMessageView | null = null
    let strictCurrentEvidence: unknown = null
    let file: AttachmentFileSnapshot | null = null
    let recipient: DiscordDirectMessageUserEvidence
    if (request.action === "send") {
      const evidence = await Promise.all([
        this.#clientForRequest().getDirectMessageUser(
          request.recipientId,
          options,
        ),
        this.#file(request),
      ])
      recipient = evidence[0]
      file = evidence[1]
      assertEligibleRecipient(recipient, request.recipientId)
      if (isStrictEmbedRequest(request) && (recipient.bot !== false || recipient.system !== false || !Number.isSafeInteger(recipient.unknownFieldCount) || recipient.unknownFieldCount < 0)) throw new DirectMessageEvidenceError("Static embed DM recipient evidence is incomplete")
    } else {
      channel = await this.#channel(
        request.recipientId,
        request.channelId,
        options,
      )
      recipient = channel.recipient
      if (isStrictEmbedRequest(request)) assertStaticChannel(channel, request.channelId, request.recipientId)
      const targetId = request.action === "reply"
        ? request.replyToMessageId
        : request.messageId
      const [message, fileSnapshot] = await Promise.all([
        this.#clientForRequest().getDirectMessage(
          request.channelId,
          targetId,
          options,
        ),
        this.#file(request),
      ])
      file = fileSnapshot
      current = (isRichRequest(request) || isCaptionRequest(request) || isTimedRequest(request) ? projectRichMessage : projectDirectMessage)(
        message,
        request.channelId,
        botId,
        request.recipientId,
        targetId,
      )
      if (isStrictEmbedRequest(request) || request.action === "delete" && ["static-embeds","rich-embeds"].includes(current.presentation)) {
        assertStaticEnvelope(message)
        if (request.action === "delete") {
          for (const id of [applicationId, botId, request.recipientId, request.channelId, request.messageId]) assertCanonicalId(id)
          assertStaticChannel(channel, request.channelId, request.recipientId)
          await this.#identity(applicationId, botId, options, true)
        }
        strictCurrentEvidence = { reference: message.message_reference ?? null, editedTimestamp: message.edited_timestamp, tts: message.tts }
        if (isRichRequest(request) || isCaptionRequest(request) || isTimedRequest(request) || current.presentation === "rich-embeds") strictCurrentEvidence = { message: captureDirectRichEmbedValue(message), embeds: RICH_OBSERVATIONS.has(current) ? directRichEmbedResponseWitness(RICH_OBSERVATIONS.get(current)!) : null }
      }
      if (request.action === "edit") {
        assertEditableBotMessage(current, request.message)
      } else if (request.action === "delete") {
        assertDeletableBotMessage(current)
      }
    }
    const richPurpose = isRichRequest(request) || isCaptionRequest(request) || isTimedRequest(request) || request.action === "delete" && current?.presentation === "rich-embeds"
    const richCurrentEvidence = richPurpose && current !== null ? reviewedPlanDigest(this.#planKey,{domain:isTimedRequest(request) ? "guildcontrol-direct-message-runtime-embed-current-message.v1" : isCaptionRequest(request) ? "guildcontrol-direct-message-embed-caption-current-message.v1" : "guildcontrol-direct-message-rich-embed-current-message.v1",current,provider:strictCurrentEvidence}) : null
    const desiredMessage = request.action === "delete" ? null : request.message.kind === "embeds" || request.message.kind === "rich-embeds" || request.message.kind === "timed-embed"
      ? { ...request.message, content: request.message.contentMode === "preserve" ? current?.content || null : request.message.content }
      : request.message
    const effect = !isTimedRequest(request) && request.action === "edit"
      && current !== null
      && messageMatchesBody(
        current,
        desiredMessage as NormalizedDirectMessageReviewBody,
        current.replyToMessageId,
        null, current,
      )
        ? "none"
        : "change"
    if ((desiredMessage?.kind === "embeds" || desiredMessage?.kind === "rich-embeds" || desiredMessage?.kind === "timed-embed") && desiredMessage.content !== null) {
      assertStaticPlaintext(desiredMessage.content)
    }
    if (desiredMessage?.kind === "rich-embeds" && (request.action === "send" || request.action === "edit")) assertRichWireBudget(desiredMessage,request.action)
    const desiredComponentReview = desiredMessage?.kind === "components-v2"
      ? reviewComponentLayout(desiredMessage.components, [])
      : null
    const richReview = desiredMessage?.kind === "timed-embed" ? reviewDirectRuntimeEmbedLayout(timedLayout(desiredMessage)) : desiredMessage?.kind === "rich-embeds" ? reviewDirectRichEmbedLayout(desiredMessage.layout) : null
    const desiredPreview = desiredMessage === null
      ? null
      : directMessageBodyPreview(desiredMessage)
    const desiredReply = request.action === "reply"
      ? request.replyToMessageId
      : request.action === "edit"
        ? current?.replyToMessageId ?? null
        : null
    const risks = [
      "The operation affects a private conversation with one exact configured user",
      "Exact recipient scope verifies connector policy but does not prove consent or prior contact",
      "Discord direct-message mutations are never retried automatically",
    ]
    if (request.action === "delete") {
      risks.push("Deletion is irreversible and the connector performs no rollback")
    }
    const warnings = [
      "Message text, component layouts, link destinations, file paths, attachment metadata, previews, and review text are transient and never enter durable records",
      "All mentions are suppressed, including reply-author notifications",
      "A 429 or ambiguous transport outcome quarantines the exact operation for review",
    ]
    if (request.action === "send") {
      warnings.push(
        "Planning does not open a DM channel; approved execution may create one before sending",
      )
    }
    if (
      request.action !== "delete"
      && request.message.kind === "components-v2"
    ) {
      warnings.push(
        "Components V2 is irreversible for each created private message and same-format edits cannot remove it",
        ...(desiredComponentReview !== null && desiredComponentReview.linkUrls.length > 0
          ? [
              "Link buttons use exact configured HTTPS origins, open externally, and grant no callback authority",
              "The connector does not fetch links or verify redirects or final destinations",
              "The static layout registers no custom-ID button, select, modal, media, file, or callback authority",
            ]
          : ["The static layout registers no button, select, modal, media, file, or callback authority"]),
      )
    }
    if (
      request.action !== "delete"
      && request.message.kind === "attachment"
    ) {
      risks.push(
        "The operation discloses the exact reviewed local file bytes, filename, and optional description to Discord and one private recipient",
      )
      warnings.push(
        "Execution uploads one fresh in-memory file snapshot and never retries or rolls back the multipart request",
        "Discord exposes no remote attachment content digest, so restart verification compares receipt-bound metadata without downloading the file",
      )
    }
    if (isTimedRequest(request)) warnings.push(...reviewDirectRuntimeEmbedLayout(timedLayout(request.message)).warnings)
    else if (richPurpose) warnings.push(...reviewDirectRichEmbedLayout(desiredMessage?.kind === "rich-embeds" ? desiredMessage.layout : isCaptionRequest(request) ? captionLayout(current!) : current!.richEmbed!.layout).warnings)
    let plannedFile: DirectMessagePlan["file"] = null
    if (file !== null) {
      if (
        request.action === "delete"
        || request.message.kind !== "attachment"
      ) {
        throw new DirectMessageEvidenceError(
          "Discord direct-message file evidence does not match the requested body",
        )
      }
      plannedFile = {
        ...file.review,
        description: request.message.description,
        filename: request.message.filename,
        maxBytes: this.#attachmentMaxBytes,
      }
    }
    const digest = reviewedPlanDigest(this.#planKey, {
      applicationId,
      botId,
      channel,
      current,
      strictCurrentEvidence,
      ...(richPurpose ? {richCurrentEvidence} : {}),
      desired: {
        linkOrigins: desiredComponentReview?.linkOrigins ?? [],
        linkUrls: richReview ? richReview.destinations.map(destination => destination.url) : desiredComponentReview?.linkUrls ?? [],
        message: desiredMessage,
        preview: desiredPreview,
        replyToMessageId: desiredReply,
      },
      domain: isTimedRequest(request) ? "guildcontrol-direct-message-runtime-embed-plan.v1" : isCaptionRequest(request) ? "guildcontrol-direct-message-embed-caption-plan.v1" : richPurpose ? "guildcontrol-direct-message-rich-embed-plan.v1" : "guildcontrol-direct-message-plan.v3",
      effect,
      file: file === null
        ? null
        : {
            binding: file.binding,
            contentDigest: file.contentDigest,
            review: file.review,
          },
      mentionPolicy: MENTION_POLICY,
      rateLimit: {
        globalWritesPerMinute: CONNECTOR_LIMITS.directMessageMaxWritesPerMinute,
        minimumRecipientIntervalMs: CONNECTOR_LIMITS.directMessageMinWriteIntervalMs,
      },
      recipient,
      request,
      risks,
      warnings,
    })
    const plan: DirectMessagePlan = {
      action: request.action,
      applicationId,
      botId,
      channel: channel === null
        ? null
        : {
            exactOneToOne: true,
            id: channel.id,
            unknownFieldCount: channel.unknownFieldCount,
          },
      createdAt: this.#clock().toISOString(),
      current,
      desired: {
        linkOrigins: desiredComponentReview?.linkOrigins ?? [],
        linkUrls: richReview ? richReview.destinations.map(destination => destination.url) : desiredComponentReview?.linkUrls ?? [],
        message: desiredMessage,
        preview: desiredPreview,
        replyToMessageId: desiredReply,
      },
      digest,
      effect,
      file: plannedFile,
      mentionPolicy: MENTION_POLICY,
      operationKeyHash: request.operationKeyHash,
      privacy: PRIVACY,
      rateLimit: {
        globalWritesPerMinute: CONNECTOR_LIMITS.directMessageMaxWritesPerMinute,
        minimumRecipientIntervalMs: CONNECTOR_LIMITS.directMessageMinWriteIntervalMs,
      },
      recipient: {
        bot: false,
        eligible: true,
        id: recipient.id,
        system: false,
        unknownFieldCount: recipient.unknownFieldCount,
      },
      reviewReason: request.reviewReason,
      risks,
      schemaVersion: SCHEMA_VERSION,
      status: effect === "none" ? "already-current" : "planned",
      warnings,
      writeRequired: effect === "change",
    }
    return { evidence: { channel, current, file, recipient }, plan }
  }

  async list(
    applicationId: string,
    botId: string,
    recipientId: string,
    channelId: string,
    options: {
      beforeMessageId?: string
      limit?: number
      request?: RequestOptions
    } = {},
  ): Promise<DirectMessagePage> {
    const request = ownSelector(options,"request") as RequestOptions | undefined
    const beforeMessageId = ownSelector(options,"beforeMessageId") as string | undefined
    const limit = ownSelector(options,"limit") as number | undefined
    return this.#withRichContext(request ?? {},"list",captured => this.#listCaptured(applicationId,botId,recipientId,channelId,{...(beforeMessageId === undefined ? {} : {beforeMessageId}),...(limit === undefined ? {} : {limit}),request:captured}))
  }

  async #listCaptured(
    applicationId: string,
    botId: string,
    recipientId: string,
    channelId: string,
    options: {
      beforeMessageId?: string
      limit?: number
      request?: RequestOptions
    } = {},
  ): Promise<DirectMessagePage> {
    assertSnowflake(recipientId, "Discord direct-message recipient ID")
    assertSnowflake(channelId, "Discord direct-message channel ID")
    if (options.beforeMessageId !== undefined) {
      assertSnowflake(
        options.beforeMessageId,
        "Discord direct-message history cursor",
      )
    }
    const limit = options.limit ?? CONNECTOR_LIMITS.directMessagePageDefault
    if (
      !Number.isInteger(limit)
      || limit < 1
      || limit > CONNECTOR_LIMITS.directMessagePage
    ) {
      throw new RangeError(
        `Discord direct-message page limit must be 1-${CONNECTOR_LIMITS.directMessagePage}`,
      )
    }
    this.#policy.assertDirectMessageAuditAllowed(recipientId)
    await this.#identity(applicationId, botId, options.request ?? {})
    const channel = await this.#channel(recipientId, channelId, options.request ?? {})
    const messages = await this.#clientForRequest().listDirectMessages(channelId, {
      ...options.request,
      ...(options.beforeMessageId === undefined
        ? {}
        : { before: options.beforeMessageId }),
      limit,
    })
    if (!Array.isArray(messages) || messages.length > limit) {
      throw new DirectMessageEvidenceError(
        "Discord returned an invalid direct-message history page",
      )
    }
    const projected = Array.from(messages, (message) => projectDirectMessage(
      message,
      channelId,
      botId,
      recipientId,
    ))
    if (projected.some(message => message.presentation === "rich-embeds")) {
      assertStaticChannel(channel,channelId,recipientId)
      await this.#identity(applicationId,botId,options.request ?? {},true)
    }
    return {
      channelId,
      messages: projected,
      nextBeforeMessageId: projected.length === limit
        ? projected.at(-1)?.id ?? null
        : null,
      recipientId,
      schemaVersion: SCHEMA_VERSION,
    }
  }

  async get(
    applicationId: string,
    botId: string,
    recipientId: string,
    channelId: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<DirectMessageView> {
    return this.#withRichContext(options,"get",captured => this.#getCaptured(applicationId,botId,recipientId,channelId,messageId,captured))
  }

  async #getCaptured(
    applicationId: string,
    botId: string,
    recipientId: string,
    channelId: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<DirectMessageView> {
    assertSnowflake(recipientId, "Discord direct-message recipient ID")
    assertSnowflake(channelId, "Discord direct-message channel ID")
    assertSnowflake(messageId, "Discord direct-message message ID")
    this.#policy.assertDirectMessageAuditAllowed(recipientId)
    await this.#identity(applicationId, botId, options)
    const channel = await this.#channel(recipientId, channelId, options)
    const projected = projectDirectMessage(
      await this.#clientForRequest().getDirectMessage(channelId, messageId, options),
      channelId,
      botId,
      recipientId,
      messageId,
    )
    if (projected.presentation === "rich-embeds") {
      assertStaticChannel(channel,channelId,recipientId)
      await this.#identity(applicationId,botId,options,true)
    }
    return projected
  }

  async plan(
    applicationId: string,
    botId: string,
    request: DirectMessageChangeRequest,
    options: RequestOptions = {},
  ): Promise<DirectMessagePlan> {
    request = captureRichRequest(request)
    const caption = ownSelector(request,"action") !== "delete" && ownSelector(ownSelector(request,"message"),"kind") === "embed-caption"
    const timed = ownSelector(request,"action") !== "delete" && ownSelector(ownSelector(request,"message"),"kind") === "timed-embed"
    if (caption || timed) { assertCanonicalId(applicationId); assertCanonicalId(botId) }
    const selected = caption || timed || ownSelector(request,"action") === "delete" || ownSelector(ownSelector(request,"message"),"kind") === "rich-embeds"
    return selected ? this.#withRichContext(options,request.action,captured => this.#planCaptured(applicationId,botId,request,captured),caption) : this.#richContext.exit(() => this.#planCaptured(applicationId,botId,request,options))
  }

  async #planCaptured(
    applicationId: string,
    botId: string,
    request: DirectMessageChangeRequest,
    options: RequestOptions = {},
  ): Promise<DirectMessagePlan> {
    options = { ...options }
    return this.#buildPlan(
      applicationId,
      botId,
      normalizeDirectMessageChangeRequest(request),
      options,
    ).then(({ plan }) => plan)
  }

  async #verifyReceipt(
    applicationId: string,
    botId: string,
    request: NormalizedDirectMessageChangeRequest,
    receipt: DirectMessageOperationReceipt,
    options: RequestOptions,
    strictStaticDelete = false,
  ): Promise<DirectMessageVerificationResult> {
    const strict = isStrictEmbedRequest(request) || strictStaticDelete
    let requestMatched = !isStrictEmbedRequest(request)
    const base = {
      action: request.action,
      activityId: receipt.activityId,
      channelId: receipt.channelId,
      messageId: receipt.messageId,
      operationKeyHash: request.operationKeyHash,
      planDigest: receipt.planDigest,
      receiptStage: receipt.stage,
      receiptStatus: receipt.status,
      recipientId: request.recipientId,
      requestMatched,
      schemaVersion: SCHEMA_VERSION,
      timestamp: receipt.timestamp,
    }
    if (
      receipt.action !== request.action
      || receipt.messageFormat !== requestMessageFormat(request)
      || receipt.recipientId !== request.recipientId
      || receipt.channelId !== null
        && requestChannelId(request) !== null
        && receipt.channelId !== requestChannelId(request)
      || (
        request.action === "edit" || request.action === "delete"
          ? receipt.messageId !== request.messageId
          : request.action === "reply"
            && receipt.replyToMessageId !== request.replyToMessageId
      )
    ) {
      return {
        ...base,
        readbackMatched: false,
        reason: "receipt-target-mismatch",
        status: "blocked",
      }
    }
    if (
      receipt.status === "pending"
      || receipt.status === "failed"
      || receipt.status === "uncertain"
        && (receipt.channelId === null || receipt.messageId === null)
    ) {
      return {
        ...base,
        readbackMatched: false,
        reason: receipt.status === "pending"
          ? "operation-pending"
          : receipt.status === "failed"
            ? "operation-failed"
            : "operation-uncertain",
        status: "blocked",
      }
    }
    if (strict) {
      assertCanonicalId(request.recipientId)
      assertCanonicalId(receipt.channelId)
      assertCanonicalId(receipt.messageId)
    }
    await this.#identity(applicationId, botId, options, strict)
    const channel = await this.#channel(
      request.recipientId,
      receipt.channelId as string,
      options,
    )
    if (strict) assertStaticChannel(channel, receipt.channelId as string, request.recipientId)
    let matched = false
    if (request.action === "delete") {
      try {
        await this.#clientForRequest().getDirectMessage(
          receipt.channelId as string,
          receipt.messageId as string,
          options,
        )
      } catch (error) {
        if (strict ? strictMessageAbsent(error) : error instanceof DiscordApiError && error.status === 404) matched = true
        else throw error
      }
    } else {
      try {
        const observed = (isRichRequest(request) || isCaptionRequest(request) || isTimedRequest(request) ? projectRichMessage : projectDirectMessage)(
          await this.#clientForRequest().getDirectMessage(
            receipt.channelId as string,
            receipt.messageId as string,
            options,
          ),
          receipt.channelId as string,
          botId,
          request.recipientId,
          receipt.messageId as string,
        )
        let expectedBody = request.message
        if (isEmbedRequest(request) && request.message.kind === "embeds") {
          assertStaticEnvelopeEvidenceView(observed)
          const effective = { ...request.message, content: request.message.contentMode === "preserve" ? observed.content || null : request.message.content }
          if (!matchingDigest(receipt.requestDigest, embedRequestDigest(this.#verificationKey, applicationId, botId, request, effective, request.action === "edit" ? receipt.replyToMessageId : null))) {
            return { ...base, requestMatched: false, readbackMatched: false, reason: "request-mismatch", status: "blocked" }
          }
          expectedBody = effective
          requestMatched = true
        }
        if (isRichRequest(request) && request.message.kind === "rich-embeds") {
          const effective = {...request.message,content:request.message.contentMode === "preserve" ? observed.content || null : request.message.content}
          if (!matchingDigest(receipt.requestDigest,richEmbedRequestDigest(this.#verificationKey,applicationId,botId,request,effective,request.action === "edit" ? receipt.replyToMessageId : null))) return {...base,requestMatched:false,readbackMatched:false,reason:"request-mismatch",status:"blocked"}
          expectedBody = effective; requestMatched = true
        }
        if (isTimedRequest(request)) {
          const snapshot = RICH_OBSERVATIONS.get(observed), layout = snapshot ? candidateDirectRuntimeEmbedLayout(timedLayout(request.message),snapshot) : null
          if (!layout) return {...base,requestMatched:false,readbackMatched:false,reason:"request-mismatch",status:"blocked"}
          const effective: NormalizedDirectMessageRichEmbedBody = {kind:"rich-embeds",layout,content:request.message.contentMode === "preserve" ? observed.content || null : request.message.content,contentMode:request.message.contentMode}
          if (!matchingDigest(receipt.requestDigest,timedEmbedRequestDigest(this.#verificationKey,applicationId,botId,request,effective,request.action === "edit" ? receipt.replyToMessageId : null)) || !matchDirectRuntimeEmbedResponse(timedLayout(request.message),layout,snapshot!)) return {...base,requestMatched:false,readbackMatched:false,reason:"request-mismatch",status:"blocked"}
          expectedBody = effective; requestMatched = true
        }
        if (isCaptionRequest(request)) {
          if (!matchingDigest(receipt.requestDigest,captionRequestDigest(this.#verificationKey,applicationId,botId,request,observed))) return {...base,requestMatched:false,readbackMatched:false,reason:"request-mismatch",status:"blocked"}
          requestMatched = true
        }
        matched = messageMatchesBody(
          observed,
          expectedBody,
          request.action === "reply"
            ? request.replyToMessageId
            : request.action === "edit"
              ? receipt.replyToMessageId
              : null,
          receipt.attachmentSizeBytes,
          isCaptionRequest(request) ? observed : undefined,
        )
      } catch (error) {
        if (!(error instanceof DiscordApiError && error.status === 404)) throw error
      }
    }
    return {
      ...base,
      readbackMatched: matched,
      requestMatched,
      reason: matched ? "verified" : "message-drifted",
      status: matched ? "verified" : "drifted",
    }
  }

  async verify(
    applicationId: string,
    botId: string,
    requestValue: DirectMessageChangeRequest,
    options: RequestOptions = {},
  ): Promise<DirectMessageVerificationResult> {
    requestValue = captureRichRequest(requestValue)
    const caption = ownSelector(requestValue,"action") !== "delete" && ownSelector(ownSelector(requestValue,"message"),"kind") === "embed-caption"
    const timed = ownSelector(requestValue,"action") !== "delete" && ownSelector(ownSelector(requestValue,"message"),"kind") === "timed-embed"
    if (caption || timed) { assertCanonicalId(applicationId); assertCanonicalId(botId) }
    const selected = caption || timed || ownSelector(requestValue,"action") === "delete" || ownSelector(ownSelector(requestValue,"message"),"kind") === "rich-embeds"
    return selected ? this.#withRichContext(options,requestValue.action,captured => this.#verifyCaptured(applicationId,botId,requestValue,captured),caption) : this.#richContext.exit(() => this.#verifyCaptured(applicationId,botId,requestValue,options))
  }

  async #verifyCaptured(
    applicationId: string,
    botId: string,
    requestValue: DirectMessageChangeRequest,
    options: RequestOptions = {},
  ): Promise<DirectMessageVerificationResult> {
    options = { ...options }
    const request = normalizeDirectMessageChangeRequest(requestValue)
    this.#assertActionPolicy(request)
    const requestDigest = directMessageRequestDigest(
      this.#verificationKey,
      applicationId,
      botId,
      request,
    )
    const receipt = await this.#operationStore.getDirectMessage(
      "direct-message-change",
      request.operationKeyHash,
    )
    const emptyBase = {
      action: request.action,
      activityId: null,
      channelId: null,
      messageId: null,
      operationKeyHash: request.operationKeyHash,
      planDigest: null,
      readbackMatched: false,
      receiptStage: null,
      receiptStatus: null,
      recipientId: request.recipientId,
      requestMatched: false,
      schemaVersion: SCHEMA_VERSION,
      timestamp: null,
    }
    if (!receipt) {
      return {
        ...emptyBase,
        reason: "operation-not-found",
        status: "not-found",
      }
    }
    const strictStaticDelete = request.action === "delete"
      && (matchingDigest(receipt.requestDigest, staticEmbedDeletionRequestDigest(this.#verificationKey, applicationId, botId, request)) || matchingDigest(receipt.requestDigest,richEmbedDeletionRequestDigest(this.#verificationKey,applicationId,botId,request)))
    if (!isStrictEmbedRequest(request) && !strictStaticDelete && !matchingDigest(receipt.requestDigest, requestDigest)) {
      return {
        ...emptyBase,
        receiptStage: receipt.stage,
        receiptStatus: receipt.status,
        reason: "request-mismatch",
        status: "blocked",
      }
    }
    return this.#verifyReceipt(
      applicationId,
      botId,
      request,
      receipt,
      options,
      strictStaticDelete,
    )
  }

  async execute(
    applicationId: string,
    botId: string,
    requestValue: DirectMessageChangeRequest,
    expectedDigest: string,
    options: RequestOptions = {},
  ): Promise<DirectMessageChangeResult> {
    requestValue = captureRichRequest(requestValue)
    const caption = ownSelector(requestValue,"action") !== "delete" && ownSelector(ownSelector(requestValue,"message"),"kind") === "embed-caption"
    const timed = ownSelector(requestValue,"action") !== "delete" && ownSelector(ownSelector(requestValue,"message"),"kind") === "timed-embed"
    if (caption || timed) { assertCanonicalId(applicationId); assertCanonicalId(botId) }
    const selected = caption || timed || ownSelector(requestValue,"action") === "delete" || ownSelector(ownSelector(requestValue,"message"),"kind") === "rich-embeds"
    if (selected && typeof expectedDigest !== "string") throw new RangeError("Rich embed DM plan digest is invalid")
    return selected ? this.#withRichContext(options,requestValue.action,captured => this.#executeCaptured(applicationId,botId,requestValue,expectedDigest,captured),caption) : this.#richContext.exit(() => this.#executeCaptured(applicationId,botId,requestValue,expectedDigest,options))
  }

  async #executeCaptured(
    applicationId: string,
    botId: string,
    requestValue: DirectMessageChangeRequest,
    expectedDigest: string,
    options: RequestOptions = {},
  ): Promise<DirectMessageChangeResult> {
    options = { ...options }
    const request = normalizeDirectMessageChangeRequest(requestValue)
    if (!REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) {
      throw new RangeError("Discord direct-message plan digest is invalid")
    }
    this.#assertActionPolicy(request)
    const requestDigest = directMessageRequestDigest(
      this.#verificationKey,
      applicationId,
      botId,
      request,
    )
    const existing = await this.#operationStore.getDirectMessage(
      "direct-message-change",
      request.operationKeyHash,
    )
    if (existing) {
      const strictStaticDelete = request.action === "delete"
        && (matchingDigest(existing.requestDigest, staticEmbedDeletionRequestDigest(this.#verificationKey, applicationId, botId, request)) || matchingDigest(existing.requestDigest,richEmbedDeletionRequestDigest(this.#verificationKey,applicationId,botId,request)))
      if (!isStrictEmbedRequest(request) && !strictStaticDelete && !matchingDigest(existing.requestDigest, requestDigest)) {
        throw this.#admitFailure(new DirectMessageOperationConflictError(receiptView(existing)))
      }
      if (
        existing.status === "completed"
        && matchingDigest(existing.planDigest, expectedDigest)
      ) {
        const verification = await this.#verifyReceipt(
          applicationId,
          botId,
          request,
          existing,
          options,
          strictStaticDelete,
        )
        if (verification.status === "verified") {
          return {
            action: request.action,
            activityId: existing.activityId,
            channelId: existing.channelId,
            messageId: existing.messageId,
            operationKeyHash: request.operationKeyHash,
            planDigest: existing.planDigest,
            recipientId: request.recipientId,
            recovered: true,
            schemaVersion: SCHEMA_VERSION,
            status: "completed",
          }
        }
      }
      throw this.#admitFailure(new DirectMessageOperationConflictError(receiptView(existing)))
    }
    let built: { evidence: PlanEvidence; plan: DirectMessagePlan }
    try {
      built = await this.#buildPlan(
        applicationId,
        botId,
        request,
        options,
      )
    } catch (error) {
      if (
        error instanceof DirectMessageEvidenceError
        || error instanceof AttachmentFileError
        || error instanceof DiscordApiError && error.status === 404
      ) {
        throw this.#admitFailure(new DirectMessagePlanChangedError(
          expectedDigest,
          UNAVAILABLE_PLAN_DIGEST,
        ))
      }
      throw error
    }
    const { evidence, plan } = built
    if (plan.digest !== expectedDigest) {
      throw this.#admitFailure(new DirectMessagePlanChangedError(expectedDigest, plan.digest))
    }
    if (plan.effect === "none") {
      return {
        action: request.action,
        activityId: null,
        channelId: requestChannelId(request),
        messageId: requestMessageId(request),
        operationKeyHash: request.operationKeyHash,
        planDigest: plan.digest,
        recipientId: request.recipientId,
        recovered: false,
        schemaVersion: SCHEMA_VERSION,
        status: "already-current",
      }
    }
    const strict = isStrictEmbedRequest(request) || ["static-embeds","rich-embeds"].includes(plan.current?.presentation ?? "")
    const effectiveDigest = isCaptionRequest(request) && plan.current !== null
      ? captionRequestDigest(this.#verificationKey,applicationId,botId,request,plan.current)
      : isRichRequest(request) && plan.desired.message?.kind === "rich-embeds"
      ? richEmbedRequestDigest(this.#verificationKey,applicationId,botId,request,plan.desired.message,plan.desired.replyToMessageId)
      : isEmbedRequest(request) && plan.desired.message?.kind === "embeds"
      ? embedRequestDigest(this.#verificationKey, applicationId, botId, request, plan.desired.message, plan.desired.replyToMessageId)
      : request.action === "delete" && strict
        ? plan.current?.presentation === "rich-embeds" ? richEmbedDeletionRequestDigest(this.#verificationKey,applicationId,botId,request) : staticEmbedDeletionRequestDigest(this.#verificationKey, applicationId, botId, request)
        : requestDigest
    const targets = [writeResourceTarget("user", request.recipientId)]
    if (request.action !== "send") {
      targets.push(writeResourceTarget("channel", request.channelId))
      targets.push(writeResourceTarget(
        "message",
        request.action === "reply" ? request.replyToMessageId : request.messageId,
      ))
    }
    return this.#writeCoordinator.run(
      {
        kind: "direct-message-change",
        operationKeyHash: request.operationKeyHash,
        planDigest: plan.digest,
        targets,
      },
      () => strict ? this.#executeStaticReserved(applicationId, botId, frozenSnapshot(request), effectiveDigest, frozenSnapshot(plan), options) : this.#executeReserved(
        botId,
        request,
        requestDigest,
        plan,
        evidence.file,
        options,
      ),
    )
  }

  async #assertStaticStage(
    applicationId: string, botId: string, request: NormalizedDirectMessageChangeRequest,
    plan: DirectMessagePlan, receipt: DirectMessageOperationReceipt, options: RequestOptions,
    channel?: DiscordDirectMessageChannelEvidence, runtimeBody?: NormalizedDirectMessageRichEmbedBody, runtimeOwnership?: {lost:boolean},
  ): Promise<void> {
    const proof = reviewedPlanDigest(this.#planKey, { applicationId, botId, request, plan, receipt, channel: channel ?? null, ...(runtimeBody ? {runtimeBody} : {}), domain: isTimedRequest(request) ? TIMED_STAGE_DOMAIN : isCaptionRequest(request) ? CAPTION_STAGE_DOMAIN : isRichRequest(request) || plan.current?.presentation === "rich-embeds" ? RICH_STAGE_DOMAIN : "guildcontrol-direct-message-static-stage.v1" })
    const fresh = await this.#buildPlan(applicationId, botId, request, options)
    if (!matchingDigest(fresh.plan.digest, plan.digest)) throw this.#admitFailure(new DirectMessagePlanChangedError(plan.digest, fresh.plan.digest))
    if (channel !== undefined) {
      const currentChannel = await this.#channel(request.recipientId, channel.id, options)
      assertStaticChannel(currentChannel, channel.id, request.recipientId)
      if (!isDeepStrictEqual(isRichRequest(request) || isCaptionRequest(request) || isTimedRequest(request) ? captureDirectRichEmbedValue(currentChannel) : currentChannel, isRichRequest(request) || isCaptionRequest(request) || isTimedRequest(request) ? captureDirectRichEmbedValue(channel) : channel)) throw new DirectMessageEvidenceError("Static embed DM channel evidence changed")
    }
    let stored: DirectMessageOperationReceipt | undefined
    try { stored = await this.#operationStore.getDirectMessage("direct-message-change", request.operationKeyHash) }
    catch (error) { if (runtimeOwnership) runtimeOwnership.lost = true; throw error }
    if (!stored || !isDeepStrictEqual(stored, receipt)
      || !matchingDigest(proof, reviewedPlanDigest(this.#planKey, { applicationId, botId, request, plan, receipt: stored, channel: channel ?? null, ...(runtimeBody ? {runtimeBody} : {}), domain: isTimedRequest(request) ? TIMED_STAGE_DOMAIN : isCaptionRequest(request) ? CAPTION_STAGE_DOMAIN : isRichRequest(request) || plan.current?.presentation === "rich-embeds" ? RICH_STAGE_DOMAIN : "guildcontrol-direct-message-static-stage.v1" }))) {
      if (runtimeOwnership) runtimeOwnership.lost = true
      throw this.#admitFailure(new DirectMessageOperationConflictError({ status: "own-stage-mismatch" }))
    }
    if (isRichRequest(request) || isCaptionRequest(request) || isTimedRequest(request) || plan.current?.presentation === "rich-embeds") captureRichOptions(options)
    else options.signal?.throwIfAborted()
  }

  async #executeStaticReserved(
    applicationId: string, botId: string, request: NormalizedDirectMessageChangeRequest,
    requestDigest: string, plan: DirectMessagePlan, options: RequestOptions,
  ): Promise<DirectMessageChangeResult> {
    const richPurpose = isRichRequest(request) || isCaptionRequest(request) || isTimedRequest(request) || plan.current?.presentation === "rich-embeds"
    const assertDispatchAuthority = () => { if (richPurpose) { captureRichOptions(options); this.#assertActionPolicy(request) } }
    const errorCode = richPurpose ? richErrorCode : strictSafeError
    const definiteFailure = richPurpose ? richKnownFailure : strictKnownFailure
    const raced = await this.#operationStore.getDirectMessage("direct-message-change", request.operationKeyHash)
    if (raced) throw this.#admitFailure(new DirectMessageOperationConflictError({ status: "existing-operation" }))
    let runtimeBody: NormalizedDirectMessageRichEmbedBody | undefined
    const runtimeOwnership = isTimedRequest(request) ? {lost:false} : undefined
    if (isTimedRequest(request)) {
      const layout = resolveDirectRuntimeEmbedLayout(timedLayout(request.message),this.#clock())
      const desired = plan.desired.message
      if (desired?.kind !== "timed-embed") throw new DirectMessageEvidenceError("Timed embed DM effective body is unavailable")
      runtimeBody = frozenSnapshot({kind:"rich-embeds",layout,content:desired.content,contentMode:desired.contentMode})
      assertRichWireBudget(runtimeBody,request.action)
      requestDigest = timedEmbedRequestDigest(this.#verificationKey,applicationId,botId,request,runtimeBody,plan.desired.replyToMessageId)
    }
    this.#limiter.reserve(request.recipientId)
    const activityId = this.#randomId()
    let owned = frozenSnapshot(operationReceipt({ activityId, plan, request, requestDigest, stage: "reserved", status: "pending", timestamp: this.#clock().toISOString() }))
    const reservation = await this.#operationStore.reserveDirectMessage(structuredClone(owned))
    if (!reservation.created || !isDeepStrictEqual(reservation.receipt, owned)) {
      throw this.#admitFailure(new DirectMessageOperationConflictError({ status: "reservation-mismatch" }))
    }
    let channelId = requestChannelId(request)
    let messageId = requestMessageId(request)
    let dispatchStarted = false
    let channelOpened = false
    let messageDispatchStarted = false
    let messageAcknowledged = false
    try {
      await this.#activityStore.append(activityEntry(owned))
      await this.#assertStaticStage(applicationId, botId, request, plan, owned, options, undefined, runtimeBody, runtimeOwnership)
      assertDispatchAuthority()
      if (request.action === "send") {
        dispatchStarted = true
        const channel = frozenSnapshot(await this.#clientForRequest().createDirectMessageChannel(request.recipientId, options))
        assertStaticChannel(channel, channel.id, request.recipientId)
        channelId = channel.id
        channelOpened = true
        owned = frozenSnapshot(operationReceipt({ activityId, channelId, plan, request, requestDigest, stage: "channel-ready", status: "pending", timestamp: this.#clock().toISOString() }))
        await this.#operationStore.checkpointDirectMessage(structuredClone(owned))
        await this.#activityStore.append(activityEntry(owned))
        await this.#assertStaticStage(applicationId, botId, request, plan, owned, options, frozenSnapshot(channel), runtimeBody, runtimeOwnership)
        assertDispatchAuthority()
      }
      if (channelId === null) throw new DirectMessageEvidenceError("Static embed DM lacks an exact channel")
      const body = runtimeBody ?? plan.desired.message
      if (request.action === "delete") {
        dispatchStarted = true
        messageDispatchStarted = true
        await this.#clientForRequest().deleteDirectMessage(channelId, request.messageId, options)
        messageAcknowledged = true
      } else {
        if ((body?.kind !== "embeds" && body?.kind !== "rich-embeds" && body?.kind !== "embed-caption") || request.action === "reply") throw new DirectMessageEvidenceError("Static embed DM body is unavailable")
        dispatchStarted = true
        const nonce = directMessageNonce(request, channelId)
        messageDispatchStarted = true
        const embeds = body.kind === "rich-embeds" ? compileNormalizedDirectRichEmbedLayout(body.layout) : body.kind === "embeds" ? compileNormalizedEmbedLayout(body.embeds) : []
        const response = body.kind === "embed-caption" && request.action === "edit"
          ? await this.#clientForRequest().editDirectEmbedCaptionMessage!(channelId,request.messageId,{content:body.content},options)
          : body.kind === "rich-embeds" ? request.action === "send"
          ? await this.#clientForRequest().createDirectRichEmbedMessage!(channelId,{...(body.content === null ? {} : {content:body.content}),embeds,nonce},options)
          : await this.#clientForRequest().editDirectRichEmbedMessage!(channelId,request.messageId,{content:body.content ?? "",embeds},options)
          : request.action === "send"
          ? await this.#clientForRequest().createDirectEmbedMessage!(channelId, {
              ...(body.content === null ? {} : { content: body.content }), embeds, nonce,
            }, options)
          : await this.#clientForRequest().editDirectEmbedMessage!(channelId, request.messageId, {
              content: body.content ?? "", embeds,
            }, options)
        messageAcknowledged = true
        assertStaticEnvelope(response)
        const projected = (isRichRequest(request) || isCaptionRequest(request) || isTimedRequest(request) ? projectRichMessage : projectDirectMessage)(response, channelId, botId, request.recipientId, request.action === "edit" ? request.messageId : undefined)
        if (!messageMatchesBody(projected, body, plan.desired.replyToMessageId,null,plan.current ?? undefined)
          || !timedMessageMatches(request,runtimeBody,projected)
          || request.action === "send" && Object.hasOwn(response, "nonce") && response.nonce !== nonce) {
          throw new DirectMessageEvidenceError("Static embed DM response does not match the reviewed state")
        }
        messageId = projected.id
      }
      if (messageId === null) throw new DirectMessageEvidenceError("Static embed DM message identity is unavailable")
      const dispatched = operationReceipt({ activityId, channelId, messageId, plan, request, requestDigest, stage: "message-dispatched", status: "pending", timestamp: this.#clock().toISOString() })
      await this.#operationStore.checkpointDirectMessage(dispatched)
      if (isTimedRequest(request)) owned = frozenSnapshot(dispatched)
      await this.#activityStore.append(activityEntry(dispatched))
      if (request.action === "delete") {
        try {
          await this.#clientForRequest().getDirectMessage(channelId, messageId, options)
          throw new DirectMessageEvidenceError("Static embed DM deletion readback still contains the message")
        } catch (error) {
          if (!strictMessageAbsent(error)) throw error
        }
      } else {
        const response = await this.#clientForRequest().getDirectMessage(channelId, messageId, options)
        assertStaticEnvelope(response)
        const projected = (isRichRequest(request) || isCaptionRequest(request) || isTimedRequest(request) ? projectRichMessage : projectDirectMessage)(response, channelId, botId, request.recipientId, messageId)
        if (body === null || !messageMatchesBody(projected, body, plan.desired.replyToMessageId,null,plan.current ?? undefined)
          || !timedMessageMatches(request,runtimeBody,projected)
          || request.action === "send" && Object.hasOwn(response, "nonce") && response.nonce !== directMessageNonce(request, channelId)) {
          throw new DirectMessageEvidenceError("Static embed DM readback does not match the reviewed state")
        }
      }
      if (isTimedRequest(request)) {
        const stored = await this.#operationStore.getDirectMessage("direct-message-change",request.operationKeyHash)
        if (!isDeepStrictEqual(captureDirectRichEmbedValue(stored),captureDirectRichEmbedValue(owned))) {
          runtimeOwnership!.lost = true
          throw this.#admitFailure(new DirectMessageOperationConflictError({status:"own-stage-mismatch"}))
        }
        captureRichOptions(options)
      }
    } catch (error) {
      let ownershipLost = runtimeOwnership?.lost ?? false
      if (isTimedRequest(request) && !ownershipLost) {
        try {
          const stored = await this.#operationStore.getDirectMessage("direct-message-change",request.operationKeyHash)
          ownershipLost = !isDeepStrictEqual(captureDirectRichEmbedValue(stored),captureDirectRichEmbedValue(owned))
        } catch { ownershipLost = true }
      }
      const status = ownershipLost ? "uncertain" : !dispatchStarted || (!channelOpened || messageDispatchStarted) && !messageAcknowledged && definiteFailure(error) ? "failed" : "uncertain"
      const terminal = operationReceipt({ activityId, channelId, messageId, error: errorCode(error), plan, request, requestDigest, stage: "terminal", status, timestamp: this.#clock().toISOString() })
      let operationRecordError: string | null = ownershipLost ? "DirectMessageOperationConflictError" : null
      let activityRecordError: string | null = null
      if (!ownershipLost) {
        try { await this.#operationStore.finishDirectMessage(terminal) } catch (failure) { operationRecordError = errorCode(failure) }
        try { await this.#activityStore.append(activityEntry(terminal)) } catch (failure) { activityRecordError = errorCode(failure) }
      }
      throw this.#admitFailure(new DirectMessageExecutionError(richPurpose ? "Rich embed DM did not complete with a verified outcome" : "Static embed DM did not complete with a verified outcome", {
        action: request.action, activityId, activityRecordError, channelId, dispatchStarted, error: errorCode(error), messageId,
        operationKeyHash: request.operationKeyHash, operationRecordError, planDigest: plan.digest, recipientId: request.recipientId, schemaVersion: SCHEMA_VERSION, status,
      }))
    }
    const completed = operationReceipt({ activityId, channelId, messageId, plan, request, requestDigest, stage: "terminal", status: "completed", timestamp: this.#clock().toISOString(), verification: "match" })
    try { await this.#operationStore.finishDirectMessage(completed) } catch (error) {
      await this.#activityStore.append(activityEntry({ ...completed, error: errorCode(error), status: "uncertain", verification: null })).catch(() => undefined)
      throw this.#admitFailure(new DirectMessageExecutionError(richPurpose ? "Rich embed DM completed but its operation receipt failed" : "Static embed DM completed but its operation receipt failed", { action: request.action, activityId, channelId, messageId, operationKeyHash: request.operationKeyHash, operationRecordError: errorCode(error), planDigest: plan.digest, recipientId: request.recipientId, schemaVersion: SCHEMA_VERSION, status: "completed-operation-record-failed" }))
    }
    try { await this.#activityStore.append(activityEntry(completed)) } catch (error) {
      throw this.#admitFailure(new DirectMessageExecutionError(richPurpose ? "Rich embed DM completed but terminal activity failed" : "Static embed DM completed but terminal activity failed", { action: request.action, activityId, activityRecordError: errorCode(error), channelId, messageId, operationKeyHash: request.operationKeyHash, planDigest: plan.digest, recipientId: request.recipientId, schemaVersion: SCHEMA_VERSION, status: "completed-activity-record-failed" }))
    }
    return { action: request.action, activityId, channelId, messageId, operationKeyHash: request.operationKeyHash, planDigest: plan.digest, recipientId: request.recipientId, recovered: false, schemaVersion: SCHEMA_VERSION, status: "completed" }
  }

  async #executeReserved(
    botId: string,
    request: NormalizedDirectMessageChangeRequest,
    requestDigest: string,
    plan: DirectMessagePlan,
    file: AttachmentFileSnapshot | null,
    options: RequestOptions,
  ): Promise<DirectMessageChangeResult> {
    const raced = await this.#operationStore.getDirectMessage(
      "direct-message-change",
      request.operationKeyHash,
    )
    if (raced) throw this.#admitFailure(new DirectMessageOperationConflictError(receiptView(raced)))
    this.#limiter.reserve(request.recipientId)
    const activityId = this.#randomId()
    const reserved = operationReceipt({
      activityId,
      plan,
      request,
      requestDigest,
      stage: "reserved",
      status: "pending",
      timestamp: this.#clock().toISOString(),
    })
    const reservation = await this.#operationStore.reserveDirectMessage(reserved)
    if (!reservation.created) {
      throw this.#admitFailure(new DirectMessageOperationConflictError(
        receiptView(reservation.receipt),
      ))
    }
    try {
      await this.#activityStore.append(activityEntry(reserved))
    } catch (error) {
      const failed = operationReceipt({
        activityId,
        error: safeErrorCode(error),
        plan,
        request,
        requestDigest,
        stage: "terminal",
        status: "failed",
        timestamp: this.#clock().toISOString(),
      })
      await this.#operationStore.finishDirectMessage(failed).catch(() => undefined)
      throw this.#admitFailure(new DirectMessageExecutionError(
        "Discord direct-message change was blocked because pending activity could not be recorded",
        {
          action: request.action,
          activityId,
          error: safeErrorCode(error),
          operationKeyHash: request.operationKeyHash,
          planDigest: plan.digest,
          recipientId: request.recipientId,
          schemaVersion: SCHEMA_VERSION,
          status: "blocked-audit-failed",
        },
      ))
    }

    let channelId = requestChannelId(request)
    let messageId = requestMessageId(request)
    let dispatchStarted = false
    let mutationSucceeded = false
    try {
      if (request.action === "send") {
        dispatchStarted = true
        const channel = await this.#clientForRequest().createDirectMessageChannel(
          request.recipientId,
          options,
        )
        assertEligibleRecipient(channel.recipient, request.recipientId)
        channelId = channel.id
        const checkpoint = operationReceipt({
          activityId,
          channelId,
          plan,
          request,
          requestDigest,
          stage: "channel-ready",
          status: "pending",
          timestamp: this.#clock().toISOString(),
        })
        await this.#operationStore.checkpointDirectMessage(checkpoint)
        await this.#activityStore.append(activityEntry(checkpoint))
      }
      if (channelId === null) {
        throw new DirectMessageEvidenceError(
          "Discord direct-message execution lacks an exact channel identity",
        )
      }
      if (request.action === "send" || request.action === "reply") {
        dispatchStarted = true
        const nonce = directMessageNonce(request, channelId)
        const replyToMessageId = request.action === "reply"
          ? request.replyToMessageId
          : undefined
        let response: DiscordMessage
        if (request.message.kind === "text") {
          response = await this.#clientForRequest().createDirectMessage(
            channelId,
            {
              content: request.message.content,
              nonce,
              ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
            },
            options,
          )
        } else if (request.message.kind === "components-v2") {
          response = await this.#clientForRequest().createDirectComponentMessage(
            channelId,
            {
              components: compileComponentLayout(request.message.components),
              nonce,
              ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
            },
            options,
          )
        } else {
          if (request.message.kind === "embeds" || request.message.kind === "rich-embeds" || request.message.kind === "timed-embed") throw new DirectMessageEvidenceError("Static embed DM requires its reviewed execution path")
          if (file === null) {
            throw new DirectMessageEvidenceError(
              "Discord direct-message execution lacks reviewed attachment bytes",
            )
          }
          response = await this.#clientForRequest().createDirectAttachmentMessage(
            channelId,
            {
              bytes: file.bytes,
              ...(request.message.content === null
                ? {}
                : { content: request.message.content }),
              ...(request.message.description === null
                ? {}
                : { description: request.message.description }),
              filename: request.message.filename,
              nonce,
              ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
            },
            options,
          )
        }
        const projected = projectDirectMessage(
          response,
          channelId,
          botId,
          request.recipientId,
        )
        if (
          !messageMatchesBody(
            projected,
            request.message,
            request.action === "reply" ? request.replyToMessageId : null,
            file?.review.sizeBytes ?? null,
          )
          || response.nonce !== undefined
            && response.nonce !== null
            && String(response.nonce) !== nonce
        ) {
          throw new DirectMessageEvidenceError(
            "Discord direct-message creation response does not match the request",
          )
        }
        messageId = projected.id
        mutationSucceeded = true
      } else if (request.action === "edit") {
        dispatchStarted = true
        const response = request.message.kind === "text"
          ? await this.#clientForRequest().editDirectMessage(
              channelId,
              request.messageId,
              request.message.content,
              options,
            )
          : request.message.kind === "embeds" || request.message.kind === "rich-embeds" || request.message.kind === "embed-caption" || request.message.kind === "timed-embed"
            ? (() => { throw new DirectMessageEvidenceError("Static embed DM requires its reviewed execution path") })()
          : await this.#clientForRequest().editDirectComponentMessage(
              channelId,
              request.messageId,
              {
                components: compileComponentLayout(request.message.components),
                flags: DISCORD_MESSAGE_FLAGS.isComponentsV2,
              },
              options,
            )
        const projected = projectDirectMessage(
          response,
          channelId,
          botId,
          request.recipientId,
          request.messageId,
        )
        if (!messageMatchesBody(
          projected,
          request.message,
          plan.current?.replyToMessageId ?? null,
        )) {
          throw new DirectMessageEvidenceError(
            "Discord direct-message edit response does not match the request",
          )
        }
        messageId = request.messageId
        mutationSucceeded = true
      } else {
        dispatchStarted = true
        await this.#clientForRequest().deleteDirectMessage(
          channelId,
          request.messageId,
          options,
        )
        messageId = request.messageId
        mutationSucceeded = true
      }
      if (messageId === null) {
        throw new DirectMessageEvidenceError(
          "Discord direct-message execution returned no exact message identity",
        )
      }
      const dispatched = operationReceipt({
        activityId,
        channelId,
        messageId,
        plan,
        request,
        requestDigest,
        stage: "message-dispatched",
        status: "pending",
        timestamp: this.#clock().toISOString(),
      })
      await this.#operationStore.checkpointDirectMessage(dispatched)
      await this.#activityStore.append(activityEntry(dispatched))

      if (request.action === "delete") {
        try {
          await this.#clientForRequest().getDirectMessage(channelId, messageId, options)
          throw new DirectMessageEvidenceError(
            "Discord direct-message deletion readback still contains the message",
          )
        } catch (error) {
          if (!(error instanceof DiscordApiError && error.status === 404)) throw error
        }
      } else {
        const observed = projectDirectMessage(
          await this.#clientForRequest().getDirectMessage(channelId, messageId, options),
          channelId,
          botId,
          request.recipientId,
          messageId,
        )
        const expectedReply = request.action === "reply"
          ? request.replyToMessageId
          : request.action === "edit"
            ? plan.current?.replyToMessageId ?? null
            : null
        if (!messageMatchesBody(
          observed,
          request.message,
          expectedReply,
          file?.review.sizeBytes ?? null,
        )) {
          throw new DirectMessageEvidenceError(
            "Discord direct-message readback does not match the requested state",
          )
        }
      }
    } catch (error) {
      const status = !mutationSucceeded && knownFailure(error)
        ? "failed"
        : "uncertain"
      const terminal = operationReceipt({
        activityId,
        channelId,
        error: safeErrorCode(error),
        messageId,
        plan,
        request,
        requestDigest,
        stage: "terminal",
        status,
        timestamp: this.#clock().toISOString(),
      })
      let operationRecordError: string | null = null
      try {
        await this.#operationStore.finishDirectMessage(terminal)
      } catch (receiptError) {
        operationRecordError = safeErrorCode(receiptError)
      }
      let activityRecordError: string | null = null
      try {
        await this.#activityStore.append(activityEntry(terminal))
      } catch (activityError) {
        activityRecordError = safeErrorCode(activityError)
      }
      throw this.#admitFailure(new DirectMessageExecutionError(
        "Discord direct-message change did not complete with a verified successful outcome",
        {
          action: request.action,
          activityId,
          activityRecordError,
          channelId,
          dispatchStarted,
          error: safeErrorCode(error),
          messageId,
          operationKeyHash: request.operationKeyHash,
          operationRecordError,
          planDigest: plan.digest,
          recipientId: request.recipientId,
          schemaVersion: SCHEMA_VERSION,
          status,
        },
      ))
    }
    const completed = operationReceipt({
      activityId,
      channelId,
      messageId,
      plan,
      request,
      requestDigest,
      stage: "terminal",
      status: "completed",
      timestamp: this.#clock().toISOString(),
      verification: "match",
    })
    try {
      await this.#operationStore.finishDirectMessage(completed)
    } catch (error) {
      await this.#activityStore.append(activityEntry({
        ...completed,
        error: safeErrorCode(error),
        status: "uncertain",
        verification: null,
      })).catch(() => undefined)
      throw this.#admitFailure(new DirectMessageExecutionError(
        "Discord direct-message change completed but its operation receipt failed",
        {
          action: request.action,
          activityId,
          channelId,
          messageId,
          operationKeyHash: request.operationKeyHash,
          operationRecordError: safeErrorCode(error),
          planDigest: plan.digest,
          recipientId: request.recipientId,
          schemaVersion: SCHEMA_VERSION,
          status: "completed-operation-record-failed",
        },
      ))
    }
    let activityRecordError: string | null = null
    try {
      await this.#activityStore.append(activityEntry(completed))
    } catch (error) {
      activityRecordError = safeErrorCode(error)
    }
    if (activityRecordError !== null) {
      throw this.#admitFailure(new DirectMessageExecutionError(
        "Discord direct-message change completed but terminal activity could not be recorded",
        {
          action: request.action,
          activityId,
          activityRecordError,
          channelId,
          messageId,
          operationKeyHash: request.operationKeyHash,
          planDigest: plan.digest,
          recipientId: request.recipientId,
          schemaVersion: SCHEMA_VERSION,
          status: "completed-activity-record-failed",
        },
      ))
    }
    return {
      action: request.action,
      activityId,
      channelId,
      messageId,
      operationKeyHash: request.operationKeyHash,
      planDigest: plan.digest,
      recipientId: request.recipientId,
      recovered: false,
      schemaVersion: SCHEMA_VERSION,
      status: "completed",
    }
  }
}
