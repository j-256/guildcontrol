import assert from "node:assert/strict"
import test from "node:test"

import { captureStageAssociationData, captureStageAssociationRequestOptions, captureStageAssociationValue, normalizeStageAssociationTopic, projectAssociatedStage, snapshotStageAssociationEvent, stageAssociationEventView, compileStageAssociationMatrix, compareStageAssociationEvent, StageAssociationEvidenceError } from "../src/stage-event-association.js"

const EXPECTED = { guildId: "100", channelId: "200", scheduledEventId: "300" }
function stage(change: Record<string, unknown> = {}) { return { id: "400", guild_id: "100", channel_id: "200", topic: "Topic", privacy_level: 2, discoverable_disabled: true, guild_scheduled_event_id: "300", ...change } }
function event(change: Record<string, unknown> = {}) { return { id: "300", guild_id: "100", channel_id: "200", name: "Cafe\u0301", status: 1, entity_type: 1, privacy_level: 2, entity_id: null, scheduled_start_time: "2020-01-02T03:04:05.123+02:00", scheduled_end_time: null, recurrence_rule: null, entity_metadata: null, description: null, image: null, creator_id: null, guild_scheduled_event_exceptions: [], ...change } }

test("capture closes graphs and private native options preserve cancellation without callbacks", () => {
  const original = { unknown: { values: [1, null, "Cafe\u0301"] } }
  const captured = captureStageAssociationValue(original); original.unknown.values[0] = 2
  assert.equal(captured.unknown.values[0], 1)
  assert.equal(Object.isFrozen(captured.unknown.values), true)
  let callbacks = 0
  const getter = Object.defineProperty({}, "unknown", { enumerable: true, get() { callbacks++; return 1 } })
  for (const raw of [getter, new Proxy({}, { ownKeys() { callbacks++; return [] } }), { toJSON() { callbacks++; return {} } }, { values: Array(1) }]) assert.throws(() => captureStageAssociationData(raw))
  const controller = new AbortController(); const options = captureStageAssociationRequestOptions({ signal: controller.signal })
  assert.notEqual(options.signal, controller.signal); assert.equal(Object.isFrozen(options), true); assert.equal(Object.isFrozen(options.signal), false)
  assert.equal(Reflect.set(options, "signal", new AbortController().signal), false)
  Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } }); controller.abort()
  assert.equal(Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!.call(options.signal), true)
  const hostile = new AbortController().signal
  Object.setPrototypeOf(hostile, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype }, get() { callbacks++; return undefined } }))
  assert.throws(() => captureStageAssociationRequestOptions({ signal: hostile }))
  const overridden = new AbortController().signal
  Object.defineProperty(overridden, "throwIfAborted", { get() { callbacks++; return () => undefined } })
  assert.throws(() => captureStageAssociationRequestOptions({ signal: overridden }))
  assert.equal(callbacks, 0)
})

test("strict Stage projection requires explicit nullable association and preserves observed raw text", () => {
  assert.equal(projectAssociatedStage(stage(), EXPECTED).scheduledEventId, "300")
  assert.equal(projectAssociatedStage(stage({ guild_scheduled_event_id: null }), { guildId: "100", channelId: "200" }).scheduledEventId, null)
  assert.equal(projectAssociatedStage(stage({ topic: " x\n" + "\uD83D\uDE00".repeat(120) }), EXPECTED).topic, " x\n" + "\uD83D\uDE00".repeat(120))
  const missing = stage(); delete (missing as Record<string, unknown>).guild_scheduled_event_id
  for (const raw of [missing, stage({ guild_scheduled_event_id: undefined }), stage({ privacy_level: 1 }), stage({ id: "0400" }), stage({ guild_id: "101" })]) assert.throws(() => projectAssociatedStage(raw, EXPECTED))
})

