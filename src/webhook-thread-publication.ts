import { CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS, CONNECTOR_LIMITS, DISCORD_CHANNEL_TYPES, DISCORD_LIMITS, DISCORD_MESSAGE_FLAGS, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import type { DiscordAllowedMentions } from "./discord-client.js"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"
import { assertDiscordMessageContent, canonicalDiscordNotificationUserIds, discordAllowedMentions } from "./message-safety.js"
import { stableString } from "./normalize.js"
import { captureSilentEmbedPublicationValue } from "./silent-embed-publication.js"
import { operationKeyHash } from "./write-input.js"

export type WebhookThreadPublicationTarget =
  | { kind: "existing-thread"; threadId: string; acknowledgeThreadReopening: boolean }
  | { kind: "new-post"; name: string; appliedTagIds: readonly string[]; acknowledgePostCreation: true }

export interface WebhookThreadRoute { guildId: string; parentChannelId: string; webhookId: string }
export interface WebhookThreadPublicationRequest extends WebhookThreadRoute {
  target: WebhookThreadPublicationTarget
  acknowledgeWebhookPublication: true
  content: string
  notifyUserIds: readonly string[]
  operationKey: string
  reviewReason: string
}
export interface NormalizedWebhookThreadPublicationRequest extends WebhookThreadPublicationRequest {
  operationKeyHash: string
  notifyUserIds: string[]
}
export interface WebhookThreadMessageLookupRequest extends WebhookThreadRoute { threadId: string; messageId: string }
export interface ExecuteWebhookThreadPublicationInput { content: string; allowedMentions: DiscordAllowedMentions; target: WebhookThreadPublicationTarget }
export const WEBHOOK_THREAD_BODY_BYTES = 65_536
const ROUTE_KEYS = ["guildId", "parentChannelId", "webhookId"]
const TEXT_CONTROLS = /[\u0000-\u001f\u007f]/u
const REVIEW_REASON_LIMIT = 512

export function invalidWebhookThreadEvidence(): never { throw new RangeError("Webhook thread publication evidence is invalid or unavailable") }
const invalid = invalidWebhookThreadEvidence
export function captureWebhookThreadValue<T>(value: T): T {
  try { return captureSilentEmbedPublicationValue(value) } catch { return invalid() }
}
export function webhookThreadId(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) return invalid()
  return value
}
function record(value: unknown, keys?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || (keys && (Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value, k))))) return invalid()
  return value as Record<string, unknown>
}
function ids(value: unknown, limit: number): string[] {
  if (!Array.isArray(value) || value.length > limit) return invalid()
  const result = value.map(webhookThreadId).sort()
  if (new Set(result).size !== result.length) return invalid()
  return result
}
function text(value: unknown, limit: number): string {
  if (typeof value !== "string" || value.trim() !== value || !value.length || [...value].length > limit || TEXT_CONTROLS.test(value)) return invalid()
  return value
}
function target(value: unknown): WebhookThreadPublicationTarget {
  const r = record(value)
  if (r.kind === "existing-thread") {
    record(r, ["kind", "threadId", "acknowledgeThreadReopening"])
    if (typeof r.acknowledgeThreadReopening !== "boolean") return invalid()
    return { kind: r.kind, threadId: webhookThreadId(r.threadId), acknowledgeThreadReopening: r.acknowledgeThreadReopening }
  }
  record(r, ["kind", "name", "appliedTagIds", "acknowledgePostCreation"])
  if (r.kind !== "new-post" || r.acknowledgePostCreation !== true) return invalid()
  return { kind: r.kind, name: text(r.name, DISCORD_LIMITS.channelNameCharacters), appliedTagIds: ids(r.appliedTagIds, DISCORD_LIMITS.forumAppliedTags), acknowledgePostCreation: true }
}
function route(r: Record<string, unknown>): WebhookThreadRoute {
  return { guildId: webhookThreadId(r.guildId), parentChannelId: webhookThreadId(r.parentChannelId), webhookId: webhookThreadId(r.webhookId) }
}
function notifications(content: string, value: unknown): string[] {
  try { return canonicalDiscordNotificationUserIds(content, ids(value, CONNECTOR_LIMITS.interactionNotificationUsers)) } catch { return invalid() }
}
export function normalizeWebhookThreadPublicationRequest(value: WebhookThreadPublicationRequest): NormalizedWebhookThreadPublicationRequest {
  const r = record(captureWebhookThreadValue(value), [...ROUTE_KEYS, "target", "acknowledgeWebhookPublication", "content", "notifyUserIds", "operationKey", "reviewReason"])
  if (r.acknowledgeWebhookPublication !== true || typeof r.content !== "string" || typeof r.operationKey !== "string") return invalid()
  assertDiscordMessageContent(r.content)
  const destination = target(r.target)
  if (destination.kind === "existing-thread" && destination.threadId === r.parentChannelId) return invalid()
  return { ...route(r), target: destination, acknowledgeWebhookPublication: true, content: r.content, notifyUserIds: notifications(r.content, r.notifyUserIds),
    operationKey: r.operationKey, operationKeyHash: operationKeyHash(r.operationKey), reviewReason: text(r.reviewReason, REVIEW_REASON_LIMIT) }
}
export function normalizeWebhookThreadMessageLookupRequest(value: WebhookThreadMessageLookupRequest): WebhookThreadMessageLookupRequest {
  const r = record(captureWebhookThreadValue(value), [...ROUTE_KEYS, "threadId", "messageId"])
  if (r.threadId === r.parentChannelId) return invalid()
  return { ...route(r), threadId: webhookThreadId(r.threadId), messageId: webhookThreadId(r.messageId) }
}
export function webhookThreadPublicationBody(input: ExecuteWebhookThreadPublicationInput) {
  const r = record(captureWebhookThreadValue(input), ["content", "allowedMentions", "target"])
  if (typeof r.content !== "string") return invalid()
  assertDiscordMessageContent(r.content)
  const mentions = record(r.allowedMentions)
  const allowed = discordAllowedMentions(notifications(r.content, Object.hasOwn(mentions, "users") ? mentions.users : []), false)
  if (stableString(mentions) !== stableString(allowed)) return invalid()
  const destination = target(r.target)
  const body = { content: r.content, allowed_mentions: allowed, flags: DISCORD_MESSAGE_FLAGS.suppressEmbeds,
    ...(destination.kind === "new-post" ? { thread_name: destination.name, applied_tags: destination.appliedTagIds } : {}) }
  if (Buffer.byteLength(JSON.stringify(body)) > WEBHOOK_THREAD_BODY_BYTES) return invalid()
  return { body, threadId: destination.kind === "existing-thread" ? destination.threadId : null }
}
function integer(value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) return invalid()
  return value
}
function bool(value: unknown): boolean { return typeof value === "boolean" ? value : invalid() }
function timestamp(value: unknown): string { return isExplicitOffsetIso8601Timestamp(value) ? value : invalid() }
function nullable<T>(value: unknown, validate: (value: unknown) => T): T | null { return value === null ? null : validate(value) }
export function webhookThreadDuration(value: unknown): number {
  if (!(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly unknown[]).includes(value)) return invalid()
  return value as number
}
export function webhookThreadSlowmode(value: unknown): number { return integer(value, DISCORD_LIMITS.channelRateLimitSeconds) }
export function projectWebhookPublicationThread(value: unknown) {
  const r = record(captureWebhookThreadValue(value))
  const metadata = record(r.thread_metadata)
  const type = r.type
  if (type !== DISCORD_CHANNEL_TYPES.privateThread && type !== DISCORD_CHANNEL_TYPES.publicThread && type !== DISCORD_CHANNEL_TYPES.announcementThread) return invalid()
  if (type !== DISCORD_CHANNEL_TYPES.privateThread && Object.hasOwn(metadata, "invitable")) return invalid()
  return { threadId: webhookThreadId(r.id), guildId: webhookThreadId(r.guild_id), parentChannelId: webhookThreadId(r.parent_id), ownerId: webhookThreadId(r.owner_id),
    type, name: text(r.name, DISCORD_LIMITS.channelNameCharacters), archived: bool(metadata.archived), locked: bool(metadata.locked),
    archiveDuration: webhookThreadDuration(metadata.auto_archive_duration), archiveTimestamp: nullable(metadata.archive_timestamp, timestamp),
    ...(Object.hasOwn(metadata, "create_timestamp") ? { createTimestamp: nullable(metadata.create_timestamp, timestamp) } : {}),
    ...(Object.hasOwn(metadata, "invitable") ? { invitable: bool(metadata.invitable) } : {}),
    ...(Object.hasOwn(r, "applied_tags") ? { appliedTagIds: ids(r.applied_tags, DISCORD_LIMITS.forumAppliedTags) } : {}),
    ...(Object.hasOwn(r, "flags") ? { flags: integer(r.flags, 0x7fffffff) } : {}),
    ...(Object.hasOwn(r, "rate_limit_per_user") ? { slowmode: webhookThreadSlowmode(r.rate_limit_per_user) } : {}),
  }
}
export type WebhookPublicationThread = ReturnType<typeof projectWebhookPublicationThread>
function returnedUserId(value: unknown): string {
  const user = record(value)
  const nullableString = (v: unknown) => v === null || typeof v === "string"
  if (typeof user.username !== "string" || typeof user.discriminator !== "string" || !nullableString(user.avatar) || !nullableString(user.global_name)
    || typeof user.public_flags !== "number" || !Number.isInteger(user.public_flags) || user.public_flags < -0x80000000 || user.public_flags > 0x7fffffff
    || !Number.isSafeInteger(user.flags)) return invalid()
  if (user.primary_guild !== null) {
    const primary = record(user.primary_guild)
    if (primary.identity_guild_id !== null) webhookThreadId(primary.identity_guild_id)
    if (primary.identity_enabled !== null && typeof primary.identity_enabled !== "boolean" || !nullableString(primary.tag) || !nullableString(primary.badge)) return invalid()
  }
  return webhookThreadId(user.id)
}
export class WebhookThreadMessageDriftError extends Error {
  constructor(readonly messageId: string, readonly threadId: string, readonly webhookId: string, readonly guildId: string | undefined) {
    super("Discord webhook thread message has different modeled content or metadata")
  }
}
export function projectWebhookPublicationMessage(value: unknown) {
  const r = record(captureWebhookThreadValue(value))
  const type = integer(r.type, 0x7fffffff)
  const flags = integer(r.flags, 0x7fffffff)
  const tts = bool(r.tts)
  const mentionEveryone = bool(r.mention_everyone)
  const editedAt = nullable(r.edited_timestamp, timestamp)
  if (typeof r.content !== "string") return invalid()
  const collectionKeys = ["embeds", "attachments", "components", "mention_roles", ...["sticker_items", "stickers", "message_snapshots"].filter(key => Object.hasOwn(r, key))]
  let nonemptyCollection = false
  for (const key of collectionKeys) {
    if (!Array.isArray(r[key])) return invalid()
    if (r[key].length) nonemptyCollection = true
  }
  const webhookId = webhookThreadId(r.webhook_id)
  if (returnedUserId(r.author) !== webhookId || !Array.isArray(r.mentions)) return invalid()
  const result = { messageId: webhookThreadId(r.id), threadId: webhookThreadId(r.channel_id), webhookId, content: r.content,
    notifyUserIds: ids(r.mentions.map(returnedUserId), CONNECTOR_LIMITS.interactionNotificationUsers),
    timestamp: timestamp(r.timestamp), pinned: bool(r.pinned), ...(Object.hasOwn(r, "guild_id") ? { guildId: webhookThreadId(r.guild_id) } : {}),
    ...(Object.hasOwn(r, "thread") ? { thread: projectWebhookPublicationThread(r.thread) } : {}) }
  if (type !== 0 || flags !== DISCORD_MESSAGE_FLAGS.suppressEmbeds || tts || mentionEveryone || editedAt !== null || nonemptyCollection || Object.hasOwn(r, "poll")) {
    if (result.thread) return invalid()
    throw new WebhookThreadMessageDriftError(result.messageId, result.threadId, result.webhookId, result.guildId)
  }
  assertDiscordMessageContent(r.content)
  return result
}
export type WebhookPublicationMessage = ReturnType<typeof projectWebhookPublicationMessage>

