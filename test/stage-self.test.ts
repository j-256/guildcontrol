import assert from "node:assert/strict"
import test from "node:test"
import { snapshotStageParticipantVoice } from "../src/stage-participant.js"

async function helper() { const module = await import("../src/stage-self.js").catch(() => null); assert.ok(module, "pure self Stage helper must exist"); return module }
const IDS = { guildId: "300", channelId: "400", userId: "200" }
const NOW = "2026-11-17T12:00:00.123456789Z"
function raw() { return { guild_id: IDS.guildId, channel_id: IDS.channelId, user_id: IDS.userId, session_id: "private-session", mute: false, deaf: false, self_mute: true, self_deaf: false, self_video: false, self_stream: null, suppress: true, request_to_speak_timestamp: NOW as string | null, future: { private: "private-value" } } }
function snapshot() { return snapshotStageParticipantVoice(raw(), IDS) }

test("self Stage sparse selectors preserve presence and normalize compound nanosecond intent", async () => {
  const h = await helper()
  assert.deepEqual(h.normalizeStageSelfIds({ guildId: "300", channelId: "400" }), { guildId: "300", channelId: "400" })
  assert.deepEqual(h.normalizeStageSelfSelection({ suppressed: false }), { suppressed: false })
  assert.deepEqual(h.normalizeStageSelfSelection({ requestToSpeakTimestamp: null }), { requestToSpeakTimestamp: null })
  assert.deepEqual(h.normalizeStageSelfSelection({ suppressed: true, requestToSpeakTimestamp: "2026-11-17T13:00:00.123456789+01:00" }), { suppressed: true, requestToSpeakTimestamp: NOW })
  const value = h.normalizeStageSelfSelection({ requestToSpeakTimestamp: NOW })
  assert.equal(Object.hasOwn(value, "suppressed"), false)
  assert.equal(Object.isFrozen(value), true)
  for (const bad of [{}, { suppressed: null }, { suppressed: undefined }, { requestToSpeakTimestamp: undefined }, { requestToSpeakTimestamp: false }, { requestToSpeakTimestamp: "2026-02-31T00:00:00Z" }, { requestToSpeakTimestamp: "2026-01-01T00:00:00.1234567890Z" }, { suppress: true }, { suppressed: true, userId: "200" }]) assert.throws(() => h.normalizeStageSelfSelection(bad))
  for (const bad of [{ guildId: "0300", channelId: "400" }, { guildId: "300", channelId: "400", userId: "200" }, { guildId: "18446744073709551616", channelId: "400" }]) assert.throws(() => h.normalizeStageSelfIds(bad))
})

test("self Stage selectors and captures refuse unsafe own graphs without callbacks", async () => {
  const h = await helper(); let callbacks = 0
  const getter = Object.defineProperty({}, "suppressed", { enumerable: true, get() { callbacks++; return true } })
  const proxy = new Proxy({ suppressed: true }, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return ["suppressed"] } })
  for (const bad of [getter, proxy, Object.create({ suppressed: true }), { suppressed: true, toJSON() { callbacks++; return {} } }, { suppressed: true, extra: new Proxy({}, { ownKeys() { callbacks++; return [] } }) }]) assert.throws(() => h.normalizeStageSelfSelection(bad))
  const cycle: any = {}; cycle.self = cycle
  for (const bad of [cycle, [,], { value: NaN }, { value: -0 }, { value: undefined }]) assert.throws(() => h.captureStageSelfData(bad))
  const owned = h.captureStageSelfValue({ array: [{ value: "original" }] }); assert.equal(Object.isFrozen(owned.array[0]), true)
  assert.equal(callbacks, 0)
})

test("self Stage comparison requires exact selected and preserved state for each sparse and compound mode", async () => {
  const h = await helper(), before = snapshot()
  const cases = [{ suppressed: false }, { requestToSpeakTimestamp: null }, { requestToSpeakTimestamp: "2026-11-18T12:00:00.123456789Z" }, { suppressed: false, requestToSpeakTimestamp: null }, { suppressed: false, requestToSpeakTimestamp: "2026-11-18T12:00:00.123456789Z" }]
  for (const selection of cases) {
    const after = raw(); if (Object.hasOwn(selection, "suppressed")) after.suppress = selection.suppressed!
    if (Object.hasOwn(selection, "requestToSpeakTimestamp")) after.request_to_speak_timestamp = selection.requestToSpeakTimestamp!
    const compared = h.compareStageSelfVoice(before, h.snapshotStageSelfVoice(after, IDS), selection)
    assert.equal(compared.matched, true); assert.equal(compared.selectedFieldsMatched, true); assert.equal(compared.preservedFieldsMatched, true); assert.equal(compared.serverAssignedRequestTimeVerified, false)
    assert.equal(compared.suppression, Object.hasOwn(selection, "suppressed") ? "selected" : "preserved")
    const compiled = h.compileStageSelfPostcondition(selection)
    assert.deepEqual(compiled.selectedFields, Object.keys(selection)); assert.equal(compiled.preserveUnknownRemainder, true)
    for (const drift of ["suppression", "request", "session", "flag", "guild", "unknown"] as const) {
      const changed = structuredClone(after)
      if (drift === "suppression") changed.suppress = !changed.suppress
      if (drift === "request") changed.request_to_speak_timestamp = changed.request_to_speak_timestamp === null ? NOW : null
      if (drift === "session") changed.session_id = "changed-private-session"
      if (drift === "flag") changed.self_video = true
      if (drift === "guild") delete (changed as any).guild_id
      if (drift === "unknown") changed.future.private = "changed"
      assert.throws(() => h.compareStageSelfVoice(before, h.snapshotStageSelfVoice(changed, IDS), selection), drift)
    }
  }
})

