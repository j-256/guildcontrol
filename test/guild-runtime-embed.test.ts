import assert from "node:assert/strict"
import test from "node:test"
import * as runtime from "../src/guild-runtime-embed.js"
import {
  compileNormalizedGuildRichEmbedLayout, matchGuildRichEmbedResponse,
  normalizeGuildRichEmbedLayout, snapshotGuildRichEmbedResponse,
} from "../src/guild-rich-embed.js"

test("mixed guild layout records separate runtime, literal and absent timestamp instructions", () => {
  assert.equal(typeof runtime.normalizeGuildRuntimeEmbedLayout, "function")
  const layout = runtime.normalizeGuildRuntimeEmbedLayout([
    { timestampMode: "execution-now" },
    { timestamp: "1970-01-01T01:00:00+01:00" },
    { title: "Untimed" },
    { title: "Timed", timestampMode: "execution-now" },
  ])
  assert.equal(layout.version, "guildcontrol-guild-runtime-embed-layout.v1")
  assert.deepEqual(layout.embeds.map(({ timestamp }) => ({ ...timestamp })), [
    { kind: "execution-now" },
    { kind: "literal", value: "1970-01-01T00:00:00.000Z" },
    { kind: "none" },
    { kind: "execution-now" },
  ])
  assert.equal(layout.embeds.some(({ embed }) => Object.hasOwn(embed, "timestamp")), false)
})

const PRIVATE_FAILURE = { name: "RangeError", message: "Guild runtime embed evidence is invalid or unavailable" }

test("mixed input requires own per-embed runtime selection and rejects all alternate selectors", () => {
  let callbacks = 0
  const accessor = Object.defineProperty({}, "timestampMode", {
    enumerable: true,
    get() { callbacks++; throw new Error("private selector") },
  })
  const proxy = new Proxy({}, { ownKeys() { callbacks++; throw new Error("private proxy") } })
  const inherited = Object.create({ timestampMode: "execution-now" })
  const nonenumerable = Object.defineProperty({}, "timestampMode", { value: "execution-now" })
  for (const value of [
    null, {}, [], Array(1), Array.from({ length: 11 }, () => ({ timestampMode: "execution-now" })),
    [{ title: "Untimed" }], [{ timestamp: "1970-01-01T00:00:00Z" }],
    [{ timestampMode: false }], [{ timestampMode: null }], [{ timestampMode: undefined }],
    [{ timestampMode: "now" }], [{ timestamp: true }],
    [{ timestampMode: "execution-now", timestamp: undefined }],
    [{ timestampMode: "execution-now", timestamp: "1970-01-01T00:00:00Z" }],
    [{ timestampMode: "execution-now", other: "private content" }],
    [{ timestampMode: "execution-now" }, {}],
    [{ timestampMode: "execution-now", imageUrl: "attachment://private.png" }],
    [{ timestampMode: "execution-now", footerIconUrl: "https://private.invalid/icon" }],
    [{ timestampMode: "execution-now", description: "\ud800" }],
    [{ timestampMode: "execution-now", title: "@everyone" }],
    [accessor], [nonenumerable], [inherited], [proxy],
  ]) assert.throws(() => runtime.normalizeGuildRuntimeEmbedLayout(value), PRIVATE_FAILURE)
  assert.equal(callbacks, 0)
})

const AT = "2026-11-24T21:00:00.123Z"
const EPOCH = "1970-01-01T00:00:00.000Z"
const MEDIA_URL = "http://example.invalid/界"
const CANONICAL_URL = "http://example.invalid/%E7%95%8C"
const RICH_INPUT = {
  title: "  界  ", description: `Literal text ${EPOCH}`, color: 0,
  authorName: "Author", footerText: "Footer", fields: [{ name: "Name", value: "Value", inline: true }],
  titleUrl: MEDIA_URL, authorUrl: MEDIA_URL, authorIconUrl: MEDIA_URL, imageUrl: MEDIA_URL, thumbnailUrl: MEDIA_URL, footerIconUrl: MEDIA_URL,
}
const SYMBOLIC_WIRE = [
  {},
  {
    title: "界", description: `Literal text ${EPOCH}`, color: 0,
    author: { name: "Author", url: CANONICAL_URL, icon_url: CANONICAL_URL },
    footer: { text: "Footer", icon_url: CANONICAL_URL },
    fields: [{ name: "Name", value: "Value", inline: true }],
    url: CANONICAL_URL, image: { url: CANONICAL_URL }, thumbnail: { url: CANONICAL_URL },
  },
  { timestamp: EPOCH },
  { title: "Untimed" },
]
function richMixedLayout() {
  return runtime.normalizeGuildRuntimeEmbedLayout([
    { timestampMode: "execution-now" },
    { ...RICH_INPUT, timestampMode: "execution-now" },
    { timestamp: "1970-01-01T01:00:00+01:00" },
    { title: "Untimed" },
  ])
}

