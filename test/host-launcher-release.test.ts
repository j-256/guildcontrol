import assert from "node:assert/strict"
import test from "node:test"
import { CONNECTOR_VERSION } from "../src/constants.js"

const release = await import("../src/host-launcher-release.js").catch((error: NodeJS.ErrnoException) => { if (error.code === "ERR_MODULE_NOT_FOUND") return undefined; throw error })
const PRIVATE = "private-registry-provider-value"
const NOW = "2026-11-23T12:34:56.789Z"
const valid = () => new Response(JSON.stringify({ name: "guildctl", version: "12.34.56-rc.2+build.7", description: PRIVATE, dist: { tarball: `https://private.invalid/${PRIVATE}`, integrity: PRIVATE }, scripts: { install: PRIVATE }, maintainers: [{ name: PRIVATE, email: PRIVATE }] }), { status: 200 })
function noPrivate(error: unknown): boolean {
  assert.ok(error instanceof Error)
  assert.equal(Object.hasOwn(error, "cause"), false)
  assert.doesNotMatch(String(error) + JSON.stringify(error), /private-registry|private\.invalid|registry\.npmjs|guildctl\/latest/u)
  return true
}
function fixture(context: test.TestContext, handle: typeof fetch = async () => valid()) {
  let calls = 0, globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error(PRIVATE) })
  context.after(() => assert.equal(globalCalls, 0))
  const fetchImplementation: typeof fetch = async (input, init) => {
    calls++
    assert.equal(String(input), "https://registry.npmjs.org/guildctl/latest")
    assert.equal(Object.getPrototypeOf(init), null)
    assert.equal(init?.method, "GET"); assert.equal(init?.redirect, "error"); assert.equal(init?.credentials, "omit")
    assert.equal(init?.body, undefined)
    assert.deepEqual([...new Headers(init?.headers)], [["accept", "application/json"]])
    assert.ok(init?.signal instanceof AbortSignal)
    return handle(input, init)
  }
  return { options: { fetchImplementation, clock: () => new Date(NOW) }, calls: () => calls }
}

test("launcher release installed source is offline and does not certify registry availability", async context => {
  assert.equal(typeof release?.resolveHostLauncherRelease, "function", "The bounded release resolver must exist")
  let callbacks = 0
  const f = fixture(context)
  const result = await release!.resolveHostLauncherRelease("installed", { fetchImplementation: async () => { callbacks++; throw new Error(PRIVATE) }, clock() { callbacks++; throw new Error(PRIVATE) } })
  assert.deepEqual(result, { source: "installed", version: CONNECTOR_VERSION, registryChecked: false, checkedAt: null })
  assert.equal(Object.isFrozen(result), true); assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
})

test("launcher release registry source uses one exact native GET and discards all unrelated metadata", async context => {
  const f = fixture(context)
  const result = await release!.resolveHostLauncherRelease("registry-latest", f.options)
  assert.deepEqual(result, { source: "registry-latest", version: "12.34.56-rc.2+build.7", registryChecked: true, checkedAt: NOW })
  assert.equal(Object.isFrozen(result), true); assert.doesNotMatch(JSON.stringify(result), /private|tarball|scripts|integrity|maintainer/u); assert.equal(f.calls(), 1)
  assert.deepEqual(release!.HOST_LAUNCHER_RELEASE_SOURCES, ["installed", "registry-latest"])
  assert.equal(Object.isFrozen(release!.HOST_LAUNCHER_RELEASE_SOURCES), true)
})

test("launcher release refuses source and option aliases accessors proxies and inherited controls before callbacks or HTTP", async context => {
  let callbacks = 0
  const f = fixture(context)
  for (const source of [undefined, null, "", "latest", "registry", "registry-latest ", "https://registry.npmjs.org/guildctl/latest", {}, new Proxy({}, { get() { callbacks++; return "registry-latest" } })]) await assert.rejects(release!.resolveHostLauncherRelease(source as never, f.options), noPrivate)
  for (const options of [null, [], { ...f.options, source: "installed" }, { ...f.options, url: PRIVATE }, { ...f.options, timeoutMs: 1 }, { ...f.options, headers: {} }, { ...f.options, signal: {} }, { fetchImplementation: undefined }, { clock: undefined }, { clock: {} }, { fetchImplementation: new Proxy(async () => valid(), { apply() { callbacks++; return valid() } }) }, Object.create(f.options), Object.create(new Proxy({}, { has() { callbacks++; return false } })), Object.defineProperty({}, "fetchImplementation", { enumerable: true, get() { callbacks++; return f.options.fetchImplementation } }), new Proxy(f.options, { ownKeys() { callbacks++; return [] } })]) await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", options as never), noPrivate)
  const inherited = Object.getOwnPropertyDescriptor(Object.prototype, "clock")
  try {
    Object.defineProperty(Object.prototype, "clock", { configurable: true, get() { callbacks++; return () => new Date(NOW) } })
    await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", { fetchImplementation: f.options.fetchImplementation }), noPrivate)
  } finally { if (inherited) Object.defineProperty(Object.prototype, "clock", inherited); else Reflect.deleteProperty(Object.prototype, "clock") }
  assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
})

