import type { ZodRawShape, ZodType } from "zod"
import { isAbsolute } from "node:path"
import { z } from "./lazy-z.js"
import { CONNECTOR_LIMITS, DISCORD_SNOWFLAKE_MAX, IDEMPOTENCY_KEY_PATTERN } from "./constants.js"
import { captureComponentMediaValue, hasComponentMediaSelection, normalizeComponentMediaIntent, normalizeComponentMediaUrl, reviewComponentMediaIntent, COMPONENT_MEDIA_LIMITS, COMPONENT_MEDIA_DISPLAY_VERSION } from "./component-media-layout.js"
import { COMPONENT_MEDIA_EMOJI_NAME_MAX_CODEPOINTS, COMPONENT_MEDIA_EMOJI_NAME_PATTERN, COMPONENT_MEDIA_LABEL_PATTERN, isComponentMediaEmojiName } from "./component-media-validation.js"
import { COMPONENT_MEDIA_FORMAT, normalizeComponentMediaMessageRequest } from "./component-media-request.js"
import { COMPONENT_LINK_LIMITS, normalizeComponentLinkUrl } from "./component-link.js"
import { REQUEST_BUTTON_STYLES } from "./request-button.js"
import { REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"

const LIMIT = COMPONENT_MEDIA_LIMITS
const INVALID = "Discord component media input is invalid or unavailable"
const id = z.string().regex(/^[1-9][0-9]{0,19}$/u).refine(value => BigInt(value) <= DISCORD_SNOWFLAKE_MAX)
const ref = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/u)
function characters(maximum: number, minimum = 1) {
  return z.string().refine(value => {
    try { encodeURIComponent(value); return [...value].length >= minimum && [...value].length <= maximum } catch { return false }
  }, { message: INVALID }).meta({ minLength: minimum, maxLength: maximum })
}
const text = characters(LIMIT.textCharacters).refine(value => value.trim().length > 0 && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value), { message: INVALID })
const label = characters(COMPONENT_LINK_LIMITS.labelCharacters)
  .refine(value => COMPONENT_MEDIA_LABEL_PATTERN.test(value), { message: INVALID })
  .meta({ pattern: COMPONENT_MEDIA_LABEL_PATTERN.source })
