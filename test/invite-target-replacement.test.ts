import assert from "node:assert/strict"
import test from "node:test"
import { inviteTargetUsersView, snapshotInviteTargetUsers } from "../src/invite-target-audit.js"
import { normalizeInviteTargetChangeRequest } from "../src/invite-target-change.js"

const CONTEXT = { guildId: "100", channelId: "200", inviteRef: `iref_hmac_sha256_${"a".repeat(64)}` }
const REQUEST = { ...CONTEXT, action: "replace" as const, userIds: ["4", "2"], auditReason: "Review complete replacement", operationKey: "replacement-helper-key-0001" }
async function helper() { const h = await import("../src/invite-target-replacement.js").catch(() => null); assert.ok(h, "Complete replacement helper must exist"); return h }
function snapshot(ids: readonly string[]) { return snapshotInviteTargetUsers(`user_id\n${ids.join("\n")}\n`) }

test("replacement delta preserves complete handles and distinguishes additions removals and desired IDs", async () => {
  const h = await helper(), before = snapshot(["1", "2", "3"]), delta = h.deriveInviteTargetReplacementDelta(before, REQUEST.userIds)
  assert.equal(delta.before, before); assert.deepEqual(delta.requestedUserIds, ["2", "4"])
  assert.deepEqual(delta.addedUserIds, ["4"]); assert.deepEqual(delta.removedUserIds, ["1", "3"]); assert.deepEqual(delta.changedUserIds, ["1", "3", "4"])
  assert.equal(delta.beforeUserCount, 3); assert.equal(delta.afterUserCount, 2); assert.equal(delta.noOp, false)
  assert.deepEqual(inviteTargetUsersView(delta.after).userIds, ["2", "4"]); assert.equal(Object.isFrozen(delta.changedUserIds), true)
  const noOp = h.deriveInviteTargetReplacementDelta(before, ["3", "1", "2"])
  assert.equal(noOp.after, before); assert.equal(noOp.noOp, true); assert.deepEqual(noOp.changedUserIds, [])
})

test("replacement supports disjoint complete10000 sets and all20000 changed IDs without generic recapture", async () => {
  const h = await helper(), beforeIds = Array.from({ length: 10000 }, (_, i) => String(i + 1)), desired = Array.from({ length: 10000 }, (_, i) => String(i + 10001))
  const delta = h.deriveInviteTargetReplacementDelta(snapshot(beforeIds), desired)
  assert.equal(delta.addedUserIds.length, 10000); assert.equal(delta.removedUserIds.length, 10000); assert.equal(delta.changedUserIds.length, 20000)
  assert.deepEqual(delta.changedUserIds.slice(-2), ["19999", "20000"])
  assert.equal(h.captureInviteTargetReplacementValue({ addedUserIds: delta.addedUserIds, removedUserIds: delta.removedUserIds }).removedUserIds.length, 10000)
  assert.equal(h.captureInviteTargetManagementValue({ action: "replace", changedUserIds: delta.changedUserIds }).changedUserIds.length, 20000)
  assert.throws(() => h.captureInviteTargetManagementValue({ action: "add", userIds: desired }))
  assert.throws(() => h.captureInviteTargetReplacementValue(Array(20001).fill(null)))
})

test("replacement classifier and normalized request retain old native semantics and exact closed fields", async () => {
  const h = await helper(), raw = { ...REQUEST, userIds: [...REQUEST.userIds], acknowledgePersistentGrants: true }
  const normalized = h.normalizeInviteTargetManagementRequest(raw)
  assert.equal(normalized.action, "replace"); assert.deepEqual(normalized.userIds, ["2", "4"]); assert.equal(Object.isFrozen(normalized), true)
  raw.userIds[0] = "999"; assert.deepEqual(normalized.userIds, ["2", "4"])
  assert.equal(h.classifyInviteTargetManagementAction(REQUEST), "replace")
  for (const action of ["add", "remove"] as const) {
    const native = { ...REQUEST, action }
    assert.deepEqual(h.normalizeInviteTargetManagementRequest(native), normalizeInviteTargetChangeRequest(native))
    assert.throws(() => h.normalizeInviteTargetManagementRequest({ ...native, userIds: Array.from({ length: 1001 }, (_, i) => String(i + 1)) }))
  }
  for (const patch of [{ action: "set" }, { action: undefined }, { userIds: [] }, { userIds: ["2", "2"] }, { userIds: ["02"] }, { userIds: ["0"] }, { userIds: ["18446744073709551616"] }, { acknowledgePersistentGrants: false }, { acknowledgePersistentGrants: undefined }, { operationKeyHash: "sha256:caller" }, { csv: "user_id\n2\n" }, { filePath: "/private/path" }, { roleIds: [] }]) assert.throws(() => h.normalizeInviteTargetManagementRequest({ ...REQUEST, ...patch }))
})

