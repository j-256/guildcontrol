import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { runGuildControlServer } from "../src/mcp.js"
import type { ConnectorService } from "../src/service.js"
import { ApplicationTagExecutionError, ApplicationTagPlanChangedError, ApplicationTagOperationConflictError, WriteCoordinationQuarantinedError } from "../src/errors.js"
import { createRequestStateCodec } from "@modelcontextprotocol/server"
import { ScopePolicy } from "../src/policy.js"
import { operationKeyHash } from "../src/operation-store.js"
import { loadFixtureConfig } from "./config-fixture.js"
const DIGEST = `hmac-sha256:${"c".repeat(64)}`, OTHER_DIGEST = `hmac-sha256:${"d".repeat(64)}`
const KEY = "application-tag-operation-0001", REASON = "Review exact descriptive tag membership"
const APP = "900000000000000001", BOT = "900000000000000002"
const originalFetch = globalThis.fetch; let networkCalls = 0
test.before(() => { globalThis.fetch = (() => { networkCalls++; throw Error("Unexpected network") }) as typeof fetch })
test.after(() => { globalThis.fetch = originalFetch; assert.equal(networkCalls, 0) })
function request(tags: string[] = ["z", "a"]) { return { acknowledgeGlobalApplicationChange: true as const, tags, operationKey: KEY, reviewReason: REASON } }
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
  function onData(chunk: Buffer) {
    try { reader.append(chunk); while (true) { const message = reader.readMessage(); if (message === null) return; transport.onmessage?.(message) } }
    catch (error) { onError(error instanceof Error ? error : new Error(String(error))) }
  }
  return transport
}
async function fixture(t: test.TestContext, options: { omitted?: boolean; noop?: boolean; digest?: string; transformPlan?: (value: Record<string, unknown>) => unknown; transformResult?: (value: Record<string, unknown>) => unknown; executeError?: unknown; planGate?: Promise<void> } = {}) {
  const config = loadFixtureConfig({ token: "synthetic-tags-mcp-token", capabilities: { applicationTagAudit: true, applicationTagChanges: true }, tools: { toolsets: ["application-tags"] } })
  const calls = { audit: 0, plan: [] as ReturnType<typeof request>[], execute: [] as { request: ReturnType<typeof request>; digest: string; signal: AbortSignal | undefined }[] }
  const service = { describePolicy: () => new ScopePolicy(config).describe(), async getCurrentApplicationTags() {
    calls.audit++; return { schemaVersion: 1, status: "ok", applicationId: APP, botId: BOT, tags: options.omitted ? null : ["a", "z"], coverage: options.omitted ? "omitted" : "reported", tagCount: options.omitted ? null : 2 }
  }, async planApplicationTagChange(value: ReturnType<typeof request>, native?: { signal?: AbortSignal }) {
    assert.ok(native?.signal instanceof AbortSignal); calls.plan.push(value); if (options.planGate) { await options.planGate; native.signal.throwIfAborted() }
    const desired = [...value.tags].sort(), current = options.noop ? desired : ["old"]
    const result = { schemaVersion: 1, status: options.noop ? "already-current" : "planned", applicationId: APP, botId: BOT, createdAt: "2026-11-24T00:00:00.000Z", current, desired, diff: { added: options.noop ? 0 : desired.length, removed: options.noop ? 0 : 1, unchanged: options.noop ? desired.length : 0 }, digest: options.digest ?? DIGEST, effect: options.noop ? "none" : "change", writeRequired: !options.noop, operationKeyHash: operationKeyHash(value.operationKey), reviewReason: value.reviewReason, acknowledgement: "global-application-change", privacy: { tagsPersisted: false, text: "transient-untrusted" }, verification: { applicationIdentity: "exact", independentReadback: true, requestRetries: false, response: "exact-reported-tag-set" }, risks: ["Application-wide metadata replacement"], warnings: ["Presentation and discovery effects are unverified"] }; return options.transformPlan ? options.transformPlan(result) : result
  }, async executeApplicationTagChange(value: ReturnType<typeof request>, digest: string, native?: { signal?: AbortSignal }) {
    calls.execute.push({ request: value, digest, signal: native?.signal }); if (Object.hasOwn(options, "executeError")) throw options.executeError
    const result = { schemaVersion: 1, status: options.noop ? "already-current" : "completed", applicationId: APP, botId: BOT, activityId: options.noop ? null : "application-tag-activity", operationKeyHash: operationKeyHash(value.operationKey), planDigest: digest, observed: [...value.tags].sort() }; return options.transformResult ? options.transformResult(result) : result
  } } as unknown as ConnectorService
  const input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: () => true }, requestStateKey: new Uint8Array(32).fill(17) })
  const client = new Client({ name: "application-tags-test", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  await client.connect(streamTransport(input, output)); t.after(async () => { await client.close(); await server.close() })
  return { client, calls, config }
}
function data(value: unknown): Record<string, unknown> { assert.ok(value && typeof value === "object" && "structuredContent" in value); return value.structuredContent as Record<string, unknown> }
function stateOf(value: unknown): string { assert.ok(value && typeof value === "object" && "requestState" in value && typeof value.requestState === "string"); return value.requestState }
function invoke(client: Client, value: unknown, state?: string, response?: unknown) {
  return client.request({ method: "tools/call", params: { name: "execute_application_tag_change", arguments: value as Record<string, unknown>, ...(state === undefined ? {} : { requestState: state }), ...(response === undefined ? {} : { inputResponses: { confirm_application_tag_change: response } }) } }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
}
const APPROVE = { action: "accept", content: { approve: true } }
test("application tag MCP exposes exact canonical read and non-idempotent destructive contracts", async t => {
  const f = await fixture(t), listed = await f.client.listTools()
  const tools = listed.tools.filter(tool => tool.name.includes("application_tag"))
  assert.equal(tools.length, 3, "The application-tag toolset must register its three canonical tools")
  assert.equal(tools.find(tool => tool.name === "execute_application_tag_change")!.annotations?.destructiveHint, true)
  assert.equal(tools.find(tool => tool.name === "execute_application_tag_change")!.annotations?.idempotentHint, false)
  for (const name of ["get_current_application_tags", "plan_application_tag_change"]) assert.equal(tools.find(tool => tool.name === name)!.annotations?.readOnlyHint, true)
  assert.deepEqual(data(await f.client.callTool({ name: "get_current_application_tags", arguments: {} })).tags, ["a", "z"])
  const omitted = await fixture(t, { omitted: true })
  assert.equal(data(await omitted.client.callTool({ name: "get_current_application_tags", arguments: {} })).tagCount, null)
})
test("application tag MCP reviews exact global replacement and clearance with compact private signed state", async t => {
  const f = await fixture(t)
  for (const tags of [["z", "a"], []]) {
    const first = await invoke(f.client, request(tags)); assert.equal(first.resultType, "input_required", JSON.stringify(first))
    assert.match(JSON.stringify(first), /global|application-wide/iu)
    assert.match(JSON.stringify(first), /untrusted/iu)
    if (!tags.length) assert.match(JSON.stringify(first), /clear|empty/iu)
    const payload = JSON.parse(Buffer.from(stateOf(first).split(".")[1]!, "base64url").toString()).p
    assert.deepEqual(Object.keys(payload).sort(), ["action", "planDigest", "requestDigest"])
    assert.equal(payload.action, "application-tag-change")
    assert.doesNotMatch(JSON.stringify(payload), /reviewReason|operationKey|tags|Review exact/u)
    const done = await invoke(f.client, request(tags), stateOf(first), APPROVE)
    assert.equal(data(done).status, "completed", JSON.stringify(done))
    assert.equal(f.calls.execute.at(-1)!.digest, DIGEST); assert.ok(f.calls.execute.at(-1)!.signal instanceof AbortSignal)
  }
})
test("application tag MCP rejects malformed and foreign selectors before service access", async t => {
  const f = await fixture(t)
  for (const value of [{ ...request(), acknowledgeGlobalApplicationChange: false }, { ...request(), tags: null }, { ...request(), tags: ["a", "a"] }, { ...request(), tags: [""] }, { ...request(), tags: ["x".repeat(21)] }, { ...request(), applicationId: APP }, { ...request(), description: "other" }, { ...request(), operationKey: "short" }, { ...request(), reviewReason: " " }]) for (const name of ["plan_application_tag_change", "execute_application_tag_change"]) {
    const result = await f.client.callTool({ name, arguments: value }); assert.equal(result.isError, true, JSON.stringify(result))
  }
  assert.equal(f.calls.plan.length, 0); assert.equal(f.calls.execute.length, 0)
})
test("application tag MCP binds exact normalized tags, rationale, key and plan digest", async t => {
  const f = await fixture(t), first = await invoke(f.client, request()), state = stateOf(first)
  for (const changed of [{ ...request(), tags: ["other"] }, { ...request(), operationKey: "application-tag-operation-0002" }, { ...request(), reviewReason: "Changed exact rationale" }, { ...request(), planDigest: OTHER_DIGEST }]) {
    const result = await invoke(f.client, changed, state, APPROVE)
    assert.equal(data(result).status, "confirmation-invalid", JSON.stringify(result))
  }
  assert.equal(f.calls.execute.length, 0)
  const equal = await invoke(f.client, request(["a", "z"]), state, APPROVE)
  assert.equal(data(equal).status, "completed")
})
test("application tag MCP fresh no-op, stale digest, declined and unsigned approval have bounded outcomes", async t => {
  const noop = await fixture(t, { noop: true })
  assert.equal(data(await invoke(noop.client, request())).status, "already-current"); assert.equal(noop.calls.execute.length, 1)
  const stale = await fixture(t, { digest: OTHER_DIGEST })
  assert.equal(data(await invoke(stale.client, { ...request(), planDigest: DIGEST })).status, "plan-changed"); assert.equal(stale.calls.execute.length, 0)
  const f = await fixture(t), first = await invoke(f.client, request())
  for (const action of ["decline", "cancel"]) assert.equal(data(await invoke(f.client, request(), stateOf(first), { action })).status, "confirmation-declined")
  const unsigned = await invoke(f.client, { ...request(), planDigest: DIGEST }, undefined, APPROVE)
  assert.equal(data(unsigned).status, "confirmation-invalid"); assert.equal(f.calls.execute.length, 0)
})

test("application tag MCP typed failures withhold private classifications even when otherwise well shaped", async t => {
  const f = await fixture(t, { executeError: new ApplicationTagExecutionError({ schemaVersion: 1, status: "uncertain", applicationId: APP, botId: BOT, activityId: "tag-activity", operationKeyHash: operationKeyHash(KEY), planDigest: DIGEST, dispatched: true, error: "PrivateProviderTagValue", operationRecordError: null, activityRecordError: null, ownershipLost: false }) })
  const first = await invoke(f.client, request()), result = await invoke(f.client, request(), stateOf(first), APPROVE)
  assert.equal(result.isError, true); assert.doesNotMatch(JSON.stringify(result), /PrivateProviderTagValue/u)
  assert.deepEqual(((data(result).error as Record<string, unknown>).details as Record<string, unknown>).result, { status: "unavailable" })
})

test("application tag MCP state cannot cross server request keys or be forged by changing the outer MAC", async t => {
  const a = await fixture(t), b = await fixture(t), first = await invoke(a.client, request()), state = stateOf(first)
  assert.equal(data(await invoke(b.client, request(), state, APPROVE)).status, "confirmation-invalid")
  const pieces = state.split("."); pieces[pieces.length - 1] = pieces.at(-1) === "a" ? "b" : "a"
  await assert.rejects(invoke(a.client, request(), pieces.join("."), APPROVE), error => { assert.ok(error instanceof Error); assert.match(error.message, /state|signature|invalid/iu); return true })
  for (const content of [{ approve: false }, { approve: "true" }, { approve: true, extra: true }, {}]) assert.equal(data(await invoke(a.client, request(), state, { action: "accept", content })).status, "confirmation-invalid")
  assert.equal(a.calls.execute.length, 0); assert.equal(b.calls.execute.length, 0)
})

test("application tag MCP rejects contradictory or unbound plan and result DTOs without echoing injected data", async t => {
  for (const transformPlan of [
    (row: Record<string, unknown>) => ({ ...row, applicationId: "900000000000000003" }),
    (row: Record<string, unknown>) => ({ ...row, botId: "900000000000000004" }),
    (row: Record<string, unknown>) => ({ ...row, desired: ["private-tag-injection"] }),
    (row: Record<string, unknown>) => ({ ...row, diff: { added: 0, removed: 0, unchanged: 0 } }),
    (row: Record<string, unknown>) => ({ ...row, writeRequired: false }),
    (row: Record<string, unknown>) => ({ ...row, profileName: "private-tag-injection" }),
  ]) {
    const f = await fixture(t, { transformPlan })
    const result = await invoke(f.client, request())
    assert.equal(result.isError, true); assert.doesNotMatch(JSON.stringify(result), /private-tag-injection/u); assert.equal(f.calls.execute.length, 0)
  }
  for (const transformResult of [
    (row: Record<string, unknown>) => ({ ...row, applicationId: "900000000000000003" }),
    (row: Record<string, unknown>) => ({ ...row, observed: ["private-tag-injection"] }),
    (row: Record<string, unknown>) => ({ ...row, planDigest: OTHER_DIGEST }),
    (row: Record<string, unknown>) => ({ ...row, operationKeyHash: `sha256:${"a".repeat(64)}` }),
    (row: Record<string, unknown>) => ({ ...row, status: "already-current" }),
    (row: Record<string, unknown>) => ({ ...row, raw: "private-tag-injection" }),
  ]) {
    const f = await fixture(t, { transformResult }), first = await invoke(f.client, request())
    const result = await invoke(f.client, request(), stateOf(first), APPROVE)
    assert.equal(result.isError, true); assert.doesNotMatch(JSON.stringify(result), /private-tag-injection/u)
  }
})

test("application tag MCP selected output and error getters never execute", async t => {
  let callbacks = 0
  const f = await fixture(t, { transformPlan: row => Object.defineProperty(row, "current", { enumerable: true, get() { callbacks++; throw Error("private-tag-getter") } }) })
  const first = await invoke(f.client, request()); assert.equal(first.isError, true)
  const error = new ApplicationTagExecutionError({})
  Object.defineProperty(error, "result", { get() { callbacks++; throw Error("private-tag-getter") } })
  const g = await fixture(t, { executeError: error }), ready = await invoke(g.client, request())
  const failure = await invoke(g.client, request(), stateOf(ready), APPROVE)
  assert.equal(failure.isError, true); assert.doesNotMatch(JSON.stringify(failure), /private-tag-getter/u)
  assert.equal(callbacks, 0)
})

test("application tag MCP preserves safe uncertain and terminal-record classifications while withholding raw failures", async t => {
  for (const status of ["uncertain", "completed-operation-record-failed", "completed-activity-record-failed"]) {
    const error = new ApplicationTagExecutionError({ schemaVersion: 1, status, applicationId: APP, botId: BOT, activityId: "tag-activity", operationKeyHash: operationKeyHash(KEY), planDigest: DIGEST, dispatched: true, error: "Error" })
    const f = await fixture(t, { executeError: error }), first = await invoke(f.client, request()), result = await invoke(f.client, request(), stateOf(first), APPROVE)
    assert.equal(result.isError, true)
    assert.equal(data(result).status, status === "uncertain" ? "outcome-uncertain" : status)
    assert.equal((((data(result).error as Record<string, unknown>).details as Record<string, unknown>).result as Record<string, unknown>).status, status)
  }
  for (const error of [new Error("private-raw-provider"), new ApplicationTagPlanChangedError(DIGEST, OTHER_DIGEST), new ApplicationTagOperationConflictError({ raw: "private-raw-provider" })]) {
    const f = await fixture(t, { executeError: error }), first = await invoke(f.client, request()), result = await invoke(f.client, request(), stateOf(first), APPROVE)
    assert.equal(result.isError, true); assert.doesNotMatch(JSON.stringify(result), /private-raw-provider/u)
    if (error instanceof ApplicationTagPlanChangedError) assert.equal(data(result).status, "plan-changed")
    if (error instanceof ApplicationTagOperationConflictError) assert.equal(data(result).status, "operation-key-conflict")
  }
})

test("application tag MCP cancellation reaches the selected native signal without reaching execution", async t => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve }), f = await fixture(t, { planGate: gate }), controller = new AbortController()
  const pending = f.client.request({ method: "tools/call", params: { name: "execute_application_tag_change", arguments: request() } }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true, signal: controller.signal })
  for (let attempt = 0; attempt < 50 && !f.calls.plan.length; attempt++) await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(f.calls.plan.length, 1)
  controller.abort(); release()
  await assert.rejects(pending)
  assert.equal(f.calls.execute.length, 0)
})

