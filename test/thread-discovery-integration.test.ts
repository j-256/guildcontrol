import assert from "node:assert/strict"
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { DISCORD_APPLICATION_FLAGS } from "../src/constants.js"
import { DiscordClient } from "../src/discord-client.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const GUILD = "100000000000000001"
const OWNER = "300000000000000001"
const ROLE = "400000000000000001"
const PARENT = "500000000000000001"
const OTHER_PARENT = "500000000000000002"
const PUBLIC = "600000000000000001"
const PRIVATE = "600000000000000002"
const ARCHIVED = "600000000000000003"
const FUTURE = "600000000000000004"
const PROFILE = "private-thread-discovery-incidental-profile"
const STARTER = "private-thread-discovery-starter-content"
const REMAINDER = "private-thread-discovery-remainder"
const QUERY = "  cafe\u0301 / 😀 &?+"
const ARCHIVE_TIME = "2026-11-17T12:34:56.123456789+05:30"

interface Options {
  intent?: "enabled" | "disabled" | "unknown"
  manageThreads?: boolean
  activeTimeout?: boolean
  timeoutEvidence?: "omitted" | "malformed"
  conflictingDuplicate?: boolean
  onQuery?: () => void
  parentType?: 0 | 5 | 15 | 16
  disabledList?: boolean
  disabledSearch?: boolean
  wrongScope?: boolean
  exactScope?: boolean
  scopePublicOnly?: boolean
  unknownType?: boolean
  foreign?: boolean
  noMember?: boolean
  search202?: boolean
  malformed200?: boolean
  malformed202?: boolean
  hasMore?: boolean
  empty?: boolean
  offsetRows?: number
  afterQuery?: "permission" | "identity" | "parent" | "intent" | "manageThreads"
  queryError?: 403 | 429 | 503
  mutateCaller?: boolean
}

