import assert from "node:assert/strict"
import test from "node:test"
import { captureGuildSecurityAuditMcpResult } from "../src/guild-security-audit-mcp-contract.js"
import { evaluateGuildSecurityAudit, type GuildSecurityAuditEvidence } from "../src/guild-security-audit.js"

const binding = { applicationId: "900000000000000001", botId: "900000000000000002", guildId: "100000000000000001" }
function report(mfaLevel: number | null = null) {
  const unavailable = { state: "unavailable" as const, reasonCodes: ["source-unavailable"], data: null }
  const evidence: GuildSecurityAuditEvidence = { guildId: binding.guildId, ownerId: "400000000000000001", botId: binding.botId, safety: { verificationLevel: null, explicitContentFilter: null, mfaLevel, approximateMemberCount: null }, roles: [{ id: binding.guildId, position: 0, permissions: "0", managed: false, botId: null }], bot: unavailable, channels: unavailable, roleCounts: unavailable, onboarding: unavailable, invites: unavailable, webhooks: unavailable, automod: unavailable }
  return { schemaVersion: 1, status: "ok", ...binding, ...evaluateGuildSecurityAudit(evidence) }
}

test("setup review reports the guild MFA setting independently of existing moderator-role findings", () => {
  for (const [level, expected] of [[1, "enabled"], [0, "disabled"], [null, "unknown"], [17, "unknown"]] as const) {
    const result = captureGuildSecurityAuditMcpResult(report(level), binding)
    const [rules, guide, mfa] = result.setupReview
    assert.deepEqual([rules.item, guide.item, mfa.item], ["rules-screening", "server-guide", "moderator-2fa"])
    assert.equal(rules.state, "manual-check")
    assert.equal(guide.state, "manual-check")
    assert.equal(rules.membershipScreeningEnabled, null)
    assert.equal(guide.onboardingEnabled, null)
    assert.equal(mfa.state, expected)
    for (const item of result.setupReview) {
      assert.ok(item.why.length && item.auditVerification.length)
      assert.match(item.settingsLocation, /Server Settings/u)
    }
    assert.ok(!result.findings.some(row => row.code === "mod-2fa-off"))
  }
})

test("setup review rejects invented completion, injected guide prose, or missing entries", () => {
  const result = report(1)
  const [rules, guide, mfa] = result.setupReview
  for (const setupReview of [[{ ...rules, state: "enabled" }, guide, mfa], [rules, { ...guide, why: "untrusted guide content" }, mfa], [guide, rules, mfa], [mfa]]) {
    assert.throws(() => captureGuildSecurityAuditMcpResult({ ...result, setupReview }, binding), /invalid or unavailable/u)
  }
})

test("guild security MCP output captures the full known report and exact identity", () => {
  const value = report()
  assert.deepEqual(captureGuildSecurityAuditMcpResult(value, binding), value)
  for (const key of ["applicationId", "botId", "guildId"] as const) assert.throws(() => captureGuildSecurityAuditMcpResult({ ...value, [key]: "800000000000000001" }, binding), /invalid or unavailable/u)
})

test("guild security MCP output rejects leaked fields, invented text and inconsistent coverage", () => {
  const value = report()
  for (const changed of [{ ...value, rawProviderBody: "private invite code" }, { ...value, warnings: ["https://private.invalid/credential"] }, { ...value, warnings: [] }, { ...value, checks: value.checks.slice(1) }, { ...value, findingCounts: { ...value.findingCounts, high: 1 } }, { ...value, coverage: { ...value.coverage, complete: true } }]) assert.throws(() => captureGuildSecurityAuditMcpResult(changed, binding), /invalid or unavailable/u)
})

test("guild security MCP output refuses getters, proxies, cycles and inherited data without invoking them", () => {
  let invocations = 0
  const accessor = report()
  Object.defineProperty(accessor, "warnings", { enumerable: true, get() { invocations++; return [] } })
  const proxy = new Proxy(report(), { ownKeys() { invocations++; return [] } })
  const cycle = { ...report(), self: null as unknown }
  cycle.self = cycle
  for (const value of [accessor, proxy, cycle, Object.create(report())]) assert.throws(() => captureGuildSecurityAuditMcpResult(value, binding), /invalid or unavailable/u)
  assert.equal(invocations, 0)
})
