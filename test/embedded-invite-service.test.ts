import assert from "node:assert/strict"
import { chmod, mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import type { ActivityEntry, ActivityStore } from "../src/activity-log.js"
import { DISCORD_APPLICATION_FLAGS } from "../src/constants.js"
import type { OperationReceipt, OperationStore } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { DEFAULT_PRIVATE_CAPABILITY_FILE_SYSTEM } from "../src/private-capability-file.js"
import { SelectedInviteService, normalizeSelectedInviteCreationRequest, normalizeEmbeddedInviteCreationRequest, embeddedInviteCapabilityByteBound } from "../src/selected-invite-service.js"
import type { SelectedInviteServiceOptions } from "../src/selected-invite-service.js"

const APP = "100", BOT = "200", GUILD = "300", CHANNEL = "400", TARGET = "500", BOT_ROLE = "600", GRANT = "700", RECIPIENT = "800"
const CODE = "private-embedded-capability", PROFILE = "private-embedded-profile", REASON = "private-embedded-review"
const CREATED = "2026-11-23T00:00:00.000Z", EXPIRES = "2026-11-23T01:00:00.000Z"
const EMBEDDED = DISCORD_APPLICATION_FLAGS.embedded
const request = (outputFile: string, applicationId = TARGET) => ({ acceptance: { kind: "bearer" as const }, acknowledgeBearerCapability: true as const, auditReason: REASON, channelId: CHANNEL, guildId: GUILD, maxAgeSeconds: 3600, maxUses: 1, operationKey: "embedded-invite-operation-0001", outputFile, roleAssignment: { kind: "none" as const }, temporaryMembership: false, specialTarget: { kind: "embedded-application" as const, applicationId, acknowledgeApplicationLaunch: true as const } })

async function fixture(t: test.TestContext, ownTarget = false) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-embedded-invite-")))
  await chmod(root, 0o700)
  t.after(() => rm(root, { recursive: true, force: true }))
  let receipt: OperationReceipt | undefined
  const entries: ActivityEntry[] = [], calls: string[] = []
  const applicationId = ownTarget ? APP : TARGET
  const state = {
    current: { id: APP, bot: { id: BOT, username: PROFILE, bot: true }, flags_new: ownTarget ? EMBEDDED.toString() : "0", flags: ownTarget ? Number(EMBEDDED) : 0, name: PROFILE, owner: { id: "999", username: PROFILE } } as Record<string, unknown>,
    target: { id: applicationId, flags_new: EMBEDDED.toString(), flags: Number(EMBEDDED), name: PROFILE, owner: { id: "999", username: PROFILE }, team: { name: PROFILE }, private_unknown: PROFILE } as Record<string, unknown>,
    channel: { id: CHANNEL, guild_id: GUILD, type: 2, flags: 0, name: "voice", position: 0, parent_id: null, permission_overwrites: [] as { id: string; type: number; allow: string; deny: string }[] },
    roles: [{ id: GUILD, managed: false, name: "@everyone", permissions: "0", position: 0 }, { id: BOT_ROLE, managed: false, name: "bot", permissions: (P.VIEW_CHANNEL | P.CONNECT | P.CREATE_INSTANT_INVITE | P.MANAGE_GUILD | P.MANAGE_ROLES).toString(), position: 10 }, { id: GRANT, managed: false, name: "grant", permissions: P.VIEW_CHANNEL.toString(), position: 2 }],
    created: { type: 0, code: CODE, guild_id: GUILD, guild: { id: GUILD }, channel: { id: CHANNEL, type: 2, guild_id: GUILD }, inviter: { id: BOT }, max_age: 3600, max_uses: 1, temporary: false, uses: 0, flags: 0, roles: [] as { id: string }[], created_at: CREATED, expires_at: EXPIRES, target_type: 2, target_application: { id: applicationId, flags_new: EMBEDDED.toString(), flags: Number(EMBEDDED), name: PROFILE } } as Record<string, unknown>,
    queryPatch: {} as Record<string, unknown>, inventoryPatch: {} as Record<string, unknown>, allowed: true, acceptanceIds: [RECIPIENT], metadataCount: 0, finishCount: 0, createError: undefined as unknown,
    metadataHook: undefined as undefined | ((count: number) => void), queryHook: undefined as undefined | (() => void),
    appendHook: undefined as undefined | ((entry: ActivityEntry) => void | Promise<void>), getHook: undefined as undefined | (() => void | Promise<void>),
  }
  const metadata = () => ownTarget ? state.current : state.target
  const store: OperationStore = { async get() { await state.getHook?.(); return receipt }, async reserve(value) { if (receipt) return { created: false, receipt }; receipt = structuredClone(value); return { created: true, receipt } }, async finish(value) { state.finishCount++; receipt = structuredClone(value) } }
  const activityStore: ActivityStore = { async append(entry) { await state.appendHook?.(entry); entries.push(entry) }, async list() { return { entries, file: "/memory", skippedLines: 0 } } }
  const client = {
    async getCurrentApplication(): Promise<never> { calls.push("legacy-current"); throw new Error("Legacy identity must not run for embedded invites") },
    async getCurrentApplicationForInvite() { calls.push("strict-current"); if (ownTarget) { state.metadataCount++; state.metadataHook?.(state.metadataCount) } return state.current },
    async getInviteTargetApplication(id: string) { calls.push("target-application"); assert.equal(id, applicationId); state.metadataCount++; state.metadataHook?.(state.metadataCount); return state.target },
    async getCurrentUser() { calls.push("bot"); return { id: BOT, bot: true, username: PROFILE } },
    async getGuild() { calls.push("guild"); return { id: GUILD, owner_id: "900", name: "guild" } },
    async getGuildMember() { calls.push("member"); return { user: { id: BOT, bot: true, username: PROFILE }, roles: [BOT_ROLE], pending: false, communication_disabled_until: null } },
    async getGuildRoles() { calls.push("roles"); return state.roles }, async getGuildChannels() { calls.push("channels"); return [state.channel] },
    async createChannelSpecialInvite(_channel: string, input: unknown) { calls.push("POST"); assert.deepEqual((input as any).specialTarget, { kind: "embedded-application", applicationId }); if (state.createError) throw state.createError; return state.created },
    async getSpecialInvite() { calls.push("query"); const result = { ...state.created, ...state.queryPatch }; state.queryHook?.(); return result },
    async getEventInviteTargetUsersJobStatus() { return { status: 2 as const, totalUsers: state.acceptanceIds.length, processedUsers: state.acceptanceIds.length, completedAt: CREATED, createdAt: CREATED, errorPresent: false, unknownFieldCount: 0 } },
    async getEventInviteTargetUserIds() { return state.acceptanceIds }, async listGuildEventInvites() { calls.push("inventory"); return [{ ...state.created, ...state.inventoryPatch }] },
  }
  const policy = { assertGuildInviteAuditable() {}, assertGuildInviteCreatable() {}, assertGuildInviteDeletable() {}, assertInviteRoleAssignmentAllowed() {}, assertEmbeddedAppInviteCreationAllowed() { if (!state.allowed) throw new Error("private policy") }, assertStreamInviteCreationAllowed() { throw new Error("Stream authority must not run") }, assertEventInviteCreationAllowed() { throw new Error("Event authority must not run") } }
  const layoutSource = { layoutEnabled: true, getChannelLayout() { return { channels: [{ channelId: CHANNEL, obfuscated: false, parentChannelId: null, position: 0, type: state.channel.type }], complete: true, guildId: GUILD, reason: null, revision: 1, schemaVersion: 1, state: "ready" as const, updatedAt: CREATED } }, getChannelLayoutStatus() { throw new Error("unused") }, subscribeChannelLayouts() { return () => {} } }
  const options: SelectedInviteServiceOptions = { client, policy, activityStore, operationStore: store, capabilityRoots: [root], layoutSource, expectedApplicationId: APP, expectedBotId: BOT, planKey: new Uint8Array(32).fill(7), clock: () => new Date(CREATED), randomId: () => "embedded-activity", sleep: async () => {} }
  return { root, state, metadata, client, policy, options, service: new SelectedInviteService(options), calls, entries, store, request: request(join(root, "invite.json"), applicationId), receipt: () => receipt, setReceipt(value: OperationReceipt | undefined) { receipt = value } }
}

