import { types as utilTypes } from "node:util"
import { SCHEMA_VERSION } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { DiscordApiError, PolicyError } from "./errors.js"
import {
  assertGuildOverviewNotAborted,
  canonicalGuildOverviewId,
  GuildOverviewEvidenceError,
} from "./guild-overview.js"
import { captureGuildOverviewPort } from "./guild-overview-service.js"
import {
  captureExportRows,
  MEMBER_EXPORT_LIMITS,
  MEMBER_EXPORT_WARNINGS,
  type MemberExportContext,
  type MemberExportCoverage,
  type MemberExportRecord,
  type MemberExportRequest,
  type MemberExportResult,
  normalizeMemberExportRequest,
} from "./member-export.js"
import {
  buildMemberExportArtifact,
  checkExportEnvelope,
  fittingMemberExportPrefix,
  MEMBER_EXPORT_HEADER_BYTES,
  memberExportDocument,
  memberExportLimits,
} from "./member-export-artifact.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import type { ScopePolicy } from "./policy.js"
import { throwGlobalResourceReadError } from "./thread-discovery.js"
import type { RequestOptions } from "./types.js"

type MemberExportPolicy = Pick<ScopePolicy, "assertGuildAllowed" | "assertMemberDirectoryAllowed">
export interface GuildMemberExportServiceOptions {
  policy: MemberExportPolicy
  listGuildMemberExportPage: DiscordClient["listGuildMemberExportPage"]
  outputMaxBytes: number
  now?: () => Date
}
export function captureMemberExportPolicy(policy: MemberExportPolicy): MemberExportPolicy {
  return Object.freeze({
    assertGuildAllowed: captureGuildOverviewPort(policy, "assertGuildAllowed"),
    assertMemberDirectoryAllowed: captureGuildOverviewPort(policy, "assertMemberDirectoryAllowed"),
  })
}
export function assertMemberExportScope(policy: MemberExportPolicy, guildId: string, options: RequestOptions): void {
  assertGuildOverviewNotAborted(options)
  try {
    policy.assertGuildAllowed(guildId)
    policy.assertMemberDirectoryAllowed(guildId)
  } catch {
    throw new PolicyError("Discord member export read scope could not be verified")
  }
  assertGuildOverviewNotAborted(options)
}
export function throwMemberExportAccessError(error: unknown, options: RequestOptions): void {
  throwGlobalResourceReadError(error, options)
  if (
    error && typeof error === "object" && !utilTypes.isProxy(error) &&
    Object.getPrototypeOf(error) === DiscordApiError.prototype &&
    Object.getOwnPropertyDescriptor(error, "status")?.value === 403
  ) {
    throw new DiscordApiError({
      status: 403,
      method: "GET",
      route: "/guilds/{guild.id}",
      message: "Discord member export access denied",
    })
  }
}
function clock(now: () => Date): string {
  try {
    const iso = Date.prototype.toISOString.call(now())
    if (iso.length === 24 && !iso.startsWith("0000")) return iso
  } catch { /* The clock may carry private diagnostics */ }
  throw new Error("Discord member export observation window is invalid")
}
export class GuildMemberExportService {
  readonly #policy: MemberExportPolicy
  readonly #read: GuildMemberExportServiceOptions["listGuildMemberExportPage"]
  readonly #now: () => Date
  readonly #outputMaxBytes: number
  constructor(options: GuildMemberExportServiceOptions) {
    this.#policy = captureMemberExportPolicy(options.policy)
    this.#read = captureGuildOverviewPort(options, "listGuildMemberExportPage")
    this.#outputMaxBytes = options.outputMaxBytes
    this.#now = "now" in options ? captureGuildOverviewPort(options, "now") : () => new Date()
  }
  async collect(
    appId: string,
    botId: string,
    raw: MemberExportRequest,
    options: RequestOptions = {},
  ): Promise<MemberExportResult> {
    const request = normalizeMemberExportRequest(raw), captured = captureNativeRequestOptions(options)
    const applicationId = canonicalGuildOverviewId(appId), botUserId = canonicalGuildOverviewId(botId)
    const limits = memberExportLimits(request, this.#outputMaxBytes)
    const assertCurrent = () => assertMemberExportScope(this.#policy, request.guildId, captured)
    assertCurrent()
    const startedAt = clock(this.#now)
    const members: MemberExportRecord[] = []
    let pagesRead = 0, pagesAccepted = 0, cursor = request.afterUserId
    let remainingBytes = limits.effectiveMaxBytes - MEMBER_EXPORT_HEADER_BYTES
    let state: MemberExportCoverage["state"]
    for (;;) {
      const limit = Math.min(MEMBER_EXPORT_LIMITS.nativePage, limits.memberLimit - members.length)
      assertCurrent()
      pagesRead++
      let response: readonly MemberExportRecord[]
      try {
        response = await this.#read(request.guildId, cursor, limit, captured)
      } catch (error) {
        assertCurrent()
        throwMemberExportAccessError(error, captured)
        state = error && typeof error === "object" && !utilTypes.isProxy(error) &&
            Object.getPrototypeOf(error) === GuildOverviewEvidenceError.prototype
          ? "invalid-evidence"
          : "provider-unavailable"
        break
      }
      assertCurrent()
      let page: readonly MemberExportRecord[]
      try {
        page = captureExportRows(response, { after: cursor, limit, sort: true, botUserId }).rows
      } catch {
        state = "invalid-evidence"
        break
      }
      pagesAccepted++
      const prefix = fittingMemberExportPrefix(page, remainingBytes, members.length)
      members.push(...page.slice(0, prefix.count))
      remainingBytes -= prefix.bytes
      cursor = members.at(-1)?.userId ?? request.afterUserId
      if (prefix.count !== page.length) {
        state = "byte-limit"
        break
      }
      if (page.length < limit) {
        state = "exhausted"
        break
      }
      if (members.length === limits.memberLimit) {
        state = "member-limit"
        break
      }
      if (pagesAccepted === limits.pageLimit) {
        state = "page-limit"
        break
      }
    }
    const finishedAt = clock(this.#now)
    assertCurrent()
    if (finishedAt < startedAt) throw new Error("Discord member export observation window is invalid")
    const context: MemberExportContext = {
      schemaVersion: SCHEMA_VERSION,
      status: state === "exhausted" ? "ok" : pagesAccepted ? "partial" : "unavailable",
      applicationId,
      botUserId,
      guildId: request.guildId,
      startedAt,
      finishedAt,
      atomic: false,
      limits,
      coverage: {
        state,
        startAfterUserId: request.afterUserId ?? null,
        pagesRead,
        pagesAccepted,
        exportedMembers: members.length,
        nextAfterUserId: state === "exhausted" ? null : cursor ?? null,
      },
      warnings: MEMBER_EXPORT_WARNINGS,
    }
    const result = {
      ...context,
      artifact: pagesAccepted ? buildMemberExportArtifact(memberExportDocument(context, members)) : null,
    }
    checkExportEnvelope(result, this.#outputMaxBytes)
    assertCurrent()
    return result
  }
}
