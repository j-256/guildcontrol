import { INLINE_UPLOAD_POSITIONS, MAX_INLINE_UPLOAD_BINDINGS } from "./channel-file-inline-image.js"
import { compileNormalizedGuildRichEmbedLayout, GUILD_RICH_EMBED_LAYOUT_VERSION, GUILD_RICH_EMBED_LIMITS, type NormalizedGuildRichEmbedLayout } from "./guild-rich-embed.js"
import { isDeepStrictEqual } from "node:util"
import { resolve } from "node:path"
import { z } from "./lazy-z.js"
import { CONTENT_FREE_ERROR_PATTERN, CONTENT_FREE_IDENTIFIER_PATTERN, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import { captureMessageAttachmentEditValue, normalizeMessageAttachmentEditRequest, type MessageAttachmentEditRequest } from "./message-attachment-edit-evidence.js"
import type { MessageAttachmentEditPlan, MessageAttachmentEditResult } from "./message-attachment-edit-service.js"
import { discordMessageUrl, stableString } from "./normalize.js"
import { DISCORD_PERMISSION_NAMES } from "./permissions.js"
import { REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import { OPERATION_KEY_HASH_PATTERN } from "./operation-store.js"

const id = z.string().regex(/^[1-9][0-9]{0,19}$/u).refine(value => BigInt(value) <= DISCORD_SNOWFLAKE_MAX)
const digest = z.string().regex(REVIEWED_PLAN_DIGEST_PATTERN)
const hash = z.string().regex(OPERATION_KEY_HASH_PATTERN)
const activityId = z.string().regex(CONTENT_FREE_IDENTIFIER_PATTERN)
const errorCode = z.string().regex(CONTENT_FREE_ERROR_PATTERN)
const content = z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("preserve") }), z.strictObject({ kind: z.literal("replace"), value: z.string().max(DISCORD_LIMITS.messageContentCharacters) })])
const attachment = z.strictObject({ id, filename: z.string().min(1).max(1024), sizeBytes: z.number().int().min(0).max(2_147_483_647), descriptionPresent: z.boolean() })
const attachments = z.array(attachment).max(DISCORD_LIMITS.channelMessageFiles).refine(rows => new Set(rows.map(row => row.id)).size === rows.length)
const ids = z.array(id).max(DISCORD_LIMITS.channelMessageFiles).refine(values => new Set(values).size === values.length)
const permissionNames = z.array(z.string().refine(value => (DISCORD_PERMISSION_NAMES as readonly string[]).includes(value))).max(DISCORD_PERMISSION_NAMES.length).refine(values => new Set(values).size === values.length)
const upload = z.strictObject({ canonicalPath: z.string().min(1).max(4096), containedByConfiguredRoot: z.literal(true), ownerMatchesProcess: z.literal(true), regularFile: z.literal(true), singleLink: z.literal(true), stableRead: z.literal(true), sizeBytes: z.number().int().min(1).max(DISCORD_LIMITS.attachmentBytes), slot: z.number().int().min(0).max(DISCORD_LIMITS.channelMessageFiles - 1), filename: z.string().min(1).max(DISCORD_LIMITS.attachmentFilenameCharacters), description: z.string().min(1).max(DISCORD_LIMITS.attachmentDescriptionCharacters).nullable() })
const embedLayout = z.strictObject({
  version: z.literal(GUILD_RICH_EMBED_LAYOUT_VERSION),
  embeds: z.array(z.record(z.string(), z.unknown())).min(1).max(GUILD_RICH_EMBED_LIMITS.embeds),
}).refine(value => {
  try { compileNormalizedGuildRichEmbedLayout(value as unknown as NormalizedGuildRichEmbedLayout); return true } catch { return false }
})
const inlineFields = {
  embedIndex: z.number().int().min(0).max(GUILD_RICH_EMBED_LIMITS.embeds - 1),
  position: z.enum(INLINE_UPLOAD_POSITIONS),
  filename: z.string().min(1).max(DISCORD_LIMITS.attachmentFilenameCharacters),
}
const observedEmbeds = z.strictObject({
  layout: embedLayout.nullable(),
  inlineUploads: z.array(z.strictObject({ ...inlineFields, attachmentId: id })).max(MAX_INLINE_UPLOAD_BINDINGS),
})
const targetEmbeds = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("preserve") }),
  z.strictObject({ kind: z.literal("clear") }),
  z.strictObject({ kind: z.literal("replace"), layout: embedLayout,
    inlineUploads: z.array(z.strictObject(inlineFields)).min(1).max(MAX_INLINE_UPLOAD_BINDINGS).optional() }),
])
const planSchema = z.strictObject({
  application: z.strictObject({ id, botId: id }),
  channel: z.strictObject({ guildId: id, id, parentId: id.nullable(), type: z.union([z.literal(0), z.literal(5), z.literal(10), z.literal(11), z.literal(12)]) }),
  message: z.strictObject({ id, channelId: id, content: z.string().max(DISCORD_LIMITS.messageContentCharacters), pinned: z.boolean(), attachments, presentation: observedEmbeds.optional() }),
  target: z.strictObject({ content, presentation: targetEmbeds.optional(), retainedAttachmentIds: ids, removedAttachmentIds: ids, uploads: z.array(upload).max(DISCORD_LIMITS.channelMessageFiles), finalAttachmentCount: z.number().int().min(0).max(DISCORD_LIMITS.channelMessageFiles) }),
  totalBytes: z.number().int().min(0).max(DISCORD_LIMITS.attachmentBytes), maxBytes: z.number().int().min(1).max(DISCORD_LIMITS.attachmentBytes),
  permission: z.strictObject({ administrator: z.boolean(), confidence: z.literal("complete"), effectivePermissionNames: permissionNames, effectivePermissions: z.string().regex(/^(0|[1-9][0-9]{0,19})$/u), permissionSourceChannelId: id, privateThreadAccess: z.enum(["lookup-succeeded", "not-applicable"]), requiredPermissionNames: permissionNames }),
  operationKeyHash: hash, digest, createdAt: z.string().min(1).max(64), warnings: z.array(z.string().max(2048)).max(32), schemaVersion: z.literal(SCHEMA_VERSION), writeRequired: z.boolean(), status: z.enum(["planned", "already-current"]),
})
const contextFields = { applicationId: id, botId: id, guildId: id, channelId: id, messageId: id, activityId, operationKeyHash: hash, planDigest: digest, schemaVersion: z.literal(SCHEMA_VERSION) }
const resultSchema = z.strictObject({ ...contextFields, activityId: activityId.nullable(), attachments, status: z.enum(["completed", "already-current"]), url: z.string().max(256) })
const failureSchema = z.strictObject({ ...contextFields, status: z.enum(["failed", "uncertain", "completed-operation-record-failed", "completed-audit-failed"]), error: errorCode, mutationAcknowledged: z.boolean(), readbackMatched: z.boolean(), operationRecordError: z.enum(["OperationRecordError", "ReservationOwnershipUnconfirmed"]).nullable(), activityRecordError: z.literal("ActivityRecordError").nullable() })
export const messageAttachmentEditMcpPlanOutputSchema = planSchema
const confirmationSchema = z.strictObject({ channelId: id, messageId: id, operationKeyHash: hash, planDigest: digest, status: z.enum(["confirmation-declined", "confirmation-invalid"]), reason: z.string(), schemaVersion: z.literal(SCHEMA_VERSION) })
const changedSchema = z.strictObject({ channelId: id, messageId: id, operationKeyHash: hash, actualDigest: digest, expectedDigest: digest, reason: z.string(), schemaVersion: z.literal(SCHEMA_VERSION), status: z.literal("plan-changed") })
export const messageAttachmentEditMcpExecuteOutputSchema = z.union([resultSchema, confirmationSchema, changedSchema])
export type MessageAttachmentEditMcpFailure = z.infer<typeof failureSchema>
export interface MessageAttachmentEditMcpContext { request: MessageAttachmentEditRequest; applicationId: string; botId: string; maximumBytes: number }
function fail(): never { throw new Error("Discord attachment edit output is invalid or unavailable") }
function sameIds(left: readonly string[], right: readonly string[]): boolean { return left.length === right.length && left.every(value => right.includes(value)) }
function bound(value: { applicationId: string; botId: string; channelId: string; messageId: string; operationKeyHash: string; planDigest: string }, context: MessageAttachmentEditMcpContext, expectedDigest: string): void {
  const request = normalizeMessageAttachmentEditRequest(context.request)
  if (value.applicationId !== context.applicationId || value.botId !== context.botId || value.channelId !== request.channelId || value.messageId !== request.messageId || value.operationKeyHash !== request.operationKeyHash || value.planDigest !== expectedDigest) fail()
}
export function captureMessageAttachmentEditMcpPlan(value: unknown, context: MessageAttachmentEditMcpContext): MessageAttachmentEditPlan {
  try {
    const plan = planSchema.parse(captureMessageAttachmentEditValue(value)), request = normalizeMessageAttachmentEditRequest(context.request)
    bound({ applicationId: plan.application.id, botId: plan.application.botId, channelId: plan.channel.id, messageId: plan.message.id, operationKeyHash: plan.operationKeyHash, planDigest: plan.digest }, context, plan.digest)
    if (plan.message.channelId !== request.channelId || plan.totalBytes > plan.maxBytes || plan.maxBytes > context.maximumBytes || Number.isNaN(Date.parse(plan.createdAt)) || plan.status !== (plan.writeRequired ? "planned" : "already-current")) fail()
    const retained = request.attachments.filter(row => row.kind === "retain").map(row => row.attachmentId), uploads = request.attachments.filter(row => row.kind === "upload")
    const removed = plan.message.attachments.filter(row => !retained.includes(row.id)).map(row => row.id)
    if (!sameIds(plan.target.retainedAttachmentIds, retained) || !sameIds(plan.target.removedAttachmentIds, removed) || retained.some(value => !plan.message.attachments.some(row => row.id === value)) || !isDeepStrictEqual(plan.target.content, request.content) || plan.target.uploads.length !== uploads.length || plan.target.finalAttachmentCount !== retained.length + uploads.length) fail()
    if (stableString(plan.target.presentation ?? null) !== stableString(request.presentation ?? null)
      || Boolean(plan.message.presentation) !== Boolean(request.presentation)) fail()
    if (plan.message.presentation) {
      const { layout, inlineUploads } = plan.message.presentation
      const positions = new Set(inlineUploads.map(binding => `${binding.embedIndex}:${binding.position}`))
      if (positions.size !== inlineUploads.length || inlineUploads.some(binding => !layout?.embeds[binding.embedIndex]
        || !plan.message.attachments.some(row => row.id === binding.attachmentId && row.filename === binding.filename)
        || request.presentation?.kind === "preserve" && !retained.includes(binding.attachmentId))) fail()
      if (!plan.writeRequired && (request.presentation?.kind === "replace"
        || request.presentation?.kind === "clear" && layout !== null)) fail()
    }
    let slot = 0
    for (const [index, expected] of uploads.entries()) {
      while (retained.includes(String(slot))) slot++
      const actual = plan.target.uploads[index]!
      if (actual.slot !== slot++ || actual.canonicalPath !== resolve(expected.filePath) || actual.filename !== expected.filename || actual.description !== expected.description) fail()
    }
    if (plan.totalBytes !== plan.target.uploads.reduce((total, row) => total + row.sizeBytes, 0) || !plan.writeRequired && (uploads.length > 0 || removed.length > 0 || request.content.kind === "replace" && request.content.value !== plan.message.content)) fail()
    return captureMessageAttachmentEditValue(plan) as unknown as MessageAttachmentEditPlan
  } catch { fail() }
}
export function captureMessageAttachmentEditMcpResult(value: unknown, context: MessageAttachmentEditMcpContext, expectedDigest: string): MessageAttachmentEditResult {
  try {
    const result = resultSchema.parse(captureMessageAttachmentEditValue(value)), request = normalizeMessageAttachmentEditRequest(context.request)
    bound(result, context, expectedDigest)
    if (result.url !== discordMessageUrl(result.guildId, request.channelId, request.messageId) || (result.status === "already-current") !== (result.activityId === null) || result.attachments.length !== request.attachments.length) fail()
    const retained = request.attachments.filter(row => row.kind === "retain").map(row => row.attachmentId), uploads = request.attachments.filter(row => row.kind === "upload")
    if (retained.some(id => !result.attachments.some(row => row.id === id)) || result.status === "already-current" && uploads.length) fail()
    const added = result.attachments.filter(row => !retained.includes(row.id))
    for (const expected of uploads) if (added.filter(row => row.filename === expected.filename && row.sizeBytes > 0 && row.descriptionPresent === (expected.description !== null)).length !== 1) fail()
    if (added.reduce((total, row) => total + row.sizeBytes, 0) > context.maximumBytes) fail()
    return captureMessageAttachmentEditValue(result) as MessageAttachmentEditResult
  } catch { fail() }
}
export function captureMessageAttachmentEditMcpFailure(value: unknown, context: MessageAttachmentEditMcpContext, expectedDigest: string): MessageAttachmentEditMcpFailure {
  try {
    const failure = failureSchema.parse(captureMessageAttachmentEditValue(value))
    bound(failure, context, expectedDigest)
    if (failure.readbackMatched && !failure.mutationAcknowledged || failure.status === "failed" && (failure.mutationAcknowledged || failure.readbackMatched)) fail()
    if (failure.status.startsWith("completed-") && (!failure.mutationAcknowledged || !failure.readbackMatched)) fail()
    return captureMessageAttachmentEditValue(failure)
  } catch { fail() }
}
