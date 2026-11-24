import assert from "node:assert/strict"
import test from "node:test"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import type { GuildSecurityAuditEvidence, GuildSecurityAuditRole, GuildSecurityAuditSection } from "../src/guild-security-audit.js"

const G = "100000000000000001", OWNER = "100000000000000002", BOT = "100000000000000003"
const C = "100000000000000004", R = "100000000000000100", A = "100000000000000200", B = "100000000000000300"
function section<T>(data: T): GuildSecurityAuditSection<T> { return { state: "checked", reasonCodes: [], data } }
function role(id: string, bits: bigint, position: number, botId: string | null = null): GuildSecurityAuditRole { return { id, permissions: bits.toString(), position, managed: botId !== null, botId } }
type MutableEvidence = Omit<{ -readonly [K in keyof GuildSecurityAuditEvidence]: GuildSecurityAuditEvidence[K] }, "safety"> & { safety: { -readonly [K in keyof GuildSecurityAuditEvidence["safety"]]: GuildSecurityAuditEvidence["safety"][K] } }
function evidence(): MutableEvidence {
  return {
    guildId: G, ownerId: OWNER, botId: BOT,
    safety: { verificationLevel: 2, explicitContentFilter: 2, mfaLevel: 1, approximateMemberCount: 100 },
    roles: [role(G, P.VIEW_CHANNEL | P.SEND_MESSAGES, 0), role(B, 0n, 10, BOT)],
    bot: section({ roleIds: [B] }),
    channels: section({ channels: [], coverage: { httpChannelCount: 0, inScopeChannelCount: 0, excludedChannelCount: 0, hiddenChannelCount: 0, unsupportedChannelCount: 0, gatewayChannelCount: 0 } }),
    roleCounts: section({}), onboarding: section({ enabled: false, roleIds: [] }), invites: section([]), webhooks: section([]), automod: section([{ id: C, enabled: true, triggerType: 5 }]),
  }
}
async function evaluator() {
  const api = await import("../src/guild-security-audit.js").catch(() => null)
  assert.ok(api, "combined guild security evaluator must exist")
  return api
}

test("all nineteen heuristic families return fixed explanations and complete severity counts", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator()
  const input = evidence()
  input.safety = { verificationLevel: 0, explicitContentFilter: 0, mfaLevel: 0, approximateMemberCount: 100 }
  input.roles = [role(G, P.VIEW_CHANNEL | P.SEND_MESSAGES | P.MENTION_EVERYONE, 0), role(R, P.MANAGE_ROLES, 5), role(A, P.ADMINISTRATOR, 2), role(B, P.ADMINISTRATOR, 10, BOT), role("100000000000000400", P.ADMINISTRATOR, 8, "100000000000000401"), role("100000000000000500", P.BAN_MEMBERS, 8, "100000000000000501")]
  input.roleCounts = section({ [R]: 30, [A]: 20 })
  input.channels = section({ channels: [{ id: C, guild_id: G, name: "PRIVATE_CHANNEL_NAME", type: 0, permission_overwrites: [{ id: G, type: 0, allow: P.MANAGE_WEBHOOKS.toString(), deny: "0" }] }], coverage: { httpChannelCount: 1, inScopeChannelCount: 1, excludedChannelCount: 0, hiddenChannelCount: 0, unsupportedChannelCount: 0, gatewayChannelCount: 1 } })
  input.onboarding = section({ enabled: true, roleIds: [R] })
  input.invites = section([{ reference: "invref_private_opaque_1", roleIds: [R], maxAge: 0, maxUses: 0 }])
  input.webhooks = section([{ id: C, type: 1 }])
  input.automod = section([])
  const first = evaluate(input)
  const alternate = evidence(); alternate.safety = { verificationLevel: 1, explicitContentFilter: 1, mfaLevel: 1, approximateMemberCount: 100 }; alternate.automod = section([{ id: C, enabled: true, triggerType: 1 }])
  const second = evaluate(alternate)
  assert.deepEqual([...new Set([...first.findings, ...second.findings].map(f => f.code))].sort(), ["everyone-server-power", "everyone-channel-power", "wide-role-power", "admin-roles", "role-escalation", "this-bot-admin", "other-bots-admin", "other-bots-power", "onboarding-power", "invite-power", "invites-permanent", "webhooks", "verification-none", "verification-low", "media-filter-off", "media-filter-partial", "mod-2fa-off", "automod-none", "automod-no-mention-limit"].sort())
  assert.equal(first.findingCounts.high + first.findingCounts.medium + first.findingCounts.low + first.findingCounts.info, first.findings.length)
  assert.equal(first.checks.length, 19)
  assert.equal(new Set(first.checks.map(check => check.code)).size, 19)
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE_CHANNEL_NAME|discord\.gg|secure server/iu)
  assert.equal(first.findings.find(f => f.code === "invite-power")?.targets[0]?.kind, "invite")
  const order = first.findings.map(f => ["high", "medium", "low", "info"].indexOf(f.severity))
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
})

