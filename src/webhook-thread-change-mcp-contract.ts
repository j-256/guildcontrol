import type { ZodType } from "zod"
import { z } from "./lazy-z.js"
import { CONNECTOR_LIMITS, IDEMPOTENCY_KEY_PATTERN } from "./constants.js"
import { stableString } from "./normalize.js"
import { captureWebhookThreadValue, normalizeWebhookThreadMessageLookupRequest, type WebhookThreadMessageLookupRequest } from "./webhook-thread-publication.js"
import { normalizeWebhookThreadMessageChangeRequest, type WebhookThreadMessageChangeRequest } from "./webhook-thread-message-change.js"
import { webhookThreadMessageChangeReviewProof, webhookThreadMessageChangeWarnings, type WebhookThreadExistingMessageAuditResult, type WebhookThreadMessageChangePlan, type WebhookThreadMessageChangeResult, type WebhookThreadMessageChangeFailureResult, type WebhookThreadMessageChangeVerificationResult } from "./webhook-thread-message-change-service.js"
import { webhookThreadMcpPrimitives, webhookThreadFailureResultSchema, webhookThreadPrivateErrorSchema, webhookThreadLookupInputSchema, privateWebhookThreadInput, type WebhookThreadMcpPins } from "./webhook-thread-mcp-contract.js"

export const WEBHOOK_THREAD_CHANGE_MCP_INVALID = "Webhook thread message input or evidence is invalid or unavailable"
export const WEBHOOK_THREAD_CHANGE_MCP_ACTION = "webhook-thread-message-change.v1"
export const WEBHOOK_THREAD_CHANGE_MCP_CONFIRMATION_KEY = "confirm_webhook_thread_message_change"
const LIMITS = Object.freeze({ reviewReason: 512, warnings: 16, warningCharacters: 2048 })
const invalid = (): never => { throw new RangeError(WEBHOOK_THREAD_CHANGE_MCP_INVALID) }
const { id, digest, hash, activity, content, ids, boundedText, timestamp } = webhookThreadMcpPrimitives
const action = z.enum(["edit", "delete"])
const route = { guildId: id.describe("Exact Discord server ID as a decimal string. The guild must be in scope for this operation."), parentChannelId: id.describe("Exact Discord ID of the direct parent channel."), webhookId: id.describe("Exact Discord webhook ID as a decimal string."), threadId: id.describe("Exact Discord thread ID as a decimal string."), messageId: id.describe("Exact Discord message ID as a decimal string in the selected channel or thread.") }
const identity = { schemaVersion: z.literal(1), applicationId: id, botId: id, ...route }
const common = { ...route, operationKey: z.string().min(CONNECTOR_LIMITS.idempotencyKeyMinimumCharacters).max(CONNECTOR_LIMITS.idempotencyKeyCharacters).regex(IDEMPOTENCY_KEY_PATTERN).describe("Unique key for this operation. Retain it unchanged across planning, execution, and any supported verification."), reviewReason: boundedText(LIMITS.reviewReason).describe("Short reason for review. Keep it unchanged when reusing the reviewed request."), acknowledgeWebhookMessageChange: z.literal(true).describe("Acknowledge the requested visible-state change to the existing webhook message."), acknowledgeLimitedVisibleEvidence: z.literal(true).describe("Acknowledge that Discord can hide suppressed embed data and verification covers the visible state.") }
const edit = { action: z.literal("edit"), content, notifyUserIds: ids(CONNECTOR_LIMITS.interactionNotificationUsers).describe("Exact IDs allowed to notify through explicit user mentions. Omit or use an empty list where allowed to suppress those mentions."), suppressEmbeds: z.literal(true).describe("Keep visible link embeds suppressed on the edited plaintext message.") }
const deletion = { action: z.literal("delete"), acknowledgeIrreversibleDeletion: z.literal(true).describe("Acknowledge that the exact webhook message will be permanently removed after approval.") }
function authored(value: unknown): WebhookThreadMessageChangeRequest {
  const owned = captureWebhookThreadValue(value)
  if (!owned || typeof owned !== "object" || Array.isArray(owned)) return invalid()
  const { planDigest: _digest, ...request } = owned as Record<string, unknown>
  const { operationKeyHash: _hash, ...normalized } = normalizeWebhookThreadMessageChangeRequest(request as unknown as WebhookThreadMessageChangeRequest)
  return normalized
}
function requestCheck(value: unknown, context: z.RefinementCtx) {
  try { authored(value) } catch { context.addIssue({ code: "custom", message: WEBHOOK_THREAD_CHANGE_MCP_INVALID }) }
}
export const webhookThreadChangePlanInputSchema = z.discriminatedUnion("action", [z.strictObject({ ...common, ...edit }), z.strictObject({ ...common, ...deletion })]).superRefine(requestCheck)
export const webhookThreadChangeExecuteInputSchema = z.discriminatedUnion("action", [z.strictObject({ ...common, ...edit, planDigest: digest.optional().describe("Digest returned by this operation's planner. Reuse it with the unchanged request when executing a previously reviewed plan.") }), z.strictObject({ ...common, ...deletion, planDigest: digest.optional().describe("Digest returned by this operation's planner. Reuse it with the unchanged request when executing a previously reviewed plan.") })]).superRefine(requestCheck)
export function privateWebhookThreadChangeInput<Schema extends ZodType>(schema: Schema) { return privateWebhookThreadInput(schema, WEBHOOK_THREAD_CHANGE_MCP_INVALID) }
export const webhookThreadChangeRequestFromMcp = authored
export const webhookThreadExistingLookupInputSchema = webhookThreadLookupInputSchema
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const view = { content, notifyUserIds: ids(CONNECTOR_LIMITS.interactionNotificationUsers), timestamp, editedTimestamp: timestamp.nullable(), pinned: z.boolean(), suppressEmbeds: z.boolean(), attachmentCount: count, embedCount: count, componentCount: count, stickerCount: count, snapshotCount: count, hasPoll: z.boolean() }
const after = z.strictObject({ content, notifyUserIds: ids(CONNECTOR_LIMITS.interactionNotificationUsers), suppressEmbeds: z.literal(true) })
export const webhookThreadExistingAuditResultSchema = z.strictObject({ ...identity, ...view, status: z.literal("ok") })
const permissions = z.array(z.enum(["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES_IN_THREADS", "MANAGE_MESSAGES", "MANAGE_THREADS"])).min(3).max(4).refine(values => new Set(values).size === values.length).meta({ uniqueItems: true })
const planCommon = { ...identity, status: z.literal("planned"), operationKeyHash: hash, requestDigest: digest, digest, reviewProof: digest, reviewReason: boundedText(LIMITS.reviewReason), acknowledgeWebhookMessageChange: z.literal(true), acknowledgeLimitedVisibleEvidence: z.literal(true), before: z.strictObject(view), locked: z.boolean(), requiredPermissions: permissions, warnings: z.array(z.string().max(LIMITS.warningCharacters)).max(LIMITS.warnings) }
export const webhookThreadChangePlanResultSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...planCommon, action: z.literal("edit"), after, acknowledgeIrreversibleDeletion: z.literal(false), noOp: z.boolean(), parentType: z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(16)]), archived: z.literal(false) }),
  z.strictObject({ ...planCommon, action: z.literal("delete"), after: z.null(), acknowledgeIrreversibleDeletion: z.literal(true), noOp: z.literal(false), parentType: z.union([z.literal(0), z.literal(5)]), archived: z.boolean() }),
])
const execution = { ...identity, action, operationKeyHash: hash, planDigest: digest }
export const webhookThreadChangeSuccessResultSchema = z.union([
  z.strictObject({ ...execution, status: z.literal("completed"), verification: z.literal("match"), activityId: activity }),
  z.strictObject({ ...execution, action: z.literal("edit"), status: z.literal("no-op"), verification: z.literal("match"), activityId: z.null() }),
])
const implications = [["responseMatched", "mutationAttempted"], ["readbackMatched", "responseMatched"], ["terminalRecorded", "auditRecorded"]] as const
const failureBranches = webhookThreadFailureResultSchema.options.map(schema => schema.omit({ responseCheckpointed: true }).extend({ threadId: id, messageId: id, action }))
const lostBeforeTerminalAudit = z.strictObject({ ...execution, activityId: activity, status: z.literal("record-failed"), error: z.literal("ownership-lost"),
  mutationAttempted: z.literal(true), responseMatched: z.literal(true), readbackMatched: z.literal(true), terminalRecorded: z.literal(false), auditRecorded: z.literal(false) })
