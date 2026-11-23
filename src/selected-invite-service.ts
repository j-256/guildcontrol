import { randomUUID } from "node:crypto"
import { setTimeout as wait } from "node:timers/promises"
import { isDeepStrictEqual, types as utilTypes } from "node:util"
import type { ActivityStore, InviteCreationActivity } from "./activity-log.js"
import { DISCORD_CHANNEL_FLAGS, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, INVITE_LIMITS, SCHEMA_VERSION } from "./constants.js"
import type { CreateChannelInviteInput, CreateChannelSpecialInviteInput, DiscordClient, DiscordInviteSummary, DiscordInviteTargetUsersJobStatus } from "./discord-client.js"
import { DiscordApiError, InviteCreationExecutionError, InviteCreationOperationConflictError, InviteCreationPlanChangedError, InviteEvidenceError } from "./errors.js"
import { exactIsoTimestampInstant } from "./exact-iso-timestamp.js"
import {
  assertEventInviteChannel, assertEventInviteEventsMatch, assertEventInviteExpansion,
  EVENT_INVITE_LIMITS, canonicalEventInviteId, captureEventInviteValue, captureEventInviteRequestOptions,
  decorateEventInviteUrl, eventInviteEventView, eventInviteEventWitness,
  normalizeEventInviteAssociation, proveEventInvitePublicView,
  snapshotEventInviteEvent, snapshotEventInviteExpansion,
  type EventInviteAssociation, type EventInviteEventSnapshot,
} from "./event-invite.js"
import type { GatewayChannelLayoutSource } from "./gateway-channel-layout.js"
import { INVITE_CREATION_RECEIPT_FIELD_COUNT, InviteService, createInviteReference, normalizeInviteCreationRequest, type SelectedInviteAuthorityReview, type InviteCreationPlan, type InviteCreationRequest, type InviteCreationResult, type InviteServiceClient, type InviteServiceOptions, type NormalizedInviteCreationRequest } from "./invite-service.js"
import { type OperationReceipt, type OperationStore } from "./operation-store.js"
import type { ScopePolicy } from "./policy.js"
import { parseDiscordPermissionBits } from "./permissions.js"
import { DEFAULT_PRIVATE_CAPABILITY_FILE_SYSTEM, reservePrivateCapabilityFile, type PrivateCapabilityFileReservation } from "./private-capability-file.js"
import { createReviewedPlanKey, reviewedPlanDigest, REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import type { DiscordGuildMember, DiscordRole, RequestOptions } from "./types.js"
import {
  assertStreamInviteTarget, assertStreamInviteVoiceMatches, captureStreamInviteRequestOptions, classifyInviteCreationSelection,
  normalizeStreamInviteTarget, proveStreamInviteBotAccess, snapshotStreamInviteVoice,
  streamInviteVoiceView, streamInviteVoiceWitness,
  type StreamInviteSpecialTarget, type StreamInviteVoiceSnapshot,
} from "./stream-invite.js"
import {
  EmbeddedInviteEvidenceError, assertEmbeddedInviteApplicationsMatch, assertEmbeddedInviteTarget,
  captureEmbeddedInviteRequestOptions, normalizeEmbeddedInviteTarget, snapshotEmbeddedInviteApplication,
  embeddedInviteApplicationView, embeddedInviteApplicationWitness,
  type EmbeddedInviteSpecialTarget, type EmbeddedInviteApplicationSnapshot,
} from "./embedded-invite.js"

type SelectedBaseRequest = Omit<InviteCreationRequest, "eventAssociation" | "specialTarget">
type SelectedBaseNormalizedRequest = Omit<NormalizedInviteCreationRequest, "eventAssociation" | "specialTarget">
export interface EventInviteCreationRequest extends SelectedBaseRequest { eventAssociation: EventInviteAssociation; specialTarget?: never }
export interface NormalizedEventInviteCreationRequest extends SelectedBaseNormalizedRequest { eventAssociation: EventInviteAssociation; specialTarget?: never }
export interface StreamInviteCreationRequest extends SelectedBaseRequest { specialTarget: StreamInviteSpecialTarget; eventAssociation?: never }
export interface NormalizedStreamInviteCreationRequest extends SelectedBaseNormalizedRequest { specialTarget: StreamInviteSpecialTarget; eventAssociation?: never }
export interface EmbeddedInviteCreationRequest extends SelectedBaseRequest { specialTarget: EmbeddedInviteSpecialTarget; eventAssociation?: never }
export interface NormalizedEmbeddedInviteCreationRequest extends SelectedBaseNormalizedRequest { specialTarget: EmbeddedInviteSpecialTarget; eventAssociation?: never }
export type SelectedInviteCreationRequest = EventInviteCreationRequest | StreamInviteCreationRequest | EmbeddedInviteCreationRequest
export type NormalizedSelectedInviteCreationRequest = NormalizedEventInviteCreationRequest | NormalizedStreamInviteCreationRequest | NormalizedEmbeddedInviteCreationRequest
export interface EventInviteCreationPlan extends InviteCreationPlan {
  eventAssociation: EventInviteAssociation
  eventProof: NonNullable<InviteCreationPlan["eventProof"]>
  specialTarget?: never
  streamProof?: never
  embeddedProof?: never
}
export interface EventInviteCreationResult extends InviteCreationResult {
  eventAssociation: EventInviteAssociation
  eventProof: NonNullable<InviteCreationResult["eventProof"]>
  specialTarget?: never
  streamProof?: never
  embeddedProof?: never
}
export interface StreamInviteCreationPlan extends InviteCreationPlan {
  embeddedProof?: never
  specialTarget: StreamInviteSpecialTarget
  streamProof: NonNullable<InviteCreationPlan["streamProof"]>
  eventAssociation?: never
  eventProof?: never
}
export interface StreamInviteCreationResult extends InviteCreationResult {
  embeddedProof?: never
  specialTarget: StreamInviteSpecialTarget
  streamProof: NonNullable<InviteCreationResult["streamProof"]>
  eventAssociation?: never
  eventProof?: never
}
export interface EmbeddedInviteCreationPlan extends InviteCreationPlan {
  specialTarget: EmbeddedInviteSpecialTarget
  embeddedProof: NonNullable<InviteCreationPlan["embeddedProof"]>
  eventAssociation?: never
  eventProof?: never
  streamProof?: never
}
export interface EmbeddedInviteCreationResult extends InviteCreationResult {
  specialTarget: EmbeddedInviteSpecialTarget
  embeddedProof: NonNullable<InviteCreationResult["embeddedProof"]>
  eventAssociation?: never
  eventProof?: never
  streamProof?: never
}
export type SelectedInviteCreationPlan = EventInviteCreationPlan | StreamInviteCreationPlan | EmbeddedInviteCreationPlan
export type SelectedInviteCreationResult = EventInviteCreationResult | StreamInviteCreationResult | EmbeddedInviteCreationResult
export interface EventInviteServiceClient extends Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getGuild" | "getGuildMember" | "getGuildRoles" | "getGuildChannels"> {
  getScheduledEventForInvite?(guildId: string, eventId: string, options?: RequestOptions): Promise<unknown>
  createChannelEventInvite?(channelId: string, input: CreateChannelInviteInput, auditReason: string, options?: RequestOptions): Promise<unknown>
  getEventInvite?(code: string, eventId: string, options?: RequestOptions): Promise<unknown>
  getEventInviteTargetUsersJobStatus?(code: string, options?: RequestOptions): Promise<DiscordInviteTargetUsersJobStatus>
  getEventInviteTargetUserIds?(code: string, options?: RequestOptions): Promise<string[]>
  listGuildEventInvites?(guildId: string, options?: RequestOptions): Promise<unknown>
}
export interface SelectedInviteServiceClient extends EventInviteServiceClient {
  getCurrentApplicationForInvite?(options?: RequestOptions): Promise<unknown>
  getInviteTargetApplication?(applicationId: string, options?: RequestOptions): Promise<unknown>
  getInviteTargetVoiceState?(guildId: string, userId: string, options?: RequestOptions): Promise<unknown>
  createChannelSpecialInvite?(channelId: string, input: CreateChannelSpecialInviteInput, auditReason: string, options?: RequestOptions): Promise<unknown>
  getSpecialInvite?(code: string, options?: RequestOptions): Promise<unknown>
}
export interface SelectedInviteServiceOptions extends Omit<InviteServiceOptions, "client" | "policy"> {
  client: SelectedInviteServiceClient
  policy: InviteServiceOptions["policy"] & Partial<Pick<ScopePolicy, "assertEventInviteCreationAllowed" | "assertStreamInviteCreationAllowed" | "assertEmbeddedAppInviteCreationAllowed">>
  expectedApplicationId?: string
  expectedBotId?: string
}
export interface EventInviteServiceOptions extends Omit<SelectedInviteServiceOptions, "client" | "policy"> {
  client: EventInviteServiceClient
  policy: InviteServiceOptions["policy"] & Pick<ScopePolicy, "assertEventInviteCreationAllowed">
}
interface Review {
  plan: SelectedInviteCreationPlan
  authority: SelectedInviteAuthorityReview
  target: { kind: "event"; event: EventInviteEventSnapshot } | { kind: "stream"; voice: StreamInviteVoiceSnapshot } | { kind: "embedded-application"; application: EmbeddedInviteApplicationSnapshot }
}
const nativeAbort = AbortSignal.prototype.throwIfAborted
const nativeNow = Date.now.bind(Date)
const REQUEST_DOMAIN = "guildcontrol-event-invite-request.v1"
const PLAN_DOMAIN = "guildcontrol-event-invite-plan.v1"
const EVENT_CAPABILITY_FORMAT = "discord-invite-capability.v4"
const STREAM_CAPABILITY_FORMAT = "discord-invite-capability.v5"
const STREAM_REQUEST_DOMAIN = "guildcontrol-stream-invite-request.v1"
const STREAM_PLAN_DOMAIN = "guildcontrol-stream-invite-plan.v1"
const FAILURE = "event-invite-evidence-unavailable"
const RECORD_FAILURE = "event-invite-record-unavailable"
const STREAM_FAILURE = "stream-invite-evidence-unavailable"
const STREAM_RECORD_FAILURE = "stream-invite-record-unavailable"
const EMBEDDED_CAPABILITY_FORMAT = "discord-invite-capability.v6"
const EMBEDDED_REQUEST_DOMAIN = "guildcontrol-embedded-invite-request.v1"
const EMBEDDED_PLAN_DOMAIN = "guildcontrol-embedded-invite-plan.v1"
const EMBEDDED_FAILURE = "embedded-invite-evidence-unavailable"
const EMBEDDED_RECORD_FAILURE = "embedded-invite-record-unavailable"
const EMBEDDED_ELIGIBILITY_FAILURE = "embedded-invite-eligibility-unavailable"
const EMBEDDED_NOT_ELIGIBLE_FAILURE = "embedded-invite-not-embedded"
const SELECTED_CAPABILITY_FILE_BYTES = INVITE_LIMITS.eventCapabilityFileBytes
const defaultSleep = (milliseconds: number, signal?: AbortSignal) => wait(milliseconds, undefined, signal ? { signal } : undefined)

