import assert from "node:assert/strict"
import test from "node:test"
import {
  componentMediaRequestDigest, componentMediaSourceProofDigest, componentMediaVerificationKey, createComponentMediaButtonVerifier,
  signComponentMediaButtons, verifyComponentMediaSource, type ComponentMediaRequestProofInput,
} from "../src/component-media-proof.js"
import { componentMediaResponseView, normalizeComponentMediaIntent, snapshotComponentMediaResponse } from "../src/component-media-layout.js"
import { FileOperationStore, type ComponentMediaButtonSource, type ComponentMediaMessageOperationReceipt, type CompletedComponentMediaMessageReceipt } from "../src/operation-store.js"
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { requestButtonVerificationKey } from "../src/request-button.js"

test("stable token-derived media keys are domain-separated from legacy button keys", () => {
  const token = "synthetic-token"
  assert.deepEqual(componentMediaVerificationKey(token), componentMediaVerificationKey(token))
  assert.notDeepEqual(componentMediaVerificationKey(token), requestButtonVerificationKey(token))
})

const mediaKey = componentMediaVerificationKey("synthetic-token")
const buttonKey = requestButtonVerificationKey("synthetic-token")
const scope = { applicationId: "500", botId: "600", guildId: "700", channelId: "100" }
const operationKeyHash = "sha256:" + "a".repeat(64)
const planDigest = "hmac-sha256:" + "b".repeat(64)
const messageId = "300"
const media = { kind: "attachment", ref: "Picture" } as const
const buttons = { kind: "request-row", buttons: [{ label: "Review", style: "primary" }, { label: "Disabled", disabled: true }] } as const
const gallery = { kind: "media-gallery", items: [{ media, description: "Original" }, { media }] } as const
const declarations = [
  { kind: "retain", ref: "Picture", attachmentId: "201" },
  { kind: "retain", ref: "Undisplayed", attachmentId: "202" },
] as const
const intent = normalizeComponentMediaIntent({ components: [gallery, buttons], attachments: declarations })
const bindings = [{ ref: "Picture", filename: "private.jpg" }, { ref: "Undisplayed", filename: "spare.jpg" }]
const request: ComponentMediaRequestProofInput = {
  action: "edit", channelId: scope.channelId, messageId, notifyReplyAuthor: false, notifyUserIds: [], operationKeyHash,
  replyToMessageId: null, acknowledgeRemovedAttachmentIds: [], intent,
}
const requestDigest = componentMediaRequestDigest(mediaKey, scope.applicationId, scope.botId, request)
const signed = signComponentMediaButtons(buttonKey, scope, operationKeyHash, intent, bindings)
const receipt: ComponentMediaMessageOperationReceipt = {
  ...scope, kind: "component-message", schemaVersion: 3, action: "edit", resourceId: messageId, activityId: "activity-1",
  effectProofDigest: null, sourceProofDigest: null, operationKeyHash, planDigest, requestDigest, routeHash: signed.routeHash, error: null,
  status: "pending", verification: null, timestamp: "2026-01-01T00:00:00.000Z",
}
interface Changes {
  a?: string
  b?: string
  ids?: readonly string[]
  alt?: string
  description?: string
  spareDescription?: string
  size?: number
  omitSpare?: boolean
  secondEnabled?: boolean
  staticOnly?: boolean
  enriched?: boolean
  location?: string
}
function snapshot(changes: Changes = {}) {
  const { a = "201", b = "202", ids = signed.customIds, size = 23, location = scope.channelId } = changes
  function attachment(id: string, filename: string, description?: string) {
    const suffix = changes.enriched ? "?ex=00000003&is=00000001&hm=" + "e".repeat(64) : ""
    return {
      id, filename, size, url: "https://cdn.discordapp.com/attachments/" + location + "/" + id + "/" + filename + suffix,
      proxy_url: changes.enriched ? "https://proxy.test/rotated" : "https://proxy.test/original",
      ...(description === undefined ? {} : { description }),
    }
  }
  const primary = attachment(a, "private.jpg", changes.description)
  const image = {
    id: changes.enriched ? "999" : "888", attachment_id: a, url: changes.enriched ? primary.url : "attachment://private.jpg",
    ...(changes.enriched ? { width: 1024, content_scan_metadata: { flags: 0 } } : {}),
  }
  const galleryNode = { type: 12, id: changes.enriched ? 9 : 1, items: [
    { media: image, spoiler: false, description: changes.alt ?? "Original" }, { media: image, spoiler: false, description: null },
  ] }
  const row = { type: 1, id: 2, components: [
    { type: 2, id: 3, style: 1, label: "Review", disabled: false, custom_id: ids[0] },
    { type: 2, id: 4, style: 2, label: "Disabled", disabled: !changes.secondEnabled, custom_id: ids[1] },
  ] }
  return snapshotComponentMediaResponse(changes.staticOnly ? [galleryNode] : [galleryNode, row],
    changes.omitSpare ? [primary] : [primary, attachment(b, "spare.jpg", changes.spareDescription)], location)
}

