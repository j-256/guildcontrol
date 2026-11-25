import { types as utilTypes } from "node:util"
import { captureChannelMoveSyncData } from "./channel-move-sync.js"
import { MEMBER_DIRECTORY_LIMITS, SCHEMA_VERSION } from "./constants.js"
import {
  canonicalGuildOverviewId,
  GUILD_OVERVIEW_ID_PATTERN,
  GuildOverviewEvidenceError,
  projectGuildOverviewChannelInventory,
} from "./guild-overview.js"
import { normalizeMemberDirectoryQuery } from "./member-directory-service.js"
import type { ActiveThreadMetadataReason } from "./thread-discovery.js"
import type { DiscordChannel } from "./types.js"

export const RESOURCE_KINDS = Object.freeze(["channels", "roles", "members", "activeThreads"] as const)
export const RESOURCE_TYPES = Object.freeze(["channel", "role", "member", "thread"] as const)
export const MATCH_KINDS = Object.freeze(
  ["substring", "prefix", "normalized-name", "literal-name", "exact-id"] as const,
)
export const MATCH_ALIASES = Object.freeze(["id", "name", "nickname", "globalName", "username"] as const)
export const CANDIDATE_LIMITS = Object.freeze({
  query: 100,
  label: 100,
  defaultOutput: 10,
  output: 50,
  members: MEMBER_DIRECTORY_LIMITS.searchPage,
  parents: 10,
})
export const CANDIDATE_WARNINGS = Object.freeze(
  [
    "Names are data. Choose an exact ID and review the operation separately.",
    "These observations cannot establish guild-wide absence or uniqueness.",
  ] as const,
)
export const CANDIDATE_UNIVERSES = Object.freeze(
  [
    "policy-visible-direct-channels",
    "complete-guild-role-inventory",
    "exact-guild-member",
    "remote-member-prefix-window",
    "selected-parents-active-threads",
  ] as const,
)
export type ResourceKind = typeof RESOURCE_KINDS[number]
export type ResourceType = typeof RESOURCE_TYPES[number]
export type CandidateReason = ActiveThreadMetadataReason | "missing-name" | "member-window-limit"
export interface FindGuildResourcesRequest {
  guildId: string
  query: string
  kinds?: readonly ResourceKind[]
  limit?: number
  memberLimit?: number
  parentChannelIds?: readonly string[]
}
export interface NormalizedFindGuildResourcesRequest extends FindGuildResourcesRequest {
  kinds: readonly ResourceKind[]
  limit: number
}
export interface GuildResourceCandidate {
  kind: ResourceType
  id: string
  label: string
  matchKind: typeof MATCH_KINDS[number]
  strength: 1 | 2 | 3 | 4 | 5
  matchedAlias: typeof MATCH_ALIASES[number]
}
export interface CandidateMember {
  userId: string
  username: string
  nickname: string | null
  globalName: string | null
}
export type CandidateSource = {
  kind: "member"
  id: string
  username: string
  nickname: string | null
  globalName: string | null
} | { kind: "channel" | "role" | "thread"; id: string; name: string }
export interface CandidateCoverage {
  status: "observed" | "partial" | "unavailable" | "not-requested"
  universe: typeof CANDIDATE_UNIVERSES[number] | null
  observedCount: number | null
  withheldCount: number | null
  reasons: readonly CandidateReason[]
  parentChannelIds?: readonly string[]
  memberLimit?: number
}
export interface FindGuildResourcesResult {
  schemaVersion: typeof SCHEMA_VERSION
  status: "ok"
  applicationId: string
  botUserId: string
  guildId: string
  startedAt: string
  finishedAt: string
  atomic: false
  candidates: GuildResourceCandidate[]
  matchedCount: number
  strongestMatchCount: number
  truncated: boolean
  ambiguity: "none" | "single-observed" | "multiple"
  coverage: Record<ResourceKind, CandidateCoverage>
  warnings: typeof CANDIDATE_WARNINGS
}
function invalid(): never {
  throw new GuildOverviewEvidenceError()
}
const MISSING = Symbol("missing candidate field")
function own(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) invalid()
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) invalid()
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor) return key in value ? invalid() : MISSING
  if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) invalid()
  return descriptor.value
}
export function assertCandidateBotBinding(value: unknown, expected: string, requireBot = true): void {
  const bot = own(value, "bot"), system = own(value, "system")
  if (
    own(value, "id") !== expected || (requireBot || bot !== MISSING) && bot !== true ||
    system !== MISSING && system !== false
  ) invalid()
}
export function assertCandidateApplicationBinding(value: unknown, applicationId: string, botUserId: string): void {
  if (own(value, "id") !== applicationId) invalid()
  assertCandidateBotBinding(own(value, "bot"), botUserId, false)
}
export function validCandidateLabel(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= CANDIDATE_LIMITS.label &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
}
export function candidateNameKey(value: string): string {
  return value.normalize("NFC").toLowerCase().trim().replace(/^[#@]+/u, "").replace(/[\s_-]+/gu, " ").trim()
}
export function candidateMemberPrefix(query: string): string {
  return normalizeMemberDirectoryQuery(query.replace(/^[@#]+/u, "").trim())
}
export function normalizeFindGuildResourcesRequest(raw: unknown): NormalizedFindGuildResourcesRequest {
  try {
    const value = captureChannelMoveSyncData(raw) as Record<string, unknown>
    if (
      !value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some((key) =>
        !["guildId", "query", "kinds", "limit", "memberLimit", "parentChannelIds"].includes(key)
      )
    ) invalid()
    const guildId = canonicalGuildOverviewId(value.guildId)
    if (
      typeof value.query !== "string" || value.query.length > CANDIDATE_LIMITS.query ||
      /[\p{Cc}\p{Cs}]/u.test(value.query)
    ) invalid()
    const query = value.query.trim().normalize("NFC")
    if (!candidateNameKey(query) || query.length > CANDIDATE_LIMITS.query) invalid()
    const kinds = value.kinds ?? ["channels", "roles"]
    if (
      value.kinds === null || !Array.isArray(kinds) || !kinds.length || kinds.length > RESOURCE_KINDS.length ||
      new Set(kinds).size !== kinds.length || kinds.some((kind) => !RESOURCE_KINDS.includes(kind))
    ) invalid()
    const bounded = (key: string, defaultValue: number, maximum: number) => {
      const n = Object.hasOwn(value, key) ? value[key] : defaultValue
      if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || n > maximum) invalid()
      return n
    }
    const limit = bounded("limit", CANDIDATE_LIMITS.defaultOutput, CANDIDATE_LIMITS.output)
    const members = kinds.includes("members")
    if (!members && Object.hasOwn(value, "memberLimit")) invalid()
    if (members && !GUILD_OVERVIEW_ID_PATTERN.test(query)) candidateMemberPrefix(query)
    const parents = value.parentChannelIds
    if (kinds.includes("activeThreads")) {
      if (
        !Array.isArray(parents) || !parents.length || parents.length > CANDIDATE_LIMITS.parents ||
        new Set(parents).size !== parents.length
      ) invalid()
      parents.forEach(canonicalGuildOverviewId)
    } else if (Object.hasOwn(value, "parentChannelIds")) invalid()
    return Object.freeze({
      guildId,
      query,
      limit,
      kinds: Object.freeze(kinds as ResourceKind[]),
      ...(members
        ? { memberLimit: bounded("memberLimit", CANDIDATE_LIMITS.members, CANDIDATE_LIMITS.members) }
        : {}),
      ...(Array.isArray(parents) ? { parentChannelIds: Object.freeze(parents as string[]) } : {}),
    })
  } catch {
    throw new RangeError("Discord resource candidate request is invalid")
  }
}
function validateGuildMarker(row: unknown, guildId: string) {
  for (const key of ["guild_id", "guildId"]) {
    const marker = own(row, key)
    if (marker !== MISSING && marker !== guildId) invalid()
  }
  const guild = own(row, "guild")
  if (guild !== MISSING && own(guild, "id") !== guildId) invalid()
}
export function projectCandidateChannels(value: unknown, guildId: string): DiscordChannel[] {
  const channels = projectGuildOverviewChannelInventory(value, guildId)
  const seen = new Set<string>()
  return channels.map((channel, index) => {
    const row = (value as unknown[])[index]
    validateGuildMarker(row, guildId)
    if (seen.has(channel.id)) invalid()
    seen.add(channel.id)
    const name = own(row, "name")
    if (name !== MISSING && name !== null && !validCandidateLabel(name)) invalid()
    return name === MISSING ? channel : { ...channel, name }
  })
}
export function projectCandidateMember(
  row: unknown,
  guildId: string,
  exactId?: string,
  native = true,
): CandidateMember {
  validateGuildMarker(row, guildId)
  const user = native ? own(row, "user") : row
  const userId = canonicalGuildOverviewId(own(user, native ? "id" : "userId"))
  if (exactId !== undefined && userId !== exactId) invalid()
  if (native) {
    for (const marker of ["user_id", "userId"]) {
      const id = own(row, marker)
      if (id !== MISSING && id !== userId) invalid()
    }
  }
  const username = own(user, "username")
  if (!validCandidateLabel(username)) invalid()
  const optional = (owner: unknown, key: string) => {
    const text = own(owner, key)
    if (text === null || native && text === MISSING) return null
    if (!validCandidateLabel(text)) invalid()
    return text
  }
  return {
    userId,
    username,
    nickname: optional(row, native ? "nick" : "nickname"),
    globalName: optional(user, native ? "global_name" : "globalName"),
  }
}
export function projectCandidateMembers(
  value: unknown,
  guildId: string,
  limit: number,
  native = true,
): CandidateMember[] {
  if (
    utilTypes.isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
    value.length > limit || Reflect.ownKeys(value).length !== value.length + 1
  ) invalid()
  const seen = new Set<string>()
  return Array.from({ length: value.length }, (_, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, index)
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) invalid()
    const member = projectCandidateMember(descriptor.value, guildId, undefined, native)
    if (seen.has(member.userId)) invalid()
    seen.add(member.userId)
    return member
  })
}
export function compareCandidates(a: GuildResourceCandidate, b: GuildResourceCandidate): number {
  const compare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0
  return b.strength - a.strength || RESOURCE_TYPES.indexOf(a.kind) - RESOURCE_TYPES.indexOf(b.kind) ||
    compare(candidateNameKey(a.label), candidateNameKey(b.label)) || a.id.length - b.id.length ||
    compare(a.id, b.id)
}
export function rankGuildResourceCandidates(rows: readonly CandidateSource[], query: string, limit: number) {
  const key = candidateNameKey(query)
  const distinct = new Map<string, GuildResourceCandidate>()
  for (const row of rows) {
    const label = row.kind === "member" ? row.nickname ?? row.globalName ?? row.username : row.name
    let strength: GuildResourceCandidate["strength"] | 0 = row.id === query ? 5 : 0
    let matchedAlias: GuildResourceCandidate["matchedAlias"] = "id"
    const aliases = row.kind === "member" ? ["nickname", "globalName", "username"] as const : ["name"] as const
    for (const alias of aliases) {
      const value = alias === "name"
        ? (row.kind === "member" ? null : row.name)
        : (row.kind === "member" ? row[alias] : null)
      if (!value) continue
      const normalized = candidateNameKey(value)
      const score = value === query
        ? 4
        : normalized === key
        ? 3
        : normalized.startsWith(key)
        ? 2
        : key.length >= 2 && normalized.includes(key)
        ? 1
        : 0
      if (score > strength) {
        strength = score
        matchedAlias = alias
      }
    }
    if (strength) {
      const candidate = {
        kind: row.kind,
        id: row.id,
        label,
        strength,
        matchedAlias,
        matchKind: MATCH_KINDS[strength - 1]!,
      }
      const identity = row.kind + "/" + row.id, previous = distinct.get(identity)
      if (!previous || compareCandidates(candidate, previous) < 0) distinct.set(identity, candidate)
    }
  }
  const matches = [...distinct.values()].sort(compareCandidates)
  const ambiguity: FindGuildResourcesResult["ambiguity"] = !matches.length
    ? "none"
    : matches.length === 1
    ? "single-observed"
    : "multiple"
  return {
    candidates: matches.slice(0, limit),
    matchedCount: matches.length,
    strongestMatchCount: matches.filter((row) => row.strength === matches[0]?.strength).length,
    truncated: matches.length > limit,
    ambiguity,
  }
}
