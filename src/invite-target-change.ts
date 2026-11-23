import { CONNECTOR_LIMITS } from "./constants.js"
import {
  INVITE_TARGET_AUDIT_LIMITS,
  canonicalInviteTargetAuditId,
  captureInviteTargetAuditData,
  captureInviteTargetAuditRequestOptions,
  captureInviteTargetAuditValue,
  inviteTargetUsersView,
  normalizeInviteTargetAuditRequest,
  snapshotInviteTargetUsers,
  type InviteTargetUsersSnapshot,
} from "./invite-target-audit.js"
import type { RequestOptions } from "./types.js"
import { encodeDiscordAuditReason, operationKeyHash } from "./write-input.js"

export const INVITE_TARGET_CHANGE_LIMITS = Object.freeze({ requestUserIds: CONNECTOR_LIMITS.inviteTargetChangeRequestUsers, aggregateUserIds: INVITE_TARGET_AUDIT_LIMITS.users, csvBytes: INVITE_TARGET_AUDIT_LIMITS.csvBytes })
export type InviteTargetChangeEvidenceReason = "input" | "snapshot" | "delta" | "cancelled"
const REASONS: readonly InviteTargetChangeEvidenceReason[] = Object.freeze(["input", "snapshot", "delta", "cancelled"])
export class InviteTargetChangeEvidenceError extends Error {
  readonly reasonCode: InviteTargetChangeEvidenceReason
  constructor(reason: InviteTargetChangeEvidenceReason = "snapshot") {
    const safe = REASONS.includes(reason) ? reason : "snapshot"
    super(`Discord invite target-change evidence is unavailable: ${safe}`)
    this.name = "InviteTargetChangeEvidenceError"
    this.reasonCode = safe
  }
}
function fail(reason: InviteTargetChangeEvidenceReason = "snapshot"): never { throw new InviteTargetChangeEvidenceError(reason) }
export function captureInviteTargetChangeData<T>(value: T): T {
  try { return captureInviteTargetAuditData(value) } catch { fail("snapshot") }
}
export function captureInviteTargetChangeValue<T>(value: T): T {
  try { return captureInviteTargetAuditValue(value) } catch { fail("snapshot") }
}
export function captureInviteTargetChangeRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  try { return captureInviteTargetAuditRequestOptions(value) } catch { fail("cancelled") }
}
export type InviteTargetChangeAction = "add" | "remove"
export interface InviteTargetChangeAuthorityRequest { guildId: string; channelId: string; inviteRef: string; acknowledgePersistentGrants?: true; acknowledgeReusableInvite?: true }
export interface InviteTargetChangeRequest extends InviteTargetChangeAuthorityRequest { action: InviteTargetChangeAction; userIds: readonly string[]; auditReason: string; operationKey: string }
export interface NormalizedInviteTargetChangeRequest extends InviteTargetChangeRequest { operationKeyHash: string }
export interface InviteTargetChangeTransportInput { action: InviteTargetChangeAction; userIds: readonly string[] }
export interface InviteTargetChangeDelta {
  readonly before: InviteTargetUsersSnapshot
  readonly after: InviteTargetUsersSnapshot
  readonly requestedUserIds: readonly string[]
  readonly changedUserIds: readonly string[]
  readonly beforeUserCount: number
  readonly afterUserCount: number
  readonly noOp: boolean
}
const CONTEXT_KEYS = Object.freeze(["guildId", "channelId", "inviteRef"])
const AUTHORITY_KEYS = Object.freeze([...CONTEXT_KEYS, "acknowledgePersistentGrants", "acknowledgeReusableInvite"])
const TRANSPORT_KEYS = Object.freeze(["action", "userIds"])
const REQUEST_KEYS = Object.freeze([...AUTHORITY_KEYS, ...TRANSPORT_KEYS, "auditReason", "operationKey"])
type Data = Record<string, unknown>
function closed(value: unknown, allowed: readonly string[], required: readonly string[]): Data {
  const captured = captureInviteTargetChangeData(value)
  if (!captured || typeof captured !== "object" || Array.isArray(captured)) fail("input")
  const raw = captured as Data
  if (Object.keys(raw).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(raw, key)) || allowed.some(key => !Object.hasOwn(raw, key) && key in raw)) fail("input")
  return raw
}
function authority(raw: Data): Readonly<InviteTargetChangeAuthorityRequest> {
  const context = normalizeInviteTargetAuditRequest({ guildId: raw.guildId, channelId: raw.channelId, inviteRef: raw.inviteRef })
  const persistent = Object.hasOwn(raw, "acknowledgePersistentGrants"), reusable = Object.hasOwn(raw, "acknowledgeReusableInvite")
  if (persistent && raw.acknowledgePersistentGrants !== true || reusable && raw.acknowledgeReusableInvite !== true) fail("input")
  if (!persistent && !reusable) return context
  return Object.freeze({ ...context, ...(persistent ? { acknowledgePersistentGrants: true as const } : {}), ...(reusable ? { acknowledgeReusableInvite: true as const } : {}) })
}
function numericIds(left: string, right: string): number { return BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0 }
function transport(raw: Data): Readonly<InviteTargetChangeTransportInput> {
  if (raw.action !== "add" && raw.action !== "remove" || !Array.isArray(raw.userIds) || raw.userIds.length < 1 || raw.userIds.length > INVITE_TARGET_CHANGE_LIMITS.requestUserIds) fail("input")
  const ids = raw.userIds.map(canonicalInviteTargetAuditId)
  if (new Set(ids).size !== ids.length) fail("input")
  return Object.freeze({ action: raw.action, userIds: Object.freeze(ids.sort(numericIds)) })
}
export function normalizeInviteTargetChangeAuthorityRequest(value: unknown): Readonly<InviteTargetChangeAuthorityRequest> {
  try { return authority(closed(value, AUTHORITY_KEYS, CONTEXT_KEYS)) } catch { fail("input") }
}
export function normalizeInviteTargetChangeRequest(value: unknown): Readonly<NormalizedInviteTargetChangeRequest> {
  try {
    const raw = closed(value, REQUEST_KEYS, [...CONTEXT_KEYS, ...TRANSPORT_KEYS, "auditReason", "operationKey"])
    const selected = transport(raw), context = authority(raw)
    if (typeof raw.auditReason !== "string" || typeof raw.operationKey !== "string") fail("input")
    encodeDiscordAuditReason(raw.auditReason)
    return Object.freeze({ ...context, ...selected, auditReason: raw.auditReason, operationKey: raw.operationKey, operationKeyHash: operationKeyHash(raw.operationKey) })
  } catch { fail("input") }
}
export function normalizeInviteTargetChangeTransportInput(value: unknown): Readonly<InviteTargetChangeTransportInput> {
  try { return transport(closed(value, TRANSPORT_KEYS, TRANSPORT_KEYS)) } catch { fail("input") }
}
export function deriveInviteTargetChangeDelta(before: InviteTargetUsersSnapshot, input: InviteTargetChangeTransportInput): Readonly<InviteTargetChangeDelta> {
  try {
    const view = inviteTargetUsersView(before), request = normalizeInviteTargetChangeTransportInput(input)
    if (view.userCount < 1) fail("delta")
    const current = new Set(view.userIds)
    const changedUserIds = Object.freeze(request.userIds.filter(id => request.action === "add" ? !current.has(id) : current.has(id)))
    for (const id of changedUserIds) {
      if (request.action === "add") current.add(id)
      else current.delete(id)
    }
    if (current.size < 1 || current.size > INVITE_TARGET_CHANGE_LIMITS.aggregateUserIds) fail("delta")
    const noOp = changedUserIds.length === 0
    const after = noOp ? before : snapshotInviteTargetUsers(`user_id\n${[...current].sort(numericIds).join("\n")}\n`)
    return Object.freeze({ before, after, requestedUserIds: request.userIds, changedUserIds, beforeUserCount: view.userCount, afterUserCount: current.size, noOp })
  } catch { fail("delta") }
}
