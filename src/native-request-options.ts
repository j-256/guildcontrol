import { types as utilTypes } from "node:util"
import { addAbortListener } from "node:events"
import type { RequestOptions } from "./types.js"

const LIMITS = Object.freeze({ signals: 1_024, references: 16_384, keys: 64 })
const SIGNAL_PROTOTYPE = AbortSignal.prototype
const SIGNAL_PARENT = Object.getPrototypeOf(SIGNAL_PROTOTYPE)
const SIGNAL_ROOT = Object.getPrototypeOf(SIGNAL_PARENT)
const ABORTED = Object.getOwnPropertyDescriptor(SIGNAL_PROTOTYPE, "aborted")!.get!
const ANY = AbortSignal.any.bind(AbortSignal)
const TIMEOUT = AbortSignal.timeout.bind(AbortSignal)
const ADD_LISTENER = EventTarget.prototype.addEventListener
const REMOVE_LISTENER = EventTarget.prototype.removeEventListener
const ADD_ABORT_LISTENER = addAbortListener
const CONTROLLER_ABORT = AbortController.prototype.abort
const NATIVE_CONTROLLER = AbortController
const NATIVE_WEAK_REF = WeakRef
const ABORT_ERROR = DOMException
const SET_ONABORT = Object.getOwnPropertyDescriptor(SIGNAL_PROTOTYPE, "onabort")!.set!
const SET_VALUES = Set.prototype.values
const SET_NEXT = Object.getPrototypeOf(SET_VALUES.call(new Set())).next as (this: SetIterator<unknown>) => IteratorResult<unknown>
const WEAK_DEREF = WeakRef.prototype.deref
const SIGNAL_PROTO_SHAPE = Object.getOwnPropertyDescriptors(SIGNAL_PROTOTYPE)
const PARENT_PROTO_SHAPE = Object.getOwnPropertyDescriptors(SIGNAL_PARENT)

