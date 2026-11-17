import { isDeepStrictEqual, types as utilTypes } from "node:util"
import { CONNECTOR_LIMITS, DISCORD_CHANNEL_FLAGS, DISCORD_LIMITS } from "./constants.js"
import {
  assertChannelMoveSyncManagement,
  canonicalChannelMoveSyncId,
  captureChannelMoveSyncData,
  captureChannelMoveSyncRequestOptions,
  captureChannelMoveSyncValue,
  type ChannelMoveSyncChannelSnapshot,
  type ChannelMoveSyncGuildEvidence,
  collectChannelMoveSyncEvidence,
  snapshotChannelMoveSyncChannel,
  strictChannelMoveSyncLayout,
} from "./channel-move-sync.js"
import type {
  GatewayChannelLayoutSnapshot,
  GatewayChannelLayoutSource,
} from "./gateway-channel-layout.js"
import type { RequestOptions } from "./types.js"

export const CHANNEL_TYPE_CONVERSION_LIMITS = Object.freeze({
  responseBytes: 65_536,
  inventoryBytes: 8_388_608,
  bytes: 8_388_608,
  depth: 16,
  nodes: 524_288,
  keys: 128,
  array: 1_000,
  archivePage: 100,
  threads: CONNECTOR_LIMITS.channelTypeConversionObservedThreads,
  webhooks: DISCORD_LIMITS.webhooksPerChannel,
  defaultTimeoutMs: 10_000,
  maximumTimeoutMs: 60_000,
})
export type ChannelTypeConversionEvidenceReason =
  | "snapshot"
  | "management"
  | "threads"
  | "thread-capacity"
  | "webhooks"
  | "layout"
  | "watch"
  | "timeout"
  | "cancelled"
  | "cleanup"
