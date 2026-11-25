import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { runGuildControlServer } from "../src/mcp.js"
import type { ConnectorService } from "../src/service.js"
import { reviewedWebhookThreadFixture } from "./reviewed-webhook-thread-fixture.js"
import { fixturePublication, existingPublication } from "./webhook-thread-publication-fixture.js"

const originalFetch = globalThis.fetch
let globalCalls = 0
test.before(() => { globalThis.fetch = async () => { globalCalls++; throw Error("Unexpected global provider request") } })
test.after(() => { globalThis.fetch = originalFetch; assert.equal(globalCalls, 0) })
function transport(input: PassThrough, output: PassThrough): Transport {
  const reader = new ReadBuffer()
  const value: Transport = {
    async start() { output.on("data", chunk => { reader.append(chunk); for (;;) { const message = reader.readMessage(); if (message === null) break; value.onmessage?.(message) } }) },
    async send(message) { input.write(serializeMessage(message)) },
    async close() { input.end(); reader.clear(); value.onclose?.() },
  }
  return value
}
async function fixture(context: test.TestContext, wrap?: (service: ConnectorService) => ConnectorService) {
  const f = await reviewedWebhookThreadFixture(context), input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config: f.config, service: wrap ? wrap(f.service) : f.service, stdin: input, stdout: output, stderr: { write: () => true }, requestStateKey: new Uint8Array(32).fill(83) })
  const client = new Client({ name: "webhook-thread-real-protocol", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  context.after(async () => { await client.close(); await server.close() })
  await client.connect(transport(input, output))
  return { ...f, client }
}
function structured(result: unknown): Record<string, unknown> {
  assert.ok(result && typeof result === "object" && "structuredContent" in result, JSON.stringify(result))
  return result.structuredContent as Record<string, unknown>
}
function signedState(result: unknown): string {
  assert.ok(result && typeof result === "object" && "requestState" in result && typeof result.requestState === "string", JSON.stringify(result))
  return result.requestState
}
const APPROVAL = { action: "accept", content: { approve: true } }
function execute(client: Client, args: unknown, state?: string, response?: unknown) {
  return client.request({ method: "tools/call", params: { name: "execute_webhook_thread_publication", arguments: args as Record<string, unknown>, ...(state === undefined ? {} : { requestState: state }), ...(response === undefined ? {} : { inputResponses: { confirm_webhook_thread_publication: response } }) } }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
}

test("webhook thread actual SDK advertises closed lifecycle and exact plaintext read", async context => {
  const f = await fixture(context), tools = await f.client.listTools()
  for (const name of ["get_webhook_thread_message", "plan_webhook_thread_publication", "execute_webhook_thread_publication", "verify_webhook_thread_publication"]) {
    const tool = tools.tools.find(row => row.name === name)
    assert.ok(tool, name)
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.ok(tool.outputSchema)
    assert.equal(tool.annotations?.destructiveHint, name.startsWith("execute_"))
  }
  const result = await f.client.callTool({ name: "get_webhook_thread_message", arguments: { guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700" } })
  assert.equal(structured(result).content, fixturePublication.content)
  assert.equal(f.state.writes, 0)
})

test("webhook thread signed SDK creates one exact post and exposes neutral read-only verification", async context => {
  const f = await fixture(context), first = await execute(f.client, fixturePublication)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  const payload = JSON.parse(Buffer.from(signedState(first).split(".")[1]!, "base64url").toString()).p as Record<string, unknown>
  assert.deepEqual(Object.keys(payload).sort(), ["action", "guildId", "planDigest", "requestDigest"])
  assert.equal(payload.action, "webhook-thread-publication.v1")
  assert.doesNotMatch(JSON.stringify(payload), /private publication|private post title|private review|unique-thread/u)
  const result = await execute(f.client, fixturePublication, signedState(first), APPROVAL)
  assert.equal(structured(result).status, "completed", JSON.stringify(result))
  assert.equal(structured(result).threadId, "600")
  assert.equal(f.state.writes, 1)
  const audit = await readFile(join(f.directory, "activity.jsonl"), "utf8")
  const verified = structured(await f.client.callTool({ name: "verify_webhook_thread_publication", arguments: { ...fixturePublication } }))
  assert.equal(verified.status, "match")
  assert.deepEqual(Object.keys(verified).sort(), ["applicationId", "botId", "guildId", "parentChannelId", "schemaVersion", "status", "webhookId"])
  assert.equal(await readFile(join(f.directory, "activity.jsonl"), "utf8"), audit)
  assert.equal(f.state.writes, 1)
  assert.doesNotMatch(JSON.stringify(result), /private-bot-fixture|private-webhook-fixture|private publication|private post title|private review/u)
})

test("webhook thread signed SDK binds guild and target and permits refusal without mutation", async context => {
  const f = await fixture(context)
  ;(f.state.thread.thread_metadata as { archived: boolean }).archived = true
  const first = await execute(f.client, existingPublication)
  const invalid = await execute(f.client, { ...existingPublication, guildId: "101" }, signedState(first), APPROVAL)
  assert.equal(structured(invalid).status, "confirmation-invalid")
  const declined = await execute(f.client, existingPublication, signedState(first), { action: "decline" })
  assert.equal(structured(declined).status, "confirmation-declined")
  assert.equal(f.state.writes, 0)
  await assert.rejects(readFile(join(f.directory, "activity.jsonl")), { code: "ENOENT" })
  const result = await execute(f.client, existingPublication, signedState(first), APPROVAL)
  assert.equal(structured(result).status, "completed", JSON.stringify(result))
  assert.equal(f.state.writes, 1)
  assert.equal((f.state.thread.thread_metadata as { archived: boolean }).archived, false)
})

test("webhook thread SDK hides unknown input keys and unauthenticated displayed plan changes", async context => {
  const f = await fixture(context, service => {
    const plan = service.planWebhookThreadPublication.bind(service)
    service.planWebhookThreadPublication = async (...args) => ({ ...await plan(...args), warnings: [] })
    return service
  })
  const invalid = await f.client.callTool({ name: "plan_webhook_thread_publication", arguments: { ...fixturePublication, private_secret_path: "private-field-value" } })
  assert.equal(invalid.isError, true)
  assert.doesNotMatch(JSON.stringify(invalid), /private_secret_path|private-field-value/u)
  const plan = await execute(f.client, fixturePublication)
  assert.equal(structured(plan).status, "webhook-thread-publication-unavailable", JSON.stringify(plan))
  assert.equal(f.state.writes, 0)
})

test("webhook thread SDK reports refusal uncertainty and record failures with coherent private evidence", async context => {
  for (const variant of ["refused", "rate-limited", "server-error", "pending-audit", "checkpoint", "completed-audit", "completed-receipt", "wrong-parent"] as const) {
    const f = await fixture(context), first = await execute(f.client, fixturePublication)
    if (variant === "refused") f.state.status = 403
    if (variant === "rate-limited") f.state.status = 429
    if (variant === "server-error") f.state.status = 503
    if (variant === "pending-audit" || variant === "completed-audit") {
      const append = f.options.activityStore.append.bind(f.options.activityStore)
      f.options.activityStore.append = async entry => {
        if (entry.status === (variant === "pending-audit" ? "pending" : "completed")) throw Error("private-audit-failure-path")
        return append(entry)
      }
    }
    if (variant === "checkpoint") f.options.operationStore.checkpointWebhookThreadPublication = async () => { throw Error("private-checkpoint-path") }
    if (variant === "completed-receipt") {
      const finish = f.options.operationStore.finish.bind(f.options.operationStore)
      f.options.operationStore.finish = async row => {
        if (row.status === "completed") throw Error("private-terminal-receipt-path")
        return finish(row)
      }
    }
    if (variant === "wrong-parent") f.state.onThread = () => { f.state.thread.parent_id = "999" }
    const result = await execute(f.client, fixturePublication, signedState(first), APPROVAL), data = structured(result)
    const expected = variant === "refused" ? "failed" : ["rate-limited", "server-error", "wrong-parent"].includes(variant) ? "uncertain" : "record-failed"
    assert.equal(data.status, expected, JSON.stringify({ variant, result }))
    assert.equal(data.mutationAttempted, variant !== "pending-audit")
    assert.equal(f.state.writes, variant === "pending-audit" ? 0 : 1)
    if (variant === "wrong-parent") assert.equal(f.state.contentGets, 0)
    assert.doesNotMatch(JSON.stringify(result), /private-audit-failure-path|private-checkpoint-path|private-terminal-receipt-path|private-bot-fixture|private-webhook-fixture/u)
    assert.equal(Object.hasOwn(data, "messageId"), false)
    assert.equal(Object.hasOwn(data, "threadId"), false)
  }
})

test("webhook thread SDK never invokes a selected backend method accessor", async context => {
  let callbacks = 0
  const f = await fixture(context, service => {
    Object.defineProperty(service, "planWebhookThreadPublication", { get() { callbacks++; throw Error("private-backend-getter") } })
    return service
  })
  const result = await execute(f.client, fixturePublication)
  assert.equal(structured(result).status, "webhook-thread-publication-unavailable")
  assert.equal(callbacks, 0)
  assert.equal(f.state.writes, 0)
  assert.doesNotMatch(JSON.stringify(result), /private-backend-getter/u)
})