type SelectedInvitePurpose = "event" | "special-voice"
type Data = Record<string, unknown>
function fail(request?: NormalizedSelectedInviteCreationRequest): never {
  if (request && !isEvent(request)) throw isStream(request) ? streamEvidenceFailure() : embeddedEvidenceFailure()
  throw new InviteEvidenceError("Discord event invite evidence is invalid or unavailable")
}
function object(value: unknown): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  return value as Data
}
function own(value: Data, key: string): unknown { if (!Object.hasOwn(value, key)) fail(); return value[key] }
function id(value: unknown): string { return canonicalEventInviteId(value) }
function integer(value: unknown, maximum = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || Object.is(value, -0) || value > maximum) fail()
  return value
}
function bits(value: unknown, purpose: SelectedInvitePurpose = "event"): void {
  if (purpose === "special-voice") {
    try { parseDiscordPermissionBits(value as string); return } catch { fail() }
  }
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,19})$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail()
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested)
    Object.freeze(value)
  }
  return value
}
function abort(options: RequestOptions): void { if (options.signal) nativeAbort.call(options.signal) }
function apiStatus(error: unknown): number | null {
  if (!error || typeof error !== "object" || utilTypes.isProxy(error) || Object.getPrototypeOf(error) !== DiscordApiError.prototype) return null
  const status = Object.getOwnPropertyDescriptor(error, "status")
  return status && "value" in status && typeof status.value === "number" && Number.isSafeInteger(status.value) && status.value >= 400 && status.value <= 599 ? status.value : null
}
function baseRequest(request: NormalizedSelectedInviteCreationRequest): NormalizedInviteCreationRequest {
  const { eventAssociation: ignoredEvent, specialTarget: ignoredTarget, ...base } = request
  void ignoredEvent; void ignoredTarget
  return base
}
export function normalizeSelectedInviteCreationRequest(value: unknown): NormalizedSelectedInviteCreationRequest {
  const selection = classifyInviteCreationSelection(value)
  if (selection === "ordinary") fail()
  try {
    const raw = object(captureEventInviteValue(value))
    const { eventAssociation: ignoredEvent, specialTarget: ignoredTarget, ...base } = raw
    void ignoredEvent; void ignoredTarget
    const { eventAssociation: absentEvent, specialTarget: absentTarget, ...normalized } = normalizeInviteCreationRequest(base as unknown as InviteCreationRequest)
    void absentEvent; void absentTarget
    id(normalized.guildId); id(normalized.channelId)
    if (normalized.acceptance.kind === "exact-users") normalized.acceptance.userIds.forEach(id)
    if (normalized.roleAssignment.kind === "grant") normalized.roleAssignment.roleIds.forEach(id)
    if (selection === "event") return freeze({ ...normalized, eventAssociation: normalizeEventInviteAssociation(own(raw, "eventAssociation")) })
    if (selection === "stream") return freeze({ ...normalized, specialTarget: normalizeStreamInviteTarget(own(raw, "specialTarget")) })
    return freeze({ ...normalized, specialTarget: normalizeEmbeddedInviteTarget(own(raw, "specialTarget")) })
  } catch (error) {
    if (selection === "event") throw error
    throw selection === "stream" ? streamEvidenceFailure() : embeddedEvidenceFailure()
  }
}
export function normalizeEventInviteCreationRequest(value: unknown): NormalizedEventInviteCreationRequest {
  const normalized = normalizeSelectedInviteCreationRequest(value)
  if (!isEvent(normalized)) fail()
  return normalized
}
export function normalizeStreamInviteCreationRequest(value: unknown): NormalizedStreamInviteCreationRequest {
  const normalized = normalizeSelectedInviteCreationRequest(value)
  if (!isStream(normalized)) throw streamEvidenceFailure()
  return normalized
}
export function normalizeEmbeddedInviteCreationRequest(value: unknown): NormalizedEmbeddedInviteCreationRequest {
  const normalized = normalizeSelectedInviteCreationRequest(value)
  if (!isEmbedded(normalized)) throw embeddedEvidenceFailure()
  return normalized
}
function isEvent(request: NormalizedSelectedInviteCreationRequest): request is NormalizedEventInviteCreationRequest {
  return Object.hasOwn(request, "eventAssociation")
}
function isStream(request: NormalizedSelectedInviteCreationRequest): request is NormalizedStreamInviteCreationRequest {
  return !isEvent(request) && request.specialTarget.kind === "stream"
}
function isEmbedded(request: NormalizedSelectedInviteCreationRequest): request is NormalizedEmbeddedInviteCreationRequest {
  return !isEvent(request) && request.specialTarget.kind === "embedded-application"
}
function expectedEmbedded(request: NormalizedEmbeddedInviteCreationRequest) {
  return { guildId: request.guildId, channelId: request.channelId, applicationId: request.specialTarget.applicationId }
}
function expectedStream(request: NormalizedStreamInviteCreationRequest) {
  return { guildId: request.guildId, channelId: request.channelId, userId: request.specialTarget.userId }
}
function streamEvidenceFailure(): InviteEvidenceError {
  return new InviteEvidenceError("Discord stream invite evidence is invalid or unavailable")
}
function embeddedEvidenceFailure(): InviteEvidenceError {
  return new InviteEvidenceError("Discord embedded invite evidence is invalid or unavailable")
}
function embeddedEligibilityReason(error: unknown): "eligibility-unavailable" | "not-embedded" | null {
  if (!error || typeof error !== "object" || utilTypes.isProxy(error) || Object.getPrototypeOf(error) !== EmbeddedInviteEvidenceError.prototype) return null
  const descriptor = Object.getOwnPropertyDescriptor(error, "reasonCode")
  return descriptor && "value" in descriptor && (descriptor.value === "eligibility-unavailable" || descriptor.value === "not-embedded") ? descriptor.value : null
}
function selectedRequestOptions(request: NormalizedSelectedInviteCreationRequest, options: RequestOptions): Readonly<RequestOptions> {
  return isEvent(request) ? captureEventInviteRequestOptions(options) : isStream(request) ? captureStreamInviteRequestOptions(options) : captureEmbeddedInviteRequestOptions(options)
}
function selectedFailure(request: NormalizedSelectedInviteCreationRequest, error?: unknown): string {
  if (isEvent(request)) return FAILURE
  if (isStream(request)) return STREAM_FAILURE
  const reason = embeddedEligibilityReason(error)
  return reason === "eligibility-unavailable" ? EMBEDDED_ELIGIBILITY_FAILURE : reason === "not-embedded" ? EMBEDDED_NOT_ELIGIBLE_FAILURE : EMBEDDED_FAILURE
}
function selectedRecordFailure(request: NormalizedSelectedInviteCreationRequest): string {
  return isEvent(request) ? RECORD_FAILURE : isStream(request) ? STREAM_RECORD_FAILURE : EMBEDDED_RECORD_FAILURE
}
function selectedLabel(request: NormalizedSelectedInviteCreationRequest): string {
  return isEvent(request) ? "event" : isStream(request) ? "stream" : "embedded"
}
function selectedBasePlan(plan: InviteCreationPlan): Omit<InviteCreationPlan, "eventAssociation" | "eventProof" | "specialTarget" | "streamProof" | "embeddedProof"> {
  for (const key of ["eventAssociation", "eventProof", "specialTarget", "streamProof", "embeddedProof"]) if (Object.hasOwn(plan, key)) fail()
  return plan
}
function streamInviteUrl(code: unknown): string {
  if (typeof code !== "string" || code.length < 1 || code.length > INVITE_LIMITS.codeCharacters || code === "." || code === ".." || /[\u0000-\u001f\u007f]/u.test(code)) fail()
  try { return `https://discord.gg/${encodeURIComponent(code)}` } catch { fail() }
}
function member(raw: unknown, guildId: string, botId: string): DiscordGuildMember {
  const row = object(raw), user = object(own(row, "user"))
  if (id(own(user, "id")) !== botId || user.bot !== true || Object.hasOwn(user, "system") && user.system !== false || Object.hasOwn(row, "guild_id") && id(row.guild_id) !== guildId || own(row, "pending") !== false) fail()
  const timeout = own(row, "communication_disabled_until")
  if (timeout !== null && exactIsoTimestampInstant(timeout) > BigInt(nativeNow()) * 1_000_000n) fail()
  const roles = own(row, "roles")
  if (!Array.isArray(roles) || roles.length > DISCORD_LIMITS.guildRoles || new Set(roles).size !== roles.length || roles.some(role => id(role) === guildId)) fail()
  return row as unknown as DiscordGuildMember
}
function roles(raw: unknown, guildId: string, purpose: SelectedInvitePurpose): DiscordRole[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > DISCORD_LIMITS.guildRoles) fail()
  const seen = new Set<string>()
  for (const item of raw) {
    const row = object(item), roleId = id(own(row, "id"))
    if (seen.has(roleId) || typeof own(row, "managed") !== "boolean" || typeof own(row, "name") !== "string") fail()
    seen.add(roleId); integer(own(row, "position")); bits(own(row, "permissions"), purpose)
  }
  const everyone = raw.find(item => item.id === guildId)
  if (!everyone || everyone.position !== 0 || everyone.managed !== false) fail()
  return raw as DiscordRole[]
}
function rawRoles(raw: Data): string[] | null {
  if (!Object.hasOwn(raw, "roles") || raw.roles === null) return null
  if (!Array.isArray(raw.roles) || raw.roles.length > DISCORD_LIMITS.guildRoles) fail()
  const ids = raw.roles.map(item => id(own(object(item), "id"))).sort((a, b) => BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0)
  if (new Set(ids).size !== ids.length) fail()
  return ids
}
function assertOrdinaryTargets(raw: Data): void {
  for (const field of ["target_type", "target_user", "target_application", "target_channel_id", "target_message_id"]) {
    if (Object.hasOwn(raw, field) && raw[field] !== null) fail()
  }
}
function knownInviteCode(raw: Data, request: NormalizedSelectedInviteCreationRequest): string {
  if (own(raw, "type") !== 0 || id(own(object(own(raw, "guild")), "id")) !== request.guildId || id(own(object(own(raw, "channel")), "id")) !== request.channelId || Object.hasOwn(raw, "guild_id") && id(raw.guild_id) !== request.guildId) fail()
  const code = own(raw, "code")
  if (isEvent(request)) decorateEventInviteUrl(code, request.eventAssociation.scheduledEventId)
  else streamInviteUrl(code)
  return code as string
}
function inviteIdentity(raw: Data, request: NormalizedSelectedInviteCreationRequest): string {
  const code = knownInviteCode(raw, request)
  if (isEvent(request)) assertOrdinaryTargets(raw)
  else if (isStream(request)) assertStreamInviteTarget(raw, expectedStream(request))
  else assertEmbeddedInviteTarget(raw, expectedEmbedded(request))
  return code
}
function inviteRecord(value: unknown): Data {
  const raw = object(value)
  if (Buffer.byteLength(JSON.stringify(raw), "utf8") > EVENT_INVITE_LIMITS.inviteResponseBytes) fail()
  return raw
}
function createdInvite(value: unknown, botId: string, request: NormalizedSelectedInviteCreationRequest): DiscordInviteSummary {
  const raw = inviteRecord(value), code = inviteIdentity(raw, request), roleIds = rawRoles(raw)
  if (!roleIds || typeof own(raw, "temporary") !== "boolean") fail()
  const summary: DiscordInviteSummary = {
    type: 0, code, guildId: request.guildId, channelId: request.channelId,
    inviterUserId: id(own(object(own(raw, "inviter")), "id")),
    maxAge: integer(own(raw, "max_age")), maxUses: integer(own(raw, "max_uses")),
    temporary: raw.temporary as boolean, uses: integer(own(raw, "uses")), flags: integer(own(raw, "flags")),
    roleIds, targetApplicationId: isEmbedded(request) ? request.specialTarget.applicationId : null, targetType: isEvent(request) ? null : isStream(request) ? 1 : 2, targetUserId: isStream(request) ? request.specialTarget.userId : null,
    createdAt: own(raw, "created_at") as string, expiresAt: own(raw, "expires_at") as string,
  }
  const expectedRoles = request.roleAssignment.kind === "grant" ? request.roleAssignment.roleIds : []
  if (summary.inviterUserId !== botId || summary.maxAge !== request.maxAgeSeconds || summary.maxUses !== request.maxUses || summary.temporary !== request.temporaryMembership || summary.uses !== 0 || summary.flags !== 0 || !isDeepStrictEqual(summary.roleIds, expectedRoles) || exactIsoTimestampInstant(summary.expiresAt) - exactIsoTimestampInstant(summary.createdAt) !== BigInt(request.maxAgeSeconds) * 1_000_000_000n) fail()
  return freeze(summary)
}
function acceptance(request: NormalizedSelectedInviteCreationRequest): InviteCreationResult["acceptance"] {
  return { kind: request.acceptance.kind, targetUserCount: request.acceptance.kind === "exact-users" ? request.acceptance.userIds.length : 0 }
}
function assignment(request: NormalizedSelectedInviteCreationRequest): InviteCreationResult["roleAssignment"] {
  return request.roleAssignment.kind === "none" ? { kind: "none", roleCount: 0 } : { kind: "grant", roleCount: request.roleAssignment.roleIds.length, roleIds: [...request.roleAssignment.roleIds] }
}

