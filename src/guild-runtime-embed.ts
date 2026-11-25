import { types } from "node:util"
import {
  GUILD_RICH_EMBED_LIMITS, captureGuildRichEmbedValue, normalizeGuildRichEmbedLayout,
  compileNormalizedGuildRichEmbedLayout, guildRichEmbedLayoutsEqual, guildRichEmbedResponseView, guildRichEmbedResponseWitness,
  matchGuildRichEmbedResponse, reviewGuildRichEmbedLayout, type GuildRichEmbedResponseSnapshot,
  type GuildRichEmbedInput, type NormalizedGuildRichEmbed, type NormalizedGuildRichEmbedLayout,
} from "./guild-rich-embed.js"
import { normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import { stableString } from "./normalize.js"

export const GUILD_RUNTIME_EMBED_LAYOUT_VERSION = "guildcontrol-guild-runtime-embed-layout.v1"
export const GUILD_RUNTIME_EMBED_WARNINGS = Object.freeze([
  "Execution-now uses one local clock instant for all selected embeds during coordinated execution preparation before pending reservation. Later safety checks can delay dispatch.",
  "The selected instant does not guarantee exact dispatch, provider or delivery time, clock accuracy, maximum delay or rendered timestamp.",
  "Symbolic byte counts omit runtime timestamps. The complete concrete body is bounded again before dispatch.",
])

const EXECUTION_NOW = "execution-now"
const VALIDATION_TIMESTAMP = "1970-01-01T00:00:00.000Z"
const NATIVE_DATE = Date
const DATE_PROTOTYPE = NATIVE_DATE.prototype
const DATE_PARSE = NATIVE_DATE.parse
const DATE_TIME = DATE_PROTOTYPE.getTime
const DATE_ISO = DATE_PROTOTYPE.toISOString

export type GuildRuntimeEmbedInput = Omit<GuildRichEmbedInput, "timestamp"> & (
  { timestampMode: typeof EXECUTION_NOW; timestamp?: never } |
  { timestamp?: string; timestampMode?: never }
)

type TimestampInstruction = { kind: "none" } | { kind: "literal"; value: string } | { kind: typeof EXECUTION_NOW }

export interface NormalizedGuildRuntimeEmbedLayout {
  readonly version: typeof GUILD_RUNTIME_EMBED_LAYOUT_VERSION
  readonly embeds: readonly {
    readonly embed: Readonly<Omit<NormalizedGuildRichEmbed, "timestamp">>
    readonly timestamp: Readonly<TimestampInstruction>
  }[]
}

function invalid(): never {
  throw new RangeError("Guild runtime embed evidence is invalid or unavailable")
}

function safeDateIntrinsics(): void {
  const constructor = Object.getOwnPropertyDescriptor(globalThis, "Date")
  const parse = Object.getOwnPropertyDescriptor(NATIVE_DATE, "parse")
  const time = Object.getOwnPropertyDescriptor(DATE_PROTOTYPE, "getTime")
  const iso = Object.getOwnPropertyDescriptor(DATE_PROTOTYPE, "toISOString")
  if (!constructor || !Object.hasOwn(constructor, "value") || constructor.value !== NATIVE_DATE
    || !parse || !Object.hasOwn(parse, "value") || parse.value !== DATE_PARSE
    || !time || !Object.hasOwn(time, "value") || time.value !== DATE_TIME
    || !iso || !Object.hasOwn(iso, "value") || iso.value !== DATE_ISO) invalid()
}

type Data = Record<string, unknown>

function row(value: unknown): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid()
  return value as Data
}

function embedRows(value: unknown): readonly unknown[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > GUILD_RICH_EMBED_LIMITS.embeds) invalid()
  return value
}

export function captureGuildRuntimeEmbedValue<T>(input: T): T {
  try { return captureGuildRichEmbedValue(input) } catch { return invalid() }
}

