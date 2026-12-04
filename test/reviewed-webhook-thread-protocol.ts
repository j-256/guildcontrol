import assert from "node:assert/strict"
import type { TestContext } from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { runGuildControlServer } from "../src/mcp.js"
import { ConnectorService } from "../src/service.js"
import type { ConnectorConfig } from "../src/config.js"
import { reviewedWebhookThreadFixture } from "./reviewed-webhook-thread-fixture.js"

function transport(input: PassThrough, output: PassThrough): Transport {
  const reader = new ReadBuffer()
  const value: Transport = {
    async start() { output.on("data", chunk => { reader.append(chunk); for (;;) { const message = reader.readMessage(); if (message === null) break; value.onmessage?.(message) } }) },
    async send(message) { input.write(serializeMessage(message)) },
    async close() { input.end(); reader.clear(); value.onclose?.() },
  }
  return value
}
export async function connectReviewedWebhookClient(context: TestContext, config: ConnectorConfig, service: ConnectorService) {
  const input = new PassThrough(), output = new PassThrough()
  const diagnostics: string[] = []
  const server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: (line: string) => { diagnostics.push(line); return true } }, requestStateKey: new Uint8Array(32).fill(83) })
  const client = new Client({ name: "webhook-thread-real-protocol", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  context.after(async () => { await client.close(); await server.close() })
  try { await client.connect(transport(input, output)) }
  catch (error) { throw new Error(diagnostics.join("\n"), { cause: error }) }
  return client
}
export async function reviewedWebhookThreadProtocolFixture(context: TestContext, wrap?: (service: ConnectorService) => ConnectorService, overrides: Partial<ConnectorConfig> = {}) {
  const f = await reviewedWebhookThreadFixture(context), config = { ...f.config, ...overrides }
  const selected = Object.keys(overrides).length ? new ConnectorService({ config, client: f.options.client, activityStore: f.options.activityStore, operationStore: f.options.operationStore, writeCoordinator: f.options.writeCoordinator }) : f.service
  const service = wrap ? wrap(selected) : selected
  const client = await connectReviewedWebhookClient(context, config, service)
  return { ...f, config, service, client }
}
export function structured(result: unknown): Record<string, unknown> {
  assert.ok(result && typeof result === "object" && "structuredContent" in result, JSON.stringify(result))
  return result.structuredContent as Record<string, unknown>
}
export function signedState(result: unknown): string {
  assert.ok(result && typeof result === "object" && "requestState" in result && typeof result.requestState === "string", JSON.stringify(result))
  return result.requestState
}
export const APPROVAL = { action: "accept", content: { approve: true } }
export function callReviewedThreadTool(client: Client, name: string, confirmation: string, args: unknown, state?: string, response?: unknown) {
  return client.request({ method: "tools/call", params: { name, arguments: args as Record<string, unknown>, ...(state === undefined ? {} : { requestState: state }), ...(response === undefined ? {} : { inputResponses: { [confirmation]: response } }) } }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
}
