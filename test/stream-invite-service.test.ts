import assert from "node:assert/strict"
import { chmod, mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import type { ActivityEntry, ActivityStore } from "../src/activity-log.js"
import { EventInviteService } from "../src/event-invite-service.js"
import { InviteService, normalizeInviteCreationRequest } from "../src/invite-service.js"
import type { OperationReceipt, OperationStore } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { DEFAULT_PRIVATE_CAPABILITY_FILE_SYSTEM } from "../src/private-capability-file.js"
import { SelectedInviteService, normalizeSelectedInviteCreationRequest, normalizeStreamInviteCreationRequest, streamInviteCapabilityByteBound } from "../src/selected-invite-service.js"
import type { SelectedInviteServiceOptions } from "../src/selected-invite-service.js"

const APP = "100", BOT = "200", GUILD = "300", CHANNEL = "400", SUBJECT = "500", BOT_ROLE = "600", GRANT = "700", RECIPIENT = "800"
const CODE = "private-stream-capability", SESSION = "private-session-marker"
const CREATED = "2026-11-17T00:00:00.000Z", EXPIRES = "2026-11-17T01:00:00.000Z"
const request = (outputFile: string) => ({ acceptance: { kind: "bearer" as const }, acknowledgeBearerCapability: true as const, auditReason: "Reviewed stream exposure", channelId: CHANNEL, guildId: GUILD, maxAgeSeconds: 3600, maxUses: 1, operationKey: "stream-invite-operation-0001", outputFile, roleAssignment: { kind: "none" as const }, temporaryMembership: false, specialTarget: { kind: "stream" as const, userId: SUBJECT, acknowledgeStreamExposure: true as const } })

async function fixture(t: test.TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-stream-invite-")))
  await chmod(root, 0o700)
  t.after(() => rm(root, { recursive: true, force: true }))
  let receipt: OperationReceipt | undefined
  const entries: ActivityEntry[] = [], calls: string[] = []
  const state = {
    voice: { guild_id: GUILD, user_id: SUBJECT, channel_id: CHANNEL, session_id: SESSION, self_stream: true, deaf: false, mute: false, self_deaf: false, self_mute: false, self_video: false, suppress: false, request_to_speak_timestamp: null as string | null, member: { user: { id: SUBJECT, username: "private profile" } } },
    channel: { id: CHANNEL, guild_id: GUILD, type: 2, flags: 0, name: "private voice", position: 0, parent_id: null, permission_overwrites: [] as { id: string; type: number; allow: string; deny: string }[] },
    roles: [{ id: GUILD, managed: false, name: "@everyone", permissions: "0", position: 0 }, { id: BOT_ROLE, managed: false, name: "bot", permissions: (P.VIEW_CHANNEL | P.CONNECT | P.CREATE_INSTANT_INVITE | P.MANAGE_GUILD | P.MANAGE_ROLES).toString(), position: 10 }, { id: GRANT, managed: false, name: "grant", permissions: P.VIEW_CHANNEL.toString(), position: 2 }],
    created: { type: 0, code: CODE, guild_id: GUILD, guild: { id: GUILD }, channel: { id: CHANNEL, type: 2, guild_id: GUILD }, inviter: { id: BOT }, max_age: 3600, max_uses: 1, temporary: false, uses: 0, flags: 0, roles: [] as { id: string }[], created_at: CREATED, expires_at: EXPIRES, target_type: 1, target_user: { id: SUBJECT, username: "private target profile" } },
    queryPatch: {} as Record<string, unknown>, inventoryPatch: {} as Record<string, unknown>,
    allowed: true, finishCount: 0, voiceCount: 0, jobCount: 0, createError: undefined as unknown,
    appendHook: undefined as undefined | ((entry: ActivityEntry) => void | Promise<void>), getHook: undefined as undefined | (() => void | Promise<void>),
    voiceHook: undefined as undefined | ((count: number) => void), queryHook: undefined as undefined | (() => void),
  }
  const store: OperationStore = { async get() { await state.getHook?.(); return receipt }, async reserve(value) { if (receipt) return { created: false, receipt }; receipt = structuredClone(value); return { created: true, receipt } }, async finish(value) { state.finishCount++; receipt = structuredClone(value) } }
  const activityStore: ActivityStore = { async append(entry) { await state.appendHook?.(entry); entries.push(entry) }, async list() { return { entries, file: "/memory", skippedLines: 0 } } }
  const client = {
    async getCurrentApplication() { calls.push("application"); return { id: APP, bot: { id: BOT, username: "bot" }, name: "app", description: "" } },
    async getCurrentUser() { calls.push("bot"); return { id: BOT, bot: true, username: "bot" } },
    async getGuild() { calls.push("guild"); return { id: GUILD, owner_id: "900", name: "guild" } },
    async getGuildMember() { calls.push("member"); return { user: { id: BOT, bot: true, username: "bot" }, roles: [BOT_ROLE], pending: false, communication_disabled_until: null } },
    async getGuildRoles() { calls.push("roles"); return state.roles }, async getGuildChannels() { calls.push("channels"); return [state.channel] },
    async getInviteTargetVoiceState() { calls.push("voice"); state.voiceCount++; state.voiceHook?.(state.voiceCount); return state.voice },
    async createChannelSpecialInvite(_channel: string, input: unknown) { calls.push("POST"); assert.deepEqual((input as any).specialTarget, { kind: "stream", userId: SUBJECT }); if (state.createError) throw state.createError; return state.created },
    async getSpecialInvite() { calls.push("query"); const result = { ...state.created, ...state.queryPatch }; state.queryHook?.(); return result },
    async getEventInviteTargetUsersJobStatus() { state.jobCount++; return { status: 2 as const, totalUsers: 1, processedUsers: 1, completedAt: CREATED, createdAt: CREATED, errorPresent: false, unknownFieldCount: 0 } },
    async getEventInviteTargetUserIds() { return [RECIPIENT] }, async listGuildEventInvites() { calls.push("inventory"); return [{ ...state.created, ...state.inventoryPatch }] },
  }
  const policy = { assertGuildInviteAuditable() {}, assertGuildInviteCreatable() {}, assertGuildInviteDeletable() {}, assertInviteRoleAssignmentAllowed() {}, assertStreamInviteCreationAllowed() { if (!state.allowed) throw new Error("private policy") }, assertEventInviteCreationAllowed() { throw new Error("event authority must not run") } }
  const layoutSource = { layoutEnabled: true, getChannelLayout() { return { channels: [{ channelId: CHANNEL, obfuscated: false, parentChannelId: null, position: 0, type: state.channel.type }], complete: true, guildId: GUILD, reason: null, revision: 1, schemaVersion: 1, state: "ready" as const, updatedAt: CREATED } }, getChannelLayoutStatus() { throw new Error("unused") }, subscribeChannelLayouts() { return () => {} } }
  const options: SelectedInviteServiceOptions = { client, policy, activityStore, operationStore: store, capabilityRoots: [root], layoutSource, expectedApplicationId: APP, expectedBotId: BOT, planKey: new Uint8Array(32).fill(7), clock: () => new Date(CREATED), randomId: () => "stream-activity", sleep: async () => {} }
  return { root, options, client, policy, service: new SelectedInviteService(options), state, calls, entries, store, request: request(join(root, "invite.json")), receipt: () => receipt, setReceipt(value: OperationReceipt | undefined) { receipt = value } }
}

test("stream selected engine retains every acceptance and persistent-role combination with private v5 delivery", async t => {
  for (const exact of [false, true]) for (const grant of [false, true]) {
    const f = await fixture(t), selected = { ...f.request, acceptance: exact ? { kind: "exact-users" as const, userIds: [RECIPIENT] } : f.request.acceptance, roleAssignment: grant ? { kind: "grant" as const, acknowledgePersistentGrants: true as const, roleIds: [GRANT] } : f.request.roleAssignment }
    f.state.created.roles = grant ? [{ id: GRANT }] : []
    const plan = await f.service.plan(APP, BOT, selected)
    assert.equal(plan.delivery.format, "discord-invite-capability.v5")
    assert.equal(plan.streamProof.access.connect, true); assert.equal(plan.streamProof.voice.uninterruptedStreamVerified, false)
    assert.equal(Object.hasOwn(plan, "eventProof"), false)
    const result = await f.service.execute(APP, BOT, selected, plan.digest)
    assert.equal(result.status, "completed"); assert.equal(result.streamProof.voiceReadbackMatched, true)
    assert.deepEqual(result.specialTarget, selected.specialTarget)
    assert.equal(f.calls.filter(call => call === "POST").length, 1); assert.equal(f.state.jobCount, exact ? 1 : 0)
    assert.ok(f.state.voiceCount >= 5)
    const content = await readFile(selected.outputFile, "utf8"), capability = JSON.parse(content)
    assert.equal(capability.schemaVersion, 5); assert.equal(capability.url, `https://discord.gg/${CODE}`)
    assert.deepEqual(capability.specialTarget, selected.specialTarget)
    assert.doesNotMatch(content, /session_id|self_stream|private-session|private profile|private target profile|eventAssociation/)
    assert.doesNotMatch(JSON.stringify([result, f.entries, f.receipt()]), /private-stream-capability|private-session|private profile|Reviewed stream exposure/)
    assert.equal((f.entries[0] as any).streamTargetUserId, SUBJECT)
  }
})

test("stream selected request refuses mixed invalid inherited and raw hash selectors before any dependency", async t => {
  const f = await fixture(t); let callbacks = 0
  for (const bad of [{ ...f.request, specialTarget: undefined }, { ...f.request, eventAssociation: undefined }, Object.create(f.request), new Proxy(f.request, { ownKeys() { callbacks++; return [] } }), { ...f.request, operationKeyHash: "forged" }, { ...f.request, specialTarget: { kind: "stream", userId: SUBJECT } }, { ...f.request, specialTarget: Object.defineProperty({}, "kind", { enumerable: true, get() { callbacks++; return "stream" } }) }]) {
    assert.throws(() => normalizeSelectedInviteCreationRequest(bad)); assert.throws(() => normalizeStreamInviteCreationRequest(bad))
  }
  assert.throws(() => normalizeInviteCreationRequest(f.request)); assert.equal(callbacks, 0); assert.deepEqual(f.calls, [])
})

test("stream selected engine refuses incomplete channel voice permission and pin evidence", async t => {
  for (const kind of ["stream", "channel", "type", "obfuscated", "connect", "session", "pin", "method", "scope"] as const) {
    const f = await fixture(t)
    if (kind === "stream") f.state.voice.self_stream = false
    if (kind === "channel") f.state.voice.channel_id = "401"
    if (kind === "type") f.state.channel.type = 13
    if (kind === "obfuscated") f.state.channel.flags = 1 << 17
    if (kind === "connect") f.state.roles[1]!.permissions = (P.VIEW_CHANNEL | P.CREATE_INSTANT_INVITE).toString()
    if (kind === "session") f.state.voice.session_id = ""
    if (kind === "pin") f.options.expectedBotId = "201"
    if (kind === "method") Object.assign(f.client, { getInviteTargetVoiceState: undefined })
    if (kind === "scope") f.state.allowed = false
    const service = new SelectedInviteService(f.options)
    await assert.rejects(service.plan(APP, BOT, f.request)); assert.ok(!f.calls.includes("POST"))
  }
})

test("stream selected snapshot is copied and drift at each pending file and final review blocks custody", async t => {
  for (const review of [2, 3, 4, 5]) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    f.state.voiceHook = count => { if (count === review) f.state.voice.session_id += "-reconnected" }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => { if (review === 5) { assert.equal(error.result.status, "uncertain"); assert.equal(error.result.capabilityFileWritten, false) } return true })
    assert.equal(f.calls.filter(call => call === "POST").length, review === 5 ? 1 : 0)
    await assert.rejects(readFile(f.request.outputFile))
  }
})

