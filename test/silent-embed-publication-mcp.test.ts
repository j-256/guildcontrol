import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { runGuildControlServer } from "../src/mcp.js"
import type { ConnectorService } from "../src/service.js"
import { ScopePolicy } from "../src/policy.js"
import { operationKeyHash } from "../src/operation-store.js"
import { reviewEmbedPresentation } from "../src/embed-layout.js"
import { EmbedMessageExecutionError, DiscordApiError } from "../src/errors.js"
import { loadFixtureConfig } from "./config-fixture.js"
const CHANNEL = "100000000000000001", GUILD = "100000000000000002", MESSAGE = "100000000000000003", USER = "100000000000000004", REPLY = "100000000000000005", AUTHOR = "100000000000000006"
const DIGEST = `hmac-sha256:${"a".repeat(64)}`
const PRIVATE = "Private silent embed title"
function request(reply = false, notify = false) { return { action: "create" as const, delivery: "silent" as const, channelId: CHANNEL, content: notify ? `Reviewed <@${USER}>` : "Reviewed plain caption", embeds: [{ title: PRIVATE }], notifyUserIds: notify ? [USER] : [], notifyReplyAuthor: reply, ...(reply ? { replyToMessageId: REPLY } : {}), operationKey: "silent-embed-protocol-operation" } }
type Value = ReturnType<typeof request>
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
}async function fixture(context: test.TestContext) {
  const config = loadFixtureConfig({ token: "synthetic-silent-mcp-token", capabilities: { embedMessages: true }, scopes: { embedMessageChannelIds: [CHANNEL] }, tools: { toolsets: ["embed-messages"] } })
  const calls = { plans: [] as { value: Value; signal: AbortSignal | undefined }[], executes: [] as { value: Value; digest: string; signal: AbortSignal | undefined }[] }
  const control = { planPatch: {} as Record<string, unknown>, resultPatch: {} as Record<string, unknown>, verifyPatch: {} as Record<string, unknown>, planFailure: null as unknown, executeFailure: null as unknown, verifyFailure: null as unknown, onPlan: null as ((value: Value) => void) | null }
  const result = (value: Value, digest: string) => ({ action: "create", activityId: "silent-embed-protocol-activity", channelId: CHANNEL, guildId: GUILD, messageId: MESSAGE, operationKeyHash: operationKeyHash(value.operationKey), planDigest: digest, readbackMatched: true, responseMatched: true, schemaVersion: 1, status: "completed", url: `https://discord.com/channels/${GUILD}/${CHANNEL}/${MESSAGE}` })
  const service = { describePolicy: () => new ScopePolicy(config).describe(), async planEmbedMessage(value: Value, options?: { signal?: AbortSignal }) {
    if ("embedFormat" in value && value.embedFormat === "timed-rich") throw new Error("Unexpected timed embed plan in silent fixture")
    calls.plans.push({ value, signal: options?.signal }); if (control.planFailure) throw control.planFailure; control.onPlan?.(value)
    const review = reviewEmbedPresentation({ content: value.content, embeds: value.embeds }, value.notifyUserIds)
    return { action: "create", ...(Object.hasOwn(value, "delivery") ? { delivery: value.delivery } : {}), applicationId: config.expectedApplicationId, botId: config.expectedBotId, channel: { guildId: GUILD, id: value.channelId, parentId: null, type: 0 }, createdAt: "2026-11-24T00:00:00.000Z", current: null, digest: DIGEST, guild: { id: GUILD, name: "Untrusted reviewed guild label" }, messageContentIntent: "enabled", notificationAuthorization: { replyAuthor: value.notifyReplyAuthor ? { authorization: "direct", userId: AUTHOR } : null, reviewRequired: false, userMentions: { authorization: "direct", allowlistedUserIds: value.notifyUserIds, reviewedUserIds: [] } }, notificationUserIds: review.notificationUserIds, notifyReplyAuthor: value.notifyReplyAuthor, operationKeyHash: operationKeyHash(value.operationKey), permission: { administrator: false, appliedRoleIds: [GUILD], canReadMessages: true, confidence: "complete", effectivePermissionNames: ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "EMBED_LINKS", "SEND_MESSAGES"], effectivePermissions: "84992", permissionSourceChannelId: CHANNEL, privateThreadAccess: "not-applicable", requiredPermissionNames: ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "EMBED_LINKS", "SEND_MESSAGES"] }, privacy: { durableRecords: "content-free", omittedFields: ["attachmentUrls", "embedLayouts", "embedText", "messageContent", "mentionProfiles", "nonce", "notificationUserIds", "parsedUserMentionIds", "rawOperationKey", "rawPayloads", "replyAuthorId"], planPersistence: "none", rawPayloads: "omitted" }, reply: value.replyToMessageId ? { authorId: AUTHOR, messageId: value.replyToMessageId, type: 0 } : null, schemaVersion: 1, status: "planned", target: { aggregateCharacters: review.aggregateCharacters, contentCharacters: review.contentCharacters, counts: review.counts, messageId: null, presentation: review.presentation, preview: review.preview, requestBytes: review.requestBytes, suppressedUserMentionIds: review.suppressedUserMentionIds }, warnings: review.warnings, writeRequired: true, ...control.planPatch }
  }, async executeEmbedMessage(value: Value, digest: string, options?: { signal?: AbortSignal }) { calls.executes.push({ value, digest, signal: options?.signal }); if (control.executeFailure) throw control.executeFailure; return { ...result(value, digest), ...control.resultPatch } }, async verifyEmbedMessage(value: Value) { if (control.verifyFailure) throw control.verifyFailure; return { action: "create", activityId: "silent-embed-protocol-activity", channelId: CHANNEL, guildId: GUILD, messageId: MESSAGE, operationKeyHash: operationKeyHash(value.operationKey), planDigest: DIGEST, readbackMatched: true, reason: null, receiptStatus: "completed", requestMatched: true, schemaVersion: 1, status: "verified", timestamp: "2026-11-24T00:00:00.000Z", url: `https://discord.com/channels/${GUILD}/${CHANNEL}/${MESSAGE}`, ...control.verifyPatch } } }
  const input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config, service: service as unknown as ConnectorService, stdin: input, stdout: output, stderr: { write: () => true }, requestStateKey: new Uint8Array(32).fill(31) })
  const client = new Client({ name: "silent-embed-protocol-test", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  await client.connect(streamTransport(input, output)); context.after(async () => { await client.close(); await server.close() })
  return { config, client, calls, control, service }
}
function data(value: unknown): Record<string, unknown> { assert.ok(value && typeof value === "object" && "structuredContent" in value); return value.structuredContent as Record<string, unknown> }
function stateOf(value: unknown): string { assert.ok(value && typeof value === "object" && "requestState" in value && typeof value.requestState === "string"); return value.requestState }
function invoke(client: Client, value: unknown, state?: string, response?: unknown) { return client.request({ method: "tools/call", params: { name: "execute_embed_message", arguments: value as Record<string, unknown>, ...(state === undefined ? {} : { requestState: state }), ...(response === undefined ? {} : { inputResponses: { confirm_embed_message: response } }) } }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true }) }
const APPROVAL = { action: "accept", content: { approve: true } }
const originalFetch = globalThis.fetch; let globalCalls = 0
test.before(() => { globalThis.fetch = (async () => { globalCalls++; throw Error("Global fetch forbidden") }) as typeof fetch })
test.after(() => { globalThis.fetch = originalFetch; assert.equal(globalCalls, 0) })