async function fixture(context: test.TestContext, options: Options = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-thread-discovery-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  let globalCalls = 0
  let recordCalls = 0
  let queries = 0
  let memberships = 0
  let identityReads = 0
  let parentReads = 0
  let afterQuery = false
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  context.after(() => { assert.equal(globalCalls, 0); assert.equal(recordCalls, 0) })
  const calls: Array<{ path: string; query: string }> = []
  const parentType = options.parentType ?? 0
  const permissions = P.VIEW_CHANNEL | P.READ_MESSAGE_HISTORY | (options.manageThreads === false ? 0n : P.MANAGE_THREADS)
  const parent = { id: PARENT, guild_id: GUILD, type: parentType, name: "Untrusted discovery parent", parent_id: null, flags: 0, permission_overwrites: [] }
  const row = (id: string, type: number, archived: boolean) => ({ id, guild_id: GUILD, parent_id: PARENT, type, name: "Untrusted discovery thread", owner_id: OWNER, flags: 0,
    thread_metadata: { archived, archive_timestamp: ARCHIVE_TIME, auto_archive_duration: 1440, locked: false, create_timestamp: "2026-01-01T00:00:00Z" },
    applied_tags: [], rate_limit_per_user: 0, message_count: 0, member_count: 1, total_message_sent: 0, member: { user: { username: PROFILE } }, future: { private: REMAINDER } })
  const publicType = parentType === 5 ? 10 : 11
  const publicRow = row(PUBLIC, publicType, false)
  const privateRow = row(PRIVATE, 12, false)
  const archivedRow = row(ARCHIVED, publicType, true)
  const rows = options.empty ? [] : [publicRow, ...(parentType === 0 ? [privateRow] : []), ...(options.unknownType ? [row(FUTURE, 999, false)] : [])]
  if (options.conflictingDuplicate) rows.push({ ...publicRow, id: PRIVATE })
  if (options.foreign) publicRow.guild_id = OWNER
  const starter = { id: "700000000000000001", channel_id: PUBLIC, guild_id: GUILD,
    author: { id: BOT, bot: true, username: "starter-author" }, content: STARTER, timestamp: "2026-11-17T00:00:00Z", edited_timestamp: null,
    tts: false, mention_everyone: false, mentions: [], mention_roles: [], attachments: [], embeds: [], pinned: false, type: 0, flags: 0, components: [], future: REMAINDER }
  let requestToMutate: { name?: string } | undefined
  const client = new DiscordClient({ apiBaseUrl: "https://thread-discovery-integration.invalid/api/v10", token: "synthetic-thread-discovery-token", maxRetries: 3,
    sleep: async () => assert.fail("Discovery must never retry"),
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.hostname, "thread-discovery-integration.invalid")
      assert.equal(init?.redirect, "error")
      assert.equal(init?.method, "GET")
      assert.equal(init?.body, undefined)
      const path = url.pathname.replace("/api/v10", "")
      calls.push({ path, query: url.search })
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
      if (path === "/applications/@me") {
        identityReads++
        if (options.mutateCaller && requestToMutate) requestToMutate.name = REMAINDER
        const intent = afterQuery && options.afterQuery === "intent" ? "disabled" : options.intent ?? "disabled"
        return json({ id: afterQuery && options.afterQuery === "identity" ? OWNER : APP, bot: { id: BOT, bot: true, username: PROFILE }, name: PROFILE, description: "",
          ...(intent === "unknown" ? {} : { flags: intent === "enabled" ? Number(DISCORD_APPLICATION_FLAGS.gatewayMessageContent) : 0 }) })
      }
      if (path === "/users/@me") return json({ id: BOT, bot: true, username: PROFILE })
      if (path === `/guilds/${GUILD}`) return json({ id: GUILD, owner_id: OWNER, name: PROFILE, features: [] })
      if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, bot: true, username: PROFILE }, roles: [ROLE], ...(options.timeoutEvidence === "omitted" ? {} : { communication_disabled_until: options.timeoutEvidence === "malformed" ? REMAINDER : options.activeTimeout ? "2099-01-01T00:00:00Z" : null }) })
      if (path === `/guilds/${GUILD}/roles`) return json([{ id: GUILD, name: "@everyone", position: 0, managed: false, permissions: "0" },
        { id: ROLE, name: PROFILE, position: 1, managed: false, permissions: (afterQuery && options.afterQuery === "permission" ? P.VIEW_CHANNEL : afterQuery && options.afterQuery === "manageThreads" ? P.VIEW_CHANNEL | P.READ_MESSAGE_HISTORY : permissions).toString() }])
      if (path === `/channels/${PARENT}`) {
        parentReads++
        return json(afterQuery && options.afterQuery === "parent" ? { ...parent, guild_id: OWNER } : parent)
      }
      if (path.startsWith("/channels/") && path.includes("/thread-members/")) {
        memberships++
        assert.equal(url.search, "?with_member=false")
        assert.equal(path, `/channels/${PRIVATE}/thread-members/${BOT}`)
        if (options.noMember) return json({ code: 10007, message: PROFILE }, 404)
        return json({ id: PRIVATE, user_id: BOT, join_timestamp: "2026-11-17T00:00:00Z", flags: 0, member: { user: { username: PROFILE } } })
      }
      if (path === `/channels/${PARENT}/threads/search`) {
        queries++
        if (options.queryError) return json({ code: "private-thread-discovery-code", message: REMAINDER, retry_after: 0.001 }, options.queryError)
        afterQuery = true
        options.onQuery?.()
        if (options.search202) return json(options.malformed202 ? { code: 110000, message: PROFILE } : { code: 110000, message: PROFILE, documents_indexed: 4, retry_after: 7 }, 202)
        if (options.malformed200) return json({ code: 110000, message: PROFILE, documents_indexed: 4, retry_after: 7 })
        return json({ threads: rows, members: [{ user: { username: PROFILE } }], first_messages: [starter], has_more: options.hasMore ?? false, total_results: 42 })
      }
      if (path === `/guilds/${GUILD}/threads/active`) {
        queries++
        return json({ threads: rows, members: [{ user: { username: PROFILE } }], first_messages: [starter] })
      }
      if (path.startsWith(`/channels/${PARENT}/threads/archived/`) || path.startsWith(`/channels/${PARENT}/users/@me/threads/archived/`)) {
        queries++
        afterQuery = true
        return json({ threads: options.empty ? [] : [path.endsWith("/private") ? { ...archivedRow, type: 12 } : archivedRow], members: [{ user: { username: PROFILE } }], first_messages: [starter], has_more: options.hasMore ?? false })
      }
      throw new Error("Unexpected synthetic discovery route")
    },
  })
  const config = loadFixtureConfig({ token: "synthetic-thread-discovery-token", capabilities: { threadDiscovery: !options.disabledList, threadIndexedSearch: !options.disabledSearch },
    scopes: { threadDiscoveryGuildIds: [GUILD], threadDiscoveryChannelIds: [options.wrongScope ? OTHER_PARENT : PARENT] },
    readScope: { guildIds: [GUILD], channelIds: [PARENT, OTHER_PARENT, ...(options.exactScope ? options.scopePublicOnly ? [PUBLIC] : [PUBLIC, PRIVATE, ARCHIVED, FUTURE] : [])] },
    threads: { reads: options.exactScope ? "exact" : "inherit" }, storage: { auditFile: join(root, "never-created-activity.jsonl") } })
  const service = new ConnectorService({ config, client,
    activityStore: { async append() { recordCalls++; throw new Error("Read cannot write activity") }, async list() { return { entries: [], skippedLines: 0, file: "unused" } } },
    writeCoordinator: { async run() { recordCalls++; throw new Error("Read cannot coordinate writes") } } })
  return { root, service, config, calls, starter, rows, counters: () => ({ globalCalls, recordCalls, queries, memberships, identityReads, parentReads }),
    captureRequest(request: { name?: string }) { requestToMutate = request } }
}

