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
import type { StageParticipantChangeRequest } from "../src/stage-participant-service.js"
import { FileWriteCoordinator, writeGuildCollectionTarget, writeResourceTarget, type WriteCoordinationIntent } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const GUILD = "100000000000000001"
const TARGET = "200000000000000001"
const OWNER = "300000000000000001"
const BOT_ROLE = "400000000000000001"
const TARGET_ROLE = "400000000000000002"
const STAGE = "500000000000000001"
const VOICE = "500000000000000002"
const CATEGORY = "500000000000000003"
const KEY = "stage-participant-integration-operation"
const PROFILE = "private-participant-profile-marker"
const SESSION = "private-participant-session-marker"
const REMAINDER = "private-participant-remainder-marker"
const REASON = "private-participant-review-reason"
const LABEL = "private-participant-channel-label"
const TOKEN = "synthetic-stage-participant-token"
const REQUEST_TIME = "2020-01-02T03:04:05.123456789Z"
const EQUIVALENT_TIME = "2020-01-02T05:04:05.123456789+02:00"
const REPORTED_TIME = "2021-03-04T05:06:07.987654321Z"
const READ_NAMES = ["application", "user", "guild", "actor", "target", "roles", "stage", "voice"]

type Failure = "status200" | "body204" | "readback400" | "readback403" | "readback404" | "session" | "flags" | "unknown" | "timestamp" | "tuple" | 403 | 408 | 429 | 503
type PendingChange = "permission" | "identity" | "session" | "flags" | "unknown" | "target-pending" | "actor-pending" | "parent"
interface Options {
  botKind?: "bot" | "human" | "unknown"
  suppressed?: boolean
  requested?: boolean
  timestamp?: string | null
  afterTimestamp?: string | null
  failure?: Failure
  pending?: PendingChange
  receipt?: "returned" | "pending" | "last"
  pendingAuditFailure?: boolean
  mutateOnCoordinate?: boolean
  runtimePins?: boolean
  parent?: boolean
  missingTargetPending?: boolean
  disabled?: boolean
  optionalObservations?: "omitted" | "null"
}

