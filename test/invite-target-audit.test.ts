import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import test from "node:test"

async function helper() {
  const h = await import("../src/invite-target-audit.js").catch(() => null)
  assert.ok(h, "invite target-audit helper must exist")
  return h
}
const CONTEXT = { guildId: "100", channelId: "200", inviteRef: `iref_hmac_sha256_${"a".repeat(64)}` }
const KEY = new Uint8Array(32).fill(7)
function csv(ids: readonly string[]): string { return `user_id\n${ids.join("\n")}${ids.length ? "\n" : ""}` }
function job(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return { status: 0, total_users: 0, processed_users: 0, created_at: null, completed_at: null, error_message: null, ...changes }
}

test("complete CSV audience accepts more than the generic graph array cap and sorts exact IDs", async () => {
  const h = await helper()
  const ids = Array.from({ length: 2_000 }, (_, index) => String(2_000 - index))
  const snapshot = h.snapshotInviteTargetUsers(`user_id\n${ids.join("\n")}\n`)
  const view = h.inviteTargetUsersView(snapshot)
  assert.equal(view.userCount, 2_000)
  assert.deepEqual(view.userIds.slice(0, 4), ["1", "2", "3", "4"])
  assert.equal(view.userIds.at(-1), "2000")
  assert.equal(view.emptyListMeaning, "not-applicable")
  assert.equal(Object.isFrozen(view.userIds), true)
  assert.deepEqual(Object.keys(snapshot), [])
  assert.throws(() => h.captureInviteTargetAuditValue(ids))
})

test("CSV parsing accepts the whole bounded set, simple quoting and header-only unknown meaning", async () => {
  const h = await helper()
  for (const text of ["user_id", "user_id\n", '"user_id"\r\n', "\uFEFFuser_id\r\n"]) {
    assert.deepEqual(h.inviteTargetUsersView(h.snapshotInviteTargetUsers(text)), { userIds: [], userCount: 0, emptyListMeaning: "not-inferred" })
  }
  assert.deepEqual(h.inviteTargetUsersView(h.snapshotInviteTargetUsers('\uFEFF"user_id"\r\n"18446744073709551615"\r\n2\r\n10\r\n')).userIds, ["2", "10", "18446744073709551615"])
  const ids = Array.from({ length: 10_000 }, (_, index) => String(index + 1))
  assert.equal(h.inviteTargetUsersView(h.snapshotInviteTargetUsers(csv(ids))).userCount, 10_000)
  assert.throws(() => h.snapshotInviteTargetUsers(csv([...ids, "10001"])))
  for (const text of ["", "user_id\n\n", "user_id\r2", "user_id,other\n2,x", "user_id\n1\n1", "user_id\n01", "user_id\n0", "user_id\n18446744073709551616", 'user_id\n"2",', 'user_id\n"2', 'user_id\n2"', 'user_id\n""2""', "user_id\n 2", "user_id\n２", "user_id\n\uD800", "user_id\n\uFEFF2", "user_id\n2\n\n", "x".repeat(262_145)]) {
    assert.throws(() => h.snapshotInviteTargetUsers(text), (error: unknown) => error instanceof h.InviteTargetAuditEvidenceError && error.reasonCode === "csv" && error.cause === undefined)
  }
})

