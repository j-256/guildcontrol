import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import { WebhookThreadPublicationExecutionError } from "../src/errors.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { webhookThreadTargets } from "../src/webhook-thread-publication-proof.js"
import { WebhookThreadPublicationService } from "../src/webhook-thread-publication-service.js"
import { existingPublication, fixtureIds, fixturePublication, fixtureWebhookUser, webhookThreadFixture } from "./webhook-thread-publication-fixture.js"

const { applicationId: app, botId: bot } = fixtureIds
async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const dir = await mkdtemp(join(tmpdir(), "webhook-thread-publication-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { ...webhookThreadFixture(dir), dir }
}
const fetchGuard = () => { throw new Error("Global fetch forbidden") }
test.before(() => { globalThis.fetch = fetchGuard })

test("one native creation checkpoints independent IDs, verifies after restart without write access or a clock, and stores content-free records", async t => {
  const { service, options, state, dir } = await fixture(t)
  state.allowExactThread = false
  const plan = await service.plan(app, bot, fixturePublication)
  const result = await service.execute(app, bot, fixturePublication, plan.digest)
  assert.deepEqual([result.threadId, result.messageId], [fixtureIds.threadId, fixtureIds.messageId])
  assert.deepEqual([state.writes, state.contentGets, state.threadGets], [1, 1, 2])
  const saved = await options.operationStore.get("webhook-thread-publication", plan.operationKeyHash)
  assert.ok(saved?.kind === "webhook-thread-publication" && saved.receiptProof && saved.checkpointProof)
  assert.deepEqual((await options.activityStore.list()).entries.map(row => row.status).sort(), ["completed", "pending"])
  const known = await readdir(join(dir, "operations"), { recursive: true })
  for (const name of [join(dir, "activity.jsonl"), ...known.filter(f => f.endsWith(".json")).map(f => join(dir, "operations", f))]) {
    const body = await readFile(name, "utf8")
    assert.doesNotMatch(body, /private |fixture-token|private-bot-fixture|private-webhook-fixture|\/webhooks\//u)
  }
  const code = `import {webhookThreadFixture,fixtureIds,fixturePublication,fixtureTimestamp} from "./test/webhook-thread-publication-fixture.ts";
    import {WebhookThreadPublicationService} from "./src/webhook-thread-publication-service.ts";
    globalThis.fetch=()=>{throw Error("forbidden")};
    const {options,state}=webhookThreadFixture(process.argv[1]);
    state.allowWrite=false;state.allowExactThread=false;state.thread.thread_metadata.archive_timestamp=fixtureTimestamp;
    const service=new WebhookThreadPublicationService({...options,clock(){throw Error("clock")}});
    const result=await service.verify(fixtureIds.applicationId,fixtureIds.botId,fixturePublication);
    console.log(JSON.stringify({result,writes:state.writes}));`
  const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code, dir])
  assert.deepEqual(JSON.parse(stdout), { result: { schemaVersion: 1, applicationId: app, botId: bot, guildId: fixtureIds.guildId,
    parentChannelId: fixtureIds.parentChannelId, webhookId: fixtureIds.webhookId, status: "match" }, writes: 0 })
  state.message.edited_timestamp = "2025-02-18T10:30:21Z"
  assert.equal((await service.verify(app, bot, fixturePublication)).status, "drift")
  state.message.edited_timestamp = null
  state.thread.parent_id = "123"
  const count = state.contentGets
  assert.equal((await service.verify(app, bot, fixturePublication)).status, "drift")
  assert.equal(state.contentGets, count)
})
test("read authority joins thread before accessing message content and denies unavailable private membership", async t => {
  const { service, state } = await fixture(t)
  const { guildId, parentChannelId, webhookId, threadId, messageId } = fixtureIds
  const lookup = { guildId, parentChannelId, webhookId, threadId, messageId }
  assert.equal((await service.get(app, bot, lookup)).content, fixturePublication.content)
  state.parent.type = 0
  state.thread.type = 12
  Object.assign(state.thread.thread_metadata as object, { invitable: true })
  state.memberStatus = 404
  await assert.rejects(service.get(app, bot, lookup))
  assert.equal(state.contentGets, 1)
  state.memberStatus = 200
  state.thread.parent_id = "333"
  await assert.rejects(service.get(app, bot, lookup))
  assert.equal(state.contentGets, 1)
})
test("permission and membership evidence covers active, private, archived, locked, moderated and required tag variants", async t => {
  const { service, state } = await fixture(t)
  const metadata = state.thread.thread_metadata as Record<string, unknown>
  const tags = state.parent.available_tags as Array<{ moderated: boolean }>
  tags[0]!.moderated = true
  state.memberStatus = 404
  await service.plan(app, bot, existingPublication)
  assert.equal(state.membershipGets, 0)
  await assert.rejects(service.plan(app, bot, fixturePublication))
  state.permissions |= P.MANAGE_THREADS
  await service.plan(app, bot, fixturePublication)
  state.permissions &= ~P.MANAGE_THREADS
  metadata.locked = true
  await assert.rejects(service.plan(app, bot, existingPublication))
  metadata.locked = false
  metadata.archived = true
  await assert.rejects(service.plan(app, bot, existingPublication))
  state.memberStatus = 200
  await service.plan(app, bot, existingPublication)
  await assert.rejects(service.plan(app, bot, { ...existingPublication, target: { kind: "existing-thread", threadId: fixtureIds.threadId, acknowledgeThreadReopening: false } }))
  state.permissions &= ~P.READ_MESSAGE_HISTORY
  await assert.rejects(service.plan(app, bot, existingPublication))
})
test("reserved response, readback and parent contradictions quarantine without disclosing identifiers or content", async t => {
  for (const variant of ["bad-parent", "missing-components", "embedded-thread", "readback", "no-content-read", "refused", "204", "parent-policy", "revoked", "refreshed-thread", "rate-limit", "server-failure", "timeout"]) {
    const { state, service } = await fixture(t)
    const plan = await service.plan(app, bot, fixturePublication)
    if (variant === "bad-parent") state.onPost = () => { state.thread.parent_id = "123" }
    if (variant === "missing-components") state.postResponse = row => { delete row.components; return row }
    if (variant === "embedded-thread") state.postResponse = row => ({ ...row, thread: { ...state.thread, name: "other" } })
    if (variant === "readback") state.onGet = () => { state.message.content = "other" }
    if (variant === "no-content-read") state.postResponse = row => ({ ...row, guild_id: "999" })
    if (variant === "refused") state.status = 403
    if (variant === "rate-limit") state.status = 429
    if (variant === "server-failure") state.status = 500
    if (variant === "timeout") state.status = 408
    if (variant === "204") state.status = 204
    if (variant === "parent-policy") state.onGet = () => { state.parent.flags = 0 }
    if (variant === "revoked") state.onPost = () => { state.allowWrite = false }
    if (variant === "refreshed-thread") state.onGet = () => { (state.thread.thread_metadata as Record<string, unknown>).archive_timestamp = null }
    await assert.rejects(service.execute(app, bot, fixturePublication, plan.digest), error => {
      assert.ok(error instanceof WebhookThreadPublicationExecutionError, variant)
      assert.equal(error.result.mutationAttempted, true, variant)
      assert.equal(error.result.error, variant === "refused" ? "refused" : "mutation-unproven", variant)
      if (variant === "embedded-thread") assert.equal(error.result.responseMatched, false)
      assert.ok(!("threadId" in error.result))
      return true
    })
    assert.equal(state.writes, 1)
    if (["bad-parent", "missing-components", "no-content-read", "revoked", "refused", "204"].includes(variant)) assert.equal(state.contentGets, 0, variant)
    const verified = await service.verify(app, bot, fixturePublication)
    assert.equal(verified.status, "unproven")
  }
})

