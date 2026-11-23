import assert from "node:assert/strict"
import test from "node:test"
import { inviteTargetUsersView, snapshotInviteTargetUsers } from "../src/invite-target-audit.js"

async function helper() {
  const h = await import("../src/invite-target-change.js").catch(() => null)
  assert.ok(h, "invite target-change pure helper must exist")
  return h
}
const CONTEXT = { guildId: "100", channelId: "200", inviteRef: `iref_hmac_sha256_${"a".repeat(64)}` }
const REQUEST = { ...CONTEXT, action: "add" as const, userIds: ["10", "2"], auditReason: "Reviewed recipient change", operationKey: "target-change-request-0001" }
function snapshot(ids: readonly string[]) { return snapshotInviteTargetUsers(`user_id\n${ids.join("\n")}${ids.length ? "\n" : ""}`) }

test("native delta retains trusted snapshot identity and derives actual changes from the complete aggregate", async () => {
  const h = await helper(), before = snapshot(Array.from({ length: 2000 }, (_, i) => String(i + 1)))
  const delta = h.deriveInviteTargetChangeDelta(before, { action: "add", userIds: ["2001", "2"] })
  assert.equal(delta.before, before)
  assert.deepEqual(delta.requestedUserIds, ["2", "2001"])
  assert.deepEqual(delta.changedUserIds, ["2001"])
  assert.equal(delta.beforeUserCount, 2000)
  assert.equal(delta.afterUserCount, 2001)
  assert.equal(delta.noOp, false)
  assert.equal(inviteTargetUsersView(delta.after).userIds.at(-1), "2001")
  assert.equal(Object.isFrozen(delta), true)
  assert.equal(Object.isFrozen(delta.changedUserIds), true)
})

test("closed request authority and transport normalizers keep exact field ownership and canonical IDs", async () => {
  const h = await helper(), raw = { ...REQUEST, userIds: [...REQUEST.userIds], acknowledgePersistentGrants: true }
  const result = h.normalizeInviteTargetChangeRequest(raw)
  assert.deepEqual(result, { ...REQUEST, userIds: ["2", "10"], acknowledgePersistentGrants: true, operationKeyHash: "sha256:a6c1e0a61c998467834a996088df5220d5e0da19ad53f10e3dc794f95429c4bb" })
  raw.userIds[0] = "999"
  assert.deepEqual(result.userIds, ["2", "10"])
  assert.equal(Object.isFrozen(result.userIds), true)
  assert.equal(Object.isFrozen(result), true)
  assert.deepEqual(h.normalizeInviteTargetChangeAuthorityRequest(CONTEXT), CONTEXT)
  assert.deepEqual(h.normalizeInviteTargetChangeAuthorityRequest({ ...CONTEXT, acknowledgePersistentGrants: true }), { ...CONTEXT, acknowledgePersistentGrants: true })
  assert.deepEqual(h.normalizeInviteTargetChangeTransportInput({ action: "remove", userIds: ["18446744073709551615", "1", "2"] }), { action: "remove", userIds: ["1", "2", "18446744073709551615"] })
  for (const patch of [{ action: "replace" }, { action: undefined }, { userIds: [] }, { userIds: ["2", "2"] }, { userIds: ["02"] }, { userIds: ["0"] }, { userIds: ["18446744073709551616"] }, { userIds: [2] }, { userIds: ["２"] }, { userIds: new Set(["2"]) }]) assert.throws(() => h.normalizeInviteTargetChangeRequest({ ...REQUEST, ...patch }))
  for (const optional of [false, null, undefined, "true", 1]) {
    assert.throws(() => h.normalizeInviteTargetChangeRequest({ ...REQUEST, acknowledgePersistentGrants: optional }))
    assert.throws(() => h.normalizeInviteTargetChangeAuthorityRequest({ ...CONTEXT, acknowledgePersistentGrants: optional }))
  }
  for (const raw of [{ ...REQUEST, operationKeyHash: "sha256:caller" }, { ...REQUEST, roleIds: ["1"] }, { ...REQUEST, code: "PRIVATE_CODE" }, { ...REQUEST, guildId: "0100" }, { ...REQUEST, inviteRef: "PRIVATE_CODE" }, { ...REQUEST, channelId: 200 }]) assert.throws(() => h.normalizeInviteTargetChangeRequest(raw))
  assert.throws(() => h.normalizeInviteTargetChangeAuthorityRequest(REQUEST))
  assert.throws(() => h.normalizeInviteTargetChangeTransportInput({ action: "add", userIds: ["1"], auditReason: "PRIVATE_REASON" }))
})

