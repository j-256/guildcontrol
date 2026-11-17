import { normalizeInitialChannelOverwrites, compileInitialChannelOverwrites, canonicalInitialChannelOverwriteRows, initialChannelOverwriteRowsEqual, captureInitialChannelOverwriteRequestOptions, type InitialChannelOverwriteSelection, type NormalizedInitialChannelOverwrites, type InitialChannelOverwriteCompilation, type InitialChannelNamedOverwriteRow } from "./channel-initial-overwrites.js"
import { randomUUID } from "node:crypto"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"
import { isDeepStrictEqual, types as utilTypes } from "node:util"
import type { GatewayChannelLayoutSource } from "./gateway-channel-layout.js"
import type { GuildChannelEvidence } from "./guild-channel-evidence.js"
import { captureInitialPositionValue, assertInitialPositionSignal, assertInitialPositionNotAborted, frozenInitialPositionValue, canonicalInitialPositionId, collectInitialPositionEvidence, initialPositionEvidenceView, InitialChannelPositionWatch, INITIAL_POSITION_VERIFICATION, type InitialChannelPositionEvidence } from "./channel-initial-position.js"
export type { InitialChannelPositionEvidence } from "./channel-initial-position.js"

import {
  channelForumCreationInput,
  channelForumCreationMatches,
  ChannelForumCreationEvidenceError,
  normalizeChannelForumCreationSettings,
  observeChannelForumCreationSettings,
  type ChannelForumCreationSettings,
  type ObservedChannelForumCreationSettings,
} from "./channel-forum-creation.js"

import {
  channelVoiceCreationEvidence,
  channelVoiceCreationInput,
  normalizeChannelVoiceCreationSettings,
  type ChannelVoiceCreationSettings,
} from "./channel-voice-creation.js"

import type {
  ActivityStore,
  ChannelCreationActivity,
  ChannelCreationActivityStatus,
} from "./activity-log.js"
import {
  CHANNEL_CREATION_KINDS,
  CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS,
  DISCORD_CHANNEL_TYPES,
  DISCORD_VIDEO_QUALITY_MODES,
  DISCORD_LIMITS,
  DISCORD_SNOWFLAKE_PATTERN,
  DISCORD_SNOWFLAKE_MAX,
  SCHEMA_VERSION,
  STANDALONE_CHANNEL_CREATION_KINDS,
  type ChannelCreationKind,
  type StandaloneChannelCreationKind,
} from "./constants.js"
import {
  encodeDiscordAuditReason,
  InitialChannelOverwriteResponseError,
  type CreateGuildChannelInput,
  type DiscordClient,
} from "./discord-client.js"
import {
  ChannelCreationExecutionError,
  ChannelCreationOperationConflictError,
  ChannelCreationPlanChangedError,
  DiscordApiError,
  errorMessage,
} from "./errors.js"
import {
  assertGuildScaffoldAuthority,
  type GuildScaffoldAuthority,
} from "./guild-scaffold-authority.js"
import {
  type OperationReceipt,
  type OperationStore,
  operationKeyHash,
} from "./operation-store.js"
import {
  evaluateBotChannelPermissions,
  evaluateGuildMemberPermissions,
  evaluatePrincipalPermissions,
  DISCORD_PERMISSIONS,
  type PrincipalPermissionResult,
  hasGuildPermission,
  unknownDiscordPermissionBits,
  type BotChannelPermissionResult,
  type GuildMemberPermissionResult,
} from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import {
  createReviewedPlanKey,
  REVIEWED_PLAN_DIGEST_PATTERN,
  reviewedPlanDigest,
} from "./reviewed-plan.js"
import type {
  DiscordChannel,
  DiscordGuild,
  DiscordGuildMember,
  DiscordRole,
  RequestOptions,
} from "./types.js"

const STATE_UNAVAILABLE = "channel-creation-state-unavailable"
const CHANNEL_NAME_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const CHANNEL_TOPIC_CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u
const DEFAULT_AUTO_ARCHIVE_DURATION = 1_440
const REQUIRED_PERMISSIONS = ["MANAGE_CHANNELS", "VIEW_CHANNEL"] as const

const CHANNEL_TYPE_BY_KIND: Readonly<Record<StandaloneChannelCreationKind, number>> = Object.freeze({
  announcement: DISCORD_CHANNEL_TYPES.announcement,
  category: DISCORD_CHANNEL_TYPES.category,
  forum: DISCORD_CHANNEL_TYPES.forum,
  media: DISCORD_CHANNEL_TYPES.media,
  stage: DISCORD_CHANNEL_TYPES.stageVoice,
  text: DISCORD_CHANNEL_TYPES.text,
  voice: DISCORD_CHANNEL_TYPES.voice,
})
type ChannelCreationTargetOutcome = "settled" | "uncertain"
type ChannelCreationAuthority = "direct" | "guild-scaffold"
const CHANNEL_CREATION_TARGET_LOCKS = new Map<
  string,
  Promise<ChannelCreationTargetOutcome>
>()

function assertScaffoldCreationKind(kind: StandaloneChannelCreationKind): asserts kind is ChannelCreationKind {
  if (!(CHANNEL_CREATION_KINDS as readonly string[]).includes(kind)) {
    throw new RangeError("Discord guild scaffold channel kind is not supported")
  }
}

export interface ChannelCreationRequest {
  auditReason: string
  defaultAutoArchiveDuration?: number
  guildId: string
  kind: StandaloneChannelCreationKind
  name: string
  nsfw?: boolean
  operationKey: string
  parentId?: string
  position?: number
  initialOverwrites?: InitialChannelOverwriteSelection
  rateLimitPerUser?: number
  topic?: string
  voiceSettings?: ChannelVoiceCreationSettings
  forumSettings?: ChannelForumCreationSettings
}

export type GuildScaffoldChannelCreationRequest = Omit<ChannelCreationRequest, "voiceSettings" | "forumSettings" | "position" | "initialOverwrites"> & {
  kind: ChannelCreationKind
}

export interface NormalizedChannelCreationRequest {
  auditReason: string
  defaultAutoArchiveDuration: number | null
  guildId: string
  kind: StandaloneChannelCreationKind
  name: string
  nsfw: boolean | null
  operationKey: string
  operationKeyHash: string
  position?: number
  initialOverwrites?: NormalizedInitialChannelOverwrites
  parentId: string | null
  rateLimitPerUser: number | null
  topic: string | null
  voiceSettings?: ChannelVoiceCreationSettings
  forumSettings?: ChannelForumCreationSettings
}

export interface ObservedCreatedChannel {
  defaultAutoArchiveDuration: number | null
  id: string
  name: string
  nsfw: boolean | null
  position?: number
  initialOverwrites?: readonly InitialChannelNamedOverwriteRow[]
  parentId: string | null
  rateLimitPerUser: number | null
  topic: string | null
  type: number
  voiceSettings?: ChannelVoiceCreationSettings
  forumSettings?: ObservedChannelForumCreationSettings
}

export interface ChannelCreationPlan {
  action: "create" | "none"
  auditReason: string
  createdAt: string
  digest: string
  existingChannel: ObservedCreatedChannel | null
  guild: {
    features?: string[]
    id: string
    name: string
    ownerId: string
  }
  operationKeyHash: string
  parent: {
    id: string
    name: string
    visibleChildren: number
    completeChildren?: number
  } | null
  permission: {
    botAdministrator: boolean
    guildManageChannels: boolean
    guildViewChannel: boolean
    parentManageChannels: boolean | null
    parentViewChannel: boolean | null
  }
  schemaVersion: number
  status: "already-current" | "planned"
  target: {
    defaultAutoArchiveDuration: number | null
    kind: StandaloneChannelCreationKind
    name: string
    nsfw: boolean | null
    parentId: string | null
    position?: number
    initialOverwrites?: NormalizedInitialChannelOverwrites
    rateLimitPerUser: number | null
    topic: string | null
    voiceSettings?: ChannelVoiceCreationSettings
    forumSettings?: ChannelForumCreationSettings
    type: number
  }
  initialPositionEvidence?: InitialChannelPositionEvidence
  initialOverwriteEvidence?: InitialChannelOverwriteEvidence
  voiceSettingsEvidence?: ReturnType<typeof channelVoiceCreationEvidence>
  forumEmojiEvidence?: ForumCreationEmojiEvidence
  visibleInventory: {
    guildChannels: number
    guildLimit: number
    parentChildren: number | null
    parentLimit: number | null
  }
  warnings: string[]
}

export interface ChannelCreationResult {
  activityId: string | null
  channelId: string
  guildId: string
  observed: ObservedCreatedChannel
  operationKeyHash: string
  planDigest: string
  responseMatched?: boolean
  readbackMatched?: boolean
  schemaVersion: number
  status: "already-current" | "completed" | "completed-with-drift"
}

export interface ChannelAdministrationServiceOptions {
  activityStore: ActivityStore
  client: Pick<
    DiscordClient,
    | "createGuildChannel"
    | "getChannel"
    | "getGuild"
    | "getGuildChannels"
    | "getGuildMember"
    | "getGuildRoles"
    | "listGuildVoiceRegions"
  > & Partial<Pick<DiscordClient, "listGuildEmojiEligibility" | "getCreatedForumChannel" | "getGuildChannelCreationInventory" | "getCreatedGuildChannel" | "getCurrentApplication" | "getCurrentUser" | "createGuildChannelWithInitialOverwrites">>
  expectedApplicationId?: string
  expectedBotId?: string
  layoutSource?: GatewayChannelLayoutSource
  verificationTimeoutMs?: number
  clock?: () => Date
  operationStore: OperationStore
  planKey?: Uint8Array
  policy: ScopePolicy
  randomId?: () => string
}

interface ChannelCreationState {
  botMember: DiscordGuildMember
  botPermissions: GuildMemberPermissionResult
  candidates: DiscordChannel[]
  channels: DiscordChannel[]
  exactChannel: DiscordChannel | null
  guild: DiscordGuild
  parent: DiscordChannel | null
  parentChildren: string[]
  parentPermissions: BotChannelPermissionResult | null
  roles: DiscordRole[]
  voiceSettingsEvidence: ReturnType<typeof channelVoiceCreationEvidence> | null
  forumEmojiEvidence: ForumCreationEmojiEvidence | null
  initialPosition?: GuildChannelEvidence
  positionIdentity?: unknown
  initialOverwrites?: InitialChannelOverwriteState
}

export interface InitialChannelOverwriteEvidence {
  mode: NormalizedInitialChannelOverwrites["mode"]
  base: NormalizedInitialChannelOverwrites["base"]
  parentReplacementAcknowledged: boolean
  overwrites: InitialChannelOverwriteCompilation["overwrites"]
  parentOverwrites: InitialChannelOverwriteCompilation["parentOverwrites"]
  diffs: InitialChannelOverwriteCompilation["diffs"]
  discardedParentOverwrites: InitialChannelOverwriteCompilation["discardedParentOverwrites"]
  inheritedPositiveOverwrites: InitialChannelOverwriteCompilation["inheritedPositiveOverwrites"]
  outgoingPermissionNames: InitialChannelOverwriteCompilation["outgoingPermissionNames"]
  parentSyncExpected: boolean | null
  memberViewDenialIds: InitialChannelOverwriteCompilation["memberViewDenialIds"]
  residualViewGrantRemovals: InitialChannelOverwriteCompilation["residualViewGrantRemovals"]
  botAccessPreserved: true
  outgoingGuildPermissionSubset: true
  topologyCoverage: "complete"
  permissionCoverage: "new-channel-parent-and-modeled-visible-survivors"
  humanAudienceComplete: false
  ownerId: string
  administratorRoleIds: string[]
  parentPrincipalImpacts: PrincipalPermissionResult[]
  principalImpacts: PrincipalPermissionResult[]
  evidenceDigest: string
}
interface InitialChannelOverwriteState {
  compilation: InitialChannelOverwriteCompilation
  members: DiscordGuildMember[]
  parentPrincipalImpacts: PrincipalPermissionResult[]
  principalImpacts: PrincipalPermissionResult[]
  survivorOverwrites: { id: string; overwrites: ReturnType<typeof canonicalInitialChannelOverwriteRows> }[]
}
function strictCreationSelected(request: NormalizedChannelCreationRequest): boolean { return request.position !== undefined || request.initialOverwrites !== undefined }

interface ForumCreationEmojiEvidence {
  inventoryCount: number
  inventoryDigest: string
  selectedIds: string[]
}
interface ReservedForumCreationProof {
  receipt: Readonly<OperationReceipt>
  requestDigest: string
  botId: string
}

function pendingForumReceiptMatches(actual: OperationReceipt | undefined, expected: Readonly<OperationReceipt>): boolean {
  return !!actual && expected.kind === "channel-creation" && expected.status === "pending"
    && expected.resourceId === null && expected.error === null && expected.verification === null
    && expected.schemaVersion === 1 && Object.keys(actual).length === Object.keys(expected).length
    && (Object.keys(expected) as Array<keyof OperationReceipt>).every((key) => Object.hasOwn(actual, key) && actual[key] === expected[key])
}