test("launcher release requires exact200 and never retries redirects provider errors or transport failures", async context => {
  for (const status of [201, 202, 204, 206, 301, 302, 307, 308, 400, 401, 403, 404, 408, 429, 500, 503]) {
    const f = fixture(context, async () => status === 204 ? new Response(null, { status }) : new Response(PRIVATE, { status, headers: { Location: `https://private.invalid/${PRIVATE}`, "Retry-After": "0" } }))
    await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", f.options), noPrivate); assert.equal(f.calls(), 1)
  }
  const f = fixture(context, async () => { throw new Error(PRIVATE) })
  await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", f.options), noPrivate); assert.equal(f.calls(), 1)
})

test("launcher release admits only own exact package and bounded canonical versions with strict duplicate-free JSON", async context => {
  for (const body of ["", "{bad", "null", "[]", "{}", '{"name":"guildctl"}', '{"version":"1.2.3"}', '{"name":"other","version":"1.2.3"}', '{"name":null,"version":"1.2.3"}', '{"name":"guildctl","version":1}', '{"name":"guildctl","name":"guildctl","version":"1.2.3"}', '{"name":"guildctl","version":"1.2.3","nested":{"x":1,"x":2}}', '{"name":"guildctl","version":"1.2.3","nested":{"x":1,"\\u0078":2}}', '\ufeff{"name":"guildctl","version":"1.2.3"}']) {
    const f = fixture(context, async () => new Response(body))
    await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", f.options), noPrivate); assert.equal(f.calls(), 1)
  }
  for (const version of ["latest", "v1.2.3", "1.2", "01.2.3", "1.02.3", "1.2.03", "1.2.3-01", "1.2.3+", "1.2.3 ", "1.2.3\n", "1.2.3-" + "a".repeat(251), "1.2.3\ud800"]) {
    const f = fixture(context, async () => new Response(JSON.stringify({ name: "guildctl", version })))
    await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", f.options), noPrivate)
  }
  const f = fixture(context, async () => new Response('{"name":"guildctl","version":"999999999999999999999999999999999.2.3","other":{"toJSON":"ignored","__proto__":"ignored"}}'))
  assert.equal((await release!.resolveHostLauncherRelease("registry-latest", f.options)).version, "999999999999999999999999999999999.2.3")
})

test("launcher release checks actual UTF8 bytes at1MiB and bounds malformed nested metadata", async context => {
  const prefix = '{"name":"guildctl","version":"1.2.3","padding":"', suffix = '"}', bytes = 1_048_576 - Buffer.byteLength(prefix + suffix)
  const exact = prefix + "雪".repeat(Math.floor(bytes / 3)) + "x".repeat(bytes % 3) + suffix
  assert.equal(Buffer.byteLength(exact), 1_048_576)
  const f = fixture(context, async () => new Response(exact, { headers: { "Content-Length": "1" } }))
  assert.equal((await release!.resolveHostLauncherRelease("registry-latest", f.options)).version, "1.2.3")
  for (const body of [exact + " ", '{"name":"guildctl","version":"1.2.3","nested":' + "[".repeat(100) + "null" + "]".repeat(100) + "}", new Uint8Array([123, 34, 120, 34, 58, 34, 255, 34, 125])]) {
    const bad = fixture(context, async () => new Response(body))
    await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", bad.options), noPrivate)
  }
})

