import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog, type ActivityStore } from "../src/activity-log.js"
import { DiscordClient } from "../src/discord-client.js"
import { FileOperationStore, operationKeyHash, type OperationReceipt, type OperationStore } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import type { StageSelfChangeRequest } from "../src/stage-self-service.js"
import type { StageSelfSelection } from "../src/stage-self.js"
import { FileWriteCoordinator, writeGuildCollectionTarget, writeResourceTarget, type WriteCoordinationIntent } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const GUILD = "100000000000000001"
const OWNER = "300000000000000001"
const BOT_ROLE = "400000000000000001"
const STAGE = "500000000000000001"
const OTHER_STAGE = "500000000000000002"
const CATEGORY = "500000000000000003"
const KEY = "stage-self-integration-operation"
const PROFILE = "private-self-stage-profile-marker"
const SESSION = "private-self-stage-session-marker"
const REMAINDER = "private-self-stage-remainder-marker"
const REASON = "private-self-stage-review-reason"
const LABEL = "private-self-stage-channel-label"
const TOKEN = "synthetic-self-stage-token"
const PRIOR_TIME = "2020-01-02T03:04:05.123456789Z"
const FRESH_READS = ["application", "user", "guild", "member", "roles", "stage", "voice"]

type Failure = "status200" | "body204" | "readback403" | "readback404" | "session" | "flags" | "unknown" | "suppression" | "request" | "precision" | 403 | 408 | 429 | 503
type PendingChange = "permission" | "identity" | "member" | "parent" | "session" | "flags" | "unknown"
interface Options {
  selection?: StageSelfSelection
  initialSuppressed?: boolean
  initialTime?: string | null
  mutePermission?: boolean
  requestPermission?: boolean
  setTime?: boolean
  afterPendingExpiry?: boolean
  expireAtLast?: boolean
  pastAtReadback?: boolean
  failure?: Failure
  pending?: PendingChange
  receipt?: "returned" | "pending" | "last" | "completion"
  pendingAuditFailure?: boolean
  mutateOnCoordinate?: boolean
  mutatePinsOnCoordinate?: boolean
  runtimePins?: boolean
  parent?: boolean
}

function offsetSpelling(timestamp: string): string {
  const [whole, fraction] = timestamp.slice(0, -1).split(".")
  assert.ok(whole && fraction)
  const local = new Date(Date.parse(`${whole}Z`) + 2 * 60 * 60 * 1_000).toISOString().slice(0, -5)
  return `${local}.${fraction}+02:00`
}