function canonicalForumSnowflake(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/u.test(value)
    && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}

function assertForumBotMember(member: DiscordGuildMember, botId: string): void {
  if (!member || typeof member !== "object" || Array.isArray(member)
    || !canonicalForumSnowflake(botId) || !member.user || member.user.id !== botId
    || member.user.bot !== true || member.user.system === true
    || !Array.isArray(member.roles) || member.roles.length > DISCORD_LIMITS.guildRoles
    || Array.from(member.roles).some((roleId) => !canonicalForumSnowflake(roleId))
    || new Set(member.roles).size !== member.roles.length) {
    throw new ChannelCreationStateError("Initial forum/media settings require exact complete connector bot membership")
  }
}

function assertForumRoleInventory(roles: readonly DiscordRole[], guildId: string, memberRoleIds: readonly string[]): void {
  if (!Array.isArray(roles) || roles.length < 1 || roles.length > DISCORD_LIMITS.guildRoles) {
    throw new ChannelCreationStateError("Initial forum/media settings require a complete bounded role inventory")
  }
  const ids = new Set<string>()
  for (const role of Array.from(roles)) {
    if (!role || typeof role !== "object" || Array.isArray(role) || !canonicalForumSnowflake(role.id)
      || ids.has(role.id) || typeof role.permissions !== "string" || !/^(0|[1-9][0-9]*)$/u.test(role.permissions)
      || !Number.isSafeInteger(role.position) || role.position < 0 || typeof role.managed !== "boolean") {
      throw new ChannelCreationStateError("Initial forum/media settings received invalid role inventory evidence")
    }
    ids.add(role.id)
  }
  if (!ids.has(guildId) || memberRoleIds.some((id) => !ids.has(id))) {
    throw new ChannelCreationStateError("Initial forum/media settings lack complete known member role references")
  }
}

class ChannelCreationStateError extends Error {
  override name = "ChannelCreationStateError"
}

class ChannelCreationResponseIdentityError extends Error {
  override name = "ChannelCreationResponseIdentityError"
}

function assertValidUnicode(value: string, name: string): void {
  try {
    encodeURIComponent(value)
  } catch (error) {
    throw new RangeError(`${name} contains invalid Unicode`, { cause: error })
  }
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

function capturePositionOptions(options: RequestOptions): RequestOptions {
  if (!options || typeof options !== "object" || utilTypes.isProxy(options) || Object.getPrototypeOf(options) !== Object.prototype
    || Reflect.ownKeys(options).some(key => key !== "signal")) throw new RangeError("Initial position request options are invalid")
  const descriptor = Object.getOwnPropertyDescriptor(options, "signal")
  if (!descriptor) return {}
  if (!("value" in descriptor) || !descriptor.enumerable) throw new RangeError("Initial position request options are invalid")
  const signal: unknown = descriptor.value
  if (signal === undefined) return {}
  try { assertInitialPositionSignal(signal) } catch { throw new RangeError("Initial position request options are invalid") }
  return { signal: signal as AbortSignal }
}

export function normalizeChannelCreationRequest(
  request: ChannelCreationRequest,
): NormalizedChannelCreationRequest {
  if (utilTypes.isProxy(request)) throw new RangeError("Discord channel creation request must contain own data")
  const inspectableRequest = !!request && (typeof request === "object" || typeof request === "function")
  if (inspectableRequest) {
    let prototype: object | null = Object.getPrototypeOf(request)
    while (prototype !== null) {
      if (utilTypes.isProxy(prototype) || Object.getOwnPropertyDescriptor(prototype, "initialOverwrites")) {
        throw new RangeError("Discord initial channel overwrites must be selected through own data")
      }
      prototype = Object.getPrototypeOf(prototype)
    }
  }
  const selectedPosition = inspectableRequest && Object.hasOwn(request, "position")
  const selectedOverwrites = inspectableRequest && Object.hasOwn(request, "initialOverwrites")
  if (selectedPosition || selectedOverwrites) {
    try {
      request = captureInitialPositionValue(request)
      const allowed = new Set(["auditReason", "defaultAutoArchiveDuration", "guildId", "kind", "name", "nsfw", "operationKey", "parentId", "position", "rateLimitPerUser", "topic", "voiceSettings", "forumSettings", "initialOverwrites"])
      if (Object.keys(request).some(key => !allowed.has(key)) || selectedPosition && (!Number.isSafeInteger(request.position) || request.position! < 0 || request.position! > DISCORD_LIMITS.channelPosition)) throw new Error()
      canonicalInitialPositionId(request.guildId)
      if (request.parentId !== undefined) canonicalInitialPositionId(request.parentId)
    } catch { throw new RangeError(selectedOverwrites ? "Discord initial channel permission request is invalid" : "Discord initial channel position request is invalid") }
  }
  if (
    typeof request.kind !== "string"
    || !(STANDALONE_CHANNEL_CREATION_KINDS as readonly string[]).includes(request.kind)
  ) {
    throw new RangeError("Discord channel creation kind is not supported")
  }
  if (
    typeof request.guildId !== "string"
    || !DISCORD_SNOWFLAKE_PATTERN.test(request.guildId)
    || (request.parentId !== undefined
      && (
        typeof request.parentId !== "string"
        || !DISCORD_SNOWFLAKE_PATTERN.test(request.parentId)
      ))
  ) {
    throw new RangeError("Discord channel creation requires exact snowflake IDs")
  }
  if (
    typeof request.name !== "string"
    || request.name.length < 1
    || request.name.length > DISCORD_LIMITS.channelNameCharacters
    || request.name.trim() !== request.name
    || CHANNEL_NAME_CONTROL_PATTERN.test(request.name)
  ) {
    throw new RangeError(
      `Discord channel name must contain 1-${DISCORD_LIMITS.channelNameCharacters} characters without surrounding whitespace or controls`,
    )
  }
  assertValidUnicode(request.name, "Discord channel name")
  if (typeof request.auditReason !== "string") {
    throw new RangeError("Discord channel creation audit reason must be a string")
  }
  encodeDiscordAuditReason(request.auditReason)
  const keyHash = operationKeyHash(request.operationKey)
  const voiceSettings = Object.hasOwn(request, "voiceSettings")
    ? normalizeChannelVoiceCreationSettings(request.voiceSettings)
    : undefined
  if (voiceSettings && request.kind !== "voice" && request.kind !== "stage") {
    throw new RangeError("Only standalone voice and Stage creation accept voice settings")
  }
  let forumSettings: ChannelForumCreationSettings | undefined
  if (Object.hasOwn(request, "forumSettings")) {
    if (request.kind !== "forum" && request.kind !== "media") throw new RangeError("Only standalone forum/media creation accepts forum settings")
    forumSettings = normalizeChannelForumCreationSettings(request.forumSettings, request.kind)
    if (!canonicalForumSnowflake(request.guildId) || request.parentId !== undefined && !canonicalForumSnowflake(request.parentId)) {
      throw new RangeError("Initial forum/media creation requires canonical exact guild and parent IDs")
    }
  }

  const initialOverwrites = selectedOverwrites ? normalizeInitialChannelOverwrites(request.initialOverwrites) : undefined

  if (request.kind === "category") {
    if (
      request.defaultAutoArchiveDuration !== undefined
      || request.nsfw !== undefined
      || request.parentId !== undefined
      || request.rateLimitPerUser !== undefined
      || request.topic !== undefined
    ) {
      throw new RangeError("Discord category creation does not accept channel-specific settings")
    }
    return {
      auditReason: request.auditReason,
      ...(selectedPosition ? { position: request.position! } : {}),
      ...(initialOverwrites ? { initialOverwrites } : {}),
      defaultAutoArchiveDuration: null,
      guildId: request.guildId,
      kind: request.kind,
      name: request.name,
      nsfw: null,
      operationKey: request.operationKey,
      operationKeyHash: keyHash,
      parentId: null,
      rateLimitPerUser: null,
      topic: null,
    }
  }

  const voice = request.kind === "voice" || request.kind === "stage"
  if (voice && (request.topic !== undefined || request.defaultAutoArchiveDuration !== undefined)) {
    throw new RangeError("Discord voice and Stage creation cannot set topic or thread archive duration")
  }
  if (request.kind === "announcement" && request.rateLimitPerUser !== undefined) {
    throw new RangeError("Discord announcement creation cannot set slowmode")
  }
  if (request.kind === "media" && request.nsfw !== undefined) {
    throw new RangeError("Discord media creation cannot set NSFW through the documented create contract")
  }
  if (request.topic !== undefined) {
    if (
      typeof request.topic !== "string"
      || !request.topic.trim()
      || request.topic.length > DISCORD_LIMITS.channelTopicCharacters
      || CHANNEL_TOPIC_CONTROL_PATTERN.test(request.topic)
    ) {
      throw new RangeError(
        `Discord channel topic must be nonblank and at most ${DISCORD_LIMITS.channelTopicCharacters} characters without unsupported controls`,
      )
    }
    assertValidUnicode(request.topic, "Discord channel topic")
  }
  if (request.nsfw !== undefined && typeof request.nsfw !== "boolean") {
    throw new RangeError("Discord channel NSFW setting must be a boolean")
  }
  const rateLimitPerUser = request.rateLimitPerUser ?? 0
  assertIntegerRange(
    rateLimitPerUser,
    0,
    DISCORD_LIMITS.channelRateLimitSeconds,
    "Discord channel slowmode seconds",
  )
  const defaultAutoArchiveDuration = request.defaultAutoArchiveDuration
    ?? DEFAULT_AUTO_ARCHIVE_DURATION
  if (
    !(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[])
      .includes(defaultAutoArchiveDuration)
  ) {
    throw new RangeError("Discord channel default auto-archive duration is not supported")
  }
  return {
    auditReason: request.auditReason,
    ...(selectedPosition ? { position: request.position! } : {}),
    ...(initialOverwrites ? { initialOverwrites } : {}),
    ...(voiceSettings ? { voiceSettings } : {}),
    ...(forumSettings ? { forumSettings } : {}),
    defaultAutoArchiveDuration: voice ? null : defaultAutoArchiveDuration,
    guildId: request.guildId,
    kind: request.kind,
    name: request.name,
    nsfw: request.kind === "media" ? null : request.nsfw ?? false,
    operationKey: request.operationKey,
    operationKeyHash: keyHash,
    parentId: request.parentId ?? null,
    rateLimitPerUser: request.kind === "announcement" ? null : rateLimitPerUser,
    topic: request.topic ?? null,
  }
}

export function logicalChannelNameKey(value: string): string {
  let key = value
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[\s_-]+/gu, "-")
  if (key.startsWith("-")) key = key.slice(1)
  if (key.endsWith("-")) key = key.slice(0, -1)
  return key
}

function targetLockKey(request: NormalizedChannelCreationRequest): string {
  return [
    request.guildId,
    request.parentId ?? "",
    logicalChannelNameKey(request.name),
  ].join("\0")
}

function uncertainExecution(error: unknown): boolean {
  if (
    !(error instanceof ChannelCreationExecutionError)
    || !error.result
    || typeof error.result !== "object"
    || !("status" in error.result)
  ) return false
  return error.result.status === "uncertain"
}

async function withTargetLock<T>(
  key: string,
  operation: () => Promise<T>,
  priorUncertainError: () => ChannelCreationExecutionError,
): Promise<T> {
  const prior = CHANNEL_CREATION_TARGET_LOCKS.get(key)
    ?? Promise.resolve("settled" as const)
  let release: (outcome: ChannelCreationTargetOutcome) => void = () => undefined
  const tail = new Promise<ChannelCreationTargetOutcome>((resolve) => {
    release = resolve
  })
  CHANNEL_CREATION_TARGET_LOCKS.set(key, tail)
  let outcome: ChannelCreationTargetOutcome = "settled"
  try {
    if (await prior === "uncertain") {
      outcome = "uncertain"
      throw priorUncertainError()
    }
    return await operation()
  } catch (error) {
    if (uncertainExecution(error)) outcome = "uncertain"
    throw error
  } finally {
    release(outcome)
    if (CHANNEL_CREATION_TARGET_LOCKS.get(key) === tail) {
      CHANNEL_CREATION_TARGET_LOCKS.delete(key)
    }
  }
}

function exactMember(
  member: DiscordGuildMember,
  botId: string,
): DiscordGuildMember {
  if (!member.user || member.user.id !== botId) {
    throw new ChannelCreationStateError(
      "Discord returned a different connector bot member than requested",
    )
  }
  return member
}

