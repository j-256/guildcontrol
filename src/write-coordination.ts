import { CHANGE_SET_KIND } from "./guild-change-set-receipt.js"
import { captureWebhookThreadChangeReceipt, sameWebhookThreadChangeReceipt, webhookThreadChangeTargets, WEBHOOK_THREAD_CHANGE_KIND } from "./webhook-thread-message-change-proof.js"
import { captureWebhookThreadValue } from "./webhook-thread-publication.js"
import { captureWebhookThreadReceipt, sameWebhookThreadReceipt, webhookThreadTargets, WEBHOOK_THREAD_KIND } from "./webhook-thread-publication-proof.js"
import { captureGuildFeatureReceipt, sameGuildFeatureReceipt, guildFeatureTargets, FEATURE_MASK } from "./guild-feature-proof.js"
import { createHash, randomBytes } from "node:crypto"
import { constants } from "node:fs"
import type { BigIntStats } from "node:fs"
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  rename,
  rm,
} from "node:fs/promises"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { types as utilTypes } from "node:util"

import {
  CONNECTOR_LIMITS,
  CONTENT_FREE_ERROR_PATTERN,
  CONTENT_FREE_IDENTIFIER_PATTERN,
  DISCORD_LIMITS,
  INVITE_LIMITS,
  DISCORD_SNOWFLAKE_MAX,
  DISCORD_SNOWFLAKE_PATTERN,
} from "./constants.js"
import {
  WriteCoordinationConflictError,
  WriteCoordinationQuarantinedError,
  WriteCoordinationResolutionError,
  WriteCoordinationStateError,
  GuildBotProfileExecutionError,
  GuildMediaExecutionError,
} from "./errors.js"
import {
  OPERATION_KEY_HASH_PATTERN,
  OPERATION_KINDS,
  DIRECT_MESSAGE_ACTIONS,
  DIRECT_MESSAGE_FORMATS,
  DIRECT_MESSAGE_REPLY_FORMATS,
  isApplicationOperationKind,
  isDirectMessageOperationKind,
  type OperationKind,
  type OperationReceiptStatus,
  type OperationReservation,
  type OperationStore,
} from "./operation-store.js"
import { REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"

export const WRITE_COORDINATION_RESOURCE_KINDS = [
  "channel",
  "integration",
  "member",
  "message",
  "role",
  "user",
  "webhook",
] as const

export const WRITE_COORDINATION_GUILD_COLLECTIONS = [
  "application-commands",
  "automod",
  "channels",
  "community",
  "emojis",
  "guild-settings",
  "incident-actions",
  "invites",
  "integrations",
  "members",
  "onboarding",
  "roles",
  "scheduled-events",
  "soundboard",
  "stickers",
  "templates",
  "webhooks",
  "welcome-screen",
  "widget-settings",
] as const

export const WRITE_COORDINATION_APPLICATION_COLLECTIONS = [
  "bot-profile",
  "emojis",
  "entitlements",
  "global-application-commands",
  "privileged-intents",
  "role-connection-metadata",
  "application-tags",
] as const

export type WriteCoordinationResourceKind =
  typeof WRITE_COORDINATION_RESOURCE_KINDS[number]
export type WriteCoordinationGuildCollection =
  typeof WRITE_COORDINATION_GUILD_COLLECTIONS[number]
export type WriteCoordinationApplicationCollection =
  typeof WRITE_COORDINATION_APPLICATION_COLLECTIONS[number]

export type WriteCoordinationTarget =
  | {
    applicationId: string
    collection: WriteCoordinationApplicationCollection
    kind: "application-collection"
  }
  | {
    id: string
    kind: WriteCoordinationResourceKind
  }
  | {
    collection: WriteCoordinationGuildCollection
    guildId: string
    kind: "guild-collection"
  }

export interface WriteCoordinationIntent {
  kind: OperationKind
  operationKeyHash: string
  planDigest: string
  targets: readonly WriteCoordinationTarget[]
}

export interface WriteCoordinationRunOptions {
  beforeChangeSetReservation?: () => Promise<void>
  releasePendingOnVerifiedPause?: boolean
}

const WEBHOOK_GATE = Symbol("webhook-thread-reservation")
export interface WebhookThreadReservationGate { readonly [WEBHOOK_GATE]: true }
type WebhookThreadReserve = (check: () => void, reserve: () => Promise<OperationReservation>) => Promise<OperationReservation>
interface WebhookThreadAdmission { intent: WriteCoordinationIntent; taken: boolean; reserve: WebhookThreadReserve }
const WEBHOOK_ADMISSIONS = new WeakMap<WebhookThreadReservationGate, WebhookThreadAdmission>()

export function takeWebhookThreadReservation(gate: WebhookThreadReservationGate, expected: WriteCoordinationIntent): WebhookThreadReserve {
  return takeBoundWebhookReservation(gate, expected, WEBHOOK_THREAD_KIND)
}
export function takeWebhookThreadChangeReservation(gate: WebhookThreadReservationGate, expected: WriteCoordinationIntent): WebhookThreadReserve {
  return takeBoundWebhookReservation(gate, expected, WEBHOOK_THREAD_CHANGE_KIND)
}
type WebhookGuardKind = typeof WEBHOOK_THREAD_KIND | typeof WEBHOOK_THREAD_CHANGE_KIND
function takeBoundWebhookReservation(gate: WebhookThreadReservationGate, expected: WriteCoordinationIntent, kind: WebhookGuardKind): WebhookThreadReserve {
  const admission = WEBHOOK_ADMISSIONS.get(gate)
  const actual = admission?.intent
  const intent = normalizeIntent(captureWebhookThreadValue(expected))
  if (!admission || admission.taken || !actual || actual.kind !== kind || intent.kind !== actual.kind
    || actual.operationKeyHash !== intent.operationKeyHash || actual.planDigest !== intent.planDigest || actual.targets.length !== intent.targets.length
    || actual.targets.some((target, i) => targetDescriptor(target) !== targetDescriptor(intent.targets[i]!))) {
    throw new WriteCoordinationStateError("Webhook thread write lacks its active reservation gate")
  }
  admission.taken = true
  return admission.reserve
}

export interface WriteCoordinator {
  // Injected webhook coordinators delegate to FileWriteCoordinator for an active, exact reservation gate
  runWebhookThreadMessageChange?<T>(intent: WriteCoordinationIntent, operation: (gate: WebhookThreadReservationGate) => Promise<T>): Promise<T>
  runWebhookThreadPublication?<T>(intent: WriteCoordinationIntent, operation: (gate: WebhookThreadReservationGate) => Promise<T>): Promise<T>
  run<T>(
    intent: WriteCoordinationIntent,
    operation: () => Promise<T>,
    options?: WriteCoordinationRunOptions,
  ): Promise<T>
}

export type WriteCoordinationOwnerState = "alive" | "dead" | "unknown"
export type WriteCoordinationReceiptState =
  | OperationReceiptStatus
  | "different-plan"
  | "missing"
  | "unreadable"
export type WriteCoordinationClaimState =
  | "active"
  | "auto-reclaimable"
  | "review-required"

export interface WriteCoordinationClaimStatus {
  claimId: string
  createdAt: string
  kind: OperationKind
  operationKeyHash: string
  ownerPid: number
  ownerState: WriteCoordinationOwnerState
  planDigest: string
  publishedTargetCount: number
  receiptState: WriteCoordinationReceiptState
  schemaVersion: 1
  state: WriteCoordinationClaimState
  targets: WriteCoordinationTarget[]
}

export interface WriteCoordinationList {
  claims: WriteCoordinationClaimStatus[]
  schemaVersion: 1
  status: "ok"
}

export interface WriteCoordinationResolution {
  claimId: string
  releasedTargetCount: number
  schemaVersion: 1
  status: "already-resolved" | "resolved"
}

export interface FileWriteCoordinatorOptions {
  clock?: () => Date
  ownerPid?: number
  processAlive?: (pid: number) => boolean
  randomId?: () => string
}

interface WriteClaimRecord {
  claimId: string
  createdAt: string
  kind: OperationKind
  operationKeyHash: string
  ownerPid: number
  planDigest: string
  schemaVersion: 1
  targets: WriteCoordinationTarget[]
}

interface ResolutionAcknowledgement {
  claim: WriteClaimRecord
  reason: "operator-reviewed"
  resolvedAt: string
  resolverPid: number
  schemaVersion: 1
}

interface PublishedClaim {
  hash: string
  record: WriteClaimRecord
  guardOnly?: boolean
}

type ReceiptEvidence = WriteCoordinationReceiptState

const CLAIM_SCHEMA_VERSION = 1
const RESOLUTION_SCHEMA_VERSION = 1
const CLAIM_ID_PATTERN = /^claim_[a-f0-9]{32}$/
const TARGET_HASH_PATTERN = /^[a-f0-9]{64}$/
const GUILD_BOT_PROFILE_TARGETS = 2
const GUILD_MEDIA_TARGETS = 5
const GUILD_MEDIA_COLLECTIONS = ["guild-settings", "community", "roles", "members"] as const
const ATTACHMENT_MESSAGE_TARGETS = 1
const MESSAGE_ATTACHMENT_EDIT_TARGETS = 2
const CHANNEL_CREATION_MAX_TARGETS = 2
const CHANNEL_TYPE_CONVERSION_MIN_TARGETS = 2
const CHANNEL_TYPE_CONVERSION_MAX_TARGETS = 3
const CHANNEL_MOVE_SYNC_MIN_TARGETS = 3
const CHANNEL_MOVE_SYNC_MAX_TARGETS = 4
const STAGE_VOICE_TARGETS = 3
const STAGE_INSTANCE_MAX_TARGETS = 2
const WEBHOOK_CREATION_TARGETS = 2
const WEBHOOK_CHANGE_MIN_TARGETS = 3
const WEBHOOK_CHANGE_MAX_TARGETS = 4
const STRICT_STANDARD_RECEIPT_SCHEMA_VERSION = 1
const STRICT_STANDARD_RECEIPT_FIELDS = [
  "activityId", "error", "guildId", "kind", "operationKeyHash", "planDigest", "resourceId",
  "schemaVersion", "status", "timestamp", "verification",
] as const
const APPLICATION_TAG_RECEIPT_FIELDS = [
  "activityId", "applicationId", "error", "kind", "operationKeyHash", "planDigest", "resourceId",
  "schemaVersion", "status", "timestamp", "verification",
] as const
const DIRECT_MESSAGE_RECEIPT_SCHEMA_VERSION = 2
const DIRECT_MESSAGE_RECEIPT_FIELDS = [
  "action", "activityId", "attachmentSizeBytes", "channelId", "error", "kind", "messageFormat", "messageId",
  "operationKeyHash", "planDigest", "recipientId", "replyToMessageId", "requestDigest", "schemaVersion", "stage",
  "status", "timestamp", "verification",
] as const

function requiresOutcomeGuard(kind: OperationKind): boolean {
  return kind === WEBHOOK_THREAD_CHANGE_KIND || kind === WEBHOOK_THREAD_KIND || kind === "guild-feature-change" || kind === "guild-bot-profile-change" || kind === "guild-media-change"
}

function canonicalPositiveId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/u.test(value) && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}

function ownStandardReceipt(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) return undefined
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return undefined
  const keys = Reflect.ownKeys(value)
  if (keys.length !== STRICT_STANDARD_RECEIPT_FIELDS.length
    || keys.some(key => typeof key !== "string" || !STRICT_STANDARD_RECEIPT_FIELDS.includes(key as typeof STRICT_STANDARD_RECEIPT_FIELDS[number]))) return undefined
  const receipt: Record<string, unknown> = {}
  for (const key of STRICT_STANDARD_RECEIPT_FIELDS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) return undefined
    receipt[key] = descriptor.value
  }
  return receipt
}

function attachmentMessageReceiptEvidence(value: unknown, claim: WriteClaimRecord): ReceiptEvidence {
  const receipt = ownStandardReceipt(value)
  if (!receipt) return "unreadable"
  if (receipt.kind !== "attachment-message" || receipt.schemaVersion !== STRICT_STANDARD_RECEIPT_SCHEMA_VERSION
    || receipt.operationKeyHash !== claim.operationKeyHash || receipt.planDigest !== claim.planDigest
    || typeof receipt.activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(receipt.activityId)
    || !canonicalPositiveId(receipt.guildId) || !(receipt.resourceId === null || canonicalPositiveId(receipt.resourceId))
    || !validTimestamp(receipt.timestamp)
    || !["pending", "completed", "failed", "uncertain"].includes(receipt.status as string)
    || !(receipt.error === null || typeof receipt.error === "string" && CONTENT_FREE_ERROR_PATTERN.test(receipt.error))
    || ![null, "match"].includes(receipt.verification as string | null)
    || receipt.status === "pending" && (receipt.resourceId !== null || receipt.error !== null || receipt.verification !== null)
    || receipt.status === "completed" && (receipt.resourceId === null || receipt.error !== null || receipt.verification !== "match")
    || (receipt.status === "failed" || receipt.status === "uncertain") && (receipt.error === null || receipt.verification !== null)) return "unreadable"
  return receipt.status as OperationReceiptStatus
}

