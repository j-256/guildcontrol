import assert from "node:assert/strict"
import test from "node:test"
import { componentMediaPlanInputSchema, componentMediaExecuteInputSchema, componentMediaPreviewInputSchema, privateComponentMediaMcpInput } from "../src/component-media-mcp-contract.js"
import { z } from "../src/lazy-z.js"

const TEXT = [{ kind: "text", content: "Reviewed message" }]
const CREATE = { layoutFormat: "media", action: "create", channelId: "100", components: TEXT, operationKey: "media-contract-example" }
const EDIT = { ...CREATE, action: "edit", messageId: "200", attachments: [], acknowledgeRemovedAttachmentIds: [] }

test("component media published request schemas preserve explicit mode and complete edit intent", () => {
  assert.equal(componentMediaPlanInputSchema.safeParse(CREATE).success, true)
  assert.equal(componentMediaPlanInputSchema.safeParse(EDIT).success, true)
  assert.equal(componentMediaExecuteInputSchema.safeParse({ ...CREATE, planDigest: "hmac-sha256:" + "a".repeat(64) }).success, true)
  const preview = { layoutFormat: "media", components: [{ kind: "section", components: TEXT, accessory: { kind: "thumbnail", media: { kind: "remote", url: "https://approved.example/image.png" }, description: "Reviewed image" } }] }
  assert.equal(componentMediaPreviewInputSchema.safeParse(preview).success, true)
  const schema = componentMediaPlanInputSchema.toJSONSchema()
  assert.match(JSON.stringify(schema), /acknowledgeRemovedAttachmentIds/u)
  assert.match(JSON.stringify(schema), /filePath/u)
  assert.match(JSON.stringify(schema), /media-gallery/u)
})

test("component media schemas reject dangling files, empty authored alt and mixed authority", () => {
  const noAttachments = { ...EDIT }; Reflect.deleteProperty(noAttachments, "attachments")
  const noAcknowledgement = { ...EDIT }; Reflect.deleteProperty(noAcknowledgement, "acknowledgeRemovedAttachmentIds")
  const missingFile = { ...CREATE, components: [{ kind: "file", media: { kind: "attachment", ref: "missing" } }] }
  const emptyAlt = { ...CREATE, components: [{ kind: "media-gallery", items: [{ media: { kind: "remote", url: "https://approved.example/image.png" }, description: "" }] }] }
  for (const value of [noAttachments, noAcknowledgement, missingFile, emptyAlt, { ...CREATE, messageId: "200" }, { ...CREATE, callback: "forbidden" }, { ...EDIT, notifyReplyAuthor: false }]) assert.equal(componentMediaPlanInputSchema.safeParse(value).success, false)
})

test("component media Standard Schema boundary retains discovery but removes private validation details", async () => {
  const schema = z.union([z.strictObject({ legacy: z.literal(true) }), componentMediaPlanInputSchema])
  const boundary = privateComponentMediaMcpInput(schema)
  const result = await boundary["~standard"].validate({ ...CREATE, privatePathUnknown: "/private/caller/file.png" })
  assert.ok("issues" in result); assert.doesNotMatch(JSON.stringify(result), /privatePathUnknown|\/private\/caller/u)
  assert.deepEqual(await boundary["~standard"].validate({ legacy: true }), { value: { legacy: true } })
  const discoverable = boundary["~standard"].jsonSchema
  assert.ok(discoverable)
})
