import assert from "node:assert/strict"
import test from "node:test"
import type { InviteCreationAccessEvidence } from "../src/invite-service.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"

async function helper() {
  const h = await import("../src/stream-invite.js").catch(() => null)
  assert.ok(h, "stream invite helper must exist")
  return h
}
const IDS = { guildId: "100", channelId: "200", userId: "300" }
const TARGET = { kind: "stream", userId: "300", acknowledgeStreamExposure: true }
const TIME = "2020-01-02T03:04:05.123456789+02:00"
const SAME_TIME = "2020-01-02T01:04:05.123456789Z"
function voice(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return { guild_id: "100", channel_id: "200", user_id: "300", session_id: "private-session", self_stream: true, mute: false, deaf: false, self_mute: true, self_deaf: false, self_video: true, suppress: true, request_to_speak_timestamp: TIME, ...changes }
}
function channel(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: "200", guild_id: "100", type: 2, flags: 0, permission_overwrites: [{ id: "100", type: 0, allow: "0", deny: "0" }], ...changes }
}
function access(changes: Partial<InviteCreationAccessEvidence> = {}): InviteCreationAccessEvidence {
  return { complete: true, createInstantInvite: true, viewChannel: true, appliedRoleIds: ["100"], botAdministrator: false, botHighestRoleIds: ["100"], botHighestRolePosition: 0, botIsGuildOwner: false, effectivePermissionNames: ["VIEW_CHANNEL", "CONNECT", "CREATE_INSTANT_INVITE"], effectivePermissions: (P.VIEW_CHANNEL | P.CONNECT | P.CREATE_INSTANT_INVITE).toString(), manageGuild: false, manageRoles: false, requiredPermissions: ["VIEW_CHANNEL", "CREATE_INSTANT_INVITE"], unknownPermissionBits: "0", ...changes }
}
function invite(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return { target_type: 1, target_user: { id: "300", username: "private-profile", avatar: "private-avatar" }, guild_id: "100", channel: { id: "200", guild_id: "100", type: 2 }, ...changes }
}

test("stream selectors are closed and distinct public and transport acknowledgements cannot cross", async () => {
  const h = await helper()
  const selected = h.normalizeStreamInviteTarget(TARGET)
  assert.deepEqual(selected, TARGET)
  assert.equal(Object.isFrozen(selected), true)
  assert.deepEqual(h.normalizeStreamInviteTransportTarget({ kind: "stream", userId: "300" }), { kind: "stream", userId: "300" })
  assert.deepEqual(h.normalizeStreamInviteExpected(IDS), IDS)
  for (const value of [null, undefined, false, { ...TARGET, kind: "embedded-application" }, { ...TARGET, acknowledgeStreamExposure: false }, { kind: "stream", userId: "300" }, { ...TARGET, extra: undefined }, { ...TARGET, userId: "0300" }]) assert.throws(() => h.normalizeStreamInviteTarget(value), h.StreamInviteEvidenceError)
  assert.throws(() => h.normalizeStreamInviteTransportTarget(TARGET))
  assert.throws(() => h.normalizeStreamInviteExpected({ ...IDS, extra: true }))
  for (const value of ["0", "00", "0300", "-1", "+1", "1.0", "18446744073709551616", "1\n", "\uD800", 300]) assert.throws(() => h.canonicalStreamInviteId(value))
  assert.equal(h.canonicalStreamInviteId("18446744073709551615"), "18446744073709551615")
})

