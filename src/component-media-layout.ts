import { COMPONENT_MEDIA_LABEL_PATTERN, componentMediaFilename, componentMediaUploadDescription, isComponentMediaEmojiName } from "./component-media-validation.js"
import { isAbsolute } from "node:path"
import { URL } from "node:url"
import { types } from "node:util"
import { COMPONENT_LAYOUT_LIMITS, DISCORD_COMPONENT_TYPES, DISCORD_SEPARATOR_SPACING, type ComponentSeparatorSpacing } from "./component-layout.js"
import { COMPONENT_LINK_LIMITS } from "./component-link.js"
import { CONNECTOR_LIMITS, DISCORD_LIMITS } from "./constants.js"
import { DIRECT_RICH_EMBED_LIMITS, normalizeDirectRichEmbedUrl } from "./direct-rich-embed.js"
import { canonicalDiscordNotificationUserIds, discordMentionedUserIds } from "./message-safety.js"
import { stableString } from "./normalize.js"
import { DISCORD_REQUEST_BUTTON_STYLES, REQUEST_BUTTON_LIMITS, REQUEST_BUTTON_STYLES, type RequestButtonStyle } from "./request-button.js"
import { canonicalSilentEmbedPublicationId } from "./silent-embed-publication.js"

export const COMPONENT_MEDIA_LAYOUT_VERSION = "guildcontrol-component-media-layout.v1"
export const COMPONENT_MEDIA_DISPLAY_VERSION = "guildcontrol-component-media-display.v1"
export const COMPONENT_MEDIA_BUTTON_VERSION = "gcm1"
export const COMPONENT_MEDIA_LIMITS = Object.freeze({
  ...COMPONENT_LAYOUT_LIMITS,
  attachments: DISCORD_LIMITS.channelMessageFiles,
  galleryItems: 10,
  sectionTextDisplays: 3,
  buttonsPerRow: COMPONENT_LINK_LIMITS.buttonsPerRow,
  urlCharacters: DIRECT_RICH_EMBED_LIMITS.urlCharacters,
  descriptionCharacters: DISCORD_LIMITS.attachmentDescriptionCharacters,
  filenameCharacters: DISCORD_LIMITS.attachmentFilenameCharacters,
  refCharacters: 32,
  pathCharacters: CONNECTOR_LIMITS.attachmentPathCharacters,
  responseBytes: DIRECT_RICH_EMBED_LIMITS.responseBytes,
  captureBytes: 1_048_576,
  captureNodes: 32_768,
  captureDepth: 24,
  captureArray: 1_000,
  captureKeys: 128,
  buttonTokenBytes: 16,
})
const LIMIT = COMPONENT_MEDIA_LIMITS
const TYPE = { ...DISCORD_COMPONENT_TYPES, section: 9, thumbnail: 11, gallery: 12, file: 13 } as const
const LINK_STYLE = 5
const MAX_COLOR = 0xff_ff_ff
const MAX_INT32 = 0x7f_ff_ff_ff
const ATTACHMENT_PREFIX = "attachment://"
const CDN_PREFIX = "https://cdn.discordapp.com/attachments/"
const TEXT_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u
const SINGLE_LINE = /[\n\r\u2028\u2029]/u

export type ComponentMediaSourceInput = { readonly kind: "remote"; readonly url: string } | { readonly kind: "attachment"; readonly ref: string }
export type ComponentMediaResolvedSource = { readonly kind: "remote"; readonly url: string } | { readonly kind: "attachment"; readonly filename: string }
export type ComponentMediaTextInput = { readonly kind: "text"; readonly content: string }
export type ComponentMediaSeparatorInput = { readonly kind: "separator"; readonly divider?: boolean; readonly spacing?: ComponentSeparatorSpacing }
type UnicodeEmoji = { readonly kind: "unicode"; readonly name: string }
type LinkPresentation = { readonly label: string; readonly emoji?: UnicodeEmoji }
  | { readonly label?: never; readonly emoji: UnicodeEmoji }
type LinkFields = LinkPresentation & { readonly url: string; readonly disabled?: boolean }
type RequestFields = { readonly label: string; readonly style?: RequestButtonStyle; readonly disabled?: boolean; readonly emoji?: UnicodeEmoji }
export type ComponentMediaLinkButtonInput = LinkFields & { readonly kind: "link-button" }
export type ComponentMediaRequestButtonInput = RequestFields & { readonly kind: "request-button" }
type ItemInput = { readonly media: ComponentMediaSourceInput; readonly description?: string | null; readonly spoiler?: boolean }
export type ComponentMediaThumbnailInput = ItemInput & { readonly kind: "thumbnail" }
export type ComponentMediaSectionInput = { readonly kind: "section"; readonly components: readonly ComponentMediaTextInput[]; readonly accessory: ComponentMediaThumbnailInput | ComponentMediaLinkButtonInput | ComponentMediaRequestButtonInput }
export type ComponentMediaGalleryInput = { readonly kind: "media-gallery"; readonly items: readonly ItemInput[] }
export type ComponentMediaFileInput = { readonly kind: "file"; readonly media: Extract<ComponentMediaSourceInput, { kind: "attachment" }>; readonly spoiler?: boolean }
export type ComponentMediaLinkRowInput = { readonly kind: "link-row"; readonly buttons: readonly LinkFields[] }
export type ComponentMediaRequestRowInput = { readonly kind: "request-row"; readonly buttons: readonly RequestFields[] }
type ChildInput = ComponentMediaTextInput | ComponentMediaSeparatorInput | ComponentMediaSectionInput | ComponentMediaGalleryInput | ComponentMediaFileInput | ComponentMediaLinkRowInput | ComponentMediaRequestRowInput
export type ComponentMediaContainerInput = { readonly kind: "container"; readonly components: readonly ChildInput[]; readonly accentColor?: number; readonly spoiler?: boolean }
export type ComponentMediaLayoutInput = ChildInput | ComponentMediaContainerInput
export type ComponentMediaAttachmentDeclaration =
  | { readonly kind: "upload"; readonly ref: string; readonly filePath: string; readonly filename: string; readonly description?: string }
  | { readonly kind: "retain"; readonly ref: string; readonly attachmentId: string }