test("a racing duplicate authenticates an already reopened thread before old-plan comparison, settles its guard and permits a fresh operation", async t => {
  const { options, state } = await fixture(t)
  const metadata = state.thread.thread_metadata as Record<string, unknown>
  metadata.archived = true
  let release!: () => void
  const both = new Promise<void>(resolve => { release = resolve })
  let waiting = 0
  const service = new WebhookThreadPublicationService({ ...options, writeCoordinator: { run: options.writeCoordinator.run.bind(options.writeCoordinator), async runWebhookThreadPublication(intent, callback) {
    waiting++
    if (waiting === 2) release()
    await both
    return options.writeCoordinator.runWebhookThreadPublication(intent, callback)
  } } })
  const plan = await service.plan(app, bot, existingPublication)
  const outcomes = await Promise.allSettled([1, 2].map(() => service.execute(app, bot, existingPublication, plan.digest)))
  assert.deepEqual(outcomes.map(o => o.status).sort(), ["fulfilled", "rejected"])
  assert.equal(state.writes, 1)
  assert.equal(metadata.archived, false)
  assert.equal((await options.writeCoordinator.list()).claims.length, 0)
  const next = { ...existingPublication, operationKey: "another-publication-key" }
  const reviewed = await service.plan(app, bot, next)
  assert.equal(reviewed.archived, false)
  assert.equal((await service.execute(app, bot, next, reviewed.digest)).status, "completed")
  assert.equal(state.writes, 2)
})

