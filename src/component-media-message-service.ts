import { types } from "node:util"
import { readChannelPublicationFileSnapshot, readMessageAttachmentEditFileSnapshot, type AttachmentFileReview } from "./attachment-file.js"
import { canonicalComponentMediaId, captureComponentMediaValue, type ComponentMediaObservedAttachment, type ComponentMediaDisplay } from "./component-media-layout.js"
import { componentMediaRequestDigest } from "./component-media-proof.js"
import type { NormalizedComponentMediaMessageRequest } from "./component-media-request.js"
import { DISCORD_LIMITS } from "./constants.js"
import type { ComponentMediaMessageUpload } from "./discord-client.js"
import { ComponentMessageEvidenceError, DiscordApiError, InteractionRateLimitError, PolicyError, WriteCoordinationConflictError, WriteCoordinationQuarantinedError } from "./errors.js"
import { ALL_KNOWN_PERMISSION_BITS } from "./permissions.js"
import type { DiscordChannel, DiscordGuildMember, DiscordRole } from "./types.js"
import { stableString } from "./normalize.js"

export function mediaUnavailable(): ComponentMessageEvidenceError {
  return new ComponentMessageEvidenceError("Discord component media evidence is invalid or unavailable")
}

const KEY_BYTES = 32
const TYPED_ARRAY = Object.getPrototypeOf(Uint8Array.prototype)
const LENGTH = Object.getOwnPropertyDescriptor(TYPED_ARRAY, "byteLength")!.get!
const BUFFER = Object.getOwnPropertyDescriptor(TYPED_ARRAY, "buffer")!.get!
export function copyMediaKey(value: Uint8Array): Uint8Array {
  if (types.isProxy(value) || !types.isUint8Array(value) || LENGTH.call(value) !== KEY_BYTES || types.isSharedArrayBuffer(BUFFER.call(value))) throw mediaUnavailable()
  return new Uint8Array(value)
}

export function mediaMethod<T, K extends keyof T>(object: T, key: K): NonNullable<T[K]> {
  let current: unknown = object
  for (let depth = 0; depth < 16 && current && typeof current === "object" && current !== Object.prototype; depth++) {
    if (types.isProxy(current)) throw mediaUnavailable()
    const descriptor = Object.getOwnPropertyDescriptor(current, key)
    if (descriptor) {
      if (!Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "function" || types.isProxy(descriptor.value)) throw mediaUnavailable()
      return Function.prototype.bind.call(descriptor.value, object) as NonNullable<T[K]>
    }
    current = Object.getPrototypeOf(current)
  }
  throw mediaUnavailable()
}

export function mediaStatus(error: unknown): number | null {
  if (!error || typeof error !== "object" || types.isProxy(error) || Object.getPrototypeOf(error) !== DiscordApiError.prototype) return null
  const status = Object.getOwnPropertyDescriptor(error, "status")?.value
  return Number.isSafeInteger(status) && status >= 400 && status <= 599 ? status as number : null
}
export function mediaErrorCode(error: unknown): string {
  const status = mediaStatus(error)
  if (status === null) return "ComponentMessageEvidenceError"
  const code = Object.getOwnPropertyDescriptor(error, "code")?.value
  const suffix = typeof code === "number" && Number.isSafeInteger(code) && code >= 0 ? String(code) : "unknown"
  return "DiscordApiError." + status + "." + suffix
}
export function mediaBoundary(error: unknown): Error {
  const status = mediaStatus(error)
  if (status !== null) {
    const code = Object.getOwnPropertyDescriptor(error, "code")?.value
    const method = Object.getOwnPropertyDescriptor(error, "method")?.value
    return new DiscordApiError(Object.assign(Object.create(null) as object, {
      status, method: method === "POST" || method === "PATCH" ? method : "GET", route: "/channels/{channel.id}/messages", message: "Discord component media request failed",
      ...(typeof code === "number" && Number.isSafeInteger(code) && code >= 0 ? { code } : {}),
    }))
  }
  if (error && typeof error === "object" && !types.isProxy(error)) {
    if (Object.getPrototypeOf(error) === PolicyError.prototype) return new PolicyError("Discord component media policy is unavailable or denied")
    if (Object.getPrototypeOf(error) === InteractionRateLimitError.prototype) {
      const retry = Object.getOwnPropertyDescriptor(error, "retryAfterMs")?.value
      if (typeof retry === "number" && Number.isSafeInteger(retry) && retry >= 0) return new InteractionRateLimitError(retry)
    }
    const claim = Object.getOwnPropertyDescriptor(error, "claimId")?.value
    if (typeof claim === "string" && /^claim_[a-f0-9]{32}$/.test(claim)) {
      if (Object.getPrototypeOf(error) === WriteCoordinationQuarantinedError.prototype) return new WriteCoordinationQuarantinedError(claim)
      if (Object.getPrototypeOf(error) === WriteCoordinationConflictError.prototype) return new WriteCoordinationConflictError(claim)
    }
  }
  return mediaUnavailable()
}