export type ComponentMediaIntentInput = { readonly components: readonly ComponentMediaLayoutInput[]; readonly attachments?: readonly ComponentMediaAttachmentDeclaration[] }
type Source = ComponentMediaSourceInput | ComponentMediaResolvedSource
type Item<S> = { readonly media: S; readonly description: string | null; readonly spoiler: boolean }
type LinkButton = LinkFields & { readonly disabled: boolean }
type RequestButton = RequestFields & { readonly style: RequestButtonStyle; readonly disabled: boolean }
type Accessory<S> = (Item<S> & { readonly kind: "thumbnail" }) | (LinkButton & { readonly kind: "link-button" }) | (RequestButton & { readonly kind: "request-button" })
type Child<S> =
  | ComponentMediaTextInput | Required<ComponentMediaSeparatorInput>
  | { readonly kind: "section"; readonly components: readonly ComponentMediaTextInput[]; readonly accessory: Accessory<S> }
  | { readonly kind: "media-gallery"; readonly items: readonly Item<S>[] }
  | { readonly kind: "file"; readonly media: Extract<S, { kind: "attachment" }>; readonly spoiler: boolean }
  | { readonly kind: "link-row"; readonly buttons: readonly LinkButton[] }
  | { readonly kind: "request-row"; readonly buttons: readonly RequestButton[] }
type Node<S> = Child<S> | { readonly kind: "container"; readonly accentColor: number | null; readonly spoiler: boolean; readonly components: readonly Child<S>[] }
export type ComponentMediaResolvedNode = Node<ComponentMediaResolvedSource>
export type ComponentMediaSymbolicNode = Node<ComponentMediaSourceInput>
export type ComponentMediaOccurrence<S extends Source> = { readonly path: string; readonly source: S }
export type ComponentMediaBinding = { readonly ref: string; readonly filename: string }
function counts(topLevel: number) {
  return { topLevel, total: 0, actionRows: 0, containers: 0, linkButtons: 0, requestButtons: 0, separators: 0, textDisplays: 0, sections: 0, thumbnails: 0, mediaGalleries: 0, galleryItems: 0, files: 0, mediaOccurrences: 0 }
}
export type ComponentMediaCounts = Readonly<ReturnType<typeof counts>>
export interface NormalizedComponentMediaIntent {
  readonly version: typeof COMPONENT_MEDIA_LAYOUT_VERSION
  readonly components: readonly ComponentMediaSymbolicNode[]
  readonly attachments: readonly ComponentMediaAttachmentDeclaration[]
  readonly occurrences: readonly ComponentMediaOccurrence<ComponentMediaSourceInput>[]
  readonly counts: ComponentMediaCounts
  readonly textCharacters: number
  readonly symbolicBytes: number
}
export interface ResolvedComponentMediaLayout {
  readonly version: typeof COMPONENT_MEDIA_LAYOUT_VERSION
  readonly components: readonly ComponentMediaResolvedNode[]
  readonly bindings: readonly ComponentMediaBinding[]
  readonly occurrences: readonly ComponentMediaOccurrence<ComponentMediaResolvedSource>[]
}
export interface ComponentMediaDisplay {
  readonly version: typeof COMPONENT_MEDIA_DISPLAY_VERSION
  readonly components: readonly ComponentMediaResolvedNode[]
}

type Data = Record<string, unknown>
function invalid(): never { throw new RangeError("Discord component media evidence is invalid or unavailable") }

function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

function safeAncestors(): void {
  if (Object.getPrototypeOf(Object.prototype) !== null || Object.getPrototypeOf(Array.prototype) !== Object.prototype
    || Object.hasOwn(Object.prototype, "toJSON") || Object.hasOwn(Array.prototype, "toJSON")) invalid()
}

function capture<T>(value: T, maximumBytes: number): T {
  safeAncestors()
  let nodes = 0
  let bytes = 0
  const active = new Set<object>()
  function charge(value: string): void {
    if (value.length > maximumBytes - bytes) invalid()
    bytes += Buffer.byteLength(value)
    if (bytes > maximumBytes) invalid()
    encodeURIComponent(value)
  }
  function copy(value: unknown, depth: number): unknown {
    if (++nodes > LIMIT.captureNodes || depth > LIMIT.captureDepth) invalid()
    if (value === null || typeof value === "boolean") return value
    if (typeof value === "string") { charge(value); return value }
    if (typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0)) return value
    if (typeof value !== "object" || types.isProxy(value) || active.has(value)) invalid()
    const array = Array.isArray(value)
    const proto = Object.getPrototypeOf(value)
    if (array ? proto !== Array.prototype : proto !== null && proto !== Object.prototype) invalid()
    if (!array && !Object.hasOwn(value, "layoutFormat") && "layoutFormat" in value) invalid()
    const keys = Reflect.ownKeys(value)
    for (const key in value) if (!Object.hasOwn(value, key)) invalid()
    active.add(value)
    const read = (key: string): unknown => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) invalid()
      return copy(descriptor.value, depth + 1)
    }
    let result: Data | unknown[]
    if (array) {
      if (value.length > LIMIT.captureArray || keys.length !== value.length + 1) invalid()
      result = Array.from({ length: value.length }, (_, index) => read(String(index)))
    } else {
      if (keys.length > LIMIT.captureKeys) invalid()
      result = Object.create(null) as Data
      for (const key of keys) {
        if (typeof key !== "string" || key === "toJSON" || key === "__proto__") invalid()
        charge(key)
        result[key] = read(key)
      }
    }
    active.delete(value)
    return Object.freeze(result)
  }
  const result = copy(value, 0)
  if (Buffer.byteLength(JSON.stringify(result)) > maximumBytes) invalid()
  return result as T
}

export function captureComponentMediaValue<T>(value: T): T {
  try { return capture(value, LIMIT.captureBytes) } catch { return invalid() }
}

export function hasComponentMediaSelection(value: unknown): boolean {
  try {
    safeAncestors()
    if (!value || typeof value !== "object" || types.isProxy(value) || Array.isArray(value)) invalid()
    const proto = Object.getPrototypeOf(value)
    if (proto !== null && proto !== Object.prototype || !Object.hasOwn(value, "layoutFormat") && "layoutFormat" in value) invalid()
    const captured = captureComponentMediaValue(value)
    return Object.hasOwn(captured, "layoutFormat")
  } catch { return invalid() }
}

export function canonicalComponentMediaId(value: unknown): string {
  try { return canonicalSilentEmbedPublicationId(value) } catch { return invalid() }
}

export function normalizeComponentMediaUrl(value: unknown): string {
  try { return normalizeDirectRichEmbedUrl(value) } catch { return invalid() }
}

export function normalizeComponentMediaOrigin(value: unknown): string {
  const url = new URL(normalizeComponentMediaUrl(value))
  if (value !== url.origin || url.hostname.includes("*")) invalid()
  return url.origin
}

function object(value: unknown): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid()
  return value as Data
}

function fields(value: unknown, required: readonly string[], optional: readonly string[] = []): Data {
  const row = object(value)
  if (required.some(key => !Object.hasOwn(row, key)) || Object.keys(row).some(key => !required.includes(key) && !optional.includes(key))) invalid()
  if (optional.some(key => !Object.hasOwn(row, key) && Object.hasOwn(Object.prototype, key))) invalid()
  return row
}

