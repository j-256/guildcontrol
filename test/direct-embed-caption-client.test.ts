import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient } from "../src/discord-client.js"
import { DiscordApiError } from "../src/errors.js"

const CHANNEL = "100000000000000001", MESSAGE = "100000000000000002"
const TOKEN = "synthetic-caption-token", PRIVATE = "private-caption-detail"
const allowed_mentions = { parse: [], roles: [], users: [], replied_user: false }
const message = () => ({ id: MESSAGE, channel_id: CHANNEL, content: "exact caption", embeds: [{ title: "Retained 界" }] })

function fixture(context: test.TestContext, handler: typeof fetch) {
  let calls = 0, globalCalls = 0, sleeps = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Global fetch forbidden") })
  context.after(() => { assert.equal(globalCalls, 0); assert.equal(sleeps, 0) })
  const client = new DiscordClient({ token: TOKEN, maxRetries: 3,
    sleep: async () => { sleeps++; throw new Error("Retry forbidden") },
    fetchImplementation: async (input, init) => { calls++; return handler(input, init) },
  })
  return { client, calls: () => calls }
}

function privateFailure(value: unknown): boolean {
  assert.ok(value instanceof Error)
  assert.equal(value.cause, undefined)
  assert.doesNotMatch(String(value) + JSON.stringify(value), /private-caption-detail|synthetic-caption-token|100000000000000001|100000000000000002|example\.invalid/u)
  return true
}

test("caption-only DM PATCH emits exact content including empty and whitespace with fixed mention suppression", async context => {
  const requests: Array<{ url: string; init: RequestInit | undefined }> = []
  const f = fixture(context, async (input, init) => { requests.push({ url: String(input), init }); return Response.json(message()) })
  assert.equal(typeof f.client.editDirectEmbedCaptionMessage, "function", "Caption-only editing needs its dedicated native PATCH port")
  for (const content of ["exact caption", "", " \t\r\n ", "@everyone <@100000000000000003>", "界".repeat(2000)]) {
    const input = content === "" ? Object.assign(Object.create(null) as { content: string }, { content }) : { content }
    const result = await f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, input, Object.create(null) as {})
    const request = requests.at(-1)!
    assert.equal(request.url, `https://discord.com/api/v10/channels/${CHANNEL}/messages/${MESSAGE}`)
    assert.equal(request.init?.method, "PATCH"); assert.equal(request.init?.redirect, "error")
    assert.equal(Object.getPrototypeOf(request.init), null)
    assert.deepEqual(JSON.parse(request.init?.body as string), { allowed_mentions, content })
    assert.ok(Buffer.byteLength(request.init?.body as string) <= 65536)
    const headers = new Headers(request.init?.headers)
    assert.equal(headers.get("Authorization"), `Bot ${TOKEN}`)
    assert.equal(headers.get("Content-Type"), "application/json")
    assert.equal(headers.get("X-Audit-Log-Reason"), null)
    assert.deepEqual(JSON.parse(JSON.stringify(result)), message())
  }
  assert.equal(f.calls(), 5)
})

test("caption-only DM acknowledgement requires exact200 without retries or rescue", async context => {
  for (const status of [201, 202, 204, 206, 301, 302, 400, 403, 408, 429, 503]) {
    const f = fixture(context, async () => new Response(status === 204 ? null : JSON.stringify({ ...message(), message: PRIVATE, code: PRIVATE, retry_after: 0.001 }), { status, statusText: PRIVATE }))
    await assert.rejects(f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, { content: "" }), privateFailure)
    assert.equal(f.calls(), 1)
  }
})

test("caption-only DM diagnostics retain numeric provider codes and a fixed private route only", async context => {
  for (const code of [50013, 10008, PRIVATE, -1, 0.5, 9007199254740992]) {
    const f = fixture(context, async () => Response.json({ message: PRIVATE, code }, { status: 403, statusText: PRIVATE }))
    await assert.rejects(f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, { content: "" }), error => {
      privateFailure(error); assert.ok(error instanceof DiscordApiError)
      assert.equal(error.code, code === 50013 || code === 10008 ? code : undefined)
      assert.equal(error.status, 403); assert.equal(error.method, "PATCH")
      assert.equal(error.route, "/channels/{channel.id}/messages/{message.id}")
      return true
    })
    assert.equal(f.calls(), 1)
  }
})

