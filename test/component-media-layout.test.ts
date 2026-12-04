import assert from "node:assert/strict"
import test from "node:test"
import {
  compileComponentMediaLayout,
  normalizeComponentMediaIntent,
  resolveComponentMediaLayout,
  assertCompiledComponentMediaLayout,
  canonicalComponentMediaId,
  captureComponentMediaValue,
  COMPONENT_MEDIA_LIMITS,
  componentMediaDisplayProjection,
  componentMediaLayoutsEqual,
  componentMediaResponseMatches,
  componentMediaResponseView,
  componentMediaResponseWitness,
  hasComponentMediaSelection,
  normalizeComponentMediaOrigin,
  normalizeComponentMediaUrl,
  parseComponentMediaButtonId,
  reviewComponentMediaIntent,
  snapshotComponentMediaResponse,
  type ComponentMediaIntentInput,
  type ResolvedComponentMediaLayout,
} from "../src/component-media-layout.js"
import { assertCompiledComponentLayout, normalizeComponentLayout } from "../src/component-layout.js"

test("a repeated upload ref compiles to the same exact File and Gallery source", () => {
  const media = { kind: "attachment", ref: "Image" } as const
  const intent = normalizeComponentMediaIntent({
    components: [{ kind: "file", media }, { kind: "media-gallery", items: [{ media, description: "Cover" }] }],
    attachments: [{ kind: "upload", ref: "Image", filePath: "/assets/source", filename: "image.png" }],
  })
  assert.equal(intent.counts.mediaOccurrences, 2)
  const layout = resolveComponentMediaLayout(intent, [{ ref: "Image", filename: "image.png" }])
  assert.deepEqual(compileComponentMediaLayout(layout), [
    { type: 13, file: { url: "attachment://image.png" }, spoiler: false },
    { type: 12, items: [{ media: { url: "attachment://image.png" }, description: "Cover", spoiler: false }] },
  ])
})

const fixedError = { name: "RangeError", message: "Discord component media evidence is invalid or unavailable" }
const ref = { kind: "attachment", ref: "Cover" } as const
const remote = { kind: "remote", url: "http://media.test/p.jpg?v=1" } as const
const cdn = "https://cdn.discordapp.com/attachments/100/201/review.png"
const sig = "d".repeat(64)
const signed = cdn + "?hm=" + sig + "&ex=00000003&is=00000001"
const meta = { id: "201", filename: "review.png", size: 12, description: "", url: signed, proxy_url: "https://media.test/p" }
const image = { id: "901", url: signed, attachment_id: "201", width: 3, height: null, content_scan_metadata: { flags: 1 }, content_type: "image/png", placeholder: null, placeholder_version: 1, flags: 0, proxy_url: "https://media.test/q" }
const file = { type: 13, id: 1, file: image, spoiler: true, size: 12, name: "review.png" }
const gallery = { type: 12, id: 2, items: [{ media: image, spoiler: false, description: "Cover" }] }
const sample: ComponentMediaIntentInput = {
  components: [{
    kind: "container", accentColor: 0, spoiler: true, components: [
      { kind: "section", components: [{ kind: "text", content: "🐈<@123>" }], accessory: { kind: "thumbnail", media: ref, description: "<@456>" } },
      { kind: "section", components: [{ kind: "text", content: "<@789>" }], accessory: { kind: "request-button", label: "First", disabled: true } },
      { kind: "request-row", buttons: [{ label: "Second", style: "danger" }, { label: "Third" }] },
      { kind: "link-row", buttons: [{ label: "<@999>", url: "https://link.test", disabled: true }] },
      { kind: "section", components: [{ kind: "text", content: "X" }], accessory: { kind: "link-button", label: "Visit", url: "https://link.test/info" } },
      { kind: "media-gallery", items: [{ media: remote }, { media: ref, description: "Cover", spoiler: true }] },
      { kind: "file", media: ref, spoiler: true }, { kind: "separator" },
    ],
  }],
  attachments: [{ kind: "retain", ref: "Cover", attachmentId: "201" }, { kind: "retain", ref: "Kept", attachmentId: "202" }],
}
const bindings = [{ ref: "Cover", filename: "review.png" }, { ref: "Kept", filename: "étude 1.pdf" }]
const route = Buffer.alloc(16, 1).toString("base64url")
const idFor = (index: number, key = route) => ["gcm1", key, index.toString(36), Buffer.alloc(16, index).toString("base64url")].join(".")
function synthetic(layout: ReturnType<typeof compileComponentMediaLayout>) {
  // Build an independent provider-shaped fixture from the canonical request
  let id = 1
  function node(raw: unknown): Record<string, unknown> {
    const row = raw as Record<string, unknown>
    const result = { ...row, id: id++ } as Record<string, unknown>
    if (row.type === 17) result.accent_color = row.accent_color ?? null
    if (Array.isArray(row.components)) result.components = row.components.map(node)
    if (row.accessory) result.accessory = node(row.accessory)
    if (row.media) result.media = image
    if (row.type === 13) Object.assign(result, { file: image, size: null, name: null })
    if (row.type === 12) result.items = (row.items as { media: {url: string} }[]).map(item => ({ ...item, media: item.media.url.startsWith("attachment:") ? image : { id: "888", url: item.media.url } }))
    return result
  }
  return layout.map(node)
}

