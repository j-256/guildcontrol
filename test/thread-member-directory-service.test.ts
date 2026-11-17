import assert from "node:assert/strict"
import test from "node:test"

import { DISCORD_CHANNEL_TYPES } from "../src/constants.js"
import { DiscordClient, type DiscordThreadMemberDirectoryPage } from "../src/discord-client.js"
import { DiscordApiError, PolicyError, ThreadGovernanceEvidenceError } from "../src/errors.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import type { ThreadStateAuditResult } from "../src/thread-governance-service.js"
import {
  ThreadMemberDirectoryEvidenceError,
  ThreadMemberDirectoryService,
  type ThreadMemberDirectoryServiceOptions,
} from "../src/thread-member-directory-service.js"

const APPLICATION_ID = "100000000000000001"
const BOT_ID = "200000000000000001"
const GUILD_ID = "300000000000000001"
const OWNER_ID = "300000000000000002"
const PARENT_ID = "400000000000000001"
const THREAD_ID = "400000000000000002"
const ROLE_ID = "500000000000000001"
const FIRST_USER_ID = "600000000000000001"
const SECOND_USER_ID = "600000000000000002"
const JOINED_AT = "2026-11-17T12:00:00.000Z"

function audit(): ThreadStateAuditResult {
  return {
    applicationId: APPLICATION_ID,
    botId: BOT_ID,
    connectorMembership: { isMember: true, joinedAt: JOINED_AT, unknownFieldCount: 0, userId: BOT_ID },
    guild: { id: GUILD_ID, name: "private-guild-name", ownerId: OWNER_ID },
    parent: { id: PARENT_ID, name: "private-parent-name", type: DISCORD_CHANNEL_TYPES.text },
    permission: {
      administrator: false,
      allowed: true,
      appliedRoleIds: [GUILD_ID, ROLE_ID],
      effectivePermissionNames: ["VIEW_CHANNEL"],
      effectivePermissions: DISCORD_PERMISSIONS.VIEW_CHANNEL.toString(),
      guildOwner: false,
      missingPermissions: [],
      requestedPermissions: ["VIEW_CHANNEL"],
      unknownPermissionBits: "0",
      warnings: [],
    },
    privacy: {
      embeddedGuildMembers: "never-requested",
      enumeration: "none",
      omittedFields: ["current-user membership object"],
      persistence: "content-free-outcomes-only",
      rawPayloadExposed: false,
    },
    schemaVersion: 1,
    status: "ok",
    thread: {
      archived: false,
      autoArchiveDuration: 1440,
      guildId: GUILD_ID,
      id: THREAD_ID,
      invitable: true,
      locked: false,
      name: "private-thread-name",
      ownerId: OWNER_ID,
      parentId: PARENT_ID,
      rateLimitPerUser: 0,
      type: "private",
      unknownFieldCount: 0,
      unknownMetadataFieldCount: 0,
    },
    warnings: [],
  }
}

function page(): DiscordThreadMemberDirectoryPage {
  return {
    members: [{ threadId: THREAD_ID, userId: FIRST_USER_ID, joinedAt: JOINED_AT, flags: 0, unknownFieldCount: 1 }],
    nextAfterUserId: FIRST_USER_ID,
    pagination: "page-observation-not-snapshot",
    embeddedMembersDiscarded: 1,
  }
}

function fixture(failures: { beforeError?: unknown; pageError?: unknown; afterError?: unknown } = {}) {
  const state = {
    before: audit(),
    after: audit(),
    page: page(),
    denied: false,
    revoked: false,
  }
  const events: string[] = []
  const requests: unknown[] = []
  let auditCalls = 0
  const options: ThreadMemberDirectoryServiceOptions = {
    client: {
      async listThreadMemberDirectory(threadId, request) {
        events.push("enumerate")
        assert.equal(threadId, THREAD_ID)
        requests.push(request)
        if (failures.pageError) throw failures.pageError
        return structuredClone(state.page)
      },
    },
    policy: {
      assertThreadMemberDirectoryAllowed(guildId, threadId) {
        events.push("policy")
        assert.equal(guildId, GUILD_ID)
        assert.equal(threadId, THREAD_ID)
        if (state.denied || state.revoked && events.includes("enumerate")) throw new Error("directory scope denied")
      },
    },
    async getThreadStateAudit(applicationId, botId, guildId, threadId, request) {
      assert.equal(applicationId, APPLICATION_ID)
      assert.equal(botId, BOT_ID)
      assert.equal(guildId, GUILD_ID)
      assert.equal(threadId, THREAD_ID)
      requests.push(request)
      events.push("audit")
      auditCalls += 1
      if (auditCalls === 1 && failures.beforeError) throw failures.beforeError
      if (auditCalls > 1 && failures.afterError) throw failures.afterError
      return structuredClone(auditCalls === 1 ? state.before : state.after)
    },
  }
  const service = new ThreadMemberDirectoryService(options)
  return { events, requests, service, state, options }
}

