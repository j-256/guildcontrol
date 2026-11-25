import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient } from "../src/discord-client.js"
import { DiscordApiError } from "../src/errors.js"

const CHANNEL = "100", MESSAGE = "200", TOKEN = "synthetic-component-media-token", PRIVATE = "private-component-media-provider"
const MENTIONS = { parse: [] as [], replied_user: false }
const TEXT = [{ type: 10 as const, content: "Reviewed message" }]
const GALLERY = [{ type: 12 as const, items: [{ media: { url: "attachment://image.png" }, description: "Reviewed image", spoiler: false }] }]
const RAW = { id: MESSAGE, channel_id: CHANNEL, components: [{ type: 10, id: 1, content: "Reviewed message" }], attachments: [] }
const CREATE = { allowedMentions: MENTIONS, components: TEXT, uploads: [], nonce: "media-nonce" }
const EDIT = { allowedMentions: MENTIONS, components: TEXT, retained: [], uploads: [], flags: 32768 }
function response(value: unknown = RAW, status = 200): Response { return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } }) }
function fixture(context: test.TestContext, handle: typeof fetch) {
  let calls = 0, globalCalls = 0, sleeps = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("No global network") })
  context.after(() => { assert.equal(globalCalls, 0); assert.equal(sleeps, 0) })
  const client = new DiscordClient({ token: TOKEN, apiBaseUrl: "https://component-media.invalid/api/v10", maxRetries: 3,
    sleep: async () => { sleeps++; throw new Error("No retries") },
    fetchImplementation: async (input, init) => {
      calls++
      const url = new URL(String(input)), headers = new Headers(init?.headers)
      assert.equal(url.origin, "https://component-media.invalid"); assert.equal(url.search, ""); assert.equal(url.hash, "")
      assert.equal(init?.redirect, "error"); assert.equal(headers.get("Authorization"), `Bot ${TOKEN}`); assert.equal(headers.get("X-Audit-Log-Reason"), null)
      return handle(input, init)
    },
  })
  return { client, calls: () => calls }
}
function privateError(error: unknown): boolean {
  assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false)
  assert.doesNotMatch(String(error) + JSON.stringify(error), /private-component-media|synthetic-component-media-token|component-media\.invalid/u)
  return true
}

test("component media native ports emit complete JSON create/edit and immutable raw read evidence", async context => {
  const seen: { method: string | undefined; path: string; body: unknown }[] = []
  const f = fixture(context, async (input, init) => { seen.push({ method: init?.method, path: new URL(String(input)).pathname, body: init?.body === undefined ? null : JSON.parse(String(init.body)) }); return response() })
  assert.equal(typeof f.client.createComponentMediaMessage, "function", "The explicit media publication port must exist")
  const result = await f.client.getComponentMediaMessage(CHANNEL, MESSAGE)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), RAW); assert.equal(Object.getPrototypeOf(result), null); assert.equal(Object.isFrozen(result), true); assert.equal(Object.isFrozen(result.components), true)
  await f.client.createComponentMediaMessage(CHANNEL, { ...CREATE, reply: { guildId: "300", messageId: "400" } })
  await f.client.editComponentMediaMessage(CHANNEL, MESSAGE, { ...EDIT, retained: [{ id: "500", filename: "retained.txt" }] })
  assert.deepEqual(seen, [
    { method: "GET", path: "/api/v10/channels/100/messages/200", body: null },
    { method: "POST", path: "/api/v10/channels/100/messages", body: { allowed_mentions: MENTIONS, attachments: [], components: TEXT, enforce_nonce: true, flags: 32768, nonce: "media-nonce", tts: false, message_reference: { channel_id: CHANNEL, fail_if_not_exists: true, guild_id: "300", message_id: "400", type: 0 } } },
    { method: "PATCH", path: "/api/v10/channels/100/messages/200", body: { allowed_mentions: MENTIONS, attachments: [{ id: "500" }], components: TEXT, flags: 32768 } },
  ])
})

