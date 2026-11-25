import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { FileOperationStore } from "../src/operation-store.js"
import { captureWebhookThreadReceipt, parseWebhookThreadActivity, webhookThreadActivity, type WebhookThreadPublicationReceipt } from "../src/webhook-thread-publication-proof.js"

const hash = "sha256:" + "a".repeat(64)
const digest = "hmac-sha256:" + "b".repeat(64)
const reserved: WebhookThreadPublicationReceipt = { schemaVersion: 1, kind: "webhook-thread-publication", applicationId: "100", botId: "200", guildId: "300", webhookId: "400",
  parentChannelId: "500", existingThreadId: null, resourceId: "400", activityId: "publication1", operationKeyHash: hash, requestDigest: digest, planDigest: digest,
  timestamp: "2025-01-02T12:00:00.000Z", status: "pending", verification: null, error: null, threadId: null, messageId: null, effectDigest: null, receiptProof: null, responseDigest: null, checkpointProof: null }
const checkpointed = { ...reserved, threadId: "600", messageId: "700", responseDigest: digest, checkpointProof: digest }
const terminal = { ...checkpointed, status: "completed" as const, verification: "match" as const, receiptProof: digest, effectDigest: digest }
test("only an exact reserved owner may checkpoint IDs once and completion preserves every association and timestamp", async t => {
  const directory = await mkdtemp(join(tmpdir(), "webhook-thread-proof-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const store = new FileOperationStore(directory)
  await assert.rejects(store.reserve(checkpointed))
  await store.reserve(reserved)
  for (const changes of [{ activityId: "foreign" }, { timestamp: "2025-01-03T12:00:00.000Z" }, { requestDigest: "hmac-sha256:" + "c".repeat(64) }]) {
    await assert.rejects(store.checkpointWebhookThreadPublication({ ...reserved, ...changes }, { ...checkpointed, ...changes }))
    await assert.rejects(store.checkpointWebhookThreadPublication(reserved, { ...checkpointed, ...changes }))
  }
  await assert.rejects(store.finish(terminal))
  const choices = await Promise.allSettled([checkpointed, { ...checkpointed, messageId: "701" }].map(candidate => store.checkpointWebhookThreadPublication(reserved, candidate)))
  assert.deepEqual(choices.map(c => c.status).sort(), ["fulfilled", "rejected"])
  const after = captureWebhookThreadReceipt(await store.get(reserved.kind, hash))
  assert.ok(after.messageId === "700" || after.messageId === "701")
  await assert.rejects(store.checkpointWebhookThreadPublication(reserved, checkpointed))
  const completion = { ...terminal, messageId: after.messageId }
  for (const changes of [{ threadId: "601" }, { timestamp: "2025-01-03T12:00:00.000Z" }, { activityId: "foreign" }, { checkpointProof: "hmac-sha256:" + "c".repeat(64) }]) await assert.rejects(store.finish({ ...completion, ...changes }))
  await store.finish(completion)
  const reopened = new FileOperationStore(directory)
  assert.deepEqual({ ...await reopened.get(reserved.kind, hash) }, completion)
  await assert.rejects(reopened.finish({ ...completion, receiptProof: "hmac-sha256:" + "c".repeat(64) }))
})
test("untrusted checkpoint and activity rows cannot invoke getters or proxy traps", () => {
  let accessed = false
  const malicious = () => { accessed = true; throw new Error("unexpected access") }
  const row = Object.defineProperty({ ...reserved }, "threadId", { get: malicious })
  assert.throws(() => captureWebhookThreadReceipt(row))
  assert.throws(() => captureWebhookThreadReceipt(new Proxy(reserved, { ownKeys: malicious })))
  assert.equal(parseWebhookThreadActivity(Object.defineProperty(webhookThreadActivity(reserved), "id", { get: malicious })), undefined)
  assert.equal(parseWebhookThreadActivity({ ...webhookThreadActivity(reserved), content: "secret" }), undefined)
  assert.equal(accessed, false)
})
