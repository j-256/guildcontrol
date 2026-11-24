import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { JsonlActivityLog, type DirectMessageActivity } from "../src/activity-log.js"
import { FileOperationStore, operationKeyHash, type DirectMessageOperationReceipt } from "../src/operation-store.js"

const RECIPIENT = "100000000000000001"
const CHANNEL = "200000000000000001"
const MESSAGE = "300000000000000001"
const REPLY = "300000000000000002"
const DIGEST = `hmac-sha256:${"a".repeat(64)}`

function receipt(replyToMessageId: string | null = null): DirectMessageOperationReceipt {
  return {
    action: "edit", activityId: "embed-caption-receipt-test", attachmentSizeBytes: null,
    channelId: CHANNEL, error: null, kind: "direct-message-change",
    messageFormat: "embed-caption" as DirectMessageOperationReceipt["messageFormat"],
    messageId: MESSAGE, operationKeyHash: operationKeyHash("embed-caption-receipt-operation"),
    planDigest: DIGEST, recipientId: RECIPIENT, replyToMessageId, requestDigest: DIGEST,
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

async function directory(context: test.TestContext): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "guildcontrol-caption-receipt-"))
  context.after(() => rm(path, { recursive: true, force: true }))
  return path
}

async function storedText(path: string): Promise<string> {
  const values: string[] = []
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name)
    if (entry.isDirectory()) values.push(await storedText(child))
    else values.push(await readFile(child, "utf8"))
  }
  return values.join("\n")
}

test("embed caption edit receipts and activities reopen without content or preservation payloads", async context => {
  for (const reply of [null, REPLY]) {
    const root = await directory(context)
    const storePath = join(root, "receipts")
    const logPath = join(root, "activity.jsonl")
    const store = new FileOperationStore(storePath)
    const log = new JsonlActivityLog(logPath)
    const reserved = receipt(reply)
    assert.equal((await store.reserveDirectMessage(reserved)).created, true)
    await log.append(activity(reserved))
    const dispatched = { ...reserved, stage: "message-dispatched", timestamp: "2026-11-24T00:00:01.000Z" } as const
    await store.checkpointDirectMessage(dispatched)
    const completed = { ...dispatched, stage: "terminal", status: "completed", timestamp: "2026-11-24T00:00:02.000Z", verification: "match" } as const
    await store.finishDirectMessage(completed)
    await log.append(activity(completed))
    assert.deepEqual(await new FileOperationStore(storePath).getDirectMessage("direct-message-change", reserved.operationKeyHash), completed)
    assert.deepEqual((await new JsonlActivityLog(logPath).list()).entries, [activity(completed), activity(reserved)])
    assert.doesNotMatch(await storedText(root), /https?:|content|embeds|layout|caption-receipt-operation/u)
  }
})

test("embed caption receipts and activities reject every non-edit action and extra content", async context => {
  const root = await directory(context)
  const store = new FileOperationStore(join(root, "receipts"))
  const log = new JsonlActivityLog(join(root, "activity.jsonl"))
  const base = receipt()
  const invalid = [
    { ...base, action: "send", channelId: null, messageId: null },
    { ...base, action: "reply", messageId: null, replyToMessageId: REPLY },
    { ...base, action: "delete" },
    { ...base, content: "Private replacement caption" },
    { ...base, retainedEmbeds: [{ imageUrl: "https://private.invalid/image" }] },
  ]
  for (const value of invalid) {
    await assert.rejects(store.reserveDirectMessage(value as DirectMessageOperationReceipt))
    await assert.rejects(log.append(activity(value as DirectMessageOperationReceipt)))
  }
  assert.equal((await log.list()).entries.length, 0)
})