function applicationTagReceiptEvidence(value: unknown, claim: WriteClaimRecord): ReceiptEvidence {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) return "unreadable"
  const prototype = Object.getPrototypeOf(value)
  const keys = Reflect.ownKeys(value)
  if (prototype !== Object.prototype && prototype !== null
    || keys.length !== APPLICATION_TAG_RECEIPT_FIELDS.length
    || keys.some(key => typeof key !== "string" || !(APPLICATION_TAG_RECEIPT_FIELDS as readonly string[]).includes(key))) return "unreadable"
  const receipt: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const key of APPLICATION_TAG_RECEIPT_FIELDS) {
    const field = Object.getOwnPropertyDescriptor(value, key)
    if (!field || !Object.hasOwn(field, "value") || !field.enumerable) return "unreadable"
    receipt[key] = field.value
  }
  const target = claim.targets[0]
  if (receipt.kind !== "application-tag-change" || receipt.schemaVersion !== STRICT_STANDARD_RECEIPT_SCHEMA_VERSION
    || receipt.operationKeyHash !== claim.operationKeyHash
    || claim.targets.length !== 1 || target?.kind !== "application-collection" || target.collection !== "application-tags"
    || !canonicalPositiveId(receipt.applicationId) || receipt.applicationId !== target.applicationId
    || typeof receipt.activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(receipt.activityId)
    || !validTimestamp(receipt.timestamp)
    || typeof receipt.planDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(receipt.planDigest)
    || !["pending", "completed", "failed", "uncertain"].includes(receipt.status as string)
    || !(receipt.error === null || typeof receipt.error === "string" && CONTENT_FREE_ERROR_PATTERN.test(receipt.error))
    || ![null, "match"].includes(receipt.verification as string | null)
    || ["pending", "failed"].includes(receipt.status as string) && receipt.resourceId !== null
    || ["completed", "uncertain"].includes(receipt.status as string) && receipt.resourceId !== receipt.applicationId
    || ["pending", "completed"].includes(receipt.status as string) && receipt.error !== null
    || ["failed", "uncertain"].includes(receipt.status as string) && receipt.error === null
    || (receipt.status === "completed") !== (receipt.verification === "match")) return "unreadable"
  return receipt.planDigest === claim.planDigest ? receipt.status as OperationReceiptStatus : "different-plan"
}

function messageAttachmentEditReceiptEvidence(value: unknown, claim: WriteClaimRecord): ReceiptEvidence {
  const receipt = ownStandardReceipt(value)
  if (!receipt) return "unreadable"
  const message = claim.targets.find(target => target.kind === "message")
  if (receipt.kind !== "message-attachment-edit" || receipt.schemaVersion !== STRICT_STANDARD_RECEIPT_SCHEMA_VERSION
    || receipt.operationKeyHash !== claim.operationKeyHash || receipt.planDigest !== claim.planDigest
    || typeof receipt.activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(receipt.activityId)
    || !canonicalPositiveId(receipt.guildId) || (!canonicalPositiveId(receipt.resourceId) || !message || message.kind !== "message" || receipt.resourceId !== message.id)
    || !validTimestamp(receipt.timestamp)
    || !["pending", "completed", "failed", "uncertain"].includes(receipt.status as string)
    || !(receipt.error === null || typeof receipt.error === "string" && CONTENT_FREE_ERROR_PATTERN.test(receipt.error))
    || ![null, "match"].includes(receipt.verification as string | null)
    || receipt.status === "pending" && (receipt.error !== null || receipt.verification !== null)
    || receipt.status === "completed" && (receipt.resourceId === null || receipt.error !== null || receipt.verification !== "match")
    || (receipt.status === "failed" || receipt.status === "uncertain") && (receipt.error === null || receipt.verification !== null)) return "unreadable"
  return receipt.status as OperationReceiptStatus
}

function channelCreationReceiptEvidence(value: unknown, claim: WriteClaimRecord): ReceiptEvidence {
  const receipt = ownStandardReceipt(value)
  if (!receipt) return "unreadable"
  const guild = claim.targets.find(target => target.kind === "guild-collection")
  if (receipt.kind !== "channel-creation" || receipt.schemaVersion !== STRICT_STANDARD_RECEIPT_SCHEMA_VERSION
    || receipt.operationKeyHash !== claim.operationKeyHash || receipt.planDigest !== claim.planDigest
    || guild?.kind !== "guild-collection" || guild.collection !== "channels" || receipt.guildId !== guild.guildId
    || typeof receipt.activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(receipt.activityId)
    || !canonicalPositiveId(receipt.guildId) || !(receipt.resourceId === null || canonicalPositiveId(receipt.resourceId))
    || !validTimestamp(receipt.timestamp)
    || !["pending", "completed", "failed", "uncertain"].includes(receipt.status as string)
    || !(receipt.error === null || typeof receipt.error === "string" && CONTENT_FREE_ERROR_PATTERN.test(receipt.error))
    || ![null, "match", "drift"].includes(receipt.verification as string | null)
    || receipt.status === "pending" && (receipt.resourceId !== null || receipt.error !== null || receipt.verification !== null)
    || receipt.status === "completed" && (receipt.resourceId === null || receipt.error !== null || receipt.verification === null)
    || receipt.status === "failed" && receipt.resourceId !== null
    || (receipt.status === "failed" || receipt.status === "uncertain") && (receipt.error === null || receipt.verification !== null)) return "unreadable"
  return receipt.status as OperationReceiptStatus
}

function channelManagementReceiptEvidence(value: unknown, claim: WriteClaimRecord): ReceiptEvidence {
  const receipt = ownStandardReceipt(value)
  if (!receipt) return "unreadable"
  const guild = claim.targets.find(target => target.kind === "guild-collection")
  const channels = claim.targets.filter(target => target.kind === "channel")
  const resourceMatches = receipt.resourceId === null || typeof receipt.resourceId === "string" && channels.some(target => target.kind === "channel" && target.id === receipt.resourceId)
  if (receipt.kind !== claim.kind || !["channel-move-sync", "channel-type-conversion"].includes(claim.kind) || receipt.schemaVersion !== STRICT_STANDARD_RECEIPT_SCHEMA_VERSION
    || receipt.operationKeyHash !== claim.operationKeyHash || receipt.planDigest !== claim.planDigest
    || guild?.kind !== "guild-collection" || guild.collection !== "channels" || receipt.guildId !== guild.guildId || !canonicalPositiveId(receipt.guildId)
    || !resourceMatches || typeof receipt.activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(receipt.activityId)
    || !validTimestamp(receipt.timestamp) || !["pending", "failed", "uncertain", "completed"].includes(receipt.status as string)
    || !(receipt.error === null || typeof receipt.error === "string" && CONTENT_FREE_ERROR_PATTERN.test(receipt.error))
    || (receipt.status === "completed" ? receipt.resourceId === null || receipt.error !== null || receipt.verification !== "match"
      : receipt.status === "pending" ? receipt.resourceId !== null || receipt.error !== null || receipt.verification !== null
      : receipt.status === "failed" ? receipt.resourceId !== null || receipt.error === null || receipt.verification !== null
      : receipt.error === null || receipt.verification !== null)) return "unreadable"
  return receipt.status as OperationReceiptStatus
}

function stageVoiceReceiptEvidence(value: unknown, claim: WriteClaimRecord): ReceiptEvidence {
  const receipt = ownStandardReceipt(value)
  if (!receipt) return "unreadable"
  const guild = claim.targets.find(target => target.kind === "guild-collection")
  const member = claim.targets.find(target => target.kind === "member")
  if (receipt.kind !== claim.kind || !["stage-participant-change", "stage-self-change"].includes(claim.kind) || receipt.schemaVersion !== STRICT_STANDARD_RECEIPT_SCHEMA_VERSION
    || receipt.operationKeyHash !== claim.operationKeyHash || receipt.planDigest !== claim.planDigest
    || guild?.kind !== "guild-collection" || guild.collection !== "members" || receipt.guildId !== guild.guildId
    || member?.kind !== "member" || !canonicalPositiveId(member.id)
    || !canonicalPositiveId(receipt.guildId) || !(receipt.resourceId === null || receipt.resourceId === member.id)
    || typeof receipt.activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(receipt.activityId)
    || !validTimestamp(receipt.timestamp) || !["pending", "failed", "uncertain", "completed"].includes(receipt.status as string)
    || !(receipt.error === null || typeof receipt.error === "string" && CONTENT_FREE_ERROR_PATTERN.test(receipt.error))
    || (receipt.status === "completed" ? receipt.resourceId !== member.id || receipt.error !== null || receipt.verification !== "match"
      : receipt.status === "pending" ? receipt.resourceId !== null || receipt.error !== null || receipt.verification !== null
      : receipt.status === "failed" ? receipt.resourceId !== null || receipt.error === null || receipt.verification !== null
      : receipt.error === null || receipt.verification !== null)) return "unreadable"
  return receipt.status as OperationReceiptStatus
}

function stageInstanceReceiptEvidence(value: unknown, claim: WriteClaimRecord): ReceiptEvidence {
  const receipt = ownStandardReceipt(value)
  if (!receipt) return "unreadable"
  const guild = claim.targets.find(target => target.kind === "guild-collection")
  if (receipt.kind !== "stage-instance-change" || receipt.schemaVersion !== STRICT_STANDARD_RECEIPT_SCHEMA_VERSION
    || receipt.operationKeyHash !== claim.operationKeyHash || receipt.planDigest !== claim.planDigest
    || guild?.kind === "guild-collection" && receipt.guildId !== guild.guildId
    || typeof receipt.activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(receipt.activityId)
    || !canonicalPositiveId(receipt.guildId) || !(receipt.resourceId === null || canonicalPositiveId(receipt.resourceId))
    || !validTimestamp(receipt.timestamp) || !["pending", "completed", "failed", "uncertain"].includes(receipt.status as string)
    || !(receipt.error === null || typeof receipt.error === "string" && CONTENT_FREE_ERROR_PATTERN.test(receipt.error))
    || ![null, "match", "drift"].includes(receipt.verification as string | null)
    || receipt.status === "pending" && (receipt.resourceId !== null || receipt.error !== null || receipt.verification !== null)
    || receipt.status === "completed" && (receipt.resourceId === null || receipt.error !== null || receipt.verification === null)
    || guild !== undefined && receipt.status === "completed" && receipt.verification !== "match"
    || receipt.status === "failed" && receipt.resourceId !== null
    || (receipt.status === "failed" || receipt.status === "uncertain") && (receipt.error === null || receipt.verification !== null)) return "unreadable"
  return receipt.status as OperationReceiptStatus
}

function webhookAdministrationReceiptEvidence(value: unknown, claim: WriteClaimRecord): ReceiptEvidence {
  const receipt = ownStandardReceipt(value)
  if (!receipt) return "unreadable"
  const guild = claim.targets.find(target => target.kind === "guild-collection")
  const webhook = claim.targets.find(target => target.kind === "webhook")
  if (receipt.kind !== claim.kind || receipt.schemaVersion !== STRICT_STANDARD_RECEIPT_SCHEMA_VERSION
    || receipt.operationKeyHash !== claim.operationKeyHash || receipt.planDigest !== claim.planDigest
    || guild?.kind !== "guild-collection" || guild.collection !== "webhooks" || receipt.guildId !== guild.guildId
    || typeof receipt.activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(receipt.activityId)
    || !canonicalPositiveId(receipt.guildId) || !(receipt.resourceId === null || canonicalPositiveId(receipt.resourceId))
    || !validTimestamp(receipt.timestamp)
    || !["pending", "completed", "failed", "uncertain"].includes(receipt.status as string)
    || !(receipt.error === null || typeof receipt.error === "string" && CONTENT_FREE_ERROR_PATTERN.test(receipt.error))
    || ![null, "match", "drift"].includes(receipt.verification as string | null)
    || ["pending", "failed"].includes(receipt.status as string) && receipt.resourceId !== null
    || receipt.status === "pending" && (receipt.error !== null || receipt.verification !== null)
    || receipt.status === "completed" && (receipt.resourceId === null || receipt.error !== null || receipt.verification === null)
    || ["failed", "uncertain"].includes(receipt.status as string) && (receipt.error === null || receipt.verification !== null)
    || claim.kind === "webhook-change" && ["completed", "uncertain"].includes(receipt.status as string)
      && (webhook?.kind !== "webhook" || receipt.resourceId !== webhook.id)) return "unreadable"
  return receipt.status as OperationReceiptStatus
}