test("safe selection rejects mixed invalid and inherited selectors before ordinary fallback", async () => {
  const h = await helper()
  assert.equal(h.classifyInviteCreationSelection({ acceptance: { unchangedLegacy: undefined } }), "ordinary")
  assert.equal(h.classifyInviteCreationSelection({ eventAssociation: { scheduledEventId: "400", acknowledgeEventExposure: true } }), "event")
  assert.equal(h.classifyInviteCreationSelection({ specialTarget: TARGET }), "stream")
  assert.equal(h.hasStreamInviteTarget({}), false)
  assert.equal(h.hasStreamInviteTarget({ specialTarget: TARGET }), true)
  for (const value of [{ specialTarget: undefined }, { specialTarget: null }, { specialTarget: false }, { specialTarget: { kind: "stream", userId: "300" } }, { eventAssociation: undefined }, { eventAssociation: null }, { eventAssociation: { scheduledEventId: "0400", acknowledgeEventExposure: true } }, { eventAssociation: undefined, specialTarget: TARGET }, { eventAssociation: { scheduledEventId: "400", acknowledgeEventExposure: true }, specialTarget: TARGET }, Object.create({ specialTarget: TARGET }), Object.create({ eventAssociation: undefined })]) {
    assert.throws(() => h.classifyInviteCreationSelection(value), h.StreamInviteEvidenceError)
    assert.throws(() => h.hasStreamInviteTarget(value), h.StreamInviteEvidenceError)
  }
  const inherited = Object.getOwnPropertyDescriptor(Object.prototype, "specialTarget")
  try {
    Object.defineProperty(Object.prototype, "specialTarget", { value: TARGET, configurable: true })
    assert.throws(() => h.classifyInviteCreationSelection({}))
  } finally {
    if (inherited) Object.defineProperty(Object.prototype, "specialTarget", inherited)
    else Reflect.deleteProperty(Object.prototype, "specialTarget")
  }
})

test("hostile request providers and native options execute zero caller callbacks", async () => {
  const h = await helper()
  let callbacks = 0
  const getter = Object.defineProperty({}, "specialTarget", { enumerable: true, get() { callbacks++; return TARGET } })
  const proxy = new Proxy({}, { ownKeys() { callbacks++; return [] }, getPrototypeOf() { callbacks++; return Object.prototype } })
  for (const raw of [getter, proxy, Object.defineProperty({}, "specialTarget", { value: TARGET }), { [Symbol("selector")]: TARGET }, { specialTarget: Object.defineProperty({ ...TARGET }, "userId", { enumerable: true, get() { callbacks++; return "300" } }) }]) assert.throws(() => h.classifyInviteCreationSelection(raw))
  for (const raw of [proxy, { toJSON() { callbacks++; return {} } }, Object.defineProperty({}, "field", { enumerable: true, get() { callbacks++; return null } }), [,,], { value: -0 }, { value: Infinity }, { value: "\uD800" }]) assert.throws(() => h.captureStreamInviteData(raw))
  const controller = new AbortController()
  const captured = h.captureStreamInviteRequestOptions({ signal: controller.signal })
  assert.notEqual(captured.signal, controller.signal)
  assert.equal(Object.isFrozen(captured), true)
  Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } })
  controller.abort("private-hostile-reason")
  assert.equal(Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!.call(captured.signal), true)
  for (const raw of [Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return controller.signal } }), { signal: proxy }, { signal: controller.signal }, { signal: undefined, extra: true }]) assert.throws(() => h.captureStreamInviteRequestOptions(raw as never))
  assert.equal(callbacks, 0)
})

test("voice eligibility requires every exact own prerequisite and primary flag without defaults", async () => {
  const h = await helper()
  const required = ["guild_id", "user_id", "channel_id", "session_id", "self_stream", "mute", "deaf", "self_mute", "self_deaf", "self_video", "suppress", "request_to_speak_timestamp"]
  for (const field of required) {
    const raw = voice(); delete raw[field]
    assert.throws(() => h.snapshotStreamInviteVoice(raw, IDS), h.StreamInviteEvidenceError)
  }
  for (const change of [{ guild_id: null }, { guild_id: "101" }, { user_id: "301" }, { channel_id: null }, { channel_id: "201" }, { self_stream: null }, { self_stream: false }, { self_stream: "true" }, { session_id: "" }, { session_id: "x".repeat(513) }, { request_to_speak_timestamp: "2026-02-30T00:00:00Z" }, { request_to_speak_timestamp: "2020-01-01T00:00:00.1234567890Z" }]) assert.throws(() => h.snapshotStreamInviteVoice(voice(change), IDS))
  for (const field of ["mute", "deaf", "self_mute", "self_deaf", "self_video", "suppress"]) for (const value of [null, undefined, 0, "false"]) assert.throws(() => h.snapshotStreamInviteVoice(voice({ [field]: value }), IDS))
  const allTrue = h.snapshotStreamInviteVoice(voice({ mute: true, deaf: true, self_mute: true, self_deaf: true, self_video: true, suppress: true, request_to_speak_timestamp: null, session_id: " exact opaque\n" }), IDS)
  assert.equal(h.streamInviteVoiceView(allTrue).streamingObserved, true)
})

