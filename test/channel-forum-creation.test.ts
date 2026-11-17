import assert from "node:assert/strict"
import test from "node:test"
import {
  channelForumCreationInput,
  channelForumCreationMatches,
  normalizeChannelForumCreationSettings,
  observeChannelForumCreationSettings,
} from "../src/channel-forum-creation.js"
import { DISCORD_CHANNEL_FLAGS } from "../src/constants.js"

const TAG_ID = "700000000000000001"
const CUSTOM_ID = "800000000000000001"
const settings = {
  availableTags: [{ name: "Support", moderated: false, emoji: null }],
  defaultReactionEmoji: { emojiId: CUSTOM_ID, emojiName: null },
  defaultSortOrder: null,
  defaultForumLayout: "list",
  defaultThreadRateLimitPerUser: 0,
  defaultTagFilter: "match-all",
  requireTag: true,
} as const
const raw = {
  available_tags: [{ id: TAG_ID, name: "Support", moderated: false, emoji_id: null, emoji_name: null }],
  default_reaction_emoji: { emoji_id: CUSTOM_ID, emoji_name: null },
  default_sort_order: null,
  default_forum_layout: 1,
  default_thread_rate_limit_per_user: 0,
  default_tag_setting: "match_all",
  flags: DISCORD_CHANNEL_FLAGS.requireTag,
}

test("initial forum settings preserve selected field presence and map exact named wire values", () => {
  const normalized = normalizeChannelForumCreationSettings(settings, "forum")
  assert.deepEqual(normalized, settings)
  assert.deepEqual(channelForumCreationInput(normalized, "forum"), {
    availableTags: [{ name: "Support", moderated: false, emojiId: null, emojiName: null }],
    defaultReactionEmoji: { emojiId: CUSTOM_ID, emojiName: null },
    defaultSortOrder: null,
    defaultForumLayout: 1,
    defaultThreadRateLimitPerUser: 0,
    defaultTagSetting: "match_all",
    flags: DISCORD_CHANNEL_FLAGS.requireTag,
  })
  assert.deepEqual(normalizeChannelForumCreationSettings({ defaultReactionEmoji: null }, "media"), { defaultReactionEmoji: null })
  assert.deepEqual(channelForumCreationInput({ requireTag: false }, "forum"), { flags: 0 })
})

test("initial forum settings reject raw, partial, nullable and unsupported variants", () => {
  const invalid = [null, {}, { flags: 16 }, { requireTag: null }, { requireTag: true },
    { defaultForumLayout: "list", defaultTagFilter: null }, { defaultSortOrder: undefined },
    { availableTags: new Array(1) }, { availableTags: [{ id: TAG_ID, name: "Support", moderated: false }] },
    { availableTags: [{ name: " Support", moderated: false }] },
    { availableTags: [{ name: "Support", moderated: 0 }] },
    { availableTags: [{ name: "①", moderated: false }, { name: "1", moderated: false }] },
    { availableTags: Array.from({ length: 21 }, (_, index) => ({ name: `Tag ${index}`, moderated: false })) },
    { availableTags: [{ name: "Staff", moderated: true }], requireTag: true },
  ]
  for (const value of invalid) assert.throws(() => normalizeChannelForumCreationSettings(value, "forum"))
  assert.throws(() => normalizeChannelForumCreationSettings({ defaultForumLayout: "list" }, "media"))
})

test("initial tag emoji absence is canonical none while Unicode/custom selectors stay exact", () => {
  assert.deepEqual(normalizeChannelForumCreationSettings({ availableTags: [{ name: "Support", moderated: false }] }, "forum"), {
    availableTags: [{ name: "Support", moderated: false, emoji: null }],
  })
  for (const emoji of [{ emojiId: null, emojiName: "📌" }, { emojiId: CUSTOM_ID, emojiName: null }]) {
    const value = normalizeChannelForumCreationSettings({ availableTags: [{ name: "Support", moderated: false, emoji }] }, "forum")
    assert.deepEqual(value.availableTags?.[0]?.emoji, emoji)
  }
})

test("presence-aware observer matches partial intent and stable server tag assignment", () => {
  const observed = observeChannelForumCreationSettings(raw, "forum")
  assert.equal(channelForumCreationMatches(observed, settings), true)
  assert.equal(channelForumCreationMatches(observed, settings, [TAG_ID]), true)
  assert.equal(channelForumCreationMatches(observed, settings, [CUSTOM_ID]), false)
  assert.equal(channelForumCreationMatches(observeChannelForumCreationSettings({}, "forum"), { defaultSortOrder: null }), false)
  assert.equal(channelForumCreationMatches(observed, { defaultReactionEmoji: null }), false)
  assert.deepEqual(observeChannelForumCreationSettings({}, "media"), {})
  assert.equal(observed.flags, DISCORD_CHANNEL_FLAGS.requireTag)
})

test("observer fails closed on missing raw emoji observations, sparse/unknown tags and malformed defaults", () => {
  for (const value of [
    { available_tags: [{ id: TAG_ID, name: "Support", moderated: false }] },
    { available_tags: [{ ...raw.available_tags[0]!, extra_future_field: true }] },
    { available_tags: new Array(1) },
    { available_tags: [raw.available_tags[0], raw.available_tags[0]] },
    { flags: null }, { flags: DISCORD_CHANNEL_FLAGS.channelObfuscated },
    { default_sort_order: undefined }, { default_tag_setting: "all" },
    { default_reaction_emoji: { emoji_id: null } },
    { default_thread_rate_limit_per_user: null },
  ]) assert.throws(() => observeChannelForumCreationSettings(value, "forum"))
})

test("initial reaction matching compares emoji identity independently of object property order", () => {
  const observed = observeChannelForumCreationSettings(raw, "forum")
  assert.equal(channelForumCreationMatches(observed, { defaultReactionEmoji: { emojiName: null, emojiId: CUSTOM_ID } }), true)
})

test("initial tag matching compares emoji selector fields and canonical server IDs", () => {
  const observed = observeChannelForumCreationSettings({ available_tags: [{ ...raw.available_tags[0]!, emoji_id: CUSTOM_ID }] }, "forum")
  assert.equal(channelForumCreationMatches(observed, { availableTags: [{ name: "Support", moderated: false, emoji: { emojiName: null, emojiId: CUSTOM_ID } }] }), true)
  assert.throws(() => observeChannelForumCreationSettings({ available_tags: [{ ...raw.available_tags[0]!, id: "01" }] }, "forum"))
})