function directMessageReceiptMatchesClaim(value: unknown, claim: WriteClaimRecord): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const receipt = value as Record<string, unknown>
  const keys = Reflect.ownKeys(receipt)
  if (keys.length !== DIRECT_MESSAGE_RECEIPT_FIELDS.length
    || keys.some(key => typeof key !== "string" || !DIRECT_MESSAGE_RECEIPT_FIELDS.includes(key as typeof DIRECT_MESSAGE_RECEIPT_FIELDS[number]))
    || DIRECT_MESSAGE_RECEIPT_FIELDS.some(key => !Object.hasOwn(Object.getOwnPropertyDescriptor(receipt, key) ?? {}, "value"))) return false
  const validId = (id: unknown) => typeof id === "string" && DISCORD_SNOWFLAKE_PATTERN.test(id)
    && BigInt(id) > 0n && BigInt(id) <= DISCORD_SNOWFLAKE_MAX
  const nullableId = (id: unknown) => id === null || validId(id)
  if (receipt.kind !== "direct-message-change" || receipt.schemaVersion !== DIRECT_MESSAGE_RECEIPT_SCHEMA_VERSION
    || receipt.operationKeyHash !== claim.operationKeyHash
    || !(DIRECT_MESSAGE_ACTIONS as readonly unknown[]).includes(receipt.action)
    || !["reserved", "channel-ready", "message-dispatched", "terminal"].includes(receipt.stage as string)
    || !["pending", "completed", "failed", "uncertain"].includes(receipt.status as string)
    || typeof receipt.activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(receipt.activityId)
    || typeof receipt.timestamp !== "string" || Number.isNaN(Date.parse(receipt.timestamp))
    || typeof receipt.planDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(receipt.planDigest)
    || typeof receipt.requestDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(receipt.requestDigest)
    || !validId(receipt.recipientId) || !nullableId(receipt.channelId) || !nullableId(receipt.messageId) || !nullableId(receipt.replyToMessageId)
    || !(receipt.error === null || typeof receipt.error === "string" && CONTENT_FREE_ERROR_PATTERN.test(receipt.error))
    || ![null, "match", "drift"].includes(receipt.verification as string | null)
    || (receipt.stage === "terminal") !== (receipt.status !== "pending")
    || receipt.status === "pending" && (receipt.error !== null || receipt.verification !== null)
    || receipt.status === "completed" && (receipt.error !== null || receipt.verification !== "match" || receipt.channelId === null || receipt.messageId === null)
    || (receipt.status === "failed" || receipt.status === "uncertain") && (receipt.error === null || receipt.verification !== null)) return false
  if (receipt.action === "delete" ? receipt.messageFormat !== null : !(DIRECT_MESSAGE_FORMATS as readonly unknown[]).includes(receipt.messageFormat)) return false
  if (receipt.messageFormat === "embed-caption" && receipt.action !== "edit"
    || (receipt.messageFormat === "attachment") !== (receipt.attachmentSizeBytes !== null)
    || receipt.attachmentSizeBytes !== null && (!Number.isSafeInteger(receipt.attachmentSizeBytes) || (receipt.attachmentSizeBytes as number) < 1 || (receipt.attachmentSizeBytes as number) > DISCORD_LIMITS.attachmentBytes)
    || receipt.action === "reply" && (receipt.replyToMessageId === null || !(DIRECT_MESSAGE_REPLY_FORMATS as readonly unknown[]).includes(receipt.messageFormat))
    || (receipt.action === "send" || receipt.action === "delete") && receipt.replyToMessageId !== null
    || receipt.action !== "send" && receipt.channelId === null
    || (receipt.action === "edit" || receipt.action === "delete") && receipt.messageId === null
    || receipt.stage === "reserved" && (receipt.action === "send" && (receipt.channelId !== null || receipt.messageId !== null) || receipt.action === "reply" && receipt.messageId !== null)
    || receipt.stage === "channel-ready" && (receipt.action !== "send" || receipt.channelId === null || receipt.messageId !== null)
    || receipt.stage === "message-dispatched" && (receipt.channelId === null || receipt.messageId === null)) return false
  const user = claim.targets.find(target => target.kind === "user")
  const channel = claim.targets.find(target => target.kind === "channel")
  const message = claim.targets.find(target => target.kind === "message")
  if (user?.kind !== "user" || receipt.recipientId !== user.id) return false
  if (receipt.action === "send") return channel === undefined && message === undefined
  return channel?.kind === "channel" && message?.kind === "message" && receipt.channelId === channel.id
    && (receipt.action === "reply" ? receipt.replyToMessageId === message.id : receipt.messageId === message.id)
}
const OUTCOME_GUARD_FILE = "guard.json"
// A guild-wide baseline claim can include one target for every direct channel
const MAX_CLAIM_BYTES = 65_536
const MAX_RESOLUTION_BYTES = 131_072
const MAX_INVITE_TARGET_CHANGE_TARGETS = INVITE_LIMITS.roleIds + 2
const MAX_INVITE_CREATION_TARGETS = INVITE_LIMITS.roleIds + 3
const MAX_TARGETS = 8
const MAX_DELETION_TARGETS = 100
const MAX_BULK_GUILD_BAN_TARGETS = DISCORD_LIMITS.bulkGuildBanUsers + 1
const MAX_BULK_MEMBER_ROLE_TARGETS = CONNECTOR_LIMITS.bulkMemberRoleTargets + 2
const MAX_ROLE_DELETION_TARGETS = 10
const CLAIM_FILE = "claim.json"
const ACKNOWLEDGEMENT_FILE = "acknowledgement.json"
const RESOLUTION_REASON = "operator-reviewed"
const ACTIVE_LOCAL_CLAIMS_SYMBOL = Symbol.for(
  "io.github.j-256.guildcontrol.write-coordination.active.v1",
)
const PROCESS_GLOBAL = globalThis as unknown as Record<symbol, unknown>
const ACTIVE_LOCAL_CLAIMS = PROCESS_GLOBAL[ACTIVE_LOCAL_CLAIMS_SYMBOL] instanceof Map
  ? PROCESS_GLOBAL[ACTIVE_LOCAL_CLAIMS_SYMBOL] as Map<string, Promise<void>>
  : new Map<string, Promise<void>>()
PROCESS_GLOBAL[ACTIVE_LOCAL_CLAIMS_SYMBOL] = ACTIVE_LOCAL_CLAIMS

const CLAIM_KEYS = [
  "claimId",
  "createdAt",
  "kind",
  "operationKeyHash",
  "ownerPid",
  "planDigest",
  "schemaVersion",
  "targets",
] as const

const ACKNOWLEDGEMENT_KEYS = [
  "claim",
  "reason",
  "resolvedAt",
  "resolverPid",
  "schemaVersion",
] as const

function isNodeError(error: unknown, code: string): boolean {
  return error instanceof Error
    && "code" in error
    && (error as NodeJS.ErrnoException).code === code
}

function exactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(record).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length
    && actual.every((key, index) => key === expected[index])
}

function validTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false
  const parsed = new Date(value)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value
}

function normalizeClaimId(value: unknown): string {
  if (typeof value !== "string" || !CLAIM_ID_PATTERN.test(value)) {
    throw new WriteCoordinationResolutionError("Discord write claim ID is invalid")
  }
  return value
}

function parseTarget(value: unknown): WriteCoordinationTarget {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WriteCoordinationStateError("Discord write target is not an object")
  }
  const record = value as Record<string, unknown>
  if (record.kind === "application-collection") {
    if (
      !exactKeys(record, ["applicationId", "collection", "kind"])
      || typeof record.applicationId !== "string"
      || !DISCORD_SNOWFLAKE_PATTERN.test(record.applicationId)
      || typeof record.collection !== "string"
      || !(WRITE_COORDINATION_APPLICATION_COLLECTIONS as readonly string[])
        .includes(record.collection)
    ) {
      throw new WriteCoordinationStateError(
        "Discord application-collection write target is invalid",
      )
    }
    return {
      applicationId: record.applicationId,
      collection: record.collection as WriteCoordinationApplicationCollection,
      kind: "application-collection",
    }
  }
  if (record.kind === "guild-collection") {
    if (
      !exactKeys(record, ["collection", "guildId", "kind"])
      || typeof record.guildId !== "string"
      || !DISCORD_SNOWFLAKE_PATTERN.test(record.guildId)
      || typeof record.collection !== "string"
      || !(WRITE_COORDINATION_GUILD_COLLECTIONS as readonly string[])
        .includes(record.collection)
    ) {
      throw new WriteCoordinationStateError("Discord guild-collection write target is invalid")
    }
    return {
      collection: record.collection as WriteCoordinationGuildCollection,
      guildId: record.guildId,
      kind: "guild-collection",
    }
  }
  if (
    !exactKeys(record, ["id", "kind"])
    || typeof record.id !== "string"
    || !DISCORD_SNOWFLAKE_PATTERN.test(record.id)
    || typeof record.kind !== "string"
    || !(WRITE_COORDINATION_RESOURCE_KINDS as readonly string[]).includes(record.kind)
  ) {
    throw new WriteCoordinationStateError("Discord resource write target is invalid")
  }
  return {
    id: record.id,
    kind: record.kind as WriteCoordinationResourceKind,
  }
}

function targetDescriptor(target: WriteCoordinationTarget): string {
  if (target.kind === "application-collection") {
    return `application-collection\0${target.applicationId}\0${target.collection}`
  }
  if (target.kind === "guild-collection") {
    return `guild-collection\0${target.guildId}\0${target.collection}`
  }
  return `resource\0${target.kind}\0${target.id}`
}

