import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog, type ActivityStore } from "../src/activity-log.js"
import type { ChannelTypeConversionRequest } from "../src/channel-type-conversion-service.js"
import { DiscordClient } from "../src/discord-client.js"
import { GatewayChannelLayoutStore } from "../src/gateway-channel-layout.js"
import { FileOperationStore, operationKeyHash, type OperationReceipt, type OperationStore } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import type { DiscordChannel } from "../src/types.js"
import { FileWriteCoordinator, writeGuildCollectionTarget, writeResourceTarget, type WriteCoordinationIntent } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const OWNER = "300000000000000001"
const ROLE = "400000000000000001"
const CHANNEL = "500000000000000001"
const CATEGORY = "500000000000000002"
const SURVIVOR = "500000000000000003"
const OPAQUE = "500000000000000004"
const THREAD_ACTIVE = "600000000000000001"
const THREAD_PUBLIC = "600000000000000002"
const THREAD_PRIVATE = "600000000000000003"
const WEBHOOK = "700000000000000001"
const KEY = "channel-type-conversion-integration-operation"
const REASON = "private channel conversion review reason"
const LABEL = "private-conversion-channel-label"
const PROFILE = "private-conversion-profile-marker"
const REMAINDER = "private-conversion-remainder-marker"
const THREAD_NAME = "private-conversion-thread-name"
const SECRET = "private-conversion-webhook-secret"
const AUTHORITY = P.VIEW_CHANNEL | P.MANAGE_CHANNELS | P.READ_MESSAGE_HISTORY | P.MANAGE_THREADS | P.MANAGE_WEBHOOKS
const FRESH = ["application", "user", "guild", "member", "roles", "channel", "category", "inventory", "active", "public", "webhooks"]
let nextGuild = 920000000000002000n

type Failure = "response-type" | "response-position" | "response-policy" | "response-management" | "response204" | "readback403" | "thread" | "new-thread" | "webhook" | "survivor" | "position" | "transient" | 403 | 408 | 429 | 503
type Pending = "NEWS" | "roles" | "timeout" | "thread" | "webhook" | "management" | "identity" | "thread-scope"
interface Options {
  reverse?: boolean
  noOp?: boolean
  root?: boolean
  follower?: boolean
  noNews?: boolean
  newAccessiblePrivate?: boolean
  exactThreadReads?: boolean
  inheritedScopedThreadReads?: boolean
  includeObservedThreads?: boolean
  archiveHasMore?: boolean
  permissions?: bigint
  failure?: Failure
  pending?: Pending
  receipt?: "returned" | "pending" | "last" | "completion"
  mutateOnCoordinate?: boolean
  runtimePins?: boolean
}

