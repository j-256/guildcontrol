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
import type { InviteTargetReplacementRequest } from "../src/invite-target-replacement.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { FileWriteCoordinator, writeGuildCollectionTarget, writeResourceTarget } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "100000000000000001", BOT = "200000000000000001", GUILD = "300000000000000001"
const CHANNEL = "400000000000000001", ROLE = "500000000000000001", GRANT = "600000000000000001", OTHER = "700000000000000001"
const A = "800000000000000001", B = "800000000000000002", C = "800000000000000003", D = "800000000000000004"
const CODE = "replacement-private-capability", PROFILE = "replacement-private-profile", REASON = "replacement-private-review-reason", PRIVATE_ERROR = "replacement-private-provider-error"
const CHANNEL_LABEL = "Replacement channel", CONNECTOR_ROLE_LABEL = "Replacement connector role", GRANT_ROLE_LABEL = "Replacement grant role"
const TOKEN = "synthetic-replacement-token", KEY = new Uint8Array(32).fill(11)
const CSV_PATH = `/invites/${CODE}/target-users`, JOB_PATH = `${CSV_PATH}/job-status`
interface Options { roleGrant?: boolean; initial?: string[]; desired?: string[]; userScope?: string[]; disabled?: boolean; omitRoles?: boolean; roleCapability?: boolean; nativePolicy?: Record<string, unknown>; initialUses?: number; acknowledgeReusableInvite?: true }
function assertPrivate(value: unknown): void {
  assert.doesNotMatch(typeof value === "string" ? value : JSON.stringify(value), new RegExp([CODE, PROFILE, REASON, PRIVATE_ERROR, TOKEN, "user_id"].join("|")))
  if (value instanceof Error) { assertPrivate(String(value)); const cause: unknown = Object.getOwnPropertyDescriptor(value, "cause")?.value; if (cause !== undefined) assertPrivate(cause) }
}
function assertDurablePrivate(value: string): void { assertPrivate(value); for (const label of [CHANNEL_LABEL, CONNECTOR_ROLE_LABEL, GRANT_ROLE_LABEL]) assert.doesNotMatch(value, new RegExp(label)) }
async function persisted(root: string): Promise<string> {
  const contents: string[] = []
  async function visit(path: string): Promise<void> { for (const entry of await readdir(path, { withFileTypes: true })) { const child = join(path, entry.name); if (entry.isDirectory()) await visit(child); else contents.push(await readFile(child, "utf8")) } }
  await visit(root)
  function inspect(value: unknown): void {
    if (!value || typeof value !== "object") return
    if (Array.isArray(value)) { value.forEach(inspect); return }
    for (const [key, child] of Object.entries(value)) {
      assert.ok(!["userIds", "requestedUserIds", "addedUserIds", "removedUserIds", "changedUserIds", "auditReason", "csv", "code"].includes(key), `Durable field ${key} must remain absent`)
      inspect(child)
    }
  }
  for (const content of contents) {
    let documents: unknown[]
    try { documents = [JSON.parse(content)] } catch { documents = content.trim().split("\n").map(line => JSON.parse(line) as unknown) }
    documents.forEach(inspect)
  }

  const text = contents.join("\n"); assertDurablePrivate(text); return text
}
function job(status: number, count = 2): Record<string, unknown> { return { status, total_users: count, processed_users: status === 1 ? 0 : count, created_at: null, completed_at: null, error_message: status === 3 ? PRIVATE_ERROR : null } }
function qualified(value: { atomicSnapshotVerified: false; externalConcurrencyExcluded: false; jobAttributionVerified: false; acceptanceDuringChangeExcluded: false; reviewReasonSentToDiscord: false }): void {
  assert.equal(value.atomicSnapshotVerified, false); assert.equal(value.externalConcurrencyExcluded, false); assert.equal(value.jobAttributionVerified, false); assert.equal(value.acceptanceDuringChangeExcluded, false); assert.equal(value.reviewReasonSentToDiscord, false)
}
async function fixture(context: test.TestContext, options: Options = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-target-replacement-integration-")))
  await chmod(root, 0o700); context.after(() => rm(root, { recursive: true, force: true }))
  let globalCalls = 0, retryCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  context.after(() => { assert.equal(globalCalls, 0); assert.equal(retryCalls, 0) })
  const now = new Date(), createdAt = new Date(now.getTime() - 60_000).toISOString(), expiresAt = new Date(now.getTime() + 3_540_000).toISOString()
  const desired = [...(options.desired ?? [B, C])]
  const channel = { id: CHANNEL, guild_id: GUILD, name: CHANNEL_LABEL, type: 0, position: 0, parent_id: null, permission_overwrites: [] }
  const state = {
    users: [...(options.initial ?? [A, B])], uses: options.initialUses ?? 3, applicationId: APP, botId: BOT,
    permission: P.MANAGE_GUILD | (options.roleGrant ? P.MANAGE_ROLES | P.VIEW_CHANNEL | P.SEND_MESSAGES : 0n), grantPermission: P.VIEW_CHANNEL | P.SEND_MESSAGES,
    beforeJob: job(0, 0), postJobs: [job(2, desired.length)] as unknown[], postJobReads: 0, postCsvReads: 0,
    nativePatch: { ...options.nativePolicy } as Record<string, unknown>, mutationStatus: 204, nonempty204: false, networkFailure: false, applyMutation: true, csvUnavailable: false,
    afterMutation: undefined as undefined | (() => void), onPending: undefined as undefined | (() => void), onSleep: undefined as undefined | (() => void), onIdentity: undefined as undefined | (() => void), onCoordination: undefined as undefined | (() => void), onInventory: undefined as undefined | (() => void),
  }
  const calls: Array<{ method: string; path: string }> = [], uploads: string[][] = [], sleepCalls: number[] = []
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } })
  const native = () => ({ type: 0, code: CODE, guild: { id: GUILD }, guild_id: GUILD, channel: { id: CHANNEL, guild_id: GUILD, type: 0 }, inviter: { id: OTHER, username: PROFILE }, max_age: 3600, max_uses: 100, uses: state.uses, flags: 0, temporary: false, created_at: createdAt, expires_at: expiresAt, ...(options.omitRoles ? {} : { roles: options.roleGrant ? [{ id: GRANT, name: GRANT_ROLE_LABEL }] : [] }), provider_unknown: PRIVATE_ERROR, ...state.nativePatch })
  const client = new DiscordClient({ token: TOKEN, maxRetries: 3, sleep: async () => { retryCalls++; assert.fail("Synthetic selected reads and writes must not retry") }, fetchImplementation: async (input, init) => {
    const url = new URL(String(input)), path = url.pathname.replace("/api/v10", ""), method = init?.method ?? "GET", headers = new Headers(init?.headers)
    assert.equal(url.origin, "https://discord.com"); assert.equal(url.search, ""); assert.equal(url.hash, ""); assert.equal(init?.redirect, "error")
    assert.equal(headers.get("Authorization"), `Bot ${TOKEN}`); assert.equal(headers.get("X-Audit-Log-Reason"), null)
    calls.push({ method, path })
    if (path === CSV_PATH && method === "PUT") {
      assert.ok(init?.body instanceof FormData); assert.equal(headers.get("Content-Type"), null)
      const form = init.body as FormData; assert.deepEqual([...form.keys()], ["target_users_file"])
      const part = form.get("target_users_file") as File
      assert.equal(part.name, "target-users.csv"); assert.equal(part.type, "text/csv")
      const csv = await part.text(); assert.match(csv, /^user_id\n[0-9\n]+\n$/u)
      const ids = csv.slice(8, -1).split("\n")
      assert.equal(Buffer.byteLength(csv), part.size); assert.ok(part.size <= 262_144)
      assert.deepEqual(ids, [...ids].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : 1)); assert.equal(new Set(ids).size, ids.length)
      const wire = new Request(url, init); assert.match(wire.headers.get("Content-Type")!, /^multipart\/form-data; boundary=/u)
      uploads.push(ids); if (state.applyMutation) state.users = ids
      state.afterMutation?.()
      if (state.networkFailure) throw new Error(PRIVATE_ERROR)
      if (state.mutationStatus !== 204) return new Response(JSON.stringify({ code: 50013, message: PRIVATE_ERROR }), { status: state.mutationStatus })
      const response = new Response(null, { status: 204 }); if (state.nonempty204) Object.defineProperty(response, "text", { value: async () => PRIVATE_ERROR }); return response
    }
    assert.equal(method, "GET"); assert.equal(init?.body, undefined)
    if (path === "/applications/@me") { state.onIdentity?.(); return json({ id: state.applicationId, name: PROFILE, description: "", bot: { id: BOT, username: PROFILE, bot: true } }) }
    if (path === "/users/@me") return json({ id: state.botId, username: PROFILE, bot: true })
    if (path === `/guilds/${GUILD}`) return json({ id: GUILD, name: PROFILE, owner_id: OTHER })
    if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, username: PROFILE, bot: true }, roles: [ROLE], pending: false, communication_disabled_until: null })
    if (path === `/guilds/${GUILD}/roles`) return json([{ id: GUILD, name: "@everyone", managed: false, position: 0, permissions: "0" }, { id: ROLE, name: CONNECTOR_ROLE_LABEL, managed: false, position: 10, permissions: state.permission.toString() }, ...(options.roleGrant ? [{ id: GRANT, name: GRANT_ROLE_LABEL, managed: false, position: 5, permissions: state.grantPermission.toString() }] : [])])
    if (path === `/guilds/${GUILD}/channels`) return json([channel])
    if (path === `/guilds/${GUILD}/invites`) { state.onInventory?.(); return json([native()]) }
    if (path === CSV_PATH) {
      if (uploads.length) { state.postCsvReads++; if (state.csvUnavailable) return new Response(PRIVATE_ERROR, { status: 503 }) }
      return new Response(`\uFEFF"user_id"\r\n${[...state.users].reverse().map(id => `"${id}"`).join("\r\n")}\r\n`, { status: 200, headers: { "content-type": "text/csv" } })
    }
    if (path === JOB_PATH) return json(uploads.length ? state.postJobs[Math.min(state.postJobReads++, state.postJobs.length - 1)] : state.beforeJob)
    throw new Error(`Unexpected synthetic route ${method} ${path}`)
  } })
  const config = loadFixtureConfig({ token: TOKEN, identity: { applicationId: APP, botId: BOT }, capabilities: { inviteTargetChanges: !options.disabled, ...(options.roleGrant && options.roleCapability !== false ? { inviteRoleAssignment: true } : {}) }, gateway: { enabled: Boolean(options.roleGrant) }, readScope: { guildIds: [GUILD], channelIds: [CHANNEL] }, scopes: { inviteTargetChangeGuildIds: [GUILD], inviteTargetChangeChannelIds: [CHANNEL], inviteTargetUserIds: options.userScope ?? [A, B, C, D], ...(options.roleGrant ? { inviteRoleIds: [GRANT] } : {}) }, storage: { auditFile: join(root, "activity.jsonl") } })
  const gateway = new GatewayChannelLayoutStore({ enabled: Boolean(options.roleGrant), guildIds: new Set([GUILD]) })
  if (options.roleGrant) assert.equal(gateway.ingestDispatch("GUILD_CREATE", { id: GUILD, channels: [channel] }), true)
  const activity = new JsonlActivityLog(config.auditFile)
  let coordinationCalls = 0
  function open() {
    const operationStore = new FileOperationStore(join(root, "operations")), coordinator = new FileWriteCoordinator(join(root, "coordination"), operationStore)
    const inviteOptions = { planKey: new Uint8Array(KEY), sleep: async (milliseconds: number, signal?: AbortSignal) => { assert.equal(milliseconds, 1000); assert.ok(signal instanceof AbortSignal); assert.equal(signal.aborted, false); sleepCalls.push(milliseconds); state.onSleep?.() } }
    const service = new ConnectorService({ config, client, gateway, operationStore, inviteOptions, writeCoordinator: { run(intent, operation, coordinationOptions) { coordinationCalls++; state.onCoordination?.(); return coordinator.run(intent, operation, coordinationOptions) } }, activityStore: { async append(entry) { await activity.append(entry); if (entry.status === "pending") state.onPending?.() }, list: activity.list.bind(activity) } })
    return { service, coordinator, operationStore }
  }
  const request: InviteTargetReplacementRequest = { guildId: GUILD, channelId: CHANNEL, inviteRef: createInviteReference(KEY, GUILD, CODE), action: "replace", userIds: desired, auditReason: REASON, operationKey: "recipient-replacement-integration-0001", ...(options.roleGrant ? { acknowledgePersistentGrants: true as const } : {}), ...(options.acknowledgeReusableInvite === true ? { acknowledgeReusableInvite: true as const } : {}) }
  return { ...open(), root, config, gateway, activity, state, calls, uploads, sleepCalls, request, restart: open, coordinationCalls: () => coordinationCalls }
}