function discoverySearchInput() {
  return { guildId: GUILD, channelId: PARENT, acknowledgeIncidentalStarterContent: true as const, name: QUERY, limit: 25, offset: 0 }
}

test("thread discovery actual facade combines bounded metadata while discarding incidental starter and member content", async context => {
  const target = await fixture(context)
  const result = await target.service.listThreads({ guildId: GUILD, channelId: PARENT })
  assert.equal(result.mode, "list")
  assert.equal(result.application.id, APP)
  assert.equal(result.authorization.refreshed, true)
  assert.equal(result.messageContentIntent, "disabled")
  assert.ok(result.page.activeThreads.length > 0)
  assert.ok(result.page.archivedThreads.length > 0)
  assert.doesNotMatch(JSON.stringify(result), new RegExp(`${PROFILE}|${STARTER}|${REMAINDER}`))
  assert.ok(target.counters().identityReads >= 2)
  assert.ok(target.counters().parentReads >= 2)
  assert.equal(target.counters().queries, 2)
  assert.deepEqual(await readdir(target.root), [])
})

async function assertSafeDiscoveryFailure(operation: Promise<unknown>): Promise<void> {
  await assert.rejects(operation, error => {
    assert.ok(error instanceof Error)
    assert.doesNotMatch(String(error) + JSON.stringify(error), new RegExp(`${PROFILE}|${STARTER}|${REMAINDER}|cafe`))
    assert.equal(error.cause, undefined)
    return true
  })
}

test("thread discovery indexed metadata is independently opted in and works with disabled or unknown Message Content", async context => {
  for (const intent of ["disabled", "unknown"] as const) {
    await context.test(intent, async child => {
      const target = await fixture(child, { intent, mutateCaller: true })
      const request = discoverySearchInput()
      target.captureRequest(request)
      const result = await target.service.searchThreads(request)
      assert.equal(result.mode, "search")
      assert.equal(result.messageContentIntent, intent)
      assert.equal(result.page.kind, "search")
      if (result.page.kind !== "search") assert.fail("Expected indexed page")
      assert.equal(result.page.firstMessages.state, "discarded")
      assert.deepEqual(result.page.firstMessages.messages, [])
      assert.equal(result.page.page.totalResults, 42)
      assert.doesNotMatch(JSON.stringify(result), new RegExp(`${PROFILE}|${STARTER}|${REMAINDER}|starter-author`))
      const url = new URL(`https://thread-discovery-integration.invalid${target.calls.find(call => call.path.endsWith("/threads/search"))?.query}`)
      assert.equal(url.searchParams.get("name"), QUERY)
      assert.equal(url.searchParams.get("limit"), "25")
      assert.equal(url.searchParams.get("offset"), "0")
      assert.ok(target.counters().identityReads >= 2)
      assert.equal(target.counters().queries, 1)
      assert.deepEqual(await readdir(target.root), [])
    })
  }
})

