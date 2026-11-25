import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { JsonlActivityLog } from "../src/activity-log.js"
import { GuildRichEmbedMessageService, normalizeGuildRichEmbedMessageRequest, type GuildRuntimeEmbedCreateRequest, type GuildRichEmbedMessageServiceClient } from "../src/guild-rich-embed-message-service.js"
import { EmbedMessageExecutionError, EmbedMessageOperationConflictError, DiscordApiError, WriteCoordinationQuarantinedError } from "../src/errors.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { InteractionLimiter } from "../src/interaction-limiter.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ScopePolicy } from "../src/policy.js"
import type { DiscordMessage } from "../src/types.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001", BOT = "900000000000000002", GUILD = "100000000000000001"
const CHANNEL = "400000000000000001", MESSAGE = "500000000000000001", REPLY = "500000000000000002", USER = "600000000000000001"
const TIME = "2026-11-24T01:00:00.123Z", LITERAL = "2025-03-02T00:00:00.123Z"
const imageUrl = "https://media.example.test/private"
function request() {
  return { action: "create", embedFormat: "timed-rich", channelId: CHANNEL, operationKey: "private-runtime-key", content: "private caption",
    embeds: [{ timestampMode: "execution-now" }, { title: "literal", timestamp: "2025-03-02T01:00:00.123999+01:00" },
      { title: "untimed" }, { footerText: "private footer", footerIconUrl: imageUrl, timestampMode: "execution-now" }] } as const satisfies GuildRuntimeEmbedCreateRequest
}
function message(): DiscordMessage {
  return { id: MESSAGE, guild_id: GUILD, channel_id: CHANNEL, type: 0, flags: 0, author: { id: BOT, bot: true, username: "bot" }, content: "old private caption",
    timestamp: TIME, edited_timestamp: null, tts: false, pinned: false, embeds: [], attachments: [], components: [], mentions: [], mention_roles: [], mention_everyone: false }
}
async function setup(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), "guild-runtime-test-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = join(root, "operations"), operations = new FileOperationStore(directory)
  const activity = new JsonlActivityLog(join(root, "activity.jsonl")), events: string[] = []
  const config = loadFixtureConfig({ token: "unused-synthetic-credential", identity: { applicationId: APP, botId: BOT },
    readScope: { guildIds: [GUILD], channelIds: [CHANNEL] }, capabilities: { embedMessages: true },
    scopes: { embedMessageChannelIds: [CHANNEL], mentionUserIds: [USER], embedMessageOrigins: ["https://media.example.test"] }, notifications: { userMentions: "allowlist" } })
  const state = { message: message(), replyAuthor: USER, app: APP, permissions: P.VIEW_CHANNEL | P.SEND_MESSAGES | P.READ_MESSAGE_HISTORY | P.EMBED_LINKS,
    clock: () => new Date(TIME), writes: 0, response: (value: DiscordMessage) => value, readback: (value: DiscordMessage) => value }
  const client: GuildRichEmbedMessageServiceClient = {
    async getCurrentApplication() { return { id: state.app, name: "synthetic", description: "", bot: { id: BOT, bot: true, username: "bot" }, flags: 1 << 18 } },
    async getCurrentUser() { return { id: BOT, bot: true, username: "bot" } },
    async getChannel() { return { id: CHANNEL, guild_id: GUILD, type: 0, permission_overwrites: [] } },
    async getGuild() { return { id: GUILD, name: "synthetic", owner_id: USER } },
    async getGuildMember() { return { user: { id: BOT, bot: true, username: "bot" }, roles: [] } },
    async getGuildRoles() { return [{ id: GUILD, name: "@everyone", permissions: state.permissions.toString(), position: 0, managed: false }] },
    async getThreadMember() { throw Error("unexpected thread") },
    async getGuildRichEmbedMessage(_channel, id) {
      if (id === REPLY) return { ...message(), id: REPLY, author: { id: state.replyAuthor, bot: false, username: "member" } }
      return state.readback(structuredClone(state.message))
    },
    async createGuildRichEmbedMessage(_channel, input) {
      events.push("post"); state.writes++
      const users = "users" in input.allowedMentions ? input.allowedMentions.users : []
      const mentions = [...new Set([...users, ...(input.allowedMentions.replied_user ? [state.replyAuthor] : [])])].map(id => ({ id, username: "member" }))
      state.message = { ...message(), embeds: [...input.embeds], content: input.content ?? "", mentions, nonce: input.nonce,
        flags: input.delivery === "silent" ? 4096 : 0, ...(input.reply ? { type: 19, message_reference: { channel_id: CHANNEL, guild_id: GUILD, message_id: input.reply.messageId, type: 0 } } : {}) }
      return state.response(structuredClone(state.message))
    },
    async editGuildRichEmbedMessage(_channel, _id, input) {
      events.push("patch"); state.writes++
      state.message = { ...state.message, content: input.content, embeds: [...input.embeds], edited_timestamp: TIME }
      return state.response(structuredClone(state.message))
    },
  }
  const options = { activityStore: activity, operationStore: operations, client, policy: new ScopePolicy(config), limiter: new InteractionLimiter({ maxWritesPerMinute: 100, minWriteIntervalMs: 0 }),
    identity: { applicationId: APP, botId: BOT }, verificationKey: new Uint8Array(32).fill(5), planKey: new Uint8Array(32).fill(4),
    clock: () => { events.push("clock"); return state.clock() }, randomId: () => "fixed-activity",
    writeCoordinator: { async run<T>(_intent: unknown, callback: () => Promise<T>) { events.push("coordinate"); return callback() } } }
  return { root, directory, operations, activity, client, config, options, events, state, service: new GuildRichEmbedMessageService(options) }
}
async function durableText(dir: string): Promise<string> {
  const text: string[] = []
  for (const row of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, row.name)
    text.push(row.isDirectory() ? await durableText(path) : await readFile(path, "utf8"))
  }
  return text.join("\n")
}

