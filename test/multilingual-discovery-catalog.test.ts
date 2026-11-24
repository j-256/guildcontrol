import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import test, { after, before } from "node:test"

import type { RegisteredTool, ToolAnnotations } from "@modelcontextprotocol/server"

import { CONNECTOR_LIMITS } from "../src/constants.js"
import {
  createDiscordToolDiscoveryCatalog,
  discoverDiscordTools,
  discoverDiscordToolsInputSchema,
  type CanonicalMcpToolName,
  type DiscordToolDiscoveryCatalog,
  type DiscoverDiscordToolsInput,
  type TrackedMcpTool,
} from "../src/mcp-tool-catalog.js"

const priorFetch = globalThis.fetch
let globalRequests = 0
before(() => { globalThis.fetch = async () => { globalRequests++; throw new Error("Discovery must remain local") } })
after(() => { globalThis.fetch = priorFetch; assert.equal(globalRequests, 0) })

const READ = Object.freeze({ destructiveHint: false, idempotentHint: true, openWorldHint: true, readOnlyHint: true })
const WRITE = Object.freeze({ destructiveHint: false, idempotentHint: false, openWorldHint: true, readOnlyHint: false })
const DESTRUCTIVE = Object.freeze({ destructiveHint: true, idempotentHint: false, openWorldHint: true, readOnlyHint: false })
const LEXICONS = Object.freeze(["de", "es", "fr", "ja", "ko", "pt", "vi", "zh"])
const EVIDENCE_KEYS = Object.freeze(["lexicons", "literalTermCount", "matchedAliasCount", "mode", "unknownScriptUnits", "version"])
const QUERY_VERSION = "guildcontrol-mcp-discovery-query.v1"
const GOLDEN_QUERIES = Object.freeze(["read_messages", "READ_MESSAGES", "ＲＥＡＤ＿ＭＥＳＳＡＧＥＳ", "roles", "rôles", "ro\u0302les", "summarize recent channel messages", "delete a message", "reorder roles"])
const LEGACY_GOLDENS: Readonly<Record<string, string>> = {"read_messages":"d018bba556ab86e76bd6084b4ed84c46cf3deaec35e557760f26e3f4044bc8e9","READ_MESSAGES":"d018bba556ab86e76bd6084b4ed84c46cf3deaec35e557760f26e3f4044bc8e9","ＲＥＡＤ＿ＭＥＳＳＡＧＥＳ":"d018bba556ab86e76bd6084b4ed84c46cf3deaec35e557760f26e3f4044bc8e9","roles":"2bccee52c5820cfa5bf3417aeab04778846534de791dd0cfd8a6d0d44c8aec9f","rôles":"2bccee52c5820cfa5bf3417aeab04778846534de791dd0cfd8a6d0d44c8aec9f","rôles":"2bccee52c5820cfa5bf3417aeab04778846534de791dd0cfd8a6d0d44c8aec9f","summarize recent channel messages":"a9503505876cc5208b64ecca62b6874d5e54a4e9e01d5745f55b801bde2589ac","delete a message":"3d47a0462efedf02cfec2eaab24107e86c466eff9536dd188c908ba0f50fc5f0","reorder roles":"6f09361a91151ab3732356415fff947571400de409630ab5bcebc04f5ee44832"}

interface ToolDefinition { name: CanonicalMcpToolName; title: string; annotations?: ToolAnnotations }
const DEFINITIONS: readonly ToolDefinition[] = [
  { name: "read_messages", title: "Read recent channel messages" },
  { name: "search_messages", title: "Search channel messages" },
  { name: "list_roles", title: "Read and list guild roles" },
  { name: "list_scheduled_events", title: "List scheduled guild events" },
  { name: "list_guild_audit_entries", title: "Read guild audit log entries" },
  { name: "plan_message_deletion", title: "Plan exact message deletion" },
  { name: "delete_messages", title: "Delete exact messages", annotations: DESTRUCTIVE },
  { name: "plan_channel_deletion", title: "Plan exact channel deletion" },
  { name: "execute_channel_deletion", title: "Delete exact channels", annotations: DESTRUCTIVE },
  { name: "plan_channel_creation", title: "Plan channel creation" },
  { name: "execute_channel_creation", title: "Create exact channels", annotations: WRITE },
  { name: "plan_member_role_change", title: "Read role evidence for member role assignment" },
  { name: "execute_member_role_change", title: "Read role evidence and assign member roles", annotations: DESTRUCTIVE },
  { name: "plan_scheduled_event_change", title: "Plan scheduled event creation" },
  { name: "execute_scheduled_event_change", title: "Create scheduled guild events", annotations: DESTRUCTIVE },
  { name: "plan_role_order", title: "Plan role ordering" },
  { name: "execute_role_order", title: "Execute role ordering", annotations: DESTRUCTIVE },
]

