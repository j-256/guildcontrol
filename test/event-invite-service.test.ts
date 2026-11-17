import assert from "node:assert/strict"
import { chmod, mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import type { OperationReceipt, OperationStore } from "../src/operation-store.js"
import type { ActivityEntry, ActivityStore } from "../src/activity-log.js"
import { EventInviteService, normalizeEventInviteCreationRequest, eventInviteCapabilityByteBound } from "../src/event-invite-service.js"
import type { DiscordChannel } from "../src/types.js"
import type { EventInviteServiceOptions } from "../src/event-invite-service.js"
import { normalizeInviteCreationRequest } from "../src/invite-service.js"

const APP = "100", BOT = "200", GUILD = "300", CHANNEL = "400", EVENT = "500", BOT_ROLE = "600", GRANT = "700"
const CODE = "private-created-invite"
const createdAt = "2026-11-17T00:00:00.000Z", expiresAt = "2026-11-17T01:00:00.000Z"
function nativeEvent() {
  return { id: EVENT, guild_id: GUILD, channel_id: CHANNEL, name: "private event", description: null, creator_id: null, image: null, scheduled_start_time: createdAt, scheduled_end_time: null, status: 1, entity_type: 1, entity_id: null, privacy_level: 2, recurrence_rule: null, guild_scheduled_event_exceptions: [], entity_metadata: null }
}
function request(outputFile: string) {
  return { acceptance: { kind: "bearer" as const }, acknowledgeBearerCapability: true as const, auditReason: "Reviewed event access", channelId: CHANNEL, guildId: GUILD, maxAgeSeconds: 3600, maxUses: 1, operationKey: "event-invite-operation-0001", outputFile, roleAssignment: { kind: "none" as const }, temporaryMembership: false, eventAssociation: { scheduledEventId: EVENT, acknowledgeEventExposure: true as const } }
}
async function fixture(t: test.TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-event-invite-")))
  await chmod(root, 0o700)
  t.after(() => rm(root, { recursive: true, force: true }))
  const entries: ActivityEntry[] = [], calls: string[] = []
  let stored: OperationReceipt | undefined
  const state = {
    event: nativeEvent(), member: { user: { id: BOT, bot: true, username: "connector" }, roles: [BOT_ROLE], pending: false, communication_disabled_until: null },
    channel: { id: CHANNEL, guild_id: GUILD, type: 13, flags: 0, name: "stage", position: 0, parent_id: null, permission_overwrites: [] as { id: string; type: number; allow: string; deny: string }[] },
    extraChannels: [] as DiscordChannel[],
    roles: [{ id: GUILD, managed: false, name: "@everyone", permissions: P.VIEW_CHANNEL.toString(), position: 0 }, { id: BOT_ROLE, managed: false, name: "connector", permissions: (P.VIEW_CHANNEL | P.CREATE_INSTANT_INVITE | P.MANAGE_GUILD | P.MANAGE_ROLES).toString(), position: 10 }, { id: GRANT, managed: false, name: "grant", permissions: P.VIEW_CHANNEL.toString(), position: 2 }],
    created: { type: 0, code: CODE, guild_id: GUILD, guild: { id: GUILD }, channel: { id: CHANNEL }, inviter: { id: BOT }, max_age: 3600, max_uses: 1, temporary: false, uses: 0, flags: 0, roles: [] as { id: string }[], created_at: createdAt, expires_at: expiresAt },
    createError: undefined as unknown, queryError: undefined as unknown,
    appendHook: undefined as undefined | ((entry: ActivityEntry) => void | Promise<void>),
    getHook: undefined as undefined | (() => void | Promise<void>),
    finishCount: 0, jobCount: 0, allowed: true,
  }
  const store: OperationStore = {
    async get() { await state.getHook?.(); return stored },
    async reserve(receipt) { if (stored) return { created: false, receipt: stored }; stored = structuredClone(receipt); return { created: true, receipt: stored } },
    async finish(receipt) { state.finishCount++; stored = structuredClone(receipt) },
  }
  const activityStore: ActivityStore = { async append(entry) { await state.appendHook?.(entry); entries.push(entry) }, async list() { return { entries, file: "/memory", skippedLines: 0 } } }
  const client = {
    async getCurrentApplication() { calls.push("application"); return { id: APP, bot: { id: BOT, username: "connector" }, name: "app", description: "" } },
    async getCurrentUser() { calls.push("user"); return { id: BOT, bot: true, username: "connector" } },
    async getGuild() { calls.push("guild"); return { id: GUILD, owner_id: "900", name: "guild" } },
    async getGuildMember() { calls.push("member"); return state.member },
    async getGuildRoles() { calls.push("roles"); return state.roles },
    async getGuildChannels() { calls.push("channels"); return [state.channel, ...state.extraChannels] },
    async getScheduledEventForInvite() { calls.push("event"); return state.event },
    async createChannelEventInvite() { calls.push("POST"); if (state.createError) throw state.createError; return state.created },
    async getEventInvite() { calls.push("query"); if (state.queryError) throw state.queryError; const { entity_metadata: ignored, ...expansion } = state.event; void ignored; return { ...state.created, guild_scheduled_event: expansion } },
    async getEventInviteTargetUsersJobStatus() { state.jobCount++; return { status: 2 as const, totalUsers: 1, processedUsers: 1, completedAt: createdAt, createdAt, errorPresent: false, unknownFieldCount: 0 } },
    async getEventInviteTargetUserIds() { return ["800"] },
    async listGuildEventInvites() { return [state.created] },
  }
  const policy = { assertGuildInviteAuditable() {}, assertGuildInviteCreatable() {}, assertGuildInviteDeletable() {}, assertInviteRoleAssignmentAllowed() {}, assertEventInviteCreationAllowed() { if (!state.allowed) throw new Error("private policy") } }
  const layoutSource = {
    layoutEnabled: true,
    getChannelLayout() { return { channels: [state.channel, ...state.extraChannels].map(row => ({ channelId: row.id, obfuscated: false, parentChannelId: row.parent_id ?? null, position: row.position ?? 0, type: row.type })), complete: true, guildId: GUILD, reason: null, revision: 1, schemaVersion: 1, state: "ready" as const, updatedAt: createdAt } },
    getChannelLayoutStatus() { throw new Error("unused") }, subscribeChannelLayouts() { return () => {} },
  }
  const options: EventInviteServiceOptions = { client, policy, activityStore, operationStore: store, capabilityRoots: [root], layoutSource, expectedApplicationId: APP, expectedBotId: BOT, planKey: new Uint8Array(32).fill(7), clock: () => new Date(createdAt), randomId: () => "event-invite-activity", sleep: async () => {} }
  const service = new EventInviteService(options)
  return { service, options, state, calls, entries, store, request: request(join(root, "invite.json")), receipt: () => stored, setReceipt: (r: OperationReceipt | undefined) => { stored = r } }
}

test("event invite sends one ordinary invite and delivers event URL only through owned private file", async (t) => {
  const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
  assert.equal(plan.delivery.format, "discord-invite-capability.v4")
  assert.equal(plan.eventAssociation?.scheduledEventId, EVENT)
  assert.equal(plan.eventProof?.publicView.basis, "everyone-only")
  const result = await f.service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(result.eventAssociation?.scheduledEventId, EVENT)
  assert.equal(f.calls.filter(x => x === "POST").length, 1)
  assert.ok(f.calls.filter(x => x === "application").length >= 4)
  assert.match(await readFile(f.request.outputFile, "utf8"), /https:\/\/discord.gg\/private-created-invite\?event=500/)
  assert.doesNotMatch(JSON.stringify([result, f.entries, f.receipt()]), /private-created-invite|private event|Reviewed event access/)
})

test("event invite selected caller graphs and legacy routing reject callbacks before reads", async (t) => {
  const f = await fixture(t); let callbacks = 0
  for (const value of [{ ...f.request, eventAssociation: undefined }, Object.create(f.request), new Proxy(f.request, { ownKeys() { callbacks++; return [] } }), { ...f.request, acceptance: Object.defineProperty({}, "kind", { enumerable: true, get() { callbacks++; return "bearer" } }) }]) {
    assert.throws(() => normalizeEventInviteCreationRequest(value))
  }
  assert.throws(() => normalizeInviteCreationRequest(f.request))
  assert.equal(callbacks, 0); assert.deepEqual(f.calls, [])
  const original = structuredClone(f.request), pending = f.service.plan(APP, BOT, f.request)
  f.request.eventAssociation.scheduledEventId = "501"
  assert.equal((await pending).eventAssociation?.scheduledEventId, original.eventAssociation.scheduledEventId)
})

test("event invite refuses private hosted exposure, pin contradictions, incomplete members and stale event", async (t) => {
  for (const kind of ["private", "pending", "timeout", "wrong-pin", "stale"] as const) {
    const f = await fixture(t)
    if (kind === "private") f.state.roles[0]!.permissions = "0"
    if (kind === "pending") f.state.member.pending = true
    if (kind === "timeout") Object.assign(f.state.member, { communication_disabled_until: "2099-01-01T00:00:00Z" })
    if (kind === "wrong-pin") f.options.expectedApplicationId = "101"
    const service = kind === "wrong-pin" ? new EventInviteService(f.options) : f.service
    if (kind === "stale") { const plan = await service.plan(APP, BOT, f.request); f.state.event.name = "changed"; await assert.rejects(service.execute(APP, BOT, f.request, plan.digest)) }
    else await assert.rejects(service.plan(APP, BOT, f.request))
    assert.ok(!f.calls.includes("POST"))
  }
})

test("event invite rechecks pending authority and never finishes foreign reservation", async (t) => {
  for (const foreign of [false, true]) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    f.state.appendHook = entry => { if (entry.status === "pending") { f.state.allowed = false; if (foreign) f.setReceipt({ ...f.receipt()!, activityId: "foreign" }) } }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest))
    assert.ok(!f.calls.includes("POST")); assert.equal(f.state.finishCount, foreign ? 0 : 1)
  }
})