test("embedded selected engine reuses strict current identity and preserves every independent acceptance and role mode", async t => {
  for (const own of [false, true]) for (const exact of [false, true]) for (const grant of [false, true]) {
    const f = await fixture(t, own), selected = { ...f.request, acceptance: exact ? { kind: "exact-users" as const, userIds: [RECIPIENT] } : f.request.acceptance, roleAssignment: grant ? { kind: "grant" as const, acknowledgePersistentGrants: true as const, roleIds: [GRANT] } : f.request.roleAssignment }
    f.state.created.roles = grant ? [{ id: GRANT }] : []
    const plan = await f.service.plan(APP, BOT, selected)
    assert.equal(plan.delivery.format, "discord-invite-capability.v6")
    assert.equal(plan.embeddedProof.access.connect, true)
    assert.equal(plan.embeddedProof.application.metadataSource, own ? "current-application" : "exact-application")
    assert.equal(plan.embeddedProof.application.embedded, true)
    assert.equal(plan.embeddedProof.application.launchVerified, false)
    assert.equal(Object.hasOwn(plan, "streamProof"), false); assert.equal(Object.hasOwn(plan, "eventProof"), false)
    const result = await f.service.execute(APP, BOT, selected, plan.digest)
    assert.equal(result.status, "completed"); assert.equal(result.embeddedProof.applicationReadbackMatched, true)
    assert.equal(result.embeddedProof.launchVerified, false)
    assert.equal(f.calls.filter(call => call === "POST").length, 1)
    assert.equal(f.calls.filter(call => call === "strict-current").length, 5)
    assert.equal(f.calls.filter(call => call === "target-application").length, own ? 0 : 5)
    assert.ok(!f.calls.includes("legacy-current"))
    const content = await readFile(selected.outputFile, "utf8"), capability = JSON.parse(content)
    assert.equal(capability.schemaVersion, 6); assert.equal(capability.url, `https://discord.gg/${CODE}`)
    assert.deepEqual(capability.specialTarget, selected.specialTarget)
    assert.doesNotMatch(content, /flags_new|flagSource|private-embedded-profile|owner|verify_key|streamProof|eventProof/)
    assert.doesNotMatch(JSON.stringify([result, f.entries, f.receipt()]), /private-embedded-capability|private-embedded-profile|private-embedded-review|flags_new/)
    assert.equal((f.entries[0] as any).embeddedTargetApplicationId, selected.specialTarget.applicationId)
  }
})

