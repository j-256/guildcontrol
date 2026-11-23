import assert from "node:assert/strict"
import test from "node:test"
import { InviteService, createInviteReference } from "../src/invite-service.js"
import type { InviteServiceOptions } from "../src/invite-service.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"

const APP = "100", BOT = "200", GUILD = "300", CHANNEL = "400", ROLE = "500"
const CODE = "private-target-audit-capability", PROFILE = "private-target-audit-profile"
const CREATED = "2026-11-23T00:00:00.123Z", EXPIRES = "2026-11-23T01:00:00.123Z"
const KEY = new Uint8Array(32).fill(7)

function authorityFixture() {
  const calls: string[] = []
  const state = { allowed: true, channels: [CHANNEL], permission: P.MANAGE_GUILD.toString(), ownerId: "900", roleIds: [] as string[], uses: 3, changedCode: false, moved: false, targetType: null as number | null, flags: 0, beforeRead: undefined as undefined | (() => void), rawHook: undefined as undefined | ((name: string, value: unknown) => unknown), expiredScope: false }
  const wrap = <T>(name: string, value: T): T => { calls.push(name); return (state.rawHook ? state.rawHook(name, value) : value) as T }
  const unavailable = async (): Promise<never> => { throw new Error(PROFILE) }
  const policy = { assertGuildInviteAuditable() { throw new Error("Legacy invite-audit gate must not run") }, assertGuildInviteCreatable() { throw new Error("Creation gate must not run") }, assertGuildInviteDeletable() { throw new Error("Deletion gate must not run") }, assertInviteRoleAssignmentAllowed() { throw new Error("Role gate must not run") }, assertInviteTargetAuditable(guild: string, channel: string) { if (!state.allowed || guild !== GUILD || !state.channels.includes(channel)) throw new Error(PROFILE) } }
  const client = {
    createChannelInvite: unavailable, deleteInvite: unavailable, getGuildVanityUrl: unavailable, getInvite: unavailable, getInviteTargetUserIds: unavailable, getInviteTargetUsersJobStatus: unavailable,
    async getGuild() { state.beforeRead?.(); return wrap("guild", { id: GUILD, name: PROFILE, owner_id: state.ownerId }) },
    async getGuildMember() { return wrap("member", { user: { id: BOT, username: PROFILE, bot: true }, roles: [ROLE], pending: false, communication_disabled_until: null }) },
    async getGuildRoles() { return wrap("roles", [{ id: GUILD, name: "@everyone", managed: false, position: 0, permissions: "0" }, { id: ROLE, name: PROFILE, managed: false, position: 1, permissions: state.permission }]) },
    async getGuildChannels() { return wrap("channels", [{ id: CHANNEL, guild_id: GUILD, name: PROFILE, type: 0, parent_id: null, permission_overwrites: [] }]) },
    async listGuildInvites() { return wrap("inventory", [{ code: state.changedCode ? CODE + "-changed" : CODE, type: 0, guildId: GUILD, channelId: state.moved ? "401" : CHANNEL, inviterUserId: "600", maxAge: 3600, maxUses: 100, temporary: false, uses: state.uses, flags: state.flags, roleIds: state.roleIds, targetApplicationId: null, targetType: state.targetType, targetUserId: state.targetType === 1 ? "700" : null, createdAt: CREATED, expiresAt: EXPIRES }]) },
  }
  const options: InviteServiceOptions = { client, policy, activityStore: { async append() { throw new Error("Read must not audit") }, async list() { return { entries: [], file: "/memory", skippedLines: 0 } } }, operationStore: { async get() { throw new Error("Read must not inspect receipts") }, async reserve() { throw new Error("Read must not reserve") }, async finish() { throw new Error("Read must not finish") } }, planKey: KEY }
  return { authority: new InviteService(options), options, policy, client, calls, state, request: { guildId: GUILD, channelId: CHANNEL, inviteRef: createInviteReference(KEY, GUILD, CODE) } }
}

