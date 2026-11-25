import {createHash,randomUUID} from "node:crypto"
import {isDeepStrictEqual,types as richTypes} from "node:util"
import {projectApplicationPrivilegedIntents} from "./application-posture.js"
import {DISCORD_CHANNEL_TYPES,DISCORD_MESSAGE_FLAGS,DISCORD_MESSAGE_REFERENCE_TYPES,DISCORD_LIMITS,SCHEMA_VERSION} from "./constants.js"
import {DISCORD_PERMISSIONS,evaluateBotChannelPermissions,type BotChannelPermissionResult,type DiscordPermissionName} from "./permissions.js"
import {isExplicitOffsetIso8601Timestamp} from "./embed-layout.js"
import {captureGuildRichEmbedValue,captureGuildRichEmbedRequestOptions,canonicalGuildRichEmbedId,hasGuildRichEmbedSelection,normalizeGuildRichEmbedLayout,compileNormalizedGuildRichEmbedLayout,reviewGuildRichEmbedLayout,reviewGuildRichEmbedPresentation,snapshotGuildRichEmbedResponse,guildRichEmbedResponseView,guildRichEmbedResponseWitness,matchGuildRichEmbedResponse,guildRichEmbedLayoutsEqual,GUILD_RICH_EMBED_LIMITS,type GuildRichEmbedInput,type NormalizedGuildRichEmbedLayout,type GuildRichEmbedResponseSnapshot} from "./guild-rich-embed.js"
import {
  candidateGuildRuntimeEmbedLayout, matchGuildRuntimeEmbedResponse, normalizeGuildRuntimeEmbedLayout,
  resolveGuildRuntimeEmbedLayout, reviewGuildRuntimeEmbedLayout, reviewGuildRuntimeEmbedPresentation,
  type GuildRuntimeEmbedInput, type NormalizedGuildRuntimeEmbedLayout,
} from "./guild-runtime-embed.js"
import {EmbedMessageEvidenceError,EmbedMessageExecutionError,EmbedMessageOperationConflictError,EmbedMessagePlanChangedError,DiscordApiError,PolicyError,InteractionRateLimitError,WriteCoordinationConflictError,WriteCoordinationQuarantinedError} from "./errors.js"
import {createReviewedPlanKey,reviewedPlanDigest,REVIEWED_PLAN_DIGEST_PATTERN} from "./reviewed-plan.js"
import {operationKeyHash,type OperationStore,type OperationReceipt} from "./operation-store.js"
import type {ActivityStore,EmbedMessageActivity,EmbedMessageActivityStatus} from "./activity-log.js"
import type {InteractionLimiter} from "./interaction-limiter.js"
import type {ScopePolicy} from "./policy.js"
import {discordAllowedMentions,discordMentionedUserIds,discordReviewedNotificationAuthorization} from "./message-safety.js"
import {discordMessageUrl} from "./normalize.js"
import {writeResourceTarget,type WriteCoordinator} from "./write-coordination.js"
import type {DiscordClient,CreateGuildRichEmbedMessageInput,EditGuildRichEmbedMessageInput} from "./discord-client.js"
import type {DiscordChannel,DiscordGuild,DiscordGuildMember,DiscordRole,DiscordThreadMember,DiscordMessage,RequestOptions} from "./types.js"
import type {EmbedMessageRequest,EmbedMessagePlan,EmbedMessageResult,EmbedMessageVerificationResult,EmbedMessagePrivacyProjection,EmbedMessagePermissionEvidence} from "./embed-message-service.js"
interface RequestBase {embedFormat:"rich";channelId:string;embeds:readonly GuildRichEmbedInput[];content?:string;notifyUserIds?:readonly string[];operationKey:string}
export interface GuildRichEmbedCreateRequest extends RequestBase {action:"create";messageId?:never;delivery?:"silent";notifyReplyAuthor?:boolean;replyToMessageId?:string}
export interface GuildRichEmbedEditRequest extends RequestBase {action:"edit";messageId:string;delivery?:never;replyToMessageId?:never;notifyReplyAuthor?:never}
export type GuildRichEmbedMessageRequest=GuildRichEmbedCreateRequest|GuildRichEmbedEditRequest
interface RuntimeEmbedSelection { embedFormat: "timed-rich"; embeds: readonly GuildRuntimeEmbedInput[] }
export interface GuildRuntimeEmbedCreateRequest extends Omit<GuildRichEmbedCreateRequest, keyof RuntimeEmbedSelection>, RuntimeEmbedSelection {}
export interface GuildRuntimeEmbedEditRequest extends Omit<GuildRichEmbedEditRequest, keyof RuntimeEmbedSelection>, RuntimeEmbedSelection {}
export type GuildRuntimeEmbedMessageRequest = GuildRuntimeEmbedCreateRequest | GuildRuntimeEmbedEditRequest
export type ReviewedGuildEmbedMessageRequest = GuildRichEmbedMessageRequest | GuildRuntimeEmbedMessageRequest
export type ReviewedEmbedMessageRequest = EmbedMessageRequest | ReviewedGuildEmbedMessageRequest
export interface NormalizedGuildRichEmbedMessageRequest {readonly embedFormat:"rich";readonly action:"create"|"edit";readonly channelId:string;readonly messageId:string|null;readonly content:string|null;readonly contentMode:"preserve"|"replace";readonly layout:NormalizedGuildRichEmbedLayout;readonly notifyReplyAuthor:boolean;readonly notifyUserIds:readonly string[];readonly replyToMessageId:string|null;readonly operationKeyHash:string;readonly delivery?:"silent"}
export interface GuildRichEmbedMessagePlan extends EmbedMessagePlan {embedFormat:"rich"}
export interface NormalizedGuildRuntimeEmbedMessageRequest extends Omit<NormalizedGuildRichEmbedMessageRequest, "embedFormat" | "layout"> {
  readonly embedFormat: "timed-rich"
  readonly layout: NormalizedGuildRuntimeEmbedLayout
}
export type NormalizedReviewedGuildEmbedMessageRequest = NormalizedGuildRichEmbedMessageRequest | NormalizedGuildRuntimeEmbedMessageRequest
type RuntimePresentation = ReturnType<typeof reviewGuildRuntimeEmbedPresentation>
type RuntimeReviewRow = RuntimePresentation["presentation"]["embeds"][number]
export interface GuildRuntimeEmbedMessagePlan extends EmbedMessagePlan {
  embedFormat: "timed-rich"
  status: "planned"
  writeRequired: true
  target: Omit<EmbedMessagePlan["target"], "presentation"> & Omit<RuntimePresentation, "presentation"> & {
    presentation: { content: string | null; embeds: RuntimeReviewRow[] }
  }
}
export type ReviewedGuildEmbedMessagePlan = GuildRichEmbedMessagePlan | GuildRuntimeEmbedMessagePlan
const RUNTIME_DOMAIN = Object.freeze({
  plan: "guildcontrol-guild-runtime-embed-plan.v1", request: "guildcontrol-guild-runtime-embed-request.v1",
  stage: "guildcontrol-guild-runtime-embed-stage.v1", nonce: "guildcontrol-guild-runtime-embed-nonce.v1",
})
export interface GuildRichEmbedMessageServiceClient extends Pick<DiscordClient,"getCurrentApplication"|"getCurrentUser"|"getChannel"|"getGuild"|"getGuildMember"|"getGuildRoles"|"getThreadMember"|"getGuildRichEmbedMessage"|"createGuildRichEmbedMessage"|"editGuildRichEmbedMessage"> {}
export interface GuildRichEmbedMessageServiceOptions {activityStore:ActivityStore;client:GuildRichEmbedMessageServiceClient;operationStore:OperationStore;policy:ScopePolicy;limiter:InteractionLimiter;identity:Readonly<{applicationId:string;botId:string}>;writeCoordinator:WriteCoordinator;verificationKey:Uint8Array;planKey?:Uint8Array;clock?:()=>Date;randomId?:()=>string}
type EmbedMessagePermissionMode="read"|"write"
interface RichSavedFailure {kind:"execution"|"plan"|"conflict";value?:unknown;expected?:string;actual?:string}
interface MessageState {raw:DiscordMessage;layout:NormalizedGuildRichEmbedLayout|null;snapshot:GuildRichEmbedResponseSnapshot|null;caption:string;mentions:string[]}
interface State {channel:DiscordChannel;parent:DiscordChannel|null;guild:DiscordGuild;botMember:DiscordGuildMember;roles:DiscordRole[];permission:BotChannelPermissionResult&{confidence:"complete"};reply:DiscordMessage|null;current:MessageState|null;notificationAuthorization:ReturnType<typeof discordReviewedNotificationAuthorization>;identity:{applicationId:string;botId:string;flags:number|null;flagsNew:string|null;origins:readonly string[]}}
interface Context {client:GuildRichEmbedMessageServiceClient;policy:ScopePolicy;store:OperationStore;options:Readonly<RequestOptions>;admitted:WeakMap<object,RichSavedFailure>;coordinate?:WriteCoordinator["run"];append?:ActivityStore["append"];limit?:InteractionLimiter["reserve"]}
function fail():EmbedMessageEvidenceError{return new EmbedMessageEvidenceError("Guild rich embed evidence is invalid or unavailable")}
function evidenceError(_message:string,_cause?:unknown):EmbedMessageEvidenceError{return fail()}
function positiveSnowflake(value:unknown):value is string{try{return canonicalGuildRichEmbedId(value)===value}catch{return false}}
const TEXT_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const EMBED_MESSAGE_CHANNEL_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.announcementThread,
  DISCORD_CHANNEL_TYPES.privateThread,
  DISCORD_CHANNEL_TYPES.publicThread,
  DISCORD_CHANNEL_TYPES.text,
])
const THREAD_CHANNEL_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcementThread,
  DISCORD_CHANNEL_TYPES.privateThread,
  DISCORD_CHANNEL_TYPES.publicThread,
])
const THREAD_PARENT_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.text,
])
const REPLY_MESSAGE_TYPES: ReadonlySet<number> = new Set([0, 19])
const PRIVACY_OMITTED_FIELDS = [
  "attachmentUrls",
  "embedLayouts",
  "embedText",
  "messageContent",
  "mentionProfiles",
  "nonce",
  "notificationUserIds",
  "parsedUserMentionIds",
  "rawOperationKey",
  "rawPayloads",
  "replyAuthorId",
] as const
function validText(value: unknown, maximum: number): value is string {
  if (
    typeof value !== "string"
    || [...value].length < 1
    || [...value].length > maximum
    || TEXT_CONTROL_PATTERN.test(value)
  ) return false
  try {
    encodeURIComponent(value)
    return true
  } catch {
    return false
  }
}

