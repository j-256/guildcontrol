import { createHmac, randomUUID } from "node:crypto"

import type { ActivityStore } from "./activity-log.js"
import type { DiscordClient } from "./discord-client.js"
import { DiscordApiError, GuildFeatureExecutionError, WriteCoordinationQuarantinedError } from "./errors.js"
import type { GuildCommunityService } from "./guild-community-service.js"
import {
  assertGuildFeatureId, guildFeatureBody, guildFeatureState, normalizeGuildFeatureChangeRequest,
  type GuildFeatureAuthorityEvidence, type GuildFeatureChangeRequest, type GuildFeatureChanges, type GuildFeatureGuildEvidence,
  type GuildFeatureState, type GuildFeatureTopologyEvidence, type NormalizedGuildFeatureChangeRequest,
} from "./guild-features.js"
import { captureGuildFeatureReceipt, sameGuildFeatureReceipt, guildFeatureActivity, guildFeatureMask, guildFeatureTargets, GUILD_FEATURE_KIND, type GuildFeatureFailureCode, type GuildFeatureOperationReceipt } from "./guild-feature-proof.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { stableString } from "./normalize.js"
import type { OperationStore } from "./operation-store.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, requireReviewedPlanDigest } from "./reviewed-plan.js"
import type { RequestOptions } from "./types.js"
import type { WriteCoordinator } from "./write-coordination.js"

interface Identity { schemaVersion: 1; applicationId: string; botId: string; guildId: string }
type Routing = Pick<GuildFeatureGuildEvidence, "rulesChannelId" | "publicUpdatesChannelId" | "safetyAlertsChannelId">
export interface GuildFeatureAuditResult extends Identity {
  status: "ok"
  current: GuildFeatureState
  featureCount: number
  preservationComplete: boolean
  administrator: boolean
  manageGuild: boolean
  warnings: string[]
}
export interface GuildFeatureChangePlan extends Identity {
  status: "planned" | "already-current"
  operationKeyHash: string
  requestDigest: string
  digest: string
  reviewProof: string
  current: GuildFeatureState
  desired: GuildFeatureState
  changes: GuildFeatureChanges
  routingToClear: Routing | null
  requiredPermission: "ADMINISTRATOR" | "MANAGE_GUILD"
  topology: GuildFeatureTopologyEvidence | null
  featureCount: number
  writeRequired: boolean
  warnings: string[]
}
interface ExecutionIdentity extends Identity { operationKeyHash: string; planDigest: string; activityId: string | null }
export interface GuildFeatureChangeResult extends ExecutionIdentity {
  status: "completed" | "already-current"
  verification: "match" | "not-required"
}
export interface GuildFeatureFailureResult extends ExecutionIdentity {
  status: "failed" | "uncertain" | "record-failed"
  error: GuildFeatureFailureCode
  mutationAttempted: boolean
  responseMatched: boolean
  readbackMatched: boolean
  terminalRecorded: boolean
  auditRecorded: boolean
}
export interface GuildFeatureVerificationResult extends Identity { status: "match" | "drift" | "unproven" }
export interface GuildFeatureServiceOptions {
  policy: Pick<ScopePolicy, "assertGuildFeatureAuditable" | "assertGuildFeatureChangeable"> & Partial<Pick<ScopePolicy, "assertGuildFeatureTopologyReadable">>
  community: Pick<GuildCommunityService, "inspectFeatureAuthority">
  client: Pick<DiscordClient, "modifyGuildFeatures">
  activityStore: ActivityStore
  operationStore: OperationStore
  writeCoordinator: WriteCoordinator
  verificationKey: Uint8Array
  clock?: () => Date
  randomId?: () => string
  planKey?: Uint8Array
}
export const GUILD_FEATURE_WARNINGS = Object.freeze({
  collateral: "Discord may change undocumented dependent features. Verification requires all modeled effects to match the review.",
  communityEnabled: "Disabling Community clears the reviewed routing references. Dependent functionality may become unavailable. Later recovery is unverified.",
  discoveryEnabled: "Discovery eligibility and placement depend on Discord.",
  invitesDisabled: "The invite feature does not establish effective admission or change incident deadlines.",
  raidAlertsDisabled: "The raid-alert flag controls notifications. Other raid protections and client rendering are outside this proof.",
})
export function guildFeatureWarnings(changes?: GuildFeatureChanges): string[] {
  return Object.entries(GUILD_FEATURE_WARNINGS)
    .filter(([field]) => field === "collateral" || changes === undefined || Object.hasOwn(changes, field))
    .map(([, warning]) => warning)
}
function fail(): never { throw new RangeError("Guild feature change lacks matching reviewed evidence") }
function identity(applicationId: string, botId: string, guildId: string): Identity {
  for (const id of [applicationId, botId, guildId]) assertGuildFeatureId(id)
  return { schemaVersion: 1, applicationId, botId, guildId }
}
function keyed(key: Uint8Array, domain: string, payload: unknown): string {
  return "hmac-sha256:" + createHmac("sha256", key).update(`guildcontrol-guild-feature-${domain}.v1\0`).update(stableString(payload)).digest("hex")
}
export function guildFeatureReviewProof(key: Uint8Array, reviewed: Omit<GuildFeatureChangePlan, "reviewProof">): string {
  return keyed(key, "review", reviewed)
}
export function guildFeatureVerificationKey(token: string): Uint8Array {
  if (typeof token !== "string" || !token.length) fail()
  return createHmac("sha256", token).update("guildcontrol-guild-feature-verification-key.v1\0").digest()
}