test("distribution threshold and administrator overlap use explicit sparse counts without zero defaults", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator()
  const input = evidence(); input.roles = [...input.roles, role(R, P.MENTION_EVERYONE, 1), role(A, P.ADMINISTRATOR, 2)]
  for (const [total, holders, expected] of [[100, 24, false], [100, 25, true], [3, 9, false], [3, 10, true], [101, 25, false], [101, 26, true]] as const) {
    input.safety.approximateMemberCount = total; input.roleCounts = section({ [R]: holders, [A]: 0 })
    assert.equal(evaluate(input).findings.some(f => f.id === `wide-role-power:${R}`), expected)
  }
  input.safety.approximateMemberCount = 100; input.roleCounts = section({})
  const missing = evaluate(input)
  assert.equal(missing.findings.some(f => f.code === "wide-role-power"), false)
  assert.equal(missing.checks.find(c => c.code === "wide-role-power")?.state, "partial")
  assert.equal(missing.checks.find(c => c.code === "admin-roles")?.state, "partial")
  input.roles = [...input.roles, role("100000000000000201", P.ADMINISTRATOR, 3)]
  input.roleCounts = section({ [R]: 0, [A]: 6, "100000000000000201": 6 })
  assert.equal(evaluate(input).findings.find(f => f.code === "admin-roles")?.metrics.holderAssignmentCount, 12)
  assert.equal(evaluate(input).findings.find(f => f.code === "admin-roles")?.severity, "medium")
})

test("escalation baseline includes everyone and describes all lower-role hierarchy exposures", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator()
  const input = evidence()
  input.roles = [role(G, P.VIEW_CHANNEL | P.BAN_MEMBERS, 0), role(R, P.MANAGE_ROLES, 10), role(A, P.BAN_MEMBERS, 1)]
  input.roleCounts = section({ [R]: 1, [A]: 1 })
  assert.equal(evaluate(input).findings.some(f => f.code === "role-escalation"), false)
  input.roles = [...input.roles, role(B, P.ADMINISTRATOR, 2)]
  input.roleCounts = section({ [R]: 0, [A]: 1, [B]: 1 })
  assert.equal(evaluate(input).findings.find(f => f.code === "role-escalation")?.severity, "low")
  input.roleCounts = section({ [A]: 1, [B]: 1 })
  const unknown = evaluate(input)
  assert.equal(unknown.findings.find(f => f.code === "role-escalation")?.severity, "high")
  assert.equal(unknown.checks.find(c => c.code === "role-escalation")?.state, "partial")
  assert.match(unknown.findings.find(f => f.code === "role-escalation")?.summary ?? "", /hierarchy/iu)
  input.roles = [role(G, P.ADMINISTRATOR, 0), role(R, P.MANAGE_ROLES, 10), role(A, P.ADMINISTRATOR, 1)]
  assert.equal(evaluate(input).findings.some(f => f.code === "role-escalation"), false)
})