test("opaque voice snapshots retain detached private evidence while public proof excludes sensitive state", async () => {
  const h = await helper()
  const raw = voice({ future: { rows: [2, 1] }, member: { user: { id: "300", username: "private-name" }, roles: ["500"] }, user: { id: "300", avatar: "private-avatar" } })
  const before = h.snapshotStreamInviteVoice(raw, IDS)
  ;(raw.future as { rows: number[] }).rows[0] = 9
  raw.session_id = "changed"
  const view = h.streamInviteVoiceView(before), witness = h.streamInviteVoiceWitness(before)
  assert.deepEqual(view, { ...IDS, streamingObserved: true, sessionObserved: true, unknownFieldCount: 1, uninterruptedStreamVerified: false, subjectConsentVerified: false, recipientEligibilityVerified: false })
  assert.doesNotMatch(JSON.stringify(view), /private|session_id|mute|deaf|request_to_speak|future|rows|profile|avatar/u)
  assert.match(JSON.stringify(witness), /private-session/)
  assert.doesNotMatch(JSON.stringify(witness), /private-name|private-avatar|username|"member"|"user"|"roles"/u)
  assert.deepEqual((witness.future as { rows: number[] }).rows, [2, 1])
  assert.equal(Object.isFrozen(witness.future), true)
  assert.equal(Object.isFrozen(before), true)
  for (const forged of [{}, { ...before }, Object.create(before), new Proxy(before, {})]) {
    assert.throws(() => h.streamInviteVoiceView(forged as never))
    assert.throws(() => h.streamInviteVoiceWitness(forged as never))
    assert.throws(() => h.assertStreamInviteVoiceMatches(before, forged as never))
  }
})

test("freshness compares lossless timestamps sessions unselected flags and unknown state", async () => {
  const h = await helper()
  const before = h.snapshotStreamInviteVoice(voice({ future: { rows: [2, 1] } }), IDS)
  h.assertStreamInviteVoiceMatches(before, h.snapshotStreamInviteVoice(voice({ request_to_speak_timestamp: SAME_TIME, future: { rows: [2, 1] } }), IDS))
  for (const change of [{ session_id: "other" }, { mute: true }, { deaf: true }, { self_mute: false }, { self_deaf: true }, { self_video: false }, { suppress: false }, { request_to_speak_timestamp: null }, { request_to_speak_timestamp: SAME_TIME.replace("789", "788") }, { future: { rows: [1, 2] } }, { future: null }, { future: { rows: [2, 1] }, another: null }]) assert.throws(() => h.assertStreamInviteVoiceMatches(before, h.snapshotStreamInviteVoice(voice({ future: { rows: [2, 1] }, ...change }), IDS)))
  assert.throws(() => h.assertStreamInviteVoiceMatches(before, h.snapshotStreamInviteVoice(voice(), IDS)))
})

test("member and top user consistency excludes profile drift and expansion presence from freshness", async () => {
  const h = await helper()
  const before = h.snapshotStreamInviteVoice(voice(), IDS)
  for (const change of [{ member: {} }, { member: { user: { id: "300", username: "one" } } }, { user: { id: "300", username: "two" } }, { member: { user_id: "300", user: { id: "300", bot: true } }, user: { id: "300", bot: false } }]) h.assertStreamInviteVoiceMatches(before, h.snapshotStreamInviteVoice(voice(change), IDS))
  for (const change of [{ member: null }, { member: [] }, { member: { user: {} } }, { member: { user: null } }, { member: { user: { id: "301" } } }, { member: { user_id: "301" } }, { user: {} }, { user: null }, { user: { id: "301" } }]) assert.throws(() => h.snapshotStreamInviteVoice(voice(change), IDS))
})

