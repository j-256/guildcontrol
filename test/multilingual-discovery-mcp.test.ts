import assert from "node:assert/strict"
import { PassThrough } from "node:stream"
import test, { type TestContext } from "node:test"
import { Client, ReadBuffer, serializeMessage, type JSONRPCMessage, type Tool, type Transport } from "@modelcontextprotocol/client"
import { MCP_TOOLSET_NAMES } from "../src/constants.js"
import { ScopePolicy } from "../src/policy.js"
import { runGuildControlServer } from "../src/mcp.js"
import { loadFixtureConfig, type FixtureConfigOverrides } from "./config-fixture.js"

const TOKEN = "INDEPENDENT_MCP_SECRET_CANARY_000000000000"
const DISCOVERY = "discover_discord_tools"
const INITIAL_TOOLS = [DISCOVERY, "search_guildcontrol_docs"]

type Discovery = { matches: Array<{ name: string; risk: string; toolset: string; role?: string; review?: string; administrationPlans?: string[]; companions?: Record<string, string[]>; annotations?: Record<string, unknown>; inputSchema?: Record<string, unknown> }>; newlyEnabledToolNames: string[]; totalMatches: number; refreshToolsList: boolean; queryEvidence?: Record<string, unknown> }

function stdioTransport(input: PassThrough, output: PassThrough): Transport {
  const buffer = new ReadBuffer()
  let closed = false
  const transport: Transport = {
    async start() { output.on("data", onData); output.on("error", onError) },
    async send(message: JSONRPCMessage) { assert.equal(closed, false); input.write(serializeMessage(message)) },
    async close() { if (closed) return; closed = true; output.off("data", onData); output.off("error", onError); input.end(); buffer.clear(); transport.onclose?.() },
  }
  function onError(error: Error) { transport.onerror?.(error) }
  function onData(chunk: Buffer) {
    try { buffer.append(chunk); for (;;) { const message = buffer.readMessage(); if (message === null) break; transport.onmessage?.(message) } }
    catch (error) { onError(error instanceof Error ? error : new Error("Invalid test stdio frame")) }
  }
  return transport
}

const scopes = new WeakMap<TestContext, { globalCalls: number; serviceCalls: number; cleanup: Array<() => Promise<void>> }>()

