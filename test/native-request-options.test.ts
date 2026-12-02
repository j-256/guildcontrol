import assert from "node:assert/strict"
import test from "node:test"
import { types } from "node:util"
import { getEventListeners } from "node:events"

import { captureNativeRequestOptions } from "../src/native-request-options.js"
import { captureStageParticipantRequestOptions } from "../src/stage-participant.js"
import { captureAbsoluteTimeoutRequestOptions } from "../src/absolute-timeout.js"
import { DiscordClient } from "../src/discord-client.js"

function nativeSet(signal: AbortSignal): { key: symbol; value: Set<WeakRef<AbortSignal>> } {
  const key = Reflect.ownKeys(signal).find(key => typeof key === "symbol" && types.isSet(Object.getOwnPropertyDescriptor(signal, key)?.value))
  assert.equal(typeof key, "symbol")
  return { key: key as symbol, value: Object.getOwnPropertyDescriptor(signal, key!)!.value }
}
function hostile(mode: string, callback: () => void): { signal: AbortSignal; restore: () => void } {
  const controller = new AbortController(), composite = AbortSignal.any([controller.signal])
  composite.addEventListener("abort", () => undefined)
  const source = mode.startsWith("source-") ? composite : controller.signal
  const { key, value } = nativeSet(source)
  const first = Set.prototype.values.call(value).next().value as WeakRef<AbortSignal>
  const originals = [...new Set<object>([controller.signal, composite, value, first])].map(object => ({ object, prototype: Object.getPrototypeOf(object), descriptors: Object.getOwnPropertyDescriptors(object) }))
  const entries = Array.from(Set.prototype.values.call(value))
  if (mode === "plain-add") Object.defineProperty(source, key, { value: { add: callback } })
  if (mode === "getter-add") Object.defineProperty(source, key, { value: Object.defineProperty({}, "add", { get() { callback(); return () => undefined } }) })
  if (mode === "function-add") Object.defineProperty(source, key, { value: Object.assign(() => undefined, { add: callback }) })
  if (mode === "set-own-add") Object.defineProperty(value, "add", { configurable: true, value: callback })
  if (mode === "set-getter-add") Object.defineProperty(value, "add", { configurable: true, get() { callback(); return () => undefined } })
  if (mode === "set-prototype") Object.setPrototypeOf(value, { add: callback })
  if (mode === "set-proxy") Object.defineProperty(source, key, { value: new Proxy(value, { get() { callback(); return () => undefined } }) })
  if (mode === "source-iterator") Object.defineProperty(value, Symbol.iterator, { configurable: true, value() { callback(); return Set.prototype.values.call(value) } })
  if (mode === "source-getter-iterator") Object.defineProperty(value, Symbol.iterator, { configurable: true, get() { callback(); return () => Set.prototype.values.call(value) } })
  if (mode === "source-deref") Object.defineProperty(first, "deref", { configurable: true, value() { callback(); return controller.signal } })
  if (mode === "source-deref-getter") Object.defineProperty(first, "deref", { configurable: true, get() { callback(); return () => controller.signal } })
  if (mode === "source-deref-prototype") Object.setPrototypeOf(first, { deref() { callback(); return controller.signal } })
  if (mode === "source-plain-ref") { Set.prototype.clear.call(value); Set.prototype.add.call(value, { deref() { callback(); return controller.signal } }) }
  if (mode === "source-already-aborted") {
    const cancelled = new AbortController(); cancelled.abort()
    const NativeReference = Object.getPrototypeOf(first).constructor as new (value: AbortSignal) => WeakRef<AbortSignal>
    composite.addEventListener("abort", callback)
    Set.prototype.clear.call(value); Set.prototype.add.call(value, new NativeReference(cancelled.signal))
  }
  return { signal: source, restore() {
    for (const { object, prototype, descriptors } of originals) {
      Object.setPrototypeOf(object, prototype)
      for (const key of Reflect.ownKeys(object)) if (!Object.hasOwn(descriptors, key)) Reflect.deleteProperty(object, key)
      Object.defineProperties(object, descriptors)
    }
    Set.prototype.clear.call(value)
    for (const entry of entries) Set.prototype.add.call(value, entry)
  } }
}
const MODES = ["plain-add", "getter-add", "function-add", "set-own-add", "set-getter-add", "set-prototype", "set-proxy", "source-iterator", "source-getter-iterator", "source-deref", "source-deref-getter", "source-deref-prototype", "source-plain-ref", "source-already-aborted"]

