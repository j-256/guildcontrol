import assert from "node:assert/strict"
import { PassThrough } from "node:stream"
import test from "node:test"
import { Client, ReadBuffer, serializeMessage, type Transport } from "@modelcontextprotocol/client"
import type { AnySchema } from "ajv"
import { Ajv2020 } from "ajv/dist/2020.js"
import { DiscordClient } from "../src/discord-client.js"
import { PolicyError } from "../src/errors.js"
import { validateGuildOverviewMcpResult } from "../src/guild-overview-mcp-contract.js"
import { normalizeGuildOverviewRequest, type GuildOverviewResult } from "../src/guild-overview.js"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"
import { mcpToolAccessEntry } from "../src/mcp-tool-catalog.js"
import { runGuildControlServer } from "../src/mcp.js"
import { ConnectorService } from "../src/service.js"
import { loadFixtureConfig } from "./config-fixture.js"

const GUILD = "100000000000000001"
const APP = "900000000000000001"
const BOT = "900000000000000002"
const MEMBER = "900000000000000003"
const CHANNEL = "200000000000000001"
const ANNOUNCEMENT = "200000000000000003"
const THREAD = "300000000000000001"
const SECOND_THREAD = "300000000000000002"
const THIRD_THREAD = "300000000000000003"
const snapshotRoute = `/guilds/${GUILD}/threads/active`
const selectedThreads = { guildId: GUILD, includeActiveThreads: true, threadParentChannelIds: [ANNOUNCEMENT, CHANNEL] }
function activeThread(id: string, parent: string, type: number, archived = false) {
  return { id, guild_id: GUILD, parent_id: parent, type, flags: 0, name: PRIVATE, thread_metadata: { archived } }
}
const PRIVATE = "private-overview-value"
const TOKEN = "synthetic-native-discord-token"
const TOOL = "get_server_overview"

function fixture(
  context: test.TestContext,
  memberDirectory = false,
  responseOverride?: (route: string) => Response | undefined,
  threads = false,
) {
  const config = loadFixtureConfig({
    token: TOKEN, capabilities: { memberDirectory, threadDiscovery: threads },
    scopes: {
      memberDirectoryGuildIds: memberDirectory ? [GUILD] : [],
      threadDiscoveryGuildIds: threads ? [GUILD] : [],
      threadDiscoveryChannelIds: threads ? [CHANNEL, ANNOUNCEMENT] : [],
    },
    readScope: { guildIds: [GUILD], channelMode: "allowlist", channelIds: threads ? [CHANNEL, ANNOUNCEMENT] : [CHANNEL] },
    threads: { reads: "inherit" },
    tools: { surface: "full", toolsets: ["connector", "guilds"] },
  })
  context.mock.method(globalThis, "fetch", async () => assert.fail("Global fetch forbidden"))
  context.mock.method(globalThis, "WebSocket", () => assert.fail("Gateway forbidden"))
  const calls: string[] = []
  const telemetry: unknown[] = []
  const discord = new DiscordClient({
    token: TOKEN,
    maxRetries: 0,
    observer: { startDiscordRequest(operation) {
      telemetry.push(operation)
      return {
        end(completion) { telemetry.push(completion) },
        response(response) { telemetry.push(response) },
        retry() { assert.fail("Unexpected retry") },
        run(callback) { return callback() },
      }
    } },
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.origin, "https://discord.com")
      assert.equal(init?.method, "GET")
      assert.equal(new Headers(init?.headers).get("authorization"), `Bot ${TOKEN}`)
      const route = url.pathname.slice("/api/v10".length) + url.search
      calls.push(route)
      const override = responseOverride?.(route)
      if (override) return override
      if (route === "/applications/@me") return Response.json({ id: APP, bot: { id: BOT, bot: true, username: PRIVATE }, name: PRIVATE, flags: 0 })
      if (route === "/users/@me") return Response.json({ id: BOT, bot: true, username: PRIVATE })
      if (route === `/guilds/${GUILD}?with_counts=true`) return Response.json({ id: GUILD, premium_tier: 0, premium_subscription_count: 0, name: PRIVATE })
      if (route === `/guilds/${GUILD}/channels`) return Response.json([{ id: CHANNEL, type: 0, name: PRIVATE, topic: PRIVATE }, { id: "200000000000000002", type: 2, name: PRIVATE }])
      if (route === `/guilds/${GUILD}/roles`) return Response.json([{
        id: GUILD, position: 0, permissions: threads ? "66560" : "0", managed: false, hoist: false, mentionable: false, flags: 0, color: 0, name: "@everyone",
      }])
      if (route === `/guilds/${GUILD}/members?limit=1000`) return Response.json([{ user: { id: MEMBER, username: PRIVATE, avatar: PRIVATE }, nick: PRIVATE }])
      if (threads) {
        if (route === `/guilds/${GUILD}`) return Response.json({ id: GUILD, owner_id: MEMBER })
        if (route === `/guilds/${GUILD}/members/${BOT}`) return Response.json({ user: { id: BOT, bot: true }, roles: [], communication_disabled_until: null })
        for (const [id, type] of [[CHANNEL, 0], [ANNOUNCEMENT, 5]] as const) {
          if (route === `/channels/${id}`) return Response.json({ id, guild_id: GUILD, name: PRIVATE, type, flags: 0, permission_overwrites: [] })
        }
        if (route === snapshotRoute) return Response.json({
          threads: [activeThread(THREAD, CHANNEL, 12), activeThread(SECOND_THREAD, CHANNEL, 11), activeThread(THIRD_THREAD, ANNOUNCEMENT, 10)],
        })
        const proof = /^\/channels\/([0-9]+)\/thread-members\/([0-9]+)\?with_member=false$/u.exec(route)
        if (proof) {
          assert.equal(proof[2], BOT)
          return Response.json({ id: proof[1], user_id: BOT, flags: 0, join_timestamp: "2026-11-25T00:00:00Z", member: { nick: PRIVATE } })
        }
      }
      return assert.fail("Unexpected REST request")
    },
  })
  const service = new ConnectorService({
    config, client: discord,
    activityStore: { async append() { assert.fail("Unexpected activity write") }, async list() { assert.fail("Unexpected activity read") } },
  })
  return { calls, config, discord, service, telemetry }
}

