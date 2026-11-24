import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient } from "../src/discord-client.js"
import { DiscordApiError } from "../src/errors.js"

const CHANNEL = "100000000000000001", MESSAGE = "100000000000000002"
const TOKEN = "synthetic-rich-dm-token", PRIVATE = "private-rich-dm-detail"
const NONCE = "reviewed_nonce"
const allowed_mentions = { parse: [], roles: [], users: [], replied_user: false }
const layout = () => [{ title: "Reviewed title", url: "https://example.invalid/title?q=one#part", author: { name: "Reviewed author", url: "http://example.invalid/author", icon_url: "https://example.invalid/icon" }, image: { url: "https://example.invalid/image" }, thumbnail: { url: "https://example.invalid/thumbnail" } }]
const response = (overrides: Record<string, unknown> = {}) => ({ id: MESSAGE, channel_id: CHANNEL, content: "exact text", embeds: layout(), ...overrides })
function jsonData(value: unknown): unknown { return JSON.parse(JSON.stringify(value)) as unknown }
function fixture(context: test.TestContext, handle: typeof fetch) {
  let calls = 0, globalCalls = 0, sleeps = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Global fetch forbidden") })
  context.after(() => { assert.equal(globalCalls, 0); assert.equal(sleeps, 0) })
  const client = new DiscordClient({ token: TOKEN, maxRetries: 3, sleep: async () => { sleeps++; throw new Error("Retry forbidden") }, fetchImplementation: async (input, init) => { calls++; return handle(input, init) } })
  return { client, calls: () => calls }
}
function privateFailure(error: unknown): boolean {
  assert.ok(error instanceof Error)
  assert.equal(error.cause, undefined)
  assert.doesNotMatch(String(error) + JSON.stringify(error), /private-rich-dm-detail|synthetic-rich-dm-token|100000000000000001|100000000000000002|example\.invalid/u)
  return true
}

test("rich DM create and edit expose dedicated strict native ports", context => {
  const f = fixture(context, async () => { throw new Error("No dispatch") })
  assert.equal(typeof f.client.createDirectRichEmbedMessage, "function", "The dedicated rich DM create port must exist")
  assert.equal(typeof f.client.editDirectRichEmbedMessage, "function", "The dedicated rich DM edit port must exist")
  assert.equal(f.calls(), 0)
})

test("rich DM ports emit only authored canonical URL embeds and forced empty mentions", async context => {
  const requests: Array<{ url: string; init: RequestInit | undefined }> = []
  const f = fixture(context, async (input, init) => { requests.push({ url: String(input), init }); return new Response(JSON.stringify(response()), { status: 200 }) })
  const created = await f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: layout(), nonce: NONCE, content: "exact text" })
  const edited = await f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, { embeds: layout(), content: "" })
  assert.deepEqual(jsonData(created), response()); assert.deepEqual(jsonData(edited), response())
  assert.deepEqual(requests.map(({ init }) => JSON.parse(init?.body as string)), [
    { allowed_mentions, content: "exact text", embeds: layout(), enforce_nonce: true, nonce: NONCE },
    { allowed_mentions, content: "", embeds: layout() },
  ])
  assert.deepEqual(requests.map(({ url }) => url), [`https://discord.com/api/v10/channels/${CHANNEL}/messages`, `https://discord.com/api/v10/channels/${CHANNEL}/messages/${MESSAGE}`])
  assert.deepEqual(requests.map(({ init }) => init?.method), ["POST", "PATCH"])
  for (const { init } of requests) {
    assert.equal(init?.redirect, "error")
    const headers = new Headers(init?.headers)
    assert.equal(headers.get("Content-Type"), "application/json")
    assert.equal(headers.get("Authorization"), `Bot ${TOKEN}`)
    assert.equal(headers.get("X-Audit-Log-Reason"), null)
  }
  assert.equal(f.calls(), 2)
})

test("rich DM native status acknowledgement is exactly 200 with no fallback or retry", async context => {
  for (const edit of [false, true]) for (const status of [201, 202, 204, 206, 400, 403, 408, 429, 503]) {
    const f = fixture(context, async () => status === 204 ? new Response(null, { status }) : new Response(JSON.stringify({ ...response(), message: PRIVATE, code: PRIVATE, retry_after: 0.001 }), { status, statusText: PRIVATE }))
    await assert.rejects(edit
      ? f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, { embeds: layout(), content: "" })
      : f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: layout(), nonce: NONCE }), privateFailure)
    assert.equal(f.calls(), 1)
  }
})

