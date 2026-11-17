import assert from "node:assert/strict"
import test from "node:test"

import { STAGE_PARTICIPANT_LIMITS, captureStageParticipantData, captureStageParticipantValue, captureStageParticipantRequestOptions, normalizeStageParticipantIds, snapshotStageParticipantVoice, stageParticipantVoiceView, compileStageParticipantPostcondition, compareStageParticipantVoice } from "../src/stage-participant.js"

const IDS = { guildId: "100", channelId: "200", userId: "300" }
const BEFORE_TIME = "2020-01-02T03:04:05.123456789+02:00"
const EQUIVALENT_TIME = "2020-01-02T01:04:05.123456789Z"
function voice(changes: Record<string, unknown> = {}) {
  return { guild_id: "100", channel_id: "200", user_id: "300", session_id: "private-session", mute: false, deaf: false, self_mute: true, self_deaf: false, self_video: true, self_stream: false, suppress: true, request_to_speak_timestamp: BEFORE_TIME, ...changes }
}

test("strict snapshots retain exact private session and raw timestamp with a lossless private instant", () => {
  const snapshot = snapshotStageParticipantVoice(voice({ future: { rows: [2, 1] }, member: { user: { id: "300", bot: true, username: "private-profile" } } }), IDS)
  assert.equal(snapshot.sessionId, "private-session")
  assert.deepEqual(snapshot.requestToSpeakTimestamp, { state: "reported", value: BEFORE_TIME })
  assert.equal(snapshot.requestTimestampCanonical, EQUIVALENT_TIME)
  assert.deepEqual(snapshot.rawRemainder, { future: { rows: [2, 1] } })
  assert.equal(snapshot.unknownFieldCount, 1)
  assert.equal(Object.isFrozen(snapshot.rawRemainder), true)
  const view = stageParticipantVoiceView(snapshot)
  assert.equal(view.sessionObserved, true); assert.equal(view.memberExpansionOmittedCount, 1)
  assert.equal(view.uninterruptedSessionVerified, false)
  assert.doesNotMatch(JSON.stringify(view), /private-session|private-profile|rawRemainder|requestTimestampCanonical|username|"bot"/u)
})

test("guild and self stream provenance preserve omission null and reported states without defaulting", () => {
  for (const guild of [undefined, null, "100"]) for (const stream of [undefined, null, false, true]) {
    const raw: Record<string, unknown> = voice({ guild_id: guild, self_stream: stream })
    if (guild === undefined) delete raw.guild_id
    if (stream === undefined) delete raw.self_stream
    const snapshot = snapshotStageParticipantVoice(raw, IDS)
    assert.deepEqual(snapshot.guild, guild === undefined ? { state: "omitted" } : guild === null ? { state: "null" } : { state: "reported", value: guild })
    assert.deepEqual(snapshot.flags.selfStream, stream === undefined ? { state: "omitted" } : stream === null ? { state: "null" } : { state: "reported", value: stream })
    assert.equal(snapshot.schemaQualifiedOmissions.length, Number(guild === undefined) + Number(stream === undefined))
  }
  assert.throws(() => snapshotStageParticipantVoice(voice({ guild_id: "101" }), IDS))
})

