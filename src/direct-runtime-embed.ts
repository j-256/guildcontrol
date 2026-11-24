import { types } from "node:util"
import {
  captureDirectRichEmbedValue, normalizeDirectRichEmbedAuthoredContent, normalizeDirectRichEmbedLayout,
  directRichEmbedResponseView, directRichEmbedResponseWitness, matchDirectRichEmbedResponse, directRichEmbedLayoutsEqual,
  type DirectRichEmbedInput, type NormalizedDirectRichEmbed, type NormalizedDirectRichEmbedLayout,
  type DirectRichEmbedReview, type DirectRichEmbedResponseSnapshot,
} from "./direct-rich-embed.js"
import { normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import { stableString } from "./normalize.js"

export const DIRECT_RUNTIME_EMBED_LAYOUT_VERSION = "guildcontrol-direct-runtime-embed-layout.v1"
export const DIRECT_RUNTIME_EMBED_LIMITS = Object.freeze({ embeds: 1 })
export const DIRECT_RUNTIME_EMBED_WARNINGS = Object.freeze([
  "Execution-now is one local clock instant selected during coordinated execution preparation before pending reservation; later safety gates can delay dispatch.",
  "No exact dispatch, provider or delivery time, clock accuracy, maximum delay or rendered timestamp is guaranteed.",
  "The symbolic authored layout byte count excludes its execution timestamp; the concrete body is bounded again before dispatch.",
])
export type DirectRuntimeEmbedInput = Omit<DirectRichEmbedInput, "timestamp">
export type NormalizedDirectRuntimeEmbed = Omit<NormalizedDirectRichEmbed, "timestamp">
export interface NormalizedDirectRuntimeEmbedLayout {
  readonly version: typeof DIRECT_RUNTIME_EMBED_LAYOUT_VERSION
  readonly timestampMode: "execution-now"
  readonly embed: Readonly<NormalizedDirectRuntimeEmbed>
}
export interface DirectRuntimeEmbedReview extends DirectRichEmbedReview { readonly timestampMode: "execution-now" }
const NATIVE_DATE = Date
const DATE_PARSE = Date.parse
const NATIVE_DATE_PROTOTYPE = Date.prototype
const DATE_TIME = Date.prototype.getTime
const DATE_ISO = Date.prototype.toISOString
function invalid(): never { throw new RangeError("Direct runtime embed evidence is invalid or unsupported") }
function safeDateSerialization(): void {
  const constructor = Object.getOwnPropertyDescriptor(globalThis, "Date"), parse = Object.getOwnPropertyDescriptor(NATIVE_DATE, "parse"), iso = Object.getOwnPropertyDescriptor(NATIVE_DATE_PROTOTYPE, "toISOString")
  if (!constructor || !Object.hasOwn(constructor, "value") || constructor.value !== NATIVE_DATE
    || !parse || !Object.hasOwn(parse, "value") || parse.value !== DATE_PARSE
    || !iso || !Object.hasOwn(iso, "value") || iso.value !== DATE_ISO) invalid()
}
function authored(embed: Readonly<NormalizedDirectRuntimeEmbed>): DirectRuntimeEmbedInput {
  return Object.fromEntries(Object.entries(embed).filter(([key, value]) => value !== null && !(key === "fields" && Array.isArray(value) && value.length === 0))) as DirectRuntimeEmbedInput
}
function symbolic(embed: Readonly<NormalizedDirectRichEmbed>): NormalizedDirectRuntimeEmbedLayout {
  const content = Object.fromEntries(Object.entries(embed).filter(([key]) => key !== "timestamp")) as unknown as NormalizedDirectRuntimeEmbed
  return captureDirectRichEmbedValue({ version: DIRECT_RUNTIME_EMBED_LAYOUT_VERSION, timestampMode: "execution-now" as const, embed: content })
}
export function normalizeDirectRuntimeEmbedLayout(input: unknown): NormalizedDirectRuntimeEmbedLayout {
  try { return symbolic(normalizeDirectRichEmbedAuthoredContent(input).embed) } catch { return invalid() }
}
function canonical(input: NormalizedDirectRuntimeEmbedLayout): NormalizedDirectRuntimeEmbedLayout {
  const value = captureDirectRichEmbedValue(input)
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join("\0") !== "embed\0timestampMode\0version"
    || value.version !== DIRECT_RUNTIME_EMBED_LAYOUT_VERSION || value.timestampMode !== "execution-now"
    || !value.embed || typeof value.embed !== "object" || Array.isArray(value.embed)) invalid()
  const result = normalizeDirectRuntimeEmbedLayout(authored(value.embed))
  if (stableString(result) !== stableString(value)) invalid()
  return result
}
export function reviewDirectRuntimeEmbedLayout(layout: NormalizedDirectRuntimeEmbedLayout): DirectRuntimeEmbedReview {
  try {
    const value = canonical(layout), review = normalizeDirectRichEmbedAuthoredContent(authored(value.embed)).review
    return captureDirectRichEmbedValue({ ...review, timestampMode: "execution-now" as const, warnings: [...review.warnings, ...DIRECT_RUNTIME_EMBED_WARNINGS] })
  } catch { return invalid() }
}
export function resolveDirectRuntimeEmbedLayout(layout: NormalizedDirectRuntimeEmbedLayout, at: Date): NormalizedDirectRichEmbedLayout {
  try {
    const value = canonical(layout)
    safeDateSerialization()
    if (!at || typeof at !== "object" || types.isProxy(at) || !types.isDate(at)
      || Object.getPrototypeOf(at) !== NATIVE_DATE_PROTOTYPE || Reflect.ownKeys(at).length
      || !Number.isFinite(DATE_TIME.call(at))) invalid()
    const timestamp = DATE_ISO.call(at)
    return normalizeDirectRichEmbedLayout([{ ...authored(value.embed), timestamp }])
  } catch { return invalid() }
}
export function candidateDirectRuntimeEmbedLayout(layout: NormalizedDirectRuntimeEmbedLayout, snapshot: DirectRichEmbedResponseSnapshot): NormalizedDirectRichEmbedLayout | null {
  try {
    safeDateSerialization()
    const value = canonical(layout), view = directRichEmbedResponseView(snapshot), raw = directRichEmbedResponseWitness(snapshot).embeds
    if (!Array.isArray(raw) || raw.length !== DIRECT_RUNTIME_EMBED_LIMITS.embeds || view.layout.embeds.length !== DIRECT_RUNTIME_EMBED_LIMITS.embeds) return null
    const descriptor = Object.getOwnPropertyDescriptor(raw[0], "timestamp"), timestamp = view.layout.embeds[0]!.timestamp
    if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable || typeof descriptor.value !== "string" || timestamp === null
      || normalizeExactIsoTimestamp(descriptor.value) !== timestamp) return null
    const candidate = normalizeDirectRichEmbedLayout([{ ...authored(value.embed), timestamp }])
    return matchDirectRichEmbedResponse(candidate, snapshot) ? candidate : null
  } catch { return invalid() }
}
export function matchDirectRuntimeEmbedResponse(layout: NormalizedDirectRuntimeEmbedLayout, effective: NormalizedDirectRichEmbedLayout, snapshot: DirectRichEmbedResponseSnapshot): boolean {
  try {
    const candidate = candidateDirectRuntimeEmbedLayout(layout, snapshot)
    return candidate !== null && directRichEmbedLayoutsEqual(effective, candidate)
  } catch { return invalid() }
}