test("local reasons use the existing encoded Unicode bound and operation keys use the existing exact hash contract", async () => {
  const h = await helper()
  for (const reason of ["x".repeat(512), "é".repeat(85), "Same reason \n with a line break"]) assert.equal(h.normalizeInviteTargetChangeRequest({ ...REQUEST, auditReason: reason }).auditReason, reason)
  for (const reason of ["", "   ", "x".repeat(513), "é".repeat(86), "\uD800", { toString() { throw new Error("PRIVATE_REASON_HOOK") } }]) assert.throws(() => h.normalizeInviteTargetChangeRequest({ ...REQUEST, auditReason: reason }), (error: unknown) => error instanceof h.InviteTargetChangeEvidenceError && !String(error).includes("PRIVATE_") && error.cause === undefined)
  for (const operationKey of ["short", "x".repeat(129), "x".repeat(15), "invalid key with spaces", "unicode-κ-key-000000", 123, undefined]) assert.throws(() => h.normalizeInviteTargetChangeRequest({ ...REQUEST, operationKey }))
  assert.notEqual(h.normalizeInviteTargetChangeRequest({ ...REQUEST, operationKey: "target-change-request-0002" }).operationKeyHash, h.normalizeInviteTargetChangeRequest(REQUEST).operationKeyHash)
})

test("request1000 aggregate10000 and CSV limits remain separate without truncation or generic aggregate recapture", async () => {
  const h = await helper(), users = Array.from({ length: 1000 }, (_, i) => String(i + 9001)), before = snapshot(Array.from({ length: 9000 }, (_, i) => String(i + 1)))
  assert.equal(h.normalizeInviteTargetChangeTransportInput({ action: "add", userIds: users }).userIds.length, 1000)
  const delta = h.deriveInviteTargetChangeDelta(before, { action: "add", userIds: users })
  assert.equal(delta.afterUserCount, 10000)
  assert.equal(delta.changedUserIds.length, 1000)
  assert.equal(inviteTargetUsersView(delta.after).userCount, 10000)
  assert.throws(() => h.normalizeInviteTargetChangeRequest({ ...REQUEST, userIds: [...users, "10001"] }))
  assert.throws(() => h.deriveInviteTargetChangeDelta(delta.after, { action: "add", userIds: ["10001"] }))
  const removed = h.deriveInviteTargetChangeDelta(delta.after, { action: "remove", userIds: users })
  assert.equal(removed.afterUserCount, 9000)
  assert.deepEqual(inviteTargetUsersView(removed.after).userIds.slice(-3), ["8998", "8999", "9000"])
  assert.throws(() => h.captureInviteTargetChangeValue(Array(1001).fill("1")))
})

test("no-op deltas preserve both handles and requested count never becomes changed count", async () => {
  const h = await helper(), before = snapshot(["1", "2", "10"])
  for (const input of [{ action: "add", userIds: ["10", "1"] }, { action: "remove", userIds: ["3", "99"] }] as const) {
    const delta = h.deriveInviteTargetChangeDelta(before, input)
    assert.equal(delta.before, before)
    assert.equal(delta.after, before)
    assert.deepEqual(delta.changedUserIds, [])
    assert.equal(delta.noOp, true)
    assert.equal(delta.afterUserCount, 3)
  }
  const removed = h.deriveInviteTargetChangeDelta(before, { action: "remove", userIds: ["99", "10", "1"] })
  assert.deepEqual(removed.changedUserIds, ["1", "10"])
  assert.deepEqual(inviteTargetUsersView(removed.after).userIds, ["2"])
  assert.throws(() => h.deriveInviteTargetChangeDelta(before, { action: "remove", userIds: ["1", "2", "10"] }))
  assert.throws(() => h.deriveInviteTargetChangeDelta(snapshot([]), { action: "add", userIds: ["1"] }))
})