function compareCanonicalText(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function normalizeTargets(
  values: readonly WriteCoordinationTarget[] | unknown,
  kind: OperationKind,
): WriteCoordinationTarget[] {
  let maximum = MAX_TARGETS
  let minimum = 1
  if (kind === "invite-target-change") {
    maximum = MAX_INVITE_TARGET_CHANGE_TARGETS
    minimum = 2
  } else if (kind === "invite-creation") {
    maximum = MAX_INVITE_CREATION_TARGETS
  } else if (kind === "message-attachment-edit") {
    maximum = MESSAGE_ATTACHMENT_EDIT_TARGETS
    minimum = MESSAGE_ATTACHMENT_EDIT_TARGETS
  } else if (kind === "attachment-message") {
    maximum = ATTACHMENT_MESSAGE_TARGETS
  } else if (kind === "webhook-creation") {
    maximum = WEBHOOK_CREATION_TARGETS
    minimum = WEBHOOK_CREATION_TARGETS
  } else if (kind === "webhook-change") {
    maximum = WEBHOOK_CHANGE_MAX_TARGETS
    minimum = WEBHOOK_CHANGE_MIN_TARGETS
  } else if (kind === "channel-type-conversion") {
    maximum = CHANNEL_TYPE_CONVERSION_MAX_TARGETS
    minimum = CHANNEL_TYPE_CONVERSION_MIN_TARGETS
  } else if (kind === "channel-move-sync") {
    maximum = CHANNEL_MOVE_SYNC_MAX_TARGETS
    minimum = CHANNEL_MOVE_SYNC_MIN_TARGETS
  } else if (kind === "stage-participant-change" || kind === "stage-self-change") {
    maximum = STAGE_VOICE_TARGETS
    minimum = STAGE_VOICE_TARGETS
  } else if (kind === "stage-instance-change") {
    maximum = STAGE_INSTANCE_MAX_TARGETS
  } else if (kind === "channel-creation") {
    maximum = CHANNEL_CREATION_MAX_TARGETS
  } else if (kind === "message-deletion") {
    maximum = MAX_DELETION_TARGETS
  } else if (kind === WEBHOOK_THREAD_CHANGE_KIND) {
    minimum = 8
    maximum = 8
  } else if (kind === WEBHOOK_THREAD_KIND) {
    minimum = 6
    maximum = 7
  } else if (kind === "guild-feature-change") {
    minimum = guildFeatureTargets("1", FEATURE_MASK.discoveryEnabled).length
    maximum = guildFeatureTargets("1", FEATURE_MASK.communityEnabled).length
  } else if (kind === "guild-media-change") {
    maximum = GUILD_MEDIA_TARGETS
    minimum = GUILD_MEDIA_TARGETS
  } else if (kind === "guild-bot-profile-change") {
    maximum = GUILD_BOT_PROFILE_TARGETS
    minimum = GUILD_BOT_PROFILE_TARGETS
  } else if (kind === "bulk-guild-ban") {
    maximum = MAX_BULK_GUILD_BAN_TARGETS
    minimum = 3
  } else if (kind === "bulk-member-role-change") {
    maximum = MAX_BULK_MEMBER_ROLE_TARGETS
    minimum = 4
  } else if (kind === "guild-prune") {
    maximum = CONNECTOR_LIMITS.guildPruneIncludeRoles + 2
    minimum = 2
  } else if (kind === "everyone-permissions") {
    minimum = 4
    maximum = DISCORD_LIMITS.guildChannels + minimum
  } else if (kind === "role-deletion") {
    maximum = MAX_ROLE_DELETION_TARGETS
  } else if (kind === "guild-departure") {
    maximum = WRITE_COORDINATION_GUILD_COLLECTIONS.length
    minimum = WRITE_COORDINATION_GUILD_COLLECTIONS.length
  }
  if (!Array.isArray(values) || values.length < minimum || values.length > maximum) {
    throw new WriteCoordinationStateError(
      `Discord write coordination requires ${minimum}-${maximum} targets for ${kind}`,
    )
  }
  const byDescriptor = new Map<string, WriteCoordinationTarget>()
  for (const value of values) {
    const target = parseTarget(value)
    if (isApplicationOperationKind(kind) !== (target.kind === "application-collection")) {
      throw new WriteCoordinationStateError(
        "Discord write coordination target scope does not match its operation",
      )
    }
    byDescriptor.set(targetDescriptor(target), target)
  }
  if (kind === WEBHOOK_THREAD_KIND || kind === WEBHOOK_THREAD_CHANGE_KIND) {
    const targets = [...byDescriptor.values()]
    const guilds = targets.filter(t => t.kind === "guild-collection")
    if (byDescriptor.size !== values.length || guilds.length !== 3 || new Set(guilds.map(t => t.guildId)).size !== 1
      || !guilds.every(t => canonicalPositiveId(t.guildId) && ["webhooks", "channels", "roles"].includes(t.collection))
      || targets.filter(t => t.kind === "channel").length !== (kind === WEBHOOK_THREAD_KIND ? values.length - 5 : 2)
      || kind === WEBHOOK_THREAD_CHANGE_KIND && targets.filter(t => t.kind === "message").length !== 1
      || targets.filter(t => t.kind === "webhook").length !== 1 || targets.filter(t => t.kind === "member").length !== 1
      || targets.some(t => "id" in t && !canonicalPositiveId(t.id))) throw new WriteCoordinationStateError("Invalid webhook thread publication targets")
  }
  if (kind === "guild-feature-change") {
    const targets = [...byDescriptor.values()]
    const first = targets[0]
    if (!first || first.kind !== "guild-collection" || !canonicalPositiveId(first.guildId) || values.length !== byDescriptor.size
      || !Object.values(FEATURE_MASK).some(mask => {
        const expected = guildFeatureTargets(first.guildId, mask)
        return expected.length === targets.length && expected.every(target => byDescriptor.has(targetDescriptor(target)))
      })) throw new WriteCoordinationStateError("Guild feature change requires complete matching guild collections")
  }
  if (kind === "invite-target-change") {
    const targets = [...byDescriptor.values()]
    const channels = targets.filter(target => target.kind === "channel")
    const guilds = targets.filter(target => target.kind === "guild-collection")
    const roles = targets.filter(target => target.kind === "role")
    if (values.length !== byDescriptor.size || channels.length !== 1 || guilds.length !== 1 || roles.length > INVITE_LIMITS.roleIds || targets.length !== channels.length + guilds.length + roles.length
      || channels.some(target => target.kind !== "channel" || !canonicalPositiveId(target.id))
      || roles.some(target => target.kind !== "role" || !canonicalPositiveId(target.id))
      || guilds.some(target => target.kind !== "guild-collection" || target.collection !== "invites" || !canonicalPositiveId(target.guildId))) throw new WriteCoordinationStateError("Invite recipient changes require one exact channel, one invites guild collection and unique exact granted roles")
  }
  if (kind === "message-attachment-edit") {
    const targets = [...byDescriptor.values()]
    const channel = targets.find(target => target.kind === "channel")
    const message = targets.find(target => target.kind === "message")
    if (values.length !== MESSAGE_ATTACHMENT_EDIT_TARGETS || byDescriptor.size !== MESSAGE_ATTACHMENT_EDIT_TARGETS
      || channel?.kind !== "channel" || message?.kind !== "message"
      || !canonicalPositiveId(channel.id) || !canonicalPositiveId(message.id)) {
      throw new WriteCoordinationStateError("Discord attachment edit coordination requires one exact canonical channel and message target")
    }
  }
  if (kind === "attachment-message") {
    const target = byDescriptor.values().next().value
    if (byDescriptor.size !== ATTACHMENT_MESSAGE_TARGETS || target?.kind !== "channel" || !canonicalPositiveId(target.id)) {
      throw new WriteCoordinationStateError("Discord attachment coordination requires one exact canonical channel target")
    }
  }
  if (kind === "channel-type-conversion") {
    const targets = [...byDescriptor.values()]
    const channels = targets.filter(target => target.kind === "channel")
    const guilds = targets.filter(target => target.kind === "guild-collection")
    if (values.length !== byDescriptor.size || channels.length < CHANNEL_TYPE_CONVERSION_MIN_TARGETS - 1 || channels.length > CHANNEL_TYPE_CONVERSION_MAX_TARGETS - 1 || guilds.length !== 1
      || targets.length !== channels.length + guilds.length || channels.some(target => target.kind !== "channel" || !canonicalPositiveId(target.id))
      || guilds.some(target => target.kind !== "guild-collection" || target.collection !== "channels" || !canonicalPositiveId(target.guildId))) throw new WriteCoordinationStateError("Channel type conversion requires one channels guild collection and distinct exact target/parent channels")
  }
  if (kind === "channel-move-sync") {
    const targets = [...byDescriptor.values()]
    const channels = targets.filter(target => target.kind === "channel")
    const guilds = targets.filter(target => target.kind === "guild-collection")
    if (values.length !== byDescriptor.size || channels.length < CHANNEL_MOVE_SYNC_MIN_TARGETS - 1 || channels.length > CHANNEL_MOVE_SYNC_MAX_TARGETS - 1 || guilds.length !== 1
      || targets.length !== channels.length + guilds.length || channels.some(target => target.kind !== "channel" || !canonicalPositiveId(target.id))
      || guilds.some(target => target.kind !== "guild-collection" || target.collection !== "channels" || !canonicalPositiveId(target.guildId))) throw new WriteCoordinationStateError("Combined channel move sync requires one channels guild collection and distinct exact child/category targets")
  }
  if (kind === "stage-participant-change" || kind === "stage-self-change") {
    const targets = [...byDescriptor.values()]
    const members = targets.filter(target => target.kind === "member")
    const channels = targets.filter(target => target.kind === "channel")
    const guilds = targets.filter(target => target.kind === "guild-collection")
    if (byDescriptor.size !== STAGE_VOICE_TARGETS || members.length !== 1 || channels.length !== 1 || guilds.length !== 1
      || members.some(target => target.kind !== "member" || !canonicalPositiveId(target.id))
      || channels.some(target => target.kind !== "channel" || !canonicalPositiveId(target.id))
      || guilds.some(target => target.kind !== "guild-collection" || target.collection !== "members" || !canonicalPositiveId(target.guildId))) throw new WriteCoordinationStateError("Stage participant coordination requires one exact member, Stage channel and members guild collection")
  }
  if (kind === "stage-instance-change") {
    const targets = [...byDescriptor.values()]
    const channels = targets.filter(target => target.kind === "channel")
    const guilds = targets.filter(target => target.kind === "guild-collection")
    if (byDescriptor.size !== values.length || channels.length !== 1 || guilds.length > 1
      || channels.length + guilds.length !== targets.length
      || channels.some(target => target.kind !== "channel" || !canonicalPositiveId(target.id))
      || guilds.some(target => target.kind !== "guild-collection" || target.collection !== "scheduled-events" || !canonicalPositiveId(target.guildId))) {
      throw new WriteCoordinationStateError("Stage coordination requires one exact channel and an optional scheduled-events guild collection")
    }
  }
  if (kind === "channel-creation") {
    const targets = [...byDescriptor.values()]
    const guilds = targets.filter(target => target.kind === "guild-collection")
    const parents = targets.filter(target => target.kind === "channel")
    const guild = guilds[0]
    if (byDescriptor.size !== values.length || guilds.length !== 1 || guild?.kind !== "guild-collection"
      || guild.collection !== "channels" || !canonicalPositiveId(guild.guildId)
      || parents.length > 1 || guilds.length + parents.length !== targets.length
      || parents.some(parent => parent.kind !== "channel" || !canonicalPositiveId(parent.id))) {
      throw new WriteCoordinationStateError("Discord channel creation coordination requires one exact channels collection and optional canonical parent channel")
    }
  }
  if (kind === "webhook-creation" || kind === "webhook-change") {
    const targets = [...byDescriptor.values()]
    const guilds = targets.filter(target => target.kind === "guild-collection")
    const channels = targets.filter(target => target.kind === "channel")
    const webhooks = targets.filter(target => target.kind === "webhook")
    const guild = guilds[0]
    if (byDescriptor.size !== values.length || guilds.length !== 1 || guild?.kind !== "guild-collection"
      || guild.collection !== "webhooks" || !canonicalPositiveId(guild.guildId)
      || channels.length < 1 || channels.length > (kind === "webhook-creation" ? 1 : 2)
      || webhooks.length !== (kind === "webhook-creation" ? 0 : 1)
      || guilds.length + channels.length + webhooks.length !== targets.length
      || [...channels, ...webhooks].some(target => !("id" in target) || !canonicalPositiveId(target.id))) {
      throw new WriteCoordinationStateError("Discord webhook administration requires one exact webhooks collection and canonical channel and webhook targets")
    }
  }
  if (kind === "guild-media-change") {
    const targets = [...byDescriptor.values()]
    const member = targets.filter((target) => target.kind === "member")
    const selectedMember = member[0]
    const collections = targets.filter((target) => target.kind === "guild-collection")
    const guildId = collections[0]?.guildId
    if (byDescriptor.size !== values.length || member.length !== 1 || selectedMember?.kind !== "member" || !canonicalPositiveId(selectedMember.id)
      || collections.length !== GUILD_MEDIA_COLLECTIONS.length || !canonicalPositiveId(guildId)
      || collections.some((target) => target.guildId !== guildId)
      || GUILD_MEDIA_COLLECTIONS.some((collection) => !collections.some((target) => target.collection === collection))) {
      throw new WriteCoordinationStateError("Guild media coordination requires exact settings Community roles members and bot member targets")
    }
  }
  if (kind === "guild-bot-profile-change") {
    const targets = [...byDescriptor.values()]
    const member = targets.find((target) => target.kind === "member")
    const guild = targets.find((target) => target.kind === "guild-collection")
    const canonicalId = (id: string) => /^[1-9][0-9]{0,19}$/u.test(id) && BigInt(id) <= DISCORD_SNOWFLAKE_MAX
    if (byDescriptor.size !== values.length || member?.kind !== "member"
      || guild?.kind !== "guild-collection" || guild.collection !== "members"
      || !canonicalId(member.id) || !canonicalId(guild.guildId)) {
      throw new WriteCoordinationStateError("Guild bot-profile coordination requires one exact member and its guild members collection")
    }
  }
  if (kind === "direct-message-change") {
    const targets = [...byDescriptor.values()]
    if (
      byDescriptor.size !== values.length
      || targets.filter((target) => target.kind === "user").length !== 1
      || targets.filter((target) => target.kind === "channel").length > 1
      || targets.filter((target) => target.kind === "message").length > 1
      || targets.some((target) => !["channel", "message", "user"].includes(target.kind))
    ) {
      throw new WriteCoordinationStateError(
        "Discord direct-message coordination requires one exact user and optional exact channel and message targets",
      )
    }
  }
  if (kind === "bulk-guild-ban") {
    const targets = [...byDescriptor.values()]
    const memberTargets = targets.filter((target) => target.kind === "member")
    const collectionTargets = targets.filter((target) => (
      target.kind === "guild-collection" && target.collection === "members"
    ))
    if (
      byDescriptor.size !== values.length
      || memberTargets.length < 2
      || collectionTargets.length !== 1
      || memberTargets.length + collectionTargets.length !== targets.length
    ) {
      throw new WriteCoordinationStateError(
        "Discord bulk guild ban coordination requires one member collection and unique exact members",
      )
    }
  }
  if (kind === "bulk-member-role-change") {
    const targets = [...byDescriptor.values()]
    const memberTargets = targets.filter((target) => target.kind === "member")
    const roleTargets = targets.filter((target) => target.kind === "role")
    const collectionTargets = targets.filter((target) => (
      target.kind === "guild-collection" && target.collection === "members"
    ))
    if (
      byDescriptor.size !== values.length
      || memberTargets.length < 2
      || roleTargets.length !== 1
      || collectionTargets.length !== 1
      || memberTargets.length + roleTargets.length + collectionTargets.length
        !== targets.length
    ) {
      throw new WriteCoordinationStateError(
        "Discord bulk member-role coordination requires one member collection, one exact role, and unique exact members",
      )
    }
  }
  if (
    kind === "guild-prune"
    && (
      byDescriptor.size !== values.length
      || [...byDescriptor.values()].filter((target) => (
        target.kind === "guild-collection" && target.collection === "members"
      )).length !== 1
      || [...byDescriptor.values()].filter((target) => target.kind === "role").length < 1
      || [...byDescriptor.values()].some((target) => (
        target.kind !== "guild-collection" && target.kind !== "role"
      ))
      || [...byDescriptor.values()].some((target) => (
        target.kind === "guild-collection" && target.collection !== "members"
      ))
    )
  ) {
    throw new WriteCoordinationStateError(
      "Discord guild prune coordination requires one member collection and exact roles",
    )
  }
  if (kind === "guild-departure") {
    const targets = [...byDescriptor.values()]
    const guildIds = new Set(targets.map((target) => (
      target.kind === "guild-collection" ? target.guildId : null
    )))
    const collections = new Set(targets.map((target) => (
      target.kind === "guild-collection" ? target.collection : null
    )))
    if (
      byDescriptor.size !== WRITE_COORDINATION_GUILD_COLLECTIONS.length
      || targets.some((target) => target.kind !== "guild-collection")
      || guildIds.size !== 1
      || guildIds.has(null)
      || collections.size !== WRITE_COORDINATION_GUILD_COLLECTIONS.length
      || WRITE_COORDINATION_GUILD_COLLECTIONS.some(
        (collection) => !collections.has(collection),
      )
    ) {
      throw new WriteCoordinationStateError(
        "Discord guild departure coordination requires every modeled collection for one exact guild",
      )
    }
  }
  if (isApplicationOperationKind(kind) && byDescriptor.size !== 1) {
    throw new WriteCoordinationStateError(
      "Discord application coordination requires one application collection target",
    )
  }
  const applicationTarget = [...byDescriptor.values()][0]
  if (
    kind === "bot-profile-change"
    && applicationTarget?.kind === "application-collection"
    && applicationTarget.collection !== "bot-profile"
  ) {
    throw new WriteCoordinationStateError(
      "Discord bot-profile coordination requires the bot-profile collection target",
    )
  }
  if (
    kind === "application-emoji-change"
    && applicationTarget?.kind === "application-collection"
    && applicationTarget.collection !== "emojis"
  ) {
    throw new WriteCoordinationStateError(
      "Discord application emoji coordination requires the emoji collection target",
    )
  }
  if (
    kind === "application-entitlement-change"
    && applicationTarget?.kind === "application-collection"
    && applicationTarget.collection !== "entitlements"
  ) {
    throw new WriteCoordinationStateError(
      "Discord application entitlement coordination requires the entitlement collection target",
    )
  }
  if (
    kind === "application-intent-enablement"
    && applicationTarget?.kind === "application-collection"
    && applicationTarget.collection !== "privileged-intents"
  ) {
    throw new WriteCoordinationStateError(
      "Discord application intent coordination requires the privileged-intents collection target",
    )
  }
  if (kind === "application-tag-change" && applicationTarget?.kind === "application-collection" && applicationTarget.collection !== "application-tags") {
    throw new WriteCoordinationStateError("Discord application tag coordination requires the application-tags collection target")
  }
  if (
    kind === "global-application-command-change"
    && applicationTarget?.kind === "application-collection"
    && applicationTarget.collection !== "global-application-commands"
  ) {
    throw new WriteCoordinationStateError(
      "Discord global application-command coordination requires the global-application-commands collection target",
    )
  }
  if (
    kind === "application-role-connection-metadata-change"
    && applicationTarget?.kind === "application-collection"
    && applicationTarget.collection !== "role-connection-metadata"
  ) {
    throw new WriteCoordinationStateError(
      "Discord linked-role metadata coordination requires the role-connection-metadata collection target",
    )
  }
  const guildTarget = [...byDescriptor.values()][0]
  if (
    kind === "guild-community-change"
    && (
      byDescriptor.size !== 1
      || guildTarget?.kind !== "guild-collection"
      || guildTarget.collection !== "community"
    )
  ) {
    throw new WriteCoordinationStateError(
      "Discord guild Community coordination requires the exact Community collection target",
    )
  }
  return [...byDescriptor.entries()]
    .sort(([left], [right]) => compareCanonicalText(left, right))
    .map(([, target]) => target)
}

function parseClaim(value: unknown): WriteClaimRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WriteCoordinationStateError("Discord write claim is not an object")
  }
  const record = value as Record<string, unknown>
  if (
    !exactKeys(record, CLAIM_KEYS)
    || record.schemaVersion !== CLAIM_SCHEMA_VERSION
    || typeof record.claimId !== "string"
    || !CLAIM_ID_PATTERN.test(record.claimId)
    || !validTimestamp(record.createdAt)
    || typeof record.kind !== "string"
    || !(OPERATION_KINDS as readonly string[]).includes(record.kind)
    || typeof record.operationKeyHash !== "string"
    || !OPERATION_KEY_HASH_PATTERN.test(record.operationKeyHash)
    || !Number.isSafeInteger(record.ownerPid)
    || (record.ownerPid as number) < 1
    || typeof record.planDigest !== "string"
    || !REVIEWED_PLAN_DIGEST_PATTERN.test(record.planDigest)
  ) {
    throw new WriteCoordinationStateError("Discord write claim has an invalid shape")
  }
  const targets = normalizeTargets(record.targets, record.kind as OperationKind)
  if (
    !Array.isArray(record.targets)
    || targets.length !== record.targets.length
    || JSON.stringify(targets) !== JSON.stringify(record.targets)
  ) {
    throw new WriteCoordinationStateError(
      "Discord write claim targets are duplicated or not canonical",
    )
  }
  return {
    claimId: record.claimId,
    createdAt: record.createdAt,
    kind: record.kind as OperationKind,
    operationKeyHash: record.operationKeyHash,
    ownerPid: record.ownerPid as number,
    planDigest: record.planDigest,
    schemaVersion: CLAIM_SCHEMA_VERSION,
    targets,
  }
}

