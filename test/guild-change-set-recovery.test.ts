import assert from "node:assert/strict"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { ChannelOrderingExecutionError, ChannelPermissionOverwriteExecutionError, DiscordApiError } from "../src/errors.js"
import { GuildChangeSetService } from "../src/guild-change-set-service.js"
import { guildChangeSetChildRequest, type GuildChangeSetPlan, type GuildChangeSetRequest, type GuildChangeSetStepKind } from "../src/guild-change-set-plan.js"
import { FileOperationStore, operationKeyHash, type OperationStore, type StandardOperationReceipt } from "../src/operation-store.js"
import { reviewedPlanDigest } from "../src/reviewed-plan.js"
import { FileWriteCoordinator, writeResourceTarget } from "../src/write-coordination.js"

const key = new Uint8Array(32).fill(8)
const app = "710000000000000001"
const bot = "710000000000000002"
const request: GuildChangeSetRequest = {
  guildId: "710000000000000003", channelId: "710000000000000004", anchorChannelId: "710000000000000005",
  roleId: "710000000000000006", operationKey: "checkpoint-recovery-test", auditReason: "private test reason",
  placement: "above", destinationParentId: null, state: "deny", permission: "SEND_MESSAGES",
  acknowledgePartialExecution: true, acknowledgeParentSyncChange: true,
}
type Mode = "normal" | "crash" | "ambiguous" | "pause" | "drift" | "revoke-at-finish" | "alter-terminal" | "sealed-crash" | "hierarchy-revoked" | "reject-after-reserve" | "untyped-failure" | "foreign-failure" | "refusal" | "rate-limit" | "wrong-route"
async function fixture(t: test.TestContext) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "guild-change-set-recovery-")))
  t.after(() => rm(directory, {recursive: true, force: true}))
  const writes: GuildChangeSetStepKind[] = []
  let state = 0
  let mode: Mode = "normal"
  let authorized = true
  function service() {
    const store = new FileOperationStore(join(directory, "journal"))
    const coordination = new FileWriteCoordinator(join(directory, "leases"), store)
    let interrupt = false
    const operationStore: OperationStore = {
      reserve: async row => {
        const reservation = await store.reserve(row)
        if (mode === "sealed-crash" && state === 1 && row.kind === "guild-change-set-checkpoint") throw new Error("test crash after parent seal")
        return reservation
      },
      finish: async row => {
        await store.finish(row)
        if (mode === "revoke-at-finish" && row.kind === "guild-change-set") authorized = false
      },
      get: async (kind, hash) => {
        if (interrupt) throw new Error("test crash before parent checkpoint")
        const row = await store.get(kind, hash)
        return mode === "alter-terminal" && row?.kind === "guild-change-set" && row.status === "completed"
          ? {...row, outcomeProof: reviewedPlanDigest(key, ["wrong-outcome"])} : row
      },
    }
    const snapshot = (value: number) => ({parentId: null, value})
    const effect = (kind: GuildChangeSetStepKind, from: number) => ({kind, from})
    const deps: ConstructorParameters<typeof GuildChangeSetService>[0] = {
      operationStore, coordination, proofKey: key, authorize: async () => {
        if (!authorized) throw new Error("authorization revoked")
      },
      planner: {plan: async () => {
        if (mode === "hierarchy-revoked") throw new Error("Role hierarchy unavailable")
        return ({
        applicationId: app, botId: bot, guildId: request.guildId, before: snapshot(state),
        intermediate: snapshot(Math.max(1, state)), after: snapshot(2),
        steps: [
          {kind: "access", writeRequired: state === 0, effect: effect("access", state)},
          {kind: "placement", writeRequired: state < 2, effect: effect("placement", Math.max(1, state))},
        ],
      }) as unknown as GuildChangeSetPlan}},
      prepareChild: async (_a, _b, _r, kind) => {
        if (mode === "pause" && kind === "placement") throw new Error("test clean pause")
        return {effect: effect(kind, mode === "drift" ? 9 : state), digest: reviewedPlanDigest(key, ["child", kind, state])}
      },
      dispatch: async (_a, _b, r, kind, digest, _o, check) => {
        const child = guildChangeSetChildRequest(r, kind, key)
        const row: StandardOperationReceipt = {
          schemaVersion: 1, kind: kind === "access" ? "channel-permission-overwrite" : "channel-ordering",
          guildId: r.guildId, operationKeyHash: operationKeyHash(child.operationKey), activityId: "test-" + kind,
          planDigest: digest, status: "pending", timestamp: new Date().toISOString(), resourceId: null, error: null, verification: null,
        }
        assert.equal((await store.reserve(row)).created, true)
        const failure = (cause: unknown, error: string, activityId = row.activityId) => {
          const ErrorClass = kind === "placement" ? ChannelOrderingExecutionError : ChannelPermissionOverwriteExecutionError
          return new ErrorClass("child failed", {status: "failed", operationRecordError: null, activityRecordError: null,
            activityId, guildId: r.guildId, channelId: r.channelId, anchorChannelId: r.anchorChannelId,
            targetType: "role", targetId: r.roleId, planDigest: digest, operationKeyHash: row.operationKeyHash, error}, {cause})
        }
        if (mode === "reject-after-reserve" && kind === "placement") {
          state++
          try { await check() } catch (error) {
            state--
            await store.finish({...row, status: "failed", error: "guard-rejected"})
            throw failure(error, "guard-rejected")
          }
          assert.fail("changed frontier passed the final guard")
        }
        await check()
        writes.push(kind)
        if (["untyped-failure", "foreign-failure", "refusal", "rate-limit", "wrong-route"].includes(mode)) {
          await store.finish({...row, status: "failed", error: "discord-error"})
          const status = mode === "rate-limit" ? 429 : 403
          const route = mode === "wrong-route" ? "/wrong" : `/channels/${r.channelId}/permissions/${r.roleId}`
          const cause = new DiscordApiError({status, method: "PUT", route, message: "mock refusal"})
          if (mode === "untyped-failure") throw new Error("runtime exception")
          throw failure(cause, "discord-error", mode === "foreign-failure" ? "unrelated-activity" : row.activityId)
        }
        state++
        if (mode === "ambiguous") throw new Error("test ambiguous dispatch")
        await store.finish({...row, status: "completed", verification: "match", resourceId: kind === "access" ? r.roleId : r.channelId})
        if (mode === "crash") interrupt = true
        return {activityId: row.activityId, status: "completed", guildId: r.guildId, channelId: r.channelId,
          operationKeyHash: row.operationKeyHash, planDigest: digest, targetId: r.roleId, targetType: "role",
          targetMatched: true, overwriteSetMatched: true, anchorChannelId: r.anchorChannelId, verification: "match", layoutMatched: true}
      },
    }
    return {svc: new GuildChangeSetService(deps), coordination}
  }
  return {directory, service, writes, mode: (m: Mode) => {mode = m}, drift: () => {state = 99}}
}
async function approve(svc: GuildChangeSetService) {
  const review = await svc.plan(app, bot, request)
  assert.ok(review.digest)
  return review.digest
}

