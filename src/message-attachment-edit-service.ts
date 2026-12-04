import { discordAttachmentPathId } from "./attachment-cdn.js"
import { reviewGuildRichEmbedLayout, reviewGuildRichEmbedPresentation } from "./guild-rich-embed.js"
import { compileAttachmentEditPresentation, type MessageAttachmentEditPresentation } from "./message-attachment-edit-presentation.js"
import { composeEmbedInlineUploads } from "./channel-file-inline-image.js"
import { randomUUID } from "node:crypto"
import { isAbsolute } from "node:path"
import { isDeepStrictEqual, types as utilTypes } from "node:util"
import type { ActivityStore, MessageAttachmentEditActivity } from "./activity-log.js"
import { readMessageAttachmentEditFileSnapshot, type AttachmentFileReview, type AttachmentFileSnapshot } from "./attachment-file.js"
import { CONNECTOR_LIMITS, CONTENT_FREE_IDENTIFIER_PATTERN, DISCORD_CHANNEL_TYPES, DISCORD_LIMITS, SCHEMA_VERSION } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { DiscordApiError, MessageAttachmentEditExecutionError, MessageAttachmentEditOperationConflictError, MessageAttachmentEditPlanChangedError } from "./errors.js"
import { isExplicitOffsetIso8601Timestamp } from "./iso-timestamp.js"
import type { InteractionLimiter } from "./interaction-limiter.js"
import {
  canonicalMessageAttachmentEditId, captureMessageAttachmentEditValue, captureMessageAttachmentEditRequestOptions,
  captureMessageAttachmentEditRequest, normalizeMessageAttachmentEditRequest,
  snapshotMessageAttachmentEdit, messageAttachmentEditView, messageAttachmentEditWitness,
  deriveMessageAttachmentEditTarget, messageAttachmentEditTargetView, messageAttachmentEditTargetWitness,
  matchMessageAttachmentEditResponse, messageAttachmentEditObservedView, messageAttachmentEditObservedWitness,
  type MessageAttachmentEditRequest, type NormalizedMessageAttachmentEditRequest, type MessageAttachmentEditView,
  type MessageAttachmentEditSnapshot, type MessageAttachmentEditTarget, type MessageAttachmentEditObserved,
  type MessageAttachmentEditAttachmentView, type MessageAttachmentEditContent,
} from "./message-attachment-edit-evidence.js"
import { discordMessageUrl } from "./normalize.js"
import type { OperationStore, StandardOperationReceipt } from "./operation-store.js"
import { ALL_KNOWN_PERMISSION_BITS, DISCORD_PERMISSIONS, evaluateBotChannelPermissions, type DiscordPermissionName, type BotChannelPermissionResult } from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, reviewedPlanDigest, REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import type { DiscordChannel, DiscordGuildMember, DiscordRole, RequestOptions } from "./types.js"