const proof = componentMediaSourceProofDigest(mediaKey, buttonKey, receipt, messageId, signed.layout, snapshot())
const completed: CompletedComponentMediaMessageReceipt = { ...receipt, status: "completed", verification: "match", error: null, resourceId: messageId, sourceProofDigest: proof, effectProofDigest: "hmac-sha256:" + "f".repeat(64) }
const source: ComponentMediaButtonSource = {
  pointer: { schemaVersion: 1, routeHash: signed.routeHash!, operationKeyHash }, receipt: completed,
}
const verify = (changes: Changes, candidate: ComponentMediaMessageOperationReceipt = completed) => verifyComponentMediaSource(mediaKey, buttonKey, scope, messageId, snapshot(changes), candidate)

test("complete terminal evidence tolerates provider decoration and detects identity, inventory and display substitution", () => {
  assert.ok(verify({}))
  assert.ok(verify({ enriched: true }))
  assert.deepEqual(componentMediaResponseView(snapshot({ a: "202", b: "201" })).display, componentMediaResponseView(snapshot()).display)
  for (const change of [
    { a: "202", b: "201" }, { b: "203" }, { size: 22 }, { omitSpare: true }, { alt: "" }, { description: "" }, { description: "private" },
    { spareDescription: "" }, { location: "101" }, { staticOnly: true }, { secondEnabled: true },
  ]) assert.equal(verify(change), false, JSON.stringify(change))
  for (const change of [
    { applicationId: "1" }, { botId: "1" }, { guildId: "1" }, { channelId: "1" }, { resourceId: "1" },
    { action: "create" as const }, { planDigest: "hmac-sha256:" + "c".repeat(64) }, { requestDigest: planDigest },
    { operationKeyHash: "sha256:" + "b".repeat(64) }, { activityId: "activity-2" }, { sourceProofDigest: planDigest },
    { routeHash: "sha256:" + "e".repeat(64) }, { routeHash: null },
  ]) assert.equal(verify({}, { ...completed, ...change }), false)
  assert.equal(verify({}, receipt), false)
  assert.equal(verifyComponentMediaSource(buttonKey, buttonKey, scope, messageId, snapshot(), completed), false)
  assert.equal(verifyComponentMediaSource(mediaKey, mediaKey, scope, messageId, snapshot(), completed), false)
  assert.throws(() => componentMediaSourceProofDigest(mediaKey, buttonKey, completed, messageId, signed.layout, snapshot()))
  assert.throws(() => componentMediaSourceProofDigest(mediaKey, buttonKey, receipt, "301", signed.layout, snapshot()))
  assert.throws(() => componentMediaSourceProofDigest(mediaKey, buttonKey, receipt, messageId, signed.layout, snapshot({ alt: "" })))
})

test("button-free publications retain complete source evidence and have no pointer", () => {
  const staticIntent = normalizeComponentMediaIntent({ components: [gallery], attachments: declarations })
  const prepared = signComponentMediaButtons(buttonKey, scope, operationKeyHash, staticIntent, bindings)
  assert.equal(prepared.routeHash, null)
  assert.deepEqual(prepared.customIds, [])
  const pending = { ...receipt, action: "create" as const, resourceId: null, routeHash: null }
  const observed = snapshot({ staticOnly: true })
  const digest = componentMediaSourceProofDigest(mediaKey, buttonKey, pending, messageId, prepared.layout, observed)
  const final = { ...completed, action: pending.action, routeHash: null, sourceProofDigest: digest }
  assert.equal(verifyComponentMediaSource(mediaKey, buttonKey, scope, messageId, observed, final), true)
  assert.equal(verifyComponentMediaSource(mediaKey, buttonKey, scope, "301", observed, final), false)
  assert.equal(verifyComponentMediaSource(mediaKey, buttonKey, scope, messageId, snapshot({ staticOnly: true, b: "900" }), final), false)
})

