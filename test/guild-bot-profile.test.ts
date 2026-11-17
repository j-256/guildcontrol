import assert from "node:assert/strict"
import test from "node:test"

import { guildBotProfileBody, projectGuildBotProfile } from "../src/guild-bot-profile.js"
import { GuildBotProfileEvidenceError } from "../src/errors.js"

const KEY = new Uint8Array(32).fill(1)
function member(overrides: Record<string, unknown> = {}) {
  return { avatar: null, banner: "a_" + "b".repeat(32), communication_disabled_until: null, flags: 0,
    joined_at: "2026-01-01T00:00:00.000000+00:00", nick: "private cafe\u0301", pending: false,
    premium_since: null, roles: ["301", "300"], user: { id: "200", bot: true, username: "private username" },
    mute: false, deaf: false, ...overrides }
}
function project(value: unknown) { return projectGuildBotProfile(value, "100", "200", KEY) }

test("guild bot profile projects only identity, hashes, keyed witness, and counts", () => {
  const result = project(member({ future_field: "private future" }))
  assert.deepEqual(Object.keys(result).sort(), ["avatarHash", "bannerHash", "bot", "botId", "guildId", "memberPreservationDigest", "unknownMemberFieldCount", "unknownUserFieldCount"].sort())
  assert.equal(result.avatarHash, null)
  assert.equal(result.bannerHash, "a_" + "b".repeat(32))
  assert.match(result.memberPreservationDigest, /^hmac-sha256:[a-f0-9]{64}$/u)
  assert.equal(result.unknownMemberFieldCount, 1)
  assert.equal(result.unknownUserFieldCount, 0)
  assert.equal(JSON.stringify(result).includes("private"), false)
})

test("guild bot profile requires all complete common member fields and exact bot binding", () => {
  for (const key of Object.keys(member())) {
    const value = member(); delete (value as Record<string, unknown>)[key]
    assert.throws(() => project(value), GuildBotProfileEvidenceError)
  }
  for (const value of [null, [], "private", member({ guild_id: "101" }), member({ user: { id: "201", bot: true } }),
    member({ user: { id: "200" } }), member({ user: { id: "200", bot: true, system: true } })]) {
    assert.throws(() => project(value), GuildBotProfileEvidenceError)
  }
  for (const id of ["0", "01", "18446744073709551616"]) assert.throws(() => projectGuildBotProfile(member(), id, "200", KEY), RangeError)
  assert.throws(() => projectGuildBotProfile(member(), "100", "200", new Uint8Array(0)), RangeError)
})

test("guild bot profile distinguishes null, missing, malformed hashes, and fixed evidence reasons", () => {
  for (const field of ["avatar", "banner"]) for (const value of [undefined, "", "private hash", 1, "c".repeat(31)]) {
    assert.throws(() => project(member({ [field]: value })), (error: unknown) => {
      assert.ok(error instanceof GuildBotProfileEvidenceError)
      assert.equal(error.reasonCode, field + "-evidence")
      assert.equal(error.cause, undefined)
      assert.equal(error.message.includes("private hash"), false)
      return true
    })
  }
  assert.equal(project(member({ banner: null })).bannerHash, null)
  assert.equal(project(member({ avatar: "c".repeat(32) })).avatarHash, "c".repeat(32))
})

test("guild bot profile witness preserves common fields and normalizes role set ordering only", () => {
  const baseline = project(member()).memberPreservationDigest
  assert.equal(project(member({ roles: ["300", "301"], avatar: "c".repeat(32), banner: null, permissions: "8" })).memberPreservationDigest, baseline)
  for (const change of [{ nick: "private caf\u00e9" }, { roles: ["300"] }, { mute: true }, { deaf: true }, { pending: true },
    { flags: 2 ** 30 }, { joined_at: "2026-01-02T00:00:00Z" }, { premium_since: "2026-01-01T00:00:00Z" },
    { communication_disabled_until: "2026-01-01T00:00:00Z" }, { avatar_decoration_data: null }, { collectibles: null }]) {
    assert.notEqual(project(member(change)).memberPreservationDigest, baseline)
  }
  assert.notEqual(projectGuildBotProfile(member(), "100", "200", new Uint8Array(32).fill(2)).memberPreservationDigest, baseline)
  assert.notEqual(projectGuildBotProfile(member(), "101", "200", KEY).memberPreservationDigest, baseline)
})