test("caption-only DM refuses noncanonical IDs and all non-content body controls before dispatch", async context => {
  const f = fixture(context, async () => { throw new Error("Invalid input dispatched") })
  for (const content of [undefined, null, 0, {}, "a".repeat(2001), "\ud800", "\u0000", "https://example.invalid/caption"]) {
    await assert.rejects(f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, { content } as never), privateFailure)
  }
  for (const input of [null, [], {}, { content: "", embeds: [] }, { content: "", message_reference: {} }, { content: "", replyToMessageId: MESSAGE },
    { content: "", attachments: [] }, { content: "", files: [] }, { content: "", components: [] }, { content: "", flags: 0 },
    { content: "", tts: false }, { content: "", nonce: "n" }, { content: "", enforce_nonce: true }, { content: "", allowed_mentions },
    { content: "", auditReason: PRIVATE }, { content: "", body: {} }]) {
    await assert.rejects(f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, input as never), privateFailure)
  }
  for (const id of ["01", "0", "18446744073709551616", "../bad", 1, {}]) {
    await assert.rejects(f.client.editDirectEmbedCaptionMessage(id as never, MESSAGE, { content: "" }), privateFailure)
    await assert.rejects(f.client.editDirectEmbedCaptionMessage(CHANNEL, id as never, { content: "" }), privateFailure)
  }
  assert.equal(f.calls(), 0)
})

test("caption-only DM rejects hostile owned input and options without invoking callbacks", async context => {
  let callbacks = 0
  const f = fixture(context, async () => { throw new Error("Hostile input dispatched") })
  for (const input of [
    Object.defineProperty({}, "content", { enumerable: true, get() { callbacks++; return "" } }),
    Object.defineProperty({}, "content", { value: "", enumerable: false }),
    Object.create({ content: "" }),
    new Proxy({ content: "" }, { ownKeys() { callbacks++; return ["content"] } }),
    { content: "", toJSON() { callbacks++; return { content: "" } } },
    { content: { toString() { callbacks++; return "" } } },
  ]) await assert.rejects(f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, input as never), privateFailure)
  for (const options of [
    { body: {} }, { auditReason: PRIVATE }, { diagnosticRoute: PRIVATE }, { expectedSuccessStatus: 201 }, { automaticRateLimitRetry: true },
    Object.create({ signal: new AbortController().signal }),
    Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } }),
    new Proxy({}, { ownKeys() { callbacks++; return [] } }),
    Object.create(new Proxy({}, { has() { callbacks++; return false } })),
    { signal: new Proxy(new AbortController().signal, { get() { callbacks++; return false } }) },
  ]) await assert.rejects(f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, { content: "" }, options as never), privateFailure)
  assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
})

test("caption-only DM refuses inherited selection and serialization hooks without callbacks", async context => {
  let callbacks = 0
  const f = fixture(context, async () => { throw new Error("Inherited input dispatched") })
  for (const key of ["content", "signal", "toJSON"]) {
    let failure: unknown
    Object.defineProperty(Object.prototype, key, { configurable: true, get() { callbacks++; return PRIVATE } })
    try { await f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, key === "content" ? {} as never : { content: "" }, {}) }
    catch (error) { failure = error }
    finally { Reflect.deleteProperty(Object.prototype, key) }
    assert.ok(failure); privateFailure(failure)
  }
  assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
})

test("caption-only DM inherited provider diagnostic getters never execute or leak", async context => {
  let callbacks = 0
  for (const key of ["code", "retry_after"]) for (const status of [403, 429]) {
    const f = fixture(context, async () => {
      Object.defineProperty(Object.prototype, key, { configurable: true, get() { callbacks++; throw new Error(PRIVATE) } })
      return new Response("{}", { status })
    })
    let failure: unknown
    try { await f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, { content: "" }) }
    catch (error) { failure = error }
    finally { Reflect.deleteProperty(Object.prototype, key) }
    privateFailure(failure); assert.ok(failure instanceof DiscordApiError); assert.equal(failure.status, status)
    assert.equal(f.calls(), 1)
  }
  assert.equal(callbacks, 0)
})

