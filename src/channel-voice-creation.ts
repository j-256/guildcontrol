import { DISCORD_LIMITS, DISCORD_VIDEO_QUALITY_MODES } from "./constants.js"
import { ChannelMetadataEvidenceError, VoiceRegionEvidenceError } from "./errors.js"
import type { CreateGuildChannelInput, DiscordVoiceRegion } from "./discord-client.js"
import type { DiscordGuild } from "./types.js"

export interface ChannelVoiceCreationSettings {
  bitrate?: number
  userLimit?: number
  rtcRegion?: string | null
  videoQualityMode?: "automatic" | "full"
}

interface RegionSnapshot {
  custom: boolean
  deprecated: boolean
  id: string
  optimal: boolean
  unknownFieldCount: number
}

interface ChannelVoiceCreationEvidence {
  bitrateMaximum: number | null
  guildEligibility: {
    features: string[]
    premiumTier: number
    vipRegions: boolean
  } | null
  rtcRegionValidation: { kind: "not-requested" | "automatic" } | {
    inventory: RegionSnapshot[]
    kind: "available"
    selected: RegionSnapshot
  }
  userLimitMaximum: number
}

const SETTINGS_KEYS = ["bitrate", "userLimit", "rtcRegion", "videoQualityMode"] as const
const REGION_KEYS = ["custom", "deprecated", "id", "name", "optimal", "unknownFieldCount"] as const
const CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const PREMIUM_TIER_MAXIMUM = 3
const VOICE_BITRATE_BY_PREMIUM_TIER = [96_000, 128_000, 256_000, 384_000] as const
const VIP_REGIONS_FEATURE = "VIP_REGIONS"

function validText(value: unknown, maximum: number): value is string {
  if (
    typeof value !== "string"
    || value.length < 1
    || value.length > maximum
    || value.trim() !== value
    || CONTROL_PATTERN.test(value)
  ) return false
  try {
    encodeURIComponent(value)
    return true
  } catch {
    return false
  }
}

function integerWithin(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum
}

export function normalizeChannelVoiceCreationSettings(value: unknown): ChannelVoiceCreationSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Voice creation settings must be a nonempty exact object")
  }
  const record = value as Record<string, unknown>
  const keys = Reflect.ownKeys(record)
  if (
    keys.length === 0
    || keys.some((key) => typeof key !== "string" || !(SETTINGS_KEYS as readonly string[]).includes(key))
  ) throw new RangeError("Voice creation settings contain invalid fields")
  if (Object.hasOwn(record, "bitrate") && !integerWithin(
    record.bitrate, DISCORD_LIMITS.channelBitrateMinimum, DISCORD_LIMITS.voiceChannelBitrateMaximum,
  )) throw new RangeError("Voice creation bitrate is invalid")
  if (Object.hasOwn(record, "userLimit") && !integerWithin(
    record.userLimit, 0, DISCORD_LIMITS.stageChannelUserLimit,
  )) throw new RangeError("Voice creation user limit is invalid")
  if (
    Object.hasOwn(record, "rtcRegion")
    && record.rtcRegion !== null
    && !validText(record.rtcRegion, DISCORD_LIMITS.voiceRegionIdCharacters)
  ) throw new RangeError("Voice creation RTC region is invalid")
  if (
    Object.hasOwn(record, "videoQualityMode")
    && record.videoQualityMode !== "automatic"
    && record.videoQualityMode !== "full"
  ) throw new RangeError("Voice creation video quality mode is invalid")
  return {
    ...(Object.hasOwn(record, "bitrate") ? { bitrate: record.bitrate as number } : {}),
    ...(Object.hasOwn(record, "userLimit") ? { userLimit: record.userLimit as number } : {}),
    ...(Object.hasOwn(record, "rtcRegion") ? { rtcRegion: record.rtcRegion as string | null } : {}),
    ...(Object.hasOwn(record, "videoQualityMode")
      ? { videoQualityMode: record.videoQualityMode as "automatic" | "full" }
      : {}),
  }
}

export function channelVoiceCreationInput(
  settings: ChannelVoiceCreationSettings,
): Pick<CreateGuildChannelInput, "bitrate" | "userLimit" | "rtcRegion" | "videoQualityMode"> {
  const normalized = normalizeChannelVoiceCreationSettings(settings)
  return {
    ...(normalized.bitrate !== undefined ? { bitrate: normalized.bitrate } : {}),
    ...(normalized.userLimit !== undefined ? { userLimit: normalized.userLimit } : {}),
    ...(Object.hasOwn(normalized, "rtcRegion") ? { rtcRegion: normalized.rtcRegion as string | null } : {}),
    ...(normalized.videoQualityMode !== undefined ? {
      videoQualityMode: normalized.videoQualityMode === "automatic"
        ? DISCORD_VIDEO_QUALITY_MODES.auto
        : DISCORD_VIDEO_QUALITY_MODES.full,
    } : {}),
  }
}

