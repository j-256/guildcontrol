import { isDeepStrictEqual } from "node:util"
import { z } from "./lazy-z.js"
import { captureChannelMoveSyncData } from "./channel-move-sync.js"
import { GUILD_OVERVIEW_ID_PATTERN } from "./guild-overview.js"
import { EXACT_ISO_TIMESTAMP_LIMITS } from "./exact-iso-timestamp.js"
import { SERVER_INFO_META_KEY } from "@modelcontextprotocol/server"
import { guildControlServerInfo } from "./mcp-server-info.js"
import { createHash } from "node:crypto"
import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, MCP_READ_RESPONSE_LIMITS, SCHEMA_VERSION } from "./constants.js"
import {
  captureExportRows,
  exportObjectFields,
  invalidExportEvidence,
  MEMBER_EXPORT_FIELDS,
  MEMBER_EXPORT_FORMAT,
  MEMBER_EXPORT_LIMITS,
  MEMBER_EXPORT_STATES,
  MEMBER_EXPORT_WARNINGS,
  type MemberExportArtifact,
  type MemberExportContext,
  type MemberExportDocument,
  type MemberExportLimits,
  type MemberExportRecord,
  type MemberExportResult,
  type NormalizedMemberExportRequest,
} from "./member-export.js"

export const MEMBER_EXPORT_SUMMARY = "Check coverage before retaining or continuing this member export."
export const MEMBER_EXPORT_CONTEXT_FIELDS = Object.freeze(
  [
    "schemaVersion",
    "status",
    "applicationId",
    "botUserId",
    "guildId",
    "startedAt",
    "finishedAt",
    "atomic",
    "limits",
    "coverage",
    "warnings",
  ] as const,
)

export function memberExportDocument(
  context: MemberExportContext,
  members: readonly MemberExportRecord[],
): MemberExportDocument {
  const { schemaVersion, status, applicationId, botUserId, guildId, startedAt, finishedAt, atomic } = context
  const { memberLimit, pageLimit, maxBytes, effectiveMaxBytes } = context.limits
  const { state, startAfterUserId, pagesRead, pagesAccepted, exportedMembers, nextAfterUserId } = context.coverage
  return {
    format: MEMBER_EXPORT_FORMAT,
    schemaVersion,
    status,
    applicationId,
    botUserId,
    guildId,
    startedAt,
    finishedAt,
    atomic,
    limits: { memberLimit, pageLimit, maxBytes, effectiveMaxBytes },
    coverage: { state, startAfterUserId, pagesRead, pagesAccepted, exportedMembers, nextAfterUserId },
    warnings: MEMBER_EXPORT_WARNINGS,
    fields: MEMBER_EXPORT_FIELDS,
    members,
  }
}
export const memberExportIdSchema = z.string().min(1).max(20).regex(GUILD_OVERVIEW_ID_PATTERN)
const bounds = MEMBER_EXPORT_LIMITS
export const memberExportMemberLimitSchema = z.number().int().min(1).max(bounds.maxMembers)
export const memberExportPageLimitSchema = z.number().int().min(1).max(bounds.maxPages)
export const memberExportByteLimitSchema = z.number().int().min(bounds.minBytes).max(bounds.maxBytes)
const warnings = z.tuple([
  z.literal(MEMBER_EXPORT_WARNINGS[0]),
  z.literal(MEMBER_EXPORT_WARNINGS[1]),
  z.literal(MEMBER_EXPORT_WARNINGS[2]),
])
export const memberExportContextShape = {
  schemaVersion: z.literal(SCHEMA_VERSION),
  status: z.enum(["ok", "partial", "unavailable"]),
  applicationId: memberExportIdSchema,
  botUserId: memberExportIdSchema,
  guildId: memberExportIdSchema,
  startedAt: z.iso.datetime({ precision: 3 }),
  finishedAt: z.iso.datetime({ precision: 3 }),
  atomic: z.literal(false),
  limits: z.strictObject({
    memberLimit: memberExportMemberLimitSchema,
    pageLimit: memberExportPageLimitSchema,
    maxBytes: memberExportByteLimitSchema,
    effectiveMaxBytes: memberExportByteLimitSchema,
  }),
  coverage: z.strictObject({
    state: z.enum(MEMBER_EXPORT_STATES),
    startAfterUserId: memberExportIdSchema.nullable(),
    pagesRead: memberExportPageLimitSchema,
    pagesAccepted: z.number().int().min(0).max(bounds.maxPages),
    exportedMembers: z.number().int().min(0).max(bounds.maxMembers),
    nextAfterUserId: memberExportIdSchema.nullable(),
  }),
  warnings,
}

