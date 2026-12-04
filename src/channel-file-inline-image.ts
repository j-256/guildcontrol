import { canonicalAttachmentCdnUrl, discordAttachmentPathId } from "./attachment-cdn.js"
import { componentMediaFilename } from "./component-media-validation.js"
import {
  captureGuildRichEmbedValue,
  guildRichEmbedResponseView,
  type NormalizedGuildRichEmbedLayout,
  GUILD_RICH_EMBED_LIMITS,
  snapshotGuildRichEmbedResponse,
  type DiscordGuildRichEmbed,
} from "./guild-rich-embed.js"

export interface ChannelFileInlineImage {
  embedIndex: number
  filename: string
}

export const INLINE_UPLOAD_POSITIONS = ["image", "thumbnail", "authorIcon", "footerIcon"] as const
export const MAX_INLINE_UPLOAD_BINDINGS = GUILD_RICH_EMBED_LIMITS.embeds * INLINE_UPLOAD_POSITIONS.length

export interface EmbedInlineUpload extends ChannelFileInlineImage {
  position: typeof INLINE_UPLOAD_POSITIONS[number]
}

export interface EmbedInlineUploadSelection {
  inlineImage?: ChannelFileInlineImage
  inlineUploads?: readonly EmbedInlineUpload[]
}

const INLINE_FIELDS = {
  image: { row: "image", url: "url" },
  thumbnail: { row: "thumbnail", url: "url" },
  authorIcon: { row: "author", url: "icon_url" },
  footerIcon: { row: "footer", url: "icon_url" },
} as const

const IMAGE_MIME = new Map([
  ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"],
  ["gif", "image/gif"], ["webp", "image/webp"],
])

export function inlineImageMime(filename: string): string {
  const extension = /\.([a-z]+)$/iu.exec(filename)?.[1]?.toLowerCase()
  const mime = extension && IMAGE_MIME.get(extension)
  if (!mime) throw new RangeError("Inline upload requires a supported image extension")
  return mime
}

export function embedInlineUploads(value: EmbedInlineUploadSelection): readonly EmbedInlineUpload[] {
  return value.inlineUploads ?? (value.inlineImage ? [{ ...value.inlineImage, position: "image" }] : [])
}

export function composeEmbedInlineUploads(
  value: EmbedInlineUploadSelection,
  embeds: readonly DiscordGuildRichEmbed[] | undefined,
  files: readonly { filename: string }[],
  content: string,
) {
  const single = Object.hasOwn(value, "inlineImage")
  const multiple = Object.hasOwn(value, "inlineUploads")
  if (!single && !multiple) return undefined
  if (single && multiple) throw new RangeError("Select either inlineImage or inlineUploads")
  const captured: unknown = captureGuildRichEmbedValue(single ? [value.inlineImage] : value.inlineUploads)
  if (!embeds || !Array.isArray(captured) || captured.length < 1 || captured.length > MAX_INLINE_UPLOAD_BINDINGS) {
    throw new RangeError("Inline uploads require an authored embed and a bounded selection")
  }
  const wire = embeds.map(embed => ({ ...embed }))
  const used = new Set<string>()
  const selected = captured.map((input: unknown): EmbedInlineUpload => {
    const binding = input as EmbedInlineUpload
    const position = single ? "image" : binding?.position
    if (!binding || typeof binding !== "object" || Array.isArray(binding)
      || Object.keys(binding).length !== (single ? 2 : 3)
      || !Object.hasOwn(binding, "filename") || !Object.hasOwn(binding, "embedIndex")
      || (!single && !Object.hasOwn(binding, "position"))
      || !INLINE_UPLOAD_POSITIONS.includes(position)
      || !Number.isSafeInteger(binding.embedIndex) || binding.embedIndex < 0 || !wire[binding.embedIndex]) {
      throw new RangeError("Inline upload requires an exact authored embed position")
    }
    const { row, url } = INLINE_FIELDS[position]
    const key = `${binding.embedIndex}:${position}`
    const embed = wire[binding.embedIndex]!
    const field = embed[row] as Record<string, unknown> | undefined
    if (used.has(key) || (field && Object.hasOwn(field, url)) || (url === "icon_url" && !field)) {
      throw new RangeError("Inline upload position is duplicate, occupied, or missing author or footer text")
    }
    const filename = componentMediaFilename(binding.filename, true)
    inlineImageMime(filename)
    if (!files.some(file => file.filename === filename)) throw new RangeError("Inline upload requires an exact selected filename")
    used.add(key)
    Object.assign(embed, { [row]: { ...field, [url]: `attachment://${filename}` } })
    return { embedIndex: binding.embedIndex, position, filename }
  })
  if (Buffer.byteLength(JSON.stringify({ content, embeds: wire })) > GUILD_RICH_EMBED_LIMITS.requestBytes) {
    throw new RangeError("Inline uploads exceed the embed presentation byte limit")
  }
  const selection: EmbedInlineUploadSelection = single
    ? { inlineImage: { embedIndex: selected[0]!.embedIndex, filename: selected[0]!.filename } }
    : { inlineUploads: selected }
  return { selection, wire }
}