test("target audit authority uses independent scope and existing complete inventory proof without creation or role dependencies", async () => {
  const f = authorityFixture()
  const review = (f.authority as unknown as { reviewInviteTargetAuditAuthority?: (...args: unknown[]) => Promise<any> }).reviewInviteTargetAuditAuthority
  assert.equal(typeof review, "function")
  const result = await review!.call(f.authority, APP, BOT, f.request, {})
  assert.equal(result.code, CODE)
  assert.match(result.identityAnchor, /^hmac-sha256:/)
  assert.deepEqual(result.access, { complete: true, manageGuild: true, botIsGuildOwner: false, botAdministrator: false, basis: "local-guild-owner-or-manage-guild" })
  assert.deepEqual(f.calls.sort(), ["channels", "guild", "inventory", "member", "roles"])
  assert.doesNotMatch(JSON.stringify(result.access), new RegExp(PROFILE))
})

async function serviceFixture(count = 2000) {
  const f = authorityFixture()
  const { InviteTargetAuditService } = await import("../src/invite-target-audit-service.js")
  const key = new Uint8Array(KEY)
  const state = { csv: `user_id\n${Array.from({ length: count }, (_, i) => String(10000 + i)).reverse().join("\n")}${count ? "\n" : ""}`, job: { status: 0, total_users: 0, processed_users: 0, created_at: null, completed_at: null, error_message: null } as Record<string, unknown>, onRead: undefined as undefined | (() => void), onIdentity: undefined as undefined | (() => void), rawIdentity: undefined as unknown }
  const client = {
    async getCurrentApplication() { f.calls.push("application"); state.onIdentity?.(); return (state.rawIdentity ?? { id: APP, name: PROFILE, description: "", bot: { id: BOT, username: PROFILE, bot: true } }) as any },
    async getCurrentUser() { f.calls.push("user"); return { id: BOT, username: PROFILE, bot: true } },
    async getInviteTargetUsersForAudit(code: string) { f.calls.push("csv"); assert.equal(code, CODE); state.onRead?.(); return state.csv },
    async getInviteTargetUsersJobStatusForAudit(code: string) { f.calls.push("job"); assert.equal(code, CODE); state.onRead?.(); return state.job },
  }
  const options = { client, authority: f.authority, policy: f.policy, cursorKey: key, expectedApplicationId: APP, expectedBotId: BOT }
  return { ...f, readState: state, readClient: client, serviceOptions: options, key, service: new InviteTargetAuditService(options) }
}

test("target audience list parses complete aggregates before process-bound stateless pages and leaks no capabilities", async () => {
  const f = await serviceFixture(), first = await f.service.list(APP, BOT, f.request)
  assert.equal(first.userCount, 2000)
  assert.equal(first.userIds.length, 100)
  assert.deepEqual(first.userIds.slice(0, 3), ["10000", "10001", "10002"])
  assert.equal(first.emptyListMeaning, "not-applicable")
  assert.equal(first.atomicSnapshotVerified, false); assert.equal(first.recipientEligibilityVerified, false)
  assert.equal(first.page.hasMore, true); assert.ok(first.page.nextCursor)
  const next = await f.service.list(APP, BOT, { ...f.request, limit: 1000, cursor: first.page.nextCursor! })
  assert.equal(next.page.offset, 100); assert.equal(next.page.returned, 1000); assert.equal(next.setDigest, first.setDigest)
  assert.equal(next.userIds[0], "10100")
  assert.deepEqual(next.limits, { aggregateUserIds: 10000, csvBytes: 262144, pageMaximum: 1000 })
  assert.equal(f.calls.filter(call => call === "csv").length, 2)
  assert.doesNotMatch(JSON.stringify([first, next]), new RegExp([CODE, PROFILE, "identityAnchor", "user_id\\n"].join("|")))
})

