import assert from "node:assert/strict"
import test from "node:test"
import { Client, ReadBuffer, serializeMessage, type Transport } from "@modelcontextprotocol/client"
import { PassThrough } from "node:stream"
import { runGuildControlServer } from "../src/mcp.js"
import { mcpToolAccessEntry } from "../src/mcp-tool-catalog.js"
import { ScopePolicy } from "../src/policy.js"
import type { ConnectorService } from "../src/service.js"
import { evaluateGuildSecurityAudit, type GuildSecurityAuditEvidence } from "../src/guild-security-audit.js"
import { loadFixtureConfig } from "./config-fixture.js"

const GUILD = "100000000000000001"
const OTHER = "100000000000000002"
const binding = { applicationId: "900000000000000001", botId: "900000000000000002", guildId: GUILD }
function streamTransport(input: PassThrough, output: PassThrough): Transport {
  const reader = new ReadBuffer()
  let closed = false
  const transport: Transport = {
    async start() { output.on("data", onData); output.on("end", onClose); output.on("error", onError) },
    async send(message) { if (closed) throw new Error("Test transport is closed"); input.write(serializeMessage(message)) },
    async close() { if (closed) return; closed = true; output.off("data", onData); output.off("end", onClose); output.off("error", onError); input.end(); reader.clear(); transport.onclose?.() },
  }
  function onClose() { if (closed) return; closed = true; reader.clear(); transport.onclose?.() }
  function onError(error: Error) { transport.onerror?.(error) }
  function onData(chunk: Buffer) {
    try { reader.append(chunk); while (true) { const message = reader.readMessage(); if (message === null) return; transport.onmessage?.(message) } }
    catch (error) { onError(error instanceof Error ? error : new Error(String(error))) }
  }
  return transport
}

function report(extra: Partial<GuildSecurityAuditEvidence> = {}) {
  const unavailable = { state: "unavailable" as const, reasonCodes: ["source-unavailable"], data: null }
  const evidence: GuildSecurityAuditEvidence = { guildId: GUILD, ownerId: "400000000000000001", botId: binding.botId, safety: { verificationLevel: null, explicitContentFilter: null, mfaLevel: null, approximateMemberCount: null }, roles: [{ id: GUILD, position: 0, permissions: "0", managed: false, botId: null }], bot: unavailable, channels: unavailable, roleCounts: unavailable, onboarding: unavailable, invites: unavailable, webhooks: unavailable, automod: unavailable }
  return { schemaVersion: 1, status: "ok", ...binding, ...evaluateGuildSecurityAudit({ ...evidence, ...extra }) }
}
async function fixture(context: test.TestContext, mutate?: (value: ReturnType<typeof report>) => unknown, progressive = false, maximumBytes?: number) {
  const config = loadFixtureConfig({ token: "synthetic-security-mcp-token", capabilities: { guildSecurityAudit: true }, scopes: { guildSecurityGuildIds: [GUILD] }, tools: { surface: progressive ? "progressive" : "full", toolsets: ["connector", "permissions"] }, ...(maximumBytes === undefined ? {} : { limits: { mcpReadResponseMaxBytes: maximumBytes } }) })
  const calls: Array<{ request: { guildId: string }; signal: AbortSignal | undefined }> = []
  const service = { describePolicy: () => new ScopePolicy(config).describe(), async auditGuildSecurity(request: { guildId: string }, options: { signal?: AbortSignal }) { calls.push({ request, signal: options.signal }); const result = report(); return mutate ? mutate(result) : result } } as unknown as ConnectorService
  const input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: () => true } })
  const client = new Client({ name: "security-audit-test", version: "1.0.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } })
  await client.connect(streamTransport(input, output))
  context.after(async () => { await client.close(); await server.close() })
  return { client, calls, config }
}

test("combined guild security MCP advertises read-only exact schema and conditional section requirements", async context => {
  const f = await fixture(context)
  const tool = (await f.client.listTools()).tools.find(row => row.name === "audit_guild_security")!
  assert.ok(tool)
  assert.equal(tool.annotations?.readOnlyHint, true)
  assert.equal(tool.annotations?.destructiveHint, false)
  assert.equal(tool.inputSchema.additionalProperties, false)
  assert.equal(tool.outputSchema?.additionalProperties, false)
  const entry = mcpToolAccessEntry("audit_guild_security")
  assert.equal(entry.toolset, "permissions")
  assert.ok(entry.requirements.configuration.policyPaths.includes("$.capabilities.guildSecurityAudit"))
  assert.equal(entry.requirements.discord.permissionMode, "conditional")
  assert.ok(entry.requirements.discord.conditions.some(row => row.permissions.includes("MANAGE_GUILD")))
  assert.ok(!entry.requirements.discord.intents.some(row => row.status === "required"))
  const response = await f.client.callTool({ name: "audit_guild_security", arguments: { guildId: GUILD } })
  assert.notEqual(response.isError, true, JSON.stringify(response))
  assert.deepEqual(response.structuredContent, report())
  assert.deepEqual(report().setupReview.map(item => item.state), ["manual-check", "manual-check", "unknown"])
  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0]!.signal instanceof AbortSignal, true)
  assert.equal(f.config.allowGateway, false)
})

