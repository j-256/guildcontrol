import assert from "node:assert/strict"
import { chmod, mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog } from "../src/activity-log.js"
import { DiscordClient } from "../src/discord-client.js"
import { createInviteReference } from "../src/invite-service.js"
import { FileOperationStore } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "100000000000000001", BOT = "200000000000000001", GUILD = "300000000000000001"
const CHANNEL = "400000000000000001", ROLE = "600000000000000001", OTHER = "700000000000000001"
const CODE = "target-audit-private-capability", PROFILE = "target-audit-private-profile", PRIVATE_ERROR = "target-audit-private-error"
const KEY = new Uint8Array(32).fill(7)
const CSV_PATH = `/invites/${CODE}/target-users`, JOB_PATH = `${CSV_PATH}/job-status`

function assertPrivate(value: unknown): void {
  assert.doesNotMatch(typeof value === "string" ? value : JSON.stringify(value), new RegExp([CODE, PROFILE, PRIVATE_ERROR, "identityAnchor", "user_id"].join("|")))
}


test("target audit privacy assertion rejects quoted and JSON-escaped raw CSV", () => {
  for (const csv of ['\uFEFF"user_id"\r\n"100"\r\n', "user_id\n100\n"]) {
    assert.throws(() => assertPrivate(csv))
    assert.throws(() => assertPrivate({ csv }))
  }
})

async function fixture(context: test.TestContext, options: { count?: number; audit?: boolean; roleGrant?: boolean; disabled?: boolean; wrongScope?: "guild" | "channel" | "target" } = {}) {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-target-audit-integration-"))
  await chmod(root, 0o700)
  let globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  context.after(() => assert.equal(globalCalls, 0))
  const userIds = Array.from({ length: options.count ?? 2500 }, (_, index) => String(800000000000000000n + BigInt(index + 1)))
  const state = {
    csv: `\uFEFF"user_id"\r\n${[...userIds].reverse().map(id => `"${id}"`).join("\r\n")}${userIds.length ? "\r\n" : ""}`,
    job: { status: 0, total_users: 0, processed_users: 0, created_at: null, completed_at: null, error_message: null } as Record<string, unknown>,
    status: 200, permission: P.MANAGE_GUILD, applicationId: APP, flags: 0, uses: 3, changedCode: false,
    onIdentity: undefined as undefined | (() => void), onRead: undefined as undefined | (() => void),
  }
  const calls: Array<{ path: string; method: string; query: string; signal: AbortSignal | null | undefined }> = []
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } })
  const invite = () => ({ type: 0, code: state.changedCode ? CODE + "-changed" : CODE, guild: { id: GUILD }, guild_id: GUILD, channel: { id: CHANNEL, guild_id: GUILD, type: 0 }, inviter: { id: BOT, username: PROFILE, bot: true }, max_age: 3600, max_uses: 100, temporary: false, uses: state.uses, flags: state.flags, roles: options.roleGrant ? [{ id: OTHER }] : [], created_at: "2026-11-23T00:00:00.123Z", expires_at: "2026-11-23T01:00:00.123Z" })
  const client = new DiscordClient({ token: "synthetic-target-audit-token", fetchImplementation: async (input, init) => {
    const url = new URL(String(input)), path = url.pathname.replace("/api/v10", ""), method = init?.method ?? "GET"
    assert.equal(url.origin, "https://discord.com"); assert.equal(method, "GET"); assert.equal(url.search, "")
    calls.push({ path, method, query: url.search, signal: init?.signal })
    if (path === "/applications/@me") { state.onIdentity?.(); return json({ id: state.applicationId, name: PROFILE, description: "", bot: { id: BOT, username: PROFILE, bot: true } }) }
    if (path === "/users/@me") return json({ id: BOT, username: PROFILE, bot: true })
    if (path === `/guilds/${GUILD}`) return json({ id: GUILD, name: PROFILE, owner_id: OTHER })
    if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, username: PROFILE, bot: true }, roles: [ROLE], pending: false, communication_disabled_until: null })
    if (path === `/guilds/${GUILD}/roles`) return json([
      { id: GUILD, name: "@everyone", managed: false, position: 0, permissions: "0" },
      { id: ROLE, name: PROFILE, managed: false, position: 1, permissions: state.permission.toString() },
      ...(options.roleGrant ? [{ id: OTHER, name: PROFILE, managed: false, position: 9, permissions: P.ADMINISTRATOR.toString() }] : []),
    ])
    if (path === `/guilds/${GUILD}/channels`) return json([{ id: CHANNEL, guild_id: GUILD, name: PROFILE, type: 0, parent_id: null, permission_overwrites: [] }])
    if (path === `/guilds/${GUILD}/invites`) return json([invite()])
    if (path === CSV_PATH || path === JOB_PATH) {
      state.onRead?.()
      if (state.status !== 200) return new Response(state.status === 204 ? null : JSON.stringify({ message: PRIVATE_ERROR }), { status: state.status })
      return path === CSV_PATH ? new Response(state.csv, { status: 200, headers: { "content-type": "text/csv" } }) : json(state.job)
    }
    throw new Error(`Unexpected synthetic route ${method} ${path}`)
  } })
  const config = loadFixtureConfig({ token: "synthetic-target-audit-token", identity: { applicationId: APP, botId: BOT }, capabilities: { inviteTargetAudit: !options.disabled, ...(options.audit ? { inviteAudit: true } : {}) }, readScope: { guildIds: [GUILD, OTHER], channelIds: [CHANNEL] }, scopes: { inviteTargetGuildIds: [options.wrongScope === "target" ? OTHER : GUILD], ...(options.audit ? { inviteGuildIds: [GUILD] } : {}) }, storage: { auditFile: join(root, "activity.jsonl") } })
  if (options.wrongScope === "guild") config.allowedGuildIds = new Set([OTHER])
  if (options.wrongScope === "channel") config.allowedChannelIds = new Set([OTHER])
  const activity = new JsonlActivityLog(config.auditFile), operationStore = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), operationStore)
  let writes = 0
  const key = new Uint8Array(KEY)
  const service = new ConnectorService({ config, client, operationStore, activityStore: activity, writeCoordinator: { run(...args) { writes++; return coordinator.run(...args) } }, inviteOptions: { planKey: key } })
  const request = { guildId: GUILD, channelId: CHANNEL, inviteRef: createInviteReference(KEY, GUILD, CODE) }
  const initialFiles = await readdir(root)
  context.after(async () => {
    try { assert.equal(writes, 0); assert.deepEqual(await readdir(root), initialFiles) }
    finally { await rm(root, { recursive: true, force: true }) }
  })
  return { service, state, calls, config, request, key, userIds, activity, root }
}

