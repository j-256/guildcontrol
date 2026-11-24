import { types } from "node:util"
import { CHANNEL_MOVE_SYNC_LIMITS, captureChannelMoveSyncData } from "./channel-move-sync.js"
import { DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import type { RequestOptions } from "./types.js"

export const SILENT_EMBED_PUBLICATION_LIMITS = Object.freeze({ requestBytes: 65_536, responseBytes: 262_144, bytes: CHANNEL_MOVE_SYNC_LIMITS.bytes, depth: CHANNEL_MOVE_SYNC_LIMITS.depth, nodes: CHANNEL_MOVE_SYNC_LIMITS.nodes, keys: CHANNEL_MOVE_SYNC_LIMITS.keys, array: CHANNEL_MOVE_SYNC_LIMITS.array })
function invalid(): never { throw new RangeError("Silent embed publication evidence is invalid or unavailable") }
function safeAncestors(): void {
  if (Object.getPrototypeOf(Object.prototype) !== null || Object.getPrototypeOf(Array.prototype) !== Object.prototype
    || Object.getOwnPropertyDescriptor(Object.prototype, "toJSON") || Object.getOwnPropertyDescriptor(Array.prototype, "toJSON")) invalid()
}
function plain(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || types.isProxy(value) || Array.isArray(value)) invalid()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null || Object.getPrototypeOf(Object.prototype) !== null) invalid()
}
export function hasSilentEmbedDeliverySelection(value: unknown): boolean {
  try {
    safeAncestors()
    plain(value)
    const descriptor = Object.getOwnPropertyDescriptor(value, "delivery")
    if (descriptor) { if (!Object.hasOwn(descriptor, "value")) invalid(); return true }
    if ("delivery" in value) invalid()
    return false
  } catch { return invalid() }
}
function isolate(value: unknown, immutable: boolean): unknown {
  if (!value || typeof value !== "object") return value
  const result = Array.isArray(value) ? [] as unknown[] : Object.create(null) as Record<string, unknown>
  for (const key of Object.keys(value)) Object.defineProperty(result, key, { value: isolate(Object.getOwnPropertyDescriptor(value, key)!.value, immutable), enumerable: true, configurable: true, writable: true })
  return immutable ? Object.freeze(result) : result
}
export function captureSilentEmbedPublicationData<T>(value: T): T {
  try { safeAncestors(); const result = isolate(captureChannelMoveSyncData(value), false) as T; safeAncestors(); return result } catch { return invalid() }
}
export function captureSilentEmbedPublicationValue<T>(value: T): T {
  try { safeAncestors(); const result = isolate(captureChannelMoveSyncData(value), true) as T; safeAncestors(); return result } catch { return invalid() }
}
export function captureSilentEmbedPublicationRequestOptions(value: RequestOptions = {}): Readonly<RequestOptions> {
  try {
    plain(value)
    if (!Object.hasOwn(value, "signal") && "signal" in value) invalid()
    return captureNativeRequestOptions(value)
  } catch { return invalid() }
}
export function canonicalSilentEmbedPublicationId(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) invalid()
  return value
}
