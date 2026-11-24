import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { runGuildControlServer } from "../src/mcp.js"
import type { ConnectorService } from "../src/service.js"
import { ScopePolicy } from "../src/policy.js"
import { operationKeyHash } from "../src/operation-store.js"
import { normalizeEmbedLayout } from "../src/embed-layout.js"
import { normalizeDirectRichEmbedLayout } from "../src/direct-rich-embed.js"
import { loadFixtureConfig } from "./config-fixture.js"
import { CONNECTOR_LIMITS } from "../src/constants.js"

const RECIPIENT = "100000000000000001", CHANNEL = "200000000000000001", MESSAGE = "300000000000000001", REPLY = "300000000000000002"
const originalFetch = globalThis.fetch
let networkCalls = 0
test.before(() => { globalThis.fetch = (() => { networkCalls++; throw new Error("Unexpected network access") }) as typeof fetch })
test.after(() => { globalThis.fetch = originalFetch; assert.equal(networkCalls, 0) })
const DIGEST = `hmac-sha256:${"c".repeat(64)}`
const CAPTION = "Private exact replacement"
const DESTINATION = "https://example.com/preserved-image.png"
function request(content = CAPTION) {
  return { action: "edit", channelId: CHANNEL, messageId: MESSAGE, recipientId: RECIPIENT, operationKey: "direct-caption-mcp-operation-0001", reviewReason: "Review caption and preservation", message: { kind: "embed-caption", content } }
}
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