function responseRow(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RangeError("Inline embed evidence is invalid")
  return value as Record<string, unknown>
}

export function stripVerifiedEmbedInlineUploads(
  embeds: unknown[],
  bindings: readonly EmbedInlineUpload[],
  channelId: string,
  attachments: ReadonlyMap<string, { id: string; url: unknown }>,
): unknown[] {
  if (bindings.length === 0) return embeds
  const observed = captureGuildRichEmbedValue(embeds).map(embed => ({ ...responseRow(embed) }))
  for (const binding of bindings) {
    const { row, url } = INLINE_FIELDS[binding.position]
    const embed = responseRow(observed[binding.embedIndex])
    if (!Object.hasOwn(embed, row)) throw new RangeError("Inline embed upload evidence is missing")
    const field = responseRow(embed[row])
    const attachment = attachments.get(binding.filename)
    if (!attachment || !Object.hasOwn(field, url)) throw new RangeError("Inline embed upload evidence is missing")
    const canonicalUrl = canonicalAttachmentCdnUrl(attachment.url, channelId, attachment.id, binding.filename)
    if (field[url] !== `attachment://${binding.filename}`) {
      canonicalAttachmentCdnUrl(field[url], channelId, attachment.id, binding.filename)
    }

    // Validate Discord's media enrichment before removing it from the authored-layout comparison
    snapshotGuildRichEmbedResponse([{ [row]: { ...field, [url]: canonicalUrl } }])
    if (url === "url") delete embed[row]
    else {
      const { icon_url: _icon, proxy_icon_url: _proxy, ...authored } = field
      embed[row] = authored
    }
  }
  return observed
}

export interface ObservedEmbedInlineUpload extends EmbedInlineUpload {
  attachmentId: string
}

export interface ObservedEmbedUploadLayout {
  layout: NormalizedGuildRichEmbedLayout | null
  inlineUploads: readonly ObservedEmbedInlineUpload[]
}

export function observeEmbedUploadLayout(
  embeds: unknown[],
  channelId: string,
  attachments: readonly { id: string; url: unknown; filename: string }[],
): ObservedEmbedUploadLayout {
  if (embeds.length === 0) return { layout: null, inlineUploads: [] }
  if (embeds.length > GUILD_RICH_EMBED_LIMITS.embeds) throw new RangeError("Inline embed evidence exceeds the embed limit")
  const captured = captureGuildRichEmbedValue(embeds)
  const inlineUploads: ObservedEmbedInlineUpload[] = []
  const selected = new Map<string, { id: string; url: unknown }>()
  for (const [embedIndex, input] of captured.entries()) {
    const embed = responseRow(input)
    for (const position of INLINE_UPLOAD_POSITIONS) {
      const { row, url } = INLINE_FIELDS[position]
      if (!Object.hasOwn(embed, row)) continue
      const field = responseRow(embed[row])
      const link = Object.hasOwn(field, url) ? field[url] : undefined
      if (typeof link !== "string") continue
      const referencedId = discordAttachmentPathId(link, channelId)
      const matches = attachments.filter(({ id, filename }) =>
        referencedId === id || link === `attachment://${filename}`)
      if (matches.length === 0) continue
      if (matches.length !== 1) throw new RangeError("Inline embed attachment identity is ambiguous")
      const { id, filename, url: attachmentUrl } = matches[0]!
      if (selected.has(filename) && selected.get(filename)!.id !== id) {
        throw new RangeError("Inline embed attachment identity is ambiguous")
      }
      const portable = componentMediaFilename(filename, true)
      inlineImageMime(portable)
      inlineUploads.push({ embedIndex, position, filename: portable, attachmentId: id })
      selected.set(filename, { id, url: attachmentUrl })
    }
  }
  const snapshot = snapshotGuildRichEmbedResponse(stripVerifiedEmbedInlineUploads(captured, inlineUploads, channelId, selected))
  return { layout: guildRichEmbedResponseView(snapshot).layout, inlineUploads }
}
