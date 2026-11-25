import assert from "node:assert/strict"
import { chmod, link, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"
import { FileOperationStore, type ComponentMediaMessageOperationReceipt } from "../src/operation-store.js"

const hash = (c: string) => "sha256:" + c.repeat(64)
const mac = (c: string) => "hmac-sha256:" + c.repeat(64)
const pending: ComponentMediaMessageOperationReceipt = {
  kind: "component-message", schemaVersion: 3, applicationId: "1", botId: "2", guildId: "3", channelId: "4", action: "create",
  activityId: "activity-1", error: null, operationKeyHash: hash("1"), planDigest: mac("2"), requestDigest: mac("3"),
  routeHash: hash("4"), effectProofDigest: null, sourceProofDigest: null, status: "pending", verification: null, resourceId: null,
  timestamp: "2026-01-01T00:00:00.000Z",
}
const terminal: ComponentMediaMessageOperationReceipt = {
  ...pending, status: "completed", verification: "match", resourceId: "5", sourceProofDigest: mac("6"), effectProofDigest: mac("7"),
}
async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "component-media-store-"))
  t.after(() => rm(dir, { force: true, recursive: true }))
  return { dir, store: new FileOperationStore(dir) }
}
test("only a completed canonical media reservation resolves a private route", async t => {
  const { dir, store } = await setup(t)
  await assert.rejects(store.ensureComponentMediaButtonRoute(pending))
  assert.equal((await store.reserve(pending)).created, true)
  await store.ensureComponentMediaButtonRoute(pending)
  assert.equal(await store.getComponentMediaButtonSource(hash("4")), undefined)
  await store.finish(terminal)
  const found = await new FileOperationStore(dir).getComponentMediaButtonSource(hash("4"))
  assert.equal(found?.receipt.sourceProofDigest, terminal.sourceProofDigest)
  assert.equal(found?.pointer.operationKeyHash, pending.operationKeyHash)
  await assert.rejects(store.ensureComponentMediaButtonRoute(pending))
})

const rawReceipt = (v: unknown) => v as ComponentMediaMessageOperationReceipt
const pointerStem = "component-media-route-v1-" + "4".repeat(64)
const opStem = "component-message-" + "1".repeat(64)

test("all statuses have distinct create and edit resource, proof, error and verification rules", async t => {
  const { store } = await setup(t)
  for (const change of [
    { applicationId: "01" }, { botId: "0" }, { guildId: "18446744073709551616" }, { channelId: "0" },
    { action: "delete" }, { timestamp: "January 1 2026" }, { timestamp: "2026-02-30T00:00:00.000Z" },
    { routeHash: mac("1") }, { requestDigest: hash("1") }, { resourceId: "5" }, { sourceProofDigest: mac("1") }, { effectProofDigest: mac("7") },
    { verification: "match" }, { extra: null }, { action: "edit" }, { schemaVersion: 2 },
  ]) await assert.rejects(store.reserve(rawReceipt({ ...pending, ...change })))
  const edit = { ...pending, action: "edit" as const, resourceId: "5" }
  assert.equal((await store.reserve(edit)).created, true)
  for (const change of [
    { resourceId: "6" }, { action: "create" }, { applicationId: "6" }, { botId: "6" }, { channelId: "6" }, { guildId: "6" },
    { activityId: "changed" }, { routeHash: null }, { requestDigest: mac("6") }, { planDigest: mac("6") },
    { effectProofDigest: null }, { effectProofDigest: hash("7") }, { sourceProofDigest: hash("6") }, { sourceProofDigest: null }, { error: "Failure" }, { verification: "drift" },
  ]) await assert.rejects(store.finish(rawReceipt({ ...terminal, action: "edit", ...change })))
  for (const status of ["failed", "uncertain"] as const) {
    for (const change of [{ error: null }, { resourceId: null }, { effectProofDigest: mac("7") }, { sourceProofDigest: mac("6") }, { verification: "match" }]) {
      await assert.rejects(store.finish(rawReceipt({ ...edit, status, error: "Failure", ...change })))
    }
  }
  await store.ensureComponentMediaButtonRoute(edit)
  await store.finish({ ...edit, status: "failed", error: "Failure" })
  assert.equal(await store.getComponentMediaButtonSource(hash("4")), undefined)

  for (const [i, resourceId] of [null, "5"].entries()) {
    const create = { ...pending, operationKeyHash: hash(String(i + 6)), routeHash: hash(String(i + 6)) }
    await store.reserve(create)
    await store.ensureComponentMediaButtonRoute(create)
    await assert.rejects(store.finish({ ...create, status: "failed", resourceId: "5", error: "Failure" }))
    await store.finish({ ...create, status: "uncertain", resourceId, error: "Failure" })
    assert.equal(await store.getComponentMediaButtonSource(create.routeHash), undefined)
  }
})

