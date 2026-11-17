import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog, type ActivityStore } from "../src/activity-log.js"
import { DiscordClient } from "../src/discord-client.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import type { StageInstanceChangeRequest } from "../src/stage-instance-service.js"
import { FileWriteCoordinator, writeGuildCollectionTarget, writeResourceTarget } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const GUILD = "100000000000000001"
const CHANNEL = "200000000000000001"
const EVENT = "300000000000000001"
const STAGE = "400000000000000001"
const OWNER = "500000000000000001"
const NOW = "2026-11-17T10:00:00.000Z"
const KEY = "stage-event-real-composition-0001"
type Failure = "pending-metadata" | "pending-creator" | "response-association" | "response-shape" | "event-metadata" | "event-status" | "event-time" | "final-stage" | "rate-limit" | "delete-body" | "wrong-absence" | "post-receipt" | "coordinate-mutation" | "missing-pin"
type Options = { action?: "start" | "update" | "end"; failure?: Failure; notifications?: boolean; alternate?: boolean; terminal?: boolean; large?: boolean; noOp?: boolean }
async function fixture(options: Options = {}) {
  const action = options.action ?? "start"
  const scratch = await mkdtemp(join(tmpdir(), "guildcontrol-stage-event-integration-"))
  const root = await realpath(scratch)
  const stageRecord = (topic = "private-before-topic") => ({ id: STAGE, guild_id: GUILD, channel_id: CHANNEL, topic, privacy_level: 2, discoverable_disabled: true, guild_scheduled_event_id: EVENT })
  let current: ReturnType<typeof stageRecord> | null = action === "start" && !options.noOp ? null : stageRecord(options.noOp ? "private-reviewed-topic" : undefined)
  const event: Record<string, unknown> = { id: EVENT, guild_id: GUILD, channel_id: CHANNEL, name: "private-event-name", privacy_level: 2, entity_type: 1,
    entity_id: null, entity_metadata: null, status: options.terminal ? 4 : action === "start" ? 1 : 2,
    scheduled_start_time: "2026-01-01T12:00:00+00:00", scheduled_end_time: null, creator_id: BOT,
    description: options.large ? "x".repeat(150_000) : "private-description-marker", image: "private-image-hash-marker", recurrence_rule: null,
    guild_scheduled_event_exceptions: [], creator: { id: BOT, username: "private-creator-profile" }, user_count: 1,
    future_policy: { opaque: "private-unknown-marker", order: [1, 2] } }
  const logPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(logPath)
  const activity: ActivityStore = { async append(entry) {
    await log.append(entry)
    if (entry.status === "pending" && options.failure === "pending-metadata") event.description = "private-changed-before-write"
    if (entry.status === "pending" && options.failure === "pending-creator") event.creator_id = OWNER
  }, list: log.list.bind(log) }
  const disk = new FileOperationStore(join(root, "operations"))
  let writes = 0, stageReads = 0, eventReads = 0, forbidden = 0, reads = 0
  const sequence: string[] = []
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), disk)
  const originalGet = disk.get.bind(disk)
  if (options.failure === "post-receipt") disk.get = async (kind, hash) => {
    if (writes > 0) throw new Error("private-receipt-unavailable")
    return originalGet(kind, hash)
  }
  const store = disk
  const permissions = P.VIEW_CHANNEL | P.CONNECT | P.MANAGE_CHANNELS | P.MUTE_MEMBERS | P.MOVE_MEMBERS | P.CREATE_EVENTS | (options.notifications ? P.MENTION_EVERYONE : 0n)
  const fetchImplementation: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.hostname, "discord.invalid")
    const path = url.pathname.replace("/api/v10", "")
    const method = init?.method ?? "GET"
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
    const absent = () => json({ code: options.failure === "wrong-absence" && writes > 0 ? 10003 : 10067, message: "private-absence-message" }, 404)
    if (path.includes("scheduled-events") && method !== "GET") { forbidden++; throw new Error("Event mutation must never occur") }
    if (method === "GET") reads++
    if (path === "/applications/@me") return json({ id: APP, bot: { id: BOT, bot: true, username: "private-bot-name" }, name: "private-application-name", description: "" })
    if (path === "/users/@me") return json({ id: BOT, bot: true, username: "private-bot-name" })
    if (path === `/channels/${CHANNEL}`) return json({ id: CHANNEL, guild_id: GUILD, type: 13, name: "private-stage-channel", parent_id: null, permission_overwrites: [], flags: 0 })
    if (path === `/guilds/${GUILD}`) return json({ id: GUILD, name: "private-guild-name", owner_id: OWNER, features: ["COMMUNITY"] })
    if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, bot: true }, roles: [], communication_disabled_until: null, pending: false })
    if (path === `/guilds/${GUILD}/roles`) return json([{ id: GUILD, name: "private-everyone-name", permissions: permissions.toString(), position: 0, managed: false }])
    if (path === `/guilds/${GUILD}/scheduled-events/${EVENT}`) { eventReads++; sequence.push("event-read"); assert.equal(url.search, ""); return json(event) }
    if (path === `/stage-instances/${CHANNEL}` && method === "GET") {
      stageReads++; sequence.push("stage-read")
      if (writes > 0 && options.failure === "final-stage" && sequence.at(-2) === "event-read") return json({ ...current, topic: "private-final-drift" })
      return current ? json(current) : absent()
    }
    if (path === "/stage-instances" && method === "POST" || path === `/stage-instances/${CHANNEL}` && ["PATCH", "DELETE"].includes(method)) {
      writes++; sequence.push(method)
      if (options.failure === "rate-limit") return json({ code: 20028, message: "private-rate-limit-message" }, 429)
      if (method === "DELETE") current = null
      else {
        const body = JSON.parse(String(init?.body))
        assert.equal(body.topic, "private-reviewed-topic")
        if (method === "POST") {
          assert.equal(body.guild_scheduled_event_id, EVENT)
          assert.equal(body.privacy_level, 2)
          assert.equal(body.send_start_notification, options.notifications === true)
        } else assert.deepEqual(Object.keys(body), ["topic"])
        current = stageRecord(body.topic)
      }
      if (options.alternate) {
        if (action === "start") { event.status = 2; event.entity_id = STAGE; event.name = "private-reviewed-topic" }
        if (action === "update") event.name = "private-reviewed-topic"
        if (action === "end" && !options.terminal) event.status = 3
      }
      if (options.failure === "event-metadata") event.description = "private-unapproved-description"
      if (options.failure === "event-status") event.status = action === "end" && options.terminal ? 3 : 4
      if (options.failure === "event-time") event.scheduled_start_time = "2026-01-01T12:00:01+00:00"
      event.user_count = 99
      event.creator = { id: BOT, username: "private-changed-creator-profile" }
      if (method === "DELETE") {
        if (options.failure === "delete-body") return { status: 204, headers: new Headers(), text: async () => "private-illegal-delete-body" } as Response
        return new Response(null, { status: 204 })
      }
      if (options.failure === "response-association") return json({ ...current, guild_scheduled_event_id: null })
      if (options.failure === "response-shape") return json({ ...current, channel_id: undefined })
      return json(current)
    }
    forbidden++
    throw new Error("Unexpected synthetic Stage association route")
  }
  const client = new DiscordClient({ apiBaseUrl: "https://discord.invalid/api/v10", token: "offline-stage-association-token", fetchImplementation, maxRetries: 0 })
  const config = loadFixtureConfig({ token: "offline-stage-association-token", capabilities: { stageInstanceAudit: true, stageInstanceChanges: true, stageEventAssociations: true, scheduledEventAudit: true, ...(options.notifications ? { stageStartNotifications: true } : {}) },
    scopes: { stageChannelIds: [CHANNEL], stageEventIds: [EVENT], scheduledEventGuildIds: [GUILD] }, readScope: { guildIds: [GUILD] }, storage: { auditFile: logPath } })
  const actualConfig = options.failure === "missing-pin" ? { ...config, expectedApplicationId: undefined } : config
  const requestBase = { guildId: GUILD, channelId: CHANNEL, scheduledEventId: EVENT, acknowledgeScheduledEventEffects: true as const, operationKey: KEY, auditReason: "private-stage-reason" }
  const request: StageInstanceChangeRequest = action === "end" ? { ...requestBase, action: "end" }
    : action === "start" ? { ...requestBase, action: "start", topic: "private-reviewed-topic", sendStartNotification: options.notifications === true }
      : { ...requestBase, action: "update", topic: "private-reviewed-topic" }
  const service = new ConnectorService({ config: actualConfig, client, activityStore: activity, operationStore: store,
    writeCoordinator: { run(intent, operation, runOptions) {
      if (options.failure === "coordinate-mutation") {
        request.scheduledEventId = OWNER
        request.auditReason = "private-changed-reason"
        if (request.action !== "end") request.topic = "private-changed-topic"
      }
      return coordinator.run(intent, operation, runOptions)
    } }, stageEventAssociationOptions: { clock: () => new Date(NOW), planKey: new Uint8Array(32).fill(45), ...(options.failure === "missing-pin" ? { expectedApplicationId: APP } : {}) } })
  return { root, service, request, logPath, disk, coordinator, sequence, counters: () => ({ writes, stageReads, eventReads, forbidden, reads }), cleanup: () => rm(scratch, { recursive: true, force: true }) }
}

