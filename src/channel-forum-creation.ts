import { DISCORD_CHANNEL_FLAGS, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, DISCORD_SNOWFLAKE_PATTERN } from "./constants.js"
import type { CreateGuildChannelInput } from "./discord-client.js"
import {
  FORUM_DEFAULT_LAYOUTS,
  FORUM_DEFAULT_SORT_ORDERS,
  normalizeForumDefaultReaction,
  type ForumDefaultLayout,
  type ForumDefaultReaction,
  type ForumDefaultSortOrder,
} from "./forum-defaults.js"
import {
  forumDefaultTagFilterName,
  forumDefaultTagFilterWire,
  normalizeForumDefaultTagFilter,
  type ForumDefaultTagFilter,
} from "./forum-posting-policy.js"

export interface ChannelForumCreationTag {
  name: string
  moderated: boolean
  emoji?: ForumDefaultReaction | null
}
export interface ChannelForumCreationSettings {
  availableTags?: readonly ChannelForumCreationTag[]
  defaultReactionEmoji?: ForumDefaultReaction | null
  defaultSortOrder?: ForumDefaultSortOrder | null
  defaultForumLayout?: ForumDefaultLayout
  defaultThreadRateLimitPerUser?: number
  defaultTagFilter?: ForumDefaultTagFilter
  requireTag?: boolean
}
export interface ObservedChannelForumCreationSettings extends Omit<ChannelForumCreationSettings, "availableTags" | "defaultTagFilter"> {
  availableTags?: Array<{ id: string; name: string; moderated: boolean; emoji: ForumDefaultReaction | null }>
  defaultTagFilter?: ForumDefaultTagFilter | null
  flags?: number
}
export class ChannelForumCreationEvidenceError extends Error {
  override name = "ChannelForumCreationEvidenceError"
}
const SETTINGS_KEYS = ["availableTags", "defaultReactionEmoji", "defaultSortOrder", "defaultForumLayout", "defaultThreadRateLimitPerUser", "defaultTagFilter", "requireTag"] as const
const TAG_KEYS = ["name", "moderated", "emoji"]
const RAW_TAG_KEYS = ["id", "name", "moderated", "emoji_id", "emoji_name"]
const CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RangeError("Forum creation evidence must be an object")
  return value as Record<string, unknown>
}
function snowflake(value: unknown): value is string {
  return typeof value === "string" && DISCORD_SNOWFLAKE_PATTERN.test(value) && BigInt(value) > 0n && BigInt(value) <= DISCORD_SNOWFLAKE_MAX && BigInt(value).toString() === value
}
function sameReaction(actual: ForumDefaultReaction | null | undefined, expected: ForumDefaultReaction | null | undefined): boolean {
  return actual === null ? expected === null : !!actual && !!expected && actual.emojiId === expected.emojiId && actual.emojiName === expected.emojiName
}
function tagName(value: unknown, desired: boolean): string {
  if (typeof value !== "string" || !value || [...value].length > DISCORD_LIMITS.forumTagNameCharacters
    || CONTROL_PATTERN.test(value) || (desired && (value.trim() !== value || value.normalize("NFC") !== value))) {
    throw new RangeError("Forum creation tag name is invalid")
  }
  try { encodeURIComponent(value) } catch { throw new RangeError("Forum creation tag name is invalid") }
  return value
}
function reaction(value: unknown): ForumDefaultReaction | null {
  if (value === null) return null
  const input = object(value)
  if (Reflect.ownKeys(input).length !== 2 || !Object.hasOwn(input, "emoji_id") || !Object.hasOwn(input, "emoji_name")) {
    throw new RangeError("Forum creation emoji observation is incomplete")
  }
  return normalizeForumDefaultReaction({ emojiId: input.emoji_id, emojiName: input.emoji_name })
}
function kindAllowed(kind: string): asserts kind is "forum" | "media" {
  if (kind !== "forum" && kind !== "media") throw new RangeError("Forum creation settings require forum or media kind")
}

