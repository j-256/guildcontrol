import assert from "node:assert/strict"
import test from "node:test"
import { normalizeEmbedLayout } from "../src/embed-layout.js"
import { normalizeDirectRichEmbedLayout, snapshotDirectRichEmbedResponse } from "../src/direct-rich-embed.js"
import { GUILD_RICH_EMBED_LAYOUT_VERSION, canonicalGuildRichEmbedId, captureGuildRichEmbedValue, captureGuildRichEmbedRequestOptions, hasGuildRichEmbedSelection, normalizeGuildRichEmbedOrigin, normalizeGuildRichEmbedLayout, compileNormalizedGuildRichEmbedLayout, assertCompiledGuildRichEmbedLayout, reviewGuildRichEmbedLayout, reviewGuildRichEmbedPresentation, snapshotGuildRichEmbedResponse, guildRichEmbedResponseView, guildRichEmbedResponseWitness, matchGuildRichEmbedResponse } from "../src/guild-rich-embed.js"
const url = "https://example.invalid/a?q=1#f"
const input = { title: "Title", authorName: "Author", footerText: "Footer", titleUrl: url, authorUrl: url, authorIconUrl: url, imageUrl: url, thumbnailUrl: url, footerIconUrl: url }
let network = 0
const originalFetch = globalThis.fetch
test.before(() => { globalThis.fetch = (() => { network++; throw Error("Unexpected network") }) as typeof fetch })
test.after(() => { globalThis.fetch = originalFetch; assert.equal(network, 0) })
test("guild rich codec compiles all six URLs and discloses each destination", () => {
  const layout = normalizeGuildRichEmbedLayout([input]), wire = compileNormalizedGuildRichEmbedLayout(layout)
  assert.equal(layout.version, GUILD_RICH_EMBED_LAYOUT_VERSION)
  assert.deepEqual(JSON.parse(JSON.stringify(wire)), [{ title: "Title", author: { name: "Author", url, icon_url: url }, footer: { text: "Footer", icon_url: url }, url, image: { url }, thumbnail: { url } }])
  assertCompiledGuildRichEmbedLayout(wire)
  const review = reviewGuildRichEmbedLayout(layout)
  assert.deepEqual(review.destinations.map(item => item.field), ["titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl", "footerIconUrl"])
  assert.ok(review.warnings.some(item => item.includes("guild")))
  assert.equal(review.layoutBytes, Buffer.byteLength(JSON.stringify(wire)))
  assert.ok(Object.isFrozen(layout.embeds[0]))
})
test("guild rich source and footer proxy witnesses preserve metadata without exposing proxy values", () => {
  const layout = normalizeGuildRichEmbedLayout([input]), wire = compileNormalizedGuildRichEmbedLayout(layout)
  const response = [{ ...wire[0], type: "rich", flags: 16, footer: { ...wire[0]!.footer, proxy_icon_url: "https://proxy.invalid/footer" }, image: { url, proxy_url: "https://proxy.invalid/image", width: 0, flags: 32 } }]
  const snapshot = snapshotGuildRichEmbedResponse(response), view = guildRichEmbedResponseView(snapshot)
  assert.equal(matchGuildRichEmbedResponse(layout, snapshot), true)
  assert.equal(view.observations[0]!.footerIconProxyPresent, true)
  assert.doesNotMatch(JSON.stringify(view), /proxy.invalid/u)
  assert.match(JSON.stringify(guildRichEmbedResponseWitness(snapshot)), /proxy.invalid\/footer/u)
  assert.throws(() => guildRichEmbedResponseView({} as never))
  assert.throws(() => snapshotGuildRichEmbedResponse([{ footer: { text: "Footer", proxy_icon_url: url } }]))
  assert.throws(() => snapshotGuildRichEmbedResponse([{ footer: { text: "Footer", icon_url: url, unknown: true } }]))
  assert.throws(() => snapshotGuildRichEmbedResponse([{ footer: { text: "Footer", icon_url: null } }]))
})
test("guild rich footer extension leaves static and DM codec admission unchanged", () => {
  assert.throws(() => normalizeEmbedLayout([input]))
  assert.throws(() => normalizeDirectRichEmbedLayout([input]))
  assert.throws(() => snapshotDirectRichEmbedResponse([{ footer: { text: "Footer", icon_url: url } }]))
  assert.deepEqual(JSON.parse(JSON.stringify(compileNormalizedGuildRichEmbedLayout(normalizeGuildRichEmbedLayout([{ imageUrl: url }])))), [{ image: { url } }])
  assert.throws(() => normalizeGuildRichEmbedLayout([{ footerIconUrl: url }]))
  assert.throws(() => normalizeGuildRichEmbedLayout([{ authorUrl: url }]))
  assert.throws(() => normalizeGuildRichEmbedLayout([{}]))
  assert.throws(() => normalizeGuildRichEmbedLayout([{ imageUrl: "attachment://image.png" }]))
})
test("guild rich canonical origin admission is exact and never normalizes invalid policy strings", () => {
  for (const value of ["https://example.invalid", "http://example.invalid:8080", "https://[::1]"]) assert.equal(normalizeGuildRichEmbedOrigin(value), value)
  for (const value of ["HTTPS://example.invalid", "https://Example.invalid", "https://example.invalid/", "https://example.invalid:443", "https://u@example.invalid", "https://example.invalid?q=1", "https://example.invalid#f", "https://example.invalid/path", "https://*.example.invalid", " https://example.invalid", 1, null]) assert.throws(() => normalizeGuildRichEmbedOrigin(value))
})
test("guild rich own-presence selectors and capture reject hostile graphs without callbacks", () => {
  let callbacks = 0
  for (const value of [undefined, null, false, "rich"]) assert.equal(hasGuildRichEmbedSelection({ embedFormat: value }), true)
  assert.equal(hasGuildRichEmbedSelection({}), false)
  assert.throws(() => hasGuildRichEmbedSelection({ get embedFormat() { callbacks++; return "rich" } }))
  assert.throws(() => hasGuildRichEmbedSelection(Object.create({ embedFormat: "rich" })))
  assert.throws(() => hasGuildRichEmbedSelection(new Proxy({}, { getOwnPropertyDescriptor() { callbacks++; throw Error() } })))
  assert.throws(() => captureGuildRichEmbedValue([{ get title() { callbacks++; return "private" } }]))
  assert.throws(() => normalizeGuildRichEmbedLayout(Array(1)))
  const cyclic: unknown[] = []; cyclic.push(cyclic); assert.throws(() => captureGuildRichEmbedValue(cyclic))
  const hostileOptions = Object.create(new Proxy({}, { has() { callbacks++; return false } }))
  assert.throws(() => captureGuildRichEmbedRequestOptions(hostileOptions))
  const hook = Object.getOwnPropertyDescriptor(Object.prototype, "toJSON")
  try { Object.defineProperty(Object.prototype, "toJSON", { configurable: true, get() { callbacks++; throw Error() } }); assert.throws(() => hasGuildRichEmbedSelection({})); assert.throws(() => captureGuildRichEmbedValue({})) } finally { if (hook) Object.defineProperty(Object.prototype, "toJSON", hook); else Reflect.deleteProperty(Object.prototype, "toJSON") }
  assert.equal(callbacks, 0)
  assert.equal(canonicalGuildRichEmbedId("18446744073709551615"), "18446744073709551615")
  for (const id of ["0", "01", "18446744073709551616", { toString() { callbacks++; return "1" } }]) assert.throws(() => canonicalGuildRichEmbedId(id))
  assert.equal(callbacks, 0)
})
test("guild rich bounds reject malformed Unicode, future metadata and oversized layouts", () => {
  assert.throws(() => normalizeGuildRichEmbedLayout(Array.from({ length: 11 }, () => ({ imageUrl: url }))))
  assert.throws(() => normalizeGuildRichEmbedLayout([{ title: "\ud800" }]))
  assert.throws(() => normalizeGuildRichEmbedLayout([{ description: "x".repeat(4097) }]))
  assert.throws(() => normalizeGuildRichEmbedLayout([{ title: "Title", footerIconUrl: "https://example.invalid/" + "x".repeat(2048), footerText: "Footer" }]))
  assert.throws(() => snapshotGuildRichEmbedResponse([{ image: { url, flags: 1 } }]))
  assert.throws(() => snapshotGuildRichEmbedResponse([{ title: "Title", flags: 32 }]))
  const layout = normalizeGuildRichEmbedLayout([{ imageUrl: url }])
  assert.throws(() => compileNormalizedGuildRichEmbedLayout({ ...layout, extra: true } as never))
})

