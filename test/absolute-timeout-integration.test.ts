import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog, type ActivityStore } from "../src/activity-log.js"
import type { MemberModerationRequest } from "../src/administration-service.js"
import { DiscordClient } from "../src/discord-client.js"
import { FileOperationStore, operationKeyHash, type OperationReceipt, type OperationStore } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const GUILD = "100000000000000001"
const TARGET = "200000000000000001"
const OWNER = "300000000000000001"
const BOT_ROLE = "400000000000000001"
const TARGET_ROLE = "400000000000000002"
const KEY = "absolute-timeout-integration-operation-001"
const PRIVATE = "private-absolute-timeout-marker"
const TOKEN = "synthetic-absolute-timeout-token"
const DEFAULT_LEAD_MS = 600_000
const MINUTE_MS = 60_000

function deadline(leadMs = DEFAULT_LEAD_MS, fraction = "123456789"): string {
  return new Date(Math.floor((Date.now() + leadMs) / 1_000) * 1_000).toISOString().replace(".000Z", `.${fraction}Z`)
}

function offsetSpelling(utc: string, offsetMinutes: number, fraction?: string): string {
  const match = /^(.*)\.([0-9]+)Z$/u.exec(utc)
  assert.ok(match)
  const whole = new Date(Date.parse(`${match[1]}Z`) + offsetMinutes * MINUTE_MS).toISOString().slice(0, -5)
  const absolute = Math.abs(offsetMinutes)
  const offset = `${offsetMinutes < 0 ? "-" : "+"}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`
  return `${whole}.${fraction ?? match[2]}${offset}`
}

type ResponseFailure = "malformed" | "missing" | "wrong-user" | "empty204" | "response-drift" | "readback-drift" | "readback-invalid" | "readback-400" | "readback-403" | "readback-404" | 408 | 429 | 503
interface FixtureOptions {
  response?: ResponseFailure
  pending?: "permission" | "identity" | "owner" | "expiry"
  receipt?: "returned" | "pending" | "last"
  expireAtLast?: boolean
  pendingAuditFailure?: boolean
  zeroTail?: boolean
  mutateOnCoordinate?: boolean
  overrideRuntimePins?: boolean
}