test("voice and generic record limits apply independently to each captured observation", async () => {
  const h = await helper()
  const base = voice({ future: "" }), overhead = Buffer.byteLength(JSON.stringify(base), "utf8")
  const boundary = { ...base, future: "x".repeat(65536 - overhead) }
  const first = h.snapshotStreamInviteVoice(boundary, IDS)
  h.assertStreamInviteVoiceMatches(first, h.snapshotStreamInviteVoice(boundary, IDS))
  assert.throws(() => h.snapshotStreamInviteVoice({ ...boundary, future: `${boundary.future}x` }, IDS))
  const generic = { value: "x".repeat(8388608 - Buffer.byteLength(JSON.stringify({ value: "" }))) }
  const copied = h.captureStreamInviteValue(generic)
  assert.equal(Object.isFrozen(copied), true)
  assert.equal(copied.value.length, generic.value.length)
  assert.throws(() => h.captureStreamInviteData({ value: `${generic.value}x` }))
  let deep: unknown = null
  for (let count = 0; count < 16; count++) deep = { child: deep }
  h.captureStreamInviteData(deep)
  assert.throws(() => h.captureStreamInviteData({ child: deep }))
  h.captureStreamInviteData(Array(1000).fill(null))
  assert.throws(() => h.captureStreamInviteData(Array(1001).fill(null)))
  const keys = Object.fromEntries(Array.from({ length: 128 }, (_, index) => [String(index), null]))
  h.captureStreamInviteData(keys)
  assert.throws(() => h.captureStreamInviteData({ ...keys, extra: null }))
  const original = { nested: ["exact"] }, detached = h.captureStreamInviteData(original)
  original.nested[0] = "changed"
  assert.equal(detached.nested[0], "exact")
  assert.equal(Object.isFrozen(detached), false)
})

test("access proof adds CONNECT to complete compiler evidence without importing moderator or unknown-bit policy", async () => {
  const h = await helper()
  const proof = h.proveStreamInviteBotAccess({ guildId: "100", channelId: "200", channel: channel(), access: access({ unknownPermissionBits: (1n << 62n).toString() }) })
  assert.deepEqual(proof, { channelType: 2, complete: true, viewChannel: true, connect: true, createInstantInvite: true, requiredPermissions: ["VIEW_CHANNEL", "CONNECT", "CREATE_INSTANT_INVITE"], effectivePermissions: "1049601", unknownPermissionBits: "4611686018427387904" })
  assert.equal(Object.isFrozen(proof.requiredPermissions), true)
  for (const permission of ["VIEW_CHANNEL", "CONNECT", "CREATE_INSTANT_INVITE"] as const) {
    assert.throws(() => h.proveStreamInviteBotAccess({ guildId: "100", channelId: "200", channel: channel(), access: access({ effectivePermissionNames: access().effectivePermissionNames.filter(name => name !== permission) }) }))
    assert.throws(() => h.proveStreamInviteBotAccess({ guildId: "100", channelId: "200", channel: channel(), access: access({ effectivePermissions: (BigInt(access().effectivePermissions) & ~P[permission]).toString() }) }))
  }
  for (const change of [{ id: "201" }, { guild_id: "101" }, { type: 13 }, { flags: 131072 }, { flags: -1 }, { permission_overwrites: undefined }, { permission_overwrites: [{ id: "100", type: 0, allow: "1", deny: "1" }] }, { permission_overwrites: [{ id: "100", type: 0, allow: "0", deny: "0" }, { id: "100", type: 0, allow: "0", deny: "0" }] }]) assert.throws(() => h.proveStreamInviteBotAccess({ guildId: "100", channelId: "200", channel: channel(change), access: access() }))
  for (const change of [{ complete: false }, { viewChannel: false }, { createInstantInvite: false }, { effectivePermissions: "01049601" }, { unknownPermissionBits: "-1" }, { effectivePermissionNames: ["CONNECT", "VIEW_CHANNEL", "CREATE_INSTANT_INVITE", "CONNECT"] }]) assert.throws(() => h.proveStreamInviteBotAccess({ guildId: "100", channelId: "200", channel: channel(), access: access(change as never) }))
})