test("embedded raw selection is closed and never accepts a normalized hash mixed target or caller callback", async t => {
  const f = await fixture(t); let callbacks = 0
  for (const bad of [{ ...f.request, specialTarget: undefined }, { ...f.request, eventAssociation: undefined }, { ...f.request, operationKeyHash: "forged" }, Object.create(f.request), new Proxy(f.request, { ownKeys() { callbacks++; return [] } }), { ...f.request, specialTarget: { kind: "embedded-application", applicationId: TARGET } }, { ...f.request, specialTarget: { ...f.request.specialTarget, userId: BOT } }, { ...f.request, specialTarget: Object.defineProperty({}, "kind", { enumerable: true, get() { callbacks++; return "embedded-application" } }) }]) { assert.throws(() => normalizeSelectedInviteCreationRequest(bad)); assert.throws(() => normalizeEmbeddedInviteCreationRequest(bad)) }
  assert.equal(callbacks, 0); assert.deepEqual(f.calls, [])
})

test("embedded eligibility and connector identity never borrow configured or foreign application proof", async t => {
  for (const kind of ["absent-flags", "false", "contradictory", "foreign-target", "foreign-connector", "foreign-bot", "method", "scope", "CONNECT"] as const) {
    const f = await fixture(t)
    if (kind === "absent-flags") { delete f.state.target.flags_new; delete f.state.target.flags }
    if (kind === "false") Object.assign(f.state.target, { flags_new: "0", flags: 0 })
    if (kind === "contradictory") f.state.target.flags = 0
    if (kind === "foreign-target") f.state.target.id = APP
    if (kind === "foreign-connector") f.state.current.id = TARGET
    if (kind === "foreign-bot") f.state.current.bot = { id: "201", bot: true }
    if (kind === "method") Object.assign(f.client, { getInviteTargetApplication: undefined })
    if (kind === "scope") f.state.allowed = false
    if (kind === "CONNECT") f.state.roles[1]!.permissions = (P.VIEW_CHANNEL | P.CREATE_INSTANT_INVITE).toString()
    await assert.rejects(f.service.plan(APP, BOT, f.request))
    assert.ok(!f.calls.includes("POST"))
  }
})

