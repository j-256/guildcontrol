import assert from "node:assert/strict"
import { PassThrough } from "node:stream"
import test from "node:test"
import { Client, ReadBuffer, serializeMessage, type Transport } from "@modelcontextprotocol/client"
import type { AnySchema } from "ajv"
import { Ajv2020 } from "ajv/dist/2020.js"
import { DiscordClient } from "../src/discord-client.js"
import { runGuildControlServer } from "../src/mcp.js"
import { validateGuildResourceCandidateResult } from "../src/guild-resource-candidate-mcp-contract.js"
import { normalizeFindGuildResourcesRequest } from "../src/guild-resource-candidates.js"
import { mcpToolAccessEntry } from "../src/mcp-tool-catalog.js"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"
import { ConnectorService } from "../src/service.js"
import { loadFixtureConfig } from "./config-fixture.js"

const GUILD = "100000000000000001"
const APP = "900000000000000001"
const BOT = "900000000000000002"
const MEMBER = "900000000000000003"
const CHANNEL = "200000000000000001"
const PRIVATE = "private-overview-value"
const TOKEN = "synthetic-native-discord-token"
const TOOL = "find_guild_resources"

function fixture(
  context: test.TestContext,
  memberDirectory = false,
  responseOverride?: (route: string) => Response | undefined,
  threads = false,
) {
  const config = loadFixtureConfig({
    token: TOKEN,
    capabilities: { memberDirectory, threadDiscovery: threads },
    scopes: {
      memberDirectoryGuildIds: memberDirectory ? [GUILD] : [],
      threadDiscoveryGuildIds: threads ? [GUILD] : [],
      threadDiscoveryChannelIds: threads ? [CHANNEL] : [],
    },
    readScope: { guildIds: [GUILD], channelMode: "allowlist", channelIds: [CHANNEL] },
    tools: { surface: "full", toolsets: ["connector", "guilds"] },
  })
  context.mock.method(globalThis, "fetch", async () => assert.fail("Global fetch forbidden"))
  context.mock.method(globalThis, "WebSocket", () => assert.fail("Gateway forbidden"))
  const calls: string[] = []
  const telemetry: unknown[] = []
  const discord = new DiscordClient({
    token: TOKEN,
    maxRetries: 0,
    observer: {
      startDiscordRequest(operation) {
        telemetry.push(operation)
        return {
          end(completion) {
            telemetry.push(completion)
          },
          response(response) {
            telemetry.push(response)
          },
          retry() {
            assert.fail("Unexpected retry")
          },
          run(callback) {
            return callback()
          },
        }
      },
    },
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.origin, "https://discord.com")
      assert.equal(init?.method, "GET")
      assert.equal(new Headers(init?.headers).get("authorization"), `Bot ${TOKEN}`)
      const route = url.pathname.slice("/api/v10".length) + url.search
      calls.push(route)
      const override = responseOverride?.(route)
      if (override) return override
      if (route === "/applications/@me") {
        return Response.json({ id: APP, bot: { id: BOT, username: PRIVATE }, name: PRIVATE })
      }
      if (route === "/users/@me") return Response.json({ id: BOT, bot: true, username: PRIVATE })
      if (route === `/guilds/${GUILD}/channels`) {
        return Response.json([{ id: CHANNEL, type: 0, name: "dev-log", topic: PRIVATE }, {
          id: "200000000000000002",
          type: 2,
          name: PRIVATE,
        }])
      }
      if (route === `/guilds/${GUILD}/roles`) {
        return Response.json([{
          id: GUILD,
          position: 0,
          permissions: "0",
          managed: false,
          hoist: false,
          mentionable: false,
          flags: 0,
          color: 0,
          name: "@everyone",
        }])
      }
      if (route === `/guilds/${GUILD}/members/search?query=dev&limit=1`) {
        return Response.json([{
          user: { id: MEMBER, username: "developer", global_name: "Dev", avatar: PRIVATE },
          nick: "operator",
        }])
      }
      if (route === `/guilds/${GUILD}/members/search?query=%F0%9F%98%80&limit=25`) return Response.json([])
      return assert.fail("Unexpected REST request")
    },
  })
  const service = new ConnectorService({
    config,
    client: discord,
    activityStore: {
      async append() {
        assert.fail("Unexpected activity write")
      },
      async list() {
        assert.fail("Unexpected activity read")
      },
    },
  })
  return { calls, config, discord, service, telemetry }
}