function parseAcknowledgement(value: unknown): ResolutionAcknowledgement {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WriteCoordinationStateError("Discord write resolution is not an object")
  }
  const record = value as Record<string, unknown>
  if (
    !exactKeys(record, ACKNOWLEDGEMENT_KEYS)
    || record.schemaVersion !== RESOLUTION_SCHEMA_VERSION
    || record.reason !== RESOLUTION_REASON
    || !validTimestamp(record.resolvedAt)
    || !Number.isSafeInteger(record.resolverPid)
    || (record.resolverPid as number) < 1
  ) {
    throw new WriteCoordinationStateError("Discord write resolution has an invalid shape")
  }
  return {
    claim: parseClaim(record.claim),
    reason: RESOLUTION_REASON,
    resolvedAt: record.resolvedAt,
    resolverPid: record.resolverPid as number,
    schemaVersion: RESOLUTION_SCHEMA_VERSION,
  }
}

function normalizeIntent(intent: WriteCoordinationIntent): WriteCoordinationIntent {
  if (!intent || typeof intent !== "object" || Array.isArray(intent)) {
    throw new WriteCoordinationStateError("Discord write coordination intent is invalid")
  }
  if (
    !OPERATION_KINDS.includes(intent.kind)
    || !OPERATION_KEY_HASH_PATTERN.test(intent.operationKeyHash)
    || !REVIEWED_PLAN_DIGEST_PATTERN.test(intent.planDigest)
  ) {
    throw new WriteCoordinationStateError("Discord write coordination identity is invalid")
  }
  return {
    kind: intent.kind,
    operationKeyHash: intent.operationKeyHash,
    planDigest: intent.planDigest,
    targets: normalizeTargets(intent.targets, intent.kind),
  }
}

function releasePendingOnVerifiedPause(
  intent: WriteCoordinationIntent,
  options: WriteCoordinationRunOptions | undefined,
): boolean {
  if (
    options !== undefined
    && (
      typeof options !== "object"
      || Array.isArray(options)
      || Object.keys(options).some(
        (key) => key !== "releasePendingOnVerifiedPause" && key !== "beforeChangeSetReservation",
      )
      || options.beforeChangeSetReservation !== undefined && (intent.kind !== CHANGE_SET_KIND || typeof options.beforeChangeSetReservation !== "function")
      || (
        options.releasePendingOnVerifiedPause !== undefined
        && typeof options.releasePendingOnVerifiedPause !== "boolean"
      )
    )
  ) {
    throw new WriteCoordinationStateError(
      "Discord write coordination run options are invalid",
    )
  }
  const release = options?.releasePendingOnVerifiedPause === true
  if (
    release
    && !["bulk-member-role-change", "guild-scaffold", CHANGE_SET_KIND].includes(intent.kind)
  ) {
    throw new WriteCoordinationStateError(
      "Only resumable Discord frontier workflows may release a pending receipt after a verified pause",
    )
  }
  return release
}

function isVerifiedPause(value: unknown): boolean {
  return typeof value === "object"
    && value !== null
    && !Array.isArray(value)
    && (value as { status?: unknown }).status === "paused"
}

export function writeResourceTarget(
  kind: WriteCoordinationResourceKind,
  id: string,
): WriteCoordinationTarget {
  return parseTarget({ id, kind })
}

export function writeGuildCollectionTarget(
  collection: WriteCoordinationGuildCollection,
  guildId: string,
): WriteCoordinationTarget {
  return parseTarget({ collection, guildId, kind: "guild-collection" })
}

export function writeGuildDepartureTargets(
  guildId: string,
): WriteCoordinationTarget[] {
  return WRITE_COORDINATION_GUILD_COLLECTIONS.map(
    (collection) => writeGuildCollectionTarget(collection, guildId),
  )
}

export function writeApplicationCollectionTarget(
  collection: WriteCoordinationApplicationCollection,
  applicationId: string,
): WriteCoordinationTarget {
  return parseTarget({
    applicationId,
    collection,
    kind: "application-collection",
  })
}

export function writeCoordinationTargetHash(target: WriteCoordinationTarget): string {
  const normalized = parseTarget(target)
  return createHash("sha256")
    .update("guildcontrol-write-target.v1\0")
    .update(targetDescriptor(normalized))
    .digest("hex")
}

export function writeCoordinationDirectory(activityFile: string): string {
  if (typeof activityFile !== "string" || !activityFile.trim()) {
    throw new RangeError("Discord activity-file path is required")
  }
  return `${activityFile}.coordination`
}

function sameMetadata(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev
    && left.ino === right.ino
    && left.mode === right.mode
    && left.nlink === right.nlink
    && left.uid === right.uid
    && left.gid === right.gid
    && left.size === right.size
    && left.ctimeNs === right.ctimeNs
    && left.mtimeNs === right.mtimeNs
}

function assertPrivateDirectoryMetadata(metadata: BigIntStats): void {
  if (
    !metadata.isDirectory()
    || metadata.isSymbolicLink()
    || (metadata.mode & 0o077n) !== 0n
    || (
      typeof process.getuid === "function"
      && metadata.uid !== BigInt(process.getuid())
    )
  ) {
    throw new WriteCoordinationStateError(
      "Discord write coordination directory is not private",
    )
  }
}

async function inspectPrivateDirectory(
  directory: string,
  missingAllowed: boolean,
): Promise<boolean> {
  try {
    assertPrivateDirectoryMetadata(await lstat(directory, { bigint: true }))
    return true
  } catch (error) {
    if (missingAllowed && isNodeError(error, "ENOENT")) return false
    if (error instanceof WriteCoordinationStateError) throw error
    throw new WriteCoordinationStateError(
      "Unable to inspect Discord write coordination directory",
      { cause: error },
    )
  }
}

function assertPrivateFileMetadata(metadata: BigIntStats, maxBytes: number): void {
  if (
    !metadata.isFile()
    || metadata.isSymbolicLink()
    || metadata.nlink !== 1n
    || (metadata.mode & 0o077n) !== 0n
    || metadata.size < 2n
    || metadata.size > BigInt(maxBytes)
    || (
      typeof process.getuid === "function"
      && metadata.uid !== BigInt(process.getuid())
    )
  ) {
    throw new WriteCoordinationStateError(
      "Discord write coordination record is not a private regular file",
    )
  }
}