function eventCapabilityContent(
  invite: Pick<DiscordInviteSummary, "code" | "createdAt" | "expiresAt">,
  request: NormalizedEventInviteCreationRequest,
): string {
  return `${JSON.stringify({
    kind: "discord-invite-capability",
    schemaVersion: 4,
    code: invite.code,
    url: decorateEventInviteUrl(invite.code, request.eventAssociation.scheduledEventId),
    guildId: request.guildId,
    channelId: request.channelId,
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
    maxAgeSeconds: request.maxAgeSeconds,
    maxUses: request.maxUses,
    temporaryMembership: request.temporaryMembership,
    acceptance: acceptance(request),
    roleAssignment: assignment(request),
    eventAssociation: request.eventAssociation,
    association: "url-query",
    occurrenceSelected: false,
    warning: "The query is not RSVP, attendance or an acceptance restriction; visibility can change and granted roles survive event completion, invite expiry and deletion",
  }, null, 2)}\n`
}

function streamCapabilityContent(
  invite: Pick<DiscordInviteSummary, "code" | "createdAt" | "expiresAt">,
  request: NormalizedStreamInviteCreationRequest,
): string {
  return `${JSON.stringify({
    kind: "discord-invite-capability",
    schemaVersion: 5,
    code: invite.code,
    url: streamInviteUrl(invite.code),
    guildId: request.guildId,
    channelId: request.channelId,
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
    maxAgeSeconds: request.maxAgeSeconds,
    maxUses: request.maxUses,
    temporaryMembership: request.temporaryMembership,
    acceptance: acceptance(request),
    roleAssignment: assignment(request),
    specialTarget: request.specialTarget,
    targetType: 1,
    warnings: [
      "Streaming was observed at matching checks; the connector cannot verify uninterrupted streaming, subject consent or recipient eligibility",
      "The stream subject is independent of the invite acceptance restriction",
      "Existing members may accept and granted roles survive invite expiry or deletion; later role or overwrite edits can change authority",
    ],
  }, null, 2)}\n`
}
function embeddedCapabilityContent(
  invite: Pick<DiscordInviteSummary, "code" | "createdAt" | "expiresAt">,
  request: NormalizedEmbeddedInviteCreationRequest,
): string {
  return `${JSON.stringify({
    kind: "discord-invite-capability",
    schemaVersion: 6,
    code: invite.code,
    url: streamInviteUrl(invite.code),
    guildId: request.guildId,
    channelId: request.channelId,
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
    maxAgeSeconds: request.maxAgeSeconds,
    maxUses: request.maxUses,
    temporaryMembership: request.temporaryMembership,
    acceptance: acceptance(request),
    roleAssignment: assignment(request),
    specialTarget: request.specialTarget,
    targetType: 2,
    warnings: [
      "Matching application metadata observations do not verify recipient, guild or region eligibility, installation or successful launch",
      "The selected application is independent of invite acceptance restrictions and is not installed or started by the connector",
      "Existing members may accept and granted roles survive invite expiry or deletion; later role or overwrite edits can change authority",
    ],
  }, null, 2)}\n`
}
function selectedCapabilityContent(invite: Pick<DiscordInviteSummary, "code" | "createdAt" | "expiresAt">, request: NormalizedSelectedInviteCreationRequest): string {
  return isEvent(request) ? eventCapabilityContent(invite, request) : isStream(request) ? streamCapabilityContent(invite, request) : embeddedCapabilityContent(invite, request)
}

