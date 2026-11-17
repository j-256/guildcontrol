import assert from "node:assert/strict"
import test from "node:test"

import {
  BroadcastMessageEvidenceError,
  BroadcastMessageExecutionError,
  BroadcastMessageOperationConflictError,
  BroadcastMessagePlanChangedError,
  BroadcastMessageService,
  normalizeBroadcastMessageRequest,
  type BroadcastAudience,
  type BroadcastMessageRequest,
  type BroadcastMessageServiceOptions,
} from "../src/broadcast-message-service.js"
import { DiscordApiError } from "../src/errors.js"
import { CONTENT_FREE_ERROR_PATTERN } from "../src/constants.js"
import { InteractionLimiter } from "../src/interaction-limiter.js"
import type { OperationReceipt } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import type { DiscordMessage, DiscordRole } from "../src/types.js"

const APPLICATION_ID = "100000000000000001"
const BOT_ID = "200000000000000001"
const GUILD_ID = "300000000000000001"
const CHANNEL_ID = "400000000000000001"
const ROLE_ID = "500000000000000001"
const OTHER_ROLE_ID = "500000000000000002"
const MESSAGE_ID = "600000000000000001"
const OPERATION_KEY = "broadcast-reviewed-operation-0001"
const NOW = "2026-11-17T12:00:00.000Z"
const CONTENT = "Private notice for the selected audience"
const WIRE_CONTENT = `<@&${ROLE_ID}>\n${CONTENT}`
const BASIC_PERMISSIONS = DISCORD_PERMISSIONS.VIEW_CHANNEL
  | DISCORD_PERMISSIONS.SEND_MESSAGES | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY

function request(overrides: Partial<BroadcastMessageRequest> = {}): BroadcastMessageRequest {
  return {
    acknowledgeAudienceImpact: true,
    audience: { kind: "roles", roleIds: [ROLE_ID] },
    channelId: CHANNEL_ID,
    content: CONTENT,
    guildId: GUILD_ID,
    operationKey: OPERATION_KEY,
    ...overrides,
  }
}

function role(id: string, overrides: Partial<DiscordRole> = {}): DiscordRole {
  return {
    color: 0, flags: 0, hoist: false, id, managed: false, mentionable: true,
    name: id === GUILD_ID ? "@everyone" : "Private role", permissions: "0", position: id === GUILD_ID ? 0 : 1,
    ...overrides,
  }
}

