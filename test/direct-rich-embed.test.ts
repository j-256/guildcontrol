import assert from "node:assert/strict"
import test from "node:test"
import { compileEmbedLayout, normalizeEmbedLayout, parseDiscordEmbedResponse } from "../src/embed-layout.js"
import { stableString } from "../src/normalize.js"

async function codec() { const api = await import("../src/direct-rich-embed.js").catch(() => null); assert.ok(api, "DM-only rich embed codec must exist"); return api }
const URL = "https://example.com/image.png"
const PRIVATE = "PRIVATE_RICH_EMBED_VALUE"
function raw() { return [{ type: "rich", title: "Title", url: "https://example.com/title", author: { name: "Author", url: "https://example.com/author", icon_url: URL, proxy_icon_url: "https://proxy.example/icon" }, image: { url: URL, proxy_url: "https://proxy.example/image", width: 0, height: 200, content_type: "image/png", placeholder: "abc", placeholder_version: 1, description: "Provider alt text", flags: 32 }, thumbnail: { url: "http://example.com/thumb", flags: 0 }, flags: 16 }] }
const desired = [{ title: "Title", titleUrl: "https://example.com/title", authorName: "Author", authorUrl: "https://example.com/author", authorIconUrl: URL, imageUrl: URL, thumbnailUrl: "http://example.com/thumb" }]

test("existing static guild and DM normalized compiled response bytes remain pinned", () => {
  const input = [{ title: " Title ", description: " Body ", authorName: " Author ", footerText: " Footer ", color: 255, timestamp: "2026-11-24T12:30:00+01:00", fields: [{ name: " Field ", value: " Value " }] }]
  const normalized = '[{"authorName":"Author","color":255,"description":"Body","fields":[{"inline":false,"name":"Field","value":"Value"}],"footerText":"Footer","timestamp":"2026-11-24T11:30:00.000Z","title":"Title"}]'
  assert.equal(stableString(normalizeEmbedLayout(input)), normalized)
  assert.equal(JSON.stringify(compileEmbedLayout(input)), '[{"author":{"name":"Author"},"color":255,"description":"Body","fields":[{"inline":false,"name":"Field","value":"Value"}],"footer":{"text":"Footer"},"timestamp":"2026-11-24T11:30:00.000Z","title":"Title"}]')
  assert.equal(stableString(parseDiscordEmbedResponse(compileEmbedLayout(input))), normalized)
  for (const key of ["titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl"]) assert.throws(() => normalizeEmbedLayout([{ title: "Title", [key]: URL }]))
})

test("five authored destinations compile without response metadata and review every slot", async () => {
  const a: typeof import("../src/direct-rich-embed.js") = await codec(), layout = a.normalizeDirectRichEmbedLayout(desired), compiled = a.compileNormalizedDirectRichEmbedLayout(layout)
  assert.deepEqual(JSON.parse(JSON.stringify(compiled)), [{ author: { name: "Author", url: "https://example.com/author", icon_url: URL }, title: "Title", url: "https://example.com/title", image: { url: URL }, thumbnail: { url: "http://example.com/thumb" } }])
  a.assertCompiledDirectRichEmbedLayout(compiled)
  const review = a.reviewDirectRichEmbedLayout(layout)
  assert.equal(review.destinations.length, 5)
  assert.deepEqual(review.destinations.map(row => row.field), ["titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl"])
  assert.equal(review.text, "Author\nTitle")
  assert.equal(Object.isFrozen(layout.embeds[0]), true)
})

