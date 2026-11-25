import { types as utilTypes } from "node:util"
import type { ChannelInventoryService } from "./channel-inventory-service.js"
import { DISCORD_CHANNEL_TYPES, DISCORD_LIMITS, SCHEMA_VERSION } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { ChannelInventoryEvidenceError, ConfigurationError, DiscordApiError, PolicyError } from "./errors.js"
import {
  assertGuildOverviewNotAborted,
  canonicalGuildOverviewId,
  GUILD_OVERVIEW_LIMITS,
  GUILD_OVERVIEW_WARNINGS,
  GuildOverviewEvidenceError,
  guildOverviewCreatedAt,
  guildOverviewDirectChannelType,
  normalizeGuildOverviewRequest,
  projectGuildOverviewActiveThreadParent,
  summarizeGuildOverviewActiveThreads,
  type GuildOverviewActiveThreadsSection,
  projectGuildOverviewRoleInventory,
  validateGuildOverviewMemberPage,
  validateGuildOverviewMetrics,
  type GuildOverviewChannelsSection,
  type GuildOverviewFailureCode,
  type GuildOverviewMemberCounts,
  type GuildOverviewMemberTypesSection,
  type GuildOverviewMetricsSection,
  type GuildOverviewRequest,
  type GuildOverviewResult,
  type GuildOverviewRolesSection,
  type GuildOverviewUnavailableSection,
  type NormalizedGuildOverviewRequest,
} from "./guild-overview.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import type { ScopePolicy } from "./policy.js"
import { DiscordRoleEvidenceError, normalizeDiscordRoleInventory } from "./role-administration-service.js"
import type { ThreadDiscoveryService } from "./thread-discovery-service.js"
import { captureActiveMetadataObservation, throwGlobalResourceReadError, ThreadDiscoveryEvidenceError, type ActiveThreadMetadataRow } from "./thread-discovery.js"
import type { RequestOptions } from "./types.js"

type OverviewPolicy = Pick<ScopePolicy, "assertGuildAllowed" | "assertMemberDirectoryAllowed" | "channelIdReadable">
  & Partial<Pick<ScopePolicy, "assertThreadDiscoveryAllowed">>

export interface GuildOverviewServiceOptions extends Pick<DiscordClient, "getGuildOverviewMetrics"> {
  getGuildRoles: DiscordClient["listGuildOverviewRoles"]
  listGuildOverviewMembers?: DiscordClient["listGuildOverviewMembers"]
  channels: Pick<ChannelInventoryService, "list">
  policy: OverviewPolicy
  activeThreads?: Pick<ThreadDiscoveryService, "observeActiveMetadata">
  now?: () => Date
}

type SelectedMemberRequest = Extract<NormalizedGuildOverviewRequest, { includeMemberTypes: true }>
const NULL_MEMBER_COUNTS = Object.freeze({
  observedMembers: null, bots: null, nonBots: null, unknownBotClassification: null,
})

function failureCode(error: unknown): GuildOverviewFailureCode {
  return error instanceof GuildOverviewEvidenceError || error instanceof ChannelInventoryEvidenceError
    || error instanceof DiscordRoleEvidenceError ? "invalid-evidence" : "provider-unavailable"
}

function scopeFailure(): PolicyError {
  return new PolicyError("Discord guild overview read scope could not be verified")
}

const GUILD_OVERVIEW_CLIENT_PROTOTYPE_LIMIT = 16
export function captureGuildOverviewPort<T extends object, K extends keyof T>(client: T, key: K): NonNullable<T[K]> {
  let source: object | null = client
  for (let depth = 0; source && depth < GUILD_OVERVIEW_CLIENT_PROTOTYPE_LIMIT; depth++) {
    if (utilTypes.isProxy(source)) break
    const descriptor = Object.getOwnPropertyDescriptor(source, key)
    if (descriptor) {
      const operation: unknown = descriptor.value
      if (typeof operation !== "function" || utilTypes.isProxy(operation)) break
      return Function.prototype.bind.call(operation, client) as NonNullable<T[K]>
    }
    source = Object.getPrototypeOf(source) as object | null
  }
  throw new ConfigurationError("Discord guild overview requires complete selected client support")
}

export function assertGuildOverviewRequestScope(policy: OverviewPolicy, request: NormalizedGuildOverviewRequest): void {
  const { guildId } = request
  policy.assertGuildAllowed(guildId)
  if (request.includeMemberTypes) policy.assertMemberDirectoryAllowed(guildId)
  if (request.includeActiveThreads) {
    for (const id of request.threadParentChannelIds) {
      if (policy.assertThreadDiscoveryAllowed?.({ id, guild_id: guildId, type: DISCORD_CHANNEL_TYPES.text }, "list") !== guildId) {
        throw scopeFailure()
      }
    }
  }
}