async function fixture(context: TestContext, overrides: FixtureConfigOverrides = {}) {
  let scope = scopes.get(context)
  if (!scope) {
    scope = { globalCalls: 0, serviceCalls: 0, cleanup: [] }
    scopes.set(context, scope)
    const captured = scope, originalFetch = globalThis.fetch
    globalThis.fetch = async () => { captured.globalCalls++; throw new Error("Forbidden global provider request") }
    context.after(async () => {
      try { for (const cleanup of [...captured.cleanup].reverse()) await cleanup() }
      finally { globalThis.fetch = originalFetch }
      assert.equal(captured.globalCalls, 0); assert.equal(captured.serviceCalls, 0)
    })
  }
  const captured = scope
  const input = new PassThrough(), output = new PassThrough()
  let diagnostics = ""
  const config = loadFixtureConfig({ token: TOKEN, tools: { surface: "progressive", toolsets: ["deletion", "messages"], ...overrides.tools }, ...overrides })
  const service = new Proxy(Object.create(null) as NonNullable<NonNullable<Parameters<typeof runGuildControlServer>[0]>["service"]>, {
    get(_target, key) {
      if (key === "describePolicy") return () => new ScopePolicy(config).describe()
      return () => { captured.serviceCalls++; throw new Error("Discovery contacted provider service") }
    },
  })
  const handle = runGuildControlServer({
    config,
    environment: { DISCORD_BOT_TOKEN: TOKEN }, service,
    requestStateKey: new Uint8Array(32).fill(7), stdin: input, stdout: output,
    stderr: { write(chunk: string | Uint8Array) { diagnostics += String(chunk); return true } },
  })
  const notifications: Tool[][] = []
  let resolveNotification: (() => void) | undefined
  const notification = new Promise<void>(resolve => { resolveNotification = resolve })
  const client = new Client({ name: "independent-multilingual-discovery", version: "1.0.0" }, {
    capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } },
    listChanged: { tools: { debounceMs: 0, onChanged(error, tools) { assert.ifError(error); notifications.push(tools ?? []); resolveNotification?.() } } },
  })
  captured.cleanup.push(async () => {
    try { await client.close() } finally { await handle.close() }
    assert.equal(diagnostics.includes(TOKEN), false)
  })
  try { await client.connect(stdioTransport(input, output)) }
  catch (error) { throw new Error(`MCP test connection failed: ${diagnostics}`, { cause: error }) }
  async function discover(arguments_: Record<string, unknown>): Promise<Discovery> {
    const result = await client.callTool({ name: DISCOVERY, arguments: arguments_ })
    assert.notEqual(result.isError, true, JSON.stringify(result)); assert.ok(result.structuredContent)
    return result.structuredContent as unknown as Discovery
  }
  async function waitForNotification() {
    let timer: NodeJS.Timeout | undefined
    try { await Promise.race([notification, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Missing tools/list_changed notification")), 3000) })]) }
    finally { if (timer) clearTimeout(timer) }
  }
  return { client, discover, notifications, waitForNotification }
}

function evidence(result: Discovery, mode: string, lexicons: string[]) {
  const value = result.queryEvidence
  assert.ok(value)
  assert.deepEqual(Object.keys(value).sort(), ["lexicons", "literalTermCount", "matchedAliasCount", "mode", "unknownScriptUnits", "version"])
  assert.equal(value.version, "guildcontrol-mcp-discovery-query.v1")
  assert.equal(value.mode, mode); assert.deepEqual(value.lexicons, lexicons)
  for (const field of ["matchedAliasCount", "literalTermCount", "unknownScriptUnits"]) assert.ok(Number.isSafeInteger(value[field]) && (value[field] as number) >= 0)
  return value
}

test("multilingual MCP translated destructive discovery refreshes canonical schemas and configured companions", async context => {
  const full = await fixture(context, { tools: { surface: "full", toolsets: ["deletion"] } })
  const canonical = (await full.client.listTools()).tools
  const progressive = await fixture(context, { tools: { surface: "progressive", toolsets: ["deletion"] } })
  assert.deepEqual((await progressive.client.listTools()).tools.map(tool => tool.name), INITIAL_TOOLS)
  const result = await progressive.discover({ query: "eliminar mensajes", risk: "destructive", toolset: "deletion", limit: 1, detail: "full" })
  assert.deepEqual(result.matches.map(match => match.name), ["delete_messages"])
  assert.equal(result.matches[0]?.risk, "destructive")
  assert.deepEqual(result.newlyEnabledToolNames, ["delete_messages", "plan_message_deletion"])
  assert.equal(result.refreshToolsList, true)
  const proof = evidence(result, "curated-aliases", ["es"])
  assert.equal(proof.matchedAliasCount, 2); assert.equal(proof.literalTermCount, 0); assert.equal(proof.unknownScriptUnits, 0)
  await progressive.waitForNotification()
  const refreshed = (await progressive.client.listTools()).tools
  assert.deepEqual(refreshed.map(tool => tool.name), ["plan_message_deletion", "delete_messages", ...INITIAL_TOOLS])
  assert.ok(progressive.notifications.length > 0)
  for (const name of ["delete_messages", "plan_message_deletion"]) assert.deepEqual(refreshed.find(tool => tool.name === name), canonical.find(tool => tool.name === name))
  const deleted = refreshed.find(tool => tool.name === "delete_messages")
  assert.equal(deleted?.annotations?.destructiveHint, true)
  assert.equal(deleted?.annotations?.readOnlyHint, false)
  assert.equal(refreshed.find(tool => tool.name === "plan_message_deletion")?.annotations?.readOnlyHint, true)
  assert.deepEqual(result.matches[0]?.inputSchema, deleted?.inputSchema)
  assert.deepEqual(result.matches[0]?.annotations, deleted?.annotations)
})

test("multilingual MCP unknown Han Cyrillic and punctuation cannot browse or activate filtered tools", async context => {
  const { client, discover, notifications } = await fixture(context)
  for (const query of ["龘靐齉", "неизвестное", "!!!??"]) {
    const result = await discover({ query, risk: "destructive", toolset: "deletion" })
    assert.deepEqual(result.matches, [], query); assert.equal(result.totalMatches, 0)
    assert.deepEqual(result.newlyEnabledToolNames, []); assert.equal(result.refreshToolsList, false)
    const proof = evidence(result, "unrecognized", [])
    assert.equal(proof.matchedAliasCount, 0); assert.equal(proof.literalTermCount, 0)
    assert.equal((proof.unknownScriptUnits as number) > 0, query !== "!!!??")
    assert.equal(JSON.stringify(result.queryEvidence).includes(query), false)
  }
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), INITIAL_TOOLS)
  assert.equal(notifications.length, 0)
})