test("target audience empty and maximum snapshots remain complete observations", async () => {
  for (const count of [0, 10000]) {
    const f = await serviceFixture(count), result = await f.service.list(APP, BOT, { ...f.request, limit: 1000 })
    assert.equal(result.userCount, count)
    assert.equal(result.emptyListMeaning, count ? "not-applicable" : "not-inferred")
    assert.equal(result.userIds.length, Math.min(count, 1000))
    assert.equal(result.page.total, count)
  }
})

test("target audience jobs preserve nullable contradictory observations without claiming completion attribution", async () => {
  const f = await serviceFixture()
  f.readState.job = { status: 2, total_users: 1, processed_users: 9, created_at: "2026-11-23T00:00:00.123456789Z", completed_at: null, error_message: PROFILE, unexpected_private_field: CODE }
  const result = await f.service.getJobStatus(APP, BOT, f.request)
  assert.equal(result.job.statusName, "completed"); assert.equal(result.job.processedUsers, 9)
  assert.equal(result.job.createdAt, "2026-11-23T00:00:00.123456789Z"); assert.equal(result.job.completedAt, null)
  assert.equal(result.job.errorPresent, true); assert.equal(result.job.unknownFieldCount, 1)
  assert.equal(result.jobAttributionVerified, false); assert.equal(result.currentRecipientSetVerified, false); assert.equal(result.atomicSnapshotVerified, false)
  assert.doesNotMatch(JSON.stringify(result), new RegExp([CODE, PROFILE, "unexpected_private"].join("|")))
  const g = await serviceFixture(), unspecified = await g.service.getJobStatus(APP, BOT, g.request)
  assert.equal(unspecified.job.statusName, "unspecified"); assert.equal(unspecified.job.createdAt, null)
})

test("target audience input options scope pins and cursors refuse before HTTP without caller callbacks", async () => {
  const f = await serviceFixture(); let callbacks = 0
  const malformed = [{ ...f.request, guildId: "0300" }, { ...f.request, inviteRef: CODE }, { ...f.request, limit: undefined }, { ...f.request, limit: 1001 }, { ...f.request, cursor: null }, Object.create(f.request), new Proxy(f.request, { ownKeys() { callbacks++; return [] } }), Object.defineProperty({ ...f.request }, "channelId", { enumerable: true, get() { callbacks++; return CHANNEL } })]
  for (const request of malformed) await assert.rejects(f.service.list(APP, BOT, request as never))
  for (const options of [Object.create({ signal: undefined }), Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return undefined } }), { auditReason: PROFILE }]) await assert.rejects(f.service.list(APP, BOT, f.request, options as never))
  await assert.rejects(f.service.list("101", BOT, f.request))
  await assert.rejects(f.service.list(APP, BOT, { ...f.request, channelId: "401" }))
  await assert.rejects(f.service.list(APP, BOT, { ...f.request, cursor: "malformed" }))
  assert.equal(callbacks, 0); assert.deepEqual(f.calls, [])
  const first = await f.service.list(APP, BOT, f.request)
  f.calls.length = 0
  const cursor = first.page.nextCursor!
  await assert.rejects(f.service.list(APP, BOT, { ...f.request, cursor: cursor.slice(0, -1) + (cursor.endsWith("a") ? "b" : "a") }))
  await assert.rejects(f.service.list(APP, BOT, { ...f.request, guildId: "301", cursor }))
  assert.deepEqual(f.calls, [])
})

test("target audience pagination refuses set drift rather than mixing snapshots", async () => {
  const f = await serviceFixture(), first = await f.service.list(APP, BOT, f.request)
  f.readState.csv += "99999\n"
  await assert.rejects(f.service.list(APP, BOT, { ...f.request, cursor: first.page.nextCursor! }))
})

