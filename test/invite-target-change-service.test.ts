import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { createInviteReference, InviteService } from "../src/invite-service.js"
import { DiscordApiError } from "../src/errors.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"

const APP = "100", BOT = "200", GUILD = "300", CHANNEL = "400", CODE = "private-native-change-code"
const KEY = new Uint8Array(32).fill(7), NOW = "2026-11-23T00:10:00.000Z"
const originalFetch = globalThis.fetch
let globalFetchCalls = 0
before(() => { globalThis.fetch = async () => { globalFetchCalls++; throw new Error("Live traffic is forbidden") } })
after(() => { globalThis.fetch = originalFetch; assert.equal(globalFetchCalls, 0) })
async function engine() {
  const h = await import("../src/invite-target-change-service.js").catch(() => null)
  assert.ok(h, "native target-change reviewed executor must exist")
  return h
}
async function fixture() {
  const h = await engine(), calls: string[] = [], activity: any[] = [], finishes: any[] = [], changed: any[] = []
  const state: Record<string, any> = { users: ["1", "2"], uses: 0, identity: "a", authority: "b", allowed: true, userScope: ["3"], job: { status: 0, total_users: 0, processed_users: 0, created_at: null, completed_at: null, error_message: null }, getHook: undefined, reserveHook: undefined, pendingHook: undefined, mutateHook: undefined, finishHook: undefined, identityHook: undefined, stored: undefined, failPending: false, failCompleted: false, failFinish: false, acknowledgement: undefined }
  const request = { guildId: GUILD, channelId: CHANNEL, inviteRef: createInviteReference(KEY, GUILD, CODE), action: "add" as const, userIds: ["2", "3"], auditReason: "Review recipient addition", operationKey: "native-target-change-key-0001" }
  const native = () => ({ type: 0, guildId: GUILD, channelId: CHANNEL, inviterUserId: "600", createdAt: "2026-11-23T00:00:00.000Z", expiresAt: "2026-11-23T01:00:00.000Z", maxAgeSeconds: 3600, maxUses: 100, uses: state.uses, temporaryMembership: false, flags: state.flags ?? 0, roleIds: [], target: { kind: "ordinary" } })
  const authority = { async reviewInviteTargetChangeAuthority(app: string, bot: string, context: any): Promise<any> {
    calls.push("authority"); assert.equal(app, APP); assert.equal(bot, BOT)
    assert.deepEqual(Object.keys(context).sort(), ["channelId", "guildId", "inviteRef"])
    return { code: CODE, invite: native(), access: { complete: true, manageGuild: true, botIsGuildOwner: false, botAdministrator: false, basis: "local-guild-owner-or-manage-guild", manageRoles: false }, roleAssignment: { kind: "none" }, identityDigest: `hmac-sha256:${state.identity.repeat(64)}`, authorityDigest: `hmac-sha256:${state.authority.repeat(64)}` }
  } }
  const client = {
    async getCurrentApplication() { calls.push("app"); state.identityHook?.(); return { id: APP, name: "private-app-label", description: "", bot: { id: BOT, username: "private-bot-label", bot: true } } },
    async getCurrentUser() { calls.push("user"); return { id: BOT, username: "private-bot-label", bot: true } },
    async getInviteTargetUsersForAudit(code: string) { calls.push("csv"); assert.equal(code, CODE); return `user_id\n${state.users.join("\n")}\n` },
    async getInviteTargetUsersJobStatusForAudit(code: string) { calls.push("job"); assert.equal(code, CODE); return state.job },
    async changeInviteTargetUsersForManagement(code: string, input: any, options: any) {
      calls.push("mutate"); assert.equal(code, CODE); assert.deepEqual(Object.keys(options).filter(key => key !== "signal"), [])
      changed.push(input); state.mutateHook?.()
      if (state.mutationError) throw state.mutationError
      if (!state.skipChange) state.users = input.action === "add" ? [...new Set([...state.users, ...input.userIds])] : state.users.filter((id: string) => !input.userIds.includes(id))
      return state.acknowledgement
    },
  }
  const policy = { assertInviteTargetChangeAllowed(guild: string, channel: string) { if (!state.allowed || guild !== GUILD || channel !== CHANNEL) throw new Error("private-policy") }, assertInviteTargetUsersChangeAllowed(ids: readonly string[]) { assert.ok(ids.length); if (ids.some(id => !state.userScope.includes(id))) throw new Error("private-user-scope") } }
  const operationStore = {
    async get() { calls.push("get"); state.getHook?.(); return state.stored },
    async reserve(receipt: any) { calls.push("reserve"); state.stored = { ...receipt }; state.reserveHook?.(); return state.reservation ?? { created: true, receipt: { ...receipt } } },
    async finish(receipt: any) { calls.push("finish"); state.finishHook?.(); if (state.failFinish) throw new Error("private-finish"); finishes.push(receipt); state.stored = receipt },
  }
  const activityStore = { async append(entry: any) { calls.push(`activity-${entry.status}`); activity.push(entry); if (entry.status === "pending") { state.pendingHook?.(); if (state.failPending) throw new Error("private-pending") } if (entry.status === "completed" && state.failCompleted) throw new Error("private-completed") }, async list() { throw new Error("must not list activity") } }
  const options = { client, authority, policy, operationStore, activityStore, planKey: new Uint8Array(KEY), expectedApplicationId: APP, expectedBotId: BOT, clock: () => new Date(NOW), randomId: () => "target-change-activity-1" }
  return { h, state, request, client, authority, policy, operationStore, options, activity, finishes, calls, changed, service: new h.InviteTargetChangeService(options) }
}
function privateError(error: unknown): boolean { assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-|user_id\n/u); return true }

test("reviewed executor reserves and audits before one actual delta mutation and exact preserved readback", async () => {
  const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
  assert.deepEqual(plan.changedUserIds, ["3"])
  assert.equal(plan.before.userCount, 2); assert.equal(plan.after.userCount, 3)
  assert.equal(plan.writeRequired, true); assert.equal(plan.reviewReasonSentToDiscord, false)
  assert.doesNotMatch(JSON.stringify(plan), new RegExp(CODE))
  const result = await f.service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(result.changedUserCount, 1)
  assert.deepEqual(f.changed, [{ action: "add", userIds: ["3"] }])
  assert.equal(f.finishes[0]?.status, "completed"); assert.equal(f.finishes[0]?.resourceId, CHANNEL)
  assert.ok(f.calls.indexOf("activity-pending") < f.calls.indexOf("mutate"))
  assert.equal(f.activity[0]?.status, "pending"); assert.equal(f.activity.at(-1)?.verification, "match")
  assert.doesNotMatch(JSON.stringify([f.activity, f.finishes]), /private-|Review recipient|"userIds"|"changedUserIds"|identityDigest|authorityDigest|user_id/u)
})

test("no-op has zero changed IDs and never reserves audits or mutates", async () => {
  const f = await fixture(); f.request.userIds = ["2"]
  const plan = await f.service.plan(APP, BOT, f.request), result = await f.service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(plan.status, "already-current"); assert.equal(result.status, "already-current")
  assert.equal(result.activityId, null); assert.equal(result.changedUserCount, 0); assert.equal(result.mutationAcknowledged, false)
  assert.deepEqual(f.activity, []); assert.deepEqual(f.finishes, []); assert.deepEqual(f.changed, [])
})

test("plan digest ignores clock and historical job observations but binds uses and actual authority", async () => {
  const f = await fixture(), first = await f.service.plan(APP, BOT, f.request)
  f.state.job = { status: 3, total_users: 4294967295, processed_users: 1, created_at: NOW, completed_at: null, error_message: "private-history" }
  const next = await f.service.plan(APP, BOT, f.request)
  assert.equal(first.digest, next.digest)
  f.state.uses = 1
  assert.notEqual((await f.service.plan(APP, BOT, f.request)).digest, first.digest)
  f.state.job.status = 1
  await assert.rejects(f.service.plan(APP, BOT, f.request), privateError)
})