function fixture(surface: "full" | "progressive" = "full", selected: readonly CanonicalMcpToolName[] = DEFINITIONS.map(row => row.name)) {
  const states = new Map<CanonicalMcpToolName, { enabled: boolean; enableCalls: number }>()
  const tools = DEFINITIONS.filter(row => selected.includes(row.name)).map((row): TrackedMcpTool => {
    const state = { enabled: true, enableCalls: 0 }
    states.set(row.name, state)
    const handle = {
      annotations: row.annotations ?? READ,
      description: row.title,
      title: row.title,
      get enabled() { return state.enabled },
      enable() { state.enabled = true; state.enableCalls++ },
      disable() { state.enabled = false },
    } as unknown as RegisteredTool
    return { name: row.name, handle, inputSchema: { additionalProperties: false, properties: { exactTarget: { type: "string" } }, type: "object" } }
  })
  return { catalog: createDiscordToolDiscoveryCatalog(tools, surface), states, tools }
}

function discover(catalog: DiscordToolDiscoveryCatalog, query: string | undefined, options: Partial<DiscoverDiscordToolsInput> = {}) {
  return discoverDiscordTools({ detail: "compact", limit: CONNECTOR_LIMITS.toolDiscoveryMatches, ...(query === undefined ? {} : { query }), ...options }, catalog)
}
function evidence(result: unknown) {
  assert.ok(result && typeof result === "object" && Object.hasOwn(result, "queryEvidence"))
  assert.equal(Object.hasOwn(result, "queryLanguage"), false)
  assert.equal(Object.hasOwn(result, "query_language"), false)
  const value = (result as { queryEvidence: Record<string, unknown> }).queryEvidence
  assert.deepEqual(Object.keys(value).sort(), EVIDENCE_KEYS)
  assert.equal(value.version, QUERY_VERSION)
  assert.ok(value.mode === "curated-aliases" || value.mode === "unrecognized")
  assert.ok(Array.isArray(value.lexicons))
  const lexicons = value.lexicons as string[]
  assert.deepEqual(lexicons, [...new Set(lexicons)].sort())
  assert.ok(lexicons.every(code => LEXICONS.includes(code)))
  for (const key of ["matchedAliasCount", "literalTermCount", "unknownScriptUnits"]) {
    assert.equal(typeof value[key], "number")
    assert.ok(Number.isSafeInteger(value[key]) && (value[key] as number) >= 0 && (value[key] as number) <= CONNECTOR_LIMITS.toolDiscoveryQueryCharacters)
  }
  return value
}
function digest(value: unknown): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex") }

const READ_CASES = Object.freeze([
  ["vi", "đọc tin nhắn gần đây"],
  ["ko", "최근 메시지 읽기"],
  ["ja", "最近のメッセージを読む"],
  ["zh", "读取最近频道消息"],
  ["es", "leer mensajes recientes"],
  ["fr", "lire les messages récents"],
  ["de", "bitte neueste nachrichten lesen"],
  ["pt", "por favor ler mensagens recentes"],
] as const)

test("multilingual catalog preserves complete English exact accent and width golden outputs", () => {
  for (const query of GOLDEN_QUERIES) {
    const result = discover(fixture().catalog, query)
    assert.equal(digest(result), LEGACY_GOLDENS[query], query)
    assert.equal(Object.hasOwn(result, "queryEvidence"), false)
  }
})

test("multilingual catalog finds recent messages in every selected foreign lexicon with bounded evidence", () => {
  for (const [code, query] of READ_CASES) {
    const f = fixture(), result = discover(f.catalog, query)
    assert.equal(result.matches[0]?.name, "read_messages", query)
    assert.ok(result.matches.every(row => f.tools.find(tool => tool.name === row.name)!.handle.annotations!.readOnlyHint === true))
    const view = evidence(result)
    assert.equal(view.mode, "curated-aliases")
    assert.ok((view.lexicons as string[]).includes(code))
    assert.ok((view.matchedAliasCount as number) > 0)
    assert.equal(view.unknownScriptUnits, 0)
    assert.equal(JSON.stringify(view).includes(query), false)
  }
})

