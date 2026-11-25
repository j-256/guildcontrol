import { types as utilTypes } from "node:util"
import { parseStrictConfigJson } from "./config-document.js"
import { DISCORD_CHANNEL_TYPES, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import type { DiscordChannel, DiscordRole, RequestOptions } from "./types.js"

export const GUILD_OVERVIEW_LIMITS = Object.freeze({
  defaultMemberPages: 10,
  maxMemberPages: 100,
  memberPageSize: 1_000,
  guildResponseBytes: 262_144,
  memberResponseBytes: 8_388_608,
  channelResponseBytes: 8_388_608,
  roleResponseBytes: 1_048_576,
})

export const GUILD_OVERVIEW_WARNINGS = Object.freeze([
  "Independent Discord HTTP observations can change during collection. This overview is not an atomic snapshot.",
] as const)

export const GUILD_OVERVIEW_FAILURE_CODES = ["provider-unavailable", "invalid-evidence"] as const
export type GuildOverviewFailureCode = typeof GUILD_OVERVIEW_FAILURE_CODES[number]
export type GuildOverviewPremiumTier = 0 | 1 | 2 | 3

export interface GuildOverviewRequest {
  guildId: string
  includeMemberTypes?: boolean
  memberPageLimit?: number
}

export type NormalizedGuildOverviewRequest = Readonly<{ guildId: string } & (
  { includeMemberTypes: false } | { includeMemberTypes: true; memberPageLimit: number }
)>

export interface GuildOverviewMetricsEvidence {
  readonly guildId: string
  readonly premiumTier: GuildOverviewPremiumTier
  readonly premiumSubscriptionCount: number | null
  readonly approximateMemberCount: number | null
  readonly approximatePresenceCount: number | null
}

export interface GuildOverviewMemberEvidence {
  readonly userId: string
  readonly bot: boolean | null
}

export interface GuildOverviewUnavailableSection {
  status: "unavailable"
  failureCode: GuildOverviewFailureCode
}

export type GuildOverviewMetricsSection = GuildOverviewUnavailableSection | (
  { status: "observed"; createdAt: string } & Omit<GuildOverviewMetricsEvidence, "guildId">
)

export type GuildOverviewChannelsSection = GuildOverviewUnavailableSection | {
  status: "observed"
  total: number
  byType: Array<{ type: number; count: number }>
  completeness: "visibility-bounded"
  scope: "configured-policy-and-discord-visibility"
  threadsIncluded: false
}

export type GuildOverviewRolesSection = GuildOverviewUnavailableSection | {
  status: "observed"
  inventoryCount: number
  excludingEveryone: number
}

export interface GuildOverviewMemberCounts {
  observedMembers: number
  bots: number
  nonBots: number
  unknownBotClassification: number
}

interface GuildOverviewMemberWindow {
  requestedPageLimit: number
  pagesRead: number
}

export type GuildOverviewMemberTypesSection =
  | { status: "not-requested" }
  | ({ status: "observed"; completeness: "exhausted" | "limit-reached" } & GuildOverviewMemberWindow & GuildOverviewMemberCounts)
  | (GuildOverviewUnavailableSection & { completeness: "unavailable" } & GuildOverviewMemberWindow
    & (GuildOverviewMemberCounts | { [K in keyof GuildOverviewMemberCounts]: null }))

export interface GuildOverviewResult {
  schemaVersion: typeof SCHEMA_VERSION
  status: "ok"
  applicationId: string
  botUserId: string
  guildId: string
  startedAt: string
  finishedAt: string
  atomic: false
  warnings: typeof GUILD_OVERVIEW_WARNINGS
  metrics: GuildOverviewMetricsSection
  channels: GuildOverviewChannelsSection
  roles: GuildOverviewRolesSection
  memberTypes: GuildOverviewMemberTypesSection
}

const DISCORD_EPOCH_MS = 1_420_070_400_000n
const SNOWFLAKE_TIMESTAMP_SHIFT = 22n
const MISSING = Symbol("missing-overview-evidence")
const ABORTED = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
const REQUEST_KEYS = new Set(["guildId", "includeMemberTypes", "memberPageLimit"])

// Share the exact uint64 string bound with the published MCP schema
const SNOWFLAKE_MAX_DIGITS = DISCORD_SNOWFLAKE_MAX.toString()
const shortSnowflakes = `[1-9][0-9]{0,${SNOWFLAKE_MAX_DIGITS.length - 2}}`
const sameLengthSnowflakes = Array.from(SNOWFLAKE_MAX_DIGITS).flatMap((digit, index) => {
  const lower = index === 0 ? 1 : 0
  const upper = Number(digit) - 1
  if (upper < lower) return []
  const digitPattern = upper === lower ? String(lower) : `[${lower}-${upper}]`
  const remaining = SNOWFLAKE_MAX_DIGITS.length - index - 1
  return [SNOWFLAKE_MAX_DIGITS.slice(0, index) + digitPattern + (remaining ? `[0-9]{${remaining}}` : "")]
})
export const GUILD_OVERVIEW_ID_PATTERN = new RegExp(
  `^(?:${[shortSnowflakes, ...sameLengthSnowflakes, SNOWFLAKE_MAX_DIGITS].join("|")})(?![\\s\\S])`,
  "u",
)

export class GuildOverviewEvidenceError extends Error {
  override name = "GuildOverviewEvidenceError"

  constructor() {
    super("Discord guild overview evidence is invalid")
  }
}

function invalidEvidence(): never {
  throw new GuildOverviewEvidenceError()
}

function plainRecord(value: unknown): value is object {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function evidenceRecord(value: unknown): object {
  if (!plainRecord(value)) invalidEvidence()
  return value
}

function selected(record: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key)
  if (!descriptor) {
    if (key in record) invalidEvidence()
    return MISSING
  }
  if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) invalidEvidence()
  return descriptor.value
}

