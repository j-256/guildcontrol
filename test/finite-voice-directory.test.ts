import assert from "node:assert/strict"
import test from "node:test"

import { FiniteVoiceDirectoryCollector, FiniteVoiceDirectoryError } from "../src/finite-voice-directory.js"
import { DiscordGateway } from "../src/discord-gateway.js"
import { GatewayIdentifyBudget } from "../src/gateway-identify-budget.js"
import { GatewayIdentifyCoordinator } from "../src/gateway-identify-coordinator.js"
import type { GatewayScheduler, GatewaySocket } from "../src/gateway-shard-session.js"

const APPLICATION_ID = "100000000000000001"
const BOT_ID = "200000000000000001"
const GUILD_ID = "4194304"
const CHANNEL_ID = "400000000000000001"
const OTHER_CHANNEL_ID = "400000000000000002"
const USER_ID = "600000000000000001"
const TOKEN = "private-test-token"
const URL = "wss://gateway.discord.gg/?v=10&encoding=json"

class Scheduler implements GatewayScheduler {
  now = 0
  #nextId = 1
  readonly jobs = new Map<number, { due: number; handler: () => void }>()

  clearTimeout(handle: unknown): void { this.jobs.delete(handle as number) }
  setTimeout(handler: () => void, milliseconds: number): unknown {
    const id = this.#nextId++
    this.jobs.set(id, { due: this.now + milliseconds, handler })
    return id
  }
  advance(milliseconds: number): void {
    const end = this.now + milliseconds
    for (;;) {
      const entry = [...this.jobs].sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0]
      if (!entry || entry[1].due > end) break
      this.jobs.delete(entry[0])
      this.now = entry[1].due
      entry[1].handler()
    }
    this.now = end
  }
}

