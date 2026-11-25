import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { types } from "node:util"
import {
  canonicalComponentMediaId,
  captureComponentMediaValue,
  COMPONENT_MEDIA_BUTTON_VERSION,
  COMPONENT_MEDIA_LIMITS,
  componentMediaDisplayProjection,
  componentMediaResponseMatches,
  componentMediaResponseView,
  componentMediaResponseWitness,
  parseComponentMediaButtonId,
  resolveComponentMediaLayout,
  reviewComponentMediaIntent,
  type ComponentMediaBinding,
  type ComponentMediaButtonDescriptor,
  type ComponentMediaDisplay,
  type ComponentMediaResponseSnapshot,
  type NormalizedComponentMediaIntent,
  type ResolvedComponentMediaLayout,
} from "./component-media-layout.js"
import { stableString } from "./normalize.js"
import {
  captureComponentMediaMessageReceipt,
  OPERATION_KEY_HASH_PATTERN,
  type CompletedComponentMediaMessageReceipt,
  type ComponentMediaButtonSourceReader,
  type ComponentMediaMessageOperationReceipt,
} from "./operation-store.js"
import type { RequestButtonScope } from "./request-button.js"

const DOMAIN = Object.freeze({
  key: "guildcontrol-component-media-verification-key.v1\0",
  request: "guildcontrol-component-media-request.v1\0",
  layout: "guildcontrol-component-media-layout.v1\0",
  route: "guildcontrol-component-media-route.v1\0",
  tag: "guildcontrol-component-media-tag.v1\0",
  locator: "guildcontrol-component-media-locator.v1\0",
  source: "guildcontrol-component-media-source.v1\0",
})
const SCOPE_KEYS = ["applicationId", "botId", "guildId", "channelId"] as const
const REQUEST_KEYS = [
  "action", "channelId", "messageId", "notifyReplyAuthor", "notifyUserIds", "operationKeyHash",
  "replyToMessageId", "acknowledgeRemovedAttachmentIds", "intent",
] as const
const MINIMUM_KEY_BYTES = 16
const MAXIMUM_KEY_BYTES = 1024
const TYPED_ARRAY = Object.getPrototypeOf(Uint8Array.prototype)
const KEY_LENGTH = Object.getOwnPropertyDescriptor(TYPED_ARRAY, "byteLength")!.get!
const KEY_BUFFER = Object.getOwnPropertyDescriptor(TYPED_ARRAY, "buffer")!.get!
function invalid(): never { throw new RangeError("Discord component media proof is invalid or unavailable") }

function keyCopy(key: Uint8Array): Uint8Array {
  if (types.isProxy(key) || !types.isUint8Array(key)) invalid()
  const length = KEY_LENGTH.call(key) as number
  if (length < MINIMUM_KEY_BYTES || length > MAXIMUM_KEY_BYTES || types.isSharedArrayBuffer(KEY_BUFFER.call(key))) invalid()
  return new Uint8Array(key)
}

