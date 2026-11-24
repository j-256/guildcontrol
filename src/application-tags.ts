import { types } from "node:util"
import { DISCORD_SNOWFLAKE_MAX } from "./constants.js"

export const APPLICATION_TAG_LIMITS = Object.freeze({ tagCount: 5, tagCharacters: 20, responseBytes: 262_144 })
export interface ApplicationTagEvidence {
  readonly applicationId: string
  readonly botId: string
  readonly tags: readonly string[] | null
  readonly coverage: "reported" | "omitted"
}
const MISSING = Symbol("application-tag-missing")
function invalid(): never { throw new RangeError("Application tag evidence is invalid or unavailable") }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || types.isProxy(value) || Array.isArray(value)) invalid()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null || Object.getPrototypeOf(Object.prototype) !== null) invalid()
  return value as Record<string, unknown>
}
function selected(value: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor) { if (key in value) invalid(); return MISSING }
  if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) invalid()
  return descriptor.value
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) invalid()
  return value
}
function compareCodepoints(left: string, right: string): number {
  const a = Array.from(left), b = Array.from(right)
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const difference = a[index]!.codePointAt(0)! - b[index]!.codePointAt(0)!
    if (difference) return difference < 0 ? -1 : 1
  }
  return a.length - b.length
}
export function normalizeApplicationTags(value: unknown): readonly string[] {
  try {
    if (!Array.isArray(value) || types.isProxy(value)
      || Object.getPrototypeOf(value) !== Array.prototype
      || Object.getPrototypeOf(Array.prototype) !== Object.prototype
      || Object.getPrototypeOf(Object.prototype) !== null
      || Object.getOwnPropertyDescriptor(Array.prototype, "toJSON")
      || Object.getOwnPropertyDescriptor(Object.prototype, "toJSON")) invalid()
    const length = Object.getOwnPropertyDescriptor(value, "length")?.value as unknown
    if (typeof length !== "number" || length > APPLICATION_TAG_LIMITS.tagCount
      || Reflect.ownKeys(value).length !== length + 1) invalid()
    const result: string[] = []
    for (let index = 0; index < length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) invalid()
      const item: unknown = descriptor.value
      if (typeof item !== "string" || !item.trim() || item.length > APPLICATION_TAG_LIMITS.tagCharacters
        || /[\u0000-\u001f\u007f-\u009f]/u.test(item)) invalid()
      encodeURIComponent(item)
      if (result.includes(item)) invalid()
      result.push(item)
    }
    return Object.freeze(result.sort(compareCodepoints))
  } catch { invalid() }
}
export function projectApplicationTagEvidence(value: unknown): ApplicationTagEvidence {
  try {
    const raw = record(value), applicationId = id(selected(raw, "id")), bot = record(selected(raw, "bot"))
    const botId = id(selected(bot, "id"))
    if (selected(bot, "bot") !== true) invalid()
    const tags = selected(raw, "tags")
    return Object.freeze(tags === MISSING
      ? { applicationId, botId, tags: null, coverage: "omitted" as const }
      : { applicationId, botId, tags: normalizeApplicationTags(tags), coverage: "reported" as const })
  } catch { invalid() }
}