test("native options retain clean fresh eventful composite SDK and timeout cancellation", async () => {
  for (const mode of ["fresh", "eventful", "composite", "sdk"]) {
    const controller = new AbortController()
    let originalEvents = 0
    let signal = controller.signal
    if (mode === "eventful") { signal.addEventListener("abort", () => { originalEvents++ }); signal.onabort = () => { originalEvents++ } }
    if (mode === "composite") signal = AbortSignal.any([AbortSignal.any([signal]), new AbortController().signal])
    if (mode === "sdk") signal = new Request("https://native-options.invalid", { signal }).signal
    const options = captureNativeRequestOptions({ signal })
    assert.notEqual(options.signal, signal); assert.equal(Object.isFrozen(options), true); assert.equal(Object.isFrozen(options.signal), false)
    assert.equal(originalEvents, 0)
    controller.abort()
    assert.equal(Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!.call(options.signal), true)
    assert.equal(originalEvents, mode === "eventful" ? 2 : 0)
  }
  const options = captureNativeRequestOptions({ signal: AbortSignal.timeout(20) })
  await new Promise(resolve => setTimeout(resolve, 35))
  assert.equal(Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!.call(options.signal), true)
  const reused = new AbortController(), cancelledSibling = new AbortController()
  const oldRequest = AbortSignal.any([reused.signal, cancelledSibling.signal])
  cancelledSibling.abort()
  assert.equal(oldRequest.aborted, true)
  const reusedOptions = captureNativeRequestOptions({ signal: reused.signal })
  reused.abort()
  assert.equal(Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!.call(reusedOptions.signal), true)
})

test("all domain wrappers reject altered native containers and references before callbacks", () => {
  for (const capture of [captureNativeRequestOptions, captureStageParticipantRequestOptions, captureAbsoluteTimeoutRequestOptions]) for (const mode of MODES) {
    let callbacks = 0
    const fixture = hostile(mode, () => { callbacks++ })
    try { assert.throws(() => capture({ signal: fixture.signal }), RangeError, mode); assert.equal(callbacks, 0, mode) } finally { fixture.restore() }
  }
})

test("Stage transport refuses native container mutations before GET or PATCH HTTP", async () => {
  const saved = globalThis.fetch
  let globalCalls = 0
  globalThis.fetch = async () => { globalCalls++; throw new Error("Unexpected global network") }
  try {
    for (const mode of MODES) for (const method of ["GET", "PATCH"]) {
      let callbacks = 0, calls = 0
      const fixture = hostile(mode, () => { callbacks++ }), signal = fixture.signal
      const client = new DiscordClient({ token: "offline-placeholder", apiBaseUrl: "https://native-options.invalid/api/v10", fetchImplementation: async () => { calls++; return method === "GET" ? Response.json({}) : new Response(null, { status: 204 }) } })
      try {
        await assert.rejects(method === "GET" ? client.getStageParticipantVoiceState("100", "300", { signal }) : client.setStageParticipantSuppressed("100", "300", { channelId: "200", suppressed: false }, { signal }))
        assert.equal(callbacks, 0, mode); assert.equal(calls, 0, mode)
      } finally { fixture.restore() }
    }
    assert.equal(globalCalls, 0)
  } finally { globalThis.fetch = saved }
})

test("native signal prototype-chain pollution refuses before optional internal lookup callbacks", () => {
  const signal = new AbortController().signal
  const parent = Object.getPrototypeOf(AbortSignal.prototype), before = Object.getPrototypeOf(parent)
  let callbacks = 0
  try {
    Object.setPrototypeOf(parent, new Proxy(before, { get() { callbacks++; return undefined } }))
    assert.throws(() => captureNativeRequestOptions({ signal }), RangeError)
    assert.equal(callbacks, 0)
  } finally { Object.setPrototypeOf(parent, before) }
  const timed = AbortSignal.timeout(100)
  const optional = Reflect.ownKeys(timed).find(key => !Object.hasOwn(signal, key))!
  assert.equal(typeof optional, "symbol")
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, optional)
  try {
    Object.defineProperty(Object.prototype, optional, { configurable: true, get() { callbacks++; return false } })
    assert.throws(() => captureNativeRequestOptions({ signal }), RangeError)
    assert.equal(callbacks, 0)
  } finally {
    if (previous) Object.defineProperty(Object.prototype, optional, previous)
    else Reflect.deleteProperty(Object.prototype, optional)
  }
})