async function fixture(context: test.TestContext, options: Options = {}) {
  const guild = String(++nextGuild)
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-type-conversion-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  let globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  context.after(() => assert.equal(globalCalls, 0))
  const targetType = options.reverse ? "text" as const : "announcement" as const
  const expectedType = options.reverse ? 0 : 5
  const sourceType = options.noOp ? expectedType : options.reverse ? 5 : 0
  const category: DiscordChannel = { id: CATEGORY, guild_id: guild, type: 4, parent_id: null, position: 0, flags: 0, name: `${LABEL}-category`, permission_overwrites: [] }
  const channel: DiscordChannel = { id: CHANNEL, guild_id: guild, type: sourceType, parent_id: options.root ? null : CATEGORY, position: 1, flags: 0,
    name: LABEL, topic: `${LABEL}-topic`, nsfw: false, rate_limit_per_user: 0, permission_overwrites: [{ id: guild, type: 0, allow: "0", deny: "0" }], future: { marker: REMAINDER } } as DiscordChannel
  const survivor: DiscordChannel = { id: SURVIVOR, guild_id: guild, type: 15, parent_id: CATEGORY, position: 2, flags: 0, name: `${LABEL}-survivor`, permission_overwrites: [], future: { marker: REMAINDER } } as DiscordChannel
  const opaque: DiscordChannel = { id: OPAQUE, guild_id: guild, type: 99, parent_id: null, position: 3, flags: 0, name: PROFILE } as DiscordChannel
  const channels = [category, channel, survivor, opaque]
  function thread(id: string, type: number, archived: boolean) {
    return { id, guild_id: guild, parent_id: CHANNEL, type, flags: 0, name: THREAD_NAME, owner_id: OWNER,
      thread_metadata: { archived, archive_timestamp: "2026-11-17T00:00:00Z", auto_archive_duration: 1440, locked: false },
      future: { marker: REMAINDER }, member: { id, user_id: BOT, private: PROFILE } }
  }
  const publicType = sourceType === 5 ? 10 : 11
  const threads = [thread(THREAD_ACTIVE, publicType, false), thread(THREAD_PUBLIC, publicType, true),
    ...(sourceType === 0 || options.newAccessiblePrivate ? [thread(THREAD_PRIVATE, 12, true)] : [])]
  const webhooks = [{ id: WEBHOOK, type: options.follower ? 2 : 1, guild_id: guild, channel_id: CHANNEL, application_id: APP,
    name: PROFILE, avatar: SECRET, token: SECRET, url: `https://private.invalid/${SECRET}`, user: { username: PROFILE } }]
  const gateway = new GatewayChannelLayoutStore({ enabled: true, guildIds: new Set([guild]) })
  assert.equal(gateway.ingestDispatch("GUILD_CREATE", { id: guild, channels }), true)
  assert.equal(gateway.getChannelLayout(guild).complete, true)
  const disk = new FileOperationStore(join(root, "operations"))
  const logPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(logPath)
  let pending = false
  let writes = 0
  let postReads = 0
  let finishes = 0
  let lastReads = 0
  let coordinated = 0
  let changedIdentity = false
  let news = !options.noNews
  let timedOut = false
  let permissions = options.permissions ?? AUTHORITY
  let onLast: (() => void) | undefined
  const fresh = new Set<string>()
  const exactThreads: string[] = []
  const calls: Array<{ method: string; path: string }> = []
  const allFresh = () => FRESH.filter(name => !(options.root && name === "category")).every(name => fresh.has(name)) && (sourceType === 5 || fresh.has("private"))
  const store: OperationStore = {
    checkpointDirectMessage: disk.checkpointDirectMessage.bind(disk),
    finishDirectMessage: disk.finishDirectMessage.bind(disk),
    getDirectMessage: disk.getDirectMessage.bind(disk),
    reserveDirectMessage: disk.reserveDirectMessage.bind(disk),
    getApplication: disk.getApplication.bind(disk),
    reserveApplication: disk.reserveApplication.bind(disk),
    checkpointApplicationEntitlement: disk.checkpointApplicationEntitlement.bind(disk),
    finishApplication: disk.finishApplication.bind(disk),
    async get(kind, hash) {
      const value = await disk.get(kind, hash)
      if (pending && !writes && allFresh() && !lastReads) { lastReads++; onLast?.() }
      if (value && (pending && options.receipt === "pending" || pending && allFresh() && options.receipt === "last" || writes > 0 && options.receipt === "completion")) return { ...value, extra: REMAINDER } as unknown as OperationReceipt
      return value
    },
    async reserve(receipt) {
      const value = await disk.reserve(receipt)
      return value.created && options.receipt === "returned" ? { created: true, receipt: { ...value.receipt, timestamp: "2000-01-01T00:00:00.000Z" } } : value
    },
    async finish(receipt) { finishes++; await disk.finish(receipt) },
  }
  const activity: ActivityStore = {
    async append(entry) {
      await log.append(entry)
      if (entry.status !== "pending") return
      pending = true
      fresh.clear()
      if (options.pending === "NEWS") news = false
      if (options.pending === "roles") permissions = P.VIEW_CHANNEL
      if (options.pending === "timeout") timedOut = true
      if (options.pending === "thread") threads[0]!.name = `${THREAD_NAME}-changed`
      if (options.pending === "webhook") webhooks[0]!.application_id = OWNER
      if (options.pending === "management") survivor.topic = REMAINDER
      if (options.pending === "identity") changedIdentity = true
      if (options.pending === "thread-scope") (config.allowedChannelIds as Set<string>).delete(THREAD_PUBLIC)
    },
    list: log.list.bind(log),
  }
  const client = new DiscordClient({ apiBaseUrl: "https://type-conversion.invalid/api/v10", token: "synthetic-type-conversion-token", maxRetries: 0,
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.hostname, "type-conversion.invalid")
      assert.equal(init?.redirect, "error")
      const path = url.pathname.replace("/api/v10", "")
      const method = init?.method ?? "GET"
      calls.push({ method, path })
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
      const mark = (name: string) => { if (pending) fresh.add(name) }
      if (method === "GET" && writes) postReads++
      if (path === "/applications/@me") { mark("application"); return json({ id: changedIdentity ? OWNER : APP, name: PROFILE, description: "", bot: { id: BOT, bot: true, username: PROFILE } }) }
      if (path === "/users/@me") { mark("user"); return json({ id: BOT, bot: true, username: PROFILE }) }
      if (path === `/guilds/${guild}`) { mark("guild"); return json({ id: guild, owner_id: OWNER, name: PROFILE, features: news ? ["NEWS"] : ["COMMUNITY"] }) }
      if (path === `/guilds/${guild}/members/${BOT}`) { mark("member"); return json({ user: { id: BOT, bot: true, system: false, username: PROFILE }, roles: [ROLE], pending: false, communication_disabled_until: timedOut ? "2099-01-01T00:00:00Z" : null }) }
      if (path === `/guilds/${guild}/roles`) { mark("roles"); return json([{ id: guild, name: "@everyone", permissions: "0", position: 0, managed: false }, { id: ROLE, name: PROFILE, permissions: permissions.toString(), position: 10, managed: false }]) }
      if (path === `/guilds/${guild}/channels`) { mark("inventory"); return json(channels) }
      if (path === `/guilds/${guild}/threads/active`) { mark("active"); return json({ threads: threads.filter(value => !value.thread_metadata.archived), members: [{ private: PROFILE }] }) }
      if (path === `/channels/${CHANNEL}/webhooks`) { mark("webhooks"); return json(webhooks) }
      if (path.startsWith(`/channels/${CHANNEL}/threads/archived/`)) {
        assert.equal(url.search, "?limit=100")
        const kind = path.endsWith("/private") ? "private" : "public"
        mark(kind)
        const type = kind === "private" ? 12 : channel.type === 5 ? 10 : 11
        return json({ threads: threads.filter(value => value.thread_metadata.archived && value.type === type), members: [{ private: PROFILE }], has_more: options.archiveHasMore ?? false })
      }
      if (path === `/channels/${CHANNEL}` && method === "PATCH") {
        writes++
        assert.equal(allFresh(), true)
        assert.equal(lastReads, 1)
        assert.deepEqual(JSON.parse(String(init?.body)), { type: expectedType })
        assert.equal(decodeURIComponent(new Headers(init?.headers).get("X-Audit-Log-Reason") ?? ""), REASON)
        if (typeof options.failure === "number") return json({ code: 50013, message: REMAINDER, retry_after: 0.001 }, options.failure)
        channel.type = expectedType
        if (options.failure === "position") channel.position = 9
        gateway.ingestDispatch("CHANNEL_UPDATE", channel)
        if (options.failure === "thread") threads[0]!.name = `${THREAD_NAME}-changed`
        if (options.failure === "new-thread") threads.push(thread("600000000000000009", expectedType === 5 ? 10 : 11, false))
        if (options.failure === "webhook") webhooks[0]!.application_id = OWNER
        if (options.failure === "survivor") survivor.topic = REMAINDER
        if (options.failure === "transient") { survivor.position = 8; gateway.ingestDispatch("CHANNEL_UPDATE", survivor); survivor.position = 2; gateway.ingestDispatch("CHANNEL_UPDATE", survivor) }
        if (options.failure === "response204") return new Response(null, { status: 204 })
        const response = structuredClone(channel)
        if (options.failure === "response-type") response.type = sourceType
        if (options.failure === "response-position") response.position = 9
        if (options.failure === "response-policy") response.permission_overwrites = []
        if (options.failure === "response-management") response.topic = REMAINDER
        return json(response)
      }
      if (method === "GET" && path.startsWith("/channels/")) {
        const id = path.slice("/channels/".length)
        mark(id === CHANNEL ? "channel" : "category")
        if (writes && options.failure === "readback403") return json({ code: 50013, message: REMAINDER }, 403)
        const value = channels.find(value => value.id === id) ?? threads.find(value => value.id === id)
        if (threads.some(value => value.id === id)) exactThreads.push(id)
        assert.ok(value)
        return json(value)
      }
      throw new Error("Unexpected synthetic type-conversion route")
    },
  })
  const config = loadFixtureConfig({ token: "synthetic-type-conversion-token", gateway: { enabled: true }, capabilities: { channelTypeConversions: true },
    scopes: { channelTypeConversionGuildIds: [guild], channelTypeConversionChannelIds: [CHANNEL] },
    readScope: { guildIds: [guild], ...(options.exactThreadReads || options.inheritedScopedThreadReads ? { channelIds: [CHANNEL, CATEGORY, ...(options.includeObservedThreads ? threads.map(value => value.id) : [])] } : {}) },
    ...(options.exactThreadReads || options.inheritedScopedThreadReads ? { threads: { reads: options.exactThreadReads ? "exact" : "inherit" } } : {}), storage: { auditFile: logPath } })
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), store)
  const request: ChannelTypeConversionRequest = { guildId: guild, channelId: CHANNEL, targetType,
    acknowledgePublishingImpact: true, acknowledgeUnenumeratedFollowerImpact: true, acknowledgeUnverifiedHistoryImpact: true, auditReason: REASON, operationKey: KEY }
  const service = new ConnectorService({ config, client, gateway, activityStore: activity, operationStore: store,
    channelTypeConversionOptions: { planKey: new Uint8Array(32).fill(33), verificationTimeoutMs: 100,
      ...(options.runtimePins ? { expectedApplicationId: OWNER, expectedBotId: OWNER } : {}) },
    writeCoordinator: { run(intent, operation, runOptions) {
      coordinated++
      if (options.mutateOnCoordinate) { request.targetType = "text"; request.channelId = CATEGORY; request.auditReason = REMAINDER; request.operationKey = REMAINDER }
      return coordinator.run(intent, operation, runOptions)
    } },
  })
  return { guild, root, service, request, config, channel, threads, webhooks, gateway, disk, coordinator, logPath, calls, exactThreads,
    counters: () => ({ writes, postReads, finishes, lastReads, coordinated, globalCalls }),
    receipt: () => disk.get("channel-type-conversion", operationKeyHash(KEY)), setOnLast(callback: () => void) { onLast = callback } }
}