test("event invite strict POST evidence cannot be rescued and acknowledged read failures stay uncertain", async (t) => {
  for (const kind of ["malformed", "postack403", "408", "429"] as const) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    if (kind === "malformed") Object.assign(f.state.created, { max_age: 0 })
    else {
      const { DiscordApiError } = await import("../src/errors.js")
      const error = new DiscordApiError({ message: "private code marker", status: kind === "postack403" ? 403 : Number(kind), method: "PATCH", route: "/private" })
      if (kind === "postack403") f.state.queryError = error; else f.state.createError = error
    }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => { assert.equal(error.result.status, "uncertain"); assert.doesNotMatch(JSON.stringify(error), /private code marker/); return true })
    assert.equal(f.calls.filter(x => x === "POST").length, 1)
    if (kind !== "postack403") assert.ok(!f.calls.includes("query"))
  }
})

test("event invite preserves exact-user and persistent-role combinations with complete inherited safety", async (t) => {
  for (const grant of [false, true]) for (const exact of [false, true]) {
    const f = await fixture(t)
    const selected = { ...f.request,
      acceptance: exact ? { kind: "exact-users" as const, userIds: ["800"] } : { kind: "bearer" as const },
      roleAssignment: grant ? { kind: "grant" as const, roleIds: [GRANT], acknowledgePersistentGrants: true as const } : { kind: "none" as const },
    }
    f.state.created.roles = grant ? [{ id: GRANT }] : []
    const plan = await f.service.plan(APP, BOT, selected)
    assert.equal(plan.roleAssignment.kind, grant ? "grant" : "none")
    const result = await f.service.execute(APP, BOT, selected, plan.digest)
    assert.equal(result.roleAssignment.kind, selected.roleAssignment.kind)
    assert.equal(f.state.jobCount, exact ? 1 : 0)
  }
})

