import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { TestContext } from "node:test"
import { createConnectorConfigDocument } from "../src/config-document.js"
import { loadConnectorConfigDocument } from "../src/config.js"
import { GatewayEventStore } from "../src/gateway-events.js"
import { shutdownGateway } from "./shutdown-fixture.js"
import { ConnectorService } from "../src/service.js"
import { featureFixture } from "./guild-feature-fixture.js"

export async function reviewedGuildFeatureFixture(context: TestContext, allowChanges = true, gatewayEnabled = false, oldCommunity = !allowChanges) {
  const directory = await mkdtemp(join(tmpdir(), "guild-feature-facade-"))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const native = featureFixture(directory)
  const document = createConnectorConfigDocument({ name: "guild-features", applicationId: "500", botId: "400", credentialVariable: "DISCORD_FEATURE_FACADE_TOKEN", gatewayEnabled, guildIds: ["100"], channelIds: [], toolsets: ["guild-community"], toolSurface: "full", capabilities: { guildCommunityAudit: oldCommunity, guildCommunityChanges: oldCommunity, guildFeatureAudit: true, guildFeatureChanges: allowChanges }, scopes: { guildCommunityGuildIds: ["100"], guildFeatureAuditGuildIds: ["100"], guildFeatureGuildIds: ["100"] } })
  const config = loadConnectorConfigDocument(document, { DISCORD_FEATURE_FACADE_TOKEN: "feature-fixture" })
  const enabled = gatewayEnabled || oldCommunity
  const feed = new GatewayEventStore({ allowedChannelIds: new Set(), allowedGuildIds: new Set(["100"]), enabled, eventFeedEnabled: gatewayEnabled,
    layoutGuildIds: new Set(enabled ? ["100"] : []) })
  if (enabled) {
    feed.ingestDispatch("GUILD_CREATE", { id: "100", channels: native.state.channels })
    feed.transition("ready")
  }
  const gatewayRuntime = {
    ...shutdownGateway(), enabled, layoutEnabled: feed.layoutEnabled,
    getChannelLayout: feed.getChannelLayout.bind(feed), getChannelLayoutStatus: feed.getChannelLayoutStatus.bind(feed),
    getStatus: feed.getStatus.bind(feed), listEvents: feed.listEvents.bind(feed),
    subscribe: feed.subscribe.bind(feed), subscribeChannelLayouts: feed.subscribeChannelLayouts.bind(feed),
    async start() { if (enabled) feed.transition("ready") },
    async stop() { if (enabled) feed.transition("stopped") },
  }
  const service = new ConnectorService({ config, client: native.client, gateway: gatewayRuntime, activityStore: native.activityStore, operationStore: native.operationStore, writeCoordinator: native.writeCoordinator })
  return { directory, config, service, ...native, layoutSource: gatewayRuntime, gatewayRuntime }
}
