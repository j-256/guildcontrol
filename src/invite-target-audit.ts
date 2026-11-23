import { createHmac, timingSafeEqual } from "node:crypto"
import { types as utilTypes } from "node:util"
import { captureChannelMoveSyncData, captureChannelMoveSyncValue } from "./channel-move-sync.js"
import { DISCORD_SNOWFLAKE_MAX, INVITE_REFERENCE_PATTERN } from "./constants.js"
import { exactIsoTimestampInstant } from "./exact-iso-timestamp.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import type { RequestOptions } from "./types.js"

export const INVITE_TARGET_AUDIT_LIMITS = Object.freeze({ users: 10_000, csvBytes: 262_144, jobBytes: 65_536, pageDefault: 100, pageMaximum: 1_000, cursorCharacters: 4_096, bytes: 8_388_608, depth: 16, nodes: 524_288, keys: 128, array: 1_000 })
export type InviteTargetAuditEvidenceReason = "input" | "snapshot" | "csv" | "job" | "cursor" | "cancelled"
const REASONS: readonly InviteTargetAuditEvidenceReason[] = Object.freeze(["input", "snapshot", "csv", "job", "cursor", "cancelled"])
export class InviteTargetAuditEvidenceError extends Error {
  readonly reasonCode: InviteTargetAuditEvidenceReason
  constructor(reason: InviteTargetAuditEvidenceReason = "snapshot") {
    const safe = REASONS.includes(reason) ? reason : "snapshot"
    super(`Discord invite target-audit evidence is unavailable: ${safe}`)
    this.name = "InviteTargetAuditEvidenceError"
    this.reasonCode = safe
  }
}
function fail(reason: InviteTargetAuditEvidenceReason = "snapshot"): never { throw new InviteTargetAuditEvidenceError(reason) }
function assertSafeSerializationPrototypes(): void {
  if (Object.getPrototypeOf(Array.prototype) !== Object.prototype || Object.getPrototypeOf(Object.prototype) !== null || Object.getOwnPropertyDescriptor(Object.prototype, "toJSON") || Object.getOwnPropertyDescriptor(Array.prototype, "toJSON")) fail("snapshot")
}
export function captureInviteTargetAuditData<T>(value: T): T {
  try { assertSafeSerializationPrototypes(); return captureChannelMoveSyncData(value) } catch { fail("snapshot") }
}
export function captureInviteTargetAuditValue<T>(value: T): T {
  try { assertSafeSerializationPrototypes(); return captureChannelMoveSyncValue(value) } catch { fail("snapshot") }
}
export function captureInviteTargetAuditRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  try { return captureNativeRequestOptions(value) } catch { fail("cancelled") }
}
export function canonicalInviteTargetAuditId(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail("input")
  return value
}
export interface InviteTargetAuditRequest { guildId: string; channelId: string; inviteRef: string }
export interface InviteTargetUsersListRequest extends InviteTargetAuditRequest { limit?: number; cursor?: string }
export interface NormalizedInviteTargetUsersListRequest extends InviteTargetAuditRequest { limit: number; cursor: string | null }
export interface InviteTargetUsersJobView {
  readonly status: 0 | 1 | 2 | 3
  readonly statusName: "unspecified" | "processing" | "completed" | "failed"
  readonly totalUsers: number
  readonly processedUsers: number
  readonly createdAt: string | null
  readonly completedAt: string | null
  readonly errorPresent: boolean
  readonly unknownFieldCount: number
}
export interface InviteTargetUsersCursorPayload extends InviteTargetAuditRequest { version: 1; setDigest: string; offset: number }
const CONTEXT_KEYS = Object.freeze(["guildId", "channelId", "inviteRef"])
type Data = Record<string, unknown>
function record(value: unknown, allowed?: readonly string[], required: readonly string[] = []): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const raw = value as Data
  if (allowed && Object.keys(raw).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(raw, key))) fail()
  return raw
}
function context(raw: Data): InviteTargetAuditRequest {
  if (typeof raw.inviteRef !== "string" || !INVITE_REFERENCE_PATTERN.test(raw.inviteRef)) fail()
  return { guildId: canonicalInviteTargetAuditId(raw.guildId), channelId: canonicalInviteTargetAuditId(raw.channelId), inviteRef: raw.inviteRef }
}
export function normalizeInviteTargetAuditRequest(value: unknown): Readonly<InviteTargetAuditRequest> {
  try { return Object.freeze(context(record(captureInviteTargetAuditData(value), CONTEXT_KEYS, CONTEXT_KEYS))) } catch { fail("input") }
}
export function normalizeInviteTargetUsersListRequest(value: unknown): Readonly<NormalizedInviteTargetUsersListRequest> {
  try {
    const raw = record(captureInviteTargetAuditData(value), [...CONTEXT_KEYS, "limit", "cursor"], CONTEXT_KEYS)
    const limit = Object.hasOwn(raw, "limit") ? integer(raw.limit, 1, INVITE_TARGET_AUDIT_LIMITS.pageMaximum) : INVITE_TARGET_AUDIT_LIMITS.pageDefault
    const cursor = Object.hasOwn(raw, "cursor") ? raw.cursor : null
    if (Object.hasOwn(raw, "cursor") && (typeof cursor !== "string" || cursor.length < 1 || cursor.length > INVITE_TARGET_AUDIT_LIMITS.cursorCharacters)) fail()
    return Object.freeze({ ...context(raw), limit, cursor: cursor as string | null })
  } catch { fail("input") }
}
function integer(value: unknown, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0) || value < minimum || value > maximum) fail()
  return value
}
declare const INVITE_TARGET_USERS_BRAND: unique symbol
export interface InviteTargetUsersSnapshot { readonly [INVITE_TARGET_USERS_BRAND]: true }
export interface InviteTargetUsersView {
  readonly userIds: readonly string[]
  readonly userCount: number
  readonly emptyListMeaning: "not-inferred" | "not-applicable"
}
const SETS = new WeakMap<object, Readonly<InviteTargetUsersView>>()
export function snapshotInviteTargetUsers(csv: unknown): InviteTargetUsersSnapshot {
  try {
    if (typeof csv !== "string" || Buffer.byteLength(csv, "utf8") > INVITE_TARGET_AUDIT_LIMITS.csvBytes) fail()
    let text = csv.startsWith("\uFEFF") ? csv.slice(1) : csv
    text = text.replace(/\r\n/gu, "\n")
    if (text.includes("\r")) fail()
    const lines = text.split("\n")
    if (lines.at(-1) === "") lines.pop()
    function cell(line: string): string {
      if (line.startsWith('"') && line.endsWith('"') && line.length >= 2) return line.slice(1, -1)
      return line
    }
    if (cell(lines.shift() ?? "") !== "user_id" || lines.length > INVITE_TARGET_AUDIT_LIMITS.users) fail()
    const users = new Set<string>()
    for (const line of lines) {
      const id = canonicalInviteTargetAuditId(cell(line))
      if (users.has(id)) fail()
      users.add(id)
    }
    const userIds = Object.freeze([...users].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0))
    const view = Object.freeze({ userIds, userCount: userIds.length, emptyListMeaning: userIds.length === 0 ? "not-inferred" as const : "not-applicable" as const })
    const handle = Object.freeze(Object.create(null)) as InviteTargetUsersSnapshot
    SETS.set(handle, view)
    return handle
  } catch { fail("csv") }
}
export function inviteTargetUsersView(snapshot: InviteTargetUsersSnapshot): Readonly<InviteTargetUsersView> {
  const view = SETS.get(snapshot)
  if (!view) fail("snapshot")
  return view
}
const SET_DOMAIN = "guildcontrol-invite-target-audit-set.v1"
const CURSOR_DOMAIN = "guildcontrol-invite-target-audit-cursor.v1"
const DIGEST_PATTERN = /^hmac-sha256:[a-f0-9]{64}$/u
const CURSOR_PREFIX = "ituc_v1."
export const INVITE_TARGET_AUDIT_CURSOR_PATTERN = /^ituc_v1\.((?=[A-Za-z0-9_-])(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-][AQgw]|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048])?)\.([a-f0-9]{64})$/u
const TYPED_ARRAY_PROTOTYPE = Object.getPrototypeOf(Uint8Array.prototype)
const TYPED_ARRAY_LENGTH = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, "byteLength")!.get!
const TYPED_ARRAY_BUFFER = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, "buffer")!.get!
const TYPED_ARRAY_SET = Uint8Array.prototype.set
function signature(key: Uint8Array, domain: string, payload: string): string {
  if (!key || utilTypes.isProxy(key) || !utilTypes.isUint8Array(key)) fail()
  const length = TYPED_ARRAY_LENGTH.call(key) as number
  if (length < 32 || length > 1_024 || utilTypes.isSharedArrayBuffer(TYPED_ARRAY_BUFFER.call(key))) fail()
  const copy = new Uint8Array(length)
  TYPED_ARRAY_SET.call(copy, key)
  try { return createHmac("sha256", copy).update(domain).update("\0").update(payload).digest("hex") } finally { copy.fill(0) }
}
export function inviteTargetUsersSetDigest(key: Uint8Array, snapshot: InviteTargetUsersSnapshot): string {
  try { assertSafeSerializationPrototypes(); return `hmac-sha256:${signature(key, SET_DOMAIN, JSON.stringify(inviteTargetUsersView(snapshot).userIds))}` } catch { fail("snapshot") }
}
const JOB_KEYS = Object.freeze(["status", "total_users", "processed_users", "created_at", "completed_at", "error_message"])
const STATUS_NAMES = Object.freeze(["unspecified", "processing", "completed", "failed"] as const)
const UINT32_MAXIMUM = 4_294_967_295
function reportedTimestamp(value: unknown): string | null {
  if (value === null) return null
  exactIsoTimestampInstant(value)
  return value as string
}
export function projectInviteTargetUsersJob(value: unknown): Readonly<InviteTargetUsersJobView> {
  try {
    const raw = record(captureInviteTargetAuditData(value), undefined, JOB_KEYS)
    if (Buffer.byteLength(JSON.stringify(raw), "utf8") > INVITE_TARGET_AUDIT_LIMITS.jobBytes) fail()
    const status = integer(raw.status, 0, 3) as InviteTargetUsersJobView["status"]
    if (raw.error_message !== null && typeof raw.error_message !== "string") fail()
    return Object.freeze({ status, statusName: STATUS_NAMES[status], totalUsers: integer(raw.total_users, 0, UINT32_MAXIMUM), processedUsers: integer(raw.processed_users, 0, UINT32_MAXIMUM), createdAt: reportedTimestamp(raw.created_at), completedAt: reportedTimestamp(raw.completed_at), errorPresent: raw.error_message !== null, unknownFieldCount: Object.keys(raw).filter(key => !JOB_KEYS.includes(key)).length })
  } catch { fail("job") }
}
const CURSOR_KEYS = Object.freeze(["version", ...CONTEXT_KEYS, "setDigest", "offset"])
function cursorPayload(value: unknown): Readonly<InviteTargetUsersCursorPayload> {
  const raw = record(captureInviteTargetAuditData(value), CURSOR_KEYS, CURSOR_KEYS)
  if (raw.version !== 1 || typeof raw.setDigest !== "string" || !DIGEST_PATTERN.test(raw.setDigest)) fail()
  return Object.freeze({ version: 1, ...context(raw), setDigest: raw.setDigest, offset: integer(raw.offset, 1, INVITE_TARGET_AUDIT_LIMITS.users) })
}
export function encodeInviteTargetUsersCursor(key: Uint8Array, payload: InviteTargetUsersCursorPayload): string {
  try {
    const encoded = Buffer.from(JSON.stringify(cursorPayload(payload)), "utf8").toString("base64url")
    const cursor = `${CURSOR_PREFIX}${encoded}.${signature(key, CURSOR_DOMAIN, encoded)}`
    if (cursor.length > INVITE_TARGET_AUDIT_LIMITS.cursorCharacters) fail()
    return cursor
  } catch { fail("cursor") }
}
export function decodeInviteTargetUsersCursor(key: Uint8Array, cursor: string, expected: InviteTargetAuditRequest): Readonly<InviteTargetUsersCursorPayload> {
  try {
    const selected = normalizeInviteTargetAuditRequest(expected)
    if (typeof cursor !== "string" || cursor.length > INVITE_TARGET_AUDIT_LIMITS.cursorCharacters) fail()
    const match = INVITE_TARGET_AUDIT_CURSOR_PATTERN.exec(cursor)
    if (!match) fail()
    const encoded = match[1]!, supplied = Buffer.from(match[2]!, "hex"), calculated = Buffer.from(signature(key, CURSOR_DOMAIN, encoded), "hex")
    if (supplied.length !== calculated.length || !timingSafeEqual(supplied, calculated)) fail()
    const bytes = Buffer.from(encoded, "base64url")
    if (bytes.toString("base64url") !== encoded) fail()
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
    const payload = cursorPayload(JSON.parse(text))
    if (JSON.stringify(payload) !== text || CONTEXT_KEYS.some(key => payload[key as keyof InviteTargetAuditRequest] !== selected[key as keyof InviteTargetAuditRequest])) fail()
    return payload
  } catch { fail("cursor") }
}
