import { createHmac } from "node:crypto"

import { currentBotProfileBody, type ModifyCurrentBotProfileImageInput } from "./bot-profile.js"
import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { GuildBotProfileEvidenceError, type GuildBotProfileEvidenceReason } from "./errors.js"

export interface DiscordGuildBotProfile {
  guildId: string
  botId: string
  bot: true
  avatarHash: string | null
  bannerHash: string | null
  memberPreservationDigest: string
  unknownMemberFieldCount: number
  unknownUserFieldCount: number
}

export interface ModifyCurrentGuildBotProfileInput {
  avatar?: ModifyCurrentBotProfileImageInput
  banner?: ModifyCurrentBotProfileImageInput
}

const MEMBER_KEYS = new Set(["guild_id", "avatar", "banner", "communication_disabled_until", "flags", "joined_at", "nick", "pending", "premium_since", "roles", "user", "mute", "deaf", "avatar_decoration_data", "collectibles", "permissions"])
const USER_KEYS = new Set(["id", "username", "avatar", "discriminator", "public_flags", "flags", "global_name", "primary_guild", "bot", "system", "banner", "accent_color", "avatar_decoration_data", "collectibles"])
const HASH_PATTERN = /^(?:a_)?[a-f0-9]{32}$/u
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u
const PRESERVATION_DOMAIN = "guildcontrol-guild-bot-profile-member-preservation.v1"
export const GUILD_BOT_PROFILE_PRESERVATION_KEY_BYTES = 32
const MAX_OBJECT_KEYS = 256
const MAX_NESTED_DEPTH = 8
const MAX_NESTED_NODES = 512
const MAX_NESTED_STRING = 4_096
const NICKNAME_CHARACTERS = 32

function fail(reason: GuildBotProfileEvidenceReason): never {
  throw new GuildBotProfileEvidenceError(reason)
}

function record(value: unknown, reason: GuildBotProfileEvidenceReason): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Object.keys(value).length > MAX_OBJECT_KEYS) fail(reason)
  return value as Record<string, unknown>
}

function exactId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/u.test(value) && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}

function validUnicode(value: string): boolean {
  try { encodeURIComponent(value); return true } catch { return false }
}

function timestamp(value: unknown, nullable: boolean): boolean {
  return nullable && value === null || typeof value === "string" && TIMESTAMP_PATTERN.test(value) && Number.isFinite(Date.parse(value))
}

function imageHash(value: unknown, reason: GuildBotProfileEvidenceReason): string | null {
  if (value === null) return null
  if (typeof value !== "string" || !HASH_PATTERN.test(value)) fail(reason)
  return value
}

function canonicalNested(value: unknown, depth: number, budget: { nodes: number }): unknown {
  budget.nodes += 1
  if (depth > MAX_NESTED_DEPTH || budget.nodes > MAX_NESTED_NODES) fail("member-evidence")
  if (value === null || typeof value === "boolean") return value
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.length <= MAX_NESTED_STRING && validUnicode(value)) return value
  if (Array.isArray(value)) {
    if (value.length > MAX_NESTED_NODES) fail("member-evidence")
    return Array.from(value, (entry) => canonicalNested(entry, depth + 1, budget))
  }
  const item = record(value, "member-evidence")
  return Object.fromEntries(Object.keys(item).sort().map((key) => [key, canonicalNested(item[key], depth + 1, budget)]))
}