test("stream selected strict POST target contradictions cannot be rescued and preserve only known reference", async t => {
  for (const patch of [{ target_type: 2 }, { target_user: { id: "501" } }, { target_user: undefined }, { target_application: { id: "999" } }, { target_user_id: "999" }, { target_channel_id: "999" }, { target_message_id: "999" }, { max_age: 0 }]) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    Object.assign(f.state.created, patch)
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => { assert.equal(error.result.status, "uncertain"); assert.equal(error.result.capabilityFileWritten, false); if (!Object.values(patch).includes(undefined)) assert.match(error.result.inviteRef, /^iref_hmac_sha256_/); assert.doesNotMatch(JSON.stringify(error), /private-stream-capability|private-session/); return true })
    assert.equal(f.calls.filter(call => call === "POST").length, 1); assert.ok(!f.calls.includes("query"))
  }
})

test("stream selected independent target optional metadata and role inventory never infer a missing match", async t => {
  for (const patch of [{ target_type: 2 }, { target_user: null }, { target_application_id: "999" }, { created_at: "2026-11-17T00:00:00.000000001Z" }, { channel: { id: CHANNEL, type: 13 } }, { expires_at: "2026-11-17T01:00:00.000000001Z" }]) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request); f.state.queryPatch = patch
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => { assert.equal(error.result.status, "uncertain"); return true })
    assert.equal(f.calls.filter(call => call === "POST").length, 1)
  }
  const f = await fixture(t), selected = { ...f.request, roleAssignment: { kind: "grant" as const, acknowledgePersistentGrants: true as const, roleIds: [GRANT] } }
  f.state.created.roles = [{ id: GRANT }]
  const original = f.client.getSpecialInvite
  f.client.getSpecialInvite = async () => { const value: any = await original(); delete value.roles; return value }
  f.state.inventoryPatch = { target_user: { id: "501" } }
  const plan = await f.service.plan(APP, BOT, selected)
  await assert.rejects(f.service.execute(APP, BOT, selected, plan.digest)); assert.ok(f.calls.includes("inventory"))
})