test("every supported suppression and target-kind matrix edge remains explicit and lossless", () => {
  for (const botKind of ["bot", "non-bot", "unknown"] as const) for (const beforeTime of [null, BEFORE_TIME]) {
    const before = snapshotStageParticipantVoice(voice({ request_to_speak_timestamp: beforeTime }), IDS)
    const selected = { suppressed: true, botKind }
    assert.equal(compileStageParticipantPostcondition(selected).requestTimestampPolicy, "null")
    assert.equal(compileStageParticipantPostcondition(selected).kindUnverified, botKind === "unknown")
    assert.equal(compileStageParticipantPostcondition(selected).serverAssignedRequestTimeVerified, false)
    assert.equal(compareStageParticipantVoice(before, snapshotStageParticipantVoice(voice({ request_to_speak_timestamp: null }), IDS), selected).requestTimestampVariant, "null")
    assert.throws(() => compareStageParticipantVoice(before, snapshotStageParticipantVoice(voice(), IDS), selected))
    for (const afterTime of [null, EQUIVALENT_TIME, "2021-02-03T00:00:00.000000001Z"]) {
      const after = snapshotStageParticipantVoice(voice({ suppress: false, request_to_speak_timestamp: afterTime }), IDS)
      const accepted = botKind === "unknown" && (afterTime !== null || beforeTime === null) || botKind === "non-bot" && afterTime !== null || botKind === "bot" && (beforeTime === null ? afterTime === null : afterTime === EQUIVALENT_TIME)
      if (accepted) assert.equal(compareStageParticipantVoice(before, after, { suppressed: false, botKind }).matched, true)
      else assert.throws(() => compareStageParticipantVoice(before, after, { suppressed: false, botKind }))
    }
  }
  const before = snapshotStageParticipantVoice(voice(), IDS)
  assert.throws(() => compareStageParticipantVoice(before, snapshotStageParticipantVoice(voice({ suppress: false, request_to_speak_timestamp: EQUIVALENT_TIME.replace("789", "788") }), IDS), { suppressed: false, botKind: "bot" }))
})

test("unselected identity session guild flags and unknown remainder drift always refuse", () => {
  const baseline = voice({ future: { rows: [2, 1] } })
  const before = snapshotStageParticipantVoice(baseline, IDS)
  for (const change of [{ session_id: "another-private-session" }, { guild_id: null }, { mute: true }, { deaf: true }, { self_mute: false }, { self_deaf: true }, { self_video: false }, { self_stream: null }, { future: { rows: [1, 2] } }]) assert.throws(() => compareStageParticipantVoice(before, snapshotStageParticipantVoice({ ...baseline, ...change, suppress: false }, IDS), { suppressed: false, botKind: "unknown" }))
  const after = snapshotStageParticipantVoice({ ...baseline, suppress: false, member: { user: { id: "300", username: "private-expanded" } } }, IDS)
  assert.equal(compareStageParticipantVoice(before, after, { suppressed: false, botKind: "unknown" }).matched, true)
})

test("missing malformed disconnected or contradictory own voice fields never become supported state", () => {
  for (const field of ["channel_id", "user_id", "session_id", "deaf", "mute", "self_deaf", "self_mute", "self_video", "suppress", "request_to_speak_timestamp"]) {
    const missing: Record<string, unknown> = voice(); delete missing[field]
    assert.throws(() => snapshotStageParticipantVoice(missing, IDS))
  }
  for (const change of [{ channel_id: null }, { channel_id: "201" }, { user_id: "0300" }, { session_id: "" }, { self_video: null }, { self_stream: 1 }, { request_to_speak_timestamp: "2026-02-30T00:00:00Z" }, { request_to_speak_timestamp: "2020-01-01T00:00:00.1234567890Z" }, { member: null }, { member: [] }, { member: { user: {} } }, { member: { user: { id: "301" } } }]) assert.throws(() => snapshotStageParticipantVoice(voice(change), IDS))
  assert.equal(snapshotStageParticipantVoice(voice({ member: {} }), IDS).memberObserved, true)
})

