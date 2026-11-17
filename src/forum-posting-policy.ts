import { DISCORD_CHANNEL_FLAGS, DISCORD_CHANNEL_TYPES, DISCORD_FORUM_TAG_FILTERS, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import type { DiscordForumTagFilter, DiscordForumTagSummary } from "./discord-client.js"
import { normalizeForumDefaultReaction } from "./forum-defaults.js"

export const FORUM_DEFAULT_TAG_FILTERS = ["match-all", "match-some"] as const
export type ForumDefaultTagFilter = typeof FORUM_DEFAULT_TAG_FILTERS[number]
export type ForumDefaultTagFilterWire = DiscordForumTagFilter
const TAG_KEYS = ["id", "name", "moderated", "emojiId", "emojiName", "unknownFieldCount"]
const EVIDENCE_KEYS = ["flags", "availableTags", "defaultTagSetting"] as const

interface ForumPostingPolicyEvidence {
  flags?: number
  availableTags?: DiscordForumTagSummary[]
  defaultTagSetting?: ForumDefaultTagFilterWire | null
}

function snowflake(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/u.test(value) && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}

export function normalizeForumDefaultTagFilter(value: unknown): ForumDefaultTagFilter {
  if (!(FORUM_DEFAULT_TAG_FILTERS as readonly unknown[]).includes(value)) throw new RangeError("Discord forum tag search default is unsupported")
  return value as ForumDefaultTagFilter
}

export function forumDefaultTagFilterWire(value: ForumDefaultTagFilter): ForumDefaultTagFilterWire {
  return normalizeForumDefaultTagFilter(value) === "match-all" ? DISCORD_FORUM_TAG_FILTERS.matchAll : DISCORD_FORUM_TAG_FILTERS.matchSome
}

export function forumDefaultTagFilterName(value: ForumDefaultTagFilterWire | null): ForumDefaultTagFilter | null {
  if (value === null) return null
  if (!Object.values(DISCORD_FORUM_TAG_FILTERS).includes(value)) throw new RangeError("Discord forum tag search evidence is invalid")
  return value === DISCORD_FORUM_TAG_FILTERS.matchAll ? "match-all" : "match-some"
}

export function assertForumPostingPolicyEvidence(
  value: { flags?: unknown; availableTags?: unknown; defaultTagSetting?: unknown },
  type: number,
): asserts value is ForumPostingPolicyEvidence {
  if (!EVIDENCE_KEYS.some((key) => Object.hasOwn(value, key))) return
  if (type !== DISCORD_CHANNEL_TYPES.forum && type !== DISCORD_CHANNEL_TYPES.media) throw new RangeError("Discord posting policy requires a forum or media parent")
  if (Object.hasOwn(value, "flags") && (typeof value.flags !== "number" || !Number.isSafeInteger(value.flags) || value.flags < 0
    || (BigInt(value.flags) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n)) throw new RangeError("Discord forum posting flags are invalid")
  if (Object.hasOwn(value, "defaultTagSetting") && value.defaultTagSetting !== null
    && !Object.values(DISCORD_FORUM_TAG_FILTERS).includes(value.defaultTagSetting as DiscordForumTagFilter)) throw new RangeError("Discord forum tag search evidence is invalid")
  if (Object.hasOwn(value, "availableTags")) {
    if (!Array.isArray(value.availableTags) || value.availableTags.length > DISCORD_LIMITS.forumAvailableTags) throw new RangeError("Discord forum posting tag inventory is incomplete")
    const ids = new Set<string>()
    for (const item of Array.from(value.availableTags) as unknown[]) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new RangeError("Discord forum posting tag inventory is invalid")
      const tag = item as Record<string, unknown>
      if (Object.keys(tag).some((key) => !TAG_KEYS.includes(key)) || !snowflake(tag.id) || ids.has(tag.id)
        || typeof tag.name !== "string" || [...tag.name].length > DISCORD_LIMITS.forumTagNameCharacters
        || /[\u0000-\u001F\u007F]/u.test(tag.name)
        || typeof tag.moderated !== "boolean" || typeof tag.unknownFieldCount !== "number"
        || !Number.isSafeInteger(tag.unknownFieldCount) || tag.unknownFieldCount < 0
        || !(tag.emojiId === null || snowflake(tag.emojiId)) || !(tag.emojiName === null || typeof tag.emojiName === "string")) throw new RangeError("Discord forum posting tag inventory is invalid")
      try { encodeURIComponent(tag.name) } catch { throw new RangeError("Discord forum posting tag inventory is invalid") }
      if (tag.emojiId !== null || tag.emojiName !== null) normalizeForumDefaultReaction({ emojiId: tag.emojiId, emojiName: tag.emojiName })
      ids.add(tag.id)
    }
  }
}

export function forumRequireTagFlags(flags: unknown, availableTags: unknown, enabled: boolean): number {
  const evidence = { flags, availableTags }
  assertForumPostingPolicyEvidence(evidence, DISCORD_CHANNEL_TYPES.forum)
  if (enabled && !evidence.availableTags!.some((tag) => !tag.moderated)) throw new RangeError("Local posting policy requires at least one unmoderated available tag")
  const mask = BigInt(DISCORD_CHANNEL_FLAGS.requireTag)
  return Number(enabled ? BigInt(evidence.flags!) | mask : BigInt(evidence.flags!) & ~mask)
}