test("multilingual MCP legacy exact ASCII keeps exact lookup and omits query evidence", async context => {
  const { client, discover } = await fixture(context)
  const result = await discover({ query: "get_message", detail: "full", limit: 5 })
  assert.deepEqual(result.matches.map(match => match.name), ["get_message"])
  assert.equal(Object.hasOwn(result, "queryEvidence"), false)
  assert.deepEqual(result.newlyEnabledToolNames, ["get_message"])
  assert.equal(result.matches[0]?.annotations?.readOnlyHint, true)
  const canonical = (await client.listTools()).tools.find(tool => tool.name === "get_message")
  assert.deepEqual(result.matches[0]?.inputSchema, canonical?.inputSchema)
  const english = await discover({ query: "delete messages", risk: "destructive", toolset: "deletion", limit: 1 })
  assert.deepEqual(english.matches.map(match => match.name), ["delete_messages"])
  assert.equal(Object.hasOwn(english, "queryEvidence"), false)
})

test("multilingual MCP redacted supplied query remains empty intent while omitted query can browse", async context => {
  const { client, discover } = await fixture(context, { tools: { surface: "progressive", toolsets: ["deletion"] } })
  const result = await discover({ query: TOKEN, risk: "destructive", toolset: "deletion" })
  assert.deepEqual(result.matches, []); assert.equal(result.totalMatches, 0)
  assert.deepEqual(result.newlyEnabledToolNames, []); assert.equal(result.refreshToolsList, false)
  assert.equal(JSON.stringify(result).includes(TOKEN), false)
  const proof = evidence(result, "unrecognized", [])
  assert.equal(proof.matchedAliasCount, 0); assert.equal(proof.literalTermCount, 0); assert.equal(proof.unknownScriptUnits, 0)
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), INITIAL_TOOLS)
  const browse = await discover({ risk: "destructive", toolset: "deletion", limit: 1 })
  assert.deepEqual(browse.matches.map(match => match.name), ["delete_messages"])
  assert.deepEqual(browse.newlyEnabledToolNames, ["delete_messages", "plan_message_deletion"])
  assert.equal(Object.hasOwn(browse, "queryEvidence"), false)
})

test("multilingual MCP configured toolsets and direct risk filters never borrow foreign workflows", async context => {
  const { client, discover } = await fixture(context, { tools: { surface: "progressive", toolsets: ["messages"] } })
  const absent = await discover({ query: "eliminar mensajes", risk: "destructive", toolset: "deletion" })
  assert.deepEqual(absent.matches, []); assert.deepEqual(absent.newlyEnabledToolNames, [])
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), INITIAL_TOOLS)
})

