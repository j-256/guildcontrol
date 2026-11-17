import assert from "node:assert/strict"
import { chmod, link, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import type { ActivityEntry, ActivityStore } from "../src/activity-log.js"
import {
  GuildBotProfileService,
  normalizeGuildBotProfileChangeRequest,
  type GuildBotProfileChangeRequest,
  type GuildBotProfileServiceOptions,
} from "../src/guild-bot-profile-service.js"
import type { DiscordGuildBotProfile } from "../src/guild-bot-profile.js"
import { DiscordApiError, GuildBotProfileExecutionError, GuildBotProfileOperationConflictError, GuildBotProfilePlanChangedError, PolicyError } from "../src/errors.js"
import type { OperationReceipt, OperationReservation, OperationStore, GuildOperationKind } from "../src/operation-store.js"

const APPLICATION_ID = "100000000000000101"
const BOT_ID = "200000000000000101"
const GUILD_ID = "300000000000000101"
const OWNER_ID = "400000000000000101"
const AVATAR_HASH = "a".repeat(32)
const BANNER_HASH = "b".repeat(32)
const NEXT_AVATAR_HASH = "c".repeat(32)
const NEXT_BANNER_HASH = "d".repeat(32)
const PRESERVATION = "hmac-sha256:" + "e".repeat(64)
const OPERATION_KEY = "guild-bot-profile-operation-0001"
const AUDIT_REASON = "Reviewed private server branding"
const NOW = "2026-11-17T12:00:00.000Z"

function png(): Uint8Array {
  const length = (value: number) => { const result = Buffer.alloc(4); result.writeUInt32BE(value); return result }
  const chunk = (kind: string, bytes = Buffer.alloc(0)) => Buffer.concat([length(bytes.length), Buffer.from(kind), bytes, Buffer.alloc(4)])
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IEND")])
}
function request(overrides: Partial<GuildBotProfileChangeRequest> = {}): GuildBotProfileChangeRequest {
  return { guildId: GUILD_ID, avatar: { action: "clear" }, auditReason: AUDIT_REASON, operationKey: OPERATION_KEY, ...overrides }
}
class MemoryStore implements OperationStore {
  receipt: OperationReceipt | undefined
  finishFailure: unknown
  async get(_kind: GuildOperationKind, _hash: string) { return this.receipt }
  async reserve(receipt: OperationReceipt): Promise<OperationReservation> {
    if (this.receipt) return { created: false, receipt: this.receipt }
    this.receipt = receipt
    return { created: true, receipt }
  }
  async finish(receipt: OperationReceipt) {
    if (this.finishFailure) throw this.finishFailure
    this.receipt = receipt
  }
}
function fixture(options: { audit?: boolean; changes?: boolean; roots?: readonly string[] } = {}) {
  const state = {
    applicationId: APPLICATION_ID,
    applicationBotId: BOT_ID,
    guildId: GUILD_ID,
    profile: { guildId: GUILD_ID, botId: BOT_ID, bot: true, avatarHash: AVATAR_HASH, bannerHash: BANNER_HASH, memberPreservationDigest: PRESERVATION, unknownMemberFieldCount: 1, unknownUserFieldCount: 0 } as DiscordGuildBotProfile,
    responseOverride: null as DiscordGuildBotProfile | null,
    readbackOverride: null as DiscordGuildBotProfile | null,
    readbackFailure: null as Error | null,
    pendingEffect: null as (() => void | Promise<void>) | null,
    writeFailure: null as Error | null,
    activityFailure: false,
    changed: false,
    policyEnabled: options.changes ?? true,
  }
  const activities: ActivityEntry[] = []
  const writes: Array<{ guildId: string; botId: string; input: unknown; auditReason: string }> = []
  const events: string[] = []
  const operationStore = new MemoryStore()
  const activityStore: ActivityStore = {
    async append(entry) {
      events.push(`activity:${entry.status}`)
      if (state.activityFailure) throw new Error("private-activity-error")
      activities.push(entry)
      if (entry.status === "pending") await state.pendingEffect?.()
    },
    async list() { return { entries: activities, file: "/memory/activity.jsonl", skippedLines: 0 } },
  }
  const client: GuildBotProfileServiceOptions["client"] = {
    async getCurrentApplication() {
      events.push("read:application")
      return { id: state.applicationId, bot: { id: state.applicationBotId, bot: true, username: "private-global-bot-name" }, name: "private-application-name", description: "" }
    },
    async getGuild(guildId) {
      assert.equal(guildId, GUILD_ID)
      events.push("read:guild")
      return { id: state.guildId, owner_id: OWNER_ID, name: "private-guild-name", features: [] }
    },
    async getGuildBotProfile(guildId, botId) {
      assert.equal(guildId, GUILD_ID)
      assert.equal(botId, BOT_ID)
      events.push(state.changed ? "read:readback" : "read:profile")
      if (state.changed && state.readbackFailure) throw state.readbackFailure
      return structuredClone(state.changed && state.readbackOverride ? state.readbackOverride : state.profile)
    },
    async modifyCurrentGuildBotProfile(guildId, botId, input, auditReason) {
      events.push("write:profile")
      writes.push({ guildId, botId, input, auditReason })
      if (state.writeFailure) throw state.writeFailure
      state.changed = true
      if (input.avatar) state.profile.avatarHash = input.avatar.kind === "clear" ? null : NEXT_AVATAR_HASH
      if (input.banner) state.profile.bannerHash = input.banner.kind === "clear" ? null : NEXT_BANNER_HASH
      return structuredClone(state.responseOverride ?? state.profile)
    },
  }
  const service = new GuildBotProfileService({
    client, activityStore, operationStore, fileRoots: options.roots ?? [],
    clock: () => new Date(NOW), randomId: () => "guild-bot-profile-activity", planKey: new Uint8Array(32).fill(7),
    policy: {
      assertGuildBotProfileAuditable(guildId) { if (options.audit === false || guildId !== GUILD_ID) throw new PolicyError("Guild bot profile audit disabled or outside exact scope") },
      assertGuildBotProfileChangeAllowed(guildId) {
        if (options.audit === false || !state.policyEnabled || guildId !== GUILD_ID) throw new PolicyError("Guild bot profile changes disabled or outside exact scope")
      },
    },
  })
  return { state, client, service, activities, operationStore, writes, events }
}
function result(error: unknown): Record<string, unknown> {
  assert.ok(error instanceof GuildBotProfileExecutionError)
  assert.ok(error.result && typeof error.result === "object")
  return error.result as Record<string, unknown>
}
async function image(t: { after: (callback: () => Promise<void>) => void }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guild-bot-profile-")))
  t.after(() => rm(root, { force: true, recursive: true }))
  const path = join(root, "private-avatar.png")
  await writeFile(path, png())
  await chmod(path, 0o644)
  return { root, path }
}

test("guild bot profile requests accept only exact self image intent without global acknowledgement", () => {
  const normalized = normalizeGuildBotProfileChangeRequest(request())
  assert.equal(normalized.guildId, GUILD_ID)
  assert.match(normalized.operationKeyHash, /^sha256:/u)
  assert.equal(Object.hasOwn(normalized, "operationKey"), false)
  for (const invalid of [
    { ...request(), guildId: "01" }, { ...request(), avatar: null },
    { ...request(), avatar: { action: "set", filePath: "relative.png" } },
    { ...request(), avatar: { action: "clear", filePath: "/private.png" } },
    { ...request(), avatar: Object.create({ action: "clear" }) },
    { ...request(), bio: "No bio" }, { ...request(), nickname: "No nickname" },
    { ...request(), userId: OWNER_ID }, { ...request(), acknowledgeApplicationWideChange: true },
    { guildId: GUILD_ID, auditReason: AUDIT_REASON, operationKey: OPERATION_KEY },
  ]) assert.throws(() => normalizeGuildBotProfileChangeRequest(invalid as GuildBotProfileChangeRequest))
})

test("guild bot profile audit returns only override presence and unknown counts", async () => {
  const target = fixture()
  const audit = await target.service.get(APPLICATION_ID, BOT_ID, GUILD_ID)
  assert.deepEqual(audit.profile, { avatar: { overridePresent: true, animated: false }, banner: { overridePresent: true, animated: false } })
  assert.equal(audit.unknownMemberFieldCount, 1)
  assert.equal(audit.unknownUserFieldCount, 0)
  assert.equal(target.writes.length, 0)
  assert.doesNotMatch(JSON.stringify(audit), new RegExp(`${AVATAR_HASH}|${BANNER_HASH}|${PRESERVATION}|private-global-bot-name|private-guild-name`, "u"))
})

test("guild bot profile clear verifies exact hashes and preserves the omitted override", async () => {
  const target = fixture()
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  assert.equal(plan.verification.imageByteEquality, "not-observable")
  assert.equal(plan.current.avatar.overridePresent, true)
  assert.equal(plan.desired.avatar.overridePresent, false)
  const outcome = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
  assert.equal(outcome.status, "completed")
  assert.deepEqual(target.writes, [{ guildId: GUILD_ID, botId: BOT_ID, input: { avatar: { kind: "clear" } }, auditReason: AUDIT_REASON }])
  assert.equal(outcome.observed.banner.overridePresent, true)
  assert.equal(target.operationStore.receipt?.resourceId, BOT_ID)
  assert.equal(target.operationStore.receipt?.status, "completed")
  assert.equal(target.events.indexOf("activity:pending") < target.events.indexOf("write:profile"), true)
  assert.equal(target.events.filter((event) => event === "read:application").length, 3)
  assert.equal(target.events.filter((event) => event === "read:guild").length, 3)
  assert.equal(target.events.filter((event) => event === "read:readback").length, 1)
  assert.doesNotMatch(JSON.stringify([outcome, target.activities, target.operationStore.receipt]), new RegExp(`${AVATAR_HASH}|${BANNER_HASH}|${PRESERVATION}|${AUDIT_REASON}|${OPERATION_KEY}|private-`, "u"))
})

test("guild bot profile clear already absent is a record-free no-op", async () => {
  const target = fixture()
  target.state.profile.avatarHash = null
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  const outcome = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
  assert.equal(outcome.status, "already-current")
  assert.equal(outcome.activityId, null)
  assert.equal(target.activities.length, 0)
  assert.equal(target.operationStore.receipt, undefined)
  assert.equal(target.writes.length, 0)
})

test("guild bot profile policy and pinned identity fail before any local file read", async () => {
  for (const denied of ["audit", "changes", "guild", "application", "bot", "member", "preservation"] as const) {
    const target = fixture({ audit: denied !== "audit", changes: denied !== "changes", roots: ["/nonexistent-root"] })
    if (denied === "application") target.state.applicationId = OWNER_ID
    if (denied === "bot") target.state.applicationBotId = OWNER_ID
    if (denied === "member") Object.assign(target.state.profile, { bot: false })
    if (denied === "preservation") target.state.profile.memberPreservationDigest = "invalid"
    const input = request({ ...(denied === "guild" ? { guildId: OWNER_ID } : {}), avatar: { action: "set", filePath: "/nonexistent-private-image.png" } })
    await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, input), /profile|identity|scope|evidence/iu)
    assert.equal(target.writes.length, 0)
  }
})

