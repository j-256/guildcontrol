import type { ZodType } from "zod"
import { z } from "./lazy-z.js"
import { CONNECTOR_LIMITS, CONTENT_FREE_IDENTIFIER_PATTERN, DISCORD_LIMITS, IDEMPOTENCY_KEY_PATTERN } from "./constants.js"
import { captureDirectRichEmbedValue } from "./direct-rich-embed.js"
import { assertGuildFeatureId, normalizeGuildFeatureChangeRequest, type GuildFeatureChangeRequest } from "./guild-features.js"
import { GUILD_FEATURE_WARNINGS, guildFeatureWarnings, guildFeatureReviewProof } from "./guild-feature-service.js"
import type { GuildFeatureAuditResult, GuildFeatureChangePlan, GuildFeatureChangeResult, GuildFeatureFailureResult, GuildFeatureVerificationResult } from "./guild-feature-service.js"
import { REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import { stableString } from "./normalize.js"

export const GUILD_FEATURE_MCP_INVALID = "Discord guild feature input or evidence is invalid or unavailable"
export const GUILD_FEATURE_MCP_CONFIRMATION_KEY = "confirm_guild_feature_change"
export const GUILD_FEATURE_MCP_ACTION = "guild-feature-change"
const HASH = /^sha256:[a-f0-9]{64}$/u
const WARNING_CHARACTERS = 2048
const id = z.string().regex(/^[1-9][0-9]{0,19}$/u).refine(value => { try { assertGuildFeatureId(value); return true } catch { return false } }, { message: GUILD_FEATURE_MCP_INVALID })
const digest = z.string().regex(REVIEWED_PLAN_DIGEST_PATTERN)
const operationHash = z.string().regex(HASH)
const activityId = z.string().regex(CONTENT_FREE_IDENTIFIER_PATTERN)
const warnings = z.array(z.enum(GUILD_FEATURE_WARNINGS)).max(Object.keys(GUILD_FEATURE_WARNINGS).length)
const changes = z.strictObject({ communityEnabled: z.literal(false).optional(), discoveryEnabled: z.boolean().optional(), invitesDisabled: z.boolean().optional(), raidAlertsDisabled: z.boolean().optional() })
  .refine(value => Object.keys(value).length > 0, { message: GUILD_FEATURE_MCP_INVALID }).meta({ minProperties: 1 })
const ackRules = [
  ["communityEnabled", "acknowledgeCommunityDisablement", false],
  ["discoveryEnabled", "acknowledgePublicDiscovery", true],
  ["invitesDisabled", "acknowledgeInvitePauseChange", null],
  ["raidAlertsDisabled", "acknowledgeRaidAlertChange", null],
] as const
const acknowledgementSchema = ackRules.map(([field, acknowledgement, value]) => ({
  if: { properties: { changes: { required: [field], ...(value === null ? {} : { properties: { [field]: { const: value } } }) } } },
  then: { required: [acknowledgement] },
  else: { not: { required: [acknowledgement] } },
}))
const fields = {
  guildId: id.describe("Exact guild whose features were selected for review"),
  operationKey: z.string().min(CONNECTOR_LIMITS.idempotencyKeyMinimumCharacters).max(CONNECTOR_LIMITS.idempotencyKeyCharacters).regex(IDEMPOTENCY_KEY_PATTERN)
    .describe("Unique operation key. Keep it unchanged through planning, execution, and verification"),
  reviewReason: z.string().min(1).max(DISCORD_LIMITS.auditReasonEncodedCharacters).describe("Transient reason within the URL-encoded audit-header budget; encoded length and scalar Unicode are validated at runtime"),
  changes: changes.describe("Exact feature changes from the reviewed request. Omitted features are preserved"),
  acknowledgeGuildWideFeatureChange: z.literal(true).describe("Acknowledge the guild-wide effect of the selected feature changes"),
  acknowledgeCommunityDisablement: z.literal(true).optional().describe("Required when changes.communityEnabled is false"),
  acknowledgePublicDiscovery: z.literal(true).optional().describe("Required when changes.discoveryEnabled is true"),
  acknowledgeInvitePauseChange: z.literal(true).optional().describe("Required when changes.invitesDisabled is supplied"),
  acknowledgeRaidAlertChange: z.literal(true).optional().describe("Required when changes.raidAlertsDisabled is supplied"),
}
function validateRequest(value: unknown, context: z.RefinementCtx): void {
  try { normalizeGuildFeatureChangeRequest(value) } catch { context.addIssue({ code: "custom", message: GUILD_FEATURE_MCP_INVALID }) }
}
export const guildFeatureAuditInputSchema = z.strictObject({ guildId: id.describe("Exact Discord server ID as a decimal string. The guild must be in scope for this operation.") })
export const guildFeaturePlanInputSchema = z.strictObject(fields).superRefine(validateRequest).meta({ allOf: acknowledgementSchema })
export const guildFeatureExecuteInputSchema = z.strictObject({ ...fields, planDigest: digest.optional().describe("Digest returned by this operation's planner. Reuse it with the unchanged request when executing a previously reviewed plan.") })
  .superRefine((value, context) => { const { planDigest: _digest, ...request } = value; validateRequest(request, context) }).meta({ allOf: acknowledgementSchema })
export function privateGuildFeatureMcpInput<Schema extends ZodType>(schema: Schema): Pick<Schema, "~standard"> {
  return { "~standard": { ...schema["~standard"], validate(input: unknown) {
    try {
      const parsed = schema.safeParse(captureDirectRichEmbedValue(input))
      if (parsed.success) return { value: parsed.data }
    } catch {}
    return { issues: [{ message: GUILD_FEATURE_MCP_INVALID }] }
  } } }
}
const identity = { schemaVersion: z.literal(1), applicationId: id, botId: id, guildId: id }
const execution = { ...identity, operationKeyHash: operationHash, planDigest: digest, activityId: activityId.nullable() }
const state = z.strictObject({ communityEnabled: z.boolean(), discoveryEnabled: z.boolean(), invitesDisabled: z.boolean(), raidAlertsDisabled: z.boolean() })
const routing = z.strictObject({ rulesChannelId: id.nullable(), publicUpdatesChannelId: id.nullable(), safetyAlertsChannelId: id.nullable() })
const topology = z.strictObject({ digest: operationHash, modeledChannelCount: z.number().int().min(0).max(DISCORD_LIMITS.guildChannels), opaqueChannelCount: z.number().int().min(0).max(DISCORD_LIMITS.guildChannels) })
export const guildFeatureAuditResultSchema = z.strictObject({ ...identity, status: z.literal("ok"), current: state, featureCount: z.number().int().min(0).max(DISCORD_LIMITS.guildFeatures), preservationComplete: z.boolean(), administrator: z.boolean(), manageGuild: z.boolean(), warnings })
export const guildFeaturePlanResultSchema = z.strictObject({ ...identity, status: z.enum(["planned", "already-current"]), operationKeyHash: operationHash, requestDigest: digest, digest, reviewProof: digest,
  current: state, desired: state, changes, routingToClear: routing.nullable(), requiredPermission: z.enum(["ADMINISTRATOR", "MANAGE_GUILD"]), topology: topology.nullable(),
  featureCount: z.number().int().min(0).max(DISCORD_LIMITS.guildFeatures), writeRequired: z.boolean(), warnings })
export const guildFeatureSuccessResultSchema = z.union([
  z.strictObject({ ...execution, status: z.literal("completed"), activityId, verification: z.literal("match") }),
  z.strictObject({ ...execution, status: z.literal("already-current"), activityId: z.null(), verification: z.literal("not-required") }),
])
export const guildFeatureVerificationResultSchema = z.strictObject({ ...identity, status: z.enum(["match", "drift", "unproven"]) })
const yes = z.literal(true)
const no = z.literal(false)
const beforeDispatch = { mutationAttempted: no, responseMatched: no, readbackMatched: no }
const afterDispatch = { mutationAttempted: yes, responseMatched: z.boolean(), readbackMatched: no }
const afterReadback = { mutationAttempted: yes, responseMatched: yes, readbackMatched: yes }
const noRecord = { auditRecorded: no, terminalRecorded: no }
const recorded = { auditRecorded: yes, terminalRecorded: yes }
const incompleteRecord = { auditRecorded: z.boolean(), terminalRecorded: no }
const owned = { ...execution, activityId }
const recordingFailure = { ...owned, status: z.literal("record-failed"), error: z.enum(["ownership-lost", "record-unavailable"]) }
const failure = z.union([
  z.strictObject({ ...owned, status: z.literal("failed"), error: z.literal("precondition"), ...beforeDispatch, ...recorded }),
  z.strictObject({ ...owned, status: z.literal("failed"), error: z.literal("ownership-lost"), ...beforeDispatch, ...noRecord }),
  z.strictObject({ ...owned, status: z.literal("failed"), error: z.literal("refused"), ...beforeDispatch, mutationAttempted: yes, ...recorded }),
  z.strictObject({ ...owned, status: z.literal("uncertain"), error: z.literal("mutation-unproven"), ...afterDispatch, ...recorded }),
  z.strictObject({ ...owned, status: z.literal("uncertain"), error: z.literal("ownership-lost"), ...afterDispatch, ...noRecord }),
  z.strictObject({ ...recordingFailure, activityId: z.null(), ...beforeDispatch, ...noRecord }),
  z.strictObject({ ...recordingFailure, ...beforeDispatch, ...incompleteRecord }),
  z.strictObject({ ...recordingFailure, ...beforeDispatch, ...recorded }),
  z.strictObject({ ...recordingFailure, ...afterDispatch, ...incompleteRecord }),
  z.strictObject({ ...recordingFailure, error: z.literal("ownership-lost"), ...afterDispatch, ...recorded }),
  z.strictObject({ ...recordingFailure, error: z.literal("record-unavailable"), ...afterReadback, ...noRecord }),
  z.strictObject({ ...recordingFailure, ...afterReadback, auditRecorded: yes, terminalRecorded: z.boolean() }),
])
export const guildFeatureFailureResultSchema = failure
export const guildFeatureMcpStateSchema = z.strictObject({ action: z.literal(GUILD_FEATURE_MCP_ACTION), guildId: id, requestDigest: digest, planDigest: digest })
export const guildFeatureConfirmationOutcomeSchema = z.strictObject({ schemaVersion: z.literal(1), guildId: id, operationKeyHash: operationHash, planDigest: digest, status: z.enum(["confirmation-declined", "confirmation-invalid", "plan-changed"]), reason: z.string().max(WARNING_CHARACTERS) })
export const guildFeaturePrivateErrorSchema = z.strictObject({ schemaVersion: z.literal(1), status: z.literal("guild-feature-evidence-unavailable"), error: z.strictObject({ name: z.literal("GuildFeatureError"), message: z.literal(GUILD_FEATURE_MCP_INVALID) }) })
export const guildFeatureAuditOutputSchema = z.union([guildFeatureAuditResultSchema, guildFeaturePrivateErrorSchema]).meta({ type: "object" })
export const guildFeaturePlanOutputSchema = z.union([guildFeaturePlanResultSchema, guildFeaturePrivateErrorSchema]).meta({ type: "object" })
export const guildFeatureVerifyOutputSchema = z.union([guildFeatureVerificationResultSchema, guildFeaturePrivateErrorSchema]).meta({ type: "object" })
export const guildFeatureExecuteOutputSchema = z.union([guildFeatureSuccessResultSchema, failure, guildFeatureConfirmationOutcomeSchema, guildFeaturePrivateErrorSchema]).meta({ type: "object" })
export type GuildFeatureMcpPins = Readonly<{ applicationId: string | undefined; botId: string | undefined }>
function invalid(): never { throw new RangeError(GUILD_FEATURE_MCP_INVALID) }
function parsed<Schema extends ZodType>(schema: Schema, value: unknown): z.infer<Schema> {
  try { const result = schema.safeParse(captureDirectRichEmbedValue(value)); if (result.success) return result.data } catch {}
  return invalid()
}
function bound(value: { applicationId: string; botId: string; guildId: string }, guildId: string, pins: GuildFeatureMcpPins): void {
  if (value.guildId !== guildId || value.applicationId !== pins.applicationId || value.botId !== pins.botId) invalid()
}
export function parseGuildFeatureMcpAudit(value: unknown, guildId: string, pins: GuildFeatureMcpPins): GuildFeatureAuditResult {
  const result = parsed(guildFeatureAuditResultSchema, value)
  bound(result, guildId, pins)
  if (stableString(result.warnings) !== stableString(guildFeatureWarnings()) || result.featureCount < Object.values(result.current).filter(Boolean).length || result.administrator && !result.manageGuild) invalid()
  return result
}
export function parseGuildFeatureMcpPlan(value: unknown, authored: GuildFeatureChangeRequest, pins: GuildFeatureMcpPins, requestDigest: string, verificationKey: Uint8Array): GuildFeatureChangePlan {
  const result = parsed(guildFeaturePlanResultSchema, value), request = normalizeGuildFeatureChangeRequest(authored)
  bound(result, request.guildId, pins)
  const requiresTopology = request.changes.communityEnabled === false
  const desired = { ...result.current, ...request.changes }
  const changed = stableString(result.current) !== stableString(desired) || !!result.routingToClear && Object.values(result.routingToClear).some(value => value !== null)
  if (result.operationKeyHash !== request.operationKeyHash || result.requestDigest !== requestDigest || stableString(result.changes) !== stableString(request.changes)
    || stableString(result.desired) !== stableString(desired) || result.desired.discoveryEnabled && !result.desired.communityEnabled
    || result.writeRequired !== changed || result.status !== (changed ? "planned" : "already-current")
    || (result.topology !== null) !== requiresTopology || (result.routingToClear !== null) !== requiresTopology
    || result.requiredPermission !== (requiresTopology || Object.hasOwn(request.changes, "discoveryEnabled") ? "ADMINISTRATOR" : "MANAGE_GUILD")
    || result.featureCount < Object.values(result.current).filter(Boolean).length
    || result.topology && result.topology.modeledChannelCount + result.topology.opaqueChannelCount > DISCORD_LIMITS.guildChannels) invalid()
  const { reviewProof, ...display } = result
  const reviewed = { ...display, changes: request.changes }
  if (stableString(result.warnings) !== stableString(guildFeatureWarnings(request.changes))
    || reviewProof !== guildFeatureReviewProof(verificationKey, reviewed)) invalid()
  return { ...reviewed, reviewProof }
}
export function parseGuildFeatureMcpSuccess(value: unknown, authored: GuildFeatureChangeRequest, pins: GuildFeatureMcpPins, planDigest: string, noOp: boolean): GuildFeatureChangeResult {
  const result = parsed(guildFeatureSuccessResultSchema, value), request = normalizeGuildFeatureChangeRequest(authored)
  bound(result, request.guildId, pins)
  if (result.operationKeyHash !== request.operationKeyHash || result.planDigest !== planDigest || (result.status === "already-current") !== noOp) invalid()
  return result
}
export function parseGuildFeatureMcpVerification(value: unknown, authored: GuildFeatureChangeRequest, pins: GuildFeatureMcpPins): GuildFeatureVerificationResult {
  const result = parsed(guildFeatureVerificationResultSchema, value)
  bound(result, normalizeGuildFeatureChangeRequest(authored).guildId, pins)
  return result
}
export function parseGuildFeatureMcpFailure(value: unknown, authored: GuildFeatureChangeRequest, pins: GuildFeatureMcpPins, planDigest: string): GuildFeatureFailureResult {
  const result = parsed(failure, value), request = normalizeGuildFeatureChangeRequest(authored)
  bound(result, request.guildId, pins)
  if (result.operationKeyHash !== request.operationKeyHash || result.planDigest !== planDigest) invalid()
  return result
}