test("hostile field selection cannot fall back into a legacy getter, proxy or prototype", async t => {
  const { store, dir } = await setup(t)
  let callbacks = 0
  const trap = () => { callbacks++; throw new Error("private callback") }
  for (const input of [
    new Proxy(pending, { get: trap, ownKeys: trap, getPrototypeOf: trap }),
    Object.create(pending),
    { ...pending, get kind() { return trap() } },
    { ...pending, get schemaVersion() { return trap() } },
    { ...pending, get timestamp() { return trap() } },
    { ...pending, status: { toString: trap } },
    { ...pending, schemaVersion: 2, get status() { return trap() } },
    { ...pending, [Symbol("private")]: 1 },
    Object.defineProperty({ ...pending }, "routeHash", { value: pending.routeHash, enumerable: false }),
  ]) {
    await assert.rejects(store.reserve(rawReceipt(input)))
    await assert.rejects(store.finish(rawReceipt(input)))
    await assert.rejects(store.ensureComponentMediaButtonRoute(rawReceipt(input)))
  }
  for (const v of [new Proxy({}, { get: trap }), "../somewhere", hash("4") + ".json", null]) {
    await assert.rejects(store.getComponentMediaButtonSource(v as string))
  }
  assert.equal(callbacks, 0)
  assert.deepEqual(await readdir(dir), [])
})

test("the store captures mutations before its first await and rejects ambiguous immutable publication", async t => {
  const { store, dir } = await setup(t)
  const input = { ...pending }
  const reservation = store.reserve(input)
  Object.assign(input, { routeHash: hash("8"), timestamp: "2026-01-02T00:00:00.000Z" })
  const { receipt } = await reservation
  assert.equal(Object.isFrozen(receipt), true)
  await assert.rejects(store.ensureComponentMediaButtonRoute(input))
  await assert.rejects(store.ensureComponentMediaButtonRoute({ ...pending, timestamp: input.timestamp }))
  const pointerInput = { ...pending }
  const insert = store.ensureComponentMediaButtonRoute(pointerInput)
  Object.assign(pointerInput, { operationKeyHash: hash("7") })
  await insert
  await Promise.all(Array.from({ length: 5 }, () => new FileOperationStore(dir).ensureComponentMediaButtonRoute(pending)))
  const conflict = { ...pending, operationKeyHash: hash("7") }
  await store.reserve(conflict)
  await assert.rejects(store.ensureComponentMediaButtonRoute(conflict))
  const changed = { ...terminal, sourceProofDigest: mac("9") }
  const publish = await Promise.allSettled([store.finish(terminal), new FileOperationStore(dir).finish(changed)])
  assert.equal(publish.filter(result => result.status === "fulfilled").length, 1)
  const winner = publish[0]?.status === "fulfilled" ? terminal : changed
  await store.finish(winner)
  await assert.rejects(store.finish({ ...winner, effectProofDigest: mac("8") }))
  await assert.rejects(store.finish({ ...winner, timestamp: input.timestamp }))
  assert.equal((await store.getComponentMediaButtonSource(hash("4")))?.receipt.sourceProofDigest, winner.sourceProofDigest)
})

test("v2 and v3 consume one shared key and cannot finish each other's pending reservation", async t => {
  const { dir } = await setup(t)
  const legacy = {
    kind: "component-message" as const, schemaVersion: 2 as const, operationKeyHash: pending.operationKeyHash,
    guildId: pending.guildId, activityId: pending.activityId, requestDigest: pending.requestDigest, planDigest: pending.planDigest,
    timestamp: pending.timestamp, status: "pending" as const, error: null, resourceId: null, verification: null,
  }
  const v2 = new FileOperationStore(join(dir, "legacy"))
  await v2.reserve(legacy)
  assert.equal((await v2.reserve(pending)).receipt.schemaVersion, 2)
  await assert.rejects(v2.finish(terminal))
  await assert.rejects(v2.ensureComponentMediaButtonRoute(pending))
  const v3 = new FileOperationStore(join(dir, "media"))
  await v3.reserve(pending)
  assert.equal((await v3.reserve(legacy)).receipt.schemaVersion, 3)
  await assert.rejects(v3.finish({ ...legacy, status: "completed", resourceId: "5", verification: "match" }))
  const unrouted = { ...pending, routeHash: null, operationKeyHash: hash("0") }
  await v3.reserve(unrouted)
  await assert.rejects(v3.ensureComponentMediaButtonRoute(unrouted))
  await v3.finish({ ...terminal, routeHash: null, operationKeyHash: hash("0") })
})