function assertExactFields(record: object, fields: readonly string[]): void {
  if (Reflect.ownKeys(record).length !== fields.length || fields.some(key => !Object.hasOwn(record, key))) invalidEvidence()
}

function requiredCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) invalidEvidence()
  return value
}

export function canonicalGuildOverviewId(value: unknown): string {
  if (typeof value !== "string" || value.length > SNOWFLAKE_MAX_DIGITS.length || !GUILD_OVERVIEW_ID_PATTERN.test(value)) invalidEvidence()
  return value
}

export function guildOverviewCreatedAt(guildId: string): string {
  return new Date(Number((BigInt(guildId) >> SNOWFLAKE_TIMESTAMP_SHIFT) + DISCORD_EPOCH_MS)).toISOString()
}

export function normalizeGuildOverviewRequest(value: unknown): NormalizedGuildOverviewRequest {
  try {
    if (!plainRecord(value) || Reflect.ownKeys(value).some(key => typeof key !== "string" || !REQUEST_KEYS.has(key))) invalidEvidence()
    const guildId = canonicalGuildOverviewId(selected(value, "guildId"))
    const includeMemberTypes = selected(value, "includeMemberTypes")
    const memberPageLimit = selected(value, "memberPageLimit")
    if (includeMemberTypes === true) {
      const limit = memberPageLimit === MISSING ? GUILD_OVERVIEW_LIMITS.defaultMemberPages : requiredCount(memberPageLimit)
      if (limit < 1 || limit > GUILD_OVERVIEW_LIMITS.maxMemberPages) invalidEvidence()
      return Object.freeze({ guildId, includeMemberTypes: true, memberPageLimit: limit })
    }
    if ((includeMemberTypes !== MISSING && includeMemberTypes !== false) || memberPageLimit !== MISSING) invalidEvidence()
    return Object.freeze({ guildId, includeMemberTypes: false })
  } catch {
    throw new RangeError("Discord guild overview request requires an exact guild ID and a bounded page limit only for an explicit member-type request")
  }
}

export function assertGuildOverviewNotAborted(options: Readonly<RequestOptions>): void {
  if (options.signal && Reflect.apply(ABORTED, options.signal, [])) {
    throw new DOMException("Discord guild overview was aborted", "AbortError")
  }
}

export function parseGuildOverviewJson(value: string): unknown {
  try {
    return parseStrictConfigJson(value.endsWith("\n") ? value : `${value}\n`)
  } catch {
    return invalidEvidence()
  }
}

const RAW_METRIC_FIELDS = ["id", "premium_tier", "premium_subscription_count", "approximate_member_count", "approximate_presence_count"] as const
const METRIC_FIELDS = ["guildId", "premiumTier", "premiumSubscriptionCount", "approximateMemberCount", "approximatePresenceCount"] as const

function projectMetrics(value: unknown, expectedGuildId: string, native: boolean): Readonly<GuildOverviewMetricsEvidence> {
  const record = evidenceRecord(value)
  const [id, tier, boost, members, presence] = native ? RAW_METRIC_FIELDS : METRIC_FIELDS
  if (!native) assertExactFields(record, METRIC_FIELDS)
  const guildId = canonicalGuildOverviewId(selected(record, id))
  if (guildId !== expectedGuildId) invalidEvidence()
  const premiumTier = selected(record, tier)
  if (premiumTier !== 0 && premiumTier !== 1 && premiumTier !== 2 && premiumTier !== 3 || Object.is(premiumTier, -0)) invalidEvidence()
  function metric(key: string): number | null {
    const current = selected(record, key)
    if (native ? current === MISSING : current === null) return null
    return requiredCount(current)
  }
  return Object.freeze({
    guildId, premiumTier,
    premiumSubscriptionCount: metric(boost),
    approximateMemberCount: metric(members),
    approximatePresenceCount: metric(presence),
  })
}

export function projectGuildOverviewMetrics(value: unknown, expectedGuildId: string): Readonly<GuildOverviewMetricsEvidence> {
  return projectMetrics(value, expectedGuildId, true)
}

export function validateGuildOverviewMetrics(value: unknown, expectedGuildId: string): Readonly<GuildOverviewMetricsEvidence> {
  return projectMetrics(value, expectedGuildId, false)
}

