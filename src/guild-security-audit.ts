import type { DiscordChannel } from "./types.js"
import {
  DISCORD_PERMISSIONS as P,
  DISCORD_PERMISSION_NAMES,
  evaluateGuildMemberPermissions,
  evaluatePrincipalPermissions,
  parseDiscordPermissionBits,
  unknownDiscordPermissionBits,
  type DiscordPermissionName,
} from "./permissions.js"
import { DIRECT_GUILD_CHANNEL_TYPES } from "./guild-channel-evidence.js"

export const GUILD_SECURITY_AUDIT_RULE_VERSION = "guildcontrol.guild-security-audit.v1"
export const GUILD_SECURITY_AUDIT_SEVERITIES = ["high", "medium", "low", "info"] as const
export const GUILD_SECURITY_AUDIT_FINDING_CODES = [
  "everyone-server-power", "everyone-channel-power", "wide-role-power", "admin-roles", "role-escalation", "this-bot-admin", "other-bots-admin", "other-bots-power", "onboarding-power", "invite-power", "invites-permanent", "webhooks", "verification-none", "verification-low", "media-filter-off", "media-filter-partial", "mod-2fa-off", "automod-none", "automod-no-mention-limit",
] as const
export const GUILD_SECURITY_AUDIT_REASON_CODES = [
  "source-unavailable", "request-failed", "invalid-evidence", "permission-unavailable", "permission-missing", "gateway-unavailable", "gateway-drift", "channel-scope-restricted", "hidden-channels", "unsupported-channels", "unknown-permission-bits", "role-holder-count-unavailable", "referenced-role-unavailable", "missing-invite-role-metadata", "missing-invite-lifetime-metadata", "verification-level-unavailable", "explicit-content-filter-unavailable", "mfa-level-unavailable", "approximate-member-count-unavailable", "channel-overwrites-unavailable", "unknown-webhook-type", "unknown-automod-trigger", "count-sum-unrepresentable",
] as const
export const GUILD_SECURITY_AUDIT_METRIC_KEYS = [
  "affectedCount", "roleCount", "holderCount", "holderAssignmentCount", "unknownHolderRoleCount", "approximateMemberCount", "threshold", "candidateRoleCount", "unmeasuredInviteCount", "enabledRuleCount", "incomingWebhookCount", "gainPermissionCount",
] as const
export type GuildSecurityAuditFindingCode = typeof GUILD_SECURITY_AUDIT_FINDING_CODES[number]
export type GuildSecurityAuditSeverity = typeof GUILD_SECURITY_AUDIT_SEVERITIES[number]
export type GuildSecurityAuditReasonCode = typeof GUILD_SECURITY_AUDIT_REASON_CODES[number]
export type GuildSecurityAuditMetricKey = typeof GUILD_SECURITY_AUDIT_METRIC_KEYS[number]

