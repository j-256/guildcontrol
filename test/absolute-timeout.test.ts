import assert from "node:assert/strict"
import test from "node:test"

import { ADMINISTRATION_LIMITS } from "../src/constants.js"
import { exactIsoTimestampInstant, normalizeExactIsoTimestamp, EXACT_ISO_TIMESTAMP_LIMITS } from "../src/exact-iso-timestamp.js"
import { ABSOLUTE_TIMEOUT_LIMITS, normalizeAbsoluteTimeoutTimestamp, absoluteTimeoutInstant, assertAbsoluteTimeoutDeadline, assertAbsoluteTimeoutDispatchDeadline, captureAbsoluteTimeoutData, captureAbsoluteTimeoutValue, captureAbsoluteTimeoutRequestOptions, hasAbsoluteTimeoutSelection } from "../src/absolute-timeout.js"

test("shared scalar extraction preserves absolute wrapper values grammar and precision", () => {
  assert.equal(EXACT_ISO_TIMESTAMP_LIMITS.minimumCharacters, ABSOLUTE_TIMEOUT_LIMITS.timestampMinimumCharacters)
  assert.equal(EXACT_ISO_TIMESTAMP_LIMITS.maximumCharacters, ABSOLUTE_TIMEOUT_LIMITS.timestampCharacters)
  for (const value of ["0001-01-01T00:00:00Z", "1969-12-31T23:59:59.999999999Z", "2026-11-17T14:34:56.123456789+02:00", "9999-12-31T23:59:59.999999999Z"]) {
    assert.equal(normalizeExactIsoTimestamp(value), normalizeAbsoluteTimeoutTimestamp(value))
    assert.equal(exactIsoTimestampInstant(value), absoluteTimeoutInstant(value))
  }
  for (const value of ["2026-02-31T00:00:00Z", "2026-01-01T00:00:00.1234567890Z", "0001-01-01T00:00:00+00:01", null]) {
    assert.throws(() => normalizeExactIsoTimestamp(value), RangeError)
    assert.throws(() => normalizeAbsoluteTimeoutTimestamp(value), RangeError)
  }
})

test("absolute timestamps normalize offsets and zero tails while preserving nanoseconds", () => {
  for (const [input, expected] of [
    ["2026-11-17T12:34:56Z", "2026-11-17T12:34:56.000Z"],
    ["2026-11-17T14:34:56.123456789+02:00", "2026-11-17T12:34:56.123456789Z"],
    ["2026-11-17T10:34:56.120000000-02:00", "2026-11-17T12:34:56.120Z"],
    ["2026-11-17T12:34:56.123400000Z", "2026-11-17T12:34:56.1234Z"],
    ["1969-12-31T23:59:59.999999999Z", "1969-12-31T23:59:59.999999999Z"],
    ["0001-01-01T00:00:00Z", "0001-01-01T00:00:00.000Z"],
    ["9999-12-31T23:59:59.999999999Z", "9999-12-31T23:59:59.999999999Z"],
  ]) assert.equal(normalizeAbsoluteTimeoutTimestamp(input), expected)
  assert.equal(absoluteTimeoutInstant("1970-01-01T00:00:00Z"), 0n)
  assert.equal(absoluteTimeoutInstant("1969-12-31T23:59:59.999999999Z"), -1n)
  assert.equal(absoluteTimeoutInstant("2026-11-17T14:34:56.123456789+02:00"), absoluteTimeoutInstant("2026-11-17T12:34:56.123456789Z"))
  assert.equal(absoluteTimeoutInstant("2026-11-17T12:34:56.123456789Z") - absoluteTimeoutInstant("2026-11-17T12:34:56.123456788Z"), 1n)
})

test("absolute timestamp calendar and offset grammar refuses impossible or unverifiable observations", () => {
  for (const input of [null, undefined, 0, new String("2026-01-01T00:00:00Z"), "2026-02-29T00:00:00Z", "1900-02-29T00:00:00Z", "2026-04-31T00:00:00Z", "2026-01-01T24:00:00Z", "2026-01-01T00:60:00Z", "2026-01-01T00:00:60Z", "2026-01-01T00:00:00", "2026-01-01T00:00Z", "2026-01-01T00:00:00z", "2026-01-01T00:00:00+24:00", "2026-01-01T00:00:00+00:60", "2026-01-01T00:00:00.1234567890Z", "2026-01-01T00:00:00.Z", "0000-01-01T00:00:00Z", "+010000-01-01T00:00:00Z", "0001-01-01T00:00:00+00:01", "9999-12-31T23:59:59-00:01", " 2026-01-01T00:00:00Z"]) assert.throws(() => normalizeAbsoluteTimeoutTimestamp(input), RangeError)
  assert.equal(normalizeAbsoluteTimeoutTimestamp("2000-02-29T23:59:59.000000001-00:01"), "2000-03-01T00:00:59.000000001Z")
  assert.equal(normalizeAbsoluteTimeoutTimestamp("2024-03-01T00:00:00+23:59"), "2024-02-29T00:01:00.000Z")
})