function reason(expected: string) {
  return (error: unknown) => error instanceof ThreadMemberDirectoryEvidenceError && error.reasonCode === expected
}

test("thread member directory brackets one minimized page with exact current access proof", async () => {
  const target = fixture()
  const result = await target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID)
  assert.deepEqual(target.events, ["policy", "audit", "enumerate", "policy", "audit"])
  assert.deepEqual(target.requests[1], { limit: 25 })
  assert.equal(result.applicationId, APPLICATION_ID)
  assert.equal(result.botId, BOT_ID)
  assert.equal(result.parentId, PARENT_ID)
  assert.equal(Number.isSafeInteger(result.runtime.elapsedMs), true)
  assert.ok(result.runtime.elapsedMs >= 0)
  assert.deepEqual(result.members, [{ threadId: THREAD_ID, userId: FIRST_USER_ID, joinedAt: JOINED_AT, flags: 0, unknownFieldCount: 1 }])
  assert.deepEqual(result.page, { afterUserId: null, exhausted: false, nextAfterUserId: FIRST_USER_ID, requestedLimit: 25, returned: 1, snapshotComplete: false, consistency: "non-atomic-page-observation" })
  assert.deepEqual(result.privacy, { embeddedGuildMembers: "received-and-discarded", embeddedMembersDiscarded: 1, enumeration: "one-bounded-page", persistence: "none", profiles: "omitted", rawPayloadExposed: false })
  assert.doesNotMatch(JSON.stringify(result), /private-|username|avatar|nickname|globalName|memberCount|totalMembers/u)
})

test("thread member directory requires affirmative intent and separate scope before enumeration", async () => {
  for (const status of ["disabled", "unknown"] as const) {
    const target = fixture()
    await assert.rejects(() => target.service.list(APPLICATION_ID, BOT_ID, status, GUILD_ID, THREAD_ID), reason("intent-required"))
    assert.deepEqual(target.events, [])
  }
  const denied = fixture()
  denied.state.denied = true
  await assert.rejects(() => denied.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID), /directory scope denied/u)
  assert.deepEqual(denied.events, ["policy"])
})

test("thread member directory rejects malformed IDs and non-finite or unsupported query fields", async () => {
  for (const options of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { limit: NaN }, { limit: Infinity }, { afterUserId: "0" }, { afterUserId: "invalid" }, { with_member: false }, { query: "profile" }, { signal: {} }]) {
    const target = fixture()
    await assert.rejects(() => target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID, options as never), RangeError)
    assert.deepEqual(target.events, [])
  }
  for (const ids of [["0", BOT_ID, GUILD_ID, THREAD_ID], [APPLICATION_ID, "bad", GUILD_ID, THREAD_ID], [APPLICATION_ID, BOT_ID, "0", THREAD_ID], [APPLICATION_ID, BOT_ID, GUILD_ID, "bad"]]) {
    const target = fixture()
    await assert.rejects(() => target.service.list(ids[0]!, ids[1]!, "enabled", ids[2]!, ids[3]!), RangeError)
    assert.deepEqual(target.events, [])
  }
})

test("thread member directory validates exact identity, complete visibility, and private access", async () => {
  for (const invalid of ["application", "bot", "guild", "thread", "parent", "permission", "unknown-permissions", "private-access", "unknown-lifecycle", "wrong-parent-type", "obfuscated"] as const) {
    const target = fixture()
    const value = target.state.before
    if (invalid === "application") value.applicationId = OWNER_ID
    if (invalid === "bot") value.botId = OWNER_ID
    if (invalid === "guild") value.guild.id = OWNER_ID
    if (invalid === "thread") value.thread.id = OWNER_ID
    if (invalid === "parent") value.parent.id = OWNER_ID
    if (invalid === "permission") value.permission.effectivePermissions = "0"
    if (invalid === "unknown-permissions") (value.permission as { unknownPermissionBits: string }).unknownPermissionBits = "1"
    if (invalid === "private-access") value.connectorMembership.isMember = false
    if (invalid === "unknown-lifecycle") value.thread.unknownMetadataFieldCount = 1
    if (invalid === "wrong-parent-type") value.parent.type = DISCORD_CHANNEL_TYPES.voice
    if (invalid === "obfuscated") value.thread.flags = 131_072
    await assert.rejects(() => target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID), reason("audit-evidence"))
    assert.equal(target.events.includes("enumerate"), false)
  }
})

