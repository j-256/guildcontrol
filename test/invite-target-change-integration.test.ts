import assert from "node:assert/strict"
import { chmod, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog } from "../src/activity-log.js"
import { DiscordClient } from "../src/discord-client.js"
import { WriteCoordinationQuarantinedError } from "../src/errors.js"
import { GatewayChannelLayoutStore } from "../src/gateway-channel-layout.js"
import { createInviteReference } from "../src/invite-service.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "100000000000000001", BOT = "200000000000000001", GUILD = "300000000000000001"
const CHANNEL = "400000000000000001", ROLE = "500000000000000001", GRANT = "600000000000000001", OTHER = "700000000000000001"
const A = "800000000000000001", B = "800000000000000002", C = "800000000000000003", D = "800000000000000004", OUTSIDE = "900000000000000001"
const CODE = "recipient-change-private-capability", PROFILE = "recipient-change-private-profile", REASON = "recipient-change-private-review-reason", PRIVATE_ERROR = "recipient-change-private-error"
const CHANNEL_LABEL = "recipient-change-channel-label"
const CONNECTOR_ROLE_LABEL = "Connector role", GRANT_ROLE_LABEL = "Reviewed grant"
const TOKEN = "synthetic-recipient-change-token", KEY = new Uint8Array(32).fill(7)
const CSV_PATH = `/invites/${CODE}/target-users`, JOB_PATH = `${CSV_PATH}/job-status`
type Action = "add" | "remove"
interface Options { roleGrant?: boolean; action?: Action; initial?: string[]; requested?: string[]; disabled?: boolean; wrongScope?: "guild" | "channel" | "read-channel" | "users"; omitRoles?: boolean; roleCapability?: boolean; userScope?: string[]; channelType?: number }

function assertPrivate(value: unknown): void { assert.doesNotMatch(typeof value === "string" ? value : JSON.stringify(value), new RegExp([CODE, PROFILE, REASON, PRIVATE_ERROR, TOKEN, "user_id"].join("|"))) }
function assertDurablePrivate(value: string): void {
  assertPrivate(value)
  for (const label of [CHANNEL_LABEL, CONNECTOR_ROLE_LABEL, GRANT_ROLE_LABEL]) assert.doesNotMatch(value, new RegExp(label))
}

test("recipient change durable privacy guard rejects role labels while permitting transient review labels", () => {
  for (const label of [CONNECTOR_ROLE_LABEL, GRANT_ROLE_LABEL]) {
    const leaked = JSON.stringify({ roleName: label })
    assert.throws(() => assertDurablePrivate(leaked))
    assert.doesNotThrow(() => assertPrivate(leaked))
  }
})

async function persisted(root: string): Promise<string> {
  const contents: string[] = []
  async function visit(path: string): Promise<void> { for (const entry of await readdir(path, { withFileTypes: true })) { const child = join(path, entry.name); if (entry.isDirectory()) await visit(child); else contents.push(await readFile(child, "utf8")) } }
  await visit(root)
  const text = contents.join("\n"); assertDurablePrivate(text); return text
}

