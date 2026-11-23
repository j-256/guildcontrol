import { randomUUID } from "node:crypto"
import { isDeepStrictEqual, types as utilTypes } from "node:util"
import type { ActivityEntry, ActivityStore } from "./activity-log.js"
import { CONTENT_FREE_IDENTIFIER_PATTERN, DISCORD_INVITE_URL_PATTERN, INVITE_LIMITS, SCHEMA_VERSION } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { DiscordApiError } from "./errors.js"
import { exactIsoTimestampInstant } from "./exact-iso-timestamp.js"
import { canonicalInviteTargetAuditId, inviteTargetUsersSetDigest, inviteTargetUsersView, projectInviteTargetUsersJob, snapshotInviteTargetUsers, type InviteTargetAuditRequest, type InviteTargetUsersJobView, type InviteTargetUsersSnapshot } from "./invite-target-audit.js"
import { captureInviteTargetChangeRequestOptions, captureInviteTargetChangeValue, deriveInviteTargetChangeDelta, normalizeInviteTargetChangeAuthorityRequest, normalizeInviteTargetChangeRequest, type InviteTargetChangeAction, type InviteTargetChangeAuthorityRequest, type InviteTargetChangeDelta, type InviteTargetChangeRequest, type NormalizedInviteTargetChangeRequest } from "./invite-target-change.js"
import { createInviteReference, type InviteRoleAssignmentReview, type InviteService, type InviteTargetChangeAccess, type InviteTargetChangeAuthorityReview, type InviteTargetChangeNativeView } from "./invite-service.js"
import type { OperationReceipt, OperationStore } from "./operation-store.js"
import type { ScopePolicy } from "./policy.js"
import { REVIEWED_PLAN_DIGEST_PATTERN, reviewedPlanDigest } from "./reviewed-plan.js"
import type { RequestOptions } from "./types.js"