test("inputs pins known-code reasons missing ports and existing receipts refuse before selected reads", async () => {
  const f = await fixture()
  await assert.rejects(f.service.plan("101", BOT, f.request))
  for (const port of ["getInviteTargetUsersForAudit", "getInviteTargetUsersJobStatusForAudit", "changeInviteTargetUsersForManagement"] as const) {
    const g = await fixture(); Object.assign(g.client, { [port]: undefined }); await assert.rejects(g.service.plan(APP, BOT, g.request)); assert.deepEqual(g.calls, [])
  }
  await assert.rejects(f.service.plan(APP, BOT, { ...f.request, auditReason: `Reason includes ${CODE}` }), privateError)
  assert.deepEqual(f.changed, [])
  const g = await fixture(); g.state.stored = { kind: "foreign" }
  await assert.rejects(g.service.execute(APP, BOT, g.request, `hmac-sha256:${"a".repeat(64)}`), error => { assert.ok(error instanceof g.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "blocked-operation-conflict"); return true })
  assert.deepEqual(g.calls, ["get"])
})

test("pending scope authority set drift and abort stop dispatch and record only owned failure", async () => {
  for (const mode of ["scope", "authority", "set", "uses", "abort"] as const) {
    const f = await fixture(), controller = new AbortController(), plan = await f.service.plan(APP, BOT, f.request)
    f.state.pendingHook = () => { if (mode === "scope") f.state.allowed = false; if (mode === "authority") f.state.authority = "c"; if (mode === "set") f.state.users = ["1", "2", "4"]; if (mode === "uses") f.state.uses = 1; if (mode === "abort") controller.abort(new Error("private-abort")) }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest, { signal: controller.signal }), privateError)
    assert.deepEqual(f.changed, []); assert.equal(f.finishes.at(-1)?.status, "failed")
  }
})

test("foreign pending receipt and forged reservation responses never dispatch or finish foreign state", async () => {
  for (const mode of ["audit-theft", "last-theft", "forged", "accessor"] as const) {
    const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
    if (mode === "audit-theft") f.state.pendingHook = () => { f.state.stored = { ...f.state.stored, activityId: "foreign" } }
    if (mode === "last-theft") f.state.getHook = () => { if (f.calls.filter(call => call === "get").length >= 4) f.state.stored = { ...f.state.stored, activityId: "foreign" } }
    if (mode === "forged") f.state.reservation = { created: true, receipt: {} }
    let callbacks = 0
    if (mode === "accessor") f.state.reservation = Object.defineProperty({}, "created", { enumerable: true, get() { callbacks++; return true } })
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), privateError)
    assert.deepEqual(f.changed, []); assert.deepEqual(f.finishes, []); assert.equal(callbacks, 0)
  }
})

test("definite numeric4xx refusals fail while ambiguous transport or malformed acknowledgements stay uncertain", async () => {
  for (const [status, wanted] of [[403, "failed"], [408, "uncertain"], [429, "uncertain"], [503, "uncertain"]] as const) {
    const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
    f.state.mutationError = new DiscordApiError({ message: "private-provider", method: "PUT", route: "/private-code", status, code: 50013 })
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { privateError(error); assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, wanted); return true })
    assert.equal(f.changed.length, 1); assert.equal(f.finishes.at(-1)?.status, wanted)
  }
  for (const mode of ["network", "ack", "mismatch", "identity", "decrease", "processing"] as const) {
    const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
    if (mode === "network") f.state.mutationError = new Error("private-network")
    if (mode === "ack") f.state.acknowledgement = {}
    if (mode === "mismatch") f.state.skipChange = true
    f.state.mutateHook = () => { if (mode === "identity") f.state.identity = "c"; if (mode === "decrease") f.state.uses = -1; if (mode === "processing") f.state.job.status = 1 }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); return true })
    assert.equal(f.changed.length, 1)
  }
})

test("acknowledged exact readback permits consumption increase and reports final store or activity failures", async () => {
  const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
  f.state.mutateHook = () => { f.state.uses = 1 }
  assert.equal((await f.service.execute(APP, BOT, f.request, plan.digest)).status, "completed")
  for (const mode of ["finish", "audit", "pending"] as const) {
    const g = await fixture(), reviewed = await g.service.plan(APP, BOT, g.request)
    g.state.failFinish = mode === "finish"; g.state.failCompleted = mode === "audit"; g.state.failPending = mode === "pending"
    await assert.rejects(g.service.execute(APP, BOT, g.request, reviewed.digest), error => { privateError(error); assert.ok(error instanceof g.h.InviteTargetChangeExecutionError); if (mode === "finish") assert.equal(error.result.status, "completed-operation-record-failed"); if (mode === "audit") assert.equal(error.result.status, "completed-audit-failed"); return true })
    assert.equal(g.changed.length, mode === "pending" ? 0 : 1)
  }
})

test("preflight store policy and activity-id failures expose only fixed private errors", async () => {
  for (const phase of ["get", "policy", "random"] as const) {
    const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
    let service = f.service
    if (phase === "get") f.operationStore.get = async () => { throw new Error("private-get-failure") }
    if (phase === "policy") f.state.allowed = false
    if (phase === "random") service = new f.h.InviteTargetChangeService({ ...f.options, randomId() { throw new Error("private-random-failure") } })
    await assert.rejects(service.execute(APP, BOT, f.request, plan.digest), privateError)
    assert.deepEqual(f.changed, [])
  }
})

test("public plan keeps acknowledgement within role review and never adds a raw request field", async () => {
  const f = await fixture()
  f.authority.reviewInviteTargetChangeAuthority = async () => ({ code: CODE, invite: { type: 0, guildId: GUILD, channelId: CHANNEL, inviterUserId: "600", createdAt: "2026-11-23T00:00:00.000Z", expiresAt: "2026-11-23T01:00:00.000Z", maxAgeSeconds: 3600, maxUses: 100, uses: 0, temporaryMembership: false, flags: 0, roleIds: [], target: { kind: "ordinary" } }, access: { complete: true, manageGuild: true, botIsGuildOwner: false, botAdministrator: false, basis: "local-guild-owner-or-manage-guild", manageRoles: false }, roleAssignment: { kind: "none" }, identityDigest: `hmac-sha256:${"a".repeat(64)}`, authorityDigest: `hmac-sha256:${"b".repeat(64)}` })
  const plan = await f.service.plan(APP, BOT, { ...f.request, acknowledgePersistentGrants: true })
  assert.equal(Object.hasOwn(plan, "acknowledgePersistentGrants"), false)
})

test("captured key pins caller data and optional ports cannot change authority across identity awaits", async () => {
  const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
  f.options.planKey.fill(9); f.options.expectedApplicationId = "101"; f.options.expectedBotId = "201"
  f.state.identityHook = () => {
    f.request.userIds = ["4"]; f.request.auditReason = CODE
    f.client.getInviteTargetUsersForAudit = async () => { throw new Error("private-replaced-csv") }
    f.client.getInviteTargetUsersJobStatusForAudit = async () => { throw new Error("private-replaced-job") }
    f.client.changeInviteTargetUsersForManagement = async () => { throw new Error("private-replaced-mutation") }
  }
  const result = await f.service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.deepEqual(f.changed, [{ action: "add", userIds: ["3"] }])
  assert.deepEqual(result.changedUserIds, ["3"])
})