function transport(input: PassThrough, output: PassThrough): Transport {
  const reader = new ReadBuffer()
  const value: Transport = {
    async start() {
      output.on("data", chunk => {
        reader.append(chunk)
        for (;;) {
          const message = reader.readMessage()
          if (message === null) break
          value.onmessage?.(message)
        }
      })
    },
    async send(message) { input.write(serializeMessage(message)) },
    async close() { input.end(); reader.clear(); value.onclose?.() },
  }
  return value
}

test("server overview denies unauthorized explicit member reads and invalid input before identity", async context => {
  const { calls, service } = fixture(context)
  await assert.rejects(async () => service.getServerOverview({ guildId: GUILD, includeMemberTypes: true }), /member directory is disabled/u)
  await assert.rejects(async () => service.getServerOverview({ guildId: GUILD, memberPageLimit: 1 }), /guild overview request/iu)
  await assert.rejects(async () => service.getServerOverview({ guildId: MEMBER }), /read scope/u)
  assert.deepEqual(calls, [])
})

test("server overview denies explicit active-thread grants before identity", async context => {
  const disabled = fixture(context)
  await assert.rejects(disabled.service.getServerOverview({ ...selectedThreads, threadParentChannelIds: [CHANNEL] }), /thread discovery.*disabled/iu)
  const enabled = fixture(context, false, undefined, true)
  const limited = new ConnectorService({
    config: { ...enabled.config, threadDiscoveryChannelIds: new Set([CHANNEL]) },
    client: enabled.discord,
  })
  await assert.rejects(limited.getServerOverview(selectedThreads), /exact thread discovery guild\/channel scope/iu)
  assert.deepEqual(disabled.calls, [])
  assert.deepEqual(enabled.calls, [])
})