function plain<T>(data: T): T {
  return JSON.parse(JSON.stringify(data)) as T
}

test("runtime layout and presentation report symbolic bytes, all destinations and each timestamp choice", () => {
  const layout = richMixedLayout()
  const caption = " 😀 "
  const review = runtime.reviewGuildRuntimeEmbedLayout(layout)
  const presentation = runtime.reviewGuildRuntimeEmbedPresentation(layout, caption)
  const symbolicJson = JSON.stringify(SYMBOLIC_WIRE)
  assert.ok(Buffer.byteLength(symbolicJson) > symbolicJson.length)
  assert.equal(review.layoutBytes, Buffer.byteLength(symbolicJson))
  assert.equal(presentation.requestBytes, Buffer.byteLength(JSON.stringify({ content: caption, embeds: SYMBOLIC_WIRE })))
  assert.equal(presentation.requestBytesBasis, "symbolic-content-and-embeds-excludes-runtime-timestamps")
  assert.deepEqual(review.runtimeTimestampEmbedIndexes, [0, 1])
  assert.deepEqual(presentation.runtimeTimestampEmbedIndexes, [0, 1])
  assert.deepEqual(plain(review.counts), { embeds: 4, fields: 1 })
  assert.deepEqual(presentation.counts, review.counts)
  assert.equal(review.aggregateCharacters, 66)
  assert.equal(presentation.aggregateCharacters, review.aggregateCharacters)
  assert.equal(presentation.contentCharacters, 3)
  assert.equal(presentation.presentation.content, caption)
  assert.deepEqual(presentation.presentation.embeds.map(row => [row.timestamp, row.timestampMode, Object.hasOwn(row, "timestampMode")]),
    [[null, "execution-now", true], [null, "execution-now", true], [EPOCH, undefined, false], [null, undefined, false]])
  assert.deepEqual(plain(review.destinations), ["titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl", "footerIconUrl"]
    .map(field => ({ embedIndex: 1, field, url: CANONICAL_URL })))
  assert.match(review.text, /Embed 1 timestamp: execution-now/u)
  assert.match(review.text, /Embed 2 timestamp: execution-now/u)
  assert.match(review.text, /Embed 3 timestamp: 1970-01-01T00:00:00\.000Z/u)
  assert.match(review.text, /Embed 4 timestamp: none/u)
  assert.ok(review.text.includes(`Literal text ${EPOCH}`))
  assert.equal(review.text.split(EPOCH).length - 1, 2)
  assert.equal(presentation.preview, `Content: ${JSON.stringify(caption)}\n${review.text}`)
  assert.match(review.warnings.join(" "), /execution preparation.*delay dispatch.*clock accuracy.*Symbolic byte counts.*concrete body/u)
  assert.ok(Object.isFrozen(review.runtimeTimestampEmbedIndexes))
  assert.ok(Object.isFrozen(presentation.presentation.embeds[1]!.fields[0]))
  assert.equal(runtime.reviewGuildRuntimeEmbedPresentation(layout, "").presentation.content, null)
  assert.throws(() => runtime.reviewGuildRuntimeEmbedPresentation(layout, "\ud800"), PRIVATE_FAILURE)
  assert.throws(() => runtime.reviewGuildRuntimeEmbedPresentation(layout, "x".repeat(2001)), PRIVATE_FAILURE)
})

test("runtime-only review compiles an empty symbolic wire row and never includes the validation instant", () => {
  const layout = runtime.normalizeGuildRuntimeEmbedLayout([{ timestampMode: "execution-now" }])
  const review = runtime.reviewGuildRuntimeEmbedLayout(layout)
  const presentation = runtime.reviewGuildRuntimeEmbedPresentation(layout, "")
  assert.equal(review.aggregateCharacters, 0)
  assert.equal(review.layoutBytes, 4)
  assert.equal(presentation.requestBytes, Buffer.byteLength('{"content":"","embeds":[{}]}'))
  assert.doesNotMatch(JSON.stringify({ layout, review, presentation }), /\d{4}-\d{2}-\d{2}T/u)
  assert.throws(() => normalizeGuildRichEmbedLayout([{ timestampMode: "execution-now", title: "Legacy" }]))
})