test("combined guild security MCP refuses unknown fields and noncanonical guild IDs before service", async context => {
  const f = await fixture(context)
  for (const args of [{ guildId: "0" }, { guildId: "01" }, { guildId: "18446744073709551616" }, { guildId: GUILD, includeMembers: true }, { guildId: GUILD, raw: true }]) {
    const result = await f.client.callTool({ name: "audit_guild_security", arguments: args })
    assert.equal(result.isError, true)
  }
  assert.equal(f.calls.length, 0)
})

test("combined guild security MCP rejects result privacy leaks and exact-target mismatches", async context => {
  for (const change of [(value: ReturnType<typeof report>) => ({ ...value, guildId: OTHER }), (value: ReturnType<typeof report>) => ({ ...value, inviteCode: "private-invite-code" }), (value: ReturnType<typeof report>) => ({ ...value, warnings: ["private-invite-code"] })]) {
    const f = await fixture(context, change)
    const response = await f.client.callTool({ name: "audit_guild_security", arguments: { guildId: GUILD } })
    assert.equal(response.isError, true)
    assert.doesNotMatch(JSON.stringify(response), /private-invite-code/u)
  }
})

test("combined guild security progressive discovery reveals only the selected canonical audit", async context => {
  const f = await fixture(context, undefined, true)
  assert.ok(!(await f.client.listTools()).tools.some(row => row.name === "audit_guild_security"))
  const result = await f.client.callTool({ name: "discover_discord_tools", arguments: { query: "audit_guild_security" } })
  assert.notEqual(result.isError, true)
  assert.deepEqual((result.structuredContent as { newlyEnabledToolNames: string[] }).newlyEnabledToolNames, ["audit_guild_security"])
  assert.ok((await f.client.listTools(undefined, { cacheMode: "refresh" })).tools.some(row => row.name === "audit_guild_security"))
  assert.equal(f.calls.length, 0)
})

test("combined guild security MCP retains the identity pins captured before service awaits", async context => {
  const f = await fixture(context, value => {
    f.config.expectedBotId = "800000000000000001"
    return { ...value, botId: f.config.expectedBotId }
  })
  const response = await f.client.callTool({ name: "audit_guild_security", arguments: { guildId: GUILD } })
  assert.equal(response.isError, true)
  assert.doesNotMatch(JSON.stringify(response), /800000000000000001/u)
})

test("combined guild security oversized MCP reports fail whole without target previews", async context => {
  const webhooks = Array.from({ length: 7500 }, (_, index) => ({ id: String(600000000000000000n + BigInt(index)), type: 1 }))
  const f = await fixture(context, () => report({ webhooks: { state: "checked", reasonCodes: [], data: webhooks } }), false, 65536)
  const response = await f.client.callTool({ name: "audit_guild_security", arguments: { guildId: GUILD } })
  assert.equal(response.isError, true)
  assert.equal((response.structuredContent as { status: string }).status, "response-too-large")
  assert.doesNotMatch(JSON.stringify(response), /600000000000000000|600000000000007499|measuredBytes|findings/u)
})