test("self Stage exact instant comparisons accept equivalent spelling and reject one nanosecond without readback future policy", async () => {
  const h = await helper(), before = snapshot(), after = raw(), selection = { requestToSpeakTimestamp: "2000-01-01T00:00:00.123456789Z" }
  after.request_to_speak_timestamp = "2000-01-01T01:00:00.123456789+01:00"
  assert.equal(h.compareStageSelfVoice(before, h.snapshotStageSelfVoice(after, IDS), selection).matched, true)
  after.request_to_speak_timestamp = "2000-01-01T00:00:00.123456790Z"
  assert.throws(() => h.compareStageSelfVoice(before, h.snapshotStageSelfVoice(after, IDS), selection))
  after.request_to_speak_timestamp = "2026-11-17T13:00:00.123456789+01:00"
  assert.equal(h.compareStageSelfVoice(before, h.snapshotStageSelfVoice(after, IDS), { suppressed: true }).matched, true)
  assert.equal(h.stageSelfSelectionMatches(before, { requestToSpeakTimestamp: "2026-11-17T13:00:00.123456789+01:00" }), true)
  assert.equal(h.stageSelfSelectionMatches(before, { suppressed: false }), false)
  assert.equal(h.stageSelfSelectionMatches(before, { suppressed: true, requestToSpeakTimestamp: null }), false)
})

test("self Stage snapshot validation refuses forged private witnesses and exposes only existing qualified public projection", async () => {
  const h = await helper(), before = snapshot()
  for (const mutation of ["canonical", "count", "unknown", "member", "keys"] as const) {
    const forged = structuredClone(before) as any
    if (mutation === "canonical") forged.requestTimestampCanonical = null
    if (mutation === "count") forged.unknownFieldCount = 0
    if (mutation === "unknown") forged.rawRemainder.suppress = false
    if (mutation === "member") forged.memberObserved = "true"
    if (mutation === "keys") forged.extra = true
    assert.throws(() => h.compareStageSelfVoice(forged, before, { suppressed: true }))
    assert.throws(() => h.stageSelfSelectionMatches(forged, { suppressed: true }))
  }
  const view = h.stageSelfVoiceView(before)
  assert.doesNotMatch(JSON.stringify(view), /private-session|private-value|rawRemainder|requestTimestampCanonical/)
  assert.equal(view.flags.selfStream.state, "null"); assert.equal(view.uninterruptedSessionVerified, false)
})

test("self Stage sampled deadline is inclusive exact and horizon free", async () => {
  const h = await helper(), sample = Date.parse("2026-11-17T12:00:00.000Z")
  for (const timestamp of ["2026-11-17T12:00:00Z", "2026-11-17T13:00:00+01:00", "2026-11-17T12:00:00.000000001Z", "9999-12-31T23:59:59.999999999Z"]) assert.doesNotThrow(() => h.assertStageSelfRequestDeadline({ requestToSpeakTimestamp: timestamp }, sample))
  assert.throws(() => h.assertStageSelfRequestDeadline({ requestToSpeakTimestamp: "2026-11-17T11:59:59.999999999Z" }, sample))
  for (const now of [NaN, Infinity, sample + 0.1, "0", { valueOf() { throw new Error("must not run") } }]) assert.throws(() => h.assertStageSelfRequestDeadline({ requestToSpeakTimestamp: NOW }, now as never))
  for (const selection of [{ suppressed: false }, { requestToSpeakTimestamp: null }]) assert.doesNotThrow(() => h.assertStageSelfRequestDeadline(selection, sample))
})

test("self Stage dispatch uses pinned native time without callback or timeout horizon", async () => {
  const h = await helper(), original = Date.now; let callbacks = 0
  try { Date.now = () => { callbacks++; return Date.parse("0001-01-01T00:00:00Z") }
    assert.throws(() => h.assertStageSelfDispatchDeadline({ requestToSpeakTimestamp: "2000-01-01T00:00:00Z" }))
    h.assertStageSelfDispatchDeadline({ requestToSpeakTimestamp: "9999-12-31T23:59:59.999999999Z" })
    h.assertStageSelfDispatchDeadline({ suppressed: true }); h.assertStageSelfDispatchDeadline({ requestToSpeakTimestamp: null })
  } finally { Date.now = original }
  assert.equal(callbacks, 0)
})

test("self Stage native request options preserve private cancellation and refuse caller callbacks", async () => {
  const h = await helper(), controller = new AbortController(); let callbacks = 0
  const options = h.captureStageSelfRequestOptions({ signal: controller.signal })
  assert.notEqual(options.signal, controller.signal); assert.equal(Object.isFrozen(options), true)
  Object.defineProperty(controller.signal, "aborted", { configurable: true, get() { callbacks++; return false } })
  controller.abort(new Proxy(new Error("private-reason"), { getPrototypeOf() { callbacks++; return Error.prototype } }))
  assert.equal(options.signal!.aborted, true)
  assert.throws(() => h.captureStageSelfRequestOptions(Object.defineProperty({}, "signal", { get() { callbacks++; return controller.signal } })))
  assert.equal(callbacks, 0)
})