function tripwire(context: { after: (fn: () => void) => void }) {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => { calls++; throw new Error("Unexpected global network") }
  context.after(() => { globalThis.fetch = original; assert.equal(calls, 0) })
}

test("associated Stage actual client and stores verify finite preserve and alternate outcomes", async context => {
  tripwire(context)
  for (const action of ["start", "update", "end"] as const) for (const alternate of [false, true]) {
    await context.test(`${action}-${alternate}`, async child => {
      const target = await fixture({ action, alternate })
      child.after(target.cleanup)
      const plan = await target.service.planStageInstanceChange(target.request)
      assert.equal("mode" in plan && plan.mode, "scheduled-event")
      const result = await target.service.executeStageInstanceChange(target.request, plan.digest)
      assert.equal(result.status, "completed")
      assert.ok("mode" in result)
      assert.equal(result.eventCausationVerified, false)
      assert.equal(result.atomicCrossResourceSnapshot, false)
      assert.equal(target.counters().writes, 1)
      assert.equal(target.counters().forbidden, 0)
      assert.deepEqual(target.sequence.slice(-4), [action === "start" ? "POST" : action === "update" ? "PATCH" : "DELETE", "stage-read", "event-read", "stage-read"])
      assert.equal((await target.coordinator.list()).claims.length, 0)
      const persisted = JSON.stringify(await target.disk.get("stage-instance-change", operationKeyHash(KEY))) + await readFile(target.logPath, "utf8")
      assert.match(persisted, /scheduledEventId/u)
      for (const marker of ["private-", KEY, "rawRemainder", "eventEffects", "description", "image", "user_count", "creator"]) assert.equal(persisted.includes(marker), false)
      assert.doesNotMatch(JSON.stringify(result), /private-description-marker|private-image-hash-marker|private-creator-profile|private-unknown-marker|rawRemainder/u)
    })
  }
})