test("stream selected accepts equivalent lossless timestamps and ignores incidental profile changes", async t => {
  const f = await fixture(t), selected = { ...f.request, acceptance: { kind: "exact-users" as const, userIds: [RECIPIENT] } }
  f.state.voice.request_to_speak_timestamp = "2026-11-17T00:00:00.000000001Z"
  const plan = await f.service.plan(APP, BOT, selected)
  f.state.voice.request_to_speak_timestamp = "2026-11-17T01:00:00.000000001+01:00"
  f.state.voice.member.user.username = "changed profile"
  f.state.inventoryPatch = { created_at: "2026-11-17T01:00:00.000000000+01:00", expires_at: "2026-11-17T02:00:00.000000000+01:00" }
  assert.equal((await f.service.execute(APP, BOT, selected, plan.digest)).status, "completed")
})

test("stream selected pending file and LAST changes cannot dispatch or settle foreign ownership", async t => {
  for (const kind of ["pending", "file", "LAST", "finish"] as const) {
    const f = await fixture(t)
    if (kind === "file") {
      const open = DEFAULT_PRIVATE_CAPABILITY_FILE_SYSTEM.open
      f.options.privateFileSystem = { ...DEFAULT_PRIVATE_CAPABILITY_FILE_SYSTEM, async open(...args) { const handle = await open(...args); f.state.allowed = false; return handle } }
    }
    const service = new SelectedInviteService(f.options), plan = await service.plan(APP, BOT, f.request)
    if (kind === "pending") f.state.appendHook = entry => { if (entry.status === "pending") { f.state.allowed = false; f.setReceipt({ ...f.receipt()!, activityId: "foreign" }) } }
    if (kind === "LAST") { let reads = 0; f.state.getHook = () => { if (f.receipt()?.status === "pending" && ++reads === 3) f.setReceipt({ ...f.receipt()!, activityId: "foreign" }) } }
    if (kind === "finish") { const finish = f.store.finish.bind(f.store); Object.defineProperty(f.store, "finish", { get() { if (f.receipt()?.status === "pending") f.setReceipt({ ...f.receipt()!, activityId: "foreign" }); return finish } }) }
    await assert.rejects(service.execute(APP, BOT, f.request, plan.digest))
    assert.equal(f.calls.filter(call => call === "POST").length, kind === "finish" ? 1 : 0)
    if (kind !== "file") assert.equal(f.state.finishCount, 0)
  }
})

