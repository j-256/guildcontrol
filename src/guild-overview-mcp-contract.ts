import { captureChannelMoveSyncData } from "./channel-move-sync.js"
import { DISCORD_CHANNEL_TYPES, DISCORD_LIMITS, SCHEMA_VERSION } from "./constants.js"
import {
  GUILD_OVERVIEW_ACTIVE_THREAD_SCOPE,
  GUILD_OVERVIEW_FAILURE_CODES,
  GUILD_OVERVIEW_ID_PATTERN,
  GUILD_OVERVIEW_LIMITS,
  GUILD_OVERVIEW_WARNINGS,
  guildOverviewCreatedAt,
  guildOverviewDirectChannelType,
  orderedGuildOverviewThreadReasons,
  summarizeGuildOverviewActiveThreads,
  type GuildOverviewResult,
  type GuildOverviewThreadTypeCount,
  type NormalizedGuildOverviewRequest,
} from "./guild-overview.js"
import { z } from "./lazy-z.js"
import { ACTIVE_METADATA_REASONS, THREAD_DISCOVERY_LIMITS } from "./thread-discovery.js"

const { maxMemberPages, memberPageSize, maxThreadParents } = GUILD_OVERVIEW_LIMITS
const id = z.string().max(20).regex(GUILD_OVERVIEW_ID_PATTERN)
const pageLimit = z.number().int().min(1).max(maxMemberPages)
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const timestamp = z.iso.datetime({ precision: 3 })
const failureCode = z.enum(GUILD_OVERVIEW_FAILURE_CODES)

const unique = <T>(values: readonly T[]) => new Set(values).size === values.length
const activeThreadSelection = { required: ["includeActiveThreads"], properties: { includeActiveThreads: { const: true } } }

export const guildOverviewMcpInputSchema = z.strictObject({
  guildId: id.describe("Exact Discord guild ID"),
  includeMemberTypes: z.boolean().optional().describe("Defaults to false. True requires the member-directory capability, exact guild scope, and Discord's privileged Guild Members intent."),
  memberPageLimit: pageLimit.optional().describe("Defaults to 10 pages when member types are requested. Each page reads up to 1,000 member records."),
  includeActiveThreads: z.boolean().optional().describe("Defaults to false. True selects fresh active-thread counts under the existing thread-discovery guild and parent grants."),
  threadParentChannelIds: z.array(id).min(1).max(maxThreadParents).refine(unique).meta({ uniqueItems: true }).optional()
    .describe("One to ten unique, exact parent channel IDs in authored order. Required only when includeActiveThreads is true."),
}).refine(value => value.memberPageLimit === undefined || value.includeMemberTypes === true, {
  message: "A member page limit requires includeMemberTypes: true",
}).refine(value => (value.includeActiveThreads === true) === (value.threadParentChannelIds !== undefined), {
  message: "Parent channel IDs are required only with includeActiveThreads: true",
}).meta({
  allOf: [
    {
      if: { required: ["memberPageLimit"] },
      then: { required: ["includeMemberTypes"], properties: { includeMemberTypes: { const: true } } },
    },
    {
      if: activeThreadSelection,
      then: { required: ["threadParentChannelIds"] },
      else: { not: { required: ["threadParentChannelIds"] } },
    },
  ],
})

const unavailable = z.strictObject({ status: z.literal("unavailable"), failureCode })
const metrics = z.union([unavailable, z.strictObject({
  status: z.literal("observed"),
  createdAt: timestamp,
  premiumTier: z.literal([0, 1, 2, 3]),
  premiumSubscriptionCount: count.nullable(),
  approximateMemberCount: count.nullable(),
  approximatePresenceCount: count.nullable(),
})])

const channels = z.union([unavailable, z.strictObject({
  status: z.literal("observed"),
  total: count.max(DISCORD_LIMITS.guildChannels),
  byType: z.array(z.strictObject({
    type: count,
    count: count.min(1).max(DISCORD_LIMITS.guildChannels),
  })).max(DISCORD_LIMITS.guildChannels),
  completeness: z.literal("visibility-bounded"),
  scope: z.literal("configured-policy-and-discord-visibility"),
  threadsIncluded: z.literal(false),
})])

