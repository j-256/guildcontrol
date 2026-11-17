import { randomUUID } from "node:crypto"
import { types as utilTypes } from "node:util"

import { normalizeAbsoluteTimeoutTimestamp, absoluteTimeoutInstant, assertAbsoluteTimeoutDeadline, assertAbsoluteTimeoutDispatchDeadline, captureAbsoluteTimeoutValue, captureAbsoluteTimeoutRequestOptions, hasAbsoluteTimeoutSelection } from "./absolute-timeout.js"

import type {
  ActivityStore,
  MemberModerationActivity,
  MemberModerationActivityAction,
} from "./activity-log.js"
import {
  ADMINISTRATION_LIMITS,
  DISCORD_LIMITS,
  DISCORD_SNOWFLAKE_MAX,
  DISCORD_SNOWFLAKE_PATTERN,
  MEMBER_MODERATION_ACTIONS,
  SCHEMA_VERSION,
} from "./constants.js"
import {
  encodeDiscordAuditReason,
  type DiscordClient,
} from "./discord-client.js"
import {
  AdministrationExecutionError,
  AdministrationOperationConflictError,
  AdministrationPlanChangedError,
  DiscordApiError,
  errorMessage,
} from "./errors.js"
import {
  type OperationReceipt,
  type OperationStore,
  operationKeyHash,
} from "./operation-store.js"
import {
  evaluateGuildMemberPermissions,
  hasGuildPermission,
  unknownDiscordPermissionBits,
  type DiscordPermissionName,
  type GuildMemberPermissionResult,
} from "./permissions.js"
import { stableString } from "./normalize.js"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"
import type { ScopePolicy } from "./policy.js"
import {
  createReviewedPlanKey,
  REVIEWED_PLAN_DIGEST_PATTERN,
  reviewedPlanDigest,
} from "./reviewed-plan.js"
import type {
  DiscordBan,
  DiscordGuild,
  DiscordGuildMember,
  DiscordRole,
  DiscordUser,
  RequestOptions,
} from "./types.js"

const STATE_UNAVAILABLE = "administration-state-unavailable"
const ABSOLUTE_REQUEST_DOMAIN = "guildcontrol-member-moderation-absolute-request.v1"
const ABSOLUTE_PLAN_DOMAIN = "guildcontrol-member-moderation-absolute-plan.v1"
const THROW_IF_ABORTED = AbortSignal.prototype.throwIfAborted
const ABSOLUTE_READ_ROUTES = Object.freeze({ application: "/applications/@me", user: "/users/@me", guild: "/guilds/{guild.id}", roles: "/guilds/{guild.id}/roles", member: "/guilds/{guild.id}/members/{user.id}" })
type AbsoluteReadRoute = typeof ABSOLUTE_READ_ROUTES[keyof typeof ABSOLUTE_READ_ROUTES]
const SECONDS_REQUEST_DOMAIN = "guildcontrol-member-moderation-seconds-request.v1"
const ACTIONS: ReadonlySet<string> = new Set(MEMBER_MODERATION_ACTIONS)
const REQUEST_KEYS = [
  "action",
  "auditReason",
  "deleteMessageSeconds",
  "durationMinutes",
  "durationSeconds",
  "timeoutUntil",
  "guildId",
  "operationKey",
  "userId",
] as const

export interface MemberModerationRequest {
  action: MemberModerationActivityAction
  auditReason: string
  deleteMessageSeconds?: number
  durationMinutes?: number
  durationSeconds?: number
  timeoutUntil?: string
  guildId: string
  operationKey: string
  userId: string
}

export interface NormalizedMemberModerationRequest {
  action: MemberModerationActivityAction
  auditReason: string
  deleteMessageSeconds: number | null
  durationMinutes: number | null
  durationSeconds?: number
  timeoutUntil?: string
  guildId: string
  operationKey: string
  operationKeyHash: string
  userId: string
}

export interface MemberModerationPrivacyProjection {
  persistence: "content-free-outcomes-only"
  rawPayloadExposed: false
  transientUntrustedFields: readonly [
    "globalName",
    "nickname",
    "username",
  ]
}

export interface MemberModerationVerificationBoundary {
  automaticRetry: false
  freshApiReadback: true
  mutationResponse: "action-dependent"
  rollback: "not-automatic"
}

export interface MemberModerationPlan {
  action: MemberModerationActivityAction
  applicationId: string
  auditReason: string
  botId: string
  createdAt: string
  digest: string
  guildId: string
  operationKeyHash: string
  parameters: {
    deleteMessageSeconds: number | null
    durationMinutes: number | null
    durationSeconds?: number
    timeoutUntil?: string
    estimatedTimeoutUntil: string | null
  }
  permission: {
    botAdministrator: boolean
    botHighestRolePosition: number
    effectivePermissionNames: DiscordPermissionName[]
    effectivePermissions: string
    required: DiscordPermissionName
    targetAdministrator: boolean | null
    targetHighestRolePosition: number | null
    unknownPermissionBits: string
  }
  privacy: MemberModerationPrivacyProjection
  risks: string[]
  schemaVersion: number
  status: "planned"
  target: {
    banState: "banned" | "not-banned"
    bot: boolean
    currentTimeoutUntil: string | null
    globalName: string | null
    id: string
    membership: "member" | "non-member"
    nickname: string | null
    username: string
  }
  verificationBoundary: MemberModerationVerificationBoundary
  warnings: string[]
}

export type MemberModerationObservedState =
  | {
      kind: "ban"
      state: "banned" | "not-banned"
    }
  | {
      kind: "membership"
      state: "member" | "non-member"
    }
  | {
      kind: "timeout"
      timeoutUntil: string | null
    }

export interface MemberModerationResult {
  action: MemberModerationActivityAction
  activityId: string
  guildId: string
  observedState: MemberModerationObservedState
  operationKeyHash: string
  planDigest: string
  schemaVersion: number
  status: "completed" | "completed-with-drift"
  timeoutUntil: string | null
  userId: string
  verification: "drift" | "match"
}

export interface AdministrationServiceOptions {
  activityStore: ActivityStore
  client: Pick<
    DiscordClient,
    | "createGuildBan"
    | "getGuild"
    | "getGuildBan"
    | "getGuildMember"
    | "getGuildRoles"
    | "getUser"
    | "modifyGuildMemberTimeout"
    | "removeGuildBan"
    | "removeGuildMember"
  > & Partial<Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser">>
  expectedApplicationId?: string
  expectedBotId?: string
  clock?: () => Date
  operationStore: OperationStore
  planKey?: Uint8Array
  policy: ScopePolicy
  randomId?: () => string
}

interface ModerationState {
  ban: DiscordBan | undefined
  botMember: DiscordGuildMember
  botPermissions: GuildMemberPermissionResult
  guild: DiscordGuild
  roles: DiscordRole[]
  targetMember: DiscordGuildMember | undefined
  targetPermissions: GuildMemberPermissionResult | undefined
  targetUser: DiscordUser
}

interface ModerationReadback {
  observedState: MemberModerationObservedState
  timeoutUntil: string | null
  verification: "drift" | "match"
}

interface ModerationPendingProof {
  readonly applicationId: string
  readonly botId: string
  readonly receipt: Readonly<OperationReceipt>
  readonly requestDigest: string
}

type ModerationTargetOutcome = "settled" | "uncertain"

interface ModerationLockState {
  tails: Map<string, Promise<ModerationTargetOutcome>>
  uncertainTargets: Set<string>
}

const MODERATION_LOCKS = new WeakMap<OperationStore, ModerationLockState>()

function moderationLocks(operationStore: OperationStore): ModerationLockState {
  let state = MODERATION_LOCKS.get(operationStore)
  if (!state) {
    state = { tails: new Map(), uncertainTargets: new Set() }
    MODERATION_LOCKS.set(operationStore, state)
  }
  return state
}