async function fixture(context: test.TestContext, options: Options = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-stage-participant-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  let globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  const disk = new FileOperationStore(join(root, "operations"))
  const logPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(logPath)
  const calls: Array<{ method: string; path: string }> = []
  const bodies: unknown[] = []
  const freshReads = new Set<string>()
  let pending = false
  let writes = 0
  let readbacks = 0
  let finishes = 0
  let lastReads = 0
  let failedReadbackDelivered = false
  let legacyVoice = false
  let onLast: (() => void) | undefined
  let suppressed = options.suppressed ?? false
  let requestTime = options.timestamp ?? null
  let session = SESSION
  let selfMute = false
  let remainder = REMAINDER
  let permissionDenied = false
  let changedIdentity = false
  let targetPending = false
  let actorPending = false
  let changedParent = false
  const allFresh = () => READ_NAMES.every(name => freshReads.has(name)) && (!options.parent || freshReads.has("parent"))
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
        onLast?.()
      }
      if (value && (pending && options.receipt === "pending" || pending && allFresh() && options.receipt === "last")) {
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
      if (options.pending === "session") session = `${SESSION}-changed`
      if (options.pending === "flags") selfMute = true
      if (options.pending === "unknown") remainder = `${REMAINDER}-changed`
      if (options.pending === "target-pending") targetPending = true
      if (options.pending === "actor-pending") actorPending = true
      if (options.pending === "parent") changedParent = true
      if (options.pendingAuditFailure) throw new Error(REASON)
    },
    list: log.list.bind(log),
  }
  function member(userId: string): Record<string, unknown> {
    const target = userId === TARGET
    const user: Record<string, unknown> = { id: userId, system: false, username: PROFILE, global_name: PROFILE }
    if (!target || options.botKind !== "unknown") user.bot = !target || options.botKind === "bot"
    return { user, roles: [target ? TARGET_ROLE : BOT_ROLE], nick: PROFILE,
      ...(!target || !options.missingTargetPending ? { pending: target ? targetPending : actorPending } : {}), communication_disabled_until: null }
  }
  function voiceState(): Record<string, unknown> {
    const raw: Record<string, unknown> = { guild_id: GUILD, user_id: TARGET, channel_id: legacyVoice ? VOICE : STAGE,
      session_id: session, mute: false, deaf: false, self_mute: selfMute, self_deaf: false, self_video: false, self_stream: false,
      suppress: suppressed, request_to_speak_timestamp: requestTime,
      member: { user: { id: TARGET, username: PROFILE } }, future_policy: { value: remainder, ordered: [1, 2] } }
    if (options.optionalObservations === "omitted") { delete raw.guild_id; delete raw.self_stream }
    if (options.optionalObservations === "null") { raw.guild_id = null; raw.self_stream = null }
    if (writes > 0 && !legacyVoice) {
      if (options.failure === "session") raw.session_id = `${SESSION}-replaced`
      if (options.failure === "flags") raw.self_deaf = true
      if (options.failure === "unknown") raw.future_policy = { value: "changed" }
      if (options.failure === "timestamp") raw.request_to_speak_timestamp = "2020-01-02T03:04:05.123456788Z"
      if (options.failure === "tuple") raw.channel_id = VOICE
    }
    return raw
  }
  const client = new DiscordClient({ token: TOKEN, apiBaseUrl: "https://stage-participant.invalid/api/v10", maxRetries: 3,
    sleep: async () => assert.fail("Stage participant mutations must not retry"),
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.hostname, "stage-participant.invalid")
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
          { color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, flags: 0, hoist: false, mentionable: false, icon: null, unicode_emoji: null, id: GUILD, managed: false, name: "@everyone", position: 0, permissions: "0" },
          { color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, flags: 0, hoist: false, mentionable: false, icon: null, unicode_emoji: null, id: BOT_ROLE, managed: false, name: PROFILE, position: 10, permissions: (P.VIEW_CHANNEL | P.CONNECT | (permissionDenied ? 0n : P.MUTE_MEMBERS)).toString() },
          { color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, flags: 0, hoist: false, mentionable: false, icon: null, unicode_emoji: null, id: TARGET_ROLE, managed: false, name: PROFILE, position: 1, permissions: "0" },
        ])
      }
      if (path === `/guilds/${GUILD}/members/${BOT}` && method === "GET") { fresh("actor"); return json(member(BOT)) }
      if (path === `/guilds/${GUILD}/members/${TARGET}` && method === "GET") { fresh("target"); return json(member(TARGET)) }
      if (path === `/channels/${STAGE}` || path === `/channels/${VOICE}` || path === `/channels/${CATEGORY}`) {
        const channelId = path.slice("/channels/".length)
        fresh(channelId === CATEGORY ? "parent" : "stage")
        return json({ id: channelId, guild_id: GUILD, name: LABEL, type: channelId === CATEGORY ? 4 : channelId === STAGE ? 13 : 2,
          flags: 0, parent_id: channelId === STAGE && options.parent ? CATEGORY : null,
          permission_overwrites: changedParent && channelId === CATEGORY ? [{ id: BOT_ROLE, type: 0, allow: "0", deny: P.CONNECT.toString() }] : [] })
      }
      if (path === `/guilds/${GUILD}/voice-states/${TARGET}` && method === "GET") {
        fresh("voice")
        if (writes > 0 && !legacyVoice) {
          readbacks++
          if (!failedReadbackDelivered && typeof options.failure === "string" && /^readback(400|403|404)$/u.test(options.failure)) {
            failedReadbackDelivered = true
            return json({ code: 50013, message: PROFILE }, Number(options.failure.slice(-3)))
          }
        }
        return json(voiceState())
      }
      if (path === `/guilds/${GUILD}/voice-states/${TARGET}` && method === "PATCH") {
        writes++
        assert.equal(allFresh(), true)
        assert.equal(lastReads, 1)
        assert.equal(new Headers(init?.headers).get("X-Audit-Log-Reason"), null)
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        assert.deepEqual(body, { channel_id: STAGE, suppress: options.requested ?? true })
        bodies.push(body)
        if (typeof options.failure === "number") return json({ code: 50013, message: PROFILE, retry_after: 0.001 }, options.failure)
        if (options.failure === "status200") return json({ suppress: body.suppress })
        if (options.failure === "body204") {
          const response = new Response(null, { status: 204 })
          Object.defineProperty(response, "text", { value: async () => JSON.stringify({ marker: PROFILE }) })
          return response
        }
        suppressed = body.suppress as boolean
        requestTime = suppressed ? null : Object.hasOwn(options, "afterTimestamp") ? options.afterTimestamp! : options.botKind === "bot" ? requestTime === null ? null : EQUIVALENT_TIME : REPORTED_TIME
        return new Response(null, { status: 204 })
      }
      throw new Error("Unexpected synthetic Stage participant route")
    },
  })
  const config = loadFixtureConfig({ token: TOKEN, identity: { applicationId: APP, botId: BOT },
    capabilities: { stageParticipantAudit: true, stageParticipantChanges: !options.disabled, memberVoiceAudit: true, memberVoiceChanges: true },
    scopes: { memberVoiceGuildIds: [GUILD], memberVoiceChannelIds: [STAGE, VOICE] },
    readScope: { guildIds: [GUILD], channelIds: [STAGE, VOICE, CATEGORY] }, storage: { auditFile: logPath } })
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), store)
  const request: StageParticipantChangeRequest = { action: "set-suppressed", guildId: GUILD, channelId: STAGE, userId: TARGET,
    suppressed: options.requested ?? true, auditReason: REASON, operationKey: KEY }
  const service = new ConnectorService({ config, client, activityStore: activity, operationStore: store,
    stageParticipantOptions: { planKey: new Uint8Array(32).fill(17), randomId: () => "stage-participant-integration-activity",
      ...(options.runtimePins ? { expectedApplicationId: OWNER, expectedBotId: TARGET } : {}) },
    writeCoordinator: { run(intent, operation, runOptions) {
      if (options.mutateOnCoordinate) { request.userId = OWNER; request.channelId = VOICE; request.suppressed = !request.suppressed; request.auditReason = PROFILE }
      return coordinator.run(intent, operation, runOptions)
    } },
  })
  return { root, service, request, client, config, disk, store, coordinator, logPath, calls, bodies,
    onLast(callback: () => void) { onLast = callback },
    legacyVoice() { legacyVoice = true },
    counters: () => ({ writes, readbacks, finishes, lastReads, globalCalls }),
    async persisted() {
      const receipt = await disk.get("stage-participant-change", operationKeyHash(KEY))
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

function durablePrivacy(value: unknown): void {
  assert.doesNotMatch(JSON.stringify(value), new RegExp(`${PROFILE}|${SESSION}|${REMAINDER}|${REASON}|${LABEL}|${TOKEN}|${KEY}|${REQUEST_TIME}|${REPORTED_TIME}|requestToSpeak|session|auditReason|username|global_name|nick`))
}

async function assertRestartBlocked(f: Awaited<ReturnType<typeof fixture>>): Promise<void> {
  const disk = new FileOperationStore(join(f.root, "operations"))
  const coordinator = new FileWriteCoordinator(join(f.root, "coordination"), disk, { processAlive: () => false })
  const targets = [writeResourceTarget("member", TARGET), writeGuildCollectionTarget("members", GUILD), writeResourceTarget("channel", STAGE)]
  const claims = await coordinator.list()
  assert.equal(claims.claims.length, 1)
  assert.equal(claims.claims[0]?.targets.length, 3)
  assert.deepEqual(claims.claims[0]?.targets.map(target => JSON.stringify(target)).sort(), targets.map(target => JSON.stringify(target)).sort())
  let callbacks = 0
  for (const [index, target] of targets.entries()) {
    const intent: WriteCoordinationIntent = { kind: target.kind === "channel" ? "stage-instance-change" : "member-role-change", operationKeyHash: operationKeyHash(`${KEY}-${index}`), planDigest: `hmac-sha256:${"a".repeat(64)}`, targets: [target] }
    await assert.rejects(coordinator.run(intent, async () => { callbacks++ }), error => {
      assert.ok(error instanceof Error)
      assert.equal(error.name, "WriteCoordinationQuarantinedError")
      return true
    })
  }
  assert.equal(callbacks, 0)
  f.legacyVoice()
  const restarted = new ConnectorService({ config: f.config, client: f.client, operationStore: disk, activityStore: new JsonlActivityLog(f.logPath), writeCoordinator: coordinator })
  const next = { action: "set-server-mute" as const, enabled: true, guildId: GUILD, userId: TARGET, auditReason: REASON, operationKey: `${KEY}-legacy-voice` }
  const plan = await restarted.planMemberVoiceChange(next)
  await assert.rejects(restarted.executeMemberVoiceChange(next, plan.digest), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.name, "WriteCoordinationQuarantinedError")
    return true
  })
  assert.equal(f.calls.filter(call => call.method !== "GET").length, 1)
  assert.equal(f.counters().writes, 1)
}

