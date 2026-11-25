import { mcpToolStaticRequirements } from "../src/mcp-tool-readiness.js"
import assert from "node:assert/strict"
import test from "node:test"
import { ConnectorService } from "../src/service.js"
import { WebhookCredentialStore } from "../src/webhook-credential-store.js"
import { realpath, readFile } from "node:fs/promises"
import { join } from "node:path"
import { reviewedWebhookThreadFixture } from "./reviewed-webhook-thread-fixture.js"
import { fixturePublication, existingPublication } from "./webhook-thread-publication-fixture.js"
import { reviewedGuildFeatureFixture } from "./reviewed-guild-features-fixture.js"

const request = { guildId: "100", parentChannelId: "200", webhookId: "300", operationKey: "webhook-thread-facade-test", reviewReason: "Review exact publication", content: "Reviewed text", notifyUserIds: [], acknowledgeWebhookPublication: true, target: { kind: "existing-thread", threadId: "400", acknowledgeThreadReopening: false } } as const

test("webhook thread facade denies ordinary webhook grants before credential or transport access", async context => {
  const f = await reviewedGuildFeatureFixture(context)
  let credentialReads = 0
  context.mock.method(WebhookCredentialStore.prototype, "read", async () => { credentialReads++; throw Error("unexpected credential access") })
  const service = new ConnectorService({ config: { ...f.config, allowWebhookMessageAudit: true, allowWebhookMessageDelivery: true, webhookMessageChannelIds: new Set(["200"]), webhookCredentialRoot: await realpath(f.directory) }, client: f.client, activityStore: f.activityStore, operationStore: f.operationStore, writeCoordinator: f.writeCoordinator })
  await assert.rejects(service.planWebhookThreadPublication(request), /disabled/u)
  await assert.rejects(service.getWebhookThreadMessage({ guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "400", messageId: "500" }), /disabled/u)
  await assert.rejects(service.verifyWebhookThreadPublication(request), /disabled/u)
  assert.equal(credentialReads, 0)
  assert.equal(f.state.transportCalls, 0)
})

test("webhook thread facade creates a post through private custody and verifies after write grant revocation", async context => {
  const f = await reviewedWebhookThreadFixture(context)
  const plan = await f.service.planWebhookThreadPublication(fixturePublication)
  const result = await f.service.executeWebhookThreadPublication(fixturePublication, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.threadId, "600")
  assert.equal(result.messageId, "700")
  assert.equal(f.state.writes, 1)
  const audit = await readFile(join(f.directory, "activity.jsonl"), "utf8")
  const readonly = f.create({ allowWebhookThreadPublications: false }, { clock() { throw Error("verification sampled execution clock") } })
  assert.equal((await readonly.verifyWebhookThreadPublication(fixturePublication)).status, "match")
  assert.equal(await readFile(join(f.directory, "activity.jsonl"), "utf8"), audit)
  assert.equal(f.state.writes, 1)
  assert.doesNotMatch(audit, /private publication|private post title|private review|private-webhook-fixture|private-bot-fixture/u)
})

test("webhook thread facade reviews reopening and permits separately scoped exact message reading", async context => {
  const f = await reviewedWebhookThreadFixture(context)
  ;(f.state.thread.thread_metadata as { archived: boolean }).archived = true
  const plan = await f.service.planWebhookThreadPublication(existingPublication)
  assert.equal(plan.archived, true)
  await f.service.executeWebhookThreadPublication(existingPublication, plan.digest)
  assert.equal((f.state.thread.thread_metadata as { archived: boolean }).archived, false)
  const found = await f.service.getWebhookThreadMessage({ guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700" })
  assert.equal(found.content, fixturePublication.content)
  assert.equal(f.state.writes, 1)
})

test("missing selected reader, writer and checkpoint ports deny before either fresh identity request", async context => {
  for (const name of ["getWebhookThreadPublicationThread", "getWebhookThreadPublicationMessage", "executeWebhookThreadPublication", "checkpointWebhookThreadPublication", "runWebhookThreadPublication"] as const) {
    const f = await reviewedWebhookThreadFixture(context)
    const owner = name === "runWebhookThreadPublication" ? f.options.writeCoordinator : name === "checkpointWebhookThreadPublication" ? f.options.operationStore : f.options.client
    Object.defineProperty(owner, name, { value: undefined, configurable: true })
    const fresh = f.create()
    if (name === "getWebhookThreadPublicationThread") await assert.rejects(fresh.getWebhookThreadMessage({ guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700" }))
    if (name.startsWith("get")) await assert.rejects(fresh.verifyWebhookThreadPublication(fixturePublication))
    await assert.rejects(fresh.planWebhookThreadPublication(fixturePublication))
    await assert.rejects(fresh.executeWebhookThreadPublication(fixturePublication, "hmac-sha256:" + "a".repeat(64)))
    assert.equal(f.state.identityCalls, 0, name)
    if (!name.startsWith("get")) assert.equal((await fresh.verifyWebhookThreadPublication(fixturePublication)).status, "unproven")
    if (name !== "getWebhookThreadPublicationThread") assert.equal((await fresh.getWebhookThreadMessage({ guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700" })).status, "ok")
  }
})

test("readiness lists exact existing-thread read scope for the whole publication family and qualifies created post verification", () => {
  for (const name of ["get_webhook_thread_message", "plan_webhook_thread_publication", "execute_webhook_thread_publication", "verify_webhook_thread_publication"] as const) {
    const info = mcpToolStaticRequirements(name, "webhooks")
    assert.ok(info.configuration.policyPaths.includes("$.scopes.webhookThreadIds"))
    if (name === "verify_webhook_thread_publication") assert.ok(info.discord.conditions.some(c => c.case.includes("authenticated-created-post-under-readable-parent")))
  }
})