const remote = z.strictObject({ kind: z.literal("remote"), url: characters(LIMIT.urlCharacters).refine(value => { try { normalizeComponentMediaUrl(value); return true } catch { return false } }, { message: INVALID }) })
const local = z.strictObject({ kind: z.literal("attachment"), ref })
const source = z.discriminatedUnion("kind", [remote, local])
const mediaItem = z.strictObject({ media: source, description: characters(LIMIT.descriptionCharacters).nullable().optional(), spoiler: z.boolean().optional() })
const textNode = z.strictObject({ kind: z.literal("text"), content: text })
const separator = z.strictObject({ kind: z.literal("separator"), divider: z.boolean().optional(), spacing: z.enum(["small", "large"]).optional() })
const emoji = z.strictObject({
  kind: z.literal("unicode"),
  name: z.string().refine(isComponentMediaEmojiName, { message: INVALID }).meta({
    minLength: 1, maxLength: COMPONENT_MEDIA_EMOJI_NAME_MAX_CODEPOINTS, pattern: COMPONENT_MEDIA_EMOJI_NAME_PATTERN.source,
    description: "One Unicode emoji grapheme. NFC normalization and grapheme count are validated at runtime.",
  }),
})
const linkFields = { url: characters(COMPONENT_LINK_LIMITS.urlCharacters).refine(value => { try { normalizeComponentLinkUrl(value); return true } catch { return false } }, { message: INVALID }), disabled: z.boolean().optional() }
function linkButton<Fields extends ZodRawShape>(fields: Fields) {
  return z.union([
    z.strictObject({ ...fields, label, emoji: emoji.optional() }),
    z.strictObject({ ...fields, emoji }),
  ])
}
const requestFields = { label, emoji: emoji.optional(), style: z.enum(REQUEST_BUTTON_STYLES).optional(), disabled: z.boolean().optional() }
const linkRow = z.strictObject({ kind: z.literal("link-row"), buttons: z.array(linkButton(linkFields)).min(1).max(LIMIT.buttonsPerRow) })
const requestRow = z.strictObject({ kind: z.literal("request-row"), buttons: z.array(z.strictObject(requestFields)).min(1).max(LIMIT.buttonsPerRow) })
const thumbnail = mediaItem.extend({ kind: z.literal("thumbnail") })
const section = z.strictObject({ kind: z.literal("section"), components: z.array(textNode).min(1).max(LIMIT.sectionTextDisplays), accessory: z.union([thumbnail, linkButton({ kind: z.literal("link-button"), ...linkFields }), z.strictObject({ kind: z.literal("request-button"), ...requestFields })]) })
const gallery = z.strictObject({ kind: z.literal("media-gallery"), items: z.array(mediaItem).min(1).max(LIMIT.galleryItems) })
const file = z.strictObject({ kind: z.literal("file"), media: local, spoiler: z.boolean().optional() })
const child = z.union([textNode, separator, linkRow, requestRow, section, gallery, file])
const container = z.strictObject({ kind: z.literal("container"), accentColor: z.number().int().min(0).max(0xFF_FF_FF).optional(), spoiler: z.boolean().optional(), components: z.array(child).min(1).max(LIMIT.components) })
export const componentMediaLayoutInputSchema = z.array(z.union([container, child])).min(1).max(LIMIT.components)
const resolvedLocal = z.strictObject({ kind: z.literal("attachment"), filename: z.string().min(1).max(LIMIT.filenameCharacters) })
const resolvedSource = z.union([remote, resolvedLocal])
const resolvedItem = z.strictObject({ media: resolvedSource, description: characters(LIMIT.descriptionCharacters, 0).nullable(), spoiler: z.boolean() })
const resolvedLinkFields = { ...linkFields, disabled: z.boolean() }
const resolvedRequest = z.strictObject({ ...requestFields, disabled: z.boolean(), style: z.enum(REQUEST_BUTTON_STYLES) })
const resolvedChild = z.union([
  textNode, separator.extend({ divider: z.boolean(), spacing: z.enum(["small", "large"]) }),
  z.strictObject({ kind: z.literal("link-row"), buttons: z.array(linkButton(resolvedLinkFields)).min(1).max(LIMIT.buttonsPerRow) }),
  z.strictObject({ kind: z.literal("request-row"), buttons: z.array(resolvedRequest).min(1).max(LIMIT.buttonsPerRow) }),
  z.strictObject({ kind: z.literal("section"), components: z.array(textNode).min(1).max(LIMIT.sectionTextDisplays), accessory: z.union([resolvedItem.extend({ kind: z.literal("thumbnail") }), linkButton({ kind: z.literal("link-button"), ...resolvedLinkFields }), resolvedRequest.extend({ kind: z.literal("request-button") })]) }),
  z.strictObject({ kind: z.literal("media-gallery"), items: z.array(resolvedItem).min(1).max(LIMIT.galleryItems) }),
  z.strictObject({ kind: z.literal("file"), media: resolvedLocal, spoiler: z.boolean() }),
])
export const componentMediaResolvedLayoutMcpSchema = z.array(z.union([resolvedChild, z.strictObject({ kind: z.literal("container"), accentColor: z.number().int().min(0).max(0xFF_FF_FF).nullable(), components: z.array(resolvedChild).min(1).max(LIMIT.components), spoiler: z.boolean() })])).min(1).max(LIMIT.components)
export const componentMediaDisplayMcpSchema = z.strictObject({ version: z.literal(COMPONENT_MEDIA_DISPLAY_VERSION), components: componentMediaResolvedLayoutMcpSchema })
const filename = z.string().min(1).max(LIMIT.filenameCharacters).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u).refine(value => !value.endsWith("."), { message: INVALID })
const upload = z.strictObject({ kind: z.literal("upload"), ref, filePath: z.string().min(1).max(LIMIT.pathCharacters).refine(value => isAbsolute(value) && value.trim() === value && !/[\p{Cc}]/u.test(value), { message: INVALID }), filename, description: characters(LIMIT.descriptionCharacters).refine(value => value.trim().length > 0 && !/[\p{Cc}]/u.test(value), { message: INVALID }).optional() })
const retain = z.strictObject({ kind: z.literal("retain"), ref, attachmentId: id })
const attachments = z.array(z.discriminatedUnion("kind", [upload, retain])).max(LIMIT.attachments)
const notifications = z.array(id).max(CONNECTOR_LIMITS.interactionNotificationUsers).refine(values => new Set(values).size === values.length, { message: INVALID }).default([])
const common = { layoutFormat: z.literal(COMPONENT_MEDIA_FORMAT).describe("Select the media-capable Components V2 layout, including symbolic file references."), channelId: id.describe("Exact Discord channel ID as a decimal string. The channel must be in scope for this operation."), components: componentMediaLayoutInputSchema.describe("Ordered typed component layout. Use only nodes supported by the selected tool and layout format."), notifyUserIds: notifications.describe("Exact IDs allowed to notify through explicit user mentions. Omit or use an empty list where allowed to suppress those mentions."), operationKey: z.string().min(CONNECTOR_LIMITS.idempotencyKeyMinimumCharacters).max(CONNECTOR_LIMITS.idempotencyKeyCharacters).regex(IDEMPOTENCY_KEY_PATTERN).describe("Unique key for this operation. Retain it unchanged across planning, execution, and any supported verification.") }
const create = z.strictObject({ ...common, action: z.literal("create"), attachments: z.array(upload).max(LIMIT.attachments).optional().describe("Declare new owned local uploads referenced by the create layout."), notifyReplyAuthor: z.boolean().default(false).describe("Request a notification for the author of the exact reply target. Omit for an ordinary message."), replyToMessageId: id.optional().describe("Exact ID of the message to reply to in the selected channel.") })
const edit = z.strictObject({
  ...common,
  action: z.literal("edit"),
  attachments: attachments.describe("Complete desired file set, with IDs for retained files and owned local paths for new uploads."),
  messageId: id.describe("Exact Discord message ID as a decimal string in the selected channel or thread."),
  acknowledgeRemovedAttachmentIds: z.array(id).max(LIMIT.attachments)
    .refine(values => new Set(values).size === values.length, { message: INVALID })
    .describe("Exact IDs of existing attachments whose removal you reviewed. Use an empty list when retaining them all."),
})
function validateRequest(value: unknown, context: z.RefinementCtx): void {
  try { normalizeComponentMediaMessageRequest(value) } catch { context.addIssue({ code: "custom", message: INVALID }) }
}
export const componentMediaPlanInputSchema = z.discriminatedUnion("action", [create, edit]).superRefine(validateRequest)
const planDigest = z.string().regex(REVIEWED_PLAN_DIGEST_PATTERN).optional()
  .describe("Digest from plan_component_message. Pass it with the unchanged request to apply an earlier review.")
