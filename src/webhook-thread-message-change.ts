import { createHmac } from "node:crypto"
import { validExistingWebhookThreadWireMessage } from "./webhook-thread-message-wire.js"
import { CONNECTOR_LIMITS, DISCORD_LIMITS, DISCORD_MESSAGE_FLAGS } from "./constants.js"
import type { DiscordAllowedMentions } from "./discord-client.js"
import { assertDiscordMessageContent, discordAllowedMentions } from "./message-safety.js"
import { stableString } from "./normalize.js"
import { requireReviewedPlanDigest } from "./reviewed-plan.js"
import { operationKeyHash } from "./write-input.js"
import { captureWebhookPublicationThread, captureWebhookThreadValue, projectWebhookPublicationThread, normalizeWebhookThreadMessageLookupRequest, webhookThreadEvidenceFields, webhookThreadId, type WebhookPublicationThread, type WebhookThreadMessageLookupRequest } from "./webhook-thread-publication.js"

interface Common extends WebhookThreadMessageLookupRequest {
  operationKey: string
  reviewReason: string
  acknowledgeWebhookMessageChange: true
  acknowledgeLimitedVisibleEvidence: true
}
export type WebhookThreadMessageChangeRequest = Common & (
  | { action: "edit"; content: string; notifyUserIds: readonly string[]; suppressEmbeds: true }
  | { action: "delete"; acknowledgeIrreversibleDeletion: true }
)
export type NormalizedWebhookThreadMessageChangeRequest = WebhookThreadMessageChangeRequest & { operationKeyHash: string }
export interface WebhookThreadMessageEditInput { content: string; allowedMentions: DiscordAllowedMentions; suppressEmbeds: true }
const { record, ids, text, notifications, integer, bool, timestamp, returnedUserId } = webhookThreadEvidenceFields
const MAX_NUMBER = 0x7fffffff
const REASON_LIMIT = 512
export function invalidWebhookThreadChange(): never { throw new RangeError("Webhook thread message change evidence is invalid or unavailable") }
export function normalizeWebhookThreadMessageChangeRequest(value: WebhookThreadMessageChangeRequest): NormalizedWebhookThreadMessageChangeRequest {
  const r = record(captureWebhookThreadValue(value))
  const action = r.action
  const route = normalizeWebhookThreadMessageLookupRequest({ guildId: r.guildId, parentChannelId: r.parentChannelId, webhookId: r.webhookId, threadId: r.threadId, messageId: r.messageId } as WebhookThreadMessageLookupRequest)
  record(r, [...Object.keys(route), "operationKey", "action", "reviewReason", "acknowledgeWebhookMessageChange", "acknowledgeLimitedVisibleEvidence", ...(action === "edit" ? ["content", "notifyUserIds", "suppressEmbeds"] : ["acknowledgeIrreversibleDeletion"])])
  if (r.acknowledgeWebhookMessageChange !== true || r.acknowledgeLimitedVisibleEvidence !== true || typeof r.operationKey !== "string") return invalidWebhookThreadChange()
  const common = { ...route, operationKey: r.operationKey, operationKeyHash: operationKeyHash(r.operationKey), reviewReason: text(r.reviewReason, REASON_LIMIT), acknowledgeWebhookMessageChange: true as const, acknowledgeLimitedVisibleEvidence: true as const }
  if (action === "delete" && r.acknowledgeIrreversibleDeletion === true) return { ...common, action, acknowledgeIrreversibleDeletion: true }
  if (action !== "edit" || r.suppressEmbeds !== true || typeof r.content !== "string") return invalidWebhookThreadChange()
  assertDiscordMessageContent(r.content)
  return { ...common, action, content: r.content, notifyUserIds: notifications(r.content, r.notifyUserIds), suppressEmbeds: true }
}
export function webhookThreadEditBody(input: WebhookThreadMessageEditInput) {
  const r = record(captureWebhookThreadValue(input), ["content", "allowedMentions", "suppressEmbeds"])
  if (typeof r.content !== "string" || r.suppressEmbeds !== true) return invalidWebhookThreadChange()
  assertDiscordMessageContent(r.content)
  const mentions = record(r.allowedMentions)
  const allowed = discordAllowedMentions(notifications(r.content, Object.hasOwn(mentions, "users") ? mentions.users : []), false)
  if (stableString(mentions) !== stableString(allowed)) return invalidWebhookThreadChange()
  return { content: r.content, allowed_mentions: allowed, flags: DISCORD_MESSAGE_FLAGS.suppressEmbeds }
}
function visibleHash(token: string, domain: string, value: unknown): string {
  if (typeof token !== "string" || !token.length) return invalidWebhookThreadChange()
  return "hmac-sha256:" + createHmac("sha256", token).update("guildcontrol-existing-webhook-thread-message-" + domain + ".v1\0").update(stableString(value)).digest("hex")
}
export function webhookThreadEmbeddedDigest(token: string, thread: WebhookPublicationThread): string {
  return visibleHash(token, "embedded-thread", captureWebhookPublicationThread(thread))
}
function objects(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return invalidWebhookThreadChange()
  return value.map(item => record(item))
}
function observedContent(value: unknown): string {
  if (typeof value !== "string" || value.length > DISCORD_LIMITS.messageContentCharacters) return invalidWebhookThreadChange()
  if (value !== "") assertDiscordMessageContent(value)
  return value
}
const EDIT_FLAGS = [0, DISCORD_MESSAGE_FLAGS.suppressEmbeds, DISCORD_MESSAGE_FLAGS.suppressNotifications, DISCORD_MESSAGE_FLAGS.suppressEmbeds | DISCORD_MESSAGE_FLAGS.suppressNotifications]
const CORE = ["id", "channel_id", "guild_id", "webhook_id", "author", "type", "flags", "tts", "pinned", "timestamp", "edited_timestamp", "content", "mentions", "mention_roles", "mention_everyone", "components", "embeds", "attachments", "position", "sticker_items", "stickers", "message_snapshots"]
export function projectWebhookThreadExistingMessage(value: unknown, token: string) {
  const r = record(captureWebhookThreadValue(value))
  if (!validExistingWebhookThreadWireMessage(r)) return invalidWebhookThreadChange()
  const webhookId = webhookThreadId(r.webhook_id)
  if (returnedUserId(r.author) !== webhookId || !Array.isArray(r.mentions)) return invalidWebhookThreadChange()
  const type = integer(r.type, MAX_NUMBER), flags = integer(r.flags, MAX_NUMBER)
  const tts = bool(r.tts), everyone = bool(r.mention_everyone)
  if (Object.hasOwn(r, "position")) integer(r.position, MAX_NUMBER)
  const roles = ids(r.mention_roles, DISCORD_LIMITS.guildRoles)
  const attachments = objects(r.attachments), embeds = objects(r.embeds), components = objects(r.components)
  const stickerIds = new Set<string>()
  for (const key of ["stickers", "sticker_items"]) {
    if (Object.hasOwn(r, key)) for (const item of objects(r[key])) stickerIds.add(webhookThreadId(item.id))
  }
  const stickerCount = stickerIds.size
  const snapshots = Object.hasOwn(r, "message_snapshots") ? objects(r.message_snapshots) : []
  const hasPoll = Object.hasOwn(r, "poll")
  const view = { content: observedContent(r.content), notifyUserIds: ids(r.mentions.map(returnedUserId), CONNECTOR_LIMITS.interactionNotificationUsers),
    timestamp: timestamp(r.timestamp), editedTimestamp: r.edited_timestamp === null ? null : timestamp(r.edited_timestamp), pinned: bool(r.pinned),
    suppressEmbeds: (flags & DISCORD_MESSAGE_FLAGS.suppressEmbeds) !== 0, attachmentCount: attachments.length, embedCount: embeds.length, componentCount: components.length, stickerCount, snapshotCount: snapshots.length, hasPoll }
  const rich = view.attachmentCount || view.embedCount || view.componentCount || view.stickerCount || view.snapshotCount || view.hasPoll
  if (!view.content && !view.suppressEmbeds && !rich) return invalidWebhookThreadChange()
  const editable = type === 0 && !tts && !everyone && !roles.length && EDIT_FLAGS.includes(flags) && !rich && Object.keys(r).every(k => CORE.includes(k))
  const { content: _content, edited_timestamp: _edited, flags: _flags, mentions: _mentions, ...unselected } = r
  return { messageId: webhookThreadId(r.id), threadId: webhookThreadId(r.channel_id), webhookId, ...(Object.hasOwn(r, "guild_id") ? { guildId: webhookThreadId(r.guild_id) } : {}),
    ...(Object.hasOwn(r, "thread") ? { embeddedThreadDigest: webhookThreadEmbeddedDigest(token, projectWebhookPublicationThread(r.thread)) } : {}),
    view, editable, visibleDigest: visibleHash(token, "visible", r), unselectedDigest: visibleHash(token, "unselected", { unselected, flags: flags & ~DISCORD_MESSAGE_FLAGS.suppressEmbeds }) }
}
export type WebhookThreadExistingMessage = ReturnType<typeof projectWebhookThreadExistingMessage>
export type WebhookThreadExistingMessageView = WebhookThreadExistingMessage["view"]
export function captureWebhookThreadExistingMessage(value: WebhookThreadExistingMessage): WebhookThreadExistingMessage {
  const r = record(captureWebhookThreadValue(value))
  record(r, ["messageId", "threadId", "webhookId", "view", "editable", "visibleDigest", "unselectedDigest", ...["guildId", "embeddedThreadDigest"].filter(k => Object.hasOwn(r, k))])
  const v = record(r.view, ["content", "notifyUserIds", "timestamp", "editedTimestamp", "pinned", "suppressEmbeds", "attachmentCount", "embedCount", "componentCount", "stickerCount", "snapshotCount", "hasPoll"])
  observedContent(v.content)
  ids(v.notifyUserIds, CONNECTOR_LIMITS.interactionNotificationUsers)
  timestamp(v.timestamp)
  if (v.editedTimestamp !== null) timestamp(v.editedTimestamp)
  for (const key of ["pinned", "suppressEmbeds", "hasPoll"]) bool(v[key])
  for (const key of ["attachmentCount", "embedCount", "componentCount", "stickerCount", "snapshotCount"]) integer(v[key], MAX_NUMBER)
  for (const key of ["messageId", "threadId", "webhookId", ...(Object.hasOwn(r, "guildId") ? ["guildId"] : [])]) webhookThreadId(r[key])
  const rich = v.attachmentCount || v.embedCount || v.componentCount || v.stickerCount || v.snapshotCount || v.hasPoll
  if (bool(r.editable) && rich || !v.content && !v.suppressEmbeds && !rich) return invalidWebhookThreadChange()
  requireReviewedPlanDigest(r.visibleDigest)
  requireReviewedPlanDigest(r.unselectedDigest)
  if (Object.hasOwn(r, "embeddedThreadDigest")) requireReviewedPlanDigest(r.embeddedThreadDigest)
  return r as unknown as WebhookThreadExistingMessage
}
