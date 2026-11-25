import { CONTENT_FREE_IDENTIFIER_PATTERN } from "./constants.js"
import { OperationStoreError } from "./errors.js"
import { REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import { captureWebhookThreadValue, webhookThreadId } from "./webhook-thread-publication.js"
import type { WriteCoordinationTarget } from "./write-coordination.js"

export const WEBHOOK_THREAD_CHANGE_KIND = "webhook-thread-message-change"
export type WebhookThreadFailureCode = "precondition" | "refused" | "mutation-unproven" | "record-unavailable" | "ownership-lost"
interface WebhookThreadChangeRecord {
  schemaVersion: 1
  kind: typeof WEBHOOK_THREAD_CHANGE_KIND
  applicationId: string
  botId: string
  guildId: string
  parentChannelId: string
  webhookId: string
  action: "edit" | "delete"
  threadId: string
  messageId: string
  operationKeyHash: string
  requestDigest: string
  planDigest: string
  timestamp: string
  status: "pending" | "completed" | "uncertain" | "failed"
  verification: "match" | null
  error: WebhookThreadFailureCode | null
}
export interface WebhookThreadChangeActivity extends WebhookThreadChangeRecord { id: string }
export interface WebhookThreadChangeReceipt extends WebhookThreadChangeRecord {
  activityId: string
  resourceId: string
  effectDigest: string | null
  receiptProof: string | null
}
const IDENTITY = ["schemaVersion", "kind", "applicationId", "botId", "guildId", "parentChannelId", "webhookId", "action", "threadId", "messageId", "operationKeyHash", "requestDigest", "planDigest", "timestamp"] as const
const OUTCOME = ["status", "verification", "error"] as const
const RECEIPT_KEYS = [...IDENTITY, ...OUTCOME, "activityId", "resourceId", "effectDigest", "receiptProof"] as const
function invalid(): never { throw new OperationStoreError("Invalid webhook thread message change record") }
function digest(v: unknown): boolean { return typeof v === "string" && REVIEWED_PLAN_DIGEST_PATTERN.test(v) }
function row(value: unknown, keys: readonly string[]) {
  const r = captureWebhookThreadValue(value) as Record<string, unknown>
  if (!r || typeof r !== "object" || Array.isArray(r) || Object.keys(r).length !== keys.length || keys.some(k => !Object.hasOwn(r, k))) return invalid()
  for (const key of ["applicationId", "botId", "guildId", "parentChannelId", "webhookId"]) webhookThreadId(r[key])
  webhookThreadId(r.threadId)
  webhookThreadId(r.messageId)
  const id = r.id ?? r.activityId
  if (r.kind !== WEBHOOK_THREAD_CHANGE_KIND || r.schemaVersion !== 1 || r.threadId === r.parentChannelId || r.action !== "edit" && r.action !== "delete"
    || typeof id !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(id) || !digest(r.planDigest) || !digest(r.requestDigest)
    || typeof r.operationKeyHash !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(r.operationKeyHash)
    || typeof r.timestamp !== "string" || r.timestamp.length !== 24 || !Number.isFinite(Date.parse(r.timestamp)) || new Date(r.timestamp).toISOString() !== r.timestamp
    || !["pending", "completed", "uncertain", "failed"].includes(r.status as string) || r.verification !== (r.status === "completed" ? "match" : null)
    || (r.status === "uncertain" ? !["mutation-unproven", "record-unavailable", "ownership-lost"].includes(r.error as string)
      : r.status === "failed" ? !["precondition", "refused", "record-unavailable", "ownership-lost"].includes(r.error as string) : r.error !== null)) return invalid()
  return r
}
export function captureWebhookThreadChangeReceipt(value: unknown): WebhookThreadChangeReceipt {
  const r = row(value, RECEIPT_KEYS)
  if (r.resourceId !== r.messageId) return invalid()
  if (r.status === "completed" ? !digest(r.effectDigest) || !digest(r.receiptProof) : r.effectDigest !== null || r.receiptProof !== null) return invalid()
  return r as unknown as WebhookThreadChangeReceipt
}
export function sameWebhookThreadChangeReceipt(a: WebhookThreadChangeReceipt, b: WebhookThreadChangeReceipt): boolean { return RECEIPT_KEYS.every(key => a[key] === b[key]) }
export function assertWebhookThreadChangeAdvance(from: WebhookThreadChangeReceipt, to: WebhookThreadChangeReceipt): void {
  if (from.status !== "pending" || [...IDENTITY, "resourceId", "activityId" as const].some(key => Reflect.get(from, key) !== Reflect.get(to, key))) return invalid()
  if (to.status === "pending") return invalid()
}
export function parseWebhookThreadChangeActivity(value: unknown): WebhookThreadChangeActivity | undefined {
  try { return row(value, [...IDENTITY, ...OUTCOME, "id"]) as unknown as WebhookThreadChangeActivity } catch { return undefined }
}
export function webhookThreadChangeActivity(receipt: WebhookThreadChangeReceipt): WebhookThreadChangeActivity {
  const { activityId: id, resourceId: _resource, effectDigest: _effect, receiptProof: _proof, ...common } = receipt
  return { ...common, id }
}
export function webhookThreadChangeTargets(r: Pick<WebhookThreadChangeReceipt, "webhookId" | "parentChannelId" | "guildId" | "threadId" | "messageId" | "botId">): WriteCoordinationTarget[] {
  return [{ kind: "webhook", id: r.webhookId }, { kind: "channel", id: r.parentChannelId }, { kind: "member", id: r.botId },
    { kind: "channel", id: r.threadId }, { kind: "message", id: r.messageId },
    ...(["roles", "webhooks", "channels"] as const).map(collection => ({ kind: "guild-collection" as const, guildId: r.guildId, collection }))]
}
