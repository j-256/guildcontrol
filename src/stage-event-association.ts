import { isDeepStrictEqual, types as utilTypes } from "node:util"

import { DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"
import type { RequestOptions } from "./types.js"

export const STAGE_ASSOCIATION_LIMITS = Object.freeze({ stageResponseBytes: 65_536, eventResponseBytes: 262_144, topicCodeUnits: 100, depth: 16, nodes: 16_384, keys: 128, array: 1_000, bytes: 262_144 })
export type StageAssociationAction = "start" | "update" | "end"
export type StageAssociationEventStatus = 1 | 2 | 3 | 4
export type StageAssociationObservation<T> = { state: "omitted" } | { state: "null" } | { state: "present"; value: T }
export type StageAssociationOptionalField = "creator_id" | "description" | "image" | "scheduled_end_time" | "guild_scheduled_event_exceptions"
export interface StageAssociationSnapshot {
  id: string
  guildId: string
  channelId: string
  topic: string
  privacyLevel: 2
  discoverableDisabled: boolean
  scheduledEventId: string | null
  unknownFieldCount: number
}
export interface StageAssociationEventSnapshot {
  id: string
  guildId: string
  channelId: string
  name: string
  status: StageAssociationEventStatus
  entityType: 1
  privacyLevel: 2
  entityId: string | null
  scheduledStartTime: string
  scheduledEndTime: StageAssociationObservation<string>
  creatorId: string | null
  creatorObserved: boolean
  description: StageAssociationObservation<string>
  image: StageAssociationObservation<string>
  exceptionsObserved: boolean
  rawRemainder: Readonly<Record<string, unknown>>
  unknownFieldCount: number
  schemaQualifiedOmissions: StageAssociationOptionalField[]
}
export interface StageAssociationEventView extends Omit<StageAssociationEventSnapshot, "rawRemainder" | "description" | "image"> {
  description: { state: "omitted" | "null" | "present" }
  image: { state: "omitted" | "null" | "present" }
  preservationExcludedFields: readonly ["creator", "user_count"]
  completeSupportedProjection: boolean
}
export interface StageAssociationExpectedEvent { guildId: string; channelId: string; scheduledEventId: string }
export interface StageAssociationExpectedStage { guildId: string; channelId: string; scheduledEventId?: string | null; topic?: string }
export interface StageAssociationMatrixInput { action: StageAssociationAction; before: StageAssociationEventSnapshot; topic?: string; mutates: boolean }
export interface StageAssociationMatrix {
  action: StageAssociationAction
  mutates: boolean
  eventId: string
  guildId: string
  channelId: string
  before: { status: StageAssociationEventStatus; name: string; entityId: string | null }
  requestedTopic: string | null
  permittedStatuses: StageAssociationEventStatus[]
  permittedNames: ("before" | "topic")[]
  permittedEntityIds: ("before" | "null" | "channel" | "returned-stage-id")[]
  returnedStageId: "signed-placeholder" | null
  times: "exact-before"
  preservation: "exact-private-remainder"
}
export interface StageAssociationEventComparison {
  matched: true
  status: "preserved" | "permitted-change"
  before: StageAssociationEventView
  after: StageAssociationEventView
  statusVariant: "preserved" | "active" | "completed"
  nameVariant: "preserved" | "topic"
  entityIdVariant: "preserved" | "null" | "channel" | "returned-stage-id"
}
export type StageAssociationEvidenceReason = "input" | "stage" | "event" | "matrix" | "comparison"
const EVIDENCE_REASONS: readonly StageAssociationEvidenceReason[] = ["input", "stage", "event", "matrix", "comparison"]
export class StageAssociationEvidenceError extends RangeError {
  override name = "StageAssociationEvidenceError"
  constructor(readonly reasonCode: StageAssociationEvidenceReason = "input") {
    if (!EVIDENCE_REASONS.includes(reasonCode)) throw new RangeError("Stage association evidence reason is invalid")
    super("Stage association input or observation evidence is invalid or unavailable")
  }
}

const SIGNAL_ABORTED = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
const SIGNAL_ABORT = AbortSignal.prototype.throwIfAborted
const SIGNAL_ANY = AbortSignal.any.bind(AbortSignal)
const TOPIC_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u
function fail(reason: StageAssociationEvidenceReason = "input"): never { throw new StageAssociationEvidenceError(reason) }
function record(value: unknown, keys?: readonly string[], required: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) fail()
  const ownKeys = Reflect.ownKeys(value)
  if (ownKeys.length > STAGE_ASSOCIATION_LIMITS.keys) fail()
  const data: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const key of ownKeys) {
    if (typeof key !== "string" || key === "toJSON" || key === "__proto__" || keys && !keys.includes(key)) fail()
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!("value" in descriptor) || !descriptor.enumerable) fail()
    data[key] = descriptor.value
  }
  if (required.some(key => !Object.hasOwn(data, key))) fail()
  return data
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}
function string(value: unknown): string {
  if (typeof value !== "string") fail()
  try { encodeURIComponent(value) } catch { fail() }
  return value
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail()
  return value
}
function nullableId(value: unknown): string | null { return value === null ? null : id(value) }
export function captureStageAssociationData<T>(value: T): T {
  let nodes = 0
  let bytes = 0
  const active = new Set<object>()
  function copy(item: unknown, depth: number): unknown {
    if (++nodes > STAGE_ASSOCIATION_LIMITS.nodes || depth > STAGE_ASSOCIATION_LIMITS.depth) fail()
    if (item === null || typeof item === "boolean") return item
    if (typeof item === "number") { if (!Number.isFinite(item)) fail(); return item }
    if (typeof item === "string") {
      string(item)
      bytes += Buffer.byteLength(item, "utf8")
      if (bytes > STAGE_ASSOCIATION_LIMITS.bytes) fail()
      return item
    }
    if (!item || typeof item !== "object" || utilTypes.isProxy(item) || active.has(item)) fail()
    active.add(item)
    try {
      if (Array.isArray(item)) {
        if (Object.getPrototypeOf(item) !== Array.prototype || item.length > STAGE_ASSOCIATION_LIMITS.array || Reflect.ownKeys(item).length !== item.length + 1) fail()
        return Array.from({ length: item.length }, (_, index) => {
          const descriptor = Object.getOwnPropertyDescriptor(item, String(index))
          if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail()
          return copy(descriptor.value, depth + 1)
        })
      }
      const data = record(item)
      const result: Record<string, unknown> = {}
      for (const key of Object.keys(data).sort()) {
        string(key)
        bytes += Buffer.byteLength(key, "utf8")
        if (bytes > STAGE_ASSOCIATION_LIMITS.bytes) fail()
        Object.defineProperty(result, key, { value: copy(data[key], depth + 1), enumerable: true, configurable: true, writable: true })
      }
      return result
    } finally { active.delete(item) }
  }
  const result = copy(value, 0)
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > STAGE_ASSOCIATION_LIMITS.bytes) fail()
  return result as T
}
export function captureStageAssociationValue<T>(value: T): T { return freeze(captureStageAssociationData(value)) }
export function captureStageAssociationRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  const data = record(value, ["signal"])
  const signal = data.signal
  if (signal === undefined) return Object.freeze({})
  if (!signal || typeof signal !== "object" || utilTypes.isProxy(signal) || Object.getPrototypeOf(signal) !== AbortSignal.prototype) fail()
  for (const key of Reflect.ownKeys(signal)) {
    const descriptor = Object.getOwnPropertyDescriptor(signal, key)!
    if (typeof key === "string" || !("value" in descriptor) || descriptor.value && typeof descriptor.value === "object" && utilTypes.isProxy(descriptor.value)) fail()
  }
  try { SIGNAL_ABORTED.call(signal); SIGNAL_ABORT.call(signal); return Object.freeze({ signal: SIGNAL_ANY([signal as AbortSignal]) }) } catch { fail() }
}
export function normalizeStageAssociationTopic(value: unknown): string {
  const topic = string(value)
  if (!topic.trim() || topic.length > STAGE_ASSOCIATION_LIMITS.topicCodeUnits || TOPIC_CONTROL.test(topic)) fail()
  return topic
}