test("native key copying and hostile receipt or provider values execute no caller callbacks", async () => {
  const f = await fixture(), decorated = new Uint8Array(KEY)
  let callbacks = 0
  for (const key of ["byteLength", "buffer", "constructor", Symbol.iterator]) Object.defineProperty(decorated, key, { get() { callbacks++; throw new Error("private-key") } })
  const service = new f.h.InviteTargetChangeService({ ...f.options, planKey: decorated })
  assert.equal((await service.plan(APP, BOT, f.request)).writeRequired, true)
  const detached = new Uint8Array(KEY); structuredClone(detached.buffer, { transfer: [detached.buffer] })
  for (const key of [detached, new Uint8Array(new SharedArrayBuffer(32)), new Uint8Array(31), new Uint8Array(1025), new Proxy(decorated, { get() { callbacks++; return undefined } })]) assert.throws(() => new f.h.InviteTargetChangeService({ ...f.options, planKey: key }), privateError)
  for (const source of ["provider", "receipt", "request", "options"] as const) {
    const g = await fixture(), plan = await g.service.plan(APP, BOT, g.request)
    if (source === "provider") g.client.getInviteTargetUsersJobStatusForAudit = async () => Object.defineProperty({}, "status", { enumerable: true, get() { callbacks++; return 0 } })
    if (source === "receipt") g.state.pendingHook = () => { g.state.stored = new Proxy(g.state.stored, { ownKeys() { callbacks++; return [] } }) }
    const request = source === "request" ? Object.defineProperty({ ...g.request }, "userIds", { enumerable: true, get() { callbacks++; return ["3"] } }) : g.request
    const options = source === "options" ? Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return undefined } }) : {}
    await assert.rejects(g.service.execute(APP, BOT, request, plan.digest, options), privateError)
    assert.deepEqual(g.changed, [])
  }
  assert.equal(callbacks, 0)
})

test("last awaited ownership read rechecks cancellation local scope and exact pending identity", async () => {
  for (const mode of ["abort", "scope", "foreign"] as const) {
    const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request), controller = new AbortController()
    let callbacks = 0
    f.state.getHook = () => {
      if (f.calls.filter(call => call === "get").length !== 4) return
      if (mode === "abort") { Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } }); controller.abort(new Proxy({}, { get() { callbacks++; return "private-abort" } })) }
      if (mode === "scope") f.state.allowed = false
      if (mode === "foreign") f.state.stored = { ...f.state.stored, planDigest: `hmac-sha256:${"f".repeat(64)}` }
    }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest, { signal: controller.signal }), privateError)
    assert.deepEqual(f.changed, []); assert.equal(callbacks, 0)
    if (mode === "foreign") assert.deepEqual(f.finishes, [])
  }
})

test("an acknowledged desired set cannot rescue role authority drift or terminal ownership theft", async () => {
  for (const mode of ["authority", "terminal-theft"] as const) {
    const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
    f.state.mutateHook = () => {
      if (mode === "authority") f.state.authority = "c"
      else f.state.getHook = () => { f.state.stored = { ...f.state.stored, activityId: "foreign-after-write" } }
    }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); return true })
    assert.equal(f.changed.length, 1)
    if (mode === "terminal-theft") assert.deepEqual(f.finishes, [])
  }
})

test("grant review acknowledgement and full role proof stay bound without creation or caller role IDs", async () => {
  const f = await fixture(), original = await f.authority.reviewInviteTargetChangeAuthority(APP, BOT, { guildId: GUILD, channelId: CHANNEL, inviteRef: f.request.inviteRef })
  const roleAssignment = { kind: "grant", acknowledgePersistentGrants: true, roleIds: ["500"], persistence: "manual-removal-required", assignedRoles: [{ id: "500", name: "reviewed-role", highRiskPermissions: [], permissionNames: [], permissions: "0", position: 1 }], channelEvidence: { gatewayChannelCount: 1, httpChannelCount: 1, httpMode: "full", layoutRevision: 1, layoutUpdatedAt: NOW, metadataCoverage: "complete", obfuscatedChannelCount: 0, trustedMetadataCount: 1 }, highRiskPermissionGains: [], impact: { coverage: { evaluatedChannelCount: 1, status: "complete", totalChannelCount: 1, unsupportedChannels: [] }, changedChannels: 0, channels: [], evaluatedChannels: 1, guildPermissions: { added: [], before: [], after: [] }, projection: "minimum-new-member" } }
  f.authority.reviewInviteTargetChangeAuthority = async (_app: string, _bot: string, context: any) => {
    assert.deepEqual(Object.keys(context).sort(), context.acknowledgePersistentGrants === true ? ["acknowledgePersistentGrants", "channelId", "guildId", "inviteRef"] : ["channelId", "guildId", "inviteRef"])
    return { ...original, invite: { ...original.invite, roleIds: ["500"] }, access: { ...original.access, manageRoles: true }, roleAssignment }
  }
  await assert.rejects(f.service.plan(APP, BOT, f.request), privateError)
  const request = { ...f.request, acknowledgePersistentGrants: true as const }, plan = await f.service.plan(APP, BOT, request)
  assert.deepEqual(plan.roleAssignment, roleAssignment)
  assert.equal(Object.hasOwn(plan, "acknowledgePersistentGrants"), false)
  assert.equal((await f.service.execute(APP, BOT, request, plan.digest)).status, "completed")
  assert.doesNotMatch(JSON.stringify([f.activity, f.finishes]), /assignedRoles|roleIds|reviewed-role|channelEvidence|Review recipient/u)
})

test("guest flag review reports the voice invitation with unverified membership semantics and binds the flag", async () => {
  const f = await fixture(), ordinary = await f.service.plan(APP, BOT, f.request)
  f.state.flags = 1
  const guest = await f.service.plan(APP, BOT, f.request)
  assert.match(guest.warnings.join(" "), /guest invite for a voice channel/u)
  assert.match(guest.warnings.join(" "), /membership\/acceptance behavior remains unverified/u)
  assert.notEqual(guest.digest, ordinary.digest)
})

test("clock and historical job metadata drift do not stale a plan but valid consumption decrease refuses", async () => {
  const f = await fixture(); let now = NOW
  const service = new f.h.InviteTargetChangeService({ ...f.options, clock: () => new Date(now) })
  const first = await service.plan(APP, BOT, f.request)
  now = "2026-11-23T00:10:01.000Z"
  const next = await service.plan(APP, BOT, f.request)
  assert.notEqual(first.createdAt, next.createdAt); assert.equal(first.digest, next.digest)
  const g = await fixture(); g.state.uses = 2
  const plan = await g.service.plan(APP, BOT, g.request)
  g.state.mutateHook = () => { g.state.uses = 1 }
  await assert.rejects(g.service.execute(APP, BOT, g.request, plan.digest), error => { assert.ok(error instanceof g.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); return true })
})

test("actual InviteService native authority drives execution without creation or file authority", async () => {
  const f = await fixture()
  const forbidden = async (): Promise<never> => { throw new Error("Creation and file authority must not run") }
  const authority = new InviteService({
    client: {
      async getGuild() { return { id: GUILD, name: "integration-guild", owner_id: "900" } },
      async getGuildMember() { return { user: { id: BOT, username: "integration-bot", bot: true }, roles: ["500"] } },
      async getGuildRoles() { return [{ id: GUILD, name: "@everyone", position: 0, managed: false, permissions: "0" }, { id: "500", name: "manager", position: 1, managed: false, permissions: DISCORD_PERMISSIONS.MANAGE_GUILD.toString() }] },
      async getGuildChannels() { return [{ id: CHANNEL, guild_id: GUILD, name: "integration-channel", type: 0, parent_id: null, position: 0, permission_overwrites: [] }] },
      async listGuildInvitesForTargetChange() { return [{ type: 0, code: CODE, guild_id: GUILD, guild: { id: GUILD }, channel: { id: CHANNEL, guild_id: GUILD }, inviter: { id: "600" }, created_at: "2026-11-23T00:00:00.000Z", expires_at: "2026-11-23T01:00:00.000Z", max_age: 3600, max_uses: 100, uses: f.state.uses, temporary: false, flags: 0, roles: [] }] },
      createChannelInvite: forbidden, deleteInvite: forbidden, getGuildVanityUrl: forbidden, getInvite: forbidden, getInviteTargetUserIds: forbidden, getInviteTargetUsersJobStatus: forbidden, listGuildInvites: forbidden,
    },
    policy: { assertInviteTargetChangeAllowed: f.policy.assertInviteTargetChangeAllowed, assertGuildInviteAuditable() { throw new Error("Wrong audit gate") }, assertGuildInviteCreatable() { throw new Error("Wrong creation gate") }, assertGuildInviteDeletable() { throw new Error("Wrong deletion gate") }, assertInviteRoleAssignmentAllowed() { throw new Error("Role-free invite must not require grants") } },
    activityStore: f.options.activityStore, operationStore: f.options.operationStore, planKey: new Uint8Array(KEY), clock: () => new Date(NOW),
  })
  const service = new f.h.InviteTargetChangeService({ ...f.options, authority })
  const plan = await service.plan(APP, BOT, f.request)
  assert.equal(plan.roleAssignment.kind, "none")
  assert.equal((await service.execute(APP, BOT, f.request, plan.digest)).status, "completed")
  assert.deepEqual(f.changed, [{ action: "add", userIds: ["3"] }])
})