test("recipient replacement actual facade forwards bounded processing observation sleep", async context => {
  const f = await fixture(context); f.state.postJobs = [job(1), job(2)]
  const plan = await f.service.planInviteTargetChange(f.request)
  const result = await f.service.executeInviteTargetChange(f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(result.verificationObservations, 2)
  assert.deepEqual(f.sleepCalls, [1000]); assert.deepEqual(f.uploads, [[B, C]])
  assert.equal(f.state.postJobReads, 2); assert.equal(result.completedJobObserved, true); qualified(result); assertPrivate(result)
  await persisted(f.root)
})

test("recipient replacement actual facade uploads complete sets and preserves genuine role authority without creation custody", async context => {
  for (const roleGrant of [false, true]) {
    const f = await fixture(context, { roleGrant, userScope: [A, C] })
    assert.equal(f.config.allowInviteCreation, false); assert.equal(f.config.allowInviteAudit, false); assert.equal(f.config.allowInviteTargetAudit, false); assert.deepEqual(f.config.inviteCapabilityRoots, [])
    assert.equal((f.state.permission & P.CREATE_INSTANT_INVITE) === 0n, true)
    const plan = await f.service.planInviteTargetChange(f.request)
    assert.equal(plan.action, "replace"); assert.deepEqual(plan.requestedUserIds, [B, C]); assert.deepEqual(plan.addedUserIds, [C]); assert.deepEqual(plan.removedUserIds, [A]); assert.deepEqual(plan.changedUserIds, [A, C])
    assert.equal(plan.before.userCount, 2); assert.equal(plan.after.userCount, 2); assert.equal(plan.roleAssignment.kind, roleGrant ? "grant" : "none"); qualified(plan)
    assert.match(plan.warnings.join(" "), /asynchronous/u); assertPrivate({ ...plan, auditReason: "" })
    const result = await f.service.executeInviteTargetChange(f.request, plan.digest)
    assert.equal(result.status, "completed"); assert.equal(result.mutationAcknowledged, true); assert.equal(result.readbackMatched, true)
    assert.equal(result.completedJobObserved, true); assert.equal(result.verificationObservations, 1); assert.ok(Number.isSafeInteger(result.verificationElapsedMs)); assert.ok(result.verificationElapsedMs! >= 0)
    assert.deepEqual(result.addedUserIds, [C]); assert.deepEqual(result.removedUserIds, [A]); assert.deepEqual(result.changedUserIds, [A, C]); assert.equal(result.changedUserCount, 2); qualified(result); assertPrivate(result)
    assert.deepEqual(f.uploads, [[B, C]]); assert.equal(f.state.postJobReads, 1); assert.equal(f.state.postCsvReads, 1); assert.deepEqual(f.sleepCalls, [])
    assert.equal(f.calls.filter(call => call.method !== "GET").length, 1)
    assert.equal((await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey)))?.status, "completed")
    const records = await f.activity.list(); assert.equal(records.skippedLines, 0); assert.deepEqual(records.entries.map(entry => entry.status).sort(), ["completed", "pending"])
    const chronological = (await readFile(f.config.auditFile, "utf8")).trim().split("\n").map(line => JSON.parse(line) as Record<string, unknown>)
    assert.deepEqual(chronological.map(record => record.status), ["pending", "completed"])
    for (const record of chronological) { assert.equal(record.action, "replace"); assert.equal(record.addedUserCount, 1); assert.equal(record.removedUserCount, 1); assert.equal(record.changedUserCount, 2); for (const key of ["userIds", "addedUserIds", "removedUserIds", "changedUserIds", "auditReason", "csv", "code"]) assert.equal(Object.hasOwn(record, key), false) }
    assert.equal((await f.coordinator.list()).claims.length, 0); await persisted(f.root)
  }
})

