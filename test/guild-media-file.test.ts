import assert from "node:assert/strict"
import { link, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { GUILD_MEDIA_FIELDS } from "../src/constants.js"
import { guildMediaBody } from "../src/guild-media.js"
import {
  GUILD_MEDIA_IMAGE_LIMITS,
  GuildMediaImageFileError,
  inspectGuildMediaImageDataBytes,
  readGuildMediaImageFileSnapshot,
} from "../src/guild-media-file.js"

const KEY = new Uint8Array(32).fill(2)
function u32(value: number) { const result = Buffer.alloc(4); result.writeUInt32BE(value); return result }
function chunk(type: string, data = Buffer.alloc(0)) { return Buffer.concat([u32(data.length), Buffer.from(type), data, Buffer.alloc(4)]) }
function png(width = 16, height = 9, animated = false) {
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6
  const control = Buffer.alloc(26)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    ...(animated ? [chunk("acTL", Buffer.concat([u32(1), u32(0)])), chunk("fcTL", control)] : []), chunk("IEND")])
}
function jpeg() { return Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xFF, 0xD9]) }
function gif(frames = 1) {
  const header = Buffer.alloc(13); header.write("GIF89a"); header.writeUInt16LE(16, 6); header.writeUInt16LE(9, 8)
  const frame = Buffer.from([0x2C, 0, 0, 0, 0, 16, 0, 9, 0, 0, 2, 1, 0, 0])
  return Buffer.concat([header, ...Array.from({ length: frames }, () => frame), Buffer.from([0x3B])])
}
async function fixture(context: test.TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-guild-media-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test("guild media inspection accepts static PNG/JPEG all fields and target-specific GIF forms", () => {
  for (const field of GUILD_MEDIA_FIELDS) for (const bytes of [png(), jpeg()]) {
    const details = inspectGuildMediaImageDataBytes(bytes, field)
    assert.equal(details.animated, false)
    assert.equal(details.width > 0, true)
  }
  assert.equal(inspectGuildMediaImageDataBytes(gif(), "icon").animated, false)
  assert.equal(inspectGuildMediaImageDataBytes(gif(2), "icon").animated, true)
  assert.equal(inspectGuildMediaImageDataBytes(gif(2), "banner").animated, true)
  for (const [field, bytes] of [["banner", gif()], ["inviteSplash", gif()], ["discoverySplash", gif(2)]] as const) {
    assert.throws(() => inspectGuildMediaImageDataBytes(bytes, field), GuildMediaImageFileError)
    assert.throws(() => guildMediaBody({ [field]: { kind: "image", bytes, format: "gif" } }), RangeError)
  }
})

test("guild media dimensions remain metadata warnings rather than authorization or provider bans", () => {
  assert.deepEqual(inspectGuildMediaImageDataBytes(png(1024, 1024), "icon").dimensionWarnings, [])
  assert.equal(inspectGuildMediaImageDataBytes(png(32, 32), "icon").dimensionWarnings.length, 1)
  for (const field of ["banner", "inviteSplash", "discoverySplash"] as const) {
    assert.deepEqual(inspectGuildMediaImageDataBytes(png(160, 90), field).dimensionWarnings, [])
    assert.equal(inspectGuildMediaImageDataBytes(png(32, 32), field).dimensionWarnings.length, 1)
  }
})

test("guild media rejects APNG, WebP, AVIF, malformed containers and oversized raw bytes", () => {
  for (const bytes of [png(16, 9, true), Buffer.from("RIFF0000WEBP"), Buffer.from("0000ftypavif"), new Uint8Array(), png().subarray(0, 10),
    new Uint8Array(GUILD_MEDIA_IMAGE_LIMITS.maximumImageBytes + 1)]) {
    for (const field of GUILD_MEDIA_FIELDS) assert.throws(() => inspectGuildMediaImageDataBytes(bytes, field), GuildMediaImageFileError)
  }
  assert.throws(() => inspectGuildMediaImageDataBytes(png(), "avatar" as never), RangeError)
})

test("guild media file snapshots retain owned custody and bind each field and byte revision separately", async (context) => {
  const root = await fixture(context)
  const filePath = join(root, "private-server-image")
  await writeFile(filePath, png(32, 32), { mode: 0o600 })
  const snapshots = []
  for (const field of GUILD_MEDIA_FIELDS) {
    const snapshot = await readGuildMediaImageFileSnapshot({ filePath, field, planKey: KEY, roots: [root] })
    snapshots.push(snapshot)
    assert.equal(snapshot.review.canonicalPath, filePath)
    assert.equal(snapshot.review.ownerMatchesProcess, true)
    assert.equal(snapshot.review.regularFile, true)
    assert.equal(snapshot.review.singleLink, true)
    assert.equal(snapshot.review.stableRead, true)
    assert.equal(snapshot.review.containedByConfiguredRoot, true)
    assert.equal(snapshot.review.verification, "metadata-only")
    assert.equal(snapshot.review.format, "png")
    assert.equal(snapshot.review.sizeBytes, snapshot.bytes.byteLength)
    assert.equal(snapshot.binding.sizeBytes, snapshot.bytes.byteLength.toString())
    assert.match(snapshot.contentDigest, /^hmac-sha256:[a-f0-9]{64}$/u)
  }
  assert.equal(new Set(snapshots.map(({ contentDigest }) => contentDigest)).size, 4)
  await writeFile(filePath, png(64, 64), { mode: 0o600 })
  const changed = await readGuildMediaImageFileSnapshot({ filePath, field: "icon", planKey: KEY, roots: [root] })
  assert.notEqual(changed.contentDigest, snapshots[0]!.contentDigest)
  assert.notDeepEqual(changed.binding, snapshots[0]!.binding)
})

test("guild media file reads enforce remaining byte allowance before image inspection and hide private failures", async (context) => {
  const root = await fixture(context)
  const filePath = join(root, "private-file-marker")
  const bytes = png()
  await writeFile(filePath, bytes, { mode: 0o600 })
  for (const options of [{ maxBytes: bytes.byteLength - 1 }, { roots: [] }, { filePath: join(root, "private-missing-marker") }]) {
    await assert.rejects(() => readGuildMediaImageFileSnapshot({ filePath, field: "icon", planKey: KEY, roots: [root], ...options }), (error: unknown) => {
      assert(error instanceof GuildMediaImageFileError)
      assert.equal(error.reasonCode, "file-evidence")
      assert.equal(error.cause, undefined)
      assert.doesNotMatch(error.message, /private-|ENOENT/u)
      return true
    })
  }
  for (const maxBytes of [null, NaN, Infinity, 0, -1, 1.5, GUILD_MEDIA_IMAGE_LIMITS.maximumImageBytes + 1]) {
    await assert.rejects(() => readGuildMediaImageFileSnapshot({ filePath, field: "icon", planKey: KEY, roots: [root], maxBytes: maxBytes as number }), RangeError)
  }
  await writeFile(filePath, Buffer.alloc(GUILD_MEDIA_IMAGE_LIMITS.maximumImageBytes + 1), { mode: 0o600 })
  await assert.rejects(() => readGuildMediaImageFileSnapshot({ filePath, field: "icon", planKey: KEY, roots: [root] }), GuildMediaImageFileError)
})

test("guild media owned reads refuse symlinks, multiple hard links and paths outside configured roots", async (context) => {
  const root = await fixture(context)
  const outside = await fixture(context)
  const image = join(root, "image.png")
  await writeFile(image, png(), { mode: 0o600 })
  const linkPath = join(root, "symlink.png"); await symlink(image, linkPath)
  await assert.rejects(() => readGuildMediaImageFileSnapshot({ filePath: linkPath, field: "icon", planKey: KEY, roots: [root] }), GuildMediaImageFileError)
  const hardLink = join(root, "hardlink.png"); await link(image, hardLink)
  await assert.rejects(() => readGuildMediaImageFileSnapshot({ filePath: image, field: "icon", planKey: KEY, roots: [root] }), GuildMediaImageFileError)
  const foreign = join(outside, "image.png"); await writeFile(foreign, png(), { mode: 0o600 })
  await assert.rejects(() => readGuildMediaImageFileSnapshot({ filePath: foreign, field: "icon", planKey: KEY, roots: [root] }), GuildMediaImageFileError)
})
