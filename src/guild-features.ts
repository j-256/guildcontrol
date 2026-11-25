import { types as utilTypes } from "node:util"

import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, GUILD_AFK_TIMEOUT_SECONDS } from "./constants.js"
import { canonicalGuildIncidentTimestamp } from "./guild-incident.js"
import { encodeDiscordAuditReason, operationKeyHash } from "./write-input.js"

export const GUILD_FEATURE_LIMITS = Object.freeze({ localeCharacters: 100, incidentCharacters: 128, bodyBytes: 65_536, responseBytes: 1_048_576 })
export const GUILD_FEATURE_NAMES = Object.freeze({
  communityEnabled: "COMMUNITY", discoveryEnabled: "DISCOVERABLE",
  invitesDisabled: "INVITES_DISABLED", raidAlertsDisabled: "RAID_ALERTS_DISABLED",
})
export type GuildFeatureField = keyof typeof GUILD_FEATURE_NAMES
export const GUILD_FEATURE_FIELDS = Object.freeze(Object.keys(GUILD_FEATURE_NAMES) as GuildFeatureField[])

export interface GuildFeatureChanges {
  communityEnabled?: false
  discoveryEnabled?: boolean
  invitesDisabled?: boolean
  raidAlertsDisabled?: boolean
}
export interface GuildFeatureChangeRequest {
  guildId: string
  operationKey: string
  reviewReason: string
  changes: GuildFeatureChanges
  acknowledgeGuildWideFeatureChange: true
  acknowledgeCommunityDisablement?: true
  acknowledgePublicDiscovery?: true
  acknowledgeInvitePauseChange?: true
  acknowledgeRaidAlertChange?: true
}
export interface NormalizedGuildFeatureChangeRequest extends Omit<GuildFeatureChangeRequest, "operationKey"> {
  operationKeyHash: string
}
export interface ModifyGuildFeaturesInput {
  beforeFeatures: readonly string[]
  changes: GuildFeatureChanges
}
const PRESERVED_KEYS = [
  "verification_level", "default_message_notifications", "explicit_content_filter", "system_channel_flags",
  "system_channel_id", "afk_channel_id", "afk_timeout", "preferred_locale", "premium_progress_bar_enabled",
  "widget_enabled", "widget_channel_id", "incidents_data",
] as const
interface GuildFeaturePreservedFields {
  verification_level: number
  default_message_notifications: number
  explicit_content_filter: number
  system_channel_flags: number
  system_channel_id: string | null
  afk_channel_id: string | null
  afk_timeout: number
  preferred_locale: string
  premium_progress_bar_enabled: boolean
  widget_enabled: boolean
  widget_channel_id: string | null
  incidents_data: null | { invites_disabled_until: string | null; dms_disabled_until: string | null }
}
export interface GuildFeatureGuildEvidence {
  id: string
  ownerId: string
  features: string[]
  rulesChannelId: string | null
  publicUpdatesChannelId: string | null
  safetyAlertsChannelId: string | null
  preserved: { complete: true; fields: GuildFeaturePreservedFields } | { complete: false; missingFields: string[] }
}
export interface GuildFeatureTopologyEvidence {
  digest: string
  modeledChannelCount: number
  opaqueChannelCount: number
}
export interface GuildFeatureAuthorityEvidence {
  guild: GuildFeatureGuildEvidence
  administrator: boolean
  manageGuild: boolean
  authorityDigest: string
  topology: GuildFeatureTopologyEvidence | null
}