export { captureMessageAttachmentEditRequest, normalizeMessageAttachmentEditRequest }
export type { MessageAttachmentEditRequest, NormalizedMessageAttachmentEditRequest }
export interface MessageAttachmentEditPlan {
  application: { id: string; botId: string }
  channel: { guildId: string; id: string; parentId: string | null; type: number }
  message: Readonly<MessageAttachmentEditView>
  target: { content: MessageAttachmentEditContent; presentation?: MessageAttachmentEditPresentation; retainedAttachmentIds: readonly string[]; removedAttachmentIds: readonly string[]; uploads: readonly (AttachmentFileReview & { slot: number; filename: string; description: string | null })[]; finalAttachmentCount: number }
  totalBytes: number
  maxBytes: number
  permission: { administrator: boolean; confidence: "complete"; effectivePermissionNames: DiscordPermissionName[]; effectivePermissions: string; permissionSourceChannelId: string; privateThreadAccess: "lookup-succeeded" | "not-applicable"; requiredPermissionNames: DiscordPermissionName[] }
  operationKeyHash: string
  digest: string
  createdAt: string
  warnings: string[]
  schemaVersion: number
  writeRequired: boolean
  status: "planned" | "already-current"
}
export interface MessageAttachmentEditResult {
  applicationId: string; botId: string; guildId: string; channelId: string; messageId: string
  activityId: string | null; operationKeyHash: string; planDigest: string
  attachments: readonly MessageAttachmentEditAttachmentView[]
  schemaVersion: number; status: "completed" | "already-current"; url: string
}
type EditInput = Parameters<DiscordClient["editMessageAttachments"]>[2]
export interface MessageAttachmentEditServiceOptions {
  client: Pick<DiscordClient, "getChannel" | "getGuild" | "getGuildMember" | "getGuildRoles" | "getThreadMember"> & Partial<Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser">> & {
    getMessageForAttachmentEdit?: (channelId: string, messageId: string, options?: RequestOptions) => Promise<unknown>
    editMessageAttachments?: (channelId: string, messageId: string, input: EditInput, options?: RequestOptions) => Promise<unknown>
  }
  policy: Pick<ScopePolicy, "assertMessageAttachmentEditAllowed" | "assertChannelReadable"> & Partial<Pick<ScopePolicy, "assertChannelEmbedMessageAllowed" | "assertGuildRichEmbedOrigins">>
  activityStore: ActivityStore; operationStore: OperationStore
  attachmentRoots: readonly string[]; attachmentMaxBytes: number
  planKey?: Uint8Array; clock?: () => Date; randomId?: () => string
  limiter?: Pick<InteractionLimiter, "reserve">
}
type Data = Record<string, unknown>
interface Ports {
  app: (options: RequestOptions) => Promise<unknown>; bot: (options: RequestOptions) => Promise<unknown>
  channel: (id: string, options: RequestOptions) => Promise<unknown>; guild: (id: string, options: RequestOptions) => Promise<unknown>
  member: (guild: string, bot: string, options: RequestOptions) => Promise<unknown>; roles: (guild: string, options: RequestOptions) => Promise<unknown>
  membership: (thread: string, bot: string, options: RequestOptions) => Promise<unknown>
  message: NonNullable<MessageAttachmentEditServiceOptions["client"]["getMessageForAttachmentEdit"]>
  edit: NonNullable<MessageAttachmentEditServiceOptions["client"]["editMessageAttachments"]>
  scope: (channel: DiscordChannel) => string; readScope: (channel: DiscordChannel) => string
  rich?: { scope: (channel: DiscordChannel) => string; origins: (urls: readonly string[]) => void }
  get: OperationStore["get"]; reserve: OperationStore["reserve"]; finish: OperationStore["finish"]; append: ActivityStore["append"]
  limit?: InteractionLimiter["reserve"]
}
interface Authority { guildId: string; channel: DiscordChannel; parent: DiscordChannel | null; permission: BotChannelPermissionResult; required: DiscordPermissionName[]; witness: Data; timeout: string | null; privateThread: boolean; embedOrigins?: readonly string[] }
interface Prepared { plan: MessageAttachmentEditPlan; authority: Authority; before: MessageAttachmentEditSnapshot; target: MessageAttachmentEditTarget; files: AttachmentFileSnapshot[] }
const KIND = "message-attachment-edit"
const MAX_PORT_PROTOTYPE_DEPTH = 16
const MAX_PERMISSION_DECIMAL_DIGITS = 20
const MIN_PLAN_KEY_BYTES = 32
const MAX_PLAN_KEY_BYTES = 1024
const OVERWRITE_FIELDS = Object.freeze(["id", "type", "allow", "deny"])
const UNAVAILABLE = "message-attachment-edit-evidence-unavailable"
const THREADS: ReadonlySet<number> = new Set([DISCORD_CHANNEL_TYPES.announcementThread, DISCORD_CHANNEL_TYPES.publicThread, DISCORD_CHANNEL_TYPES.privateThread])
const CHANNELS: ReadonlySet<number> = new Set([DISCORD_CHANNEL_TYPES.text, DISCORD_CHANNEL_TYPES.announcement, ...THREADS])
const WARNINGS = Object.freeze([
  "The complete attachment list removes every unretained existing attachment; there is no rollback or automatic reupload",
  "Owned upload paths, bytes, names, descriptions and caption remain transient and are never persisted",
  "Caption omission preserves its authenticated parsed mention evidence; caption replacement suppresses all mentions",
  "The final set is observed, not compare-and-swap, atomicity, uninterrupted presentation or CDN byte integrity",
  "Claims cover enrolled reviewed writers; legacy plaintext edits and external writers remain outside durable coordination",
  "Provider filename normalization and retained metadata behavior remain live-unverified",
])
const ABORT = AbortSignal.prototype.throwIfAborted, ISO = Date.prototype.toISOString, TIME = Date.prototype.getTime
const APPLY = Reflect.apply, WEAK_SET = WeakSet, ADD = WeakSet.prototype.add, HAS = WeakSet.prototype.has
const ARRAY_PROTO = Object.getPrototypeOf(Uint8Array.prototype), BYTE_LENGTH = Object.getOwnPropertyDescriptor(ARRAY_PROTO, "byteLength")!.get!, BUFFER = Object.getOwnPropertyDescriptor(ARRAY_PROTO, "buffer")!.get!, SET = Uint8Array.prototype.set
class EvidenceError extends Error { constructor() { super("Discord message attachment edit evidence is invalid or unavailable"); this.name = "MessageAttachmentEditEvidenceError" } }
function fail(): never { throw new EvidenceError() }
function record(value: unknown, required: readonly string[] = []): Data {
  if (!value || typeof value !== "object" || Array.isArray(value) || utilTypes.isProxy(value)) fail()
  const raw = value as Data
  for (const field of required) if (!Object.hasOwn(raw, field)) fail()
  return raw
}
function id(value: unknown): string { return canonicalMessageAttachmentEditId(value) }
function list(value: unknown, maximum: number, minimum = 0): unknown[] { if (!Array.isArray(value) || value.length > maximum || value.length < minimum) fail(); return value }
function permissionBits(value: unknown): bigint {
  if (typeof value !== "string" || value.length > MAX_PERMISSION_DECIMAL_DIGITS || !/^(0|[1-9][0-9]*)$/u.test(value)) fail()
  const bits = BigInt(value); if ((bits & ~ALL_KNOWN_PERMISSION_BITS) !== 0n) fail(); return bits
}
function method<T>(object: unknown, name: string, optional = false): T {
  if (!object || typeof object !== "object" || utilTypes.isProxy(object)) fail()
  let current: object | null = object
  for (let depth = 0; current && current !== Object.prototype && depth < MAX_PORT_PROTOTYPE_DEPTH; depth++, current = Object.getPrototypeOf(current) as object | null) {
    if (utilTypes.isProxy(current)) fail()
    const descriptor = Object.getOwnPropertyDescriptor(current, name)
    if (!descriptor) continue
    if (!Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "function" || utilTypes.isProxy(descriptor.value)) fail()
    const operation = descriptor.value as (...args: unknown[]) => unknown
    return ((...args: unknown[]) => APPLY(operation, object, args)) as T
  }
  if (optional) return undefined as T
  fail()
}
function ownOption(options: object, name: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(options, name)
  if (!descriptor) { if (name in options) fail(); return undefined }
  if (!Object.hasOwn(descriptor, "value")) fail()
  return descriptor.value
}
function keyCopy(value: unknown): Uint8Array {
  if (!value || utilTypes.isProxy(value) || !utilTypes.isUint8Array(value)) fail()
  const length = BYTE_LENGTH.call(value) as number
  if (length < MIN_PLAN_KEY_BYTES || length > MAX_PLAN_KEY_BYTES || utilTypes.isSharedArrayBuffer(BUFFER.call(value))) fail()
  const copy = new Uint8Array(length); SET.call(copy, value); return copy
}
function abort(options: RequestOptions): void { if (Object.hasOwn(options, "signal") && options.signal) ABORT.call(options.signal) }
function admit<T extends Error>(set: WeakSet<object>, value: T): T { ADD.call(set, value); return value }
function api(error: unknown): { status: number; code: number | "unknown" } | null {
  if (!error || typeof error !== "object" || utilTypes.isProxy(error) || Object.getPrototypeOf(error) !== DiscordApiError.prototype) return null
  const status = Object.getOwnPropertyDescriptor(error, "status"), code = Object.getOwnPropertyDescriptor(error, "code")
  if (!status || !("value" in status) || !Number.isSafeInteger(status.value) || status.value < 100 || status.value > 599) return null
  return { status: status.value as number, code: code && "value" in code && Number.isSafeInteger(code.value) && code.value >= 0 ? code.value as number : "unknown" }
}
function channelWitness(channel: DiscordChannel): Data { return { id: channel.id, guildId: channel.guild_id, type: channel.type, parent: Object.hasOwn(channel, "parent_id") ? { observed: true, value: channel.parent_id } : { observed: false }, overwrites: channel.permission_overwrites ?? null, threadMetadata: channel.thread_metadata ?? null } }