test("multilingual catalog routes representative list search assign create delete and audit outcomes", () => {
  const cases: ReadonlyArray<readonly [string, CanonicalMcpToolName]> = [
    ["liệt kê vai trò", "list_roles"],
    ["역할 목록", "list_roles"],
    ["ロール一覧", "list_roles"],
    ["列出角色", "list_roles"],
    ["eliminar mensajes", "delete_messages"],
    ["supprimer messages", "delete_messages"],
    ["nachrichten löschen", "delete_messages"],
    ["apagar mensagens", "delete_messages"],
    ["tìm kiếm tin nhắn", "search_messages"],
    ["gán vai trò thành viên", "execute_member_role_change"],
    ["crear canal", "execute_channel_creation"],
    ["criar evento", "execute_scheduled_event_change"],
    ["lire journal d'audit", "list_guild_audit_entries"],
  ]
  for (const [query, expected] of cases) {
    const result = discover(fixture().catalog, query)
    assert.equal(result.matches[0]?.name, expected, query)
    assert.equal(evidence(result).mode, "curated-aliases")
  }
})

test("multilingual catalog handles mixed decomposed fullwidth and traditional reviewed forms", () => {
  for (const query of ["đọc messages", "メッセージ read", "读取消息", "讀取訊息", "ｌｅｅｒ mensajes", "đo\u0323c tin nhắn", "最近のメッセージを読んでください", "최근 메시지 읽기".normalize("NFD"), "最近のメッセージを読む".normalize("NFD"), "ﾒｯｾｰｼﾞを読む"]) {
    const result = discover(fixture().catalog, query)
    assert.equal(result.matches[0]?.name, "read_messages", query)
    assert.equal(evidence(result).mode, "curated-aliases")
  }
})

test("multilingual catalog unknown supplied and redaction-empty queries never browse or activate", () => {
  for (const query of ["龘靐齉", "뿡쀍", "жюяф", "🔥", "!!!", "", "   "]) {
    for (const filters of [{}, { risk: "external-read" as const }, { toolset: "messages" as const }]) {
      const f = fixture("progressive"), result = discover(f.catalog, query, filters)
      assert.deepEqual(result.matches, [], query)
      assert.equal(result.totalMatches, 0)
      assert.deepEqual(result.newlyEnabledToolNames, [])
      assert.equal(result.refreshToolsList, false)
      assert.equal(evidence(result).mode, "unrecognized")
      assert.ok([...f.states.values()].every(state => !state.enabled && state.enableCalls === 0))
    }
  }
})

test("multilingual catalog omitted query still browses exact risk or toolset with no evidence field", () => {
  for (const filters of [{ risk: "external-read" as const }, { toolset: "messages" as const }]) {
    const result = discover(fixture().catalog, undefined, filters)
    assert.ok(result.matches.length > 0)
    assert.equal(Object.hasOwn(result, "queryEvidence"), false)
    if (filters.risk) assert.ok(result.matches.every(row => row.risk === filters.risk))
    if (filters.toolset) assert.ok(result.matches.every(row => row.toolset === filters.toolset))
  }
  assert.deepEqual(discover(fixture().catalog, undefined).matches, [])
})

test("multilingual catalog curated read-only matching keeps complete configured workflow companions", () => {
  const selected: CanonicalMcpToolName[] = ["plan_member_role_change", "execute_member_role_change", "list_roles"]
  const f = fixture("progressive", selected)
  const result = discover(f.catalog, "đọc vai trò", { limit: 8 })
  assert.ok(result.matches.length > 0)
  assert.ok(result.matches.every(row => f.tools.find(tool => tool.name === row.name)!.handle.annotations!.readOnlyHint === true))
  assert.equal(result.matches.some(row => row.name === "execute_member_role_change"), false)
  assert.ok(result.newlyEnabledToolNames.every(name => selected.includes(name)))
  assert.ok(result.matches.some(row => row.name === "plan_member_role_change"))
  assert.ok(result.newlyEnabledToolNames.includes("execute_member_role_change"))
})

test("multilingual catalog direct risk filtering never removes required configured destructive companions", () => {
  const f = fixture("progressive", ["plan_message_deletion", "delete_messages", "list_roles"])
  const result = discover(f.catalog, "eliminar mensajes", { risk: "external-read", limit: 1 })
  assert.deepEqual(result.matches.map(row => row.name), ["plan_message_deletion"])
  assert.deepEqual(result.newlyEnabledToolNames, ["delete_messages", "plan_message_deletion"])
  assert.equal(result.refreshToolsList, true)
  assert.equal(f.states.get("list_roles")?.enabled, false)
  assert.equal(evidence(result).mode, "curated-aliases")
  const configuredOnly = fixture("progressive", ["plan_message_deletion"])
  assert.deepEqual(discover(configuredOnly.catalog, "eliminar mensajes", { risk: "external-read" }).newlyEnabledToolNames, ["plan_message_deletion"])
})

