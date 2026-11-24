import assert from "node:assert/strict"
import test from "node:test"
import { normalizeDirectRuntimeEmbedLayout, reviewDirectRuntimeEmbedLayout, resolveDirectRuntimeEmbedLayout, candidateDirectRuntimeEmbedLayout, matchDirectRuntimeEmbedResponse, DIRECT_RUNTIME_EMBED_LAYOUT_VERSION } from "../src/direct-runtime-embed.js"
import { normalizeDirectRichEmbedLayout, compileNormalizedDirectRichEmbedLayout, snapshotDirectRichEmbedResponse } from "../src/direct-rich-embed.js"
const ISO = "2026-11-24T12:34:56.789Z"
const ORIGINAL_FETCH = globalThis.fetch
let fetchCalls = 0
test.before(() => { globalThis.fetch = (() => { fetchCalls++; throw new Error("Pure runtime embed helpers must not fetch URLs") }) as typeof fetch })
test.after(() => { globalThis.fetch = ORIGINAL_FETCH; assert.equal(fetchCalls, 0) })

test("runtime embed normalization and review retain symbolic now without sampling a clock", t => {
  let calls = 0
  t.mock.method(Date, "now", () => { calls++; throw new Error("Clock must not run during pure intent review") })
  const layout = normalizeDirectRuntimeEmbedLayout({ title: "Reviewed", imageUrl: "https://example.com/image.png" })
  assert.equal(layout.version, DIRECT_RUNTIME_EMBED_LAYOUT_VERSION)
  assert.equal(layout.timestampMode, "execution-now")
  assert.equal(Object.hasOwn(layout.embed, "timestamp"), false)
  const review = reviewDirectRuntimeEmbedLayout(layout)
  assert.equal(review.timestampMode, "execution-now")
  assert.equal(review.counts.embeds, 1); assert.match(review.text, /Reviewed/u)
  assert.deepEqual(JSON.parse(JSON.stringify(review.destinations)), [{ embedIndex: 0, field: "imageUrl", url: "https://example.com/image.png" }])
  assert.match(review.warnings.join(" "), /preparation|dispatch/iu)
  assert.equal(calls, 0); assert.ok(Object.isFrozen(layout)); assert.ok(Object.isFrozen(layout.embed))
})

test("runtime timestamp-only authored empty object is admitted while ordinary empty rich layouts remain refused", () => {
  const symbolic = normalizeDirectRuntimeEmbedLayout({})
  const review = reviewDirectRuntimeEmbedLayout(symbolic)
  assert.equal(review.aggregateCharacters, 0); assert.equal(review.text, ""); assert.deepEqual(review.destinations, [])
  const effective = resolveDirectRuntimeEmbedLayout(symbolic, new Date(ISO))
  assert.deepEqual(compileNormalizedDirectRichEmbedLayout(effective), [{ timestamp: ISO }])
  assert.throws(() => normalizeDirectRichEmbedLayout([{}]))
  assert.throws(() => normalizeDirectRichEmbedLayout([{ fields: [] }]))
})

test("runtime resolution uses only the supplied native Date and owns the complete concrete rich layout", t => {
  let calls = 0
  t.mock.method(Date, "now", () => { calls++; throw new Error("Unexpected helper clock") })
  const symbolic = normalizeDirectRuntimeEmbedLayout({ title: "Exact 界", description: "Original", color: 0, fields: [{ name: "Field", value: "Value", inline: false }], authorName: "Author", authorUrl: "https://example.com/author", authorIconUrl: "https://example.com/icon", footerText: "Footer", thumbnailUrl: "https://example.com/thumb", titleUrl: "https://example.com/title", imageUrl: "https://example.com/image" })
  const at = new Date(ISO), effective = resolveDirectRuntimeEmbedLayout(symbolic, at)
  at.setTime(0)
  assert.equal(effective.embeds[0]!.timestamp, ISO)
  assert.equal(effective.embeds[0]!.title, "Exact 界")
  assert.equal(effective.embeds[0]!.color, 0)
  assert.ok(Object.isFrozen(effective)); assert.ok(Object.isFrozen(effective.embeds[0]!.fields))
  assert.equal(calls, 0)
})

test("runtime input refuses timestamp aliases, multiple embeds, hostile data and invalid content without callbacks", () => {
  let calls = 0
  const getter = Object.defineProperty({}, "title", { enumerable: true, get() { calls++; throw Error("private") } })
  const proxy = new Proxy({}, { ownKeys() { calls++; throw Error("private") } })
  for (const value of [null, [], [{ title: "a" }], { timestamp: ISO }, { timestamp: true }, { timestamp: undefined }, { embeds: [] }, { content: "x" }, { image: { url: "https://example.com" } }, { fields: new Array(1) }, { imageUrl: "file:///private" }, { authorIconUrl: "https://example.com" }, { title: "@everyone" }, { title: "\ud800" }, getter, proxy]) assert.throws(() => normalizeDirectRuntimeEmbedLayout(value))
  assert.equal(calls, 0)
})

test("runtime Date capture refuses proxies, subclasses, invalid and overridden date objects without callbacks", () => {
  let calls = 0
  const symbolic = normalizeDirectRuntimeEmbedLayout({})
  const hostile = Object.defineProperty(new Date(ISO), "getTime", { get() { calls++; throw Error("private") } })
  const proxy = new Proxy(new Date(ISO), { get() { calls++; throw Error("private") } })
  class ChildDate extends Date {}
  for (const value of [null, ISO, Date.parse(ISO), new Date(NaN), new Date(8640000000000000), new ChildDate(ISO), hostile, proxy, { toISOString() { calls++; return ISO } }]) assert.throws(() => resolveDirectRuntimeEmbedLayout(symbolic, value as Date))
  assert.equal(resolveDirectRuntimeEmbedLayout(symbolic, new Date(0)).embeds[0]!.timestamp, "1970-01-01T00:00:00.000Z")
  assert.equal(calls, 0)
})