test("dead pending claim requires resolution before executing the suffix of an authenticated prefix", async t => {
  const f = await fixture(t)
  f.mode("sealed-crash")
  const first = f.service()
  const approval = await approve(first.svc)
  await assert.rejects(first.svc.execute(app, bot, request, approval), /quarantined/)
  assert.deepEqual(f.writes, ["access"])
  f.mode("normal")
  const restarted = f.service()
  const fresh = await approve(restarted.svc)
  await assert.rejects(restarted.svc.execute(app, bot, request, fresh), /quarantined/)
  const claim = (await restarted.coordination.list()).claims[0]!
  assert.equal(claim.ownerState, "dead")
  await restarted.coordination.resolve(claim.claimId, claim.claimId)
  const result = await restarted.svc.execute(app, bot, request, fresh)
  assert.equal(result.status, "completed")
  assert.deepEqual(result.progress.map(s => s.status), ["verified", "verified"])
  assert.deepEqual(f.writes, ["access", "placement"])
  const settled = await f.service().svc.plan(app, bot, request)
  assert.equal(settled.status, "completed")
  assert.equal(settled.digest, null)
})

test("a desired state observed after ambiguous dispatch cannot release its suffix", async t => {
  const f = await fixture(t)
  f.mode("ambiguous")
  const first = f.service()
  const result = await first.svc.execute(app, bot, request, await approve(first.svc))
  assert.equal(result.status, "uncertain")
  assert.deepEqual(result.progress.map(s => s.status), ["uncertain", "untouched"])
  const resumed = f.service()
  const claim = (await resumed.coordination.list()).claims[0]!
  await resumed.coordination.resolve(claim.claimId, claim.claimId)
  const review = await resumed.svc.plan(app, bot, request)
  assert.equal(review.digest, null)
  assert.deepEqual(f.writes, ["access"])
})

