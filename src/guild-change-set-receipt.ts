import { types } from "node:util"
import { CONTENT_FREE_IDENTIFIER_PATTERN, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { OperationStoreError } from "./errors.js"
import { REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"

export const CHANGE_SET_KIND = "guild-change-set"
export const CHANGE_SET_MARKER_KIND = "guild-change-set-checkpoint"

export interface GuildChangeSetReceipt {
  kind: typeof CHANGE_SET_KIND
  schemaVersion: 1
  activityId: string
  guildId: string
  sourceParentId: string | null
  resourceId: string
  timestamp: string
  operationKeyHash: string
  planDigest: string
  requestDigest: string
  outcomeProof: string | null
  beforeProof: string
  intermediateProof: string
  afterProof: string
  firstEffect: string
  secondEffect: string
  writeMask: number
  status: "pending" | "completed" | "uncertain" | "failed"
  verification: "match" | null
  error: "child-unproven" | "child-failed" | null
}

const proofs = ["planDigest", "requestDigest", "beforeProof", "intermediateProof", "afterProof", "firstEffect", "secondEffect"] as const
const identity = ["schemaVersion", "kind", "activityId", "guildId", "resourceId", "sourceParentId", "timestamp", "operationKeyHash", "writeMask", ...proofs] as const
const fields = [...identity, "status", "verification", "error", "outcomeProof"] as const
function invalid(): never { throw new OperationStoreError("Invalid guild change-set receipt") }

export function captureGuildChangeSetReceipt(value: unknown): GuildChangeSetReceipt {
  if (!value || typeof value !== "object" || types.isProxy(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Reflect.ownKeys(value).length !== fields.length) invalid()
  const row: Record<string, unknown> = {}
  for (const field of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field)
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) invalid()
    row[field] = descriptor.value
  }
  if (row.kind !== CHANGE_SET_KIND || row.schemaVersion !== 1
    || [row.guildId, row.resourceId, ...(row.sourceParentId === null ? [] : [row.sourceParentId])].some(id => typeof id !== "string" || !/^[1-9][0-9]{0,19}$/u.test(id) || BigInt(id) > DISCORD_SNOWFLAKE_MAX)
    || typeof row.activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(row.activityId)
    || typeof row.operationKeyHash !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(row.operationKeyHash)
    || typeof row.timestamp !== "string" || !Number.isFinite(Date.parse(row.timestamp)) || new Date(row.timestamp).toISOString() !== row.timestamp
    || ![0, 1, 2, 3].includes(row.writeMask as number)
    || proofs.some(key => typeof row[key] !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(row[key]))
    || !["pending", "completed", "uncertain", "failed"].includes(row.status as string)
    || (row.status === "pending" ? row.outcomeProof !== null : typeof row.outcomeProof !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(row.outcomeProof))
    || row.verification !== (row.status === "completed" ? "match" : null)
    || row.error !== (row.status === "uncertain" ? "child-unproven" : row.status === "failed" ? "child-failed" : null)) invalid()
  return Object.freeze(row) as unknown as GuildChangeSetReceipt
}

export function sameChangeSetIdentity(left: GuildChangeSetReceipt, right: GuildChangeSetReceipt): boolean {
  return identity.every(key => left[key] === right[key])
}
