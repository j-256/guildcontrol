import { randomUUID } from "node:crypto"
import { isAbsolute } from "node:path"
import type { ActivityStore, GuildMediaActivityEntry } from "./activity-log.js"
import { CONNECTOR_LIMITS, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, GUILD_MEDIA_FIELDS, SCHEMA_VERSION, type GuildMediaField } from "./constants.js"
import { encodeDiscordAuditReason, type DiscordClient } from "./discord-client.js"
import { DiscordApiError, GuildMediaEvidenceError, GuildMediaExecutionError, GuildMediaOperationConflictError, GuildMediaPlanChangedError, PolicyError } from "./errors.js"
import { GUILD_MEDIA_IMAGE_LIMITS, GuildMediaImageFileError, readGuildMediaImageFileSnapshot, type GuildMediaImageFileReview, type GuildMediaImageFileSnapshot } from "./guild-media-file.js"
import type { DiscordGuildMediaState, ModifyGuildMediaInput } from "./guild-media.js"
import { stableString } from "./normalize.js"
import { operationKeyHash, type OperationReceipt, type OperationStore } from "./operation-store.js"
import { evaluateGuildMemberPermissions, hasGuildPermission, parseDiscordPermissionBits, unknownDiscordPermissionBits } from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, REVIEWED_PLAN_DIGEST_PATTERN, reviewedPlanDigest } from "./reviewed-plan.js"
import type { DiscordGuildMember, DiscordRole, RequestOptions } from "./types.js"

export type GuildMediaImageChange = { action: "clear" } | { action: "set"; filePath: string }
export type GuildMediaChangeRequest = Partial<Record<GuildMediaField, GuildMediaImageChange>> & { guildId: string; auditReason: string; operationKey: string }
export type NormalizedGuildMediaChangeRequest = Partial<Record<GuildMediaField, GuildMediaImageChange>> & { guildId: string; auditReason: string; operationKeyHash: string }
export type GuildMediaPresentation = Record<GuildMediaField, { observed: true; present: boolean; animated: boolean } | { observed: false }>
export interface GuildMediaAccessEvidence {
  complete: boolean
  authorizedForChange: boolean
  manageGuild: boolean | null
  botAdministrator: boolean | null
  botIsGuildOwner: boolean
  effectivePermissions: string | null
  appliedRoleIds: string[]
}
export interface GuildMediaPrivacy {
  persistence: "content-free-records-only"
  omittedFields: readonly string[]
}
export interface GuildMediaAuditResult {
  applicationId: string
  botId: string
  guildId: string
  media: GuildMediaPresentation
  access: GuildMediaAccessEvidence
  features: string[]
  unknownGuildFieldCount: number
  privacy: GuildMediaPrivacy
  schemaVersion: number
  status: "ok"
}
export interface GuildMediaPlanFile {
  contentDigest: string
  review: Omit<GuildMediaImageFileReview, "canonicalPath">
}
export interface GuildMediaChangePlan {
  applicationId: string
  botId: string
  guildId: string
  current: GuildMediaPresentation
  desired: GuildMediaPresentation
  requestedFields: GuildMediaField[]
  changedFields: GuildMediaField[]
  files: Record<GuildMediaField, GuildMediaPlanFile | null>
  access: GuildMediaAccessEvidence
  features: string[]
  unknownGuildFieldCount: number
  auditReason: string
  createdAt: string
  operationKeyHash: string
  digest: string
  writeRequired: boolean
  status: "planned" | "already-current"
  verification: { imageByteEquality: "not-observable"; mutationResponse: "strict-guild-metadata"; readback: "independent-exact-hashes"; preservation: "modeled-guild-configuration-only" }
  privacy: GuildMediaPrivacy
  limits: typeof GUILD_MEDIA_IMAGE_LIMITS
  risks: string[]
  warnings: string[]
  schemaVersion: number
}
export interface GuildMediaChangeResult {
  applicationId: string
  botId: string
  guildId: string
  activityId: string | null
  operationKeyHash: string
  planDigest: string
  changedFields: GuildMediaField[]
  observed: GuildMediaPresentation
  schemaVersion: number
  status: "completed" | "already-current"
}
export interface GuildMediaServiceOptions {
  client: Pick<DiscordClient, "getCurrentApplication" | "getGuildMember" | "getGuildRoles"> & {
    getGuildMedia?: (guildId: string, options?: RequestOptions) => Promise<DiscordGuildMediaState>
    modifyGuildMedia?: (guildId: string, input: ModifyGuildMediaInput, auditReason: string, options?: RequestOptions) => Promise<DiscordGuildMediaState>
  }
  activityStore: ActivityStore
  operationStore: OperationStore
  policy: Pick<ScopePolicy, "assertGuildProfileAuditable" | "assertGuildMediaChangeAllowed">
  fileRoots: readonly string[]
  clock?: () => Date
  planKey?: Uint8Array
  randomId?: () => string
}
type Snapshots = Record<GuildMediaField, GuildMediaImageFileSnapshot | null>
interface Authority {
  access: GuildMediaAccessEvidence
  member: { roles: string[]; pending?: false; system?: false }
  roles: Array<{ id: string; managed: boolean; name: string; permissions: string; position: number }>
}
interface BuiltPlan { current: DiscordGuildMediaState; snapshots: Snapshots; plan: GuildMediaChangePlan }
interface PendingProof { readonly receipt: Readonly<OperationReceipt>; readonly requestDigest: string; readonly applicationId: string; readonly botId: string }
const KIND = "guild-media-change"
const PLAN_DOMAIN = "guildcontrol-guild-media-plan.v1"
const REQUEST_DOMAIN = "guildcontrol-guild-media-request.v1"
const STATE_UNAVAILABLE = "guild-media-state-unavailable"
const HASH = /^(?:a_)?[a-f0-9]{32}$/u
const STATE_KEYS = ["guildId", "ownerId", "features", "media", "guildPreservationDigest", "unknownGuildFieldCount"]
const REQUEST_KEYS = ["guildId", "auditReason", "operationKey", ...GUILD_MEDIA_FIELDS]
const REASONS = new Set(["identity", "media-evidence", "preservation-evidence", "authority", "features", "unavailable"])
const FILE_REASONS = new Set(["file-evidence", "image-evidence", "unsupported-format"])
const PRIVACY: GuildMediaPrivacy = Object.freeze({ persistence: "content-free-records-only", omittedFields: Object.freeze(["raw-guild-member-role-payloads", "media-hashes", "guild-preservation-witness", "file-paths", "filenames", "image-bytes", "image-urls", "raw-operation-key"]) })

