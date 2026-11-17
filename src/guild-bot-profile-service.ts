import { randomUUID } from "node:crypto"
import { isAbsolute } from "node:path"
import type { ActivityStore, GuildBotProfileActivityEntry } from "./activity-log.js"
import {
  BotProfileImageFileError,
  readBotProfileImageFileSnapshot,
  type BotProfileImageFileReview,
  type BotProfileImageFileSnapshot,
} from "./bot-profile-file.js"
import { CONNECTOR_LIMITS, DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import { encodeDiscordAuditReason, type DiscordClient } from "./discord-client.js"
import {
  DiscordApiError,
  GuildBotProfileEvidenceError,
  GuildBotProfileExecutionError,
  GuildBotProfileOperationConflictError,
  GuildBotProfilePlanChangedError,
  PolicyError,
} from "./errors.js"
import type { DiscordGuildBotProfile, ModifyCurrentGuildBotProfileInput } from "./guild-bot-profile.js"
import { operationKeyHash, type OperationReceipt, type OperationStore } from "./operation-store.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, REVIEWED_PLAN_DIGEST_PATTERN, reviewedPlanDigest } from "./reviewed-plan.js"
import type { RequestOptions } from "./types.js"

export const GUILD_BOT_PROFILE_FIELDS = ["avatar", "banner"] as const
export type GuildBotProfileField = typeof GUILD_BOT_PROFILE_FIELDS[number]
export type GuildBotImageChange = { action: "clear" } | { action: "set"; filePath: string }
export interface GuildBotProfileChangeRequest {
  guildId: string
  avatar?: GuildBotImageChange
  banner?: GuildBotImageChange
  auditReason: string
  operationKey: string
}
export interface NormalizedGuildBotProfileChangeRequest {
  guildId: string
  avatar?: GuildBotImageChange
  banner?: GuildBotImageChange
  auditReason: string
  operationKeyHash: string
}
export interface GuildBotProfilePresentation {
  avatar: { overridePresent: boolean; animated: boolean }
  banner: { overridePresent: boolean; animated: boolean }
}
export interface GuildBotProfilePrivacy {
  persistence: "content-free-records-only"
  omittedFields: readonly string[]
}
export interface GuildBotProfileAuditResult {
  applicationId: string
  botId: string
  guildId: string
  profile: GuildBotProfilePresentation
  unknownMemberFieldCount: number
  unknownUserFieldCount: number
  privacy: GuildBotProfilePrivacy
  schemaVersion: number
  status: "ok"
}
export interface GuildBotProfilePlanFile {
  contentDigest: string
  review: Omit<BotProfileImageFileReview, "canonicalPath">
}
export interface GuildBotProfileChangePlan {
  applicationId: string
  botId: string
  guildId: string
  requestedFields: GuildBotProfileField[]
  changedFields: GuildBotProfileField[]
  current: GuildBotProfilePresentation
  desired: GuildBotProfilePresentation
  files: { avatar: GuildBotProfilePlanFile | null; banner: GuildBotProfilePlanFile | null }
  auditReason: string
  createdAt: string
  operationKeyHash: string
  digest: string
  status: "already-current" | "planned"
  writeRequired: boolean
  privacy: GuildBotProfilePrivacy
  unknownMemberFieldCount: number
  unknownUserFieldCount: number
  verification: {
    imageByteEquality: "not-observable"
    mutationResponse: "strict-self-member"
    readback: "independent-exact-hashes"
  }
  limits: { maximumImageBytes: number; maximumAggregateImageBytes: number }
  risks: string[]
  warnings: string[]
  schemaVersion: number
}
export interface GuildBotProfileChangeResult {
  activityId: string | null
  applicationId: string
  botId: string
  guildId: string
  changedFields: GuildBotProfileField[]
  observed: GuildBotProfilePresentation
  operationKeyHash: string
  planDigest: string
  schemaVersion: number
  status: "already-current" | "completed"
}
export interface GuildBotProfileServiceOptions {
  activityStore: ActivityStore
  client: Pick<DiscordClient, "getCurrentApplication" | "getGuild">
    & Partial<Pick<DiscordClient, "getGuildBotProfile" | "modifyCurrentGuildBotProfile">>
  fileRoots: readonly string[]
  operationStore: OperationStore
  policy: Pick<ScopePolicy, "assertGuildBotProfileAuditable" | "assertGuildBotProfileChangeAllowed">
  clock?: () => Date
  planKey?: Uint8Array
  randomId?: () => string
}
interface BuiltPlan {
  plan: GuildBotProfileChangePlan
  current: DiscordGuildBotProfile
  snapshots: { avatar: BotProfileImageFileSnapshot | null; banner: BotProfileImageFileSnapshot | null }
}
interface PendingProof {
  receipt: Readonly<OperationReceipt>
  requestDigest: string
  applicationId: string
  botId: string
}
const OPERATION_KIND = "guild-bot-profile-change"
const PLAN_DOMAIN = "guildcontrol-guild-bot-profile-plan.v1"
const REQUEST_DOMAIN = "guildcontrol-guild-bot-profile-request.v1"
const HASH_PATTERN = /^(?:a_)?[a-f0-9]{32}$/u
const EVIDENCE_REASONS = new Set(["identity", "avatar-evidence", "banner-evidence", "member-evidence", "unavailable"])
const STATE_UNAVAILABLE = "guild-bot-profile-state-unavailable"
const PROFILE_KEYS = ["guildId", "botId", "bot", "avatarHash", "bannerHash", "memberPreservationDigest", "unknownMemberFieldCount", "unknownUserFieldCount"]
const REQUEST_KEYS = ["guildId", "avatar", "banner", "auditReason", "operationKey"]
const PRIVACY = Object.freeze({
  persistence: "content-free-records-only" as const,
  omittedFields: Object.freeze(["raw-member-and-user-payloads", "avatar-and-banner-hashes", "member-preservation-witness", "file-paths", "filenames", "image-bytes", "image-urls", "raw-operation-key"]),
})
const TARGET_LOCKS = new Map<string, Promise<boolean>>()

function canonicalId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/u.test(value) && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}
function exactKeys(value: object, allowed: readonly string[]): boolean {
  return Reflect.ownKeys(value).every((key) => typeof key === "string" && allowed.includes(key))
}
function validUnicode(value: string): boolean {
  try { encodeURIComponent(value); return true } catch { return false }
}
export function normalizeGuildBotProfileChangeRequest(value: GuildBotProfileChangeRequest): NormalizedGuildBotProfileChangeRequest {
  if (!value || typeof value !== "object" || Array.isArray(value) || !exactKeys(value, REQUEST_KEYS)
    || !canonicalId(value.guildId) || !GUILD_BOT_PROFILE_FIELDS.some((field) => Object.hasOwn(value, field))) {
    throw new RangeError("Guild bot-profile changes require exact guild and supported explicit image fields")
  }
  if (typeof value.auditReason !== "string") throw new RangeError("Guild bot-profile audit reason is required")
  encodeDiscordAuditReason(value.auditReason)
  const result: NormalizedGuildBotProfileChangeRequest = { guildId: value.guildId, auditReason: value.auditReason, operationKeyHash: operationKeyHash(value.operationKey) }
  for (const field of GUILD_BOT_PROFILE_FIELDS) {
    if (!Object.hasOwn(value, field)) continue
    const change = value[field]
    if (!change || typeof change !== "object" || Array.isArray(change) || !Object.hasOwn(change, "action")) throw new RangeError("Guild bot-profile image change must be an exact set or clear intent")
    if (change.action === "clear" && exactKeys(change, ["action"])) result[field] = { action: "clear" }
    else if (change.action === "set" && exactKeys(change, ["action", "filePath"])
      && typeof change.filePath === "string" && isAbsolute(change.filePath)
      && change.filePath.length <= CONNECTOR_LIMITS.attachmentPathCharacters && change.filePath.trim() === change.filePath
      && !change.filePath.includes("\0") && validUnicode(change.filePath)) {
      result[field] = { action: "set", filePath: change.filePath }
    } else throw new RangeError("Guild bot-profile image change contains unsupported or invalid fields")
  }
  return result
}
function exactProfile(value: DiscordGuildBotProfile, guildId: string, botId: string): DiscordGuildBotProfile {
  if (!value || typeof value !== "object" || Array.isArray(value) || !exactKeys(value, PROFILE_KEYS)
    || Reflect.ownKeys(value).length !== PROFILE_KEYS.length || PROFILE_KEYS.some((key) => !Object.hasOwn(value, key))
    || value.guildId !== guildId || value.botId !== botId || value.bot !== true
    || !canonicalId(value.guildId) || !canonicalId(value.botId)) throw new GuildBotProfileEvidenceError("identity")
  if (!(value.avatarHash === null || typeof value.avatarHash === "string" && HASH_PATTERN.test(value.avatarHash))) throw new GuildBotProfileEvidenceError("avatar-evidence")
  if (!(value.bannerHash === null || typeof value.bannerHash === "string" && HASH_PATTERN.test(value.bannerHash))) throw new GuildBotProfileEvidenceError("banner-evidence")
  if (typeof value.memberPreservationDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(value.memberPreservationDigest)
    || !Number.isSafeInteger(value.unknownMemberFieldCount) || value.unknownMemberFieldCount < 0
    || !Number.isSafeInteger(value.unknownUserFieldCount) || value.unknownUserFieldCount < 0) throw new GuildBotProfileEvidenceError("member-evidence")
  return { ...value }
}
function imageState(hash: string | null) { return { overridePresent: hash !== null, animated: hash?.startsWith("a_") ?? false } }
function presentation(profile: DiscordGuildBotProfile): GuildBotProfilePresentation {
  return { avatar: imageState(profile.avatarHash), banner: imageState(profile.bannerHash) }
}
function publicFile(snapshot: BotProfileImageFileSnapshot | null): GuildBotProfilePlanFile | null {
  if (!snapshot) return null
  const { canonicalPath: _path, ...review } = snapshot.review
  return { contentDigest: snapshot.contentDigest, review }
}
function safeError(error: unknown): string {
  if (error instanceof DiscordApiError) {
    const status = Number.isSafeInteger(error.status) && error.status >= 100 && error.status <= 599 ? error.status : "unknown"
    const code = Number.isSafeInteger(error.code) && (error.code as number) >= 0 ? error.code : "unknown"
    return `DiscordApiError.${status}.${code}`
  }
  if (error instanceof GuildBotProfileEvidenceError) return EVIDENCE_REASONS.has(error.reasonCode)
    ? `GuildBotProfileEvidenceError.${error.reasonCode}` : "GuildBotProfileEvidenceError"
  if (error instanceof GuildBotProfilePlanChangedError) return "GuildBotProfilePlanChangedError"
  if (error instanceof GuildBotProfileOperationConflictError) return "GuildBotProfileOperationConflictError"
  if (error instanceof BotProfileImageFileError) return "BotProfileImageFileError"
  if (error instanceof PolicyError) return "PolicyError"
  if (error instanceof DOMException && error.name === "AbortError") return "AbortError"
  return "UnexpectedError"
}
function receiptView(receipt: OperationReceipt) {
  return { activityId: receipt.activityId, guildId: receipt.guildId, resourceId: receipt.resourceId, operationKeyHash: receipt.operationKeyHash, status: receipt.status }
}
function pendingMatches(actual: OperationReceipt | undefined, expected: Readonly<OperationReceipt>): boolean {
  return !!actual && expected.kind === OPERATION_KIND && expected.status === "pending"
    && expected.error === null && expected.verification === null && expected.schemaVersion === 1
    && Object.keys(actual).length === Object.keys(expected).length
    && (Object.keys(expected) as Array<keyof OperationReceipt>).every((key) => Object.hasOwn(actual, key) && actual[key] === expected[key])
}
function receipt(plan: GuildBotProfileChangePlan, activityId: string, status: OperationReceipt["status"], timestamp: string, error: string | null = null): OperationReceipt {
  return { activityId, guildId: plan.guildId, resourceId: plan.botId, kind: OPERATION_KIND, operationKeyHash: plan.operationKeyHash, planDigest: plan.digest, schemaVersion: 1, status, timestamp, error, verification: status === "completed" ? "match" : null }
}
function activity(plan: GuildBotProfileChangePlan, activityId: string, status: "pending" | "completed" | "failed" | "uncertain", timestamp: string, error: string | null = null): GuildBotProfileActivityEntry {
  return { applicationId: plan.applicationId, botId: plan.botId, guildId: plan.guildId, avatarChanged: plan.changedFields.includes("avatar"), bannerChanged: plan.changedFields.includes("banner"), id: activityId, kind: OPERATION_KIND, operationKeyHash: plan.operationKeyHash, planDigest: plan.digest, schemaVersion: SCHEMA_VERSION, status, timestamp, error, verification: status === "completed" ? "match" : null }
}
function validateTransition(current: DiscordGuildBotProfile, observed: DiscordGuildBotProfile, request: NormalizedGuildBotProfileChangeRequest, snapshots: BuiltPlan["snapshots"]): void {
  if (observed.memberPreservationDigest !== current.memberPreservationDigest) throw new GuildBotProfileEvidenceError("member-evidence")
  for (const field of GUILD_BOT_PROFILE_FIELDS) {
    const hashField = field === "avatar" ? "avatarHash" : "bannerHash"
    const actual = observed[hashField]
    const change = request[field]
    if (!change && actual !== current[hashField] || change?.action === "clear" && actual !== null
      || change?.action === "set" && (actual === null || actual.startsWith("a_") !== snapshots[field]!.review.animated)) {
      throw new GuildBotProfileEvidenceError(field === "avatar" ? "avatar-evidence" : "banner-evidence")
    }
  }
}
function sameProfile(left: DiscordGuildBotProfile, right: DiscordGuildBotProfile): boolean {
  return left.guildId === right.guildId && left.botId === right.botId && left.bot === right.bot
    && left.avatarHash === right.avatarHash && left.bannerHash === right.bannerHash
    && left.memberPreservationDigest === right.memberPreservationDigest
}

