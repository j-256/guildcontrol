import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog, type ActivityStore } from "../src/activity-log.js"
import type { ChannelMoveSyncRequest } from "../src/channel-move-sync-service.js"
import { DISCORD_CHANNEL_FLAGS } from "../src/constants.js"
import { DiscordClient } from "../src/discord-client.js"
import { GatewayChannelLayoutStore, type GatewayChannelLayoutSource } from "../src/gateway-channel-layout.js"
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
const MEMBER = "400000000000000002"
const CHILD = "500000000000000001"
const SOURCE = "500000000000000002"
const DEST = "500000000000000003"
const SURVIVOR = "500000000000000004"
const OPAQUE = "500000000000000005"
const LABEL = "private-move-sync-label-marker"
const PROFILE = "private-move-sync-profile-marker"
const REMAINDER = "private-move-sync-remainder-marker"
const HIDDEN = "private-move-sync-hidden-marker"
const REASON = "private move sync review reason"
const KEY = "channel-move-sync-integration-key"
const PERMISSIONS = P.VIEW_CHANNEL | P.MANAGE_CHANNELS | P.MANAGE_ROLES | P.SEND_MESSAGES | P.CONNECT
const FRESH = ["application", "user", "guild", "member", "roles", "child", "destination", "inventory"]
let nextGuild = 910000000000001000n

type Failure = "response-parent" | "response-position" | "response-policy" | "response-management" | "response-principal" | "response-bit" | "response204" | "readback403" | "readback400" | "destination-race" | "survivor-management" | "source-management" | "opaque-topology" | "position" | "transient" | "unavailable" | "resume" | "missed" | "reentrant" | 400 | 403 | 408 | 429 | 503
type Pending = "identity" | "permission" | "timeout" | "source" | "destination" | "policy" | "unknown" | "position"
interface Options {
  type?: 0 | 2 | 5 | 13 | 15 | 16
  rootSource?: boolean
  categoryMovementOnly?: boolean
  preflightPrivate?: boolean
  sameParent?: boolean
  equalPolicy?: boolean
  emptyDestination?: boolean
  protectedMember?: boolean
  hiddenChildren?: number
  failure?: Failure
  pending?: Pending
  receipt?: "returned" | "pending" | "last" | "completion"
  receiptMutation?: "extra" | "timestamp"
  pendingAuditFailure?: boolean
  completionAuditFailure?: boolean
  completionReceiptFailure?: boolean
  mutateOnCoordinate?: boolean
  runtimePins?: boolean
  disabled?: boolean
  wrongScope?: boolean
  permissions?: bigint
  childDeny?: bigint
  destinationDeny?: bigint
  destinationAllow?: bigint
}

