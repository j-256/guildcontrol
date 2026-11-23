import assert from "node:assert/strict"
import test from "node:test"

async function helper() { const h = await import("../src/message-attachment-edit-evidence.js").catch(() => null); assert.ok(h, "Reviewed attachment-edit evidence helper must exist"); return h }
const EXPECTED = { channelId: "200", messageId: "300", botId: "400" }
const REQUEST = { channelId: "200", messageId: "300", attachments: [{ kind: "retain", attachmentId: "1" }, { kind: "upload", filePath: "/owned/new.txt", description: "New text" }], operationKey: "attachment-edit-evidence-0001" }
function attachment(id = "1", filename = "old.txt", patch: Record<string, unknown> = {}) { return { id, filename, size: 0, url: "https://cdn.discordapp.com/old?expires=1", proxy_url: "https://media.discordapp.net/old?expires=1", ...patch } }
function message(patch: Record<string, unknown> = {}) { return { id: "300", channel_id: "200", author: { id: "400", bot: true, username: "PRIVATE_PROFILE" }, type: 0, content: "Old caption <@500> <@&600>", timestamp: "2026-11-23T00:00:00.123456789Z", edited_timestamp: null, flags: 0, pinned: true, tts: false, mention_everyone: false, mentions: [{ id: "500", username: "PRIVATE_MENTION" }], mention_roles: ["600"], attachments: [attachment()], embeds: [], components: [], ...patch } }
const PRESERVE = { kind: "preserve" as const }

test("request capture keeps raw key while normalized selection preserves absent versus empty caption", async () => {
  const h = await helper(), captured = h.captureMessageAttachmentEditRequest(REQUEST), normalized = h.normalizeMessageAttachmentEditRequest(REQUEST)
  assert.equal(captured.operationKey, REQUEST.operationKey); assert.equal(Object.hasOwn(normalized, "operationKey"), false)
  assert.match(normalized.operationKeyHash, /^sha256:[a-f0-9]{64}$/u)
  assert.deepEqual(normalized.content, { kind: "preserve" }); assert.deepEqual(normalized.attachments, [{ kind: "retain", attachmentId: "1" }, { kind: "upload", filePath: "/owned/new.txt", filename: "new.txt", description: "New text" }])
  assert.deepEqual(h.normalizeMessageAttachmentEditRequest({ ...REQUEST, content: "" }).content, { kind: "replace", value: "" })
  assert.equal(Object.isFrozen(normalized.attachments[1]), true); assert.equal(Object.hasOwn(captured, "content"), false)
  assert.equal(h.normalizeMessageAttachmentEditRequest({ ...REQUEST, content: "@everyone <@&600>" }).content.kind, "replace")
})

test("closed request rejects aliases undefined duplicates overflow and invalid caption or owned file selectors", async () => {
  const h = await helper()
  for (const patch of [{ attachments: undefined }, { content: undefined }, { content: null }, { content: "x".repeat(2001) }, { content: "\ud800" }, { content: "bad\u0000" }, { operationKey: "short" }, { operationKeyHash: "sha256:caller" }, { channelId: "0200" }, { messageId: "0" }, { messageId: "18446744073709551616" }, { files: [] }, { attachments: [{ kind: "retain", attachmentId: "1" }, { kind: "retain", attachmentId: "1" }] }, { attachments: [{ kind: "upload", filePath: "relative" }] }, { attachments: [{ kind: "upload", filePath: "/owned/a", description: "" }] }, { attachments: [{ kind: "upload", filePath: "/owned/a", filename: "../a" }] }, { attachments: [{ kind: "upload", filePath: "/owned/a", filename: "A" }, { kind: "upload", filePath: "/owned/b", filename: "a" }] }, { attachments: [{ kind: "upload", filePath: "/owned/a" }, { kind: "upload", filePath: "/owned/a", filename: "b" }] }, { attachments: Array.from({ length: 11 }, (_, i) => ({ kind: "retain", attachmentId: String(i + 1) })) }]) assert.throws(() => h.normalizeMessageAttachmentEditRequest({ ...REQUEST, ...patch }))
  assert.throws(() => h.normalizeMessageAttachmentEditRequest({ ...REQUEST, attachments: Array(1) }))
  const raw = { ...REQUEST, attachments: [{ kind: "upload", filePath: "/owned/a", filename: "e\u0301.txt" }] }
  assert.equal(h.normalizeMessageAttachmentEditRequest(raw).attachments[0]?.kind, "upload")
})