test("own immutable captures and closed selectors reject hooks inherited data and invalid presence", async () => {
  const h = await helper()
  assert.deepEqual(h.normalizeInviteTargetAuditRequest(CONTEXT), CONTEXT)
  assert.deepEqual(h.normalizeInviteTargetUsersListRequest(CONTEXT), { ...CONTEXT, limit: 100, cursor: null })
  assert.deepEqual(h.normalizeInviteTargetUsersListRequest({ ...CONTEXT, limit: 1_000, cursor: "opaque" }), { ...CONTEXT, limit: 1_000, cursor: "opaque" })
  let callbacks = 0
  const hostile = new Proxy({}, { ownKeys() { callbacks++; return [] }, get() { callbacks++; return undefined } })
  const accessor = Object.defineProperty({ ...CONTEXT }, "guildId", { enumerable: true, get() { callbacks++; return "100" } })
  for (const raw of [hostile, accessor, Object.create(CONTEXT), { ...CONTEXT, channelId: "0200" }, { ...CONTEXT, inviteRef: "private-invite-code" }, { ...CONTEXT, guildId: 100 }, { ...CONTEXT, extra: true }, { guildId: "100", channelId: "200" }]) assert.throws(() => h.normalizeInviteTargetAuditRequest(raw))
  for (const patch of [{ limit: undefined }, { cursor: undefined }, { limit: null }, { cursor: null }, { limit: 0 }, { limit: 1001 }, { limit: 1.5 }, { cursor: "" }, { cursor: "x".repeat(4097) }]) assert.throws(() => h.normalizeInviteTargetUsersListRequest({ ...CONTEXT, ...patch }))
  assert.equal(callbacks, 0)
  const raw = { nested: { value: "before" } }, captured = h.captureInviteTargetAuditValue(raw)
  raw.nested.value = "after"
  assert.deepEqual(captured, { nested: { value: "before" } })
  assert.equal(Object.isFrozen(captured.nested), true)
  for (const value of [accessor, hostile, { toJSON() { callbacks++ } }, [1, , 3], { nested: undefined }, "x".repeat(8_388_609)]) assert.throws(() => h.captureInviteTargetAuditData(value))
  assert.equal(callbacks, 0)
})

test("set handles cannot be forged and keyed set digests are order-independent and context-private", async () => {
  const h = await helper(), handle = h.snapshotInviteTargetUsers(csv(["10", "2"]))
  const digest = h.inviteTargetUsersSetDigest(KEY, handle)
  assert.match(digest, /^hmac-sha256:[a-f0-9]{64}$/u)
  assert.equal(digest, h.inviteTargetUsersSetDigest(KEY, h.snapshotInviteTargetUsers(csv(["2", "10"]))))
  assert.notEqual(digest, h.inviteTargetUsersSetDigest(new Uint8Array(32).fill(8), handle))
  assert.notEqual(digest, h.inviteTargetUsersSetDigest(KEY, h.snapshotInviteTargetUsers(csv(["2", "11"]))))
  for (const forged of [{}, { ...handle }, Object.create(handle), new Proxy(handle, {})]) {
    assert.throws(() => h.inviteTargetUsersView(forged as never))
    assert.throws(() => h.inviteTargetUsersSetDigest(KEY, forged as never))
  }
})

test("job observations preserve nullable exact timestamps counts contradictions and no private error text", async () => {
  const h = await helper()
  assert.deepEqual(h.projectInviteTargetUsersJob(job()), { status: 0, statusName: "unspecified", totalUsers: 0, processedUsers: 0, createdAt: null, completedAt: null, errorPresent: false, unknownFieldCount: 0 })
  for (const [status, statusName] of [[1, "processing"], [2, "completed"], [3, "failed"]] as const) {
    const result = h.projectInviteTargetUsersJob(job({ status, total_users: 1, processed_users: 4_294_967_295, created_at: "2026-01-02T03:04:05.123456789+01:30", completed_at: "2025-01-02T03:04:05Z", error_message: "private-provider-error", future: { name: "private-profile" } }))
    assert.equal(result.statusName, statusName)
    assert.equal(result.processedUsers, 4_294_967_295)
    assert.equal(result.createdAt, "2026-01-02T03:04:05.123456789+01:30")
    assert.equal(result.completedAt, "2025-01-02T03:04:05Z")
    assert.equal(result.errorPresent, true)
    assert.equal(result.unknownFieldCount, 1)
    assert.doesNotMatch(JSON.stringify(result), /private|future|profile|verified/iu)
    assert.equal(Object.isFrozen(result), true)
  }
  assert.equal(h.projectInviteTargetUsersJob(job({ error_message: "" })).errorPresent, true)
  for (const key of Object.keys(job())) { const raw = job(); delete raw[key]; assert.throws(() => h.projectInviteTargetUsersJob(raw)) }
  for (const patch of [{ status: 4 }, { status: null }, { status: "2" }, { total_users: -1 }, { total_users: 4_294_967_296 }, { processed_users: 0.5 }, { created_at: "2026-02-29T00:00:00Z" }, { completed_at: "2026-01-02T03:04:05.1234567890Z" }, { error_message: 0 }, { future: "x".repeat(65_536) }]) assert.throws(() => h.projectInviteTargetUsersJob(job(patch)))
})