const STAGE_KEYS = ["id", "guild_id", "channel_id", "topic", "privacy_level", "discoverable_disabled", "guild_scheduled_event_id"]
const EVENT_REQUIRED = ["id", "guild_id", "channel_id", "name", "status", "entity_type", "privacy_level", "entity_id", "scheduled_start_time", "recurrence_rule", "entity_metadata"]
const OPTIONAL_KEYS: readonly StageAssociationOptionalField[] = ["creator_id", "description", "image", "scheduled_end_time", "guild_scheduled_event_exceptions"]
const EVENT_KEYS = [...EVENT_REQUIRED, ...OPTIONAL_KEYS, "creator", "user_count"]
const REMAINDER_EXCLUDED = new Set(["status", "name", "entity_id", "creator", "user_count"])
const EVENT_SNAPSHOT_KEYS = ["id", "guildId", "channelId", "name", "status", "entityType", "privacyLevel", "entityId", "scheduledStartTime", "scheduledEndTime", "creatorId", "creatorObserved", "description", "image", "exceptionsObserved", "rawRemainder", "unknownFieldCount", "schemaQualifiedOmissions"]
const MATRIX_KEYS = ["action", "mutates", "eventId", "guildId", "channelId", "before", "requestedTopic", "permittedStatuses", "permittedNames", "permittedEntityIds", "returnedStageId", "times", "preservation"]
function eventStatus(value: unknown): StageAssociationEventStatus {
  if (value !== 1 && value !== 2 && value !== 3 && value !== 4) fail("event")
  return value
}
function timestamp(value: unknown): string { if (!isExplicitOffsetIso8601Timestamp(value)) fail("event"); return value }
function optional<T>(data: Record<string, unknown>, key: string, parse: (value: unknown) => T): StageAssociationObservation<T> {
  if (!Object.hasOwn(data, key)) return { state: "omitted" }
  if (data[key] === null) return { state: "null" }
  return { state: "present", value: parse(data[key]) }
}