function list(value: unknown, max: number, min = 1): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) invalid()
  return value
}

function integer(value: unknown, max = MAX_INT32): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) invalid()
  return value
}
function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") invalid()
  return value
}
function flag(value: unknown, fallback = false): boolean { return value === undefined ? fallback : boolean(value) }
function string(value: unknown, max: number): string {
  if (typeof value !== "string" || [...value].length > max || TEXT_CONTROL.test(value)) invalid()
  return value
}
function description(value: unknown): string | null {
  return value === undefined || value === null ? null : string(value, LIMIT.descriptionCharacters)
}
function refName(value: unknown): string {
  if (typeof value !== "string" || value.length > LIMIT.refCharacters || !/^[A-Za-z][A-Za-z0-9_-]*$/u.test(value)) invalid()
  return value
}
function nameKey(value: string): string { return value.normalize("NFKC").toLocaleLowerCase("en-US") }
function unique(seen: Set<string>, key: string): void {
  if (seen.has(key)) invalid()
  seen.add(key)
}
function symbolicSource(value: unknown): ComponentMediaSourceInput {
  const row = object(value)
  if (row.kind === "attachment") {
    fields(row, ["kind", "ref"])
    return { kind: row.kind, ref: refName(row.ref) }
  }
  if (row.kind !== "remote") invalid()
  fields(row, ["kind", "url"])
  return { kind: row.kind, url: normalizeComponentMediaUrl(row.url) }
}
function resolvedSource(value: unknown): ComponentMediaResolvedSource {
  if (object(value).kind === "attachment") {
    const row = fields(value, ["kind", "filename"])
    return { kind: "attachment", filename: componentMediaFilename(row.filename, true) }
  }
  const source = symbolicSource(value)
  if (source.kind !== "remote") invalid()
  return source
}

function label(value: unknown, hasEmoji: boolean): string {
  const text = string(value, COMPONENT_LINK_LIMITS.labelCharacters)
  if (hasEmoji ? !COMPONENT_MEDIA_LABEL_PATTERN.test(text) : !text.trim() || SINGLE_LINE.test(text)) invalid()
  return text
}
function linkUrl(value: unknown): string {
  if (typeof value !== "string" || !value || value.trim() !== value || /[\p{Cc}\u2028\u2029]/u.test(value)) invalid()
  const url = new URL(value)
  if (url.protocol !== "https:" || url.username || url.password || url.href.length > COMPONENT_LINK_LIMITS.urlCharacters) invalid()
  return url.href
}
function selectedEmoji(value: unknown): UnicodeEmoji {
  const row = fields(value, ["kind", "name"])
  if (row.kind !== "unicode" || !isComponentMediaEmojiName(row.name)) invalid()
  return { kind: "unicode", name: row.name }
}

function link(row: Data): LinkButton {
  const emoji = row.emoji === undefined ? undefined : selectedEmoji(row.emoji)
  if (row.label !== undefined) {
    return { label: label(row.label, emoji !== undefined), url: linkUrl(row.url), disabled: flag(row.disabled), ...(emoji === undefined ? {} : { emoji }) }
  }
  if (emoji === undefined) invalid()
  return { url: linkUrl(row.url), disabled: flag(row.disabled), emoji }
}
function request(row: Data): RequestButton {
  const style = row.style === undefined ? "secondary" : row.style
  if (!REQUEST_BUTTON_STYLES.includes(style as RequestButtonStyle)) invalid()
  const emoji = row.emoji === undefined ? undefined : selectedEmoji(row.emoji)
  return { label: label(row.label, emoji !== undefined), style: style as RequestButtonStyle, disabled: flag(row.disabled), ...(emoji === undefined ? {} : { emoji }) }
}

export interface ComponentMediaButtonDescriptor {
  readonly index: number
  readonly path: string
  readonly label: string
  readonly style: RequestButtonStyle
  readonly disabled: boolean
}

function analyze<S extends Source>(value: unknown, parseSource: (value: unknown) => S, mode: "input" | "normalized" | "observed") {
  const nodes = list(value, LIMIT.components)
  const count = counts(nodes.length)
  const occurrences: ComponentMediaOccurrence<S>[] = []
  const texts: string[] = []
  const linkUrls: string[] = []
  const requestButtons: ComponentMediaButtonDescriptor[] = []
  let textCharacters = 0
  let altTextCharacters = 0
  function add(key: keyof Omit<typeof count, "total" | "topLevel" | "galleryItems" | "mediaOccurrences">): void {
    count[key]++
    if (++count.total > LIMIT.components) invalid()
  }
  function source(raw: unknown, path: string): S {
    const media = parseSource(raw)
    occurrences.push({ path, source: media })
    count.mediaOccurrences++
    return media
  }
  function item(row: Data, path: string): Item<S> {
    const alt = description(row.description)
    if (alt === "" && mode !== "observed") invalid()
    altTextCharacters += alt === null ? 0 : [...alt].length
    return { media: source(row.media, path + ".media"), description: alt, spoiler: flag(row.spoiler) }
  }
  function text(raw: unknown): ComponentMediaTextInput {
    const row = fields(raw, ["kind", "content"])
    if (row.kind !== "text") invalid()
    add("textDisplays")
    const content = string(row.content, LIMIT.textCharacters)
    textCharacters += [...content].length
    if (!content.trim() || textCharacters > LIMIT.textCharacters) invalid()
    texts.push(content)
    return { kind: "text", content }
  }
  function linkFields(row: Data): LinkButton {
    add("linkButtons")
    const button = link(row)
    linkUrls.push(button.url)
    return button
  }
  function requestFields(row: Data, path: string): RequestButton {
    add("requestButtons")
    const button = request(row)
    requestButtons.push({ index: requestButtons.length, path, label: button.label, style: button.style, disabled: button.disabled })
    return button
  }
  function accessory(raw: unknown, path: string): Accessory<S> {
    const row = object(raw)
    switch (row.kind) {
      case "link-button":
        fields(row, ["kind", "url"], ["label", "disabled", "emoji"])
        return { kind: row.kind, ...linkFields(row) }
      case "request-button":
        fields(row, ["kind", "label"], ["style", "disabled", "emoji"])
        return { kind: row.kind, ...requestFields(row, path) }
      case "thumbnail":
        fields(row, ["kind", "media"], ["description", "spoiler"])
        add("thumbnails")
        return { kind: row.kind, ...item(row, path) }
      default: return invalid()
    }
  }
  function child(raw: unknown, path: string): Child<S> {
    const row = object(raw)
    switch (row.kind) {
      case "text": return text(row)
      case "separator": {
        fields(row, ["kind"], ["spacing", "divider"])
        add("separators")
        const spacing = row.spacing === undefined ? "small" : row.spacing
        if (spacing !== "small" && spacing !== "large") invalid()
        return { kind: row.kind, spacing, divider: flag(row.divider, true) }
      }
      case "link-row":
        fields(row, ["kind", "buttons"])
        add("actionRows")
        return { kind: row.kind, buttons: list(row.buttons, LIMIT.buttonsPerRow).map(raw => linkFields(fields(raw, ["url"], ["label", "disabled", "emoji"]))) }
      case "request-row":
        fields(row, ["kind", "buttons"])
        add("actionRows")
        return { kind: row.kind, buttons: list(row.buttons, LIMIT.buttonsPerRow).map((raw, i) => requestFields(fields(raw, ["label"], ["style", "disabled", "emoji"]), path + ".buttons[" + i + "]")) }
      case "section":
        fields(row, ["kind", "components", "accessory"])
        add("sections")
        return { kind: row.kind, components: list(row.components, LIMIT.sectionTextDisplays).map(text), accessory: accessory(row.accessory, path + ".accessory") }
      case "media-gallery": {
        fields(row, ["kind", "items"])
        add("mediaGalleries")
        const items = list(row.items, LIMIT.galleryItems).map((raw, i) => item(fields(raw, ["media"], ["description", "spoiler"]), path + ".items[" + i + "]"))
        count.galleryItems += items.length
        return { kind: row.kind, items }
      }
      case "file": {
        fields(row, ["kind", "media"], ["spoiler"])
        add("files")
        const media = source(row.media, path + ".media")
        if (media.kind !== "attachment") invalid()
        return { kind: row.kind, media: media as Extract<S, { kind: "attachment" }>, spoiler: flag(row.spoiler) }
      }
      default: return invalid()
    }
  }
  const components = nodes.map((raw, i): Node<S> => {
    const path = "components[" + i + "]"
    if (object(raw).kind !== "container") return child(raw, path)
    const row = fields(raw, ["kind", "components"], ["accentColor", "spoiler"])
    add("containers")
    const accentColor = row.accentColor === undefined || mode !== "input" && row.accentColor === null ? null : integer(row.accentColor, MAX_COLOR)
    return { kind: "container", accentColor, spoiler: flag(row.spoiler), components: list(row.components, LIMIT.components).map((raw, j) => child(raw, path + ".components[" + j + "]")) }
  })
  const bytes = Buffer.byteLength(stableString(components))
  if (bytes > LIMIT.serializedBytes) invalid()
  return { components, counts: count, textCharacters, texts, altTextCharacters, linkUrls, occurrences, requestButtons, bytes }
}