test("channel power uses role-principal compiler implicit denies and exposes scope/unknown coverage", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator()
  const input = evidence()
  input.channels = section({ channels: [{ id: C, guild_id: G, name: "PRIVATE", type: 0, permission_overwrites: [{ id: G, type: 0, allow: P.MANAGE_MESSAGES.toString(), deny: P.VIEW_CHANNEL.toString() }] }], coverage: { httpChannelCount: 1, inScopeChannelCount: 1, excludedChannelCount: 0, hiddenChannelCount: 0, unsupportedChannelCount: 0, gatewayChannelCount: 1 } })
  assert.equal(evaluate(input).findings.some(f => f.code === "everyone-channel-power"), false)
  input.channels.data!.channels[0]!.permission_overwrites![0]!.deny = "0"
  assert.equal(evaluate(input).findings.find(f => f.code === "everyone-channel-power")?.severity, "medium")
  input.channels = { state: "partial", reasonCodes: ["channel-scope-restricted"], data: { channels: input.channels.data!.channels, coverage: { ...input.channels.data!.coverage, excludedChannelCount: 2, hiddenChannelCount: null, gatewayChannelCount: null } } }
  const partial = evaluate(input)
  assert.equal(partial.coverage.complete, false)
  assert.equal(partial.checks.find(c => c.code === "everyone-channel-power")?.state, "partial")
  assert.ok(partial.checks.find(c => c.code === "everyone-channel-power")?.reasonCodes.includes("gateway-unavailable"))
})

test("unavailable optional sections and missing safety metadata never become clean zero evidence", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator()
  const input = evidence(); const missing = { state: "unavailable" as const, reasonCodes: ["request-failed"], data: null }
  input.bot = missing; input.channels = missing; input.roleCounts = missing; input.onboarding = missing; input.invites = missing; input.webhooks = missing; input.automod = missing
  input.safety = { verificationLevel: null, explicitContentFilter: null, mfaLevel: null, approximateMemberCount: null }
  const result = evaluate(input)
  assert.equal(result.findings.length, 0)
  for (const code of ["this-bot-admin", "everyone-channel-power", "wide-role-power", "onboarding-power", "invite-power", "invites-permanent", "webhooks", "verification-none", "verification-low", "media-filter-off", "media-filter-partial", "mod-2fa-off", "automod-none", "automod-no-mention-limit"]) assert.equal(result.checks.find(c => c.code === code)?.state, "unavailable", code)
  assert.equal(result.coverage.complete, false)
  assert.equal(result.coverage.checked + result.coverage.partial + result.coverage.unavailable + result.coverage.notApplicable, 19)
})

test("missing invite metadata remains partial and unknown permissions preserve known findings", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator()
  const input = evidence(); input.roles = [...input.roles, role(R, P.BAN_MEMBERS | (1n << 100n), 2)]
  input.invites = section([{ reference: "opaque-1", roleIds: null, maxAge: null, maxUses: null }, { reference: "opaque-2", roleIds: [R], maxAge: 0, maxUses: 0 }])
  const result = evaluate(input)
  assert.deepEqual(result.findings.find(f => f.code === "invites-permanent")?.targets, [{ kind: "invite", reference: "opaque-2" }])
  assert.deepEqual(result.findings.find(f => f.code === "invite-power")?.targets, [{ kind: "invite", reference: "opaque-2" }, { kind: "role", id: R }])
  assert.equal(result.checks.find(c => c.code === "invite-power")?.state, "partial")
  assert.ok(result.checks.find(c => c.code === "invite-power")?.reasonCodes.includes("unknown-permission-bits"))
  assert.ok(result.checks.find(c => c.code === "invites-permanent")?.reasonCodes.includes("missing-invite-lifetime-metadata"))
})

