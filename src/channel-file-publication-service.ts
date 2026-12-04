import {
  canonicalChannelFileRecipientId, channelFileAddressingReviewProof, channelFileNotificationReview, checkChannelFileReplyReference,
  normalizeChannelFileAddressing, projectChannelFileReply, type ChannelFileAddressing, type ChannelFileReply,
} from "./channel-file-addressing.js"
import { createHash, randomUUID } from "node:crypto"
import { MAX_INLINE_UPLOAD_BINDINGS, composeEmbedInlineUploads, embedInlineUploads, stripVerifiedEmbedInlineUploads, type EmbedInlineUploadSelection } from "./channel-file-inline-image.js"
import { basename, isAbsolute, resolve } from "node:path"
import { isDeepStrictEqual, types as utilTypes } from "node:util"
import type {
  ActivityStore,
  AttachmentMessageActivity,
} from "./activity-log.js"
import {
  AttachmentFileError,
  readChannelPublicationFileSnapshot,
  type AttachmentFileReview,
  type AttachmentFileSnapshot,
} from "./attachment-file.js"
import {
  CONNECTOR_LIMITS,
  DISCORD_CHANNEL_TYPES,
  DISCORD_LIMITS,
  DISCORD_SNOWFLAKE_MAX,
  SCHEMA_VERSION,
} from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import {
  AttachmentMessageExecutionError,
  AttachmentMessageOperationConflictError,
  AttachmentMessagePlanChangedError,
  DiscordApiError,
} from "./errors.js"
import { EMBED_LAYOUT_LIMITS } from "./embed-layout.js"
import {
  GUILD_RICH_EMBED_LIMITS,
  compileNormalizedGuildRichEmbedLayout,
  matchGuildRichEmbedResponse,
  normalizeGuildRichEmbedLayout,
  reviewGuildRichEmbedLayout,
  reviewGuildRichEmbedPresentation,
  snapshotGuildRichEmbedResponse,
  type GuildRichEmbedInput,
  type NormalizedGuildRichEmbedLayout,
} from "./guild-rich-embed.js"
import { InteractionLimiter } from "./interaction-limiter.js"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"
import { discordMessageUrl } from "./normalize.js"
import {
  operationKeyHash,
  type OperationStore,
  type StandardOperationReceipt,
} from "./operation-store.js"
import {
  ALL_KNOWN_PERMISSION_BITS,
  DISCORD_PERMISSIONS,
  evaluateBotChannelPermissions,
  type BotChannelPermissionResult,
  type DiscordPermissionName,
} from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import {
  createReviewedPlanKey,
  reviewedPlanDigest,
  REVIEWED_PLAN_DIGEST_PATTERN,
} from "./reviewed-plan.js"
import type {
  DiscordChannel,
  DiscordGuildMember,
  DiscordMessage,
  DiscordRole,
  RequestOptions,
} from "./types.js"

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u
const FILENAME_CONTROL = /[\\/\u0000-\u001F\u007F]/u
const ROLE_OR_BROADCAST = /<@&|@everyone|@here/iu
const THREADS: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcementThread,
  DISCORD_CHANNEL_TYPES.publicThread,
  DISCORD_CHANNEL_TYPES.privateThread,
])
const CHANNELS: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.text,
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.announcementThread,
  DISCORD_CHANNEL_TYPES.publicThread,
  DISCORD_CHANNEL_TYPES.privateThread,
])
const SNAPSHOT_LIMITS = Object.freeze({
  requestNodes: 2048,
  providerNodes: 100_000,
  requestDepth: 16,
  providerDepth: 32,
  providerArrayItems: 5000,
  objectKeys: 256,
})
const PREVIEW_BYTES = 65_536
const UNAVAILABLE = "channel-file-publication-evidence-unavailable"
const MENTION_POLICY = Object.freeze({
  parse: Object.freeze([]) as readonly [],
  roles: Object.freeze([]) as readonly [],
  users: Object.freeze([]) as readonly [],
  repliedUser: false as const,
})