test("recipient replacement actual facade preserves desired sets beyond native bounds and complete disjoint twenty-thousand-user scope", async context => {
  const moreThanNative = Array.from({ length: 1001 }, (_, i) => String(800000000000010001n + BigInt(i)))
  const smaller = await fixture(context, { initial: [A], desired: [...moreThanNative].reverse(), userScope: [A, ...moreThanNative] })
  const smallPlan = await smaller.service.planInviteTargetChange(smaller.request)
  assert.equal(smallPlan.requestedUserIds.length, 1001); assert.equal(smallPlan.changedUserIds.length, 1002)
  const smallResult = await smaller.service.executeInviteTargetChange(smaller.request, smallPlan.digest)
  assert.equal(smallResult.status, "completed"); assert.deepEqual(smaller.uploads, [moreThanNative]); await persisted(smaller.root)
  const before = Array.from({ length: 10000 }, (_, i) => String(800000000000100001n + BigInt(i)))
  const after = Array.from({ length: 10000 }, (_, i) => String(900000000000100001n + BigInt(i)))
  const f = await fixture(context, { roleGrant: true, initial: before, desired: [...after].reverse(), userScope: [...before, ...after] })
  const plan = await f.service.planInviteTargetChange(f.request)
  assert.equal(plan.before.userCount, 10000); assert.equal(plan.after.userCount, 10000); assert.deepEqual(plan.removedUserIds, before); assert.deepEqual(plan.addedUserIds, after); assert.deepEqual(plan.changedUserIds, [...before, ...after])
  const result = await f.service.executeInviteTargetChange(f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(result.changedUserCount, 20000); assert.equal(result.observedUserCount, 10000); assert.deepEqual(result.changedUserIds, [...before, ...after]); assert.deepEqual(f.uploads, [after]); assertPrivate(result)
  await persisted(f.root)
})

test("recipient replacement actual facade scopes actual additions and removals independently and no-op creates no files", async context => {
  for (const userScope of [[A], [C]]) {
    const f = await fixture(context, { userScope })
    await assert.rejects(f.service.planInviteTargetChange(f.request)); assert.deepEqual(f.uploads, []); assert.equal(f.coordinationCalls(), 0); assert.deepEqual(await readdir(f.root), [])
  }
  const unchanged = await fixture(context, { desired: [B, A], userScope: [D] }), plan = await unchanged.service.planInviteTargetChange(unchanged.request)
  assert.equal(plan.status, "already-current"); assert.equal(plan.writeRequired, false); assert.deepEqual(plan.changedUserIds, []); assert.deepEqual(plan.addedUserIds, []); assert.deepEqual(plan.removedUserIds, [])
  const result = await unchanged.service.executeInviteTargetChange(unchanged.request, plan.digest)
  assert.equal(result.status, "already-current"); assert.equal(result.activityId, null); assert.equal(result.mutationAcknowledged, false)
  for (const key of ["verificationObservations", "verificationElapsedMs", "completedJobObserved"]) assert.equal(Object.hasOwn(result, key), false)
  assert.equal(unchanged.coordinationCalls(), 0); assert.deepEqual(unchanged.uploads, []); assert.deepEqual(unchanged.sleepCalls, []); assert.equal((await unchanged.activity.list()).entries.length, 0); assert.equal(await unchanged.operationStore.get("invite-target-change", operationKeyHash(unchanged.request.operationKey)), undefined); assert.deepEqual(await readdir(unchanged.root), []); assertPrivate(result)
})

test("recipient replacement actual facade preserves role evidence gates and strict public capture", async context => {
  for (const options of [{ disabled: true }, { omitRoles: true }, { roleGrant: true, roleCapability: false }]) {
    const f = await fixture(context, options)
    await assert.rejects(f.service.planInviteTargetChange(f.request)); assert.deepEqual(f.uploads, []); assert.deepEqual(await readdir(f.root), [])
  }
  const role = await fixture(context, { roleGrant: true }), noAck = { ...role.request }
  delete noAck.acknowledgePersistentGrants
  await assert.rejects(role.service.planInviteTargetChange(noAck)); assert.deepEqual(role.uploads, [])
  assert.equal(role.gateway.invalidateForContinuityGap(), true)
  await assert.rejects(role.service.planInviteTargetChange(role.request)); assert.deepEqual(role.uploads, [])
  const f = await fixture(context); let callbacks = 0
  for (const request of [{ ...f.request, userIds: [] }, { ...f.request, userIds: [B, B] }, { ...f.request, code: CODE }, { ...f.request, file: "private.csv" }, { ...f.request, roleIds: [GRANT] }, { ...f.request, operationKeyHash: "sha256:caller" }, Object.defineProperty({ ...f.request }, "userIds", { enumerable: true, get() { callbacks++; throw new Error(PRIVATE_ERROR) } })]) await assert.rejects(f.service.planInviteTargetChange(request as never))
  assert.equal(callbacks, 0); assert.deepEqual(f.calls, []); assert.deepEqual(await readdir(f.root), [])
})

test("recipient replacement actual facade binds desired content and postpending authority before the single dispatch", async context => {
  const f = await fixture(context), plan = await f.service.planInviteTargetChange(f.request)
  await assert.rejects(f.service.executeInviteTargetChange({ ...f.request, userIds: [B, D] }, plan.digest)); assert.deepEqual(f.uploads, []); assert.equal(f.coordinationCalls(), 0)
  for (const drift of ["users", "role", "metadata", "processing", "abort"] as const) {
    const f = await fixture(context, { roleGrant: drift === "role" }), plan = await f.service.planInviteTargetChange(f.request), controller = new AbortController()
    f.state.onPending = () => { if (drift === "users") f.state.users.push(D); if (drift === "role") f.state.grantPermission = 0n; if (drift === "metadata") f.state.nativePatch.max_uses = 99; if (drift === "processing") f.state.beforeJob = job(1); if (drift === "abort") controller.abort(PRIVATE_ERROR) }
    await assert.rejects(f.service.executeInviteTargetChange(f.request, plan.digest, { signal: controller.signal })); assert.deepEqual(f.uploads, []); assert.equal((await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey)))?.status, "failed"); await persisted(f.root)
  }
})