test("thread discovery explicit starter output requires fresh enabled intent and returns only already-provided bound content", async context => {
  const target = await fixture(context, { intent: "enabled" })
  const result = await target.service.searchThreads({ ...discoverySearchInput(), includeStarterMessages: true })
  assert.equal(result.page.kind, "search")
  if (result.page.kind !== "search") assert.fail("Expected indexed page")
  assert.equal(result.page.firstMessages.state, "reported")
  assert.equal(result.page.firstMessages.messages[0]?.threadId, PUBLIC)
  assert.equal(result.page.firstMessages.messages[0]?.chronologicalStarterVerified, false)
  assert.equal(result.page.firstMessages.messages[0]?.message.content, STARTER)
  assert.doesNotMatch(JSON.stringify(result), new RegExp(`${PROFILE}|${REMAINDER}`))
  assert.equal(target.counters().queries, 1)
  for (const intent of ["disabled", "unknown"] as const) {
    await context.test(`refuse ${intent}`, async child => {
      const other = await fixture(child, { intent })
      await assertSafeDiscoveryFailure(other.service.searchThreads({ ...discoverySearchInput(), includeStarterMessages: true }))
      assert.equal(other.counters().queries, 0)
    })
  }
  await context.test("fresh intent lost after receipt", async child => {
    const other = await fixture(child, { intent: "enabled", afterQuery: "intent" })
    await assertSafeDiscoveryFailure(other.service.searchThreads({ ...discoverySearchInput(), includeStarterMessages: true }))
    assert.equal(other.counters().queries, 1)
  })
})

test("thread discovery separate disabled capabilities exact scopes and missing consent refuse before target queries", async context => {
  for (const options of [{ disabledList: true }, { disabledSearch: true }, { wrongScope: true }]) {
    await context.test(JSON.stringify(options), async child => {
      const target = await fixture(child, options)
      if (options.disabledList || options.wrongScope) await assertSafeDiscoveryFailure(target.service.listThreads({ guildId: GUILD, channelId: PARENT }))
      if (options.disabledSearch || options.wrongScope) await assertSafeDiscoveryFailure(target.service.searchThreads(discoverySearchInput()))
      assert.equal(target.counters().queries, 0)
    })
  }
  const target = await fixture(context)
  const input: Record<string, unknown> = { ...discoverySearchInput() }
  Reflect.deleteProperty(input, "acknowledgeIncidentalStarterContent")
  await assertSafeDiscoveryFailure(target.service.searchThreads(input as never))
  assert.equal(target.counters().queries, 0)
})

test("thread discovery returns real202 readiness without fabricated empty results or retry units", async context => {
  const target = await fixture(context, { search202: true })
  const result = await target.service.searchThreads(discoverySearchInput())
  assert.equal(result.status, "index-not-ready")
  assert.equal(result.page.kind, "index-not-ready")
  if (result.page.kind !== "index-not-ready") assert.fail("Expected readiness evidence")
  assert.deepEqual(result.page.retryAfter, { value: 7, unit: "unknown" })
  assert.equal(Object.hasOwn(result.page, "threads"), false)
  assert.equal(Object.hasOwn(result.page, "totalResults"), false)
  assert.doesNotMatch(JSON.stringify(result), new RegExp(PROFILE))
  assert.equal(target.counters().queries, 1)
  for (const options of [{ malformed200: true }, { search202: true, malformed202: true }]) {
    await context.test(JSON.stringify(options), async child => {
      const other = await fixture(child, options)
      await assertSafeDiscoveryFailure(other.service.searchThreads(discoverySearchInput()))
      assert.equal(other.counters().queries, 1)
    })
  }
})

test("thread discovery metadata families preserve cursor precision and continuation excludes active refresh", async context => {
  for (const visibility of ["public", "private", "joined-private"] as const) {
    await context.test(visibility, async child => {
      const target = await fixture(child, { hasMore: true })
      const result = await target.service.listThreads({ guildId: GUILD, channelId: PARENT, visibility, limit: 100 })
      assert.equal(result.page.page.hasMore.state, "reported")
      const continuation = result.page.page.nextContinuation
      assert.ok(continuation)
      assert.equal(continuation.kind, visibility === "joined-private" ? "thread-id" : "archive-time")
      const beforeActive = target.calls.filter(call => call.path.endsWith("/threads/active")).length
      await target.service.listThreads({ guildId: GUILD, channelId: PARENT, visibility, limit: 100, continuation })
      assert.equal(target.calls.filter(call => call.path.endsWith("/threads/active")).length, beforeActive)
      const archive = target.calls.at(-1)
      const requests = target.calls.filter(call => call.path.includes("/threads/archived/"))
      assert.ok(archive)
      assert.equal(new URL(`https://thread-discovery-integration.invalid${requests.at(-1)?.query}`).searchParams.get("before"), visibility === "joined-private" ? ARCHIVED : ARCHIVE_TIME)
    })
  }
  for (const parentType of [0, 5, 15, 16] as const) {
    await context.test(`public parent ${parentType}`, async child => {
      const target = await fixture(child, { parentType })
      const result = await target.service.listThreads({ guildId: GUILD, channelId: PARENT, visibility: "public" })
      assert.equal(result.channel.type, parentType)
    })
  }
})