test("mixed tree review, signature projection and provider round trip retain every authored choice", () => {
  const intent = normalizeComponentMediaIntent(sample)
  const preview = reviewComponentMediaIntent(intent, ["123"])
  assert.deepEqual(preview.mentionedUserIds, ["123", "789"])
  assert.deepEqual(preview.suppressedUserMentionIds, ["789"])
  assert.deepEqual(preview.notificationUserIds, ["123"])
  assert.throws(() => reviewComponentMediaIntent(intent, ["456"]), fixedError)
  assert.deepEqual(preview.linkOrigins, ["https://link.test"])
  assert.deepEqual(preview.mediaOrigins, ["http://media.test"])
  assert.deepEqual(preview.undisplayedRetainedRefs, ["Kept"])
  assert.equal(preview.textCharacters, 14)
  assert.equal(preview.altTextCharacters, 11)
  assert.deepEqual(preview.counts, { topLevel: 1, total: 18, actionRows: 2, containers: 1, linkButtons: 2, requestButtons: 3, separators: 1, textDisplays: 3, sections: 3, thumbnails: 1, mediaGalleries: 1, galleryItems: 2, files: 1, mediaOccurrences: 4 })
  const resolved = resolveComponentMediaLayout(intent, [...bindings].reverse())
  assert.deepEqual(resolved.bindings, bindings)
  const projection = componentMediaDisplayProjection(resolved)
  assert.equal(JSON.stringify(projection).includes("Kept"), false)
  assert.equal(JSON.stringify(projection).includes('"ref"'), false)
  const ids = [idFor(0), idFor(1), idFor(2)]
  const wire = compileComponentMediaLayout(resolved, ids)
  assertCompiledComponentMediaLayout(wire)
  assert.throws(() => assertCompiledComponentLayout(wire))
  const response = synthetic(wire)
  const snapshot = snapshotComponentMediaResponse(response, [meta], "100")
  const view = componentMediaResponseView(snapshot)
  assert.deepEqual(view.display, projection)
  assert.equal(componentMediaResponseMatches(resolved, snapshot), true)
  assert.deepEqual(view.requestButtons.map(({ customId, disabled, style }) => [customId, disabled, style]), [[ids[0], true, "secondary"], [ids[1], false, "danger"], [ids[2], false, "secondary"]])
  assert.deepEqual(view.occurrences.map(entry => entry.attachmentId), ["201", null, "201", "201"])
  assert.deepEqual(view.observations.map(entry => entry.mediaId), ["901", "888", "901", "901"])
  assert.deepEqual(view.observations.map(entry => entry.path), intent.occurrences.map(entry => entry.path))
  assert.equal(view.attachments[0]?.descriptionPresent, true)
  assert.equal(view.attachments[0]?.description, "")
  assert.equal(view.observations[0]?.metadata.url, cdn)
  assert.equal(view.attachments[0]?.metadata.url, cdn)
  assert.equal(Object.isFrozen(view.requestButtons[0]), true)
  assert.equal(Object.isFrozen(view.display.components), true)
  assert.equal(Object.isFrozen(componentMediaResponseWitness(snapshot)), true)
  assert.equal(JSON.stringify(componentMediaResponseWitness(snapshot)).includes(sig), false)
  response.length = 0
  assert.equal(componentMediaResponseMatches(resolved, snapshot), true)
})