test("snapshots preserve pinned zero-byte ordinary attachment metadata and omit volatile URLs and profiles", async () => {
  const h = await helper(), raw = message(), before = h.snapshotMessageAttachmentEdit(raw, EXPECTED), view = h.messageAttachmentEditView(before)
  assert.deepEqual(view, { id: "300", channelId: "200", content: raw.content, pinned: true, attachments: [{ id: "1", filename: "old.txt", sizeBytes: 0, descriptionPresent: false }] })
  assert.equal(Object.isFrozen(view.attachments[0]), true)
  const witness = JSON.stringify(h.messageAttachmentEditWitness(before))
  for (const value of ["PRIVATE_PROFILE", "PRIVATE_MENTION", "cdn.discordapp", "media.discordapp"]) assert.equal(witness.includes(value), false)
  const changed = message({ author: { id: "400", bot: true, username: "OTHER" }, mentions: [{ id: "500", username: "OTHER" }], attachments: [attachment("1", "old.txt", { url: "https://cdn.discordapp.com/new", proxy_url: "https://media.discordapp.net/new" })] })
  assert.deepEqual(h.messageAttachmentEditWitness(h.snapshotMessageAttachmentEdit(changed, EXPECTED)), h.messageAttachmentEditWitness(before))
  raw.content = "Changed"; assert.equal(view.content, "Old caption <@500> <@&600>")
})

test("raw message proof requires every own field and refuses unsupported presentation and attachment variants", async () => {
  const h = await helper()
  for (const key of ["id", "channel_id", "author", "type", "content", "timestamp", "edited_timestamp", "flags", "pinned", "tts", "mention_everyone", "mentions", "mention_roles", "attachments", "embeds", "components"]) { const raw: Record<string, unknown> = message(); delete raw[key]; assert.throws(() => h.snapshotMessageAttachmentEdit(raw, EXPECTED), key) }
  for (const patch of [{ id: "301" }, { channel_id: "201" }, { author: { id: "401", bot: true } }, { author: { id: "400" } }, { type: 19 }, { flags: 4 }, { tts: true }, { embeds: [{}] }, { components: [{}] }, { webhook_id: "400" }, { message_reference: null }, { referenced_message: null }, { poll: null }, { interaction_metadata: {} }, { stickers: [{}] }, { message_snapshots: [{}] }, { timestamp: "2026-02-30T00:00:00Z" }, { edited_timestamp: undefined }, { attachments: [attachment(), attachment()] }, { attachments: [attachment("0")] }, { attachments: [attachment("1", "a", { size: -1 })] }, { attachments: [attachment("1", "a", { ephemeral: true })] }, { attachments: [attachment("1", "a", { waveform: "" })] }, { attachments: [attachment("1", "a", { flags: 1 })] }, { attachments: [attachment("1", "a", { flags: 256 })] }]) assert.throws(() => h.snapshotMessageAttachmentEdit(message(patch), EXPECTED))
  for (const key of ["url", "proxy_url"]) { const row: Record<string, unknown> = attachment(); delete row[key]; assert.throws(() => h.snapshotMessageAttachmentEdit(message({ attachments: [row] }), EXPECTED)) }
})

test("target derives complete removal manifest and sparse slots while retained order stays irrelevant", async () => {
  const h = await helper(), before = h.snapshotMessageAttachmentEdit(message({ attachments: [attachment("1"), attachment("9", "remove.txt")] }), EXPECTED)
  const target = h.deriveMessageAttachmentEditTarget(before, { retainedIds: ["1"], uploads: [{ filename: "a.txt", sizeBytes: 10, description: null }, { filename: "b.txt", sizeBytes: 20, description: "B" }], content: PRESERVE })
  assert.deepEqual(h.messageAttachmentEditTargetView(target), { retainedAttachmentIds: ["1"], removedAttachmentIds: ["9"], uploads: [{ slot: 0, filename: "a.txt", sizeBytes: 10, description: null }, { slot: 2, filename: "b.txt", sizeBytes: 20, description: "B" }], content: PRESERVE, finalAttachmentCount: 3, writeRequired: true })
  assert.equal(Object.isFrozen(h.messageAttachmentEditTargetWitness(target)), true)
})