test("associated Stage actual composition preserves immutable selected intent and accepts bounded large metadata", async context => {
  tripwire(context)
  for (const settings of [{ failure: "coordinate-mutation" as const }, { large: true }, { action: "end" as const, terminal: true }, { notifications: true }]) {
    const target = await fixture(settings)
    context.after(target.cleanup)
    const plan = await target.service.planStageInstanceChange(target.request)
    const result = await target.service.executeStageInstanceChange(target.request, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(target.counters().writes, 1)
    assert.doesNotMatch(JSON.stringify(result), /x{1000}|private-changed-topic|rawRemainder/u)
  }
})

test("associated Stage actual composition refuses pending drift and quarantines unexpected post-write effects", async context => {
  tripwire(context)
  for (const failure of ["pending-metadata", "pending-creator", "response-association", "response-shape", "event-metadata", "event-status", "event-time", "final-stage", "rate-limit", "delete-body", "wrong-absence"] as const) {
    await context.test(failure, async child => {
      const target = await fixture({ failure, ...(failure === "delete-body" || failure === "wrong-absence" ? { action: "end" } : {}) })
      child.after(target.cleanup)
      const plan = await target.service.planStageInstanceChange(target.request)
      await assert.rejects(target.service.executeStageInstanceChange(target.request, plan.digest))
      const preflight = failure === "pending-metadata" || failure === "pending-creator"
      assert.equal(target.counters().writes, preflight ? 0 : 1)
      assert.equal(target.counters().forbidden, 0)
      const receipt = await target.disk.get("stage-instance-change", operationKeyHash(KEY))
      assert.equal(receipt?.status, preflight ? "failed" : "uncertain")
      assert.equal((await target.coordinator.list()).claims.length, preflight ? 0 : 1)
    })
  }
})

test("associated Stage no-op sends no notification and runtime options cannot supply missing pins", async context => {
  tripwire(context)
  const noOp = await fixture({ noOp: true, notifications: true })
  context.after(noOp.cleanup)
  const plan = await noOp.service.planStageInstanceChange(noOp.request)
  const result = await noOp.service.executeStageInstanceChange(noOp.request, plan.digest)
  assert.equal(result.status, "already-current")
  assert.ok("mode" in result)
  assert.equal(result.responseMatched, false)
  assert.equal(result.notificationDispatched, false)
  assert.equal(noOp.counters().writes, 0)
  await assert.rejects(readFile(noOp.logPath, "utf8"), { code: "ENOENT" })
  const missing = await fixture({ failure: "missing-pin" })
  context.after(missing.cleanup)
  await assert.rejects(missing.service.planStageInstanceChange(missing.request))
  assert.equal(missing.counters().reads, 0)
})

test("associated Stage uncertainty protects the channel and scheduled-event collection after restart", async context => {
  tripwire(context)
  const target = await fixture({ failure: "event-metadata" })
  context.after(target.cleanup)
  const plan = await target.service.planStageInstanceChange(target.request)
  await assert.rejects(target.service.executeStageInstanceChange(target.request, plan.digest))
  const restarted = new FileWriteCoordinator(join(target.root, "coordination"), target.disk, { processAlive: () => false })
  const targets = [writeResourceTarget("channel", CHANNEL), writeGuildCollectionTarget("scheduled-events", GUILD)]
  for (const [index, scope] of targets.entries()) await assert.rejects(restarted.run({ kind: index === 0 ? "stage-instance-change" : "scheduled-event-change", operationKeyHash: operationKeyHash(`stage-blocked-later-operation-${index}`), planDigest: `hmac-sha256:${"c".repeat(64)}`, targets: [scope] }, async () => assert.fail("Uncertain association must block either intersecting workflow")))
  assert.equal(target.counters().writes, 1)
  assert.equal((await restarted.list()).claims[0]?.receiptState, "uncertain")
})
