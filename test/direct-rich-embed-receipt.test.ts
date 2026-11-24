import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { JsonlActivityLog, type DirectMessageActivity } from "../src/activity-log.js"
import { FileOperationStore, operationKeyHash, type DirectMessageOperationReceipt } from "../src/operation-store.js"

const RECIPIENT = "100000000000000001", CHANNEL = "200000000000000001", MESSAGE = "300000000000000001"
const PLAN = `hmac-sha256:${"a".repeat(64)}`, REQUEST = `hmac-sha256:${"b".repeat(64)}`
const stages = ["reserved", "channel-ready", "message-dispatched", "terminal"] as const
function receipt(format: "embeds" | "rich-embeds", stage: typeof stages[number]): DirectMessageOperationReceipt {
  return { action: "send", activityId: "direct-rich-receipt-test", attachmentSizeBytes: null, channelId: stage === "reserved" ? null : CHANNEL, error: null, kind: "direct-message-change", messageFormat: format, messageId: stage === "message-dispatched" || stage === "terminal" ? MESSAGE : null, operationKeyHash: operationKeyHash("direct-rich-receipt-operation"), planDigest: PLAN, recipientId: RECIPIENT, replyToMessageId: null, requestDigest: REQUEST, schemaVersion: 2, stage, status: stage === "terminal" ? "completed" : "pending", timestamp: `2026-11-24T00:00:0${stages.indexOf(stage)}.000Z`, verification: stage === "terminal" ? "match" : null }
}
function activity(value: DirectMessageOperationReceipt): DirectMessageActivity {
  const { activityId, attachmentSizeBytes: ignoredSize, schemaVersion: ignoredVersion, ...rest } = value
  void ignoredSize
  void ignoredVersion
  return { ...rest, id: activityId, schemaVersion: 1, verification: value.verification === "match" ? "match" : null }
}
async function root(context: test.TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-rich-receipt-"))
  context.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}
async function storedText(directory: string): Promise<string> {
  const values: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) values.push(await storedText(path))
    else { assert.ok(entry.isFile()); values.push(await readFile(path, "utf8")) }
  }
  return values.join("\n")
}

test("rich embed staged receipts and activity reopen with the exact content-free format", async context => {
  for (const format of ["embeds", "rich-embeds"] as const) {
    const directory = await root(context), storePath = join(directory, "receipts"), logPath = join(directory, "activity.jsonl")
    const store = new FileOperationStore(storePath), log = new JsonlActivityLog(logPath)
    const reserved = receipt(format, "reserved")
    assert.equal((await store.reserveDirectMessage(reserved)).created, true)
    await log.append(activity(reserved))
    for (const stage of ["channel-ready", "message-dispatched"] as const) await store.checkpointDirectMessage(receipt(format, stage))
    const completed = receipt(format, "terminal")
    await store.finishDirectMessage(completed)
    await log.append(activity(completed))
    assert.deepEqual(await new FileOperationStore(storePath).getDirectMessage("direct-message-change", reserved.operationKeyHash), completed)
    assert.deepEqual((await new JsonlActivityLog(logPath).list()).entries, [activity(completed), activity(reserved)])
    assert.doesNotMatch(await storedText(storePath), /https?:|proxy_url|imageUrl|authorUrl|layout|embeds":\[/u)
  }
})

test("rich embed receipts and activity refuse replies, delete format changes and extra payloads", async context => {
  const directory = await root(context), store = new FileOperationStore(join(directory, "receipts")), log = new JsonlActivityLog(join(directory, "activity.jsonl"))
  const base = receipt("rich-embeds", "reserved")
  for (const value of [{ ...base, action: "reply", channelId: CHANNEL, replyToMessageId: MESSAGE }, { ...base, action: "delete", channelId: CHANNEL, messageId: MESSAGE }, { ...base, rawLayout: { imageUrl: "https://private.invalid/image" } }]) {
    await assert.rejects(store.reserveDirectMessage(value as DirectMessageOperationReceipt))
    await assert.rejects(log.append(activity(value as DirectMessageOperationReceipt)))
  }
})