test("event snapshots preserve qualified omissions nullable ownership and private unknown evidence", () => {
  const raw = event({ creator_id: undefined }); delete (raw as Record<string, unknown>).creator_id
  delete (raw as Record<string, unknown>).guild_scheduled_event_exceptions
  const snapshot = snapshotStageAssociationEvent({ ...raw, creator: { id: "500", username: "private-profile" }, future: { rows: [1, 2] }, image: "private-hash", description: "private-description" }, EXPECTED)
  assert.equal(snapshot.creatorObserved, false); assert.equal(snapshot.creatorId, null)
  assert.equal(snapshot.name, "Cafe\u0301"); assert.equal(snapshot.scheduledStartTime, "2020-01-02T03:04:05.123+02:00")
  assert.equal(snapshot.unknownFieldCount, 1); assert.deepEqual(snapshot.schemaQualifiedOmissions, ["creator_id", "guild_scheduled_event_exceptions"])
  const view = stageAssociationEventView(snapshot)
  assert.doesNotMatch(JSON.stringify(view), /private-|rawRemainder|future|username/u)
  assert.deepEqual(view.image, { state: "present" }); assert.deepEqual(view.description, { state: "present" })
})

test("fixed start matrix permits only declared effects and resolved complete Stage identity", () => {
  const before = snapshotStageAssociationEvent(event(), EXPECTED)
  const matrix = compileStageAssociationMatrix({ action: "start", before, topic: "Topic", mutates: true })
  const after = snapshotStageAssociationEvent(event({ status: 2, name: "Topic", entity_id: "400" }), EXPECTED)
  const result = compareStageAssociationEvent(matrix, before, after, { returnedStage: projectAssociatedStage(stage(), { ...EXPECTED, topic: "Topic" }) })
  assert.equal(result.matched, true); assert.equal(result.statusVariant, "active"); assert.equal(result.entityIdVariant, "returned-stage-id")
  assert.equal(result.nameVariant, "topic")
  assert.doesNotMatch(JSON.stringify(matrix), /rawRemainder|scheduledStartTime|description|image/u)
  assert.throws(() => compareStageAssociationEvent(matrix, before, after))
})

test("requested topics use code units without rewriting while historical observations remain exact", () => {
  assert.equal(normalizeStageAssociationTopic(" Cafe\u0301 "), " Cafe\u0301 ")
  assert.equal(normalizeStageAssociationTopic("line\n"), "line\n")
  assert.equal(normalizeStageAssociationTopic("\uD83D\uDE00".repeat(50)).length, 100)
  for (const value of ["", " ", "x".repeat(101), "\uD83D\uDE00".repeat(51), "line\u0000", "\uD800"]) assert.throws(() => normalizeStageAssociationTopic(value))
  const observed = snapshotStageAssociationEvent(event({ name: "\n" + "x".repeat(120), description: "\t", scheduled_end_time: "2019-01-01T00:00:00-03:00" }), EXPECTED)
  assert.equal(observed.name, "\n" + "x".repeat(120))
  assert.deepEqual(observed.scheduledEndTime, { state: "present", value: "2019-01-01T00:00:00-03:00" })
})

test("every declared start effect is finite and mutation data cannot widen the matrix", () => {
  const before = snapshotStageAssociationEvent(event({ entity_id: "500" }), EXPECTED)
  const matrix = compileStageAssociationMatrix({ action: "start", before, topic: "Topic", mutates: true })
  const proof = { returnedStage: projectAssociatedStage(stage(), { ...EXPECTED, topic: "Topic" }) }
  for (const status of [1, 2]) for (const name of ["Cafe\u0301", "Topic"]) for (const entity_id of ["500", null, "200", "400"]) {
    const after = snapshotStageAssociationEvent(event({ status, name, entity_id }), EXPECTED)
    assert.equal(compareStageAssociationEvent(matrix, before, after, proof).matched, true)
  }
  for (const change of [{ status: 3 }, { status: 4 }, { name: "Other" }, { entity_id: "999" }]) assert.throws(() => compareStageAssociationEvent(matrix, before, snapshotStageAssociationEvent(event({ entity_id: "500", ...change }), EXPECTED), proof))
  const badAfter = snapshotStageAssociationEvent(event({ status: 3, entity_id: "500" }), EXPECTED)
  assert.throws(() => compareStageAssociationEvent({ ...matrix, permittedStatuses: [1, 2, 3] }, before, badAfter, proof))
  for (const status of [2, 3, 4]) assert.throws(() => compileStageAssociationMatrix({ action: "start", before: snapshotStageAssociationEvent(event({ status }), EXPECTED), topic: "Topic", mutates: true }))
  assert.equal(Object.isFrozen(matrix.permittedEntityIds), true)
})