test("custody and symbolic refs affect the request digest independently of the signed display", () => {
  function upload(path: string, ref: string) {
    return normalizeComponentMediaIntent({
      components: [{ kind: "file", media: { kind: "attachment", ref } }, buttons],
      attachments: [{ kind: "upload", ref, filePath: path, filename: "private.jpg" }],
    })
  }
  const first = upload("/missing/first", "First"), second = upload("/missing/second", "Second")
  const req = { ...request, action: "create" as const, messageId: null, acknowledgeRemovedAttachmentIds: null }
  const firstDigest = componentMediaRequestDigest(mediaKey, scope.applicationId, scope.botId, { ...req, intent: first })
  assert.notEqual(firstDigest, componentMediaRequestDigest(mediaKey, scope.applicationId, scope.botId, { ...req, intent: second }))
  assert.notEqual(firstDigest, componentMediaRequestDigest(mediaKey, scope.applicationId, scope.botId, { ...req, intent: upload("/missing/changed", "First") }))
  assert.notEqual(firstDigest, componentMediaRequestDigest(buttonKey, scope.applicationId, scope.botId, { ...req, intent: first }))
  const one = signComponentMediaButtons(buttonKey, scope, operationKeyHash, first, [{ ref: "First", filename: "private.jpg" }])
  const two = signComponentMediaButtons(buttonKey, scope, operationKeyHash, second, [{ ref: "Second", filename: "private.jpg" }])
  assert.deepEqual(one.customIds, two.customIds)
  assert.equal(one.routeHash, two.routeHash)
  assert.notEqual(signComponentMediaButtons(buttonKey, scope, "sha256:" + "d".repeat(64), first, [{ ref: "First", filename: "private.jpg" }]).routeHash, one.routeHash)
  assert.notEqual(requestDigest, componentMediaRequestDigest(mediaKey, scope.applicationId, scope.botId, { ...request, acknowledgeRemovedAttachmentIds: ["999"] }))
})

test("verifier authenticates every control and the enabled click before its first lookup", async () => {
  let reads = 0
  const verifier = createComponentMediaButtonVerifier(mediaKey, buttonKey, { async getComponentMediaButtonSource(routeHash) {
    reads++
    assert.equal(routeHash, signed.routeHash)
    return source
  } })
  const id = signed.customIds[0]!, disabled = signed.customIds[1]!
  const changedTag = disabled.slice(0, -2) + (disabled.endsWith("AA") ? "AQ" : "AA")
  for (const [before, clicked] of [
    [snapshot(), undefined], [snapshot(), disabled], [snapshot(), id.replace("gcm1.", "dmcp1.")], [snapshot(), id + "x"],
    [snapshot({ ids: [id, changedTag] }), id], [snapshot({ secondEnabled: true }), id], [snapshot({ alt: "" }), id],
    [snapshot({ location: "101" }), id], [snapshot({ staticOnly: true }), id],
  ] as const) assert.equal(await verifier.verify(scope, messageId, before, clicked as string), undefined)
  assert.equal(reads, 0)
  assert.equal((await verifier.verifyMessage(scope, messageId, snapshot()))?.sourceProofDigest, proof)
  assert.equal((await verifier.verify(scope, messageId, snapshot({ enriched: true }), id))?.sourceProofDigest, proof)
  assert.equal(await verifier.verify(scope, messageId, snapshot({ a: "202", b: "201" }), id), undefined)
  assert.equal(await verifier.verify(scope, "301", snapshot(), id), undefined)
  assert.equal(reads, 4)
})