export interface GuildSecurityAuditSection<T> { readonly state: "checked" | "partial" | "unavailable"; readonly reasonCodes: readonly string[]; readonly data: T | null }
export interface GuildSecurityAuditRole { readonly id: string; readonly position: number; readonly permissions: string; readonly managed: boolean; readonly botId: string | null }
export interface GuildSecurityAuditChannelCoverage { readonly httpChannelCount: number; readonly inScopeChannelCount: number; readonly excludedChannelCount: number; readonly hiddenChannelCount: number | null; readonly unsupportedChannelCount: number; readonly gatewayChannelCount: number | null }
export interface GuildSecurityAuditEvidence {
  readonly guildId: string
  readonly ownerId: string
  readonly botId: string
  readonly safety: { readonly membershipScreeningEnabled?: boolean | null; readonly verificationLevel: number | null; readonly explicitContentFilter: number | null; readonly mfaLevel: number | null; readonly approximateMemberCount: number | null }
  readonly roles: readonly GuildSecurityAuditRole[]
  readonly bot: GuildSecurityAuditSection<{ readonly roleIds: readonly string[] }>
  readonly channels: GuildSecurityAuditSection<{ readonly channels: readonly DiscordChannel[]; readonly coverage: GuildSecurityAuditChannelCoverage }>
  readonly roleCounts: GuildSecurityAuditSection<Readonly<Record<string, number>>>
  readonly onboarding: GuildSecurityAuditSection<{ readonly enabled: boolean; readonly roleIds: readonly string[] }>
  readonly invites: GuildSecurityAuditSection<readonly { readonly reference: string; readonly roleIds: readonly string[] | null; readonly maxAge: number | null; readonly maxUses: number | null }[]>
  readonly webhooks: GuildSecurityAuditSection<readonly { readonly id: string; readonly type: number }[]>
  readonly automod: GuildSecurityAuditSection<readonly { readonly id: string; readonly enabled: boolean; readonly triggerType: number }[]>
}
export type GuildSecurityAuditTarget = { readonly kind: "role" | "channel" | "bot" | "webhook"; readonly id: string } | { readonly kind: "invite"; readonly reference: string }
export interface GuildSecurityAuditFinding { readonly id: string; readonly code: GuildSecurityAuditFindingCode; readonly severity: GuildSecurityAuditSeverity; readonly summary: string; readonly remediation: string; readonly permissionNames: readonly DiscordPermissionName[]; readonly targets: readonly GuildSecurityAuditTarget[]; readonly metrics: Readonly<Partial<Record<GuildSecurityAuditMetricKey, number>>> }
export interface GuildSecurityAuditCheck { readonly code: GuildSecurityAuditFindingCode; readonly state: "checked" | "partial" | "unavailable" | "not-applicable"; readonly reasonCodes: readonly GuildSecurityAuditReasonCode[] }
export const GUILD_SETUP_GUIDANCE = {
  rules: {
    item: "rules-screening", state: "manual-check",
    why: "When screening is enabled, new members must accept the rules before participating.",
    settingsLocation: "Server Settings > Safety Setup > DM and Spam Protection",
    auditVerification: "The guild feature flag reports whether membership screening is enabled. Review the agreement text and acceptance prompt in Discord.",
  },
  guide: {
    item: "server-guide", state: "manual-check",
    why: "The welcome sign, tasks, and resource pages help new members find their way.",
    settingsLocation: "Server Settings > Onboarding > Server Guide",
    auditVerification: "The optional onboarding read reports onboarding status. Preview the published guide and its contents in Discord.",
  },
  mfa: {
    item: "moderator-2fa",
    why: "Requiring two-factor authentication protects administrative actions.",
    settingsLocation: "Server Settings > Safety Setup (server owner)",
    auditVerification: "Rerun the audit to verify the guild's MFA requirement. Individual accounts' enrollment is private.",
  },
} as const

function guildSetupReview(evidence: GuildSecurityAuditEvidence) {
  const level = evidence.safety.mfaLevel
  const state = level === 1 ? "enabled" : level === 0 ? "disabled" : "unknown"
  return [
    { ...GUILD_SETUP_GUIDANCE.rules, membershipScreeningEnabled: evidence.safety.membershipScreeningEnabled ?? null },
    { ...GUILD_SETUP_GUIDANCE.guide, onboardingEnabled: evidence.onboarding.state === "unavailable" ? null : evidence.onboarding.data?.enabled ?? null },
    { ...GUILD_SETUP_GUIDANCE.mfa, state },
  ] as const
}

export interface GuildSecurityAuditEvaluation {
  readonly setupReview: ReturnType<typeof guildSetupReview>
  readonly ruleVersion: typeof GUILD_SECURITY_AUDIT_RULE_VERSION
  readonly findings: readonly GuildSecurityAuditFinding[]
  readonly findingCounts: Readonly<Record<GuildSecurityAuditSeverity, number>>
  readonly checks: readonly GuildSecurityAuditCheck[]
  readonly coverage: { readonly complete: boolean; readonly checked: number; readonly partial: number; readonly unavailable: number; readonly notApplicable: number; readonly channels: GuildSecurityAuditChannelCoverage | null }
  readonly warnings: readonly string[]
}

