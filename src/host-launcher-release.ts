import { types as utilTypes } from "node:util"
import { setTimeout, clearTimeout } from "node:timers"
import { CONNECTOR_VERSION } from "./constants.js"
import { parseStrictConfigJson } from "./config-document.js"
import { normalizeHostLauncherVersion } from "./host-launcher-version.js"
import { captureNativeRequestOptions } from "./native-request-options.js"

export const HOST_LAUNCHER_RELEASE_SOURCES = Object.freeze(["installed", "registry-latest"] as const)
export type HostLauncherReleaseSource = typeof HOST_LAUNCHER_RELEASE_SOURCES[number]
export interface HostLauncherReleaseOptions {
  signal?: AbortSignal
  fetchImplementation?: typeof fetch
  clock?: () => Date
}
export interface HostLauncherRelease {
  readonly source: HostLauncherReleaseSource
  readonly version: string
  readonly registryChecked: boolean
  readonly checkedAt: string | null
}
const LIMITS = Object.freeze({ responseBytes: 1_048_576, timeoutMs: 5_000 })
const REGISTRY_URL = "https://registry.npmjs.org/guildctl/latest"
const PACKAGE_NAME = "guildctl"
const OPTION_KEYS = Object.freeze(["signal", "fetchImplementation", "clock"])
const RESPONSE_PROTOTYPE = Response.prototype
const RESPONSE_STATUS = Object.getOwnPropertyDescriptor(RESPONSE_PROTOTYPE, "status")!.get!
const RESPONSE_BODY = Object.getOwnPropertyDescriptor(RESPONSE_PROTOTYPE, "body")!.get!
const RESPONSE_BYTES = RESPONSE_PROTOTYPE.arrayBuffer
const RESPONSE_STATE = (() => {
  const sample = new Response()
  for (const key of Reflect.ownKeys(sample)) {
    const value: unknown = Object.getOwnPropertyDescriptor(sample, key)?.value
    if (typeof key === "symbol" && value && typeof value === "object" && Object.hasOwn(value, "status")) {
      return { key, prototype: Object.getPrototypeOf(value) as object | null, fields: Reflect.ownKeys(value) }
    }
  }
  return null
})()
const STREAM_PROTOTYPE = ReadableStream.prototype
const STREAM_LOCKED = Object.getOwnPropertyDescriptor(STREAM_PROTOTYPE, "locked")!.get!
const STREAM_READER = STREAM_PROTOTYPE.getReader
const ABORTED = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
const ANY_SIGNAL = AbortSignal.any.bind(AbortSignal)
const ABORT_CONTROLLER = AbortController
const ABORT = AbortController.prototype.abort
const ADD_LISTENER = EventTarget.prototype.addEventListener
const REMOVE_LISTENER = EventTarget.prototype.removeEventListener
const CALL = Function.prototype.call
const PROMISE_PROTOTYPE = Promise.prototype
const PROMISE_THEN = PROMISE_PROTOTYPE.then
const DATE = Date
const DATE_TIME = Date.prototype.getTime
const DATE_ISO = Date.prototype.toISOString
const BUFFER_LENGTH = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "byteLength")!.get!
type Reason = "input" | "request" | "response" | "clock" | "cancelled" | "timeout"
const REASONS: readonly Reason[] = Object.freeze(["input", "request", "response", "clock", "cancelled", "timeout"])
const LOCAL_REASONS = new WeakMap<object, Reason>()
const WEAK_SET = WeakMap.prototype.set
const WEAK_GET = WeakMap.prototype.get
class HostLauncherReleaseError extends Error {
  readonly reason: Reason
  constructor(reason: Reason) {
    super("Host launcher release resolution is invalid or unavailable")
    const selected = REASONS.includes(reason) ? reason : "request"
    this.name = "HostLauncherReleaseError"
    this.reason = selected
    WEAK_SET.call(LOCAL_REASONS, this, selected)
  }
}
function fail(reason: Reason): never { throw new HostLauncherReleaseError(reason) }
function ownOptions(value: HostLauncherReleaseOptions): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail("input")
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null || Object.getPrototypeOf(Object.prototype) !== null) fail("input")
  const keys = Reflect.ownKeys(value)
  if (keys.some(key => typeof key !== "string" || !(OPTION_KEYS as readonly string[]).includes(key))) fail("input")
  for (const key of OPTION_KEYS) if (!Object.hasOwn(value, key) && key in value) fail("input")
  for (const key in value) if (!Object.hasOwn(value, key)) fail("input")
  const copied: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const key of keys as string[]) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail("input")
    copied[key] = descriptor.value
  }
  return copied
}
function metadataData(value: object): void {
  if (utilTypes.isProxy(value)) fail("response")
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!Object.hasOwn(descriptor, "value") || utilTypes.isProxy(descriptor.value)) fail("response")
  }
}
function nativeStream(value: unknown): void {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Object.getPrototypeOf(value) !== STREAM_PROTOTYPE
    || Object.getOwnPropertyNames(value).length !== 0
    || Object.getOwnPropertyDescriptor(STREAM_PROTOTYPE, "locked")?.get !== STREAM_LOCKED
    || Object.getOwnPropertyDescriptor(STREAM_PROTOTYPE, "getReader")?.value !== STREAM_READER) fail("response")
  metadataData(value)
}
function nativeResponse(value: unknown): Response {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Object.getPrototypeOf(value) !== RESPONSE_PROTOTYPE) fail("response")
  if (RESPONSE_STATE) {
    const descriptor = Object.getOwnPropertyDescriptor(value, RESPONSE_STATE.key)
    if (!descriptor || !Object.hasOwn(descriptor, "value")) fail("response")
    const state: unknown = descriptor.value
    if (!state || typeof state !== "object" || utilTypes.isProxy(state) || Object.getPrototypeOf(state) !== RESPONSE_STATE.prototype
      || RESPONSE_STATE.fields.some(key => !Object.hasOwn(state, key))) fail("response")
  }
  // Node 22 stores response metadata in own symbol records; later runtimes use private fields
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (typeof key !== "symbol" || !Object.hasOwn(descriptor, "value") || utilTypes.isProxy(descriptor.value)) fail("response")
    const metadata: unknown = descriptor.value
    if (!metadata || typeof metadata !== "object") continue
    metadataData(metadata)
    const body: unknown = Object.getOwnPropertyDescriptor(metadata, "body")?.value
    if (!body || typeof body !== "object") continue
    metadataData(body)
    const stream: unknown = Object.getOwnPropertyDescriptor(body, "stream")?.value
    nativeStream(stream)
  }
  const stream: unknown = RESPONSE_BODY.call(value)
  if (stream !== null) nativeStream(stream)
  return value as Response
}
function nativePromise(value: unknown): asserts value is Promise<unknown> {
  if (!value || utilTypes.isProxy(value) || !utilTypes.isPromise(value) || Object.getPrototypeOf(value) !== PROMISE_PROTOTYPE
    || Object.getOwnPropertyNames(value).length !== 0
    || Object.getOwnPropertyDescriptor(PROMISE_PROTOTYPE, "then")?.value !== PROMISE_THEN
    || Object.getOwnPropertyDescriptor(PROMISE_PROTOTYPE, "constructor")?.value !== Promise) fail("request")
}
function timestamp(clock: (() => Date) | undefined): string {
  try {
    const value: unknown = clock === undefined ? new DATE() : CALL.call(clock, undefined)
    if (!value || utilTypes.isProxy(value) || !utilTypes.isDate(value) || Object.getPrototypeOf(value) !== DATE.prototype || Reflect.ownKeys(value).length !== 0) fail("clock")
    const time = DATE_TIME.call(value)
    if (!Number.isFinite(time)) fail("clock")
    return DATE_ISO.call(new DATE(time))
  } catch { fail("clock") }
}