test("server overview counts a single active snapshot by authored parent and type without member-directory access", async context => {
  const { service, calls, discord, telemetry } = fixture(context, false, route => {
    if (route === "/applications/@me") {
      Object.defineProperty(discord, "prepareActiveMetadataClient", {
        configurable: true,
        get() { assert.fail("Read active client port after identity started") },
      })
    }
    return undefined
  }, true)
  const result = await service.getServerOverview(selectedThreads)
  assert.deepEqual(result.memberTypes, { status: "not-requested" })
  assert.deepEqual(result.activeThreads, {
    status: "observed", scope: "selected-parents-and-discord-visibility", archivedThreadsIncluded: false,
    parents: [
      { parentChannelId: ANNOUNCEMENT, status: "observed", observedCount: 1, byType: [{ type: 10, count: 1 }], reasons: [] },
      { parentChannelId: CHANNEL, status: "observed", observedCount: 2, byType: [{ type: 11, count: 1 }, { type: 12, count: 1 }], reasons: [] },
    ],
    totalObserved: 3, byType: [{ type: 10, count: 1 }, { type: 11, count: 1 }, { type: 12, count: 1 }], reasons: [],
  })
  assert.deepEqual(result.channels.status === "observed" && result.channels.byType, [{ type: 0, count: 1 }])
  assert.equal(calls.filter(route => route === snapshotRoute).length, 1)
  assert.deepEqual(calls.filter(route => route.includes("thread-members")), [`/channels/${THREAD}/thread-members/${BOT}?with_member=false`])
  assert.equal(calls.some(route => /archived|search|messages|members\?/u.test(route)), false)
  assert.doesNotMatch(JSON.stringify({ result, telemetry }), new RegExp([THREAD, SECOND_THREAD, THIRD_THREAD, PRIVATE, TOKEN].join("|"), "u"))
})

test("server overview reports unavailable selected parents as null with observed-only subtotals", async context => {
  let allUnavailable = false
  const { service, calls } = fixture(context, false, route => {
    if (route !== snapshotRoute) return undefined
    return allUnavailable ? new Response(PRIVATE, { status: 503 }) : Response.json({
      threads: [activeThread(THREAD, CHANNEL, 11), activeThread(THIRD_THREAD, ANNOUNCEMENT, 10, true)],
    })
  }, true)
  const mixed = await service.getServerOverview(selectedThreads)
  assert.deepEqual(mixed.activeThreads, {
    status: "partial", scope: "selected-parents-and-discord-visibility", archivedThreadsIncluded: false,
    parents: [
      { parentChannelId: ANNOUNCEMENT, status: "unavailable", observedCount: null, byType: [], reasons: ["invalid-evidence"] },
      { parentChannelId: CHANNEL, status: "observed", observedCount: 1, byType: [{ type: 11, count: 1 }], reasons: [] },
    ],
    totalObserved: 1, byType: [{ type: 11, count: 1 }], reasons: ["invalid-evidence"],
  })
  allUnavailable = true
  const failed = await service.getServerOverview(selectedThreads)
  assert.deepEqual(failed.activeThreads, {
    status: "unavailable", scope: "selected-parents-and-discord-visibility", archivedThreadsIncluded: false,
    parents: selectedThreads.threadParentChannelIds.map(parentChannelId =>
      ({ parentChannelId, status: "unavailable", observedCount: null, byType: [], reasons: ["provider-unavailable"] })),
    totalObserved: null, byType: [], reasons: ["provider-unavailable"],
  })
  assert.equal(failed.channels.status, "observed")
  assert.equal(calls.filter(route => route === snapshotRoute).length, 2)
  assert.doesNotMatch(JSON.stringify(failed), new RegExp(PRIVATE, "u"))
})

test("server overview uses a single proof budget across selected parents", async context => {
  const OTHER_TEXT = "200000000000000004"
  const firstRows = Array.from({ length: 99 }, (_, i) => activeThread(String(BigInt(THREAD) + BigInt(i)), CHANNEL, 12))
  const secondRows = [activeThread("400000000000000001", OTHER_TEXT, 12), activeThread("400000000000000002", OTHER_TEXT, 12)]
  const { config, discord, calls } = fixture(context, false, route => {
    if (route === snapshotRoute) return Response.json({ threads: [...secondRows, ...firstRows] })
    if (route === `/channels/${OTHER_TEXT}`) return Response.json({
      id: OTHER_TEXT, guild_id: GUILD, name: PRIVATE, type: 0, flags: 0, permission_overwrites: [],
    })
    return undefined
  }, true)
  const service = new ConnectorService({
    config: { ...config, threadDiscoveryChannelIds: new Set([CHANNEL, OTHER_TEXT]), allowedChannelIds: new Set([CHANNEL, OTHER_TEXT]) },
    client: discord,
  })
  const result = await service.getServerOverview({ ...selectedThreads, threadParentChannelIds: [OTHER_TEXT, CHANNEL] })
  assert.deepEqual(result.activeThreads, {
    status: "partial", scope: "selected-parents-and-discord-visibility", archivedThreadsIncluded: false,
    parents: [
      { parentChannelId: OTHER_TEXT, status: "partial", observedCount: 1, byType: [{ type: 12, count: 1 }], reasons: ["membership-proof-bound"] },
      { parentChannelId: CHANNEL, status: "observed", observedCount: 99, byType: [{ type: 12, count: 99 }], reasons: [] },
    ],
    totalObserved: 100, byType: [{ type: 12, count: 100 }], reasons: ["membership-proof-bound"],
  })
  assert.equal(calls.filter(route => route.includes("thread-members")).length, 100)
  assert.equal(calls.filter(route => route === snapshotRoute).length, 1)
})

