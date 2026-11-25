import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import type { DiscordChannel } from "../src/types.js"
import { WebhookThreadMessageChangeService } from "../src/webhook-thread-message-change-service.js"
import { fixtureIds, webhookThreadFixture } from "./webhook-thread-publication-fixture.js"
const { applicationId: app, botId: bot, ...lookup } = fixtureIds
const common = { ...lookup, operationKey: "private-change-service-key", reviewReason: "private reason", acknowledgeWebhookMessageChange: true, acknowledgeLimitedVisibleEvidence: true } as const
const edit = { ...common, action: "edit", content: "private new text", notifyUserIds: [], suppressEmbeds: true } as const
const remove = { ...common, action: "delete", acknowledgeIrreversibleDeletion: true } as const
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "webhook-thread-change-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const f = webhookThreadFixture(root)
  f.state.parent.type = 0
  f.state.permissions |= P.MANAGE_MESSAGES
  const policy = { ...f.options.policy,
    assertWebhookThreadEditAllowed() { if (!f.state.allowWrite) throw Error("denied") },
    assertWebhookThreadDeleteAllowed() { if (!f.state.allowWrite) throw Error("denied") },
    assertChannelDeletable(channel: DiscordChannel) { if (!f.state.allowWrite || channel.id !== lookup.threadId) throw Error("denied"); return lookup.guildId },
  }
  const options = { ...f.options, policy }
  return { root, state: f.state, options, service: new WebhookThreadMessageChangeService(options) }
}
test.before(() => { globalThis.fetch = () => { throw Error("Global fetch forbidden") } })
test("edit and delete verify across a new service with read-only grants, no write methods and throwing clock", async t => {
  for (const request of [edit, remove]) {
    const { service, options, state } = await fixture(t)
    const plan = await service.plan(app, bot, request)
    const result = await service.execute(app, bot, request, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(state.writes, 1)
    assert.equal((await options.writeCoordinator.list()).claims.length, 0)
    state.allowWrite = false
    Object.defineProperty(options.client, "editWebhookThreadMessage", { value: undefined })
    Object.defineProperty(options.client, "deleteWebhookThreadMessage", { value: undefined })
    const reader = new WebhookThreadMessageChangeService({ ...options, clock() { throw Error("execution clock") } })
    assert.equal((await reader.verify(app, bot, request)).status, "match")
    if (request.action === "edit") assert.equal((await reader.get(app, bot, lookup)).content, request.content)
    else {
      for (const code of [undefined, "10008", 10003]) {
        state.missing = { resource: "message", body: code === undefined ? {} : { code } }
        assert.equal((await reader.verify(app, bot, request)).status, "unproven")
      }
      state.missing = null
      assert.equal((await reader.verify(app, bot, request)).status, "drift")
    }
  }
})
test("private thread membership, selected permissions and forum deletion gates precede content", async t => {
  const { service, state } = await fixture(t)
  for (const parent of [15, 16]) {
    state.parent.type = parent
    await assert.rejects(service.plan(app, bot, remove))
  }
  state.parent.type = 0
  state.thread.type = 12
  state.memberStatus = 403
  await assert.rejects(service.get(app, bot, lookup))
  state.memberStatus = 200
  Object.assign(state.thread.thread_metadata as object, { archived: true })
  await assert.rejects(service.plan(app, bot, edit))
  Object.assign(state.thread.thread_metadata as object, { locked: true })
  await assert.rejects(service.plan(app, bot, remove))
  assert.equal(state.contentGets, 0)
  state.permissions |= P.MANAGE_THREADS
  assert.equal((await service.plan(app, bot, remove)).archived, true)
})

import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { readdir, readFile, writeFile } from "node:fs/promises"
import { FileWriteCoordinator, takeWebhookThreadReservation, type WebhookThreadReservationGate } from "../src/write-coordination.js"
import { WebhookThreadMessageChangeExecutionError } from "../src/errors.js"
import { captureWebhookThreadChangeReceipt, webhookThreadChangeTargets } from "../src/webhook-thread-message-change-proof.js"

test("simultaneous edits and completed deletions settle the authentic durable row before rejecting the duplicate", async t => {
  for (const request of [edit, remove]) {
    const { options, state } = await fixture(t)
    const coordinator = options.writeCoordinator
    let arrived = 0, release!: () => void
    const both = new Promise<void>(resolve => { release = resolve })
    const service = new WebhookThreadMessageChangeService({ ...options, writeCoordinator: { run: coordinator.run.bind(coordinator), async runWebhookThreadMessageChange(intent, callback) {
      if (++arrived === 2) release()
      await both
      return coordinator.runWebhookThreadMessageChange(intent, callback)
    } } })
    const plan = await service.plan(app, bot, request)
    const pair = await Promise.allSettled([1, 2].map(() => service.execute(app, bot, request, plan.digest)))
    assert.deepEqual(pair.map(p => p.status).sort(), ["fulfilled", "rejected"])
    assert.equal(state.writes, 1)
    assert.equal((await coordinator.list()).claims.length, 0)
    state.missing = null
    const fresh = { ...edit, operationKey: "next-private-reviewed-key", content: "next private text" }
    await service.execute(app, bot, fresh, (await service.plan(app, bot, fresh)).digest)
    assert.equal(state.writes, 2)
  }
})
test("waiting cancellation releases only a provably unused reservation", async t => {
  for (const fault of ["abort", "revoke"]) {
    const { options, state } = await fixture(t)
    const c = options.writeCoordinator, controller = new AbortController()
    let holding!: () => void, release!: () => void, waiting!: () => void
    const held = new Promise<void>(r => { holding = r }), lock = new Promise<void>(r => { release = r }), queued = new Promise<void>(r => { waiting = r })
    const service = new WebhookThreadMessageChangeService({ ...options, writeCoordinator: { run: c.run.bind(c), runWebhookThreadMessageChange(intent, fn) {
      const result = c.runWebhookThreadMessageChange(intent, fn)
      waiting()
      return result
    } } })
    const p = await service.plan(app, bot, edit)
    const active = c.run({ kind: "webhook-message-send", operationKeyHash: "sha256:" + "a".repeat(64), planDigest: p.digest, targets: [{ kind: "webhook", id: lookup.webhookId }] }, async () => { holding(); await lock })
    await held
    const result = service.execute(app, bot, edit, p.digest, { signal: controller.signal })
    await queued
    if (fault === "abort") controller.abort()
    else state.allowWrite = false
    release()
    await active
    await assert.rejects(result)
    assert.equal(state.writes, 0)
    assert.equal((await c.list()).claims.length, 0)
    assert.equal(await options.operationStore.get("webhook-thread-message-change", p.operationKeyHash), undefined)
  }
})
test("ambiguous reservations and disk substitution retain the actual coordinator claim", async t => {
  for (const fault of ["absent", "durable", "final"]) {
    const { options, state, root } = await fixture(t)
    const real = options.operationStore
    const coordinator = new FileWriteCoordinator(join(root, "final-coordination"), { reserve: real.reserve.bind(real), finish: real.finish.bind(real), async get(kind, key) {
      const value = await real.get(kind, key)
      if (fault !== "final" || value?.kind !== "webhook-thread-message-change" || value.status !== "completed") return value
      const directory = join(root, "operations")
      const file = (await readdir(directory, { recursive: true })).find(name => name.endsWith("/terminal/receipt.json"))
      assert.ok(file)
      await writeFile(join(directory, file), JSON.stringify({ ...value, receiptProof: value.requestDigest }) + "\n")
      return real.get(kind, key)
    } })
    const service = new WebhookThreadMessageChangeService({ ...options, writeCoordinator: coordinator, operationStore: { get: real.get.bind(real), finish: real.finish.bind(real), async reserve(row) {
      if (fault === "final") return real.reserve(row)
      if (fault === "durable") await real.reserve(row)
      throw Error("ambiguous")
    } } })
    const p = await service.plan(app, bot, edit)
    await assert.rejects(service.execute(app, bot, edit, p.digest))
    assert.equal(state.writes, fault === "final" ? 1 : 0)
    assert.equal((await coordinator.list()).claims.length, 1)
    assert.equal(!!await real.get("webhook-thread-message-change", p.operationKeyHash), fault !== "absent")
  }
})
test("reservation requires the active exact change gate and target set", async t => {
  const { state, options } = await fixture(t)
  const c = options.writeCoordinator
  let used: WebhookThreadReservationGate | undefined
  for (const fault of ["wrong-kind", "wrong-target", "forged", "expired"]) {
    const service = new WebhookThreadMessageChangeService({ ...options, writeCoordinator: { run: c.run.bind(c), async runWebhookThreadMessageChange(intent, callback) {
      if (fault === "forged" || fault === "expired") return callback((fault === "forged" ? {} : used) as WebhookThreadReservationGate)
      if (fault === "wrong-kind") return c.runWebhookThreadPublication(intent, callback)
      return c.runWebhookThreadMessageChange({ ...intent, targets: intent.targets.map(v => v.kind === "message" ? { ...v, id: "701" } : v) }, async gate => {
        used = gate
        assert.throws(() => takeWebhookThreadReservation(gate, intent))
        return callback(gate)
      })
    } } })
    const p = await service.plan(app, bot, edit)
    await assert.rejects(service.execute(app, bot, edit, p.digest))
    assert.equal(await options.operationStore.get("webhook-thread-message-change", p.operationKeyHash), undefined)
    assert.equal(state.writes, 0)
  }
})
test("LAST checks see limiter substitutions and private dispatch-stage failures report only proven progress", async t => {
  for (const fault of ["accessor", "reservation", "forbidden", "throttle", "timeout", "server", "timestamp", "thread", "revoked"]) {
    const { state, options } = await fixture(t)
    const real = options.operationStore
    let substitute = false, invoked = 0
    const service = new WebhookThreadMessageChangeService({ ...options, limiter: { reserve() {
      if (fault === "reservation") substitute = true
      if (fault === "accessor") Object.defineProperty(options.client, "editWebhookThreadMessage", { get() { invoked++; throw Error("private accessor") } })
    } }, operationStore: { finish: real.finish.bind(real), reserve: real.reserve.bind(real), async get(kind, hash) {
      const row = await real.get(kind, hash)
      return substitute && row?.kind === "webhook-thread-message-change" ? { ...row, timestamp: "2024-03-01T12:00:00.000Z" } : row
    } } })
    const plan = await service.plan(app, bot, edit)
    if (fault === "forbidden") state.status = 403
    if (fault === "throttle") state.status = 429
    if (fault === "timeout") state.status = 408
    if (fault === "server") state.status = 500
    if (fault === "timestamp") state.changeResponse = row => ({ ...row, edited_timestamp: "2020-03-01T12:00:00Z" })
    if (fault === "thread") state.onChange = () => { state.thread.name = "private changed thread" }
    if (fault === "revoked") state.onChange = () => { state.allowWrite = false }
    await assert.rejects(service.execute(app, bot, edit, plan.digest), e => {
      assert.ok(e instanceof WebhookThreadMessageChangeExecutionError, fault)
      assert.equal(e.result.mutationAttempted, !["accessor", "reservation"].includes(fault), fault)
      assert.equal(e.result.error === "refused", fault === "forbidden", fault)
      assert.doesNotMatch(JSON.stringify(e.result), /private|https:|webhooks\//u)
      return true
    })
    assert.equal(invoked, 0)
    assert.equal(state.writes, ["accessor", "reservation"].includes(fault) ? 0 : 1)
    assert.equal((await options.writeCoordinator.list()).claims.length, 1)
  }
})
test("read-only no-op proves visible equality without calling a writer or execution clock", async t => {
  const stableKey = new Uint8Array(32).fill(3)
  const f = await fixture(t)
  const r = { ...edit, content: String(f.state.message.content) }
  const planner = new WebhookThreadMessageChangeService({ ...f.options, planKey: stableKey })
  const plan = await planner.plan(app, bot, r)
  assert.equal(plan.noOp, true)
  f.state.allowWrite = false
  const reader = new WebhookThreadMessageChangeService({ ...f.options, planKey: stableKey, clock() { throw Error("clock") } })
  Object.defineProperty(f.options.client, "editWebhookThreadMessage", { get() { throw Error("writer") } })
  assert.equal((await reader.checkNoOp(app, bot, r, plan.digest)).status, "no-op")
  assert.equal((await f.options.activityStore.list()).entries.length, 0)
  assert.equal(await f.options.operationStore.get("webhook-thread-message-change", plan.operationKeyHash), undefined)
  assert.equal((await f.options.writeCoordinator.list()).claims.length, 0)
})
test("rich deletion authenticates visible body changes even at equal counts, with readback through ThreadB", async t => {
  const { service, state, options, root } = await fixture(t)
  state.message.embeds = [{ type: "rich", description: "private rich body" }]
  const plan = await service.plan(app, bot, remove)
  assert.equal(plan.before.embedCount, 1)
  assert.doesNotMatch(JSON.stringify(plan), /private rich body|private avatar/)
  await assert.rejects(service.plan(app, bot, edit))
  state.message.embeds = [{ type: "rich", description: "private changed body" }]
  await assert.rejects(service.execute(app, bot, remove, plan.digest))
  assert.equal(state.writes, 0)
  const p = await service.plan(app, bot, remove)
  await service.execute(app, bot, remove, p.digest)
  const docs = await readdir(root, { recursive: true })
  for (const name of docs.filter(n => /\.jsonl?$/u.test(n))) assert.doesNotMatch(await readFile(join(root, name), "utf8"), /private[ -]|webhooks\/|private identity|avatar|embeds/u)
  assert.equal(captureWebhookThreadChangeReceipt(await options.operationStore.get("webhook-thread-message-change", p.operationKeyHash)).status, "completed")
  const reads = state.threadGets
  assert.equal((await service.verify(app, bot, remove)).status, "match")
  assert.equal(state.threadGets - reads, 2)
  state.onThread = () => { if (state.threadGets === reads + 4) state.thread.parent_id = "777" }
  assert.equal((await service.verify(app, bot, remove)).status, "unproven")
})
test("restart observes exact absence with no writer and retains a dead owner's armed guard even without a receipt", async t => {
  const { root, state, options, service } = await fixture(t)
  const p = await service.plan(app, bot, remove)
  await service.execute(app, bot, remove, p.digest)
  const code = `import {webhookThreadFixture} from "./test/webhook-thread-publication-fixture.ts";
    import {WebhookThreadMessageChangeService} from "./src/webhook-thread-message-change-service.ts";
    import {DISCORD_PERMISSIONS as P} from "./src/permissions.ts";
    const [mode,root,request]=process.argv.slice(1),{state,options}=webhookThreadFixture(root);
    globalThis.fetch=()=>{throw Error("global fetch")};
    if(mode==="arm"){
      await options.writeCoordinator.runWebhookThreadMessageChange(JSON.parse(request),()=>process.exit(44));
    }else{
      state.allowWrite=false;state.parent.type=0;state.permissions|=P.MANAGE_MESSAGES;
      state.missing={resource:"message",body:{code:10008}};
      Object.defineProperty(options.client,"deleteWebhookThreadMessage",{get(){throw Error("writer")}});
      const s=new WebhookThreadMessageChangeService({...options,clock(){throw Error("clock")}});
      console.log(JSON.stringify({result:(await s.verify("500","400",JSON.parse(request))).status,writes:state.writes}));
    }`
  const run = (mode: string, argument: unknown) => promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code, mode, root, JSON.stringify(argument)])
  assert.deepEqual(JSON.parse((await run("verify", remove)).stdout), { result: "match", writes: 0 })
  const intent = { kind: "webhook-thread-message-change", planDigest: p.digest, operationKeyHash: "sha256:" + "f".repeat(64), targets: webhookThreadChangeTargets(fixtureIds) }
  await assert.rejects(run("arm", intent), { code: 44 })
  assert.equal((await options.writeCoordinator.list()).claims.length, 1)
  assert.equal(state.writes, 1)
})