test("malformed capture and selectors fail privately without touching input code", () => {
  let called = 0
  const trap = () => { ++called; throw Error("sensitive") }
  const sparse = Array(2); sparse[1] = 1
  const cycle: Record<string, unknown> = {}; cycle.self = cycle
  for (const value of [new Proxy({}, { ownKeys: trap, getPrototypeOf: trap }), Object.create({ kind: "text" }), { get value() { return trap() } }, { toJSON: trap }, { constructor: trap }, sparse, cycle, [Symbol()], new Date(0), Object.defineProperty({}, "a", { value: 1 }), Object.defineProperty([], "x", { value: 0 }), Object.assign({}, { [Symbol("key")]: 1 }), "a".repeat(COMPONENT_MEDIA_LIMITS.captureBytes), "\ud800", Infinity, -0, undefined]) {
    assert.throws(() => captureComponentMediaValue(value), fixedError)
  }
  assert.throws(() => hasComponentMediaSelection({ get layoutFormat() { return trap() } }), fixedError)
  assert.throws(() => hasComponentMediaSelection(Object.create({ layoutFormat: "media" })), fixedError)
  assert.throws(() => hasComponentMediaSelection(new Proxy({}, { getOwnPropertyDescriptor: trap })), fixedError)
  assert.throws(() => hasComponentMediaSelection({ other: { get x() { return trap() } } }), fixedError)
  assert.equal(hasComponentMediaSelection({ layoutFormat: null }), true)
  assert.equal(hasComponentMediaSelection({}), false)
  assert.equal(called, 0)
  for (const value of ["0", "01", -1, "18446744073709551616", { toString: trap }]) assert.throws(() => canonicalComponentMediaId(value), fixedError)
  assert.equal(canonicalComponentMediaId("18446744073709551615"), "18446744073709551615")
  assert.equal(called, 0)
})

test("closed symbolic inputs, declarations, resolved coverage and resource limits fail before custody", () => {
  const upload = { kind: "upload", ref: "Cover", filePath: "/assets/source", filename: "z" }
  const f = { kind: "file", media: ref }
  const bad = (components: unknown, attachments: unknown = []) => assert.throws(() => normalizeComponentMediaIntent({ components, attachments }), fixedError)
  bad([])
  bad([f])
  bad([{ kind: "text", content: "okay" }], [upload])
  bad([f], [{ ...upload, filePath: "some/path" }])
  bad([f], [{ ...upload, filePath: " /path" }])
  bad([f], [{ ...upload, filePath: "/" + "a".repeat(4096) }])
  bad([f], [{ ...upload, ref: "a".repeat(33) }])
  for (const name of [undefined, "", "..", "end.", "x/y", "x\\y", "ß", "~file", "file%20name", "x?".repeat(121)]) bad([f], [{ ...upload, filename: name }])
  bad([f], [upload, upload])
  bad([f, { ...f, media: { ...ref, ref: "Next" } }], [upload, { ...upload, ref: "Next", filename: "different" }])
  bad([f, { ...f, media: { ...ref, ref: "Next" } }], [upload, { ...upload, ref: "Next", filename: "Z", filePath: "/other" }])
  bad([f], [{ kind: "retain", ref: "Cover", attachmentId: "201" }, { kind: "retain", ref: "Next", attachmentId: "201" }])
  bad([f], [{ ...upload, role: true }])
  bad([{ kind: "file", media: remote }])
  bad([{ kind: "thumbnail", media: remote }])
  bad([{ kind: "media-gallery", items: [{ media: { ...remote, attachment_id: "1" } }] }])
  bad([{ kind: "media-gallery", items: [{ media: remote, spoiler: null }] }])
  bad([{ kind: "media-gallery", items: [{ media: remote, description: "x".repeat(1025) }] }])
  bad([{ kind: "container", components: [{ kind: "container", components: [f] }] }])
  bad([{ kind: "container", components: [{ kind: "text", content: "123" }], accentColor: null }])
  bad([{ kind: "text", content: "🐈".repeat(4001) }])
  bad([{ kind: "section", components: [], accessory: { kind: "thumbnail", media: remote } }])
  bad([{ kind: "section", components: Array(4).fill({ kind: "text", content: "s" }), accessory: { kind: "thumbnail", media: remote } }])
  bad([{ kind: "section", components: [{ kind: "separator" }], accessory: { kind: "thumbnail", media: remote } }])
  bad([{ kind: "media-gallery", items: Array(11).fill({ media: remote }) }])
  bad([{ kind: "link-row", buttons: Array(6).fill({ label: "a", url: "https://abc.test" }) }])
  bad([{ kind: "link-row", buttons: [{ label: "a", url: "http://abc.test", disabled: false }] }])
  bad([{ kind: "request-row", buttons: [{ label: "", disabled: true }] }])
  bad([{ kind: "request-row", buttons: [{ label: "x", style: "premium" }] }])
  bad([{ kind: "request-row", buttons: [{ label: "x", custom_id: "raw" }] }])
  bad([{ kind: "separator", divider: null }])
  bad([{ kind: "container", components: Array(40).fill({ kind: "separator" }) }])
  const max = normalizeComponentMediaIntent({ components: [{ kind: "container", components: Array(39).fill({ kind: "separator" }) }] })
  assert.equal(max.counts.total, 40)
  const intent = normalizeComponentMediaIntent(sample)
  for (const candidates of [[], [bindings[0]], [...bindings, bindings[0]], [{ ref: "Kept", filename: "ＲＥＶＩＥＷ.png" }, bindings[0]], [bindings[1], { ref: "Cover", filename: "étude 1.pdf" }], [bindings[0], { ref: "Extra", filename: "unused" }]]) {
    assert.throws(() => resolveComponentMediaLayout(intent, candidates as typeof bindings), fixedError)
  }
  const uploaded = normalizeComponentMediaIntent({ components: [f], attachments: [upload] })
  assert.throws(() => resolveComponentMediaLayout(uploaded, [{ ref: "Cover", filename: "Z" }]), fixedError)
  assert.throws(() => resolveComponentMediaLayout({ ...intent, counts: { ...intent.counts, total: 1 } }, bindings), fixedError)
  assert.throws(() => reviewComponentMediaIntent({ ...intent, textCharacters: 3 }), fixedError)
  const resolved = resolveComponentMediaLayout(intent, bindings)
  assert.throws(() => compileComponentMediaLayout({ ...resolved, occurrences: [] }), fixedError)
  assert.throws(() => componentMediaDisplayProjection({ ...resolved, version: "another" } as unknown as ResolvedComponentMediaLayout), fixedError)
})