test("stream target proof needs independent own type and subject and refuses opposite aliases", async () => {
  const h = await helper()
  assert.deepEqual(h.assertStreamInviteTarget(invite(), IDS), { ...IDS, targetType: 1, basis: "reported-stream-target" })
  for (const change of [{ target_application: null }, { target_application_id: null }, { target_user_id: "300" }, { target_channel_id: "200", target_message_id: null }, { member: { user: { id: "300", username: "private-name" } }, user: { id: "300" } }]) h.assertStreamInviteTarget(invite(change), IDS)
  for (const change of [{ target_type: null }, { target_type: 2 }, { target_type: 3 }, { target_user: null }, { target_user: {} }, { target_user: { id: "301" } }, { target_user_id: "301" }, { target_user_id: null }, { target_application: {} }, { target_application_id: "400" }, { target_channel_id: "201" }, { target_message_id: "500" }, { guild_id: "101" }, { channel: { id: "200", type: 13 } }, { channel: { id: "201" } }, { channel: { id: "200", guild_id: "101" } }, { user: { id: "301" } }, { member: { user: { id: "301" } } }]) assert.throws(() => h.assertStreamInviteTarget(invite(change), IDS))
  for (const key of ["target_type", "target_user"]) {
    const raw = invite(); delete raw[key]
    assert.throws(() => h.assertStreamInviteTarget(raw, IDS))
  }
  const raw = invite({ future: "" }), overhead = Buffer.byteLength(JSON.stringify(raw))
  h.assertStreamInviteTarget({ ...raw, future: "x".repeat(262144 - overhead) }, IDS)
  assert.throws(() => h.assertStreamInviteTarget({ ...raw, future: "x".repeat(262144 - overhead + 1) }, IDS))
})

test("voice access and target hostile graphs fail with fixed sanitized errors and zero callbacks", async () => {
  const h = await helper()
  let callbacks = 0
  const hostile = new Proxy({}, { ownKeys() { callbacks++; return [] } })
  const snapshot = h.snapshotStreamInviteVoice(voice(), IDS)
  for (const run of [() => h.snapshotStreamInviteVoice(hostile, IDS), () => h.snapshotStreamInviteVoice(voice(), hostile as never), () => h.proveStreamInviteBotAccess({ guildId: "100", channelId: "200", channel: hostile, access: access() }), () => h.assertStreamInviteTarget(invite({ target_user: Object.defineProperty({}, "id", { enumerable: true, get() { callbacks++; return "300" } }) }), IDS), () => h.assertStreamInviteVoiceMatches(snapshot, hostile as never)]) {
    assert.throws(run, (error: unknown) => {
      assert.ok(error instanceof h.StreamInviteEvidenceError)
      assert.doesNotMatch(error.message, /private|300|200|100|reason|payload/u)
      assert.equal(Object.hasOwn(error, "cause"), false)
      return true
    })
  }
  assert.equal(callbacks, 0)
})

test("unknown permission evidence retains future bits beyond snowflake width", async () => {
  const h = await helper(), unknown = (1n << 100n).toString()
  const effectivePermissions = (BigInt(access().effectivePermissions) | (1n << 100n)).toString()
  const proof = h.proveStreamInviteBotAccess({ guildId: "100", channelId: "200", channel: channel({ permission_overwrites: [{ id: "100", type: 0, allow: unknown, deny: "0" }] }), access: access({ effectivePermissions, unknownPermissionBits: unknown }) })
  assert.equal(proof.unknownPermissionBits, "1267650600228229401496703205376")
  assert.equal(proof.effectivePermissions, "1267650600228229401496704254977")
})

test("recognized profile expansions are excluded from private freshness without erasing identity contradictions", async () => {
  const h = await helper(), before = h.snapshotStreamInviteVoice(voice(), IDS)
  const after = h.snapshotStreamInviteVoice(voice({ profile: { user_id: "300", user: { id: "300", username: "private-profile-name" }, avatar: "private-profile-image" } }), IDS)
  h.assertStreamInviteVoiceMatches(before, after)
  assert.doesNotMatch(JSON.stringify(h.streamInviteVoiceWitness(after)), /profile|avatar|private-profile/u)
  for (const profile of [null, { user_id: "301" }, { id: "301" }, { user: { id: "301" } }]) assert.throws(() => h.snapshotStreamInviteVoice(voice({ profile }), IDS))
})

test("selection rejects malformed outer key Unicode without consuming unrelated legacy values", async () => {
  const h = await helper()
  assert.throws(() => h.classifyInviteCreationSelection({ ["\uD800"]: null }), h.StreamInviteEvidenceError)
  assert.equal(h.classifyInviteCreationSelection({ acceptance: { legacy: undefined } }), "ordinary")
})