test("event invite Stage voice external and recurring parent retain truthful association", async (t) => {
  for (const entityType of [1, 2, 3]) {
    const f = await fixture(t)
    Object.assign(f.state.event, { entity_type: entityType, channel_id: entityType === 3 ? null : CHANNEL, scheduled_end_time: entityType === 3 ? expiresAt : null, entity_metadata: entityType === 3 ? { location: "private location" } : null })
    f.state.channel.type = entityType === 1 ? 13 : entityType === 2 ? 2 : 0
    if (entityType === 3) f.state.roles[0]!.permissions = "0"
    const plan = await f.service.plan(APP, BOT, f.request)
    assert.equal(plan.eventProof.publicView.basis, entityType === 3 ? "external-guild-visible" : "everyone-only")
    await f.service.execute(APP, BOT, f.request, plan.digest)
  }
  const f = await fixture(t)
  Object.assign(f.state.event, { recurrence_rule: { start: createdAt, frequency: 2, interval: 1, by_weekday: [1], by_n_weekday: null, by_month: null, by_month_day: null } })
  const plan = await f.service.plan(APP, BOT, f.request)
  assert.equal(plan.eventProof.event.recurringParent, true)
  assert.equal(plan.eventProof.event.occurrenceSelected, false)
  await f.service.execute(APP, BOT, f.request, plan.digest)
})

