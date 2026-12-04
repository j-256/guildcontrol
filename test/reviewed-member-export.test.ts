import assert from "node:assert/strict"
import { setImmediate as tick } from "node:timers/promises"
import { PassThrough } from "node:stream"
import test from "node:test"
import { Client, InMemoryTransport, ReadBuffer, serializeMessage, type Transport } from "@modelcontextprotocol/client"
import type { AnySchema } from "ajv"
import { Ajv2020 } from "ajv/dist/2020.js"
import { DiscordClient } from "../src/discord-client.js"
import { OperationalTelemetry, type OperationCompletion } from "../src/observability.js"
import { createGuildControlServer, runGuildControlServer } from "../src/mcp.js"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"
import { mcpToolAccessEntry } from "../src/mcp-tool-catalog.js"
import { ScopePolicy } from "../src/policy.js"
import { ConnectorService } from "../src/service.js"
import type { MemberExportResult } from "../src/member-export.js"
import { loadFixtureConfig } from "./config-fixture.js"
const GUILD = "100000000000000001"
const APP = "900000000000000001"
const BOT = "900000000000000002"
const MEMBER = "900000000000000003"
const CHANNEL = "200000000000000001"
const PRIVATE = "private-overview-value"
const TOKEN = "synthetic-native-discord-token"
const TOOL = "export_guild_members"

