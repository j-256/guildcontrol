import { createHmac } from "node:crypto"

import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, GUILD_MEDIA_FIELDS, type GuildMediaField } from "./constants.js"
import { GuildMediaEvidenceError, type GuildMediaEvidenceReason } from "./errors.js"
import { GUILD_MEDIA_IMAGE_LIMITS, inspectGuildMediaImageDataBytes } from "./guild-media-file.js"
import type { DiscordImageDataFormat } from "./guild-expression-file.js"

export type GuildMediaObservation = { observed: true; hash: string | null } | { observed: false }
export interface DiscordGuildMediaState {
  guildId: string
  ownerId: string
  features: string[]
  media: Record<GuildMediaField, GuildMediaObservation>
  guildPreservationDigest: string
  unknownGuildFieldCount: number
}
export type ModifyGuildMediaInput = Partial<Record<GuildMediaField,
  { kind: "clear" } | { kind: "image"; bytes: Uint8Array; format: DiscordImageDataFormat }>>

export const GUILD_MEDIA_PRESERVATION_KEY_BYTES = 32
const HASH_PATTERN = /^(?:a_)?[a-f0-9]{32}$/u
const PRESERVATION_DOMAIN = "guildcontrol-guild-media-preservation.v1"
const MAX_OBJECT_KEYS = 256
const MAX_PRESERVED_TEXT_CHARACTERS = 4_096
const MAX_PRESERVATION_BYTES = 65_536
const MEDIA_WIRE_FIELDS = Object.freeze({ icon: "icon", banner: "banner", inviteSplash: "splash", discoverySplash: "discovery_splash" })
const NULLABLE_ID_FIELDS = ["afk_channel_id", "system_channel_id", "rules_channel_id", "public_updates_channel_id", "safety_alerts_channel_id", "widget_channel_id"] as const
const NUMBER_FIELDS = ["afk_timeout", "default_message_notifications", "verification_level", "explicit_content_filter", "system_channel_flags", "mfa_level", "nsfw_level"] as const
const BOOLEAN_FIELDS = ["widget_enabled", "premium_progress_bar_enabled", "nsfw"] as const
const NULLABLE_TEXT_FIELDS = ["preferred_locale", "vanity_url_code"] as const
const MODELED_KEYS = new Set<string>([
  "id", "owner_id", "features", "name", "description", ...Object.values(MEDIA_WIRE_FIELDS),
  ...NULLABLE_ID_FIELDS, ...NUMBER_FIELDS, ...BOOLEAN_FIELDS, ...NULLABLE_TEXT_FIELDS,
])

function fail(reason: GuildMediaEvidenceReason): never { throw new GuildMediaEvidenceError(reason) }
function record(value: unknown, reason: GuildMediaEvidenceReason): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Object.keys(value).length > MAX_OBJECT_KEYS) fail(reason)
  return value as Record<string, unknown>
}
function exactId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/u.test(value) && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}
function validText(value: unknown, minimum = 0, maximum = MAX_PRESERVED_TEXT_CHARACTERS): value is string {
  if (typeof value !== "string" || [...value].length < minimum || [...value].length > maximum || /[\p{Cc}\p{Cs}]/u.test(value)) return false
  try { encodeURIComponent(value); return true } catch { return false }
}
function observedHash(value: Record<string, unknown>, field: GuildMediaField, features: readonly string[]): GuildMediaObservation {
  const key = MEDIA_WIRE_FIELDS[field]
  if (!Object.hasOwn(value, key)) {
    if (field === "discoverySplash" && !features.includes("DISCOVERABLE")) return { observed: false }
    fail("media-evidence")
  }
  const hash = value[key]
  if (!(hash === null || typeof hash === "string" && HASH_PATTERN.test(hash))) fail("media-evidence")
  return { observed: true, hash }
}

