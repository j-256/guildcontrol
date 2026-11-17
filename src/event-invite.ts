import { isDeepStrictEqual, types as utilTypes } from "node:util"
import { captureChannelMoveSyncData, captureChannelMoveSyncValue } from "./channel-move-sync.js"
import {
  DISCORD_CHANNEL_FLAGS,
  DISCORD_CHANNEL_TYPES,
  DISCORD_LIMITS,
  DISCORD_SNOWFLAKE_MAX,
  INVITE_LIMITS,
} from "./constants.js"
import { exactIsoTimestampInstant } from "./exact-iso-timestamp.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { evaluatePrincipalPermissions, unknownDiscordPermissionBits } from "./permissions.js"
import type { DiscordChannel, DiscordRole, RequestOptions } from "./types.js"

export const EVENT_INVITE_LIMITS = Object.freeze({
  eventResponseBytes: 262_144,
  inviteResponseBytes: 262_144,
  responseBytes: 8_388_608,
  inventoryBytes: 8_388_608,
  bytes: 8_388_608,
  depth: 16,
  nodes: 524_288,
  keys: 128,
  array: 1_000,
})
export type EventInviteEvidenceReason =
  | "input"
  | "event"
  | "expansion"
  | "channel"
  | "visibility"
  | "snapshot"
  | "url"
  | "cancelled"
  | "event-drift"
const REASONS: readonly EventInviteEvidenceReason[] = Object.freeze([
  "input",
  "event",
  "expansion",
  "channel",
  "visibility",
  "snapshot",
  "url",
  "cancelled",
  "event-drift",
])
export class EventInviteEvidenceError extends Error {
  readonly reasonCode: EventInviteEvidenceReason
  constructor(reason: EventInviteEvidenceReason = "snapshot") {
    const safe = REASONS.includes(reason) ? reason : "snapshot"
    super(`Discord event invite evidence is unavailable: ${safe}`)
    this.name = "EventInviteEvidenceError"
    this.reasonCode = safe
  }
}
function fail(reason: EventInviteEvidenceReason = "snapshot"): never {
  throw new EventInviteEvidenceError(reason)
}
export function captureEventInviteData(value: unknown): unknown {
  try {
    return captureChannelMoveSyncData(value)
  } catch {
    fail("snapshot")
  }
}
export function captureEventInviteValue<T>(value: T): T {
  try {
    return captureChannelMoveSyncValue(value)
  } catch {
    fail("snapshot")
  }
}
export function captureEventInviteRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  try {
    return captureNativeRequestOptions(value)
  } catch {
    fail("cancelled")
  }
}
export function canonicalEventInviteId(value: unknown): string {
  if (
    typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) ||
    BigInt(value) > DISCORD_SNOWFLAKE_MAX
  ) fail("input")
  return value
}
type Data = Record<string, unknown>
function record(
  value: unknown,
  allowed?: readonly string[],
  required: readonly string[] = [],
): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const r = value as Data
  if (
    allowed && Reflect.ownKeys(r).some((k) => typeof k !== "string" || !allowed.includes(k)) ||
    required.some((k) => !Object.hasOwn(r, k))
  ) fail()
  return r
}
function envelope(value: unknown, keys?: readonly string[]): Data {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) {
    fail("input")
  }
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) fail("input")
  const result: Data = {}
  for (const k of Reflect.ownKeys(value)) {
    if (typeof k !== "string" || keys && !keys.includes(k)) fail("input")
    const d = Object.getOwnPropertyDescriptor(value, k)!
    if (!("value" in d) || !d.enumerable) fail("input")
    Object.defineProperty(result, k, { value: d.value, enumerable: true })
  }
  return result
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}
function text(value: unknown): string {
  if (typeof value !== "string") fail()
  return value
}
function nullableText(value: unknown): string | null {
  return value === null ? null : text(value)
}
function timestamp(value: unknown): string {
  exactIsoTimestampInstant(value)
  return value as string
}
function nullableTimestamp(value: unknown): string | null {
  return value === null ? null : timestamp(value)
}
function nullableId(value: unknown): string | null {
  return value === null ? null : canonicalEventInviteId(value)
}
const INT32_MIN = -2_147_483_648
const INT32_MAX = 2_147_483_647
function integer(value: unknown, min = INT32_MIN, max = INT32_MAX): number {
  if (
    typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max ||
    Object.is(value, -0)
  ) fail()
  return value
}
function mask(value: unknown): string {
  if (
    typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,19})$/u.test(value) ||
    BigInt(value) > DISCORD_SNOWFLAKE_MAX || unknownDiscordPermissionBits(BigInt(value)) !== 0n
  ) fail()
  return value
}

