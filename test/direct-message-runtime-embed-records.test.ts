import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { JsonlActivityLog, type DirectMessageActivity } from "../src/activity-log.js"
import { FileOperationStore, operationKeyHash, type DirectMessageOperationReceipt } from "../src/operation-store.js"
import { WriteCoordinationQuarantinedError } from "../src/errors.js"
import { FileWriteCoordinator, writeResourceTarget } from "../src/write-coordination.js"

const RECIPIENT = "100000000000000001"
const CHANNEL = "200000000000000001"
const MESSAGE = "300000000000000001"
const REPLY = "300000000000000002"
const DIGEST = `hmac-sha256:${"a".repeat(64)}`
const KEY = "timed-embed-record-operation"

function receipt(): DirectMessageOperationReceipt {
  return {
    action: "edit", activityId: "timed-embed-record", attachmentSizeBytes: null,
    channelId: CHANNEL, error: null, kind: "direct-message-change",
    messageFormat: "timed-embed" as DirectMessageOperationReceipt["messageFormat"],
    messageId: MESSAGE, operationKeyHash: operationKeyHash(KEY), planDigest: DIGEST,
    recipientId: RECIPIENT, replyToMessageId: REPLY, requestDigest: DIGEST,
    schemaVersion: 2, stage: "reserved", status: "pending",
    timestamp: "2026-11-24T00:00:00.000Z", verification: null,
  }
}

function activity(value: DirectMessageOperationReceipt): DirectMessageActivity {
  const { activityId, attachmentSizeBytes, schemaVersion, ...rest } = value
  void attachmentSizeBytes
  void schemaVersion
  return { ...rest, id: activityId, schemaVersion: 1, verification: value.verification === "match" ? "match" : null }
}

async function fixture(context: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-timed-embed-record-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  return { root, store: new FileOperationStore(join(root, "receipts")), log: new JsonlActivityLog(join(root, "activity.jsonl")) }
}

test("timed embed receipts preserve one effective witness through checkpoints and reopen without authored data", async context => {
  for (const action of ["send", "edit"] as const) {
    const f = await fixture(context)
    const reserved = { ...receipt(), action, ...(action === "send" ? { channelId: null, messageId: null, replyToMessageId: null } : {}) }
    assert.equal((await f.store.reserveDirectMessage(reserved)).created, true)
    await f.log.append(activity(reserved))
    const ready = { ...reserved, channelId: CHANNEL, ...(action === "send" ? { stage: "channel-ready" as const } : {}) }
    if (action === "send") await f.store.checkpointDirectMessage(ready)
    const dispatched = { ...ready, messageId: MESSAGE, stage: "message-dispatched" as const }
    await f.store.checkpointDirectMessage(dispatched)
    const completed = { ...dispatched, stage: "terminal" as const, status: "completed" as const, verification: "match" as const }
    await f.store.finishDirectMessage(completed)
    await f.log.append(activity(completed))
    assert.deepEqual(await new FileOperationStore(join(f.root, "receipts")).getDirectMessage("direct-message-change", reserved.operationKeyHash), completed)
    assert.deepEqual((await new JsonlActivityLog(join(f.root, "activity.jsonl")).list()).entries, [activity(completed), activity(reserved)])
    assert.doesNotMatch(await readFile(join(f.root, "activity.jsonl"), "utf8"), /"embed"|"content"|"layout"|"timestampMode"|"executionTimestamp"|timed-embed-record-operation/u)
  }
})

test("timed embed durable records reject reply, delete, authored fields and witness replacement", async context => {
  const f = await fixture(context)
  const base = receipt()
  for (const value of [
    { ...base, action: "reply", messageId: null }, { ...base, action: "delete" },
    { ...base, embed: { title: "Private presentation" } },
    { ...base, executionTimestamp: "2026-11-24T12:34:56.789Z" },
  ]) {
    await assert.rejects(f.store.reserveDirectMessage(value as DirectMessageOperationReceipt))
    await assert.rejects(f.log.append(activity(value as DirectMessageOperationReceipt)))
  }
  await f.store.reserveDirectMessage(base)
  await assert.rejects(f.store.checkpointDirectMessage({ ...base, stage: "message-dispatched", requestDigest: `hmac-sha256:${"b".repeat(64)}` }))
  assert.deepEqual(await f.store.getDirectMessage("direct-message-change", base.operationKeyHash), base)
})

test("timed embed coordinator settles exact completion and preserves uncertainty across a new coordinator", async context => {
  for (const status of ["completed", "uncertain"] as const) {
    const f = await fixture(context)
    const pending = receipt()
    const coordinatorPath = join(f.root, "coordination")
    const coordinator = new FileWriteCoordinator(coordinatorPath, f.store)
    const intent = { kind: "direct-message-change" as const, operationKeyHash: pending.operationKeyHash, planDigest: DIGEST, targets: [writeResourceTarget("user", RECIPIENT), writeResourceTarget("channel", CHANNEL), writeResourceTarget("message", MESSAGE)] }
    const operation = async () => {
      await f.store.reserveDirectMessage(pending)
      await f.store.checkpointDirectMessage({ ...pending, stage: "message-dispatched" })
      await f.store.finishDirectMessage({ ...pending, stage: "terminal", status, error: status === "uncertain" ? "Error" : null, verification: status === "completed" ? "match" : null })
      return "observed"
    }
    if (status === "completed") {
      assert.equal(await coordinator.run(intent, operation), "observed")
      assert.deepEqual((await coordinator.list()).claims, [])
    } else {
      await assert.rejects(coordinator.run(intent, operation), WriteCoordinationQuarantinedError)
      const restarted = new FileWriteCoordinator(coordinatorPath, f.store)
      assert.equal((await restarted.list()).claims[0]?.receiptState, "uncertain")
      let mutations = 0
      await assert.rejects(restarted.run({ ...intent, operationKeyHash: operationKeyHash("timed-embed-fresh-intent") }, async () => { mutations++; return "must remain blocked" }), WriteCoordinationQuarantinedError)
      assert.equal(mutations, 0)
    }
  }
})
