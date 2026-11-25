import { captureChannelMoveSyncData } from "./channel-move-sync.js"
import { DISCORD_LIMITS, SCHEMA_VERSION } from "./constants.js"
import {
  GUILD_OVERVIEW_FAILURE_CODES,
  GUILD_OVERVIEW_ID_PATTERN,
  GUILD_OVERVIEW_LIMITS,
  GUILD_OVERVIEW_WARNINGS,
  guildOverviewCreatedAt,
  guildOverviewDirectChannelType,
  type GuildOverviewResult,
  type NormalizedGuildOverviewRequest,
} from "./guild-overview.js"
import { z } from "./lazy-z.js"

const { maxMemberPages, memberPageSize } = GUILD_OVERVIEW_LIMITS
const id = z.string().max(20).regex(GUILD_OVERVIEW_ID_PATTERN)
const pageLimit = z.number().int().min(1).max(maxMemberPages)
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const timestamp = z.iso.datetime({ precision: 3 })
const failureCode = z.enum(GUILD_OVERVIEW_FAILURE_CODES)

export const guildOverviewMcpInputSchema = z.strictObject({
  guildId: id.describe("Exact Discord guild ID"),
  includeMemberTypes: z.boolean().optional().describe("Defaults to false. True requires the member-directory capability, exact guild scope, and Discord's privileged Guild Members intent."),
  memberPageLimit: pageLimit.optional().describe("Defaults to 10 pages when member types are requested. Each page reads up to 1,000 member records."),
}).refine(value => value.memberPageLimit === undefined || value.includeMemberTypes === true, {
  message: "A member page limit requires includeMemberTypes: true",
}).meta({
  if: { required: ["memberPageLimit"] },
  then: { required: ["includeMemberTypes"], properties: { includeMemberTypes: { const: true } } },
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
  metrics, channels, roles, memberTypes,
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
      && validMemberCounts(result.memberTypes, expected.request)) {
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
