import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient, type CreateGuildRichEmbedMessageInput } from "../src/discord-client.js"
import { DiscordApiError } from "../src/errors.js"
import { compileNormalizedGuildRichEmbedLayout, normalizeGuildRichEmbedLayout } from "../src/guild-rich-embed.js"
const CHANNEL = "100000000000000001", MESSAGE = "100000000000000002", GUILD = "100000000000000003", USER = "100000000000000004"
const PRIVATE = "private-guild-rich-native-value"
const embeds = () => compileNormalizedGuildRichEmbedLayout(normalizeGuildRichEmbedLayout([{ title: "Reviewed", authorName: "Author", footerText: "Footer", titleUrl: "https://example.invalid/title", authorUrl: "https://example.invalid/author", authorIconUrl: "https://example.invalid/icon", imageUrl: "https://example.invalid/image", thumbnailUrl: "https://example.invalid/thumb", footerIconUrl: "https://example.invalid/footer" }]))
const input = (): CreateGuildRichEmbedMessageInput => ({ allowedMentions: { parse: [], replied_user: false }, embeds: embeds(), nonce: "guild_rich_nonce", delivery: "ordinary" })
const raw = () => ({ id: MESSAGE, channel_id: CHANNEL, guild_id: GUILD, embeds: embeds(), flags: 0, tts: false })
function fixture(t: test.TestContext, handler: typeof fetch) {
  let calls = 0, globals = 0, sleeps = 0
  t.mock.method(globalThis, "fetch", async () => { globals++; throw Error("Unexpected global fetch") })
  t.after(() => { assert.equal(globals, 0); assert.equal(sleeps, 0) })
  return { client: new DiscordClient({ token: "synthetic-guild-rich-token", maxRetries: 3, sleep: async () => { sleeps++; throw Error("Unexpected retry") }, fetchImplementation: async (url, init) => { calls++; return handler(url, init) } }), calls: () => calls }
}
function privateError(error: unknown): boolean {
  assert.ok(error instanceof Error); assert.equal(error.cause, undefined)
  assert.doesNotMatch(String(error) + JSON.stringify(error), /private-guild-rich-native-value|synthetic-guild-rich-token|100000000000000001|100000000000000002|example\.invalid/u)
  return true
}
test("guild rich native CREATE composes ordinary silent all audience and reply controls", async t => {
  const wires: Record<string, unknown>[] = []
  const f = fixture(t, async (url, init) => {
    assert.equal(String(url), `https://discord.com/api/v10/channels/${CHANNEL}/messages`); assert.equal(init?.method, "POST"); assert.equal(init?.redirect, "error"); assert.equal(Object.getPrototypeOf(init), null)
    assert.equal(new Headers(init.headers).get("X-Audit-Log-Reason"), null)
    wires.push(JSON.parse(String(init.body))); return Response.json(raw())
  })
  assert.equal(typeof f.client.createGuildRichEmbedMessage, "function", "Guild rich creation requires its strict native port")
  for (const delivery of ["ordinary", "silent"] as const) for (const users of [false, true]) for (const reply of [false, true]) for (const notifyReply of [false, true]) {
    const allowedMentions = users ? { users: [USER], replied_user: notifyReply } : { parse: [] as [], replied_user: notifyReply }
    const result = await f.client.createGuildRichEmbedMessage(CHANNEL, { ...input(), delivery, allowedMentions, content: "Exact caption", ...(reply ? { reply: { guildId: GUILD, messageId: MESSAGE } } : {}) })
    assert.deepEqual(wires.at(-1), { allowed_mentions: allowedMentions, content: "Exact caption", embeds: JSON.parse(JSON.stringify(embeds())), enforce_nonce: true, flags: delivery === "silent" ? 4096 : 0, ...(reply ? { message_reference: { channel_id: CHANNEL, fail_if_not_exists: true, guild_id: GUILD, message_id: MESSAGE, type: 0 } } : {}), nonce: "guild_rich_nonce", tts: false })
    assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.embeds))
  }
  assert.equal(f.calls(), 16)
})
test("guild rich native EDIT sends concrete empty caption and fixed ordinary flags; GET does not infer delivery", async t => {
  const f = fixture(t, async (url, init) => {
    assert.equal(String(url), `https://discord.com/api/v10/channels/${CHANNEL}/messages/${MESSAGE}`)
    if (init?.method === "PATCH") assert.deepEqual(JSON.parse(String(init.body)), { allowed_mentions: { parse: [], replied_user: false }, content: "", embeds: JSON.parse(JSON.stringify(embeds())), flags: 0 })
    else { assert.equal(init?.method, "GET"); assert.equal(init.body, undefined) }
    return Response.json({ ...raw(), flags: 4096 })
  })
  await f.client.editGuildRichEmbedMessage(CHANNEL, MESSAGE, { allowedMentions: { parse: [], replied_user: false }, content: "", embeds: embeds() })
  assert.equal((await f.client.getGuildRichEmbedMessage(CHANNEL, MESSAGE)).flags, 4096)
})
test("guild rich native ports require exact200 and never retry failed or transient status", async t => {
  for (const port of ["get", "create", "edit"]) for (const status of [201, 202, 204, 206, 302, 403, 408, 429, 503]) {
    const f = fixture(t, async () => new Response(status === 204 ? null : JSON.stringify({ ...raw(), code: 50013, retry_after: 0.001, message: PRIVATE }), { status, statusText: PRIVATE }))
    const promise = port === "get" ? f.client.getGuildRichEmbedMessage(CHANNEL, MESSAGE) : port === "create" ? f.client.createGuildRichEmbedMessage(CHANNEL, input()) : f.client.editGuildRichEmbedMessage(CHANNEL, MESSAGE, { content: "", embeds: embeds(), allowedMentions: { parse: [], replied_user: false } })
    await assert.rejects(promise, error => { privateError(error); if (status >= 400) { assert.ok(error instanceof DiscordApiError); assert.equal(error.code, 50013) }; return true }); assert.equal(f.calls(), 1)
  }
})
test("guild rich native closed input options and IDs reject before HTTP with callback zero", async t => {
  let callbacks = 0
  const f = fixture(t, async () => { throw Error("Invalid request dispatched") })
  const getter = Object.defineProperty(input(), "delivery", { enumerable: true, get() { callbacks++; return "silent" } })
  for (const value of [{ ...input(), flags: 4096 }, { ...input(), tts: false }, { ...input(), body: {} }, { ...input(), delivery: undefined }, { ...input(), delivery: "default" }, { ...input(), nonce: "" }, { ...input(), embeds: [{ footer: { text: "Footer", proxy_icon_url: "https://example.invalid/icon" } }] }, { ...input(), allowedMentions: { parse: ["everyone"], replied_user: false } }, { ...input(), reply: { guildId: GUILD, messageId: MESSAGE, extra: true } }, getter, new Proxy(input(), { ownKeys() { callbacks++; return [] } })]) await assert.rejects(f.client.createGuildRichEmbedMessage(CHANNEL, value as never), privateError)
  for (const value of [{ embeds: embeds(), allowedMentions: { parse: [], replied_user: false } }, { content: "", embeds: embeds(), allowedMentions: { parse: [], replied_user: false }, delivery: "ordinary" }]) await assert.rejects(f.client.editGuildRichEmbedMessage(CHANNEL, MESSAGE, value as never), privateError)
  for (const options of [{ automaticRateLimitRetry: true }, { body: {} }, { signal: {} }, Object.create(new Proxy({}, { has() { callbacks++; return false } }))]) await assert.rejects(f.client.getGuildRichEmbedMessage(CHANNEL, MESSAGE, options as never), privateError)
  for (const id of ["01", "0", "18446744073709551616", { toString() { callbacks++; return CHANNEL } }]) await assert.rejects(f.client.getGuildRichEmbedMessage(id as never, MESSAGE), privateError)
  assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
})
test("guild rich native strict JSON byte graph and request overhead limits cover complete evidence", async t => {
  const prefix = JSON.stringify({ ...raw(), padding: "" }), padding = 262144 - Buffer.byteLength(prefix)
  const f = fixture(t, async () => new Response(JSON.stringify({ ...raw(), padding: "x".repeat(padding) }), { headers: { "Content-Length": "999999999" } }))
  assert.equal((await f.client.getGuildRichEmbedMessage(CHANNEL, MESSAGE)).id, MESSAGE)
  for (const body of [JSON.stringify({ ...raw(), padding: "x".repeat(padding + 1) }), '{"id":"1","id":"2"}', '[]', '{"x":' + '['.repeat(18) + '0' + ']'.repeat(18) + '}']) {
    const invalid = fixture(t, async () => new Response(body)); await assert.rejects(invalid.client.getGuildRichEmbedMessage(CHANNEL, MESSAGE), privateError)
  }
  const long = "https://e.invalid/" + "x".repeat(1560)
  const many = compileNormalizedGuildRichEmbedLayout(normalizeGuildRichEmbedLayout(Array.from({ length: 10 }, () => ({ titleUrl: long, imageUrl: long, thumbnailUrl: long, footerText: "F", footerIconUrl: long }))))
  assert.ok(Buffer.byteLength(JSON.stringify(many)) < 65536)
  assert.ok(Buffer.byteLength(JSON.stringify({ allowed_mentions: input().allowedMentions, content: "x".repeat(2000), embeds: many, flags: 0, nonce: "guild_rich_nonce", enforce_nonce: true, tts: false })) > 65536)
  const noDispatch = fixture(t, async () => { throw Error("Oversized request dispatched") })
  await assert.rejects(noDispatch.client.createGuildRichEmbedMessage(CHANNEL, { ...input(), embeds: many, content: "x".repeat(2000) }), privateError)
  assert.equal(noDispatch.calls(), 0)
})
test("guild rich native captures before await and enforces cancellation without private leaks", async t => {
  const original = JSON.parse(JSON.stringify(input())) as { delivery: "ordinary" | "silent"; embeds: { title?: string }[]; allowedMentions: { parse: []; replied_user: boolean }; nonce: string }
  const controller = new AbortController()
  const f = fixture(t, async (_url, init) => {
    original.delivery = "silent"; original.embeds[0]!.title = PRIVATE
    assert.equal(JSON.parse(String(init?.body)).flags, 0); assert.equal(JSON.parse(String(init?.body)).embeds[0].title, "Reviewed")
    const result = Response.json(raw()); Object.defineProperty(result, "text", { value: async () => { controller.abort(PRIVATE); return JSON.stringify(raw()) } }); return result
  })
  await assert.rejects(f.client.createGuildRichEmbedMessage(CHANNEL, original as never, { signal: controller.signal }), privateError)
  const pre = fixture(t, async () => { throw Error("Aborted request dispatched") }); await assert.rejects(pre.client.getGuildRichEmbedMessage(CHANNEL, MESSAGE, { signal: controller.signal }), privateError); assert.equal(pre.calls(), 0)
  for (const key of ["code", "retry_after", "signal"]) {
    let callbacks = 0
    const protectedClient = fixture(t, async () => { Object.defineProperty(Object.prototype, key, { configurable: true, get() { callbacks++; throw Error(PRIVATE) } }); return new Response("{}", { status: 429 }) })
    try { await assert.rejects(protectedClient.client.getGuildRichEmbedMessage(CHANNEL, MESSAGE), privateError) } finally { Reflect.deleteProperty(Object.prototype, key) }
    assert.equal(callbacks, 0)
  }
  const throwing = fixture(t, async () => { throw Error(PRIVATE) }); await assert.rejects(throwing.client.getGuildRichEmbedMessage(CHANNEL, MESSAGE), privateError)
})
