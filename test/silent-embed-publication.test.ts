import assert from "node:assert/strict"
import test from "node:test"
import { hasSilentEmbedDeliverySelection, captureSilentEmbedPublicationData, captureSilentEmbedPublicationValue, captureSilentEmbedPublicationRequestOptions, canonicalSilentEmbedPublicationId } from "../src/silent-embed-publication.js"

test("silent delivery classifies own presence without treating invalid-present values as omission", () => {
  assert.equal(hasSilentEmbedDeliverySelection({}), false)
  assert.equal(hasSilentEmbedDeliverySelection(Object.create(null)), false)
  for (const delivery of ["silent", undefined, null, false, 4096, "normal", {}]) assert.equal(hasSilentEmbedDeliverySelection({ delivery }), true)
  assert.equal(hasSilentEmbedDeliverySelection(Object.defineProperty({}, "delivery", { value: "silent" })), true)
})
test("silent delivery selection refuses inherited, accessor and proxy fields without unrelated reads", () => {
  let calls = 0
  const getter = Object.defineProperty({}, "delivery", { get() { calls++; return "silent" } })
  const proxy = new Proxy({}, { getPrototypeOf() { calls++; throw Error("private") } })
  for (const input of [getter, proxy, Object.create({ delivery: "silent" }), Object.create(new Proxy({}, { has() { calls++; return false } })), null, []]) assert.throws(() => hasSilentEmbedDeliverySelection(input))
  const unrelated = Object.defineProperty({}, "other", { get() { calls++; throw Error("private") } })
  assert.equal(hasSilentEmbedDeliverySelection(unrelated), false)
  assert.equal(calls, 0)
})
test("silent captures own data with copied bounded values and distinct mutable/frozen forms", () => {
  const original = { nested: { users: ["100000000000000001"] } }
  const data = captureSilentEmbedPublicationData(original), value = captureSilentEmbedPublicationValue(original)
  original.nested.users[0] = "changed"
  assert.equal(value.nested.users[0], "100000000000000001"); assert.ok(Object.isFrozen(value.nested.users))
  data.nested.users[0] = "owned"; assert.equal(data.nested.users[0], "owned")
  assert.equal(Object.hasOwn(captureSilentEmbedPublicationValue({}), "delivery"), false)
  assert.throws(() => captureSilentEmbedPublicationValue({ delivery: undefined }))
})
test("silent capture refuses unsafe graphs and inherited serialization hooks with zero callbacks", () => {
  let calls = 0
  const accessor = Object.defineProperty({}, "content", { enumerable: true, get() { calls++; return "private" } })
  const cycle: Record<string, unknown> = {}; cycle.self = cycle
  for (const value of [accessor, cycle, new Array(2), new Proxy({}, { ownKeys() { calls++; return [] } }), { value: "\ud800" }, { value: Infinity }, { value: -0 }, { value: new Date() }, { toJSON() { calls++; return {} } }]) assert.throws(() => captureSilentEmbedPublicationValue(value))
  for (const prototype of [Object.prototype, Array.prototype]) {
    Object.defineProperty(prototype, "toJSON", { configurable: true, get() { calls++; throw Error("private") } })
    try { assert.throws(() => captureSilentEmbedPublicationData({ value: [] })) }
    finally { Reflect.deleteProperty(prototype, "toJSON") }
  }
  assert.equal(calls, 0)
})
test("silent canonical IDs and native options never coerce or invoke hostile metadata", () => {
  let calls = 0
  assert.equal(canonicalSilentEmbedPublicationId("18446744073709551615"), "18446744073709551615")
  for (const value of ["0", "01", "18446744073709551616", 1, { toString() { calls++; return "1" } }]) assert.throws(() => canonicalSilentEmbedPublicationId(value))
  const controller = new AbortController(), options = captureSilentEmbedPublicationRequestOptions({ signal: controller.signal })
  assert.notEqual(options.signal, controller.signal); assert.ok(options.signal instanceof AbortSignal); assert.ok(Object.isFrozen(options))
  controller.abort(); assert.equal(options.signal.aborted, true)
  for (const value of [{ body: {} }, { signal: {} }, Object.create({ get signal() { calls++; return controller.signal } }), Object.defineProperty({}, "signal", { enumerable: true, get() { calls++; return controller.signal } })]) assert.throws(() => captureSilentEmbedPublicationRequestOptions(value as never))
  assert.equal(calls, 0)
})

test("silent presence refuses inherited serialization hooks before legacy fallback", () => {
  let calls = 0
  for (const prototype of [Object.prototype, Array.prototype]) {
    Object.defineProperty(prototype, "toJSON", { configurable: true, get() { calls++; throw Error("private") } })
    try { assert.throws(() => hasSilentEmbedDeliverySelection({})) }
    finally { Reflect.deleteProperty(prototype, "toJSON") }
  }
  assert.equal(calls, 0)
})
test("silent generic capture bounds complete authority inventories and refuses overflow without truncation", () => {
  assert.equal(captureSilentEmbedPublicationValue(Array(1000).fill(0)).length, 1000)
  assert.throws(() => captureSilentEmbedPublicationValue(Array(1001).fill(0)))
  assert.throws(() => captureSilentEmbedPublicationValue(Object.fromEntries(Array.from({ length: 129 }, (_, index) => [`key${index}`, 0]))))
  let nested: unknown = 0; for (let index = 0; index < 20; index++) nested = { value: nested }
  assert.throws(() => captureSilentEmbedPublicationValue(nested))
  assert.throws(() => captureSilentEmbedPublicationValue("x".repeat(8388609)))
})