export const GUILD_SECURITY_AUDIT_FINDING_TEXT = Object.freeze({
  "everyone-server-power": { summary: "Everyone has privileged guild permissions.", remediation: "Review the everyone role and move unnecessary powers to limited staff roles." },
  "everyone-channel-power": { summary: "Everyone receives additional privileged channel permissions.", remediation: "Review the listed channels' everyone overwrites and remove unnecessary allows." },
  "wide-role-power": { summary: "A privileged role meets the broad-distribution heuristic.", remediation: "Review the role's permissions and the scope of its distribution." },
  "admin-roles": { summary: "Nonmanaged roles grant Administrator authority.", remediation: "Review whether each administrator role is needed and appropriately limited." },
  "role-escalation": { summary: "A Manage Roles hierarchy exposure may add authority from lower roles.", remediation: "Review the role order and Manage Roles permissions; this is not proof of exploitability." },
  "this-bot-admin": { summary: "The connector bot has Administrator authority.", remediation: "Review whether the connector can use narrower permissions." },
  "other-bots-admin": { summary: "Other bot-managed roles grant Administrator authority.", remediation: "Review those bot-managed roles and each bot's full authority separately." },
  "other-bots-power": { summary: "Other bot-managed roles grant significant moderation authority.", remediation: "Review whether those bot-managed permissions remain necessary." },
  "onboarding-power": { summary: "Enabled onboarding offers privileged roles.", remediation: "Review the offered roles and onboarding grants; eligibility is not established here." },
  "invite-power": { summary: "Invites report potential grants of privileged roles.", remediation: "Review the opaque invite references and role authority through separately reviewed workflows." },
  "invites-permanent": { summary: "Invites explicitly report no lifetime or use limit.", remediation: "Review whether these reusable invites remain necessary." },
  "webhooks": { summary: "Incoming webhooks are present.", remediation: "Review whether the listed incoming webhooks remain needed; treat their URLs as credentials." },
  "verification-none": { summary: "The reported guild verification level is None.", remediation: "Review the guild verification setting in the context of its membership policy." },
  "verification-low": { summary: "The reported guild verification level is Low.", remediation: "Review whether a stronger verification setting is appropriate." },
  "media-filter-off": { summary: "The reported explicit media filter is disabled.", remediation: "Review the guild media-filter setting; this audit does not inspect content." },
  "media-filter-partial": { summary: "The reported media filter excludes members with roles.", remediation: "Review whether the all-members media-filter setting is appropriate." },
  "mod-2fa-off": { summary: "Moderator MFA is disabled while nonmanaged moderator roles exist.", remediation: "Ask the guild owner to review moderator MFA requirements." },
  "automod-none": { summary: "No enabled AutoMod rules were reported.", remediation: "Review AutoMod rules and their actual policy coverage." },
  "automod-no-mention-limit": { summary: "No enabled mention-spam AutoMod trigger was reported.", remediation: "Review mention-spam rules, actions and exemptions; rule presence is not effectiveness." },
} satisfies Record<GuildSecurityAuditFindingCode, { summary: string; remediation: string }>)
for (const text of Object.values(GUILD_SECURITY_AUDIT_FINDING_TEXT)) Object.freeze(text)
export const GUILD_SECURITY_AUDIT_WARNINGS = Object.freeze([
  "This is a bounded heuristic review, not a secure-server verdict or proof of exploitability.",
  "Evidence collected across reads does not establish an atomic snapshot.",
  "When available, role distribution uses an approximate guild member total.",
  "Administrator holder sums count role assignments and can count one member more than once.",
  "Other-bot findings describe bot-managed roles, not each bot's complete effective authority.",
  "Potential onboarding and invite grants do not prove acceptance eligibility.",
  "AutoMod rule presence does not prove policy coverage or effectiveness.",
  "Only known permissions and supported in-scope direct channels are modeled; member combinations and thread access are not audited.",
])