test("guild bot profile set/both use owned final bytes with public paths and raw hashes omitted", async (t) => {
  const file = await image(t)
  const target = fixture({ roots: [file.root] })
  const input = request({ avatar: { action: "set", filePath: file.path }, banner: { action: "set", filePath: file.path } })
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  assert.equal(plan.files.avatar?.review.sizeBytes, png().length)
  assert.equal(Object.hasOwn(plan.files.avatar!.review, "canonicalPath"), false)
  assert.doesNotMatch(JSON.stringify(plan), new RegExp(`${file.root}|${AVATAR_HASH}|${BANNER_HASH}`, "u"))
  const outcome = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
  assert.equal(outcome.status, "completed")
  assert.equal(target.writes.length, 1)
  assert.doesNotMatch(JSON.stringify([outcome, target.activities, target.operationStore.receipt]), /private-avatar|data:image|canonicalPath/u)
})

test("guild bot profile post-pending full authority and image freshness prevent PATCH", async (t) => {
  for (const changed of ["hash", "preservation", "application", "guild", "policy", "bytes", "mode"] as const) {
    const file = await image(t)
    const target = fixture({ roots: [file.root] })
    const input = request({ avatar: { action: "set", filePath: file.path } })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    target.state.pendingEffect = async () => {
      if (changed === "hash") target.state.profile.avatarHash = NEXT_AVATAR_HASH
      if (changed === "preservation") target.state.profile.memberPreservationDigest = "hmac-sha256:" + "f".repeat(64)
      if (changed === "application") target.state.applicationId = OWNER_ID
      if (changed === "guild") target.state.guildId = OWNER_ID
      if (changed === "policy") target.state.policyEnabled = false
      if (changed === "bytes") await writeFile(file.path, "private-invalid-image")
      if (changed === "mode") await chmod(file.path, 0o600)
    }
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) => result(error).status === "failed")
    assert.equal(target.writes.length, 0)
    assert.equal(target.operationStore.receipt?.resourceId, BOT_ID)
    assert.equal(target.operationStore.receipt?.status, "failed")
  }
})