const roles = z.union([unavailable, z.strictObject({
  status: z.literal("observed"),
  inventoryCount: count.min(1).max(DISCORD_LIMITS.guildRoles),
  excludingEveryone: count.max(DISCORD_LIMITS.guildRoles - 1),
})])

const memberCount = count.max(maxMemberPages * memberPageSize)
const memberCounts = {
  observedMembers: memberCount,
  bots: memberCount,
  nonBots: memberCount,
  unknownBotClassification: memberCount,
}
const memberTypes = z.union([
  z.strictObject({ status: z.literal("not-requested") }),
  z.strictObject({
    status: z.literal("observed"),
    completeness: z.enum(["exhausted", "limit-reached"]),
    requestedPageLimit: pageLimit,
    pagesRead: pageLimit,
    ...memberCounts,
  }),
  z.strictObject({
    status: z.literal("unavailable"),
    completeness: z.literal("unavailable"),
    failureCode,
    requestedPageLimit: pageLimit,
    pagesRead: z.literal(0),
    observedMembers: z.null(),
    bots: z.null(),
    nonBots: z.null(),
    unknownBotClassification: z.null(),
  }),
  z.strictObject({
    status: z.literal("unavailable"),
    completeness: z.literal("unavailable"),
    failureCode,
    requestedPageLimit: pageLimit,
    pagesRead: pageLimit,
    ...memberCounts,
  }),
])

const threadCount = count.max(THREAD_DISCOVERY_LIMITS.array)
const threadTypes = [DISCORD_CHANNEL_TYPES.announcementThread, DISCORD_CHANNEL_TYPES.publicThread, DISCORD_CHANNEL_TYPES.privateThread] as const
const threadBucket = z.strictObject({ type: z.literal(threadTypes), count: threadCount.min(1) })
const threadBuckets = z.array(threadBucket).max(threadTypes.length)
const reason = z.enum(ACTIVE_METADATA_REASONS)
const reasons = z.array(reason).min(1).max(ACTIVE_METADATA_REASONS.length).refine(unique).meta({ uniqueItems: true })
const partialParentReasons = z.array(z.enum([
  "unsupported-metadata", "conflicting-observations", "scope-filtered", "private-membership-unverified", "membership-proof-bound",
])).min(1).max(ACTIVE_METADATA_REASONS.length - 2).refine(unique).meta({ uniqueItems: true })
const unavailableReasons = z.array(failureCode).min(1).max(GUILD_OVERVIEW_FAILURE_CODES.length).refine(unique).meta({ uniqueItems: true })
const noReasons = z.array(reason).max(0)
const noBuckets = z.array(threadBucket).max(0)
const threadParent = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("observed"), parentChannelId: id, observedCount: threadCount, byType: threadBuckets, reasons: noReasons }),
  z.strictObject({ status: z.literal("partial"), parentChannelId: id, observedCount: threadCount, byType: threadBuckets, reasons: partialParentReasons }),
  z.strictObject({ status: z.literal("unavailable"), parentChannelId: id, observedCount: z.null(), byType: noBuckets, reasons: unavailableReasons }),
])
const threadSections = {
  scope: z.literal(GUILD_OVERVIEW_ACTIVE_THREAD_SCOPE),
  archivedThreadsIncluded: z.literal(false),
  parents: z.array(threadParent).min(1).max(maxThreadParents),
}
const activeThreads = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("not-requested") }),
  z.strictObject({ ...threadSections, status: z.literal("observed"), totalObserved: threadCount, byType: threadBuckets, reasons: noReasons }),
  z.strictObject({ ...threadSections, status: z.literal("partial"), totalObserved: threadCount, byType: threadBuckets, reasons }),
  z.strictObject({ ...threadSections, status: z.literal("unavailable"), totalObserved: z.null(), byType: noBuckets, reasons: unavailableReasons }),
])