export function projectAssociatedStage(raw: unknown, expected: StageAssociationExpectedStage): StageAssociationSnapshot {
  try {
    const selected = record(captureStageAssociationData(expected), ["guildId", "channelId", "scheduledEventId", "topic"], ["guildId", "channelId"])
    const guildId = id(selected.guildId); const channelId = id(selected.channelId)
    const data = record(captureStageAssociationData(raw), undefined, STAGE_KEYS)
    if (Buffer.byteLength(JSON.stringify(data), "utf8") > STAGE_ASSOCIATION_LIMITS.stageResponseBytes || id(data.guild_id) !== guildId || id(data.channel_id) !== channelId || data.privacy_level !== 2 || typeof data.discoverable_disabled !== "boolean") fail("stage")
    const scheduledEventId = nullableId(data.guild_scheduled_event_id)
    const topic = string(data.topic)
    if (Object.hasOwn(selected, "scheduledEventId") && scheduledEventId !== nullableId(selected.scheduledEventId) || Object.hasOwn(selected, "topic") && topic !== string(selected.topic)) fail("stage")
    return freeze({ id: id(data.id), guildId, channelId, topic, privacyLevel: 2, discoverableDisabled: data.discoverable_disabled, scheduledEventId, unknownFieldCount: Object.keys(data).filter(key => !STAGE_KEYS.includes(key)).length })
  } catch { fail("stage") }
}