test("candidate facade requires selected grants and captures selected data ports before identity", async (context) => {
  const { service, calls, discord } = fixture(context)
  assert.equal(typeof service.findGuildResources, "function", "candidate facade must exist")
  for (
    const request of [{ kinds: ["members"] as const }, {
      kinds: ["activeThreads"] as const,
      parentChannelIds: [CHANNEL],
    }]
  ) {
    await assert.rejects(service.findGuildResources({ guildId: GUILD, query: "dev", ...request }))
  }
  Object.defineProperty(discord, "listGuildCandidateChannels", {
    get() {
      assert.fail("accessor invoked")
    },
  })
  await assert.rejects(
    service.findGuildResources({ guildId: GUILD, query: "dev" }),
    /complete selected client support/i,
  )
  assert.deepEqual(calls, [])
})
test("malformed or partial selected evidence yields unavailable coverage and no identity-free member lookup", async (context) => {
  let partial = true
  let contradictory = false
  const { service, discord } = fixture(context, true, (route) => {
    if (route.endsWith("/channels")) return Response.json([{ id: CHANNEL, type: 1, name: "dev" }])
    if (route.endsWith("/members/" + MEMBER)) {
      if (contradictory) return new Response('{"code":50001,"code":10007}', { status: 404 })
      return partial
        ? Response.json({ user: { id: MEMBER, username: "dev" } }, { status: 206 })
        : Response.json({ code: 10007, message: PRIVATE }, { status: 404 })
    }
    return undefined
  })
  assert.equal(
    typeof discord.getGuildCandidateMember,
    "function",
    "strict native candidate member read must exist",
  )
  const request = { guildId: GUILD, query: MEMBER, kinds: ["channels", "members"] as const }
  let result = await service.findGuildResources(request)
  assert.equal(result.coverage.channels.status, "unavailable")
  assert.equal(result.coverage.members.status, "unavailable")
  partial = false
  result = await service.findGuildResources(request)
  assert.equal(result.coverage.members.status, "observed")
  assert.equal(result.coverage.members.observedCount, 0)
  assert.deepEqual(result.candidates, [])
  contradictory = true
  assert.equal((await service.findGuildResources(request)).coverage.members.status, "unavailable")
})

test("native candidate identity retains a sanitized HTTP 401 even when its response body is unreadable", async (context) => {
  const f = fixture(context, false, (route) =>
    route === "/users/@me"
      ? new Response(
        new ReadableStream({
          pull() {
            throw Error(PRIVATE)
          },
        }),
        { status: 401 },
      )
      : undefined)
  await assert.rejects(
    f.service.findGuildResources({ guildId: GUILD, query: "dev" }),
    (error) =>
      error instanceof Error && "status" in error && error.status === 401 && !String(error).includes(PRIVATE),
  )
})

test("native candidate identity rejects partial HTTP success before resource reads", async (context) => {
  const f = fixture(
    context,
    false,
    (route) => route === "/users/@me" ? Response.json({ id: BOT, bot: true }, { status: 206 }) : undefined,
  )
  await assert.rejects(f.service.findGuildResources({ guildId: GUILD, query: "dev" }), /identity/i)
  assert.ok(f.calls.every((route) => route.endsWith("@me")))
})