async function readPrivateRecord(
  file: string,
  maxBytes: number,
  missingAllowed: boolean,
): Promise<unknown | undefined> {
  let before: BigIntStats
  try {
    before = await lstat(file, { bigint: true })
  } catch (error) {
    if (missingAllowed && isNodeError(error, "ENOENT")) return undefined
    throw new WriteCoordinationStateError(
      "Unable to inspect Discord write coordination record",
      { cause: error },
    )
  }
  assertPrivateFileMetadata(before, maxBytes)
  let handle
  try {
    const noFollow = typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0
    handle = await open(file, constants.O_RDONLY | noFollow)
    const opened = await handle.stat({ bigint: true })
    assertPrivateFileMetadata(opened, maxBytes)
    if (opened.dev !== before.dev || opened.ino !== before.ino) {
      throw new WriteCoordinationStateError(
        "Discord write coordination record changed while it was opened",
      )
    }
    const bytes = await handle.readFile()
    const afterRead = await handle.stat({ bigint: true })
    const afterPath = await lstat(file, { bigint: true })
    if (
      bytes.byteLength !== Number(opened.size)
      || !sameMetadata(opened, afterRead)
      || !sameMetadata(afterRead, afterPath)
    ) {
      throw new WriteCoordinationStateError(
        "Discord write coordination record changed while it was read",
      )
    }
    const text = bytes.toString("utf8")
    const lines = text.split("\n")
    if (lines.length !== 2 || !lines[0] || lines[1] !== "") {
      throw new WriteCoordinationStateError(
        "Discord write coordination record is not one complete record",
      )
    }
    try {
      return JSON.parse(lines[0] as string) as unknown
    } catch (error) {
      throw new WriteCoordinationStateError(
        "Discord write coordination record is not valid JSON",
        { cause: error },
      )
    }
  } catch (error) {
    if (error instanceof WriteCoordinationStateError) throw error
    throw new WriteCoordinationStateError(
      "Unable to read Discord write coordination record",
      { cause: error },
    )
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

async function syncDirectory(directory: string): Promise<void> {
  let handle
  try {
    handle = await open(directory, "r")
    await handle.sync()
  } catch (error) {
    throw new WriteCoordinationStateError(
      "Unable to sync Discord write coordination state",
      { cause: error },
    )
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

async function writeExclusiveRecord(file: string, value: unknown): Promise<void> {
  let handle
  try {
    handle = await open(file, "wx", 0o600)
    await handle.writeFile(`${JSON.stringify(value)}\n`, "utf8")
    await handle.sync()
  } catch (error) {
    throw new WriteCoordinationStateError(
      "Unable to write Discord write coordination record",
      { cause: error },
    )
  } finally {
    await handle?.close().catch(() => undefined)
  }
  await syncDirectory(dirname(file))
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (isNodeError(error, "ENOENT")) return false
    throw new WriteCoordinationStateError(
      "Unable to inspect Discord write coordination state",
      { cause: error },
    )
  }
}

function sameClaim(left: WriteClaimRecord, right: WriteClaimRecord): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function localClaimKey(directoryIdentity: string, claimId: string): string {
  return `${directoryIdentity}\0${claimId}`
}

function defaultProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (isNodeError(error, "ESRCH")) return false
    if (isNodeError(error, "EPERM")) return true
    throw error
  }
}

function safeRecoveryEvidence(evidence: ReceiptEvidence): boolean {
  return ["completed", "different-plan", "failed", "missing"].includes(evidence)
}

export class FileWriteCoordinator implements WriteCoordinator {
  readonly #claimsDirectory: string
  readonly #clock: () => Date
  readonly #directory: string
  #directoryIdentity: string | undefined
  readonly #operationStore: OperationStore
  readonly #ownerPid: number
  readonly #outcomeGuardsDirectory: string
  readonly #processAlive: (pid: number) => boolean
  readonly #randomId: () => string
  readonly #resolutionsDirectory: string
  readonly #retiredDirectory: string
  readonly #stagingDirectory: string

  constructor(
    directory: string,
    operationStore: OperationStore,
    options: FileWriteCoordinatorOptions = {},
  ) {
    if (
      typeof directory !== "string"
      || !isAbsolute(directory)
      || resolve(directory) !== directory
      || directory.includes("\0")
    ) {
      throw new RangeError(
        "Discord write coordination directory must be one normalized absolute path",
      )
    }
    const ownerPid = options.ownerPid ?? process.pid
    if (!Number.isSafeInteger(ownerPid) || ownerPid < 1) {
      throw new RangeError("Discord write coordination owner PID is invalid")
    }
    this.#directory = directory
    this.#claimsDirectory = join(directory, "claims")
    this.#stagingDirectory = join(directory, "staging")
    this.#retiredDirectory = join(directory, "retired")
    this.#resolutionsDirectory = join(directory, "resolutions")
    this.#outcomeGuardsDirectory = join(directory, "outcome-guards")
    this.#operationStore = operationStore
    this.#clock = options.clock || (() => new Date())
    this.#ownerPid = ownerPid
    this.#processAlive = options.processAlive || defaultProcessAlive
    this.#randomId = options.randomId
      || (() => `claim_${randomBytes(16).toString("hex")}`)
  }

  async #ensureDirectory(create: boolean): Promise<boolean> {
    if (!create && !await inspectPrivateDirectory(this.#directory, true)) return false
    if (create) {
      try {
        await mkdir(this.#directory, { mode: 0o700, recursive: true })
      } catch (error) {
        throw new WriteCoordinationStateError(
          "Unable to create Discord write coordination directory",
          { cause: error },
        )
      }
      await inspectPrivateDirectory(this.#directory, false)
    }
    for (const directory of [
      this.#claimsDirectory,
      this.#stagingDirectory,
      this.#retiredDirectory,
      this.#resolutionsDirectory,
    ]) {
      if (create) {
        try {
          await mkdir(directory, { mode: 0o700 })
        } catch (error) {
          if (!isNodeError(error, "EEXIST")) {
            throw new WriteCoordinationStateError(
              "Unable to create Discord write coordination directory",
              { cause: error },
            )
          }
        }
      }
      if (!await inspectPrivateDirectory(directory, !create)) {
        if (!create) {
          throw new WriteCoordinationStateError(
            "Discord write coordination directory is incomplete",
          )
        }
        throw new WriteCoordinationStateError(
          "Discord write coordination directory disappeared",
        )
      }
    }
    let metadata: BigIntStats
    try {
      metadata = await lstat(this.#directory, { bigint: true })
      assertPrivateDirectoryMetadata(metadata)
    } catch (error) {
      if (error instanceof WriteCoordinationStateError) throw error
      throw new WriteCoordinationStateError(
        "Unable to identify Discord write coordination directory",
        { cause: error },
      )
    }
    const identity = `${metadata.dev}:${metadata.ino}`
    if (this.#directoryIdentity && this.#directoryIdentity !== identity) {
      throw new WriteCoordinationStateError(
        "Discord write coordination directory changed identity",
      )
    }
    this.#directoryIdentity = identity
    return true
  }

  #localClaimKey(claimId: string): string {
    if (!this.#directoryIdentity) {
      throw new WriteCoordinationStateError(
        "Discord write coordination directory identity is unavailable",
      )
    }
    return localClaimKey(this.#directoryIdentity, claimId)
  }

  #retiredTargetDirectory(record: WriteClaimRecord, target: WriteCoordinationTarget): string {
    return join(
      this.#retiredDirectory,
      `${record.claimId}-${writeCoordinationTargetHash(target)}`,
    )
  }

  async #readOutcomeGuard(claimId: string, missingAllowed: boolean): Promise<WriteClaimRecord | undefined> {
    const directory = join(this.#outcomeGuardsDirectory, claimId)
    if (!await inspectPrivateDirectory(directory, missingAllowed)) return undefined
    const entries = await readdir(directory)
    if (entries.length !== 1 || entries[0] !== OUTCOME_GUARD_FILE) {
      throw new WriteCoordinationStateError("Discord write outcome guard has unexpected entries")
    }
    const record = parseClaim(await readPrivateRecord(join(directory, OUTCOME_GUARD_FILE), MAX_CLAIM_BYTES, false))
    if (!requiresOutcomeGuard(record.kind) || record.claimId !== claimId) {
      throw new WriteCoordinationStateError("Discord write outcome guard changed exact claim identity")
    }
    return record
  }

  async #outcomeGuards(): Promise<WriteClaimRecord[]> {
    if (!await inspectPrivateDirectory(this.#outcomeGuardsDirectory, true)) return []
    const entries = await readdir(this.#outcomeGuardsDirectory, { withFileTypes: true })
    const guards: WriteClaimRecord[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !CLAIM_ID_PATTERN.test(entry.name)) {
        throw new WriteCoordinationStateError("Discord write outcome guard directory is invalid")
      }
      const record = await this.#readOutcomeGuard(entry.name, false)
      if (record) guards.push(record)
    }
    return guards
  }

  async #armOutcomeGuard(record: WriteClaimRecord): Promise<void> {
    try { await mkdir(this.#outcomeGuardsDirectory, { mode: 0o700 }) } catch (error) {
      if (!isNodeError(error, "EEXIST")) throw new WriteCoordinationStateError("Unable to prepare Discord write outcome guard", { cause: error })
    }
    await inspectPrivateDirectory(this.#outcomeGuardsDirectory, false)
    const staging = await mkdtemp(join(this.#stagingDirectory, ".outcome-guard-"))
    let published = false
    try {
      await writeExclusiveRecord(join(staging, OUTCOME_GUARD_FILE), record)
      try { await rename(staging, join(this.#outcomeGuardsDirectory, record.claimId)); published = true } catch (error) {
        throw new WriteCoordinationStateError("Unable to publish Discord write outcome guard", { cause: error })
      }
      await Promise.all([syncDirectory(this.#outcomeGuardsDirectory), syncDirectory(this.#stagingDirectory), syncDirectory(this.#directory)])
    } finally {
      if (!published) await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  async #removeOutcomeGuard(record: WriteClaimRecord): Promise<void> {
    if (!requiresOutcomeGuard(record.kind) || !await inspectPrivateDirectory(this.#outcomeGuardsDirectory, true)) return
    const guard = await this.#readOutcomeGuard(record.claimId, true)
    if (!guard) return
    if (!sameClaim(guard, record)) throw new WriteCoordinationStateError("Discord write outcome guard changed identity before release")
    await rm(join(this.#outcomeGuardsDirectory, record.claimId), { recursive: true })
    await syncDirectory(this.#outcomeGuardsDirectory)
  }

  async #discardRetiredClaim(
    record: WriteClaimRecord,
    target: WriteCoordinationTarget,
  ): Promise<void> {
    const hash = writeCoordinationTargetHash(target)
    const source = this.#retiredTargetDirectory(record, target)
    const existing = await this.#readClaimDirectory(source, hash, true)
    if (!existing) return
    if (!sameClaim(existing, record)) {
      throw new WriteCoordinationStateError(
        "Discord retired write claim changed identity",
      )
    }
    let cleanup: string
    try {
      cleanup = await mkdtemp(join(this.#stagingDirectory, ".retired-"))
    } catch (error) {
      throw new WriteCoordinationStateError(
        "Unable to stage retired Discord write claim cleanup",
        { cause: error },
      )
    }
    let moved = false
    try {
      try {
        await rename(source, join(cleanup, "claim"))
        moved = true
      } catch (error) {
        if (!await pathExists(source)) return
        throw new WriteCoordinationStateError(
          "Unable to stage retired Discord write claim cleanup",
          { cause: error },
        )
      }
      await Promise.all([
        syncDirectory(this.#retiredDirectory),
        syncDirectory(this.#stagingDirectory),
      ])
    } finally {
      await rm(cleanup, { force: true, recursive: true }).catch(() => undefined)
      if (moved) await syncDirectory(this.#stagingDirectory).catch(() => undefined)
    }
  }

  async #readClaimDirectory(
    directory: string,
    expectedHash: string,
    missingAllowed: boolean,
  ): Promise<WriteClaimRecord | undefined> {
    if (!await inspectPrivateDirectory(directory, missingAllowed)) return undefined
    let entries: string[]
    try {
      entries = await readdir(directory)
    } catch (error) {
      if (missingAllowed && !await pathExists(directory)) return undefined
      throw new WriteCoordinationStateError(
        "Unable to inspect Discord write claim directory",
        { cause: error },
      )
    }
    if (entries.length !== 1 || entries[0] !== CLAIM_FILE) {
      if (missingAllowed && !await pathExists(directory)) return undefined
      throw new WriteCoordinationStateError(
        "Discord write claim directory has unexpected entries",
      )
    }
    let value: unknown
    try {
      value = await readPrivateRecord(
        join(directory, CLAIM_FILE),
        MAX_CLAIM_BYTES,
        false,
      )
    } catch (error) {
      if (missingAllowed && !await pathExists(directory)) return undefined
      throw error
    }
    const record = parseClaim(value)
    if (!record.targets.some(
      (target) => writeCoordinationTargetHash(target) === expectedHash,
    )) {
      throw new WriteCoordinationStateError(
        "Discord write claim does not match its target directory",
      )
    }
    return record
  }

  async #readPublishedClaim(
    target: WriteCoordinationTarget,
  ): Promise<WriteClaimRecord | undefined> {
    const hash = writeCoordinationTargetHash(target)
    return this.#readClaimDirectory(
      join(this.#claimsDirectory, hash),
      hash,
      true,
    )
  }

  async #publishTarget(
    record: WriteClaimRecord,
    target: WriteCoordinationTarget,
  ): Promise<boolean> {
    const hash = writeCoordinationTargetHash(target)
    let staging: string
    try {
      staging = await mkdtemp(join(this.#stagingDirectory, ".claim-"))
    } catch (error) {
      throw new WriteCoordinationStateError(
        "Unable to stage Discord write claim",
        { cause: error },
      )
    }
    let published = false
    try {
      await inspectPrivateDirectory(staging, false)
      await writeExclusiveRecord(join(staging, CLAIM_FILE), record)
      const targetDirectory = join(this.#claimsDirectory, hash)
      try {
        await rename(staging, targetDirectory)
        published = true
      } catch (error) {
        if (await pathExists(targetDirectory)) return false
        throw new WriteCoordinationStateError(
          "Unable to publish Discord write claim",
          { cause: error },
        )
      }
      await Promise.all([
        syncDirectory(this.#claimsDirectory),
        syncDirectory(this.#stagingDirectory),
      ])
      return true
    } finally {
      if (!published) {
        await rm(staging, { force: true, recursive: true }).catch(() => undefined)
        await syncDirectory(this.#stagingDirectory).catch(() => undefined)
      }
    }
  }

  async #retireOwnedClaim(record: WriteClaimRecord, requireOutcomeGuard = false): Promise<number> {
    if (requiresOutcomeGuard(record.kind)) {
      if (requireOutcomeGuard) {
        try {
          await inspectPrivateDirectory(this.#outcomeGuardsDirectory, false)
          const guard = await this.#readOutcomeGuard(record.claimId, false)
          if (!guard || !sameClaim(guard, record)) throw new WriteCoordinationQuarantinedError(record.claimId)
        } catch {
          throw new WriteCoordinationQuarantinedError(record.claimId)
        }
      } else if (await inspectPrivateDirectory(this.#outcomeGuardsDirectory, true)) {
        const guard = await this.#readOutcomeGuard(record.claimId, true)
        if (guard && !sameClaim(guard, record)) throw new WriteCoordinationStateError("Discord write outcome guard changed identity before claim release")
      }
    }
    let released = 0
    for (const target of record.targets) {
      const hash = writeCoordinationTargetHash(target)
      const source = join(this.#claimsDirectory, hash)
      const destination = this.#retiredTargetDirectory(record, target)
      const existing = await this.#readClaimDirectory(source, hash, true)
      if (!existing) {
        const retired = await this.#readClaimDirectory(destination, hash, true)
        if (retired && !sameClaim(retired, record)) {
          throw new WriteCoordinationStateError(
            "Discord retired write claim changed identity",
          )
        }
        continue
      }
      if (existing.claimId !== record.claimId) continue
      if (!sameClaim(existing, record)) {
        throw new WriteCoordinationStateError(
          "Discord write claim changed identity before release",
        )
      }
      const retired = await this.#readClaimDirectory(destination, hash, true)
      if (retired) {
        if (!sameClaim(retired, record)) {
          throw new WriteCoordinationStateError(
            "Discord retired write claim changed identity",
          )
        }
        const current = await this.#readClaimDirectory(source, hash, true)
        if (!current || current.claimId !== record.claimId) continue
        if (!sameClaim(current, record)) {
          throw new WriteCoordinationStateError(
            "Discord write claim changed identity before release",
          )
        }
        throw new WriteCoordinationStateError(
          "Discord write claim exists in active and retired state",
        )
      }
      try {
        await rename(source, destination)
      } catch (error) {
        if (!await pathExists(source)) continue
        throw new WriteCoordinationStateError(
          "Unable to retire Discord write claim",
          { cause: error },
        )
      }
      released += 1
    }
    await Promise.all([
      syncDirectory(this.#claimsDirectory),
      syncDirectory(this.#retiredDirectory),
    ])
    for (const target of record.targets) {
      await this.#discardRetiredClaim(record, target)
    }
    await this.#removeOutcomeGuard(record)
    return released
  }

  async #receiptEvidence(record: WriteClaimRecord, localGuardedSettlement = false, expectedActivityId?: string): Promise<ReceiptEvidence> {
    try {
      if (requiresOutcomeGuard(record.kind) && !localGuardedSettlement) {
        if (!await inspectPrivateDirectory(this.#outcomeGuardsDirectory, true)) return "unreadable"
        const guard = await this.#readOutcomeGuard(record.claimId, true)
        return guard && sameClaim(guard, record) ? "uncertain" : "unreadable"
      }
      if (
        isApplicationOperationKind(record.kind)
        && !this.#operationStore.getApplication
      ) return "unreadable"
      if (
        isDirectMessageOperationKind(record.kind)
        && !this.#operationStore.getDirectMessage
      ) return "unreadable"
      const receipt = isApplicationOperationKind(record.kind)
        ? await this.#operationStore.getApplication!(
            record.kind,
            record.operationKeyHash,
          )
        : isDirectMessageOperationKind(record.kind)
          ? await this.#operationStore.getDirectMessage!(
              record.kind,
              record.operationKeyHash,
            )
          : await this.#operationStore.get(
              record.kind,
              record.operationKeyHash,
            )
      if (record.kind === "application-tag-change") return receipt === undefined ? "missing" : applicationTagReceiptEvidence(receipt, record)
      if (record.kind === "message-attachment-edit") {
        return receipt === undefined ? "missing" : messageAttachmentEditReceiptEvidence(receipt, record)
      }
      if (record.kind === "attachment-message") {
        return receipt === undefined ? "missing" : attachmentMessageReceiptEvidence(receipt, record)
      }
      if (record.kind === "channel-type-conversion" || record.kind === "channel-move-sync") {
        return receipt === undefined ? "missing" : channelManagementReceiptEvidence(receipt, record)
      }
      if (record.kind === "stage-participant-change" || record.kind === "stage-self-change") {
        return receipt === undefined ? "missing" : stageVoiceReceiptEvidence(receipt, record)
      }
      if (record.kind === "stage-instance-change") {
        return receipt === undefined ? "missing" : stageInstanceReceiptEvidence(receipt, record)
      }
      if (record.kind === "channel-creation") {
        return receipt === undefined ? "missing" : channelCreationReceiptEvidence(receipt, record)
      }
      if (record.kind === "webhook-creation" || record.kind === "webhook-change") {
        return receipt === undefined ? "missing" : webhookAdministrationReceiptEvidence(receipt, record)
      }
      if (record.kind === WEBHOOK_THREAD_CHANGE_KIND) {
        if (receipt === undefined) return "missing"
        const row = captureWebhookThreadChangeReceipt(receipt)
        const targets = webhookThreadChangeTargets(row)
        if (row.operationKeyHash !== record.operationKeyHash || targets.length !== record.targets.length
          || !targets.every(t => record.targets.some(actual => targetDescriptor(actual) === targetDescriptor(t)))) return "unreadable"
        return row.planDigest === record.planDigest ? row.status : "different-plan"
      }
      if (record.kind === WEBHOOK_THREAD_KIND) {
        if (receipt === undefined) return "missing"
        const row = captureWebhookThreadReceipt(receipt)
        const targets = webhookThreadTargets(row)
        if (row.operationKeyHash !== record.operationKeyHash || targets.length !== record.targets.length
          || !targets.every(t => record.targets.some(actual => targetDescriptor(actual) === targetDescriptor(t)))) return "unreadable"
        return row.planDigest === record.planDigest ? row.status : "different-plan"
      }
      if (!receipt) return "missing"
      if (isDirectMessageOperationKind(record.kind) && !directMessageReceiptMatchesClaim(receipt, record)) return "unreadable"
      if (requiresOutcomeGuard(record.kind)) {
        const member = record.targets.find((target) => target.kind === "member")
        const guild = record.targets.find((target) => target.kind === "guild-collection")
        if (receipt.kind !== record.kind || member?.kind !== "member" || guild?.kind !== "guild-collection"
          || !("guildId" in receipt) || receipt.guildId !== guild.guildId || receipt.resourceId !== (record.kind === "guild-media-change" ? guild.guildId : member.id)
          || receipt.operationKeyHash !== record.operationKeyHash
          || record.kind === "guild-media-change" && (receipt.schemaVersion !== CLAIM_SCHEMA_VERSION || expectedActivityId !== undefined && receipt.activityId !== expectedActivityId)
          || receipt.status === "completed" && (receipt.verification !== "match" || receipt.error !== null)
          || receipt.status === "failed" && (receipt.verification !== null || receipt.error === null)) return "unreadable"
      }
      if (receipt.planDigest !== record.planDigest) return "different-plan"
      return receipt.status
    } catch {
      return "unreadable"
    }
  }

  #ownerState(record: WriteClaimRecord): WriteCoordinationOwnerState {
    if (ACTIVE_LOCAL_CLAIMS.has(this.#localClaimKey(record.claimId))) {
      return "alive"
    }
    if (record.ownerPid === this.#ownerPid) return "dead"
    try {
      return this.#processAlive(record.ownerPid) ? "alive" : "dead"
    } catch {
      return "unknown"
    }
  }

  async #settledGuardedCallback(record: WriteClaimRecord, value: unknown, failed: boolean): Promise<boolean> {
    const guard = await this.#readOutcomeGuard(record.claimId, true)
    if (!guard || !sameClaim(guard, record)) return false
    if (!value || typeof value !== "object" || Array.isArray(value)) return false
    const result = value as Record<string, unknown>
    if (record.kind === WEBHOOK_THREAD_CHANGE_KIND) {
      if (failed) return false
      try {
        const expected = captureWebhookThreadChangeReceipt(value)
        const targets = webhookThreadChangeTargets(expected)
        if (expected.status !== "completed" || expected.operationKeyHash !== record.operationKeyHash || expected.planDigest !== record.planDigest
          || targets.length !== record.targets.length || !targets.every(t => record.targets.some(actual => targetDescriptor(actual) === targetDescriptor(t)))) return false
        return sameWebhookThreadChangeReceipt(expected, captureWebhookThreadChangeReceipt(await this.#operationStore.get(record.kind, record.operationKeyHash)))
      } catch { return false }
    }
    if (record.kind === WEBHOOK_THREAD_KIND) {
      if (failed) return false
      try {
        const expected = captureWebhookThreadReceipt(value)
        const targets = webhookThreadTargets(expected)
        if (expected.status !== "completed" || expected.operationKeyHash !== record.operationKeyHash || expected.planDigest !== record.planDigest
          || targets.length !== record.targets.length || !targets.every(t => record.targets.some(actual => targetDescriptor(actual) === targetDescriptor(t)))) return false
        return sameWebhookThreadReceipt(expected, captureWebhookThreadReceipt(await this.#operationStore.get(record.kind, record.operationKeyHash)))
      } catch { return false }
    }
    if (record.kind === "guild-feature-change") {
      if (failed) return false
      try {
        const expected = captureGuildFeatureReceipt(value)
        if (expected.status !== "completed" || expected.operationKeyHash !== record.operationKeyHash || expected.planDigest !== record.planDigest) return false
        const targets = guildFeatureTargets(expected.guildId, expected.selectionMask)
        if (targets.length !== record.targets.length
          || !targets.every(target => record.targets.some(actual => targetDescriptor(target) === targetDescriptor(actual)))) return false
        const stored = captureGuildFeatureReceipt(await this.#operationStore.get(record.kind, record.operationKeyHash))
        return sameGuildFeatureReceipt(expected, stored)
      } catch { return false }
    }
    const member = record.targets.find((target) => target.kind === "member")
    const guild = record.targets.find((target) => target.kind === "guild-collection")
    if (member?.kind !== "member" || guild?.kind !== "guild-collection"
      || result.botId !== member.id || result.guildId !== guild.guildId
      || result.operationKeyHash !== record.operationKeyHash || result.planDigest !== record.planDigest
      || result.schemaVersion !== CLAIM_SCHEMA_VERSION) return false
    if (record.kind === "guild-media-change" && (!canonicalPositiveId(result.applicationId)
      || result.status !== "already-current" && (typeof result.activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(result.activityId)))) return false
    const evidence = await this.#receiptEvidence(record, true, record.kind === "guild-media-change" && typeof result.activityId === "string" ? result.activityId : undefined)
    if (failed) return (record.kind === "guild-media-change" ? result.status === "failed" : ["failed", "blocked-audit-failed"].includes(String(result.status))) && evidence === "failed"
    return result.status === "completed" && evidence === "completed"
      || result.status === "already-current" && evidence === "missing" && result.activityId === null
        && Array.isArray(result.changedFields) && result.changedFields.length === 0
  }

  async #acquire(record: WriteClaimRecord): Promise<void> {
    for (;;) {
      const targetHashes = new Set(record.targets.map(writeCoordinationTargetHash))
      const guard = (await this.#outcomeGuards()).find((candidate) => candidate.targets.some((target) => targetHashes.has(writeCoordinationTargetHash(target))))
      if (guard) {
        if (guard.claimId === record.claimId) throw new WriteCoordinationStateError("Generated Discord write claim already has an outcome guard")
        const local = ACTIVE_LOCAL_CLAIMS.get(this.#localClaimKey(guard.claimId))
        if (local) { await local; continue }
        if (this.#ownerState(guard) === "alive" && guard.ownerPid !== this.#ownerPid) throw new WriteCoordinationConflictError(guard.claimId)
        throw new WriteCoordinationQuarantinedError(guard.claimId)
      }
      let incumbent: WriteClaimRecord | undefined
      let retry = false
      try {
        for (const target of record.targets) {
          if (await this.#publishTarget(record, target)) continue
          incumbent = await this.#readPublishedClaim(target)
          if (!incumbent) {
            retry = true
          }
          break
        }
      } catch (error) {
        await this.#retireOwnedClaim(record).catch(() => undefined)
        throw error
      }
      if (retry) {
        await this.#retireOwnedClaim(record)
        continue
      }
      if (!incumbent) return
      await this.#retireOwnedClaim(record)

      const local = ACTIVE_LOCAL_CLAIMS.get(
        this.#localClaimKey(incumbent.claimId),
      )
      if (local) {
        await local
        continue
      }

      const ownerState = this.#ownerState(incumbent)
      if (ownerState === "alive" && incumbent.ownerPid !== this.#ownerPid) {
        throw new WriteCoordinationConflictError(incumbent.claimId)
      }
      if (ownerState === "unknown") {
        throw new WriteCoordinationQuarantinedError(incumbent.claimId)
      }
      const evidence = await this.#receiptEvidence(incumbent)
      if (incumbent.kind === CHANGE_SET_KIND || !safeRecoveryEvidence(evidence)) {
        throw new WriteCoordinationQuarantinedError(incumbent.claimId)
      }
      await this.#retireOwnedClaim(incumbent)
    }
  }

  async #scanClaims(): Promise<PublishedClaim[]> {
    if (!await this.#ensureDirectory(false)) return []
    let entries
    try {
      entries = await readdir(this.#claimsDirectory, { withFileTypes: true })
    } catch (error) {
      throw new WriteCoordinationStateError(
        "Unable to list Discord write claims",
        { cause: error },
      )
    }
    const claims: PublishedClaim[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !TARGET_HASH_PATTERN.test(entry.name)) {
        throw new WriteCoordinationStateError(
          "Discord write claims directory has an unexpected entry",
        )
      }
      const record = await this.#readClaimDirectory(
        join(this.#claimsDirectory, entry.name),
        entry.name,
        true,
      )
      if (!record) continue
      claims.push({ hash: entry.name, record })
    }
    for (const record of await this.#outcomeGuards()) {
      claims.push({ hash: writeCoordinationTargetHash(record.targets[0]!), record, guardOnly: true })
    }
    return claims
  }

  async list(): Promise<WriteCoordinationList> {
    const published = await this.#scanClaims()
    const grouped = new Map<string, { hashes: Set<string>; record: WriteClaimRecord }>()
    for (const claim of published) {
      const existing = grouped.get(claim.record.claimId)
      if (existing) {
        if (!sameClaim(existing.record, claim.record)) {
          throw new WriteCoordinationStateError(
            "Discord write claim ID has conflicting records",
          )
        }
        if (!claim.guardOnly) existing.hashes.add(claim.hash)
      } else {
        grouped.set(claim.record.claimId, {
          hashes: new Set(claim.guardOnly ? [] : [claim.hash]),
          record: claim.record,
        })
      }
    }
    const claims = await Promise.all([...grouped.values()].map(async ({ hashes, record }) => {
      const ownerState = this.#ownerState(record)
      const receiptState = await this.#receiptEvidence(record)
      const state: WriteCoordinationClaimState = ownerState === "alive"
        ? "active"
        : ownerState === "dead" && record.kind !== CHANGE_SET_KIND && safeRecoveryEvidence(receiptState)
          ? "auto-reclaimable"
          : "review-required"
      return {
        claimId: record.claimId,
        createdAt: record.createdAt,
        kind: record.kind,
        operationKeyHash: record.operationKeyHash,
        ownerPid: record.ownerPid,
        ownerState,
        planDigest: record.planDigest,
        publishedTargetCount: hashes.size,
        receiptState,
        schemaVersion: CLAIM_SCHEMA_VERSION,
        state,
        targets: record.targets,
      } satisfies WriteCoordinationClaimStatus
    }))
    claims.sort((left, right) => (
      compareCanonicalText(left.createdAt, right.createdAt)
      || compareCanonicalText(left.claimId, right.claimId)
    ))
    return {
      claims,
      schemaVersion: CLAIM_SCHEMA_VERSION,
      status: "ok",
    }
  }

  async #readAcknowledgement(
    claimId: string,
  ): Promise<ResolutionAcknowledgement | undefined> {
    const directory = join(this.#resolutionsDirectory, claimId)
    if (!await inspectPrivateDirectory(directory, true)) return undefined
    const entries = await readdir(directory)
    if (entries.length !== 1 || entries[0] !== ACKNOWLEDGEMENT_FILE) {
      throw new WriteCoordinationStateError(
        "Discord write resolution directory has unexpected entries",
      )
    }
    return parseAcknowledgement(await readPrivateRecord(
      join(directory, ACKNOWLEDGEMENT_FILE),
      MAX_RESOLUTION_BYTES,
      false,
    ))
  }

  async #publishAcknowledgement(
    acknowledgement: ResolutionAcknowledgement,
  ): Promise<void> {
    const existing = await this.#readAcknowledgement(acknowledgement.claim.claimId)
    if (existing) {
      if (!sameClaim(existing.claim, acknowledgement.claim)) {
        throw new WriteCoordinationResolutionError(
          "Discord write claim already has a different resolution acknowledgement",
        )
      }
      return
    }
    let staging: string
    try {
      staging = await mkdtemp(join(this.#resolutionsDirectory, ".resolution-"))
    } catch (error) {
      throw new WriteCoordinationStateError(
        "Unable to stage Discord write resolution",
        { cause: error },
      )
    }
    let published = false
    try {
      await inspectPrivateDirectory(staging, false)
      await writeExclusiveRecord(
        join(staging, ACKNOWLEDGEMENT_FILE),
        acknowledgement,
      )
      const target = join(
        this.#resolutionsDirectory,
        acknowledgement.claim.claimId,
      )
      try {
        await rename(staging, target)
        published = true
      } catch (error) {
        if (!await pathExists(target)) {
          throw new WriteCoordinationStateError(
            "Unable to publish Discord write resolution",
            { cause: error },
          )
        }
        const concurrent = await this.#readAcknowledgement(
          acknowledgement.claim.claimId,
        )
        if (!concurrent || !sameClaim(concurrent.claim, acknowledgement.claim)) {
          throw new WriteCoordinationResolutionError(
            "Discord write claim already has a different resolution acknowledgement",
          )
        }
      }
      await syncDirectory(this.#resolutionsDirectory)
    } finally {
      if (!published) {
        await rm(staging, { force: true, recursive: true }).catch(() => undefined)
      }
    }
  }

  async resolve(
    claimIdValue: string,
    confirmationValue: string,
  ): Promise<WriteCoordinationResolution> {
    const claimId = normalizeClaimId(claimIdValue)
    if (confirmationValue !== claimId) {
      throw new WriteCoordinationResolutionError(
        "Discord write claim resolution requires the exact claim ID as confirmation",
      )
    }
    await this.#ensureDirectory(true)
    const published = await this.#scanClaims()
    const records = published
      .filter((claim) => claim.record.claimId === claimId)
      .map((claim) => claim.record)
    let record = records[0]
    for (const candidate of records.slice(1)) {
      if (!record || !sameClaim(record, candidate)) {
        throw new WriteCoordinationResolutionError(
          "Discord write claim has conflicting target records",
        )
      }
    }
    const existingAcknowledgement = await this.#readAcknowledgement(claimId)
    if (!record) {
      if (!existingAcknowledgement) {
        throw new WriteCoordinationResolutionError("Discord write claim was not found")
      }
      record = existingAcknowledgement.claim
      await this.#retireOwnedClaim(record)
      return {
        claimId,
        releasedTargetCount: 0,
        schemaVersion: RESOLUTION_SCHEMA_VERSION,
        status: "already-resolved",
      }
    }
    if (this.#ownerState(record) !== "dead") {
      throw new WriteCoordinationResolutionError(
        "Discord write claim owner must be stopped before resolution",
      )
    }
    if (existingAcknowledgement && !sameClaim(existingAcknowledgement.claim, record)) {
      throw new WriteCoordinationResolutionError(
        "Discord write claim resolution acknowledgement changed identity",
      )
    }
    if (!existingAcknowledgement) {
      await this.#publishAcknowledgement({
        claim: record,
        reason: RESOLUTION_REASON,
        resolvedAt: this.#clock().toISOString(),
        resolverPid: this.#ownerPid,
        schemaVersion: RESOLUTION_SCHEMA_VERSION,
      })
    }
    const releasedTargetCount = await this.#retireOwnedClaim(record)
    return {
      claimId,
      releasedTargetCount,
      schemaVersion: RESOLUTION_SCHEMA_VERSION,
      status: "resolved",
    }
  }

  run<T>(intent: WriteCoordinationIntent, operation: () => Promise<T>, options?: WriteCoordinationRunOptions): Promise<T> {
    return this.#run(intent, operation, undefined, options)
  }

  runWebhookThreadMessageChange<T>(intent: WriteCoordinationIntent, operation: (gate: WebhookThreadReservationGate) => Promise<T>): Promise<T> {
    if (typeof operation !== "function") return Promise.reject(new TypeError("Discord write coordination operation must be a function"))
    return this.#run(intent, gate => {
      if (!gate) throw new WriteCoordinationStateError("Webhook thread write reservation gate was unavailable")
      return operation(gate)
    }, WEBHOOK_THREAD_CHANGE_KIND)
  }

  runWebhookThreadPublication<T>(intent: WriteCoordinationIntent, operation: (gate: WebhookThreadReservationGate) => Promise<T>): Promise<T> {
    if (typeof operation !== "function") return Promise.reject(new TypeError("Discord write coordination operation must be a function"))
    return this.#run(intent, gate => {
      if (!gate) throw new WriteCoordinationStateError("Webhook thread write reservation gate was unavailable")
      return operation(gate)
    }, WEBHOOK_THREAD_KIND)
  }

  async #run<T>(
    intentValue: WriteCoordinationIntent,
    operation: (gate?: WebhookThreadReservationGate) => Promise<T>,
    selectedWebhookKind: WebhookGuardKind | undefined,
    options?: WriteCoordinationRunOptions,
  ): Promise<T> {
    if (typeof operation !== "function") {
      throw new TypeError("Discord write coordination operation must be a function")
    }
    const intent = normalizeIntent(selectedWebhookKind ? captureWebhookThreadValue(intentValue) : intentValue)
    if (selectedWebhookKind !== (intent.kind === WEBHOOK_THREAD_KIND || intent.kind === WEBHOOK_THREAD_CHANGE_KIND ? intent.kind : undefined)) throw new WriteCoordinationStateError("Webhook thread write requires dedicated coordinated admission")
    const releasePending = releasePendingOnVerifiedPause(
      intent,
      options,
    )
    await this.#ensureDirectory(true)
    const claimId = this.#randomId()
    if (!CLAIM_ID_PATTERN.test(claimId)) {
      throw new WriteCoordinationStateError(
        "Generated Discord write claim ID is invalid",
      )
    }
    const record: WriteClaimRecord = {
      claimId,
      createdAt: this.#clock().toISOString(),
      kind: intent.kind,
      operationKeyHash: intent.operationKeyHash,
      ownerPid: this.#ownerPid,
      planDigest: intent.planDigest,
      schemaVersion: CLAIM_SCHEMA_VERSION,
      targets: [...intent.targets],
    }
    parseClaim(record)

    let resolveLocal: (() => void) | undefined
    const localDone = new Promise<void>((resolvePromise) => {
      resolveLocal = resolvePromise
    })
    const activeKey = this.#localClaimKey(claimId)
    if (ACTIVE_LOCAL_CLAIMS.has(activeKey)) {
      throw new WriteCoordinationStateError("Discord write claim ID is already active")
    }
    ACTIVE_LOCAL_CLAIMS.set(activeKey, localDone)
    try {
      await this.#acquire(record)
      if (intent.kind === CHANGE_SET_KIND && options?.beforeChangeSetReservation) {
        try { await options.beforeChangeSetReservation() } catch (error) {
          // Only the fresh admission check has run under this claim
          await this.#retireOwnedClaim(record)
          throw error
        }
      }
      if (requiresOutcomeGuard(record.kind)) await this.#armOutcomeGuard(record)
      let cancellation: WriteCoordinationStateError | undefined
      const gate: WebhookThreadReservationGate | undefined = selectedWebhookKind ? Object.freeze({ [WEBHOOK_GATE]: true as const }) : undefined
      if (gate) {
        let begun = false
        WEBHOOK_ADMISSIONS.set(gate, { intent, taken: false, reserve: (check, reserve) => {
          if (begun || !WEBHOOK_ADMISSIONS.has(gate)) throw new WriteCoordinationStateError("Webhook thread write reservation gate is spent")
          begun = true
          // This private cancellation identity can exist only before handing control to the reserve call
          try { check() } catch {
            cancellation = new WriteCoordinationStateError("Webhook thread write cancelled before reservation")
            throw cancellation
          }
          return reserve()
        } })
      }
      let result: T
      try {
        try { result = gate ? await operation(gate) : await operation() }
        finally { if (gate) WEBHOOK_ADMISSIONS.delete(gate) }
      } catch (error) {
        if (requiresOutcomeGuard(record.kind)) {
          if (selectedWebhookKind && cancellation !== undefined && error === cancellation) {
            let missing = false
            try { missing = await this.#operationStore.get(selectedWebhookKind, record.operationKeyHash) === undefined } catch {}
            if (missing) {
              await this.#retireOwnedClaim(record, true)
              throw cancellation
            }
          }
          const typedResult = record.kind === "guild-media-change"
            ? error instanceof GuildMediaExecutionError ? error.result : undefined
            : error instanceof GuildBotProfileExecutionError ? error.result : undefined
          if (!await this.#settledGuardedCallback(record, typedResult, true)) {
            throw new WriteCoordinationQuarantinedError(record.claimId, { cause: error })
          }
          await this.#retireOwnedClaim(record, true)
          throw error
        }
        const evidence = await this.#receiptEvidence(record)
        if (record.kind === CHANGE_SET_KIND || !safeRecoveryEvidence(evidence)) {
          throw new WriteCoordinationQuarantinedError(record.claimId, { cause: error })
        }
        await this.#retireOwnedClaim(record)
        throw error
      }
      if (requiresOutcomeGuard(record.kind)) {
        if (!await this.#settledGuardedCallback(record, result, false)) throw new WriteCoordinationQuarantinedError(record.claimId)
        await this.#retireOwnedClaim(record, true)
        return result
      }
      const evidence = await this.#receiptEvidence(record)
      if (record.kind === CHANGE_SET_KIND) {
        const status = (result as {status?: unknown} | null)?.status
        if (!(status === "completed" && evidence === "completed" || status === "failed" && evidence === "failed"
          || releasePending && evidence === "pending" && isVerifiedPause(result))) throw new WriteCoordinationQuarantinedError(record.claimId)
      }
      if (
        !safeRecoveryEvidence(evidence)
        && !(
          releasePending
          && evidence === "pending"
          && isVerifiedPause(result)
        )
      ) {
        throw new WriteCoordinationQuarantinedError(record.claimId)
      }
      await this.#retireOwnedClaim(record)
      return result
    } finally {
      ACTIVE_LOCAL_CLAIMS.delete(activeKey)
      resolveLocal?.()
    }
  }
}
