import { GUILD_MEDIA_FIELDS, type GuildMediaField } from "./constants.js"
import {
  inspectDiscordImageDataBytes,
  type DiscordImageDataDetails,
} from "./guild-expression-file.js"
import {
  readOwnedLocalFileSnapshot,
  type OwnedLocalFileReview,
  type OwnedLocalFileSnapshot,
} from "./local-file.js"

export const GUILD_MEDIA_IMAGE_LIMITS = Object.freeze({
  maximumImageBytes: 8 * 1_024 * 1_024,
  maximumAggregateImageBytes: 32 * 1_024 * 1_024,
})
const PRESERVATION_KEY_BYTES = 32
const RECOMMENDED_ICON_PIXELS = 1_024
const WIDE_IMAGE_WIDTH_RATIO = 16
const WIDE_IMAGE_HEIGHT_RATIO = 9
const FILE_DOMAINS = Object.freeze({
  icon: "guildcontrol-guild-media-icon.v1",
  banner: "guildcontrol-guild-media-banner.v1",
  inviteSplash: "guildcontrol-guild-media-invite-splash.v1",
  discoverySplash: "guildcontrol-guild-media-discovery-splash.v1",
})

export interface GuildMediaImageDataDetails extends DiscordImageDataDetails {
  dimensionWarnings: string[]
}
export interface GuildMediaImageFileReview extends OwnedLocalFileReview, GuildMediaImageDataDetails {
  verification: "metadata-only"
}
export interface GuildMediaImageFileSnapshot extends Omit<OwnedLocalFileSnapshot, "review"> {
  review: GuildMediaImageFileReview
}
export interface ReadGuildMediaImageFileOptions {
  filePath: string
  field: GuildMediaField
  planKey: Uint8Array
  roots: readonly string[]
  maxBytes?: number
}
export type GuildMediaImageFileReason = "file-evidence" | "image-evidence" | "unsupported-format"
export class GuildMediaImageFileError extends Error {
  override name = "GuildMediaImageFileError"
  readonly reasonCode: GuildMediaImageFileReason

  constructor(reasonCode: GuildMediaImageFileReason) {
    super("Guild media image file could not be verified under the local image policy")
    this.reasonCode = reasonCode
  }
}

function assertField(field: GuildMediaField): void {
  if (!(GUILD_MEDIA_FIELDS as readonly unknown[]).includes(field)) throw new RangeError("Guild media image field is invalid")
}

export function inspectGuildMediaImageDataBytes(bytes: Uint8Array, field: GuildMediaField): GuildMediaImageDataDetails {
  assertField(field)
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > GUILD_MEDIA_IMAGE_LIMITS.maximumImageBytes) {
    throw new GuildMediaImageFileError("image-evidence")
  }
  let details: DiscordImageDataDetails
  try { details = inspectDiscordImageDataBytes(bytes) } catch { throw new GuildMediaImageFileError("image-evidence") }
  if (details.format === "png" && details.animated
    || details.format === "gif" && (field === "inviteSplash" || field === "discoverySplash" || field === "banner" && !details.animated)) {
    throw new GuildMediaImageFileError("unsupported-format")
  }
  const dimensionWarnings = field === "icon"
    ? details.width === RECOMMENDED_ICON_PIXELS && details.height === RECOMMENDED_ICON_PIXELS
      ? [] : ["Discord documents 1024x1024 guild icons; different dimensions may be rejected or transformed"]
    : details.width * WIDE_IMAGE_HEIGHT_RATIO === details.height * WIDE_IMAGE_WIDTH_RATIO
      ? [] : ["Discord documents 16:9 guild banners and splashes; different dimensions may be rejected or transformed"]
  return { ...details, dimensionWarnings }
}

export async function readGuildMediaImageFileSnapshot(options: ReadGuildMediaImageFileOptions): Promise<GuildMediaImageFileSnapshot> {
  assertField(options.field)
  const maxBytes = options.maxBytes === undefined ? GUILD_MEDIA_IMAGE_LIMITS.maximumImageBytes : options.maxBytes
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > GUILD_MEDIA_IMAGE_LIMITS.maximumImageBytes) {
    throw new RangeError("Guild media image byte allowance is invalid")
  }
  if (!(options.planKey instanceof Uint8Array) || options.planKey.byteLength !== PRESERVATION_KEY_BYTES) throw new RangeError("Guild media image review key is invalid")
  let snapshot: OwnedLocalFileSnapshot
  try {
    snapshot = await readOwnedLocalFileSnapshot({
      description: "Guild media image",
      digestDomain: FILE_DOMAINS[options.field],
      filePath: options.filePath,
      maxBytes,
      planKey: options.planKey,
      roots: options.roots,
    })
  } catch { throw new GuildMediaImageFileError("file-evidence") }
  const details = inspectGuildMediaImageDataBytes(snapshot.bytes, options.field)
  return { ...snapshot, review: { ...snapshot.review, ...details, verification: "metadata-only" } }
}
