import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient, type EditMessageAttachmentsInput } from "../src/discord-client.js"
import { DiscordApiError } from "../src/errors.js"

const CHANNEL = "100", MESSAGE = "200", ROUTE = "/api/v10/channels/100/messages/200"
const PRIVATE = "private-attachment-edit-provider", TOKEN = "synthetic-attachment-edit-token"
const RAW = { id: MESSAGE, attachments: [{ id: "300", filename: "prior.txt", description: null, url: "https://cdn.example.invalid/private" }], future: { value: null } }
function response(value: unknown = RAW, status = 200): Response { return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } }) }
function fixture(context: test.TestContext, handle: typeof fetch) {
  let globalCalls = 0, calls = 0, sleeps = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("No global fetch") })
  context.after(() => { assert.equal(globalCalls, 0); assert.equal(sleeps, 0) })
  const client = new DiscordClient({ token: TOKEN, apiBaseUrl: "https://attachment-edit.invalid/api/v10", maxRetries: 3,
    sleep: async () => { sleeps++; throw new Error("No transport retries") },
    fetchImplementation: async (input, init) => {
      calls++
      const url = new URL(String(input)), headers = new Headers(init?.headers)
      assert.equal(url.origin, "https://attachment-edit.invalid"); assert.equal(url.pathname, ROUTE); assert.equal(url.search, ""); assert.equal(url.hash, "")
      assert.equal(init?.redirect, "error"); assert.equal(headers.get("Authorization"), `Bot ${TOKEN}`); assert.equal(headers.get("X-Audit-Log-Reason"), null)
      return handle(input, init)
    },
  })
  return { client, calls: () => calls }
}
const EMPTY = { retained: [], uploads: [] }
function noPrivate(error: unknown): boolean {
  assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false)
  assert.doesNotMatch(String(error) + JSON.stringify(error), /private-attachment-edit|synthetic-attachment-edit-token|attachment-edit\.invalid/u)
  return true
}

test("attachment edit transport reads raw exact message evidence and emits complete JSON with explicit caption presence", async context => {
  const requests: unknown[] = []
  const f = fixture(context, async (_input, init) => { requests.push(init?.body === undefined ? null : JSON.parse(String(init.body))); return response() })
  assert.equal(typeof f.client.getMessageForAttachmentEdit, "function", "The strict attachment-edit message read port must exist")
  assert.equal(typeof f.client.editMessageAttachments, "function", "The complete attachment-set mutation port must exist")
  const raw = await f.client.getMessageForAttachmentEdit(CHANNEL, MESSAGE)
  assert.deepEqual(raw, RAW); assert.equal(Object.isFrozen(raw), true); assert.equal(Object.isFrozen((raw as typeof RAW).attachments[0]), true)
  assert.equal(Object.hasOwn(raw as object, "content"), false)
  await f.client.editMessageAttachments(CHANNEL, MESSAGE, { retained: [{ id: "300" }], uploads: [] })
  await f.client.editMessageAttachments(CHANNEL, MESSAGE, { retained: [{ id: "300" }], uploads: [], content: "" })
  await f.client.editMessageAttachments(CHANNEL, MESSAGE, { ...EMPTY, content: "literal @everyone <@&400> <@500>" })
  assert.deepEqual(requests, [null,
    { allowed_mentions: { parse: [], roles: [], users: [], replied_user: false }, attachments: [{ id: "300" }] },
    { allowed_mentions: { parse: [], roles: [], users: [], replied_user: false }, attachments: [{ id: "300" }], content: "" },
    { allowed_mentions: { parse: [], roles: [], users: [], replied_user: false }, attachments: [], content: "literal @everyone <@&400> <@500>" },
  ])
  assert.equal(f.calls(), 4)
})

