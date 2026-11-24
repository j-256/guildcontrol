import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { runGuildControlServer } from "../src/mcp.js"
import type { ConnectorService } from "../src/service.js"
import { ScopePolicy } from "../src/policy.js"
import { operationKeyHash } from "../src/operation-store.js"
import { normalizeDirectRichEmbedLayout, reviewDirectRichEmbedLayout, DIRECT_RICH_EMBED_WARNINGS } from "../src/direct-rich-embed.js"
import { loadFixtureConfig } from "./config-fixture.js"
import { CONNECTOR_LIMITS } from "../src/constants.js"
import { normalizeDirectMessageChangeRequest, type DirectMessageChangeRequest } from "../src/direct-message-service.js"

const RECIPIENT = "100000000000000001", CHANNEL = "200000000000000001", MESSAGE = "300000000000000001"
const DIGEST = `hmac-sha256:${"c".repeat(64)}`
const request = { action: "send", acknowledgeExpectedRecipientContact: true, recipientId: RECIPIENT, operationKey: "direct-rich-mcp-operation-0001", reviewReason: "Review every exact media and link destination", message: { kind: "rich-embeds", content: "Reviewed private caption", embeds: [{ title: "Reviewed title", titleUrl: "https://example.com/title", authorName: "Reviewed author", authorUrl: "https://example.com/author", authorIconUrl: "http://example.com/icon.png", imageUrl: "https://example.com/image.png", thumbnailUrl: "https://example.com/thumbnail.png" }] } }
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