test("clean prefix pause requires new approval; changed source or request blocks continuation", async t => {
  const f = await fixture(t)
  f.mode("pause")
  const first = f.service()
  const old = await approve(first.svc)
  const result = await first.svc.execute(app, bot, request, old)
  assert.equal(result.status, "paused")
  assert.deepEqual(result.progress.map(s => s.status), ["verified", "untouched"])
  await assert.rejects(first.svc.execute(app, bot, request, old))
  const restarted = f.service()
  const fresh = await approve(restarted.svc)
  const renewed = await restarted.svc.execute(app, bot, request, fresh)
  assert.equal(renewed.status, "paused")
  await assert.rejects(restarted.svc.execute(app, bot, request, fresh))
  assert.equal((await restarted.svc.plan(app, bot, {...request, auditReason: "another"})).digest, null)
  f.drift()
  assert.equal((await restarted.svc.plan(app, bot, request)).digest, null)
  assert.deepEqual(f.writes, ["access"])
})

test("a fresh child digest with an unsigned effect cannot dispatch", async t => {
  const f = await fixture(t)
  f.mode("drift")
  const first = f.service()
  const result = await first.svc.execute(app, bot, request, await approve(first.svc))
  assert.equal(result.status, "paused")
  assert.deepEqual(f.writes, [])
})

test("revocation after the durable finish withholds the public result", async t => {
  const f = await fixture(t)
  const first = f.service()
  const approval = await approve(first.svc)
  f.mode("revoke-at-finish")
  await assert.rejects(first.svc.execute(app, bot, request, approval), /authorization revoked/)
  assert.deepEqual(f.writes, ["access", "placement"])
  await assert.rejects(first.svc.plan(app, bot, request), /authorization revoked/)
})

test("an altered terminal proof cannot present progress or become runnable", async t => {
  const f = await fixture(t)
  const first = f.service()
  await first.svc.execute(app, bot, request, await approve(first.svc))
  f.mode("alter-terminal")
  const review = await f.service().svc.plan(app, bot, request)
  assert.equal(review.digest, null)
  assert.deepEqual(review.progress, [])
})

test("overlapping approvals reserve one verified child per effective step", async t => {
  const f = await fixture(t)
  const first = f.service()
  const digest = await approve(first.svc)
  const attempts = await Promise.allSettled([
    first.svc.execute(app, bot, request, digest),
    first.svc.execute(app, bot, request, digest),
  ])
  assert.deepEqual(attempts.map(x => x.status).sort(), ["fulfilled", "rejected"])
  assert.deepEqual(f.writes, ["access", "placement"])
  assert.deepEqual((await first.coordination.list()).claims, [])
})

