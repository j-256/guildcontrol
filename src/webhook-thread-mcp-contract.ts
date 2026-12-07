import type { ZodType } from "zod"
import { z } from "./lazy-z.js"
import { CONNECTOR_LIMITS, CONTENT_FREE_IDENTIFIER_PATTERN, DISCORD_LIMITS, IDEMPOTENCY_KEY_PATTERN } from "./constants.js"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"
import { stableString } from "./normalize.js"
import { REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import { captureWebhookThreadValue, normalizeWebhookThreadPublicationRequest, normalizeWebhookThreadMessageLookupRequest, webhookThreadId, type WebhookThreadPublicationRequest, type WebhookThreadMessageLookupRequest } from "./webhook-thread-publication.js"
import { webhookThreadPublicationReviewProof, webhookThreadPublicationWarnings, type WebhookThreadMessageAuditResult, type WebhookThreadPublicationPlan, type WebhookThreadPublicationResult, type WebhookThreadPublicationFailureResult, type WebhookThreadPublicationVerificationResult } from "./webhook-thread-publication-service.js"

export const WEBHOOK_THREAD_MCP_INVALID = "Webhook thread publication input or evidence is invalid or unavailable"
export const WEBHOOK_THREAD_MCP_ACTION = "webhook-thread-publication.v1"
export const WEBHOOK_THREAD_MCP_CONFIRMATION_KEY = "confirm_webhook_thread_publication"
const LIMITS = Object.freeze({ reviewReasonCharacters: 512, warnings: 16, warningCharacters: 2048, timestampCharacters: 128 })
const invalid = (): never => { throw new RangeError(WEBHOOK_THREAD_MCP_INVALID) }
const id = z.string().regex(/^[1-9][0-9]{0,19}$/u).refine(value => { try { webhookThreadId(value); return true } catch { return false } }, { message: WEBHOOK_THREAD_MCP_INVALID })
const digest = z.string().regex(REVIEWED_PLAN_DIGEST_PATTERN)
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/u)
const activity = z.string().regex(CONTENT_FREE_IDENTIFIER_PATTERN)
const scalar = /^[^\uD800-\uDFFF]*$/u
function boundedText(maximum: number) {
  return z.string().min(1).regex(scalar).refine(value => [...value].length <= maximum && value.trim() === value && !/[\u0000-\u001f\u007f]/u.test(value), { message: WEBHOOK_THREAD_MCP_INVALID }).meta({ maxLength: maximum })
}
const content = z.string().max(DISCORD_LIMITS.messageContentCharacters).regex(scalar).describe("Plaintext within the UTF-16 code-unit budget; nonblank content, controls and notification semantics are validated at runtime")
function ids(maximum: number) {
  return z.array(id).max(maximum).refine(values => new Set(values).size === values.length, { message: WEBHOOK_THREAD_MCP_INVALID }).meta({ uniqueItems: true })
}
const target = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("existing-thread"),
    threadId: id.describe("Exact existing thread ID under the selected parent."),
    acknowledgeThreadReopening: z.boolean().describe("Set true to permit reopening an eligible archived thread."),
  }),
  z.strictObject({
    kind: z.literal("new-post"),
    name: boundedText(DISCORD_LIMITS.channelNameCharacters).describe("Title for the new forum or media post."),
    appliedTagIds: ids(DISCORD_LIMITS.forumAppliedTags).describe("Existing tags to apply in the selected forum or media channel."),
    acknowledgePostCreation: z.literal(true).describe("Acknowledge that publication creates a new post."),
  }),
]).describe("Select an existing thread or supply the fields for a new forum or media post.")
const route = { guildId: id, parentChannelId: id, webhookId: id }
const identity = { schemaVersion: z.literal(1), applicationId: id, botId: id, ...route }
const inputRoute = {
  guildId: id.describe("Exact Discord server ID in scope for this operation."),
  parentChannelId: id.describe("Exact direct channel that owns the stored webhook and contains or will contain the thread."),
  webhookId: id.describe("Exact ID of the webhook with a stored private credential."),
}
const fields = {
  ...inputRoute,
  target,
  acknowledgeWebhookPublication: z.literal(true).describe("Acknowledge that the webhook will publish to the selected thread or post after approval."),
  content,
  notifyUserIds: ids(CONNECTOR_LIMITS.interactionNotificationUsers).describe("Exact user IDs allowed to receive mentioned notifications from this publication. Use an empty list for none."),
  operationKey: z.string().min(CONNECTOR_LIMITS.idempotencyKeyMinimumCharacters)
    .max(CONNECTOR_LIMITS.idempotencyKeyCharacters).regex(IDEMPOTENCY_KEY_PATTERN)
    .describe("Unique publication key. Keep it unchanged through planning, execution, and receipt verification."),
  reviewReason: boundedText(LIMITS.reviewReasonCharacters).describe("Short reason for review. Keep it unchanged when reusing the reviewed request."),
}
function authored(value: unknown): WebhookThreadPublicationRequest {
  const owned = captureWebhookThreadValue(value)
  if (!owned || typeof owned !== "object" || Array.isArray(owned)) return invalid()
  const { planDigest: _digest, ...request } = owned as Record<string, unknown>
  const { operationKeyHash: _hash, ...normalized } = normalizeWebhookThreadPublicationRequest(request as unknown as WebhookThreadPublicationRequest)
  return normalized
}
function requestCheck(value: unknown, context: z.RefinementCtx) {
  try { authored(value) } catch { context.addIssue({ code: "custom", message: WEBHOOK_THREAD_MCP_INVALID }) }
}
export const webhookThreadLookupInputSchema = z.strictObject({
  ...inputRoute,
  threadId: id.describe("Exact Discord thread ID as a decimal string."),
  messageId: id.describe("Exact Discord message ID as a decimal string in the selected thread."),
}).superRefine((value, context) => {
  try { normalizeWebhookThreadMessageLookupRequest(value) } catch { context.addIssue({ code: "custom", message: WEBHOOK_THREAD_MCP_INVALID }) }
})
export const webhookThreadPlanInputSchema = z.strictObject(fields).superRefine(requestCheck)
export const webhookThreadExecuteInputSchema = z.strictObject({ ...fields, planDigest: digest.optional().describe("Digest returned by this operation's planner. Reuse it with the unchanged request when executing a previously reviewed plan.") }).superRefine(requestCheck)
export function privateWebhookThreadInput<Schema extends ZodType>(schema: Schema, invalidMessage = WEBHOOK_THREAD_MCP_INVALID): Pick<Schema, "~standard"> {
  return { "~standard": { ...schema["~standard"], validate(input: unknown) {
    try { const result = schema.safeParse(captureWebhookThreadValue(input)); if (result.success) return { value: result.data } } catch {}
    return { issues: [{ message: invalidMessage }] }
  } } }
}
export const webhookThreadRequestFromMcp = authored
const timestamp = z.string().max(LIMITS.timestampCharacters).refine(isExplicitOffsetIso8601Timestamp, { message: WEBHOOK_THREAD_MCP_INVALID })
const warnings = z.array(z.string().max(LIMITS.warningCharacters)).max(LIMITS.warnings)
const permission = z.enum(["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES", "SEND_MESSAGES_IN_THREADS", "MANAGE_THREADS"])
const permissions = z.array(permission).min(3).max(4).refine(values => new Set(values).size === values.length).meta({ uniqueItems: true })
export const webhookThreadAuditResultSchema = z.strictObject({ ...identity, status: z.literal("ok"), threadId: id, messageId: id, content, notifyUserIds: ids(CONNECTOR_LIMITS.interactionNotificationUsers), timestamp })
export const webhookThreadPlanResultSchema = z.strictObject({ ...identity, status: z.literal("planned"), operationKeyHash: hash, requestDigest: digest, digest, reviewProof: digest,
  content, notifyUserIds: ids(CONNECTOR_LIMITS.interactionNotificationUsers), reviewReason: boundedText(LIMITS.reviewReasonCharacters), target, acknowledgeWebhookPublication: z.literal(true),
  parentType: z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(16)]), archived: z.boolean().nullable(), locked: z.boolean().nullable(), requiredPermissions: permissions, warnings })
