import { isDeepStrictEqual, types as utilTypes } from "node:util"
import { captureChannelMoveSyncData, captureChannelMoveSyncValue } from "./channel-move-sync.js"
import { DISCORD_CHANNEL_FLAGS, DISCORD_CHANNEL_TYPES, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { normalizeEmbeddedInviteTarget } from "./embedded-invite.js"
import { normalizeEventInviteAssociation } from "./event-invite.js"
import { normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import type { InviteCreationAccessEvidence } from "./invite-service.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { DISCORD_PERMISSION_NAMES, DISCORD_PERMISSIONS } from "./permissions.js"
import type { RequestOptions } from "./types.js"

export const STREAM_INVITE_LIMITS = Object.freeze({ voiceResponseBytes: 65_536, inviteResponseBytes: 262_144, inventoryBytes: 8_388_608, bytes: 8_388_608, depth: 16, nodes: 524_288, keys: 128, array: 1_000, sessionCodeUnits: 512 })
export type StreamInviteEvidenceReason = "input" | "voice" | "voice-drift" | "channel" | "permission" | "target" | "snapshot" | "cancelled"
const REASONS: readonly StreamInviteEvidenceReason[] = Object.freeze(["input", "voice", "voice-drift", "channel", "permission", "target", "snapshot", "cancelled"])
export class StreamInviteEvidenceError extends Error {
  readonly reasonCode: StreamInviteEvidenceReason
  constructor(reason: StreamInviteEvidenceReason = "snapshot") {
    const safe = REASONS.includes(reason) ? reason : "snapshot"
    super(`Discord stream invite evidence is unavailable: ${safe}`)
    this.name = "StreamInviteEvidenceError"
    this.reasonCode = safe
  }
}
function fail(reason: StreamInviteEvidenceReason = "snapshot"): never { throw new StreamInviteEvidenceError(reason) }
export function captureStreamInviteData<T>(value: T): T {
  try { return captureChannelMoveSyncData(value) } catch { fail("snapshot") }
}
export function captureStreamInviteValue<T>(value: T): T {
  try { return captureChannelMoveSyncValue(value) } catch { fail("snapshot") }
}
export function captureStreamInviteRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  try { return captureNativeRequestOptions(value) } catch { fail("cancelled") }
}
export function canonicalStreamInviteId(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail("input")
  return value
}
export interface StreamInviteSpecialTarget { kind: "stream"; userId: string; acknowledgeStreamExposure: true }
export interface StreamInviteTransportTarget { kind: "stream"; userId: string }
export type InviteCreationSelection = "ordinary" | "event" | "stream" | "embedded-application"
export interface StreamInviteExpected { guildId: string; channelId: string; userId: string }
export interface StreamInviteVoiceView extends StreamInviteExpected {
  streamingObserved: true
  sessionObserved: true
  unknownFieldCount: number
  uninterruptedStreamVerified: false
  subjectConsentVerified: false
  recipientEligibilityVerified: false
}
export interface StreamInviteBotAccessProof {
  channelType: 2
  requiredPermissions: readonly ["VIEW_CHANNEL", "CONNECT", "CREATE_INSTANT_INVITE"]
  complete: true
  viewChannel: true
  connect: true
  createInstantInvite: true
  effectivePermissions: string
  unknownPermissionBits: string
}
export interface StreamInviteTargetProof extends StreamInviteExpected { targetType: 1; basis: "reported-stream-target" }
declare const STREAM_VOICE_BRAND: unique symbol
export interface StreamInviteVoiceSnapshot { readonly [STREAM_VOICE_BRAND]: true }
type Data = Record<string, unknown>
function record(value: unknown, keys?: readonly string[], required: readonly string[] = []): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const raw = value as Data
  if (keys && Object.keys(raw).some(key => !keys.includes(key)) || required.some(key => !Object.hasOwn(raw, key))) fail()
  return raw
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}
function own(value: Data, key: string): unknown { if (!Object.hasOwn(value, key)) fail(); return value[key] }
function safeEnvelope(value: unknown): Data {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) fail("input")
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) fail("input")
  const result: Data = {}
  const keys = Reflect.ownKeys(value)
  if (keys.length > STREAM_INVITE_LIMITS.keys) fail("input")
  for (const key of keys) {
    if (typeof key !== "string" || key === "toJSON" || key === "__proto__") fail("input")
    try { encodeURIComponent(key) } catch { fail("input") }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!("value" in descriptor) || !descriptor.enumerable) fail("input")
    Object.defineProperty(result, key, { value: descriptor.value, enumerable: true })
  }
  for (const key of ["eventAssociation", "specialTarget"]) if (!Object.hasOwn(result, key) && key in value) fail("input")
  return result
}
export function classifyInviteCreationSelection(value: unknown): InviteCreationSelection {
  try {
    const raw = safeEnvelope(value), event = Object.hasOwn(raw, "eventAssociation"), stream = Object.hasOwn(raw, "specialTarget")
    if (event && stream) fail()
    if (event) { normalizeEventInviteAssociation(raw.eventAssociation); return "event" }
    if (stream) {
      const target = record(captureStreamInviteData(raw.specialTarget))
      if (Object.hasOwn(target, "kind") && target.kind === "embedded-application") { normalizeEmbeddedInviteTarget(target); return "embedded-application" }
      normalizeStreamInviteTarget(target)
      return "stream"
    }
    return "ordinary"
  } catch { fail("input") }
}
export function hasStreamInviteTarget(value: unknown): boolean { return classifyInviteCreationSelection(value) === "stream" }
export function normalizeStreamInviteTarget(value: unknown): Readonly<StreamInviteSpecialTarget> {
  try {
    const raw = record(captureStreamInviteData(value), ["kind", "userId", "acknowledgeStreamExposure"], ["kind", "userId", "acknowledgeStreamExposure"])
    if (raw.kind !== "stream" || raw.acknowledgeStreamExposure !== true) fail()
    return freeze({ kind: "stream", userId: canonicalStreamInviteId(raw.userId), acknowledgeStreamExposure: true })
  } catch { fail("input") }
}
export function normalizeStreamInviteTransportTarget(value: unknown): Readonly<StreamInviteTransportTarget> {
  try {
    const raw = record(captureStreamInviteData(value), ["kind", "userId"], ["kind", "userId"])
    if (raw.kind !== "stream") fail()
    return freeze({ kind: "stream", userId: canonicalStreamInviteId(raw.userId) })
  } catch { fail("input") }
}
export function normalizeStreamInviteExpected(value: unknown): Readonly<StreamInviteExpected> {
  try {
    const raw = record(captureStreamInviteData(value), ["guildId", "channelId", "userId"], ["guildId", "channelId", "userId"])
    return freeze({ guildId: canonicalStreamInviteId(raw.guildId), channelId: canonicalStreamInviteId(raw.channelId), userId: canonicalStreamInviteId(raw.userId) })
  } catch { fail("input") }
}
const VOICE_BOOLEAN_FIELDS = Object.freeze(["mute", "deaf", "self_mute", "self_deaf", "self_video", "suppress"])
const VOICE_FIELDS = new Set(["guild_id", "user_id", "channel_id", "session_id", "self_stream", "request_to_speak_timestamp", ...VOICE_BOOLEAN_FIELDS, "member", "user", "profile"])
const REQUIRED_PERMISSIONS = Object.freeze(["VIEW_CHANNEL", "CONNECT", "CREATE_INSTANT_INVITE"] as const)
interface VoiceState { witness: Readonly<Data>; view: Readonly<StreamInviteVoiceView> }
const VOICES = new WeakMap<object, VoiceState>()
function identityExpansions(raw: Data, userId: string): void {
  function user(value: unknown): void { if (canonicalStreamInviteId(own(record(value), "id")) !== userId) fail() }
  if (Object.hasOwn(raw, "member")) {
    const member = record(raw.member)
    if (Object.hasOwn(member, "user")) user(member.user)
    if (Object.hasOwn(member, "user_id") && canonicalStreamInviteId(member.user_id) !== userId) fail()
  }
  if (Object.hasOwn(raw, "user")) user(raw.user)
  if (Object.hasOwn(raw, "profile")) {
    const profile = record(raw.profile)
    if (Object.hasOwn(profile, "id") && canonicalStreamInviteId(profile.id) !== userId) fail()
    if (Object.hasOwn(profile, "user_id") && canonicalStreamInviteId(profile.user_id) !== userId) fail()
    if (Object.hasOwn(profile, "user")) user(profile.user)
  }
}
export function snapshotStreamInviteVoice(value: unknown, expected: StreamInviteExpected): StreamInviteVoiceSnapshot {
  try {
    const selection = normalizeStreamInviteExpected(expected), raw = record(captureStreamInviteData(value))
    if (Buffer.byteLength(JSON.stringify(raw), "utf8") > STREAM_INVITE_LIMITS.voiceResponseBytes) fail()
    if (canonicalStreamInviteId(own(raw, "guild_id")) !== selection.guildId || canonicalStreamInviteId(own(raw, "channel_id")) !== selection.channelId || canonicalStreamInviteId(own(raw, "user_id")) !== selection.userId || own(raw, "self_stream") !== true) fail()
    const session = own(raw, "session_id")
    if (typeof session !== "string" || session.length === 0 || session.length > STREAM_INVITE_LIMITS.sessionCodeUnits) fail()
    for (const field of VOICE_BOOLEAN_FIELDS) if (typeof own(raw, field) !== "boolean") fail()
    const timestamp = own(raw, "request_to_speak_timestamp")
    const canonicalTimestamp = timestamp === null ? null : normalizeExactIsoTimestamp(timestamp)
    identityExpansions(raw, selection.userId)
    const witness: Data = {}
    for (const key of Object.keys(raw)) {
      if (key === "member" || key === "user" || key === "profile") continue
      witness[key] = key === "request_to_speak_timestamp" ? canonicalTimestamp : raw[key]
    }
    const view: StreamInviteVoiceView = { ...selection, streamingObserved: true, sessionObserved: true, unknownFieldCount: Object.keys(raw).filter(key => !VOICE_FIELDS.has(key)).length, uninterruptedStreamVerified: false, subjectConsentVerified: false, recipientEligibilityVerified: false }
    const result = Object.freeze({}) as StreamInviteVoiceSnapshot
    VOICES.set(result, freeze({ witness, view }))
    return result
  } catch { fail("voice") }
}
function trusted(value: StreamInviteVoiceSnapshot): VoiceState {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail("snapshot")
  const state = VOICES.get(value)
  if (!state) fail("snapshot")
  return state
}
export function streamInviteVoiceView(value: StreamInviteVoiceSnapshot): Readonly<StreamInviteVoiceView> { return trusted(value).view }
export function streamInviteVoiceWitness(value: StreamInviteVoiceSnapshot): Readonly<Record<string, unknown>> { return trusted(value).witness }
export function assertStreamInviteVoiceMatches(before: StreamInviteVoiceSnapshot, after: StreamInviteVoiceSnapshot): void {
  const a = trusted(before), b = trusted(after)
  if (!isDeepStrictEqual(a.witness, b.witness) || !isDeepStrictEqual(a.view, b.view)) fail("voice-drift")
}
function bitfield(value: unknown): string {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]*)$/u.test(value)) fail()
  return value
}
function flags(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0) || value < 0) fail()
  return value
}
export function proveStreamInviteBotAccess(input: { channel: unknown; access: InviteCreationAccessEvidence; guildId: string; channelId: string }): Readonly<StreamInviteBotAccessProof> {
  try {
    const raw = record(captureStreamInviteData(input), ["channel", "access", "guildId", "channelId"], ["channel", "access", "guildId", "channelId"])
    const guildId = canonicalStreamInviteId(raw.guildId), channelId = canonicalStreamInviteId(raw.channelId), channel = record(raw.channel), access = record(raw.access)
    if (canonicalStreamInviteId(own(channel, "id")) !== channelId || canonicalStreamInviteId(own(channel, "guild_id")) !== guildId || own(channel, "type") !== DISCORD_CHANNEL_TYPES.voice || (BigInt(flags(own(channel, "flags"))) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n) fail("channel")
    const overwrites = own(channel, "permission_overwrites")
    if (!Array.isArray(overwrites) || overwrites.length > DISCORD_LIMITS.channelPermissionOverwrites) fail("channel")
    const targets = new Set<string>()
    for (const value of overwrites) {
      const row = record(value, ["id", "type", "allow", "deny"], ["id", "type", "allow", "deny"]), id = canonicalStreamInviteId(row.id), allow = bitfield(row.allow), deny = bitfield(row.deny)
      if (row.type !== 0 && row.type !== 1 || targets.has(id) || (BigInt(allow) & BigInt(deny)) !== 0n) fail("channel")
      targets.add(id)
    }
    if (own(access, "complete") !== true || own(access, "viewChannel") !== true || own(access, "createInstantInvite") !== true) fail()
    const effective = bitfield(own(access, "effectivePermissions")), unknownBits = bitfield(own(access, "unknownPermissionBits")), names = own(access, "effectivePermissionNames")
    if (!Array.isArray(names) || names.length > DISCORD_PERMISSION_NAMES.length || new Set(names).size !== names.length || names.some(name => typeof name !== "string" || !(DISCORD_PERMISSION_NAMES as readonly string[]).includes(name))) fail()
    for (const name of REQUIRED_PERMISSIONS) if (!names.includes(name) || (BigInt(effective) & DISCORD_PERMISSIONS[name]) === 0n) fail()
    return freeze({ channelType: 2, complete: true, viewChannel: true, connect: true, createInstantInvite: true, requiredPermissions: REQUIRED_PERMISSIONS, effectivePermissions: effective, unknownPermissionBits: unknownBits })
  } catch { fail("permission") }
}
export function assertStreamInviteTarget(value: unknown, expected: StreamInviteExpected): Readonly<StreamInviteTargetProof> {
  try {
    const selection = normalizeStreamInviteExpected(expected), raw = record(captureStreamInviteData(value))
    if (Buffer.byteLength(JSON.stringify(raw), "utf8") > STREAM_INVITE_LIMITS.inviteResponseBytes || own(raw, "target_type") !== 1 || canonicalStreamInviteId(own(record(own(raw, "target_user")), "id")) !== selection.userId) fail()
    for (const field of ["target_application", "target_application_id", "target_message_id"]) if (Object.hasOwn(raw, field) && raw[field] !== null) fail()
    if (Object.hasOwn(raw, "target_user_id") && canonicalStreamInviteId(raw.target_user_id) !== selection.userId) fail()
    if (Object.hasOwn(raw, "target_channel_id") && raw.target_channel_id !== null && canonicalStreamInviteId(raw.target_channel_id) !== selection.channelId) fail()
    if (Object.hasOwn(raw, "guild_id") && canonicalStreamInviteId(raw.guild_id) !== selection.guildId) fail()
    if (Object.hasOwn(raw, "channel")) {
      const channel = record(raw.channel)
      if (Object.hasOwn(channel, "id") && canonicalStreamInviteId(channel.id) !== selection.channelId || Object.hasOwn(channel, "guild_id") && canonicalStreamInviteId(channel.guild_id) !== selection.guildId || Object.hasOwn(channel, "type") && channel.type !== DISCORD_CHANNEL_TYPES.voice) fail()
    }
    identityExpansions(raw, selection.userId)
    return freeze({ ...selection, targetType: 1, basis: "reported-stream-target" })
  } catch { fail("target") }
}