test("request provider and options captures reject callback graphs without executing them", () => {
  let callbacks = 0
  const original = { nested: ["exact"] }, captured = captureStageParticipantValue(original)
  original.nested[0] = "changed"; assert.equal(captured.nested[0], "exact"); assert.equal(Object.isFrozen(captured.nested), true)
  for (const value of [new Proxy({}, { ownKeys() { callbacks++; return [] } }), Object.defineProperty({}, "user_id", { enumerable: true, get() { callbacks++; return "300" } }), Object.create(IDS), { toJSON() { callbacks++; return {} } }, [,,]]) assert.throws(() => captureStageParticipantData(value))
  assert.deepEqual(normalizeStageParticipantIds(IDS), IDS)
  for (const value of [{ ...IDS, extra: true }, { ...IDS, guildId: "0100" }, new Proxy(IDS, { getPrototypeOf() { callbacks++; return Object.prototype } })]) assert.throws(() => normalizeStageParticipantIds(value))
  const controller = new AbortController(), options = captureStageParticipantRequestOptions({ signal: controller.signal })
  assert.notEqual(options.signal, controller.signal); assert.equal(Object.isFrozen(options), true); assert.equal(Object.isFrozen(options.signal), false)
  Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } }); controller.abort()
  assert.equal(Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!.call(options.signal), true)
  assert.throws(() => captureStageParticipantRequestOptions(Object.defineProperty({}, "signal", { get() { callbacks++; return controller.signal }, enumerable: true })))
  assert.equal(callbacks, 0)
})

test("all guild and stream provenance transitions are exact while member expansion remains excluded", () => {
  for (const guild of [undefined, null, "100"]) for (const stream of [undefined, null, false, true]) {
    const raw: Record<string, unknown> = voice({ guild_id: guild, self_stream: stream, request_to_speak_timestamp: null })
    if (guild === undefined) delete raw.guild_id
    if (stream === undefined) delete raw.self_stream
    const before = snapshotStageParticipantVoice(raw, IDS)
    assert.equal(compareStageParticipantVoice(before, before, { suppressed: true, botKind: "unknown" }).matched, true)
    for (const changed of [{ ...raw, guild_id: guild === null ? "100" : null }, { ...raw, self_stream: stream === null ? false : null }]) assert.throws(() => compareStageParticipantVoice(before, snapshotStageParticipantVoice(changed, IDS), { suppressed: true, botKind: "unknown" }))
  }
  const before = snapshotStageParticipantVoice(voice({ suppress: false }), IDS)
  const after = snapshotStageParticipantVoice(voice({ suppress: false, member: { user: { id: "300", bot: false, username: "private-human-name" } } }), IDS)
  const observed = compareStageParticipantVoice(before, after, { suppressed: false, botKind: "unknown" })
  assert.equal(observed.kindUnverified, true); assert.equal(observed.serverAssignedRequestTimeVerified, false)
})

test("forged snapshots and postcondition selectors cannot synthesize observations or execute callbacks", () => {
  const before = snapshotStageParticipantVoice(voice({ request_to_speak_timestamp: null }), IDS)
  let callbacks = 0
  for (const changed of [
    { ...before, requestTimestampCanonical: EQUIVALENT_TIME },
    { ...before, unknownFieldCount: 9 },
    { ...before, guild: { state: "omitted", value: "100" } },
    { ...before, rawRemainder: { suppress: true } },
    { ...before, extra: true },
    Object.defineProperty({ ...before }, "sessionId", { get() { callbacks++; return "private-session" }, enumerable: true }),
    new Proxy(before, { ownKeys() { callbacks++; return [] } }),
  ]) {
    assert.throws(() => stageParticipantVoiceView(changed as never))
    assert.throws(() => compareStageParticipantVoice(before, changed as never, { suppressed: true, botKind: "unknown" }))
  }
  for (const selection of [{ suppressed: true, botKind: "human" }, { suppressed: null, botKind: "bot" }, { suppressed: true, botKind: "unknown", allowDrift: true }, new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype } })]) assert.throws(() => compileStageParticipantPostcondition(selection as never))
  assert.equal(callbacks, 0)
  assert.equal(Object.isFrozen(compileStageParticipantPostcondition({ suppressed: false, botKind: "unknown" })), true)
})