test("component media native upload uses one bounded encoded multipart and owns bytes before await", async context => {
  const f = fixture(context, async (input, init) => {
    assert.equal(init?.method, "PATCH"); assert.ok(init?.body instanceof Blob); assert.ok(init.body.size <= 12 * 1024 * 1024)
    const wire = new Request(String(input), init), form = await wire.formData()
    assert.deepEqual([...form.keys()], ["payload_json", "files[8]"])
    assert.deepEqual(JSON.parse(String(form.get("payload_json"))), { allowed_mentions: MENTIONS, attachments: [{ id: "500" }, { id: "8", filename: "image.png", description: "Attachment description" }], components: GALLERY, flags: 32768 })
    const file = form.get("files[8]") as File
    assert.equal(file.name, "image.png"); assert.deepEqual(new Uint8Array(await file.arrayBuffer()), new Uint8Array([2, 3]))
    return response()
  })
  const bytes = new Uint8Array([1, 2, 3, 4]), input = { ...EDIT, components: structuredClone(GALLERY), retained: [{ id: "500", filename: "retained.txt" }], uploads: [{ slot: 8, bytes: bytes.subarray(1, 3), filename: "image.png", description: "Attachment description" }] }
  const pending = f.client.editComponentMediaMessage(CHANNEL, MESSAGE, input)
  bytes.fill(9); input.uploads[0]!.filename = "mutated.png"; input.retained[0]!.id = "999"; input.components[0]!.items[0]!.media.url = "attachment://mutated.png"
  assert.deepEqual(JSON.parse(JSON.stringify(await pending)), RAW); assert.equal(f.calls(), 1)
})

test("component media native rejects foreign input, unsafe graphs and options before callbacks or HTTP", async context => {
  let callbacks = 0
  const f = fixture(context, async () => response())
  const upload = { slot: 0, bytes: new Uint8Array([1]), filename: "image.png" }
  const invalid = [null, {}, { ...CREATE, content: "forbidden" }, { ...CREATE, embeds: [] }, { ...CREATE, flags: 32768 }, { ...CREATE, retained: [] }, { ...CREATE, nonce: "" }, { ...CREATE, nonce: {} },
    { ...CREATE, components: [{ type: 13, file: { url: "https://media.example.invalid/file" }, spoiler: false }] },
    { ...CREATE, uploads: [upload] }, { ...CREATE, components: GALLERY, uploads: [{ ...upload, filename: "../image.png" }] },
    { ...CREATE, components: GALLERY, uploads: [{ ...upload, filename: "image.png", bytes: new Uint8Array(new SharedArrayBuffer(1)) }] },
    { ...CREATE, components: GALLERY, uploads: [{ ...upload, bytes: new Uint8Array(10 * 1024 * 1024 + 1) }] },
    Object.create(CREATE), Object.defineProperty({ ...CREATE }, "components", { get() { callbacks++; return TEXT } }), new Proxy(CREATE, { ownKeys() { callbacks++; return [] } }),
  ]
  for (const input of invalid) await assert.rejects(f.client.createComponentMediaMessage(CHANNEL, input as never), privateError)
  for (const flags of [0, 4096, 2 ** 32, -1, NaN]) await assert.rejects(f.client.editComponentMediaMessage(CHANNEL, MESSAGE, { ...EDIT, flags }), privateError)
  for (const id of ["0", "01", "18446744073709551616", { toString() { callbacks++; return CHANNEL } }]) await assert.rejects(f.client.getComponentMediaMessage(id as never, MESSAGE), privateError)
  for (const options of [{ body: {} }, { authentication: "none" }, { automaticRateLimitRetry: true }, { auditReason: PRIVATE }, { signal: {} }, Object.defineProperty({}, "signal", { get() { callbacks++; return undefined } }), new Proxy({}, { ownKeys() { callbacks++; return [] } })]) {
    await assert.rejects(f.client.createComponentMediaMessage(CHANNEL, CREATE, options as never), privateError)
    await assert.rejects(f.client.editComponentMediaMessage(CHANNEL, MESSAGE, EDIT, options as never), privateError)
    await assert.rejects(f.client.getComponentMediaMessage(CHANNEL, MESSAGE, options as never), privateError)
  }
  assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
})