test("canonical HTTP(S) URL identity rejects ambiguous credentials controls and unsupported schemes", async () => {
  const a: typeof import("../src/direct-rich-embed.js") = await codec()
  for (const [input, expected] of [["HTTP://EXAMPLE.COM:80/a/../b?q=one#part", "http://example.com/b?q=one#part"], ["https://例え.テスト/雪", "https://xn--r8jz45g.xn--zckzah/%E9%9B%AA"], ["https://example.com", "https://example.com/"]]) assert.equal(a.normalizeDirectRichEmbedUrl(input), expected)
  for (const value of ["https://@example.com", "https://:@example.com", "https://u:p@example.com", "https://example.com/a\\b", " https://example.com", "https://example.com/a b", "https://example.com/%0a", "https://example.com/%7F", "https://example.com/%ZZ", "https://example.com/\n", "file:///secret", "attachment://x", "data:image/png,abc", "javascript:alert(1)", "//example.com", "ftp://example.com", "https://", {}, null]) assert.throws(() => a.normalizeDirectRichEmbedUrl(value))
  assert.notEqual(a.normalizeDirectRichEmbedUrl("https://example.com/?b=1&a=2#x"), a.normalizeDirectRichEmbedUrl("https://example.com/?a=2&b=1#x"))
})

test("media-only and zero-URL rich layouts are valid but empty and incomplete author fields refuse", async () => {
  const a: typeof import("../src/direct-rich-embed.js") = await codec()
  assert.deepEqual(JSON.parse(JSON.stringify(a.compileNormalizedDirectRichEmbedLayout(a.normalizeDirectRichEmbedLayout([{ imageUrl: URL }])))), [{ image: { url: URL } }])
  const staticLayout = a.normalizeDirectRichEmbedLayout([{ title: "Title" }])
  for (const key of ["titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl"] as const) assert.equal(staticLayout.embeds[0]![key], null)
  assert.equal(a.matchDirectRichEmbedResponse(staticLayout, a.snapshotDirectRichEmbedResponse([{ title: "Title" } ])), true)
  for (const value of [[], [{}], [{ authorUrl: URL }], [{ authorIconUrl: URL }], [{ title: "x", titleUrl: undefined }], [{ title: "x", titleUrl: null }], [{ title: "x", url: URL }]]) assert.throws(() => a.normalizeDirectRichEmbedLayout(value))
})

test("response validates provider observations separately and never substitutes a proxy source", async () => {
  const a: typeof import("../src/direct-rich-embed.js") = await codec(), snapshot = a.snapshotDirectRichEmbedResponse(raw()), view = a.directRichEmbedResponseView(snapshot)
  assert.equal(a.matchDirectRichEmbedResponse(a.normalizeDirectRichEmbedLayout(desired), snapshot), true)
  assert.deepEqual(view.observations[0]!.image!.width, { present: true, value: 0 })
  assert.deepEqual(view.observations[0]!.thumbnail!.height, { present: false })
  assert.deepEqual(view.observations[0]!.flags, { present: true, value: 16 })
  assert.doesNotMatch(JSON.stringify(view), /proxy\.example|Provider alt text|image\/png|"abc"/u)
  assert.match(JSON.stringify(a.directRichEmbedResponseWitness(snapshot)), /proxy\.example|Provider alt text/u)
  const wrong = raw(); wrong[0]!.image.url = "https://example.com/wrong"
  assert.equal(a.matchDirectRichEmbedResponse(a.normalizeDirectRichEmbedLayout(desired), a.snapshotDirectRichEmbedResponse(wrong)), false)
  const proxyOnly: unknown = [{ image: { proxy_url: URL } }]
  assert.throws(() => a.snapshotDirectRichEmbedResponse(proxyOnly))
})

test("known scanning and animation flags are observations while unknown or inventory flags refuse", async () => {
  const a: typeof import("../src/direct-rich-embed.js") = await codec()
  for (const flags of [0, 16, 64, 128, 16 | 64 | 128]) { const value = raw(); value[0]!.flags = flags; assert.equal(a.directRichEmbedResponseView(a.snapshotDirectRichEmbedResponse(value)).observations[0]!.flags.present, true) }
  for (const flags of [1, 32, 256, 2 ** 32, -1, 1.5]) { const value = raw(); value[0]!.flags = flags; assert.throws(() => a.snapshotDirectRichEmbedResponse(value)) }
  for (const flags of [1, 16, 64, 2 ** 32, -1, 1.5]) { const value = raw(); value[0]!.image.flags = flags; assert.throws(() => a.snapshotDirectRichEmbedResponse(value)) }
  const absent = a.snapshotDirectRichEmbedResponse([{ title: "Title" }]), zero = a.snapshotDirectRichEmbedResponse([{ title: "Title", flags: 0 }]), nil = a.snapshotDirectRichEmbedResponse([{ title: "Title", flags: null }])
  assert.deepEqual(a.directRichEmbedResponseView(absent).observations[0]!.flags, { present: false })
  assert.deepEqual(a.directRichEmbedResponseView(nil).observations[0]!.flags, { present: true, value: null })
  assert.notDeepEqual(a.directRichEmbedResponseWitness(absent), a.directRichEmbedResponseWitness(zero))
  assert.notDeepEqual(a.directRichEmbedResponseWitness(zero), a.directRichEmbedResponseWitness(nil))
})

