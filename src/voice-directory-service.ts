import { DISCORD_CHANNEL_FLAGS, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, DISCORD_SNOWFLAKE_PATTERN, SCHEMA_VERSION } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { FINITE_VOICE_DIRECTORY_LIMITS, type FiniteVoiceDirectoryInput, type FiniteVoiceDirectorySnapshot } from "./finite-voice-directory.js"
import { ALL_KNOWN_PERMISSION_BITS, evaluatePrincipalPermissions } from "./permissions.js"
import { DiscordRoleEvidenceError, normalizeDiscordRoleInventory } from "./role-administration-service.js"
import type { DiscordChannel, RequestOptions } from "./types.js"

const EVIDENCE_REASONS = ["authority-evidence", "permission-denied", "authority-changed", "snapshot-evidence"] as const
const REQUIRED_PERMISSIONS = ["VIEW_CHANNEL", "CONNECT"] as const
const SNAPSHOT_KEYS = ["guildId", "channelId", "baselineSequence", "receivedAt", "source", "coverage", "currentOccupancyVerified", "occupants"] as const
const OCCUPANT_KEYS = ["userId", "serverMute", "serverDeaf", "selfMute", "selfDeaf", "suppressed"] as const
const OCCUPANT_FLAGS = ["serverMute", "serverDeaf", "selfMute", "selfDeaf", "suppressed"] as const
const MAX_TIMESTAMP_CHARACTERS = 64
const TIMESTAMP_PATTERN = /^([0-9]{4}-[0-9]{2}-[0-9]{2})T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})$/u

export type VoiceDirectoryEvidenceReason = typeof EVIDENCE_REASONS[number]

export class VoiceDirectoryEvidenceError extends Error {
  override name = "VoiceDirectoryEvidenceError"
  readonly reasonCode: VoiceDirectoryEvidenceReason

  constructor(reasonCode: VoiceDirectoryEvidenceReason) {
    super("Discord voice directory requires complete matching authority and bounded baseline evidence")
    this.reasonCode = EVIDENCE_REASONS.includes(reasonCode) ? reasonCode : "snapshot-evidence"
  }
}

export interface VoiceDirectoryServiceOptions {
  client: Pick<DiscordClient, "getGuild" | "getGuildMember" | "getGuildRoles" | "getChannel">
  policy: { assertVoiceDirectoryAllowed(guildId: string, channelId: string): void }
  collector: { collect(input: FiniteVoiceDirectoryInput): Promise<FiniteVoiceDirectorySnapshot> }
}

export interface VoiceDirectoryResult extends FiniteVoiceDirectorySnapshot {
  applicationId: string
  botId: string
  channelType: 2 | 13
  parentId: string | null
  status: "ok"
  schemaVersion: number
  authority: {
    checkedBeforeAndAfter: true
    requiredPermissions: ["VIEW_CHANNEL", "CONNECT"]
    consistency: "matching-authority-observations"
  }
  privacy: { persistence: "none"; profiles: "omitted"; rawPayloadExposed: false }
  runtime: { elapsedMs: number }
  warnings: string[]
}

interface AuthorityProof {
  channelType: 2 | 13
  parentId: string | null
  canonical: string
}

function evidence(reason: VoiceDirectoryEvidenceReason = "authority-evidence"): VoiceDirectoryEvidenceError {
  return new VoiceDirectoryEvidenceError(reason)
}

function snowflake(value: unknown): value is string {
  return typeof value === "string" && DISCORD_SNOWFLAKE_PATTERN.test(value)
    && BigInt(value) > 0n && BigInt(value) <= DISCORD_SNOWFLAKE_MAX && BigInt(value).toString() === value
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function exactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key))
}