test("attachment edit transport sends one encoded multipart with sparse slots and exact immutable wire bytes", async context => {
  const f = fixture(context, async (input, init) => {
    assert.equal(init?.method, "PATCH"); assert.ok(init?.body instanceof Blob)
    assert.equal(new Headers(init.headers).get("Content-Type"), null)
    assert.ok(init.body.size <= 12 * 1024 * 1024)
    const wire = new Request(String(input), init)
    assert.equal(wire.headers.get("Content-Type"), init.body.type)
    assert.match(init.body.type, /^multipart\/form-data;\s*boundary=/u)
    assert.deepEqual(new Uint8Array(await wire.clone().arrayBuffer()), new Uint8Array(await init.body.arrayBuffer()))
    const form = await wire.formData()
    assert.deepEqual([...form.keys()], ["payload_json", "files[8]", "files[0]"])
    assert.deepEqual(JSON.parse(String(form.get("payload_json"))), { allowed_mentions: { parse: [], roles: [], users: [], replied_user: false }, attachments: [{ id: "1" }, { id: "8", filename: "eight.txt", description: " exact description " }, { id: "0", filename: "zero.txt" }], content: "caption" })
    const file = form.get("files[8]") as File
    assert.equal(file.name, "eight.txt"); assert.deepEqual(new Uint8Array(await file.arrayBuffer()), new Uint8Array([3, 4]))
    assert.equal((form.get("files[0]") as File).name, "zero.txt")
    return response()
  })
  const backing = new Uint8Array([1, 2, 3, 4, 5])
  assert.deepEqual(await f.client.editMessageAttachments(CHANNEL, MESSAGE, { retained: [{ id: "1" }], uploads: [{ slot: 8, bytes: backing.subarray(2, 4), filename: "eight.txt", description: " exact description " }, { slot: 0, bytes: new Uint8Array([7]), filename: "zero.txt" }], content: "caption" }), RAW)
  assert.equal(f.calls(), 1)
})

test("attachment edit transport enforces attachment byte and metadata limits at their actual wire boundaries", async context => {
  const f = fixture(context, async (input, init) => {
    const wire = new Request(String(input), init), bytes = await wire.clone().arrayBuffer()
    assert.ok(bytes.byteLength <= 12 * 1024 * 1024)
    const form = await wire.formData(), payload = JSON.parse(String(form.get("payload_json"))) as { attachments: unknown[]; content: string }
    assert.equal(payload.attachments.length, 10); assert.equal(payload.content.length, 2000)
    assert.equal((form.get("files[9]") as File).size, 10 * 1024 * 1024)
    return response()
  })
  await f.client.editMessageAttachments(CHANNEL, MESSAGE, { retained: Array.from({ length: 9 }, (_, i) => ({ id: String(300 + i) })), uploads: [{ slot: 9, bytes: new Uint8Array(10 * 1024 * 1024), filename: "a".repeat(236) + ".txt", description: "雪".repeat(1024) }], content: "a".repeat(2000) })
  assert.equal(f.calls(), 1)
})