test("layout bytes apply to symbolic, resolved and canonical wire independently", () => {
  const groups = (count: number) => [{ kind: "media-gallery", items: Array(10).fill({ media: ref }) }].flatMap(node => Array(count).fill(node))
  const intent = normalizeComponentMediaIntent({ components: groups(7), attachments: [{ kind: "retain", ref: "Cover", attachmentId: "201" }] })
  assert.throws(() => resolveComponentMediaLayout(intent, [{ ref: "Cover", filename: "x".repeat(240) }]), fixedError)
  const long = "https://x.test/" + "x".repeat(1960)
  assert.throws(() => normalizeComponentMediaIntent({ components: [{ kind: "media-gallery", items: Array(10).fill({ media: { kind: "remote", url: long } }) }] }), fixedError)
  const text = { kind: "text", content: "🐈".repeat(3750) }
  const components = [text, ...Array(3).fill({ kind: "request-row", buttons: Array(5).fill({ label: "x" }) })]
  const resolved = resolveComponentMediaLayout(normalizeComponentMediaIntent({ components }), [])
  assert.throws(() => compileComponentMediaLayout(resolved, Array.from({ length: 15 }, (_, i) => idFor(i))), fixedError)
})

test("provider local identities require each independent source, own required evidence and complete inventory", () => {
  const bad = (components: unknown, attachments: unknown = [meta]) => assert.throws(() => snapshotComponentMediaResponse(components, attachments, "100"), fixedError)
  const omit = (row: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== key))
  for (const key of ["id", "type", "file", "name", "size", "spoiler"]) bad([omit(file, key)])
  for (const key of ["id", "attachment_id", "url"]) bad([{ ...file, file: omit(image, key) }])
  for (const key of ["id", "filename", "url", "proxy_url", "size"]) bad([file], [omit(meta, key)])
  for (const key of ["media", "description", "spoiler"]) bad([{ ...gallery, items: [omit(gallery.items[0]!, key)] }])
  const section = { type: 9, id: 1, components: [{ type: 10, id: 2, content: "Q" }], accessory: { type: 11, id: 3, media: image, spoiler: true, description: null } }
  for (const key of ["id", "media", "description", "spoiler"]) bad([{ ...section, accessory: omit(section.accessory, key) }])
  for (const value of [0, -1, 2 ** 32, 0.25, "1"]) bad([{ ...file, id: value }])
  for (const value of ["0", "00", "18446744073709551616", 123]) bad([{ ...file, file: { ...image, id: value } }])
  for (const value of [null, 1, "0", "901", "202"]) bad([{ ...file, file: { ...image, attachment_id: value } }])
  bad([file], [])
  bad([file], [meta, meta])
  bad([file], [meta, { ...meta, id: "202" }])
  bad([file], [{ ...meta, filename: "WRONG" }])
  bad([file, { ...gallery, id: file.id }])
  bad([{ ...section, accessory: { ...section.accessory, id: 2 } }])
  bad([{ ...file, name: "other.png" }])
  bad([{ ...file, size: 11 }])
  bad([{ ...file, file: { ...image, id: image.attachment_id, attachment_id: image.id } }])
  bad([{ ...file, unknown: "secret" }])
  bad([{ ...gallery, items: [{ ...gallery.items[0], callback: 1 }] }])
  for (const field of [{ content_scan_metadata: {} }, { content_scan_metadata: { flags: 1, unsafe: true } }, { content_scan_metadata: { flags: -1 } }, { width: -1 }, { height: 3.5 }, { placeholder_version: -1 }, { placeholder: "q".repeat(65) }, { content_type: {} }, { flags: -2 }, { proxy_url: "javascript:0" }, { extra: 1 }]) {
    bad([{ ...file, file: { ...image, ...field } }])
  }
  for (const field of [{ flags: 1 }, { ephemeral: true }, { is_spoiler: "yes" }, { flags: 8, is_spoiler: false }, { description: null }, { width: -1 }, { application: {} }, { clip_participants: [] }, { unknown: 1 }]) bad([file], [{ ...meta, ...field }])
  for (const url of [cdn + "#", cdn + "?", cdn + "?ex=00000001", cdn + "?ex=00000001&is=00000002&hm=" + sig, cdn + "?ex=0001&is=0000&hm=" + sig, signed + "&&", signed + "&hm=" + sig, signed.replace("hm=", "h%6d="), signed.replace(sig, "A".repeat(64)), cdn.replace("cdn.discordapp.com", "cdn.discordapp.com:443"), cdn.replace("cdn.", "user@cdn."), cdn.replace("/100/", "/101/"), cdn.replace("/201/", "/202/"), cdn.replace("/attachments/", "/other/../attachments/"), cdn.replace("review.png", "%72eview.png"), cdn.replace("review.png", "review.png%2f"), cdn.replace("cdn.", "evil."), cdn.replace("https:", "http:"), "attachment://other.png"]) {
    bad([{ ...file, file: { ...image, url } }])
    bad([file], [{ ...meta, url }])
  }
  bad([file], [{ ...meta, url: "attachment://review.png" }])
  const rotated = cdn + "?is=00000003&ex=00000004&hm=" + "e".repeat(64)
  const snap = (url: string) => snapshotComponentMediaResponse([{ ...file, file: { ...image, url } }], [{ ...meta, url }], "100")
  assert.deepEqual(componentMediaResponseWitness(snap(signed + "&")), componentMediaResponseWitness(snap(signed)))
  assert.deepEqual(componentMediaResponseWitness(snap(rotated)), componentMediaResponseWitness(snap(signed)))
  const good = snapshotComponentMediaResponse([{ ...file, file: { ...image, url: "attachment://review.png" }, name: null, size: null }, gallery], [meta], "100")
  assert.deepEqual(componentMediaResponseView(good).occurrences.map(item => item.attachmentId), ["201", "201"])
  assert.equal(componentMediaResponseView(good).observations[0]?.fileName, null)
  const withoutDesc = snapshotComponentMediaResponse([file], [omit(meta, "description")], "100")
  assert.equal(componentMediaResponseView(withoutDesc).attachments[0]?.descriptionPresent, false)
  bad([{ ...file, file: { ...image, placeholder: "x".repeat(COMPONENT_MEDIA_LIMITS.responseBytes) } }])
  let called = false
  bad([{ ...file, file: { get id() { called = true; return "901" } } }])
  bad([file], new Proxy([], { get() { called = true; return [] } }))
  assert.equal(called, false)
  assert.throws(() => componentMediaResponseView({} as typeof good), fixedError)
})

