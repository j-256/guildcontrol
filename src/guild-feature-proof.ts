import { types as utilTypes } from "node:util"

import { CONTENT_FREE_IDENTIFIER_PATTERN } from "./constants.js"
import { OperationStoreError } from "./errors.js"
import { assertGuildFeatureId, type GuildFeatureChanges } from "./guild-features.js"
import { REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import type { WriteCoordinationGuildCollection } from "./write-coordination.js"

export const GUILD_FEATURE_KIND = "guild-feature-change"
export const FEATURE_MASK = Object.freeze({ communityEnabled: 1, discoveryEnabled: 2, invitesDisabled: 4, raidAlertsDisabled: 8 })
const ALL_FEATURES_MASK = 15
export const GUILD_FEATURE_ERRORS = ["precondition", "refused", "mutation-unproven", "record-unavailable", "ownership-lost"] as const
export type GuildFeatureFailureCode = typeof GUILD_FEATURE_ERRORS[number]

interface GuildFeatureRecord {
  schemaVersion: 1
  kind: typeof GUILD_FEATURE_KIND
  applicationId: string
  botId: string
  guildId: string
  operationKeyHash: string
  planDigest: string
  requestDigest: string
  selectionMask: number
  timestamp: string
  error: GuildFeatureFailureCode | null
  status: "completed" | "failed" | "pending" | "uncertain"
  verification: "match" | null
}
export interface GuildFeatureActivity extends GuildFeatureRecord { id: string }
export interface GuildFeatureOperationReceipt extends GuildFeatureRecord {
  activityId: string
  resourceId: string
  effectDigest: string
  receiptProof: string | null
}
const COMMON_KEYS = ["schemaVersion", "kind", "applicationId", "botId", "guildId", "operationKeyHash", "planDigest", "requestDigest", "selectionMask", "timestamp", "error", "status", "verification"]
const ACTIVITY_KEYS = [...COMMON_KEYS, "id"]
const RECEIPT_KEYS = [...COMMON_KEYS, "activityId", "resourceId", "effectDigest", "receiptProof"]
function invalid(): never { throw new OperationStoreError("Invalid guild feature record") }
function validMask(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= ALL_FEATURES_MASK
}
function keyed(value: unknown): boolean { return typeof value === "string" && REVIEWED_PLAN_DIGEST_PATTERN.test(value) }
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Reflect.ownKeys(value).length !== keys.length) invalid()
  const row: Record<string, unknown> = {}
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(value, key)
    if (!field?.enumerable || !Object.hasOwn(field, "value")) invalid()
    row[key] = field.value
  }
  for (const id of [row.applicationId, row.botId, row.guildId]) assertGuildFeatureId(id)
  const id = row.activityId ?? row.id
  if (row.kind !== GUILD_FEATURE_KIND || row.schemaVersion !== 1 || typeof id !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(id)
    || !validMask(row.selectionMask) || typeof row.operationKeyHash !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(row.operationKeyHash)
    || !keyed(row.requestDigest) || !keyed(row.planDigest) || typeof row.timestamp !== "string" || row.timestamp.length !== 24
    || !Number.isFinite(Date.parse(row.timestamp)) || new Date(row.timestamp).toISOString() !== row.timestamp
    || !["pending", "completed", "failed", "uncertain"].includes(row.status as string)
    || row.verification !== (row.status === "completed" ? "match" : null)
    || (row.status === "uncertain" ? !["mutation-unproven", "ownership-lost", "record-unavailable"].includes(row.error as string)
      : row.status === "failed" ? !["precondition", "refused", "ownership-lost", "record-unavailable"].includes(row.error as string) : row.error !== null)) invalid()
  return row
}
export function captureGuildFeatureReceipt(value: unknown): GuildFeatureOperationReceipt {
  const row = record(value, RECEIPT_KEYS)
  if (row.resourceId !== row.guildId || !keyed(row.effectDigest) || (row.status === "completed" ? !keyed(row.receiptProof) : row.receiptProof !== null)) invalid()
  return Object.freeze(row) as unknown as GuildFeatureOperationReceipt
}
export function sameGuildFeatureReceipt(left: GuildFeatureOperationReceipt, right: GuildFeatureOperationReceipt): boolean {
  return RECEIPT_KEYS.every(key => Reflect.get(left, key) === Reflect.get(right, key))
}
export function parseGuildFeatureActivity(value: unknown): GuildFeatureActivity | undefined {
  try { return record(value, ACTIVITY_KEYS) as unknown as GuildFeatureActivity } catch { return undefined }
}
export function guildFeatureActivity(receipt: GuildFeatureOperationReceipt): GuildFeatureActivity {
  const { activityId, effectDigest: _effect, receiptProof: _proof, resourceId: _resource, ...fields } = receipt
  return { ...fields, id: activityId }
}
export function guildFeatureMask(changes: GuildFeatureChanges): number {
  return (Object.keys(FEATURE_MASK) as Array<keyof GuildFeatureChanges>).reduce((mask, field) => mask | (Object.hasOwn(changes, field) ? FEATURE_MASK[field] : 0), 0)
}
export function guildFeatureTargets(guildId: string, mask: number): Array<{ kind: "guild-collection"; guildId: string; collection: WriteCoordinationGuildCollection }> {
  assertGuildFeatureId(guildId)
  if (!validMask(mask)) invalid()
  const collections = new Set<WriteCoordinationGuildCollection>(["community", "guild-settings"])
  if (mask & (FEATURE_MASK.communityEnabled | FEATURE_MASK.invitesDisabled | FEATURE_MASK.raidAlertsDisabled)) collections.add("incident-actions")
  if (mask & (FEATURE_MASK.communityEnabled | FEATURE_MASK.invitesDisabled)) collections.add("invites")
  if (mask & FEATURE_MASK.communityEnabled) for (const name of ["channels", "onboarding", "welcome-screen"] as const) collections.add(name)
  return [...collections].sort().map(collection => ({ kind: "guild-collection", collection, guildId }))
}