async function fixture(context: test.TestContext, options: Options = {}) {
  const guild = String(++nextGuild)
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-channel-move-sync-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  let globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  context.after(() => assert.equal(globalCalls, 0))
  const disk = new FileOperationStore(join(root, "operations"))
  const logPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(logPath)
  const rows = options.emptyDestination ? [] : [{ id: guild, type: 0, allow: (options.destinationAllow ?? P.SEND_MESSAGES).toString(), deny: (options.destinationDeny ?? 0n).toString() }]
  if (options.categoryMovementOnly) rows.push({ id: BOT, type: 1, allow: P.MANAGE_CHANNELS.toString(), deny: "0" })
  const destination: DiscordChannel = { id: DEST, guild_id: guild, type: 4, parent_id: null, position: 1, flags: 0, name: `${LABEL}-destination`, permission_overwrites: structuredClone(rows) }
  const source: DiscordChannel = { id: SOURCE, guild_id: guild, type: 4, parent_id: null, position: 0, flags: 0, name: `${LABEL}-source`, permission_overwrites: [] }
  const child: DiscordChannel = { id: CHILD, guild_id: guild, type: options.type ?? 0, parent_id: options.sameParent ? DEST : options.rootSource ? null : SOURCE,
    position: 2, flags: 0, name: `${LABEL}-child`, topic: `${LABEL}-topic`, nsfw: false,
    permission_overwrites: options.equalPolicy ? structuredClone(rows) : [{ id: MEMBER, type: 1, allow: "0", deny: (options.childDeny ?? P.SEND_MESSAGES).toString() }] }
  if (options.categoryMovementOnly) {
    source.permission_overwrites!.push({ id: BOT, type: 1, allow: P.MANAGE_CHANNELS.toString(), deny: "0" })
    child.permission_overwrites!.push({ id: BOT, type: 1, allow: P.MANAGE_CHANNELS.toString(), deny: "0" })
  }
  const survivor: DiscordChannel = { id: SURVIVOR, guild_id: guild, type: 0, parent_id: SOURCE, position: 3, flags: 0, name: `${LABEL}-survivor`, permission_overwrites: [], private_unknown: { marker: REMAINDER } } as DiscordChannel
  const opaque: DiscordChannel = { id: OPAQUE, guild_id: guild, type: 99, parent_id: null, position: 4, flags: 0, name: HIDDEN, private_unknown: REMAINDER } as DiscordChannel
  const channels = [source, destination, child, survivor, opaque]
  const hidden = Array.from({ length: options.hiddenChildren ?? 0 }, (_, index) => ({ id: String(600000000000000000n + BigInt(index)), guild_id: guild, type: 99,
    parent_id: DEST, position: index + 10, flags: DISCORD_CHANNEL_FLAGS.channelObfuscated, name: HIDDEN, private_unknown: REMAINDER }))
  const gateway = new GatewayChannelLayoutStore({ enabled: true, guildIds: new Set([guild]) })
  assert.equal(gateway.ingestDispatch("GUILD_CREATE", { id: guild, channels: [...channels, ...hidden] }), true)
  assert.equal(gateway.getChannelLayout(guild).complete, true)
  let pending = false
  let writes = 0
  let postReads = 0
  let finishes = 0
  let lastReads = 0
  let coordinated = 0
  let changedIdentity = false
  let changedPermission = false
  let timedOut = false
  let onLast: (() => void) | undefined
  let watchSubscribed = false
  let dropped = false
  let reenter = false
  const calls: Array<{ method: string; path: string }> = []
  const bodies: unknown[] = []
  const fresh = new Set<string>()
  const allFresh = () => FRESH.every(name => fresh.has(name)) && (child.parent_id === null || options.sameParent || fresh.has("source"))
  const layoutSource: GatewayChannelLayoutSource = {
    layoutEnabled: true,
    getChannelLayout(id) {
      if (reenter) { reenter = false; gateway.ingestDispatch("CHANNEL_UPDATE", child) }
      return gateway.getChannelLayout(id)
    },
    getChannelLayoutStatus: gateway.getChannelLayoutStatus.bind(gateway),
    subscribeChannelLayouts(listener) {
      watchSubscribed = true
      const close = gateway.subscribeChannelLayouts(id => {
        if (options.failure === "missed" && writes > 0 && !dropped) { dropped = true; return }
        listener(id)
      })
      return () => { watchSubscribed = false; close() }
    },
  }
  function mutateReceipt(value: OperationReceipt): OperationReceipt {
    if (options.receiptMutation === "extra") return { ...value, extra: REMAINDER } as unknown as OperationReceipt
    if (options.receiptMutation === "timestamp") return { ...value, timestamp: "2000-01-01T00:00:00.000Z" }
    return { ...value, timestamp: "2000-01-01T00:00:00.000Z", extra: REMAINDER } as unknown as OperationReceipt
  }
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
      if (pending && writes === 0 && allFresh() && lastReads === 0) { lastReads++; onLast?.() }
      if (value && (pending && options.receipt === "pending" || pending && allFresh() && options.receipt === "last" || writes > 0 && options.receipt === "completion")) return mutateReceipt(value)
      return value
    },
    async reserve(receipt) {
      const value = await disk.reserve(receipt)
      return value.created && options.receipt === "returned" ? { created: true, receipt: options.receiptMutation ? mutateReceipt(value.receipt) : { ...value.receipt, guildId: OWNER } as OperationReceipt } : value
    },
    async finish(receipt) {
      finishes++
      if (options.completionReceiptFailure && receipt.status === "completed") throw new Error(REMAINDER)
      await disk.finish(receipt)
    },
  }
  const activity: ActivityStore = {
    async append(entry) {
      await log.append(entry)
      if (entry.status === "completed" && options.completionAuditFailure) throw new Error(REMAINDER)
      if (entry.status !== "pending") return
      pending = true
      fresh.clear()
      if (options.pending === "identity") changedIdentity = true
      if (options.pending === "permission") changedPermission = true
      if (options.pending === "timeout") timedOut = true
      if (options.pending === "source") source.name = `${LABEL}-changed`
      if (options.pending === "destination") destination.name = `${LABEL}-changed`
      if (options.pending === "policy") destination.permission_overwrites = []
      if (options.pending === "unknown") Object.assign(survivor, { private_unknown: { marker: `${REMAINDER}-changed` } })
      if (options.pending === "position") { child.position = 3; gateway.ingestDispatch("CHANNEL_UPDATE", child) }
      if (options.pendingAuditFailure) throw new Error(REMAINDER)
    },
    list: log.list.bind(log),
  }
  const expectedBody = { parent_id: DEST, permission_overwrites: structuredClone(rows).sort((left, right) => BigInt(left.id) < BigInt(right.id) ? -1 : 1) }
  const client = new DiscordClient({ apiBaseUrl: "https://move-sync.invalid/api/v10", token: "synthetic-channel-move-sync-token", maxRetries: 2,
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.hostname, "move-sync.invalid")
      assert.equal(init?.redirect, "error")
      const path = url.pathname.replace("/api/v10", "")
      const method = init?.method ?? "GET"
      calls.push({ method, path })
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
      const mark = (name: string) => { if (pending) fresh.add(name) }
      if (path === "/applications/@me") { mark("application"); return json({ id: changedIdentity ? OWNER : APP, bot: { id: BOT, bot: true, username: PROFILE }, name: PROFILE, description: "" }) }
      if (path === "/users/@me") { mark("user"); return json({ id: BOT, bot: true, username: PROFILE }) }
      if (path === `/guilds/${guild}`) { mark("guild"); return json({ id: guild, owner_id: OWNER, name: PROFILE, features: [] }) }
      if (path === `/guilds/${guild}/members/${BOT}`) { mark("member"); return json({ user: { id: BOT, bot: true, system: false, username: PROFILE }, roles: [ROLE], pending: false, communication_disabled_until: timedOut ? "2099-01-01T00:00:00Z" : null }) }
      if (path === `/guilds/${guild}/roles`) { mark("roles"); if (options.preflightPrivate) return json({ code: PROFILE, message: REMAINDER }, 403); return json([{ id: guild, name: "@everyone", permissions: "0", position: 0, managed: false }, { id: ROLE, name: PROFILE, permissions: (changedPermission ? P.VIEW_CHANNEL : options.permissions ?? PERMISSIONS).toString(), position: 10, managed: false }]) }
      if (path === `/guilds/${guild}/channels`) { mark("inventory"); if (writes) postReads++; return json(channels) }
      if (path === `/channels/${CHILD}` && method === "PATCH") {
        writes++
        assert.equal(allFresh(), true)
        assert.equal(lastReads, 1)
        assert.equal(watchSubscribed, true)
        assert.equal(decodeURIComponent(new Headers(init?.headers).get("X-Audit-Log-Reason") ?? ""), REASON)
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        assert.deepEqual(body, expectedBody)
        bodies.push(body)
        if (typeof options.failure === "number") return json({ code: 50013, message: REMAINDER, retry_after: 0.001 }, options.failure)
        child.parent_id = DEST
        child.permission_overwrites = structuredClone(rows)
        if (options.failure === "position") child.position = 3
        if (options.failure === "reentrant") reenter = true
        gateway.ingestDispatch("CHANNEL_UPDATE", child)
        if (options.failure === "missed") gateway.ingestDispatch("CHANNEL_UPDATE", child)
        if (options.failure === "transient") {
          survivor.position = 19
          gateway.ingestDispatch("CHANNEL_UPDATE", survivor)
          survivor.position = 3
          gateway.ingestDispatch("CHANNEL_UPDATE", survivor)
        }
        if (options.failure === "unavailable") { gateway.ingestDispatch("GUILD_DELETE", { id: guild, unavailable: true }); gateway.ingestDispatch("GUILD_CREATE", { id: guild, channels: [...channels, ...hidden] }) }
        if (options.failure === "resume") { gateway.suspendForResume(); gateway.confirmResume() }
        if (options.failure === "destination-race") destination.permission_overwrites = []
        if (options.failure === "source-management") source.topic = REMAINDER
        if (options.failure === "opaque-topology") { opaque.parent_id = DEST; gateway.ingestDispatch("CHANNEL_UPDATE", opaque) }
        if (options.failure === "survivor-management") survivor.topic = `${LABEL}-changed`
        if (options.failure === "response204") return new Response(null, { status: 204 })
        const response = structuredClone(child)
        if (options.failure === "response-parent") response.parent_id = SOURCE
        if (options.failure === "response-position") response.position = 3
        if (options.failure === "response-policy") response.permission_overwrites = []
        if (options.failure === "response-principal") response.permission_overwrites = [{ id: ROLE, type: 0, allow: P.SEND_MESSAGES.toString(), deny: "0" }]
        if (options.failure === "response-bit") response.permission_overwrites = [{ id: guild, type: 0, allow: P.CONNECT.toString(), deny: "0" }]
        if (options.failure === "response-management") response.topic = `${LABEL}-changed`
        return json(response)
      }
      if (method === "GET" && path.startsWith("/channels/")) {
        const id = path.slice("/channels/".length)
        mark(id === CHILD ? "child" : id === DEST ? "destination" : "source")
        if (writes) {
          postReads++
          if (options.failure === "readback403" || options.failure === "readback400") return json({ code: 50013, message: REMAINDER }, Number(options.failure.slice(-3)))
        }
        const value = channels.find(channel => channel.id === id)
        assert.ok(value)
        return json(value)
      }
      throw new Error("Unexpected synthetic move-sync route")
    },
  })
  const config = loadFixtureConfig({ token: "synthetic-channel-move-sync-token", gateway: { enabled: true },
    capabilities: { channelOrderingAudit: true, channelOrderingChanges: true, permissionSyncs: true, channelMoveSyncChanges: !options.disabled },
    scopes: { channelOrderingGuildIds: [guild], permissionSyncChannelIds: [CHILD], channelMoveSyncCategoryIds: [options.wrongScope ? SOURCE : DEST], protectedUserIds: options.protectedMember ? [MEMBER] : [] },
    readScope: { guildIds: [guild] }, storage: { auditFile: logPath } })
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), store)
  const request: ChannelMoveSyncRequest = { guildId: guild, channelId: CHILD, destinationCategoryId: DEST,
    acknowledgeReparenting: true, acknowledgeOverwriteReplacement: true, acknowledgeFutureParentPropagation: true, acknowledgeConcurrentPermissionChangesStopped: true,
    auditReason: REASON, operationKey: KEY }
  const service = new ConnectorService({ config, client, gateway: layoutSource, activityStore: activity, operationStore: store,
    channelMoveSyncOptions: { planKey: new Uint8Array(32).fill(31), verificationTimeoutMs: 100,
      ...(options.runtimePins ? { expectedApplicationId: OWNER, expectedBotId: OWNER } : {}) },
    writeCoordinator: { run(intent, operation, runOptions) {
      coordinated++
      if (options.mutateOnCoordinate) { request.destinationCategoryId = SOURCE; request.auditReason = REMAINDER; request.operationKey = REMAINDER }
      return coordinator.run(intent, operation, runOptions)
    } },
  })
  return { guild, root, service, request, disk, store, coordinator, logPath, gateway, channels, child, source, destination, survivor, config,
    counters: () => ({ writes, postReads, finishes, lastReads, coordinated, globalCalls, calls: calls.length }), bodies, calls,
    setOnLast(callback: () => void) { onLast = callback },
    receipt: () => disk.get("channel-move-sync", operationKeyHash(KEY)),
  }
}

