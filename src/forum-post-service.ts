import { randomUUID } from "node:crypto"
import { basename, isAbsolute, resolve } from "node:path"

import {
  AttachmentFileError,
  readForumPostAttachmentFileSnapshot,
  type AttachmentFileReview,
  type AttachmentFileSnapshot,
} from "./attachment-file.js"

import type {
  ActivityStore,
  ForumPostActivity,
  ForumPostActivityStatus,
} from "./activity-log.js"
import {
  CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS,
  CONNECTOR_LIMITS,
  DISCORD_CHANNEL_FLAGS,
  DISCORD_CHANNEL_TYPES,
  DISCORD_LIMITS,
  DISCORD_MESSAGE_FLAGS,
  DISCORD_SNOWFLAKE_MAX,
  DISCORD_SNOWFLAKE_PATTERN,
  SCHEMA_VERSION,
} from "./constants.js"
import {
  encodeDiscordAuditReason,
  type CreateForumPostInput,
  type DiscordClient,
} from "./discord-client.js"
import {
  DiscordApiError,
  ForumPostEvidenceError,
  ForumPostExecutionError,
  ForumPostOperationConflictError,
  ForumPostPlanChangedError,
} from "./errors.js"
import { EMBED_LAYOUT_LIMITS } from "./embed-layout.js"
import { InteractionLimiter } from "./interaction-limiter.js"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"
import {
  assertDiscordMessageContent,
  canonicalDiscordNotificationUserIds,
  discordAllowedMentions,
  discordReviewedNotificationAuthorization,
  type DiscordNotificationAuthorization,
} from "./message-safety.js"
import { discordMessageUrl } from "./normalize.js"
import {
  type OperationReceipt,
  type OperationStore,
  operationKeyHash,
} from "./operation-store.js"
import {
  DISCORD_PERMISSIONS,
  evaluateBotChannelPermissions,
  type BotChannelPermissionResult,
  type DiscordPermissionName,
} from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import {
  createReviewedPlanKey,
  REVIEWED_PLAN_DIGEST_PATTERN,
  reviewedPlanDigest,
} from "./reviewed-plan.js"
import type {
  DiscordChannel,
  DiscordCreatedForumPost,
  DiscordForumTag,
  DiscordGuild,
  DiscordGuildMember,
  DiscordMessage,
  DiscordPermissionOverwrite,
  DiscordRole,
  RequestOptions,
} from "./types.js"

const STATE_UNAVAILABLE = "forum-post-state-unavailable"
const PENDING_REQUEST_DOMAIN = "guildcontrol-forum-post-pending-request.v1"
const REQUEST_KEYS = new Set([
  "appliedTagIds", "auditReason", "autoArchiveDuration", "channelId", "content",
  "files", "name", "notifyUserIds", "operationKey", "rateLimitPerUser",
])
const FILE_KEYS = new Set(["filePath", "filename", "description"])
const FILENAME_CONTROL_OR_SEPARATOR_PATTERN = /[\\/\u0000-\u001F\u007F]/u
const DESCRIPTION_CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u
const TAG_KEYS = new Set(["id", "name", "moderated", "emoji_id", "emoji_name"])
const OVERWRITE_KEYS = new Set(["id", "type", "allow", "deny"])
const UNREQUESTED_STARTER_FIELDS = Object.freeze([
  "application_id", "interaction", "interaction_metadata", "message_reference", "poll",
])
const EMPTY_STARTER_ARRAY_FIELDS = Object.freeze(["message_snapshots", "sticker_items", "stickers"])
const NAME_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const TAG_NAME_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const REQUIRED_PERMISSIONS = [
  "VIEW_CHANNEL",
  "READ_MESSAGE_HISTORY",
  "SEND_MESSAGES",
] as const satisfies readonly DiscordPermissionName[]
const FORUM_POST_TARGET_LOCKS = new Map<string, Promise<"settled" | "uncertain">>()

export interface ForumPostRequest {
  appliedTagIds?: readonly string[]
  auditReason: string
  autoArchiveDuration?: number
  channelId: string
  content?: string
  files?: readonly ForumPostLocalFileInput[]
  name: string
  notifyUserIds?: readonly string[]
  operationKey: string
  rateLimitPerUser?: number
}

export interface ForumPostLocalFileInput {
  description?: string | undefined
  filename?: string | undefined
  filePath: string
}

export interface NormalizedForumPostLocalFile {
  description: string | null
  filename: string
  filePath: string
}

export interface NormalizedForumPostRequest {
  appliedTagIds: string[]
  auditReason: string
  autoArchiveDuration: number | null
  channelId: string
  content: string | null
  files: readonly NormalizedForumPostLocalFile[]
  name: string
  notifyUserIds: string[]
  operationKey: string
  operationKeyHash: string
  rateLimitPerUser: number | null
}

export interface ForumPostPlan {
  application: {
    botId: string
    id: string
  }
  attachments: {
    files: Array<{
      contentDigest: string
      description: string | null
      filename: string
      localFile: AttachmentFileReview
    }>
    maximumBytes: number
    totalBytes: number
    verification: "metadata-only"
  } | null
  createdAt: string
  digest: string
  guild: {
    id: string
    name: string
    ownerId: string
  }
  notificationAuthorization: DiscordNotificationAuthorization
  operationKeyHash: string
  parent: {
    availableTagCount: number
    defaultAutoArchiveDuration: number | null
    defaultThreadRateLimitPerUser: number | null
    flags: number
    guildId: string
    id: string
    name: string
    requireTag: boolean
    type: number
  }
  permission: {
    administrator: boolean
    confidence: "complete"
    effectivePermissionNames: DiscordPermissionName[]
    effectivePermissions: string
    requiredPermissionNames: DiscordPermissionName[]
  }
  schemaVersion: number
  selectedTags: Array<{
    id: string
    moderated: boolean
    name: string
  }>
  status: "planned"
  target: {
    appliedTagIds: string[]
    auditReason: string
    autoArchiveDuration: number | null
    content: string | null
    name: string
    notificationUserIds: string[]
    rateLimitPerUser: number | null
  }
  warnings: string[]
}

export type ForumPostDriftField =
  | "applied-tags"
  | "auto-archive-duration"
  | "content"
  | "name"
  | "rate-limit-per-user"
  | "thread-state"

export interface ForumPostResult {
  activityId: string
  driftFields: ForumPostDriftField[]
  guildId: string
  messageId: string
  operationKeyHash: string
  parentChannelId: string
  planDigest: string
  schemaVersion: number
  status: "completed" | "completed-with-drift"
  threadId: string
  url: string
  verification: "drift" | "match"
}

export interface ForumPostServiceOptions {
  activityStore: ActivityStore
  attachmentMaxBytes?: number
  attachmentRoots?: readonly string[]
  client: Pick<
    DiscordClient,
    | "createForumPost"
    | "getChannel"
    | "getGuild"
    | "getGuildMember"
    | "getGuildRoles"
    | "getMessage"
  > & Partial<Pick<DiscordClient, "getForumPostThread" | "getForumPostStarterMessage">>
  clock?: () => Date
  limiter: InteractionLimiter
  operationStore: OperationStore
  planKey?: Uint8Array
  policy: ScopePolicy
  randomId?: () => string
}