test("stream selected LAST native cancellation never prints hostile reason or dispatches", async t => {
  const f = await fixture(t), control = new AbortController(), plan = await f.service.plan(APP, BOT, f.request)
  let reads = 0, callbacks = 0
  f.state.getHook = () => { if (f.receipt()?.status === "pending" && ++reads === 3) control.abort(new Proxy({}, { get() { callbacks++; return "private reason" } })) }
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest, { signal: control.signal }))
  assert.equal(callbacks, 0); assert.ok(!f.calls.includes("POST"))
})

test("selected stream uncertainty quarantines event and ordinary same-channel creation", async t => {
  const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
  f.state.created.target_type = 2
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest))
  const event = new EventInviteService({ ...f.options, policy: { ...f.policy, assertEventInviteCreationAllowed() {} } })
  const { specialTarget: ignored, ...ordinary } = f.request; void ignored
  const selected = { ...ordinary, operationKey: "event-next-operation", outputFile: join(f.root, "event.json"), eventAssociation: { scheduledEventId: "900", acknowledgeEventExposure: true as const } }
  await assert.rejects(event.execute(APP, BOT, selected, plan.digest), (error: any) => error.result?.status === "blocked-prior-uncertain")
  const unavailable = async (): Promise<never> => { throw new Error("unavailable") }
  const ordinaryService = new InviteService({ ...f.options, client: { ...f.client, createChannelInvite: unavailable, deleteInvite: unavailable, getGuildVanityUrl: unavailable, getInvite: unavailable, getInviteTargetUserIds: unavailable, getInviteTargetUsersJobStatus: unavailable, listGuildInvites: unavailable } })
  await assert.rejects(ordinaryService.executeCreation(APP, BOT, { ...ordinary, operationKey: "ordinary-next-operation", outputFile: join(f.root, "ordinary.json") }, plan.digest), (error: any) => error.result?.status === "blocked-prior-uncertain")
  assert.equal(f.calls.filter(call => call === "POST").length, 1)
})