test("attachment edit transport refuses unsafe IDs graphs binary views and options before HTTP or callbacks", async context => {
  let callbacks = 0
  const f = fixture(context, async () => response())
  for (const id of ["0", "01", "18446744073709551616", { toString() { callbacks++; return CHANNEL } }]) for (const first of [true, false]) {
    await assert.rejects(f.client.getMessageForAttachmentEdit(first ? id as never : CHANNEL, first ? MESSAGE : id as never))
    await assert.rejects(f.client.editMessageAttachments(first ? id as never : CHANNEL, first ? MESSAGE : id as never, EMPTY))
  }
  const upload = () => ({ slot: 0, bytes: new Uint8Array([1]), filename: "a.txt" })
  const getter = Object.defineProperty({ ...EMPTY }, "uploads", { enumerable: true, get() { callbacks++; return [] } })
  const bytesGetter = new Uint8Array([1]); Object.defineProperty(bytesGetter, "byteLength", { get() { callbacks++; return 1 } })
  const byteProxy = new Proxy(new Uint8Array([1]), { get() { callbacks++; return 1 } })
  const sparse = Array(1)
  const invalid: unknown[] = [null, {}, { ...EMPTY, content: undefined }, { ...EMPTY, content: null }, { ...EMPTY, content: "a".repeat(2001) }, { ...EMPTY, content: "\ud800" }, { ...EMPTY, content: "\u0000" },
    { ...EMPTY, allowed_mentions: { parse: ["everyone"] } }, { ...EMPTY, attachments: [] }, { ...EMPTY, retained: [{ id: "300", filename: "changed.txt" }] }, { ...EMPTY, retained: [{ id: "300", description: "new" }] }, { ...EMPTY, retained: [{ id: "300" }, { id: "300" }] },
    { ...EMPTY, uploads: sparse }, { ...EMPTY, uploads: Object.assign([], { unknown: true }) }, { ...EMPTY, retained: Array.from({ length: 11 }, (_, i) => ({ id: String(i + 1) })) },
    { retained: [{ id: "1" }], uploads: [{ ...upload(), slot: 1 }] }, { ...EMPTY, uploads: [upload(), upload()] }, { ...EMPTY, uploads: [upload(), { ...upload(), slot: 1, filename: "A.TXT" }] },
    ...[-1, -0, 10, 0.5, NaN, "0"].map(slot => ({ ...EMPTY, uploads: [{ ...upload(), slot }] })),
    ...[new Uint8Array(), new Uint8Array(10 * 1024 * 1024 + 1), bytesGetter, byteProxy, new Uint8Array(new SharedArrayBuffer(1))].map(bytes => ({ ...EMPTY, uploads: [{ ...upload(), bytes }] })),
    { ...EMPTY, uploads: [{ ...upload(), bytes: new Uint8Array(6 * 1024 * 1024) }, { ...upload(), slot: 1, filename: "b.txt", bytes: new Uint8Array(5 * 1024 * 1024) }] },
    ...["", "../file", "a\n.txt", "a".repeat(241), "e\u0301.txt", "\ud800"].map(filename => ({ ...EMPTY, uploads: [{ ...upload(), filename }] })),
    ...[undefined, null, "", "   ", "a".repeat(1025), "\ud800", "\u0000"].map(description => ({ ...EMPTY, uploads: [{ ...upload(), description }] })),
    Object.create(EMPTY), getter, new Proxy(EMPTY, { ownKeys() { callbacks++; return [] } }),
  ]
  for (const input of invalid) await assert.rejects(f.client.editMessageAttachments(CHANNEL, MESSAGE, input as never))
  for (const options of [{ body: {} }, { multipartBody: new FormData() }, { auditReason: PRIVATE }, { expectedSuccessStatus: 201 }, { authentication: "none" }, { automaticRateLimitRetry: true }, { signal: {} }, Object.create({ signal: new AbortController().signal }), Object.create(new Proxy({}, { has() { callbacks++; return false } })), Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return undefined } }), new Proxy({}, { ownKeys() { callbacks++; return [] } })]) {
    await assert.rejects(f.client.getMessageForAttachmentEdit(CHANNEL, MESSAGE, options as never))
    await assert.rejects(f.client.editMessageAttachments(CHANNEL, MESSAGE, EMPTY, options as never))
  }
  for (const prototype of [Object.prototype, Array.prototype]) {
    const saved = Object.getOwnPropertyDescriptor(prototype, "toJSON")
    try { Object.defineProperty(prototype, "toJSON", { configurable: true, get() { callbacks++; throw new Error(PRIVATE) } }); await assert.rejects(f.client.editMessageAttachments(CHANNEL, MESSAGE, EMPTY)) }
    finally { if (saved) Object.defineProperty(prototype, "toJSON", saved); else Reflect.deleteProperty(prototype, "toJSON") }
  }
  assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
})

