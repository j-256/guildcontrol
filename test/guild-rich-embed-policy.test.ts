import assert from "node:assert/strict"
import test from "node:test"
import { createConnectorConfigDocument, parseConnectorConfigDocument, connectorConfigFields } from "../src/config-document.js"
import { loadConnectorConfigDocument } from "../src/config.js"
import { ScopePolicy } from "../src/policy.js"
import { parseConnectorProfile } from "../src/profile.js"
import { mcpToolStaticRequirements } from "../src/mcp-tool-readiness.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const GUILD = "100000000000000001"
const CHANNEL = "200000000000000001"
const ENV = { DISCORD_RICH_POLICY_TEST_TOKEN: "synthetic-rich-policy-token" }
function document(origins?: unknown) {
  const base = createConnectorConfigDocument({ name: "guild-rich-embed", applicationId: APP, botId: BOT, credentialVariable: "DISCORD_RICH_POLICY_TEST_TOKEN", guildIds: [GUILD], channelIds: [CHANNEL], toolsets: ["embed-messages"], toolSurface: "full", capabilities: { embedMessages: true }, scopes: { embedMessageChannelIds: [CHANNEL] } })
  return origins === undefined ? base : { ...base, scopes: { ...base.scopes, embedMessageOrigins: origins } }
}
function config(origins?: unknown) { return loadConnectorConfigDocument(parseConnectorConfigDocument(document(origins)), ENV) }

test("guild rich origins default empty and do not inherit component or DM authority", () => {
  const value = config()
  assert.deepEqual([...value.embedMessageOrigins], [])
  const policy = new ScopePolicy({ ...value, componentLinkOrigins: new Set(["https://approved.example"]), directMessageUserIds: new Set([BOT]) })
  assert.equal(policy.describe().embedMessagesEnabled, true)
  assert.deepEqual(policy.describe().embedMessageOrigins, [])
  assert.equal(policy.describe().richEmbedMessagesReady, false)
  assert.throws(() => policy.assertGuildRichEmbedOrigins(["https://approved.example/image.png"]))
})

test("guild rich origin configuration accepts only finite canonical HTTP and HTTPS origins", () => {
  const origins = ["http://images.example", "https://approved.example", "https://approved.example:8443"]
  assert.deepEqual([...config(origins).embedMessageOrigins], origins)
  for (const value of [["https://approved.example/"], ["https://approved.example/path"], ["https://approved.example?token=private"], ["https://approved.example#private"], ["https://name:private@approved.example"], ["https://*.example"], ["HTTPS://approved.example"], ["https://APPROVED.example"], ["https://approved.example:443"], ["ftp://approved.example"], ["https://approved.example", "https://approved.example"], ["https://z.example", "https://a.example"], ["https://approved.example", null], "https://approved.example"]) assert.throws(() => config(value))
  assert.equal(config(Array.from({ length: 64 }, (_, index) => `https://origin${String(index).padStart(2, "0")}.example`)).embedMessageOrigins.size, 64)
  assert.throws(() => config(Array.from({ length: 65 }, (_, index) => `https://origin${String(index).padStart(2, "0")}.example`)))
})

test("guild rich policy matches every destination origin and observes local revocation", () => {
  const value = config(["http://images.example", "https://approved.example"]), policy = new ScopePolicy(value)
  assert.doesNotThrow(() => policy.assertGuildRichEmbedOrigins(["https://approved.example/path?reviewed=true#anchor", "http://images.example/image.png"]))
  assert.equal(policy.describe().richEmbedMessagesReady, true)
  for (const url of ["https://approved.example.evil.invalid/image.png", "https://unapproved.example/image.png", "https://approved.example:8443/image.png", "https://user:private@approved.example/image.png"]) assert.throws(() => policy.assertGuildRichEmbedOrigins([url]))
  ;(value.embedMessageOrigins as Set<string>).clear()
  assert.throws(() => policy.assertGuildRichEmbedOrigins(["https://approved.example/image.png"]))
  assert.equal(policy.describe().richEmbedMessagesReady, false)
})

test("guild rich origin write scope never enters portable profiles, including an empty selection", () => {
  assert.doesNotThrow(() => parseConnectorProfile(document()))
  for (const origins of [[], ["https://approved.example"]]) assert.throws(() => parseConnectorProfile(document(origins)), /outside portable profiles|private local/u)
})

test("guild rich origin descriptors remain strings and malformed own authority fails without getters", () => {
  const field = connectorConfigFields().find(row => row.path === "$.scopes.embedMessageOrigins")
  assert.ok(field)
  assert.equal(field.kind, "strings")
  assert.deepEqual(field.defaultValue, [])
  let callbacks = 0
  const value = config(["https://approved.example"])
  Object.defineProperty(value, "embedMessageOrigins", { enumerable: true, get() { callbacks++; return new Set(["https://approved.example"]) } })
  const policy = new ScopePolicy(value)
  assert.throws(() => policy.assertGuildRichEmbedOrigins(["https://approved.example/image.png"]))
  assert.equal(callbacks, 0)
})


test("guild rich readiness describes its separate origin scope with runtime evaluation", () => {
  for (const name of ["plan_embed_message", "execute_embed_message", "verify_embed_message"] as const) {
    const requirements = mcpToolStaticRequirements(name, "embed-messages")
    assert.equal(requirements.configuration.evaluation, "operation-runtime")
    assert.ok(requirements.configuration.policyPaths.includes("$.scopes.embedMessageOrigins"))
    assert.equal(requirements.configuration.policyPaths.includes("$.scopes.componentLinkOrigins"), false)
  }
})