test("noop is exact set and caption equality with no upload inference and empty final presentation refused", async () => {
  const h = await helper(), before = h.snapshotMessageAttachmentEdit(message({ attachments: [attachment("1"), attachment("2", "two.txt")] }), EXPECTED)
  assert.equal(h.messageAttachmentEditTargetView(h.deriveMessageAttachmentEditTarget(before, { retainedIds: ["2", "1"], uploads: [], content: PRESERVE })).writeRequired, false)
  assert.equal(h.messageAttachmentEditTargetView(h.deriveMessageAttachmentEditTarget(before, { retainedIds: [], uploads: [{ filename: "old.txt", sizeBytes: 1, description: null }], content: PRESERVE })).writeRequired, true)
  assert.throws(() => h.deriveMessageAttachmentEditTarget(before, { retainedIds: [], uploads: [], content: { kind: "replace", value: "" } }))
  assert.equal(h.messageAttachmentEditTargetView(h.deriveMessageAttachmentEditTarget(before, { retainedIds: [], uploads: [], content: PRESERVE })).finalAttachmentCount, 0)
  for (const selection of [{ retainedIds: ["404"], uploads: [], content: PRESERVE }, { retainedIds: ["1", "1"], uploads: [], content: PRESERVE }, { retainedIds: ["1"], uploads: [{ filename: "OLD.TXT", sizeBytes: 1, description: null }], content: PRESERVE }, { retainedIds: [], uploads: [{ filename: "new.txt", sizeBytes: 0, description: null }], content: PRESERVE }, { retainedIds: [], uploads: [{ filename: "new.txt", sizeBytes: 10485761, description: null }], content: PRESERVE }, { retainedIds: [], uploads: [], content: { kind: "preserve", value: "caller" } }]) assert.throws(() => h.deriveMessageAttachmentEditTarget(before, selection as never))
})

test("response matcher associates new IDs without order and requires exact retained metadata and suppressed replaced mentions", async () => {
  const h = await helper(), before = h.snapshotMessageAttachmentEdit(message({ attachments: [attachment("1", "old.txt", { description: "", flags: 8, width: null })] }), EXPECTED)
  const target = h.deriveMessageAttachmentEditTarget(before, { retainedIds: ["1"], uploads: [{ filename: "new.txt", sizeBytes: 5, description: "New" }], content: { kind: "replace", value: "@everyone <@500>" } })
  const after = message({ content: "@everyone <@500>", mentions: [], mention_roles: [], attachments: [attachment("900", "new.txt", { size: 5, description: "New" }), attachment("1", "old.txt", { description: "", flags: 8, width: null })], edited_timestamp: "2026-11-23T01:00:00.123456789Z" })
  const observed = h.matchMessageAttachmentEditResponse(after, before, target)
  assert.deepEqual(h.messageAttachmentEditObservedView(observed), { id: "300", attachments: [{ id: "1", filename: "old.txt", sizeBytes: 0, descriptionPresent: true }, { id: "900", filename: "new.txt", sizeBytes: 5, descriptionPresent: true }] })
  const readback = { ...after, attachments: [...after.attachments].reverse(), edited_timestamp: "2026-11-23T01:00:00.123456790Z" }
  assert.deepEqual(h.messageAttachmentEditObservedWitness(h.matchMessageAttachmentEditResponse(readback, before, target)), h.messageAttachmentEditObservedWitness(observed))
  for (const patch of [{ mentions: [{ id: "500" }] }, { mention_roles: ["600"] }, { mention_everyone: true }, { pinned: false }, { content: "wrong" }, { timestamp: "2026-11-23T00:00:01Z" }, { attachments: [attachment("900", "new.txt", { size: 5, description: "New" })] }, { attachments: [attachment("900", "new.txt", { size: 4, description: "New" }), after.attachments[1]] }, { attachments: [after.attachments[0], attachment("1", "old.txt", { description: "", flags: 0, width: null })] }, { attachments: [after.attachments[0], attachment("1", "old.txt", { description: "", flags: 8 })] }]) assert.throws(() => h.matchMessageAttachmentEditResponse({ ...after, ...patch }, before, target))
})