test("recipient replacement actual facade refuses historical completion and processing as completion within a finite observation budget", async context => {
  for (const status of [0, 1, 2]) {
    const f = await fixture(context, { initial: [A, D], roleGrant: true }), plan = await f.service.planInviteTargetChange(f.request)
    f.state.postJobs = [job(status, 2)]; if (status === 2) f.state.applyMutation = false
    await assert.rejects(f.service.executeInviteTargetChange(f.request, plan.digest), error => { assert.ok(error instanceof WriteCoordinationQuarantinedError); assert.equal((error.cause as { result?: { status?: string } }).result?.status, "uncertain"); assertPrivate(error); return true })
    assert.deepEqual(f.uploads, [[B, C]]); assert.equal(f.state.postJobReads, 10); assert.equal(f.state.postCsvReads, 10); assert.deepEqual(f.sleepCalls, Array(9).fill(1000)); assert.equal((await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey)))?.status, "uncertain"); await persisted(f.root)
  }
})

test("recipient replacement actual facade quarantines acknowledgement job identity role readback and cancellation loss across restart", async context => {
  for (const failure of ["wrong-status", "nonempty204", "rate-limit", "server-error", "network-error", "failed-job", "malformed-job", "role", "metadata", "application", "bot", "csv", "abort", "poll-abort"] as const) {
    const f = await fixture(context, { roleGrant: true }), plan = await f.service.planInviteTargetChange(f.request), controller = new AbortController()
    if (failure === "wrong-status") f.state.mutationStatus = 200
    if (failure === "nonempty204") f.state.nonempty204 = true
    if (failure === "rate-limit") f.state.mutationStatus = 429
    if (failure === "server-error") f.state.mutationStatus = 503
    if (failure === "network-error") f.state.networkFailure = true
    if (failure === "failed-job") f.state.postJobs = [job(3)]
    if (failure === "malformed-job") f.state.postJobs = [{ ...job(2), processed_users: -1 }]
    if (failure === "poll-abort") { f.state.postJobs = [job(1)]; f.state.onSleep = () => controller.abort(PRIVATE_ERROR) }
    f.state.afterMutation = () => { if (failure === "role") f.state.grantPermission = 0n; if (failure === "metadata") f.state.nativePatch.max_uses = 99; if (failure === "application") f.state.applicationId = OTHER; if (failure === "bot") f.state.botId = OTHER; if (failure === "csv") f.state.csvUnavailable = true; if (failure === "abort") controller.abort(PRIVATE_ERROR) }
    await assert.rejects(f.service.executeInviteTargetChange(f.request, plan.digest, { signal: controller.signal }), error => { assert.ok(error instanceof WriteCoordinationQuarantinedError); assert.equal((error.cause as { result?: { status?: string } }).result?.status, "uncertain"); assertPrivate(error); return true })
    assert.deepEqual(f.uploads, [[B, C]]); assert.equal(f.calls.filter(call => call.method !== "GET").length, 1)
    assert.equal((await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey)))?.status, "uncertain")
    const claims = await f.coordinator.list(); assert.equal(claims.claims.length, 1)
    const targets = claims.claims[0]!.targets
    assert.ok(targets.some(target => target.kind === "channel" && target.id === CHANNEL)); assert.ok(targets.some(target => target.kind === "guild-collection" && target.guildId === GUILD && target.collection === "invites")); assert.ok(targets.some(target => target.kind === "role" && target.id === GRANT))
    const records = await f.activity.list(); assert.equal(records.skippedLines, 0); assert.deepEqual(records.entries.map(entry => entry.status).sort(), ["pending", "uncertain"])
    if (failure === "wrong-status") {
      const restarted = f.restart(), next = { ...f.request, action: "add" as const, userIds: [D], operationKey: "recipient-replacement-integration-0002" }
      const nextPlan = await restarted.service.planInviteTargetChange(next)
      await assert.rejects(restarted.service.executeInviteTargetChange(next, nextPlan.digest), WriteCoordinationQuarantinedError)
      assert.equal(await restarted.operationStore.get("invite-target-change", operationKeyHash(next.operationKey)), undefined)
      let dispatched = 0
      for (const [kind, target] of [["invites", writeGuildCollectionTarget("invites", GUILD)], ["role", writeResourceTarget("role", GRANT)]] as const) {
        await assert.rejects(restarted.coordinator.run({ kind: kind === "role" ? "role-deletion" : "invite-deletion", operationKeyHash: operationKeyHash(`recipient-replacement-conflict-${kind}-0001`), planDigest: plan.digest, targets: [target] }, async () => { dispatched++; return undefined }), WriteCoordinationQuarantinedError)
      }
      assert.equal(dispatched, 0); assert.deepEqual(f.uploads, [[B, C]])
    }
    await persisted(f.root)
  }
})

