import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient, type CreateEmbedMessageInput } from "../src/discord-client.js"
import { DiscordApiError } from "../src/errors.js"
const CHANNEL = "100000000000000001", MESSAGE = "100000000000000002", GUILD = "100000000000000003", USER = "100000000000000004"
const PRIVATE = "private-silent-native-value"
function input(): CreateEmbedMessageInput { return { allowedMentions: { parse: [], replied_user: false }, embeds: [{ title: "Reviewed static title" }], nonce: "silent_native_nonce" } }
function response(flags = 4096) { return { id: MESSAGE, channel_id: CHANNEL, guild_id: GUILD, content: "", embeds: [{ title: "Reviewed static title" }], flags, tts: false } }
function fixture(t: test.TestContext, handler: typeof fetch) {
  let calls = 0, globalCalls = 0, sleeps = 0
  t.mock.method(globalThis, "fetch", async () => { globalCalls++; throw Error("Unexpected global network") })
  t.after(() => { assert.equal(globalCalls, 0); assert.equal(sleeps, 0) })
  return { client: new DiscordClient({ token: "synthetic-silent-token", maxRetries: 3, sleep: async () => { sleeps++; throw Error("Unexpected retry") }, fetchImplementation: async (url, init) => { calls++; return handler(url, init) } }), calls: () => calls }
}
function privateError(error: unknown): boolean {
  assert.ok(error instanceof Error); assert.equal(error.cause, undefined)
  assert.doesNotMatch(String(error) + JSON.stringify(error), /private-silent-native-value|synthetic-silent-token|100000000000000001|100000000000000002|example\.invalid/u)
  return true
}
test("silent native POST emits fixed4096 and TTSfalse with every explicit authorized audience and reply combination", async t => {
  const wires: Record<string, unknown>[] = []
  const f = fixture(t, async (url, init) => {
    assert.equal(String(url), `https://discord.com/api/v10/channels/${CHANNEL}/messages`); assert.equal(init?.method, "POST"); assert.equal(init?.redirect, "error"); assert.equal(Object.getPrototypeOf(init), null)
    assert.equal(new Headers(init.headers).get("X-Audit-Log-Reason"), null)
    wires.push(JSON.parse(String(init.body))); return Response.json(response())
  })
  assert.equal(typeof f.client.createSilentEmbedMessage, "function", "Selected silent creation requires its dedicated native port")
  for (const users of [false, true]) for (const reply of [false, true]) for (const notifyReplyAuthor of [false, true]) {
    const allowedMentions = users ? { users: [USER], replied_user: notifyReplyAuthor } : { parse: [] as [], replied_user: notifyReplyAuthor }
    const value = { ...input(), allowedMentions, content: "Exact static caption", ...(reply ? { reply: { guildId: GUILD, messageId: MESSAGE } } : {}) }
    const result = await f.client.createSilentEmbedMessage(CHANNEL, value)
    const body = wires.at(-1)!
    assert.deepEqual(body, { allowed_mentions: allowedMentions, content: "Exact static caption", embeds: [{ title: "Reviewed static title" }], enforce_nonce: true, flags: 4096, ...(reply ? { message_reference: { channel_id: CHANNEL, fail_if_not_exists: true, guild_id: GUILD, message_id: MESSAGE, type: 0 } } : {}), nonce: "silent_native_nonce", tts: false })
    assert.ok(Buffer.byteLength(JSON.stringify(body)) <= 65536); assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.embeds))
  }
  assert.equal(f.calls(), 8)
})
test("silent native GET is exact and private but admits ordinary reply-target flags", async t => {
  const f = fixture(t, async (url, init) => { assert.equal(String(url), `https://discord.com/api/v10/channels/${CHANNEL}/messages/${MESSAGE}`); assert.equal(init?.method, "GET"); assert.equal(init?.body, undefined); assert.equal(init?.redirect, "error"); return Response.json(response(0)) })
  assert.equal((await f.client.getSilentEmbedMessage(CHANNEL, MESSAGE)).flags, 0)
  assert.equal(f.calls(), 1)
})
test("silent native ports require exact200 and never retry transient or rate-limited failures", async t => {
  for (const read of [false, true]) for (const status of [201, 202, 204, 206, 302, 400, 403, 408, 429, 503]) {
    const f = fixture(t, async () => new Response(status === 204 ? null : JSON.stringify({ ...response(), message: PRIVATE, code: 50013, retry_after: 0.001 }), { status, statusText: PRIVATE }))
    await assert.rejects(read ? f.client.getSilentEmbedMessage(CHANNEL, MESSAGE) : f.client.createSilentEmbedMessage(CHANNEL, input()), error => { privateError(error); if (status >= 400) { assert.ok(error instanceof DiscordApiError); assert.equal(error.code, 50013); assert.equal(error.route, read ? "/channels/{channel.id}/messages/{message.id}" : "/channels/{channel.id}/messages") }; return true })
    assert.equal(f.calls(), 1)
  }
})
test("silent native inputs are closed and refuse malformed controls IDs layouts and callbacks before HTTP", async t => {
  let callbacks = 0
  const f = fixture(t, async () => { throw Error("Invalid native input dispatched") })
  const getter = Object.defineProperty({ ...input() }, "nonce", { enumerable: true, get() { callbacks++; return PRIVATE } })
  for (const value of [null, {}, { ...input(), flags: 4096 }, { ...input(), tts: false }, { ...input(), delivery: "silent" }, { ...input(), body: {} }, { ...input(), nonce: "" }, { ...input(), nonce: "x".repeat(26) }, { ...input(), embeds: [] }, { ...input(), embeds: [{ image: { url: "https://example.invalid" } }] }, { ...input(), allowedMentions: { parse: ["everyone"], replied_user: false } }, { ...input(), allowedMentions: { users: ["01"], replied_user: false } }, { ...input(), reply: { guildId: GUILD, messageId: MESSAGE, other: true } }, { ...input(), content: "\u0000" }, { ...input(), content: "x".repeat(2001) }, getter, new Proxy(input(), { ownKeys() { callbacks++; return [] } })]) await assert.rejects(f.client.createSilentEmbedMessage(CHANNEL, value as never), privateError)
  for (const id of ["01", "0", "18446744073709551616", "../bad", { toString() { callbacks++; return CHANNEL } }]) {
    await assert.rejects(f.client.getSilentEmbedMessage(id as never, MESSAGE), privateError)
    await assert.rejects(f.client.getSilentEmbedMessage(CHANNEL, id as never), privateError)
    await assert.rejects(f.client.createSilentEmbedMessage(id as never, input()), privateError)
  }
  for (const options of [{ body: {} }, { automaticRateLimitRetry: true }, { diagnosticRoute: PRIVATE }, { signal: {} }, Object.create(new Proxy({}, { has() { callbacks++; return false } }))]) await assert.rejects(f.client.getSilentEmbedMessage(CHANNEL, MESSAGE, options as never), privateError)
  assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
})
test("silent native response parses complete strict JSON and enforces decoded bytes and graph bounds", async t => {
  const prefix = JSON.stringify({ ...response(), padding: "" }), padding = 262144 - Buffer.byteLength(prefix)
  const valid = fixture(t, async () => new Response(JSON.stringify({ ...response(), padding: "x".repeat(padding) }), { headers: { "Content-Length": "999999999" } }))
  assert.equal((await valid.client.getSilentEmbedMessage(CHANNEL, MESSAGE)).id, MESSAGE)
  for (const raw of ["", "[]", '{"id":"1","id":"2"}', JSON.stringify({ ...response(), padding: "x".repeat(padding + 1) }), JSON.stringify({ ...response(), padding: "界".repeat(90000) }), JSON.stringify({ ...response(), items: Array(1001).fill(0) })]) {
    const f = fixture(t, async () => new Response(raw, { headers: { "Content-Length": "1" } }))
    await assert.rejects(f.client.getSilentEmbedMessage(CHANNEL, MESSAGE), privateError); assert.equal(f.calls(), 1)
  }
})
test("silent native cancellation and late captured-input isolation preserve one attempt", async t => {
  const before = new AbortController(); before.abort()
  const blocked = fixture(t, async () => { throw Error("Aborted dispatch") })
  await assert.rejects(blocked.client.createSilentEmbedMessage(CHANNEL, input(), { signal: before.signal }), privateError); assert.equal(blocked.calls(), 0)
  const value = input(); let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve }), controller = new AbortController()
  const f = fixture(t, async (_url, init) => { assert.deepEqual(JSON.parse(String(init?.body)).embeds, [{ title: "Reviewed static title" }]); await gate; return Response.json(response()) })
  const pending = f.client.createSilentEmbedMessage(CHANNEL, value, { signal: controller.signal })
  ;(value.embeds as { title: string }[])[0]!.title = PRIVATE; release()
  assert.equal((await pending).id, MESSAGE)
  const late = new AbortController(), read = fixture(t, async () => { const out = Response.json(response()); Object.defineProperty(out, "text", { value: async () => { late.abort(PRIVATE); return JSON.stringify(response()) } }); return out })
  await assert.rejects(read.client.getSilentEmbedMessage(CHANNEL, MESSAGE, { signal: late.signal }), privateError); assert.equal(read.calls(), 1)
})