test("update preserves status entity and exact timestamp spelling while allowing only before or requested name", () => {
  for (const status of [1, 2]) {
    const raw = event({ status, entity_id: "500" })
    const before = snapshotStageAssociationEvent(raw, EXPECTED)
    const matrix = compileStageAssociationMatrix({ action: "update", before, topic: "Topic", mutates: true })
    for (const name of [raw.name, "Topic"]) assert.equal(compareStageAssociationEvent(matrix, before, snapshotStageAssociationEvent({ ...raw, name }, EXPECTED)).matched, true)
    for (const change of [{ status: status === 1 ? 2 : 1 }, { status: 3 }, { entity_id: null }, { entity_id: "400" }, { name: "Other" }, { scheduled_start_time: "2020-01-02T01:04:05.123Z" }]) assert.throws(() => compareStageAssociationEvent(matrix, before, snapshotStageAssociationEvent({ ...raw, ...change }, EXPECTED)))
  }
  for (const status of [3, 4]) assert.throws(() => compileStageAssociationMatrix({ action: "update", before: snapshotStageAssociationEvent(event({ status }), EXPECTED), topic: "Topic", mutates: true }))
})

test("end preserves terminal status and names while nonterminal status can remain or complete", () => {
  for (const status of [1, 2, 3, 4]) {
    const raw = event({ status, entity_id: "500" })
    const before = snapshotStageAssociationEvent(raw, EXPECTED)
    const matrix = compileStageAssociationMatrix({ action: "end", before, mutates: true })
    const allowed = status === 1 || status === 2 ? [status, 3] : [status]
    for (const afterStatus of allowed) for (const entity_id of ["500", null]) assert.equal(compareStageAssociationEvent(matrix, before, snapshotStageAssociationEvent({ ...raw, status: afterStatus, entity_id }, EXPECTED)).matched, true)
    for (const afterStatus of [1, 2, 3, 4].filter(value => !allowed.includes(value))) assert.throws(() => compareStageAssociationEvent(matrix, before, snapshotStageAssociationEvent({ ...raw, status: afterStatus }, EXPECTED)))
    for (const change of [{ name: "Topic" }, { entity_id: "200" }, { scheduled_end_time: "2019-01-01T00:00:00Z" }]) assert.throws(() => compareStageAssociationEvent(matrix, before, snapshotStageAssociationEvent({ ...raw, ...change }, EXPECTED)))
  }
})

test("backend-selected no-op matrices require exact preservation with no returned ID placeholder", () => {
  const before = snapshotStageAssociationEvent(event({ entity_id: "500" }), EXPECTED)
  for (const action of ["start", "update", "end"] as const) {
    const matrix = compileStageAssociationMatrix({ action, before, mutates: false, ...(action === "end" ? {} : { topic: "Topic" }) })
    assert.deepEqual(matrix.permittedStatuses, [1]); assert.deepEqual(matrix.permittedNames, ["before"]); assert.deepEqual(matrix.permittedEntityIds, ["before"])
    assert.equal(matrix.returnedStageId, null)
    assert.equal(compareStageAssociationEvent(matrix, before, before).status, "preserved")
    for (const change of [{ status: 2 }, { status: 3 }, { name: "Topic" }, { entity_id: null }]) assert.throws(() => compareStageAssociationEvent(matrix, before, snapshotStageAssociationEvent(event({ entity_id: "500", ...change }), EXPECTED)))
  }
  for (const action of ["start", "update"] as const) for (const status of [3, 4]) assert.throws(() => compileStageAssociationMatrix({ action, before: snapshotStageAssociationEvent(event({ status }), EXPECTED), mutates: false, topic: "Topic" }))
  for (const status of [1, 2]) for (const action of ["start", "update"] as const) assert.equal(compileStageAssociationMatrix({ action, before: snapshotStageAssociationEvent(event({ status }), EXPECTED), mutates: false, topic: "Topic" }).returnedStageId, null)
})