test("later original container and prior returned-signal changes cannot reach fresh private legacy reads", async () => {
  for (const mode of ["original-add", "original-ref", "prior-output"]) for (const method of ["GET", "PATCH"]) {
    const controller = new AbortController()
    let original = controller.signal
    if (mode === "original-ref") original = AbortSignal.any([original])
    const first = captureNativeRequestOptions({ signal: original })
    let target: object, key: PropertyKey
    if (mode === "prior-output") {
      const child = AbortSignal.any([first.signal!])
      const reference = Set.prototype.values.call(nativeSet(child).value).next().value as WeakRef<AbortSignal>
      const leaked = WeakRef.prototype.deref.call(reference)!
      AbortSignal.any([leaked]).addEventListener("abort", () => undefined)
      target = nativeSet(leaked).value; key = "add"
    } else if (mode === "original-ref") {
      target = Set.prototype.values.call(nativeSet(original).value).next().value as object; key = "deref"
    } else {
      AbortSignal.any([original]).addEventListener("abort", () => undefined)
      target = nativeSet(original).value; key = "add"
    }
    const options = mode === "prior-output" ? captureNativeRequestOptions({ signal: original }) : first
    const previous = Object.getOwnPropertyDescriptor(target, key)
    const old = key === "deref" ? WeakRef.prototype.deref : Set.prototype.add
    let callbacks = 0, calls = 0
    const restore = () => { if (previous) Object.defineProperty(target, key, previous); else Reflect.deleteProperty(target, key) }
    Object.defineProperty(target, key, { configurable: true, value: function(this: object, ...args: unknown[]) { callbacks++; return Reflect.apply(old, this, args) } })
    const client = new DiscordClient({ token: "offline-placeholder", apiBaseUrl: "https://native-options.invalid/api/v10", maxRetries: 0, fetchImplementation: async () => { calls++; restore(); return Response.json({}) } })
    try {
      if (method === "GET") await client.getCurrentApplication(options)
      else await client.modifyGuildMemberTimeout("100", "300", { communicationDisabledUntil: new Date(Date.now() + 60_000).toISOString() }, "local", options)
      assert.equal(callbacks, 0, mode); assert.equal(calls, 1, mode)
    } finally { restore() }
    controller.abort()
    assert.equal(options.signal!.aborted, true)
  }
})

test("one original observer serves fresh isolated captures and ignores false abort notifications", () => {
  const controller = new AbortController()
  controller.signal.addEventListener("abort", event => event.stopImmediatePropagation())
  const count = getEventListeners(controller.signal, "abort").length
  const options = Array.from({ length: 20 }, () => captureNativeRequestOptions({ signal: controller.signal }))
  assert.equal(getEventListeners(controller.signal, "abort").length, count + 1)
  assert.equal(new Set(options.map(value => value.signal)).size, options.length)
  controller.signal.dispatchEvent(new Event("abort"))
  assert.equal(options.some(value => value.signal!.aborted), false)
  controller.abort(new Error("private-reason"))
  assert.equal(options.every(value => value.signal!.aborted), true)
  for (const value of options) { assert.equal(value.signal!.reason.name, "AbortError"); assert.doesNotMatch(String(value.signal!.reason), /private-reason/u) }
})

test("native abort listener records are checked before attaching the owned bridge", () => {
  for (const mode of ["root-next", "root-size", "root-resist", "same-getter", "same-function", "listener-next"]) {
    const controller = new AbortController()
    controller.signal.addEventListener("abort", () => undefined)
    const map = Reflect.ownKeys(controller.signal).map(key => Object.getOwnPropertyDescriptor(controller.signal, key)?.value).find(value => types.isMap(value) && Map.prototype.has.call(value, "abort"))
    const root = Map.prototype.get.call(map, "abort") as { next: object }
    const target = mode.startsWith("root-") ? root : root.next
    const key = mode === "root-next" || mode === "listener-next" ? "next" : mode === "root-size" ? "size" : mode === "root-resist" ? "resistStopPropagation" : "same"
    const previous = Object.getOwnPropertyDescriptor(target, key)
    let callbacks = 0
    Object.defineProperty(target, key, mode === "same-function" ? { configurable: true, value() { callbacks++; return false } } : { configurable: true, get() { callbacks++; return previous?.value } })
    try { assert.throws(() => captureNativeRequestOptions({ signal: controller.signal }), RangeError); assert.equal(callbacks, 0, mode) }
    finally { if (previous) Object.defineProperty(target, key, previous); else Reflect.deleteProperty(target, key) }
  }
})

test("idle composite observers are eventually released when private captures are collected", async context => {
  const gc = (globalThis as unknown as { gc?: () => void }).gc
  if (!gc) { context.skip("Explicit GC probe runs separately"); return }
  const controller = new AbortController(), composite = AbortSignal.any([controller.signal])
  const makePrivate = () => { captureNativeRequestOptions({ signal: composite }) }
  makePrivate()
  assert.equal(getEventListeners(composite, "abort").length, 1)
  for (let attempt = 0; attempt < 60 && getEventListeners(composite, "abort").length; attempt++) { await new Promise(resolve => setTimeout(resolve, 5)); gc() }
  assert.equal(getEventListeners(composite, "abort").length, 0)
  const next = captureNativeRequestOptions({ signal: composite })
  controller.abort()
  assert.equal(next.signal!.aborted, true)
})
