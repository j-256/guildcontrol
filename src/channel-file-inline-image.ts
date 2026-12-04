import { componentMediaFilename } from "./component-media-validation.js"
import { captureGuildRichEmbedValue, GUILD_RICH_EMBED_LIMITS, type DiscordGuildRichEmbed } from "./guild-rich-embed.js"

export interface ChannelFileInlineImage {
  embedIndex: number
  filename: string
}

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

export function composeChannelFileInlineImage(
  value: unknown,
  embeds: readonly DiscordGuildRichEmbed[] | undefined,
  files: readonly { filename: string }[],
  content: string,
) {
  const selected = captureGuildRichEmbedValue(value) as ChannelFileInlineImage
  if (!selected || typeof selected !== "object" || Array.isArray(selected)
    || Object.keys(selected).length !== 2 || !Object.hasOwn(selected, "filename") || !Object.hasOwn(selected, "embedIndex")
    || !Number.isSafeInteger(selected.embedIndex) || selected.embedIndex < 0 || !embeds?.[selected.embedIndex]
    || embeds[selected.embedIndex]!.image !== undefined) {
    throw new RangeError("Inline image requires an exact authored embed without another main image")
  }
  const filename = componentMediaFilename(selected.filename, true)
  inlineImageMime(filename)
  if (!files.some(file => file.filename === filename)) throw new RangeError("Inline image requires an exact selected upload filename")
  const wire = embeds.map((embed, index) => index === selected.embedIndex
    ? { ...embed, image: { url: `attachment://${filename}` } }
    : embed)
  if (Buffer.byteLength(JSON.stringify({ content, embeds: wire })) > GUILD_RICH_EMBED_LIMITS.requestBytes) {
    throw new RangeError("Inline image exceeds the embed presentation byte limit")
  }
  return { selected: { embedIndex: selected.embedIndex, filename }, wire }
}