test("guild rich normalization measures footer URL overhead in the complete compiled layout", () => {
 const long = "https://e.invalid/" + "x".repeat(1900)
 assert.throws(() => normalizeGuildRichEmbedLayout(Array.from({length:10},()=>({titleUrl:long,imageUrl:long,thumbnailUrl:long,footerText:"F",footerIconUrl:long}))))
})

test("guild rich presentation review binds exact concrete caption and compiled payload metrics", () => {
 const layout=normalizeGuildRichEmbedLayout([input]),caption=" 😀 ",review=reviewGuildRichEmbedLayout(layout),result=reviewGuildRichEmbedPresentation(layout,caption)
 assert.equal(result.presentation.content,caption)
 assert.equal(result.preview,`Content: ${JSON.stringify(caption)}\n${review.text}`)
 assert.equal(result.requestBytes,Buffer.byteLength(JSON.stringify({content:caption,embeds:compileNormalizedGuildRichEmbedLayout(layout)})))
 assert.equal(result.contentCharacters,[...caption].length)
 assert.equal(result.aggregateCharacters,review.aggregateCharacters)
 assert.deepEqual(result.counts,review.counts)
 assert.equal(reviewGuildRichEmbedPresentation(layout,"").presentation.content,null)
 let callbacks=0
 assert.throws(()=>reviewGuildRichEmbedPresentation(layout,{toString(){callbacks++;return "private"}} as never))
 assert.throws(()=>reviewGuildRichEmbedPresentation(layout,"\ud800"))
 assert.equal(callbacks,0)
})

test("guild footer selectors refuse inherited source and wire aliases without invoking getters", () => {
  let callbacks = 0
  for (const key of ["footerIconUrl", "icon_url", "proxy_icon_url"]) {
    try {
      Object.defineProperty(Object.prototype, key, { configurable: true, get() { callbacks++; throw Error("private inherited footer") } })
      if (key === "footerIconUrl") assert.throws(() => normalizeGuildRichEmbedLayout([{ title: "Title" }]))
      else assert.throws(() => snapshotGuildRichEmbedResponse([{ footer: { text: "Footer" } }]))
    } finally { Reflect.deleteProperty(Object.prototype, key) }
  }
  assert.equal(callbacks, 0)
})