async function fixture(context: test.TestContext, options: Options = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-stage-self-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  let globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  const disk = new FileOperationStore(join(root, "operations"))
  const logPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(logPath)
  const calls: Array<{ method: string; path: string }> = []
  const bodies: unknown[] = []
  const freshReads = new Set<string>()
  let clockNow = Date.now()
  const fixedTime = new Date(clockNow + (options.expireAtLast || options.pastAtReadback ? 2_000 : 31 * 86_400_000)).toISOString().replace(/([0-9]{3})Z$/u, (_match, milliseconds: string) => `${milliseconds}123456Z`)
  const clock = () => new Date(clockNow)
  const requested: StageSelfSelection = options.setTime ? { ...options.selection, requestToSpeakTimestamp: fixedTime } : options.selection ?? { suppressed: true }
  const expectedWire = { channel_id: STAGE,
    ...(Object.hasOwn(requested, "suppressed") ? { suppress: requested.suppressed } : {}),
    ...(Object.hasOwn(requested, "requestToSpeakTimestamp") ? { request_to_speak_timestamp: requested.requestToSpeakTimestamp } : {}) }
  let pending = false
  let writes = 0
  let readbacks = 0
  let finishes = 0
  let lastReads = 0
  let failedReadbackDelivered = false
  let onLast: (() => void) | undefined
  let suppressed = options.initialSuppressed ?? false
  let requestTime: string | null = Object.hasOwn(options, "initialTime") ? options.initialTime ?? null : PRIOR_TIME
  let session = SESSION
  let selfMute = false
  let remainder = REMAINDER
  let permissionDenied = false
  let changedIdentity = false
  let changedMember = false
  let changedParent = false
  const allFresh = () => FRESH_READS.every(name => freshReads.has(name)) && (!options.parent || freshReads.has("parent"))
  async function waitUntilPastFixedTime(): Promise<void> {
    const waitMs = Math.max(0, Date.parse(fixedTime) - Date.now() + 25)
    await new Promise(resolve => setTimeout(resolve, waitMs))
  }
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
      const value = await disk.get(kind, hash)
      if (pending && writes === 0 && allFresh() && lastReads === 0) {
        lastReads++
        if (options.expireAtLast) await waitUntilPastFixedTime()
        onLast?.()
      }
      if (value && (pending && options.receipt === "pending" || pending && allFresh() && options.receipt === "last" || writes > 0 && options.receipt === "completion")) {
        return { ...value, timestamp: "2000-01-01T00:00:00.000Z", extra: PROFILE } as unknown as OperationReceipt
      }
      return value
    },
    async reserve(value) {
      const result = await disk.reserve(value)
      return result.created && options.receipt === "returned" ? { created: true, receipt: { ...result.receipt, guildId: OWNER } as OperationReceipt } : result
    },
    async finish(value) { finishes++; await disk.finish(value) },
  }
  const activity: ActivityStore = {
    async append(value) {
      await log.append(value)
      if (value.status !== "pending") return
      pending = true
      if (options.pending === "permission") permissionDenied = true
      if (options.pending === "identity") changedIdentity = true
      if (options.pending === "member") changedMember = true
      if (options.pending === "session") session = `${SESSION}-changed`
      if (options.pending === "flags") selfMute = true
      if (options.pending === "unknown") remainder = `${REMAINDER}-changed`
      if (options.pending === "parent") changedParent = true
      if (options.afterPendingExpiry) clockNow = Date.parse(fixedTime) + 1_000
      if (options.pendingAuditFailure) throw new Error(REASON)
    },
    list: log.list.bind(log),
  }
  function voiceState(): Record<string, unknown> {
    return { guild_id: GUILD, user_id: BOT, channel_id: STAGE, session_id: writes > 0 && options.failure === "session" ? `${SESSION}-replaced` : session,
      mute: false, deaf: false, self_mute: selfMute, self_deaf: writes > 0 && options.failure === "flags", self_video: false, self_stream: null,
      suppress: writes > 0 && options.failure === "suppression" ? !suppressed : suppressed,
      request_to_speak_timestamp: writes > 0 && options.failure === "request" ? null : writes > 0 && options.failure === "precision" ? fixedTime.replace(/123456Z$/u, "123455Z") : requestTime,
      member: { user: { id: BOT, username: PROFILE } }, future_policy: { value: writes > 0 && options.failure === "unknown" ? "changed" : remainder, ordered: [1, 2] } }
  }
  const client = new DiscordClient({ token: TOKEN, apiBaseUrl: "https://stage-self.invalid/api/v10", maxRetries: 3,
    sleep: async () => assert.fail("Self Stage mutation must not retry"),
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.hostname, "stage-self.invalid")
      assert.equal(url.search, "")
      assert.equal(init?.redirect, "error")
      const path = url.pathname.replace("/api/v10", "")
      const method = init?.method ?? "GET"
      calls.push({ method, path })
      const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
      const fresh = (name: string) => { if (pending && writes === 0) freshReads.add(name) }
      if (path === "/applications/@me") { fresh("application"); return json({ id: changedIdentity ? OWNER : APP, bot: { id: BOT, bot: true, username: PROFILE }, name: PROFILE, description: PROFILE }) }
      if (path === "/users/@me") { fresh("user"); return json({ id: BOT, bot: true, system: false, username: PROFILE }) }
      if (path === `/guilds/${GUILD}`) { fresh("guild"); return json({ id: GUILD, owner_id: OWNER, name: PROFILE, features: [] }) }
      if (path === `/guilds/${GUILD}/roles`) {
        fresh("roles")
        return json([
          { id: GUILD, managed: false, name: "@everyone", position: 0, permissions: "0" },
          { id: BOT_ROLE, managed: false, name: PROFILE, position: 10,
            permissions: (P.VIEW_CHANNEL | P.CONNECT | (permissionDenied || options.mutePermission === false ? 0n : P.MUTE_MEMBERS) | (permissionDenied || options.requestPermission === false ? 0n : P.REQUEST_TO_SPEAK)).toString() },
        ])
      }
      if (path === `/guilds/${GUILD}/members/${BOT}` && method === "GET") {
        fresh("member")
        return json({ user: { id: BOT, bot: true, system: false, username: PROFILE }, roles: [BOT_ROLE], nick: PROFILE, pending: changedMember, communication_disabled_until: null })
      }
      if ((path === `/channels/${STAGE}` || path === `/channels/${CATEGORY}`) && method === "GET") {
        const channelId = path.slice("/channels/".length)
        fresh(channelId === CATEGORY ? "parent" : "stage")
        return json({ id: channelId, guild_id: GUILD, name: LABEL, type: channelId === CATEGORY ? 4 : 13, flags: 0,
          parent_id: channelId === STAGE && options.parent ? CATEGORY : null,
          permission_overwrites: changedParent && channelId === CATEGORY ? [{ id: BOT_ROLE, type: 0, allow: "0", deny: P.CONNECT.toString() }] : [] })
      }
      if (path === `/guilds/${GUILD}/voice-states/@me` && method === "GET") {
        fresh("voice")
        if (writes > 0) {
          readbacks++
          if (!failedReadbackDelivered && (options.failure === "readback403" || options.failure === "readback404")) {
            failedReadbackDelivered = true
            return json({ code: 50013, message: PROFILE }, Number(options.failure.slice(-3)))
          }
        }
        return json(voiceState())
      }
      if (path === `/guilds/${GUILD}/voice-states/@me` && method === "PATCH") {
        writes++
        assert.equal(allFresh(), true)
        assert.equal(lastReads, 1)
        assert.equal(new Headers(init?.headers).get("X-Audit-Log-Reason"), null)
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        assert.deepEqual(body, expectedWire)
        bodies.push(body)
        if (typeof options.failure === "number") return json({ code: 50013, message: PROFILE, retry_after: 0.001 }, options.failure)
        if (options.failure === "status200") return json({ suppress: body.suppress })
        if (options.failure === "body204") {
          const response = new Response(null, { status: 204 })
          Object.defineProperty(response, "text", { value: async () => JSON.stringify({ marker: PROFILE }) })
          return response
        }
        if (Object.hasOwn(body, "suppress")) suppressed = body.suppress as boolean
        if (Object.hasOwn(body, "request_to_speak_timestamp")) requestTime = body.request_to_speak_timestamp === null ? null : offsetSpelling(body.request_to_speak_timestamp as string)
        const response = new Response(null, { status: 204 })
        if (options.pastAtReadback) Object.defineProperty(response, "text", { value: async () => { await waitUntilPastFixedTime(); return "" } })
        return response
      }
      throw new Error("Unexpected synthetic self Stage route")
    },
  })
  const config = loadFixtureConfig({ token: TOKEN, identity: { applicationId: APP, botId: BOT },
    capabilities: { stageSelfAudit: true, stageSelfChanges: true, memberVoiceAudit: true, memberVoiceChanges: false },
    scopes: { memberVoiceGuildIds: [GUILD], memberVoiceChannelIds: [STAGE, OTHER_STAGE], protectedUserIds: [BOT] },
    readScope: { guildIds: [GUILD], channelIds: [STAGE, OTHER_STAGE, CATEGORY] }, storage: { auditFile: logPath } })
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), store)
  const request: StageSelfChangeRequest = { action: "set-state", guildId: GUILD, channelId: STAGE, ...requested, auditReason: REASON, operationKey: KEY }
  const service = new ConnectorService({ config, client, activityStore: activity, operationStore: store,
    stageSelfOptions: { clock, planKey: new Uint8Array(32).fill(19), randomId: () => "stage-self-integration-activity",
      ...(options.runtimePins ? { expectedApplicationId: OWNER, expectedBotId: OWNER } : {}) },
    writeCoordinator: { run(intent, operation, runOptions) {
      if (options.mutatePinsOnCoordinate) {
        assert.ok(intent.targets.some(target => target.kind === "member" && target.id === BOT))
        config.expectedApplicationId = OWNER
        config.expectedBotId = OWNER
      }
      if (options.mutateOnCoordinate) { request.channelId = OTHER_STAGE; request.suppressed = !requested.suppressed; request.requestToSpeakTimestamp = null; request.auditReason = PROFILE }
      return coordinator.run(intent, operation, runOptions)
    } },
  })
  return { root, service, request, client, config, disk, store, coordinator, logPath, calls, bodies, fixedTime,
    onLast(callback: () => void) { onLast = callback },
    counters: () => ({ writes, readbacks, finishes, lastReads, globalCalls }),
    async persisted() {
      const receipt = await disk.get("stage-self-change", operationKeyHash(KEY))
      let activityText = ""
      try { activityText = await readFile(logPath, "utf8") } catch (error) { if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") throw error }
      return { receipt, activityText }
    },
  }
}