test("component media native requires exact200 and sanitizes failures without retries", async context => {
  for (const status of [201, 202, 204, 206, 301, 400, 403, 404, 429, 503]) for (const action of ["create", "edit", "read"] as const) {
    const f = fixture(context, async () => status === 204 ? new Response(null, { status }) : response({ message: PRIVATE, code: 50013, retry_after: 0.001 }, status))
    const pending = action === "create" ? f.client.createComponentMediaMessage(CHANNEL, CREATE) : action === "edit" ? f.client.editComponentMediaMessage(CHANNEL, MESSAGE, EDIT) : f.client.getComponentMediaMessage(CHANNEL, MESSAGE)
    await assert.rejects(pending, error => { privateError(error); if (error instanceof DiscordApiError) assert.equal(error.code, 50013); return true })
    assert.equal(f.calls(), 1)
  }
})

test("component media native bounds raw response and refuses malformed evidence and cancelled options", async context => {
  let text = JSON.stringify(RAW)
  const f = fixture(context, async () => new Response(text, { status: 200 }))
  for (const malformed of ["", "{bad", "null", "[]", '{"value":"\\ud800"}', '{"__proto__":{}}', JSON.stringify({ value: "x".repeat(262144) })]) {
    text = malformed; await assert.rejects(f.client.getComponentMediaMessage(CHANNEL, MESSAGE), privateError)
  }
  const controller = new AbortController(); controller.abort(PRIVATE)
  const before = f.calls()
  await assert.rejects(f.client.createComponentMediaMessage(CHANNEL, CREATE, { signal: controller.signal }), privateError)
  await assert.rejects(f.client.editComponentMediaMessage(CHANNEL, MESSAGE, EDIT, { signal: controller.signal }), privateError)
  await assert.rejects(f.client.getComponentMediaMessage(CHANNEL, MESSAGE, { signal: controller.signal }), privateError)
  assert.equal(f.calls(), before)
})

test("selected native edit validates flags, authored notifications and complete filename bindings", async context => {
  const f = fixture(context, async () => response())
  for (const patch of [
    { flags: 32768 | 64 }, { allowedMentions: { parse: [], replied_user: true } }, { allowedMentions: { users: ["42"], replied_user: false } },
    { components: GALLERY }, { components: GALLERY, retained: [{ id: "500", filename: "other.png" }] },
    { retained: [{ id: "500", filename: "IMAGE.png" }, { id: "501", filename: "image.png" }] },
  ]) await assert.rejects(f.client.editComponentMediaMessage(CHANNEL, MESSAGE, { ...EDIT, ...patch } as never), privateError)
  await assert.rejects(f.client.createComponentMediaMessage(CHANNEL, { ...CREATE, allowedMentions: { ...MENTIONS, replied_user: true } }), privateError)
  assert.equal(f.calls(), 0)
  await f.client.editComponentMediaMessage(CHANNEL, MESSAGE, { ...EDIT, components: GALLERY, retained: [{ id: "500", filename: "image.png" }, { id: "501", filename: "写真.jpg" }] })
  await f.client.createComponentMediaMessage(CHANNEL, { ...CREATE, allowedMentions: { users: ["42"], replied_user: true }, components: [{ type: 10, content: "Hi <@42>" }], reply: { guildId: "300", messageId: "400" } })
  assert.equal(f.calls(), 2)
})

test("native media rejects over-limit and control descriptions before transport", async context => {
  const f = fixture(context, async () => response())
  for (const description of ["😀".repeat(1025), "tab\tinside", "newline\ninside", "\u0085inside"]) {
    const input = { ...CREATE, components: GALLERY, uploads: [{ slot: 0, bytes: new Uint8Array([1]), filename: "image.png", description }] }
    await assert.rejects(f.client.createComponentMediaMessage(CHANNEL, input), privateError)
  }
  await assert.rejects(f.client.editMessageAttachments(CHANNEL, MESSAGE, { retained: [], uploads: [{ slot: 0, bytes: new Uint8Array([1]), filename: "image.png", description: "😀".repeat(513) }] }))
  assert.equal(f.calls(), 0)
})