test("guild bot profile accepts only its immutable exact pending proof and spends used keys", async () => {
  for (const field of ["activityId", "guildId", "operationKeyHash", "planDigest", "resourceId", "timestamp", "kind", "status", "verification", "error", "schemaVersion"] as const) {
    const target = fixture()
    const input = request()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    target.state.pendingEffect = () => { Object.assign(target.operationStore.receipt!, { [field]: field === "schemaVersion" ? 2 : "foreign-pending" }) }
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) => result(error).status === "failed")
    assert.equal(target.writes.length, 0)
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), GuildBotProfileOperationConflictError)
  }
})

test("guild bot profile response and independent GET must each match hash metadata and preservation", async () => {
  for (const response of [true, false]) {
    for (const changed of ["guild", "bot", "avatar", "unselected", "preservation", "missing-hash"] as const) {
      const target = fixture()
      const observed = structuredClone(target.state.profile)
      observed.avatarHash = null
      if (changed === "guild") observed.guildId = OWNER_ID
      if (changed === "bot") observed.botId = OWNER_ID
      if (changed === "avatar") observed.avatarHash = NEXT_AVATAR_HASH
      if (changed === "unselected") observed.bannerHash = NEXT_BANNER_HASH
      if (changed === "preservation") observed.memberPreservationDigest = "hmac-sha256:" + "f".repeat(64)
      if (changed === "missing-hash") delete (observed as Partial<DiscordGuildBotProfile>).avatarHash
      if (response) target.state.responseOverride = observed
      else target.state.readbackOverride = observed
      const input = request()
      const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
      await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) => result(error).status === "uncertain")
      assert.equal(target.writes.length, 1)
      assert.equal(target.operationStore.receipt?.resourceId, BOT_ID)
    }
  }
})