test("rich DM provider diagnostics preserve only safe numeric codes and fixed routes", async context => {
  for (const edit of [false, true]) for (const code of [50013, PRIVATE, -1, 0.5]) {
    const f = fixture(context, async () => new Response(JSON.stringify({ message: PRIVATE, code }), { status: 403, statusText: PRIVATE }))
    await assert.rejects(edit
      ? f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, { embeds: layout(), content: "" })
      : f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: layout(), nonce: NONCE }), error => {
      privateFailure(error); assert.ok(error instanceof DiscordApiError)
      assert.equal(error.code, code === 50013 ? 50013 : undefined)
      assert.equal(error.route, edit ? "/channels/{channel.id}/messages/{message.id}" : "/channels/{channel.id}/messages")
      return true
    })
    assert.equal(f.calls(), 1)
  }
})

test("rich DM ports refuse expanded and noncanonical inputs before any HTTP", async context => {
  const f = fixture(context, async () => { throw new Error("Invalid input dispatched") })
  for (const extra of [{ replyToMessageId: MESSAGE }, { attachments: [] }, { components: [] }, { flags: 0 }, { tts: false }, { body: {} }, { auditReason: PRIVATE }, { future: true }]) {
    await assert.rejects(f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: layout(), nonce: NONCE, ...extra } as never), privateFailure)
    await assert.rejects(f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, { embeds: layout(), content: "", ...extra } as never), privateFailure)
  }
  for (const channel of ["01", "0", "18446744073709551616", "../bad", {}]) await assert.rejects(f.client.createDirectRichEmbedMessage(channel as never, { embeds: layout(), nonce: NONCE }), privateFailure)
  for (const message of ["01", "0", "18446744073709551616", "../bad", {}]) await assert.rejects(f.client.editDirectRichEmbedMessage(CHANNEL, message as never, { embeds: layout(), content: "" }), privateFailure)
  for (const embeds of [[], [{ image: { proxy_url: "https://example.invalid/proxy" } }], [{ title: "T", provider: {} }], [{ title: "T", url: "https://example.invalid" }]]) await assert.rejects(f.client.createDirectRichEmbedMessage(CHANNEL, { embeds, nonce: NONCE } as never), privateFailure)
  for (const nonce of ["", "!", "a".repeat(26), undefined]) await assert.rejects(f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: layout(), nonce } as never), privateFailure)
  for (const content of [undefined, null, "https://example.invalid", "a".repeat(2001)]) await assert.rejects(f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, { embeds: layout(), content } as never), privateFailure)
  assert.equal(f.calls(), 0)
})

test("rich DM input and options reject hostile graphs without executing callbacks", async context => {
  let callbacks = 0
  const f = fixture(context, async () => { throw new Error("Hostile input dispatched") })
  const valid = () => ({ embeds: layout(), nonce: NONCE })
  const hostile = [
    Object.defineProperty(valid(), "embeds", { enumerable: true, get() { callbacks++; return layout() } }),
    new Proxy(valid(), { getPrototypeOf() { callbacks++; return Object.prototype } }),
    { ...valid(), embeds: [Object.defineProperty({ title: "T" }, "url", { enumerable: true, get() { callbacks++; return "https://example.invalid/" } })] },
    Object.create(valid()),
    { ...valid(), embeds: Array(1) },
    { ...valid(), toJSON() { callbacks++; return valid() } },
  ]
  for (const input of hostile) await assert.rejects(f.client.createDirectRichEmbedMessage(CHANNEL, input as never), privateFailure)
  for (const options of [
    { unexpected: true },
    Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } }),
    Object.create({ signal: new AbortController().signal }),
    new Proxy({}, { ownKeys() { callbacks++; return [] } }),
    Object.create(new Proxy({}, { has() { callbacks++; return false } })),
  ]) {
    await assert.rejects(f.client.createDirectRichEmbedMessage(CHANNEL, valid(), options as never), privateFailure)
    await assert.rejects(f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, { embeds: layout(), content: "" }, options as never), privateFailure)
  }
  assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
})

