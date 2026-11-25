import { DISCORD_CHANNEL_TYPES, DISCORD_LIMITS, DISCORD_MESSAGE_REFERENCE_TYPES, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { isExplicitOffsetIso8601Timestamp as timestamp } from "./iso-timestamp.js"
import { stableString } from "./normalize.js"

// Closed supported Discord MessageResponse fields, including their nested response unions
// This validator only receives bounded, callback-free JSON captured by the native projector
type Rule = (value: unknown) => boolean
type ObjectFields = Readonly<Record<string, Rule>>
const string: Rule = v => typeof v === "string"
const boolean: Rule = v => typeof v === "boolean"
const nullValue: Rule = v => v === null
const duration: Rule = v => typeof v === "number" && Number.isFinite(v) && v >= 0
const safeInteger: Rule = v => Number.isSafeInteger(v)
const nonnegative32: Rule = v => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 0x7fffffff
const signed32: Rule = v => typeof v === "number" && Number.isInteger(v) && v >= -0x80000000 && v <= 0x7fffffff
const unsigned32: Rule = v => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 0xffffffff
const id: Rule = v => typeof v === "string" && /^[1-9][0-9]{0,19}$/u.test(v) && BigInt(v) <= DISCORD_SNOWFLAKE_MAX
const uri: Rule = v => typeof v === "string" && URL.canParse(v)
const limitedString = (limit: number): Rule => v => typeof v === "string" && [...v].length <= limit
const nullable = (rule: Rule): Rule => v => v === null || rule(v)
const values = (...allowed: unknown[]): Rule => v => allowed.includes(v)
const either = (...variants: Rule[]): Rule => v => variants.some(variant => variant(v))
const array = (item: Rule): Rule => v => Array.isArray(v) && v.every(item)
const uniqueArray = (item: Rule): Rule => v => Array.isArray(v) && v.every(item) && new Set(v.map(stableString)).size === v.length
function shape(required: ObjectFields, optional: ObjectFields = {}): Rule {
  const keys = Object.keys(required)
  const fields = { ...required, ...optional }
  return value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false
    const row = value as Record<string, unknown>
    return keys.every(key => Object.hasOwn(row, key)) && Object.keys(row).every(key => Object.hasOwn(fields, key) && fields[key]!(row[key]))
  }
}