test("recipient replacement actual facade permits monotone consumption and qualifies an old completed job with exact independent set", async context => {
  const f = await fixture(context), plan = await f.service.planInviteTargetChange(f.request)
  f.state.beforeJob = { ...job(3), total_users: 1, processed_users: 9 }
  assert.equal((await f.service.planInviteTargetChange(f.request)).digest, plan.digest)
  f.state.postJobs = [{ ...job(2), total_users: 900, processed_users: 4 }]
  f.state.afterMutation = () => { f.state.uses++ }
  const result = await f.service.executeInviteTargetChange(f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(result.completedJobObserved, true); assert.equal(result.verificationObservations, 1); qualified(result); assertPrivate(result); assert.deepEqual(f.uploads, [[B, C]]); await persisted(f.root)
})

test("recipient replacement actual facade records definite refusal without retry or quarantine", async context => {
  const f = await fixture(context), plan = await f.service.planInviteTargetChange(f.request)
  f.state.mutationStatus = 403; f.state.applyMutation = false
  await assert.rejects(f.service.executeInviteTargetChange(f.request, plan.digest), error => { assert.equal((error as { result?: { status?: string } }).result?.status, "failed"); assertPrivate(error); return true })
  assert.deepEqual(f.uploads, [[B, C]]); assert.equal(f.state.postCsvReads, 0); assert.equal(f.state.postJobReads, 0)
  assert.equal((await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey)))?.status, "failed"); assert.equal((await f.coordinator.list()).claims.length, 0); await persisted(f.root)
})

