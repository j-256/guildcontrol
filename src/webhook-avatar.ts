import { isAbsolute, resolve } from "node:path"
import { types as utilTypes } from "node:util"

import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import type { DiscordWebhookSummary } from "./discord-client.js"
import { inspectDiscordImageDataBytes } from "./guild-expression-file.js"
import type { RequestOptions } from "./types.js"

export const WEBHOOK_AVATAR_LIMITS = Object.freeze({
  imageBytes: 1_048_576,
  recordBytes: 262_144,
  inventoryBytes: 2_500_000,
})
const GRAPH_LIMITS = Object.freeze({ depth: 16, nodes: 100_000, keys: 256, array: 10_000, keyCharacters: 256, pathCharacters: 4_096, hashCharacters: 128 })
const WEBHOOK_TYPES = Object.freeze([1, 2, 3])
const WEBHOOK_KEYS = Object.freeze(["id", "type", "channel_id", "guild_id", "application_id", "name", "avatar", "user", "source_channel", "source_guild", "token", "url"])
const TYPED_ARRAY_PROTOTYPE = Object.getPrototypeOf(Uint8Array.prototype) as object
const BYTE_LENGTH = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, "byteLength")!.get!
const BYTE_BUFFER = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, "buffer")!.get!
const BUFFER_RESIZABLE = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "resizable")?.get
const BYTE_SET = Uint8Array.prototype.set
const SIGNAL_ABORTED = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
const SIGNAL_THROW_IF_ABORTED = AbortSignal.prototype.throwIfAborted
const SIGNAL_ANY = AbortSignal.any.bind(AbortSignal)

export type WebhookAvatarAction = { action: "set"; filePath: string } | { action: "clear" }
export type WebhookAvatarUpload = { kind: "image"; bytes: Uint8Array; format: "jpeg" | "png" | "gif" } | { kind: "clear" }
export type WebhookAvatarTransportReason = "response-evidence" | "custody"
export interface WebhookAvatarPublicObservation { observed: true; isSet: boolean; verification: "metadata-only" }
export interface DiscordWebhookAvatarState {
  webhook: DiscordWebhookSummary
  avatarHash: string | null
  creatorObserved: boolean
  guildObserved: boolean
  unknownFieldCount: number
}

function invalid(): never { throw new RangeError("Webhook avatar input or evidence is invalid") }
function record(value: unknown, keys?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) invalid()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) invalid()
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  const ownKeys = Reflect.ownKeys(value)
  if (ownKeys.length > GRAPH_LIMITS.keys) invalid()
  for (const key of ownKeys) {
    if (typeof key !== "string" || key.length > GRAPH_LIMITS.keyCharacters || keys && !keys.includes(key)) invalid()
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!("value" in descriptor) || !descriptor.enumerable) invalid()
    result[key] = descriptor.value
  }
  return result
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) invalid()
  return value
}
function nullableId(value: unknown): string | null { return value === null ? null : id(value) }
function validText(value: unknown, maximum: number, minimum = 0): string {
  if (typeof value !== "string" || [...value].length < minimum || [...value].length > maximum || /[\u0000-\u001F\u007F]/u.test(value)) invalid()
  try { encodeURIComponent(value) } catch { invalid() }
  return value
}

export class WebhookAvatarTransportEvidenceError extends Error {
  override name = "WebhookAvatarTransportEvidenceError"
  readonly reasonCode: WebhookAvatarTransportReason
  readonly webhookId: string | null
  readonly credentialStored: boolean

  constructor(options: { reasonCode: WebhookAvatarTransportReason; webhookId: string | null; credentialStored: boolean }) {
    const captured = record(options, ["reasonCode", "webhookId", "credentialStored"])
    if (Reflect.ownKeys(captured).length !== 3 || captured.reasonCode !== "response-evidence" && captured.reasonCode !== "custody" || typeof captured.credentialStored !== "boolean") invalid()
    const webhookId = nullableId(captured.webhookId)
    super("Webhook avatar response evidence or private credential custody could not be verified")
    this.reasonCode = captured.reasonCode
    this.webhookId = webhookId
    this.credentialStored = captured.credentialStored
  }
}
function evidenceFailure(webhookId: string | null = null): never {
  throw new WebhookAvatarTransportEvidenceError({ reasonCode: "response-evidence", webhookId, credentialStored: false })
}