export function snapshotStageAssociationEvent(raw: unknown, expected: StageAssociationExpectedEvent): StageAssociationEventSnapshot {
  try {
    const selected = record(captureStageAssociationData(expected), ["guildId", "channelId", "scheduledEventId"], ["guildId", "channelId", "scheduledEventId"])
    const guildId = id(selected.guildId); const channelId = id(selected.channelId); const eventId = id(selected.scheduledEventId)
    const data = record(captureStageAssociationData(raw), undefined, EVENT_REQUIRED)
    if (id(data.id) !== eventId || id(data.guild_id) !== guildId || id(data.channel_id) !== channelId || data.entity_type !== 1 || data.privacy_level !== 2 || data.recurrence_rule !== null || data.entity_metadata !== null) fail("event")
    const creatorObserved = Object.hasOwn(data, "creator_id")
    const creatorId = creatorObserved ? nullableId(data.creator_id) : null
    if (Object.hasOwn(data, "creator") && data.creator !== null) {
      const creator = record(data.creator)
      if (Object.hasOwn(creator, "id") && creator.id !== null) {
        const embedded = id(creator.id)
        if (creatorId !== null && embedded !== creatorId) fail("event")
      }
    }
    const exceptionsObserved = Object.hasOwn(data, "guild_scheduled_event_exceptions")
    if (exceptionsObserved && (!Array.isArray(data.guild_scheduled_event_exceptions) || data.guild_scheduled_event_exceptions.length !== 0)) fail("event")
    const rawRemainder: Record<string, unknown> = {}
    for (const key of Object.keys(data).sort()) if (!REMAINDER_EXCLUDED.has(key)) Object.defineProperty(rawRemainder, key, { value: data[key], enumerable: true, writable: true, configurable: true })
    return freeze({
      id: eventId, guildId, channelId, name: string(data.name), status: eventStatus(data.status), entityType: 1, privacyLevel: 2,
      entityId: nullableId(data.entity_id), scheduledStartTime: timestamp(data.scheduled_start_time), scheduledEndTime: optional(data, "scheduled_end_time", timestamp),
      creatorId, creatorObserved, description: optional(data, "description", string), image: optional(data, "image", string), exceptionsObserved,
      rawRemainder, unknownFieldCount: Object.keys(data).filter(key => !EVENT_KEYS.includes(key)).length,
      schemaQualifiedOmissions: OPTIONAL_KEYS.filter(key => !Object.hasOwn(data, key)),
    })
  } catch { fail("event") }
}

function verifiedEventSnapshot(value: StageAssociationEventSnapshot): StageAssociationEventSnapshot {
  const data = record(value, EVENT_SNAPSHOT_KEYS, EVENT_SNAPSHOT_KEYS)
  const remainder = record(captureStageAssociationData(data.rawRemainder))
  const snapshot = snapshotStageAssociationEvent({ ...remainder, name: data.name, status: data.status, entity_id: data.entityId }, { guildId: id(data.guildId), channelId: id(data.channelId), scheduledEventId: id(data.id) })
  for (const key of EVENT_SNAPSHOT_KEYS) {
    const wanted = snapshot[key as keyof StageAssociationEventSnapshot]
    if (key === "rawRemainder") { if (!isDeepStrictEqual(wanted, captureStageAssociationData(remainder))) fail("event") }
    else if (wanted && typeof wanted === "object") { if (!isDeepStrictEqual(wanted, captureStageAssociationData(data[key]))) fail("event") }
    else if (wanted !== data[key]) fail("event")
  }
  return snapshot
}
export function stageAssociationEventView(value: StageAssociationEventSnapshot): StageAssociationEventView {
  try {
    const snapshot = verifiedEventSnapshot(value)
    const { rawRemainder: _remainder, description, image, ...publicFields } = snapshot
    return freeze({ ...publicFields, description: { state: description.state }, image: { state: image.state }, preservationExcludedFields: ["creator", "user_count"], completeSupportedProjection: snapshot.unknownFieldCount === 0 && snapshot.schemaQualifiedOmissions.length === 0 })
  } catch { fail("event") }
}

export function compileStageAssociationMatrix(input: StageAssociationMatrixInput): StageAssociationMatrix {
  try {
    const data = record(input, ["action", "before", "topic", "mutates"], ["action", "before", "mutates"])
    if (data.action !== "start" && data.action !== "update" && data.action !== "end" || typeof data.mutates !== "boolean") fail("matrix")
    const before = verifiedEventSnapshot(data.before as StageAssociationEventSnapshot)
    const topic = data.action === "end" ? null : normalizeStageAssociationTopic(data.topic)
    if (data.action === "end" && Object.hasOwn(data, "topic")) fail("matrix")
    if (data.action !== "end" && before.status !== 1 && before.status !== 2 || data.mutates && data.action === "start" && before.status !== 1) fail("matrix")
    const permittedStatuses: StageAssociationEventStatus[] = data.mutates && data.action === "start" ? [1, 2] : data.mutates && data.action === "end" && before.status !== 3 && before.status !== 4 ? [before.status, 3] : [before.status]
    const permittedNames: StageAssociationMatrix["permittedNames"] = data.mutates && data.action !== "end" ? ["before", "topic"] : ["before"]
    const permittedEntityIds: StageAssociationMatrix["permittedEntityIds"] = data.mutates && data.action === "start" ? ["before", "null", "channel", "returned-stage-id"] : data.mutates && data.action === "end" ? ["before", "null"] : ["before"]
    return freeze({ action: data.action, mutates: data.mutates, eventId: before.id, guildId: before.guildId, channelId: before.channelId, before: { status: before.status, name: before.name, entityId: before.entityId }, requestedTopic: topic,
      permittedStatuses, permittedNames, permittedEntityIds, returnedStageId: data.mutates && data.action === "start" ? "signed-placeholder" : null,
      times: "exact-before", preservation: "exact-private-remainder" })
  } catch { fail("matrix") }
}