async function fixture(context: test.TestContext, options: Options = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-target-change-integration-")))
  await chmod(root, 0o700); context.after(() => rm(root, { recursive: true, force: true }))
  let globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  context.after(() => assert.equal(globalCalls, 0))
  const now = new Date(), createdAt = new Date(now.getTime() - 60_000).toISOString(), expiresAt = new Date(now.getTime() + 3_540_000).toISOString()
  const channel = { id: CHANNEL, guild_id: GUILD, name: CHANNEL_LABEL, type: options.channelType ?? 0, position: 0, parent_id: null, permission_overwrites: [] }
  const state = {
    users: [...(options.initial ?? [A, B])], flags: 0, uses: 3, applicationId: APP,
    permission: P.MANAGE_GUILD | (options.roleGrant ? P.MANAGE_ROLES | P.VIEW_CHANNEL | P.SEND_MESSAGES : 0n), grantPermission: P.VIEW_CHANNEL | P.SEND_MESSAGES,
    job: { status: 0, total_users: 0, processed_users: 0, created_at: null, completed_at: null, error_message: null } as Record<string, unknown>,
    nativePatch: {} as Record<string, unknown>, mutationStatus: 204, nonempty204: false, applyMutation: true, csvReadsAtMutation: 0,
    onIdentity: undefined as undefined | (() => void), onCoordination: undefined as undefined | (() => void), onPending: undefined as undefined | (() => void), afterMutation: undefined as undefined | (() => void),
  }
  const calls: Array<{ method: string; path: string; body: unknown }> = []
  const mutations: Array<{ action: Action; userIds: string[] }> = []
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } })
  const native = () => ({ type: 0, code: CODE, guild: { id: GUILD }, guild_id: GUILD, channel: { id: CHANNEL, guild_id: GUILD, type: channel.type }, inviter: { id: OTHER, username: PROFILE }, max_age: 3600, max_uses: 100, uses: state.uses, flags: state.flags, temporary: false, created_at: createdAt, expires_at: expiresAt, ...(options.omitRoles ? {} : { roles: options.roleGrant ? [{ id: GRANT, name: GRANT_ROLE_LABEL }] : [] }), provider_unknown: PRIVATE_ERROR, ...state.nativePatch })
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (input, init) => {
    const url = new URL(String(input)), path = url.pathname.replace("/api/v10", ""), method = init?.method ?? "GET"
    assert.equal(url.origin, "https://discord.com"); assert.equal(url.search, ""); assert.equal(url.hash, "")
    assert.equal(new Headers(init?.headers).get("X-Audit-Log-Reason"), null)
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, path, body })
    if (path === "/applications/@me") { state.onIdentity?.(); return json({ id: state.applicationId, name: PROFILE, description: "", bot: { id: BOT, username: PROFILE, bot: true } }) }
    if (path === "/users/@me") return json({ id: BOT, username: PROFILE, bot: true })
    if (path === `/guilds/${GUILD}`) return json({ id: GUILD, name: PROFILE, owner_id: OTHER })
    if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, username: PROFILE, bot: true }, roles: [ROLE], pending: false, communication_disabled_until: null })
    if (path === `/guilds/${GUILD}/roles`) return json([{ id: GUILD, name: "@everyone", managed: false, position: 0, permissions: "0" }, { id: ROLE, name: CONNECTOR_ROLE_LABEL, managed: false, position: 10, permissions: state.permission.toString() }, ...(options.roleGrant ? [{ id: GRANT, name: GRANT_ROLE_LABEL, managed: false, position: 5, permissions: state.grantPermission.toString() }] : [])])
    if (path === `/guilds/${GUILD}/channels`) return json([channel])
    if (path === `/guilds/${GUILD}/invites`) return json([native()])
    if (path === CSV_PATH && method === "GET") return new Response(`\uFEFF"user_id"\r\n${[...state.users].reverse().map(id => `"${id}"`).join("\r\n")}\r\n`, { status: 200, headers: { "content-type": "text/csv" } })
    if (path === JOB_PATH && method === "GET") return json(state.job)
    if (path.startsWith(CSV_PATH + "/") && method !== "GET") {
      const suffix = path.slice(CSV_PATH.length + 1), single = suffix !== "bulk-add" && suffix !== "bulk-delete"
      const action: Action = single ? method === "PUT" ? "add" : "remove" : suffix === "bulk-add" ? "add" : "remove"
      assert.equal(method, single ? action === "add" ? "PUT" : "DELETE" : "POST")
      const userIds = single ? [suffix] : (body as { user_ids: string[] }).user_ids
      assert.deepEqual(body, single ? null : { user_ids: userIds }); mutations.push({ action, userIds })
      state.csvReadsAtMutation = calls.filter(call => call.path === CSV_PATH).length
      if (state.applyMutation) state.users = action === "add" ? [...new Set([...state.users, ...userIds])] : state.users.filter(id => !userIds.includes(id))
      state.afterMutation?.()
      if (state.mutationStatus !== 204) return new Response(JSON.stringify({ code: 50013, message: PRIVATE_ERROR }), { status: state.mutationStatus })
      const response = new Response(null, { status: 204 })
      if (state.nonempty204) Object.defineProperty(response, "text", { value: async () => PRIVATE_ERROR })
      return response
    }
    throw new Error(`Unexpected synthetic route ${method} ${path}`)
  } })
  const config = loadFixtureConfig({ token: TOKEN, identity: { applicationId: APP, botId: BOT }, capabilities: { inviteTargetChanges: !options.disabled, ...(options.roleGrant && options.roleCapability !== false ? { inviteRoleAssignment: true } : {}) }, gateway: { enabled: Boolean(options.roleGrant) }, readScope: { guildIds: [GUILD, OTHER], channelIds: [CHANNEL, OTHER] }, scopes: { inviteTargetChangeGuildIds: [options.wrongScope === "guild" ? OTHER : GUILD], inviteTargetChangeChannelIds: [options.wrongScope === "channel" ? OTHER : CHANNEL], inviteTargetUserIds: options.wrongScope === "users" ? [A] : options.userScope ?? [A, B, C, D], ...(options.roleGrant ? { inviteRoleIds: [GRANT] } : {}) }, storage: { auditFile: join(root, "activity.jsonl") } })
  if (options.wrongScope === "read-channel") config.allowedChannelIds = new Set([OTHER])
  const gateway = new GatewayChannelLayoutStore({ enabled: Boolean(options.roleGrant), guildIds: new Set([GUILD]) })
  if (options.roleGrant) assert.equal(gateway.ingestDispatch("GUILD_CREATE", { id: GUILD, channels: [channel] }), true)
  const key = new Uint8Array(KEY), activity = new JsonlActivityLog(config.auditFile)
  let coordinationCalls = 0
  function open() {
    const operationStore = new FileOperationStore(join(root, "operations")), coordinator = new FileWriteCoordinator(join(root, "coordination"), operationStore)
    const service = new ConnectorService({ config, client, gateway, operationStore, inviteOptions: { planKey: key }, writeCoordinator: { run(intent, operation, coordinationOptions) { coordinationCalls++; state.onCoordination?.(); return coordinator.run(intent, operation, coordinationOptions) } }, activityStore: { async append(entry) { await activity.append(entry); if (entry.status === "pending") state.onPending?.() }, list: activity.list.bind(activity) } })
    return { service, coordinator, operationStore }
  }
  const request = { guildId: GUILD, channelId: CHANNEL, inviteRef: createInviteReference(KEY, GUILD, CODE), action: options.action ?? "add", userIds: options.requested ?? [B, C], auditReason: REASON, operationKey: "recipient-change-integration-0001", ...(options.roleGrant ? { acknowledgePersistentGrants: true as const } : {}) }
  return { ...open(), root, key, config, gateway, activity, state, calls, mutations, request, restart: open, coordinationCalls: () => coordinationCalls }
}