test("checkpoint and audit failures retain the exact guard and report observed stage without replay", async t => {
  for (const fault of ["pending-audit", "uncertain-checkpoint", "terminal-audit", "terminal-receipt", "ownership", "revoked-before", "revoked-after"]) {
    const { options, state } = await fixture(t)
    const real = options.operationStore
    let foreign = false
    const store = { get: async (...args: Parameters<typeof real.get>) => {
      const value = await real.get(...args)
      return foreign && value ? { ...value, activityId: "foreign" } : value
    }, reserve: real.reserve.bind(real), finish: async (row: Parameters<typeof real.finish>[0]) => {
      if (fault === "terminal-receipt") throw Error("fixture failure")
      await real.finish(row)
    }, checkpointWebhookThreadPublication: async (...args: Parameters<typeof real.checkpointWebhookThreadPublication>) => {
      await real.checkpointWebhookThreadPublication(...args)
      if (fault === "uncertain-checkpoint") throw Error("fixture failure")
    } }
    const service = new WebhookThreadPublicationService({ ...options, operationStore: store, activityStore: { ...options.activityStore,
      list: options.activityStore.list.bind(options.activityStore), append: async row => {
        if (fault === "pending-audit" && row.status === "pending" || fault === "terminal-audit" && row.status === "completed") throw Error("fixture failure")
        await options.activityStore.append(row)
        if (row.status === "pending" && fault === "ownership") foreign = true
        if (row.status === "pending" && fault === "revoked-before") state.allowWrite = false
      } } })
    const plan = await service.plan(app, bot, fixturePublication)
    if (fault === "revoked-after") state.onPost = () => { state.permissions &= ~P.READ_MESSAGE_HISTORY }
    await assert.rejects(service.execute(app, bot, fixturePublication, plan.digest), err => {
      assert.ok(err instanceof WebhookThreadPublicationExecutionError, fault)
      assert.equal(err.result.mutationAttempted, !["pending-audit", "ownership", "revoked-before"].includes(fault), fault)
      if (fault === "uncertain-checkpoint") assert.deepEqual([err.result.status, err.result.responseMatched, err.result.responseCheckpointed], ["record-failed", true, false])
      if (fault.startsWith("terminal-")) assert.deepEqual([err.result.readbackMatched, err.result.terminalRecorded], [true, false])
      return true
    })
    if (fault === "revoked-after") assert.equal(state.contentGets, 0)
    assert.equal((await options.writeCoordinator.list()).claims.length, 1, fault)
    assert.equal((await service.verify(app, bot, fixturePublication)).status, "unproven")
  }
})

