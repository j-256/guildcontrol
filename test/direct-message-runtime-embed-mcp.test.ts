import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { runGuildControlServer } from "../src/mcp.js"
import type { ConnectorService } from "../src/service.js"
import { ScopePolicy } from "../src/policy.js"
import { DirectMessageExecutionError, DiscordApiError } from "../src/errors.js"
import { operationKeyHash } from "../src/operation-store.js"
import { normalizeDirectRichEmbedLayout } from "../src/direct-rich-embed.js"
import { normalizeDirectRuntimeEmbedLayout, reviewDirectRuntimeEmbedLayout } from "../src/direct-runtime-embed.js"
import { loadFixtureConfig } from "./config-fixture.js"
import { CONNECTOR_LIMITS } from "../src/constants.js"

const RECIPIENT = "100000000000000001", CHANNEL = "200000000000000001", MESSAGE = "300000000000000001", REPLY = "300000000000000002"
const DIGEST = `hmac-sha256:${"a".repeat(64)}`
const DESTINATION = "https://example.com/reviewed-runtime-image.png"
const CAPTION = "Exact private timed caption"
type Value = ReturnType<typeof request>
function request(action: "send" | "edit" = "send", content: string | undefined = CAPTION) {
  return { action, recipientId: RECIPIENT, operationKey: "runtime-embed-mcp-operation-0001", reviewReason: "Review one execution-time timestamp", ...(action === "send" ? { acknowledgeExpectedRecipientContact: true } : { channelId: CHANNEL, messageId: MESSAGE }), message: { kind: "timed-embed", timestampMode: "execution-now", embed: { title: "Reviewed runtime card", imageUrl: DESTINATION }, ...(content === undefined ? {} : { content }) } }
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
  function onData(chunk: Buffer) { try { reader.append(chunk); while (true) { const message = reader.readMessage(); if (message === null) return; transport.onmessage?.(message) } } catch (error) { onError(error instanceof Error ? error : new Error(String(error))) } }
  return transport
}
async function fixture(context: test.TestContext) {
  const config = loadFixtureConfig({ token: "synthetic-runtime-mcp-token", capabilities: { directMessageDelivery: true, directMessageEditing: true }, scopes: { directMessageUserIds: [RECIPIENT] }, tools: { toolsets: ["direct-messages"] } })
  const calls = { plan: [] as { value: Value; signal: AbortSignal | undefined }[], execute: [] as { value: Value; digest: string; signal: AbortSignal | undefined }[] }
  const control = { planPatch: {} as Record<string, unknown>, resultPatch: {} as Record<string, unknown>, verifyPatch: {} as Record<string, unknown>, executeFailure: null as unknown, verifyFailure: null as unknown, onPlan: null as ((value: Value) => void) | null }
  const currentLayout = normalizeDirectRichEmbedLayout([{ title: "Previous reviewed embed" }])
  const service = { describePolicy: () => new ScopePolicy(config).describe(), async planDirectMessageChange(value: Value, options?: { signal?: AbortSignal }) {
    calls.plan.push({ value, signal: options?.signal })
    control.onPlan?.(value)
    const { embed } = normalizeDirectRuntimeEmbedLayout(value.message.embed)
    const contentMode = value.action === "edit" && !value.message.content ? "preserve" : "replace"
    const content = contentMode === "preserve" ? "Preserved private caption" : value.message.content ?? null
    return { action: value.action, applicationId: config.expectedApplicationId, botId: config.expectedBotId, channel: value.action === "send" ? null : { id: CHANNEL, exactOneToOne: true, unknownFieldCount: 0 }, createdAt: "2026-11-24T00:00:00.000Z", current: value.action === "send" ? null : { attachment: null, attachmentCount: 0, author: "connector", authorId: config.expectedBotId, channelId: CHANNEL, componentCount: 0, componentLayout: null, componentPreview: null, content: "Preserved private caption", editedTimestamp: null, embedCount: 1, flags: 0, id: MESSAGE, mentionEveryone: false, mentionedRoleCount: 0, mentionedUserCount: 0, pinned: false, presentation: "rich-embeds", reactionCount: 0, replyToMessageId: REPLY, richEmbed: { layout: currentLayout, observations: [] }, stickerCount: 0, timestamp: "2026-11-24T00:00:00.000Z", type: "reply" }, desired: { linkOrigins: [], linkUrls: reviewDirectRuntimeEmbedLayout(normalizeDirectRuntimeEmbedLayout(value.message.embed)).destinations.map(row => row.url), message: { kind: "timed-embed", timestampMode: "execution-now", embed, content, contentMode }, preview: reviewDirectRuntimeEmbedLayout(normalizeDirectRuntimeEmbedLayout(value.message.embed)).text, replyToMessageId: value.action === "edit" ? REPLY : null }, digest: DIGEST, effect: "change", file: null, mentionPolicy: { parse: [], repliedUser: false, roles: [], users: [] }, operationKeyHash: operationKeyHash(value.operationKey), privacy: { omittedFields: ["attachment-bytes", "attachment-urls", "avatars", "generated-component-ids", "local-file-paths", "profile-names", "raw-discord-objects", "raw-operation-key"], persistence: "content-free-records-only" }, rateLimit: { globalWritesPerMinute: CONNECTOR_LIMITS.directMessageMaxWritesPerMinute, minimumRecipientIntervalMs: CONNECTOR_LIMITS.directMessageMinWriteIntervalMs }, recipient: { bot: false, eligible: true, id: value.recipientId, system: false, unknownFieldCount: 0 }, reviewReason: value.reviewReason, risks: [], schemaVersion: 1, status: "planned", warnings: [], writeRequired: true, ...control.planPatch }
  }, async executeDirectMessageChange(value: Value, digest: string, options?: { signal?: AbortSignal }) {
    calls.execute.push({ value, digest, signal: options?.signal })
    if (control.executeFailure) throw control.executeFailure
    return { action: value.action, activityId: "runtime-mcp-activity", channelId: CHANNEL, messageId: MESSAGE, operationKeyHash: operationKeyHash(value.operationKey), planDigest: digest, recipientId: value.recipientId, recovered: false, schemaVersion: 1, status: "completed", ...control.resultPatch }
  }, async verifyDirectMessageChange(value: Value) {
    if (control.verifyFailure) throw control.verifyFailure
    return { action: value.action, activityId: "runtime-mcp-activity", channelId: CHANNEL, messageId: MESSAGE, operationKeyHash: operationKeyHash(value.operationKey), planDigest: DIGEST, readbackMatched: true, reason: "verified", receiptStage: "terminal", receiptStatus: "completed", recipientId: value.recipientId, requestMatched: true, schemaVersion: 1, status: "verified", timestamp: "2026-11-24T00:00:00.000Z", ...control.verifyPatch }
  } } as unknown as ConnectorService
  const input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: () => true }, requestStateKey: new Uint8Array(32).fill(29) })
  const client = new Client({ name: "runtime-embed-test", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  await client.connect(streamTransport(input, output))
  context.after(async () => { await client.close(); await server.close() })
  return { client, calls, control, config }
}
function data(value: unknown): Record<string, unknown> { assert.ok(value && typeof value === "object" && "structuredContent" in value); return value.structuredContent as Record<string, unknown> }
function stateOf(value: unknown): string { assert.ok(value && typeof value === "object" && "requestState" in value && typeof value.requestState === "string"); return value.requestState }
function invoke(client: Client, value: unknown, state?: string, response?: unknown) {
  return client.request({ method: "tools/call", params: { name: "execute_direct_message_change", arguments: value as Record<string, unknown>, ...(state === undefined ? {} : { requestState: state }), ...(response === undefined ? {} : { inputResponses: { confirm_direct_message_change: response } }) } }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
}
const APPROVAL = { action: "accept", content: { approve: true } }
let networkCalls = 0
const originalFetch = globalThis.fetch
test.before(() => { globalThis.fetch = (async () => { networkCalls++; throw Error("Global network forbidden") }) as typeof fetch })
test.after(() => { globalThis.fetch = originalFetch; assert.equal(networkCalls, 0) })

test("runtime embed MCP plans a symbolic single embed for send and preserving edit without a concrete time", async context => {
  const f = await fixture(context)
  for (const value of [request(), request("edit", "")]) {
    const result = await f.client.callTool({ name: "plan_direct_message_change", arguments: value })
    assert.notEqual(result.isError, true, JSON.stringify(result))
    const desired = data(result).desired as { message: Record<string, unknown> }
    assert.equal(desired.message.kind, "timed-embed")
    assert.equal(desired.message.timestampMode, "execution-now")
    assert.equal(Object.hasOwn(desired.message.embed as object, "timestamp"), false)
    assert.equal(data(result).writeRequired, true)
    assert.ok(f.calls.plan.at(-1)!.signal instanceof AbortSignal)
  }
  assert.equal(f.calls.execute.length, 0)
})

test("runtime embed MCP refuses reply, authored time, extra fields and unsupported clock modes before service access", async context => {
  const f = await fixture(context)
  const invalid = [
    { ...request(), action: "reply", channelId: CHANNEL, replyToMessageId: REPLY },
    { ...request("edit"), action: "delete", acknowledgeIrreversibleDeletion: true },
    { ...request(), message: { ...request().message, timestampMode: "dispatch-now" } },
    { ...request(), message: { ...request().message, timestampMode: undefined } },
    { ...request(), message: { ...request().message, embed: { title: "x", timestamp: "2026-11-24T00:00:00.000Z" } } },
    { ...request(), message: { ...request().message, embeds: [{ title: "x" }] } },
    { ...request(), message: { ...request().message, embed: { title: "x", fields: [], raw: true } } },
    { ...request(), message: { ...request().message, embed: { imageUrl: "file:///tmp/private.png" } } },
    { ...request(), message: { ...request().message, embed: { title: "x".repeat(257) } } },
  ]
  for (const value of invalid) for (const name of ["plan_direct_message_change", "execute_direct_message_change", "verify_direct_message_change"]) assert.equal((await f.client.callTool({ name, arguments: value })).isError, true)
  assert.equal(f.calls.plan.length, 0); assert.equal(f.calls.execute.length, 0)
})

test("runtime embed approval reviews execution preparation and preserves content and reply with hash-only signed state", async context => {
  const f = await fixture(context)
  const value = request("edit", "")
  const first = await invoke(f.client, value)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  const review = JSON.stringify(first)
  assert.match(review, /execution preparation/iu)
  assert.match(review, /not.*(?:network|dispatch|provider|delivery)/iu)
  for (const text of [RECIPIENT, REPLY, "Preserved private caption", "Reviewed runtime card", DESTINATION]) assert.ok(review.includes(text))
  const payload = JSON.parse(Buffer.from(stateOf(first).split(".")[1]!, "base64url").toString("utf8")).p
  assert.deepEqual(Object.keys(payload).sort(), ["action", "planDigest", "requestDigest"])
  assert.equal(payload.action, "direct-message-runtime-embed")
  assert.doesNotMatch(JSON.stringify(payload), /Reviewed|Private|example|content|operationKey|reviewReason/u)
  const accepted = await invoke(f.client, value, stateOf(first), APPROVAL)
  assert.equal(data(accepted).status, "completed")
  assert.equal(f.calls.execute.length, 1)
  assert.equal(f.calls.execute[0]!.digest, DIGEST)
  assert.ok(f.calls.execute[0]!.signal instanceof AbortSignal)
})

test("runtime embed signed intent binds exact action, identities, caption, layout, reason and one-shot key", async context => {
  const f = await fixture(context), first = await invoke(f.client, request())
  const changed = [request("edit"), { ...request(), recipientId: "100000000000000002" }, { ...request(), operationKey: "runtime-embed-mcp-operation-0002" }, { ...request(), reviewReason: "Another reason" }, { ...request(), message: { ...request().message, content: "Another caption" } }, { ...request(), message: { ...request().message, embed: { title: "Different card" } } }, { ...request(), planDigest: `hmac-sha256:${"b".repeat(64)}` }, { ...request(), message: { kind: "rich-embeds", embeds: [{ title: "Reviewed runtime card", imageUrl: DESTINATION }], content: CAPTION } }]
  for (const value of changed) assert.equal(data(await invoke(f.client, value, stateOf(first), APPROVAL)).status, "confirmation-invalid")
  assert.equal(f.calls.execute.length, 0)
  assert.equal(data(await invoke(f.client, request(), stateOf(first), APPROVAL)).status, "completed")
})

test("runtime embed cancellation, unsigned approval, stale plans and cross-process compact state never execute", async context => {
  const f = await fixture(context), second = await fixture(context), first = await invoke(f.client, request())
  for (const action of ["decline", "cancel"]) assert.equal(data(await invoke(f.client, request(), stateOf(first), { action })).status, "confirmation-declined")
  assert.equal(data(await invoke(f.client, { ...request(), planDigest: DIGEST }, undefined, APPROVAL)).status, "confirmation-invalid")
  assert.equal(data(await invoke(f.client, { ...request(), planDigest: `hmac-sha256:${"b".repeat(64)}` })).status, "plan-changed")
  assert.equal(data(await invoke(second.client, request(), stateOf(first), APPROVAL)).status, "confirmation-invalid")
  assert.equal(f.calls.execute.length, 0); assert.equal(second.calls.execute.length, 0)
})

test("runtime embed MCP admits timestamp-only intent and canonical URL equivalence without changing the signed clock choice", async context => {
  const f = await fixture(context)
  const empty = { ...request(), message: { kind: "timed-embed", timestampMode: "execution-now", embed: {} } }
  const result = await f.client.callTool({ name: "plan_direct_message_change", arguments: empty })
  assert.notEqual(result.isError, true, JSON.stringify(result))
  assert.equal((data(result).desired as { message: { timestampMode: string } }).message.timestampMode, "execution-now")
  const equivalent = { ...request(), message: { ...request().message, embed: { ...request().message.embed, imageUrl: "https://EXAMPLE.COM:443/reviewed-runtime-image.png" } } }
  const first = await invoke(f.client, equivalent)
  assert.equal(data(await invoke(f.client, request(), stateOf(first), APPROVAL)).status, "completed")
  assert.equal(f.calls.execute.length, 1)
})

test("runtime embed MCP refuses false no-op and mismatched plan binding before approval or execution", async context => {
  for (const patch of [
    { writeRequired: false, effect: "none" },
    { applicationId: "900000000000000099" },
    { botId: "900000000000000099" },
    { action: "delete" },
    { operationKeyHash: operationKeyHash("a-different-runtime-operation") },
    { recipient: { bot: false, eligible: true, id: "100000000000000099", system: false, unknownFieldCount: 0 } },
  ]) {
    const f = await fixture(context)
    f.control.planPatch = patch
    const plan = await f.client.callTool({ name: "plan_direct_message_change", arguments: request() })
    assert.equal(plan.isError, true, JSON.stringify(plan))
    const result = await invoke(f.client, request())
    assert.notEqual(result.resultType, "input_required", JSON.stringify(result))
    assert.equal((result as { isError?: boolean }).isError, true)
    assert.equal(f.calls.execute.length, 0)
  }
})

test("runtime embed MCP rejects forged completion identity, digest and unexpected fields on egress", async context => {
  for (const patch of [
    { recipientId: "100000000000000099" }, { action: "delete" }, { status: "already-current" },
    { planDigest: `hmac-sha256:${"f".repeat(64)}` }, { operationKeyHash: operationKeyHash("different-completed-runtime-operation") },
    { privatePayload: "UNEXPECTED_RUNTIME_SECRET" },
  ]) {
    const f = await fixture(context), first = await invoke(f.client, request())
    f.control.resultPatch = patch
    const result = await invoke(f.client, request(), stateOf(first), APPROVAL)
    assert.equal((result as { isError?: boolean }).isError, true, JSON.stringify(result))
    assert.doesNotMatch(JSON.stringify(result), /UNEXPECTED_RUNTIME_SECRET/u)
    assert.equal(f.calls.execute.length, 1)
  }
})

test("runtime embed MCP binds edit target and preserved plaintext instead of trusting a malformed backend review", async context => {
  const f = await fixture(context), value = request("edit", "")
  const initial = data(await f.client.callTool({ name: "plan_direct_message_change", arguments: value }))
  const desired = initial.desired as { message: Record<string, unknown> }
  for (const patch of [
    { channel: { id: "200000000000000099", exactOneToOne: true, unknownFieldCount: 0 } },
    { desired: { ...(initial.desired as object), message: { ...desired.message, content: "Unreviewed preserved caption" } } },
    { desired: { ...(initial.desired as object), message: { ...desired.message, embed: { ...(desired.message.embed as object), timestamp: "2026-11-24T00:00:00.000Z" } } } },
    { desired: { ...(initial.desired as object), replyToMessageId: "300000000000000099" } },
  ]) {
    f.control.planPatch = patch
    const result = await invoke(f.client, value)
    assert.equal((result as { isError?: boolean }).isError, true, JSON.stringify(result))
  }
  assert.equal(f.calls.execute.length, 0)
})

test("runtime embed edit approval binds target IDs and preserves empty-or-omitted caption intent", async context => {
  const f = await fixture(context), value = request("edit", ""), first = await invoke(f.client, value)
  for (const change of [
    { ...value, channelId: "200000000000000099" },
    { ...value, messageId: "300000000000000099" },
    { ...value, message: { ...value.message, content: " " } },
  ]) assert.equal(data(await invoke(f.client, change, stateOf(first), APPROVAL)).status, "confirmation-invalid")
  const { content: _content, ...message } = value.message
  assert.equal(data(await invoke(f.client, { ...value, message }, stateOf(first), APPROVAL)).status, "completed")
  assert.equal(f.calls.execute.length, 1)
  assert.equal(f.calls.execute[0]!.value.message.content, undefined)
})

test("runtime embed MCP rejects a completion for another edited message", async context => {
  const f = await fixture(context), value = request("edit", ""), first = await invoke(f.client, value)
  f.control.resultPatch = { messageId: "300000000000000099" }
  const result = await invoke(f.client, value, stateOf(first), APPROVAL)
  assert.equal((result as { isError?: boolean }).isError, true)
  assert.equal(f.calls.execute.length, 1)
})

test("runtime embed signed state retains its captured identity context after caller config mutation", async context => {
  const f = await fixture(context), first = await invoke(f.client, request())
  f.config.expectedApplicationId = "900000000000000099"
  f.config.expectedBotId = "900000000000000098"
  const result = await invoke(f.client, request(), stateOf(first), APPROVAL)
  assert.equal(data(result).status, "completed")
  assert.equal(f.calls.execute.length, 1)
})


test("runtime embed MCP captures immutable authored intent before an injected plan can alter it", async context => {
  const f = await fixture(context)
  f.control.onPlan = value => { Reflect.set(value.message.embed, "title", "UNREVIEWED_CHANGED_TITLE"); Reflect.set(value.message, "content", "UNREVIEWED_CHANGED_CAPTION") }
  const value = request()
  const result = await f.client.callTool({ name: "plan_direct_message_change", arguments: value })
  assert.notEqual(result.isError, true, JSON.stringify(result))
  const message = (data(result).desired as { message: { embed: { title: string }; content: string } }).message
  assert.equal(message.embed.title, "Reviewed runtime card")
  assert.equal(message.content, CAPTION)
  const first = await invoke(f.client, value)
  assert.equal(first.resultType, "input_required")
  assert.doesNotMatch(JSON.stringify(first), /UNREVIEWED_CHANGED/u)
  assert.equal(data(await invoke(f.client, value, stateOf(first), APPROVAL)).status, "completed")
  assert.equal(f.calls.execute[0]!.value.message.embed.title, "Reviewed runtime card")
})

test("runtime MCP plan rejects nested raw profile fields without echoing them", async context => {
  const f = await fixture(context)
  f.control.planPatch = { recipient: { bot: false, eligible: true, id: RECIPIENT, system: false, unknownFieldCount: 0, username: "RUNTIME_PROFILE_PRIVATE_SENTINEL" } }
  for (const result of [await f.client.callTool({ name: "plan_direct_message_change", arguments: request() }), await invoke(f.client, request())]) {
    assert.equal((result as { isError?: boolean }).isError, true)
    assert.doesNotMatch(JSON.stringify(result), /RUNTIME_PROFILE_PRIVATE_SENTINEL/u)
  }
  assert.equal(f.calls.execute.length, 0)
})

test("runtime MCP verification is closed and bound to the retained request", async context => {
  const f = await fixture(context)
  assert.equal(data(await f.client.callTool({ name: "verify_direct_message_change", arguments: request() })).status, "verified")
  for (const patch of [{ privatePayload: "RUNTIME_VERIFY_PRIVATE_SENTINEL" }, { recipientId: "100000000000000099" }, { operationKeyHash: operationKeyHash("different-verified-runtime-operation") }, { requestMatched: false }, { readbackMatched: false }, { receiptStatus: "pending" }]) {
    f.control.verifyPatch = patch
    const result = await f.client.callTool({ name: "verify_direct_message_change", arguments: request() })
    assert.equal(result.isError, true, JSON.stringify(result))
    assert.doesNotMatch(JSON.stringify(result), /RUNTIME_VERIFY_PRIVATE_SENTINEL/u)
  }
})

test("runtime MCP service exceptions stay private during plan and execution", async context => {
  const f = await fixture(context)
  f.control.onPlan = () => { throw Error("RUNTIME_ERROR_PRIVATE_SENTINEL") }
  for (const result of [await f.client.callTool({ name: "plan_direct_message_change", arguments: request() }), await invoke(f.client, request())]) {
    assert.equal((result as { isError?: boolean }).isError, true)
    assert.doesNotMatch(JSON.stringify(result), /RUNTIME_ERROR_PRIVATE_SENTINEL/u)
  }
  f.control.onPlan = null
  f.control.verifyFailure = Error("RUNTIME_ERROR_PRIVATE_SENTINEL")
  const verification = await f.client.callTool({ name: "verify_direct_message_change", arguments: request() })
  assert.equal(verification.isError, true)
  assert.doesNotMatch(JSON.stringify(verification), /RUNTIME_ERROR_PRIVATE_SENTINEL/u)
  const first = await invoke(f.client, request())
  f.control.executeFailure = Error("RUNTIME_ERROR_PRIVATE_SENTINEL")
  const result = await invoke(f.client, request(), stateOf(first), APPROVAL)
  assert.equal((result as { isError?: boolean }).isError, true)
  assert.doesNotMatch(JSON.stringify(result), /RUNTIME_ERROR_PRIVATE_SENTINEL/u)
})

test("runtime MCP preserves bound sanitized uncertainty diagnostics while dropping private exception messages", async context => {
  const f = await fixture(context), first = await invoke(f.client, request())
  f.control.executeFailure = new DirectMessageExecutionError("RUNTIME_ERROR_PRIVATE_SENTINEL", { action: "send", activityId: "runtime-mcp-activity", channelId: CHANNEL, messageId: MESSAGE, operationKeyHash: operationKeyHash(request().operationKey), planDigest: DIGEST, recipientId: RECIPIENT, schemaVersion: 1, dispatchStarted: true, error: "DiscordApiError.403.50013", operationRecordError: null, activityRecordError: null, status: "uncertain" })
  const result = await invoke(f.client, request(), stateOf(first), APPROVAL)
  assert.equal(data(result).status, "outcome-uncertain")
  assert.ok(JSON.stringify(result).includes("runtime-mcp-activity"))
  assert.doesNotMatch(JSON.stringify(result), /RUNTIME_ERROR_PRIVATE_SENTINEL/u)
  f.control.executeFailure = new DirectMessageExecutionError("Private error", { action: "send", operationKeyHash: operationKeyHash(request().operationKey), recipientId: RECIPIENT, planDigest: DIGEST, status: "uncertain", error: "RUNTIME_ERROR_PRIVATE_SENTINEL" })
  const unsafe = await invoke(f.client, request(), stateOf(first), APPROVAL)
  assert.doesNotMatch(JSON.stringify(unsafe), /RUNTIME_ERROR_PRIVATE_SENTINEL/u)
})

test("runtime MCP typed edit failure diagnostics require the approved digest and exact target", async context => {
  const f = await fixture(context), value = request("edit", ""), first = await invoke(f.client, value)
  const base = { action: "edit", activityId: "runtime-mcp-activity", channelId: CHANNEL, messageId: MESSAGE, operationKeyHash: operationKeyHash(value.operationKey), planDigest: DIGEST, recipientId: RECIPIENT, schemaVersion: 1, dispatchStarted: true, error: "Error", operationRecordError: null, activityRecordError: null, status: "uncertain" }
  for (const patch of [{ channelId: "200000000000000099" }, { messageId: "300000000000000099" }, { planDigest: `hmac-sha256:${"f".repeat(64)}` }]) {
    f.control.executeFailure = new DirectMessageExecutionError("Private failure", { ...base, ...patch })
    const result = await invoke(f.client, value, stateOf(first), APPROVAL)
    assert.equal(data(result).status, "error")
    assert.doesNotMatch(JSON.stringify(result), /200000000000000099|300000000000000099|hmac-sha256:ffffffff/u)
  }
  f.control.executeFailure = new DirectMessageExecutionError("Private failure", base)
  assert.equal(data(await invoke(f.client, value, stateOf(first), APPROVAL)).status, "outcome-uncertain")
  f.control.executeFailure = new DirectMessageExecutionError("Private ownership ambiguity", { ...base, dispatchStarted: false })
  assert.equal(data(await invoke(f.client, value, stateOf(first), APPROVAL)).status, "outcome-uncertain")
  const sent = request(), sendState = await invoke(f.client, sent)
  f.control.executeFailure = new DirectMessageExecutionError("Private before message identity", { ...base, action: "send", channelId: null, messageId: null, dispatchStarted: false })
  assert.equal(data(await invoke(f.client, sent, stateOf(sendState), APPROVAL)).status, "outcome-uncertain")
})


test("runtime MCP numeric API reconstruction never reads an inherited optional code", async context => {
  const f = await fixture(context)
  const error = new DiscordApiError({ status: 403, method: "GET", route: "/private-runtime-route", message: "Private API body" })
  let callbacks = 0
  f.control.onPlan = () => {
    Object.defineProperty(Object.prototype, "code", { configurable: true, get() { callbacks++; throw Error("RUNTIME_INHERITED_CODE_SENTINEL") } })
    throw error
  }
  let result: unknown
  try { result = await f.client.callTool({ name: "plan_direct_message_change", arguments: request() }) }
  finally { Reflect.deleteProperty(Object.prototype, "code") }
  assert.equal(callbacks, 0)
  assert.equal((result as { isError?: boolean }).isError, true)
  assert.doesNotMatch(JSON.stringify(result), /RUNTIME_INHERITED_CODE_SENTINEL|private-runtime-route|Private API body/u)
  f.control.onPlan = () => { throw error }
  const ordinary = await f.client.callTool({ name: "plan_direct_message_change", arguments: request() })
  assert.ok(JSON.stringify(ordinary).includes("403"), JSON.stringify(ordinary))
})