test("only canonical managed IDs in traversal order reach the wire", () => {
  const resolved = resolveComponentMediaLayout(normalizeComponentMediaIntent(sample), bindings)
  const ids = [idFor(0), idFor(1), idFor(2)]
  for (const candidate of [[], [idFor(0)], [...ids, idFor(3)], [idFor(1), idFor(0), idFor(2)], [idFor(0), idFor(0), idFor(2)], [idFor(0), idFor(1, Buffer.alloc(16, 4).toString("base64url")), idFor(2)]]) {
    assert.throws(() => compileComponentMediaLayout(resolved, candidate), fixedError)
  }
  for (const bad of [idFor(40), idFor(0).replace(".0.", ".00."), idFor(0).replace("gcm1", "dmcp1"), idFor(0) + "=", idFor(0).replace(route, route.slice(0, -1) + "R"), idFor(0).replace(route, "raw"), "custom"]) {
    assert.throws(() => parseComponentMediaButtonId(bad), fixedError)
  }
  assert.equal(parseComponentMediaButtonId(idFor(39)).index, 39)
  let called = false
  assert.throws(() => compileComponentMediaLayout(resolved, (() => { called = true }) as unknown as string[]), fixedError)
  assert.equal(called, false)
  for (const bad of [[{ type: 10, id: 1, content: "x" }], [{ type: 10, content: "x", id: 0 }], [{ type: 13, spoiler: false, name: null, file: { url: "attachment://x" } }], [{ type: 11, media: { url: "https://test/" }, spoiler: false, description: null }], [{ type: 1, components: [{ type: 2, style: 5, url: "https://test/", label: "T" }] }], [{ type: 1, components: [{ type: 2, disabled: false, style: 2, label: "S", custom_id: idFor(0) }, { type: 2, style: 5, url: "https://test/", label: "L", disabled: false }] }]]) assert.throws(() => assertCompiledComponentMediaLayout(bad), fixedError)
})

