import { isDeepStrictEqual, types as utilTypes } from "node:util"
import { DiscordApiError, PolicyError } from "./errors.js"
import { assertGuildOverviewNotAborted } from "./guild-overview.js"
import { createHash } from "node:crypto"
import { DISCORD_CHANNEL_FLAGS, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { captureChannelMoveSyncData, captureChannelMoveSyncValue } from "./channel-move-sync.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { exactIsoTimestampInstant } from "./exact-iso-timestamp.js"
import type { DiscordMessage, RequestOptions } from "./types.js"
import { normalizeSearchMessage } from "./normalize.js"

export const THREAD_DISCOVERY_LIMITS = Object.freeze({
  parentResponseBytes: 65_536,
  responseBytes: 8_388_608,
  inventoryBytes: 8_388_608,
  outputBytes: 262_144,
  bytes: 8_388_608,
  depth: 16,
  nodes: 524_288,
  keys: 128,
  array: 1_000,
  nameCodeUnits: 100,
  maximumSlop: 100,
  searchLimit: 25,
  maximumOffset: 9_975,
  tagIds: 20,
  archiveMinimum: 2,
  archiveLimit: 100,
  membershipProofs: 100,
})
export const ACTIVE_METADATA_REASONS = [
  "provider-unavailable",
  "invalid-evidence",
  "unsupported-metadata",
  "conflicting-observations",
  "scope-filtered",
  "private-membership-unverified",
  "membership-proof-bound",
] as const
export type ActiveThreadMetadataReason = typeof ACTIVE_METADATA_REASONS[number]
export interface ActiveThreadMetadataRow {
  id: string
  parentChannelId: string
  type: 10 | 11 | 12
  name: string
}
export interface ActiveThreadMetadataParent {
  parentChannelId: string
  status: "observed" | "partial" | "unavailable"
  rows: ActiveThreadMetadataRow[]
  observedCount: number | null
  withheldCount: number | null
  membershipProofReads: number
  reasons: ActiveThreadMetadataReason[]
}
export interface ActiveMetadataReadClient {
  getCurrentApplication(options?: RequestOptions): Promise<unknown>
  getCurrentUser(options?: RequestOptions): Promise<unknown>
  getGuild(guildId: string, options?: RequestOptions): Promise<unknown>
  getGuildMember(guildId: string, botId: string, options?: RequestOptions): Promise<unknown>
  getGuildRoles(guildId: string, options?: RequestOptions): Promise<unknown>
  getChannelForThreadDiscovery(parentId: string, options?: RequestOptions): Promise<unknown>
  getActiveThreadsForDiscovery(guildId: string, options?: RequestOptions): Promise<unknown>
  getThreadMembershipForDiscovery(threadId: string, botId: string, options?: RequestOptions): Promise<unknown>
}
export interface ActiveThreadMetadataRequest {
  guildId: string
  parentChannelIds: readonly string[]
}
export interface ActiveThreadMetadataObservation {
  applicationId: string
  botUserId: string
  guildId: string
  parents: readonly ActiveThreadMetadataParent[]
  assertCurrent(): void
}
export function throwGlobalResourceReadError(error: unknown, options: RequestOptions): void {
  assertGuildOverviewNotAborted(options)
  if (!error || typeof error !== "object" || utilTypes.isProxy(error)) return
  const prototype = Object.getPrototypeOf(error)
  if (prototype === DiscordApiError.prototype && Object.getOwnPropertyDescriptor(error, "status")?.value === 401) {
    throw new DiscordApiError({
      status: 401,
      method: "GET",
      route: "/guilds/{guild.id}",
      message: "Discord resource authentication failed",
    })
  }
  if (prototype === PolicyError.prototype) {
    throw new PolicyError("Discord resource read scope could not be verified")
  }
  let name: unknown = Object.getOwnPropertyDescriptor(error, "name")?.value
  if (prototype === DOMException.prototype) {
    try {
      name = Object.getOwnPropertyDescriptor(DOMException.prototype, "name")!.get!.call(error)
    } catch {
      return
    }
  }
  if (name === "AbortError") throw new DOMException("Discord resource read was aborted", "AbortError")
}

const NATIVE_PROMISE_THEN = Promise.prototype.then

export function captureActiveMetadataObservation(
  value: unknown,
  expected: ActiveThreadMetadataRequest & { applicationId: string; botUserId: string },
  supplied: RequestOptions = {},
): ActiveThreadMetadataObservation {
  const options = captureNativeRequestOptions(supplied)
  const envelope = ownRecord(value, ["applicationId", "botUserId", "guildId", "parents", "assertCurrent"])
  const applicationId = canonicalThreadDiscoveryId(envelope.applicationId)
  const botUserId = canonicalThreadDiscoveryId(envelope.botUserId)
  const guildId = canonicalThreadDiscoveryId(envelope.guildId)
  const witness = envelope.assertCurrent
  if (
    applicationId !== expected.applicationId || botUserId !== expected.botUserId || guildId !== expected.guildId ||
    typeof witness !== "function" || utilTypes.isProxy(witness) || utilTypes.isAsyncFunction(witness) ||
    utilTypes.isGeneratorFunction(witness)
  ) fail("response")
  const rawParents = captureThreadDiscoveryValue(envelope.parents)
  if (!Array.isArray(rawParents) || !rawParents.length || rawParents.length !== expected.parentChannelIds.length) {
    fail("response")
  }
  const selected = new Set(expected.parentChannelIds)
  if (selected.size !== rawParents.length) fail("response")
  const seen = new Set<string>()
  let proofs = 0, accounted = 0
  const parents = rawParents.map((raw, index): ActiveThreadMetadataParent => {
    const parent = ownRecord(raw, [
      "parentChannelId",
      "status",
      "rows",
      "observedCount",
      "withheldCount",
      "membershipProofReads",
      "reasons",
    ])
    const parentChannelId = canonicalThreadDiscoveryId(parent.parentChannelId)
    if (
      parentChannelId !== expected.parentChannelIds[index] || !Array.isArray(parent.rows) ||
      !Array.isArray(parent.reasons)
    ) fail("response")
    const status = oneOf(parent.status, ["observed", "partial", "unavailable"] as const)
    const membershipProofReads = integer(parent.membershipProofReads, 0, THREAD_DISCOVERY_LIMITS.membershipProofs)
    proofs += membershipProofReads
    if (proofs > THREAD_DISCOVERY_LIMITS.membershipProofs) fail("response")
    const reasons = parent.reasons.map((reason) => oneOf(reason, ACTIVE_METADATA_REASONS))
    if (new Set(reasons).size !== reasons.length) fail("response")
    if (status === "unavailable") {
      if (
        parent.rows.length || parent.observedCount !== null || parent.withheldCount !== null || !reasons.length ||
        reasons.some((reason) => reason !== "provider-unavailable" && reason !== "invalid-evidence")
      ) fail("response")
      return {
        parentChannelId,
        status,
        rows: [],
        observedCount: null,
        withheldCount: null,
        membershipProofReads,
        reasons,
      }
    }
    const observedCount = integer(parent.observedCount, 0, THREAD_DISCOVERY_LIMITS.array)
    const withheldCount = integer(parent.withheldCount, 0, THREAD_DISCOVERY_LIMITS.array)
    accounted += observedCount + withheldCount
    if (
      accounted > THREAD_DISCOVERY_LIMITS.array || observedCount !== parent.rows.length ||
      status === "observed" && (withheldCount !== 0 || reasons.length !== 0) ||
      status === "partial" && (!reasons.length || reasons.some((reason) =>
          reason === "provider-unavailable" || reason === "invalid-evidence"
        )) ||
      withheldCount === 0 &&
        reasons.some((reason) => reason !== "scope-filtered" && reason !== "conflicting-observations") ||
      withheldCount > 0 && reasons.every((reason) => reason === "scope-filtered")
    ) fail("response")
    const rows = parent.rows.map((rawRow): ActiveThreadMetadataRow => {
      const row = ownRecord(rawRow, ["id", "parentChannelId", "type", "name"])
      const id = canonicalThreadDiscoveryId(row.id), { type, name } = row
      if (
        row.parentChannelId !== parentChannelId || selected.has(id) || id === guildId || seen.has(id) ||
        type !== 10 && type !== 11 && type !== 12 || typeof name !== "string" || !name.length ||
        name.length > THREAD_DISCOVERY_LIMITS.nameCodeUnits || /[\p{Cc}\p{Cs}]/u.test(name)
      ) fail("response")
      seen.add(id)
      return { id, parentChannelId, type, name }
    })
    return { parentChannelId, status, rows, observedCount, withheldCount, membershipProofReads, reasons }
  })
  if (
    parents.some((parent) => parent.reasons.includes("membership-proof-bound")) &&
    proofs !== THREAD_DISCOVERY_LIMITS.membershipProofs
  ) fail("response")
  const assertCurrent = () => {
    assertGuildOverviewNotAborted(options)
    try {
      const returned: unknown = Reflect.apply(witness, value, [])
      if (returned !== undefined) {
        // Observe a native rejection without calling a returned object's then or catch method
        if (utilTypes.isPromise(returned)) Reflect.apply(NATIVE_PROMISE_THEN, returned, [() => {}, () => {}])
        throw new PolicyError("Discord active thread scope witness is invalid")
      }
      assertGuildOverviewNotAborted(options)
    } catch (error) {
      throwGlobalResourceReadError(error, options)
      throw new PolicyError("Discord active thread read scope could not be verified")
    }
  }
  return Object.freeze({ applicationId, botUserId, guildId, parents: freeze(parents), assertCurrent })
}

export function groupActiveMetadata(raw: unknown, guildId: string) {
  const body = record(captureThreadDiscoveryValue(raw), undefined, ["threads"])
  if (
    !Array.isArray(body.threads) || body.threads.length > THREAD_DISCOVERY_LIMITS.array ||
    Object.hasOwn(body, "has_more") && body.has_more !== false ||
    Object.hasOwn(body, "members") && !Array.isArray(body.members) ||
    Object.hasOwn(body, "first_messages") && !Array.isArray(body.first_messages)
  ) fail("response")
  const groups = new Map<string, { identity: ReturnType<typeof identityRow>; data: unknown }[]>()
  for (const data of body.threads) {
    const identity = identityRow(data, guildId)
    const group = groups.get(identity.id)
    if (group) group.push({ identity, data })
    else groups.set(identity.id, [{ identity, data }])
  }
  return [...groups.values()].sort(([a], [b]) =>
    a!.identity.id.length - b!.identity.id.length || (a!.identity.id < b!.identity.id ? -1 : 1)
  )
}

export type ThreadDiscoveryEvidenceReason =
  | "input"
  | "cursor-context"
  | "response"
  | "identity"
  | "metadata"
  | "starter-evidence"
  | "output-limit"
  | "cancelled"
const REASONS: readonly ThreadDiscoveryEvidenceReason[] = Object.freeze([
  "input",
  "cursor-context",
  "response",
  "identity",
  "metadata",
  "starter-evidence",
  "output-limit",
  "cancelled",
])
export class ThreadDiscoveryEvidenceError extends Error {
  readonly reasonCode: ThreadDiscoveryEvidenceReason
  constructor(reasonCode: ThreadDiscoveryEvidenceReason = "input") {
    const safe = REASONS.includes(reasonCode) ? reasonCode : "input"
    super(`Discord thread discovery evidence is unavailable: ${safe}`)
    this.name = "ThreadDiscoveryEvidenceError"
    this.reasonCode = safe
  }
}
function fail(reason: ThreadDiscoveryEvidenceReason = "input"): never {
  throw new ThreadDiscoveryEvidenceError(reason)
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) freeze(item)
    Object.freeze(value)
  }
  return value
}
export function captureThreadDiscoveryData<T>(value: T): T {
  try {
    return captureChannelMoveSyncData(value)
  } catch {
    fail()
  }
}
export function captureThreadDiscoveryValue<T>(value: T): T {
  try {
    return captureChannelMoveSyncValue(value)
  } catch {
    fail()
  }
}
export function captureThreadDiscoveryRequestOptions(
  value: RequestOptions,
): Readonly<RequestOptions> {
  try {
    return captureNativeRequestOptions(value)
  } catch {
    fail("cancelled")
  }
}
export function canonicalThreadDiscoveryId(value: unknown): string {
  if (
    typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) ||
    BigInt(value) > DISCORD_SNOWFLAKE_MAX
  ) fail("identity")
  return value
}
export function canonicalThreadSearchBoundaryId(value: unknown): string {
  if (
    typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,19})$/u.test(value) ||
    BigInt(value) > DISCORD_SNOWFLAKE_MAX
  ) fail("input")
  return value
}
function record(
  value: unknown,
  keys?: readonly string[],
  required: readonly string[] = [],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const row = value as Record<string, unknown>
  if (
    keys && Object.keys(row).some((key) => !keys.includes(key)) ||
    required.some((key) => !Object.hasOwn(row, key))
  ) fail()
  return row
}
function integer(value: unknown, min: number, max: number): number {
  if (
    typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0) ||
    value < min || value > max
  ) fail()
  return value
}
function oneOf<T extends string>(value: unknown, choices: readonly T[]): T {
  if (typeof value !== "string" || !choices.includes(value as T)) fail()
  return value as T
}
function timestamp(value: unknown): string {
  try {
    exactIsoTimestampInstant(value)
  } catch {
    fail()
  }
  return value as string
}
const DIGEST = /^sha256:[a-f0-9]{64}$/u
const VISIBILITIES = Object.freeze(["public", "private", "joined-private"] as const)
const SORT_BY = Object.freeze(
  ["relevance", "creation_time", "last_message_time", "archive_time"] as const,
)
const SORT_ORDER = Object.freeze(["asc", "desc"] as const)
const TAG_SETTING = Object.freeze(["match_all", "match_some"] as const)
export const THREAD_DISCOVERY_ENUMS = Object.freeze({
  visibility: VISIBILITIES,
  tagSetting: TAG_SETTING,
  sortBy: SORT_BY,
  sortOrder: SORT_ORDER,
})
export type ThreadDiscoveryVisibility = typeof VISIBILITIES[number]
export interface ThreadSearchContinuation {
  queryDigest: string
  offset: number
}
export interface ThreadArchiveContinuation {
  queryDigest: string
  kind: "archive-time" | "thread-id"
  value: string
}
export interface ThreadSearchNativeQuery {
  limit: number
  offset: number
  name?: string
  slop?: number
  minId?: string
  maxId?: string
  tagIds?: readonly string[]
  tagSetting?: typeof TAG_SETTING[number]
  archived?: boolean
  sortBy?: typeof SORT_BY[number]
  sortOrder?: typeof SORT_ORDER[number]
}
export interface ThreadArchiveNativeQuery {
  visibility: ThreadDiscoveryVisibility
  limit: number
  before?: string
}
export interface SearchThreadsRequest extends Omit<ThreadSearchNativeQuery, "limit" | "offset"> {
  guildId: string
  channelId: string
  acknowledgeIncidentalStarterContent: true
  includeStarterMessages?: boolean
  limit?: number
  offset?: number
  continuation?: ThreadSearchContinuation
}
export interface ListThreadsRequest {
  guildId: string
  channelId: string
  visibility?: ThreadDiscoveryVisibility
  limit?: number
  beforeTimestamp?: string
  beforeThreadId?: string
  continuation?: ThreadArchiveContinuation
}
export interface NormalizedSearchThreadsRequest extends ThreadSearchNativeQuery {
  mode: "search"
  guildId: string
  channelId: string
  acknowledgeIncidentalStarterContent: true
  includeStarterMessages: boolean
  continuation?: ThreadSearchContinuation
}
export interface NormalizedListThreadsRequest {
  mode: "list"
  guildId: string
  channelId: string
  visibility: ThreadDiscoveryVisibility
  limit: number
  includeActive: boolean
  beforeTimestamp?: string
  beforeThreadId?: string
  continuation?: ThreadArchiveContinuation
}
const NATIVE_SEARCH_KEYS = [
  "limit",
  "offset",
  "name",
  "slop",
  "minId",
  "maxId",
  "tagIds",
  "tagSetting",
  "archived",
  "sortBy",
  "sortOrder",
]
export function normalizeThreadSearchNativeQuery(value: unknown): ThreadSearchNativeQuery {
  try {
    const r = record(captureThreadDiscoveryData(value), NATIVE_SEARCH_KEYS, ["limit", "offset"]),
      out: ThreadSearchNativeQuery = {
        limit: integer(r.limit, 1, THREAD_DISCOVERY_LIMITS.searchLimit),
        offset: integer(r.offset, 0, THREAD_DISCOVERY_LIMITS.maximumOffset),
      }
    if (Object.hasOwn(r, "name")) {
      if (typeof r.name !== "string" || r.name.length > THREAD_DISCOVERY_LIMITS.nameCodeUnits) {
        fail()
      }
      out.name = r.name
    }
    if (Object.hasOwn(r, "slop")) out.slop = integer(r.slop, 0, THREAD_DISCOVERY_LIMITS.maximumSlop)
    if (Object.hasOwn(r, "minId")) out.minId = canonicalThreadSearchBoundaryId(r.minId)
    if (Object.hasOwn(r, "maxId")) out.maxId = canonicalThreadSearchBoundaryId(r.maxId)
    if (Object.hasOwn(r, "tagIds")) {
      if (!Array.isArray(r.tagIds) || r.tagIds.length > THREAD_DISCOVERY_LIMITS.tagIds) fail()
      const tags = r.tagIds.map(canonicalThreadDiscoveryId)
      if (new Set(tags).size !== tags.length) fail()
      out.tagIds = tags
    }
    if (Object.hasOwn(r, "tagSetting")) out.tagSetting = oneOf(r.tagSetting, TAG_SETTING)
    if (Object.hasOwn(r, "archived")) {
      if (typeof r.archived !== "boolean") fail()
      out.archived = r.archived
    }
    if (Object.hasOwn(r, "sortBy")) out.sortBy = oneOf(r.sortBy, SORT_BY)
    if (Object.hasOwn(r, "sortOrder")) out.sortOrder = oneOf(r.sortOrder, SORT_ORDER)
    return freeze(out)
  } catch {
    fail()
  }
}
export function compileThreadSearchNativeQuery(value: unknown): string {
  const r = normalizeThreadSearchNativeQuery(value), q = new URLSearchParams()
  for (
    const [key, wire] of [
      ["name", "name"],
      ["slop", "slop"],
      ["minId", "min_id"],
      ["maxId", "max_id"],
      ["tagSetting", "tag_setting"],
      ["archived", "archived"],
      ["sortBy", "sort_by"],
      ["sortOrder", "sort_order"],
      ["limit", "limit"],
      ["offset", "offset"],
    ] as const
  ) if (Object.hasOwn(r, key)) q.set(wire, String(r[key]))
  if (r.tagIds) { for (const id of r.tagIds) q.append("tag", id) }
  return q.toString()
}
export function normalizeThreadArchiveNativeQuery(value: unknown): ThreadArchiveNativeQuery {
  try {
    const r = record(captureThreadDiscoveryData(value), ["visibility", "limit", "before"], [
        "visibility",
        "limit",
      ]),
      visibility = oneOf(r.visibility, VISIBILITIES),
      out: ThreadArchiveNativeQuery = {
        visibility,
        limit: integer(
          r.limit,
          THREAD_DISCOVERY_LIMITS.archiveMinimum,
          THREAD_DISCOVERY_LIMITS.archiveLimit,
        ),
      }
    if (Object.hasOwn(r, "before")) {
      out.before = visibility === "joined-private"
        ? canonicalThreadDiscoveryId(r.before)
        : timestamp(r.before)
    }
    return freeze(out)
  } catch {
    fail()
  }
}
export function compileThreadArchiveNativeQuery(
  value: unknown,
): { visibility: ThreadDiscoveryVisibility; query: string } {
  const r = normalizeThreadArchiveNativeQuery(value),
    query = new URLSearchParams({ limit: String(r.limit) })
  if (r.before !== undefined) query.set("before", r.before)
  return { visibility: r.visibility, query: query.toString() }
}
function checksum(value: unknown): string {
  if (typeof value !== "string" || !DIGEST.test(value)) fail("cursor-context")
  return value
}
export function normalizeSearchThreadsRequest(value: unknown): NormalizedSearchThreadsRequest {
  try {
    const r = record(captureThreadDiscoveryData(value), [
        "guildId",
        "channelId",
        "acknowledgeIncidentalStarterContent",
        "includeStarterMessages",
        "continuation",
        ...NATIVE_SEARCH_KEYS,
      ], ["guildId", "channelId", "acknowledgeIncidentalStarterContent"]),
      guildId = canonicalThreadDiscoveryId(r.guildId),
      channelId = canonicalThreadDiscoveryId(r.channelId)
    if (
      r.acknowledgeIncidentalStarterContent !== true ||
      Object.hasOwn(r, "includeStarterMessages") && typeof r.includeStarterMessages !== "boolean"
    ) fail()
    let continuation: ThreadSearchContinuation | undefined
    if (Object.hasOwn(r, "continuation")) {
      if (Object.hasOwn(r, "offset")) fail()
      const c = record(r.continuation, ["queryDigest", "offset"], ["queryDigest", "offset"])
      continuation = {
        queryDigest: checksum(c.queryDigest),
        offset: integer(c.offset, 0, THREAD_DISCOVERY_LIMITS.maximumOffset),
      }
    }
    const native: Record<string, unknown> = {
      limit: Object.hasOwn(r, "limit") ? r.limit : THREAD_DISCOVERY_LIMITS.searchLimit,
      offset: continuation?.offset ?? (Object.hasOwn(r, "offset") ? r.offset : 0),
    }
    for (const key of NATIVE_SEARCH_KEYS) {
      if (key !== "limit" && key !== "offset" && Object.hasOwn(r, key)) native[key] = r[key]
    }
    return freeze({
      mode: "search",
      guildId,
      channelId,
      acknowledgeIncidentalStarterContent: true,
      includeStarterMessages: Object.hasOwn(r, "includeStarterMessages")
        ? r.includeStarterMessages as boolean
        : false,
      ...normalizeThreadSearchNativeQuery(native),
      ...(continuation ? { continuation } : {}),
    })
  } catch {
    fail()
  }
}
export function normalizeListThreadsRequest(value: unknown): NormalizedListThreadsRequest {
  try {
    const r = record(captureThreadDiscoveryData(value), [
        "guildId",
        "channelId",
        "visibility",
        "limit",
        "beforeTimestamp",
        "beforeThreadId",
        "continuation",
      ], ["guildId", "channelId"]),
      guildId = canonicalThreadDiscoveryId(r.guildId),
      channelId = canonicalThreadDiscoveryId(r.channelId),
      visibility = Object.hasOwn(r, "visibility") ? oneOf(r.visibility, VISIBILITIES) : "public",
      limit = Object.hasOwn(r, "limit")
        ? integer(
          r.limit,
          THREAD_DISCOVERY_LIMITS.archiveMinimum,
          THREAD_DISCOVERY_LIMITS.archiveLimit,
        )
        : THREAD_DISCOVERY_LIMITS.archiveLimit
    let beforeTimestamp: string | undefined,
      beforeThreadId: string | undefined,
      continuation: ThreadArchiveContinuation | undefined
    if (Object.hasOwn(r, "continuation")) {
      if (Object.hasOwn(r, "beforeTimestamp") || Object.hasOwn(r, "beforeThreadId")) fail()
      const c = record(r.continuation, ["queryDigest", "kind", "value"], [
          "queryDigest",
          "kind",
          "value",
        ]),
        kind = visibility === "joined-private" ? "thread-id" : "archive-time"
      if (c.kind !== kind) fail()
      const cursor = kind === "thread-id" ? canonicalThreadDiscoveryId(c.value) : timestamp(c.value)
      continuation = { queryDigest: checksum(c.queryDigest), kind, value: cursor }
      if (kind === "thread-id") beforeThreadId = cursor
      else beforeTimestamp = cursor
    }
    if (Object.hasOwn(r, "beforeTimestamp")) {
      if (visibility === "joined-private") fail()
      beforeTimestamp = timestamp(r.beforeTimestamp)
    }
    if (Object.hasOwn(r, "beforeThreadId")) {
      if (visibility !== "joined-private") fail()
      beforeThreadId = canonicalThreadDiscoveryId(r.beforeThreadId)
    }
    return freeze({
      mode: "list",
      guildId,
      channelId,
      visibility,
      limit,
      includeActive: beforeTimestamp === undefined && beforeThreadId === undefined,
      ...(beforeTimestamp === undefined ? {} : { beforeTimestamp }),
      ...(beforeThreadId === undefined ? {} : { beforeThreadId }),
      ...(continuation ? { continuation } : {}),
    })
  } catch {
    fail()
  }
}
export function threadSearchNativeQuery(
  request: NormalizedSearchThreadsRequest,
): ThreadSearchNativeQuery {
  const r = captureThreadDiscoveryData(request), value: Record<string, unknown> = {}
  for (const key of NATIVE_SEARCH_KEYS) {
    if (Object.hasOwn(r, key)) value[key] = (r as unknown as Record<string, unknown>)[key]
  }
  return normalizeThreadSearchNativeQuery(value)
}
export function threadArchiveNativeQuery(
  request: NormalizedListThreadsRequest,
): ThreadArchiveNativeQuery {
  const r = captureThreadDiscoveryData(request)
  return normalizeThreadArchiveNativeQuery({
    visibility: r.visibility,
    limit: r.limit,
    ...(r.beforeThreadId === undefined && r.beforeTimestamp === undefined
      ? {}
      : { before: r.beforeThreadId ?? r.beforeTimestamp }),
  })
}
export function threadDiscoveryQueryDigest(
  identity: { applicationId: string; botId: string },
  request: NormalizedListThreadsRequest | NormalizedSearchThreadsRequest,
): string {
  const ids = record(captureThreadDiscoveryData(identity), ["applicationId", "botId"], [
      "applicationId",
      "botId",
    ]),
    r = captureThreadDiscoveryData(request)
  canonicalThreadDiscoveryId(ids.applicationId)
  canonicalThreadDiscoveryId(ids.botId)
  const selectors: Record<string, unknown> = { ...r }
  for (
    const key of ["continuation", "offset", "beforeTimestamp", "beforeThreadId", "includeActive"]
  ) delete selectors[key]
  return `sha256:${
    createHash("sha256").update(
      JSON.stringify(
        captureThreadDiscoveryData({
          domain: "guildcontrol-thread-discovery-query.v1",
          identity: ids,
          selectors,
        }),
      ),
    ).digest("hex")
  }`
}
export function assertThreadDiscoveryContinuation(
  identity: { applicationId: string; botId: string },
  request: NormalizedListThreadsRequest | NormalizedSearchThreadsRequest,
): string {
  const r = captureThreadDiscoveryData(request), digest = threadDiscoveryQueryDigest(identity, r)
  if (r.continuation !== undefined && r.continuation.queryDigest !== digest) fail("cursor-context")
  return digest
}
export type ThreadDiscoveryObserved<T> = { state: "omitted" } | { state: "null" } | {
  state: "reported"
  value: T
}
export interface ThreadDiscoveryMetadataView {
  archived: ThreadDiscoveryObserved<boolean>
  locked: ThreadDiscoveryObserved<boolean>
  autoArchiveDuration: ThreadDiscoveryObserved<number>
  archiveTimestamp: ThreadDiscoveryObserved<string>
  createTimestamp: ThreadDiscoveryObserved<string>
  invitable: ThreadDiscoveryObserved<boolean>
}
export interface ThreadDiscoveryThreadView {
  id: string
  guildId: string
  parentId: string
  type: 10 | 11 | 12 | null
  name: ThreadDiscoveryObserved<string>
  ownerId: ThreadDiscoveryObserved<string>
  flags: ThreadDiscoveryObserved<number>
  metadata: ThreadDiscoveryObserved<ThreadDiscoveryMetadataView>
  appliedTagIds: ThreadDiscoveryObserved<readonly string[]>
  rateLimitPerUser: ThreadDiscoveryObserved<number>
  messageCount: ThreadDiscoveryObserved<number>
  memberCount: ThreadDiscoveryObserved<number>
  totalMessageSent: ThreadDiscoveryObserved<number>
  unknownFieldCount: number
  unknownEnumCount: number
  missingRequiredFieldCount: number
  memberExpansionObserved: boolean
  completeSupportedProjection: boolean
}
export interface ThreadDiscoveryRow {
  raw: Readonly<{ id: string; guild_id: string; parent_id: string; type: number }>
  view: ThreadDiscoveryThreadView
}
export type ThreadDiscoveryParentType = 0 | 5 | 15 | 16
export interface ThreadDiscoveryExpected {
  guildId: string
  channelId: string
  parentType: ThreadDiscoveryParentType
}
export interface ThreadDiscoveryMetadataSample {
  kind: "active" | "public" | "private" | "joined-private"
  rows: readonly ThreadDiscoveryRow[]
  rawThreadCount: number
  hasMore: ThreadDiscoveryObserved<boolean>
  discardedMemberCount: number
  discardedStarterMessageCount: number
  starterMessagesObserved: boolean
  unknownFieldCount: number
}
export interface ThreadSearchSample {
  kind: "page"
  rows: readonly ThreadDiscoveryRow[]
  rawThreadCount: number
  hasMore: boolean
  totalResults: number
  starterCandidates: readonly unknown[]
  starterMessagesObserved: boolean
  discardedStarterMessageCount: number
  discardedMemberCount: number
  unknownFieldCount: number
}
export interface ThreadSearchNotReadySample {
  kind: "index-not-ready"
  code: number
  documentsIndexed: number
  retryAfter: { value: number; unit: "unknown" }
  unknownFieldCount: number
}
export type ThreadDiscoveryStarterMessageView =
  & Omit<Partial<ReturnType<typeof normalizeSearchMessage>>, "author" | "attachments">
  & {
    author: { id: string; username: string; bot?: boolean; globalName?: string | null }
    attachments?: readonly {
      id: string
      filename: string
      size: number
      contentType?: string | null
    }[]
  }