test("application tag MCP rejects correctly outer-signed foreign purposes and extra state fields", async t => {
  const f = await fixture(t), first = await invoke(f.client, request())
  const payload = JSON.parse(Buffer.from(stateOf(first).split(".")[1]!, "base64url").toString()).p as Record<string, unknown>
  const codec = createRequestStateCodec({ bind: () => "tools/call", key: new Uint8Array(32).fill(17), ttlSeconds: 300 })
  for (const changed of [{ ...payload, action: "direct-message-embed-caption" }, { ...payload, tags: ["a", "z"] }, { ...payload, requestDigest: DIGEST }, { ...payload, planDigest: OTHER_DIGEST }]) {
    const state = await codec.mint(changed, {} as never)
    assert.equal(data(await invoke(f.client, { ...request(), planDigest: DIGEST }, state, APPROVE)).status, "confirmation-invalid")
  }
  assert.equal(f.calls.execute.length, 0)
})
test("application tag MCP retains a canonical quarantine classification without arbitrary claim text", async t => {
  const claimId = `claim_${"a".repeat(32)}`
  const f = await fixture(t, { executeError: new WriteCoordinationQuarantinedError(claimId) }), first = await invoke(f.client, request())
  const result = await invoke(f.client, request(), stateOf(first), APPROVE)
  assert.equal(data(result).status, "coordination-quarantined")
  assert.equal(((data(result).error as Record<string, unknown>).details as Record<string, unknown>).claimId, claimId)
  const g = await fixture(t, { executeError: new WriteCoordinationQuarantinedError("private-claim-text") }), ready = await invoke(g.client, request())
  const refused = await invoke(g.client, request(), stateOf(ready), APPROVE)
  assert.doesNotMatch(JSON.stringify(refused), /private-claim-text/u)
  assert.equal(Object.hasOwn((data(refused).error as Record<string, unknown>).details as object, "claimId"), false)
})