test("combined move sync composes real HTTP Gateway audit receipts and coordination", async context => {
  const target = await fixture(context)
  const plan = await target.service.planChannelMoveSync(target.request)
  assert.equal(plan.channel.parentId, SOURCE)
  assert.equal(plan.destinationCategory.id, DEST)
  assert.equal(plan.policy.structuralOnly, true)
  assert.ok(plan.policy.changedMemberIds.includes(MEMBER))
  assert.equal(JSON.stringify(plan).includes(REMAINDER), false)
  assert.equal(JSON.stringify(plan).includes(HIDDEN), false)
  const result = await target.service.executeChannelMoveSync(target.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.responseMatched, true)
  assert.equal(result.managementMatched, true)
  assert.equal(target.counters().writes, 1)
  assert.ok(target.counters().postReads > 0)
  assert.equal((await target.coordinator.list()).claims.length, 0)
  assert.equal((await target.receipt())?.status, "completed")
  const durable = JSON.stringify(await target.receipt()) + await readFile(target.logPath, "utf8")
  for (const marker of [LABEL, PROFILE, REMAINDER, HIDDEN, REASON, KEY, MEMBER, "permission_overwrites"]) assert.equal(durable.includes(marker), false)
})

async function safeFailure(operation: Promise<unknown>): Promise<void> {
  await assert.rejects(operation, error => {
    let current: unknown = error
    for (let index = 0; current && index < 6; index++) {
      assert.doesNotMatch(String(current), /private-move-sync|private move sync review/u)
      assert.doesNotMatch(JSON.stringify(current), /private-move-sync|private move sync review/u)
      current = current instanceof Error ? current.cause : undefined
    }
    return true
  })
}