function wireSizedInput(targetBytes: number): { embeds: ReturnType<typeof layout>; nonce: string }
function wireSizedInput(targetBytes: number, edit: true): { embeds: ReturnType<typeof layout>; content: string }
function wireSizedInput(targetBytes: number, edit = false) {
  const embeds = Array.from({ length: 10 }, (_, index) => ({ title: index === 0 ? "\u{1F600}" : "T", url: `https://example.invalid/title/${index}/`, author: { name: "A", url: `https://example.invalid/author/${index}/`, icon_url: `https://example.invalid/icon/${index}/` }, image: { url: `https://example.invalid/image/${index}/` }, thumbnail: { url: `https://example.invalid/thumb/${index}/` } }))
  const input = edit ? { embeds, content: "" } : { embeds, nonce: NONCE }
  const bytes = () => Buffer.byteLength(JSON.stringify(edit ? { allowed_mentions, content: "", embeds } : { allowed_mentions, embeds, enforce_nonce: true, nonce: NONCE }))
  let remaining = targetBytes - bytes()
  for (const embed of embeds) for (const [item, key] of [[embed, "url"], [embed.author, "url"], [embed.author, "icon_url"], [embed.image, "url"], [embed.thumbnail, "url"]] as const) {
    const record = item as unknown as Record<string, string>, original = record[key]!
    const count = Math.min(remaining, 2048 - original.length)
    record[key] = original + "a".repeat(count); remaining -= count
  }
  assert.equal(remaining, 0); assert.equal(bytes(), targetBytes)
  return input
}

test("rich DM checks the complete emitted wire byte bound beyond the embed array alone", async context => {
  const f = fixture(context, async (_input, init) => { assert.equal(Buffer.byteLength(init?.body as string), 65536); return new Response(JSON.stringify(response()), { status: 200 }) })
  await f.client.createDirectRichEmbedMessage(CHANNEL, wireSizedInput(65536))
  await assert.rejects(f.client.createDirectRichEmbedMessage(CHANNEL, wireSizedInput(65537)), privateFailure)
  await f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, wireSizedInput(65536, true))
  await assert.rejects(f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, wireSizedInput(65537, true)), privateFailure)
  assert.equal(f.calls(), 2)
})

test("rich DM raw success response byte bound is complete and captured without truncation", async context => {
  for (const edit of [false, true]) for (const over of [0, 1]) {
    const body = JSON.stringify(response())
    const text = body + " ".repeat(262144 - Buffer.byteLength(body) + over)
    const f = fixture(context, async () => new Response(text, { status: 200 }))
    const operation = edit ? f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, { embeds: layout(), content: "" }) : f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: layout(), nonce: NONCE })
    if (over) await assert.rejects(operation, privateFailure)
    else { const value = await operation; assert.deepEqual(jsonData(value), response()); assert.equal(Object.isFrozen(value), true); assert.equal(Object.isFrozen(value.embeds), true); assert.equal(Object.getPrototypeOf(value), null) }
    assert.equal(f.calls(), 1)
  }
})

test("rich DM captures body and native options before awaiting the injected transport", async context => {
  let release!: () => void, entered!: () => void, callbacks = 0
  const waiting = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { entered = resolve })
  const controller = new AbortController(), swapped = new AbortController(); swapped.abort(PRIVATE)
  const input = { embeds: layout(), nonce: NONCE, content: "exact text" }, options = { signal: controller.signal }
  const f = fixture(context, async (_input, init) => { entered(); await waiting; assert.equal(JSON.parse(init?.body as string).embeds[0].image.url, "https://example.invalid/image"); assert.equal(init?.signal?.aborted, false); return new Response(JSON.stringify(response()), { status: 200 }) })
  const pending = f.client.createDirectRichEmbedMessage(CHANNEL, input, options)
  await started
  Object.defineProperty(input.embeds[0]!.image, "url", { get() { callbacks++; return PRIVATE } })
  Object.defineProperty(options, "signal", { get() { callbacks++; return swapped.signal } })
  release(); assert.deepEqual(jsonData(await pending), response()); assert.equal(callbacks, 0); assert.equal(f.calls(), 1)
})