test("application tag MCP withholds contradictory completion failures that also claim lost ownership", async t => {
  const f = await fixture(t, { executeError: new ApplicationTagExecutionError({ schemaVersion: 1, status: "completed-operation-record-failed", applicationId: APP, botId: BOT, activityId: "tag-activity", operationKeyHash: operationKeyHash(KEY), planDigest: DIGEST, dispatched: true, error: "Error", ownershipLost: true }) })
  const first = await invoke(f.client, request()), result = await invoke(f.client, request(), stateOf(first), APPROVE)
  assert.deepEqual(((data(result).error as Record<string, unknown>).details as Record<string, unknown>).result, { status: "unavailable" })
})

test("application tag MCP refuses a completed result for a fresh reviewed no-op", async t => {
  const f = await fixture(t, { noop: true, transformResult: row => ({ ...row, status: "completed", activityId: "unexpected-tag-activity" }) })
  const result = await invoke(f.client, request())
  assert.equal(result.isError, true, "A no-op must never report a completed mutation")
  assert.notEqual(data(result).status, "completed")
  assert.doesNotMatch(JSON.stringify(result), /no write required/u)
  assert.equal(f.calls.execute.length, 1)
})

test("application tag MCP refuses an already-current result for a signed reviewed write", async t => {
  const f = await fixture(t, { transformResult: row => ({ ...row, status: "already-current", activityId: null }) })
  const first = await invoke(f.client, request())
  assert.equal(first.resultType, "input_required")
  const result = await invoke(f.client, request(), stateOf(first), APPROVE)
  assert.equal(result.isError, true, "A signed write must never change its reviewed outcome mode")
  assert.notEqual(data(result).status, "already-current")
  assert.doesNotMatch(JSON.stringify(result), /no write required/u)
  assert.equal(f.calls.execute.length, 1)
})