test("preserved caption authenticates mention identities and removal never reuses an old ID for uploads", async () => {
  const h = await helper(), before = h.snapshotMessageAttachmentEdit(message({ attachments: [attachment("1"), attachment("2", "removed.txt")] }), EXPECTED), target = h.deriveMessageAttachmentEditTarget(before, { retainedIds: ["1"], uploads: [], content: PRESERVE })
  const after = message({ edited_timestamp: "2026-11-23T00:01:00Z", mentions: [{ id: "500", username: "changed" }] })
  h.matchMessageAttachmentEditResponse(after, before, target)
  for (const patch of [{ mentions: [] }, { mention_roles: [] }, { mention_everyone: true }, { attachments: [attachment(), attachment("2", "removed.txt")] }]) assert.throws(() => h.matchMessageAttachmentEditResponse({ ...after, ...patch }, before, target))
  const replacement = h.deriveMessageAttachmentEditTarget(before, { retainedIds: [], uploads: [{ filename: "new.txt", sizeBytes: 1, description: null }], content: PRESERVE })
  for (const id of ["1", "2"]) assert.throws(() => h.matchMessageAttachmentEditResponse(message({ attachments: [attachment(id, "new.txt", { size: 1 })] }), before, replacement))
})

test("private witnesses retain unknown state and exact timestamp freshness without trusting forged handles", async () => {
  const h = await helper(), a = h.snapshotMessageAttachmentEdit(message({ future: { state: 1 } }), EXPECTED), b = h.snapshotMessageAttachmentEdit(message({ future: { state: 2 } }), EXPECTED)
  assert.notDeepEqual(h.messageAttachmentEditWitness(a), h.messageAttachmentEditWitness(b))
  const later = h.snapshotMessageAttachmentEdit(message({ edited_timestamp: "2026-11-23T00:00:00.000000001Z" }), EXPECTED), latest = h.snapshotMessageAttachmentEdit(message({ edited_timestamp: "2026-11-23T00:00:00.000000002Z" }), EXPECTED)
  assert.notDeepEqual(h.messageAttachmentEditWitness(later), h.messageAttachmentEditWitness(latest))
  const target = h.deriveMessageAttachmentEditTarget(a, { retainedIds: ["1"], uploads: [], content: PRESERVE })
  assert.throws(() => h.matchMessageAttachmentEditResponse(message(), b, target))
  for (const forged of [{}, Object.create(a), new Proxy(a, {})]) { assert.throws(() => h.messageAttachmentEditView(forged as never)); assert.throws(() => h.messageAttachmentEditTargetView(forged as never)); assert.throws(() => h.messageAttachmentEditObservedView(forged as never)) }
})

test("capture refuses callbacks proxies inherited options and serialization hooks before execution", async () => {
  const h = await helper(); let callbacks = 0
  const getter = Object.defineProperty({}, "content", { enumerable: true, get() { callbacks++; return "PRIVATE_CALLBACK" } })
  const proxy = new Proxy({}, { ownKeys() { callbacks++; return [] } })
  for (const value of [getter, proxy, Object.assign(Object.create({ content: "inherited" }), REQUEST), { ...REQUEST, attachments: [Object.defineProperty({ kind: "retain" }, "attachmentId", { enumerable: true, get() { callbacks++; return "1" } })] }]) assert.throws(() => h.normalizeMessageAttachmentEditRequest(value))
  assert.throws(() => h.captureMessageAttachmentEditRequestOptions(Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return undefined } })))
  for (const prototype of [Object.prototype, Array.prototype]) {
    Object.defineProperty(prototype, "toJSON", { configurable: true, get() { callbacks++; return () => "PRIVATE_HOOK" } })
    try { for (const run of [() => h.captureMessageAttachmentEditData({ a: [] }), () => h.captureMessageAttachmentEditValue([1]), () => h.normalizeMessageAttachmentEditRequest(REQUEST), () => h.snapshotMessageAttachmentEdit(message(), EXPECTED)]) assert.throws(run) } finally { Reflect.deleteProperty(prototype, "toJSON") }
  }
  const old = Object.getPrototypeOf(Array.prototype), alien = Object.create(old); Object.defineProperty(alien, "toJSON", { get() { callbacks++; return null } })
  try { Object.setPrototypeOf(Array.prototype, alien); assert.throws(() => h.captureMessageAttachmentEditData([1])) } finally { Object.setPrototypeOf(Array.prototype, old) }
  assert.equal(callbacks, 0)
  const captured = h.captureMessageAttachmentEditValue({ a: [{ b: 1 }] }); assert.equal(Object.isFrozen(captured.a[0]), true)
  assert.throws(() => h.captureMessageAttachmentEditData(Array(1001).fill(null))); assert.throws(() => h.captureMessageAttachmentEditData("x".repeat(8388609)))
  assert.throws(() => h.snapshotMessageAttachmentEdit(message({ future: "x".repeat(262144) }), EXPECTED))
})