const execution = { ...identity, operationKeyHash: hash, planDigest: digest }
export const webhookThreadSuccessResultSchema = z.strictObject({ ...execution, status: z.literal("completed"), verification: z.literal("match"), activityId: activity, threadId: id, messageId: id })
export const webhookThreadVerificationResultSchema = z.strictObject({ ...identity, status: z.enum(["match", "drift", "unproven"]) })
const yes = z.literal(true), no = z.literal(false)
const before = { mutationAttempted: no, responseMatched: no, responseCheckpointed: no, readbackMatched: no }
const attempted = { mutationAttempted: yes, responseMatched: z.boolean(), responseCheckpointed: z.boolean(), readbackMatched: no }
const readback = { mutationAttempted: yes, responseMatched: yes, responseCheckpointed: yes, readbackMatched: yes }
const noRecord = { terminalRecorded: no, auditRecorded: no }
const recorded = { terminalRecorded: yes, auditRecorded: yes }
const incompleteRecord = { terminalRecorded: no, auditRecorded: z.boolean() }
const owned = { ...execution, activityId: activity }
const recording = { ...owned, status: z.literal("record-failed"), error: z.enum(["record-unavailable", "ownership-lost"]) }
const implications = [["responseMatched", "mutationAttempted"], ["responseCheckpointed", "responseMatched"], ["readbackMatched", "responseCheckpointed"], ["terminalRecorded", "auditRecorded"]] as const
export const webhookThreadFailureResultSchema = z.union([
  z.strictObject({ ...owned, status: z.literal("failed"), error: z.literal("precondition"), ...before, ...recorded }),
  z.strictObject({ ...owned, status: z.literal("failed"), error: z.literal("ownership-lost"), ...before, ...noRecord }),
  z.strictObject({ ...owned, status: z.literal("failed"), error: z.literal("refused"), ...before, mutationAttempted: yes, ...recorded }),
  z.strictObject({ ...owned, status: z.literal("uncertain"), error: z.literal("mutation-unproven"), ...attempted, ...recorded }),
  z.strictObject({ ...owned, status: z.literal("uncertain"), error: z.literal("ownership-lost"), ...attempted, ...noRecord }),
  z.strictObject({ ...recording, activityId: z.null(), ...before, ...noRecord }),
  z.strictObject({ ...recording, ...before, ...incompleteRecord }),
  z.strictObject({ ...recording, ...before, ...recorded }),
  z.strictObject({ ...recording, ...attempted, ...incompleteRecord }),
  z.strictObject({ ...recording, error: z.literal("ownership-lost"), ...attempted, ...recorded }),
  z.strictObject({ ...recording, error: z.literal("record-unavailable"), ...readback, ...noRecord }),
  z.strictObject({ ...recording, ...readback, auditRecorded: yes, terminalRecorded: z.boolean() }),
]).superRefine((value, context) => {
  if (implications.some(([when, required]) => value[when] && !value[required])) context.addIssue({ code: "custom", message: WEBHOOK_THREAD_MCP_INVALID })
}).meta({ allOf: implications.map(([when, required]) => ({ if: { properties: { [when]: { const: true } } }, then: { properties: { [required]: { const: true } } } })) })
export const webhookThreadStateSchema = z.strictObject({ action: z.literal(WEBHOOK_THREAD_MCP_ACTION), guildId: id, requestDigest: digest, planDigest: digest })
export const webhookThreadConfirmationResultSchema = z.strictObject({ ...execution, status: z.enum(["confirmation-invalid", "confirmation-declined", "plan-changed"]), reason: z.string().max(LIMITS.warningCharacters) })
export const webhookThreadPrivateErrorSchema = z.strictObject({ schemaVersion: z.literal(1), status: z.literal("webhook-thread-publication-unavailable"), error: z.strictObject({ name: z.literal("WebhookThreadPublicationError"), message: z.literal(WEBHOOK_THREAD_MCP_INVALID) }) })
export const webhookThreadAuditOutputSchema = z.union([webhookThreadAuditResultSchema, webhookThreadPrivateErrorSchema]).meta({ type: "object" })
export const webhookThreadPlanOutputSchema = z.union([webhookThreadPlanResultSchema, webhookThreadPrivateErrorSchema]).meta({ type: "object" })
export const webhookThreadVerifyOutputSchema = z.union([webhookThreadVerificationResultSchema, webhookThreadPrivateErrorSchema]).meta({ type: "object" })
export const webhookThreadExecuteOutputSchema = z.union([webhookThreadSuccessResultSchema, webhookThreadFailureResultSchema, webhookThreadConfirmationResultSchema, webhookThreadPrivateErrorSchema]).meta({ type: "object" })
export type WebhookThreadMcpPins = Readonly<{ applicationId: string | undefined; botId: string | undefined }>
function parse<Schema extends ZodType>(schema: Schema, value: unknown): z.infer<Schema> {
  try { const result = schema.safeParse(captureWebhookThreadValue(value)); if (result.success) return result.data } catch {}
  return invalid()
}
function bound(value: { applicationId: string; botId: string; guildId: string; parentChannelId: string; webhookId: string }, request: { guildId: string; parentChannelId: string; webhookId: string }, pins: WebhookThreadMcpPins) {
  if (value.applicationId !== pins.applicationId || value.botId !== pins.botId || value.guildId !== request.guildId || value.parentChannelId !== request.parentChannelId || value.webhookId !== request.webhookId) invalid()
}
export function parseWebhookThreadAudit(value: unknown, lookup: WebhookThreadMessageLookupRequest, pins: WebhookThreadMcpPins): WebhookThreadMessageAuditResult {
  const result = parse(webhookThreadAuditResultSchema, value), request = normalizeWebhookThreadMessageLookupRequest(lookup)
  bound(result, request, pins)
  if (result.threadId !== request.threadId || result.messageId !== request.messageId) invalid()
  return result
}
export function parseWebhookThreadPlan(value: unknown, authored: WebhookThreadPublicationRequest, pins: WebhookThreadMcpPins, requestDigest: string, verificationKey: Uint8Array): WebhookThreadPublicationPlan {
  const result = parse(webhookThreadPlanResultSchema, value), request = normalizeWebhookThreadPublicationRequest(authored)
  bound(result, request, pins)
  const { reviewProof, ...display } = result
  if (result.operationKeyHash !== request.operationKeyHash || result.requestDigest !== requestDigest || result.content !== request.content || result.reviewReason !== request.reviewReason
    || stableString(result.notifyUserIds) !== stableString(request.notifyUserIds) || stableString(result.target) !== stableString(request.target)
    || stableString(result.warnings) !== stableString(webhookThreadPublicationWarnings(request.target.kind))) invalid()
  if (request.target.kind === "new-post") {
    if (![15, 16].includes(result.parentType) || result.archived !== null || result.locked !== null) invalid()
    if (![stableString(["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES"]), stableString(["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES", "MANAGE_THREADS"])].includes(stableString(result.requiredPermissions))) invalid()
  } else {
    if (result.archived === null || result.locked === null || result.archived && !request.target.acknowledgeThreadReopening) invalid()
    const expected = ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES_IN_THREADS", ...(result.locked ? ["MANAGE_THREADS"] : [])]
    if (stableString(result.requiredPermissions) !== stableString(expected)) invalid()
  }
  const reviewed = { ...display, target: request.target }
  if (reviewProof !== webhookThreadPublicationReviewProof(verificationKey, reviewed)) invalid()
  return { ...reviewed, reviewProof }
}
export function parseWebhookThreadSuccess(value: unknown, authored: WebhookThreadPublicationRequest, pins: WebhookThreadMcpPins, planDigest: string): WebhookThreadPublicationResult {
  const result = parse(webhookThreadSuccessResultSchema, value), request = normalizeWebhookThreadPublicationRequest(authored)
  bound(result, request, pins)
  if (result.operationKeyHash !== request.operationKeyHash || result.planDigest !== planDigest || request.target.kind === "existing-thread" && result.threadId !== request.target.threadId) invalid()
  return result
}
export function parseWebhookThreadVerification(value: unknown, authored: WebhookThreadPublicationRequest, pins: WebhookThreadMcpPins): WebhookThreadPublicationVerificationResult {
  const result = parse(webhookThreadVerificationResultSchema, value)
  bound(result, normalizeWebhookThreadPublicationRequest(authored), pins)
  return result
}
export function parseWebhookThreadFailure(value: unknown, authored: WebhookThreadPublicationRequest, pins: WebhookThreadMcpPins, planDigest: string): WebhookThreadPublicationFailureResult {
  const result = parse(webhookThreadFailureResultSchema, value), request = normalizeWebhookThreadPublicationRequest(authored)
  bound(result, request, pins)
  if (result.operationKeyHash !== request.operationKeyHash || result.planDigest !== planDigest) invalid()
  return result
}

export const webhookThreadMcpPrimitives = Object.freeze({ id, digest, hash, activity, content, ids, boundedText, timestamp })