test("target audit actual facade pages the complete CSV with only independent read authority and no persistent effects", async context => {
  const f = await fixture(context, { roleGrant: true })
  assert.equal(f.config.allowInviteAudit, false); assert.equal(f.config.allowInviteCreation, false)
  assert.equal(f.config.allowInviteRoleAssignment, false); assert.deepEqual(f.config.inviteCapabilityRoots, [])
  const collected: string[] = []
  let cursor: string | undefined, digest: string | undefined
  do {
    const result = await f.service.listInviteTargetUsers({ ...f.request, limit: 1000, ...(cursor ? { cursor } : {}) })
    assert.equal(result.userCount, 2500); assert.equal(result.page.offset, collected.length)
    assert.equal(result.atomicSnapshotVerified, false); assert.equal(result.recipientEligibilityVerified, false)
    assert.equal(result.access.basis, "local-guild-owner-or-manage-guild")
    if (digest) assert.equal(result.setDigest, digest)
    digest = result.setDigest; collected.push(...result.userIds); cursor = result.page.nextCursor ?? undefined
    assertPrivate(result)
  } while (cursor)
  assert.deepEqual(collected, f.userIds)
  assert.equal(f.calls.filter(call => call.path === CSV_PATH).length, 3)
  assert.equal(f.calls.filter(call => call.path === "/applications/@me").length, 6)
  assert.equal(f.calls.filter(call => call.path === `/guilds/${GUILD}/invites`).length, 6)
  assert.equal((await f.activity.list()).entries.length, 0)
})

