import assert from "node:assert/strict"
import test from "node:test"
import { Ajv2020 } from "ajv/dist/2020.js"
import { componentMediaLayoutInputSchema, componentMediaResolvedLayoutMcpSchema } from "../src/component-media-mcp-contract.js"
import {
  assertCompiledComponentMediaLayout,
  compileComponentMediaLayout,
  componentMediaResponseMatches,
  normalizeComponentMediaIntent,
  resolveComponentMediaLayout,
  snapshotComponentMediaResponse,
} from "../src/component-media-layout.js"

const url = "https://link.test/"
const emoji = (name: string) => ({ kind: "unicode", name })
const resolved = (components: unknown) => resolveComponentMediaLayout(normalizeComponentMediaIntent({ components }), [])
const linkRow = (...buttons: unknown[]) => [{ kind: "link-row", buttons }]
const nativeLink = { type: 2, style: 5, disabled: false, url }
const nativeRow = (button: object) => [{ type: 1, components: [button] }]
const observedRow = (button: object) => [{ type: 1, id: 1, components: [{ ...button, id: 2 }] }]

test("a labelled Unicode link has exact authored, compiled, and observed projections", () => {
  const layout = resolved(linkRow({ label: "Visit", url, disabled: true, emoji: emoji("👩🏽‍💻") }))
  assert.deepEqual(layout.components, linkRow({ label: "Visit", url, disabled: true, emoji: emoji("👩🏽‍💻") }))
  const button = { type: 2, style: 5, label: "Visit", disabled: true, url, emoji: { name: "👩🏽‍💻" } }
  const wire = compileComponentMediaLayout(layout)
  assert.deepEqual(wire, nativeRow(button))
  assertCompiledComponentMediaLayout(wire)
  const observed = snapshotComponentMediaResponse(observedRow({
    ...button, emoji: { name: "👩🏽‍💻", id: null, animated: false },
  }), [], "100")
  assert.equal(componentMediaResponseMatches(layout, observed), true)
  assert.equal(componentMediaResponseMatches(resolved(linkRow({ label: "Visit", url, disabled: true })), observed), false)
})

test("an emoji-only link omits label in rows and section accessories", () => {
  const button = { ...nativeLink, emoji: { name: "🇺🇸" } }
  const layout = resolved(linkRow({ url, emoji: emoji("🇺🇸") }))
  const section = resolved([{
    kind: "section", components: [{ kind: "text", content: "Read this" }],
    accessory: { kind: "link-button", url, emoji: emoji("🇺🇸") },
  }])
  assert.deepEqual(compileComponentMediaLayout(layout), nativeRow(button))
  assert.deepEqual(compileComponentMediaLayout(section), [{
    type: 9, components: [{ type: 10, content: "Read this" }], accessory: button,
  }])
  assertCompiledComponentMediaLayout(nativeRow(button))
  assert.equal(componentMediaResponseMatches(layout, snapshotComponentMediaResponse(observedRow(button), [], "100")), true)
  const observedSection = [{
    type: 9, id: 1, components: [{ type: 10, id: 2, content: "Read this" }], accessory: {
      ...button, id: 3, emoji: { name: "🇺🇸", id: null, animated: false },
    },
  }]
  assert.equal(componentMediaResponseMatches(section, snapshotComponentMediaResponse(observedSection, [], "100")), true)
  for (const label of ["", " ", null, 42]) {
    assert.throws(() => resolved(linkRow({ url, label, emoji: emoji("🇺🇸") })))
    assert.throws(() => snapshotComponentMediaResponse(observedRow({ ...button, label }), [], "100"))
  }
})

test("a label-only link keeps the original property order and exact native body", () => {
  assert.equal(JSON.stringify(compileComponentMediaLayout(resolved(linkRow({ label: "Visit", url })))),
    '[{"type":1,"components":[{"type":2,"style":5,"label":"Visit","disabled":false,"url":"https://link.test/"}]}]')
})

test("Unicode names require one bounded NFC emoji grapheme and closed data", () => {
  const atLimit = "😀" + "\uFE0F".repeat(31)
  for (const name of ["😀", "1️⃣", "🇺🇸", "👩🏽‍💻", atLimit]) {
    assert.doesNotThrow(() => resolved(linkRow({ url, emoji: emoji(name) })))
  }
  let traps = 0
  const unexpectedAccess = () => { ++traps; throw Error("private sentinel") }
  for (const value of [
    null, [], emoji(""), emoji("hello"), emoji("😀😀"), emoji("😀 "), emoji("😀\0"), emoji("\ud800"),
    emoji("😀e\u0301"), emoji(atLimit + "\uFE0F"), { kind: "custom", name: "😀" },
    { ...emoji("😀"), id: null }, { ...emoji("😀"), animated: false },
    { kind: "unicode", get name() { return unexpectedAccess() } },
    new Proxy(emoji("😀"), { getOwnPropertyDescriptor: unexpectedAccess }),
  ]) {
    assert.throws(() => resolved(linkRow({ url, emoji: value })), {
      name: "RangeError", message: "Discord component media evidence is invalid or unavailable",
    })
  }
  assert.equal(traps, 0)
  assert.throws(() => resolved(linkRow({ url })))
  assert.throws(() => resolved([{ kind: "request-row", buttons: [{ emoji: emoji("😀") }] }]))
})

