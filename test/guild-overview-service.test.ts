import assert from "node:assert/strict"
import test from "node:test"
import { DiscordApiError, PolicyError } from "../src/errors.js"
import { ChannelInventoryService } from "../src/channel-inventory-service.js"
import { GuildOverviewService, type GuildOverviewServiceOptions } from "../src/guild-overview-service.js"
import type { ActiveThreadMetadataObservation } from "../src/thread-discovery.js"
import { ScopePolicy } from "../src/policy.js"
import { loadFixtureConfig } from "./config-fixture.js"

const GUILD = "100000000000000001"
const APP = "900000000000000001"
const BOT = "900000000000000002"
const FIRST_CHANNEL = "200000000000000001"
const SECOND_CHANNEL = "200000000000000002"
const PRIVATE = "private-name-and-topic"
const capture = (code: number) => new DiscordApiError({ message: PRIVATE, route: "/private", method: "GET", status: code })

function fixture(overrides: Partial<GuildOverviewServiceOptions> = {}, channels = [
  { id: FIRST_CHANNEL, guild_id: GUILD, type: 99, name: PRIVATE },
  { id: SECOND_CHANNEL, guild_id: GUILD, type: 0, topic: PRIVATE },
]) {
  const config = loadFixtureConfig({
    token: "synthetic-overview-service-token",
    readScope: { guildIds: [GUILD], channelMode: "allowlist", channelIds: [FIRST_CHANNEL] },
  })
  const policy = new ScopePolicy(config)
  return new GuildOverviewService({
    policy: {
      assertGuildAllowed: guildId => policy.assertGuildAllowed(guildId),
      assertMemberDirectoryAllowed: () => {},
      channelIdReadable: id => policy.channelIdReadable(id),
    },
    getGuildOverviewMetrics: async () => ({
      guildId: GUILD, premiumTier: 1, premiumSubscriptionCount: 0, approximateMemberCount: 5, approximatePresenceCount: null,
    }),
    listGuildOverviewMembers: async () => { assert.fail("Unselected member read") },
    channels: new ChannelInventoryService({ policy, client: { getGuildChannels: async () => channels } }),
    getGuildRoles: async () => [
      { id: "300000000000000001", name: PRIVATE, permissions: "0", position: 1, managed: false, hoist: false, mentionable: false, flags: 0, color: 0 },
      { id: GUILD, name: "@everyone", permissions: "0", position: 0, managed: false, hoist: false, mentionable: false, flags: 0, color: 0 },
    ],
    now: () => new Date("2026-11-25T00:00:00.000Z"),
    ...overrides,
  })
}

const member = (index: number, bot: boolean | null = null) => ({ userId: String(500000000000000000n + BigInt(index)), bot })
const fullPage = () => Array.from({ length: 1000 }, (_, index) => member(index, index === 0 ? true : index === 1 ? false : null))
const selected = { guildId: GUILD, includeMemberTypes: true }

test("guild overview aggregates scope-filtered direct types and roles with no default member reads", async () => {
  let memberCalls = 0
  const result = await fixture({ listGuildOverviewMembers: async () => { memberCalls++; return [] } }).get(APP, BOT, { guildId: GUILD })
  assert.equal(memberCalls, 0)
  assert.deepEqual(result.channels, { status: "observed", total: 1, byType: [{ type: 99, count: 1 }], completeness: "visibility-bounded", scope: "configured-policy-and-discord-visibility", threadsIncluded: false })
  assert.deepEqual(result.roles, { status: "observed", inventoryCount: 2, excludingEveryone: 1 })
  assert.equal(result.metrics.status, "observed")
  if (result.metrics.status === "observed") {
    assert.equal(result.metrics.createdAt, new Date(Number((BigInt(GUILD) >> 22n) + 1_420_070_400_000n)).toISOString())
    assert.equal(result.metrics.approximatePresenceCount, null)
  }
  assert.equal(result.atomic, false)
  assert.deepEqual(result.memberTypes, { status: "not-requested" })
  assert.deepEqual(result.activeThreads, { status: "not-requested" })
  assert.doesNotMatch(JSON.stringify(result), /private-name-and-topic|200000000000000001|300000000000000001/u)
})