test("native options retain cancellation and captured input cannot be mutated after admission", async () => {
  const h = await helper(), controller = new AbortController(), options = h.captureMessageAttachmentEditRequestOptions({ signal: controller.signal })
  assert.equal(options.signal?.aborted, false); controller.abort(); assert.equal(options.signal?.aborted, true)
  assert.throws(() => h.captureMessageAttachmentEditRequestOptions({ signal: controller.signal }))
  assert.throws(() => h.captureMessageAttachmentEditRequestOptions({ private: "value" } as never))
  const raw = structuredClone(REQUEST), captured = h.captureMessageAttachmentEditRequest(raw); raw.attachments.length = 0
  assert.equal(captured.attachments.length, 2)
})

test("inherited optional selectors are refused without executing getters or inherited output setters", async () => {
  const h = await helper(); let callbacks = 0
  for (const field of ["filename", "description"]) {
    Object.defineProperty(Object.prototype, field, { configurable: true, get() { callbacks++; return "inherited" } })
    try { assert.throws(() => h.normalizeMessageAttachmentEditRequest({ ...REQUEST, attachments: [{ kind: "upload", filePath: "/owned/plain.txt" }] }), field) } finally { Reflect.deleteProperty(Object.prototype, field) }
  }
  for (const field of ["flags", "ephemeral", "waveform"]) {
    Object.defineProperty(Object.prototype, field, { configurable: true, get() { callbacks++; return false } })
    try { assert.throws(() => h.snapshotMessageAttachmentEdit(message(), EXPECTED), field) } finally { Reflect.deleteProperty(Object.prototype, field) }
  }
  Object.defineProperty(Object.prototype, "author", { configurable: true, set() { callbacks++; throw new Error("PRIVATE_SETTER") } })
  try { const state = h.snapshotMessageAttachmentEdit(message(), EXPECTED); assert.equal(h.messageAttachmentEditView(state).id, "300") } finally { Reflect.deleteProperty(Object.prototype, "author") }
  assert.equal(callbacks, 0)
})

test("complete ten attachment target avoids every retained decimal slot and binds own metadata presence", async () => {
  const h = await helper(), rows = Array.from({ length: 9 }, (_, i) => attachment(String(i + 1), `${i}.txt`)), before = h.snapshotMessageAttachmentEdit(message({ attachments: rows }), EXPECTED)
  const target = h.deriveMessageAttachmentEditTarget(before, { retainedIds: rows.map(row => row.id), uploads: [{ filename: "new.txt", sizeBytes: 1, description: null }], content: PRESERVE })
  assert.equal(h.messageAttachmentEditTargetView(target).uploads[0]?.slot, 0); assert.equal(h.messageAttachmentEditTargetView(target).finalAttachmentCount, 10)
  assert.throws(() => h.deriveMessageAttachmentEditTarget(before, { retainedIds: rows.map(row => row.id), uploads: [{ filename: "a.txt", sizeBytes: 1, description: null }, { filename: "b.txt", sizeBytes: 1, description: null }], content: PRESERVE }))
  const original = h.snapshotMessageAttachmentEdit(message({ attachments: [attachment("1", "old.txt", { flags: 8, is_spoiler: true, title: null, duration_secs: 2.5, height: null, width: 5, ephemeral: false, future: { state: 1 } })] }), EXPECTED)
  const selected = h.deriveMessageAttachmentEditTarget(original, { retainedIds: ["1"], uploads: [], content: PRESERVE })
  h.matchMessageAttachmentEditResponse(message({ attachments: [attachment("1", "old.txt", { flags: 8, is_spoiler: true, title: null, duration_secs: 2.5, height: null, width: 5, ephemeral: false, future: { state: 1 } })] }), original, selected)
  for (const patch of [{ flags: 0 }, { is_spoiler: false }, { title: "" }, { future: { state: 2 } }]) assert.throws(() => h.matchMessageAttachmentEditResponse(message({ attachments: [attachment("1", "old.txt", { flags: 8, is_spoiler: true, title: null, duration_secs: 2.5, height: null, width: 5, ephemeral: false, future: { state: 1 }, ...patch })] }), original, selected))
})