test("only complete callback-to-disk equality can clear the final coordinator guard", async t => {
  const { dir, options, state } = await fixture(t)
  const real = options.operationStore
  let substitutions = 0
  const coordinator = new FileWriteCoordinator(join(dir, "final-coordination"), {
    reserve: real.reserve.bind(real), finish: real.finish.bind(real), async get(kind, hash) {
      const row = await real.get(kind, hash)
      if (row?.kind === "webhook-thread-publication" && row.status === "completed") {
        substitutions++
        return { ...row, responseDigest: row.planDigest }
      }
      return row
    },
  })
  const service = new WebhookThreadPublicationService({ ...options, writeCoordinator: coordinator })
  const plan = await service.plan(app, bot, fixturePublication)
  await assert.rejects(service.execute(app, bot, fixturePublication, plan.digest))
  assert.equal(substitutions, 1)
  assert.equal(state.writes, 1)
  assert.equal((await coordinator.list()).claims.length, 1)
})
test("concurrent foreign, pending, uncertain and unauthenticated completed owners retain the guard without sending", async t => {
  const seed = await fixture(t)
  const initial = await seed.service.plan(app, bot, fixturePublication)
  await seed.service.execute(app, bot, fixturePublication, initial.digest)
  const row = await seed.options.operationStore.get("webhook-thread-publication", initial.operationKeyHash)
  assert.ok(row?.kind === "webhook-thread-publication")
  for (const variant of ["pending", "uncertain", "foreign", "tampered"]) {
    const { options, state } = await fixture(t)
    const real = options.operationStore
    let override: typeof row | undefined
    const candidate = new WebhookThreadPublicationService({ ...options, operationStore: {
      reserve: real.reserve.bind(real), finish: real.finish.bind(real), checkpointWebhookThreadPublication: real.checkpointWebhookThreadPublication.bind(real),
      get: async (kind, hash) => override ?? real.get(kind, hash),
    }, writeCoordinator: { run: options.writeCoordinator.run.bind(options.writeCoordinator), runWebhookThreadPublication(intent, callback) {
      const selected = { ...row, planDigest: intent.planDigest }
      override = variant === "pending" ? { ...selected, status: "pending", verification: null, error: null, effectDigest: null, receiptProof: null }
        : variant === "uncertain" ? { ...selected, status: "uncertain", verification: null, error: "mutation-unproven", effectDigest: null, receiptProof: null }
        : variant === "foreign" ? { ...selected, guildId: "999" } : { ...selected, checkpointProof: selected.planDigest }
      return options.writeCoordinator.runWebhookThreadPublication(intent, callback)
    } } })
    const plan = await candidate.plan(app, bot, fixturePublication)
    await assert.rejects(candidate.execute(app, bot, fixturePublication, plan.digest))
    assert.equal(state.writes, 0)
    assert.equal(state.contentGets, 0)
    assert.equal((await options.writeCoordinator.list()).claims.length, 1)
  }
})

test("unsupported targets, tag inventory, incomplete authority and changed reviewed before-state prevent dispatch", async t => {
  for (const variant of ["unknown-tag", "required-tag", "missing-tags", "missing-flags", "unknown-role", "wrong-parent", "missing-permission", "no-reopening", "stale"]) {
    const { service, state, options } = await fixture(t)
    const metadata = state.thread.thread_metadata as Record<string, unknown>
    const client = options.client
    const request = variant === "wrong-parent" || variant === "missing-permission" || variant === "no-reopening" || variant === "stale" ? existingPublication : fixturePublication
    const plan = await service.plan(app, bot, request)
    if (variant === "unknown-tag") state.parent.available_tags = []
    if (variant === "required-tag") {
      await assert.rejects(service.plan(app, bot, { ...fixturePublication, target: { kind: "new-post", name: "name", appliedTagIds: [], acknowledgePostCreation: true } }))
      continue
    }
    if (variant === "missing-tags") delete state.parent.available_tags
    if (variant === "missing-flags") delete state.parent.flags
    if (variant === "unknown-role") state.parent.permission_overwrites = [{ type: 0, id: "12345", deny: "0", allow: "0" }]
    if (variant === "wrong-parent") state.thread.type = 10
    if (variant === "missing-permission") state.permissions &= ~P.SEND_MESSAGES_IN_THREADS
    if (variant === "no-reopening") {
      metadata.archived = true
      await assert.rejects(service.plan(app, bot, { ...existingPublication, target: { kind: "existing-thread", threadId: fixtureIds.threadId, acknowledgeThreadReopening: false } }))
      continue
    }
    if (variant === "stale") metadata.archived = true
    await assert.rejects(service.execute(app, bot, request, plan.digest))
    assert.equal(state.writes, 0)
    assert.equal((await options.writeCoordinator.list()).claims.length, 0)
    if (variant === "unknown-role") {
      const noWrite = new WebhookThreadPublicationService({ ...options, client: { ...client, getGuild: client.getGuild.bind(client), getGuildRoles: client.getGuildRoles.bind(client),
        getChannel: client.getChannel.bind(client), getThreadMember: client.getThreadMember.bind(client), getGuildMember: client.getGuildMember.bind(client),
        getWebhookWithToken: client.getWebhookWithToken.bind(client) } })
      await assert.rejects(noWrite.execute(app, bot, request, plan.digest))
    }
  }
})
test("new posts must honor explicit defaults and both observations while prior active thread metadata is preserved exactly", async t => {
  for (const variant of ["new-duration", "new-slowmode-unknown", "existing-creation", "existing-absent-zero", "existing-owner", "reopening-timestamp"]) {
    const { service, state } = await fixture(t)
    const request = variant.startsWith("new-") ? fixturePublication : existingPublication
    const metadata = state.thread.thread_metadata as Record<string, unknown>
    if (variant === "new-duration") state.parent.default_auto_archive_duration = 60
    if (variant === "new-slowmode-unknown") state.parent.default_thread_rate_limit_per_user = 0
    if (variant === "reopening-timestamp") metadata.archived = true
    const plan = await service.plan(app, bot, request)
    if (variant === "existing-creation") state.onPost = () => { metadata.create_timestamp = "2025-01-01T00:00:00Z" }
    if (variant === "existing-absent-zero") state.onPost = () => { state.thread.rate_limit_per_user = 0 }
    if (variant === "existing-owner") state.onPost = () => { state.thread.owner_id = "987" }
    if (variant === "reopening-timestamp") assert.equal((await service.execute(app, bot, request, plan.digest)).status, "completed")
    else await assert.rejects(service.execute(app, bot, request, plan.digest), error => {
      assert.ok(error instanceof WebhookThreadPublicationExecutionError)
      assert.equal(error.result.error, "mutation-unproven")
      return true
    })
  }
})