export type { InviteTargetChangeRequest, InviteTargetChangeAuthorityRequest, InviteTargetChangeAction } from "./invite-target-change.js"
export interface InviteTargetChangeServiceClient extends Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser"> {
  getInviteTargetUsersForAudit?: DiscordClient["getInviteTargetUsersForAudit"]
  getInviteTargetUsersJobStatusForAudit?: DiscordClient["getInviteTargetUsersJobStatusForAudit"]
  changeInviteTargetUsersForManagement?: DiscordClient["changeInviteTargetUsersForManagement"]
}
export interface InviteTargetChangeServiceOptions {
  client: InviteTargetChangeServiceClient
  authority: Pick<InviteService, "reviewInviteTargetChangeAuthority">
  policy: Pick<ScopePolicy, "assertInviteTargetChangeAllowed" | "assertInviteTargetUsersChangeAllowed">
  activityStore: ActivityStore
  operationStore: OperationStore
  expectedApplicationId?: string
  expectedBotId?: string
  planKey: Uint8Array
  clock?: () => Date
  randomId?: () => string
}
export interface InviteTargetChangePlan extends InviteTargetAuditRequest {
  action: InviteTargetChangeAction
  applicationId: string
  botId: string
  invite: InviteTargetChangeNativeView
  access: InviteTargetChangeAccess
  roleAssignment: InviteRoleAssignmentReview
  requestedUserIds: readonly string[]
  changedUserIds: readonly string[]
  before: { userCount: number; setDigest: string }
  after: { userCount: number; setDigest: string }
  job: InviteTargetUsersJobView
  auditReason: string
  operationKeyHash: string
  createdAt: string
  digest: string
  writeRequired: boolean
  atomicSnapshotVerified: false
  externalConcurrencyExcluded: false
  jobAttributionVerified: false
  acceptanceDuringChangeExcluded: false
  reviewReasonSentToDiscord: false
  schemaVersion: number
  status: "planned" | "already-current"
  risks: readonly string[]
  warnings: readonly string[]
}
export interface InviteTargetChangeResult extends InviteTargetAuditRequest {
  action: InviteTargetChangeAction
  applicationId: string
  botId: string
  activityId: string | null
  changedUserIds: readonly string[]
  changedUserCount: number
  beforeUserCount: number
  afterUserCount: number
  observedUserCount: number
  observedSetDigest: string
  mutationAcknowledged: boolean
  readbackMatched: true
  atomicSnapshotVerified: false
  externalConcurrencyExcluded: false
  jobAttributionVerified: false
  acceptanceDuringChangeExcluded: false
  reviewReasonSentToDiscord: false
  operationKeyHash: string
  planDigest: string
  schemaVersion: number
  status: "already-current" | "completed"
}
const UNAVAILABLE = "invite-target-change-state-unavailable"
function digestValue(value: unknown): string { return typeof value === "string" && REVIEWED_PLAN_DIGEST_PATTERN.test(value) ? value : UNAVAILABLE }
export class InviteTargetChangePlanChangedError extends Error {
  readonly expectedDigest: string
  readonly actualDigest: string
  constructor(expectedDigest: string, actualDigest: string) {
    super("Discord invite target change plan changed; review a fresh plan")
    this.name = "InviteTargetChangePlanChangedError"
    this.expectedDigest = digestValue(expectedDigest)
    this.actualDigest = digestValue(actualDigest)
  }
}
export class InviteTargetChangeExecutionError extends Error {
  readonly result: Readonly<Record<string, unknown>>
  constructor(result: Record<string, unknown>) {
    super("Discord invite target change did not finish with complete outcome recording")
    this.name = "InviteTargetChangeExecutionError"
    try { this.result = captureInviteTargetChangeValue(result) } catch { this.result = Object.freeze({ status: "uncertain", error: "InviteTargetChangeEvidenceUnavailable" }) }
  }
}
const KIND = "invite-target-change"
const PLAN_DOMAIN = "guildcontrol-invite-target-change-plan.v1"
const REQUEST_DOMAIN = "guildcontrol-invite-target-change-request.v1"
const NATIVE_ABORT = AbortSignal.prototype.throwIfAborted
const DATE_ISO = Date.prototype.toISOString
const DATE_TIME = Date.prototype.getTime
const TYPED_ARRAY_PROTOTYPE = Object.getPrototypeOf(Uint8Array.prototype)
const TYPED_ARRAY_LENGTH = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, "byteLength")!.get!
const TYPED_ARRAY_BUFFER = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, "buffer")!.get!
const TYPED_ARRAY_SET = Uint8Array.prototype.set
const NATIVE_WEAK_SET = WeakSet
const WEAK_SET_ADD = WeakSet.prototype.add
const WEAK_SET_HAS = WeakSet.prototype.has
function admit<T extends Error>(admitted: WeakSet<object>, error: T): T { WEAK_SET_ADD.call(admitted, error); return error }
const LIMITATIONS = Object.freeze({ atomicSnapshotVerified: false, externalConcurrencyExcluded: false, jobAttributionVerified: false, acceptanceDuringChangeExcluded: false, reviewReasonSentToDiscord: false } as const)
const RISKS = Object.freeze(["One non-retried native recipient mutation; no rollback or automatic role removal", "External changes and invite acceptance can race the observed bookends"])
const WARNINGS = Object.freeze(["Recipient removal does not revoke existing membership or roles", "Existing members may accept; role grants survive recipient removal, invite expiry and deletion", "Later role or overwrite edits can change authority", "Exact readback is an observed desired set, not atomicity, uninterrupted authority or job attribution"])
function warnings(invite: InviteTargetChangeNativeView): readonly string[] { return invite.flags === 1 ? Object.freeze([...WARNINGS, "Discord reports a guest invite for a voice channel; guest membership/acceptance behavior remains unverified; persistent role grants are unsupported"]) : WARNINGS }
type Data = Record<string, unknown>
type Authority = Readonly<InviteTargetChangeAuthorityReview>
interface Observation { authority: Authority; users: InviteTargetUsersSnapshot; job: InviteTargetUsersJobView }
interface Review { plan: InviteTargetChangePlan; observation: Observation; delta: InviteTargetChangeDelta }
interface Ports {
  app: DiscordClient["getCurrentApplication"]
  user: DiscordClient["getCurrentUser"]
  csv: NonNullable<InviteTargetChangeServiceClient["getInviteTargetUsersForAudit"]>
  job: NonNullable<InviteTargetChangeServiceClient["getInviteTargetUsersJobStatusForAudit"]>
  mutate: NonNullable<InviteTargetChangeServiceClient["changeInviteTargetUsersForManagement"]>
  authority: InviteService["reviewInviteTargetChangeAuthority"]
  get: OperationStore["get"]
  reserve: OperationStore["reserve"]
  finish: OperationStore["finish"]
  append: ActivityStore["append"]
}
function fail(): never { throw new Error("Discord invite target change evidence is invalid or unavailable") }
function record(value: unknown, keys?: readonly string[], required: readonly string[] = []): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const raw = value as Data
  if (keys && (Object.keys(raw).length !== keys.length || keys.some(key => !Object.hasOwn(raw, key))) || required.some(key => !Object.hasOwn(raw, key))) fail()
  return raw
}
function own(raw: Data, key: string): unknown { if (!Object.hasOwn(raw, key)) fail(); return raw[key] }
function integer(value: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0) || value < minimum || value > maximum) fail(); return value }
function abort(options: RequestOptions): void { if (options.signal) NATIVE_ABORT.call(options.signal) }
function keyCopy(value: Uint8Array): Uint8Array {
  try {
    if (utilTypes.isProxy(value) || !utilTypes.isUint8Array(value)) fail()
    const length = TYPED_ARRAY_LENGTH.call(value) as number
    if (length < 32 || length > 1024 || utilTypes.isSharedArrayBuffer(TYPED_ARRAY_BUFFER.call(value))) fail()
    const key = new Uint8Array(length); TYPED_ARRAY_SET.call(key, value); return key
  } catch { fail() }
}
function provider(error: unknown): { status: number; code: number | "unknown" } | null {
  if (!error || typeof error !== "object" || utilTypes.isProxy(error) || Object.getPrototypeOf(error) !== DiscordApiError.prototype) return null
  const status = Object.getOwnPropertyDescriptor(error, "status"), code = Object.getOwnPropertyDescriptor(error, "code")
  if (!status || !("value" in status) || !Number.isSafeInteger(status.value) || status.value < 100 || status.value > 599) return null
  return { status: status.value as number, code: code && "value" in code && Number.isSafeInteger(code.value) && code.value >= 0 ? code.value as number : "unknown" }
}
function immutable(invite: InviteTargetChangeNativeView): Omit<InviteTargetChangeNativeView, "uses"> { const { uses: ignored, ...identity } = invite; void ignored; return identity }
function assertReviewText(value: unknown, code: string): void { if (typeof value !== "string" || value.includes(code) || DISCORD_INVITE_URL_PATTERN.test(value)) fail() }