export const componentMediaExecuteInputSchema = z.discriminatedUnion("action", [create.extend({ planDigest }), edit.extend({ planDigest })]).superRefine((value, context) => {
  const { planDigest: _digest, ...request } = value
  validateRequest(request, context)
})
export const componentMediaPreviewInputSchema = z.strictObject({ layoutFormat: z.literal(COMPONENT_MEDIA_FORMAT).describe("Select the media-capable Components V2 layout, including symbolic file references."), components: componentMediaLayoutInputSchema.describe("Ordered typed component layout. Use only nodes supported by the selected tool and layout format."), attachments: attachments.optional().describe("Local file declarations referenced by the layout. Edits can identify existing attachments to retain."), notifyUserIds: notifications.describe("Exact IDs allowed to notify through explicit user mentions. Omit or use an empty list where allowed to suppress those mentions.") }).superRefine((value, context) => {
  try { reviewComponentMediaIntent(normalizeComponentMediaIntent({ components: value.components, ...(value.attachments === undefined ? {} : { attachments: value.attachments }) }), value.notifyUserIds) } catch { context.addIssue({ code: "custom", message: INVALID }) }
})

export function privateComponentMediaMcpInput<Schema extends ZodType>(schema: Schema): Pick<Schema, "~standard"> {
  return {
    "~standard": {
      ...schema["~standard"],
      validate(input: unknown) {
        try {
          if (hasComponentMediaSelection(input)) {
            const result = schema.safeParse(captureComponentMediaValue(input))
            if (result.success) return { value: result.data }
            return { issues: [{ message: INVALID }] }
          }
        } catch { return { issues: [{ message: INVALID }] } }
        return schema["~standard"].validate(input)
      },
    },
  }
}