test("multilingual MCP curated read intent narrows direct matches without granting mutation authority", async context => {
  const { client, discover } = await fixture(context)
  const filtered = await discover({ query: "leer mensajes recientes", risk: "destructive", limit: 5 })
  assert.deepEqual(filtered.matches, []); assert.deepEqual(filtered.newlyEnabledToolNames, [])
  const read = await discover({ query: "leer mensajes recientes", toolset: "messages", detail: "full", limit: 1 })
  assert.deepEqual(read.matches.map(match => match.name), ["read_messages"])
  assert.equal(read.matches[0]?.annotations?.readOnlyHint, true)
  assert.deepEqual(evidence(read, "curated-aliases", ["es"]), {
    version: "guildcontrol-mcp-discovery-query.v1", mode: "curated-aliases", lexicons: ["es"], matchedAliasCount: 3, literalTermCount: 0, unknownScriptUnits: 0,
  })
  const negative = await discover({ query: "no eliminar mensajes", risk: "destructive" })
  assert.deepEqual(negative.matches, []); assert.deepEqual(negative.newlyEnabledToolNames, [])
  evidence(negative, "unrecognized", ["es"])
  const names = (await client.listTools()).tools.map(tool => tool.name)
  assert.equal(names.includes("delete_messages"), false)
  assert.equal(names.includes("plan_message_deletion"), false)
})

test("multilingual MCP query evidence contains fixed lexical provenance rather than supplied unknown text", async context => {
  const { discover } = await fixture(context)
  const result = await discover({ query: "eliminar dormouse mensajes", risk: "destructive", toolset: "deletion", limit: 1 })
  assert.deepEqual(evidence(result, "curated-aliases", ["es"]), {
    version: "guildcontrol-mcp-discovery-query.v1", mode: "curated-aliases", lexicons: ["es"], matchedAliasCount: 2, literalTermCount: 1, unknownScriptUnits: 0,
  })
  assert.equal(JSON.stringify(result.queryEvidence).includes("dormouse"), false)
  assert.equal(JSON.stringify(result.queryEvidence).includes("eliminar"), false)
})

test("multilingual MCP query character bound admits 200 and refuses 201 without extra activation", async context => {
  const { client, discover } = await fixture(context, { tools: { surface: "progressive", toolsets: ["messages"] } })
  const query = "get_message".padEnd(200, " ")
  const accepted = await discover({ query })
  assert.deepEqual(accepted.matches.map(match => match.name), ["get_message"])
  const before = (await client.listTools()).tools.map(tool => tool.name)
  const result = await client.callTool({ name: DISCOVERY, arguments: { query: query + " " } })
  assert.equal(result.isError, true)
  assert.equal(Object.hasOwn(result.structuredContent ?? {}, "matches"), false)
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), before)
})

test("multilingual MCP full discovery over output budget is withheld whole without truncated match cards", async context => {
  const complete = await fixture(context, { tools: { surface: "progressive", toolsets: ["guild-blueprints"] } })
  const control = await complete.client.callTool({ name: DISCOVERY, arguments: { detail: "full", limit: 8, toolset: "guild-blueprints" } })
  assert.notEqual(control.isError, true)
  assert.ok(Buffer.byteLength(JSON.stringify(control), "utf8") > 65536)
  assert.ok((control.structuredContent as unknown as Discovery).matches.length > 0)
  const { client } = await fixture(context, { tools: { surface: "progressive", toolsets: ["guild-blueprints", "application-commands", "channel-creation", "deletion"] }, limits: { mcpReadResponseMaxBytes: 65536 } })
  const result = await client.callTool({ name: DISCOVERY, arguments: { detail: "full", limit: 8, toolset: "guild-blueprints" } })
  assert.equal(result.isError, true)
  assert.ok(result.structuredContent, JSON.stringify(result))
  const payload = result.structuredContent as Record<string, unknown>
  assert.equal(payload.status, "response-too-large")
  assert.equal((payload.error as Record<string, unknown>).code, "MCP_READ_RESPONSE_TOO_LARGE")
  for (const key of ["matches", "queryEvidence", "newlyEnabledToolNames", "totalMatches"]) assert.equal(Object.hasOwn(payload, key), false)
  assert.equal(JSON.stringify(result).includes('"inputSchema"'), false)
})

