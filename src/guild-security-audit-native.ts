import { types as utilTypes } from "node:util"
import { DISCORD_SNOWFLAKE_MAX, INVITE_LIMITS } from "./constants.js"
import { parseStrictConfigJson } from "./config-document.js"
import { captureInviteTargetAuditValue } from "./invite-target-audit.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import type { RequestOptions } from "./types.js"

export const GUILD_SECURITY_AUDIT_NATIVE_LIMITS = Object.freeze({ guildResponseBytes: 262_144, inviteResponseBytes: 8_388_608, invites: INVITE_LIMITS.inventory, roles: INVITE_LIMITS.roleIds })
export interface GuildSecurityEvidence {
  readonly id: string
  readonly ownerId: string
  readonly verificationLevel: number | null
  readonly explicitContentFilter: number | null
  readonly membershipScreeningEnabled?: boolean
  readonly mfaLevel: number | null
  readonly approximateMemberCount: number | null
}
export interface GuildSecurityInviteEvidence {
  readonly code: string
  readonly channelId: string | null
  readonly roleIds: readonly string[] | null
  readonly maxAge: number | null
  readonly maxUses: number | null
}
const MISSING = Symbol("missing-security-evidence")
const ABORTED = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
type Data = Record<string, unknown>
function fail(): never { throw new Error("Discord guild security evidence is invalid or unavailable") }
export function canonicalGuildSecurityAuditId(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail()
  return value
}
export function parseGuildSecurityAuditNativeJson(value: unknown): unknown {
  try {
    if (typeof value !== "string") fail()
    return parseStrictConfigJson(value.endsWith("\n") ? value : `${value}\n`)
  } catch { fail() }
}
function selected(record: Data, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key)
  if (!descriptor) { if (key in record) fail(); return MISSING }
  if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail()
  return descriptor.value
}
function record(value: unknown): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  return value as Data
}
function scalar(record: Data, key: string): number | null {
  const value = selected(record, key)
  if (value === MISSING) return null
  if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0) || value < 0) fail()
  return value
}
function assertGuildIdentity(data: Data, guildId: string): void {
  const scalar = selected(data, "guild_id"), expanded = selected(data, "guild")
  if (scalar !== MISSING && canonicalGuildSecurityAuditId(scalar) !== guildId) fail()
  if (expanded !== MISSING && canonicalGuildSecurityAuditId(selected(record(expanded), "id")) !== guildId) fail()
}
function code(value: unknown): string {
  if (typeof value !== "string" || value.length < 1 || value.length > INVITE_LIMITS.codeCharacters || value === "." || value === ".." || /[\u0000-\u001f\u007f]/u.test(value)) fail()
  try { encodeURIComponent(value) } catch { fail() }
  return value
}
export function captureGuildSecurityAuditRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  try {
    if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail()
    // The common capture admits plain/null prototypes before traversing native signal state
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null || Object.getPrototypeOf(Object.prototype) !== null) fail()
    const descriptor = Object.getOwnPropertyDescriptor(value, "signal")
    if (!descriptor && "signal" in value) fail()
    return captureNativeRequestOptions(value)
  } catch { fail() }
}
export function assertGuildSecurityAuditNotAborted(options: Readonly<RequestOptions>): void {
  const signal = Object.getOwnPropertyDescriptor(options, "signal")?.value as AbortSignal | undefined
  if (signal && ABORTED.call(signal)) fail()
}
export function projectGuildSecurityEvidence(value: unknown, expectedGuildId: string): Readonly<GuildSecurityEvidence> {
  try {
    const guildId = canonicalGuildSecurityAuditId(expectedGuildId), raw = record(captureInviteTargetAuditValue(value))
    if (canonicalGuildSecurityAuditId(selected(raw, "id")) !== guildId) fail()
    const features = selected(raw, "features")
    const reportedFeatures = Array.isArray(features) && features.every(feature => typeof feature === "string")
    return Object.freeze({
      ...(reportedFeatures ? { membershipScreeningEnabled: features.includes("MEMBER_VERIFICATION_GATE_ENABLED") } : {}),
      id: guildId,
      ownerId: canonicalGuildSecurityAuditId(selected(raw, "owner_id")),
      verificationLevel: scalar(raw, "verification_level"),
      explicitContentFilter: scalar(raw, "explicit_content_filter"),
      mfaLevel: scalar(raw, "mfa_level"),
      approximateMemberCount: scalar(raw, "approximate_member_count"),
    })
  } catch { fail() }
}
export function projectGuildSecurityInvites(value: unknown, expectedGuildId: string): readonly Readonly<GuildSecurityInviteEvidence>[] {
  try {
    const guildId = canonicalGuildSecurityAuditId(expectedGuildId), raw: unknown = captureInviteTargetAuditValue(value)
    if (!Array.isArray(raw) || raw.length > GUILD_SECURITY_AUDIT_NATIVE_LIMITS.invites) fail()
    const codes = new Set<string>()
    const invites = raw.map(value => {
      const item = record(value), selectedCode = code(selected(item, "code"))
      if (codes.has(selectedCode)) fail()
      codes.add(selectedCode)
      assertGuildIdentity(item, guildId)
      const channel = selected(item, "channel"), channelAlias = selected(item, "channel_id")
      let channelId: string | null = null
      if (channel !== MISSING && channel !== null) {
        const selectedChannel = record(channel)
        channelId = canonicalGuildSecurityAuditId(selected(selectedChannel, "id"))
        assertGuildIdentity(selectedChannel, guildId)
      }
      if (channelAlias !== MISSING) {
        const aliasId = canonicalGuildSecurityAuditId(channelAlias)
        if (channelId !== null && channelId !== aliasId) fail()
        channelId = aliasId
      }
      const roleValue = selected(item, "roles")
      let roleIds: readonly string[] | null = null
      if (roleValue !== MISSING) {
        if (!Array.isArray(roleValue) || roleValue.length > GUILD_SECURITY_AUDIT_NATIVE_LIMITS.roles) fail()
        const selectedRoles = roleValue.map(value => { const role = record(value); assertGuildIdentity(role, guildId); return canonicalGuildSecurityAuditId(selected(role, "id")) })
        if (new Set(selectedRoles).size !== selectedRoles.length) fail()
        roleIds = Object.freeze(selectedRoles.sort((left, right) => BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0))
      }
      const roleAlias = selected(item, "role_ids")
      if (roleAlias !== MISSING && roleAlias !== null) {
        if (!Array.isArray(roleAlias) || roleAlias.length > GUILD_SECURITY_AUDIT_NATIVE_LIMITS.roles) fail()
        const aliasIds = roleAlias.map(canonicalGuildSecurityAuditId)
        if (new Set(aliasIds).size !== aliasIds.length
          || roleIds !== null && (aliasIds.length !== roleIds.length || aliasIds.some(id => !roleIds!.includes(id)))) fail()
      }
      return Object.freeze({ code: selectedCode, channelId, roleIds, maxAge: scalar(item, "max_age"), maxUses: scalar(item, "max_uses") })
    })
    return Object.freeze(invites)
  } catch { fail() }
}