export function normalizeChannelForumCreationSettings(value: unknown, kind: "forum" | "media"): ChannelForumCreationSettings {
  kindAllowed(kind)
  const input = object(value)
  const keys = Reflect.ownKeys(input)
  if (!keys.length || keys.some((key) => typeof key !== "string" || !(SETTINGS_KEYS as readonly string[]).includes(key))) {
    throw new RangeError("Forum creation settings require supported explicit fields")
  }
  const result: ChannelForumCreationSettings = {}
  if (Object.hasOwn(input, "availableTags")) {
    if (!Array.isArray(input.availableTags) || input.availableTags.length > DISCORD_LIMITS.forumAvailableTags) throw new RangeError("Forum creation tags must be a bounded dense array")
    const names = new Set<string>()
    result.availableTags = Array.from(input.availableTags).map((item) => {
      const tag = object(item)
      if (Reflect.ownKeys(tag).some((key) => typeof key !== "string" || !TAG_KEYS.includes(key)) || typeof tag.moderated !== "boolean") throw new RangeError("Forum creation tag fields are invalid")
      const name = tagName(tag.name, true)
      const nameKey = name.normalize("NFKC").toLocaleLowerCase("en-US")
      if (names.has(nameKey)) throw new RangeError("Forum creation tag names must be logically unique")
      names.add(nameKey)
      return { name, moderated: tag.moderated, emoji: Object.hasOwn(tag, "emoji") ? normalizeForumDefaultReaction(tag.emoji) : null }
    })
  }
  if (Object.hasOwn(input, "defaultReactionEmoji")) result.defaultReactionEmoji = normalizeForumDefaultReaction(input.defaultReactionEmoji)
  if (Object.hasOwn(input, "defaultSortOrder")) {
    if (input.defaultSortOrder !== null && !(FORUM_DEFAULT_SORT_ORDERS as readonly unknown[]).includes(input.defaultSortOrder)) throw new RangeError("Forum creation sort order is invalid")
    result.defaultSortOrder = input.defaultSortOrder as ForumDefaultSortOrder | null
  }
  if (Object.hasOwn(input, "defaultForumLayout")) {
    if (kind !== "forum" || !(FORUM_DEFAULT_LAYOUTS as readonly unknown[]).includes(input.defaultForumLayout)) throw new RangeError("Forum creation layout is invalid")
    result.defaultForumLayout = input.defaultForumLayout as ForumDefaultLayout
  }
  if (Object.hasOwn(input, "defaultThreadRateLimitPerUser")) {
    if (!Number.isSafeInteger(input.defaultThreadRateLimitPerUser) || (input.defaultThreadRateLimitPerUser as number) < 0 || (input.defaultThreadRateLimitPerUser as number) > DISCORD_LIMITS.channelRateLimitSeconds) throw new RangeError("Forum creation thread slowmode is invalid")
    result.defaultThreadRateLimitPerUser = input.defaultThreadRateLimitPerUser as number
  }
  if (Object.hasOwn(input, "defaultTagFilter")) result.defaultTagFilter = normalizeForumDefaultTagFilter(input.defaultTagFilter)
  if (Object.hasOwn(input, "requireTag")) {
    if (typeof input.requireTag !== "boolean") throw new RangeError("Forum creation tag requirement must be boolean")
    result.requireTag = input.requireTag
    if (input.requireTag && !result.availableTags?.some((tag) => !tag.moderated)) throw new RangeError("Local posting policy requires an explicitly supplied unmoderated initial tag")
  }
  return result
}

export function channelForumCreationInput(settings: ChannelForumCreationSettings, kind: "forum" | "media") {
  const input = normalizeChannelForumCreationSettings(settings, kind)
  return {
    ...(input.availableTags ? { availableTags: input.availableTags.map((tag) => ({ name: tag.name, moderated: tag.moderated, emojiId: tag.emoji?.emojiId ?? null, emojiName: tag.emoji?.emojiName ?? null })) } : {}),
    ...(Object.hasOwn(input, "defaultReactionEmoji") ? { defaultReactionEmoji: input.defaultReactionEmoji as ForumDefaultReaction | null } : {}),
    ...(Object.hasOwn(input, "defaultSortOrder") ? { defaultSortOrder: input.defaultSortOrder === null ? null : FORUM_DEFAULT_SORT_ORDERS.indexOf(input.defaultSortOrder!) } : {}),
    ...(input.defaultForumLayout !== undefined ? { defaultForumLayout: FORUM_DEFAULT_LAYOUTS.indexOf(input.defaultForumLayout) } : {}),
    ...(input.defaultThreadRateLimitPerUser !== undefined ? { defaultThreadRateLimitPerUser: input.defaultThreadRateLimitPerUser } : {}),
    ...(input.defaultTagFilter !== undefined ? { defaultTagSetting: forumDefaultTagFilterWire(input.defaultTagFilter) } : {}),
    ...(input.requireTag !== undefined ? { flags: input.requireTag ? DISCORD_CHANNEL_FLAGS.requireTag : 0 } : {}),
  } satisfies Partial<CreateGuildChannelInput>
}