function declarations(value: unknown, occurrences: readonly ComponentMediaOccurrence<ComponentMediaSourceInput>[]): ComponentMediaAttachmentDeclaration[] {
  const used = new Set(occurrences.flatMap(({ source }) => source.kind === "attachment" ? [source.ref] : []))
  const refs = new Set<string>(), ids = new Set<string>(), names = new Set<string>(), paths = new Set<string>()
  const entries = list(value, LIMIT.attachments, 0).map((raw): ComponentMediaAttachmentDeclaration => {
    const row = object(raw)
    const ref = refName(row.ref)
    unique(refs, ref)
    if (row.kind === "retain") {
      fields(row, ["kind", "ref", "attachmentId"])
      const attachmentId = canonicalComponentMediaId(row.attachmentId)
      unique(ids, attachmentId)
      return { kind: row.kind, ref, attachmentId }
    }
    if (row.kind !== "upload" || !used.has(ref)) invalid()
    fields(row, ["kind", "ref", "filePath", "filename"], ["description"])
    const filePath = row.filePath
    if (typeof filePath !== "string" || !isAbsolute(filePath) || filePath.trim() !== filePath || filePath.length > LIMIT.pathCharacters || /[\p{Cc}]/u.test(filePath)) invalid()
    unique(paths, filePath)
    const name = componentMediaFilename(row.filename, true)
    unique(names, nameKey(name))
    const base = { kind: row.kind, ref, filePath, filename: name } as const
    if (!Object.hasOwn(row, "description")) return base
    return { ...base, description: componentMediaUploadDescription(row.description) }
  })
  if ([...used].some(ref => !refs.has(ref))) invalid()
  return entries
}

function intentOf(value: unknown, mode: "input" | "normalized"): NormalizedComponentMediaIntent {
  const row = fields(value, ["components"], ["attachments"])
  const { components, counts, textCharacters, occurrences, bytes } = analyze(row.components, symbolicSource, mode)
  const attachments = declarations(row.attachments === undefined ? [] : row.attachments, occurrences)
  return freeze({ version: COMPONENT_MEDIA_LAYOUT_VERSION, components, attachments, counts, textCharacters, occurrences, symbolicBytes: bytes })
}
export function normalizeComponentMediaIntent(input: unknown): NormalizedComponentMediaIntent {
  try { return intentOf(captureComponentMediaValue(input), "input") } catch { return invalid() }
}
function canonicalIntent(input: NormalizedComponentMediaIntent): NormalizedComponentMediaIntent {
  const raw = captureComponentMediaValue(input)
  const result = intentOf({ components: raw.components, attachments: raw.attachments }, "normalized")
  if (stableString(raw) !== stableString(result)) invalid()
  return result
}

function bindingList(input: unknown, used: ReadonlySet<string>): ComponentMediaBinding[] {
  const refs = new Set<string>(), names = new Set<string>()
  return list(input, LIMIT.attachments, 0).map(raw => {
    const row = fields(raw, ["ref", "filename"])
    const ref = refName(row.ref)
    const name = componentMediaFilename(row.filename, used.has(ref))
    unique(refs, ref)
    unique(names, nameKey(name))
    return { ref, filename: name }
  })
}

export function resolveComponentMediaLayout(input: NormalizedComponentMediaIntent, inputBindings: readonly ComponentMediaBinding[]): ResolvedComponentMediaLayout {
  try {
    const intent = canonicalIntent(input)
    const used = new Set(intent.occurrences.flatMap(({ source }) => source.kind === "attachment" ? [source.ref] : []))
    const byRef = new Map(bindingList(captureComponentMediaValue(inputBindings), used).map(binding => [binding.ref, binding]))
    if (intent.attachments.length !== byRef.size) invalid()
    const bindings = intent.attachments.map(entry => {
      const binding = byRef.get(entry.ref)
      if (!binding || entry.kind === "upload" && binding.filename !== entry.filename) invalid()
      return binding
    })
    const { components, occurrences } = analyze(intent.components, (value): ComponentMediaResolvedSource => {
      const source = symbolicSource(value)
      if (source.kind === "remote") return source
      const binding = byRef.get(source.ref)
      if (!binding) invalid()
      return { kind: source.kind, filename: binding.filename }
    }, "normalized")
    return freeze({ version: COMPONENT_MEDIA_LAYOUT_VERSION, components, bindings, occurrences })
  } catch { return invalid() }
}