test("stream selected maximum canonical role and acceptance envelope fits closed private budget", () => {
  const ids = Array.from({ length: 250 }, (_, i) => (18_446_744_073_709_551_000n + BigInt(i)).toString())
  const selected = { ...request("/private/invite.json"), acceptance: { kind: "exact-users" as const, userIds: ids.slice(0, 100) }, roleAssignment: { kind: "grant" as const, acknowledgePersistentGrants: true as const, roleIds: ids }, maxAgeSeconds: 604800, maxUses: 100 }
  const bound = streamInviteCapabilityByteBound(selected)
  assert.ok(bound > 4096); assert.ok(bound <= 16384)
})

test("event compatibility wrapper keeps promise rejection and refuses stream selection at runtime", async t => {
  const f = await fixture(t), service = new EventInviteService({ ...f.options, policy: { ...f.policy, assertEventInviteCreationAllowed() {} } })
  const pending = service.plan(APP, BOT, f.request as never)
  await assert.rejects(pending)
  assert.deepEqual(f.calls, [])
  assert.throws(() => service.execute(APP, BOT, f.request as never, "hmac-sha256:" + "1".repeat(64)))
})

test("stream selected definite failures and acknowledged readback failures use stream diagnostics without retry", async t => {
  const { DiscordApiError } = await import("../src/errors.js")
  for (const kind of ["403", "408", "429", "500", "postack403", "stopped"] as const) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    const error = new DiscordApiError({ message: "private-error-profile-code", status: kind === "postack403" ? 403 : kind === "stopped" ? 500 : Number(kind), method: "PATCH", route: "/private" })
    if (kind === "postack403") f.client.getSpecialInvite = async () => { throw error }
    else if (kind === "stopped") f.state.queryHook = () => { f.state.voice.self_stream = false }
    else f.state.createError = error
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (caught: any) => {
      assert.equal(caught.result.status, kind === "403" ? "failed" : "uncertain")
      assert.equal(caught.result.error, "stream-invite-evidence-unavailable")
      assert.match(caught.message, /stream invite/)
      assert.doesNotMatch(JSON.stringify(caught), /private-error|event-invite|private-stream-capability|private-session/)
      return true
    })
    assert.equal(f.calls.filter(call => call === "POST").length, 1)
    await assert.rejects(readFile(f.request.outputFile))
  }
})

test("stream selected terminal receipt and audit qualifications retain already completed private delivery", async t => {
  for (const kind of ["finish", "audit"] as const) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request), finish = f.store.finish.bind(f.store)
    f.store.finish = async value => { if (kind === "finish" && value.status === "completed") throw new Error("private terminal"); await finish(value) }
    f.state.appendHook = entry => { if (kind === "audit" && entry.status === "completed") throw new Error("private terminal") }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (caught: any) => {
      assert.equal(caught.result.status, kind === "finish" ? "completed-operation-record-failed" : "completed-audit-failed")
      assert.equal(caught.result.capabilityFileWritten, true)
      assert.equal(caught.result.error, "stream-invite-record-unavailable")
      assert.doesNotMatch(JSON.stringify(caught), /private terminal|private-session|event-invite/)
      return true
    })
    assert.equal(JSON.parse(await readFile(f.request.outputFile, "utf8")).specialTarget.userId, SUBJECT)
    assert.equal(f.calls.filter(call => call === "POST").length, 1)
  }
})