test("server overview active reads propagate strict identity and private-proof 401 with safe errors", async context => {
  let status = 206, failIdentity = true
  const { service, calls } = fixture(context, false, route => {
    if (route === "/users/@me" && failIdentity) return Response.json({ id: BOT, bot: true }, { status })
    if (route.includes("thread-members")) return new Response(new ReadableStream({ pull() { throw new Error(PRIVATE) } }), { status: 401 })
    return undefined
  }, true)
  await assert.rejects(service.getServerOverview(selectedThreads), /pinned identity/iu)
  assert.deepEqual(calls, ["/applications/@me", "/users/@me"])
  status = 401
  for (const identity of [true, false]) {
    failIdentity = identity
    await assert.rejects(service.getServerOverview(selectedThreads), (error: Error & { status?: number }) =>
      error.status === 401 && /authentication/iu.test(error.message) && !String(error).includes(PRIVATE))
  }
  assert.equal(calls.filter(route => route === snapshotRoute).length, 1)
})

test("server overview active reads fail on cancellation or late native parent scope revocation", async context => {
  const controller = new AbortController()
  let revoke = false
  const parentScope = new Set([CHANNEL, ANNOUNCEMENT])
  const { config, discord, calls } = fixture(context, true, route => {
    if (route === snapshotRoute && !revoke) controller.abort(new Error(PRIVATE))
    if (route.includes("/members?") && revoke) parentScope.delete(ANNOUNCEMENT)
    return undefined
  }, true)
  const service = new ConnectorService({ config: { ...config, threadDiscoveryChannelIds: parentScope }, client: discord })
  await assert.rejects(service.getServerOverview(selectedThreads, { signal: controller.signal }),
    (error: Error) => error.name === "AbortError" && !String(error).includes(PRIVATE))
  revoke = true
  await assert.rejects(service.getServerOverview({ ...selectedThreads, includeMemberTypes: true }), /overview read scope/iu)
  assert.equal(calls.filter(route => route === snapshotRoute).length, 2)
  assert.equal(calls.filter(route => route.includes("/members?")).length, 1)
})

test("server overview captures selected client ports before identity and ignores unselected ports", async context => {
  let fixtureClient: DiscordClient
  const { calls, discord, service } = fixture(context, true, route => {
    if (route === "/applications/@me") for (const port of ["getGuildOverviewMetrics", "listGuildOverviewChannels", "listGuildOverviewRoles"]) {
      Object.defineProperty(fixtureClient, port, { value: () => assert.fail("Re-read an already captured overview port") })
    }
    return undefined
  })
  fixtureClient = discord
  let accessorCalls = 0
  for (const port of ["listGuildOverviewMembers", "getGuildChannels", "getGuildRoles", "prepareActiveMetadataClient", "prepareResourceIdentityClient"]) {
    Object.defineProperty(discord, port, { get() { accessorCalls++; return undefined } })
  }
  await assert.rejects(service.getServerOverview({ guildId: GUILD, includeMemberTypes: true }), /complete selected client support/u)
  assert.deepEqual(calls, [])
  const overview = await service.getServerOverview({ guildId: GUILD })
  assert.equal(overview.metrics.status, "observed")
  assert.equal(overview.channels.status, "observed")
  assert.equal(overview.roles.status, "observed")
  assert.equal(accessorCalls, 0)
})

test("server overview requires both dedicated inventory ports before identity I/O", async context => {
  const { calls, discord, service } = fixture(context)
  for (const method of ["listGuildOverviewChannels", "listGuildOverviewRoles"]) {
    Object.defineProperty(discord, method, {
      configurable: true,
      get() { assert.fail("Invoked a selected inventory port accessor") },
    })
    await assert.rejects(service.getServerOverview({ guildId: GUILD }), /complete selected client support/u)
    Reflect.deleteProperty(discord, method)
  }
  assert.deepEqual(calls, [])
})