function fixture(options: { mentionEveryone?: boolean; audience?: BroadcastAudience } = {}) {
  const state = {
    channel: { id: CHANNEL_ID, guild_id: GUILD_ID, name: "Private channel", type: 0, parent_id: null, permission_overwrites: [] as Array<{ id: string; type: number; allow: string; deny: string }> },
    guild: { id: GUILD_ID, name: "Private guild", owner_id: "700000000000000001" },
    bot: { user: { id: BOT_ID, bot: true, username: "private-bot" }, roles: [] as string[] },
    roles: [role(GUILD_ID, { permissions: (BASIC_PERMISSIONS | (options.mentionEveryone ? DISCORD_PERMISSIONS.MENTION_EVERYONE : 0n)).toString() }), role(ROLE_ID), role(OTHER_ROLE_ID)],
    responseOverride: {} as Record<string, unknown>,
    readbackOverride: {} as Record<string, unknown>,
    writeError: undefined as unknown,
    pendingEffect: undefined as (() => void) | undefined,
    finishFailure: false,
    auditFailure: false,
    scopeAllowed: true,
    reads: 0,
    writes: 0,
  }
  const records: unknown[] = []
  const receipts: OperationReceipt[] = []
  const events: string[] = []
  const sent: Array<{ content: string; nonce: string; audience: BroadcastAudience }> = []
  const stored = new Map<string, OperationReceipt>()
  let created: DiscordMessage
  const client: BroadcastMessageServiceOptions["client"] = {
    async getChannel() { state.reads += 1; return structuredClone(state.channel) },
    async getGuild() { return structuredClone(state.guild) },
    async getGuildMember() { return structuredClone(state.bot) },
    async getGuildRoles() { return structuredClone(state.roles) },
    async createBroadcastMessage(_channelId, input) {
      state.writes += 1
      events.push("write")
      sent.push(input)
      if (state.writeError) throw state.writeError
      const audience = options.audience ?? input.audience
      created = {
        attachments: [], author: { bot: true, id: BOT_ID, username: "private-bot" }, channel_id: CHANNEL_ID,
        components: [], content: input.content, edited_timestamp: null, embeds: [], flags: 0,
        id: MESSAGE_ID, mention_everyone: audience.kind !== "roles",
        mention_roles: audience.kind === "roles" ? [...audience.roleIds] : [], mentions: [],
        nonce: input.nonce, pinned: false, timestamp: NOW, tts: false, type: 0,
        ...state.responseOverride,
      } as DiscordMessage
      return structuredClone(created)
    },
    async getMessage(channelId, messageId) {
      assert.equal(channelId, CHANNEL_ID)
      assert.equal(messageId, MESSAGE_ID)
      events.push("readback")
      return structuredClone({ ...created, ...state.readbackOverride }) as DiscordMessage
    },
  }
  const service = new BroadcastMessageService({
    activityStore: {
      async append(entry) {
        events.push(`audit:${entry.status}`)
        if (state.auditFailure) throw new Error("private-content-audit-error")
        records.push(entry)
        if (entry.status === "pending") state.pendingEffect?.()
      },
      async list() { return { entries: [], file: "/memory/activity", skippedLines: 0 } },
    },
    client,
    clock: () => new Date(NOW),
    limiter: new InteractionLimiter({ clock: () => 1000, maxWritesPerMinute: 10, minWriteIntervalMs: 0 }),
    operationStore: {
      async get(_kind, hash) { return stored.get(hash) },
      async reserve(receipt) {
        events.push("reserve")
        const prior = stored.get(receipt.operationKeyHash)
        if (prior) return { created: false, receipt: prior }
        receipts.push(receipt)
        stored.set(receipt.operationKeyHash, receipt)
        return { created: true, receipt }
      },
      async finish(receipt) {
        if (state.finishFailure) throw new Error("private-receipt-error")
        receipts.push(receipt)
        stored.set(receipt.operationKeyHash, receipt)
      },
    },
    planKey: new Uint8Array(32).fill(7),
    policy: {
      assertBroadcastMessageAllowed(channel) {
        if (!state.scopeAllowed || channel.guild_id !== GUILD_ID) throw new Error("Broadcast scope denied")
        return GUILD_ID
      },
    },
    randomId: () => "broadcast-activity-0001",
  })
  return { service, state, sent, events, records, receipts }
}

function failureStatus(error: unknown): string {
  assert.ok(error instanceof BroadcastMessageExecutionError)
  return error.result.status
}

test("broadcast normalization preserves mention-free body and canonicalizes role audience", () => {
  const normalized = normalizeBroadcastMessageRequest(request({
    audience: { kind: "roles", roleIds: [OTHER_ROLE_ID, ROLE_ID] },
  }))
  assert.deepEqual(normalized.audience, { kind: "roles", roleIds: [ROLE_ID, OTHER_ROLE_ID] })
  assert.equal(normalized.content, CONTENT)
  assert.match(normalized.operationKeyHash, /^sha256:[a-f0-9]{64}$/)
  assert.ok(!Object.hasOwn(normalized, "operationKey"))
  for (const kind of ["everyone", "here"] as const) {
    assert.equal(normalizeBroadcastMessageRequest(request({ audience: { kind } })).audience.kind, kind)
  }
})

test("broadcast role IDs use numeric Discord order across different snowflake lengths", () => {
  const normalized = normalizeBroadcastMessageRequest(request({ audience: { kind: "roles", roleIds: ["10", "9"] } }))
  assert.deepEqual(normalized.audience, { kind: "roles", roleIds: ["9", "10"] })
})

