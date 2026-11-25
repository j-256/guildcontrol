import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { Ajv2020 } from "ajv/dist/2020.js"
import { EmbedMessageExecutionError } from "../src/errors.js"
import { runGuildControlServer } from "../src/mcp.js"
import { ScopePolicy } from "../src/policy.js"
import type { ConnectorService } from "../src/service.js"
import { loadFixtureConfig } from "./config-fixture.js"
import { RUNTIME_IDS, runtimeIntegrationFixture, runtimeRequest } from "./guild-runtime-embed-integration-fixture.js"

const CHANNEL = "100000000000000001"
const TOKEN = "synthetic-guild-runtime-mcp-token"
const originalFetch = globalThis.fetch
let globalCalls = 0

test.before(() => { globalThis.fetch = async () => { globalCalls++; throw Error("Unexpected global provider access") } })
test.after(() => { globalThis.fetch = originalFetch; assert.equal(globalCalls, 0) })

function transport(input: PassThrough, output: PassThrough): Transport {
  const reader = new ReadBuffer()
  const result: Transport = {
    async start() {
      output.on("data", chunk => {
        reader.append(chunk)
        for (;;) { const message = reader.readMessage(); if (message === null) break; result.onmessage?.(message) }
      })
    },
    async send(message) { input.write(serializeMessage(message)) },
    async close() { input.end(); reader.clear(); result.onclose?.() },
  }
  return result
}

async function fixture(context: test.TestContext) {
  const config = loadFixtureConfig({ token: TOKEN, tools: { toolsets: ["embed-messages"] } })
  const calls: unknown[] = []
  const service = {
    describePolicy: () => new ScopePolicy(config).describe(),
    planEmbedMessage: async (request: unknown) => { calls.push(request); throw Error("Synthetic backend intentionally unavailable") },
  } as unknown as ConnectorService
  const input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: () => true } })
  const client = new Client({ name: "guild-runtime-protocol", version: "1.0.0" }, { capabilities: {}, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  await client.connect(transport(input, output))
  context.after(async () => { await client.close(); await server.close() })
  return { client, calls }
}

function request(extra: Record<string, unknown> = {}) {
  return {
    action: "create", embedFormat: "timed-rich", channelId: CHANNEL, operationKey: "guild-runtime-protocol",
    content: "Reviewed caption", notifyUserIds: [], notifyReplyAuthor: false,
    embeds: [
      { timestampMode: "execution-now" },
      { title: "Literal", timestamp: "2020-01-01T00:00:00.000Z" },
      { title: "No timestamp" },
      { title: "Second runtime", timestampMode: "execution-now", footerText: "Footer", footerIconUrl: "https://media.example.test/footer.png" },
    ],
    ...extra,
  }
}

test("guild runtime embed MCP advertises an explicit mixed timestamp contract in every lifecycle tool", async context => {
  const { client } = await fixture(context)
  const catalog = await client.listTools()
  for (const name of ["plan_embed_message", "execute_embed_message", "verify_embed_message"]) {
    const tool = catalog.tools.find(row => row.name === name)
    assert.ok(tool)
    const validate = new Ajv2020({ strict: false, validateFormats: false }).compile(tool.inputSchema)
    const literal = { title: "Literal", timestamp: "2020-01-01T00:00:00.000Z" }
    const untimed = { title: "No timestamp" }
    const runtime = { timestampMode: "execution-now" }
    for (const target of [{ action: "create" }, { action: "edit", messageId: "300000000000000001" }]) {
      const input = { ...target, embedFormat: "timed-rich", channelId: CHANNEL, operationKey: "guild-runtime-schema" }
      for (const embeds of [[runtime], [literal, untimed, runtime]]) assert.equal(validate({ ...input, embeds }), true, name)
      for (const embeds of [[literal], [untimed], [literal, untimed], [{ ...literal, ...runtime }], [{ ...runtime, unknown: true }]]) {
        assert.equal(validate({ ...input, embeds }), false, name)
      }
      for (const format of [{}, { embedFormat: "rich" }]) {
        const legacy = { ...target, channelId: CHANNEL, operationKey: input.operationKey, ...format }
        assert.equal(validate({ ...legacy, embeds: [literal, untimed] }), true, name)
        assert.equal(validate({ ...legacy, embeds: [runtime] }), false, name)
      }
    }
  }
})

test("guild runtime embed MCP preserves every mixed timestamp selection at the service boundary", async context => {
  const { client, calls } = await fixture(context)
  const expected = request()
  const result = await client.callTool({ name: "plan_embed_message", arguments: expected })
  assert.equal(result.isError, true)
  assert.equal(calls.length, 1, JSON.stringify(result.content))
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), expected)
  assert.equal(JSON.stringify(result).includes(TOKEN), false)
})