export const webhookThreadChangeFailureResultSchema = z.union([...failureBranches, lostBeforeTerminalAudit]).superRefine((value, context) => {
  if (implications.some(([when, required]) => value[when] && !value[required])) context.addIssue({ code: "custom", message: WEBHOOK_THREAD_CHANGE_MCP_INVALID })
}).meta({ allOf: implications.map(([when, required]) => ({ if: { properties: { [when]: { const: true } } }, then: { properties: { [required]: { const: true } } } })) })
export const webhookThreadChangeVerificationResultSchema = z.strictObject({ ...identity, action, status: z.enum(["match", "drift", "unproven"]) })
export const webhookThreadChangeStateSchema = z.strictObject({ action: z.literal(WEBHOOK_THREAD_CHANGE_MCP_ACTION), guildId: id, requestDigest: digest, planDigest: digest })
const confirmation = z.strictObject({ ...execution, status: z.enum(["confirmation-invalid", "confirmation-declined", "plan-changed"]), reason: z.string().max(LIMITS.warningCharacters) })
export const webhookThreadChangePrivateErrorSchema = z.strictObject({ schemaVersion: z.literal(1), status: z.literal("webhook-thread-message-change-unavailable"), error: z.strictObject({ name: z.literal("WebhookThreadMessageChangeError"), message: z.literal(WEBHOOK_THREAD_CHANGE_MCP_INVALID) }) })
export const webhookThreadExistingAuditOutputSchema = z.union([webhookThreadExistingAuditResultSchema, webhookThreadPrivateErrorSchema]).meta({ type: "object" })
export const webhookThreadChangePlanOutputSchema = z.union([webhookThreadChangePlanResultSchema, webhookThreadChangePrivateErrorSchema]).meta({ type: "object" })
export const webhookThreadChangeExecuteOutputSchema = z.union([webhookThreadChangeSuccessResultSchema, webhookThreadChangeFailureResultSchema, confirmation, webhookThreadChangePrivateErrorSchema]).meta({ type: "object" })
export const webhookThreadChangeVerifyOutputSchema = z.union([webhookThreadChangeVerificationResultSchema, webhookThreadChangePrivateErrorSchema]).meta({ type: "object" })
function parse<Schema extends ZodType>(schema: Schema, value: unknown): z.infer<Schema> {
  try { const result = schema.safeParse(captureWebhookThreadValue(value)); if (result.success) return result.data } catch {}
  return invalid()
}
function bound(value: { applicationId: string; botId: string; guildId: string; parentChannelId: string; webhookId: string; threadId: string; messageId: string }, request: WebhookThreadMessageLookupRequest, pins: WebhookThreadMcpPins) {
  if (value.applicationId !== pins.applicationId || value.botId !== pins.botId || ["guildId", "parentChannelId", "webhookId", "threadId", "messageId"].some(key => Reflect.get(value, key) !== Reflect.get(request, key))) invalid()
}
export function parseWebhookThreadExistingAudit(value: unknown, request: WebhookThreadMessageLookupRequest, pins: WebhookThreadMcpPins): WebhookThreadExistingMessageAuditResult {
  const result = parse(webhookThreadExistingAuditResultSchema, value); bound(result, normalizeWebhookThreadMessageLookupRequest(request), pins); return result
}
export function parseWebhookThreadChangePlan(value: unknown, authoredRequest: WebhookThreadMessageChangeRequest, pins: WebhookThreadMcpPins, requestDigest: string, key: Uint8Array): WebhookThreadMessageChangePlan {
  const result = parse(webhookThreadChangePlanResultSchema, value), request = normalizeWebhookThreadMessageChangeRequest(authoredRequest)
  bound(result, request, pins)
  if (result.action !== request.action || result.operationKeyHash !== request.operationKeyHash || result.requestDigest !== requestDigest || result.reviewReason !== request.reviewReason || stableString(result.warnings) !== stableString(webhookThreadMessageChangeWarnings(request.action))) invalid()
  const required = ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", request.action === "edit" ? "SEND_MESSAGES_IN_THREADS" : "MANAGE_MESSAGES", ...(result.locked ? ["MANAGE_THREADS"] : [])]
  if (stableString(result.requiredPermissions) !== stableString(required)) invalid()
  if (request.action === "edit") {
    const expected = { content: request.content, notifyUserIds: request.notifyUserIds, suppressEmbeds: true }
    if (stableString(result.after) !== stableString(expected)) invalid()
    const noOp = result.before.content === request.content && stableString(result.before.notifyUserIds) === stableString(request.notifyUserIds) && result.before.suppressEmbeds
    if (result.noOp !== noOp || result.before.attachmentCount || result.before.embedCount || result.before.componentCount || result.before.stickerCount || result.before.snapshotCount || result.before.hasPoll) invalid()
  }
  const { reviewProof, ...display } = result
  if (reviewProof !== webhookThreadMessageChangeReviewProof(key, display)) invalid()
  return result
}
export function parseWebhookThreadChangeSuccess(value: unknown, authoredRequest: WebhookThreadMessageChangeRequest, pins: WebhookThreadMcpPins, planDigest: string, noOp = false): WebhookThreadMessageChangeResult {
  const result = parse(webhookThreadChangeSuccessResultSchema, value), request = normalizeWebhookThreadMessageChangeRequest(authoredRequest)
  bound(result, request, pins)
  if (result.action !== request.action || result.operationKeyHash !== request.operationKeyHash || result.planDigest !== planDigest || (result.status === "no-op") !== noOp) invalid()
  return result
}
export function parseWebhookThreadChangeFailure(value: unknown, authoredRequest: WebhookThreadMessageChangeRequest, pins: WebhookThreadMcpPins, planDigest: string): WebhookThreadMessageChangeFailureResult {
  const result = parse(webhookThreadChangeFailureResultSchema, value), request = normalizeWebhookThreadMessageChangeRequest(authoredRequest)
  bound(result, request, pins)
  if (result.action !== request.action || result.operationKeyHash !== request.operationKeyHash || result.planDigest !== planDigest) invalid()
  return result
}
export function parseWebhookThreadChangeVerification(value: unknown, authoredRequest: WebhookThreadMessageChangeRequest, pins: WebhookThreadMcpPins): WebhookThreadMessageChangeVerificationResult {
  const result = parse(webhookThreadChangeVerificationResultSchema, value), request = normalizeWebhookThreadMessageChangeRequest(authoredRequest)
  bound(result, request, pins)
  if (result.action !== request.action) invalid()
  return result
}
