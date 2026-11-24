import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient } from "../src/discord-client.js"
import { DiscordApiError } from "../src/errors.js"
const APP = "100000000000000001", BOT = "100000000000000002", PRIVATE = "private-application-tag"
const evidence = () => ({ id: APP, bot: { id: BOT, bot: true }, tags: ["z", "a"], description: PRIVATE })
function fixture(t: test.TestContext, fetchImplementation: typeof fetch) {
  let calls = 0, globalCalls = 0, sleeps = 0
  t.mock.method(globalThis, "fetch", async () => { globalCalls++; throw Error("Global fetch forbidden") })
  t.after(() => { assert.equal(globalCalls, 0); assert.equal(sleeps, 0) })
  return { client: new DiscordClient({ token: "synthetic-token", maxRetries: 3, sleep: async () => { sleeps++; throw Error("Retry forbidden") }, fetchImplementation: async (url, init) => { calls++; return fetchImplementation(url, init) } }), calls: () => calls }
}
function safe(error: unknown): boolean {
  assert.ok(error instanceof Error); assert.equal(error.cause, undefined)
  assert.doesNotMatch(String(error) + JSON.stringify(error), /private-application-tag|synthetic-token|example\.invalid/u)
  return true
}
test("application tag ports use strict fixed GET and sparse sorted PATCH without sibling fields", async t => {
  const requests: RequestInit[] = []
  const f = fixture(t, async (url, init) => { assert.equal(String(url), "https://discord.com/api/v10/applications/@me"); requests.push(init!); return Response.json(evidence()) })
  assert.equal(typeof f.client.getCurrentApplicationTagEvidence, "function", "Missing dedicated tag evidence port")
  assert.deepEqual(await f.client.getCurrentApplicationTagEvidence(), { applicationId: APP, botId: BOT, tags: ["a", "z"], coverage: "reported" })
  await f.client.modifyCurrentApplicationTags({ tags: ["z", "a"] })
  await f.client.modifyCurrentApplicationTags({ tags: [] })
  assert.deepEqual(requests.map(r => r.method), ["GET", "PATCH", "PATCH"])
  assert.equal(requests[0]!.body, undefined)
  assert.equal(requests[1]!.body, '{"tags":["a","z"]}')
  assert.equal(requests[2]!.body, '{"tags":[]}')
  for (const request of requests) { assert.equal(request.redirect, "error"); assert.equal(Object.getPrototypeOf(request), null); assert.equal(new Headers(request.headers).get("X-Audit-Log-Reason"), null) }
})
test("application tag strict statuses never retry and diagnostics expose only numeric codes", async t => {
  for (const method of ["getCurrentApplicationTagEvidence", "modifyCurrentApplicationTags"] as const) for (const status of [201, 202, 204, 206, 302, 403, 408, 429, 503]) {
    const f = fixture(t, async () => new Response(status === 204 ? null : JSON.stringify({ ...evidence(), code: 50013, message: PRIVATE, retry_after: 0.001 }), { status, statusText: PRIVATE }))
    const promise = method === "getCurrentApplicationTagEvidence" ? f.client[method]() : f.client[method]({ tags: [] })
    await assert.rejects(promise, error => { safe(error); if (status >= 400) { assert.ok(error instanceof DiscordApiError); assert.equal(error.code, 50013); assert.equal(error.route, "/applications/@me") }; return true })
    assert.equal(f.calls(), 1)
  }
})
test("application tag ports refuse nonclosed inputs and hostile options without dispatch or callbacks", async t => {
  let callbacks = 0
  const f = fixture(t, async () => { throw Error("Invalid dispatch") })
  for (const input of [null, {}, [], { tags: null }, { tags: ["a", "a"] }, { tags: [], description: PRIVATE }, Object.create({ tags: [] }), Object.defineProperty({}, "tags", { enumerable: true, get() { callbacks++; return [] } }), new Proxy({ tags: [] }, { ownKeys() { callbacks++; return [] } })]) await assert.rejects(f.client.modifyCurrentApplicationTags(input as never), safe)
  for (const options of [{ body: {} }, { auditReason: PRIVATE }, { signal: {} }, Object.create(new Proxy({}, { has() { callbacks++; return false } })), Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return undefined } })]) {
    await assert.rejects(f.client.getCurrentApplicationTagEvidence(options as never), safe)
    await assert.rejects(f.client.modifyCurrentApplicationTags({ tags: [] }, options as never), safe)
  }
  assert.equal(f.calls(), 0); assert.equal(callbacks, 0)
})
test("application tag responses require complete bounded duplicate-free JSON and explicit valid tags", async t => {
  for (const raw of ["", "{}", '{"id":"100000000000000001","id":"100000000000000001","bot":{"id":"100000000000000002","bot":true},"tags":[]}', JSON.stringify({ ...evidence(), tags: null }), JSON.stringify({ ...evidence(), tags: ["a", "a"] }), JSON.stringify({ ...evidence(), description: "x".repeat(262144) })]) {
    const f = fixture(t, async () => new Response(raw))
    await assert.rejects(f.client.getCurrentApplicationTagEvidence(), safe); assert.equal(f.calls(), 1)
  }
  const f = fixture(t, async () => Response.json({ id: APP, bot: { id: BOT, bot: true } }))
  assert.deepEqual(await f.client.getCurrentApplicationTagEvidence(), { applicationId: APP, botId: BOT, tags: null, coverage: "omitted" })
})