test("administrator density uses strict source thresholds and safe assignment arithmetic", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator()
  const input = evidence(); input.roles = [...input.roles, role(R, P.ADMINISTRATOR, 2)]
  for (const [total, holders, severity] of [[10, 5, "info"], [60, 6, "info"], [59, 6, "medium"]] as const) {
    input.safety.approximateMemberCount = total; input.roleCounts = section({ [R]: holders })
    assert.equal(evaluate(input).findings.find(f => f.code === "admin-roles")?.severity, severity)
  }
  input.roles = [...input.roles, role(A, P.ADMINISTRATOR, 3)]
  input.roleCounts = section({ [R]: Number.MAX_SAFE_INTEGER, [A]: 1 })
  const result = evaluate(input), admin = result.findings.find(f => f.code === "admin-roles")!
  assert.equal(Object.hasOwn(admin.metrics, "holderAssignmentCount"), false)
  assert.ok(result.checks.find(c => c.code === "admin-roles")?.reasonCodes.includes("count-sum-unrepresentable"))
  assert.ok(Object.values(admin.metrics).every(Number.isSafeInteger))
})

test("hierarchy ties, inherited Manage Roles and complete candidate targets remain explicit", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator()
  const input = evidence(); const candidates = Array.from({ length: 12 }, (_, index) => role((BigInt(A) + BigInt(index)).toString(), P.BAN_MEMBERS, 5))
  input.roles = [role(G, P.VIEW_CHANNEL | P.MANAGE_ROLES, 0), role(R, 0n, 5), ...candidates, role(B, P.ADMINISTRATOR, 6)]
  input.roleCounts = section(Object.fromEntries(input.roles.map(r => [r.id, 1])))
  const result = evaluate(input).findings.find(f => f.id === `role-escalation:${R}`)!
  assert.equal(result.metrics.candidateRoleCount, 12)
  assert.equal(result.targets.length, 13)
  assert.equal(result.targets.some(t => t.kind === "role" && t.id === B), false)
  const managed = role("100000000000000900", P.ADMINISTRATOR, 1, "100000000000000901")
  input.roles = [role(G, P.VIEW_CHANNEL, 0), role(R, P.MANAGE_ROLES, 5), managed]
  assert.equal(evaluate(input).findings.some(f => f.code === "role-escalation"), false)
})

test("channel unknown bits, unsupported topology and missing overwrite evidence never imply completeness", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator()
  const input = evidence()
  input.channels = section({ channels: [
    { id: C, guild_id: G, name: "PRIVATE", type: 0, permission_overwrites: [{ id: G, type: 0, allow: (P.MANAGE_WEBHOOKS | (1n << 100n)).toString(), deny: "0" }] },
    { id: A, guild_id: G, name: "PRIVATE", type: 99, permission_overwrites: [] },
    { id: B, guild_id: G, name: "PRIVATE", type: 2 },
  ], coverage: { httpChannelCount: 3, inScopeChannelCount: 3, excludedChannelCount: 0, hiddenChannelCount: 1, unsupportedChannelCount: 1, gatewayChannelCount: 4 } })
  const result = evaluate(input), check = result.checks.find(c => c.code === "everyone-channel-power")!
  assert.equal(result.findings.find(f => f.code === "everyone-channel-power")?.severity, "high")
  for (const reason of ["unknown-permission-bits", "unsupported-channels", "channel-overwrites-unavailable", "hidden-channels"]) assert.ok(check.reasonCodes.includes(reason as typeof check.reasonCodes[number]), reason)
  assert.equal(result.coverage.complete, false)
})

test("bot evidence combines the connector roles and distinguishes other managed bot roles", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator()
  const input = evidence()
  input.roles = [role(G, P.VIEW_CHANNEL, 0), role(R, P.ADMINISTRATOR, 1), role(A, P.BAN_MEMBERS, 2, "100000000000000901"), role(B, P.ADMINISTRATOR, 3, "100000000000000902")]
  input.bot = section({ roleIds: [R] }); input.roleCounts = section({ [R]: 1 })
  const result = evaluate(input)
  assert.deepEqual(result.findings.find(f => f.code === "this-bot-admin")?.targets, [{ kind: "bot", id: BOT }])
  assert.deepEqual(result.findings.find(f => f.code === "other-bots-admin")?.targets, [{ kind: "bot", id: "100000000000000902" }])
  assert.deepEqual(result.findings.find(f => f.code === "other-bots-power")?.targets, [{ kind: "bot", id: "100000000000000901" }])
  input.bot = section({ roleIds: [R, "100000000000009999"] })
  assert.equal(evaluate(input).checks.find(c => c.code === "this-bot-admin")?.state, "partial")
  input.botId = OWNER
  assert.equal(evaluate(input).checks.find(c => c.code === "this-bot-admin")?.state, "not-applicable")
})