test("complete10000-user observation stays private while a bounded1000-user native delta executes", async () => {
  const f = await fixture()
  f.state.users = Array.from({ length: 9000 }, (_, i) => String(i + 1))
  f.request.userIds = Array.from({ length: 1000 }, (_, i) => String(i + 9001))
  f.state.userScope = [...f.request.userIds]
  const plan = await f.service.plan(APP, BOT, f.request)
  assert.equal(plan.before.userCount, 9000); assert.equal(plan.after.userCount, 10000)
  const result = await f.service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(result.observedUserCount, 10000); assert.equal(result.changedUserCount, 1000)
  assert.equal(f.changed[0]?.userIds.length, 1000)
  assert.doesNotMatch(JSON.stringify([f.activity, f.finishes]), /"userIds"|"changedUserIds"|user_id/u)
})

test("recipient removal scopes and dispatches only observed present IDs without revoking roles", async () => {
  const f = await fixture(); f.state.users = ["1", "2", "3", "4"]; f.state.userScope = ["4"]
  const request = { ...f.request, action: "remove" as const, userIds: ["99", "4"] }, plan = await f.service.plan(APP, BOT, request)
  assert.deepEqual(plan.changedUserIds, ["4"])
  const result = await f.service.execute(APP, BOT, request, plan.digest)
  assert.equal(result.afterUserCount, 3); assert.deepEqual(f.changed, [{ action: "remove", userIds: ["4"] }])
})

test("forged or proxy provider errors cannot execute callbacks or become definite failure evidence", async () => {
  for (const mode of ["proxy", "accessor"] as const) {
    const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
    let callbacks = 0
    f.state.mutationError = mode === "proxy" ? new Proxy({}, { getPrototypeOf() { callbacks++; return DiscordApiError.prototype }, get() { callbacks++; return 403 } }) : Object.create(DiscordApiError.prototype, { status: { get() { callbacks++; return 403 } } })
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); return true })
    assert.equal(callbacks, 0)
  }
})

test("matching recipient state never rescues an unacknowledged mutation or reuses its one-shot key", async () => {
  const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
  f.state.mutateHook = () => { f.state.users = ["1", "2", "3"] }
  f.state.mutationError = new Error("private-lost-ack")
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); assert.equal(error.result.mutationAcknowledged, false); return true })
  f.state.mutationError = null
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "blocked-operation-conflict"); return true })
  assert.equal(f.changed.length, 1)
})

test("stale signed plans and a deadline crossed during the last owned read refuse before dispatch", async () => {
  const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
  f.state.users.push("4")
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { assert.ok(error instanceof f.h.InviteTargetChangePlanChangedError); assert.equal(error.expectedDigest, plan.digest); assert.notEqual(error.actualDigest, plan.digest); return true })
  assert.deepEqual(f.activity, []); assert.deepEqual(f.changed, [])
  const g = await fixture(); let now = NOW
  const service = new g.h.InviteTargetChangeService({ ...g.options, clock: () => new Date(now) }), reviewed = await service.plan(APP, BOT, g.request)
  g.state.getHook = () => { if (g.calls.filter(call => call === "get").length === 4) now = "2026-11-23T01:00:00.000Z" }
  await assert.rejects(service.execute(APP, BOT, g.request, reviewed.digest), privateError)
  assert.deepEqual(g.changed, [])
})

test("late prototype serialization hooks refuse with zero callbacks and preserve pending uncertainty", async () => {
  for (const prototype of [Object.prototype, Array.prototype]) {
    const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request), previous = Object.getOwnPropertyDescriptor(prototype, "toJSON")
    let callbacks = 0, failure: unknown
    f.state.getHook = () => { if (f.calls.filter(call => call === "get").length === 4) Object.defineProperty(prototype, "toJSON", { configurable: true, get() { callbacks++; throw new Error("private-serialization") } }) }
    try { await f.service.execute(APP, BOT, f.request, plan.digest) } catch (error) { failure = error }
    finally { if (previous) Object.defineProperty(prototype, "toJSON", previous); else Reflect.deleteProperty(prototype, "toJSON") }
    assert.ok(failure instanceof f.h.InviteTargetChangeExecutionError)
    assert.equal(failure.result.status, "uncertain")
    assert.equal(callbacks, 0); assert.deepEqual(f.changed, []); assert.deepEqual(f.finishes, [])
  }
})

test("a generated activity ID cannot persist the resolved private invite code", async () => {
  const f = await fixture(), service = new f.h.InviteTargetChangeService({ ...f.options, randomId: () => CODE })
  const plan = await service.plan(APP, BOT, f.request)
  await assert.rejects(service.execute(APP, BOT, f.request, plan.digest), privateError)
  assert.deepEqual(f.activity, []); assert.deepEqual(f.finishes, []); assert.deepEqual(f.changed, [])
})

test("native cancellation after acknowledgement records uncertainty without exposing the abort reason", async () => {
  const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request), controller = new AbortController()
  let callbacks = 0
  f.state.mutateHook = () => controller.abort(new Proxy({}, { get() { callbacks++; return "private-abort" } }))
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest, { signal: controller.signal }), error => { privateError(error); assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); assert.equal(error.result.mutationAcknowledged, true); return true })
  assert.equal(f.changed.length, 1); assert.equal(callbacks, 0)
  assert.equal(f.finishes.at(-1)?.status, "uncertain"); assert.equal(f.finishes.at(-1)?.resourceId, CHANNEL)
})

test("exported error prototypes or constructor instances thrown by ports are never admitted as internal errors", async () => {
  const f = await fixture()
  const forged = [Object.create(f.h.InviteTargetChangeExecutionError.prototype), Object.create(f.h.InviteTargetChangePlanChangedError.prototype), new f.h.InviteTargetChangeExecutionError({ privateCapability: CODE }), new f.h.InviteTargetChangePlanChangedError(`hmac-sha256:${"a".repeat(64)}`, `hmac-sha256:${"b".repeat(64)}`)]
  for (const error of forged) {
    Object.defineProperties(error, { message: { value: CODE, enumerable: true, configurable: true }, privateCapability: { value: CODE, enumerable: true } })
    f.operationStore.get = async () => { throw error }
    await assert.rejects(f.service.execute(APP, BOT, f.request, `hmac-sha256:${"a".repeat(64)}`), observed => { privateError(observed); assert.notEqual(observed, error); return true })
  }
  assert.deepEqual(f.changed, []); assert.deepEqual(f.activity, [])
})

test("an internal error from another execute invocation does not carry admission into a later callback", async () => {
  const f = await fixture(); f.state.stored = { foreign: true }
  let previous: unknown
  try { await f.service.execute(APP, BOT, f.request, `hmac-sha256:${"a".repeat(64)}`) } catch (error) { previous = error }
  assert.ok(previous instanceof f.h.InviteTargetChangeExecutionError)
  Object.defineProperty(previous, "message", { value: CODE })
  f.operationStore.get = async () => { throw previous }
  await assert.rejects(f.service.execute(APP, BOT, f.request, `hmac-sha256:${"a".repeat(64)}`), error => { privateError(error); assert.notEqual(error, previous); return true })
  assert.deepEqual(f.changed, [])
})