test("target audit actual facade retains empty meaning and enforces the complete aggregate bound", async context => {
  for (const count of [0, 10000, 10001]) {
    const f = await fixture(context, { count })
    if (count > 10000) await assert.rejects(f.service.listInviteTargetUsers({ ...f.request, limit: 1000 }))
    else {
      const result = await f.service.listInviteTargetUsers({ ...f.request, limit: 1000 })
      assert.equal(result.userCount, count); assert.equal(result.userIds.length, Math.min(count, 1000))
      assert.equal(result.emptyListMeaning, count ? "not-applicable" : "not-inferred")
      assert.equal(result.page.hasMore, count > 1000); assert.equal(result.limits.aggregateUserIds, 10000)
      assertPrivate(result)
    }
    assert.equal(f.calls.filter(call => call.path === CSV_PATH).length, 1)
  }
})

test("target audit actual facade accepts the same keyed reference produced by existing inventory", async context => {
  const f = await fixture(context, { audit: true, count: 1 })
  const inventory = await f.service.listGuildInvites(GUILD)
  assert.equal(inventory.invites[0]!.inviteRef, f.request.inviteRef)
  const result = await f.service.listInviteTargetUsers({ ...f.request, inviteRef: inventory.invites[0]!.inviteRef })
  assert.deepEqual(result.userIds, f.userIds); assertPrivate(result)
})

test("target audit actual facade reports unspecified and failed jobs without exposing raw diagnostics or attribution", async context => {
  const f = await fixture(context)
  const unspecified = await f.service.getInviteTargetUsersJobStatus(f.request)
  assert.equal(unspecified.job.statusName, "unspecified"); assert.equal(unspecified.job.createdAt, null); assert.equal(unspecified.job.completedAt, null)
  f.state.job = { status: 3, total_users: 1, processed_users: 9, created_at: "2026-11-23T00:00:00.123456789Z", completed_at: null, error_message: PRIVATE_ERROR, provider_private_field: PROFILE }
  const failed = await f.service.getInviteTargetUsersJobStatus(f.request)
  assert.equal(failed.job.statusName, "failed"); assert.equal(failed.job.processedUsers, 9)
  assert.equal(failed.job.createdAt, "2026-11-23T00:00:00.123456789Z")
  assert.equal(failed.job.errorPresent, true); assert.equal(failed.job.unknownFieldCount, 1)
  assert.equal(failed.jobAttributionVerified, false); assert.equal(failed.currentRecipientSetVerified, false); assert.equal(failed.atomicSnapshotVerified, false)
  assertPrivate([unspecified, failed]); assert.equal(f.calls.filter(call => call.path === JOB_PATH).length, 2)
})

test("target audit actual facade rejects disabled and off-scope requests before HTTP", async context => {
  for (const options of [{ disabled: true }, { wrongScope: "guild" as const }, { wrongScope: "channel" as const }, { wrongScope: "target" as const }]) {
    const f = await fixture(context, options)
    await assert.rejects(f.service.listInviteTargetUsers(f.request))
    await assert.rejects(f.service.getInviteTargetUsersJobStatus(f.request))
    assert.equal(f.calls.length, 0)
  }
})

test("target audit actual facade refuses invalid inputs options and cursor integrity before HTTP", async context => {
  const f = await fixture(context); let callbacks = 0
  for (const request of [{ ...f.request, inviteRef: CODE }, { ...f.request, guildId: "0300" }, { ...f.request, cursor: null }, { ...f.request, limit: 1001 }, { ...f.request, limit: undefined }, Object.create(f.request), Object.defineProperty({ ...f.request }, "channelId", { enumerable: true, get() { callbacks++; return CHANNEL } })]) await assert.rejects(f.service.listInviteTargetUsers(request as never))
  for (const options of [{ auditReason: PRIVATE_ERROR }, Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return undefined } })]) await assert.rejects(f.service.getInviteTargetUsersJobStatus(f.request, options as never))
  assert.equal(callbacks, 0); assert.equal(f.calls.length, 0)
  const first = await f.service.listInviteTargetUsers(f.request), cursor = first.page.nextCursor!
  f.calls.length = 0
  await assert.rejects(f.service.listInviteTargetUsers({ ...f.request, cursor: cursor.slice(0, -1) + (cursor.endsWith("a") ? "b" : "a") }))
  await assert.rejects(f.service.listInviteTargetUsers({ ...f.request, channelId: OTHER, cursor }))
  assert.equal(f.calls.length, 0)
  await assert.rejects(f.service.listInviteTargetUsers({ ...f.request, inviteRef: createInviteReference(KEY, GUILD, "unknown-synthetic-code") }))
  assert.equal(f.calls.filter(call => call.path === CSV_PATH).length, 0)
})