test("onboarding references and future safety/domain enums preserve known findings with qualified coverage", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator()
  const input = evidence(); input.roles = [...input.roles, role(R, P.MENTION_EVERYONE, 1)]
  input.onboarding = section({ enabled: true, roleIds: [R, "100000000000009999"] })
  input.safety = { verificationLevel: 99, explicitContentFilter: 99, mfaLevel: 99, approximateMemberCount: 100 }
  input.webhooks = section([{ id: R, type: 1 }, { id: A, type: 2 }, { id: B, type: 99 }])
  input.automod = section([{ id: C, enabled: true, triggerType: 99 }, { id: R, enabled: false, triggerType: 5 }])
  const result = evaluate(input)
  assert.equal(result.findings.find(f => f.code === "onboarding-power")?.severity, "medium")
  assert.ok(result.checks.find(c => c.code === "onboarding-power")?.reasonCodes.includes("referenced-role-unavailable"))
  assert.deepEqual(result.findings.find(f => f.code === "webhooks")?.targets, [{ kind: "webhook", id: R }])
  assert.ok(result.checks.find(c => c.code === "webhooks")?.reasonCodes.includes("unknown-webhook-type"))
  assert.equal(result.findings.some(f => f.code === "automod-none"), false)
  assert.equal(result.findings.some(f => f.code === "automod-no-mention-limit"), true)
  assert.equal(result.checks.find(c => c.code === "automod-no-mention-limit")?.state, "partial")
  for (const code of ["verification-none", "verification-low", "media-filter-off", "media-filter-partial", "mod-2fa-off"]) assert.equal(result.checks.find(c => c.code === code)?.state, "unavailable")
})

test("fixed output vocabulary, deterministic ordering and frozen evidence have no side effects", async () => {
  const api = await evaluator(), input = evidence()
  input.roles = [...input.roles, role(R, P.MANAGE_ROLES, 10), role(A, P.ADMINISTRATOR, 1)]
  input.roleCounts = section({ [R]: 1, [A]: 10 })
  input.invites = { state: "partial", reasonCodes: ["PRIVATE_PROVIDER_TEXT"], data: [{ reference: "opaque-ref", roleIds: [A], maxAge: 0, maxUses: 0 }] }
  const encoded = JSON.stringify(input)
  function freeze(value: unknown): void { if (value !== null && typeof value === "object") { for (const item of Object.values(value)) freeze(item); Object.freeze(value) } }
  freeze(input)
  const originalFetch = globalThis.fetch; let calls = 0
  globalThis.fetch = (() => { calls++; throw new Error("unexpected network") }) as typeof fetch
  try {
    const result = api.evaluateGuildSecurityAudit(input)
    assert.equal(JSON.stringify(input), encoded)
    assert.deepEqual(result, api.evaluateGuildSecurityAudit({ ...input, roles: [...input.roles].reverse() }))
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_PROVIDER_TEXT/u)
    assert.ok(result.checks.find(c => c.code === "invite-power")?.reasonCodes.includes("invalid-evidence"))
    for (const finding of result.findings) {
      assert.equal(finding.summary, api.GUILD_SECURITY_AUDIT_FINDING_TEXT[finding.code].summary)
      assert.equal(finding.remediation, api.GUILD_SECURITY_AUDIT_FINDING_TEXT[finding.code].remediation)
      assert.ok(Object.keys(finding.metrics).every(key => (api.GUILD_SECURITY_AUDIT_METRIC_KEYS as readonly string[]).includes(key)))
    }
    assert.deepEqual(result.warnings, api.GUILD_SECURITY_AUDIT_WARNINGS)
    assert.equal(calls, 0)
  } finally { globalThis.fetch = originalFetch }
})