test("thread discovery policy-filtered search continuation advances raw rows and rejects query-context substitution", async context => {
  const target = await fixture(context, { exactScope: true, scopePublicOnly: true, hasMore: true })
  const result = await target.service.searchThreads(discoverySearchInput())
  if (result.page.kind !== "search") assert.fail("Expected indexed page")
  assert.equal(result.page.threads.length, 1)
  assert.equal(result.authorization.scopeDiscarded, 1)
  assert.equal(result.page.page.rawReturned, 2)
  assert.equal(result.page.page.nextContinuation?.offset, 2)
  const continuation = result.page.page.nextContinuation
  assert.ok(continuation)
  const { offset: _offset, ...base } = discoverySearchInput()
  const queries = target.counters().queries
  await assertSafeDiscoveryFailure(target.service.searchThreads({ ...base, name: "changed", continuation }))
  assert.equal(target.counters().queries, queries)
  await target.service.searchThreads({ ...base, continuation })
  const search = target.calls.filter(call => call.path.endsWith("/threads/search")).at(-1)
  assert.equal(new URL(`https://thread-discovery-integration.invalid${search?.query}`).searchParams.get("offset"), "2")
  await context.test("offset bound", async child => {
    const other = await fixture(child, { hasMore: true })
    const value = await other.service.searchThreads({ ...discoverySearchInput(), offset: 9_975 })
    if (value.page.kind !== "search") assert.fail("Expected indexed page")
    assert.equal(value.page.page.nextContinuation, null)
    assert.equal(value.page.page.continuationStatus, "offset-bound")
  })
  await context.test("empty advancing claim", async child => {
    const other = await fixture(child, { empty: true, hasMore: true })
    const value = await other.service.searchThreads(discoverySearchInput())
    if (value.page.kind !== "search") assert.fail("Expected indexed page")
    assert.equal(value.page.page.nextContinuation, null)
    assert.equal(value.page.page.continuationStatus, "non-advancing")
  })
})

test("thread discovery validates foreign IDs before filtering and gives future enums no inherited authority", async context => {
  const foreign = await fixture(context, { foreign: true, exactScope: true, scopePublicOnly: true })
  await assertSafeDiscoveryFailure(foreign.service.searchThreads(discoverySearchInput()))
  await context.test("unknown cannot inherit", async child => {
    const target = await fixture(child, { unknownType: true })
    const result = await target.service.searchThreads(discoverySearchInput())
    if (result.page.kind !== "search") assert.fail("Expected indexed page")
    assert.equal(result.page.threads.some(row => row.id === FUTURE), false)
    assert.equal(result.authorization.scopeDiscarded, 1)
  })
  await context.test("exact unknown is partial metadata only", async child => {
    const target = await fixture(child, { unknownType: true, exactScope: true })
    const result = await target.service.searchThreads(discoverySearchInput())
    if (result.page.kind !== "search") assert.fail("Expected indexed page")
    assert.equal(result.page.threads.find(row => row.id === FUTURE)?.type, null)
    assert.equal(result.status, "partial")
    assert.doesNotMatch(JSON.stringify(result), /"type":999/u)
  })
})

test("thread discovery private visibility uses only exact self membership when effective MANAGE_THREADS is unavailable", async context => {
  for (const options of [{ manageThreads: false }, { activeTimeout: true }, { manageThreads: false, noMember: true }]) {
    await context.test(JSON.stringify(options), async child => {
      const target = await fixture(child, options)
      const result = await target.service.searchThreads(discoverySearchInput())
      if (result.page.kind !== "search") assert.fail("Expected indexed page")
      assert.equal(target.counters().memberships, 1)
      assert.equal(result.page.threads.some(row => row.id === PRIVATE), !options.noMember)
      if (options.noMember) assert.equal(result.authorization.privateMembershipUnverified, 1)
      assert.doesNotMatch(JSON.stringify(result), new RegExp(PROFILE))
    })
  }
})

