import { types as utilTypes } from "node:util"
import { DISCORD_LIMITS, SCHEMA_VERSION } from "./constants.js"
import { canonicalGuildOverviewId, GUILD_OVERVIEW_LIMITS, GuildOverviewEvidenceError } from "./guild-overview.js"
import { exactIsoTimestampInstant } from "./exact-iso-timestamp.js"

export const MEMBER_EXPORT_FORMAT = "guildcontrol.member-export.v1"
export const MEMBER_EXPORT_FIELDS = Object.freeze(
  ["userId", "roleIds", "bot", "joinedAt", "pending", "timeoutUntil"] as const,
)
export const MEMBER_EXPORT_WARNINGS = Object.freeze(
  [
    "Membership can change during collection; this export is a bounded observation.",
    "Profile and role names are omitted; absent state stays unknown.",
    "The caller controls retention of the returned JSON artifact.",
  ] as const,
)
export const MEMBER_EXPORT_LIMITS = Object.freeze({
  defaultMembers: 1000,
  maxMembers: 10000,
  defaultPages: 10,
  maxPages: 10,
  defaultBytes: 262144,
  minBytes: 8192,
  maxBytes: 2097152,
  nativePage: GUILD_OVERVIEW_LIMITS.memberPageSize,
})
export const MEMBER_EXPORT_STATES = Object.freeze(
  [
    "exhausted",
    "member-limit",
    "page-limit",
    "byte-limit",
    "provider-unavailable",
    "invalid-evidence",
  ] as const,
)

export interface MemberExportRequest {
  guildId: string
  afterUserId?: string
  memberLimit?: number
  pageLimit?: number
  maxBytes?: number
}
export interface NormalizedMemberExportRequest extends MemberExportRequest {
  memberLimit: number
  pageLimit: number
  maxBytes: number
}
export type MemberExportTimestamp = { state: "unreported" } | { state: "reported"; value: string | null }
export interface MemberExportRecord {
  userId: string
  roleIds: readonly string[]
  bot: boolean | null
  joinedAt: MemberExportTimestamp
  pending: boolean | null
  timeoutUntil: MemberExportTimestamp
}
export interface MemberExportLimits {
  memberLimit: number
  pageLimit: number
  maxBytes: number
  effectiveMaxBytes: number
}
export interface MemberExportCoverage {
  state: typeof MEMBER_EXPORT_STATES[number]
  startAfterUserId: string | null
  pagesRead: number
  pagesAccepted: number
  exportedMembers: number
  nextAfterUserId: string | null
}
export interface MemberExportContext {
  schemaVersion: typeof SCHEMA_VERSION
  status: "ok" | "partial" | "unavailable"
  applicationId: string
  botUserId: string
  guildId: string
  startedAt: string
  finishedAt: string
  atomic: false
  limits: MemberExportLimits
  coverage: MemberExportCoverage
  warnings: typeof MEMBER_EXPORT_WARNINGS
}
export interface MemberExportDocument extends MemberExportContext {
  format: typeof MEMBER_EXPORT_FORMAT
  fields: typeof MEMBER_EXPORT_FIELDS
  members: readonly MemberExportRecord[]
}
export interface MemberExportArtifact {
  format: typeof MEMBER_EXPORT_FORMAT
  mediaType: "application/json"
  encoding: "utf-8"
  byteLength: number
  digest: string
  document: MemberExportDocument
}
export interface MemberExportResult extends MemberExportContext {
  artifact: MemberExportArtifact | null
}

const MISSING = Symbol()
export function invalidExportEvidence(): never {
  throw new GuildOverviewEvidenceError()
}
function record(value: unknown): object {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) invalidExportEvidence()
  const proto = Object.getPrototypeOf(value)
  if (proto !== null && proto !== Object.prototype) invalidExportEvidence()
  return value
}
function own(obj: object, key: string): unknown {
  const d = Object.getOwnPropertyDescriptor(obj, key)
  if (!d) {
    if (key in obj) invalidExportEvidence()
    return MISSING
  }
  if (!d.enumerable || !Object.hasOwn(d, "value")) invalidExportEvidence()
  return d.value
}
export function exportObjectFields(value: unknown, keys: readonly string[], optional = false): Record<string, unknown> {
  const obj = record(value)
  const present = Reflect.ownKeys(obj)
  if (present.some((k) => typeof k !== "string" || !keys.includes(k)) || !optional && present.length !== keys.length) {
    invalidExportEvidence()
  }
  const fields: Record<string, unknown> = Object.create(null)
  for (const key of keys) {
    const field = own(obj, key)
    if (field !== MISSING) fields[key] = field
  }
  return fields
}
function boundedInteger(value: unknown, low: number, high: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < low || value > high) invalidExportEvidence()
  return value
}
export function normalizeMemberExportRequest(value: unknown): Readonly<NormalizedMemberExportRequest> {
  try {
    const fields = exportObjectFields(value, ["guildId", "afterUserId", "memberLimit", "pageLimit", "maxBytes"], true)
    const bound = (key: string, fallback: number, low: number, high: number) =>
      Object.hasOwn(fields, key) ? boundedInteger(fields[key], low, high) : fallback
    const limits = MEMBER_EXPORT_LIMITS
    return Object.freeze({
      guildId: canonicalGuildOverviewId(fields.guildId),
      ...(Object.hasOwn(fields, "afterUserId") ? { afterUserId: canonicalGuildOverviewId(fields.afterUserId) } : {}),
      memberLimit: bound("memberLimit", limits.defaultMembers, 1, limits.maxMembers),
      pageLimit: bound("pageLimit", limits.defaultPages, 1, limits.maxPages),
      maxBytes: bound("maxBytes", limits.defaultBytes, limits.minBytes, limits.maxBytes),
    })
  } catch {
    throw new RangeError("Discord member export request is invalid")
  }
}