test("native options keep private cancellation live while rejecting hostile callbacks", async () => {
  const h = await helper(), controller = new AbortController(), options = h.captureInviteTargetAuditRequestOptions({ signal: controller.signal })
  assert.equal(options.signal?.aborted, false)
  controller.abort("private-cancellation-reason")
  assert.equal(options.signal?.aborted, true)
  assert.throws(() => h.captureInviteTargetAuditRequestOptions({ signal: controller.signal }), (error: unknown) => error instanceof h.InviteTargetAuditEvidenceError && error.reasonCode === "cancelled" && !String(error).includes("private"))
  let callbacks = 0
  const accessor = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
  for (const raw of [accessor, { signal: { get aborted() { callbacks++; return false } } }, { auditReason: "private" }, new Proxy({}, { ownKeys() { callbacks++; return [] } })]) assert.throws(() => h.captureInviteTargetAuditRequestOptions(raw as never))
  assert.equal(callbacks, 0)
})

test("stateless cursors bind exact context complete set and offset and reject tampering before use", async () => {
  const h = await helper(), setDigest = h.inviteTargetUsersSetDigest(KEY, h.snapshotInviteTargetUsers(csv(["2", "10"])))
  const payload = { ...CONTEXT, version: 1 as const, setDigest, offset: 1 }
  const cursor = h.encodeInviteTargetUsersCursor(KEY, payload)
  assert.match(cursor, h.INVITE_TARGET_AUDIT_CURSOR_PATTERN)
  assert.equal(h.INVITE_TARGET_AUDIT_CURSOR_PATTERN.test("private-capability-code"), false)
  assert.deepEqual(h.decodeInviteTargetUsersCursor(KEY, cursor, CONTEXT), payload)
  assert.equal(Object.isFrozen(h.decodeInviteTargetUsersCursor(KEY, cursor, CONTEXT)), true)
  for (const raw of ["", cursor.slice(0, -1), `${cursor.slice(0, -1)}${cursor.at(-1) === "0" ? "1" : "0"}`, `${cursor}=`, "x".repeat(4097)]) assert.throws(() => h.decodeInviteTargetUsersCursor(KEY, raw, CONTEXT))
  for (const context of [{ ...CONTEXT, guildId: "101" }, { ...CONTEXT, channelId: "201" }, { ...CONTEXT, inviteRef: `iref_hmac_sha256_${"b".repeat(64)}` }]) assert.throws(() => h.decodeInviteTargetUsersCursor(KEY, cursor, context))
  assert.throws(() => h.decodeInviteTargetUsersCursor(new Uint8Array(32).fill(8), cursor, CONTEXT))
  for (const patch of [{ version: 2 }, { offset: 0 }, { offset: 10001 }, { offset: 1.5 }, { setDigest: `sha256:${"a".repeat(64)}` }, { extra: true }]) assert.throws(() => h.encodeInviteTargetUsersCursor(KEY, { ...payload, ...patch } as never))
})