test("broadcast normalization rejects mixed, malformed or caller-authored mentions and limits composed text", () => {
  const invalid: unknown[] = [
    { audience: { kind: "roles", roleIds: [] } },
    { audience: { kind: "roles", roleIds: [ROLE_ID, ROLE_ID] } },
    { audience: { kind: "roles", roleIds: ["0"] } },
    { audience: { kind: "roles", roleIds: [GUILD_ID] } },
    { audience: { kind: "everyone", roleIds: [ROLE_ID] } },
    { content: `<@&${ROLE_ID}>` }, { content: `<@${BOT_ID}>` }, { content: `<@!${BOT_ID}>` },
    { content: "Notice @everyone" }, { content: "Notice @here" },
    { content: "Notice @HERE" }, { content: "Notice @EveryOne" },
    { content: `\\<@&${ROLE_ID}>` }, { content: `\`<@&${ROLE_ID}>\`` },
    { content: `[<@&${ROLE_ID}>](https://example.com)` }, { content: "<@malformed>" },
    { content: `${CONTENT}\u0000` }, { content: `${CONTENT}\uD800` },
    { content: "a".repeat(2000) }, { content: "" },
    { acknowledgeAudienceImpact: false }, { acknowledgeAudienceImpact: undefined },
    { notifyUserIds: [BOT_ID] }, { replyToMessageId: MESSAGE_ID }, { flags: 0 },
  ]
  for (const fields of invalid) assert.throws(() => normalizeBroadcastMessageRequest({
    ...request(), ...fields as object,
  } as BroadcastMessageRequest), RangeError)
})

test("broadcast plans bind exact bot, channel, roles and permission evidence and never reserve a key", async () => {
  const { service, state, records, receipts } = fixture()
  const plan = await service.plan(APPLICATION_ID, BOT_ID, request())
  assert.equal(plan.applicationId, APPLICATION_ID)
  assert.equal(plan.botId, BOT_ID)
  assert.equal(plan.content, WIRE_CONTENT)
  assert.equal(plan.permission.mentionEveryone, false)
  assert.deepEqual(plan.selectedRoles.map(({ id, mentionable }) => ({ id, mentionable })), [{ id: ROLE_ID, mentionable: true }])
  assert.equal(plan.writeRequired, true)
  assert.equal(state.writes, 0)
  assert.deepEqual(records, [])
  assert.deepEqual(receipts, [])
  state.roles[1]!.mentionable = false
  await assert.rejects(() => service.plan(APPLICATION_ID, BOT_ID, request()), BroadcastMessageEvidenceError)
})

test("broadcast role permission may authorize nonmentionable roles while everyone and here always need MENTION_EVERYONE", async () => {
  const granted = fixture({ mentionEveryone: true })
  granted.state.roles[1]!.mentionable = false
  assert.equal((await granted.service.plan(APPLICATION_ID, BOT_ID, request())).permission.mentionEveryone, true)
  for (const kind of ["everyone", "here"] as const) {
    const input = request({ audience: { kind }, content: CONTENT })
    await assert.rejects(() => fixture().service.plan(APPLICATION_ID, BOT_ID, input), BroadcastMessageEvidenceError)
    const target = fixture({ mentionEveryone: true })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    assert.equal((await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)).status, "completed")
  }
})

test("broadcast rejects incomplete channel, bot, roles, overwrites and permission evidence before any send", async () => {
  const mutations: Array<(target: ReturnType<typeof fixture>) => void> = [
    ({ state }) => { state.channel.type = 2 },
    ({ state }) => { state.channel.guild_id = ROLE_ID },
    ({ state }) => { delete (state.channel as Partial<typeof state.channel>).permission_overwrites },
    ({ state }) => { state.channel.permission_overwrites = [{ id: OTHER_ROLE_ID, type: 0, allow: "0", deny: "0" }, { id: OTHER_ROLE_ID, type: 0, allow: "0", deny: "0" }] },
    ({ state }) => { state.channel.permission_overwrites = [{ id: MESSAGE_ID, type: 0, allow: "0", deny: "0" }] },
    ({ state }) => { state.channel.permission_overwrites = [{ id: GUILD_ID, type: 0, allow: "0", deny: DISCORD_PERMISSIONS.SEND_MESSAGES.toString() }] },
    ({ state }) => { state.bot.user.bot = false },
    ({ state }) => { state.bot.roles = [MESSAGE_ID] },
    ({ state }) => { delete (state.roles[1] as Partial<DiscordRole>).mentionable },
    ({ state }) => { state.roles.push(state.roles[1]!) },
    ({ state }) => { state.roles = state.roles.filter(({ id }) => id !== ROLE_ID) },
    ({ state }) => { state.scopeAllowed = false },
  ]
  for (const mutate of mutations) {
    const target = fixture()
    mutate(target)
    await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, request()))
    assert.equal(target.state.writes, 0)
  }
})

