import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { link, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import {
  inspectWebhookAvatarImageDataBytes,
  readWebhookAvatarImageFileSnapshot,
  webhookAvatarPublicFileMetadata,
  WebhookAvatarImageFileError,
} from "../src/webhook-avatar-file.js"

const KEY = new Uint8Array(32).fill(3)
function u32(value: number) { const bytes = Buffer.alloc(4); bytes.writeUInt32BE(value); return bytes }
function chunk(type: string, data = Buffer.alloc(0)) { return Buffer.concat([u32(data.length), Buffer.from(type), data, Buffer.alloc(4)]) }
function png(animated = false, targetBytes?: number) {
  const header = Buffer.alloc(13); header.writeUInt32BE(8); header.writeUInt32BE(9, 4); header[8] = 8; header[9] = 6
  const chunks = [chunk("IHDR", header), ...(animated ? [chunk("acTL", Buffer.concat([u32(1), u32(0)])), chunk("fcTL", Buffer.alloc(26))] : [])]
  const currentBytes = 8 + chunks.reduce((sum, item) => sum + item.length, 0) + 12
  if (targetBytes !== undefined) chunks.push(chunk("tEXt", Buffer.alloc(targetBytes - currentBytes - 12)))
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ...chunks, chunk("IEND")])
}
function jpeg() { return Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xFF, 0xD9]) }
function gif(frames = 1) {
  const header = Buffer.alloc(13); header.write("GIF89a"); header.writeUInt16LE(8, 6); header.writeUInt16LE(9, 8)
  const frame = Buffer.from([0x2C, 0, 0, 0, 0, 8, 0, 9, 0, 0, 2, 1, 0, 0])
  return Buffer.concat([header, ...Array.from({ length: frames }, () => frame), Buffer.from([0x3B])])
}
async function directory(context: test.TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-webhook-avatar-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test("webhook avatar image inspection accepts only bounded static JPEG PNG GIF from bytes", () => {
  for (const [bytes, format] of [[png(), "png"], [jpeg(), "jpeg"], [gif(), "gif"]] as const) {
    const details = inspectWebhookAvatarImageDataBytes(bytes)
    assert.equal(details.format, format)
    assert.equal(details.animated, false)
    assert.equal(details.verification, "metadata-only")
  }
  assert.equal(inspectWebhookAvatarImageDataBytes(png(false, 1_048_576)).format, "png")
  for (const bytes of [png(true), gif(2), Buffer.from("RIFF0000WEBP"), Buffer.from("0000ftypavif"), png().subarray(0, 10), new Uint8Array(), new Uint8Array(1_048_577)]) assert.throws(() => inspectWebhookAvatarImageDataBytes(bytes), WebhookAvatarImageFileError)
})

test("owned avatar snapshots bind fresh bytes and new domain while public metadata excludes private proof", async context => {
  const root = await directory(context)
  const filePath = join(root, "private-image.gif")
  const bytes = png()
  await writeFile(filePath, bytes, { mode: 0o600 })
  const snapshot = await readWebhookAvatarImageFileSnapshot({ filePath, roots: [root], planKey: KEY })
  assert.equal(snapshot.review.format, "png")
  assert.equal(snapshot.review.canonicalPath, filePath)
  assert.equal(snapshot.review.singleLink, true)
  assert.equal(snapshot.review.stableRead, true)
  assert.equal(snapshot.contentDigest, `hmac-sha256:${createHmac("sha256", KEY).update("guildcontrol-webhook-avatar-file.v1\0").update(bytes).digest("hex")}`)
  assert.deepEqual(webhookAvatarPublicFileMetadata(snapshot), { animated: false, durationSeconds: null, format: "png", height: 9, mediaType: "image/png", sizeBytes: bytes.length, verification: "metadata-only", width: 8 })
  const publicJson = JSON.stringify(webhookAvatarPublicFileMetadata(snapshot))
  assert.doesNotMatch(publicJson, /private|binding|Digest|canonicalPath|owner|inode|device/u)
  await writeFile(filePath, jpeg(), { mode: 0o600 })
  const changed = await readWebhookAvatarImageFileSnapshot({ filePath, roots: [root], planKey: KEY })
  assert.notEqual(changed.contentDigest, snapshot.contentDigest)
  assert.notDeepEqual(changed.binding, snapshot.binding)
})

test("avatar file guards refuse symlinks hardlinks outside roots missing files and oversized files without path causes", async context => {
  const root = await directory(context)
  const outside = await directory(context)
  const original = join(root, "private-source.png")
  await writeFile(original, png(), { mode: 0o600 })
  const linked = join(root, "private-symbolic.png"); await symlink(original, linked)
  const hard = join(root, "private-hard.png"); await link(original, hard)
  const foreign = join(outside, "private-outside.png"); await writeFile(foreign, png(), { mode: 0o600 })
  const oversized = join(root, "private-oversized.png"); await writeFile(oversized, new Uint8Array(1_048_577), { mode: 0o600 })
  for (const filePath of [linked, original, foreign, oversized, join(root, "private-missing")]) {
    await assert.rejects(() => readWebhookAvatarImageFileSnapshot({ filePath, roots: [root], planKey: KEY }), error => {
      assert(error instanceof WebhookAvatarImageFileError)
      assert.equal(error.reasonCode, "file-evidence")
      assert.equal(error.cause, undefined)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-|ENOENT|EACCES/u)
      return true
    })
  }
})

test("file option and byte capture reject proxies accessors and malformed keys before callbacks", async () => {
  let callbacks = 0
  for (const value of [new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype } }), Object.defineProperty({}, "filePath", { enumerable: true, get() { callbacks++; return "/private" } }), { filePath: "/private", roots: [], planKey: new Proxy(KEY, { getPrototypeOf() { callbacks++; return Uint8Array.prototype } }) }]) await assert.rejects(() => readWebhookAvatarImageFileSnapshot(value as never), WebhookAvatarImageFileError)
  assert.throws(() => inspectWebhookAvatarImageDataBytes(new Proxy(png(), { getPrototypeOf() { callbacks++; return Uint8Array.prototype } })), WebhookAvatarImageFileError)
  assert.equal(callbacks, 0)
})

test("file input custody is captured synchronously before asynchronous filesystem inspection", async context => {
  const root = await directory(context)
  const filePath = join(root, "image")
  const bytes = png()
  await writeFile(filePath, bytes, { mode: 0o600 })
  const planKey = new Uint8Array(KEY)
  const options = { filePath, planKey, roots: [root] }
  const pending = readWebhookAvatarImageFileSnapshot(options)
  options.filePath = "/private/replaced"
  options.roots[0] = "/private/replaced"
  planKey.fill(0)
  const result = await pending
  assert.equal(result.contentDigest, `hmac-sha256:${createHmac("sha256", KEY).update("guildcontrol-webhook-avatar-file.v1\0").update(bytes).digest("hex")}`)
  assert.equal(result.review.canonicalPath, filePath)
})

test("owned file authority is required even for a structurally valid image inside configured roots", async context => {
  const root = await directory(context)
  const filePath = join(root, "private-owned.png")
  await writeFile(filePath, png(), { mode: 0o600 })
  const originalGetuid = process.getuid!
  try {
    process.getuid = () => originalGetuid() + 1
    await assert.rejects(() => readWebhookAvatarImageFileSnapshot({ filePath, roots: [root], planKey: KEY }), error => {
      assert(error instanceof WebhookAvatarImageFileError)
      assert.equal(error.reasonCode, "file-evidence")
      assert.equal(error.cause, undefined)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-|owned.png/u)
      return true
    })
  } finally { process.getuid = originalGetuid }
})