function canonicalId(value: unknown): value is string { return typeof value === "string" && /^[1-9][0-9]{0,19}$/u.test(value) && BigInt(value) <= DISCORD_SNOWFLAKE_MAX }
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value) }
function onlyKeys(value: object, keys: readonly string[]): boolean { return Reflect.ownKeys(value).every(key => typeof key === "string" && keys.includes(key)) }
function exactKeys(value: object, keys: readonly string[]): boolean { return onlyKeys(value, keys) && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)) }
function validUnicode(value: string): boolean { try { encodeURIComponent(value); return true } catch { return false } }
export function normalizeGuildMediaChangeRequest(value: GuildMediaChangeRequest): NormalizedGuildMediaChangeRequest {
  if (!object(value) || !onlyKeys(value, REQUEST_KEYS) || !canonicalId(value.guildId)
    || typeof value.auditReason !== "string" || !Object.hasOwn(value, "guildId") || !Object.hasOwn(value, "auditReason") || !Object.hasOwn(value, "operationKey")
    || !GUILD_MEDIA_FIELDS.some(field => Object.hasOwn(value, field))) throw new RangeError("Guild media request requires exact guild and explicit supported image fields")
  encodeDiscordAuditReason(value.auditReason)
  const normalized: NormalizedGuildMediaChangeRequest = { guildId: value.guildId, auditReason: value.auditReason, operationKeyHash: operationKeyHash(value.operationKey) }
  for (const field of GUILD_MEDIA_FIELDS) {
    if (!Object.hasOwn(value, field)) continue
    const change = value[field]
    if (!object(change) || !Object.hasOwn(change, "action")) throw new RangeError("Guild media change must be an exact set or clear intent")
    if (change.action === "clear" && exactKeys(change, ["action"])) normalized[field] = { action: "clear" }
    else if (change.action === "set" && exactKeys(change, ["action", "filePath"]) && typeof change.filePath === "string"
      && isAbsolute(change.filePath) && change.filePath.length <= CONNECTOR_LIMITS.attachmentPathCharacters
      && change.filePath.trim() === change.filePath && !change.filePath.includes("\0") && validUnicode(change.filePath)) normalized[field] = { action: "set", filePath: change.filePath }
    else throw new RangeError("Guild media change contains unsupported or invalid fields")
  }
  return normalized
}
function exactState(value: DiscordGuildMediaState, guildId: string): DiscordGuildMediaState {
  if (!object(value) || !exactKeys(value, STATE_KEYS) || value.guildId !== guildId || !canonicalId(value.guildId) || !canonicalId(value.ownerId)) throw new GuildMediaEvidenceError("identity")
  if (!Array.isArray(value.features) || value.features.length > DISCORD_LIMITS.guildFeatures
    || Array.from(value.features).some(feature => typeof feature !== "string" || !/^[A-Z0-9_]+$/u.test(feature) || feature.length > DISCORD_LIMITS.guildFeatureCharacters)
    || new Set(value.features).size !== value.features.length) throw new GuildMediaEvidenceError("features")
  if (!object(value.media) || !exactKeys(value.media, GUILD_MEDIA_FIELDS)) throw new GuildMediaEvidenceError("media-evidence")
  for (const field of GUILD_MEDIA_FIELDS) {
    const observation = value.media[field]
    if (!object(observation)) throw new GuildMediaEvidenceError("media-evidence")
    if (observation.observed === false) {
      if (!exactKeys(observation, ["observed"]) || field !== "discoverySplash" || value.features.includes("DISCOVERABLE")) throw new GuildMediaEvidenceError("media-evidence")
    } else if (observation.observed !== true || !exactKeys(observation, ["observed", "hash"])
      || !(observation.hash === null || typeof observation.hash === "string" && HASH.test(observation.hash))) throw new GuildMediaEvidenceError("media-evidence")
    if (field !== "icon" && field !== "banner" && observation.observed && observation.hash?.startsWith("a_")) throw new GuildMediaEvidenceError("media-evidence")
  }
  if (typeof value.guildPreservationDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(value.guildPreservationDigest)
    || !Number.isSafeInteger(value.unknownGuildFieldCount) || value.unknownGuildFieldCount < 0) throw new GuildMediaEvidenceError("preservation-evidence")
  return { guildId, ownerId: value.ownerId, features: [...value.features].sort(), media: structuredClone(value.media), guildPreservationDigest: value.guildPreservationDigest, unknownGuildFieldCount: value.unknownGuildFieldCount }
}
function authority(member: DiscordGuildMember, roles: DiscordRole[], guildId: string, botId: string, ownerId: string): Authority {
  if (!object(member) || !object(member.user) || member.user.id !== botId || member.user.bot !== true
    || Object.hasOwn(member.user, "system") && member.user.system !== false || Object.hasOwn(member, "pending") && member.pending !== false
    || !Array.isArray(member.roles) || member.roles.length > DISCORD_LIMITS.guildRoles || new Set(member.roles).size !== member.roles.length
    || Array.from(member.roles).some(id => !canonicalId(id) || id === guildId)) throw new GuildMediaEvidenceError("authority")
  if (!Array.isArray(roles) || !roles.length || roles.length > DISCORD_LIMITS.guildRoles) throw new GuildMediaEvidenceError("authority")
  const seen = new Set<string>()
  const projected = Array.from(roles).map(role => {
    if (!object(role) || !canonicalId(role.id) || seen.has(role.id) || typeof role.managed !== "boolean"
      || typeof role.name !== "string" || !role.name.length || [...role.name].length > DISCORD_LIMITS.roleNameCharacters || !validUnicode(role.name) || /[\u0000-\u001f\u007f]/u.test(role.name)
      || !Number.isSafeInteger(role.position) || role.position < 0) throw new GuildMediaEvidenceError("authority")
    let permissions: bigint
    try { permissions = parseDiscordPermissionBits(role.permissions, "guild media role") } catch { throw new GuildMediaEvidenceError("authority") }
    if (unknownDiscordPermissionBits(permissions) !== 0n) throw new GuildMediaEvidenceError("authority")
    seen.add(role.id)
    return { id: role.id, managed: role.managed, name: role.name, permissions: permissions.toString(), position: role.position }
  }).sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1)
  const everyone = projected.find(role => role.id === guildId)
  if (!everyone || everyone.name !== "@everyone" || everyone.managed || everyone.position !== 0 || member.roles.some(id => !seen.has(id))) throw new GuildMediaEvidenceError("authority")
  const result = evaluateGuildMemberPermissions({ guildId, member, roles: projected })
  if (!result.complete || unknownDiscordPermissionBits(BigInt(result.effectivePermissions)) !== 0n) throw new GuildMediaEvidenceError("authority")
  const manageGuild = hasGuildPermission(result, "MANAGE_GUILD")
  const isOwner = ownerId === botId
  if (!isOwner && !manageGuild) throw new GuildMediaEvidenceError("authority")
  return { access: { complete: true, authorizedForChange: true, manageGuild, botAdministrator: result.administrator, botIsGuildOwner: isOwner, effectivePermissions: result.effectivePermissions, appliedRoleIds: [...result.appliedRoleIds] }, member: { roles: [...member.roles].sort(), ...(Object.hasOwn(member, "pending") ? { pending: false as const } : {}), ...(Object.hasOwn(member.user, "system") ? { system: false as const } : {}) }, roles: projected }
}
function presentation(state: DiscordGuildMediaState): GuildMediaPresentation {
  return Object.fromEntries(GUILD_MEDIA_FIELDS.map(field => { const item = state.media[field]; return [field, item.observed ? { observed: true, present: item.hash !== null, animated: item.hash?.startsWith("a_") ?? false } : { observed: false }] })) as GuildMediaPresentation
}
function snapshots(): Snapshots { return { icon: null, banner: null, inviteSplash: null, discoverySplash: null } }
function releaseBytes(values: Snapshots): void { for (const field of GUILD_MEDIA_FIELDS) values[field] = null }
function publicFile(value: GuildMediaImageFileSnapshot | null): GuildMediaPlanFile | null { if (!value) return null; const { canonicalPath: _path, ...review } = value.review; return { contentDigest: value.contentDigest, review } }
function requireFeatures(current: DiscordGuildMediaState, request: NormalizedGuildMediaChangeRequest): void {
  for (const field of GUILD_MEDIA_FIELDS) {
    if (!request[field]) continue
    const observed = current.media[field]
    if (!observed.observed) throw new GuildMediaEvidenceError("media-evidence")
    const base = field === "banner" ? "BANNER" : field === "inviteSplash" ? "INVITE_SPLASH" : field === "discoverySplash" ? "DISCOVERABLE" : null
    if (base && !current.features.includes(base)) throw new GuildMediaEvidenceError("features")
    if (request[field]!.action === "clear" && observed.hash?.startsWith("a_") && !current.features.includes(field === "icon" ? "ANIMATED_ICON" : "ANIMATED_BANNER")) throw new GuildMediaEvidenceError("features")
  }
}
function safeError(error: unknown): string {
  if (error instanceof DiscordApiError) { const status = Number.isSafeInteger(error.status) && error.status >= 100 && error.status <= 599 ? error.status : "unknown"; const code = Number.isSafeInteger(error.code) && (error.code as number) >= 0 ? error.code : "unknown"; return `DiscordApiError.${status}.${code}` }
  if (error instanceof GuildMediaEvidenceError) return REASONS.has(error.reasonCode) ? `GuildMediaEvidenceError.${error.reasonCode}` : "GuildMediaEvidenceError"
  if (error instanceof GuildMediaImageFileError) return FILE_REASONS.has(error.reasonCode) ? `GuildMediaImageFileError.${error.reasonCode}` : "GuildMediaImageFileError"
  if (error instanceof GuildMediaPlanChangedError) return "GuildMediaPlanChangedError"
  if (error instanceof GuildMediaOperationConflictError) return "GuildMediaOperationConflictError"
  if (error instanceof PolicyError) return "PolicyError"
  if (error instanceof DOMException && error.name === "AbortError") return "AbortError"
  return "UnexpectedError"
}
function receiptView(value: OperationReceipt) { return { activityId: value.activityId, guildId: value.guildId, resourceId: value.resourceId, operationKeyHash: value.operationKeyHash, status: value.status } }
function pendingMatches(actual: OperationReceipt | undefined, expected: Readonly<OperationReceipt>): boolean {
  return object(actual) && exactKeys(actual, Object.keys(expected)) && Reflect.ownKeys(actual).length === Reflect.ownKeys(expected).length
    && stableString(actual) === stableString(expected) && expected.kind === KIND && expected.status === "pending" && expected.resourceId === expected.guildId && expected.schemaVersion === 1 && expected.error === null && expected.verification === null
}
function receipt(plan: GuildMediaChangePlan, activityId: string, status: OperationReceipt["status"], timestamp: string, error: string | null = null): OperationReceipt {
  return { activityId, guildId: plan.guildId, resourceId: plan.guildId, kind: KIND, operationKeyHash: plan.operationKeyHash, planDigest: plan.digest, schemaVersion: 1, status, timestamp, error, verification: status === "completed" ? "match" : null }
}
function activity(plan: GuildMediaChangePlan, activityId: string, status: "pending" | "completed" | "failed" | "uncertain", timestamp: string, error: string | null = null): GuildMediaActivityEntry {
  return { applicationId: plan.applicationId, botId: plan.botId, guildId: plan.guildId, requestedFields: [...plan.requestedFields], id: activityId, kind: KIND, operationKeyHash: plan.operationKeyHash, planDigest: plan.digest, schemaVersion: SCHEMA_VERSION, status, timestamp, error, verification: status === "completed" ? "match" : null }
}
function transition(current: DiscordGuildMediaState, observed: DiscordGuildMediaState, request: NormalizedGuildMediaChangeRequest, files: Snapshots): void {
  if (current.guildId !== observed.guildId || current.ownerId !== observed.ownerId) throw new GuildMediaEvidenceError("identity")
  if (stableString(current.features) !== stableString(observed.features)) throw new GuildMediaEvidenceError("features")
  if (current.guildPreservationDigest !== observed.guildPreservationDigest || current.unknownGuildFieldCount !== observed.unknownGuildFieldCount) throw new GuildMediaEvidenceError("preservation-evidence")
  for (const field of GUILD_MEDIA_FIELDS) {
    const expected = request[field]
    const actual = observed.media[field]
    if (!expected) { if (stableString(actual) !== stableString(current.media[field])) throw new GuildMediaEvidenceError("media-evidence") }
    else if (!actual.observed || expected.action === "clear" && actual.hash !== null || expected.action === "set" && (actual.hash === null || actual.hash.startsWith("a_") !== files[field]!.review.animated)) throw new GuildMediaEvidenceError("media-evidence")
  }
}