test("thread member directory permits current private moderator access and archived visible public threads", async () => {
  for (const mode of ["moderator", "public"] as const) {
    const target = fixture()
    for (const value of [target.state.before, target.state.after]) {
      value.connectorMembership = { ...value.connectorMembership, isMember: false, joinedAt: null }
      value.thread.archived = true
      value.thread.locked = true
      if (mode === "moderator") {
        value.permission.effectivePermissions = (DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.MANAGE_THREADS).toString()
        value.permission.effectivePermissionNames.push("MANAGE_THREADS")
      } else {
        value.thread.type = "public"
        value.thread.invitable = null
      }
    }
    const result = await target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID)
    assert.equal(result.members.length, 1)
  }
})

test("thread member directory never returns rows after bracketed authority or scope changes", async () => {
  for (const changed of ["parent", "roles", "lifecycle", "membership", "permissions", "privacy", "scope"] as const) {
    const target = fixture()
    if (changed === "parent") { target.state.after.parent.id = OWNER_ID; target.state.after.thread.parentId = OWNER_ID }
    if (changed === "roles") target.state.after.permission.appliedRoleIds.push(OWNER_ID)
    if (changed === "lifecycle") target.state.after.thread.archived = true
    if (changed === "membership") target.state.after.connectorMembership.isMember = false
    if (changed === "permissions") { target.state.after.permission.effectivePermissions = (DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.MANAGE_THREADS).toString(); target.state.after.permission.effectivePermissionNames.push("MANAGE_THREADS") }
    if (changed === "privacy") (target.state.after.privacy as { enumeration: string }).enumeration = "all"
    if (changed === "scope") target.state.revoked = true
    await assert.rejects(() => target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID))
    assert.equal(target.events.filter((event) => event === "enumerate").length, 1)
  }
})

test("thread member directory ignores names, join-time churn, and harmless canonical ordering", async () => {
  const target = fixture()
  target.state.after.guild.name = "changed-profile-text"
  target.state.after.parent.name = "changed-channel-name"
  target.state.after.thread.name = "changed-thread-name"
  target.state.after.connectorMembership.joinedAt = "2026-11-17T12:01:00.000Z"
  target.state.after.permission.appliedRoleIds.reverse()
  const result = await target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID)
  assert.equal(result.status, "ok")
  assert.doesNotMatch(JSON.stringify(result), /changed-|private-/u)
})

test("thread member directory keeps a cursor for short pages and marks only empty pages exhausted", async () => {
  const target = fixture()
  target.state.page.members[0]!.userId = SECOND_USER_ID
  target.state.page.nextAfterUserId = SECOND_USER_ID
  const result = await target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID, { afterUserId: FIRST_USER_ID, limit: 100 })
  assert.equal(result.page.nextAfterUserId, SECOND_USER_ID)
  assert.equal(result.page.exhausted, false)
  assert.deepEqual(target.requests[1], { afterUserId: FIRST_USER_ID, limit: 100 })
  const empty = fixture()
  empty.state.page = { ...page(), members: [], nextAfterUserId: null, embeddedMembersDiscarded: 0 }
  const terminal = await empty.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID)
  assert.equal(terminal.page.exhausted, true)
  assert.equal(terminal.page.snapshotComplete, false)
  assert.equal(terminal.page.nextAfterUserId, null)
})

test("thread member directory rejects malformed, oversized, unordered, cursor-inconsistent or profile-bearing projections", async () => {
  const original = page()
  const row = original.members[0]!
  const variants: unknown[] = [
    null,
    [],
    { ...original, members: [row, row] },
    { ...original, members: [{ ...row, userId: SECOND_USER_ID }, row] },
    { ...original, members: new Array(1) },
    { ...original, members: Array.from({ length: 26 }, (_, index) => ({ ...row, userId: String(BigInt(FIRST_USER_ID) + BigInt(index)) })) },
    { ...original, members: [{ ...row, threadId: OWNER_ID }] },
    { ...original, members: [{ ...row, userId: "0" }] },
    { ...original, members: [{ ...row, joinedAt: "yesterday" }] },
    { ...original, members: [{ ...row, joinedAt: "2026-02-30T00:00:00.000Z" }] },
    { ...original, members: [{ ...row, flags: undefined }] },
    { ...original, members: [{ ...row, flags: -1 }] },
    { ...original, members: [{ ...row, unknownFieldCount: NaN }] },
    { ...original, members: [{ ...row, username: "private-profile" }] },
    { ...original, nextAfterUserId: SECOND_USER_ID },
    { ...original, embeddedMembersDiscarded: 2 },
    { ...original, embeddedMembersDiscarded: -1 },
    { ...original, pagination: "snapshot" },
  ]
  for (const value of variants) {
    const target = fixture()
    target.state.page = value as DiscordThreadMemberDirectoryPage
    await assert.rejects(() => target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID), reason("page-evidence"))
  }
  const staleCursor = fixture()
  await assert.rejects(() => staleCursor.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID, { afterUserId: FIRST_USER_ID }), reason("page-evidence"))
})

