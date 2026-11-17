import assert from "node:assert/strict"
import test from "node:test"

import { GUILD_MEDIA_FIELDS } from "../src/constants.js"
import { GuildMediaEvidenceError } from "../src/errors.js"
import { guildMediaBody, projectGuildMedia } from "../src/guild-media.js"

const KEY = new Uint8Array(32).fill(1)
const HASH = "a".repeat(32)
function guild(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: "100", owner_id: "200", name: "private cafe\u0301", description: "private description", features: ["DISCOVERABLE", "BANNER"],
    icon: HASH, banner: "a_" + "b".repeat(32), splash: null, discovery_splash: null,
    preferred_locale: "en-US", afk_channel_id: null, afk_timeout: 300, system_channel_id: "300", system_channel_flags: 0,
    widget_enabled: false, widget_channel_id: null, premium_progress_bar_enabled: false, ...overrides }
}
function project(value: unknown) { return projectGuildMedia(value, "100", KEY) }
function jpeg() { return Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xFF, 0xD9]) }

test("guild media projection retains only exact identity, observed hashes, complete features and opaque witness", () => {
  const result = project(guild({ private_future: "private future", roles: [{ name: "private role" }], emojis: [{ name: "private emoji" }] }))
  assert.deepEqual(Object.keys(result).sort(), ["guildId", "ownerId", "features", "media", "guildPreservationDigest", "unknownGuildFieldCount"].sort())
  assert.equal(result.guildId, "100")
  assert.equal(result.ownerId, "200")
  assert.deepEqual(result.features, ["BANNER", "DISCOVERABLE"])
  assert.deepEqual(result.media, { icon: { observed: true, hash: HASH }, banner: { observed: true, hash: "a_" + "b".repeat(32) }, inviteSplash: { observed: true, hash: null }, discoverySplash: { observed: true, hash: null } })
  assert.match(result.guildPreservationDigest, /^hmac-sha256:[a-f0-9]{64}$/u)
  assert.equal(result.unknownGuildFieldCount, 3)
  assert.doesNotMatch(JSON.stringify(result), /private|name|description|locale|roles|emojis/u)
})

test("guild media distinguishes omitted discovery from observed null and requires own nullable hashes", () => {
  const withoutDiscovery = guild({ features: [] }); delete withoutDiscovery.discovery_splash
  assert.deepEqual(project(withoutDiscovery).media.discoverySplash, { observed: false })
  assert.deepEqual(project(guild({ features: [] })).media.discoverySplash, { observed: true, hash: null })
  for (const key of ["icon", "banner", "splash", "discovery_splash"]) {
    for (const invalid of [undefined, "", "private hash", "A".repeat(32), "a_" + "a".repeat(31), 1, false]) {
      assert.throws(() => project(guild({ [key]: invalid })), (error: unknown) => {
        assert(error instanceof GuildMediaEvidenceError)
        assert.equal(error.reasonCode, "media-evidence")
        assert.equal(error.cause, undefined)
        assert.doesNotMatch(error.message, /private hash/u)
        return true
      })
    }
    const missing = guild(); delete missing[key]
    assert.throws(() => project(missing), GuildMediaEvidenceError)
  }
})

test("guild media rejects incomplete identity, sparse or duplicate features and invalid key custody", () => {
  for (const value of [null, [], "private", guild({ id: "101" }), guild({ id: "01" }), guild({ owner_id: "0" }), guild({ owner_id: "18446744073709551616" }),
    guild({ features: undefined }), guild({ features: ["BANNER", "BANNER"] }), guild({ features: ["BANNER", ...new Array(1)] }),
    guild({ features: new Array(257) }), guild({ features: ["", "DISCOVERABLE"] }), guild({ features: ["x".repeat(101)] }), guild({ features: ["bad\nfeature"] })]) {
    assert.throws(() => project(value), GuildMediaEvidenceError)
  }
  for (const key of ["id", "owner_id", "name", "description", "features"]) {
    const missing = guild(); delete missing[key]
    assert.throws(() => project(missing), GuildMediaEvidenceError)
  }
  for (const id of ["0", "01", "18446744073709551616"]) assert.throws(() => projectGuildMedia(guild(), id, KEY), RangeError)
  for (const key of [new Uint8Array(0), new Uint8Array(31), new Uint8Array(33)]) assert.throws(() => projectGuildMedia(guild(), "100", key), RangeError)
  const inherited = Object.assign(Object.create({ icon: null }), guild()); delete inherited.icon
  assert.throws(() => project(inherited), GuildMediaEvidenceError)
})

test("guild media preservation binds exact modeled values and optional presence without media or volatile raw fields", () => {
  const baseline = project(guild()).guildPreservationDigest
  assert.equal(project(guild({ features: ["BANNER", "DISCOVERABLE"], icon: null, banner: null, roles: [], emojis: [], approximate_member_count: 55 })).guildPreservationDigest, baseline)
  for (const change of [{ name: "private caf\u00e9" }, { description: null }, { preferred_locale: "fr" }, { afk_timeout: 600 },
    { afk_channel_id: "301" }, { widget_enabled: true }, { system_channel_flags: 16 }, { rules_channel_id: null }, { safety_alerts_channel_id: "302" }]) {
    assert.notEqual(project(guild(change)).guildPreservationDigest, baseline)
  }
  const omitted = guild(); delete omitted.preferred_locale
  assert.notEqual(project(omitted).guildPreservationDigest, baseline)
  assert.notEqual(projectGuildMedia(guild(), "100", new Uint8Array(32).fill(2)).guildPreservationDigest, baseline)
  assert.notEqual(project(guild({ owner_id: "201" })).guildPreservationDigest, baseline)
})

test("guild media bounds and validates preserved scalar evidence before hashing", () => {
  for (const change of [{ name: "\ud800" }, { description: "x".repeat(4_097) }, { preferred_locale: undefined }, { preferred_locale: [] },
    { afk_timeout: NaN }, { system_channel_flags: -1 }, { widget_enabled: null }, { system_channel_id: "01" }, { afk_channel_id: undefined }]) {
    assert.throws(() => project(guild(change)), (error: unknown) => error instanceof GuildMediaEvidenceError && error.reasonCode === "preservation-evidence")
  }
})

test("guild media body maps exact selected clear/image fields without caller authored payload escapes", () => {
  const bytes = jpeg()
  assert.deepEqual(guildMediaBody({ icon: { kind: "image", format: "jpeg", bytes }, inviteSplash: { kind: "clear" } }), {
    icon: `data:image/jpeg;base64,${bytes.toString("base64")}`, splash: null,
  })
  assert.deepEqual(guildMediaBody({ discoverySplash: { kind: "clear" }, banner: { kind: "clear" } }), { discovery_splash: null, banner: null })
  for (const input of [{}, [], null, { icon: undefined }, { icon: null }, { name: "private" }, { preferredLocale: "fr" },
    { icon: "data:image/png;base64,private" }, { icon: { kind: "clear", bytes } }, { icon: { kind: "image", format: "png", bytes } },
    { icon: { kind: "image", format: "jpeg", bytes, filePath: "private" } }]) {
    assert.throws(() => guildMediaBody(input as never), RangeError)
  }
  for (const field of GUILD_MEDIA_FIELDS) assert.throws(() => guildMediaBody({ [field]: { kind: "image", format: "jpeg", bytes: new Uint8Array(8 * 1_024 * 1_024 + 1) } }), RangeError)
})
