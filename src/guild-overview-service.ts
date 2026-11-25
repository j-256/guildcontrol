import type { ChannelInventoryService } from "./channel-inventory-service.js"
import { DISCORD_LIMITS, SCHEMA_VERSION } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { ChannelInventoryEvidenceError, DiscordApiError, PolicyError } from "./errors.js"
import {
  assertGuildOverviewNotAborted,
  canonicalGuildOverviewId,
  GUILD_OVERVIEW_LIMITS,
  GUILD_OVERVIEW_WARNINGS,
  GuildOverviewEvidenceError,
  guildOverviewCreatedAt,
  guildOverviewDirectChannelType,
  normalizeGuildOverviewRequest,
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
import type { RequestOptions } from "./types.js"

export interface GuildOverviewServiceOptions extends Pick<DiscordClient, "getGuildOverviewMetrics"> {
  getGuildRoles: DiscordClient["listGuildOverviewRoles"]
  listGuildOverviewMembers?: DiscordClient["listGuildOverviewMembers"]
  channels: Pick<ChannelInventoryService, "list">
  policy: Pick<ScopePolicy, "assertGuildAllowed" | "assertMemberDirectoryAllowed" | "channelIdReadable">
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
    let admittedChannelIds: readonly string[] = []
    const assertCurrent = () => {
      assertGuildOverviewNotAborted(captured)
      try {
        this.#ports.policy.assertGuildAllowed(guildId)
        if (request.includeMemberTypes) this.#ports.policy.assertMemberDirectoryAllowed(guildId)
        if (admittedChannelIds.every(id => this.#ports.policy.channelIdReadable(id))) return
      } catch {
        // Scope dependencies can provide private details in their errors
      }
      throw scopeFailure()
    }
    assertCurrent()
    if (request.includeMemberTypes && !this.#ports.listGuildOverviewMembers) {
      throw new GuildOverviewEvidenceError()
    }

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
    const memberTypes = request.includeMemberTypes
      ? await this.#observeMembers(request, captured, assertCurrent)
      : { status: "not-requested" as const }
    const finishedAt = sampleClock(now)
    if (finishedAt < startedAt) throw invalidObservationWindow()
    assertCurrent()
    return {
      schemaVersion: SCHEMA_VERSION, status: "ok", applicationId, botUserId, guildId, startedAt,
      finishedAt,
      atomic: false, warnings: GUILD_OVERVIEW_WARNINGS, metrics, channels, roles, memberTypes,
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
