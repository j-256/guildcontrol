import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { FileOperationStore } from "../src/operation-store.js"
import { captureGuildFeatureReceipt, guildFeatureTargets, type GuildFeatureOperationReceipt } from "../src/guild-feature-proof.js"

const keyed = "hmac-sha256:" + "a".repeat(64)
const pending: GuildFeatureOperationReceipt = {
  schemaVersion: 1, kind: "guild-feature-change", applicationId: "500", botId: "400", guildId: "100", resourceId: "100",
  operationKeyHash: "sha256:" + "b".repeat(64), activityId: "feature-test", requestDigest: keyed, planDigest: keyed,
  effectDigest: keyed, receiptProof: null, selectionMask: 5, timestamp: "2026-01-01T00:00:00.000Z", status: "pending", verification: null, error: null,
}

test("strict feature receipts reject unowned data, invalid stages and terminal identity changes", async () => {
  for (const delta of [{ selectionMask: 0 }, { selectionMask: 16 }, { selectionMask: 1.5 }, { extra: 2 }, { error: "raw reason" }, { status: "completed" }, { receiptProof: keyed }, { resourceId: "200" }]) {
    assert.throws(() => captureGuildFeatureReceipt({ ...pending, ...delta }))
  }
  const dir = await mkdtemp(join(tmpdir(), "guild-feature-receipt-"))
  try {
    const store = new FileOperationStore(join(dir, "operations"))
    assert.equal((await store.reserve(pending)).created, true)
    const terminal = { ...pending, status: "completed", verification: "match", receiptProof: keyed } as const
    await assert.rejects(store.finish({ ...terminal, selectionMask: 2 }))
    await assert.rejects(store.finish({ ...terminal, effectDigest: keyed.replace(/a$/u, "f") }))
    await store.finish(terminal)
    await assert.rejects(store.finish({ ...terminal, timestamp: "2026-01-02T00:00:00.000Z" }))
    assert.equal((await store.get(pending.kind, pending.operationKeyHash))?.status, "completed")
  } finally { await rm(dir, { recursive: true, force: true }) }
})
test("selection determines exact coordination collections", () => {
  assert.deepEqual(guildFeatureTargets("100", 1).map(target => target.collection), ["channels", "community", "guild-settings", "incident-actions", "invites", "onboarding", "welcome-screen"])
  assert.deepEqual(guildFeatureTargets("100", 2).map(target => target.collection), ["community", "guild-settings"])
  assert.deepEqual(guildFeatureTargets("100", 4).map(target => target.collection), ["community", "guild-settings", "incident-actions", "invites"])
  assert.deepEqual(guildFeatureTargets("100", 8).map(target => target.collection), ["community", "guild-settings", "incident-actions"])
})

test("coordination rejects arbitrary feature collection combinations before callback", async () => {
  const { FileWriteCoordinator } = await import("../src/write-coordination.js")
  const dir = await mkdtemp(join(tmpdir(), "guild-feature-targets-"))
  try {
    const coordinator = new FileWriteCoordinator(join(dir, "claims"), new FileOperationStore(join(dir, "operations")))
    const targets = guildFeatureTargets("100", 4)
    let entered = false
    for (const invalid of [targets.slice(0, 1), [...targets, targets[0]!], targets.map((target, i) => i === 1 ? { ...target, guildId: "200" } : target),
      targets.map((target, i) => i === 1 ? { ...target, collection: "welcome-screen" as const } : target)]) {
      await assert.rejects(coordinator.run({ kind: "guild-feature-change", operationKeyHash: pending.operationKeyHash, planDigest: keyed, targets: invalid }, async () => { entered = true }))
    }
    assert.equal(entered, false)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
