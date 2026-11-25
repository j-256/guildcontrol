import { CONTENT_FREE_IDENTIFIER_PATTERN } from "./constants.js"
import { OperationStoreError } from "./errors.js"
import { REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import { captureWebhookThreadValue, webhookThreadId } from "./webhook-thread-publication.js"
import type { WriteCoordinationTarget } from "./write-coordination.js"

export const WEBHOOK_THREAD_KIND = "webhook-thread-publication"
export type WebhookThreadFailureCode = "precondition" | "refused" | "mutation-unproven" | "record-unavailable" | "ownership-lost"
interface WebhookThreadRecord {
  schemaVersion: 1
  kind: typeof WEBHOOK_THREAD_KIND
  applicationId: string
  botId: string
  guildId: string
  parentChannelId: string
  webhookId: string
  existingThreadId: string | null
  operationKeyHash: string
  requestDigest: string
  planDigest: string
  timestamp: string
  status: "pending" | "completed" | "uncertain" | "failed"
  verification: "match" | null
  error: WebhookThreadFailureCode | null
}
export interface WebhookThreadActivity extends WebhookThreadRecord { id: string }
export interface WebhookThreadPublicationReceipt extends WebhookThreadRecord {
  activityId: string
  resourceId: string
  threadId: string | null
  messageId: string | null
  responseDigest: string | null
  checkpointProof: string | null
  effectDigest: string | null
  receiptProof: string | null
}
const IDENTITY = ["schemaVersion", "kind", "applicationId", "botId", "guildId", "parentChannelId", "webhookId", "existingThreadId", "operationKeyHash", "requestDigest", "planDigest", "timestamp"] as const
const OUTCOME = ["status", "verification", "error"] as const
const CHECKPOINT = ["threadId", "messageId", "responseDigest", "checkpointProof"] as const
const RECEIPT_KEYS = [...IDENTITY, ...OUTCOME, ...CHECKPOINT, "activityId", "resourceId", "effectDigest", "receiptProof"] as const
function invalid(): never { throw new OperationStoreError("Invalid webhook thread publication record") }
function digest(v: unknown): boolean { return typeof v === "string" && REVIEWED_PLAN_DIGEST_PATTERN.test(v) }
function row(value: unknown, keys: readonly string[]) {
  const r = captureWebhookThreadValue(value) as Record<string, unknown>
  if (!r || typeof r !== "object" || Array.isArray(r) || Object.keys(r).length !== keys.length || keys.some(k => !Object.hasOwn(r, k))) return invalid()
  for (const key of ["applicationId", "botId", "guildId", "parentChannelId", "webhookId"]) webhookThreadId(r[key])
  if (r.existingThreadId !== null) webhookThreadId(r.existingThreadId)
  const id = r.id ?? r.activityId
  if (r.kind !== WEBHOOK_THREAD_KIND || r.schemaVersion !== 1 || r.existingThreadId === r.parentChannelId
    || typeof id !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(id) || !digest(r.planDigest) || !digest(r.requestDigest)
    || typeof r.operationKeyHash !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(r.operationKeyHash)
    || typeof r.timestamp !== "string" || r.timestamp.length !== 24 || !Number.isFinite(Date.parse(r.timestamp)) || new Date(r.timestamp).toISOString() !== r.timestamp
    || !["pending", "completed", "uncertain", "failed"].includes(r.status as string) || r.verification !== (r.status === "completed" ? "match" : null)
    || (r.status === "uncertain" ? !["mutation-unproven", "record-unavailable", "ownership-lost"].includes(r.error as string)
      : r.status === "failed" ? !["precondition", "refused", "record-unavailable", "ownership-lost"].includes(r.error as string) : r.error !== null)) return invalid()
  return r
}
export function captureWebhookThreadReceipt(value: unknown): WebhookThreadPublicationReceipt {
  const r = row(value, RECEIPT_KEYS)
  if (r.resourceId !== r.webhookId) return invalid()
  if (r.threadId === null) {
    if (CHECKPOINT.some(key => r[key] !== null) || r.status === "completed") return invalid()
  } else {
    webhookThreadId(r.threadId)
    webhookThreadId(r.messageId)
    if (r.threadId === r.parentChannelId || r.existingThreadId !== null && r.existingThreadId !== r.threadId || !digest(r.responseDigest) || !digest(r.checkpointProof)) return invalid()
  }
  if (r.status === "completed" ? !digest(r.effectDigest) || !digest(r.receiptProof) : r.effectDigest !== null || r.receiptProof !== null) return invalid()
  return r as unknown as WebhookThreadPublicationReceipt
}
export function sameWebhookThreadReceipt(a: WebhookThreadPublicationReceipt, b: WebhookThreadPublicationReceipt): boolean { return RECEIPT_KEYS.every(key => a[key] === b[key]) }
export function assertWebhookThreadAdvance(from: WebhookThreadPublicationReceipt, to: WebhookThreadPublicationReceipt): void {
  if (from.status !== "pending" || [...IDENTITY, "resourceId", "activityId" as const].some(key => Reflect.get(from, key) !== Reflect.get(to, key))) return invalid()
  if (to.status === "pending") {
    if (from.threadId !== null || to.threadId === null) return invalid()
  } else if (CHECKPOINT.some(key => from[key] !== to[key])) return invalid()
}
export function parseWebhookThreadActivity(value: unknown): WebhookThreadActivity | undefined {
  try { return row(value, [...IDENTITY, ...OUTCOME, "id"]) as unknown as WebhookThreadActivity } catch { return undefined }
}
export function webhookThreadActivity(receipt: WebhookThreadPublicationReceipt): WebhookThreadActivity {
  const { activityId: id, resourceId: _resource, messageId: _message, threadId: _thread, responseDigest: _response, checkpointProof: _checkpoint, effectDigest: _effect, receiptProof: _proof, ...common } = receipt
  return { ...common, id }
}
export function webhookThreadTargets(r: Pick<WebhookThreadPublicationReceipt, "webhookId" | "parentChannelId" | "guildId" | "existingThreadId" | "botId">): WriteCoordinationTarget[] {
  return [{ kind: "webhook", id: r.webhookId }, { kind: "channel", id: r.parentChannelId }, { kind: "member", id: r.botId },
    ...(r.existingThreadId === null ? [] : [{ kind: "channel" as const, id: r.existingThreadId }]),
    ...(["roles", "webhooks", "channels"] as const).map(collection => ({ kind: "guild-collection" as const, guildId: r.guildId, collection }))]
}