export interface ThreadSearchStarterView {
  message: ThreadDiscoveryStarterMessageView
  threadId: string
  binding: "thread-channel" | "public-anchor"
  chronologicalStarterVerified: false
  qualifiedMissingFields: readonly string[]
}
export interface ThreadSearchStarterProjection {
  messages: readonly ThreadSearchStarterView[]
  omittedUnboundCount: number
  omittedUnsupportedTypeCount: number
  partial: boolean
  chronologicalStarterVerified: false
}
export type ThreadDiscoveryContinuationStatus =
  | "end-of-observed-page"
  | "next-page-available"
  | "non-advancing"
  | "offset-bound"
  | "cursor-evidence"
  | "scope-cursor-withheld"
export interface ThreadDiscoveryPage {
  kind: "list"
  activeThreads: readonly ThreadDiscoveryThreadView[]
  archivedThreads: readonly ThreadDiscoveryThreadView[]
  page: {
    hasMore: ThreadDiscoveryObserved<boolean>
    nextContinuation: ThreadArchiveContinuation | null
    continuationStatus: ThreadDiscoveryContinuationStatus
    rawReturned: number
    returned: number
  }
  coverage: {
    atomic: false
    timestampTiesVerified: false
    joinedPrivateSubset: boolean
    duplicateThreadCount: number
    conflictingThreadCount: number
    scopeDiscardedCount: number
    partial: boolean
  }
  privacy: {
    discardedMemberCount: number
    discardedStarterMessageCount: number
    starterMessagesObserved: boolean
  }
}
export interface ThreadSearchPage {
  kind: "search"
  threads: readonly ThreadDiscoveryThreadView[]
  firstMessages: {
    state: "omitted" | "discarded" | "reported"
    messages: readonly ThreadSearchStarterView[]
    discardedCount: number
    omittedUnboundCount: number
    omittedUnsupportedTypeCount: number
    chronologicalStarterVerified: false
  }
  page: {
    hasMore: boolean
    totalResults: number
    nextContinuation: ThreadSearchContinuation | null
    continuationStatus: ThreadDiscoveryContinuationStatus
    rawReturned: number
    returned: number
  }
  coverage: {
    atomic: false
    indexedCompletenessVerified: false
    scopeDiscardedCount: number
    unknownFieldCount: number
    partial: boolean
  }
  privacy: { discardedMemberCount: number }
}
export type ThreadSearchNotReadyPage = ThreadSearchNotReadySample
const ROWS = new WeakSet<object>()
const SAMPLES = new WeakMap<
  object,
  ThreadDiscoveryExpected & { includeStarterMessages?: boolean }