test("flags, selected permissions and initial joins control every edit and removal before dispatch", async t => {
  const { state, service } = await fixture(t)
  for (const field of ["guild_id", "parent_id", "id"]) {
    const original = state.thread[field]
    state.thread[field] = "777"
    await assert.rejects(service.get(app, bot, lookup))
    state.thread[field] = original
  }
  for (const permission of [P.VIEW_CHANNEL, P.READ_MESSAGE_HISTORY, P.SEND_MESSAGES_IN_THREADS, P.MANAGE_MESSAGES]) {
    const before = state.permissions
    state.permissions &= ~permission
    const request = permission === P.MANAGE_MESSAGES ? remove : edit
    await assert.rejects(service.plan(app, bot, request))
    state.permissions = before
  }
  assert.equal(state.contentGets, 0)
  for (const flags of [0, 4, 4096, 4100]) {
    state.message.flags = flags
    assert.equal((await service.plan(app, bot, edit)).before.suppressEmbeds, (flags & 4) !== 0)
  }
  state.message.flags = 8
  await assert.rejects(service.plan(app, bot, edit))
  assert.equal((await service.plan(app, bot, remove)).action, "delete")
  state.message.flags = 4096
  state.message.pinned = true
  const plan = await service.plan(app, bot, edit)
  await service.execute(app, bot, edit, plan.digest)
  assert.equal(state.message.flags, 4100)
  assert.equal(state.message.pinned, true)
})
test("accessor/proxy options and unselected missing ports admit no caller code or content request", async t => {
  const { state, service, options } = await fixture(t)
  let calls = 0
  const trap = () => { calls++; throw Error("private option") }
  assert.throws(() => new WebhookThreadMessageChangeService(Object.defineProperty({ ...options }, "client", { get: trap })))
  assert.throws(() => new WebhookThreadMessageChangeService(new Proxy(options, { getPrototypeOf: trap })))
  for (const bad of [Object.defineProperty({}, "signal", { get: trap }), new Proxy({}, { ownKeys: trap }), { signal: new Proxy({}, { get: trap }) }]) {
    await assert.rejects(service.plan(app, bot, edit, bad as never))
  }
  Object.defineProperty(options.client, "editWebhookThreadMessage", { get: trap })
  assert.throws(() => service.assertPortsAvailable("edit"))
  assert.doesNotThrow(() => service.assertPortsAvailable("delete"))
  assert.equal(calls, 0)
  assert.equal(state.contentGets, 0)
})