async function fixture(context: test.TestContext, options: FixtureOptions = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-absolute-timeout-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  let globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  const requestedCanonical = deadline(options.expireAtLast ? 3_000 : DEFAULT_LEAD_MS, options.zeroTail ? "120" : undefined)
  const sourceDeadline = offsetSpelling(requestedCanonical, 120, options.zeroTail ? "120000000" : undefined)
  const responseDeadline = offsetSpelling(requestedCanonical, -210, options.zeroTail ? "120000" : undefined)
  const readbackDeadline = offsetSpelling(requestedCanonical, 345, options.zeroTail ? "120000000" : undefined)
  const driftDeadline = requestedCanonical.replace(".123456789Z", ".123456788Z")
  const logPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(logPath)
  const disk = new FileOperationStore(join(root, "operations"))
  const calls: Array<{ method: string; path: string }> = []
  const patchBodies: unknown[] = []
  const postPendingReads = new Set<string>()
  let pending = false
  let changedIdentity = false
  let deniedPermission = false
  let changedOwner = false
  let clockNow = Date.now()
  let writes = 0
  let readbacks = 0
  let finishes = 0
  let lastHookCalls = 0
  let verificationErrorDelivered = false
  let targetTimeout: string | null = null
  let onLast: (() => void) | undefined
  const clock = () => new Date(clockNow)
  function member(userId: string, timeout: unknown = null): Record<string, unknown> {
    return { user: { id: userId, bot: userId === BOT, system: false, username: PRIVATE, global_name: PRIVATE },
      roles: [userId === BOT ? BOT_ROLE : TARGET_ROLE], nick: PRIVATE, pending: false, communication_disabled_until: timeout }
  }
  const authorityReadNames = ["application", "user", "guild", "bot-member", "target-member", "roles"]
  const allFresh = () => authorityReadNames.every(name => postPendingReads.has(name))
  const store: OperationStore = {
    checkpointDirectMessage: disk.checkpointDirectMessage.bind(disk),
    finishDirectMessage: disk.finishDirectMessage.bind(disk),
    getDirectMessage: disk.getDirectMessage.bind(disk),
    reserveDirectMessage: disk.reserveDirectMessage.bind(disk),
    getApplication: disk.getApplication.bind(disk),
    reserveApplication: disk.reserveApplication.bind(disk),
    checkpointApplicationEntitlement: disk.checkpointApplicationEntitlement.bind(disk),
    finishApplication: disk.finishApplication.bind(disk),
    async get(kind, hash) {
      const observed = await disk.get(kind, hash)
      if (pending && writes === 0 && allFresh() && lastHookCalls === 0) {
        lastHookCalls++
        if (options.expireAtLast) {
          const waitMs = Math.max(0, Date.parse(requestedCanonical) - Date.now() + 30)
          await new Promise(resolve => setTimeout(resolve, waitMs))
        }
        onLast?.()
      }
      if (observed && (pending && options.receipt === "pending" || pending && allFresh() && options.receipt === "last")) {
        return { ...observed, timestamp: "2000-01-01T00:00:00.000Z", extra: PRIVATE } as unknown as OperationReceipt
      }
      return observed
    },
    async reserve(value) {
      const result = await disk.reserve(value)
      return options.receipt === "returned" && result.created
        ? { created: true, receipt: { ...result.receipt, guildId: OWNER } as OperationReceipt }
        : result
    },
    async finish(value) { finishes++; await disk.finish(value) },
  }
  const activity: ActivityStore = {
    async append(value) {
      await log.append(value)
      if (value.status !== "pending") return
      pending = true
      if (options.pending === "permission") deniedPermission = true
      if (options.pending === "identity") changedIdentity = true
      if (options.pending === "owner") changedOwner = true
      if (options.pending === "expiry") clockNow = Date.parse(requestedCanonical) + 1_000
      if (options.pendingAuditFailure) throw new Error(PRIVATE)
    },
    list: log.list.bind(log),
  }
  const client = new DiscordClient({
    apiBaseUrl: "https://absolute-timeout.invalid/api/v10", token: TOKEN, maxRetries: 3,
    sleep: async () => assert.fail("Absolute timeout mutation must not retry"),
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.hostname, "absolute-timeout.invalid")
      assert.equal(url.search, "")
      assert.equal(init?.redirect, "error")
      const path = url.pathname.replace("/api/v10", "")
      const method = init?.method ?? "GET"
      calls.push({ method, path })
      const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
      const fresh = (name: string) => { if (pending && writes === 0) postPendingReads.add(name) }
      if (path === "/applications/@me") {
        fresh("application")
        return json({ id: changedIdentity ? OWNER : APP, bot: { id: BOT, bot: true, username: PRIVATE }, name: PRIVATE, description: PRIVATE })
      }
      if (path === "/users/@me") { fresh("user"); return json({ id: BOT, bot: true, system: false, username: PRIVATE }) }
      if (path === `/guilds/${GUILD}`) { fresh("guild"); return json({ id: GUILD, owner_id: changedOwner ? TARGET : OWNER, name: PRIVATE, features: [] }) }
      if (path === `/guilds/${GUILD}/roles`) {
        fresh("roles")
        return json([
          { id: GUILD, managed: false, name: PRIVATE, permissions: "0", position: 0 },
          { id: BOT_ROLE, managed: false, name: PRIVATE, permissions: deniedPermission ? "0" : P.MODERATE_MEMBERS.toString(), position: 10 },
          { id: TARGET_ROLE, managed: false, name: PRIVATE, permissions: "0", position: 1 },
        ])
      }
      if (path === `/guilds/${GUILD}/members/${BOT}`) { fresh("bot-member"); return json(member(BOT)) }
      if (path === `/guilds/${GUILD}/members/${TARGET}` && method === "GET") {
        fresh("target-member")
        if (writes > 0) readbacks++
        if (writes > 0 && !verificationErrorDelivered && typeof options.response === "string" && /^readback-(400|403|404)$/u.test(options.response)) {
          verificationErrorDelivered = true
          return json({ code: 50013, message: PRIVATE }, Number(options.response.slice(-3)))
        }
        return json(member(TARGET, writes > 0 && options.response === "readback-drift" ? driftDeadline
          : writes > 0 && options.response === "readback-invalid" ? "2026-02-30T00:00:00.000Z" : targetTimeout))
      }
      if (path === `/guilds/${GUILD}/members/${TARGET}` && method === "PATCH") {
        writes++
        assert.equal(allFresh(), true)
        assert.equal(lastHookCalls, 1)
        assert.equal(new Headers(init?.headers).get("X-Audit-Log-Reason"), PRIVATE)
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        patchBodies.push(body)
        assert.deepEqual(body, { communication_disabled_until: requestedCanonical })
        if (typeof options.response === "number") return json({ code: 50013, message: PRIVATE, retry_after: 0.001 }, options.response)
        if (options.response === "empty204") return new Response(null, { status: 204 })
        targetTimeout = readbackDeadline
        const response = member(options.response === "wrong-user" ? OWNER : TARGET, options.response === "malformed" ? "2026-02-30T00:00:00.000Z" : options.response === "response-drift" ? driftDeadline : responseDeadline)
        if (options.response === "missing") delete response.communication_disabled_until
        return json(response)
      }
      throw new Error("Unexpected synthetic absolute timeout route")
    },
  })
  const config = loadFixtureConfig({ token: TOKEN, identity: { applicationId: APP, botId: BOT },
    capabilities: { administration: true }, scopes: { adminGuildIds: [GUILD] }, readScope: { guildIds: [GUILD] }, storage: { auditFile: logPath } })
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), store)
  const administrationOptions = { clock, planKey: new Uint8Array(32).fill(11), randomId: () => "absolute-timeout-integration-activity",
    ...(options.overrideRuntimePins ? { expectedApplicationId: OWNER, expectedBotId: TARGET } : {}) }
  const service = new ConnectorService({ config, client, operationStore: store, activityStore: activity,
    writeCoordinator: { run(intent, operation, runOptions) {
      if (options.mutateOnCoordinate) {
        request.timeoutUntil = deadline(DEFAULT_LEAD_MS * 2)
        request.userId = OWNER
        request.auditReason = `${PRIVATE}-changed`
      }
      return coordinator.run(intent, operation, runOptions)
    } }, administrationOptions })
  const request: MemberModerationRequest = { action: "timeout", guildId: GUILD, userId: TARGET, timeoutUntil: sourceDeadline, auditReason: PRIVATE, operationKey: KEY }
  return { root, logPath, service, request, client, config, disk, store, coordinator, requestedCanonical, readbackDeadline, patchBodies,
    onLast(callback: () => void) { onLast = callback },
    advanceClock(milliseconds: number) { clockNow += milliseconds },
    counters: () => ({ writes, readbacks, finishes, lastHookCalls, globalCalls }), calls,
    async persisted() { const receipt = await disk.get("member-moderation", operationKeyHash(KEY)); let activityText = ""; try { activityText = await readFile(logPath, "utf8") } catch (error) { if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error } return { receipt, activityText } },
  }
}