test("thread member directory forwards cancellation to both authority checks and one page", async () => {
  const target = fixture()
  const controller = new AbortController()
  await target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID, { signal: controller.signal })
  assert.equal(target.requests.every((value) => (value as { signal: AbortSignal }).signal === controller.signal), true)
  const aborted = fixture()
  controller.abort()
  await assert.rejects(() => aborted.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID, { signal: controller.signal }))
  assert.equal(aborted.events.includes("enumerate"), false)
})


test("thread member directory does not turn connector membership churn into a public membership snapshot", async () => {
  for (const mode of ["public", "moderator"] as const) {
    const target = fixture()
    for (const value of [target.state.before, target.state.after]) {
      if (mode === "public") { value.thread.type = "public"; value.thread.invitable = null }
      else {
        value.permission.effectivePermissions = (DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.MANAGE_THREADS).toString()
        value.permission.effectivePermissionNames.push("MANAGE_THREADS")
      }
    }
    target.state.after.connectorMembership.isMember = false
    target.state.after.connectorMembership.joinedAt = null
    const result = await target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID)
    assert.equal(result.page.snapshotComplete, false)
  }
})


test("thread member directory maps typed malformed evidence to bounded diagnostics without retaining private causes", async () => {
  for (const stage of ["beforeError", "pageError", "afterError"] as const) {
    const source = new ThreadGovernanceEvidenceError("private-profile-text", { cause: new Error("private-response-body") })
    const target = fixture({ [stage]: source })
    await assert.rejects(() => target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID), (error: unknown) => {
      assert.ok(error instanceof ThreadMemberDirectoryEvidenceError)
      assert.equal(error.reasonCode, stage === "pageError" ? "page-evidence" : "audit-evidence")
      assert.equal(error.cause, undefined)
      assert.doesNotMatch(JSON.stringify(error), /private-profile|private-response/u)
      assert.doesNotMatch(error.message, /private-profile|private-response/u)
      return true
    })
  }
})

test("thread member directory preserves API, cancellation, and policy errors from authority and page reads", async () => {
  const errors = [
    new DiscordApiError({ method: "GET", route: "/channels/{channel.id}", status: 403, code: 50001, message: "Discord request failed" }),
    new DOMException("Operation aborted", "AbortError"),
    new PolicyError("Directory scope denied"),
  ]
  for (const error of errors) {
    for (const stage of ["beforeError", "pageError", "afterError"] as const) {
      const target = fixture({ [stage]: error })
      await assert.rejects(() => target.service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID), (actual: unknown) => actual === error)
    }
  }
})


test("thread directory maps real transport projection failures into bounded page diagnostics", async () => {
  const target = fixture()
  const client = new DiscordClient({
    apiBaseUrl: "https://discord.test/api/v10", token: "synthetic-directory-token",
    fetchImplementation: async () => new Response(JSON.stringify([{ id: THREAD_ID, user_id: FIRST_USER_ID,
      flags: 0, join_timestamp: JOINED_AT, member: { user: { id: SECOND_USER_ID, username: "private-profile-value" } },
    }]), { status: 200, headers: { "content-type": "application/json" } }),
  })
  const service = new ThreadMemberDirectoryService({ ...target.options, client })
  await assert.rejects(() => service.list(APPLICATION_ID, BOT_ID, "enabled", GUILD_ID, THREAD_ID), (error: unknown) => {
    assert.ok(error instanceof ThreadMemberDirectoryEvidenceError)
    assert.equal(error.reasonCode, "page-evidence")
    assert.equal(error.cause, undefined)
    assert.doesNotMatch(JSON.stringify(error), /private-profile-value|username/u)
    return true
  })
})