test("source match survives validated provider enrichment but private witness detects freshness drift", async () => {
  const a: typeof import("../src/direct-rich-embed.js") = await codec(), initial = raw(), later = raw(); later[0]!.image.proxy_url = "https://proxy.example/rotated"; later[0]!.image.width = 900; later[0]!.flags = 128
  const one = a.snapshotDirectRichEmbedResponse(initial), two = a.snapshotDirectRichEmbedResponse(later), layout = a.normalizeDirectRichEmbedLayout(desired)
  assert.equal(a.matchDirectRichEmbedResponse(layout, one), true); assert.equal(a.matchDirectRichEmbedResponse(layout, two), true)
  assert.notEqual(stableString(a.directRichEmbedResponseWitness(one)), stableString(a.directRichEmbedResponseWitness(two)))
  initial[0]!.image.url = "https://caller.example/mutated"
  assert.equal(a.matchDirectRichEmbedResponse(layout, one), true)
  assert.throws(() => a.directRichEmbedResponseView({} as never))
})

test("unmodeled rich and malformed metadata refuse without value-bearing errors", async () => {
  const a: typeof import("../src/direct-rich-embed.js") = await codec()
  for (const value of [[{ title: "Title", provider: { name: PRIVATE } }], [{ title: "Title", type: "video" }], [{ image: { url: URL, width: -1 } }], [{ image: { url: URL, height: null } }], [{ image: { url: URL, flags: "0" } }], [{ author: { name: "Author", proxy_icon_url: URL } }], [{ footer: { text: "Footer", icon_url: URL } }]]) assert.throws(() => a.snapshotDirectRichEmbedResponse(value), error => error instanceof Error && !String(error).includes(PRIVATE) && error.cause === undefined)
})

test("own-data capture rejects getters proxies inherited selectors and serialization hooks with zero callbacks", async () => {
  const a: typeof import("../src/direct-rich-embed.js") = await codec(); let callbacks = 0
  const getter = Object.defineProperty({ title: "Title" }, "imageUrl", { enumerable: true, get() { callbacks++; throw new Error(PRIVATE) } })
  const proxy = new Proxy({ title: "Title" }, { ownKeys() { callbacks++; return [] } })
  for (const row of [getter, proxy, Object.create({ title: "Inherited" }), { title: "Title", toJSON() { callbacks++; return PRIVATE } }]) assert.throws(() => a.normalizeDirectRichEmbedLayout([row]))
  const sparse = Array(1); assert.throws(() => a.normalizeDirectRichEmbedLayout(sparse))
  Object.defineProperty(Object.prototype, "toJSON", { configurable: true, get() { callbacks++; throw new Error(PRIVATE) } })
  try { assert.throws(() => a.normalizeDirectRichEmbedLayout([{ title: "Title" }])) } finally { delete (Object.prototype as Record<string, unknown>).toJSON }
  assert.equal(callbacks, 0)
})