interface ForumPostState {
  files: AttachmentFileSnapshot[]
  guild: DiscordGuild
  guildId: string
  member: DiscordGuildMember
  notificationAuthorization: DiscordNotificationAuthorization
  parent: DiscordChannel
  permission: BotChannelPermissionResult
  roles: DiscordRole[]
  selectedTags: DiscordForumTag[]
}

interface ObservedForumPost {
  attachments: Array<{ description: string | null; filename: string; id: string; size: number }>
  appliedTagIds: string[]
  archived: boolean
  autoArchiveDuration: number
  content: string
  flags: number
  locked: boolean
  messageId: string
  name: string
  notificationUserIds: string[]
  rateLimitPerUser: number
  threadId: string
}

function normalizedFiles(value: readonly ForumPostLocalFileInput[] | undefined): NormalizedForumPostLocalFile[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length < 1 || value.length > DISCORD_LIMITS.forumPostFiles) {
    throw new RangeError("Discord forum starter files must contain one through ten local files")
  }
  const files = Array.from(value).map((file) => {
    if (!file || typeof file !== "object" || Array.isArray(file)
      || Object.keys(file).some((key) => !FILE_KEYS.has(key))
      || typeof file.filePath !== "string" || !isAbsolute(file.filePath)
      || file.filePath.length > CONNECTOR_LIMITS.attachmentPathCharacters
      || file.filePath.trim() !== file.filePath || file.filePath.includes("\0")) {
      throw new RangeError("Discord forum starter file must contain an exact absolute local path")
    }
    assertValidUnicode(file.filePath, "Discord forum starter file path")
    const filename = file.filename === undefined ? basename(file.filePath) : file.filename
    if (typeof filename !== "string" || filename.length < 1
      || filename.length > DISCORD_LIMITS.attachmentFilenameCharacters
      || filename.trim() !== filename || filename === "." || filename === ".."
      || FILENAME_CONTROL_OR_SEPARATOR_PATTERN.test(filename)) {
      throw new RangeError("Discord forum starter upload filename is invalid")
    }
    assertValidUnicode(filename, "Discord forum starter upload filename")
    if (file.description !== undefined && (typeof file.description !== "string"
      || !file.description.trim() || file.description.length > DISCORD_LIMITS.attachmentDescriptionCharacters
      || DESCRIPTION_CONTROL_PATTERN.test(file.description))) {
      throw new RangeError("Discord forum starter attachment description is invalid")
    }
    if (file.description !== undefined) assertValidUnicode(file.description, "Discord forum starter attachment description")
    return { filePath: file.filePath, filename: filename.normalize("NFC"), description: file.description ?? null }
  })
  if (new Set(files.map((file) => resolve(file.filePath))).size !== files.length
    || new Set(files.map((file) => file.filename.normalize("NFKC").toLocaleLowerCase("en-US"))).size !== files.length) {
    throw new RangeError("Discord forum starter files must have unique paths and upload filenames")
  }
  return files
}

interface ReservedForumPostProof {
  applicationId: string
  botId: string
  channelId: string
  receipt: Readonly<OperationReceipt>
  requestDigest: string
}

function pendingReceiptMatches(actual: OperationReceipt | undefined, expected: Readonly<OperationReceipt>): boolean {
  return !!actual && expected.kind === "forum-post" && expected.status === "pending"
    && expected.resourceId === null && expected.error === null && expected.verification === null
    && expected.schemaVersion === 1 && Object.keys(actual).length === Object.keys(expected).length
    && (Object.keys(expected) as Array<keyof OperationReceipt>).every((key) => (
      Object.hasOwn(actual, key) && actual[key] === expected[key]
    ))
}

function validSnowflake(value: unknown): value is string {
  return typeof value === "string"
    && DISCORD_SNOWFLAKE_PATTERN.test(value)
    && BigInt(value) > 0n
    && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}

function assertValidUnicode(value: string, name: string): void {
  try {
    encodeURIComponent(value)
  } catch (error) {
    throw new RangeError(`${name} contains invalid Unicode`, { cause: error })
  }
}

function assertOptionalIntegerRange(
  value: number | undefined,
  minimum: number,
  maximum: number,
  name: string,
): void {
  if (
    value !== undefined
    && (!Number.isInteger(value) || value < minimum || value > maximum)
  ) {
    throw new RangeError(`${name} must be an integer between ${minimum} and ${maximum}`)
  }
}

function canonicalTagIds(value: readonly string[] | undefined): string[] {
  if (value === undefined) return []
  if (
    !Array.isArray(value)
    || value.length > DISCORD_LIMITS.forumAppliedTags
    || Array.from(value).some((entry) => !validSnowflake(entry))
    || new Set(value).size !== value.length
  ) {
    throw new RangeError(
      `Discord forum-post tag IDs must contain at most ${DISCORD_LIMITS.forumAppliedTags} unique snowflakes`,
    )
  }
  return [...value].sort()
}

export function normalizeForumPostRequest(
  request: ForumPostRequest,
): NormalizedForumPostRequest {
  if (!request || typeof request !== "object" || Array.isArray(request)
    || Object.keys(request).some((key) => !REQUEST_KEYS.has(key))) {
    throw new RangeError("Discord forum-post request must be an object")
  }
  if (!validSnowflake(request.channelId)) {
    throw new RangeError("Discord forum-post channel ID must be a snowflake")
  }
  if (
    typeof request.name !== "string"
    || request.name.length < 1
    || request.name.length > DISCORD_LIMITS.channelNameCharacters
    || request.name.trim() !== request.name
    || NAME_CONTROL_PATTERN.test(request.name)
  ) {
    throw new RangeError(
      `Discord forum-post name must contain 1-${DISCORD_LIMITS.channelNameCharacters} characters without surrounding whitespace or controls`,
    )
  }
  assertValidUnicode(request.name, "Discord forum-post name")
  const files = normalizedFiles(request.files)
  const content = request.content === undefined ? null : request.content
  if (content !== null) assertDiscordMessageContent(content)
  else if (request.content !== undefined || files.length === 0) {
    throw new RangeError("Discord forum starter requires nonempty text or local files")
  }
  const appliedTagIds = canonicalTagIds(request.appliedTagIds)
  if (
    request.autoArchiveDuration !== undefined
    && !(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[])
      .includes(request.autoArchiveDuration)
  ) {
    throw new RangeError("Discord forum-post auto-archive duration is not supported")
  }
  assertOptionalIntegerRange(
    request.rateLimitPerUser,
    0,
    DISCORD_LIMITS.channelRateLimitSeconds,
    "Discord forum-post slowmode seconds",
  )
  if (typeof request.auditReason !== "string") {
    throw new RangeError("Discord forum-post audit reason must be a string")
  }
  encodeDiscordAuditReason(request.auditReason)
  return {
    appliedTagIds,
    auditReason: request.auditReason,
    autoArchiveDuration: request.autoArchiveDuration ?? null,
    channelId: request.channelId,
    content,
    files,
    name: request.name,
    notifyUserIds: canonicalDiscordNotificationUserIds(
      content ?? "",
      request.notifyUserIds,
    ),
    operationKey: request.operationKey,
    operationKeyHash: operationKeyHash(request.operationKey),
    rateLimitPerUser: request.rateLimitPerUser ?? null,
  }
}