test("a matching generic child receipt without the parent readback seal cannot resume", async t => {
  const f = await fixture(t)
  f.mode("crash")
  const first = f.service()
  await assert.rejects(first.svc.execute(app, bot, request, await approve(first.svc)), /quarantined/)
  const next = f.service()
  const claim = (await next.coordination.list()).claims[0]!
  await next.coordination.resolve(claim.claimId, claim.claimId)
  const review = await next.svc.plan(app, bot, request)
  assert.equal(review.blocker, "historical-readback-unproven")
  assert.equal(review.digest, null)
  assert.deepEqual(review.progress.map(step => step.status), ["uncertain", "untouched"])
  assert.deepEqual(f.writes, ["access"])
})

test("loss of live hierarchy proof withholds the history of a sealed prefix", async t => {
  const f = await fixture(t)
  f.mode("pause")
  const first = f.service()
  const result = await first.svc.execute(app, bot, request, await approve(first.svc))
  assert.equal(result.progress[0]?.status, "verified")
  f.mode("hierarchy-revoked")
  const review = await first.svc.plan(app, bot, request)
  assert.equal(review.digest, null)
  assert.deepEqual(review.progress, [])
})

test("overlapping standalone writers cannot reclaim a dead change-set claim from missing or different parent evidence", async t => {
  const f = await fixture(t)
  const first = f.service()
  f.mode("crash")
  await assert.rejects(first.svc.execute(app, bot, request, await approve(first.svc)), /quarantined/)
  const file = new FileOperationStore(join(f.directory, "journal"))
  for (const evidence of ["missing", "different-plan", "completed"] as const) {
    const observed: OperationStore = {
      reserve: r => file.reserve(r), finish: r => file.finish(r),
      get: async (kind, hash) => {
        const row = await file.get(kind, hash)
        if (row?.kind !== "guild-change-set") return row
        if (evidence === "missing") return undefined
        return evidence === "completed" ? {...row, status: "completed", verification: "match"} : {...row, planDigest: reviewedPlanDigest(key, "different")}
      },
    }
    const outsider = new FileWriteCoordinator(join(f.directory, "leases"), observed)
    const status = (await outsider.list()).claims[0]!
    assert.equal(status.receiptState, evidence)
    assert.equal(status.state, "review-required")
    let called = false
    await assert.rejects(outsider.run({
      kind: "channel-ordering", operationKeyHash: operationKeyHash("independent-ordering-operation"),
      planDigest: reviewedPlanDigest(key, "unrelated"), targets: [writeResourceTarget("channel", request.channelId)],
    }, async () => { called = true }), /quarantined/)
    assert.equal(called, false)
  }
})

test("a rejected pre-dispatch guard identifies the spent child without claiming its mutation", async t => {
  const f = await fixture(t)
  f.mode("reject-after-reserve")
  const first = f.service()
  const result = await first.svc.execute(app, bot, request, await approve(first.svc))
  assert.equal(result.blocker, "reserved-child-blocked-before-dispatch")
  assert.equal(result.status, "failed")
  assert.deepEqual(f.writes, ["access"])
  assert.deepEqual(result.progress.map(step => step.status), ["verified", "failed"])
  assert.equal((await f.service().svc.plan(app, bot, request)).digest, null)
})

for (const mode of ["untyped-failure", "foreign-failure", "rate-limit", "wrong-route", "refusal"] as const) {
  test(`a failed row with ${mode} requires a matching definitive local refusal to release its claim`, async t => {
    const f = await fixture(t)
    f.mode(mode)
    const first = f.service()
    const result = await first.svc.execute(app, bot, request, await approve(first.svc))
    const expected = mode === "refusal" ? "failed" : "uncertain"
    assert.equal(result.status, expected)
    assert.deepEqual(result.progress.map(step => step.status), [expected, "untouched"])
    assert.equal((await first.coordination.list()).claims.length, mode === "refusal" ? 0 : 1)
    assert.deepEqual(f.writes, ["access"])
  })
}
