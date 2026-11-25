import { captureComponentMediaValue, canonicalComponentMediaId, normalizeComponentMediaIntent, reviewComponentMediaIntent, COMPONENT_MEDIA_LIMITS, type ComponentMediaAttachmentDeclaration, type ComponentMediaLayoutInput, type ComponentMediaReview, type NormalizedComponentMediaIntent } from "./component-media-layout.js"
import { operationKeyHash } from "./write-input.js"

export const COMPONENT_MEDIA_FORMAT = "media"
interface ComponentMediaRequestFields {
  readonly layoutFormat: typeof COMPONENT_MEDIA_FORMAT
  readonly channelId: string
  readonly components: readonly ComponentMediaLayoutInput[]
  readonly notifyUserIds?: readonly string[]
  readonly operationKey: string
}
export type ComponentMediaMessageRequest = ComponentMediaRequestFields & (
  | { readonly action: "create"; readonly attachments?: readonly Extract<ComponentMediaAttachmentDeclaration, { kind: "upload" }>[]; readonly notifyReplyAuthor?: boolean; readonly replyToMessageId?: string }
  | { readonly action: "edit"; readonly attachments: readonly ComponentMediaAttachmentDeclaration[]; readonly messageId: string; readonly acknowledgeRemovedAttachmentIds: readonly string[] }
)
export interface NormalizedComponentMediaMessageRequest {
  readonly layoutFormat: typeof COMPONENT_MEDIA_FORMAT
  readonly action: "create" | "edit"
  readonly channelId: string
  readonly messageId: string | null
  readonly notifyUserIds: readonly string[]
  readonly notifyReplyAuthor: boolean
  readonly operationKey: string
  readonly operationKeyHash: string
  readonly replyToMessageId: string | null
  readonly acknowledgeRemovedAttachmentIds: readonly string[] | null
  readonly intent: NormalizedComponentMediaIntent
  readonly review: ComponentMediaReview
}
const COMMON_KEYS = Object.freeze(["layoutFormat", "action", "channelId", "components", "notifyUserIds", "operationKey", "attachments"])
const CREATE_KEYS = Object.freeze([...COMMON_KEYS, "notifyReplyAuthor", "replyToMessageId"])
const EDIT_KEYS = Object.freeze([...COMMON_KEYS, "messageId", "acknowledgeRemovedAttachmentIds"])

export function normalizeComponentMediaMessageRequest(value: unknown): NormalizedComponentMediaMessageRequest {
  try {
    const input = captureComponentMediaValue(value)
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new RangeError()
    const row = input as Record<string, unknown>
    if (row.layoutFormat !== COMPONENT_MEDIA_FORMAT || row.action !== "create" && row.action !== "edit") throw new RangeError()
    const allowed = row.action === "create" ? CREATE_KEYS : EDIT_KEYS
    if (Object.keys(row).some(key => !allowed.includes(key)) || ["layoutFormat", "action", "channelId", "components", "operationKey"].some(key => !Object.hasOwn(row, key))) throw new RangeError()
    if (Object.hasOwn(row, "attachments") && row.attachments === undefined || Object.hasOwn(row, "notifyUserIds") && row.notifyUserIds === undefined) throw new RangeError()
    const channelId = canonicalComponentMediaId(row.channelId)
    const intent = normalizeComponentMediaIntent({ components: row.components, ...(Object.hasOwn(row, "attachments") ? { attachments: row.attachments } : {}) })
    const review = reviewComponentMediaIntent(intent, row.notifyUserIds as readonly string[] | undefined)
    let messageId: string | null = null, replyToMessageId: string | null = null, notifyReplyAuthor = false, acknowledgeRemovedAttachmentIds: string[] | null = null
    if (row.action === "create") {
      if (intent.attachments.some(file => file.kind !== "upload")) throw new RangeError()
      if (Object.hasOwn(row, "replyToMessageId")) replyToMessageId = canonicalComponentMediaId(row.replyToMessageId)
      if (Object.hasOwn(row, "notifyReplyAuthor")) {
        if (typeof row.notifyReplyAuthor !== "boolean") throw new RangeError()
        notifyReplyAuthor = row.notifyReplyAuthor
      }
      if (notifyReplyAuthor && replyToMessageId === null) throw new RangeError()
    } else {
      if (!Object.hasOwn(row, "attachments") || !Array.isArray(row.acknowledgeRemovedAttachmentIds) || row.acknowledgeRemovedAttachmentIds.length > COMPONENT_MEDIA_LIMITS.attachments) throw new RangeError()
      messageId = canonicalComponentMediaId(row.messageId)
      acknowledgeRemovedAttachmentIds = row.acknowledgeRemovedAttachmentIds.map(canonicalComponentMediaId).sort()
      if (new Set(acknowledgeRemovedAttachmentIds).size !== acknowledgeRemovedAttachmentIds.length) throw new RangeError()
    }
    return captureComponentMediaValue({ layoutFormat: COMPONENT_MEDIA_FORMAT, action: row.action, channelId, messageId, notifyUserIds: review.notificationUserIds, notifyReplyAuthor, operationKey: row.operationKey as string, operationKeyHash: operationKeyHash(row.operationKey as string), replyToMessageId, acknowledgeRemovedAttachmentIds, intent, review })
  } catch { throw new RangeError("Discord component media request is invalid or unavailable") }
}
