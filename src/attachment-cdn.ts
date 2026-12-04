import { URL as NativeURL } from "node:url"
import { DIRECT_RICH_EMBED_LIMITS } from "./direct-rich-embed.js"

const CDN_PREFIX = "https://cdn.discordapp.com/attachments/"

function invalid(): never { throw new RangeError("Discord attachment CDN evidence is invalid") }

function attachmentCdnLocation(channelId: string, id: string, name: string): string {
  return CDN_PREFIX + channelId + "/" + id + "/" + encodeURIComponent(name)
}

export function discordAttachmentPathId(value: string, channelId: string): string | undefined {
  try {
    const url = new NativeURL(value)
    if (url.origin !== "https://cdn.discordapp.com" && url.origin !== "https://media.discordapp.net") return undefined
    const segments = url.pathname.split("/").slice(1, 4).map(segment => decodeURIComponent(segment))
    const [collection, channel, attachment] = segments
    if (collection === "attachments" && channel === channelId && attachment) return attachment
  } catch {
    return undefined
  }
}
export function canonicalAttachmentCdnUrl(value: unknown, channelId: string, id: string, name: string): string {
  const base = attachmentCdnLocation(channelId, id, name)
  if (typeof value !== "string" || value.length > DIRECT_RICH_EMBED_LIMITS.urlCharacters) invalid()
  if (value === base) return base
  if (!value.startsWith(base + "?")) invalid()
  const query = value.slice(base.length + 1).split("&")
  if (query.at(-1) === "") query.pop()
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