export function captureWebhookAvatarData(value: unknown): unknown {
  try {
    let nodes = 0
    let textBytes = 0
    const active = new Set<object>()
    function copy(item: unknown, depth: number): unknown {
      if (++nodes > GRAPH_LIMITS.nodes || depth > GRAPH_LIMITS.depth) invalid()
      if (item === null || typeof item === "boolean") return item
      if (typeof item === "number") { if (!Number.isFinite(item)) invalid(); return item }
      if (typeof item === "string") {
        textBytes += Buffer.byteLength(item, "utf8")
        if (textBytes > WEBHOOK_AVATAR_LIMITS.inventoryBytes) invalid()
        try { encodeURIComponent(item) } catch { invalid() }
        return item
      }
      if (!item || typeof item !== "object" || utilTypes.isProxy(item) || active.has(item)) invalid()
      active.add(item)
      try {
        if (Array.isArray(item)) {
          if (Object.getPrototypeOf(item) !== Array.prototype || item.length > GRAPH_LIMITS.array || Reflect.ownKeys(item).length !== item.length + 1) invalid()
          return Array.from({ length: item.length }, (_, index) => {
            const descriptor = Object.getOwnPropertyDescriptor(item, String(index))
            if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) invalid()
            return copy(descriptor.value, depth + 1)
          })
        }
        const data = record(item)
        const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>
        for (const key of Object.keys(data)) { textBytes += Buffer.byteLength(key, "utf8"); result[key] = copy(data[key], depth + 1) }
        return result
      } finally { active.delete(item) }
    }
    const result = copy(value, 0)
    if (Buffer.byteLength(JSON.stringify(result), "utf8") > WEBHOOK_AVATAR_LIMITS.inventoryBytes) invalid()
    return result
  } catch { evidenceFailure() }
}

export function captureWebhookAvatarValue<T>(value: T): T {
  const captured = captureWebhookAvatarData(value)
  function freeze(item: unknown): void {
    if (item && typeof item === "object") {
      for (const value of Object.values(item)) freeze(value)
      Object.freeze(item)
    }
  }
  freeze(captured)
  return captured as T
}

export function captureWebhookAvatarRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  try {
    const data = record(value, ["signal"])
    const signal = data.signal
    if (signal === undefined) return Object.freeze({})
    if (!signal || typeof signal !== "object" || utilTypes.isProxy(signal) || Object.getPrototypeOf(signal) !== AbortSignal.prototype) invalid()
    for (const key of Reflect.ownKeys(signal)) {
      const descriptor = Object.getOwnPropertyDescriptor(signal, key)!
      if (typeof key === "string" || !("value" in descriptor) || descriptor.value && typeof descriptor.value === "object" && utilTypes.isProxy(descriptor.value)) invalid()
    }
    SIGNAL_ABORTED.call(signal)
    SIGNAL_THROW_IF_ABORTED.call(signal)
    return Object.freeze({ signal: SIGNAL_ANY([signal as AbortSignal]) })
  } catch { invalid() }
}

export function normalizeWebhookAvatarAction(value: unknown): WebhookAvatarAction {
  try {
    const data = record(value, ["action", "filePath"])
    if (data.action === "clear" && Object.keys(data).length === 1) return Object.freeze({ action: "clear" })
    if (data.action !== "set" || Object.keys(data).length !== 2) invalid()
    const filePath = validText(data.filePath, GRAPH_LIMITS.pathCharacters, 1)
    if (!isAbsolute(filePath) || resolve(filePath) !== filePath || filePath.trim() !== filePath) invalid()
    return Object.freeze({ action: "set", filePath })
  } catch { invalid() }
}