test("event invite final receipt rejects foreign/accessor/Proxy/throw without changing unproven rows", async (t) => {
  for (const kind of ["foreign", "accessor", "proxy", "throw"] as const) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    let pendingReads = 0, traps = 0
    f.state.getHook = () => {
      if (f.receipt()?.status !== "pending") return
      pendingReads++
      if (pendingReads < 3 || pendingReads > 3 && kind !== "throw") return
      const original = f.receipt()!
      if (kind === "foreign") f.setReceipt({ ...original, activityId: "foreign" })
      if (kind === "accessor") f.setReceipt(Object.defineProperty({ ...original }, "activityId", { enumerable: true, get() { traps++; return original.activityId } }))
      if (kind === "proxy") f.setReceipt(new Proxy(original, { ownKeys() { traps++; return [] } }))
      if (kind === "throw") throw new Error("private store marker")
    }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => { assert.equal(error.result.status, "failed"); assert.doesNotMatch(JSON.stringify(error), /private store marker/); return true })
    assert.ok(!f.calls.includes("POST")); assert.equal(f.state.finishCount, 0); assert.equal(traps, 0)
  }
})

test("event invite pending audit failure never settles a foreign receipt", async (t) => {
  for (const foreign of [false, true]) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    f.state.appendHook = entry => { if (entry.status === "pending") { if (foreign) f.setReceipt({ ...f.receipt()!, activityId: "foreign" }); throw new Error("private audit marker") } }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => { assert.equal(error.result.status, "blocked-audit-failed"); assert.doesNotMatch(JSON.stringify(error), /private audit marker/); return true })
    assert.equal(f.state.finishCount, foreign ? 0 : 1); assert.ok(!f.calls.includes("POST"))
  }
})

test("event invite cancellation at LAST refuses POST with private hostile reason", async (t) => {
  const f = await fixture(t), control = new AbortController(), plan = await f.service.plan(APP, BOT, f.request)
  let pendingReads = 0, traps = 0
  f.state.getHook = () => { if (f.receipt()?.status === "pending" && ++pendingReads === 3) control.abort(new Proxy({}, { get() { traps++; return "private" }, getPrototypeOf() { traps++; return null } })) }
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest, { signal: control.signal }))
  assert.ok(!f.calls.includes("POST")); assert.equal(traps, 0)
})

test("event invite private source snapshots and key ownership survive later caller mutation", async (t) => {
  const f = await fixture(t), key = new Uint8Array(32).fill(9)
  const service = new EventInviteService({ ...f.options, planKey: key })
  const plan = await service.plan(APP, BOT, f.request)
  key.fill(1)
  assert.equal((await service.plan(APP, BOT, f.request)).digest, plan.digest)
  const original = f.options.client.getGuildRoles
  f.options.client.getGuildRoles = async (...args) => {
    const rows = await original(...args)
    // A sibling provider can mutate its own previously returned graph
    const output = structuredClone(rows)
    queueMicrotask(() => { output[0]!.permissions = "0" })
    return output
  }
  await assert.rejects(service.execute(APP, BOT, f.request, plan.digest))
  assert.ok(!f.calls.includes("POST"))
})

test("event invite grant never accepts omitted independent roles as empty or matching", async (t) => {
  const f = await fixture(t)
  const req = { ...f.request, roleAssignment: { kind: "grant" as const, acknowledgePersistentGrants: true as const, roleIds: [GRANT] } }
  f.state.created.roles = [{ id: GRANT }]
  const old = f.options.client.getEventInvite!
  f.options.client.getEventInvite = async (...args) => { const raw: any = await old(...args); delete raw.roles; return raw }
  f.options.client.listGuildEventInvites = async () => [{ ...f.state.created, roles: undefined }]
  const plan = await f.service.plan(APP, BOT, req)
  await assert.rejects(f.service.execute(APP, BOT, req, plan.digest), (error: any) => { assert.equal(error.result.status, "uncertain"); return true })
  assert.equal(f.calls.filter(x => x === "POST").length, 1)
})