function canonicalResolved(input: ResolvedComponentMediaLayout): ResolvedComponentMediaLayout {
  const raw = captureComponentMediaValue(input)
  const { components, occurrences } = analyze(raw.components, resolvedSource, "normalized")
  const bindings = bindingList(raw.bindings, new Set())
  const names = new Set(bindings.map(binding => binding.filename))
  if (occurrences.some(({ source }) => source.kind === "attachment" && !names.has(source.filename))) invalid()
  const result = { version: COMPONENT_MEDIA_LAYOUT_VERSION, components, bindings, occurrences } as const
  if (stableString(raw) !== stableString(result)) invalid()
  return freeze(result)
}
export function componentMediaDisplayProjection(input: ResolvedComponentMediaLayout): ComponentMediaDisplay {
  try { return freeze({ version: COMPONENT_MEDIA_DISPLAY_VERSION, components: canonicalResolved(input).components }) } catch { return invalid() }
}
export function componentMediaLayoutsEqual(left: ResolvedComponentMediaLayout, right: ResolvedComponentMediaLayout): boolean {
  return stableString(componentMediaDisplayProjection(left)) === stableString(componentMediaDisplayProjection(right))
}

export interface ComponentMediaReview {
  readonly layout: readonly ComponentMediaSymbolicNode[]
  readonly preview: string
  readonly text: string
  readonly counts: ComponentMediaCounts
  readonly textCharacters: number
  readonly altTextCharacters: number
  readonly symbolicBytes: number
  readonly symbolicBytesBasis: "canonical-symbolic-components-utf8"
  readonly linkUrls: readonly string[]
  readonly mediaUrls: readonly string[]
  readonly linkOrigins: readonly string[]
  readonly mediaOrigins: readonly string[]
  readonly requestButtons: readonly ComponentMediaButtonDescriptor[]
  readonly occurrences: NormalizedComponentMediaIntent["occurrences"]
  readonly attachments: NormalizedComponentMediaIntent["attachments"]
  readonly undisplayedRetainedRefs: readonly string[]
  readonly mentionedUserIds: readonly string[]
  readonly notificationUserIds: readonly string[]
  readonly suppressedUserMentionIds: readonly string[]
  readonly warnings: readonly string[]
}
export function reviewComponentMediaIntent(input: NormalizedComponentMediaIntent, notificationUserIds?: readonly string[]): ComponentMediaReview {
  try {
    const intent = canonicalIntent(input)
    const tree = analyze(intent.components, symbolicSource, "normalized")
    const text = tree.texts.join("\n")
    const mentionedUserIds = discordMentionedUserIds(text)
    const requested = notificationUserIds === undefined ? [] : captureComponentMediaValue(notificationUserIds)
    const notifications = canonicalDiscordNotificationUserIds(text, requested)
    const mediaUrls = [...new Set(tree.occurrences.flatMap(({ source }) => source.kind === "remote" ? [source.url] : []))].sort()
    const linkUrls = [...new Set(tree.linkUrls)].sort()
    const origins = (urls: string[]) => [...new Set(urls.map(url => new URL(url).origin))].sort()
    const used = new Set(intent.occurrences.flatMap(({ source }) => source.kind === "attachment" ? [source.ref] : []))
    const undisplayedRetainedRefs = intent.attachments.filter(entry => entry.kind === "retain" && !used.has(entry.ref)).map(entry => entry.ref)
    return freeze({
      layout: intent.components, preview: JSON.stringify(intent.components, null, 2), text,
      counts: intent.counts, textCharacters: intent.textCharacters, altTextCharacters: tree.altTextCharacters,
      symbolicBytes: intent.symbolicBytes, symbolicBytesBasis: "canonical-symbolic-components-utf8" as const,
      linkUrls, mediaUrls, linkOrigins: origins(linkUrls), mediaOrigins: origins(mediaUrls),
      requestButtons: tree.requestButtons, occurrences: intent.occurrences, attachments: intent.attachments, undisplayedRetainedRefs,
      mentionedUserIds, notificationUserIds: notifications, suppressedUserMentionIds: mentionedUserIds.filter(id => !notifications.includes(id)),
      warnings: [
        "Components V2 is irreversible for a created message",
        "Role and everyone mentions are suppressed",
        ...(mediaUrls.length ? ["Discord and its media infrastructure may contact the reviewed media destinations"] : []),
        ...(mediaUrls.some(url => url.startsWith("http:")) ? ["HTTP media may be observed or modified in transit"] : []),
        ...(linkUrls.length ? ["Link buttons open external HTTPS destinations"] : []),
        ...(tree.requestButtons.length ? ["Request buttons require a ready broker and authenticated message evidence"] : []),
        ...(undisplayedRetainedRefs.length ? ["Explicitly retained undisplayed attachments remain on the message"] : []),
      ],
    })
  } catch { return invalid() }
}

export interface ComponentMediaParsedButtonId {
  readonly route: string
  readonly index: number
  readonly tag: string
}
export function parseComponentMediaButtonId(value: unknown): ComponentMediaParsedButtonId {
  if (typeof value !== "string" || value.length > REQUEST_BUTTON_LIMITS.customIdCharacters) invalid()
  const [version, route, digits, tag, ...extra] = value.split(".")
  if (version !== COMPONENT_MEDIA_BUTTON_VERSION || extra.length || !route || !digits || !tag) invalid()
  for (const token of [route, tag]) {
    const bytes = Buffer.from(token, "base64url")
    if (bytes.length !== LIMIT.buttonTokenBytes || bytes.toString("base64url") !== token) invalid()
  }
  const index = Number.parseInt(digits, 36)
  if (index < 0 || index >= LIMIT.components || !Number.isInteger(index) || index.toString(36) !== digits) invalid()
  return Object.freeze({ route, index, tag })
}
function buttonIds(value: unknown, count: number) {
  const ids = list(value, LIMIT.components, 0)
  if (ids.length !== count) invalid()
  let route: string | null = null
  return ids.map((id, index) => {
    const parsed = parseComponentMediaButtonId(id)
    if (parsed.index !== index || route !== null && parsed.route !== route) invalid()
    route = parsed.route
    return { customId: id as string, ...parsed }
  })
}
type WireMedia = { readonly url: string }
type WireItem = { readonly media: WireMedia; readonly description: string | null; readonly spoiler: boolean }
type WireText = { readonly type: 10; readonly content: string }
type WireEmoji = { readonly name: string }
type WireLinkPresentation = { readonly label: string; readonly emoji?: WireEmoji }
  | { readonly label?: never; readonly emoji: WireEmoji }
