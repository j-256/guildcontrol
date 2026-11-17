import assert from "node:assert/strict"
import test from "node:test"

import { VoiceDirectoryEvidenceError, VoiceDirectoryService, type VoiceDirectoryServiceOptions } from "../src/voice-directory-service.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { FINITE_VOICE_DIRECTORY_LIMITS, FiniteVoiceDirectoryError } from "../src/finite-voice-directory.js"
import { DiscordRoleEvidenceError } from "../src/role-administration-service.js"
import type { DiscordChannel, DiscordRole } from "../src/types.js"

const APP = "100000000000000001"
const BOT = "200000000000000001"
const GUILD = "300000000000000001"
const CHANNEL = "400000000000000001"
const ROLE = "500000000000000001"
const OWNER = "600000000000000001"
const USER = "700000000000000001"
const PERMISSIONS = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.CONNECT

function role(id: string, permissions = "0"): DiscordRole {
  return { id, name: id === GUILD ? "@everyone" : "private-role", permissions, position: id === GUILD ? 0 : 1,
    color: 0, flags: 0, hoist: false, managed: false, mentionable: false }
}

function fixture(type: 2 | 13 = 2) {
  const state = {
    guild: { id: GUILD, name: "private-guild", owner_id: OWNER },
    member: { user: { id: BOT, username: "private-bot", bot: true }, roles: [ROLE], pending: false },
    roles: [role(GUILD), role(ROLE, PERMISSIONS.toString())],
    channel: { id: CHANNEL, guild_id: GUILD, type, name: "private-channel", flags: 0, parent_id: null,
      permission_overwrites: [] } as DiscordChannel,
    snapshot: { guildId: GUILD, channelId: CHANNEL, baselineSequence: 2, receivedAt: "2026-11-17T00:00:00.000Z",
      source: "discord-gateway-guild-create", coverage: "finite-gateway-baseline", currentOccupancyVerified: false,
      occupants: [{ userId: USER, serverMute: null, serverDeaf: false, selfMute: true, selfDeaf: null, suppressed: false }] },
    reads: 0, collections: 0, policyCalls: 0,
    mutate: undefined as (() => void) | undefined,
    readError: undefined as unknown,
    collectError: undefined as unknown,
    denyPolicy: false,
  }
  const signals: Array<AbortSignal | undefined> = []
  const policyError = new Error("private-policy-error")
  const options: VoiceDirectoryServiceOptions = {
    client: {
      async getGuild(_id, options) { state.reads += 1; signals.push(options?.signal); if (state.readError) throw state.readError; return structuredClone(state.guild) },
      async getGuildMember() { return structuredClone(state.member) },
      async getGuildRoles() { return structuredClone(state.roles) },
      async getChannel() { return structuredClone(state.channel) },
    },
    policy: { assertVoiceDirectoryAllowed(guild, channel) {
      assert.equal(guild, GUILD); assert.equal(channel, CHANNEL); state.policyCalls += 1
      if (state.denyPolicy) throw policyError
    } },
    collector: { async collect(input) {
      state.collections += 1
      assert.deepEqual(input, { applicationId: APP, botId: BOT, guildId: GUILD, channelId: CHANNEL,
        channelType: type, parentId: state.channel.parent_id, ...(input.signal ? { signal: input.signal } : {}) })
      signals.push(input.signal)
      if (state.collectError) throw state.collectError
      const snapshot = structuredClone(state.snapshot)
      state.mutate?.()
      return snapshot as Awaited<ReturnType<VoiceDirectoryServiceOptions["collector"]["collect"]>>
    } },
  }
  const service = new VoiceDirectoryService(options)
  return { state, service, signals, policyError, list: (options = {}) => service.list(APP, BOT, GUILD, CHANNEL, options) }
}

function reason(code: string) {
  return (error: unknown) => error instanceof VoiceDirectoryEvidenceError && error.reasonCode === code && error.cause === undefined
}

