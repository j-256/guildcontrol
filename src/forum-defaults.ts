import {
  CONNECTOR_LIMITS,
  DISCORD_SNOWFLAKE_MAX,
  DISCORD_SNOWFLAKE_PATTERN,
} from "./constants.js"

export const FORUM_DEFAULT_SORT_ORDERS = ["latest-activity", "creation-date"] as const
export const FORUM_DEFAULT_LAYOUTS = ["not-set", "list", "gallery"] as const
export type ForumDefaultSortOrder = typeof FORUM_DEFAULT_SORT_ORDERS[number]
export type ForumDefaultLayout = typeof FORUM_DEFAULT_LAYOUTS[number]
export interface ForumDefaultReaction {
  emojiId: string | null
  emojiName: string | null
}

const REACTION_KEYS = ["emojiId", "emojiName"] as const
const EMOJI_CONTROL_OR_SPACE_PATTERN = /[\u0000-\u0020\u007F]/u
const EMOJI_CODE_POINT_PATTERN = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3/u

export function normalizeForumDefaultReaction(value: unknown): ForumDefaultReaction | null {
  if (value === null) return null
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Forum default reaction must be null or an exact emoji object")
  }
  const record = value as Record<string, unknown>
  if (
    Object.keys(record).length !== REACTION_KEYS.length
    || REACTION_KEYS.some((key) => !Object.hasOwn(record, key))
  ) {
    throw new RangeError("Forum default reaction must contain only emojiId and emojiName")
  }
  const { emojiId, emojiName } = record
  if (emojiId !== null) {
    if (
      typeof emojiId !== "string"
      || !DISCORD_SNOWFLAKE_PATTERN.test(emojiId)
      || BigInt(emojiId) <= 0n
      || BigInt(emojiId) > DISCORD_SNOWFLAKE_MAX
      || emojiName !== null
    ) {
      throw new RangeError("Forum default reaction requires exactly one valid emoji")
    }
    return { emojiId, emojiName: null }
  }
  if (
    typeof emojiName !== "string"
    || emojiName.length < 1
    || emojiName.length > CONNECTOR_LIMITS.interactionEmojiCharacters
    || EMOJI_CONTROL_OR_SPACE_PATTERN.test(emojiName)
    || emojiName.normalize("NFC") !== emojiName
    || !EMOJI_CODE_POINT_PATTERN.test(emojiName)
  ) {
    throw new RangeError("Forum default reaction requires one NFC Unicode emoji grapheme")
  }
  try {
    encodeURIComponent(emojiName)
  } catch {
    throw new RangeError("Forum default reaction Unicode is invalid")
  }
  const graphemes = [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(emojiName)]
  if (graphemes.length !== 1) {
    throw new RangeError("Forum default reaction requires one NFC Unicode emoji grapheme")
  }
  return { emojiId: null, emojiName }
}