export class InviteTargetChangeService {
  readonly #options: Pick<InviteTargetChangeServiceOptions, "client" | "authority" | "policy" | "activityStore" | "operationStore">
  readonly #key: Uint8Array
  readonly #app: string | undefined
  readonly #bot: string | undefined
  readonly #clock: () => Date
  readonly #random: () => string
  constructor(options: InviteTargetChangeServiceOptions) {
    this.#options = { client: options.client, authority: options.authority, policy: options.policy, activityStore: options.activityStore, operationStore: options.operationStore }
    this.#key = keyCopy(options.planKey); this.#app = options.expectedApplicationId; this.#bot = options.expectedBotId
    this.#clock = options.clock ?? (() => new Date()); this.#random = options.randomId ?? randomUUID
  }
  #timestamp(): string { try { return DATE_ISO.call(this.#clock()) } catch { fail() } }
  #now(): bigint { try { const value = DATE_TIME.call(this.#clock()); if (!Number.isSafeInteger(value)) fail(); return BigInt(value) * 1_000_000n } catch { fail() } }
  #pins(app: string, bot: string): void { if (canonicalInviteTargetAuditId(app) !== this.#app || canonicalInviteTargetAuditId(bot) !== this.#bot) fail() }
  #ports(): Ports {
    try {
      const { client, authority, operationStore: store, activityStore: activity } = this.#options
      const app = client.getCurrentApplication, user = client.getCurrentUser, csv = client.getInviteTargetUsersForAudit, job = client.getInviteTargetUsersJobStatusForAudit, mutate = client.changeInviteTargetUsersForManagement, review = authority.reviewInviteTargetChangeAuthority
      if ([app, user, csv, job, mutate, review].some(port => typeof port !== "function")) fail()
      return { app: app.bind(client), user: user.bind(client), csv: csv!.bind(client), job: job!.bind(client), mutate: mutate!.bind(client), authority: review.bind(authority), get: store.get.bind(store), reserve: store.reserve.bind(store), finish: store.finish.bind(store), append: activity.append.bind(activity) }
    } catch { fail() }
  }
  #context(request: NormalizedInviteTargetChangeRequest): InviteTargetChangeAuthorityRequest { return normalizeInviteTargetChangeAuthorityRequest({ guildId: request.guildId, channelId: request.channelId, inviteRef: request.inviteRef, ...(Object.hasOwn(request, "acknowledgePersistentGrants") ? { acknowledgePersistentGrants: request.acknowledgePersistentGrants } : {}) }) }
  #digest(domain: string, value: unknown): string { return reviewedPlanDigest(this.#key, captureInviteTargetChangeValue({ domain, value })) }
  #requestProof(app: string, bot: string, request: NormalizedInviteTargetChangeRequest): string { return this.#digest(REQUEST_DOMAIN, { app, bot, request }) }
  async #read<T>(operation: () => Promise<T>, options: RequestOptions): Promise<T> { try { abort(options); const value = captureInviteTargetChangeValue(await operation()); abort(options); return value } catch { fail() } }
  #native(value: unknown, request: NormalizedInviteTargetChangeRequest): InviteTargetChangeNativeView {
    const raw = record(value, ["type", "guildId", "channelId", "inviterUserId", "createdAt", "expiresAt", "maxAgeSeconds", "maxUses", "uses", "temporaryMembership", "flags", "roleIds", "target"])
    if (raw.type !== 0 || raw.guildId !== request.guildId || raw.channelId !== request.channelId || raw.inviterUserId !== null && canonicalInviteTargetAuditId(raw.inviterUserId) !== raw.inviterUserId || typeof raw.temporaryMembership !== "boolean") fail()
    const now = this.#now(), created = exactIsoTimestampInstant(raw.createdAt), expires = exactIsoTimestampInstant(raw.expiresAt)
    if (created > now || expires <= now || expires <= created) fail()
    integer(raw.maxAgeSeconds, 1, INVITE_LIMITS.maxAgeSeconds); const maxUses = integer(raw.maxUses, 1, INVITE_LIMITS.maxUses); integer(raw.uses, 0, maxUses - 1); integer(raw.flags, 0, 1)
    if (!Array.isArray(raw.roleIds) || raw.roleIds.length > INVITE_LIMITS.roleIds || raw.roleIds.some(id => canonicalInviteTargetAuditId(id) !== id) || new Set(raw.roleIds).size !== raw.roleIds.length || (raw.temporaryMembership || raw.flags === 1) && raw.roleIds.length > 0) fail()
    if (record(raw.target, ["kind"]).kind !== "ordinary") fail()
    return raw as unknown as InviteTargetChangeNativeView
  }
  async #authority(app: string, bot: string, request: NormalizedInviteTargetChangeRequest, options: RequestOptions, ports: Ports): Promise<Authority> {
    this.#pins(app, bot); this.#options.policy.assertInviteTargetChangeAllowed(request.guildId, request.channelId)
    const application = record(await this.#read(() => ports.app(options), options), undefined, ["id", "bot"]), user = record(await this.#read(() => ports.user(options), options), undefined, ["id", "bot"]), appBot = record(application.bot, undefined, ["id"])
    if (application.id !== app || appBot.id !== bot || user.id !== bot || user.bot !== true || Object.hasOwn(appBot, "bot") && appBot.bot !== true || Object.hasOwn(appBot, "system") && appBot.system !== false || Object.hasOwn(user, "system") && user.system !== false) fail()
    const raw = record(await this.#read(() => ports.authority(app, bot, this.#context(request), options), options), ["code", "invite", "access", "roleAssignment", "identityDigest", "authorityDigest"])
    if (typeof raw.code !== "string" || raw.code.length < 1 || raw.code.length > INVITE_LIMITS.codeCharacters || raw.code === "." || raw.code === ".." || /[\u0000-\u001f\u007f]/u.test(raw.code) || createInviteReference(this.#key, request.guildId, raw.code) !== request.inviteRef) fail()
    assertReviewText(request.auditReason, raw.code)
    if (digestValue(raw.identityDigest) === UNAVAILABLE || digestValue(raw.authorityDigest) === UNAVAILABLE) fail()
    const invite = this.#native(raw.invite, request), access = record(raw.access, ["complete", "manageGuild", "botIsGuildOwner", "botAdministrator", "basis", "manageRoles"])
    if (access.complete !== true || access.manageGuild !== true || access.basis !== "local-guild-owner-or-manage-guild" || typeof access.botIsGuildOwner !== "boolean" || typeof access.botAdministrator !== "boolean" || typeof access.manageRoles !== "boolean") fail()
    const role = record(raw.roleAssignment)
    if (invite.roleIds.length === 0) { if (record(role, ["kind"]).kind !== "none") fail() }
    else {
      record(role, ["acknowledgePersistentGrants", "assignedRoles", "channelEvidence", "highRiskPermissionGains", "impact", "kind", "persistence", "roleIds"])
      if (request.acknowledgePersistentGrants !== true || access.manageRoles !== true || role.kind !== "grant" || role.acknowledgePersistentGrants !== true || role.persistence !== "manual-removal-required" || !isDeepStrictEqual(role.roleIds, invite.roleIds) || !Array.isArray(role.assignedRoles) || role.assignedRoles.length !== invite.roleIds.length || !Array.isArray(role.highRiskPermissionGains)) fail()
      record(role.channelEvidence); const impact = record(role.impact, undefined, ["coverage", "changedChannels", "channels", "evaluatedChannels", "guildPermissions", "projection"])
      if (impact.projection !== "minimum-new-member" || !Array.isArray(impact.channels)) fail()
      for (const assigned of role.assignedRoles) assertReviewText(own(record(assigned), "name"), raw.code)
      for (const channel of impact.channels) assertReviewText(own(record(channel), "channelName"), raw.code)
    }
    return raw as unknown as Authority
  }
  #same(before: Authority, after: Authority): void {
    if (before.code !== after.code || before.identityDigest !== after.identityDigest || before.authorityDigest !== after.authorityDigest || !isDeepStrictEqual(immutable(before.invite), immutable(after.invite)) || !isDeepStrictEqual(before.access, after.access) || !isDeepStrictEqual(before.roleAssignment, after.roleAssignment) || after.invite.uses < before.invite.uses) fail()
  }
  async #observe(app: string, bot: string, request: NormalizedInviteTargetChangeRequest, options: RequestOptions, ports: Ports): Promise<Observation> {
    const before = await this.#authority(app, bot, request, options, ports)
    const [csv, rawJob] = await Promise.all([this.#read(() => ports.csv(before.code, options), options), this.#read(() => ports.job(before.code, options), options)])
    const users = snapshotInviteTargetUsers(csv), job = projectInviteTargetUsersJob(rawJob)
    if (job.status === 1) fail()
    const after = await this.#authority(app, bot, request, options, ports); this.#same(before, after)
    return Object.freeze({ authority: after, users, job })
  }
  #planDigest(app: string, bot: string, request: NormalizedInviteTargetChangeRequest, observation: Observation, delta: InviteTargetChangeDelta): string {
    return this.#digest(PLAN_DOMAIN, { app, bot, request, authority: observation.authority, before: { userCount: delta.beforeUserCount, setDigest: inviteTargetUsersSetDigest(this.#key, delta.before) }, after: { userCount: delta.afterUserCount, setDigest: inviteTargetUsersSetDigest(this.#key, delta.after) }, changedUserIds: delta.changedUserIds, writeRequired: !delta.noOp, noProcessingJobObserved: true, risks: RISKS, warnings: warnings(observation.authority.invite) })
  }
  async #review(app: string, bot: string, request: NormalizedInviteTargetChangeRequest, options: RequestOptions, ports: Ports): Promise<Review> {
    const observation = await this.#observe(app, bot, request, options, ports), delta = deriveInviteTargetChangeDelta(observation.users, { action: request.action, userIds: request.userIds })
    if (!delta.noOp) this.#options.policy.assertInviteTargetUsersChangeAllowed(delta.changedUserIds)
    const digest = this.#planDigest(app, bot, request, observation, delta), authority = observation.authority
    const plan: InviteTargetChangePlan = captureInviteTargetChangeValue({ guildId: request.guildId, channelId: request.channelId, inviteRef: request.inviteRef, action: request.action, applicationId: app, botId: bot, invite: authority.invite, access: authority.access, roleAssignment: authority.roleAssignment, requestedUserIds: delta.requestedUserIds, changedUserIds: delta.changedUserIds, before: { userCount: delta.beforeUserCount, setDigest: inviteTargetUsersSetDigest(this.#key, delta.before) }, after: { userCount: delta.afterUserCount, setDigest: inviteTargetUsersSetDigest(this.#key, delta.after) }, job: observation.job, auditReason: request.auditReason, operationKeyHash: request.operationKeyHash, createdAt: this.#timestamp(), digest, writeRequired: !delta.noOp, ...LIMITATIONS, schemaVersion: SCHEMA_VERSION, status: delta.noOp ? "already-current" : "planned", risks: RISKS, warnings: warnings(authority.invite) })
    return Object.freeze({ plan, observation, delta })
  }
  async #stored(request: NormalizedInviteTargetChangeRequest, ports: Ports): Promise<unknown> { const raw = await ports.get(KIND, request.operationKeyHash); return raw === undefined ? undefined : captureInviteTargetChangeValue(raw) }
  async #owned(pending: OperationReceipt, proof: string, app: string, bot: string, request: NormalizedInviteTargetChangeRequest, ports: Ports): Promise<void> {
    const stored = await this.#stored(request, ports)
    if (!isDeepStrictEqual(stored, pending) || proof !== this.#requestProof(app, bot, request)) fail()
  }
  #base(app: string, bot: string, request: NormalizedInviteTargetChangeRequest, digest: string): Data { return { guildId: request.guildId, channelId: request.channelId, inviteRef: request.inviteRef, action: request.action, applicationId: app, botId: bot, operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION, ...LIMITATIONS } }
  #receipt(activityId: string, request: NormalizedInviteTargetChangeRequest, digest: string, status: OperationReceipt["status"], acknowledged: boolean, error: string | null = null): OperationReceipt {
    return captureInviteTargetChangeValue({ kind: KIND, activityId, guildId: request.guildId, operationKeyHash: request.operationKeyHash, planDigest: digest, schemaVersion: 1, timestamp: this.#timestamp(), status, error, verification: status === "completed" ? "match" : null, resourceId: acknowledged ? request.channelId : null })
  }
  #entry(activityId: string, request: NormalizedInviteTargetChangeRequest, plan: InviteTargetChangePlan, status: "pending" | "completed" | "failed" | "uncertain", error: string | null = null): ActivityEntry {
    return captureInviteTargetChangeValue({ kind: KIND, action: request.action, guildId: request.guildId, channelId: request.channelId, inviteRef: request.inviteRef, id: activityId, operationKeyHash: request.operationKeyHash, planDigest: plan.digest, beforeUserCount: plan.before.userCount, afterUserCount: plan.after.userCount, changedUserCount: plan.changedUserIds.length, beforeSetDigest: plan.before.setDigest, afterSetDigest: plan.after.setDigest, schemaVersion: SCHEMA_VERSION, timestamp: this.#timestamp(), status, error, verification: status === "completed" ? "match" : null })
  }
  #result(app: string, bot: string, request: NormalizedInviteTargetChangeRequest, review: Review, activityId: string | null, observed: Observation, acknowledged: boolean): InviteTargetChangeResult {
    return captureInviteTargetChangeValue({ ...this.#base(app, bot, request, review.plan.digest), activityId, changedUserIds: review.delta.changedUserIds, changedUserCount: review.delta.changedUserIds.length, beforeUserCount: review.delta.beforeUserCount, afterUserCount: review.delta.afterUserCount, observedUserCount: inviteTargetUsersView(observed.users).userCount, observedSetDigest: inviteTargetUsersSetDigest(this.#key, observed.users), mutationAcknowledged: acknowledged, readbackMatched: true, status: acknowledged ? "completed" : "already-current" }) as unknown as InviteTargetChangeResult
  }
  #prepare(app: string, bot: string, value: InviteTargetChangeRequest, supplied: RequestOptions): { request: NormalizedInviteTargetChangeRequest; options: Readonly<RequestOptions>; ports: Ports } {
    const request = normalizeInviteTargetChangeRequest(value), options = captureInviteTargetChangeRequestOptions(supplied)
    this.#pins(app, bot); this.#options.policy.assertInviteTargetChangeAllowed(request.guildId, request.channelId)
    return { request, options, ports: this.#ports() }
  }
  async plan(app: string, bot: string, value: InviteTargetChangeRequest, supplied: RequestOptions = {}): Promise<InviteTargetChangePlan> {
    try { const { request, options, ports } = this.#prepare(app, bot, value, supplied); if (await this.#stored(request, ports) !== undefined) fail(); return (await this.#review(app, bot, request, options, ports)).plan } catch { fail() }
  }
  async execute(app: string, bot: string, value: InviteTargetChangeRequest, digest: string, supplied: RequestOptions = {}): Promise<InviteTargetChangeResult> {
    const admitted = new NATIVE_WEAK_SET<object>()
    try { return await this.#execute(app, bot, value, digest, supplied, admitted) }
    catch (error) {
      if (error && typeof error === "object" && WEAK_SET_HAS.call(admitted, error)) throw error
      fail()
    }
  }
  async #execute(app: string, bot: string, value: InviteTargetChangeRequest, digest: string, supplied: RequestOptions, admitted: WeakSet<object>): Promise<InviteTargetChangeResult> {
    const { request, options, ports } = this.#prepare(app, bot, value, supplied)
    if (digestValue(digest) === UNAVAILABLE) fail()
    const base = this.#base(app, bot, request, digest)
    if (await this.#stored(request, ports) !== undefined) throw admit(admitted, new InviteTargetChangeExecutionError({ ...base, status: "blocked-operation-conflict", error: "OperationKeyAlreadyReserved" }))
    let original: Review
    try { original = await this.#review(app, bot, request, options, ports) } catch { throw admit(admitted, new InviteTargetChangePlanChangedError(digest, UNAVAILABLE)) }
    if (original.plan.digest !== digest) throw admit(admitted, new InviteTargetChangePlanChangedError(digest, original.plan.digest))
    if (original.delta.noOp) return this.#result(app, bot, request, original, null, original.observation, false)
    const proof = this.#requestProof(app, bot, request), activityId = this.#random()
    if (typeof activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(activityId) || activityId.includes(original.observation.authority.code)) fail()
    const pending = this.#receipt(activityId, request, digest, "pending", false)
    let reserved = false, pendingRecorded = false, auditAttempted = false, dispatched = false, acknowledged = false, owned = false
    let observed: Observation | null = null
    try {
      abort(options)
      const reservation = record(captureInviteTargetChangeValue(await ports.reserve(pending)), ["created", "receipt"])
      if (own(reservation, "created") !== true || !isDeepStrictEqual(own(reservation, "receipt"), pending)) fail()
      reserved = true; auditAttempted = true
      await ports.append(this.#entry(activityId, request, original.plan, "pending")); pendingRecorded = true
      await this.#owned(pending, proof, app, bot, request, ports)
      const fresh = await this.#review(app, bot, request, options, ports)
      if (fresh.plan.digest !== digest || fresh.delta.noOp) throw admit(admitted, new InviteTargetChangePlanChangedError(digest, fresh.plan.digest))
      const input = captureInviteTargetChangeValue({ action: request.action, userIds: fresh.delta.changedUserIds })
      await this.#owned(pending, proof, app, bot, request, ports)
      this.#pins(app, bot); this.#options.policy.assertInviteTargetChangeAllowed(request.guildId, request.channelId); this.#options.policy.assertInviteTargetUsersChangeAllowed(fresh.delta.changedUserIds)
      this.#native(fresh.observation.authority.invite, request)
      if (this.#planDigest(app, bot, request, fresh.observation, fresh.delta) !== digest || this.#requestProof(app, bot, request) !== proof) fail()
      abort(options)
      dispatched = true
      const response: unknown = await ports.mutate(fresh.observation.authority.code, input, options)
      if (response !== undefined) fail()
      acknowledged = true; abort(options)
      observed = await this.#observe(app, bot, request, options, ports)
      this.#same(fresh.observation.authority, observed.authority)
      if (inviteTargetUsersSetDigest(this.#key, observed.users) !== original.plan.after.setDigest) fail()
      abort(options)
    } catch (error) {
      const api = provider(error), definite = !dispatched || !acknowledged && api !== null && api.status >= 400 && api.status < 500 && api.status !== 408 && api.status !== 429
      let status: "failed" | "uncertain" = definite ? "failed" : "uncertain"
      const errorCode = auditAttempted && !pendingRecorded ? "PendingActivityRecordError" : api ? `DiscordApiError.${api.status}.${api.code}` : "InviteTargetChangeVerificationError"
      let operationRecordError: string | null = "ReservationOwnershipUnconfirmed", activityRecordError: string | null = auditAttempted && !pendingRecorded ? "ActivityRecordError" : null
      if (reserved) {
        try { const terminal = this.#receipt(activityId, request, digest, status, acknowledged, errorCode); await this.#owned(pending, proof, app, bot, request, ports); owned = true; await ports.finish(terminal); operationRecordError = null } catch { operationRecordError = owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed" }
      }
      if (!owned) status = "uncertain"
      if (pendingRecorded) { try { await ports.append(this.#entry(activityId, request, original.plan, status, errorCode)) } catch { activityRecordError = "ActivityRecordError" } }
      throw admit(admitted, new InviteTargetChangeExecutionError({ ...base, activityId, status, error: errorCode, mutationAcknowledged: acknowledged, readbackMatched: false, operationRecordError, activityRecordError }))
    }
    const result = this.#result(app, bot, request, original, activityId, observed!, true)
    try { const terminal = this.#receipt(activityId, request, digest, "completed", true); await this.#owned(pending, proof, app, bot, request, ports); owned = true; await ports.finish(terminal) }
    catch {
      try { await ports.append(this.#entry(activityId, request, original.plan, "uncertain", "OperationRecordError")) } catch {}
      throw admit(admitted, new InviteTargetChangeExecutionError({ ...result, status: owned ? "completed-operation-record-failed" : "uncertain", operationRecordError: owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed" }))
    }
    try { await ports.append(this.#entry(activityId, request, original.plan, "completed")) } catch { throw admit(admitted, new InviteTargetChangeExecutionError({ ...result, status: "completed-audit-failed", activityRecordError: "ActivityRecordError" })) }
    return result
  }
}
