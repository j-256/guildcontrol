import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { FileOperationStore } from "../src/operation-store.js"
import { captureWebhookThreadChangeReceipt, parseWebhookThreadChangeActivity, webhookThreadChangeActivity, type WebhookThreadChangeReceipt } from "../src/webhook-thread-message-change-proof.js"
const digest = "hmac-sha256:" + "b".repeat(64)
const pending: WebhookThreadChangeReceipt = { schemaVersion: 1, kind: "webhook-thread-message-change", action: "edit", applicationId: "100", botId: "200", guildId: "300", webhookId: "400", parentChannelId: "500", threadId: "600", messageId: "700", resourceId: "700", activityId: "change1", operationKeyHash: "sha256:" + "a".repeat(64), requestDigest: digest, planDigest: digest, timestamp: "2025-01-02T12:00:00.000Z", status: "pending", verification: null, error: null, effectDigest: null, receiptProof: null }
test("known message IDs and action are fixed at reservation, all terminal fields match on repetition", async t => {
  const root = await mkdtemp(join(tmpdir(), "message-change-record-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new FileOperationStore(root)
  for (const bad of [{ threadId: null }, { action: "post" }, { resourceId: pending.webhookId }, { effectDigest: digest }, { content: "private" }]) assert.throws(() => captureWebhookThreadChangeReceipt({ ...pending, ...bad }))
  assert.equal(parseWebhookThreadChangeActivity({ ...webhookThreadChangeActivity(pending), reason: "private" }), undefined)
  assert.equal((await store.reserve(pending)).created, true)
  const terminal = { ...pending, status: "completed" as const, verification: "match" as const, effectDigest: digest, receiptProof: digest }
  for (const change of [{ threadId: "601" }, { timestamp: "2025-01-03T12:00:00.000Z" }, { action: "delete" as const }, { applicationId: "101" }]) await assert.rejects(store.finish({ ...terminal, ...change }))
  await store.finish(terminal)
  await assert.rejects(store.finish({ ...terminal, receiptProof: "hmac-sha256:" + "c".repeat(64) }))
  assert.deepEqual({ ...await store.get(pending.kind, pending.operationKeyHash) }, terminal)
})