test("dynamic role and channel labels cannot expose known capabilities or Discord invite URLs in a plan", async () => {
  for (const field of ["role", "channel"] as const) for (const text of [CODE, `prefix ${CODE} suffix`, "https://discord.gg/unrelated-capability"]) {
    const f = await fixture(), original = await f.authority.reviewInviteTargetChangeAuthority(APP, BOT, { guildId: GUILD, channelId: CHANNEL, inviteRef: f.request.inviteRef })
    const roleAssignment = { kind: "grant", acknowledgePersistentGrants: true, roleIds: ["500"], persistence: "manual-removal-required", assignedRoles: [{ id: "500", name: field === "role" ? text : "reviewed-role", highRiskPermissions: [], permissionNames: [], permissions: "0", position: 1 }], channelEvidence: { gatewayChannelCount: 1, httpChannelCount: 1, httpMode: "full", layoutRevision: 1, layoutUpdatedAt: NOW, metadataCoverage: "complete", obfuscatedChannelCount: 0, trustedMetadataCount: 1 }, highRiskPermissionGains: [], impact: { coverage: { evaluatedChannelCount: 1, status: "complete", totalChannelCount: 1, unsupportedChannels: [] }, changedChannels: 1, channels: [{ channelId: CHANNEL, channelName: field === "channel" ? text : "reviewed-channel", channelType: 0, changes: [] }], evaluatedChannels: 1, guildPermissions: { added: [], before: [], after: [] }, projection: "minimum-new-member" } }
    f.authority.reviewInviteTargetChangeAuthority = async () => ({ ...original, invite: { ...original.invite, roleIds: ["500"] }, access: { ...original.access, manageRoles: true }, roleAssignment })
    await assert.rejects(f.service.plan(APP, BOT, { ...f.request, acknowledgePersistentGrants: true }), error => { privateError(error); assert.doesNotMatch(String(error) + JSON.stringify(error), /discord\.gg/u); return true })
    assert.deepEqual(f.changed, []); assert.deepEqual(f.activity, [])
  }
})

test("local review reasons reject Discord invite URLs beyond the selected known code", async () => {
  const f = await fixture()
  for (const auditReason of ["Review https://discord.gg/unrelated-capability", "Review discord.com/invite/unrelated-capability", "Review DISCORDAPP.COM/invite/unrelated-capability"]) await assert.rejects(f.service.plan(APP, BOT, { ...f.request, auditReason }), error => { privateError(error); assert.doesNotMatch(String(error) + JSON.stringify(error), /unrelated-capability/u); return true })
  assert.deepEqual(f.changed, [])
})

test("native fixed-key plan digest is pinned before replacement lifecycle reuse", async () => {
  const f = await fixture(), plan = await f.service.plan(APP, BOT, f.request)
  assert.equal(plan.digest, "hmac-sha256:d09f35d4dd88fc53b462e5cab0fe06d694980efabd34ccc0f9ed0dab1961e8a1")
})

async function replacementFixture() {
  const f = await fixture()
  const state = { ...f.state, desired: ["2", "4"], observerJobs: [] as number[], observation: 0, replaced: [] as readonly string[][], sleeps: [] as number[], sleepHook: undefined as undefined | ((signal?: AbortSignal) => void), afterUpload: undefined as undefined | (() => void) }
  f.state.users = ["1", "2", "3"]
  const put: readonly string[][] = []
  const client = { ...f.client, async replaceInviteTargetUsersForManagement(code: string, ids: readonly string[]) { f.calls.push("replace"); assert.equal(code, CODE); (put as string[][]).push([...ids]); f.state.users = [...ids]; state.afterUpload?.() } }
  const policy = { ...f.policy, assertInviteTargetReplacementUsersChangeAllowed(added: readonly string[], removed: readonly string[]) { assert.deepEqual(added, ["4"]); assert.deepEqual(removed, ["1", "3"]) } }
  const originalJob = client.getInviteTargetUsersJobStatusForAudit
  client.getInviteTargetUsersJobStatusForAudit = async code => {
    if (put.length && state.observerJobs.length) { const status = state.observerJobs[Math.min(state.observation++, state.observerJobs.length - 1)]!; return { status, total_users: 999, processed_users: 999, created_at: null, completed_at: null, error_message: status === 3 ? "private-job-error" : null } }
    return originalJob(code)
  }
  const options = { ...f.options, client, policy, async sleep(ms: number, signal?: AbortSignal) { state.sleeps.push(ms); state.sleepHook?.(signal) } }
  return { ...f, state, baseState: f.state, client, policy, options, put, request: { ...f.request, action: "replace" as const, userIds: ["4", "2"] }, service: new f.h.InviteTargetChangeService(options) }
}

test("replacement shares one-shot pending lifecycle and polls processing before exact completed readback", async () => {
  const f = await replacementFixture(); f.state.observerJobs = [1, 0, 2]
  const plan = await f.service.plan(APP, BOT, f.request)
  assert.deepEqual(plan.addedUserIds, ["4"]); assert.deepEqual(plan.removedUserIds, ["1", "3"]); assert.deepEqual(plan.changedUserIds, ["1", "3", "4"])
  const result = await f.service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.deepEqual(f.put, [["2", "4"]]); assert.deepEqual(f.changed, [])
  assert.equal(result.verificationObservations, 3); assert.equal(result.completedJobObserved, true); assert.ok(typeof result.verificationElapsedMs === "number" && result.verificationElapsedMs >= 0)
  assert.deepEqual(f.state.sleeps, [1000, 1000]); assert.equal(f.activity[0].addedUserCount, 1); assert.equal(f.activity[0].removedUserCount, 2)
  assert.equal(f.calls.filter(call => call === "replace").length, 1)
  assert.doesNotMatch(JSON.stringify([f.activity, f.finishes]), /userIds|changedUserIds|user_id|private-native-change-code|Review recipient/u)
})

test("replacement no-op has no upload reservation activity or invented completion observation", async () => {
  const f = await replacementFixture(); f.baseState.users = ["2", "4"]
  const plan = await f.service.plan(APP, BOT, f.request), result = await f.service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(result.status, "already-current"); assert.deepEqual(result.addedUserIds, []); assert.deepEqual(result.removedUserIds, [])
  assert.equal(Object.hasOwn(result, "verificationObservations"), false); assert.equal(Object.hasOwn(result, "completedJobObserved"), false)
  assert.deepEqual(f.put, []); assert.deepEqual(f.activity, []); assert.deepEqual(f.finishes, [])
})

test("replacement selection is fail-closed without its own port and never requires the native mutation", async () => {
  const f = await replacementFixture(); delete (f.client as any).replaceInviteTargetUsersForManagement
  await assert.rejects(f.service.plan(APP, BOT, f.request), privateError); assert.deepEqual(f.calls, [])
  const g = await replacementFixture(); delete (g.client as any).changeInviteTargetUsersForManagement
  g.state.observerJobs = [2]
  const plan = await g.service.plan(APP, BOT, g.request)
  assert.equal((await g.service.execute(APP, BOT, g.request, plan.digest)).status, "completed")
})

test("replacement failed processing wrong set exhausted observations and authority drift stay uncertain with one PUT", async () => {
  for (const mode of ["failed", "processing", "wrong-set", "authority", "cancel", "lost-ack"] as const) {
    const f = await replacementFixture(), plan = await f.service.plan(APP, BOT, f.request), controller = new AbortController()
    f.state.observerJobs = mode === "failed" ? [3] : mode === "processing" ? [1] : [2]
    f.state.afterUpload = () => {
      if (mode === "wrong-set") f.baseState.users = ["1", "2", "3"]
      if (mode === "authority") f.baseState.authority = "c"
      if (mode === "cancel") controller.abort(new Proxy({}, { get() { throw new Error("private-abort") } }))
      if (mode === "lost-ack") throw new Error("private-upload-error")
    }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest, { signal: controller.signal }), error => { privateError(error); assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); return true })
    assert.equal(f.put.length, 1); assert.deepEqual(f.changed, [])
    if (mode === "processing" || mode === "wrong-set") assert.equal(f.state.sleeps.length, 9)
    assert.equal(f.finishes.at(-1)?.status, "uncertain")
  }
})