const REUSABLE_USE_COUNTER = 2147483647
const REUSABLE_CSV_POLICIES = [{ max_age: 0, expires_at: null }, { max_uses: 0 }, { max_age: 0, expires_at: null, max_uses: 0 }]

test("reusable CSV recipient replacement preserves zero policies and genuine role authority through bounded processing", async context => {
  for (const nativePolicy of REUSABLE_CSV_POLICIES) for (const roleGrant of [false, true]) {
    const unlimited = nativePolicy.max_uses === 0
    const f = await fixture(context, { nativePolicy, roleGrant, acknowledgeReusableInvite: true, initialUses: unlimited ? REUSABLE_USE_COUNTER - 1 : 3 })
    f.state.postJobs = [job(1), job(2)]
    assert.equal(f.config.allowInviteCreation, false); assert.deepEqual(f.config.inviteCapabilityRoots, []); assert.equal((f.state.permission & P.CREATE_INSTANT_INVITE) === 0n, true)
    const plan = await f.service.planInviteTargetChange(f.request)
    assert.equal(plan.invite.maxAgeSeconds, nativePolicy.max_age ?? 3600); assert.equal(plan.invite.maxUses, nativePolicy.max_uses ?? 100)
    assert.equal(plan.invite.uses, unlimited ? REUSABLE_USE_COUNTER - 1 : 3)
    if (nativePolicy.max_age === 0) { assert.equal(plan.invite.expiresAt, null); assert.match(plan.warnings.join(" "), /never[- ]expir/iu) }
    else assert.equal(typeof plan.invite.expiresAt, "string")
    if (unlimited) assert.match(plan.warnings.join(" "), /unlimited/iu)
    assert.match(plan.warnings.join(" "), /acknowledged/iu); assert.equal(plan.roleAssignment.kind, roleGrant ? "grant" : "none")
    if (unlimited) f.state.afterMutation = () => { f.state.uses = REUSABLE_USE_COUNTER }
    f.state.onSleep = () => { delete f.request.acknowledgeReusableInvite }
    const result = await f.service.executeInviteTargetChange(f.request, plan.digest)
    assert.equal(result.status, "completed"); assert.equal(result.verificationObservations, 2); assert.equal(result.completedJobObserved, true); qualified(result); assertPrivate(result)
    assert.deepEqual(f.uploads, [[B, C]]); assert.deepEqual(f.sleepCalls, [1000]); assert.equal(f.calls.filter(call => call.method !== "GET").length, 1)
    assert.equal(Object.hasOwn(plan, "acknowledgeReusableInvite"), false); assert.equal(Object.hasOwn(result, "acknowledgeReusableInvite"), false)
    const text = await persisted(f.root); assert.doesNotMatch(text, /acknowledgeReusableInvite|expiresAt|maxAgeSeconds|maxUses/u)
  }
})