test("target audience captures caller request pins and key before identity awaits", async () => {
  const f = await serviceFixture()
  f.key.fill(9); f.serviceOptions.expectedApplicationId = "101"; f.serviceOptions.expectedBotId = "201"
  f.readState.onIdentity = () => { f.request.channelId = "401" }
  const result = await f.service.list(APP, BOT, f.request)
  assert.equal(result.channelId, CHANNEL); assert.equal(f.request.channelId, "401")
  assert.ok(result.page.nextCursor)
})

test("target audience bookends reject scope loss changed capability and identity after the selected read", async () => {
  for (const change of ["scope", "code", "channel", "target", "flags", "identity"] as const) {
    const f = await serviceFixture()
    f.readState.onRead = () => {
      if (change === "scope") f.state.allowed = false
      if (change === "code") f.state.changedCode = true
      if (change === "channel") f.state.moved = true
      if (change === "target") f.state.targetType = 1
      if (change === "flags") f.state.flags = 1
      if (change === "identity") f.readState.rawIdentity = { id: "101", bot: { id: BOT } }
    }
    await assert.rejects(f.service.list(APP, BOT, f.request))
    assert.equal(f.calls.filter(call => call === "csv").length, 1)
  }
})

test("target audience captures each authority and identity result before legacy parsers and later awaits", async () => {
  for (const source of ["guild", "roles", "identity"] as const) {
    const f = await serviceFixture(); let callbacks = 0
    if (source === "identity") f.readState.rawIdentity = Object.defineProperty({ bot: { id: BOT } }, "id", { enumerable: true, get() { callbacks++; return APP } })
    else f.state.rawHook = (name, value) => {
      if (name !== source) return value
      if (source === "guild") return Object.defineProperty({ ...(value as object) }, "id", { enumerable: true, get() { callbacks++; return GUILD } })
      const roles = value as any[]
      return [roles[0], Object.defineProperty({ ...roles[1] }, "permissions", { enumerable: true, get() { callbacks++; return P.MANAGE_GUILD.toString() } })]
    }
    await assert.rejects(f.service.list(APP, BOT, f.request))
    assert.equal(callbacks, 0); assert.ok(!f.calls.includes("csv"))
  }
})

test("target audience authority optional gate and exact reference/channel checks fail closed", async () => {
  const f = authorityFixture()
  const review = (f.authority as any).reviewInviteTargetAuditAuthority.bind(f.authority)
  await assert.rejects(review(APP, BOT, { ...f.request, channelId: "401" }))
  await assert.rejects(review(APP, BOT, { ...f.request, guildId: "0300" }))
  assert.deepEqual(f.calls, [])
  Object.assign(f.policy, { assertInviteTargetAuditable: undefined })
  await assert.rejects(review(APP, BOT, f.request))
  assert.deepEqual(f.calls, [])
  const g = authorityFixture()
  g.state.permission = P.VIEW_AUDIT_LOG.toString()
  await assert.rejects((g.authority as any).reviewInviteTargetAuditAuthority(APP, BOT, g.request))
  assert.ok(g.calls.includes("inventory"))
})

test("target audience malformed CSV/job/provider failures and cancellation expose no private data", async () => {
  for (const value of ["user_id\n1\n1\n", "user_id\n01\n", "user_id,user_name\n1,x\n", "user_id\n" + "1".repeat(262144)]) {
    const f = await serviceFixture(); f.readState.csv = value
    await assert.rejects(f.service.list(APP, BOT, f.request), (error: any) => { assert.doesNotMatch(JSON.stringify(error), new RegExp([CODE, PROFILE].join("|"))); return true })
  }
  const f = await serviceFixture(); f.readState.job = { status: 0 }
  await assert.rejects(f.service.getJobStatus(APP, BOT, f.request))
  const g = await serviceFixture(), control = new AbortController(); let callbacks = 0
  g.readState.onRead = () => control.abort(new Proxy({}, { get() { callbacks++; return PROFILE } }))
  await assert.rejects(g.service.list(APP, BOT, g.request, { signal: control.signal }))
  assert.equal(callbacks, 0)
  const h = await serviceFixture()
  h.readClient.getInviteTargetUsersForAudit = async () => { throw new Error(CODE + PROFILE) }
  await assert.rejects(h.service.list(APP, BOT, h.request), (error: any) => { assert.doesNotMatch(JSON.stringify(error), new RegExp([CODE, PROFILE].join("|"))); return true })
})