test("launcher release refuses forged native response metadata without invoking getters", async context => {
  let callbacks = 0
  const legacyState = (raw: Response) => Reflect.ownKeys(raw).map(key => Object.getOwnPropertyDescriptor(raw, key)?.value as unknown).find(value => value && typeof value === "object" && Object.hasOwn(value, "status")) as object | undefined
  const legacyCases = legacyState(valid()) ? [() => { const raw=valid(); const state=legacyState(raw)!; Object.setPrototypeOf(state, Object.defineProperty({}, "status", { get() { callbacks++; return 200 } })); Reflect.deleteProperty(state, "status"); return raw }] : []
  for (const make of [...legacyCases, () => ({}), () => new Proxy(valid(), { get(_target, key) { if (key === "then") return undefined; callbacks++; throw new Error(PRIVATE) } }), () => Object.defineProperty(valid(), "status", { get() { callbacks++; return 200 } }), () => Object.defineProperty(valid(), "text", { get() { callbacks++; return async () => PRIVATE } }), () => Object.defineProperty(valid(), "arrayBuffer", { get() { callbacks++; return async () => new ArrayBuffer(1) } }), () => { const raw = valid(); Object.defineProperty(raw.body!, "locked", { get() { callbacks++; return false } }); return raw }]) {
    const f = fixture(context, async () => make() as Response)
    await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", f.options), noPrivate)
  }
  const f = fixture(context, async () => new Response(new ReadableStream({ start(controller) { controller.error(new Error(PRIVATE)) } })))
  await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", f.options), noPrivate)
  assert.equal(callbacks, 0)
})

test("launcher release captures runtime ports clock and native cancellation before provider awaits", async context => {
  let finish!: (value: Response) => void
  const pendingResponse = new Promise<Response>(resolve => { finish = resolve })
  const signal = new AbortController(), f = fixture(context, async () => pendingResponse)
  const options = { ...f.options, signal: signal.signal }
  const pending = release!.resolveHostLauncherRelease("registry-latest", options)
  options.fetchImplementation = async () => { throw new Error(PRIVATE) }; options.clock = () => new Date("invalid"); options.signal = new AbortController().signal
  Object.defineProperty(signal.signal, "aborted", { get() { throw new Error(PRIVATE) } })
  finish(valid())
  assert.equal((await pending).checkedAt, NOW); assert.equal(f.calls(), 1)
})