function capabilityByteBound(request: NormalizedSelectedInviteCreationRequest): number {
  const maximumTimestamp = "9999-12-31T23:59:59.999999999+23:59"
  // Three UTF-8 bytes per UTF-16 code unit bound JSON text and the encoded URL
  const maximumCode = "\u754c".repeat(INVITE_LIMITS.codeCharacters)
  return Buffer.byteLength(selectedCapabilityContent({ code: maximumCode, createdAt: maximumTimestamp, expiresAt: maximumTimestamp }, request), "utf8")
}

export function eventInviteCapabilityByteBound(value: EventInviteCreationRequest): number {
  return capabilityByteBound(normalizeEventInviteCreationRequest(value))
}

export function streamInviteCapabilityByteBound(value: StreamInviteCreationRequest): number {
  return capabilityByteBound(normalizeStreamInviteCreationRequest(value))
}

export function embeddedInviteCapabilityByteBound(value: EmbeddedInviteCreationRequest): number {
  return capabilityByteBound(normalizeEmbeddedInviteCreationRequest(value))
}

export class SelectedInviteService {
  readonly #client: SelectedInviteServiceClient
  readonly #policy: SelectedInviteServiceOptions["policy"]
  readonly #store: OperationStore
  readonly #activity: ActivityStore
  readonly #authority: InviteService
  readonly #specialVoiceAuthority: InviteService
  readonly #key: Uint8Array
  readonly #app: string | undefined
  readonly #bot: string | undefined
  readonly #clock: () => Date
  readonly #randomId: () => string
  readonly #roots: readonly string[]
  readonly #fs: NonNullable<SelectedInviteServiceOptions["privateFileSystem"]>
  readonly #sleep: NonNullable<SelectedInviteServiceOptions["sleep"]>