export function mediaReadPort<A extends unknown[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args) => {
    try {
      const value = await fn(...args)
      return value === undefined ? value : captureComponentMediaValue(value)
    } catch (error) { throw mediaBoundary(error) }
  }
}

export function mediaRequestIdentity(key: Uint8Array, applicationId: string, botId: string, request: NormalizedComponentMediaMessageRequest): string {
  const { action, channelId, messageId, notifyReplyAuthor, notifyUserIds, operationKeyHash, replyToMessageId, acknowledgeRemovedAttachmentIds, intent } = request
  return componentMediaRequestDigest(key, applicationId, botId, { action, channelId, messageId, notifyReplyAuthor, notifyUserIds, operationKeyHash, replyToMessageId, acknowledgeRemovedAttachmentIds, intent })
}

export function validateMediaPermissionInputs(channel: DiscordChannel, member: DiscordGuildMember, roles: readonly DiscordRole[]) {
  function bits(value: unknown): bigint {
    if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,19})$/.test(value)) throw mediaUnavailable()
    const parsed = BigInt(value)
    if ((parsed & ~ALL_KNOWN_PERMISSION_BITS) !== 0n) throw mediaUnavailable()
    return parsed
  }
  const roleIds = new Set(roles.map(role => { bits(role.permissions); return canonicalComponentMediaId(role.id) }))
  if (member.roles.some(id => !roleIds.has(canonicalComponentMediaId(id)))) throw mediaUnavailable()
  const rows = channel.permission_overwrites
  if (!Array.isArray(rows) || rows.length > DISCORD_LIMITS.channelPermissionOverwrites) throw mediaUnavailable()
  const targets = new Set<string>()
  for (const row of rows) {
    const id = canonicalComponentMediaId(row.id), key = String(row.type) + "/" + id
    if (Object.keys(row).length !== 4 || (row.type !== 0 && row.type !== 1) || row.type === 0 && !roleIds.has(id)
      || targets.has(key) || (bits(row.allow) & bits(row.deny)) !== 0n) throw mediaUnavailable()
    targets.add(key)
  }
}

export function mediaDisplayEvidence(display: ComponentMediaDisplay) {
  const texts: string[] = [], linkOrigins: string[] = []
  function visit(component: ComponentMediaDisplay["components"][number]) {
    switch (component.kind) {
      case "container": component.components.forEach(visit); break
      case "section":
        component.components.forEach(visit)
        if (component.accessory.kind === "link-button") linkOrigins.push(new URL(component.accessory.url).origin)
        break
      case "text": texts.push(component.content); break
      case "link-row": for (const button of component.buttons) linkOrigins.push(new URL(button.url).origin)
    }
  }
  display.components.forEach(visit)
  return { text: texts.join("\n"), linkOrigins: [...new Set(linkOrigins)].sort() }
}