test("Stage participant actual client, durable stores and facade suppress with one exact PATCH and private metadata-only readback", async context => {
  const f = await fixture(context, { parent: true, mutateOnCoordinate: true, runtimePins: true })
  const audit = await f.service.getStageParticipant({ guildId: GUILD, channelId: STAGE, userId: TARGET })
  publicPrivacy(audit)
  assert.equal(audit.canChange.allowed, true)
  assert.deepEqual(audit.permission.requiredReadPermissions, ["VIEW_CHANNEL", "CONNECT"])
  const plan = await f.service.planStageParticipantChange(f.request)
  publicPrivacy(plan)
  const result = await f.service.executeStageParticipantChange(f.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.userId, TARGET)
  assert.equal(result.requestedSuppressed, true)
  assert.equal(result.responseMatched, true)
  assert.equal(result.readbackMatched, true)
  assert.equal(result.reviewReasonSentToDiscord, false)
  publicPrivacy(result)
  assert.deepEqual(f.bodies, [{ channel_id: STAGE, suppress: true }])
  assert.deepEqual(f.counters(), { writes: 1, readbacks: 1, finishes: 1, lastReads: 1, globalCalls: 0 })
  assert.equal(f.calls.some(row => row.path.includes(`/voice-states/${BOT}`) || row.path.endsWith("/@me") && row.path.includes("voice-states")), false)
  assert.deepEqual((await f.coordinator.list()).claims, [])
  const persisted = await f.persisted()
  assert.equal(persisted.receipt?.resourceId, TARGET)
  assert.equal(persisted.receipt?.verification, "match")
  const rows = persisted.activityText.trim().split("\n").map(line => JSON.parse(line) as Record<string, unknown>)
  assert.deepEqual(rows.map(row => [row.status, row.requestedSuppressed]), [["pending", true], ["completed", true]])
  durablePrivacy(persisted)
})