async function fixture(context: test.TestContext, noop = false, staticEmbed = false) {
  const config = loadFixtureConfig({ token: "synthetic-caption-mcp-token", capabilities: { directMessageEditing: true }, scopes: { directMessageUserIds: [RECIPIENT] }, tools: { toolsets: ["direct-messages"] } })
  const calls = { plan: [] as { value: ReturnType<typeof request>; signal: AbortSignal | undefined }[], execute: [] as { value: ReturnType<typeof request>; digest: string; signal: AbortSignal | undefined }[] }
  const layout = normalizeDirectRichEmbedLayout([{ title: "Preserved embed", imageUrl: DESTINATION }])
  const current = { attachmentCount: 0, author: "connector", channelId: CHANNEL, componentCount: 0, componentLayout: null, content: noop ? CAPTION : "Original private caption", embedCount: 1, flags: 0, id: MESSAGE, mentionEveryone: false, mentionedRoleCount: 0, mentionedUserCount: 0, pinned: false, presentation: staticEmbed ? "static-embeds" : "rich-embeds", reactionCount: 0, recipientId: RECIPIENT, replyToMessageId: REPLY, stickerCount: 0, timestamp: "2026-11-24T00:00:00.000Z", type: "reply", ...(staticEmbed ? { embedLayout: normalizeEmbedLayout([{ title: "Preserved static embed" }]) } : { richEmbed: { layout, observations: [] } }) }
  const service = { describePolicy: () => new ScopePolicy(config).describe(), async planDirectMessageChange(value: ReturnType<typeof request>, options?: { signal?: AbortSignal }) {
    calls.plan.push({ value, signal: options?.signal })
    return { action: value.action, applicationId: config.expectedApplicationId, botId: config.expectedBotId, channel: { id: CHANNEL, recipientId: RECIPIENT }, createdAt: "2026-11-24T00:00:00.000Z", current, desired: { linkOrigins: [], linkUrls: [], message: { kind: "embed-caption", content: value.message.content }, preview: value.message.content, replyToMessageId: REPLY }, digest: DIGEST, effect: noop ? "none" : "change", file: null, mentionPolicy: { parse: [], repliedUser: false, roles: [], users: [] }, operationKeyHash: operationKeyHash(value.operationKey), privacy: { omittedFields: ["profile-names", "raw-discord-objects", "raw-operation-key"], persistence: "content-free-records-only" }, rateLimit: { globalWritesPerMinute: CONNECTOR_LIMITS.directMessageMaxWritesPerMinute, minimumRecipientIntervalMs: CONNECTOR_LIMITS.directMessageMinWriteIntervalMs }, recipient: { bot: false, eligible: true, id: value.recipientId, system: false, unknownFieldCount: 0 }, reviewReason: value.reviewReason, risks: ["Caption is disclosed to this recipient"], schemaVersion: 1, status: "planned", warnings: [], writeRequired: !noop }
  }, async executeDirectMessageChange(value: ReturnType<typeof request>, digest: string, options?: { signal?: AbortSignal }) {
    calls.execute.push({ value, digest, signal: options?.signal })
    return { action: value.action, activityId: noop ? null : "direct-caption-mcp-activity", channelId: CHANNEL, messageId: MESSAGE, operationKeyHash: operationKeyHash(value.operationKey), planDigest: digest, recipientId: value.recipientId, recovered: false, schemaVersion: 1, status: noop ? "already-current" : "completed" }
  } } as unknown as ConnectorService
  const input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: () => true }, requestStateKey: new Uint8Array(32).fill(17) })
  const client = new Client({ name: "direct-caption-test", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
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

test("caption MCP admits exact empty, whitespace and nonempty replacement only for edit", async context => {
  const f = await fixture(context)
  for (const content of ["", " ", CAPTION]) {
    const result = await f.client.callTool({ name: "plan_direct_message_change", arguments: request(content) })
    assert.notEqual(result.isError, true, JSON.stringify(result))
    assert.deepEqual((data(result).desired as { message: unknown }).message, { kind: "embed-caption", content })
    const call = f.calls.plan.at(-1)!
    assert.equal(call.value.message.content, content)
    assert.ok(call.signal instanceof AbortSignal)
  }
  assert.equal(f.calls.plan.length, 3)
  assert.equal(f.calls.execute.length, 0)
})

test("caption MCP refuses send, reply and unsupported caption shape before service access", async context => {
  const f = await fixture(context)
  const { channelId: _channelId, messageId: _messageId, ...base } = request()
  const invalid = [
    { ...base, action: "send", acknowledgeExpectedRecipientContact: true },
    { ...base, action: "reply", channelId: CHANNEL, replyToMessageId: REPLY, acknowledgeExpectedRecipientContact: true },
    { ...request(), message: { kind: "embed-caption" } },
    { ...request(), message: { kind: "embed-caption", content: null } },
    { ...request(), message: { kind: "embed-caption", content: "x".repeat(2001) } },
    { ...request(), message: { kind: "embed-caption", content: CAPTION, embeds: [] } },
  ]
  for (const value of invalid) for (const name of ["plan_direct_message_change", "execute_direct_message_change"]) {
    const result = await f.client.callTool({ name, arguments: value })
    assert.equal(result.isError, true, JSON.stringify(result))
  }
  assert.equal(f.calls.plan.length, 0)
  assert.equal(f.calls.execute.length, 0)
})

test("caption MCP confirmation reviews clearing and preserved embed/reply while signed state contains only hashes", async context => {
  const f = await fixture(context)
  const first = await invoke(f.client, request(""))
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  assert.match(JSON.stringify(first), /empty.*clear|clear.*empty/iu)
  assert.match(JSON.stringify(first), /preserv.*embed/iu)
  assert.ok(JSON.stringify(first).includes(REPLY))
  assert.ok(JSON.stringify(first).includes(DESTINATION))
  const payload = JSON.parse(Buffer.from(stateOf(first).split(".")[1]!, "base64url").toString("utf8")).p
  assert.deepEqual(Object.keys(payload).sort(), ["action", "planDigest", "requestDigest"])
  assert.equal(payload.action, "direct-message-embed-caption")
  assert.doesNotMatch(JSON.stringify(payload), /Original|Preserved|example|content|layout|reviewReason|operationKey/u)
  assert.equal(f.calls.execute.length, 0)
  const done = await invoke(f.client, request(""), stateOf(first), { action: "accept", content: { approve: true } })
  assert.equal(data(done).status, "completed", JSON.stringify(done))
  assert.equal(f.calls.execute.length, 1)
  assert.equal(f.calls.execute[0]!.value.message.content, "")
  assert.equal(f.calls.execute[0]!.digest, DIGEST)
  assert.ok(f.calls.execute[0]!.signal instanceof AbortSignal)
})

test("caption MCP signs every exact replacement and identity field with a separate intent purpose", async context => {
  const f = await fixture(context)
  const first = await invoke(f.client, request())
  for (const changed of [
    request(""), request(" "),
    { ...request(), recipientId: "100000000000000002" },
    { ...request(), channelId: "200000000000000002" },
    { ...request(), messageId: "300000000000000003" },
    { ...request(), operationKey: "direct-caption-mcp-operation-0002" },
    { ...request(), reviewReason: "Different exact reason" },
    { ...request(), message: { kind: "text", content: CAPTION } },
    { ...request(), message: { kind: "rich-embeds", content: CAPTION, embeds: [{ title: "Preserved embed" }] } },
    { ...request(), planDigest: `hmac-sha256:${"d".repeat(64)}` },
  ]) assert.equal(data(await invoke(f.client, changed, stateOf(first), { action: "accept", content: { approve: true } })).status, "confirmation-invalid")
  assert.equal(f.calls.execute.length, 0)
  const accepted = await invoke(f.client, request(), stateOf(first), { action: "accept", content: { approve: true } })
  assert.equal(data(accepted).status, "completed")
  assert.equal(f.calls.execute[0]!.value.message.content, CAPTION)
})

test("caption MCP decline, cancellation, unsigned approval and stale digest never execute", async context => {
  const f = await fixture(context)
  const first = await invoke(f.client, request())
  for (const action of ["decline", "cancel"]) assert.equal(data(await invoke(f.client, request(), stateOf(first), { action })).status, "confirmation-declined")
  assert.equal(data(await invoke(f.client, { ...request(), planDigest: DIGEST }, undefined, { action: "accept", content: { approve: true } })).status, "confirmation-invalid")
  assert.equal(data(await invoke(f.client, { ...request(), planDigest: `hmac-sha256:${"d".repeat(64)}` })).status, "plan-changed")
  assert.equal(f.calls.execute.length, 0)
})

test("caption MCP genuine no-op delegates fresh backend verification without asking approval", async context => {
  const f = await fixture(context, true)
  const result = await invoke(f.client, request())
  assert.notEqual(result.resultType, "input_required", JSON.stringify(result))
  assert.equal(data(result).status, "already-current")
  assert.equal(f.calls.plan.length, 1)
  assert.equal(f.calls.execute.length, 1)
  assert.equal("requestState" in result, false)
})

test("caption MCP compact state is process-bound even when the outer codec key is shared", async context => {
  const a = await fixture(context), b = await fixture(context)
  const first = await invoke(a.client, request())
  const result = await invoke(b.client, request(), stateOf(first), { action: "accept", content: { approve: true } })
  assert.equal(data(result).status, "confirmation-invalid")
  assert.equal(a.calls.execute.length, 0)
  assert.equal(b.calls.execute.length, 0)
})


test("caption MCP approval preserves exact whitespace replacement bytes", async context => {
  const f = await fixture(context)
  const content = " \t\n "
  const first = await invoke(f.client, request(content))
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  assert.match(JSON.stringify(first), /whitespace is preserved byte-for-byte/u)
  const result = await invoke(f.client, request(content), stateOf(first), { action: "accept", content: { approve: true } })
  assert.equal(data(result).status, "completed")
  assert.equal(f.calls.execute[0]!.value.message.content, content)
})

test("caption MCP confirmation reviews a static authored layout without requiring a rich view", async context => {
  const f = await fixture(context, false, true)
  const first = await invoke(f.client, request())
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  assert.ok(JSON.stringify(first).includes("Preserved static embed"))
  assert.ok(JSON.stringify(first).includes(REPLY))
  assert.equal(JSON.stringify(first).includes(DESTINATION), false)
  const state = JSON.parse(Buffer.from(stateOf(first).split(".")[1]!, "base64url").toString("utf8")).p
  assert.doesNotMatch(JSON.stringify(state), /Preserved|content|layout/u)
  assert.equal(data(await invoke(f.client, request(), stateOf(first), { action: "accept", content: { approve: true } })).status, "completed")
})