test("all public failures stay content-free and pure matching performs no fetch", async () => {
  const h = await helper(), originalFetch = globalThis.fetch; let calls = 0
  globalThis.fetch = async () => { calls++; throw new Error("PRIVATE_PROVIDER") }
  try {
    const before = h.snapshotMessageAttachmentEdit(message(), EXPECTED), target = h.deriveMessageAttachmentEditTarget(before, { retainedIds: ["1"], uploads: [], content: PRESERVE })
    h.messageAttachmentEditObservedWitness(h.matchMessageAttachmentEditResponse(message(), before, target))
    for (const run of [() => h.normalizeMessageAttachmentEditRequest({ ...REQUEST, operationKey: "PRIVATE_SECRET_BAD_KEY".repeat(100) }), () => h.snapshotMessageAttachmentEdit(message({ attachments: [{ id: "PRIVATE_SECRET" }] }), EXPECTED), () => h.matchMessageAttachmentEditResponse({ private: "PRIVATE_SECRET" }, before, target), () => h.captureMessageAttachmentEditData(new Proxy({}, { ownKeys() { throw new Error("PRIVATE_SECRET") } }))]) {
      let caught: unknown
      try { run() } catch (error) { caught = error }
      assert.ok(caught instanceof h.MessageAttachmentEditEvidenceError)
      assert.equal(String(caught).includes("PRIVATE"), false); assert.equal(JSON.stringify(caught).includes("PRIVATE"), false); assert.equal(Object.hasOwn(caught, "cause"), false)
    }
    assert.equal(calls, 0)
  } finally { globalThis.fetch = originalFetch }
})

test("foreign proxy prototypes cannot run has traps during optional selection refusal", async () => {
  const h = await helper(); let callbacks = 0
  const foreign = new Proxy({}, { has() { callbacks++; return false }, get() { callbacks++; return undefined }, ownKeys() { callbacks++; return [] } })
  assert.throws(() => h.captureMessageAttachmentEditRequest(Object.assign(Object.create(foreign), REQUEST)))
  assert.throws(() => h.normalizeMessageAttachmentEditRequest(Object.assign(Object.create(foreign), REQUEST)))
  assert.throws(() => h.captureMessageAttachmentEditRequestOptions(Object.create(foreign)))
  assert.equal(callbacks, 0)
})

test("only independently documented ordinary attachment flag bits survive exact retained matching", async () => {
  const h = await helper()
  for (const flags of [0, 4, 8, 16, 32, 64, 128, 252]) {
    const raw = message({ attachments: [attachment("1", "old.txt", { flags })] }), before = h.snapshotMessageAttachmentEdit(raw, EXPECTED), target = h.deriveMessageAttachmentEditTarget(before, { retainedIds: ["1"], uploads: [], content: PRESERVE })
    h.matchMessageAttachmentEditResponse(raw, before, target)
  }
  for (const flags of [1, 2, 3, 256, 512, 2147483647]) assert.throws(() => h.snapshotMessageAttachmentEdit(message({ attachments: [attachment("1", "old.txt", { flags })] }), EXPECTED))
})

test("same-caption explicit replacement writes to establish suppression while preserve mode retains historical mentions", async () => {
  const h = await helper()
  for (const mentions of [{ mentions: [{ id: "500" }], mention_roles: [], mention_everyone: false }, { mentions: [], mention_roles: ["600"], mention_everyone: false }, { mentions: [], mention_roles: [], mention_everyone: true }]) {
    const raw = message(mentions), before = h.snapshotMessageAttachmentEdit(raw, EXPECTED)
    assert.equal(h.messageAttachmentEditTargetView(h.deriveMessageAttachmentEditTarget(before, { retainedIds: ["1"], uploads: [], content: PRESERVE })).writeRequired, false)
    const target = h.deriveMessageAttachmentEditTarget(before, { retainedIds: ["1"], uploads: [], content: { kind: "replace", value: raw.content } })
    assert.equal(h.messageAttachmentEditTargetView(target).writeRequired, true)
    h.matchMessageAttachmentEditResponse(message({ mentions: [], mention_roles: [], mention_everyone: false }), before, target)
    assert.throws(() => h.matchMessageAttachmentEditResponse(raw, before, target))
  }
  const raw = message({ mentions: [], mention_roles: [] }), before = h.snapshotMessageAttachmentEdit(raw, EXPECTED)
  assert.equal(h.messageAttachmentEditTargetView(h.deriveMessageAttachmentEditTarget(before, { retainedIds: ["1"], uploads: [], content: { kind: "replace", value: raw.content } })).writeRequired, false)
})