function projectCaptured(data: Record<string, unknown>, expectedChannelId?: string, expectedGuildId?: string): DiscordWebhookAvatarState {
  const webhookId = id(data.id)
  if (typeof data.type !== "number" || !WEBHOOK_TYPES.includes(data.type)) invalid()
  const channelId = nullableId(data.channel_id)
  const applicationId = nullableId(data.application_id)
  const guildObserved = Object.hasOwn(data, "guild_id")
  const guildId = guildObserved ? nullableId(data.guild_id) : null
  if (data.type === 1 && (!guildObserved || guildId === null || channelId === null)) invalid()
  if (expectedChannelId !== undefined && channelId !== null && channelId !== expectedChannelId) invalid()
  if (expectedGuildId !== undefined && guildId !== null && guildId !== expectedGuildId) invalid()
  const name = data.name === null ? null : validText(data.name, DISCORD_LIMITS.webhookNameCharacters, 1)
  const avatarHash = data.avatar === null ? null : validText(data.avatar, GRAPH_LIMITS.hashCharacters, 1)
  if (avatarHash !== null && !/^[\x20-\x7E]+$/u.test(avatarHash)) invalid()
  const creatorObserved = Object.hasOwn(data, "user")
  const user = creatorObserved && data.user !== null ? record(data.user) : null
  const creatorUserId = user === null ? null : id(user.id)
  const sourceChannelId = Object.hasOwn(data, "source_channel") ? id(record(data.source_channel).id) : null
  const sourceGuildId = Object.hasOwn(data, "source_guild") ? id(record(data.source_guild).id) : null
  return {
    webhook: { applicationId, channelId, creatorUserId, guildId, id: webhookId, name, sourceChannelId, sourceGuildId, type: data.type },
    avatarHash, creatorObserved, guildObserved,
    unknownFieldCount: Object.keys(data).filter(key => !WEBHOOK_KEYS.includes(key)).length,
  }
}

export function projectWebhookAvatarState(raw: unknown, expectedChannelId?: string, expectedGuildId?: string): DiscordWebhookAvatarState {
  let webhookId: string | null = null
  try {
    if (expectedChannelId !== undefined) id(expectedChannelId)
    if (expectedGuildId !== undefined) id(expectedGuildId)
    const data = record(captureWebhookAvatarData(raw))
    webhookId = id(data.id)
    if (Buffer.byteLength(JSON.stringify(data), "utf8") > WEBHOOK_AVATAR_LIMITS.recordBytes) invalid()
    return projectCaptured(data, expectedChannelId, expectedGuildId)
  } catch { evidenceFailure(webhookId) }
}

export function projectWebhookAvatarInventory(raw: unknown, expectedChannelId?: string, expectedGuildId?: string): DiscordWebhookAvatarState[] {
  try {
    if (expectedChannelId !== undefined) id(expectedChannelId)
    if (expectedGuildId !== undefined) id(expectedGuildId)
    const data = captureWebhookAvatarData(raw)
    if (!Array.isArray(data) || data.length > DISCORD_LIMITS.webhooksPerChannel) invalid()
    const seen = new Set<string>()
    return data.map(value => {
      const projected = projectCaptured(record(value), expectedChannelId, expectedGuildId)
      if (seen.has(projected.webhook.id)) invalid()
      seen.add(projected.webhook.id)
      return projected
    })
  } catch { evidenceFailure() }
}

export function copyWebhookAvatarBytes(value: unknown): Uint8Array {
  try {
    if (!value || typeof value !== "object" || utilTypes.isProxy(value) || !utilTypes.isUint8Array(value)) invalid()
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Uint8Array.prototype && prototype !== Buffer.prototype) invalid()
    const length = BYTE_LENGTH.call(value) as number
    const buffer = BYTE_BUFFER.call(value) as ArrayBuffer
    if (length < 1 || length > WEBHOOK_AVATAR_LIMITS.imageBytes || utilTypes.isProxy(buffer) || Object.getPrototypeOf(buffer) !== ArrayBuffer.prototype || BUFFER_RESIZABLE?.call(buffer)) invalid()
    if (Reflect.ownKeys(buffer).length !== 0 || Reflect.ownKeys(value).length !== length) invalid()
    const result = new Uint8Array(length)
    BYTE_SET.call(result, value)
    return result
  } catch { invalid() }
}

export function webhookAvatarBody(upload: WebhookAvatarUpload): string | null {
  try {
    const data = record(upload, ["kind", "bytes", "format"])
    if (data.kind === "clear" && Object.keys(data).length === 1) return null
    if (data.kind !== "image" || Object.keys(data).length !== 3 || !["jpeg", "png", "gif"].includes(data.format as string)) invalid()
    const bytes = copyWebhookAvatarBytes(data.bytes)
    const details = inspectDiscordImageDataBytes(bytes)
    if (details.animated || details.format !== data.format) invalid()
    return `data:${details.mediaType};base64,${Buffer.from(bytes).toString("base64")}`
  } catch { invalid() }
}