function logicalNameKey(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[\s_-]+/gu, " ")
    .trim()
}

function targetLockKey(request: NormalizedForumPostRequest): string {
  return [request.channelId, logicalNameKey(request.name)].join("\0")
}

function uncertainExecution(error: unknown): boolean {
  if (
    !(error instanceof ForumPostExecutionError)
    || !error.result
    || typeof error.result !== "object"
    || !("status" in error.result)
  ) return false
  return error.result.status === "uncertain"
}

async function withTargetLock<T>(
  key: string,
  operation: () => Promise<T>,
  priorUncertainError: () => ForumPostExecutionError,
): Promise<T> {
  const prior = FORUM_POST_TARGET_LOCKS.get(key)
    ?? Promise.resolve("settled" as const)
  let release: (outcome: "settled" | "uncertain") => void = () => undefined
  const tail = new Promise<"settled" | "uncertain">((resolve) => {
    release = resolve
  })
  FORUM_POST_TARGET_LOCKS.set(key, tail)
  let outcome: "settled" | "uncertain" = "settled"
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
    if (FORUM_POST_TARGET_LOCKS.get(key) === tail) {
      FORUM_POST_TARGET_LOCKS.delete(key)
    }
  }
}

function assertExactGuild(guild: DiscordGuild, guildId: string): void {
  if (
    !guild || typeof guild !== "object" || Array.isArray(guild)
    || guild.id !== guildId
    || typeof guild.name !== "string"
    || guild.name.length < 1
    || guild.name.length > DISCORD_LIMITS.channelNameCharacters
    || NAME_CONTROL_PATTERN.test(guild.name)
    || !validSnowflake(guild.owner_id)
  ) {
    throw new ForumPostEvidenceError(
      "Discord returned incomplete or mismatched forum-post guild evidence",
    )
  }
  assertValidUnicode(guild.name, "Discord guild name")
}

function assertExactMember(member: DiscordGuildMember, botId: string): void {
  if (
    !member || typeof member !== "object" || Array.isArray(member)
    || !member.user
    || member.user.id !== botId
    || member.user.bot !== true
    || !Array.isArray(member.roles)
    || Array.from(member.roles).some((roleId) => !validSnowflake(roleId))
    || new Set(member.roles).size !== member.roles.length
  ) {
    throw new ForumPostEvidenceError(
      "Discord returned incomplete or mismatched connector member evidence",
    )
  }
}

function assertRoles(
  roles: readonly DiscordRole[],
  guildId: string,
  member: DiscordGuildMember,
): void {
  if (
    !Array.isArray(roles)
    || roles.length < 1
    || roles.length > DISCORD_LIMITS.guildRoles
  ) {
    throw new ForumPostEvidenceError("Discord returned an invalid bounded role inventory")
  }
  const ids = new Set<string>()
  for (const role of roles as readonly unknown[]) {
    if (!role || typeof role !== "object" || Array.isArray(role)) {
      throw new ForumPostEvidenceError("Discord returned an invalid role object")
    }
    const value = role as DiscordRole
    if (
      !validSnowflake(value.id)
      || ids.has(value.id)
      || typeof value.name !== "string"
      || typeof value.managed !== "boolean"
      || typeof value.permissions !== "string"
      || !/^(0|[1-9][0-9]*)$/.test(value.permissions)
      || !Number.isInteger(value.position)
      || value.position < 0
    ) {
      throw new ForumPostEvidenceError("Discord returned malformed or duplicate role evidence")
    }
    ids.add(value.id)
  }
  if (!ids.has(guildId)) {
    throw new ForumPostEvidenceError("Discord role evidence omitted the guild @everyone role")
  }
  for (const roleId of member.roles) {
    if (!ids.has(roleId)) {
      throw new ForumPostEvidenceError(
        "Discord connector member references an unknown role",
      )
    }
  }
}

function assertPermissionOverwrites(
  overwrites: unknown,
  roleIds: ReadonlySet<string>,
): asserts overwrites is DiscordPermissionOverwrite[] {
  if (
    !Array.isArray(overwrites)
    || overwrites.length > DISCORD_LIMITS.channelPermissionOverwrites
  ) {
    throw new ForumPostEvidenceError(
      "Discord forum evidence omitted or exceeded the bounded permission overwrite inventory",
    )
  }
  const targets = new Set<string>()
  for (const entry of overwrites as readonly unknown[]) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new ForumPostEvidenceError("Discord returned an invalid permission overwrite")
    }
    const overwrite = entry as Partial<DiscordPermissionOverwrite>
    const key = `${overwrite.type}:${overwrite.id}`
    if (
      Object.keys(entry).some((field) => !OVERWRITE_KEYS.has(field))
      || !validSnowflake(overwrite.id)
      || (overwrite.type !== 0 && overwrite.type !== 1)
      || typeof overwrite.allow !== "string"
      || !/^(0|[1-9][0-9]*)$/.test(overwrite.allow)
      || typeof overwrite.deny !== "string"
      || !/^(0|[1-9][0-9]*)$/.test(overwrite.deny)
      || (BigInt(overwrite.allow) & BigInt(overwrite.deny)) !== 0n
      || targets.has(key)
      || (overwrite.type === 0 && !roleIds.has(overwrite.id))
    ) {
      throw new ForumPostEvidenceError(
        "Discord returned malformed, contradictory, duplicate, or unknown overwrite evidence",
      )
    }
    targets.add(key)
  }
}

export function assertForumTags(tags: unknown): asserts tags is DiscordForumTag[] {
  if (
    !Array.isArray(tags)
    || tags.length > DISCORD_LIMITS.forumAvailableTags
  ) {
    throw new ForumPostEvidenceError(
      "Discord forum evidence omitted or exceeded the bounded available-tag inventory",
    )
  }
  const ids = new Set<string>()
  for (const entry of tags as readonly unknown[]) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new ForumPostEvidenceError("Discord returned an invalid forum tag object")
    }
    const tag = entry as Partial<DiscordForumTag>
    const emojiId = tag.emoji_id ?? null
    const emojiName = tag.emoji_name ?? null
    if (
      Object.keys(entry).some((field) => !TAG_KEYS.has(field))
      || !validSnowflake(tag.id)
      || ids.has(tag.id)
      || typeof tag.name !== "string"
      || tag.name.length < 1
      || tag.name.length > DISCORD_LIMITS.forumTagNameCharacters
      || TAG_NAME_CONTROL_PATTERN.test(tag.name)
      || typeof tag.moderated !== "boolean"
      || !(emojiId === null || validSnowflake(emojiId))
      || !(emojiName === null || (
        typeof emojiName === "string"
        && emojiName.length > 0
        && emojiName.length <= 100
      ))
      || (emojiId !== null && emojiName !== null)
    ) {
      throw new ForumPostEvidenceError(
        "Discord returned malformed or duplicate forum tag evidence",
      )
    }
    assertValidUnicode(tag.name, "Discord forum tag name")
    if (emojiName !== null) assertValidUnicode(emojiName, "Discord forum tag emoji")
    ids.add(tag.id)
  }
}

function optionalForumDefault(
  value: unknown,
  allowed: readonly number[],
  name: string,
): number | null {
  if (value === undefined || value === null) return null
  if (!Number.isInteger(value) || !allowed.includes(value as number)) {
    throw new ForumPostEvidenceError(`Discord returned an invalid forum ${name}`)
  }
  return value as number
}