test("forged handles provider-shaped inputs and inherited selectors refuse without caller callbacks", async () => {
  const h = await helper(), before = snapshot(["1"])
  let callbacks = 0
  for (const forged of [{}, { ...before }, Object.create(before), new Proxy(before, { ownKeys() { callbacks++; return [] } })]) assert.throws(() => h.deriveInviteTargetChangeDelta(forged as never, { action: "add", userIds: ["2"] }))
  const hostile = new Proxy({}, { ownKeys() { callbacks++; return [] }, getPrototypeOf() { callbacks++; return Object.prototype } })
  const accessor = Object.defineProperty({ ...REQUEST }, "userIds", { enumerable: true, get() { callbacks++; return ["1"] } })
  for (const raw of [hostile, accessor, Object.create(REQUEST), { ...REQUEST, userIds: ["1", , "2"] }, { ...REQUEST, toJSON() { callbacks++ } }]) assert.throws(() => h.normalizeInviteTargetChangeRequest(raw))
  for (const key of ["acknowledgePersistentGrants", "action", "userIds"] as const) {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, key)
    const raw = { ...REQUEST }; delete (raw as Record<string, unknown>)[key]
    try {
      Object.defineProperty(Object.prototype, key, { configurable: true, get() { callbacks++; return key === "acknowledgePersistentGrants" ? true : REQUEST[key as "action" | "userIds"] } })
      assert.throws(() => h.normalizeInviteTargetChangeRequest(raw))
    } finally {
      if (previous) Object.defineProperty(Object.prototype, key, previous)
      else Reflect.deleteProperty(Object.prototype, key)
    }
  }
  assert.equal(callbacks, 0)
})

test("captures retain bounded immutable own data and intrinsic cancellation with fixed private errors", async () => {
  const h = await helper(), raw = { nested: { value: "before" } }, captured = h.captureInviteTargetChangeValue(raw)
  raw.nested.value = "after"
  assert.deepEqual(captured, { nested: { value: "before" } })
  assert.equal(Object.isFrozen(captured.nested), true)
  assert.equal(Object.isFrozen(h.captureInviteTargetChangeData(raw)), false)
  const controller = new AbortController(), options = h.captureInviteTargetChangeRequestOptions({ signal: controller.signal })
  controller.abort("PRIVATE_REASON")
  assert.equal(options.signal?.aborted, true)
  assert.throws(() => h.captureInviteTargetChangeRequestOptions({ signal: controller.signal }), (error: unknown) => error instanceof h.InviteTargetChangeEvidenceError && error.reasonCode === "cancelled" && error.cause === undefined)
  let callbacks = 0
  for (const options of [Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return undefined } }), { signal: { get aborted() { callbacks++; return false } } }, { auditReason: "PRIVATE_REASON" }, new Proxy({}, { ownKeys() { callbacks++; return [] } })]) assert.throws(() => h.captureInviteTargetChangeRequestOptions(options as never))
  assert.throws(() => h.captureInviteTargetChangeData("x".repeat(8_388_609)))
  assert.equal(callbacks, 0)
})

test("Object Array and alien Array ancestry serialization hooks refuse without callbacks", async () => {
  const h = await helper(), before = snapshot(["1"])
  const operations = [() => h.captureInviteTargetChangeData({ nested: [] }), () => h.captureInviteTargetChangeValue([]), () => h.normalizeInviteTargetChangeAuthorityRequest(CONTEXT), () => h.normalizeInviteTargetChangeRequest(REQUEST), () => h.normalizeInviteTargetChangeTransportInput({ action: "add", userIds: ["2"] }), () => h.deriveInviteTargetChangeDelta(before, { action: "add", userIds: ["2"] })]
  for (const prototype of [Object.prototype, Array.prototype]) {
    const previous = Object.getOwnPropertyDescriptor(prototype, "toJSON")
    let callbacks = 0, refusals = 0
    try {
      Object.defineProperty(prototype, "toJSON", { configurable: true, get() { callbacks++; throw new Error("PRIVATE_SERIALIZATION") } })
      for (const operation of operations) { try { operation() } catch { refusals++ } }
    } finally {
      if (previous) Object.defineProperty(prototype, "toJSON", previous)
      else Reflect.deleteProperty(prototype, "toJSON")
    }
    assert.equal(callbacks, 0); assert.equal(refusals, operations.length)
  }
  const original = Object.getPrototypeOf(Array.prototype), parent = Object.create(original)
  let callbacks = 0, refused = false
  Object.defineProperty(parent, "toJSON", { get() { callbacks++; throw new Error("PRIVATE_ANCESTOR") } })
  try { Object.setPrototypeOf(Array.prototype, parent); try { h.deriveInviteTargetChangeDelta(before, { action: "add", userIds: ["2"] }) } catch { refused = true } } finally { Object.setPrototypeOf(Array.prototype, original) }
  assert.equal(callbacks, 0); assert.equal(refused, true)
})

