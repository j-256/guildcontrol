import { captureStageParticipantData, captureStageParticipantValue, captureStageParticipantRequestOptions, snapshotStageParticipantVoice, stageParticipantVoiceView, type StageParticipantIds, type StageParticipantVoiceSnapshot, type StageParticipantVoiceView } from "./stage-participant.js"
import { isDeepStrictEqual } from "node:util"
import { DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { exactIsoTimestampInstant, normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import type { RequestOptions } from "./types.js"

export interface StageSelfIds { guildId: string; channelId: string }
export interface StageSelfSelection { suppressed?: boolean; requestToSpeakTimestamp?: string | null }
export type StageSelfSelectedField = "suppressed" | "requestToSpeakTimestamp"
export type StageSelfVoiceSnapshot = StageParticipantVoiceSnapshot
export type StageSelfVoiceView = StageParticipantVoiceView
export interface StageSelfPostcondition {
  selection: StageSelfSelection
  selectedFields: StageSelfSelectedField[]
  suppressionPolicy: "selected" | "preserved"
  requestTimestampPolicy: "selected-instant-or-null" | "preserved-instant-or-null"
  sameUserChannelSession: true
  preserveGuildObservation: true
  preserveUnselectedFlags: true
  preserveUnknownRemainder: true
  memberExpansion: "excluded"
  observationOnly: true
  serverAssignedRequestTimeVerified: false
}
export interface StageSelfVoiceComparison {
  matched: true
  selectedFieldsMatched: true
  preservedFieldsMatched: true
  suppression: "selected" | "preserved"
  requestTimestamp: "selected-null" | "selected-instant" | "preserved-null" | "preserved-instant"
  serverAssignedRequestTimeVerified: false
}
function fail(): never { throw new RangeError("Self Stage selection or observation evidence is invalid") }
export function captureStageSelfData<T>(value: T): T { return captureStageParticipantData(value) }
export function captureStageSelfValue<T>(value: T): T { return captureStageParticipantValue(value) }
export function captureStageSelfRequestOptions(value: RequestOptions): Readonly<RequestOptions> { return captureStageParticipantRequestOptions(value) }
export function snapshotStageSelfVoice(raw: unknown, expected: StageParticipantIds): StageSelfVoiceSnapshot { return snapshotStageParticipantVoice(raw, expected) }
export function stageSelfVoiceView(value: StageSelfVoiceSnapshot): StageSelfVoiceView { return stageParticipantVoiceView(value) }
const NATIVE_NOW = Date.now.bind(Date)
const NANOSECONDS_PER_MILLISECOND = 1_000_000n
const SELECTION_FIELDS = Object.freeze(["suppressed", "requestToSpeakTimestamp"] as const)
function data(value: unknown, keys: readonly string[]): Record<string, unknown> {
  const captured = captureStageSelfValue(value)
  if (!captured || typeof captured !== "object" || Array.isArray(captured) || Object.keys(captured).some(key => !keys.includes(key))) fail()
  return captured as Record<string, unknown>
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail()
  return value
}
function verifiedSnapshot(value: StageSelfVoiceSnapshot): StageSelfVoiceSnapshot {
  const captured = captureStageSelfValue(value)
  stageParticipantVoiceView(captured)
  return captured
}
export function normalizeStageSelfIds(value: unknown): StageSelfIds {
  try { const input = data(value, ["guildId", "channelId"]); return Object.freeze({ guildId: id(input.guildId), channelId: id(input.channelId) }) } catch { fail() }
}
export function normalizeStageSelfSelection(value: unknown): StageSelfSelection {
  try {
    const input = data(value, SELECTION_FIELDS), selected: StageSelfSelection = {}
    if (Object.keys(input).length === 0) fail()
    if (Object.hasOwn(input, "suppressed")) { if (typeof input.suppressed !== "boolean") fail(); selected.suppressed = input.suppressed }
    if (Object.hasOwn(input, "requestToSpeakTimestamp")) selected.requestToSpeakTimestamp = input.requestToSpeakTimestamp === null ? null : normalizeExactIsoTimestamp(input.requestToSpeakTimestamp)
    return Object.freeze(selected)
  } catch { fail() }
}
export function compileStageSelfPostcondition(selection: StageSelfSelection): StageSelfPostcondition {
  const selected = normalizeStageSelfSelection(selection)
  return captureStageSelfValue({ selection: selected, selectedFields: SELECTION_FIELDS.filter(key => Object.hasOwn(selected, key)), suppressionPolicy: Object.hasOwn(selected, "suppressed") ? "selected" : "preserved", requestTimestampPolicy: Object.hasOwn(selected, "requestToSpeakTimestamp") ? "selected-instant-or-null" : "preserved-instant-or-null", sameUserChannelSession: true, preserveGuildObservation: true, preserveUnselectedFlags: true, preserveUnknownRemainder: true, memberExpansion: "excluded", observationOnly: true, serverAssignedRequestTimeVerified: false })
}
export function compareStageSelfVoice(beforeValue: StageSelfVoiceSnapshot, afterValue: StageSelfVoiceSnapshot, selection: StageSelfSelection): StageSelfVoiceComparison {
  try {
    const before = verifiedSnapshot(beforeValue), after = verifiedSnapshot(afterValue), selected = normalizeStageSelfSelection(selection)
    if (before.guildId !== after.guildId || before.channelId !== after.channelId || before.userId !== after.userId || before.sessionId !== after.sessionId || !isDeepStrictEqual(before.guild, after.guild) || !isDeepStrictEqual(before.flags, after.flags) || !isDeepStrictEqual(before.rawRemainder, after.rawRemainder)) fail()
    const suppressionSelected = Object.hasOwn(selected, "suppressed"), timestampSelected = Object.hasOwn(selected, "requestToSpeakTimestamp")
    if (after.suppressed !== (suppressionSelected ? selected.suppressed : before.suppressed) || after.requestTimestampCanonical !== (timestampSelected ? selected.requestToSpeakTimestamp : before.requestTimestampCanonical)) fail()
    return Object.freeze({ matched: true, selectedFieldsMatched: true, preservedFieldsMatched: true, suppression: suppressionSelected ? "selected" : "preserved", requestTimestamp: timestampSelected ? after.requestTimestampCanonical === null ? "selected-null" : "selected-instant" : after.requestTimestampCanonical === null ? "preserved-null" : "preserved-instant", serverAssignedRequestTimeVerified: false })
  } catch { fail() }
}
export function stageSelfSelectionMatches(value: StageSelfVoiceSnapshot, selection: StageSelfSelection): boolean {
  try { const snapshot = verifiedSnapshot(value), selected = normalizeStageSelfSelection(selection); return (!Object.hasOwn(selected, "suppressed") || selected.suppressed === snapshot.suppressed) && (!Object.hasOwn(selected, "requestToSpeakTimestamp") || selected.requestToSpeakTimestamp === snapshot.requestTimestampCanonical) } catch { fail() }
}
export function assertStageSelfRequestDeadline(selection: StageSelfSelection, nowMs: number): void {
  const selected = normalizeStageSelfSelection(selection)
  if (typeof nowMs !== "number" || !Number.isSafeInteger(nowMs)) fail()
  if (selected.requestToSpeakTimestamp !== undefined && selected.requestToSpeakTimestamp !== null && exactIsoTimestampInstant(selected.requestToSpeakTimestamp) < BigInt(nowMs) * NANOSECONDS_PER_MILLISECOND) fail()
}
export function assertStageSelfDispatchDeadline(selection: StageSelfSelection): void { assertStageSelfRequestDeadline(selection, NATIVE_NOW()) }