test("runtime observed timestamp candidate requires complete authored equality and authentic single-embed snapshots", () => {
  const symbolic = normalizeDirectRuntimeEmbedLayout({ title: "Reviewed" }), effective = resolveDirectRuntimeEmbedLayout(symbolic, new Date(ISO))
  const snapshot = snapshotDirectRichEmbedResponse([{ title: "Reviewed", timestamp: ISO, type: "rich", flags: 0 }])
  assert.deepEqual(candidateDirectRuntimeEmbedLayout(symbolic, snapshot), effective)
  assert.equal(matchDirectRuntimeEmbedResponse(symbolic, effective, snapshot), true)
  for (const raw of [[{ title: "Changed", timestamp: ISO }], [{ title: "Reviewed" }], [{ title: "Reviewed", timestamp: ISO }, { title: "Other", timestamp: ISO }]]) assert.equal(candidateDirectRuntimeEmbedLayout(symbolic, snapshotDirectRichEmbedResponse(raw)), null)
  assert.throws(() => candidateDirectRuntimeEmbedLayout(symbolic, {} as never))
  assert.equal(matchDirectRuntimeEmbedResponse(symbolic, effective, snapshotDirectRichEmbedResponse([{ title: "Reviewed", timestamp: "2026-11-24T12:34:56.790Z" }])), false)
})

test("runtime candidate comparison is lossless beyond milliseconds and accepts equivalent offset spelling", () => {
  const symbolic = normalizeDirectRuntimeEmbedLayout({}), effective = resolveDirectRuntimeEmbedLayout(symbolic, new Date(ISO))
  assert.equal(matchDirectRuntimeEmbedResponse(symbolic, effective, snapshotDirectRichEmbedResponse([{ timestamp: "2026-11-24T13:34:56.789000+01:00" }])), true)
  for (const timestamp of ["2026-11-24T12:34:56.789000001Z", "2026-11-24T12:34:56.7891Z"]) {
    const snapshot = snapshotDirectRichEmbedResponse([{ timestamp }])
    assert.equal(candidateDirectRuntimeEmbedLayout(symbolic, snapshot), null)
    assert.equal(matchDirectRuntimeEmbedResponse(symbolic, effective, snapshot), false)
  }
})

test("runtime resolution refuses replaced native Date serialization methods before inherited getters run", () => {
  const symbolic = normalizeDirectRuntimeEmbedLayout({}), at = new Date(ISO)
  let calls = 0
  for (const [target, key] of [[Date.prototype, "toISOString"], [Date, "parse"]] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(target, key)!
    Object.defineProperty(target, key, { configurable: true, get() { calls++; throw Error("private-date-getter") } })
    try { assert.throws(() => resolveDirectRuntimeEmbedLayout(symbolic, at)) }
    finally { Object.defineProperty(target, key, descriptor) }
  }
  assert.equal(calls, 0)
})

test("runtime authored text and fields retain rich limits and copied Unicode values", () => {
  const fields = Array.from({ length: 25 }, () => ({ name: "n", value: "v" }))
  const input = { title: "界".repeat(256), description: "界".repeat(4096), footerText: "界".repeat(1648) }
  assert.equal(reviewDirectRuntimeEmbedLayout(normalizeDirectRuntimeEmbedLayout(input)).aggregateCharacters, 6000)
  assert.throws(() => normalizeDirectRuntimeEmbedLayout({ ...input, footerText: "界".repeat(1649) }))
  assert.equal(reviewDirectRuntimeEmbedLayout(normalizeDirectRuntimeEmbedLayout({ fields })).counts.fields, 25)
  assert.throws(() => normalizeDirectRuntimeEmbedLayout({ fields: [...fields, { name: "n", value: "v" }] }))
  const copied = normalizeDirectRuntimeEmbedLayout({ fields, description: "😀".repeat(2048) })
  fields[0]!.value = "changed"
  assert.equal(copied.embed.fields[0]!.value, "v")
  assert.throws(() => normalizeDirectRuntimeEmbedLayout({ description: "😀".repeat(2049) }))
})

test("runtime canonical symbolic layouts refuse extra or missing fields and inherited hooks without callbacks", () => {
  let calls = 0
  const layout = normalizeDirectRuntimeEmbedLayout({ title: "Reviewed" })
  for (const value of [{ ...layout, timestampMode: "now" }, { ...layout, other: true }, { ...layout, embed: { ...layout.embed, timestamp: null } }, { ...layout, embed: { title: "Reviewed" } }]) assert.throws(() => reviewDirectRuntimeEmbedLayout(value as never))
  for (const prototype of [Object.prototype, Array.prototype]) {
    Object.defineProperty(prototype, "toJSON", { configurable: true, get() { calls++; throw Error("private") } })
    try { assert.throws(() => normalizeDirectRuntimeEmbedLayout({})) }
    finally { Reflect.deleteProperty(prototype, "toJSON") }
  }
  const timestamp = Object.getOwnPropertyDescriptor(Object.prototype, "timestamp")
  Object.defineProperty(Object.prototype, "timestamp", { configurable: true, get() { calls++; throw Error("private") } })
  try { assert.throws(() => normalizeDirectRuntimeEmbedLayout({ title: "Reviewed" })) }
  finally { if (timestamp) Object.defineProperty(Object.prototype, "timestamp", timestamp); else Reflect.deleteProperty(Object.prototype, "timestamp") }
  assert.equal(calls, 0)
})