function validTimestamp(value: unknown): value is string {
  assertDateIntrinsics()
  return isExplicitOffsetIso8601Timestamp(value)
}

function exactChannel(
  channel: DiscordChannel,
  channelId: string,
  description: string,
): DiscordChannel {
  if (
    !channel
    || typeof channel !== "object"
    || Array.isArray(channel)
    || channel.id !== channelId
    || !positiveSnowflake(channel.id)
    || !positiveSnowflake(channel.guild_id)
    || !Number.isSafeInteger(channel.type)
    || !EMBED_MESSAGE_CHANNEL_TYPES.has(channel.type)
    || (channel.parent_id !== undefined
      && channel.parent_id !== null
      && !positiveSnowflake(channel.parent_id))
    || (channel.permission_overwrites !== undefined
      && !Array.isArray(channel.permission_overwrites))
  ) {
    throw evidenceError(`Discord returned invalid ${description} channel evidence`)
  }
  if (THREAD_CHANNEL_TYPES.has(channel.type)) {
    const metadata = channel.thread_metadata
    if (
      !positiveSnowflake(channel.parent_id)
      || !metadata
      || metadata.archived !== false
      || metadata.locked !== false
      || !validTimestamp(metadata.archive_timestamp)
      || !Number.isInteger(metadata.auto_archive_duration)
    ) {
      throw evidenceError("Discord embed-message thread must be active and unlocked")
    }
  }
  return channel
}

function expectedParentTypes(threadType: number): ReadonlySet<number> {
  if (threadType === DISCORD_CHANNEL_TYPES.announcementThread) {
    return new Set([DISCORD_CHANNEL_TYPES.announcement])
  }
  if (threadType === DISCORD_CHANNEL_TYPES.privateThread) {
    return new Set([DISCORD_CHANNEL_TYPES.text])
  }
  return new Set([
    DISCORD_CHANNEL_TYPES.forum,
    DISCORD_CHANNEL_TYPES.media,
    DISCORD_CHANNEL_TYPES.text,
  ])
}

function exactParent(
  parent: DiscordChannel,
  thread: DiscordChannel,
  guildId: string,
): DiscordChannel {
  if (
    !parent
    || typeof parent !== "object"
    || Array.isArray(parent)
    || parent.id !== thread.parent_id
    || !positiveSnowflake(parent.id)
    || parent.guild_id !== guildId
    || !Number.isSafeInteger(parent.type)
    || !THREAD_PARENT_TYPES.has(parent.type)
    || !expectedParentTypes(thread.type).has(parent.type)
    || !Array.isArray(parent.permission_overwrites)
  ) {
    throw evidenceError("Discord returned invalid embed-message thread parent evidence")
  }
  return parent
}

function exactGuild(guild: DiscordGuild, guildId: string): DiscordGuild {
  if (
    !guild
    || typeof guild !== "object"
    || Array.isArray(guild)
    || guild.id !== guildId
    || !validText(guild.name, DISCORD_LIMITS.channelNameCharacters)
    || !positiveSnowflake(guild.owner_id)
  ) {
    throw evidenceError("Discord returned invalid embed-message guild evidence")
  }
  return guild
}

function exactBotMember(
  member: DiscordGuildMember,
  botId: string,
): DiscordGuildMember {
  if (
    !member
    || typeof member !== "object"
    || Array.isArray(member)
    || !Array.isArray(member.roles)
    || member.roles.length > DISCORD_LIMITS.guildRoles
    || new Set(member.roles).size !== member.roles.length
    || member.roles.some((roleId) => !positiveSnowflake(roleId))
    || !member.user
    || member.user.id !== botId
    || member.user.bot !== true
  ) {
    throw evidenceError("Discord returned invalid embed-message bot member evidence")
  }
  return member
}

function exactRoles(value: readonly DiscordRole[], guildId: string): DiscordRole[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > DISCORD_LIMITS.guildRoles) {
    throw evidenceError("Discord returned an invalid bounded embed-message role inventory")
  }
  const ids = new Set<string>()
  const roles = value.map((role) => {
    if (
      !role
      || typeof role !== "object"
      || Array.isArray(role)
      || !positiveSnowflake(role.id)
      || !validText(role.name, DISCORD_LIMITS.roleNameCharacters)
      || typeof role.permissions !== "string"
      || !/^(0|[1-9][0-9]*)$/.test(role.permissions)
      || typeof role.managed !== "boolean"
      || !Number.isInteger(role.position)
      || role.position < 0
      || ids.has(role.id)
    ) {
      throw evidenceError("Discord returned invalid or duplicate embed-message role evidence")
    }
    ids.add(role.id)
    return role
  })
  const everyone = roles.find((role) => role.id === guildId)
  if (
    !everyone
    || everyone.name !== "@everyone"
    || everyone.managed
    || everyone.position !== 0
  ) {
    throw evidenceError("Discord returned invalid embed-message @everyone role evidence")
  }
  return [...roles].sort((left, right) => left.id.localeCompare(right.id))
}

function exactPrivateThreadMember(
  member: DiscordThreadMember,
  threadId: string,
  botId: string,
): void {
  if (
    !member
    || typeof member !== "object"
    || Array.isArray(member)
    || member.id !== threadId
    || member.user_id !== botId
    || !Number.isSafeInteger(member.flags)
    || member.flags < 0
    || !validTimestamp(member.join_timestamp)
  ) {
    throw evidenceError("Discord returned mismatched private-thread embed-message membership")
  }
}

function requiredPermissions(
  channel: DiscordChannel,
  mode: EmbedMessagePermissionMode = "write",
): DiscordPermissionName[] {
  const readPermissions: DiscordPermissionName[] = [
    "VIEW_CHANNEL",
    "READ_MESSAGE_HISTORY",
  ]
  return mode === "read"
    ? readPermissions
    : [
        ...readPermissions,
        "EMBED_LINKS",
        THREAD_CHANNEL_TYPES.has(channel.type)
          ? "SEND_MESSAGES_IN_THREADS"
          : "SEND_MESSAGES",
      ]
}