export async function resolveHostLauncherRelease(
  source: HostLauncherReleaseSource,
  options: HostLauncherReleaseOptions = {},
): Promise<Readonly<HostLauncherRelease>> {
  if (source !== "installed" && source !== "registry-latest") fail("input")
  let signal: AbortSignal | undefined, fetchPort: typeof fetch | undefined, clock: (() => Date) | undefined
  try {
    const captured = ownOptions(options)
    const nativeOptions = Object.create(null) as { signal?: AbortSignal }
    if (Object.hasOwn(captured, "signal")) nativeOptions.signal = captured.signal as AbortSignal
    signal = Object.getOwnPropertyDescriptor(captureNativeRequestOptions(nativeOptions), "signal")?.value as AbortSignal | undefined
    if (Object.hasOwn(captured, "fetchImplementation")) {
      if (typeof captured.fetchImplementation !== "function" || utilTypes.isProxy(captured.fetchImplementation)) fail("input")
      fetchPort = captured.fetchImplementation as typeof fetch
    } else if (source === "registry-latest") fetchPort = globalThis.fetch
    if (source === "registry-latest" && (typeof fetchPort !== "function" || utilTypes.isProxy(fetchPort))) fail("input")
    if (Object.hasOwn(captured, "clock")) {
      if (typeof captured.clock !== "function" || utilTypes.isProxy(captured.clock)) fail("input")
      clock = captured.clock as () => Date
    }
  } catch { fail("input") }
  if (source === "installed") return Object.freeze({ source, version: normalizeHostLauncherVersion(CONNECTOR_VERSION), registryChecked: false, checkedAt: null })

  const controller = new ABORT_CONTROLLER()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; ABORT.call(controller) }, LIMITS.timeoutMs)
  const requestSignal = signal ? ANY_SIGNAL([signal, controller.signal]) : controller.signal
  const assertActive = () => { if (ABORTED.call(requestSignal)) fail(timedOut ? "timeout" : "cancelled") }
  let rejectAbort!: () => void
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = () => reject(new HostLauncherReleaseError(timedOut ? "timeout" : "cancelled")) })
  const listenerOptions = Object.assign(Object.create(null) as AddEventListenerOptions, { once: true })
  ADD_LISTENER.call(requestSignal, "abort", rejectAbort, listenerOptions)
  try {
    assertActive()
    const init: RequestInit = Object.assign(Object.create(null) as RequestInit, {
      method: "GET", redirect: "error", credentials: "omit", headers: { Accept: "application/json" }, signal: requestSignal,
    })
    const pending: unknown = CALL.call(fetchPort!, undefined, REGISTRY_URL, init)
    nativePromise(pending)
    const checked = PROMISE_THEN.call(pending, value => nativeResponse(value)) as Promise<Response>
    const response = await Promise.race([checked, aborted])
    assertActive()
    if (RESPONSE_STATUS.call(response) !== 200) fail("response")
    const bytes: unknown = await Promise.race([RESPONSE_BYTES.call(response), aborted])
    assertActive()
    if (RESPONSE_STATUS.call(nativeResponse(response)) !== 200) fail("response")
    if (!bytes || typeof bytes !== "object" || utilTypes.isProxy(bytes) || Object.getPrototypeOf(bytes) !== ArrayBuffer.prototype
      || BUFFER_LENGTH.call(bytes) > LIMITS.responseBytes) fail("response")
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes as ArrayBuffer)
    const parsed = parseStrictConfigJson(text.endsWith("\n") ? text : `${text}\n`)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) fail("response")
    const name = Object.getOwnPropertyDescriptor(parsed, "name"), version = Object.getOwnPropertyDescriptor(parsed, "version")
    if (!name || !Object.hasOwn(name, "value") || name.value !== PACKAGE_NAME || !version || !Object.hasOwn(version, "value")) fail("response")
    const selectedVersion = normalizeHostLauncherVersion(version.value)
    assertActive()
    const checkedAt = timestamp(clock)
    assertActive()
    return Object.freeze({ source, version: selectedVersion, registryChecked: true, checkedAt })
  } catch (error) {
    assertActive()
    const reason = error && typeof error === "object" ? WEAK_GET.call(LOCAL_REASONS, error) as Reason | undefined : undefined
    fail(reason ?? "request")
  } finally {
    clearTimeout(timer)
    REMOVE_LISTENER.call(requestSignal, "abort", rejectAbort)
  }
}