test("typed failures from pre-dispatch store access cannot claim a mutation", async t => {
  const { service, state, options } = await fixture(t)
  const plan = await service.plan(app, bot, fixturePublication)
  const forged = new WebhookThreadPublicationExecutionError({ schemaVersion: 1, applicationId: app, botId: bot, guildId: fixtureIds.guildId,
    webhookId: fixtureIds.webhookId, parentChannelId: fixtureIds.parentChannelId, operationKeyHash: plan.operationKeyHash, planDigest: plan.digest, activityId: "forged",
    error: "mutation-unproven", status: "uncertain", mutationAttempted: true, responseMatched: true, responseCheckpointed: true, readbackMatched: false, terminalRecorded: false, auditRecorded: false })
  const candidate = new WebhookThreadPublicationService({ ...options, operationStore: { async get() { throw forged },
    finish: options.operationStore.finish.bind(options.operationStore), reserve: options.operationStore.reserve.bind(options.operationStore),
    checkpointWebhookThreadPublication: options.operationStore.checkpointWebhookThreadPublication.bind(options.operationStore) } })
  await assert.rejects(candidate.execute(app, bot, fixturePublication, plan.digest), error => !(error instanceof WebhookThreadPublicationExecutionError))
  assert.equal(state.writes, 0)
})

test("pre-reservation revocation or abort after waiting on an intersecting claim leaves no operation or guard", async t => {
  for (const cancel of ["revoke", "abort"]) {
    const { options, state } = await fixture(t)
    const abort = new AbortController()
    let release!: () => void
    let active!: () => void
    let waiting!: () => void
    let entered = false
    const blocked = new Promise<void>(resolve => { release = resolve })
    const held = new Promise<void>(resolve => { active = resolve })
    const queued = new Promise<void>(resolve => { waiting = resolve })
    const service = new WebhookThreadPublicationService({ ...options, writeCoordinator: { run: options.writeCoordinator.run.bind(options.writeCoordinator), runWebhookThreadPublication(intent, operation) {
      const job = options.writeCoordinator.runWebhookThreadPublication(intent, (...args) => { entered = true; return operation(...args) })
      waiting()
      return job
    } } })
    const plan = await service.plan(app, bot, fixturePublication)
    const blocker = options.writeCoordinator.run({ kind: "webhook-message-send", planDigest: plan.digest,
      operationKeyHash: "sha256:" + "a".repeat(64), targets: [{ kind: "webhook", id: fixtureIds.webhookId }] }, async () => { active(); await blocked })
    await held
    const job = service.execute(app, bot, fixturePublication, plan.digest, { signal: abort.signal })
    await queued
    assert.equal(entered, false)
    if (cancel === "revoke") state.allowWrite = false
    else abort.abort()
    release()
    await blocker
    await assert.rejects(job)
    assert.equal(entered, true)
    assert.equal(state.writes, 0)
    assert.equal(await options.operationStore.get("webhook-thread-publication", plan.operationKeyHash), undefined)
    assert.equal((await options.writeCoordinator.list()).claims.length, 0)
  }
})