if (process.argv[2] === "--verify-runtime-restart") {
  test("fresh process authenticates durable completed effect using only read operations", async t => {
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
    const { directory, observation } = JSON.parse(Buffer.concat(chunks).toString()) as { directory: string; observation: DiscordMessage }
    const h = await setup(t)
    h.state.message = observation
    let forbiddenCalls = 0
    const forbidden = (): never => { forbiddenCalls++; throw Error("Unexpected restart side effect") }
    const store = new FileOperationStore(directory)
    store.reserve = forbidden; store.finish = forbidden
    h.activity.append = forbidden
    h.client.createGuildRichEmbedMessage = forbidden; h.client.editGuildRichEmbedMessage = forbidden
    h.options.limiter.reserve = forbidden
    const service = new GuildRichEmbedMessageService({ ...h.options, operationStore: store,
      writeCoordinator: {run: forbidden}, clock: forbidden, randomId: forbidden, planKey: new Uint8Array(32).fill(77) })
    const req = request()
    assert.equal((await service.verify(APP, BOT, req)).status, "verified")
    for (const row of observation.embeds! as Record<string, unknown>[]) if (row.timestamp === TIME) row.timestamp = LITERAL
    const changed = await service.verify(APP, BOT, req)
    assert.equal(changed.requestMatched, false)
    assert.equal(changed.activityId, null)
    assert.equal(forbiddenCalls, 0)
    t.diagnostic("verified read-only in PID " + process.pid)
  })
} else {
test("explicit timed-rich admits runtime-only, literal and untimed rows without selecting an instant during review", async t => {
  const h = await setup(t), req = request()
  assert.throws(() => normalizeGuildRichEmbedMessageRequest({ ...req, embedFormat: "rich" } as never))
  const plan = await h.service.plan(APP, BOT, req)
  assert.equal(plan.embedFormat, "timed-rich")
  assert.deepEqual([...plan.target.runtimeTimestampEmbedIndexes], [0, 3])
  assert.equal(plan.target.requestBytesBasis, "symbolic-content-and-embeds-excludes-runtime-timestamps")
  assert.deepEqual(plan.target.presentation.embeds.map(row => [row.timestamp, row.timestampMode]), [[null, "execution-now"], [LITERAL, undefined], [null, undefined], [null, "execution-now"]])
  assert.doesNotMatch(JSON.stringify(plan.target), /1970-01-01|2026-11-24/)
  assert.deepEqual(h.events, ["clock"])
})

test("literal rich requests retain the reviewed plan, native nonce and receipt digest", async t => {
  const h = await setup(t), literal = { ...request(), embedFormat: "rich" as const, embeds: [{ timestamp: TIME }] }
  const plan = await h.service.plan(APP, BOT, literal)
  await h.service.execute(APP, BOT, literal, plan.digest)
  const receipt = await h.operations.get("embed-message", operationKeyHash(literal.operationKey))
  assert.ok(receipt?.kind === "embed-message")
  assert.deepEqual([plan.digest, h.state.message.nonce, receipt.requestDigest], [
    "hmac-sha256:9fb2b46c4b3ce2856358b1751539f4f61001bd81545353d7abdcd8f78744f510", "zH-jS0cToC8sZ1OmWljVpPYf2",
    "hmac-sha256:5856c894b65b0ed8f3a778562e15edca9ecfe7325eee6b415d24ad06687e37b0"])
})

test("shared payload time follows coordinated absence and survives audit drift through dispatch and restart", async t => {
  const h = await setup(t), req = request(), plan = await h.service.plan(APP, BOT, req)
  const later = "2026-11-25T02:00:00.999Z", dates = [later, TIME, later, later, later]
  h.events.length = 0
  h.state.clock = () => { const value = dates.shift(); assert.ok(value); return new Date(value) }
  const get = h.operations.get.bind(h.operations), reserve = h.operations.reserve.bind(h.operations)
  h.operations.get = async (kind, key) => { const receipt = await get(kind, key); h.events.push(receipt ? receipt.status : "absent"); return receipt }
  h.operations.reserve = async receipt => { h.events.push("reserve"); assert.equal(receipt.timestamp, later); return reserve(receipt) }
  assert.equal((await h.service.execute(APP, BOT, req, plan.digest)).status, "completed")
  assert.deepEqual(h.events.slice(0, 7), ["absent", "clock", "coordinate", "absent", "clock", "clock", "reserve"])
  assert.equal(dates.length, 0)
  assert.deepEqual(h.state.message.embeds!.map(row => (row as { timestamp?: string }).timestamp), [TIME, LITERAL, undefined, TIME])
  const forbidden = () => { throw Error("unexpected verification write or clock") }
  const restartStore = new FileOperationStore(h.directory)
  restartStore.reserve = forbidden; restartStore.finish = forbidden
  const service = new GuildRichEmbedMessageService({ ...h.options, clock: forbidden, operationStore: restartStore, planKey: new Uint8Array(32).fill(90),
    writeCoordinator: { run: forbidden }, limiter: { reserve: forbidden } as unknown as InteractionLimiter })
  assert.equal((await service.verify(APP, BOT, req)).status, "verified")
  assert.equal(h.state.writes, 1)
  const text = await durableText(h.root)
  for (const secret of ["private footer", imageUrl, "private caption", req.operationKey, "execution-now", TIME, LITERAL]) assert.ok(!text.includes(secret))
})
test("silent reply audience, exact author, nonce and caption are checked across restart", async t => {
  const h = await setup(t), req = { ...request(), action: "create", delivery: "silent", replyToMessageId: REPLY, notifyReplyAuthor: true, notifyUserIds: [USER], content: `<@${USER}>` } as const
  const p = await h.service.plan(APP, BOT, req)
  assert.equal((await h.service.execute(APP, BOT, req, p.digest)).status, "completed")
  assert.equal(h.state.message.flags, 4096)
  assert.equal(h.state.message.message_reference?.message_id, REPLY)
  assert.equal((await h.service.verify(APP, BOT, req)).status, "verified")
  h.state.replyAuthor = BOT
  assertNeutral(await h.service.verify(APP, BOT, req))
})
test("timed edits always write once and preserve, replace or clear the caption", async t => {
  for (const caption of [undefined, "replacement", ""]) {
    const h = await setup(t)
    h.state.message.embeds = [{ timestamp: TIME }]
    const req = { embedFormat: "timed-rich", action: "edit", messageId: MESSAGE, channelId: CHANNEL, operationKey: "private-runtime-edit",
      embeds: [{ timestampMode: "execution-now" }], ...(caption !== undefined ? { content: caption } : {}) } as const
    const p = await h.service.plan(APP, BOT, req)
    assert.equal(p.writeRequired, true)
    assert.equal((await h.service.execute(APP, BOT, req, p.digest)).status, "completed")
    assert.equal(h.state.message.content, caption ?? "old private caption")
    assert.equal((await h.service.verify(APP, BOT, req)).status, "verified")
    h.state.message.content = "foreign caption"
    assertNeutral(await h.service.verify(APP, BOT, req))
    assert.equal(h.state.writes, 1)
  }
})
function assertNeutral(result: Awaited<ReturnType<GuildRichEmbedMessageService["verify"]>>) {
  assert.equal(result.requestMatched, false)
  assert.equal(result.readbackMatched, false)
  for (const key of ["activityId", "guildId", "messageId", "planDigest", "receiptStatus", "timestamp", "url"] as const) assert.equal(result[key], null, key)
}
test("observed candidate alone cannot prove a completed request with timestamp, field, scope or receipt drift", async t => {
  const h = await setup(t), req = request(), plan = await h.service.plan(APP, BOT, req)
  assertNeutral(await h.service.verify(APP, BOT, req))
  await h.service.execute(APP, BOT, req, plan.digest)
  const original = structuredClone(h.state.message)
  for (const change of [
    (rows: Record<string, unknown>[]) => { rows[0]!.timestamp = "2026-11-24T01:00:00.123999Z" },
    (rows: Record<string, unknown>[]) => { rows[1]!.timestamp = "2025-03-02T00:00:00.123999Z" },
    (rows: Record<string, unknown>[]) => { rows[2]!.timestamp = TIME },
    (rows: Record<string, unknown>[]) => { delete rows[3]!.timestamp },
    (rows: Record<string, unknown>[]) => { rows[0]!.timestamp = rows[3]!.timestamp = LITERAL },
    (rows: Record<string, unknown>[]) => { rows[2]!.title = "different" },
  ]) {
    h.state.message = structuredClone(original)
    change(h.state.message.embeds! as Record<string, unknown>[])
    assertNeutral(await h.service.verify(APP, BOT, req))
  }
  h.state.message = original
  h.state.permissions = 0n
  assertNeutral(await h.service.verify(APP, BOT, req))
  h.state.permissions = P.VIEW_CHANNEL | P.READ_MESSAGE_HISTORY
  const originalGet = h.operations.get.bind(h.operations)
  for (const status of ["pending", "failed", "uncertain"] as const) {
    h.operations.get = async (kind, key) => ({ ...(await originalGet(kind, key))!, status })
    assertNeutral(await h.service.verify(APP, BOT, req))
  }
  h.operations.get = originalGet
  const foreign = new GuildRichEmbedMessageService({ ...h.options, verificationKey: new Uint8Array(32).fill(9) })
  assertNeutral(await foreign.verify(APP, BOT, req))
  assert.equal(h.state.writes, 1)
})

test("every runtime/literal/absent timestamp requires exact proof in both mutation ack and independent GET", async t => {
  for (const action of ["create", "edit"] as const) for (const phase of ["response", "readback"] as const) for (const index of [0, 1, 2, 3]) {
    const h = await setup(t)
    const common = request(), req = action === "create" ? common : { ...common, action, messageId: MESSAGE } as const
    const p = await h.service.plan(APP, BOT, req)
    h.state[phase] = raw => {
      if (!h.state.writes) return raw
      const rows = raw.embeds as Record<string, unknown>[]
      if (index === 3) delete rows[index]!.timestamp
      else rows[index]!.timestamp = index === 2 ? TIME : (index === 0 ? TIME : LITERAL).replace(".123Z", ".123999Z")
      return raw
    }
    await assert.rejects(h.service.execute(APP, BOT, req, p.digest), (error: unknown) => {
      assert.ok(error instanceof EmbedMessageExecutionError)
      const result = error.result as {status: string; responseMatched: boolean | null}
      assert.equal(result.status, "uncertain")
      assert.equal(result.responseMatched, phase === "response" ? null : true)
      return true
    })
    assert.equal(h.state.writes, 1)
    assertNeutral(await h.service.verify(APP, BOT, req))
  }
})
test("permission, identity, recipient, origin, original edit and reply drift during pending audit each prevent dispatch", async t => {
  for (const variant of ["permission", "identity", "recipient", "origin", "edit", "reply"]) {
    const h = await setup(t), create = { ...request(), content: `<@${USER}>`, notifyUserIds: [USER] }
    const req = variant === "edit" ? { ...create, action: "edit", messageId: MESSAGE } as const : { ...create, replyToMessageId: REPLY }
    const p = await h.service.plan(APP, BOT, req), append = h.activity.append.bind(h.activity)
    h.activity.append = async entry => {
      await append(entry)
      if (entry.status !== "pending") return
      switch (variant) {
        case "permission": h.state.permissions = 0n; break
        case "identity": h.state.app = USER; break
        case "recipient": (h.config.mentionUserIds as Set<string>).clear(); break
        case "origin": (h.config.embedMessageOrigins as Set<string>).clear(); break
        case "edit": h.state.message.content += "changed"; break
        case "reply": h.state.replyAuthor = BOT; break
      }
    }
    await assert.rejects(h.service.execute(APP, BOT, req, p.digest), EmbedMessageExecutionError)
    assert.equal(h.state.writes, 0)
    assert.equal((await h.operations.get("embed-message", operationKeyHash(req.operationKey)))?.status, "failed")
  }
})
test("lost pending evidence remains sticky before dispatch and after provider readback", async t => {
  for (const phase of ["before", "after", "terminal-clock"]) {
    const h = await setup(t), req = request(), p = await h.service.plan(APP, BOT, req)
    const get = h.operations.get.bind(h.operations)
    let displaced = false, pendingReads = 0
    h.state.clock = () => { if (phase === "terminal-clock" && h.state.writes) displaced = true; return new Date(TIME) }
    h.operations.get = async (kind, key) => {
      const row = await get(kind, key)
      if (row?.status === "pending") {
        pendingReads++
        if (displaced || (phase === "before" && pendingReads === 2) || (phase === "after" && h.state.writes && !displaced)) {
          displaced = phase === "terminal-clock"
          return { ...row, timestamp: LITERAL }
        }
      }
      return row
    }
    await assert.rejects(h.service.execute(APP, BOT, req, p.digest), (error: unknown) => {
      assert.ok(error instanceof EmbedMessageExecutionError)
      assert.equal((error.result as { status: string }).status, "uncertain")
      return true
    })
    assert.equal(h.state.writes, phase === "before" ? 0 : 1)
    assert.equal((await get("embed-message", operationKeyHash(req.operationKey)))?.status, "pending")
    assert.doesNotMatch(await durableText(h.root), /"status":"completed"|"status":"failed"/)
  }
})
test("concrete native wire accounts for caption, timestamp and all reply controls before reservation", async t => {
  const h = await setup(t), req = request()
  const media = "https://media.example.test/" + "x".repeat(1540)
  const urlRows = Array.from({length: 10}, () => ({titleUrl: media, imageUrl: media, thumbnailUrl: media, footerText: "F", footerIconUrl: media, timestampMode: "execution-now" as const}))
  const wire = { allowed_mentions: { parse: [], replied_user: false }, content: "", embeds: urlRows.map(() => ({
    url: media, image: {url: media}, thumbnail: {url: media}, footer: {text: "F", icon_url: media}, timestamp: TIME })),
    flags: 4096, enforce_nonce: true, nonce: "x".repeat(25), tts: false,
    message_reference: { channel_id: CHANNEL, fail_if_not_exists: true, guild_id: GUILD, message_id: REPLY, type: 0 } }
  const room = 65536 - Buffer.byteLength(JSON.stringify(wire))
  assert.ok(room > 0 && room < 2000, String(room))
  const overflow = { ...req, embeds: urlRows, content: "x".repeat(room + 1), delivery: "silent", replyToMessageId: REPLY } as const
  const p = await h.service.plan(APP, BOT, overflow)
  assert.ok(p.target.requestBytes < 65536)
  await assert.rejects(h.service.execute(APP, BOT, overflow, p.digest))
  assert.equal(await h.operations.get("embed-message", operationKeyHash(req.operationKey)), undefined)
  assert.equal(h.state.writes, 0)
  const atLimit = { ...overflow, content: "x".repeat(room) }, fit = await h.service.plan(APP, BOT, atLimit)
  assert.equal((await h.service.execute(APP, BOT, atLimit, fit.digest)).status, "completed")
})
test("the embed-message family spends the key across literal and timed formats and quarantines uncertain channel writes", async t => {
  const h = await setup(t), runtime = { ...request(), embeds: [{timestampMode: "execution-now" as const}] }
  const literal = { ...runtime, embedFormat: "rich", embeds: [{timestamp: TIME}] } as const
  const runtimePlan = await h.service.plan(APP, BOT, runtime), literalPlan = await h.service.plan(APP, BOT, literal)
  assert.notEqual(runtimePlan.digest, literalPlan.digest)
  await assert.rejects(h.service.execute(APP, BOT, runtime, literalPlan.digest))
  await h.service.execute(APP, BOT, literal, literalPlan.digest)
  assertNeutral(await h.service.verify(APP, BOT, runtime))
  await assert.rejects(h.service.execute(APP, BOT, runtime, runtimePlan.digest), EmbedMessageOperationConflictError)
  const other = await setup(t), coordinator = new FileWriteCoordinator(join(other.root, "coordination"), other.operations)
  const service = new GuildRichEmbedMessageService({ ...other.options, writeCoordinator: coordinator })
  const plan = await service.plan(APP, BOT, runtime)
  other.state.readback = value => ({ ...value, flags: 4096 })
  await assert.rejects(service.execute(APP, BOT, runtime, plan.digest), WriteCoordinationQuarantinedError)
  assert.notEqual(h.state.message.nonce, other.state.message.nonce)
  const spent = await other.operations.get("embed-message", operationKeyHash(runtime.operationKey))
  const completed = await h.operations.get("embed-message", operationKeyHash(literal.operationKey))
  assert.ok(spent?.kind === "embed-message" && completed?.kind === "embed-message")
  assert.notEqual(spent.requestDigest, completed.requestDigest)
  await assert.rejects(service.plan(APP, BOT, literal), EmbedMessageOperationConflictError)
  const next = { ...literal, operationKey: "second-private-key" }
  await assert.rejects(service.execute(APP, BOT, next, (await service.plan(APP, BOT, next)).digest), WriteCoordinationQuarantinedError)
  assert.equal(other.state.writes, 1)
})
test("preparation failure, rate refusal and a conflicting reservation cannot dispatch or disclose rejected data", async t => {
  for (const phase of ["invalid-date", "rate", "coordinated-conflict", "reserve", "foreign-reserve"]) {
    const h = await setup(t), req = request(), plan = await h.service.plan(APP, BOT, req)
    let clockCalls = 0, callbacks = 0
    h.state.clock = () => {
      clockCalls++
      if (phase === "invalid-date" && clockCalls === 2) return Object.defineProperty(new Date(TIME), "toISOString", {get() {callbacks++; throw Error("PRIVATE_DATE")}})
      return new Date(TIME)
    }
    const get = h.operations.get.bind(h.operations)
    if (phase === "rate") h.options.limiter.reserve = () => { throw Error(imageUrl) }
    if (phase === "reserve") h.operations.reserve = async () => { throw Error("PRIVATE_DIRECTORY") }
    if (phase === "foreign-reserve") h.operations.reserve = async receipt => ({created: true, receipt: {...receipt, activityId: "foreign"}})
    if (phase === "coordinated-conflict") {
      let reads = 0
      h.operations.get = async (kind, key) => ++reads === 2 ? {} as never : get(kind, key)
    }
    await assert.rejects(h.service.execute(APP, BOT, req, plan.digest), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.cause, undefined)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-runtime-key|PRIVATE_|https:/)
      return true
    })
    assert.equal(clockCalls, ["rate", "coordinated-conflict"].includes(phase) ? 1 : phase === "invalid-date" ? 2 : 3)
    assert.equal(callbacks, 0)
    assert.equal(h.state.writes, 0)
    assert.equal(await get("embed-message", operationKeyHash(req.operationKey)), undefined)
  }
})
test("global Date replacement, accessor options and proxy callbacks never execute untrusted callbacks", async t => {
  const h = await setup(t), req = request(), plan = await h.service.plan(APP, BOT, req)
  let callbacks = 0
  function poison(): never { callbacks++; throw Error("PRIVATE_CALLBACK") }
  assert.throws(() => new GuildRichEmbedMessageService({ ...h.options, clock: new Proxy(h.options.clock, {apply: poison}) }))
  assert.throws(() => h.service.plan(APP, BOT, req, Object.defineProperty({}, "signal", {get: poison})))
  const original = Object.getOwnPropertyDescriptor(globalThis, "Date")!
  const run = h.options.writeCoordinator.run.bind(h.options.writeCoordinator)
  h.options.writeCoordinator.run = async (intent, callback) => run(intent, async () => {
    Object.defineProperty(globalThis, "Date", {get: poison, configurable: true})
    try { return await callback() } finally { Object.defineProperty(globalThis, "Date", original) }
  })
  await assert.rejects(h.service.execute(APP, BOT, req, plan.digest))
  assert.equal(callbacks, 0)
  assert.equal(h.state.writes, 0)
})
test("definite provider rejection, failed journal settlement and failed terminal activity preserve distinct outcomes", async t => {
  for (const [phase, status] of [["rejection", "failed"], ["finish", "completed-operation-record-failed"], ["audit", "completed-audit-failed"]]) {
    const h = await setup(t), req = request(), plan = await h.service.plan(APP, BOT, req)
    if (phase === "rejection") h.client.createGuildRichEmbedMessage = async () => {
      h.state.writes++
      throw new DiscordApiError({status: 403, method: "POST", route: "/PRIVATE", message: "PRIVATE_RESPONSE"})
    }
    if (phase === "finish") h.operations.finish = async () => { throw Error(imageUrl) }
    if (phase === "audit") {
      const append = h.activity.append.bind(h.activity)
      h.activity.append = async entry => { if (entry.status === "completed") throw Error(req.operationKey); await append(entry) }
    }
    await assert.rejects(h.service.execute(APP, BOT, req, plan.digest), (error: unknown) => {
      assert.ok(error instanceof EmbedMessageExecutionError)
      assert.equal((error.result as {status: string}).status, status)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-runtime-key|PRIVATE_RESPONSE|media.example.test/)
      return true
    })
    const receipt = await h.operations.get("embed-message", operationKeyHash(req.operationKey))
    assert.equal(receipt?.status, phase === "finish" ? "pending" : phase === "audit" ? "completed" : "failed")
    await assert.rejects(h.service.execute(APP, BOT, req, plan.digest), EmbedMessageOperationConflictError)
    assert.equal(h.state.writes, 1)
  }
})
test("foreign or malformed receipts remain neutral and cannot supply request proof", async t => {
  const h = await setup(t), req = request(), plan = await h.service.plan(APP, BOT, req)
  await h.service.execute(APP, BOT, req, plan.digest)
  const get = h.operations.get.bind(h.operations)
  const completed = await get("embed-message", operationKeyHash(req.operationKey))
  assert.ok(completed?.kind === "embed-message")
  for (const override of [{kind: "component-message"}, {operationKeyHash: operationKeyHash("other-spent-request-key")}, {guildId: USER}, {resourceId: null},
    {activityId: "private caption with spaces"}, {requestDigest: {}}, {timestamp: 0}, {verification: "drift"}, {error: "private failure"}]) {
    h.operations.get = async () => ({ ...completed, ...override }) as typeof completed
    assertNeutral(await h.service.verify(APP, BOT, req))
  }
})
test("ambient reply metadata cannot enter the frozen native body", async t => {
  const h = await setup(t), req = request(), plan = await h.service.plan(APP, BOT, req)
  let callbacks = 0
  const realClock = h.state.clock
  let calls = 0
  h.state.clock = () => {
    if (++calls === 2) Object.defineProperty(Object.prototype, "reply", {
      configurable: true, get() { callbacks++; throw Error("Unexpected inherited reply callback") },
    })
    if (calls === 3) Reflect.deleteProperty(Object.prototype, "reply")
    return realClock()
  }
  try { assert.equal((await h.service.execute(APP, BOT, req, plan.digest)).status, "completed") }
  finally { Reflect.deleteProperty(Object.prototype, "reply") }
  assert.equal(callbacks, 0)
  assert.equal(h.state.message.message_reference, undefined)
})
test("another Node process authenticates the completed effect and rejects a different shared instant", async t => {
  const h = await setup(t), req = request(), plan = await h.service.plan(APP, BOT, req)
  await h.service.execute(APP, BOT, req, plan.digest)
  const name = fileURLToPath(import.meta.url)
  const child = spawnSync(process.execPath, [...(name.endsWith(".ts") ? ["--import", "tsx"] : []), name, "--verify-runtime-restart"], {
    input: JSON.stringify({ directory: h.directory, observation: h.state.message }), encoding: "utf8", timeout: 20000,
  })
  assert.equal(child.status, 0, child.stdout + child.stderr)
  assert.notEqual(process.pid, child.pid)
  assert.ok(child.stdout.includes("verified read-only in PID " + child.pid))
})
}
