import { types as utilTypes } from "node:util"
import type { ChannelInventoryService } from "./channel-inventory-service.js"
import { DISCORD_CHANNEL_TYPES, DISCORD_LIMITS, SCHEMA_VERSION } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { ChannelInventoryEvidenceError, ConfigurationError, PolicyError } from "./errors.js"
import {
  assertGuildOverviewNotAborted,
  canonicalGuildOverviewId,
  GUILD_OVERVIEW_ID_PATTERN,
  guildOverviewDirectChannelType,
  GuildOverviewEvidenceError,
  projectGuildOverviewRoleInventory,
} from "./guild-overview.js"
import {
  CANDIDATE_WARNINGS,
  type CandidateCoverage,
  candidateMemberPrefix,
  type CandidateSource,
  type FindGuildResourcesRequest,
  type FindGuildResourcesResult,
  type NormalizedFindGuildResourcesRequest,
  normalizeFindGuildResourcesRequest,
  projectCandidateMember,
  projectCandidateMembers,
  rankGuildResourceCandidates,
  RESOURCE_KINDS,
  type ResourceKind,
  validCandidateLabel,
} from "./guild-resource-candidates.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import type { ScopePolicy } from "./policy.js"
import { DiscordRoleEvidenceError, normalizeDiscordRoleInventory } from "./role-administration-service.js"
import { type ThreadDiscoveryService, throwGlobalResourceReadError } from "./thread-discovery-service.js"
import { type ActiveThreadMetadataRow, captureActiveMetadataObservation, ThreadDiscoveryEvidenceError } from "./thread-discovery.js"
import type { RequestOptions } from "./types.js"

type CandidatePolicy = Pick<
  ScopePolicy,
  "assertGuildAllowed" | "assertMemberDirectoryAllowed" | "assertThreadDiscoveryAllowed" | "channelIdReadable"
>
export interface GuildResourceCandidateServiceOptions {
  policy: CandidatePolicy
  channels?: Pick<ChannelInventoryService, "list">
  getGuildRoles?: DiscordClient["listGuildOverviewRoles"]
  getGuildCandidateMember?: DiscordClient["getGuildCandidateMember"]
  searchGuildCandidateMembers?: DiscordClient["searchGuildCandidateMembers"]
  activeThreads?: Pick<ThreadDiscoveryService, "observeActiveMetadata">
  now?: () => Date
}
export function assertCandidateScope(
  policy: CandidatePolicy,
  request: NormalizedFindGuildResourcesRequest,
  options: RequestOptions,
) {
  assertGuildOverviewNotAborted(options)
  try {
    policy.assertGuildAllowed(request.guildId)
    if (request.kinds.includes("members")) policy.assertMemberDirectoryAllowed(request.guildId)
    for (const id of request.parentChannelIds ?? []) {
      if (
        policy.assertThreadDiscoveryAllowed(
          { id, guild_id: request.guildId, type: DISCORD_CHANNEL_TYPES.text },
          "list",
        ) !== request.guildId
      ) throw new PolicyError("scope")
    }
  } catch {
    throw new PolicyError("Discord resource read scope could not be verified")
  }
}
function clock(now: () => Date): string {
  try {
    const value = Date.prototype.toISOString.call(now())
    if (value.length === 24) return value
  } catch { /* A caller-supplied clock can contain private diagnostics */ }
  throw new Error("Discord resource observation window is invalid")
}
function universe(kind: ResourceKind, exact: boolean): NonNullable<CandidateCoverage["universe"]> {
  switch (kind) {
    case "channels":
      return "policy-visible-direct-channels"
    case "roles":
      return "complete-guild-role-inventory"
    case "members":
      return exact ? "exact-guild-member" : "remote-member-prefix-window"
    case "activeThreads":
      return "selected-parents-active-threads"
  }
}
export class GuildResourceCandidateService {
  readonly #ports: GuildResourceCandidateServiceOptions
  constructor(ports: GuildResourceCandidateServiceOptions) {
    this.#ports = ports
  }