export function maximalEvidence(): GuildSecurityAuditEvidence {
  const input = evidence()
  const power = [P.BAN_MEMBERS, P.MANAGE_GUILD, P.KICK_MEMBERS, P.MANAGE_CHANNELS, P.MANAGE_WEBHOOKS, P.MODERATE_MEMBERS, P.MANAGE_MESSAGES, P.MANAGE_THREADS, P.MENTION_EVERYONE, P.MANAGE_EVENTS, P.MANAGE_NICKNAMES, P.MOVE_MEMBERS, P.MUTE_MEMBERS, P.DEAFEN_MEMBERS, P.MANAGE_GUILD_EXPRESSIONS]
  const combinations: bigint[] = []
  for (let a = 0; a < power.length; a++) for (let b = a + 1; b < power.length; b++) for (let c = b + 1; c < power.length; c++) combinations.push(power[a]! | power[b]! | power[c]!)
  const manual = Array.from({ length: 248 }, (_, index) => role((100000000000001000n + BigInt(index)).toString(), P.MANAGE_ROLES | combinations[index]!, index + 1))
  input.roles = [role(G, P.VIEW_CHANNEL | P.SEND_MESSAGES, 0), ...manual, role(B, P.ADMINISTRATOR, 249, BOT)]
  input.roleCounts = section(Object.fromEntries(manual.map(row => [row.id, 1000])))
  input.safety = { verificationLevel: 0, explicitContentFilter: 0, mfaLevel: 0, approximateMemberCount: 1000 }
  input.channels = section({ channels: Array.from({ length: 500 }, (_, index) => ({ id: (100000000000010000n + BigInt(index)).toString(), guild_id: G, name: "PRIVATE_CHANNEL_NAME", type: 0, permission_overwrites: [{ id: G, type: 0, allow: P.MANAGE_WEBHOOKS.toString(), deny: "0" }] })), coverage: { httpChannelCount: 500, inScopeChannelCount: 500, excludedChannelCount: 0, hiddenChannelCount: 0, unsupportedChannelCount: 0, gatewayChannelCount: 500 } })
  input.onboarding = section({ enabled: true, roleIds: manual.map(row => row.id) })
  input.invites = section(Array.from({ length: 1000 }, (_, index) => ({ reference: `iref_hmac_sha256_${index.toString(16).padStart(64, "0")}`, roleIds: [manual[index % manual.length]!.id], maxAge: 0, maxUses: 0 })))
  input.webhooks = section(Array.from({ length: 7500 }, (_, index) => ({ id: (100000000000020000n + BigInt(index)).toString(), type: 1 })))
  input.automod = section(Array.from({ length: 10 }, (_, index) => ({ id: (100000000000030000n + BigInt(index)).toString(), enabled: true, triggerType: 1 })))
  return input
}

test("maximal supported evidence keeps complete finding and target sets without truncation", async () => {
  const { evaluateGuildSecurityAudit: evaluate } = await evaluator(), input = maximalEvidence()
  const result = evaluate(input)
  assert.ok(result.findings.length <= 2 * input.roles.length + 19)
  assert.equal(result.findings.find(f => f.code === "webhooks")?.targets.length, 7500)
  assert.equal(result.findings.find(f => f.code === "invites-permanent")?.targets.length, 1000)
  assert.equal(result.findings.find(f => f.code === "invite-power")?.targets.filter(t => t.kind === "invite").length, 1000)
  assert.equal(result.findings.find(f => f.code === "everyone-channel-power")?.targets.length, 500)
  assert.equal(result.coverage.complete, true)
  const escalation = result.findings.filter(f => f.code === "role-escalation")
  assert.equal(escalation.length, 247)
  assert.equal(escalation.reduce((sum, finding) => sum + finding.metrics.candidateRoleCount!, 0), 248 * 247 / 2)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_CHANNEL_NAME/u)
})