test("guild runtime selectors never alias old rich or static requests", async context => {
  const { client, calls } = await fixture(context)
  for (const embedFormat of [undefined, "rich"]) {
    const args = request({ ...(embedFormat === undefined ? {} : { embedFormat }), embeds: [{ title: "Reviewed", timestampMode: "execution-now" }] })
    if (embedFormat === undefined) Reflect.deleteProperty(args, "embedFormat")
    const result = await client.callTool({ name: "plan_embed_message", arguments: args })
    assert.equal(result.isError, true)
  }
  assert.equal(calls.length, 0)
})

test("guild runtime invalid protocol inputs keep private keys and values out of SDK validation errors", async context => {
  const { client, calls } = await fixture(context)
  for (const extra of [{ PRIVATE_RUNTIME_ARGUMENT: "PRIVATE_RUNTIME_VALUE" }, { embeds: [{ title: "Private input", timestampMode: "PRIVATE_RUNTIME_VALUE" }] }, { embeds: [{ PRIVATE_RUNTIME_ARGUMENT: "PRIVATE_RUNTIME_VALUE", timestampMode: "execution-now" }] }]) {
    for (const name of ["plan_embed_message", "verify_embed_message", "execute_embed_message"]) {
      const result = await client.callTool({ name, arguments: request(extra) })
      assert.equal(result.isError, true)
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE_RUNTIME_ARGUMENT|PRIVATE_RUNTIME_VALUE/u)
    }
  }
  assert.equal(calls.length, 0)
})