test("embedded authoritative future flags bind freshness while discarded private metadata may change", async t => {
  const f = await fixture(t), future = 1n << 100n
  f.state.target.flags_new = (EMBEDDED | future).toString()
  f.state.roles[1]!.permissions = (BigInt(f.state.roles[1]!.permissions) | future).toString()
  const plan = await f.service.plan(APP, BOT, f.request)
  assert.equal(plan.embeddedProof.application.unknownFlagCount, 1)
  f.state.target.name = "changed private profile"; f.state.target.owner = { username: "different private owner" }; delete f.state.target.team; f.state.target.private_unknown = ["changed"]
  assert.equal((await f.service.execute(APP, BOT, f.request, plan.digest)).status, "completed")
  for (const change of ["source", "value"] as const) {
    const g = await fixture(t), p = await g.service.plan(APP, BOT, g.request)
    if (change === "source") delete g.state.target.flags_new
    else g.state.target.flags_new = (EMBEDDED | future).toString()
    await assert.rejects(g.service.execute(APP, BOT, g.request, p.digest))
    assert.ok(!g.calls.includes("POST"))
  }
})

test("embedded metadata source and value recheck across every pending file and final observation", async t => {
  for (const review of [2, 3, 4, 5]) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    f.state.metadataHook = count => { if (count === review) f.state.target.flags_new = (EMBEDDED | 1n).toString() }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => { if (review === 5) assert.equal(error.result.status, "uncertain"); return true })
    assert.equal(f.calls.filter(call => call === "POST").length, review === 5 ? 1 : 0)
    await assert.rejects(readFile(f.request.outputFile))
  }
})

test("embedded POST and independent expansions each need positive eligibility but may use different full flag sources", async t => {
  const f = await fixture(t)
  f.state.target.flags_new = (EMBEDDED | (1n << 100n)).toString()
  f.state.created.target_application = { id: TARGET, flags: Number(EMBEDDED), name: PROFILE }
  f.state.queryPatch = { target_application: { id: TARGET, flags_new: EMBEDDED.toString() } }
  const plan = await f.service.plan(APP, BOT, f.request)
  assert.equal((await f.service.execute(APP, BOT, f.request, plan.digest)).status, "completed")
  for (const patch of [{ target_type: 1 }, { target_application: { id: "501", flags: Number(EMBEDDED) } }, { target_application: { id: TARGET } }, { target_application: { id: TARGET, flags: 0 } }, { target_application: { id: TARGET, flags_new: EMBEDDED.toString(), flags: 0 } }, { target_user: { id: RECIPIENT } }, { target_application_id: "501" }, { target_user_id: RECIPIENT }, { target_channel_id: "401" }, { target_message_id: "999" }, { max_age: 0 }]) {
    const g = await fixture(t), p = await g.service.plan(APP, BOT, g.request)
    Object.assign(g.state.created, patch)
    await assert.rejects(g.service.execute(APP, BOT, g.request, p.digest), (error: any) => { assert.equal(error.result.status, "uncertain"); assert.match(error.result.inviteRef, /^iref_hmac_sha256_/); assert.equal(error.result.error, "embedded-invite-evidence-unavailable"); return true })
    assert.ok(!g.calls.includes("query")); assert.equal(g.calls.filter(call => call === "POST").length, 1)
  }
})