test("voice and Stage return only a bounded baseline after matching authority observations", async () => {
  for (const type of [2, 13] as const) {
    const f = fixture(type)
    const signal = new AbortController().signal
    const result = await f.list({ signal })
    assert.equal(result.channelType, type)
    assert.equal(result.currentOccupancyVerified, false)
    assert.equal(result.coverage, "finite-gateway-baseline")
    assert.deepEqual(result.occupants, f.state.snapshot.occupants)
    assert.equal(result.occupants[0]?.serverMute, null)
    assert.equal(f.state.reads, 2)
    assert.equal(f.state.collections, 1)
    assert.ok(f.signals.every((candidate) => candidate === signal))
    assert.ok(!JSON.stringify(result).includes("private-"))
    assert.equal(result.privacy.persistence, "none")
  }
})

test("invalid exact IDs, options, cancellation and scope spend no Gateway collection", async () => {
  const f = fixture()
  for (const id of ["0", "01", "18446744073709551616", "x"]) {
    await assert.rejects(f.service.list(APP, BOT, GUILD, id), RangeError)
  }
  await assert.rejects(f.list({ raw: true }), RangeError)
  const controller = new AbortController(); controller.abort()
  await assert.rejects(f.list({ signal: controller.signal }), { name: "AbortError" })
  f.state.denyPolicy = true
  await assert.rejects(f.list(), (error) => error === f.policyError)
  assert.equal(f.state.reads, 0)
  assert.equal(f.state.collections, 0)
})

test("missing, malformed, unknown-bit and mismatched authority fails before collection", async () => {
  const mutations: Array<(f: ReturnType<typeof fixture>) => void> = [
    (f) => { f.state.guild.owner_id = "0" },
    (f) => { f.state.guild.id = OWNER },
    (f) => { f.state.member.user.id = USER },
    (f) => { f.state.member.user.bot = false },
    (f) => { f.state.member.roles = [USER] },
    (f) => { f.state.member.roles = [ROLE, ROLE] },
    (f) => { f.state.member.pending = true },
    (f) => { f.state.roles[1]!.permissions = (1n << 63n).toString() },
    (f) => { Reflect.deleteProperty(f.state.roles[1]!, "managed") },
    (f) => { f.state.roles[1]!.name = "\ud800" },
    (f) => { f.state.roles[1]!.permissions = "01024" },
    (f) => { f.state.roles[1]!.position = Number.MAX_SAFE_INTEGER + 1 },
    (f) => { f.state.channel.guild_id = OWNER },
    (f) => { f.state.channel.type = 0 },
    (f) => { delete f.state.channel.flags },
    (f) => { f.state.channel.flags = 1 << 17 },
    (f) => { delete f.state.channel.parent_id },
    (f) => { delete f.state.channel.permission_overwrites },
    (f) => { f.state.channel.permission_overwrites = [{ id: GUILD, type: 0, allow: (1n << 63n).toString(), deny: "0" }] },
    (f) => { f.state.channel.permission_overwrites = [{ id: USER, type: 0, allow: "0", deny: "0" }] },
  ]
  for (const mutate of mutations) {
    const f = fixture(); mutate(f)
    await assert.rejects(f.list(), reason("authority-evidence"))
    assert.equal(f.state.collections, 0)
  }
})

test("both VIEW_CHANNEL and CONNECT are required including overwrite denials", async () => {
  for (const denied of [DISCORD_PERMISSIONS.VIEW_CHANNEL, DISCORD_PERMISSIONS.CONNECT]) {
    const f = fixture()
    f.state.channel.permission_overwrites = [{ id: GUILD, type: 0, allow: "0", deny: denied.toString() }]
    await assert.rejects(f.list(), reason("permission-denied"))
    assert.equal(f.state.collections, 0)
  }
})

test("guild-owner permission proof is honored with complete evidence", async () => {
  const f = fixture(); f.state.guild.owner_id = BOT; f.state.roles[1]!.permissions = "0"
  assert.equal((await f.list()).occupants.length, 1)
})

test("name churn and equivalent inventory ordering do not invalidate authority", async () => {
  const f = fixture()
  f.state.mutate = () => { f.state.roles.reverse(); f.state.roles.find(({ id }) => id === ROLE)!.name = "other-private-name"; f.state.guild.name = "other"; f.state.channel.name = "other" }
  assert.equal((await f.list()).status, "ok")
})