function normalize(input: unknown): {
  layout: NormalizedGuildRuntimeEmbedLayout
  validationLayout: NormalizedGuildRichEmbedLayout
} {
  safeDateIntrinsics()
  const runtimeIndexes = new Set<number>()
  const authored = embedRows(captureGuildRuntimeEmbedValue(input)).map((value, index) => {
    const source = row(value)
    for (const key of ["timestamp", "timestampMode"]) {
      if (!Object.hasOwn(source, key) && Object.getOwnPropertyDescriptor(Object.prototype, key)) invalid()
    }
    const { timestampMode, ...embed } = source
    if (Object.hasOwn(source, "timestampMode")) {
      if (timestampMode !== EXECUTION_NOW || Object.hasOwn(source, "timestamp")) invalid()
      runtimeIndexes.add(index)
      return { ...embed, timestamp: VALIDATION_TIMESTAMP }
    }
    return embed
  })
  if (runtimeIndexes.size === 0) invalid()
  const validationLayout = normalizeGuildRichEmbedLayout(authored)
  const layout = captureGuildRuntimeEmbedValue<NormalizedGuildRuntimeEmbedLayout>({
    version: GUILD_RUNTIME_EMBED_LAYOUT_VERSION,
    embeds: validationLayout.embeds.map(({ timestamp, ...embed }, index) => ({
      embed,
      timestamp: runtimeIndexes.has(index) ? { kind: EXECUTION_NOW } : timestamp === null ? { kind: "none" } : { kind: "literal", value: timestamp },
    })),
  })
  return { layout, validationLayout }
}

export function normalizeGuildRuntimeEmbedLayout(input: unknown): NormalizedGuildRuntimeEmbedLayout {
  try { return normalize(input).layout } catch { return invalid() }
}

function authoredEmbed(value: unknown): Data {
  const embed = row(value)
  return Object.fromEntries(Object.entries(embed).filter(([key, value]) =>
    value !== null && !(key === "fields" && Array.isArray(value) && value.length === 0)))
}

function canonical(input: NormalizedGuildRuntimeEmbedLayout): ReturnType<typeof normalize> {
  const captured = row(captureGuildRuntimeEmbedValue(input))
  if (captured.version !== GUILD_RUNTIME_EMBED_LAYOUT_VERSION) invalid()
  const authored = embedRows(captured.embeds).map(value => {
    const item = row(value)
    const embed = authoredEmbed(item.embed)
    const timestamp = row(item.timestamp)
    switch (timestamp.kind) {
      case EXECUTION_NOW: return { ...embed, timestampMode: EXECUTION_NOW }
      case "literal": return { ...embed, timestamp: timestamp.value }
      case "none": return embed
      default: return invalid()
    }
  })
  const result = normalize(authored)
  if (stableString(captured) !== stableString(result.layout)) invalid()
  return result
}

export function guildRuntimeEmbedLayoutsEqual(left: NormalizedGuildRuntimeEmbedLayout, right: NormalizedGuildRuntimeEmbedLayout): boolean {
  try { return stableString(canonical(left).layout) === stableString(canonical(right).layout) }
  catch { return invalid() }
}

function concrete(layout: NormalizedGuildRuntimeEmbedLayout, instant: string): NormalizedGuildRichEmbedLayout {
  return normalizeGuildRichEmbedLayout(layout.embeds.map(({ embed, timestamp }) => {
    const authored = authoredEmbed(embed)
    if (timestamp.kind === EXECUTION_NOW) return { ...authored, timestamp: instant }
    if (timestamp.kind === "literal") return { ...authored, timestamp: timestamp.value }
    return authored
  }))
}

export function resolveGuildRuntimeEmbedLayout(layout: NormalizedGuildRuntimeEmbedLayout, at: Date): NormalizedGuildRichEmbedLayout {
  try {
    const { layout: normalized } = canonical(layout)
    if (!at || typeof at !== "object" || types.isProxy(at) || !types.isDate(at)
      || Object.getPrototypeOf(at) !== DATE_PROTOTYPE || Reflect.ownKeys(at).length !== 0
      || !Number.isFinite(DATE_TIME.call(at))) invalid()
    return concrete(normalized, DATE_ISO.call(at))
  } catch { return invalid() }
}

function layoutReview(value: NormalizedGuildRuntimeEmbedLayout) {
  const { layout, validationLayout } = canonical(value)
  const shared = reviewGuildRichEmbedLayout(validationLayout)
  const wire = compileNormalizedGuildRichEmbedLayout(validationLayout)
  const runtimeTimestampEmbedIndexes: number[] = []
  const timestampLines = layout.embeds.map(({ timestamp }, index) => {
    if (timestamp.kind === EXECUTION_NOW) runtimeTimestampEmbedIndexes.push(index)
    return `Embed ${index + 1} timestamp: ${timestamp.kind === "literal" ? timestamp.value : timestamp.kind}`
  })
  const symbolicWire = wire.map((embed, index) => {
    if (layout.embeds[index]!.timestamp.kind !== EXECUTION_NOW) return embed
    const { timestamp: _timestamp, ...untimed } = embed
    return untimed
  })
  const review = {
    ...shared,
    layoutBytes: Buffer.byteLength(JSON.stringify(symbolicWire)),
    text: [shared.text, ...timestampLines].filter(Boolean).join("\n"),
    warnings: [...shared.warnings, ...GUILD_RUNTIME_EMBED_WARNINGS],
    runtimeTimestampEmbedIndexes,
  }
  return { layout, symbolicWire, review }
}

