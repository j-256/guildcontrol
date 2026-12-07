import { types as utilTypes } from "node:util"
import { z } from "./lazy-z.js"
import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, INVITE_REFERENCE_PATTERN, SCHEMA_VERSION } from "./constants.js"
import { DISCORD_PERMISSION_NAMES } from "./permissions.js"
import { GUILD_SETUP_GUIDANCE, GUILD_SECURITY_AUDIT_FINDING_CODES, GUILD_SECURITY_AUDIT_FINDING_TEXT, GUILD_SECURITY_AUDIT_METRIC_KEYS, GUILD_SECURITY_AUDIT_REASON_CODES, GUILD_SECURITY_AUDIT_RULE_VERSION, GUILD_SECURITY_AUDIT_SEVERITIES, GUILD_SECURITY_AUDIT_WARNINGS } from "./guild-security-audit.js"
import type { GuildSecurityAuditResult } from "./guild-security-audit-service.js"

const CAPTURE_LIMITS = Object.freeze({ depth: 16, nodes: 500_000, array: 10_000, properties: 128, string: 2_048 })
const id = z.string().regex(/^[1-9][0-9]{0,19}$/u).refine(value => BigInt(value) <= DISCORD_SNOWFLAKE_MAX)
const integer = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const code = z.enum(GUILD_SECURITY_AUDIT_FINDING_CODES)
const reason = z.enum(GUILD_SECURITY_AUDIT_REASON_CODES)
const reasons = z.array(reason).max(GUILD_SECURITY_AUDIT_REASON_CODES.length).refine(values => new Set(values).size === values.length)
const state = z.enum(["checked", "partial", "unavailable", "not-applicable"])
const channelCoverage = z.strictObject({ httpChannelCount: integer, inScopeChannelCount: integer, excludedChannelCount: integer, hiddenChannelCount: integer.nullable(), unsupportedChannelCount: integer, gatewayChannelCount: integer.nullable() })
const target = z.union([
  z.strictObject({ kind: z.enum(["role", "channel", "bot", "webhook"]), id }),
  z.strictObject({ kind: z.literal("invite"), reference: z.string().regex(INVITE_REFERENCE_PATTERN) }),
])
const finding = z.strictObject({
  id: z.string().max(128), code, severity: z.enum(GUILD_SECURITY_AUDIT_SEVERITIES),
  summary: z.string().max(CAPTURE_LIMITS.string), remediation: z.string().max(CAPTURE_LIMITS.string),
  permissionNames: z.array(z.enum(DISCORD_PERMISSION_NAMES)).max(DISCORD_PERMISSION_NAMES.length).refine(values => new Set(values).size === values.length),
  targets: z.array(target).max(DISCORD_LIMITS.guildWebhooks),
  metrics: z.record(z.string().refine(key => (GUILD_SECURITY_AUDIT_METRIC_KEYS as readonly string[]).includes(key)), integer),
}).refine(value => {
  const text = GUILD_SECURITY_AUDIT_FINDING_TEXT[value.code]
  return value.summary === text.summary && value.remediation === text.remediation
    && (value.id === value.code || ((value.code === "wide-role-power" || value.code === "role-escalation") && value.id.startsWith(`${value.code}:`) && id.safeParse(value.id.slice(value.code.length + 1)).success))
})

function guidance<T extends { item: string; why: string; settingsLocation: string; auditVerification: string }>(entry: T) {
  return { item: z.literal(entry.item), why: z.literal(entry.why), settingsLocation: z.literal(entry.settingsLocation), auditVerification: z.literal(entry.auditVerification) }
}
const setupReview = z.tuple([
  z.strictObject({ ...guidance(GUILD_SETUP_GUIDANCE.rules), state: z.literal("manual-check"), membershipScreeningEnabled: z.boolean().nullable() }),
  z.strictObject({ ...guidance(GUILD_SETUP_GUIDANCE.guide), state: z.literal("manual-check"), onboardingEnabled: z.boolean().nullable() }),
  z.strictObject({ ...guidance(GUILD_SETUP_GUIDANCE.mfa), state: z.enum(["enabled", "disabled", "unknown"]) }),
])