test("target audit actual facade binds cursors to a freshly read complete recipient set", async context => {
  const f = await fixture(context), first = await f.service.listInviteTargetUsers(f.request)
  f.state.csv += "900000000000000001\r\n"
  await assert.rejects(f.service.listInviteTargetUsers({ ...f.request, cursor: first.page.nextCursor! }))
  assert.equal(f.calls.filter(call => call.path === CSV_PATH).length, 2)
})

test("target audit actual facade captures caller options pins and shared key before identity awaits", async context => {
  const f = await fixture(context, { count: 1 }), controller = new AbortController(), replacement = new AbortController()
  replacement.abort(PRIVATE_ERROR)
  const options = { signal: controller.signal }
  f.key.fill(9)
  f.state.onIdentity = () => { f.request.channelId = OTHER; f.request.inviteRef = CODE; f.config.expectedApplicationId = OTHER; f.config.expectedBotId = OTHER; options.signal = replacement.signal }
  const result = await f.service.listInviteTargetUsers(f.request, options)
  assert.equal(result.channelId, CHANNEL); assert.equal(result.applicationId, APP); assert.equal(result.botId, BOT)
  assert.deepEqual(result.userIds, f.userIds); assert.ok(f.calls.every(call => !call.signal?.aborted)); assertPrivate(result)
})

test("target audit actual facade withholds results on authority identity and selected invite anchor drift", async context => {
  for (const drift of ["authority", "identity", "flags", "code"] as const) {
    const f = await fixture(context)
    f.state.onRead = () => { if (drift === "authority") f.state.permission = 0n; if (drift === "identity") f.state.applicationId = OTHER; if (drift === "flags") f.state.flags = 1; if (drift === "code") f.state.changedCode = true }
    await assert.rejects(f.service.listInviteTargetUsers(f.request), error => { assertPrivate(String(error)); return true })
    assert.equal(f.calls.filter(call => call.path === CSV_PATH).length, 1)
  }
  const f = await fixture(context, { count: 1 })
  f.state.onRead = () => { f.state.uses++ }
  assert.equal((await f.service.listInviteTargetUsers(f.request)).atomicSnapshotVerified, false)
})

test("target audit actual transport refuses malformed selected bodies and non-200 responses without retry", async context => {
  for (const status of [204, 403, 429, 500]) {
    const f = await fixture(context); f.state.status = status
    for (const job of [false, true]) {
      await assert.rejects(job ? f.service.getInviteTargetUsersJobStatus(f.request) : f.service.listInviteTargetUsers(f.request), error => { assertPrivate(String(error)); return true })
      assert.equal(f.calls.filter(call => call.path === (job ? JOB_PATH : CSV_PATH)).length, 1)
    }
  }
  const f = await fixture(context); f.state.job.status = 4; f.state.csv = `user_id\n${PROFILE}\n`
  await assert.rejects(f.service.getInviteTargetUsersJobStatus(f.request)); await assert.rejects(f.service.listInviteTargetUsers(f.request))
})

test("target audit actual facade observes native abort before HTTP and after selected read without exposing its reason", async context => {
  const f = await fixture(context), controller = new AbortController(); let callbacks = 0
  const reason = new Proxy({}, { get() { callbacks++; throw new Error(PRIVATE_ERROR) } })
  controller.abort(reason)
  await assert.rejects(f.service.listInviteTargetUsers(f.request, { signal: controller.signal }), error => { assertPrivate(String(error)); return true })
  assert.equal(f.calls.length, 0)
  const after = new AbortController()
  f.state.onRead = () => after.abort(reason)
  await assert.rejects(f.service.getInviteTargetUsersJobStatus(f.request, { signal: after.signal }), error => { assertPrivate(String(error)); return true })
  assert.equal(f.calls.filter(call => call.path === JOB_PATH).length, 1); assert.equal(callbacks, 0)
})
