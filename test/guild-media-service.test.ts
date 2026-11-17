import assert from "node:assert/strict"
import { chmod, link, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import type { ActivityEntry, ActivityStore } from "../src/activity-log.js"
import { GUILD_MEDIA_FIELDS } from "../src/constants.js"
import { DiscordApiError, GuildMediaEvidenceError, GuildMediaExecutionError, GuildMediaOperationConflictError, GuildMediaPlanChangedError, PolicyError } from "../src/errors.js"
import { GuildMediaService, normalizeGuildMediaChangeRequest, type GuildMediaChangeRequest, type GuildMediaServiceOptions } from "../src/guild-media-service.js"
import type { DiscordGuildMediaState, ModifyGuildMediaInput } from "../src/guild-media.js"
import type { GuildOperationKind, OperationReceipt, OperationReservation, OperationStore } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import type { DiscordGuildMember, DiscordRole } from "../src/types.js"

const APP = "100000000000000201"
const BOT = "200000000000000201"
const GUILD = "300000000000000201"
const OWNER = "400000000000000201"
const ROLE = "500000000000000201"
const HASH = "a".repeat(32)
const NEXT = "b".repeat(32)
const WITNESS = "hmac-sha256:" + "c".repeat(64)
const KEY = "guild-media-change-attempt-0001"
const REASON = "Private reviewed server branding"
const NOW = "2026-11-17T12:00:00.000Z"
function request(overrides: Partial<GuildMediaChangeRequest> = {}): GuildMediaChangeRequest {
  return { guildId: GUILD, auditReason: REASON, operationKey: KEY, icon: { action: "clear" }, ...overrides }
}
function role(id: string, permissions: bigint, position: number): DiscordRole {
  return { id, name: id === GUILD ? "@everyone" : "Private role", managed: false, permissions: permissions.toString(), position }
}
function media(): DiscordGuildMediaState {
  return { guildId: GUILD, ownerId: OWNER, features: ["ANIMATED_BANNER", "ANIMATED_ICON", "BANNER", "DISCOVERABLE", "INVITE_SPLASH"], media: { icon: { observed: true, hash: HASH }, banner: { observed: true, hash: HASH }, inviteSplash: { observed: true, hash: HASH }, discoverySplash: { observed: true, hash: HASH } }, guildPreservationDigest: WITNESS, unknownGuildFieldCount: 1 }
}
class MemoryStore implements OperationStore {
  receipt: OperationReceipt | undefined
  getEffect?: () => void
  reserveEffect?: (receipt: OperationReceipt) => OperationReceipt
  finishEffect?: (receipt: OperationReceipt) => void
  readonly events: string[]
  constructor(events: string[]) { this.events = events }
  async get(_kind: GuildOperationKind, _hash: string) { this.events.push("receipt:get"); this.getEffect?.(); return this.receipt }
  async reserve(value: OperationReceipt): Promise<OperationReservation> {
    this.events.push("receipt:reserve")
    if (this.receipt) return { created: false, receipt: this.receipt }
    this.receipt = structuredClone(value)
    return { created: true, receipt: this.reserveEffect?.(structuredClone(value)) ?? structuredClone(value) }
  }
  async finish(value: OperationReceipt) { this.events.push(`receipt:${value.status}`); this.receipt = structuredClone(value); this.finishEffect?.(value) }
}
function fixture(roots: readonly string[] = []) {
  const events: string[] = []
  const writes: ModifyGuildMediaInput[] = []
  const activities: ActivityEntry[] = []
  const state = { appId: APP, botId: BOT, current: media(), member: { user: { id: BOT, bot: true, username: "Private bot" }, roles: [ROLE] } as DiscordGuildMember, roles: [role(GUILD, 0n, 0), role(ROLE, DISCORD_PERMISSIONS.MANAGE_GUILD, 1)], policy: true, audit: true, changed: false, pendingEffect: null as (() => void | Promise<void>) | null, afterRoles: null as (() => void) | null, responseEffect: null as ((value: DiscordGuildMediaState) => void) | null, readbackEffect: null as ((value: DiscordGuildMediaState) => void) | null, error: null as unknown, pendingError: null as unknown, completionError: null as unknown }
  const store = new MemoryStore(events)
  const activityStore: ActivityStore = {
    async append(entry) { events.push(`activity:${entry.status}`); if (entry.status === "pending" && state.pendingError) throw state.pendingError; if (entry.status === "completed" && state.completionError) throw state.completionError; activities.push(entry); if (entry.status === "pending") await state.pendingEffect?.() },
    async list() { return { entries: activities, file: "/memory/activity", skippedLines: 0 } },
  }
  const client: GuildMediaServiceOptions["client"] = {
    async getCurrentApplication() { events.push("read:app"); return { id: state.appId, bot: { id: state.botId, bot: true, username: "Private bot" }, name: "Private app", description: "" } },
    async getGuildMember() { events.push("read:member"); return structuredClone(state.member) },
    async getGuildRoles() { events.push("read:roles"); const copy = structuredClone(state.roles); state.afterRoles?.(); return copy },
    async getGuildMedia() { events.push(state.changed ? "read:readback" : "read:media"); const copy = structuredClone(state.current); if (state.changed) state.readbackEffect?.(copy); return copy },
    async modifyGuildMedia(_guild, input) {
      events.push("write:media"); writes.push(input)
      if (state.error) throw state.error
      state.changed = true
      for (const field of GUILD_MEDIA_FIELDS) if (input[field]) state.current.media[field] = { observed: true, hash: input[field]!.kind === "clear" ? null : `${input[field]!.kind === "image" && input[field]!.format === "gif" ? "a_" : ""}${NEXT}` }
      const copy = structuredClone(state.current); state.responseEffect?.(copy); return copy
    },
  }
  const service = new GuildMediaService({ client, fileRoots: roots, activityStore, operationStore: store, clock: () => new Date(NOW), randomId: () => "guild-media-activity", planKey: new Uint8Array(32).fill(13), policy: { assertGuildProfileAuditable(id) { if (!state.audit || id !== GUILD) throw new PolicyError("Audit outside exact scope") }, assertGuildMediaChangeAllowed(id) { if (!state.audit || !state.policy || id !== GUILD) throw new PolicyError("Media outside exact scope") } } })
  return { state, events, writes, activities, store, client, service }
}
function status(expected: string) { return (error: unknown) => error instanceof GuildMediaExecutionError && (error.result as { status: string }).status === expected }
async function execute(target: ReturnType<typeof fixture>, input = request(), signal?: AbortSignal) { const plan = await target.service.plan(APP, BOT, input); return target.service.execute(APP, BOT, input, plan.digest, signal ? { signal } : {}) }
function png(width = 1024, height = 1024, extra = false): Uint8Array {
  const length = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b }
  const chunk = (kind: string, data = Buffer.alloc(0)) => Buffer.concat([length(data.length), Buffer.from(kind), data, Buffer.alloc(4)])
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), ...(extra ? [chunk("tEXt", Buffer.from("changed"))] : []), chunk("IEND")])
}
async function image(t: { after: (fn: () => Promise<void>) => void }) { const root = await realpath(await mkdtemp(join(tmpdir(), "guild-media-service-"))); t.after(() => rm(root, { recursive: true, force: true })); const path = join(root, "Private server image.png"); await writeFile(path, png()); await chmod(path, 0o600); return { root, path } }