export interface ChannelFilePublicationRequest extends EmbedInlineUploadSelection, ChannelFileAddressing {
  channelId: string
  files: readonly {
    filePath: string
    filename?: string
    description?: string
  }[]
  content?: string
  embeds?: readonly GuildRichEmbedInput[]
  operationKey: string
}
export interface NormalizedChannelFilePublicationRequest extends EmbedInlineUploadSelection, ChannelFileAddressing {
  mode: "files"
  channelId: string
  files: { filePath: string; filename: string; description: string | null }[]
  content: string | null
  embedLayout?: NormalizedGuildRichEmbedLayout
  operationKeyHash: string
}
export interface ChannelFilePublicationPlan {
  mode: "files"
  application: { id: string; botId: string }
  channel: {
    guildId: string
    id: string
    parentId: string | null
    type: number
  }
  createdAt: string
  digest: string
  files: (AttachmentFileReview & {
    filename: string
    description: string | null
  })[]
  totalBytes: number
  maxBytes: number
  mentionPolicy: ReturnType<typeof channelFileNotificationReview>["allowed"]
  reply?: ChannelFileReply
  notificationAuthorization?: ReturnType<typeof channelFileNotificationReview>["authorization"]
  addressingReviewProof?: string
  operationKeyHash: string
  permission: {
    administrator: boolean
    confidence: "complete"
    effectivePermissionNames: DiscordPermissionName[]
    effectivePermissions: string
    permissionSourceChannelId: string
    privateThreadAccess: "lookup-succeeded" | "not-applicable"
    requiredPermissionNames: DiscordPermissionName[]
  }
  target: EmbedInlineUploadSelection & { content: string | null; embeds?: NormalizedGuildRichEmbedLayout["embeds"] }
  warnings: string[]
  schemaVersion: number
  status: "planned"
}
export interface ChannelFilePublicationResult {
  mode: "files"
  applicationId: string
  botId: string
  guildId: string
  channelId: string
  messageId: string
  activityId: string
  operationKeyHash: string
  planDigest: string
  attachments: {
    id: string
    filename: string
    sizeBytes: number
    descriptionPresent: boolean
  }[]
  schemaVersion: number
  status: "completed"
  url: string
}
export interface ChannelFilePublicationServiceOptions {
  activityStore: ActivityStore
  attachmentMaxBytes: number
  attachmentRoots: readonly string[]
  client: Pick<
    DiscordClient,
    | "getChannel"
    | "getGuild"
    | "getGuildMember"
    | "getGuildRoles"
    | "getThreadMember"
  > &
    Partial<
      Pick<
        DiscordClient,
        | "getCurrentApplication"
        | "getCurrentUser"
        | "createChannelFileMessage"
        | "getChannelFileMessage"
      >
    >
  clock?: () => Date
  limiter: InteractionLimiter
  operationStore: OperationStore
  planKey?: Uint8Array
  addressingReviewKey?: Uint8Array
  policy: ScopePolicy
  randomId?: () => string
}
interface State {
  guildId: string
  channel: DiscordChannel
  parent: DiscordChannel | null
  files: AttachmentFileSnapshot[]
  authority: unknown
  permission: BotChannelPermissionResult
  required: DiscordPermissionName[]
  reply?: ChannelFileReply
  notification?: ReturnType<typeof channelFileNotificationReview>
}
class EvidenceError extends Error {
  override name = "AttachmentMessageStateError"
  constructor(
    readonly reason: "identity" | "authority" | "files" | "message" | "receipt",
  ) {
    super(`Channel file publication ${reason} evidence is unavailable`)
  }
}
function unicode(value: string): void {
  try {
    encodeURIComponent(value)
  } catch {
    throw new RangeError(
      "Channel file publication text contains invalid Unicode",
    )
  }
}
function canonical(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^[1-9][0-9]{0,19}$/u.test(value) ||
    BigInt(value) > DISCORD_SNOWFLAKE_MAX
  )
    throw new EvidenceError("identity")
}
function dense(
  value: unknown,
  maximum: number,
  minimum = 0,
): asserts value is unknown[] {
  if (
    !Array.isArray(value) ||
    value.length < minimum ||
    value.length > maximum ||
    Array.from({ length: value.length }, (_, i) =>
      Object.hasOwn(value, i),
    ).some((present) => !present)
  )
    throw new EvidenceError("authority")
}
function snapshot(value: unknown, provider = false): unknown {
  const active = new Set<object>()
  let nodes = 0
  function copy(item: unknown, depth: number, inlineUploadList = false): unknown {
    if (
      ++nodes >
        (provider
          ? SNAPSHOT_LIMITS.providerNodes
          : SNAPSHOT_LIMITS.requestNodes) ||
      depth >
        (provider
          ? SNAPSHOT_LIMITS.providerDepth
          : SNAPSHOT_LIMITS.requestDepth)
    )
      throw new RangeError(
        "Channel file request exceeds its structured-data bound",
      )
    if (
      item === null ||
      typeof item === "string" ||
      typeof item === "boolean" ||
      (typeof item === "number" && Number.isFinite(item))
    )
      return item
    if (
      !item ||
      typeof item !== "object" ||
      active.has(item) ||
      utilTypes.isProxy(item)
    )
      throw new RangeError("Channel file request requires plain data")
    const array = Array.isArray(item)
    const prototype = Object.getPrototypeOf(item)
    const keys = Reflect.ownKeys(item)
    if (
      array
        ? prototype !== Array.prototype
        : prototype !== Object.prototype && prototype !== null
    )
      throw new RangeError("Channel file request requires plain data")
    if (
      keys.some(
        (key) =>
          typeof key !== "string" || key === "toJSON" || key === "__proto__",
      )
    )
      throw new RangeError("Channel file request contains unsupported fields")
    if (
      keys.length >
      (Array.isArray(item)
        ? SNAPSHOT_LIMITS.providerArrayItems + 1
        : SNAPSHOT_LIMITS.objectKeys)
    )
      throw new RangeError("Channel file data exceeds its field bound")
    for (const key in item)
      if (!Object.hasOwn(item, key))
        throw new RangeError("Channel file data must be own data")
    active.add(item)
    try {
      if (array) {
        if (
          item.length >
            (provider
              ? SNAPSHOT_LIMITS.providerArrayItems
              : inlineUploadList ? MAX_INLINE_UPLOAD_BINDINGS : DISCORD_LIMITS.channelMessageFiles) ||
          keys.length !== item.length + 1
        )
          throw new RangeError("Channel files must be dense and bounded")
        return Array.from({ length: item.length }, (_, i) => {
          const d = Object.getOwnPropertyDescriptor(item, String(i))
          if (!d || !("value" in d) || !d.enumerable)
            throw new RangeError("Channel files must contain own data")
          return copy(d.value, depth + 1)
        })
      }
      const result: Record<string, unknown> = Object.create(null) as Record<
        string,
        unknown
      >
      for (const key of keys as string[]) {
        const d = Object.getOwnPropertyDescriptor(item, key)
        if (!d || !("value" in d) || !d.enumerable)
          throw new RangeError("Channel file request must contain own data")
        result[key] = copy(d.value, depth + 1, depth === 0 && key === "inlineUploads")
      }
      return result
    } finally {
      active.delete(item)
    }
  }
  return copy(value, 0)
}
function providerSnapshot<T>(
  value: T,
  reason: "identity" | "authority" | "message" | "receipt",
): T {
  try {
    return freeze(snapshot(value, true)) as T
  } catch {
    throw new EvidenceError(reason)
  }
}
function checkAbort(options: RequestOptions): void {
  if (options.signal?.aborted)
    throw new DOMException(
      "Channel file publication was cancelled",
      "AbortError",
    )
}
async function readProvider<T>(
  read: () => Promise<T>,
  options: RequestOptions,
  reason: "identity" | "authority" | "message",
): Promise<T> {
  checkAbort(options)
  try {
    const value = await read()
    checkAbort(options)
    return providerSnapshot(value, reason)
  } catch (error) {
    if (options.signal?.aborted)
      throw new DOMException(
        "Channel file publication was cancelled",
        "AbortError",
      )
    if (error instanceof EvidenceError) throw error
    throw new EvidenceError(reason)
  }
}
function exact(
  value: Record<string, unknown>,
  required: string[],
  optional: string[] = [],
): boolean {
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => [...required, ...optional].includes(key))
  )
}
function freeze<T>(value: T): T {
  const result = structuredClone(value)
  function visit(item: unknown): void {
    if (item && typeof item === "object") {
      for (const child of Object.values(item)) visit(child)
      Object.freeze(item)
    }
  }
  visit(result)
  return result
}
function plaintext(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length > DISCORD_LIMITS.messageContentCharacters ||
    CONTROL.test(value) ||
    ROLE_OR_BROADCAST.test(value)
  )
    throw new RangeError("Channel file plaintext is invalid")
  unicode(value)
}
export function normalizeChannelFilePublicationRequest(
  input: ChannelFilePublicationRequest,
): NormalizedChannelFilePublicationRequest {
  const value = snapshot(input) as Record<string, unknown>
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !exact(value, ["channelId", "files", "operationKey"], ["content", "embeds", "inlineImage", "inlineUploads", "replyToMessageId", "notifyReplyAuthor", "notifyUserIds"])
  )
    throw new RangeError(
      "Channel file request requires exact channel files and operation key",
    )
  canonical(value.channelId)
  dense(value.files, DISCORD_LIMITS.channelMessageFiles, 1)
  const files = value.files.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new RangeError("Channel file entry must be exact data")
    const file = item as Record<string, unknown>
    if (
      !exact(file, ["filePath"], ["filename", "description"]) ||
      typeof file.filePath !== "string" ||
      !isAbsolute(file.filePath) ||
      file.filePath.trim() !== file.filePath ||
      file.filePath.length > CONNECTOR_LIMITS.attachmentPathCharacters ||
      file.filePath.includes("\0")
    )
      throw new RangeError("Channel file requires an exact absolute path")
    unicode(file.filePath)
    const filename = Object.hasOwn(file, "filename")
      ? file.filename
      : basename(file.filePath)
    if (
      typeof filename !== "string" ||
      !filename ||
      filename.trim() !== filename ||
      filename.length > DISCORD_LIMITS.attachmentFilenameCharacters ||
      filename === "." ||
      filename === ".." ||
      FILENAME_CONTROL.test(filename)
    )
      throw new RangeError("Channel upload filename is invalid")
    unicode(filename)
    const normalized = filename.normalize("NFC")
    if (normalized.length > DISCORD_LIMITS.attachmentFilenameCharacters)
      throw new RangeError("Channel upload filename is invalid")
    let description: string | null = null
    if (Object.hasOwn(file, "description")) {
      if (
        typeof file.description !== "string" ||
        !file.description.trim() ||
        file.description.length >
          DISCORD_LIMITS.attachmentDescriptionCharacters ||
        CONTROL.test(file.description)
      )
        throw new RangeError("Channel attachment description is invalid")
      unicode(file.description)
      description = file.description
    }
    return { filePath: file.filePath, filename: normalized, description }
  })
  if (
    new Set(files.map((file) => resolve(file.filePath))).size !==
      files.length ||
    new Set(
      files.map((file) =>
        file.filename.normalize("NFKC").toLocaleLowerCase("en-US"),
      ),
    ).size !== files.length
  )
    throw new RangeError("Channel files require unique paths and upload names")
  let content: string | null = null
  if (Object.hasOwn(value, "content")) {
    plaintext(value.content)
    content = value.content === "" ? null : value.content
  }
  const embedLayout = Object.hasOwn(value, "embeds")
    ? normalizeGuildRichEmbedLayout(value.embeds)
    : undefined
  const inline = composeEmbedInlineUploads(value, embedLayout && compileNormalizedGuildRichEmbedLayout(embedLayout), files, content ?? "")
  if (embedLayout) reviewGuildRichEmbedPresentation(embedLayout, content ?? "")
  return {
    mode: "files",
    channelId: value.channelId,
    files,
    content,
    ...(embedLayout ? { embedLayout } : {}),
    ...inline?.selection,
    ...normalizeChannelFileAddressing(value, content ?? ""),
    operationKeyHash: operationKeyHash(value.operationKey as string),
  }
}
function safeError(error: unknown): string {
  if (error instanceof DiscordApiError)
    return `DiscordApiError.${Number.isSafeInteger(error.status) && error.status >= 100 && error.status <= 599 ? error.status : "unknown"}.${Number.isSafeInteger(error.code) && (error.code as number) >= 0 ? error.code : "unknown"}`
  if (error instanceof EvidenceError)
    return `AttachmentMessageStateError.${error.reason}`
  if (error instanceof AttachmentMessagePlanChangedError)
    return "AttachmentMessagePlanChangedError"
  if (error instanceof AttachmentFileError) return "AttachmentFileError"
  return "Error"
}
function channelEvidence(channel: DiscordChannel) {
  return {
    id: channel.id,
    guildId: channel.guild_id,
    type: channel.type,
    parent: Object.hasOwn(channel, "parent_id")
      ? { observed: true, value: channel.parent_id }
      : { observed: false },
    overwrites: channel.permission_overwrites,
    threadMetadata: channel.thread_metadata ?? null,
  }
}
function bits(value: unknown): bigint {
  if (
    typeof value !== "string" ||
    value.length > 20 ||
    !/^(0|[1-9][0-9]*)$/u.test(value)
  )
    throw new EvidenceError("authority")
  const result = BigInt(value)
  if ((result & ~ALL_KNOWN_PERMISSION_BITS) !== 0n)
    throw new EvidenceError("authority")
  return result
}
function roleEvidence(
  roles: DiscordRole[],
  member: DiscordGuildMember,
  guildId: string,
) {
  dense(roles, DISCORD_LIMITS.guildRoles, 1)
  dense(member.roles, DISCORD_LIMITS.guildRoles)
  const ids = new Set<string>()
  const projected = roles.map((role) => {
    if (!role || typeof role !== "object" || Array.isArray(role))
      throw new EvidenceError("authority")
    canonical(role.id)
    if (
      ids.has(role.id) ||
      typeof role.managed !== "boolean" ||
      typeof role.name !== "string" ||
      !Number.isSafeInteger(role.position) ||
      role.position < 0
    )
      throw new EvidenceError("authority")
    bits(role.permissions)
    ids.add(role.id)
    return {
      id: role.id,
      managed: role.managed,
      permissions: role.permissions,
      position: role.position,
    }
  })
  if (!ids.has(guildId)) throw new EvidenceError("authority")
  for (const id of member.roles) {
    canonical(id)
    if (!ids.has(id)) throw new EvidenceError("authority")
  }
  if (new Set(member.roles).size !== member.roles.length)
    throw new EvidenceError("authority")
  return { ids, projected: projected.sort((a, b) => a.id.localeCompare(b.id)) }
}
function overwrites(channel: DiscordChannel, roleIds: Set<string>): void {
  dense(
    channel.permission_overwrites,
    DISCORD_LIMITS.channelPermissionOverwrites,
  )
  const seen = new Set<string>()
  for (const raw of channel.permission_overwrites) {
    if (
      !raw ||
      typeof raw !== "object" ||
      !exact(raw as unknown as Record<string, unknown>, [
        "id",
        "type",
        "allow",
        "deny",
      ])
    )
      throw new EvidenceError("authority")
    canonical(raw.id)
    if (
      (raw.type !== 0 && raw.type !== 1) ||
      (raw.type === 0 && !roleIds.has(raw.id)) ||
      seen.has(`${raw.type}:${raw.id}`) ||
      (bits(raw.allow) & bits(raw.deny)) !== 0n
    )
      throw new EvidenceError("authority")
    seen.add(`${raw.type}:${raw.id}`)
  }
}
function ownRecord(
  value: unknown,
  required: string[],
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    utilTypes.isProxy(value)
  )
    throw new EvidenceError("message")
  const record = value as Record<string, unknown>
  for (const key of Reflect.ownKeys(record))
    if (
      typeof key !== "string" ||
      !Object.hasOwn(
        Object.getOwnPropertyDescriptor(record, key) ?? {},
        "value",
      )
    )
      throw new EvidenceError("message")
  for (const key of required)
    if (
      !Object.hasOwn(
        Object.getOwnPropertyDescriptor(record, key) ?? {},
        "value",
      )
    )
      throw new EvidenceError("message")
  return record
}
interface Observed {
  messageId: string
  attachments: {
    id: string
    filename: string
    sizeBytes: number
    descriptionPresent: boolean
  }[]
}
function observedMessage(
  value: DiscordMessage,
  botId: string,
  request: NormalizedChannelFilePublicationRequest,
  state: State,
  expectedId?: string,
  nonce?: string,
): Observed {
  const raw = ownRecord(value, [
    "id",
    "channel_id",
    "author",
    "type",
    "content",
    "timestamp",
    "edited_timestamp",
    "flags",
    "pinned",
    "tts",
    "mention_everyone",
    "mentions",
    "mention_roles",
    "attachments",
    "components",
    "embeds",
  ])
  canonical(raw.id)
  const author = ownRecord(raw.author, ["id", "bot"])
  if (
    raw.id !== (expectedId ?? raw.id) ||
    raw.channel_id !== request.channelId ||
    (Object.hasOwn(raw, "guild_id") && raw.guild_id !== state.guildId) ||
    author.id !== botId ||
    author.bot !== true ||
    (author.system !== undefined && author.system !== false) ||
    raw.type !== (state.reply ? 19 : 0) ||
    raw.content !== (request.content ?? "") ||
    raw.flags !== 0 ||
    raw.pinned !== false ||
    raw.tts !== false ||
    raw.mention_everyone !== false ||
    !isExplicitOffsetIso8601Timestamp(raw.timestamp) ||
    !(
      raw.edited_timestamp === null ||
      isExplicitOffsetIso8601Timestamp(raw.edited_timestamp)
    )
  )
    throw new EvidenceError("message")
  dense(raw.mention_roles, 0)
  dense(raw.components, 0)
  try {
    checkChannelFileReplyReference(raw, state.reply)
    const expected = state.notification?.observedUserIds ?? []
    dense(raw.mentions, expected.length, expected.length)
    const mentioned = raw.mentions.map(value => canonicalChannelFileRecipientId(ownRecord(value, ["id"]).id)).sort()
    if (!isDeepStrictEqual(mentioned, expected)) throw new EvidenceError("message")
  } catch {
    throw new EvidenceError("message")
  }
  dense(raw.embeds, EMBED_LAYOUT_LIMITS.embeds)
  if (
    raw.embeds.some(
      (embed) => !embed || typeof embed !== "object" || Array.isArray(embed),
    ) ||
    new TextEncoder().encode(JSON.stringify(raw.embeds)).byteLength >
      (request.inlineImage || request.inlineUploads ? GUILD_RICH_EMBED_LIMITS.responseBytes : PREVIEW_BYTES)
  )
    throw new EvidenceError("message")
  for (const key of [
    "poll",
    "call",
    "activity",
    "application",
    "application_id",
    "interaction",
    "interaction_metadata",
    "webhook_id",
    "thread",
  ])
    if (Object.hasOwn(raw, key)) throw new EvidenceError("message")
  for (const key of [
    "reactions",
    "sticker_items",
    "stickers",
    "message_snapshots",
  ])
    if (Object.hasOwn(raw, key)) dense(raw[key], 0)
  if (Object.hasOwn(raw, "nonce") && raw.nonce !== nonce)
    throw new EvidenceError("message")
  dense(raw.attachments, DISCORD_LIMITS.channelMessageFiles, 1)
  if (raw.attachments.length !== request.files.length)
    throw new EvidenceError("message")
  const attachmentUrls = new Map<string, { id: string; url: unknown }>()
  const ids = new Set<string>()
  const names = new Set<string>()
  const attachments = raw.attachments.map((item) => {
    const attachment = ownRecord(item, ["id", "filename", "size"])
    canonical(attachment.id)
    if (
      typeof attachment.filename !== "string" ||
      ids.has(attachment.id) ||
      names.has(attachment.filename) ||
      !Number.isSafeInteger(attachment.size) ||
      (attachment.size as number) < 1
    )
      throw new EvidenceError("message")
    ids.add(attachment.id)
    names.add(attachment.filename)
    const index = request.files.findIndex(
      (file) => file.filename === attachment.filename,
    )
    const selected = request.files[index]
    if (
      !selected ||
      attachment.size !== state.files[index]?.review.sizeBytes ||
      (selected.description !== null
        ? !Object.hasOwn(attachment, "description") ||
          attachment.description !== selected.description
        : attachment.description !== undefined &&
          attachment.description !== null)
    )
      throw new EvidenceError("message")
    if (
      attachment.flags !== undefined &&
      (!Number.isSafeInteger(attachment.flags) ||
        (attachment.flags as number) < 0)
    )
      throw new EvidenceError("message")
    attachmentUrls.set(selected.filename, { id: attachment.id, url: attachment.url })
    return {
      id: attachment.id,
      filename: attachment.filename,
      sizeBytes: attachment.size as number,
      descriptionPresent: selected.description !== null,
    }
  })
  if (request.embedLayout) {
    try {
      const observedEmbeds = stripVerifiedEmbedInlineUploads(raw.embeds, embedInlineUploads(request), request.channelId, attachmentUrls)
      if (!matchGuildRichEmbedResponse(request.embedLayout, snapshotGuildRichEmbedResponse(observedEmbeds))) {
        throw new EvidenceError("message")
      }
    } catch {
      throw new EvidenceError("message")
    }
  }
  return {
    messageId: raw.id,
    attachments: attachments.sort((a, b) =>
      a.filename.localeCompare(b.filename),
    ),
  }
}