const MEMBER_FIELDS = ["userId", "bot"] as const

function memberPage(value: unknown, after: string | undefined, native: boolean): readonly Readonly<GuildOverviewMemberEvidence>[] {
  if (utilTypes.isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || value.length > GUILD_OVERVIEW_LIMITS.memberPageSize || Reflect.ownKeys(value).length !== value.length + 1) invalidEvidence()
  let cursor = after === undefined ? 0n : BigInt(canonicalGuildOverviewId(after))
  const members: GuildOverviewMemberEvidence[] = []
  for (let index = 0; index < value.length; index++) {
    const row = evidenceRecord(selected(value, String(index)))
    if (!native) assertExactFields(row, MEMBER_FIELDS)
    const user = native ? evidenceRecord(selected(row, "user")) : row
    const userId = canonicalGuildOverviewId(selected(user, native ? "id" : "userId"))
    const id = BigInt(userId)
    if (id <= cursor) invalidEvidence()
    cursor = id
    const flag = selected(user, "bot")
    if (typeof flag !== "boolean" && flag !== (native ? MISSING : null)) invalidEvidence()
    const bot = typeof flag === "boolean" ? flag : null
    members.push(Object.freeze({ userId, bot }))
  }
  return Object.freeze(members)
}

export function projectGuildOverviewMemberPage(value: unknown, after: string | undefined): readonly Readonly<GuildOverviewMemberEvidence>[] {
  return memberPage(value, after, true)
}

export function validateGuildOverviewMemberPage(value: unknown, after: string | undefined): readonly Readonly<GuildOverviewMemberEvidence>[] {
  return memberPage(value, after, false)
}

function assertGuildOverviewRoleGuild(row: object, guildId: string): void {
  for (const key of ["guild_id", "guildId"]) {
    const marker = selected(row, key)
    if (marker !== MISSING && canonicalGuildOverviewId(marker) !== guildId) invalidEvidence()
  }
  const guild = selected(row, "guild")
  if (guild !== MISSING && canonicalGuildOverviewId(selected(evidenceRecord(guild), "id")) !== guildId) invalidEvidence()
}

const NON_GUILD_DIRECT_TYPES = new Set<number>([DISCORD_CHANNEL_TYPES.dm, DISCORD_CHANNEL_TYPES.groupDm,
  DISCORD_CHANNEL_TYPES.announcementThread, DISCORD_CHANNEL_TYPES.publicThread, DISCORD_CHANNEL_TYPES.privateThread])

export function guildOverviewDirectChannelType(value: unknown): number {
  const type = requiredCount(value)
  if (NON_GUILD_DIRECT_TYPES.has(type)) invalidEvidence()
  return type
}

function projectInventory<T>(value: unknown, maximum: number, row: (record: object) => T): T[] {
  if (utilTypes.isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || value.length > maximum || Reflect.ownKeys(value).length !== value.length + 1) invalidEvidence()
  const inventory: T[] = []
  for (let index = 0; index < value.length; index++) {
    inventory.push(row(evidenceRecord(selected(value, String(index)))))
  }
  return inventory
}

export function projectGuildOverviewChannelInventory(value: unknown, guildId: string): DiscordChannel[] {
  return projectInventory(value, DISCORD_LIMITS.guildChannels, row => {
    const id = canonicalGuildOverviewId(selected(row, "id"))
    const type = guildOverviewDirectChannelType(selected(row, "type"))
    const guild = selected(row, "guild_id")
    if (guild !== MISSING && guild !== guildId) invalidEvidence()
    const parent = selected(row, "parent_id")
    const position = selected(row, "position")
    return {
      id, type, guild_id: guildId,
      ...(parent === MISSING ? {} : { parent_id: parent === null ? null : canonicalGuildOverviewId(parent) }),
      ...(position === MISSING ? {} : { position: requiredCount(position) }),
    }
  })
}

const ROLE_INVENTORY_OPTIONAL_FIELDS = ["color", "colors", "flags", "hoist", "icon", "mentionable", "tags", "unicode_emoji"] as const

export function projectGuildOverviewRoleInventory(value: unknown, guildId: string): DiscordRole[] {
  return projectInventory(value, DISCORD_LIMITS.guildRoles, row => {
    assertGuildOverviewRoleGuild(row, guildId)
    const id = canonicalGuildOverviewId(selected(row, "id"))
    const name = selected(row, "name")
    const permissions = selected(row, "permissions")
    const position = requiredCount(selected(row, "position"))
    const managed = selected(row, "managed")
    if (typeof name !== "string" || typeof permissions !== "string" || typeof managed !== "boolean") invalidEvidence()
    // The existing normalized role inventory validates these optional role fields and the everyone anchor
    const optional: Record<string, unknown> = Object.create(null) as Record<string, unknown>
    for (const key of ROLE_INVENTORY_OPTIONAL_FIELDS) {
      const field = selected(row, key)
      if (field !== MISSING) optional[key] = field
    }
    return { ...optional, id, name, permissions, position, managed }
  })
}