test("channel type conversion composes actual client nonempty dependencies Gateway and durable reviewed facade", async context => {
  const target = await fixture(context)
  const plan = await target.service.planChannelTypeConversion(target.request)
  assert.equal(plan.action, "convert")
  assert.equal(plan.dependencies.observedThreadCount, 3)
  assert.equal(plan.dependencies.observedWebhookCount, 1)
  assert.equal(plan.messageHistoryPreservationVerified, false)
  assert.doesNotMatch(JSON.stringify(plan), /private-conversion-thread|private-conversion-webhook|private-conversion-profile|private-conversion-remainder/u)
  const result = await target.service.executeChannelTypeConversion(target.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.threadPreservationMatched, true)
  assert.equal(result.webhookIdentitiesMatched, true)
  assert.equal(target.counters().writes, 1)
  for (const id of [THREAD_ACTIVE, THREAD_PUBLIC, THREAD_PRIVATE]) assert.ok(target.exactThreads.includes(id))
  assert.equal((await target.coordinator.list()).claims.length, 0)
  assert.equal((await target.receipt())?.status, "completed")
  const durable = JSON.stringify(await target.receipt()) + await readFile(target.logPath, "utf8")
  for (const value of [LABEL, PROFILE, REMAINDER, THREAD_NAME, SECRET, REASON, KEY, WEBHOOK, THREAD_PUBLIC, "permission_overwrites"]) assert.equal(durable.includes(value), false)
  assert.equal(target.calls.some(call => /messages|\/threads\/.*\/members|crossposts/u.test(call.path)), false)
})