test("effect matching distinguishes source, caption, order, hierarchy and every button control", () => {
  const intent = normalizeComponentMediaIntent(sample)
  const resolved = resolveComponentMediaLayout(intent, bindings)
  const snapshot = snapshotComponentMediaResponse(synthetic(compileComponentMediaLayout(resolved, [idFor(0), idFor(1), idFor(2)])), [meta], "100")
  const original = JSON.stringify(sample)
  const mutations: readonly (readonly [string, string])[] = [
    ['"accentColor":0', '"accentColor":1'], ['"spoiler":true', '"spoiler":false'], ['"description":"Cover"', '"description":null'],
    ['"label":"First"', '"label":"Other"'], ['"style":"danger"', '"style":"success"'], ['"disabled":true', '"disabled":false'],
    ['"url":"https://link.test"', '"url":"https://link.test/other"'], ['"content":"X"', '"content":"Y"'], ['"kind":"separator"', '"kind":"separator","divider":false'],
    ['"kind":"separator"', '"kind":"separator","spacing":"large"'], ['"disabled":true}]', '"disabled":false}]'], ['v=1','v=2'],
  ]
  for (const [from, to] of mutations) {
    const value = JSON.parse(original.replace(from, to)) as ComponentMediaIntentInput
    const changed = resolveComponentMediaLayout(normalizeComponentMediaIntent(value), bindings)
    assert.equal(componentMediaResponseMatches(changed, snapshot), false, from)
    assert.equal(componentMediaLayoutsEqual(changed, resolved), false)
  }
  const reordered = structuredClone(sample)
  const top = reordered.components[0]!
  if (top.kind !== "container") assert.fail()
  const changed = resolveComponentMediaLayout(normalizeComponentMediaIntent({ ...sample, components: [{ ...top, components: [...top.components].reverse() }] }), bindings)
  assert.equal(componentMediaResponseMatches(changed, snapshot), false)
  const localOnly = resolveComponentMediaLayout(normalizeComponentMediaIntent({ components: [{ kind: "media-gallery", items: [{ media: ref, description: "Cover" }] }], attachments: sample.attachments }), bindings)
  const remoteCdn = snapshotComponentMediaResponse([{ ...gallery, items: [{ ...gallery.items[0], media: { url: cdn, id: "901" } }] }], [meta], "100")
  assert.equal(componentMediaResponseMatches(localOnly, remoteCdn), false)
  const warn = () => snapshotComponentMediaResponse([{ ...gallery, items: [{ ...gallery.items[0], media: { url: "HTTP://X.TEST", id: "901" } }] }], [meta], "100")
  assert.throws(warn, fixedError)
})