function structured(result: unknown): Record<string, unknown> {
  assert.ok(result && typeof result === "object" && "structuredContent" in result, JSON.stringify(result))
  return result.structuredContent as Record<string, unknown>
}
function requestState(result: unknown): string {
  assert.ok(result && typeof result === "object" && "requestState" in result && typeof result.requestState === "string", JSON.stringify(result))
  return result.requestState
}
const APPROVAL = { action: "accept", content: { approve: true } }
function execute(client: Client, args: unknown, state?: string, response?: unknown) {
  return client.request({ method: "tools/call", params: { name: "execute_embed_message", arguments: args as Record<string, unknown>, ...(state === undefined ? {} : { requestState: state }), ...(response === undefined ? {} : { inputResponses: { confirm_embed_message: response } }) } }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
}
async function realFixture(context: test.TestContext) {
  const f = await runtimeIntegrationFixture(context), service = f.create()
  const input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config: f.config, service, stdin: input, stdout: output, stderr: { write: () => true }, requestStateKey: new Uint8Array(32).fill(71) })
  const client = new Client({ name: "guild-runtime-real-protocol", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  await client.connect(transport(input, output))
  context.after(async () => { await client.close(); await server.close() })
  return { ...f, client, service }
}

test("guild runtime signed MCP uses the real native lifecycle and discloses symbolic positions and timing", async context => {
  const f = await realFixture(context), value = runtimeRequest()
  const plan = await f.client.callTool({ name: "plan_embed_message", arguments: { ...value } })
  assert.notEqual(plan.isError, true, JSON.stringify(plan))
  assert.equal(structured(plan).embedFormat, "timed-rich")
  const target = structured(plan).target as Record<string, unknown>
  assert.deepEqual(target.runtimeTimestampEmbedIndexes, [0, 3])
  assert.equal(target.requestBytesBasis, "symbolic-content-and-embeds-excludes-runtime-timestamps")
  const first = await execute(f.client, value)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  const review = JSON.stringify(first)
  assert.match(review, /execution-now/u); assert.match(review, /preparation/iu); assert.match(review, /dispatch/iu)
  assert.match(review, /footer\.png/u); assert.doesNotMatch(review, /1970-01-01/u)
  const payload = JSON.parse(Buffer.from(requestState(first).split(".")[1]!, "base64url").toString()).p
  assert.deepEqual(Object.keys(payload).sort(), ["action", "guildId", "planDigest", "requestDigest"])
  assert.equal(payload.action, "guild-runtime-embed-create")
  assert.equal(payload.guildId, RUNTIME_IDS.guild)
  assert.doesNotMatch(JSON.stringify(payload), /Private|caption|embeds|timestampMode|operationKey/u)
  const result = await execute(f.client, value, requestState(first), APPROVAL)
  assert.equal(structured(result).status, "completed", JSON.stringify(result)); assert.equal(f.state.writes, 1)
  const text = JSON.stringify(result)
  assert.doesNotMatch(text, /Private|footer\.png|timestampMode|synthetic-runtime/u)
  const records = await f.durableText(), clocks = f.state.clockCalls
  f.state.clockDisabled = true
  const verified = await f.client.callTool({ name: "verify_embed_message", arguments: { ...value } })
  assert.equal(structured(verified).status, "verified", JSON.stringify(verified))
  assert.equal(f.state.clockCalls, clocks); assert.equal(f.state.writes, 1); assert.equal(await f.durableText(), records)
})

test("guild runtime signed approval binds mode, every timestamp position, caption, target and operation", async context => {
  const f = await realFixture(context), value = runtimeRequest(), first = await execute(f.client, value)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  for (const changed of [
    runtimeRequest({ content: "Private altered" }),
    runtimeRequest({ delivery: "silent" }),
    runtimeRequest({ operationKey: "runtime-integration-foreign" }),
    runtimeRequest({ channelId: "200000000000000099" }),
    runtimeRequest({ embeds: [{ title: "Private runtime", timestampMode: "execution-now" }] }),
    runtimeRequest({ embeds: [{ title: "Private runtime", timestampMode: "execution-now" }, { title: "Private literal", timestamp: "2020-01-01T00:00:01.123Z" }] }),
    { ...value, embedFormat: "rich", embeds: [{ title: "Private literal", timestamp: "2020-01-01T00:00:00.123Z" }] },
  ]) {
    const invalid = await execute(f.client, changed, requestState(first), APPROVAL)
    assert.equal(structured(invalid).status, "confirmation-invalid", JSON.stringify(invalid))
    assert.equal(f.state.writes, 0)
  }
  assert.equal(structured(await execute(f.client, value, requestState(first), { action: "decline" })).status, "confirmation-declined")
  assert.equal(f.state.writes, 0)
  assert.equal(structured(await execute(f.client, value, requestState(first), APPROVAL)).status, "completed")
  assert.equal(f.state.writes, 1)
})

test("guild runtime MCP rejects invalid timestamp layouts before native work and always reviews timed edits", async context => {
  const f = await realFixture(context)
  for (const embeds of [[], [{ title: "Private untimed" }], [{ timestamp: "2020-01-01T00:00:00.000Z" }], [{ title: "Private XOR", timestamp: "2020-01-01T00:00:00.000Z", timestampMode: "execution-now" }], [{ timestampMode: "now" }]]) {
    for (const name of ["plan_embed_message", "verify_embed_message", "execute_embed_message"]) {
      const invalid = await f.client.callTool({ name, arguments: { ...runtimeRequest({ embeds }) } })
      assert.equal(invalid.isError, true)
    }
  }
  assert.equal(f.state.clockCalls, 0); assert.equal(f.state.writes, 0)
  const create = runtimeRequest(), creation = await execute(f.client, create)
  const created = structured(await execute(f.client, create, requestState(creation), APPROVAL))
  const edit = runtimeRequest({ action: "edit", messageId: created.messageId, operationKey: "runtime-integration-mcp-edit" })
  Reflect.deleteProperty(edit, "content")
  const review = await execute(f.client, edit)
  assert.equal(review.resultType, "input_required", JSON.stringify(review)); assert.match(JSON.stringify(review), /preserv/iu)
  const payload = JSON.parse(Buffer.from(requestState(review).split(".")[1]!, "base64url").toString()).p
  assert.equal(payload.action, "guild-runtime-embed-edit")
  assert.equal(f.state.writes, 1)
  assert.equal(structured(await execute(f.client, edit, requestState(review), APPROVAL)).status, "completed")
  assert.equal(f.state.writes, 2)
})

test("guild runtime MCP validates complete symbolic plans and refuses a fabricated no-op", async context => {
  const f = await realFixture(context), value = runtimeRequest()
  const original = await f.service.planEmbedMessage(value)
  for (const mutate of [
    (plan: Record<string, unknown>) => { plan.embedFormat = "rich" },
    (plan: Record<string, unknown>) => { plan.status = "already-current"; plan.writeRequired = false },
    (plan: Record<string, unknown>) => { (plan.target as Record<string, unknown>).runtimeTimestampEmbedIndexes = [1, 3] },
    (plan: Record<string, unknown>) => { (plan.target as Record<string, unknown>).requestBytesBasis = "full-concrete-native-body" },
    (plan: Record<string, unknown>) => { const target = plan.target as { presentation: { embeds: Record<string, unknown>[] } }; target.presentation.embeds[0]!.timestamp = "1970-01-01T00:00:00.000Z" },
    (plan: Record<string, unknown>) => { plan.privatePayload = "PRIVATE_RUNTIME_PLAN" },
  ]) {
    const forged = structuredClone(original) as unknown as Record<string, unknown>
    mutate(forged)
    Object.defineProperty(f.service, "planEmbedMessage", { value: async () => forged, configurable: true })
    for (const result of [await f.client.callTool({ name: "plan_embed_message", arguments: { ...value } }), await execute(f.client, value)]) {
      assert.equal((result as { isError?: boolean }).isError, true)
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE_RUNTIME_PLAN|1970-01-01/u)
    }
  }
  assert.equal(f.state.writes, 0)
})