test("attachment edit transport requires exact200 and keeps provider diagnostics numeric private and nonretried", async context => {
  for (const edit of [false, true]) for (const status of [201, 202, 204, 206, 301, 400, 403, 404, 429, 503]) for (const code of [50013, PRIVATE]) {
    const f = fixture(context, async () => status === 204 ? new Response(null, { status }) : response({ code, message: PRIVATE, retry_after: 0.001 }, status))
    await assert.rejects(edit ? f.client.editMessageAttachments(CHANNEL, MESSAGE, EMPTY) : f.client.getMessageForAttachmentEdit(CHANNEL, MESSAGE), error => {
      noPrivate(error)
      if (error instanceof DiscordApiError) { assert.equal(error.code, code === 50013 ? 50013 : undefined); assert.equal(error.route, "/channels/{channel.id}/messages/{message.id}") }
      return true
    })
    assert.equal(f.calls(), 1)
  }
  for (const edit of [false, true]) for (const bodyFailure of [false, true]) {
    const f = fixture(context, async () => { if (!bodyFailure) throw new Error(PRIVATE); const raw = response(); Object.defineProperty(raw, "text", { value: async () => { throw new Error(PRIVATE) } }); return raw })
    await assert.rejects(edit ? f.client.editMessageAttachments(CHANNEL, MESSAGE, EMPTY) : f.client.getMessageForAttachmentEdit(CHANNEL, MESSAGE), noPrivate)
    assert.equal(f.calls(), 1)
  }
})

test("attachment edit transport bounds decoded raw response bytes and rejects malformed immutable graph evidence", async context => {
  const overhead = Buffer.byteLength('{"padding":""}'), length = 262144 - overhead
  let text = JSON.stringify({ padding: "雪".repeat(Math.floor(length / 3)) + "x".repeat(length % 3) })
  assert.equal(Buffer.byteLength(text), 262144)
  const f = fixture(context, async () => new Response(text, { status: 200 }))
  for (const edit of [false, true]) {
    const invoke = () => edit ? f.client.editMessageAttachments(CHANNEL, MESSAGE, EMPTY) : f.client.getMessageForAttachmentEdit(CHANNEL, MESSAGE)
    assert.ok(await invoke()); const valid = text
    text = JSON.stringify({ padding: "x".repeat(262145 - overhead) }); await assert.rejects(invoke(), /local response bound/u)
    for (const malformed of ["", "{bad", "null", "[]", '{"future":"\\ud800"}', '{"toJSON":"private"}', '{"__proto__":{}}', '{"number":-0}', JSON.stringify({ future: Array(1001).fill(null) })]) { text = malformed; await assert.rejects(invoke()) }
    text = valid
  }
})

test("attachment edit transport captures binary and optional values before encoding or provider awaits", async context => {
  let release!: (value: Response) => void
  const wait = new Promise<Response>(resolve => { release = resolve })
  const f = fixture(context, async (_input, init) => {
    const form = await new Request("https://attachment-edit.invalid", init).formData()
    assert.deepEqual(JSON.parse(String(form.get("payload_json"))), { allowed_mentions: { parse: [], roles: [], users: [], replied_user: false }, attachments: [{ id: "300" }, { id: "8", filename: "captured.txt", description: "captured" }], content: "captured caption" })
    assert.deepEqual(new Uint8Array(await (form.get("files[8]") as File).arrayBuffer()), new Uint8Array([1, 2]))
    release(response()); return wait
  })
  const bytes = new Uint8Array([1, 2]), input: EditMessageAttachmentsInput = { retained: [{ id: "300" }], uploads: [{ slot: 8, bytes, filename: "captured.txt", description: "captured" }], content: "captured caption" }
  const signal = new AbortController(), replaced = new AbortController(); replaced.abort(PRIVATE); const options = { signal: signal.signal }
  const pending = f.client.editMessageAttachments(CHANNEL, MESSAGE, input, options)
  bytes.fill(9); (input.retained[0] as { id: string }).id = "999"; (input.uploads[0] as { filename: string }).filename = "mutated.txt"; input.content = "mutated"; options.signal = replaced.signal
  assert.deepEqual(await pending, RAW); assert.equal(f.calls(), 1)
})