test("silent embed protocol admits the create selector and reviews notifications separately", async context => {
  const f = await fixture(context)
  for (const value of [request(), request(true), request(false, true), request(true, true)]) {
    const plan = await f.client.callTool({ name: "plan_embed_message", arguments: value }); assert.notEqual(plan.isError, true, JSON.stringify(plan)); assert.equal(data(plan).delivery, "silent")
    const first = await invoke(f.client, value); assert.equal(first.resultType, "input_required", JSON.stringify(first))
    const review = JSON.stringify(first); assert.match(review, /4096/u); assert.match(review, /tts.*false|TTS.*false/u); assert.match(review, /push.*desktop|desktop.*push/iu); assert.match(review, /badge/iu); assert.match(review, /unverified/iu)
    if (value.notifyReplyAuthor) { assert.ok(review.includes(REPLY)); assert.ok(review.includes(AUTHOR)) }
    if (value.notifyUserIds.length) assert.ok(review.includes(USER))
    const state = JSON.parse(Buffer.from(stateOf(first).split(".")[1]!, "base64url").toString()).p
    assert.deepEqual(Object.keys(state).sort(), ["action", "planDigest", "requestDigest"]); assert.equal(state.action, "silent-embed-create"); assert.doesNotMatch(JSON.stringify(state), /Private|caption|presentation|operationKey|embeds/u)
    assert.equal(data(await invoke(f.client, value, stateOf(first), APPROVAL)).status, "completed")
  }
  assert.equal(f.calls.executes.length, 4); assert.ok(f.calls.executes.every(call => call.digest === DIGEST && call.signal instanceof AbortSignal))
})