test("guild bot profile handles explicit refusals, ambiguity, cancellation and audit failures without retry", async () => {
  for (const status of [403, 408, 429, 503]) {
    const target = fixture()
    target.state.writeFailure = new DiscordApiError({ message: "private-failure-body", method: "PATCH", route: "/guilds/{guild.id}/members/@me", status })
    const input = request()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) => result(error).status === (status === 403 ? "failed" : "uncertain"))
    assert.equal(target.writes.length, 1)
  }
  const canceled = fixture()
  const controller = new AbortController()
  const input = request()
  const plan = await canceled.service.plan(APPLICATION_ID, BOT_ID, input)
  canceled.state.pendingEffect = () => controller.abort()
  await assert.rejects(() => canceled.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest, { signal: controller.signal }), (error: unknown) => result(error).status === "failed")
  assert.equal(canceled.writes.length, 0)
  const audit = fixture()
  const auditPlan = await audit.service.plan(APPLICATION_ID, BOT_ID, input)
  audit.state.activityFailure = true
  await assert.rejects(() => audit.service.execute(APPLICATION_ID, BOT_ID, input, auditPlan.digest), (error: unknown) => result(error).status === "blocked-audit-failed")
  assert.equal(audit.writes.length, 0)
})

test("guild bot profile readback refusal after acknowledged PATCH stays uncertain", async () => {
  const target = fixture()
  target.state.readbackFailure = new DiscordApiError({ message: "private-readback-denial", method: "GET", route: "/guilds/{guild.id}/members/{user.id}", status: 403 })
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) => result(error).status === "uncertain")
  assert.equal(target.writes.length, 1)
  assert.equal(target.operationStore.receipt?.status, "uncertain")
})