test("signed cursor bodies still require closed canonical own schemas and canonical encoding", async () => {
  const h = await helper(), setDigest = `hmac-sha256:${"f".repeat(64)}`
  const value = { version: 1, ...CONTEXT, setDigest, offset: 100 }
  function signed(encoded: string): string {
    const signature = createHmac("sha256", KEY).update("guildcontrol-invite-target-audit-cursor.v1\0").update(encoded).digest("hex")
    return `ituc_v1.${encoded}.${signature}`
  }
  const canonical = JSON.stringify(value)
  assert.deepEqual(h.decodeInviteTargetUsersCursor(KEY, signed(Buffer.from(canonical).toString("base64url")), CONTEXT), value)
  for (const text of [canonical.replace('"version":1', '"version":1,"version":1'), canonical.replace('"offset":100', '"offset":1e2'), `${canonical} `, canonical.replace('"guildId":"100"', '"guildId":"100","unknown":true'), canonical.replace('"offset":100', '"offset":0'), canonical.replace('"version":1', '"version":2'), canonical.replace('"channelId":"200"', '"channelId":"201"')]) {
    assert.throws(() => h.decodeInviteTargetUsersCursor(KEY, signed(Buffer.from(text).toString("base64url")), CONTEXT))
  }
  assert.throws(() => h.decodeInviteTargetUsersCursor(KEY, signed(Buffer.from([0xff]).toString("base64url")), CONTEXT))
  const padded = Buffer.from(canonical).toString("base64url")
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
  let noncanonical: string | undefined
  for (const character of alphabet) {
    const candidate = `${padded.slice(0, -1)}${character}`
    if (candidate !== padded && Buffer.from(candidate, "base64url").equals(Buffer.from(padded, "base64url"))) { noncanonical = candidate; break }
  }
  assert.ok(noncanonical, "fixture must exercise noncanonical base64url padding bits")
  assert.equal(h.INVITE_TARGET_AUDIT_CURSOR_PATTERN.test(signed(noncanonical)), false)
  assert.throws(() => h.decodeInviteTargetUsersCursor(KEY, signed(noncanonical), CONTEXT))
})

test("job byte boundaries and graph limits apply even to discarded private fields", async () => {
  const h = await helper(), raw = job({ error_message: "" }), overhead = Buffer.byteLength(JSON.stringify(raw))
  raw.error_message = "x".repeat(65_536 - overhead)
  assert.equal(h.projectInviteTargetUsersJob(raw).errorPresent, true)
  raw.error_message += "x"
  assert.throws(() => h.projectInviteTargetUsersJob(raw))
  assert.throws(() => h.projectInviteTargetUsersJob(job({ unknown: Array(1001).fill(0) })))
  let callbacks = 0
  const hostile = Object.defineProperty(job(), "error_message", { enumerable: true, get() { callbacks++; return "private" } })
  assert.throws(() => h.projectInviteTargetUsersJob(hostile))
  assert.throws(() => h.projectInviteTargetUsersJob(new Proxy(job(), { ownKeys() { callbacks++; return [] } })))
  assert.equal(callbacks, 0)
})

test("key and cursor validation invoke no caller hooks and refuse shared or undersized keys", async () => {
  const h = await helper(), handle = h.snapshotInviteTargetUsers(csv(["1"]))
  let callbacks = 0
  const key = new Uint8Array(32).fill(7)
  for (const property of ["byteLength", "buffer", "constructor"]) Object.defineProperty(key, property, { get() { callbacks++; throw new Error("private-key-hook") } })
  Object.defineProperty(key, Symbol.iterator, { get() { callbacks++; throw new Error("private-key-hook") } })
  const setDigest = h.inviteTargetUsersSetDigest(key, handle)
  const payload = { ...CONTEXT, version: 1 as const, setDigest, offset: 1 }
  const cursor = h.encodeInviteTargetUsersCursor(key, payload)
  h.decodeInviteTargetUsersCursor(key, cursor, CONTEXT)
  for (const invalid of [new Uint8Array(31), new Uint8Array(1025), new Uint8Array(new SharedArrayBuffer(32)), new Proxy(KEY, { get() { callbacks++; return undefined } })]) {
    assert.throws(() => h.inviteTargetUsersSetDigest(invalid, handle))
    assert.throws(() => h.encodeInviteTargetUsersCursor(invalid, payload))
    assert.throws(() => h.decodeInviteTargetUsersCursor(invalid, cursor, CONTEXT))
  }
  const hostile = Object.defineProperty({ ...payload }, "offset", { enumerable: true, get() { callbacks++; return 1 } })
  assert.throws(() => h.encodeInviteTargetUsersCursor(KEY, hostile))
  assert.equal(callbacks, 0)
})

