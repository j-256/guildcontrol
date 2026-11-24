import assert from "node:assert/strict"
import test from "node:test"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { RegisteredTool } from "@modelcontextprotocol/server"
import { createConnectorConfigDocument, parseConnectorConfigDocument } from "../src/config-document.js"
import { loadConnectorConfigDocument } from "../src/config.js"
import { ScopePolicy } from "../src/policy.js"
import { parseConnectorProfile } from "../src/profile.js"
import { MCP_TOOLSET_NAMES } from "../src/constants.js"
import { mcpToolStaticRequirements } from "../src/mcp-tool-readiness.js"
import { createDiscordToolDiscoveryCatalog, discoverDiscordTools, mcpToolAccessEntry, selectedCanonicalMcpToolNames, type TrackedMcpTool } from "../src/mcp-tool-catalog.js"
import { applyConfigRecipe, getConfigRecipe, normalizeConfigRecipeRequest, planConfigRecipe } from "../src/config-recipes.js"
import { writeConnectorConfigDocumentFile } from "../src/config-operator.js"

const APP = "300000000000000001", BOT = "400000000000000001"
const TOOLS = ["execute_application_tag_change", "get_current_application_tags", "plan_application_tag_change"] as const
const ENV = { DISCORD_TAG_TEST_TOKEN: "synthetic-tag-policy-token" }
function document(capabilities: Record<string, boolean> = {}) {
  return createConnectorConfigDocument({ name: "application-tags", applicationId: APP, botId: BOT, credentialVariable: "DISCORD_TAG_TEST_TOKEN", guildIds: [], readGuildMode: "all-visible", channelIds: [], toolsets: ["connector"], toolSurface: "progressive", capabilities })
}
function config(capabilities: Record<string, boolean> = {}) { return loadConnectorConfigDocument(document(capabilities), ENV) }

test("application tags default off independently of sibling application and bot capabilities", () => {
  const value = config({ botProfileAudit: true, botProfileChanges: true, applicationIntentChanges: true })
  assert.equal(value.allowApplicationTagAudit, false)
  assert.equal(value.allowApplicationTagChanges, false)
  const policy = new ScopePolicy(value)
  assert.equal(policy.describe().applicationTagAuditEnabled, false)
  assert.equal(policy.describe().applicationTagChangesEnabled, false)
  assert.throws(() => policy.assertApplicationTagAuditAllowed(), /disabled/u)
  assert.throws(() => policy.assertApplicationTagChangeAllowed(), /disabled/u)
})

test("application tag read and change gates are independent and need no guild or privileged intent", () => {
  const read = config({ applicationTagAudit: true })
  const policy = new ScopePolicy(read)
  assert.doesNotThrow(() => policy.assertApplicationTagAuditAllowed())
  assert.throws(() => policy.assertApplicationTagChangeAllowed(), /disabled/u)
  assert.equal(read.allowedGuildIds.size, 0)
  assert.equal(read.allowGateway, false)
  assert.equal(read.allowApplicationIntentChanges, false)
  assert.equal(read.allowApplicationEmojiAudit, false)
  assert.equal(read.allowBotProfileAudit, false)
  assert.throws(() => config({ applicationTagChanges: true }), /applicationTagChanges.*requires.*applicationTagAudit/u)
  const writer = new ScopePolicy(config({ applicationTagAudit: true, applicationTagChanges: true }))
  assert.doesNotThrow(() => writer.assertApplicationTagChangeAllowed())
  assert.equal(writer.describe().applicationTagChangesEnabled, true)
})

test("application tag policy accepts only literal true and copied valid pinned identities", () => {
  const base = config({ applicationTagAudit: true, applicationTagChanges: true })
  for (const value of [1, "true", {}, []]) {
    const policy = new ScopePolicy({ ...base, allowApplicationTagAudit: value as never })
    assert.equal(policy.describe().applicationTagAuditEnabled, false)
    assert.throws(() => policy.assertApplicationTagChangeAllowed())
  }
  for (const id of [undefined, "0", "0300000000000000001", "18446744073709551616"]) {
    const policy = new ScopePolicy({ ...base, expectedApplicationId: id })
    assert.equal(policy.describe().applicationTagAuditEnabled, false)
    assert.throws(() => policy.assertApplicationTagAuditAllowed(), /pinned|identity/u)
  }
  const copy = { ...base }
  const policy = new ScopePolicy(copy)
  copy.allowApplicationTagAudit = false
  copy.expectedApplicationId = undefined
  assert.doesNotThrow(() => policy.assertApplicationTagChangeAllowed())
})