test("target audience owner evidence and role-granting inventory remain inspection without write authority", async () => {
  const owner = await serviceFixture()
  owner.state.ownerId = BOT; owner.state.permission = "0"
  const result = await owner.service.list(APP, BOT, owner.request)
  assert.equal(result.access.botIsGuildOwner, true); assert.equal(result.access.manageGuild, true)
  const grant = await serviceFixture()
  grant.state.roleIds = [ROLE]
  const inspected = await grant.service.list(APP, BOT, grant.request)
  assert.equal(inspected.userCount, 2000)
  assert.equal(Object.hasOwn(inspected, "roles"), false)
  assert.doesNotMatch(JSON.stringify(inspected), new RegExp(PROFILE))
})

test("target audience consumption counters can change without claiming an atomic snapshot", async () => {
  const f = await serviceFixture()
  f.readState.onRead = () => { f.state.uses = 4 }
  const result = await f.service.list(APP, BOT, f.request)
  assert.equal(result.atomicSnapshotVerified, false)
  assert.equal(result.userCount, 2000)
})

test("target audience captures private authority results and never projects an injected code or anchor", async () => {
  const f = await serviceFixture(), { InviteTargetAuditService } = await import("../src/invite-target-audit-service.js")
  const original = await f.authority.reviewInviteTargetAuditAuthority(APP, BOT, f.request)
  let callbacks = 0
  const authority = { async reviewInviteTargetAuditAuthority() { return Object.defineProperty({ ...original }, "code", { enumerable: true, get() { callbacks++; return CODE } }) } }
  const service = new InviteTargetAuditService({ ...f.serviceOptions, authority })
  await assert.rejects(service.list(APP, BOT, f.request), (error: any) => { assert.doesNotMatch(JSON.stringify(error), new RegExp([CODE, PROFILE].join("|"))); return true })
  assert.equal(callbacks, 0)
  assert.ok(!f.calls.includes("csv"))
})

test("target audience captures selected optional read methods before identity awaits and missing ports fail before HTTP", async () => {
  for (const kind of ["csv", "job"] as const) {
    const f = await serviceFixture()
    f.readState.onIdentity = () => {
      if (kind === "csv") f.readClient.getInviteTargetUsersForAudit = async () => { throw new Error(PROFILE) }
      else f.readClient.getInviteTargetUsersJobStatusForAudit = async () => { throw new Error(PROFILE) }
    }
    if (kind === "csv") assert.equal((await f.service.list(APP, BOT, f.request)).userCount, 2000)
    else assert.equal((await f.service.getJobStatus(APP, BOT, f.request)).job.status, 0)
    const g = await serviceFixture()
    Object.assign(g.readClient, kind === "csv" ? { getInviteTargetUsersForAudit: undefined } : { getInviteTargetUsersJobStatusForAudit: undefined })
    if (kind === "csv") await assert.rejects(g.service.list(APP, BOT, g.request))
    else await assert.rejects(g.service.getJobStatus(APP, BOT, g.request))
    assert.deepEqual(g.calls, [])
  }
})

test("target audience rejects local scope before touching an optional selected port getter", async () => {
  const f = await serviceFixture(); let callbacks = 0
  f.state.allowed = false
  Object.defineProperty(f.readClient, "getInviteTargetUsersForAudit", { get() { callbacks++; throw new Error(PROFILE) } })
  await assert.rejects(f.service.list(APP, BOT, f.request))
  assert.equal(callbacks, 0); assert.deepEqual(f.calls, [])
})