test("whole-layout limits and canonical compiled assertion refuse oversized or injected response fields", async () => {
  const a: typeof import("../src/direct-rich-embed.js") = await codec()
  assert.throws(() => a.normalizeDirectRichEmbedLayout(Array.from({ length: 11 }, () => ({ title: "Title" }))))
  assert.throws(() => a.normalizeDirectRichEmbedLayout([{ title: "x", fields: Array.from({ length: 26 }, () => ({ name: "n", value: "v" })) }]))
  assert.throws(() => a.normalizeDirectRichEmbedLayout([{ description: "x".repeat(3001) }, { description: "x".repeat(3000) }]))
  for (const payload of [[{ title: "Title", flags: 0 }], [{ title: "Title", image: { url: URL, proxy_url: URL } }], [{ title: " Title " }]]) assert.throws(() => a.assertCompiledDirectRichEmbedLayout(payload))
  const layout = a.normalizeDirectRichEmbedLayout([{ title: "Title" }]); assert.throws(() => a.compileNormalizedDirectRichEmbedLayout({ ...layout, version: "wrong" } as never))
})

test("empty optional field arrays do not invalidate media-only presentation or static-shaped response bridges", async () => {
  const a = await codec(), layout = a.normalizeDirectRichEmbedLayout([{ fields: [], imageUrl: URL }])
  assert.equal(a.matchDirectRichEmbedResponse(layout, a.snapshotDirectRichEmbedResponse([{ fields: [], image: { url: URL } }])), true)
  assert.throws(() => a.normalizeDirectRichEmbedLayout([{ fields: [] }]))
})

test("reported media descriptions retain empty and multiline values without becoming authored fields", async () => {
  const a = await codec()
  for (const description of ["", "First line\nSecond line\tDetails"]) {
    const snapshot = a.snapshotDirectRichEmbedResponse([{ image: { url: URL, description } }])
    assert.equal(a.directRichEmbedResponseView(snapshot).observations[0]!.image!.descriptionPresent, true)
    assert.ok(JSON.stringify(a.directRichEmbedResponseWitness(snapshot)).includes(JSON.stringify(description)))
    assert.doesNotMatch(JSON.stringify(a.compileNormalizedDirectRichEmbedLayout(a.directRichEmbedResponseView(snapshot).layout)), /description/u)
  }
})

test("canonical URL and complete request byte limits refuse rather than clipping destinations", async () => {
  const a = await codec(), prefix = "https://example.com/?q=", longest = prefix + "x".repeat(2048 - prefix.length)
  assert.equal(a.normalizeDirectRichEmbedUrl(longest), longest)
  assert.throws(() => a.normalizeDirectRichEmbedUrl(longest + "x"))
  const row = { title: "Title", authorName: "Author", titleUrl: longest, authorUrl: longest, authorIconUrl: longest, imageUrl: longest, thumbnailUrl: longest }
  const layout = a.normalizeDirectRichEmbedLayout(Array.from({ length: 5 }, () => row)), review = a.reviewDirectRichEmbedLayout(layout)
  assert.equal(review.destinations.length, 25)
  assert.ok(review.layoutBytes > 50_000 && review.layoutBytes < 65_536)
  assert.equal(review.destinations.every(destination => destination.url === longest), true)
  assert.throws(() => a.normalizeDirectRichEmbedLayout(Array.from({ length: 10 }, () => row)))
  assert.equal(a.captureDirectRichEmbedValue("x".repeat(262142)).length, 262142)
  assert.throws(() => a.captureDirectRichEmbedValue("x".repeat(262143)))
})

test("metadata integer and text bounds preserve reported zero and uint32 without signed truncation", async () => {
  const a = await codec()
  const bounded = [{ image: { url: URL, width: 4294967295, height: 0, placeholder_version: 4294967295, content_type: "x".repeat(256), placeholder: "x".repeat(64), description: "x".repeat(4096), flags: 32 } }]
  const view = a.directRichEmbedResponseView(a.snapshotDirectRichEmbedResponse(bounded))
  assert.deepEqual(view.observations[0]!.image!.width, { present: true, value: 4294967295 })
  assert.deepEqual(view.observations[0]!.image!.height, { present: true, value: 0 })
  for (const patch of [{ width: 4294967296 }, { height: 0.5 }, { placeholder_version: -1 }, { placeholder: "x".repeat(65) }, { content_type: "x".repeat(257) }, { description: "x".repeat(4097) }, { proxy_url: null }, { is_animated: true }]) assert.throws(() => a.snapshotDirectRichEmbedResponse([{ image: { ...bounded[0]!.image, ...patch } }]))
})

