import { types as utilTypes } from "node:util"

import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import type { ScopePolicy } from "./policy.js"
import type { RequestOptions } from "./types.js"

export const GUILD_RESOURCE_READ_LIMITS = Object.freeze({
  responseBytes: 2_500_000,
  packs: 200,
  stickersPerPack: 200,
  totalStickers: 10_000,
  aggregateText: 250_000,
  nameCharacters: 256,
  previewGuildNameMinimumCharacters: 2,
  previewGuildNameCharacters: 100,
  descriptionCharacters: 4_096,
  tagsCharacters: 200,
  recordFields: 256,
  fieldNameCharacters: 256,
  nodes: 250_000,
  depth: 24,
  array: 10_000,
  integerMaximum: 2_147_483_647,
  integerMinimum: -2_147_483_648,
})

export const GUILD_WIDGET_IMAGE_STYLES = Object.freeze(["shield", "banner1", "banner2", "banner3", "banner4"] as const)
export type GuildWidgetImageStyle = typeof GUILD_WIDGET_IMAGE_STYLES[number]
export interface GuildWidgetImageUrlResult {
  application: { id: string; botId: string }
  guildId: string
  style: GuildWidgetImageStyle
  url: string
  widgetRequestMade: false
  imageFetched: false
  availability: "unverified"
  schemaVersion: number
  status: "ok"
}

export type ObservedGuildResourceField<T> = { state: "omitted" } | { state: "null" } | { state: "reported"; value: T }
export type ObservedGuildResourceMedia = { state: "omitted" | "null" | "present" }
export interface GuildResourceReadDiscriminant { state: "known" | "unknown"; code: number | null; name: string }
export interface GuildResourceReadEvidence {
  collectionComplete: true
  completeSupportedProjection: boolean
  unknownFieldCount: number
  unknownEnumValueCount: number
  missingSpecFieldCount: number
  documentationConflictCount: number
  privateFieldPresenceCount: number
  boundary: "single-response"
  defaultsApplied: false
}
export interface GuildResourceReadPrivacy {
  persistence: "none"
  rawPayloads: "omitted"
  unknownFieldValues: "omitted"
  text: "selected-transient-untrusted"
  media: "presence-only-unverified"
}
export interface GuildPreviewEmojiRead {
  id: string
  name: string
  animated: ObservedGuildResourceField<boolean>
  available: ObservedGuildResourceField<boolean>
  managed: ObservedGuildResourceField<boolean>
  requiresColons: ObservedGuildResourceField<boolean>
}
export interface GuildResourceStickerRead {
  id: string
  name: string
  description: ObservedGuildResourceField<string>
  tags: string
  type: GuildResourceReadDiscriminant
  format: ObservedGuildResourceField<GuildResourceReadDiscriminant>
}
export interface GuildPreviewStickerRead extends GuildResourceStickerRead {
  guildId: ObservedGuildResourceField<string>
  available: ObservedGuildResourceField<boolean>
}
export interface StandardPackStickerRead extends GuildResourceStickerRead {
  packId: ObservedGuildResourceField<string>
  sortValue: ObservedGuildResourceField<number>
}
export interface GuildPreviewReadResult {
  application: { id: string; botId: string }
  guildId: string
  preview: {
    id: string
    name: string
    description: ObservedGuildResourceField<string>
    approximateMemberCount: number
    approximatePresenceCount: number
    features: { values: string[]; unknownValues: number }
    mediaPresence: { icon: ObservedGuildResourceMedia; splash: ObservedGuildResourceMedia; discoverySplash: ObservedGuildResourceMedia; homeHeader: ObservedGuildResourceMedia }
    emojis: GuildPreviewEmojiRead[]
    stickers: GuildPreviewStickerRead[]
  }
  evidence: GuildResourceReadEvidence
  privacy: GuildResourceReadPrivacy
  schemaVersion: number
  status: "ok" | "partial"
}
export interface StandardStickerPackRead {
  id: string
  skuId: string
  name: string
  description: ObservedGuildResourceField<string>
  coverStickerId: ObservedGuildResourceField<string>
  bannerPresence: ObservedGuildResourceMedia
  stickers: StandardPackStickerRead[]
}
export interface StickerPackCatalogReadResult {
  application: { id: string; botId: string }
  packs: StandardStickerPackRead[]
  page: { observed: number; returned: number; safetyLimit: number }
  evidence: GuildResourceReadEvidence
  privacy: GuildResourceReadPrivacy
  schemaVersion: number
  status: "ok" | "partial"
}
export interface GuildResourceReadServiceClient extends Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getGuild" | "getGuildMember"> {
  getGuildPreview?: (guildId: string, options?: RequestOptions) => Promise<unknown>
  listStickerPacks?: (options?: RequestOptions) => Promise<unknown>
}
export interface GuildResourceReadServiceOptions {
  client: GuildResourceReadServiceClient
  policy: Pick<ScopePolicy, "assertGuildProfileAuditable" | "assertStickerCatalogAuditable" | "assertGuildWidgetImageUrlAllowed">
  expectedApplicationId?: string
  expectedBotId?: string
}
export class GuildResourceReadEvidenceError extends Error {
  override name = "GuildResourceReadEvidenceError"
  constructor() { super("Discord guild resource read evidence is invalid or unavailable") }
}