test("observed Unicode null and false defaults do not broaden canonical native preflight", () => {
  const name = "😀"
  const layout = resolved(linkRow({ label: "Visit", url, emoji: emoji(name) }))
  const button = { ...nativeLink, label: "Visit" }
  for (const allowed of [{ name }, { name, id: null }, { name, animated: false }, { name, id: null, animated: false }]) {
    assert.equal(componentMediaResponseMatches(layout, snapshotComponentMediaResponse(observedRow({ ...button, emoji: allowed }), [], "100")), true)
  }
  for (const invalid of [
    null, [], {}, { name, id: "123" }, { name, id: 0 }, { name, animated: true }, { name, animated: null },
    { name, kind: "unicode" }, { name: "ordinary" }, { name: null, id: null },
  ]) {
    assert.throws(() => snapshotComponentMediaResponse(observedRow({ ...button, emoji: invalid }), [], "100"))
  }
  for (const noncanonical of [{ name, id: null }, { name, animated: false }]) {
    assert.throws(() => assertCompiledComponentMediaLayout(nativeRow({ ...button, emoji: noncanonical })))
  }
  for (const changed of [button, { ...button, emoji: { name: "😎" } }]) {
    assert.equal(componentMediaResponseMatches(layout, snapshotComponentMediaResponse(observedRow(changed), [], "100")), false)
  }
})

test("published input and resolved schemas both enforce the link presentation requirement", () => {
  for (const schema of [componentMediaLayoutInputSchema, componentMediaResolvedLayoutMcpSchema]) {
    const compiled = new Ajv2020({ strict: false }).compile(schema.toJSONSchema())
    for (const value of [
      linkRow({ url, disabled: false, emoji: emoji("1️⃣") }),
      linkRow({ url, disabled: false, label: "Visit", emoji: emoji("1️⃣") }),
      linkRow({ url, disabled: false, label: "Visit" }),
      ...["👨‍👩‍👧‍👦", "🇺🇸", "👩🏽‍💻", "😀" + "\uFE0F".repeat(31)].map(name => linkRow({ url, disabled: false, emoji: emoji(name) })),
    ]) {
      assert.equal(compiled(value), true, JSON.stringify(compiled.errors))
      assert.equal(schema.safeParse(value).success, true)
    }
    for (const value of [
      linkRow({ url, disabled: false }),
      linkRow({ url, disabled: false, label: "", emoji: emoji("1️⃣") }),
      linkRow({ url, disabled: false, label: "   ", emoji: emoji("1️⃣") }),
      linkRow({ url, disabled: false, label: null, emoji: emoji("1️⃣") }),
      linkRow({ url, disabled: false, emoji: { ...emoji("1️⃣"), id: null } }),
      linkRow({ url, disabled: false, emoji: emoji("ordinary text") }),
      linkRow({ url, disabled: false, emoji: emoji("😀\n") }),
      linkRow({ url, disabled: false, emoji: emoji("😀\ud800") }),
      linkRow({ url, disabled: false, emoji: emoji("😀" + "\uFE0F".repeat(32)) }),
      [{ kind: "request-row", buttons: [{ disabled: false, style: "secondary", emoji: emoji("1️⃣") }] }],
    ]) {
      assert.equal(compiled(value), false)
      assert.equal(schema.safeParse(value).success, false)
    }
    for (const name of ["😀😀", "😀\u0340"]) {
      const value = linkRow({ url, disabled: false, emoji: emoji(name) })
      assert.equal(compiled(value), true)
      assert.equal(schema.safeParse(value).success, false)
    }
  }
})

const managedId = "gcm1.W7dbcpWecsXg04bQPWAFlg.0.XlgbDkRsxEZFBJkJE87_UA"
const requestRow = (button: object) => [{ kind: "request-row", buttons: [button] }]

for (const family of [
  { kind: "link", layout: linkRow, authoredFields: { url }, wireFields: nativeLink, ids: [] },
  {
    kind: "managed request", layout: requestRow, authoredFields: { style: "primary" },
    wireFields: { type: 2, style: 1, disabled: false, custom_id: managedId }, ids: [managedId],
  },
]) {
  test(`decorated ${family.kind} labels reject embedded controls in authored, native and observed layouts`, () => {
    for (const label of ["Read\tmore", "Read\u0085more"]) {
      const authored = family.layout({ ...family.authoredFields, label, emoji: emoji("🧭") })
      const wire = { ...family.wireFields, label, emoji: { name: "🧭" } }
      assert.throws(() => resolved(authored))
      assert.throws(() => assertCompiledComponentMediaLayout(nativeRow(wire)))
      assert.throws(() => snapshotComponentMediaResponse(observedRow(wire), [], "100"))

      const oldAuthored = resolved(family.layout({ ...family.authoredFields, label }))
      const oldWire = compileComponentMediaLayout(oldAuthored, family.ids)
      assert.deepEqual(oldWire, nativeRow({ ...family.wireFields, label }))
      assertCompiledComponentMediaLayout(oldWire)
      const observed = snapshotComponentMediaResponse(observedRow({ ...family.wireFields, label }), [], "100")
      assert.equal(componentMediaResponseMatches(oldAuthored, observed), true)
    }
  })

  test(`decorated ${family.kind} labels have matching scalar and control rules in published and runtime schemas`, () => {
    for (const schema of [componentMediaLayoutInputSchema, componentMediaResolvedLayoutMcpSchema]) {
      const advertised = new Ajv2020({ strict: false }).compile(schema.toJSONSchema())
      const layout = (label: string) => family.layout({ ...family.authoredFields, disabled: false, label, emoji: emoji("🧭") })
      for (const label of ["Read 🧭", "続ける"]) {
        assert.equal(advertised(layout(label)), true)
        assert.equal(schema.safeParse(layout(label)).success, true)
      }
      for (const label of ["Read\tmore", "Read\u0085more", "Read\ud800", "Read\udfff"]) {
        const value = layout(label)
        assert.equal(schema.safeParse(value).success, false)
        assert.equal(advertised(value), false, JSON.stringify(label))
      }
    }
  })
}