export const guildOverviewMcpOutputSchema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  status: z.literal("ok"),
  applicationId: id,
  botUserId: id,
  guildId: id,
  startedAt: timestamp,
  finishedAt: timestamp,
  atomic: z.literal(false),
  warnings: z.tuple([z.literal(GUILD_OVERVIEW_WARNINGS[0])]),
  metrics, channels, roles, memberTypes, activeThreads,
})

function validMemberCounts(member: GuildOverviewResult["memberTypes"], request: NormalizedGuildOverviewRequest): boolean {
  if (!request.includeMemberTypes) return member.status === "not-requested"
  if (member.status === "not-requested" || member.requestedPageLimit !== request.memberPageLimit || member.pagesRead > member.requestedPageLimit) return false
  if (member.observedMembers === null) return member.status === "unavailable" && member.pagesRead === 0
  const { observedMembers, bots, nonBots, unknownBotClassification, pagesRead } = member
  if (observedMembers !== bots + nonBots + unknownBotClassification) return false
  const fullPageCount = pagesRead * memberPageSize
  switch (member.completeness) {
    case "exhausted": return observedMembers >= fullPageCount - memberPageSize && observedMembers < fullPageCount
    case "limit-reached": return pagesRead === member.requestedPageLimit && observedMembers === fullPageCount
    case "unavailable": return pagesRead < member.requestedPageLimit && observedMembers === fullPageCount
  }
}

function validThreadBuckets(buckets: readonly GuildOverviewThreadTypeCount[], expectedTotal: number | null): boolean {
  let previous = -1
  let total = 0
  for (const bucket of buckets) {
    if (bucket.type <= previous) return false
    total += bucket.count
    previous = bucket.type
  }
  return total === (expectedTotal ?? 0)
}

function validActiveThreadCounts(active: GuildOverviewResult["activeThreads"], request: NormalizedGuildOverviewRequest): boolean {
  if (!request.includeActiveThreads) return active.status === "not-requested"
  if (active.status === "not-requested" || active.parents.length !== request.threadParentChannelIds.length) return false
  for (const [index, parent] of active.parents.entries()) {
    if (parent.parentChannelId !== request.threadParentChannelIds[index]
      || !validThreadBuckets(parent.byType, parent.observedCount)
      || !orderedGuildOverviewThreadReasons(parent.reasons).every((reason, i) => reason === parent.reasons[i])) return false
  }
  const expected = summarizeGuildOverviewActiveThreads(active.parents)
  return active.status === expected.status && active.totalObserved === expected.totalObserved
    && active.reasons.length === expected.reasons.length && expected.reasons.every((reason, i) => reason === active.reasons[i])
    && active.byType.length === expected.byType.length
    && expected.byType.every((bucket, i) => bucket.type === active.byType[i]?.type && bucket.count === active.byType[i]?.count)
}

export function validateGuildOverviewMcpResult(
  value: unknown,
  expected: { applicationId: string; botUserId: string; request: NormalizedGuildOverviewRequest },
): GuildOverviewResult {
  try {
    const result = guildOverviewMcpOutputSchema.parse(captureChannelMoveSyncData(value))
    if (result.applicationId === expected.applicationId && result.botUserId === expected.botUserId
      && result.guildId === expected.request.guildId && result.finishedAt >= result.startedAt
      && (result.metrics.status === "unavailable" || result.metrics.createdAt === guildOverviewCreatedAt(result.guildId))
      && (result.roles.status === "unavailable" || result.roles.inventoryCount === result.roles.excludingEveryone + 1)
      && validMemberCounts(result.memberTypes, expected.request)
      && validActiveThreadCounts(result.activeThreads, expected.request)) {
      if (result.channels.status === "observed") {
        let previous = -1
        let total = 0
        for (const bucket of result.channels.byType) {
          const type = guildOverviewDirectChannelType(bucket.type)
          if (type <= previous) throw new Error()
          previous = type
          total += bucket.count
        }
        if (result.channels.total !== total) throw new Error()
      }
      return result
    }
  } catch {
    // The provider result and schema diagnostics can contain untrusted fields
  }
  throw new Error("Discord guild overview output is invalid or unavailable")
}