test("an accessor substituted at dispatch cannot execute or report an attempted native mutation", async t => {
  const { options, state } = await fixture(t)
  let accessorCalls = 0
  const service = new WebhookThreadPublicationService({ ...options, limiter: { reserve() {
    Object.defineProperty(options.client, "executeWebhookThreadPublication", { get() { accessorCalls++; throw Error("private accessor") } })
  } } })
  const plan = await service.plan(app, bot, fixturePublication)
  await assert.rejects(service.execute(app, bot, fixturePublication, plan.digest), error => {
    assert.ok(error instanceof WebhookThreadPublicationExecutionError)
    assert.equal(error.result.mutationAttempted, false)
    return true
  })
  assert.equal(accessorCalls, 0)
  assert.equal(state.writes, 0)
  assert.equal((await options.writeCoordinator.list()).claims.length, 1)
})

test("only the selected resource's numeric unknown-resource code makes a 404 evidence of drift", async t => {
  const { service, state } = await fixture(t)
  const plan = await service.plan(app, bot, fixturePublication)
  await service.execute(app, bot, fixturePublication, plan.digest)
  for (const [resource, matching] of [["webhook", 10015], ["parent", 10003], ["thread", 10003], ["message", 10008]] as const) {
    for (const code of [undefined, 10011, String(matching), matching]) {
      state.missing = { resource, body: code === undefined ? {} : { code } }
      const before = state.contentGets
      assert.equal((await service.verify(app, bot, fixturePublication)).status, code === matching ? "drift" : "unproven", resource)
      assert.equal(state.contentGets, before)
    }
  }
})

test("null parent defaults deny planning and null slowmode denies independent and embedded post evidence", async t => {
  for (const field of ["default_auto_archive_duration", "default_thread_rate_limit_per_user", "thread", "embedded"]) {
    const { service, state } = await fixture(t)
    if (field.startsWith("default")) {
      state.parent[field] = null
      await assert.rejects(service.plan(app, bot, fixturePublication))
      assert.equal(state.writes, 0)
      continue
    }
    const plan = await service.plan(app, bot, fixturePublication)
    if (field === "embedded") state.postResponse = row => ({ ...row, thread: { ...state.thread, rate_limit_per_user: null } })
    else state.onThread = () => { state.thread.rate_limit_per_user = null }
    await assert.rejects(service.execute(app, bot, fixturePublication, plan.digest))
    assert.equal(state.contentGets, 0)
    assert.equal((await service.verify(app, bot, fixturePublication)).status, "unproven")
  }
})