test("silent native diagnostic metadata ignores inherited code retry and signal getters", async t => {
  let callbacks = 0
  for (const read of [false, true]) for (const property of ["code", "retry_after", "signal"]) {
    const f = fixture(t, async () => {
      const out = new Response("{}", { status: property === "retry_after" ? 429 : 403 })
      Object.defineProperty(Object.prototype, property, { configurable: true, get() { callbacks++; throw Error(PRIVATE) } })
      return out
    })
    try { await assert.rejects(read ? f.client.getSilentEmbedMessage(CHANNEL, MESSAGE) : f.client.createSilentEmbedMessage(CHANNEL, input()), privateError) }
    finally { Reflect.deleteProperty(Object.prototype, property) }
    assert.equal(f.calls(), 1)
  }
  for (const code of [PRIVATE, -1, 1.5, 9007199254740992]) {
    const f = fixture(t, async () => Response.json({ message: PRIVATE, code }, { status: 403 }))
    await assert.rejects(f.client.createSilentEmbedMessage(CHANNEL, input()), error => { privateError(error); assert.ok(error instanceof DiscordApiError); assert.equal(error.code, undefined); return true })
  }
  assert.equal(callbacks, 0)
})
test("silent native POST malformed200 and transport/read exceptions cannot trigger rescue or expose causes", async t => {
  const duplicate = fixture(t, async () => new Response('{"id":"1","id":"2"}'))
  await assert.rejects(duplicate.client.createSilentEmbedMessage(CHANNEL, input()), privateError); assert.equal(duplicate.calls(), 1)
  for (const reading of [false, true]) for (const read of [false, true]) {
    const f = fixture(t, async () => {
      if (!reading) throw Error(PRIVATE, { cause: Error(PRIVATE) })
      const out = Response.json(response()); Object.defineProperty(out, "text", { value: async () => { throw Error(PRIVATE) } }); return out
    })
    await assert.rejects(read ? f.client.getSilentEmbedMessage(CHANNEL, MESSAGE) : f.client.createSilentEmbedMessage(CHANNEL, input()), privateError)
    assert.equal(f.calls(), 1)
  }
})
test("silent native maximal authored budget includes mentions reference nonce and fixed control overhead", async t => {
  const embeds = [{ title: "界".repeat(256), description: "界".repeat(4096), footer: { text: "界".repeat(1648) } }]
  const users = Array.from({ length: 100 }, (_, index) => String(100000000000001000n + BigInt(index)))
  const f = fixture(t, async (_url, init) => {
    const wire = String(init?.body), body = JSON.parse(wire)
    assert.ok(Buffer.byteLength(wire) <= 65536); assert.equal(body.allowed_mentions.users.length, 100)
    assert.equal(body.message_reference.guild_id, GUILD); assert.equal(body.flags, 4096); assert.equal(body.tts, false)
    return Response.json(response())
  })
  await f.client.createSilentEmbedMessage(CHANNEL, { ...input(), embeds, content: "界".repeat(2000), allowedMentions: { users, replied_user: true }, reply: { guildId: GUILD, messageId: MESSAGE } })
  assert.equal(f.calls(), 1)
})
test("silent native paths preserve legacy static create and generic GET wire and success semantics", async t => {
  const requests: RequestInit[] = []
  const f = fixture(t, async (_url, init) => { requests.push(init!); return Response.json(response(0), { status: 201 }) })
  assert.equal((await f.client.createEmbedMessage(CHANNEL, input())).flags, 0)
  assert.equal((await f.client.getMessage(CHANNEL, MESSAGE)).flags, 0)
  const body = JSON.parse(String(requests[0]!.body))
  assert.deepEqual(body, { allowed_mentions: { parse: [], replied_user: false }, embeds: [{ title: "Reviewed static title" }], enforce_nonce: true, nonce: "silent_native_nonce" })
  assert.equal(Object.hasOwn(body, "flags"), false); assert.equal(Object.hasOwn(body, "tts"), false)
})
