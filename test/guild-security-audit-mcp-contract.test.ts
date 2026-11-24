import assert from "node:assert/strict"
import test from "node:test"
import { captureGuildSecurityAuditMcpResult } from "../src/guild-security-audit-mcp-contract.js"
import { evaluateGuildSecurityAudit, type GuildSecurityAuditEvidence } from "../src/guild-security-audit.js"

const binding = { applicationId: "900000000000000001", botId: "900000000000000002", guildId: "100000000000000001" }
function report() {
  const unavailable = { state: "unavailable" as const, reasonCodes: ["source-unavailable"], data: null }
  const evidence: GuildSecurityAuditEvidence = { guildId: binding.guildId, ownerId: "400000000000000001", botId: binding.botId, safety: { verificationLevel: null, explicitContentFilter: null, mfaLevel: null, approximateMemberCount: null }, roles: [{ id: binding.guildId, position: 0, permissions: "0", managed: false, botId: null }], bot: unavailable, channels: unavailable, roleCounts: unavailable, onboarding: unavailable, invites: unavailable, webhooks: unavailable, automod: unavailable }
  return { schemaVersion: 1, status: "ok", ...binding, ...evaluateGuildSecurityAudit(evidence) }
}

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