test("embedded resolve and authenticated acceptance inventory cannot infer absent eligibility or selected roles", async t => {
  for (const phase of ["query", "inventory"] as const) {
    const f = await fixture(t), selected = { ...f.request, acceptance: { kind: "exact-users" as const, userIds: [RECIPIENT] } }
    if (phase === "query") f.state.queryPatch = { target_application: { id: TARGET } }
    else f.state.inventoryPatch = { target_application: { id: TARGET, flags: 0 } }
    const plan = await f.service.plan(APP, BOT, selected)
    await assert.rejects(f.service.execute(APP, BOT, selected, plan.digest), (error: any) => error.result.status === "uncertain")
    assert.equal(f.calls.filter(call => call === "POST").length, 1)
  }
})

test("embedded scope or eligibility lost after pending or POST withholds private custody", async t => {
  for (const phase of ["pending-scope", "pending-eligibility", "postack-eligibility", "file-scope"] as const) {
    const f = await fixture(t)
    if (phase === "file-scope") {
      const open = DEFAULT_PRIVATE_CAPABILITY_FILE_SYSTEM.open
      f.options.privateFileSystem = { ...DEFAULT_PRIVATE_CAPABILITY_FILE_SYSTEM, async open(...args) { const handle = await open(...args); f.state.allowed = false; return handle } }
    }
    const service = new SelectedInviteService(f.options), plan = await service.plan(APP, BOT, f.request)
    if (phase === "pending-scope") f.state.appendHook = entry => { if (entry.status === "pending") f.state.allowed = false }
    if (phase === "pending-eligibility") f.state.appendHook = entry => { if (entry.status === "pending") Object.assign(f.state.target, { flags_new: "0", flags: 0 }) }
    if (phase === "postack-eligibility") f.state.queryHook = () => { Object.assign(f.state.target, { flags_new: "0", flags: 0 }) }
    await assert.rejects(service.execute(APP, BOT, f.request, plan.digest), (error: any) => { if (phase === "postack-eligibility") assert.equal(error.result.status, "uncertain"); return true })
    assert.equal(f.calls.filter(call => call === "POST").length, phase === "postack-eligibility" ? 1 : 0)
    await assert.rejects(readFile(f.request.outputFile))
  }
})

test("embedded own pending and captured finish gates never overwrite a foreign reservation", async t => {
  for (const phase of ["pending", "LAST", "finish"] as const) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    if (phase === "pending") f.state.appendHook = entry => { if (entry.status === "pending") { f.state.allowed = false; f.setReceipt({ ...f.receipt()!, activityId: "foreign" }) } }
    if (phase === "LAST") { let reads = 0; f.state.getHook = () => { if (f.receipt()?.status === "pending" && ++reads === 3) f.setReceipt({ ...f.receipt()!, activityId: "foreign" }) } }
    if (phase === "finish") { const finish = f.store.finish.bind(f.store); Object.defineProperty(f.store, "finish", { get() { if (f.receipt()?.status === "pending") f.setReceipt({ ...f.receipt()!, activityId: "foreign" }); return finish } }) }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest))
    assert.equal(f.state.finishCount, 0)
    assert.equal(f.calls.filter(call => call === "POST").length, phase === "finish" ? 1 : 0)
  }
})