test("presence changes and every unknown private value are preserved while only named expansions are excluded", () => {
  const raw = event({ creator_id: "500", creator: { id: "500", username: "private-before" }, user_count: 1, image: "private-image", description: "private-description", future: { first: 1, second: ["a", "b"] } })
  const before = snapshotStageAssociationEvent(raw, EXPECTED)
  const matrix = compileStageAssociationMatrix({ action: "update", before, topic: "Topic", mutates: true })
  const after = snapshotStageAssociationEvent({ ...raw, creator: { id: "500", username: "private-after" }, user_count: 999, future: { second: ["a", "b"], first: 1 } }, EXPECTED)
  assert.equal(compareStageAssociationEvent(matrix, before, after).status, "preserved")
  for (const change of [{ description: null }, { image: null }, { creator_id: null }, { future: { first: 1, second: ["b", "a"] } }, { another: "private-unknown" }]) assert.throws(() => compareStageAssociationEvent(matrix, before, snapshotStageAssociationEvent({ ...raw, ...change }, EXPECTED)))
  const missing: Record<string, unknown> = { ...raw }; delete missing.description
  assert.throws(() => compareStageAssociationEvent(matrix, before, snapshotStageAssociationEvent(missing, EXPECTED)))
  assert.doesNotMatch(JSON.stringify(compareStageAssociationEvent(matrix, before, after)), /private-|future|username|user_count":999/u)
})

test("optional creator provenance never inherits embedded ownership and contradictory IDs refuse", () => {
  const absent: Record<string, unknown> = event({ creator: { id: "500", username: "private-profile" } }); delete absent.creator_id
  assert.equal(snapshotStageAssociationEvent(absent, EXPECTED).creatorObserved, false)
  assert.equal(snapshotStageAssociationEvent(absent, EXPECTED).creatorId, null)
  const nullCreator = snapshotStageAssociationEvent({ ...absent, creator_id: null }, EXPECTED)
  assert.equal(nullCreator.creatorObserved, true); assert.equal(nullCreator.creatorId, null)
  assert.throws(() => snapshotStageAssociationEvent(event({ creator_id: "500", creator: { id: "600" } }), EXPECTED))
  assert.throws(() => snapshotStageAssociationEvent(event({ creator_id: "0500" }), EXPECTED))
})

test("required nonrecurrence metadata and reported exceptions are not invented from absence or null", () => {
  for (const field of ["recurrence_rule", "entity_metadata", "entity_id", "scheduled_start_time"]) {
    const missing: Record<string, unknown> = event(); delete missing[field]
    assert.throws(() => snapshotStageAssociationEvent(missing, EXPECTED))
  }
  for (const change of [{ recurrence_rule: {} }, { entity_metadata: {} }, { guild_scheduled_event_exceptions: null }, { guild_scheduled_event_exceptions: [{}] }, { scheduled_start_time: "2020-02-30T00:00:00Z" }, { status: 9 }, { entity_type: 2 }, { privacy_level: 1 }, { channel_id: null }]) assert.throws(() => snapshotStageAssociationEvent(event(change), EXPECTED))
  const missing: Record<string, unknown> = event()
  for (const key of ["creator_id", "description", "image", "scheduled_end_time", "guild_scheduled_event_exceptions"]) delete missing[key]
  const snapshot = snapshotStageAssociationEvent(missing, EXPECTED)
  assert.deepEqual(snapshot.schemaQualifiedOmissions, ["creator_id", "description", "image", "scheduled_end_time", "guild_scheduled_event_exceptions"])
  assert.equal(stageAssociationEventView(snapshot).completeSupportedProjection, false)
})

test("returned Stage resolution demands every own matching identity and cannot use a safe ID alone", () => {
  const before = snapshotStageAssociationEvent(event(), EXPECTED)
  const matrix = compileStageAssociationMatrix({ action: "start", before, topic: "Topic", mutates: true })
  const after = snapshotStageAssociationEvent(event({ entity_id: "400" }), EXPECTED)
  const proof = projectAssociatedStage(stage(), EXPECTED)
  for (const value of [{ id: "400" }, { ...proof, channelId: "201" }, { ...proof, guildId: "101" }, { ...proof, scheduledEventId: null }, { ...proof, topic: "Other" }, { ...proof, privacyLevel: 1 }]) assert.throws(() => compareStageAssociationEvent(matrix, before, after, { returnedStage: value as never }))
  let callbacks = 0
  assert.throws(() => compareStageAssociationEvent(matrix, before, after, { returnedStage: Object.defineProperty({ ...proof }, "id", { enumerable: true, get() { callbacks++; return "400" } }) }))
  assert.equal(callbacks, 0)
})

test("per-result byte limits preserve bounded unknown evidence without a hidden aggregate before-after cap", () => {
  const stageBase = { ...stage(), future: "" }; const stageSize = Buffer.byteLength(JSON.stringify(stageBase), "utf8")
  assert.equal(projectAssociatedStage({ ...stageBase, future: "x".repeat(65_536 - stageSize) }, EXPECTED).unknownFieldCount, 1)
  assert.throws(() => projectAssociatedStage({ ...stageBase, future: "x".repeat(65_537 - stageSize) }, EXPECTED))
  const raw = { ...event(), future: "" }; const baseSize = Buffer.byteLength(JSON.stringify(raw), "utf8")
  const before = snapshotStageAssociationEvent({ ...raw, future: "x".repeat(262_144 - baseSize) }, EXPECTED)
  const matrix = compileStageAssociationMatrix({ action: "end", before, mutates: false })
  assert.equal(compareStageAssociationEvent(matrix, before, before).matched, true)
  assert.throws(() => snapshotStageAssociationEvent({ ...raw, future: "x".repeat(262_145 - baseSize) }, EXPECTED))
  const privateDescription = snapshotStageAssociationEvent(event({ description: "private-description".repeat(12_000) }), EXPECTED)
  assert.equal(compareStageAssociationEvent(compileStageAssociationMatrix({ action: "end", before: privateDescription, mutates: false }), privateDescription, privateDescription).matched, true)
  assert.deepEqual(stageAssociationEventView(privateDescription).description, { state: "present" })
})

test("graph limits and failure codes reject unknown private shape without callbacks or payload diagnostics", () => {
  let deep: unknown = null; for (let index = 0; index < 17; index++) deep = { nested: deep }
  for (const value of [deep, Array(1_001).fill(null), Object.fromEntries(Array.from({ length: 129 }, (_, index) => [String(index), 0])), { key: "\uD800" }]) assert.throws(() => captureStageAssociationData(value), error => {
    assert(error instanceof StageAssociationEvidenceError); assert.equal(error.cause, undefined); assert.doesNotMatch(String(error) + JSON.stringify(error), /nested|D800/u); return true
  })
  assert.throws(() => new StageAssociationEvidenceError("private-payload-marker" as never), RangeError)
})

test("aggregate node count bounds dense shallow private data independently of depth and bytes", () => {
  const boundary = [...Array.from({ length: 16 }, () => Array(1_000).fill(null)), Array(366).fill(null)]
  assert.deepEqual(captureStageAssociationData(boundary), boundary)
  boundary[16]!.push(null)
  assert.throws(() => captureStageAssociationData(boundary), StageAssociationEvidenceError)
})