test("raw observed presence and canonical authored equality remain different evidence", async () => {
  const a = await codec(), expected = a.normalizeDirectRichEmbedLayout([{ titleUrl: "HTTP://EXAMPLE.COM:80" }])
  const one = a.snapshotDirectRichEmbedResponse([{ url: "http://example.com/" }]), two = a.snapshotDirectRichEmbedResponse([{ url: "HTTP://EXAMPLE.COM:80", type: "rich" }])
  assert.equal(a.matchDirectRichEmbedResponse(expected, one), true)
  assert.equal(a.matchDirectRichEmbedResponse(expected, two), true)
  assert.notDeepEqual(a.directRichEmbedResponseWitness(one), a.directRichEmbedResponseWitness(two))
  assert.equal(a.directRichEmbedResponseView(one).observations[0]!.typePresent, false)
  assert.equal(a.directRichEmbedResponseView(two).observations[0]!.typePresent, true)
  assert.throws(() => a.snapshotDirectRichEmbedResponse([{ url: URL, type: null }]))
})

test("deep capture bounds reject excessive nodes depth keys sparse aliases and malformed Unicode", async () => {
  const a = await codec()
  let deep: unknown = null; for (let i = 0; i < 18; i++) deep = { value: deep }
  const dense = Array.from({ length: 100 }, () => Array.from({ length: 100 }, () => [true, true]))
  const excessiveKeys = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [String(i), true]))
  const cycle: { self?: unknown } = {}; cycle.self = cycle
  for (const value of [deep, dense, excessiveKeys, cycle, "\ud800", new Date(), new Uint8Array(1), [undefined], Array.from({ length: 101 }, () => null)]) assert.throws(() => a.captureDirectRichEmbedValue(value))
  const source = Object.create(null) as Record<string, unknown>; source.title = "Title"
  assert.equal(a.normalizeDirectRichEmbedLayout([source]).embeds[0]!.title, "Title")
})

test("nonenumerable inherited selectors callable coercions and forged snapshots run no callbacks", async () => {
  const a = await codec(); let callbacks = 0
  const coercion = { toString() { callbacks++; return URL }, valueOf() { callbacks++; return URL } }
  assert.throws(() => a.normalizeDirectRichEmbedUrl(coercion))
  for (const value of [new Proxy([], { getPrototypeOf() { callbacks++; return Array.prototype } }), Object.defineProperty({ title: "Title" }, "imageUrl", { value: URL, enumerable: false }), Object.assign([{ title: "Title" }], { extra: true })]) assert.throws(() => a.normalizeDirectRichEmbedLayout(value))
  Object.defineProperty(Object.prototype, "imageUrl", { configurable: true, get() { callbacks++; return URL } })
  try { assert.throws(() => a.normalizeDirectRichEmbedLayout([{ title: "Title" }])) } finally { delete (Object.prototype as Record<string, unknown>).imageUrl }
  const forged = new Proxy({}, { get() { callbacks++; return true } })
  assert.throws(() => a.directRichEmbedResponseWitness(forged as never))
  assert.equal(callbacks, 0)
})

test("URL processing and response matching never perform connector network reads", async context => {
  const a = await codec(); let requests = 0
  context.mock.method(globalThis, "fetch", async () => { requests++; throw new Error("Unexpected URL request") })
  const destinations = ["http://localhost/media", "http://127.0.0.1/media", "https://example.com/?secret=reviewed#fragment"]
  for (const imageUrl of destinations) {
    const layout = a.normalizeDirectRichEmbedLayout([{ imageUrl }]), snapshot = a.snapshotDirectRichEmbedResponse([{ image: { url: imageUrl } }])
    assert.equal(a.matchDirectRichEmbedResponse(layout, snapshot), true)
    assert.equal(a.reviewDirectRichEmbedLayout(layout).destinations[0]!.url, imageUrl)
  }
  assert.equal(requests, 0)
})