test("broadcast creation reserves and audits before one send and verifies response plus independent exact GET", async () => {
  const { service, sent, events, records, receipts, state } = fixture()
  state.channel.type = 5
  state.readbackOverride.nonce = undefined
  const plan = await service.plan(APPLICATION_ID, BOT_ID, request())
  const result = await service.execute(APPLICATION_ID, BOT_ID, request(), plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.responseMatched, true)
  assert.equal(result.readbackMatched, true)
  assert.equal(result.delivery, "unverified")
  assert.equal(result.messageId, MESSAGE_ID)
  assert.ok(events.indexOf("reserve") < events.indexOf("audit:pending"))
  assert.ok(events.indexOf("audit:pending") < events.indexOf("write"))
  assert.deepEqual(events.filter((event) => event === "write" || event === "readback"), ["write", "readback"])
  assert.equal(sent[0]?.content, WIRE_CONTENT)
  assert.deepEqual(sent[0]?.audience, { kind: "roles", roleIds: [ROLE_ID] })
  assert.doesNotMatch(JSON.stringify([records, receipts]), /Private|private|<@|nonce|content|mentionable|operation-0001/)
  await assert.rejects(() => service.execute(APPLICATION_ID, BOT_ID, request(), plan.digest), BroadcastMessageOperationConflictError)
  assert.equal(state.writes, 1)
})

test("broadcast rechecks content intent and fresh roles before reservation and after pending audit", async () => {
  const changed = fixture()
  const plan = await changed.service.plan(APPLICATION_ID, BOT_ID, request())
  await assert.rejects(() => changed.service.execute(APPLICATION_ID, BOT_ID, request({ content: `${CONTENT}!` }), plan.digest), BroadcastMessagePlanChangedError)
  assert.equal(changed.receipts.length, 0)
  changed.state.pendingEffect = () => { changed.state.roles[1]!.mentionable = false }
  await assert.rejects(() => changed.service.execute(APPLICATION_ID, BOT_ID, request(), plan.digest), (error: unknown) => failureStatus(error) === "failed")
  assert.equal(changed.state.writes, 0)
  assert.equal(changed.receipts.at(-1)?.status, "failed")
})

test("broadcast fails closed on mismatching or missing response and GET mention and identity evidence", async () => {
  const invalid = [
    { content: "changed" }, { author: { id: ROLE_ID, bot: true } }, { author: { id: BOT_ID, bot: false } },
    { channel_id: ROLE_ID }, { guild_id: ROLE_ID }, { nonce: "wrong" }, { type: 19 },
    { message_reference: { message_id: MESSAGE_ID } }, { message_snapshots: [] },
    { mentions: [{ id: ROLE_ID }] }, { mentions: undefined },
    { mention_roles: [] }, { mention_roles: [ROLE_ID, ROLE_ID] }, { mention_roles: undefined },
    { mention_everyone: true }, { mention_everyone: undefined }, { webhook_id: ROLE_ID },
  ]
  for (const phase of ["responseOverride", "readbackOverride"] as const) {
    for (const override of invalid) {
      const target = fixture()
      target.state[phase] = override
      const plan = await target.service.plan(APPLICATION_ID, BOT_ID, request())
      await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, request(), plan.digest), (error: unknown) => failureStatus(error) === "uncertain")
      assert.equal(target.state.writes, 1)
      assert.equal(target.receipts.at(-1)?.status, "uncertain")
    }
  }
  const missingNonce = fixture()
  missingNonce.state.responseOverride.nonce = undefined
  const plan = await missingNonce.service.plan(APPLICATION_ID, BOT_ID, request())
  await assert.rejects(() => missingNonce.service.execute(APPLICATION_ID, BOT_ID, request(), plan.digest), (error: unknown) => failureStatus(error) === "uncertain")
})