const messageType = values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32, 36, 37, 38, 39, 46, 55)
const userPrimaryGuild = shape({ identity_guild_id: nullable(id), identity_enabled: nullable(boolean), tag: nullable(string), badge: nullable(string) })
const userAvatarDecoration = shape({ asset: string, sku_id: nullable(id) })
const nameplatePalette = values("crimson", "berry", "sky", "teal", "forest", "bubble_gum", "violet", "cobalt", "clover", "lemon", "white", "black")
const userNameplate = shape({ sku_id: nullable(id), asset: string, label: string, palette: nameplatePalette })
const userCollectibles = shape({ nameplate: nullable(userNameplate) })
const user = shape({
  id: id, username: string, avatar: nullable(string), discriminator: string, public_flags: signed32, flags: safeInteger,
  global_name: nullable(string), primary_guild: nullable(userPrimaryGuild),
}, {
  bot: boolean, system: boolean, banner: nullable(string), accent_color: nullable(signed32),
  avatar_decoration_data: nullable(userAvatarDecoration), collectibles: nullable(userCollectibles),
})
const messageAttachment = shape({ id: id, filename: string, size: nonnegative32, url: uri, proxy_url: uri }, {
  width: nonnegative32, height: nonnegative32, duration_secs: duration, waveform: string, description: string, content_type: string,
  ephemeral: boolean, flags: nonnegative32, placeholder: string, placeholder_version: nonnegative32, title: nullable(string),
  clip_created_at: timestamp, clip_participants: array(user),
})
const messageEmbedField = shape({ name: string, value: string, inline: boolean })
const messageEmbedAuthor = shape({ name: string }, { url: string, icon_url: string, proxy_icon_url: uri })
const messageEmbedProvider = shape({ name: string }, { url: uri })
const messageEmbedImage = shape({}, {
  url: string, proxy_url: uri, width: unsigned32, height: unsigned32, content_type: string, placeholder: string,
  placeholder_version: unsigned32, description: string, flags: unsigned32,
})
const messageEmbedVideo = shape({}, {
  url: string, proxy_url: uri, width: unsigned32, height: unsigned32, content_type: string, placeholder: string,
  placeholder_version: unsigned32, description: string, flags: unsigned32,
})
const messageEmbedAudio = shape({}, { url: string, proxy_url: uri, content_type: string, description: string })
const messageEmbedFooter = shape({ text: string }, { icon_url: string, proxy_icon_url: uri })
const buttonStyleTypes = values(1, 2, 3, 4, 5, 6)
const componentEmoji = shape({ name: string }, { id: id, animated: boolean })
const buttonComponent = shape({ type: values(2), id: nonnegative32, style: buttonStyleTypes }, { custom_id: string, label: string, disabled: boolean, emoji: componentEmoji, url: nullable(uri), sku_id: id })
const channelTypes = values(...Object.values(DISCORD_CHANNEL_TYPES))
const channelSelectDefaultValue = shape({ type: values("channel"), id: id })
const channelSelectComponent = shape({ type: values(8), id: nonnegative32, custom_id: string, min_values: nonnegative32, max_values: nonnegative32 }, {
  placeholder: string, disabled: boolean, channel_types: uniqueArray(channelTypes),
  default_values: array(channelSelectDefaultValue),
})
const roleSelectDefaultValue = shape({ type: values("role"), id: id })
const userSelectDefaultValue = shape({ type: values("user"), id: id })
const mentionableSelectComponent = shape({ type: values(7), id: nonnegative32, custom_id: string, min_values: nonnegative32, max_values: nonnegative32 }, { placeholder: string, disabled: boolean, default_values: array(either(roleSelectDefaultValue, userSelectDefaultValue)) })
const roleSelectComponent = shape({ type: values(6), id: nonnegative32, custom_id: string, min_values: nonnegative32, max_values: nonnegative32 }, { placeholder: string, disabled: boolean, default_values: array(roleSelectDefaultValue) })
const stringSelectOption = shape({ label: string, value: string }, { description: string, emoji: componentEmoji, default: boolean })
const stringSelectComponent = shape({
  type: values(3), id: nonnegative32, custom_id: string, min_values: nonnegative32, max_values: nonnegative32,
  options: array(stringSelectOption),
}, { placeholder: string, disabled: boolean })
const textInputStyleTypes = values(1, 2)
const textInputComponent = shape({
  type: values(4), id: nonnegative32, custom_id: string, style: textInputStyleTypes, label: nullable(string),
  min_length: nullable(signed32), max_length: nullable(signed32),
}, { value: string, placeholder: string, required: boolean })
const userSelectComponent = shape({ type: values(5), id: nonnegative32, custom_id: string, min_values: nonnegative32, max_values: nonnegative32 }, { placeholder: string, disabled: boolean, default_values: array(userSelectDefaultValue) })
const actionRowComponent = shape({
  type: values(1), id: nonnegative32,
  components: array(either(buttonComponent, channelSelectComponent, mentionableSelectComponent, roleSelectComponent, stringSelectComponent, textInputComponent, userSelectComponent)),
})
const contentScanMetadata = shape({ flags: nonnegative32 })
const unfurledMedia = shape({ id: id, url: string }, {
  proxy_url: string, width: nullable(signed32), height: nullable(signed32), placeholder: nullable(string),
  placeholder_version: nullable(signed32), content_scan_metadata: contentScanMetadata, content_type: nullable(string),
  flags: nonnegative32, attachment_id: id,
})
const fileComponent = shape({ type: values(13), id: nonnegative32, file: unfurledMedia, name: nullable(string), size: nullable(signed32), spoiler: boolean })
const mediaGalleryItem = shape({ media: unfurledMedia, description: nullable(string), spoiler: boolean })
const mediaGalleryComponent = shape({ type: values(12), id: nonnegative32, items: array(mediaGalleryItem) })
const textDisplayComponent = shape({ type: values(10), id: nonnegative32, content: string })
const thumbnailComponent = shape({ type: values(11), id: nonnegative32, media: unfurledMedia, description: nullable(string), spoiler: boolean })
const sectionComponent = shape({
  type: values(9), id: nonnegative32, components: array(textDisplayComponent),
  accessory: either(buttonComponent, thumbnailComponent),
})
const messageComponentSeparatorSpacingSize = values(1, 2)
const separatorComponent = shape({ type: values(14), id: nonnegative32, spacing: messageComponentSeparatorSpacingSize, divider: boolean })
const containerComponent = shape({
  type: values(17), id: nonnegative32, accent_color: nullable(signed32),
  components: array(either(actionRowComponent, fileComponent, mediaGalleryComponent, sectionComponent, separatorComponent, textDisplayComponent)),
  spoiler: boolean,
})
const messageEmbed = shape({ type: string }, {
  url: uri, title: string, description: string, color: signed32, timestamp: timestamp, fields: array(messageEmbedField),
  author: messageEmbedAuthor, provider: messageEmbedProvider, image: messageEmbedImage, thumbnail: messageEmbedImage,
  video: messageEmbedVideo, audio: messageEmbedAudio, footer: messageEmbedFooter, flags: nullable(signed32),
  components: array(containerComponent),
})
const stickerFormatTypes = values(1, 2, 3, 4)
const guildSticker = shape({
  id: id, name: string, tags: string, type: values(2), format_type: nullable(stickerFormatTypes),
  description: nullable(string), available: boolean, guild_id: id,
}, { user: user })
const standardSticker = shape({
  id: id, name: string, tags: string, type: values(1), format_type: nullable(stickerFormatTypes),
  description: nullable(string), pack_id: id, sort_value: nonnegative32,
})
const messageStickerItem = shape({ id: id, name: string, format_type: stickerFormatTypes })
const messageCall = shape({ participants: uniqueArray(id) }, { ended_timestamp: nullable(timestamp) })
const activityActionTypes = values(1, 2, 3, 5, 6)
const messageActivity = shape({ type: activityActionTypes }, { party_id: string })
const interactionTypes = values(1, 2, 3, 4, 5, 6)
const messageInteraction = shape({ id: id, type: interactionTypes, name: string }, { user: user, name_localized: string })
const messageReferenceType = values(...Object.values(DISCORD_MESSAGE_REFERENCE_TYPES))
const messageReference = shape({ type: messageReferenceType, channel_id: id }, { message_id: id, guild_id: id })
const threadAutoArchiveDuration = values(60, 1440, 4320, 10080)
const threadMetadata = shape({
  archived: boolean, archive_timestamp: nullable(timestamp), auto_archive_duration: threadAutoArchiveDuration,
  locked: boolean,
}, { create_timestamp: timestamp, invitable: boolean })
const videoQualityModes = values(1, 2)
const threadMember = shape({ id: id, user_id: id, join_timestamp: timestamp, flags: nonnegative32 })
const thread = shape({
  id: id, type: values(10, 11, 12), flags: nonnegative32, guild_id: id, name: string, owner_id: id,
  thread_metadata: threadMetadata, message_count: nonnegative32, member_count: nonnegative32, total_message_sent: nonnegative32,
}, {
  last_message_id: nullable(id), last_pin_timestamp: nullable(timestamp), parent_id: nullable(id),
  rate_limit_per_user: signed32, bitrate: signed32, user_limit: signed32, rtc_region: nullable(string),
  video_quality_mode: videoQualityModes, permissions: string, applied_tags: array(id), member: threadMember,
})
const messageMentionChannel = shape({ id: id, name: string, type: channelTypes, guild_id: id })
const messageRoleSubscriptionData = shape({ role_subscription_listing_id: id, tier_name: string, total_months_subscribed: signed32, is_renewal: boolean })
const messageReactionEmoji = shape({ id: nullable(id), name: nullable(string) }, { animated: boolean })
const pollMedia = shape({}, { text: string, emoji: messageReactionEmoji })
const pollAnswer = shape({ answer_id: nonnegative32, poll_media: pollMedia })
const pollLayoutTypes = values(1)
const pollResultsEntry = shape({ id: nonnegative32, count: nonnegative32, me_voted: boolean })
const pollResults = shape({ answer_counts: array(pollResultsEntry), is_finalized: boolean })
const poll = shape({
  question: pollMedia, answers: array(pollAnswer), expiry: timestamp, allow_multiselect: boolean,
  layout_type: pollLayoutTypes, results: pollResults,
})
const minimalContentMessage = shape({
  type: messageType, content: limitedString(DISCORD_LIMITS.messageContentCharacters), mentions: array(user), mention_roles: uniqueArray(id),
  attachments: array(messageAttachment), embeds: array(messageEmbed), timestamp: timestamp,
  edited_timestamp: nullable(timestamp), flags: nonnegative32,
  components: array(either(actionRowComponent, containerComponent, fileComponent, mediaGalleryComponent, sectionComponent, separatorComponent, textDisplayComponent)),
}, { stickers: array(either(guildSticker, standardSticker)), sticker_items: array(messageStickerItem) })
const messageSnapshot = shape({ message: minimalContentMessage })
const messageReactionCountDetails = shape({ burst: nonnegative32, normal: nonnegative32 })
const messageReaction = shape({
  emoji: messageReactionEmoji, count: nonnegative32, count_details: messageReactionCountDetails, burst_colors: array(string),
  me_burst: boolean, me: boolean,
})
export const validExistingWebhookThreadWireMessage = shape({
  type: messageType, content: limitedString(DISCORD_LIMITS.messageContentCharacters), mentions: array(user), mention_roles: uniqueArray(id),
  attachments: array(messageAttachment), embeds: array(messageEmbed), timestamp: timestamp,
  edited_timestamp: nullable(timestamp), flags: nonnegative32,
  components: array(either(actionRowComponent, containerComponent, fileComponent, mediaGalleryComponent, sectionComponent, separatorComponent, textDisplayComponent)),
  id: id, channel_id: id, author: user, pinned: boolean, mention_everyone: boolean, tts: boolean,
}, {
  stickers: array(either(guildSticker, standardSticker)), sticker_items: array(messageStickerItem), call: messageCall,
  activity: messageActivity, application_id: id, interaction: messageInteraction,
  nonce: either(safeInteger, limitedString(25)), webhook_id: id, message_reference: messageReference, thread: thread,
  mention_channels: array(messageMentionChannel), role_subscription_data: messageRoleSubscriptionData, position: nonnegative32,
  poll: poll, message_snapshots: array(messageSnapshot), actor: user, reactions: array(messageReaction),
  referenced_message: nullValue, guild_id: id,
})