test("stream selected public validation and pin failures never identify the event workflow", async t => {
  const f = await fixture(t)
  assert.throws(() => normalizeStreamInviteCreationRequest({ ...f.request, guildId: "0300" }), (error: any) => { assert.match(error.message, /stream invite/); assert.doesNotMatch(error.message, /event/); return true })
  const control = new AbortController(); control.abort("private cancellation")
  await assert.rejects(f.service.plan(APP, BOT, f.request, { signal: control.signal }), (error: any) => { assert.match(error.message, /stream invite/); assert.doesNotMatch(error.message, /event|private cancellation/); return true })
  assert.throws(() => f.service.execute(APP, "201", f.request, "hmac-sha256:" + "1".repeat(64)), (error: any) => { assert.match(error.message, /stream invite/); assert.doesNotMatch(error.message, /event/); return true })
  assert.deepEqual(f.calls, [])
})

test("stream selected authority retains future role and overwrite bits without inventing known permission", async t => {
  const future = 1n << 100n
  for (const source of ["role", "overwrite"] as const) {
    const f = await fixture(t)
    if (source === "role") f.state.roles[1]!.permissions = (BigInt(f.state.roles[1]!.permissions) | future).toString()
    else f.state.channel.permission_overwrites = [{ id: BOT_ROLE, type: 0, allow: future.toString(), deny: "0" }]
    const plan = await f.service.plan(APP, BOT, f.request)
    assert.equal(plan.streamProof.access.unknownPermissionBits, future.toString())
    assert.equal(BigInt(plan.streamProof.access.effectivePermissions) & future, future)
    assert.equal((await f.service.execute(APP, BOT, f.request, plan.digest)).status, "completed")
    const denied = await fixture(t)
    denied.state.roles[1]!.permissions = (P.VIEW_CHANNEL | P.CREATE_INSTANT_INVITE | future).toString()
    await assert.rejects(denied.service.plan(APP, BOT, denied.request))
    assert.ok(!denied.calls.includes("POST"))
  }
})

test("stream selected future-mask support retains selected-role and selected-overwrite unknown-bit refusals", async t => {
  const future = 1n << 100n
  for (const source of ["role", "overwrite"] as const) {
    const f = await fixture(t)
    if (source === "role") f.state.roles[2]!.permissions = (P.VIEW_CHANNEL | future).toString()
    else f.state.channel.permission_overwrites = [{ id: GRANT, type: 0, allow: future.toString(), deny: "0" }]
    const selected = { ...f.request, roleAssignment: { kind: "grant" as const, acknowledgePersistentGrants: true as const, roleIds: [GRANT] } }
    await assert.rejects(f.service.plan(APP, BOT, selected))
    assert.ok(!f.calls.includes("POST"))
  }
})

test("event compatibility retains its original uint64 authority-mask validation", async t => {
  const future = 1n << 100n
  for (const source of ["role", "overwrite"] as const) {
    const f = await fixture(t)
    f.state.roles[0]!.permissions = P.VIEW_CHANNEL.toString()
    let eventReads = 0
    const service = new EventInviteService({ ...f.options, policy: { ...f.policy, assertEventInviteCreationAllowed() {} }, client: {
      ...f.client,
      async getScheduledEventForInvite() { eventReads++; return { id: "900", guild_id: GUILD, channel_id: CHANNEL, name: "event", description: null, creator_id: null, image: null, scheduled_start_time: CREATED, scheduled_end_time: null, status: 1, entity_type: 2, entity_id: null, privacy_level: 2, recurrence_rule: null, guild_scheduled_event_exceptions: [], entity_metadata: null } },
      async createChannelEventInvite() { throw new Error("Unexpected event POST") }, async getEventInvite() { throw new Error("Unexpected event query") },
    } })
    const { specialTarget: ignored, ...base } = f.request; void ignored
    const selected = { ...base, eventAssociation: { scheduledEventId: "900", acknowledgeEventExposure: true as const } }
    await service.plan(APP, BOT, selected)
    assert.equal(eventReads, 1)
    if (source === "role") f.state.roles[1]!.permissions = (BigInt(f.state.roles[1]!.permissions) | future).toString()
    else f.state.channel.permission_overwrites = [{ id: BOT_ROLE, type: 0, allow: future.toString(), deny: "0" }]
    await assert.rejects(service.plan(APP, BOT, selected))
    assert.equal(eventReads, 1)
    assert.ok(!f.calls.includes("POST"))
  }
})