export interface EventInviteAssociation {
  scheduledEventId: string
  acknowledgeEventExposure: true
}
export interface EventInviteExpected {
  guildId: string
  scheduledEventId: string
  channelId: string
}
export type EventInviteEntityType = 1 | 2 | 3
export type EventInviteUsefulStatus = 1 | 2
export interface EventInviteEventView {
  scheduledEventId: string
  guildId: string
  entityType: EventInviteEntityType
  status: EventInviteUsefulStatus
  eventChannelId: string | null
  inviteChannelId: string
  privacyLevel: 2
  recurringParent: boolean
  occurrenceSelected: false
  scheduledStartTime: string
  scheduledEndTime: string | null
  exceptionCount: number
  unknownFieldCount: number
}
export interface EventInvitePublicViewProof {
  basis: "everyone-only" | "external-guild-visible"
  channelId: string | null
  viewChannel: true | "not-applicable"
  additionalRolesApplied: false
  memberSpecificOverwritesApplied: false
  ignoredMemberOverwriteCount: number
  recipientEligibilityVerified: false
}
declare const EVENT_BRAND: unique symbol
declare const EXPANSION_BRAND: unique symbol
export interface EventInviteEventSnapshot {
  readonly [EVENT_BRAND]: true
}
export interface EventInviteExpansionSnapshot {
  readonly [EXPANSION_BRAND]: true
}
interface State {
  expected: Readonly<EventInviteExpected>
  raw: Readonly<Data>
  shared: Readonly<Data>
  view: Readonly<EventInviteEventView>
}
const EVENTS = new WeakMap<object, State>(), EXPANSIONS = new WeakMap<object, State>()
const VOLATILE = new Set(["creator", "user_count", "user_rsvp"])
const REQUIRED = Object.freeze([
  "id",
  "guild_id",
  "name",
  "description",
  "channel_id",
  "creator_id",
  "image",
  "scheduled_start_time",
  "scheduled_end_time",
  "status",
  "entity_type",
  "entity_id",
  "recurrence_rule",
  "privacy_level",
  "guild_scheduled_event_exceptions",
])
const KNOWN = new Set([...REQUIRED, "entity_metadata", ...VOLATILE])
const ENTITY_TYPES = Object.freeze({ stage: 1, voice: 2, external: 3 })
const USEFUL_STATUSES = new Set([1, 2])
const CHANNEL_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.text,
  DISCORD_CHANNEL_TYPES.voice,
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.stageVoice,
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
])
export function hasEventInviteAssociation(value: unknown): boolean {
  const r = envelope(value)
  if (!Object.hasOwn(r, "eventAssociation")) {
    if ("eventAssociation" in (value as object)) fail("input")
    return false
  }
  if (r.eventAssociation === undefined) fail("input")
  return true
}
export function normalizeEventInviteAssociation(value: unknown): Readonly<EventInviteAssociation> {
  try {
    const r = record(captureEventInviteData(value), [
      "scheduledEventId",
      "acknowledgeEventExposure",
    ], ["scheduledEventId", "acknowledgeEventExposure"])
    if (r.acknowledgeEventExposure !== true) fail()
    return freeze({
      scheduledEventId: canonicalEventInviteId(r.scheduledEventId),
      acknowledgeEventExposure: true,
    })
  } catch {
    fail("input")
  }
}
function expected(value: EventInviteExpected): Readonly<EventInviteExpected> {
  const r = record(captureEventInviteData(value), ["guildId", "scheduledEventId", "channelId"], [
    "guildId",
    "scheduledEventId",
    "channelId",
  ])
  return freeze({
    guildId: canonicalEventInviteId(r.guildId),
    scheduledEventId: canonicalEventInviteId(r.scheduledEventId),
    channelId: canonicalEventInviteId(r.channelId),
  })
}
function recurrence(value: unknown): void {
  if (value === null) return
  const r = record(value, undefined, [
    "start",
    "frequency",
    "interval",
    "by_weekday",
    "by_n_weekday",
    "by_month",
    "by_month_day",
  ])
  timestamp(r.start)
  integer(r.frequency, 0, 3)
  integer(r.interval)
  if (Object.hasOwn(r, "end")) nullableTimestamp(r.end)
  if (Object.hasOwn(r, "count") && r.count !== null) integer(r.count)
  for (const key of ["by_weekday", "by_month", "by_month_day", "by_year_day"]) {
    if (!Object.hasOwn(r, key)) continue
    const a = r[key]
    if (a === null) continue
    if (!Array.isArray(a) || new Set(a).size !== a.length) fail()
    for (const v of a) {
      integer(
        v,
        key === "by_weekday" ? 0 : key === "by_month" ? 1 : INT32_MIN,
        key === "by_weekday" ? 6 : key === "by_month" ? 12 : INT32_MAX,
      )
    }
  }
  if (r.by_n_weekday !== null) {
    if (!Array.isArray(r.by_n_weekday)) fail()
    for (const v of r.by_n_weekday) {
      const row = record(v, undefined, ["n", "day"])
      integer(row.n)
      integer(row.day, 0, 6)
    }
  }
}
function exceptions(value: unknown, eventId: string): number {
  if (!Array.isArray(value)) fail()
  const ids = new Set<string>()
  for (const v of value) {
    const r = record(v, undefined, [
        "event_id",
        "event_exception_id",
        "scheduled_start_time",
        "scheduled_end_time",
        "is_canceled",
      ]),
      id = canonicalEventInviteId(r.event_exception_id)
    if (
      canonicalEventInviteId(r.event_id) !== eventId || ids.has(id) ||
      typeof r.is_canceled !== "boolean"
    ) fail()
    ids.add(id)
    nullableTimestamp(r.scheduled_start_time)
    nullableTimestamp(r.scheduled_end_time)
  }
  return value.length
}
function snapshot(value: unknown, selection: EventInviteExpected, native: boolean): State {
  const e = expected(selection),
    raw = record(
      captureEventInviteData(value),
      undefined,
      native ? [...REQUIRED, "entity_metadata"] : REQUIRED,
    )
  if (
    Buffer.byteLength(JSON.stringify(raw), "utf8") >
      (native ? EVENT_INVITE_LIMITS.eventResponseBytes : EVENT_INVITE_LIMITS.inviteResponseBytes)
  ) fail()
  if (
    canonicalEventInviteId(raw.id) !== e.scheduledEventId ||
    canonicalEventInviteId(raw.guild_id) !== e.guildId || raw.privacy_level !== 2 ||
    raw.entity_type !== ENTITY_TYPES.stage && raw.entity_type !== ENTITY_TYPES.voice &&
      raw.entity_type !== ENTITY_TYPES.external ||
    !USEFUL_STATUSES.has(raw.status as number)
  ) fail()
  const channelId = nullableId(raw.channel_id),
    entityType = raw.entity_type as EventInviteEntityType
  if (entityType === ENTITY_TYPES.external ? channelId !== null : channelId !== e.channelId) fail()
  text(raw.name)
  nullableText(raw.description)
  nullableText(raw.image)
  nullableId(raw.creator_id)
  nullableId(raw.entity_id)
  timestamp(raw.scheduled_start_time)
  nullableTimestamp(raw.scheduled_end_time)
  if (
    raw.scheduled_end_time !== null &&
    exactIsoTimestampInstant(raw.scheduled_end_time) <=
      exactIsoTimestampInstant(raw.scheduled_start_time)
  ) fail()
  recurrence(raw.recurrence_rule)
  const exceptionCount = exceptions(raw.guild_scheduled_event_exceptions, e.scheduledEventId)
  if (native) {
    if (entityType === ENTITY_TYPES.external) {
      const m = record(raw.entity_metadata, undefined, ["location"])
      text(m.location)
      if (raw.scheduled_end_time === null) fail()
    } else if (raw.entity_metadata !== null) record(raw.entity_metadata)
  }
  if (Object.hasOwn(raw, "creator")) {
    const c = record(raw.creator)
    if (
      Object.hasOwn(c, "id") && canonicalEventInviteId(c.id) !== raw.creator_id &&
      raw.creator_id !== null
    ) fail()
  }
  const witness: Data = {}, shared: Data = {}
  for (const k of Object.keys(raw).sort()) {
    if (VOLATILE.has(k)) continue
    witness[k] = raw[k]
    if ((REQUIRED as readonly string[]).includes(k)) shared[k] = raw[k]
  }
  const view: EventInviteEventView = {
    scheduledEventId: e.scheduledEventId,
    guildId: e.guildId,
    entityType,
    status: raw.status as EventInviteUsefulStatus,
    eventChannelId: channelId,
    inviteChannelId: e.channelId,
    privacyLevel: 2,
    recurringParent: raw.recurrence_rule !== null,
    occurrenceSelected: false,
    scheduledStartTime: raw.scheduled_start_time as string,
    scheduledEndTime: raw.scheduled_end_time as string | null,
    exceptionCount,
    unknownFieldCount: Object.keys(raw).filter((k) => !KNOWN.has(k)).length,
  }
  return freeze({ expected: e, raw: witness, shared, view })
}
function trusted(value: unknown, map: WeakMap<object, State>): State {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail("snapshot")
  const s = map.get(value)
  if (!s) fail("snapshot")
  return s
}
export function snapshotEventInviteEvent(
  raw: unknown,
  e: EventInviteExpected,
): EventInviteEventSnapshot {
  try {
    const s = snapshot(raw, e, true), result = Object.freeze({}) as EventInviteEventSnapshot
    EVENTS.set(result, s)
    return result
  } catch {
    fail("event")
  }
}
export function snapshotEventInviteExpansion(
  raw: unknown,
  e: EventInviteExpected,
): EventInviteExpansionSnapshot {
  try {
    const s = snapshot(raw, e, false), result = Object.freeze({}) as EventInviteExpansionSnapshot
    EXPANSIONS.set(result, s)
    return result
  } catch {
    fail("expansion")
  }
}
export function eventInviteEventView(
  value: EventInviteEventSnapshot,
): Readonly<EventInviteEventView> {
  return trusted(value, EVENTS).view
}
export function eventInviteEventWitness(
  value: EventInviteEventSnapshot,
): Readonly<Record<string, unknown>> {
  return trusted(value, EVENTS).raw
}
export function assertEventInviteEventsMatch(
  before: EventInviteEventSnapshot,
  after: EventInviteEventSnapshot,
): void {
  const a = trusted(before, EVENTS), b = trusted(after, EVENTS)
  if (!isDeepStrictEqual(a.expected, b.expected) || !isDeepStrictEqual(a.raw, b.raw)) {
    fail("event-drift")
  }
}
function comparable(value: Readonly<Data>): Data {
  const out = record(captureEventInviteData(value))
  for (const key of ["scheduled_start_time", "scheduled_end_time"]) {
    if (out[key] !== null) out[key] = exactIsoTimestampInstant(out[key]).toString()
  }
  if (out.recurrence_rule !== null) {
    const r = record(out.recurrence_rule)
    for (const key of ["start", "end"]) {
      if (Object.hasOwn(r, key) && r[key] !== null) {
        r[key] = exactIsoTimestampInstant(r[key]).toString()
      }
    }
  }
  for (const v of out.guild_scheduled_event_exceptions as Data[]) {
    for (const key of ["scheduled_start_time", "scheduled_end_time"]) {
      if (v[key] !== null) v[key] = exactIsoTimestampInstant(v[key]).toString()
    }
  }
  return out
}
export function assertEventInviteExpansion(
  native: EventInviteEventSnapshot,
  embedded: EventInviteExpansionSnapshot,
): void {
  const a = trusted(native, EVENTS), b = trusted(embedded, EXPANSIONS)
  if (
    !isDeepStrictEqual(a.expected, b.expected) ||
    !isDeepStrictEqual(comparable(a.shared), comparable(b.shared))
  ) fail("expansion")
}
function checkedChannel(value: unknown, s: State): DiscordChannel {
  const c = record(captureEventInviteData(value), undefined, [
    "id",
    "guild_id",
    "type",
    "flags",
    "permission_overwrites",
  ])
  if (
    canonicalEventInviteId(c.id) !== s.expected.channelId ||
    canonicalEventInviteId(c.guild_id) !== s.expected.guildId ||
    !CHANNEL_TYPES.has(c.type as number) ||
    (BigInt(integer(c.flags, 0, Number.MAX_SAFE_INTEGER)) &
        BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n ||
    s.view.entityType === ENTITY_TYPES.stage && c.type !== DISCORD_CHANNEL_TYPES.stageVoice ||
    s.view.entityType === ENTITY_TYPES.voice && c.type !== DISCORD_CHANNEL_TYPES.voice
  ) fail()
  if (
    !Array.isArray(c.permission_overwrites) ||
    c.permission_overwrites.length > DISCORD_LIMITS.channelPermissionOverwrites
  ) fail()
  const seen = new Set<string>()
  for (const value of c.permission_overwrites) {
    const r = record(value, ["id", "type", "allow", "deny"], ["id", "type", "allow", "deny"]),
      id = canonicalEventInviteId(r.id),
      allow = mask(r.allow),
      deny = mask(r.deny)
    if (r.type !== 0 && r.type !== 1 || seen.has(id) || (BigInt(allow) & BigInt(deny)) !== 0n) {
      fail()
    }
    seen.add(id)
  }
  return c as unknown as DiscordChannel
}
export function assertEventInviteChannel(value: EventInviteEventSnapshot, channel: unknown): void {
  try {
    checkedChannel(channel, trusted(value, EVENTS))
  } catch {
    fail("channel")
  }
}
export function proveEventInvitePublicView(
  value: {
    event: EventInviteEventSnapshot
    guildId: string
    guildOwnerId: string
    roles: readonly DiscordRole[]
    channel: DiscordChannel
  },
): Readonly<EventInvitePublicViewProof> {
  try {
    const input = envelope(value, ["event", "guildId", "guildOwnerId", "roles", "channel"]),
      s = trusted(input.event, EVENTS),
      guildId = canonicalEventInviteId(input.guildId),
      ownerId = canonicalEventInviteId(input.guildOwnerId),
      roles = captureEventInviteData(input.roles),
      channel = checkedChannel(input.channel, s)
    if (
      guildId !== s.expected.guildId || !Array.isArray(roles) || roles.length < 1 ||
      roles.length > DISCORD_LIMITS.guildRoles
    ) fail()
    const ids = new Set<string>()
    for (const v of roles) {
      const r = record(v, undefined, ["id", "permissions", "position", "name", "managed"]),
        id = canonicalEventInviteId(r.id)
      if (ids.has(id) || typeof r.managed !== "boolean") fail()
      ids.add(id)
      mask(r.permissions)
      integer(r.position, 0, Number.MAX_SAFE_INTEGER)
      text(r.name)
    }
    const everyone = (roles as DiscordRole[]).find((r) => r.id === guildId)
    if (!everyone || everyone.position !== 0 || everyone.managed || everyone.name !== "@everyone") {
      fail()
    }
    const seen = new Set<string>()
    for (const v of channel.permission_overwrites!) {
      const r = record(v, ["id", "type", "allow", "deny"], ["id", "type", "allow", "deny"]),
        id = canonicalEventInviteId(r.id),
        allow = mask(r.allow),
        deny = mask(r.deny)
      if (
        r.type !== 0 && r.type !== 1 || r.type === 0 && !ids.has(id) || seen.has(id) ||
        (BigInt(allow) & BigInt(deny)) !== 0n
      ) fail()
      seen.add(id)
    }
    if (s.view.entityType === ENTITY_TYPES.external) {
      return freeze({
        basis: "external-guild-visible",
        channelId: null,
        viewChannel: "not-applicable",
        additionalRolesApplied: false,
        memberSpecificOverwritesApplied: false,
        ignoredMemberOverwriteCount: 0,
        recipientEligibilityVerified: false,
      })
    }
    const r = evaluatePrincipalPermissions({
      guildId,
      guildOwnerId: ownerId,
      roles: roles as DiscordRole[],
      subject: { kind: "role", id: guildId },
      channel,
      permissionChannel: channel,
      requestedPermissions: ["VIEW_CHANNEL"],
    })
    if (
      r.confidence !== "complete" || r.unknownPermissionBits !== "0" || r.allowed !== true ||
      !r.effectivePermissionNames.includes("VIEW_CHANNEL") ||
      r.ineffectivePermissions.includes("VIEW_CHANNEL")
    ) fail()
    return freeze({
      basis: "everyone-only",
      channelId: s.expected.channelId,
      viewChannel: true,
      additionalRolesApplied: false,
      memberSpecificOverwritesApplied: false,
      ignoredMemberOverwriteCount: r.ignoredMemberOverwriteCount,
      recipientEligibilityVerified: false,
    })
  } catch {
    fail("visibility")
  }
}
export function decorateEventInviteUrl(code: unknown, eventId: unknown): string {
  try {
    const id = canonicalEventInviteId(eventId)
    if (
      typeof code !== "string" || code.length < 1 || code.length > INVITE_LIMITS.codeCharacters ||
      code === "." || code === ".." || /[\u0000-\u001f\u007f]/u.test(code)
    ) fail()
    return `https://discord.gg/${encodeURIComponent(code)}?event=${id}`
  } catch {
    fail("url")
  }
}