test("guild media normalizer permits only exact bounded set/clear fields", () => {
  assert.match(normalizeGuildMediaChangeRequest(request()).operationKeyHash, /^sha256:/u)
  for (const value of [{ ...request(), guildId: `0${GUILD}` }, { ...request(), icon: undefined }, { ...request(), icon: null }, { ...request(), icon: { action: "clear", filePath: "/private" } }, { ...request(), icon: { action: "set", filePath: "relative.png" } }, { ...request(), icon: Object.create({ action: "clear" }) }, { ...request(), banner: { action: "set", filePath: "https://private.invalid" } }, { ...request(), name: "private" }, { guildId: GUILD, auditReason: REASON, operationKey: KEY }]) assert.throws(() => normalizeGuildMediaChangeRequest(value as GuildMediaChangeRequest), RangeError)
})
test("guild media audit is read scoped without write authority or files and reveals no raw hashes", async () => {
  const target = fixture(); target.state.policy = false; target.state.roles[1]!.permissions = "0"
  const result = await target.service.get(APP, BOT, GUILD)
  assert.equal(result.media.icon.observed, true)
  assert.equal(result.access.authorizedForChange, false)
  assert.equal(target.events.includes("read:roles"), false)
  assert.doesNotMatch(JSON.stringify(result), new RegExp(`${HASH}|${WITNESS}|Private`, "u"))
})
test("guild media clear each field preserves untouched metadata and orders completion before receipt", async () => {
  for (const field of GUILD_MEDIA_FIELDS) {
    const target = fixture(); const input = request({ icon: { action: "clear" } }); delete input.icon; Object.assign(input, { [field]: { action: "clear" } })
    const plan = await target.service.plan(APP, BOT, input)
    assert.deepEqual(plan.requestedFields, [field]); assert.equal(plan.writeRequired, true)
    const outcome = await target.service.execute(APP, BOT, input, plan.digest)
    assert.equal(outcome.status, "completed"); assert.deepEqual(target.writes, [{ [field]: { kind: "clear" } }]); assert.equal(target.store.receipt?.resourceId, GUILD)
    assert.ok(target.events.indexOf("activity:completed") < target.events.indexOf("receipt:completed"))
    const write = target.events.indexOf("write:media"); assert.equal(target.events[write - 1], "receipt:get")
    assert.doesNotMatch(JSON.stringify([outcome, target.activities, target.store.receipt]), new RegExp(`${HASH}|${WITNESS}|${REASON}|${KEY}|Private`, "u"))
  }
})
test("guild media clear observed null is record free but missing never becomes null", async () => {
  const target = fixture(); target.state.current.media.icon = { observed: true, hash: null }
  assert.equal((await execute(target)).status, "already-current"); assert.equal(target.store.receipt, undefined); assert.equal(target.activities.length, 0)
  const missing = fixture(); missing.state.current.media.icon = { observed: false }
  await assert.rejects(() => missing.service.plan(APP, BOT, request()), GuildMediaEvidenceError)
  const discovery = fixture(); discovery.state.current.features = []; discovery.state.current.media.discoverySplash = { observed: false }
  assert.equal((await discovery.service.get(APP, BOT, GUILD)).media.discoverySplash.observed, false)
  await assert.rejects(() => discovery.service.plan(APP, BOT, request({ discoverySplash: { action: "clear" } })), GuildMediaEvidenceError)
})
test("guild media authority and feature gates precede owned file reads", async () => {
  for (const deny of ["policy", "app", "bot", "member", "roles", "permissions", "features", "unknown", "sparse", "pending", "system"] as const) {
    const target = fixture(["/missing-private-root"])
    if (deny === "policy") target.state.policy = false
    if (deny === "app") target.state.appId = OWNER
    if (deny === "bot") target.state.botId = OWNER
    if (deny === "member") target.state.member.user!.id = OWNER
    if (deny === "roles") target.state.roles = [target.state.roles[0]!]
    if (deny === "permissions") target.state.roles[1]!.permissions = "0"
    if (deny === "features") target.state.current.features = []
    if (deny === "unknown") target.state.roles[1]!.permissions = (DISCORD_PERMISSIONS.MANAGE_GUILD | (1n << 100n)).toString()
    if (deny === "sparse") target.state.roles.length = 3
    if (deny === "pending") target.state.member.pending = true
    if (deny === "system") target.state.member.user!.system = true
    await assert.rejects(() => target.service.plan(APP, BOT, request({ banner: { action: "set", filePath: "/missing-private.png" } })), error => error instanceof GuildMediaEvidenceError || error instanceof PolicyError)
    assert.equal(target.writes.length, 0)
  }
})
test("guild media set reopens owned final bytes and exposes metadata only", async t => {
  const file = await image(t); const target = fixture([file.root]); const input = request({ icon: { action: "set", filePath: file.path } })
  const plan = await target.service.plan(APP, BOT, input)
  assert.equal(plan.files.icon?.review.width, 1024); assert.equal(plan.verification.imageByteEquality, "not-observable")
  assert.doesNotMatch(JSON.stringify(plan), new RegExp(`${file.root}|${HASH}|${WITNESS}`, "u"))
  assert.equal((await target.service.execute(APP, BOT, input, plan.digest)).status, "completed")
  const sent = target.writes[0]?.icon; assert.equal(sent?.kind, "image"); if (sent?.kind === "image") assert.deepEqual(Buffer.from(sent.bytes), Buffer.from(png()))
  const changed = fixture([file.root]); const reviewed = await changed.service.plan(APP, BOT, input)
  changed.state.pendingEffect = () => writeFile(file.path, png(1024, 1024, true))
  await assert.rejects(() => changed.service.execute(APP, BOT, input, reviewed.digest), status("failed")); assert.equal(changed.writes.length, 0)
})
test("guild media final fresh plan binds authority features media and preservation", async () => {
  const effects: Array<(target: ReturnType<typeof fixture>) => void> = [target => { target.state.current.ownerId = BOT }, target => { target.state.current.features.push("NEWS") }, target => { target.state.current.media.banner = { observed: true, hash: NEXT } }, target => { target.state.current.guildPreservationDigest = "hmac-sha256:" + "d".repeat(64) }, target => { target.state.roles[1]!.permissions = "0" }, target => { target.state.member.roles = [] }, target => { target.state.policy = false }]
  for (const effect of effects) { const target = fixture(); target.state.pendingEffect = () => effect(target); await assert.rejects(() => execute(target), status("failed")); assert.equal(target.writes.length, 0) }
})
test("guild media exact full reservation proof rejects returned and last-read swaps", async () => {
  for (const late of [false, true]) for (const patch of [{ activityId: "foreign" }, { guildId: OWNER }, { resourceId: BOT }, { timestamp: "2026-11-18T00:00:00.000Z" }, { extra: undefined }]) {
    const target = fixture()
    if (!late) target.store.reserveEffect = value => ({ ...value, ...patch }) as OperationReceipt
    else target.state.pendingEffect = () => { target.state.afterRoles = () => { target.store.receipt = { ...target.store.receipt!, ...patch } as OperationReceipt } }
    await assert.rejects(() => execute(target), late ? status("failed") : GuildMediaEvidenceError); assert.equal(target.writes.length, 0)
    if (!late) assert.equal(target.activities.length, 0)
  }
})
test("guild media last ownership read checks abort before dispatch", async () => {
  const target = fixture(); const abort = new AbortController(); const reason = new Error("Private abort text"); reason.name = "PrivateAbortName"
  target.state.pendingEffect = () => { target.state.afterRoles = () => { target.store.getEffect = () => abort.abort(reason) } }
  await assert.rejects(() => execute(target, request(), abort.signal), status("failed")); assert.equal(target.writes.length, 0)
  assert.doesNotMatch(JSON.stringify([target.activities, target.store.receipt]), /PrivateAbortName|Private abort text/u)
})
test("guild media independent response and readback reject selected and preserved state disagreement", async () => {
  const effects: Array<(value: DiscordGuildMediaState) => void> = [value => { value.media.icon = { observed: true, hash: HASH } }, value => { value.media.banner = { observed: true, hash: NEXT } }, value => { value.guildPreservationDigest = "hmac-sha256:" + "d".repeat(64) }, value => { value.features = [] }, value => { value.unknownGuildFieldCount += 1 }, value => { value.ownerId = BOT }, value => { value.media.discoverySplash = { observed: false } }]
  for (const phase of ["response", "readback"]) for (const effect of effects) { const target = fixture(); if (phase === "response") target.state.responseEffect = effect; else target.state.readbackEffect = effect; await assert.rejects(() => execute(target), status("uncertain")); assert.equal(target.writes.length, 1); assert.equal(target.store.receipt?.status, "uncertain") }
})
test("guild media ambiguous statuses numeric-string errors and completion failures retain uncertainty", async () => {
  const named = new Error("Private error text"); named.name = "PrivateErrorName"
  const errors: unknown[] = [named]
  for (const statusCode of [403, 408, 429, 503]) errors.push(new DiscordApiError({ status: statusCode, method: "PATCH", route: "/guilds/{id}", message: "Private API text" }))
  const malformed = new DiscordApiError({ status: 403, method: "PATCH", route: "/guilds/{id}", message: "Private API text" }); Object.assign(malformed, { status: "403", code: "PrivateCode" }); errors.push(malformed)
  for (const error of errors) { const target = fixture(); target.state.error = error; await assert.rejects(() => execute(target), status(error instanceof DiscordApiError && error.status === 403 ? "failed" : "uncertain")); assert.equal(target.writes.length, 1); assert.doesNotMatch(JSON.stringify([target.activities, target.store.receipt]), /PrivateErrorName|Private error text|Private API text|PrivateCode/u) }
  const audit = fixture(); audit.state.completionError = named; await assert.rejects(() => execute(audit), status("uncertain")); assert.equal(audit.store.receipt?.status, "pending")
  const receipt = fixture(); receipt.store.finishEffect = value => { if (value.status === "completed") throw named }; await assert.rejects(() => execute(receipt), status("uncertain")); assert.equal(receipt.store.receipt?.status, "completed")
})