test("reusable invite acknowledgement remains independently optional own true and captured without finite shape drift", async () => {
  const h = await helper()
  const baseline = { ...REQUEST, userIds: ["2", "10"], operationKeyHash: "sha256:a6c1e0a61c998467834a996088df5220d5e0da19ad53f10e3dc794f95429c4bb" }
  assert.equal(JSON.stringify(h.normalizeInviteTargetChangeRequest(REQUEST)), JSON.stringify(baseline))
  for (const acknowledgements of [{}, { acknowledgePersistentGrants: true }, { acknowledgeReusableInvite: true }, { acknowledgePersistentGrants: true, acknowledgeReusableInvite: true }]) {
    const context = h.normalizeInviteTargetChangeAuthorityRequest({ ...CONTEXT, ...acknowledgements })
    assert.deepEqual(context, { ...CONTEXT, ...acknowledgements })
    const raw = { ...REQUEST, ...acknowledgements }, normalized = h.normalizeInviteTargetChangeRequest(raw)
    assert.deepEqual(normalized, { ...baseline, ...acknowledgements }); assert.equal(Object.isFrozen(normalized), true)
    for (const name of ["acknowledgePersistentGrants", "acknowledgeReusableInvite"]) assert.equal(Object.hasOwn(normalized, name), Object.hasOwn(acknowledgements, name))
    Object.assign(raw, { acknowledgeReusableInvite: false }); assert.equal(Object.hasOwn(normalized, "acknowledgeReusableInvite") ? normalized.acknowledgeReusableInvite : undefined, Object.hasOwn(acknowledgements, "acknowledgeReusableInvite") ? true : undefined)
  }
})

test("reusable invite acknowledgement refuses false absent-valued inherited and callback forms without invoking them", async () => {
  const h = await helper(); let callbacks = 0
  for (const acknowledgeReusableInvite of [false, null, undefined, "true", 1]) {
    assert.throws(() => h.normalizeInviteTargetChangeRequest({ ...REQUEST, acknowledgeReusableInvite }))
    assert.throws(() => h.normalizeInviteTargetChangeAuthorityRequest({ ...CONTEXT, acknowledgeReusableInvite }))
  }
  for (const raw of [Object.defineProperty({ ...REQUEST }, "acknowledgeReusableInvite", { enumerable: true, get() { callbacks++; return true } }), Object.defineProperty({ ...REQUEST }, "acknowledgeReusableInvite", { value: true }), Object.assign(Object.create({ acknowledgeReusableInvite: true }), REQUEST), new Proxy({ ...REQUEST, acknowledgeReusableInvite: true }, { ownKeys() { callbacks++; return [] } })]) assert.throws(() => h.normalizeInviteTargetChangeRequest(raw))
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, "acknowledgeReusableInvite")
  try {
    Object.defineProperty(Object.prototype, "acknowledgeReusableInvite", { configurable: true, get() { callbacks++; return true } })
    assert.throws(() => h.normalizeInviteTargetChangeRequest(REQUEST)); assert.throws(() => h.normalizeInviteTargetChangeAuthorityRequest(CONTEXT))
  } finally { if (previous) Object.defineProperty(Object.prototype, "acknowledgeReusableInvite", previous); else Reflect.deleteProperty(Object.prototype, "acknowledgeReusableInvite") }
  assert.equal(callbacks, 0)
  assert.throws(() => h.normalizeInviteTargetChangeTransportInput({ action: "add", userIds: ["2"], acknowledgeReusableInvite: true }))
})