test("multilingual MCP audit-log phrases find the exact audit-entry readers within the complete configured catalog", async context => {
  const { discover } = await fixture(context, { tools: { surface: "full", toolsets: MCP_TOOLSET_NAMES } })
  const queries = [
    "Read the audit log for this guild",
    "máy chủ: đọc nhật ký kiểm toán",
    "서버 감사 로그 읽기",
    "ギルド 監査ログ 読む",
    "伺服器 讀取審計日誌",
    "servidor: leer registro de auditoría",
    "serveur: lire journal d'audit",
    "Server: Auditprotokoll lesen",
    "servidor: ler registro de auditoria",
  ]
  for (const query of queries) {
    const result = await discover({ query, limit: 5 })
    const names = result.matches.map(match => match.name)
    assert.ok(names.includes("list_guild_audit_entries") || names.includes("get_guild_audit_entry"), `${query}: ${names.join(", ")}`)
    assert.deepEqual(result.newlyEnabledToolNames, [])
  }
})

test("multilingual MCP keeps topical search eligible without erasing the translated topic", async context => {
  const { discover } = await fixture(context, { tools: { surface: "full", toolsets: MCP_TOOLSET_NAMES } })
  const result = await discover({ query: "vui lòng tìm kiếm tin nhắn giải đấu trong kênh", limit: 5, detail: "full" })
  assert.ok(result.matches.some(match => match.name === "search_messages" || match.name === "read_messages"))
  assert.ok(result.matches.every(match => match.annotations?.readOnlyHint === true))
  assert.deepEqual(evidence(result, "curated-aliases", ["vi"]), {
    version: "guildcontrol-mcp-discovery-query.v1", mode: "curated-aliases", lexicons: ["vi"], matchedAliasCount: 3, literalTermCount: 1, unknownScriptUnits: 0,
  })
  assert.deepEqual(result.newlyEnabledToolNames, [])
})

test("multilingual MCP finds reviewed blueprint candidates for bounded foreign construction phrases", async context => {
  const { discover } = await fixture(context, { tools: { surface: "full", toolsets: MCP_TOOLSET_NAMES } })
  for (const query of ["vui lòng dựng máy chủ gaming có kênh thoại và kiểm duyệt", "Bitte baue einen Server zum Spielen"]) {
    const result = await discover({ query, limit: 5 })
    assert.ok(result.matches.some(match => match.name === "execute_guild_blueprint" || match.name === "plan_guild_blueprint"), `${query}: ${result.matches.map(match => match.name).join(', ')}`)
    assert.deepEqual(result.newlyEnabledToolNames, [])
  }
  const limited = await fixture(context, { tools: { surface: "progressive", toolsets: ["messages"] } })
  const result = await limited.discover({ query: "baue einen Server", toolset: "guild-blueprints" })
  assert.deepEqual(result.matches, [])
  assert.deepEqual(result.newlyEnabledToolNames, [])
  const negative = await discover({ query: "nicht baue einen Server" })
  assert.deepEqual(negative.matches, [])
})