function exact<T extends object>(input: T, keys: readonly string[]): T {
  const owned = captureComponentMediaValue(input)
  if (!owned || typeof owned !== "object" || Array.isArray(owned) || Object.keys(owned).length !== keys.length
    || !keys.every(key => Object.hasOwn(owned, key))) invalid()
  return owned
}
function ownScope(input: RequestButtonScope): RequestButtonScope {
  const scope = exact(input, SCOPE_KEYS)
  for (const key of SCOPE_KEYS) canonicalComponentMediaId(scope[key])
  return scope
}
function operationHash(value: string): string {
  if (typeof value !== "string" || !OPERATION_KEY_HASH_PATTERN.test(value)) invalid()
  return value
}
function hash(domain: string, value: string): string {
  return "sha256:" + createHash("sha256").update(domain).update(value).digest("hex")
}
function mac(key: Uint8Array, domain: string, value: unknown): Buffer {
  return createHmac("sha256", key).update(domain).update(stableString(value)).digest()
}
function token(bytes: Buffer): string {
  return bytes.subarray(0, COMPONENT_MEDIA_LIMITS.buttonTokenBytes).toString("base64url")
}
function matches(left: string, right: string): boolean {
  const a = Buffer.from(left), b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function componentMediaVerificationKey(botToken: string): Uint8Array {
  if (typeof botToken !== "string" || !botToken.trim()) invalid()
  return createHmac("sha256", botToken).update(DOMAIN.key).digest()
}

export interface ComponentMediaRequestProofInput {
  readonly action: "create" | "edit"
  readonly channelId: string
  readonly messageId: string | null
  readonly notifyReplyAuthor: boolean
  readonly notifyUserIds: readonly string[]
  readonly operationKeyHash: string
  readonly replyToMessageId: string | null
  readonly acknowledgeRemovedAttachmentIds: readonly string[] | null
  readonly intent: NormalizedComponentMediaIntent
}
export function componentMediaRequestDigest(
  key: Uint8Array, applicationId: string, botId: string, input: ComponentMediaRequestProofInput,
): string {
  const request = exact(input, REQUEST_KEYS)
  canonicalComponentMediaId(applicationId)
  canonicalComponentMediaId(botId)
  canonicalComponentMediaId(request.channelId)
  operationHash(request.operationKeyHash)
  if (request.action !== "create" && request.action !== "edit" || typeof request.notifyReplyAuthor !== "boolean"
    || !Array.isArray(request.notifyUserIds) || (request.action === "edit"
      ? request.messageId === null || request.replyToMessageId !== null || request.notifyReplyAuthor || !Array.isArray(request.acknowledgeRemovedAttachmentIds)
      : request.messageId !== null || request.acknowledgeRemovedAttachmentIds !== null || request.replyToMessageId === null && request.notifyReplyAuthor)) invalid()
  if (request.replyToMessageId !== null) canonicalComponentMediaId(request.replyToMessageId)
  if (request.messageId !== null) canonicalComponentMediaId(request.messageId)
  const ack = request.acknowledgeRemovedAttachmentIds
  if (ack !== null && (ack.length > COMPONENT_MEDIA_LIMITS.attachments || new Set(ack.map(canonicalComponentMediaId)).size !== ack.length)) invalid()
  const { attachments, notificationUserIds } = reviewComponentMediaIntent(request.intent, request.notifyUserIds)
  if (request.action === "create" && attachments.some(file => file.kind !== "upload")) invalid()
  return "hmac-sha256:" + mac(keyCopy(key), DOMAIN.request, {
    applicationId, botId, request: { ...request, notifyUserIds: notificationUserIds, acknowledgeRemovedAttachmentIds: ack && [...ack].sort() },
  }).toString("hex")
}

function layoutDigest(display: ComponentMediaDisplay): string { return hash(DOMAIN.layout, stableString(display)) }
function routeToken(key: Uint8Array, scope: RequestButtonScope, op: string, layout: string): string {
  return token(mac(key, DOMAIN.route, { ...scope, operationKeyHash: op, layoutDigest: layout }))
}
function tagToken(key: Uint8Array, scope: RequestButtonScope, layout: string, route: string, descriptor: ComponentMediaButtonDescriptor): string {
  const { index, path, label, style, disabled } = descriptor
  return token(mac(key, DOMAIN.tag, { ...scope, layoutDigest: layout, route, index, path, label, style, disabled, version: COMPONENT_MEDIA_BUTTON_VERSION }))
}

export interface SignedComponentMediaButtons {
  readonly layout: ResolvedComponentMediaLayout
  readonly customIds: readonly string[]
  readonly routeHash: string | null
}
export function signComponentMediaButtons(
  buttonKey: Uint8Array, scope: RequestButtonScope, operationKeyHash: string, intent: NormalizedComponentMediaIntent, bindings: readonly ComponentMediaBinding[],
): SignedComponentMediaButtons {
  const key = keyCopy(buttonKey), ownedScope = ownScope(scope), op = operationHash(operationKeyHash)
  const layout = resolveComponentMediaLayout(intent, bindings)
  const { requestButtons } = reviewComponentMediaIntent(intent)
  const digest = layoutDigest(componentMediaDisplayProjection(layout))
  const route = routeToken(key, ownedScope, op, digest)
  const customIds = requestButtons.map(descriptor => [
    COMPONENT_MEDIA_BUTTON_VERSION, route, descriptor.index.toString(36), tagToken(key, ownedScope, digest, route, descriptor),
  ].join("."))
  return Object.freeze({ layout, customIds: Object.freeze(customIds), routeHash: customIds.length ? hash(DOMAIN.locator, route) : null })
}

function authenticatedDisplay(key: Uint8Array, scope: RequestButtonScope, snapshot: ComponentMediaResponseSnapshot) {
  const view = componentMediaResponseView(snapshot)
  if (componentMediaResponseWitness(snapshot).channelId !== scope.channelId) invalid()
  const digest = layoutDigest(view.display)
  for (const button of view.requestButtons) {
    const { index, route, tag } = parseComponentMediaButtonId(button.customId)
    if (index !== button.index || route !== view.route || !matches(tag, tagToken(key, scope, digest, route, button))) invalid()
  }
  return { view, layoutDigest: digest, routeHash: view.route === null ? null : hash(DOMAIN.locator, view.route) }
}

function sourceDigest(
  key: Uint8Array, buttonKey: Uint8Array, receipt: Readonly<ComponentMediaMessageOperationReceipt>, messageId: string,
  evidence: ReturnType<typeof authenticatedDisplay>,
): string {
  canonicalComponentMediaId(messageId)
  const { applicationId, botId, guildId, channelId, action, activityId, operationKeyHash, requestDigest, planDigest } = receipt
  const scope = { applicationId, botId, guildId, channelId }
  const { view, routeHash } = evidence
  if (receipt.routeHash !== routeHash || (action === "edit" || receipt.status === "completed") && receipt.resourceId !== messageId
    || view.route !== null && !matches(view.route, routeToken(buttonKey, scope, operationKeyHash, evidence.layoutDigest))) invalid()
  const attachments = view.attachments.map(({ id, filename, sizeBytes, descriptionPresent, description }) =>
    ({ id, filename, sizeBytes, descriptionPresent, description }))
  return "hmac-sha256:" + mac(key, DOMAIN.source, {
    ...scope, action, activityId, messageId, operationKeyHash, requestDigest, planDigest, route: view.route,
    display: view.display, attachments, occurrences: view.occurrences,
  }).toString("hex")
}

export function componentMediaSourceProofDigest(
  key: Uint8Array, buttonKey: Uint8Array, expectedPending: ComponentMediaMessageOperationReceipt, messageId: string,
  expectedLayout: ResolvedComponentMediaLayout, snapshot: ComponentMediaResponseSnapshot,
): string {
  const receipt = captureComponentMediaMessageReceipt(expectedPending)
  if (receipt.status !== "pending" || !componentMediaResponseMatches(expectedLayout, snapshot)) invalid()
  const signingKey = keyCopy(buttonKey)
  const { applicationId, botId, guildId, channelId } = receipt
  const evidence = authenticatedDisplay(signingKey, { applicationId, botId, guildId, channelId }, snapshot)
  return sourceDigest(keyCopy(key), signingKey, receipt, messageId, evidence)
}

function verifiedReceipt(
  mediaKey: Uint8Array, buttonKey: Uint8Array, scope: RequestButtonScope, messageId: string, input: unknown,
  evidence: ReturnType<typeof authenticatedDisplay>,
): CompletedComponentMediaMessageReceipt | undefined {
  const receipt = captureComponentMediaMessageReceipt(input)
  if (receipt.status !== "completed" || receipt.sourceProofDigest === null || !SCOPE_KEYS.every(key => scope[key] === receipt[key])) return undefined
  return matches(receipt.sourceProofDigest, sourceDigest(mediaKey, buttonKey, receipt, messageId, evidence)) ? receipt as CompletedComponentMediaMessageReceipt : undefined
}

export function verifyComponentMediaSource(
  mediaKey: Uint8Array, buttonKey: Uint8Array, scope: RequestButtonScope, messageId: string, snapshot: ComponentMediaResponseSnapshot,
  completedReceipt: ComponentMediaMessageOperationReceipt,
): boolean {
  try {
    const owned = ownScope(scope), signingKey = keyCopy(buttonKey)
    return !!verifiedReceipt(keyCopy(mediaKey), signingKey, owned, messageId, completedReceipt, authenticatedDisplay(signingKey, owned, snapshot))
  } catch { return false }
}

export interface ComponentMediaButtonVerifier {
  readonly version: "gcm1"
  verify(scope: RequestButtonScope, messageId: string, snapshot: ComponentMediaResponseSnapshot, clickedCustomId: string): Promise<CompletedComponentMediaMessageReceipt | undefined>
  verifyMessage(scope: RequestButtonScope, messageId: string, snapshot: ComponentMediaResponseSnapshot): Promise<CompletedComponentMediaMessageReceipt | undefined>
}
function sourceReader(reader: ComponentMediaButtonSourceReader): ComponentMediaButtonSourceReader["getComponentMediaButtonSource"] {
  let current: unknown = reader
  for (let depth = 0; depth < COMPONENT_MEDIA_LIMITS.captureDepth && current && typeof current === "object" && current !== Object.prototype; depth++) {
    if (types.isProxy(current)) invalid()
    const field = Object.getOwnPropertyDescriptor(current, "getComponentMediaButtonSource")
    if (field) {
      if (!Object.hasOwn(field, "value") || typeof field.value !== "function" || types.isProxy(field.value)) invalid()
      const read = field.value as ComponentMediaButtonSourceReader["getComponentMediaButtonSource"]
      return routeHash => Reflect.apply(read, reader, [routeHash])
    }
    current = Object.getPrototypeOf(current)
  }
  return invalid()
}
export function createComponentMediaButtonVerifier(
  mediaKey: Uint8Array, buttonKey: Uint8Array, reader: ComponentMediaButtonSourceReader,
): ComponentMediaButtonVerifier {
  const sourceKey = keyCopy(mediaKey), signingKey = keyCopy(buttonKey)
  const lookup = sourceReader(reader)
  async function resolve(scope: RequestButtonScope, messageId: string, snapshot: ComponentMediaResponseSnapshot, click: unknown, requireClick: boolean) {
    try {
      const owned = ownScope(scope)
      canonicalComponentMediaId(messageId)
      const evidence = authenticatedDisplay(signingKey, owned, snapshot)
      if (evidence.routeHash === null) return undefined
      if (requireClick) {
        const parsed = parseComponentMediaButtonId(click)
        const button = evidence.view.requestButtons[parsed.index]
        if (!button || button.disabled || button.customId !== click) return undefined
      }
      const raw = await lookup(evidence.routeHash)
      if (!raw) return undefined
      const source = exact(raw, ["pointer", "receipt"])
      const pointer = exact(source.pointer, ["schemaVersion", "routeHash", "operationKeyHash"])
      if (pointer.schemaVersion !== 1 || pointer.routeHash !== evidence.routeHash || pointer.operationKeyHash !== source.receipt.operationKeyHash) return undefined
      return verifiedReceipt(sourceKey, signingKey, owned, messageId, source.receipt, evidence)
    } catch { return undefined }
  }
  return Object.freeze({
    version: COMPONENT_MEDIA_BUTTON_VERSION,
    verify: (scope, messageId, snapshot, clickedCustomId) => resolve(scope, messageId, snapshot, clickedCustomId, true),
    verifyMessage: (scope, messageId, snapshot) => resolve(scope, messageId, snapshot, null, false),
  } satisfies ComponentMediaButtonVerifier)
}