async function safeConversionFailure(operation: Promise<unknown>): Promise<void> {
  await assert.rejects(operation, error => {
    let current: unknown = error
    for (let index = 0; current && index < 6; index++) {
      assert.doesNotMatch(String(current) + JSON.stringify(current), /private-conversion|private channel conversion/u)
      current = current instanceof Error ? current.cause : undefined
    }
    return true
  })
}

async function assertConversionQuarantine(target: Awaited<ReturnType<typeof fixture>>, targets: number): Promise<void> {
  const restarted = new FileWriteCoordinator(join(target.root, "coordination"), target.disk, { processAlive: () => false })
  const listed = await restarted.list()
  assert.equal(listed.claims.length, 1)
  assert.equal(listed.claims[0]?.targets.length, targets)
  let callbacks = 0
  const common = { operationKeyHash: operationKeyHash("other-conversion-operation"), planDigest: `hmac-sha256:${"a".repeat(64)}` }
  const intents: WriteCoordinationIntent[] = [
    { ...common, kind: "channel-ordering", targets: [writeGuildCollectionTarget("channels", target.guild)] },
    { ...common, kind: "channel-metadata-change", targets: [writeResourceTarget("channel", CHANNEL)] },
    ...(targets === 3 ? [{ ...common, kind: "channel-permission-sync" as const, targets: [writeResourceTarget("channel", CHANNEL), writeResourceTarget("channel", CATEGORY)] }] : []),
  ]
  for (const intent of intents) await assert.rejects(restarted.run(intent, async () => { callbacks++ }), { name: "WriteCoordinationQuarantinedError" })
  assert.equal(callbacks, 0)
}