test("application tag native cancellation covers predispatch and postread without retries", async t => {
  const before = new AbortController(); before.abort()
  const f = fixture(t, async () => { throw Error("Aborted dispatch") })
  await assert.rejects(f.client.getCurrentApplicationTagEvidence({ signal: before.signal }), safe)
  await assert.rejects(f.client.modifyCurrentApplicationTags({ tags: [] }, { signal: before.signal }), safe)
  assert.equal(f.calls(), 0)
  for (const mutation of [false, true]) {
    const controller = new AbortController()
    const g = fixture(t, async (_url, init) => {
      assert.ok(init?.signal instanceof AbortSignal)
      assert.notEqual(init.signal, controller.signal)
      const response = Response.json(evidence())
      Object.defineProperty(response, "text", { value: async () => { controller.abort(PRIVATE); return JSON.stringify(evidence()) } })
      return response
    })
    await assert.rejects(mutation ? g.client.modifyCurrentApplicationTags({ tags: [] }, { signal: controller.signal }) : g.client.getCurrentApplicationTagEvidence({ signal: controller.signal }), safe)
    assert.equal(g.calls(), 1)
  }
})

test("application tag capture owns input and options before asynchronous transport", async t => {
  const tags = ["z", "a"], controller = new AbortController()
  const options = { signal: controller.signal }
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const f = fixture(t, async (_url, init) => {
    assert.equal(init?.body, '{"tags":["a","z"]}')
    await gate
    return Response.json(evidence())
  })
  const pending = f.client.modifyCurrentApplicationTags({ tags }, options)
  tags[0] = PRIVATE; options.signal = new AbortController().signal
  release()
  assert.deepEqual((await pending).tags, ["a", "z"])
  assert.equal(f.calls(), 1)
})

test("application tag decoded byte bound is exact and independent of Content-Length", async t => {
  const prefix = JSON.stringify({ ...evidence(), padding: "" })
  const remaining = 262144 - Buffer.byteLength(prefix)
  for (const extra of [0, 1]) {
    const f = fixture(t, async () => new Response(JSON.stringify({ ...evidence(), padding: "x".repeat(remaining + extra) }), { headers: { "Content-Length": extra ? "1" : "999999999" } }))
    if (extra) await assert.rejects(f.client.getCurrentApplicationTagEvidence(), safe)
    else assert.deepEqual((await f.client.getCurrentApplicationTagEvidence()).tags, ["a", "z"])
    assert.equal(f.calls(), 1)
  }
  const f = fixture(t, async () => Response.json({ ...evidence(), padding: "界".repeat(90000) }))
  await assert.rejects(f.client.modifyCurrentApplicationTags({ tags: [] }), safe)
})

test("application tag transport and body-read exceptions stay private without retry", async t => {
  for (const reading of [false, true]) for (const mutation of [false, true]) {
    const f = fixture(t, async () => {
      if (!reading) throw new Error(PRIVATE, { cause: Error(PRIVATE) })
      const response = Response.json(evidence())
      Object.defineProperty(response, "text", { value: async () => { throw Error(PRIVATE) } })
      return response
    })
    await assert.rejects(mutation ? f.client.modifyCurrentApplicationTags({ tags: [] }) : f.client.getCurrentApplicationTagEvidence(), safe)
    assert.equal(f.calls(), 1)
  }
})

test("application tag error metadata ignores inherited getters and string provider codes", async t => {
  let callbacks = 0
  for (const property of ["code", "retry_after"]) for (const mutation of [false, true]) {
    const f = fixture(t, async () => {
      Object.defineProperty(Object.prototype, property, { configurable: true, get() { callbacks++; throw Error(PRIVATE) } })
      return new Response("{}", { status: property === "code" ? 403 : 429 })
    })
    try { await assert.rejects(mutation ? f.client.modifyCurrentApplicationTags({ tags: [] }) : f.client.getCurrentApplicationTagEvidence(), safe) }
    finally { Reflect.deleteProperty(Object.prototype, property) }
    assert.equal(f.calls(), 1)
  }
  for (const code of [PRIVATE, -1, 1.5, 9007199254740992]) {
    const f = fixture(t, async () => Response.json({ code, message: PRIVATE }, { status: 403 }))
    await assert.rejects(f.client.getCurrentApplicationTagEvidence(), error => { safe(error); assert.ok(error instanceof DiscordApiError); assert.equal(error.code, undefined); return true })
  }
  assert.equal(callbacks, 0)
})

test("application tag native response projects identities, freezes output and never manufactures cleared tags", async t => {
  for (const mutation of [false, true]) {
    const f = fixture(t, async () => Response.json({ id: APP, bot: { id: BOT, bot: true }, tags: [] }))
    const result = await (mutation ? f.client.modifyCurrentApplicationTags({ tags: [] }) : f.client.getCurrentApplicationTagEvidence())
    assert.deepEqual(result, { applicationId: APP, botId: BOT, tags: [], coverage: "reported" })
    assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.tags))
    const omitted = fixture(t, async () => Response.json({ id: APP, bot: { id: BOT, bot: true } }))
    const unknown = await (mutation ? omitted.client.modifyCurrentApplicationTags({ tags: [] }) : omitted.client.getCurrentApplicationTagEvidence())
    assert.equal(unknown.coverage, "omitted"); assert.equal(unknown.tags, null)
  }
})

test("application tag addition preserves existing generic current-app and limited-intent wires", async t => {
  const requests: RequestInit[] = []
  const f = fixture(t, async (_url, init) => { requests.push(init!); return Response.json(evidence()) })
  await f.client.getCurrentApplication()
  await f.client.modifyCurrentApplicationFlags({ flags: 1 << 15 })
  assert.equal(requests[0]!.body, undefined)
  assert.equal(requests[1]!.body, '{"flags":32768}')
})
