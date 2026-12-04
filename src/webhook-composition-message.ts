import { observeEmbedUploadLayout } from "./channel-file-inline-image.js"
import { parseDiscordComponentLayout } from "./component-layout.js"
import { DISCORD_LIMITS } from "./constants.js"
import { normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import { snapshotAttachmentEditMetadata } from "./message-attachment-edit-evidence.js"
import { normalizeDiscordPollMessage, pollCreationMatches } from "./poll-service.js"
import type { DiscordMessage } from "./types.js"
import type { NormalizedWebhookComposition } from "./webhook-composition.js"
import { captureWebhookThreadValue, invalidWebhookThreadEvidence as invalid, webhookThreadId } from "./webhook-thread-publication.js"

export const WEBHOOK_COMPONENTS_V2_FLAG = 1 << 15

function exactArray(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) invalid()
  return value
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

export function observeWebhookCompositionMessage(
  input: unknown,
  route: NormalizedWebhookComposition,
  messageId?: string,
) {
  const raw = object(captureWebhookThreadValue(input))
  const id = webhookThreadId(raw.id), channelId = route.threadId ?? route.channelId
  const author = object(raw.author)
  if (raw.webhook_id !== route.webhookId || author.id !== route.webhookId
    || raw.channel_id !== channelId || messageId !== undefined && id !== messageId
    || Object.hasOwn(raw, "guild_id") && raw.guild_id !== route.guildId
    || raw.type !== 0 || typeof raw.pinned !== "boolean" || raw.tts !== false
    || typeof raw.content !== "string" || raw.content.length > DISCORD_LIMITS.messageContentCharacters
    || typeof author.username !== "string" || !author.username
    || author.bot !== undefined && author.bot !== true || author.system !== undefined && author.system !== false
    || raw.mention_everyone !== false || exactArray(raw.mentions, 0).length || exactArray(raw.mention_roles, 0).length) invalid()
  for (const field of ["interaction", "interaction_metadata", "message_reference", "referenced_message",
    "thread", "application", "activity", "call"]) {
    if (Object.hasOwn(raw, field)) invalid()
  }

  for (const field of ["message_snapshots", "sticker_items", "stickers"]) {
    if (Object.hasOwn(raw, field)) exactArray(raw[field], 0)
  }
  const applicationId = raw.application_id === undefined || raw.application_id === null ? null : webhookThreadId(raw.application_id)
  const rawAttachments = exactArray(raw.attachments, DISCORD_LIMITS.channelMessageFiles)
  const attachmentMetadata = rawAttachments.map(snapshotAttachmentEditMetadata)
    .map(row => ({ ...row, id: row.id as string, filename: row.filename as string, size: row.size as number }))
    .sort((left, right) => left.id.localeCompare(right.id))
  if (new Set(attachmentMetadata.map(row => row.id)).size !== attachmentMetadata.length) invalid()
  const presentation = observeEmbedUploadLayout(exactArray(raw.embeds, 10), channelId,
    rawAttachments.map(value => {
      const row = object(value)
      return { id: row.id as string, filename: row.filename as string, url: row.url }
    }))
  const v2 = raw.flags === WEBHOOK_COMPONENTS_V2_FLAG
  if ((!v2 && raw.flags !== 0) || (v2 && (raw.content !== "" || presentation.layout || attachmentMetadata.length))) invalid()
  const components = v2 ? parseDiscordComponentLayout(raw.components) : null
  if (components ? components.some(row => row.kind !== "text" && row.kind !== "separator")
    : exactArray(raw.components, 0).length) invalid()
  const timestamp = normalizeExactIsoTimestamp(raw.timestamp)
  const editedTimestamp = raw.edited_timestamp === null ? null : normalizeExactIsoTimestamp(raw.edited_timestamp)
  let poll = null
  if (route.poll && !v2) {
    const observed = normalizeDiscordPollMessage(raw as unknown as DiscordMessage, channelId, route.guildId, id, new Date(timestamp))
    if (!pollCreationMatches(observed, route.poll).matched) invalid()
    poll = { question: observed.poll.question, answers: observed.poll.answers.map(({ answerId, text, emoji }) => ({ answerId, text, emoji })), expiry: observed.poll.expiry, allowMultiselect: observed.poll.allowMultiselect }
  } else if (Object.hasOwn(raw, "poll")) invalid()
  return { id, channelId, applicationId, username: author.username, content: raw.content, pinned: raw.pinned, timestamp,
    editedTimestamp, attachmentMetadata, presentation, components, poll }
}

export type ObservedWebhookComposition = ReturnType<typeof observeWebhookCompositionMessage>