test("multilingual catalog known negative forms do not enable a positive workflow", () => {
  const unvoiced = fixture("progressive"), miss = discover(unvoiced.catalog, "メッセーシを読む")
  assert.deepEqual(miss.matches, [])
  assert.deepEqual(miss.newlyEnabledToolNames, [])
  for (const query of ["không xóa tin nhắn", "ne pas supprimer messages", "nicht nachrichten löschen", "不要删除消息"]) {
    const f = fixture("progressive"), result = discover(f.catalog, query)
    assert.deepEqual(result.matches, [], query)
    assert.deepEqual(result.newlyEnabledToolNames, [])
    assert.equal(evidence(result).mode, "unrecognized")
  }
})

test("multilingual catalog leaves canonical schemas annotations caps and exact contracts intact", () => {
  const f = fixture("progressive"), result = discover(f.catalog, "leer mensajes recientes", { detail: "full", limit: 1 })
  assert.equal(result.matches.length, 1)
  const match = result.matches[0]!, original = f.tools.find(row => row.name === match.name)!
  assert.deepEqual(match.inputSchema, original.inputSchema)
  assert.deepEqual(match.annotations, original.handle.annotations)
  assert.equal(result.matches.some(row => !DEFINITIONS.some(tool => tool.name === row.name)), false)
  const exact = discover(fixture().catalog, "read_messages", { detail: "compact" })
  assert.equal(exact.matches.length, 1)
  assert.ok(exact.matches[0]?.inputSchema)
  assert.ok(result.matches.length <= CONNECTOR_LIMITS.toolDiscoveryMatches)
  assert.ok(discoverDiscordToolsInputSchema.safeParse({ query: "x".repeat(200), limit: 8 }).success)
  const tooLong = fixture("progressive")
  assert.throws(() => discover(tooLong.catalog, "x".repeat(CONNECTOR_LIMITS.toolDiscoveryQueryCharacters + 1)))
  assert.ok([...tooLong.states.values()].every(state => state.enableCalls === 0))
  for (const input of [{ query: "x".repeat(201) }, { query: "ok", limit: 9 }, { query: "ok", limit: 0 }, { query: "ok", limit: 1.5 }]) assert.equal(discoverDiscordToolsInputSchema.safeParse(input).success, false)
})

test("multilingual catalog refuses coercible query values without caller callbacks or activation", () => {
  let callbacks = 0
  for (const query of [new Proxy({}, { get() { callbacks++; throw new Error("Private query callback") } }), { toString() { callbacks++; return "leer mensajes" } }, Object.defineProperty({}, "toLowerCase", { get() { callbacks++; return () => "read messages" } })]) {
    const f = fixture("progressive")
    assert.throws(() => discover(f.catalog, query as never))
    assert.equal(callbacks, 0)
    assert.ok([...f.states.values()].every(state => state.enableCalls === 0))
  }
})


test("multilingual catalog retains exact toolset scope and activates only its configured workflow", () => {
  const f = fixture("progressive")
  const result = discover(f.catalog, "crear canal", { toolset: "channel-creation", limit: 1 })
  assert.deepEqual(result.matches.map(row => row.name), ["execute_channel_creation"])
  assert.ok(result.matches.every(row => row.toolset === "channel-creation"))
  assert.deepEqual(result.newlyEnabledToolNames, ["execute_channel_creation", "plan_channel_creation"])
  assert.ok([...f.states].every(([name, state]) => state.enabled === result.newlyEnabledToolNames.includes(name)))
})

test("multilingual catalog unmatched script and ASCII barriers cannot turn into stronger exact lookup", () => {
  for (const query of ["đọc 龘 messages", "đọc PRIVATE_UNRESOLVED_TOKEN messages"]) {
    const result = discover(fixture().catalog, query)
    const view = evidence(result)
    assert.equal(view.mode, "curated-aliases")
    if (query.includes("龘")) assert.ok((view.unknownScriptUnits as number) > 0)
    else assert.ok((view.literalTermCount as number) > 0)
    assert.ok(result.matches.every(row => row.inputSchema === undefined))
    assert.equal(JSON.stringify(view).includes("PRIVATE_UNRESOLVED_TOKEN"), false)
    assert.equal(JSON.stringify(view).includes("龘"), false)
  }
})

test("multilingual catalog repeated aliases across unknown barriers cannot manufacture qualifying evidence", () => {
  const singleton = discover(fixture().catalog, "eliminar 未")
  assert.deepEqual(singleton.matches, [])
  for (const query of ["eliminar 未 eliminar", "eliminar 未 delete"]) {
    const f = fixture("progressive"), result = discover(f.catalog, query)
    assert.deepEqual(result.matches, singleton.matches, query)
    assert.deepEqual(result.newlyEnabledToolNames, [])
    assert.equal(result.refreshToolsList, false)
    assert.ok((evidence(result).unknownScriptUnits as number) > 0)
    assert.ok([...f.states.values()].every(state => state.enableCalls === 0))
  }
})