test("guild overview rejects unexpected direct threads and contradictory, missing or duplicate role anchors", async () => {
  const roles = [
    { id: GUILD, name: "@everyone", permissions: "0", position: 0, managed: false, hoist: false, mentionable: false, flags: 0, color: 0 },
    { id: "300000000000000001", name: PRIVATE, permissions: "0", position: 1, managed: false, hoist: false, mentionable: false, flags: 0, color: 0, guild_id: BOT },
  ]
  for (const inventory of [roles, roles.slice(1), [roles[0]!, roles[0]!]]) {
    const result = await fixture({ getGuildRoles: async () => inventory }, [{ id: FIRST_CHANNEL, guild_id: GUILD, type: 11, name: PRIVATE }]).get(APP, BOT, { guildId: GUILD })
    assert.deepEqual(result.roles, { status: "unavailable", failureCode: "invalid-evidence" })
    assert.deepEqual(result.channels, { status: "unavailable", failureCode: "invalid-evidence" })
    assert.equal(result.metrics.status, "observed")
  }
})

test("guild overview only counts fully validated pages and an exact full last page stays capped", async () => {
  const first = fullPage()
  let fetches = 0
  const overview = fixture({ listGuildOverviewMembers: async (_guildId, after) => {
    fetches++
    if (!after) return first
    assert.equal(after, first.at(-1)!.userId)
    return []
  } })
  const capped = await overview.get(APP, BOT, { ...selected, memberPageLimit: 1 })
  assert.deepEqual(capped.memberTypes, { status: "observed", completeness: "limit-reached", requestedPageLimit: 1, pagesRead: 1, observedMembers: 1000, bots: 1, nonBots: 1, unknownBotClassification: 998 })
  assert.equal(fetches, 1)
  const exhausted = await overview.get(APP, BOT, selected)
  assert.deepEqual(exhausted.memberTypes, { ...capped.memberTypes, completeness: "exhausted", requestedPageLimit: 10, pagesRead: 2 })
  const malformed = await fixture({ listGuildOverviewMembers: async (_guildId, after) => after ? [member(1000, true), first[0]!] : first }).get(APP, BOT, selected)
  assert.deepEqual(malformed.memberTypes, { ...capped.memberTypes, status: "unavailable", completeness: "unavailable", requestedPageLimit: 10, failureCode: "invalid-evidence" })
  assert.doesNotMatch(JSON.stringify(malformed), /500000000000000000/u)
})

test("guild overview reports an unavailable first page and a validated prefix distinctly", async () => {
  const first = fullPage()
  for (const withPrefix of [false, true]) {
    const overview = fixture({ listGuildOverviewMembers: async (_guildId, after) => {
      if (withPrefix && !after) return first
      throw capture(403)
    } })
    const result = await overview.get(APP, BOT, selected)
    assert.deepEqual(result.memberTypes, { status: "unavailable", completeness: "unavailable", failureCode: "provider-unavailable", requestedPageLimit: 10,
      pagesRead: withPrefix ? 1 : 0, observedMembers: withPrefix ? 1000 : null,
      bots: withPrefix ? 1 : null, nonBots: withPrefix ? 1 : null, unknownBotClassification: withPrefix ? 998 : null })
    assert.doesNotMatch(JSON.stringify(result), /private-name-and-topic|\/private/u)
  }
})

test("guild overview propagates 401 and cancellation without returning partial data", async () => {
  await assert.rejects(fixture({ getGuildOverviewMetrics: async () => { throw capture(401) } }).get(APP, BOT, { guildId: GUILD }),
    (error: DiscordApiError) => error.status === 401 && !String(error).includes(PRIVATE))
  const controller = new AbortController()
  const overview = fixture({ listGuildOverviewMembers: async () => {
    controller.abort(new Error(PRIVATE))
    throw capture(403)
  } })
  await assert.rejects(overview.get(APP, BOT, selected, { signal: controller.signal }),
    (error: Error) => error.name === "AbortError" && !String(error).includes(PRIVATE) && error.cause === undefined)
})

test("guild overview rechecks live scope after awaited evidence and prevents another page", async () => {
  let revoked = false, pages = 0
  const overview = fixture({
    policy: {
      assertGuildAllowed() {},
      assertMemberDirectoryAllowed() { if (revoked) throw new PolicyError("Member scope revoked") },
      channelIdReadable: () => true,
    },
    listGuildOverviewMembers: async () => {
      pages++
      revoked = true
      return fullPage()
    },
  })
  await assert.rejects(overview.get(APP, BOT, selected), /Discord guild overview read scope/u)
  assert.equal(pages, 1)
})