export function projectGuildBotProfile(
  value: unknown,
  guildId: string,
  expectedBotId: string,
  preservationKey: Uint8Array,
): DiscordGuildBotProfile {
  if (!exactId(guildId) || !exactId(expectedBotId)) throw new RangeError("Discord guild bot profile requires exact positive IDs")
  if (!(preservationKey instanceof Uint8Array) || preservationKey.byteLength !== GUILD_BOT_PROFILE_PRESERVATION_KEY_BYTES) throw new RangeError("Discord guild bot profile preservation key is invalid")
  const member = record(value, "member-evidence")
  if (!Object.hasOwn(member, "user")) fail("identity")
  const user = record(member.user, "identity")
  if (!Object.hasOwn(user, "id") || !Object.hasOwn(user, "bot") || user.id !== expectedBotId || user.bot !== true
    || Object.hasOwn(user, "system") && typeof user.system !== "boolean" || user.system === true
    || Object.hasOwn(member, "guild_id") && member.guild_id !== guildId) fail("identity")
  if (!Object.hasOwn(member, "avatar")) fail("avatar-evidence")
  if (!Object.hasOwn(member, "banner")) fail("banner-evidence")
  const avatarHash = imageHash(member.avatar, "avatar-evidence")
  const bannerHash = imageHash(member.banner, "banner-evidence")
  for (const key of ["communication_disabled_until", "flags", "joined_at", "nick", "pending", "premium_since", "roles", "mute", "deaf"]) {
    if (!Object.hasOwn(member, key)) fail("member-evidence")
  }
  if (!(member.nick === null || typeof member.nick === "string" && [...member.nick].length <= NICKNAME_CHARACTERS && validUnicode(member.nick) && !/[\u0000-\u001F\u007F]/u.test(member.nick))
    || !timestamp(member.joined_at, false) || !timestamp(member.premium_since, true) || !timestamp(member.communication_disabled_until, true)
    || typeof member.flags !== "number" || !Number.isSafeInteger(member.flags) || member.flags < 0
    || typeof member.pending !== "boolean" || typeof member.mute !== "boolean" || typeof member.deaf !== "boolean"
    || !Array.isArray(member.roles) || member.roles.length > DISCORD_LIMITS.guildRoles) fail("member-evidence")
  const roles = Array.from(member.roles)
  if (!roles.every(exactId) || new Set(roles).size !== roles.length) fail("member-evidence")
  roles.sort((left, right) => BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0)
  if (Object.hasOwn(member, "permissions") && (typeof member.permissions !== "string" || !/^(?:0|[1-9][0-9]{0,127})$/u.test(member.permissions))) fail("member-evidence")
  const optional: Record<string, unknown> = {}
  for (const key of ["avatar_decoration_data", "collectibles"]) {
    if (Object.hasOwn(member, key)) {
      if (member[key] !== null) record(member[key], "member-evidence")
      optional[key] = canonicalNested(member[key], 0, { nodes: 0 })
    }
  }
  const witness = { guildId, botId: expectedBotId, nick: member.nick, roles, joined_at: member.joined_at,
    premium_since: member.premium_since, communication_disabled_until: member.communication_disabled_until,
    flags: member.flags, pending: member.pending, mute: member.mute, deaf: member.deaf, optional }
  const serializedWitness = JSON.stringify(witness)
  if (Buffer.byteLength(serializedWitness, "utf8") > DISCORD_LIMITS.guildBotProfileResponseBytes) fail("member-evidence")
  return {
    guildId, botId: expectedBotId, bot: true, avatarHash, bannerHash,
    memberPreservationDigest: `hmac-sha256:${createHmac("sha256", preservationKey).update(`${PRESERVATION_DOMAIN}\0`).update(serializedWitness).digest("hex")}`,
    unknownMemberFieldCount: Object.keys(member).filter((key) => !MEMBER_KEYS.has(key)).length,
    unknownUserFieldCount: Object.keys(user).filter((key) => !USER_KEYS.has(key)).length,
  }
}

export function guildBotProfileBody(input: ModifyCurrentGuildBotProfileInput): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new RangeError("Discord guild bot profile input must be an exact object")
  const keys = Object.keys(input)
  if (keys.length < 1 || keys.some((key) => !["avatar", "banner"].includes(key) || (input as Record<string, unknown>)[key] === undefined)) {
    throw new RangeError("Discord guild bot profile input requires explicit avatar or banner changes")
  }
  return currentBotProfileBody(Object.fromEntries(keys.map((key) => [key, (input as Record<string, unknown>)[key]])))
}