function assertQualified(value: { atomicSnapshotVerified: false; externalConcurrencyExcluded: false; jobAttributionVerified: false; acceptanceDuringChangeExcluded: false; reviewReasonSentToDiscord: false }): void { assert.equal(value.atomicSnapshotVerified, false); assert.equal(value.externalConcurrencyExcluded, false); assert.equal(value.jobAttributionVerified, false); assert.equal(value.acceptanceDuringChangeExcluded, false); assert.equal(value.reviewReasonSentToDiscord, false) }

test("recipient change actual facade dispatches only actual single and bulk add/remove differences with independent authority", async context => {
  const cases = [{ action: "add", initial: [A, B], requested: [B, C], changed: [C] }, { action: "remove", initial: [A, B, C], requested: [B, C, OUTSIDE], changed: [B, C] }, { action: "add", initial: [A], requested: [C, B], changed: [B, C] }, { action: "remove", initial: [A, B], requested: [B], changed: [B] }] as const
  for (const roleGrant of [false, true]) for (const selection of cases) {
    const f = await fixture(context, { roleGrant, action: selection.action, initial: [...selection.initial], requested: [...selection.requested] })
    assert.equal(f.config.allowInviteCreation, false); assert.equal(f.config.allowInviteAudit, false); assert.equal(f.config.allowInviteTargetAudit, false); assert.deepEqual(f.config.inviteCapabilityRoots, [])
    assert.equal((f.state.permission & P.CREATE_INSTANT_INVITE) === 0n, true)
    const plan = await f.service.planInviteTargetChange(f.request)
    assert.deepEqual(plan.changedUserIds, selection.changed); assert.equal(plan.writeRequired, true); assertQualified(plan)
    assertPrivate({ ...plan, auditReason: "" }); assert.equal(plan.auditReason, REASON)
    assert.equal(plan.roleAssignment.kind, roleGrant ? "grant" : "none")
    const result = await f.service.executeInviteTargetChange(f.request, plan.digest)
    assert.equal(result.status, "completed"); assert.equal(result.mutationAcknowledged, true); assert.equal(result.readbackMatched, true)
    assert.deepEqual(result.changedUserIds, selection.changed); assert.equal(result.changedUserCount, selection.changed.length); assertQualified(result); assertPrivate(result)
    assert.deepEqual(f.mutations, [{ action: selection.action, userIds: [...selection.changed] }])
    const receipt = await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey))
    assert.ok(receipt); assert.equal(receipt.status, "completed"); assert.equal(receipt.resourceId, CHANNEL)
    const records = await f.activity.list(); assert.equal(records.skippedLines, 0); assert.deepEqual(records.entries.map(e => e.status).sort(), ["completed", "pending"])
    const chronological = (await readFile(f.config.auditFile, "utf8")).trim().split("\n").map(line => JSON.parse(line) as { status: string })
    assert.deepEqual(chronological.map(e => e.status), ["pending", "completed"])
    assert.equal((await f.coordinator.list()).claims.length, 0); assertPrivate(records); await persisted(f.root)
  }
})