const SIGNAL_ABORTED = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
const SIGNAL_THROW_IF_ABORTED = AbortSignal.prototype.throwIfAborted
const SIGNAL_ANY = AbortSignal.any.bind(AbortSignal)
const MISSING = Symbol("missing-resource-field")
const PRIVACY: GuildResourceReadPrivacy = Object.freeze({ persistence: "none", rawPayloads: "omitted", unknownFieldValues: "omitted", text: "selected-transient-untrusted", media: "presence-only-unverified" })
const FORMATS: Readonly<Record<number, string>> = Object.freeze({ 1: "png", 2: "apng", 3: "lottie", 4: "gif" })
const STICKER_TYPE = Object.freeze({ standard: 1, guild: 2 })
const TYPES: Readonly<Record<number, string>> = Object.freeze({ [STICKER_TYPE.standard]: "standard", [STICKER_TYPE.guild]: "guild" })
const FEATURES: ReadonlySet<string> = new Set([
  "ANIMATED_BANNER", "ANIMATED_ICON", "APPLICATION_COMMAND_PERMISSIONS_V2", "AUTO_MODERATION", "BANNER", "COMMUNITY", "CREATOR_MONETIZABLE_PROVISIONAL", "CREATOR_STORE_PAGE", "DEVELOPER_SUPPORT_SERVER", "DISCOVERABLE", "FEATURABLE", "INVITES_DISABLED", "INVITE_SPLASH", "MEMBER_VERIFICATION_GATE_ENABLED", "MORE_STICKERS", "NEWS", "PARTNERED", "PREVIEW_ENABLED", "RAID_ALERTS_DISABLED", "PRUNE_REQUIRES_ADMIN", "ROLE_ICONS", "ROLE_SUBSCRIPTIONS_AVAILABLE_FOR_PURCHASE", "ROLE_SUBSCRIPTIONS_ENABLED", "TICKETED_EVENTS_ENABLED", "VANITY_URL", "VERIFIED", "VIP_REGIONS", "WELCOME_SCREEN_ENABLED", "OFFICIAL_GAME_GUILD",
])
const PREVIEW_KEYS = ["id", "name", "description", "icon", "splash", "discovery_splash", "home_header", "features", "approximate_member_count", "approximate_presence_count", "emojis", "stickers"]
const EMOJI_KEYS = ["id", "name", "roles", "user", "require_colons", "managed", "animated", "available"]
const STICKER_KEYS = ["id", "name", "description", "tags", "type", "format_type"]
const STANDARD_STICKER_KEYS = [...STICKER_KEYS, "pack_id", "sort_value"]
const GUILD_STICKER_KEYS = [...STICKER_KEYS, "guild_id", "available", "user"]
const PACK_KEYS = ["id", "sku_id", "name", "description", "cover_sticker_id", "banner_asset_id", "stickers"]
type Data = Record<string, unknown>
interface Context { nodes: number; text: number; stickers: number; evidence: GuildResourceReadEvidence }
function fail(): never { throw new GuildResourceReadEvidenceError() }
function context(): Context {
  return { nodes: 0, text: 0, stickers: 0, evidence: { collectionComplete: true, completeSupportedProjection: true, unknownFieldCount: 0, unknownEnumValueCount: 0, missingSpecFieldCount: 0, documentationConflictCount: 0, privateFieldPresenceCount: 0, boundary: "single-response", defaultsApplied: false } }
}
function canonicalId(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail()
  return value
}
function capture(value: unknown, ctx: Context): unknown {
  const active = new Set<object>()
  function copy(item: unknown, depth: number): unknown {
    if (++ctx.nodes > GUILD_RESOURCE_READ_LIMITS.nodes || depth > GUILD_RESOURCE_READ_LIMITS.depth) fail()
    if (item === null || typeof item === "boolean" || typeof item === "number" && Number.isFinite(item)) return item
    if (typeof item === "string") { ctx.text += item.length; if (ctx.text > GUILD_RESOURCE_READ_LIMITS.aggregateText) fail(); return item }
    if (!item || typeof item !== "object" || utilTypes.isProxy(item) || active.has(item)) fail()
    const array = Array.isArray(item)
    const prototype = Object.getPrototypeOf(item)
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) fail()
    const keys = Reflect.ownKeys(item)
    if (keys.some(key => typeof key !== "string" || key.length > GUILD_RESOURCE_READ_LIMITS.fieldNameCharacters || ["toJSON", "__proto__", "constructor", "prototype"].includes(key))) fail()
    active.add(item)
    try {
      if (array) {
        const length: unknown = Object.getOwnPropertyDescriptor(item, "length")?.value
        if (typeof length !== "number" || !Number.isSafeInteger(length) || length > GUILD_RESOURCE_READ_LIMITS.array || keys.length !== length + 1) fail()
        return Array.from({ length }, (_, index) => {
          const descriptor = Object.getOwnPropertyDescriptor(item, String(index))
          if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail()
          return copy(descriptor.value, depth + 1)
        })
      }
      if (keys.length > GUILD_RESOURCE_READ_LIMITS.recordFields) fail()
      const result: Data = {}
      for (const key of keys as string[]) {
        ctx.text += key.length
        if (ctx.text > GUILD_RESOURCE_READ_LIMITS.aggregateText) fail()
        const descriptor = Object.getOwnPropertyDescriptor(item, key)
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail()
        Object.defineProperty(result, key, { value: copy(descriptor.value, depth + 1), enumerable: true, writable: true, configurable: true })
      }
      return result
    } finally { active.delete(item) }
  }
  const result = copy(value, 0)
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > GUILD_RESOURCE_READ_LIMITS.responseBytes) fail()
  return result
}
function optionsSnapshot(value: RequestOptions): RequestOptions {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null || Reflect.ownKeys(value).some(key => key !== "signal")) fail()
  const descriptor = Object.getOwnPropertyDescriptor(value, "signal")
  if (!descriptor) return Object.freeze({})
  if (!("value" in descriptor) || !descriptor.enumerable) fail()
  if (descriptor.value === undefined) return Object.freeze({})
  signalCheck(descriptor.value)
  return Object.freeze({ signal: SIGNAL_ANY([descriptor.value as AbortSignal]) })
}
function signalCheck(signal?: unknown): void {
  if (signal === undefined) return
  if (!signal || typeof signal !== "object" || utilTypes.isProxy(signal) || Object.getPrototypeOf(signal) !== AbortSignal.prototype) fail()
  for (const key of Reflect.ownKeys(signal)) {
    const descriptor = Object.getOwnPropertyDescriptor(signal, key)!
    if (typeof key === "string" || !("value" in descriptor) || descriptor.value && typeof descriptor.value === "object" && utilTypes.isProxy(descriptor.value)) fail()
  }
  SIGNAL_ABORTED.call(signal)
  SIGNAL_THROW_IF_ABORTED.call(signal)
}
function record(value: unknown, allowed: readonly string[], ctx: Context): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const result = value as Data
  ctx.evidence.unknownFieldCount += Object.keys(result).filter(key => !allowed.includes(key)).length
  return result
}
function own(value: Data, key: string): unknown { return Object.hasOwn(value, key) ? value[key] : MISSING }
function required(value: Data, key: string): unknown { const field = own(value, key); if (field === MISSING) fail(); return field }
function text(value: unknown, maximum: number, minimum = 0): string {
  if (typeof value !== "string" || value.length > maximum || [...value].length < minimum || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value)) fail()
  try { encodeURIComponent(value) } catch { fail() }
  return value
}
function integer(value: unknown, minimum = 0): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > GUILD_RESOURCE_READ_LIMITS.integerMaximum) fail(); return value }
function bool(value: unknown): boolean { if (typeof value !== "boolean") fail(); return value }
function array(value: unknown, maximum: number): unknown[] { if (!Array.isArray(value) || value.length > maximum) fail(); return value }
function field<T>(data: Data, key: string, parse: (value: unknown) => T, ctx: Context, nullable = false, missingSpec = false): ObservedGuildResourceField<T> {
  const value = own(data, key)
  if (value === MISSING) { if (missingSpec) ctx.evidence.missingSpecFieldCount++; return { state: "omitted" } }
  if (value === null) { if (!nullable) fail(); return { state: "null" } }
  return { state: "reported", value: parse(value) }
}
function media(data: Data, key: string, ctx: Context, optional = false): ObservedGuildResourceMedia {
  const value = own(data, key)
  if (value === MISSING) { if (!optional) fail(); ctx.evidence.missingSpecFieldCount++; return { state: "omitted" } }
  if (value === null) return { state: "null" }
  text(value, GUILD_RESOURCE_READ_LIMITS.nameCharacters, 1)
  return { state: "present" }
}
function discriminant(value: unknown, names: Readonly<Record<number, string>>, ctx: Context): GuildResourceReadDiscriminant {
  const code = integer(value)
  if (Object.hasOwn(names, code)) return { state: "known", code, name: names[code]! }
  ctx.evidence.unknownEnumValueCount++
  return { state: "unknown", code: null, name: "unknown" }
}
function unique<T>(values: unknown[], project: (value: unknown) => T, id: (value: T) => string): T[] {
  const seen = new Set<string>()
  return values.map(value => { const item = project(value); const key = id(item); if (seen.has(key)) fail(); seen.add(key); return item })
}
function sticker(value: unknown, expectedType: number, ctx: Context): { data: Data; projected: GuildResourceStickerRead } {
  if (++ctx.stickers > GUILD_RESOURCE_READ_LIMITS.totalStickers) fail()
  const data = record(value, expectedType === STICKER_TYPE.standard ? STANDARD_STICKER_KEYS : GUILD_STICKER_KEYS, ctx)
  const type = discriminant(required(data, "type"), TYPES, ctx)
  if (type.state === "known" && type.code !== expectedType) fail()
  const descriptionValue = required(data, "description")
  const description = descriptionValue === null ? { state: "null" as const } : { state: "reported" as const, value: text(descriptionValue, GUILD_RESOURCE_READ_LIMITS.descriptionCharacters) }
  const formatValue = required(data, "format_type")
  if (formatValue === null) ctx.evidence.documentationConflictCount++
  const format: ObservedGuildResourceField<GuildResourceReadDiscriminant> = formatValue === null ? { state: "null" } : { state: "reported", value: discriminant(formatValue, FORMATS, ctx) }
  if (Object.hasOwn(data, "user")) ctx.evidence.privateFieldPresenceCount++
  return { data, projected: { id: canonicalId(required(data, "id")), name: text(required(data, "name"), GUILD_RESOURCE_READ_LIMITS.nameCharacters), description, tags: text(required(data, "tags"), GUILD_RESOURCE_READ_LIMITS.tagsCharacters), type, format } }
}
function evidence(ctx: Context): GuildResourceReadEvidence {
  return { ...ctx.evidence, completeSupportedProjection: ctx.evidence.unknownFieldCount === 0 && ctx.evidence.unknownEnumValueCount === 0 && ctx.evidence.missingSpecFieldCount === 0 && ctx.evidence.documentationConflictCount === 0 }
}
function previewProjection(value: unknown, guildId: string, ctx: Context): GuildPreviewReadResult["preview"] {
  const data = record(value, PREVIEW_KEYS, ctx)
  if (canonicalId(required(data, "id")) !== guildId) fail()
  const features = array(required(data, "features"), DISCORD_LIMITS.guildFeatures).map(value => text(value, DISCORD_LIMITS.guildFeatureCharacters, 1))
  if (new Set(features).size !== features.length) fail()
  const unknownValues = features.filter(value => !FEATURES.has(value)).length
  ctx.evidence.unknownEnumValueCount += unknownValues
  const emojis = unique(array(required(data, "emojis"), DISCORD_LIMITS.guildEmojis), value => {
    const item = record(value, EMOJI_KEYS, ctx)
    for (const key of ["roles", "user"]) if (Object.hasOwn(item, key)) ctx.evidence.privateFieldPresenceCount++
    return { id: canonicalId(required(item, "id")), name: text(required(item, "name"), GUILD_RESOURCE_READ_LIMITS.nameCharacters), animated: field(item, "animated", bool, ctx, false, true), available: field(item, "available", bool, ctx, false, true), managed: field(item, "managed", bool, ctx, false, true), requiresColons: field(item, "require_colons", bool, ctx, false, true) }
  }, item => item.id)
  const stickers = unique(array(required(data, "stickers"), DISCORD_LIMITS.guildStickers), value => {
    const { data: item, projected } = sticker(value, STICKER_TYPE.guild, ctx)
    const association = field(item, "guild_id", canonicalId, ctx, false, true)
    if (association.state === "reported" && association.value !== guildId) fail()
    return { ...projected, guildId: association, available: field(item, "available", bool, ctx, false, true) }
  }, item => item.id)
  required(data, "description")
  return { id: guildId, name: text(required(data, "name"), GUILD_RESOURCE_READ_LIMITS.previewGuildNameCharacters, GUILD_RESOURCE_READ_LIMITS.previewGuildNameMinimumCharacters), description: field(data, "description", value => text(value, GUILD_RESOURCE_READ_LIMITS.descriptionCharacters), ctx, true), approximateMemberCount: integer(required(data, "approximate_member_count")), approximatePresenceCount: integer(required(data, "approximate_presence_count")), features: { values: features.filter(value => FEATURES.has(value)), unknownValues }, mediaPresence: { icon: media(data, "icon", ctx), splash: media(data, "splash", ctx), discoverySplash: media(data, "discovery_splash", ctx), homeHeader: media(data, "home_header", ctx, true) }, emojis, stickers }
}
function packProjection(value: unknown, ctx: Context): StandardStickerPackRead[] {
  const collection = record(value, ["sticker_packs"], ctx)
  const allStickerIds = new Set<string>()
  return unique(array(required(collection, "sticker_packs"), GUILD_RESOURCE_READ_LIMITS.packs), value => {
    const data = record(value, PACK_KEYS, ctx)
    const id = canonicalId(required(data, "id"))
    const rawDescription = required(data, "description")
    if (rawDescription === null) ctx.evidence.documentationConflictCount++
    const stickers = unique(array(required(data, "stickers"), GUILD_RESOURCE_READ_LIMITS.stickersPerPack), value => {
      const { data: item, projected } = sticker(value, STICKER_TYPE.standard, ctx)
      if (allStickerIds.has(projected.id)) fail()
      allStickerIds.add(projected.id)
      const packId = field(item, "pack_id", canonicalId, ctx, false, true)
      if (packId.state === "reported" && packId.value !== id) fail()
      return { ...projected, packId, sortValue: field(item, "sort_value", value => integer(value, GUILD_RESOURCE_READ_LIMITS.integerMinimum), ctx, false, true) }
    }, item => item.id)
    const coverStickerId = field(data, "cover_sticker_id", canonicalId, ctx)
    if (coverStickerId.state === "reported" && !stickers.some(item => item.id === coverStickerId.value)) fail()
    const banner = own(data, "banner_asset_id")
    if (banner !== MISSING) canonicalId(banner)
    return { id, skuId: canonicalId(required(data, "sku_id")), name: text(required(data, "name"), GUILD_RESOURCE_READ_LIMITS.nameCharacters), description: rawDescription === null ? { state: "null" as const } : { state: "reported" as const, value: text(rawDescription, GUILD_RESOURCE_READ_LIMITS.descriptionCharacters) }, coverStickerId, bannerPresence: { state: banner === MISSING ? "omitted" as const : "present" as const }, stickers }
  }, item => item.id)
}