test("Stage participant suppression noop remains record-free while human and unknown unsuppression refreshes", async context => {
  const f = await fixture(context, { suppressed: true })
  const plan = await f.service.planStageParticipantChange(f.request)
  assert.equal(plan.status, "already-current")
  const result = await f.service.executeStageParticipantChange(f.request, plan.digest)
  assert.equal(result.status, "already-current")
  assert.equal(result.responseMatched, false)
  assert.equal(result.activityId, null)
  assert.equal(f.counters().writes, 0)
  assert.deepEqual(await f.persisted(), { receipt: undefined, activityText: "" })
  assert.deepEqual((await f.coordinator.list()).claims, [])
  for (const botKind of ["human", "unknown"] as const) {
    const g = await fixture(context, { botKind, requested: false, suppressed: false })
    const reviewed = await g.service.planStageParticipantChange(g.request)
    assert.equal(reviewed.writeRequired, true)
    const completed = await g.service.executeStageParticipantChange(g.request, reviewed.digest)
    assert.equal(completed.status, "completed")
    assert.equal(completed.postconditionObserved.kindUnverified, botKind === "unknown")
    assert.equal(completed.postconditionObserved.serverAssignedRequestTimeVerified, false)
    assert.equal(g.counters().writes, 1)
    durablePrivacy(await g.persisted())
  }
})

