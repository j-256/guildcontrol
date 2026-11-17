import assert from "node:assert/strict"
import test from "node:test"

import {
  captureWebhookAvatarData,
  captureWebhookAvatarRequestOptions,
  captureWebhookAvatarValue,
  normalizeWebhookAvatarAction,
  projectWebhookAvatarInventory,
  projectWebhookAvatarState,
  webhookAvatarBody,
  WebhookAvatarTransportEvidenceError,
} from "../src/webhook-avatar.js"

function raw(overrides: Record<string, unknown> = {}) {
  return { id: "100", type: 1, channel_id: "200", guild_id: "300", application_id: null, avatar: null, name: null, ...overrides }
}
function png() {
  const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6
  const chunk = (type: string, data = Buffer.alloc(0)) => { const length = Buffer.alloc(4); length.writeUInt32BE(data.length); return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]) }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IEND")])
}

test("avatar state preserves explicit nullable ownership and private opaque avatar metadata", () => {
  const state = projectWebhookAvatarState(raw({ avatar: "opaque_future-Hash", token: "private-token", url: "private-url", private_unknown: "private-value" }), "200", "300")
  assert.equal(state.webhook.applicationId, null)
  assert.equal(state.webhook.name, null)
  assert.equal(state.avatarHash, "opaque_future-Hash")
  assert.equal(state.creatorObserved, false)
  assert.equal(state.guildObserved, true)
  assert.equal(state.unknownFieldCount, 1)
  assert.doesNotMatch(JSON.stringify(state), /private-token|private-url|private-value|private_unknown/u)
  assert.equal(projectWebhookAvatarState(raw()).avatarHash, null)
})

test("avatar proof refuses missing required fields and noncanonical or mismatched Incoming identities", () => {
  for (const key of ["id", "type", "channel_id", "application_id", "name", "avatar", "guild_id"]) {
    const value = raw(); delete (value as Record<string, unknown>)[key]
    assert.throws(() => projectWebhookAvatarState(value), WebhookAvatarTransportEvidenceError)
    assert.throws(() => projectWebhookAvatarState(raw({ [key]: undefined })), WebhookAvatarTransportEvidenceError)
  }
  for (const change of [{ id: "0100" }, { id: "0" }, { type: 4 }, { channel_id: null }, { guild_id: null }, { application_id: "0400" }, { avatar: "" }, { avatar: "x".repeat(129) }, { avatar: "private\ntext" }, { name: "\uD800" }]) {
    assert.throws(() => projectWebhookAvatarState(raw(change)), WebhookAvatarTransportEvidenceError)
  }
  assert.throws(() => projectWebhookAvatarState(raw(), "201", "300"), WebhookAvatarTransportEvidenceError)
  assert.throws(() => projectWebhookAvatarState(raw(), "200", "301"), WebhookAvatarTransportEvidenceError)
})

test("optional creator and guild observations retain omission versus explicit null without returning profiles", () => {
  assert.equal(projectWebhookAvatarState(raw({ user: null })).creatorObserved, true)
  const creator = projectWebhookAvatarState(raw({ user: { id: "400", username: "private-creator", avatar: "private-avatar" } }))
  assert.equal(creator.creatorObserved, true)
  assert.equal(creator.webhook.creatorUserId, "400")
  assert.doesNotMatch(JSON.stringify(creator), /private-/u)
  for (const user of [undefined, {}, { id: "0400" }, []]) assert.throws(() => projectWebhookAvatarState(raw({ user })), WebhookAvatarTransportEvidenceError)
  for (const type of [2, 3]) {
    const absent = raw({ type, channel_id: null }); delete (absent as Record<string, unknown>).guild_id
    const state = projectWebhookAvatarState(absent, "200", "300")
    assert.equal(state.guildObserved, false)
    assert.equal(state.webhook.guildId, null)
    assert.equal(state.webhook.channelId, null)
    assert.equal(projectWebhookAvatarState({ ...absent, guild_id: null }, "200", "300").guildObserved, true)
    assert.throws(() => projectWebhookAvatarState({ ...absent, guild_id: "301" }, "200", "300"), WebhookAvatarTransportEvidenceError)
  }
})

