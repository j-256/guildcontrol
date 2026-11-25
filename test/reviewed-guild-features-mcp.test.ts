import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { runGuildControlServer } from "../src/mcp.js"
import { reviewedGuildFeatureFixture } from "./reviewed-guild-features-fixture.js"
import { featureRequest } from "./guild-feature-fixture.js"
import { GuildFeatureExecutionError } from "../src/errors.js"
import { normalizeGuildFeatureChangeRequest } from "../src/guild-features.js"
import type { ConnectorService } from "../src/service.js"

function transport(input: PassThrough, output: PassThrough): Transport {
  const reader = new ReadBuffer()
  const value: Transport = {
    async start() { output.on("data", chunk => { reader.append(chunk); for (;;) { const message = reader.readMessage(); if (message === null) break; value.onmessage?.(message) } }) },
    async send(message) { input.write(serializeMessage(message)) },
    async close() { input.end(); reader.clear(); value.onclose?.() },
  }
  return value
}
async function fixture(context: test.TestContext, wrap?: (service: ConnectorService) => ConnectorService, gatewayEnabled = true) {
  const f = await reviewedGuildFeatureFixture(context, true, gatewayEnabled), input = new PassThrough(), output = new PassThrough()
  const external = context.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected external request") })
  context.after(() => assert.equal(external.mock.callCount(), 0))
  const server = runGuildControlServer({ config: f.config, gatewayRuntime: f.gatewayRuntime, service: wrap ? wrap(f.service) : f.service, stdin: input, stdout: output, stderr: { write: () => true }, requestStateKey: new Uint8Array(32).fill(73) })
  const client = new Client({ name: "guild-feature-protocol", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  await client.connect(transport(input, output))
  context.after(async () => { await client.close(); await server.close() })
  return { ...f, client }
}
function structured(result: unknown): Record<string, unknown> {
  assert.ok(result && typeof result === "object" && "structuredContent" in result, JSON.stringify(result))
  return result.structuredContent as Record<string, unknown>
}
function signedState(result: unknown): string {
  assert.ok(result && typeof result === "object" && "requestState" in result && typeof result.requestState === "string", JSON.stringify(result))
  return result.requestState
}
const APPROVAL = { action: "accept", content: { approve: true } }
function execute(client: Client, args: unknown, state?: string, response?: unknown) {
  return client.request({ method: "tools/call", params: { name: "execute_guild_feature_change", arguments: args as Record<string, unknown>, ...(state === undefined ? {} : { requestState: state }), ...(response === undefined ? {} : { inputResponses: { confirm_guild_feature_change: response } }) } }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
}

test("guild features actual MCP advertises closed scoped feature lifecycle", async context => {
  const f = await fixture(context), tools = await f.client.listTools()
  for (const name of ["get_guild_feature_configuration", "plan_guild_feature_change", "execute_guild_feature_change", "verify_guild_feature_change"]) {
    const tool = tools.tools.find(row => row.name === name)
    assert.ok(tool, name)
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.ok(tool.outputSchema)
  }
  const audit = await f.client.callTool({ name: "get_guild_feature_configuration", arguments: { guildId: "100" } })
  assert.equal(structured(audit).status, "ok", JSON.stringify(audit))
  assert.equal(f.state.channelReads, 0)
})

test("guild features signed MCP uses real facade and one native write with compact state", async context => {
  const f = await fixture(context), first = await execute(f.client, featureRequest)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  const payload = JSON.parse(Buffer.from(signedState(first).split(".")[1]!, "base64url").toString()).p as Record<string, unknown>
  assert.deepEqual(Object.keys(payload).sort(), ["action", "guildId", "planDigest", "requestDigest"])
  assert.equal(payload.guildId, "100")
  assert.equal(payload.action, "guild-feature-change")
  assert.doesNotMatch(JSON.stringify(payload), /private audit text|test-feature-0001|changes|UNKNOWN/u)
  const completed = await execute(f.client, featureRequest, signedState(first), APPROVAL)
  assert.equal(structured(completed).status, "completed", JSON.stringify(completed))
  assert.equal(f.state.writes, 1)
  const audit = await readFile(join(f.directory, "activity.jsonl"), "utf8")
  const verified = await f.client.callTool({ name: "verify_guild_feature_change", arguments: { ...featureRequest } })
  assert.equal(structured(verified).status, "match", JSON.stringify(verified))
  assert.deepEqual(Object.keys(structured(verified)).sort(), ["applicationId", "botId", "guildId", "schemaVersion", "status"])
  assert.equal(f.state.writes, 1)
  assert.equal(await readFile(join(f.directory, "activity.jsonl"), "utf8"), audit)
})

test("guild features MCP binds signed guild and declines without spending writes", async context => {
  const f = await fixture(context), first = await execute(f.client, featureRequest)
  const substituted = await execute(f.client, { ...featureRequest, guildId: "101" }, signedState(first), APPROVAL)
  assert.equal(structured(substituted).status, "confirmation-invalid", JSON.stringify(substituted))
  const declined = await execute(f.client, featureRequest, signedState(first), { action: "decline" })
  assert.equal(structured(declined).status, "confirmation-declined")
  assert.equal(f.state.writes, 0)
  await assert.rejects(readFile(join(f.directory, "activity.jsonl")), { code: "ENOENT" })
})

test("guild features MCP no-op uses only the write-incapable port and no records", async context => {
  const f = await fixture(context, service => {
    service.executeGuildFeatureChange = async () => { throw Error("mutating port selected for no-op") }
    return service
  }, false)
  const request = { guildId: "100", operationKey: "feature-mcp-noop-0001", reviewReason: "Review persistent invite state", acknowledgeGuildWideFeatureChange: true, acknowledgeInvitePauseChange: true, changes: { invitesDisabled: false } }
  const result = await execute(f.client, request)
  assert.equal(structured(result).status, "already-current", JSON.stringify(result))
  assert.equal(f.state.writes, 0)
  assert.equal(f.state.channelReads, 0)
  await assert.rejects(readFile(join(f.directory, "activity.jsonl")), { code: "ENOENT" })
})

test("guild features MCP sanitizes input and provider failures", async context => {
  const f = await fixture(context)
  const invalid = await f.client.callTool({ name: "plan_guild_feature_change", arguments: { ...featureRequest, private_secret_path: "private-field-value" } })
  assert.equal(invalid.isError, true)
  assert.doesNotMatch(JSON.stringify(invalid), /private_secret_path|private-field-value/u)
  const first = await execute(f.client, featureRequest)
  f.state.fail = 403
  const result = await execute(f.client, featureRequest, signedState(first), APPROVAL)
  assert.equal(structured(result).status, "failed", JSON.stringify(result))
  assert.equal(structured(result).error, "refused")
  assert.equal(structured(result).mutationAttempted, true)
  assert.equal(structured(result).responseMatched, false)
  assert.equal(f.state.writes, 1)
  assert.doesNotMatch(JSON.stringify(result), /private refusal|private audit text|feature-fixture/u)
})

test("guild features MCP preserves uncertain and recording failures without adopting provider text", async context => {
  for (const variant of ["uncertain", "pending-audit", "completed-audit"] as const) {
    const f = await fixture(context), first = await execute(f.client, featureRequest)
    if (variant === "uncertain") f.state.fail = 503
    else {
      const append = f.activityStore.append.bind(f.activityStore)
      f.activityStore.append = async entry => {
        if (entry.status === (variant === "pending-audit" ? "pending" : "completed")) throw Error("private-feature-audit-path")
        return append(entry)
      }
    }
    const result = await execute(f.client, featureRequest, signedState(first), APPROVAL), data = structured(result)
    assert.equal(data.status, variant === "uncertain" ? "uncertain" : "record-failed", JSON.stringify(result))
    assert.equal(data.mutationAttempted, variant !== "pending-audit")
    assert.equal(data.responseMatched, variant === "completed-audit")
    assert.equal(data.readbackMatched, variant === "completed-audit")
    assert.equal(f.state.writes, variant === "pending-audit" ? 0 : 1)
    assert.doesNotMatch(JSON.stringify(result), /private-feature-audit-path|private refusal|private audit text/u)
  }
})

test("guild features MCP rejects forged plan and result context before presenting success", async context => {
  for (const variant of ["plan", "routing", "result"] as const) {
    const f = await fixture(context, service => {
      if (variant !== "result") {
        const plan = service.planGuildFeatureChange.bind(service)
        service.planGuildFeatureChange = async (...args) => {
          const reviewed = await plan(...args)
          return variant === "plan" ? { ...reviewed, guildId: "101" }
            : { ...reviewed, routingToClear: { rulesChannelId: null, publicUpdatesChannelId: null, safetyAlertsChannelId: null } }
        }
      } else {
        const execute = service.executeGuildFeatureChange.bind(service)
        service.executeGuildFeatureChange = async (...args) => ({ ...await execute(...args), botId: "401" })
      }
      return service
    })
    const first = await execute(f.client, featureRequest)
    const result = variant !== "result" ? first : await execute(f.client, featureRequest, signedState(first), APPROVAL)
    assert.equal(structured(result).status, "guild-feature-evidence-unavailable", JSON.stringify(result))
    assert.equal(f.state.writes, variant !== "result" ? 0 : 1)
  }
})

test("MCP accepts structured failures only from the mutating port with reachable progress", async context => {
  for (const noOp of [true, false]) {
    const f = await fixture(context, service => {
      const method = noOp ? "checkGuildFeatureNoOp" : "executeGuildFeatureChange"
      service[method] = async (request, planDigest) => {
        throw new GuildFeatureExecutionError({ schemaVersion: 1, applicationId: "500", botId: "400", guildId: "100",
          operationKeyHash: normalizeGuildFeatureChangeRequest(request).operationKeyHash, planDigest, activityId: "test-activity",
          status: "failed", error: noOp ? "refused" : "ownership-lost", mutationAttempted: true, responseMatched: false,
          readbackMatched: false, terminalRecorded: true, auditRecorded: true })
      }
      return service
    }, !noOp)
    const req = noOp ? { guildId: "100", operationKey: "feature-noop-failure-0001", reviewReason: "review", acknowledgeGuildWideFeatureChange: true,
      acknowledgeInvitePauseChange: true, changes: { invitesDisabled: false } } : featureRequest
    const first = await execute(f.client, req)
    const final = noOp ? first : await execute(f.client, req, signedState(first), APPROVAL)
    assert.equal(structured(final).status, "guild-feature-evidence-unavailable")
    assert.equal(f.state.writes, 0)
  }
})