test("event invite preserves lossless finite expiry and rejects fractional lifetime contradictions", async (t) => {
  for (const differs of [false, true]) {
    const f = await fixture(t)
    f.state.created.created_at = "2026-11-17T01:00:00.000000001+01:00"
    f.state.created.expires_at = differs ? "2026-11-17T01:00:00.000000002Z" : "2026-11-17T01:00:00.000000001Z"
    const plan = await f.service.plan(APP, BOT, f.request)
    if (differs) await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest))
    else await f.service.execute(APP, BOT, f.request, plan.digest)
  }
})

test("event invite exact-user completion observations are finite and every equality is required", async (t) => {
  const f = await fixture(t), selected = { ...f.request, acceptance: { kind: "exact-users" as const, userIds: ["800"] } }
  const complete = f.options.client.getEventInviteTargetUsersJobStatus!
  let observations = 0, sleeps = 0
  f.options.client.getEventInviteTargetUsersJobStatus = async (...args) => {
    const value = await complete(...args)
    return ++observations === 2 ? value : { ...value, status: 1, processedUsers: 0, completedAt: null }
  }
  const service = new EventInviteService({ ...f.options, sleep: async (delay, signal) => { sleeps++; assert.equal(delay, 250); assert.equal(signal?.aborted ?? false, false) } })
  const plan = await service.plan(APP, BOT, selected)
  await service.execute(APP, BOT, selected, plan.digest)
  assert.equal(observations, 2); assert.equal(sleeps, 1)
  const g = await fixture(t), pending = { ...g.request, acceptance: selected.acceptance }
  g.options.client.getEventInviteTargetUsersJobStatus = async () => ({ status: 1, totalUsers: 1, processedUsers: 0, completedAt: null, createdAt, errorPresent: false, unknownFieldCount: 0 })
  const p = await g.service.plan(APP, BOT, pending)
  await assert.rejects(g.service.execute(APP, BOT, pending, p.digest))
  assert.equal(g.calls.filter(x => x === "POST").length, 1)
})

test("event invite file reservation callbacks cannot bypass the subsequent full authority review", async (t) => {
  const f = await fixture(t)
  const { DEFAULT_PRIVATE_CAPABILITY_FILE_SYSTEM } = await import("../src/private-capability-file.js")
  const open = DEFAULT_PRIVATE_CAPABILITY_FILE_SYSTEM.open
  const fileSystem = { ...DEFAULT_PRIVATE_CAPABILITY_FILE_SYSTEM, async open(...args: Parameters<typeof open>) {
    const handle = await open(...args)
    f.state.allowed = false
    return handle
  } }
  const service = new EventInviteService({ ...f.options, privateFileSystem: fileSystem })
  const plan = await service.plan(APP, BOT, f.request)
  await assert.rejects(service.execute(APP, BOT, f.request, plan.digest))
  assert.ok(!f.calls.includes("POST"))
})

test("event invite pre-custody authority drift withholds capability after acknowledged create", async (t) => {
  const f = await fixture(t), original = f.options.client.getEventInvite!
  f.options.client.getEventInvite = async (...args) => { const response = await original(...args); f.state.event.name = "new event"; return response }
  const plan = await f.service.plan(APP, BOT, f.request)
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => { assert.equal(error.result.status, "uncertain"); assert.equal(error.result.capabilityFileWritten, false); assert.match(error.result.inviteRef, /^iref_hmac_sha256_/); return true })
  await assert.rejects(readFile(f.request.outputFile))
})

test("event invite completion preserves standard receipt and audit failure qualifications", async (t) => {
  for (const kind of ["finish", "audit", "foreign"] as const) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    const finish = f.store.finish.bind(f.store)
    f.store.finish = async receipt => { if (receipt.status === "completed" && kind === "finish") throw new Error("private finish marker"); return finish(receipt) }
    if (kind === "audit") f.state.appendHook = entry => { if (entry.status === "completed") throw new Error("private audit marker") }
    if (kind === "foreign") { let reads = 0; f.state.getHook = () => { if (f.receipt()?.status === "pending" && ++reads === 6) f.setReceipt({ ...f.receipt()!, activityId: "foreign" }) } }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => { assert.ok(["completed-operation-record-failed", "completed-audit-failed"].includes(error.result.status)); assert.doesNotMatch(JSON.stringify(error), /private finish marker|private audit marker/); return true })
    assert.equal(f.calls.filter(x => x === "POST").length, 1)
  }
})