type WireLink = WireLinkPresentation & { readonly type: 2; readonly style: 5; readonly disabled: boolean; readonly url: string }
type WireRequest = { readonly type: 2; readonly style: 1 | 2 | 3 | 4; readonly label: string; readonly disabled: boolean; readonly custom_id: string; readonly emoji?: WireEmoji }
type WireAccessory = WireLink | WireRequest | (WireItem & { readonly type: 11 })
type WireChild = WireText
  | { readonly type: 14; readonly divider: boolean; readonly spacing: 1 | 2 }
  | { readonly type: 1; readonly components: readonly (WireLink | WireRequest)[] }
  | { readonly type: 9; readonly components: readonly WireText[]; readonly accessory: WireAccessory }
  | { readonly type: 12; readonly items: readonly WireItem[] }
  | { readonly type: 13; readonly file: WireMedia; readonly spoiler: boolean }
export type DiscordComponentMediaNode = WireChild | { readonly type: 17; readonly accent_color?: number; readonly components: readonly WireChild[]; readonly spoiler: boolean }

function wireEmoji(emoji: UnicodeEmoji | undefined) {
  return emoji === undefined ? {} : { emoji: { name: emoji.name } }
}

function wireNodes(components: readonly ComponentMediaResolvedNode[], ids: readonly string[]): DiscordComponentMediaNode[] {
  let index = 0
  function media(source: ComponentMediaResolvedSource): WireMedia {
    return { url: source.kind === "attachment" ? ATTACHMENT_PREFIX + source.filename : source.url }
  }
  function text(node: ComponentMediaTextInput): WireText { return { type: TYPE.textDisplay, content: node.content } }
  function link(button: LinkButton): WireLink {
    if (button.label === undefined) {
      return { type: TYPE.button, style: LINK_STYLE, disabled: button.disabled, url: button.url, emoji: { name: button.emoji.name } }
    }
    return { type: TYPE.button, style: LINK_STYLE, label: button.label, disabled: button.disabled, url: button.url, ...wireEmoji(button.emoji) }
  }
  function request(button: RequestButton): WireRequest {
    const id = ids[index++]
    if (!id) invalid()
    return { type: TYPE.button, style: DISCORD_REQUEST_BUTTON_STYLES[button.style] as WireRequest["style"], label: button.label, disabled: button.disabled, custom_id: id, ...wireEmoji(button.emoji) }
  }
  function item(node: Item<ComponentMediaResolvedSource>): WireItem { return { media: media(node.media), description: node.description, spoiler: node.spoiler } }
  function accessory(node: Accessory<ComponentMediaResolvedSource>): WireAccessory {
    if (node.kind === "thumbnail") return { type: TYPE.thumbnail, ...item(node) }
    return node.kind === "link-button" ? link(node) : request(node)
  }
  function child(node: Child<ComponentMediaResolvedSource>): WireChild {
    switch (node.kind) {
      case "text": return text(node)
      case "separator": return { type: TYPE.separator, divider: node.divider, spacing: DISCORD_SEPARATOR_SPACING[node.spacing] }
      case "section": return { type: TYPE.section, components: node.components.map(text), accessory: accessory(node.accessory) }
      case "link-row": return { type: TYPE.actionRow, components: node.buttons.map(link) }
      case "request-row": return { type: TYPE.actionRow, components: node.buttons.map(request) }
      case "media-gallery": return { type: TYPE.gallery, items: node.items.map(item) }
      case "file": return { type: TYPE.file, file: media(node.media), spoiler: node.spoiler }
    }
  }
  const wire = components.map((node): DiscordComponentMediaNode => node.kind === "container"
    ? { type: TYPE.container, spoiler: node.spoiler, components: node.components.map(child), ...(node.accentColor === null ? {} : { accent_color: node.accentColor }) }
    : child(node))
  buttonIds(ids, index)
  if (Buffer.byteLength(stableString(wire)) > LIMIT.serializedBytes) invalid()
  return wire
}
export function compileComponentMediaLayout(input: ResolvedComponentMediaLayout, customIds: readonly string[] = []): readonly DiscordComponentMediaNode[] {
  try { return freeze(wireNodes(canonicalResolved(input).components, captureComponentMediaValue(customIds))) } catch { return invalid() }
}

function cdn(value: unknown, channelId: string, id: string, name: string): string {
  const base = CDN_PREFIX + channelId + "/" + id + "/" + encodeURIComponent(name)
  if (typeof value !== "string" || value.length > LIMIT.urlCharacters) invalid()
  if (value === base) return base
  if (!value.startsWith(base + "?")) invalid()
  const query = value.slice(base.length + 1).split("&")
  const entries = new Map(query.map(part => {
    const match = /^(ex|is|hm)=([0-9a-f]+)$/u.exec(part)
    if (!match || !match[1] || !match[2]) invalid()
    return [match[1], match[2]] as const
  }))
  const expires = entries.get("ex"), issued = entries.get("is"), signature = entries.get("hm")
  if (query.length !== 3 || !expires || !issued || !signature || !/^[0-9a-f]{8,16}$/u.test(expires)
    || !/^[0-9a-f]{8,16}$/u.test(issued) || !/^[0-9a-f]{64}$/u.test(signature) || BigInt("0x" + issued) > BigInt("0x" + expires)) invalid()
  return base
}