const POWER = P.ADMINISTRATOR | P.MANAGE_GUILD | P.MANAGE_ROLES | P.MANAGE_CHANNELS | P.MANAGE_WEBHOOKS | P.BAN_MEMBERS | P.KICK_MEMBERS | P.MODERATE_MEMBERS | P.MANAGE_MESSAGES | P.MANAGE_THREADS | P.MANAGE_GUILD_EXPRESSIONS | P.MANAGE_EVENTS | P.MENTION_EVERYONE | P.MANAGE_NICKNAMES | P.MUTE_MEMBERS | P.DEAFEN_MEMBERS | P.MOVE_MEMBERS
const SEVERE = P.ADMINISTRATOR | P.MANAGE_GUILD | P.MANAGE_ROLES | P.MANAGE_CHANNELS | P.MANAGE_WEBHOOKS | P.BAN_MEMBERS | P.KICK_MEMBERS | P.MODERATE_MEMBERS
const MODERATOR = SEVERE | P.MANAGE_MESSAGES | P.MANAGE_THREADS | P.MANAGE_NICKNAMES
const CHANNEL_POWER = P.MANAGE_CHANNELS | P.MANAGE_ROLES | P.MANAGE_WEBHOOKS | P.MANAGE_MESSAGES | P.MANAGE_THREADS | P.MANAGE_EVENTS | P.MENTION_EVERYONE | P.MUTE_MEMBERS | P.DEAFEN_MEMBERS | P.MOVE_MEMBERS
const CHANNEL_SEVERE = P.MANAGE_ROLES | P.MANAGE_CHANNELS | P.MANAGE_WEBHOOKS
const ROLE_CODES: readonly GuildSecurityAuditFindingCode[] = ["everyone-server-power", "everyone-channel-power", "wide-role-power", "admin-roles", "role-escalation", "this-bot-admin", "other-bots-admin", "other-bots-power", "onboarding-power", "invite-power", "mod-2fa-off"]
const REASONS: ReadonlySet<string> = new Set(GUILD_SECURITY_AUDIT_REASON_CODES)
const AUTOMOD_TYPES: ReadonlySet<number> = new Set([1, 3, 4, 5, 6])
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER)
function compareText(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function names(bits: bigint): DiscordPermissionName[] { return DISCORD_PERMISSION_NAMES.filter(name => (bits & P[name]) !== 0n) }
function targetKey(target: GuildSecurityAuditTarget): string { return `${target.kind}:${target.kind === "invite" ? target.reference : target.id}` }
function lower(candidate: GuildSecurityAuditRole, actor: GuildSecurityAuditRole): boolean { return candidate.position < actor.position || candidate.position === actor.position && BigInt(candidate.id) > BigInt(actor.id) }

export function evaluateGuildSecurityAudit(evidence: GuildSecurityAuditEvidence): GuildSecurityAuditEvaluation {
  const findings: GuildSecurityAuditFinding[] = []
  const checks = new Map(GUILD_SECURITY_AUDIT_FINDING_CODES.map(code => [code, { code, state: "checked" as GuildSecurityAuditCheck["state"], reasons: new Set<GuildSecurityAuditReasonCode>() }]))
  function mark(code: GuildSecurityAuditFindingCode, state: GuildSecurityAuditCheck["state"], reasons: readonly string[] = []): void {
    const check = checks.get(code)!
    if (state === "unavailable" || check.state !== "unavailable" && (state === "partial" || check.state === "checked")) check.state = state
    for (const reason of reasons) check.reasons.add(REASONS.has(reason) ? reason as GuildSecurityAuditReasonCode : "invalid-evidence")
    if (reasons.some(reason => !REASONS.has(reason)) && check.state === "checked") check.state = "partial"
  }
  function read<T>(section: GuildSecurityAuditSection<T>, codes: readonly GuildSecurityAuditFindingCode[]): T | null {
    const missing = section.state === "unavailable" || section.data === null
    for (const code of codes) mark(code, missing ? "unavailable" : section.state, section.reasonCodes.length ? section.reasonCodes : missing ? ["source-unavailable"] : [])
    return missing ? null : section.data
  }
  function add(code: GuildSecurityAuditFindingCode, severity: GuildSecurityAuditSeverity, bits = 0n, targets: readonly GuildSecurityAuditTarget[] = [], metrics: GuildSecurityAuditFinding["metrics"] = {}, suffix?: string): void {
    const unique = [...new Map(targets.map(target => [targetKey(target), target])).values()].sort((a, b) => compareText(targetKey(a), targetKey(b)))
    findings.push({ id: suffix === undefined ? code : `${code}:${suffix}`, code, severity, ...GUILD_SECURITY_AUDIT_FINDING_TEXT[code], permissionNames: names(bits), targets: unique, metrics: { ...metrics } })
  }
  const roles = [...evidence.roles].sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1)
  const roleById = new Map(roles.map(role => [role.id, role]))
  const bits = new Map(roles.map(role => [role.id, parseDiscordPermissionBits(role.permissions)]))
  const everyone = bits.get(evidence.guildId)!
  const manual = roles.filter(role => role.id !== evidence.guildId && !role.managed)
  const roleTarget = (role: GuildSecurityAuditRole): GuildSecurityAuditTarget => ({ kind: "role", id: role.id })
  const total = Number.isSafeInteger(evidence.safety.approximateMemberCount) && (evidence.safety.approximateMemberCount as number) >= 0 ? evidence.safety.approximateMemberCount : null
  const counts = evidence.roleCounts.state === "unavailable" ? null : evidence.roleCounts.data
  const count = (id: string): number | null => counts && Object.hasOwn(counts, id) ? counts[id]! : null
  const privileged = everyone & POWER
  if (privileged) add("everyone-server-power", privileged & SEVERE ? "high" : "medium", privileged, [{ kind: "role", id: evidence.guildId }], total === null ? {} : { approximateMemberCount: total })

  const channels = read(evidence.channels, ["everyone-channel-power"])
  if ((everyone & P.ADMINISTRATOR) !== 0n) mark("everyone-channel-power", "not-applicable")
  else if (channels) {
    const coverage = channels.coverage
    if (coverage.gatewayChannelCount === null) mark("everyone-channel-power", "partial", ["gateway-unavailable"])
    if (coverage.hiddenChannelCount === null || coverage.hiddenChannelCount > 0) mark("everyone-channel-power", "partial", ["hidden-channels"])
    if (coverage.excludedChannelCount > 0) mark("everyone-channel-power", "partial", ["channel-scope-restricted"])
    if (coverage.unsupportedChannelCount > 0) mark("everyone-channel-power", "partial", ["unsupported-channels"])
    let extra = 0n
    const targets: GuildSecurityAuditTarget[] = []
    const compilerRoles = roles.map(role => ({ id: role.id, position: role.position, permissions: role.permissions, managed: role.managed, name: role.id }))
    for (const channel of channels.channels) {
      if (channel.type === 4) continue
      if (!DIRECT_GUILD_CHANNEL_TYPES.has(channel.type)) { mark("everyone-channel-power", "partial", ["unsupported-channels"]); continue }
      if (!Array.isArray(channel.permission_overwrites)) { mark("everyone-channel-power", "partial", ["channel-overwrites-unavailable"]); continue }
      const result = evaluatePrincipalPermissions({ guildId: evidence.guildId, guildOwnerId: evidence.ownerId, subject: { kind: "role", id: evidence.guildId }, roles: compilerRoles, channel, permissionChannel: channel, requestedPermissions: names(CHANNEL_POWER) })
      if (result.unknownPermissionBits !== "0") mark("everyone-channel-power", "partial", ["unknown-permission-bits"])
      if (result.confidence !== "complete") mark("everyone-channel-power", "partial", ["permission-unavailable"])
      const ineffective = result.ineffectivePermissions.reduce((value, permission) => value | P[permission], 0n)
      const gained = parseDiscordPermissionBits(result.effectivePermissions) & ~ineffective & CHANNEL_POWER & ~everyone
      if (gained) { extra |= gained; targets.push({ kind: "channel", id: channel.id }) }
    }
    if (extra) add("everyone-channel-power", extra & CHANNEL_SEVERE ? "high" : "medium", extra, targets, { affectedCount: targets.length })
  }

  const wideCounts = read(evidence.roleCounts, ["wide-role-power"])
  if (total === null) mark("wide-role-power", "unavailable", ["approximate-member-count-unavailable"])
  else if (wideCounts) {
    const threshold = Math.max(10, Math.ceil(total / 4))
    for (const role of manual) {
      const power = bits.get(role.id)! & POWER
      if (!power) continue
      const holders = count(role.id)
      if (holders === null) { mark("wide-role-power", "partial", ["role-holder-count-unavailable"]); continue }
      if (holders >= threshold) add("wide-role-power", power & SEVERE ? "high" : "medium", power, [roleTarget(role)], { holderCount: holders, approximateMemberCount: total, threshold }, role.id)
    }
  }
  const admins = manual.filter(role => (bits.get(role.id)! & P.ADMINISTRATOR) !== 0n)
  if (admins.length) {
    let sum = 0n, unknown = 0
    for (const role of admins) { const holders = count(role.id); if (holders === null) unknown++; else sum += BigInt(holders) }
    if (unknown || evidence.roleCounts.state !== "checked") mark("admin-roles", "partial", [...evidence.roleCounts.reasonCodes, "role-holder-count-unavailable"])
    if (total === null) mark("admin-roles", "partial", ["approximate-member-count-unavailable"])
    if (sum > MAX_SAFE) mark("admin-roles", "partial", ["count-sum-unrepresentable"])
    add("admin-roles", total !== null && sum > 5n && sum * 10n > BigInt(total) ? "medium" : "info", P.ADMINISTRATOR, admins.map(roleTarget), { roleCount: admins.length, unknownHolderRoleCount: unknown, ...(sum <= MAX_SAFE ? { holderAssignmentCount: Number(sum) } : {}), ...(total === null ? {} : { approximateMemberCount: total }) })
  }
  for (const role of manual) {
    const baseline = everyone | bits.get(role.id)!
    if (!(baseline & P.MANAGE_ROLES) || baseline & P.ADMINISTRATOR) continue
    const stronger = manual.filter(candidate => lower(candidate, role) && (bits.get(candidate.id)! & POWER & ~baseline) !== 0n)
    if (!stronger.length) continue
    const gain = stronger.reduce((value, candidate) => value | (bits.get(candidate.id)! & POWER & ~baseline), 0n)
    const holders = count(role.id)
    if (holders === null || evidence.roleCounts.state !== "checked") mark("role-escalation", "partial", [...evidence.roleCounts.reasonCodes, "role-holder-count-unavailable"])
    add("role-escalation", holders === 0 ? "low" : gain & P.ADMINISTRATOR ? "high" : "medium", gain, [roleTarget(role), ...stronger.map(roleTarget)], { candidateRoleCount: stronger.length, gainPermissionCount: names(gain).length, ...(holders === null ? {} : { holderCount: holders }) }, role.id)
  }

  const bot = read(evidence.bot, ["this-bot-admin"])
  if (evidence.botId === evidence.ownerId) mark("this-bot-admin", "not-applicable")
  else if (bot) {
    const result = evaluateGuildMemberPermissions({ guildId: evidence.guildId, roles, member: { roles: [...bot.roleIds] } })
    if (!result.complete) mark("this-bot-admin", "partial", ["permission-unavailable"])
    if (parseDiscordPermissionBits(result.effectivePermissions) & P.ADMINISTRATOR) add("this-bot-admin", "low", P.ADMINISTRATOR, [{ kind: "bot", id: evidence.botId }])
  }
  const otherBots = roles.filter(role => role.managed && role.botId !== null && role.botId !== evidence.botId)
  const botAdmins = otherBots.filter(role => (bits.get(role.id)! & P.ADMINISTRATOR) !== 0n)
  if (botAdmins.length) add("other-bots-admin", "medium", P.ADMINISTRATOR, botAdmins.map(role => ({ kind: "bot", id: role.botId! })), { roleCount: botAdmins.length })
  const botPowers = otherBots.filter(role => !(bits.get(role.id)! & P.ADMINISTRATOR) && (bits.get(role.id)! & SEVERE) !== 0n)
  if (botPowers.length) add("other-bots-power", "info", botPowers.reduce((value, role) => value | (bits.get(role.id)! & POWER), 0n), botPowers.map(role => ({ kind: "bot", id: role.botId! })), { roleCount: botPowers.length })

  const onboarding = read(evidence.onboarding, ["onboarding-power"])
  if (onboarding && !onboarding.enabled) mark("onboarding-power", "not-applicable")
  else if (onboarding) {
    if (onboarding.roleIds.some(id => !roleById.has(id))) mark("onboarding-power", "partial", ["referenced-role-unavailable"])
    const risky = manual.filter(role => onboarding.roleIds.includes(role.id) && (bits.get(role.id)! & POWER) !== 0n)
    const power = risky.reduce((value, role) => value | (bits.get(role.id)! & POWER), 0n)
    if (power) add("onboarding-power", power & SEVERE ? "high" : "medium", power, risky.map(roleTarget), { roleCount: risky.length })
  }
  const invites = read(evidence.invites, ["invite-power", "invites-permanent"])
  if (invites) {
    let power = 0n, unmeasuredRoles = 0, unmeasuredLifetime = 0, riskyCount = 0
    const targets: GuildSecurityAuditTarget[] = [], permanent: GuildSecurityAuditTarget[] = []
    for (const invite of invites) {
      if (invite.roleIds === null) unmeasuredRoles++
      else {
        if (invite.roleIds.some(id => !roleById.has(id))) mark("invite-power", "partial", ["referenced-role-unavailable"])
        const risky = invite.roleIds.map(id => roleById.get(id)).filter((role): role is GuildSecurityAuditRole => Boolean(role && (bits.get(role.id)! & POWER)))
        if (risky.length) { riskyCount++; targets.push({ kind: "invite", reference: invite.reference }, ...risky.map(roleTarget)); power |= risky.reduce((value, role) => value | (bits.get(role.id)! & POWER), 0n) }
      }
      if (invite.maxAge === null || invite.maxUses === null) unmeasuredLifetime++
      else if (invite.maxAge === 0 && invite.maxUses === 0) permanent.push({ kind: "invite", reference: invite.reference })
    }
    if (unmeasuredRoles) mark("invite-power", "partial", ["missing-invite-role-metadata"])
    if (unmeasuredLifetime) mark("invites-permanent", "partial", ["missing-invite-lifetime-metadata"])
    if (riskyCount) add("invite-power", "high", power, targets, { affectedCount: riskyCount, unmeasuredInviteCount: unmeasuredRoles })
    if (permanent.length) add("invites-permanent", "info", 0n, permanent, { affectedCount: permanent.length, unmeasuredInviteCount: unmeasuredLifetime })
  }
  const webhooks = read(evidence.webhooks, ["webhooks"])
  if (webhooks) {
    if (webhooks.some(webhook => ![1, 2, 3].includes(webhook.type))) mark("webhooks", "partial", ["unknown-webhook-type"])
    const incoming = webhooks.filter(webhook => webhook.type === 1)
    if (incoming.length) add("webhooks", "info", 0n, incoming.map(webhook => ({ kind: "webhook", id: webhook.id })), { incomingWebhookCount: incoming.length })
  }

  const verification = evidence.safety.verificationLevel
  if (verification === null || ![0, 1, 2, 3, 4].includes(verification)) for (const code of ["verification-none", "verification-low"] as const) mark(code, "unavailable", ["verification-level-unavailable"])
  else if (verification === 0) add("verification-none", "medium")
  else if (verification === 1) add("verification-low", "low")
  const filter = evidence.safety.explicitContentFilter
  if (filter === null || ![0, 1, 2].includes(filter)) for (const code of ["media-filter-off", "media-filter-partial"] as const) mark(code, "unavailable", ["explicit-content-filter-unavailable"])
  else if (filter === 0) add("media-filter-off", "medium")
  else if (filter === 1) add("media-filter-partial", "low")
  const mfa = evidence.safety.mfaLevel
  if (mfa === null || ![0, 1].includes(mfa)) mark("mod-2fa-off", "unavailable", ["mfa-level-unavailable"])
  else if (mfa === 0) {
    const moderators = manual.filter(role => (bits.get(role.id)! & MODERATOR) !== 0n)
    if (moderators.length) add("mod-2fa-off", "medium", moderators.reduce((value, role) => value | (bits.get(role.id)! & MODERATOR), 0n), moderators.map(roleTarget), { roleCount: moderators.length })
  }
  const automod = read(evidence.automod, ["automod-none", "automod-no-mention-limit"])
  if (automod) {
    const enabled = automod.filter(rule => rule.enabled)
    if (automod.some(rule => !AUTOMOD_TYPES.has(rule.triggerType))) mark("automod-no-mention-limit", "partial", ["unknown-automod-trigger"])
    if (!enabled.length) add("automod-none", "low", 0n, [], { enabledRuleCount: 0 })
    else if (!enabled.some(rule => rule.triggerType === 5)) add("automod-no-mention-limit", "low", 0n, [], { enabledRuleCount: enabled.length })
  }
  if ([...bits.values()].some(value => unknownDiscordPermissionBits(value) !== 0n)) for (const code of ROLE_CODES) if (checks.get(code)!.state !== "not-applicable") mark(code, "partial", ["unknown-permission-bits"])
  findings.sort((a, b) => GUILD_SECURITY_AUDIT_SEVERITIES.indexOf(a.severity) - GUILD_SECURITY_AUDIT_SEVERITIES.indexOf(b.severity) || GUILD_SECURITY_AUDIT_FINDING_CODES.indexOf(a.code) - GUILD_SECURITY_AUDIT_FINDING_CODES.indexOf(b.code) || compareText(a.id, b.id))
  const findingCounts = { high: 0, medium: 0, low: 0, info: 0 }
  for (const finding of findings) findingCounts[finding.severity]++
  const projected = [...checks.values()].map(check => ({ code: check.code, state: check.state, reasonCodes: [...check.reasons].sort() }))
  return {
    ruleVersion: GUILD_SECURITY_AUDIT_RULE_VERSION, findings, findingCounts, checks: projected, setupReview: guildSetupReview(evidence),
    coverage: { complete: projected.every(check => check.state === "checked" || check.state === "not-applicable"), checked: projected.filter(check => check.state === "checked").length, partial: projected.filter(check => check.state === "partial").length, unavailable: projected.filter(check => check.state === "unavailable").length, notApplicable: projected.filter(check => check.state === "not-applicable").length, channels: evidence.channels.data ? { ...evidence.channels.data.coverage } : null },
    warnings: GUILD_SECURITY_AUDIT_WARNINGS,
  }
}