export const guildSecurityAuditMcpInputSchema = z.strictObject({ guildId: id.describe("Exact Discord server ID as a decimal string. The guild must be in scope for this operation.") })
export const guildSecurityAuditMcpOutputSchema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION), status: z.literal("ok"), applicationId: id, botId: id, guildId: id,
  ruleVersion: z.literal(GUILD_SECURITY_AUDIT_RULE_VERSION), setupReview,
  findings: z.array(finding).max(DISCORD_LIMITS.guildRoles * 2 + GUILD_SECURITY_AUDIT_FINDING_CODES.length),
  findingCounts: z.strictObject({ high: integer, medium: integer, low: integer, info: integer }),
  checks: z.array(z.strictObject({ code, state, reasonCodes: reasons })).length(GUILD_SECURITY_AUDIT_FINDING_CODES.length),
  coverage: z.strictObject({ complete: z.boolean(), checked: integer, partial: integer, unavailable: integer, notApplicable: integer, channels: channelCoverage.nullable() }),
  warnings: z.array(z.string().refine(value => (GUILD_SECURITY_AUDIT_WARNINGS as readonly string[]).includes(value))).length(GUILD_SECURITY_AUDIT_WARNINGS.length).refine(values => values.every((value, index) => value === GUILD_SECURITY_AUDIT_WARNINGS[index])),
}).refine(value => {
  if (new Set(value.checks.map(check => check.code)).size !== GUILD_SECURITY_AUDIT_FINDING_CODES.length || new Set(value.findings.map(row => row.id)).size !== value.findings.length) return false
  const mfa = value.setupReview[2].state
  const missingMfa = value.checks.find(check => check.code === "mod-2fa-off")?.reasonCodes.includes("mfa-level-unavailable")
  if ((mfa === "unknown") !== missingMfa || (mfa !== "disabled" && value.findings.some(row => row.code === "mod-2fa-off"))) return false
  for (const severity of GUILD_SECURITY_AUDIT_SEVERITIES) if (value.findingCounts[severity] !== value.findings.filter(row => row.severity === severity).length) return false
  const counts = { checked: "checked", partial: "partial", unavailable: "unavailable", notApplicable: "not-applicable" } as const
  for (const [key, checkState] of Object.entries(counts)) if (value.coverage[key as keyof typeof counts] !== value.checks.filter(check => check.state === checkState).length) return false
  return value.coverage.complete === (value.coverage.partial === 0 && value.coverage.unavailable === 0)
})

function invalid(): never { throw new Error("Discord guild security audit output is invalid or unavailable") }

function capture(value: unknown): unknown {
  let remaining = CAPTURE_LIMITS.nodes
  const ancestors = new WeakSet<object>()
  function visit(item: unknown, depth: number): unknown {
    if (--remaining < 0 || depth > CAPTURE_LIMITS.depth) invalid()
    if (item === null || typeof item === "boolean") return item
    if (typeof item === "number") { if (!Number.isSafeInteger(item) || item < 0) invalid(); return item }
    if (typeof item === "string") { if (item.length > CAPTURE_LIMITS.string) invalid(); return item }
    if (typeof item !== "object" || utilTypes.isProxy(item) || ancestors.has(item)) invalid()
    const array = Array.isArray(item)
    const prototype = Object.getPrototypeOf(item)
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) invalid()
    ancestors.add(item)
    const descriptors = Object.getOwnPropertyDescriptors(item)
    if (Reflect.ownKeys(descriptors).some(key => typeof key !== "string")) invalid()
    const keys = Object.keys(descriptors)
    if (array) {
      const length = descriptors.length?.value as unknown
      if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0 || length > CAPTURE_LIMITS.array || keys.length !== length + 1) invalid()
      const result: unknown[] = []
      for (let index = 0; index < length; index++) {
        const descriptor = descriptors[String(index)]
        if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) invalid()
        result.push(visit(descriptor.value, depth + 1))
      }
      ancestors.delete(item)
      return result
    }
    if (keys.length > CAPTURE_LIMITS.properties) invalid()
    const result = Object.create(null) as Record<string, unknown>
    for (const key of keys) {
      const descriptor = descriptors[key]!
      if (key.length > CAPTURE_LIMITS.properties || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) invalid()
      result[key] = visit(descriptor.value, depth + 1)
    }
    ancestors.delete(item)
    return result
  }
  return visit(value, 0)
}

export function captureGuildSecurityAuditMcpResult(value: unknown, expected: { applicationId: string; botId: string; guildId: string }): GuildSecurityAuditResult {
  try {
    const pins = z.strictObject({ applicationId: id, botId: id, guildId: id }).parse(capture(expected))
    const result = guildSecurityAuditMcpOutputSchema.parse(capture(value))
    if (result.applicationId !== pins.applicationId || result.botId !== pins.botId || result.guildId !== pins.guildId) invalid()
    return result as GuildSecurityAuditResult
  } catch { return invalid() }
}
