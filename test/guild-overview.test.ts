import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient } from "../src/discord-client.js"
import { normalizeGuildOverviewRequest, projectGuildOverviewMetrics, projectGuildOverviewMemberPage } from "../src/guild-overview.js"

const GUILD = "100000000000000001"
const USER = "100000000000000002"

test("guild overview accepts only owned exact request fields and opt-in page limits", () => {
  assert.deepEqual(normalizeGuildOverviewRequest({ guildId: GUILD }), { guildId: GUILD, includeMemberTypes: false, includeActiveThreads: false })
  assert.deepEqual(normalizeGuildOverviewRequest({ guildId: GUILD, includeMemberTypes: true }), { guildId: GUILD, includeMemberTypes: true, memberPageLimit: 10, includeActiveThreads: false })
  for (const invalid of [
    { guildId: "01" }, { guildId: "0" }, { guildId: "18446744073709551616" },
    { guildId: GUILD, memberPageLimit: 1 }, { guildId: GUILD, includeMemberTypes: false, memberPageLimit: 1 },
    { guildId: GUILD, includeMemberTypes: true, memberPageLimit: 101 }, { guildId: GUILD, raw: true },
  ]) assert.throws(() => normalizeGuildOverviewRequest(invalid), /guild overview request/iu)
  const getter = Object.defineProperty({}, "guildId", { enumerable: true, get() { assert.fail("Invoked request getter") } })
  assert.throws(() => normalizeGuildOverviewRequest(getter), /guild overview request/iu)
  const proxy = new Proxy({}, { getPrototypeOf() { assert.fail("Invoked request proxy") } })
  assert.throws(() => normalizeGuildOverviewRequest(proxy), /guild overview request/iu)
})

test("guild overview owns unique selected parent IDs in authored order", () => {
  const selected = [USER, GUILD]
  const request = normalizeGuildOverviewRequest({ guildId: GUILD, includeActiveThreads: true, threadParentChannelIds: selected })
  selected.reverse()
  assert.deepEqual(request, { guildId: GUILD, includeMemberTypes: false, includeActiveThreads: true, threadParentChannelIds: [USER, GUILD] })
  const base = { guildId: GUILD, includeActiveThreads: true }
  const parentAccessor = Object.defineProperty([USER], "0", { enumerable: true, get() { assert.fail("Read parent accessor") } })
  for (const bad of [
    { ...base }, { ...base, threadParentChannelIds: [] }, { ...base, threadParentChannelIds: [USER, USER] },
    { ...base, threadParentChannelIds: Array.from({ length: 11 }, (_, i) => String(i + 1)) },
    { ...base, threadParentChannelIds: ["01"] }, { ...base, threadParentChannelIds: new Array(1) },
    { ...base, threadParentChannelIds: parentAccessor }, { ...base, threadParentChannelIds: new Proxy([USER], {}) },
    { guildId: GUILD, threadParentChannelIds: [USER] },
    { ...base, includeActiveThreads: false, threadParentChannelIds: [USER] },
  ]) assert.throws(() => normalizeGuildOverviewRequest(bad), /guild overview request/iu)
})

test("guild overview projects missing metrics as null and preserves observed zero", () => {
  const raw = { id: GUILD, premium_tier: 0, approximate_member_count: 0,
    get name() { return assert.fail("Read an unselected property") } }
  assert.deepEqual(projectGuildOverviewMetrics(raw, GUILD), {
    guildId: GUILD, premiumTier: 0, premiumSubscriptionCount: null, approximateMemberCount: 0, approximatePresenceCount: null,
  })
  for (const malformed of [
    { ...rawWithoutName(), id: USER }, { ...rawWithoutName(), premium_tier: 4 },
    { ...rawWithoutName(), premium_subscription_count: null }, { ...rawWithoutName(), approximate_presence_count: -0 },
    { ...rawWithoutName(), get premium_tier() { return assert.fail("Invoked selected getter") } },
  ]) assert.throws(() => projectGuildOverviewMetrics(malformed, GUILD), /overview evidence/iu)
})

function rawWithoutName() {
  return { id: GUILD, premium_tier: 0 }
}

