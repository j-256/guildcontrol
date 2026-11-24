import assert from "node:assert/strict"
import test from "node:test"
import { createConnectorConfigDocument, parseConnectorConfigDocument } from "../src/config-document.js"
import { loadConnectorConfigDocument } from "../src/config.js"
import { parseConnectorProfile } from "../src/profile.js"
import { ScopePolicy } from "../src/policy.js"

const GUILD = "100000000000000001"
const OTHER = "100000000000000002"
function document(enabled = false, guildIds: string[] = []) {
  const base = createConnectorConfigDocument({ name: "security-audit", credentialVariable: "DISCORD_SECURITY_AUDIT_TOKEN", applicationId: "300000000000000001", botId: "400000000000000001", guildIds: [GUILD], channelIds: ["200000000000000002"], toolsets: ["connector", "permissions"], toolSurface: "progressive" })
  return { ...base, readScope: { ...base.readScope, channelMode: "allowlist" as const }, capabilities: { guildSecurityAudit: enabled }, scopes: { guildSecurityGuildIds: guildIds } }
}
function config(enabled = false, guildIds: string[] = []) {
  return loadConnectorConfigDocument(parseConnectorConfigDocument(document(enabled, guildIds)), { DISCORD_SECURITY_AUDIT_TOKEN: "synthetic-security-token" })
}

test("guild security aggregate defaults off and requires its own exact bounded guild scope", () => {
  assert.equal(config().allowGuildSecurityAudit, false)
  assert.throws(() => config(true), /guildSecurity/u)
  assert.throws(() => config(true, [OTHER]), /read scope|readScope|subset/u)
  assert.throws(() => config(true, ["0"]), /positive|canonical/u)
  assert.throws(() => config(true, ["18446744073709551616"]), /uint64|snowflake|scope/u)
  assert.throws(() => config(true, Array.from({ length: 101 }, (_, index) => String(1000 + index))), /100|limit|maximum/u)
  const policy = new ScopePolicy(config(true, [GUILD]))
  assert.doesNotThrow(() => policy.assertGuildSecurityAuditable(GUILD))
  assert.throws(() => policy.assertGuildSecurityAuditable(OTHER), /scope/u)
  assert.throws(() => new ScopePolicy(config()).assertGuildSecurityAuditable(GUILD), /disabled/u)
})

test("guild security aggregate does not activate standalone audits, mutations or member directory", () => {
  const value = config(true, [GUILD])
  const policy = new ScopePolicy(value)
  const description = policy.describe()
  assert.equal(description.guildSecurityAuditEnabled, true)
  assert.deepEqual(description.guildSecurityGuildIds, [GUILD])
  for (const key of ["allowOnboardingAudit", "allowInviteAudit", "allowWebhookAudit", "allowAutomodAudit", "allowMemberDirectory", "allowMemberRoleChanges", "allowAdministration"] as const) assert.equal(value[key], false)
  assert.throws(() => policy.assertGuildInviteAuditable(GUILD), /disabled/u)
  assert.equal(policy.channelIdReadable("200000000000000001"), false)
})

test("guild security read authority remains exact when loaded as a portable profile", () => {
  const value = parseConnectorProfile(document(true, [GUILD]))
  const policy = new ScopePolicy(loadConnectorConfigDocument(value, { DISCORD_SECURITY_AUDIT_TOKEN: "synthetic-security-token" }))
  assert.doesNotThrow(() => policy.assertGuildSecurityAuditable(GUILD))
  assert.throws(() => policy.assertGuildSecurityAuditable(OTHER), /scope/u)
  assert.equal(policy.describe().inviteAuditEnabled, false)
})

test("guild security policy copies scope and rejects malformed direct construction", () => {
  const value = config(true, [GUILD])
  const scope = new Set(value.guildSecurityGuildIds)
  const policy = new ScopePolicy({ ...value, guildSecurityGuildIds: scope })
  scope.add(OTHER)
  assert.throws(() => policy.assertGuildSecurityAuditable(OTHER), /scope/u)
  const malformed = new ScopePolicy({ ...value, guildSecurityGuildIds: new Set([GUILD, "0"]) })
  assert.throws(() => malformed.assertGuildSecurityAuditable(GUILD), /scope|canonical|invalid/u)
})