test("thread discovery refreshes independent authority after response and never retries provider failures", async context => {
  for (const afterQuery of ["permission", "identity", "parent"] as const) {
    await context.test(afterQuery, async child => {
      const target = await fixture(child, { afterQuery })
      await assertSafeDiscoveryFailure(target.service.searchThreads(discoverySearchInput()))
      assert.equal(target.counters().queries, 1)
    })
  }
  for (const queryError of [403, 429, 503] as const) {
    await context.test(String(queryError), async child => {
      const target = await fixture(child, { queryError })
      await assertSafeDiscoveryFailure(target.service.searchThreads(discoverySearchInput()))
      assert.equal(target.counters().queries, 1)
    })
  }
})


test("thread discovery actual native cancellation and hostile caller graphs refuse without partial output or private reasons", async context => {
  await context.test("already aborted", async child => {
    const target = await fixture(child)
    const controller = new AbortController()
    controller.abort(new Error(REMAINDER))
    await assertSafeDiscoveryFailure(target.service.searchThreads(discoverySearchInput(), { signal: controller.signal }))
    assert.equal(target.calls.length, 0)
  })
  await context.test("abort after query", async child => {
    const controller = new AbortController()
    const target = await fixture(child, { onQuery: () => controller.abort(new Error(REMAINDER)) })
    await assertSafeDiscoveryFailure(target.service.searchThreads(discoverySearchInput(), { signal: controller.signal }))
    assert.equal(target.counters().queries, 1)
    assert.deepEqual(await readdir(target.root), [])
  })
  await context.test("request and option getters never execute", async child => {
    const target = await fixture(child)
    let callbacks = 0
    const request = discoverySearchInput()
    Object.defineProperty(request, "name", { enumerable: true, get() { callbacks++; return REMAINDER } })
    await assertSafeDiscoveryFailure(target.service.searchThreads(request))
    const options = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
    await assertSafeDiscoveryFailure(target.service.listThreads({ guildId: GUILD, channelId: PARENT }, options))
    assert.equal(callbacks, 0)
    assert.equal(target.calls.length, 0)
  })
})

test("thread discovery conditional timeout completeness and conflicting private observations never borrow sibling authorization", async context => {
  for (const timeoutEvidence of ["omitted", "malformed"] as const) {
    await context.test(timeoutEvidence, async child => {
      const target = await fixture(child, { timeoutEvidence, noMember: true })
      const result = await target.service.searchThreads(discoverySearchInput())
      if (result.page.kind !== "search") assert.fail("Expected indexed page")
      assert.equal(target.counters().memberships, 1)
      assert.equal(result.page.threads.some(row => row.id === PRIVATE), false)
      assert.equal(result.page.threads.some(row => row.id === PUBLIC), true)
      assert.equal(result.authorization.privateMembershipUnverified, 1)
    })
  }
  await context.test("all conflicting private observations withheld", async child => {
    const target = await fixture(child, { conflictingDuplicate: true, manageThreads: false, noMember: true })
    const result = await target.service.searchThreads(discoverySearchInput())
    if (result.page.kind !== "search") assert.fail("Expected indexed page")
    assert.equal(result.page.threads.some(row => row.id === PRIVATE), false)
    assert.equal(result.authorization.duplicateObservationCount, 1)
    assert.equal(result.authorization.conflictingObservationGroups, 1)
    assert.equal(result.authorization.withheldRawObservations, 2)
    assert.equal(result.authorization.privateMembershipUnverified, 1)
    assert.equal(target.counters().memberships, 1)
  })
  await context.test("fresh MANAGE_THREADS loss withholds unproved private rows", async child => {
    const target = await fixture(child, { afterQuery: "manageThreads" })
    const result = await target.service.searchThreads(discoverySearchInput())
    if (result.page.kind !== "search") assert.fail("Expected indexed page")
    assert.equal(result.page.threads.some(row => row.id === PRIVATE), false)
    assert.equal(result.authorization.privateMembershipUnverified, 1)
    assert.equal(target.counters().memberships, 0)
  })
})