test("recipient change actual facade preserves a complete larger aggregate through the maximum native bulk delta", async context => {
  const initial = Array.from({ length: 2000 }, (_, i) => String(800000000000000001n + BigInt(i)))
  const requested = Array.from({ length: 1000 }, (_, i) => String(800000000000002001n + BigInt(i)))
  const f = await fixture(context, { initial, requested: [...requested].reverse(), userScope: requested })
  const plan = await f.service.planInviteTargetChange(f.request)
  assert.equal(plan.before.userCount, 2000); assert.equal(plan.after.userCount, 3000); assert.equal(plan.changedUserIds.length, 1000)
  const result = await f.service.executeInviteTargetChange(f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(result.observedUserCount, 3000); assert.equal(result.changedUserCount, 1000)
  assert.deepEqual(f.mutations, [{ action: "add", userIds: requested }]); assertPrivate(result); await persisted(f.root)
})

test("recipient guest changes require an actual voice host and qualify membership semantics", async context => {
  const text = await fixture(context); text.state.flags = 1
  await assert.rejects(text.service.planInviteTargetChange(text.request)); assert.deepEqual(text.mutations, [])
  const contradictory = await fixture(context, { channelType: 2 }); contradictory.state.flags = 1; contradictory.state.nativePatch.channel = { id: CHANNEL, type: 0 }
  await assert.rejects(contradictory.service.planInviteTargetChange(contradictory.request)); assert.deepEqual(contradictory.mutations, [])
  for (const omitPartialType of [false, true]) {
    const voice = await fixture(context, { channelType: 2 }); voice.state.flags = 1
    if (omitPartialType) voice.state.nativePatch.channel = { id: CHANNEL }
    const plan = await voice.service.planInviteTargetChange(voice.request)
    assert.match(plan.warnings.join(" "), /guest invite for a voice channel/u)
    assert.match(plan.warnings.join(" "), /membership\/acceptance behavior remains unverified/u)
    const result = await voice.service.executeInviteTargetChange(voice.request, plan.digest)
    assert.equal(result.status, "completed"); assertPrivate(result); await persisted(voice.root)
  }
})

test("recipient change actual facade no-op avoids mutation coordination reservation and activity", async context => {
  const f = await fixture(context, { requested: [A, B] }), plan = await f.service.planInviteTargetChange(f.request)
  assert.equal(plan.status, "already-current"); assert.equal(plan.writeRequired, false); assert.deepEqual(plan.changedUserIds, [])
  const result = await f.service.executeInviteTargetChange(f.request, plan.digest)
  assert.equal(result.status, "already-current"); assert.equal(result.activityId, null); assert.equal(result.changedUserCount, 0); assert.equal(result.mutationAcknowledged, false)
  assert.equal(f.coordinationCalls(), 0); assert.deepEqual(f.mutations, []); assert.equal(await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey)), undefined)
  assert.equal((await f.activity.list()).entries.length, 0); assert.deepEqual(await readdir(f.root), []); assertPrivate(result)
})