function assertEmbedPolicy(
  policy: ScopePolicy,
  channel: DiscordChannel,
  guildId: string,
  layout: NormalizedGuildRichEmbedLayout,
): void {
  if (policy.assertChannelEmbedMessageAllowed(channel) !== guildId)
    throw new EvidenceError("authority")
  const { destinations } = reviewGuildRichEmbedLayout(layout)
  if (destinations.length) policy.assertGuildRichEmbedOrigins(destinations.map(({ url }) => url))
}

export class ChannelFilePublicationService {
  readonly #options: ChannelFilePublicationServiceOptions
  readonly #key: Uint8Array
  readonly #clock: () => Date
  readonly #id: () => string
  constructor(options: ChannelFilePublicationServiceOptions) {
    if (
      !Number.isSafeInteger(options.attachmentMaxBytes) ||
      options.attachmentMaxBytes < 1 ||
      options.attachmentMaxBytes > DISCORD_LIMITS.attachmentBytes
    )
      throw new RangeError("Channel files aggregate byte allowance is invalid")
    this.#options = {
      ...options,
      attachmentRoots: [...options.attachmentRoots],
    }
    this.#key = new Uint8Array(options.planKey ?? createReviewedPlanKey())
    this.#clock = options.clock ?? (() => new Date())
    this.#id = options.randomId ?? randomUUID
  }
  async #prepare(
    applicationId: string,
    botId: string,
    request: NormalizedChannelFilePublicationRequest,
    options: RequestOptions,
  ) {
    canonical(applicationId)
    canonical(botId)
    const { client, policy } = this.#options
    if (
      typeof client.getCurrentApplication !== "function" ||
      typeof client.getCurrentUser !== "function" ||
      typeof client.createChannelFileMessage !== "function" ||
      typeof client.getChannelFileMessage !== "function"
    )
      throw new EvidenceError("identity")
    checkAbort(options)
    const [app, user] = await Promise.all([
      readProvider(
        () => client.getCurrentApplication!(options),
        options,
        "identity",
      ),
      readProvider(() => client.getCurrentUser!(options), options, "identity"),
    ])
    if (
      !app ||
      !user ||
      app.id !== applicationId ||
      app.bot?.id !== botId ||
      app.bot.bot !== true ||
      (app.bot.system !== undefined && app.bot.system !== false) ||
      user.id !== botId ||
      user.bot !== true ||
      (user.system !== undefined && user.system !== false)
    )
      throw new EvidenceError("identity")
    const channel = await readProvider(
      () => client.getChannel(request.channelId, options),
      options,
      "identity",
    )
    if (
      !channel ||
      channel.id !== request.channelId ||
      !CHANNELS.has(channel.type)
    )
      throw new EvidenceError("identity")
    canonical(channel.guild_id)
    const guildId = policy.assertChannelAttachmentAllowed(channel)
    if (guildId !== channel.guild_id) throw new EvidenceError("identity")
    if (request.embedLayout) assertEmbedPolicy(policy, channel, guildId, request.embedLayout)
    let parent: DiscordChannel | null = null
    if (THREADS.has(channel.type)) {
      canonical(channel.parent_id)
      const metadata = channel.thread_metadata
      if (
        !metadata ||
        metadata.archived !== false ||
        metadata.locked !== false ||
        !isExplicitOffsetIso8601Timestamp(metadata.archive_timestamp) ||
        !Number.isSafeInteger(metadata.auto_archive_duration) ||
        (metadata.auto_archive_duration as number) < 1
      )
        throw new EvidenceError("authority")
      parent = await readProvider(
        () => client.getChannel(channel.parent_id as string, options),
        options,
        "authority",
      )
      const allowed: readonly number[] =
        channel.type === DISCORD_CHANNEL_TYPES.announcementThread
          ? [DISCORD_CHANNEL_TYPES.announcement]
          : channel.type === DISCORD_CHANNEL_TYPES.privateThread
            ? [DISCORD_CHANNEL_TYPES.text]
            : [
                DISCORD_CHANNEL_TYPES.text,
                DISCORD_CHANNEL_TYPES.forum,
                DISCORD_CHANNEL_TYPES.media,
              ]
      if (
        !parent ||
        parent.id !== channel.parent_id ||
        parent.guild_id !== guildId ||
        !allowed.includes(parent.type) ||
        policy.assertChannelReadable(parent) !== guildId
      )
        throw new EvidenceError("authority")
    }
    const [guild, member, roles, membership] = await Promise.all([
      readProvider(
        () => client.getGuild(guildId, options),
        options,
        "identity",
      ),
      readProvider(
        () => client.getGuildMember(guildId, botId, options),
        options,
        "authority",
      ),
      readProvider(
        () => client.getGuildRoles(guildId, options),
        options,
        "authority",
      ),
      channel.type === DISCORD_CHANNEL_TYPES.privateThread
        ? readProvider(
            () => client.getThreadMember(channel.id, botId, options),
            options,
            "authority",
          )
        : Promise.resolve(null),
    ])
    if (!guild || guild.id !== guildId) throw new EvidenceError("identity")
    canonical(guild.owner_id)
    if (
      !member ||
      member.user?.id !== botId ||
      member.user.bot !== true ||
      (member.user.system !== undefined && member.user.system !== false) ||
      (Object.hasOwn(member, "pending") && member.pending !== false)
    )
      throw new EvidenceError("authority")
    if (
      !Object.hasOwn(member, "communication_disabled_until") ||
      !(
        member.communication_disabled_until === null ||
        isExplicitOffsetIso8601Timestamp(member.communication_disabled_until)
      ) ||
      (typeof member.communication_disabled_until === "string" &&
        Date.parse(member.communication_disabled_until) >
          this.#clock().getTime())
    )
      throw new EvidenceError("authority")
    const roleProof = roleEvidence(roles, member, guildId)
    overwrites(parent ?? channel, roleProof.ids)
    if (
      membership &&
      (membership.id !== channel.id ||
        membership.user_id !== botId ||
        !Number.isSafeInteger(membership.flags) ||
        membership.flags < 0 ||
        !isExplicitOffsetIso8601Timestamp(membership.join_timestamp) ||
        Object.hasOwn(membership, "member"))
    )
      throw new EvidenceError("authority")
    if (channel.type === DISCORD_CHANNEL_TYPES.privateThread && !membership)
      throw new EvidenceError("authority")
    const permission = evaluateBotChannelPermissions({
      botId,
      guildId,
      channel,
      permissionChannel: parent ?? channel,
      member,
      roles,
    })
    const required: DiscordPermissionName[] = [
      "VIEW_CHANNEL",
      "READ_MESSAGE_HISTORY",
      "ATTACH_FILES",
      ...(request.embedLayout ? ["EMBED_LINKS" as const] : []),
      THREADS.has(channel.type) ? "SEND_MESSAGES_IN_THREADS" : "SEND_MESSAGES",
    ]
    const effective = bits(permission.effectivePermissions)
    if (
      permission.confidence !== "complete" ||
      permission.unknownPermissionBits !== "0" ||
      (!permission.administrator &&
        required.some(
          (name) =>
            (effective & DISCORD_PERMISSIONS[name]) !==
            DISCORD_PERMISSIONS[name],
        ))
    )
      throw new EvidenceError("authority")
    let reply: ChannelFileReply | undefined
    if (request.replyToMessageId) {
      const raw = await readProvider(
        () => client.getChannelFileMessage!(request.channelId, request.replyToMessageId!, options),
        options, "message",
      )
      reply = projectChannelFileReply(ownRecord(raw, ["id", "channel_id", "type", "author"]),
        request.channelId, guildId, request.replyToMessageId)
    }
    const notification = request.replyToMessageId || request.notifyUserIds?.length
      ? channelFileNotificationReview(request, policy, reply)
      : undefined
    if (this.#options.attachmentRoots.length === 0)
      throw new EvidenceError("files")
    const files: AttachmentFileSnapshot[] = []
    const paths = new Set<string>()
    let remaining = this.#options.attachmentMaxBytes
    for (const file of request.files) {
      checkAbort(options)
      if (remaining < 1) throw new EvidenceError("files")
      let selected: AttachmentFileSnapshot
      try {
        selected = await readChannelPublicationFileSnapshot({
          filePath: file.filePath,
          maxBytes: remaining,
          roots: this.#options.attachmentRoots,
          planKey: this.#key,
        })
      } catch {
        throw new EvidenceError("files")
      }
      if (paths.has(selected.review.canonicalPath))
        throw new EvidenceError("files")
      paths.add(selected.review.canonicalPath)
      files.push(selected)
      remaining -= selected.review.sizeBytes
    }
    checkAbort(options)
    const authority = {
      applicationId,
      botId,
      channel: channelEvidence(channel),
      parent: parent ? channelEvidence(parent) : null,
      guild: { id: guild.id, ownerId: guild.owner_id },
      member: {
        id: member.user.id,
        bot: member.user.bot,
        roles: [...member.roles].sort(),
        communicationDisabledUntil: member.communication_disabled_until,
        pending: Object.hasOwn(member, "pending") ? member.pending : null,
        system: Object.hasOwn(member.user, "system")
          ? member.user.system
          : null,
      },
      roles: roleProof.projected,
      membership: membership
        ? {
            id: membership.id,
            userId: membership.user_id,
            flags: membership.flags,
            joinedAt: membership.join_timestamp,
          }
        : null,
      permission,
      required,
      ...(reply ? { reply } : {}),
      ...(notification ? { notification } : {}),
    }
    const state: State = {
      guildId,
      channel,
      parent,
      files,
      permission,
      required,
      authority,
      ...(reply ? { reply } : {}),
      ...(notification ? { notification } : {}),
    }
    const mentionPolicy = notification?.allowed ?? MENTION_POLICY
    const digest = reviewedPlanDigest(this.#key, {
      domain: "guildcontrol-channel-file-publication.v1",
      request,
      authority,
      files: files.map((file) => ({
        binding: file.binding,
        contentDigest: file.contentDigest,
        review: file.review,
      })),
      maxBytes: this.#options.attachmentMaxBytes,
      roots: this.#options.attachmentRoots,
      mentionPolicy,
    })
    const plan: ChannelFilePublicationPlan = {
      mode: "files",
      application: { id: applicationId, botId },
      channel: {
        id: channel.id,
        guildId,
        parentId: channel.parent_id ?? null,
        type: channel.type,
      },
      createdAt: this.#clock().toISOString(),
      digest,
      files: files.map((file, i) => ({
        ...file.review,
        filename: request.files[i]!.filename,
        description: request.files[i]!.description,
      })),
      totalBytes: this.#options.attachmentMaxBytes - remaining,
      maxBytes: this.#options.attachmentMaxBytes,
      mentionPolicy,
      ...(reply ? { reply } : {}),
      ...(notification ? { notificationAuthorization: notification.authorization } : {}),
      operationKeyHash: request.operationKeyHash,
      permission: {
        administrator: permission.administrator,
        confidence: "complete",
        effectivePermissionNames: permission.effectivePermissionNames,
        effectivePermissions: permission.effectivePermissions,
        permissionSourceChannelId: permission.permissionSourceChannelId,
        privateThreadAccess: membership ? "lookup-succeeded" : "not-applicable",
        requiredPermissionNames: required,
      },
      target: {
        content: request.content,
        ...(request.inlineImage ? { inlineImage: request.inlineImage } : {}),
        ...(request.inlineUploads ? { inlineUploads: request.inlineUploads } : {}),
        ...(request.embedLayout ? { embeds: request.embedLayout.embeds } : {}),
      },
      warnings: [
        "One ordered multipart upload discloses the reviewed owned local bytes and selected metadata to Discord",
        "File paths, upload names, descriptions, caption and file digests remain transient and are never persisted",
        ...(notification ? [
          "Only the selected visible user mentions and optionally the exact reply author may be notified",
          "Discord response metadata does not prove notification delivery",
        ] : ["All mentions are suppressed; no reply or notification audience is selected"]),
        ...(request.embedLayout ? [
          "The authored embeds and their destinations are disclosed to Discord and channel viewers",
          "Discord may fetch reviewed media URLs. Exact authored fields are verified in both observations, while rendering and remote media bytes are unverified",
        ] : []),
        "Provider attachment previews and dimensions are untrusted metadata; no remote byte integrity or rendering is certified",
        "Mutation is never retried or rolled back; reserved operation keys remain spent",
        "A response cap bounds accepted bytes after allocation, not streaming ingress memory",
      ],
      schemaVersion: SCHEMA_VERSION,
      status: "planned",
    }
    if (notification) {
      const key = this.#options.addressingReviewKey
      if (!key) throw new EvidenceError("authority")
      plan.addressingReviewProof = channelFileAddressingReviewProof(key, request, plan)
    }
    return { plan, state }
  }
  async #existing(hash: string) {
    try {
      return await this.#options.operationStore.get("attachment-message", hash)
    } catch {
      throw new EvidenceError("receipt")
    }
  }
  async plan(
    applicationId: string,
    botId: string,
    input: ChannelFilePublicationRequest,
    options: RequestOptions = {},
  ): Promise<ChannelFilePublicationPlan> {
    const request = normalizeChannelFilePublicationRequest(input)
    const captured = { ...options }
    const prior = await this.#existing(request.operationKeyHash)
    if (prior)
      throw new AttachmentMessageOperationConflictError({
        status: "spent-operation",
      })
    return (await this.#prepare(applicationId, botId, request, captured)).plan
  }
  #receipt(
    activityId: string,
    plan: ChannelFilePublicationPlan,
    status: "pending" | "completed" | "failed" | "uncertain",
    error: string | null = null,
    messageId: string | null = null,
  ): StandardOperationReceipt {
    return {
      kind: "attachment-message",
      activityId,
      guildId: plan.channel.guildId,
      resourceId: messageId,
      operationKeyHash: plan.operationKeyHash,
      planDigest: plan.digest,
      schemaVersion: 1,
      timestamp: this.#clock().toISOString(),
      status,
      error,
      verification: status === "completed" ? "match" : null,
    }
  }
  #activity(
    receipt: StandardOperationReceipt,
    channelId: string,
  ): AttachmentMessageActivity {
    return {
      kind: "attachment-message-send",
      id: receipt.activityId,
      guildId: receipt.guildId,
      channelId,
      messageId: receipt.resourceId,
      replyToMessageId: null,
      operationKeyHash: receipt.operationKeyHash,
      planDigest: receipt.planDigest,
      schemaVersion: SCHEMA_VERSION,
      timestamp: receipt.timestamp,
      status: receipt.status,
      error: receipt.error,
      verification: receipt.verification === "match" ? "match" : null,
    }
  }
  async execute(
    applicationId: string,
    botId: string,
    input: ChannelFilePublicationRequest,
    expectedDigest: string,
    options: RequestOptions = {},
  ): Promise<ChannelFilePublicationResult> {
    const request = freeze(normalizeChannelFilePublicationRequest(input))
    const captured = { ...options }
    if (!REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest))
      throw new RangeError("Channel file publication plan digest is invalid")
    const prior = await this.#existing(request.operationKeyHash)
    if (prior)
      throw new AttachmentMessageOperationConflictError({
        status: "spent-operation",
      })
    let prepared: { plan: ChannelFilePublicationPlan; state: State }
    try {
      prepared = await this.#prepare(applicationId, botId, request, captured)
    } catch (error) {
      if (
        error instanceof EvidenceError ||
        error instanceof AttachmentFileError
      )
        throw new AttachmentMessagePlanChangedError(expectedDigest, UNAVAILABLE)
      throw error
    }
    const plan = freeze(prepared.plan)
    if (plan.digest !== expectedDigest)
      throw new AttachmentMessagePlanChangedError(expectedDigest, plan.digest)
    prepared.state.files.length = 0
    this.#options.limiter.reserve(request.channelId)
    const activityId = this.#id()
    const pending = freeze(this.#receipt(activityId, plan, "pending"))
    const proof = reviewedPlanDigest(this.#key, {
      domain: "guildcontrol-channel-files-owned-pending.v1",
      applicationId,
      botId,
      request,
      pending,
      plan,
    })
    let reservation
    try {
      reservation = providerSnapshot(
        await this.#options.operationStore.reserve(structuredClone(pending)),
        "receipt",
      )
      if (
        !reservation ||
        typeof reservation !== "object" ||
        Array.isArray(reservation) ||
        !exact(reservation as unknown as Record<string, unknown>, [
          "created",
          "receipt",
        ])
      ) {
        throw new EvidenceError("receipt")
      }
    } catch {
      throw new EvidenceError("receipt")
    }
    if (
      !exact(reservation as unknown as Record<string, unknown>, [
        "created",
        "receipt",
      ]) ||
      reservation.created !== true ||
      !isDeepStrictEqual(reservation.receipt, pending)
    )
      throw new AttachmentMessageOperationConflictError({
        status: "reservation-mismatch",
      })
    let started = false
    let acknowledged = false
    let messageId: string | null = null
    let observed: Observed | null = null
    try {
      await this.#options.activityStore.append(
        this.#activity(pending, request.channelId),
      )
      const fresh = await this.#prepare(applicationId, botId, request, captured)
      if (fresh.plan.digest !== expectedDigest)
        throw new AttachmentMessagePlanChangedError(
          expectedDigest,
          fresh.plan.digest,
        )
      const storedRaw = await this.#options.operationStore.get(
        "attachment-message",
        request.operationKeyHash,
      )
      const stored = storedRaw
        ? providerSnapshot(storedRaw, "receipt")
        : undefined
      if (
        !stored ||
        !isDeepStrictEqual(stored, pending) ||
        reviewedPlanDigest(this.#key, {
          domain: "guildcontrol-channel-files-owned-pending.v1",
          applicationId,
          botId,
          request,
          pending: stored,
          plan,
        }) !== proof
      )
        throw new EvidenceError("receipt")
      const { policy } = this.#options
      if (policy.assertChannelAttachmentAllowed(fresh.state.channel) !== fresh.state.guildId) throw new EvidenceError("authority")
      if (request.embedLayout) assertEmbedPolicy(policy, fresh.state.channel, fresh.state.guildId, request.embedLayout)
      if (fresh.state.notification && !isDeepStrictEqual(fresh.state.notification,
        channelFileNotificationReview(request, policy, fresh.state.reply))) throw new EvidenceError("authority")
      checkAbort(captured)
      const nonce = createHash("sha256")
        .update("guildcontrol-channel-file-publication-nonce.v1\0")
        .update(applicationId)
        .update("\0")
        .update(botId)
        .update("\0")
        .update(request.channelId)
        .update("\0")
        .update(request.operationKeyHash)
        .digest("base64url")
        .slice(0, DISCORD_LIMITS.messageNonceCharacters)
      const embeds = request.embedLayout
        ? compileNormalizedGuildRichEmbedLayout(request.embedLayout)
        : undefined
      started = true
      const response = await this.#options.client.createChannelFileMessage!(
        request.channelId,
        {
          ...(request.content === null ? {} : { content: request.content }),
          ...(embeds === undefined ? {} : { embeds }),
          ...(request.inlineImage ? { inlineImage: request.inlineImage } : {}),
          ...(request.inlineUploads ? { inlineUploads: request.inlineUploads } : {}),
          ...(fresh.state.reply ? { reply: { guildId: fresh.state.guildId, messageId: fresh.state.reply.messageId } } : {}),
          ...(request.notifyUserIds ? { notifyUserIds: request.notifyUserIds } : {}),
          ...(request.notifyReplyAuthor ? { notifyReplyAuthor: true } : {}),
          files: request.files.map((file, i) => ({
            filename: file.filename,
            ...(file.description === null
              ? {}
              : { description: file.description }),
            bytes: fresh.state.files[i]!.bytes,
          })),
          nonce,
        },
        captured,
      )
      acknowledged = true
      const idDescriptor =
        response && typeof response === "object" && !utilTypes.isProxy(response)
          ? Object.getOwnPropertyDescriptor(response, "id")
          : undefined
      if (
        idDescriptor &&
        "value" in idDescriptor &&
        typeof idDescriptor.value === "string" &&
        /^[1-9][0-9]{0,19}$/u.test(idDescriptor.value) &&
        BigInt(idDescriptor.value) <= DISCORD_SNOWFLAKE_MAX
      )
        messageId = idDescriptor.value
      observed = observedMessage(
        providerSnapshot(response, "message"),
        botId,
        request,
        fresh.state,
        undefined,
        nonce,
      )
      messageId = observed.messageId
      const readback = observedMessage(
        providerSnapshot(
          await this.#options.client.getChannelFileMessage!(
            request.channelId,
            messageId,
            captured,
          ),
          "message",
        ),
        botId,
        request,
        fresh.state,
        messageId,
        nonce,
      )
      if (!isDeepStrictEqual(readback, observed))
        throw new EvidenceError("message")
    } catch (error) {
      const failed =
        !started ||
        (!acknowledged &&
          error instanceof DiscordApiError &&
          Number.isSafeInteger(error.status) &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408 &&
          error.status !== 429)
      const terminal = this.#receipt(
        activityId,
        plan,
        failed ? "failed" : "uncertain",
        safeError(error),
        messageId,
      )
      let operationRecordError: string | null = null
      let activityRecordError: string | null = null
      try {
        await this.#options.operationStore.finish(terminal)
      } catch (failure) {
        operationRecordError = safeError(failure)
      }
      try {
        await this.#options.activityStore.append(
          this.#activity(terminal, request.channelId),
        )
      } catch (failure) {
        activityRecordError = safeError(failure)
      }
      throw new AttachmentMessageExecutionError(
        "Channel file publication did not complete with a verified outcome",
        {
          mode: "files",
          activityId,
          guildId: plan.channel.guildId,
          channelId: request.channelId,
          messageId,
          operationKeyHash: request.operationKeyHash,
          planDigest: plan.digest,
          schemaVersion: SCHEMA_VERSION,
          status: terminal.status,
          error: terminal.error,
          operationRecordError,
          activityRecordError,
        },
      )
    }
    if (!observed || !messageId) throw new EvidenceError("message")
    const completed = this.#receipt(
      activityId,
      plan,
      "completed",
      null,
      messageId,
    )
    try {
      await this.#options.operationStore.finish(completed)
    } catch (error) {
      await this.#options.activityStore
        .append(
          this.#activity(
            {
              ...completed,
              status: "uncertain",
              verification: null,
              error: safeError(error),
            },
            request.channelId,
          ),
        )
        .catch(() => undefined)
      throw new AttachmentMessageExecutionError(
        "Channel files completed but operation recording failed",
        {
          mode: "files",
          activityId,
          channelId: request.channelId,
          guildId: plan.channel.guildId,
          messageId,
          operationKeyHash: request.operationKeyHash,
          planDigest: plan.digest,
          schemaVersion: SCHEMA_VERSION,
          status: "completed-operation-record-failed",
          operationRecordError: safeError(error),
        },
      )
    }
    try {
      await this.#options.activityStore.append(
        this.#activity(completed, request.channelId),
      )
    } catch (error) {
      throw new AttachmentMessageExecutionError(
        "Channel files completed but activity recording failed",
        {
          mode: "files",
          activityId,
          channelId: request.channelId,
          guildId: plan.channel.guildId,
          messageId,
          operationKeyHash: request.operationKeyHash,
          planDigest: plan.digest,
          schemaVersion: SCHEMA_VERSION,
          status: "completed-activity-record-failed",
          activityRecordError: safeError(error),
        },
      )
    }
    return {
      mode: "files",
      applicationId,
      botId,
      guildId: plan.channel.guildId,
      channelId: request.channelId,
      messageId,
      activityId,
      attachments: observed.attachments,
      operationKeyHash: request.operationKeyHash,
      planDigest: plan.digest,
      schemaVersion: SCHEMA_VERSION,
      status: "completed",
      url: discordMessageUrl(
        plan.channel.guildId,
        request.channelId,
        messageId,
      ),
    }
  }
}