const REASONS: readonly ChannelTypeConversionEvidenceReason[] = Object.freeze([
  "snapshot",
  "management",
  "threads",
  "thread-capacity",
  "webhooks",
  "layout",
  "watch",
  "timeout",
  "cancelled",
  "cleanup",
])
export class ChannelTypeConversionEvidenceError extends Error {
  readonly reasonCode: ChannelTypeConversionEvidenceReason
  constructor(reasonCode: ChannelTypeConversionEvidenceReason = "snapshot") {
    const reason = REASONS.includes(reasonCode) ? reasonCode : "snapshot"
    super(`Discord channel conversion evidence is unavailable: ${reason}`)
    this.name = "ChannelTypeConversionEvidenceError"
    this.reasonCode = reason
  }
}
function fail(reason: ChannelTypeConversionEvidenceReason = "snapshot"): never {
  throw new ChannelTypeConversionEvidenceError(reason)
}
function threadFailure(error: unknown): never {
  if (
    error && typeof error === "object" && !utilTypes.isProxy(error) &&
    Object.getPrototypeOf(error) === ChannelTypeConversionEvidenceError.prototype
  ) {
    const reason = Object.getOwnPropertyDescriptor(error, "reasonCode")
    if (reason && "value" in reason && reason.value === "thread-capacity") fail("thread-capacity")
  }
  fail("threads")
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) freeze(item)
    Object.freeze(value)
  }
  return value
}
function record(
  value: unknown,
  keys?: readonly string[],
  required?: readonly string[],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const row = value as Record<string, unknown>
  if (
    keys && Object.keys(row).some((key) => !keys.includes(key)) ||
    required?.some((key) => !Object.hasOwn(row, key))
  ) fail()
  return row
}
function ownDataRecord(
  value: unknown,
  keys?: readonly string[],
  required?: readonly string[],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) {
    fail()
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) fail()
  const names = Reflect.ownKeys(value)
  if (
    names.length > CHANNEL_TYPE_CONVERSION_LIMITS.keys ||
    names.some((key) => typeof key !== "string" || key === "toJSON" || key === "__proto__")
  ) fail()
  const result: Record<string, unknown> = {}
  for (const key of names as string[]) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!("value" in descriptor) || !descriptor.enumerable) fail()
    Object.defineProperty(result, key, { value: descriptor.value, enumerable: true })
  }
  return record(result, keys, required)
}
function ownDataArray(
  value: unknown,
  maximum: number = CHANNEL_TYPE_CONVERSION_LIMITS.threads,
): unknown[] {
  if (
    !value || typeof value !== "object" || utilTypes.isProxy(value) || !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype
  ) fail()
  const length: unknown = Object.getOwnPropertyDescriptor(value, "length")?.value
  if (
    typeof length !== "number" || length > maximum || Reflect.ownKeys(value).length !== length + 1
  ) fail()
  return Array.from({ length }, (_, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail()
    return descriptor.value
  })
}
function nonnegative(value: unknown, maximum = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > maximum) {
    fail()
  }
  return value
}
function compareIds(a: string, b: string): number {
  return BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0
}
export function captureChannelTypeConversionData<T>(value: T): T {
  try {
    return captureChannelMoveSyncData(value)
  } catch {
    fail()
  }
}
export function captureChannelTypeConversionValue<T>(value: T): T {
  try {
    return captureChannelMoveSyncValue(value)
  } catch {
    fail()
  }
}
export function captureChannelTypeConversionRequestOptions(
  value: RequestOptions,
): Readonly<RequestOptions> {
  try {
    return captureChannelMoveSyncRequestOptions(value)
  } catch {
    fail("cancelled")
  }
}
export function canonicalChannelTypeConversionId(value: unknown): string {
  try {
    return canonicalChannelMoveSyncId(value)
  } catch {
    fail()
  }
}
export function canonicalChannelTypeConversionType(value: unknown): 0 | 5 {
  if (Object.is(value, -0) || value !== 0 && value !== 5) fail("management")
  return value
}
export type ChannelTypeConversionChannelSnapshot = ChannelMoveSyncChannelSnapshot
export type ChannelTypeConversionGuildEvidence = ChannelMoveSyncGuildEvidence
export function snapshotChannelTypeConversionChannel(
  raw: unknown,
  guildId: string,
  channelId: string,
  kind: "child" | "category" = "child",
): ChannelTypeConversionChannelSnapshot {
  try {
    return snapshotChannelMoveSyncChannel(raw, guildId, channelId, kind)
  } catch {
    fail("management")
  }
}
export function assertChannelTypeConversionManagement(
  beforeValue: ChannelTypeConversionChannelSnapshot,
  afterValue: ChannelTypeConversionChannelSnapshot,
  targetType?: 0 | 5,
): void {
  try {
    const before = captureChannelTypeConversionData(beforeValue),
      after = captureChannelTypeConversionData(afterValue)
    assertChannelMoveSyncManagement(before, before)
    assertChannelMoveSyncManagement(after, after)
    const expected = captureChannelTypeConversionData(before.raw)
    if (targetType !== undefined) {
      canonicalChannelTypeConversionType(before.raw.type)
      expected.type = canonicalChannelTypeConversionType(targetType)
    }
    if (!isDeepStrictEqual(expected, after.raw)) fail("management")
  } catch {
    fail("management")
  }
}
export function strictChannelTypeConversionLayout(
  raw: unknown,
  guildId: string,
): GatewayChannelLayoutSnapshot {
  try {
    return strictChannelMoveSyncLayout(raw, guildId)
  } catch {
    fail("layout")
  }
}
export async function collectChannelTypeConversionEvidence(
  guildId: string,
  source: GatewayChannelLayoutSource,
  read: () => Promise<unknown>,
): Promise<ChannelTypeConversionGuildEvidence> {
  try {
    return await collectChannelMoveSyncEvidence(guildId, source, read)
  } catch {
    fail("layout")
  }
}
export function expectedChannelTypeConversionTopology(
  raw: GatewayChannelLayoutSnapshot,
  channelId: string,
  targetType: 0 | 5,
): GatewayChannelLayoutSnapshot {
  try {
    const captured = record(captureChannelTypeConversionData(raw), undefined, ["guildId"]),
      layout = strictChannelTypeConversionLayout(
        captured,
        canonicalChannelTypeConversionId(captured.guildId),
      )
    canonicalChannelTypeConversionId(channelId)
    canonicalChannelTypeConversionType(targetType)
    const child = layout.channels.find((row) => row.channelId === channelId)
    if (!child || child.obfuscated) fail("layout")
    canonicalChannelTypeConversionType(child.type)
    return freeze({
      ...layout,
      channels: layout.channels.map((row) =>
        row.channelId === channelId ? { ...row, type: targetType } : { ...row }
      ),
    })
  } catch {
    fail("layout")
  }
}
export interface ChannelTypeConversionThreadSnapshot {
  id: string
  guildId: string
  parentId: string
  type: 10 | 11 | 12
  raw: Readonly<Record<string, unknown>>
  unknownFieldCount: number
  excludedVolatileFieldCount: number
  discardedMemberObserved: boolean
}
export interface ChannelTypeConversionThreadEvidence {
  guildId: string
  channelId: string
  sourceType: 0 | 5
  active: readonly ChannelTypeConversionThreadSnapshot[]
  publicArchived: readonly ChannelTypeConversionThreadSnapshot[]
  privateArchived: { state: "observed"; rows: readonly ChannelTypeConversionThreadSnapshot[] } | {
    state: "unobserved"
    reason: "announcement-source"
  }
  byId: readonly ChannelTypeConversionThreadSnapshot[]
  coverage: {
    active: "accessible"
    publicArchived: "current-parent-family"
    privateArchived: "observed" | "unobserved"
    atomic: false
  }
}
export const CHANNEL_TYPE_CONVERSION_THREAD_VOLATILE_FIELDS = Object.freeze(
  [
    "last_message_id",
    "last_pin_timestamp",
    "message_count",
    "member_count",
    "total_message_sent",
  ] as const,
)
const THREAD_FIELDS: readonly string[] = Object.freeze([
  "id",
  "guild_id",
  "parent_id",
  "type",
  "flags",
  "name",
  "owner_id",
  "thread_metadata",
  "rate_limit_per_user",
  "bitrate",
  "user_limit",
  "rtc_region",
  "video_quality_mode",
  "permissions",
  "applied_tags",
  "member",
  ...CHANNEL_TYPE_CONVERSION_THREAD_VOLATILE_FIELDS,
])
export function snapshotChannelTypeConversionThread(
  raw: unknown,
  expected: { guildId: string; channelId: string; threadId: string },
): ChannelTypeConversionThreadSnapshot {
  try {
    const ids = record(captureChannelTypeConversionData(expected), [
      "guildId",
      "channelId",
      "threadId",
    ], ["guildId", "channelId", "threadId"])
    for (const key of ["guildId", "channelId", "threadId"]) {
      canonicalChannelTypeConversionId(ids[key])
    }
    const row = record(captureChannelTypeConversionData(raw), undefined, [
      "id",
      "guild_id",
      "parent_id",
      "type",
      "flags",
      "name",
      "owner_id",
      "thread_metadata",
    ])
    if (
      ids.threadId === ids.channelId || row.id !== ids.threadId || row.guild_id !== ids.guildId ||
      row.parent_id !== ids.channelId || row.type !== 10 && row.type !== 11 && row.type !== 12 ||
      typeof row.name !== "string"
    ) fail("threads")
    canonicalChannelTypeConversionId(row.id)
    canonicalChannelTypeConversionId(row.owner_id)
    const flags = nonnegative(row.flags)
    if ((BigInt(flags) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n) fail("threads")
    const metadata = record(row.thread_metadata, undefined, [
      "archived",
      "archive_timestamp",
      "auto_archive_duration",
      "locked",
    ])
    if (
      typeof metadata.archived !== "boolean" || typeof metadata.locked !== "boolean" ||
      metadata.archive_timestamp !== null && typeof metadata.archive_timestamp !== "string" ||
      ![60, 1440, 4320, 10080].includes(metadata.auto_archive_duration as number)
    ) fail("threads")
    for (const key of ["invitable"]) {
      if (Object.hasOwn(metadata, key) && typeof metadata[key] !== "boolean") fail("threads")
    }
    if (
      Object.hasOwn(metadata, "create_timestamp") && typeof metadata.create_timestamp !== "string"
    ) fail("threads")
    if (Object.hasOwn(row, "member")) record(row.member)
    for (
      const key of [
        "rate_limit_per_user",
        "bitrate",
        "user_limit",
        "video_quality_mode",
        "message_count",
        "member_count",
        "total_message_sent",
      ]
    ) if (Object.hasOwn(row, key)) nonnegative(row[key])
    if (
      Object.hasOwn(row, "rtc_region") && row.rtc_region !== null &&
      typeof row.rtc_region !== "string"
    ) fail("threads")
    if (Object.hasOwn(row, "permissions") && typeof row.permissions !== "string") fail("threads")
    if (Object.hasOwn(row, "applied_tags")) {
      if (!Array.isArray(row.applied_tags)) fail("threads")
      const tags = (row.applied_tags as unknown[]).map(canonicalChannelTypeConversionId)
      if (new Set(tags).size !== tags.length) fail("threads")
    }
    const reduced: Record<string, unknown> = {}, privateMetadata = { ...metadata }
    delete privateMetadata.archive_timestamp
    let unknownFieldCount = Object.keys(metadata).filter((key) =>
        ![
          "archived",
          "archive_timestamp",
          "auto_archive_duration",
          "locked",
          "create_timestamp",
          "invitable",
        ].includes(key)
      ).length,
      excludedVolatileFieldCount = 1
    for (const key of Object.keys(row)) {
      if ((CHANNEL_TYPE_CONVERSION_THREAD_VOLATILE_FIELDS as readonly string[]).includes(key)) {
        excludedVolatileFieldCount++
        continue
      }
      if (key === "member") {
        continue
      }
      if (!THREAD_FIELDS.includes(key)) unknownFieldCount++
      Object.defineProperty(reduced, key, {
        value: key === "thread_metadata" ? privateMetadata : row[key],
        enumerable: true,
      })
    }
    return freeze({
      id: row.id as string,
      guildId: row.guild_id as string,
      parentId: row.parent_id as string,
      type: row.type as 10 | 11 | 12,
      raw: reduced,
      unknownFieldCount,
      excludedVolatileFieldCount,
      discardedMemberObserved: Object.hasOwn(row, "member"),
    })
  } catch {
    fail("threads")
  }
}
function verifiedThread(
  value: ChannelTypeConversionThreadSnapshot,
): ChannelTypeConversionThreadSnapshot {
  const item = record(captureChannelTypeConversionData(value), [
      "id",
      "guildId",
      "parentId",
      "type",
      "raw",
      "unknownFieldCount",
      "excludedVolatileFieldCount",
      "discardedMemberObserved",
    ], [
      "id",
      "guildId",
      "parentId",
      "type",
      "raw",
      "unknownFieldCount",
      "excludedVolatileFieldCount",
      "discardedMemberObserved",
    ]),
    raw = record(item.raw),
    metadata = record(raw.thread_metadata)
  if (
    Object.hasOwn(raw, "member") ||
    (CHANNEL_TYPE_CONVERSION_THREAD_VOLATILE_FIELDS as readonly string[]).some((key) =>
      Object.hasOwn(raw, key)
    ) || Object.hasOwn(metadata, "archive_timestamp")
  ) fail("threads")
  const check = snapshotChannelTypeConversionThread({
    ...raw,
    thread_metadata: { ...metadata, archive_timestamp: null },
  }, {
    guildId: canonicalChannelTypeConversionId(item.guildId),
    channelId: canonicalChannelTypeConversionId(item.parentId),
    threadId: canonicalChannelTypeConversionId(item.id),
  })
  if (
    item.type !== check.type || item.unknownFieldCount !== check.unknownFieldCount ||
    typeof item.discardedMemberObserved !== "boolean"
  ) fail("threads")
  nonnegative(
    item.excludedVolatileFieldCount,
    CHANNEL_TYPE_CONVERSION_THREAD_VOLATILE_FIELDS.length + 1,
  )
  if ((item.excludedVolatileFieldCount as number) < 1) fail("threads")
  return freeze(item as unknown as ChannelTypeConversionThreadSnapshot)
}
export function assertChannelTypeConversionThreadPreserved(
  before: ChannelTypeConversionThreadSnapshot,
  after: ChannelTypeConversionThreadSnapshot,
): void {
  try {
    if (!isDeepStrictEqual(verifiedThread(before).raw, verifiedThread(after).raw)) fail("threads")
  } catch {
    fail("threads")
  }
}
function threadPage(
  raw: unknown,
  ids: { guildId: string; channelId: string },
  family: "active" | "public" | "private",
  sourceType: 0 | 5,
): readonly ChannelTypeConversionThreadSnapshot[] {
  const page = record(captureChannelTypeConversionData(raw), undefined, ["threads", "members"])
  if (
    !Array.isArray(page.threads) || !Array.isArray(page.members) ||
    family !== "active" && !Object.hasOwn(page, "has_more") ||
    Object.hasOwn(page, "has_more") && typeof page.has_more !== "boolean"
  ) fail("threads")
  if (
    Object.hasOwn(page, "first_messages") &&
    (!Array.isArray(page.first_messages) || page.first_messages.length !== 0)
  ) fail("threads")
  const seen = new Set<string>(), result: ChannelTypeConversionThreadSnapshot[] = []
  for (const candidate of page.threads) {
    const row = record(candidate, undefined, ["id", "guild_id", "parent_id", "type"]),
      id = canonicalChannelTypeConversionId(row.id)
    if (
      seen.has(id) || row.guild_id !== ids.guildId ||
      row.type !== 10 && row.type !== 11 && row.type !== 12
    ) fail("threads")
    seen.add(id)
    canonicalChannelTypeConversionId(row.parent_id)
    if (family !== "active" && row.parent_id !== ids.channelId) fail("threads")
    if (row.parent_id !== ids.channelId) continue
    const snapshot = snapshotChannelTypeConversionThread(row, { ...ids, threadId: id }),
      metadata = record(snapshot.raw.thread_metadata)
    if (family === "active" ? metadata.archived !== false : metadata.archived !== true) {
      fail("threads")
    }
    if (
      family === "private" && snapshot.type !== 12 ||
      family === "public" && snapshot.type !== (sourceType === 0 ? 11 : 10)
    ) fail("threads")
    result.push(snapshot)
  }
  if (
    page.has_more === true ||
    page.threads.length >
      (family === "active"
        ? CHANNEL_TYPE_CONVERSION_LIMITS.threads
        : CHANNEL_TYPE_CONVERSION_LIMITS.archivePage)
  ) fail("thread-capacity")
  return freeze(result.sort((a, b) => compareIds(a.id, b.id)))
}
export function snapshotChannelTypeConversionThreads(
  raw: unknown,
  expected: { guildId: string; channelId: string; sourceType: 0 | 5 },
): ChannelTypeConversionThreadEvidence {
  try {
    const ids = record(captureChannelTypeConversionData(expected), [
        "guildId",
        "channelId",
        "sourceType",
      ], ["guildId", "channelId", "sourceType"]),
      guildId = canonicalChannelTypeConversionId(ids.guildId),
      channelId = canonicalChannelTypeConversionId(ids.channelId),
      sourceType = canonicalChannelTypeConversionType(ids.sourceType),
      input = ownDataRecord(raw, ["active", "publicArchived", "privateArchived"], [
        "active",
        "publicArchived",
      ])
    if (
      sourceType === 0
        ? !Object.hasOwn(input, "privateArchived")
        : Object.hasOwn(input, "privateArchived")
    ) fail("threads")
    const active = threadPage(input.active, { guildId, channelId }, "active", sourceType),
      publicArchived = threadPage(
        input.publicArchived,
        { guildId, channelId },
        "public",
        sourceType,
      ),
      privateArchived: ChannelTypeConversionThreadEvidence["privateArchived"] = sourceType === 0
        ? {
          state: "observed",
          rows: threadPage(input.privateArchived, { guildId, channelId }, "private", sourceType),
        }
        : { state: "unobserved", reason: "announcement-source" }
    const map = new Map<string, ChannelTypeConversionThreadSnapshot>()
    for (
      const row of [
        ...active,
        ...publicArchived,
        ...(privateArchived.state === "observed" ? privateArchived.rows : []),
      ]
    ) {
      if (map.has(row.id)) fail("threads")
      map.set(row.id, row)
    }
    if (map.size > CHANNEL_TYPE_CONVERSION_LIMITS.threads) fail("thread-capacity")
    return freeze({
      guildId,
      channelId,
      sourceType,
      active,
      publicArchived,
      privateArchived,
      byId: [...map.values()].sort((a, b) => compareIds(a.id, b.id)),
      coverage: {
        active: "accessible",
        publicArchived: "current-parent-family",
        privateArchived: privateArchived.state,
        atomic: false,
      },
    })
  } catch (error) {
    threadFailure(error)
  }
}
function verifiedThreadEvidence(
  value: ChannelTypeConversionThreadEvidence,
): ChannelTypeConversionThreadEvidence {
  const keys = [
      "guildId",
      "channelId",
      "sourceType",
      "active",
      "publicArchived",
      "privateArchived",
      "byId",
      "coverage",
    ],
    input = ownDataRecord(value, keys, keys),
    guildId = canonicalChannelTypeConversionId(input.guildId),
    channelId = canonicalChannelTypeConversionId(input.channelId),
    sourceType = canonicalChannelTypeConversionType(input.sourceType)
  const active = ownDataArray(input.active).map((row) =>
    verifiedThread(row as ChannelTypeConversionThreadSnapshot)
  )
  const publicArchived = ownDataArray(
    input.publicArchived,
    CHANNEL_TYPE_CONVERSION_LIMITS.archivePage,
  ).map((row) => verifiedThread(row as ChannelTypeConversionThreadSnapshot))
  const privateValue = ownDataRecord(input.privateArchived)
  const privateArchived: ChannelTypeConversionThreadEvidence["privateArchived"] = sourceType === 0
    ? {
      state: "observed",
      rows: ownDataArray(
        ownDataRecord(privateValue, ["state", "rows"], ["state", "rows"]).rows,
        CHANNEL_TYPE_CONVERSION_LIMITS.archivePage,
      ).map((row) => verifiedThread(row as ChannelTypeConversionThreadSnapshot)),
    }
    : { state: "unobserved", reason: "announcement-source" }
  if (
    sourceType === 0
      ? privateValue.state !== "observed"
      : !isDeepStrictEqual(privateValue, privateArchived)
  ) fail("threads")
  const coverage = captureChannelTypeConversionData(input.coverage),
    expectedCoverage = {
      active: "accessible",
      publicArchived: "current-parent-family",
      privateArchived: privateArchived.state,
      atomic: false,
    }
  if (!isDeepStrictEqual(coverage, expectedCoverage)) fail("threads")
  const byId = ownDataArray(input.byId).map((row) =>
      verifiedThread(row as ChannelTypeConversionThreadSnapshot)
    ),
    all = [
      ...active,
      ...publicArchived,
      ...(privateArchived.state === "observed" ? privateArchived.rows : []),
    ]
  if (
    all.length > CHANNEL_TYPE_CONVERSION_LIMITS.threads ||
    new Set(all.map((row) => row.id)).size !== all.length
  ) fail("threads")
  for (const row of active) if (record(row.raw.thread_metadata).archived !== false) fail("threads")
  for (const row of publicArchived) {
    if (
      record(row.raw.thread_metadata).archived !== true || row.type !== (sourceType === 0 ? 11 : 10)
    ) fail("threads")
  }
  if (privateArchived.state === "observed") {
    for (
      const row of privateArchived.rows
    ) if (record(row.raw.thread_metadata).archived !== true || row.type !== 12) fail("threads")
  }
  const combined = [...all].sort((a, b) => compareIds(a.id, b.id))
  if (!isDeepStrictEqual(combined, byId)) fail("threads")
  if (all.some((row) => row.guildId !== guildId || row.parentId !== channelId)) fail("threads")
  return {
    guildId,
    channelId,
    sourceType,
    active,
    publicArchived,
    privateArchived,
    byId,
    coverage: expectedCoverage as ChannelTypeConversionThreadEvidence["coverage"],
  }
}
export function assertChannelTypeConversionThreadUnion(
  before: ChannelTypeConversionThreadEvidence,
  exactKnownAfter: readonly ChannelTypeConversionThreadSnapshot[],
  accessibleAfter: ChannelTypeConversionThreadEvidence,
): void {
  try {
    const a = verifiedThreadEvidence(before),
      b = verifiedThreadEvidence(accessibleAfter),
      known = new Map(a.byId.map((row) => [row.id, row]))
    if (a.guildId !== b.guildId || a.channelId !== b.channelId) fail("threads")
    const rows = ownDataArray(exactKnownAfter)
    if (rows.length !== known.size) fail("threads")
    const seen = new Set<string>()
    for (const item of rows) {
      const row = verifiedThread(item as ChannelTypeConversionThreadSnapshot),
        original = known.get(row.id)
      if (!original || seen.has(row.id)) fail("threads")
      assertChannelTypeConversionThreadPreserved(original, row)
      seen.add(row.id)
    }
    for (const row of b.byId) {
      const original = known.get(row.id)
      if (!original) fail("threads")
      assertChannelTypeConversionThreadPreserved(original, row)
    }
  } catch (error) {
    threadFailure(error)
  }
}
export interface ChannelTypeConversionWebhookSnapshot {
  id: string
  type: 1 | 2 | 3
  guildId: string | null
  guildObserved: boolean
  channelId: string | null
  channelObserved: boolean
  applicationId: string | null
  applicationObserved: boolean
  unknownFieldCount: number
  discardedFieldCount: number
}
const WEBHOOK_IDENTITY = ["id", "type", "guild_id", "channel_id", "application_id"]
const WEBHOOK_DISCARDED = [
  "token",
  "url",
  "avatar",
  "name",
  "user",
  "source_guild",
  "source_channel",
]
function nullableId(value: unknown): string | null {
  return value === null ? null : canonicalChannelTypeConversionId(value)
}
export function projectChannelTypeConversionWebhooks(
  raw: unknown,
  guildId: string | null,
  channelId: string,
): readonly ChannelTypeConversionWebhookSnapshot[] {
  try {
    if (guildId !== null) canonicalChannelTypeConversionId(guildId)
    canonicalChannelTypeConversionId(channelId)
    const rows = captureChannelTypeConversionData(raw)
    if (!Array.isArray(rows) || rows.length > CHANNEL_TYPE_CONVERSION_LIMITS.webhooks) {
      fail("webhooks")
    }
    const seen = new Set<string>()
    return freeze(
      rows.map((candidate) => {
        const row = record(candidate, undefined, ["id", "type"]),
          id = canonicalChannelTypeConversionId(row.id)
        if (seen.has(id) || row.type !== 1 && row.type !== 2 && row.type !== 3) fail("webhooks")
        seen.add(id)
        const guildObserved = Object.hasOwn(row, "guild_id"),
          channelObserved = Object.hasOwn(row, "channel_id"),
          applicationObserved = Object.hasOwn(row, "application_id"),
          guild = guildObserved ? nullableId(row.guild_id) : null,
          channel = channelObserved ? nullableId(row.channel_id) : null,
          applicationId = applicationObserved ? nullableId(row.application_id) : null
        if (
          row.type === 1 &&
            (!guildObserved || guild === null || !channelObserved || channel === null) ||
          guild !== null && guildId !== null && guild !== guildId ||
          channel !== null && channel !== channelId
        ) fail("webhooks")
        return {
          id,
          type: row.type as 1 | 2 | 3,
          guildId: guild,
          guildObserved,
          channelId: channel,
          channelObserved,
          applicationId,
          applicationObserved,
          unknownFieldCount: Object.keys(row).filter((key) =>
            !WEBHOOK_IDENTITY.includes(key) && !WEBHOOK_DISCARDED.includes(key)
          ).length,
          discardedFieldCount: Object.keys(row).filter((key) =>
            WEBHOOK_DISCARDED.includes(key)
          ).length,
        }
      }).sort((a, b) => compareIds(a.id, b.id)),
    )
  } catch {
    fail("webhooks")
  }
}
export function validateChannelTypeConversionWebhooks(
  value: unknown,
  guildId: string,
  channelId: string,
): readonly ChannelTypeConversionWebhookSnapshot[] {
  try {
    const input = captureChannelTypeConversionData(value)
    if (!Array.isArray(input)) fail("webhooks")
    const keys = [
      "id",
      "type",
      "guildId",
      "guildObserved",
      "channelId",
      "channelObserved",
      "applicationId",
      "applicationObserved",
      "unknownFieldCount",
      "discardedFieldCount",
    ]
    const raw = input.map((candidate) => {
      const row = record(candidate, keys, keys)
      for (const key of ["guildObserved", "channelObserved", "applicationObserved"]) {
        if (typeof row[key] !== "boolean") fail("webhooks")
      }
      nonnegative(row.unknownFieldCount, CHANNEL_TYPE_CONVERSION_LIMITS.keys)
      nonnegative(row.discardedFieldCount, WEBHOOK_DISCARDED.length)
      for (
        const [observed, key] of [["guildObserved", "guildId"], ["channelObserved", "channelId"], [
          "applicationObserved",
          "applicationId",
        ]]
      ) if (row[observed!] === false && row[key!] !== null) fail("webhooks")
      return {
        id: row.id,
        type: row.type,
        ...(row.guildObserved ? { guild_id: row.guildId } : {}),
        ...(row.channelObserved ? { channel_id: row.channelId } : {}),
        ...(row.applicationObserved ? { application_id: row.applicationId } : {}),
      }
    })
    const projected = projectChannelTypeConversionWebhooks(raw, guildId, channelId)
    return freeze(projected.map((row) => {
      const original = input.find((item) =>
        (item as Record<string, unknown>).id === row.id
      ) as Record<string, unknown>
      return {
        ...row,
        unknownFieldCount: original.unknownFieldCount as number,
        discardedFieldCount: original.discardedFieldCount as number,
      }
    }))
  } catch {
    fail("webhooks")
  }
}
export function assertChannelTypeConversionWebhooks(
  before: readonly ChannelTypeConversionWebhookSnapshot[],
  after: readonly ChannelTypeConversionWebhookSnapshot[],
): void {
  try {
    const selected = (value: unknown) => {
      const input = captureChannelTypeConversionData(value)
      if (!Array.isArray(input) || input.length > CHANNEL_TYPE_CONVERSION_LIMITS.webhooks) {
        fail("webhooks")
      }
      return input.map((item) => {
        const row = record(item)
        const valid = validateChannelTypeConversionWebhooks(
          [row],
          row.guildId === null ? "1" : canonicalChannelTypeConversionId(row.guildId),
          row.channelId === null ? "1" : canonicalChannelTypeConversionId(row.channelId),
        )[0]!
        const { unknownFieldCount: _, discardedFieldCount: __, ...identity } = valid
        return identity
      }).sort((a, b) => compareIds(a.id, b.id))
    }
    const a = selected(before), b = selected(after)
    if (
      new Set(a.map((row) => row.id)).size !== a.length || new Set(b.map((row) =>
          row.id
        )).size !== b.length ||
      !isDeepStrictEqual(a, b)
    ) fail("webhooks")
  } catch {
    fail("webhooks")
  }
}

const SIGNAL_ABORTED = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
const SIGNAL_ADD = EventTarget.prototype.addEventListener
const SIGNAL_REMOVE = EventTarget.prototype.removeEventListener

export class ChannelTypeConversionWatch {
  readonly #source: GatewayChannelLayoutSource
  readonly #baseline: GatewayChannelLayoutSnapshot
  readonly #expected: GatewayChannelLayoutSnapshot
  readonly #timeoutMs: number
  readonly #wake = new Set<() => void>()
  #unsubscribe: (() => void) | null = null
  #latest: GatewayChannelLayoutSnapshot
  #failure: ChannelTypeConversionEvidenceReason | null = null
  #observing = false
  #armed = false
  #matched = false
  #closed = false

  constructor(
    source: GatewayChannelLayoutSource,
    baseline: GatewayChannelLayoutSnapshot,
    expected: { channelId: string; targetType: 0 | 5 },
    timeoutMs: number = CHANNEL_TYPE_CONVERSION_LIMITS.defaultTimeoutMs,
  ) {
    const raw = record(captureChannelTypeConversionData(baseline), undefined, ["guildId"])
    this.#baseline = strictChannelTypeConversionLayout(
      raw,
      canonicalChannelTypeConversionId(raw.guildId),
    )
    const desired = record(
      captureChannelTypeConversionData(expected),
      ["channelId", "targetType"],
      ["channelId", "targetType"],
    )
    this.#expected = expectedChannelTypeConversionTopology(
      this.#baseline,
      canonicalChannelTypeConversionId(desired.channelId),
      canonicalChannelTypeConversionType(desired.targetType),
    )
    this.#timeoutMs = nonnegative(timeoutMs, CHANNEL_TYPE_CONVERSION_LIMITS.maximumTimeoutMs)
    if (timeoutMs < 1) fail("watch")
    this.#source = source
    this.#latest = this.#baseline
    try {
      if (source.layoutEnabled !== true) fail("watch")
      const unsubscribe = source.subscribeChannelLayouts((guildId) => {
        if (guildId === this.#baseline.guildId) this.#observe()
      })
      if (typeof unsubscribe !== "function") fail("watch")
      this.#unsubscribe = unsubscribe
      this.#observe()
      this.#healthy()
    } catch {
      try {
        this.close()
      } catch {}
      fail("watch")
    }
  }
  #reject(reason: ChannelTypeConversionEvidenceReason): void {
    if (this.#failure === null) this.#failure = reason
    for (const wake of [...this.#wake]) wake()
  }
  #healthy(): void {
    if (this.#failure !== null) fail(this.#failure)
    if (this.#closed) fail("watch")
  }
  #observe(): void {
    if (this.#closed || this.#failure !== null) return
    if (this.#observing) {
      this.#reject("watch")
      return
    }
    this.#observing = true
    try {
      const value = strictChannelTypeConversionLayout(
        this.#source.getChannelLayout(this.#baseline.guildId),
        this.#baseline.guildId,
      )
      if (
        value.revision < this.#latest.revision || value.revision > this.#latest.revision + 1 ||
        value.revision === this.#latest.revision && !isDeepStrictEqual(value, this.#latest)
      ) fail("watch")
      const baseline = isDeepStrictEqual(value, this.#baseline)
      const expected = value.revision > this.#baseline.revision &&
        isDeepStrictEqual(value.channels, this.#expected.channels)
      if (
        !this.#armed && !baseline ||
        this.#armed && (!baseline && !expected || this.#matched && !expected)
      ) fail("watch")
      if (expected) this.#matched = true
      this.#latest = value
    } catch {
      this.#reject("watch")
    } finally {
      this.#observing = false
    }
    for (const wake of [...this.#wake]) wake()
  }
  arm(): void {
    this.#observe()
    this.#healthy()
    if (this.#armed || this.#matched || !isDeepStrictEqual(this.#latest, this.#baseline)) {
      fail("watch")
    }
    this.#armed = true
  }
  assertBeforeDispatch(): void {
    this.#healthy()
    if (!this.#armed || this.#matched || !isDeepStrictEqual(this.#latest, this.#baseline)) {
      fail("watch")
    }
  }
  async wait(signal?: AbortSignal): Promise<GatewayChannelLayoutSnapshot> {
    let owned: AbortSignal | undefined
    try {
      owned = signal === undefined
        ? undefined
        : captureChannelTypeConversionRequestOptions({ signal }).signal
    } catch {
      this.#reject("cancelled")
      this.#healthy()
    }
    this.#observe()
    this.#healthy()
    if (!this.#armed) fail("watch")
    if (owned && SIGNAL_ABORTED.call(owned)) {
      this.#reject("cancelled")
      this.#healthy()
    }
    if (this.#matched) return this.#latest
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: unknown) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (owned) SIGNAL_REMOVE.call(owned, "abort", cancelled)
        this.#wake.delete(check)
        error === undefined ? resolve() : reject(error)
      }
      const check = () => {
        try {
          this.#healthy()
          if (this.#matched) finish()
        } catch (error) {
          finish(error)
        }
      }
      const cancelled = () => this.#reject("cancelled")
      const timer = setTimeout(() => this.#reject("timeout"), this.#timeoutMs)
      this.#wake.add(check)
      if (owned) SIGNAL_ADD.call(owned, "abort", cancelled, { once: true })
      if (owned && SIGNAL_ABORTED.call(owned)) cancelled()
      check()
    })
    this.#healthy()
    return this.#latest
  }
  assertCurrent(layout?: GatewayChannelLayoutSnapshot): void {
    const captured = layout === undefined
      ? undefined
      : strictChannelTypeConversionLayout(layout, this.#baseline.guildId)
    this.#observe()
    this.#healthy()
    if (
      !this.#armed || !this.#matched ||
      !isDeepStrictEqual(this.#latest.channels, this.#expected.channels)
    ) fail("watch")
    if (captured !== undefined && !isDeepStrictEqual(captured, this.#latest)) fail("watch")
  }
  close(): void {
    if (this.#closed) return
    this.#closed = true
    for (const wake of [...this.#wake]) wake()
    this.#wake.clear()
    const unsubscribe = this.#unsubscribe
    this.#unsubscribe = null
    try {
      unsubscribe?.()
    } catch {
      fail("cleanup")
    }
  }
}
