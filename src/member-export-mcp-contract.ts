import { isDeepStrictEqual } from "node:util"
import { DISCORD_LIMITS } from "./constants.js"
import { EXACT_ISO_TIMESTAMP_LIMITS, exactIsoTimestampInstant } from "./exact-iso-timestamp.js"
import { z } from "./lazy-z.js"
import {
  exportObjectFields,
  MEMBER_EXPORT_FIELDS,
  MEMBER_EXPORT_FORMAT,
  MEMBER_EXPORT_LIMITS,
  type MemberExportArtifact,
  type MemberExportDocument,
  type MemberExportResult,
  type NormalizedMemberExportRequest,
} from "./member-export.js"
import {
  buildMemberExportArtifact,
  captureExportContext,
  checkExportEnvelope,
  MEMBER_EXPORT_CONTEXT_FIELDS,
  memberExportByteLimitSchema as maxBytes,
  memberExportContextShape as context,
  memberExportIdSchema as id,
  memberExportLimits,
  memberExportMemberLimitSchema as memberLimit,
  memberExportPageLimitSchema as pageLimit,
} from "./member-export-artifact.js"

const bounds = MEMBER_EXPORT_LIMITS
export const memberExportInputSchema = z.strictObject({
  guildId: id.describe("Exact Discord server ID as a decimal string. The guild must be in scope for this operation."),
  afterUserId: id.optional().describe("Exact user ID to resume after. Use the last exported user ID from the prior result."),
  memberLimit: memberLimit.optional().describe("Maximum members to include in this export."),
  pageLimit: pageLimit.optional().describe("Maximum directory pages to fetch for this export."),
  maxBytes: maxBytes.optional().describe("Maximum UTF-8 bytes of the exported JSON."),
})
const observedTime = z.string().min(EXACT_ISO_TIMESTAMP_LIMITS.minimumCharacters).max(
  EXACT_ISO_TIMESTAMP_LIMITS.maximumCharacters,
)
  .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?(?:Z|[+-][0-9]{2}:[0-9]{2})$/u)
  .refine((value) => {
    try {
      exactIsoTimestampInstant(value)
      return true
    } catch {
      return false
    }
  })
const timestamp = z.union([
  z.strictObject({ state: z.literal("unreported") }),
  z.strictObject({ state: z.literal("reported"), value: observedTime.nullable() }),
])
const member = z.strictObject({
  userId: id,
  roleIds: z.array(id).max(DISCORD_LIMITS.guildRoles).meta({ uniqueItems: true }),
  bot: z.boolean().nullable(),
  joinedAt: timestamp,
  pending: z.boolean().nullable(),
  timeoutUntil: timestamp,
})
const fields = z.tuple([
  z.literal(MEMBER_EXPORT_FIELDS[0]),
  z.literal(MEMBER_EXPORT_FIELDS[1]),
  z.literal(MEMBER_EXPORT_FIELDS[2]),
  z.literal(MEMBER_EXPORT_FIELDS[3]),
  z.literal(MEMBER_EXPORT_FIELDS[4]),
  z.literal(MEMBER_EXPORT_FIELDS[5]),
])
const document = z.strictObject({
  format: z.literal(MEMBER_EXPORT_FORMAT),
  ...context,
  fields,
  members: z.array(member).max(bounds.maxMembers),
})
const artifact = z.strictObject({
  format: z.literal(MEMBER_EXPORT_FORMAT),
  mediaType: z.literal("application/json"),
  encoding: z.literal("utf-8"),
  byteLength: z.number().int().min(1).max(bounds.maxBytes),
  digest: z.string().length(71).regex(/^sha256:[a-f0-9]{64}$/u),
  document,
})
export const memberExportOutputSchema = z.strictObject({ ...context, artifact: artifact.nullable() }).meta({
  allOf: [
    {
      if: { properties: { status: { const: "unavailable" } } },
      then: {
        properties: {
          artifact: { type: "null" },
          coverage: {
            properties: {
              state: { enum: ["provider-unavailable", "invalid-evidence"] },
              pagesRead: { const: 1 },
              pagesAccepted: { const: 0 },
              exportedMembers: { const: 0 },
            },
          },
        },
      },
      else: {
        properties: { artifact: { type: "object" }, coverage: { properties: { pagesAccepted: { minimum: 1 } } } },
      },
    },
    {
      if: { properties: { status: { const: "ok" } } },
      then: {
        properties: { coverage: { properties: { state: { const: "exhausted" }, nextAfterUserId: { type: "null" } } } },
      },
      else: { properties: { coverage: { properties: { state: { not: { const: "exhausted" } } } } } },
    },
  ],
})

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error()
}
export function validateMemberExportResult(
  raw: unknown,
  expected: {
    applicationId: string
    botUserId: string
    request: NormalizedMemberExportRequest
    outputMaxBytes: number
  },
): MemberExportResult {
  try {
    const { request, outputMaxBytes } = expected
    const { artifact: rawArtifact, ...root } = exportObjectFields(raw, [...MEMBER_EXPORT_CONTEXT_FIELDS, "artifact"])
    const context = captureExportContext(root)
    check(
      context.applicationId === expected.applicationId && context.botUserId === expected.botUserId &&
        context.guildId === request.guildId &&
        context.coverage.startAfterUserId === (request.afterUserId ?? null) &&
        isDeepStrictEqual(context.limits, memberExportLimits(request, outputMaxBytes)),
    )
    const coverage = context.coverage
    let verified: MemberExportArtifact | null = null
    if (rawArtifact === null) {
      check(context.status === "unavailable" && coverage.nextAfterUserId === coverage.startAfterUserId)
    } else {
      check(context.status !== "unavailable")
      const wrapper = exportObjectFields(rawArtifact, [
        "format",
        "mediaType",
        "encoding",
        "byteLength",
        "digest",
        "document",
      ])
      const canonical = buildMemberExportArtifact(wrapper.document as MemberExportDocument)
      check(MEMBER_EXPORT_CONTEXT_FIELDS.every((key) => isDeepStrictEqual(canonical.document[key], context[key])))
      verified = canonical
      check(
        wrapper.format === verified.format && wrapper.mediaType === verified.mediaType &&
          wrapper.encoding === verified.encoding &&
          wrapper.byteLength === verified.byteLength && wrapper.digest === verified.digest,
      )
    }
    const result = { ...context, artifact: verified }
    checkExportEnvelope(result, outputMaxBytes)
    return result
  } catch {
    throw new Error("Discord member export result is invalid")
  }
}