>()
function ownRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) {
    fail("response")
  }
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) fail("response")
  const names = Reflect.ownKeys(value)
  if (
    names.length !== keys.length ||
    names.some((key) => typeof key !== "string" || !keys.includes(key))
  ) fail("response")
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail("response")
    Object.defineProperty(out, key, { value: descriptor.value, enumerable: true })
  }
  return out
}
function expectedParent(value: unknown): ThreadDiscoveryExpected {
  const input = record(captureThreadDiscoveryData(value), ["guildId", "channelId", "parentType"], [
      "guildId",
      "channelId",
      "parentType",
    ]),
    parentType = input.parentType
  if (parentType !== 0 && parentType !== 5 && parentType !== 15 && parentType !== 16) {
    fail("identity")
  }
  return {
    guildId: canonicalThreadDiscoveryId(input.guildId),
    channelId: canonicalThreadDiscoveryId(input.channelId),
    parentType,
  }
}
function observed<T>(
  row: Record<string, unknown>,
  key: string,
  parse: (value: unknown) => T,
  nullable = false,
): ThreadDiscoveryObserved<T> {
  if (!Object.hasOwn(row, key)) return { state: "omitted" }
  if (row[key] === null) {
    if (!nullable) fail("metadata")
    return { state: "null" }
  }
  return { state: "reported", value: parse(row[key]) }
}
function text(value: unknown): string {
  if (typeof value !== "string") fail("metadata")
  return value
}
function bool(value: unknown): boolean {
  if (typeof value !== "boolean") fail("metadata")
  return value
}
function int32(value: unknown): number {
  return integer(value, -2_147_483_648, 2_147_483_647)
}
function tags(value: unknown): readonly string[] {
  if (!Array.isArray(value)) fail("metadata")
  const ids = value.map(canonicalThreadDiscoveryId)
  if (new Set(ids).size !== ids.length) fail("metadata")
  return ids
}
const THREAD_FIELDS = [
  "id",
  "guild_id",
  "parent_id",
  "type",
  "name",
  "flags",
  "owner_id",
  "thread_metadata",
  "applied_tags",
  "rate_limit_per_user",
  "message_count",
  "member_count",
  "total_message_sent",
  "member",
  "last_message_id",
  "last_pin_timestamp",
  "bitrate",
  "user_limit",
  "rtc_region",
  "video_quality_mode",
  "permissions",
]
const METADATA_FIELDS = [
  "archived",
  "archive_timestamp",
  "auto_archive_duration",
  "locked",
  "create_timestamp",
  "invitable",
]
function identityRow(
  value: unknown,
  guildId: string,
): { id: string; guild_id: string; parent_id: string; type: number } {
  const row = record(value, undefined, ["id", "guild_id", "parent_id", "type"]),
    id = canonicalThreadDiscoveryId(row.id),
    guild = canonicalThreadDiscoveryId(row.guild_id),
    parent = canonicalThreadDiscoveryId(row.parent_id),
    type = integer(row.type, 0, 2_147_483_647)
  if (guild !== guildId || id === parent || [0, 1, 2, 3, 4, 5, 13, 14, 15, 16].includes(type)) {
    fail("identity")
  }
  return { id, guild_id: guild, parent_id: parent, type }
}
export function snapshotThreadDiscoveryRow(
  raw: unknown,
  expected: { guildId: string; channelId: string },
): ThreadDiscoveryRow {
  const context = record(captureThreadDiscoveryData(expected), ["guildId", "channelId"], [
      "guildId",
      "channelId",
    ]),
    guildId = canonicalThreadDiscoveryId(context.guildId),
    channelId = canonicalThreadDiscoveryId(context.channelId),
    r = record(captureThreadDiscoveryData(raw)),
    identity = identityRow(r, guildId)
  if (identity.parent_id !== channelId) fail("identity")
  let unknownFieldCount = Object.keys(r).filter((key) => !THREAD_FIELDS.includes(key)).length,
    unknownEnumCount = [10, 11, 12].includes(identity.type) ? 0 : 1,
    missingRequiredFieldCount = [
      "name",
      "flags",
      "owner_id",
      "thread_metadata",
      "message_count",
      "member_count",
      "total_message_sent",
    ].filter((key) => !Object.hasOwn(r, key)).length
  const metadata = observed(r, "thread_metadata", (value) => {
    const m = record(value)
    unknownFieldCount += Object.keys(m).filter((key) => !METADATA_FIELDS.includes(key)).length
    missingRequiredFieldCount +=
      ["archived", "archive_timestamp", "auto_archive_duration", "locked"].filter((key) =>
        !Object.hasOwn(m, key)
      ).length
    const duration = observed(m, "auto_archive_duration", int32)
    if (duration.state === "reported" && ![60, 1440, 4320, 10080].includes(duration.value)) {
      unknownEnumCount++
    }
    return {
      archived: observed(m, "archived", bool),
      locked: observed(m, "locked", bool),
      autoArchiveDuration: duration,
      archiveTimestamp: observed(m, "archive_timestamp", timestamp, true),
      createTimestamp: observed(m, "create_timestamp", timestamp),
      invitable: observed(m, "invitable", bool),
    }
  })
  const flags = observed(r, "flags", (value) => integer(value, 0, 2_147_483_647))
  if (
    flags.state === "reported" &&
    (BigInt(flags.value) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n
  ) fail("metadata")
  const view: ThreadDiscoveryThreadView = {
    id: identity.id,
    guildId,
    parentId: channelId,
    type: unknownEnumCount && ![10, 11, 12].includes(identity.type)
      ? null
      : identity.type as 10 | 11 | 12,
    name: observed(r, "name", text),
    ownerId: observed(r, "owner_id", canonicalThreadDiscoveryId),
    flags,
    metadata,
    appliedTagIds: observed(r, "applied_tags", tags),
    rateLimitPerUser: observed(r, "rate_limit_per_user", int32),
    messageCount: observed(r, "message_count", int32),
    memberCount: observed(r, "member_count", int32),
    totalMessageSent: observed(r, "total_message_sent", int32),
    unknownFieldCount,
    unknownEnumCount,
    missingRequiredFieldCount,
    memberExpansionObserved: Object.hasOwn(r, "member"),
    completeSupportedProjection: unknownFieldCount === 0 && unknownEnumCount === 0 &&
      missingRequiredFieldCount === 0,
  }
  const result = freeze({ raw: identity, view })
  ROWS.add(result)
  return result
}
function trustedRows(value: readonly ThreadDiscoveryRow[]): readonly ThreadDiscoveryRow[] {
  if (
    utilTypes.isProxy(value) || !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype || value.length > THREAD_DISCOVERY_LIMITS.array
  ) fail("response")
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i))
    if (
      !descriptor || !("value" in descriptor) || !descriptor.enumerable || !descriptor.value ||
      typeof descriptor.value !== "object" || !ROWS.has(descriptor.value)
    ) fail("response")
  }
  if (Reflect.ownKeys(value).length !== value.length + 1) fail("response")
  return value
}
function trustedSample<
  T extends ThreadDiscoveryMetadataSample | ThreadSearchSample | ThreadSearchNotReadySample,