test("recipient change actual facade captures caller pins shared key and native options before identity and coordination awaits", async context => {
  const first = await fixture(context), options = { signal: new AbortController().signal }, replacement = new AbortController()
  replacement.abort(PRIVATE_ERROR)
  first.state.onIdentity = () => { first.request.channelId = OTHER; first.request.userIds = [D]; options.signal = replacement.signal; first.config.expectedApplicationId = OTHER; first.config.expectedBotId = OTHER }
  first.key.fill(9)
  const captured = await first.service.planInviteTargetChange(first.request, options)
  assert.equal(captured.channelId, CHANNEL); assert.deepEqual(captured.changedUserIds, [C]); assert.equal(captured.applicationId, APP)
  const f = await fixture(context), plan = await f.service.planInviteTargetChange(f.request)
  f.state.onCoordination = () => { f.request.userIds = [D]; f.request.channelId = OTHER; f.config.expectedApplicationId = OTHER; f.config.expectedBotId = OTHER }
  const result = await f.service.executeInviteTargetChange(f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.deepEqual(result.changedUserIds, [C]); assert.deepEqual(f.mutations, [{ action: "add", userIds: [C] }])
  await persisted(f.root)
})

test("recipient change actual facade refuses exact location and malformed public proof before HTTP", async context => {
  for (const options of [{ disabled: true }, { wrongScope: "guild" as const }, { wrongScope: "channel" as const }, { wrongScope: "read-channel" as const }]) {
    const f = await fixture(context, options)
    await assert.rejects(f.service.planInviteTargetChange(f.request)); await assert.rejects(f.service.executeInviteTargetChange(f.request, `hmac-sha256:${"a".repeat(64)}`)); assert.deepEqual(f.calls, [])
  }
  const f = await fixture(context); let callbacks = 0
  for (const request of [{ ...f.request, inviteRef: CODE }, { ...f.request, operationKeyHash: "sha256:caller" }, Object.defineProperty({ ...f.request }, "userIds", { enumerable: true, get() { callbacks++; throw new Error(PRIVATE_ERROR) } })]) await assert.rejects(f.service.planInviteTargetChange(request as never))
  await assert.rejects(f.service.executeInviteTargetChange(f.request, "invalid"))
  const controller = new AbortController(); controller.abort(new Proxy({}, { get() { callbacks++; throw new Error(PRIVATE_ERROR) } }))
  await assert.rejects(f.service.planInviteTargetChange(f.request, { signal: controller.signal })); assert.equal(callbacks, 0); assert.deepEqual(f.calls, [])
  const scoped = await fixture(context, { wrongScope: "users" }); await assert.rejects(scoped.service.planInviteTargetChange(scoped.request)); assert.deepEqual(scoped.mutations, [])
})

test("recipient change actual facade refuses missing native role provenance and unavailable persistent role authority", async context => {
  for (const options of [{ omitRoles: true }, { roleGrant: true, roleCapability: false }]) {
    const f = await fixture(context, options); await assert.rejects(f.service.planInviteTargetChange(f.request)); assert.deepEqual(f.mutations, []); assert.equal((await f.activity.list()).entries.length, 0)
  }
  for (const nativePatch of [{ roles: null }, { target_user_id: A }, { target_application_id: OTHER }, { guild_scheduled_event_id: OTHER }, { role_ids: [GRANT] }, { max_age: 0, expires_at: null }]) {
    const malformed = await fixture(context); malformed.state.nativePatch = nativePatch
    await assert.rejects(malformed.service.planInviteTargetChange(malformed.request)); assert.deepEqual(malformed.mutations, [])
  }
  const f = await fixture(context, { roleGrant: true }), withoutAck = { ...f.request }
  delete withoutAck.acknowledgePersistentGrants
  await assert.rejects(f.service.planInviteTargetChange(withoutAck)); assert.deepEqual(f.mutations, [])
})

test("recipient change actual facade signed and postpending drift withhold every native mutation", async context => {
  const changed = await fixture(context), plan = await changed.service.planInviteTargetChange(changed.request)
  changed.state.users.push(D)
  await assert.rejects(changed.service.executeInviteTargetChange(changed.request, plan.digest)); assert.deepEqual(changed.mutations, [])
  for (const drift of ["set", "invite", "authority", "role", "processing", "uses", "abort"] as const) {
    const f = await fixture(context, { roleGrant: drift === "role" }), reviewed = await f.service.planInviteTargetChange(f.request), controller = new AbortController()
    f.state.onPending = () => { if (drift === "set") f.state.users.push(D); if (drift === "invite") f.state.flags = 1; if (drift === "authority") f.state.permission = 0n; if (drift === "role") f.state.grantPermission = 0n; if (drift === "processing") f.state.job.status = 1; if (drift === "uses") f.state.uses++; if (drift === "abort") controller.abort(PRIVATE_ERROR) }
    await assert.rejects(f.service.executeInviteTargetChange(f.request, reviewed.digest, { signal: controller.signal })); assert.deepEqual(f.mutations, [])
    const receipt = await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey)); assert.equal(receipt?.status, "failed"); await persisted(f.root)
  }
})