function fixture(
  context: test.TestContext,
  memberDirectory = false,
  responseOverride?: (route: string) => Response | undefined,
) {
  const config = loadFixtureConfig({
    token: TOKEN,
    limits: { mcpReadResponseMaxBytes: 65536 },
    capabilities: { memberDirectory },
    scopes: {
      memberDirectoryGuildIds: memberDirectory ? [GUILD] : [],
    },
    readScope: { guildIds: [GUILD], channelMode: "allowlist", channelIds: [CHANNEL] },
    tools: { surface: "full", toolsets: ["members"] },
  })
  context.mock.method(globalThis, "fetch", async () => assert.fail("Global fetch forbidden"))
  context.mock.method(globalThis, "WebSocket", () => assert.fail("Gateway forbidden"))
  const calls: string[] = []
  const telemetry: unknown[] = []
  const discord = new DiscordClient({
    token: TOKEN,
    maxRetries: 3,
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
      if (route === `/guilds/${GUILD}/members?limit=2&after=5`) {
        return Response.json([
          {
            user: { id: MEMBER, username: PRIVATE, avatar: PRIVATE },
            roles: [CHANNEL],
            nick: PRIVATE,
            joined_at: null,
          },
        ])
      }
      if (route === `/guilds/${GUILD}/members?limit=1000`) {
        return Response.json(
          Array.from({ length: 1000 }, (_, i) => ({ user: { id: String(i + 1) }, roles: [], joined_at: null })),
        )
      }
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

function transport(
  input: PassThrough,
  output: PassThrough,
  observe?: (m: Parameters<Transport["send"]>[0]) => void,
): Transport {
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
      observe?.(message)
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

test("preflight checks exact grants before identity and captures selected native reader and selectors", async (context) => {
  const denied = fixture(context)
  await assert.rejects(denied.service.exportGuildMembers({ guildId: GUILD }))
  assert.deepEqual(denied.calls, [])
})

test("identity await cannot substitute the selected page, request or bot reader", async (context) => {
  const request = { guildId: GUILD, afterUserId: "5", memberLimit: 2 }
  const f = fixture(context, true, (route) => {
    if (route === "/applications/@me") {
      request.guildId = "4"
      request.memberLimit = 15
      f.discord.listGuildMemberExportPage = () => assert.fail("swapped page read")
      f.discord.prepareResourceIdentityClient = () => assert.fail("swapped identity")
    }
    return undefined
  })
  const result = await f.service.exportGuildMembers(request)
  assert.equal(result.guildId, GUILD)
  assert.deepEqual(f.calls, ["/applications/@me", "/users/@me", `/guilds/${GUILD}/members?limit=2&after=5`])
})

test("export facade keeps both selected policy methods bound across identity, revocation, and final cancellation", async (context) => {
  async function exercise(revokeDuringPage: boolean, abortOnDirectoryCall?: number) {
    const controller = new AbortController()
    const replacements: string[] = []
    const f = fixture(context, true, (route) => {
      if (route === "/applications/@me") {
        policy.assertGuildAllowed = () => {
          replacements.push("guild")
        }
        policy.assertMemberDirectoryAllowed = () => {
          replacements.push("directory")
        }
      }
      if (route.includes("/members?") && revokeDuringPage) policy.directoryAllowed = false
      return undefined
    })
    class ExportPolicy extends ScopePolicy {
      guildChecks = 0
      directoryChecks = 0
      directoryAllowed = true
      override assertGuildAllowed(id: string) {
        this.guildChecks++
        assert.equal(id, GUILD)
      }
      override assertMemberDirectoryAllowed(id: string) {
        this.directoryChecks++
        assert.equal(id, GUILD)
        if (!this.directoryAllowed) throw Error(PRIVATE)
        if (this.directoryChecks === abortOnDirectoryCall) controller.abort(PRIVATE)
      }
    }
    const policy = new ExportPolicy(f.config)
    const service = new ConnectorService({ config: f.config, client: f.discord, policy })
    const result = service.exportGuildMembers({ guildId: GUILD, afterUserId: "5", memberLimit: 2 }, {
      signal: controller.signal,
    })
    if (revokeDuringPage || abortOnDirectoryCall !== undefined) {
      await assert.rejects(result, (error: Error) =>
        !String(error).includes(PRIVATE) && !("cause" in error) &&
        (revokeDuringPage ? /scope/i.test(error.message) : error.name === "AbortError"))
    } else {
      assert.equal((await result).status, "ok")
    }
    assert.deepEqual(replacements, [])
    assert.deepEqual(f.calls, ["/applications/@me", "/users/@me", `/guilds/${GUILD}/members?limit=2&after=5`])
    assert.ok(policy.guildChecks > 1)
    assert.equal(policy.guildChecks, policy.directoryChecks)
    return policy.directoryChecks
  }
  const finalDirectoryCall = await exercise(false)
  await exercise(true)
  assert.equal(await exercise(false, finalDirectoryCall), finalDirectoryCall)
})

test("identity preparation errors and mismatches fail privately before member reads", async (context) => {
  const f = fixture(
    context,
    true,
    (route) => route === "/applications/@me" ? Response.json({ id: "5", bot: { id: BOT } }) : undefined,
  )
  await assert.rejects(f.service.exportGuildMembers({ guildId: GUILD }), /identity/i)
  assert.deepEqual(f.calls, ["/applications/@me"])
  f.discord.prepareResourceIdentityClient = () => {
    throw Error(PRIVATE, { cause: Error(PRIVATE) })
  }
  await assert.rejects(
    f.service.exportGuildMembers({ guildId: GUILD }),
    (e: Error) => !String(e).includes(PRIVATE) && !("cause" in e),
  )
  assert.equal(f.calls.length, 1)
})

test("export inherits member-directory readiness and reauthors only the audited member export", () => {
  assert.deepEqual(mcpToolAccessEntry(TOOL).requirements, mcpToolAccessEntry("query_guild_members").requirements)
  const source = MIGRATION_SOURCE_DEFINITIONS.find((s) => s.id === "pr5ias@1.1.1")!
  const group = source.groups.find((g) => g.sourceNames?.includes("export_members"))
  assert.deepEqual(group?.targetTools, [TOOL])
  assert.equal(group?.disposition, "review-required")
  assert.ok(
    source.groups.filter((g) => g.sourceNames?.includes("feedback_report")).every((g) =>
      g.disposition === "intentionally-excluded"
    ),
  )
  assert.ok(
    MIGRATION_SOURCE_DEFINITIONS.filter((s) => s.id !== source.id).every((s) =>
      s.groups.every((g) => !g.targetTools.includes(TOOL))
    ),
  )
})

test("native member export rejects malformed whole bodies and partial success, without retries or private diagnostics", async (context) => {
  let reply: () => Response = () => Response.json([])
  const f = fixture(context, true, (route) => route.includes("/members?") ? reply() : undefined)
  for (
    const response of [
      () => new Response('[{"user":{"id":"7","id":"8"},"roles":[]}]'),
      () => Response.json([{ user: { id: "7" }, roles: [] }], { status: 206 }),
      () => new Response(new Uint8Array(8388609)),
      () => Response.json([{ user: { id: "7" }, roles: [] }, { user: { id: "8" }, guild_id: "5", roles: [] }]),
    ]
  ) {
    reply = response
    const result = await f.service.exportGuildMembers({ guildId: GUILD })
    assert.equal(result.coverage.state, "invalid-evidence")
    assert.equal(result.artifact, null)
  }
  for (const status of [401, 403, 429, 503]) {
    const count = f.calls.length
    reply = () => Response.json({ message: PRIVATE, code: 50001 }, { status })
    const promise = f.service.exportGuildMembers({ guildId: GUILD })
    if (status === 401 || status === 403) {
      await assert.rejects(
        promise,
        (e: Error) => !String(e).includes(PRIVATE) && !("cause" in e) && "status" in e && e.status === status,
      )
    } else assert.equal((await promise).coverage.state, "provider-unavailable")
    assert.equal(f.calls.length - count, 3)
  }
  assert.doesNotMatch(JSON.stringify(f.telemetry), new RegExp(PRIVATE + "|" + TOKEN))
})

for (const protocol of ["2025-11-25", "2026-07-28"] as const) {
  test(`member export SDK ${protocol} publishes and delivers one bounded typed artifact`, async (context) => {
    const { config, service, calls } = fixture(context, true)
    const input = new PassThrough(), output = new PassThrough()
    const server = runGuildControlServer({
      config,
      service,
      stdin: input,
      stdout: output,
      stderr: { write: () => true },
    })
    const client = new Client({ name: "export-test", version: "1.0.0" }, {
      versionNegotiation: { mode: protocol === "2025-11-25" ? "legacy" : { pin: protocol } },
    })
    try {
      await client.connect(transport(input, output))
      const tool = (await client.listTools()).tools.find((t) => t.name === TOOL)
      assert.ok(tool)
      assert.equal(tool.annotations?.readOnlyHint, true)
      const ajv = new Ajv2020({ strict: false, validateFormats: false })
      const inputCheck = ajv.compile(tool.inputSchema), outputCheck = ajv.compile(tool.outputSchema as AnySchema)
      const args = { guildId: GUILD, afterUserId: "5", memberLimit: 2 }
      assert.ok(inputCheck(args))
      for (const invalid of [{ ...args, path: PRIVATE }, { ...args, maxBytes: 100 }, { guildId: 42 }]) {
        assert.equal(inputCheck(invalid), false)
      }
      const result = await client.callTool({ name: TOOL, arguments: args })
      assert.notEqual(result.isError, true, JSON.stringify(result))
      const content = result.structuredContent as unknown as MemberExportResult
      assert.ok(outputCheck(content), JSON.stringify(outputCheck.errors))
      assert.equal(content.artifact!.document.members[0]!.userId, MEMBER)
      assert.equal(content.artifact!.document.members[0]!.bot, null)
      assert.deepEqual(content.artifact!.document.members[0]!.joinedAt, { state: "reported", value: null })
      assert.doesNotMatch(JSON.stringify(result.content), new RegExp(MEMBER))
      assert.doesNotMatch(JSON.stringify(result), new RegExp(PRIVATE + "|" + TOKEN))
      assert.equal(calls.length, 3)
      const bounded = await client.callTool({ name: TOOL, arguments: { guildId: GUILD, maxBytes: 2097152 } })
      assert.notEqual(bounded.isError, true)
      assert.equal((bounded.structuredContent as unknown as MemberExportResult).coverage.state, "byte-limit")
      assert.ok(Buffer.byteLength(JSON.stringify(bounded)) <= config.mcpReadResponseMaxBytes)
      const tampered = structuredClone(content)
      tampered.artifact!.digest = "sha256:" + "a".repeat(64)
      const prepare = service.prepareGuildMemberExport.bind(service)
      service.prepareGuildMemberExport = async (...args) => ({ ...await prepare(...args), result: tampered })
      const refused = await client.callTool({ name: TOOL, arguments: args })
      assert.equal(refused.isError, true)
      assert.doesNotMatch(JSON.stringify(refused), new RegExp(MEMBER + "|" + TOKEN))
    } finally {
      await client.close()
      await server.close()
    }
  })
}

test("native limits, cursors and options fail before I/O and unreadable 403 remains conclusive", async (context) => {
  const f = fixture(context, true, (route) =>
    route.includes("/members?")
      ? new Response(
        new ReadableStream({
          pull() {
            throw Error(PRIVATE)
          },
        }),
        { status: 403 },
      )
      : undefined)
  for (const limit of [0, 1.5, 1001]) await assert.rejects(f.discord.listGuildMemberExportPage(GUILD, undefined, limit))
  await assert.rejects(f.discord.listGuildMemberExportPage(GUILD, "01", 1))
  await assert.rejects(f.discord.listGuildMemberExportPage(GUILD, undefined, 1, { retry: true } as never))
  assert.deepEqual(f.calls, [])
  await assert.rejects(
    f.service.exportGuildMembers({ guildId: GUILD }),
    (e: Error) => "status" in e && e.status === 403 && !String(e).includes(PRIVATE) && !("cause" in e),
  )
})

const exportArguments = { guildId: GUILD, afterUserId: "5", memberLimit: 2 }

function latch() {
  let resolve!: () => void
  const promise = new Promise<void>((ready) => {
    resolve = ready
  })
  return { promise, resolve }
}

function assertWithheld(response: unknown) {
  assert.equal((response as { isError: boolean }).isError, true)
  assert.doesNotMatch(
    JSON.stringify(response),
    new RegExp([MEMBER, TOKEN, PRIVATE, '"artifact"', "nextAfterUserId", "sha256:"].join("|")),
  )
}

for (const protocol of ["2025-11-25", "2026-07-28"] as const) {
  for (const change of ["revoke", "cancel", "clean", "notify-error"] as const) {
    test(
      `export handoff in ${protocol} handles ${change} at terminal progress`,
      { timeout: 10000 },
      async (context) => {
        const { config, service, discord, calls } = fixture(context, true)
        const completed: OperationCompletion[] = []
        const observer = new OperationalTelemetry({ config: config.observability })
        const startTool = observer.startTool.bind(observer)
        observer.startTool = (name, parent) => {
          const observation = startTool(name, parent)
          if (name === TOOL) {
            observation.end = (completion) => {
              completed.push(completion)
            }
          }
          return observation
        }
        let signal: AbortSignal | undefined
        const identity = discord.prepareResourceIdentityClient.bind(discord)
        discord.prepareResourceIdentityClient = () => {
          const selected = identity()
          return {
            ...selected,
            getCurrentApplication: (options) => {
              signal = options?.signal
              return selected.getCurrentApplication(options)
            },
          }
        }
        const input = new PassThrough(), output = new PassThrough()
        const controller = new AbortController()
        const finished = latch(), cancelSent = latch()
        let requestId: string | number | undefined
        const responses: { result?: unknown; error?: unknown }[] = []
        const write = output.write.bind(output)
        context.mock.method(output, "write", (...args: Parameters<typeof write>) => {
          const message = JSON.parse(String(args[0]))
          if (message.id === requestId && ("result" in message || "error" in message)) responses.push(message)
          if (message.method !== "notifications/progress" || message.params.progress !== 1) return write(...args)
          finished.resolve()
          if (change === "notify-error") throw Error(PRIVATE)
          write(...args)
          return false
        })
        const server = runGuildControlServer({
          config,
          service,
          observability: observer,
          stdin: input,
          stdout: output,
          stderr: { write: () => true },
        })
        const client = new Client({ name: "export-handoff", version: "1" }, {
          versionNegotiation: { mode: protocol === "2025-11-25" ? "legacy" : { pin: protocol } },
        })
        try {
          await client.connect(transport(input, output, (message) => {
            if ("method" in message && message.method === "tools/call" && "id" in message) requestId = message.id
            if ("method" in message && message.method === "notifications/cancelled") cancelSent.resolve()
          }))
          const invocation = client.callTool({ name: TOOL, arguments: exportArguments }, {
            signal: controller.signal,
            onprogress() {},
          }).then((result) => ({ result }), () => ({ result: undefined }))
          await finished.promise
          if (change !== "notify-error") {
            assert.ok(output.listenerCount("drain") > 0)
            assert.equal(responses.length, 0)
            if (change === "revoke") (config.memberDirectoryGuildIds as Set<string>).clear()
            if (change === "cancel") {
              controller.abort()
              await cancelSent.promise
              for (let i = 0; i < 20 && !signal?.aborted; i++) await tick()
              assert.equal(signal?.aborted, true)
            }
            output.emit("drain")
          }
          const { result } = await invocation
          for (let i = 0; i < 5; i++) await tick()
          await client.listTools()
          assert.equal(responses.length, change === "cancel" ? 0 : 1)
          assert.equal(completed.length, 1)
          if (change === "revoke") {
            assertWithheld(result)
            assertWithheld(responses[0]?.result)
            assert.equal(completed[0]?.outcome, "error")
          } else if (change === "cancel") {
            assert.equal(result, undefined)
            assert.equal(completed[0]?.outcome, "error")
          } else {
            assert.equal(
              (result?.structuredContent as unknown as MemberExportResult).artifact?.document.members[0]?.userId,
              MEMBER,
            )
            assert.equal(completed[0]?.outcome, "ok")
          }
          assert.equal(calls.length, 3)
        } finally {
          output.emit("drain")
          await client.close()
          await server.close()
        }
      },
    )
  }
}

async function withAdapter(
  data: ReturnType<typeof fixture>,
  options: Pick<NonNullable<Parameters<typeof createGuildControlServer>[0]>, "observability" | "toolLifecycle">,
  run: (client: Client) => Promise<void>,
) {
  const server = createGuildControlServer({ config: data.config, service: data.service, ...options })
  const client = new Client({ name: "export-adapter", version: "1" }, { versionNegotiation: { mode: "legacy" } })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(serverSide)
    await client.connect(clientSide)
    await run(client)
  } finally {
    await client.close()
    await server.close()
  }
}

test("uncaptured or asynchronous export guards cannot authorize a result or emit injected exceptions", async (context) => {
  const f = fixture(context, true)
  const sample = await f.service.prepareGuildMemberExport(exportArguments)
  let accessorCalls = 0
  const rejected = () => Promise.reject(Error(PRIVATE))
  const thenable = {
    get then() {
      accessorCalls++
      return rejected
    },
  }
  const malformed: unknown[] = [
    null,
    { result: sample.result },
    { ...sample, unrelated: true },
    { ...sample, assertCurrent: 1 },
    {
      result: sample.result,
      get assertCurrent() {
        accessorCalls++
        return sample.assertCurrent
      },
    },
    new Proxy(sample, {
      getPrototypeOf: () => {
        accessorCalls++
        return null
      },
    }),
    {
      ...sample,
      assertCurrent: new Proxy(sample.assertCurrent, {
        apply() {
          accessorCalls++
        },
      }),
    },
    {
      ...sample,
      assertCurrent() {
        throw Error(PRIVATE, { cause: Error(PRIVATE) })
      },
    },
    {
      ...sample,
      assertCurrent: async () => {
        throw Error(PRIVATE)
      },
    },
    {
      ...sample,
      assertCurrent: (async () => {
        throw Error(PRIVATE)
      }).bind(undefined),
    },
    { ...sample, assertCurrent: rejected },
    { ...sample, assertCurrent: () => thenable },
    { ...sample, assertCurrent: () => 1 },
  ]
  await withAdapter(f, {}, async (client) => {
    for (const pair of malformed) {
      f.service.prepareGuildMemberExport = async () => pair as typeof sample
      assertWithheld(await client.callTool({ name: TOOL, arguments: exportArguments }))
    }
    f.service.prepareGuildMemberExport = async () => {
      throw Error(PRIVATE)
    }
    assertWithheld(await client.callTool({ name: TOOL, arguments: exportArguments }))
    let unguardedCalls = 0
    f.service.exportGuildMembers = async () => {
      unguardedCalls++
      return sample.result
    }
    Object.defineProperty(f.service, "prepareGuildMemberExport", { value: undefined, configurable: true })
    assertWithheld(await client.callTool({ name: TOOL, arguments: exportArguments }))
    assert.equal(unguardedCalls, 0)
    Object.defineProperty(f.service, "prepareGuildMemberExport", {
      get() {
        accessorCalls++
        return undefined
      },
    })
    assertWithheld(await client.callTool({ name: TOOL, arguments: exportArguments }))
    await tick()
    assert.equal(accessorCalls, 0)
    assert.equal(f.calls.length, 3)
  })
})

test(
  "an export's private guard survives another call and runs after its own lifecycle settles",
  { timeout: 10000 },
  async (context) => {
    const f = fixture(context, true)
    const held = latch(), release = latch()
    const prepare = f.service.prepareGuildMemberExport.bind(f.service)
    let request = 0, admission = 0, firstAuthorized = true, replacementCalls = 0
    let replaceFirstGuard: (() => void) | undefined
    f.service.prepareGuildMemberExport = async (...args) => {
      const index = ++request
      const original = await prepare(...args)
      const pair = {
        result: original.result,
        assertCurrent() {
          original.assertCurrent()
          if (index === 1 && !firstAuthorized) throw Error(PRIVATE)
        },
      }
      if (index === 1) {
        replaceFirstGuard = () => {
          pair.assertCurrent = () => {
            replacementCalls++
          }
        }
      }
      return pair
    }
    await withAdapter(f, {
      toolLifecycle: {
        async runTool(operation) {
          const index = ++admission
          const value = await operation()
          assert.equal(value, undefined)
          if (index === 1) {
            held.resolve()
            await release.promise
          }
          return value
        },
      },
    }, async (client) => {
      const input = { name: TOOL, arguments: exportArguments }
      const first = client.callTool(input)
      try {
        await held.promise
        assert.ok(replaceFirstGuard)
        replaceFirstGuard()
        firstAuthorized = false
        const other = await client.callTool(input)
        assert.equal(
          (other.structuredContent as unknown as MemberExportResult).artifact?.document.members[0]?.userId,
          MEMBER,
        )
      } finally {
        release.resolve()
      }
      assertWithheld(await first)
      assert.equal(replacementCalls, 0)
      assert.equal(f.calls.length, 6)
    })
  },
)

test("a terminal observer can revoke the live grant and its observation ends just once", async (context) => {
  const f = fixture(context, true)
  const completed: OperationCompletion[] = []
  const observer = new OperationalTelemetry({ config: f.config.observability })
  const start = observer.startTool.bind(observer)
  observer.startTool = (name, parent) => {
    const obs = start(name, parent)
    if (name === TOOL) {
      obs.end = (completion) => {
        completed.push(completion)
        ;(f.config.memberDirectoryGuildIds as Set<string>).clear()
        throw Error(PRIVATE)
      }
    }
    return obs
  }
  await withAdapter(f, { observability: observer }, async (client) => {
    assertWithheld(await client.callTool({ name: TOOL, arguments: exportArguments }))
    assert.deepEqual(completed.map((c) => c.outcome), ["ok"])
  })
})

test("the selected export guard retains its receiver without reading function metadata", async (context) => {
  const f = fixture(context, true)
  const original = await f.service.prepareGuildMemberExport(exportArguments)
  let metadataReads = 0, guardCalls = 0
  const pair = {
    result: original.result,
    assertCurrent() {
      assert.equal(this, pair)
      guardCalls++
      original.assertCurrent()
    },
  }
  for (const key of ["length", "name"]) {
    Object.defineProperty(pair.assertCurrent, key, {
      get() {
        metadataReads++
        return undefined
      },
    })
  }
  f.service.prepareGuildMemberExport = async () => pair
  await withAdapter(f, {}, async (client) => {
    const result = await client.callTool({ name: TOOL, arguments: exportArguments })
    assert.equal(
      (result.structuredContent as unknown as MemberExportResult).artifact?.document.members[0]?.userId,
      MEMBER,
    )
    assert.equal(metadataReads, 0)
    assert.equal(guardCalls, 2)
  })
})

test("protected success requires exactly one registration even if instrumentation skips or repeats the operation", async (context) => {
  const f = fixture(context, true)
  const prepared = await f.service.prepareGuildMemberExport(exportArguments)
  f.service.prepareGuildMemberExport = async () => prepared
  const candidate = { content: [], structuredContent: prepared.result }
  const observer = new OperationalTelemetry({ config: f.config.observability })
  const start = observer.startTool.bind(observer)
  let repeat = false
  observer.startTool = (name, parent) => {
    const observation = start(name, parent)
    if (name === TOOL) {
      observation.run = async <T>(invoke: () => Promise<T>): Promise<T> => {
        if (!repeat) return candidate as T
        const first = await invoke()
        await assert.rejects(invoke())
        return first
      }
    }
    return observation
  }
  await withAdapter(f, { observability: observer }, async (client) => {
    assertWithheld(await client.callTool({ name: TOOL, arguments: exportArguments }))
    repeat = true
    assertWithheld(await client.callTool({ name: TOOL, arguments: exportArguments }))
    assert.equal(f.calls.length, 3)
  })
})

for (const scenario of ["granted", "withdrawn", "skipped", "failed"] as const) {
  test(`guarded export keeps its own result across observation when ${scenario}`, async (context) => {
    const f = fixture(context, true)
    const completions: OperationCompletion[] = []
    const observer = new OperationalTelemetry({ config: f.config.observability })
    const start = observer.startTool.bind(observer)
    const marker = "synthetic-observation-marker"
    const observationResult = {
      isError: true,
      content: [{ type: "text", text: marker }],
      structuredContent: { userId: marker },
    }
    let observedResult = false
    let observedFailure = false
    if (scenario === "failed") {
      f.service.prepareGuildMemberExport = async () => { throw Error(PRIVATE) }
    }
    observer.startTool = (name, parent) => {
      const observation = start(name, parent)
      if (name === TOOL) {
        observation.end = completion => { completions.push(completion) }
        observation.run = async <T>(invoke: () => Promise<T>): Promise<T> => {
          if (scenario !== "skipped") {
            try {
              observedResult = await invoke() !== undefined
            } catch {
              observedFailure = true
            }
          }
          if (scenario === "withdrawn") (f.config.memberDirectoryGuildIds as Set<string>).clear()
          return observationResult as T
        }
      }
      return observation
    }
    await withAdapter(f, { observability: observer }, async (client) => {
      const response = await client.callTool({ name: TOOL, arguments: exportArguments })
      assert.doesNotMatch(JSON.stringify(response), new RegExp(marker))
      if (scenario === "granted") {
        assert.equal((response.structuredContent as unknown as MemberExportResult).artifact?.document.members[0]?.userId, MEMBER)
      } else {
        assertWithheld(response)
      }
      assert.deepEqual(completions.map(completion => completion.outcome), [scenario === "granted" ? "ok" : "error"])
      assert.equal(observedResult, false)
      assert.equal(observedFailure, scenario === "failed")
      assert.equal(f.calls.length, scenario === "granted" || scenario === "withdrawn" ? 3 : 0)
    })
  })
}
