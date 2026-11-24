import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import test from "node:test"
import { JsonlActivityLog, type ActivityEntry } from "../src/activity-log.js"
import { FileOperationStore, operationKeyHash, type StandardApplicationOperationReceipt } from "../src/operation-store.js"

const APPLICATION = "900000000000000001"
const BOT = "900000000000000002"
const OTHER_APPLICATION = "900000000000000003"
const DIGEST = `hmac-sha256:${"a".repeat(64)}`
const OPERATION_HASH = operationKeyHash("application-tag-record-operation")

function receipt(): StandardApplicationOperationReceipt {
  return { kind: "application-tag-change", schemaVersion: 1, activityId: "tag-record-test", applicationId: APPLICATION, operationKeyHash: OPERATION_HASH, planDigest: DIGEST, status: "pending", resourceId: null, timestamp: "2026-11-24T00:00:00.000Z", error: null, verification: null } as unknown as StandardApplicationOperationReceipt
}

function activity() {
  return { kind: "application-tag-change", schemaVersion: 1, id: "tag-record-test", applicationId: APPLICATION, botId: BOT, operationKeyHash: OPERATION_HASH, planDigest: DIGEST, currentTagCount: 2, desiredTagCount: 2, addedTagCount: 1, removedTagCount: 1, status: "pending", timestamp: "2026-11-24T00:00:00.000Z", error: null, verification: null }
}

async function fixture(context: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-tag-record-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  return { root, store: new FileOperationStore(join(root, "operations")), log: new JsonlActivityLog(join(root, "activity.jsonl")) }
}

test("application tag receipts and activity reopen with exact content-free application outcomes", async context => {
  for (const status of ["completed", "failed", "uncertain"] as const) {
    const f = await fixture(context)
    const pending = receipt()
    assert.equal((await f.store.reserveApplication(pending)).created, true)
    await f.log.append(activity() as unknown as ActivityEntry)
    const terminal = { ...pending, status, timestamp: "2026-11-24T00:00:01.000Z", resourceId: status === "failed" ? null : APPLICATION, error: status === "completed" ? null : "Error", verification: status === "completed" ? "match" : null } as StandardApplicationOperationReceipt
    await f.store.finishApplication(terminal)
    const terminalActivity = { ...activity(), status, timestamp: terminal.timestamp, error: terminal.error, verification: terminal.verification }
    await f.log.append(terminalActivity as unknown as ActivityEntry)
    assert.deepEqual(JSON.parse(JSON.stringify(await new FileOperationStore(join(f.root, "operations")).getApplication(pending.kind, OPERATION_HASH))), terminal)
    assert.deepEqual(JSON.parse(JSON.stringify((await new JsonlActivityLog(join(f.root, "activity.jsonl")).list()).entries)), [terminalActivity, activity()])
    assert.doesNotMatch(await readFile(join(f.root, "activity.jsonl"), "utf8"), /"tags"|description|reviewReason|application-tag-record-operation/u)
  }
})

test("application tag receipts reject foreign resources, drift, raw labels and new schema defaults", async context => {
  const f = await fixture(context)
  for (const change of [
    { schemaVersion: 2 }, { tags: ["Private tag"] }, { applicationId: "0" },
    { applicationId: "0900000000000000001" }, { resourceId: OTHER_APPLICATION },
  ]) await assert.rejects(f.store.reserveApplication({ ...receipt(), ...change } as StandardApplicationOperationReceipt))
  await f.store.reserveApplication(receipt())
  for (const change of [
    { status: "uncertain", error: "Error", resourceId: null },
    { status: "uncertain", error: "Error", resourceId: OTHER_APPLICATION },
    { status: "completed", resourceId: APPLICATION, verification: "drift" },
    { status: "completed", resourceId: OTHER_APPLICATION, verification: "match" },
  ]) await assert.rejects(f.store.finishApplication({ ...receipt(), ...change } as StandardApplicationOperationReceipt))
})

test("application tag activity rejects raw payloads, invalid count arithmetic and partial selectors", async context => {
  const f = await fixture(context)
  const invalid = [
    { ...activity(), tags: ["Private tag"] },
    { ...activity(), desiredTagCount: 3 },
    { ...activity(), addedTagCount: 6 },
    { ...activity(), removedTagCount: -1 },
    { ...activity(), currentTagCount: 0, desiredTagCount: 0, addedTagCount: 0, removedTagCount: 0 },
    { ...activity(), applicationId: "0" },
    { ...activity(), kind: "application-intent-enablement", intent: "guild-members" },
  ]
  for (const value of invalid) await assert.rejects(f.log.append(value as unknown as ActivityEntry))
  assert.deepEqual((await f.log.list()).entries, [])
})

test("application tag durable admission never invokes accessor or proxy callbacks", async context => {
  const f = await fixture(context)
  let callbacks = 0
  const hostileReceipt = { ...receipt(), get activityId() { callbacks++; return "private-tag" } }
  const hostileActivity = { ...activity(), get desiredTagCount() { callbacks++; return 2 } }
  await assert.rejects(f.store.reserveApplication(hostileReceipt))
  await assert.rejects(f.log.append(hostileActivity as unknown as ActivityEntry))
  for (const value of [new Proxy(receipt(), { get() { callbacks++; throw new Error("Private receipt proxy") } }), Object.create({ kind: "application-tag-change" })]) await assert.rejects(f.store.reserveApplication(value as StandardApplicationOperationReceipt))
  assert.equal(callbacks, 0)
})