test("all fraction widths remain lossless and Gregorian era arithmetic agrees with independent millisecond observations", () => {
  for (let digits = 0; digits <= 9; digits++) {
    const fraction = "123456789".slice(0, digits)
    const input = `2026-01-01T00:00:00${fraction ? "." + fraction : ""}Z`
    assert.equal(absoluteTimeoutInstant(input) - absoluteTimeoutInstant("2026-01-01T00:00:00Z"), BigInt(fraction.padEnd(9, "0")))
    assert.equal(absoluteTimeoutInstant(normalizeAbsoluteTimeoutTimestamp(input)), absoluteTimeoutInstant(input))
  }
  for (const year of [1, 99, 100, 400, 1600, 1900, 1969, 1970, 2000, 2024, 9999]) for (const month of [1, 2, 3, 12]) for (const day of [1, 28]) for (const offset of ["Z", "+23:59", "-23:59", "+05:30", "-05:45"]) {
    const prefix = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T00:00:00`
    const reference = Date.parse(`${prefix}.123${offset}`)
    const input = `${prefix}.123456789${offset}`
    if (new Date(reference).getUTCFullYear() < 1) { assert.throws(() => absoluteTimeoutInstant(input), RangeError); continue }
    assert.equal(absoluteTimeoutInstant(input), BigInt(reference) * 1_000_000n + 456_789n, input)
    assert.equal(absoluteTimeoutInstant(normalizeAbsoluteTimeoutTimestamp(input)), absoluteTimeoutInstant(input))
  }
  assert.notEqual(absoluteTimeoutInstant("2026-01-01T00:00:00.123000001Z"), absoluteTimeoutInstant("2026-01-01T00:00:00.123000002Z"))
  assert.equal(Date.parse("2026-01-01T00:00:00.123000001Z"), Date.parse("2026-01-01T00:00:00.123000002Z"))
})

test("deadlines enforce canonical future instants and the exact conservative horizon without rounding", () => {
  const now = Date.parse("2026-11-17T00:00:00Z")
  const horizon = ADMINISTRATION_LIMITS.timeoutMinutes * 60_000
  assertAbsoluteTimeoutDeadline("2026-11-17T00:00:00.000000001Z", now)
  assertAbsoluteTimeoutDeadline(new Date(now + horizon).toISOString(), now)
  for (const [value, clock] of [["2026-11-17T00:00:00.000Z", now], ["2026-11-16T23:59:59.999999999Z", now], ["2026-11-17T00:00:01Z", now], ["2026-11-17T01:00:01.000+01:00", now], [new Date(now + horizon).toISOString().replace(".000Z", ".000000001Z"), now], ["2026-11-17T00:00:01.000Z", NaN], ["2026-11-17T00:00:01.000Z", now + 0.5]]) assert.throws(() => assertAbsoluteTimeoutDeadline(value, clock as number), RangeError)
})

test("dispatch deadline uses the module-pinned native clock and rejects elapsed or remote deadlines", () => {
  const now = Date.now()
  const original = Date.now
  let callbacks = 0
  Date.now = () => { callbacks++; return 0 }
  try {
    assertAbsoluteTimeoutDispatchDeadline(new Date(now + 60_000).toISOString())
    assert.throws(() => assertAbsoluteTimeoutDispatchDeadline(new Date(now - 1_000).toISOString()), RangeError)
    assert.throws(() => assertAbsoluteTimeoutDispatchDeadline(new Date(now + (ADMINISTRATION_LIMITS.timeoutMinutes + 1) * 60_000).toISOString()), RangeError)
    assert.equal(callbacks, 0)
  } finally { Date.now = original }
})

test("absolute request and provider snapshots close own graphs and never execute callbacks", () => {
  const input = { nested: [{ value: "Exact\u0301" }] }
  const captured = captureAbsoluteTimeoutValue(input)
  input.nested[0]!.value = "Changed"
  assert.equal(captured.nested[0]!.value, "Exact\u0301")
  assert.equal(Object.isFrozen(captured.nested), true)
  let callbacks = 0
  const cycle: Record<string, unknown> = {}; cycle.self = cycle
  for (const raw of [new Proxy({}, { ownKeys() { callbacks++; return [] } }), Object.defineProperty({}, "x", { get() { callbacks++; return 1 }, enumerable: true }), { toJSON() { callbacks++; return {} } }, Object.create({ x: 1 }), cycle, [,,], { x: undefined }, { x: 1n }, { x: Infinity }, { x: "\uD800" }, Object.defineProperty({}, "hidden", { value: 1 })]) assert.throws(() => captureAbsoluteTimeoutData(raw), RangeError)
  assert.equal(callbacks, 0)
})

test("closed graph limits bound exact UTF8 bytes dense rows keys depth and aggregate nodes", () => {
  const base = { text: "" }
  const overhead = Buffer.byteLength(JSON.stringify(base), "utf8")
  assert.equal(captureAbsoluteTimeoutData({ text: "x".repeat(ABSOLUTE_TIMEOUT_LIMITS.bytes - overhead) }).text.length, ABSOLUTE_TIMEOUT_LIMITS.bytes - overhead)
  assert.throws(() => captureAbsoluteTimeoutData({ text: "x".repeat(ABSOLUTE_TIMEOUT_LIMITS.bytes - overhead + 1) }), RangeError)
  assert.throws(() => captureAbsoluteTimeoutData({ text: "\uD83D\uDE00".repeat(ABSOLUTE_TIMEOUT_LIMITS.bytes / 4) }), RangeError)
  const keys = Object.fromEntries(Array.from({ length: ABSOLUTE_TIMEOUT_LIMITS.keys }, (_, index) => [String(index), null]))
  assert.deepEqual(captureAbsoluteTimeoutData(keys), keys)
  assert.throws(() => captureAbsoluteTimeoutData({ ...keys, additional: null }), RangeError)
  assert.equal(captureAbsoluteTimeoutData(Array(ABSOLUTE_TIMEOUT_LIMITS.array).fill(null)).length, ABSOLUTE_TIMEOUT_LIMITS.array)
  assert.throws(() => captureAbsoluteTimeoutData(Array(ABSOLUTE_TIMEOUT_LIMITS.array + 1).fill(null)), RangeError)
  let deep: unknown = null
  for (let depth = 0; depth < ABSOLUTE_TIMEOUT_LIMITS.depth; depth++) deep = { nested: deep }
  captureAbsoluteTimeoutData(deep)
  assert.throws(() => captureAbsoluteTimeoutData({ nested: deep }), RangeError)
  const nodes = [...Array.from({ length: 16 }, () => Array(1_000).fill(null)), Array(366).fill(null)]
  captureAbsoluteTimeoutData(nodes)
  nodes[16]!.push(null)
  assert.throws(() => captureAbsoluteTimeoutData(nodes), RangeError)
})

test("selection detection refuses inherited accessor and Proxy selectors without ignoring explicit invalid values", () => {
  assert.equal(hasAbsoluteTimeoutSelection({ action: "timeout", durationMinutes: 1 }), false)
  assert.equal(hasAbsoluteTimeoutSelection({ timeoutUntil: null }), true)
  assert.equal(hasAbsoluteTimeoutSelection({ timeoutUntil: undefined }), true)
  let callbacks = 0
  for (const value of [Object.create({ timeoutUntil: "2026-01-01T00:00:00Z" }), Object.create(Object.defineProperty({}, "timeoutUntil", { get() { callbacks++; return "x" } })), Object.defineProperty({}, "timeoutUntil", { value: "x" }), Object.defineProperty({}, "timeoutUntil", { get() { callbacks++; return "x" }, enumerable: true }), new Proxy({}, { getOwnPropertyDescriptor() { callbacks++; return undefined } }), Object.create(new Proxy({}, { getOwnPropertyDescriptor() { callbacks++; return undefined } }))]) assert.throws(() => hasAbsoluteTimeoutSelection(value), RangeError)
  assert.equal(callbacks, 0)
})

test("absolute options privately preserve cancellation and freeze the outer graph without caller hooks", () => {
  const controller = new AbortController()
  const input = { signal: controller.signal }
  const captured = captureAbsoluteTimeoutRequestOptions(input)
  assert.notEqual(captured.signal, controller.signal)
  assert.equal(Object.isFrozen(captured), true)
  assert.equal(Object.isFrozen(captured.signal), false)
  assert.equal(Reflect.set(captured, "signal", new AbortController().signal), false)
  input.signal = new AbortController().signal
  let callbacks = 0
  Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } })
  controller.abort(new Error("private-reason"))
  assert.equal(Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!.call(captured.signal), true)
  for (const value of [Object.defineProperty({}, "signal", { get() { callbacks++; return undefined }, enumerable: true }), new Proxy({}, { ownKeys() { callbacks++; return [] } }), { extra: true }, { signal: controller.signal }]) assert.throws(() => captureAbsoluteTimeoutRequestOptions(value as never), RangeError)
  const hostile = new AbortController().signal
  Object.setPrototypeOf(hostile, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
  assert.throws(() => captureAbsoluteTimeoutRequestOptions({ signal: hostile }), RangeError)
  const proxyInternal = new AbortController().signal
  Object.defineProperty(proxyInternal, Symbol("private-internal"), { value: new Proxy(() => undefined, { get() { callbacks++; return undefined } }) })
  assert.throws(() => captureAbsoluteTimeoutRequestOptions({ signal: proxyInternal }), RangeError)
  const alreadyAborted = new AbortController(); alreadyAborted.abort(new Error("private-abort-marker"))
  assert.throws(() => captureAbsoluteTimeoutRequestOptions({ signal: alreadyAborted.signal }), error => {
    assert(error instanceof RangeError); assert.equal(error.cause, undefined); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-abort-marker/u); return true
  })
  assert.equal(callbacks, 0)
})