test("active REST observation rejects incomplete permission inventory and preserves unreadable private proof 401", async (context) => {
  const THREAD = "300000000000000001"
  let partial = true
  let proofAuthorized = false
  let malformed = false
  const f = fixture(context, false, (route) => {
    if (route === "/applications/@me") return Response.json({ id: APP, bot: { id: BOT, bot: true }, flags: 0 })
    if (route === `/guilds/${GUILD}`) return Response.json({ id: GUILD, owner_id: MEMBER })
    if (route === `/guilds/${GUILD}/members/${BOT}`) {
      return Response.json({ user: { id: BOT, bot: true }, roles: [], communication_disabled_until: null })
    }
    if (route === `/guilds/${GUILD}/roles`) {
      return Response.json([{ id: GUILD, name: "@everyone", position: 0, permissions: "66560", managed: false }], {
        status: partial ? 206 : 200,
      })
    }
    if (route === `/channels/${CHANNEL}`) {
      return Response.json({
        id: CHANNEL,
        guild_id: GUILD,
        name: "dev parent",
        type: 0,
        flags: 0,
        permission_overwrites: [],
      })
    }
    if (route.endsWith("/threads/active")) {
      if (malformed) return Response.json({ threads: [], members: {} })
      return Response.json({
        threads: [{
          id: THREAD,
          guild_id: GUILD,
          parent_id: CHANNEL,
          type: 12,
          name: "dev",
          flags: 0,
          thread_metadata: { archived: false },
        }],
      })
    }
    if (route.includes("thread-members") && proofAuthorized) {
      return Response.json({
        id: THREAD,
        user_id: BOT,
        flags: 0,
        join_timestamp: "2026-11-25T00:00:00Z",
        member: { nick: PRIVATE },
      })
    }
    if (route.includes("thread-members")) {
      return new Response(
        new ReadableStream({
          pull() {
            throw new Error(PRIVATE)
          },
        }),
        { status: 401 },
      )
    }
    return undefined
  }, true)
  const request = { guildId: GUILD, query: "dev", kinds: ["activeThreads"] as const, parentChannelIds: [CHANNEL] }
  const first = await f.service.findGuildResources(request)
  assert.equal(first.coverage.activeThreads.status, "unavailable")
  assert.equal(f.calls.some((route) => route.endsWith("/threads/active")), false)
  partial = false
  await assert.rejects(
    f.service.findGuildResources(request),
    (e) => e instanceof Error && e.message.includes("authentication") && !String(e).includes(PRIVATE),
  )
  assert.equal(f.calls.filter((route) => route.endsWith("/threads/active")).length, 1)
  proofAuthorized = true
  const positive = await f.service.findGuildResources(request)
  assert.equal(positive.coverage.activeThreads.status, "observed")
  assert.deepEqual(positive.candidates.map((c) => [c.id, c.kind]), [[THREAD, "thread"]])
  assert.doesNotMatch(JSON.stringify(positive), new RegExp(PRIVATE))
  malformed = true
  assert.equal((await f.service.findGuildResources(request)).coverage.activeThreads.status, "unavailable")
})

test("final REST access denial fails the whole finder beside an observed channel, while a transient authority read is section-local", async (context) => {
  let reads = 0, status = 403, unreadable = false
  const f = fixture(context, false, (route) => {
    if (route === "/applications/@me") return Response.json({ id: APP, bot: { id: BOT, bot: true } })
    if (route === `/guilds/${GUILD}`) return Response.json({ id: GUILD, owner_id: MEMBER })
    if (route === `/guilds/${GUILD}/members/${BOT}`) {
      return Response.json({ user: { id: BOT, bot: true }, roles: [], communication_disabled_until: null })
    }
    if (route === `/guilds/${GUILD}/roles`) {
      return Response.json([{ id: GUILD, position: 0, permissions: "66560" }])
    }
    if (route === `/channels/${CHANNEL}`) {
      if (++reads % 2 === 0) {
        return unreadable
          ? new Response(
            new ReadableStream({
              pull() {
                throw Error(PRIVATE)
              },
            }),
            { status },
          )
          : Response.json({ code: 50001, message: PRIVATE }, { status })
      }
      return Response.json({
        id: CHANNEL,
        guild_id: GUILD,
        name: "dev-parent",
        type: 0,
        flags: 0,
        permission_overwrites: [],
      })
    }
    if (route.endsWith("/threads/active")) return Response.json({ threads: [] })
    return undefined
  }, true)
  const request = {
    guildId: GUILD,
    query: "dev",
    kinds: ["channels", "activeThreads"] as const,
    parentChannelIds: [CHANNEL],
  }
  for (unreadable of [false, true]) {
    await assert.rejects(
      f.service.findGuildResources(request),
      (e) => e instanceof Error && /scope|authority/i.test(e.message) && !String(e).includes(PRIVATE),
    )
    assert.ok(f.calls.includes(`/guilds/${GUILD}/channels`))
  }
  status = 503
  unreadable = false
  const result = await f.service.findGuildResources(request)
  assert.deepEqual(result.candidates.map((c) => c.id), [CHANNEL])
  assert.equal(result.coverage.activeThreads.status, "unavailable")
})