type Kind = "undefined" | "boolean" | "number" | "map" | "set" | "weak-ref" | "reason"
interface NativeShape { fields: Map<symbol, Set<Kind>>; required: symbol[]; maps: Set<object>; sets: Set<object>; refs: Set<object>; sources: symbol; dependants: symbol; composite: symbol; aborted: symbol; events: symbol; listenerPrototype: object; listenerShape: PropertyDescriptorMap; listenerKeys: string[]; rootKeys: string[]; weak: (this: object) => boolean }
function fail(): never { throw new RangeError("Native cancellation options are invalid or unavailable") }
function nativeRefTarget(value: object): object | undefined { try { return WEAK_DEREF.call(value as WeakRef<object>) } catch { fail() } }
function setEntries(value: Set<unknown>, visit: (value: unknown) => void): void {
  const iterator = SET_VALUES.call(value)
  for (let count = 0; ; count++) {
    const next = SET_NEXT.call(iterator)
    if (next.done) return
    if (count >= LIMITS.references) fail()
    visit(next.value)
  }
}
function setKey(signal: AbortSignal): symbol {
  const keys = Reflect.ownKeys(signal).filter(key => utilTypes.isSet(Object.getOwnPropertyDescriptor(signal, key)?.value))
  if (keys.length !== 1 || typeof keys[0] !== "symbol") fail()
  return keys[0]
}
function samePrototypeShape(prototype: object, expected: PropertyDescriptorMap): boolean {
  const keys = Reflect.ownKeys(prototype)
  if (keys.length !== Reflect.ownKeys(expected).length) return false
  return keys.every(key => {
    const actual = Object.getOwnPropertyDescriptor(prototype, key)!, before = Reflect.getOwnPropertyDescriptor(expected, key)?.value as PropertyDescriptor | undefined
    return before !== undefined && actual.value === before.value && actual.get === before.get && actual.set === before.set && actual.writable === before.writable && actual.enumerable === before.enumerable && actual.configurable === before.configurable
  })
}
function learnNativeShape(): NativeShape {
  const source = new AbortController().signal
  const required = Reflect.ownKeys(source)
  if (required.some(key => typeof key !== "symbol")) fail()
  const composite = ANY([source])
  // Some Node runtimes link a composite to its sources when observation starts
  ADD_LISTENER.call(composite, "abort", () => undefined)
  const sources = setKey(composite), dependants = setKey(source)
  const compositeKeys = required.filter(key => Object.getOwnPropertyDescriptor(source, key)?.value === false && Object.getOwnPropertyDescriptor(composite, key)?.value === true)
  if (compositeKeys.length !== 1 || typeof compositeKeys[0] !== "symbol") fail()
  const eventful = new AbortController().signal
  ADD_LISTENER.call(eventful, "abort", () => undefined)
  SET_ONABORT.call(eventful, () => undefined)
  const timed = TIMEOUT(1)
  const nested = ANY([composite, timed])
  const cancelled = new AbortController(), reason = Symbol("native-reason-shape")
  cancelled.abort(reason)
  const reasonKey = Reflect.ownKeys(cancelled.signal).find(key => Object.getOwnPropertyDescriptor(cancelled.signal, key)?.value === reason)
  if (typeof reasonKey !== "symbol") fail()
  const abortedKeys = required.filter(key => Object.getOwnPropertyDescriptor(source, key)?.value === false && Object.getOwnPropertyDescriptor(cancelled.signal, key)?.value === true)
  if (abortedKeys.length !== 1 || typeof abortedKeys[0] !== "symbol") fail()
  const events = Reflect.ownKeys(eventful).find(key => {
    const value: unknown = Object.getOwnPropertyDescriptor(eventful, key)?.value
    return utilTypes.isMap(value) && Object.hasOwn(Map.prototype.get.call(value, "abort") ?? {}, "next")
  })
  if (typeof events !== "symbol") fail()
  const eventRoot = Map.prototype.get.call(Object.getOwnPropertyDescriptor(eventful, events)!.value, "abort") as { next: object }
  const listenerPrototype = Object.getPrototypeOf(eventRoot.next) as object
  const weak = Object.getOwnPropertyDescriptor(listenerPrototype, "weak")?.get
  if (!weak) fail()
  if (Object.keys(eventRoot).some(key => !["size", "next", "resistStopPropagation"].includes(key)) || Object.keys(eventRoot.next).some(key => !["next", "previous", "listener", "flags", "callback", "weakKeyRef"].includes(key))) fail()
  const shape: NativeShape = { fields: new Map(), required: required as symbol[], maps: new Set(), sets: new Set(), refs: new Set(), sources, dependants, composite: compositeKeys[0], aborted: abortedKeys[0], events, listenerPrototype, listenerShape: Object.getOwnPropertyDescriptors(listenerPrototype), listenerKeys: [...Object.keys(eventRoot.next), "weakKeyRef"], rootKeys: Object.keys(eventRoot), weak: weak as (this: object) => boolean }
  for (const signal of [source, composite, eventful, timed, nested, cancelled.signal]) for (const key of Reflect.ownKeys(signal)) {
    const descriptor = Object.getOwnPropertyDescriptor(signal, key)!
    if (typeof key !== "symbol" || !("value" in descriptor)) fail()
    const value = descriptor.value as unknown
    let kind: Kind
    if (key === reasonKey) kind = "reason"
    else if (value === undefined) kind = "undefined"
    else if (typeof value === "boolean") kind = "boolean"
    else if (typeof value === "number") kind = "number"
    else if (value && typeof value === "object") {
      const prototype = Object.getPrototypeOf(value) as object
      if (!Object.isFrozen(prototype) || Reflect.ownKeys(value).length !== 0) fail()
      if (utilTypes.isMap(value)) { kind = "map"; shape.maps.add(prototype) }
      else if (utilTypes.isSet(value)) { kind = "set"; shape.sets.add(prototype) }
      else { nativeRefTarget(value); kind = "weak-ref"; shape.refs.add(prototype) }
    } else fail()
    const kinds = shape.fields.get(key) ?? new Set<Kind>()
    kinds.add(kind); shape.fields.set(key, kinds)
  }
  for (const signal of [source, composite, nested]) for (const key of [sources, dependants]) {
    const value: unknown = Object.getOwnPropertyDescriptor(signal, key)?.value
    if (utilTypes.isSet(value)) setEntries(value as Set<unknown>, reference => {
      if (!reference || typeof reference !== "object") fail()
      const prototype = Object.getPrototypeOf(reference) as object
      if (!Object.isFrozen(prototype) || Reflect.ownKeys(reference).length !== 0) fail()
      nativeRefTarget(reference); shape.refs.add(prototype)
    })
  }
  return shape
}
// Native implementation symbols and frozen container prototypes are learned from pristine signals
const SHAPE = (() => { try { return learnNativeShape() } catch { return null } })()
function ownRecord(value: unknown, keys: readonly string[], prototype: object): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Object.getPrototypeOf(value) !== prototype) fail()
  const result = Object.create(null) as Record<string, unknown>
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !keys.includes(key)) fail()
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!("value" in descriptor) || !descriptor.writable || !descriptor.enumerable) fail()
    result[key] = descriptor.value
  }
  return result
}
function validateAbortListeners(signal: object, shape: NativeShape): void {
  const map: unknown = Object.getOwnPropertyDescriptor(signal, shape.events)?.value
  if (map === undefined) return
  const root: unknown = Map.prototype.get.call(map, "abort")
  if (root === undefined) return
  if (!samePrototypeShape(shape.listenerPrototype, shape.listenerShape)) fail()
  const head = ownRecord(root, shape.rootKeys, Object.prototype)
  if (!Number.isSafeInteger(head.size) || (head.size as number) < 0 || (head.size as number) > LIMITS.references || typeof head.resistStopPropagation !== "boolean" || !Object.hasOwn(head, "next")) fail()
  let current: unknown = head.next, previous: unknown = root, count = 0
  const seen = new Set<object>()
  while (current !== undefined) {
    if (++count > LIMITS.references) fail()
    const row = ownRecord(current, shape.listenerKeys, shape.listenerPrototype)
    if (seen.has(current as object) || row.previous !== previous || !Object.hasOwn(row, "next") || !Number.isSafeInteger(row.flags) || (row.flags as number) < 0 || typeof row.callback !== "function" && !row.callback) fail()
    seen.add(current as object)
    if (shape.weak.call(current as object)) {
      for (const key of ["listener", "callback", "weakKeyRef"]) {
        const ref = row[key]
        if (!ref || typeof ref !== "object" || utilTypes.isProxy(ref) || !shape.refs.has(Object.getPrototypeOf(ref)) || Reflect.ownKeys(ref).length !== 0) fail()
        nativeRefTarget(ref)
      }
    } else if (typeof row.callback !== "function" || !row.listener || typeof row.listener !== "object" && typeof row.listener !== "function") fail()
    previous = current; current = row.next
  }
  if (count !== head.size) fail()
}
function validateSignalGraph(root: AbortSignal, allowAborted = false): void {
  if (!SHAPE || Object.getPrototypeOf(SIGNAL_PROTOTYPE) !== SIGNAL_PARENT || Object.getPrototypeOf(SIGNAL_PARENT) !== SIGNAL_ROOT || !samePrototypeShape(SIGNAL_PROTOTYPE, SIGNAL_PROTO_SHAPE) || !samePrototypeShape(SIGNAL_PARENT, PARENT_PROTO_SHAPE)) fail()
  for (const key of SHAPE.fields.keys()) for (const prototype of [SIGNAL_PROTOTYPE, SIGNAL_PARENT, SIGNAL_ROOT]) if (prototype !== null && Object.getOwnPropertyDescriptor(prototype, key)) fail()
  const shape = SHAPE, seen = new Set<object>(), pending: object[] = [root]
  let references = 0
  function signalObject(value: unknown): asserts value is AbortSignal {
    if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Object.getPrototypeOf(value) !== SIGNAL_PROTOTYPE) fail()
  }
  function reference(value: unknown, relation?: "source" | "dependant"): void {
    if (++references > LIMITS.references || !value || typeof value !== "object" || utilTypes.isProxy(value) || !shape.refs.has(Object.getPrototypeOf(value)) || Reflect.ownKeys(value).length !== 0) fail()
    const target = nativeRefTarget(value)
    if (target === undefined) return
    signalObject(target)
    const composite = Object.getOwnPropertyDescriptor(target, shape.composite)
    if (!composite || !("value" in composite) || typeof composite.value !== "boolean" || relation === "source" && composite.value || relation === "dependant" && !composite.value) fail()
    pending.push(target)
  }
  while (pending.length) {
    const signal = pending.pop()!
    if (seen.has(signal)) continue
    signalObject(signal)
    if (seen.size >= LIMITS.signals) fail()
    seen.add(signal)
    const keys = Reflect.ownKeys(signal)
    if (keys.length > LIMITS.keys || shape.required.some(key => !Object.hasOwn(signal, key))) fail()
    for (const key of keys) {
      if (typeof key !== "symbol") fail()
      const kinds = shape.fields.get(key), descriptor = Object.getOwnPropertyDescriptor(signal, key)!
      if (!kinds || !("value" in descriptor) || !descriptor.enumerable || !descriptor.writable || !descriptor.configurable) fail()
      const value: unknown = descriptor.value
      if (kinds.has("reason")) continue
      if (value === undefined && kinds.has("undefined") || typeof value === "boolean" && kinds.has("boolean") || typeof value === "number" && kinds.has("number")) continue
      if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail()
      const prototype = Object.getPrototypeOf(value)
      if (Reflect.ownKeys(value).length !== 0) fail()
      if (kinds.has("map") && utilTypes.isMap(value) && shape.maps.has(prototype)) continue
      if (kinds.has("set") && utilTypes.isSet(value) && shape.sets.has(prototype)) {
        if (key !== shape.sources && key !== shape.dependants) fail()
        setEntries(value as Set<unknown>, entry => reference(entry, key === shape.sources ? "source" : "dependant"))
      } else if (kinds.has("weak-ref") && shape.refs.has(prototype)) reference(value)
      else fail()
    }
    validateAbortListeners(signal, shape)
  }
  // Refreshing a tampered composite must not dispatch caller abort listeners during capture
  if (!allowAborted && Object.getOwnPropertyDescriptor(root, shape.aborted)!.value) fail()
  if (!allowAborted && Object.getOwnPropertyDescriptor(root, shape.composite)!.value) {
    const sources = Object.getOwnPropertyDescriptor(root, shape.sources)?.value as Set<unknown> | undefined
    if (sources !== undefined) setEntries(sources, value => {
      const source = nativeRefTarget(value as object)
      if (source !== undefined && Object.getOwnPropertyDescriptor(source, shape.aborted)!.value) fail()
    })
  }
}
function observerOptions(): AddEventListenerOptions {
  const signal = new NATIVE_CONTROLLER().signal
  let observed: unknown
  Object.defineProperty(signal, "addEventListener", { value: (_type: unknown, _listener: unknown, options: unknown) => { observed = options } })
  ADD_ABORT_LISTENER(signal, () => undefined)
  if (!observed || typeof observed !== "object") fail()
  const keys = Reflect.ownKeys(observed), symbol = keys.find(key => typeof key === "symbol")
  if (keys.length !== 2 || symbol === undefined || Object.getOwnPropertyDescriptor(observed, "once")?.value !== true || Object.getOwnPropertyDescriptor(observed, symbol)?.value !== true) fail()
  const result = Object.create(null) as AddEventListenerOptions
  Object.defineProperty(result, "once", { value: false, enumerable: true })
  Object.defineProperty(result, symbol, { value: true, enumerable: true })
  return Object.freeze(result)
}
const OBSERVER_OPTIONS = (() => { try { return observerOptions() } catch { return null } })()
interface Bridge { source: WeakRef<AbortSignal>; roots: Set<WeakRef<AbortSignal>>; observer: () => void; closed: boolean }
const BRIDGES = new WeakMap<AbortSignal, Bridge>()
const CONTROLLERS = new WeakMap<AbortSignal, AbortController>()
const FINALIZER = new FinalizationRegistry<Bridge>(bridge => { try { prune(bridge); if (bridge.roots.size === 0) detach(bridge) } catch {} })
function prune(bridge: Bridge): void {
  for (const ref of bridge.roots) if (WEAK_DEREF.call(ref) === undefined) { bridge.roots.delete(ref); FINALIZER.unregister(ref) }
}
function detach(bridge: Bridge): void {
  bridge.closed = true
  const source = WEAK_DEREF.call(bridge.source)
  if (source !== undefined) {
    if (BRIDGES.get(source) === bridge) BRIDGES.delete(source)
    try { validateSignalGraph(source, true); REMOVE_LISTENER.call(source, "abort", bridge.observer) } catch {}
  }
}
function notify(bridge: Bridge): void {
  if (bridge.closed || !SHAPE) return
  const source = WEAK_DEREF.call(bridge.source)
  const aborted = source === undefined ? undefined : Object.getOwnPropertyDescriptor(source, SHAPE.aborted)
  if (!aborted || !("value" in aborted) || aborted.value !== true) return
  for (const ref of bridge.roots) {
    const signal = WEAK_DEREF.call(ref)
    if (signal !== undefined) {
      try { validateSignalGraph(signal); const controller = CONTROLLERS.get(signal); if (controller) CONTROLLER_ABORT.call(controller, new ABORT_ERROR("The operation was aborted", "AbortError")) } catch {}
    }
    FINALIZER.unregister(ref)
  }
  bridge.roots.clear(); detach(bridge)
}
function privateSignal(source: AbortSignal): AbortSignal {
  if (!OBSERVER_OPTIONS) fail()
  let bridge = BRIDGES.get(source)
  if (bridge) prune(bridge)
  if (!bridge || bridge.closed) {
    const created: Bridge = { source: new NATIVE_WEAK_REF(source), roots: new Set(), observer: () => notify(created), closed: false }
    ADD_LISTENER.call(source, "abort", created.observer, OBSERVER_OPTIONS)
    BRIDGES.set(source, created); bridge = created
  }
  if (bridge.roots.size >= LIMITS.signals) fail()
  const controller = new NATIVE_CONTROLLER(), signal = controller.signal, reference = new NATIVE_WEAK_REF(signal)
  CONTROLLERS.set(signal, controller); bridge.roots.add(reference); FINALIZER.register(signal, bridge, reference)
  return signal
}
export function captureNativeRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  try {
    if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail()
    const prototype = Object.getPrototypeOf(value), keys = Reflect.ownKeys(value)
    if (prototype !== Object.prototype && prototype !== null || keys.some(key => key !== "signal")) fail()
    const descriptor = Object.getOwnPropertyDescriptor(value, "signal")
    if (!descriptor) return Object.freeze({})
    if (!("value" in descriptor) || !descriptor.enumerable) fail()
    if (descriptor.value === undefined) return Object.freeze({})
    const signal = descriptor.value as AbortSignal
    validateSignalGraph(signal)
    if (ABORTED.call(signal)) fail()
    return Object.freeze({ signal: privateSignal(signal) })
  } catch { fail() }
}