export function observeChannelForumCreationSettings(value: unknown, kind: "forum" | "media"): ObservedChannelForumCreationSettings {
  try {
    kindAllowed(kind)
    const input = object(value)
    const result: ObservedChannelForumCreationSettings = {}
    if (Object.hasOwn(input, "available_tags")) {
      if (!Array.isArray(input.available_tags) || input.available_tags.length > DISCORD_LIMITS.forumAvailableTags) throw new RangeError("Invalid tag inventory")
      const ids = new Set<string>()
      result.availableTags = Array.from(input.available_tags).map((value) => {
        const tag = object(value)
        if (Reflect.ownKeys(tag).length !== RAW_TAG_KEYS.length || RAW_TAG_KEYS.some((key) => !Object.hasOwn(tag, key))
          || !snowflake(tag.id) || ids.has(tag.id) || typeof tag.moderated !== "boolean") throw new RangeError("Incomplete tag observation")
        ids.add(tag.id)
        const emoji = tag.emoji_id === null && tag.emoji_name === null ? null : reaction({ emoji_id: tag.emoji_id, emoji_name: tag.emoji_name })
        return { id: tag.id, name: tagName(tag.name, false), moderated: tag.moderated, emoji }
      })
    }
    if (Object.hasOwn(input, "default_reaction_emoji")) result.defaultReactionEmoji = reaction(input.default_reaction_emoji)
    if (Object.hasOwn(input, "default_sort_order")) {
      if (input.default_sort_order === null) result.defaultSortOrder = null
      else if (input.default_sort_order === 0 || input.default_sort_order === 1) result.defaultSortOrder = FORUM_DEFAULT_SORT_ORDERS[input.default_sort_order]
      else throw new RangeError("Invalid sort observation")
    }
    if (Object.hasOwn(input, "default_forum_layout")) {
      if (kind !== "forum" || ![0, 1, 2].includes(input.default_forum_layout as number)) throw new RangeError("Invalid layout observation")
      result.defaultForumLayout = FORUM_DEFAULT_LAYOUTS[input.default_forum_layout as 0 | 1 | 2]
    }
    if (Object.hasOwn(input, "default_thread_rate_limit_per_user")) {
      const rate = input.default_thread_rate_limit_per_user
      if (!Number.isSafeInteger(rate) || (rate as number) < 0 || (rate as number) > DISCORD_LIMITS.channelRateLimitSeconds) throw new RangeError("Invalid slowmode observation")
      result.defaultThreadRateLimitPerUser = rate as number
    }
    if (Object.hasOwn(input, "default_tag_setting")) result.defaultTagFilter = forumDefaultTagFilterName(input.default_tag_setting as never)
    if (Object.hasOwn(input, "flags")) {
      if (!Number.isSafeInteger(input.flags) || (input.flags as number) < 0 || (BigInt(input.flags as number) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n) throw new RangeError("Invalid flags observation")
      result.flags = input.flags as number
      result.requireTag = (BigInt(result.flags) & BigInt(DISCORD_CHANNEL_FLAGS.requireTag)) !== 0n
    }
    return result
  } catch {
    throw new ChannelForumCreationEvidenceError("Discord returned incomplete or invalid initial forum/media settings evidence")
  }
}

export function channelForumCreationMatches(observed: ObservedChannelForumCreationSettings, desired: ChannelForumCreationSettings, assignedTagIds?: readonly string[]): boolean {
  return Object.entries(desired).every(([key, requested]) => {
    if (!Object.hasOwn(observed, key)) return false
    if (key === "availableTags") {
      const tags = desired.availableTags!
      const actual = observed.availableTags!
      return actual.length === tags.length && actual.every((tag, index) => {
        const expected = tags[index]!
        return (!assignedTagIds || tag.id === assignedTagIds[index]) && tag.name === expected.name
          && tag.moderated === expected.moderated && sameReaction(tag.emoji, expected.emoji ?? null)
      })
    }
    if (key === "defaultReactionEmoji") {
      const actual = observed.defaultReactionEmoji
      const expected = desired.defaultReactionEmoji
      return sameReaction(actual, expected)
    }
    return observed[key as keyof ObservedChannelForumCreationSettings] === requested
  }) && (!assignedTagIds || observed.availableTags?.length === assignedTagIds.length)
}