test("application tag portable profiles allow audit but refuse the new enabled write authority", () => {
  const profileDocument = (changes: boolean) => {
    const value = document({ applicationTagAudit: true, applicationTagChanges: changes })
    return { ...value, readScope: { ...value.readScope, guildMode: "allowlist" as const, guildIds: ["100000000000000001"] } }
  }
  const profile = parseConnectorProfile(profileDocument(false))
  assert.doesNotThrow(() => new ScopePolicy(loadConnectorConfigDocument(profile, ENV)).assertApplicationTagAuditAllowed())
  assert.throws(() => parseConnectorProfile(profileDocument(true)), /outside portable profiles|private local/u)
  assert.throws(() => parseConnectorConfigDocument({ ...document(), identity: { applicationId: APP } }), /identity|botId/u)
})

test("application tag readiness is exact application-only bot authority without guild permissions or intents", () => {
  assert.ok(MCP_TOOLSET_NAMES.includes("application-tags"))
  assert.deepEqual(selectedCanonicalMcpToolNames(new Set(["application-tags"])), [...TOOLS])
  for (const name of TOOLS) {
    const result = mcpToolStaticRequirements(name, "application-tags")
    assert.equal(result.targetScope, "application")
    assert.equal(result.authentication, "bot")
    assert.deepEqual(result.discord.permissions, [])
    assert.deepEqual(result.discord.intents, [])
    assert.equal(result.discord.permissionMode, "none")
    assert.deepEqual(result.configuration.policyPaths, ["$.capabilities.applicationTagAudit", ...(name === "get_current_application_tags" ? [] : ["$.capabilities.applicationTagChanges"]), "$.identity.applicationId", "$.identity.botId"])
  }
})

function tracked(name: typeof TOOLS[number]): TrackedMcpTool {
  const state = { enabled: true }, read = name !== "execute_application_tag_change"
  return { name, inputSchema: { type: "object", additionalProperties: false }, handle: { annotations: { destructiveHint: !read, idempotentHint: read, openWorldHint: true, readOnlyHint: read }, description: read ? "Read or plan the current application tag set" : "Change current application tags", title: name, get enabled() { return state.enabled }, enable() { state.enabled = true }, disable() { state.enabled = false } } as unknown as RegisteredTool }
}
test("application tag discovery exposes the reviewed workflow and only configured companions", () => {
  const catalog = createDiscordToolDiscoveryCatalog(TOOLS.map(tracked), "progressive")
  const result = discoverDiscordTools({ query: "change application tags", limit: 1, detail: "compact" }, catalog)
  assert.deepEqual(result.matches.map(row => row.name), ["execute_application_tag_change"])
  assert.deepEqual(result.newlyEnabledToolNames, [...TOOLS])
  assert.equal(mcpToolAccessEntry("execute_application_tag_change").stage, "review-execute")
  assert.equal(mcpToolAccessEntry("get_current_application_tags").stage, "live-read")
  const isolated = createDiscordToolDiscoveryCatalog([tracked("get_current_application_tags")], "progressive")
  assert.deepEqual(discoverDiscordTools({ query: "application tags", limit: 1, detail: "compact" }, isolated).newlyEnabledToolNames, ["get_current_application_tags"])
})