const metadataSchema = z.strictObject(memberExportContextShape)
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error()
}

function validateCoverage(context: MemberExportContext) {
  const { state, pagesRead, pagesAccepted, exportedMembers, nextAfterUserId } = context.coverage
  const failure = state === "invalid-evidence" || state === "provider-unavailable"
  const request = context.limits
  check(
    pagesRead <= request.pageLimit &&
      pagesAccepted === pagesRead - Number(failure) && exportedMembers <= request.memberLimit,
  )
  const beforeLast = (pagesRead - 1) * bounds.nativePage
  const lastLimit = Math.min(bounds.nativePage, request.memberLimit - beforeLast)
  check(lastLimit > 0 && exportedMembers >= beforeLast)
  const lastCount = exportedMembers - beforeLast
  check(lastCount <= lastLimit)
  switch (state) {
    case "exhausted":
      check(lastCount < lastLimit && nextAfterUserId === null)
      break
    case "member-limit":
      check(exportedMembers === request.memberLimit)
      break
    case "page-limit":
      check(pagesRead === request.pageLimit && lastCount === lastLimit && exportedMembers < request.memberLimit)
      break
    case "byte-limit":
      check(lastCount < lastLimit)
      break
    default:
      check(lastCount === 0)
  }
  check(context.status === (state === "exhausted" ? "ok" : pagesAccepted ? "partial" : "unavailable"))
}
export function captureExportContext(value: unknown): MemberExportContext {
  const context = metadataSchema.parse(captureChannelMoveSyncData(value))
  check(
    context.finishedAt >= context.startedAt && !context.startedAt.startsWith("0000") &&
      context.limits.effectiveMaxBytes <= context.limits.maxBytes,
  )
  validateCoverage(context)
  return context
}

function canonicalDocument(document: unknown): MemberExportDocument {
  try {
    const { format, fields, members, ...header } = exportObjectFields(document, [
      "format",
      ...MEMBER_EXPORT_CONTEXT_FIELDS,
      "fields",
      "members",
    ])
    const context = captureExportContext(header)
    const { coverage } = context
    check(
      context.status !== "unavailable" && format === MEMBER_EXPORT_FORMAT &&
        isDeepStrictEqual(captureChannelMoveSyncData(fields), MEMBER_EXPORT_FIELDS),
    )
    const { rows, remainingBytes } = captureExportRows(members, {
      after: coverage.startAfterUserId ?? undefined,
      limit: coverage.exportedMembers,
      sort: false,
      botUserId: context.botUserId,
      rowByteBudget: context.limits.effectiveMaxBytes - MEMBER_EXPORT_HEADER_BYTES,
    })
    check(
      rows.length === coverage.exportedMembers && (coverage.state === "exhausted" ||
        coverage.nextAfterUserId === (rows.at(-1)?.userId ?? coverage.startAfterUserId)),
    )
    const result = memberExportDocument(context, rows)
    if (coverage.state === "byte-limit") {
      check(remainingBytes < MAX_ROW_BYTES + Number(rows.length > 0) && coverage.nextAfterUserId !== maximumId)
    }
    return result
  } catch {
    throw new Error("Discord member export document is invalid")
  }
}
export function serializeMemberExportDocument(document: MemberExportDocument): string {
  return JSON.stringify(canonicalDocument(document))
}
export function buildMemberExportArtifact(input: MemberExportDocument): MemberExportArtifact {
  const document = canonicalDocument(input)
  const json = JSON.stringify(document)
  const byteLength = Buffer.byteLength(json)
  if (byteLength > document.limits.effectiveMaxBytes) invalidExportEvidence()
  return {
    format: MEMBER_EXPORT_FORMAT,
    mediaType: "application/json",
    encoding: "utf-8",
    byteLength,
    digest: "sha256:" + createHash("sha256").update(json).digest("hex"),
    document,
  }
}