test("guild runtime verification accepts only complete proof or a neutral status-specific result", async context => {
  const f = await realFixture(context), value = runtimeRequest()
  const absent = await f.service.verifyEmbedMessage(value)
  const first = await execute(f.client, value)
  await execute(f.client, value, requestState(first), APPROVAL)
  const verified = await f.service.verifyEmbedMessage(value)
  const assertVerification = async (result: Record<string, unknown>, valid: boolean) => {
    Object.defineProperty(f.service, "verifyEmbedMessage", { value: async () => result, configurable: true })
    const response = await f.client.callTool({ name: "verify_embed_message", arguments: { ...value } })
    assert.equal(response.isError === true, !valid, JSON.stringify(result))
    if (valid) assert.deepEqual(structured(response), result)
    else {
      assert.equal(structured(response).status, "error")
      assert.doesNotMatch(JSON.stringify(response), /PRIVATE_RUNTIME_VERIFY|receiptStatus|planDigest|activityId/u)
    }
  }
  const reasons = {
    "not-found": ["operation-not-found"],
    blocked: ["receipt-target-mismatch", "request-mismatch", "operation-pending", "operation-failed", "operation-uncertain"],
    drifted: ["message-missing", "message-state-mismatch"],
  }
  const receiptFields = ["activityId", "guildId", "messageId", "planDigest", "receiptStatus", "timestamp", "url"] as const
  await assertVerification({ ...absent, status: "blocked", reason: "request-mismatch", receiptStatus: "completed" }, false)
  for (const [status, allowed] of Object.entries(reasons)) {
    const neutral = { ...absent, status, reason: allowed[0] }
    for (const reason of [...Object.values(reasons).flat(), null]) {
      await assertVerification({ ...neutral, reason }, reason !== null && allowed.includes(reason))
    }
    for (const proof of [{ requestMatched: true }, { readbackMatched: true }, { requestMatched: true, readbackMatched: true }]) {
      await assertVerification({ ...neutral, ...proof }, false)
    }
    for (const field of receiptFields) await assertVerification({ ...neutral, [field]: verified[field] }, false)
  }
  await assertVerification({ ...verified, status: "blocked", reason: "request-mismatch", readbackMatched: false }, false)
  await assertVerification({ ...verified }, true)
  for (const field of ["activityId", "timestamp"] as const) {
    const incomplete = { ...verified }
    Reflect.deleteProperty(incomplete, field)
    await assertVerification(incomplete, false)
  }
  for (const field of receiptFields) await assertVerification({ ...verified, [field]: null }, false)
  for (const patch of [{ requestMatched: false }, { readbackMatched: false }, { receiptStatus: "uncertain" }, { reason: "operation-uncertain" }, { privatePayload: "PRIVATE_RUNTIME_VERIFY" }, { channelId: "200000000000000099" }]) {
    await assertVerification({ ...verified, ...patch }, false)
  }
})