const ENRICHMENT = ["proxy_url", "width", "height", "placeholder", "placeholder_version", "content_scan_metadata", "content_type", "flags"] as const
const ATTACHMENT_EXTRA = ["description", "duration_secs", "ephemeral", "is_spoiler", "title"] as const
const ORDINARY_ATTACHMENT_FLAGS_MASK = 0xfc
const SPOILER_FLAG = 1 << 3
function enrichment(row: Data): Data {
  const metadata: Data = {}
  for (const key of ENRICHMENT) {
    if (!Object.hasOwn(row, key)) continue
    const value = row[key]
    switch (key) {
      case "proxy_url":
        normalizeComponentMediaUrl(value)
        metadata[key] = value
        break
      case "width": case "height": case "placeholder_version":
        metadata[key] = value === null ? null : integer(value)
        break
      case "placeholder": case "content_type": {
        const max = key === "placeholder" ? DIRECT_RICH_EMBED_LIMITS.providerPlaceholderCharacters : DIRECT_RICH_EMBED_LIMITS.providerContentTypeCharacters
        if (value !== null && (typeof value !== "string" || !value.trim() || /[\p{Cc}]/u.test(value))) invalid()
        metadata[key] = value === null ? null : string(value, max)
        break
      }
      case "content_scan_metadata": {
        const scan = fields(value, ["flags"])
        metadata[key] = { flags: integer(scan.flags) }
        break
      }
      case "flags":
        metadata[key] = integer(value)
        break
    }
  }
  return metadata
}
export interface ComponentMediaObservedAttachment {
  readonly id: string
  readonly filename: string
  readonly sizeBytes: number
  readonly descriptionPresent: boolean
  readonly description: string | null
  readonly metadata: Readonly<Data>
}
function inventory(value: unknown, channelId: string): ComponentMediaObservedAttachment[] {
  const ids = new Set<string>(), names = new Set<string>()
  return list(value, LIMIT.attachments, 0).map(raw => {
    const row = fields(raw, ["id", "filename", "size", "url", "proxy_url"], [...ENRICHMENT.filter(key => key !== "content_scan_metadata"), ...ATTACHMENT_EXTRA])
    const id = canonicalComponentMediaId(row.id)
    const name = componentMediaFilename(row.filename, false)
    unique(ids, id)
    unique(names, nameKey(name))
    const sizeBytes = integer(row.size)
    const metadata = enrichment(row)
    metadata.url = cdn(row.url, channelId, id, name)
    const descriptionPresent = Object.hasOwn(row, "description")
    const desc = descriptionPresent ? string(row.description, LIMIT.descriptionCharacters) : null
    if (Object.hasOwn(row, "flags") && (integer(row.flags) & ~ORDINARY_ATTACHMENT_FLAGS_MASK) !== 0) invalid()
    if (Object.hasOwn(row, "is_spoiler")) {
      metadata.is_spoiler = boolean(row.is_spoiler)
      if (Object.hasOwn(row, "flags") && row.is_spoiler !== ((integer(row.flags) & SPOILER_FLAG) !== 0)) invalid()
    }
    if (Object.hasOwn(row, "ephemeral")) { if (row.ephemeral !== false) invalid(); metadata.ephemeral = false }
    if (Object.hasOwn(row, "title")) metadata.title = row.title === null ? null : string(row.title, LIMIT.descriptionCharacters)
    if (Object.hasOwn(row, "duration_secs")) {
      if (typeof row.duration_secs !== "number" || row.duration_secs < 0 || row.duration_secs > MAX_INT32) invalid()
      metadata.duration_secs = row.duration_secs
    }
    return { id, filename: name, sizeBytes, descriptionPresent, description: desc, metadata }
  })
}

export interface ComponentMediaObservation {
  readonly path: string
  readonly mediaId: string
  readonly metadata: Readonly<Data>
  readonly fileName?: string | null
  readonly fileSize?: number | null
}
export type ComponentMediaObservedOccurrence = ComponentMediaOccurrence<ComponentMediaResolvedSource> & { readonly attachmentId: string | null }
export interface ComponentMediaResponseView {
  readonly display: ComponentMediaDisplay
  readonly attachments: readonly ComponentMediaObservedAttachment[]
  readonly occurrences: readonly ComponentMediaObservedOccurrence[]
  readonly observations: readonly ComponentMediaObservation[]
  readonly requestButtons: readonly (ComponentMediaButtonDescriptor & { readonly customId: string; readonly route: string })[]
  readonly route: string | null
}

interface WireReader {
  readonly channelId: string
  readonly inventory: readonly ComponentMediaObservedAttachment[]
  readonly observations: ComponentMediaObservation[]
  readonly occurrenceIds: (string | null)[]
}
function readMedia(raw: unknown, path: string, reader: WireReader | undefined, file?: Data): ComponentMediaResolvedSource {
  if (!reader) {
    const { url } = fields(raw, ["url"])
    if (typeof url === "string" && url.startsWith(ATTACHMENT_PREFIX)) return { kind: "attachment", filename: componentMediaFilename(url.slice(ATTACHMENT_PREFIX.length), true) }
    return { kind: "remote", url: normalizeComponentMediaUrl(url) }
  }
  const row = fields(raw, ["url", "id"], [...ENRICHMENT, "attachment_id"])
  const mediaId = canonicalComponentMediaId(row.id)
  const metadata = enrichment(row)
  let source: ComponentMediaResolvedSource
  let attachmentId: string | null = null
  if (Object.hasOwn(row, "attachment_id")) {
    attachmentId = canonicalComponentMediaId(row.attachment_id)
    const attachment = reader.inventory.find(item => item.id === attachmentId)
    if (!attachment) invalid()
    const name = componentMediaFilename(attachment.filename, true)
    metadata.url = row.url === ATTACHMENT_PREFIX + name ? row.url : cdn(row.url, reader.channelId, attachmentId, name)
    if (file && (file.name !== null && file.name !== name || file.size !== null && integer(file.size) !== attachment.sizeBytes)) invalid()
    source = { kind: "attachment", filename: name }
  } else {
    if (file) invalid()
    const url = normalizeComponentMediaUrl(row.url)
    if (url !== row.url) invalid()
    source = { kind: "remote", url }
    metadata.url = url
  }
  reader.observations.push({ path, mediaId, metadata, ...(file ? { fileName: file.name as string | null, fileSize: file.size as number | null } : {}) })
  reader.occurrenceIds.push(attachmentId)
  return source
}

