import { DISCORD_CHANNEL_FLAGS, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { MemberVoiceEvidenceError } from "./errors.js"
import { normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import { unknownDiscordPermissionBits } from "./permissions.js"
import { captureStageParticipantValue } from "./stage-participant.js"
import type { DiscordChannel, DiscordGuildMember, DiscordRole } from "./types.js"

export type StageVoiceBotObservation = { state: "omitted" } | { state: "reported"; value: boolean }
export interface StageVoiceMemberEvidence {
  raw: DiscordGuildMember
  witness: { userId: string; bot: StageVoiceBotObservation; roles: string[]; pending: boolean | null; timeoutUntil: string | null }
  bot: StageVoiceBotObservation
}
type Data = Record<string, unknown>
function fail(): never { throw new MemberVoiceEvidenceError("Discord Stage participant evidence is invalid or unavailable") }
function id(value: unknown): string { if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail(); return value }
function data(value: unknown, keys?: readonly string[]): Data { if (!value || typeof value !== "object" || Array.isArray(value)) fail(); const valueData = value as Data; if (keys && Reflect.ownKeys(valueData).some(key => typeof key !== "string" || !keys.includes(key))) fail(); return valueData }
function own(value: Data, key: string): unknown { if (!Object.hasOwn(value, key)) fail(); return value[key] }
function text(value: unknown, maximum: number): string { if (typeof value !== "string" || value.length > maximum) fail(); return value }
function bits(value: unknown, known = false): string { if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,19})$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX || known && unknownDiscordPermissionBits(BigInt(value)) !== 0n) fail(); return value }
function flag(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) fail(); return value }
function roleSet(raw: readonly string[], guildId: string): ReadonlySet<string> {
  const value = captureStageParticipantValue(raw)
  if (!Array.isArray(value) || value.length < 1 || value.length > DISCORD_LIMITS.guildRoles) fail()
  const result = new Set(value.map(id))
  if (result.size !== value.length || !result.has(guildId)) fail()
  return result
}
function botObservation(user: Data): StageVoiceBotObservation { if (!Object.hasOwn(user, "bot")) return { state: "omitted" }; const value = user.bot; if (typeof value !== "boolean") fail(); return { state: "reported", value } }
function member(raw: unknown, userId: string, roleIds: ReadonlySet<string>, guildId: string, connector: boolean): StageVoiceMemberEvidence {
  const value = data(raw), user = data(own(value, "user"))
  if (id(own(user, "id")) !== userId || Object.hasOwn(user, "system") && user.system !== false || Object.hasOwn(value, "guild_id") && value.guild_id !== guildId) fail()
  const bot = botObservation(user)
  if (connector && (bot.state !== "reported" || bot.value !== true)) fail()
  const roles = own(value, "roles")
  if (!Array.isArray(roles) || roles.length > DISCORD_LIMITS.guildRoles || roles.some(role => !roleIds.has(id(role)) || role === guildId) || new Set(roles).size !== roles.length) fail()
  let pending: boolean | null = null
  if (Object.hasOwn(value, "pending")) { const observed = value.pending; if (typeof observed !== "boolean") fail(); pending = observed }
  const timeout = own(value, "communication_disabled_until")
  const until = timeout === null ? null : normalizeExactIsoTimestamp(timeout)
  return { raw: value as unknown as DiscordGuildMember, bot, witness: { userId, bot, roles: [...roles].sort(), pending, timeoutUntil: until } }
}
function roles(raw: unknown, guildId: string): DiscordRole[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > DISCORD_LIMITS.guildRoles) fail()
  const seen = new Set<string>()
  const result = raw.map(item => { const row = data(item); const roleId = id(own(row, "id")); if (seen.has(roleId) || typeof own(row, "managed") !== "boolean") fail(); seen.add(roleId); bits(own(row, "permissions")); flag(own(row, "position")); text(own(row, "name"), 256); return row as unknown as DiscordRole })
  const everyone = result.find(role => role.id === guildId)
  if (!everyone || everyone.position !== 0 || everyone.managed || everyone.name !== "@everyone") fail()
  return result
}
function channel(raw: unknown, guildId: string, channelId: string, type: 4 | 13, roleIds: ReadonlySet<string>): DiscordChannel {
  const value = data(raw)
  if (id(own(value, "id")) !== channelId || id(own(value, "guild_id")) !== guildId || own(value, "type") !== type || (BigInt(flag(own(value, "flags"))) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n) fail()
  text(own(value, "name"), 256)
  const parentId = own(value, "parent_id")
  if (parentId !== null && (id(parentId) === channelId || type === 4)) fail()
  const overwrites = own(value, "permission_overwrites")
  if (!Array.isArray(overwrites) || overwrites.length > DISCORD_LIMITS.channelPermissionOverwrites) fail()
  const seen = new Set<string>()
  for (const item of overwrites) {
    const row = data(item, ["id", "type", "allow", "deny"]), rowId = id(own(row, "id")), rowType = own(row, "type")
    const allow = bits(own(row, "allow"), true), deny = bits(own(row, "deny"), true)
    if (rowType !== 0 && rowType !== 1 || rowType === 0 && !roleIds.has(rowId) || (BigInt(allow) & BigInt(deny)) !== 0n || seen.has(`${rowType}:${rowId}`)) fail()
    seen.add(`${rowType}:${rowId}`)
  }
  return value as unknown as DiscordChannel
}
export function parseStageVoiceMember(raw: unknown, userId: string, roleIds: readonly string[], guildId: string, connector: boolean): StageVoiceMemberEvidence {
  try {
    id(userId); id(guildId); if (typeof connector !== "boolean") fail()
    const parsed = member(captureStageParticipantValue(raw), userId, roleSet(roleIds, guildId), guildId, connector)
    Object.freeze(parsed.bot); Object.freeze(parsed.witness.roles); Object.freeze(parsed.witness)
    return Object.freeze(parsed)
  } catch { fail() }
}
export function parseStageVoiceRoles(raw: unknown, guildId: string): DiscordRole[] {
  try { id(guildId); return Object.freeze(roles(captureStageParticipantValue(raw), guildId)) as DiscordRole[] } catch { fail() }
}
export function parseStageVoiceChannel(raw: unknown, guildId: string, channelId: string, type: 4 | 13, roleIds: readonly string[]): DiscordChannel {
  try { id(guildId); id(channelId); if (type !== 4 && type !== 13) fail(); return channel(captureStageParticipantValue(raw), guildId, channelId, type, roleSet(roleIds, guildId)) } catch { fail() }
}
