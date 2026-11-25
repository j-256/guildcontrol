import assert from "node:assert/strict"
import test from "node:test"
import { createConnectorConfigDocument, parseConnectorConfigDocument } from "../src/config-document.js"
import { loadConnectorConfigDocument } from "../src/config.js"
import { guildChannelLayoutGuildIds } from "../src/guild-channel-evidence.js"
import { ScopePolicy } from "../src/policy.js"
import { parseConnectorProfile } from "../src/profile.js"

const APP = "900000000000000001", BOT = "900000000000000002", GUILD = "100000000000000001", OTHER = "100000000000000002"
const ENV = { DISCORD_GUILD_FEATURE_TEST_TOKEN: "synthetic-feature-policy-token" }
function document(changes = false, selected?: readonly string[]) {
  return createConnectorConfigDocument({ name: "guild-features", applicationId: APP, botId: BOT, credentialVariable: "DISCORD_GUILD_FEATURE_TEST_TOKEN", guildIds: [GUILD, OTHER], channelIds: [], toolsets: ["guild-community"], toolSurface: "full", capabilities: { guildFeatureAudit: true, guildFeatureChanges: changes }, scopes: { guildFeatureAuditGuildIds: [GUILD], ...(selected === undefined ? {} : { guildFeatureGuildIds: selected }) } })
}
function config(changes = false, selected: readonly string[] = [GUILD]) { return loadConnectorConfigDocument(parseConnectorConfigDocument(document(changes, selected)), ENV) }

test("guild feature writes default off and do not inherit Community enablement authority", () => {
  const value = config()
  assert.equal(value.allowGuildFeatureChanges, false)
  const policy = new ScopePolicy({ ...value, allowGuildCommunityChanges: true })
  assert.doesNotThrow(() => policy.assertGuildFeatureAuditable(GUILD))
  assert.throws(() => policy.assertGuildFeatureChangeable(GUILD), /disabled/u)
  assert.equal(policy.describe().guildFeatureChangesEnabled, false)
})

test("guild feature changes require separate exact read and write guild scope", () => {
  const value = config(true, [GUILD]), policy = new ScopePolicy(value)
  assert.doesNotThrow(() => policy.assertGuildFeatureChangeable(GUILD))
  assert.throws(() => policy.assertGuildFeatureChangeable(OTHER), /scope/u)
  assert.deepEqual(policy.describe().guildFeatureGuildIds, [GUILD])
  assert.equal(value.allowGuildCommunityChanges, false)
  assert.equal(policy.describe().guildFeatureChangesEnabled, true)
  assert.throws(() => config(true, []), /guildFeature.*requires/u)
  assert.throws(() => config(true, [OTHER]), /guildFeature.*guildFeatureAudit/u)
  const noAudit = document(true)
  assert.throws(() => loadConnectorConfigDocument({ ...noAudit, capabilities: { ...noAudit.capabilities, guildFeatureAudit: false } }, ENV), /guildFeature.*guildFeatureAudit/u)
})

test("guild feature policy uses strict owned capability and native scope without getter callbacks", () => {
  for (const value of [1, "true", {}, []]) {
    const policy = new ScopePolicy({ ...config(true), allowGuildFeatureChanges: value as never })
    assert.throws(() => policy.assertGuildFeatureChangeable(GUILD))
    assert.equal(policy.describe().guildFeatureChangesEnabled, false)
  }
  let callbacks = 0
  const value = config(true)
  Object.defineProperty(value, "guildFeatureGuildIds", { enumerable: true, get() { callbacks++; throw Error("Private scope getter") } })
  const policy = new ScopePolicy(value)
  assert.throws(() => policy.assertGuildFeatureChangeable(GUILD))
  assert.equal(callbacks, 0)
  assert.deepEqual(policy.describe().guildFeatureGuildIds, [])
})

test("guild feature scope revocation is rechecked and invalid IDs cannot grant authority", () => {
  const value = config(true), policy = new ScopePolicy(value)
  ;(value.guildFeatureGuildIds as Set<string>).clear()
  assert.throws(() => policy.assertGuildFeatureChangeable(GUILD))
  assert.equal(policy.describe().guildFeatureChangesEnabled, false)
  for (const id of ["0", "0100000000000000001", "18446744073709551616"]) assert.throws(() => config(true, [id]))
})

test("guild feature write capability and explicit scope stay outside portable profiles", () => {
  assert.doesNotThrow(() => parseConnectorProfile(document(false, undefined)))
  for (const selected of [[], [GUILD]]) assert.throws(() => parseConnectorProfile(document(false, selected)), /outside portable profiles|private local/u)
  assert.throws(() => parseConnectorProfile(document(true)), /outside portable profiles|private local/u)
})

test("guild feature reads select no Gateway unless explicitly configured", () => {
  const value = config(true)
  assert.equal(value.allowGuildCommunityAudit, false)
  assert.equal(value.allowGateway, false)
  assert.deepEqual([...guildChannelLayoutGuildIds(value)], [])
  const policy = new ScopePolicy(value)
  assert.doesNotThrow(() => policy.assertGuildFeatureAuditable(GUILD))
  assert.throws(() => policy.assertGuildCommunityAuditable(GUILD))
  assert.deepEqual([...guildChannelLayoutGuildIds({ ...value, allowGateway: true, allowedGuildIds: new Set() })], [GUILD])
  assert.deepEqual([...guildChannelLayoutGuildIds({ ...value, allowGuildFeatureAudit: false, allowGuildCommunityAudit: true, guildCommunityGuildIds: new Set([OTHER]) })], [OTHER])
  const oldGrant = new ScopePolicy({ ...value, allowGuildFeatureAudit: false, allowGuildCommunityAudit: true, guildCommunityGuildIds: new Set([GUILD]) })
  assert.throws(() => oldGrant.assertGuildFeatureAuditable(GUILD))
})