test("reusable CSV recipient replacement requires acknowledgement and refuses malformed acknowledgement before HTTP", async context => {
  for (const nativePolicy of REUSABLE_CSV_POLICIES) {
    const f = await fixture(context, { nativePolicy })
    await assert.rejects(f.service.planInviteTargetChange(f.request)); assert.ok(f.calls.some(call => call.path === `/guilds/${GUILD}/invites`))
    assert.deepEqual(f.uploads, []); assert.equal(f.coordinationCalls(), 0); assert.equal(await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey)), undefined); assert.deepEqual(await readdir(f.root), [])
  }
  const f = await fixture(context, { nativePolicy: { max_uses: 0 } }); let callbacks = 0
  const inherited = Object.assign(Object.create({ acknowledgeReusableInvite: true }), f.request)
  const getter = Object.defineProperty({ ...f.request }, "acknowledgeReusableInvite", { enumerable: true, get() { callbacks++; throw new Error(PRIVATE_ERROR) } })
  for (const request of [inherited, getter, ...[false, undefined, null, 1, "true"].map(acknowledgeReusableInvite => ({ ...f.request, acknowledgeReusableInvite }))]) {
    await assert.rejects(f.service.planInviteTargetChange(request as never)); await assert.rejects(f.service.executeInviteTargetChange(request as never, `hmac-sha256:${"a".repeat(64)}`))
  }
  assert.equal(callbacks, 0); assert.deepEqual(f.calls, []); assert.deepEqual(await readdir(f.root), [])
})

test("reusable CSV recipient replacement retains exact metadata roles and preawait acknowledgement capture", async context => {
  for (const patch of [{ expires_at: undefined }, { expires_at: new Date(Date.now() + 3600000).toISOString() }, { max_age: 3600 }, { uses: REUSABLE_USE_COUNTER + 1 }, { uses: -1 }, { uses: 1.5 }, { roles: null }, { roles: undefined }]) {
    const f = await fixture(context, { nativePolicy: { max_age: 0, expires_at: null, max_uses: 0, ...patch }, acknowledgeReusableInvite: true })
    await assert.rejects(f.service.planInviteTargetChange(f.request)); assert.deepEqual(f.uploads, []); assert.deepEqual(await readdir(f.root), [])
  }
  const role = await fixture(context, { nativePolicy: { max_uses: 0 }, acknowledgeReusableInvite: true, roleGrant: true, roleCapability: false })
  await assert.rejects(role.service.planInviteTargetChange(role.request)); assert.deepEqual(role.uploads, [])
  const finite = await fixture(context), originalFinitePlan = await finite.service.planInviteTargetChange(finite.request)
  const acknowledgedFinite = { ...finite.request, acknowledgeReusableInvite: true as const }, acknowledgedFinitePlan = await finite.service.planInviteTargetChange(acknowledgedFinite)
  assert.deepEqual(acknowledgedFinitePlan.invite, originalFinitePlan.invite); assert.deepEqual(acknowledgedFinitePlan.warnings, originalFinitePlan.warnings)
  assert.notEqual(acknowledgedFinitePlan.digest, originalFinitePlan.digest)
  await assert.rejects(finite.service.executeInviteTargetChange(acknowledgedFinite, originalFinitePlan.digest)); assert.deepEqual(finite.uploads, []); assert.equal(finite.coordinationCalls(), 0)
  assert.equal((await finite.service.executeInviteTargetChange(acknowledgedFinite, acknowledgedFinitePlan.digest)).status, "completed"); await persisted(finite.root)
  const captured = await fixture(context, { nativePolicy: { max_age: 0, expires_at: null }, acknowledgeReusableInvite: true })
  captured.state.onIdentity = () => { delete captured.request.acknowledgeReusableInvite }
  assert.equal((await captured.service.planInviteTargetChange(captured.request)).invite.expiresAt, null)
  const coordinated = await fixture(context, { nativePolicy: { max_uses: 0 }, acknowledgeReusableInvite: true }), plan = await coordinated.service.planInviteTargetChange(coordinated.request)
  coordinated.state.onCoordination = () => { delete coordinated.request.acknowledgeReusableInvite }
  assert.equal((await coordinated.service.executeInviteTargetChange(coordinated.request, plan.digest)).status, "completed"); await persisted(coordinated.root)
})

