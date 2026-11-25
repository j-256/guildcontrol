import assert from "node:assert/strict"
import test from "node:test"
import { normalizeComponentMediaMessageRequest } from "../src/component-media-request.js"

const CREATE = { layoutFormat: "media", action: "create", channelId: "100", components: [{ kind: "text", content: "Review <@200>" }], operationKey: "media-request-example" }
const EDIT = { ...CREATE, action: "edit", messageId: "300", attachments: [], acknowledgeRemovedAttachmentIds: [] }

test("component media request separates normalized caller intent from unresolved file custody", () => {
  const result = normalizeComponentMediaMessageRequest({ ...CREATE, notifyUserIds: ["200"] })
  assert.equal(result.layoutFormat, "media"); assert.equal(result.action, "create"); assert.equal(result.channelId, "100")
  assert.equal(result.messageId, null); assert.equal(result.replyToMessageId, null); assert.equal(result.notifyReplyAuthor, false)
  assert.deepEqual(result.notifyUserIds, ["200"]); assert.deepEqual(result.intent.attachments, []); assert.equal(result.acknowledgeRemovedAttachmentIds, null)
  assert.match(result.operationKeyHash, /^sha256:[a-f0-9]{64}$/u); assert.equal(Object.isFrozen(result), true); assert.equal(Object.isFrozen(result.intent), true)
  const source = { ...CREATE, components: [{ kind: "file", media: { kind: "attachment", ref: "manual" } }], attachments: [{ kind: "upload", ref: "manual", filePath: "/reviewed/does-not-exist.pdf", filename: "manual.pdf" }] }
  const captured = normalizeComponentMediaMessageRequest(source)
  source.attachments[0]!.filePath = "/mutated.pdf"
  assert.equal(captured.intent.attachments[0]?.kind, "upload")
  assert.match(JSON.stringify(captured.intent.attachments), /reviewed\/does-not-exist\.pdf/u)
})

test("component media edit requires explicit complete attachment and removal selections", () => {
  assert.deepEqual(normalizeComponentMediaMessageRequest(EDIT).acknowledgeRemovedAttachmentIds, [])
  const selected = normalizeComponentMediaMessageRequest({ ...EDIT, acknowledgeRemovedAttachmentIds: ["500", "400"] })
  assert.deepEqual(selected.acknowledgeRemovedAttachmentIds, ["400", "500"])
  const noAttachments = { ...EDIT }; Reflect.deleteProperty(noAttachments, "attachments")
  const noAcknowledgement = { ...EDIT }; Reflect.deleteProperty(noAcknowledgement, "acknowledgeRemovedAttachmentIds")
  for (const value of [noAttachments, noAcknowledgement, { ...EDIT, attachments: undefined }, { ...EDIT, acknowledgeRemovedAttachmentIds: ["400", "400"] }, { ...EDIT, acknowledgeRemovedAttachmentIds: ["0"] }, { ...EDIT, notifyReplyAuthor: false }, { ...EDIT, replyToMessageId: "400" }]) assert.throws(() => normalizeComponentMediaMessageRequest(value))
})

test("component media request refuses cross-action authority and invalid notification targets", () => {
  for (const value of [{ ...CREATE, messageId: "300" }, { ...CREATE, acknowledgeRemovedAttachmentIds: [] }, { ...CREATE, attachments: [{ kind: "retain", ref: "prior", attachmentId: "500" }] }, { ...CREATE, notifyReplyAuthor: true }, { ...CREATE, notifyUserIds: ["999"] }, { ...CREATE, operationKey: "short" }, { ...CREATE, channelId: "01" }, { ...CREATE, layoutFormat: "other" }, { ...CREATE, layoutFormat: undefined }]) assert.throws(() => normalizeComponentMediaMessageRequest(value))
  assert.equal(normalizeComponentMediaMessageRequest({ ...CREATE, replyToMessageId: "400", notifyReplyAuthor: true }).notifyReplyAuthor, true)
})

test("component media request rejects callback and inherited selectors without invoking them", () => {
  let callbacks = 0
  const getter = Object.defineProperty({ ...CREATE }, "layoutFormat", { get() { callbacks++; return "media" } })
  const proxy = new Proxy(CREATE, { ownKeys() { callbacks++; return [] } })
  for (const value of [getter, proxy, Object.create(CREATE), { ...CREATE, extraPrivateField: "private-caller-layout" }]) assert.throws(() => normalizeComponentMediaMessageRequest(value), error => {
    assert.ok(error instanceof RangeError); assert.equal(Object.hasOwn(error, "cause"), false); assert.doesNotMatch(String(error), /private-caller-layout/u); return true
  })
  assert.equal(callbacks, 0)
})