  async find(
    applicationId: string,
    botUserId: string,
    input: FindGuildResourcesRequest,
    supplied: RequestOptions = {},
  ): Promise<FindGuildResourcesResult> {
    canonicalGuildOverviewId(applicationId)
    canonicalGuildOverviewId(botUserId)
    const request = normalizeFindGuildResourcesRequest(input), options = captureNativeRequestOptions(supplied)
    const { guildId, query } = request, ports = this.#ports, channelIds = new Set<string>()
    let assertThreadScope: (() => void) | undefined
    let admittedThreads: ReadonlyArray<Pick<ActiveThreadMetadataRow, "id" | "parentChannelId">> = []
    const assertCurrent = () => {
      assertThreadScope?.()
      assertCandidateScope(ports.policy, request, options)
      try {
        for (const id of channelIds) if (!ports.policy.channelIdReadable(id)) throw new PolicyError("scope")
        for (const row of admittedThreads) {
          if (ports.policy.channelIdReadable(row.id, row.parentChannelId) !== true) throw new PolicyError("scope")
        }
      } catch {
        throw new PolicyError("Discord resource read scope could not be verified")
      }
      assertGuildOverviewNotAborted(options)
    }
    assertCurrent()
    const exact = GUILD_OVERVIEW_ID_PATTERN.test(query)
    const selected = (kind: ResourceKind) => request.kinds.includes(kind)
    if (
      selected("channels") && !ports.channels || selected("roles") && !ports.getGuildRoles ||
      selected("members") && !(exact ? ports.getGuildCandidateMember : ports.searchGuildCandidateMembers) ||
      selected("activeThreads") && !ports.activeThreads
    ) throw new ConfigurationError("Discord resource discovery requires complete selected client support")
    const samples: CandidateSource[] = []
    const coverage = {} as Record<ResourceKind, CandidateCoverage>
    const now = ports.now ?? (() => new Date()), startedAt = clock(now)
    for (const kind of RESOURCE_KINDS) {
      const section: CandidateCoverage = {
        status: "not-requested",
        universe: null,
        observedCount: null,
        withheldCount: null,
        reasons: [],
      }
      coverage[kind] = section
      if (!selected(kind)) continue
      assertCurrent()
      section.universe = universe(kind, exact)
      section.status = "observed"
      const rows: CandidateSource[] = []
      let withheld = 0
      try {
        switch (kind) {
          case "channels": {
            const result = await ports.channels!.list(guildId, options)
            if (
              "page" in result || result.guildId !== guildId || result.status !== "ok" ||
              result.channels.length > DISCORD_LIMITS.guildChannels ||
              result.inventory.scope !== "configured-policy-and-discord-visibility" ||
              result.inventory.completeness !== "visibility-bounded" ||
              result.inventory.returned !== result.channels.length
            ) throw new GuildOverviewEvidenceError()
            const ids = new Set<string>()
            for (const channel of result.channels) {
              guildOverviewDirectChannelType(channel.type)
              const id = canonicalGuildOverviewId(channel.id)
              if (channel.guildId !== guildId || ids.has(id)) throw new GuildOverviewEvidenceError()
              ids.add(id)
              if (channel.name === null) {
                withheld++
                continue
              }
              if (!validCandidateLabel(channel.name)) throw new GuildOverviewEvidenceError()
              rows.push({ kind: "channel", id, name: channel.name })
            }
            for (const id of ids) channelIds.add(id)
            if (withheld) {
              section.status = "partial"
              section.reasons = ["missing-name"]
            }
            break
          }
          case "roles": {
            const raw = projectGuildOverviewRoleInventory(await ports.getGuildRoles!(guildId, options), guildId)
            for (const role of normalizeDiscordRoleInventory(raw, guildId)) {
              if (!validCandidateLabel(role.name)) throw new GuildOverviewEvidenceError()
              rows.push({ kind: "role", id: role.id, name: role.name })
            }
            break
          }
          case "members": {
            let members
            if (exact) {
              const value = await ports.getGuildCandidateMember!(guildId, query, options)
              members = value === null ? [] : [projectCandidateMember(value, guildId, query, false)]
            } else {
              const limit = request.memberLimit!
              section.memberLimit = limit
              members = projectCandidateMembers(
                await ports.searchGuildCandidateMembers!(guildId, candidateMemberPrefix(query), limit, options),
                guildId,
                limit,
                false,
              )
              if (members.length === limit) {
                section.status = "partial"
                section.reasons = ["member-window-limit"]
              }
            }
            for (const { userId, username, nickname, globalName } of members) {
              rows.push({ kind: "member", id: userId, username, nickname, globalName })
            }
            break
          }
          case "activeThreads": {
            const parentChannelIds = request.parentChannelIds!
            section.parentChannelIds = parentChannelIds
            const raw = await ports.activeThreads!.observeActiveMetadata(applicationId, botUserId, {
              guildId,
              parentChannelIds,
            }, options)
            const observation = captureActiveMetadataObservation(raw, {
              applicationId,
              botUserId,
              guildId,
              parentChannelIds,
            }, options)
            admittedThreads = observation.parents.flatMap(parent => parent.rows.map(({ id, parentChannelId }) => ({ id, parentChannelId })))
            assertThreadScope = observation.assertCurrent
            assertCurrent()
            const observed = observation.parents.filter((p) => p.status !== "unavailable")
            section.reasons = [...new Set(observation.parents.flatMap((p) => p.reasons))]
            if (!observed.length) {
              section.status = "unavailable"
              continue
            }
            if (observation.parents.some((p) => p.status !== "observed")) section.status = "partial"
            for (const parent of observed) {
              withheld += parent.withheldCount!
              for (const row of parent.rows) rows.push({ kind: "thread", id: row.id, name: row.name })
            }
          }
        }
        samples.push(...rows)
        section.observedCount = rows.length
        section.withheldCount = withheld
      } catch (error) {
        throwGlobalResourceReadError(error, options)
        const invalid = error && typeof error === "object" && !utilTypes.isProxy(error) &&
          [
            GuildOverviewEvidenceError.prototype,
            ThreadDiscoveryEvidenceError.prototype,
            ChannelInventoryEvidenceError.prototype,
            DiscordRoleEvidenceError.prototype,
          ].includes(Object.getPrototypeOf(error))
        section.status = "unavailable"
        section.reasons = [invalid ? "invalid-evidence" : "provider-unavailable"]
      } finally {
        assertCurrent()
      }
    }
    const matches = rankGuildResourceCandidates(samples, query, request.limit)
    const finishedAt = clock(now)
    if (finishedAt < startedAt) throw new Error("Discord resource observation window is invalid")
    assertCurrent()
    return {
      schemaVersion: SCHEMA_VERSION,
      status: "ok",
      applicationId,
      botUserId,
      guildId,
      startedAt,
      finishedAt,
      atomic: false,
      ...matches,
      coverage,
      warnings: CANDIDATE_WARNINGS,
    }
  }
}