test("guild bot profile diagnostics reject caller-authored error category values", async () => {
  const target = fixture()
  const { GuildBotProfileEvidenceError } = await import("../src/errors.js")
  target.state.writeFailure = new GuildBotProfileEvidenceError("private-reason-marker" as never)
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest))
  assert.doesNotMatch(JSON.stringify([target.activities, target.operationStore.receipt]), /private-reason-marker/u)
})

test("guild bot profile stale keyed intent refuses before reservation", async () => {
  const target = fixture()
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, request({ auditReason: "Changed exact review reason" }), plan.digest), GuildBotProfilePlanChangedError)
  target.state.profile.avatarHash = NEXT_AVATAR_HASH
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), GuildBotProfilePlanChangedError)
  assert.equal(target.writes.length, 0)
  assert.equal(target.operationStore.receipt, undefined)
})

test("guild bot profile optional client methods fail fixed unavailable without another client", async () => {
  const missingRead = fixture()
  delete missingRead.client.getGuildBotProfile
  await assert.rejects(() => missingRead.service.get(APPLICATION_ID, BOT_ID, GUILD_ID), (error: unknown) => !!error && typeof error === "object" && "reasonCode" in error && error.reasonCode === "unavailable")
  assert.equal(missingRead.events.length, 0)
  const missingWrite = fixture()
  delete missingWrite.client.modifyCurrentGuildBotProfile
  assert.equal((await missingWrite.service.get(APPLICATION_ID, BOT_ID, GUILD_ID)).status, "ok")
  await assert.rejects(() => missingWrite.service.plan(APPLICATION_ID, BOT_ID, request()), (error: unknown) => !!error && typeof error === "object" && "reasonCode" in error && error.reasonCode === "unavailable")
  assert.equal(missingWrite.writes.length, 0)
})

test("guild bot profile final ownership is rechecked after fresh identity evidence", async () => {
  const target = fixture()
  const original = target.client.getGuildBotProfile!.bind(target.client)
  let reads = 0
  target.client.getGuildBotProfile = async (...args) => {
    reads += 1
    if (reads === 3) target.operationStore.receipt!.activityId = "changed-during-final-read"
    return original(...args)
  }
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) => result(error).status === "failed")
  assert.equal(target.writes.length, 0)
})

test("guild bot profile verified mutation with completion-record failures remains uncertain", async () => {
  for (const failure of ["receipt", "activity"] as const) {
    const target = fixture()
    const input = request()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    if (failure === "receipt") target.operationStore.finishFailure = new Error("private-receipt-error")
    else target.state.pendingEffect = () => { target.state.activityFailure = true }
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) => result(error).status === "uncertain")
    assert.equal(target.writes.length, 1)
    assert.equal(target.operationStore.receipt?.resourceId, BOT_ID)
    assert.equal(target.operationStore.receipt?.status, "pending")
    assert.doesNotMatch(JSON.stringify(target.activities), /private-receipt-error/u)
  }
})