test("focused MCP discovery ranks workflows and advertises only the exact selection", async context => {
  const toolsets = ["deletion", "messages", "onboarding", "webhooks"] as const
  const focused = await fixture(context, { tools: { surface: "focused", toolsets: [...toolsets] } })
  const full = await fixture(context, { tools: { surface: "full", toolsets: [...toolsets] } })
  const list = async () => (await focused.client.listTools(undefined, { cacheMode: "refresh" })).tools
  const canonical = (await full.client.listTools()).tools
  assert.deepEqual((await list()).map(tool => tool.name), INITIAL_TOOLS)

  const search = await focused.discover({ query: "delete messages", toolset: "deletion" })
  assert.deepEqual(search.matches.map(match => match.name), ["delete_messages"])
  assert.equal(search.matches[0]?.inputSchema, undefined)
  assert.equal(search.matches[0]?.role, "execute")
  assert.equal(search.matches[0]?.review, "signed-interactive-review")
  assert.deepEqual(search.matches[0]?.companions, { plan: ["plan_message_deletion"], execute: [], verify: [] })
  assert.equal(search.refreshToolsList, false)
  assert.deepEqual((await list()).map(tool => tool.name), INITIAL_TOOLS)

  for (const [query, name] of [
    ["plan_message_deletion", "plan_message_deletion"],
    ["execute_message_deletion", "delete_messages"],
    ["plan_guild_onboarding_change", "plan_onboarding_change"],
    ["execute_guild_onboarding_change", "execute_onboarding_change"],
  ] as const) {
    const selection = await focused.discover({ query })
    assert.deepEqual(selection.newlyEnabledToolNames, [name])
    if (name.startsWith("plan_")) {
      assert.equal(selection.matches[0]?.role, "plan")
      assert.equal(selection.matches[0]?.review, "none")
    }
    assert.equal(selection.refreshToolsList, true)
    const advertised = await list()
    assert.deepEqual(advertised.map(tool => tool.name), [name, ...INITIAL_TOOLS])
    assert.deepEqual(advertised[0], canonical.find(tool => tool.name === name))
  }
  await focused.waitForNotification()

  for (const input of [
    { query: "execute_message_deletion", risk: "external-read" },
    { query: "plan_message_deletion", toolset: "messages" },
    { query: "execute_role_deletion" },
  ]) {
    const miss = await focused.discover(input)
    assert.deepEqual(miss.matches, [])
    assert.equal(miss.refreshToolsList, false)
  }
  assert.deepEqual((await list()).map(tool => tool.name), ["execute_onboarding_change", ...INITIAL_TOOLS])
  await assert.rejects(focused.client.callTool({ name: "delete_messages", arguments: {} }), /disabled/i)
})

test("focused MCP discovery distinguishes webhook and member outcomes", async context => {
  const focused = await fixture(context, { tools: { surface: "focused", toolsets: ["connector", "deletion", "webhooks", "members", "messages", "interactions"] } })
  for (const [query, expected] of [
    ["create an incoming webhook", "execute_webhook_creation"],
    ["rename a webhook", "execute_webhook_change"],
    ["send an embed with a webhook", "execute_webhook_composition"],
    ["delete a webhook message", "execute_webhook_message_deletion"],
    ["search members by username prefix", "query_guild_members"],
    ["browse a page of guild members", "query_guild_members"],
    ["export members to JSON with role IDs", "export_guild_members"],
    ["add one reaction to a message", "add_reactions"],
    ["add multiple reactions to a message", "add_reactions"],
    ["delete messages", "delete_messages"],
    ["execute the message deletion plan", "delete_messages"],
    ["summarize recent channel messages", "read_messages"],
    ["verify the bot identity", "get_connector_status"],
    ["plan to rename a webhook", "plan_webhook_change"],
    ["preview the webhook rename", "plan_webhook_change"],
    ["review webhook composition", "plan_webhook_composition"],
    ["verify webhook thread publication", "verify_webhook_thread_publication"],
  ] as const) {
    const result = await focused.discover({ query, limit: 1 })
    assert.equal(result.matches[0]?.name, expected, query)
    assert.equal(result.refreshToolsList, false, query)
  }
  const administration = await focused.discover({ query: "preview the webhook rename", limit: 1 })
  assert.deepEqual(administration.matches[0]?.administrationPlans, ["plan_webhook_creation", "plan_webhook_change"])
  const publishing = await focused.discover({ query: "review webhook composition", limit: 1 })
  assert.equal(publishing.matches[0]?.administrationPlans, undefined)
  for (const [oldName, replacement] of [
    ["add_reaction", "add_reactions"], ["search_guild_members", "query_guild_members"],
  ]) {
    const selected = await focused.discover({ query: oldName })
    assert.equal(selected.matches[0]?.name, replacement)
    const advertised = await focused.client.listTools(undefined, { cacheMode: "refresh" })
    assert.ok(advertised.tools.some(tool => tool.name === replacement))
    assert.ok(!advertised.tools.some(tool => tool.name === oldName))
  }
  const noVerifier = await focused.discover({ query: "verify message deletion" })
  assert.deepEqual(noVerifier.matches, [])
})