test("Stage participant known-bot preservation and human or unknown timestamp observations follow the explicit matrix", async context => {
  for (const entry of [
    { botKind: "bot", timestamp: REQUEST_TIME, afterTimestamp: EQUIVALENT_TIME },
    { botKind: "bot", timestamp: null, afterTimestamp: null },
    { botKind: "human", timestamp: null, afterTimestamp: REPORTED_TIME },
    { botKind: "unknown", timestamp: null, afterTimestamp: null },
    { botKind: "unknown", timestamp: REQUEST_TIME, afterTimestamp: REPORTED_TIME },
  ] as const) {
    const f = await fixture(context, { ...entry, requested: false, suppressed: true })
    const plan = await f.service.planStageParticipantChange(f.request)
    assert.equal(plan.postcondition.botKind, entry.botKind === "human" ? "non-bot" : entry.botKind)
    const result = await f.service.executeStageParticipantChange(f.request, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.postconditionObserved.serverAssignedRequestTimeVerified, false)
    publicPrivacy(result)
    durablePrivacy(await f.persisted())
  }
  for (const options of [{ botKind: "human" as const, afterTimestamp: null }, { botKind: "bot" as const, timestamp: REQUEST_TIME, failure: "timestamp" as const }]) {
    const f = await fixture(context, { ...options, requested: false, suppressed: true })
    const plan = await f.service.planStageParticipantChange(f.request)
    await assert.rejects(f.service.executeStageParticipantChange(f.request, plan.digest), safeFailure)
    assert.equal((await f.persisted()).receipt?.status, "uncertain")
  }
})