test("replacement observations reject a consumption decrease between attempts and before a later increase", async () => {
  for (const mode of ["between", "within-next"] as const) {
    const f = await replacementFixture(), original = f.authority.reviewInviteTargetChangeAuthority
    let postRead = 0
    f.authority.reviewInviteTargetChangeAuthority = async (app: string, bot: string, context: any) => {
      if (mode === "within-next" && f.put.length) { postRead++; if (postRead === 3) f.baseState.uses = 4; if (postRead === 4) f.baseState.uses = 6 }
      return original(app, bot, context)
    }
    const plan = await f.service.plan(APP, BOT, f.request)
    f.state.observerJobs = [1, 2]; f.state.afterUpload = () => { f.baseState.uses = 5 }
    if (mode === "between") f.state.sleepHook = () => { f.baseState.uses = 4 }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); return true })
    assert.equal(f.put.length, 1)
  }
})

test("replacement executes all20000 symmetric changes and retains verified fields on terminal recording failure", async () => {
  for (const failFinish of [false, true]) {
    const f = await replacementFixture(), before = Array.from({ length: 10000 }, (_, i) => String(i + 1)), desired = Array.from({ length: 10000 }, (_, i) => String(i + 10001))
    f.baseState.users = before; f.request.userIds = [...desired].reverse(); f.state.observerJobs = [2]
    f.policy.assertInviteTargetReplacementUsersChangeAllowed = (added, removed) => { assert.deepEqual(added, desired); assert.deepEqual(removed, before) }
    const plan = await f.service.plan(APP, BOT, f.request)
    assert.equal(plan.changedUserIds.length, 20000); assert.equal(plan.addedUserIds?.length, 10000); assert.equal(plan.removedUserIds?.length, 10000)
    f.baseState.failFinish = failFinish
    if (failFinish) await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "completed-operation-record-failed"); assert.equal((error.result.changedUserIds as string[]).length, 20000); assert.equal(error.result.completedJobObserved, true); return true })
    else { const result = await f.service.execute(APP, BOT, f.request, plan.digest); assert.equal(result.changedUserCount, 20000); assert.equal(result.observedUserCount, 10000); assert.equal(result.verificationObservations, 1) }
    assert.deepEqual(f.put, [desired]); assert.equal(f.activity[0].changedUserCount, 20000); assert.equal(f.activity[0].addedUserCount, 10000); assert.equal(f.activity[0].removedUserCount, 10000)
    assert.doesNotMatch(JSON.stringify(f.activity), /userIds|changedUserIds|user_id|private-native-change-code/u)
  }
})

test("replacement repeats own pending LAST and scope checks while captured caller and selected ports stay fixed", async () => {
  for (const mode of ["pending-foreign", "last-foreign", "last-scope", "last-abort", "captured"] as const) {
    const f = await replacementFixture(), plan = await f.service.plan(APP, BOT, f.request), controller = new AbortController()
    f.state.observerJobs = [2]
    if (mode === "pending-foreign") f.baseState.pendingHook = () => { f.baseState.stored = { ...f.baseState.stored, activityId: "foreign" } }
    if (mode === "last-foreign" || mode === "last-scope" || mode === "last-abort") f.baseState.getHook = () => {
      if (f.calls.filter(call => call === "get").length !== 4) return
      if (mode === "last-foreign") f.baseState.stored = { ...f.baseState.stored, resourceId: CHANNEL }
      if (mode === "last-scope") f.baseState.allowed = false
      if (mode === "last-abort") controller.abort(new Proxy({}, { get() { throw new Error("private-late-abort") } }))
    }
    if (mode === "captured") {
      f.options.planKey.fill(9); f.options.expectedApplicationId = "101"
      f.baseState.identityHook = () => { f.request.userIds = ["99"]; f.client.replaceInviteTargetUsersForManagement = async () => { throw new Error("private-new-port") } }
      assert.equal((await f.service.execute(APP, BOT, f.request, plan.digest)).status, "completed"); assert.deepEqual(f.put, [["2", "4"]])
    } else {
      await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest, { signal: controller.signal }), privateError); assert.deepEqual(f.put, [])
      if (mode.includes("foreign")) assert.deepEqual(f.finishes, [])
    }
  }
})

test("replacement uncertain observer failures expose only paired measured diagnostics after acknowledgement", async () => {
  for (const jobs of [[1], [3]]) {
    const f = await replacementFixture(), plan = await f.service.plan(APP, BOT, f.request)
    f.state.observerJobs = jobs
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => {
      assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); assert.equal(error.result.mutationAcknowledged, true)
      assert.equal(error.result.verificationObservations, jobs[0] === 1 ? 10 : 1)
      assert.ok(typeof error.result.verificationElapsedMs === "number" && error.result.verificationElapsedMs >= 0)
      assert.equal(Object.hasOwn(error.result, "completedJobObserved"), false); return true
    })
  }
})

test("replacement native verification deadline is composed after acknowledgement and cannot resend", async context => {
  const f = await replacementFixture(), plan = await f.service.plan(APP, BOT, f.request), timeouts: number[] = []
  const nativeTimeout = AbortSignal.timeout
  const timeout = context.mock.method(AbortSignal, "timeout", (milliseconds: number) => { timeouts.push(milliseconds); return nativeTimeout(1) })
  const url = new URL("../src/invite-target-change-service.ts", import.meta.url)
  url.searchParams.set("verification-deadline-test", "1")
  const isolated = await import(url.href)
  timeout.mock.restore()
  const service = new isolated.InviteTargetChangeService({ ...f.options, async sleep(milliseconds: number) { assert.equal(milliseconds, 1000); await new Promise(resolve => setTimeout(resolve, 10)) } })
  f.state.observerJobs = [1]
  await assert.rejects(service.execute(APP, BOT, f.request, plan.digest), (error: unknown) => { privateError(error); assert.ok(error instanceof isolated.InviteTargetChangeExecutionError); assert.equal((error as any).result.status, "uncertain"); assert.equal((error as any).result.mutationAcknowledged, true); return true })
  assert.deepEqual(timeouts, [30000]); assert.equal(f.put.length, 1); assert.deepEqual(f.changed, [])
})

test("native execution never reads replacement-only port or policy callbacks", async () => {
  const f = await fixture(); let callbacks = 0
  Object.defineProperty(f.client, "replaceInviteTargetUsersForManagement", { get() { callbacks++; throw new Error("private-replacement-port") } })
  Object.defineProperty(f.policy, "assertInviteTargetReplacementUsersChangeAllowed", { get() { callbacks++; throw new Error("private-replacement-policy") } })
  const plan = await f.service.plan(APP, BOT, f.request)
  assert.equal((await f.service.execute(APP, BOT, f.request, plan.digest)).status, "completed"); assert.equal(callbacks, 0)
})

test("replacement persistent-role review stays acknowledged and unchanged at every async observation", async () => {
  for (const drift of [false, true]) {
    const f = await replacementFixture(), original = await f.authority.reviewInviteTargetChangeAuthority(APP, BOT, { guildId: GUILD, channelId: CHANNEL, inviteRef: f.request.inviteRef })
    const role = { kind: "grant", acknowledgePersistentGrants: true, roleIds: ["500"], persistence: "manual-removal-required", assignedRoles: [{ id: "500", name: "reviewed-role", highRiskPermissions: [], permissionNames: [], permissions: "0", position: 1 }], channelEvidence: { gatewayChannelCount: 1, httpChannelCount: 1, httpMode: "complete", layoutRevision: 1, layoutUpdatedAt: NOW, metadataCoverage: "complete", obfuscatedChannelCount: 0, trustedMetadataCount: 1 }, highRiskPermissionGains: [], impact: { coverage: { evaluatedChannelCount: 1, status: "complete", totalChannelCount: 1, unsupportedChannels: [] }, changedChannels: 0, channels: [], evaluatedChannels: 1, guildPermissions: { added: [], before: [], after: [] }, projection: "minimum-new-member" } }
    f.authority.reviewInviteTargetChangeAuthority = async () => ({ ...original, invite: { ...original.invite, roleIds: ["500"] }, access: { ...original.access, manageRoles: true }, roleAssignment: role })
    await assert.rejects(f.service.plan(APP, BOT, f.request), privateError)
    const request = { ...f.request, acknowledgePersistentGrants: true as const }, plan = await f.service.plan(APP, BOT, request)
    f.state.observerJobs = [1, 2]
    if (drift) f.state.sleepHook = () => { role.assignedRoles[0]!.permissions = "1024" }
    if (drift) await assert.rejects(f.service.execute(APP, BOT, request, plan.digest), error => { assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); return true })
    else assert.equal((await f.service.execute(APP, BOT, request, plan.digest)).status, "completed")
    assert.equal(f.put.length, 1); assert.doesNotMatch(JSON.stringify([f.activity, f.finishes]), /reviewed-role|assignedRoles|roleIds/u)
  }
})