test("caption-only DM captures exact body and native cancellation before an awaited fetch", async context => {
  let entered!: () => void, release!: () => void, callbacks = 0
  const started = new Promise<void>(resolve => { entered = resolve }), gate = new Promise<void>(resolve => { release = resolve })
  const original = new AbortController(), swapped = new AbortController(); swapped.abort(PRIVATE)
  const input = { content: " \t\n" }, options = { signal: original.signal }
  const f = fixture(context, async (_input, init) => {
    entered(); await gate
    assert.deepEqual(JSON.parse(init?.body as string), { allowed_mentions, content: " \t\n" })
    assert.equal(init?.signal?.aborted, false)
    return Response.json(message())
  })
  const pending = f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, input, options)
  await started
  Object.defineProperty(input, "content", { get() { callbacks++; return PRIVATE } })
  Object.defineProperty(options, "signal", { get() { callbacks++; return swapped.signal } })
  release(); await pending
  assert.equal(callbacks, 0); assert.equal(f.calls(), 1)
})

test("caption-only DM honors abort before dispatch and after response reads without leaking reasons", async context => {
  for (const before of [true, false]) {
    const controller = new AbortController()
    if (before) controller.abort(new Error(PRIVATE))
    const f = fixture(context, async () => {
      const response = Response.json(message())
      Object.defineProperty(response, "text", { value: async () => { controller.abort(new Error(PRIVATE)); return JSON.stringify(message()) } })
      return response
    })
    await assert.rejects(f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, { content: "" }, { signal: controller.signal }), privateFailure)
    assert.equal(f.calls(), before ? 0 : 1)
  }
})

test("caption-only DM sanitizes thrown transport and reader values without inspecting hostile metadata", async context => {
  let callbacks = 0
  for (const reader of [false, true]) for (const hostile of [new Error(PRIVATE, { cause: PRIVATE }), new Proxy({}, { get() { callbacks++; throw new Error(PRIVATE) } })]) {
    const f = fixture(context, async () => {
      if (!reader) throw hostile
      const response = Response.json(message())
      Object.defineProperty(response, "text", { value: async () => { throw hostile } })
      return response
    })
    await assert.rejects(f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, { content: "" }), privateFailure)
    assert.equal(f.calls(), 1)
  }
  assert.equal(callbacks, 0)
})

test("caption-only DM whole raw response bytes and graph bounds fail without truncation", async context => {
  for (const over of [0, 1]) {
    const body = JSON.stringify(message()), text = body + " ".repeat(262144 - Buffer.byteLength(body) + over)
    const f = fixture(context, async () => new Response(text, { status: 200 }))
    const pending = f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, { content: "" })
    if (over) await assert.rejects(pending, privateFailure)
    else {
      const captured = await pending
      assert.deepEqual(JSON.parse(JSON.stringify(captured)), message())
      assert.equal(Object.getPrototypeOf(captured), null); assert.equal(Object.isFrozen(captured), true)
      assert.equal(Object.isFrozen(captured.embeds), true); assert.equal(Object.isFrozen(captured.embeds?.[0]), true)
    }
    assert.equal(f.calls(), 1)
  }
  let nested: unknown = "leaf"
  for (let index = 0; index < 18; index++) nested = { child: nested }
  for (const text of ["", "invalid", "[]", "null", "123", JSON.stringify({ rows: Array(101).fill(0) }), JSON.stringify({ rows: Array.from({ length: 2 }, () => Array.from({ length: 100 }, () => Array(100).fill(0))) }), JSON.stringify(nested), JSON.stringify(Object.fromEntries(Array.from({ length: 65 }, (_, index) => [String(index), 0])))]) {
    const f = fixture(context, async () => new Response(text, { status: 200 }))
    await assert.rejects(f.client.editDirectEmbedCaptionMessage(CHANNEL, MESSAGE, { content: "" }), privateFailure)
    assert.equal(f.calls(), 1)
  }
})

test("legacy static DM editing keeps its prior wire and generic success behavior", async context => {
  const f = fixture(context, async (_input, init) => {
    assert.deepEqual(JSON.parse(init?.body as string), { allowed_mentions, content: "", embeds: [{ title: "Static" }], flags: 0 })
    return Response.json(message(), { status: 201 })
  })
  assert.deepEqual(await f.client.editDirectEmbedMessage(CHANNEL, MESSAGE, { content: "", embeds: [{ title: "Static" }] }), message())
  assert.equal(f.calls(), 1)
})