export function assertGuildChannelInventory(
  channels: readonly DiscordChannel[],
  guildId: string,
): void {
  if (channels.length > DISCORD_LIMITS.guildChannels) {
    throw new ChannelCreationStateError(
      "Discord returned a guild channel inventory above the documented limit",
    )
  }
  const ids = new Set<string>()
  for (const channel of channels) {
    if (
      typeof channel.id !== "string"
      || !DISCORD_SNOWFLAKE_PATTERN.test(channel.id)
      || !Number.isInteger(channel.type)
      || channel.guild_id !== guildId
      || !(channel.parent_id === undefined || channel.parent_id === null || (
        typeof channel.parent_id === "string"
        && DISCORD_SNOWFLAKE_PATTERN.test(channel.parent_id)
      ))
    ) {
      throw new ChannelCreationStateError(
        "Discord returned invalid or mismatched guild channel evidence",
      )
    }
    if (ids.has(channel.id)) {
      throw new ChannelCreationStateError("Discord returned duplicate guild channel evidence")
    }
    ids.add(channel.id)
    if (
      Object.values(CHANNEL_TYPE_BY_KIND).includes(channel.type)
      && typeof channel.name !== "string"
    ) {
      throw new ChannelCreationStateError("Discord returned a supported channel without a name")
    }
  }
}

function observedVoiceSettings(channel: DiscordChannel): ChannelVoiceCreationSettings | undefined {
  if (channel.type !== DISCORD_CHANNEL_TYPES.voice && channel.type !== DISCORD_CHANNEL_TYPES.stageVoice) return undefined
  const settings: Record<string, unknown> = {}
  if (Object.hasOwn(channel, "bitrate")) settings.bitrate = channel.bitrate
  if (Object.hasOwn(channel, "user_limit")) settings.userLimit = channel.user_limit
  if (Object.hasOwn(channel, "rtc_region")) settings.rtcRegion = channel.rtc_region
  if (Object.hasOwn(channel, "video_quality_mode")) {
    if (channel.video_quality_mode !== DISCORD_VIDEO_QUALITY_MODES.auto
      && channel.video_quality_mode !== DISCORD_VIDEO_QUALITY_MODES.full) {
      throw new ChannelCreationResponseIdentityError("Discord returned invalid voice video quality evidence")
    }
    settings.videoQualityMode = channel.video_quality_mode === DISCORD_VIDEO_QUALITY_MODES.auto ? "automatic" : "full"
  }
  if (Object.keys(settings).length === 0) return undefined
  try {
    const normalized = normalizeChannelVoiceCreationSettings(settings)
    if (channel.type === DISCORD_CHANNEL_TYPES.voice && normalized.userLimit !== undefined
      && normalized.userLimit > DISCORD_LIMITS.voiceChannelUserLimit) throw new RangeError("voice user limit")
    if (channel.type === DISCORD_CHANNEL_TYPES.stageVoice && normalized.bitrate !== undefined
      && normalized.bitrate > DISCORD_LIMITS.stageChannelBitrateMaximum) throw new RangeError("Stage bitrate")
    return normalized
  } catch (error) {
    throw new ChannelCreationResponseIdentityError("Discord returned invalid voice creation settings", { cause: error })
  }
}

function voiceSettingsMatch(
  observed: ChannelVoiceCreationSettings | undefined,
  requested: ChannelVoiceCreationSettings | undefined,
): boolean {
  if (!requested) return true
  return !!observed && Object.entries(requested).every(([key, value]) => (
    observed[key as keyof ChannelVoiceCreationSettings] === value
  ))
}

function observedChannel(channel: DiscordChannel, includeForum = false, includePosition = false): ObservedCreatedChannel {
  if (includePosition) {
    if (!channel || !["id", "guild_id", "type", "parent_id", "position", "name"].every(key => Object.hasOwn(channel, key))) throw new ChannelCreationResponseIdentityError("Initial position response lacks own required evidence")
    canonicalInitialPositionId(channel.id); canonicalInitialPositionId(channel.guild_id)
    if (channel.parent_id !== null) canonicalInitialPositionId(channel.parent_id)
    if (!Number.isSafeInteger(channel.position) || channel.position! < 0 || channel.position! > DISCORD_LIMITS.channelPosition) throw new ChannelCreationResponseIdentityError("Initial position response is invalid")
  }
  const category = channel.type === DISCORD_CHANNEL_TYPES.category
  const defaultAutoArchiveDuration = channel.default_auto_archive_duration ?? null
  const nsfw = channel.nsfw ?? false
  const rateLimitPerUser = channel.rate_limit_per_user ?? 0
  const topic = channel.topic ?? null
  if (
    typeof channel.id !== "string"
    || !DISCORD_SNOWFLAKE_PATTERN.test(channel.id)
    || typeof channel.name !== "string"
    || channel.name.length < 1
    || channel.name.length > DISCORD_LIMITS.channelNameCharacters
    || CHANNEL_NAME_CONTROL_PATTERN.test(channel.name)
    || (!category && (
      (defaultAutoArchiveDuration !== null && (
        !Number.isInteger(defaultAutoArchiveDuration)
        || !(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[])
          .includes(defaultAutoArchiveDuration)
      ))
      || typeof nsfw !== "boolean"
      || !Number.isInteger(rateLimitPerUser)
      || rateLimitPerUser < 0
      || rateLimitPerUser > DISCORD_LIMITS.channelRateLimitSeconds
      || (topic !== null && (
        typeof topic !== "string"
        || topic.length > DISCORD_LIMITS.channelTopicCharacters
        || CHANNEL_TOPIC_CONTROL_PATTERN.test(topic)
      ))
    ))
  ) {
    throw new ChannelCreationResponseIdentityError(
      "Discord returned incomplete created channel identity",
    )
  }
  try {
    assertValidUnicode(channel.name, "Discord returned channel name")
    if (topic !== null) assertValidUnicode(topic, "Discord returned channel topic")
  } catch (error) {
    throw new ChannelCreationResponseIdentityError(
      "Discord returned invalid Unicode in created channel state",
      { cause: error },
    )
  }
  const voiceSettings = observedVoiceSettings(channel)
  return {
    ...(includeForum && (channel.type === DISCORD_CHANNEL_TYPES.forum || channel.type === DISCORD_CHANNEL_TYPES.media)
      ? { forumSettings: observeChannelForumCreationSettings(channel, channel.type === DISCORD_CHANNEL_TYPES.forum ? "forum" : "media") } : {}),
    ...(voiceSettings ? { voiceSettings } : {}),
    defaultAutoArchiveDuration: category
      ? null
      : defaultAutoArchiveDuration,
    id: channel.id,
    ...(includePosition ? { position: channel.position! } : {}),
    name: channel.name,
    nsfw: category || channel.type === DISCORD_CHANNEL_TYPES.media ? null : nsfw,
    parentId: channel.parent_id ?? null,
    rateLimitPerUser: category || channel.type === DISCORD_CHANNEL_TYPES.announcement
      ? null
      : rateLimitPerUser,
    topic: category ? null : topic,
    type: channel.type,
  }
}

export function channelMatchesRequest(
  channel: DiscordChannel,
  request: NormalizedChannelCreationRequest,
): boolean {
  const observed = observedChannel(channel, !!request.forumSettings, request.position !== undefined)
  return observed.type === CHANNEL_TYPE_BY_KIND[request.kind]
    && (request.position === undefined || observed.position === request.position)
    && observed.parentId === request.parentId
    && observed.name === request.name
    && observed.topic === request.topic
    && observed.nsfw === request.nsfw
    && observed.rateLimitPerUser === request.rateLimitPerUser
    && observed.defaultAutoArchiveDuration === request.defaultAutoArchiveDuration
    && voiceSettingsMatch(observed.voiceSettings, request.voiceSettings)
    && (!request.forumSettings || !!observed.forumSettings && channelForumCreationMatches(observed.forumSettings, request.forumSettings))
}

function observedMatchesRequest(
  observed: ObservedCreatedChannel,
  request: NormalizedChannelCreationRequest,
): boolean {
  return observed.type === CHANNEL_TYPE_BY_KIND[request.kind]
    && (request.position === undefined || observed.position === request.position)
    && observed.parentId === request.parentId
    && observed.name === request.name
    && observed.topic === request.topic
    && observed.nsfw === request.nsfw
    && observed.rateLimitPerUser === request.rateLimitPerUser
    && observed.defaultAutoArchiveDuration === request.defaultAutoArchiveDuration
    && voiceSettingsMatch(observed.voiceSettings, request.voiceSettings)
    && (!request.forumSettings || !!observed.forumSettings && channelForumCreationMatches(observed.forumSettings, request.forumSettings))
}