function safeFailure(error: unknown): boolean {
  assert.ok(error instanceof Error)
  let current: unknown = error
  let depth = 0
  while (current instanceof Error) {
    assert.ok(depth++ < 5)
    assert.doesNotMatch(String(current) + JSON.stringify(current), new RegExp(`${PROFILE}|${SESSION}|${REMAINDER}|${REASON}|${TOKEN}`))
    current = current.cause
  }
  assert.equal(current, undefined)
  return true
}

function publicPrivacy(value: unknown): void {
  assert.doesNotMatch(JSON.stringify(value), new RegExp(`${PROFILE}|${SESSION}|${REMAINDER}|session_id|sessionId|rawRemainder|username|global_name|nick`))
}

function durablePrivacy(value: unknown, fixedTime: string): void {
  assert.doesNotMatch(JSON.stringify(value), new RegExp(`${PROFILE}|${SESSION}|${REMAINDER}|${REASON}|${LABEL}|${TOKEN}|${KEY}|${PRIOR_TIME}|${fixedTime}|requestToSpeakTimestamp|session|auditReason|username|global_name|nick`))
}

test("self Stage actual facade and client use independent self authority and exact compound state with content-free durable evidence", async context => {
  const f = await fixture(context, { setTime: true, selection: { suppressed: true }, parent: true, mutateOnCoordinate: true, runtimePins: true })
  const audit = await f.service.getCurrentStageState({ guildId: GUILD, channelId: STAGE })
  assert.equal(audit.member.id, BOT)
  assert.equal(audit.canChange.suppress.allowed, true)
  publicPrivacy(audit)
  const plan = await f.service.planCurrentStageStateChange(f.request)
  assert.deepEqual(plan.selectedFields, ["suppressed", "requestToSpeakTimestamp"])
  const result = await f.service.executeCurrentStageStateChange(f.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.userId, BOT)
  assert.equal(result.responseMatched, true)
  assert.equal(result.readbackMatched, true)
  assert.equal(result.reviewReasonSentToDiscord, false)
  publicPrivacy(result)
  assert.deepEqual(f.bodies, [{ channel_id: STAGE, suppress: true, request_to_speak_timestamp: f.fixedTime }])
  assert.deepEqual(f.counters(), { writes: 1, readbacks: 1, finishes: 1, lastReads: 1, globalCalls: 0 })
  assert.deepEqual((await f.coordinator.list()).claims, [])
  const persisted = await f.persisted()
  assert.equal(persisted.receipt?.resourceId, BOT)
  assert.equal(persisted.receipt?.verification, "match")
  const rows = persisted.activityText.trim().split("\n").map(line => JSON.parse(line) as Record<string, unknown>)
  assert.deepEqual(rows.map(row => [row.status, row.requestedSelfSuppressed, row.requestTimestampAction]), [["pending", true, "set"], ["completed", true, "set"]])
  assert.ok(rows.every(row => /^hmac-sha256:[a-f0-9]{64}$/u.test(String(row.requestTimestampHash))))
  durablePrivacy(persisted, f.fixedTime)
})