test("event invite captures terminal finish method before ownership proof on failure and completion", async (t) => {
  for (const completed of [false, true]) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    if (!completed) f.state.appendHook = entry => { if (entry.status === "pending") f.state.allowed = false }
    const original = f.store.finish.bind(f.store)
    Object.defineProperty(f.store, "finish", { configurable: true, get() {
      if (f.receipt()?.status === "pending") f.setReceipt({ ...f.receipt()!, activityId: "foreign-finish-accessor" })
      return original
    } })
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest))
    assert.equal(f.state.finishCount, 0)
    assert.equal(f.receipt()?.activityId, "foreign-finish-accessor")
    assert.equal(f.calls.filter(call => call === "POST").length, completed ? 1 : 0)
  }
})

test("event invite numeric multi-role order matches canonical normalized grant intent", async (t) => {
  const f = await fixture(t), second = "1000"
  f.state.roles.push({ id: second, managed: false, name: "second grant", permissions: P.VIEW_CHANNEL.toString(), position: 3 })
  f.state.created.roles = [{ id: second }, { id: GRANT }]
  const req = { ...f.request, roleAssignment: { kind: "grant" as const, acknowledgePersistentGrants: true as const, roleIds: [second, GRANT] } }
  const plan = await f.service.plan(APP, BOT, req)
  const result = await f.service.execute(APP, BOT, req, plan.digest)
  assert.equal(result.roleAssignment.kind, "grant")
  if (result.roleAssignment.kind === "grant") assert.deepEqual(result.roleAssignment.roleIds, [GRANT, second])
})

test("event invite fresh application and current user reject explicitly contradictory bot metadata", async (t) => {
  for (const kind of ["application-bot-false", "application-system", "current-system"] as const) {
    const f = await fixture(t)
    const app = f.options.client.getCurrentApplication.bind(f.options.client)
    const user = f.options.client.getCurrentUser.bind(f.options.client)
    if (kind === "current-system") f.options.client.getCurrentUser = async (...args) => ({ ...await user(...args), system: true })
    else f.options.client.getCurrentApplication = async (...args) => {
      const value = await app(...args)
      return { ...value, bot: { ...value.bot!, ...(kind === "application-bot-false" ? { bot: false } : { system: true }) } }
    }
    await assert.rejects(f.service.plan(APP, BOT, f.request))
    assert.ok(!f.calls.includes("POST"))
  }
})

test("event invite keeps only a keyed known response reference when full create metadata is malformed", async (t) => {
  const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
  f.state.created.max_age = 0
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => {
    assert.equal(error.result.status, "uncertain")
    assert.match(error.result.inviteRef, /^iref_hmac_sha256_[a-f0-9]{64}$/)
    assert.equal(f.receipt()?.resourceId, error.result.inviteRef)
    assert.doesNotMatch(JSON.stringify(error), new RegExp(CODE))
    return true
  })
  assert.ok(!f.calls.includes("query"))
})

test("event invite prior same-channel uncertainty returns the complete safe diagnostic DTO", async (t) => {
  const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
  const next = { ...f.request, operationKey: f.request.operationKey + "-next", outputFile: f.request.outputFile + ".next" }
  const reviewed = await f.service.plan(APP, BOT, next)
  f.state.created.max_age = 0
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest))
  await assert.rejects(f.service.execute(APP, BOT, next, reviewed.digest), (error: any) => {
    assert.equal(error.result.status, "blocked-prior-uncertain")
    assert.equal(error.result.capabilityFileWritten, false)
    assert.equal(error.result.operationKeyHash, reviewed.operationKeyHash)
    assert.equal(error.result.outputFile, next.outputFile)
    assert.equal(error.result.schemaVersion, 1)
    return true
  })
  assert.equal(f.calls.filter(call => call === "POST").length, 1)
})

test("event invite rejects reported timestamp and special-target contradictions from query", async (t) => {
  for (const field of ["created_at", "target_channel_id", "target_message_id"]) {
    const f = await fixture(t), original = f.options.client.getEventInvite!
    f.options.client.getEventInvite = async (...args) => ({ ...await original(...args) as object, [field]: field === "created_at" ? "2026-11-17T00:00:00.000000001Z" : "999" })
    const plan = await f.service.plan(APP, BOT, f.request)
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => { assert.equal(error.result.status, "uncertain"); return true })
  }
})

