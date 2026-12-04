import type { EmbedInlineUpload } from "./channel-file-inline-image.js"
import { normalizeComponentLayout, type ComponentSeparatorInput, type ComponentTextInput } from "./component-layout.js"
import { DISCORD_LIMITS } from "./constants.js"
import type { GuildRichEmbedInput } from "./guild-rich-embed.js"
import {
  captureMessageAttachmentEditValue,
  normalizeMessageAttachmentEditRequest,
  type MessageAttachmentEditEntry,
} from "./message-attachment-edit-evidence.js"
import type { MessageAttachmentEditPresentationInput } from "./message-attachment-edit-presentation.js"
import { normalizePollCreationRequest, type PollCreationRequest } from "./poll-service.js"
import { invalidWebhookThreadEvidence as invalid, webhookThreadId } from "./webhook-thread-publication.js"

export const WEBHOOK_COMPOSITION_USERNAME_CHARACTERS = 80

export interface WebhookCompositionRoute {
  guildId: string
  channelId: string
  webhookId: string
  threadId?: string
  operationKey: string
}
export type WebhookPassiveComponents = readonly (ComponentTextInput | ComponentSeparatorInput)[]
export type WebhookCompositionPoll = Omit<PollCreationRequest, "channelId" | "operationKey">
type FileInput = Omit<Extract<MessageAttachmentEditEntry, { kind: "upload" }>, "kind">
export type WebhookCompositionRequest = WebhookCompositionRoute & (
  | { action: "send"; content?: string; embeds?: readonly GuildRichEmbedInput[]; files?: readonly FileInput[];
      inlineUploads?: readonly EmbedInlineUpload[]; components?: WebhookPassiveComponents; poll?: WebhookCompositionPoll; username?: string }
  | { action: "edit"; messageId: string; content?: string; attachments?: readonly MessageAttachmentEditEntry[];
      presentation?: MessageAttachmentEditPresentationInput; components?: WebhookPassiveComponents }
)

function exactFields(value: object, fields: readonly string[]): void {
  if (Object.keys(value).some(key => !fields.includes(key))) invalid()
}

export function normalizeWebhookCompositionRequest(raw: unknown) {
  const input = captureMessageAttachmentEditValue(raw) as WebhookCompositionRequest
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid()
  const common = ["guildId", "channelId", "webhookId", "threadId", "operationKey", "action", "content", "components"]
  for (const key of ["guildId", "channelId", "webhookId", "operationKey", "action"]) if (!Object.hasOwn(input, key)) invalid()
  const guildId = webhookThreadId(input.guildId), channelId = webhookThreadId(input.channelId), webhookId = webhookThreadId(input.webhookId)
  const threadId = Object.hasOwn(input, "threadId") ? webhookThreadId(input.threadId) : null
  if (threadId === channelId) invalid()
  if (input.action !== "send" && input.action !== "edit") invalid()
  exactFields(input, input.action === "send"
    ? [...common, "embeds", "files", "inlineUploads", "poll", "username"]
    : [...common, "messageId", "attachments", "presentation"])
  const messageId = input.action === "edit" ? webhookThreadId(input.messageId) : null
  let attachmentInputs: readonly MessageAttachmentEditEntry[] = []
  let presentation: MessageAttachmentEditPresentationInput | undefined
  let username: string | undefined
  if (input.action === "send") {
    if (input.files !== undefined) {
      if (!Array.isArray(input.files) || input.files.length === 0 || input.files.length > DISCORD_LIMITS.channelMessageFiles) invalid()
      attachmentInputs = input.files.map(file => {
        if (!file || typeof file !== "object" || Array.isArray(file)) invalid()
        exactFields(file, ["filePath", "filename", "description"])
        return { ...file, kind: "upload" as const }
      })
    }
    if (input.embeds !== undefined) {
      presentation = { kind: "replace", embeds: input.embeds, ...(input.inlineUploads === undefined ? {} : { inlineUploads: input.inlineUploads }) }
    } else if (input.inlineUploads !== undefined) invalid()
    if (input.username !== undefined) {
      username = input.username
      if (typeof username !== "string" || username.trim() !== username || !username
        || username.length > WEBHOOK_COMPOSITION_USERNAME_CHARACTERS || /[\p{Cc}\p{Cf}]/u.test(username)) invalid()
    }
  } else {
    if (Object.hasOwn(input, "attachments") && !Array.isArray(input.attachments)) invalid()
    attachmentInputs = input.attachments ?? []
    presentation = input.presentation
    if (input.content === undefined && input.attachments === undefined && presentation === undefined && input.components === undefined) invalid()
  }
  const edit = normalizeMessageAttachmentEditRequest({
    channelId: threadId ?? channelId,
    messageId: messageId ?? webhookId,
    operationKey: input.operationKey,
    attachments: attachmentInputs,
    ...(presentation === undefined ? {} : { presentation }),
    ...(input.content === undefined ? {} : { content: input.content }),
  })
  const components = input.components === undefined ? null : normalizeComponentLayout(input.components)
  if (components && (components.some(row => row.kind !== "text" && row.kind !== "separator") || input.content !== undefined
    || presentation !== undefined || attachmentInputs.length > 0
    || (input.action === "edit" ? input.attachments !== undefined : input.poll !== undefined))) invalid()
  let poll: ReturnType<typeof normalizePollCreationRequest> | null = null
  if (input.action === "send" && input.poll !== undefined) {
    if (!input.poll || typeof input.poll !== "object" || Array.isArray(input.poll)) invalid()
    exactFields(input.poll, ["question", "answers", "durationHours", "allowMultiselect"])
    poll = normalizePollCreationRequest({ ...input.poll, channelId: edit.channelId, operationKey: input.operationKey })
    if (poll.answers.some(answer => answer.customEmojiId !== null)) invalid()
  }
  if (input.action === "send" && !components && !poll && !presentation && !edit.attachments.length
    && !(edit.content.kind === "replace" && edit.content.value.length)) invalid()

  return {
    authored: input, guildId, channelId, webhookId, threadId, messageId, action: input.action,
    operationKeyHash: edit.operationKeyHash, content: edit.content, attachments: edit.attachments,
    attachmentsSelected: input.action === "send" || input.attachments !== undefined,
    presentation: edit.presentation, components, poll, username,
  }
}
export type NormalizedWebhookComposition = ReturnType<typeof normalizeWebhookCompositionRequest>