function arrayItems<T>(value: unknown, limit: number, project: (item: unknown) => T): T[] {
  if (
    utilTypes.isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
    value.length > limit || Reflect.ownKeys(value).length !== value.length + 1
  ) invalidExportEvidence()
  return Array.from({ length: value.length }, (_, i) => project(own(value, String(i))))
}
function compareIds(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)
}
function timestamp(value: unknown, native: boolean): MemberExportTimestamp {
  if (native && value === MISSING) return Object.freeze({ state: "unreported" })
  if (!native) {
    const state = own(record(value), "state")
    if (state === "unreported") {
      exportObjectFields(value, ["state"])
      return Object.freeze({ state })
    }
    if (state !== "reported") invalidExportEvidence()
    value = exportObjectFields(value, ["state", "value"]).value
  }
  if (value !== null) {
    if (typeof value !== "string") invalidExportEvidence()
    try {
      exactIsoTimestampInstant(value)
    } catch {
      invalidExportEvidence()
    }
  }
  return Object.freeze({ state: "reported", value })
}
function flag(value: unknown, native: boolean): boolean | null {
  if (value === (native ? MISSING : null)) return null
  if (typeof value !== "boolean") invalidExportEvidence()
  return value
}
function identityMarkers(obj: object, userId: string, guildId: string) {
  for (const [keys, expected] of [[["id", "userId", "user_id"], userId], [["guildId", "guild_id"], guildId]] as const) {
    for (const key of keys) {
      const marker = own(obj, key)
      if (marker !== MISSING && marker !== expected) invalidExportEvidence()
    }
  }
  const guild = own(obj, "guild")
  if (guild !== MISSING && own(record(guild), "id") !== guildId) invalidExportEvidence()
}
function member(value: unknown, nativeGuild?: string): MemberExportRecord {
  const native = nativeGuild !== undefined
  const row = native ? record(value) : exportObjectFields(value, MEMBER_EXPORT_FIELDS)
  const user = native ? record(own(row, "user")) : row
  const userId = canonicalGuildOverviewId(own(user, native ? "id" : "userId"))
  if (native) {
    identityMarkers(row, userId, nativeGuild)
    identityMarkers(user, userId, nativeGuild)
  }
  const roles = arrayItems(own(row, native ? "roles" : "roleIds"), DISCORD_LIMITS.guildRoles, canonicalGuildOverviewId)
  if (native) roles.sort(compareIds)
  if (roles.some((id, i) => i > 0 && compareIds(roles[i - 1]!, id) >= 0)) invalidExportEvidence()
  return Object.freeze({
    userId,
    roleIds: Object.freeze(roles),
    bot: flag(own(user, "bot"), native),
    joinedAt: timestamp(own(row, native ? "joined_at" : "joinedAt"), native),
    pending: flag(own(row, "pending"), native),
    timeoutUntil: timestamp(own(row, native ? "communication_disabled_until" : "timeoutUntil"), native),
  })
}
interface ExportRowSelection {
  after: string | undefined
  limit: number
  sort: boolean
  nativeGuild?: string
  botUserId?: string
  rowByteBudget?: number
}
export function captureExportRows(value: unknown, selection: ExportRowSelection) {
  const { after, limit, sort, nativeGuild, botUserId, rowByteBudget } = selection
  let remainingBytes = rowByteBudget ?? Infinity, count = 0
  const rows = arrayItems(value, limit, (item) => {
    const owned = member(item, nativeGuild)
    if (rowByteBudget !== undefined) {
      remainingBytes -= Buffer.byteLength(JSON.stringify(owned)) + Number(count > 0)
      if (remainingBytes < 0) invalidExportEvidence()
      count++
    }
    return owned
  })
  if (sort) rows.sort((a, b) => compareIds(a.userId, b.userId))
  let cursor = after
  for (const row of rows) {
    if (row.userId === botUserId && row.bot === false) invalidExportEvidence()
    if (cursor !== undefined && compareIds(row.userId, cursor) <= 0) invalidExportEvidence()
    cursor = row.userId
  }
  return { rows: Object.freeze(rows), remainingBytes }
}
export function projectMemberExportPage(
  raw: unknown,
  guildId: string,
  after: string | undefined,
  limit: number,
): readonly MemberExportRecord[] {
  boundedInteger(limit, 1, MEMBER_EXPORT_LIMITS.nativePage)
  return captureExportRows(raw, {
    after: after === undefined ? undefined : canonicalGuildOverviewId(after),
    limit,
    sort: true,
    nativeGuild: canonicalGuildOverviewId(guildId),
  }).rows
}