export function captureWebhookPublicationThread(value: WebhookPublicationThread): WebhookPublicationThread {
  const r = record(captureWebhookThreadValue(value))
  const mandatory = ["threadId", "guildId", "parentChannelId", "ownerId", "type", "name", "archived", "locked", "archiveDuration", "archiveTimestamp"]
  const optional = ["createTimestamp", "invitable", "appliedTagIds", "slowmode", "flags"]
  record(r, [...mandatory, ...optional.filter(key => Object.hasOwn(r, key))])
  return projectWebhookPublicationThread({ id: r.threadId, guild_id: r.guildId, parent_id: r.parentChannelId, owner_id: r.ownerId, type: r.type, name: r.name,
    thread_metadata: { archived: r.archived, locked: r.locked, auto_archive_duration: r.archiveDuration, archive_timestamp: r.archiveTimestamp,
      ...(Object.hasOwn(r, "createTimestamp") ? { create_timestamp: r.createTimestamp } : {}), ...(Object.hasOwn(r, "invitable") ? { invitable: r.invitable } : {}) },
    ...(Object.hasOwn(r, "appliedTagIds") ? { applied_tags: r.appliedTagIds } : {}), ...(Object.hasOwn(r, "slowmode") ? { rate_limit_per_user: r.slowmode } : {}),
    ...(Object.hasOwn(r, "flags") ? { flags: r.flags } : {}),
  })
}
export function captureWebhookPublicationMessage(value: WebhookPublicationMessage): WebhookPublicationMessage {
  const r = record(captureWebhookThreadValue(value))
  record(r, ["messageId", "threadId", "webhookId", "content", "notifyUserIds", "timestamp", "pinned", ...["guildId", "thread"].filter(key => Object.hasOwn(r, key))])
  if (typeof r.content !== "string") return invalid()
  assertDiscordMessageContent(r.content)
  return { messageId: webhookThreadId(r.messageId), threadId: webhookThreadId(r.threadId), webhookId: webhookThreadId(r.webhookId),
    content: r.content, notifyUserIds: ids(r.notifyUserIds, CONNECTOR_LIMITS.interactionNotificationUsers), timestamp: timestamp(r.timestamp), pinned: bool(r.pinned),
    ...(Object.hasOwn(r, "guildId") ? { guildId: webhookThreadId(r.guildId) } : {}),
    ...(Object.hasOwn(r, "thread") ? { thread: captureWebhookPublicationThread(r.thread as WebhookPublicationThread) } : {}) }
}

export const webhookThreadEvidenceFields = Object.freeze({ record, ids, text, notifications, integer, bool, timestamp, returnedUserId })