function exactPermissions(
  permission: BotChannelPermissionResult,
  channel: DiscordChannel,
  mode: EmbedMessagePermissionMode = "write",
): BotChannelPermissionResult & { confidence: "complete" } {
  if (permission.confidence !== "complete" || permission.canReadMessages !== true) {
    throw evidenceError(
      `Discord returned incomplete embed-message permission evidence: ${permission.warnings.join("; ")}`,
    )
  }
  const required = requiredPermissions(channel, mode)
  const effective = BigInt(permission.effectivePermissions)
  const missing = permission.administrator
    ? []
    : required.filter((name) => (
      (effective & DISCORD_PERMISSIONS[name]) !== DISCORD_PERMISSIONS[name]
    ))
  if (missing.length > 0) {
    throw evidenceError(
      `Discord connector bot lacks embed-message permissions: ${missing.join(", ")}`,
    )
  }
  return permission as BotChannelPermissionResult & { confidence: "complete" }
}

function exactReply(
  message: DiscordMessage,
  channelId: string,
  guildId: string,
  messageId: string,
): DiscordMessage {
  if (
    !message
    || typeof message !== "object"
    || Array.isArray(message)
    || message.id !== messageId
    || message.channel_id !== channelId
    || (message.guild_id !== undefined && message.guild_id !== guildId)
    || !positiveSnowflake(message.id)
    || !positiveSnowflake(message.author?.id)
    || !validTimestamp(message.timestamp)
    || !REPLY_MESSAGE_TYPES.has(message.type)
  ) {
    throw evidenceError("Discord returned invalid embed-message reply evidence")
  }
  return message
}

function exactParsedUserMentionIds(message: DiscordMessage): string[] {
  if (
    message.mention_everyone !== false
    || !Array.isArray(message.mention_roles)
    || message.mention_roles.length !== 0
    || !Array.isArray(message.mentions)
    || message.mentions.length > DISCORD_LIMITS.allowedMentionUsers
  ) {
    throw evidenceError("Discord embed message has unsafe parsed mention state")
  }
  const ids = message.mentions.map((mention) => {
    if (
      !mention
      || typeof mention !== "object"
      || Array.isArray(mention)
      || !positiveSnowflake(mention.id)
    ) {
      throw evidenceError("Discord embed message has invalid parsed user mentions")
    }
    return mention.id
  })
  if (new Set(ids).size !== ids.length) {
    throw evidenceError("Discord embed message has duplicate parsed user mentions")
  }
  return ids.sort()
}

function expectedCreateParsedUserMentionIds(
  request: NormalizedReviewedGuildEmbedMessageRequest,
  reply: DiscordMessage | null,
): string[] {
  return [...new Set([
    ...request.notifyUserIds,
    ...(request.notifyReplyAuthor && reply ? [reply.author.id] : []),
  ])].sort()
}

function permissionEvidence(
  permission: BotChannelPermissionResult & { confidence: "complete" },
  channel: DiscordChannel,
): EmbedMessagePermissionEvidence {
  return {
    administrator: permission.administrator,
    appliedRoleIds: permission.appliedRoleIds,
    canReadMessages: true,
    confidence: "complete",
    effectivePermissionNames: permission.effectivePermissionNames,
    effectivePermissions: permission.effectivePermissions,
    permissionSourceChannelId: permission.permissionSourceChannelId,
    privateThreadAccess: permission.privateThreadAccess,
    requiredPermissionNames: requiredPermissions(channel),
  }
}

function privacyProjection(): EmbedMessagePrivacyProjection {
  return {
    durableRecords: "content-free",
    omittedFields: PRIVACY_OMITTED_FIELDS,
    planPersistence: "none",
    rawPayloads: "omitted",
  }
}
const RICH_RUNTIME_LIMITS = Object.freeze({keyBytes:32,prototypeDepth:16})
const NATIVE_DATE = Date
const DATE_ISO = NATIVE_DATE.prototype.toISOString
const DATE_PARSE = NATIVE_DATE.parse
const DATE_TIME = NATIVE_DATE.prototype.getTime
function assertDateIntrinsics(): void {
  if (own(globalThis, "Date") !== NATIVE_DATE || own(NATIVE_DATE, "parse") !== DATE_PARSE
    || own(NATIVE_DATE.prototype, "toISOString") !== DATE_ISO || own(NATIVE_DATE.prototype, "getTime") !== DATE_TIME) throw fail()
}
const RICH_CLAIM = /^claim_[a-f0-9]{32}$/
const RICH_BYTES_PROTOTYPE = Object.getPrototypeOf(Uint8Array.prototype) as object
const RICH_BYTE_LENGTH = Object.getOwnPropertyDescriptor(RICH_BYTES_PROTOTYPE,"byteLength")!.get!
const RICH_BUFFER = Object.getOwnPropertyDescriptor(RICH_BYTES_PROTOTYPE,"buffer")!.get!
const RICH_SET = Uint8Array.prototype.set
function richKey(value:Uint8Array):Uint8Array {
  try {
    if (richTypes.isProxy(value) || !richTypes.isUint8Array(value) || ![Uint8Array.prototype,Buffer.prototype].includes(Object.getPrototypeOf(value)) || RICH_BYTE_LENGTH.call(value) !== RICH_RUNTIME_LIMITS.keyBytes || richTypes.isSharedArrayBuffer(RICH_BUFFER.call(value))) throw fail()
    const result = new Uint8Array(RICH_RUNTIME_LIMITS.keyBytes); RICH_SET.call(result,value); return result
  } catch { throw fail() }
}
function richOwn(value:object,key:string):unknown { const descriptor=Object.getOwnPropertyDescriptor(value,key);return descriptor && Object.hasOwn(descriptor,"value") ? descriptor.value as unknown : undefined }
function richMetadata(error:unknown):{status:number|null;code:number|null;kind:string} {
  if (!error || typeof error !== "object" || richTypes.isProxy(error)) return {status:null,code:null,kind:"Error"}
  const prototype=Object.getPrototypeOf(error),status=richOwn(error,"status"),code=richOwn(error,"code")
  if (prototype === DiscordApiError.prototype && typeof status === "number" && Number.isSafeInteger(status) && status>=100 && status<=599) return {status,code:typeof code === "number" && Number.isSafeInteger(code) && code>=0 ? code : null,kind:"DiscordApiError"}
  return {status:null,code:null,kind:prototype === PolicyError.prototype ? "PolicyError" : prototype === InteractionRateLimitError.prototype ? "InteractionRateLimitError" : prototype === EmbedMessageEvidenceError.prototype ? "EmbedMessageEvidenceError" : "Error"}
}
function richErrorCode(error:unknown):string { const value=richMetadata(error);return value.status === null ? value.kind : `DiscordApiError.${value.status}.${value.code ?? "unknown"}` }
function richBoundary(error:unknown):Error {
  const value=richMetadata(error)
  if (value.status !== null) return new DiscordApiError(Object.assign(Object.create(null) as {status:number;method:string;route:string;message:string;code?:number},{status:value.status,method:"POST",route:"/channels/{channel.id}/messages",message:"Discord rich embed request failed",...(value.code === null ? {} : {code:value.code})}))
  if (value.kind === "PolicyError") return new PolicyError("Rich embed publication policy is denied or unavailable")
  if (value.kind === "InteractionRateLimitError" && error && typeof error === "object") { const retry=richOwn(error,"retryAfterMs");if(typeof retry === "number" && Number.isSafeInteger(retry) && retry>=0)return new InteractionRateLimitError(retry) }
  if (error && typeof error === "object" && !richTypes.isProxy(error)) {
    const prototype=Object.getPrototypeOf(error),claim=richOwn(error,"claimId")
    if (typeof claim === "string" && RICH_CLAIM.test(claim)) {
      if (prototype === WriteCoordinationConflictError.prototype) return new WriteCoordinationConflictError(claim)
      if (prototype === WriteCoordinationQuarantinedError.prototype) return new WriteCoordinationQuarantinedError(claim)
    }
  }
  return fail()
}
function richRestore(saved:RichSavedFailure):Error {
  return Object.freeze(saved.kind === "execution" ? new EmbedMessageExecutionError("Rich embed publication did not complete with a verified outcome",captureGuildRichEmbedValue(saved.value)) : saved.kind === "plan" ? new EmbedMessagePlanChangedError(saved.expected!,saved.actual!) : new EmbedMessageOperationConflictError({status:"existing-or-unowned-operation"}))
}
function richPort<T extends (...args:never[])=>unknown>(object:unknown,name:string,capture:boolean):T {
  if (!object || typeof object !== "object" || richTypes.isProxy(object)) throw fail()
  let current:object|null=object,descriptor:PropertyDescriptor|undefined
  for(let depth=0;current && current!==Object.prototype && depth<RICH_RUNTIME_LIMITS.prototypeDepth;depth++) {if(richTypes.isProxy(current))throw fail();descriptor=Object.getOwnPropertyDescriptor(current,name);if(descriptor)break;current=Object.getPrototypeOf(current) as object|null}
  if (!descriptor || !Object.hasOwn(descriptor,"value") || typeof descriptor.value !== "function" || richTypes.isProxy(descriptor.value)) throw fail()
  const method=descriptor.value as (...args:unknown[])=>unknown,apply=Reflect.apply
  return ((...args:unknown[])=>{
    if (!capture) return apply(method,object,args)
    return (async()=>{try {const value=await apply(method,object,args);return value === undefined ? undefined : captureGuildRichEmbedValue(value)} catch(error) {throw richBoundary(error)}})()
  }) as unknown as T
}