test("embedded native LAST cancellation and terminal record qualifications preserve safe outcomes", async t => {
  const f = await fixture(t), control = new AbortController(), plan = await f.service.plan(APP, BOT, f.request)
  let reads = 0, callbacks = 0
  f.state.getHook = () => { if (f.receipt()?.status === "pending" && ++reads === 3) control.abort(new Proxy({}, { get() { callbacks++; return PROFILE } })) }
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest, { signal: control.signal }))
  assert.equal(callbacks, 0); assert.ok(!f.calls.includes("POST"))
  for (const kind of ["finish", "audit"] as const) {
    const g = await fixture(t), p = await g.service.plan(APP, BOT, g.request), finish = g.store.finish.bind(g.store)
    g.store.finish = async value => { if (kind === "finish" && value.status === "completed") throw new Error(PROFILE); await finish(value) }
    g.state.appendHook = entry => { if (kind === "audit" && entry.status === "completed") throw new Error(PROFILE) }
    await assert.rejects(g.service.execute(APP, BOT, g.request, p.digest), (error: any) => { assert.equal(error.result.capabilityFileWritten, true); assert.equal(error.result.error, "embedded-invite-record-unavailable"); assert.equal(error.result.status, kind === "finish" ? "completed-operation-record-failed" : "completed-audit-failed"); return true })
  }
})

test("embedded maximum feasible role and recipient envelope fits selected private budget", async t => {
  const f = await fixture(t)
  const ids = Array.from({ length: 248 }, (_, i) => (18_446_744_073_709_551_000n + BigInt(i)).toString())
  f.state.roles = [f.state.roles[0]!, { ...f.state.roles[1]!, position: 10000 }, ...ids.map((id, i) => ({ id, name: "grant", permissions: P.VIEW_CHANNEL.toString(), position: i + 1, managed: false }))]
  f.state.acceptanceIds = ids.slice(0, 100)
  Object.assign(f.state.created, { max_age: 604800, max_uses: 100, expires_at: "2026-11-30T00:00:00.000Z", roles: ids.map(id => ({ id })), code: "界".repeat(256) })
  const selected = { ...f.request, maxAgeSeconds: 604800, maxUses: 100, acceptance: { kind: "exact-users" as const, userIds: f.state.acceptanceIds }, roleAssignment: { kind: "grant" as const, acknowledgePersistentGrants: true as const, roleIds: ids } }
  const plan = await f.service.plan(APP, BOT, selected)
  await f.service.execute(APP, BOT, selected, plan.digest)
  const content = await readFile(selected.outputFile, "utf8")
  assert.ok(Buffer.byteLength(content) > 4096); assert.ok(Buffer.byteLength(content) <= 16384)
  assert.equal(JSON.parse(content).roleAssignment.roleIds.length, ids.length)
})

test("embedded uncertain outcome shares selected same-channel quarantine and forbids retry", async t => {
  const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
  const next = { ...f.request, operationKey: "embedded-next-operation", outputFile: join(f.root, "next.json") }, nextPlan = await f.service.plan(APP, BOT, next)
  f.state.created.max_age = 0
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest))
  await assert.rejects(f.service.execute(APP, BOT, next, nextPlan.digest), (error: any) => error.result?.status === "blocked-prior-uncertain")
  assert.equal(f.calls.filter(call => call === "POST").length, 1)
})