test("server overview refuses a foreign identity without reading aggregate routes", async context => {
  const { calls, service } = fixture(context, false, route => route === "/users/@me"
    ? Response.json({ id: MEMBER, bot: true, username: PRIVATE }) : undefined)
  await assert.rejects(service.getServerOverview({ guildId: GUILD }), (error: Error) => {
    assert.match(String(error), /pinned identity could not be verified/u)
    assert.doesNotMatch(String(error), new RegExp(`${PRIVATE}|${MEMBER}`, "u"))
    assert.equal(error.cause, undefined)
    return true
  })
  assert.deepEqual(calls, ["/applications/@me", "/users/@me"])
})

test("server overview 401 after valid direct observations fails whole without reading private response", async context => {
  const { calls, service, telemetry } = fixture(context, true, route => route.includes("/members?")
    ? new Response(new ReadableStream({ pull() { throw new Error(PRIVATE) } }), { status: 401 })
    : undefined)
  await assert.rejects(service.getServerOverview({ guildId: GUILD, includeMemberTypes: true }), (error: Error) => {
    assert.match(String(error), /authentication failed/u)
    assert.doesNotMatch(String(error), new RegExp(PRIVATE, "u"))
    assert.equal(error.cause, undefined)
    return true
  })
  assert.equal(calls.at(-1), `/guilds/${GUILD}/members?limit=1000`)
  assert.ok(telemetry.includes("list_guild_overview_members"))
  assert.doesNotMatch(JSON.stringify(telemetry), new RegExp(`${PRIVATE}|${TOKEN}|${MEMBER}|${CHANNEL}`, "u"))
})

test("server overview propagates authentication status when a direct inventory body cannot be read", async context => {
  const { calls, service } = fixture(context, false, route => route.endsWith("/roles")
    ? new Response(new ReadableStream({ pull() { throw new Error(PRIVATE) } }), { status: 401 })
    : undefined)
  await assert.rejects(service.getServerOverview({ guildId: GUILD }), /^DiscordApiError: Discord guild overview authentication failed/u)
  assert.equal(calls.at(-1), `/guilds/${GUILD}/roles`)
})

test("server overview rechecks member grants while a native page is pending", async context => {
  const memberScope = new Set([GUILD])
  const { calls, config, discord } = fixture(context, true, route => {
    if (!route.includes("/members?")) return undefined
    memberScope.clear()
    return Response.json([{ user: { id: MEMBER } }])
  })
  const service = new ConnectorService({ config: { ...config, memberDirectoryGuildIds: memberScope }, client: discord })
  await assert.rejects(service.getServerOverview({ guildId: GUILD, includeMemberTypes: true }), /Discord guild overview read scope/u)
  assert.equal(calls.filter(route => route.includes("/members?")).length, 1)
})

test("server overview makes partial HTTP inventories unavailable and preserves ordinary native reads", async context => {
  const channel = { id: CHANNEL, type: 0, name: PRIVATE }
  const role = { id: GUILD, position: 0, permissions: "0", managed: false, hoist: false, mentionable: false, flags: 0, color: 0, name: "@everyone" }
  const { discord, service } = fixture(context, false, route => {
    if (route.endsWith("/channels")) return Response.json([channel], { status: 206 })
    if (route.endsWith("/roles")) return Response.json([role], { status: 206 })
    return undefined
  })
  const result = await service.getServerOverview({ guildId: GUILD })
  assert.deepEqual(result.channels, { status: "unavailable", failureCode: "invalid-evidence" })
  assert.deepEqual(result.roles, { status: "unavailable", failureCode: "invalid-evidence" })
  assert.deepEqual(await discord.getGuildChannels(GUILD), [channel])
  assert.deepEqual(await discord.getGuildRoles(GUILD), [role])
})

test("server overview stops on real facade channel revocation while a later REST read is pending", async context => {
  const allowedChannelIds = new Set([CHANNEL])
  const { calls, config, discord } = fixture(context, true, route => {
    if (route.endsWith("/roles")) allowedChannelIds.clear()
    return undefined
  })
  const service = new ConnectorService({ config: { ...config, allowedChannelIds }, client: discord })
  await assert.rejects(service.getServerOverview({ guildId: GUILD, includeMemberTypes: true }), (error: Error) => {
    assert.ok(error instanceof PolicyError)
    assert.match(error.message, /Discord guild overview read scope/u)
    assert.doesNotMatch(error.message, new RegExp(CHANNEL, "u"))
    return true
  })
  assert.equal(calls.at(-1), `/guilds/${GUILD}/roles`)
})