test("lookup cannot create directories or grant authority to an orphan or moved canonical receipt", async t => {
  const { dir, store } = await setup(t)
  assert.equal(await new FileOperationStore(join(dir, "missing")).getComponentMediaButtonSource(hash("4")), undefined)
  assert.deepEqual(await readdir(dir), [])
  await store.reserve(pending)
  await store.ensureComponentMediaButtonRoute(pending)
  await store.finish(terminal)
  const pointerPath = join(dir, pointerStem, "pointer.json")
  const pointer = JSON.parse(await readFile(pointerPath, "utf8"))
  assert.deepEqual(pointer, { schemaVersion: 1, routeHash: hash("4"), operationKeyHash: hash("1") })
  assert.deepEqual((await readdir(dir)).sort(), [pointerStem, opStem].sort())
  await rename(join(dir, opStem), join(dir, "detached"))
  assert.equal(await store.getComponentMediaButtonSource(hash("4")), undefined)
  await rename(join(dir, "detached"), join(dir, "component-message-" + "7".repeat(64)))
  await writeFile(pointerPath, JSON.stringify({ ...pointer, operationKeyHash: hash("7") }) + "\n")
  await assert.rejects(store.getComponentMediaButtonSource(hash("4")))
  await writeFile(pointerPath, JSON.stringify({ ...pointer, routeHash: hash("5") }) + "\n")
  assert.equal(await store.getComponentMediaButtonSource(hash("4")), undefined)
})

test("pointer collisions, truncated, linked and public files or directories fail closed", async t => {
  const { dir, store } = await setup(t)
  await store.reserve(pending)
  const target = join(dir, pointerStem), file = join(target, "pointer.json")
  await mkdir(target, { mode: 0o700 })
  await assert.rejects(store.ensureComponentMediaButtonRoute(pending))
  await assert.rejects(store.getComponentMediaButtonSource(hash("4")))
  await writeFile(file, "private broken content\n", { mode: 0o600 })
  await assert.rejects(store.ensureComponentMediaButtonRoute(pending), err => err instanceof Error && err.cause === undefined && !err.message.includes("private broken"))
  for (const value of [
    { schemaVersion: 2, routeHash: hash("4"), operationKeyHash: hash("1") },
    { schemaVersion: 1, routeHash: hash("4"), operationKeyHash: hash("1"), privateField: true },
    { schemaVersion: 1, routeHash: hash("4"), operationKeyHash: "../elsewhere" },
  ]) {
    await writeFile(file, JSON.stringify(value) + "\n")
    await assert.rejects(store.getComponentMediaButtonSource(hash("4")))
    await assert.rejects(store.ensureComponentMediaButtonRoute(pending))
  }
  await writeFile(file, JSON.stringify({ schemaVersion: 1, routeHash: hash("4"), operationKeyHash: hash("1") }) + "\n")
  const pointerBytes = await readFile(file, "utf8")
  await writeFile(file, pointerBytes.replace('"routeHash":', '"routeHash":"hidden","routeHash":'))
  await assert.rejects(store.getComponentMediaButtonSource(hash("4")), /canonical record/)
  await writeFile(file, pointerBytes)
  await chmod(file, 0o644)
  await assert.rejects(store.getComponentMediaButtonSource(hash("4")))
  await chmod(file, 0o600)
  await link(file, join(dir, "copy"))
  await assert.rejects(store.getComponentMediaButtonSource(hash("4")))
  await rm(file)
  await symlink(join(dir, "copy"), file)
  await assert.rejects(store.ensureComponentMediaButtonRoute(pending))
  await rm(file)
  await rename(join(dir, "copy"), file)
  await chmod(target, 0o755)
  await assert.rejects(store.getComponentMediaButtonSource(hash("4")))
})