test("guild media stale review and spent key reject before repeat dispatch", async () => {
  const stale = fixture(); const input = request(); const plan = await stale.service.plan(APP, BOT, input)
  stale.state.current.media.banner = { observed: true, hash: NEXT }
  await assert.rejects(() => stale.service.execute(APP, BOT, input, plan.digest), GuildMediaPlanChangedError)
  assert.equal(stale.store.receipt, undefined); assert.equal(stale.writes.length, 0)
  const spent = fixture(); await execute(spent)
  await assert.rejects(() => spent.service.plan(APP, BOT, request()), GuildMediaOperationConflictError)
  assert.equal(spent.writes.length, 1)
})
test("guild media strict DTO refuses incomplete fabricated and future-bearing evidence", async () => {
  const mutations: Array<(value: DiscordGuildMediaState) => void> = [
    value => { Object.assign(value, { extra: "Private unknown" }) },
    value => { delete (value as Partial<DiscordGuildMediaState>).media },
    value => { value.guildId = `0${GUILD}` },
    value => { value.ownerId = `0${OWNER}` },
    value => { value.features.length += 1 },
    value => { value.features.push(value.features[0]!) },
    value => { Object.assign(value.media.icon, { extra: undefined }) },
    value => { Object.assign(value.media.icon, { hash: undefined }) },
    value => { value.media.icon = { observed: true, hash: "A".repeat(32) } },
    value => { value.guildPreservationDigest = "Private witness" },
    value => { value.unknownGuildFieldCount = -1 },
  ]
  for (const mutate of mutations) { const target = fixture(); mutate(target.state.current); await assert.rejects(() => target.service.plan(APP, BOT, request()), GuildMediaEvidenceError); assert.equal(target.writes.length, 0) }
})
test("guild media selected animation and qualified clear feature requirements are exact", async () => {
  for (const field of ["icon", "banner"] as const) {
    const target = fixture(); target.state.current.media[field] = { observed: true, hash: `a_${HASH}` }
    target.state.current.features = target.state.current.features.filter(value => value !== (field === "icon" ? "ANIMATED_ICON" : "ANIMATED_BANNER"))
    const input = request(); delete input.icon; input[field] = { action: "clear" }
    await assert.rejects(() => target.service.plan(APP, BOT, input), GuildMediaEvidenceError)
    assert.equal(target.store.receipt, undefined)
  }
  for (const [field, feature] of [["banner", "BANNER"], ["inviteSplash", "INVITE_SPLASH"], ["discoverySplash", "DISCOVERABLE"]] as const) {
    const target = fixture(); target.state.current.features = target.state.current.features.filter(value => value !== feature)
    const input = request(); delete input.icon; input[field] = { action: "clear" }
    await assert.rejects(() => target.service.plan(APP, BOT, input), GuildMediaEvidenceError)
  }
})
test("guild media all selected owned files use canonical order and set always writes even equal provider hash", async t => {
  const file = await image(t)
  const target = fixture([file.root]); const input = request()
  for (const field of GUILD_MEDIA_FIELDS) input[field] = { action: "set", filePath: file.path }
  const plan = await target.service.plan(APP, BOT, input)
  assert.deepEqual(plan.requestedFields, [...GUILD_MEDIA_FIELDS]); assert.deepEqual(plan.changedFields, [...GUILD_MEDIA_FIELDS])
  target.state.responseEffect = value => { for (const field of GUILD_MEDIA_FIELDS) value.media[field] = { observed: true, hash: HASH } }
  target.state.readbackEffect = target.state.responseEffect
  const result = await target.service.execute(APP, BOT, input, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(target.writes.length, 1)
  for (const field of GUILD_MEDIA_FIELDS) assert.equal(target.writes[0]?.[field]?.kind, "image")
  assert.notEqual(plan.files.icon?.contentDigest, plan.files.banner?.contentDigest)
  assert.doesNotMatch(JSON.stringify([result, target.activities, target.store.receipt]), new RegExp(`${file.root}|${HASH}|${WITNESS}|${plan.files.icon!.contentDigest}`, "u"))
})
test("guild media pending audit failure and independently bad readback retain fixed diagnostics", async () => {
  const error = new Error("Private persistence text"); error.name = "PrivatePersistenceName"
  const pending = fixture(); pending.state.pendingError = error
  await assert.rejects(() => execute(pending), status("blocked-audit-failed")); assert.equal(pending.writes.length, 0); assert.equal(pending.store.receipt?.status, "failed")
  const readback = fixture(); readback.state.readbackEffect = () => { throw error }
  await assert.rejects(() => execute(readback), status("uncertain")); assert.equal(readback.writes.length, 1)
  assert.doesNotMatch(JSON.stringify([pending.activities, pending.store.receipt, readback.activities, readback.store.receipt]), /Private persistence text|PrivatePersistenceName/u)
})

test("guild media pending custody changes reject fresh files before dispatch", async t => {
  for (const kind of ["symlink", "hardlink"] as const) {
    const file = await image(t); const target = fixture([file.root]); const input = request({ icon: { action: "set", filePath: file.path } })
    const plan = await target.service.plan(APP, BOT, input)
    target.state.pendingEffect = async () => {
      const other = join(file.root, "Private other file.png")
      if (kind === "hardlink") await link(file.path, other)
      else { await writeFile(other, png()); await rm(file.path); await symlink(other, file.path) }
    }
    await assert.rejects(() => target.service.execute(APP, BOT, input, plan.digest), status("failed")); assert.equal(target.writes.length, 0)
  }
})
test("guild media animated files require exact features and response animation independently", async t => {
  const file = await image(t)
  const header = Buffer.alloc(13); header.write("GIF89a"); header.writeUInt16LE(16, 6); header.writeUInt16LE(9, 8)
  const frame = Buffer.from([0x2C, 0, 0, 0, 0, 16, 0, 9, 0, 0, 2, 1, 0, 0])
  await writeFile(file.path, Buffer.concat([header, frame, frame, Buffer.from([0x3B])]))
  for (const field of ["icon", "banner"] as const) {
    const input = request(); delete input.icon; input[field] = { action: "set", filePath: file.path }
    const good = fixture([file.root]); assert.equal((await execute(good, input)).status, "completed")
    const lost = fixture([file.root]); const plan = await lost.service.plan(APP, BOT, input)
    lost.state.pendingEffect = () => { lost.state.current.features = lost.state.current.features.filter(value => value !== (field === "icon" ? "ANIMATED_ICON" : "ANIMATED_BANNER")) }
    await assert.rejects(() => lost.service.execute(APP, BOT, input, plan.digest), status("failed")); assert.equal(lost.writes.length, 0)
    const wrong = fixture([file.root]); wrong.state.responseEffect = value => { value.media[field] = { observed: true, hash: NEXT } }
    await assert.rejects(() => execute(wrong, input), status("uncertain")); assert.equal(wrong.writes.length, 1)
  }
})

test("guild media unavailable narrow client methods never use a raw guild fallback", async () => {
  const read = fixture(); delete read.client.getGuildMedia
  await assert.rejects(() => read.service.get(APP, BOT, GUILD), error => error instanceof GuildMediaEvidenceError && error.reasonCode === "unavailable")
  const write = fixture(); delete write.client.modifyGuildMedia
  await assert.rejects(() => write.service.plan(APP, BOT, request()), error => error instanceof GuildMediaEvidenceError && error.reasonCode === "unavailable")
  assert.equal(write.events.length, 0)
})