test("guild bot profile rejects incomplete, sparse, duplicate, oversized, and malformed member evidence", () => {
  for (const change of [{ roles: ["300", "300"] }, { roles: new Array(2) }, { roles: Array.from({ length: 251 }, (_, i) => String(i + 1)) },
    { roles: ["01"] }, { flags: -1 }, { flags: NaN }, { flags: Number.MAX_SAFE_INTEGER + 1 }, { nick: "a".repeat(33) },
    { nick: "\ud800" }, { joined_at: null }, { premium_since: "yesterday" }, { pending: null }, { deaf: 0 }, { mute: undefined },
    { avatar_decoration_data: [] }, { collectibles: undefined }]) assert.throws(() => project(member(change)), GuildBotProfileEvidenceError)
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic
  assert.throws(() => project(member({ collectibles: cyclic })), GuildBotProfileEvidenceError)
})

test("guild bot profile body permits only explicit image selectors and no global or nickname escape", () => {
  assert.deepEqual(guildBotProfileBody({ avatar: { kind: "clear" }, banner: { kind: "clear" } }), { avatar: null, banner: null })
  for (const input of [{}, { avatar: undefined }, { avatar: null }, { username: "private" }, { nick: null }, { bio: "private" },
    { avatar: "data:private" }, { avatar: { kind: "clear", bytes: new Uint8Array(1) } }]) assert.throws(() => guildBotProfileBody(input as never), RangeError)
})

test("guild bot profile image body validates format and encodes matching private data URIs", () => {
  const bytes = Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xFF, 0xD9])
  assert.deepEqual(guildBotProfileBody({ avatar: { kind: "image", bytes, format: "jpeg" }, banner: { kind: "clear" } }), {
    avatar: `data:image/jpeg;base64,${bytes.toString("base64")}`, banner: null,
  })
  assert.throws(() => guildBotProfileBody({ avatar: { kind: "image", bytes, format: "png" } }), RangeError)
  for (const bytes of [new Uint8Array(0), new Uint8Array(8 * 1_024 * 1_024 + 1), new Uint8Array([1, 2, 3])]) {
    assert.throws(() => guildBotProfileBody({ banner: { kind: "image", bytes, format: "png" } }), RangeError)
  }
})

test("guild bot profile optional private evidence is bounded, canonical, and never retained", () => {
  const value = member({ avatar_decoration_data: { asset: "private decoration", sku_id: null }, collectibles: { nameplate: null } })
  const baseline = project(value)
  assert.equal(project(member({ avatar_decoration_data: { sku_id: null, asset: "private decoration" }, collectibles: { nameplate: null } })).memberPreservationDigest, baseline.memberPreservationDigest)
  assert.notEqual(project(member({ avatar_decoration_data: { asset: "changed decoration", sku_id: null }, collectibles: { nameplate: null } })).memberPreservationDigest, baseline.memberPreservationDigest)
  assert.equal(JSON.stringify(baseline).includes("private"), false)
  assert.throws(() => project(member({ collectibles: { nameplate: "x".repeat(4_097) } })), GuildBotProfileEvidenceError)
  assert.throws(() => project(member({ collectibles: { entries: new Array(513) } })), GuildBotProfileEvidenceError)
  assert.throws(() => project(member({ collectibles: { entries: Array.from({ length: 20 }, () => "x".repeat(4_096)) } })), GuildBotProfileEvidenceError)
})