function invalidObservationWindow(): Error {
  return new Error("Discord guild overview observation window is invalid")
}

function sampleClock(now: () => Date): string {
  try {
    const timestamp = Date.prototype.toISOString.call(now())
    if (timestamp.length === 24) return timestamp
  } catch {
    // The clock dependency can throw details unrelated to Discord evidence
  }
  throw invalidObservationWindow()
}

function failure(error: unknown): GuildOverviewUnavailableSection {
  if (error instanceof PolicyError) throw scopeFailure()
  if (error instanceof Error && error.name === "AbortError") {
    throw new DOMException("Discord guild overview was aborted", "AbortError")
  }
  if (error instanceof DiscordApiError && error.status === 401) {
    throw new DiscordApiError({
      message: "Discord guild overview authentication failed",
      method: "GET",
      route: "/guilds/{guild.id}",
      status: 401,
    })
  }
  return { status: "unavailable", failureCode: failureCode(error) }
}

export class GuildOverviewService {
  readonly #ports: GuildOverviewServiceOptions

  constructor(options: GuildOverviewServiceOptions) {
    this.#ports = Object.freeze({ ...options })
  }

  async get(applicationId: string, botUserId: string, input: GuildOverviewRequest, options: RequestOptions = {}): Promise<GuildOverviewResult> {
    canonicalGuildOverviewId(applicationId)
    canonicalGuildOverviewId(botUserId)
    const request = normalizeGuildOverviewRequest(input)
    const captured = captureNativeRequestOptions(options)
    const { guildId } = request
    const { policy } = this.#ports
    let admittedChannelIds: readonly string[] = []
    let admittedThreads: ReadonlyArray<Pick<ActiveThreadMetadataRow, "id" | "parentChannelId">> = []
    let assertThreadScope: (() => void) | undefined
    const assertCurrent = () => {
      assertGuildOverviewNotAborted(captured)
      try {
        assertThreadScope?.()
      } catch (error) {
        if (error instanceof PolicyError) throw scopeFailure()
        throw error
      }
      let readable = false
      try {
        assertGuildOverviewRequestScope(policy, request)
        readable = admittedChannelIds.every(id => policy.channelIdReadable(id))
          && admittedThreads.every(row => policy.channelIdReadable(row.id, row.parentChannelId) === true)
      } catch {
        // Scope dependencies can provide private details in their errors
      }
      if (!readable) throw scopeFailure()
      assertGuildOverviewNotAborted(captured)
    }
    assertCurrent()
    if (request.includeMemberTypes && !this.#ports.listGuildOverviewMembers) {
      throw new GuildOverviewEvidenceError()
    }
    const active = request.includeActiveThreads ? this.#ports.activeThreads : undefined
    const readActive = active ? captureGuildOverviewPort(active, "observeActiveMetadata") : undefined
    if (request.includeActiveThreads && !readActive) throw new GuildOverviewEvidenceError()

    const now = this.#ports.now ?? (() => new Date())
    const startedAt = sampleClock(now)
    const observe = async <T>(read: () => Promise<T>): Promise<T | GuildOverviewUnavailableSection> => {
      assertCurrent()
      try {
        return await read()
      } catch (error) {
        return failure(error)
      } finally {
        assertCurrent()
      }
    }
    const metrics = await observe(async (): Promise<GuildOverviewMetricsSection> => {
      const value = validateGuildOverviewMetrics(await this.#ports.getGuildOverviewMetrics(guildId, captured), guildId)
      return {
        status: "observed",
        createdAt: guildOverviewCreatedAt(guildId),
        premiumTier: value.premiumTier,
        premiumSubscriptionCount: value.premiumSubscriptionCount,
        approximateMemberCount: value.approximateMemberCount,
        approximatePresenceCount: value.approximatePresenceCount,
      }
    })
    const channels = await observe(async (): Promise<GuildOverviewChannelsSection> => {
      const result = await this.#ports.channels.list(guildId, captured)
      if ("page" in result || result.guildId !== guildId || result.channels.length > DISCORD_LIMITS.guildChannels
        || result.inventory.returned !== result.channels.length || result.inventory.completeness !== "visibility-bounded"
        || result.inventory.scope !== "configured-policy-and-discord-visibility") throw new GuildOverviewEvidenceError()
      const counts = new Map<number, number>()
      const ids = new Set<string>()
      for (const channel of result.channels) {
        const type = guildOverviewDirectChannelType(channel.type)
        const id = canonicalGuildOverviewId(channel.id)
        if (ids.has(id)) throw new GuildOverviewEvidenceError()
        ids.add(id)
        counts.set(type, (counts.get(type) ?? 0) + 1)
      }
      admittedChannelIds = [...ids]
      return {
        status: "observed", total: result.channels.length,
        byType: Array.from(counts, ([type, count]) => ({ type, count })).sort((left, right) => left.type - right.type),
        completeness: result.inventory.completeness, scope: result.inventory.scope, threadsIncluded: false,
      }
    })
    const roles = await observe(async (): Promise<GuildOverviewRolesSection> => {
      const raw = projectGuildOverviewRoleInventory(await this.#ports.getGuildRoles(guildId, captured), guildId)
      const inventory = normalizeDiscordRoleInventory(raw, guildId)
      return { status: "observed", inventoryCount: inventory.length, excludingEveryone: inventory.length - 1 }
    })
    let activeThreads: GuildOverviewActiveThreadsSection = { status: "not-requested" }
    if (request.includeActiveThreads && readActive) {
      const parentChannelIds = request.threadParentChannelIds
      const observation = await observe(async () => {
        try {
          const raw = await readActive(applicationId, botUserId, { guildId, parentChannelIds }, captured)
          return captureActiveMetadataObservation(raw, { applicationId, botUserId, guildId, parentChannelIds }, captured)
        } catch (error) {
          throwGlobalResourceReadError(error, captured)
          if (error && typeof error === "object" && !utilTypes.isProxy(error)
            && Object.getPrototypeOf(error) === ThreadDiscoveryEvidenceError.prototype) throw new GuildOverviewEvidenceError()
          throw new Error("Discord active thread metadata is unavailable")
        }
      })
      if ("parents" in observation) {
        admittedThreads = observation.parents.flatMap(parent => parent.rows.map(({ id, parentChannelId }) => ({ id, parentChannelId })))
        assertThreadScope = observation.assertCurrent
        assertCurrent()
        activeThreads = summarizeGuildOverviewActiveThreads(observation.parents.map(projectGuildOverviewActiveThreadParent))
      } else {
        activeThreads = summarizeGuildOverviewActiveThreads(parentChannelIds.map(parentChannelId => ({
          parentChannelId, status: "unavailable", observedCount: null, byType: [], reasons: [observation.failureCode],
        })))
      }
    }
    const memberTypes = request.includeMemberTypes
      ? await this.#observeMembers(request, captured, assertCurrent)
      : { status: "not-requested" as const }
    const finishedAt = sampleClock(now)
    if (finishedAt < startedAt) throw invalidObservationWindow()
    assertCurrent()
    return {
      schemaVersion: SCHEMA_VERSION, status: "ok", applicationId, botUserId, guildId, startedAt,
      finishedAt,
      atomic: false, warnings: GUILD_OVERVIEW_WARNINGS, metrics, channels, roles, memberTypes, activeThreads,
    }
  }

  async #observeMembers(request: SelectedMemberRequest, options: RequestOptions, assertCurrent: () => void): Promise<GuildOverviewMemberTypesSection> {
    const read = this.#ports.listGuildOverviewMembers
    if (!read) throw new GuildOverviewEvidenceError()
    const { guildId, memberPageLimit: requestedPageLimit } = request
    const counts: GuildOverviewMemberCounts = { observedMembers: 0, bots: 0, nonBots: 0, unknownBotClassification: 0 }
    let pagesRead = 0
    let after: string | undefined
    while (pagesRead < requestedPageLimit) {
      assertCurrent()
      let page
      try {
        page = validateGuildOverviewMemberPage(await read(guildId, after, options), after)
      } catch (error) {
        return {
          ...failure(error), completeness: "unavailable", requestedPageLimit, pagesRead,
          ...(pagesRead === 0 ? NULL_MEMBER_COUNTS : counts),
        }
      } finally {
        assertCurrent()
      }
      pagesRead++
      counts.observedMembers += page.length
      for (const { bot } of page) {
        if (bot === null) counts.unknownBotClassification++
        else if (bot) counts.bots++
        else counts.nonBots++
      }
      if (page.length < GUILD_OVERVIEW_LIMITS.memberPageSize) {
        return { status: "observed", completeness: "exhausted", requestedPageLimit, pagesRead, ...counts }
      }
      after = page.at(-1)!.userId
    }
    return { status: "observed", completeness: "limit-reached", requestedPageLimit, pagesRead, ...counts }
  }
}
