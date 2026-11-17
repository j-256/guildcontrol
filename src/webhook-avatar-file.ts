import { isAbsolute, resolve } from "node:path"
import { types as utilTypes } from "node:util"

import { inspectDiscordImageDataBytes, type DiscordImageDataDetails } from "./guild-expression-file.js"
import { readOwnedLocalFileSnapshot, type OwnedLocalFileReview, type OwnedLocalFileSnapshot } from "./local-file.js"
import { captureWebhookAvatarData, copyWebhookAvatarBytes, WEBHOOK_AVATAR_LIMITS } from "./webhook-avatar.js"

const REVIEW_KEY_BYTES = 32
const MAXIMUM_ROOTS = 128
const MAXIMUM_PATH_CHARACTERS = 4_096
const FILE_DOMAIN = "guildcontrol-webhook-avatar-file.v1"
export interface WebhookAvatarImageDataDetails extends DiscordImageDataDetails {
  animated: false
  verification: "metadata-only"
}
export interface WebhookAvatarImageFileReview extends OwnedLocalFileReview, WebhookAvatarImageDataDetails {}
export interface WebhookAvatarImageFileSnapshot extends Omit<OwnedLocalFileSnapshot, "review"> { review: WebhookAvatarImageFileReview }
export interface ReadWebhookAvatarImageFileOptions { filePath: string; planKey: Uint8Array; roots: readonly string[] }
export interface WebhookAvatarPublicFileMetadata extends WebhookAvatarImageDataDetails { sizeBytes: number }
export type WebhookAvatarImageFileReason = "file-evidence" | "image-evidence" | "unsupported-format"
export class WebhookAvatarImageFileError extends Error {
  override name = "WebhookAvatarImageFileError"
  readonly reasonCode: WebhookAvatarImageFileReason
  constructor(reasonCode: WebhookAvatarImageFileReason) {
    if (!["file-evidence", "image-evidence", "unsupported-format"].includes(reasonCode)) throw new RangeError("Webhook avatar image error reason is invalid")
    super("Webhook avatar image file could not be verified under the local static image policy")
    this.reasonCode = reasonCode
  }
}

function ownRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) throw new WebhookAvatarImageFileError("file-evidence")
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) throw new WebhookAvatarImageFileError("file-evidence")
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (typeof key !== "string" || !keys.includes(key) || !("value" in descriptor) || !descriptor.enumerable) throw new WebhookAvatarImageFileError("file-evidence")
    result[key] = descriptor.value
  }
  return result
}
function exactPath(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > MAXIMUM_PATH_CHARACTERS || value.trim() !== value || /[\u0000-\u001F\u007F]/u.test(value) || !isAbsolute(value) || resolve(value) !== value) throw new WebhookAvatarImageFileError("file-evidence")
  try { encodeURIComponent(value) } catch { throw new WebhookAvatarImageFileError("file-evidence") }
  return value
}

export function inspectWebhookAvatarImageDataBytes(value: Uint8Array): WebhookAvatarImageDataDetails {
  let details: DiscordImageDataDetails
  try { details = inspectDiscordImageDataBytes(copyWebhookAvatarBytes(value)) } catch { throw new WebhookAvatarImageFileError("image-evidence") }
  if (details.animated) throw new WebhookAvatarImageFileError("unsupported-format")
  return { ...details, animated: false, verification: "metadata-only" }
}

export async function readWebhookAvatarImageFileSnapshot(options: ReadWebhookAvatarImageFileOptions): Promise<WebhookAvatarImageFileSnapshot> {
  let snapshot: OwnedLocalFileSnapshot
  try {
    const data = ownRecord(options, ["filePath", "planKey", "roots"])
    if (Object.keys(data).length !== 3) throw new WebhookAvatarImageFileError("file-evidence")
    const filePath = exactPath(data.filePath)
    const planKey = copyWebhookAvatarBytes(data.planKey)
    if (planKey.byteLength !== REVIEW_KEY_BYTES) throw new WebhookAvatarImageFileError("file-evidence")
    const roots = captureWebhookAvatarData(data.roots)
    if (!Array.isArray(roots) || roots.length < 1 || roots.length > MAXIMUM_ROOTS) throw new WebhookAvatarImageFileError("file-evidence")
    const capturedRoots = roots.map(exactPath)
    snapshot = await readOwnedLocalFileSnapshot({ description: "Webhook avatar image", digestDomain: FILE_DOMAIN, filePath, maxBytes: WEBHOOK_AVATAR_LIMITS.imageBytes, planKey, roots: capturedRoots })
  } catch { throw new WebhookAvatarImageFileError("file-evidence") }
  const details = inspectWebhookAvatarImageDataBytes(snapshot.bytes)
  return { ...snapshot, review: { ...snapshot.review, ...details } }
}

export function webhookAvatarPublicFileMetadata(snapshot: WebhookAvatarImageFileSnapshot): WebhookAvatarPublicFileMetadata {
  try {
    const data = ownRecord(snapshot, ["binding", "bytes", "contentDigest", "review"])
    const review = captureWebhookAvatarData(data.review) as Record<string, unknown>
    if (!review || typeof review !== "object" || Array.isArray(review) || review.animated !== false || review.verification !== "metadata-only" || review.durationSeconds !== null
      || !["jpeg", "png", "gif"].includes(review.format as string) || !["image/jpeg", "image/png", "image/gif"].includes(review.mediaType as string)
      || typeof review.width !== "number" || !Number.isSafeInteger(review.width) || review.width < 1
      || typeof review.height !== "number" || !Number.isSafeInteger(review.height) || review.height < 1
      || typeof review.sizeBytes !== "number" || !Number.isSafeInteger(review.sizeBytes) || review.sizeBytes < 1 || review.sizeBytes > WEBHOOK_AVATAR_LIMITS.imageBytes) throw new WebhookAvatarImageFileError("image-evidence")
    const mediaType = review.format === "jpeg" ? "image/jpeg" : review.format === "png" ? "image/png" : "image/gif"
    if (review.mediaType !== mediaType) throw new WebhookAvatarImageFileError("image-evidence")
    return { animated: false, durationSeconds: null, format: review.format as "jpeg" | "png" | "gif", height: review.height, mediaType, sizeBytes: review.sizeBytes, verification: "metadata-only", width: review.width }
  } catch { throw new WebhookAvatarImageFileError("image-evidence") }
}
