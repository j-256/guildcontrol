import assert from "node:assert/strict"
import test from "node:test"
import { normalizeApplicationTags, projectApplicationTagEvidence } from "../src/application-tags.js"
const APP = "100000000000000001", BOT = "100000000000000002"
test("application tags preserve exact membership, sort codepoints and copy frozen arrays", () => {
  const input = ["z", " A ", "é", "é", "😀", "\ue000"]
  assert.throws(() => normalizeApplicationTags(input))
  const tags = ["😀", "\ue000", "é", "é", " A "]
  const result = normalizeApplicationTags(tags)
  assert.deepEqual(result, [" A ", "é", "é", "\ue000", "😀"])
  tags[0] = "changed"; assert.equal(result.at(-1), "😀"); assert.ok(Object.isFrozen(result))
  assert.deepEqual(normalizeApplicationTags([]), [])
  assert.deepEqual(normalizeApplicationTags(["a".repeat(20)]), ["a".repeat(20)])
  assert.throws(() => normalizeApplicationTags(["😀".repeat(11)]))
})
test("application tags refuse malformed, duplicate and hostile arrays without callbacks", () => {
  let callbacks = 0
  const accessor = ["a"]; Object.defineProperty(accessor, "0", { get() { callbacks++; return "a" } })
  const proxy = new Proxy([], { get() { callbacks++; throw Error("private") }, ownKeys() { callbacks++; return [] } })
  const extra = Object.assign(["a"], { extra: true })
  for (const value of [undefined, null, {}, "a", ["a", "a"], [""], [" \t"], ["a\n"], ["\ud800"], ["a".repeat(21)], new Array(1), accessor, proxy, extra, Object.setPrototypeOf(["a"], null)]) assert.throws(() => normalizeApplicationTags(value))
  assert.equal(callbacks, 0)
})
test("application tag projection distinguishes omitted from explicit empty and requires exact bot identity", () => {
  assert.deepEqual(projectApplicationTagEvidence({ id: APP, bot: { id: BOT, bot: true }, tags: ["z", "a"] }), { applicationId: APP, botId: BOT, tags: ["a", "z"], coverage: "reported" })
  assert.deepEqual(projectApplicationTagEvidence({ id: APP, bot: { id: BOT, bot: true } }), { applicationId: APP, botId: BOT, tags: null, coverage: "omitted" })
  assert.deepEqual(projectApplicationTagEvidence({ id: APP, bot: { id: BOT, bot: true }, tags: [] }).tags, [])
  for (const raw of [{ id: APP, bot: { id: BOT, bot: true }, tags: null }, { id: "01", bot: { id: BOT, bot: true } }, { id: APP, bot: { id: BOT } }, { id: APP, bot: { id: BOT, bot: false } }, { id: APP, bot: null }, { id: APP, bot: { id: "18446744073709551616", bot: true } }]) assert.throws(() => projectApplicationTagEvidence(raw))
})
test("application tag projection selects own descriptors without traversing unrelated profile metadata", () => {
  let callbacks = 0
  const raw = { id: APP, bot: { id: BOT, bot: true }, tags: ["tag"] }
  for (const field of ["owner", "team", "description"]) Object.defineProperty(raw, field, { enumerable: true, get() { callbacks++; throw Error("private") } })
  Object.defineProperty(raw.bot, "username", { get() { callbacks++; throw Error("private") } })
  assert.deepEqual(projectApplicationTagEvidence(raw).tags, ["tag"])
  for (const key of ["id", "bot", "tags"]) {
    const hostile = { id: APP, bot: { id: BOT, bot: true }, tags: ["tag"] }
    Object.defineProperty(hostile, key, { get() { callbacks++; throw Error("private") } })
    assert.throws(() => projectApplicationTagEvidence(hostile))
  }
  const inherited = Object.assign(Object.create({ tags: [] }), { id: APP, bot: { id: BOT, bot: true } })
  assert.throws(() => projectApplicationTagEvidence(inherited))
  assert.throws(() => projectApplicationTagEvidence(new Proxy(raw, { getPrototypeOf() { callbacks++; throw Error("private") } })))
  assert.equal(callbacks, 0)
})

test("application tags reject inherited serialization hooks and hidden selected fields with zero callbacks", () => {
  let callbacks = 0
  const raw = { id: APP, bot: { id: BOT, bot: true } }
  for (const property of ["id", "bot"]) {
    const hidden = { ...raw }; Object.defineProperty(hidden, property, { value: hidden[property as keyof typeof hidden], enumerable: false })
    assert.throws(() => projectApplicationTagEvidence(hidden))
  }
  for (const prototype of [Object.prototype, Array.prototype]) {
    Object.defineProperty(prototype, "toJSON", { configurable: true, get() { callbacks++; throw Error("private") } })
    try { assert.throws(() => normalizeApplicationTags(["tag"])) }
    finally { Reflect.deleteProperty(prototype, "toJSON") }
  }
  const result = projectApplicationTagEvidence({ ...raw, owner: new Proxy({}, { ownKeys() { callbacks++; throw Error("private") } }) })
  assert.equal(result.coverage, "omitted"); assert.equal(callbacks, 0)
})