test("replacement CSV encoder owns canonical bounded structured IDs before stringification", async () => {
  const h = await helper()
  assert.equal(h.encodeInviteTargetReplacementCsv(["10", "2"]), "user_id\n2\n10\n")
  const maximum = Array.from({ length: 10000 }, (_, i) => String(18446744073709551615n - BigInt(i)))
  assert.equal(h.encodeInviteTargetReplacementCsv(maximum).split("\n").length, 10002)
  assert.ok(Buffer.byteLength(h.encodeInviteTargetReplacementCsv(maximum), "utf8") <= 262144)
  assert.deepEqual(h.normalizeInviteTargetReplacementUserIds([]), [])
  for (const value of [[], ["1", "1"], ["01"], ["18446744073709551616"], Array.from({ length: 10001 }, (_, i) => String(i + 1))]) assert.throws(() => h.encodeInviteTargetReplacementCsv(value))
  assert.throws(() => h.deriveInviteTargetReplacementDelta(snapshot([]), ["1"]))
  assert.throws(() => h.deriveInviteTargetReplacementDelta({} as never, ["1"]))
})

test("replacement own capture refuses callbacks inherited hooks sparse arrays and invalid graph shapes", async () => {
  const h = await helper(); let callbacks = 0
  const proxy = new Proxy(["1"], { ownKeys() { callbacks++; return [] }, getPrototypeOf() { callbacks++; return Array.prototype } })
  const accessor = Object.defineProperty(["1"], "0", { enumerable: true, get() { callbacks++; return "1" } })
  const extra = Object.assign(["1"], { future: true }), unsupported = Object.setPrototypeOf(["1"], Object.create(Array.prototype))
  for (const value of [proxy, accessor, extra, unsupported, ["1", , "2"], Object.assign(["1"], { toJSON() { callbacks++ } })]) assert.throws(() => h.encodeInviteTargetReplacementCsv(value as never))
  for (const value of [Object.create(REQUEST), new Proxy(REQUEST, { ownKeys() { callbacks++; return [] } }), Object.defineProperty({ ...REQUEST }, "action", { enumerable: true, get() { callbacks++; return "replace" } })]) assert.throws(() => h.normalizeInviteTargetManagementRequest(value))
  for (const prototype of [Object.prototype, Array.prototype]) {
    Object.defineProperty(prototype, "toJSON", { configurable: true, get() { callbacks++; throw new Error("PRIVATE_REPLACEMENT_HOOK") } })
    try { assert.throws(() => h.encodeInviteTargetReplacementCsv(["1"])); assert.throws(() => h.captureInviteTargetReplacementValue({ value: [] })) }
    finally { delete (prototype as Record<string, unknown>).toJSON }
  }
  const previous = Object.getPrototypeOf(Array.prototype)
  const alien = Object.create(previous); Object.defineProperty(alien, "toJSON", { get() { callbacks++; throw new Error("PRIVATE_ANCESTOR") } })
  try { Object.setPrototypeOf(Array.prototype, alien); assert.throws(() => h.encodeInviteTargetReplacementCsv(["1"])) } finally { Object.setPrototypeOf(Array.prototype, previous) }
  assert.equal(callbacks, 0)
})

test("replacement retains both independently optional acknowledgements and unchanged finite normalization", async () => {
  const h = await helper(), finite = h.normalizeInviteTargetManagementRequest(REQUEST), finiteJson = JSON.stringify(finite)
  assert.equal(Object.hasOwn(finite, "acknowledgeReusableInvite"), false); assert.equal(Object.hasOwn(finite, "acknowledgePersistentGrants"), false)
  for (const acknowledgements of [{}, { acknowledgePersistentGrants: true }, { acknowledgeReusableInvite: true }, { acknowledgePersistentGrants: true, acknowledgeReusableInvite: true }]) {
    const raw = { ...REQUEST, ...acknowledgements }, normalized = h.normalizeInviteTargetManagementRequest(raw)
    assert.deepEqual(normalized, { ...finite, ...acknowledgements })
    for (const name of ["acknowledgePersistentGrants", "acknowledgeReusableInvite"]) assert.equal(Object.hasOwn(normalized, name), Object.hasOwn(acknowledgements, name))
    raw.userIds = ["99"]; assert.deepEqual(normalized.userIds, ["2", "4"])
    if (!Object.keys(acknowledgements).length) assert.equal(JSON.stringify(normalized), finiteJson)
  }
})

test("replacement reusable acknowledgement is closed own true and never a callback or transport payload", async () => {
  const h = await helper(); let callbacks = 0
  for (const acknowledgeReusableInvite of [false, null, undefined, "true", 1]) assert.throws(() => h.normalizeInviteTargetManagementRequest({ ...REQUEST, acknowledgeReusableInvite }))
  for (const raw of [Object.defineProperty({ ...REQUEST }, "acknowledgeReusableInvite", { enumerable: true, get() { callbacks++; return true } }), Object.defineProperty({ ...REQUEST }, "acknowledgeReusableInvite", { value: true }), Object.assign(Object.create({ acknowledgeReusableInvite: true }), REQUEST), new Proxy({ ...REQUEST, acknowledgeReusableInvite: true }, { ownKeys() { callbacks++; return [] } })]) assert.throws(() => h.normalizeInviteTargetManagementRequest(raw))
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, "acknowledgeReusableInvite")
  try {
    Object.defineProperty(Object.prototype, "acknowledgeReusableInvite", { configurable: true, get() { callbacks++; return true } })
    assert.throws(() => h.normalizeInviteTargetManagementRequest(REQUEST))
  } finally { if (previous) Object.defineProperty(Object.prototype, "acknowledgeReusableInvite", previous); else Reflect.deleteProperty(Object.prototype, "acknowledgeReusableInvite") }
  assert.equal(callbacks, 0); assert.equal(h.encodeInviteTargetReplacementCsv(["2", "4"]), "user_id\n2\n4\n")
})