test("invalid pointer and canonical data, private store errors and malformed evidence never authorize a source", async () => {
  let callbacks = 0
  const trap = () => { callbacks++; throw Error("synthetic private input") }
  const verifier = (value: unknown) => createComponentMediaButtonVerifier(mediaKey, buttonKey, {
    async getComponentMediaButtonSource() { return value as ComponentMediaButtonSource },
  })
  for (const value of [
    undefined, { pointer: { ...source.pointer, schemaVersion: 2 }, receipt: completed }, { pointer: source.pointer, receipt },
    { ...source, pointer: { ...source.pointer, operationKeyHash: "sha256:" + "f".repeat(64) } },
    { ...source, pointer: { ...source.pointer, routeHash: operationKeyHash } },
    { ...source, receipt: { ...completed, sourceProofDigest: requestDigest } },
    { ...source, receipt: { ...completed, get botId() { return trap() } } },
    { ...source, pointer: new Proxy({}, { get: trap, ownKeys: trap }) }, new Proxy({}, { ownKeys: trap }),
  ]) assert.equal(await verifier(value).verify(scope, messageId, snapshot(), signed.customIds[0]!), undefined)
  assert.equal(await createComponentMediaButtonVerifier(mediaKey, buttonKey, {
    async getComponentMediaButtonSource() { throw Error("synthetic private store failure") },
  }).verify(scope, messageId, snapshot(), signed.customIds[0]!), undefined)
  assert.equal(await verifier(source).verify({ ...scope, get guildId() { return trap() } }, messageId, snapshot(), signed.customIds[0]!), undefined)
  assert.equal(await verifier(source).verify(scope, messageId, new Proxy(snapshot(), { get: trap }), signed.customIds[0]!), undefined)
  assert.throws(() => componentMediaRequestDigest(mediaKey, scope.applicationId, scope.botId, { ...request, get intent() { return trap() } }))
  assert.throws(() => signComponentMediaButtons(new Proxy(buttonKey, { get: trap }), scope, operationKeyHash, intent, bindings))
  assert.throws(() => signComponentMediaButtons(new Uint8Array(new SharedArrayBuffer(32)), scope, operationKeyHash, intent, bindings))
  assert.throws(() => signComponentMediaButtons(new Uint8Array(2), scope, operationKeyHash, intent, bindings))
  assert.throws(() => componentMediaSourceProofDigest(mediaKey, buttonKey, { ...receipt, get timestamp() { return trap() } }, messageId, signed.layout, snapshot()))
  assert.throws(() => createComponentMediaButtonVerifier(mediaKey, buttonKey, { get getComponentMediaButtonSource() { return trap() } }))
  assert.throws(() => createComponentMediaButtonVerifier(mediaKey, buttonKey, new Proxy({ async getComponentMediaButtonSource() { return source } }, { get: trap })))
  assert.equal(callbacks, 0)
})

test("clock or store callbacks cannot substitute the captured scope, verifier keys or observed source across lookup", async () => {
  const mutableMedia = Uint8Array.from(mediaKey), mutableButton = Uint8Array.from(buttonKey), mutableScope = { ...scope }
  const verifier = createComponentMediaButtonVerifier(mutableMedia, mutableButton, { async getComponentMediaButtonSource() {
    await Promise.resolve()
    mutableScope.channelId = "777"
    return source
  } })
  mutableMedia.fill(0)
  mutableButton.fill(0)
  const authorized = await verifier.verify(mutableScope, messageId, snapshot(), signed.customIds[0]!)
  assert.equal(authorized?.sourceProofDigest, proof)
  assert.equal(Object.isFrozen(authorized), true)
  assert.equal(await verifier.verify(mutableScope, messageId, snapshot(), signed.customIds[0]!), undefined)
})