test("broadcast verification failures persist precise bounded codes without message or audience values", async () => {
  for (const { phase, override, code } of [
    { phase: "responseOverride", override: { content: "private-content-drift" }, code: "message-content" },
    { phase: "readbackOverride", override: { mention_roles: [OTHER_ROLE_ID] }, code: "role-mentions" },
    { phase: "readbackOverride", override: { author: { id: OTHER_ROLE_ID, bot: true } }, code: "message-identity" },
  ] as const) {
    const target = fixture()
    target.state[phase] = override
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, request())
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, request(), plan.digest), (error: unknown) => {
      assert.ok(error instanceof BroadcastMessageExecutionError)
      assert.equal(error.result.error, `BroadcastMessageEvidenceError.${code}`)
      assert.match(error.result.error!, CONTENT_FREE_ERROR_PATTERN)
      assert.equal(error.result.responseMatched, phase === "readbackOverride")
      assert.equal(error.result.readbackMatched, false)
      return true
    })
    assert.equal(target.receipts.at(-1)?.error, `BroadcastMessageEvidenceError.${code}`)
    assert.equal((target.records.at(-1) as { error: string }).error, `BroadcastMessageEvidenceError.${code}`)
    const persisted = JSON.stringify([target.records, target.receipts])
    assert.match(persisted, new RegExp(`BroadcastMessageEvidenceError\\.${code}`))
    assert.doesNotMatch(persisted, /private-content-drift|Private|private-bot|<@|mention_roles|"content":/)
    assert.ok(!persisted.includes(OTHER_ROLE_ID))
    assert.ok(!persisted.includes(ROLE_ID))
    assert.ok(!persisted.includes(BOT_ID))
    assert.ok(!persisted.includes(target.sent[0]!.nonce))
  }
})

test("broadcast audit failures prevent send and transport ambiguity is never retried or reused", async () => {
  const blocked = fixture()
  const plan = await blocked.service.plan(APPLICATION_ID, BOT_ID, request())
  blocked.state.auditFailure = true
  await assert.rejects(() => blocked.service.execute(APPLICATION_ID, BOT_ID, request(), plan.digest), (error: unknown) => failureStatus(error) === "blocked-audit-failed")
  assert.equal(blocked.state.writes, 0)
  const uncertain = fixture()
  uncertain.state.writeError = new Error("private-content-transport-error")
  const ready = await uncertain.service.plan(APPLICATION_ID, BOT_ID, request())
  await assert.rejects(() => uncertain.service.execute(APPLICATION_ID, BOT_ID, request(), ready.digest), (error: unknown) => failureStatus(error) === "uncertain")
  assert.equal(uncertain.state.writes, 1)
  await assert.rejects(() => uncertain.service.plan(APPLICATION_ID, BOT_ID, request({ operationKey: `${OPERATION_KEY}-new` })))
  assert.doesNotMatch(JSON.stringify(uncertain.records), /private-content/)
})

test("broadcast definite API rejection remains failed while rate-limit or lost outcomes remain uncertain", async () => {
  for (const status of [403, 408, 429, 500]) {
    const target = fixture()
    target.state.writeError = new DiscordApiError({ message: "synthetic", method: "POST", route: "/channels/{channel.id}/messages", status, code: 50013 })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, request())
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, request(), plan.digest), (error: unknown) => failureStatus(error) === (status === 403 ? "failed" : "uncertain"))
    assert.equal(target.state.writes, 1)
  }
})


test("broadcast diagnostics never persist arbitrary transport error names", async () => {
  const target = fixture()
  const error = new Error("private-transport-message")
  error.name = "private-transport-name"
  target.state.writeError = error
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, request())
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, request(), plan.digest), BroadcastMessageExecutionError)
  assert.equal(target.receipts.at(-1)?.error, "Error")
  assert.doesNotMatch(JSON.stringify([target.records, target.receipts]), /private-transport/u)
})