test("reusable CSV recipient replacement binds raw reuse policies and counters before reservation and dispatch", async context => {
  for (const stage of ["coordination", "pending"] as const) for (const drift of ["age", "uses-policy", "finite-to-age-zero", "finite-to-use-zero", "counter"] as const) {
    const nativePolicy = drift === "finite-to-age-zero" ? { max_uses: 0 } : drift === "finite-to-use-zero" ? { max_age: 0, expires_at: null } : { max_age: 0, expires_at: null, max_uses: 0 }
    const f = await fixture(context, { nativePolicy, acknowledgeReusableInvite: true, roleGrant: true }), plan = await f.service.planInviteTargetChange(f.request)
    const change = () => { if (drift === "age") Object.assign(f.state.nativePatch, { max_age: 3600, expires_at: new Date(Date.now() + 3540000).toISOString() }); if (drift === "uses-policy") f.state.nativePatch.max_uses = 99; if (drift === "finite-to-age-zero") Object.assign(f.state.nativePatch, { max_age: 0, expires_at: null }); if (drift === "finite-to-use-zero") f.state.nativePatch.max_uses = 0; if (drift === "counter") f.state.uses++ }
    if (stage === "coordination") f.state.onCoordination = change; else f.state.onPending = change
    await assert.rejects(f.service.executeInviteTargetChange(f.request, plan.digest)); assert.deepEqual(f.uploads, [])
    const receipt = await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey))
    assert.equal(receipt?.status, stage === "pending" ? "failed" : undefined)
    assert.equal((await f.coordinator.list()).claims.length, 0); await persisted(f.root)
  }
})

test("reusable CSV recipient replacement quarantines policy and monotonicity loss across observation attempts and restart", async context => {
  for (const drift of ["age", "uses-policy", "finite-to-age-zero", "finite-to-use-zero", "overflow", "decrease", "bookend-decrease", "poll-decrease"] as const) {
    const nativePolicy = drift === "finite-to-age-zero" ? { max_uses: 0 } : drift === "finite-to-use-zero" ? { max_age: 0, expires_at: null } : { max_age: 0, expires_at: null, max_uses: 0 }
    const f = await fixture(context, { nativePolicy, acknowledgeReusableInvite: true, roleGrant: true }), plan = await f.service.planInviteTargetChange(f.request)
    let observations = 0
    if (drift === "bookend-decrease") f.state.onInventory = () => { if (f.uploads.length) f.state.uses = ++observations === 1 ? 5 : 4 }
    if (drift === "poll-decrease") { f.state.postJobs = [job(1), job(2)]; f.state.onSleep = () => { f.state.uses = 4 } }
    f.state.afterMutation = () => { if (drift === "age") Object.assign(f.state.nativePatch, { max_age: 3600, expires_at: new Date(Date.now() + 3540000).toISOString() }); if (drift === "uses-policy") f.state.nativePatch.max_uses = 99; if (drift === "finite-to-age-zero") Object.assign(f.state.nativePatch, { max_age: 0, expires_at: null }); if (drift === "finite-to-use-zero") f.state.nativePatch.max_uses = 0; if (drift === "overflow") f.state.uses = REUSABLE_USE_COUNTER + 1; if (drift === "decrease") f.state.uses = 2; if (drift === "poll-decrease") f.state.uses = 5 }
    await assert.rejects(f.service.executeInviteTargetChange(f.request, plan.digest), error => { assert.ok(error instanceof WriteCoordinationQuarantinedError); assert.equal((error.cause as { result?: { status?: string } }).result?.status, "uncertain"); assertPrivate(error); return true })
    assert.deepEqual(f.uploads, [[B, C]]); assert.equal(f.calls.filter(call => call.method !== "GET").length, 1)
    assert.equal((await f.operationStore.get("invite-target-change", operationKeyHash(f.request.operationKey)))?.status, "uncertain")
    const restarted = f.restart(); let dispatched = 0
    await assert.rejects(restarted.coordinator.run({ kind: "invite-target-change", operationKeyHash: operationKeyHash("reusable-csv-conflict-0002"), planDigest: plan.digest, targets: [writeResourceTarget("channel", CHANNEL), writeGuildCollectionTarget("invites", GUILD)] }, async () => { dispatched++; return undefined }), WriteCoordinationQuarantinedError)
    assert.equal(dispatched, 0); await persisted(f.root)
  }
})
