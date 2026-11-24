import { types } from "node:util"
import { URL as NativeURL } from "node:url"
import {
  compileNormalizedEmbedLayout, embedLayoutAggregateCharacters, embedLayoutCounts, embedLayoutText,
  normalizeEmbedLayout, type DiscordStaticEmbed, type EmbedLayoutInput, type NormalizedEmbed,
} from "./embed-layout.js"
import { stableString } from "./normalize.js"

export const DIRECT_RICH_EMBED_LAYOUT_VERSION = "guildcontrol-direct-rich-embed-layout.v1"
export const DIRECT_RICH_EMBED_RESPONSE_VERSION = "guildcontrol-direct-rich-embed-response.v1"
export const DIRECT_RICH_EMBED_LIMITS = Object.freeze({ embeds: 10, fields: 25, aggregateCharacters: 6_000, requestBytes: 65_536, responseBytes: 262_144, urlCharacters: 2_048, providerContentTypeCharacters: 256, providerPlaceholderCharacters: 64, providerDescriptionCharacters: 4_096, uint32Maximum: 4_294_967_295, captureNodes: 16_384, captureDepth: 16, captureArray: 100, captureKeys: 64 })
export const DIRECT_RICH_EMBED_WARNINGS = Object.freeze([
  "Every reviewed destination is disclosed to Discord and the selected recipient.",
  "Discord may fetch referenced media; the connector never fetches, resolves, follows or downloads these URLs.",
  "Remote availability, media bytes, MIME type and rendering are unverified.",
  "Duplicate embed URLs can affect display even when authored fields agree.",
  "Discord can add content-scanning flags later; absent, null or zero flags never establish scan-free media.",
])
export interface DirectRichEmbedInput extends EmbedLayoutInput { titleUrl?: string; authorUrl?: string; authorIconUrl?: string; imageUrl?: string; thumbnailUrl?: string }
export interface NormalizedDirectRichEmbed extends NormalizedEmbed { readonly titleUrl: string | null; readonly authorUrl: string | null; readonly authorIconUrl: string | null; readonly imageUrl: string | null; readonly thumbnailUrl: string | null }
export interface NormalizedDirectRichEmbedLayout { readonly version: typeof DIRECT_RICH_EMBED_LAYOUT_VERSION; readonly embeds: readonly Readonly<NormalizedDirectRichEmbed>[] }
export interface DiscordDirectRichEmbed extends Omit<DiscordStaticEmbed, "author"> { author?: { name: string; url?: string; icon_url?: string }; url?: string; image?: { url: string }; thumbnail?: { url: string } }
export type DirectRichEmbedUrlField = "titleUrl" | "authorUrl" | "authorIconUrl" | "imageUrl" | "thumbnailUrl"
export type DirectRichEmbedReported<T> = { readonly present: false } | { readonly present: true; readonly value: T }
export interface DirectRichEmbedMediaView { readonly proxyUrlPresent: boolean; readonly width: DirectRichEmbedReported<number>; readonly height: DirectRichEmbedReported<number>; readonly contentTypePresent: boolean; readonly placeholderPresent: boolean; readonly placeholderVersion: DirectRichEmbedReported<number>; readonly descriptionPresent: boolean; readonly flags: DirectRichEmbedReported<number> }
export interface DirectRichEmbedResponseView { readonly layout: NormalizedDirectRichEmbedLayout; readonly observations: readonly { readonly typePresent: boolean; readonly flags: DirectRichEmbedReported<number | null>; readonly authorIconProxyPresent: boolean; readonly image: DirectRichEmbedMediaView | null; readonly thumbnail: DirectRichEmbedMediaView | null }[] }
declare const SNAPSHOT: unique symbol
export interface DirectRichEmbedResponseSnapshot { readonly [SNAPSHOT]: true }
export interface DirectRichEmbedReview { readonly aggregateCharacters: number; readonly counts: { readonly embeds: number; readonly fields: number }; readonly layoutBytes: number; readonly text: string; readonly destinations: readonly { readonly embedIndex: number; readonly field: DirectRichEmbedUrlField; readonly url: string }[]; readonly warnings: readonly string[] }