function captureRequest(key: Uint8Array, applicationId: string, botId: string, authored: GuildFeatureChangeRequest) {
  const request = normalizeGuildFeatureChangeRequest(authored)
  const ids = identity(applicationId, botId, request.guildId)
  return { request, identity: ids, requestDigest: keyed(key, "request", { ids, request }) }
}
export function guildFeatureRequestDigest(key: Uint8Array, applicationId: string, botId: string, authoredRequest: GuildFeatureChangeRequest): string {
  return captureRequest(key, applicationId, botId, authoredRequest).requestDigest
}

interface Context {
  identity: Identity
  request: NormalizedGuildFeatureChangeRequest
  options: RequestOptions
  requestDigest: string
  selectionMask: number
  requireTopology: boolean
}
interface BuiltPlan {
  plan: GuildFeatureChangePlan
  expected: GuildFeatureGuildEvidence
  beforeFeatures: string[]
  effectDigest: string
}
class PendingOwnershipError extends Error {}
const REFUSAL_STATUSES = new Set([400, 401, 403, 404, 405, 413, 415, 422, 429])
export class GuildFeatureService {
  readonly #deps: GuildFeatureServiceOptions
  readonly #key: Uint8Array
  readonly #planKey: Uint8Array
  readonly #clock: () => Date
  readonly #randomId: () => string

  constructor(options: GuildFeatureServiceOptions) {
    if (!(options.verificationKey instanceof Uint8Array) || options.verificationKey.length < 32) fail()
    this.#deps = { ...options }
    this.#key = Uint8Array.from(options.verificationKey)
    this.#planKey = Uint8Array.from(options.planKey ?? createReviewedPlanKey())
    this.#clock = options.clock ?? (() => new Date())
    this.#randomId = options.randomId ?? randomUUID
  }

  #context(applicationId: string, botId: string, authored: GuildFeatureChangeRequest, options: RequestOptions): Context {
    const captured = captureRequest(this.#key, applicationId, botId, authored)
    return {
      ...captured, options: captureNativeRequestOptions(options),
      selectionMask: guildFeatureMask(captured.request.changes),
      requireTopology: Object.hasOwn(captured.request.changes, "communityEnabled"),
    }
  }

  #guard(ids: Identity, options: RequestOptions, write: boolean, requireTopology = false): void {
    this.#deps.policy.assertGuildFeatureAuditable(ids.guildId)
    if (write) this.#deps.policy.assertGuildFeatureChangeable(ids.guildId)
    if (requireTopology) {
      if (typeof this.#deps.policy.assertGuildFeatureTopologyReadable !== "function") fail()
      this.#deps.policy.assertGuildFeatureTopologyReadable(ids.guildId)
    }
    if (options.signal?.aborted) fail()
  }