test("silent embed schema refuses edits, invalid selectors and caller flags before facade access", async context => {
  const f = await fixture(context)
  for (const value of [{ ...request(), action: "edit", messageId: MESSAGE }, ...[null, false, "normal", "SILENT"].map(delivery => ({ ...request(), delivery })), { ...request(), flags: 4096 }, { ...request(), tts: false }]) {
    for (const name of ["plan_embed_message", "verify_embed_message", "execute_embed_message"]) assert.equal((await f.client.callTool({ name, arguments: value })).isError, true)
  }
  assert.equal(f.calls.plans.length, 0); assert.equal(f.calls.executes.length, 0)
})

test("silent embed signed state binds full intent and cannot switch to omitted delivery", async context => {
  const f = await fixture(context), value = request(true, true), first = await invoke(f.client, value)
  const { delivery: _delivery, ...legacy } = value
  for (const changed of [legacy, { ...value, channelId: "100000000000000099" }, { ...value, content: `Different content <@${USER}>` }, { ...value, embeds: [{ title: "Changed title" }] }, { ...value, notifyUserIds: [] }, { ...value, notifyReplyAuthor: false }, { ...value, replyToMessageId: "100000000000000098" }, { ...value, operationKey: "different-silent-operation-key" }, { ...value, planDigest: `hmac-sha256:${"b".repeat(64)}` }]) assert.equal(data(await invoke(f.client, changed, stateOf(first), APPROVAL)).status, "confirmation-invalid", JSON.stringify(changed))
  assert.equal(f.calls.executes.length, 0)
  assert.equal(data(await invoke(f.client, value, stateOf(first), APPROVAL)).status, "completed")
})

test("silent embed decline, stale plans, unsigned approval and foreign server state never execute", async context => {
  const f = await fixture(context), other = await fixture(context), first = await invoke(f.client, request())
  for (const action of ["cancel", "decline"]) assert.equal(data(await invoke(f.client, request(), stateOf(first), { action })).status, "confirmation-declined")
  assert.equal(data(await invoke(f.client, { ...request(), planDigest: DIGEST }, undefined, APPROVAL)).status, "confirmation-invalid")
  assert.equal(data(await invoke(f.client, { ...request(), planDigest: `hmac-sha256:${"b".repeat(64)}` })).status, "plan-changed")
  assert.equal(data(await invoke(other.client, request(), stateOf(first), APPROVAL)).status, "confirmation-invalid")
  assert.equal(f.calls.executes.length + other.calls.executes.length, 0)
})

test("omitted embed delivery retains the legacy full signed payload", async context => {
  const f = await fixture(context), { delivery: _delivery, ...legacy } = request(), first = await invoke(f.client, legacy)
  const payload = JSON.parse(Buffer.from(stateOf(first).split(".")[1]!, "base64url").toString()).p
  assert.deepEqual(Object.keys(payload).sort(), ["action", "channelId", "notifyReplyAuthor", "notifyUserIds", "operationKeyHash", "planDigest", "presentation", "replyToMessageId"])
  assert.equal(payload.action, "create"); assert.equal(Object.hasOwn(payload, "delivery"), false)
})

test("selected silent plans are closed, pin-bound and can never claim a no-op", async context => {
  for (const patch of [{ writeRequired: false, status: "already-current" }, { delivery: undefined }, { applicationId: "900000000000000099" }, { botId: "900000000000000099" }, { channel: { guildId: GUILD, id: "100000000000000099", parentId: null, type: 0 } }, { guild: { id: GUILD, name: "Reviewed", privateProfile: "SILENT_PRIVATE_PROFILE" } }]) {
    const f = await fixture(context); f.control.planPatch = patch
    const result = await f.client.callTool({ name: "plan_embed_message", arguments: request() }); assert.equal(result.isError, true); assert.doesNotMatch(JSON.stringify(result), /SILENT_PRIVATE_PROFILE/u)
    const confirmation = await invoke(f.client, request()); assert.notEqual(confirmation.resultType, "input_required"); assert.equal(f.calls.executes.length, 0)
  }
})