async function assertQuarantined(target: Awaited<ReturnType<typeof fixture>>, count: number): Promise<void> {
  const restarted = new FileWriteCoordinator(join(target.root, "coordination"), target.disk, { processAlive: () => false })
  const retained = await restarted.list()
  assert.equal(retained.claims.length, 1)
  assert.equal(retained.claims[0]?.targets.length, count)
  let callbacks = 0
  const intent: WriteCoordinationIntent = {
    kind: "channel-ordering", operationKeyHash: operationKeyHash("different-move-sync-operation"), planDigest: `hmac-sha256:${"b".repeat(64)}`,
    targets: [writeGuildCollectionTarget("channels", target.guild)],
  }
  await assert.rejects(restarted.run(intent, async () => { callbacks++; return { status: "completed" } }), { name: "WriteCoordinationQuarantinedError" })
  for (const id of [CHILD, DEST, ...(count === 4 ? [SOURCE] : [])]) {
    const exact: WriteCoordinationIntent = { ...intent, kind: "channel-metadata-change", targets: [writeResourceTarget("channel", id)] }
    await assert.rejects(restarted.run(exact, async () => { callbacks++; return { status: "completed" } }), { name: "WriteCoordinationQuarantinedError" })
  }
  assert.equal(callbacks, 0)
}

