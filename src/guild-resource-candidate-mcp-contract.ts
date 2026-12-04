import type { ZodRawShape } from "zod"
import { captureChannelMoveSyncData } from "./channel-move-sync.js"
import { DISCORD_LIMITS, SCHEMA_VERSION } from "./constants.js"
import { GUILD_OVERVIEW_ID_PATTERN } from "./guild-overview.js"
import {
  CANDIDATE_LIMITS,
  CANDIDATE_WARNINGS,
  compareCandidates,
  type FindGuildResourcesResult,
  MATCH_ALIASES,
  MATCH_KINDS,
  type NormalizedFindGuildResourcesRequest,
  normalizeFindGuildResourcesRequest,
  rankGuildResourceCandidates,
  RESOURCE_KINDS,
  RESOURCE_TYPES,
} from "./guild-resource-candidates.js"
import { z } from "./lazy-z.js"
import { ACTIVE_METADATA_REASONS, THREAD_DISCOVERY_LIMITS } from "./thread-discovery.js"

const id = z.string().min(1).max(20).regex(GUILD_OVERVIEW_ID_PATTERN)
const unique = <T>(values: readonly T[]) => new Set(values).size === values.length
const parentIds = z.array(id).min(1).max(CANDIDATE_LIMITS.parents).refine(unique).meta({ uniqueItems: true })
const memberLimit = z.number().int().min(1).max(CANDIDATE_LIMITS.members)
const selectedKind = (kind: string) => ({
  required: ["kinds"],
  properties: { kinds: { contains: { const: kind } } },
})
// JSON Schema counts Unicode scalars while Discord limits these strings in UTF-16 code units
function utf16Bound(maximum: number) {
  return {
    allOf: Array.from({ length: Math.floor(maximum / 2) }, (_, i) => ({
      if: { minLength: maximum - i },
      then: {
        pattern: `^(?:[^\\u{10000}-\\u{10ffff}]*[\\u{10000}-\\u{10ffff}]){0,${i}}[^\\u{10000}-\\u{10ffff}]*$`,
      },
    })),
  }
}
const query = z.string().min(1).max(CANDIDATE_LIMITS.query).regex(/^(?!\s*[#@]*[\s_-]*$)[^\p{Cc}\p{Cs}]+$/u).meta(
  utf16Bound(CANDIDATE_LIMITS.query),
)
export const guildResourceCandidateInputSchema = z.strictObject({
  guildId: id.describe("Exact guild to search for candidate IDs."),
  query: query.describe("The connector trims and applies NFC normalization. Non-ID member prefixes must have at least two UTF-16 code units after normalization and removal of leading sigils."),
  kinds: z.array(z.enum(RESOURCE_KINDS)).min(1).max(RESOURCE_KINDS.length).refine(unique).meta({
    uniqueItems: true,
  }).optional().describe("Resource kinds to include. Defaults to channels and roles."),
  limit: z.number().int().min(1).max(CANDIDATE_LIMITS.output).optional().describe("Maximum candidates to return across the selected kinds."),
  memberLimit: memberLimit.optional().describe("Bound on the member lookup window. Supply only when searching members."),
  parentChannelIds: parentIds.optional().describe("Exact parent channels to search for active threads. Supply only when searching threads."),
}).refine((input) => {
  try {
    normalizeFindGuildResourcesRequest(input)
    return true
  } catch {
    return false
  }
}).meta({
  allOf: [
    { if: { required: ["memberLimit"] }, then: selectedKind("members") },
    {
      if: selectedKind("members"),
      then: {
        properties: {
          query: {
            anyOf: [{ pattern: "^\\s*[1-9]\\s*$" }, { not: { pattern: "^\\s*[#@]*\\s*[\\u0000-\\uffff]?\\s*$" } }],
          },
        },
      },
    },
    {
      if: selectedKind("activeThreads"),
      then: { required: ["parentChannelIds"] },
      else: { not: { required: ["parentChannelIds"] } },
    },
  ],
})
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const reason = z.enum([...ACTIVE_METADATA_REASONS, "missing-name", "member-window-limit"])
const none = z.strictObject({
  status: z.literal("not-requested"),
  universe: z.null(),
  observedCount: z.null(),
  withheldCount: z.null(),
  reasons: z.array(reason).max(0),
})
function coverage<U extends string, S extends ZodRawShape>(universe: U, maximum: number, fields: S) {
  const source = { universe: z.literal(universe), ...fields }
  const counts = { observedCount: count.max(maximum), withheldCount: count.max(maximum) }
  const reasons = z.array(reason).min(1).max(ACTIVE_METADATA_REASONS.length + 2).refine(unique).meta({
    uniqueItems: true,
  })
  return z.union([
    z.strictObject({
      ...source,
      ...counts,
      status: z.literal("observed"),
      withheldCount: z.literal(0),
      reasons: z.array(reason).max(0),
    }),
    z.strictObject({ ...source, ...counts, status: z.literal("partial"), reasons }),
    z.strictObject({
      ...source,
      status: z.literal("unavailable"),
      observedCount: z.null(),
      withheldCount: z.null(),
      reasons,
    }),
  ])
}
const label = z.string().min(1).max(CANDIDATE_LIMITS.label).regex(/^[^\p{Cc}\p{Cs}]+$/u).meta(
  utf16Bound(CANDIDATE_LIMITS.label),
)
export const guildResourceCandidateOutputSchema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  status: z.literal("ok"),
  applicationId: id,
  botUserId: id,
  guildId: id,
  startedAt: z.iso.datetime({ precision: 3 }),
  finishedAt: z.iso.datetime({ precision: 3 }),
  atomic: z.literal(false),
  candidates: z.array(
    z.strictObject({
      kind: z.enum(RESOURCE_TYPES),
      id,
      label,
      matchKind: z.enum(MATCH_KINDS),
      strength: z.literal([1, 2, 3, 4, 5]),
      matchedAlias: z.enum(MATCH_ALIASES),
    }),
  ).max(CANDIDATE_LIMITS.output),
  matchedCount: count,
  strongestMatchCount: count,
  truncated: z.boolean(),
  ambiguity: z.enum(["none", "single-observed", "multiple"]),
  coverage: z.strictObject({
    channels: z.union([none, coverage("policy-visible-direct-channels", DISCORD_LIMITS.guildChannels, {})]),
    roles: z.union([none, coverage("complete-guild-role-inventory", DISCORD_LIMITS.guildRoles, {})]),
    members: z.union([
      none,
      coverage("exact-guild-member", 1, {}),
      coverage("remote-member-prefix-window", CANDIDATE_LIMITS.members, { memberLimit }),
    ]),
    activeThreads: z.union([
      none,
      coverage("selected-parents-active-threads", THREAD_DISCOVERY_LIMITS.array, { parentChannelIds: parentIds }),
    ]),
  }),
  warnings: z.tuple([z.literal(CANDIDATE_WARNINGS[0]), z.literal(CANDIDATE_WARNINGS[1])]),
})
export function validateGuildResourceCandidateResult(
  value: unknown,
  expected: { applicationId: string; botUserId: string; request: NormalizedFindGuildResourcesRequest },
): FindGuildResourcesResult {
  try {
    const result = guildResourceCandidateOutputSchema.parse(
      captureChannelMoveSyncData(value),
    ) as FindGuildResourcesResult
    const { request } = expected, { matchedCount, strongestMatchCount, candidates } = result
    if (
      result.guildId !== request.guildId || result.applicationId !== expected.applicationId ||
      result.botUserId !== expected.botUserId ||
      result.finishedAt < result.startedAt || candidates.length !== Math.min(matchedCount, request.limit) ||
      result.truncated !== (matchedCount > candidates.length) ||
      result.ambiguity !== (matchedCount === 0 ? "none" : matchedCount === 1 ? "single-observed" : "multiple") ||
      strongestMatchCount > matchedCount || matchedCount > 0 && strongestMatchCount === 0 ||
      candidates.filter((c) => c.strength === candidates[0]?.strength).length !==
        Math.min(candidates.length, strongestMatchCount)
    ) throw new Error()
    let totalObserved = 0
    for (const [index, kind] of RESOURCE_KINDS.entries()) {
      const section = result.coverage[kind]
      if ((section.status !== "not-requested") !== request.kinds.includes(kind)) throw new Error()
      const returned = candidates.filter((c) => c.kind === RESOURCE_TYPES[index])
      if (returned.length > (section.observedCount ?? 0)) throw new Error()
      if (section.status === "not-requested") continue
      const maximum = [
        DISCORD_LIMITS.guildChannels,
        DISCORD_LIMITS.guildRoles,
        request.memberLimit ?? CANDIDATE_LIMITS.members,
        THREAD_DISCOVERY_LIMITS.array,
      ][index]!
      if ((section.observedCount ?? 0) + (section.withheldCount ?? 0) > maximum) throw new Error()
      if (
        section.status === "unavailable" &&
        section.reasons.some((code) => code !== "invalid-evidence" && code !== "provider-unavailable")
      ) throw new Error()
      if (
        section.status === "partial" && (kind === "roles" ||
          kind === "channels" &&
            (section.reasons.length !== 1 || section.reasons[0] !== "missing-name" || !section.withheldCount) ||
          kind === "members" &&
            (section.reasons.length !== 1 || section.reasons[0] !== "member-window-limit" ||
              section.withheldCount !== 0) ||
          kind === "activeThreads" &&
            section.reasons.some((code) => code === "member-window-limit" || code === "missing-name"))
      ) throw new Error()
      if (kind === "members") {
        const exact = GUILD_OVERVIEW_ID_PATTERN.test(request.query)
        if (
          exact && (section.status === "partial" || returned.some((c) => c.id !== request.query)) ||
          section.universe !== (exact ? "exact-guild-member" : "remote-member-prefix-window") ||
          !exact &&
            (section.memberLimit !== request.memberLimit || (section.observedCount ?? 0) > request.memberLimit! ||
              section.reasons.includes("member-window-limit") !== (section.observedCount === request.memberLimit))
        ) throw new Error()
      }
      if (
        kind === "activeThreads" &&
        JSON.stringify(section.parentChannelIds) !== JSON.stringify(request.parentChannelIds)
      ) throw new Error()
      totalObserved += section.observedCount ?? 0
    }
    if (matchedCount > totalObserved || !unique(candidates.map((c) => c.kind + "/" + c.id))) throw new Error()
    for (const [i, c] of candidates.entries()) {
      if (
        c.matchKind !== MATCH_KINDS[c.strength - 1] || (c.id === request.query) !== (c.strength === 5) ||
        (c.matchedAlias === "id") !== (c.strength === 5) ||
        c.kind === "member" && c.matchedAlias === "name" ||
        c.kind !== "member" && c.matchedAlias !== "name" && c.matchedAlias !== "id" ||
        i > 0 && compareCandidates(candidates[i - 1]!, c) > 0
      ) throw new Error()
      if (
        c.kind !== "member" &&
        rankGuildResourceCandidates([{ kind: c.kind, id: c.id, name: c.label }], request.query, 1).candidates[0]
            ?.strength !== c.strength
      ) throw new Error()
    }
    return result
  } catch {
    throw new Error("Discord resource candidate output is invalid or unavailable")
  }
}
