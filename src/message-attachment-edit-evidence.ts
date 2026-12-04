import { isDeepStrictEqual, types as utilTypes } from "node:util"
import { basename, isAbsolute, resolve } from "node:path"
import { INLINE_UPLOAD_POSITIONS, observeEmbedUploadLayout, type ObservedEmbedUploadLayout } from "./channel-file-inline-image.js"
import {
  normalizeAttachmentEditPresentation,
  type MessageAttachmentEditPresentation,
  type MessageAttachmentEditPresentationInput,
} from "./message-attachment-edit-presentation.js"
import { captureChannelMoveSyncData } from "./channel-move-sync.js"
import { CONNECTOR_LIMITS, DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import type { RequestOptions } from "./types.js"
import { operationKeyHash } from "./write-input.js"

export const MESSAGE_ATTACHMENT_EDIT_LIMITS = Object.freeze({ bytes: 8_388_608, messageBytes: 262_144, depth: 16, nodes: 524_288, keys: 128, array: 1_000, attachments: DISCORD_LIMITS.channelMessageFiles, uploadBytes: DISCORD_LIMITS.attachmentBytes, wireBytes: 12 * 1_024 * 1_024 })
export class MessageAttachmentEditEvidenceError extends Error {
  constructor() { super("Discord message attachment-edit evidence is invalid or unavailable"); this.name = "MessageAttachmentEditEvidenceError" }
}
function fail(): never { throw new MessageAttachmentEditEvidenceError() }
function safePrototypes(): void {
  if (Object.getPrototypeOf(Array.prototype) !== Object.prototype || Object.getPrototypeOf(Object.prototype) !== null || Object.getOwnPropertyDescriptor(Object.prototype, "toJSON") || Object.getOwnPropertyDescriptor(Array.prototype, "toJSON")) fail()
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) { for (const child of Object.values(value)) freeze(child); Object.freeze(value) }
  return value
}
export function captureMessageAttachmentEditData<T>(value: T): T {
  try { safePrototypes(); return captureChannelMoveSyncData(value) } catch { fail() }
}
export function captureMessageAttachmentEditValue<T>(value: T): T { return freeze(captureMessageAttachmentEditData(value)) }
export function captureMessageAttachmentEditRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  try {
    safePrototypes()
    refuseInheritedSelections(value, ["signal"])
    return captureNativeRequestOptions(value)
  } catch { fail() }
}
export function canonicalMessageAttachmentEditId(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail()
  return value
}
export type MessageAttachmentEditEntry = { readonly kind: "retain"; readonly attachmentId: string } | { readonly kind: "upload"; readonly filePath: string; readonly filename?: string; readonly description?: string }
export interface MessageAttachmentEditRequest { readonly channelId: string; readonly messageId: string; readonly attachments: readonly MessageAttachmentEditEntry[]; readonly content?: string; readonly presentation?: MessageAttachmentEditPresentationInput; readonly operationKey: string }
export type MessageAttachmentEditContent = { readonly kind: "preserve" } | { readonly kind: "replace"; readonly value: string }
export type NormalizedMessageAttachmentEditEntry = { readonly kind: "retain"; readonly attachmentId: string } | { readonly kind: "upload"; readonly filePath: string; readonly filename: string; readonly description: string | null }
export interface NormalizedMessageAttachmentEditRequest { readonly channelId: string; readonly messageId: string; readonly attachments: readonly NormalizedMessageAttachmentEditEntry[]; readonly content: MessageAttachmentEditContent; readonly presentation?: MessageAttachmentEditPresentation; readonly operationKeyHash: string }
export interface MessageAttachmentEditAttachmentView { readonly id: string; readonly filename: string; readonly sizeBytes: number; readonly descriptionPresent: boolean }
export interface MessageAttachmentEditView { readonly id: string; readonly channelId: string; readonly content: string; readonly pinned: boolean; readonly attachments: readonly MessageAttachmentEditAttachmentView[]; readonly presentation?: ObservedEmbedUploadLayout }
export interface MessageAttachmentEditUpload { readonly filename: string; readonly sizeBytes: number; readonly description: string | null }
export interface MessageAttachmentEditTargetSelection { readonly retainedIds: readonly string[]; readonly uploads: readonly MessageAttachmentEditUpload[]; readonly content: MessageAttachmentEditContent; readonly presentation?: MessageAttachmentEditPresentation }
export interface MessageAttachmentEditTargetView { readonly retainedAttachmentIds: readonly string[]; readonly removedAttachmentIds: readonly string[]; readonly uploads: readonly (MessageAttachmentEditUpload & { readonly slot: number })[]; readonly content: MessageAttachmentEditContent; readonly presentation?: MessageAttachmentEditPresentation; readonly finalAttachmentCount: number; readonly writeRequired: boolean }
export interface MessageAttachmentEditObservedView { readonly id: string; readonly attachments: readonly MessageAttachmentEditAttachmentView[] }
declare const SNAPSHOT: unique symbol
declare const TARGET: unique symbol
declare const OBSERVED: unique symbol
export interface MessageAttachmentEditSnapshot { readonly [SNAPSHOT]: true }
export interface MessageAttachmentEditTarget { readonly [TARGET]: true }
export interface MessageAttachmentEditObserved { readonly [OBSERVED]: true }
type Data = Record<string, unknown>
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u
const FILENAME_CONTROL = /[\\/\u0000-\u001f\u007f]/u
const ORDINARY_ATTACHMENT_FLAGS = Object.freeze({ IS_REMIX: 1 << 2, IS_SPOILER: 1 << 3, CONTAINS_EXPLICIT_CONTENT: 1 << 4, IS_ANIMATED: 1 << 5, CONTAINS_GORE_CONTENT: 1 << 6, CONTAINS_SELF_HARM_CONTENT: 1 << 7 })
const ORDINARY_ATTACHMENT_FLAGS_MASK = ORDINARY_ATTACHMENT_FLAGS.IS_REMIX | ORDINARY_ATTACHMENT_FLAGS.IS_SPOILER | ORDINARY_ATTACHMENT_FLAGS.CONTAINS_EXPLICIT_CONTENT | ORDINARY_ATTACHMENT_FLAGS.IS_ANIMATED | ORDINARY_ATTACHMENT_FLAGS.CONTAINS_GORE_CONTENT | ORDINARY_ATTACHMENT_FLAGS.CONTAINS_SELF_HARM_CONTENT
function record(value: unknown, required: readonly string[] = [], optional?: readonly string[]): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const raw = value as Data
  if (required.some(key => !Object.hasOwn(raw, key)) || optional && Object.keys(raw).some(key => !required.includes(key) && !optional.includes(key))) fail()
  return raw
}
function own(raw: Data, key: string): unknown { if (!Object.hasOwn(raw, key)) fail(); return raw[key] }
function array(value: unknown, maximum: number = MESSAGE_ATTACHMENT_EDIT_LIMITS.array): unknown[] { if (!Array.isArray(value) || value.length > maximum) fail(); return value }
function text(value: unknown, maximum: number, controls = CONTROL): string {
  if (typeof value !== "string" || value.length > maximum || controls.test(value)) fail()
  try { encodeURIComponent(value) } catch { fail() }
  return value
}
function nonnegative(value: unknown, maximum = 2_147_483_647): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > maximum) fail(); return value }
function nameKey(value: string): string { return value.normalize("NFKC").toLocaleLowerCase("en-US") }
function uploadName(value: unknown): string {
  const name = text(value, DISCORD_LIMITS.attachmentFilenameCharacters, FILENAME_CONTROL)
  if (!name || name.trim() !== name || name === "." || name === "..") fail()
  const normalized = name.normalize("NFC")
  if (normalized.length > DISCORD_LIMITS.attachmentFilenameCharacters) fail()
  return normalized
}
function uploadDescription(value: unknown): string { const description = text(value, DISCORD_LIMITS.attachmentDescriptionCharacters); if (!description.trim()) fail(); return description }
function compareIds(a: string, b: string): number { return BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0 }
function refuseInheritedSelections(value: unknown, keys: readonly string[]): void {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail()
  const prototype = Object.getPrototypeOf(value)
  if (Array.isArray(value) ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) fail()
  for (const key of keys) if (!Object.hasOwn(value, key) && key in value) fail()
}
function normalizeRequest(raw: unknown): { captured: Readonly<MessageAttachmentEditRequest>; normalized: Readonly<NormalizedMessageAttachmentEditRequest> } {
  refuseInheritedSelections(raw, ["channelId", "messageId", "attachments", "content", "presentation", "operationKey"])
  const value = record(captureMessageAttachmentEditData(raw), ["channelId", "messageId", "attachments", "operationKey"], ["content", "presentation"])
  const channelId = canonicalMessageAttachmentEditId(value.channelId), messageId = canonicalMessageAttachmentEditId(value.messageId)
  const entries = array(value.attachments, MESSAGE_ATTACHMENT_EDIT_LIMITS.attachments)
  const ids = new Set<string>(), paths = new Set<string>(), names = new Set<string>()
  const attachments: NormalizedMessageAttachmentEditEntry[] = entries.map(entry => {
    refuseInheritedSelections(entry, ["kind", "attachmentId", "filePath", "filename", "description"])
    const file = record(entry, ["kind"])
    if (file.kind === "retain") {
      record(file, ["kind", "attachmentId"], [])
      const attachmentId = canonicalMessageAttachmentEditId(file.attachmentId)
      if (ids.has(attachmentId)) fail(); ids.add(attachmentId)
      return { kind: "retain", attachmentId }
    }
    if (file.kind !== "upload") fail()
    record(file, ["kind", "filePath"], ["filename", "description"])
    if (typeof file.filePath !== "string" || !isAbsolute(file.filePath) || file.filePath.trim() !== file.filePath || file.filePath.length > CONNECTOR_LIMITS.attachmentPathCharacters || file.filePath.includes("\0")) fail()
    text(file.filePath, CONNECTOR_LIMITS.attachmentPathCharacters)
    const filename = uploadName(Object.hasOwn(file, "filename") ? file.filename : basename(file.filePath))
    const description = Object.hasOwn(file, "description") ? uploadDescription(file.description) : null
    const path = resolve(file.filePath), key = nameKey(filename)
    if (paths.has(path) || names.has(key)) fail(); paths.add(path); names.add(key)
    return { kind: "upload", filePath: file.filePath, filename, description }
  })
  const content: MessageAttachmentEditContent = Object.hasOwn(value, "content") ? { kind: "replace", value: text(value.content, DISCORD_LIMITS.messageContentCharacters) } : { kind: "preserve" }
  if (typeof value.operationKey !== "string") fail()
  const keyHash = operationKeyHash(value.operationKey)
  const presentation = Object.hasOwn(value, "presentation")
    ? normalizeAttachmentEditPresentation(value.presentation, attachments.filter(row => row.kind === "upload"), content.kind === "replace" ? content.value : "")
    : undefined
  return { captured: freeze(value as unknown as MessageAttachmentEditRequest), normalized: freeze({ channelId, messageId, attachments, content, ...(presentation ? { presentation } : {}), operationKeyHash: keyHash }) }
}
export function captureMessageAttachmentEditRequest(raw: unknown): Readonly<MessageAttachmentEditRequest> { try { return normalizeRequest(raw).captured } catch { fail() } }
export function normalizeMessageAttachmentEditRequest(raw: unknown): Readonly<NormalizedMessageAttachmentEditRequest> { try { return normalizeRequest(raw).normalized } catch { fail() } }
interface MessageState { expected: Readonly<{ channelId: string; messageId: string; botId: string }>; view: Readonly<MessageAttachmentEditView>; witness: Readonly<Data>; stable: Readonly<Data>; attachments: readonly Readonly<Data>[] }
interface TargetState { before: MessageAttachmentEditSnapshot; view: Readonly<MessageAttachmentEditTargetView>; witness: Readonly<Data>; content: string }
interface ObservedState { view: Readonly<MessageAttachmentEditObservedView>; witness: Readonly<Data> }
const SNAPSHOTS = new WeakMap<object, MessageState>(), TARGETS = new WeakMap<object, TargetState>(), OBSERVATIONS = new WeakMap<object, ObservedState>()
function trusted<T>(map: WeakMap<object, T>, value: unknown): T { if (!value || typeof value !== "object") fail(); const result = map.get(value); if (!result) fail(); return result }
function attachmentView(raw: Readonly<Data>): MessageAttachmentEditAttachmentView { return { id: raw.id as string, filename: raw.filename as string, sizeBytes: raw.size as number, descriptionPresent: Object.hasOwn(raw, "description") } }
export function snapshotAttachmentEditMetadata(value: unknown): Readonly<Data> {
  refuseInheritedSelections(value, ["id", "filename", "size", "url", "proxy_url", "description", "content_type", "placeholder", "placeholder_version", "title", "width", "height", "duration_secs", "ephemeral", "flags", "is_spoiler", "waveform", "clip_created_at", "clip_participants", "application"])
  const raw = record(value, ["id", "filename", "size", "url", "proxy_url"])
  canonicalMessageAttachmentEditId(raw.id)
  if (!text(raw.filename, 1_024)) fail()
  nonnegative(raw.size)
  for (const field of ["url", "proxy_url"]) if (typeof raw[field] !== "string" || !raw[field]) fail()
  for (const field of ["description", "content_type", "placeholder"]) if (Object.hasOwn(raw, field)) text(raw[field], field === "description" ? DISCORD_LIMITS.attachmentDescriptionCharacters : MESSAGE_ATTACHMENT_EDIT_LIMITS.messageBytes)
  if (Object.hasOwn(raw, "title") && raw.title !== null) text(raw.title, 1_024)
  for (const field of ["width", "height"]) if (Object.hasOwn(raw, field) && raw[field] !== null) nonnegative(raw[field])
  if (Object.hasOwn(raw, "placeholder_version")) nonnegative(raw.placeholder_version)
  if (Object.hasOwn(raw, "duration_secs") && (typeof raw.duration_secs !== "number" || !Number.isFinite(raw.duration_secs) || raw.duration_secs < 0)) fail()
  if (Object.hasOwn(raw, "ephemeral") && raw.ephemeral !== false) fail()
  if (Object.hasOwn(raw, "flags")) { const bits = nonnegative(raw.flags); if ((bits & ~ORDINARY_ATTACHMENT_FLAGS_MASK) !== 0) fail() }
  if (Object.hasOwn(raw, "is_spoiler")) { if (typeof raw.is_spoiler !== "boolean" || Object.hasOwn(raw, "flags") && raw.is_spoiler !== (((raw.flags as number) & ORDINARY_ATTACHMENT_FLAGS.IS_SPOILER) !== 0)) fail() }
  for (const field of ["waveform", "clip_created_at", "clip_participants", "application"]) if (Object.hasOwn(raw, field)) fail()
  const stable: Data = {}
  for (const [key, value] of Object.entries(raw)) if (key !== "url" && key !== "proxy_url") Object.defineProperty(stable, key, { value, enumerable: true })
  return freeze(stable)
}
const MESSAGE_REQUIRED = Object.freeze(["id", "channel_id", "author", "type", "content", "timestamp", "edited_timestamp", "flags", "pinned", "tts", "mention_everyone", "mentions", "mention_roles", "attachments", "embeds", "components"])
const MESSAGE_FORBIDDEN = Object.freeze(["message_reference", "referenced_message", "poll", "webhook_id", "interaction", "interaction_metadata", "application", "application_id", "call", "activity", "thread", "role_subscription_data", "purchase_notification", "shared_client_theme", "resolved", "lobby_member", "actor", "mention_channels"])
function parseMessage(rawValue: unknown, expectedValue: { channelId: string; messageId: string; botId: string }, reviewPresentation: boolean): MessageState {
  const expected = record(captureMessageAttachmentEditData(expectedValue), ["channelId", "messageId", "botId"], [])
  for (const field of ["channelId", "messageId", "botId"]) canonicalMessageAttachmentEditId(expected[field])
  const raw = record(captureMessageAttachmentEditData(rawValue), MESSAGE_REQUIRED)
  refuseInheritedSelections(raw, [...MESSAGE_REQUIRED, ...MESSAGE_FORBIDDEN, "guild_id", "stickers", "sticker_items", "message_snapshots"])
  safePrototypes()
  if (Buffer.byteLength(JSON.stringify(raw), "utf8") > MESSAGE_ATTACHMENT_EDIT_LIMITS.messageBytes) fail()
  const author = record(raw.author, ["id", "bot"])
  refuseInheritedSelections(author, ["id", "bot", "system"])
  if (canonicalMessageAttachmentEditId(raw.id) !== expected.messageId || canonicalMessageAttachmentEditId(raw.channel_id) !== expected.channelId || canonicalMessageAttachmentEditId(author.id) !== expected.botId || author.bot !== true || Object.hasOwn(author, "system") && author.system !== false || raw.type !== 0 || raw.flags !== 0 || typeof raw.pinned !== "boolean" || raw.tts !== false || typeof raw.mention_everyone !== "boolean") fail()
  if (Object.hasOwn(raw, "guild_id")) canonicalMessageAttachmentEditId(raw.guild_id)
  const content = text(raw.content, DISCORD_LIMITS.messageContentCharacters)
  const timestamp = normalizeExactIsoTimestamp(raw.timestamp), editedTimestamp = raw.edited_timestamp === null ? null : normalizeExactIsoTimestamp(raw.edited_timestamp)
  if (array(raw.components).length || !reviewPresentation && array(raw.embeds).length) fail()
  for (const key of ["stickers", "sticker_items", "message_snapshots"]) if (Object.hasOwn(raw, key) && array(raw[key]).length) fail()
  for (const key of MESSAGE_FORBIDDEN) if (Object.hasOwn(raw, key)) fail()
  const mentions = array(raw.mentions).map(value => canonicalMessageAttachmentEditId(own(record(value), "id"))).sort(compareIds), roles = array(raw.mention_roles).map(canonicalMessageAttachmentEditId).sort(compareIds)
  if (new Set(mentions).size !== mentions.length || new Set(roles).size !== roles.length) fail()
  const rawAttachments = array(raw.attachments, MESSAGE_ATTACHMENT_EDIT_LIMITS.attachments)
  const attachments = rawAttachments.map(snapshotAttachmentEditMetadata).sort((a, b) => compareIds(a.id as string, b.id as string))
  if (new Set(attachments.map(row => row.id)).size !== attachments.length) fail()
  const presentation = reviewPresentation
    ? captureMessageAttachmentEditValue(observeEmbedUploadLayout(array(raw.embeds), expected.channelId as string,
      rawAttachments.map(value => {
        const attachment = record(value)
        return { id: attachment.id as string, filename: attachment.filename as string, url: attachment.url }
      })))
    : undefined
  const stable: Data = {}
  const excluded = new Set(["author", "mentions", "mention_roles", "attachments", "timestamp", "edited_timestamp", "reactions", "nonce"])
  for (const [key, value] of Object.entries(raw)) if (!excluded.has(key) && !(presentation && key === "embeds")) Object.defineProperty(stable, key, { value, enumerable: true })
  const complete = { ...stable, author: { id: expected.botId, bot: true }, mentions, mention_roles: roles, timestamp, attachments, ...(presentation ? { presentation } : {}) }
  const view = { id: raw.id as string, channelId: raw.channel_id as string, content, pinned: raw.pinned as boolean, attachments: attachments.map(attachmentView), ...(presentation ? { presentation } : {}) }
  return { expected: freeze(expected as unknown as MessageState["expected"]), view: freeze(view), stable: freeze(complete), witness: freeze({ ...complete, edited_timestamp: editedTimestamp }), attachments }
}
export function snapshotMessageAttachmentEdit(raw: unknown, expected: { channelId: string; messageId: string; botId: string }, reviewPresentation = false): MessageAttachmentEditSnapshot {
  try { const state = parseMessage(raw, expected, reviewPresentation), handle = Object.freeze({}) as MessageAttachmentEditSnapshot; SNAPSHOTS.set(handle, state); return handle } catch { fail() }
}
export function messageAttachmentEditView(snapshot: MessageAttachmentEditSnapshot): Readonly<MessageAttachmentEditView> { return trusted(SNAPSHOTS, snapshot).view }
export function messageAttachmentEditWitness(snapshot: MessageAttachmentEditSnapshot): Readonly<Data> { return trusted(SNAPSHOTS, snapshot).witness }
function normalizeContent(value: unknown): MessageAttachmentEditContent {
  refuseInheritedSelections(value, ["kind", "value"])
  const raw = record(value, ["kind"])
  if (raw.kind === "preserve") { record(raw, ["kind"], []); return { kind: "preserve" } }
  if (raw.kind !== "replace") fail()
  record(raw, ["kind", "value"], []); return { kind: "replace", value: text(raw.value, DISCORD_LIMITS.messageContentCharacters) }
}
export function deriveMessageAttachmentEditTarget(before: MessageAttachmentEditSnapshot, selection: MessageAttachmentEditTargetSelection): MessageAttachmentEditTarget {
  try {
    const state = trusted(SNAPSHOTS, before), raw = record(captureMessageAttachmentEditData(selection), ["retainedIds", "uploads", "content"], ["presentation"])
    const retainedIds = array(raw.retainedIds, MESSAGE_ATTACHMENT_EDIT_LIMITS.attachments).map(canonicalMessageAttachmentEditId).sort(compareIds)
    const currentIds = new Set(state.attachments.map(row => row.id as string)), retained = new Set(retainedIds)
    if (retained.size !== retainedIds.length || retainedIds.some(id => !currentIds.has(id))) fail()
    const names = new Set(state.attachments.filter(row => retained.has(row.id as string)).map(row => nameKey(row.filename as string)))
    let uploadBytes = 0, slot = 0
    const uploads = array(raw.uploads, MESSAGE_ATTACHMENT_EDIT_LIMITS.attachments).map(value => {
      const upload = record(value, ["filename", "sizeBytes", "description"], []), filename = uploadName(upload.filename), sizeBytes = nonnegative(upload.sizeBytes, MESSAGE_ATTACHMENT_EDIT_LIMITS.uploadBytes)
      if (filename !== upload.filename || sizeBytes < 1 || names.has(nameKey(filename))) fail()
      names.add(nameKey(filename)); uploadBytes += sizeBytes
      if (uploadBytes > MESSAGE_ATTACHMENT_EDIT_LIMITS.uploadBytes) fail()
      const description = upload.description === null ? null : uploadDescription(upload.description)
      while (retained.has(String(slot))) slot++
      if (slot >= MESSAGE_ATTACHMENT_EDIT_LIMITS.attachments) fail()
      return { slot: slot++, filename, sizeBytes, description }
    })
    const content = normalizeContent(raw.content), effectiveContent = content.kind === "preserve" ? state.view.content : content.value
    const presentation = raw.presentation as MessageAttachmentEditPresentation | undefined
    if (Boolean(presentation) !== Boolean(state.view.presentation)) fail()
    const currentPresentation = state.view.presentation
    if (presentation?.kind === "preserve" && currentPresentation?.inlineUploads.some(row => !retained.has(row.attachmentId))) fail()
    const finalAttachmentCount = retainedIds.length + uploads.length
    const hasEmbeds = presentation?.kind === "replace" || presentation?.kind === "preserve" && currentPresentation?.layout
    if (finalAttachmentCount > MESSAGE_ATTACHMENT_EDIT_LIMITS.attachments || !effectiveContent.length && !finalAttachmentCount && !hasEmbeds) fail()
    const embedsChange = presentation?.kind === "replace" || presentation?.kind === "clear" && currentPresentation?.layout !== null
    const mentionChange = content.kind === "replace" && ((state.stable.mentions as readonly unknown[]).length > 0 || (state.stable.mention_roles as readonly unknown[]).length > 0 || state.stable.mention_everyone === true)
    const removedAttachmentIds = [...currentIds].filter(id => !retained.has(id)).sort(compareIds), writeRequired = uploads.length > 0 || removedAttachmentIds.length > 0 || effectiveContent !== state.view.content || mentionChange || embedsChange
    const view = freeze({ retainedAttachmentIds: retainedIds, removedAttachmentIds, uploads, content, ...(presentation ? { presentation } : {}), finalAttachmentCount, writeRequired })
    const handle = Object.freeze({}) as MessageAttachmentEditTarget
    TARGETS.set(handle, { before, view, witness: freeze({ ...view, effectiveContent }), content: effectiveContent })
    return handle
  } catch { fail() }
}
export function messageAttachmentEditTargetView(target: MessageAttachmentEditTarget): Readonly<MessageAttachmentEditTargetView> { return trusted(TARGETS, target).view }
export function messageAttachmentEditTargetWitness(target: MessageAttachmentEditTarget): Readonly<Data> { return trusted(TARGETS, target).witness }
export function matchMessageAttachmentEditResponse(raw: unknown, before: MessageAttachmentEditSnapshot, target: MessageAttachmentEditTarget): MessageAttachmentEditObserved {
  try {
    const old = trusted(SNAPSHOTS, before), selected = trusted(TARGETS, target)
    if (selected.before !== before) fail()
    const next = parseMessage(raw, old.expected, Boolean(selected.view.presentation)), retained = new Set(selected.view.retainedAttachmentIds), oldIds = new Set(old.attachments.map(row => row.id))
    if (next.attachments.length !== selected.view.finalAttachmentCount || next.view.content !== selected.content) fail()
    for (const id of selected.view.retainedAttachmentIds) if (!isDeepStrictEqual(old.attachments.find(row => row.id === id), next.attachments.find(row => row.id === id))) fail()
    if (selected.view.removedAttachmentIds.some(id => next.attachments.some(row => row.id === id))) fail()
    const fresh = next.attachments.filter(row => !retained.has(row.id as string))
    if (fresh.length !== selected.view.uploads.length || fresh.some(row => oldIds.has(row.id))) fail()
    for (const upload of selected.view.uploads) {
      const matches = fresh.filter(row => row.filename === upload.filename)
      if (matches.length !== 1) fail()
      const row = matches[0]!
      if (row.size !== upload.sizeBytes || (upload.description === null ? Object.hasOwn(row, "description") : !Object.hasOwn(row, "description") || row.description !== upload.description)) fail()
    }
    const expected: Data = { ...old.stable, content: selected.content, attachments: next.attachments }
    if (selected.view.content.kind === "replace") Object.assign(expected, { mentions: [], mention_roles: [], mention_everyone: false })
    const presentation = selected.view.presentation
    if (presentation?.kind === "clear") expected.presentation = { layout: null, inlineUploads: [] }
    if (presentation?.kind === "replace") {
      expected.presentation = {
        layout: presentation.layout,
        inlineUploads: (presentation.inlineUploads ?? []).map(binding => ({
          ...binding, attachmentId: fresh.find(row => row.filename === binding.filename)!.id,
        })).sort((left, right) => left.embedIndex - right.embedIndex
          || INLINE_UPLOAD_POSITIONS.indexOf(left.position) - INLINE_UPLOAD_POSITIONS.indexOf(right.position)),
      }
    }
    if (!isDeepStrictEqual(expected, next.stable)) fail()
    const handle = Object.freeze({}) as MessageAttachmentEditObserved
    OBSERVATIONS.set(handle, { view: freeze({ id: next.view.id, attachments: next.view.attachments }), witness: next.stable })
    return handle
  } catch { fail() }
}
export function messageAttachmentEditObservedView(observed: MessageAttachmentEditObserved): Readonly<MessageAttachmentEditObservedView> { return trusted(OBSERVATIONS, observed).view }
export function messageAttachmentEditObservedWitness(observed: MessageAttachmentEditObserved): Readonly<Data> { return trusted(OBSERVATIONS, observed).witness }