test("channel type conversion preserves existing descendants across both parent archive families without role authority", async context => {
  for (const reverse of [false, true]) {
    await context.test(reverse ? "announcement to text" : "text to announcement", async child => {
      const target = await fixture(child, { reverse, root: reverse })
      const plan = await target.service.planChannelTypeConversion(target.request)
      assert.equal(plan.fromType, reverse ? 5 : 0)
      assert.equal(plan.toType, reverse ? 0 : 5)
      assert.equal(plan.dependencies.observedThreadCount, reverse ? 2 : 3)
      assert.equal(plan.dependencies.threadCoverage.privateArchived, reverse ? "unobserved" : "observed")
      const result = await target.service.executeChannelTypeConversion(target.request, plan.digest)
      assert.equal(result.status, "completed")
      assert.equal(result.messageHistoryPreservationVerified, false)
      assert.equal(target.counters().writes, 1)
      assert.ok(target.exactThreads.includes(THREAD_PUBLIC))
      assert.equal(target.calls.filter(call => call.path.endsWith("/archived/private")).length > 0, true)
    })
  }
})

test("channel type conversion exact desired no-op is record-free and never requests confirmation coordination or PATCH", async context => {
  for (const reverse of [false, true]) {
    await context.test(String(reverse), async child => {
      const target = await fixture(child, { reverse, noOp: true })
      const plan = await target.service.planChannelTypeConversion(target.request)
      assert.equal(plan.writeRequired, false)
      const result = await target.service.executeChannelTypeConversion(target.request, plan.digest)
      assert.equal(result.status, "already-current")
      assert.equal(result.responseMatched, false)
      assert.equal(result.activityId, null)
      assert.equal(target.counters().writes, 0)
      assert.equal(target.counters().coordinated, 0)
      assert.equal(await target.receipt(), undefined)
      await assert.rejects(readFile(target.logPath), { code: "ENOENT" })
    })
  }
})