test("application tag recipes use pinned application context and reject every supplied foreign scope", () => {
  for (const name of ["application-tag-auditor", "application-tag-manager"]) {
    const recipe = getConfigRecipe(name)
    assert.deepEqual(recipe.requirements.scope, { kind: "application", maximum: 0, minimum: 0, option: null, outerBoundary: null, targets: [] })
    assert.deepEqual(recipe.requirements.botPermissions, [])
    assert.deepEqual(recipe.requirements.privilegedIntents, [])
    assert.deepEqual(recipe.requirements.gateway.intents, [])
    assert.deepEqual(normalizeConfigRecipeRequest({ name }).scope, { kind: "application", ids: [] })
    for (const selection of [{ guildIds: [APP] }, { channelIds: [APP] }, { userIds: [APP] }, { applicationId: APP }]) assert.throws(() => normalizeConfigRecipeRequest({ name, ...selection }), /pinned|scope|accept/u)
  }
  assert.deepEqual(getConfigRecipe("application-tag-auditor").capabilities, ["applicationTagAudit"])
  assert.deepEqual(getConfigRecipe("application-tag-manager").capabilities, ["applicationTagAudit", "applicationTagChanges"])
})

test("application tag recipe plans and applies private additive config without adding scope or reading secrets", async context => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-tag-recipe-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, "config.json")
  await writeConnectorConfigDocumentFile(file, document())
  const plan = planConfigRecipe({ name: "application-tag-manager", file })
  assert.equal(plan.execution.secretValuesRead, false)
  assert.equal(plan.execution.discordContacted, false)
  assert.deepEqual(plan.request.scope, { kind: "application", ids: [] })
  assert.equal(plan.proposedDocument.capabilities.applicationTagAudit, true)
  assert.equal(plan.proposedDocument.capabilities.applicationTagChanges, true)
  assert.deepEqual(plan.proposedDocument.scopes, document().scopes)
  assert.equal(plan.applyCommand.args.includes("--guild-id"), false)
  assert.equal(plan.applyCommand.args.includes("--user-id"), false)
  const result = await applyConfigRecipe({ name: "application-tag-manager", file, confirmation: "application-tag-manager", planDigest: plan.planDigest })
  assert.equal(result.applied, true)
  assert.doesNotThrow(() => new ScopePolicy(loadConnectorConfigDocument(result.proposedDocument, ENV)).assertApplicationTagChangeAllowed())
})


test("application tag policy never accepts inherited descriptor values as capability evidence", () => {
  const base = config({ applicationTagAudit: true, applicationTagChanges: true })
  const input = { ...base }
  let callbacks = 0
  Object.defineProperty(input, "allowApplicationTagAudit", { get() { callbacks++; return true } })
  const descriptor = Object.assign(Object.create(null) as PropertyDescriptor, { configurable: true, get() { callbacks++; return true } })
  let policy: ScopePolicy | undefined
  try { Object.defineProperty(Object.prototype, "value", descriptor); policy = new ScopePolicy(input) }
  finally { Reflect.deleteProperty(Object.prototype, "value") }
  assert.equal(callbacks, 0)
  assert.equal(policy!.describe().applicationTagAuditEnabled, false)
  assert.throws(() => policy!.assertApplicationTagChangeAllowed())
})

test("application tag policy binds every supplied identity pair to its captured application and bot", () => {
  const value = config({ applicationTagAudit: true, applicationTagChanges: true })
  const policy = new ScopePolicy(value)
  assert.doesNotThrow(() => policy.assertApplicationTagAuditAllowed(APP, BOT))
  assert.doesNotThrow(() => policy.assertApplicationTagChangeAllowed(APP, BOT))
  for (const [applicationId, botId] of [["300000000000000002", BOT], [APP, "400000000000000002"], [APP, undefined], [undefined, BOT]]) {
    assert.throws(() => policy.assertApplicationTagAuditAllowed(applicationId, botId), /pinned|identity/u)
    assert.throws(() => policy.assertApplicationTagChangeAllowed(applicationId, botId), /pinned|identity/u)
  }
  value.expectedApplicationId = "300000000000000002"
  value.expectedBotId = "400000000000000002"
  assert.doesNotThrow(() => policy.assertApplicationTagChangeAllowed(APP, BOT))
  assert.throws(() => policy.assertApplicationTagChangeAllowed(value.expectedApplicationId, value.expectedBotId), /pinned|identity/u)
})