function relevantRoleSnapshot(
  roles: readonly DiscordRole[],
  roleIds: readonly string[],
) {
  const relevant = new Set(roleIds)
  return roles
    .filter((role) => relevant.has(role.id))
    .map((role) => ({
      id: role.id,
      permissions: role.permissions,
      position: role.position,
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
}

function overwriteSnapshot(channel: DiscordChannel | null) {
  return (channel?.permission_overwrites || [])
    .map((overwrite) => ({
      allow: overwrite.allow ?? "0",
      deny: overwrite.deny ?? "0",
      id: overwrite.id,
      type: overwrite.type,
    }))
    .sort((left, right) => (
      left.id.localeCompare(right.id) || left.type - right.type
    ))
}

function candidateSnapshot(channels: readonly DiscordChannel[], includeForum = false) {
  return channels
    .map((channel) => ({
      defaultAutoArchiveDuration: channel.default_auto_archive_duration ?? null,
      id: channel.id,
      name: channel.name ?? null,
      nsfw: channel.nsfw ?? false,
      parentId: channel.parent_id ?? null,
      rateLimitPerUser: channel.rate_limit_per_user ?? 0,
      topic: channel.topic ?? null,
      type: channel.type,
      ...(includeForum && (channel.type === DISCORD_CHANNEL_TYPES.forum || channel.type === DISCORD_CHANNEL_TYPES.media)
        ? { forumSettings: observeChannelForumCreationSettings(channel, channel.type === DISCORD_CHANNEL_TYPES.forum ? "forum" : "media") } : {}),
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
}

function parentPermission(
  result: BotChannelPermissionResult | null,
  permission: "MANAGE_CHANNELS" | "VIEW_CHANNEL",
): boolean | null {
  return result ? result.effectivePermissionNames.includes(permission) : null
}

function assertCompleteGuildPermissions(result: GuildMemberPermissionResult): void {
  if (!result.complete) {
    throw new ChannelCreationStateError(
      `Discord connector bot permission evidence is incomplete: ${result.warnings.join("; ")}`,
    )
  }
  for (const permission of REQUIRED_PERMISSIONS) {
    if (!hasGuildPermission(result, permission)) {
      throw new ChannelCreationStateError(
        `Discord connector bot lacks guild-level ${permission}`,
      )
    }
  }
}

function assertCompleteParentPermissions(result: BotChannelPermissionResult): void {
  if (result.confidence !== "complete") {
    throw new ChannelCreationStateError(
      `Discord parent permission evidence is incomplete: ${result.warnings.join("; ")}`,
    )
  }
  for (const permission of REQUIRED_PERMISSIONS) {
    if (!result.effectivePermissionNames.includes(permission)) {
      throw new ChannelCreationStateError(
        `Discord connector bot lacks parent-category ${permission}`,
      )
    }
  }
}

function safeErrorCode(error: unknown): string {
  if (error instanceof DiscordApiError) {
    return `DiscordApiError.${error.status}.${error.code ?? "unknown"}`
  }
  if (error instanceof ChannelCreationStateError) return "ChannelCreationStateError"
  if (error instanceof ChannelCreationResponseIdentityError) return "ChannelCreationResponseIdentityError"
  if (error instanceof ChannelCreationPlanChangedError) return "ChannelCreationPlanChangedError"
  if (error instanceof ChannelForumCreationEvidenceError) return "ChannelForumCreationEvidenceError"
  if (error instanceof DOMException && error.name === "AbortError") return "AbortError"
  return "UnexpectedError"
}

function receiptView(receipt: OperationReceipt) {
  return {
    activityId: receipt.activityId,
    channelId: receipt.resourceId,
    error: receipt.error,
    guildId: receipt.guildId,
    operationKeyHash: receipt.operationKeyHash,
    status: receipt.status,
    timestamp: receipt.timestamp,
    verification: receipt.verification,
  }
}

function createInput(
  request: NormalizedChannelCreationRequest,
): CreateGuildChannelInput {
  const type = CHANNEL_TYPE_BY_KIND[request.kind]
  if (request.kind === "category") return { name: request.name, type, ...(request.position === undefined ? {} : { position: request.position }) }
  return {
    ...(request.voiceSettings ? channelVoiceCreationInput(request.voiceSettings) : {}),
    ...(request.forumSettings ? channelForumCreationInput(request.forumSettings, request.kind as "forum" | "media") : {}),
    ...(request.defaultAutoArchiveDuration === null
      ? {}
      : { defaultAutoArchiveDuration: request.defaultAutoArchiveDuration }),
    name: request.name,
    ...(request.position === undefined ? {} : { position: request.position }),
    ...(request.nsfw === null ? {} : { nsfw: request.nsfw }),
    ...(request.parentId ? { parentId: request.parentId } : {}),
    ...(request.rateLimitPerUser === null ? {} : { rateLimitPerUser: request.rateLimitPerUser }),
    ...(request.kind === "voice" || request.kind === "stage" ? {} : { topic: request.topic }),
    type,
  }
}

function assertCreatedStructure(
  channel: DiscordChannel,
  request: NormalizedChannelCreationRequest,
  expectedId?: string,
): void {
  if (request.forumSettings && (!channel || typeof channel !== "object" || Array.isArray(channel)
    || !canonicalForumSnowflake(channel.id) || !canonicalForumSnowflake(channel.guild_id)
    || channel.parent_id !== undefined && channel.parent_id !== null && !canonicalForumSnowflake(channel.parent_id))) {
    throw new ChannelCreationResponseIdentityError("Initial forum/media creation returned incomplete canonical channel identity")
  }
  if (
    typeof channel.id !== "string"
    || !DISCORD_SNOWFLAKE_PATTERN.test(channel.id)
    || (expectedId !== undefined && channel.id !== expectedId)
    || channel.guild_id !== request.guildId
    || channel.type !== CHANNEL_TYPE_BY_KIND[request.kind]
    || (channel.parent_id ?? null) !== request.parentId
  ) {
    throw new ChannelCreationResponseIdentityError(
      "Discord returned a different created channel than requested",
    )
  }
}

function activityEntry(options: {
  activityId: string
  channelId?: string | null
  error?: string | null
  plan: ChannelCreationPlan
  request: NormalizedChannelCreationRequest
  status: ChannelCreationActivityStatus
  timestamp: string
  verification?: "drift" | "match" | null
}): ChannelCreationActivity {
  return {
    channelId: options.channelId ?? null,
    channelKind: options.request.kind,
    ...(options.request.initialOverwrites ? { initialOverwriteMode: options.request.initialOverwrites.mode } : {}),
    error: options.error ?? null,
    guildId: options.request.guildId,
    id: options.activityId,
    kind: "channel-create",
    operationKeyHash: options.request.operationKeyHash,
    parentId: options.request.parentId,
    planDigest: options.plan.digest,
    schemaVersion: SCHEMA_VERSION,
    status: options.status,
    timestamp: options.timestamp,
    verification: options.verification ?? null,
  }
}

function operationReceipt(options: {
  activityId: string
  channelId?: string | null
  error?: string | null
  plan: ChannelCreationPlan
  request: NormalizedChannelCreationRequest
  status: OperationReceipt["status"]
  timestamp: string
  verification?: "drift" | "match" | null
}): OperationReceipt {
  return {
    activityId: options.activityId,
    error: options.error ?? null,
    guildId: options.request.guildId,
    kind: "channel-creation",
    operationKeyHash: options.request.operationKeyHash,
    planDigest: options.plan.digest,
    resourceId: options.channelId ?? null,
    schemaVersion: 1,
    status: options.status,
    timestamp: options.timestamp,
    verification: options.verification ?? null,
  }
}

export class ChannelAdministrationService {
  readonly #activityStore: ActivityStore
  readonly #client: ChannelAdministrationServiceOptions["client"]
  readonly #clock: () => Date
  readonly #operationStore: OperationStore
  readonly #planKey: Uint8Array
  readonly #policy: ScopePolicy
  readonly #randomId: () => string
  readonly #expectedApplicationId: string | undefined
  readonly #expectedBotId: string | undefined
  readonly #layoutSource: GatewayChannelLayoutSource | undefined
  readonly #verificationTimeoutMs: number
  readonly #positionPlans = new WeakMap<ChannelCreationPlan, GuildChannelEvidence>()
  readonly #overwritePlans = new WeakMap<ChannelCreationPlan, ChannelCreationState>()

  constructor(options: ChannelAdministrationServiceOptions) {
    this.#activityStore = options.activityStore
    this.#client = options.client
    this.#clock = options.clock || (() => new Date())
    this.#operationStore = options.operationStore
    this.#planKey = options.planKey || createReviewedPlanKey()
    this.#policy = options.policy
    this.#randomId = options.randomId || randomUUID
    this.#expectedApplicationId = options.expectedApplicationId
    this.#expectedBotId = options.expectedBotId
    this.#layoutSource = options.layoutSource
    this.#verificationTimeoutMs = options.verificationTimeoutMs ?? INITIAL_POSITION_VERIFICATION.defaultTimeoutMs
    if (!Number.isSafeInteger(this.#verificationTimeoutMs) || this.#verificationTimeoutMs < 1 || this.#verificationTimeoutMs > INITIAL_POSITION_VERIFICATION.maximumTimeoutMs) throw new RangeError("Initial position verification timeout is invalid")
  }

  #forumRequestDigest(botId: string, request: NormalizedChannelCreationRequest): string {
    const { operationKey: _rawKey, ...intent } = request
    return reviewedPlanDigest(this.#planKey, { domain: request.initialOverwrites ? "guildcontrol-initial-overwrites-request.v1" : request.position === undefined ? "guildcontrol-initial-forum-request.v1" : "guildcontrol-initial-position-request.v1", botId, request: intent })
  }

  async #positionRead<T>(read: () => Promise<T>, options: RequestOptions = {}): Promise<T> {
    try { if (options.signal) assertInitialPositionSignal(options.signal); assertInitialPositionNotAborted(options.signal); const value = captureInitialPositionValue(await read()); assertInitialPositionNotAborted(options.signal); return value } catch { throw new ChannelCreationStateError("Discord initial position authority evidence is unavailable") }
  }

  #positionSupport(botId: string): void {
    canonicalInitialPositionId(this.#expectedApplicationId)
    canonicalInitialPositionId(this.#expectedBotId)
    canonicalInitialPositionId(botId)
    if (botId !== this.#expectedBotId || !this.#layoutSource?.layoutEnabled
      || !this.#client.getCurrentApplication || !this.#client.getCurrentUser
      || !this.#client.getGuildChannelCreationInventory || !this.#client.getCreatedGuildChannel) throw new ChannelCreationStateError("Initial position requires pinned identity and complete Gateway-backed creation reads")
  }

  async #positionIdentity(botId: string, options: RequestOptions): Promise<unknown> {
    this.#positionSupport(botId)
    const application = await this.#positionRead(() => this.#client.getCurrentApplication!(options), options)
    const user = await this.#positionRead(() => this.#client.getCurrentUser!(options), options)
    if (!application || !["id", "bot"].every(key => Object.hasOwn(application, key))
      || application.id !== this.#expectedApplicationId || !application.bot
      || !["id", "bot"].every(key => Object.hasOwn(application.bot!, key)) || application.bot.id !== botId || application.bot.bot !== true
      || application.bot.system !== undefined && application.bot.system !== false
      || !user || !["id", "bot"].every(key => Object.hasOwn(user, key)) || user.id !== botId || user.bot !== true
      || user.system !== undefined && user.system !== false) throw new ChannelCreationStateError("Initial position identity evidence does not match the configured pins")
    return { application, user }
  }

  async #forumEmojiEvidence(
    request: NormalizedChannelCreationRequest,
    member: DiscordGuildMember,
    roles: readonly DiscordRole[],
    options: RequestOptions,
  ): Promise<ForumCreationEmojiEvidence | null> {
    const selectedIds = [...new Set([
      request.forumSettings?.defaultReactionEmoji?.emojiId,
      ...(request.forumSettings?.availableTags ?? []).map((tag) => tag.emoji?.emojiId),
    ].filter((id): id is string => typeof id === "string"))].sort()
    if (!selectedIds.length) return null
    if (!this.#client.listGuildEmojiEligibility) throw new ChannelCreationStateError("Initial custom emoji eligibility inspection is unavailable")
    const raw = strictCreationSelected(request)
      ? await this.#positionRead(() => this.#client.listGuildEmojiEligibility!(request.guildId, options), options)
      : await this.#client.listGuildEmojiEligibility(request.guildId, options)
    if (!Array.isArray(raw) || raw.length > DISCORD_LIMITS.guildEmojis) throw new ChannelCreationStateError("Initial forum emoji inventory is incomplete")
    const knownRoles = new Set(roles.map((role) => role.id))
    const seen = new Set<string>()
    const positive = (value: unknown): value is string => typeof value === "string" && DISCORD_SNOWFLAKE_PATTERN.test(value) && BigInt(value) > 0n && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
    const inventory = Array.from(raw).map((emoji) => {
      if (!emoji || typeof emoji !== "object" || Array.isArray(emoji)
        || Reflect.ownKeys(emoji).length !== 4 || !["id", "available", "managed", "roleIds"].every((key) => Object.hasOwn(emoji, key))
        || !positive(emoji.id) || seen.has(emoji.id) || typeof emoji.available !== "boolean" || typeof emoji.managed !== "boolean"
        || !Array.isArray(emoji.roleIds) || emoji.roleIds.length > DISCORD_LIMITS.guildRoles
        || Array.from(emoji.roleIds).some((id) => !positive(id) || !knownRoles.has(id))
        || new Set(emoji.roleIds).size !== emoji.roleIds.length) {
        throw new ChannelCreationStateError("Initial forum emoji inventory has invalid eligibility evidence")
      }
      seen.add(emoji.id)
      return { id: emoji.id, available: emoji.available, managed: emoji.managed, roleIds: [...emoji.roleIds].sort() }
    }).sort((left, right) => left.id.localeCompare(right.id))
    if (selectedIds.some((id) => {
      const emoji = inventory.find((item) => item.id === id)
      return !emoji || !emoji.available || emoji.roleIds.length > 0
        && !emoji.roleIds.some((roleId) => roleId === request.guildId || member.roles.includes(roleId))
    })) throw new ChannelCreationStateError("Selected initial forum emoji is unavailable to the verified bot in this guild")
    return { inventoryCount: inventory.length, selectedIds, inventoryDigest: reviewedPlanDigest(this.#planKey, {
      domain: "guildcontrol-initial-forum-emoji-inventory.v1", guildId: request.guildId, inventory,
    }) }
  }

  async #state(
    botId: string,
    request: NormalizedChannelCreationRequest,
    authority: ChannelCreationAuthority,
    options: RequestOptions,
    reserved?: ReservedForumCreationProof,
    observeOwnership?: (owned: boolean) => void,
  ): Promise<ChannelCreationState> {
    const positioned = strictCreationSelected(request)
    if (request.initialOverwrites) this.#policy.assertChannelInitialOverwritesAllowed(request.guildId)
    if (positioned) { this.#positionSupport(botId); if (request.initialOverwrites && typeof this.#client.createGuildChannelWithInitialOverwrites !== "function") throw new ChannelCreationStateError("Initial overwrite transport is unavailable"); if (options.signal) assertInitialPositionSignal(options.signal); assertInitialPositionNotAborted(options.signal) }
    if (request.forumSettings && !positioned) options.signal?.throwIfAborted()
    if (request.forumSettings && !canonicalForumSnowflake(botId)) throw new RangeError("Initial forum/media creation requires the canonical verified bot ID")
    if (authority === "guild-scaffold" && request.initialOverwrites) throw new RangeError("Guild scaffold creation cannot use initial overwrites")
    if (authority === "guild-scaffold" && positioned) throw new RangeError("Guild scaffold creation cannot use initial position")
    if (authority === "guild-scaffold" && request.forumSettings) throw new RangeError("Guild scaffold creation cannot use forum settings")
    if (authority === "guild-scaffold") {
      this.#policy.assertGuildScaffoldAllowed(request.guildId)
    } else {
      this.#policy.assertChannelCreationAllowed(request.guildId)
    }
    if (positioned && reserved) observeOwnership?.(false)
    const existingReceipt = positioned
      ? await this.#positionRead(() => this.#operationStore.get("channel-creation", request.operationKeyHash))
      : await this.#operationStore.get("channel-creation", request.operationKeyHash)
    if (reserved) {
      if (!(request.forumSettings || positioned) || authority !== "direct" || reserved.botId !== botId
        || reserved.receipt.guildId !== request.guildId || reserved.receipt.operationKeyHash !== request.operationKeyHash
        || reserved.requestDigest !== this.#forumRequestDigest(botId, request)
        || !pendingForumReceiptMatches(existingReceipt, reserved.receipt)) {
        throw new ChannelCreationStateError("Forum creation final review lacks its exact matching pending reservation")
      }
      if (positioned) observeOwnership?.(true)
    } else if (existingReceipt) {
      throw new ChannelCreationOperationConflictError(positioned ? { status: "spent-operation" } : receiptView(existingReceipt))
    }

    let initialPosition: GuildChannelEvidence | undefined
    let positionIdentity: unknown
    let guild: DiscordGuild
    let botMember: DiscordGuildMember
    let roles: DiscordRole[]
    let channels: DiscordChannel[]
    if (positioned) {
      positionIdentity = await this.#positionIdentity(botId, options)
      guild = await this.#positionRead(() => this.#client.getGuild(request.guildId, options), options)
      botMember = await this.#positionRead(() => this.#client.getGuildMember(request.guildId, botId, options), options)
      roles = await this.#positionRead(() => this.#client.getGuildRoles(request.guildId, options), options)
      initialPosition = await collectInitialPositionEvidence(request.guildId, this.#layoutSource!, () => this.#positionRead(() => this.#client.getGuildChannelCreationInventory!(request.guildId, options), options))
      channels = initialPosition.channels
      if (!guild || !["id", "name", "owner_id"].every(key => Object.hasOwn(guild, key))) throw new ChannelCreationStateError("Initial position guild evidence is incomplete")
      canonicalInitialPositionId(guild.id); canonicalInitialPositionId(guild.owner_id)
      if (!botMember || !["user", "roles", "communication_disabled_until"].every(key => Object.hasOwn(botMember, key)) || !botMember.user
        || !["id", "bot"].every(key => Object.hasOwn(botMember.user!, key))) throw new ChannelCreationStateError("Initial position member evidence is incomplete")
      if (!Array.isArray(roles) || roles.some(role => !role || !["id", "permissions", "position", "managed"].every(key => Object.hasOwn(role, key)))) throw new ChannelCreationStateError("Initial position role evidence is incomplete")
      if (request.initialOverwrites && Object.hasOwn(botMember, "guild_id") && (botMember as unknown as { guild_id: unknown }).guild_id !== request.guildId) throw new ChannelCreationStateError("Initial overwrite bot membership guild is contradictory")
      assertForumBotMember(botMember, botId)
      if (Object.hasOwn(botMember.user!, "system") && botMember.user!.system !== false
        || Object.hasOwn(botMember, "pending") && botMember.pending !== false) throw new ChannelCreationStateError("Initial position bot membership is ineligible")
      const timeout = botMember.communication_disabled_until
      if (timeout !== null && (!isExplicitOffsetIso8601Timestamp(timeout) || Date.parse(timeout) > this.#clock().getTime())) throw new ChannelCreationStateError("Initial position bot timeout evidence is invalid or active")
      assertForumRoleInventory(roles, request.guildId, botMember.roles)
    } else {
      [guild, botMember, roles, channels] = await Promise.all([
        this.#client.getGuild(request.guildId, options),
        this.#client.getGuildMember(request.guildId, botId, options),
        this.#client.getGuildRoles(request.guildId, options),
        this.#client.getGuildChannels(request.guildId, options),
      ])
    }
    if (
      guild.id !== request.guildId
      || typeof guild.name !== "string"
      || guild.name.length < 1
      || typeof guild.owner_id !== "string"
      || !DISCORD_SNOWFLAKE_PATTERN.test(guild.owner_id)
    ) {
      throw new ChannelCreationStateError(
        "Discord returned incomplete or mismatched channel-creation guild evidence",
      )
    }
    exactMember(botMember, botId)
    if (request.forumSettings) {
      assertForumBotMember(botMember, botId)
      assertForumRoleInventory(roles, request.guildId, botMember.roles)
    }
    const requiredFeature = request.kind === "announcement"
      ? "NEWS"
      : request.kind === "stage" || request.kind === "forum" && request.forumSettings ? "COMMUNITY" : null
    if (guild.features !== undefined && (
      !Array.isArray(guild.features)
      || guild.features.length > DISCORD_LIMITS.guildFeatures
      || Array.from(guild.features).some((feature) => typeof feature !== "string"
        || feature.length > DISCORD_LIMITS.guildFeatureCharacters
        || !/^[A-Z][A-Z0-9_]*$/u.test(feature))
      || new Set(guild.features).size !== guild.features.length
    )) {
      throw new ChannelCreationStateError("Discord returned invalid guild feature evidence")
    }
    if (request.forumSettings && !Array.isArray(guild.features)) {
      throw new ChannelCreationStateError("Forum/media creation settings require complete guild feature evidence")
    }
    if (requiredFeature !== null && !guild.features?.includes(requiredFeature)) {
      throw new ChannelCreationStateError(`Discord guild lacks the ${requiredFeature} feature required for this channel type`)
    }
    let voiceSettingsEvidence: ReturnType<typeof channelVoiceCreationEvidence> | null = null
    if (request.voiceSettings) {
      const regions = typeof request.voiceSettings.rtcRegion === "string"
        ? positioned ? await this.#positionRead(() => this.#client.listGuildVoiceRegions(request.guildId, options), options) : await this.#client.listGuildVoiceRegions(request.guildId, options)
        : null
      try {
        voiceSettingsEvidence = channelVoiceCreationEvidence(
          request.voiceSettings, request.kind as "voice" | "stage", guild, regions,
        )
      } catch (error) {
        throw new ChannelCreationStateError("Discord voice creation eligibility does not support the requested settings", { cause: error })
      }
    }
    assertGuildChannelInventory(channels, request.guildId)

    let botPermissions: GuildMemberPermissionResult
    try {
      botPermissions = evaluateGuildMemberPermissions({
        guildId: request.guildId,
        member: botMember,
        roles,
      })
    } catch (error) {
      throw new ChannelCreationStateError(
        `Discord connector bot permission evidence is invalid: ${errorMessage(error)}`,
        { cause: error },
      )
    }
    assertCompleteGuildPermissions(botPermissions)
    if ((request.forumSettings || positioned) && unknownDiscordPermissionBits(BigInt(botPermissions.effectivePermissions)) !== 0n) {
      throw new ChannelCreationStateError("Initial forum/media settings cannot use unknown guild permission authority")
    }
    const forumEmojiEvidence = request.forumSettings
      ? await this.#forumEmojiEvidence(request, botMember, roles, options)
      : null

    let parent: DiscordChannel | null = null
    let parentPermissions: BotChannelPermissionResult | null = null
    let parentChildren: string[] = []
    if (request.parentId) {
      parent = channels.find((channel) => channel.id === request.parentId) || null
      if (!parent || parent.type !== DISCORD_CHANNEL_TYPES.category) {
        throw new ChannelCreationStateError(
          "Discord channel creation parent is not one exact visible category",
        )
      }
      if (positioned) {
        if (!Object.hasOwn(parent, "permission_overwrites") || !Array.isArray(parent.permission_overwrites)) throw new ChannelCreationStateError("Initial position parent overwrite evidence is incomplete")
        const knownRoles = new Set(roles.map(role => role.id))
        const ids = new Set<string>()
        for (const overwrite of parent.permission_overwrites) {
          if (!overwrite || !["id", "type", "allow", "deny"].every(key => Object.hasOwn(overwrite, key))) throw new ChannelCreationStateError("Initial position parent overwrite evidence is incomplete")
          canonicalInitialPositionId(overwrite.id)
          if (overwrite.type !== 0 && overwrite.type !== 1 || overwrite.type === 0 && !knownRoles.has(overwrite.id)
            || ids.has(`${overwrite.type}:${overwrite.id}`) || typeof overwrite.allow !== "string" || !/^(0|[1-9][0-9]*)$/u.test(overwrite.allow)
            || typeof overwrite.deny !== "string" || !/^(0|[1-9][0-9]*)$/u.test(overwrite.deny)
            || unknownDiscordPermissionBits(BigInt(overwrite.allow)) !== 0n || unknownDiscordPermissionBits(BigInt(overwrite.deny)) !== 0n) throw new ChannelCreationStateError("Initial position parent overwrite evidence is invalid")
          ids.add(`${overwrite.type}:${overwrite.id}`)
        }
      }
      try {
        parentPermissions = evaluateBotChannelPermissions({
          botId,
          channel: parent,
          guildId: request.guildId,
          member: botMember,
          permissionChannel: parent,
          roles,
        })
      } catch (error) {
        throw new ChannelCreationStateError(
          `Discord parent permission evidence is invalid: ${errorMessage(error)}`,
          { cause: error },
        )
      }
      assertCompleteParentPermissions(parentPermissions)
      parentChildren = channels
        .filter((channel) => channel.parent_id === request.parentId)
        .map((channel) => channel.id)
        .sort()
    }

    const requestedNameKey = logicalChannelNameKey(request.name)
    const candidates = channels.filter((channel) => (
      Object.values(CHANNEL_TYPE_BY_KIND).includes(channel.type)
      && (channel.parent_id ?? null) === request.parentId
      && typeof channel.name === "string"
      && logicalChannelNameKey(channel.name) === requestedNameKey
    ))
    if (candidates.length > 1) {
      throw new ChannelCreationStateError(
        "Discord channel creation target is ambiguous at the reviewed logical location",
      )
    }
    const candidate = candidates[0]
    if (candidate && !channelMatchesRequest(candidate, request)) {
      throw new ChannelCreationStateError(
        "Discord channel creation conflicts with an existing channel at the reviewed logical location",
      )
    }
    const initialOverwrites = request.initialOverwrites ? await this.#overwriteState(botId, request, guild, botMember, roles, channels, parent, botPermissions, options) : undefined
    if (positioned && candidate) this.#positionObserved(candidate, request, undefined, initialOverwrites?.compilation)
    const exactChannel = candidate || null
    if (!exactChannel && (initialPosition?.layout.channels.length ?? channels.length) >= DISCORD_LIMITS.guildChannels) {
      throw new ChannelCreationStateError(
        `Visible Discord guild channel count has reached the ${DISCORD_LIMITS.guildChannels}-channel limit`,
      )
    }
    if (
      !exactChannel
      && parent
      && (initialPosition ? initialPosition.layout.channels.filter(channel => channel.parentChannelId === request.parentId).length : parentChildren.length) >= DISCORD_LIMITS.categoryChannels
    ) {
      throw new ChannelCreationStateError(
        `Visible Discord category child count has reached the ${DISCORD_LIMITS.categoryChannels}-channel limit`,
      )
    }

    return {
      botMember,
      botPermissions,
      candidates,
      channels,
      exactChannel,
      guild,
      parent,
      parentChildren,
      parentPermissions,
      roles,
      voiceSettingsEvidence,
      forumEmojiEvidence,
      ...(initialPosition ? { initialPosition, positionIdentity } : {}),
      ...(initialOverwrites ? { initialOverwrites } : {}),
    }
  }

  async #overwriteState(
    botId: string, request: NormalizedChannelCreationRequest, guild: DiscordGuild,
    member: DiscordGuildMember, roles: DiscordRole[], channels: DiscordChannel[],
    parent: DiscordChannel | null, guildPermissions: GuildMemberPermissionResult, options: RequestOptions,
  ): Promise<InitialChannelOverwriteState> {
    const selection = request.initialOverwrites!
    if (parent) this.#policy.assertChannelReadable(parent)
    const compilation = compileInitialChannelOverwrites({ selection, guildId: request.guildId, botId, parentId: request.parentId, parentOverwrites: parent ? parent.permission_overwrites : [] })
    const byId = new Map(roles.map(role => [role.id, role]))
    for (const role of roles) if (unknownDiscordPermissionBits(BigInt(role.permissions)) !== 0n) throw new ChannelCreationStateError("Initial overwrites require known complete role authority")
    const authored = selection.mode === "explicit" ? selection.targets.map(row => row.target) : selection.audience
    for (const target of authored) {
      if (target.kind === "member" && (target.userId === botId || target.userId === guild.owner_id)) throw new ChannelCreationStateError("Initial overwrite member target is protected or bypasses policy")
      if (target.kind === "role" && !byId.has(target.roleId)) throw new ChannelCreationStateError("Initial overwrite role is absent")
    }
    for (const roleId of compilation.requiredRoleScopeIds) {
      if (!byId.has(roleId)) throw new ChannelCreationStateError("Initial overwrite role is absent from complete inventory")
      this.#policy.assertChannelInitialOverwriteRoleAllowed(request.guildId, roleId)
    }
    for (const userId of compilation.requiredUserScopeIds) this.#policy.assertChannelInitialOverwriteUserAllowed(request.guildId, userId)
    const members: DiscordGuildMember[] = []
    for (const userId of new Set([...compilation.requiredMemberIds, ...compilation.requiredUserScopeIds])) {
      const value = userId === botId ? member : await this.#positionRead(() => this.#client.getGuildMember(request.guildId, userId, options), options)
      if (!value || !["user", "roles", "communication_disabled_until"].every(key => Object.hasOwn(value, key)) || !value.user || !Object.hasOwn(value.user, "id") || value.user.id !== userId
        || !Array.isArray(value.roles) || value.roles.length > DISCORD_LIMITS.guildRoles || new Set(value.roles).size !== value.roles.length
        || value.roles.some(id => !canonicalForumSnowflake(id) || !byId.has(id))
        || Object.hasOwn(value, "guild_id") && (value as unknown as { guild_id: unknown }).guild_id !== request.guildId
        || Object.hasOwn(value.user, "system") && typeof value.user.system !== "boolean"
        || Object.hasOwn(value, "pending") && typeof value.pending !== "boolean"
        || value.communication_disabled_until !== null && !isExplicitOffsetIso8601Timestamp(value.communication_disabled_until)) throw new ChannelCreationStateError("Initial overwrite member evidence is incomplete")
      members.push(value)
    }
    const outgoing = compilation.permissionOverwrites.reduce((bits, row) => bits | BigInt(row.allow) | BigInt(row.deny), 0n)
    if ((outgoing & ~BigInt(guildPermissions.effectivePermissions)) !== 0n || (outgoing & DISCORD_PERMISSIONS.MANAGE_ROLES) !== 0n && !guildPermissions.administrator) throw new ChannelCreationStateError("Initial overwrite outgoing permissions exceed guild authority")
    const prospective: DiscordChannel = { id: request.guildId, guild_id: request.guildId, type: CHANNEL_TYPE_BY_KIND[request.kind], name: request.name, parent_id: request.parentId, permission_overwrites: compilation.permissionOverwrites }
    const bot = evaluateBotChannelPermissions({ botId, channel: prospective, permissionChannel: prospective, guildId: request.guildId, member, roles })
    if (bot.confidence !== "complete" || unknownDiscordPermissionBits(BigInt(bot.effectivePermissions)) !== 0n || REQUIRED_PERMISSIONS.some(name => !bot.effectivePermissionNames.includes(name))) throw new ChannelCreationStateError("Initial overwrite policy would remove connector read or management access")
    const parentPrincipalImpacts: PrincipalPermissionResult[] = []
    const principalImpacts: PrincipalPermissionResult[] = []
    const subjects = new Map<string, Parameters<typeof evaluatePrincipalPermissions>[0]["subject"]>([
      [request.guildId, { id: request.guildId, kind: "role" }],
      [botId, { id: botId, kind: "connector", member }],
    ])
    for (const row of [...compilation.permissionOverwrites, ...compilation.selectedTargets, ...compilation.modifiedTargets, ...compilation.retainedPositiveTargets, ...compilation.discardedParentOverwrites]) {
      if (row.type === 0) subjects.set(row.id, { id: row.id, kind: "role" })
      else { const found = row.id === botId ? member : members.find(value => value.user?.id === row.id); if (found) subjects.set(row.id, { id: row.id, kind: row.id === botId ? "connector" : "member", member: found }) }
    }
    for (const subject of subjects.values()) {
      const result = evaluatePrincipalPermissions({ guildId: request.guildId, guildOwnerId: guild.owner_id!, channel: prospective, permissionChannel: prospective, now: this.#clock(), roles, subject, requestedPermissions: [...new Set([...compilation.outgoingPermissionNames, ...compilation.parentOverwrites.flatMap(row => [...row.allow, ...row.deny]), ...compilation.diffs.flatMap(diff => diff.changes.map(change => change.permission)), "VIEW_CHANNEL" as const])] })
      if (result.confidence !== "complete" || result.unknownPermissionBits !== "0") throw new ChannelCreationStateError("Initial overwrite principal evidence is incomplete")
      principalImpacts.push({ ...result, permissionSourceChannelId: null })
      if (parent) {
        const parentPolicy = { ...prospective, permission_overwrites: canonicalInitialChannelOverwriteRows(parent.permission_overwrites) }
        const before = evaluatePrincipalPermissions({ guildId: request.guildId, guildOwnerId: guild.owner_id!, channel: parentPolicy, permissionChannel: parentPolicy, now: this.#clock(), roles, subject, requestedPermissions: result.requestedPermissions })
        if (before.confidence !== "complete" || before.unknownPermissionBits !== "0") throw new ChannelCreationStateError("Initial overwrite parent impact evidence is incomplete")
        parentPrincipalImpacts.push({ ...before, permissionSourceChannelId: null })
      }
    }
    if (selection.mode === "restricted-view") for (const target of selection.audience) {
      const roleAdmin = target.kind === "role" && (BigInt(byId.get(target.roleId)!.permissions) & DISCORD_PERMISSIONS.ADMINISTRATOR) !== 0n
      const selectedMember = target.kind === "member" ? members.find(value => value.user?.id === target.userId) : undefined
      const memberAdmin = selectedMember && evaluateGuildMemberPermissions({ guildId: request.guildId, member: selectedMember, roles }).administrator
      if (roleAdmin || memberAdmin || target.kind === "member" && target.userId === guild.owner_id) throw new ChannelCreationStateError("Restricted VIEW audience cannot use ownership or administrator bypass as an audience grant")
    }
    const survivorOverwrites = channels.filter(channel => Object.values(CHANNEL_TYPE_BY_KIND).includes(channel.type)).map(channel => {
      if (!Object.hasOwn(channel, "permission_overwrites")) throw new ChannelCreationStateError("Visible survivor overwrite evidence is incomplete")
      return { id: channel.id, overwrites: canonicalInitialChannelOverwriteRows(channel.permission_overwrites) }
    }).sort((left, right) => left.id.localeCompare(right.id))
    return frozenInitialPositionValue({ compilation, members, parentPrincipalImpacts, principalImpacts, survivorOverwrites })
  }

  #overwriteEvidence(request: NormalizedChannelCreationRequest, state: ChannelCreationState): InitialChannelOverwriteEvidence {
    const c = state.initialOverwrites!.compilation
    return {
      mode: request.initialOverwrites!.mode, base: request.initialOverwrites!.base,
      parentReplacementAcknowledged: c.parentReplacementAcknowledged, overwrites: c.overwrites,
      parentOverwrites: c.parentOverwrites, diffs: c.diffs, discardedParentOverwrites: c.discardedParentOverwrites, inheritedPositiveOverwrites: c.inheritedPositiveOverwrites,
      outgoingPermissionNames: c.outgoingPermissionNames, parentSyncExpected: c.parentSyncExpected,
      memberViewDenialIds: c.memberViewDenialIds, residualViewGrantRemovals: c.residualViewGrantRemovals,
      botAccessPreserved: true, outgoingGuildPermissionSubset: true, topologyCoverage: "complete",
      permissionCoverage: "new-channel-parent-and-modeled-visible-survivors", humanAudienceComplete: false,
      ownerId: state.guild.owner_id!, administratorRoleIds: state.roles.filter(role => (BigInt(role.permissions) & DISCORD_PERMISSIONS.ADMINISTRATOR) !== 0n).map(role => role.id),
      parentPrincipalImpacts: state.initialOverwrites!.parentPrincipalImpacts,
      principalImpacts: state.initialOverwrites!.principalImpacts,
      evidenceDigest: reviewedPlanDigest(this.#planKey, { domain: "guildcontrol-initial-overwrites-evidence.v1", state: state.initialOverwrites, identity: state.positionIdentity, guild: state.guild, roles: state.roles, bot: state.botMember }),
    }
  }

  #overwriteAuthority(state: ChannelCreationState): unknown {
    return { identity: state.positionIdentity, guild: state.guild, member: state.botMember, roles: state.roles, parent: state.parent, compilation: state.initialOverwrites!.compilation, members: state.initialOverwrites!.members, impacts: state.initialOverwrites!.principalImpacts, parentImpacts: state.initialOverwrites!.parentPrincipalImpacts }
  }

  async #planNormalized(
    botId: string,
    request: NormalizedChannelCreationRequest,
    authority: ChannelCreationAuthority,
    options: RequestOptions,
    reserved?: ReservedForumCreationProof,
    observeOwnership?: (owned: boolean) => void,
  ): Promise<ChannelCreationPlan> {
    const state = await this.#state(botId, request, authority, options, reserved, observeOwnership)
    const action = state.exactChannel ? "none" : "create"
    const digest = reviewedPlanDigest(this.#planKey, {
      action,
      ...(state.initialPosition ? { initialPosition: state.initialPosition, positionIdentity: state.positionIdentity, positionAuthority: { guild: state.guild, member: state.botMember, roles: state.roles } } : {}),
      ...(state.initialOverwrites ? { initialOverwrites: state.initialOverwrites } : {}),
      botId,
      botMember: {
        roles: [...state.botMember.roles].sort(),
        userId: state.botMember.user?.id ?? null,
      },
      botPermissions: state.botPermissions.effectivePermissions,
      candidates: candidateSnapshot(state.candidates, !!request.forumSettings),
      forumEmojiEvidence: state.forumEmojiEvidence,
      guild: {
        features: state.guild.features ? [...state.guild.features].sort() : null,
        id: state.guild.id,
        name: state.guild.name,
        ownerId: state.guild.owner_id,
      },
      parent: state.parent
        ? {
            id: state.parent.id,
            name: state.parent.name ?? null,
            overwrites: overwriteSnapshot(state.parent),
            type: state.parent.type,
          }
        : null,
      parentChildren: state.parentChildren,
      parentPermissions: state.parentPermissions?.effectivePermissions ?? null,
      request,
      roles: relevantRoleSnapshot(state.roles, state.botPermissions.appliedRoleIds),
      visibleGuildChannelCount: state.channels.length,
      voiceSettingsEvidence: state.voiceSettingsEvidence,
    })
    const existingChannel = state.exactChannel
      ? strictCreationSelected(request) ? this.#positionObserved(state.exactChannel, request, undefined, state.initialOverwrites?.compilation) : observedChannel(state.exactChannel, !!request.forumSettings, false)
      : null
    const plan: ChannelCreationPlan = {
      action,
      auditReason: request.auditReason,
      createdAt: this.#clock().toISOString(),
      digest,
      existingChannel,
      guild: {
        ...(state.guild.features ? { features: [...state.guild.features].sort() } : {}),
        id: state.guild.id,
        name: state.guild.name,
        ownerId: state.guild.owner_id as string,
      },
      operationKeyHash: request.operationKeyHash,
      parent: state.parent
        ? {
            id: state.parent.id,
            name: state.parent.name as string,
            visibleChildren: state.parentChildren.length,
            ...(state.initialPosition ? { completeChildren: state.initialPosition.layout.channels.filter(channel => channel.parentChannelId === state.parent!.id).length } : {}),
          }
        : null,
      permission: {
        botAdministrator: state.botPermissions.administrator,
        guildManageChannels: hasGuildPermission(
          state.botPermissions,
          "MANAGE_CHANNELS",
        ),
        guildViewChannel: hasGuildPermission(state.botPermissions, "VIEW_CHANNEL"),
        parentManageChannels: parentPermission(
          state.parentPermissions,
          "MANAGE_CHANNELS",
        ),
        parentViewChannel: parentPermission(state.parentPermissions, "VIEW_CHANNEL"),
      },
      schemaVersion: SCHEMA_VERSION,
      status: action === "create" ? "planned" : "already-current",
      ...(state.voiceSettingsEvidence ? { voiceSettingsEvidence: state.voiceSettingsEvidence } : {}),
      ...(state.forumEmojiEvidence ? { forumEmojiEvidence: state.forumEmojiEvidence } : {}),
      ...(state.initialPosition && request.position !== undefined ? { initialPositionEvidence: initialPositionEvidenceView(state.initialPosition, request.position!, this.#planKey) } : {}),
      ...(state.initialOverwrites ? { initialOverwriteEvidence: this.#overwriteEvidence(request, state) } : {}),
      target: {
        ...(request.voiceSettings ? { voiceSettings: request.voiceSettings } : {}),
        ...(request.forumSettings ? { forumSettings: request.forumSettings } : {}),
        defaultAutoArchiveDuration: request.defaultAutoArchiveDuration,
        kind: request.kind,
        name: request.name,
        nsfw: request.nsfw,
        parentId: request.parentId,
        ...(request.position === undefined ? {} : { position: request.position }),
        ...(request.initialOverwrites ? { initialOverwrites: request.initialOverwrites } : {}),
        rateLimitPerUser: request.rateLimitPerUser,
        topic: request.topic,
        type: CHANNEL_TYPE_BY_KIND[request.kind],
      },
      visibleInventory: {
        guildChannels: state.channels.length,
        guildLimit: DISCORD_LIMITS.guildChannels,
        parentChildren: state.parent ? state.parentChildren.length : null,
        parentLimit: state.parent ? DISCORD_LIMITS.categoryChannels : null,
      },
      warnings: [
        ...(request.position !== undefined ? ["The requested value is an exact raw sorting position, not a visual rank or insertion index", "Every existing raw topology entry must remain unchanged; provider renumbering leaves an uncertain one-shot outcome"] : []),
        ...(state.botPermissions.administrator
          ? ["Discord connector bot has ADMINISTRATOR; replace it with narrowly scoped MANAGE_CHANNELS and VIEW_CHANNEL permissions"]
          : []),
        "Discord guild channel listings can omit channels the bot cannot view; inventory and collision evidence is visibility-bounded",
        "Same-target serialization is process-local; do not run multiple connector processes with overlapping channel-creation scope",
        "The operation key is one-shot and cannot be retried after reservation, including after an uncertain outcome",
        ...(request.initialOverwrites ? ["The complete reviewed overwrite set is sent with the one create request; no create-then-permission repair occurs", "Provider atomic visibility, empty-array category defaults and normalization are unverified; exact output disagreement remains uncertain", "Owner/administrator bypass, connected-voice and category-child visibility, future role memberships and later policy changes limit human audience claims"] : ["This workflow never edits permission overwrites and never deletes or rolls back a channel"]),
        ...(request.forumSettings && request.kind === "media" ? ["Initial media settings are documented in developer prose; universal media creation eligibility is unverified and the retained OpenAPI omits type 16"] : []),
        ...(request.forumSettings?.requireTag ? ["Requiring an initial unmoderated tag is conservative local posting policy"] : []),
      ],
    }
    if (state.initialPosition) this.#positionPlans.set(plan, state.initialPosition)
    if (state.initialOverwrites) this.#overwritePlans.set(plan, frozenInitialPositionValue(state))
    return plan
  }

  async plan(
    botId: string,
    request: ChannelCreationRequest,
    options: RequestOptions = {},
  ): Promise<ChannelCreationPlan> {
    const normalized = normalizeChannelCreationRequest(request)
    const captured = normalized.initialOverwrites ? captureInitialChannelOverwriteRequestOptions(options) : normalized.position === undefined ? options : capturePositionOptions(options)
    if (!strictCreationSelected(normalized)) return this.#planNormalized(botId, normalized, "direct", captured)
    try { return await this.#planNormalized(botId, frozenInitialPositionValue(normalized), "direct", captured) } catch (error) {
      if (error && typeof error === "object" && !utilTypes.isProxy(error) && Object.getPrototypeOf(error) === ChannelCreationOperationConflictError.prototype) throw new ChannelCreationOperationConflictError({ status: "spent-operation" })
      throw new ChannelCreationStateError(normalized.initialOverwrites ? "Discord initial channel permission review is unavailable" : "Discord initial channel position review is unavailable")
    }
  }

  async planForGuildScaffold(
    authority: GuildScaffoldAuthority,
    botId: string,
    request: GuildScaffoldChannelCreationRequest,
    options: RequestOptions = {},
  ): Promise<ChannelCreationPlan> {
    assertGuildScaffoldAuthority(authority)
    if (Object.hasOwn(request, "initialOverwrites")) throw new RangeError("Guild scaffold creation cannot use initial overwrites")
    if (Object.hasOwn(request, "position")) throw new RangeError("Guild scaffold creation cannot use initial position")
    if (Object.hasOwn(request, "forumSettings")) throw new RangeError("Guild scaffold creation cannot use forum settings")
    assertScaffoldCreationKind(request.kind)
    return this.#planNormalized(
      botId,
      normalizeChannelCreationRequest(request),
      "guild-scaffold",
      options,
    )
  }

  async execute(
    botId: string,
    request: ChannelCreationRequest,
    expectedDigest: string,
    options: RequestOptions = {},
  ): Promise<ChannelCreationResult> {
    const normalized = normalizeChannelCreationRequest(request)
    const captured = normalized.initialOverwrites ? captureInitialChannelOverwriteRequestOptions(options) : normalized.position === undefined ? options : capturePositionOptions(options)
    if (typeof expectedDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) {
      throw new RangeError("Discord channel creation plan digest is invalid")
    }
    return withTargetLock(
      targetLockKey(normalized),
      () => strictCreationSelected(normalized) ? this.#executePositioned(botId, frozenInitialPositionValue(normalized), expectedDigest, captured) : this.#executeNormalized(
        botId,
        normalized,
        expectedDigest,
        "direct",
        captured,
      ),
      () => new ChannelCreationExecutionError(
        "Discord channel creation was blocked because a concurrent creation at the same logical target ended with an uncertain outcome",
        {
          guildId: normalized.guildId,
          operationKeyHash: normalized.operationKeyHash,
          planDigest: expectedDigest,
          schemaVersion: SCHEMA_VERSION,
          status: "blocked-prior-uncertain",
        },
      ),
    )
  }

  async executeForGuildScaffold(
    authority: GuildScaffoldAuthority,
    botId: string,
    request: GuildScaffoldChannelCreationRequest,
    expectedDigest: string,
    options: RequestOptions = {},
  ): Promise<ChannelCreationResult> {
    assertGuildScaffoldAuthority(authority)
    if (Object.hasOwn(request, "initialOverwrites")) throw new RangeError("Guild scaffold creation cannot use initial overwrites")
    if (Object.hasOwn(request, "position")) throw new RangeError("Guild scaffold creation cannot use initial position")
    if (Object.hasOwn(request, "forumSettings")) throw new RangeError("Guild scaffold creation cannot use forum settings")
    assertScaffoldCreationKind(request.kind)
    const normalized = normalizeChannelCreationRequest(request)
    if (typeof expectedDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) {
      throw new RangeError("Discord channel creation plan digest is invalid")
    }
    return withTargetLock(
      targetLockKey(normalized),
      () => this.#executeNormalized(
        botId,
        normalized,
        expectedDigest,
        "guild-scaffold",
        options,
      ),
      () => new ChannelCreationExecutionError(
        "Discord scaffold channel creation was blocked because a concurrent creation at the same logical target ended with an uncertain outcome",
        {
          guildId: normalized.guildId,
          operationKeyHash: normalized.operationKeyHash,
          planDigest: expectedDigest,
          schemaVersion: SCHEMA_VERSION,
          status: "blocked-prior-uncertain",
        },
      ),
    )
  }

  #positionObserved(channel: DiscordChannel, request: NormalizedChannelCreationRequest, expectedId?: string, compilation?: InitialChannelOverwriteCompilation): ObservedCreatedChannel {
    const captured = captureInitialPositionValue(channel)
    assertCreatedStructure(captured, request, expectedId)
    const submitted = createInput(request) as unknown as Record<string, unknown>
    const fields: Record<string, string> = { defaultAutoArchiveDuration: "default_auto_archive_duration", nsfw: "nsfw", rateLimitPerUser: "rate_limit_per_user", topic: "topic" }
    for (const [input, output] of Object.entries(fields)) {
      if (Object.hasOwn(submitted, input) && (!Object.hasOwn(captured, output) || (captured as unknown as Record<string, unknown>)[output] !== submitted[input])) throw new ChannelCreationResponseIdentityError("Initial position response lacks submitted field evidence")
    }
    if (request.initialOverwrites && (!compilation || !Object.hasOwn(captured, "permission_overwrites") || !initialChannelOverwriteRowsEqual(canonicalInitialChannelOverwriteRows(captured.permission_overwrites), compilation.permissionOverwrites))) throw new ChannelCreationResponseIdentityError("Initial overwrite response does not match the complete reviewed set")
    const observed = { ...observedChannel(captured, !!request.forumSettings, true), ...(compilation ? { initialOverwrites: compilation.overwrites } : {}) }
    if (!observedMatchesRequest(observed, request)) throw new ChannelCreationResponseIdentityError("Initial position response does not match the reviewed request")
    return observed
  }

  async #executePositioned(botId: string, normalized: NormalizedChannelCreationRequest, expectedDigest: string, options: RequestOptions): Promise<ChannelCreationResult> {
    let plan: ChannelCreationPlan
    try { plan = await this.#planNormalized(botId, normalized, "direct", options) } catch { throw new ChannelCreationPlanChangedError(expectedDigest, STATE_UNAVAILABLE) }
    if (plan.digest !== expectedDigest) throw new ChannelCreationPlanChangedError(expectedDigest, plan.digest)
    if (plan.action === "none" && plan.existingChannel) return { activityId: null, channelId: plan.existingChannel.id, guildId: normalized.guildId, observed: plan.existingChannel, operationKeyHash: normalized.operationKeyHash, planDigest: plan.digest, schemaVersion: SCHEMA_VERSION, status: "already-current" }
    const activityId = this.#randomId()
    const pending = frozenInitialPositionValue(operationReceipt({ activityId, plan, request: normalized, status: "pending", timestamp: this.#clock().toISOString() }))
    let channelId: string | null = null
    let observed: ObservedCreatedChannel | null = null
    let mutationStarted = false
    let mutationReturned = false
    let auditPending = false
    let reservationOwned = false
    const observeOwnership = (owned: boolean) => { reservationOwned = owned }
    let watch: InitialChannelPositionWatch | undefined
    const apiFailure = (error: unknown): { status: number; code: number | "unknown" } | null => {
      if (!error || typeof error !== "object" || utilTypes.isProxy(error) || Object.getPrototypeOf(error) !== DiscordApiError.prototype) return null
      const status = Object.getOwnPropertyDescriptor(error, "status")
      const code = Object.getOwnPropertyDescriptor(error, "code")
      if (!status || !("value" in status) || !Number.isSafeInteger(status.value) || status.value < 100 || status.value > 599) return null
      return { status: status.value as number, code: code && "value" in code && typeof code.value === "number" && Number.isSafeInteger(code.value) && code.value >= 0 ? code.value : "unknown" }
    }
    const safeCode = (error: unknown): string => {
      const api = apiFailure(error)
      return api ? `DiscordApiError.${api.status}.${api.code}` : normalized.initialOverwrites ? "InitialChannelOverwriteVerificationError" : "InitialChannelPositionVerificationError"
    }
    try {
      const reservation = captureInitialPositionValue(await this.#operationStore.reserve(captureInitialPositionValue(pending)))
      if (!reservation || Reflect.ownKeys(reservation).length !== 2 || !Object.hasOwn(reservation, "created") || !Object.hasOwn(reservation, "receipt")
        || reservation.created !== true || !isDeepStrictEqual(reservation.receipt, pending)) throw new ChannelCreationStateError("Initial position reservation lacks exact proof")
      reservationOwned = true
      await this.#activityStore.append(activityEntry({ activityId, plan, request: normalized, status: "pending", timestamp: this.#clock().toISOString() }))
      auditPending = true
      const reserved: ReservedForumCreationProof = frozenInitialPositionValue({ receipt: pending, botId, requestDigest: this.#forumRequestDigest(botId, normalized) })
      reservationOwned = false
      const fresh = await this.#planNormalized(botId, normalized, "direct", options, reserved, observeOwnership)
      if (fresh.digest !== expectedDigest || fresh.action !== "create") throw new ChannelCreationPlanChangedError(expectedDigest, fresh.digest)
      const baseline = this.#positionPlans.get(fresh)
      if (!baseline) throw new ChannelCreationStateError("Initial position baseline is unavailable")
      const overwriteState = normalized.initialOverwrites ? this.#overwritePlans.get(fresh) : undefined
      if (normalized.initialOverwrites && !overwriteState?.initialOverwrites) throw new ChannelCreationStateError("Initial overwrite review state is unavailable")
      const compilation = overwriteState?.initialOverwrites?.compilation
      const mutation = normalized.initialOverwrites ? this.#client.createGuildChannelWithInitialOverwrites : this.#client.createGuildChannel
      const input = { ...createInput(normalized), ...(compilation ? { permissionOverwrites: compilation.permissionOverwrites } : {}) }
      watch = new InitialChannelPositionWatch(this.#layoutSource!, baseline.layout, { parentId: normalized.parentId, type: CHANNEL_TYPE_BY_KIND[normalized.kind], ...(normalized.position === undefined ? { allowUnspecifiedPosition: true } : { position: normalized.position }) }, this.#verificationTimeoutMs)
      watch.arm()
      reservationOwned = false
      const stored = await this.#positionRead(() => this.#operationStore.get("channel-creation", normalized.operationKeyHash))
      const proof = (receipt: unknown) => reviewedPlanDigest(this.#planKey, { domain: "guildcontrol-initial-channel-position-final-proof.v1", applicationId: this.#expectedApplicationId, botId, request: normalized, plan: fresh, receipt })
      if (!isDeepStrictEqual(stored, pending) || proof(stored) !== proof(pending)) throw new ChannelCreationStateError("Initial position reservation changed before dispatch")
      reservationOwned = true
      watch.assertBeforeDispatch()
      assertInitialPositionNotAborted(options.signal)
      mutationStarted = true
      const created = await Reflect.apply(mutation!, this.#client, [normalized.guildId, input, normalized.auditReason, options]).then((value: DiscordChannel) => {
        mutationReturned = true
        if (value && typeof value === "object" && !utilTypes.isProxy(value)) {
          const id = Object.getOwnPropertyDescriptor(value, "id")
          if (id && "value" in id) { try { canonicalInitialPositionId(id.value); channelId = id.value } catch {} }
        }
        return captureInitialPositionValue(value)
      })
      const response = this.#positionObserved(created, normalized, undefined, compilation)
      channelId = response.id
      if (normalized.initialOverwrites && baseline.layout.channels.some(channel => channel.channelId === response.id)) throw new ChannelCreationResponseIdentityError("Initial overwrite response reuses a reviewed baseline channel ID")
      watch.expect(response.id, response.position)
      const readback = await this.#positionRead(() => this.#client.getCreatedGuildChannel!(response.id, options), options)
      observed = this.#positionObserved(readback, normalized, response.id, compilation)
      if (!isDeepStrictEqual(observed, response)) throw new ChannelCreationResponseIdentityError("Initial position response and exact readback differ")
      await watch.wait(options.signal)
      if (normalized.initialOverwrites) reservationOwned = false
      const finalState = normalized.initialOverwrites ? await this.#state(botId, normalized, "direct", options, reserved, observeOwnership) : undefined
      if (finalState && (!isDeepStrictEqual(this.#overwriteAuthority(finalState), this.#overwriteAuthority(overwriteState!)) || !isDeepStrictEqual(finalState.initialOverwrites!.survivorOverwrites.filter(row => row.id !== response.id), overwriteState!.initialOverwrites!.survivorOverwrites))) throw new ChannelCreationStateError("Initial overwrite authority or visible survivor policy changed")
      const final = await collectInitialPositionEvidence(normalized.guildId, this.#layoutSource!, () => this.#positionRead(() => this.#client.getGuildChannelCreationInventory!(normalized.guildId, options), options))
      if (overwriteState) {
        const survivors = final.channels.filter(channel => channel.id !== response.id && Object.values(CHANNEL_TYPE_BY_KIND).includes(channel.type)).map(channel => ({ id: channel.id, overwrites: canonicalInitialChannelOverwriteRows(channel.permission_overwrites) })).sort((a, b) => a.id.localeCompare(b.id))
        if (!isDeepStrictEqual(survivors, overwriteState.initialOverwrites!.survivorOverwrites)) throw new ChannelCreationStateError("Final visible survivor policy changed")
      }
      const finalChannel = final.channels.find(channel => channel.id === response.id)
      if (!finalChannel || !isDeepStrictEqual(this.#positionObserved(finalChannel, normalized, response.id, compilation), observed)) throw new ChannelCreationResponseIdentityError("Initial position final inventory does not match exact readback")
      watch.assertPost(final.layout)
      assertInitialPositionNotAborted(options.signal)
      watch.close()
    } catch (error) {
      if (normalized.initialOverwrites && error && typeof error === "object" && !utilTypes.isProxy(error) && Object.getPrototypeOf(error) === InitialChannelOverwriteResponseError.prototype) {
        const known = Object.getOwnPropertyDescriptor(error, "channelId")
        if (known && "value" in known) { try { canonicalInitialPositionId(known.value); channelId = known.value } catch {} }
        mutationReturned = true
      }
      const api = apiFailure(error)
      const refused = !mutationReturned && api !== null && api.status >= 400 && api.status < 500 && api.status !== 408 && api.status !== 429
      const status = !mutationStarted || refused ? "failed" : "uncertain"
      const errorCode = safeCode(error)
      if (!reservationOwned) {
        const unconfirmedStatus = mutationStarted ? "uncertain" : "failed"
        let activityRecordError: string | null = null
        if (auditPending) {
          try { await this.#activityStore.append(activityEntry({ activityId, channelId, error: errorCode, plan, request: normalized, status: unconfirmedStatus, timestamp: this.#clock().toISOString() })) } catch { activityRecordError = "ActivityRecordError" }
        }
        throw new ChannelCreationExecutionError(normalized.initialOverwrites ? "Initial permission reservation could not be proven" : "Initial position reservation could not be proven", { activityId, activityRecordError, channelId, error: errorCode, guildId: normalized.guildId, operationKeyHash: normalized.operationKeyHash, operationRecordError: "ReservationOwnershipUnconfirmed", planDigest: plan.digest, schemaVersion: SCHEMA_VERSION, status: unconfirmedStatus })
      }
      let operationRecordError: string | null = null
      let activityRecordError: string | null = null
      try { await this.#operationStore.finish(operationReceipt({ activityId, channelId, error: errorCode, plan, request: normalized, status, timestamp: this.#clock().toISOString() })) } catch { operationRecordError = "OperationRecordError" }
      try { await this.#activityStore.append(activityEntry({ activityId, channelId, error: errorCode, plan, request: normalized, status, timestamp: this.#clock().toISOString() })) } catch { activityRecordError = "ActivityRecordError" }
      throw new ChannelCreationExecutionError(normalized.initialOverwrites ? "Initial channel permission creation did not complete with a verified successful outcome" : "Initial channel position creation did not complete with a verified successful outcome", { activityId, activityRecordError, channelId, error: errorCode, guildId: normalized.guildId, operationKeyHash: normalized.operationKeyHash, operationRecordError, planDigest: plan.digest, schemaVersion: SCHEMA_VERSION, status: !auditPending && !mutationStarted ? "blocked-audit-failed" : status })
    } finally { try { watch?.close() } catch {} }
    const result: ChannelCreationResult = { activityId, channelId: observed!.id, guildId: normalized.guildId, observed: observed!, operationKeyHash: normalized.operationKeyHash, planDigest: plan.digest, responseMatched: true, readbackMatched: true, schemaVersion: SCHEMA_VERSION, status: "completed" }
    try { await this.#operationStore.finish(operationReceipt({ activityId, channelId: observed!.id, plan, request: normalized, status: "completed", timestamp: this.#clock().toISOString(), verification: "match" })) } catch {
      throw new ChannelCreationExecutionError(normalized.initialOverwrites ? "Initial channel permission creation completed but its operation record failed" : "Initial channel position creation completed but its operation record failed", { ...result, operationRecordError: "OperationRecordError", status: "completed-operation-record-failed" })
    }
    try { await this.#activityStore.append(activityEntry({ activityId, channelId: observed!.id, plan, request: normalized, status: "completed", timestamp: this.#clock().toISOString(), verification: "match" })) } catch {
      throw new ChannelCreationExecutionError(normalized.initialOverwrites ? "Initial channel permission creation completed but its activity record failed" : "Initial channel position creation completed but its activity record failed", { ...result, activityRecordError: "ActivityRecordError", status: "completed-audit-failed" })
    }
    return result
  }

  async #executeNormalized(
    botId: string,
    normalized: NormalizedChannelCreationRequest,
    expectedDigest: string,
    authority: ChannelCreationAuthority,
    options: RequestOptions,
  ): Promise<ChannelCreationResult> {
    let plan: ChannelCreationPlan
    try {
      plan = await this.#planNormalized(botId, normalized, authority, options)
    } catch (error) {
      if (
        error instanceof ChannelCreationStateError
        || error instanceof ChannelCreationResponseIdentityError
        || error instanceof ChannelForumCreationEvidenceError
        || (error instanceof DiscordApiError && error.status === 404)
      ) {
        throw new ChannelCreationPlanChangedError(expectedDigest, STATE_UNAVAILABLE)
      }
      throw error
    }
    if (plan.digest !== expectedDigest) {
      throw new ChannelCreationPlanChangedError(expectedDigest, plan.digest)
    }
    if (plan.action === "none" && plan.existingChannel) {
      return {
        activityId: null,
        channelId: plan.existingChannel.id,
        guildId: normalized.guildId,
        observed: plan.existingChannel,
        operationKeyHash: normalized.operationKeyHash,
        planDigest: plan.digest,
        schemaVersion: SCHEMA_VERSION,
        status: "already-current",
      }
    }

    const activityId = this.#randomId()
    const pendingReceipt = operationReceipt({
      activityId,
      plan,
      request: normalized,
      status: "pending",
      timestamp: this.#clock().toISOString(),
    })
    const reserved: ReservedForumCreationProof = Object.freeze({
      receipt: Object.freeze({ ...pendingReceipt }), botId,
      requestDigest: this.#forumRequestDigest(botId, normalized),
    })
    const reservation = await this.#operationStore.reserve(pendingReceipt)
    if (!reservation.created) {
      throw new ChannelCreationOperationConflictError(receiptView(reservation.receipt))
    }

    try {
      await this.#activityStore.append(activityEntry({
        activityId,
        plan,
        request: normalized,
        status: "pending",
        timestamp: this.#clock().toISOString(),
      }))
    } catch (error) {
      let operationRecordError: string | null = null
      try {
        await this.#operationStore.finish(operationReceipt({
          activityId,
          error: safeErrorCode(error),
          plan,
          request: normalized,
          status: "failed",
          timestamp: this.#clock().toISOString(),
        }))
      } catch (receiptError) {
        operationRecordError = safeErrorCode(receiptError)
      }
      throw new ChannelCreationExecutionError(
        "Discord channel creation was blocked because pending activity could not be recorded",
        {
          activityId,
          channelId: null,
          error: safeErrorCode(error),
          guildId: normalized.guildId,
          operationKeyHash: normalized.operationKeyHash,
          operationRecordError,
          planDigest: plan.digest,
          schemaVersion: SCHEMA_VERSION,
          status: "blocked-audit-failed",
        },
        { cause: error },
      )
    }

    let channelId: string | null = null
    let observed: ObservedCreatedChannel | null = null
    let responseMatched = false
    let mutationStarted = false
    let mutationReturned = false
    try {
      if (normalized.forumSettings) {
        const fresh = await this.#planNormalized(botId, normalized, authority, options, reserved)
        if (fresh.digest !== expectedDigest || fresh.action !== "create") throw new ChannelCreationPlanChangedError(expectedDigest, fresh.digest)
        if (!pendingForumReceiptMatches(await this.#operationStore.get("channel-creation", normalized.operationKeyHash), reserved.receipt)) {
          throw new ChannelCreationStateError("Initial forum creation reservation changed during final review")
        }
        options.signal?.throwIfAborted()
      }
      mutationStarted = true
      const created = await this.#client.createGuildChannel(
        normalized.guildId,
        createInput(normalized),
        normalized.auditReason,
        options,
      )
      mutationReturned = true
      if (normalized.forumSettings) {
        assertCreatedStructure(created, normalized)
        channelId = created.id
      } else {
        if (created && typeof created.id === "string" && DISCORD_SNOWFLAKE_PATTERN.test(created.id)) channelId = created.id
        assertCreatedStructure(created, normalized)
      }
      const responseObserved = observedChannel(created, !!normalized.forumSettings)
      responseMatched = observedMatchesRequest(responseObserved, normalized)
      if (normalized.forumSettings && !responseMatched) throw new ChannelCreationResponseIdentityError("Initial forum creation response did not match reviewed settings")
      const readback = normalized.forumSettings && this.#client.getCreatedForumChannel
        ? await this.#client.getCreatedForumChannel(created.id, options)
        : await this.#client.getChannel(created.id, options)
      assertCreatedStructure(readback, normalized, created.id)
      observed = observedChannel(readback, !!normalized.forumSettings)
      if (normalized.forumSettings && (!observedMatchesRequest(observed, normalized)
        || JSON.stringify(observed.forumSettings) !== JSON.stringify(responseObserved.forumSettings))) {
        throw new ChannelCreationResponseIdentityError("Initial forum settings response and independent readback did not agree")
      }
    } catch (error) {
      const knownRefusal = channelId === null
        && error instanceof DiscordApiError
        && error.status >= 400
        && error.status < 500
      const status = normalized.forumSettings
        ? !mutationStarted || !mutationReturned && knownRefusal && error.status !== 408 && error.status !== 429 ? "failed" : "uncertain"
        : knownRefusal ? "failed" : "uncertain"
      const errorCode = safeErrorCode(error)
      let operationRecordError: string | null = null
      try {
        await this.#operationStore.finish(operationReceipt({
          activityId,
          channelId,
          error: errorCode,
          plan,
          request: normalized,
          status,
          timestamp: this.#clock().toISOString(),
        }))
      } catch (receiptError) {
        operationRecordError = safeErrorCode(receiptError)
      }
      let activityRecordError: string | null = null
      try {
        await this.#activityStore.append(activityEntry({
          activityId,
          channelId,
          error: errorCode,
          plan,
          request: normalized,
          status,
          timestamp: this.#clock().toISOString(),
        }))
      } catch (activityError) {
        activityRecordError = safeErrorCode(activityError)
      }
      throw new ChannelCreationExecutionError(
        "Discord channel creation did not complete with a verified successful outcome",
        {
          activityId,
          activityRecordError,
          channelId,
          error: errorCode,
          guildId: normalized.guildId,
          operationKeyHash: normalized.operationKeyHash,
          operationRecordError,
          planDigest: plan.digest,
          retryAfterMs: error instanceof DiscordApiError
            ? error.retryAfterMs ?? null
            : null,
          schemaVersion: SCHEMA_VERSION,
          status,
        },
        { cause: error },
      )
    }

    const readbackMatched = observedMatchesRequest(observed, normalized)
    const verification = responseMatched && readbackMatched ? "match" : "drift"
    const status = verification === "match" ? "completed" : "completed-with-drift"
    const result: ChannelCreationResult = {
      activityId,
      channelId: observed.id,
      guildId: normalized.guildId,
      observed,
      operationKeyHash: normalized.operationKeyHash,
      planDigest: plan.digest,
      responseMatched,
      readbackMatched,
      schemaVersion: SCHEMA_VERSION,
      status,
    }
    try {
      await this.#operationStore.finish(operationReceipt({
        activityId,
        channelId: observed.id,
        plan,
        request: normalized,
        status: "completed",
        timestamp: this.#clock().toISOString(),
        verification,
      }))
    } catch (error) {
      let activityRecordError: string | null = null
      try {
        await this.#activityStore.append(activityEntry({
          activityId,
          channelId: observed.id,
          error: safeErrorCode(error),
          plan,
          request: normalized,
          status,
          timestamp: this.#clock().toISOString(),
          verification,
        }))
      } catch (activityError) {
        activityRecordError = safeErrorCode(activityError)
      }
      throw new ChannelCreationExecutionError(
        "Discord channel creation completed but the operation receipt failed",
        {
          ...result,
          activityRecordError,
          operationRecordError: safeErrorCode(error),
          status: "completed-operation-record-failed",
        },
        { cause: error },
      )
    }
    try {
      await this.#activityStore.append(activityEntry({
        activityId,
        channelId: observed.id,
        plan,
        request: normalized,
        status,
        timestamp: this.#clock().toISOString(),
        verification,
      }))
    } catch (error) {
      throw new ChannelCreationExecutionError(
        "Discord channel creation completed but the final activity record failed",
        {
          ...result,
          activityRecordError: safeErrorCode(error),
          status: "completed-audit-failed",
        },
        { cause: error },
      )
    }
    return result
  }
}