function content(value:unknown):string {
  if(typeof value!=="string" || value.length>DISCORD_LIMITS.messageContentCharacters || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value) || /https?:\/\//iu.test(value) || /<@&|@everyone|@here/iu.test(value))throw fail()
  try{encodeURIComponent(value)}catch{throw fail()}
  return value
}
function own(value:object,key:string):unknown {return Object.getOwnPropertyDescriptor(value,key)?.value as unknown}
function selectedDelivery(request:NormalizedReviewedGuildEmbedMessageRequest):"ordinary"|"silent" {return Object.hasOwn(request,"delivery")?"silent":"ordinary"}
export function normalizeGuildRichEmbedMessageRequest(value: GuildRichEmbedMessageRequest): NormalizedGuildRichEmbedMessageRequest
export function normalizeGuildRichEmbedMessageRequest(value: GuildRuntimeEmbedMessageRequest): NormalizedGuildRuntimeEmbedMessageRequest
export function normalizeGuildRichEmbedMessageRequest(value: ReviewedGuildEmbedMessageRequest): NormalizedReviewedGuildEmbedMessageRequest
export function normalizeGuildRichEmbedMessageRequest(value: ReviewedGuildEmbedMessageRequest): NormalizedReviewedGuildEmbedMessageRequest {
  if(!hasGuildRichEmbedSelection(value))throw fail()
  const raw=captureGuildRichEmbedValue(value) as unknown as Record<string,unknown>
  if((raw.embedFormat!=="rich" && raw.embedFormat!=="timed-rich") || raw.action!=="create"&&raw.action!=="edit")throw fail()
  const allowed=raw.action==="create"?["embedFormat","action","channelId","content","embeds","notifyUserIds","operationKey","delivery","notifyReplyAuthor","replyToMessageId"]:["embedFormat","action","channelId","messageId","content","embeds","notifyUserIds","operationKey"]
  if(Object.keys(raw).some(key=>!allowed.includes(key)))throw fail()
  const channelId=canonicalGuildRichEmbedId(raw.channelId),messageId=raw.action==="edit"?canonicalGuildRichEmbedId(raw.messageId):null
  const caption=Object.hasOwn(raw,"content")?content(raw.content):null
  const notifyUserIds=Object.hasOwn(raw,"notifyUserIds")?raw.notifyUserIds:[]
  if(!Array.isArray(notifyUserIds)||notifyUserIds.length>DISCORD_LIMITS.allowedMentionUsers)throw fail()
  const users=notifyUserIds.map(canonicalGuildRichEmbedId);if(new Set(users).size!==users.length)throw fail();users.sort()
  if(Object.hasOwn(raw,"delivery")&&raw.delivery!=="silent" || Object.hasOwn(raw,"notifyReplyAuthor")&&typeof raw.notifyReplyAuthor!=="boolean")throw fail()
  const replyToMessageId=Object.hasOwn(raw,"replyToMessageId")?canonicalGuildRichEmbedId(raw.replyToMessageId):null,notifyReplyAuthor=raw.notifyReplyAuthor===true
  if(notifyReplyAuthor&&replyToMessageId===null)throw fail()
  const action = raw.action
  function selected<F extends "rich" | "timed-rich", L>(embedFormat: F, layout: L) {
    return captureGuildRichEmbedValue({
      embedFormat, action, channelId, messageId, content: caption,
      contentMode: action === "edit" && !Object.hasOwn(raw, "content") ? "preserve" : "replace",
      layout, notifyReplyAuthor, notifyUserIds: users, replyToMessageId, operationKeyHash: operationKeyHash(raw.operationKey as string),
      ...(Object.hasOwn(raw, "delivery") ? { delivery: "silent" as const } : {}),
    } as const)
  }
  return raw.embedFormat === "timed-rich"
    ? selected(raw.embedFormat, normalizeGuildRuntimeEmbedLayout(raw.embeds))
    : selected(raw.embedFormat, normalizeGuildRichEmbedLayout(raw.embeds))
}
function requestedReview(request: NormalizedReviewedGuildEmbedMessageRequest) {
  return request.embedFormat === "timed-rich" ? reviewGuildRuntimeEmbedLayout(request.layout) : reviewGuildRichEmbedLayout(request.layout)
}
function urls(layout:NormalizedGuildRichEmbedLayout|null):string[]{return layout?reviewGuildRichEmbedLayout(layout).destinations.map(row=>row.url):[]}
function captionFor(request:NormalizedReviewedGuildEmbedMessageRequest,current:MessageState|null):string {if(request.contentMode==="preserve"){if(!current)throw fail();return current.caption}return request.content??""}
function requestDigest(key:Uint8Array,applicationId:string,botId:string,request:NormalizedGuildRichEmbedMessageRequest,caption:string):string{return reviewedPlanDigest(key,{domain:"guildcontrol-guild-rich-embed-request.v1",applicationId,botId,request,effect:{caption,layout:request.layout,replyToMessageId:request.replyToMessageId}})}
function nonce(request:NormalizedReviewedGuildEmbedMessageRequest):string{return createHash("sha256").update(request.embedFormat==="timed-rich"?RUNTIME_DOMAIN.nonce+"\0":"guildcontrol-guild-rich-embed-nonce.v1\0").update(request.channelId).update("\0").update(request.operationKeyHash).update("\0").update(selectedDelivery(request)).digest("base64url").slice(0,DISCORD_LIMITS.messageNonceCharacters)}
function concreteEffect(request: NormalizedReviewedGuildEmbedMessageRequest, layout: NormalizedGuildRichEmbedLayout, caption: string, guildId: string) {
  const common = {
    allowedMentions: discordAllowedMentions(request.notifyUserIds, request.notifyReplyAuthor),
    content: caption,
    embeds: compileNormalizedGuildRichEmbedLayout(layout),
  }
  const input = request.action === "create"
    ? { action: "create", body: {
      ...common, nonce: nonce(request), delivery: selectedDelivery(request),
      ...(request.replyToMessageId ? { reply: { guildId, messageId: request.replyToMessageId } } : {}),
    } satisfies CreateGuildRichEmbedMessageInput } as const
    : { action: "edit", body: common satisfies EditGuildRichEmbedMessageInput } as const
  const create = input.action === "create" ? input.body : null
  const reply = create && Object.hasOwn(create, "reply") ? create.reply : null
  const wire = {
    allowed_mentions: common.allowedMentions, content: common.content, embeds: common.embeds,
    flags: create?.delivery === "silent" ? DISCORD_MESSAGE_FLAGS.suppressNotifications : 0,
    ...(create ? { enforce_nonce: true, nonce: create.nonce, tts: false } : {}),
    ...(reply ? { message_reference: {
      channel_id: request.channelId, fail_if_not_exists: true, guild_id: reply.guildId,
      message_id: reply.messageId, type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
    } } : {}),
  }
  if (Buffer.byteLength(JSON.stringify(wire)) > GUILD_RICH_EMBED_LIMITS.requestBytes) throw fail()
  return captureGuildRichEmbedValue({ layout, wire, input })
}
function runtimeEffectDigest(key: Uint8Array, request: NormalizedGuildRuntimeEmbedMessageRequest, state: State, effect: ReturnType<typeof concreteEffect>): string {
  return reviewedPlanDigest(key, {
    domain: RUNTIME_DOMAIN.request, applicationId: state.identity.applicationId, botId: state.identity.botId,
    guildId: state.guild.id, request, wire: effect.wire, layout: effect.layout, delivery: selectedDelivery(request),
    audience: { authorization: state.notificationAuthorization, parsedUserMentionIds: expectedCreateParsedUserMentionIds(request, state.reply) },
    reply: state.reply ? { messageId: state.reply.id, authorId: state.reply.author.id, type: state.reply.type } : null,
  })
}
function parsed(raw:DiscordMessage):string[]{return exactParsedUserMentionIds(raw).map(canonicalGuildRichEmbedId)}
function projectMessage(raw:DiscordMessage,botId:string,channelId:string,guildId:string,messageId:string,flags:number,before:boolean):MessageState {
  for(const key of ["id","channel_id","author","type","timestamp","edited_timestamp","content","embeds","attachments","components","flags","tts","pinned","mentions","mention_roles","mention_everyone"])if(!Object.hasOwn(raw,key))throw fail()
  if(canonicalGuildRichEmbedId(raw.id)!==messageId||raw.channel_id!==channelId||raw.guild_id!==undefined&&raw.guild_id!==guildId||raw.author?.id!==botId||raw.author.bot!==true||raw.type!==(before?0:raw.message_reference?19:0)||raw.flags!==flags||raw.tts!==false||raw.pinned!==false||!validTimestamp(raw.timestamp)||!(raw.edited_timestamp===null||validTimestamp(raw.edited_timestamp)))throw fail()
  for(const key of ["webhook_id","application_id","interaction","interaction_metadata","activity","call","poll","role_subscription_data","resolved"])if(Object.hasOwn(raw,key))throw fail()
  for(const key of ["attachments","components","sticker_items","stickers","message_snapshots"]) {const row=own(raw,key);if(row!==undefined&&(!Array.isArray(row)||row.length))throw fail()}
  if(before&&Object.hasOwn(raw,"message_reference"))throw fail()
  if(!Array.isArray(raw.embeds))throw fail()
  const caption=content(raw.content),snapshot=raw.embeds.length?snapshotGuildRichEmbedResponse(raw.embeds):null,layout=snapshot?guildRichEmbedResponseView(snapshot).layout:null
  return {raw,caption,snapshot,layout,mentions:parsed(raw)}
}
function matchMessage(observed:MessageState,request:NormalizedReviewedGuildEmbedMessageRequest,caption:string,reply:DiscordMessage|null,effective:NormalizedGuildRichEmbedLayout):void {
  if(observed.caption!==caption||!observed.snapshot)throw fail()
  if (request.embedFormat === "timed-rich"
    ? !matchGuildRuntimeEmbedResponse(request.layout, effective, observed.snapshot)
    : !matchGuildRichEmbedResponse(effective, observed.snapshot)) throw fail()
  if(request.action==="create"&&(observed.raw.edited_timestamp!==null||Object.hasOwn(observed.raw,"nonce")&&observed.raw.nonce!==nonce(request)))throw fail()
  const expected=expectedCreateParsedUserMentionIds(request,reply)
  if(!isDeepStrictEqual(observed.mentions,expected))throw fail()
  const reference=observed.raw.message_reference
  if(request.replyToMessageId===null){if(reference!==undefined||observed.raw.type!==0)throw fail()}
  else if(!reference||reference.message_id!==request.replyToMessageId||reference.channel_id!==undefined&&reference.channel_id!==request.channelId||reference.guild_id!==undefined&&reference.guild_id!==observed.raw.guild_id||reference.type!==undefined&&reference.type!==DISCORD_MESSAGE_REFERENCE_TYPES.default||observed.raw.type!==19)throw fail()
}
function record(plan:ReviewedGuildEmbedMessagePlan,request:NormalizedReviewedGuildEmbedMessageRequest,digest:string,activityId:string,status:OperationReceipt["status"],timestamp:string,messageId:string|null=null,error:string|null=null):OperationReceipt{return {kind:"embed-message",schemaVersion:2,activityId,guildId:plan.channel.guildId,operationKeyHash:request.operationKeyHash,planDigest:plan.digest,requestDigest:digest,resourceId:status==="failed"?null:messageId,status,timestamp,error,verification:status==="completed"?"match":null}}
function entry(plan:ReviewedGuildEmbedMessagePlan,request:NormalizedReviewedGuildEmbedMessageRequest,receipt:OperationReceipt):EmbedMessageActivity{return {kind:request.action==="create"?"embed-message-create":"embed-message-edit",schemaVersion:SCHEMA_VERSION,id:receipt.activityId,guildId:plan.channel.guildId,channelId:request.channelId,messageId:receipt.resourceId,operationKeyHash:request.operationKeyHash,planDigest:plan.digest,replyToMessageId:request.replyToMessageId,status:receipt.status as EmbedMessageActivityStatus,timestamp:receipt.timestamp,error:receipt.error,verification:receipt.verification==="match"?"match":null}}
function checkedReceipt(value:unknown):OperationReceipt & {requestDigest:string} {
  const raw=captureGuildRichEmbedValue(value) as OperationReceipt
  if(!raw||raw.kind!=="embed-message"||raw.schemaVersion!==2||!REVIEWED_PLAN_DIGEST_PATTERN.test(raw.requestDigest)||!REVIEWED_PLAN_DIGEST_PATTERN.test(raw.planDigest)||!/^sha256:[a-f0-9]{64}$/.test(raw.operationKeyHash)||!validTimestamp(raw.timestamp)||!positiveSnowflake(raw.guildId)||raw.resourceId!==null&&!positiveSnowflake(raw.resourceId)||!["pending","failed","uncertain","completed"].includes(raw.status))throw fail()
  return raw as OperationReceipt & {requestDigest:string}
}
export class GuildRichEmbedMessageService {
  readonly #options:Pick<GuildRichEmbedMessageServiceOptions,"activityStore"|"client"|"operationStore"|"policy"|"limiter"|"writeCoordinator">
  readonly #identity:Readonly<{applicationId:string;botId:string}>
  readonly #key:Uint8Array
  readonly #planKey:Uint8Array
  readonly #clock:()=>Date
  readonly #random:()=>string
  constructor(options:GuildRichEmbedMessageServiceOptions){
    if(!options||richTypes.isProxy(options)||![Object.prototype,null].includes(Object.getPrototypeOf(options)))throw fail()
    for(const key of ["activityStore","client","operationStore","policy","limiter","identity","writeCoordinator","verificationKey","planKey","clock","randomId"]){const desc=Object.getOwnPropertyDescriptor(options,key);if(desc&&(!Object.hasOwn(desc,"value")||!desc.enumerable)||!desc&&key in options)throw fail()}
    const identity=captureGuildRichEmbedValue(options.identity);if(!identity||Object.keys(identity).sort().join("\0")!=="applicationId\0botId")throw fail()
    this.#identity=Object.freeze({applicationId:canonicalGuildRichEmbedId(identity.applicationId),botId:canonicalGuildRichEmbedId(identity.botId)})
    for (const callback of [options.clock, options.randomId]) {
      if (callback !== undefined && (typeof callback !== "function" || richTypes.isProxy(callback))) throw fail()
    }
    this.#options=Object.freeze({activityStore:options.activityStore,client:options.client,operationStore:options.operationStore,policy:options.policy,limiter:options.limiter,writeCoordinator:options.writeCoordinator});this.#key=richKey(options.verificationKey);this.#planKey=richKey(options.planKey??createReviewedPlanKey());this.#clock=options.clock??(()=>new Date());this.#random=options.randomId??randomUUID
  }
  #date(): Date {
    assertDateIntrinsics()
    const date = this.#clock()
    assertDateIntrinsics()
    if (!date || richTypes.isProxy(date) || !richTypes.isDate(date) || Object.getPrototypeOf(date) !== NATIVE_DATE.prototype || Reflect.ownKeys(date).length) throw fail()
    return date
  }
  #time(): string { try { return DATE_ISO.call(this.#date()) } catch { throw fail() } }
  #context(applicationId:string,botId:string,request:NormalizedReviewedGuildEmbedMessageRequest,options:RequestOptions,write:boolean):Context {
    if(canonicalGuildRichEmbedId(applicationId)!==this.#identity.applicationId||canonicalGuildRichEmbedId(botId)!==this.#identity.botId)throw fail()
    const captured=captureGuildRichEmbedRequestOptions(options),client=Object.create(null) as Record<string,unknown>,policy=Object.create(null) as Record<string,unknown>,store=Object.create(null) as Record<string,unknown>
    for(const name of ["getCurrentApplication","getCurrentUser","getChannel","getGuild","getGuildMember","getGuildRoles","getThreadMember","getGuildRichEmbedMessage",...(write?[request.action==="create"?"createGuildRichEmbedMessage":"editGuildRichEmbedMessage"]:[])])client[name]=richPort(this.#options.client,name,true)
    for(const name of ["assertChannelEmbedMessageAllowed","assertChannelReadable","assertNotificationUsers","notificationAuthorization","assertGuildRichEmbedOrigins","describe"])policy[name]=richPort(this.#options.policy,name,false)
    for(const name of write?["get","reserve","finish"]:["get"])store[name]=richPort(this.#options.operationStore,name,true)
    return {client:client as unknown as GuildRichEmbedMessageServiceClient,policy:policy as unknown as ScopePolicy,store:store as unknown as OperationStore,options:captured,admitted:new WeakMap(),...(write?{coordinate:richPort(this.#options.writeCoordinator,"run",false),append:richPort(this.#options.activityStore,"append",false),limit:richPort(this.#options.limiter,"reserve",false)}:{})}
  }
  async #boundary<T>(ctx:Context,operation:()=>Promise<T>):Promise<T>{try{return await operation()}catch(error){if(error&&typeof error==="object"&&!richTypes.isProxy(error)){const saved=ctx.admitted.get(error);if(saved)throw richRestore(saved)}throw richBoundary(error)}}
  #admit<T extends Error>(ctx:Context,error:T):T {const proto=Object.getPrototypeOf(error);if(proto===EmbedMessageExecutionError.prototype)ctx.admitted.set(error,{kind:"execution",value:captureGuildRichEmbedValue((error as unknown as EmbedMessageExecutionError).result)});else if(proto===EmbedMessagePlanChangedError.prototype){const item=error as unknown as EmbedMessagePlanChangedError;ctx.admitted.set(error,{kind:"plan",expected:item.expectedDigest,actual:item.actualDigest})}else ctx.admitted.set(error,{kind:"conflict"});return error}
  #conflict(ctx:Context):Error{return this.#admit(ctx,new EmbedMessageOperationConflictError({status:"existing-or-unowned-operation"}))}
  #local(ctx:Context,request:NormalizedReviewedGuildEmbedMessageRequest,state:State):void {
    if(ctx.policy.assertChannelEmbedMessageAllowed(state.channel)!==state.guild.id||ctx.policy.assertChannelReadable(state.channel)!==state.guild.id)throw fail()
    if(state.parent&&ctx.policy.assertChannelReadable(state.parent)!==state.guild.id)throw fail()
    ctx.policy.assertGuildRichEmbedOrigins([...requestedReview(request).destinations.map(row=>row.url),...urls(state.current?.layout??null)])
    if(!isDeepStrictEqual(captureGuildRichEmbedValue(richOwn(ctx.policy.describe(),"embedMessageOrigins")),state.identity.origins))throw fail()
    ctx.policy.assertNotificationUsers([...request.notifyUserIds,...(state.reply&&request.notifyReplyAuthor?[state.reply.author.id]:[])])
    const visible=discordMentionedUserIds(captionFor(request,state.current))
    if(request.notifyUserIds.some(id=>!visible.includes(id)))throw fail()
  }
  async #state(ctx:Context,request:NormalizedReviewedGuildEmbedMessageRequest,read=false):Promise<State>{
    captureGuildRichEmbedRequestOptions(ctx.options)
    const app=await ctx.client.getCurrentApplication(ctx.options),user=await ctx.client.getCurrentUser(ctx.options)
    if(app.id!==this.#identity.applicationId||!Object.hasOwn(app,"bot")||app.bot?.id!==this.#identity.botId||app.bot.bot!==true||user.id!==this.#identity.botId||user.bot!==true||user.system!==undefined&&user.system!==false||projectApplicationPrivilegedIntents(app).messageContent!=="enabled")throw fail()
    const channel=exactChannel(await ctx.client.getChannel(request.channelId,ctx.options),request.channelId,"rich target"),guildId=ctx.policy.assertChannelEmbedMessageAllowed(channel)
    let parent:DiscordChannel|null=null
    if(THREAD_CHANNEL_TYPES.has(channel.type)){parent=exactParent(await ctx.client.getChannel(channel.parent_id!,ctx.options),channel,guildId);if(ctx.policy.assertChannelReadable(parent)!==guildId)throw fail();if(channel.type===DISCORD_CHANNEL_TYPES.privateThread)exactPrivateThreadMember(await ctx.client.getThreadMember(channel.id,this.#identity.botId,ctx.options),channel.id,this.#identity.botId)}
    const [guildRaw,memberRaw,rolesRaw,replyRaw,currentRaw]=await Promise.all([ctx.client.getGuild(guildId,ctx.options),ctx.client.getGuildMember(guildId,this.#identity.botId,ctx.options),ctx.client.getGuildRoles(guildId,ctx.options),request.replyToMessageId?ctx.client.getGuildRichEmbedMessage(channel.id,request.replyToMessageId,ctx.options):Promise.resolve(null),request.action==="edit"?ctx.client.getGuildRichEmbedMessage(channel.id,request.messageId!,ctx.options):Promise.resolve(null)])
    const guild=exactGuild(guildRaw,guildId),botMember=exactBotMember(memberRaw,this.#identity.botId),roles=exactRoles(rolesRaw,guildId),permission=exactPermissions(evaluateBotChannelPermissions({botId:this.#identity.botId,channel,guildId,member:botMember,permissionChannel:parent??channel,roles}),channel,read?"read":"write")
    const reply=replyRaw?exactReply(replyRaw,channel.id,guildId,request.replyToMessageId!):null,current=currentRaw?projectMessage(currentRaw,this.#identity.botId,channel.id,guildId,request.messageId!,0,true):null
    const state={channel,parent,guild,botMember,roles,permission,reply,current,notificationAuthorization:discordReviewedNotificationAuthorization(request.notifyUserIds,ctx.policy,reply&&request.notifyReplyAuthor?reply.author.id:undefined),identity:{applicationId:app.id,botId:user.id,flags:app.flags??null,flagsNew:app.flags_new??null,origins:captureGuildRichEmbedValue(richOwn(ctx.policy.describe(),"embedMessageOrigins")) as readonly string[]}}
    this.#local(ctx,request,state);captureGuildRichEmbedRequestOptions(ctx.options);return state
  }
  async #build(ctx:Context,request:NormalizedReviewedGuildEmbedMessageRequest):Promise<{plan:ReviewedGuildEmbedMessagePlan;state:State;caption:string}> {
    const state=await this.#state(ctx,request),caption=captionFor(request,state.current)
    const requested = requestedReview(request)
    if (request.embedFormat === "rich") concreteEffect(request, request.layout, caption, state.guild.id)
    const writeRequired=request.embedFormat==="timed-rich"||request.action==="create"||!state.current?.layout||!guildRichEmbedLayoutsEqual(request.layout,state.current.layout)||state.current.caption!==caption||state.current.mentions.length!==0||request.notifyUserIds.length!==0
    const warnings=[...requested.warnings,"Remote embed destinations are disclosed for review and are not fetched locally.","Discord may enrich embed metadata independently in the mutation response and readback.",...(selectedDelivery(request)==="silent"?["Silent delivery suppresses notifications; it does not promise delivery or authorize additional mentions."]:[])]
    const permission=permissionEvidence(state.permission,state.channel),privacy=privacyProjection()
    const digest=reviewedPlanDigest(this.#planKey,{domain:request.embedFormat==="timed-rich"?RUNTIME_DOMAIN.plan:"guildcontrol-guild-rich-embed-plan.v1",request,state:{...state,current:state.current?{raw:state.current.raw,witness:state.current.snapshot?guildRichEmbedResponseWitness(state.current.snapshot):null}:null},caption,permission,privacy,warnings,writeRequired})
    const current=state.current?{flags:state.current.raw.flags!,messageId:state.current.raw.id,parsedUserMentionIds:state.current.mentions,pinned:false,presentation:state.current.layout?reviewGuildRichEmbedPresentation(state.current.layout,state.current.caption).presentation:{content:state.current.caption||null,embeds:[]},preview:state.current.layout?reviewGuildRichEmbedPresentation(state.current.layout,state.current.caption).preview:`Content: ${JSON.stringify(state.current.caption)}\n`,timestamp:state.current.raw.timestamp!}:null
    const common={...(selectedDelivery(request)==="silent"?{delivery:"silent" as const}:{}),action:request.action,applicationId:this.#identity.applicationId,botId:this.#identity.botId,channel:{guildId:state.guild.id,id:state.channel.id,parentId:state.channel.parent_id??null,type:state.channel.type},createdAt:this.#time(),current,digest,guild:{id:state.guild.id,name:state.guild.name},messageContentIntent:"enabled" as const,notificationAuthorization:state.notificationAuthorization,notificationUserIds:[...request.notifyUserIds],notifyReplyAuthor:request.notifyReplyAuthor,operationKeyHash:request.operationKeyHash,permission,privacy,reply:state.reply?{authorId:state.reply.author.id,messageId:state.reply.id,type:state.reply.type!}:null,schemaVersion:SCHEMA_VERSION}
    const target = { messageId: request.messageId, suppressedUserMentionIds: discordMentionedUserIds(caption+"\n"+requested.text).filter(id=>!request.notifyUserIds.includes(id)) }
    let plan: ReviewedGuildEmbedMessagePlan
    if (request.embedFormat === "timed-rich") {
      const review = reviewGuildRuntimeEmbedPresentation(request.layout, caption)
      plan = { embedFormat: request.embedFormat, ...common, status: "planned", target: { ...review, presentation: { ...review.presentation, embeds: [...review.presentation.embeds] }, ...target }, warnings, writeRequired: true }
    } else {
      plan = { embedFormat: request.embedFormat, ...common, status: writeRequired ? "planned" : "already-current", target: { ...reviewGuildRichEmbedPresentation(request.layout, caption), ...target }, warnings, writeRequired }
    }
    return {plan:captureGuildRichEmbedValue(plan),state,caption}
  }
  plan(applicationId: string, botId: string, request: GuildRichEmbedMessageRequest, options?: RequestOptions): Promise<GuildRichEmbedMessagePlan>
  plan(applicationId: string, botId: string, request: GuildRuntimeEmbedMessageRequest, options?: RequestOptions): Promise<GuildRuntimeEmbedMessagePlan>
  plan(applicationId: string, botId: string, request: ReviewedGuildEmbedMessageRequest, options?: RequestOptions): Promise<ReviewedGuildEmbedMessagePlan>
  plan(applicationId:string,botId:string,request:ReviewedGuildEmbedMessageRequest,options:RequestOptions={}):Promise<ReviewedGuildEmbedMessagePlan>{
    const normalized=normalizeGuildRichEmbedMessageRequest(request),ctx=this.#context(applicationId,botId,normalized,options,false)
    return this.#boundary(ctx,async()=>{if(await ctx.store.get("embed-message",normalized.operationKeyHash)!==undefined)throw this.#conflict(ctx);return (await this.#build(ctx,normalized)).plan})
  }
  execute(applicationId:string,botId:string,request:ReviewedGuildEmbedMessageRequest,expectedDigest:string,options:RequestOptions={}):Promise<EmbedMessageResult>{
    if(typeof expectedDigest!=="string"||!REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest))throw fail()
    const normalized=normalizeGuildRichEmbedMessageRequest(request),ctx=this.#context(applicationId,botId,normalized,options,true)
    return this.#boundary(ctx,async()=>{
      if(await ctx.store.get("embed-message",normalized.operationKeyHash)!==undefined)throw this.#conflict(ctx)
      const built=await this.#build(ctx,normalized),{plan,caption}=built
      if(plan.digest!==expectedDigest)throw this.#admit(ctx,new EmbedMessagePlanChangedError(expectedDigest,plan.digest))
      const base={action:normalized.action,channelId:normalized.channelId,guildId:plan.channel.guildId,operationKeyHash:normalized.operationKeyHash,planDigest:plan.digest,schemaVersion:SCHEMA_VERSION}
      if(!plan.writeRequired)return {...base,activityId:null,messageId:normalized.messageId!,status:"already-current",responseMatched:true,readbackMatched:true,url:discordMessageUrl(plan.channel.guildId,normalized.channelId,normalized.messageId!)}
      return ctx.coordinate!({kind:"embed-message",operationKeyHash:normalized.operationKeyHash,planDigest:plan.digest,targets:[writeResourceTarget(normalized.action==="create"?"channel":"message",normalized.action==="create"?normalized.channelId:normalized.messageId!)]},async()=>{
        if(await ctx.store.get("embed-message",normalized.operationKeyHash)!==undefined)throw this.#conflict(ctx)
        ctx.limit!(normalized.channelId)
        const activityId=this.#random();if(typeof activityId!=="string"||!/^[A-Za-z0-9._:-]{1,128}$/.test(activityId))throw fail()
        const layout = normalized.embedFormat === "timed-rich" ? resolveGuildRuntimeEmbedLayout(normalized.layout, this.#date()) : normalized.layout
        const effect = concreteEffect(normalized, layout, caption, plan.channel.guildId)
        const digest = normalized.embedFormat === "timed-rich" ? runtimeEffectDigest(this.#key, normalized, built.state, effect)
          : requestDigest(this.#key, applicationId, botId, normalized, caption)
        const pending=captureGuildRichEmbedValue(record(plan,normalized,digest,activityId,"pending",this.#time()))
        const reserved=await ctx.store.reserve(pending)
        if(!reserved||reserved.created!==true||!isDeepStrictEqual(reserved.receipt,pending))throw this.#conflict(ctx)
        let completedAt: string | null = null
        let dispatched=false,returned=false,ownershipLost=false,messageId:string|null=normalized.messageId,responseMatched:true|null=null,readbackMatched:true|null=null
        const assertOwned=async()=>{try{const receipt=await ctx.store.get("embed-message",normalized.operationKeyHash);if(!isDeepStrictEqual(receipt,pending))throw this.#conflict(ctx);return receipt}catch(error){ownershipLost=true;throw error}}
        try{
          if (normalized.embedFormat === "timed-rich") await assertOwned()
          await ctx.append!(entry(plan,normalized,pending))
          if (normalized.embedFormat === "timed-rich") await assertOwned()
          const fresh=await this.#build(ctx,normalized)
          if(fresh.plan.digest!==expectedDigest)throw this.#admit(ctx,new EmbedMessagePlanChangedError(expectedDigest,fresh.plan.digest))
          const stage=reviewedPlanDigest(this.#planKey,{domain:normalized.embedFormat==="timed-rich"?RUNTIME_DOMAIN.stage:"guildcontrol-guild-rich-embed-stage.v1",request:normalized,pending,plan:plan.digest,state:{...fresh.state,current:fresh.state.current?.raw??null},caption:fresh.caption})
          const last=await assertOwned()
          if(stage!==reviewedPlanDigest(this.#planKey,{domain:normalized.embedFormat==="timed-rich"?RUNTIME_DOMAIN.stage:"guildcontrol-guild-rich-embed-stage.v1",request:normalized,pending:last,plan:plan.digest,state:{...fresh.state,current:fresh.state.current?.raw??null},caption:fresh.caption}))throw fail()
          this.#local(ctx,normalized,fresh.state);captureGuildRichEmbedRequestOptions(ctx.options)
          if (normalized.embedFormat === "timed-rich") assertDateIntrinsics()
          dispatched=true
          const raw = effect.input.action === "create"
            ? await ctx.client.createGuildRichEmbedMessage(normalized.channelId, effect.input.body, ctx.options)
            : await ctx.client.editGuildRichEmbedMessage(normalized.channelId, normalized.messageId!, effect.input.body, ctx.options)
          returned=true
          if(normalized.action==="create"&&Object.hasOwn(raw,"id")){try{messageId=canonicalGuildRichEmbedId(raw.id)}catch{}}
          if(!messageId)throw fail()
          const flags=selectedDelivery(normalized)==="silent"?DISCORD_MESSAGE_FLAGS.suppressNotifications:0,response=projectMessage(raw,botId,normalized.channelId,plan.channel.guildId,messageId,flags,false)
          if(normalized.action==="create"&&(!Object.hasOwn(raw,"nonce")||raw.nonce!==nonce(normalized)))throw fail()
          if(normalized.action==="edit"&&response.raw.timestamp!==fresh.state.current!.raw.timestamp)throw fail()
          matchMessage(response,normalized,caption,fresh.state.reply,effect.layout);responseMatched=true
          const readback=projectMessage(await ctx.client.getGuildRichEmbedMessage(normalized.channelId,messageId,ctx.options),botId,normalized.channelId,plan.channel.guildId,messageId,flags,false)
          matchMessage(readback,normalized,caption,fresh.state.reply,effect.layout)
          if(response.raw.timestamp!==readback.raw.timestamp||response.raw.edited_timestamp!==readback.raw.edited_timestamp||!isDeepStrictEqual(response.raw.message_reference,readback.raw.message_reference))throw fail()
          readbackMatched=true;captureGuildRichEmbedRequestOptions(ctx.options)
          // The clock is a caller callback, so ownership must be checked after the terminal time is selected
          if (normalized.embedFormat === "timed-rich") completedAt = this.#time()
          await assertOwned();captureGuildRichEmbedRequestOptions(ctx.options)
        }catch(error){
          let failureAt: string | null = null
          if (!ownershipLost && normalized.embedFormat === "timed-rich") {
            try { failureAt = this.#time() } catch { /* Preserve the pending record if the clock is unavailable */ }
          }
          if(!ownershipLost){try{await assertOwned()}catch{ownershipLost=true}}
          const metadata=richMetadata(error),definite=dispatched&&!returned&&metadata.status!==null&&metadata.status>=400&&metadata.status<500&&metadata.status!==408&&metadata.status!==429
          const status=ownershipLost?"uncertain":!dispatched||definite?"failed":"uncertain"
          if(status==="failed"&&normalized.action==="create")messageId=null
          let operationRecordError:string|null=ownershipLost?"EmbedMessageOperationConflictError":null,activityRecordError:string|null=null
          if (!ownershipLost && normalized.embedFormat === "timed-rich" && failureAt === null) operationRecordError = "EmbedMessageEvidenceError"
          else if(!ownershipLost){const terminal=record(plan,normalized,digest,activityId,status,failureAt??this.#time(),messageId,richErrorCode(error));try{await ctx.store.finish(terminal)}catch(failure){operationRecordError=richErrorCode(failure)}try{await ctx.append!(entry(plan,normalized,terminal))}catch(failure){activityRecordError=richErrorCode(failure)}}
          throw this.#admit(ctx,new EmbedMessageExecutionError("Rich embed publication did not complete with a verified outcome",captureGuildRichEmbedValue({...base,activityId,status,messageId,responseMatched,readbackMatched,operationRecordError,activityRecordError,error:richErrorCode(error)})))
        }
        const result:EmbedMessageResult={...base,activityId,messageId:messageId!,status:"completed",responseMatched:true,readbackMatched:true,url:discordMessageUrl(plan.channel.guildId,normalized.channelId,messageId!)}
        const completed=record(plan,normalized,digest,activityId,"completed",completedAt??this.#time(),messageId)
        try{await ctx.store.finish(completed)}catch(error){throw this.#admit(ctx,new EmbedMessageExecutionError("Rich embed receipt failed",captureGuildRichEmbedValue({...result,status:"completed-operation-record-failed",operationRecordError:richErrorCode(error)})))}
        try{await ctx.append!(entry(plan,normalized,completed))}catch(error){throw this.#admit(ctx,new EmbedMessageExecutionError("Rich embed activity failed",captureGuildRichEmbedValue({...result,status:"completed-audit-failed",activityRecordError:richErrorCode(error)})))}
        return result
      })
    })
  }
  verify(applicationId:string,botId:string,request:ReviewedGuildEmbedMessageRequest,options:RequestOptions={}):Promise<EmbedMessageVerificationResult>{
    const normalized=normalizeGuildRichEmbedMessageRequest(request),ctx=this.#context(applicationId,botId,normalized,options,false)
    return this.#boundary(ctx,async()=>{
      const base={action:normalized.action,channelId:normalized.channelId,operationKeyHash:normalized.operationKeyHash,schemaVersion:SCHEMA_VERSION}
      const raw=await ctx.store.get("embed-message",normalized.operationKeyHash)
      const absent:EmbedMessageVerificationResult={...base,activityId:null,guildId:null,messageId:null,planDigest:null,readbackMatched:false,reason:"operation-not-found",receiptStatus:null,requestMatched:false,status:"not-found",timestamp:null,url:null}
      if(raw===undefined)return absent
      let receipt: ReturnType<typeof checkedReceipt>
      try { receipt = checkedReceipt(raw) } catch (error) {
        if (normalized.embedFormat === "timed-rich") return { ...absent, status: "blocked", reason: "receipt-target-mismatch" }
        throw error
      }
      const proof = {activityId:receipt.activityId,guildId:receipt.guildId,messageId:receipt.resourceId,planDigest:receipt.planDigest,receiptStatus:receipt.status,timestamp:receipt.timestamp}
      const result = {...absent, ...(normalized.embedFormat === "rich" ? proof : {}), status:"blocked" as const}
      if(receipt.operationKeyHash!==normalized.operationKeyHash||normalized.messageId!==null&&receipt.resourceId!==null&&receipt.resourceId!==normalized.messageId)return {...result,reason:"receipt-target-mismatch"}
      if(normalized.embedFormat==="rich"&&normalized.contentMode!=="preserve"&&receipt.requestDigest!==requestDigest(this.#key,applicationId,botId,normalized,normalized.content??""))return {...result,reason:"request-mismatch"}
      if(receipt.status!=="completed")return {...result,requestMatched:normalized.embedFormat==="rich"&&normalized.contentMode!=="preserve",reason:receipt.status==="pending"?"operation-pending":receipt.status==="failed"?"operation-failed":"operation-uncertain"}
      if(receipt.resourceId===null)return {...result,reason:"receipt-target-mismatch"}
      let state:State,observed:MessageState
      try{
        state=await this.#state(ctx,normalized,true)
        if(state.guild.id!==receipt.guildId)return {...result,reason:"receipt-target-mismatch"}
        observed=normalized.action==="edit"?state.current!:projectMessage(await ctx.client.getGuildRichEmbedMessage(normalized.channelId,receipt.resourceId,ctx.options),botId,normalized.channelId,receipt.guildId,receipt.resourceId,selectedDelivery(normalized)==="silent"?DISCORD_MESSAGE_FLAGS.suppressNotifications:0,false)
        if (normalized.embedFormat === "timed-rich") {
          this.#local(ctx, normalized, state)
          const candidate = observed.snapshot && candidateGuildRuntimeEmbedLayout(normalized.layout, observed.snapshot)
          if (!candidate) throw fail()
          const caption = captionFor(normalized, state.current)
          matchMessage(observed, normalized, caption, state.reply, candidate)
          const effect = concreteEffect(normalized, candidate, caption, state.guild.id)
          if (runtimeEffectDigest(this.#key, normalized, state, effect) !== receipt.requestDigest) return { ...result, reason: "request-mismatch" }
          if (typeof receipt.activityId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(receipt.activityId) || receipt.verification !== "match" || receipt.error !== null) throw fail()
        } else {
          if(normalized.contentMode==="preserve"&&receipt.requestDigest!==requestDigest(this.#key,applicationId,botId,normalized,observed.caption))return {...result,reason:"request-mismatch"}
          matchMessage(observed,normalized,observed.caption,state.reply,normalized.layout)
          if(normalized.contentMode!=="preserve"&&observed.caption!==(normalized.content??""))throw fail()
        }
        captureGuildRichEmbedRequestOptions(ctx.options)
      }catch(error){return {...result,status:"drifted",requestMatched:normalized.embedFormat==="rich"&&normalized.contentMode!=="preserve",reason:richMetadata(error).status===404?"message-missing":"message-state-mismatch"}}
      return {...result,...proof,status:"verified",requestMatched:true,readbackMatched:true,reason:null,url:discordMessageUrl(receipt.guildId,normalized.channelId,receipt.resourceId)}
    })
  }
}
