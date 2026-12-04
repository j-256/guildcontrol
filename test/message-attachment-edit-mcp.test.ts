import assert from "node:assert/strict"
import test from "node:test"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { PassThrough } from "node:stream"
import { runGuildControlServer } from "../src/mcp.js"
import { mcpToolAccessEntry } from "../src/mcp-tool-catalog.js"
import { operationKeyHash } from "../src/operation-store.js"
import { ScopePolicy } from "../src/policy.js"
import { MessageAttachmentEditExecutionError } from "../src/errors.js"
import { ConnectorService } from "../src/service.js"
import { loadFixtureConfig } from "./config-fixture.js"

const CHANNEL = "200000000000000001"
const MESSAGE = "300000000000000001"
const ATTACHMENT = "400000000000000001"
const DIGEST = `hmac-sha256:${"b".repeat(64)}`
const request = { channelId: CHANNEL, messageId: MESSAGE, attachments: [{ kind: "retain", attachmentId: ATTACHMENT }], operationKey: "message-attachment-edit-mcp-0001" }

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

async function fixture(context: test.TestContext, noWrite = false, tamper?: "plan-extra" | "plan-target" | "result-extra" | "result-target" | "failure-extra" | "failure-target" | "failure-valid" | "failure-getter" | "failure-proof" | "failure-proof-unack" | "plan-config-pins", rich = false) {
  const calls = { plan: 0, execute: 0 }
  let getterCalls = 0
  const result = { applicationId: "900000000000000001", botId: "900000000000000002", guildId: "100000000000000001", activityId: noWrite ? null : "attachment-edit-activity", attachments: [{ id: ATTACHMENT, filename: "private-file.txt", sizeBytes: 7, descriptionPresent: false }], url: `https://discord.com/channels/100000000000000001/${CHANNEL}/${MESSAGE}`, status: noWrite ? "already-current" : "completed", channelId: CHANNEL, messageId: MESSAGE, operationKeyHash: operationKeyHash(request.operationKey), planDigest: DIGEST, schemaVersion: 1 }
  const plan = { application: { id: "900000000000000001", botId: "900000000000000002" }, channel: { id: CHANNEL, guildId: "100000000000000001", parentId: null, type: 0 }, message: { id: MESSAGE, channelId: CHANNEL, content: "private existing caption", pinned: true, attachments: [{ id: ATTACHMENT, filename: "private-file.txt", sizeBytes: 7, descriptionPresent: false }, ...(noWrite ? [] : [{ id: "400000000000000002", filename: "removed.txt", sizeBytes: 2, descriptionPresent: false }])] }, target: { content: { kind: "preserve" }, retainedAttachmentIds: [ATTACHMENT], removedAttachmentIds: noWrite ? [] : ["400000000000000002"], uploads: [], finalAttachmentCount: 1 }, totalBytes: 0, maxBytes: 10_485_760, permission: { administrator: false, effectivePermissionNames: ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES"], permissionSourceChannelId: CHANNEL, privateThreadAccess: "not-applicable", requiredPermissionNames: ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES"], effectivePermissions: "68608", confidence: "complete" }, operationKeyHash: operationKeyHash(request.operationKey), digest: DIGEST, createdAt: "2026-11-23T10:00:00Z", warnings: ["Legacy plaintext writers remain outside durable coordination"], schemaVersion: 1, writeRequired: !noWrite, status: noWrite ? "already-current" : "planned" }
  const config = loadFixtureConfig({ token: "synthetic-mcp-test-token", tools: { toolsets: ["attachments"] } })
  const service = { describePolicy: () => new ScopePolicy(config).describe(), async planMessageAttachmentEdit() {
    calls.plan += 1
    if (tamper === "plan-config-pins") { config.expectedApplicationId = "900000000000000003"; return { ...structuredClone(plan), application: { ...plan.application, id: "900000000000000003" } } }
    if (tamper === "plan-extra") return { ...structuredClone(plan), rawProviderBody: "private unexpected provider body" }
    if (tamper === "plan-target") return { ...structuredClone(plan), message: { ...plan.message, id: "300000000000000002" } }
    if (rich) return { ...structuredClone(plan),
      message: { ...plan.message, presentation: { layout: null, inlineUploads: [] } },
      target: { ...plan.target, presentation: { kind: "clear" } },
    }
    return structuredClone(plan)
  }, async executeMessageAttachmentEdit() {
    calls.execute += 1
    if (tamper === "result-extra") return { ...result, rawProviderBody: "private unexpected provider body", attachmentUrl: "https://private.invalid/file" }
    if (tamper === "result-target") return { ...result, channelId: "200000000000000002", messageId: "300000000000000002" }
    if (tamper === "failure-getter") {
      const failure = new MessageAttachmentEditExecutionError(null)
      Object.defineProperty(failure, "result", { get() { getterCalls += 1; return { rawProviderBody: "private unexpected provider body" } } })
      throw failure
    }
    if (tamper === "failure-extra" || tamper === "failure-target" || tamper === "failure-valid" || tamper === "failure-proof" || tamper === "failure-proof-unack") throw new MessageAttachmentEditExecutionError({ applicationId: result.applicationId, botId: result.botId, guildId: result.guildId, channelId: CHANNEL, messageId: tamper === "failure-target" ? "300000000000000002" : MESSAGE, activityId: result.activityId, operationKeyHash: result.operationKeyHash, planDigest: DIGEST, schemaVersion: 1, status: tamper === "failure-proof" ? "failed" : "uncertain", error: "MessageAttachmentEditVerificationError", mutationAcknowledged: tamper !== "failure-proof" && tamper !== "failure-proof-unack", readbackMatched: tamper === "failure-proof" || tamper === "failure-proof-unack", operationRecordError: null, activityRecordError: null, ...(tamper === "failure-extra" ? { rawProviderBody: "private unexpected provider body", attachmentUrl: "https://private.invalid/file" } : {}) })
    return structuredClone(result)
  } } as unknown as ConnectorService
  const serverInput = new PassThrough()
  const serverOutput = new PassThrough()
  const server = runGuildControlServer({ config, requestStateKey: new Uint8Array(32).fill(7), service, stdin: serverInput, stdout: serverOutput, stderr: { write: () => true } })
  const clientTransport = streamTransport(serverInput, serverOutput)
  const client = new Client({ name: "attachment-edit-test", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  await client.connect(clientTransport)
  context.after(async () => { await client.close(); await server.close() })
  return { client, calls, getterCalls: () => getterCalls }
}
function content(value: unknown): Record<string, unknown> {
  assert.ok(value && typeof value === "object" && "structuredContent" in value && value.structuredContent)
  return value.structuredContent as Record<string, unknown>
}
function stateOf(value: unknown): string {
  assert.ok(value && typeof value === "object" && "requestState" in value && typeof value.requestState === "string")
  return value.requestState
}
function invoke(client: Client, argumentsValue: unknown, state?: string, response?: unknown) {
  return client.request({ method: "tools/call", params: { name: "execute_message_attachment_edit", arguments: argumentsValue as Record<string, unknown>, ...(state === undefined ? {} : { requestState: state }), ...(response === undefined ? {} : { inputResponses: { confirm_message_attachment_edit: response } }) } }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
}

test("attachment edit MCP catalog reports separate authority, destructive review and own-message intent exemption", async context => {
  const f = await fixture(context)
  const { tools } = await f.client.listTools()
  const plan = tools.find(tool => tool.name === "plan_message_attachment_edit")
  const execute = tools.find(tool => tool.name === "execute_message_attachment_edit")
  assert.ok(plan)
  assert.ok(execute)
  assert.equal(plan.annotations?.readOnlyHint, true)
  assert.equal(plan.outputSchema?.additionalProperties, false)
  assert.ok(Array.isArray(execute.outputSchema?.anyOf))
  assert.equal(execute.annotations?.destructiveHint, true)
  assert.equal(execute.annotations?.idempotentHint, false)
  const entry = mcpToolAccessEntry("execute_message_attachment_edit")
  assert.equal(entry.workflow, "message-attachment-edit")
  assert.ok(entry.requirements.configuration.policyPaths.includes("$.capabilities.messageAttachmentEditing"))
  assert.ok(entry.requirements.configuration.policyPaths.includes("$.scopes.messageAttachmentEditChannelIds"))
  assert.ok(!entry.requirements.configuration.policyPaths.includes("$.capabilities.attachments"))
  assert.ok(!entry.requirements.discord.intents.some(intent => intent.name === "MESSAGE_CONTENT" && intent.status === "required"))
})

test("attachment edit MCP uses signed exact intent and explicit approval before execution", async context => {
  const f = await fixture(context)
  const first = await invoke(f.client, request)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  assert.equal(typeof first.requestState, "string")
  assert.match(JSON.stringify(first), /400000000000000002/u)
  assert.match(JSON.stringify(first), /private existing caption/u)
  assert.equal(f.calls.execute, 0)
  const [, body] = stateOf(first).split(".")
  const payload = JSON.parse(Buffer.from(body!, "base64url").toString("utf8")).p
  assert.deepEqual(Object.keys(payload).sort(), ["action", "planDigest", "requestDigest"])
  assert.doesNotMatch(JSON.stringify(payload), /private|filePath|attachments/u)
  const done = await invoke(f.client, request, stateOf(first), { action: "accept", content: { approve: true } })
  assert.equal(content(done).status, "completed")
  assert.equal(f.calls.execute, 1)
})

test("attachment edit MCP rejects changed targets, retain/upload selection, caption presence, key and digest", async context => {
  const f = await fixture(context)
  const first = await invoke(f.client, request)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  for (const changed of [{ ...request, channelId: "200000000000000002" }, { ...request, messageId: "300000000000000002" }, { ...request, attachments: [] }, { ...request, attachments: [{ kind: "upload", filePath: "/synthetic/private.txt" }] }, { ...request, content: "" }, { ...request, operationKey: "another-attachment-edit-key-0002" }, { ...request, planDigest: `hmac-sha256:${"c".repeat(64)}` }]) {
    const result = await invoke(f.client, changed, stateOf(first), { action: "accept", content: { approve: true } })
    assert.equal(content(result).status, "confirmation-invalid")
  }
  assert.equal(f.calls.execute, 0)
})

test("attachment edit MCP decline and missing signed state do not execute", async context => {
  const f = await fixture(context)
  const first = await invoke(f.client, request)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  for (const action of ["cancel", "decline"]) {
    const result = await invoke(f.client, request, stateOf(first), { action })
    assert.equal(content(result).status, "confirmation-declined")
  }
  const unsigned = await invoke(f.client, { ...request, planDigest: DIGEST }, undefined, { action: "accept", content: { approve: true } })
  assert.equal(content(unsigned).status, "confirmation-invalid")
  assert.equal(f.calls.execute, 0)
})

test("attachment edit MCP actual noop needs no elicitation", async context => {
  const f = await fixture(context, true)
  const result = await invoke(f.client, request)
  assert.equal(content(result).status, "already-current")
  assert.equal(f.calls.execute, 1)
})

test("attachment edit MCP rejects ambiguous or richer request shapes before planning", async context => {
  const f = await fixture(context)
  for (const changed of [{ ...request, attachments: null }, { ...request, content: null }, { ...request, attachments: [{ kind: "retain", attachmentId: ATTACHMENT, filename: "changed" }] }, { ...request, notifyRoleIds: [ATTACHMENT] }, { ...request, attachments: Array(11).fill({ kind: "retain", attachmentId: ATTACHMENT }) }]) {
    const response = await invoke(f.client, changed)
    assert.equal(response.isError, true)
  }
  assert.deepEqual(f.calls, { plan: 0, execute: 0 })
})

for (const mode of ["plan-extra", "plan-target", "result-extra", "result-target", "failure-extra", "failure-target"] as const) {
  test(`attachment edit MCP withholds malformed or mismatched ${mode} output`, async context => {
    const f = await fixture(context, false, mode)
    const first = await invoke(f.client, request)
    const response = mode.startsWith("plan-") ? first : await invoke(f.client, request, stateOf(first), { action: "accept", content: { approve: true } })
    assert.equal(response.isError, true)
    assert.doesNotMatch(JSON.stringify(response), /private unexpected provider body|private\.invalid|rawProviderBody|attachmentUrl|300000000000000002|200000000000000002/u)
    if (mode.startsWith("plan-")) assert.equal(f.calls.execute, 0)
  })
}

test("attachment edit MCP preserves exact content-free uncertainty evidence after DTO validation", async context => {
  const f = await fixture(context, false, "failure-valid")
  const first = await invoke(f.client, request)
  const response = await invoke(f.client, request, stateOf(first), { action: "accept", content: { approve: true } })
  assert.equal(response.isError, true)
  const value = content(response)
  assert.equal(value.status, "outcome-uncertain")
  const failure = (value.error as { result: Record<string, unknown> }).result
  assert.equal(failure.messageId, MESSAGE)
  assert.equal(failure.channelId, CHANNEL)
  assert.equal(failure.status, "uncertain")
  assert.equal(failure.mutationAcknowledged, true)
  assert.equal(failure.readbackMatched, false)
})

test("attachment edit MCP refuses an accessor-backed failure before invoking it", async context => {
  const f = await fixture(context, false, "failure-getter")
  const first = await invoke(f.client, request)
  const response = await invoke(f.client, request, stateOf(first), { action: "accept", content: { approve: true } })
  assert.equal(response.isError, true)
  assert.equal(f.getterCalls(), 0)
  assert.doesNotMatch(JSON.stringify(response), /private unexpected provider body/u)
})

for (const mode of ["failure-proof", "failure-proof-unack"] as const) {
  test(`attachment edit MCP withholds contradictory ${mode} evidence`, async context => {
    const f = await fixture(context, false, mode)
    const first = await invoke(f.client, request)
    const response = await invoke(f.client, request, stateOf(first), { action: "accept", content: { approve: true } })
    assert.equal(response.isError, true)
    assert.equal((content(response).error as { result?: unknown }).result, undefined)
  })
}

test("attachment edit MCP captures pinned identities before an awaited plan", async context => {
  const f = await fixture(context, false, "plan-config-pins")
  const response = await f.client.callTool({ name: "plan_message_attachment_edit", arguments: request })
  assert.equal(response.isError, true)
  assert.doesNotMatch(JSON.stringify(response), /900000000000000003/u)
})

test("attachment edit signed review binds explicit presentation and refuses changed intent", async context => {
  const f = await fixture(context, false, undefined, true)
  const selected = { ...request, presentation: { kind: "clear" } }
  const first = await invoke(f.client, selected)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  assert.match(JSON.stringify(first), /Embed presentation selection.*clear/u)
  const requestState = stateOf(first)
  const payload = JSON.parse(Buffer.from(requestState.split(".")[1]!, "base64url").toString("utf8")).p
  assert.deepEqual(Object.keys(payload).sort(), ["action", "planDigest", "requestDigest"])
  for (const changed of [request, { ...request, presentation: { kind: "preserve" } },
    { ...request, presentation: { kind: "replace", embeds: [{ title: "Replacement" }] } }]) {
    const rejected = await invoke(f.client, changed, requestState, { action: "accept", content: { approve: true } })
    assert.equal(content(rejected).status, "confirmation-invalid")
  }
  const canceled = await invoke(f.client, selected, requestState, { action: "cancel" })
  assert.equal(content(canceled).status, "confirmation-declined")
  assert.equal(f.calls.execute, 0)
  const accepted = await invoke(f.client, selected, requestState, { action: "accept", content: { approve: true } })
  assert.equal(content(accepted).status, "completed")
  assert.equal(f.calls.execute, 1)
})
