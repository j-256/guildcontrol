import {
  CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS,
  DISCORD_CHANNEL_FLAGS,
  DISCORD_CHANNEL_TYPES,
  DISCORD_LIMITS,
  DISCORD_SNOWFLAKE_MAX,
  DISCORD_SNOWFLAKE_PATTERN,
  SCHEMA_VERSION,
} from "./constants.js"
import {
  THREAD_MEMBER_DIRECTORY_LIMITS,
  type DiscordClient,
  type DiscordThreadMemberDirectoryPage,
  type DiscordThreadMemberDirectoryRecord,
} from "./discord-client.js"
import { ThreadGovernanceEvidenceError } from "./errors.js"
import {
  ALL_KNOWN_PERMISSION_BITS,
  DISCORD_PERMISSION_NAMES,
  DISCORD_PERMISSIONS,
} from "./permissions.js"
import type { ThreadStateAuditResult } from "./thread-governance-service.js"
import type { RequestOptions } from "./types.js"

const TIMESTAMP_MAX_CHARACTERS = 64
const TIMESTAMP_PATTERN = /^([0-9]{4}-[0-9]{2}-[0-9]{2})T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})$/u
const PAGE_KEYS = ["members", "nextAfterUserId", "pagination", "embeddedMembersDiscarded"] as const
const MEMBER_KEYS = ["threadId", "userId", "joinedAt", "flags", "unknownFieldCount"] as const
const OPTION_KEYS = ["afterUserId", "limit", "signal"] as const
const EVIDENCE_REASONS = ["intent-required", "audit-evidence", "authority-changed", "page-evidence"] as const

type EvidenceReason = typeof EVIDENCE_REASONS[number]

export class ThreadMemberDirectoryEvidenceError extends Error {
  override name = "ThreadMemberDirectoryEvidenceError"
  readonly reasonCode: EvidenceReason

  constructor(reasonCode: EvidenceReason) {
    super("Discord thread-member directory requires complete current authority and bounded membership evidence")
    this.reasonCode = EVIDENCE_REASONS.includes(reasonCode) ? reasonCode : "page-evidence"
  }
}

export interface ThreadMemberDirectoryListOptions extends RequestOptions {
  afterUserId?: string
  limit?: number
}

export interface ThreadMemberDirectoryServiceOptions {
  client: Pick<DiscordClient, "listThreadMemberDirectory">
  getThreadStateAudit(
    applicationId: string,
    botId: string,
    guildId: string,
    threadId: string,
    options: RequestOptions,
  ): Promise<ThreadStateAuditResult>
  policy: { assertThreadMemberDirectoryAllowed(guildId: string, threadId: string): void }
}

export interface ThreadMemberDirectoryResult {
  applicationId: string
  botId: string
  guildId: string
  members: DiscordThreadMemberDirectoryRecord[]
  page: {
    afterUserId: string | null
    consistency: "non-atomic-page-observation"
    exhausted: boolean
    nextAfterUserId: string | null
    requestedLimit: number
    returned: number
    snapshotComplete: false
  }
  parentId: string
  privacy: {
    embeddedGuildMembers: "received-and-discarded"
    embeddedMembersDiscarded: number
    enumeration: "one-bounded-page"
    persistence: "none"
    profiles: "omitted"
    rawPayloadExposed: false
  }
  runtime: { elapsedMs: number }
  schemaVersion: number
  status: "ok"
  threadId: string
  warnings: string[]
}

async function readDirectoryEvidence<T>(
  read: () => Promise<T>,
  reasonCode: "audit-evidence" | "page-evidence",
): Promise<T> {
  try {
    return await read()
  } catch (error) {
    if (error instanceof ThreadGovernanceEvidenceError) throw new ThreadMemberDirectoryEvidenceError(reasonCode)
    throw error
  }
}

function snowflake(value: unknown): value is string {
  return typeof value === "string" && DISCORD_SNOWFLAKE_PATTERN.test(value)
    && BigInt(value) >= 1n && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

function exactObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).every((key) => keys.includes(key))
}

function timestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length > TIMESTAMP_MAX_CHARACTERS || !TIMESTAMP_PATTERN.test(value)
    || Number.isNaN(Date.parse(value))) return false
  const date = value.slice(0, 10)
  const calendar = new Date(`${date}T00:00:00.000Z`)
  return !Number.isNaN(calendar.getTime()) && calendar.toISOString().slice(0, 10) === date
}

function exactSnowflakes(value: unknown, maximum: number): value is string[] {
  return Array.isArray(value) && value.length <= maximum
    && Array.from(value).every(snowflake) && new Set(value).size === value.length
}

function canonicalSnowflakes(values: readonly string[]): string[] {
  return [...values].sort((left, right) => BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0)
}

function authoritySnapshot(
  value: ThreadStateAuditResult,
  applicationId: string,
  botId: string,
  guildId: string,
  threadId: string,
): string {
  const failure = () => new ThreadMemberDirectoryEvidenceError("audit-evidence")
  if (!value || typeof value !== "object" || Array.isArray(value) || value.status !== "ok"
    || value.applicationId !== applicationId || value.botId !== botId
    || value.guild?.id !== guildId || !snowflake(value.guild.ownerId)
    || value.thread?.id !== threadId || value.thread.guildId !== guildId
    || !snowflake(value.thread.ownerId) || !snowflake(value.thread.parentId)
    || value.parent?.id !== value.thread.parentId) throw failure()
  const thread = value.thread
  const parentType = value.parent.type
  const relationship = thread.type === "private" ? parentType === DISCORD_CHANNEL_TYPES.text
    : thread.type === "announcement" ? parentType === DISCORD_CHANNEL_TYPES.announcement
      : thread.type === "public" && [DISCORD_CHANNEL_TYPES.text, DISCORD_CHANNEL_TYPES.forum, DISCORD_CHANNEL_TYPES.media].some((type) => type === parentType)
  if (!relationship || typeof thread.archived !== "boolean" || typeof thread.locked !== "boolean"
    || !(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[]).includes(thread.autoArchiveDuration)
    || (thread.type === "private" ? typeof thread.invitable !== "boolean" : thread.invitable !== null)
    || !count(thread.unknownFieldCount) || thread.unknownMetadataFieldCount !== 0
    || thread.flags !== undefined && (!count(thread.flags) || (BigInt(thread.flags) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n)) throw failure()
  const permission = value.permission
  if (!permission || permission.allowed !== true || permission.unknownPermissionBits !== "0"
    || typeof permission.administrator !== "boolean" || typeof permission.guildOwner !== "boolean"
    || typeof permission.effectivePermissions !== "string" || !/^(0|[1-9][0-9]{0,19})$/u.test(permission.effectivePermissions)
    || !exactSnowflakes(permission.appliedRoleIds, DISCORD_LIMITS.guildRoles)
    || !Array.isArray(permission.effectivePermissionNames) || permission.effectivePermissionNames.length > DISCORD_PERMISSION_NAMES.length
    || !Array.isArray(permission.requestedPermissions) || permission.requestedPermissions.length > DISCORD_PERMISSION_NAMES.length
    || !permission.requestedPermissions.includes("VIEW_CHANNEL")
    || !Array.from(permission.requestedPermissions).every((name) => DISCORD_PERMISSION_NAMES.includes(name))
    || !Array.isArray(permission.missingPermissions) || permission.missingPermissions.length !== 0) throw failure()
  const bits = BigInt(permission.effectivePermissions)
  const names = DISCORD_PERMISSION_NAMES.filter((name) => (bits & DISCORD_PERMISSIONS[name]) !== 0n)
  if ((bits & ~ALL_KNOWN_PERMISSION_BITS) !== 0n || (bits & DISCORD_PERMISSIONS.VIEW_CHANNEL) === 0n
    || names.length !== permission.effectivePermissionNames.length
    || new Set(permission.effectivePermissionNames).size !== permission.effectivePermissionNames.length
    || !Array.from(permission.effectivePermissionNames).every((name) => names.includes(name))) throw failure()
  const membership = value.connectorMembership
  if (!membership || membership.userId !== botId || typeof membership.isMember !== "boolean"
    || !count(membership.unknownFieldCount)
    || (membership.isMember ? !timestamp(membership.joinedAt) : membership.joinedAt !== null)
    || thread.type === "private" && !membership.isMember && (bits & DISCORD_PERMISSIONS.MANAGE_THREADS) === 0n) throw failure()
  const privacy = value.privacy
  if (!privacy || privacy.embeddedGuildMembers !== "never-requested" || privacy.enumeration !== "none"
    || privacy.persistence !== "content-free-outcomes-only" || privacy.rawPayloadExposed !== false) throw failure()
  return JSON.stringify({
    applicationId,
    botId,
    guild: { id: guildId, ownerId: value.guild.ownerId },
    parent: { id: value.parent.id, type: parentType },
    thread: { id: threadId, ownerId: thread.ownerId, parentId: thread.parentId, type: thread.type,
      archived: thread.archived, locked: thread.locked, autoArchiveDuration: thread.autoArchiveDuration, invitable: thread.invitable },
    permission: { administrator: permission.administrator, guildOwner: permission.guildOwner,
      effectivePermissions: permission.effectivePermissions, appliedRoleIds: canonicalSnowflakes(permission.appliedRoleIds) },
    connectorPrivateMembership: thread.type === "private" && (bits & DISCORD_PERMISSIONS.MANAGE_THREADS) === 0n ? membership.isMember : null,
    privacy: { embeddedGuildMembers: privacy.embeddedGuildMembers, enumeration: privacy.enumeration,
      persistence: privacy.persistence, rawPayloadExposed: privacy.rawPayloadExposed },
  })
}

function exactPage(
  value: DiscordThreadMemberDirectoryPage,
  threadId: string,
  limit: number,
  afterUserId?: string,
): DiscordThreadMemberDirectoryPage {
  const failure = () => new ThreadMemberDirectoryEvidenceError("page-evidence")
  if (!exactObject(value, PAGE_KEYS) || !Array.isArray(value.members) || value.members.length > limit
    || value.pagination !== "page-observation-not-snapshot" || !count(value.embeddedMembersDiscarded)
    || value.embeddedMembersDiscarded > value.members.length) throw failure()
  let previous = afterUserId ? BigInt(afterUserId) : 0n
  const members = Array.from(value.members, (candidate) => {
    if (!exactObject(candidate, MEMBER_KEYS) || candidate.threadId !== threadId || !snowflake(candidate.userId)
      || !timestamp(candidate.joinedAt) || !count(candidate.flags) || !count(candidate.unknownFieldCount)
      || BigInt(candidate.userId) <= previous) throw failure()
    previous = BigInt(candidate.userId)
    return { threadId, userId: candidate.userId, joinedAt: candidate.joinedAt, flags: candidate.flags, unknownFieldCount: candidate.unknownFieldCount }
  })
  const nextAfterUserId = members.at(-1)?.userId ?? null
  if (value.nextAfterUserId !== nextAfterUserId) throw failure()
  return { members, nextAfterUserId, pagination: "page-observation-not-snapshot", embeddedMembersDiscarded: value.embeddedMembersDiscarded }
}

export class ThreadMemberDirectoryService {
  readonly #client: ThreadMemberDirectoryServiceOptions["client"]
  readonly #getThreadStateAudit: ThreadMemberDirectoryServiceOptions["getThreadStateAudit"]
  readonly #policy: ThreadMemberDirectoryServiceOptions["policy"]

  constructor(options: ThreadMemberDirectoryServiceOptions) {
    this.#client = options.client
    this.#getThreadStateAudit = options.getThreadStateAudit
    this.#policy = options.policy
  }

  async list(
    applicationId: string,
    botId: string,
    guildMembersIntentStatus: "enabled" | "disabled" | "unknown",
    guildId: string,
    threadId: string,
    options: ThreadMemberDirectoryListOptions = {},
  ): Promise<ThreadMemberDirectoryResult> {
    const started = performance.now()
    if (![applicationId, botId, guildId, threadId].every(snowflake)) throw new RangeError("Thread-member directory IDs must be exact positive Discord snowflakes")
    if (!options || typeof options !== "object" || Array.isArray(options)
      || !Object.keys(options).every((key) => (OPTION_KEYS as readonly string[]).includes(key))) throw new RangeError("Thread-member directory options must contain only limit, afterUserId, and signal")
    if (options.signal !== undefined && !(options.signal instanceof AbortSignal)) throw new RangeError("Thread-member directory signal must be an AbortSignal")
    const limit = options.limit === undefined ? THREAD_MEMBER_DIRECTORY_LIMITS.defaultLimit : options.limit
    if (!Number.isInteger(limit) || limit < 1 || limit > THREAD_MEMBER_DIRECTORY_LIMITS.maxLimit) throw new RangeError(`Thread-member directory limit must be an integer between 1 and ${THREAD_MEMBER_DIRECTORY_LIMITS.maxLimit}`)
    if (options.afterUserId !== undefined && !snowflake(options.afterUserId)) throw new RangeError("Thread-member directory cursor must be an exact positive Discord user snowflake")
    if (guildMembersIntentStatus !== "enabled") throw new ThreadMemberDirectoryEvidenceError("intent-required")
    const requestOptions: RequestOptions = options.signal === undefined ? {} : { signal: options.signal }
    options.signal?.throwIfAborted()
    this.#policy.assertThreadMemberDirectoryAllowed(guildId, threadId)
    const before = await readDirectoryEvidence(() => this.#getThreadStateAudit(applicationId, botId, guildId, threadId, requestOptions), "audit-evidence")
    const beforeSnapshot = authoritySnapshot(before, applicationId, botId, guildId, threadId)
    options.signal?.throwIfAborted()
    const rawPage = await readDirectoryEvidence(() => this.#client.listThreadMemberDirectory(threadId, {
      ...requestOptions,
      limit,
      ...(options.afterUserId === undefined ? {} : { afterUserId: options.afterUserId }),
    }), "page-evidence")
    const page = exactPage(rawPage, threadId, limit, options.afterUserId)
    options.signal?.throwIfAborted()
    this.#policy.assertThreadMemberDirectoryAllowed(guildId, threadId)
    const after = await readDirectoryEvidence(() => this.#getThreadStateAudit(applicationId, botId, guildId, threadId, requestOptions), "audit-evidence")
    options.signal?.throwIfAborted()
    if (authoritySnapshot(after, applicationId, botId, guildId, threadId) !== beforeSnapshot) throw new ThreadMemberDirectoryEvidenceError("authority-changed")
    return {
      applicationId,
      botId,
      guildId,
      members: page.members,
      page: { afterUserId: options.afterUserId ?? null, consistency: "non-atomic-page-observation",
        exhausted: page.members.length === 0, nextAfterUserId: page.nextAfterUserId, requestedLimit: limit,
        returned: page.members.length, snapshotComplete: false },
      parentId: before.parent.id,
      privacy: { embeddedGuildMembers: "received-and-discarded", embeddedMembersDiscarded: page.embeddedMembersDiscarded,
        enumeration: "one-bounded-page", persistence: "none", profiles: "omitted", rawPayloadExposed: false },
      runtime: { elapsedMs: Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(performance.now() - started))) },
      schemaVersion: SCHEMA_VERSION,
      status: "ok",
      threadId,
      warnings: ["Each page is a non-atomic observation of explicit membership and does not prove snapshot completeness, access, presence, reads, or notification delivery", "Archived-thread directory behavior has not been verified live"],
    }
  }
}
