import { PassThrough } from "node:stream"
import type { TestContext } from "node:test"
import { Client, ReadBuffer, serializeMessage, type Transport } from "@modelcontextprotocol/client"
import { GatewayEventStore } from "../src/gateway-events.js"
import { guildChannelLayoutGuildIds } from "../src/guild-channel-evidence.js"
import type { ConnectorConfig } from "../src/config.js"
import { runGuildControlServer } from "../src/mcp.js"
import type { ConnectorService } from "../src/service.js"
import { shutdownGateway } from "./shutdown-fixture.js"

export async function adminReviewClient(t: TestContext, config: ConnectorConfig, service: ConnectorService) {
  const input = new PassThrough()
  const output = new PassThrough()
  const feed = new GatewayEventStore({ enabled: config.allowGateway, eventFeedEnabled: config.allowGateway,
    allowedGuildIds: config.allowedGuildIds, allowedChannelIds: config.allowedChannelIds, layoutGuildIds: guildChannelLayoutGuildIds(config) })
  const gatewayRuntime = { ...shutdownGateway(), enabled: config.allowGateway, layoutEnabled: feed.layoutEnabled,
    getStatus: feed.getStatus.bind(feed), getChannelLayoutStatus: feed.getChannelLayoutStatus.bind(feed),
    getChannelLayout: feed.getChannelLayout.bind(feed), listEvents: feed.listEvents.bind(feed) }
  const server = runGuildControlServer({ config, service, gatewayRuntime, stdin: input, stdout: output, stderr: { write: () => true } })
  const reader = new ReadBuffer()
  const transport: Transport = {
    async start() {
      output.on("data", chunk => {
        reader.append(chunk)
        for (let message = reader.readMessage(); message; message = reader.readMessage()) transport.onmessage?.(message)
      })
    },
    async send(message) { input.write(serializeMessage(message)) },
    async close() { input.end(); reader.clear(); transport.onclose?.() },
  }
  const client = new Client({ name: "local-admin-review", version: "1" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  t.after(async () => { await client.close(); await server.close() })
  await client.connect(transport)
  return client
}