test("combined move sync supports every selected child type and root or empty category copying", async context => {
  for (const type of [0, 2, 5, 13, 15, 16] as const) {
    await context.test(String(type), async child => {
      const target = await fixture(child, { type, rootSource: true, emptyDestination: true })
      const plan = await target.service.planChannelMoveSync(target.request)
      assert.equal(plan.sourceCategory, null)
      assert.deepEqual(plan.policy.after, [])
      const result = await target.service.executeChannelMoveSync(target.request, plan.digest)
      assert.equal(result.status, "completed")
      assert.deepEqual(target.bodies, [{ parent_id: DEST, permission_overwrites: [] }])
      assert.equal(target.counters().writes, 1)
    })
  }
})

test("combined move sync distinguishes parent movement policy changes and exact record-free no-op", async context => {
  for (const variant of [{ sameParent: true }, { equalPolicy: true }, { sameParent: true, equalPolicy: true }]) {
    await context.test(JSON.stringify(variant), async child => {
      const target = await fixture(child, variant)
      const plan = await target.service.planChannelMoveSync(target.request)
      const noOp = !!variant.sameParent && !!variant.equalPolicy
      assert.equal(plan.writeRequired, !noOp)
      const result = await target.service.executeChannelMoveSync(target.request, plan.digest)
      assert.equal(result.status, noOp ? "already-current" : "completed")
      assert.equal(target.counters().writes, noOp ? 0 : 1)
      assert.equal(target.counters().coordinated, noOp ? 0 : 1)
      if (noOp) {
        assert.equal(result.activityId, null)
        assert.equal(await target.receipt(), undefined)
        assert.equal((await target.coordinator.list()).claims.length, 0)
        await assert.rejects(readFile(target.logPath), { code: "ENOENT" })
      }
    })
  }
})