test("opaque session text is exact and locally bounded without inferred session format", () => {
  const exact = " Cafe\u0301\n"
  assert.equal(snapshotStageParticipantVoice(voice({ session_id: exact }), IDS).sessionId, exact)
  assert.equal(snapshotStageParticipantVoice(voice({ session_id: "x".repeat(STAGE_PARTICIPANT_LIMITS.sessionCodeUnits) }), IDS).sessionId.length, STAGE_PARTICIPANT_LIMITS.sessionCodeUnits)
  for (const session_id of [null, "", "x".repeat(STAGE_PARTICIPANT_LIMITS.sessionCodeUnits + 1), "\uD800"]) assert.throws(() => snapshotStageParticipantVoice(voice({ session_id }), IDS))
  for (const field of ["mute", "deaf", "self_mute", "self_deaf", "self_video", "suppress"]) assert.throws(() => snapshotStageParticipantVoice(voice({ [field]: 0 }), IDS))
})

test("raw voice and general graph bounds reject whole evidence without a hidden before-after cap", () => {
  const raw = { ...voice({ request_to_speak_timestamp: null }), future: "" }
  const overhead = Buffer.byteLength(JSON.stringify(raw), "utf8")
  const boundary = { ...raw, future: "x".repeat(STAGE_PARTICIPANT_LIMITS.responseBytes - overhead) }
  const before = snapshotStageParticipantVoice(boundary, IDS)
  assert.equal(compareStageParticipantVoice(before, before, { suppressed: true, botKind: "bot" }).matched, true)
  boundary.future = "changed"
  assert.equal((before.rawRemainder.future as string).length, STAGE_PARTICIPANT_LIMITS.responseBytes - overhead)
  assert.throws(() => snapshotStageParticipantVoice({ ...raw, future: "x".repeat(STAGE_PARTICIPANT_LIMITS.responseBytes - overhead + 1) }, IDS))
  let deep: unknown = null
  for (let depth = 0; depth < STAGE_PARTICIPANT_LIMITS.depth; depth++) deep = { nested: deep }
  captureStageParticipantData(deep); assert.throws(() => captureStageParticipantData({ nested: deep }))
  const keys = Object.fromEntries(Array.from({ length: STAGE_PARTICIPANT_LIMITS.keys }, (_, index) => [String(index), null]))
  captureStageParticipantData(keys); assert.throws(() => captureStageParticipantData({ ...keys, extra: null }))
  captureStageParticipantData(Array(STAGE_PARTICIPANT_LIMITS.array).fill(null)); assert.throws(() => captureStageParticipantData(Array(STAGE_PARTICIPANT_LIMITS.array + 1).fill(null)))
  const nodes = [...Array.from({ length: 16 }, () => Array(1_000).fill(null)), Array(366).fill(null)]
  captureStageParticipantData(nodes); nodes[16]!.push(null); assert.throws(() => captureStageParticipantData(nodes))
  const textOverhead = Buffer.byteLength(JSON.stringify({ text: "" }), "utf8")
  captureStageParticipantData({ text: "x".repeat(STAGE_PARTICIPANT_LIMITS.bytes - textOverhead) })
  assert.throws(() => captureStageParticipantData({ text: "x".repeat(STAGE_PARTICIPANT_LIMITS.bytes - textOverhead + 1) }))
  assert.throws(() => captureStageParticipantData({ future: -0 }))
})

test("native options reject hostile prototypes Proxy internals and private abort causes without callbacks", () => {
  let callbacks = 0
  const hostile = new AbortController().signal
  Object.setPrototypeOf(hostile, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
  const internal = new AbortController().signal
  Object.defineProperty(internal, Symbol("private-internal"), { value: new Proxy(() => undefined, { get() { callbacks++; return undefined } }) })
  for (const signal of [hostile, internal]) assert.throws(() => captureStageParticipantRequestOptions({ signal }))
  const controller = new AbortController(); controller.abort(new Error("private-abort-marker"))
  assert.throws(() => captureStageParticipantRequestOptions({ signal: controller.signal }), error => {
    assert(error instanceof RangeError); assert.equal(error.cause, undefined); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-abort-marker/u); return true
  })
  assert.equal(callbacks, 0)
})