test("self Stage action permissions stay conditional and never borrow other-member write or protected-list authority", async context => {
  for (const options of [
    { selection: { suppressed: true }, mutePermission: false, requestPermission: false },
    { selection: { requestToSpeakTimestamp: null }, mutePermission: false, requestPermission: false },
    { selection: { suppressed: false }, initialSuppressed: true, mutePermission: true, requestPermission: false },
    { setTime: true, mutePermission: false, requestPermission: true },
  ]) {
    const f = await fixture(context, options)
    const audit = await f.service.getCurrentStageState({ guildId: GUILD, channelId: STAGE })
    assert.equal(audit.canChange.suppress.allowed, true)
    assert.equal(audit.canChange.clearRequest.allowed, true)
    assert.equal(audit.canChange.unsuppress.allowed, options.mutePermission)
    assert.equal(audit.canChange.setRequest.allowed, options.requestPermission)
    const plan = await f.service.planCurrentStageStateChange(f.request)
    const result = await f.service.executeCurrentStageStateChange(f.request, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(f.counters().writes, 1)
    durablePrivacy(await f.persisted(), f.fixedTime)
  }
  for (const options of [
    { selection: { suppressed: false }, initialSuppressed: true, mutePermission: false },
    { setTime: true, requestPermission: false },
    { setTime: true, selection: { suppressed: false }, initialSuppressed: true, mutePermission: false },
    { setTime: true, selection: { suppressed: false }, initialSuppressed: true, requestPermission: false },
  ]) {
    const f = await fixture(context, options)
    await assert.rejects(f.service.planCurrentStageStateChange(f.request), safeFailure)
    assert.equal(f.counters().writes, 0)
    assert.deepEqual(await f.persisted(), { receipt: undefined, activityText: "" })
  }
})

test("self Stage sparse omission preserves exact request instant or suppression while compound selectors set both", async context => {
  for (const options of [
    { selection: { suppressed: true } },
    { selection: { requestToSpeakTimestamp: null } },
    { setTime: true },
    { selection: { suppressed: true, requestToSpeakTimestamp: null } },
  ]) {
    const f = await fixture(context, options)
    const plan = await f.service.planCurrentStageStateChange(f.request)
    const result = await f.service.executeCurrentStageStateChange(f.request, plan.digest)
    assert.equal(result.postconditionObserved.selectedFieldsMatched, true)
    assert.equal(result.postconditionObserved.preservedFieldsMatched, true)
    if (!Object.hasOwn(f.request, "requestToSpeakTimestamp")) assert.deepEqual(result.observed.requestToSpeakTimestamp, { state: "reported", value: PRIOR_TIME })
    if (!Object.hasOwn(f.request, "suppressed")) assert.equal(result.observed.suppressed, false)
    const body = f.bodies[0] as Record<string, unknown>
    assert.equal(Object.hasOwn(body, "suppress"), Object.hasOwn(f.request, "suppressed"))
    assert.equal(Object.hasOwn(body, "request_to_speak_timestamp"), Object.hasOwn(f.request, "requestToSpeakTimestamp"))
    publicPrivacy(result)
    durablePrivacy(await f.persisted(), f.fixedTime)
  }
})

test("self Stage selected state already current creates no mutation receipt activity or coordination claim", async context => {
  for (const options of [
    { selection: { suppressed: true }, initialSuppressed: true },
    { selection: { suppressed: false }, initialSuppressed: false },
    { selection: { requestToSpeakTimestamp: null }, initialTime: null },
    { selection: { suppressed: true, requestToSpeakTimestamp: null }, initialSuppressed: true, initialTime: null },
  ]) {
    const f = await fixture(context, options)
    const plan = await f.service.planCurrentStageStateChange(f.request)
    assert.equal(plan.status, "already-current")
    const result = await f.service.executeCurrentStageStateChange(f.request, plan.digest)
    assert.equal(result.status, "already-current")
    assert.equal(result.activityId, null)
    assert.equal(result.responseMatched, false)
    assert.equal(f.counters().writes, 0)
    assert.deepEqual(await f.persisted(), { receipt: undefined, activityText: "" })
    assert.deepEqual((await f.coordinator.list()).claims, [])
  }
})

test("self Stage fixed selected instant remains verifiable after becoming past during the actual ACK and independent GET", async context => {
  const f = await fixture(context, { setTime: true, pastAtReadback: true })
  const plan = await f.service.planCurrentStageStateChange(f.request)
  const result = await f.service.executeCurrentStageStateChange(f.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.ok(Date.parse(f.fixedTime) < Date.now())
  assert.deepEqual(result.requested, { requestToSpeakTimestamp: f.fixedTime })
  assert.deepEqual(result.observed.requestToSpeakTimestamp, { state: "reported", value: offsetSpelling(f.fixedTime) })
  assert.equal(result.postconditionObserved.requestTimestamp, "selected-instant")
  assert.equal(f.counters().writes, 1)
  durablePrivacy(await f.persisted(), f.fixedTime)
})

test("self Stage postpending or native-LAST fixed-time expiry refuses without a PATCH", async context => {
  for (const expireAtLast of [false, true]) {
    const f = await fixture(context, { setTime: true, expireAtLast, afterPendingExpiry: !expireAtLast })
    const plan = await f.service.planCurrentStageStateChange(f.request)
    await assert.rejects(f.service.executeCurrentStageStateChange(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 0)
    if (expireAtLast) assert.equal(f.counters().lastReads, 1)
    assert.equal((await f.persisted()).receipt?.status, "failed")
    durablePrivacy(await f.persisted(), f.fixedTime)
  }
})

test("self Stage complete postpending identity permission parent member session flag and private remainder freshness is mandatory", async context => {
  for (const pending of ["permission", "identity", "member", "parent", "session", "flags", "unknown"] as const) {
    const f = await fixture(context, { selection: { suppressed: false }, initialSuppressed: true, pending, parent: pending === "parent" })
    const plan = await f.service.planCurrentStageStateChange(f.request)
    await assert.rejects(f.service.executeCurrentStageStateChange(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 0, pending)
    assert.equal((await f.persisted()).receipt?.status, "failed", pending)
    durablePrivacy(await f.persisted(), f.fixedTime)
  }
})

async function assertRetainedTargetsAfterRestart(f: Awaited<ReturnType<typeof fixture>>): Promise<void> {
  const disk = new FileOperationStore(join(f.root, "operations"))
  const coordinator = new FileWriteCoordinator(join(f.root, "coordination"), disk, { processAlive: () => false })
  const targets = [writeResourceTarget("member", BOT), writeGuildCollectionTarget("members", GUILD), writeResourceTarget("channel", STAGE)]
  const claims = await coordinator.list()
  assert.equal(claims.claims.length, 1)
  assert.deepEqual(claims.claims[0]?.targets.map(target => JSON.stringify(target)).sort(), targets.map(target => JSON.stringify(target)).sort())
  let callbacks = 0
  const intents: WriteCoordinationIntent[] = [
    { kind: "member-voice-change", targets: [targets[0]!, targets[1]!], operationKeyHash: operationKeyHash(`${KEY}-old-voice`), planDigest: `hmac-sha256:${"a".repeat(64)}` },
    { kind: "member-role-change", targets: [targets[1]!], operationKeyHash: operationKeyHash(`${KEY}-members`), planDigest: `hmac-sha256:${"b".repeat(64)}` },
    { kind: "stage-instance-change", targets: [targets[2]!], operationKeyHash: operationKeyHash(`${KEY}-stage`), planDigest: `hmac-sha256:${"c".repeat(64)}` },
  ]
  for (const intent of intents) await assert.rejects(coordinator.run(intent, async () => { callbacks++ }), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.name, "WriteCoordinationQuarantinedError")
    return true
  })
  assert.equal(callbacks, 0)
  assert.equal(f.calls.filter(call => call.method !== "GET").length, 1)
}

test("self Stage malformed ACK or ambiguous transport never rescues with GET or retries and retains all restart targets", async context => {
  for (const failure of ["status200", "body204", 408, 429, 503] as const) {
    const f = await fixture(context, { failure })
    const plan = await f.service.planCurrentStageStateChange(f.request)
    await assert.rejects(f.service.executeCurrentStageStateChange(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 1)
    assert.equal(f.counters().readbacks, 0)
    const persisted = await f.persisted()
    assert.equal(persisted.receipt?.status, "uncertain")
    assert.equal(persisted.receipt?.resourceId, null)
    durablePrivacy(persisted, f.fixedTime)
    await assertRetainedTargetsAfterRestart(f)
  }
})

test("self Stage ACK followed by readback error or unselected collateral drift remains uncertain with known bot resource", async context => {
  for (const options of [
    { failure: "readback403" }, { failure: "readback404" }, { failure: "session" }, { failure: "flags" }, { failure: "unknown" },
    { failure: "request" }, { failure: "suppression", setTime: true }, { failure: "precision", setTime: true },
  ] as const) {
    const f = await fixture(context, options)
    const plan = await f.service.planCurrentStageStateChange(f.request)
    await assert.rejects(f.service.executeCurrentStageStateChange(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 1)
    assert.equal(f.counters().readbacks, 1)
    const persisted = await f.persisted()
    assert.equal(persisted.receipt?.status, "uncertain")
    assert.equal(persisted.receipt?.resourceId, BOT)
    durablePrivacy(persisted, f.fixedTime)
    await assertRetainedTargetsAfterRestart(f)
  }
})

test("self Stage foreign returned pending LAST and completion evidence is never finished or adopted", async context => {
  for (const receipt of ["returned", "pending", "last", "completion"] as const) {
    const f = await fixture(context, { receipt })
    const plan = await f.service.planCurrentStageStateChange(f.request)
    await assert.rejects(f.service.executeCurrentStageStateChange(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, receipt === "completion" ? 1 : 0)
    assert.equal(f.counters().finishes, 0)
    assert.equal((await f.persisted()).receipt?.status, "pending")
    if (receipt === "last") assert.equal(f.counters().lastReads, 1)
    durablePrivacy(await f.persisted(), f.fixedTime)
  }
})

test("self Stage known owned audit or preack rejection can settle failed while original cancellation cannot be deleted", async context => {
  for (const options of [{ pendingAuditFailure: true }, { failure: 403 as const }]) {
    const f = await fixture(context, options)
    const plan = await f.service.planCurrentStageStateChange(f.request)
    await assert.rejects(f.service.executeCurrentStageStateChange(f.request, plan.digest), safeFailure)
    assert.equal((await f.persisted()).receipt?.status, "failed")
    assert.equal((await f.persisted()).receipt?.resourceId, null)
    assert.equal(f.counters().finishes, 1)
    assert.equal(f.counters().writes, options.pendingAuditFailure ? 0 : 1)
    durablePrivacy(await f.persisted(), f.fixedTime)
  }
  const f = await fixture(context)
  const plan = await f.service.planCurrentStageStateChange(f.request)
  const controller = new AbortController()
  const options: { signal?: AbortSignal } = { signal: controller.signal }
  f.onLast(() => { delete options.signal; controller.abort(new Error(REASON)) })
  await assert.rejects(f.service.executeCurrentStageStateChange(f.request, plan.digest, options), safeFailure)
  assert.equal(f.counters().lastReads, 1)
  assert.equal(f.counters().writes, 0)
  durablePrivacy(await f.persisted(), f.fixedTime)
})

test("self Stage facade rejects raw user selectors unsafe fields and coercion before identity callbacks", async context => {
  const f = await fixture(context)
  let callbacks = 0
  const getter = Object.defineProperty({ ...f.request }, "suppressed", { enumerable: true, get() { callbacks++; return true } })
  const proxy = new Proxy({ ...f.request }, { ownKeys() { callbacks++; return [] }, getPrototypeOf() { callbacks++; return Object.prototype } })
  for (const request of [getter, proxy, { ...f.request, userId: BOT }, { ...f.request, suppressed: undefined },
    { ...f.request, requestToSpeakTimestamp: undefined }, { ...f.request, suppress: true }, { ...f.request, request_to_speak_timestamp: null }]) {
    await assert.rejects(f.service.planCurrentStageStateChange(request as never), safeFailure)
  }
  const digest = { toString() { callbacks++; return `hmac-sha256:${"a".repeat(64)}` } }
  await assert.rejects(f.service.executeCurrentStageStateChange(f.request, digest as never), safeFailure)
  const controller = new AbortController()
  controller.abort(new Error(REASON))
  await assert.rejects(f.service.getCurrentStageState({ guildId: GUILD, channelId: STAGE }, { signal: controller.signal }), safeFailure)
  assert.equal(callbacks, 0)
  assert.equal(f.calls.length, 0)
  assert.equal(f.counters().globalCalls, 0)
})

test("self Stage facade pins captured before asynchronous review survive config mutation during coordination", async context => {
  const f = await fixture(context, { mutatePinsOnCoordinate: true })
  const plan = await f.service.planCurrentStageStateChange(f.request)
  const result = await f.service.executeCurrentStageStateChange(f.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.userId, BOT)
  assert.equal(f.config.expectedApplicationId, OWNER)
  assert.equal(f.config.expectedBotId, OWNER)
  assert.deepEqual(f.bodies, [{ channel_id: STAGE, suppress: true }])
  assert.equal((await f.persisted()).receipt?.resourceId, BOT)
  assert.deepEqual((await f.coordinator.list()).claims, [])
})