function optionalForumSlowmode(value: unknown): number | null {
  if (value === undefined || value === null) return null
  if (
    !Number.isInteger(value)
    || (value as number) < 0
    || (value as number) > DISCORD_LIMITS.channelRateLimitSeconds
  ) {
    throw new ForumPostEvidenceError(
      "Discord returned an invalid forum default thread slowmode",
    )
  }
  return value as number
}

function assertExactForum(
  channel: DiscordChannel,
  channelId: string,
): DiscordChannel {
  if (
    !channel || typeof channel !== "object" || Array.isArray(channel)
    || channel.id !== channelId
    || !validSnowflake(channel.id)
    || !validSnowflake(channel.guild_id)
    || (channel.type !== DISCORD_CHANNEL_TYPES.forum && channel.type !== DISCORD_CHANNEL_TYPES.media)
    || typeof channel.name !== "string"
    || channel.name.length < 1
    || channel.name.length > DISCORD_LIMITS.channelNameCharacters
    || NAME_CONTROL_PATTERN.test(channel.name)
    || !Number.isSafeInteger(channel.flags)
    || (channel.flags as number) < 0
    || (BigInt(channel.flags as number) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n
    || (channel.rate_limit_per_user !== undefined
      && channel.rate_limit_per_user !== null
      && (
        !Number.isInteger(channel.rate_limit_per_user)
        || channel.rate_limit_per_user < 0
        || channel.rate_limit_per_user > DISCORD_LIMITS.channelRateLimitSeconds
      ))
  ) {
    throw new ForumPostEvidenceError(
      "Discord returned a mismatched or malformed forum channel",
    )
  }
  assertValidUnicode(channel.name, "Discord forum channel name")
  optionalForumDefault(
    channel.default_auto_archive_duration,
    CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS,
    "default auto-archive duration",
  )
  optionalForumSlowmode(channel.default_thread_rate_limit_per_user)
  assertForumTags(channel.available_tags)
  return channel
}

function assertPermission(
  permission: BotChannelPermissionResult,
  moderatedTagSelected: boolean,
  withFiles = false,
): DiscordPermissionName[] {
  if (permission.confidence !== "complete") {
    throw new ForumPostEvidenceError(
      `Discord connector bot permission evidence is incomplete: ${permission.warnings.join("; ")}`,
    )
  }
  const required: DiscordPermissionName[] = [
    ...REQUIRED_PERMISSIONS,
    ...(withFiles ? ["ATTACH_FILES" as const] : []),
    ...(moderatedTagSelected ? ["MANAGE_THREADS" as const] : []),
  ]
  const effective = BigInt(permission.effectivePermissions)
  const missing = permission.administrator
    ? []
    : required.filter((name) => (
      (effective & DISCORD_PERMISSIONS[name]) !== DISCORD_PERMISSIONS[name]
    ))
  if (missing.length > 0) {
    throw new ForumPostEvidenceError(
      `Discord connector bot lacks forum-post permissions: ${missing.join(", ")}`,
    )
  }
  return required
}

function forumSnapshot(channel: DiscordChannel) {
  return {
    availableTags: [...(channel.available_tags as DiscordForumTag[])]
      .map((tag) => ({
        emojiId: tag.emoji_id ?? null,
        emojiName: tag.emoji_name ?? null,
        id: tag.id,
        moderated: tag.moderated,
        name: tag.name,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    defaultAutoArchiveDuration: channel.default_auto_archive_duration ?? null,
    defaultThreadRateLimitPerUser: channel.default_thread_rate_limit_per_user ?? null,
    flags: channel.flags,
    guildId: channel.guild_id,
    id: channel.id,
    name: channel.name,
    permissionOverwrites: channel.permission_overwrites,
    type: channel.type,
  }
}

function roleSnapshot(roles: readonly DiscordRole[]) {
  return roles
    .map((role) => ({
      id: role.id,
      managed: role.managed,
      name: role.name,
      permissions: role.permissions,
      position: role.position,
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
}

function safeErrorCode(error: unknown): string {
  if (error instanceof DiscordApiError) {
    return `DiscordApiError.${error.status}.${error.code ?? "unknown"}`
  }
  if (error instanceof ForumPostPlanChangedError) return "ForumPostPlanChangedError"
  if (error instanceof ForumPostEvidenceError) return "ForumPostEvidenceError"
  if (error instanceof ForumPostOperationConflictError) return "ForumPostOperationConflictError"
  if (error instanceof DOMException && error.name === "AbortError") return "AbortError"
  return "UnexpectedError"
}

function receiptView(receipt: OperationReceipt) {
  return {
    activityId: receipt.activityId,
    error: receipt.error,
    guildId: receipt.guildId,
    operationKeyHash: receipt.operationKeyHash,
    status: receipt.status,
    threadId: receipt.resourceId,
    timestamp: receipt.timestamp,
    verification: receipt.verification,
  }
}

function activityEntry(options: {
  activityId: string
  error?: string | null
  plan: ForumPostPlan
  request: NormalizedForumPostRequest
  status: ForumPostActivityStatus
  threadId?: string | null
  timestamp: string
  verification?: "drift" | "match" | null
}): ForumPostActivity {
  const threadId = options.threadId ?? null
  return {
    error: options.error ?? null,
    guildId: options.plan.guild.id,
    id: options.activityId,
    kind: "forum-post-create",
    messageId: threadId,
    operationKeyHash: options.request.operationKeyHash,
    parentChannelId: options.request.channelId,
    planDigest: options.plan.digest,
    schemaVersion: SCHEMA_VERSION,
    status: options.status,
    threadId,
    timestamp: options.timestamp,
    verification: options.verification ?? null,
  }
}

function operationReceipt(options: {
  activityId: string
  error?: string | null
  plan: ForumPostPlan
  request: NormalizedForumPostRequest
  status: OperationReceipt["status"]
  threadId?: string | null
  timestamp: string
  verification?: "drift" | "match" | null
}): OperationReceipt {
  return {
    activityId: options.activityId,
    error: options.error ?? null,
    guildId: options.plan.guild.id,
    kind: "forum-post",
    operationKeyHash: options.request.operationKeyHash,
    planDigest: options.plan.digest,
    resourceId: options.threadId ?? null,
    schemaVersion: 1,
    status: options.status,
    timestamp: options.timestamp,
    verification: options.verification ?? null,
  }
}

function createInput(request: NormalizedForumPostRequest, state: ForumPostState): CreateForumPostInput {
  return {
    allowedMentions: discordAllowedMentions(request.notifyUserIds, false),
    ...(request.appliedTagIds.length > 0
      ? { appliedTagIds: request.appliedTagIds }
      : {}),
    ...(request.autoArchiveDuration !== null
      ? { autoArchiveDuration: request.autoArchiveDuration }
      : {}),
    ...(request.content !== null ? { content: request.content } : {}),
    ...(request.files.length > 0 ? { files: request.files.map((file, index) => ({
      bytes: state.files[index]!.bytes,
      filename: file.filename,
      ...(file.description !== null ? { description: file.description } : {}),
    })) } : {}),
    name: request.name,
    ...(request.rateLimitPerUser !== null
      ? { rateLimitPerUser: request.rateLimitPerUser }
      : {}),
  }
}

function normalizedAppliedTags(channel: DiscordChannel): string[] {
  const tags = channel.applied_tags
  if (
    !Array.isArray(tags)
    || tags.length > DISCORD_LIMITS.forumAppliedTags
    || Array.from(tags).some((tag) => !validSnowflake(tag))
    || new Set(tags).size !== tags.length
  ) {
    throw new ForumPostEvidenceError("Discord returned malformed applied forum tags")
  }
  return [...tags].sort()
}

function observedThread(
  thread: DiscordChannel,
  botId: string,
  guildId: string,
  parentChannelId: string,
  expectedThreadId?: string,
): Omit<ObservedForumPost, "attachments" | "content" | "flags" | "messageId" | "notificationUserIds"> {
  const metadata = thread?.thread_metadata
  if (
    !thread || typeof thread !== "object" || Array.isArray(thread)
    || !validSnowflake(thread.id)
    || (expectedThreadId !== undefined && thread.id !== expectedThreadId)
    || thread.guild_id !== guildId
    || thread.parent_id !== parentChannelId
    || thread.type !== DISCORD_CHANNEL_TYPES.publicThread
    || thread.owner_id !== botId
    || typeof thread.name !== "string"
    || thread.name.length < 1
    || thread.name.length > DISCORD_LIMITS.channelNameCharacters
    || NAME_CONTROL_PATTERN.test(thread.name)
    || !metadata
    || !Object.hasOwn(metadata, "archive_timestamp")
    || !(metadata.archive_timestamp === null || isExplicitOffsetIso8601Timestamp(metadata.archive_timestamp))
    || typeof metadata.archived !== "boolean"
    || typeof metadata.locked !== "boolean"
    || !Number.isInteger(metadata.auto_archive_duration)
    || !(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[])
      .includes(metadata.auto_archive_duration as number)
    || !Number.isInteger(thread.rate_limit_per_user)
    || (thread.rate_limit_per_user as number) < 0
    || (thread.rate_limit_per_user as number) > DISCORD_LIMITS.channelRateLimitSeconds
  ) {
    throw new ForumPostEvidenceError(
      "Discord returned a different or malformed created forum thread",
    )
  }
  assertValidUnicode(thread.name, "Discord forum thread name")
  return {
    appliedTagIds: normalizedAppliedTags(thread),
    archived: metadata.archived,
    autoArchiveDuration: metadata.auto_archive_duration as number,
    locked: metadata.locked,
    name: thread.name,
    rateLimitPerUser: thread.rate_limit_per_user as number,
    threadId: thread.id,
  }
}

function observedStarterMessage(
  message: DiscordMessage,
  botId: string,
  guildId: string,
  threadId: string,
): Pick<ObservedForumPost, "attachments" | "content" | "flags" | "messageId" | "notificationUserIds"> {
  if (
    !message
    || typeof message !== "object"
    || Array.isArray(message)
    || message.id !== threadId
    || message.channel_id !== threadId
    || (message.guild_id !== undefined && message.guild_id !== guildId)
    || !message.author
    || message.author.id !== botId
    || message.author.bot !== true
    || message.webhook_id !== undefined
    || message.type !== 0
    || typeof message.content !== "string"
    || !Array.isArray(message.attachments) || message.attachments.length > DISCORD_LIMITS.forumPostFiles
    || !Array.isArray(message.components) || message.components.length !== 0
    || (message.flags !== 0 && message.flags !== DISCORD_MESSAGE_FLAGS.hasThread)
    || message.tts !== false || message.mention_everyone !== false
    || !Array.isArray(message.mention_roles) || message.mention_roles.length !== 0
    || !Array.isArray(message.mentions)
    || message.mentions.length > DISCORD_LIMITS.allowedMentionUsers
    || (message.embeds !== undefined && (!Array.isArray(message.embeds)
      || message.embeds.length > EMBED_LAYOUT_LIMITS.embeds
      || Array.from(message.embeds).some((embed) => !embed || typeof embed !== "object" || Array.isArray(embed))))
  ) {
    throw new ForumPostEvidenceError(
      "Discord returned a different or malformed forum starter message",
    )
  }
  const input = message as unknown as Record<string, unknown>
  if (UNREQUESTED_STARTER_FIELDS.some((field) => Object.hasOwn(input, field))
    || (Object.hasOwn(input, "referenced_message") && input.referenced_message !== null)
    || EMPTY_STARTER_ARRAY_FIELDS.some((field) => Object.hasOwn(input, field)
      && (!Array.isArray(input[field]) || input[field].length !== 0))
    || (Object.hasOwn(input, "thread") && (!input.thread || typeof input.thread !== "object"
      || Array.isArray(input.thread) || (input.thread as Record<string, unknown>).id !== threadId))) {
    throw new ForumPostEvidenceError("Discord forum/media starter contains unrequested message decoration evidence")
  }
  assertValidUnicode(message.content, "Discord forum starter content")
  const mentionIds = Array.from(message.mentions).map((user) => user?.id)
  if (mentionIds.some((id) => !validSnowflake(id)) || new Set(mentionIds).size !== mentionIds.length) {
    throw new ForumPostEvidenceError("Discord returned invalid starter notification evidence")
  }
  return {
    attachments: Array.from(message.attachments).map((attachment) => {
      if (!attachment || typeof attachment !== "object" || Array.isArray(attachment)
        || !validSnowflake(attachment.id) || typeof attachment.filename !== "string"
        || !Number.isSafeInteger(attachment.size) || attachment.size < 1
        || !(attachment.description === undefined || attachment.description === null || typeof attachment.description === "string")) {
        throw new ForumPostEvidenceError("Discord returned invalid starter attachment verification metadata")
      }
      return { id: attachment.id, filename: attachment.filename, description: attachment.description ?? null, size: attachment.size }
    }).sort((left, right) => left.filename.localeCompare(right.filename)),
    content: message.content,
    flags: message.flags as number,
    messageId: message.id,
    notificationUserIds: (mentionIds as string[]).sort(),
  }
}

function observedForumPost(
  thread: DiscordChannel,
  message: DiscordMessage,
  botId: string,
  guildId: string,
  parentChannelId: string,
  expectedThreadId?: string,
): ObservedForumPost {
  const observed = observedThread(
    thread,
    botId,
    guildId,
    parentChannelId,
    expectedThreadId,
  )
  return {
    ...observed,
    ...observedStarterMessage(message, botId, guildId, observed.threadId),
  }
}

function driftFields(
  observed: ObservedForumPost,
  request: NormalizedForumPostRequest,
): ForumPostDriftField[] {
  const drift: ForumPostDriftField[] = []
  if (observed.name !== request.name) drift.push("name")
  if (observed.content !== (request.content ?? "")) drift.push("content")
  if (observed.appliedTagIds.join("\0") !== request.appliedTagIds.join("\0")) {
    drift.push("applied-tags")
  }
  if (
    request.autoArchiveDuration !== null
    && observed.autoArchiveDuration !== request.autoArchiveDuration
  ) drift.push("auto-archive-duration")
  if (
    request.rateLimitPerUser !== null
    && observed.rateLimitPerUser !== request.rateLimitPerUser
  ) drift.push("rate-limit-per-user")
  if (observed.archived || observed.locked) drift.push("thread-state")
  return drift
}

function assertMatchedPost(observed: ObservedForumPost, request: NormalizedForumPostRequest, state: ForumPostState): void {
  if (driftFields(observed, request).length > 0
    || observed.notificationUserIds.join("\0") !== request.notifyUserIds.join("\0")) {
    throw new ForumPostEvidenceError("Discord forum/media post evidence differs from the reviewed text intent")
  }
  if (observed.attachments.length !== request.files.length
    || new Set(observed.attachments.map((file) => file.id)).size !== observed.attachments.length
    || new Set(observed.attachments.map((file) => file.filename)).size !== observed.attachments.length) {
    throw new ForumPostEvidenceError("Discord forum/media post differs from the complete reviewed attachment set")
  }
  for (const [index, requested] of request.files.entries()) {
    const actual = observed.attachments.find((file) => file.filename === requested.filename)
    if (!actual || actual.size !== state.files[index]!.review.sizeBytes || actual.description !== requested.description) {
      throw new ForumPostEvidenceError("Discord forum/media attachment metadata differs from the reviewed upload")
    }
  }
}

export class ForumPostService {
  readonly #activityStore: ActivityStore
  readonly #attachmentMaxBytes: number
  readonly #attachmentRoots: readonly string[]
  readonly #client: ForumPostServiceOptions["client"]
  readonly #clock: () => Date
  readonly #limiter: InteractionLimiter
  readonly #operationStore: OperationStore
  readonly #planKey: Uint8Array
  readonly #policy: ScopePolicy
  readonly #randomId: () => string

  constructor(options: ForumPostServiceOptions) {
    this.#activityStore = options.activityStore
    this.#attachmentMaxBytes = options.attachmentMaxBytes ?? 0
    this.#attachmentRoots = [...(options.attachmentRoots ?? [])]
    if (!Number.isSafeInteger(this.#attachmentMaxBytes) || this.#attachmentMaxBytes < 0
      || this.#attachmentMaxBytes > DISCORD_LIMITS.attachmentBytes) {
      throw new RangeError("Discord forum starter attachment byte limit is invalid")
    }
    this.#client = options.client
    this.#clock = options.clock || (() => new Date())
    this.#limiter = options.limiter
    this.#operationStore = options.operationStore
    this.#planKey = options.planKey || createReviewedPlanKey()
    this.#policy = options.policy
    this.#randomId = options.randomId || randomUUID
  }

  async #state(
    applicationId: string,
    botId: string,
    request: NormalizedForumPostRequest,
    options: RequestOptions,
    reserved?: ReservedForumPostProof,
  ): Promise<ForumPostState> {
    if (!validSnowflake(applicationId) || !validSnowflake(botId)) {
      throw new RangeError("Discord forum-post pinned application and bot IDs must be positive snowflakes")
    }
    options.signal?.throwIfAborted()
    const existingReceipt = await this.#operationStore.get(
      "forum-post",
      request.operationKeyHash,
    )
    if (reserved) {
      if (reserved.applicationId !== applicationId || reserved.botId !== botId
        || reserved.channelId !== request.channelId
        || reserved.receipt.operationKeyHash !== request.operationKeyHash
        || reserved.requestDigest !== this.#requestDigest(applicationId, botId, request)
        || !pendingReceiptMatches(existingReceipt, reserved.receipt)) {
        throw new ForumPostEvidenceError("Discord forum-post final review lacks its exact matching pending reservation")
      }
    } else if (existingReceipt) {
      throw new ForumPostOperationConflictError(receiptView(existingReceipt))
    }
    const parent = assertExactForum(
      await this.#client.getChannel(request.channelId, options),
      request.channelId,
    )
    const guildId = this.#policy.assertForumPostAllowed(parent)
    if (request.files.length > 0 && this.#policy.assertChannelAttachmentAllowed(parent) !== guildId) {
      throw new ForumPostEvidenceError("Discord forum starter attachment policy changed exact guild identity")
    }
    if (reserved && reserved.receipt.guildId !== guildId) {
      throw new ForumPostEvidenceError("Discord forum-post final review changed reserved guild identity")
    }
    const [guild, member, roles] = await Promise.all([
      this.#client.getGuild(guildId, options),
      this.#client.getGuildMember(guildId, botId, options),
      this.#client.getGuildRoles(guildId, options),
    ])
    assertExactGuild(guild, guildId)
    assertExactMember(member, botId)
    assertRoles(roles, guildId, member)
    const roleIds = new Set(roles.map((role) => role.id))
    assertPermissionOverwrites(parent.permission_overwrites, roleIds)
    const tagsById = new Map(
      (parent.available_tags as DiscordForumTag[]).map((tag) => [tag.id, tag]),
    )
    const selectedTags = request.appliedTagIds.map((tagId) => {
      const tag = tagsById.get(tagId)
      if (!tag) {
        throw new ForumPostEvidenceError(
          `Discord forum does not contain selected tag ${tagId}`,
        )
      }
      return tag
    })
    if (
      (BigInt(parent.flags as number) & BigInt(DISCORD_CHANNEL_FLAGS.requireTag)) !== 0n
      && selectedTags.length === 0
    ) {
      throw new ForumPostEvidenceError("Discord forum requires at least one available tag")
    }
    const permission = evaluateBotChannelPermissions({
      botId,
      channel: parent,
      guildId,
      member,
      permissionChannel: parent,
      roles,
    })
    assertPermission(permission, selectedTags.some((tag) => tag.moderated), request.files.length > 0)
    const notificationAuthorization = discordReviewedNotificationAuthorization(
      request.notifyUserIds,
      this.#policy,
    )
    const files: AttachmentFileSnapshot[] = []
    if (request.files.length > 0) {
      if (this.#attachmentRoots.length === 0 || this.#attachmentMaxBytes < 1) {
        throw new ForumPostEvidenceError("Discord forum starter attachment roots and positive byte allowance are required")
      }
      let remaining = this.#attachmentMaxBytes
      const canonicalPaths = new Set<string>()
      for (const file of request.files) {
        options.signal?.throwIfAborted()
        if (remaining < 1) throw new ForumPostEvidenceError("Discord forum starter attachments exceed the configured aggregate allowance")
        let snapshot: AttachmentFileSnapshot
        try {
          snapshot = await readForumPostAttachmentFileSnapshot({
            filePath: file.filePath,
            maxBytes: remaining,
            planKey: this.#planKey,
            roots: this.#attachmentRoots,
          })
        } catch (error) {
          if (error instanceof AttachmentFileError) {
            throw new ForumPostEvidenceError("Discord forum starter local file failed owned bounded snapshot verification")
          }
          throw error
        }
        if (canonicalPaths.has(snapshot.review.canonicalPath)) {
          throw new ForumPostEvidenceError("Discord forum starter attachments repeat the same canonical local file")
        }
        canonicalPaths.add(snapshot.review.canonicalPath)
        files.push(snapshot)
        remaining -= snapshot.review.sizeBytes
      }
    }
    options.signal?.throwIfAborted()
    return {
      files,
      guild,
      guildId,
      member,
      notificationAuthorization,
      parent,
      permission,
      roles,
      selectedTags,
    }
  }

  #planFromState(
    applicationId: string,
    botId: string,
    request: NormalizedForumPostRequest,
    state: ForumPostState,
  ): ForumPostPlan {
    const requiredPermissionNames = assertPermission(
      state.permission,
      state.selectedTags.some((tag) => tag.moderated),
      request.files.length > 0,
    )
    const digest = reviewedPlanDigest(this.#planKey, {
      applicationId,
      attachments: state.files.length > 0 ? {
        maximumBytes: this.#attachmentMaxBytes,
        roots: this.#attachmentRoots,
        files: state.files.map((file) => ({ binding: file.binding, contentDigest: file.contentDigest, review: file.review })),
      } : null,
      botId,
      guild: {
        id: state.guild.id,
        name: state.guild.name,
        ownerId: state.guild.owner_id,
      },
      member: {
        roles: [...state.member.roles].sort(),
        userId: state.member.user?.id ?? null,
      },
      notificationAuthorization: state.notificationAuthorization,
      parent: forumSnapshot(state.parent),
      permission: {
        administrator: state.permission.administrator,
        confidence: state.permission.confidence,
        effectivePermissions: state.permission.effectivePermissions,
      },
      request: {
        appliedTagIds: request.appliedTagIds,
        auditReason: request.auditReason,
        autoArchiveDuration: request.autoArchiveDuration,
        channelId: request.channelId,
        content: request.content,
        files: request.files,
        name: request.name,
        notifyUserIds: request.notifyUserIds,
        operationKeyHash: request.operationKeyHash,
        rateLimitPerUser: request.rateLimitPerUser,
      },
      requiredPermissionNames,
      roles: roleSnapshot(state.roles),
      selectedTags: state.selectedTags
        .map((tag) => ({ id: tag.id, moderated: tag.moderated, name: tag.name }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    })
    return {
      application: { id: applicationId, botId },
      attachments: state.files.length > 0 ? {
        files: state.files.map((file, index) => ({
          contentDigest: file.contentDigest,
          filename: request.files[index]!.filename,
          description: request.files[index]!.description,
          localFile: file.review,
        })),
        maximumBytes: this.#attachmentMaxBytes,
        totalBytes: state.files.reduce((total, file) => total + file.review.sizeBytes, 0),
        verification: "metadata-only",
      } : null,
      createdAt: this.#clock().toISOString(),
      digest,
      guild: {
        id: state.guildId,
        name: state.guild.name,
        ownerId: state.guild.owner_id as string,
      },
      notificationAuthorization: state.notificationAuthorization,
      operationKeyHash: request.operationKeyHash,
      parent: {
        availableTagCount: (state.parent.available_tags as DiscordForumTag[]).length,
        defaultAutoArchiveDuration: state.parent.default_auto_archive_duration ?? null,
        defaultThreadRateLimitPerUser:
          state.parent.default_thread_rate_limit_per_user ?? null,
        flags: state.parent.flags as number,
        guildId: state.guildId,
        id: state.parent.id,
        name: state.parent.name as string,
        requireTag: (BigInt(state.parent.flags as number) & BigInt(DISCORD_CHANNEL_FLAGS.requireTag)) !== 0n,
        type: state.parent.type,
      },
      permission: {
        administrator: state.permission.administrator,
        confidence: "complete",
        effectivePermissionNames: state.permission.effectivePermissionNames,
        effectivePermissions: state.permission.effectivePermissions,
        requiredPermissionNames,
      },
      schemaVersion: SCHEMA_VERSION,
      selectedTags: state.selectedTags
        .map((tag) => ({ id: tag.id, moderated: tag.moderated, name: tag.name }))
        .sort((left, right) => left.id.localeCompare(right.id)),
      status: "planned",
      target: {
        appliedTagIds: request.appliedTagIds,
        auditReason: request.auditReason,
        autoArchiveDuration: request.autoArchiveDuration,
        content: request.content,
        name: request.name,
        notificationUserIds: request.notifyUserIds,
        rateLimitPerUser: request.rateLimitPerUser,
      },
      warnings: [
        ...(state.permission.administrator
          ? ["Discord connector bot has ADMINISTRATOR; replace it with exact VIEW_CHANNEL, READ_MESSAGE_HISTORY, SEND_MESSAGES, and any required MANAGE_THREADS permissions"]
          : []),
        "The operation key is one-shot and cannot be retried after reservation, including after an uncertain outcome",
        "Same-target serialization is process-local; do not run multiple connector processes with overlapping forum-post scope",
        "Execution creates one public forum/media thread and starter without automatic retry, edit, deletion, or rollback",
        ...(request.files.length > 0 ? [
          "Local file bytes are uploaded in the same single creation POST; attachment readback verifies metadata and association, not a remote content hash",
          "File paths, upload filenames, descriptions, bytes, and attachment URLs are never persisted in activity or operation records",
        ] : []),
        ...(state.parent.type === DISCORD_CHANNEL_TYPES.media ? [
          "Media starters are documented in developer prose while the retained OpenAPI omits media type 16; target-specific live eligibility remains unverified",
        ] : []),
        "The activity log and operation receipt never store the title, content, tags, notification users, audit reason, or raw operation key",
      ],
    }
  }

  async #prepare(
    applicationId: string,
    botId: string,
    request: NormalizedForumPostRequest,
    options: RequestOptions,
    reserved?: ReservedForumPostProof,
  ): Promise<{ plan: ForumPostPlan; state: ForumPostState }> {
    const state = await this.#state(applicationId, botId, request, options, reserved)
    return { plan: this.#planFromState(applicationId, botId, request, state), state }
  }

  #requestDigest(applicationId: string, botId: string, request: NormalizedForumPostRequest): string {
    const { operationKey: _rawOperationKey, ...intent } = request
    return reviewedPlanDigest(this.#planKey, { applicationId, botId, domain: PENDING_REQUEST_DOMAIN, request: intent })
  }

  async plan(
    applicationId: string,
    botId: string,
    request: ForumPostRequest,
    options: RequestOptions = {},
  ): Promise<ForumPostPlan> {
    return (await this.#prepare(
      applicationId,
      botId,
      normalizeForumPostRequest(request),
      options,
    )).plan
  }

  async execute(
    applicationId: string,
    botId: string,
    request: ForumPostRequest,
    expectedDigest: string,
    options: RequestOptions = {},
  ): Promise<ForumPostResult> {
    const normalized = normalizeForumPostRequest(request)
    if (!REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) {
      throw new RangeError("Discord forum-post plan digest is invalid")
    }
    return withTargetLock(
      targetLockKey(normalized),
      () => this.#executeNormalized(applicationId, botId, normalized, expectedDigest, options),
      () => new ForumPostExecutionError(
        "Discord forum post was blocked because a concurrent creation at the same logical target ended with an uncertain outcome",
        {
          guildId: null,
          operationKeyHash: normalized.operationKeyHash,
          parentChannelId: normalized.channelId,
          planDigest: expectedDigest,
          schemaVersion: SCHEMA_VERSION,
          status: "blocked-prior-uncertain",
        },
      ),
    )
  }

  async #executeNormalized(
    applicationId: string,
    botId: string,
    normalized: NormalizedForumPostRequest,
    expectedDigest: string,
    options: RequestOptions,
  ): Promise<ForumPostResult> {
    let prepared: { plan: ForumPostPlan; state: ForumPostState }
    try {
      prepared = await this.#prepare(applicationId, botId, normalized, options)
    } catch (error) {
      if (
        error instanceof ForumPostEvidenceError
        || (error instanceof DiscordApiError && error.status === 404)
      ) {
        throw new ForumPostPlanChangedError(expectedDigest, STATE_UNAVAILABLE)
      }
      throw error
    }
    const { plan } = prepared
    if (plan.digest !== expectedDigest) {
      throw new ForumPostPlanChangedError(expectedDigest, plan.digest)
    }
    prepared.state.files.length = 0

    this.#limiter.reserve(normalized.channelId)
    const activityId = this.#randomId()
    const pendingReceipt = operationReceipt({
      activityId,
      plan,
      request: normalized,
      status: "pending",
      timestamp: this.#clock().toISOString(),
    })
    const reserved: ReservedForumPostProof = Object.freeze({
      applicationId,
      botId,
      channelId: normalized.channelId,
      receipt: Object.freeze({ ...pendingReceipt }),
      requestDigest: this.#requestDigest(applicationId, botId, normalized),
    })
    const reservation = await this.#operationStore.reserve(pendingReceipt)
    if (!reservation.created) {
      throw new ForumPostOperationConflictError(receiptView(reservation.receipt))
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
      throw new ForumPostExecutionError(
        "Discord forum post was blocked because pending activity could not be recorded",
        {
          activityId,
          error: safeErrorCode(error),
          guildId: plan.guild.id,
          operationKeyHash: normalized.operationKeyHash,
          operationRecordError,
          parentChannelId: normalized.channelId,
          planDigest: plan.digest,
          schemaVersion: SCHEMA_VERSION,
          status: "blocked-audit-failed",
          threadId: null,
        },
        { cause: error },
      )
    }

    let threadId: string | null = null
    let observed: ObservedForumPost | null = null
    let mutationStarted = false
    let mutationReturned = false
    try {
      const fresh = await this.#prepare(applicationId, botId, normalized, options, reserved)
      if (fresh.plan.digest !== expectedDigest) {
        throw new ForumPostPlanChangedError(expectedDigest, fresh.plan.digest)
      }
      if (!pendingReceiptMatches(
        await this.#operationStore.get("forum-post", normalized.operationKeyHash),
        reserved.receipt,
      )) {
        throw new ForumPostEvidenceError("Discord forum-post final reservation changed during fresh review")
      }
      options.signal?.throwIfAborted()
      mutationStarted = true
      const created: DiscordCreatedForumPost = await this.#client.createForumPost(
        normalized.channelId,
        createInput(normalized, fresh.state),
        normalized.auditReason,
        options,
      )
      mutationReturned = true
      if (validSnowflake(created?.id)) threadId = created.id
      if (!created.message) {
        throw new ForumPostEvidenceError(
          "Discord forum-post response omitted the starter message",
        )
      }
      const responseObserved = observedForumPost(
        created,
        created.message,
        botId,
        plan.guild.id,
        normalized.channelId,
      )
      assertMatchedPost(responseObserved, normalized, fresh.state)
      const [thread, message, parent] = await Promise.all([
        this.#client.getForumPostThread
          ? this.#client.getForumPostThread(created.id, options)
          : this.#client.getChannel(created.id, options),
        this.#client.getForumPostStarterMessage
          ? this.#client.getForumPostStarterMessage(created.id, options)
          : this.#client.getMessage(created.id, created.id, options),
        this.#client.getChannel(normalized.channelId, options),
      ])
      const readbackParent = assertExactForum(parent, normalized.channelId)
      if (readbackParent.guild_id !== plan.guild.id || readbackParent.type !== plan.parent.type) {
        throw new ForumPostEvidenceError("Discord forum/media parent readback changed exact guild or type identity")
      }
      observed = observedForumPost(
        thread,
        message,
        botId,
        plan.guild.id,
        normalized.channelId,
        created.id,
      )
      assertMatchedPost(observed, normalized, fresh.state)
      if (JSON.stringify(observed) !== JSON.stringify(responseObserved)) {
        throw new ForumPostEvidenceError("Discord forum/media post response and independent readback disagree")
      }
      options.signal?.throwIfAborted()
    } catch (error) {
      const definiteRefusal = mutationStarted && !mutationReturned
        && error instanceof DiscordApiError
        && error.status >= 400
        && error.status < 500
        && error.status !== 408 && error.status !== 429
      const status = !mutationStarted || definiteRefusal ? "failed" : "uncertain"
      const errorCode = safeErrorCode(error)
      let operationRecordError: string | null = null
      try {
        await this.#operationStore.finish(operationReceipt({
          activityId,
          error: errorCode,
          plan,
          request: normalized,
          status,
          threadId,
          timestamp: this.#clock().toISOString(),
        }))
      } catch (receiptError) {
        operationRecordError = safeErrorCode(receiptError)
      }
      let activityRecordError: string | null = null
      try {
        await this.#activityStore.append(activityEntry({
          activityId,
          error: errorCode,
          plan,
          request: normalized,
          status,
          threadId,
          timestamp: this.#clock().toISOString(),
        }))
      } catch (activityError) {
        activityRecordError = safeErrorCode(activityError)
      }
      throw new ForumPostExecutionError(
        "Discord forum post did not complete with a verified successful outcome",
        {
          activityId,
          activityRecordError,
          error: errorCode,
          guildId: plan.guild.id,
          operationKeyHash: normalized.operationKeyHash,
          operationRecordError,
          parentChannelId: normalized.channelId,
          planDigest: plan.digest,
          retryAfterMs: error instanceof DiscordApiError
            ? error.retryAfterMs ?? null
            : null,
          schemaVersion: SCHEMA_VERSION,
          status,
          threadId,
        },
        { cause: error },
      )
    }

    const verification = "match" as const
    const status = "completed" as const
    const result: ForumPostResult = {
      activityId,
      driftFields: [],
      guildId: plan.guild.id,
      messageId: observed.messageId,
      operationKeyHash: normalized.operationKeyHash,
      parentChannelId: normalized.channelId,
      planDigest: plan.digest,
      schemaVersion: SCHEMA_VERSION,
      status,
      threadId: observed.threadId,
      url: discordMessageUrl(plan.guild.id, observed.threadId, observed.messageId),
      verification,
    }
    try {
      await this.#operationStore.finish(operationReceipt({
        activityId,
        plan,
        request: normalized,
        status: "completed",
        threadId: observed.threadId,
        timestamp: this.#clock().toISOString(),
        verification,
      }))
    } catch (error) {
      let activityRecordError: string | null = null
      try {
        await this.#activityStore.append(activityEntry({
          activityId,
          error: safeErrorCode(error),
          plan,
          request: normalized,
          status,
          threadId: observed.threadId,
          timestamp: this.#clock().toISOString(),
          verification,
        }))
      } catch (activityError) {
        activityRecordError = safeErrorCode(activityError)
      }
      throw new ForumPostExecutionError(
        "Discord forum post completed but the operation receipt failed",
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
        plan,
        request: normalized,
        status,
        threadId: observed.threadId,
        timestamp: this.#clock().toISOString(),
        verification,
      }))
    } catch (error) {
      throw new ForumPostExecutionError(
        "Discord forum post completed but the final activity record failed",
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
