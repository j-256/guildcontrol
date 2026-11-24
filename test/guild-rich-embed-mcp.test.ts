import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { runGuildControlServer } from "../src/mcp.js"
import type { ConnectorService } from "../src/service.js"
import { ScopePolicy } from "../src/policy.js"
import { operationKeyHash } from "../src/operation-store.js"
import { EmbedMessageExecutionError, DiscordApiError } from "../src/errors.js"
import { loadFixtureConfig } from "./config-fixture.js"
const CHANNEL = "100000000000000001", GUILD = "100000000000000002", MESSAGE = "100000000000000003", USER = "100000000000000004", REPLY = "100000000000000005", AUTHOR = "100000000000000006"
const DIGEST = `hmac-sha256:${"a".repeat(64)}`
const PRIVATE = "Private guild rich title"
const URLS = { titleUrl: "https://links.example.test/title?reviewed=exact", authorUrl: "https://links.example.test/author", authorIconUrl: "https://media.example.test/author.png", imageUrl: "https://media.example.test/image.png", thumbnailUrl: "http://media.example.test/thumb.png", footerIconUrl: "https://media.example.test/footer.png" }
type RichRequest = { action: "create" | "edit"; embedFormat: "rich"; channelId: string; messageId?: string; content?: string; embeds: Record<string, unknown>[]; notifyUserIds: string[]; notifyReplyAuthor?: boolean; replyToMessageId?: string; delivery?: "silent"; operationKey: string }
function request(action: "create" | "edit" = "create", extra: Record<string, unknown> = {}): RichRequest {
  return { action, embedFormat: "rich", channelId: CHANNEL, ...(action === "edit" ? { messageId: MESSAGE } : { notifyReplyAuthor: false }), embeds: [{ title: PRIVATE, authorName: "Reviewed author", footerText: "Reviewed footer", ...URLS }], notifyUserIds: [], operationKey: "guild-rich-protocol-operation", ...extra } as RichRequest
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
  const config = loadFixtureConfig({ token: "synthetic-guild-rich-mcp-token", capabilities: { embedMessages: true }, scopes: { embedMessageChannelIds: [CHANNEL] }, tools: { toolsets: ["embed-messages"] } })
  const calls = { plans: [] as RichRequest[], executes: [] as { request: RichRequest; digest: string; signal: AbortSignal | undefined }[] }
  const control = { planPatch: {} as Record<string, unknown>, resultPatch: {} as Record<string, unknown>, verifyPatch: {} as Record<string, unknown>, planFailure: null as unknown, executeFailure: null as unknown, verifyFailure: null as unknown, onPlan: null as ((value: RichRequest) => void) | null, currentCaption: "Existing reviewed caption", currentEmbeds: [{ title: "Existing rich embed", imageUrl: URLS.imageUrl }] as Record<string, unknown>[], currentMentions: [] as string[], noop: false }
  async function presentation(embeds: Record<string, unknown>[], caption: string) {
    const codec = await import("../src/guild-rich-embed.js")
    if (!embeds.length) return { presentation: { content: caption || null, embeds: [] }, preview: `Content: ${JSON.stringify(caption)}\n`, aggregateCharacters: 0, counts: { embeds: 0, fields: 0 }, contentCharacters: [...caption].length, requestBytes: Buffer.byteLength(JSON.stringify({ content: caption, embeds: [] })) }
    const layout = codec.normalizeGuildRichEmbedLayout(embeds), review = codec.reviewGuildRichEmbedLayout(layout)
    return { presentation: { content: caption || null, embeds: layout.embeds }, preview: `Content: ${JSON.stringify(caption)}\n${review.text}`, aggregateCharacters: review.aggregateCharacters, counts: review.counts, contentCharacters: [...caption].length, requestBytes: Buffer.byteLength(JSON.stringify({ content: caption, embeds: codec.compileNormalizedGuildRichEmbedLayout(layout) })) }
  }
  const service = { describePolicy: () => new ScopePolicy(config).describe(), async planEmbedMessage(value: RichRequest) {
    calls.plans.push(value); if (control.planFailure) throw control.planFailure; control.onPlan?.(value)
    const caption = value.content === undefined ? value.action === "edit" ? control.currentCaption : "" : value.content
    const target = await presentation(value.embeds, caption), current = value.action === "edit" ? await presentation(control.currentEmbeds, control.currentCaption) : null
    return { action: value.action, embedFormat: "rich", ...(Object.hasOwn(value, "delivery") ? { delivery: value.delivery } : {}), applicationId: config.expectedApplicationId, botId: config.expectedBotId, channel: { guildId: GUILD, id: value.channelId, parentId: null, type: 0 }, createdAt: "2026-11-24T00:00:00.000Z", current: current ? { flags: 0, messageId: MESSAGE, parsedUserMentionIds: control.currentMentions, pinned: false, presentation: current.presentation, preview: current.preview, timestamp: "2026-11-24T00:00:00.000Z" } : null, digest: DIGEST, guild: { id: GUILD, name: "Reviewed guild label" }, messageContentIntent: "enabled", notificationAuthorization: { replyAuthor: value.notifyReplyAuthor ? { authorization: "direct", userId: AUTHOR } : null, reviewRequired: false, userMentions: { authorization: "direct", allowlistedUserIds: value.notifyUserIds, reviewedUserIds: [] } }, notificationUserIds: value.notifyUserIds, notifyReplyAuthor: value.notifyReplyAuthor ?? false, operationKeyHash: operationKeyHash(value.operationKey), permission: { administrator: false, appliedRoleIds: [GUILD], canReadMessages: true, confidence: "complete", effectivePermissionNames: ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "EMBED_LINKS", "SEND_MESSAGES"], effectivePermissions: "84992", permissionSourceChannelId: CHANNEL, privateThreadAccess: "not-applicable", requiredPermissionNames: ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "EMBED_LINKS", "SEND_MESSAGES"] }, privacy: { durableRecords: "content-free", omittedFields: ["attachmentUrls", "embedLayouts", "embedText", "messageContent", "mentionProfiles", "nonce", "notificationUserIds", "parsedUserMentionIds", "rawOperationKey", "rawPayloads", "replyAuthorId"], planPersistence: "none", rawPayloads: "omitted" }, reply: value.replyToMessageId ? { authorId: AUTHOR, messageId: value.replyToMessageId, type: 0 } : null, schemaVersion: 1, status: control.noop ? "already-current" : "planned", target: { ...target, messageId: value.action === "edit" ? MESSAGE : null, suppressedUserMentionIds: [] }, warnings: ["Every authored destination is disclosed to Discord and channel viewers; remote media effects are unverified"], writeRequired: !control.noop, ...control.planPatch }
  }, async executeEmbedMessage(value: RichRequest, digest: string, options?: { signal?: AbortSignal }) { calls.executes.push({ request: value, digest, signal: options?.signal }); if (control.executeFailure) throw control.executeFailure; return { action: value.action, activityId: control.noop ? null : "guild-rich-protocol-activity", channelId: CHANNEL, guildId: GUILD, messageId: MESSAGE, operationKeyHash: operationKeyHash(value.operationKey), planDigest: digest, readbackMatched: true, responseMatched: true, schemaVersion: 1, status: control.noop ? "already-current" : "completed", url: `https://discord.com/channels/${GUILD}/${CHANNEL}/${MESSAGE}`, ...control.resultPatch } }, async verifyEmbedMessage(value: RichRequest) { if (control.verifyFailure) throw control.verifyFailure; return { action: value.action, activityId: "guild-rich-protocol-activity", channelId: CHANNEL, guildId: GUILD, messageId: MESSAGE, operationKeyHash: operationKeyHash(value.operationKey), planDigest: DIGEST, readbackMatched: true, reason: null, receiptStatus: "completed", requestMatched: true, schemaVersion: 1, status: "verified", timestamp: "2026-11-24T00:00:00.000Z", url: `https://discord.com/channels/${GUILD}/${CHANNEL}/${MESSAGE}`, ...control.verifyPatch } } } as unknown as ConnectorService
  const input = new PassThrough(), output = new PassThrough(), server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: () => true }, requestStateKey: new Uint8Array(32).fill(43) })
  const client = new Client({ name: "guild-rich-protocol", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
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

test("guild rich CREATE reviews all six destinations and independent ordinary or silent reply notifications", async context => {
  const f = await fixture(context)
  for (const silent of [false, true]) for (const reply of [false, true]) for (const notify of [false, true]) {
    const value = request("create", { ...(silent ? { delivery: "silent" } : {}), ...(reply ? { replyToMessageId: REPLY, notifyReplyAuthor: true } : {}), ...(notify ? { content: `Reviewed <@${USER}>`, notifyUserIds: [USER] } : {}) })
    const plan = await f.client.callTool({ name: "plan_embed_message", arguments: value }); assert.notEqual(plan.isError, true, JSON.stringify(plan)); assert.equal(data(plan).embedFormat, "rich")
    const first = await invoke(f.client, value); assert.equal(first.resultType, "input_required", JSON.stringify(first))
    const review = JSON.stringify(first)
    for (const url of Object.values(URLS)) assert.ok(review.includes(url), url)
    assert.match(review, /origin/iu); assert.match(review, /HTTP/iu); assert.match(review, /Discord/iu); assert.match(review, /unverified/iu); assert.match(review, /footer/iu)
    if (silent) assert.match(review, /4096/u)
    const payload = JSON.parse(Buffer.from(stateOf(first).split(".")[1]!, "base64url").toString()).p
    assert.deepEqual(Object.keys(payload).sort(), ["action", "planDigest", "requestDigest"]); assert.equal(payload.action, "guild-rich-embed-create"); assert.doesNotMatch(JSON.stringify(payload), /example|Private|presentation|operationKey|embeds/u)
    assert.equal(data(await invoke(f.client, value, stateOf(first), APPROVAL)).status, "completed")
  }
  assert.equal(f.calls.executes.length, 8)
})

test("guild rich EDIT reviews preserved caption versus explicit replacement and empty clearing", async context => {
  const f = await fixture(context)
  for (const content of [undefined, "Replacement caption", "", "  "]) {
    const value = request("edit", content === undefined ? {} : { content }), first = await invoke(f.client, value)
    assert.equal(first.resultType, "input_required", JSON.stringify(first)); const review = JSON.stringify(first)
    assert.match(review, content === undefined ? /preserv/iu : /replace|clear/iu)
    assert.ok(review.includes("Existing reviewed caption"))
    const payload = JSON.parse(Buffer.from(stateOf(first).split(".")[1]!, "base64url").toString()).p; assert.equal(payload.action, "guild-rich-embed-edit")
    assert.equal(data(await invoke(f.client, value, stateOf(first), APPROVAL)).status, "completed")
  }
})

test("guild rich input alternatives refuse invalid selectors, foreign fields and edit-only contradictions before facade calls", async context => {
  const f = await fixture(context)
  for (const value of [request("create", { embedFormat: null }), request("create", { embedFormat: "static" }), request("edit", { delivery: "silent" }), request("edit", { notifyReplyAuthor: false }), request("edit", { replyToMessageId: REPLY }), request("create", { flags: 4096 }), request("create", { embeds: [{ footerText: "", footerIconUrl: URLS.footerIconUrl }] }), request("create", { embeds: [{ titleUrl: "file:///private" }] })]) for (const name of ["plan_embed_message", "execute_embed_message", "verify_embed_message"]) assert.equal((await f.client.callTool({ name, arguments: value })).isError, true)
  assert.equal(f.calls.plans.length, 0); assert.equal(f.calls.executes.length, 0)
})

test("guild rich compact approval binds exact format, delivery, caption intent, destinations and all execution selectors", async context => {
  const f = await fixture(context), value = request("edit"), first = await invoke(f.client, value)
  for (const changed of [request("edit", { content: "" }), request("edit", { content: "Existing reviewed caption" }), request("edit", { messageId: "100000000000000099" }), request("edit", { channelId: "100000000000000099" }), request("edit", { embeds: [{ title: "Changed rich title" }] }), request("edit", { operationKey: "other-guild-rich-operation" }), { ...value, planDigest: `hmac-sha256:${"f".repeat(64)}` }]) assert.equal(data(await invoke(f.client, changed, stateOf(first), APPROVAL)).status, "confirmation-invalid")
  assert.equal(f.calls.executes.length, 0)
  const create = request(), created = await invoke(f.client, create)
  assert.equal(data(await invoke(f.client, request("create", { delivery: "silent" }), stateOf(created), APPROVAL)).status, "confirmation-invalid")
  const { embedFormat: _format, ...legacy } = request("create", { embeds: [{ title: "Static branch" }] })
  assert.equal(data(await invoke(f.client, legacy, stateOf(created), APPROVAL)).status, "confirmation-invalid")
  assert.equal(data(await invoke(f.client, value, stateOf(first), APPROVAL)).status, "completed")
})

test("guild rich signed approval refuses decline, unsigned, stale and foreign-server state", async context => {
  const f = await fixture(context), value = request(), first = await invoke(f.client, value)
  assert.equal(data(await invoke(f.client, value, stateOf(first), { action: "decline" })).status, "confirmation-declined")
  assert.equal(data(await invoke(f.client, { ...value, planDigest: DIGEST }, undefined, APPROVAL)).status, "confirmation-invalid")
  assert.equal(data(await invoke(f.client, { ...value, planDigest: `hmac-sha256:${"f".repeat(64)}` })).status, "plan-changed")
  const foreign = await fixture(context); assert.equal(data(await invoke(foreign.client, value, stateOf(first), APPROVAL)).status, "confirmation-invalid")
  assert.equal(f.calls.executes.length, 0); assert.equal(foreign.calls.executes.length, 0)
})

test("guild rich edit no-op skips approval only for a complete exact notification-free current presentation", async context => {
  const f = await fixture(context), value = request("edit")
  f.control.currentEmbeds = value.embeds; f.control.noop = true
  assert.equal(data(await invoke(f.client, value)).status, "already-current"); assert.equal(f.calls.executes.length, 1)
  for (const patch of [{ current: null }, { action: "create" }, { writeRequired: false, status: "planned" }]) { f.control.planPatch = patch; const result = await invoke(f.client, value); assert.equal((result as { isError?: boolean }).isError, true); assert.equal(f.calls.executes.length, 1) }
})

test("guild rich plans are closed, identity/target-bound and caption-effect checked", async context => {
  for (const patch of [{ applicationId: "900000000000000099" }, { embedFormat: undefined }, { writeRequired: false, status: "already-current" }, { guild: { id: GUILD, name: "Reviewed", privateProfile: "PRIVATE_GUILD_PROFILE" } }, { current: { privatePayload: "PRIVATE_GUILD_PROFILE" } }]) {
    const f = await fixture(context); f.control.planPatch = patch
    const result = await f.client.callTool({ name: "plan_embed_message", arguments: request() }); assert.equal(result.isError, true); assert.doesNotMatch(JSON.stringify(result), /PRIVATE_GUILD_PROFILE/u)
  }
})

test("guild rich selected result and verify DTOs are private and exact-target bound", async context => {
  const f = await fixture(context), value = request("edit"), first = await invoke(f.client, value)
  for (const patch of [{ messageId: "100000000000000099" }, { channelId: "100000000000000099" }, { planDigest: `hmac-sha256:${"f".repeat(64)}` }, { privatePayload: "PRIVATE_GUILD_RESULT" }, { status: "already-current", activityId: "false-noop" }, { status: "already-current", activityId: null }]) { f.control.resultPatch = patch; const result = await invoke(f.client, value, stateOf(first), APPROVAL); assert.equal((result as { isError?: boolean }).isError, true); assert.doesNotMatch(JSON.stringify(result), /PRIVATE_GUILD_RESULT/u) }
  for (const patch of [{ privatePayload: "PRIVATE_GUILD_VERIFY" }, { messageId: "100000000000000099" }, { readbackMatched: false }, { requestMatched: false }, { receiptStatus: "uncertain" }]) { f.control.verifyPatch = patch; const result = await f.client.callTool({ name: "verify_embed_message", arguments: value }); assert.equal(result.isError, true); assert.doesNotMatch(JSON.stringify(result), /PRIVATE_GUILD_VERIFY/u) }
})

test("guild rich exceptions and typed failures retain only coherent active execution context", async context => {
  const f = await fixture(context), value = request("edit")
  f.control.planFailure = Error("PRIVATE_GUILD_EXCEPTION")
  for (const result of [await f.client.callTool({ name: "plan_embed_message", arguments: value }), await invoke(f.client, value)]) { assert.equal((result as { isError?: boolean }).isError, true); assert.doesNotMatch(JSON.stringify(result), /PRIVATE_GUILD_EXCEPTION/u) }
  f.control.planFailure = null; f.control.verifyFailure = Error("PRIVATE_GUILD_EXCEPTION")
  assert.doesNotMatch(JSON.stringify(await f.client.callTool({ name: "verify_embed_message", arguments: value })), /PRIVATE_GUILD_EXCEPTION/u)
  const first = await invoke(f.client, value), base = { action: "edit", schemaVersion: 1, activityId: "guild-rich-protocol-activity", channelId: CHANNEL, guildId: GUILD, messageId: MESSAGE, operationKeyHash: operationKeyHash(value.operationKey), planDigest: DIGEST, status: "uncertain", responseMatched: true, readbackMatched: null, error: "DiscordApiError.403.50013", operationRecordError: null, activityRecordError: null }
  f.control.executeFailure = new EmbedMessageExecutionError("PRIVATE_GUILD_EXCEPTION", base)
  assert.equal(data(await invoke(f.client, value, stateOf(first), APPROVAL)).status, "outcome-uncertain")
  for (const patch of [{ messageId: "100000000000000099" }, { planDigest: `hmac-sha256:${"f".repeat(64)}` }, { privatePayload: "PRIVATE_GUILD_EXCEPTION" }, { status: "failed", responseMatched: true }, { responseMatched: null, readbackMatched: true }]) { f.control.executeFailure = new EmbedMessageExecutionError("PRIVATE_GUILD_EXCEPTION", { ...base, ...patch }); const result = await invoke(f.client, value, stateOf(first), APPROVAL); assert.equal(data(result).status, "error"); assert.doesNotMatch(JSON.stringify(result), /PRIVATE_GUILD_EXCEPTION/u) }
})

test("guild rich captures requests, methods and fixed numeric errors without inherited callbacks", async context => {
  const f = await fixture(context)
  f.control.onPlan = value => { Reflect.set(value.embeds[0]!, "title", "UNREVIEWED_GUILD_TITLE"); Reflect.set(value, "embedFormat", "static") }
  const plan = await f.client.callTool({ name: "plan_embed_message", arguments: request() }); assert.notEqual(plan.isError, true); assert.doesNotMatch(JSON.stringify(plan), /UNREVIEWED_GUILD_TITLE/u)
  f.control.onPlan = null
  let callbacks = 0
  for (const name of ["planEmbedMessage", "executeEmbedMessage", "verifyEmbedMessage"] as const) for (const key of ["length", "name"]) Object.defineProperty(f.service[name], key, { configurable: true, get() { callbacks++; throw Error("PRIVATE_GUILD_METADATA") } })
  const first = await invoke(f.client, request()); assert.equal(data(await invoke(f.client, request(), stateOf(first), APPROVAL)).status, "completed")
  const api = new DiscordApiError({ status: 429, code: 50013, retryAfterMs: 250, method: "POST", route: "/private-guild-rich-route", message: "PRIVATE_GUILD_EXCEPTION" }); f.control.planFailure = api
  const numeric = await f.client.callTool({ name: "plan_embed_message", arguments: request() }); assert.equal(data(numeric).status, "rate-limited"); assert.match(JSON.stringify(numeric), /"code":50013/u); assert.doesNotMatch(JSON.stringify(numeric), /private-guild-rich-route|PRIVATE_GUILD_EXCEPTION/u)
  f.control.planFailure = null; f.control.onPlan = () => { Object.defineProperty(Object.prototype, "code", { configurable: true, get() { callbacks++; throw Error("PRIVATE_GUILD_CODE") } }); throw api }
  let result: unknown
  try { result = await f.client.callTool({ name: "plan_embed_message", arguments: request() }) } finally { Reflect.deleteProperty(Object.prototype, "code") }
  assert.equal(callbacks, 0); assert.doesNotMatch(JSON.stringify(result), /PRIVATE_GUILD_CODE|PRIVATE_GUILD_EXCEPTION/u)
})

test("guild rich fresh no-op refuses a completed write result and false no-write summary", async context => {
  const f = await fixture(context), value = request("edit")
  f.control.currentEmbeds = value.embeds
  f.control.noop = true
  f.control.resultPatch = { status: "completed", activityId: "forged-completed-write" }
  const result = await invoke(f.client, value)
  assert.equal((result as { isError?: boolean }).isError, true)
  assert.equal(data(result).status, "error")
  assert.doesNotMatch(JSON.stringify(result), /no write or durable record was made|forged-completed-write/u)
})