test("guild overview sanitizes read dependency policy errors", async () => {
  const supplied = new PolicyError(PRIVATE, { cause: new Error("private-policy-cause") })
  const overview = fixture({ getGuildOverviewMetrics: async () => { throw supplied } })
  await assert.rejects(overview.get(APP, BOT, { guildId: GUILD }), (error: unknown) => {
    assert.ok(error instanceof PolicyError)
    assert.notEqual(error, supplied)
    assert.match(String(error), /Discord guild overview read scope/u)
    assert.doesNotMatch(String(error), /private/u)
    assert.equal(error.cause, undefined)
    return true
  })
})

test("guild overview fails when admitted direct-channel authority is lost during a later read", async () => {
  let revoked = false
  const overview = fixture({
    policy: {
      assertGuildAllowed() {},
      assertMemberDirectoryAllowed() {},
      channelIdReadable: channelId => channelId === FIRST_CHANNEL && !revoked,
    },
    listGuildOverviewMembers: async () => {
      revoked = true
      return []
    },
  })
  await assert.rejects(overview.get(APP, BOT, selected), /Discord guild overview read scope/u)
})

test("guild overview rejects backward and invalid clocks and retains equal valid samples", async () => {
  const start = new Date("2026-11-25T12:00:30.000Z")
  const end = new Date("2026-11-25T12:00:00.000Z")
  let samples = 0
  await assert.rejects(fixture({ now: () => samples++ === 0 ? start : end }).get(APP, BOT, { guildId: GUILD }),
    /^Error: Discord guild overview observation window is invalid$/u)
  for (const now of [
    () => new Date("invalid"),
    () => new Date("+010000-01-01"),
    () => { throw new Error(PRIVATE, { cause: new Error("private-clock-cause") }) },
  ]) {
    await assert.rejects(fixture({ now }).get(APP, BOT, { guildId: GUILD }), (error: Error) => {
      assert.equal(error.message, "Discord guild overview observation window is invalid")
      assert.equal(error.cause, undefined)
      return true
    })
  }
  const valid = await fixture({ now: () => start }).get(APP, BOT, { guildId: GUILD })
  assert.equal(valid.startedAt, start.toISOString())
  assert.equal(valid.finishedAt, start.toISOString())
})

const THREAD = "400000000000000001"
const selectedThreads = { guildId: GUILD, includeActiveThreads: true, threadParentChannelIds: [FIRST_CHANNEL] }

function activeObservation(assertCurrent = () => {}): ActiveThreadMetadataObservation {
  return {
    applicationId: APP,
    botUserId: BOT,
    guildId: GUILD,
    assertCurrent,
    parents: [{
      parentChannelId: FIRST_CHANNEL, status: "observed",
      rows: [{ id: THREAD, parentChannelId: FIRST_CHANNEL, name: PRIVATE, type: 11 }],
      observedCount: 1, withheldCount: 0, membershipProofReads: 0, reasons: [],
    }],
  }
}

test("overview consumer enforces exact row scope independently of a valid broader observer", async () => {
  for (const revoke of ["initial", "member", "clock"] as const) {
    let allowed = revoke !== "initial", clockReads = 0, memberReads = 0, observerReads = 0
    const result = fixture({
      policy: {
        assertGuildAllowed() {},
        assertMemberDirectoryAllowed() {},
        assertThreadDiscoveryAllowed: () => GUILD,
        channelIdReadable: (id, parent) => id === FIRST_CHANNEL || id === THREAD && parent === FIRST_CHANNEL && allowed,
      },
      activeThreads: { async observeActiveMetadata() {
        observerReads++
        return activeObservation(() => { if (revoke === "clock" && clockReads === 2) allowed = false })
      } },
      listGuildOverviewMembers: async () => {
        memberReads++
        if (revoke === "member") allowed = false
        return []
      },
      now: () => {
        clockReads++
        return new Date("2026-11-25T00:00:00Z")
      },
    })
    await assert.rejects(result.get(APP, BOT, { ...selectedThreads, includeMemberTypes: true }), (error: Error) =>
      /overview read scope/iu.test(error.message) && !String(error).includes(THREAD) && !String(error).includes(PRIVATE))
    assert.equal(observerReads, 1)
    assert.equal(memberReads, revoke === "initial" ? 0 : 1)
  }
})