export function reviewGuildRuntimeEmbedLayout(layout: NormalizedGuildRuntimeEmbedLayout) {
  try { return captureGuildRuntimeEmbedValue(layoutReview(layout).review) } catch { return invalid() }
}

export function reviewGuildRuntimeEmbedPresentation(layout: NormalizedGuildRuntimeEmbedLayout, caption: string) {
  try {
    if (typeof caption !== "string" || caption.length > GUILD_RICH_EMBED_LIMITS.contentCharacters) invalid()
    encodeURIComponent(caption)
    const { layout: normalized, symbolicWire, review } = layoutReview(layout)
    const requestBytes = Buffer.byteLength(JSON.stringify({ content: caption, embeds: symbolicWire }))
    if (requestBytes > GUILD_RICH_EMBED_LIMITS.requestBytes) invalid()
    const embeds: readonly (NormalizedGuildRichEmbed & { timestampMode?: typeof EXECUTION_NOW })[] = normalized.embeds.map(({ embed, timestamp }) => {
      if (timestamp.kind === EXECUTION_NOW) return { ...embed, timestamp: null, timestampMode: EXECUTION_NOW }
      return { ...embed, timestamp: timestamp.kind === "literal" ? timestamp.value : null }
    })
    return captureGuildRuntimeEmbedValue({
      presentation: { content: caption || null, embeds },
      preview: `Content: ${JSON.stringify(caption)}\n${review.text}`,
      requestBytes,
      requestBytesBasis: "symbolic-content-and-embeds-excludes-runtime-timestamps" as const,
      aggregateCharacters: review.aggregateCharacters,
      contentCharacters: [...caption].length,
      counts: review.counts,
      runtimeTimestampEmbedIndexes: review.runtimeTimestampEmbedIndexes,
    })
  } catch { return invalid() }
}

function hasExactTimestamp(value: unknown, expected: string | null): boolean {
  const embed = row(value)
  const descriptor = Object.getOwnPropertyDescriptor(embed, "timestamp")
  if (expected === null) return descriptor === undefined && !("timestamp" in embed)
  if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable || typeof descriptor.value !== "string") return false
  try { return normalizeExactIsoTimestamp(descriptor.value) === expected } catch { return false }
}

export function candidateGuildRuntimeEmbedLayout(
  value: NormalizedGuildRuntimeEmbedLayout, snapshot: GuildRichEmbedResponseSnapshot,
): NormalizedGuildRichEmbedLayout | null {
  try {
    const { layout } = canonical(value)
    const observed = guildRichEmbedResponseView(snapshot).layout.embeds
    const raw: unknown = guildRichEmbedResponseWitness(snapshot).embeds
    if (!Array.isArray(raw) || raw.length !== layout.embeds.length || observed.length !== layout.embeds.length) return null
    const firstRuntime = layout.embeds.findIndex(({ timestamp }) => timestamp.kind === EXECUTION_NOW)
    const instant = observed[firstRuntime]!.timestamp
    if (instant === null) return null
    const candidate = concrete(layout, instant)
    // The shared matcher works at millisecond precision, so prove the raw timestamp fields first
    if (!candidate.embeds.every((embed, index) => hasExactTimestamp(raw[index], embed.timestamp))) return null
    return matchGuildRichEmbedResponse(candidate, snapshot) ? candidate : null
  } catch { return invalid() }
}

export function matchGuildRuntimeEmbedResponse(
  layout: NormalizedGuildRuntimeEmbedLayout, effective: NormalizedGuildRichEmbedLayout, snapshot: GuildRichEmbedResponseSnapshot,
): boolean {
  try {
    const candidate = candidateGuildRuntimeEmbedLayout(layout, snapshot)
    if (candidate === null) {
      compileNormalizedGuildRichEmbedLayout(effective)
      return false
    }
    return guildRichEmbedLayoutsEqual(effective, candidate)
  } catch { return invalid() }
}