export class GuildBotProfileService {
  readonly #activityStore: ActivityStore
  readonly #client: GuildBotProfileServiceOptions["client"]
  readonly #roots: readonly string[]
  readonly #operationStore: OperationStore
  readonly #policy: GuildBotProfileServiceOptions["policy"]
  readonly #clock: () => Date
  readonly #key: Uint8Array
  readonly #randomId: () => string
  constructor(options: GuildBotProfileServiceOptions) {
    this.#activityStore = options.activityStore
    this.#client = options.client
    this.#roots = [...options.fileRoots]
    this.#operationStore = options.operationStore
    this.#policy = options.policy
    this.#clock = options.clock ?? (() => new Date())
    this.#key = options.planKey ?? createReviewedPlanKey()
    this.#randomId = options.randomId ?? randomUUID
  }
  async #evidence(applicationId: string, botId: string, guildId: string, options: RequestOptions) {
    if (!canonicalId(applicationId) || !canonicalId(botId) || !canonicalId(guildId)) throw new GuildBotProfileEvidenceError("identity")
    if (typeof this.#client.getGuildBotProfile !== "function") throw new GuildBotProfileEvidenceError("unavailable")
    options.signal?.throwIfAborted()
    const [application, guild, value] = await Promise.all([
      this.#client.getCurrentApplication(options), this.#client.getGuild(guildId, options), this.#client.getGuildBotProfile(guildId, botId, options),
    ])
    options.signal?.throwIfAborted()
    if (!application || application.id !== applicationId || !application.bot || application.bot.id !== botId
      || application.bot.bot !== true || application.bot.system === true || !guild || guild.id !== guildId || !canonicalId(guild.owner_id)) {
      throw new GuildBotProfileEvidenceError("identity")
    }
    return { current: exactProfile(value, guildId, botId), guild: { id: guild.id, ownerId: guild.owner_id } }
  }
  async get(applicationId: string, botId: string, guildId: string, options: RequestOptions = {}): Promise<GuildBotProfileAuditResult> {
    this.#policy.assertGuildBotProfileAuditable(guildId)
    const { current } = await this.#evidence(applicationId, botId, guildId, options)
    return { applicationId, botId, guildId, profile: presentation(current), unknownMemberFieldCount: current.unknownMemberFieldCount, unknownUserFieldCount: current.unknownUserFieldCount, privacy: PRIVACY, schemaVersion: SCHEMA_VERSION, status: "ok" }
  }
  #requestDigest(applicationId: string, botId: string, request: NormalizedGuildBotProfileChangeRequest) {
    return reviewedPlanDigest(this.#key, { domain: REQUEST_DOMAIN, applicationId, botId, request })
  }
  async #build(applicationId: string, botId: string, request: NormalizedGuildBotProfileChangeRequest, options: RequestOptions, proof?: PendingProof): Promise<BuiltPlan> {
    this.#policy.assertGuildBotProfileChangeAllowed(request.guildId)
    if (typeof this.#client.getGuildBotProfile !== "function" || typeof this.#client.modifyCurrentGuildBotProfile !== "function") throw new GuildBotProfileEvidenceError("unavailable")
    const existing = await this.#operationStore.get(OPERATION_KIND, request.operationKeyHash)
    if (proof) {
      if (proof.applicationId !== applicationId || proof.botId !== botId || proof.receipt.guildId !== request.guildId
        || proof.receipt.resourceId !== botId || proof.receipt.operationKeyHash !== request.operationKeyHash
        || proof.requestDigest !== this.#requestDigest(applicationId, botId, request) || !pendingMatches(existing, proof.receipt)) {
        throw new GuildBotProfileEvidenceError("member-evidence")
      }
    } else if (existing) throw new GuildBotProfileOperationConflictError(receiptView(existing))
    const { current, guild } = await this.#evidence(applicationId, botId, request.guildId, options)
    const snapshots: BuiltPlan["snapshots"] = { avatar: null, banner: null }
    for (const field of GUILD_BOT_PROFILE_FIELDS) {
      const change = request[field]
      if (change?.action !== "set") continue
      if (!this.#roots.length) throw new GuildBotProfileEvidenceError("unavailable")
      options.signal?.throwIfAborted()
      try {
        snapshots[field] = await readBotProfileImageFileSnapshot({ filePath: change.filePath, kind: field, planKey: this.#key, roots: this.#roots })
      } catch (error) {
        if (error instanceof BotProfileImageFileError) throw new GuildBotProfileEvidenceError(field === "avatar" ? "avatar-evidence" : "banner-evidence")
        throw error
      }
    }
    options.signal?.throwIfAborted()
    const requestedFields = GUILD_BOT_PROFILE_FIELDS.filter((field) => request[field] !== undefined)
    const changedFields = requestedFields.filter((field) => request[field]!.action === "set" || current[field === "avatar" ? "avatarHash" : "bannerHash"] !== null)
    const desired = presentation(current)
    for (const field of requestedFields) desired[field] = request[field]!.action === "clear" ? { overridePresent: false, animated: false } : { overridePresent: true, animated: snapshots[field]!.review.animated }
    const digest = reviewedPlanDigest(this.#key, {
      domain: PLAN_DOMAIN, applicationId, botId, guild, current, request, roots: this.#roots,
      files: GUILD_BOT_PROFILE_FIELDS.map((field) => snapshots[field] ? { field, binding: snapshots[field]!.binding, contentDigest: snapshots[field]!.contentDigest, review: snapshots[field]!.review } : { field, snapshot: null }),
    })
    return { current, snapshots, plan: {
      applicationId, botId, guildId: request.guildId, requestedFields, changedFields, current: presentation(current), desired,
      files: { avatar: publicFile(snapshots.avatar), banner: publicFile(snapshots.banner) }, auditReason: request.auditReason,
      createdAt: this.#clock().toISOString(), operationKeyHash: request.operationKeyHash, digest, status: changedFields.length ? "planned" : "already-current", writeRequired: changedFields.length > 0,
      privacy: PRIVACY, unknownMemberFieldCount: current.unknownMemberFieldCount, unknownUserFieldCount: current.unknownUserFieldCount,
      verification: { imageByteEquality: "not-observable", mutationResponse: "strict-self-member", readback: "independent-exact-hashes" },
      limits: { maximumImageBytes: CONNECTOR_LIMITS.botProfileImageBytes, maximumAggregateImageBytes: GUILD_BOT_PROFILE_FIELDS.length * CONNECTOR_LIMITS.botProfileImageBytes },
      risks: ["This changes only the verified bot member's avatar/banner overrides in the exact reviewed guild", "Clearing an override exposes the global or default presentation, which may change independently", "Discord has no conditional profile update; an external member edit can race this workflow", "The operation key is one-shot and uncertain outcomes are never retried"],
      warnings: ["Image readback verifies accepted presentation hashes and metadata, not equality of remote bytes to local image files", "Guild-specific image eligibility may be rejected by Discord; no universal entitlement or extra permission requirement is inferred", "Bio, nickname, global profile, server media and other members are excluded"], schemaVersion: SCHEMA_VERSION,
    } }
  }
  async plan(applicationId: string, botId: string, request: GuildBotProfileChangeRequest, options: RequestOptions = {}): Promise<GuildBotProfileChangePlan> {
    return (await this.#build(applicationId, botId, normalizeGuildBotProfileChangeRequest(request), options)).plan
  }
  async execute(applicationId: string, botId: string, request: GuildBotProfileChangeRequest, expectedDigest: string, options: RequestOptions = {}): Promise<GuildBotProfileChangeResult> {
    const normalized = normalizeGuildBotProfileChangeRequest(request)
    if (!REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) throw new RangeError("Guild bot-profile plan digest is invalid")
    const target = `${normalized.guildId}\0${botId}`
    const prior = TARGET_LOCKS.get(target) ?? Promise.resolve(false)
    let release: (uncertain: boolean) => void = () => undefined
    const tail = new Promise<boolean>((resolve) => { release = resolve })
    TARGET_LOCKS.set(target, tail)
    let uncertain = false
    try {
      if (await prior) {
        uncertain = true
        throw new GuildBotProfileExecutionError("Guild bot-profile change is blocked by an uncertain prior outcome", { applicationId, botId, guildId: normalized.guildId, operationKeyHash: normalized.operationKeyHash, planDigest: expectedDigest, schemaVersion: SCHEMA_VERSION, status: "blocked-prior-uncertain" })
      }
      return await this.#execute(applicationId, botId, normalized, expectedDigest, options)
    } catch (error) {
      if (error instanceof GuildBotProfileExecutionError && error.result && typeof error.result === "object" && "status" in error.result && error.result.status === "uncertain") uncertain = true
      throw error
    } finally {
      release(uncertain)
      if (TARGET_LOCKS.get(target) === tail) TARGET_LOCKS.delete(target)
    }
  }
  async #execute(applicationId: string, botId: string, request: NormalizedGuildBotProfileChangeRequest, expectedDigest: string, options: RequestOptions): Promise<GuildBotProfileChangeResult> {
    let built: BuiltPlan
    try { built = await this.#build(applicationId, botId, request, options) } catch (error) {
      if (error instanceof GuildBotProfileEvidenceError || error instanceof DiscordApiError && error.status === 404) throw new GuildBotProfilePlanChangedError(expectedDigest, STATE_UNAVAILABLE)
      throw error
    }
    const plan = built.plan
    if (plan.digest !== expectedDigest) throw new GuildBotProfilePlanChangedError(expectedDigest, plan.digest)
    const base = { applicationId, botId, guildId: request.guildId, changedFields: plan.changedFields, operationKeyHash: request.operationKeyHash, planDigest: plan.digest, schemaVersion: SCHEMA_VERSION }
    if (!plan.writeRequired) return { ...base, activityId: null, observed: plan.current, status: "already-current" }
    built.snapshots.avatar = null
    built.snapshots.banner = null
    const activityId = this.#randomId()
    const pending = receipt(plan, activityId, "pending", this.#clock().toISOString())
    const proof: PendingProof = Object.freeze({ applicationId, botId, receipt: Object.freeze({ ...pending }), requestDigest: this.#requestDigest(applicationId, botId, request) })
    const reserved = await this.#operationStore.reserve(pending)
    if (!reserved.created) throw new GuildBotProfileOperationConflictError(receiptView(reserved.receipt))
    try { await this.#activityStore.append(activity(plan, activityId, "pending", this.#clock().toISOString())) } catch (error) {
      let operationRecordError: string | null = null
      try { await this.#operationStore.finish(receipt(plan, activityId, "failed", this.#clock().toISOString(), safeError(error))) } catch (failure) { operationRecordError = safeError(failure) }
      throw new GuildBotProfileExecutionError("Guild bot-profile change was blocked because pending activity could not be recorded", { ...base, activityId, error: safeError(error), operationRecordError, status: "blocked-audit-failed" })
    }
    let started = false
    let returned = false
    let observed: GuildBotProfilePresentation | null = null
    try {
      built = await this.#build(applicationId, botId, request, options, proof)
      if (built.plan.digest !== expectedDigest) throw new GuildBotProfilePlanChangedError(expectedDigest, built.plan.digest)
      if (!pendingMatches(await this.#operationStore.get(OPERATION_KIND, request.operationKeyHash), proof.receipt)) throw new GuildBotProfileEvidenceError("member-evidence")
      options.signal?.throwIfAborted()
      const input: ModifyCurrentGuildBotProfileInput = {}
      for (const field of plan.changedFields) input[field] = request[field]!.action === "clear" ? { kind: "clear" } : { kind: "image", bytes: built.snapshots[field]!.bytes, format: built.snapshots[field]!.review.format }
      if (typeof this.#client.modifyCurrentGuildBotProfile !== "function" || typeof this.#client.getGuildBotProfile !== "function") throw new GuildBotProfileEvidenceError("unavailable")
      started = true
      const responseValue = await this.#client.modifyCurrentGuildBotProfile(request.guildId, botId, input, request.auditReason, options)
      returned = true
      const response = exactProfile(responseValue, request.guildId, botId)
      validateTransition(built.current, response, request, built.snapshots)
      const readback = exactProfile(await this.#client.getGuildBotProfile(request.guildId, botId, options), request.guildId, botId)
      validateTransition(built.current, readback, request, built.snapshots)
      if (!sameProfile(response, readback)) throw new GuildBotProfileEvidenceError("member-evidence")
      options.signal?.throwIfAborted()
      observed = presentation(readback)
    } catch (error) {
      const refused = !returned && error instanceof DiscordApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429
      const status = !started || refused ? "failed" : "uncertain"
      let operationRecordError: string | null = null
      let activityRecordError: string | null = null
      try { await this.#operationStore.finish(receipt(plan, activityId, status, this.#clock().toISOString(), safeError(error))) } catch (failure) { operationRecordError = safeError(failure) }
      try { await this.#activityStore.append(activity(plan, activityId, status, this.#clock().toISOString(), safeError(error))) } catch (failure) { activityRecordError = safeError(failure) }
      throw new GuildBotProfileExecutionError("Guild bot-profile change did not complete with verified presentation metadata", { ...base, activityId, error: safeError(error), operationRecordError, activityRecordError, status })
    } finally {
      built.snapshots.avatar = null
      built.snapshots.banner = null
    }
    try {
      await this.#activityStore.append(activity(plan, activityId, "completed", this.#clock().toISOString()))
      await this.#operationStore.finish(receipt(plan, activityId, "completed", this.#clock().toISOString()))
    } catch (error) {
      try { await this.#activityStore.append(activity(plan, activityId, "uncertain", this.#clock().toISOString(), safeError(error))) } catch { }
      throw new GuildBotProfileExecutionError("Guild bot-profile presentation was verified but completion records are uncertain", { ...base, activityId, error: safeError(error), status: "uncertain" })
    }
    return { ...base, activityId, observed, status: "completed" }
  }
}