test("focused discovery distinguishes actions and resource scopes across all toolsets", async context => {
  const focused = await fixture(context, { tools: { surface: "focused", toolsets: [...MCP_TOOLSET_NAMES] } })
  for (const [query, expected] of [
    ["preview deleting these messages", "plan_message_deletion"],
    ["put this channel into another category", "execute_channel_order"],
    ["move the channel and sync destination permissions", "execute_channel_move_sync"],
    ["sync this channel with its parent permissions", "execute_channel_permission_sync"],
    ["post a message to a channel", "send_message"],
    ["give a server member a role", "execute_member_role_change"],
    ["assign a role to members in bulk", "execute_bulk_member_role_change"],
    ["give that post a thumbs-up", "add_reactions"],
    ["who gave this message a thumbs up", "list_reaction_users"],
    ["count the thumbs up reactions on this message", "list_message_reactions"],
    ["remove my thumbs up from this message", "remove_own_reaction"],
    ["remove my reaction from the message", "remove_own_reaction"],
    ["put a thumbs up on this message", "add_reactions"],
    ["react to a message with several emoji", "add_reactions"],
    ["list reactions on a message", "list_message_reactions"],
    ["create a webhook for this channel", "execute_webhook_creation"],
    ["list all incoming webhooks in the channel", "list_channel_webhooks"],
    ["which stickers belong to our guild", "list_guild_expressions"],
    ["list channel webhooks", "list_channel_webhooks"],
    ["list the stickers in this server", "list_guild_expressions"],
    ["list sticker packs", "list_sticker_packs"],
    ["look up a custom emoji by ID in this guild", "get_guild_expression"],
    ["get an application emoji by ID", "get_application_emoji"],
  ] as const) {
    await context.test(query, async () => {
      const result = await focused.discover({ query, limit: 1 })
      assert.equal(result.matches[0]?.name, expected)
      assert.equal(result.refreshToolsList, false)
    })
  }
})

test("focused discovery separates message reads, emoji ownership, and webhook thread workflows", async context => {
  const focused = await fixture(context, { tools: { surface: "focused", toolsets: [...MCP_TOOLSET_NAMES] } })
  for (const [query, expected] of [
    ["get the replies after my last cursor for this message", "list_message_replies"],
    ["change the name of an existing webhook", "execute_webhook_change"],
    ["post an embed through an existing webhook", "execute_webhook_composition"],
    ["remove a message sent by a webhook", "execute_webhook_message_deletion"],
    ["show the latest messages in this channel", "read_messages"],
    ["fetch one message by ID", "get_message"],
    ["show new messages across channels since my last cursor", "catch_up_messages"],
    ["show the direct replies to this message", "list_message_replies"],
    ["list the custom emoji in this guild", "list_guild_expressions"],
    ["get a guild emoji by ID", "get_guild_expression"],
    ["list emoji owned by this application", "list_application_emojis"],
    ["get an application emoji by ID", "get_application_emoji"],
    ["publish a webhook message to an existing thread", "execute_webhook_thread_publication"],
    ["edit a webhook message in a thread", "execute_webhook_thread_message_change"],
    ["preview deleting a webhook message in a thread", "plan_webhook_thread_message_change"],
    ["verify a prior webhook thread publication", "verify_webhook_thread_publication"],
    ["verify that a webhook message in a thread was deleted", "verify_webhook_thread_message_change"],
  ] as const) {
    await context.test(query, async () => {
      const result = await focused.discover({ query, limit: 1 })
      assert.equal(result.matches[0]?.name, expected)
      assert.equal(result.refreshToolsList, false)
    })
  }
})

test("focused discovery keeps distinct workflow reads individually searchable", async context => {
  const focused = await fixture(context, { tools: { surface: "focused", toolsets: ["direct-messages"] } })
  const result = await focused.discover({ toolset: "direct-messages", risk: "external-read" })
  assert.ok(result.matches.some(({ name }) => name === "get_direct_message"))
  assert.ok(result.matches.some(({ name }) => name === "list_direct_messages"))
  assert.equal(result.refreshToolsList, false)
})