test("symbolic canonicalization owns fields and retains order and timestamp intent in equality", () => {
  const fields = [{ name: "Field", value: "Value" }]
  const normalized = runtime.normalizeGuildRuntimeEmbedLayout([{ timestampMode: "execution-now", fields }, { timestamp: AT }])
  const alternate = runtime.normalizeGuildRuntimeEmbedLayout([{ fields: [{ name: "Field", value: "Value", inline: false }], timestampMode: "execution-now" }, { timestamp: "2026-11-24T22:00:00.123999+01:00" }])
  const moved = runtime.normalizeGuildRuntimeEmbedLayout([{ timestamp: AT, fields }, { timestampMode: "execution-now" }])
  fields[0]!.value = "Changed"
  assert.equal(normalized.embeds[0]!.embed.fields[0]!.value, "Value")
  assert.equal(runtime.guildRuntimeEmbedLayoutsEqual(normalized, alternate), true)
  assert.equal(runtime.guildRuntimeEmbedLayoutsEqual(normalized, moved), false)
  assert.ok(Object.isFrozen(normalized.embeds[0]!.timestamp))
  assert.ok(Object.isFrozen(normalized.embeds[0]!.embed.fields[0]))
  for (const value of [
    { ...normalized, version: "private version" },
    { ...normalized, extra: "private extra" },
    { ...normalized, embeds: [normalized.embeds[1]] },
    { ...normalized, embeds: [{ ...normalized.embeds[0], timestamp: { kind: "execution-now", value: AT } }] },
    { ...normalized, embeds: [{ ...normalized.embeds[0], embed: { ...normalized.embeds[0]!.embed, timestamp: null } }] },
    { ...normalized, embeds: [{ ...normalized.embeds[0], embed: { title: "Only one normalized key" } }] },
  ]) assert.throws(() => runtime.guildRuntimeEmbedLayoutsEqual(normalized, value as never), PRIVATE_FAILURE)
  const cyclic: unknown[] = []
  cyclic.push(cyclic)
  assert.throws(() => runtime.captureGuildRuntimeEmbedValue(cyclic), PRIVATE_FAILURE)
})

test("every runtime row resolves from a captured Date and pure operations never call the clock or network", t => {
  let callbacks = 0
  const unexpected = () => { callbacks++; throw new Error("Unexpected current time or network") }
  t.mock.method(Date, "now", unexpected)
  t.mock.method(globalThis, "fetch", unexpected)
  const layout = richMixedLayout()
  runtime.reviewGuildRuntimeEmbedLayout(layout)
  runtime.reviewGuildRuntimeEmbedPresentation(layout, "Caption")
  const at = new Date(AT)
  const concrete = runtime.resolveGuildRuntimeEmbedLayout(layout, at)
  at.setTime(0)
  assert.deepEqual(plain(compileNormalizedGuildRichEmbedLayout(concrete)),
    [{ timestamp: AT }, { ...SYMBOLIC_WIRE[1], timestamp: AT }, SYMBOLIC_WIRE[2], SYMBOLIC_WIRE[3]])
  assert.ok(Object.isFrozen(concrete.embeds[0]))
  const observed = snapshotGuildRichEmbedResponse(compileNormalizedGuildRichEmbedLayout(concrete))
  assert.deepEqual(runtime.candidateGuildRuntimeEmbedLayout(layout, observed), concrete)
  assert.equal(runtime.matchGuildRuntimeEmbedResponse(layout, concrete, observed), true)
  assert.equal(callbacks, 0)
})

test("all runtime rows share one serialization of the supplied Date", async t => {
  const at = new Date(AT)
  const nativeIso = Date.prototype.toISOString
  let serializations = 0
  t.mock.method(Date.prototype, "toISOString", function (this: Date) {
    if (this === at) serializations++
    return nativeIso.call(this)
  })
  // Load a distinct instance so the captured intrinsic can count reads of this exact Date
  const instrumented = await import(new URL("../src/guild-runtime-embed.ts?count-serialization", import.meta.url).href) as typeof runtime
  const layout = instrumented.normalizeGuildRuntimeEmbedLayout([
    { timestampMode: "execution-now" },
    { timestamp: EPOCH },
    { title: "Timed", timestampMode: "execution-now" },
  ])
  const resolved = instrumented.resolveGuildRuntimeEmbedLayout(layout, at)
  assert.deepEqual(resolved.embeds.map(embed => embed.timestamp), [AT, EPOCH, AT])
  assert.equal(serializations, 1)
})