test("wire contract rejects candidates from unselected sources and impossible coverage", async (context) => {
  const f = fixture(context)
  const request = normalizeFindGuildResourcesRequest({ guildId: GUILD, query: "dev", kinds: ["channels"] })
  const result = await f.service.findGuildResources(request)
  const expected = { request, applicationId: APP, botUserId: BOT }
  for (
    const forged of [
      { ...result, candidates: [{ ...result.candidates[0], kind: "role" }] },
      {
        ...result,
        coverage: {
          ...result.coverage,
          channels: { ...result.coverage.channels, status: "partial", reasons: ["member-window-limit"] },
        },
      },
      {
        ...result,
        coverage: {
          ...result.coverage,
          channels: {
            ...result.coverage.channels,
            observedCount: 500,
            withheldCount: 2,
            status: "partial",
            reasons: ["missing-name"],
          },
        },
      },
    ]
  ) assert.throws(() => validateGuildResourceCandidateResult(forged, expected))
})

test("member projection rejects conflicting identity markers and foreign guild fields", async (context) => {
  let conflicting = true
  const f = fixture(
    context,
    true,
    (route) =>
      route.endsWith("/members/" + MEMBER)
        ? Response.json({
          user: { id: MEMBER, username: "dev" },
          ...(conflicting ? { user_id: BOT } : { guild_id: BOT }),
        })
        : undefined,
  )
  for (const mode of [true, false]) {
    conflicting = mode
    const result = await f.service.findGuildResources({ guildId: GUILD, query: MEMBER, kinds: ["members"] })
    assert.equal(result.coverage.members.status, "unavailable")
    assert.deepEqual(result.candidates, [])
  }
})
test("resource finder readiness and migration retain independent grants and exact audited release scope", () => {
  const requirements = mcpToolAccessEntry(TOOL).requirements.configuration
  assert.equal(requirements.conditionalPolicyPaths?.length, 2)
  assert.ok(!requirements.policyPaths.includes("$.capabilities.memberDirectory"))
  for (const [product, tool, releases] of [
    ["OrygnsCode", "find", ["orygn@2.0.0", "orygn@2.2.2", "orygn@2.3.0", "orygn@2.3.1", "orygn@2.5.0"]],
    ["PaSympa", "discord_find_channel_by_name", ["pasympa@2.4.0", "pasympa@2.6.2", "pasympa@2.7.0", "pasympa@2.7.1", "pasympa@2.8.0"]],
  ] as const) {
    const mapped = MIGRATION_SOURCE_DEFINITIONS.filter(source =>
      source.product === product && source.groups.some(group => group.targetTools.includes(TOOL)),
    )
    assert.deepEqual(mapped.map(source => source.id).sort(), releases)
    for (const source of mapped) {
      const mapping = source.groups.find(group => group.sourceNames?.includes(tool))
      assert.deepEqual(mapping?.targetTools, [TOOL])
      assert.equal(mapping?.disposition, "review-required")
    }
  }
})