function returnedStage(value: StageAssociationSnapshot, matrix: StageAssociationMatrix): StageAssociationSnapshot {
  const keys = ["id", "guildId", "channelId", "topic", "privacyLevel", "discoverableDisabled", "scheduledEventId", "unknownFieldCount"]
  const data = record(value, keys, keys)
  if (typeof data.unknownFieldCount !== "number" || !Number.isSafeInteger(data.unknownFieldCount) || data.unknownFieldCount < 0 || data.unknownFieldCount > STAGE_ASSOCIATION_LIMITS.keys) fail("comparison")
  return projectAssociatedStage({ id: data.id, guild_id: data.guildId, channel_id: data.channelId, topic: data.topic, privacy_level: data.privacyLevel, discoverable_disabled: data.discoverableDisabled, guild_scheduled_event_id: data.scheduledEventId }, { guildId: matrix.guildId, channelId: matrix.channelId, scheduledEventId: matrix.eventId, ...(matrix.requestedTopic === null ? {} : { topic: matrix.requestedTopic }) })
}
export function compareStageAssociationEvent(matrix: StageAssociationMatrix, beforeValue: StageAssociationEventSnapshot, afterValue: StageAssociationEventSnapshot, options: { returnedStage?: StageAssociationSnapshot } = {}): StageAssociationEventComparison {
  try {
    const before = verifiedEventSnapshot(beforeValue)
    const after = verifiedEventSnapshot(afterValue)
    const selected = record(matrix, MATRIX_KEYS, MATRIX_KEYS)
    const wanted = compileStageAssociationMatrix({ action: selected.action as StageAssociationAction, before, ...(selected.action === "end" ? {} : { topic: selected.requestedTopic as string }), mutates: selected.mutates as boolean })
    for (const key of MATRIX_KEYS) {
      const expected = wanted[key as keyof StageAssociationMatrix]
      if (expected && typeof expected === "object") { if (!isDeepStrictEqual(expected, captureStageAssociationData(selected[key]))) fail("comparison") }
      else if (expected !== selected[key]) fail("comparison")
    }
    const optionData = record(options, ["returnedStage"])
    const completeStage = Object.hasOwn(optionData, "returnedStage") ? returnedStage(optionData.returnedStage as StageAssociationSnapshot, wanted) : null
    if (wanted.returnedStageId !== null && completeStage === null) fail("comparison")
    if (before.id !== after.id || before.guildId !== after.guildId || before.channelId !== after.channelId || !isDeepStrictEqual(before.rawRemainder, after.rawRemainder) || !wanted.permittedStatuses.includes(after.status)) fail("comparison")
    const nameVariant = after.name === before.name ? "preserved" : wanted.permittedNames.includes("topic") && after.name === wanted.requestedTopic ? "topic" : null
    if (nameVariant === null) fail("comparison")
    const entityIdVariant = after.entityId === before.entityId ? "preserved" : wanted.permittedEntityIds.includes("null") && after.entityId === null ? "null" : wanted.permittedEntityIds.includes("channel") && after.entityId === wanted.channelId ? "channel" : wanted.permittedEntityIds.includes("returned-stage-id") && completeStage !== null && after.entityId === completeStage.id ? "returned-stage-id" : null
    if (entityIdVariant === null) fail("comparison")
    const statusVariant = after.status === before.status ? "preserved" : after.status === 2 && wanted.action === "start" ? "active" : after.status === 3 && wanted.action === "end" ? "completed" : null
    if (statusVariant === null) fail("comparison")
    return freeze({ matched: true, status: statusVariant === "preserved" && nameVariant === "preserved" && entityIdVariant === "preserved" ? "preserved" : "permitted-change", before: stageAssociationEventView(before), after: stageAssociationEventView(after), statusVariant, nameVariant, entityIdVariant })
  } catch { fail("comparison") }
}