test("overview validates a selected observation before counting and retains its witness through the final clock", async () => {
  let clockReads = 0
  const policy = {
    assertGuildAllowed() {},
    assertMemberDirectoryAllowed() {},
    assertThreadDiscoveryAllowed: () => GUILD,
    channelIdReadable: () => true,
  }
  const malformed = activeObservation()
  malformed.parents[0]!.rows[0]!.parentChannelId = SECOND_CHANNEL
  const partial = await fixture({ policy, activeThreads: { async observeActiveMetadata() { return malformed } } }).get(APP, BOT, selectedThreads)
  assert.deepEqual(partial.activeThreads, {
    status: "unavailable", scope: "selected-parents-and-discord-visibility", archivedThreadsIncluded: false,
    parents: [{ parentChannelId: FIRST_CHANNEL, status: "unavailable", observedCount: null, byType: [], reasons: ["invalid-evidence"] }],
    totalObserved: null, byType: [], reasons: ["invalid-evidence"],
  })
  let witnesses = 0
  const sample = activeObservation(function (this: ActiveThreadMetadataObservation) {
    assert.equal(this, sample)
    witnesses++
    if (clockReads === 2) throw new Error(PRIVATE)
  })
  const revoked = fixture({
    policy, activeThreads: { async observeActiveMetadata() { return sample } },
    now: () => { clockReads++; return new Date("2026-11-25T00:00:00Z") },
  })
  await assert.rejects(revoked.get(APP, BOT, selectedThreads), (error: Error) =>
    /read scope/iu.test(error.message) && !String(error).includes(PRIVATE))
  assert.ok(witnesses > 1)
})

test("overview captures the selected observer without invoking accessors or inspecting opaque provider failures", async () => {
  const policy = {
    assertGuildAllowed() {},
    assertMemberDirectoryAllowed() {},
    assertThreadDiscoveryAllowed: () => GUILD,
    channelIdReadable: () => true,
  }
  let interactions = 0
  const activeThreads = {
    get observeActiveMetadata(): never {
      interactions++
      throw new Error(PRIVATE)
    },
  }
  const service = fixture({ policy, activeThreads })
  await assert.rejects(service.get(APP, BOT, selectedThreads), (error: Error) =>
    /complete selected client support/iu.test(error.message) && !String(error).includes(PRIVATE))
  const failure = new Proxy(new Error(PRIVATE), {
    getPrototypeOf() { interactions++; throw new Error(PRIVATE) },
    get() { interactions++; throw new Error(PRIVATE) },
  })
  const result = await fixture({
    policy, activeThreads: { async observeActiveMetadata() { throw failure } },
  }).get(APP, BOT, selectedThreads)
  assert.equal(result.activeThreads.status, "unavailable")
  assert.equal(interactions, 0)
  assert.doesNotMatch(JSON.stringify(result), new RegExp(PRIVATE, "u"))
})

test("overview refuses delivery when its final exact thread lookup aborts", async () => {
  const controller = new AbortController()
  const reason = new Error(PRIVATE)
  let clockReads = 0, finalLookups = 0
  const service = fixture({
    policy: {
      assertGuildAllowed() {},
      assertMemberDirectoryAllowed() {},
      assertThreadDiscoveryAllowed: () => GUILD,
      channelIdReadable(id, parentId) {
        if (id === FIRST_CHANNEL && parentId === undefined) return true
        if (id !== THREAD || parentId !== FIRST_CHANNEL) return false
        if (clockReads === 2) {
          finalLookups++
          controller.abort(reason)
        }
        return true
      },
    },
    activeThreads: { async observeActiveMetadata() { return activeObservation() } },
    now: () => {
      clockReads++
      return new Date("2026-11-25T00:00:00Z")
    },
  })
  await assert.rejects(service.get(APP, BOT, selectedThreads, { signal: controller.signal }), (error: Error) =>
    error.name === "AbortError" && error !== reason && error.cause === undefined && !String(error).includes(PRIVATE))
  assert.equal(finalLookups, 1)
  assert.equal(controller.signal.aborted, true)
})
