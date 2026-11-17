import { captureNativeRequestOptions } from "./native-request-options.js"
import { isDeepStrictEqual, types as utilTypes } from "node:util"
import { DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import type { RequestOptions } from "./types.js"

export const STAGE_PARTICIPANT_LIMITS = Object.freeze({ responseBytes: 65_536, sessionCodeUnits: 512, depth: 16, nodes: 16_384, keys: 128, array: 1_000, bytes: 262_144 })
export type StageParticipantObserved<T> = { state: "omitted" } | { state: "null" } | { state: "reported"; value: T }
export type StageParticipantRequestTimestamp = { state: "null" } | { state: "reported"; value: string }
export type StageParticipantBotKind = "bot" | "non-bot" | "unknown"
export interface StageParticipantIds { guildId: string; channelId: string; userId: string }
export interface StageParticipantVoiceFlags { mute: boolean; deaf: boolean; selfMute: boolean; selfDeaf: boolean; selfVideo: boolean; selfStream: StageParticipantObserved<boolean> }
export interface StageParticipantVoiceSnapshot extends StageParticipantIds {
  guild: StageParticipantObserved<string>
  suppressed: boolean
  requestToSpeakTimestamp: StageParticipantRequestTimestamp
  requestTimestampCanonical: string | null
  flags: StageParticipantVoiceFlags
  sessionId: string
  rawRemainder: Readonly<Record<string, unknown>>
  memberObserved: boolean
  unknownFieldCount: number
  schemaQualifiedOmissions: ("guild_id" | "self_stream")[]
}
export interface StageParticipantVoiceView extends Omit<StageParticipantVoiceSnapshot, "sessionId" | "requestTimestampCanonical" | "rawRemainder" | "memberObserved"> {
  sessionObserved: true
  memberExpansionOmittedCount: 0 | 1
  uninterruptedSessionVerified: false
  completeSupportedProjection: boolean
  privacy: { session: "private-witness-only"; memberExpansion: "omitted"; unknownValues: "omitted"; persistence: "content-free-outcomes-only" }
}
export interface StageParticipantPostconditionSelection { suppressed: boolean; botKind: StageParticipantBotKind }
export interface StageParticipantPostcondition extends StageParticipantPostconditionSelection {
  requestTimestampPolicy: "null" | "preserved-instant-or-null" | "valid-reported" | "preserved-instant-or-null-or-valid-reported"
  kindUnverified: boolean
  serverAssignedRequestTimeVerified: false
  sameUserChannelSession: true
  preserveGuildObservation: true
  preserveUnselectedFlags: true
  preserveUnknownRemainder: true
  memberExpansion: "excluded"
  observationOnly: true
}
export interface StageParticipantVoiceComparison {
  matched: true
  requestTimestampVariant: "null" | "preserved" | "reported"
  kindUnverified: boolean
  serverAssignedRequestTimeVerified: false
}
function fail(): never { throw new RangeError("Stage participant own data or voice observation evidence is invalid") }
function unicode(value: string): void { try { encodeURIComponent(value) } catch { fail() } }
function record(value: unknown, allowed?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) fail()
  const keys = Reflect.ownKeys(value)
  if (keys.length > STAGE_PARTICIPANT_LIMITS.keys) fail()
  const result: Record<string, unknown> = {}
  for (const key of keys) {
    if (typeof key !== "string" || key === "toJSON" || key === "__proto__" || allowed && !allowed.includes(key)) fail()
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!("value" in descriptor) || !descriptor.enumerable) fail()
    Object.defineProperty(result, key, { value: descriptor.value, enumerable: true, writable: true, configurable: true })
  }
  return result
}
export function captureStageParticipantData<T>(value: T): T {
  let nodes = 0, bytes = 0
  const active = new Set<object>()
  function copy(item: unknown, depth: number): unknown {
    if (++nodes > STAGE_PARTICIPANT_LIMITS.nodes || depth > STAGE_PARTICIPANT_LIMITS.depth) fail()
    if (item === null || typeof item === "boolean") return item
    // JSON-keyed witnesses cannot distinguish negative zero from positive zero
    if (typeof item === "number") { if (!Number.isFinite(item) || Object.is(item, -0)) fail(); return item }
    if (typeof item === "string") {
      unicode(item)
      bytes += Buffer.byteLength(item, "utf8")
      if (bytes > STAGE_PARTICIPANT_LIMITS.bytes) fail()
      return item
    }
    if (!item || typeof item !== "object" || utilTypes.isProxy(item) || active.has(item)) fail()
    active.add(item)
    try {
      if (Array.isArray(item)) {
        if (Object.getPrototypeOf(item) !== Array.prototype || item.length > STAGE_PARTICIPANT_LIMITS.array || Reflect.ownKeys(item).length !== item.length + 1) fail()
        return Array.from({ length: item.length }, (_, index) => {
          const descriptor = Object.getOwnPropertyDescriptor(item, String(index))
          if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail()
          return copy(descriptor.value, depth + 1)
        })
      }
      const data = record(item)
      const result: Record<string, unknown> = {}
      for (const key of Object.keys(data).sort()) {
        unicode(key)
        bytes += Buffer.byteLength(key, "utf8")
        if (bytes > STAGE_PARTICIPANT_LIMITS.bytes) fail()
        Object.defineProperty(result, key, { value: copy(data[key], depth + 1), enumerable: true, writable: true, configurable: true })
      }
      return result
    } finally { active.delete(item) }
  }
  const result = copy(value, 0)
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > STAGE_PARTICIPANT_LIMITS.bytes) fail()
  return result as T
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value) }
  return value
}
export function captureStageParticipantValue<T>(value: T): T { return freeze(captureStageParticipantData(value)) }
export function captureStageParticipantRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  try { return captureNativeRequestOptions(value) } catch { fail() }
}
const ID_KEYS = ["guildId", "channelId", "userId"]
const VOICE_REQUIRED = ["channel_id", "user_id", "session_id", "mute", "deaf", "self_mute", "self_deaf", "self_video", "suppress", "request_to_speak_timestamp"]
const VOICE_KEYS = [...VOICE_REQUIRED, "guild_id", "self_stream", "member"]
const SNAPSHOT_KEYS = [...ID_KEYS, "guild", "suppressed", "requestToSpeakTimestamp", "requestTimestampCanonical", "flags", "sessionId", "rawRemainder", "memberObserved", "unknownFieldCount", "schemaQualifiedOmissions"]
const PRIVACY: StageParticipantVoiceView["privacy"] = Object.freeze({ session: "private-witness-only", memberExpansion: "omitted", unknownValues: "omitted", persistence: "content-free-outcomes-only" })
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail()
  return value
}
function bool(value: unknown): boolean { if (typeof value !== "boolean") fail(); return value }
function required(data: Record<string, unknown>, key: string): unknown { if (!Object.hasOwn(data, key)) fail(); return data[key] }
function observed<T>(data: Record<string, unknown>, key: string, parse: (value: unknown) => T): StageParticipantObserved<T> {
  if (!Object.hasOwn(data, key)) return { state: "omitted" }
  if (data[key] === null) return { state: "null" }
  return { state: "reported", value: parse(data[key]) }
}
export function normalizeStageParticipantIds(value: unknown): StageParticipantIds {
  const data = record(captureStageParticipantData(value), ID_KEYS)
  if (Object.keys(data).length !== ID_KEYS.length) fail()
  return freeze({ guildId: id(data.guildId), channelId: id(data.channelId), userId: id(data.userId) })
}
export function snapshotStageParticipantVoice(raw: unknown, expected: StageParticipantIds): StageParticipantVoiceSnapshot {
  try {
    const selected = normalizeStageParticipantIds(expected)
    const data = record(captureStageParticipantData(raw))
    if (Buffer.byteLength(JSON.stringify(data), "utf8") > STAGE_PARTICIPANT_LIMITS.responseBytes || VOICE_REQUIRED.some(key => !Object.hasOwn(data, key))) fail()
    if (id(data.user_id) !== selected.userId || id(data.channel_id) !== selected.channelId) fail()
    const guild = observed(data, "guild_id", id)
    if (guild.state === "reported" && guild.value !== selected.guildId) fail()
    if (typeof data.session_id !== "string" || data.session_id.length === 0 || data.session_id.length > STAGE_PARTICIPANT_LIMITS.sessionCodeUnits) fail()
    const timestamp = data.request_to_speak_timestamp
    const requestTimestampCanonical = timestamp === null ? null : normalizeExactIsoTimestamp(timestamp)
    const requestToSpeakTimestamp: StageParticipantRequestTimestamp = timestamp === null ? { state: "null" } : { state: "reported", value: timestamp as string }
    const memberObserved = Object.hasOwn(data, "member")
    if (memberObserved) {
      const member = record(data.member)
      if (Object.hasOwn(member, "user")) {
        const user = record(member.user)
        if (id(required(user, "id")) !== selected.userId) fail()
      }
    }
    const rawRemainder: Record<string, unknown> = {}
    for (const key of Object.keys(data).sort()) if (!VOICE_KEYS.includes(key)) Object.defineProperty(rawRemainder, key, { value: data[key], enumerable: true, writable: true, configurable: true })
    return freeze({ ...selected, guild, sessionId: data.session_id, suppressed: bool(data.suppress), requestToSpeakTimestamp, requestTimestampCanonical,
      flags: { mute: bool(data.mute), deaf: bool(data.deaf), selfMute: bool(data.self_mute), selfDeaf: bool(data.self_deaf), selfVideo: bool(data.self_video), selfStream: observed(data, "self_stream", bool) },
      rawRemainder, memberObserved, unknownFieldCount: Object.keys(rawRemainder).length,
      schemaQualifiedOmissions: (["guild_id", "self_stream"] as const).filter(key => !Object.hasOwn(data, key)),
    })
  } catch { fail() }
}
function verifiedSnapshot(value: StageParticipantVoiceSnapshot): StageParticipantVoiceSnapshot {
  const data = record(value, SNAPSHOT_KEYS)
  if (Object.keys(data).length !== SNAPSHOT_KEYS.length) fail()
  const remainder = record(captureStageParticipantData(data.rawRemainder))
  const flags = record(data.flags, ["mute", "deaf", "selfMute", "selfDeaf", "selfVideo", "selfStream"])
  const guild = record(data.guild, ["state", "value"])
  const stream = record(flags.selfStream, ["state", "value"])
  const timestamp = record(data.requestToSpeakTimestamp, ["state", "value"])
  const raw: Record<string, unknown> = { ...remainder, channel_id: data.channelId, user_id: data.userId, session_id: data.sessionId, suppress: data.suppressed, mute: flags.mute, deaf: flags.deaf, self_mute: flags.selfMute, self_deaf: flags.selfDeaf, self_video: flags.selfVideo }
  if (guild.state !== "omitted") raw.guild_id = guild.state === "null" ? null : guild.value
  if (stream.state !== "omitted") raw.self_stream = stream.state === "null" ? null : stream.value
  raw.request_to_speak_timestamp = timestamp.state === "null" ? null : timestamp.value
  if (data.memberObserved) raw.member = {}
  const snapshot = snapshotStageParticipantVoice(raw, { guildId: id(data.guildId), channelId: id(data.channelId), userId: id(data.userId) })
  for (const key of SNAPSHOT_KEYS) {
    const expected = snapshot[key as keyof StageParticipantVoiceSnapshot]
    if (expected && typeof expected === "object") { if (!isDeepStrictEqual(expected, captureStageParticipantData(data[key]))) fail() }
    else if (expected !== data[key]) fail()
  }
  return snapshot
}
export function stageParticipantVoiceView(value: StageParticipantVoiceSnapshot): StageParticipantVoiceView {
  try {
    const snapshot = verifiedSnapshot(value)
    const { sessionId: _session, requestTimestampCanonical: _canonical, rawRemainder: _remainder, memberObserved, ...view } = snapshot
    return freeze({ ...view, sessionObserved: true, memberExpansionOmittedCount: memberObserved ? 1 : 0, uninterruptedSessionVerified: false, completeSupportedProjection: snapshot.unknownFieldCount === 0 && snapshot.schemaQualifiedOmissions.length === 0, privacy: PRIVACY })
  } catch { fail() }
}
export function compileStageParticipantPostcondition(selection: StageParticipantPostconditionSelection): StageParticipantPostcondition {
  const data = record(captureStageParticipantData(selection), ["suppressed", "botKind"])
  if (Object.keys(data).length !== 2 || typeof data.suppressed !== "boolean" || data.botKind !== "bot" && data.botKind !== "non-bot" && data.botKind !== "unknown") fail()
  return freeze({ suppressed: data.suppressed, botKind: data.botKind,
    requestTimestampPolicy: data.suppressed ? "null" : data.botKind === "bot" ? "preserved-instant-or-null" : data.botKind === "non-bot" ? "valid-reported" : "preserved-instant-or-null-or-valid-reported",
    kindUnverified: data.botKind === "unknown", serverAssignedRequestTimeVerified: false, sameUserChannelSession: true, preserveGuildObservation: true, preserveUnselectedFlags: true, preserveUnknownRemainder: true, memberExpansion: "excluded", observationOnly: true,
  })
}
export function compareStageParticipantVoice(beforeValue: StageParticipantVoiceSnapshot, afterValue: StageParticipantVoiceSnapshot, selection: StageParticipantPostconditionSelection): StageParticipantVoiceComparison {
  try {
    const before = verifiedSnapshot(beforeValue), after = verifiedSnapshot(afterValue)
    const rule = compileStageParticipantPostcondition(selection)
    if (before.guildId !== after.guildId || before.channelId !== after.channelId || before.userId !== after.userId || before.sessionId !== after.sessionId || !isDeepStrictEqual(before.guild, after.guild) || !isDeepStrictEqual(before.flags, after.flags) || !isDeepStrictEqual(before.rawRemainder, after.rawRemainder) || after.suppressed !== rule.suppressed) fail()
    const preserved = before.requestTimestampCanonical === after.requestTimestampCanonical
    const reported = after.requestToSpeakTimestamp.state === "reported"
    if (rule.suppressed ? after.requestToSpeakTimestamp.state !== "null" : rule.botKind === "bot" ? !preserved : rule.botKind === "non-bot" ? !reported : !preserved && !reported) fail()
    return freeze({ matched: true, requestTimestampVariant: rule.suppressed ? "null" : preserved ? "preserved" : "reported", kindUnverified: rule.kindUnverified, serverAssignedRequestTimeVerified: false })
  } catch { fail() }
}