function safeFailure(error: unknown): boolean {
  assert.ok(error instanceof Error)
  let current: unknown = error
  let depth = 0
  while (current instanceof Error) {
    assert.equal(depth++ < 4, true)
    assert.doesNotMatch(String(current) + JSON.stringify(current), new RegExp(PRIVATE))
    current = current.cause
  }
  assert.equal(current, undefined)
  return true
}

function assertPrivateRecords(value: unknown): void {
  assert.doesNotMatch(JSON.stringify(value), new RegExp(`${PRIVATE}|${KEY}|username|global_name|nick|auditReason|raw|durationSeconds`))
}

async function assertDurationQuarantinedAfterRestart(f: Awaited<ReturnType<typeof fixture>>): Promise<void> {
  const disk = new FileOperationStore(join(f.root, "operations"))
  const coordinator = new FileWriteCoordinator(join(f.root, "coordination"), disk, { processAlive: () => false })
  const restarted = new ConnectorService({ config: f.config, client: f.client, operationStore: disk, writeCoordinator: coordinator,
    activityStore: new JsonlActivityLog(f.logPath), administrationOptions: { clock: () => new Date(), planKey: new Uint8Array(32).fill(11) } })
  const next: MemberModerationRequest = { action: "timeout", guildId: GUILD, userId: TARGET, durationSeconds: 60, auditReason: PRIVATE, operationKey: `${KEY}-seconds` }
  const durationPlan = await restarted.planMemberModeration(next)
  await assert.rejects(restarted.executeMemberModeration(next, durationPlan.digest))
  assert.equal(f.counters().writes, 1)
  assert.equal((await coordinator.list()).claims[0]?.receiptState, "uncertain")
}