test("Stage participant final refresh rejects authority, membership, topology, session, flags and raw remainder drift before PATCH", async context => {
  for (const pending of ["permission", "identity", "session", "flags", "unknown", "target-pending", "actor-pending", "parent"] as const) {
    const f = await fixture(context, { pending, parent: pending === "parent" })
    const plan = await f.service.planStageParticipantChange(f.request)
    await assert.rejects(f.service.executeStageParticipantChange(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 0, pending)
    assert.equal((await f.persisted()).receipt?.status, "failed", pending)
    durablePrivacy(await f.persisted())
  }
})

test("Stage participant malformed acknowledgement and ambiguous HTTP errors never trigger GET rescue or retry", async context => {
  for (const failure of ["status200", "body204", 408, 429, 503] as const) {
    const f = await fixture(context, { failure })
    const plan = await f.service.planStageParticipantChange(f.request)
    await assert.rejects(f.service.executeStageParticipantChange(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 1)
    assert.equal(f.counters().readbacks, 0)
    const persisted = await f.persisted()
    assert.equal(persisted.receipt?.status, "uncertain")
    assert.equal(persisted.receipt?.resourceId, null)
    durablePrivacy(persisted)
    await assertRestartBlocked(f)
  }
})

test("Stage participant acknowledged PATCH followed by refused or mismatched GET retains exact known target and quarantine", async context => {
  for (const failure of ["readback400", "readback403", "readback404", "session", "flags", "unknown", "tuple"] as const) {
    const f = await fixture(context, { failure })
    const plan = await f.service.planStageParticipantChange(f.request)
    await assert.rejects(f.service.executeStageParticipantChange(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 1)
    assert.equal(f.counters().readbacks, 1)
    const persisted = await f.persisted()
    assert.equal(persisted.receipt?.status, "uncertain")
    assert.equal(persisted.receipt?.resourceId, TARGET)
    durablePrivacy(persisted)
    await assertRestartBlocked(f)
  }
})

test("Stage participant foreign reservation or pending receipt cannot be adopted or finished", async context => {
  for (const receipt of ["returned", "pending", "last"] as const) {
    const f = await fixture(context, { receipt })
    const plan = await f.service.planStageParticipantChange(f.request)
    await assert.rejects(f.service.executeStageParticipantChange(f.request, plan.digest), safeFailure)
    assert.equal(f.counters().writes, 0)
    assert.equal(f.counters().finishes, 0)
    assert.equal((await f.persisted()).receipt?.status, "pending")
    if (receipt === "last") assert.equal(f.counters().lastReads, 1)
    durablePrivacy(await f.persisted())
  }
})

test("Stage participant exact owned pending-audit failure can settle failed without dispatch", async context => {
  const f = await fixture(context, { pendingAuditFailure: true })
  const plan = await f.service.planStageParticipantChange(f.request)
  await assert.rejects(f.service.executeStageParticipantChange(f.request, plan.digest), safeFailure)
  assert.equal(f.counters().writes, 0)
  assert.equal(f.counters().finishes, 1)
  assert.equal((await f.persisted()).receipt?.status, "failed")
  durablePrivacy(await f.persisted())
})

test("Stage participant captures original cancellation and refuses self, missing target pending and disabled change authority", async context => {
  for (const options of [{ missingTargetPending: true }, { disabled: true }]) {
    const f = await fixture(context, options)
    const audit = await f.service.getStageParticipant({ guildId: GUILD, channelId: STAGE, userId: TARGET })
    assert.equal(audit.canChange.allowed, false)
    await assert.rejects(f.service.planStageParticipantChange(f.request), safeFailure)
    assert.equal(f.counters().writes, 0)
  }
  const f = await fixture(context)
  await assert.rejects(f.service.getStageParticipant({ guildId: GUILD, channelId: STAGE, userId: BOT }), safeFailure)
  assert.equal(f.calls.length, 0)
  const plan = await f.service.planStageParticipantChange(f.request)
  const abort = new AbortController()
  const options: { signal?: AbortSignal } = { signal: abort.signal }
  f.onLast(() => { delete options.signal; abort.abort(new Error(REASON)) })
  await assert.rejects(f.service.executeStageParticipantChange(f.request, plan.digest, options), safeFailure)
  assert.equal(f.counters().lastReads, 1)
  assert.equal(f.counters().writes, 0)
  durablePrivacy(await f.persisted())
})

test("Stage participant schema-qualified optional observations stay explicit and unchanged across readback", async context => {
  for (const optionalObservations of ["omitted", "null"] as const) {
    const f = await fixture(context, { optionalObservations })
    const audit = await f.service.getStageParticipant({ guildId: GUILD, channelId: STAGE, userId: TARGET })
    assert.deepEqual(audit.state.guild, { state: optionalObservations })
    assert.deepEqual(audit.state.flags.selfStream, { state: optionalObservations })
    publicPrivacy(audit)
    const plan = await f.service.planStageParticipantChange(f.request)
    const result = await f.service.executeStageParticipantChange(f.request, plan.digest)
    assert.equal(result.status, "completed")
    assert.deepEqual(result.observed.guild, audit.state.guild)
    assert.deepEqual(result.observed.flags.selfStream, audit.state.flags.selfStream)
    durablePrivacy(await f.persisted())
  }
  const f = await fixture(context, { suppressed: true, timestamp: REQUEST_TIME })
  const plan = await f.service.planStageParticipantChange(f.request)
  assert.equal(plan.writeRequired, true)
  const result = await f.service.executeStageParticipantChange(f.request, plan.digest)
  assert.equal(result.observed.requestToSpeakTimestamp.state, "null")
  assert.equal(f.counters().writes, 1)
})

test("Stage participant closed facade requests, original aborted signals and invalid digests execute no callbacks", async context => {
  const f = await fixture(context)
  let callbacks = 0
  const hostile = { ...f.request }
  Object.defineProperty(hostile, "suppressed", { enumerable: true, get() { callbacks++; return true } })
  await assert.rejects(f.service.planStageParticipantChange(hostile), safeFailure)
  const proxy = new Proxy({ ...f.request }, { ownKeys() { callbacks++; return [] }, getPrototypeOf() { callbacks++; return Object.prototype } })
  await assert.rejects(f.service.planStageParticipantChange(proxy), safeFailure)
  const controller = new AbortController()
  controller.abort(new Error(REASON))
  await assert.rejects(f.service.planStageParticipantChange(f.request, { signal: controller.signal }), safeFailure)
  const coercible = { toString() { callbacks++; return `hmac-sha256:${"a".repeat(64)}` } }
  await assert.rejects(f.service.executeStageParticipantChange(f.request, coercible as unknown as string), safeFailure)
  assert.equal(callbacks, 0)
  assert.equal(f.calls.length, 0)
  assert.equal(f.counters().globalCalls, 0)
  assert.deepEqual(await f.persisted(), { receipt: undefined, activityText: "" })
})

test("Stage participant definitive preack rejection settles only its exact owned receipt and releases claims", async context => {
  const f = await fixture(context, { failure: 403 })
  const plan = await f.service.planStageParticipantChange(f.request)
  await assert.rejects(f.service.executeStageParticipantChange(f.request, plan.digest), safeFailure)
  assert.equal(f.counters().writes, 1)
  assert.equal(f.counters().readbacks, 0)
  const persisted = await f.persisted()
  assert.equal(persisted.receipt?.status, "failed")
  assert.equal(persisted.receipt?.resourceId, null)
  assert.deepEqual((await f.coordinator.list()).claims, [])
  durablePrivacy(persisted)
})