async function fixture(context: test.TestContext) {
  const config = loadFixtureConfig({ token: "synthetic-direct-rich-mcp-token", capabilities: { directMessageDelivery: true, directMessageEditing: true }, scopes: { directMessageUserIds: [RECIPIENT] }, tools: { toolsets: ["direct-messages"] } })
  const calls = { plan: 0, execute: 0 }
  const service = { describePolicy: () => new ScopePolicy(config).describe(), async planDirectMessageChange(value: typeof request) {
    calls.plan++
    const layout = normalizeDirectRichEmbedLayout(value.message.embeds), review = reviewDirectRichEmbedLayout(layout)
    return { action: value.action, applicationId: config.expectedApplicationId, botId: config.expectedBotId, channel: null, createdAt: "2026-11-24T00:00:00.000Z", current: null, desired: { linkOrigins: [], linkUrls: review.destinations.map(row => row.url), message: { kind: "rich-embeds", layout, content: value.message.content, contentMode: "replace" }, preview: review.text, replyToMessageId: null }, digest: DIGEST, effect: "change", file: null, mentionPolicy: { parse: [], repliedUser: false, roles: [], users: [] }, operationKeyHash: operationKeyHash(value.operationKey), privacy: { omittedFields: ["attachment-bytes", "attachment-urls", "avatars", "generated-component-ids", "local-file-paths", "profile-names", "raw-discord-objects", "raw-operation-key"], persistence: "content-free-records-only" }, rateLimit: { globalWritesPerMinute: CONNECTOR_LIMITS.directMessageMaxWritesPerMinute, minimumRecipientIntervalMs: CONNECTOR_LIMITS.directMessageMinWriteIntervalMs }, recipient: { bot: false, eligible: true, id: value.recipientId, system: false, unknownFieldCount: 0 }, reviewReason: value.reviewReason, risks: [], schemaVersion: 1, status: "planned", warnings: [...DIRECT_RICH_EMBED_WARNINGS], writeRequired: true }
  }, async executeDirectMessageChange(value: typeof request, digest: string) {
    calls.execute++
    return { action: value.action, activityId: "direct-rich-mcp-activity", channelId: CHANNEL, messageId: MESSAGE, operationKeyHash: operationKeyHash(value.operationKey), planDigest: digest, recipientId: value.recipientId, recovered: false, schemaVersion: 1, status: "completed" }
  } } as unknown as ConnectorService
  const input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: () => true }, requestStateKey: new Uint8Array(32).fill(17) })
  const client = new Client({ name: "direct-rich-embed-test", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  await client.connect(streamTransport(input, output))
  context.after(async () => { await client.close(); await server.close() })
  return { client, calls }
}
function data(value: unknown): Record<string, unknown> {
  assert.ok(value && typeof value === "object" && "structuredContent" in value)
  return value.structuredContent as Record<string, unknown>
}
function invoke(client: Client, value: unknown, state?: string, response?: unknown) {
  return client.request({ method: "tools/call", params: { name: "execute_direct_message_change", arguments: value as Record<string, unknown>, ...(state === undefined ? {} : { requestState: state }), ...(response === undefined ? {} : { inputResponses: { confirm_direct_message_change: response } }) } }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
}
function stateOf(value: unknown): string {
  assert.ok(value && typeof value === "object" && "requestState" in value && typeof value.requestState === "string")
  return value.requestState
}

test("DM rich embed MCP schema accepts every dedicated URL and returns every reviewed destination", async context => {
  const f = await fixture(context)
  const result = await f.client.callTool({ name: "plan_direct_message_change", arguments: request })
  assert.notEqual(result.isError, true, JSON.stringify(result))
  const plan = data(result)
  assert.equal(plan.status, "planned")
  assert.deepEqual((plan.desired as { linkUrls: string[] }).linkUrls.sort(), ["https://example.com/title", "https://example.com/author", "http://example.com/icon.png", "https://example.com/image.png", "https://example.com/thumbnail.png"].sort())
  assert.equal(f.calls.plan, 1)
})

test("DM rich embed approval reviews every URL and signs only a compact exact-intent witness", async context => {
  const f = await fixture(context)
  const first = await invoke(f.client, request)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  for (const url of Object.values(request.message.embeds[0]!).filter(value => value.startsWith("http"))) assert.ok(JSON.stringify(first).includes(url))
  assert.match(JSON.stringify(first), /Discord may fetch media/u)
  const payload = JSON.parse(Buffer.from(stateOf(first).split(".")[1]!, "base64url").toString("utf8")).p
  assert.deepEqual(Object.keys(payload).sort(), ["action", "planDigest", "requestDigest"])
  assert.equal(payload.action, "direct-message-rich-embed")
  assert.doesNotMatch(JSON.stringify(payload), /example|caption|embeds|reviewReason/u)
  assert.equal(f.calls.execute, 0)
  const done = await invoke(f.client, request, stateOf(first), { action: "accept", content: { approve: true } })
  assert.equal(data(done).status, "completed")
  assert.equal(f.calls.execute, 1)
})

test("DM rich embed signed approval refuses every changed destination, body, recipient, action, key and digest", async context => {
  const f = await fixture(context)
  const first = await invoke(f.client, request)
  const urlChanges = ["titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl"].map(field => ({ ...request, message: { ...request.message, embeds: [{ ...request.message.embeds[0], [field]: "https://changed.example/target" }] } }))
  for (const changed of [...urlChanges,
    { ...request, recipientId: "100000000000000002" },
    { ...request, operationKey: "direct-rich-mcp-operation-0002" },
    { ...request, reviewReason: "Changed review reason" },
    { ...request, message: { ...request.message, content: "Changed private caption" } },
    { ...request, message: { kind: "embeds", embeds: [{ title: "Reviewed title" }] } },
    { ...request, planDigest: `hmac-sha256:${"d".repeat(64)}` },
    { action: "edit", recipientId: RECIPIENT, operationKey: request.operationKey, reviewReason: request.reviewReason, channelId: CHANNEL, messageId: MESSAGE, message: request.message },
  ]) {
    const result = await invoke(f.client, changed, stateOf(first), { action: "accept", content: { approve: true } })
    assert.equal(data(result).status, "confirmation-invalid", JSON.stringify(result))
  }
  assert.equal(f.calls.execute, 0)
})

test("DM rich embed decline, cancellation and unsigned approval never execute", async context => {
  const f = await fixture(context)
  const first = await invoke(f.client, request)
  for (const action of ["decline", "cancel"]) {
    assert.equal(data(await invoke(f.client, request, stateOf(first), { action })).status, "confirmation-declined")
  }
  assert.equal(data(await invoke(f.client, { ...request, planDigest: DIGEST }, undefined, { action: "accept", content: { approve: true } })).status, "confirmation-invalid")
  assert.equal(f.calls.execute, 0)
})

test("DM rich embed schema refuses replies, unsafe URLs, raw provider fields and unsupported composition before planning", async context => {
  const f = await fixture(context)
  for (const value of [
    { ...request, action: "reply", channelId: CHANNEL, replyToMessageId: MESSAGE },
    ...["javascript:alert(1)", "file:///private/image", "attachment://file", "https://user:password@example.com/image"].map(imageUrl => ({ ...request, message: { ...request.message, embeds: [{ imageUrl }] } })),
    { ...request, message: { ...request.message, embeds: [{ imageUrl: "https://example.com/image", proxy_url: "https://example.com/proxy" }] } },
    { ...request, message: { ...request.message, flags: 4096 } },
    { ...request, message: { ...request.message, tts: true } },
    { ...request, message: { ...request.message, attachments: [] } },
  ]) {
    const result = await f.client.callTool({ name: "plan_direct_message_change", arguments: value })
    assert.equal(result.isError, true, JSON.stringify(result))
  }
  assert.equal(f.calls.plan, 0)
  assert.equal(f.calls.execute, 0)
})

test("DM rich embed signed intent preserves canonical URL equivalence without weakening content-mode binding", async context => {
  const f = await fixture(context)
  const equivalent = { ...request, message: { ...request.message, embeds: [{ ...request.message.embeds[0], titleUrl: "https://EXAMPLE.COM:443/title" }] } }
  const first = await invoke(f.client, equivalent)
  assert.equal(data(await invoke(f.client, request, stateOf(first), { action: "accept", content: { approve: true } })).status, "completed")
  const edit = { action: "edit", recipientId: RECIPIENT, operationKey: request.operationKey, reviewReason: request.reviewReason, channelId: CHANNEL, messageId: MESSAGE, message: { kind: "rich-embeds", embeds: request.message.embeds } }
  const signed = await invoke(f.client, edit)
  const changed = { ...edit, message: { ...edit.message, content: "Replace preserved caption" } }
  assert.equal(data(await invoke(f.client, changed, stateOf(signed), { action: "accept", content: { approve: true } })).status, "confirmation-invalid")
  assert.equal(f.calls.execute, 1)
  const normalized = normalizeDirectMessageChangeRequest(edit as DirectMessageChangeRequest)
  assert.equal(normalized.action === "edit" && normalized.message.kind === "rich-embeds" && normalized.message.contentMode, "preserve")
})
