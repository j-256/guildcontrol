import { captureNativeRequestOptions } from "./native-request-options.js"
import { types as utilTypes } from "node:util"

import { ADMINISTRATION_LIMITS } from "./constants.js"
import type { RequestOptions } from "./types.js"
import { EXACT_ISO_TIMESTAMP_LIMITS, exactIsoTimestampInstant, normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"

export const ABSOLUTE_TIMEOUT_LIMITS = Object.freeze({ timestampMinimumCharacters: EXACT_ISO_TIMESTAMP_LIMITS.minimumCharacters, timestampCharacters: EXACT_ISO_TIMESTAMP_LIMITS.maximumCharacters, depth: 16, nodes: 16_384, keys: 128, array: 1_000, bytes: 262_144 })
const NATIVE_DATE_NOW = Date.now.bind(Date)
const NANOSECONDS_PER_MILLISECOND = 1_000_000n
const MILLISECONDS_PER_MINUTE = 60_000
const HORIZON = BigInt(ADMINISTRATION_LIMITS.timeoutMinutes * MILLISECONDS_PER_MINUTE) * NANOSECONDS_PER_MILLISECOND

function fail(): never { throw new RangeError("Absolute timeout own data, timestamp or deadline evidence is invalid") }
function unicode(value: string): void { try { encodeURIComponent(value) } catch { fail() } }
export function absoluteTimeoutInstant(value: unknown): bigint {
  try { return exactIsoTimestampInstant(value) } catch { fail() }
}
export function normalizeAbsoluteTimeoutTimestamp(value: unknown): string {
  try { return normalizeExactIsoTimestamp(value) } catch { fail() }
}
export function assertAbsoluteTimeoutDeadline(value: unknown, nowMs: number): void {
  if (!Number.isSafeInteger(nowMs) || normalizeAbsoluteTimeoutTimestamp(value) !== value) fail()
  const remaining = absoluteTimeoutInstant(value) - BigInt(nowMs) * NANOSECONDS_PER_MILLISECOND
  if (remaining <= 0n || remaining > HORIZON) fail()
}
export function assertAbsoluteTimeoutDispatchDeadline(value: unknown): void {
  assertAbsoluteTimeoutDeadline(value, NATIVE_DATE_NOW())
}

function record(value: unknown, allowed?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) fail()
  const keys = Reflect.ownKeys(value)
  if (keys.length > ABSOLUTE_TIMEOUT_LIMITS.keys) fail()
  const result: Record<string, unknown> = {}
  for (const key of keys) {
    if (typeof key !== "string" || key === "toJSON" || key === "__proto__" || allowed && !allowed.includes(key)) fail()
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!("value" in descriptor) || !descriptor.enumerable) fail()
    Object.defineProperty(result, key, { value: descriptor.value, enumerable: true, writable: true, configurable: true })
  }
  return result
}
export function captureAbsoluteTimeoutData<T>(value: T): T {
  let nodes = 0, bytes = 0
  const active = new Set<object>()
  function copy(item: unknown, depth: number): unknown {
    if (++nodes > ABSOLUTE_TIMEOUT_LIMITS.nodes || depth > ABSOLUTE_TIMEOUT_LIMITS.depth) fail()
    if (item === null || typeof item === "boolean") return item
    if (typeof item === "number") { if (!Number.isFinite(item)) fail(); return item }
    if (typeof item === "string") {
      unicode(item)
      bytes += Buffer.byteLength(item, "utf8")
      if (bytes > ABSOLUTE_TIMEOUT_LIMITS.bytes) fail()
      return item
    }
    if (!item || typeof item !== "object" || utilTypes.isProxy(item) || active.has(item)) fail()
    active.add(item)
    try {
      if (Array.isArray(item)) {
        if (Object.getPrototypeOf(item) !== Array.prototype || item.length > ABSOLUTE_TIMEOUT_LIMITS.array || Reflect.ownKeys(item).length !== item.length + 1) fail()
        return Array.from({ length: item.length }, (_, index) => {
          const descriptor = Object.getOwnPropertyDescriptor(item, String(index))
          if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail()
          return copy(descriptor.value, depth + 1)
        })
      }
      const data = record(item)
      const result: Record<string, unknown> = {}
      for (const key of Object.keys(data).sort()) {
        unicode(key)
        bytes += Buffer.byteLength(key, "utf8")
        if (bytes > ABSOLUTE_TIMEOUT_LIMITS.bytes) fail()
        Object.defineProperty(result, key, { value: copy(data[key], depth + 1), enumerable: true, writable: true, configurable: true })
      }
      return result
    } finally { active.delete(item) }
  }
  const result = copy(value, 0)
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > ABSOLUTE_TIMEOUT_LIMITS.bytes) fail()
  return result as T
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value) }
  return value
}
export function captureAbsoluteTimeoutValue<T>(value: T): T { return freeze(captureAbsoluteTimeoutData(value)) }
export function captureAbsoluteTimeoutRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  try { return captureNativeRequestOptions(value) } catch { fail() }
}
export function hasAbsoluteTimeoutSelection(value: unknown): boolean {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail()
  const descriptor = Object.getOwnPropertyDescriptor(value, "timeoutUntil")
  let prototype = Object.getPrototypeOf(value)
  let depth = 0
  while (prototype !== null) {
    if (++depth > ABSOLUTE_TIMEOUT_LIMITS.depth || utilTypes.isProxy(prototype) || Object.getOwnPropertyDescriptor(prototype, "timeoutUntil")) fail()
    prototype = Object.getPrototypeOf(prototype)
  }
  if (!descriptor) return false
  if (!("value" in descriptor) || !descriptor.enumerable) fail()
  return true
}