test("any relevant authority or topology drift discards all collected occupants", async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.state.guild.owner_id = USER },
    (f: ReturnType<typeof fixture>) => { f.state.channel.parent_id = OWNER },
    (f: ReturnType<typeof fixture>) => { f.state.roles[1]!.permissions = (PERMISSIONS | DISCORD_PERMISSIONS.SPEAK).toString() },
    (f: ReturnType<typeof fixture>) => { f.state.channel.permission_overwrites = [{ id: USER, type: 1, allow: "0", deny: "0" }] },
  ]) {
    const f = fixture(); f.state.mutate = () => mutate(f)
    await assert.rejects(f.list(), reason("authority-changed"))
    assert.equal(f.state.collections, 1)
  }
  const f = fixture(); f.state.mutate = () => { f.state.roles[1]!.permissions = "0" }
  await assert.rejects(f.list(), reason("permission-denied"))
})

test("malformed or oversized collector snapshots never expose rows or private fields", async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.state.snapshot.guildId = OWNER },
    (f: ReturnType<typeof fixture>) => { f.state.snapshot.currentOccupancyVerified = true },
    (f: ReturnType<typeof fixture>) => { f.state.snapshot.baselineSequence = -1 },
    (f: ReturnType<typeof fixture>) => { f.state.snapshot.receivedAt = "2026-02-30T00:00:00Z" },
    (f: ReturnType<typeof fixture>) => { f.state.snapshot.occupants.push(...Array.from({ length: FINITE_VOICE_DIRECTORY_LIMITS.occupants }, () => ({ ...f.state.snapshot.occupants[0]! }))) },
    (f: ReturnType<typeof fixture>) => { f.state.snapshot.occupants.push({ ...f.state.snapshot.occupants[0]! }) },
    (f: ReturnType<typeof fixture>) => { Object.assign(f.state.snapshot.occupants[0]!, { selfMute: "private-value" }) },
    (f: ReturnType<typeof fixture>) => { Object.assign(f.state.snapshot.occupants[0]!, { username: "private-profile" }) },
  ]) {
    const f = fixture(); mutate(f)
    await assert.rejects(f.list(), reason("snapshot-evidence"))
  }
})

test("API, collector, cancellation and policy errors preserve their identity", async () => {
  const f = fixture(); const failure = new Error("private-api-value"); f.state.readError = failure
  await assert.rejects(f.list(), (error) => error === failure)
  f.state.readError = undefined; f.state.collectError = failure
  await assert.rejects(f.list(), (error) => error === failure)
  f.state.collectError = undefined; f.state.mutate = () => { f.state.denyPolicy = true }
  await assert.rejects(f.list(), (error) => error === f.policyError)
})

test("known role evidence failures are replaced without retaining raw causes", async () => {
  const f = fixture()
  f.state.readError = new DiscordRoleEvidenceError("private-profile", { cause: new Error("private-name") })
  await assert.rejects(f.list(), (error) => reason("authority-evidence")(error) && !JSON.stringify(error).includes("private-"))
  assert.equal(f.state.collections, 0)
})

test("bounded collector diagnostics and cancellation remain unchanged", async () => {
  const f = fixture()
  const failure = new FiniteVoiceDirectoryError("continuity")
  f.state.collectError = failure
  await assert.rejects(f.list(), (error) => error === failure)
  const controller = new AbortController()
  f.state.collectError = undefined
  f.state.mutate = () => controller.abort()
  await assert.rejects(f.list({ signal: controller.signal }), { name: "AbortError" })
})

test("empty observations and entirely absent voice flags are not invented", async () => {
  const f = fixture()
  f.state.snapshot.occupants = []
  assert.deepEqual((await f.list()).occupants, [])
  Object.assign(f.state.snapshot, { occupants: [{ userId: USER, serverMute: null, serverDeaf: null, selfMute: null, selfDeaf: null, suppressed: null }] })
  assert.deepEqual((await f.list()).occupants, f.state.snapshot.occupants)
})