test("server overview MCP delivers a sanitized policy rejection from a read port", async context => {
  const { config, discord, service } = fixture(context)
  const injected = new PolicyError(PRIVATE, { cause: new Error("private-injected-cause") })
  Object.defineProperty(discord, "getGuildOverviewMetrics", { value: async () => { throw injected } })
  const input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: () => true } })
  const client = new Client({ name: "overview-policy-test", version: "1.0.0" })
  context.after(async () => { await client.close(); await server.close() })
  await client.connect(transport(input, output))
  const result = await client.callTool({ name: TOOL, arguments: { guildId: GUILD } })
  assert.equal(result.isError, true)
  assert.doesNotMatch(JSON.stringify(result), /private-overview-value|private-injected-cause/u)
  assert.match(JSON.stringify(result), /Discord guild overview read scope/u)
})

test("server overview rejects a thread even when channel policy would otherwise omit it", async context => {
  const { service } = fixture(context, false, route => route.endsWith("/channels")
    ? Response.json([{ id: CHANNEL, type: 0 }, { id: "200000000000000002", type: 11 }]) : undefined)
  assert.deepEqual((await service.getServerOverview({ guildId: GUILD })).channels,
    { status: "unavailable", failureCode: "invalid-evidence" })
})

test("server overview output validation rejects tampered bindings, extra fields, and impossible counts", async context => {
  const { service } = fixture(context, true)
  const request = normalizeGuildOverviewRequest({ guildId: GUILD, includeMemberTypes: true, memberPageLimit: 1 })
  const expected = { applicationId: APP, botUserId: BOT, request }
  const result = await service.getServerOverview(request)
  assert.deepEqual(validateGuildOverviewMcpResult(result, expected), result)
  for (const partial of [
    { guildId: MEMBER }, { botUserId: MEMBER }, { applicationId: MEMBER }, { finishedAt: "2000-01-01T00:00:00.000Z" },
    { memberTypes: { ...result.memberTypes, unknownBotClassification: 4 } },
    { memberTypes: { ...result.memberTypes, completeness: "limit-reached" } },
    { channels: { ...result.channels, total: 2 } },
    { roles: { ...result.roles, inventoryCount: 2 } },
    { metrics: { ...result.metrics, name: PRIVATE } },
    { warnings: [PRIVATE] },
    Object.defineProperty({}, "metrics", { enumerable: true, get() { assert.fail("Invoked output getter") } }),
  ]) {
    const value = Object.defineProperties({ ...result }, Object.getOwnPropertyDescriptors(partial))
    assert.throws(() => validateGuildOverviewMcpResult(value, expected), (error: Error) => {
      assert.doesNotMatch(String(error), new RegExp(PRIVATE, "u"))
      assert.match(String(error), /overview output is invalid/u)
      return true
    })
  }
})

test("server overview output validation binds aggregate arithmetic and exact authored parent IDs", async context => {
  const { service } = fixture(context, false, undefined, true)
  const request = normalizeGuildOverviewRequest(selectedThreads)
  const expected = { applicationId: APP, botUserId: BOT, request }
  const result = await service.getServerOverview(selectedThreads)
  assert.deepEqual(validateGuildOverviewMcpResult(result, expected), result)
  const active = result.activeThreads
  if (active.status !== "observed") assert.fail("Missing observed thread counts")
  const first = active.parents[0]!
  for (const changed of [
    { status: "not-requested" },
    { ...active, totalObserved: 0 }, { ...active, byType: [] }, { ...active, archivedThreadsIncluded: true },
    { ...active, byType: [...active.byType].reverse() },
    { ...active, byType: [{ type: 10, count: 3 }] }, { ...active, status: "partial" },
    { ...active, reasons: ["scope-filtered"] }, { ...active, parents: [...active.parents].reverse() },
    { ...active, parents: [{ ...first, observedCount: null }, active.parents[1]] },
    { ...active, parents: [{ ...first, observedCount: 2 }, active.parents[1]] },
    { ...active, parents: [{ ...first, parentChannelId: CHANNEL }, active.parents[1]] },
    { ...active, parents: [{ ...first, name: PRIVATE }, active.parents[1]] },
    { ...active, parents: [{ ...first, status: "partial", reasons: ["provider-unavailable"] }, active.parents[1]] },
  ]) {
    assert.throws(() => validateGuildOverviewMcpResult({ ...result, activeThreads: changed }, expected), /overview output is invalid/iu)
  }
})