function readWire(input: unknown, reader?: WireReader) {
  const ids = new Set<number>()
  const customIds: string[] = []
  function component(raw: unknown, required: string[], optional: string[] = []): Data {
    const row = fields(raw, ["type", ...required, ...(reader ? ["id"] : [])], optional)
    if (reader) {
      const id = integer(row.id, LIMIT.componentId)
      if (!id || ids.has(id)) invalid()
      ids.add(id)
    }
    return row
  }
  function text(raw: unknown): Data {
    const row = component(raw, ["content"])
    if (row.type !== TYPE.textDisplay) invalid()
    return { kind: "text", content: row.content }
  }
  function selectedWireEmoji(value: unknown) {
    const emoji = fields(value, ["name"], reader ? ["id", "animated"] : [])
    if ((Object.hasOwn(emoji, "id") && emoji.id !== null)
      || (Object.hasOwn(emoji, "animated") && emoji.animated !== false)) invalid()
    return { kind: "unicode", name: emoji.name }
  }
  function button(raw: unknown): Accessory<ComponentMediaResolvedSource> & { kind: "link-button" | "request-button" } {
    const linkStyle = object(raw).style === LINK_STYLE
    const row = linkStyle
      ? component(raw, ["style", "url"], ["label", "disabled", "emoji"])
      : component(raw, ["style", "label", "custom_id"], ["disabled", "emoji"])
    if (row.type !== TYPE.button) invalid()
    const selected = row.emoji === undefined ? row : { ...row, emoji: selectedWireEmoji(row.emoji) }
    if (linkStyle) {
      const result = link(selected)
      if (result.url !== row.url) invalid()
      return { kind: "link-button", ...result }
    }
    const style = REQUEST_BUTTON_STYLES.find(style => DISCORD_REQUEST_BUTTON_STYLES[style] === row.style)
    if (!style || typeof row.custom_id !== "string") invalid()
    customIds.push(row.custom_id)
    return { kind: "request-button", ...request({ ...selected, style }) }
  }
  function item(row: Data, path: string) {
    return { media: readMedia(row.media, path + ".media", reader), description: row.description, spoiler: row.spoiler }
  }
  function accessory(raw: unknown, path: string) {
    if (object(raw).type !== TYPE.thumbnail) return button(raw)
    return { kind: "thumbnail", ...item(component(raw, ["media", "description", "spoiler"]), path) }
  }
  function child(raw: unknown, path: string): Data {
    const type = object(raw).type
    switch (type) {
      case TYPE.textDisplay: return text(raw)
      case TYPE.separator: {
        const row = component(raw, ["spacing", "divider"])
        const spacing = row.spacing === DISCORD_SEPARATOR_SPACING.small ? "small" : row.spacing === DISCORD_SEPARATOR_SPACING.large ? "large" : invalid()
        return { kind: "separator", spacing, divider: row.divider }
      }
      case TYPE.actionRow: {
        const row = component(raw, ["components"])
        const buttons = list(row.components, LIMIT.buttonsPerRow).map(button)
        const kind = buttons[0]!.kind
        if (buttons.some(button => button.kind !== kind)) invalid()
        return { kind: kind === "link-button" ? "link-row" : "request-row", buttons: buttons.map(({ kind: _kind, ...fields }) => fields) }
      }
      case TYPE.section: {
        const row = component(raw, ["components", "accessory"])
        return { kind: "section", components: list(row.components, LIMIT.sectionTextDisplays).map(text), accessory: accessory(row.accessory, path + ".accessory") }
      }
      case TYPE.gallery: {
        const row = component(raw, ["items"])
        const items = list(row.items, LIMIT.galleryItems).map((raw, i) => item(fields(raw, ["media", "description", "spoiler"]), path + ".items[" + i + "]"))
        return { kind: "media-gallery", items }
      }
      case TYPE.file: {
        const row = component(raw, reader ? ["file", "spoiler", "name", "size"] : ["file", "spoiler"])
        return { kind: "file", media: readMedia(row.file, path + ".media", reader, reader ? row : undefined), spoiler: row.spoiler }
      }
      default: return invalid()
    }
  }
  const translated = list(input, LIMIT.components).map((raw, i) => {
    const path = "components[" + i + "]"
    if (object(raw).type !== TYPE.container) return child(raw, path)
    const row = component(raw, reader ? ["components", "spoiler", "accent_color"] : ["components", "spoiler"], reader ? [] : ["accent_color"])
    return { kind: "container", accentColor: row.accent_color ?? null, spoiler: row.spoiler, components: list(row.components, LIMIT.components).map((raw, j) => child(raw, path + ".components[" + j + "]")) }
  })
  const tree = analyze(translated, resolvedSource, reader ? "observed" : "normalized")
  const parsed = buttonIds(customIds, tree.requestButtons.length)
  const requestButtons = tree.requestButtons.map((button, index) => {
    const id = parsed[index]!
    return { ...button, customId: id.customId, route: id.route }
  })
  return { tree, requestButtons, customIds, componentIds: [...ids], route: parsed[0]?.route ?? null }
}

export function assertCompiledComponentMediaLayout(value: unknown): asserts value is readonly DiscordComponentMediaNode[] {
  try {
    const wire = captureComponentMediaValue(value)
    const { tree, customIds } = readWire(wire)
    if (stableString(wireNodes(tree.components, customIds)) !== stableString(wire)) invalid()
  } catch { return invalid() }
}
const SNAPSHOT = Symbol("component-media-response")
export interface ComponentMediaResponseSnapshot { readonly [SNAPSHOT]: true }
const STATES = new WeakMap<ComponentMediaResponseSnapshot, { view: ComponentMediaResponseView; witness: Readonly<Data> }>()
export function snapshotComponentMediaResponse(components: unknown, attachments: unknown, channelId: string): ComponentMediaResponseSnapshot {
  try {
    canonicalComponentMediaId(channelId)
    const captured = capture({ components, attachments }, LIMIT.responseBytes)
    const files = inventory(captured.attachments, channelId)
    const reader: WireReader = { channelId, inventory: files, observations: [], occurrenceIds: [] }
    const { tree, route, requestButtons, customIds, componentIds } = readWire(captured.components, reader)
    wireNodes(tree.components, customIds)
    const occurrences = tree.occurrences.map((entry, index) => {
      const attachmentId = reader.occurrenceIds[index]
      if (attachmentId === undefined || reader.observations[index]?.path !== entry.path) invalid()
      return { ...entry, attachmentId }
    })
    const display: ComponentMediaDisplay = { version: COMPONENT_MEDIA_DISPLAY_VERSION, components: tree.components }
    const view = freeze({ display, occurrences, attachments: files, observations: reader.observations, requestButtons, route })
    const snapshot: ComponentMediaResponseSnapshot = Object.freeze({ [SNAPSHOT]: true as const })
    const stableMetadata = (metadata: Readonly<Data>) => {
      const { proxy_url: _transientProxy, ...rest } = metadata
      return { ...rest, proxyUrlPresent: Object.hasOwn(metadata, "proxy_url") }
    }
    const witness = freeze({
      channelId, componentIds, display, occurrences, requestButtons, route,
      attachments: files.map(file => ({ ...file, metadata: stableMetadata(file.metadata) })),
      observations: reader.observations.map(item => ({ ...item, metadata: stableMetadata(item.metadata) })),
    })
    if (Buffer.byteLength(stableString(witness)) > LIMIT.responseBytes) invalid()
    STATES.set(snapshot, { view, witness })
    return snapshot
  } catch { return invalid() }
}
function state(snapshot: ComponentMediaResponseSnapshot) {
  const state = STATES.get(snapshot)
  if (!state) invalid()
  return state
}
export function componentMediaResponseView(snapshot: ComponentMediaResponseSnapshot): ComponentMediaResponseView { return state(snapshot).view }
export function componentMediaResponseWitness(snapshot: ComponentMediaResponseSnapshot): Readonly<Data> { return state(snapshot).witness }
export function componentMediaResponseMatches(expected: ResolvedComponentMediaLayout, snapshot: ComponentMediaResponseSnapshot): boolean {
  return stableString(componentMediaDisplayProjection(expected)) === stableString(state(snapshot).view.display)
}