test("inventory retains every known type and source identity and refuses duplicate or sparse rows", () => {
  const inventory = [raw(), raw({ id: "101", type: 2, source_channel: { id: "501", name: "private-source" }, source_guild: { id: "502", icon: "private-icon" } }), raw({ id: "102", type: 3 })]
  const state = projectWebhookAvatarInventory(inventory, "200", "300")
  assert.deepEqual(state.map(row => row.webhook.type), [1, 2, 3])
  assert.equal(state[1]!.webhook.sourceChannelId, "501")
  assert.equal(state[1]!.webhook.sourceGuildId, "502")
  assert.doesNotMatch(JSON.stringify(state), /private-source|private-icon/u)
  for (const values of [[raw(), raw()], Array(2), [...inventory, raw({ id: "103", type: 99 })], Array.from({ length: 16 }, (_, index) => raw({ id: String(index + 1) }))]) {
    assert.throws(() => projectWebhookAvatarInventory(values), WebhookAvatarTransportEvidenceError)
  }
})

test("closed webhook graph capture refuses getters proxies cycles and serialization hooks without callbacks", () => {
  let callbacks = 0
  const cycle: Record<string, unknown> = {}; cycle.self = cycle
  const accessor = Object.defineProperty(raw(), "avatar", { enumerable: true, get() { callbacks++; return null } })
  const inherited = Object.create(raw())
  const proxy = new Proxy(raw(), { ownKeys() { callbacks++; return [] }, getPrototypeOf() { callbacks++; return Object.prototype } })
  for (const value of [accessor, inherited, proxy, raw({ user: proxy }), raw({ private: cycle }), raw({ toJSON() { callbacks++; return {} } }), raw({ [Symbol("private")]: true })]) {
    assert.throws(() => projectWebhookAvatarState(value), WebhookAvatarTransportEvidenceError)
  }
  assert.equal(callbacks, 0)
  const original = raw({ user: { id: "400" } }); const copy = captureWebhookAvatarData(original) as typeof original
  original.avatar = "late-private-avatar" as never
  assert.equal(copy.avatar, null)
})

test("avatar action normalization captures exact set or clear selectors and rejects callback graphs", () => {
  const action = { action: "set", filePath: "/private/image.png" }
  const result = normalizeWebhookAvatarAction(action); action.filePath = "/private/replaced.png"
  assert.deepEqual(result, { action: "set", filePath: "/private/image.png" })
  assert.deepEqual(normalizeWebhookAvatarAction({ action: "clear" }), { action: "clear" })
  let callbacks = 0
  for (const value of [undefined, null, [], { action: "clear", filePath: "/private/image" }, { action: "set", filePath: undefined }, { action: "set", filePath: "https://private.invalid/image" }, { action: "set", filePath: "/private/../image" }, { action: "clear", extra: undefined }, Object.defineProperty({}, "action", { enumerable: true, get() { callbacks++; return "clear" } }), new Proxy({}, { ownKeys() { callbacks++; return [] } })]) assert.throws(() => normalizeWebhookAvatarAction(value), RangeError)
  assert.equal(callbacks, 0)
})

test("avatar upload emits exact MIME image data or explicit null and refuses format mismatch and unsafe bytes", () => {
  const bytes = png()
  assert.equal(webhookAvatarBody({ kind: "clear" }), null)
  assert.equal(webhookAvatarBody({ kind: "image", format: "png", bytes }), `data:image/png;base64,${bytes.toString("base64")}`)
  let callbacks = 0
  for (const value of [{ kind: "clear", bytes }, { kind: "image", format: "jpeg", bytes }, { kind: "image", format: "png", bytes: new Uint8Array(1_048_577) }, { kind: "image", format: "png", bytes: new Proxy(bytes, { getPrototypeOf() { callbacks++; return Uint8Array.prototype } }) }, Object.defineProperty({ kind: "image", format: "png" }, "bytes", { enumerable: true, get() { callbacks++; return bytes } })]) assert.throws(() => webhookAvatarBody(value as never), RangeError)
  assert.equal(callbacks, 0)
})