test("embedded unavailable metadata keeps a fixed category without provider causes or creation fallback", async t => {
  for (const own of [false, true]) {
    const f = await fixture(t, own)
    if (own) f.client.getCurrentApplicationForInvite = async () => { throw new Error(PROFILE) }
    else f.client.getInviteTargetApplication = async () => { throw new Error(PROFILE) }
    await assert.rejects(f.service.plan(APP, BOT, f.request), (error: any) => { assert.equal(error.reasonCode, "eligibility-unavailable"); assert.doesNotMatch(JSON.stringify(error), /private-embedded|stream/); return true })
    assert.ok(!f.calls.includes("POST")); assert.ok(!f.calls.includes("legacy-current"))
  }
  for (const review of [3, 5]) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    f.state.metadataHook = count => { if (count === review) throw new Error(PROFILE) }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (error: any) => {
      assert.equal(error.result.error, "embedded-invite-eligibility-unavailable")
      assert.equal(error.result.status, review === 5 ? "uncertain" : "failed")
      assert.doesNotMatch(JSON.stringify(error), /private-embedded-profile|private-embedded-capability/)
      return true
    })
    assert.equal(f.calls.filter(call => call === "POST").length, review === 5 ? 1 : 0)
  }
  const g = await fixture(t), p = await g.service.plan(APP, BOT, g.request)
  g.state.appendHook = entry => { if (entry.status === "pending") Object.assign(g.state.target, { flags_new: "0", flags: 0 }) }
  await assert.rejects(g.service.execute(APP, BOT, g.request, p.digest), (error: any) => error.result.error === "embedded-invite-not-embedded")
})

test("embedded current target needs no foreign lookup method and mutable metadata sources cannot escape snapshots", async t => {
  const f = await fixture(t, true)
  Object.assign(f.client, { getInviteTargetApplication: undefined })
  const plan = await f.service.plan(APP, BOT, f.request)
  f.state.current.name = "new private profile"; f.state.current.owner = { username: "another owner" }
  assert.equal((await f.service.execute(APP, BOT, f.request, plan.digest)).status, "completed")
  assert.ok(!f.calls.includes("target-application"))
  const g = await fixture(t), original = g.client.getInviteTargetApplication
  g.client.getInviteTargetApplication = async (...args) => {
    const raw = structuredClone(await original(...args))
    queueMicrotask(() => { raw.flags_new = "0" })
    return raw
  }
  await assert.rejects(g.service.plan(APP, BOT, g.request))
  assert.ok(!g.calls.includes("POST"))
})

test("embedded nonretried dispatch preserves existing definite and uncertain response boundaries", async t => {
  const { DiscordApiError } = await import("../src/errors.js")
  for (const kind of ["403", "408", "429", "500", "postack403"] as const) {
    const f = await fixture(t), plan = await f.service.plan(APP, BOT, f.request)
    const error = new DiscordApiError({ message: PROFILE, status: kind === "postack403" ? 403 : Number(kind), method: "PATCH", route: "/private" })
    if (kind === "postack403") f.client.getSpecialInvite = async () => { throw error }
    else f.state.createError = error
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), (caught: any) => { assert.equal(caught.result.status, kind === "403" ? "failed" : "uncertain"); assert.equal(caught.result.error, "embedded-invite-evidence-unavailable"); assert.doesNotMatch(JSON.stringify(caught), new RegExp(PROFILE)); return true })
    assert.equal(f.calls.filter(call => call === "POST").length, 1)
  }
})

test("embedded bounded capacity proof includes the full canonical role and recipient request", () => {
  const ids = Array.from({ length: 250 }, (_, i) => (18_446_744_073_709_551_000n + BigInt(i)).toString())
  const selected = { ...request("/private/invite.json", "18446744073709551615"), guildId: "18446744073709551615", channelId: "18446744073709551615", acceptance: { kind: "exact-users" as const, userIds: ids.slice(0, 100) }, roleAssignment: { kind: "grant" as const, acknowledgePersistentGrants: true as const, roleIds: ids }, maxAgeSeconds: 604800, maxUses: 100 }
  const bound = embeddedInviteCapabilityByteBound(selected)
  assert.ok(bound > 4096); assert.ok(bound <= 16384)
})