export interface MediaAttachmentReview {
  ref: string
  filename: string
  sizeBytes: number
  description: string | null
  descriptionPresent: boolean
  retainedId: string | null
  upload: (AttachmentFileReview & { slot: number }) | null
}
export function mediaAttachmentMetadata(entry: ComponentMediaObservedAttachment) {
  const { id, filename, sizeBytes, description, descriptionPresent } = entry
  return { id, filename, sizeBytes, description, descriptionPresent }
}
export async function prepareMediaAttachments(request: NormalizedComponentMediaMessageRequest, existing: readonly ComponentMediaObservedAttachment[], roots: readonly string[], maximum: number, key: Uint8Array, check: () => Promise<void>) {
  const retainedIds = request.intent.attachments.flatMap(row => row.kind === "retain" ? [row.attachmentId] : [])
  const removedIds = existing.filter(row => !retainedIds.includes(row.id)).map(row => row.id).sort()
  if (request.action === "edit" && stableString(removedIds) !== stableString(request.acknowledgeRemovedAttachmentIds)) throw mediaUnavailable()
  const files: MediaAttachmentReview[] = [], uploads: ComponentMediaMessageUpload[] = []
  const witnesses: unknown[] = [], identities = new Set<string>()
  let totalBytes = 0
  for (const declaration of request.intent.attachments) {
    if (declaration.kind === "retain") {
      const source = existing.find(row => row.id === declaration.attachmentId)
      if (!source) throw mediaUnavailable()
      const { filename, sizeBytes, description, descriptionPresent } = source
      files.push({ ref: declaration.ref, filename, sizeBytes, description, descriptionPresent, retainedId: source.id, upload: null })
      continue
    }
    if (roots.length === 0 || !Number.isSafeInteger(maximum) || maximum <= totalBytes || maximum > DISCORD_LIMITS.attachmentBytes) throw mediaUnavailable()
    await check()
    const reader = request.action === "create" ? readChannelPublicationFileSnapshot : readMessageAttachmentEditFileSnapshot
    const file = await reader({ filePath: declaration.filePath, roots, maxBytes: maximum - totalBytes, planKey: key })
    await check()
    const identity = file.binding.device + "/" + file.binding.inode
    if (identities.has(identity)) throw mediaUnavailable()
    identities.add(identity)
    const { ref, filename, description } = declaration
    let slot = 0
    while (retainedIds.includes(String(slot)) || uploads.some(upload => upload.slot === slot)) slot++
    if (slot >= DISCORD_LIMITS.channelMessageFiles) throw mediaUnavailable()
    totalBytes += file.review.sizeBytes
    files.push({ ref, filename, sizeBytes: file.review.sizeBytes, description: description ?? null, descriptionPresent: description !== undefined, retainedId: null, upload: { ...file.review, slot } })
    witnesses.push({ binding: file.binding, contentDigest: file.contentDigest, review: file.review })
    uploads.push({ filename, slot, bytes: new Uint8Array(file.bytes), ...(description === undefined ? {} : { description }) })
  }
  return { files, uploads, witnesses, removedIds, totalBytes }
}

export function expectedMediaInventory(files: readonly MediaAttachmentReview[], beforeIds: readonly string[], observed: readonly ComponentMediaObservedAttachment[]): boolean {
  if (files.length !== observed.length) return false
  const nativeOrder = [...files.filter(file => file.retainedId !== null), ...files.filter(file => file.retainedId === null)]
  return nativeOrder.every((file, index) => {
    const row = observed[index]
    return !!row && row.filename === file.filename && row.sizeBytes === file.sizeBytes && row.description === file.description && row.descriptionPresent === file.descriptionPresent
      && (file.retainedId === null ? !beforeIds.includes(canonicalComponentMediaId(row.id)) : file.retainedId === row.id)
  })
}