test("runtime resolution refuses hostile Date evidence and never runs injected Date callbacks", () => {
  const layout = runtime.normalizeGuildRuntimeEmbedLayout([{ timestampMode: "execution-now" }])
  const at = new Date(AT)
  let callbacks = 0
  const callback = () => { callbacks++; throw new Error("private date data") }
  const ownGetter = Object.defineProperty(new Date(AT), "toISOString", { get: callback })
  const proxy = new Proxy(new Date(AT), { get: callback, getPrototypeOf: callback, ownKeys: callback })
  class ChildDate extends Date {}
  for (const date of [
    null, AT, Date.parse(AT), ownGetter, proxy, new ChildDate(AT), new Date(NaN),
    new Date("0000-12-31T23:59:59.999Z"), new Date(8_640_000_000_000_000),
    Object.assign(new Date(AT), { extra: "private data" }), { toISOString: callback },
  ]) assert.throws(() => runtime.resolveGuildRuntimeEmbedLayout(layout, date as Date), PRIVATE_FAILURE)
  for (const [target, key] of [[globalThis, "Date"], [Date, "parse"], [Date.prototype, "getTime"], [Date.prototype, "toISOString"]] as const) {
    const original = Object.getOwnPropertyDescriptor(target, key)!
    Object.defineProperty(target, key, { configurable: true, get: callback })
    try {
      assert.throws(() => runtime.resolveGuildRuntimeEmbedLayout(layout, at), PRIVATE_FAILURE)
      assert.throws(() => runtime.reviewGuildRuntimeEmbedLayout(layout), PRIVATE_FAILURE)
    } finally { Object.defineProperty(target, key, original) }
  }
  assert.equal(callbacks, 0)
  assert.equal(runtime.resolveGuildRuntimeEmbedLayout(layout, new Date(0)).embeds[0]!.timestamp, EPOCH)
})

test("inherited runtime selectors and serialization hooks are rejected before callbacks", () => {
  let callbacks = 0
  for (const [target, key] of [[Object.prototype, "timestamp"], [Object.prototype, "timestampMode"], [Array.prototype, "toJSON"]] as const) {
    Object.defineProperty(target, key, {
      configurable: true,
      get() { callbacks++; throw new Error("private inherited data") },
    })
    try {
      assert.throws(() => runtime.normalizeGuildRuntimeEmbedLayout([{ timestampMode: "execution-now" }, { title: "Untimed" }]), PRIVATE_FAILURE)
    } finally { Reflect.deleteProperty(target, key) }
  }
  assert.equal(callbacks, 0)
})

function proofFixture() {
  const layout = runtime.normalizeGuildRuntimeEmbedLayout([
    { title: "Runtime one", imageUrl: "https://example.invalid/image", timestampMode: "execution-now" },
    { title: "Literal", timestamp: AT },
    { title: "Untimed" },
    { title: "Runtime two", timestampMode: "execution-now" },
  ])
  const effective = runtime.resolveGuildRuntimeEmbedLayout(layout, new Date(AT))
  const raw = [
    { title: "Runtime one", image: { url: "https://example.invalid/image" }, timestamp: AT },
    { title: "Literal", timestamp: AT },
    { title: "Untimed" },
    { title: "Runtime two", timestamp: AT },
  ]
  return { layout, effective, raw }
}

test("candidate accepts exact offset spellings and compatible provider enrichment", () => {
  const { layout, effective, raw } = proofFixture()
  const alt = "2026-11-24T22:00:00.123000000+01:00"
  const snapshot = snapshotGuildRichEmbedResponse([
    { ...raw[0], timestamp: alt, type: "rich", flags: 16, image: { ...raw[0]!.image, proxy_url: "https://example.invalid/proxy", width: 24 } },
    { ...raw[1], timestamp: "2026-11-24T16:00:00.1230-05:00" },
    raw[2],
    { ...raw[3], timestamp: alt },
  ])
  assert.deepEqual(runtime.candidateGuildRuntimeEmbedLayout(layout, snapshot), effective)
  assert.equal(runtime.matchGuildRuntimeEmbedResponse(layout, effective, snapshot), true)
  const another = runtime.resolveGuildRuntimeEmbedLayout(layout, new Date("2026-11-24T21:00:00.124Z"))
  assert.equal(runtime.matchGuildRuntimeEmbedResponse(layout, another, snapshot), false)
})

