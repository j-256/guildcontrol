import assert from "node:assert/strict"
import test from "node:test"

import {
  channelVoiceCreationEvidence,
  channelVoiceCreationInput,
  normalizeChannelVoiceCreationSettings,
} from "../src/channel-voice-creation.js"
import type { DiscordVoiceRegion } from "../src/discord-client.js"
import type { DiscordGuild } from "../src/types.js"

const GUILD: DiscordGuild = {
  features: [],
  id: "200000000000000001",
  name: "Guild name excluded from evidence",
  premium_tier: 0,
}

function region(id: string, overrides: Partial<DiscordVoiceRegion> = {}): DiscordVoiceRegion {
  return {
    custom: false,
    deprecated: false,
    id,
    name: "Region name excluded from evidence",
    optimal: false,
    unknownFieldCount: 0,
    ...overrides,
  }
}

test("voice creation preserves exactly selected settings including automatic RTC and zero user limit", () => {
  assert.deepEqual(normalizeChannelVoiceCreationSettings({
    bitrate: 8_000,
    rtcRegion: null,
    userLimit: 0,
    videoQualityMode: "automatic",
  }), { bitrate: 8_000, rtcRegion: null, userLimit: 0, videoQualityMode: "automatic" })
  assert.deepEqual(channelVoiceCreationInput({ rtcRegion: null, userLimit: 0 }), {
    rtcRegion: null,
    userLimit: 0,
  })
  assert.deepEqual(channelVoiceCreationInput({ videoQualityMode: "automatic" }), { videoQualityMode: 1 })
  assert.deepEqual(channelVoiceCreationInput({ videoQualityMode: "full" }), { videoQualityMode: 2 })
  assert.deepEqual(channelVoiceCreationInput({ bitrate: 384_000, rtcRegion: "us-central" }), {
    bitrate: 384_000,
    rtcRegion: "us-central",
  })
})

test("voice creation rejects empty, unknown, undefined, and nonobject settings without echoing values", () => {
  const invalid: unknown[] = [
    null, undefined, false, [], "private-setting", 1, {}, new Date(),
    { privateField: "private-setting" }, { bitrate: undefined },
    { userLimit: undefined }, { rtcRegion: undefined }, { videoQualityMode: undefined },
    { bitrate: 8_000, extra: true }, { [Symbol("private-setting")]: true },
  ]
  for (const value of invalid) {
    assert.throws(() => normalizeChannelVoiceCreationSettings(value), (error: unknown) => {
      assert.ok(error instanceof RangeError)
      assert.ok(!error.message.includes("private-setting"))
      return true
    })
  }
})

test("voice creation enforces absolute integer bounds and semantic quality modes", () => {
  for (const value of [7_999, 384_001, 8_000.5, NaN, Infinity, "8000", null]) {
    assert.throws(() => normalizeChannelVoiceCreationSettings({ bitrate: value }), RangeError)
  }
  for (const value of [-1, 10_001, 0.5, NaN, Infinity, "0", null]) {
    assert.throws(() => normalizeChannelVoiceCreationSettings({ userLimit: value }), RangeError)
  }
  for (const value of [1, 2, null, "auto", "FULL", "full "]) {
    assert.throws(() => normalizeChannelVoiceCreationSettings({ videoQualityMode: value }), RangeError)
  }
  assert.deepEqual(normalizeChannelVoiceCreationSettings({ userLimit: 10_000 }), { userLimit: 10_000 })
})

test("voice creation rejects malformed or untrimmed RTC identifiers", () => {
  for (const rtcRegion of ["", " us-central", "us-central ", "us\ncentral", "a".repeat(101), "\uD800", 5]) {
    assert.throws(() => normalizeChannelVoiceCreationSettings({ rtcRegion }), RangeError)
  }
  assert.deepEqual(normalizeChannelVoiceCreationSettings({ rtcRegion: "a".repeat(100) }), {
    rtcRegion: "a".repeat(100),
  })
})

test("voice eligibility leaves omitted bitrate and region unrequested without inventing guild evidence", () => {
  const guild = { id: GUILD.id, name: GUILD.name }
  assert.deepEqual(channelVoiceCreationEvidence({ userLimit: 99 }, "voice", guild, null), {
    bitrateMaximum: null,
    guildEligibility: null,
    rtcRegionValidation: { kind: "not-requested" },
    userLimitMaximum: 99,
  })
  assert.deepEqual(channelVoiceCreationEvidence({ rtcRegion: null }, "stage", guild, null), {
    bitrateMaximum: null,
    guildEligibility: null,
    rtcRegionValidation: { kind: "automatic" },
    userLimitMaximum: 10_000,
  })
})

test("voice creation applies exact premium-tier bitrate ceilings and VIP region eligibility", () => {
  for (const [premiumTier, bitrateMaximum] of [[0, 96_000], [1, 128_000], [2, 256_000], [3, 384_000]] as const) {
    const guild = { ...GUILD, premium_tier: premiumTier }
    const evidence = channelVoiceCreationEvidence({ bitrate: bitrateMaximum }, "voice", guild, null)
    assert.equal(evidence.bitrateMaximum, bitrateMaximum)
    assert.deepEqual(evidence.guildEligibility, { features: [], premiumTier, vipRegions: false })
    if (bitrateMaximum < 384_000) {
      assert.throws(() => channelVoiceCreationEvidence({ bitrate: bitrateMaximum + 1 }, "voice", guild, null), RangeError)
    }
  }
  assert.equal(channelVoiceCreationEvidence(
    { bitrate: 384_000 }, "voice", { ...GUILD, features: ["VIP_REGIONS"] }, null,
  ).bitrateMaximum, 384_000)
})