test("rich DM aborts before dispatch and after body reads without revealing the reason", async context => {
  for (const edit of [false, true]) for (const before of [true, false]) {
    const controller = new AbortController()
    if (before) controller.abort(new Error(PRIVATE))
    const f = fixture(context, async () => {
      const value = new Response(JSON.stringify(response()), { status: 200 })
      Object.defineProperty(value, "text", { value: async () => { controller.abort(new Error(PRIVATE)); return JSON.stringify(response()) } })
      return value
    })
    await assert.rejects(edit
      ? f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, { embeds: layout(), content: "" }, { signal: controller.signal })
      : f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: layout(), nonce: NONCE }, { signal: controller.signal }), privateFailure)
    assert.equal(f.calls(), before ? 0 : 1)
  }
})

test("rich DM sanitizes transport and body-reader errors without retries", async context => {
  for (const bodyFailure of [false, true]) {
    const f = fixture(context, async () => {
      if (!bodyFailure) throw new Error(PRIVATE, { cause: new Error(PRIVATE) })
      const value = new Response(null, { status: 200 })
      Object.defineProperty(value, "text", { value: async () => { throw new Error(PRIVATE) } })
      return value
    })
    await assert.rejects(f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: layout(), nonce: NONCE }), privateFailure)
    assert.equal(f.calls(), 1)
  }
})

test("rich DM ports accept each dedicated selector and static-only full replacement", async context => {
  for (const embed of [
    { url: "https://example.invalid/" },
    { author: { name: "A", url: "https://example.invalid/author" } },
    { author: { name: "A", icon_url: "https://example.invalid/icon" } },
    { image: { url: "https://example.invalid/image" } },
    { thumbnail: { url: "https://example.invalid/thumb" } },
    { title: "Static replacement" },
  ]) {
    const f = fixture(context, async (_input, init) => { assert.deepEqual(JSON.parse(init?.body as string).embeds, [embed]); return new Response(JSON.stringify(response({ embeds: [embed] })), { status: 200 }) })
    await f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: [embed], nonce: NONCE })
    await f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, { embeds: [embed], content: "" })
    assert.equal(f.calls(), 2)
  }
})

test("rich DM malformed and overbudget raw response graphs fail without a rescue call", async context => {
  for (const text of ["", "{bad", "null", "[]", '"raw"', '{"__proto__":{"private":true}}', JSON.stringify({ nested: Array.from({ length: 101 }, () => 0) }), '{"nested":' + '{"nested":'.repeat(17) + 'null' + '}'.repeat(18)]) {
    const f = fixture(context, async () => new Response(text, { status: 200 }))
    await assert.rejects(f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: layout(), nonce: NONCE }), privateFailure)
    assert.equal(f.calls(), 1)
  }
})

test("rich DM native input refuses inherited serialization hooks without invoking them", async context => {
  let callbacks = 0
  const f = fixture(context, async () => { throw new Error("Inherited serialization dispatched") })
  const before = Object.getOwnPropertyDescriptor(Object.prototype, "toJSON")
  try {
    Object.defineProperty(Object.prototype, "toJSON", { configurable: true, get() { callbacks++; return () => PRIVATE } })
    await assert.rejects(f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: layout(), nonce: NONCE }), RangeError)
  } finally {
    if (before) Object.defineProperty(Object.prototype, "toJSON", before)
    else Reflect.deleteProperty(Object.prototype, "toJSON")
  }
  assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
})

test("rich DM error diagnostics ignore inherited provider selectors without callbacks or raw errors", async context => {
  for (const edit of [false, true]) for (const key of ["code", "retry_after"]) {
    let callbacks = 0, error: unknown
    const before = Object.getOwnPropertyDescriptor(Object.prototype, key)
    const status = key === "code" ? 403 : 429
    const f = fixture(context, async () => {
      const value = new Response("{}", { status })
      Object.defineProperty(Object.prototype, key, { configurable: true, get() { callbacks++; throw new Error(PRIVATE) } })
      return value
    })
    try {
      if (edit) await f.client.editDirectRichEmbedMessage(CHANNEL, MESSAGE, { embeds: layout(), content: "" })
      else await f.client.createDirectRichEmbedMessage(CHANNEL, { embeds: layout(), nonce: NONCE })
    } catch (value) { error = value }
    finally {
      if (before) Object.defineProperty(Object.prototype, key, before)
      else Reflect.deleteProperty(Object.prototype, key)
    }
    assert.equal(callbacks, 0)
    privateFailure(error); assert.ok(error instanceof DiscordApiError); assert.equal(error.status, status); assert.equal(error.code, undefined)
    assert.equal(f.calls(), 1)
  }
})
