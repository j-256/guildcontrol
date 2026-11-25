import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { TestContext } from "node:test"
import { createConnectorConfigDocument } from "../src/config-document.js"
import { loadConnectorConfigDocument, type ConnectorConfig } from "../src/config.js"
import { ConnectorService } from "../src/service.js"
import { WebhookCredentialStore } from "../src/webhook-credential-store.js"
import type { WebhookThreadPublicationServiceOptions } from "../src/webhook-thread-publication-service.js"
import { webhookThreadFixture } from "./webhook-thread-publication-fixture.js"

export async function reviewedWebhookThreadFixture(context: TestContext) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "reviewed-webhook-thread-")))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const credentialRoot = join(directory, "credentials")
  await mkdir(credentialRoot, { mode: 0o700 })
  const credentialStore = new WebhookCredentialStore(credentialRoot)
  await credentialStore.write("300", "private-webhook-fixture")
  const f = webhookThreadFixture(directory)
  const document = createConnectorConfigDocument({ name: "reviewed-webhook-threads", applicationId: "500", botId: "400", credentialVariable: "DISCORD_REVIEWED_WEBHOOK_THREAD_TOKEN", guildIds: ["100"], channelIds: ["200", "600"], toolsets: ["webhooks"], toolSurface: "full", capabilities: { webhookThreadAudit: true, webhookThreadPublications: true }, scopes: { webhookThreadGuildIds: ["100"], webhookThreadParentChannelIds: ["200"], webhookThreadWebhookIds: ["300"], webhookThreadIds: ["600"], webhookPublicationThreadIds: ["600"], webhookPostParentChannelIds: ["200"] }, storage: { webhookCredentialRoot: credentialRoot }, limits: { interactionMinWriteIntervalMs: 0 } })
  const config = loadConnectorConfigDocument(document, { DISCORD_REVIEWED_WEBHOOK_THREAD_TOKEN: "private-bot-fixture" })
  const create = (overrides: Partial<ConnectorConfig> = {}, options: Pick<WebhookThreadPublicationServiceOptions, "clock" | "planKey" | "randomId"> = {}) => new ConnectorService({ config: { ...config, ...overrides }, client: f.options.client, activityStore: f.options.activityStore, operationStore: f.options.operationStore, writeCoordinator: f.options.writeCoordinator, webhookThreadPublicationOptions: options })
  return { ...f, directory, config, create, service: create() }
}