function guildEligibility(guild: DiscordGuild): NonNullable<ChannelVoiceCreationEvidence["guildEligibility"]> {
  if (
    !guild
    || typeof guild !== "object"
    || Array.isArray(guild)
    || !integerWithin(guild.premium_tier, 0, PREMIUM_TIER_MAXIMUM)
    || !Array.isArray(guild.features)
    || guild.features.length > DISCORD_LIMITS.guildFeatures
    || Array.from(guild.features).some((feature) => !validText(feature, DISCORD_LIMITS.guildFeatureCharacters))
    || new Set(guild.features).size !== guild.features.length
  ) throw new ChannelMetadataEvidenceError("Discord returned invalid voice creation guild eligibility")
  return {
    features: [...guild.features].sort(),
    premiumTier: guild.premium_tier,
    vipRegions: guild.features.includes(VIP_REGIONS_FEATURE),
  }
}

function regionInventory(regions: readonly DiscordVoiceRegion[] | null): RegionSnapshot[] {
  if (!Array.isArray(regions) || regions.length > DISCORD_LIMITS.voiceRegions) {
    throw new VoiceRegionEvidenceError("Discord returned invalid voice creation region inventory")
  }
  const seen = new Set<string>()
  return Array.from(regions).map((region: DiscordVoiceRegion) => {
    if (
      !region
      || typeof region !== "object"
      || Array.isArray(region)
      || Reflect.ownKeys(region).length !== REGION_KEYS.length
      || REGION_KEYS.some((key) => !Object.hasOwn(region, key))
      || !validText(region.id, DISCORD_LIMITS.voiceRegionIdCharacters)
      || !validText(region.name, DISCORD_LIMITS.voiceRegionNameCharacters)
      || typeof region.custom !== "boolean"
      || typeof region.deprecated !== "boolean"
      || typeof region.optimal !== "boolean"
      || !integerWithin(region.unknownFieldCount, 0, Number.MAX_SAFE_INTEGER)
      || seen.has(region.id)
    ) throw new VoiceRegionEvidenceError("Discord returned invalid voice creation region inventory")
    seen.add(region.id)
    return {
      custom: region.custom,
      deprecated: region.deprecated,
      id: region.id,
      optimal: region.optimal,
      unknownFieldCount: region.unknownFieldCount,
    }
  }).sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
}

export function channelVoiceCreationEvidence(
  settings: ChannelVoiceCreationSettings,
  kind: "voice" | "stage",
  guild: DiscordGuild,
  regions: readonly DiscordVoiceRegion[] | null,
): ChannelVoiceCreationEvidence {
  const normalized = normalizeChannelVoiceCreationSettings(settings)
  if (kind !== "voice" && kind !== "stage") {
    throw new RangeError("Voice creation channel kind is invalid")
  }
  const eligibility = normalized.bitrate !== undefined ? guildEligibility(guild) : null
  const bitrateMaximum = eligibility === null ? null : kind === "stage"
    ? DISCORD_LIMITS.stageChannelBitrateMaximum
    : eligibility.vipRegions
      ? DISCORD_LIMITS.voiceChannelBitrateMaximum
      : VOICE_BITRATE_BY_PREMIUM_TIER[eligibility.premiumTier] as number
  const userLimitMaximum = kind === "stage"
    ? DISCORD_LIMITS.stageChannelUserLimit
    : DISCORD_LIMITS.voiceChannelUserLimit
  if (normalized.bitrate !== undefined && bitrateMaximum !== null && normalized.bitrate > bitrateMaximum) {
    throw new RangeError("Voice creation bitrate exceeds guild and channel eligibility")
  }
  if (normalized.userLimit !== undefined && normalized.userLimit > userLimitMaximum) {
    throw new RangeError("Voice creation user limit exceeds channel eligibility")
  }
  let rtcRegionValidation: ChannelVoiceCreationEvidence["rtcRegionValidation"] = { kind: "not-requested" }
  if (Object.hasOwn(normalized, "rtcRegion")) {
    if (normalized.rtcRegion === null) {
      rtcRegionValidation = { kind: "automatic" }
    } else {
      const inventory = regionInventory(regions)
      const selected = inventory.find(({ id }) => id === normalized.rtcRegion)
      if (!selected || selected.deprecated) {
        throw new RangeError("Voice creation RTC region is unavailable or deprecated")
      }
      rtcRegionValidation = { inventory, kind: "available", selected: { ...selected } }
    }
  }
  return { bitrateMaximum, guildEligibility: eligibility, rtcRegionValidation, userLimitMaximum }
}