test("transport evidence errors expose only validated bounded reason known ID and custody state", () => {
  const error = new WebhookAvatarTransportEvidenceError({ reasonCode: "custody", webhookId: "100", credentialStored: false })
  assert.equal(error.reasonCode, "custody")
  assert.equal(error.webhookId, "100")
  assert.equal(error.credentialStored, false)
  assert.equal(error.cause, undefined)
  assert.doesNotMatch(error.message, /100/u)
  assert.throws(() => new WebhookAvatarTransportEvidenceError({ reasonCode: "private" as never, webhookId: "0100", credentialStored: "private" as never }), RangeError)
})

test("inventory byte allowance applies to the whole response while single-record reads keep their lower bound", () => {
  const value = raw({ unknown: "x".repeat(300_000) })
  assert.throws(() => projectWebhookAvatarState(value), WebhookAvatarTransportEvidenceError)
  assert.equal(projectWebhookAvatarInventory([value])[0]!.unknownFieldCount, 1)
  assert.throws(() => captureWebhookAvatarData({ unknown: "x".repeat(2_500_001) }), WebhookAvatarTransportEvidenceError)
})

test("generic request capture and private options prevent callback execution and preserve original cancellation", () => {
  const caller = { avatar: { action: "clear" }, ids: ["100"] }
  const captured = captureWebhookAvatarValue(caller)
  caller.ids[0] = "200"
  assert.equal(captured.ids[0], "100")
  const controller = new AbortController()
  const options = captureWebhookAvatarRequestOptions({ signal: controller.signal })
  assert.notEqual(options.signal, controller.signal)
  assert.equal(Object.isFrozen(options), true)
  assert.equal(Object.isFrozen(options.signal), false)
  assert.equal(Reflect.set(options, "signal", new AbortController().signal), false)
  let callbacks = 0
  Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } })
  controller.abort()
  assert.equal(Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!.call(options.signal), true)
  assert.equal(callbacks, 0)
  for (const value of [new Proxy({}, { ownKeys() { callbacks++; return [] } }), Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return undefined } }), { signal: undefined, extra: true }, { signal: controller.signal }]) assert.throws(() => captureWebhookAvatarRequestOptions(value), RangeError)
  assert.equal(callbacks, 0)
})

test("native byte and signal brands reject hostile prototypes shared resizable and overridden views with zero traps", () => {
  let callbacks = 0
  const bytesWithAccessor = png()
  Object.defineProperty(bytesWithAccessor, "buffer", { get() { callbacks++; return new ArrayBuffer(1) } })
  const bufferWithAccessor = new ArrayBuffer(64)
  Object.defineProperty(bufferWithAccessor, "resizable", { get() { callbacks++; return false } })
  const hostilePrototype = png()
  Object.setPrototypeOf(hostilePrototype, new Proxy(Uint8Array.prototype, { getPrototypeOf() { callbacks++; return Uint8Array.prototype } }))
  const resizable = new Uint8Array(Reflect.construct(ArrayBuffer, [64, { maxByteLength: 128 }]) as ArrayBuffer)
  const shared = new Uint8Array(new SharedArrayBuffer(64))
  const detachedBuffer = new ArrayBuffer(64); const detached = new Uint8Array(detachedBuffer)
  structuredClone(detachedBuffer, { transfer: [detachedBuffer] })
  for (const bytes of [bytesWithAccessor, new Uint8Array(bufferWithAccessor), hostilePrototype, resizable, shared, detached]) assert.throws(() => webhookAvatarBody({ kind: "image", bytes, format: "png" }), RangeError)
  const signal = new AbortController().signal
  Object.setPrototypeOf(signal, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
  assert.throws(() => captureWebhookAvatarRequestOptions({ signal }), RangeError)
  assert.equal(callbacks, 0)
})
