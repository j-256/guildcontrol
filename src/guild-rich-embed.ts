import { types } from "node:util"
import { URL as NativeURL } from "node:url"
import {
  DIRECT_RICH_EMBED_LAYOUT_VERSION, DIRECT_RICH_EMBED_LIMITS,
  normalizeDirectRichEmbedLayout, compileNormalizedDirectRichEmbedLayout,
  normalizeDirectRichEmbedUrl, reviewDirectRichEmbedLayout, snapshotDirectRichEmbedResponse,
  directRichEmbedResponseView, type DirectRichEmbedInput, type NormalizedDirectRichEmbed,
  type NormalizedDirectRichEmbedLayout, type DiscordDirectRichEmbed,
  type DirectRichEmbedResponseView, type DirectRichEmbedUrlField,
} from "./direct-rich-embed.js"
import { stableString } from "./normalize.js"
import {
  SILENT_EMBED_PUBLICATION_LIMITS, captureSilentEmbedPublicationValue,
  captureSilentEmbedPublicationRequestOptions, canonicalSilentEmbedPublicationId,
} from "./silent-embed-publication.js"
import type { RequestOptions } from "./types.js"

export const GUILD_RICH_EMBED_LAYOUT_VERSION = "guildcontrol-guild-rich-embed-layout.v1"
export const GUILD_RICH_EMBED_RESPONSE_VERSION = "guildcontrol-guild-rich-embed-response.v1"
export const GUILD_RICH_EMBED_LIMITS = Object.freeze({ ...DIRECT_RICH_EMBED_LIMITS, origins: 64, contentCharacters: 2_000, captureBytes: SILENT_EMBED_PUBLICATION_LIMITS.bytes, captureNodes: SILENT_EMBED_PUBLICATION_LIMITS.nodes, captureDepth: SILENT_EMBED_PUBLICATION_LIMITS.depth, captureArray: SILENT_EMBED_PUBLICATION_LIMITS.array, captureKeys: SILENT_EMBED_PUBLICATION_LIMITS.keys })
export interface GuildRichEmbedInput extends DirectRichEmbedInput { footerIconUrl?: string }
export interface NormalizedGuildRichEmbed extends NormalizedDirectRichEmbed { readonly footerIconUrl: string | null }
export interface NormalizedGuildRichEmbedLayout { readonly version: typeof GUILD_RICH_EMBED_LAYOUT_VERSION; readonly embeds: readonly Readonly<NormalizedGuildRichEmbed>[] }
export interface DiscordGuildRichEmbed extends Omit<DiscordDirectRichEmbed, "footer"> { footer?: { text: string; icon_url?: string } }
export type GuildRichEmbedUrlField = DirectRichEmbedUrlField | "footerIconUrl"
export interface GuildRichEmbedResponseView { readonly layout: NormalizedGuildRichEmbedLayout; readonly observations: readonly (DirectRichEmbedResponseView["observations"][number] & { readonly footerIconProxyPresent: boolean })[] }
declare const SNAPSHOT: unique symbol
export interface GuildRichEmbedResponseSnapshot { readonly [SNAPSHOT]: true }
const STATES = new WeakMap<object, { readonly view: GuildRichEmbedResponseView; readonly witness: Readonly<Record<string, unknown>> }>()
const NORMALIZED_FIELDS = ["authorName", "color", "description", "fields", "footerText", "timestamp", "title", "titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl", "footerIconUrl"]
const WARNINGS = Object.freeze([
  "Every reviewed destination is disclosed to Discord and viewers of the selected guild channel.",
  "Every destination requires its separately configured exact embed-message origin; HTTP is not encrypted.",
  "Discord may fetch media; the connector never fetches, resolves, follows or downloads these URLs.",
  "Remote availability, media bytes, MIME type, rendering and actual client notification effects are unverified.",
  "Duplicate embed URLs can affect display; later scanning flags do not establish scan-free media.",
])
function invalid(): never { throw new RangeError("Guild rich embed evidence is invalid or unavailable") }
export function captureGuildRichEmbedValue<T>(value: T): T { try { return captureSilentEmbedPublicationValue(value) } catch { return invalid() } }
export function captureGuildRichEmbedRequestOptions(value: RequestOptions = {}): Readonly<RequestOptions> { try { return captureSilentEmbedPublicationRequestOptions(value) } catch { return invalid() } }
export function canonicalGuildRichEmbedId(value: unknown): string { try { return canonicalSilentEmbedPublicationId(value) } catch { return invalid() } }
export function hasGuildRichEmbedSelection(value: unknown): boolean {
  try {
    if (!value || typeof value !== "object" || types.isProxy(value) || Array.isArray(value)
      || Object.getPrototypeOf(Object.prototype) !== null || Object.getPrototypeOf(Array.prototype) !== Object.prototype
      || Object.getOwnPropertyDescriptor(Object.prototype, "toJSON") || Object.getOwnPropertyDescriptor(Array.prototype, "toJSON")) invalid()
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) invalid()
    const descriptor = Object.getOwnPropertyDescriptor(value, "embedFormat")
    if (descriptor) { if (!Object.hasOwn(descriptor, "value")) invalid(); return true }
    if ("embedFormat" in value) invalid()
    return false
  } catch { return invalid() }
}
export function normalizeGuildRichEmbedOrigin(value: unknown): string {
  try {
    const canonical = normalizeDirectRichEmbedUrl(value), url = new NativeURL(canonical)
    if (value !== url.origin || url.hostname.includes("*")) invalid()
    return url.origin
  } catch { return invalid() }
}
type Data = Record<string, unknown>
function row(value: unknown, allowed?: readonly string[], required: readonly string[] = []): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid()
  const result = value as Data
  if (allowed && Object.keys(result).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(result, key))) invalid()
  if (allowed) for (const key of allowed) if (!Object.hasOwn(result, key) && Object.getOwnPropertyDescriptor(Object.prototype, key)) invalid()
  return result
}
function rows(value: unknown): readonly unknown[] { if (!Array.isArray(value) || value.length < 1 || value.length > GUILD_RICH_EMBED_LIMITS.embeds) invalid(); return value }
function dmLayout(layout: NormalizedGuildRichEmbedLayout): NormalizedDirectRichEmbedLayout {
  return { version: DIRECT_RICH_EMBED_LAYOUT_VERSION, embeds: layout.embeds.map(embed => { const { footerIconUrl: _footer, ...base } = embed; return base }) }
}
export function normalizeGuildRichEmbedLayout(value: unknown): NormalizedGuildRichEmbedLayout {
  try {
    const captured = captureGuildRichEmbedValue(value), footers: (string | null)[] = []
    const bases = rows(captured).map(value => {
      const source = row(value)
      if (!Object.hasOwn(source, "footerIconUrl") && Object.getOwnPropertyDescriptor(Object.prototype, "footerIconUrl")) invalid()
      const { footerIconUrl: _footer, ...base } = source
      footers.push(Object.hasOwn(source, "footerIconUrl") ? normalizeDirectRichEmbedUrl(source.footerIconUrl) : null)
      return base
    })
    const normalized = normalizeDirectRichEmbedLayout(bases)
    const embeds = normalized.embeds.map((base, index) => {
      const footerIconUrl = footers[index] ?? null
      if (footerIconUrl !== null && base.footerText === null) invalid()
      return { ...base, footerIconUrl }
    })
    const result: NormalizedGuildRichEmbedLayout = captureGuildRichEmbedValue({ version: GUILD_RICH_EMBED_LAYOUT_VERSION, embeds })
    compileUnchecked(result)
    return result
  } catch { return invalid() }
}
function canonical(value: NormalizedGuildRichEmbedLayout): NormalizedGuildRichEmbedLayout {
  const captured = row(captureGuildRichEmbedValue(value), ["version", "embeds"], ["version", "embeds"])
  if (captured.version !== GUILD_RICH_EMBED_LAYOUT_VERSION) invalid()
  const inputs = rows(captured.embeds).map(value => {
    const embed = row(value, NORMALIZED_FIELDS, NORMALIZED_FIELDS), input: Data = Object.create(null) as Data
    for (const key of NORMALIZED_FIELDS) if (embed[key] !== null && !(key === "fields" && Array.isArray(embed[key]) && embed[key].length === 0)) input[key] = embed[key]
    return input
  })
  const result = normalizeGuildRichEmbedLayout(inputs)
  if (stableString(result) !== stableString(captured)) invalid()
  return result
}
function compileUnchecked(layout: NormalizedGuildRichEmbedLayout): readonly DiscordGuildRichEmbed[] {
  const bases = compileNormalizedDirectRichEmbedLayout(dmLayout(layout))
  const result = bases.map((base, index) => ({ ...base, ...(layout.embeds[index]!.footerIconUrl === null ? {} : { footer: { text: layout.embeds[index]!.footerText!, icon_url: layout.embeds[index]!.footerIconUrl! } }) }))
  if (Buffer.byteLength(JSON.stringify(result)) > GUILD_RICH_EMBED_LIMITS.requestBytes) invalid()
  return captureGuildRichEmbedValue(result)
}
export function compileNormalizedGuildRichEmbedLayout(value: NormalizedGuildRichEmbedLayout): readonly DiscordGuildRichEmbed[] {
  try { return compileUnchecked(canonical(value)) } catch { return invalid() }
}
export function guildRichEmbedLayoutsEqual(left: NormalizedGuildRichEmbedLayout, right: NormalizedGuildRichEmbedLayout): boolean { try { return stableString(canonical(left)) === stableString(canonical(right)) } catch { return invalid() } }
export function reviewGuildRichEmbedLayout(value: NormalizedGuildRichEmbedLayout) {
  try {
    const layout = canonical(value), review = reviewDirectRichEmbedLayout(dmLayout(layout)), destinations: { embedIndex: number; field: GuildRichEmbedUrlField; url: string }[] = []
    layout.embeds.forEach((embed, embedIndex) => {
      for (const field of ["titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl", "footerIconUrl"] as const) if (embed[field] !== null) destinations.push({ embedIndex, field, url: embed[field] })
    })
    return captureGuildRichEmbedValue({ aggregateCharacters: review.aggregateCharacters, counts: review.counts, layoutBytes: Buffer.byteLength(JSON.stringify(compileNormalizedGuildRichEmbedLayout(layout))), text: review.text, destinations, warnings: WARNINGS })
  } catch { return invalid() }
}
export function reviewGuildRichEmbedPresentation(value: NormalizedGuildRichEmbedLayout, caption: string) {
  try {
    if (typeof caption !== "string" || caption.length > GUILD_RICH_EMBED_LIMITS.contentCharacters) invalid()
    encodeURIComponent(caption)
    const layout = canonical(value), review = reviewGuildRichEmbedLayout(layout)
    const requestBytes = Buffer.byteLength(JSON.stringify({ content: caption, embeds: compileNormalizedGuildRichEmbedLayout(layout) }))
    if (requestBytes > GUILD_RICH_EMBED_LIMITS.requestBytes) invalid()
    return captureGuildRichEmbedValue({ presentation: { content: caption || null, embeds: [...layout.embeds] }, preview: `Content: ${JSON.stringify(caption)}\n${review.text}`, requestBytes, aggregateCharacters: review.aggregateCharacters, contentCharacters: [...caption].length, counts: review.counts })
  } catch { return invalid() }
}
function parse(value: unknown, response: boolean): GuildRichEmbedResponseView {
  const footers: { icon: string | null; proxy: boolean }[] = []
  const bases = rows(value).map(value => {
    const source = row(value), base = { ...source }
    let icon: string | null = null, proxy = false
    if (Object.hasOwn(source, "footer")) {
      const footer = row(source.footer, response ? ["text", "icon_url", "proxy_icon_url"] : ["text", "icon_url"], ["text"])
      if (Object.hasOwn(footer, "icon_url")) icon = normalizeDirectRichEmbedUrl(footer.icon_url)
      if (Object.hasOwn(footer, "proxy_icon_url")) { if (icon === null) invalid(); normalizeDirectRichEmbedUrl(footer.proxy_icon_url); proxy = true }
      base.footer = { text: footer.text }
    }
    footers.push({ icon, proxy })
    return base
  })
  const snapshot = snapshotDirectRichEmbedResponse(bases), view = directRichEmbedResponseView(snapshot)
  if (!response) {
    const compiled = compileNormalizedDirectRichEmbedLayout(view.layout)
    if (stableString(compiled) !== stableString(bases)) invalid()
  }
  return captureGuildRichEmbedValue({ layout: { version: GUILD_RICH_EMBED_LAYOUT_VERSION, embeds: view.layout.embeds.map((embed, index) => ({ ...embed, footerIconUrl: footers[index]!.icon })) }, observations: view.observations.map((observation, index) => ({ ...observation, footerIconProxyPresent: footers[index]!.proxy })) })
}
export function assertCompiledGuildRichEmbedLayout(value: unknown): asserts value is readonly DiscordGuildRichEmbed[] {
  try { const captured = captureGuildRichEmbedValue(value), view = parse(captured, false); if (stableString(captured) !== stableString(compileNormalizedGuildRichEmbedLayout(view.layout))) invalid() } catch { invalid() }
}
export function snapshotGuildRichEmbedResponse(value: unknown): GuildRichEmbedResponseSnapshot {
  try {
    const captured = captureGuildRichEmbedValue(value), view = parse(captured, true), witness = captureGuildRichEmbedValue({ version: GUILD_RICH_EMBED_RESPONSE_VERSION, layout: view.layout, embeds: captured })
    const handle = Object.freeze({}) as GuildRichEmbedResponseSnapshot
    STATES.set(handle, { view, witness })
    return handle
  } catch { return invalid() }
}
function state(value: GuildRichEmbedResponseSnapshot) {
  if (!value || typeof value !== "object" || types.isProxy(value)) invalid()
  const result = STATES.get(value)
  if (!result) invalid()
  return result
}
export function guildRichEmbedResponseView(value: GuildRichEmbedResponseSnapshot): GuildRichEmbedResponseView { return state(value).view }
export function guildRichEmbedResponseWitness(value: GuildRichEmbedResponseSnapshot): Readonly<Record<string, unknown>> { return state(value).witness }
export function matchGuildRichEmbedResponse(expected: NormalizedGuildRichEmbedLayout, value: GuildRichEmbedResponseSnapshot): boolean { return guildRichEmbedLayoutsEqual(expected, state(value).view.layout) }