export class GuildMediaService {
  readonly #client: GuildMediaServiceOptions["client"]
  readonly #activity: ActivityStore
  readonly #store: OperationStore
  readonly #policy: GuildMediaServiceOptions["policy"]
  readonly #roots: readonly string[]
  readonly #clock: () => Date
  readonly #key: Uint8Array
  readonly #randomId: () => string
  readonly #locks = new Map<string, Promise<void>>()
  readonly #uncertain = new Set<string>()
  constructor(options: GuildMediaServiceOptions) { this.#client = options.client; this.#activity = options.activityStore; this.#store = options.operationStore; this.#policy = options.policy; this.#roots = [...options.fileRoots]; this.#clock = options.clock ?? (() => new Date()); this.#key = new Uint8Array(options.planKey ?? createReviewedPlanKey()); this.#randomId = options.randomId ?? randomUUID }
  async #evidence(applicationId: string, botId: string, guildId: string, options: RequestOptions, forWrite: boolean) {
    if (![applicationId, botId, guildId].every(canonicalId)) throw new GuildMediaEvidenceError("identity")
    if (typeof this.#client.getGuildMedia !== "function") throw new GuildMediaEvidenceError("unavailable")
    options.signal?.throwIfAborted()
    const [application, raw] = await Promise.all([this.#client.getCurrentApplication(options), this.#client.getGuildMedia(guildId, options)])
    if (!object(application) || application.id !== applicationId || !object(application.bot) || application.bot.id !== botId || application.bot.bot !== true || Object.hasOwn(application.bot, "system") && application.bot.system !== false) throw new GuildMediaEvidenceError("identity")
    const current = exactState(raw, guildId)
    let proof: Authority | null = null
    if (forWrite) { const [member, roles] = await Promise.all([this.#client.getGuildMember(guildId, botId, options), this.#client.getGuildRoles(guildId, options)]); proof = authority(member, roles, guildId, botId, current.ownerId) }
    options.signal?.throwIfAborted()
    const access: GuildMediaAccessEvidence = proof?.access ?? { complete: false, authorizedForChange: false, manageGuild: null, botAdministrator: null, botIsGuildOwner: current.ownerId === botId, effectivePermissions: null, appliedRoleIds: [] }
    return { current, proof, access }
  }
  async get(applicationId: string, botId: string, guildId: string, options: RequestOptions = {}): Promise<GuildMediaAuditResult> {
    this.#policy.assertGuildProfileAuditable(guildId)
    const { current, access } = await this.#evidence(applicationId, botId, guildId, options, false)
    return { applicationId, botId, guildId, media: presentation(current), access, features: [...current.features], unknownGuildFieldCount: current.unknownGuildFieldCount, privacy: PRIVACY, schemaVersion: SCHEMA_VERSION, status: "ok" }
  }
  #requestDigest(applicationId: string, botId: string, request: NormalizedGuildMediaChangeRequest) { return reviewedPlanDigest(this.#key, { domain: REQUEST_DOMAIN, applicationId, botId, request }) }
  async #build(applicationId: string, botId: string, request: NormalizedGuildMediaChangeRequest, options: RequestOptions, proof?: PendingProof): Promise<BuiltPlan> {
    this.#policy.assertGuildMediaChangeAllowed(request.guildId)
    if (typeof this.#client.modifyGuildMedia !== "function") throw new GuildMediaEvidenceError("unavailable")
    const existing = await this.#store.get(KIND, request.operationKeyHash)
    if (proof) { if (proof.applicationId !== applicationId || proof.botId !== botId || proof.receipt.guildId !== request.guildId || proof.receipt.resourceId !== request.guildId || proof.receipt.operationKeyHash !== request.operationKeyHash || proof.requestDigest !== this.#requestDigest(applicationId, botId, request) || !pendingMatches(existing, proof.receipt)) throw new GuildMediaEvidenceError("preservation-evidence") }
    else if (existing) throw new GuildMediaOperationConflictError(receiptView(existing))
    const { current, proof: authorityProof, access } = await this.#evidence(applicationId, botId, request.guildId, options, true)
    requireFeatures(current, request)
    const files = snapshots()
    try {
      let total = 0
      for (const field of GUILD_MEDIA_FIELDS) {
        const change = request[field]
        if (change?.action !== "set") continue
        if (!this.#roots.length) throw new GuildMediaEvidenceError("unavailable")
        const maxBytes = Math.min(GUILD_MEDIA_IMAGE_LIMITS.maximumImageBytes, GUILD_MEDIA_IMAGE_LIMITS.maximumAggregateImageBytes - total)
        if (maxBytes <= 0) throw new GuildMediaEvidenceError("media-evidence")
        options.signal?.throwIfAborted()
        files[field] = await readGuildMediaImageFileSnapshot({ filePath: change.filePath, field, planKey: this.#key, roots: this.#roots, maxBytes })
        total += files[field]!.review.sizeBytes
        if (total > GUILD_MEDIA_IMAGE_LIMITS.maximumAggregateImageBytes) throw new GuildMediaEvidenceError("media-evidence")
        if (files[field]!.review.animated && !current.features.includes(field === "icon" ? "ANIMATED_ICON" : "ANIMATED_BANNER")) throw new GuildMediaEvidenceError("features")
      }
      options.signal?.throwIfAborted()
      const requestedFields = GUILD_MEDIA_FIELDS.filter(field => Object.hasOwn(request, field))
      const changedFields = requestedFields.filter(field => request[field]!.action === "set" || current.media[field].observed && current.media[field].hash !== null)
      const desired = presentation(current)
      for (const field of requestedFields) desired[field] = { observed: true, present: request[field]!.action === "set", animated: files[field]?.review.animated ?? false }
      const digest = reviewedPlanDigest(this.#key, { domain: PLAN_DOMAIN, applicationId, botId, request, current, authority: authorityProof, roots: this.#roots, limits: GUILD_MEDIA_IMAGE_LIMITS, files: GUILD_MEDIA_FIELDS.map(field => files[field] ? { field, binding: files[field]!.binding, contentDigest: files[field]!.contentDigest, review: files[field]!.review } : { field, snapshot: null }) })
      const plan: GuildMediaChangePlan = { applicationId, botId, guildId: request.guildId, current: presentation(current), desired, requestedFields, changedFields, files: { icon: publicFile(files.icon), banner: publicFile(files.banner), inviteSplash: publicFile(files.inviteSplash), discoverySplash: publicFile(files.discoverySplash) }, access, features: [...current.features], unknownGuildFieldCount: current.unknownGuildFieldCount, auditReason: request.auditReason, createdAt: this.#clock().toISOString(), operationKeyHash: request.operationKeyHash, digest, writeRequired: changedFields.length > 0, status: changedFields.length ? "planned" : "already-current", verification: { imageByteEquality: "not-observable", mutationResponse: "strict-guild-metadata", readback: "independent-exact-hashes", preservation: "modeled-guild-configuration-only" }, privacy: PRIVACY, limits: GUILD_MEDIA_IMAGE_LIMITS, risks: ["This changes server media for the exact guild and can affect public server presentation", "Discord has no conditional guild update; an external edit can race the final reviewed proof", "The operation key is one-shot and uncertain outcomes must not be retried"], warnings: ["Readback verifies accepted hashes and supported animation metadata, not equality of remote bytes to local files, rendered crop or CDN propagation", "Feature requirements for clear are conservative local policy; provider behavior after feature loss remains unverified", "Image dimension warnings and connector byte/format limits do not prove universal provider acceptance", "Untouched preservation covers explicitly modeled guild configuration and unknown-field counts, not arbitrary future field values", "Text, locale, Community enablement, bot profiles, restoration and recovery archives are excluded"], schemaVersion: SCHEMA_VERSION }
      return { current, snapshots: files, plan }
    } catch (error) { releaseBytes(files); throw error }
  }
  async plan(applicationId: string, botId: string, request: GuildMediaChangeRequest, options: RequestOptions = {}): Promise<GuildMediaChangePlan> { const built = await this.#build(applicationId, botId, normalizeGuildMediaChangeRequest(request), options); releaseBytes(built.snapshots); return built.plan }
  async execute(applicationId: string, botId: string, input: GuildMediaChangeRequest, expectedDigest: string, options: RequestOptions = {}): Promise<GuildMediaChangeResult> {
    const request = normalizeGuildMediaChangeRequest(input)
    if (!REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) throw new RangeError("Guild media plan digest is invalid")
    const prior = this.#locks.get(request.guildId) ?? Promise.resolve()
    let release: () => void = () => undefined
    const tail = new Promise<void>(resolve => { release = resolve }); this.#locks.set(request.guildId, tail)
    await prior
    try {
      if (this.#uncertain.has(request.guildId)) throw new GuildMediaExecutionError("Guild media change is blocked by prior uncertainty", { applicationId, botId, guildId: request.guildId, activityId: null, operationKeyHash: request.operationKeyHash, planDigest: expectedDigest, schemaVersion: SCHEMA_VERSION, status: "blocked-prior-uncertain", changedFields: [] })
      return await this.#execute(applicationId, botId, request, expectedDigest, options)
    } catch (error) { if (error instanceof GuildMediaExecutionError && object(error.result) && error.result.status === "uncertain") this.#uncertain.add(request.guildId); throw error }
    finally { release(); if (this.#locks.get(request.guildId) === tail) this.#locks.delete(request.guildId) }
  }
  async #execute(applicationId: string, botId: string, request: NormalizedGuildMediaChangeRequest, expectedDigest: string, options: RequestOptions): Promise<GuildMediaChangeResult> {
    let built: BuiltPlan
    try { built = await this.#build(applicationId, botId, request, options) } catch (error) { if (error instanceof GuildMediaEvidenceError || error instanceof GuildMediaImageFileError || error instanceof DiscordApiError && error.status === 404) throw new GuildMediaPlanChangedError(expectedDigest, STATE_UNAVAILABLE); throw error }
    const plan = built.plan
    if (plan.digest !== expectedDigest) { releaseBytes(built.snapshots); throw new GuildMediaPlanChangedError(expectedDigest, plan.digest) }
    const base = { applicationId, botId, guildId: request.guildId, changedFields: [...plan.changedFields], operationKeyHash: request.operationKeyHash, planDigest: plan.digest, schemaVersion: SCHEMA_VERSION }
    if (!plan.writeRequired) { releaseBytes(built.snapshots); return { ...base, activityId: null, observed: plan.current, status: "already-current" } }
    releaseBytes(built.snapshots)
    const activityId = this.#randomId()
    const pending = receipt(plan, activityId, "pending", this.#clock().toISOString())
    const proof: PendingProof = Object.freeze({ applicationId, botId, requestDigest: this.#requestDigest(applicationId, botId, request), receipt: Object.freeze(structuredClone(pending)) })
    const reserved = await this.#store.reserve(structuredClone(pending))
    if (!reserved.created) throw new GuildMediaOperationConflictError(receiptView(reserved.receipt))
    if (!pendingMatches(reserved.receipt, proof.receipt)) throw new GuildMediaEvidenceError("preservation-evidence")
    try { await this.#activity.append(activity(plan, activityId, "pending", this.#clock().toISOString())) } catch (error) {
      let operationRecordError: string | null = null
      try { await this.#store.finish(receipt(plan, activityId, "failed", this.#clock().toISOString(), safeError(error))) } catch (failure) { operationRecordError = safeError(failure) }
      throw new GuildMediaExecutionError("Guild media change was blocked because pending activity could not be recorded", { ...base, activityId, error: safeError(error), operationRecordError, status: "blocked-audit-failed" })
    }
    let started = false
    let returned = false
    let observed: GuildMediaPresentation
    try {
      built = await this.#build(applicationId, botId, request, options, proof)
      if (built.plan.digest !== expectedDigest) throw new GuildMediaPlanChangedError(expectedDigest, built.plan.digest)
      if (!pendingMatches(await this.#store.get(KIND, request.operationKeyHash), proof.receipt)) throw new GuildMediaEvidenceError("preservation-evidence")
      options.signal?.throwIfAborted()
      const body: ModifyGuildMediaInput = {}
      for (const field of built.plan.changedFields) body[field] = request[field]!.action === "clear" ? { kind: "clear" } : { kind: "image", bytes: built.snapshots[field]!.bytes, format: built.snapshots[field]!.review.format }
      if (typeof this.#client.modifyGuildMedia !== "function" || typeof this.#client.getGuildMedia !== "function") throw new GuildMediaEvidenceError("unavailable")
      started = true
      const responseValue = await this.#client.modifyGuildMedia(request.guildId, body, request.auditReason, options)
      returned = true
      const response = exactState(responseValue, request.guildId)
      transition(built.current, response, request, built.snapshots)
      const readback = exactState(await this.#client.getGuildMedia(request.guildId, options), request.guildId)
      transition(built.current, readback, request, built.snapshots)
      if (stableString(response) !== stableString(readback)) throw new GuildMediaEvidenceError("media-evidence")
      options.signal?.throwIfAborted()
      observed = presentation(readback)
    } catch (error) {
      const refused = started && !returned && error instanceof DiscordApiError && Number.isSafeInteger(error.status) && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429
      const status = !started || refused ? "failed" : "uncertain"
      let operationRecordError: string | null = null
      let activityRecordError: string | null = null
      try { await this.#store.finish(receipt(plan, activityId, status, this.#clock().toISOString(), safeError(error))) } catch (failure) { operationRecordError = safeError(failure) }
      try { await this.#activity.append(activity(plan, activityId, status, this.#clock().toISOString(), safeError(error))) } catch (failure) { activityRecordError = safeError(failure) }
      throw new GuildMediaExecutionError("Guild media change did not complete with verified metadata", { ...base, activityId, error: safeError(error), operationRecordError, activityRecordError, status })
    } finally { releaseBytes(built.snapshots) }
    try { await this.#activity.append(activity(plan, activityId, "completed", this.#clock().toISOString())); await this.#store.finish(receipt(plan, activityId, "completed", this.#clock().toISOString())) }
    catch (error) { try { await this.#activity.append(activity(plan, activityId, "uncertain", this.#clock().toISOString(), safeError(error))) } catch { } throw new GuildMediaExecutionError("Guild media metadata was verified but completion records are uncertain", { ...base, activityId, error: safeError(error), status: "uncertain" }) }
    return { ...base, activityId, observed, status: "completed" }
  }
}