const maximumId = DISCORD_SNOWFLAKE_MAX.toString()
const maximumUtc = "9999-12-31T23:59:59.999Z"
const maximumContext: MemberExportContext = {
  schemaVersion: SCHEMA_VERSION,
  status: "unavailable",
  applicationId: maximumId,
  botUserId: maximumId,
  guildId: maximumId,
  startedAt: maximumUtc,
  finishedAt: maximumUtc,
  atomic: false,
  limits: {
    memberLimit: MEMBER_EXPORT_LIMITS.maxMembers,
    pageLimit: MEMBER_EXPORT_LIMITS.maxPages,
    maxBytes: MEMBER_EXPORT_LIMITS.maxBytes,
    effectiveMaxBytes: MEMBER_EXPORT_LIMITS.maxBytes,
  },
  coverage: {
    state: "provider-unavailable",
    startAfterUserId: maximumId,
    pagesRead: MEMBER_EXPORT_LIMITS.maxPages,
    pagesAccepted: MEMBER_EXPORT_LIMITS.maxPages,
    exportedMembers: MEMBER_EXPORT_LIMITS.maxMembers,
    nextAfterUserId: maximumId,
  },
  warnings: MEMBER_EXPORT_WARNINGS,
}
function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value))
}
function mcpEnvelope(structuredContent: unknown) {
  // The modern protocol adds serverInfo after the application handler; legacy responses are smaller
  return {
    _meta: { [SERVER_INFO_META_KEY]: guildControlServerInfo() },
    content: [{ type: "text", text: MEMBER_EXPORT_SUMMARY }],
    structuredContent,
  }
}
// Longest status and coverage strings, positive uint64 IDs, four-digit UTC years, and maximum count widths bound the envelope
const MAX_ENVELOPE_BYTES = jsonBytes(mcpEnvelope({
  ...maximumContext,
  artifact: {
    format: MEMBER_EXPORT_FORMAT,
    mediaType: "application/json",
    encoding: "utf-8",
    byteLength: MEMBER_EXPORT_LIMITS.maxBytes,
    digest: "sha256:" + "0".repeat(64),
    document: null,
  },
})) - jsonBytes(null)
// An omitted row cannot exceed this shape even if every role ID and both timestamps have maximum width
const maximumTimestamp = { state: "reported", value: "0".repeat(EXACT_ISO_TIMESTAMP_LIMITS.maximumCharacters) }
const MAX_ROW_BYTES = jsonBytes({
  userId: maximumId,
  roleIds: Array<string>(DISCORD_LIMITS.guildRoles).fill(maximumId),
  bot: false,
  joinedAt: maximumTimestamp,
  pending: false,
  timeoutUntil: maximumTimestamp,
})
export const MEMBER_EXPORT_HEADER_BYTES = jsonBytes(memberExportDocument(maximumContext, []))

export function memberExportLimits(request: NormalizedMemberExportRequest, outputMaxBytes: number): MemberExportLimits {
  if (
    !Number.isSafeInteger(outputMaxBytes) || outputMaxBytes < MCP_READ_RESPONSE_LIMITS.minimumBytes ||
    outputMaxBytes > MCP_READ_RESPONSE_LIMITS.maximumBytes
  ) throw new RangeError("Discord member export response budget is invalid")
  const { memberLimit, pageLimit, maxBytes } = request
  return {
    memberLimit,
    pageLimit,
    maxBytes,
    effectiveMaxBytes: Math.min(maxBytes, outputMaxBytes - MAX_ENVELOPE_BYTES),
  }
}
export function checkExportEnvelope(result: MemberExportResult, outputMaxBytes: number): void {
  if (jsonBytes(mcpEnvelope(result)) > outputMaxBytes) invalidExportEvidence()
}
export function fittingMemberExportPrefix(
  rows: readonly MemberExportRecord[],
  remainingBytes: number,
  precedingMembers: number,
) {
  // Each canonical row and its preceding comma have an independent, additive UTF-8 cost
  let bytes = 0, count = 0
  for (const row of rows) {
    const cost = jsonBytes(row) + (precedingMembers + count === 0 ? 0 : 1)
    if (bytes + cost > remainingBytes) break
    bytes += cost
    count++
  }
  return { bytes, count }
}