test("optional embedded thread evidence must match the independent exact thread, including its protected metadata", async t => {
  const { state, service } = await fixture(t)
  Object.assign(state.thread, { flags: 0, message_count: 1, member_count: 1, total_message_sent: 1 })
  delete (state.thread.thread_metadata as Record<string, unknown>).create_timestamp
  state.message.thread = structuredClone(state.thread)
  assert.equal((await service.get(app, bot, lookup)).status, "ok")
  state.message.thread = { ...state.thread, owner_id: "888" }
  await assert.rejects(service.get(app, bot, lookup))
  await assert.rejects(service.plan(app, bot, remove))
  assert.equal(state.writes, 0)
})

test("foreign, pending and unauthenticated racing receipts quarantine each claim without another mutation", async t => {
  for (const fault of ["pending", "uncertain", "wrong-request", "wrong-action", "missing-proof"]) {
    const { service, state, options } = await fixture(t)
    const original = await service.plan(app, bot, edit)
    await service.execute(app, bot, edit, original.digest)
    const real = options.operationStore
    const completed = captureWebhookThreadChangeReceipt(await real.get("webhook-thread-message-change", original.operationKeyHash))
    let replacement: typeof completed | undefined
    const c = options.writeCoordinator
    const candidate = new WebhookThreadMessageChangeService({ ...options, operationStore: { reserve: real.reserve.bind(real), finish: real.finish.bind(real), async get(kind, hash) {
      return replacement ?? real.get(kind, hash)
    } }, writeCoordinator: { run: c.run.bind(c), runWebhookThreadMessageChange(intent, callback) {
      const selected = { ...completed, operationKeyHash: intent.operationKeyHash, planDigest: intent.planDigest }
      replacement = fault === "pending" ? { ...selected, status: "pending", receiptProof: null, effectDigest: null, verification: null }
        : fault === "uncertain" ? { ...selected, status: "uncertain", error: "mutation-unproven", receiptProof: null, effectDigest: null, verification: null }
        : fault === "wrong-action" ? { ...selected, action: "delete" } : fault === "missing-proof" ? { ...selected, receiptProof: null } : selected
      return c.runWebhookThreadMessageChange(intent, callback)
    } } })
    const request = { ...edit, operationKey: "next-private-operation", content: "private second content" }
    const p = await candidate.plan(app, bot, request)
    await assert.rejects(candidate.execute(app, bot, request, p.digest))
    assert.equal(state.writes, 1)
    assert.equal((await c.list()).claims.length, 1)
  }
})

test("recursive standard evidence is required before rich deletion review", async t => {
  const f = await fixture(t)
  for (const fields of [{ embeds: [{ type: "rich", components: [{}] }] }, { reactions: [{ count: 1 }] },
    { interaction: { id: "85", type: 2, name: "example", user: { id: "86" } } }, { resolved: { users: { bad: {} } } }]) {
    const saved = f.state.message
    f.state.message = { ...saved, ...fields }
    await assert.rejects(f.service.plan(app, bot, remove))
    f.state.message = saved
  }
  assert.equal(f.state.writes, 0)
})