class Socket implements GatewaySocket {
  readyState = 0
  onclose: ((event: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onopen: (() => void) | null = null
  readonly sent: Record<string, unknown>[] = []
  readonly closed: number[] = []
  send(data: string): void { this.sent.push(JSON.parse(data) as Record<string, unknown>) }
  close(code = 1_000): void {
    this.closed.push(code)
    this.readyState = 3
    this.onclose?.({ code })
  }
  frame(value: unknown): void { this.onmessage?.({ data: typeof value === "string" ? value : JSON.stringify(value) }) }
  hello(): void {
    this.readyState = 1
    this.onopen?.()
    this.frame({ op: 10, d: { heartbeat_interval: 45_000 } })
  }
  ready(overrides: Record<string, unknown> = {}): void {
    this.frame({ op: 0, s: 1, t: "READY", d: {
      application: { id: APPLICATION_ID }, user: { id: BOT_ID, bot: true }, shard: [1, 4],
      session_id: "private-session", resume_gateway_url: "wss://gateway.discord.gg/", ...overrides,
    } })
  }
  baseline(overrides: Record<string, unknown> = {}, sequence = 2): void {
    this.frame({ op: 0, s: sequence, t: "GUILD_CREATE", d: {
      id: GUILD_ID, name: "private-guild-name", members: [{ user: { username: "private-member" } }],
      channels: [{ id: CHANNEL_ID, type: 2, parent_id: null }, { id: OTHER_CHANNEL_ID, type: 13 }],
      voice_states: [], ...overrides,
    } })
  }
}

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { user_id: USER_ID, channel_id: CHANNEL_ID, session_id: "private-voice-session", mute: true,
    deaf: false, self_mute: false, self_deaf: true, suppress: false,
    member: { nick: "private-nickname", user: { username: "private-username", avatar: "private-avatar" } }, ...overrides }
}

function fixture(options: { pendingDiscovery?: boolean; queuedIdentify?: boolean; discoveryThrows?: boolean; factoryThrows?: boolean; noAllowance?: boolean; stopThrows?: boolean } = {}) {
  const scheduler = new Scheduler()
  const sockets: Socket[] = []
  let discoveryCalls = 0
  let coordinatorStops = 0
  let admissionCancelled = 0
  let discoverySignal: AbortSignal | undefined
  let releaseDiscovery: (() => void) | undefined
  const collector = new FiniteVoiceDirectoryCollector({
    token: TOKEN,
    scheduler,
    clock: () => Date.parse("2026-11-17T00:00:00.000Z") + scheduler.now,
    async discoverGateway({ signal }) {
      discoveryCalls += 1
      discoverySignal = signal
      if (options.discoveryThrows) throw new Error("private-discovery-response")
      if (options.pendingDiscovery) await new Promise<void>((resolve) => { releaseDiscovery = resolve })
      return { url: URL, shards: 4, sessionStartLimit: { remaining: 100, total: 100, maxConcurrency: 1, resetAfterMs: 60_000 } }
    },
    createIdentifyCoordinator({ discovery, shardId, onFailure }) {
      const coordinator = new GatewayIdentifyCoordinator({ clock: () => scheduler.now, scheduler,
        shardCount: discovery.shards, shardIds: [shardId], maxConcurrency: 1, remaining: options.noAllowance ? 0 : 100, onFailure })
      return {
        request: options.queuedIdentify ? () => () => { admissionCancelled += 1 } : coordinator.request.bind(coordinator),
        stop() { coordinatorStops += 1; coordinator.stop(); if (options.stopThrows) throw new Error("private-stop-error") },
      }
    },
    webSocketFactory(url) {
      assert.equal(url, URL)
      if (options.factoryThrows) throw new Error("private-socket-error")
      const socket = new Socket()
      sockets.push(socket)
      return socket
    },
  })
  return {
    collector, scheduler, sockets,
    collect: (signal?: AbortSignal) => collector.collect({ applicationId: APPLICATION_ID, botId: BOT_ID,
      guildId: GUILD_ID, channelId: CHANNEL_ID, channelType: 2, parentId: null, ...(signal ? { signal } : {}) }),
    get discoveryCalls() { return discoveryCalls }, get coordinatorStops() { return coordinatorStops },
    get admissionCancelled() { return admissionCancelled }, get discoverySignal() { return discoverySignal },
    releaseDiscovery: () => releaseDiscovery?.(),
  }
}

async function settleDiscovery(): Promise<void> { await Promise.resolve(); await Promise.resolve() }
function failure(reasonCode: string): (error: unknown) => boolean {
  return (error) => error instanceof FiniteVoiceDirectoryError && error.reasonCode === reasonCode
}
function cleaned(target: ReturnType<typeof fixture>): void {
  assert.equal(target.scheduler.jobs.size, 0)
  for (const socket of target.sockets) {
    assert.equal(socket.onmessage, null)
    assert.equal(socket.onclose, null)
    assert.equal(socket.onerror, null)
    assert.equal(socket.onopen, null)
    assert.equal(socket.readyState, 3)
    assert.equal(socket.sent.some(({ op }) => [4, 6, 8].includes(op as number)), false)
  }
}

test("finite voice collector uses one calculated shard and fixed intents then closes before publishing a minimized baseline", async () => {
  const target = fixture()
  const pending = target.collect()
  await settleDiscovery()
  const socket = target.sockets[0]!
  socket.hello()
  assert.equal(socket.sent.length, 1)
  assert.equal(socket.sent[0]?.op, 2)
  assert.deepEqual(socket.sent[0]?.d, { token: TOKEN, intents: 129, shard: [1, 4],
    properties: { browser: "guildcontrol", device: "guildcontrol", os: process.platform } })
  socket.ready()
  socket.baseline({ id: "20971520", voice_states: "private-unrelated-voice" })
  target.scheduler.advance(10)
  socket.baseline({ voice_states: [row(), row({ user_id: "600000000000000002", channel_id: OTHER_CHANNEL_ID })] }, 5)
  const snapshot = await pending
  cleaned(target)
  assert.equal(target.coordinatorStops, 1)
  assert.deepEqual(socket.closed, [1_000])
  assert.deepEqual(snapshot, { guildId: GUILD_ID, channelId: CHANNEL_ID, baselineSequence: 5,
    receivedAt: "2026-11-17T00:00:00.010Z", source: "discord-gateway-guild-create", coverage: "finite-gateway-baseline",
    currentOccupancyVerified: false, occupants: [{ userId: USER_ID, serverMute: true, serverDeaf: false,
      selfMute: false, selfDeaf: true, suppressed: false }] })
  assert.doesNotMatch(JSON.stringify(snapshot), /private-|session|username|avatar|member|name/u)
  socket.baseline({ voice_states: [] }, 6)
  assert.equal(snapshot.occupants.length, 1)
  assert.equal(target.sockets.length, 1)
})

test("finite voice collector preserves unknown optional flags and accepts an explicitly empty Stage baseline", async () => {
  const target = fixture()
  const pending = target.collect()
  await settleDiscovery()
  target.sockets[0]!.hello()
  target.sockets[0]!.ready()
  target.sockets[0]!.baseline({ voice_states: [{ user_id: USER_ID, channel_id: CHANNEL_ID }] })
  assert.deepEqual((await pending).occupants, [{ userId: USER_ID, serverMute: null, serverDeaf: null, selfMute: null, selfDeaf: null, suppressed: null }])
  cleaned(target)
  const stage = fixture()
  const result = stage.collector.collect({ applicationId: APPLICATION_ID, botId: BOT_ID, guildId: GUILD_ID,
    channelId: CHANNEL_ID, channelType: 13, parentId: OTHER_CHANNEL_ID })
  await settleDiscovery()
  stage.sockets[0]!.hello()
  stage.sockets[0]!.ready()
  stage.sockets[0]!.baseline({ channels: [{ id: CHANNEL_ID, type: 13, parent_id: OTHER_CHANNEL_ID, guild_id: GUILD_ID }] })
  assert.deepEqual((await result).occupants, [])
  cleaned(stage)
})

test("finite voice collector validates every baseline row before filtering out other channels", async () => {
  const invalidRows = [
    undefined, null, {}, [null], [row({ user_id: "0" })], [row({ channel_id: null })],
    [row({ user_id: "0600000000000000001" })], [row({ guild_id: "8388608" })],
    [row(), row()], [row({ mute: "false", channel_id: OTHER_CHANNEL_ID })],
    [row({ self_video: 1 })], [row({ self_stream: "yes" })],
  ]
  for (const voice_states of invalidRows) {
    const target = fixture()
    const pending = target.collect()
    const rejected = assert.rejects(pending, failure("baseline"))
    await settleDiscovery()
    target.sockets[0]!.hello()
    target.sockets[0]!.ready()
    target.sockets[0]!.baseline({ voice_states })
    await rejected
    cleaned(target)
  }
})

test("finite voice collector rejects malformed routing and conflicting target topology", async () => {
  for (const override of [
    { id: "0" }, { guild_id: "8388608" }, { channels: undefined },
    { channels: [{ id: CHANNEL_ID, type: 0 }] }, { channels: [{ id: CHANNEL_ID, type: 13 }] },
    { channels: [{ id: CHANNEL_ID, type: 2, parent_id: OTHER_CHANNEL_ID }] },
    { channels: [{ id: CHANNEL_ID, type: 2 }, { id: CHANNEL_ID, type: 2 }] },
    { channels: [null] }, { channels: [{ id: CHANNEL_ID, type: 2, guild_id: "8388608" }] },
  ]) {
    const target = fixture()
    const pending = target.collect()
    const rejected = assert.rejects(pending, failure("routing"))
    await settleDiscovery()
    target.sockets[0]!.hello()
    target.sockets[0]!.ready()
    target.sockets[0]!.baseline(override)
    await rejected
    cleaned(target)
  }
})

test("finite voice collector fails whole baseline on channel, input row, or target occupant overflow", async () => {
  const overrides = [
    { reason: "channel-limit", value: { channels: Array.from({ length: 501 }, (_, index) => ({ id: String(index + 1), type: 2 })) } },
    { reason: "voice-state-limit", value: { voice_states: Array.from({ length: 2_001 }, (_, index) => row({ user_id: String(index + 1) })) } },
    { reason: "occupant-limit", value: { voice_states: Array.from({ length: 251 }, (_, index) => row({ user_id: String(index + 1) })) } },
  ]
  for (const item of overrides) {
    const target = fixture()
    const pending = target.collect()
    const rejected = assert.rejects(pending, failure(item.reason))
    await settleDiscovery()
    target.sockets[0]!.hello()
    target.sockets[0]!.ready()
    target.sockets[0]!.baseline(item.value)
    await rejected
    cleaned(target)
  }
})

test("finite voice collector fails on unavailable guild, identity mismatch, oversized frame, or lost continuity without retry", async () => {
  for (const cause of ["unavailable", "delete", "identity", "bot", "not-bot", "shard", "reconnect", "resumed", "close", "frame"] as const) {
    const target = fixture()
    const pending = target.collect()
    const reason = cause === "unavailable" || cause === "delete" ? "unavailable"
      : ["identity", "bot", "not-bot"].includes(cause) ? "identity" : cause === "shard" ? "routing"
        : cause === "frame" ? "gateway-payload" : "continuity"
    const rejected = assert.rejects(pending, failure(reason))
    await settleDiscovery()
    const socket = target.sockets[0]!
    socket.hello()
    socket.ready(cause === "identity" ? { application: { id: "8388608" } }
      : cause === "bot" ? { user: { id: USER_ID, bot: true } }
        : cause === "not-bot" ? { user: { id: BOT_ID, bot: false } }
          : cause === "shard" ? { shard: [0, 4] } : {})
    if (cause === "unavailable") socket.baseline({ unavailable: true })
    if (cause === "delete") socket.frame({ op: 0, s: 2, t: "GUILD_DELETE", d: { id: GUILD_ID } })
    if (cause === "reconnect") socket.frame({ op: 7, d: null })
    if (cause === "resumed") socket.frame({ op: 0, s: 2, t: "RESUMED", d: {} })
    if (cause === "close") socket.close(1_006)
    if (cause === "frame") socket.frame(" ".repeat(1_048_577))
    await rejected
    cleaned(target)
    assert.equal(target.sockets.length, 1)
  }
})

test("finite voice collector bounds discovery and admission by one deadline and cancels without leftover resources", async () => {
  for (const cause of ["discovery", "admission", "cancel", "stop", "pre-aborted"] as const) {
    const target = fixture({ pendingDiscovery: cause === "discovery", queuedIdentify: cause === "admission" })
    const controller = new AbortController()
    if (cause === "pre-aborted") controller.abort(new Error("private-abort-reason"))
    const pending = target.collect(controller.signal)
    const rejected = assert.rejects(pending, failure(cause === "discovery" || cause === "admission" ? "timeout" : "cancelled"))
    await settleDiscovery()
    if (cause === "admission") target.sockets[0]!.hello()
    if (cause === "discovery" || cause === "admission") target.scheduler.advance(30_000)
    if (cause === "cancel") controller.abort(new Error("private-abort-reason"))
    if (cause === "stop") target.collector.stop()
    await rejected
    cleaned(target)
    if (cause === "admission") assert.equal(target.admissionCancelled, 1)
    if (cause === "pre-aborted") assert.equal(target.discoveryCalls, 0)
    else assert.equal(target.discoverySignal?.aborted, true)
  }
})

test("finite voice collector serializes an application across instances and releases its slot after cleanup", async () => {
  const first = fixture()
  const second = fixture()
  const pending = first.collect()
  const rejected = assert.rejects(pending, failure("cancelled"))
  await assert.rejects(second.collect(), failure("busy"))
  assert.equal(second.discoveryCalls, 0)
  first.collector.stop()
  await rejected
  const next = second.collect()
  await settleDiscovery()
  second.sockets[0]!.hello()
  second.sockets[0]!.ready()
  second.sockets[0]!.baseline()
  assert.deepEqual((await next).occupants, [])
  cleaned(first)
  cleaned(second)
})

test("finite voice collector sanitizes discovery and transport errors", async () => {
  for (const options of [{ discoveryThrows: true }, { factoryThrows: true }]) {
    const target = fixture(options)
    await assert.rejects(target.collect(), (error: unknown) => error instanceof FiniteVoiceDirectoryError
      && !/private-|token|session/u.test(`${error.message} ${JSON.stringify(error)}`))
    cleaned(target)
  }
})

test("finite voice collector captures input bindings before awaiting discovery", async () => {
  const target = fixture()
  const input = { applicationId: APPLICATION_ID, botId: BOT_ID, guildId: GUILD_ID, channelId: CHANNEL_ID, channelType: 2 as const, parentId: null }
  const pending = target.collector.collect(input)
  input.guildId = "8388608"
  input.channelId = OTHER_CHANNEL_ID
  await settleDiscovery()
  target.sockets[0]!.hello()
  target.sockets[0]!.ready()
  target.sockets[0]!.baseline({ voice_states: [row()] })
  const result = await pending
  assert.equal(result.guildId, GUILD_ID)
  assert.equal(result.channelId, CHANNEL_ID)
  cleaned(target)
})

test("finite voice collector cleans up and releases application admission even if a consumer stop callback throws", async () => {
  const target = fixture({ stopThrows: true })
  const pending = target.collect()
  await settleDiscovery()
  target.sockets[0]!.hello()
  target.sockets[0]!.ready()
  target.sockets[0]!.baseline()
  assert.deepEqual((await pending).occupants, [])
  cleaned(target)
  const next = fixture()
  const nextPending = next.collect()
  const rejected = assert.rejects(nextPending, failure("cancelled"))
  next.collector.stop()
  await rejected
})

test("finite voice collector never opens a socket when timed-out discovery later completes", async () => {
  const target = fixture({ pendingDiscovery: true })
  const pending = target.collect()
  const rejected = assert.rejects(pending, failure("timeout"))
  target.scheduler.advance(30_000)
  await rejected
  target.releaseDiscovery()
  await settleDiscovery()
  assert.equal(target.sockets.length, 0)
  cleaned(target)
})

test("finite voice collector fails exhausted Identify allowance without sending any command", async () => {
  const target = fixture({ noAllowance: true })
  const pending = target.collect()
  const rejected = assert.rejects(pending, failure("identify-admission"))
  await settleDiscovery()
  target.sockets[0]!.hello()
  await rejected
  assert.deepEqual(target.sockets[0]!.sent, [])
  cleaned(target)
})

test("finite voice collector accepts exact bounds without slicing unrelated states or target occupants", async () => {
  const target = fixture()
  const pending = target.collect()
  await settleDiscovery()
  target.sockets[0]!.hello()
  target.sockets[0]!.ready()
  target.sockets[0]!.baseline({
    channels: [{ id: CHANNEL_ID, type: 2 }, { id: OTHER_CHANNEL_ID, type: 13 },
      ...Array.from({ length: 498 }, (_, index) => ({ id: String(index + 1), type: 0 }))],
    voice_states: Array.from({ length: 2_000 }, (_, index) => row({ user_id: String(index + 1), channel_id: index < 250 ? CHANNEL_ID : OTHER_CHANNEL_ID })),
  })
  const result = await pending
  assert.equal(result.occupants.length, 250)
  assert.equal(result.occupants.at(-1)?.userId, "250")
  cleaned(target)
})

test("finite voice collector rejects caller overrides and malformed exact IDs before discovery", async () => {
  for (const override of [
    { intents: 513 }, { limit: 1 }, { token: "private-caller-token" }, { guildId: "04194304" },
    { applicationId: "0" }, { channelId: "18446744073709551616" }, { channelType: 0 }, { parentId: "0" },
  ]) {
    const target = fixture()
    await assert.rejects(target.collector.collect({ applicationId: APPLICATION_ID, botId: BOT_ID, guildId: GUILD_ID,
      channelId: CHANNEL_ID, channelType: 2, parentId: null, ...override } as Parameters<FiniteVoiceDirectoryCollector["collect"]>[0]), RangeError)
    assert.equal(target.discoveryCalls, 0)
    cleaned(target)
  }
})

test("finite voice collector requires pinned READY before accepting a target guild baseline", async () => {
  const target = fixture()
  let published = false
  const pending = target.collect().then((snapshot) => { published = true; return snapshot })
  await settleDiscovery()
  const socket = target.sockets[0]!
  socket.hello()
  socket.baseline({ voice_states: [row()] })
  await Promise.resolve()
  assert.equal(published, false)
  socket.ready()
  socket.baseline()
  assert.deepEqual((await pending).occupants, [])
  cleaned(target)
})

test("finite voice collector and real optional runtime share same-shard Identify spacing and unreplenished allowance", async () => {
  const scheduler = new Scheduler()
  const starts: number[] = []
  const runtimeSockets: Socket[] = []
  const finiteSockets: Socket[] = []
  const discovery = { url: URL, shards: 4, sessionStartLimit: { remaining: 5, total: 5, maxConcurrency: 1, resetAfterMs: 60_000 } }
  const budget = new GatewayIdentifyBudget({ clock: () => scheduler.now, scheduler, discoverGateway: async () => discovery })
  const socketFactory = (sockets: Socket[]) => (url: string): Socket => {
    assert.equal(url, URL)
    const socket = new Socket()
    const send = socket.send.bind(socket)
    socket.send = (data) => {
      if ((JSON.parse(data) as { op: number }).op === 2) starts.push(scheduler.now)
      send(data)
    }
    sockets.push(socket)
    return socket
  }
  const runtime = new DiscordGateway({
    applicationId: APPLICATION_ID, clock: () => scheduler.now, scheduler, random: () => 1, identifyBudget: budget,
    config: { allowedChannelIds: new Set([CHANNEL_ID]), allowedGuildIds: new Set([GUILD_ID]), allowGateway: true,
      expectedBotId: BOT_ID, gatewayEventBufferSize: 10, token: TOKEN },
    discoverGateway: async () => discovery,
    discoverGatewayChannel: async (channelId) => ({ channelId, guildId: GUILD_ID }),
    webSocketFactory: socketFactory(runtimeSockets),
  })
  const collector = new FiniteVoiceDirectoryCollector({
    token: TOKEN, clock: () => scheduler.now, scheduler,
    discoverGateway: (options) => budget.discovery(options),
    createIdentifyCoordinator: ({ discovery: observed, shardId, onFailure }) => new GatewayIdentifyCoordinator({
      budget, shardCount: observed.shards, shardIds: [shardId], onFailure,
    }),
    webSocketFactory: socketFactory(finiteSockets),
  })
  try {
    await runtime.start()
    runtimeSockets[0]!.hello()
    runtimeSockets[0]!.ready()
    assert.deepEqual(starts, [0])
    assert.equal(budget.remaining, 4)
    const pending = collector.collect({ applicationId: APPLICATION_ID, botId: BOT_ID, guildId: GUILD_ID,
      channelId: CHANNEL_ID, channelType: 2, parentId: null })
    for (let index = 0; index < 20; index += 1) await Promise.resolve()
    assert.equal(finiteSockets.length, 1)
    finiteSockets[0]!.hello()
    scheduler.advance(4_999)
    assert.deepEqual(finiteSockets[0]!.sent.filter(({ op }) => op === 2), [])
    assert.equal(budget.remaining, 4)
    scheduler.advance(1)
    assert.deepEqual(starts, [0, 5_000])
    assert.equal(budget.remaining, 3)
    finiteSockets[0]!.ready()
    finiteSockets[0]!.baseline()
    assert.deepEqual((await pending).occupants, [])
    assert.equal(finiteSockets[0]!.readyState, 3)
    assert.equal(runtimeSockets[0]!.readyState, 1)
    assert.notEqual(runtimeSockets[0]!.onmessage, null)
    runtimeSockets[0]!.frame({ op: 1, d: null })
    assert.equal(runtimeSockets[0]!.sent.at(-1)?.op, 1)
    assert.equal(budget.remaining, 3)
    await runtime.stop()
    assert.equal(budget.remaining, 3)
    await runtime.start()
    assert.equal(runtimeSockets.length, 2)
    runtimeSockets[1]!.hello()
    scheduler.advance(4_999)
    assert.deepEqual(runtimeSockets[1]!.sent, [])
    assert.equal(budget.remaining, 3)
    scheduler.advance(1)
    assert.deepEqual(starts, [0, 5_000, 10_000])
    assert.equal(budget.remaining, 2)
    for (const socket of [...runtimeSockets, ...finiteSockets]) {
      assert.deepEqual((socket.sent.find(({ op }) => op === 2)?.d as Record<string, unknown>).shard, [1, 4])
    }
  } finally {
    collector.stop()
    await runtime.stop()
  }
  assert.equal(scheduler.jobs.size, 0)
  for (const socket of [...runtimeSockets, ...finiteSockets]) {
    assert.equal(socket.readyState, 3)
    assert.equal(socket.onmessage, null)
  }
})