function invalid(): never { throw new RangeError("Guild feature input or evidence is invalid") }
export function assertGuildFeatureId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) invalid()
}
function plain(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) invalid()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) invalid()
  return value as Record<string, unknown>
}
function data(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) invalid()
  return descriptor.value
}
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  const input = plain(value)
  const result: Record<string, unknown> = Object.create(null)
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== "string" || !keys.includes(key)) invalid()
    result[key] = data(input, key)
  }
  return result
}
function changes(value: unknown): GuildFeatureChanges {
  const input = exact(value, GUILD_FEATURE_FIELDS)
  if (!Object.keys(input).length) invalid()
  for (const [key, selected] of Object.entries(input)) {
    if (typeof selected !== "boolean" || key === "communityEnabled" && selected) invalid()
  }
  return Object.freeze({ ...input }) as GuildFeatureChanges
}
export function captureGuildFeatureChangeRequest(value: unknown): GuildFeatureChangeRequest {
  const input = exact(value, ["guildId", "operationKey", "reviewReason", "changes", "acknowledgeGuildWideFeatureChange",
    "acknowledgeCommunityDisablement", "acknowledgePublicDiscovery", "acknowledgeInvitePauseChange", "acknowledgeRaidAlertChange"])
  const selected = changes(input.changes)
  assertGuildFeatureId(input.guildId)
  if (typeof input.operationKey !== "string" || typeof input.reviewReason !== "string" || input.acknowledgeGuildWideFeatureChange !== true) invalid()
  operationKeyHash(input.operationKey)
  encodeDiscordAuditReason(input.reviewReason)
  for (const [key, required] of Object.entries({
    acknowledgeCommunityDisablement: Object.hasOwn(selected, "communityEnabled"),
    acknowledgePublicDiscovery: Object.hasOwn(selected, "discoveryEnabled") && selected.discoveryEnabled === true,
    acknowledgeInvitePauseChange: Object.hasOwn(selected, "invitesDisabled"),
    acknowledgeRaidAlertChange: Object.hasOwn(selected, "raidAlertsDisabled"),
  })) if (required ? input[key] !== true : Object.hasOwn(input, key)) invalid()
  return Object.freeze({ ...input, changes: selected }) as unknown as GuildFeatureChangeRequest
}
export function normalizeGuildFeatureChangeRequest(value: unknown): NormalizedGuildFeatureChangeRequest {
  const { operationKey, ...request } = captureGuildFeatureChangeRequest(value)
  return Object.freeze({ ...request, operationKeyHash: operationKeyHash(operationKey) })
}
function featureList(value: unknown): string[] {
  if (utilTypes.isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || value.length > DISCORD_LIMITS.guildFeatures || Reflect.ownKeys(value).length !== value.length + 1) invalid()
  const result = new Set<string>()
  for (let index = 0; index < value.length; index++) {
    const feature = data(value, String(index))
    if (typeof feature !== "string" || feature.length > DISCORD_LIMITS.guildFeatureCharacters || !/^[A-Z0-9_]+$/u.test(feature) || result.has(feature)) invalid()
    result.add(feature)
  }
  return [...result].sort()
}
export function guildFeatureBody(value: ModifyGuildFeaturesInput): {
  features: string[]; rules_channel_id?: null; public_updates_channel_id?: null; safety_alerts_channel_id?: null
} {
  const input = exact(value, ["beforeFeatures", "changes"])
  const features = new Set(featureList(input.beforeFeatures))
  const selected = changes(input.changes)
  if (Object.hasOwn(selected, "communityEnabled") && features.has("DISCOVERABLE") && (!Object.hasOwn(selected, "discoveryEnabled") || selected.discoveryEnabled !== false)) invalid()
  for (const field of GUILD_FEATURE_FIELDS) {
    if (!Object.hasOwn(selected, field)) continue
    if (selected[field]) features.add(GUILD_FEATURE_NAMES[field])
    else features.delete(GUILD_FEATURE_NAMES[field])
  }
  if (Object.hasOwn(selected, "discoveryEnabled") && selected.discoveryEnabled === true && !features.has("COMMUNITY") || features.size > DISCORD_LIMITS.guildFeatures) invalid()
  const body = {
    features: [...features].sort(),
    ...(Object.hasOwn(selected, "communityEnabled") ? { rules_channel_id: null, public_updates_channel_id: null, safety_alerts_channel_id: null } : {}),
  }
  if (Buffer.byteLength(JSON.stringify(body)) > GUILD_FEATURE_LIMITS.bodyBytes) invalid()
  return body
}
function nullableId(value: unknown): string | null {
  if (value === null) return null
  assertGuildFeatureId(value)
  return value
}
function deadline(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== "string" || value.length > GUILD_FEATURE_LIMITS.incidentCharacters) invalid()
  canonicalGuildIncidentTimestamp(value, "Guild incident deadline")
  return value
}
function preserved(input: Record<string, unknown>): GuildFeatureGuildEvidence["preserved"] {
  const fields: Record<string, unknown> = {}
  const missingFields: string[] = []
  for (const key of PRESERVED_KEYS) {
    if (!Object.hasOwn(input, key)) { missingFields.push(key); continue }
    const value = data(input, key)
    switch (key) {
      case "incidents_data": {
        if (value === null) break
        const incident = plain(value)
        const captured: Record<string, string | null> = {}
        for (const field of ["invites_disabled_until", "dms_disabled_until"]) {
          if (Object.hasOwn(incident, field)) captured[field] = deadline(data(incident, field))
          else missingFields.push(`incidents_data.${field}`)
        }
        fields[key] = captured
        continue
      }
      case "widget_enabled": case "premium_progress_bar_enabled":
        if (typeof value !== "boolean") invalid()
        break
      case "system_channel_id": case "afk_channel_id": case "widget_channel_id":
        nullableId(value)
        break
      case "preferred_locale":
        if (typeof value !== "string" || !value.length || value.length > 2 * GUILD_FEATURE_LIMITS.localeCharacters || [...value].length > GUILD_FEATURE_LIMITS.localeCharacters || /[\uD800-\uDFFF]/u.test(value)) invalid()
        break
      case "afk_timeout":
        if (!GUILD_AFK_TIMEOUT_SECONDS.some(timeout => timeout === value)) invalid()
        break
      default: {
        const max = { verification_level: 4, default_message_notifications: 1, explicit_content_filter: 2, system_channel_flags: Number.MAX_SAFE_INTEGER }[key]
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) invalid()
      }
    }
    fields[key] = value
  }
  return missingFields.length ? { complete: false, missingFields: missingFields.sort() } : { complete: true, fields: fields as unknown as GuildFeaturePreservedFields }
}
export function projectGuildFeatureEvidence(value: unknown, guildId: string): GuildFeatureGuildEvidence {
  const input = plain(value)
  assertGuildFeatureId(guildId)
  if (data(input, "id") !== guildId) invalid()
  const ownerId = data(input, "owner_id")
  assertGuildFeatureId(ownerId)
  return {
    id: guildId, ownerId, features: featureList(data(input, "features")),
    rulesChannelId: nullableId(data(input, "rules_channel_id")), publicUpdatesChannelId: nullableId(data(input, "public_updates_channel_id")),
    safetyAlertsChannelId: nullableId(data(input, "safety_alerts_channel_id")), preserved: preserved(input),
  }
}

export type GuildFeatureState = { [K in GuildFeatureField]: boolean }
export function guildFeatureState(features: readonly string[]): GuildFeatureState {
  return {
    communityEnabled: features.includes(GUILD_FEATURE_NAMES.communityEnabled),
    discoveryEnabled: features.includes(GUILD_FEATURE_NAMES.discoveryEnabled),
    invitesDisabled: features.includes(GUILD_FEATURE_NAMES.invitesDisabled),
    raidAlertsDisabled: features.includes(GUILD_FEATURE_NAMES.raidAlertsDisabled),
  }
}
