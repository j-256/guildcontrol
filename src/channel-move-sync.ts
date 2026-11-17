import { isDeepStrictEqual, types as utilTypes } from "node:util"
import { DISCORD_CHANNEL_FLAGS, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { DISCORD_CHANNEL_PERMISSION_NAMES, DISCORD_PERMISSIONS, discordPermissionNames } from "./permissions.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { collectGuildChannelEvidence, exactGatewayChannelLayout, type GuildChannelEvidence } from "./guild-channel-evidence.js"
import type { GatewayChannelLayoutSnapshot, GatewayChannelLayoutSource } from "./gateway-channel-layout.js"
import type { DiscordChannel, RequestOptions } from "./types.js"

export const CHANNEL_MOVE_SYNC_LIMITS = Object.freeze({ responseBytes: 65_536, inventoryBytes: 8_388_608, bytes: 8_388_608, depth: 16, nodes: 524_288, keys: 128, array: 1_000, overwrites: 100, defaultTimeoutMs: 10_000, maximumTimeoutMs: 60_000 })
export type ChannelMoveSyncEvidenceReason = "snapshot" | "overwrites" | "management" | "capacity" | "layout" | "watch" | "timeout" | "cancelled" | "cleanup"
const REASONS: readonly ChannelMoveSyncEvidenceReason[] = Object.freeze(["snapshot", "overwrites", "management", "capacity", "layout", "watch", "timeout", "cancelled", "cleanup"])
export class ChannelMoveSyncEvidenceError extends Error {
  readonly reasonCode: ChannelMoveSyncEvidenceReason
  constructor(reasonCode: ChannelMoveSyncEvidenceReason = "snapshot") { const reason = REASONS.includes(reasonCode) ? reasonCode : "snapshot"; super(`Discord channel move-sync evidence is unavailable: ${reason}`); this.name = "ChannelMoveSyncEvidenceError"; this.reasonCode = reason }
}
function fail(reason: ChannelMoveSyncEvidenceReason = "snapshot"): never { throw new ChannelMoveSyncEvidenceError(reason) }
export interface ChannelMoveSyncOverwrite { id: string; type: 0 | 1; allow: string; deny: string }
export interface ChannelMoveSyncOverwriteChange { targetId: string; targetType: "role" | "member"; before: ChannelMoveSyncOverwrite | null; after: ChannelMoveSyncOverwrite | null; allowAdded: string[]; allowRemoved: string[]; denyAdded: string[]; denyRemoved: string[] }
export interface ChannelMoveSyncOverwriteDiff { changes: readonly ChannelMoveSyncOverwriteChange[]; changedMemberIds: readonly string[] }
export interface ChannelMoveSyncChannelSnapshot {
  raw: DiscordChannel & { id: string; guild_id: string; type: number; parent_id: string | null; position: number; flags: number; name: string; permission_overwrites: ChannelMoveSyncOverwrite[] }
  unknownFieldCount: number
  excludedVolatileFieldCount: number
}
export interface ChannelMoveSyncGuildEvidence extends Omit<GuildChannelEvidence, "view"> { view: GuildChannelEvidence["view"] & { opaqueTypeChannelCount: number; managementCoverage: "modeled-visible-only" } }
export interface ChannelMoveSyncCapacity { sourceCategoryId: string | null; destinationCategoryId: string; sourceChildrenBefore: number; sourceChildrenAfter: number; destinationChildrenBefore: number; destinationChildrenAfter: number; limit: number }
export interface ChannelMoveSyncExpectedManagement { allowParentAndPolicyChange: true; expectedParentId: string; expectedOverwrites: readonly ChannelMoveSyncOverwrite[] }
const CHANNEL_MASK = DISCORD_CHANNEL_PERMISSION_NAMES.reduce((bits, name) => bits | DISCORD_PERMISSIONS[name], 0n)
const CHILD_TYPES: readonly number[] = Object.freeze([0, 2, 5, 13, 15, 16])
export const CHANNEL_MOVE_SYNC_VOLATILE_FIELDS = Object.freeze(["last_message_id", "last_pin_timestamp", "message_count", "member_count", "total_message_sent"] as const)
const MANAGEMENT_FIELDS: readonly string[] = Object.freeze(["id", "guild_id", "type", "parent_id", "position", "flags", "name", "permission_overwrites", "topic", "nsfw", "rate_limit_per_user", "bitrate", "user_limit", "rtc_region", "video_quality_mode", "default_auto_archive_duration", "default_thread_rate_limit_per_user", "default_reaction_emoji", "default_sort_order", "default_forum_layout", "default_tag_setting", "available_tags"])
function freeze<T>(value: T): T { if (value && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value) } return value }
function record(value: unknown, keys?: readonly string[], required?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const result = value as Record<string, unknown>
  if (keys && Object.keys(result).some(key => !keys.includes(key)) || required?.some(key => !Object.hasOwn(result, key))) fail()
  return result
}
export function captureChannelMoveSyncData<T>(value: T): T {
  let nodes = 0, bytes = 0
  const active = new Set<object>()
  function copy(item: unknown, depth: number): unknown {
    if (++nodes > CHANNEL_MOVE_SYNC_LIMITS.nodes || depth > CHANNEL_MOVE_SYNC_LIMITS.depth) fail()
    if (item === null || typeof item === "boolean") return item
    if (typeof item === "number") { if (!Number.isFinite(item) || Object.is(item, -0)) fail(); return item }
    if (typeof item === "string") { try { encodeURIComponent(item) } catch { fail() }; bytes += Buffer.byteLength(item, "utf8"); if (bytes > CHANNEL_MOVE_SYNC_LIMITS.bytes) fail(); return item }
    if (!item || typeof item !== "object" || utilTypes.isProxy(item) || active.has(item)) fail()
    const array = Array.isArray(item), prototype = Object.getPrototypeOf(item)
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) fail()
    const keys = Reflect.ownKeys(item)
    if (keys.some(key => typeof key !== "string" || key === "toJSON" || key === "__proto__")) fail()
    for (const key in item) if (!Object.hasOwn(item, key)) fail()
    active.add(item)
    try {
      if (array) {
        const length: unknown = Object.getOwnPropertyDescriptor(item, "length")?.value
        if (typeof length !== "number" || length > CHANNEL_MOVE_SYNC_LIMITS.array || keys.length !== length + 1) fail()
        return Array.from({ length }, (_, index) => { const descriptor = Object.getOwnPropertyDescriptor(item, String(index)); if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail(); return copy(descriptor.value, depth + 1) })
      }
      if (keys.length > CHANNEL_MOVE_SYNC_LIMITS.keys) fail()
      const result: Record<string, unknown> = {}
      for (const key of (keys as string[]).sort()) { const descriptor = Object.getOwnPropertyDescriptor(item, key)!; if (!("value" in descriptor) || !descriptor.enumerable) fail(); try { encodeURIComponent(key) } catch { fail() }; bytes += Buffer.byteLength(key, "utf8"); if (bytes > CHANNEL_MOVE_SYNC_LIMITS.bytes) fail(); Object.defineProperty(result, key, { value: copy(descriptor.value, depth + 1), enumerable: true, writable: true, configurable: true }) }
      return result
    } finally { active.delete(item) }
  }
  const copied = copy(value, 0)
  if (Buffer.byteLength(JSON.stringify(copied), "utf8") > CHANNEL_MOVE_SYNC_LIMITS.bytes) fail()
  return copied as T
}
export function captureChannelMoveSyncValue<T>(value: T): T { return freeze(captureChannelMoveSyncData(value)) }
export function captureChannelMoveSyncRequestOptions(value: RequestOptions): Readonly<RequestOptions> { try { return captureNativeRequestOptions(value) } catch { fail("cancelled") } }
export function canonicalChannelMoveSyncId(value: unknown): string { if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail(); return value }
function mask(value: unknown): string { if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,19})$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX || (BigInt(value) & ~CHANNEL_MASK) !== 0n) fail("overwrites"); return value }
function compareIds(left: string, right: string): number { return BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0 }
export function canonicalChannelMoveSyncOverwrites(raw: unknown): readonly ChannelMoveSyncOverwrite[] {
  try {
    const value = captureChannelMoveSyncData(raw)
    if (!Array.isArray(value) || value.length > CHANNEL_MOVE_SYNC_LIMITS.overwrites) fail("overwrites")
    const ids = new Set<string>()
    return freeze(value.map(item => { const row = record(item, ["id", "type", "allow", "deny"], ["id", "type", "allow", "deny"]), id = canonicalChannelMoveSyncId(row.id), allow = mask(row.allow), deny = mask(row.deny); if (ids.has(id) || row.type !== 0 && row.type !== 1 || (BigInt(allow) & BigInt(deny)) !== 0n) fail("overwrites"); ids.add(id); return { id, type: row.type as 0 | 1, allow, deny } }).sort((left, right) => compareIds(left.id, right.id)))
  } catch { fail("overwrites") }
}
export function diffChannelMoveSyncOverwrites(before: unknown, after: unknown): ChannelMoveSyncOverwriteDiff {
  const current = canonicalChannelMoveSyncOverwrites(before), desired = canonicalChannelMoveSyncOverwrites(after), a = new Map(current.map(row => [row.id, row])), b = new Map(desired.map(row => [row.id, row]))
  const changes: ChannelMoveSyncOverwriteChange[] = []
  for (const id of [...new Set([...a.keys(), ...b.keys()])].sort(compareIds)) {
    const old = a.get(id) ?? null, next = b.get(id) ?? null
    if (old && next && old.type !== next.type) fail("overwrites")
    if (isDeepStrictEqual(old, next)) continue
    const oldAllow = BigInt(old?.allow ?? "0"), nextAllow = BigInt(next?.allow ?? "0"), oldDeny = BigInt(old?.deny ?? "0"), nextDeny = BigInt(next?.deny ?? "0")
    changes.push({ targetId: id, targetType: (next ?? old)!.type === 0 ? "role" : "member", before: old, after: next, allowAdded: discordPermissionNames(nextAllow & ~oldAllow), allowRemoved: discordPermissionNames(oldAllow & ~nextAllow), denyAdded: discordPermissionNames(nextDeny & ~oldDeny), denyRemoved: discordPermissionNames(oldDeny & ~nextDeny) })
  }
  return freeze({ changes, changedMemberIds: changes.filter(row => row.targetType === "member").map(row => row.targetId) })
}
function nonnegative(value: unknown, maximum = Number.MAX_SAFE_INTEGER): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > maximum) fail(); return value }
export function snapshotChannelMoveSyncChannel(raw: unknown, guildId: string, channelId: string, kind: "child" | "category"): ChannelMoveSyncChannelSnapshot {
  try {
    canonicalChannelMoveSyncId(guildId); canonicalChannelMoveSyncId(channelId)
    const row = record(captureChannelMoveSyncData(raw), undefined, ["id", "guild_id", "type", "parent_id", "position", "flags", "name", "permission_overwrites"])
    if (row.id !== channelId || row.guild_id !== guildId || kind !== "child" && kind !== "category" || (kind === "category" ? row.type !== 4 : !CHILD_TYPES.includes(row.type as number))) fail("management")
    if (canonicalChannelMoveSyncId(row.id) !== channelId || canonicalChannelMoveSyncId(row.guild_id) !== guildId || (BigInt(nonnegative(row.flags)) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n || typeof row.name !== "string") fail("management")
    if (row.parent_id !== null && (canonicalChannelMoveSyncId(row.parent_id) === channelId || kind === "category")) fail("management")
    nonnegative(row.position, DISCORD_LIMITS.channelPosition)
    for (const key of ["nsfw"]) if (Object.hasOwn(row, key) && typeof row[key] !== "boolean") fail("management")
    for (const key of ["topic", "rtc_region"]) if (Object.hasOwn(row, key) && row[key] !== null && typeof row[key] !== "string") fail("management")
    for (const key of ["rate_limit_per_user", "bitrate", "user_limit", "video_quality_mode", "default_auto_archive_duration", "default_thread_rate_limit_per_user", "default_forum_layout"]) if (Object.hasOwn(row, key)) nonnegative(row[key])
    if (Object.hasOwn(row, "default_sort_order") && row.default_sort_order !== null) nonnegative(row.default_sort_order)
    if (Object.hasOwn(row, "default_tag_setting") && row.default_tag_setting !== null && typeof row.default_tag_setting !== "string") fail("management")
    if (Object.hasOwn(row, "available_tags") && !Array.isArray(row.available_tags)) fail("management")
    if (Object.hasOwn(row, "default_reaction_emoji") && row.default_reaction_emoji !== null) record(row.default_reaction_emoji)
    const policy = canonicalChannelMoveSyncOverwrites(row.permission_overwrites)
    let unknownFieldCount = 0, excludedVolatileFieldCount = 0
    const reduced: Record<string, unknown> = {}
    for (const key of Object.keys(row)) {
      if ((CHANNEL_MOVE_SYNC_VOLATILE_FIELDS as readonly string[]).includes(key)) { excludedVolatileFieldCount++; continue }
      if (!MANAGEMENT_FIELDS.includes(key)) unknownFieldCount++
      Object.defineProperty(reduced, key, { value: key === "permission_overwrites" ? policy : row[key], enumerable: true, writable: true, configurable: true })
    }
    return freeze({ raw: reduced as unknown as ChannelMoveSyncChannelSnapshot["raw"], unknownFieldCount, excludedVolatileFieldCount })
  } catch { fail("management") }
}
function verifiedSnapshot(value: ChannelMoveSyncChannelSnapshot): ChannelMoveSyncChannelSnapshot {
  const data = record(captureChannelMoveSyncData(value), ["raw", "unknownFieldCount", "excludedVolatileFieldCount"], ["raw", "unknownFieldCount", "excludedVolatileFieldCount"]), raw = record(data.raw)
  if ((CHANNEL_MOVE_SYNC_VOLATILE_FIELDS as readonly string[]).some(key => Object.hasOwn(raw, key))) fail("management")
  const result = snapshotChannelMoveSyncChannel(raw, canonicalChannelMoveSyncId(raw.guild_id), canonicalChannelMoveSyncId(raw.id), raw.type === 4 ? "category" : "child")
  if (data.unknownFieldCount !== result.unknownFieldCount) fail("management")
  nonnegative(data.excludedVolatileFieldCount, CHANNEL_MOVE_SYNC_VOLATILE_FIELDS.length)
  return result
}
export function assertChannelMoveSyncManagement(beforeValue: ChannelMoveSyncChannelSnapshot, afterValue: ChannelMoveSyncChannelSnapshot, expected?: ChannelMoveSyncExpectedManagement): void {
  try {
    const before = verifiedSnapshot(beforeValue), after = verifiedSnapshot(afterValue), desired = captureChannelMoveSyncData(before.raw)
    if (expected !== undefined) { const change = record(captureChannelMoveSyncData(expected), ["allowParentAndPolicyChange", "expectedParentId", "expectedOverwrites"], ["allowParentAndPolicyChange", "expectedParentId", "expectedOverwrites"]); if (change.allowParentAndPolicyChange !== true) fail("management"); desired.parent_id = canonicalChannelMoveSyncId(change.expectedParentId); desired.permission_overwrites = [...canonicalChannelMoveSyncOverwrites(change.expectedOverwrites)] }
    if (!isDeepStrictEqual(desired, after.raw)) fail("management")
  } catch { fail("management") }
}
export function strictChannelMoveSyncLayout(raw: unknown, guildId: string): GatewayChannelLayoutSnapshot {
  try {
    canonicalChannelMoveSyncId(guildId)
    const value = record(captureChannelMoveSyncData(raw), ["channels", "complete", "guildId", "reason", "revision", "schemaVersion", "state", "updatedAt"], ["channels", "complete", "guildId", "reason", "revision", "schemaVersion", "state", "updatedAt"])
    if (!Array.isArray(value.channels)) fail("layout")
    for (const candidate of value.channels) { const row = record(candidate, ["channelId", "obfuscated", "parentChannelId", "position", "type"], ["channelId", "obfuscated", "parentChannelId", "position", "type"]); canonicalChannelMoveSyncId(row.channelId); if (row.parentChannelId !== null) canonicalChannelMoveSyncId(row.parentChannelId); nonnegative(row.position, DISCORD_LIMITS.channelPosition) }
    return freeze(exactGatewayChannelLayout(value as unknown as GatewayChannelLayoutSnapshot, guildId))
  } catch { fail("layout") }
}
export function channelMoveSyncLayoutSource(source: GatewayChannelLayoutSource): GatewayChannelLayoutSource {
  try { return { layoutEnabled: source.layoutEnabled, getChannelLayout: guildId => { try { return strictChannelMoveSyncLayout(source.getChannelLayout(guildId), guildId) } catch { fail("layout") } }, getChannelLayoutStatus: () => { try { return captureChannelMoveSyncValue(source.getChannelLayoutStatus()) } catch { fail("layout") } }, subscribeChannelLayouts: listener => { try { return source.subscribeChannelLayouts(listener) } catch { fail("watch") } } } } catch { fail("layout") }
}
export async function collectChannelMoveSyncEvidence(guildId: string, source: GatewayChannelLayoutSource, read: () => Promise<unknown>): Promise<ChannelMoveSyncGuildEvidence> {
  try {
    const evidence = await collectGuildChannelEvidence({ guildId: canonicalChannelMoveSyncId(guildId), layoutSource: channelMoveSyncLayoutSource(source), readChannels: async () => {
      const value = captureChannelMoveSyncData(await read())
      if (!Array.isArray(value) || value.length > DISCORD_LIMITS.guildChannels) fail("layout")
      for (const candidate of value) { const row = record(candidate, undefined, ["id", "guild_id", "type", "parent_id", "position"]); canonicalChannelMoveSyncId(row.id); if (canonicalChannelMoveSyncId(row.guild_id) !== guildId) fail("layout"); if (row.parent_id !== null) canonicalChannelMoveSyncId(row.parent_id); nonnegative(row.position, DISCORD_LIMITS.channelPosition) }
      return value as DiscordChannel[]
    } })
    let opaqueTypeChannelCount = 0
    const channels = evidence.channels.map(row => {
      if (Object.hasOwn(row, "flags") && (BigInt(nonnegative(row.flags)) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n) fail("layout")
      if (CHILD_TYPES.includes(row.type) || row.type === 4) return row
      opaqueTypeChannelCount++
      return { id: row.id, guild_id: guildId, type: row.type, parent_id: row.parent_id!, position: row.position! }
    })
    return { ...evidence, channels, view: { ...evidence.view, opaqueTypeChannelCount, managementCoverage: "modeled-visible-only" } }
  } catch { fail("layout") }
}

export function expectedChannelMoveSyncTopology(layout: GatewayChannelLayoutSnapshot, channelId: string, destinationCategoryId: string): GatewayChannelLayoutSnapshot {
  const captured = record(captureChannelMoveSyncData(layout), undefined, ["guildId"]), baseline = strictChannelMoveSyncLayout(captured, canonicalChannelMoveSyncId(captured.guildId))
  channelMoveSyncCapacity(baseline, channelId, destinationCategoryId)
  return freeze({ ...baseline, channels: baseline.channels.map(row => row.channelId === channelId ? { ...row, parentChannelId: destinationCategoryId } : { ...row }) })
}
export function channelMoveSyncCapacity(layout: GatewayChannelLayoutSnapshot, channelId: string, destinationCategoryId: string): ChannelMoveSyncCapacity {
  try {
    canonicalChannelMoveSyncId(channelId); canonicalChannelMoveSyncId(destinationCategoryId)
    const captured = record(captureChannelMoveSyncData(layout), undefined, ["guildId"]), baseline = strictChannelMoveSyncLayout(captured, canonicalChannelMoveSyncId(captured.guildId)), child = baseline.channels.find(row => row.channelId === channelId), destination = baseline.channels.find(row => row.channelId === destinationCategoryId)
    if (!child || !destination || child.obfuscated || destination.obfuscated || !CHILD_TYPES.includes(child.type) || destination.type !== 4 || channelId === destinationCategoryId) fail("capacity")
    const sourceChildrenBefore = baseline.channels.filter(row => row.parentChannelId === child.parentChannelId && row.type !== 4).length, destinationChildrenBefore = baseline.channels.filter(row => row.parentChannelId === destinationCategoryId).length, moving = child.parentChannelId !== destinationCategoryId
    const destinationChildrenAfter = destinationChildrenBefore + (moving ? 1 : 0)
    if (destinationChildrenAfter > DISCORD_LIMITS.categoryChannels) fail("capacity")
    return Object.freeze({ sourceCategoryId: child.parentChannelId, destinationCategoryId, sourceChildrenBefore, sourceChildrenAfter: sourceChildrenBefore - (moving ? 1 : 0), destinationChildrenBefore, destinationChildrenAfter, limit: DISCORD_LIMITS.categoryChannels })
  } catch { fail("capacity") }
}
const SIGNAL_ABORTED = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
const SIGNAL_ADD = EventTarget.prototype.addEventListener
const SIGNAL_REMOVE = EventTarget.prototype.removeEventListener

export class ChannelMoveSyncWatch {
  readonly #source: GatewayChannelLayoutSource
  readonly #baseline: GatewayChannelLayoutSnapshot
  readonly #expected: GatewayChannelLayoutSnapshot
  readonly #timeoutMs: number
  readonly #wake = new Set<() => void>()
  #unsubscribe: (() => void) | null = null
  #latest: GatewayChannelLayoutSnapshot
  #failure: ChannelMoveSyncEvidenceReason | null = null
  #observing = false
  #armed = false
  #matched = false
  #closed = false

  constructor(source: GatewayChannelLayoutSource, baseline: GatewayChannelLayoutSnapshot, expected: { channelId: string; destinationCategoryId: string }, timeoutMs: number = CHANNEL_MOVE_SYNC_LIMITS.defaultTimeoutMs) {
    const raw = record(captureChannelMoveSyncData(baseline), undefined, ["guildId"])
    this.#baseline = strictChannelMoveSyncLayout(raw, canonicalChannelMoveSyncId(raw.guildId))
    const desired = record(captureChannelMoveSyncData(expected), ["channelId", "destinationCategoryId"], ["channelId", "destinationCategoryId"])
    this.#expected = expectedChannelMoveSyncTopology(this.#baseline, canonicalChannelMoveSyncId(desired.channelId), canonicalChannelMoveSyncId(desired.destinationCategoryId))
    this.#timeoutMs = nonnegative(timeoutMs, CHANNEL_MOVE_SYNC_LIMITS.maximumTimeoutMs)
    if (timeoutMs < 1) fail("watch")
    this.#source = source; this.#latest = this.#baseline
    try {
      if (source.layoutEnabled !== true) fail("watch")
      const unsubscribe = source.subscribeChannelLayouts(guildId => { if (guildId === this.#baseline.guildId) this.#observe() })
      if (typeof unsubscribe !== "function") fail("watch")
      this.#unsubscribe = unsubscribe
      this.#observe(); this.#healthy()
    } catch { try { this.close() } catch {}; fail("watch") }
  }
  #reject(reason: ChannelMoveSyncEvidenceReason): void { if (this.#failure === null) this.#failure = reason; for (const wake of [...this.#wake]) wake() }
  #healthy(): void { if (this.#failure !== null) fail(this.#failure); if (this.#closed) fail("watch") }
  #observe(): void {
    if (this.#closed || this.#failure !== null) return
    if (this.#observing) { this.#reject("watch"); return }
    this.#observing = true
    try {
      const value = strictChannelMoveSyncLayout(this.#source.getChannelLayout(this.#baseline.guildId), this.#baseline.guildId)
      if (value.revision < this.#latest.revision || value.revision > this.#latest.revision + 1 || value.revision === this.#latest.revision && !isDeepStrictEqual(value, this.#latest)) fail("watch")
      const baseline = isDeepStrictEqual(value, this.#baseline)
      const expected = value.revision > this.#baseline.revision && isDeepStrictEqual(value.channels, this.#expected.channels)
      if (!this.#armed && !baseline || this.#armed && (!baseline && !expected || this.#matched && !expected)) fail("watch")
      if (expected) this.#matched = true
      this.#latest = value
    } catch { this.#reject("watch") }
    finally { this.#observing = false }
    for (const wake of [...this.#wake]) wake()
  }
  arm(): void { this.#observe(); this.#healthy(); if (this.#armed || this.#matched || !isDeepStrictEqual(this.#latest, this.#baseline)) fail("watch"); this.#armed = true }
  assertBeforeDispatch(): void { this.#healthy(); if (!this.#armed || this.#matched || !isDeepStrictEqual(this.#latest, this.#baseline)) fail("watch") }
  async wait(signal?: AbortSignal): Promise<GatewayChannelLayoutSnapshot> {
    let owned: AbortSignal | undefined
    try { owned = signal === undefined ? undefined : captureChannelMoveSyncRequestOptions({ signal }).signal } catch { this.#reject("cancelled"); this.#healthy() }
    this.#observe(); this.#healthy()
    if (!this.#armed) fail("watch")
    if (owned && SIGNAL_ABORTED.call(owned)) { this.#reject("cancelled"); this.#healthy() }
    if (this.#matched) return this.#latest
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: unknown) => { if (settled) return; settled = true; clearTimeout(timer); if (owned) SIGNAL_REMOVE.call(owned, "abort", cancelled); this.#wake.delete(check); error === undefined ? resolve() : reject(error) }
      const check = () => { try { this.#healthy(); if (this.#matched) finish() } catch (error) { finish(error) } }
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
    const captured = layout === undefined ? undefined : strictChannelMoveSyncLayout(layout, this.#baseline.guildId)
    this.#observe(); this.#healthy()
    if (!this.#armed || !this.#matched || !isDeepStrictEqual(this.#latest.channels, this.#expected.channels)) fail("watch")
    if (captured !== undefined && !isDeepStrictEqual(captured, this.#latest)) fail("watch")
  }
  close(): void {
    if (this.#closed) return
    this.#closed = true
    for (const wake of [...this.#wake]) wake()
    this.#wake.clear()
    const unsubscribe = this.#unsubscribe; this.#unsubscribe = null
    try { unsubscribe?.() } catch { fail("cleanup") }
  }
}
