import { types as utilTypes } from "node:util"
import { CONNECTOR_LIMITS } from "./constants.js"
import { canonicalInviteTargetAuditId, INVITE_TARGET_AUDIT_LIMITS, inviteTargetUsersView, snapshotInviteTargetUsers, type InviteTargetUsersSnapshot } from "./invite-target-audit.js"
import { captureInviteTargetChangeValue, normalizeInviteTargetChangeAuthorityRequest, normalizeInviteTargetChangeRequest, type InviteTargetChangeAction, type InviteTargetChangeAuthorityRequest, type InviteTargetChangeDelta, type InviteTargetChangeRequest, type NormalizedInviteTargetChangeRequest } from "./invite-target-change.js"
import { encodeDiscordAuditReason, operationKeyHash } from "./write-input.js"

export const INVITE_TARGET_REPLACEMENT_LIMITS = Object.freeze({ desiredUserIds: CONNECTOR_LIMITS.inviteTargetReplacementSetUsers, changedUserIds: CONNECTOR_LIMITS.inviteTargetReplacementChangedUsers, csvBytes: INVITE_TARGET_AUDIT_LIMITS.csvBytes, observations: 10, observationDelayMs: 1_000, verificationTimeoutMs: 30_000, bytes: INVITE_TARGET_AUDIT_LIMITS.bytes, depth: INVITE_TARGET_AUDIT_LIMITS.depth, nodes: INVITE_TARGET_AUDIT_LIMITS.nodes, keys: INVITE_TARGET_AUDIT_LIMITS.keys, array: CONNECTOR_LIMITS.inviteTargetReplacementChangedUsers })
export interface InviteTargetReplacementRequest extends InviteTargetChangeAuthorityRequest { action: "replace"; userIds: readonly string[]; auditReason: string; operationKey: string }
export interface NormalizedInviteTargetReplacementRequest extends InviteTargetReplacementRequest { operationKeyHash: string }
export type InviteTargetManagementRequest = InviteTargetChangeRequest | InviteTargetReplacementRequest
export type NormalizedInviteTargetManagementRequest = NormalizedInviteTargetChangeRequest | NormalizedInviteTargetReplacementRequest
export type InviteTargetManagementAction = InviteTargetChangeAction | "replace"
export interface InviteTargetReplacementDelta extends InviteTargetChangeDelta { readonly addedUserIds: readonly string[]; readonly removedUserIds: readonly string[] }
function fail(): never { throw new Error("Discord invite recipient replacement evidence is invalid or unavailable") }
function safePrototypes(): void {
  if (Object.getPrototypeOf(Array.prototype) !== Object.prototype || Object.getPrototypeOf(Object.prototype) !== null || Object.getOwnPropertyDescriptor(Object.prototype, "toJSON") || Object.getOwnPropertyDescriptor(Array.prototype, "toJSON")) fail()
}
export function captureInviteTargetReplacementData<T>(value: T): T {
  try {
    safePrototypes()
    const active = new Set<object>()
    let nodes = 0, bytes = 0
    function copy(item: unknown, depth: number): unknown {
      if (++nodes > INVITE_TARGET_REPLACEMENT_LIMITS.nodes || depth > INVITE_TARGET_REPLACEMENT_LIMITS.depth) fail()
      if (item === null || typeof item === "boolean") return item
      if (typeof item === "number") { if (!Number.isFinite(item) || Object.is(item, -0)) fail(); return item }
      if (typeof item === "string") { encodeURIComponent(item); bytes += Buffer.byteLength(item, "utf8"); if (bytes > INVITE_TARGET_REPLACEMENT_LIMITS.bytes) fail(); return item }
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
          if (typeof length !== "number" || length > INVITE_TARGET_REPLACEMENT_LIMITS.array || keys.length !== length + 1) fail()
          return Array.from({ length }, (_, index) => { const descriptor = Object.getOwnPropertyDescriptor(item, String(index)); if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail(); return copy(descriptor.value, depth + 1) })
        }
        if (keys.length > INVITE_TARGET_REPLACEMENT_LIMITS.keys) fail()
        const result: Record<string, unknown> = {}
        for (const key of (keys as string[]).sort()) {
          const descriptor = Object.getOwnPropertyDescriptor(item, key)!
          if (!("value" in descriptor) || !descriptor.enumerable) fail()
          encodeURIComponent(key); bytes += Buffer.byteLength(key, "utf8"); if (bytes > INVITE_TARGET_REPLACEMENT_LIMITS.bytes) fail()
          Object.defineProperty(result, key, { value: copy(descriptor.value, depth + 1), enumerable: true, writable: true, configurable: true })
        }
        return result
      } finally { active.delete(item) }
    }
    const captured = copy(value, 0)
    safePrototypes()
    if (Buffer.byteLength(JSON.stringify(captured), "utf8") > INVITE_TARGET_REPLACEMENT_LIMITS.bytes) fail()
    return captured as T
  } catch { fail() }
}
function freeze<T>(value: T): T { if (value && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value) }; return value }
export function captureInviteTargetReplacementValue<T>(value: T): T { return freeze(captureInviteTargetReplacementData(value)) }
function action(value: unknown): unknown {
  safePrototypes()
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) fail()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) fail()
  const descriptor = Object.getOwnPropertyDescriptor(value, "action")
  if (!descriptor) return undefined
  if (!("value" in descriptor) || !descriptor.enumerable) fail()
  return descriptor.value
}
export function classifyInviteTargetManagementAction(value: unknown): InviteTargetManagementAction {
  try { const selected = action(value); if (selected !== "add" && selected !== "remove" && selected !== "replace") fail(); return selected } catch { fail() }
}
export function captureInviteTargetManagementValue<T>(value: T): T {
  try {
    if (value && typeof value === "object" && !Array.isArray(value) && action(value) === "replace") return captureInviteTargetReplacementValue(value)
    return captureInviteTargetChangeValue(value)
  } catch { fail() }
}
function compareIds(a: string, b: string): number { return BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0 }
export function normalizeInviteTargetReplacementUserIds(value: unknown): readonly string[] {
  try {
    const captured = captureInviteTargetReplacementData(value)
    if (!Array.isArray(captured) || captured.length > INVITE_TARGET_REPLACEMENT_LIMITS.desiredUserIds) fail()
    const ids = captured.map(canonicalInviteTargetAuditId)
    if (new Set(ids).size !== ids.length) fail()
    return Object.freeze(ids.sort(compareIds))
  } catch { fail() }
}
export function encodeInviteTargetReplacementCsv(userIds: readonly string[]): string {
  const ids = normalizeInviteTargetReplacementUserIds(userIds)
  if (ids.length < 1) fail()
  const csv = `user_id\n${ids.join("\n")}\n`
  if (Buffer.byteLength(csv, "utf8") > INVITE_TARGET_REPLACEMENT_LIMITS.csvBytes) fail()
  return csv
}
const REQUEST_KEYS = Object.freeze(["guildId", "channelId", "inviteRef", "acknowledgePersistentGrants", "acknowledgeReusableInvite", "action", "userIds", "auditReason", "operationKey"])
export function normalizeInviteTargetManagementRequest(value: unknown): Readonly<NormalizedInviteTargetManagementRequest> {
  try {
    if (classifyInviteTargetManagementAction(value) !== "replace") return normalizeInviteTargetChangeRequest(value)
    const raw = captureInviteTargetReplacementData(value) as Record<string, unknown>
    if (Object.keys(raw).some(key => !REQUEST_KEYS.includes(key)) || REQUEST_KEYS.filter(key => key !== "acknowledgePersistentGrants" && key !== "acknowledgeReusableInvite").some(key => !Object.hasOwn(raw, key)) || REQUEST_KEYS.some(key => !Object.hasOwn(raw, key) && key in raw)) fail()
    const context = normalizeInviteTargetChangeAuthorityRequest({ guildId: raw.guildId, channelId: raw.channelId, inviteRef: raw.inviteRef, ...(Object.hasOwn(raw, "acknowledgePersistentGrants") ? { acknowledgePersistentGrants: raw.acknowledgePersistentGrants } : {}), ...(Object.hasOwn(raw, "acknowledgeReusableInvite") ? { acknowledgeReusableInvite: raw.acknowledgeReusableInvite } : {}) })
    const userIds = normalizeInviteTargetReplacementUserIds(raw.userIds)
    if (userIds.length < 1 || typeof raw.auditReason !== "string" || typeof raw.operationKey !== "string") fail()
    encodeDiscordAuditReason(raw.auditReason); encodeInviteTargetReplacementCsv(userIds)
    return Object.freeze({ ...context, action: "replace", userIds, auditReason: raw.auditReason, operationKey: raw.operationKey, operationKeyHash: operationKeyHash(raw.operationKey) })
  } catch { fail() }
}
export function deriveInviteTargetReplacementDelta(before: InviteTargetUsersSnapshot, userIds: readonly string[]): Readonly<InviteTargetReplacementDelta> {
  try {
    const view = inviteTargetUsersView(before), desired = normalizeInviteTargetReplacementUserIds(userIds)
    if (view.userCount < 1 || desired.length < 1) fail()
    const current = new Set(view.userIds), next = new Set(desired)
    const addedUserIds = Object.freeze(desired.filter(id => !current.has(id))), removedUserIds = Object.freeze(view.userIds.filter(id => !next.has(id)))
    const changedUserIds = Object.freeze([...addedUserIds, ...removedUserIds].sort(compareIds)), noOp = changedUserIds.length === 0
    if (changedUserIds.length > INVITE_TARGET_REPLACEMENT_LIMITS.changedUserIds) fail()
    const after = noOp ? before : snapshotInviteTargetUsers(encodeInviteTargetReplacementCsv(desired))
    return Object.freeze({ before, after, requestedUserIds: desired, changedUserIds, addedUserIds, removedUserIds, beforeUserCount: view.userCount, afterUserCount: desired.length, noOp })
  } catch { fail() }
}
