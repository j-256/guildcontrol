import { types as utilTypes } from "node:util"

import { ADMINISTRATION_LIMITS } from "./constants.js"
import type { RequestOptions } from "./types.js"

export const ABSOLUTE_TIMEOUT_LIMITS = Object.freeze({ timestampMinimumCharacters: 20, timestampCharacters: 35, depth: 16, nodes: 16_384, keys: 128, array: 1_000, bytes: 262_144 })
const NATIVE_DATE = Date
const NATIVE_DATE_NOW = Date.now.bind(Date)
const NATIVE_DATE_ISO = Date.prototype.toISOString
const SIGNAL_ABORTED = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
const SIGNAL_ABORT = AbortSignal.prototype.throwIfAborted
const SIGNAL_ANY = AbortSignal.any.bind(AbortSignal)
const NANOSECONDS_PER_SECOND = 1_000_000_000n
const NANOSECONDS_PER_MILLISECOND = 1_000_000n
const MILLISECONDS_PER_MINUTE = 60_000
const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3_600
const SECONDS_PER_DAY = 86_400n
const GREGORIAN_ERA_YEARS = 400
const GREGORIAN_ERA_DAYS = 146_097
const UNIX_EPOCH_CIVIL_DAYS = 719_468
const HORIZON = BigInt(ADMINISTRATION_LIMITS.timeoutMinutes * MILLISECONDS_PER_MINUTE) * NANOSECONDS_PER_MILLISECOND
const TIMESTAMP = /^(?<year>[0-9]{4})-(?<month>[0-9]{2})-(?<day>[0-9]{2})T(?<hour>[0-9]{2}):(?<minute>[0-9]{2}):(?<second>[0-9]{2})(?:\.(?<fraction>[0-9]{1,9}))?(?<offset>Z|[+-](?<offsetHour>[0-9]{2}):(?<offsetMinute>[0-9]{2}))$/u

function fail(): never { throw new RangeError("Absolute timeout own data, timestamp or deadline evidence is invalid") }
function unicode(value: string): void { try { encodeURIComponent(value) } catch { fail() } }
function daysFromCivil(year: number, month: number, day: number): number {
  // March-based Gregorian eras keep pre-epoch calendar arithmetic integral
  const adjustedYear = year - (month <= 2 ? 1 : 0)
  const era = Math.floor(adjustedYear / GREGORIAN_ERA_YEARS)
  const yearOfEra = adjustedYear - era * GREGORIAN_ERA_YEARS
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1
  return era * GREGORIAN_ERA_DAYS + yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear - UNIX_EPOCH_CIVIL_DAYS
}
const MINIMUM_INSTANT = BigInt(daysFromCivil(1, 1, 1)) * SECONDS_PER_DAY * NANOSECONDS_PER_SECOND
const MAXIMUM_INSTANT = BigInt(daysFromCivil(10_000, 1, 1)) * SECONDS_PER_DAY * NANOSECONDS_PER_SECOND

export function absoluteTimeoutInstant(value: unknown): bigint {
  if (typeof value !== "string" || value.length > ABSOLUTE_TIMEOUT_LIMITS.timestampCharacters) fail()
  const fields = TIMESTAMP.exec(value)?.groups
  if (!fields || fields.offset === undefined) fail()
  const year = Number(fields.year), month = Number(fields.month), day = Number(fields.day)
  const hour = Number(fields.hour), minute = Number(fields.minute), second = Number(fields.second)
  const offsetHour = fields.offset === "Z" ? 0 : Number(fields.offsetHour)
  const offsetMinute = fields.offset === "Z" ? 0 : Number(fields.offsetMinute)
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth || hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) fail()
  const offset = (offsetHour * SECONDS_PER_MINUTE + offsetMinute) * SECONDS_PER_MINUTE * (fields.offset.startsWith("-") ? -1 : 1)
  const seconds = BigInt(daysFromCivil(year, month, day)) * SECONDS_PER_DAY + BigInt(hour * SECONDS_PER_HOUR + minute * SECONDS_PER_MINUTE + second - offset)
  const instant = seconds * NANOSECONDS_PER_SECOND + BigInt((fields.fraction ?? "").padEnd(9, "0"))
  if (instant < MINIMUM_INSTANT || instant >= MAXIMUM_INSTANT) fail()
  return instant
}
export function normalizeAbsoluteTimeoutTimestamp(value: unknown): string {
  const instant = absoluteTimeoutInstant(value)
  let seconds = instant / NANOSECONDS_PER_SECOND
  let fraction = instant % NANOSECONDS_PER_SECOND
  if (fraction < 0n) { seconds -= 1n; fraction += NANOSECONDS_PER_SECOND }
  const prefix = NATIVE_DATE_ISO.call(new NATIVE_DATE(Number(seconds) * 1_000)).slice(0, -5)
  const digits = fraction.toString().padStart(9, "0").replace(/0+$/u, "").padEnd(3, "0")
  return `${prefix}.${digits}Z`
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
  const data = record(value, ["signal"])
  const signal = data.signal
  if (signal === undefined) return Object.freeze({})
  if (!signal || typeof signal !== "object" || utilTypes.isProxy(signal) || Object.getPrototypeOf(signal) !== AbortSignal.prototype) fail()
  for (const key of Reflect.ownKeys(signal)) {
    const descriptor = Object.getOwnPropertyDescriptor(signal, key)!
    if (typeof key === "string" || !("value" in descriptor) || utilTypes.isProxy(descriptor.value)) fail()
  }
  try { SIGNAL_ABORTED.call(signal); SIGNAL_ABORT.call(signal); return Object.freeze({ signal: SIGNAL_ANY([signal as AbortSignal]) }) } catch { fail() }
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
