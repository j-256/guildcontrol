import {
  composeEmbedInlineUploads,
  type EmbedInlineUpload,
} from "./channel-file-inline-image.js"
import {
  compileNormalizedGuildRichEmbedLayout,
  normalizeGuildRichEmbedLayout,
  reviewGuildRichEmbedPresentation,
  type DiscordGuildRichEmbed,
  type GuildRichEmbedInput,
  type NormalizedGuildRichEmbedLayout,
} from "./guild-rich-embed.js"

export type MessageAttachmentEditPresentationInput =
  | { readonly kind: "preserve" } | { readonly kind: "clear" }
  | { readonly kind: "replace"; readonly embeds: readonly GuildRichEmbedInput[]; readonly inlineUploads?: readonly EmbedInlineUpload[] }

export type MessageAttachmentEditPresentation =
  | { readonly kind: "preserve" } | { readonly kind: "clear" }
  | { readonly kind: "replace"; readonly layout: NormalizedGuildRichEmbedLayout; readonly inlineUploads?: readonly EmbedInlineUpload[] }

export type MessageAttachmentEditEmbedInput = {
  readonly embeds?: readonly DiscordGuildRichEmbed[]
  readonly inlineUploads?: readonly EmbedInlineUpload[]
}

export function normalizeAttachmentEditPresentation(
  value: unknown,
  uploads: readonly { filename: string }[],
  content: string,
): MessageAttachmentEditPresentation {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, "kind")) {
    throw new RangeError("Discord attachment edit requires an explicit embed presentation selection")
  }
  const fields = value as Record<string, unknown>
  if ((fields.kind === "preserve" || fields.kind === "clear") && Object.keys(fields).length === 1) {
    return { kind: fields.kind }
  }
  if (fields.kind !== "replace" || !Object.hasOwn(fields, "embeds")
    || Object.keys(fields).some(key => !["kind", "embeds", "inlineUploads"].includes(key))) {
    throw new RangeError("Discord attachment edit presentation selection is invalid")
  }
  const layout = normalizeGuildRichEmbedLayout(fields.embeds)
  reviewGuildRichEmbedPresentation(layout, content)
  const inline = composeEmbedInlineUploads(fields, compileNormalizedGuildRichEmbedLayout(layout), uploads, content)
  return { kind: "replace", layout, ...inline?.selection }
}

export function compileAttachmentEditPresentation(
  value: MessageAttachmentEditPresentation | undefined,
): MessageAttachmentEditEmbedInput {
  if (!value || value.kind === "preserve") return {}
  if (value.kind === "clear") return { embeds: [] }
  if (value.kind !== "replace") throw new RangeError("Discord attachment edit presentation selection is invalid")
  return {
    embeds: compileNormalizedGuildRichEmbedLayout(value.layout),
    ...(value.inlineUploads ? { inlineUploads: value.inlineUploads } : {}),
  }
}
