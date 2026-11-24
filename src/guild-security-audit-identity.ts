import { types as utilTypes } from "node:util"
import { DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import type { RequestOptions } from "./types.js"

interface IdentityClient {
  getCurrentApplication(options?: RequestOptions): Promise<unknown>
  getCurrentUser(options?: RequestOptions): Promise<unknown>
}
const abortedGetter = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
const IDENTITY_PROTOTYPE_DEPTH = 16

function invalid(): never { throw new Error("Discord guild security identity is invalid or unavailable") }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || utilTypes.isProxy(value)) invalid()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) invalid()
  return value as Record<string, unknown>
}
function field(value: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor || !Object.hasOwn(descriptor, "value")) invalid()
  return descriptor.value
}
function snowflake(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) invalid()
  return value
}
function port(client: IdentityClient, key: keyof IdentityClient): (options?: RequestOptions) => Promise<unknown> {
  let prototype: unknown = client
  for (let depth = 0; prototype && depth < IDENTITY_PROTOTYPE_DEPTH; depth++) {
    if (typeof prototype !== "object" || utilTypes.isProxy(prototype)) invalid()
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key)
    if (descriptor) {
      if (!Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "function" || utilTypes.isProxy(descriptor.value)) invalid()
      const operation = descriptor.value as (options?: RequestOptions) => Promise<unknown>
      return options => Reflect.apply(operation, client, [options]) as Promise<unknown>
    }
    prototype = Object.getPrototypeOf(prototype)
  }
  return invalid()
}

export async function readGuildSecurityAuditIdentity(client: IdentityClient, expected: { applicationId: string; botId: string }, options: RequestOptions): Promise<{ applicationId: string; botId: string }> {
  let signal: AbortSignal | undefined
  function checkAbort(): void {
    if (signal && Reflect.apply(abortedGetter, signal, [])) throw new DOMException("Discord guild security audit was aborted", "AbortError")
  }
  try {
    const pins = record(expected)
    const applicationId = snowflake(field(pins, "applicationId")), botId = snowflake(field(pins, "botId"))
    const supplied = record(options)
    if (Object.hasOwn(supplied, "signal")) {
      const value = field(supplied, "signal")
      if (value !== undefined) {
        if (!value || typeof value !== "object" || utilTypes.isProxy(value)) invalid()
        Reflect.apply(abortedGetter, value, [])
        signal = value as AbortSignal
      }
    }
    checkAbort()
    const applicationPort = port(client, "getCurrentApplication"), botPort = port(client, "getCurrentUser")
    const captured = Object.freeze(signal ? { signal } : {})
    await Promise.all([
      applicationPort(captured).then(raw => {
        checkAbort()
        const application = record(raw)
        if (snowflake(field(application, "id")) !== applicationId || snowflake(field(record(field(application, "bot")), "id")) !== botId) invalid()
      }),
      botPort(captured).then(raw => {
        checkAbort()
        const bot = record(raw)
        if (snowflake(field(bot, "id")) !== botId || field(bot, "bot") !== true) invalid()
      }),
    ])
    checkAbort()
    return { applicationId, botId }
  } catch {
    checkAbort()
    return invalid()
  }
}