test("each raw literal and runtime timestamp must agree losslessly with its emitted millisecond", () => {
  const { layout, effective, raw } = proofFixture()
  for (const index of [0, 1, 3]) {
    for (const timestamp of ["2026-11-24T21:00:00.123999Z", "2026-11-24T22:00:00.123000001+01:00"]) {
      const snapshot = snapshotGuildRichEmbedResponse(raw.map((row, i) => i === index ? { ...row, timestamp } : row))
      assert.equal(matchGuildRichEmbedResponse(effective, snapshot), true)
      assert.equal(runtime.candidateGuildRuntimeEmbedLayout(layout, snapshot), null)
      assert.equal(runtime.matchGuildRuntimeEmbedResponse(layout, effective, snapshot), false)
    }
  }
})

test("candidate refuses changed authored values, missing stamps, extra stamps, and inconsistent runtime moments", () => {
  const { layout, effective, raw } = proofFixture()
  for (const [index, replacement] of [
    [0, { title: "Runtime one", image: { url: "https://example.invalid/image" } }],
    [0, { ...raw[0], image: { url: "https://example.invalid/changed" } }],
    [1, { title: "Literal" }],
    [1, { ...raw[1], timestamp: EPOCH }],
    [2, { ...raw[2], timestamp: AT }],
    [3, { title: "Runtime two" }],
    [3, { ...raw[3], title: "Changed" }],
    [3, { ...raw[3], timestamp: EPOCH }],
  ] as const) {
    const snapshot = snapshotGuildRichEmbedResponse(raw.map((row, i) => i === index ? replacement : row))
    assert.equal(runtime.candidateGuildRuntimeEmbedLayout(layout, snapshot), null)
    assert.equal(runtime.matchGuildRuntimeEmbedResponse(layout, effective, snapshot), false)
  }
  const tooFew = snapshotGuildRichEmbedResponse(raw.slice(0, 3))
  assert.equal(runtime.candidateGuildRuntimeEmbedLayout(layout, tooFew), null)
  assert.throws(() => runtime.matchGuildRuntimeEmbedResponse(layout, {} as never, tooFew), PRIVATE_FAILURE)
  assert.throws(() => runtime.candidateGuildRuntimeEmbedLayout(layout, {} as never), PRIVATE_FAILURE)
  assert.throws(() => snapshotGuildRichEmbedResponse([{ title: "Untimed", timestamp: null }]))
  assert.throws(() => snapshotGuildRichEmbedResponse([Object.assign(Object.create({ timestamp: AT }), { title: "Inherited" })]))
})

test("mixed runtime layouts enforce cumulative characters, family size and compiled layout bytes", () => {
  const timed = { description: "界".repeat(4096), timestampMode: "execution-now" }
  const last = { footerText: "界".repeat(1904) }
  assert.equal(runtime.reviewGuildRuntimeEmbedLayout(runtime.normalizeGuildRuntimeEmbedLayout([timed, last])).aggregateCharacters, 6000)
  assert.throws(() => runtime.normalizeGuildRuntimeEmbedLayout([timed, { footerText: last.footerText + "界" }]), PRIVATE_FAILURE)
  assert.equal(runtime.normalizeGuildRuntimeEmbedLayout(Array.from({ length: 10 }, () => ({ timestampMode: "execution-now" }))).embeds.length, 10)
  const fields = Array.from({ length: 25 }, () => ({ name: "N", value: "V" }))
  assert.equal(runtime.reviewGuildRuntimeEmbedLayout(runtime.normalizeGuildRuntimeEmbedLayout([{ timestampMode: "execution-now", fields }])).counts.fields, 25)
  assert.throws(() => runtime.normalizeGuildRuntimeEmbedLayout([{ timestampMode: "execution-now", fields: [...fields, fields[0]!] }]), PRIVATE_FAILURE)
  const large = (length: number) => {
    const address = "https://example.invalid/" + "x".repeat(length)
    return Array.from({ length: 10 }, (_, index) => ({
      title: `Item ${index}`, authorName: "Author", footerText: "Footer", timestampMode: "execution-now",
      titleUrl: address, authorUrl: address, authorIconUrl: address, imageUrl: address, thumbnailUrl: address, footerIconUrl: address,
    }))
  }
  assert.throws(() => runtime.normalizeGuildRuntimeEmbedLayout(large(1100)), PRIVATE_FAILURE)
  const nearlyFull = runtime.normalizeGuildRuntimeEmbedLayout(large(1030))
  const review = runtime.reviewGuildRuntimeEmbedLayout(nearlyFull)
  assert.ok(review.layoutBytes <= 65_536 && review.layoutBytes + 2000 > 65_536)
  assert.throws(() => runtime.reviewGuildRuntimeEmbedPresentation(nearlyFull, "x".repeat(2000)), PRIVATE_FAILURE)
})