test("launcher release preserves abort before fetch during ignored fetch and after body acceptance without reason callbacks", async context => {
  let callbacks = 0
  const early = new AbortController(); early.abort(new Proxy({}, { get() { callbacks++; throw new Error(PRIVATE) } }))
  const never = fixture(context)
  await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", { ...never.options, signal: early.signal }), noPrivate); assert.equal(never.calls(), 0)
  const during = new AbortController(), f = fixture(context, async () => new Promise<Response>(() => undefined))
  const pending = release!.resolveHostLauncherRelease("registry-latest", { ...f.options, signal: during.signal })
  during.abort(new Proxy({}, { get() { callbacks++; throw new Error(PRIVATE) } }))
  await assert.rejects(pending, noPrivate); assert.equal(f.calls(), 1)
  const late = new AbortController(), lateFetch = fixture(context, async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{"name":"guildctl","version":"1.2.3"}')); late.abort(PRIVATE); controller.close() } })))
  await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", { ...lateFetch.options, signal: late.signal }), noPrivate)
  assert.equal(callbacks, 0)
})

test("launcher release bounds even an injected fetch that ignores cancellation to five seconds", { timeout: 8_000 }, async context => {
  const source = new AbortController(); context.after(() => source.abort())
  const f = fixture(context, async () => new Promise<Response>(() => undefined))
  const started = performance.now()
  await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", { ...f.options, signal: source.signal }), noPrivate)
  assert.ok(performance.now() - started >= 4_500)
  assert.equal(f.calls(), 1)
})

test("launcher release refuses a runtime promise with an accessor override before assimilation callbacks", async context => {
  let callbacks = 0, calls = 0
  fixture(context)
  const pending = Promise.resolve(valid())
  Object.defineProperty(pending, "then", { get() { callbacks++; throw new Error(PRIVATE) } })
  await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", { fetchImplementation: (() => { calls++; return pending }) as typeof fetch }), noPrivate)
  assert.equal(calls, 1); assert.equal(callbacks, 0)
})

test("launcher release does not inspect hostile fetch or body rejection reasons", async context => {
 let callbacks=0
 const reason=new Proxy({}, {get(){callbacks++;throw new Error(PRIVATE)},getPrototypeOf(){callbacks++;throw new Error(PRIVATE)}})
 for(const body of [false,true]) {
  const f=fixture(context,async()=>{if(!body)throw reason;return new Response(new ReadableStream({start(controller){controller.error(reason)}}))})
  await assert.rejects(release!.resolveHostLauncherRelease("registry-latest",f.options),noPrivate)
 }
 assert.equal(callbacks,0)
})

test("launcher release validates the selected clock without serialization callbacks and checks cancellation after stamping", async context => {
 let callbacks=0
 const overridden=new Date(NOW);Object.defineProperty(overridden,"toISOString",{get(){callbacks++;return()=>NOW}})
 for(const clock of [()=>new Date("invalid"),()=>({getTime(){callbacks++;return 0}}),()=>new Proxy(new Date(NOW),{get(){callbacks++;return NOW}}),()=>overridden,()=>{throw new Error(PRIVATE)}]) {
  const f=fixture(context)
  await assert.rejects(release!.resolveHostLauncherRelease("registry-latest",{...f.options,clock:clock as ()=>Date}),noPrivate)
  assert.equal(f.calls(),1)
 }
 const stop=new AbortController(),f=fixture(context)
 await assert.rejects(release!.resolveHostLauncherRelease("registry-latest",{...f.options,signal:stop.signal,clock(){stop.abort(new Proxy({},{get(){callbacks++;throw new Error(PRIVATE)}}));return new Date(NOW)}}),noPrivate)
 assert.equal(callbacks,0)
})

test("launcher release aborts a body read that ignores the request signal",async context=>{
 const stop=new AbortController(),f=fixture(context,async()=>new Response(new ReadableStream({pull(controller){stop.abort(PRIVATE);controller.enqueue(new TextEncoder().encode('{"name":"guildctl","version":"1.2.3"}'));controller.close()}},{highWaterMark:0})))
 await assert.rejects(release!.resolveHostLauncherRelease("registry-latest",{...f.options,signal:stop.signal}),noPrivate)
 assert.equal(f.calls(),1)
})

test("launcher release resolves mutable latest metadata independently without caching or certifying package bytes", async context => {
  let version = "1.2.3"
  const f = fixture(context, async () => new Response(JSON.stringify({ name: "guildctl", version, dist: { integrity: PRIVATE, tarball: `https://private.invalid/${PRIVATE}` } })))
  assert.equal((await release!.resolveHostLauncherRelease("registry-latest", f.options)).version, "1.2.3")
  version = "1.2.4"
  assert.equal((await release!.resolveHostLauncherRelease("registry-latest", f.options)).version, "1.2.4")
  assert.equal(f.calls(), 2)
})

test("launcher release refuses metadata overrides introduced during the native body read", async context => {
  let callbacks = 0, raw!: Response
  const f = fixture(context, async () => {
    raw = new Response(new ReadableStream({ pull(controller) { Object.defineProperty(raw, "status", { get() { callbacks++; return 200 } }); controller.enqueue(new TextEncoder().encode('{"name":"guildctl","version":"1.2.3"}')); controller.close() } }, { highWaterMark: 0 }))
    return raw
  })
  await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", f.options), noPrivate)
  assert.equal(callbacks, 0)
})

test("launcher release reconstructs fixed diagnostics when a previous local error is mutated and rethrown", async context => {
  let prior: unknown, callbacks = 0
  try { await release!.resolveHostLauncherRelease("invalid" as never) } catch (error) { prior = error }
  assert.ok(prior instanceof Error)
  Object.defineProperty(prior, "message", { configurable: true, get() { callbacks++; return PRIVATE } })
  Object.defineProperty(prior, "reason", { configurable: true, get() { callbacks++; return PRIVATE } })
  Object.defineProperty(prior, "provider", { value: PRIVATE, enumerable: true })
  const construct = Object.getPrototypeOf(prior).constructor as new (reason: unknown) => Error
  for (const rejected of [prior, new construct(PRIVATE), new construct(new Proxy({}, { get() { callbacks++; throw new Error(PRIVATE) } }))]) {
    const f = fixture(context, async () => { throw rejected })
    await assert.rejects(release!.resolveHostLauncherRelease("registry-latest", f.options), error => {
      assert.notEqual(error, rejected)
      return noPrivate(error)
    })
    assert.equal(f.calls(), 1)
  }
  assert.equal(callbacks, 0)
})