test("remote media origins and shared leaf semantics stay separate from legacy authority", () => {
  assert.equal(normalizeComponentMediaOrigin("http://media.test"), "http://media.test")
  assert.equal(normalizeComponentMediaUrl("HTTPS://MEDIA.test/photo"), "https://media.test/photo")
  for (const origin of ["http://*.test", "https://media.test/", "https://media.test?a", "https://MEDIA.test"]) assert.throws(() => normalizeComponentMediaOrigin(origin), fixedError)
  for (const url of ["file:///private", "https://u:p@x.test/a", "https://x.test/%00", "https://x.test/\\a", "https://x.test/%qq", "https://x.test/" + "a".repeat(2048)]) assert.throws(() => normalizeComponentMediaUrl(url), fixedError)
  const shared = [{ kind: "container", components: [{ kind: "text", content: "old" }, { kind: "separator" }] }]
  assert.deepEqual(normalizeComponentMediaIntent({ components: shared }).components, normalizeComponentLayout(shared))
  assert.throws(() => normalizeComponentLayout([{ kind: "text", content: "x" }, { kind: "file", media: ref }]))
})

test("input ownership, capture budgets, full Unicode lengths and distinct field presence", () => {
  const shape = { components: [{ kind: "text", content: "original" }] }
  const intent = normalizeComponentMediaIntent(shape)
  shape.components[0]!.content = "caller mutation"
  assert.equal(reviewComponentMediaIntent(intent).text, "original")
  assert.throws(() => normalizeComponentMediaIntent({ ...shape, layoutFormat: "media" }), fixedError)
  const unicode: string = "🐈".repeat(4000)
  assert.equal(normalizeComponentMediaIntent({ components: [{ kind: "text", content: unicode }] }).textCharacters, 4000)
  const item = (description?: string | null) => ({ media: remote, ...(description === undefined ? {} : { description }) })
  const normalized = (entry: unknown) => normalizeComponentMediaIntent({ components: [{ kind: "media-gallery", items: [entry] }] })
  assert.deepEqual(normalized(item()).components, normalized(item(null)).components)
  assert.throws(() => normalized(item("")), fixedError)
  assert.equal(reviewComponentMediaIntent(normalized(item("🐈".repeat(1024)))).altTextCharacters, 1024)
  assert.throws(() => captureComponentMediaValue(Array(1001).fill(null)), fixedError)
  assert.throws(() => captureComponentMediaValue(Object.fromEntries(Array.from({ length: 129 }, (_, i) => [i, true]))), fixedError)
  assert.throws(() => captureComponentMediaValue(Array.from({ length: 40 }, () => Array(1000).fill(0))), fixedError)
  let nested: unknown = 0
  for (let i = 0; i <= COMPONENT_MEDIA_LIMITS.captureDepth; i++) nested = [nested]
  assert.throws(() => captureComponentMediaValue(nested), fixedError)
  const many = Array.from({ length: 11 }, (_, i) => ({ kind: "retain", ref: "R" + i, attachmentId: String(i + 1) }))
  assert.throws(() => normalizeComponentMediaIntent({ components: shape.components, attachments: many }), fixedError)
  const simple = { type: 10, id: 0xffff_ffff, content: "X" }
  const snapshot = snapshotComponentMediaResponse([simple], [], "100")
  assert.equal(componentMediaResponseView(snapshot).display.components[0]?.kind, "text")
  const malformed = Object.assign([{ type: 10, id: 1, content: "x" }], { extra: true })
  assert.throws(() => snapshotComponentMediaResponse(malformed, [], "100"), fixedError)
})