test("channel type conversion requires NEWS rather than Community and every local dependency permission", async context => {
  for (const options of [{ noNews: true }, { permissions: AUTHORITY & ~P.VIEW_CHANNEL }, { permissions: AUTHORITY & ~P.MANAGE_CHANNELS },
    { permissions: AUTHORITY & ~P.READ_MESSAGE_HISTORY }, { permissions: AUTHORITY & ~P.MANAGE_THREADS }, { permissions: AUTHORITY & ~P.MANAGE_WEBHOOKS }, { archiveHasMore: true }]) {
    await context.test(JSON.stringify(options, (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value), async child => {
      const target = await fixture(child, options)
      await safeConversionFailure(target.service.planChannelTypeConversion(target.request))
      assert.equal(target.counters().writes, 0)
      assert.equal(await target.receipt(), undefined)
    })
  }
})

test("channel type conversion rejects incoming followers only on forward conversion and retains explicit unknown history coverage", async context => {
  const forward = await fixture(context, { follower: true })
  await safeConversionFailure(forward.service.planChannelTypeConversion(forward.request))
  assert.equal(forward.counters().writes, 0)
  await context.test("reverse accepts existing Incoming follower identity", async child => {
    const target = await fixture(child, { follower: true, reverse: true })
    const plan = await target.service.planChannelTypeConversion(target.request)
    assert.equal(plan.dependencies.incomingFollowerCount, 1)
    assert.equal(plan.outboundFollowers, "unobserved")
    assert.equal((await target.service.executeChannelTypeConversion(target.request, plan.digest)).status, "completed")
  })
  await context.test("newly visible historical private thread is not silently certified", async child => {
    const target = await fixture(child, { reverse: true, newAccessiblePrivate: true })
    const plan = await target.service.planChannelTypeConversion(target.request)
    assert.equal(plan.dependencies.observedThreadCount, 2)
    await safeConversionFailure(target.service.executeChannelTypeConversion(target.request, plan.digest))
    assert.equal(target.counters().writes, 1)
    assert.equal((await target.receipt())?.status, "uncertain")
    await assertConversionQuarantine(target, 3)
  })
})

test("channel type conversion repeats full postpending identities NEWS authority management threads and minimized webhook evidence", async context => {
  for (const pending of ["NEWS", "roles", "timeout", "thread", "webhook", "management", "identity"] as const) {
    await context.test(pending, async child => {
      const target = await fixture(child, { pending })
      const plan = await target.service.planChannelTypeConversion(target.request)
      await safeConversionFailure(target.service.executeChannelTypeConversion(target.request, plan.digest))
      assert.equal(target.counters().writes, 0)
      assert.equal((await target.receipt())?.status, "failed")
      assert.equal((await target.coordinator.list()).claims.length, 0)
    })
  }
})

test("channel type conversion requires complete matching PATCH before any readback or newer Gateway rescue", async context => {
  for (const failure of ["response-type", "response-position", "response-policy", "response-management", "response204"] as const) {
    await context.test(failure, async child => {
      const target = await fixture(child, { failure })
      const plan = await target.service.planChannelTypeConversion(target.request)
      await safeConversionFailure(target.service.executeChannelTypeConversion(target.request, plan.digest))
      assert.equal(target.counters().writes, 1)
      assert.equal(target.counters().postReads, 0)
      assert.equal((await target.receipt())?.status, "uncertain")
      await assertConversionQuarantine(target, 3)
    })
  }
})

test("channel type conversion treats lost or changed dependencies management positions and sticky continuity as uncertain", async context => {
  for (const failure of ["readback403", "thread", "new-thread", "webhook", "survivor", "position", "transient"] as const) {
    await context.test(failure, async child => {
      const target = await fixture(child, { failure, root: failure === "position" })
      const plan = await target.service.planChannelTypeConversion(target.request)
      await safeConversionFailure(target.service.executeChannelTypeConversion(target.request, plan.digest))
      assert.equal(target.counters().writes, 1)
      assert.equal((await target.receipt())?.status, "uncertain")
      await assertConversionQuarantine(target, failure === "position" ? 2 : 3)
    })
  }
})

test("channel type conversion one-shot provider outcomes never retry and retain restart intersections when ambiguous", async context => {
  for (const failure of [403, 408, 429, 503] as const) {
    await context.test(String(failure), async child => {
      const target = await fixture(child, { failure })
      const plan = await target.service.planChannelTypeConversion(target.request)
      await safeConversionFailure(target.service.executeChannelTypeConversion(target.request, plan.digest))
      assert.equal(target.counters().writes, 1)
      assert.equal(target.counters().postReads, 0)
      assert.equal((await target.receipt())?.status, failure === 403 ? "failed" : "uncertain")
      if (failure !== 403) await assertConversionQuarantine(target, 3)
    })
  }
})

test("channel type conversion never adopts returned FIRST LAST or completion foreign receipts", async context => {
  for (const receipt of ["returned", "pending", "last", "completion"] as const) {
    await context.test(receipt, async child => {
      const target = await fixture(child, { receipt })
      const plan = await target.service.planChannelTypeConversion(target.request)
      await safeConversionFailure(target.service.executeChannelTypeConversion(target.request, plan.digest))
      assert.equal(target.counters().writes, receipt === "completion" ? 1 : 0)
      assert.equal(target.counters().finishes, 0)
      assert.equal((await target.receipt())?.status, "pending")
      await assertConversionQuarantine(target, 3)
    })
  }
})

test("channel type conversion binds captured facade request runtime pins and original native LAST abort", async context => {
  const target = await fixture(context, { mutateOnCoordinate: true, runtimePins: true })
  const plan = await target.service.planChannelTypeConversion(target.request)
  const result = await target.service.executeChannelTypeConversion(target.request, plan.digest)
  assert.equal(result.toType, 5)
  assert.equal(result.operationKeyHash, operationKeyHash(KEY))
  await context.test("abort after LAST", async child => {
    const target = await fixture(child)
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const plan = await target.service.planChannelTypeConversion(target.request, options)
    target.setOnLast(() => { controller.abort(new Error(REMAINDER)); Reflect.deleteProperty(options, "signal") })
    await safeConversionFailure(target.service.executeChannelTypeConversion(target.request, plan.digest, options))
    assert.equal(target.counters().lastReads, 1)
    assert.equal(target.counters().writes, 0)
    assert.equal((await target.receipt())?.status, "failed")
  })
})


test("channel type conversion proves exact descendant read scope before reservation or mutation", async context => {
  const excluded = await fixture(context, { exactThreadReads: true })
  await assert.rejects(excluded.service.planChannelTypeConversion(excluded.request))
  assert.equal(excluded.counters().writes, 0)
  assert.equal(await excluded.receipt(), undefined)
  await assert.rejects(readFile(excluded.logPath), { code: "ENOENT" })
  for (const reverse of [false, true]) {
    await context.test(reverse ? "explicit announcement descendants" : "explicit text descendants", async child => {
      const target = await fixture(child, { exactThreadReads: true, includeObservedThreads: true, reverse })
      const plan = await target.service.planChannelTypeConversion(target.request)
      const result = await target.service.executeChannelTypeConversion(target.request, plan.digest)
      assert.equal(result.status, "completed")
      assert.equal(result.threadPreservationMatched, true)
      assert.equal(target.counters().writes, 1)
    })
  }
})


test("channel type conversion inherited descendant reads use only the allowed parent in both directions", async context => {
  for (const reverse of [false, true]) {
    await context.test(String(reverse), async child => {
      const target = await fixture(child, { inheritedScopedThreadReads: true, reverse })
      assert.equal(target.config.allowedChannelIds.has(THREAD_PUBLIC), false)
      const plan = await target.service.planChannelTypeConversion(target.request)
      assert.equal((await target.service.executeChannelTypeConversion(target.request, plan.digest)).status, "completed")
      assert.equal(target.counters().writes, 1)
    })
  }
})

test("channel type conversion rechecks exact descendant read policy after pending before dispatch", async context => {
  const target = await fixture(context, { exactThreadReads: true, includeObservedThreads: true, pending: "thread-scope" })
  const plan = await target.service.planChannelTypeConversion(target.request)
  await safeConversionFailure(target.service.executeChannelTypeConversion(target.request, plan.digest))
  assert.equal(target.counters().writes, 0)
  assert.equal((await target.receipt())?.status, "failed")
  assert.equal((await target.coordinator.list()).claims.length, 0)
})