test("event invite authenticated metadata accepts equivalent lossless timestamp lexemes", async (t) => {
  const f = await fixture(t), req = { ...f.request, acceptance: { kind: "exact-users" as const, userIds: ["800"] } }
  f.options.client.listGuildEventInvites = async () => [{ ...f.state.created, created_at: "2026-11-17T01:00:00.000000000+01:00", expires_at: "2026-11-17T02:00:00.000000000+01:00" }]
  const plan = await f.service.plan(APP, BOT, req)
  assert.equal((await f.service.execute(APP, BOT, req, plan.digest)).status, "completed")
})

test("event invite maximum feasible complete role grant and encoded code fit selected custody", async (t) => {
  const f = await fixture(t)
  const ids = Array.from({ length: 248 }, (_, i) => (18_446_744_073_709_551_000n + BigInt(i)).toString())
  f.state.roles = [f.state.roles[0]!, { ...f.state.roles[1]!, position: 10000 }, ...ids.map((id, i) => ({ id, name: "grant", permissions: P.VIEW_CHANNEL.toString(), position: i + 1, managed: false }))]
  f.state.created.roles = ids.map(id => ({ id }))
  f.state.created.code = "界".repeat(256)
  const req = { ...f.request, roleAssignment: { kind: "grant" as const, roleIds: ids, acknowledgePersistentGrants: true as const } }
  const plan = await f.service.plan(APP, BOT, req)
  await f.service.execute(APP, BOT, req, plan.digest)
  const content = await readFile(req.outputFile, "utf8")
  assert.ok(Buffer.byteLength(content) > 4096)
  assert.ok(Buffer.byteLength(content) <= 16384)
  assert.equal(JSON.parse(content).roleAssignment.roleIds.length, 248)
})

test("event invite maximum250-ID envelope has a deterministic pre-create16KiB bound", () => {
  const ids = Array.from({ length: 250 }, (_, i) => (18_446_744_073_709_551_000n + BigInt(i)).toString())
  const req = { ...request("/private-capability.json"), guildId: "18446744073709551615", channelId: "18446744073709551615", eventAssociation: { scheduledEventId: "18446744073709551615", acknowledgeEventExposure: true as const },
    acceptance: { kind: "exact-users" as const, userIds: ids.slice(0, 100) }, roleAssignment: { kind: "grant" as const, roleIds: ids, acknowledgePersistentGrants: true as const }, maxAgeSeconds: 604800, maxUses: 100 }
  const bound = eventInviteCapabilityByteBound(req)
  assert.ok(bound > 4096)
  assert.ok(bound <= 16384)
})

test("event invite grant rejects reported obfuscated modeled impact metadata without a global opaque veto", async (t) => {
  for (const flags of [undefined, 0, 1 << 17, "invalid"]) {
    const f = await fixture(t), extra = { id: "401", guild_id: GUILD, type: 0, name: "other", position: 1, parent_id: null, permission_overwrites: [], ...(flags === undefined ? {} : { flags }) }
    f.state.extraChannels = [extra as unknown as DiscordChannel]
    const req = { ...f.request, roleAssignment: { kind: "grant" as const, roleIds: [GRANT], acknowledgePersistentGrants: true as const } }
    if (flags === undefined || flags === 0) await f.service.plan(APP, BOT, req)
    else await assert.rejects(f.service.plan(APP, BOT, req))
  }
  const f = await fixture(t)
  f.state.extraChannels = [{ id: "401", guild_id: GUILD, type: 99, flags: 1 << 17, position: 1, parent_id: null }]
  const req = { ...f.request, roleAssignment: { kind: "grant" as const, roleIds: [GRANT], acknowledgePersistentGrants: true as const } }
  const plan = await f.service.plan(APP, BOT, req)
  assert.equal(plan.roleAssignment.kind, "grant")
  if (plan.roleAssignment.kind === "grant") assert.equal(plan.roleAssignment.impact.coverage.status, "partial")
  const g = await fixture(t)
  g.state.extraChannels = [{ id: "401", guild_id: GUILD, type: 0, name: "other", flags: 1 << 17, position: 1, parent_id: null }]
  await g.service.plan(APP, BOT, g.request)
})