test("component media match alone leaves complete selected attachment and terminal receipt checks to the service", () => {
  const expected = resolveComponentMediaLayout(normalizeComponentMediaIntent({
    components: [{ kind: "file", media: ref, spoiler: true }],
    attachments: [{ kind: "retain", ref: "Cover", attachmentId: "201" }],
  }), [bindings[0]!])
  const changedId = "999"
  const changedUrl = cdn.replace("/201/", "/999/")
  const changed = snapshotComponentMediaResponse([{ ...file, file: { ...image, attachment_id: changedId, url: changedUrl } }], [{ ...meta, id: changedId, url: changedUrl }], "100")
  assert.equal(componentMediaResponseMatches(expected, changed), true)
  assert.deepEqual(componentMediaResponseView(changed).occurrences.map(entry => entry.attachmentId), [changedId])
  assert.equal(componentMediaResponseView(changed).attachments[0]?.id, changedId)
  assert.notDeepEqual(componentMediaResponseWitness(changed), componentMediaResponseWitness(snapshotComponentMediaResponse([file], [meta], "100")))
})

test("provider button disabled defaults false only for an omitted field", () => {
  const layout = (disabled: boolean) => resolveComponentMediaLayout(normalizeComponentMediaIntent({
    components: [{ kind: "section", components: [{ kind: "text", content: "Ask" }], accessory: { kind: "request-button", label: "Open", disabled } }],
  }), [])
  const observed = { type: 9, id: 1, components: [{ type: 10, id: 2, content: "Ask" }], accessory: { type: 2, id: 3, label: "Open", style: 2, custom_id: idFor(0) } }
  const snapshot = snapshotComponentMediaResponse([observed], [], "100")
  assert.equal(componentMediaResponseMatches(layout(false), snapshot), true)
  assert.equal(componentMediaResponseMatches(layout(true), snapshot), false)
  assert.equal(componentMediaResponseView(snapshot).requestButtons[0]?.disabled, false)
  assert.throws(() => snapshotComponentMediaResponse([{ ...observed, accessory: { ...observed.accessory, disabled: null } }], [], "100"), fixedError)
})

test("Thumbnail and Gallery enforce the request alt minimum and preserve observed empty alt", () => {
  const text = { kind: "text", content: "Cover" }
  const section = (description: string | null) => ({ kind: "section", components: [text], accessory: { kind: "thumbnail", media: remote, description } })
  const gallery = (description: string | null) => ({ kind: "media-gallery", items: [{ media: remote, description }] })
  const media = { url: remote.url }
  const providerMedia = { ...media, id: "202" }
  const nullAlt = resolveComponentMediaLayout(normalizeComponentMediaIntent({ components: [section(null), gallery(null)] }), [])
  const nullableWire = compileComponentMediaLayout(nullAlt)
  assert.deepEqual(nullableWire, [
    { type: 9, components: [{ type: 10, content: "Cover" }], accessory: { type: 11, media, description: null, spoiler: false } },
    { type: 12, items: [{ media, description: null, spoiler: false }] },
  ])
  assertCompiledComponentMediaLayout(nullableWire)
  for (const node of [section(""), gallery("")]) assert.throws(() => normalizeComponentMediaIntent({ components: [node] }), fixedError)
  for (const node of [
    { type: 9, components: [{ type: 10, content: "Cover" }], accessory: { type: 11, media, description: "", spoiler: false } },
    { type: 12, items: [{ media, description: "", spoiler: false }] },
  ]) assert.throws(() => assertCompiledComponentMediaLayout([node]), fixedError)
  const snapshot = snapshotComponentMediaResponse([
    { type: 9, id: 1, components: [{ type: 10, id: 2, content: "Cover" }], accessory: { type: 11, id: 3, media: providerMedia, description: "", spoiler: false } },
    { type: 12, id: 4, items: [{ media: providerMedia, description: "", spoiler: false }] },
  ], [], "100")
  const observed = componentMediaResponseView(snapshot).display
  const [first, second] = observed.components
  if (first?.kind !== "section" || first.accessory.kind !== "thumbnail" || second?.kind !== "media-gallery") assert.fail()
  assert.equal(first.accessory.description, "")
  assert.equal(second.items[0]?.description, "")
  assert.equal(componentMediaResponseMatches(nullAlt, snapshot), false)
  assert.throws(() => compileComponentMediaLayout({ ...nullAlt, components: observed.components }), fixedError)
})