async function reusableFixture(mode: "add" | "replace", patch: Record<string, unknown> = {}, acknowledge = true) {
  const f = mode === "replace" ? await replacementFixture() : await fixture()
  const nativeState = "baseState" in f ? f.baseState : f.state
  if ("baseState" in f) f.state.observerJobs = [2]
  const contexts: any[] = [], original = f.authority.reviewInviteTargetChangeAuthority
  const omitted: string[] = []
  f.authority.reviewInviteTargetChangeAuthority = async (app: string, bot: string, context: any) => {
    contexts.push(context)
    const result = await original(app, bot, { guildId: context.guildId, channelId: context.channelId, inviteRef: context.inviteRef })
    const invite = { ...result.invite, ...patch }
    for (const key of omitted) delete invite[key]
    return { ...result, invite }
  }
  const request = { ...f.request, ...(acknowledge ? { acknowledgeReusableInvite: true as const } : {}) }
  return { ...f, request, nativeState, contexts, patch, omitted }
}

test("finite reusable acknowledgement is signed and forwarded while ordinary finite warnings shapes and digest remain pinned", async () => {
  const f = await reusableFixture("add")
  await assert.rejects(f.service.plan(APP, BOT, { ...f.request, acknowledgeReusableInvite: undefined } as never))
  const finite = await fixture(), baseline = await finite.service.plan(APP, BOT, finite.request)
  assert.equal(baseline.digest, "hmac-sha256:d09f35d4dd88fc53b462e5cab0fe06d694980efabd34ccc0f9ed0dab1961e8a1")
  const plan = await f.service.plan(APP, BOT, f.request)
  assert.notEqual(plan.digest, baseline.digest); assert.deepEqual(plan.warnings, baseline.warnings); assert.deepEqual(Object.keys(plan), Object.keys(baseline))
  assert.ok(f.contexts.every(context => context.acknowledgeReusableInvite === true))
  const { acknowledgeReusableInvite: ignored, ...withoutAck } = f.request; void ignored
  await assert.rejects(f.service.execute(APP, BOT, withoutAck, plan.digest)); assert.deepEqual(f.changed, []); f.contexts.length = 0
  const result = await f.service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(Object.hasOwn(result, "acknowledgeReusableInvite"), false); assert.equal(Object.hasOwn(plan, "acknowledgeReusableInvite"), false)
  assert.deepEqual(f.changed, [{ action: "add", userIds: ["3"] }]); assert.ok(f.contexts.every(context => Object.keys(context).sort().join(",") === "acknowledgeReusableInvite,channelId,guildId,inviteRef"))
})

test("native and replacement reusable policies require acknowledgement and retain exact null and high unlimited counters", async () => {
  for (const mode of ["add", "replace"] as const) for (const policy of ["age", "uses", "both"] as const) {
    const patch = { ...(policy !== "uses" ? { maxAgeSeconds: 0, expiresAt: null } : {}), ...(policy !== "age" ? { maxUses: 0 } : {}) }
    const f = await reusableFixture(mode, patch)
    if (policy !== "age") f.nativeState.uses = 2147483646
    const plan = await f.service.plan(APP, BOT, f.request)
    assert.equal(plan.invite.maxAgeSeconds, policy === "uses" ? 3600 : 0); assert.equal(plan.invite.expiresAt, policy === "uses" ? "2026-11-23T01:00:00.000Z" : null)
    assert.equal(plan.invite.maxUses, policy === "age" ? 100 : 0)
    assert.equal(plan.warnings.includes("Discord reports a never-expiring existing invite; reuse was acknowledged and continued validity is not guaranteed"), policy !== "uses")
    assert.equal(plan.warnings.includes("Discord reports an unlimited-use existing invite; reuse was acknowledged and continued validity is not guaranteed"), policy !== "age")
    if ("baseState" in f) f.state.afterUpload = () => { f.nativeState.uses++ }
    else f.nativeState.mutateHook = () => { f.nativeState.uses++ }
    const result = await f.service.execute(APP, BOT, f.request, plan.digest)
    assert.equal(result.status, "completed"); assert.equal(result.mutationAcknowledged, true)
    assert.ok(f.contexts.length >= 6); assert.ok(f.contexts.every(context => context.acknowledgeReusableInvite === true))
    if ("put" in f) { assert.deepEqual(f.put, [["2", "4"]]); assert.deepEqual(f.changed, []) }
    else assert.deepEqual(f.changed, [{ action: "add", userIds: ["3"] }])
    assert.doesNotMatch(JSON.stringify([f.activity, f.finishes, result]), /acknowledgeReusableInvite|maxAgeSeconds|maxUses|expiresAt|user_id/u)
  }
})

test("reusable native-view validation refuses missing acknowledgement omitted null inconsistent limits and exhausted counters", async () => {
  for (const mode of ["add", "replace"] as const) {
    for (const patch of [{ maxAgeSeconds: 0, expiresAt: null }, { maxUses: 0 }, { maxAgeSeconds: 0, expiresAt: null, maxUses: 0 }]) {
      const f = await reusableFixture(mode, patch, false)
      await assert.rejects(f.service.plan(APP, BOT, f.request), privateError); assert.equal(f.calls.includes("csv"), false); assert.deepEqual(f.changed, [])
    }
    for (const patch of [{ maxAgeSeconds: 0 }, { maxAgeSeconds: 1, expiresAt: null }, { maxAgeSeconds: -0, expiresAt: null }, { maxAgeSeconds: -1 }, { maxAgeSeconds: 604801 }, { maxAgeSeconds: null }, { maxUses: 0, uses: -1 }, { maxUses: 0, uses: -0 }, { maxUses: 0, uses: 2147483648 }, { maxUses: 0, uses: null }, { maxUses: 0, uses: undefined }, { maxUses: -1 }, { maxUses: 101 }, { maxUses: 100, uses: 100 }, { maxUses: null }, { createdAt: "2026-11-23T00:11:00.000Z" }]) {
      const f = await reusableFixture(mode, patch)
      await assert.rejects(f.service.plan(APP, BOT, f.request), privateError); assert.deepEqual(f.changed, [])
    }
    const omitted = await reusableFixture(mode, { maxAgeSeconds: 0 }); omitted.omitted.push("expiresAt")
    await assert.rejects(omitted.service.plan(APP, BOT, omitted.request), privateError); assert.deepEqual(omitted.changed, [])
  }
})

test("reusable policy and counter drift preserve predispatch refusal and postdispatch uncertainty in both modes", async () => {
  for (const mode of ["add", "replace"] as const) for (const timing of ["pending", "after"] as const) for (const drift of ["policy", "counter-decrease", "counter-overflow"] as const) {
    const f = await reusableFixture(mode, { maxAgeSeconds: 0, expiresAt: null, maxUses: 0 }); f.nativeState.uses = 2147483646
    const plan = await f.service.plan(APP, BOT, f.request)
    const change = () => { if (drift === "policy") { f.patch.maxAgeSeconds = 3600; f.patch.expiresAt = "2026-11-23T01:00:00.000Z" }; if (drift === "counter-decrease") f.nativeState.uses--; if (drift === "counter-overflow") f.nativeState.uses = 2147483648 }
    if (timing === "pending") f.nativeState.pendingHook = change
    else if ("baseState" in f) f.state.afterUpload = change
    else f.nativeState.mutateHook = change
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { privateError(error); assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, timing === "pending" ? "failed" : "uncertain"); return true })
    assert.equal("put" in f ? f.put.length : f.changed.length, timing === "pending" ? 0 : 1)
  }
})