test("absolute timeout real client and durable stores preserve fixed instants across offsets and fractional precision", async context => {
  for (const zeroTail of [false, true]) {
    const f = await fixture(context, { zeroTail })
    const plan = await f.service.planMemberModeration(f.request)
    assert.equal(plan.parameters.timeoutUntil, f.requestedCanonical)
    assert.equal(plan.parameters.durationMinutes, null)
    assert.equal(plan.parameters.estimatedTimeoutUntil, null)
    assert.equal(Object.hasOwn(plan.parameters, "durationSeconds"), false)
    f.advanceClock(1_200)
    const refreshed = await f.service.planMemberModeration(f.request)
    assert.equal(refreshed.digest, plan.digest)
    assert.equal(refreshed.parameters.timeoutUntil, f.requestedCanonical)
    const result = await f.service.executeMemberModeration(f.request, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.verification, "match")
    assert.equal(result.timeoutUntil, f.requestedCanonical)
    assert.deepEqual(result.observedState, { kind: "timeout", timeoutUntil: f.requestedCanonical })
    assert.deepEqual(f.patchBodies, [{ communication_disabled_until: f.requestedCanonical }])
    assert.equal(f.counters().writes, 1)
    assert.equal(f.counters().readbacks, 1)
    assert.equal(f.counters().globalCalls, 0)
    assert.deepEqual((await f.coordinator.list()).claims, [])
    const persisted = await f.persisted()
    assert.equal(persisted.receipt?.status, "completed")
    const entries = persisted.activityText.trim().split("\n").map(line => JSON.parse(line) as Record<string, unknown>)
    assert.deepEqual(entries.map(row => row.requestedTimeoutUntil), [f.requestedCanonical, f.requestedCanonical])
    assert.equal(entries[0]?.timeoutUntil, null)
    assert.equal(entries[1]?.timeoutUntil, f.requestedCanonical)
    assertPrivateRecords(persisted)
  }
})

test("absolute timeout never rounds a nonzero submillisecond response or readback difference into match", async context => {
  for (const response of ["response-drift", "readback-drift"] as const) {
    const f = await fixture(context, { response })
    const plan = await f.service.planMemberModeration(f.request)
    const result = await f.service.executeMemberModeration(f.request, plan.digest)
    assert.equal(result.status, "completed-with-drift")
    assert.equal(result.verification, "drift")
    assert.equal(f.counters().writes, 1)
    assert.equal(f.counters().readbacks, 1)
    assert.equal((await f.persisted()).receipt?.verification, "drift")
    assertPrivateRecords(await f.persisted())
  }
})