test("literal rich continuation ignores inherited guild identity", async context => {
  const f = await realFixture(context)
  const input = { ...runtimeRequest(), embedFormat: "rich", embeds: [{ timestamp: "2020-01-01T00:00:00.000Z" }] }
  const state = requestState(await execute(f.client, input))
  let reads = 0
  assert.equal(Object.hasOwn(Object.prototype, "guildId"), false)
  Object.defineProperty(Object.prototype, "guildId", { configurable: true, get() { reads++; return RUNTIME_IDS.guild } })
  try {
    const declined = await execute(f.client, input, state, { action: "decline" })
    assert.equal(structured(declined).status, "confirmation-declined")
  } finally {
    Reflect.deleteProperty(Object.prototype, "guildId")
  }
  assert.equal(reads, 0)
  assert.equal(f.state.writes, 0)
})

test("guild runtime approval rejects unsigned, foreign-server and altered guild context", async context => {
  const f = await realFixture(context), other = await realFixture(context), value = runtimeRequest()
  const state = requestState(await execute(f.client, value))
  const parts = state.split(".")
  const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString())
  const withDigest = { ...value, planDigest: payload.p.planDigest }
  payload.p.guildId = "100000000000000099"
  parts[1] = Buffer.from(JSON.stringify(payload)).toString("base64url")
  for (const result of [await execute(f.client, withDigest, undefined, APPROVAL), await execute(other.client, withDigest, state, APPROVAL)]) {
    assert.equal(structured(result).status, "confirmation-invalid", JSON.stringify(result))
  }
  await assert.rejects(execute(f.client, withDigest, parts.join("."), APPROVAL), { code: -32602, data: { reason: "invalid_request_state" } })
  assert.equal(f.state.writes + other.state.writes, 0)
})

for (const outcome of ["success", "typed failure"]) {
  test(`guild runtime execution checks the approved guild for ${outcome}`, async context => {
    const f = await realFixture(context), value = runtimeRequest()
    const state = requestState(await execute(f.client, value))
    const completed = structured(await execute(f.client, value, state, APPROVAL))
    const foreignGuild = "100000000000000099"
    Object.defineProperty(f.service, "planEmbedMessage", { value: () => assert.fail("Unexpected second adapter plan") })
    for (const guildId of [RUNTIME_IDS.guild, foreignGuild]) {
      const result = { ...completed, guildId, url: `https://discord.com/channels/${guildId}/${completed.channelId}/${completed.messageId}` }
      Object.defineProperty(f.service, "executeEmbedMessage", { configurable: true, value: async () => {
        if (outcome === "success") return result
        throw new EmbedMessageExecutionError("PRIVATE_RUNTIME_RESULT", { ...result, status: "uncertain", error: "Error", operationRecordError: null, activityRecordError: null })
      } })
      const response = await execute(f.client, value, state, APPROVAL)
      const status = guildId === foreignGuild ? "error" : outcome === "success" ? "completed" : "outcome-uncertain"
      assert.equal(structured(response).status, status, JSON.stringify(response))
      assert.doesNotMatch(JSON.stringify(response), /PRIVATE_RUNTIME_RESULT/u)
      if (guildId === foreignGuild) assert.equal(JSON.stringify(response).includes(foreignGuild), false)
    }
    if (outcome === "success") {
      for (const patch of [{ channelId: "200000000000000099" }, { privatePayload: "PRIVATE_RUNTIME_RESULT" }]) {
        Object.defineProperty(f.service, "executeEmbedMessage", { configurable: true, value: async () => ({ ...completed, ...patch }) })
        const rejected = await execute(f.client, value, state, APPROVAL)
        assert.equal(structured(rejected).status, "error")
        assert.doesNotMatch(JSON.stringify(rejected), /PRIVATE_RUNTIME_RESULT/u)
      }
    }
    assert.equal(f.state.writes, 1)
  })
}