test("reusable replacement usage remains monotone across completed and processing observations", async () => {
  const f = await reusableFixture("replace", { maxAgeSeconds: 0, expiresAt: null, maxUses: 0 })
  f.nativeState.uses = 2147483645
  const plan = await f.service.plan(APP, BOT, f.request)
  if (!("baseState" in f)) assert.fail("Replacement fixture must retain native state")
  f.state.observerJobs = [1, 2]; f.state.afterUpload = () => { f.nativeState.uses = 2147483646 }; f.state.sleepHook = () => { f.nativeState.uses = 2147483645 }
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); return true })
  assert.equal(f.put.length, 1)
})

test("reusable persistent role grants retain their separate acknowledgement and immutable grant review in both modes", async () => {
  for (const mode of ["add", "replace"] as const) for (const drift of [false, true]) {
    const f = await reusableFixture(mode, { maxAgeSeconds: 0, expiresAt: null, maxUses: 0 }), original = f.authority.reviewInviteTargetChangeAuthority
    const role = { kind: "grant", acknowledgePersistentGrants: true, roleIds: ["500"], persistence: "manual-removal-required", assignedRoles: [{ id: "500", name: "reusable reviewed role", highRiskPermissions: [], permissionNames: [], permissions: "0", position: 1 }], channelEvidence: { gatewayChannelCount: 1, httpChannelCount: 1, httpMode: "complete", layoutRevision: 1, layoutUpdatedAt: NOW, metadataCoverage: "complete", obfuscatedChannelCount: 0, trustedMetadataCount: 1 }, highRiskPermissionGains: [], impact: { coverage: { evaluatedChannelCount: 1, status: "complete", totalChannelCount: 1, unsupportedChannels: [] }, changedChannels: 0, channels: [], evaluatedChannels: 1, guildPermissions: { added: [], before: [], after: [] }, projection: "minimum-new-member" } }
    f.authority.reviewInviteTargetChangeAuthority = async (app: string, bot: string, context: any) => {
      const raw = await original(app, bot, context)
      return { ...raw, invite: { ...raw.invite, roleIds: ["500"] }, access: { ...raw.access, manageRoles: true }, roleAssignment: role }
    }
    await assert.rejects(f.service.plan(APP, BOT, f.request), privateError)
    const request = { ...f.request, acknowledgePersistentGrants: true as const }; f.contexts.length = 0
    const plan = await f.service.plan(APP, BOT, request)
    if (drift) {
      const change = () => { role.assignedRoles[0]!.permissions = "1024" }
      if ("baseState" in f) f.state.afterUpload = change
      else f.nativeState.mutateHook = change
      await assert.rejects(f.service.execute(APP, BOT, request, plan.digest), error => { assert.ok(error instanceof f.h.InviteTargetChangeExecutionError); assert.equal(error.result.status, "uncertain"); return true })
    } else assert.equal((await f.service.execute(APP, BOT, request, plan.digest)).status, "completed")
    assert.ok(f.contexts.every(context => context.acknowledgeReusableInvite === true && context.acknowledgePersistentGrants === true))
    assert.equal("put" in f ? f.put.length : f.changed.length, 1)
    assert.doesNotMatch(JSON.stringify([f.activity, f.finishes]), /reusable reviewed role|acknowledgeReusableInvite|assignedRoles|roleIds/u)
  }
})

test("reusable no-op still requires acknowledgement before review and emits no write records or completion proof", async () => {
  for (const mode of ["add", "replace"] as const) {
    const f = await reusableFixture(mode, { maxAgeSeconds: 0, expiresAt: null, maxUses: 0 })
    f.nativeState.users = [...f.request.userIds]
    const { acknowledgeReusableInvite: ignored, ...withoutAck } = f.request; void ignored
    await assert.rejects(f.service.plan(APP, BOT, withoutAck), privateError)
    const plan = await f.service.plan(APP, BOT, f.request), result = await f.service.execute(APP, BOT, f.request, plan.digest)
    assert.equal(plan.status, "already-current"); assert.equal(result.status, "already-current"); assert.equal(result.activityId, null)
    assert.deepEqual(f.changed, []); if ("put" in f) assert.deepEqual(f.put, [])
    assert.deepEqual(f.activity, []); assert.deepEqual(f.finishes, []); assert.equal(f.calls.includes("reserve"), false)
    for (const key of ["verificationObservations", "verificationElapsedMs", "completedJobObserved", "acknowledgeReusableInvite"]) assert.equal(Object.hasOwn(result, key), false)
  }
})

async function inheritedAcknowledgementApproval(acknowledgement: "acknowledgeReusableInvite" | "acknowledgePersistentGrants"): Promise<void> {
  for (const mode of ["add", "replace"] as const) for (const ownApproval of [false, true]) {
    const reusable = acknowledgement === "acknowledgeReusableInvite"
    const f = await reusableFixture(mode, reusable ? { maxAgeSeconds: 0, expiresAt: null, maxUses: 0 } : {}, reusable && ownApproval)
    const request = { ...f.request, ...(!reusable && ownApproval ? { acknowledgePersistentGrants: true as const } : {}) }
    const original = f.authority.reviewInviteTargetChangeAuthority, previous = Object.getOwnPropertyDescriptor(Object.prototype, acknowledgement)
    let callbacks = 0
    const role = { kind: "grant", acknowledgePersistentGrants: true, roleIds: ["500"], persistence: "manual-removal-required", assignedRoles: [{ id: "500", name: "captured acknowledgement role", highRiskPermissions: [], permissionNames: [], permissions: "0", position: 1 }], channelEvidence: { gatewayChannelCount: 1, httpChannelCount: 1, httpMode: "complete", layoutRevision: 1, layoutUpdatedAt: NOW, metadataCoverage: "complete", obfuscatedChannelCount: 0, trustedMetadataCount: 1 }, highRiskPermissionGains: [], impact: { coverage: { evaluatedChannelCount: 1, status: "complete", totalChannelCount: 1, unsupportedChannels: [] }, changedChannels: 0, channels: [], evaluatedChannels: 1, guildPermissions: { added: [], before: [], after: [] }, projection: "minimum-new-member" } }
    f.authority.reviewInviteTargetChangeAuthority = async (app: string, bot: string, context: any) => {
      const raw = await original(app, bot, context)
      Object.defineProperty(Object.prototype, acknowledgement, { configurable: true, get() { callbacks++; Reflect.deleteProperty(Object.prototype, acknowledgement); return true } })
      return reusable ? raw : { ...raw, invite: { ...raw.invite, roleIds: ["500"] }, access: { ...raw.access, manageRoles: true }, roleAssignment: role }
    }
    try {
      if (ownApproval) assert.equal((await f.service.plan(APP, BOT, request)).status, "planned")
      else { await assert.rejects(f.service.plan(APP, BOT, request), privateError); assert.equal(f.calls.includes("csv"), false) }
      assert.equal(callbacks, 0); assert.deepEqual(f.changed, []); if ("put" in f) assert.deepEqual(f.put, [])
    } finally { if (previous) Object.defineProperty(Object.prototype, acknowledgement, previous); else Reflect.deleteProperty(Object.prototype, acknowledgement) }
  }
}

test("mid-await inherited reusable acknowledgement cannot replace captured own approval", () => inheritedAcknowledgementApproval("acknowledgeReusableInvite"))
test("mid-await inherited persistent acknowledgement cannot replace captured own approval", () => inheritedAcknowledgementApproval("acknowledgePersistentGrants"))