test("inherited Object and Array serialization hooks refuse before callbacks across all JSON paths", async () => {
  const h = await helper(), snapshot = h.snapshotInviteTargetUsers(csv(["1", "2"]))
  const setDigest = h.inviteTargetUsersSetDigest(KEY, snapshot)
  const payload = { version: 1 as const, ...CONTEXT, setDigest, offset: 1 }, cursor = h.encodeInviteTargetUsersCursor(KEY, payload)
  const operations = [
    () => h.captureInviteTargetAuditData({ nested: [] }),
    () => h.captureInviteTargetAuditValue({ nested: [] }),
    () => h.normalizeInviteTargetAuditRequest(CONTEXT),
    () => h.normalizeInviteTargetUsersListRequest(CONTEXT),
    () => h.projectInviteTargetUsersJob(job({ future: [] })),
    () => h.inviteTargetUsersSetDigest(KEY, snapshot),
    () => h.encodeInviteTargetUsersCursor(KEY, payload),
    () => h.decodeInviteTargetUsersCursor(KEY, cursor, CONTEXT),
  ]
  for (const prototype of [Object.prototype, Array.prototype]) {
    const original = Object.getOwnPropertyDescriptor(prototype, "toJSON")
    let callbacks = 0, refusals = 0
    try {
      Object.defineProperty(prototype, "toJSON", { configurable: true, get() { callbacks++; throw new Error("private-inherited-serialization-hook") } })
      for (const operation of operations) { try { operation() } catch { refusals++ } }
    } finally {
      if (original) Object.defineProperty(prototype, "toJSON", original)
      else Reflect.deleteProperty(prototype, "toJSON")
    }
    assert.equal(callbacks, 0)
    assert.equal(refusals, operations.length)
  }
})

test("signed cursor with a leading UTF8 BOM is noncanonical and refuses", async () => {
  const h = await helper(), payload = { version: 1, ...CONTEXT, setDigest: `hmac-sha256:${"f".repeat(64)}`, offset: 1 }
  const encoded = Buffer.from(`\uFEFF${JSON.stringify(payload)}`).toString("base64url")
  const signature = createHmac("sha256", KEY).update("guildcontrol-invite-target-audit-cursor.v1\0").update(encoded).digest("hex")
  assert.throws(() => h.decodeInviteTargetUsersCursor(KEY, `ituc_v1.${encoded}.${signature}`, CONTEXT))
})

test("non-native Array prototype ancestry refuses before inherited serialization callbacks", async () => {
  const h = await helper(), snapshot = h.snapshotInviteTargetUsers(csv(["1"]))
  const original = Object.getPrototypeOf(Array.prototype)
  let callbacks = 0, refusals = 0
  const parent = Object.create(Object.prototype, { toJSON: { get() { callbacks++; throw new Error("private-array-ancestor-hook") } } })
  try {
    Object.setPrototypeOf(Array.prototype, parent)
    try { h.captureInviteTargetAuditData([1]) } catch { refusals++ }
    try { h.inviteTargetUsersSetDigest(KEY, snapshot) } catch { refusals++ }
  } finally { Object.setPrototypeOf(Array.prototype, original) }
  assert.equal(callbacks, 0)
  assert.equal(refusals, 2)
})