test("target audience never inherits missing connector identity or role permission evidence", async () => {
  for (const source of ["identity", "permissions"] as const) {
    const f = await serviceFixture(); let callbacks = 0
    const property = source === "identity" ? "bot" : "permissions"
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, property)
    if (source === "identity") f.readState.rawIdentity = { id: APP }
    else f.state.rawHook = (name, value) => {
      if (name !== "roles") return value
      const rows = value as Record<string, unknown>[]
      const { permissions: ignored, ...role } = rows[1]!; void ignored
      return [rows[0], role]
    }
    Object.defineProperty(Object.prototype, property, { configurable: true, get() { callbacks++; return source === "identity" ? { id: BOT, bot: true } : P.MANAGE_GUILD.toString() } })
    try {
      await assert.rejects(f.service.list(APP, BOT, f.request))
      assert.equal(callbacks, 0)
    } finally {
      if (previous) Object.defineProperty(Object.prototype, property, previous)
      else Reflect.deleteProperty(Object.prototype, property)
    }
  }
})

test("target audience support evidence requires own bot and channel guild/name fields used by the compiler", async () => {
  for (const source of ["member-bot", "channel-guild", "channel-name"] as const) {
    const f = await serviceFixture(); let callbacks = 0
    const property = source === "member-bot" ? "bot" : source === "channel-guild" ? "guild_id" : "name"
    f.state.rawHook = (name, value) => {
      if (source === "member-bot" && name === "member") {
        const row = value as any, { bot: ignored, ...user } = row.user; void ignored
        return { ...row, user }
      }
      if (source !== "member-bot" && name === "channels") {
        const row = { ...(value as any[])[0] }; delete row[property]
        return [row]
      }
      return value
    }
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, property)
    Object.defineProperty(Object.prototype, property, { configurable: true, get() { callbacks++; return source === "member-bot" ? true : source === "channel-guild" ? GUILD : PROFILE } })
    try {
      await assert.rejects(f.service.list(APP, BOT, f.request))
      assert.equal(callbacks, 0)
    } finally {
      if (previous) Object.defineProperty(Object.prototype, property, previous)
      else Reflect.deleteProperty(Object.prototype, property)
    }
  }
})

test("target audience own-field guards preserve opaque channel metadata without inventing optional names", async () => {
  const f = await serviceFixture()
  Object.assign(f.client, { async getGuildChannels() { return [{ id: CHANNEL, guild_id: GUILD, type: 99 }] } })
  assert.equal((await f.service.list(APP, BOT, f.request)).userCount, 2000)
})


test("target audience constructor copies native key bytes without invoking typed-array callbacks", async () => {
  const { InviteTargetAuditService } = await import("../src/invite-target-audit-service.js")
  const f = await serviceFixture()
  let callbacks = 0
  const key = new Uint8Array(KEY)
  Object.defineProperty(key, "byteLength", { get() { callbacks++; throw new Error(PROFILE) } })
  Object.defineProperty(key, Symbol.iterator, { value() { callbacks++; throw new Error(PROFILE) } })
  const service = new InviteTargetAuditService({ ...f.serviceOptions, cursorKey: key })
  key.fill(0)
  assert.equal((await service.list(APP, BOT, f.request)).userCount, 2000)
  assert.equal(callbacks, 0)
  const shared = new Uint8Array(new SharedArrayBuffer(KEY.byteLength))
  const detached = new Uint8Array(KEY)
  structuredClone(detached.buffer, { transfer: [detached.buffer] })
  for (const invalid of [shared, detached, new Proxy(new Uint8Array(KEY), {})]) {
    assert.throws(() => new InviteTargetAuditService({ ...f.serviceOptions, cursorKey: invalid }), error => {
      assert.ok(error instanceof Error)
      assert.doesNotMatch(error.message, new RegExp(PROFILE))
      assert.match(error.message, /evidence is invalid or unavailable/u)
      return true
    })
  }
})