  constructor(options: SelectedInviteServiceOptions) {
    this.#client = options.client
    this.#policy = options.policy
    this.#store = options.operationStore
    this.#activity = options.activityStore
    this.#key = new Uint8Array(options.planKey ?? createReviewedPlanKey())
    this.#app = options.expectedApplicationId
    this.#bot = options.expectedBotId
    this.#clock = options.clock ?? (() => new Date())
    this.#randomId = options.randomId ?? randomUUID
    this.#roots = Object.freeze([...(options.capabilityRoots ?? [])])
    this.#fs = options.privateFileSystem ?? DEFAULT_PRIVATE_CAPABILITY_FILE_SYSTEM
    this.#sleep = options.sleep ?? defaultSleep
    const unavailable = async (): Promise<never> => fail()
    const authorityClient = (purpose: SelectedInvitePurpose): InviteServiceClient => ({
      createChannelInvite: unavailable, deleteInvite: unavailable, getGuildVanityUrl: unavailable, getInvite: unavailable,
      getInviteTargetUserIds: unavailable, getInviteTargetUsersJobStatus: unavailable, listGuildInvites: unavailable,
      getGuild: async (guildId, opts) => {
        const raw = await this.#read(() => this.#client.getGuild(guildId, opts), opts ?? {})
        if (id(own(object(raw), "id")) !== guildId) fail()
        id(own(object(raw), "owner_id"))
        return raw
      },
      getGuildMember: async (guildId, botId, opts) => member(await this.#read(() => this.#client.getGuildMember(guildId, botId, opts), opts ?? {}), guildId, botId),
      getGuildRoles: async (guildId, opts) => roles(await this.#read(() => this.#client.getGuildRoles(guildId, opts), opts ?? {}), guildId, purpose),
      getGuildChannels: async (guildId, opts) => {
        const raw = await this.#read(() => this.#client.getGuildChannels(guildId, opts), opts ?? {})
        if (!Array.isArray(raw) || raw.length > DISCORD_LIMITS.guildChannels) fail()
        const seen = new Set<string>()
        for (const item of raw) {
          const row = object(item), channelId = id(own(row, "id"))
          if (seen.has(channelId) || id(own(row, "guild_id")) !== guildId) fail()
          seen.add(channelId); integer(own(row, "type"))
          if (Object.hasOwn(row, "parent_id") && row.parent_id !== null) id(row.parent_id)
          if (Object.hasOwn(row, "permission_overwrites")) for (const item of row.permission_overwrites as unknown[]) {
            const overwrite = object(item)
            id(own(overwrite, "id")); bits(own(overwrite, "allow"), purpose); bits(own(overwrite, "deny"), purpose)
            if (own(overwrite, "type") !== 0 && overwrite.type !== 1) fail()
          }
        }
        return raw
      },
    })
    const source = options.layoutSource
    let layoutSource: GatewayChannelLayoutSource | undefined
    if (source) {
      layoutSource = {
        get layoutEnabled() { return source.layoutEnabled === true },
        getChannelLayout: guildId => {
          const raw = captureEventInviteValue(source.getChannelLayout(guildId))
          if (raw.guildId !== guildId || !Array.isArray(raw.channels)) fail()
          integer(raw.revision)
          for (const row of raw.channels) {
            id(row.channelId); if (row.parentChannelId !== null) id(row.parentChannelId)
            integer(row.position); integer(row.type)
            if (typeof row.obfuscated !== "boolean") fail()
          }
          return raw
        },
        getChannelLayoutStatus: () => captureEventInviteValue(source.getChannelLayoutStatus()),
        subscribeChannelLayouts: listener => source.subscribeChannelLayouts(listener),
      }
    }
    const authorityOptions = { ...options, ...(layoutSource ? { layoutSource } : {}), planKey: this.#key, clock: () => new Date(0) }
    // Both immutable adapters use the same OperationStore-owned creation lock map
    this.#authority = new InviteService({ ...authorityOptions, client: authorityClient("event") })
    this.#specialVoiceAuthority = new InviteService({ ...authorityOptions, client: authorityClient("special-voice") })
  }

  #timestamp(request?: NormalizedSelectedInviteCreationRequest): string {
    try { return this.#clock().toISOString() } catch { fail(request) }
  }

  async #read<T>(operation: () => Promise<T>, options: RequestOptions): Promise<T> {
    try {
      abort(options)
      const value = captureEventInviteValue(await operation())
      abort(options)
      return value
    } catch (error) {
      const status = apiStatus(error)
      if (status !== null) throw new DiscordApiError({ message: "Discord event invite request failed", status, method: "GET", route: "/invites/:code" })
      fail()
    }
  }

  async #readEmbeddedApplication(operation: () => Promise<unknown>, options: RequestOptions): Promise<Data> {
    try { return object(await this.#read(operation, options)) } catch { throw new EmbeddedInviteEvidenceError("eligibility-unavailable") }
  }

  #pins(applicationId: string, botId: string): void {
    if (id(applicationId) !== id(this.#app) || id(botId) !== id(this.#bot)) fail()
  }

  #requestProof(applicationId: string, botId: string, request: NormalizedSelectedInviteCreationRequest): string {
    return reviewedPlanDigest(this.#key, { domain: isEvent(request) ? REQUEST_DOMAIN : isStream(request) ? STREAM_REQUEST_DOMAIN : EMBEDDED_REQUEST_DOMAIN, applicationId, botId, request })
  }

  async #review(applicationId: string, botId: string, request: NormalizedSelectedInviteCreationRequest, options: RequestOptions, pending?: OperationReceipt, file?: PrivateCapabilityFileReservation): Promise<Review> {
    this.#pins(applicationId, botId)
    if (capabilityByteBound(request) > SELECTED_CAPABILITY_FILE_BYTES) fail()
    const createdAt = this.#timestamp(request)
    if (file) await file.verifyUnwritten()
    abort(options)
    const requiredMethods: (keyof SelectedInviteServiceClient)[] = [
      ...(isEvent(request) ? ["getScheduledEventForInvite", "createChannelEventInvite", "getEventInvite"] as const : isStream(request)
        ? ["getInviteTargetVoiceState", "createChannelSpecialInvite", "getSpecialInvite"] as const
        : ["getCurrentApplicationForInvite", "createChannelSpecialInvite", "getSpecialInvite", ...(request.specialTarget.applicationId === applicationId ? [] : ["getInviteTargetApplication"] as const)] as const),
      ...(request.acceptance.kind === "exact-users" ? ["getEventInviteTargetUsersJobStatus", "getEventInviteTargetUserIds"] as const : []),
      ...(request.acceptance.kind === "exact-users" || request.roleAssignment.kind === "grant" ? ["listGuildEventInvites"] as const : []),
    ]
    for (const method of requiredMethods) if (typeof this.#client[method] !== "function") {
      if (isEmbedded(request) && (method === "getCurrentApplicationForInvite" || method === "getInviteTargetApplication")) throw new EmbeddedInviteEvidenceError("eligibility-unavailable")
      fail(request)
    }
    this.#assertPolicy(request)
    const authorityService = isEvent(request) ? this.#authority : this.#specialVoiceAuthority
    const authority = await authorityService.reviewSelectedCreationAuthority(applicationId, botId, baseRequest(request), options, {
      ...(pending ? { expectedPendingReceipt: pending } : {}),
      ...(file ? { deliveryReservation: file } : {}),
    })
    if (request.roleAssignment.kind === "grant") {
      for (const channel of authority.authorityWitness.roleGrantChannels) {
        if (Object.hasOwn(channel, "flags") && (BigInt(integer(channel.flags)) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n) fail()
      }
    }
    const application = isEmbedded(request)
      ? await this.#readEmbeddedApplication(() => this.#client.getCurrentApplicationForInvite!(options), options)
      : object(await this.#read(() => this.#client.getCurrentApplication(options), options))
    const bot = object(await this.#read(() => this.#client.getCurrentUser(options), options))
    const applicationBot = object(own(application, "bot"))
    if (Object.hasOwn(applicationBot, "bot") && applicationBot.bot !== true || Object.hasOwn(applicationBot, "system") && applicationBot.system !== false || Object.hasOwn(bot, "system") && bot.system !== false) fail()
    if (id(own(application, "id")) !== applicationId || id(own(object(own(application, "bot")), "id")) !== botId || id(own(bot, "id")) !== botId || own(bot, "bot") !== true) fail()
    if (isEvent(request)) {
      const rawEvent = await this.#read(() => this.#client.getScheduledEventForInvite!(request.guildId, request.eventAssociation.scheduledEventId, options), options)
      const event = snapshotEventInviteEvent(rawEvent, { guildId: request.guildId, channelId: request.channelId, scheduledEventId: request.eventAssociation.scheduledEventId })
      assertEventInviteChannel(event, authority.authorityWitness.channel)
      const publicView = proveEventInvitePublicView({ event, guildId: request.guildId, guildOwnerId: authority.authorityWitness.guild.owner_id, roles: authority.authorityWitness.roles, channel: authority.authorityWitness.channel })
      this.#assertPolicy(request)
      abort(options)
      const digest = reviewedPlanDigest(this.#key, { domain: PLAN_DOMAIN, applicationId, botId, request, deliveryFormat: EVENT_CAPABILITY_FORMAT, deliveryByteLimit: SELECTED_CAPABILITY_FILE_BYTES, baseDigest: authority.basePlan.digest, authority: authority.authorityWitness, event: eventInviteEventWitness(event), publicView })
      const plan: EventInviteCreationPlan = {
        ...selectedBasePlan(authority.basePlan), createdAt, digest, eventAssociation: request.eventAssociation,
        delivery: { ...authority.basePlan.delivery, format: EVENT_CAPABILITY_FORMAT },
        eventProof: { event: eventInviteEventView(event), publicView, association: "url-query", recipientEligibilityVerified: false },
        warnings: [...authority.basePlan.warnings.filter(warning => !warning.startsWith("Same-channel serialization")),
          "The event URL query is presentation, not stored association, RSVP, attendance or a restriction on ordinary invite acceptance",
          "Event visibility and permissions may change after the observed checks; recurring events select the parent, not an occurrence",
          ...(request.roleAssignment.kind === "grant" ? ["Invite roles are not limited to event attendees and survive event completion or cancellation"] : [])],
      }
      return Object.freeze({ plan: freeze(plan), authority, target: { kind: "event" as const, event } })
    }
    const access = proveStreamInviteBotAccess({ channel: authority.authorityWitness.channel, access: authority.basePlan.access, guildId: request.guildId, channelId: request.channelId })
    if (isEmbedded(request)) {
      const ownTarget = request.specialTarget.applicationId === applicationId
      const rawApplication = ownTarget ? application : await this.#readEmbeddedApplication(() => this.#client.getInviteTargetApplication!(request.specialTarget.applicationId, options), options)
      const targetApplication = snapshotEmbeddedInviteApplication(rawApplication, { applicationId: request.specialTarget.applicationId, metadataSource: ownTarget ? "current-application" : "exact-application" })
      this.#assertPolicy(request)
      abort(options)
      const digest = reviewedPlanDigest(this.#key, { domain: EMBEDDED_PLAN_DOMAIN, applicationId, botId, request, deliveryFormat: EMBEDDED_CAPABILITY_FORMAT, deliveryByteLimit: SELECTED_CAPABILITY_FILE_BYTES, baseDigest: authority.basePlan.digest, authority: authority.authorityWitness, application: embeddedInviteApplicationWitness(targetApplication), access })
      const plan: EmbeddedInviteCreationPlan = {
        ...selectedBasePlan(authority.basePlan), createdAt, digest, specialTarget: request.specialTarget,
        delivery: { ...authority.basePlan.delivery, format: EMBEDDED_CAPABILITY_FORMAT },
        embeddedProof: { application: embeddedInviteApplicationView(targetApplication), access, basis: "matching-application-metadata-observations" },
        warnings: [...authority.basePlan.warnings.filter(warning => !warning.startsWith("Same-channel serialization")),
          "Matching application metadata observations do not verify recipient, guild or region eligibility, installation or successful launch",
          "The application target is independent of invite acceptance restrictions and is not installed or started by the connector",
          "Application metadata, permissions and availability can change after every observed check; third-party metadata access remains provider-dependent"],
      }
      return Object.freeze({ plan: freeze(plan), authority, target: { kind: "embedded-application" as const, application: targetApplication } })
    }
    const rawVoice = await this.#read(() => this.#client.getInviteTargetVoiceState!(request.guildId, request.specialTarget.userId, options), options)
    const voice = snapshotStreamInviteVoice(rawVoice, expectedStream(request))
    this.#assertPolicy(request)
    abort(options)
    const digest = reviewedPlanDigest(this.#key, { domain: STREAM_PLAN_DOMAIN, applicationId, botId, request, deliveryFormat: STREAM_CAPABILITY_FORMAT, deliveryByteLimit: SELECTED_CAPABILITY_FILE_BYTES, baseDigest: authority.basePlan.digest, authority: authority.authorityWitness, voice: streamInviteVoiceWitness(voice), access })
    const plan: StreamInviteCreationPlan = {
      ...selectedBasePlan(authority.basePlan), createdAt, digest, specialTarget: request.specialTarget,
      delivery: { ...authority.basePlan.delivery, format: STREAM_CAPABILITY_FORMAT },
      streamProof: { voice: streamInviteVoiceView(voice), access, basis: "matching-voice-state-observations" },
      warnings: [...authority.basePlan.warnings.filter(warning => !warning.startsWith("Same-channel serialization")),
        "Matching voice-state observations cannot verify uninterrupted streaming or exclude stop/restart within one session",
        "The selected stream subject is independent of invite acceptance restrictions and grants no evidence of subject consent or recipient eligibility",
        "Stream state and permissions can change after every observed check; the connector does not join voice or receive media"],
    }
    return Object.freeze({ plan: freeze(plan), authority, target: { kind: "stream" as const, voice } })
  }

  #assertPolicy(request: NormalizedSelectedInviteCreationRequest): void {
    if (isEvent(request)) {
      if (typeof this.#policy.assertEventInviteCreationAllowed !== "function") fail()
      this.#policy.assertEventInviteCreationAllowed(request.guildId, request.channelId, request.eventAssociation.scheduledEventId)
    } else if (isStream(request)) {
      if (typeof this.#policy.assertStreamInviteCreationAllowed !== "function") fail()
      this.#policy.assertStreamInviteCreationAllowed(request.guildId, request.channelId, request.specialTarget.userId)
    } else {
      if (typeof this.#policy.assertEmbeddedAppInviteCreationAllowed !== "function") fail(request)
      this.#policy.assertEmbeddedAppInviteCreationAllowed(request.guildId, request.channelId, request.specialTarget.applicationId)
    }
  }

  plan(applicationId: string, botId: string, value: EventInviteCreationRequest, options?: RequestOptions): Promise<EventInviteCreationPlan>
  plan(applicationId: string, botId: string, value: StreamInviteCreationRequest, options?: RequestOptions): Promise<StreamInviteCreationPlan>
  plan(applicationId: string, botId: string, value: EmbeddedInviteCreationRequest, options?: RequestOptions): Promise<EmbeddedInviteCreationPlan>
  plan(applicationId: string, botId: string, value: InviteCreationRequest, options?: RequestOptions): Promise<SelectedInviteCreationPlan>
  async plan(applicationId: string, botId: string, value: InviteCreationRequest, options: RequestOptions = {}): Promise<SelectedInviteCreationPlan> {
    const request = normalizeSelectedInviteCreationRequest(value), capturedOptions = selectedRequestOptions(request, options)
    try { return (await this.#review(applicationId, botId, request, capturedOptions)).plan } catch (error) {
      const reason = isEmbedded(request) ? embeddedEligibilityReason(error) : null
      if (reason) throw new EmbeddedInviteEvidenceError(reason)
      throw new InviteEvidenceError(`Discord ${selectedLabel(request)} invite evidence is invalid or unavailable`)
    }
  }

  execute(applicationId: string, botId: string, value: EventInviteCreationRequest, digest: string, options?: RequestOptions): Promise<EventInviteCreationResult>
  execute(applicationId: string, botId: string, value: StreamInviteCreationRequest, digest: string, options?: RequestOptions): Promise<StreamInviteCreationResult>
  execute(applicationId: string, botId: string, value: EmbeddedInviteCreationRequest, digest: string, options?: RequestOptions): Promise<EmbeddedInviteCreationResult>
  execute(applicationId: string, botId: string, value: InviteCreationRequest, digest: string, options?: RequestOptions): Promise<SelectedInviteCreationResult>
  execute(applicationId: string, botId: string, value: InviteCreationRequest, digest: string, options: RequestOptions = {}): Promise<SelectedInviteCreationResult> {
    const request = normalizeSelectedInviteCreationRequest(value), capturedOptions = selectedRequestOptions(request, options)
    if (typeof digest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(digest)) throw new RangeError(`Discord ${selectedLabel(request)} invite plan digest is invalid`)
    try { this.#pins(applicationId, botId) } catch (error) {
      if (isEvent(request)) throw error
      throw isStream(request) ? streamEvidenceFailure() : embeddedEvidenceFailure()
    }
    return this.#authority.withSelectedCreationLock(request.guildId, request.channelId,
      () => this.#execute(applicationId, botId, request, digest, capturedOptions),
      () => new InviteCreationExecutionError(`Discord ${selectedLabel(request)} invite creation is quarantined`, {
        ...this.#baseResult(request, digest), capabilityFileWritten: false, status: "blocked-prior-uncertain",
      }))
  }

  async #owned(pending: OperationReceipt, proof: string, applicationId: string, botId: string, request: NormalizedSelectedInviteCreationRequest): Promise<void> {
    const observed = captureEventInviteValue(await this.#store.get("invite-creation", request.operationKeyHash))
    if (!observed || Object.keys(observed).length !== INVITE_CREATION_RECEIPT_FIELD_COUNT || !isDeepStrictEqual(observed, pending) || proof !== this.#requestProof(applicationId, botId, request)) fail()
  }

  #activityEntry(pending: OperationReceipt, request: NormalizedSelectedInviteCreationRequest, status: InviteCreationActivity["status"], timestamp: string, inviteRef: string | null, written: boolean, error: string | null): InviteCreationActivity {
    return {
      capabilityFileWritten: written, channelId: request.channelId, error, guildId: request.guildId,
      id: pending.activityId, inviteRef, kind: "invite-creation", operationKeyHash: request.operationKeyHash,
      planDigest: pending.planDigest, schemaVersion: SCHEMA_VERSION, status, timestamp,
      verification: status === "completed" ? "match" : null,
      ...(isEvent(request) ? { scheduledEventId: request.eventAssociation.scheduledEventId } : isStream(request) ? { streamTargetUserId: request.specialTarget.userId } : { embeddedTargetApplicationId: request.specialTarget.applicationId }),
    }
  }

  async #acceptance(invite: DiscordInviteSummary, request: NormalizedSelectedInviteCreationRequest, options: RequestOptions): Promise<void> {
    if (request.acceptance.kind !== "exact-users") return
    for (let attempt = 0; attempt < INVITE_LIMITS.targetUsersPollAttempts; attempt++) {
      const status = await this.#read(() => this.#client.getEventInviteTargetUsersJobStatus!(invite.code, options), options)
      if (status.unknownFieldCount !== 0 || ![0, 1, 2, 3].includes(status.status) || status.errorPresent !== false || integer(status.totalUsers) > request.acceptance.userIds.length || integer(status.processedUsers) > request.acceptance.userIds.length) fail()
      if (status.status === 2) {
        if (status.completedAt === null || status.totalUsers !== request.acceptance.userIds.length || status.processedUsers !== request.acceptance.userIds.length) fail()
        exactIsoTimestampInstant(status.completedAt); exactIsoTimestampInstant(status.createdAt)
        const ids = await this.#read(() => this.#client.getEventInviteTargetUserIds!(invite.code, options), options)
        if (!Array.isArray(ids) || ids.some(value => id(value) !== value) || new Set(ids).size !== ids.length || !isDeepStrictEqual(ids, request.acceptance.userIds)) fail()
        return
      }
      if (status.status === 3 || status.completedAt !== null) fail()
      if (attempt + 1 < INVITE_LIMITS.targetUsersPollAttempts) {
        await this.#sleep(INVITE_LIMITS.targetUsersPollIntervalMs, options.signal)
        abort(options)
      }
    }
    fail()
  }

  async #verify(invite: DiscordInviteSummary, before: Review, botId: string, request: NormalizedSelectedInviteCreationRequest, options: RequestOptions): Promise<void> {
    const query = inviteRecord(await this.#read(() => isEvent(request)
      ? this.#client.getEventInvite!(invite.code, request.eventAssociation.scheduledEventId, options)
      : this.#client.getSpecialInvite!(invite.code, options), options))
    if (inviteIdentity(query, request) !== invite.code || exactIsoTimestampInstant(own(query, "expires_at")) !== exactIsoTimestampInstant(invite.expiresAt)) fail()
    if (Object.hasOwn(query, "created_at") && exactIsoTimestampInstant(query.created_at) !== exactIsoTimestampInstant(invite.createdAt)) fail()
    const explicitRoles = rawRoles(query), expectedRoles = invite.roleIds
    if (explicitRoles !== null && !isDeepStrictEqual(explicitRoles, expectedRoles)) fail()
    for (const [field, expected] of [["max_age", request.maxAgeSeconds], ["max_uses", request.maxUses], ["temporary", request.temporaryMembership], ["uses", 0], ["flags", 0]] as const) {
      if (Object.hasOwn(query, field) && query[field] !== expected) fail()
    }
    if (Object.hasOwn(query, "inviter") && id(own(object(query.inviter), "id")) !== botId) fail()
    if (isEvent(request)) {
      if (before.target.kind !== "event") fail()
      assertEventInviteExpansion(before.target.event, snapshotEventInviteExpansion(own(query, "guild_scheduled_event"), { guildId: request.guildId, channelId: request.channelId, scheduledEventId: request.eventAssociation.scheduledEventId }))
    }
    if (request.acceptance.kind === "exact-users" || request.roleAssignment.kind === "grant" && explicitRoles === null) {
      const inventory = await this.#read(() => this.#client.listGuildEventInvites!(request.guildId, options), options)
      if (!Array.isArray(inventory) || inventory.length > INVITE_LIMITS.inventory) fail()
      const matches = inventory.filter(raw => own(object(raw), "code") === invite.code)
      if (matches.length !== 1) fail()
      const observed = createdInvite(matches[0], botId, request)
      if (!isDeepStrictEqual({ ...observed, createdAt: exactIsoTimestampInstant(observed.createdAt), expiresAt: exactIsoTimestampInstant(observed.expiresAt) }, { ...invite, createdAt: exactIsoTimestampInstant(invite.createdAt), expiresAt: exactIsoTimestampInstant(invite.expiresAt) })) fail()
    }
    await this.#acceptance(invite, request, options)
  }

  async #execute(applicationId: string, botId: string, request: NormalizedSelectedInviteCreationRequest, digest: string, options: RequestOptions): Promise<SelectedInviteCreationResult> {
    let baseline: Review
    try { baseline = await this.#review(applicationId, botId, request, options) } catch (error) { throw new InviteCreationPlanChangedError(digest, selectedFailure(request, error)) }
    if (baseline.plan.digest !== digest) throw new InviteCreationPlanChangedError(digest, baseline.plan.digest)
    const proof = this.#requestProof(applicationId, botId, request)
    let activityId: string
    try { activityId = this.#randomId() } catch { fail(request) }
    if (typeof activityId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(activityId)) fail(request)
    const timestamp = this.#timestamp(request)
    const pending: OperationReceipt = freeze({ activityId, error: null, guildId: request.guildId, kind: "invite-creation", operationKeyHash: request.operationKeyHash, planDigest: digest, resourceId: null, schemaVersion: 1, status: "pending", timestamp, verification: null })
    let reserved = false, dispatched = false, acknowledged = false, written = false
    let inviteRef: string | null = null, file: PrivateCapabilityFileReservation | undefined
    let pendingRecorded = false
    try {
      abort(options)
      const reservation = captureEventInviteValue(await this.#store.reserve(pending))
      if (!reservation || Object.keys(reservation).length !== 2 || reservation.created !== true || !isDeepStrictEqual(reservation.receipt, pending)) throw new InviteCreationOperationConflictError(null)
      reserved = true
      await this.#activity.append(this.#activityEntry(pending, request, "pending", timestamp, null, false, null))
      pendingRecorded = true
      let fresh = await this.#review(applicationId, botId, request, options, pending)
      if (fresh.plan.digest !== digest) fail()
      file = await reservePrivateCapabilityFile(request.outputFile, this.#roots, this.#fs, SELECTED_CAPABILITY_FILE_BYTES)
      fresh = await this.#review(applicationId, botId, request, options, pending, file)
      if (fresh.plan.digest !== digest) fail()
      const input: CreateChannelInviteInput = freeze({ maxAgeSeconds: request.maxAgeSeconds, maxUses: request.maxUses,
        roleIds: request.roleAssignment.kind === "grant" ? [...request.roleAssignment.roleIds] : [],
        targetUserIds: request.acceptance.kind === "exact-users" ? [...request.acceptance.userIds] : null,
        temporaryMembership: request.temporaryMembership })
      let dispatch: () => Promise<unknown>
      if (isEvent(request)) {
        const mutate = this.#client.createChannelEventInvite!.bind(this.#client)
        dispatch = () => mutate(request.channelId, input, request.auditReason, options)
      } else {
        const mutate = this.#client.createChannelSpecialInvite!.bind(this.#client)
        const selectedInput: CreateChannelSpecialInviteInput = freeze({ ...input, specialTarget: isStream(request) ? { kind: "stream", userId: request.specialTarget.userId } : { kind: "embedded-application", applicationId: request.specialTarget.applicationId } })
        dispatch = () => mutate(request.channelId, selectedInput, request.auditReason, options)
      }
      await this.#owned(pending, proof, applicationId, botId, request)
      abort(options)
      dispatched = true
      const response = await dispatch()
      acknowledged = true
      const raw = captureEventInviteValue(response)
      const knownCode = knownInviteCode(inviteRecord(raw), request)
      inviteRef = createInviteReference(this.#key, request.guildId, knownCode)
      abort(options)
      const invite = createdInvite(raw, botId, request)
      await this.#verify(invite, baseline, botId, request, options)
      const final = await this.#review(applicationId, botId, request, options, pending, file)
      if (final.plan.digest !== digest) fail()
      if (baseline.target.kind === "event" && final.target.kind === "event") assertEventInviteEventsMatch(baseline.target.event, final.target.event)
      else if (baseline.target.kind === "stream" && final.target.kind === "stream") assertStreamInviteVoiceMatches(baseline.target.voice, final.target.voice)
      else if (baseline.target.kind === "embedded-application" && final.target.kind === "embedded-application") assertEmbeddedInviteApplicationsMatch(baseline.target.application, final.target.application)
      else fail()
      const content = selectedCapabilityContent(invite, request)
      await this.#owned(pending, proof, applicationId, botId, request)
      abort(options)
      await file.write(content)
      written = true
    } catch (error) {
      const failure = selectedFailure(request, error)
      const statusCode = apiStatus(error)
      const definite = !dispatched || !acknowledged && statusCode !== null && statusCode < 500 && statusCode !== 408 && statusCode !== 429
      const status = definite ? "failed" : "uncertain"
      const terminalTimestamp = new Date(nativeNow()).toISOString()
      const terminal: OperationReceipt = { ...pending, error: failure, resourceId: status === "uncertain" ? inviteRef : null, status, timestamp: terminalTimestamp }
      if (file && !written) { try { await file.discard() } catch {} }
      let operationRecordError: string | null = null
      if (reserved) {
        try {
          const finish = this.#store.finish.bind(this.#store)
          await this.#owned(pending, proof, applicationId, botId, request)
          await finish(terminal)
        } catch { operationRecordError = selectedRecordFailure(request) }
      }
      let activityRecordError: string | null = null
      if (reserved) {
        try { await this.#activity.append(this.#activityEntry(pending, request, status, terminalTimestamp, status === "uncertain" ? inviteRef : null, written, failure)) } catch { activityRecordError = selectedRecordFailure(request) }
      }
      throw new InviteCreationExecutionError(`Discord ${selectedLabel(request)} invite creation did not complete with verified private delivery`, {
        ...this.#baseResult(request, digest), activityId, capabilityFileWritten: written, inviteRef,
        status: !pendingRecorded && reserved ? "blocked-audit-failed" : status,
        error: failure, operationRecordError, activityRecordError,
      })
    }
    const commonResult = { ...this.#baseResult(request, digest), activityId, capabilityFileWritten: true as const, inviteRef: inviteRef!, status: "completed" as const, verified: true as const }
    const result: SelectedInviteCreationResult = isEvent(request) ? {
      ...commonResult,
      eventAssociation: request.eventAssociation,
      eventProof: { association: "url-query", eventQueryMatched: true, nativeEventReadbackMatched: true, recipientEligibilityVerified: false, independentOptionalMetadata: "reported-or-unavailable" },
    } : isStream(request) ? {
      ...commonResult,
      specialTarget: request.specialTarget,
      streamProof: { targetType: 1, targetResponseMatched: true, targetReadbackMatched: true, voiceReadbackMatched: true, uninterruptedStreamVerified: false, subjectConsentVerified: false, recipientEligibilityVerified: false, independentOptionalMetadata: "reported-or-unavailable" },
    } : {
      ...commonResult,
      specialTarget: request.specialTarget,
      embeddedProof: { targetType: 2, targetResponseMatched: true, targetReadbackMatched: true, applicationReadbackMatched: true, recipientEligibilityVerified: false, guildEligibilityVerified: false, regionEligibilityVerified: false, installationVerified: false, launchVerified: false, independentOptionalMetadata: "reported-or-unavailable" },
    }
    const completedTimestamp = new Date(nativeNow()).toISOString()
    const complete: OperationReceipt = { ...pending, resourceId: inviteRef, status: "completed", timestamp: completedTimestamp, verification: "match" }
    try {
      const finish = this.#store.finish.bind(this.#store)
      await this.#owned(pending, proof, applicationId, botId, request)
      await finish(complete)
    } catch {
      throw new InviteCreationExecutionError(`Discord ${selectedLabel(request)} invite delivery completed but its receipt was not confirmed`, { ...result, status: "completed-operation-record-failed", error: selectedRecordFailure(request) })
    }
    try { await this.#activity.append(this.#activityEntry(pending, request, "completed", completedTimestamp, inviteRef, true, null)) } catch {
      throw new InviteCreationExecutionError(`Discord ${selectedLabel(request)} invite delivery completed but its activity was not confirmed`, { ...result, status: "completed-audit-failed", error: selectedRecordFailure(request) })
    }
    return freeze(result)
  }

  #baseResult(request: NormalizedSelectedInviteCreationRequest, digest: string) {
    return { acceptance: acceptance(request), channelId: request.channelId, guildId: request.guildId, inviteRef: null as string | null,
      operationKeyHash: request.operationKeyHash, outputFile: request.outputFile, planDigest: digest, roleAssignment: assignment(request), schemaVersion: SCHEMA_VERSION }
  }
}