test("Stage creation retains its own bitrate ceiling and larger user limit across guild boosts", () => {
  const guild = { ...GUILD, features: ["VIP_REGIONS"], premium_tier: 3 }
  assert.equal(channelVoiceCreationEvidence({ bitrate: 64_000, userLimit: 10_000 }, "stage", guild, null).bitrateMaximum, 64_000)
  assert.throws(() => channelVoiceCreationEvidence({ bitrate: 64_001 }, "stage", guild, null), RangeError)
  assert.throws(() => channelVoiceCreationEvidence({ userLimit: 100 }, "voice", GUILD, null), RangeError)
})

test("selected bitrate requires complete bounded unambiguous guild eligibility for every kind", () => {
  const invalidGuilds = [
    { ...GUILD, features: undefined }, { ...GUILD, premium_tier: undefined },
    { ...GUILD, premium_tier: -1 }, { ...GUILD, premium_tier: 4 },
    { ...GUILD, premium_tier: 1.5 }, { ...GUILD, features: ["VIP_REGIONS", "VIP_REGIONS"] },
    { ...GUILD, features: [""] }, { ...GUILD, features: [" VIP_REGIONS"] },
    { ...GUILD, features: ["private\nfeature"] }, { ...GUILD, features: ["\uD800"] },
    { ...GUILD, features: ["a".repeat(101)] },
    { ...GUILD, features: Array.from({ length: 257 }, (_, index) => `FEATURE_${index}`) },
  ] as unknown as DiscordGuild[]
  for (const guild of invalidGuilds) {
    for (const kind of ["voice", "stage"] as const) {
      assert.throws(() => channelVoiceCreationEvidence({ bitrate: 8_000 }, kind, guild, null))
    }
  }
})

test("explicit RTC selection requires exactly one nondeprecated region in complete bounded inventory", () => {
  for (const regions of [null, [], [region("other")], [region("us-central", { deprecated: true })]]) {
    assert.throws(() => channelVoiceCreationEvidence({ rtcRegion: "us-central" }, "voice", GUILD, regions))
  }
  const invalidInventories: unknown[] = [
    [region("us-central"), region("us-central")],
    [region("us-central", { unknownFieldCount: -1 })],
    [region("us-central", { unknownFieldCount: 0.5 })],
    [region("us-central", { name: "\uD800" })],
    [region("us-central", { id: " us-central" })],
    [{ ...region("us-central"), deprecated: undefined }],
    [{ ...region("us-central"), custom: "false" }],
    [{ ...region("us-central"), privateExtra: true }],
    [null],
    Array.from({ length: 101 }, (_, index) => region(`region-${index}`)),
  ]
  for (const regions of invalidInventories) {
    assert.throws(() => channelVoiceCreationEvidence(
      { rtcRegion: "us-central" }, "voice", GUILD, regions as DiscordVoiceRegion[],
    ))
  }
})

test("review evidence binds sorted eligibility and all region flags without region or guild names", () => {
  const regions = [region("us-central", { optimal: true }), region("europe", { custom: true, unknownFieldCount: 2 })]
  const evidence = channelVoiceCreationEvidence(
    { bitrate: 96_000, rtcRegion: "us-central" },
    "voice", { ...GUILD, features: ["Z_FEATURE", "A_FEATURE"] }, regions,
  )
  assert.deepEqual(evidence, {
    bitrateMaximum: 96_000,
    guildEligibility: { features: ["A_FEATURE", "Z_FEATURE"], premiumTier: 0, vipRegions: false },
    rtcRegionValidation: {
      inventory: [
        { custom: true, deprecated: false, id: "europe", optimal: false, unknownFieldCount: 2 },
        { custom: false, deprecated: false, id: "us-central", optimal: true, unknownFieldCount: 0 },
      ],
      kind: "available",
      selected: { custom: false, deprecated: false, id: "us-central", optimal: true, unknownFieldCount: 0 },
    },
    userLimitMaximum: 99,
  })
  assert.deepEqual(JSON.parse(JSON.stringify(evidence)), evidence)
  const changed = channelVoiceCreationEvidence(
    { bitrate: 96_000, rtcRegion: "us-central" }, "voice", GUILD,
    [region("us-central", { optimal: true }), region("europe", { deprecated: true })],
  )
  assert.notDeepEqual(changed.rtcRegionValidation, evidence.rtcRegionValidation)
  regions[0]!.optimal = false
  assert.notDeepEqual(evidence.rtcRegionValidation, channelVoiceCreationEvidence(
    { rtcRegion: "us-central" }, "voice", GUILD, regions,
  ).rtcRegionValidation)
})

test("synthetic clients cannot omit eligibility or region entries with sparse arrays", () => {
  const features = new Array<string>(1)
  assert.throws(() => channelVoiceCreationEvidence(
    { bitrate: 8_000 }, "voice", { ...GUILD, features }, null,
  ))
  const regions = new Array<DiscordVoiceRegion>(2)
  regions[0] = region("us-central")
  assert.throws(() => channelVoiceCreationEvidence({ rtcRegion: "us-central" }, "voice", GUILD, regions))
})

test("typed helper boundaries reject runtime setting and channel-kind bypasses", () => {
  const undefinedSettings = { bitrate: undefined } as unknown as Parameters<typeof channelVoiceCreationInput>[0]
  assert.throws(() => channelVoiceCreationInput(undefinedSettings), RangeError)
  assert.throws(() => channelVoiceCreationEvidence(undefinedSettings, "voice", GUILD, null), RangeError)
  assert.throws(() => channelVoiceCreationEvidence(
    { userLimit: 0 }, "text" as "voice", GUILD, null,
  ), RangeError)
})
