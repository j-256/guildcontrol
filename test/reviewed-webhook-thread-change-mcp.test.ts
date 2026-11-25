import assert from "node:assert/strict"
import test from "node:test"
import { readFile, readdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { Client } from "@modelcontextprotocol/client"
import { Ajv2020 } from "ajv/dist/2020.js"
import type { AnySchema } from "ajv"
import type { ConnectorService } from "../src/service.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { reviewedWebhookThreadProtocolFixture, structured, signedState, APPROVAL, callReviewedThreadTool } from "./reviewed-webhook-thread-protocol.js"

const originalFetch = globalThis.fetch
let globalCalls = 0
test.before(() => { globalThis.fetch = async () => { globalCalls++; throw Error("Unexpected global provider request") } })
test.after(() => { globalThis.fetch = originalFetch; assert.equal(globalCalls, 0) })
const edit = { guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700", action: "edit" as const, operationKey: "thread-mcp-reviewed-edit", reviewReason: "private edit review", acknowledgeWebhookMessageChange: true as const, acknowledgeLimitedVisibleEvidence: true as const, content: "Changed private text", notifyUserIds: [], suppressEmbeds: true as const }
const deletion = { guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700", action: "delete" as const, operationKey: "thread-mcp-reviewed-delete", reviewReason: "private delete review", acknowledgeWebhookMessageChange: true as const, acknowledgeLimitedVisibleEvidence: true as const, acknowledgeIrreversibleDeletion: true as const }
function fixture(context: test.TestContext, wrap?: (service: ConnectorService) => ConnectorService) { return reviewedWebhookThreadProtocolFixture(context, wrap, { allowWebhookThreadEdits: true, allowWebhookThreadDeletions: true, webhookThreadEditIds: new Set(["600"]), webhookThreadDeleteIds: new Set(["600"]), allowDeletions: true, deleteChannelIds: new Set(["600"]) }) }
function execute(client: Client, args: unknown, state?: string, response?: unknown) { return callReviewedThreadTool(client, "execute_webhook_thread_message_change", "confirm_webhook_thread_message_change", args, state, response) }

test("thread change SDK exposes closed reviewed actions and edited-state reading", async context => {
  const f = await fixture(context), { tools } = await f.client.listTools()
  for (const name of ["plan_webhook_thread_message_change", "execute_webhook_thread_message_change", "verify_webhook_thread_message_change"]) {
    const tool = tools.find(row => row.name === name)
    assert.ok(tool, name)
    const validate = new Ajv2020({ strict: false }).compile(tool.inputSchema)
    assert.equal(validate(edit), true)
    assert.equal(validate({ ...edit, token: "not-accepted" }), false)
    assert.ok(tool.outputSchema)
    new Ajv2020({ strict: false }).compile(tool.outputSchema as AnySchema)
    assert.equal(tool.annotations?.destructiveHint, name.startsWith("execute_"))
  }
  f.state.message.edited_timestamp = "2026-11-20T12:00:00.123Z"
  const result = structured(await f.client.callTool({ name: "get_webhook_thread_message", arguments: { guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700" } }))
  assert.equal(result.editedTimestamp, "2026-11-20T12:00:00.123Z")
  assert.equal(result.suppressEmbeds, true)
  assert.equal(f.state.writes, 0)
})

test("thread change SDK signs complete edit review and verifies without new mutation", async context => {
  const f = await fixture(context), first = await execute(f.client, edit)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  const payload = JSON.parse(Buffer.from(signedState(first).split(".")[1]!, "base64url").toString()).p
  assert.deepEqual(Object.keys(payload).sort(), ["action", "guildId", "planDigest", "requestDigest"])
  assert.equal(payload.action, "webhook-thread-message-change.v1")
  assert.doesNotMatch(JSON.stringify(payload), /Changed private text|private edit review|thread-mcp-reviewed/u)
  const invalid = await execute(f.client, { ...edit, guildId: "101" }, signedState(first), APPROVAL)
  assert.equal(structured(invalid).status, "confirmation-invalid")
  const declined = await execute(f.client, edit, signedState(first), { action: "decline" })
  assert.equal(structured(declined).status, "confirmation-declined")
  assert.equal(f.state.writes, 0)
  const result = await execute(f.client, edit, signedState(first), APPROVAL)
  assert.equal(structured(result).status, "completed", JSON.stringify(result))
  assert.equal(f.state.writes, 1)
  const audit = await readFile(join(f.directory, "activity.jsonl"), "utf8")
  const verified = structured(await f.client.callTool({ name: "verify_webhook_thread_message_change", arguments: edit }))
  assert.equal(verified.status, "match", JSON.stringify(verified))
  assert.equal(verified.action, "edit")
  assert.equal(verified.operationKeyHash, undefined)
  assert.equal(await readFile(join(f.directory, "activity.jsonl"), "utf8"), audit)
  assert.equal(f.state.writes, 1)
  assert.doesNotMatch(JSON.stringify(result), /private-bot-fixture|private-webhook-fixture|Changed private text|private edit review/u)
})

test("thread deletion SDK preserves exact global gates and proves native absence in a surviving thread", async context => {
  const f = await fixture(context)
  f.state.parent.type = 0
  f.state.permissions |= DISCORD_PERMISSIONS.MANAGE_MESSAGES
  const first = await execute(f.client, deletion)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  const result = await execute(f.client, deletion, signedState(first), APPROVAL)
  assert.equal(structured(result).status, "completed", JSON.stringify(result))
  assert.equal(f.state.writes, 1)
  const verified = structured(await f.client.callTool({ name: "verify_webhook_thread_message_change", arguments: deletion }))
  assert.equal(verified.status, "match", JSON.stringify(verified))
  assert.equal(verified.action, "delete")
  assert.equal(f.state.writes, 1)
  const forbidden = await fixture(context)
  forbidden.state.permissions |= DISCORD_PERMISSIONS.MANAGE_MESSAGES
  assert.equal(structured(await execute(forbidden.client, deletion)).status, "webhook-thread-message-change-unavailable")
  assert.equal(forbidden.state.writes, 0)
})

test("matching observable edit uses a fresh no-op without confirmation records or writes", async context => {
  const f = await fixture(context), result = await execute(f.client, { ...edit, content: "private publication" })
  assert.equal(structured(result).status, "no-op", JSON.stringify(result))
  assert.equal(structured(result).activityId, null)
  assert.equal(f.state.writes, 0)
  await assert.rejects(readFile(join(f.directory, "activity.jsonl")), { code: "ENOENT" })
})

test("thread change SDK withholds unknown fields and unauthenticated displayed evidence", async context => {
  const f = await fixture(context, service => {
    const original = service.planWebhookThreadMessageChange.bind(service)
    service.planWebhookThreadMessageChange = async (...args) => ({ ...await original(...args), warnings: [] })
    return service
  })
  const invalid = await f.client.callTool({ name: "plan_webhook_thread_message_change", arguments: { ...edit, private_file: "private-custody-location" } })
  assert.equal(invalid.isError, true)
  assert.doesNotMatch(JSON.stringify(invalid), /private_file|private-custody-location/u)
  assert.equal(structured(await execute(f.client, edit)).status, "webhook-thread-message-change-unavailable")
  assert.equal(f.state.writes, 0)
})

test("thread change SDK reports only coherent observed failure stages", async context => {
  for (const variant of ["refused", "rate-limit", "server", "pending-audit", "wrong-response"]) await context.test(variant, async child => {
    const f = await fixture(child)
    if (variant === "refused") f.state.status = 403
    if (variant === "rate-limit") f.state.status = 429
    if (variant === "server") f.state.status = 503
    if (variant === "pending-audit") Object.defineProperty(f.options.activityStore, "append", { value: async () => { throw Error("private audit location") } })
    let readsAtWrite = -1
    if (variant === "wrong-response") {
      f.state.onChange = () => { readsAtWrite = f.state.contentGets }
      f.state.changeResponse = row => ({ ...row, channel_id: "601" })
    }
    const first = await execute(f.client, edit)
    assert.equal(first.resultType, "input_required", JSON.stringify(first))
    const result = await execute(f.client, edit, signedState(first), APPROVAL), data = structured(result)
    assert.equal(result.isError, true)
    assert.equal(data.status, variant === "refused" ? "failed" : variant === "pending-audit" ? "record-failed" : "uncertain", JSON.stringify(result))
    assert.equal(data.mutationAttempted, variant !== "pending-audit")
    assert.equal(data.responseMatched, false)
    assert.equal(data.readbackMatched, false)
    assert.equal(f.state.writes, variant === "pending-audit" ? 0 : 1)
    if (variant === "wrong-response") assert.equal(f.state.contentGets, readsAtWrite)
    assert.doesNotMatch(JSON.stringify(result), /private audit location|private-bot-fixture|private-webhook-fixture|Changed private text|private edit review/u)
  })
})

test("existing getter preserves its private structured error and pathless input text", async context => {
  const f = await fixture(context), name = "get_webhook_thread_message"
  const lookup = { guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700" }
  f.state.missing = { resource: "message", body: { code: 10008 } }
  const result = structured(await f.client.callTool({ name, arguments: lookup }))
  const message = "Webhook thread publication input or evidence is invalid or unavailable"
  assert.deepEqual(result, { schemaVersion: 1, status: "webhook-thread-publication-unavailable", error: { name: "WebhookThreadPublicationError", message } })
  const tool = (await f.client.listTools()).tools.find(row => row.name === name)!
  assert.equal(new Ajv2020({ strict: false }).compile(tool.outputSchema as AnySchema)(result), true)
  const invalid = await f.client.callTool({ name, arguments: { ...lookup, privateField: "private-selector" } })
  assert.match(JSON.stringify(invalid), /Webhook thread publication input or evidence is invalid or unavailable/u)
  assert.doesNotMatch(JSON.stringify(invalid), /privateField|private-selector/u)
})
test("post-readback pending ownership loss is published through the real SDK before terminal audit", async context => {
  const f = await fixture(context), store = f.options.operationStore
  const get = store.get.bind(store)
  let threads = 0, pendingReads = 0
  f.state.onThread = () => { if (f.state.writes) threads++ }
  Object.defineProperty(store, "get", { value: async (...args: Parameters<typeof get>) => {
    const row = await get(...args)
    if (row?.kind === "webhook-thread-message-change" && row.status === "pending" && threads === 2 && ++pendingReads === 3) {
      const directory = join(f.directory, "operations")
      const path = (await readdir(directory, { recursive: true })).find(file => file.endsWith("/pending.json"))
      assert.ok(path)
      await writeFile(join(directory, path), JSON.stringify({ ...row, timestamp: "2024-01-01T00:00:00.000Z" }) + "\n")
      return get(...args)
    }
    return row
  } })
  const first = await execute(f.client, edit)
  const result = structured(await execute(f.client, edit, signedState(first), APPROVAL))
  assert.deepEqual([result.status, result.error, result.mutationAttempted, result.responseMatched, result.readbackMatched, result.terminalRecorded, result.auditRecorded],
    ["record-failed", "ownership-lost", true, true, true, false, false])
  const tool = (await f.client.listTools()).tools.find(row => row.name === "execute_webhook_thread_message_change")!
  assert.equal(new Ajv2020({ strict: false }).compile(tool.outputSchema as AnySchema)(result), true)
  assert.equal(f.state.writes, 1)
  assert.deepEqual((await f.options.activityStore.list()).entries.map(e => e.status), ["pending"])
})
