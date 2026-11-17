import assert from "node:assert/strict"
import test from "node:test"

import {
  assertForumPostingPolicyEvidence,
  forumDefaultTagFilterName,
  forumDefaultTagFilterWire,
  forumRequireTagFlags,
  normalizeForumDefaultTagFilter,
} from "../src/forum-posting-policy.js"

const TAG = { id: "123", name: "private-tag", moderated: false, emojiId: null, emojiName: null, unknownFieldCount: 0 }

test("forum posting policy changes only REQUIRE_TAG while preserving opaque high bits", () => {
  assert.equal(forumRequireTagFlags(2 ** 40, [TAG], true), 2 ** 40 + 16)
  assert.equal(forumRequireTagFlags(2 ** 40 + 16, [TAG], false), 2 ** 40)
  assert.throws(() => forumRequireTagFlags(undefined, [TAG], true))
  assert.throws(() => forumRequireTagFlags(0, undefined, true))
  assert.throws(() => forumRequireTagFlags(0, [], true), /unmoderated/u)
  assert.throws(() => forumRequireTagFlags(0, [{ ...TAG, moderated: true }], true), /unmoderated/u)
})

test("forum posting policy maps named search defaults to the official string enum only", () => {
  assert.equal(forumDefaultTagFilterWire("match-all"), "match_all")
  assert.equal(forumDefaultTagFilterWire("match-some"), "match_some")
  assert.equal(forumDefaultTagFilterName("match_all"), "match-all")
  assert.equal(forumDefaultTagFilterName("match_some"), "match-some")
  assert.equal(forumDefaultTagFilterName(null), null)
  for (const value of [0, 1, "match_all", null, undefined]) assert.throws(() => normalizeForumDefaultTagFilter(value))
})

test("forum posting policy validates full dense unique tag evidence and explicit optional fields", () => {
  assert.doesNotThrow(() => assertForumPostingPolicyEvidence({ flags: 0, availableTags: [TAG], defaultTagSetting: null }, 16))
  assert.doesNotThrow(() => assertForumPostingPolicyEvidence({}, 15))
  for (const value of [
    { flags: undefined }, { flags: -1 }, { flags: 2 ** 17 }, { flags: Number.MAX_SAFE_INTEGER + 1 },
    { defaultTagSetting: undefined }, { defaultTagSetting: 0 }, { defaultTagSetting: "other" },
    { availableTags: undefined }, { availableTags: [null] }, { availableTags: [TAG, TAG] },
    { availableTags: [{ ...TAG, moderated: "false" }] }, { availableTags: [{ ...TAG, unknownFieldCount: -1 }] },
    { availableTags: [{ ...TAG, name: "\ud800" }] }, { availableTags: [{ ...TAG, name: "a".repeat(21) }] },
    { availableTags: [{ ...TAG, name: "bad\nname" }] },
    { availableTags: [{ ...TAG, user: { username: "private" } }] },
  ]) assert.throws(() => assertForumPostingPolicyEvidence(value, 15))
  assert.throws(() => assertForumPostingPolicyEvidence({ flags: 0 }, 0))
})