test("silent result and verification DTOs cannot echo arbitrary payloads or foreign targets", async context => {
  const f = await fixture(context)
  for (const patch of [{ privatePayload: "SILENT_PRIVATE_RESULT" }, { status: "already-current" }, { channelId: "100000000000000099" }, { planDigest: `hmac-sha256:${"f".repeat(64)}` }, { url: "https://private.example/result" }]) {
    const first = await invoke(f.client, request()); f.control.resultPatch = patch
    const result = await invoke(f.client, request(), stateOf(first), APPROVAL); assert.equal((result as { isError?: boolean }).isError, true); assert.doesNotMatch(JSON.stringify(result), /SILENT_PRIVATE_RESULT|private\.example/u)
  }
  for (const patch of [{ privatePayload: "SILENT_PRIVATE_VERIFY" }, { channelId: "100000000000000099" }, { requestMatched: false }, { readbackMatched: false }, { receiptStatus: "uncertain" }]) {
    f.control.verifyPatch = patch
    const result = await f.client.callTool({ name: "verify_embed_message", arguments: request() }); assert.equal(result.isError, true); assert.doesNotMatch(JSON.stringify(result), /SILENT_PRIVATE_VERIFY/u)
  }
})

test("silent facade exceptions stay private and useful failure context requires the active digest and channel", async context => {
  const f = await fixture(context)
  f.control.planFailure = Error("SILENT_PRIVATE_EXCEPTION")
  for (const result of [await f.client.callTool({ name: "plan_embed_message", arguments: request() }), await invoke(f.client, request())]) { assert.equal((result as { isError?: boolean }).isError, true); assert.doesNotMatch(JSON.stringify(result), /SILENT_PRIVATE_EXCEPTION/u) }
  f.control.planFailure = null; f.control.verifyFailure = Error("SILENT_PRIVATE_EXCEPTION")
  const verification = await f.client.callTool({ name: "verify_embed_message", arguments: request() }); assert.equal(verification.isError, true); assert.doesNotMatch(JSON.stringify(verification), /SILENT_PRIVATE_EXCEPTION/u)
  const first = await invoke(f.client, request())
  f.control.executeFailure = Error("SILENT_PRIVATE_EXCEPTION")
  const raw = await invoke(f.client, request(), stateOf(first), APPROVAL); assert.equal((raw as { isError?: boolean }).isError, true); assert.doesNotMatch(JSON.stringify(raw), /SILENT_PRIVATE_EXCEPTION/u)
  const base = { action: "create", activityId: "silent-embed-protocol-activity", channelId: CHANNEL, guildId: GUILD, messageId: null, operationKeyHash: operationKeyHash(request().operationKey), planDigest: DIGEST, readbackMatched: null, responseMatched: null, error: "Error", operationRecordError: null, activityRecordError: null, schemaVersion: 1, status: "uncertain" }
  f.control.executeFailure = new EmbedMessageExecutionError("SILENT_PRIVATE_EXCEPTION", base)
  const safe = await invoke(f.client, request(), stateOf(first), APPROVAL); assert.equal(data(safe).status, "outcome-uncertain"); assert.doesNotMatch(JSON.stringify(safe), /SILENT_PRIVATE_EXCEPTION/u)
  f.control.executeFailure = new EmbedMessageExecutionError("Private failed GET", { ...base, messageId: MESSAGE, responseMatched: true })
  assert.equal(data(await invoke(f.client, request(), stateOf(first), APPROVAL)).status, "outcome-uncertain")
  for (const patch of [{ channelId: "100000000000000099" }, { planDigest: `hmac-sha256:${"f".repeat(64)}` }, { error: "SILENT_PRIVATE_EXCEPTION" }, { raw: "SILENT_PRIVATE_EXCEPTION" }, { status: "failed", messageId: MESSAGE, responseMatched: true, readbackMatched: true }, { readbackMatched: true, responseMatched: null }]) {
    f.control.executeFailure = new EmbedMessageExecutionError("Private failure", { ...base, ...patch })
    const result = await invoke(f.client, request(), stateOf(first), APPROVAL); assert.equal(data(result).status, "error"); assert.doesNotMatch(JSON.stringify(result), /SILENT_PRIVATE_EXCEPTION|100000000000000099|hmac-sha256:ffff/u)
  }
})