test("guild bot profile concurrent self-target operation stops after uncertain mutation", async () => {
  const target = fixture()
  let started: (() => void) | undefined
  let release: (() => void) | undefined
  const didStart = new Promise<void>((resolve) => { started = resolve })
  const canFinish = new Promise<void>((resolve) => { release = resolve })
  let calls = 0
  target.client.modifyCurrentGuildBotProfile = async () => {
    calls += 1
    started?.()
    await canFinish
    throw new Error("private-uncertain-outcome")
  }
  const first = request()
  const second = request({ operationKey: OPERATION_KEY + "-second" })
  const firstPlan = await target.service.plan(APPLICATION_ID, BOT_ID, first)
  const secondPlan = await target.service.plan(APPLICATION_ID, BOT_ID, second)
  const firstOutcome = target.service.execute(APPLICATION_ID, BOT_ID, first, firstPlan.digest).catch((error: unknown) => error)
  await didStart
  const secondOutcome = target.service.execute(APPLICATION_ID, BOT_ID, second, secondPlan.digest).catch((error: unknown) => error)
  await new Promise<void>((resolve) => setImmediate(resolve))
  release?.()
  const [firstError, secondError] = await Promise.all([firstOutcome, secondOutcome])
  assert.equal(result(firstError).status, "uncertain")
  assert.equal(result(secondError).status, "blocked-prior-uncertain")
  assert.equal(calls, 1)
})

test("guild bot profile image custody rejects roots, links and invalid files with bounded evidence", async (t) => {
  for (const invalid of ["roots", "outside", "symlink", "hardlink", "format"] as const) {
    const file = await image(t)
    const target = fixture({ roots: invalid === "roots" ? [] : invalid === "outside" ? [join(file.root, "outside")] : [file.root] })
    let path = file.path
    if (invalid === "symlink") { path = join(file.root, "private-link.png"); await symlink(file.path, path) }
    if (invalid === "hardlink") { path = join(file.root, "private-hardlink.png"); await link(file.path, path) }
    if (invalid === "format") await writeFile(path, "private-invalid-image-content")
    await assert.rejects(
      () => target.service.plan(APPLICATION_ID, BOT_ID, request({ avatar: { action: "set", filePath: path } })),
      (error: unknown) => error instanceof Error && error.cause === undefined && !error.message.includes(file.root) && !error.message.includes("private-"),
    )
    assert.equal(target.writes.length, 0)
  }
})

test("guild bot profile image set can preserve its existing presentation hash", async (t) => {
  const file = await image(t)
  const target = fixture({ roots: [file.root] })
  let mutations = 0
  target.client.modifyCurrentGuildBotProfile = async (_guildId, _botId, input) => {
    assert.equal(input.avatar?.kind, "image")
    mutations += 1
    return structuredClone(target.state.profile)
  }
  const input = request({ avatar: { action: "set", filePath: file.path } })
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  assert.equal(plan.writeRequired, true)
  assert.equal((await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)).status, "completed")
  assert.equal(mutations, 1)
})

test("guild bot profile image metadata distinguishes static and animated set results", async (t) => {
  const file = await image(t)
  const gif = Buffer.alloc(28)
  gif.write("GIF89a", 0, "ascii")
  gif.writeUInt16LE(1, 6)
  gif.writeUInt16LE(1, 8)
  gif[13] = 0x2C
  gif.writeUInt16LE(1, 18)
  gif.writeUInt16LE(1, 20)
  gif[23] = 2
  gif[24] = 1
  gif[27] = 0x3B
  await writeFile(file.path, Buffer.concat([gif.subarray(0, 27), gif.subarray(13, 27), gif.subarray(27)]))
  const target = fixture({ roots: [file.root] })
  target.client.modifyCurrentGuildBotProfile = async (_guildId, _botId, input) => {
    assert.equal(input.avatar?.kind, "image")
    if (input.avatar?.kind === "image") assert.equal(input.avatar.format, "gif")
    target.state.profile.avatarHash = "a_" + NEXT_AVATAR_HASH
    return structuredClone(target.state.profile)
  }
  const input = request({ avatar: { action: "set", filePath: file.path } })
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  assert.equal(plan.desired.avatar.animated, true)
  const outcome = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
  assert.equal(outcome.observed.avatar.animated, true)
  const incompatible = fixture({ roots: [file.root] })
  const incompatiblePlan = await incompatible.service.plan(APPLICATION_ID, BOT_ID, input)
  await assert.rejects(() => incompatible.service.execute(APPLICATION_ID, BOT_ID, input, incompatiblePlan.digest), (error: unknown) => result(error).status === "uncertain")
})
