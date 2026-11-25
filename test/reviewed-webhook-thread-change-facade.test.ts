import assert from "node:assert/strict"
import test from "node:test"
import { ConnectorService } from "../src/service.js"
import type { ConnectorConfig } from "../src/config.js"
import { reviewedWebhookThreadFixture } from "./reviewed-webhook-thread-fixture.js"

const edit = { guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700", action: "edit" as const, operationKey: "reviewed-thread-message-edit", reviewReason: "Review exact message", acknowledgeWebhookMessageChange: true as const, acknowledgeLimitedVisibleEvidence: true as const, content: "Changed text", notifyUserIds: [], suppressEmbeds: true as const }
const deletion = { guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700", action: "delete" as const, operationKey: "reviewed-thread-message-delete", reviewReason: "Review exact deletion", acknowledgeWebhookMessageChange: true as const, acknowledgeLimitedVisibleEvidence: true as const, acknowledgeIrreversibleDeletion: true as const }
function enabled(config: ConnectorConfig): ConnectorConfig { return { ...config, allowWebhookThreadEdits: true, allowWebhookThreadDeletions: true, webhookThreadEditIds: new Set(["600"]), webhookThreadDeleteIds: new Set(["600"]), allowDeletions: true, deleteChannelIds: new Set(["600"]) } }

test("existing thread-message selected ports reject before fresh facade identity I/O", async context => {
  const f = await reviewedWebhookThreadFixture(context)
  for (const missing of ["getWebhookThreadExistingMessage", "getWebhookThreadPublicationThread", "editWebhookThreadMessage", "deleteWebhookThreadMessage", "runWebhookThreadMessageChange"]) {
    let identities = 0
    const client = Object.create(f.options.client) as typeof f.options.client
    for (const name of ["getCurrentApplication", "getCurrentUser"] as const) Object.defineProperty(client, name, { value: async (...args: unknown[]) => { identities++; return Reflect.apply(f.options.client[name], f.options.client, args) } })
    const coordinator = Object.create(f.options.writeCoordinator) as typeof f.options.writeCoordinator
    Object.defineProperty(missing === "runWebhookThreadMessageChange" ? coordinator : client, missing, { value: undefined })
    const service = new ConnectorService({ config: enabled(f.config), client, activityStore: f.options.activityStore, operationStore: f.options.operationStore, writeCoordinator: coordinator })
    if (missing === "deleteWebhookThreadMessage") await assert.rejects(() => service.planWebhookThreadMessageChange(deletion))
    else if (missing === "getWebhookThreadExistingMessage" || missing === "getWebhookThreadPublicationThread") await assert.rejects(() => service.getWebhookThreadMessage({ guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700" }))
    else await assert.rejects(() => service.planWebhookThreadMessageChange(edit))
    assert.equal(identities, 0, missing)
    assert.equal(f.state.writes, 0, missing)
  }
})

test("publication grants cannot authorize a thread-message edit or deletion through the facade", async context => {
  const f = await reviewedWebhookThreadFixture(context)
  await assert.rejects(() => f.service.planWebhookThreadMessageChange(edit), /disabled/u)
  await assert.rejects(() => f.service.planWebhookThreadMessageChange(deletion), /disabled/u)
  assert.equal(f.state.writes, 0)
})

test("existing exact reader reports edited state without selecting any new write port", async context => {
  const f = await reviewedWebhookThreadFixture(context)
  f.state.message.edited_timestamp = "2026-11-20T12:00:00.123Z"
  const client = Object.create(f.options.client) as typeof f.options.client
  const original = f.options.client
  for (const name of ["getWebhookThreadExistingMessage", "getWebhookThreadPublicationThread", "getWebhookWithToken", "getGuild", "getGuildRoles", "getGuildMember", "getChannel", "getThreadMember", "getCurrentApplication", "getCurrentUser"] as const) Object.defineProperty(client, name, { value: (...args: unknown[]) => Reflect.apply(original[name], original, args) })
  for (const name of ["editWebhookThreadMessage", "deleteWebhookThreadMessage"]) Object.defineProperty(client, name, { get() { throw Error("read selected a writer") } })
  const coordinator = Object.create(f.options.writeCoordinator) as typeof f.options.writeCoordinator
  Object.defineProperty(coordinator, "runWebhookThreadMessageChange", { get() { throw Error("read selected coordinator") } })
  const service = new ConnectorService({ config: f.config, client, activityStore: f.options.activityStore, operationStore: f.options.operationStore, writeCoordinator: coordinator })
  const result = await service.getWebhookThreadMessage({ guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700" })
  assert.equal(result.content, "private publication")
  assert.equal(result.editedTimestamp, "2026-11-20T12:00:00.123Z")
  assert.equal(result.suppressEmbeds, true)
  assert.equal(result.attachmentCount, 0)
  assert.equal(f.state.writes, 0)
})

test("facade retains its selected read callables through pinned identity resolution", async context => {
  const f = await reviewedWebhookThreadFixture(context), client = f.options.client
  const app = client.getCurrentApplication.bind(client)
  const native = client.getWebhookThreadExistingMessage.bind(client)
  let calls = 0
  Object.defineProperty(client, "getCurrentApplication", { value: async (...args: Parameters<typeof app>) => {
    Object.defineProperty(client, "getWebhookThreadExistingMessage", { value: (...read: Parameters<typeof native>) => { calls++; return native(...read) } })
    return app(...args)
  } })
  await assert.rejects(f.service.getWebhookThreadMessage({ guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700" }))
  assert.equal(calls, 0)
})
test("facade captures only owned service options without invoking accessors or proxies", async context => {
  const f = await reviewedWebhookThreadFixture(context)
  const opts = { config: f.config, client: f.options.client }
  let calls = 0
  const trap = () => { calls++; return undefined }
  for (const bad of [Object.defineProperty({ ...opts }, "webhookThreadMessageChangeOptions", { get: trap }),
    { ...opts, webhookThreadMessageChangeOptions: Object.defineProperty({}, "clock", { get: trap }) },
    { ...opts, webhookThreadMessageChangeOptions: new Proxy({}, { get: trap }) }, new Proxy(opts, { get: trap })]) {
    assert.throws(() => new ConnectorService(bad))
    assert.equal(calls, 0)
  }
})
test("reviewed no-op remains available with exact read scope after edit authority is removed", async context => {
  const f = await reviewedWebhookThreadFixture(context), config = enabled(f.config)
  const key = new Uint8Array(32).fill(18)
  const create = (cfg: ConnectorConfig) => new ConnectorService({ config: cfg, client: f.options.client, operationStore: f.options.operationStore,
    activityStore: f.options.activityStore, writeCoordinator: f.options.writeCoordinator, webhookThreadMessageChangeOptions: { planKey: key } })
  const request = { ...edit, content: String(f.state.message.content) }
  const plan = await create(config).planWebhookThreadMessageChange(request)
  const reader = create({ ...config, allowWebhookThreadEdits: false, webhookThreadEditIds: new Set() })
  Object.defineProperty(f.options.client, "editWebhookThreadMessage", { get() { throw Error("Unexpected writer") } })
  assert.equal((await reader.checkWebhookThreadMessageNoOp(request, plan.digest)).status, "no-op")
  await assert.rejects(reader.planWebhookThreadMessageChange(request))
  assert.equal(f.state.writes, 0)
})