function transport(input: PassThrough, output: PassThrough): Transport {
  const reader = new ReadBuffer()
  const value: Transport = {
    async start() {
      output.on("data", (chunk) => {
        reader.append(chunk)
        for (;;) {
          const message = reader.readMessage()
          if (message === null) break
          value.onmessage?.(message)
        }
      })
    },
    async send(message) {
      input.write(serializeMessage(message))
    },
    async close() {
      input.end()
      reader.clear()
      value.onclose?.()
    },
  }
  return value
}

for (const protocol of ["2025-11-25", "2026-07-28"] as const) {
  test(`candidate SDK ${protocol} publishes closed selections and executes bounded alias search`, async (context) => {
    const { calls, config, service, telemetry } = fixture(context, true)
    const input = new PassThrough(), output = new PassThrough()
    const server = runGuildControlServer({
      config,
      service,
      stdin: input,
      stdout: output,
      stderr: { write: () => true },
    })
    const client = new Client({ name: "candidate-test", version: "1.0.0" }, {
      versionNegotiation: { mode: protocol === "2025-11-25" ? "legacy" : { pin: protocol } },
    })
    context.after(async () => {
      await client.close()
      await server.close()
    })
    await client.connect(transport(input, output))
    const tool = (await client.listTools()).tools.find((row) => row.name === TOOL)
    assert.ok(tool, "candidate tool must be advertised")
    assert.equal(tool.annotations?.readOnlyHint, true)
    const ajv = new Ajv2020({ strict: false, validateFormats: false })
    const check = ajv.compile(tool.inputSchema), outputCheck = ajv.compile(tool.outputSchema as AnySchema)
    for (
      const invalid of [
        { memberLimit: 1 },
        { kinds: ["activeThreads"] },
        { parentChannelIds: [CHANNEL] },
        { kinds: ["roles", "roles"] },
        { limit: 51 },
        { kinds: ["members"], query: "@z" },
        { kinds: ["members"], query: "a" },
        { query: "😀".repeat(51) },
      ]
    ) {
      assert.equal(check({ guildId: GUILD, query: "dev", ...invalid }), false)
    }
    assert.match(JSON.stringify(tool.inputSchema.properties?.query), /NFC.*two UTF-16/u)
    const decomposed = await client.callTool({
      name: TOOL,
      arguments: { guildId: GUILD, query: "  e\u0301  ", kinds: ["members"] },
    })
    assert.equal(decomposed.isError, true)
    assert.equal(calls.length, 0)
    for (const arguments_ of [
      { guildId: GUILD, query: "😀", kinds: ["members"] },
      { guildId: GUILD, query: "x", kinds: ["channels", "roles"] },
    ]) {
      assert.equal(check(arguments_), true)
      const positive = await client.callTool({ name: TOOL, arguments: arguments_ })
      assert.notEqual(positive.isError, true, JSON.stringify(positive))
    }
    const result = await client.callTool({
      name: TOOL,
      arguments: { guildId: GUILD, query: "@dev", kinds: ["channels", "members"], memberLimit: 1 },
    })
    assert.notEqual(result.isError, true, JSON.stringify(result))
    assert.equal(outputCheck(result.structuredContent), true, JSON.stringify(outputCheck.errors))
    const content = result.structuredContent as {
      matchedCount: number
      candidates: { id: string; matchedAlias: string; label: string }[]
      coverage: { members: { reasons: string[] } }
    }
    assert.deepEqual(content.candidates.map((c) => [c.id, c.matchedAlias, c.label]), [[
      MEMBER,
      "globalName",
      "operator",
    ], [CHANNEL, "name", "dev-log"]])
    assert.deepEqual(content.coverage.members.reasons, ["member-window-limit"])
    assert.ok(calls.includes(`/guilds/${GUILD}/members/search?query=dev&limit=1`))
    assert.doesNotMatch(JSON.stringify(result), new RegExp(PRIVATE + "|developer|@dev"))
    assert.doesNotMatch(JSON.stringify(telemetry), new RegExp(PRIVATE + "|dev-log|developer|" + TOKEN))
  })
}