export class MessageAttachmentEditService {
  readonly #client: MessageAttachmentEditServiceOptions["client"]
  readonly #policy: MessageAttachmentEditServiceOptions["policy"]
  readonly #activity: ActivityStore
  readonly #store: OperationStore
  readonly #roots: readonly string[]
  readonly #max: number
  readonly #key: Uint8Array
  readonly #clock: () => Date
  readonly #random: () => string
  readonly #limiter: MessageAttachmentEditServiceOptions["limiter"]
  constructor(options: MessageAttachmentEditServiceOptions) {
    try {
      if (!options || typeof options !== "object" || utilTypes.isProxy(options) || ![Object.prototype, null].includes(Object.getPrototypeOf(options))) fail()
      this.#client = ownOption(options, "client") as MessageAttachmentEditServiceOptions["client"]
      this.#policy = ownOption(options, "policy") as MessageAttachmentEditServiceOptions["policy"]
      this.#activity = ownOption(options, "activityStore") as ActivityStore; this.#store = ownOption(options, "operationStore") as OperationStore
      const roots = captureMessageAttachmentEditValue(ownOption(options, "attachmentRoots"))
      if (!Array.isArray(roots) || roots.some(root => typeof root !== "string" || !isAbsolute(root) || root.length > CONNECTOR_LIMITS.attachmentPathCharacters)) fail()
      this.#roots = roots as readonly string[]
      const max = ownOption(options, "attachmentMaxBytes")
      if (typeof max !== "number" || !Number.isSafeInteger(max) || max < 1 || max > DISCORD_LIMITS.attachmentBytes) fail()
      this.#max = max
      const key = ownOption(options, "planKey")
      this.#key = keyCopy(key === undefined ? createReviewedPlanKey() : key)
      const clock = ownOption(options, "clock"), random = ownOption(options, "randomId")
      if (clock !== undefined && typeof clock !== "function" || random !== undefined && typeof random !== "function") fail()
      this.#clock = (clock ?? (() => new Date())) as () => Date; this.#random = (random ?? randomUUID) as () => string
      this.#limiter = ownOption(options, "limiter") as MessageAttachmentEditServiceOptions["limiter"]
    } catch { fail() }
  }
  #now(): number { const result = TIME.call(this.#clock()); if (!Number.isFinite(result)) fail(); return result }
  #timestamp(): string { return ISO.call(this.#clock()) }
  #ports(rich: boolean): Ports {
    return { app: method(this.#client, "getCurrentApplication"), bot: method(this.#client, "getCurrentUser"), channel: method(this.#client, "getChannel"), guild: method(this.#client, "getGuild"), member: method(this.#client, "getGuildMember"), roles: method(this.#client, "getGuildRoles"), membership: method(this.#client, "getThreadMember"), message: method(this.#client, "getMessageForAttachmentEdit"), edit: method(this.#client, "editMessageAttachments"), scope: method(this.#policy, "assertMessageAttachmentEditAllowed"), readScope: method(this.#policy, "assertChannelReadable"),
      ...(rich ? { rich: { scope: method<NonNullable<Ports["rich"]>["scope"]>(this.#policy, "assertChannelEmbedMessageAllowed"),
        origins: method<NonNullable<Ports["rich"]>["origins"]>(this.#policy, "assertGuildRichEmbedOrigins") } } : {}), get: method(this.#store, "get"), reserve: method(this.#store, "reserve"), finish: method(this.#store, "finish"), append: method(this.#activity, "append"), ...(this.#limiter ? { limit: method<NonNullable<Ports["limit"]>>(this.#limiter, "reserve") } : {}) }
  }
  async #read<T>(operation: () => Promise<T>, options: RequestOptions): Promise<T> { abort(options); const value = captureMessageAttachmentEditValue(await operation()); abort(options); return value }
  #late(authority: Authority, ports: Ports, options: RequestOptions): void {
    if (ports.scope(authority.channel) !== authority.guildId || authority.parent && ports.readScope(authority.parent) !== authority.guildId || authority.timeout !== null && Date.parse(authority.timeout) > this.#now()) fail()
    if (ports.rich && ports.rich.scope(authority.channel) !== authority.guildId) fail()
    if (authority.embedOrigins?.length) ports.rich!.origins(authority.embedOrigins)
    abort(options)
  }
  async #authority(appId: string, botId: string, request: NormalizedMessageAttachmentEditRequest, options: RequestOptions, ports: Ports): Promise<Authority> {
    const [application, user] = await Promise.all([this.#read(() => ports.app(options), options), this.#read(() => ports.bot(options), options)])
    const app = record(application, ["id", "bot"]), appBot = record(app.bot, ["id", "bot"]), bot = record(user, ["id", "bot"])
    if (app.id !== appId || appBot.id !== botId || appBot.bot !== true || bot.id !== botId || bot.bot !== true || Object.hasOwn(appBot, "system") && appBot.system !== false || Object.hasOwn(bot, "system") && bot.system !== false) fail()
    const rawChannel = record(await this.#read(() => ports.channel(request.channelId, options), options), ["id", "guild_id", "type"])
    if (rawChannel.id !== request.channelId || !CHANNELS.has(rawChannel.type as number)) fail()
    const guildId = id(rawChannel.guild_id), channel = rawChannel as unknown as DiscordChannel
    if (ports.scope(channel) !== guildId || ports.rich && ports.rich.scope(channel) !== guildId) fail()
    let parent: DiscordChannel | null = null
    if (THREADS.has(channel.type)) {
      const parentId = id(Object.hasOwn(rawChannel, "parent_id") ? rawChannel.parent_id : null), metadata = record(rawChannel.thread_metadata, ["archived", "locked", "archive_timestamp", "auto_archive_duration"])
      if (metadata.archived !== false || metadata.locked !== false || !isExplicitOffsetIso8601Timestamp(metadata.archive_timestamp) || !Number.isSafeInteger(metadata.auto_archive_duration) || (metadata.auto_archive_duration as number) < 1) fail()
      const rawParent = record(await this.#read(() => ports.channel(parentId, options), options), ["id", "guild_id", "type"])
      const types: readonly number[] = channel.type === DISCORD_CHANNEL_TYPES.announcementThread ? [DISCORD_CHANNEL_TYPES.announcement] : channel.type === DISCORD_CHANNEL_TYPES.privateThread ? [DISCORD_CHANNEL_TYPES.text] : [DISCORD_CHANNEL_TYPES.text, DISCORD_CHANNEL_TYPES.forum, DISCORD_CHANNEL_TYPES.media]
      parent = rawParent as unknown as DiscordChannel
      if (parent.id !== parentId || parent.guild_id !== guildId || !types.includes(parent.type) || ports.readScope(parent) !== guildId) fail()
    }
    const [rawGuild, rawMember, rawRoles, membership] = await Promise.all([
      this.#read(() => ports.guild(guildId, options), options), this.#read(() => ports.member(guildId, botId, options), options), this.#read(() => ports.roles(guildId, options), options),
      channel.type === DISCORD_CHANNEL_TYPES.privateThread ? this.#read(() => ports.membership(channel.id, botId, options), options) : Promise.resolve(null),
    ])
    const guild = record(rawGuild, ["id", "owner_id"]), member = record(rawMember, ["user", "roles", "communication_disabled_until"]), memberUser = record(member.user, ["id", "bot"])
    if (guild.id !== guildId || memberUser.id !== botId || memberUser.bot !== true || Object.hasOwn(memberUser, "system") && memberUser.system !== false || Object.hasOwn(member, "pending") && member.pending !== false) fail()
    id(guild.owner_id)
    const timeout = member.communication_disabled_until
    if (timeout !== null && (!isExplicitOffsetIso8601Timestamp(timeout) || Date.parse(timeout as string) > this.#now())) fail()
    const roles = list(rawRoles, DISCORD_LIMITS.guildRoles, 1), roleIds = new Set<string>()
    const roleProof = roles.map(value => { const role = record(value, ["id", "permissions", "managed", "position", "name"]); const roleId = id(role.id); if (roleIds.has(roleId) || typeof role.managed !== "boolean" || typeof role.name !== "string" || !Number.isSafeInteger(role.position) || (role.position as number) < 0) fail(); permissionBits(role.permissions); roleIds.add(roleId); return { id: roleId, managed: role.managed, position: role.position, permissions: role.permissions } }).sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1)
    if (!roleIds.has(guildId)) fail()
    const memberRoles = list(member.roles, DISCORD_LIMITS.guildRoles).map(id)
    if (new Set(memberRoles).size !== memberRoles.length || memberRoles.some(role => !roleIds.has(role))) fail()
    const permissionChannel = record(parent ?? channel, ["permission_overwrites"]), seen = new Set<string>()
    for (const value of list(permissionChannel.permission_overwrites, DISCORD_LIMITS.channelPermissionOverwrites)) {
      const row = record(value, OVERWRITE_FIELDS), target = id(row.id)
      if (Object.keys(row).length !== OVERWRITE_FIELDS.length || row.type !== 0 && row.type !== 1 || row.type === 0 && !roleIds.has(target) || seen.has(`${row.type}:${target}`) || (permissionBits(row.allow) & permissionBits(row.deny)) !== 0n) fail()
      seen.add(`${row.type}:${target}`)
    }
    if (membership !== null) { const m = record(membership, ["id", "user_id", "flags", "join_timestamp"]); if (m.id !== channel.id || m.user_id !== botId || !Number.isSafeInteger(m.flags) || (m.flags as number) < 0 || !isExplicitOffsetIso8601Timestamp(m.join_timestamp) || Object.hasOwn(m, "member")) fail() }
    if (channel.type === DISCORD_CHANNEL_TYPES.privateThread && membership === null) fail()
    const permission = evaluateBotChannelPermissions({ botId, guildId, channel, permissionChannel: parent ?? channel, member: member as unknown as DiscordGuildMember, roles: roles as DiscordRole[] })
    const uploads = request.attachments.some(entry => entry.kind === "upload")
    const required: DiscordPermissionName[] = ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY", THREADS.has(channel.type) ? "SEND_MESSAGES_IN_THREADS" : "SEND_MESSAGES", ...(uploads ? ["ATTACH_FILES" as const] : []), ...(ports.rich ? ["EMBED_LINKS" as const] : [])]
    const effective = permissionBits(permission.effectivePermissions)
    if (permission.confidence !== "complete" || permission.unknownPermissionBits !== "0" || !permission.administrator && required.some(name => (effective & DISCORD_PERMISSIONS[name]) !== DISCORD_PERMISSIONS[name])) fail()
    const witness = captureMessageAttachmentEditValue({ applicationId: appId, botId, channel: channelWitness(channel), parent: parent ? channelWitness(parent) : null, guild: { id: guildId, ownerId: guild.owner_id }, member: { id: botId, roles: [...memberRoles].sort(), timeout, pending: Object.hasOwn(member, "pending") ? { present: true, value: member.pending } : { present: false }, system: Object.hasOwn(memberUser, "system") ? { present: true, value: memberUser.system } : { present: false } }, roles: roleProof, membership, permission, required })
    const authority: Authority = { guildId, channel, parent, permission, required, witness, timeout: timeout as string | null, privateThread: membership !== null }
    this.#late(authority, ports, options); return authority
  }
  #digest(appId: string, botId: string, request: NormalizedMessageAttachmentEditRequest, prepared: Omit<Prepared, "plan">): string {
    return reviewedPlanDigest(this.#key, captureMessageAttachmentEditValue({ domain: "guildcontrol-message-attachment-edit-plan.v1", applicationId: appId, botId, request, authority: prepared.authority.witness, before: messageAttachmentEditWitness(prepared.before), target: messageAttachmentEditTargetWitness(prepared.target), files: prepared.files.map(file => ({ binding: file.binding, contentDigest: file.contentDigest, review: file.review })), roots: this.#roots, maxBytes: this.#max, warnings: WARNINGS }))
  }
  async #prepare(appId: string, botId: string, request: NormalizedMessageAttachmentEditRequest, options: RequestOptions, ports: Ports): Promise<Prepared> {
    const authority = await this.#authority(appId, botId, request, options, ports)
    const before = snapshotMessageAttachmentEdit(await this.#read(() => ports.message(request.channelId, request.messageId, options), options), { channelId: request.channelId, messageId: request.messageId, botId }, Boolean(request.presentation))
    const witness = messageAttachmentEditWitness(before)
    if (Object.hasOwn(witness, "guild_id") && witness.guild_id !== authority.guildId) fail()
    const current = messageAttachmentEditView(before)
    const layout = request.presentation?.kind === "replace" ? request.presentation.layout
      : request.presentation?.kind === "preserve" ? current.presentation?.layout : null
    if (layout) {
      const destinations = reviewGuildRichEmbedLayout(layout).destinations
      if (request.presentation?.kind === "replace") {
        const beforeIds = new Set(current.attachments.map(({ id }) => id))
        if (destinations.some(({ field, url }) => field !== "titleUrl" && field !== "authorUrl"
          && beforeIds.has(discordAttachmentPathId(url, request.channelId) ?? ""))) fail()
      }
      authority.embedOrigins = destinations.map(({ url }) => url)
    }
    this.#late(authority, ports, options)
    const uploads = request.attachments.filter(entry => entry.kind === "upload"), files: AttachmentFileSnapshot[] = [], paths = new Set<string>()
    if (request.presentation?.kind === "replace") {
      const caption = request.content.kind === "replace" ? request.content.value : current.content
      const embedInput = compileAttachmentEditPresentation(request.presentation)
      reviewGuildRichEmbedPresentation(request.presentation.layout, caption)
      composeEmbedInlineUploads(embedInput, embedInput.embeds, uploads, caption)
    }
    let remaining = this.#max
    if (uploads.length && this.#roots.length === 0) fail()
    for (const upload of uploads) {
      abort(options); if (remaining < 1) fail()
      const file = await readMessageAttachmentEditFileSnapshot({ filePath: upload.filePath, roots: this.#roots, maxBytes: remaining, planKey: this.#key })
      if (paths.has(file.review.canonicalPath)) fail()
      paths.add(file.review.canonicalPath); files.push(file); remaining -= file.review.sizeBytes
      abort(options)
    }
    const target = deriveMessageAttachmentEditTarget(before, { retainedIds: request.attachments.filter(entry => entry.kind === "retain").map(entry => entry.attachmentId), uploads: uploads.map((upload, i) => ({ filename: upload.filename, sizeBytes: files[i]!.review.sizeBytes, description: upload.description })), content: request.content, ...(request.presentation ? { presentation: request.presentation } : {}) })
    const state = { authority, before, target, files }, view = messageAttachmentEditTargetView(target), digest = this.#digest(appId, botId, request, state)
    const plan = captureMessageAttachmentEditValue<MessageAttachmentEditPlan>({ application: { id: appId, botId }, channel: { guildId: authority.guildId, id: request.channelId, parentId: authority.parent?.id ?? null, type: authority.channel.type }, message: current, target: { content: view.content, ...(view.presentation ? { presentation: view.presentation } : {}), retainedAttachmentIds: view.retainedAttachmentIds, removedAttachmentIds: view.removedAttachmentIds, uploads: view.uploads.map((upload, i) => ({ ...files[i]!.review, slot: upload.slot, filename: upload.filename, description: upload.description })), finalAttachmentCount: view.finalAttachmentCount }, totalBytes: this.#max - remaining, maxBytes: this.#max, permission: { administrator: authority.permission.administrator, confidence: "complete", effectivePermissionNames: authority.permission.effectivePermissionNames, effectivePermissions: authority.permission.effectivePermissions, permissionSourceChannelId: authority.permission.permissionSourceChannelId, privateThreadAccess: authority.privateThread ? "lookup-succeeded" : "not-applicable", requiredPermissionNames: authority.required }, operationKeyHash: request.operationKeyHash, digest, createdAt: this.#timestamp(), warnings: [...WARNINGS], schemaVersion: SCHEMA_VERSION, writeRequired: view.writeRequired, status: view.writeRequired ? "planned" : "already-current" })
    return { ...state, plan }
  }
  #begin(appId: string, botId: string, input: MessageAttachmentEditRequest, options: RequestOptions) {
    id(appId); id(botId)
    const request = normalizeMessageAttachmentEditRequest(input), captured = captureMessageAttachmentEditRequestOptions(options), ports = this.#ports(Boolean(request.presentation))
    abort(captured); return { request, options: captured, ports }
  }
  async #stored(hash: string, ports: Ports): Promise<unknown> { const value = await ports.get(KIND, hash); return value === undefined ? undefined : captureMessageAttachmentEditValue(value) }
  async plan(appId: string, botId: string, input: MessageAttachmentEditRequest, supplied: RequestOptions = {}): Promise<MessageAttachmentEditPlan> {
    const admitted = new WEAK_SET<object>()
    try {
      const { request, options, ports } = this.#begin(appId, botId, input, supplied)
      if (await this.#stored(request.operationKeyHash, ports) !== undefined) throw admit(admitted, new MessageAttachmentEditOperationConflictError())
      return (await this.#prepare(appId, botId, request, options, ports)).plan
    } catch (error) { if (error && typeof error === "object" && HAS.call(admitted, error)) throw error; fail() }
  }
  #proof(appId: string, botId: string, request: NormalizedMessageAttachmentEditRequest, pending: StandardOperationReceipt): string { return reviewedPlanDigest(this.#key, captureMessageAttachmentEditValue({ domain: "guildcontrol-message-attachment-edit-owned-pending.v1", appId, botId, request, pending })) }
  async #owned(appId: string, botId: string, request: NormalizedMessageAttachmentEditRequest, pending: StandardOperationReceipt, proof: string, ports: Ports): Promise<void> {
    const stored = await this.#stored(request.operationKeyHash, ports)
    if (!isDeepStrictEqual(stored, pending) || this.#proof(appId, botId, request, pending) !== proof) fail()
  }
  #receipt(activityId: string, plan: MessageAttachmentEditPlan, status: StandardOperationReceipt["status"], error: string | null = null): StandardOperationReceipt {
    return captureMessageAttachmentEditValue({ kind: KIND, activityId, guildId: plan.channel.guildId, resourceId: plan.message.id, operationKeyHash: plan.operationKeyHash, planDigest: plan.digest, schemaVersion: 1, timestamp: this.#timestamp(), status, error, verification: status === "completed" ? "match" : null })
  }
  #entry(receipt: StandardOperationReceipt, channelId: string): MessageAttachmentEditActivity { return captureMessageAttachmentEditValue({ kind: KIND, id: receipt.activityId, guildId: receipt.guildId, channelId, messageId: receipt.resourceId!, operationKeyHash: receipt.operationKeyHash, planDigest: receipt.planDigest, schemaVersion: SCHEMA_VERSION, timestamp: receipt.timestamp, status: receipt.status, error: receipt.error, verification: receipt.status === "completed" ? "match" : null }) }
  #result(appId: string, botId: string, request: NormalizedMessageAttachmentEditRequest, prepared: Prepared, activityId: string | null, attachments: readonly MessageAttachmentEditAttachmentView[]): MessageAttachmentEditResult { return captureMessageAttachmentEditValue({ applicationId: appId, botId, guildId: prepared.authority.guildId, channelId: request.channelId, messageId: request.messageId, activityId, operationKeyHash: request.operationKeyHash, planDigest: prepared.plan.digest, attachments, schemaVersion: SCHEMA_VERSION, status: activityId === null ? "already-current" : "completed", url: discordMessageUrl(prepared.authority.guildId, request.channelId, request.messageId) }) }
  async execute(appId: string, botId: string, input: MessageAttachmentEditRequest, expected: string, supplied: RequestOptions = {}): Promise<MessageAttachmentEditResult> {
    const admitted = new WEAK_SET<object>()
    try { return await this.#execute(appId, botId, input, expected, supplied, admitted) }
    catch (error) { if (error && typeof error === "object" && HAS.call(admitted, error)) throw error; fail() }
  }
  async #execute(appId: string, botId: string, input: MessageAttachmentEditRequest, expected: string, supplied: RequestOptions, admitted: WeakSet<object>): Promise<MessageAttachmentEditResult> {
    const { request, options, ports } = this.#begin(appId, botId, input, supplied)
    if (typeof expected !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(expected)) fail()
    if (await this.#stored(request.operationKeyHash, ports) !== undefined) throw admit(admitted, new MessageAttachmentEditOperationConflictError())
    let prepared: Prepared
    try { prepared = await this.#prepare(appId, botId, request, options, ports) } catch { throw admit(admitted, new MessageAttachmentEditPlanChangedError(expected, UNAVAILABLE)) }
    if (prepared.plan.digest !== expected) throw admit(admitted, new MessageAttachmentEditPlanChangedError(expected, prepared.plan.digest))
    if (!prepared.plan.writeRequired) return this.#result(appId, botId, request, prepared, null, messageAttachmentEditView(prepared.before).attachments)
    ports.limit?.(request.channelId)
    const activityId = this.#random()
    if (typeof activityId !== "string" || !CONTENT_FREE_IDENTIFIER_PATTERN.test(activityId)) fail()
    const pending = this.#receipt(activityId, prepared.plan, "pending"), proof = this.#proof(appId, botId, request, pending)
    const base = { applicationId: appId, botId, guildId: prepared.authority.guildId, channelId: request.channelId, messageId: request.messageId, activityId, operationKeyHash: request.operationKeyHash, planDigest: expected, schemaVersion: SCHEMA_VERSION }
    let reserved = false, pendingRecorded = false, dispatched = false, acknowledged = false, observed: MessageAttachmentEditObserved | null = null, ownershipLost = false
    const ownPending = async () => { try { await this.#owned(appId, botId, request, pending, proof, ports) } catch { ownershipLost = true; throw new EvidenceError() } }
    try {
      const reservation = record(captureMessageAttachmentEditValue(await ports.reserve(pending)), ["created", "receipt"])
      if (Object.keys(reservation).length !== 2 || reservation.created !== true || !isDeepStrictEqual(reservation.receipt, pending)) fail()
      reserved = true
      await ports.append(this.#entry(pending, request.channelId)); pendingRecorded = true
      await ownPending()
      const fresh = await this.#prepare(appId, botId, request, options, ports)
      if (fresh.plan.digest !== expected) throw admit(admitted, new MessageAttachmentEditPlanChangedError(expected, fresh.plan.digest))
      const selected = messageAttachmentEditTargetView(fresh.target)
      const edit: EditInput = { retained: selected.retainedAttachmentIds.map(id => ({ id })), uploads: selected.uploads.map((upload, i) => ({ slot: upload.slot, filename: upload.filename, ...(upload.description === null ? {} : { description: upload.description }), bytes: new Uint8Array(fresh.files[i]!.bytes) })), ...(request.content.kind === "replace" ? { content: request.content.value } : {}), ...compileAttachmentEditPresentation(request.presentation) }
      await ownPending()
      this.#late(fresh.authority, ports, options)
      if (this.#digest(appId, botId, request, fresh) !== expected || this.#proof(appId, botId, request, pending) !== proof) fail()
      abort(options); dispatched = true
      const response = await ports.edit(request.channelId, request.messageId, edit, options); acknowledged = true
      abort(options); observed = matchMessageAttachmentEditResponse(response, fresh.before, fresh.target)
      const postAuthority = await this.#authority(appId, botId, request, options, ports)
      if (!isDeepStrictEqual(postAuthority.witness, fresh.authority.witness)) fail()
      const readback = matchMessageAttachmentEditResponse(await this.#read(() => ports.message(request.channelId, request.messageId, options), options), fresh.before, fresh.target)
      if (!isDeepStrictEqual(messageAttachmentEditObservedWitness(observed), messageAttachmentEditObservedWitness(readback))) fail()
      this.#late(fresh.authority, ports, options)
      this.#late(postAuthority, ports, options)
    } catch (error) {
      const provider = api(error), definite = !dispatched || !acknowledged && provider !== null && provider.status >= 400 && provider.status < 500 && provider.status !== 408 && provider.status !== 429
      let status: "failed" | "uncertain" = definite ? "failed" : "uncertain", owned = false
      const errorCode = reserved && !pendingRecorded ? "PendingActivityRecordError" : provider ? `DiscordApiError.${provider.status}.${provider.code}` : "MessageAttachmentEditVerificationError"
      let operationRecordError: string | null = "ReservationOwnershipUnconfirmed", activityRecordError: string | null = reserved && !pendingRecorded ? "ActivityRecordError" : null
      if (reserved && !ownershipLost) {
        try { const terminal = this.#receipt(activityId, prepared.plan, status, errorCode); await ownPending(); owned = true; await ports.finish(terminal); operationRecordError = null } catch { operationRecordError = owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed" }
      }
      if (!owned) status = "uncertain"
      if (pendingRecorded) { try { await ports.append(this.#entry(this.#receipt(activityId, prepared.plan, status, errorCode), request.channelId)) } catch { activityRecordError = "ActivityRecordError" } }
      throw admit(admitted, new MessageAttachmentEditExecutionError(captureMessageAttachmentEditValue({ ...base, status, error: errorCode, mutationAcknowledged: acknowledged, readbackMatched: false, operationRecordError, activityRecordError })))
    }
    const result = this.#result(appId, botId, request, prepared, activityId, messageAttachmentEditObservedView(observed!).attachments)
    let owned = false
    try { const completed = this.#receipt(activityId, prepared.plan, "completed"); await ownPending(); owned = true; await ports.finish(completed) }
    catch {
      try { await ports.append(this.#entry(this.#receipt(activityId, prepared.plan, "uncertain", "OperationRecordError"), request.channelId)) } catch {}
      throw admit(admitted, new MessageAttachmentEditExecutionError(captureMessageAttachmentEditValue({ ...base, status: owned ? "completed-operation-record-failed" : "uncertain", error: "OperationRecordError", mutationAcknowledged: true, readbackMatched: true, operationRecordError: owned ? "OperationRecordError" : "ReservationOwnershipUnconfirmed", activityRecordError: null })))
    }
    try { await ports.append(this.#entry(this.#receipt(activityId, prepared.plan, "completed"), request.channelId)) }
    catch { throw admit(admitted, new MessageAttachmentEditExecutionError(captureMessageAttachmentEditValue({ ...base, status: "completed-audit-failed", error: "ActivityRecordError", mutationAcknowledged: true, readbackMatched: true, operationRecordError: null, activityRecordError: "ActivityRecordError" }))) }
    return result
  }
}