export class GuildResourceReadService {
  readonly #client: GuildResourceReadServiceClient
  readonly #policy: GuildResourceReadServiceOptions["policy"]
  readonly #applicationId: string | undefined
  readonly #botId: string | undefined
  constructor(options: GuildResourceReadServiceOptions) { this.#client = options.client; this.#policy = options.policy; this.#applicationId = options.expectedApplicationId; this.#botId = options.expectedBotId }
  async #read(read: () => Promise<unknown>, ctx: Context, options: RequestOptions): Promise<unknown> {
    signalCheck(options.signal)
    const value = capture(await read(), ctx)
    signalCheck(options.signal)
    return value
  }
  async #identity(ctx: Context, options: RequestOptions): Promise<{ id: string; botId: string }> {
    const id = canonicalId(this.#applicationId)
    const botId = canonicalId(this.#botId)
    const application = await this.#read(() => this.#client.getCurrentApplication(options), ctx, options) as Data
    const user = await this.#read(() => this.#client.getCurrentUser(options), ctx, options) as Data
    if (!application || !user || canonicalId(required(application, "id")) !== id || canonicalId(required(user, "id")) !== botId || required(user, "bot") !== true || Object.hasOwn(user, "system") && user.system !== false) fail()
    const applicationBot = required(application, "bot") as Data
    if (!applicationBot || canonicalId(required(applicationBot, "id")) !== botId || required(applicationBot, "bot") !== true || Object.hasOwn(applicationBot, "system") && applicationBot.system !== false) fail()
    return { id, botId }
  }
  async #installedGuild(guildId: string, botId: string, ctx: Context, options: RequestOptions): Promise<void> {
    const guild = await this.#read(() => this.#client.getGuild(guildId, options), ctx, options) as Data
    if (!guild || canonicalId(required(guild, "id")) !== guildId) fail()
    const member = await this.#read(() => this.#client.getGuildMember(guildId, botId, options), ctx, options) as Data
    if (member && Object.hasOwn(member, "guild_id") && canonicalId(member.guild_id) !== guildId) fail()
    const user = member && required(member, "user") as Data
    if (!user || canonicalId(required(user, "id")) !== botId || required(user, "bot") !== true || Object.hasOwn(user, "system") && user.system !== false) fail()
  }
  async getGuildWidgetImageUrl(guildId: string, style: GuildWidgetImageStyle = "shield", options: RequestOptions = {}): Promise<GuildWidgetImageUrlResult> {
    try {
      guildId = canonicalId(guildId)
      if (typeof style !== "string" || !GUILD_WIDGET_IMAGE_STYLES.includes(style)) fail()
      const captured = optionsSnapshot(options)
      canonicalId(this.#applicationId); canonicalId(this.#botId)
      this.#policy.assertGuildWidgetImageUrlAllowed(guildId)
      const ctx = context()
      const application = await this.#identity(ctx, captured)
      await this.#installedGuild(guildId, application.botId, ctx, captured)
      return { application, guildId, style, url: `https://discord.com/api/guilds/${guildId}/widget.png?style=${style}`, widgetRequestMade: false, imageFetched: false, availability: "unverified", schemaVersion: SCHEMA_VERSION, status: "ok" }
    } catch { throw new GuildResourceReadEvidenceError() }
  }
  async getGuildPreview(guildId: string, options: RequestOptions = {}): Promise<GuildPreviewReadResult> {
    try {
      guildId = canonicalId(guildId)
      const captured = optionsSnapshot(options)
      canonicalId(this.#applicationId); canonicalId(this.#botId)
      this.#policy.assertGuildProfileAuditable(guildId)
      if (!this.#client.getGuildPreview) fail()
      const ctx = context()
      const application = await this.#identity(ctx, captured)
      await this.#installedGuild(guildId, application.botId, ctx, captured)
      const preview = previewProjection(await this.#read(() => this.#client.getGuildPreview!(guildId, captured), ctx, captured), guildId, ctx)
      const proof = evidence(ctx)
      return { application, guildId, preview, evidence: proof, privacy: PRIVACY, schemaVersion: SCHEMA_VERSION, status: proof.completeSupportedProjection ? "ok" : "partial" }
    } catch { throw new GuildResourceReadEvidenceError() }
  }
  async listStickerPacks(options: RequestOptions = {}): Promise<StickerPackCatalogReadResult> {
    try {
      const captured = optionsSnapshot(options)
      canonicalId(this.#applicationId); canonicalId(this.#botId)
      this.#policy.assertStickerCatalogAuditable()
      if (!this.#client.listStickerPacks) fail()
      const ctx = context()
      const application = await this.#identity(ctx, captured)
      const packs = packProjection(await this.#read(() => this.#client.listStickerPacks!(captured), ctx, captured), ctx)
      const proof = evidence(ctx)
      return { application, packs, page: { observed: packs.length, returned: packs.length, safetyLimit: GUILD_RESOURCE_READ_LIMITS.packs }, evidence: proof, privacy: PRIVACY, schemaVersion: SCHEMA_VERSION, status: proof.completeSupportedProjection ? "ok" : "partial" }
    } catch { throw new GuildResourceReadEvidenceError() }
  }
}
