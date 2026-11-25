import assert from "node:assert/strict"
import test from "node:test"
import { connectorConfigFields, createConnectorConfigDocument, parseConnectorConfigDocument } from "../src/config-document.js"
import { loadConnectorConfigDocument } from "../src/config.js"
import { parseConnectorProfile } from "../src/profile.js"
import { ScopePolicy } from "../src/policy.js"
import { mcpToolStaticRequirements } from "../src/mcp-tool-readiness.js"

const APP = "900000000000000001", BOT = "900000000000000002", GUILD = "100000000000000001", CHANNEL = "200000000000000001"
const ENV = { DISCORD_COMPONENT_MEDIA_TEST_TOKEN: "synthetic-component-media-policy-token" }
function document(origins?: unknown) {
  const value = createConnectorConfigDocument({ name: "component-media", applicationId: APP, botId: BOT, credentialVariable: "DISCORD_COMPONENT_MEDIA_TEST_TOKEN", guildIds: [GUILD], channelIds: [CHANNEL], toolsets: ["interactions"], toolSurface: "full", capabilities: { interactions: true }, scopes: { interactionChannelIds: [CHANNEL] } })
  return origins === undefined ? value : { ...value, scopes: { ...value.scopes, componentMediaOrigins: origins } }
}
function config(origins?: unknown) { return loadConnectorConfigDocument(parseConnectorConfigDocument(document(origins)), ENV) }

test("component media origins default empty and never inherit link or embed authority", () => {
  const value = config()
  assert.deepEqual([...value.componentMediaOrigins], [])
  const policy = new ScopePolicy({ ...value, componentLinkOrigins: new Set(["https://approved.example"]), embedMessageOrigins: new Set(["https://approved.example"]) })
  assert.deepEqual(policy.describe().componentMediaOrigins, [])
  assert.throws(() => policy.assertComponentMediaOrigins(["https://approved.example/image.png"]))
  assert.doesNotThrow(() => policy.assertComponentMediaOrigins([]))
})

test("component media origins accept finite canonical HTTP(S) scope and require every destination", () => {
  const origins = ["http://media.example", "https://approved.example", "https://approved.example:8443"]
  const value = config(origins), policy = new ScopePolicy(value)
  assert.deepEqual([...value.componentMediaOrigins], origins)
  assert.doesNotThrow(() => policy.assertComponentMediaOrigins(["https://approved.example/image.png?exact=1", "http://media.example/preview.png"]))
  for (const url of ["https://approved.example.evil.invalid/x", "https://elsewhere.example/x", "https://approved.example:9443/x", "https://user:private@approved.example/x", "file:///private.png"]) assert.throws(() => policy.assertComponentMediaOrigins([url]))
  ;(value.componentMediaOrigins as Set<string>).clear()
  assert.throws(() => policy.assertComponentMediaOrigins(["https://approved.example/image.png"]))
  assert.deepEqual(policy.describe().componentMediaOrigins, [])
})

test("component media origin configuration rejects ambiguous, unsorted, duplicate and overflowing scope", () => {
  for (const value of [["https://approved.example/"], ["https://approved.example/path"], ["https://approved.example?private=1"], ["https://approved.example#private"], ["https://user:private@approved.example"], ["https://*.example"], ["HTTPS://approved.example"], ["https://APPROVED.example"], ["https://approved.example:443"], ["ftp://approved.example"], ["https://approved.example", "https://approved.example"], ["https://z.example", "https://a.example"], ["https://approved.example", null], "https://approved.example"]) assert.throws(() => config(value))
  assert.equal(config(Array.from({ length: 64 }, (_, index) => `https://origin${String(index).padStart(2, "0")}.example`)).componentMediaOrigins.size, 64)
  assert.throws(() => config(Array.from({ length: 65 }, (_, index) => `https://origin${String(index).padStart(2, "0")}.example`)))
})

test("component media origin write scope stays outside profiles even when explicitly empty", () => {
  assert.doesNotThrow(() => parseConnectorProfile(document()))
  for (const value of [[], ["https://approved.example"]]) assert.throws(() => parseConnectorProfile(document(value)), /outside portable profiles|private local/u)
  const field = connectorConfigFields().find(row => row.path === "$.scopes.componentMediaOrigins")
  assert.ok(field); assert.equal(field.kind, "strings"); assert.deepEqual(field.defaultValue, [])
})

test("component media policy refuses malformed live authority without accessor callbacks", () => {
  const value = config(["https://approved.example"])
  let callbacks = 0
  Object.defineProperty(value, "componentMediaOrigins", { enumerable: true, get() { callbacks++; return new Set(["https://approved.example"]) } })
  const policy = new ScopePolicy(value)
  assert.throws(() => policy.assertComponentMediaOrigins(["https://approved.example/image.png"]))
  assert.equal(callbacks, 0)
  const disabled = new ScopePolicy({ ...config(["https://approved.example"]), allowInteractions: false })
  assert.throws(() => disabled.assertComponentMediaOrigins(["https://approved.example/image.png"]))
})

test("component media discovery declares conditional publication gates without requiring file custody for verification", () => {
  for (const name of ["plan_component_message", "execute_component_message", "verify_component_message"] as const) {
    const value = mcpToolStaticRequirements(name, "interactions")
    assert.equal(value.configuration.evaluation, "operation-runtime")
    assert.ok(value.configuration.policyPaths.includes("$.scopes.componentMediaOrigins"))
    if (name === "verify_component_message") {
      assert.equal(value.configuration.policyPaths.includes("$.storage.attachmentRoots"), false)
      assert.equal(value.discord.permissions.includes("ATTACH_FILES"), false)
    } else {
      for (const path of ["$.capabilities.attachments", "$.capabilities.messageAttachmentEditing", "$.scopes.messageAttachmentEditChannelIds", "$.scopes.attachmentChannelIds", "$.storage.attachmentRoots", "$.limits.attachmentMaxBytes"]) assert.ok(value.configuration.policyPaths.includes(path), path)
      assert.ok(value.discord.conditions.some(row => row.case === "component-media-layout" && row.permissions.includes("EMBED_LINKS")))
      assert.ok(value.discord.conditions.some(row => row.case === "component-media-upload" && row.permissions.includes("ATTACH_FILES")))
    }
  }
})