test("recipient change actual facade quarantines bad acknowledgements and postdispatch proof loss across restart", async context => {
  for (const failure of ["wrong-status", "nonempty204", "set", "invite", "authority", "role", "processing", "abort"] as const) {
    const f = await fixture(context, { roleGrant: failure === "role" }), plan = await f.service.planInviteTargetChange(f.request), controller = new AbortController()
    if (failure === "wrong-status") f.state.mutationStatus = 200
    if (failure === "nonempty204") f.state.nonempty204 = true
    if (failure === "set") f.state.applyMutation = false
    f.state.afterMutation = () => { if (failure === "invite") f.state.flags = 1; if (failure === "authority") f.state.permission = 0n; if (failure === "role") f.state.grantPermission = 0n; if (failure === "processing") f.state.job.status = 1; if (failure === "abort") controller.abort(PRIVATE_ERROR) }
    await assert.rejects(f.service.executeInviteTargetChange(f.request, plan.digest, { signal: controller.signal }), error => { assert.ok(error instanceof WriteCoordinationQuarantinedError); assert.equal((error.cause as { result?: { status?: string } }).result?.status, "uncertain"); assertPrivate(error); return true })
    assert.equal(f.mutations.length, 1)
    if (failure === "wrong-status" || failure === "nonempty204" || failure === "abort") assert.equal(f.calls.filter(call => call.path === CSV_PATH).length, f.state.csvReadsAtMutation)
    assert.equal((await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey)))?.status, "uncertain")
    const claims = await f.coordinator.list(); assert.equal(claims.claims.length, 1)
    const targets = claims.claims[0]!.targets
    assert.ok(targets.some(t => t.kind === "channel" && t.id === CHANNEL)); assert.ok(targets.some(t => t.kind === "guild-collection" && t.collection === "invites" && t.guildId === GUILD)); assert.ok(!targets.some(t => t.kind === "member" || t.kind === "application-collection"))
    if (failure === "role") assert.ok(targets.some(t => t.kind === "role" && t.id === GRANT))
    const records = await f.activity.list()
    assert.equal(records.skippedLines, 0); assert.deepEqual(records.entries.map(entry => entry.status).sort(), ["pending", "uncertain"])
    if (failure === "wrong-status") {
      const restarted = f.restart(), next = { ...f.request, action: "remove" as const, userIds: [C], operationKey: "recipient-change-integration-0002" }
      const nextPlan = await restarted.service.planInviteTargetChange(next)
      await assert.rejects(restarted.service.executeInviteTargetChange(next, nextPlan.digest), WriteCoordinationQuarantinedError)
      assert.equal(f.mutations.length, 1); assert.equal(await restarted.operationStore.get("invite-target-change", operationKeyHash(next.operationKey)), undefined)
    }
    await persisted(f.root)
  }
})

test("recipient change actual facade preserves monotone invite consumption and nullable historical job observations", async context => {
  const f = await fixture(context), plan = await f.service.planInviteTargetChange(f.request)
  f.state.job = { status: 3, total_users: 1, processed_users: 9, created_at: null, completed_at: null, error_message: PRIVATE_ERROR }
  assert.equal((await f.service.planInviteTargetChange(f.request)).digest, plan.digest)
  f.state.afterMutation = () => { f.state.uses++ }
  const result = await f.service.executeInviteTargetChange(f.request, plan.digest)
  assert.equal(result.status, "completed"); assertQualified(result); assertPrivate(result); await persisted(f.root)
})