class AdministrationStateError extends Error {
  override name = "AdministrationStateError"
}

function positiveSnowflake(value: unknown): value is string {
  return typeof value === "string"
    && DISCORD_SNOWFLAKE_PATTERN.test(value)
    && BigInt(value) >= 1n
    && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}

function assertIntegerRange(
  value: number,
  minimum: number,
  maximum: number,
  name: string,
): void {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${name} must be an integer between ${minimum} and ${maximum}`)
  }
}

export function normalizeMemberModerationRequest(
  request: MemberModerationRequest,
): NormalizedMemberModerationRequest {
  const absolute = hasAbsoluteTimeoutSelection(request)
  if (absolute) request = captureAbsoluteTimeoutValue(request)
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new RangeError("Discord member moderation request must be an exact object")
  }
  const record = request as unknown as Record<string, unknown>
  if (
    Object.keys(record).some((key) => !(REQUEST_KEYS as readonly string[]).includes(key))
    || typeof request.action !== "string"
    || typeof request.auditReason !== "string"
    || typeof request.guildId !== "string"
    || typeof request.operationKey !== "string"
    || typeof request.userId !== "string"
  ) {
    throw new RangeError("Discord member moderation request is invalid")
  }
  if (!ACTIONS.has(request.action)) {
    throw new RangeError("Discord member moderation action is not supported")
  }
  if (
    !positiveSnowflake(request.guildId)
    || !positiveSnowflake(request.userId)
    || absolute && (!absoluteSnowflake(request.guildId) || !absoluteSnowflake(request.userId))
  ) {
    throw new RangeError("Discord member moderation requires exact snowflake IDs")
  }
  encodeDiscordAuditReason(request.auditReason)

  let deleteMessageSeconds: number | null = null
  let durationMinutes: number | null = null
  let durationSeconds: number | undefined
  let timeoutUntil: string | undefined
  if (Object.hasOwn(request, "timeoutUntil")) {
    if (request.action !== "timeout" || Object.hasOwn(request, "durationMinutes") || Object.hasOwn(request, "durationSeconds") || Object.hasOwn(request, "deleteMessageSeconds")) throw new RangeError("Discord absolute timeout requires exactly one timeout selector")
    timeoutUntil = normalizeAbsoluteTimeoutTimestamp(request.timeoutUntil)
  } else if (Object.hasOwn(request, "durationSeconds")) {
    if (request.action !== "timeout" || Object.hasOwn(request, "durationMinutes")) {
      throw new RangeError("Discord timeout seconds require the timeout action and exactly one duration unit")
    }
    const selectedSeconds = request.durationSeconds
    assertIntegerRange(selectedSeconds as number, 1, ADMINISTRATION_LIMITS.timeoutSeconds, "Discord timeout durationSeconds")
    durationSeconds = selectedSeconds
    if (request.deleteMessageSeconds !== undefined) throw new RangeError("Discord timeout does not accept deleteMessageSeconds")
  } else if (request.action === "ban") {
    deleteMessageSeconds = request.deleteMessageSeconds ?? 0
    assertIntegerRange(
      deleteMessageSeconds,
      0,
      DISCORD_LIMITS.banDeleteMessageSeconds,
      "Discord ban message-history deletion seconds",
    )
    if (request.durationMinutes !== undefined) {
      throw new RangeError("Discord ban does not accept durationMinutes")
    }
  } else if (request.action === "timeout") {
    if (request.durationMinutes === undefined) {
      throw new RangeError("Discord timeout requires durationMinutes")
    }
    durationMinutes = request.durationMinutes
    assertIntegerRange(
      durationMinutes,
      1,
      ADMINISTRATION_LIMITS.timeoutMinutes,
      "Discord timeout durationMinutes",
    )
    if (request.deleteMessageSeconds !== undefined) {
      throw new RangeError("Discord timeout does not accept deleteMessageSeconds")
    }
  } else if (
    request.deleteMessageSeconds !== undefined
    || request.durationMinutes !== undefined
  ) {
    throw new RangeError(`Discord ${request.action} does not accept action parameters`)
  }

  return {
    action: request.action,
    auditReason: request.auditReason,
    deleteMessageSeconds,
    durationMinutes,
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    ...(timeoutUntil !== undefined ? { timeoutUntil } : {}),
    guildId: request.guildId,
    operationKey: request.operationKey,
    operationKeyHash: operationKeyHash(request.operationKey),
    userId: request.userId,
  }
}

function requiredPermission(
  action: MemberModerationActivityAction,
): DiscordPermissionName {
  if (action === "kick") return "KICK_MEMBERS"
  if (action === "timeout" || action === "remove-timeout") {
    return "MODERATE_MEMBERS"
  }
  return "BAN_MEMBERS"
}

function exactMember(
  member: DiscordGuildMember,
  expectedUserId: string,
  description: string,
): DiscordGuildMember {
  if (!member.user || member.user.id !== expectedUserId) {
    throw new AdministrationStateError(
      `Discord returned a different ${description} member than requested`,
    )
  }
  return member
}

function exactBan(
  ban: DiscordBan,
  expectedUserId: string,
): DiscordBan {
  if (ban.user.id !== expectedUserId) {
    throw new AdministrationStateError("Discord returned a different guild ban than requested")
  }
  return ban
}

function exactUser(user: DiscordUser, expectedUserId: string): DiscordUser {
  if (user.id !== expectedUserId) {
    throw new AdministrationStateError("Discord returned a different user than requested")
  }
  return user
}

async function optionalDiscordEntity<T>(promise: Promise<T>): Promise<T | undefined> {
  try {
    return await promise
  } catch (error) {
    if (error instanceof DiscordApiError && error.status === 404) return undefined
    throw error
  }
}

function timeoutState(member: DiscordGuildMember | undefined, strict = false): string | null {
  if (strict && (!member || !Object.hasOwn(member, "communication_disabled_until")
    || !(member.communication_disabled_until === null || isExplicitOffsetIso8601Timestamp(member.communication_disabled_until)))) {
    throw new AdministrationStateError("Discord returned incomplete member timeout evidence")
  }
  const value = member?.communication_disabled_until ?? null
  if (value === null) return null
  if (Number.isNaN(Date.parse(value))) {
    throw new AdministrationStateError("Discord returned an invalid member timeout timestamp")
  }
  return value
}

function assertCompletePermissions(
  result: GuildMemberPermissionResult,
  description: string,
): void {
  if (!result.complete) {
    throw new AdministrationStateError(
      `Discord ${description} permission evidence is incomplete: ${result.warnings.join("; ")}`,
    )
  }
}

function memberSnapshot(member: DiscordGuildMember) {
  return {
    communicationDisabledUntil: member.communication_disabled_until ?? null,
    roles: [...member.roles].sort(),
    userId: member.user?.id ?? null,
  }
}

function roleSnapshot(
  roles: readonly DiscordRole[],
  relevantRoleIds: ReadonlySet<string>,
) {
  return [...roles]
    .filter((role) => relevantRoleIds.has(role.id))
    .map((role) => ({
      id: role.id,
      permissions: role.permissions,
      position: role.position,
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
}

function safeErrorCode(error: unknown, strict = false): string {
  if (error instanceof DiscordApiError) {
    if (strict) {
      const status = Number.isSafeInteger(error.status) && error.status >= 100 && error.status <= 599 ? error.status : "unknown"
      const code = Number.isSafeInteger(error.code) && (error.code as number) >= 0 ? error.code : "unknown"
      return `DiscordApiError.${status}.${code}`
    }
    return `DiscordApiError.${error.status}.${error.code ?? "unknown"}`
  }
  if (strict) {
    if (error instanceof AdministrationStateError) return "AdministrationStateError"
    if (error instanceof AdministrationPlanChangedError) return "AdministrationPlanChangedError"
    if (error instanceof AdministrationOperationConflictError) return "AdministrationOperationConflictError"
    if (error instanceof DOMException && error.name === "AbortError") return "AbortError"
    return "Error"
  }
  const name = error instanceof Error ? error.name : "UnknownError"
  const normalized = name.replace(/[^A-Za-z0-9._:-]/gu, "").slice(0, 128)
  return normalized || "UnknownError"
}

function privacyProjection(): MemberModerationPrivacyProjection {
  return {
    persistence: "content-free-outcomes-only",
    rawPayloadExposed: false,
    transientUntrustedFields: [
      "globalName",
      "nickname",
      "username",
    ],
  }
}

function verificationBoundary(): MemberModerationVerificationBoundary {
  return {
    automaticRetry: false,
    freshApiReadback: true,
    mutationResponse: "action-dependent",
    rollback: "not-automatic",
  }
}

function receiptView(receipt: OperationReceipt) {
  return {
    activityId: receipt.activityId,
    error: receipt.error,
    guildId: receipt.guildId,
    operationKeyHash: receipt.operationKeyHash,
    status: receipt.status,
    timestamp: receipt.timestamp,
    userId: receipt.resourceId,
    verification: receipt.verification,
  }
}

function activityEntry(options: {
  activityId: string
  error?: string | null
  plan: MemberModerationPlan
  request: NormalizedMemberModerationRequest
  status: MemberModerationActivity["status"]
  timeoutUntil?: string | null
  timestamp: string
  verification?: "drift" | "match" | null
}): MemberModerationActivity {
  return {
    action: options.request.action,
    deleteMessageSeconds: options.request.deleteMessageSeconds,
    durationMinutes: options.request.durationMinutes,
    ...(options.request.durationSeconds !== undefined ? { durationSeconds: options.request.durationSeconds } : {}),
    ...(options.request.timeoutUntil !== undefined ? { requestedTimeoutUntil: options.request.timeoutUntil } : {}),
    error: options.error ?? null,
    guildId: options.request.guildId,
    id: options.activityId,
    kind: "member-moderation",
    operationKeyHash: options.request.operationKeyHash,
    planDigest: options.plan.digest,
    schemaVersion: SCHEMA_VERSION,
    status: options.status,
    timeoutUntil: options.timeoutUntil ?? null,
    timestamp: options.timestamp,
    userId: options.request.userId,
    verification: options.verification ?? null,
  }
}

function operationReceipt(options: {
  activityId: string
  error?: string | null
  plan: MemberModerationPlan
  request: NormalizedMemberModerationRequest
  status: OperationReceipt["status"]
  timestamp: string
  verification?: "drift" | "match" | null
}): OperationReceipt {
  return {
    activityId: options.activityId,
    error: options.error ?? null,
    guildId: options.request.guildId,
    kind: "member-moderation",
    operationKeyHash: options.request.operationKeyHash,
    planDigest: options.plan.digest,
    resourceId: options.status === "pending" || options.status === "failed"
      ? null
      : options.request.userId,
    schemaVersion: 1,
    status: options.status,
    timestamp: options.timestamp,
    verification: options.verification ?? null,
  }
}

function ownPendingMatches(actual: OperationReceipt | undefined, expected: Readonly<OperationReceipt>): boolean {
  if (!actual || typeof actual !== "object" || Array.isArray(actual)) return false
  const actualKeys = Reflect.ownKeys(actual)
  const expectedKeys = Reflect.ownKeys(expected)
  return actualKeys.length === expectedKeys.length
    && actualKeys.every(key => typeof key === "string" && Object.hasOwn(expected, key))
    && stableString(actual) === stableString(expected)
    && expected.kind === "member-moderation" && expected.status === "pending"
    && expected.resourceId === null && expected.schemaVersion === 1
    && expected.error === null && expected.verification === null
}

function targetKey(guildId: string, userId: string): string {
  return `${guildId}\0${userId}`
}

function executionBlocksTarget(error: unknown): boolean {
  if (
    !(error instanceof AdministrationExecutionError)
    || !error.result
    || typeof error.result !== "object"
    || !("status" in error.result)
  ) return false
  const status = (error.result as { status: unknown }).status
  return status === "uncertain" || status === "completed-operation-record-failed"
}

async function withTargetLock<T>(
  state: ModerationLockState,
  key: string,
  operation: () => Promise<T>,
  priorUncertainError: () => AdministrationExecutionError,
): Promise<T> {
  const prior = state.tails.get(key) ?? Promise.resolve("settled" as const)
  let release: (outcome: ModerationTargetOutcome) => void = () => undefined
  const tail = new Promise<ModerationTargetOutcome>((resolve) => {
    release = resolve
  })
  state.tails.set(key, tail)
  let outcome: ModerationTargetOutcome = "settled"
  try {
    if (state.uncertainTargets.has(key) || await prior === "uncertain") {
      outcome = "uncertain"
      state.uncertainTargets.add(key)
      throw priorUncertainError()
    }
    return await operation()
  } catch (error) {
    if (executionBlocksTarget(error)) {
      outcome = "uncertain"
      state.uncertainTargets.add(key)
    }
    throw error
  } finally {
    release(outcome)
    if (state.tails.get(key) === tail) state.tails.delete(key)
  }
}

function absoluteSnowflake(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/u.test(value) && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}
function absoluteAbort(options: RequestOptions): void {
  if (options.signal) THROW_IF_ABORTED.call(options.signal)
}
function absoluteMember(value: DiscordGuildMember, expectedId: string, connector = false, guildId?: string): DiscordGuildMember {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, "user") || !value.user || !Object.hasOwn(value.user, "id") || value.user.id !== expectedId
    || !Object.hasOwn(value.user, "username") || typeof value.user.username !== "string"
    || Object.hasOwn(value.user, "global_name") && value.user.global_name !== null && typeof value.user.global_name !== "string"
    || Object.hasOwn(value, "nick") && value.nick !== null && typeof value.nick !== "string"
    || !Object.hasOwn(value, "roles") || !Array.isArray(value.roles) || value.roles.some(id => !absoluteSnowflake(id)) || new Set(value.roles).size !== value.roles.length
    || guildId !== undefined && Object.hasOwn(value, "guild_id") && (value as DiscordGuildMember & { guild_id?: unknown }).guild_id !== guildId
    || connector && value.user.bot !== true || Object.hasOwn(value.user, "bot") && typeof value.user.bot !== "boolean"
    || Object.hasOwn(value.user, "system") && value.user.system !== false || Object.hasOwn(value, "pending") && typeof value.pending !== "boolean") {
    throw new AdministrationStateError("Discord absolute timeout member evidence is invalid")
  }
  return value
}
function absoluteTimeoutState(member: DiscordGuildMember): string | null {
  if (!member || !Object.hasOwn(member, "communication_disabled_until")) throw new AdministrationStateError("Discord absolute timeout expiry evidence is missing")
  return member.communication_disabled_until === null ? null : normalizeAbsoluteTimeoutTimestamp(member.communication_disabled_until)
}
function absoluteFailure(error: unknown): { code: string; status: number | null; providerCode: number | undefined } {
  if (!error || typeof error !== "object" || utilTypes.isProxy(error)) return { code: "Error", status: null, providerCode: undefined }
  const prototype = Object.getPrototypeOf(error)
  if (prototype === DiscordApiError.prototype) {
    const status = Object.getOwnPropertyDescriptor(error, "status"), code = Object.getOwnPropertyDescriptor(error, "code")
    const statusValue: unknown = status && "value" in status ? status.value : undefined
    const codeValue: unknown = code && "value" in code ? code.value : undefined
    const safeStatus = typeof statusValue === "number" && Number.isSafeInteger(statusValue) && statusValue >= 100 && statusValue <= 599 ? statusValue : null
    const safeCode = typeof codeValue === "number" && Number.isSafeInteger(codeValue) && codeValue >= 0 ? codeValue : undefined
    return { code: `DiscordApiError.${safeStatus ?? "unknown"}.${safeCode ?? "unknown"}`, status: safeStatus, providerCode: safeCode }
  }
  return { code: prototype === AdministrationPlanChangedError.prototype ? "AdministrationPlanChangedError" : prototype === AdministrationStateError.prototype ? "AdministrationStateError" : "Error", status: null, providerCode: undefined }
}

export class AdministrationService {
  readonly #activityStore: ActivityStore
  readonly #client: AdministrationServiceOptions["client"]
  readonly #clock: () => Date
  readonly #locks: ModerationLockState
  readonly #operationStore: OperationStore
  readonly #planKey: Uint8Array
  readonly #policy: ScopePolicy
  readonly #randomId: () => string
  readonly #expectedApplicationId: string | undefined
  readonly #expectedBotId: string | undefined

  constructor(options: AdministrationServiceOptions) {
    this.#activityStore = options.activityStore
    this.#client = options.client
    this.#expectedApplicationId = options.expectedApplicationId
    this.#expectedBotId = options.expectedBotId
    this.#clock = options.clock || (() => new Date())
    this.#locks = moderationLocks(options.operationStore)
    this.#operationStore = options.operationStore
    this.#planKey = options.planKey ? new Uint8Array(options.planKey) : createReviewedPlanKey()
    this.#policy = options.policy
    this.#randomId = options.randomId || randomUUID
  }

  async plan(
    applicationId: string,
    botId: string,
    request: MemberModerationRequest,
    options: RequestOptions = {},
  ): Promise<MemberModerationPlan> {
    const normalized = normalizeMemberModerationRequest(request)
    if (normalized.timeoutUntil !== undefined) {
      try { return await this.#planNormalized(applicationId, botId, normalized, captureAbsoluteTimeoutRequestOptions(options)) }
      catch { throw new AdministrationStateError("Discord absolute timeout review evidence is invalid or unavailable") }
    }
    return this.#planNormalized(applicationId, botId, normalized, options)
  }

  #strictRequestDigest(applicationId: string, botId: string, request: NormalizedMemberModerationRequest): string {
    return reviewedPlanDigest(this.#planKey, { domain: request.timeoutUntil !== undefined ? ABSOLUTE_REQUEST_DOMAIN : SECONDS_REQUEST_DOMAIN, applicationId, botId, request })
  }

  async #state(
    applicationId: string,
    botId: string,
    request: NormalizedMemberModerationRequest,
    options: RequestOptions,
    proof?: ModerationPendingProof,
    ownership?: (owned: boolean) => void,
  ): Promise<ModerationState> {
    if (!positiveSnowflake(applicationId) || !positiveSnowflake(botId)) {
      throw new RangeError(
        "Discord member moderation planning requires exact application and bot snowflakes",
      )
    }
    const absolute = request.timeoutUntil !== undefined
    if (absolute) {
      ownership?.(false)
      if (!absoluteSnowflake(applicationId) || !absoluteSnowflake(botId) || applicationId !== this.#expectedApplicationId || botId !== this.#expectedBotId || !absoluteSnowflake(this.#expectedApplicationId) || !absoluteSnowflake(this.#expectedBotId)) throw new AdministrationStateError("Discord absolute timeout configured identity is invalid")
      absoluteAbort(options)
      assertAbsoluteTimeoutDeadline(request.timeoutUntil, this.#clock().getTime())
    }
    this.#policy.assertMemberAdministrationAllowed(request.guildId, request.userId)
    if (request.userId === botId) {
      throw new AdministrationStateError("The connector bot cannot moderate itself")
    }
    const rawReceipt = await this.#operationStore.get("member-moderation", request.operationKeyHash)
    const receipt = absolute && rawReceipt !== undefined ? captureAbsoluteTimeoutValue(rawReceipt) : rawReceipt
    if (proof) {
      if (request.durationSeconds === undefined && !absolute || proof.applicationId !== applicationId || proof.botId !== botId
        || proof.receipt.guildId !== request.guildId || proof.receipt.operationKeyHash !== request.operationKeyHash
        || proof.requestDigest !== this.#strictRequestDigest(applicationId, botId, request)
        || !ownPendingMatches(receipt, proof.receipt)) {
        throw new AdministrationStateError(absolute ? "Discord absolute timeout pending receipt ownership changed" : "Discord timeout seconds pending receipt ownership changed")
      }
      if (absolute) ownership?.(true)
    } else if (receipt) throw new AdministrationOperationConflictError(receiptView(receipt))
    if (absolute) await this.#absoluteIdentity(applicationId, botId, options)
    const read = <T>(operation: () => Promise<T>, route: AbsoluteReadRoute = ABSOLUTE_READ_ROUTES.member): Promise<T> => absolute ? this.#absoluteRead(operation, options, "GET", route) : operation()
    const [guild, botMember, roles] = await Promise.all([
      read(() => this.#client.getGuild(request.guildId, options), ABSOLUTE_READ_ROUTES.guild),
      read(() => this.#client.getGuildMember(request.guildId, botId, options)),
      read(() => this.#client.getGuildRoles(request.guildId, options), ABSOLUTE_READ_ROUTES.roles),
    ])
    if (absolute) {
      if (!absoluteSnowflake(guild.owner_id) || !Array.isArray(roles) || roles.length > DISCORD_LIMITS.guildRoles || roles.some(role => !role || typeof role !== "object" || Array.isArray(role)
        || !Object.hasOwn(role, "id") || !absoluteSnowflake(role.id)
        || !Object.hasOwn(role, "permissions") || typeof role.permissions !== "string" || !/^(?:0|[1-9][0-9]*)$/u.test(role.permissions)
        || !Object.hasOwn(role, "position") || !Number.isSafeInteger(role.position) || role.position < 0
        || !Object.hasOwn(role, "managed") || typeof role.managed !== "boolean"
        || !Object.hasOwn(role, "name") || typeof role.name !== "string") || new Set(roles.map(role => role.id)).size !== roles.length) throw new AdministrationStateError("Discord absolute timeout guild or role inventory is invalid")
      absoluteMember(botMember, botId, true, request.guildId)
      const current = absoluteTimeoutState(botMember)
      if (current !== null && absoluteTimeoutInstant(current) > BigInt(this.#clock().getTime()) * 1_000_000n || botMember.pending === true) throw new AdministrationStateError("Discord absolute timeout connector member is inactive")
    }
    if (
      guild.id !== request.guildId
      || !guild.owner_id
      || !positiveSnowflake(guild.owner_id)
    ) {
      throw new AdministrationStateError("Discord returned incomplete or mismatched guild evidence")
    }
    if (guild.owner_id === request.userId) {
      throw new AdministrationStateError("The Discord guild owner cannot be moderated")
    }
    exactMember(botMember, botId, "connector bot")

    let botPermissions: GuildMemberPermissionResult
    try {
      botPermissions = evaluateGuildMemberPermissions({
        guildId: request.guildId,
        member: botMember,
        roles,
      })
    } catch (error) {
      throw new AdministrationStateError(
        `Discord connector bot permission evidence is invalid: ${errorMessage(error)}`,
        { cause: error },
      )
    }
    assertCompletePermissions(botPermissions, "connector bot")
    if (absolute && unknownDiscordPermissionBits(BigInt(botPermissions.effectivePermissions)) !== 0n) throw new AdministrationStateError("Discord absolute timeout bot permissions are incomplete")
    const permission = requiredPermission(request.action)
    if (!hasGuildPermission(botPermissions, permission)) {
      throw new AdministrationStateError(
        `Discord connector bot lacks ${permission} for ${request.action}`,
      )
    }

    let targetMember: DiscordGuildMember | undefined
    let ban: DiscordBan | undefined
    if (["kick", "remove-timeout", "timeout"].includes(request.action)) {
      targetMember = await optionalDiscordEntity(
        read(() => this.#client.getGuildMember(request.guildId, request.userId, options)),
      )
      if (!targetMember) {
        throw new AdministrationStateError(
          `Discord ${request.action} requires a current guild member`,
        )
      }
    } else if (request.action === "ban") {
      [targetMember, ban] = await Promise.all([
        optionalDiscordEntity(
          this.#client.getGuildMember(request.guildId, request.userId, options),
        ),
        optionalDiscordEntity(
          this.#client.getGuildBan(request.guildId, request.userId, options),
        ),
      ])
      if (ban) {
        exactBan(ban, request.userId)
        throw new AdministrationStateError("Discord user is already banned from the guild")
      }
    } else {
      ban = await optionalDiscordEntity(
        this.#client.getGuildBan(request.guildId, request.userId, options),
      )
      if (!ban) {
        throw new AdministrationStateError("Discord unban requires an existing guild ban")
      }
      exactBan(ban, request.userId)
    }

    let targetUser: DiscordUser
    let targetPermissions: GuildMemberPermissionResult | undefined
    if (targetMember) {
      exactMember(targetMember, request.userId, "target")
      if (absolute) {
        absoluteMember(targetMember, request.userId, false, request.guildId)
        absoluteTimeoutState(targetMember)
      }
      targetUser = targetMember.user as DiscordUser
      try {
        targetPermissions = evaluateGuildMemberPermissions({
          guildId: request.guildId,
          member: targetMember,
          roles,
        })
      } catch (error) {
        throw new AdministrationStateError(
          `Discord target permission evidence is invalid: ${errorMessage(error)}`,
          { cause: error },
        )
      }
      assertCompletePermissions(targetPermissions, "target")
      if (absolute && unknownDiscordPermissionBits(BigInt(targetPermissions.effectivePermissions)) !== 0n) throw new AdministrationStateError("Discord absolute timeout target permissions are incomplete")
      if (botPermissions.highestRolePosition <= targetPermissions.highestRolePosition) {
        throw new AdministrationStateError(
          "Discord connector bot's highest role is not above the target's highest role",
        )
      }
      if (
        ["remove-timeout", "timeout"].includes(request.action)
        && targetPermissions.administrator
      ) {
        throw new AdministrationStateError("Discord administrators cannot be timed out")
      }
    } else if (ban) {
      targetUser = exactUser(ban.user, request.userId)
    } else {
      targetUser = exactUser(
        await this.#client.getUser(request.userId, options),
        request.userId,
      )
    }

    const currentTimeoutUntil = absolute ? absoluteTimeoutState(targetMember!) : timeoutState(targetMember, request.durationSeconds !== undefined)
    if (request.action === "remove-timeout") {
      if (!currentTimeoutUntil || Date.parse(currentTimeoutUntil) <= this.#clock().getTime()) {
        throw new AdministrationStateError(
          "Discord remove-timeout requires a currently active timeout",
        )
      }
    }

    return {
      ban,
      botMember,
      botPermissions,
      guild,
      roles,
      targetMember,
      targetPermissions,
      targetUser,
    }
  }

  async #planNormalized(
    applicationId: string,
    botId: string,
    request: NormalizedMemberModerationRequest,
    options: RequestOptions,
    proof?: ModerationPendingProof,
    ownership?: (owned: boolean) => void,
  ): Promise<MemberModerationPlan> {
    const state = await this.#state(applicationId, botId, request, options, proof, ownership)
    const createdAt = this.#clock()
    if (request.timeoutUntil !== undefined) assertAbsoluteTimeoutDeadline(request.timeoutUntil, createdAt.getTime())
    const currentTimeoutUntil = request.timeoutUntil !== undefined ? absoluteTimeoutState(state.targetMember!) : timeoutState(state.targetMember)
    const durationMilliseconds = request.durationSeconds !== undefined ? request.durationSeconds * 1_000
      : request.durationMinutes === null ? null : request.durationMinutes * 60_000
    const estimatedTimeoutUntil = durationMilliseconds === null
      ? null
      : new Date(
          createdAt.getTime() + durationMilliseconds,
        ).toISOString()
    const relevantRoleIds = new Set([
      ...state.botPermissions.appliedRoleIds,
      ...(state.targetPermissions?.appliedRoleIds || []),
    ])
    const unknownPermissionBits = unknownDiscordPermissionBits(
      BigInt(state.botPermissions.effectivePermissions),
    ).toString()
    const permission = {
      botAdministrator: state.botPermissions.administrator,
      botHighestRolePosition: state.botPermissions.highestRolePosition,
      effectivePermissionNames: [...state.botPermissions.effectivePermissionNames],
      effectivePermissions: state.botPermissions.effectivePermissions,
      required: requiredPermission(request.action),
      targetAdministrator: state.targetPermissions?.administrator ?? null,
      targetHighestRolePosition: state.targetPermissions?.highestRolePosition ?? null,
      unknownPermissionBits,
    }
    const privacy = privacyProjection()
    const boundary = verificationBoundary()
    const risks = [
      {
        ban: "The exact user will be banned and cannot rejoin until separately unbanned",
        kick: "The exact member will be removed and must use a valid invite to rejoin",
        "remove-timeout": "The exact member will immediately regain communication privileges allowed by channel policy",
        timeout: request.timeoutUntil !== undefined ? "The exact member will be prevented from communicating until the fixed reviewed deadline, subject to observed provider state" : "The exact member will be prevented from communicating for the reviewed duration",
        unban: "The exact user will be allowed to rejoin through a valid invite",
      }[request.action],
      ...(request.action === "ban" && (request.deleteMessageSeconds ?? 0) > 0
        ? [`Discord will also delete up to ${request.deleteMessageSeconds} seconds of the exact user's recent message history`]
        : []),
      "A transport or readback failure after dispatch creates an uncertain outcome and quarantines later same-member writes until operator review",
    ]
    const warnings = [
      ...(state.botPermissions.administrator
        ? [`Discord connector bot has ADMINISTRATOR; replace it with narrowly scoped ${permission.required}`]
        : []),
      ...(unknownPermissionBits !== "0"
        ? [`Connector-bot permission evidence contains bits unknown to this build: ${unknownPermissionBits}`]
        : []),
      "Username, global name, and nickname are transient untrusted Discord content",
      "The operation key is one-shot and cannot be retried after reservation",
      "This workflow performs one exact non-retried mutation, one exact fresh readback, and never rolls back",
      ...(request.timeoutUntil !== undefined ? ["The fixed deadline is sent without rounding; provider precision and deadline transit expiry are unverified"] : []),
      ...(request.durationSeconds !== undefined ? ["Timeout seconds are measured from final dispatch; the displayed expiration is an estimate, not a fixed reviewed deadline"] : []),
    ]
    const digest = reviewedPlanDigest(this.#planKey, {
      action: request.action,
      applicationId,
      auditReason: request.auditReason,
      banState: state.ban ? "banned" : "not-banned",
      botId,
      botMember: memberSnapshot(state.botMember),
      botPermissions: state.botPermissions.effectivePermissions,
      deleteMessageSeconds: request.deleteMessageSeconds,
      durationMinutes: request.durationMinutes,
      ...(request.durationSeconds !== undefined ? { durationSeconds: request.durationSeconds } : {}),
      ...(request.timeoutUntil !== undefined ? { timeoutUntil: request.timeoutUntil } : {}),
      domain: request.timeoutUntil !== undefined ? ABSOLUTE_PLAN_DOMAIN : request.durationSeconds !== undefined ? "guildcontrol-member-moderation-seconds-plan.v1" : "guildcontrol-member-moderation-plan.v2",
      guildId: request.guildId,
      guildOwnerId: state.guild.owner_id,
      operationKeyHash: request.operationKeyHash,
      permission,
      privacy,
      risks,
      roles: roleSnapshot(state.roles, relevantRoleIds),
      targetMember: state.targetMember ? memberSnapshot(state.targetMember) : null,
      targetPermissions: state.targetPermissions?.effectivePermissions ?? null,
      targetUser: {
        bot: state.targetUser.bot ?? false,
        id: state.targetUser.id,
      },
      userId: request.userId,
      verificationBoundary: boundary,
      warnings,
    })
    return {
      action: request.action,
      applicationId,
      auditReason: request.auditReason,
      botId,
      createdAt: createdAt.toISOString(),
      digest,
      guildId: request.guildId,
      operationKeyHash: request.operationKeyHash,
      parameters: {
        deleteMessageSeconds: request.deleteMessageSeconds,
        durationMinutes: request.durationMinutes,
        ...(request.durationSeconds !== undefined ? { durationSeconds: request.durationSeconds } : {}),
        ...(request.timeoutUntil !== undefined ? { timeoutUntil: request.timeoutUntil } : {}),
        estimatedTimeoutUntil,
      },
      permission,
      privacy,
      risks,
      schemaVersion: SCHEMA_VERSION,
      status: "planned",
      target: {
        banState: state.ban ? "banned" : "not-banned",
        bot: state.targetUser.bot ?? false,
        currentTimeoutUntil,
        globalName: state.targetUser.global_name ?? null,
        id: state.targetUser.id,
        membership: state.targetMember ? "member" : "non-member",
        nickname: state.targetMember?.nick ?? null,
        username: state.targetUser.username,
      },
      verificationBoundary: boundary,
      warnings,
    }
  }

  async #readback(
    request: NormalizedMemberModerationRequest,
    desiredTimeoutUntil: string | null,
    responseTimeoutUntil: string | null,
    options: RequestOptions,
  ): Promise<ModerationReadback> {
    if (request.action === "kick") {
      const member = await optionalDiscordEntity(
        this.#client.getGuildMember(request.guildId, request.userId, options),
      )
      if (member) exactMember(member, request.userId, "kick readback target")
      const state = member ? "member" : "non-member"
      return {
        observedState: { kind: "membership", state },
        timeoutUntil: null,
        verification: state === "non-member" ? "match" : "drift",
      }
    }
    if (request.action === "ban" || request.action === "unban") {
      const ban = await optionalDiscordEntity(
        this.#client.getGuildBan(request.guildId, request.userId, options),
      )
      if (ban) exactBan(ban, request.userId)
      const state = ban ? "banned" : "not-banned"
      const expected = request.action === "ban" ? "banned" : "not-banned"
      return {
        observedState: { kind: "ban", state },
        timeoutUntil: null,
        verification: state === expected ? "match" : "drift",
      }
    }
    const member = exactMember(
      await this.#client.getGuildMember(request.guildId, request.userId, options),
      request.userId,
      "timeout readback target",
    )
    const observedTimeoutUntil = timeoutState(member, request.durationSeconds !== undefined)
    const expectedTime = desiredTimeoutUntil === null
      ? null
      : Date.parse(desiredTimeoutUntil)
    const responseTime = responseTimeoutUntil === null
      ? null
      : Date.parse(responseTimeoutUntil)
    const observedTime = observedTimeoutUntil === null
      ? null
      : Date.parse(observedTimeoutUntil)
    return {
      observedState: {
        kind: "timeout",
        timeoutUntil: observedTimeoutUntil,
      },
      timeoutUntil: desiredTimeoutUntil,
      verification: responseTime === expectedTime && observedTime === expectedTime
        ? "match"
        : "drift",
    }
  }

  execute(
    applicationId: string,
    botId: string,
    request: MemberModerationRequest,
    expectedDigest: string,
    options: RequestOptions = {},
  ): Promise<MemberModerationResult> {
    const normalized = normalizeMemberModerationRequest(request)
    if (normalized.timeoutUntil !== undefined && typeof expectedDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) {
      throw new RangeError("Discord administration plan digest is invalid")
    }
    const capturedOptions = normalized.timeoutUntil !== undefined ? captureAbsoluteTimeoutRequestOptions(options) : options
    return withTargetLock(
      this.#locks,
      targetKey(normalized.guildId, normalized.userId),
      () => normalized.timeoutUntil !== undefined ? this.#executeAbsolute(applicationId, botId, normalized, expectedDigest, capturedOptions) : this.#executeNormalized(
        applicationId,
        botId,
        normalized,
        expectedDigest,
        options,
      ),
      () => new AdministrationExecutionError(
        "Discord member moderation was blocked because a prior same-member operation ended without a durable outcome",
        {
          action: normalized.action,
          guildId: normalized.guildId,
          operationKeyHash: normalized.operationKeyHash,
          planDigest: expectedDigest,
          schemaVersion: SCHEMA_VERSION,
          status: "blocked-prior-uncertain",
          userId: normalized.userId,
        },
      ),
    )
  }

  async #absoluteRead<T>(read: () => Promise<T>, options: RequestOptions, method: "GET" | "PATCH" = "GET", route: AbsoluteReadRoute = ABSOLUTE_READ_ROUTES.member): Promise<T> {
    try { absoluteAbort(options); const value = captureAbsoluteTimeoutValue(await read()); absoluteAbort(options); return value }
    catch (error) {
      const info = absoluteFailure(error)
      if (info.status !== null) throw new DiscordApiError({ message: "Discord absolute timeout provider request failed", method, route, status: info.status, ...(info.providerCode === undefined ? {} : { code: info.providerCode }) })
      throw new AdministrationStateError("Discord absolute timeout evidence is invalid or unavailable")
    }
  }
  async #absoluteIdentity(applicationId: string, botId: string, options: RequestOptions): Promise<void> {
    if (applicationId !== this.#expectedApplicationId || botId !== this.#expectedBotId || !absoluteSnowflake(this.#expectedApplicationId) || !absoluteSnowflake(this.#expectedBotId)
      || !this.#client.getCurrentApplication || !this.#client.getCurrentUser) throw new AdministrationStateError("Discord absolute timeout configured identity is unavailable")
    const application = await this.#absoluteRead(() => this.#client.getCurrentApplication!(options), options, "GET", ABSOLUTE_READ_ROUTES.application)
    const user = await this.#absoluteRead(() => this.#client.getCurrentUser!(options), options, "GET", ABSOLUTE_READ_ROUTES.user)
    if (!application || !Object.hasOwn(application, "id") || application.id !== applicationId || !Object.hasOwn(application, "bot") || !application.bot
      || !Object.hasOwn(application.bot, "id") || application.bot.id !== botId || application.bot.bot !== true || Object.hasOwn(application.bot, "system") && application.bot.system !== false
      || !user || !Object.hasOwn(user, "id") || user.id !== botId || user.bot !== true || Object.hasOwn(user, "system") && user.system !== false) throw new AdministrationStateError("Discord absolute timeout configured identity changed")
  }
  async #absoluteStored(request: NormalizedMemberModerationRequest): Promise<OperationReceipt | undefined> {
    const value = await this.#operationStore.get("member-moderation", request.operationKeyHash)
    return value === undefined ? undefined : captureAbsoluteTimeoutValue(value)
  }
  async #executeAbsolute(applicationId: string, botId: string, request: NormalizedMemberModerationRequest, expectedDigest: string, options: RequestOptions): Promise<MemberModerationResult> {
    let plan: MemberModerationPlan
    try { plan = await this.#planNormalized(applicationId, botId, request, options) }
    catch { throw new AdministrationPlanChangedError(expectedDigest, STATE_UNAVAILABLE) }
    if (plan.digest !== expectedDigest) throw new AdministrationPlanChangedError(expectedDigest, plan.digest)
    const base = { action: request.action, guildId: request.guildId, operationKeyHash: request.operationKeyHash, planDigest: plan.digest, schemaVersion: SCHEMA_VERSION, userId: request.userId }
    let activityId: string, pending: Readonly<OperationReceipt>, proof: ModerationPendingProof
    try {
      activityId = this.#randomId()
      if (typeof activityId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(activityId)) throw new Error()
      pending = captureAbsoluteTimeoutValue(operationReceipt({ activityId, plan, request, status: "pending", timestamp: this.#clock().toISOString() }))
      proof = Object.freeze({ applicationId, botId, requestDigest: this.#strictRequestDigest(applicationId, botId, request), receipt: pending })
    } catch { throw new AdministrationStateError("Discord absolute timeout reservation preparation failed") }
    let reservationCreated = false, owned = false, auditAttempted = false, audited = false, started = false, acknowledged = false
    let responseUntil: string | null = null, observedUntil: string | null = null
    try {
      const reservation = captureAbsoluteTimeoutValue(await this.#operationStore.reserve(captureAbsoluteTimeoutValue({ ...pending })))
      if (!reservation || typeof reservation !== "object" || Reflect.ownKeys(reservation).length !== 2 || !Object.hasOwn(reservation, "created") || !Object.hasOwn(reservation, "receipt") || reservation.created !== true) throw new AdministrationStateError("Discord absolute timeout operation reservation is unavailable")
      if (!ownPendingMatches(reservation.receipt, pending)) throw new AdministrationStateError("Discord absolute timeout reservation ownership is unconfirmed")
      reservationCreated = true
      owned = true
      const entry = activityEntry({ activityId, plan, request, status: "pending", timestamp: this.#clock().toISOString() })
      owned = false
      auditAttempted = true
      await this.#activityStore.append(captureAbsoluteTimeoutValue(entry))
      audited = true
      owned = false
      const fresh = await this.#planNormalized(applicationId, botId, request, options, proof, value => { owned = value })
      if (fresh.digest !== expectedDigest) throw new AdministrationPlanChangedError(expectedDigest, fresh.digest)
      const input = Object.freeze({ communicationDisabledUntil: request.timeoutUntil! })
      const write = this.#client.modifyGuildMemberTimeout.bind(this.#client)
      owned = false
      const lastReceipt = await this.#absoluteStored(request)
      if (!ownPendingMatches(lastReceipt, pending) || proof.requestDigest !== this.#strictRequestDigest(applicationId, botId, request)) throw new AdministrationStateError("Discord absolute timeout last receipt ownership is unconfirmed")
      owned = true
      absoluteAbort(options)
      assertAbsoluteTimeoutDispatchDeadline(request.timeoutUntil)
      started = true
      const response = await this.#absoluteRead(async () => {
        const raw = await write(request.guildId, request.userId, input, request.auditReason, options)
        acknowledged = true
        return raw
      }, options, "PATCH")
      responseUntil = absoluteTimeoutState(absoluteMember(response, request.userId, false, request.guildId))
      const observed = await this.#absoluteRead(() => this.#client.getGuildMember(request.guildId, request.userId, options), options)
      observedUntil = absoluteTimeoutState(absoluteMember(observed, request.userId, false, request.guildId))
    } catch (error) {
      const info = absoluteFailure(error)
      const definiteRefusal = started && !acknowledged && info.status !== null && info.status >= 400 && info.status < 500 && info.status !== 408 && info.status !== 429
      let status: "failed" | "uncertain" = !started || definiteRefusal ? "failed" : "uncertain"
      let operationRecordError: string | null = "ReservationOwnershipUnconfirmed", activityRecordError: string | null = null
      owned = false
      if (reservationCreated) {
        try {
          const terminal = operationReceipt({ activityId, plan, request, status, error: info.code, timestamp: this.#clock().toISOString() })
          const finish = this.#operationStore.finish.bind(this.#operationStore)
          const cleanupReceipt = await this.#absoluteStored(request)
          if (ownPendingMatches(cleanupReceipt, pending) && proof.requestDigest === this.#strictRequestDigest(applicationId, botId, request)) {
            owned = true
            await finish(terminal)
            operationRecordError = null
          }
        } catch { operationRecordError = owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed" }
      }
      if (!owned) status = "uncertain"
      if (audited) {
        try { await this.#activityStore.append(activityEntry({ activityId, plan, request, status, error: info.code, timeoutUntil: status === "failed" ? null : started ? request.timeoutUntil! : null, timestamp: this.#clock().toISOString() })) }
        catch { activityRecordError = "ActivityRecordError" }
      }
      throw new AdministrationExecutionError("Discord absolute timeout did not complete with a verified outcome", { ...base, activityId, error: info.code, operationRecordError, activityRecordError, status: auditAttempted && !audited && owned ? "blocked-audit-failed" : status, ...(auditAttempted && !audited ? { auditStatus: "blocked-audit-failed" } : {}), timeoutUntil: started ? request.timeoutUntil! : null })
    }
    const verification = responseUntil !== null && observedUntil !== null && absoluteTimeoutInstant(responseUntil) === absoluteTimeoutInstant(request.timeoutUntil) && absoluteTimeoutInstant(observedUntil) === absoluteTimeoutInstant(request.timeoutUntil) ? "match" as const : "drift" as const
    const result: MemberModerationResult = { ...base, activityId, observedState: { kind: "timeout", timeoutUntil: observedUntil }, status: verification === "match" ? "completed" : "completed-with-drift", timeoutUntil: request.timeoutUntil!, verification }
    try {
      owned = false
      const terminal = operationReceipt({ activityId, plan, request, status: "completed", verification, timestamp: this.#clock().toISOString() })
      const finish = this.#operationStore.finish.bind(this.#operationStore)
      const completionReceipt = await this.#absoluteStored(request)
      if (!ownPendingMatches(completionReceipt, pending) || proof.requestDigest !== this.#strictRequestDigest(applicationId, botId, request)) throw new AdministrationStateError("Discord absolute timeout completion ownership is unconfirmed")
      owned = true
      await finish(terminal)
    } catch {
      try { await this.#activityStore.append(activityEntry({ activityId, plan, request, status: "uncertain", error: "OperationRecordError", timeoutUntil: request.timeoutUntil!, timestamp: this.#clock().toISOString() })) } catch { /* The standard receipt completion boundary remains authoritative */ }
      throw new AdministrationExecutionError("Discord absolute timeout completed but the operation receipt failed", { ...base, activityId, status: owned ? "completed-operation-record-failed" : "uncertain", operationRecordError: owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed", timeoutUntil: request.timeoutUntil!, verification })
    }
    try { await this.#activityStore.append(activityEntry({ activityId, plan, request, status: result.status, timeoutUntil: request.timeoutUntil!, timestamp: this.#clock().toISOString(), verification })) }
    catch { throw new AdministrationExecutionError("Discord absolute timeout completed but final activity recording failed", { ...result, status: "completed-audit-failed", activityRecordError: "ActivityRecordError" }) }
    return result
  }

  async #executeNormalized(
    applicationId: string,
    botId: string,
    request: NormalizedMemberModerationRequest,
    expectedDigest: string,
    options: RequestOptions,
  ): Promise<MemberModerationResult> {
    const secondsMode = request.durationSeconds !== undefined
    const sanitizedError = (error: unknown) => safeErrorCode(error, secondsMode)
    let plan: MemberModerationPlan
    try {
      plan = await this.#planNormalized(
        applicationId,
        botId,
        request,
        options,
      )
    } catch (error) {
      if (
        error instanceof AdministrationStateError
        || error instanceof DiscordApiError && error.status === 404
      ) {
        throw new AdministrationPlanChangedError(expectedDigest, STATE_UNAVAILABLE)
      }
      throw error
    }
    if (plan.digest !== expectedDigest) {
      throw new AdministrationPlanChangedError(expectedDigest, plan.digest)
    }
    const baseResult = {
      action: request.action,
      guildId: request.guildId,
      operationKeyHash: request.operationKeyHash,
      planDigest: plan.digest,
      schemaVersion: SCHEMA_VERSION,
      userId: request.userId,
    }
    const activityId = this.#randomId()
    const pending = operationReceipt({
      activityId,
      plan,
      request,
      status: "pending",
      timestamp: this.#clock().toISOString(),
    })
    const proof: ModerationPendingProof | undefined = secondsMode ? Object.freeze({
      applicationId, botId, requestDigest: this.#strictRequestDigest(applicationId, botId, request),
      receipt: Object.freeze(structuredClone(pending)),
    }) : undefined
    const reservation = await this.#operationStore.reserve(secondsMode ? structuredClone(pending) : pending)
    if (!reservation.created) {
      throw new AdministrationOperationConflictError(receiptView(reservation.receipt))
    }
    if (proof && !ownPendingMatches(reservation.receipt, proof.receipt)) {
      throw new AdministrationExecutionError("Discord timeout seconds reservation ownership is uncertain", {
        ...baseResult, activityId, error: "AdministrationStateError", status: "uncertain",
      })
    }
    try {
      await this.#activityStore.append(activityEntry({
        activityId,
        plan,
        request,
        status: "pending",
        timestamp: this.#clock().toISOString(),
      }))
    } catch (error) {
      let operationRecordError: string | null = null
      try {
        await this.#operationStore.finish(operationReceipt({
          activityId,
          error: sanitizedError(error),
          plan,
          request,
          status: "failed",
          timestamp: this.#clock().toISOString(),
        }))
      } catch (receiptError) {
        operationRecordError = sanitizedError(receiptError)
      }
      throw new AdministrationExecutionError(
        "Discord member moderation was blocked because pending activity could not be recorded",
        {
          ...baseResult,
          activityId,
          error: sanitizedError(error),
          operationRecordError,
          status: "blocked-audit-failed",
        },
        { cause: error },
      )
    }

    let mutationStarted = false
    let mutationReturned = false
    let timeoutUntil: string | null = null
    let responseTimeoutUntil: string | null = null
    let readback: ModerationReadback
    try {
      if (proof) {
        const fresh = await this.#planNormalized(applicationId, botId, request, options, proof)
        if (fresh.digest !== expectedDigest) throw new AdministrationPlanChangedError(expectedDigest, fresh.digest)
        if (!ownPendingMatches(await this.#operationStore.get("member-moderation", request.operationKeyHash), proof.receipt)) {
          throw new AdministrationStateError("Discord timeout seconds pending receipt ownership changed")
        }
        options.signal?.throwIfAborted()
      }
      mutationStarted = true
      if (request.action === "kick") {
        await this.#client.removeGuildMember(
          request.guildId,
          request.userId,
          request.auditReason,
          options,
        )
      } else if (request.action === "ban") {
        await this.#client.createGuildBan(
          request.guildId,
          request.userId,
          request.deleteMessageSeconds as number,
          request.auditReason,
          options,
        )
      } else if (request.action === "unban") {
        await this.#client.removeGuildBan(
          request.guildId,
          request.userId,
          request.auditReason,
          options,
        )
      } else {
        timeoutUntil = request.action === "timeout"
          ? new Date(
              this.#clock().getTime() + (request.durationSeconds !== undefined ? request.durationSeconds * 1_000 : (request.durationMinutes as number) * 60_000),
            ).toISOString()
          : null
        const member = await this.#client.modifyGuildMemberTimeout(
          request.guildId,
          request.userId,
          { communicationDisabledUntil: timeoutUntil },
          request.auditReason,
          options,
        )
        mutationReturned = true
        responseTimeoutUntil = timeoutState(
          exactMember(member, request.userId, "timeout mutation response target"), secondsMode,
        )
      }
      mutationReturned = true
      readback = await this.#readback(
        request,
        timeoutUntil,
        responseTimeoutUntil,
        options,
      )
    } catch (error) {
      const definiteMutationRefusal = mutationStarted
        && !mutationReturned
        && error instanceof DiscordApiError
        && error.status >= 400
        && error.status < 500
        && error.status !== 429
        && (!secondsMode || Number.isSafeInteger(error.status) && error.status !== 408)
      const status = secondsMode && !mutationStarted || definiteMutationRefusal ? "failed" : "uncertain"
      const errorCode = sanitizedError(error)
      let operationRecordError: string | null = null
      try {
        await this.#operationStore.finish(operationReceipt({
          activityId,
          error: errorCode,
          plan,
          request,
          status,
          timestamp: this.#clock().toISOString(),
        }))
      } catch (receiptError) {
        operationRecordError = sanitizedError(receiptError)
      }
      let activityRecordError: string | null = null
      try {
        await this.#activityStore.append(activityEntry({
          activityId,
          error: errorCode,
          plan,
          request,
          status,
          timeoutUntil,
          timestamp: this.#clock().toISOString(),
        }))
      } catch (activityError) {
        activityRecordError = sanitizedError(activityError)
      }
      throw new AdministrationExecutionError(
        "Discord member moderation did not complete with a verified outcome",
        {
          ...baseResult,
          activityId,
          activityRecordError,
          error: errorCode,
          operationRecordError,
          retryAfterMs: error instanceof DiscordApiError
            ? error.retryAfterMs ?? null
            : null,
          status,
          timeoutUntil,
        },
        { cause: error },
      )
    }

    const status = readback.verification === "match"
      ? "completed"
      : "completed-with-drift"
    const result: MemberModerationResult = {
      ...baseResult,
      activityId,
      observedState: readback.observedState,
      status,
      timeoutUntil: readback.timeoutUntil,
      verification: readback.verification,
    }
    try {
      await this.#operationStore.finish(operationReceipt({
        activityId,
        plan,
        request,
        status: "completed",
        timestamp: this.#clock().toISOString(),
        verification: readback.verification,
      }))
    } catch (error) {
      let activityRecordError: string | null = null
      try {
        await this.#activityStore.append(activityEntry({
          activityId,
          error: sanitizedError(error),
          plan,
          request,
          status: "uncertain",
          timeoutUntil,
          timestamp: this.#clock().toISOString(),
        }))
      } catch (activityError) {
        activityRecordError = sanitizedError(activityError)
      }
      throw new AdministrationExecutionError(
        "Discord member moderation completed but the operation receipt failed",
        {
          ...baseResult,
          activityId,
          activityRecordError,
          operationRecordError: sanitizedError(error),
          status: "completed-operation-record-failed",
          timeoutUntil,
          verification: readback.verification,
        },
        { cause: error },
      )
    }
    try {
      await this.#activityStore.append(activityEntry({
        activityId,
        plan,
        request,
        status,
        timeoutUntil,
        timestamp: this.#clock().toISOString(),
        verification: readback.verification,
      }))
    } catch (error) {
      throw new AdministrationExecutionError(
        "Discord member moderation completed but the final activity record failed",
        {
          ...result,
          activityRecordError: sanitizedError(error),
          status: "completed-audit-failed",
        },
        { cause: error },
      )
    }
    return result
  }
}