export function projectGuildMedia(value: unknown, guildId: string, preservationKey: Uint8Array): DiscordGuildMediaState {
  if (!exactId(guildId)) throw new RangeError("Guild media requires one exact positive guild ID")
  if (!(preservationKey instanceof Uint8Array) || preservationKey.byteLength !== GUILD_MEDIA_PRESERVATION_KEY_BYTES) throw new RangeError("Guild media preservation key is invalid")
  const guild = record(value, "identity")
  if (!Object.hasOwn(guild, "id") || guild.id !== guildId || !Object.hasOwn(guild, "owner_id") || !exactId(guild.owner_id)) fail("identity")
  if (!Object.hasOwn(guild, "features") || !Array.isArray(guild.features) || guild.features.length > DISCORD_LIMITS.guildFeatures) fail("features")
  const features = Array.from(guild.features)
  if (!features.every((feature) => validText(feature, 1, DISCORD_LIMITS.guildFeatureCharacters) && !/[\u0000-\u0020\u007F]/u.test(feature))
    || new Set(features).size !== features.length) fail("features")
  features.sort()
  const media = Object.fromEntries(GUILD_MEDIA_FIELDS.map((field) => [field, observedHash(guild, field, features)])) as Record<GuildMediaField, GuildMediaObservation>
  if (!Object.hasOwn(guild, "name") || !validText(guild.name, DISCORD_LIMITS.guildNameMinimumCharacters, DISCORD_LIMITS.guildNameCharacters)
    || !Object.hasOwn(guild, "description") || !(guild.description === null || validText(guild.description))) fail("preservation-evidence")
  const preserved: Record<string, unknown> = { name: guild.name, description: guild.description }
  for (const key of NULLABLE_ID_FIELDS) if (Object.hasOwn(guild, key)) {
    if (!(guild[key] === null || exactId(guild[key]))) fail("preservation-evidence")
    preserved[key] = guild[key]
  }
  for (const key of NUMBER_FIELDS) if (Object.hasOwn(guild, key)) {
    if (!Number.isSafeInteger(guild[key]) || (guild[key] as number) < 0) fail("preservation-evidence")
    preserved[key] = guild[key]
  }
  for (const key of BOOLEAN_FIELDS) if (Object.hasOwn(guild, key)) {
    if (typeof guild[key] !== "boolean") fail("preservation-evidence")
    preserved[key] = guild[key]
  }
  for (const key of NULLABLE_TEXT_FIELDS) if (Object.hasOwn(guild, key)) {
    if (!(guild[key] === null || validText(guild[key], 1))) fail("preservation-evidence")
    preserved[key] = guild[key]
  }
  const serialized = JSON.stringify({ guildId, ownerId: guild.owner_id,
    preserved: Object.fromEntries(Object.entries(preserved).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) })
  if (Buffer.byteLength(serialized, "utf8") > MAX_PRESERVATION_BYTES) fail("preservation-evidence")
  return {
    guildId, ownerId: guild.owner_id, features, media,
    guildPreservationDigest: `hmac-sha256:${createHmac("sha256", preservationKey).update(`${PRESERVATION_DOMAIN}\0`).update(serialized).digest("hex")}`,
    unknownGuildFieldCount: Object.keys(guild).filter((key) => !MODELED_KEYS.has(key)).length,
  }
}

export function guildMediaBody(input: ModifyGuildMediaInput): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) throw new RangeError("Guild media input must be an exact object")
  const fields = Object.keys(input)
  if (fields.length < 1 || fields.length > GUILD_MEDIA_FIELDS.length
    || fields.some((field) => !(GUILD_MEDIA_FIELDS as readonly string[]).includes(field))) throw new RangeError("Guild media input requires supported selected fields")
  const result: Record<string, unknown> = {}
  let totalBytes = 0
  for (const selected of fields) {
    const field = selected as GuildMediaField
    const image = input[field]
    if (!image || typeof image !== "object" || Array.isArray(image)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(image)) || !Object.hasOwn(image, "kind")) throw new RangeError("Guild media input requires exact image selectors")
    const keys = Object.keys(image)
    if (image.kind === "clear") {
      if (keys.length !== 1) throw new RangeError("Guild media clear input must be exact")
      result[MEDIA_WIRE_FIELDS[field]] = null
    } else if (image.kind === "image") {
      if (keys.length !== 3 || !Object.hasOwn(image, "bytes") || !Object.hasOwn(image, "format")) throw new RangeError("Guild media image input must be exact")
      let details
      try { details = inspectGuildMediaImageDataBytes(image.bytes, field) } catch { throw new RangeError("Guild media image input violates the local image policy") }
      if (details.format !== image.format) throw new RangeError("Guild media image format does not match its bytes")
      totalBytes += image.bytes.byteLength
      if (totalBytes > GUILD_MEDIA_IMAGE_LIMITS.maximumAggregateImageBytes) throw new RangeError("Guild media images exceed the aggregate byte limit")
      result[MEDIA_WIRE_FIELDS[field]] = `data:${details.mediaType};base64,${Buffer.from(image.bytes).toString("base64")}`
    } else throw new RangeError("Guild media image selector is invalid")
  }
  return result
}