test("guild overview projects only member IDs and explicit nullable bot classification", () => {
  const rows = [
    { user: { id: USER, bot: true, get username() { return assert.fail("Read username") } } },
    { user: { id: "100000000000000003", bot: false } },
    { user: { id: "100000000000000004" } },
  ]
  assert.deepEqual(projectGuildOverviewMemberPage(rows, undefined), [
    { userId: USER, bot: true }, { userId: "100000000000000003", bot: false }, { userId: "100000000000000004", bot: null },
  ])
  for (const invalid of [
    [rows[0], rows[0]], [rows[1], rows[0]], [{ user: { id: USER, bot: null } }], [{ user: { id: "01" } }],
    new Array(1), Array.from({ length: 1_001 }, () => rows[0]),
    [{ get user() { return assert.fail("Invoked selected getter") } }],
  ]) assert.throws(() => projectGuildOverviewMemberPage(invalid, undefined), /overview evidence/iu)
  assert.throws(() => projectGuildOverviewMemberPage([rows[0]], USER), /overview evidence/iu)
})

test("native guild overview routes require 200, bounded strict JSON and safe diagnostics", async () => {
  const secret = "synthetic-native-overview-secret"
  const privateError = "private-provider-error"
  const requests: string[] = []
  let response = () => Response.json({ id: GUILD, premium_tier: 2, name: privateError })
  const client = new DiscordClient({ token: secret, maxRetries: 0, fetchImplementation: async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, "https://discord.com")
    assert.equal(init?.method, "GET")
    assert.equal(init?.redirect, "error")
    assert.equal(init?.body, undefined)
    requests.push(url.pathname + url.search)
    return response()
  } })
  assert.equal((await client.getGuildOverviewMetrics(GUILD)).premiumTier, 2)
  response = () => Response.json([{ user: { id: "100000000000000003" } }])
  assert.deepEqual(await client.listGuildOverviewMembers(GUILD, USER), [{ userId: "100000000000000003", bot: null }])
  assert.deepEqual(requests, [
    `/api/v10/guilds/${GUILD}?with_counts=true`,
    `/api/v10/guilds/${GUILD}/members?after=${USER}&limit=1000`,
  ])
  for (const make of [
    () => Response.json({ id: GUILD, premium_tier: 0 }, { status: 201 }),
    () => new Response(`{"id":"${GUILD}","premium_tier":0,"premium_tier":1,"name":"${privateError}"}`),
    () => new Response("x".repeat(1_000_000)),
    () => Response.json({ message: privateError, code: secret }, { status: 403 }),
    () => { throw new Error(privateError + secret) },
  ]) {
    response = make
    await assert.rejects(client.getGuildOverviewMetrics(GUILD), (error: Error) => {
      assert.doesNotMatch(String(error), /private-provider-error|synthetic-native-overview-secret/u)
      assert.equal(error.cause, undefined)
      return true
    })
  }
})

test("native guild overview retries transient GET failures with existing read policy", async () => {
  const sleeps: number[] = []
  let requests = 0
  const client = new DiscordClient({
    token: "synthetic-overview-retry-token",
    maxRetries: 1,
    sleep: async milliseconds => { sleeps.push(milliseconds) },
    fetchImplementation: async () => {
      requests++
      if (requests === 1) return Response.json({ message: "private-transient-response" }, { status: 502 })
      return Response.json({ id: GUILD, premium_tier: 1 })
    },
  })
  assert.equal((await client.getGuildOverviewMetrics(GUILD)).premiumTier, 1)
  assert.equal(requests, 2)
  assert.equal(sleeps.length, 1)
})

test("native overview channel and role inventories require exact successful response status", async () => {
  const client = new DiscordClient({
    token: "synthetic-overview-inventory-token",
    maxRetries: 0,
    fetchImplementation: async () => Response.json([], { status: 206 }),
  })
  await assert.rejects(async () => client.listGuildOverviewChannels(GUILD), /Discord guild overview evidence is invalid/u)
  await assert.rejects(async () => client.listGuildOverviewRoles(GUILD), /Discord guild overview evidence is invalid/u)
})