test("silent selected request is immutable before the planner and numeric API failures never touch inherited code", async context => {
  const f = await fixture(context)
  f.control.onPlan = value => { Reflect.set(value.embeds[0]!, "title", "UNREVIEWED_SILENT_TITLE"); Reflect.set(value, "delivery", "normal") }
  const plan = await f.client.callTool({ name: "plan_embed_message", arguments: request() }); assert.notEqual(plan.isError, true); assert.equal(data(plan).delivery, "silent"); assert.doesNotMatch(JSON.stringify(plan), /UNREVIEWED_SILENT_TITLE/u)
  f.control.onPlan = null
  const api = new DiscordApiError({ status: 403, method: "GET", route: "/private-silent-route", message: "SILENT_PRIVATE_EXCEPTION" }); let callbacks = 0
  f.control.onPlan = () => { Object.defineProperty(Object.prototype, "code", { configurable: true, get() { callbacks++; throw Error("SILENT_PRIVATE_CODE_GETTER") } }); throw api }
  let result: unknown
  try { result = await f.client.callTool({ name: "plan_embed_message", arguments: request() }) } finally { Reflect.deleteProperty(Object.prototype, "code") }
  assert.equal(callbacks, 0); assert.doesNotMatch(JSON.stringify(result), /SILENT_PRIVATE_EXCEPTION|SILENT_PRIVATE_CODE_GETTER|private-silent-route/u)
  f.control.onPlan = null
  f.control.planFailure = new DiscordApiError({ status: 429, code: 50013, retryAfterMs: 250, method: "POST", route: "/private-silent-route", message: "SILENT_PRIVATE_EXCEPTION" })
  const numeric = await f.client.callTool({ name: "plan_embed_message", arguments: request() })
  assert.equal(data(numeric).status, "rate-limited")
  assert.match(JSON.stringify(numeric), /"code":50013/u); assert.match(JSON.stringify(numeric), /"retryAfterMs":250/u)
  assert.doesNotMatch(JSON.stringify(numeric), /SILENT_PRIVATE_EXCEPTION|private-silent-route/u)
})


test("silent selected ports retain their real receiver without reading function metadata", async context => {
  const f = await fixture(context)
  let callbacks = 0
  for (const name of ["planEmbedMessage", "executeEmbedMessage", "verifyEmbedMessage"] as const) {
    const method = f.service[name]
    for (const key of ["length", "name"]) Object.defineProperty(method, key, { configurable: true, get() { callbacks++; throw Error("SILENT_PRIVATE_FUNCTION_METADATA") } })
  }
  const planned = await f.client.callTool({ name: "plan_embed_message", arguments: request() })
  assert.notEqual(planned.isError, true)
  const first = await invoke(f.client, request())
  assert.equal(data(await invoke(f.client, request(), stateOf(first), APPROVAL)).status, "completed")
  assert.equal(data(await f.client.callTool({ name: "verify_embed_message", arguments: request() })).status, "verified")
  assert.equal(callbacks, 0)
})

test("legacy confirmation cannot inherit a silent selector installed while displaying its guild label", async context => {
  const f = await fixture(context), { delivery: _delivery, ...legacy } = request()
  let selectorCallbacks = 0, labelReads = 0
  f.control.planPatch = { guild: { id: GUILD, get name() {
    labelReads++
    Object.defineProperty(Object.prototype, "delivery", { configurable: true, get() { selectorCallbacks++; return "silent" } })
    return "Reviewed legacy guild"
  } } }
  let first: Awaited<ReturnType<typeof invoke>>
  try { first = await invoke(f.client, legacy) } finally { Reflect.deleteProperty(Object.prototype, "delivery") }
  assert.equal(first.resultType, "input_required")
  assert.equal(labelReads, 1)
  assert.equal(selectorCallbacks, 0)
  assert.doesNotMatch(JSON.stringify(first), /SUPPRESS_NOTIFICATIONS|Silent delivery requests/u)
})

test("legacy confirmation never reads an own delivery accessor returned by the planner", async context => {
  const f = await fixture(context), { delivery: _delivery, ...legacy } = request()
  const original = f.service.planEmbedMessage
  let callbacks = 0
  f.service.planEmbedMessage = async (...args) => {
    const plan = await Reflect.apply(original, f.service, args)
    return Object.defineProperty(plan, "delivery", { enumerable: true, get() { callbacks++; throw Error("SILENT_PRIVATE_PLAN_SELECTOR") } })
  }
  const first = await invoke(f.client, legacy)
  assert.equal(callbacks, 0)
  assert.equal(first.resultType, "input_required")
  assert.doesNotMatch(JSON.stringify(first), /SILENT_PRIVATE_PLAN_SELECTOR|SUPPRESS_NOTIFICATIONS/u)
})