  async #read(ids: Identity, options: RequestOptions, requireTopology: boolean, write: boolean): Promise<GuildFeatureAuthorityEvidence> {
    this.#guard(ids, options, write, requireTopology)
    const result = await this.#deps.community.inspectFeatureAuthority(ids.applicationId, ids.botId, ids.guildId, { requireTopology }, options)
    this.#guard(ids, options, write, requireTopology)
    if (result.guild.id !== ids.guildId || requireTopology !== (result.topology !== null)) fail()
    return result
  }

  async get(applicationId: string, botId: string, guildId: string, options: RequestOptions = {}): Promise<GuildFeatureAuditResult> {
    const ids = identity(applicationId, botId, guildId)
    const captured = captureNativeRequestOptions(options)
    const evidence = await this.#read(ids, captured, false, false)
    this.#guard(ids, captured, false)
    return { ...ids, status: "ok", current: guildFeatureState(evidence.guild.features), featureCount: evidence.guild.features.length,
      preservationComplete: evidence.guild.preserved.complete, administrator: evidence.administrator, manageGuild: evidence.manageGuild, warnings: guildFeatureWarnings() }
  }

  #effect(context: Context, guild: GuildFeatureGuildEvidence, topology: GuildFeatureTopologyEvidence | null): string {
    return keyed(this.#key, "effect", { identity: context.identity, requestDigest: context.requestDigest, guild, topology })
  }

  async #build(context: Context): Promise<BuiltPlan> {
    const { identity: ids, options, requireTopology, request } = context
    const evidence = await this.#read(ids, options, requireTopology, true)
    const { guild, topology } = evidence
    const requiredPermission = requireTopology || Object.hasOwn(request.changes, "discoveryEnabled") ? "ADMINISTRATOR" : "MANAGE_GUILD"
    if (!guild.preserved.complete || !(requiredPermission === "ADMINISTRATOR" ? evidence.administrator : evidence.manageGuild)) fail()
    const body = guildFeatureBody({ beforeFeatures: guild.features, changes: request.changes })
    const routingToClear = requireTopology ? { rulesChannelId: guild.rulesChannelId, publicUpdatesChannelId: guild.publicUpdatesChannelId, safetyAlertsChannelId: guild.safetyAlertsChannelId } : null
    const expected = { ...guild, features: body.features, ...(requireTopology ? { rulesChannelId: null, publicUpdatesChannelId: null, safetyAlertsChannelId: null } : {}) }
    const effectDigest = this.#effect(context, expected, topology)
    const writeRequired = stableString(guild) !== stableString(expected)
    const display: Omit<GuildFeatureChangePlan, "digest" | "reviewProof"> = {
      ...ids, status: writeRequired ? "planned" : "already-current", operationKeyHash: request.operationKeyHash,
      requestDigest: context.requestDigest, current: guildFeatureState(guild.features), desired: guildFeatureState(expected.features),
      changes: request.changes, routingToClear, requiredPermission, topology, featureCount: guild.features.length,
      writeRequired, warnings: guildFeatureWarnings(request.changes),
    }
    const digest = keyed(this.#planKey, "plan", { display, effectDigest, guild, authorityDigest: evidence.authorityDigest })
    const reviewed = { ...display, digest }
    return { expected, beforeFeatures: guild.features, effectDigest, plan: { ...reviewed, reviewProof: guildFeatureReviewProof(this.#key, reviewed) } }
  }

  async #unreserved(context: Context): Promise<void> {
    this.#guard(context.identity, context.options, true, context.requireTopology)
    if (await this.#deps.operationStore.get(GUILD_FEATURE_KIND, context.request.operationKeyHash) !== undefined) fail()
    this.#guard(context.identity, context.options, true, context.requireTopology)
  }

  async plan(applicationId: string, botId: string, request: GuildFeatureChangeRequest, options: RequestOptions = {}): Promise<GuildFeatureChangePlan> {
    const context = this.#context(applicationId, botId, request, options)
    await this.#unreserved(context)
    const { plan } = await this.#build(context)
    await this.#unreserved(context)
    return plan
  }

  async checkNoOp(applicationId: string, botId: string, request: GuildFeatureChangeRequest, planDigest: string, options: RequestOptions = {}): Promise<GuildFeatureChangeResult> {
    requireReviewedPlanDigest(planDigest)
    const plan = await this.plan(applicationId, botId, request, options)
    if (plan.digest !== planDigest || plan.writeRequired) fail()
    return { ...identity(applicationId, botId, plan.guildId), operationKeyHash: plan.operationKeyHash, planDigest, activityId: null, status: "already-current", verification: "not-required" }
  }

  async #owned(expected: GuildFeatureOperationReceipt): Promise<void> {
    try {
      const current = captureGuildFeatureReceipt(await this.#deps.operationStore.get(GUILD_FEATURE_KIND, expected.operationKeyHash))
      if (!sameGuildFeatureReceipt(current, expected)) throw new PendingOwnershipError()
    } catch { throw new PendingOwnershipError() }
  }

  #receiptProof(receipt: GuildFeatureOperationReceipt): string {
    return keyed(this.#key, "receipt", { ...receipt, receiptProof: null })
  }

  #authenticatedCompletion(receipt: GuildFeatureOperationReceipt, context: Context): boolean {
    return receipt.status === "completed" && receipt.applicationId === context.identity.applicationId
      && receipt.botId === context.identity.botId && receipt.guildId === context.identity.guildId
      && receipt.operationKeyHash === context.request.operationKeyHash && receipt.selectionMask === context.selectionMask
      && receipt.requestDigest === context.requestDigest && receipt.receiptProof === this.#receiptProof(receipt)
  }

  async #commit(context: Context, built: BuiltPlan, modify: DiscordClient["modifyGuildFeatures"]): Promise<{ receipt: GuildFeatureOperationReceipt; duplicate: boolean }> {
    const { identity: ids, options, request } = context
    const planDigest = built.plan.digest
    const execution = { ...ids, operationKeyHash: request.operationKeyHash, planDigest, activityId: this.#randomId() }
    const pending = captureGuildFeatureReceipt({ ...execution, kind: GUILD_FEATURE_KIND, timestamp: this.#clock().toISOString(), resourceId: ids.guildId,
      requestDigest: context.requestDigest, selectionMask: context.selectionMask, effectDigest: built.effectDigest, receiptProof: null, status: "pending", verification: null, error: null })
    const progress = { mutationAttempted: false, responseMatched: false, readbackMatched: false, terminalRecorded: false, auditRecorded: false }
    let reserved = false
    let stage: "reservation" | "pending-audit" | "precondition" | "mutation" | "readback" | "terminal" = "reservation"
    const owned = async () => {
      await this.#owned(pending)
      this.#guard(ids, options, true, context.requireTopology)
    }
    try {
      this.#guard(ids, options, true, context.requireTopology)
      const reservation = await this.#deps.operationStore.reserve(pending)
      const reservedRow = captureGuildFeatureReceipt(reservation.receipt)
      if (reservation.created === false && this.#authenticatedCompletion(reservedRow, context)
        && reservedRow.planDigest === planDigest && reservedRow.effectDigest === built.effectDigest) {
        // A concurrent confirmation can reach exclusive coordination after the reviewed write has settled
        await this.#owned(reservedRow)
        this.#guard(ids, options, true, context.requireTopology)
        return { receipt: reservedRow, duplicate: true }
      }
      if (reservation.created !== true || !sameGuildFeatureReceipt(reservedRow, pending)) throw new PendingOwnershipError()
      reserved = true
      await owned()
      stage = "pending-audit"
      await this.#deps.activityStore.append(guildFeatureActivity(pending))
      stage = "precondition"
      await owned()
      const final = await this.#build(context)
      await owned()
      if (!final.plan.writeRequired || final.plan.digest !== planDigest) fail()
      this.#guard(ids, options, true, context.requireTopology)
      stage = "mutation"
      progress.mutationAttempted = true
      const response = await modify(ids.guildId, { beforeFeatures: final.beforeFeatures, changes: request.changes }, request.reviewReason, options)
      const responseMatches = stableString(response) === stableString(built.expected)
      await owned()
      if (!responseMatches) fail()
      progress.responseMatched = true
      stage = "readback"
      const independent = await this.#read(ids, options, context.requireTopology, true)
      await owned()
      if (!independent.guild.preserved.complete || this.#effect(context, independent.guild, independent.topology) !== built.effectDigest) fail()
      progress.readbackMatched = true
      stage = "terminal"
      const terminal: GuildFeatureOperationReceipt = { ...pending, status: "completed", verification: "match" }
      const completed = captureGuildFeatureReceipt({ ...terminal, receiptProof: this.#receiptProof(terminal) })
      await this.#deps.activityStore.append(guildFeatureActivity(completed))
      progress.auditRecorded = true
      await owned()
      await this.#deps.operationStore.finish(completed)
      progress.terminalRecorded = true
      await this.#owned(completed)
      this.#guard(ids, options, true, context.requireTopology)
      return { receipt: completed, duplicate: false }
    } catch (cause) {
      const refused = stage === "mutation" && cause instanceof DiscordApiError && REFUSAL_STATUSES.has(cause.status)
      const uncertain = progress.mutationAttempted && !refused
      let error: GuildFeatureFailureCode = cause instanceof PendingOwnershipError ? "ownership-lost" : refused ? "refused"
        : stage === "reservation" || stage === "pending-audit" || stage === "terminal" ? "record-unavailable" : uncertain ? "mutation-unproven" : "precondition"
      let status: GuildFeatureFailureResult["status"] = stage === "terminal" || stage === "pending-audit" || stage === "reservation" ? "record-failed" : uncertain ? "uncertain" : "failed"
      if (reserved && stage !== "terminal" && !(cause instanceof PendingOwnershipError)) {
        const terminal: GuildFeatureOperationReceipt = { ...pending, status: uncertain ? "uncertain" : "failed", error }
        try {
          await this.#owned(pending)
          await this.#deps.activityStore.append(guildFeatureActivity(terminal))
          progress.auditRecorded = true
          await this.#owned(pending)
          await this.#deps.operationStore.finish(terminal)
          progress.terminalRecorded = true
          await this.#owned(terminal)
        } catch (recordError) {
          status = "record-failed"
          error = recordError instanceof PendingOwnershipError ? "ownership-lost" : "record-unavailable"
        }
      }
      throw new GuildFeatureExecutionError({ ...execution, activityId: reserved ? execution.activityId : null, status, error, ...progress })
    }
  }

  async execute(applicationId: string, botId: string, request: GuildFeatureChangeRequest, planDigest: string, options: RequestOptions = {}): Promise<GuildFeatureChangeResult> {
    const method = this.#deps.client.modifyGuildFeatures
    if (typeof method !== "function") fail()
    const modify = method.bind(this.#deps.client)
    requireReviewedPlanDigest(planDigest)
    const context = this.#context(applicationId, botId, request, options)
    await this.#unreserved(context)
    const built = await this.#build(context)
    if (!built.plan.writeRequired || built.plan.digest !== planDigest) fail()
    try {
      let duplicate = false
      const receipt = await this.#deps.writeCoordinator.run({
        kind: GUILD_FEATURE_KIND, operationKeyHash: context.request.operationKeyHash, planDigest,
        targets: guildFeatureTargets(context.identity.guildId, context.selectionMask),
      }, async () => {
        const completion = await this.#commit(context, built, modify)
        duplicate = completion.duplicate
        return completion.receipt
      })
      if (duplicate) fail()
      const completed = captureGuildFeatureReceipt(receipt)
      if (!this.#authenticatedCompletion(completed, context) || completed.planDigest !== planDigest || completed.effectDigest !== built.effectDigest) fail()
      return { ...context.identity, activityId: completed.activityId, operationKeyHash: context.request.operationKeyHash,
        planDigest, status: "completed", verification: "match" }
    } catch (error) {
      if (error instanceof WriteCoordinationQuarantinedError && error.cause instanceof GuildFeatureExecutionError) throw error.cause
      throw error
    }
  }

  async verify(applicationId: string, botId: string, request: GuildFeatureChangeRequest, options: RequestOptions = {}): Promise<GuildFeatureVerificationResult> {
    const context = this.#context(applicationId, botId, request, options)
    const { identity: ids } = context
    this.#guard(ids, context.options, false, context.requireTopology)
    const neutral = { ...ids, status: "unproven" } as const
    let receipt: GuildFeatureOperationReceipt
    try {
      receipt = captureGuildFeatureReceipt(await this.#deps.operationStore.get(GUILD_FEATURE_KIND, context.request.operationKeyHash))
    } catch { this.#guard(ids, context.options, false, context.requireTopology); return neutral }
    this.#guard(ids, context.options, false, context.requireTopology)
    if (!this.#authenticatedCompletion(receipt, context)) return neutral
    try {
      const fresh = await this.#read(ids, context.options, context.requireTopology, false)
      await this.#owned(receipt)
      this.#guard(ids, context.options, false, context.requireTopology)
      if (!fresh.guild.preserved.complete) return neutral
      return { ...ids, status: this.#effect(context, fresh.guild, fresh.topology) === receipt.effectDigest ? "match" : "drift" }
    } catch { this.#guard(ids, context.options, false, context.requireTopology); return neutral }
  }
}
