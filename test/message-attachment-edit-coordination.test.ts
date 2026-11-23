import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { FileOperationStore, operationKeyHash, type StandardOperationReceipt } from "../src/operation-store.js"
import { FileWriteCoordinator, writeResourceTarget, type WriteCoordinationTarget } from "../src/write-coordination.js"

const CHANNEL = "200000000000000001"
const MESSAGE = "300000000000000001"
const OTHER = "300000000000000002"
const HASH = operationKeyHash("attachment-edit-coordination-0001")
const DIGEST = `hmac-sha256:${"a".repeat(64)}`
const targets = [writeResourceTarget("channel", CHANNEL), writeResourceTarget("message", MESSAGE)]
function receipt(status: StandardOperationReceipt["status"], resourceId = MESSAGE): StandardOperationReceipt {
  return { kind: "message-attachment-edit", activityId: "attachment-edit-activity", guildId: "100000000000000001", resourceId, operationKeyHash: HASH, planDigest: DIGEST, schemaVersion: 1, status, error: status === "failed" || status === "uncertain" ? "DiscordApiError.unknown" : null, verification: status === "completed" ? "match" : null, timestamp: "2026-11-23T10:00:00.000Z" }
}
async function fixture(context: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-attachment-edit-coordination-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  const store = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), store)
  return { root, store, coordinator, intent: { kind: "message-attachment-edit" as const, operationKeyHash: HASH, planDigest: DIGEST, targets } }
}

test("attachment edit receipts bind the known exact message in every outcome and release verified outcomes", async context => {
  for (const status of ["completed", "failed"] as const) await context.test(status, async child => {
    const f = await fixture(child)
    const result = await f.coordinator.run(f.intent, async () => {
      assert.equal((await f.store.reserve(receipt("pending"))).created, true)
      await f.store.finish(receipt(status))
      return status
    })
    assert.equal(result, status)
    assert.equal((await f.coordinator.list()).claims.length, 0)
    assert.equal((await f.store.get("message-attachment-edit", HASH))?.resourceId, MESSAGE)
  })
})

test("attachment edits retain exact target quarantine on uncertainty and block enrolled overlapping writers", async context => {
  const f = await fixture(context)
  await assert.rejects(f.coordinator.run(f.intent, async () => {
    await f.store.reserve(receipt("pending"))
    await f.store.finish(receipt("uncertain"))
    throw new Error("transport outcome unavailable")
  }), /quarantin/iu)
  assert.equal((await f.coordinator.list()).claims.length, 1)
  let callbacks = 0
  await assert.rejects(f.coordinator.run({ kind: "message-pin", operationKeyHash: operationKeyHash("overlapping-reviewed-pin-0001"), planDigest: DIGEST, targets: [writeResourceTarget("message", MESSAGE)] }, async () => { callbacks += 1 }), /conflict|quarantin/iu)
  assert.equal(callbacks, 0)
})

test("attachment edit coordinator refuses a completed receipt naming another message", async context => {
  const f = await fixture(context)
  await assert.rejects(f.coordinator.run(f.intent, async () => {
    await f.store.reserve(receipt("pending"))
    await f.store.finish(receipt("completed", OTHER))
    return "wrong-target"
  }), /quarantin/iu)
  assert.equal((await f.coordinator.list()).claims.length, 1)
})

test("attachment edit coordinator requires exactly one canonical channel and message with no duplicates", async context => {
  for (const selected of [[], [targets[0]!], [targets[1]!], [...targets, targets[0]!], [targets[0]!, writeResourceTarget("role", MESSAGE)], [writeResourceTarget("channel", "0200000000000000001"), targets[1]!]] as WriteCoordinationTarget[][]) {
    const f = await fixture(context)
    let callbacks = 0
    await assert.rejects(f.coordinator.run({ ...f.intent, targets: selected }, async () => { callbacks += 1 }), /coordination|target|canonical/iu)
    assert.equal(callbacks, 0)
  }
})

test("attachment edit operation store rejects drift and missing known target", async context => {
  const f = await fixture(context)
  for (const bad of [{ ...receipt("completed"), verification: "drift" }, { ...receipt("pending"), resourceId: null }]) {
    await assert.rejects(f.store.reserve(bad as StandardOperationReceipt), /receipt|resource|state|identity/iu)
  }
})
