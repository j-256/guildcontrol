import { DISCORD_LIMITS, DISCORD_MESSAGE_FLAGS, DISCORD_MESSAGE_REFERENCE_TYPES, DISCORD_MESSAGE_TYPES } from "./constants.js"
import { canonicalSilentEmbedPublicationId } from "./silent-embed-publication.js"

const ELIGIBLE_FLAGS = DISCORD_MESSAGE_FLAGS.isComponentsV2 | DISCORD_MESSAGE_FLAGS.hasThread | DISCORD_MESSAGE_FLAGS.suppressEmbeds
const UNSUPPORTED_FIELDS = ["application", "application_id", "interaction", "interaction_metadata", "activity", "call", "role_subscription_data", "resolved", "poll", "webhook_id"]

export function eligibleComponentMediaFlags(flags: unknown): flags is number {
  return typeof flags === "number" && Number.isSafeInteger(flags) && flags >= 0 && flags <= 0xFF_FF_FF_FF
    && (flags & DISCORD_MESSAGE_FLAGS.isComponentsV2) !== 0 && (flags & ~ELIGIBLE_FLAGS) === 0
}

// Callers supply owned observations and establish bot and channel identity independently
export function ordinaryComponentMediaProvenance(message: {
  type?: unknown; message_reference?: unknown; referenced_message?: unknown; message_snapshots?: unknown; stickers?: unknown; sticker_items?: unknown
}, channelId: string, guildId: string): boolean {
  if (UNSUPPORTED_FIELDS.some(key => Object.hasOwn(message, key))
    || [message.message_snapshots, message.stickers, message.sticker_items].some(list => list !== undefined && !(Array.isArray(list) && list.length === 0))) return false
  if (message.type === DISCORD_MESSAGE_TYPES.default) return message.message_reference === undefined && message.referenced_message == null
  if (message.type !== DISCORD_MESSAGE_TYPES.reply || !message.message_reference || typeof message.message_reference !== "object" || Array.isArray(message.message_reference)) return false
  const reference = message.message_reference as Record<string, unknown>
  try { canonicalSilentEmbedPublicationId(reference.message_id) } catch { return false }
  return (reference.type === undefined || reference.type === DISCORD_MESSAGE_REFERENCE_TYPES.default)
    && (reference.channel_id === undefined || reference.channel_id === channelId) && (reference.guild_id === undefined || reference.guild_id === guildId)
}

function invalidFile(): never { throw new RangeError("Discord component media file metadata is invalid") }

export function componentMediaUploadDescription(value: unknown): string {
  if (typeof value !== "string" || value.length > DISCORD_LIMITS.attachmentDescriptionCharacters * 2
    || [...value].length > DISCORD_LIMITS.attachmentDescriptionCharacters || !value.trim() || /[\p{Cc}]/u.test(value)) invalidFile()
  encodeURIComponent(value)
  return value
}

export function componentMediaFilename(value: unknown, referenced: boolean): string {
  if (typeof value !== "string" || !value || value.trim() !== value || value.length > DISCORD_LIMITS.attachmentFilenameCharacters
    || /[\\/\p{Cc}]/u.test(value) || value === "." || value === "..") invalidFile()
  if (referenced && (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(value) || value.endsWith("."))) invalidFile()
  return value
}

export const COMPONENT_MEDIA_LABEL_PATTERN = /^(?=[\s\S]*\S)[^\p{Cc}\u2028\u2029\ud800-\udfff]+(?![\s\S])/u

export const COMPONENT_MEDIA_EMOJI_NAME_MAX_CODEPOINTS = 32

const EMOJI_CODE_POINT = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u
const EMOJI_NAME_CHARACTERS = /[^\u0000-\u0020\u007f\ud800-\udfff]/u
export const COMPONENT_MEDIA_EMOJI_NAME_PATTERN = new RegExp(
  `^(?=[\\s\\S]*${EMOJI_CODE_POINT.source})${EMOJI_NAME_CHARACTERS.source}+(?![\\s\\S])`, "u",
)
const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" })

export function isComponentMediaEmojiName(value: unknown): value is string {
  return typeof value === "string"
    && value.length <= 2 * COMPONENT_MEDIA_EMOJI_NAME_MAX_CODEPOINTS
    && [...value].length <= COMPONENT_MEDIA_EMOJI_NAME_MAX_CODEPOINTS
    && COMPONENT_MEDIA_EMOJI_NAME_PATTERN.test(value)
    && value.normalize("NFC") === value
    && [...GRAPHEMES.segment(value)].length === 1
}