test("attachment edit transport isolates late inherited native request controls after multipart encoding", async context => {
  let callbacks = 0
  for (const key of ["body", "auditReason", "authentication", "responseFormat", "requireEmptySuccessBody"]) {
    const raw = response()
    const f = fixture(context, async (_input, init) => { assert.equal(Object.getPrototypeOf(init), null); return raw })
    const pending = f.client.editMessageAttachments(CHANNEL, MESSAGE, { ...EMPTY, uploads: [{ slot: 0, bytes: new Uint8Array([1]), filename: "a.txt" }] })
    const before = Object.getOwnPropertyDescriptor(Object.prototype, key)
    try {
      Object.defineProperty(Object.prototype, key, { configurable: true, get() { callbacks++; return undefined } })
      assert.deepEqual(await pending, RAW)
    } finally { if (before) Object.defineProperty(Object.prototype, key, before); else Reflect.deleteProperty(Object.prototype, key) }
    assert.equal(f.calls(), 1)
  }
  const f = fixture(context, async (_input, init) => { assert.equal(Object.getPrototypeOf(init), null); return response() })
  assert.deepEqual(await f.client.getMessageForAttachmentEdit(CHANNEL, MESSAGE), RAW)
  assert.equal(callbacks, 0)
})

test("attachment edit transport preserves native cancellation before encoding during fetch and after body acceptance", async context => {
  let callbacks = 0
  const early = new AbortController(); early.abort(new Proxy({}, { get() { callbacks++; throw new Error(PRIVATE) } }))
  const unused = fixture(context, async () => response())
  for (const edit of [false, true]) await assert.rejects(edit ? unused.client.editMessageAttachments(CHANNEL, MESSAGE, EMPTY, { signal: early.signal }) : unused.client.getMessageForAttachmentEdit(CHANNEL, MESSAGE, { signal: early.signal }))
  assert.equal(unused.calls(), 0)
  const encoding = new AbortController()
  const pending = unused.client.editMessageAttachments(CHANNEL, MESSAGE, { ...EMPTY, uploads: [{ slot: 0, bytes: new Uint8Array([1]), filename: "a.txt" }] }, { signal: encoding.signal })
  encoding.abort(PRIVATE); await assert.rejects(pending); assert.equal(unused.calls(), 0)
  for (const edit of [false, true]) {
    const flight = new AbortController(), f = fixture(context, async (_input, init) => { assert.ok(init?.signal); flight.abort(PRIVATE); assert.equal(init.signal.aborted, true); throw init.signal.reason })
    await assert.rejects(edit ? f.client.editMessageAttachments(CHANNEL, MESSAGE, EMPTY, { signal: flight.signal }) : f.client.getMessageForAttachmentEdit(CHANNEL, MESSAGE, { signal: flight.signal }), noPrivate); assert.equal(f.calls(), 1)
    const late = new AbortController(), options: { signal?: AbortSignal } = { signal: late.signal }, delayed = fixture(context, async () => {
      const raw = response(); Object.defineProperty(raw, "text", { value: async () => { delete options.signal; Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } }); late.abort(new Proxy({}, { get() { callbacks++; throw new Error(PRIVATE) } })); return JSON.stringify(RAW) } }); return raw
    })
    await assert.rejects(edit ? delayed.client.editMessageAttachments(CHANNEL, MESSAGE, EMPTY, options) : delayed.client.getMessageForAttachmentEdit(CHANNEL, MESSAGE, options), noPrivate); assert.equal(delayed.calls(), 1)
  }
  assert.equal(callbacks, 0)
})