test("ambiguous reservation, with or without a visible row, cannot discharge its outcome guard", async t => {
  for (const durable of [false, true]) {
    const { options, state } = await fixture(t)
    const store = options.operationStore
    const service = new WebhookThreadPublicationService({ ...options, operationStore: { get: store.get.bind(store), finish: store.finish.bind(store),
      checkpointWebhookThreadPublication: store.checkpointWebhookThreadPublication.bind(store),
      async reserve(row) { if (durable) await store.reserve(row); throw Error("ambiguous reservation") } } })
    const plan = await service.plan(app, bot, fixturePublication)
    await assert.rejects(service.execute(app, bot, fixturePublication, plan.digest), error => {
      assert.ok(error instanceof WebhookThreadPublicationExecutionError)
      assert.equal(error.result.mutationAttempted, false)
      return true
    })
    assert.equal((await store.get("webhook-thread-publication", plan.operationKeyHash)) !== undefined, durable)
    assert.equal(state.writes, 0)
    assert.equal((await options.writeCoordinator.list()).claims.length, 1)
  }
})
test("a structural coordinator cannot substitute an unissued or already spent reservation gate", async t => {
  const { options, state } = await fixture(t)
  const coordinator = options.writeCoordinator
  let saved: unknown
  const service = new WebhookThreadPublicationService({ ...options, writeCoordinator: {
    run: coordinator.run.bind(coordinator),
    runWebhookThreadPublication: (intent, operation) => coordinator.runWebhookThreadPublication(intent, async gate => {
      saved = gate
      return operation(gate)
    }),
  } })
  const first = await service.plan(app, bot, fixturePublication)
  await service.execute(app, bot, fixturePublication, first.digest)
  for (const gate of [undefined, {}, saved]) {
    const candidate = new WebhookThreadPublicationService({ ...options, writeCoordinator: { run: coordinator.run.bind(coordinator),
      runWebhookThreadPublication: (_, operation) => operation(gate as never) } })
    const request = { ...fixturePublication, operationKey: "another-publication-for-gate" }
    const plan = await candidate.plan(app, bot, request)
    await assert.rejects(candidate.execute(app, bot, request, plan.digest))
    assert.equal(await options.operationStore.get("webhook-thread-publication", plan.operationKeyHash), undefined)
    assert.equal(state.writes, 1)
  }
})
test("validated mention and author profiles stay out of published results, receipts and audit", async t => {
  const { service, dir, state } = await fixture(t)
  const request = { ...fixturePublication, content: "Mention <@810>", notifyUserIds: ["810"] }
  Object.assign(state.message, { content: request.content, mentions: [fixtureWebhookUser("810")] })
  const plan = await service.plan(app, bot, request)
  const result = await service.execute(app, bot, request, plan.digest)
  const audit = await service.get(app, bot, { guildId: fixtureIds.guildId, parentChannelId: fixtureIds.parentChannelId, webhookId: fixtureIds.webhookId, threadId: result.threadId, messageId: result.messageId })
  assert.deepEqual(audit.notifyUserIds, request.notifyUserIds)
  const sensitiveProfile = /private identity|private avatar|private display|private badge|primary_guild|public_flags/
  assert.doesNotMatch(JSON.stringify([result, audit, plan]), sensitiveProfile)
  const entries = await readdir(join(dir, "operations"), { recursive: true })
  for (const file of [join(dir, "activity.jsonl"), ...entries.filter(f => f.endsWith(".json")).map(f => join(dir, "operations", f))]) assert.doesNotMatch(await readFile(file, "utf8"), sensitiveProfile)
})

test("a coordinator cannot repurpose an in-flight intent to substitute a different target", async t => {
  const { options, state } = await fixture(t)
  const coordinator = options.writeCoordinator
  const candidate = new WebhookThreadPublicationService({ ...options, writeCoordinator: { run: coordinator.run.bind(coordinator),
    runWebhookThreadPublication(intent, operation) {
      const channel = intent.targets.find(t => t.kind === "channel")
      assert.ok(channel && "id" in channel)
      assert.throws(() => { channel.id = "123" }, TypeError)
      const alternative = { ...intent, targets: intent.targets.map(target => target === channel ? { ...channel, id: "123" } : target) }
      return coordinator.runWebhookThreadPublication(alternative, operation)
    } } })
  const plan = await candidate.plan(app, bot, fixturePublication)
  await assert.rejects(candidate.execute(app, bot, fixturePublication, plan.digest))
  assert.equal(state.writes, 0)
  assert.equal(await options.operationStore.get("webhook-thread-publication", plan.operationKeyHash), undefined)
})

test("a noncallable webhook coordination callback rejects before acquisition", async t => {
  const { service, options, state } = await fixture(t)
  const plan = await service.plan(app, bot, fixturePublication)
  const result = options.writeCoordinator.runWebhookThreadPublication({ kind: "webhook-thread-publication", operationKeyHash: plan.operationKeyHash,
    planDigest: plan.digest, targets: webhookThreadTargets({ ...fixtureIds, existingThreadId: null }) }, null as never)
  assert.ok(result instanceof Promise)
  await assert.rejects(result, TypeError)
  assert.equal((await options.writeCoordinator.list()).claims.length, 0)
  assert.equal(await options.operationStore.get("webhook-thread-publication", plan.operationKeyHash), undefined)
  assert.equal(state.writes, 0)
})