test("server overview migration qualifies each audited PaSympa server-stats contract", () => {
  const sources = MIGRATION_SOURCE_DEFINITIONS.filter(row => row.product === "PaSympa")
  const mapped = sources.filter(source => source.groups.some(group => group.targetTools.includes(TOOL)))
  assert.deepEqual(mapped.map(source => source.id).sort(), ["pasympa@2.4.0", "pasympa@2.6.2", "pasympa@2.7.0", "pasympa@2.7.1", "pasympa@2.8.0"])
  for (const source of mapped) {
    const mapping = source.groups.find(group => group.sourceNames?.includes("discord_get_server_stats"))
    assert.deepEqual(mapping?.sourceNames, ["discord_get_server_stats"])
    assert.deepEqual(mapping?.targetTools, [TOOL])
    assert.equal(mapping?.disposition, "review-required")
    assert.match(mapping?.instruction ?? "", /approximate; optional member types.*intent\..*incomplete.*unknown.*active threads.*selected.*archived/iu)
  }
})
for (const protocol of ["2025-11-25", "2026-07-28"] as const) {
  test(`server overview SDK ${protocol} advertises and executes the strict privacy-minimized read`, async context => {
    const { calls, config, service, telemetry } = fixture(context, true, undefined, true)
    const input = new PassThrough(), output = new PassThrough()
    const server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: () => true } })
    const client = new Client({ name: "overview-test", version: "1.0.0" }, { versionNegotiation: { mode: protocol === "2025-11-25" ? "legacy" : { pin: protocol } } })
    context.after(async () => { await client.close(); await server.close() })
    await client.connect(transport(input, output))
    const tool = (await client.listTools()).tools.find(row => row.name === TOOL)
    assert.ok(tool)
    assert.equal(tool.annotations?.readOnlyHint, true)
    assert.equal(tool.annotations?.destructiveHint, false)
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.equal(tool.outputSchema?.additionalProperties, false)
    const ajv = new Ajv2020({ strict: false, validateFormats: false })
    const validateInput = ajv.compile(tool.inputSchema)
    const validateOutput = ajv.compile(tool.outputSchema as AnySchema)
    for (const value of [
      { guildId: GUILD }, { guildId: "18446744073709551615" }, { guildId: GUILD, includeMemberTypes: false },
      { guildId: GUILD, includeMemberTypes: true, memberPageLimit: 1 }, { guildId: GUILD, includeMemberTypes: true, memberPageLimit: 100 },
      selectedThreads, { guildId: GUILD, includeActiveThreads: false },
      { ...selectedThreads, threadParentChannelIds: Array.from({ length: 10 }, (_, i) => String(i + 1)) },
    ]) assert.equal(validateInput(value), true, JSON.stringify(validateInput.errors))
    for (const value of [
      { guildId: GUILD, memberPageLimit: 1 }, { guildId: GUILD, includeMemberTypes: false, memberPageLimit: 1 },
      { guildId: GUILD, includeMemberTypes: true, memberPageLimit: 101 }, { guildId: "0" }, { guildId: "01" },
      { guildId: "18446744073709551616" }, { guildId: GUILD + "\n" }, { guildId: GUILD, raw: true },
      { guildId: GUILD, includeActiveThreads: true }, { guildId: GUILD, threadParentChannelIds: [CHANNEL] },
      { ...selectedThreads, includeActiveThreads: false }, { ...selectedThreads, threadParentChannelIds: [] },
      { ...selectedThreads, threadParentChannelIds: [CHANNEL, CHANNEL] },
      { ...selectedThreads, threadParentChannelIds: ["01"] },
      { ...selectedThreads, threadParentChannelIds: Array.from({ length: 11 }, (_, i) => String(i + 1)) },
    ]) assert.equal(validateInput(value), false, JSON.stringify(value))
    const entry = mcpToolAccessEntry(TOOL)
    assert.equal(entry.toolset, "guilds")
    assert.deepEqual(entry.requirements.configuration.conditionalPolicyPaths, [{
      case: "includeMemberTypes is true",
      policyPaths: ["$.capabilities.memberDirectory", "$.scopes.memberDirectoryGuildIds"],
    }, {
      case: "includeActiveThreads is true",
      policyPaths: ["$.capabilities.threadDiscovery", "$.scopes.threadDiscoveryChannelIds", "$.scopes.threadDiscoveryGuildIds", "$.threads.reads"],
    }])
    assert.ok(!entry.requirements.configuration.policyPaths.includes("$.capabilities.threadDiscovery"))
    assert.ok(!entry.requirements.configuration.policyPaths.includes("$.capabilities.memberDirectory"))
    assert.ok(!("conditionalPolicyPaths" in mcpToolAccessEntry("list_channels").requirements.configuration))
    assert.deepEqual(entry.requirements.discord.intents, [{ name: "GUILD_MEMBERS", privileged: true, status: "conditional" }])
    assert.equal((await client.callTool({ name: TOOL, arguments: { guildId: GUILD, memberPageLimit: 1 } })).isError, true)
    assert.equal((await client.callTool({ name: TOOL, arguments: { guildId: GUILD, includeActiveThreads: true } })).isError, true)
    assert.equal((await client.callTool({ name: TOOL, arguments: { ...selectedThreads, threadParentChannelIds: [CHANNEL, CHANNEL] } })).isError, true)
    assert.deepEqual(calls, [])
    const standard = await client.callTool({ name: TOOL, arguments: { guildId: GUILD } })
    assert.notEqual(standard.isError, true, JSON.stringify(standard))
    assert.deepEqual((standard.structuredContent as GuildOverviewResult).memberTypes, { status: "not-requested" })
    assert.deepEqual((standard.structuredContent as GuildOverviewResult).activeThreads, { status: "not-requested" })
    assert.deepEqual(calls, ["/applications/@me", "/users/@me", `/guilds/${GUILD}?with_counts=true`, `/guilds/${GUILD}/channels`, `/guilds/${GUILD}/roles`])
    const response = await client.callTool({ name: TOOL, arguments: { guildId: GUILD, includeMemberTypes: true, memberPageLimit: 1 } })
    assert.notEqual(response.isError, true, JSON.stringify(response))
    assert.equal(validateOutput(response.structuredContent), true, JSON.stringify(validateOutput.errors))
    assert.equal(validateOutput({ ...(response.structuredContent as object), extra: PRIVATE }), false)
    assert.deepEqual((response.structuredContent as GuildOverviewResult).memberTypes, {
      status: "observed", completeness: "exhausted", requestedPageLimit: 1, pagesRead: 1,
      observedMembers: 1, bots: 0, nonBots: 0, unknownBotClassification: 1,
    })
    assert.deepEqual((response.structuredContent as GuildOverviewResult).channels, {
      status: "observed", total: 1, byType: [{ type: 0, count: 1 }], completeness: "visibility-bounded",
      scope: "configured-policy-and-discord-visibility", threadsIncluded: false,
    })
    assert.doesNotMatch(JSON.stringify(response), new RegExp(`${PRIVATE}|${TOKEN}|${MEMBER}|${CHANNEL}`, "u"))
    assert.equal(calls.at(-1), `/guilds/${GUILD}/members?limit=1000`)
    assert.equal(calls.filter(route => route === "/users/@me").length, 2)
    assert.equal(telemetry.filter(value => value === "get_guild_overview_metrics").length, 2)
    assert.equal(telemetry.filter(value => value === "list_guild_overview_channels").length, 2)
    assert.equal(telemetry.filter(value => value === "list_guild_overview_roles").length, 2)
    assert.equal(telemetry.filter(value => value === "list_guild_overview_members").length, 1)
    assert.doesNotMatch(JSON.stringify(telemetry), new RegExp(`${PRIVATE}|${TOKEN}|${MEMBER}|${CHANNEL}`, "u"))
    const active = await client.callTool({ name: TOOL, arguments: selectedThreads })
    assert.notEqual(active.isError, true, JSON.stringify(active))
    assert.equal(validateOutput(active.structuredContent), true, JSON.stringify(validateOutput.errors))
    const section = (active.structuredContent as GuildOverviewResult).activeThreads
    assert.equal(section.status, "observed")
    if (section.status !== "observed") assert.fail("Missing observed thread counts")
    assert.equal(section.totalObserved, 3)
    assert.doesNotMatch(JSON.stringify(active), new RegExp([THREAD, SECOND_THREAD, THIRD_THREAD, PRIVATE, TOKEN].join("|"), "u"))
    assert.equal(validateOutput({ ...(active.structuredContent as object), activeThreads: { ...section, raw: PRIVATE } }), false)
  })
}