function bits(value: unknown): value is string {
  return typeof value === "string" && /^(0|[1-9][0-9]{0,19})$/u.test(value)
    && BigInt(value) <= DISCORD_SNOWFLAKE_MAX && (BigInt(value) & ~ALL_KNOWN_PERMISSION_BITS) === 0n
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

function timestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MAX_TIMESTAMP_CHARACTERS || !TIMESTAMP_PATTERN.test(value)
    || Number.isNaN(Date.parse(value))) return false
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`).toISOString().slice(0, 10) === value.slice(0, 10)
}

function compareIds(left: string, right: string): number {
  return BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0
}

function snapshot(value: FiniteVoiceDirectorySnapshot, guildId: string, channelId: string): FiniteVoiceDirectorySnapshot {
  const failure = () => evidence("snapshot-evidence")
  if (!exactRecord(value, SNAPSHOT_KEYS) || value.guildId !== guildId || value.channelId !== channelId
    || value.source !== "discord-gateway-guild-create" || value.coverage !== "finite-gateway-baseline"
    || value.currentOccupancyVerified !== false || !count(value.baselineSequence) || !timestamp(value.receivedAt)
    || !Array.isArray(value.occupants) || value.occupants.length > FINITE_VOICE_DIRECTORY_LIMITS.occupants) throw failure()
  const seen = new Set<string>()
  const occupants = Array.from(value.occupants, (row) => {
    if (!exactRecord(row, OCCUPANT_KEYS) || !snowflake(row.userId) || seen.has(row.userId)
      || OCCUPANT_FLAGS.some((flag) => row[flag] !== null && typeof row[flag] !== "boolean")) throw failure()
    seen.add(row.userId)
    return {
      userId: row.userId,
      serverMute: row.serverMute as boolean | null,
      serverDeaf: row.serverDeaf as boolean | null,
      selfMute: row.selfMute as boolean | null,
      selfDeaf: row.selfDeaf as boolean | null,
      suppressed: row.suppressed as boolean | null,
    }
  }).sort((left, right) => compareIds(left.userId, right.userId))
  return { guildId, channelId, source: "discord-gateway-guild-create", coverage: "finite-gateway-baseline",
    currentOccupancyVerified: false, baselineSequence: value.baselineSequence, receivedAt: value.receivedAt, occupants }
}

export class VoiceDirectoryService {
  readonly #client: VoiceDirectoryServiceOptions["client"]
  readonly #policy: VoiceDirectoryServiceOptions["policy"]
  readonly #collector: VoiceDirectoryServiceOptions["collector"]

  constructor(options: VoiceDirectoryServiceOptions) {
    this.#client = options.client
    this.#policy = options.policy
    this.#collector = options.collector
  }

  async #authority(botId: string, guildId: string, channelId: string, options: RequestOptions): Promise<AuthorityProof> {
    options.signal?.throwIfAborted()
    this.#policy.assertVoiceDirectoryAllowed(guildId, channelId)
    let guild, member, roles, channel: DiscordChannel
    try {
      [guild, member, roles, channel] = await Promise.all([
        this.#client.getGuild(guildId, options), this.#client.getGuildMember(guildId, botId, options),
        this.#client.getGuildRoles(guildId, options), this.#client.getChannel(channelId, options),
      ])
    } catch (error) {
      if (error instanceof DiscordRoleEvidenceError) throw evidence()
      throw error
    }
    if (!record(guild) || guild.id !== guildId || !snowflake(guild.owner_id)
      || !record(member) || !record(member.user) || member.user.id !== botId || member.user.bot !== true
      || !Array.isArray(member.roles) || member.roles.length > DISCORD_LIMITS.guildRoles
      || !Array.from(member.roles).every(snowflake) || new Set(member.roles).size !== member.roles.length
      || (member.pending !== undefined && typeof member.pending !== "boolean") || member.pending === true
      || (member.communication_disabled_until !== undefined && member.communication_disabled_until !== null
        && !timestamp(member.communication_disabled_until))) throw evidence()
    if (!Array.isArray(roles) || !Array.from(roles).every((role) => record(role) && snowflake(role.id)
      && bits(role.permissions) && count(role.position) && count(role.flags))) throw evidence()
    let normalized
    try { normalized = normalizeDiscordRoleInventory(roles, guildId) } catch (error) {
      if (error instanceof DiscordRoleEvidenceError) throw evidence()
      throw error
    }
    if (normalized.some((role) => role.unknownPermissionBits !== "0")) throw evidence()
    const roleIds = new Set(normalized.map(({ id }) => id))
    if (member.roles.some((id) => !roleIds.has(id) || id === guildId)) throw evidence()
    if (!record(channel) || channel.id !== channelId || channel.guild_id !== guildId
      || (channel.type !== 2 && channel.type !== 13) || !count(channel.flags)
      || (BigInt(channel.flags) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n
      || (channel.parent_id !== null && (!snowflake(channel.parent_id) || channel.parent_id === channelId))
      || !Array.isArray(channel.permission_overwrites) || channel.permission_overwrites.length > DISCORD_LIMITS.channelPermissionOverwrites) throw evidence()
    const seen = new Set<string>()
    const overwrites = Array.from(channel.permission_overwrites, (overwrite) => {
      if (!exactRecord(overwrite, ["id", "type", "allow", "deny"]) || !snowflake(overwrite.id)
        || (overwrite.type !== 0 && overwrite.type !== 1) || (overwrite.type === 0 && !roleIds.has(overwrite.id))
        || !bits(overwrite.allow) || !bits(overwrite.deny) || (BigInt(overwrite.allow) & BigInt(overwrite.deny)) !== 0n
        || seen.has(`${overwrite.type}:${overwrite.id}`)) throw evidence()
      seen.add(`${overwrite.type}:${overwrite.id}`)
      return { id: overwrite.id, type: overwrite.type, allow: overwrite.allow, deny: overwrite.deny }
    }).sort((left, right) => left.type - right.type || compareIds(left.id, right.id))
    const permission = evaluatePrincipalPermissions({
      channel, permissionChannel: channel, guildId, guildOwnerId: guild.owner_id, roles,
      subject: { id: botId, kind: "member", member }, requestedPermissions: [...REQUIRED_PERMISSIONS],
    })
    if (permission.confidence !== "complete" || permission.unknownPermissionBits !== "0" || permission.allowed === null) throw evidence()
    if (permission.allowed !== true || permission.ineffectivePermissions.length !== 0) throw evidence("permission-denied")
    return {
      channelType: channel.type,
      parentId: channel.parent_id,
      canonical: JSON.stringify({
        botId, guildId, ownerId: guild.owner_id,
        channel: { id: channelId, type: channel.type, parentId: channel.parent_id, flags: channel.flags, overwrites },
        member: { roleIds: [...member.roles].sort(compareIds), pending: member.pending ?? false,
          communicationDisabledUntil: member.communication_disabled_until ?? null },
        roles: normalized.map((role) => ({ id: role.id, permissions: role.permissions, position: role.position,
          managed: role.managed })).sort((left, right) => compareIds(left.id, right.id)),
        permission: { effectivePermissions: permission.effectivePermissions, administrator: permission.administrator, guildOwner: permission.guildOwner },
      }),
    }
  }

  async list(applicationId: string, botId: string, guildId: string, channelId: string, options: RequestOptions = {}): Promise<VoiceDirectoryResult> {
    const started = performance.now()
    if (![applicationId, botId, guildId, channelId].every(snowflake)) throw new RangeError("Voice directory IDs must be exact positive Discord snowflakes")
    if (!record(options) || Object.keys(options).some((key) => key !== "signal")
      || (options.signal !== undefined && !(options.signal instanceof AbortSignal))) throw new RangeError("Voice directory options must contain only an AbortSignal")
    options.signal?.throwIfAborted()
    const before = await this.#authority(botId, guildId, channelId, options)
    options.signal?.throwIfAborted()
    const observed = snapshot(await this.#collector.collect({ applicationId, botId, guildId, channelId,
      channelType: before.channelType, parentId: before.parentId, ...(options.signal ? { signal: options.signal } : {}) }), guildId, channelId)
    const after = await this.#authority(botId, guildId, channelId, options)
    if (before.canonical !== after.canonical) throw evidence("authority-changed")
    options.signal?.throwIfAborted()
    return { ...observed, applicationId, botId, channelType: before.channelType, parentId: before.parentId,
      status: "ok", schemaVersion: SCHEMA_VERSION,
      authority: { checkedBeforeAndAfter: true, requiredPermissions: [...REQUIRED_PERMISSIONS], consistency: "matching-authority-observations" },
      privacy: { persistence: "none", profiles: "omitted", rawPayloadExposed: false },
      runtime: { elapsedMs: Math.max(0, performance.now() - started) },
      warnings: ["This finite Gateway baseline is not an atomic or current occupancy guarantee", "Voice membership can change during collection and authority checks",
        "Discord Gateway can send incidental guild and member profile data, which is discarded without persistence"],
    }
  }
}