test("combined move sync refuses protected deny removal and every distinct authority requirement", async context => {
  const variants: Options[] = [
    { protectedMember: true }, { disabled: true }, { wrongScope: true },
    { childDeny: P.VIEW_CHANNEL }, { destinationDeny: P.VIEW_CHANNEL },
    { destinationDeny: P.MANAGE_ROLES }, { permissions: PERMISSIONS & ~P.MANAGE_ROLES },
    { destinationAllow: P.MANAGE_WEBHOOKS },
  ]
  for (const options of variants) {
    await context.test(JSON.stringify(options, (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value), async child => {
      const target = await fixture(child, options)
      if (options.destinationAllow === P.MANAGE_WEBHOOKS) target.destination.permission_overwrites!.push({ id: BOT, type: 1, allow: "0", deny: P.MANAGE_WEBHOOKS.toString() })
      if (options.childDeny) target.child.permission_overwrites = [{ id: BOT, type: 1, allow: "0", deny: options.childDeny.toString() }]
      await safeFailure(target.service.planChannelMoveSync(target.request))
      assert.equal(target.counters().writes, 0)
      assert.equal(await target.receipt(), undefined)
    })
  }
})

test("combined move sync counts hidden opaque destination children without exposing their metadata", async context => {
  const full = await fixture(context, { hiddenChildren: 50 })
  await safeFailure(full.service.planChannelMoveSync(full.request))
  assert.equal(full.counters().writes, 0)
  await context.test("one remaining slot", async child => {
    const target = await fixture(child, { hiddenChildren: 49 })
    const plan = await target.service.planChannelMoveSync(target.request)
    assert.equal(plan.capacity.destinationChildrenBefore, 49)
    assert.equal(plan.capacity.destinationChildrenAfter, 50)
    assert.equal(plan.layout.obfuscatedChannelCount, 49)
    assert.ok(plan.managementCoverage.opaqueTopologyCount >= 50)
    assert.doesNotMatch(JSON.stringify(plan), /private-move-sync-hidden|private-move-sync-remainder/u)
    assert.equal((await target.service.executeChannelMoveSync(target.request, plan.digest)).status, "completed")
  })
})

test("combined move sync repeats all identity permission management and private-value evidence after pending", async context => {
  for (const pending of ["identity", "permission", "timeout", "source", "destination", "policy", "unknown", "position"] as const) {
    await context.test(pending, async child => {
      const target = await fixture(child, { pending })
      const plan = await target.service.planChannelMoveSync(target.request)
      await safeFailure(target.service.executeChannelMoveSync(target.request, plan.digest))
      assert.equal(target.counters().writes, 0)
      assert.equal((await target.receipt())?.status, "failed")
      assert.equal((await target.coordinator.list()).claims.length, 0)
    })
  }
})

test("combined move sync snapshots facade intent before coordination and rejects hostile capture without callbacks", async context => {
  const target = await fixture(context, { mutateOnCoordinate: true, runtimePins: true })
  const plan = await target.service.planChannelMoveSync(target.request)
  assert.equal((await target.service.executeChannelMoveSync(target.request, plan.digest)).status, "completed")
  assert.equal((await target.receipt())?.operationKeyHash, operationKeyHash(KEY))
  await context.test("request and options accessors", async child => {
    const other = await fixture(child)
    let callbacks = 0
    const hostile = { ...other.request }
    Object.defineProperty(hostile, "destinationCategoryId", { enumerable: true, get() { callbacks++; return DEST } })
    await assert.rejects(async () => other.service.planChannelMoveSync(hostile))
    const hostileOptions = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
    await assert.rejects(async () => other.service.planChannelMoveSync(other.request, hostileOptions))
    assert.equal(callbacks, 0)
    assert.equal(other.counters().calls, 0)
  })
})

test("combined move sync requires full returned and last own pending receipts and never finishes foreign evidence", async context => {
  for (const receipt of ["returned", "pending", "last", "completion"] as const) {
    await context.test(receipt, async child => {
      const target = await fixture(child, { receipt })
      const plan = await target.service.planChannelMoveSync(target.request)
      await safeFailure(target.service.executeChannelMoveSync(target.request, plan.digest))
      assert.equal(target.counters().writes, receipt === "completion" ? 1 : 0)
      assert.equal(target.counters().finishes, 0)
      assert.equal((await target.receipt())?.status, "pending")
      await assertQuarantined(target, 4)
    })
  }
})

test("combined move sync LAST receipt is followed by original native cancellation without provider callback", async context => {
  const target = await fixture(context)
  const controller = new AbortController()
  const options = { signal: controller.signal }
  const plan = await target.service.planChannelMoveSync(target.request, options)
  target.setOnLast(() => { controller.abort(new Error(REMAINDER)); Reflect.deleteProperty(options, "signal") })
  await safeFailure(target.service.executeChannelMoveSync(target.request, plan.digest, options))
  assert.equal(target.counters().lastReads, 1)
  assert.equal(target.counters().writes, 0)
  assert.equal((await target.receipt())?.status, "failed")
})

test("combined move sync validates complete PATCH evidence before GET or healthy Gateway rescue", async context => {
  for (const failure of ["response-parent", "response-position", "response-policy", "response-management", "response-principal", "response-bit", "response204"] as const) {
    await context.test(failure, async child => {
      const target = await fixture(child, { failure })
      const plan = await target.service.planChannelMoveSync(target.request)
      await safeFailure(target.service.executeChannelMoveSync(target.request, plan.digest))
      assert.equal(target.counters().writes, 1)
      assert.equal(target.counters().postReads, 0)
      assert.equal((await target.receipt())?.status, "uncertain")
      await assertQuarantined(target, 4)
    })
  }
})

test("combined move sync preserves policy principals raw positions survivors and continuity after ACK", async context => {
  for (const failure of ["readback403", "readback400", "destination-race", "survivor-management", "source-management", "opaque-topology", "position", "transient", "unavailable", "resume", "missed", "reentrant"] as const) {
    await context.test(failure, async child => {
      const target = await fixture(child, { failure, rootSource: failure === "position" })
      const plan = await target.service.planChannelMoveSync(target.request)
      await safeFailure(target.service.executeChannelMoveSync(target.request, plan.digest))
      assert.equal(target.counters().writes, 1)
      assert.equal((await target.receipt())?.status, "uncertain")
      await assertQuarantined(target, failure === "position" ? 3 : 4)
    })
  }
})

test("combined move sync never retries ambiguous provider outcomes and retains durable intersections", async context => {
  for (const failure of [400, 403, 408, 429, 503] as const) {
    await context.test(String(failure), async child => {
      const target = await fixture(child, { failure })
      const plan = await target.service.planChannelMoveSync(target.request)
      await safeFailure(target.service.executeChannelMoveSync(target.request, plan.digest))
      assert.equal(target.counters().writes, 1)
      assert.equal(target.counters().postReads, 0)
      const definitive = failure === 400 || failure === 403
      assert.equal((await target.receipt())?.status, definitive ? "failed" : "uncertain")
      if (definitive) assert.equal((await target.coordinator.list()).claims.length, 0)
      else await assertQuarantined(target, 4)
    })
  }
})

test("combined move sync qualifies pending and terminal durable recording failures without replay", async context => {
  for (const variant of ["pendingAuditFailure", "completionReceiptFailure", "completionAuditFailure"] as const) {
    await context.test(variant, async child => {
      const target = await fixture(child, { [variant]: true })
      const plan = await target.service.planChannelMoveSync(target.request)
      await safeFailure(target.service.executeChannelMoveSync(target.request, plan.digest))
      assert.equal(target.counters().writes, variant === "pendingAuditFailure" ? 0 : 1)
      assert.equal((await target.receipt())?.status, variant === "pendingAuditFailure" ? "failed" : variant === "completionReceiptFailure" ? "pending" : "completed")
      if (variant === "completionReceiptFailure") await assertQuarantined(target, 4)
      if (variant === "completionAuditFailure") assert.equal((await target.coordinator.list()).claims.length, 0)
    })
  }
})


test("combined move sync accepts explicit source and destination category movement authority without a guild grant", async context => {
  const target = await fixture(context, { categoryMovementOnly: true, permissions: PERMISSIONS & ~P.MANAGE_CHANNELS })
  const plan = await target.service.planChannelMoveSync(target.request)
  assert.equal(plan.permission.guild.effectivePermissionNames.includes("MANAGE_CHANNELS"), false)
  assert.equal(plan.permission.sourceCategory?.effectivePermissionNames.includes("MANAGE_CHANNELS"), true)
  assert.equal(plan.permission.destinationCategory.effectivePermissionNames.includes("MANAGE_CHANNELS"), true)
  assert.equal((await target.service.executeChannelMoveSync(target.request, plan.digest)).status, "completed")
})

test("combined move sync exact receipt proof separately binds unknown keys and timestamp at every ownership seam", async context => {
  for (const receipt of ["returned", "pending", "last", "completion"] as const) {
    for (const receiptMutation of ["extra", "timestamp"] as const) {
      await context.test(`${receipt}-${receiptMutation}`, async child => {
        const target = await fixture(child, { receipt, receiptMutation })
        const plan = await target.service.planChannelMoveSync(target.request)
        await safeFailure(target.service.executeChannelMoveSync(target.request, plan.digest))
        assert.equal(target.counters().writes, receipt === "completion" ? 1 : 0)
        assert.equal(target.counters().finishes, 0)
        assert.equal((await target.receipt())?.status, "pending")
        await assertQuarantined(target, 4)
      })
    }
  }
})

test("combined move sync sanitizes raw preflight errors and already-aborted requests make zero HTTP calls", async context => {
  const target = await fixture(context, { preflightPrivate: true })
  await safeFailure(target.service.planChannelMoveSync(target.request))
  assert.equal(target.counters().writes, 0)
  assert.equal(await target.receipt(), undefined)
  await context.test("original abort", async child => {
    const other = await fixture(child)
    const controller = new AbortController()
    controller.abort(new Error(REMAINDER))
    await safeFailure(other.service.planChannelMoveSync(other.request, { signal: controller.signal }))
    assert.equal(other.counters().calls, 0)
  })
})