>(value: T): ThreadDiscoveryExpected & { includeStarterMessages?: boolean } {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail("response")
  const expected = SAMPLES.get(value)
  if (!expected) fail("response")
  return expected
}
export function parseThreadDiscoveryMetadataPage(
  raw: unknown,
  expected: ThreadDiscoveryExpected & { kind: ThreadDiscoveryMetadataSample["kind"] },
): ThreadDiscoveryMetadataSample {
  const e = record(captureThreadDiscoveryData(expected), [
      "guildId",
      "channelId",
      "parentType",
      "kind",
    ], ["guildId", "channelId", "parentType", "kind"]),
    context = expectedParent({
      guildId: e.guildId,
      channelId: e.channelId,
      parentType: e.parentType,
    }),
    kind = oneOf(e.kind, ["active", ...VISIBILITIES] as const),
    body = record(captureThreadDiscoveryData(raw), undefined, ["threads"])
  if ((kind === "private" || kind === "joined-private") && context.parentType !== 0) {
    fail("identity")
  }
  if (
    !Array.isArray(body.threads) ||
    (kind !== "active" && body.threads.length > THREAD_DISCOVERY_LIMITS.archiveLimit) ||
    Object.hasOwn(body, "members") && !Array.isArray(body.members) ||
    Object.hasOwn(body, "first_messages") && !Array.isArray(body.first_messages)
  ) fail("response")
  const rows: ThreadDiscoveryRow[] = []
  for (const candidate of body.threads) {
    const identity = identityRow(candidate, context.guildId)
    if (kind !== "active" && identity.parent_id !== context.channelId) fail("identity")
    if (identity.parent_id !== context.channelId) continue
    const row = snapshotThreadDiscoveryRow(candidate, {
      guildId: context.guildId,
      channelId: context.channelId,
    })
    if (
      row.view.type !== null && (kind === "private" || kind === "joined-private") &&
        row.view.type !== 12 ||
      row.view.type !== null && kind === "public" &&
        row.view.type !== (context.parentType === 5 ? 10 : 11)
    ) fail("identity")
    rows.push(row)
  }
  const result: ThreadDiscoveryMetadataSample = freeze({
    kind,
    rows,
    rawThreadCount: body.threads.length,
    hasMore: observed(body, "has_more", bool),
    discardedMemberCount: Array.isArray(body.members) ? body.members.length : 0,
    discardedStarterMessageCount: Array.isArray(body.first_messages)
      ? body.first_messages.length
      : 0,
    starterMessagesObserved: Object.hasOwn(body, "first_messages"),
    unknownFieldCount: Object.keys(body).filter((key) =>
      !["threads", "members", "has_more", "first_messages"].includes(key)
    ).length,
  })
  SAMPLES.set(result, context)
  return result
}
export function parseThreadSearchResponse(
  envelope: unknown,
  expected: ThreadDiscoveryExpected & { includeStarterMessages: boolean },
): ThreadSearchSample | ThreadSearchNotReadySample {
  const e = record(captureThreadDiscoveryData(expected), [
      "guildId",
      "channelId",
      "parentType",
      "includeStarterMessages",
    ], ["guildId", "channelId", "parentType", "includeStarterMessages"]),
    context = expectedParent({
      guildId: e.guildId,
      channelId: e.channelId,
      parentType: e.parentType,
    })
  if (typeof e.includeStarterMessages !== "boolean") fail("response")
  const wrapper = ownRecord(envelope, ["status", "body"]),
    body = record(captureThreadDiscoveryData(wrapper.body))
  if (wrapper.status === 202) {
    for (const key of ["code", "documents_indexed", "retry_after", "message"]) {
      if (!Object.hasOwn(body, key)) fail("response")
    }
    text(body.message)
    const result: ThreadSearchNotReadySample = freeze({
      kind: "index-not-ready",
      code: int32(body.code),
      documentsIndexed: int32(body.documents_indexed),
      retryAfter: { value: int32(body.retry_after), unit: "unknown" },
      unknownFieldCount: Object.keys(body).filter((key) =>
        !["message", "code", "documents_indexed", "retry_after"].includes(key)
      ).length,
    })
    SAMPLES.set(result, context)
    return result
  }
  if (
    wrapper.status !== 200 || !Array.isArray(body.threads) || !Array.isArray(body.members) ||
    !Object.hasOwn(body, "has_more") || typeof body.has_more !== "boolean" ||
    !Object.hasOwn(body, "total_results") ||
    Object.hasOwn(body, "first_messages") && !Array.isArray(body.first_messages) ||
    body.threads.length > THREAD_DISCOVERY_LIMITS.searchLimit
  ) fail("response")
  const rows = body.threads.map((candidate) =>
      snapshotThreadDiscoveryRow(candidate, {
        guildId: context.guildId,
        channelId: context.channelId,
      })
    ),
    firstMessages = Array.isArray(body.first_messages) ? body.first_messages : []
  const result: ThreadSearchSample = freeze({
    kind: "page",
    rows,
    rawThreadCount: body.threads.length,
    hasMore: body.has_more,
    totalResults: int32(body.total_results),
    starterCandidates: e.includeStarterMessages ? firstMessages : [],
    starterMessagesObserved: Object.hasOwn(body, "first_messages"),
    discardedStarterMessageCount: e.includeStarterMessages ? 0 : firstMessages.length,
    discardedMemberCount: body.members.length,
    unknownFieldCount: Object.keys(body).filter((key) =>
      !["threads", "members", "has_more", "total_results", "first_messages"].includes(key)
    ).length,
  })
  SAMPLES.set(result, { ...context, includeStarterMessages: e.includeStarterMessages })
  return result
}
function readableSet(ids: readonly string[], rows: readonly ThreadDiscoveryRow[]): Set<string> {
  const input = captureThreadDiscoveryData(ids)
  if (!Array.isArray(input)) fail("identity")
  const values = input.map(canonicalThreadDiscoveryId),
    known = new Set(rows.map((row) => row.raw.id))
  if (values.some((id) => !known.has(id))) fail("identity")
  return new Set(values)
}
const KNOWN_STARTER_MESSAGE_TYPES = new Set([
  0,
  1,
  2,
  3,
  4,
  5,
  6,
  7,
  8,
  9,
  10,
  11,
  12,
  14,
  15,
  16,
  17,
  18,
  19,
  20,
  21,
  22,
  23,
  24,
  25,
  26,
  27,
  28,
  29,
  31,
  32,
  36,
  37,
  38,
  39,
  46,
  55,
])
function starterMessage(
  raw: Record<string, unknown>,
  guildId: string,
): { message: ThreadDiscoveryStarterMessageView; missing: string[] } {
  for (const key of ["id", "channel_id", "author", "content", "timestamp", "type"]) {
    if (!Object.hasOwn(raw, key)) fail("starter-evidence")
  }
  canonicalThreadDiscoveryId(raw.id)
  canonicalThreadDiscoveryId(raw.channel_id)
  text(raw.content)
  timestamp(raw.timestamp)
  integer(raw.type, 0, 2_147_483_647)
  const author = record(raw.author, undefined, ["id", "username"])
  canonicalThreadDiscoveryId(author.id)
  text(author.username)
  if (Object.hasOwn(author, "bot")) bool(author.bot)
  if (Object.hasOwn(author, "global_name") && author.global_name !== null) text(author.global_name)
  if (Object.hasOwn(raw, "edited_timestamp") && raw.edited_timestamp !== null) {
    timestamp(raw.edited_timestamp)
  }
  for (const key of ["pinned", "mention_everyone"]) if (Object.hasOwn(raw, key)) bool(raw[key])
  if (Object.hasOwn(raw, "flags")) integer(raw.flags, 0, Number.MAX_SAFE_INTEGER)
  for (const key of ["components", "embeds", "attachments"]) {
    if (Object.hasOwn(raw, key) && !Array.isArray(raw[key])) fail("starter-evidence")
  }
  if (Array.isArray(raw.attachments)) {
    for (const value of raw.attachments) {
      const attachment = record(value, undefined, ["id", "filename", "size"])
      canonicalThreadDiscoveryId(attachment.id)
      text(attachment.filename)
      integer(attachment.size, 0, Number.MAX_SAFE_INTEGER)
      if (Object.hasOwn(attachment, "content_type") && attachment.content_type !== null) {
        text(attachment.content_type)
      }
    }
  }
  const projected = normalizeSearchMessage(raw as unknown as DiscordMessage, guildId),
    out = projected as unknown as Record<string, unknown>,
    missing: string[] = []
  for (
    const [key, output] of [
      ["edited_timestamp", "editedTimestamp"],
      ["flags", "flags"],
      ["mention_everyone", "mentionEveryone"],
      ["pinned", "pinned"],
      ["attachments", "attachments"],
      ["components", "componentCount"],
      ["embeds", "embedCount"],
    ] as const
  ) {
    if (!Object.hasOwn(raw, key)) {
      delete out[output]
      missing.push(key)
    }
  }
  if (!Object.hasOwn(raw, "attachments")) delete out.attachmentCount
  const authorOut = projected.author as unknown as Record<string, unknown>
  if (!Object.hasOwn(author, "bot")) {
    delete authorOut.bot
    missing.push("author.bot")
  }
  if (!Object.hasOwn(author, "global_name")) {
    delete authorOut.globalName
    missing.push("author.global_name")
  }
  if (Array.isArray(raw.attachments)) {
    ;(out.attachments as Record<string, unknown>[]).forEach((item, index) => {
      if (!Object.hasOwn((raw.attachments as Record<string, unknown>[])[index]!, "content_type")) {
        delete item.contentType
        missing.push("attachments.content_type")
      }
    })
  }
  return { message: projected as unknown as ThreadDiscoveryStarterMessageView, missing }
}
export function projectThreadSearchStarterMessages(
  candidates: readonly unknown[],
  rows: readonly ThreadDiscoveryRow[],
  readableThreadIds: readonly string[],
  expected: ThreadDiscoveryExpected,
): ThreadSearchStarterProjection {
  const context = expectedParent(expected),
    sourceRows = trustedRows(rows),
    readable = readableSet(readableThreadIds, sourceRows),
    input = captureThreadDiscoveryData(candidates)
  if (!Array.isArray(input) || input.length > THREAD_DISCOVERY_LIMITS.searchLimit) {
    fail("starter-evidence")
  }
  for (const row of sourceRows) {
    if (row.raw.guild_id !== context.guildId || row.raw.parent_id !== context.channelId) {
      fail("identity")
    }
  }
  const messages: ThreadSearchStarterView[] = [], seen = new Set<string>()
  let omittedUnboundCount = 0, omittedUnsupportedTypeCount = 0, partial = false
  for (const candidate of input) {
    const raw = record(candidate)
    if (
      Object.hasOwn(raw, "guild_id") && canonicalThreadDiscoveryId(raw.guild_id) !== context.guildId
    ) fail("identity")
    let id: string, channelId: string
    try {
      id = canonicalThreadDiscoveryId(raw.id)
      channelId = canonicalThreadDiscoveryId(raw.channel_id)
    } catch {
      omittedUnboundCount++
      partial = true
      continue
    }
    if (seen.has(id)) {
      omittedUnboundCount++
      partial = true
      continue
    }
    seen.add(id)
    const bound = sourceRows.find((row) =>
      readable.has(row.raw.id) && row.view.type !== null &&
      (channelId === row.raw.id ||
        ((context.parentType === 0 || context.parentType === 5) &&
          channelId === context.channelId && id === row.raw.id &&
          (row.view.type === 10 || row.view.type === 11)))
    )
    if (!bound) {
      omittedUnboundCount++
      partial = true
      continue
    }
    if (
      typeof raw.type === "number" && Number.isInteger(raw.type) && raw.type >= 0 &&
      raw.type <= 2_147_483_647 && !KNOWN_STARTER_MESSAGE_TYPES.has(raw.type)
    ) {
      omittedUnsupportedTypeCount++
      partial = true
      continue
    }
    try {
      const projection = starterMessage(raw, context.guildId)
      if (projection.missing.length) partial = true
      messages.push({
        message: projection.message,
        threadId: bound.raw.id,
        binding: channelId === bound.raw.id ? "thread-channel" : "public-anchor",
        chronologicalStarterVerified: false,
        qualifiedMissingFields: projection.missing,
      })
    } catch {
      omittedUnboundCount++
      partial = true
    }
  }
  return freeze({
    messages,
    omittedUnboundCount,
    omittedUnsupportedTypeCount,
    partial,
    chronologicalStarterVerified: false,
  })
}
function rowPartial(rows: readonly ThreadDiscoveryRow[]): boolean {
  return rows.some((row) => !row.view.completeSupportedProjection)
}
function snapshotContextMatches(
  context: ThreadDiscoveryExpected,
  r: { guildId: string; channelId: string },
): void {
  if (context.guildId !== r.guildId || context.channelId !== r.channelId) fail("identity")
}
function archiveCursor(
  sample: ThreadDiscoveryMetadataSample,
  request: NormalizedListThreadsRequest,
  readable: Set<string>,
  queryDigest: string,
): {
  nextContinuation: ThreadArchiveContinuation | null
  continuationStatus: ThreadDiscoveryContinuationStatus
} {
  if (sample.hasMore.state !== "reported") {
    return { nextContinuation: null, continuationStatus: "cursor-evidence" }
  }
  if (!sample.hasMore.value) {
    return { nextContinuation: null, continuationStatus: "end-of-observed-page" }
  }
  const last = sample.rows.at(-1)
  if (!last) return { nextContinuation: null, continuationStatus: "non-advancing" }
  if (!readable.has(last.raw.id)) {
    return { nextContinuation: null, continuationStatus: "scope-cursor-withheld" }
  }
  if (request.visibility === "joined-private") {
    const ids = sample.rows.map((row) => row.raw.id)
    if (
      ids.some((id, index) => index > 0 && BigInt(id) >= BigInt(ids[index - 1]!)) ||
      request.beforeThreadId !== undefined &&
        ids.some((id) => BigInt(id) >= BigInt(request.beforeThreadId!))
    ) return { nextContinuation: null, continuationStatus: "non-advancing" }
    if (!readable.has(last.raw.id)) {
      return { nextContinuation: null, continuationStatus: "scope-cursor-withheld" }
    }
    return {
      nextContinuation: { queryDigest, kind: "thread-id", value: last.raw.id },
      continuationStatus: "next-page-available",
    }
  }
  const times: string[] = []
  for (const row of sample.rows) {
    const metadata = row.view.metadata
    if (metadata.state !== "reported" || metadata.value.archiveTimestamp.state !== "reported") {
      return { nextContinuation: null, continuationStatus: "cursor-evidence" }
    }
    times.push(metadata.value.archiveTimestamp.value)
  }
  if (
    times.some((time, index) =>
      index > 0 && exactIsoTimestampInstant(time) > exactIsoTimestampInstant(times[index - 1]!)
    ) || request.beforeTimestamp !== undefined && times.some((time) =>
        exactIsoTimestampInstant(time) >= exactIsoTimestampInstant(request.beforeTimestamp!)
      )
  ) return { nextContinuation: null, continuationStatus: "non-advancing" }
  return {
    nextContinuation: { queryDigest, kind: "archive-time", value: times.at(-1)! },
    continuationStatus: "next-page-available",
  }
}
export function projectThreadDiscoveryPage(
  active: ThreadDiscoveryMetadataSample | null,
  archive: ThreadDiscoveryMetadataSample,
  readableThreadIds: readonly string[],
  queryDigest: string,
  request: NormalizedListThreadsRequest,
): ThreadDiscoveryPage {
  const r = captureThreadDiscoveryData(request)
  checksum(queryDigest)
  const archivedContext = trustedSample(archive)
  snapshotContextMatches(archivedContext, r)
  if (
    archive.rawThreadCount > r.limit || archive.kind !== r.visibility ||
    r.includeActive !== (active !== null)
  ) fail("response")
  if (active !== null) {
    const context = trustedSample(active)
    snapshotContextMatches(context, r)
    if (active.kind !== "active" || context.parentType !== archivedContext.parentType) {
      fail("response")
    }
  }
  const rows = [...(active?.rows ?? []), ...archive.rows],
    readable = readableSet(readableThreadIds, rows),
    visibleActive = (active?.rows ?? []).filter((row) => readable.has(row.raw.id)),
    visibleArchive = archive.rows.filter((row) => readable.has(row.raw.id)),
    current = new Map<string, ThreadDiscoveryThreadView>()
  let duplicateThreadCount = 0, conflictingThreadCount = 0
  for (const row of rows) {
    const old = current.get(row.raw.id)
    if (old) {
      duplicateThreadCount++
      if (!isDeepStrictEqual(old, row.view)) conflictingThreadCount++
    }
    current.set(row.raw.id, row.view)
  }
  const cursor = archiveCursor(archive, r, readable, queryDigest),
    scopeDiscardedCount = rows.length - visibleActive.length - visibleArchive.length,
    partial = rowPartial(rows) || scopeDiscardedCount > 0 || conflictingThreadCount > 0 ||
      ["non-advancing", "cursor-evidence", "scope-cursor-withheld"].includes(
        cursor.continuationStatus,
      ) || archive.unknownFieldCount > 0 || (active?.unknownFieldCount ?? 0) > 0
  const result: ThreadDiscoveryPage = freeze({
    kind: "list",
    activeThreads: visibleActive.map((row) => row.view),
    archivedThreads: visibleArchive.map((row) => row.view),
    page: {
      hasMore: archive.hasMore,
      ...cursor,
      rawReturned: rows.length,
      returned: visibleActive.length + visibleArchive.length,
    },
    coverage: {
      atomic: false,
      timestampTiesVerified: false,
      joinedPrivateSubset: r.visibility === "joined-private",
      duplicateThreadCount,
      conflictingThreadCount,
      scopeDiscardedCount,
      partial,
    },
    privacy: {
      discardedMemberCount: (active?.discardedMemberCount ?? 0) + archive.discardedMemberCount,
      discardedStarterMessageCount: (active?.discardedStarterMessageCount ?? 0) +
        archive.discardedStarterMessageCount,
      starterMessagesObserved: (active?.starterMessagesObserved ?? false) ||
        archive.starterMessagesObserved,
    },
  })
  assertThreadDiscoveryOutputSize(result)
  return result
}
export function projectThreadSearchPage(
  sample: ThreadSearchSample | ThreadSearchNotReadySample,
  readableThreadIds: readonly string[],
  queryDigest: string,
  request: NormalizedSearchThreadsRequest,
  parentType: ThreadDiscoveryParentType,
): ThreadSearchPage | ThreadSearchNotReadyPage {
  const r = captureThreadDiscoveryData(request)
  checksum(queryDigest)
  const context = trustedSample(sample)
  snapshotContextMatches(context, r)
  if (context.parentType !== parentType) fail("identity")
  if (sample.kind === "index-not-ready") {
    assertThreadDiscoveryOutputSize(sample)
    return sample
  }
  if (
    context.includeStarterMessages !== r.includeStarterMessages || sample.rawThreadCount > r.limit
  ) fail("response")
  const readable = readableSet(readableThreadIds, sample.rows),
    rows = sample.rows.filter((row) => readable.has(row.raw.id)),
    starter = r.includeStarterMessages
      ? projectThreadSearchStarterMessages(
        sample.starterCandidates,
        sample.rows,
        readableThreadIds,
        { guildId: context.guildId, channelId: context.channelId, parentType: context.parentType },
      )
      : {
        messages: [],
        omittedUnboundCount: 0,
        omittedUnsupportedTypeCount: 0,
        partial: false,
        chronologicalStarterVerified: false as const,
      }
  let nextContinuation: ThreadSearchContinuation | null = null,
    continuationStatus: ThreadDiscoveryContinuationStatus = "end-of-observed-page"
  if (sample.hasMore) {
    if (sample.rawThreadCount === 0) continuationStatus = "non-advancing"
    else if (
      r.offset + sample.rawThreadCount > THREAD_DISCOVERY_LIMITS.maximumOffset
    ) continuationStatus = "offset-bound"
    else {
      nextContinuation = { queryDigest, offset: r.offset + sample.rawThreadCount }
      continuationStatus = "next-page-available"
    }
  }
  const scopeDiscardedCount = sample.rows.length - rows.length,
    result: ThreadSearchPage = freeze({
      kind: "search",
      threads: rows.map((row) => row.view),
      firstMessages: {
        state: !sample.starterMessagesObserved
          ? "omitted"
          : r.includeStarterMessages
          ? "reported"
          : "discarded",
        messages: starter.messages,
        discardedCount: sample.discardedStarterMessageCount,
        omittedUnboundCount: starter.omittedUnboundCount,
        omittedUnsupportedTypeCount: starter.omittedUnsupportedTypeCount,
        chronologicalStarterVerified: false,
      },
      page: {
        hasMore: sample.hasMore,
        totalResults: sample.totalResults,
        nextContinuation,
        continuationStatus,
        rawReturned: sample.rawThreadCount,
        returned: rows.length,
      },
      coverage: {
        atomic: false,
        indexedCompletenessVerified: false,
        scopeDiscardedCount,
        unknownFieldCount: sample.unknownFieldCount,
        partial: scopeDiscardedCount > 0 || rowPartial(sample.rows) ||
          sample.unknownFieldCount > 0 || starter.partial ||
          continuationStatus === "non-advancing" || continuationStatus === "offset-bound",
      },
      privacy: { discardedMemberCount: sample.discardedMemberCount },
    })
  assertThreadDiscoveryOutputSize(result)
  return result
}
export function assertThreadDiscoveryOutputSize(value: unknown): void {
  try {
    const captured = captureThreadDiscoveryData(value)
    if (Buffer.byteLength(JSON.stringify(captured), "utf8") > THREAD_DISCOVERY_LIMITS.outputBytes) {
      fail("output-limit")
    }
  } catch {
    fail("output-limit")
  }
}