const URL_FIELDS = ["titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl"] as const
const STATIC_FIELDS = ["authorName", "color", "description", "fields", "footerText", "timestamp", "title"] as const
const INPUT_FIELDS = [...STATIC_FIELDS, ...URL_FIELDS]
const WIRE_FIELDS = ["author", "color", "description", "fields", "footer", "timestamp", "title", "url", "image", "thumbnail"]
const MEDIA_FIELDS = ["url", "proxy_url", "width", "height", "content_type", "placeholder", "placeholder_version", "description", "flags"]
const CONTAINS_MASK = 16n | 64n | 128n
const ANIMATION_MASK = 32n
const RESPONSE_STATE = new WeakMap<object, { view: DirectRichEmbedResponseView; witness: Readonly<Record<string, unknown>> }>()
type Data = Record<string, unknown>
function invalid(): never { throw new RangeError("Direct rich embed evidence is invalid or unsupported") }
function safeAncestors(): void {
  if (Object.getPrototypeOf(Object.prototype) !== null || Object.getPrototypeOf(Array.prototype) !== Object.prototype || Object.getOwnPropertyDescriptor(Object.prototype, "toJSON") || Object.getOwnPropertyDescriptor(Array.prototype, "toJSON")) invalid()
}
function freeze<T>(value: T): T { if (value && typeof value === "object" && !Object.isFrozen(value)) { for (const child of Object.values(value)) freeze(child); Object.freeze(value) }; return value }
export function captureDirectRichEmbedValue<T>(value: T): T {
  try {
    safeAncestors(); let nodes = 0, bytes = 0; const active = new Set<object>()
    function copy(item: unknown, depth: number): unknown {
      if (++nodes > DIRECT_RICH_EMBED_LIMITS.captureNodes || depth > DIRECT_RICH_EMBED_LIMITS.captureDepth) invalid()
      if (item === null || typeof item === "boolean") return item
      if (typeof item === "number") { if (!Number.isFinite(item) || Object.is(item, -0)) invalid(); return item }
      if (typeof item === "string") { encodeURIComponent(item); bytes += Buffer.byteLength(item); if (bytes > DIRECT_RICH_EMBED_LIMITS.responseBytes) invalid(); return item }
      if (!item || typeof item !== "object" || types.isProxy(item) || active.has(item)) invalid()
      const array = Array.isArray(item), proto = Object.getPrototypeOf(item)
      if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) invalid()
      const keys = Reflect.ownKeys(item)
      if (keys.some(key => typeof key !== "string" || key === "toJSON" || key === "__proto__")) invalid()
      for (const key in item) if (!Object.hasOwn(item, key)) invalid()
      active.add(item)
      try {
        if (array) {
          const length = Object.getOwnPropertyDescriptor(item, "length")!.value as number
          if (length > DIRECT_RICH_EMBED_LIMITS.captureArray || keys.length !== length + 1) invalid()
          return Array.from({ length }, (_, index) => { const d = Object.getOwnPropertyDescriptor(item, String(index)); if (!d || !Object.hasOwn(d, "value") || !d.enumerable) invalid(); return copy(d.value, depth + 1) })
        }
        if (keys.length > DIRECT_RICH_EMBED_LIMITS.captureKeys) invalid()
        const result: Data = Object.create(null) as Data
        for (const key of keys as string[]) { const d = Object.getOwnPropertyDescriptor(item, key)!; if (!Object.hasOwn(d, "value") || !d.enumerable) invalid(); encodeURIComponent(key); bytes += Buffer.byteLength(key); if (bytes > DIRECT_RICH_EMBED_LIMITS.responseBytes) invalid(); result[key] = copy(d.value, depth + 1) }
        return result
      } finally { active.delete(item) }
    }
    const result = copy(value, 0); safeAncestors()
    if (Buffer.byteLength(JSON.stringify(result)) > DIRECT_RICH_EMBED_LIMITS.responseBytes) invalid()
    return freeze(result as T)
  } catch { return invalid() }
}
function record(value: unknown, allowed: readonly string[], required: readonly string[] = []): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid()
  const row = value as Data
  if (Object.keys(row).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(row, key))) invalid()
  for (const key of allowed) if (!Object.hasOwn(row, key) && Object.getOwnPropertyDescriptor(Object.prototype, key)) invalid()
  for (const key of Object.keys(row)) if (row[key] === undefined) invalid()
  return row
}
function array(value: unknown, maximum: number): unknown[] { if (!Array.isArray(value) || value.length > maximum) invalid(); return value }
function own(row: Data, key: string): boolean { return Object.hasOwn(row, key) }
export function normalizeDirectRichEmbedUrl(value: unknown): string {
  try {
    if (typeof value !== "string" || !value || value.length > DIRECT_RICH_EMBED_LIMITS.urlCharacters || /[\s\p{Cc}\p{Cf}\\]/u.test(value) || /%(?![0-9a-f]{2})/iu.test(value) || /%(?:0[0-9a-f]|1[0-9a-f]|7f|c2%(?:8[0-9a-f]|9[0-9a-f]))/iu.test(value) || !/^https?:\/\//iu.test(value)) invalid()
    encodeURIComponent(value)
    const authority = /^[a-z]+:\/\/([^/?#]*)/iu.exec(value)?.[1]
    if (!authority || authority.includes("@")) invalid()
    const url = new NativeURL(value)
    if (!url.hostname || url.username || url.password || url.protocol !== "http:" && url.protocol !== "https:" || url.href.length > DIRECT_RICH_EMBED_LIMITS.urlCharacters) invalid()
    return url.href
  } catch { return invalid() }
}
function emptyBase(): NormalizedEmbed { return { authorName: null, color: null, description: null, fields: [], footerText: null, timestamp: null, title: null } }
function checkFields(value: unknown): void { for (const field of array(value, DIRECT_RICH_EMBED_LIMITS.fields)) record(field, ["name", "value", "inline"], ["name", "value"]) }
function normalized(input: unknown, allowEmptyContent = false): NormalizedDirectRichEmbedLayout {
  const values = array(input, DIRECT_RICH_EMBED_LIMITS.embeds)
  if (!values.length) invalid()
  const rows = values.map(value => record(value, INPUT_FIELDS)), bases: Data[] = [], indexes: number[] = []
  rows.forEach((row, index) => {
    for (const key of Object.keys(row)) if (row[key] === null) invalid()
    if (own(row, "fields")) checkFields(row.fields)
    const base: Data = Object.create(null) as Data
    for (const key of STATIC_FIELDS) if (own(row, key)) base[key] = row[key]
    if (Object.keys(base).some(key => key !== "fields" || (base.fields as unknown[]).length > 0)) { bases.push(base); indexes.push(index) }
  })
  const staticRows = rows.map(() => emptyBase())
  if (bases.length) normalizeEmbedLayout(bases).forEach((base, index) => { staticRows[indexes[index]!] = base })
  if (/<@&|@everyone|@here/iu.test(embedLayoutText(staticRows))) invalid()
  const embeds = rows.map((row, index): NormalizedDirectRichEmbed => {
    const base = staticRows[index]!, urls = Object.fromEntries(URL_FIELDS.map(key => [key, own(row, key) ? normalizeDirectRichEmbedUrl(row[key]) : null])) as Record<DirectRichEmbedUrlField, string | null>
    if ((urls.authorUrl !== null || urls.authorIconUrl !== null) && base.authorName === null || !allowEmptyContent && (!Object.keys(row).length || !Object.keys(row).some(key => key !== "fields" || (row.fields as unknown[]).length > 0))) invalid()
    return { ...base, ...urls }
  })
  const layout: NormalizedDirectRichEmbedLayout = { version: DIRECT_RICH_EMBED_LAYOUT_VERSION, embeds }
  if (Buffer.byteLength(JSON.stringify(compileUnchecked(layout))) > DIRECT_RICH_EMBED_LIMITS.requestBytes) invalid()
  return freeze(layout)
}
export function normalizeDirectRichEmbedLayout(input: unknown): NormalizedDirectRichEmbedLayout { try { return normalized(captureDirectRichEmbedValue(input)) } catch { return invalid() } }
function canonical(layout: NormalizedDirectRichEmbedLayout): NormalizedDirectRichEmbedLayout {
  const value = captureDirectRichEmbedValue(layout), row = record(value, ["version", "embeds"], ["version", "embeds"])
  if (row.version !== DIRECT_RICH_EMBED_LAYOUT_VERSION) invalid()
  const inputs = array(row.embeds, DIRECT_RICH_EMBED_LIMITS.embeds).map(value => {
    const embed = record(value, INPUT_FIELDS, INPUT_FIELDS), input: Data = Object.create(null) as Data
    for (const key of INPUT_FIELDS) if (embed[key] !== null && !(key === "fields" && Array.isArray(embed[key]) && embed[key].length === 0)) input[key] = embed[key]
    return input
  })
  const result = normalized(inputs)
  if (stableString(value) !== stableString(result)) invalid()
  return result
}
function compileUnchecked(layout: NormalizedDirectRichEmbedLayout): DiscordDirectRichEmbed[] {
  const indexes: number[] = [], bases: NormalizedEmbed[] = []
  layout.embeds.forEach((embed, index) => { const base: NormalizedEmbed = { authorName: embed.authorName, color: embed.color, description: embed.description, fields: embed.fields, footerText: embed.footerText, timestamp: embed.timestamp, title: embed.title }; if (base.authorName !== null || base.color !== null || base.description !== null || base.fields.length || base.footerText !== null || base.timestamp !== null || base.title !== null) { bases.push(base); indexes.push(index) } })
  const compiled: DiscordDirectRichEmbed[] = layout.embeds.map(() => ({}))
  if (bases.length) compileNormalizedEmbedLayout(bases).forEach((base, index) => { compiled[indexes[index]!] = base })
  return layout.embeds.map((embed, index) => ({ ...compiled[index], ...(embed.authorName === null ? {} : { author: { name: embed.authorName, ...(embed.authorUrl === null ? {} : { url: embed.authorUrl }), ...(embed.authorIconUrl === null ? {} : { icon_url: embed.authorIconUrl }) } }), ...(embed.titleUrl === null ? {} : { url: embed.titleUrl }), ...(embed.imageUrl === null ? {} : { image: { url: embed.imageUrl } }), ...(embed.thumbnailUrl === null ? {} : { thumbnail: { url: embed.thumbnailUrl } }) }))
}
export function compileNormalizedDirectRichEmbedLayout(layout: NormalizedDirectRichEmbedLayout): readonly DiscordDirectRichEmbed[] { try { return freeze(compileUnchecked(canonical(layout))) } catch { return invalid() } }
function text(value: unknown, maximum: number, description = false): string { if (typeof value !== "string" || !description && !value.trim() || value.length > maximum || [...value].length > maximum || (description ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u : /[\p{Cc}]/u).test(value)) invalid(); encodeURIComponent(value); return value }
function uint32(value: unknown): number { if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > DIRECT_RICH_EMBED_LIMITS.uint32Maximum) invalid(); return value }
function reported<T>(row: Data, key: string, parse: (value: unknown) => T): DirectRichEmbedReported<T> { return own(row, key) ? { present: true, value: parse(row[key]) } : { present: false } }
function flags(value: unknown, mask: bigint): number { const number = uint32(value); if ((BigInt(number) & ~mask) !== 0n) invalid(); return number }
function media(value: unknown, response: boolean): { url: string; view: DirectRichEmbedMediaView } {
  const row = record(value, response ? MEDIA_FIELDS : ["url"], ["url"]), url = normalizeDirectRichEmbedUrl(row.url)
  if (own(row, "proxy_url")) normalizeDirectRichEmbedUrl(row.proxy_url)
  if (own(row, "content_type")) text(row.content_type, DIRECT_RICH_EMBED_LIMITS.providerContentTypeCharacters)
  if (own(row, "placeholder")) text(row.placeholder, DIRECT_RICH_EMBED_LIMITS.providerPlaceholderCharacters)
  if (own(row, "description")) text(row.description, DIRECT_RICH_EMBED_LIMITS.providerDescriptionCharacters, true)
  return { url, view: { proxyUrlPresent: own(row, "proxy_url"), width: reported(row, "width", uint32), height: reported(row, "height", uint32), contentTypePresent: own(row, "content_type"), placeholderPresent: own(row, "placeholder"), placeholderVersion: reported(row, "placeholder_version", uint32), descriptionPresent: own(row, "description"), flags: reported(row, "flags", value => flags(value, ANIMATION_MASK)) } }
}
function parseWire(input: unknown, response: boolean): DirectRichEmbedResponseView {
  const values = array(input, DIRECT_RICH_EMBED_LIMITS.embeds), observations: DirectRichEmbedResponseView["observations"][number][] = []
  const layouts = values.map(value => {
    const row = record(value, response ? [...WIRE_FIELDS, "type", "flags"] : WIRE_FIELDS), authored: Data = Object.create(null) as Data
    for (const key of ["color", "description", "fields", "timestamp", "title"]) if (own(row, key)) authored[key] = row[key]
    if (own(row, "type") && row.type !== "rich") invalid()
    const embedFlags = reported(row, "flags", value => value === null ? null : flags(value, CONTAINS_MASK))
    if (own(row, "url")) authored.titleUrl = normalizeDirectRichEmbedUrl(row.url)
    let proxyIcon = false
    if (own(row, "author")) {
      const author = record(row.author, response ? ["name", "url", "icon_url", "proxy_icon_url"] : ["name", "url", "icon_url"], ["name"])
      authored.authorName = author.name
      if (own(author, "url")) authored.authorUrl = normalizeDirectRichEmbedUrl(author.url)
      if (own(author, "icon_url")) authored.authorIconUrl = normalizeDirectRichEmbedUrl(author.icon_url)
      if (own(author, "proxy_icon_url")) { if (!own(author, "icon_url")) invalid(); normalizeDirectRichEmbedUrl(author.proxy_icon_url); proxyIcon = true }
    }
    if (own(row, "footer")) authored.footerText = record(row.footer, ["text"], ["text"]).text
    let image: DirectRichEmbedMediaView | null = null, thumbnail: DirectRichEmbedMediaView | null = null
    if (own(row, "image")) { const parsed = media(row.image, response); authored.imageUrl = parsed.url; image = parsed.view }
    if (own(row, "thumbnail")) { const parsed = media(row.thumbnail, response); authored.thumbnailUrl = parsed.url; thumbnail = parsed.view }
    observations.push({ typePresent: own(row, "type"), flags: embedFlags, authorIconProxyPresent: proxyIcon, image, thumbnail })
    return authored
  })
  return { layout: normalized(layouts), observations }
}
export function assertCompiledDirectRichEmbedLayout(input: unknown): asserts input is readonly DiscordDirectRichEmbed[] {
  try { const captured = captureDirectRichEmbedValue(input), parsed = parseWire(captured, false); if (stableString(captured) !== stableString(compileUnchecked(parsed.layout))) invalid() } catch { invalid() }
}
export function directRichEmbedLayoutsEqual(left: NormalizedDirectRichEmbedLayout, right: NormalizedDirectRichEmbedLayout): boolean { try { return stableString(canonical(left)) === stableString(canonical(right)) } catch { return invalid() } }
function reviewNormalized(layout: NormalizedDirectRichEmbedLayout): DirectRichEmbedReview {
  const bases = layout.embeds.map(embed => ({ ...embed })), destinations: { embedIndex: number; field: DirectRichEmbedUrlField; url: string }[] = []
  layout.embeds.forEach((embed, embedIndex) => { for (const field of URL_FIELDS) if (embed[field] !== null) destinations.push({ embedIndex, field, url: embed[field] }) })
  return freeze({ aggregateCharacters: embedLayoutAggregateCharacters(bases), counts: embedLayoutCounts(bases), layoutBytes: Buffer.byteLength(JSON.stringify(compileUnchecked(layout))), text: embedLayoutText(bases), destinations, warnings: DIRECT_RICH_EMBED_WARNINGS })
}
export function reviewDirectRichEmbedLayout(layout: NormalizedDirectRichEmbedLayout): DirectRichEmbedReview {
  try { return reviewNormalized(canonical(layout)) } catch { return invalid() }
}
export function normalizeDirectRichEmbedAuthoredContent(input: unknown): Readonly<{ embed: Readonly<NormalizedDirectRichEmbed>; review: DirectRichEmbedReview }> {
  try {
    const row = record(captureDirectRichEmbedValue(input), INPUT_FIELDS.filter(key => key !== "timestamp"))
    if (Object.hasOwn(row, "timestamp") || Object.getOwnPropertyDescriptor(Object.prototype, "timestamp")) invalid()
    const layout = normalized([row], true)
    return freeze({ embed: layout.embeds[0]!, review: reviewNormalized(layout) })
  } catch { return invalid() }
}
export function snapshotDirectRichEmbedResponse(embeds: unknown): DirectRichEmbedResponseSnapshot {
  try { const captured = captureDirectRichEmbedValue(embeds), view = freeze(parseWire(captured, true)), witness = freeze({ version: DIRECT_RICH_EMBED_RESPONSE_VERSION, layout: view.layout, embeds: captured }), handle = Object.freeze({}) as DirectRichEmbedResponseSnapshot; RESPONSE_STATE.set(handle, { view, witness }); return handle } catch { return invalid() }
}
function state(snapshot: DirectRichEmbedResponseSnapshot): { view: DirectRichEmbedResponseView; witness: Readonly<Record<string, unknown>> } { if (!snapshot || typeof snapshot !== "object" || types.isProxy(snapshot)) invalid(); const value = RESPONSE_STATE.get(snapshot); if (!value) invalid(); return value }
export function directRichEmbedResponseView(snapshot: DirectRichEmbedResponseSnapshot): DirectRichEmbedResponseView { return state(snapshot).view }
export function directRichEmbedResponseWitness(snapshot: DirectRichEmbedResponseSnapshot): Readonly<Record<string, unknown>> { return state(snapshot).witness }
export function matchDirectRichEmbedResponse(expected: NormalizedDirectRichEmbedLayout, snapshot: DirectRichEmbedResponseSnapshot): boolean { return directRichEmbedLayoutsEqual(expected, state(snapshot).view.layout) }