test("absolute timeout malformed or empty mutation evidence is uncertain without independent GET rescue", async context => {
  for (const response of ["malformed", "missing", "wrong-user", "empty204", "readback-invalid"] as const) {
    const f = await fixture(context, { response })
    const plan = await f.service.planMemberModeration(f.request)
    await assert.rejects(f.service.executeMemberModeration(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 1)
    assert.equal(f.counters().readbacks, response === "readback-invalid" ? 1 : 0)
    const persisted = await f.persisted()
    assert.equal(persisted.receipt?.status, "uncertain")
    assert.equal(persisted.receipt?.resourceId, TARGET)
    assertPrivateRecords(persisted)
  }
})

test("absolute timeout repeats identity authority and expiry review after pending before any PATCH", async context => {
  for (const pending of ["permission", "identity", "owner", "expiry"] as const) {
    const f = await fixture(context, { pending })
    const plan = await f.service.planMemberModeration(f.request)
    await assert.rejects(f.service.executeMemberModeration(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 0)
    assert.equal(f.counters().readbacks, 0)
    assert.equal(f.calls.filter(row => row.path === "/applications/@me").length >= (pending === "expiry" ? 2 : 3), true)
    assertPrivateRecords(await f.persisted())
  }
})

test("absolute timeout native final clock catches expiry during the LAST receipt await", async context => {
  const f = await fixture(context, { expireAtLast: true })
  const plan = await f.service.planMemberModeration(f.request)
  await assert.rejects(f.service.executeMemberModeration(f.request, plan.digest), safeFailure)
  assert.equal(f.counters().lastHookCalls, 1)
  assert.equal(f.counters().writes, 0)
  assert.equal(f.counters().readbacks, 0)
  assertPrivateRecords(await f.persisted())
})

test("absolute timeout never terminally overwrites foreign reservation pending or LAST receipt evidence", async context => {
  for (const settings of [{ receipt: "returned" }, { receipt: "pending" }, { receipt: "last" }, { receipt: "pending", pending: "expiry" }, { receipt: "pending", pending: "identity" }] as const) {
    const f = await fixture(context, settings)
    const plan = await f.service.planMemberModeration(f.request)
    await assert.rejects(f.service.executeMemberModeration(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 0)
    assert.equal(f.counters().finishes, 0)
    assert.equal((await f.persisted()).receipt?.status, "pending")
    assertPrivateRecords(await f.persisted())
  }
})

test("absolute timeout pending audit failure finishes only a freshly proven own reservation", async context => {
  for (const foreign of [false, true]) {
    const f = await fixture(context, { pendingAuditFailure: true, ...(foreign ? { receipt: "pending" } : {}) })
    const plan = await f.service.planMemberModeration(f.request)
    await assert.rejects(f.service.executeMemberModeration(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 0)
    assert.equal(f.counters().finishes, foreign ? 0 : 1)
    assert.equal((await f.persisted()).receipt?.status, foreign ? "pending" : "failed")
    assertPrivateRecords(await f.persisted())
  }
})

test("absolute timeout original native abort during LAST cannot be replaced by caller options", async context => {
  const f = await fixture(context)
  const controller = new AbortController()
  const options = { signal: controller.signal }
  let callbacks = 0
  f.onLast(() => {
    options.signal = new AbortController().signal
    Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } })
    Object.defineProperty(controller.signal, "throwIfAborted", { value() { callbacks++ } })
    controller.abort(PRIVATE)
  })
  const plan = await f.service.planMemberModeration(f.request)
  await assert.rejects(f.service.executeMemberModeration(f.request, plan.digest, options), safeFailure)
  assert.equal(f.counters().lastHookCalls, 1)
  assert.equal(f.counters().writes, 0)
  assert.equal(callbacks, 0)
  assertPrivateRecords(await f.persisted())
})

test("absolute timeout never retries ambiguous HTTP errors and quarantines duration modes across restart", async context => {
  for (const response of [408, 429, 503] as const) {
    const f = await fixture(context, { response })
    const plan = await f.service.planMemberModeration(f.request)
    await assert.rejects(f.service.executeMemberModeration(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 1)
    assert.equal(f.counters().readbacks, 0)
    assert.equal((await f.persisted()).receipt?.status, "uncertain")
    await assertDurationQuarantinedAfterRestart(f)
    assertPrivateRecords(await f.persisted())
    assert.equal(f.counters().globalCalls, 0)
  }
})

test("absolute timeout acknowledged PATCH followed by verification client errors remains durably uncertain", async context => {
  for (const response of ["readback-400", "readback-403", "readback-404"] as const) {
    const f = await fixture(context, { response })
    const plan = await f.service.planMemberModeration(f.request)
    await assert.rejects(f.service.executeMemberModeration(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 1)
    assert.equal(f.counters().readbacks, 1)
    const persisted = await f.persisted()
    assert.equal(persisted.receipt?.status, "uncertain")
    assert.equal(persisted.receipt?.resourceId, TARGET)
    assertPrivateRecords(persisted)
    await assertDurationQuarantinedAfterRestart(f)
    assert.equal(f.counters().globalCalls, 0)
  }
})

test("absolute timeout facade refuses a coercible digest before any callback or provider read", async context => {
  const f = await fixture(context)
  let callbacks = 0
  const digest = { toString() { callbacks++; return `hmac-sha256:${"a".repeat(64)}` } }
  await assert.rejects(f.service.executeMemberModeration(f.request, digest as never))
  assert.equal(callbacks, 0)
  assert.deepEqual(f.calls, [])
  assert.equal(f.counters().writes, 0)
})

test("absolute timeout facade preserves captured intent and configured pins across coordination callbacks", async context => {
  const f = await fixture(context, { mutateOnCoordinate: true, overrideRuntimePins: true })
  const plan = await f.service.planMemberModeration(f.request)
  assert.equal(plan.applicationId, APP)
  assert.equal(plan.botId, BOT)
  const result = await f.service.executeMemberModeration(f.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.userId, TARGET)
  assert.equal(result.timeoutUntil, f.requestedCanonical)
  assert.equal(f.request.userId, OWNER)
  assert.notEqual(f.request.timeoutUntil, f.requestedCanonical)
  assert.equal(f.counters().writes, 1)
  assertPrivateRecords(await f.persisted())
})