test("restart verifier links one exact completed source with no directory or record mutation", async t => {
  const dir = await mkdtemp(join(tmpdir(), "component-media-proof-"))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const store = new FileOperationStore(dir)
  await store.reserve(receipt)
  await store.ensureComponentMediaButtonRoute(receipt)
  const verifier = createComponentMediaButtonVerifier(mediaKey, buttonKey, new FileOperationStore(dir))
  assert.equal(await verifier.verify(scope, messageId, snapshot(), signed.customIds[0]!), undefined)
  await store.finish(completed)
  async function inventory() {
    const paths = (await readdir(dir, { recursive: true })).sort()
    return Promise.all(paths.map(async name => {
      const path = join(dir, name), metadata = await stat(path, { bigint: true })
      return { name, mtime: metadata.mtimeNs.toString(), data: metadata.isFile() ? await readFile(path, "utf8") : null }
    }))
  }
  const before = await inventory()
  assert.equal((await verifier.verify(scope, messageId, snapshot(), signed.customIds[0]!))?.sourceProofDigest, proof)
  assert.equal(await verifier.verify(scope, messageId, snapshot({ description: "" }), signed.customIds[0]!), undefined)
  assert.deepEqual(await inventory(), before)
  const text = JSON.stringify(before)
  for (const privateValue of ["Review", "Disabled", "Original", "private.jpg", "spare.jpg", "attachment://", "cdn.discordapp.com",
    "gcm1.", signed.customIds[0]!.split(".")[1]!, "synthetic-token"]) assert.equal(text.includes(privateValue), false)
})


test("gcm1 signatures, locator and terminal source are pinned independently of legacy versioning", () => {
  assert.equal(requestDigest, "hmac-sha256:5edcbe38c312d30135c07bcc61f64b4362e6a4211d678c77e516e92efd3c6ff8")
  assert.equal(signed.routeHash, "sha256:ecac5e72a631d9b40c4f87e04db40d3ab4dabbd38a9548e4a50fcced0eafb589")
  assert.deepEqual(signed.customIds, [
    "gcm1.bZkr1zd41PfVcr4CPLnYUQ.0.5mP9wEHrP5_vgWm-e_R3Yw",
    "gcm1.bZkr1zd41PfVcr4CPLnYUQ.1.0Ve9TJS97E8c4dlmK5I7XQ",
  ])
  assert.equal(proof, "hmac-sha256:281ba92003da1e1cddc18a2cb8ec9fc3a44d1545845f3ae97056f8a463df5afa")
})

test("a Section accessory and nested row sign one depth-first index space with the complete remote URL", async () => {
  const remote = "https://images.test/asset?a=1"
  const layout = normalizeComponentMediaIntent({ components: [{ kind: "container", components: [
    { kind: "section", components: [{ kind: "text", content: "Choose" }], accessory: { kind: "request-button", label: "First", disabled: true } },
    { kind: "media-gallery", items: [{ media: { kind: "remote", url: remote } }] },
    { kind: "request-row", buttons: [{ label: "Second" }] },
  ] }] })
  const prepared = signComponentMediaButtons(buttonKey, scope, operationKeyHash, layout, [])
  const [first, second] = prepared.customIds
  function observed(remoteUrl: string) {
    return snapshotComponentMediaResponse([{ type: 17, id: 1, accent_color: null, spoiler: false, components: [
      { type: 9, id: 2, components: [{ type: 10, id: 3, content: "Choose" }], accessory: { type: 2, id: 4, label: "First", style: 2, disabled: true, custom_id: first } },
      { type: 12, id: 5, items: [{ media: { id: "888", url: remoteUrl }, description: null, spoiler: false }] },
      { type: 1, id: 6, components: [{ type: 2, id: 7, label: "Second", style: 2, disabled: false, custom_id: second }] },
    ] }], [], scope.channelId)
  }
  const candidate = observed(remote)
  const pending = { ...receipt, routeHash: prepared.routeHash }
  const sourceProofDigest = componentMediaSourceProofDigest(mediaKey, buttonKey, pending, messageId, prepared.layout, candidate)
  const canonical = { ...completed, routeHash: prepared.routeHash, sourceProofDigest }
  let reads = 0
  const verifier = createComponentMediaButtonVerifier(mediaKey, buttonKey, { async getComponentMediaButtonSource(routeHash) {
    reads++
    return { pointer: { schemaVersion: 1, routeHash, operationKeyHash }, receipt: canonical }
  } })
  assert.equal(await verifier.verify(scope, messageId, candidate, first!), undefined)
  assert.equal(await verifier.verify(scope, messageId, observed(remote + "0"), second!), undefined)
  assert.equal(reads, 0)
  assert.equal((await verifier.verify(scope, messageId, candidate, second!))?.sourceProofDigest, sourceProofDigest)
})
