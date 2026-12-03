import assert from "node:assert/strict"
import test from "node:test"
import { captureGuildChangeSetReceipt } from "../src/guild-change-set-receipt.js"

const digest = "hmac-sha256:" + "f".repeat(64)
const receipt = {
  schemaVersion: 1, kind: "guild-change-set", guildId: "123", sourceParentId: null, resourceId: "234",
  activityId: "test", outcomeProof: null, operationKeyHash: "sha256:" + "f".repeat(64), timestamp: new Date(0).toISOString(),
  planDigest: digest, requestDigest: digest, beforeProof: digest, intermediateProof: digest, afterProof: digest,
  firstEffect: digest, secondEffect: digest, writeMask: 3, status: "pending", error: null, verification: null,
}
test("accepts only bounded content-free change-set manifests", () => {
  assert.deepEqual(captureGuildChangeSetReceipt(receipt), receipt)
  for (const change of [{reason: "private"}, {writeMask: 4}, {afterProof: "private"}, {status: "completed"}]) {
    assert.throws(() => captureGuildChangeSetReceipt({...receipt, ...change}))
  }
})
