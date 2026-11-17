import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog, type ActivityStore } from "../src/activity-log.js"
import type { ChannelCreationRequest } from "../src/channel-administration-service.js"
import { DISCORD_CHANNEL_FLAGS } from "../src/constants.js"
import { DiscordClient } from "../src/discord-client.js"
import { GatewayChannelLayoutStore } from "../src/gateway-channel-layout.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import type { DiscordChannel } from "../src/types.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const GUILD = "100000000000000001"
const PARENT = "200000000000000001"
const EXISTING = "200000000000000002"
const HIDDEN = "200000000000000003"
const CREATED = "200000000000000004"
const OWNER = "300000000000000001"
const ROLE = "400000000000000001"
const NOW = "2026-11-17T10:00:00.000Z"
const PERMISSIONS = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.MANAGE_CHANNELS | DISCORD_PERMISSIONS.SEND_MESSAGES

type Failure = "pending-policy" | "response-policy" | "readback-policy" | "survivor-policy" | "existing-id" | "rate-limit" | "coordinate-mutation" | "missing-pin" | "preflight-private"
async function fixture(selection: "empty" | "restricted" | "parent" = "restricted", failure?: Failure, position?: number) {
  const scratch = await mkdtemp(join(tmpdir(), "guildcontrol-initial-overwrites-integration-"))
  const root = await realpath(scratch)
  const parent: DiscordChannel = { id: PARENT, guild_id: GUILD, type: 4, parent_id: null, position: 0, name: "private-parent-name", permission_overwrites: [{ id: GUILD, type: 0, allow: "0", deny: DISCORD_PERMISSIONS.SEND_MESSAGES.toString() }], flags: 0 }
  const existing: DiscordChannel = { id: EXISTING, guild_id: GUILD, type: 0, parent_id: null, position: 1, name: "private-survivor-name", permission_overwrites: [], flags: 0 }
  const hidden: DiscordChannel = { id: HIDDEN, guild_id: GUILD, type: 99, parent_id: PARENT, position: 2, flags: DISCORD_CHANNEL_FLAGS.channelObfuscated }
  const gateway = new GatewayChannelLayoutStore({ enabled: true, guildIds: new Set([GUILD]) })
  assert.equal(gateway.ingestDispatch("GUILD_CREATE", { id: GUILD, channels: [parent, existing, hidden] }), true)
  let created: DiscordChannel | undefined
  let posts = 0
  let exactReads = 0
  let repairs = 0
  let reads = 0
  let lastBody: Record<string, unknown> | undefined
  const logPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(logPath)
  const activity: ActivityStore = { async append(entry) {
    await log.append(entry)
    if (entry.status === "pending" && failure === "pending-policy") parent.permission_overwrites = []
  }, list: log.list.bind(log) }
  const store = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), store)
  const client = new DiscordClient({ apiBaseUrl: "https://discord.invalid/api/v10", token: "offline-initial-overwrites-token", maxRetries: 0,
    fetchImplementation: async (input, init) => {
      const path = new URL(String(input)).pathname.replace("/api/v10", "")
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
      if (init?.method === "PATCH" || init?.method === "PUT" || init?.method === "DELETE") { repairs++; throw new Error("Unexpected repair") }
      reads++
      if (path === "/applications/@me") return json({ id: APP, bot: { id: BOT, bot: true, username: "private-bot-name" }, name: "private-app-name", description: "" })
      if (path === "/users/@me") return json({ id: BOT, bot: true, username: "private-bot-name" })
      if (path === `/guilds/${GUILD}`) return json({ id: GUILD, name: "private-guild-name", owner_id: OWNER, features: [] })
      if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, bot: true, username: "private-bot-name" }, roles: [], communication_disabled_until: null })
      if (path === `/guilds/${GUILD}/roles` && failure === "preflight-private") return json({ code: "private-authority-code-marker", message: "private-authority-message-marker" }, 403)
      if (path === `/guilds/${GUILD}/roles`) return json([{ id: GUILD, name: "private-everyone-name", permissions: PERMISSIONS.toString(), position: 0, managed: false }, { id: ROLE, name: "private-role-name", permissions: "0", position: 1, managed: false }])
      if (path === `/guilds/${GUILD}/channels` && init?.method !== "POST") return json([parent, existing, ...(created ? [created] : [])])
      if (path === `/channels/${PARENT}`) return json(parent)
      if (path === `/guilds/${GUILD}/channels` && init?.method === "POST") {
        posts++
        if (failure === "rate-limit") return json({ code: 20028, message: "private-rate-limit-marker" }, 429)
        const body = JSON.parse(String(init.body))
        lastBody = body
        assert.ok(Object.hasOwn(body, "permission_overwrites"))
        assert.equal(body.name, "private-reviewed-channel")
        created = { id: failure === "existing-id" ? EXISTING : CREATED, guild_id: GUILD, name: body.name, type: body.type, parent_id: body.parent_id ?? null, position: body.position ?? 7,
          permission_overwrites: body.permission_overwrites, default_auto_archive_duration: body.default_auto_archive_duration ?? 1440, nsfw: body.nsfw ?? false,
          rate_limit_per_user: body.rate_limit_per_user ?? 0, topic: body.topic ?? null, flags: 0 }
        if (failure !== "existing-id") gateway.ingestDispatch("CHANNEL_CREATE", created)
        if (failure === "survivor-policy") existing.permission_overwrites = [{ id: GUILD, type: 0, allow: "0", deny: DISCORD_PERMISSIONS.SEND_MESSAGES.toString() }]
        return json(failure === "response-policy" ? { ...created, permission_overwrites: [] } : created, 201)
      }
      if (path === `/channels/${CREATED}`) { exactReads++; return json(failure === "readback-policy" ? { ...created, permission_overwrites: [] } : created) }
      throw new Error("Unexpected synthetic initial overwrite route")
    },
  })
  const config = loadFixtureConfig({ token: "offline-initial-overwrites-token", capabilities: { channelCreation: true, channelInitialOverwrites: true }, gateway: { enabled: true },
    scopes: { channelCreationGuildIds: [GUILD], channelInitialOverwriteRoleIds: [ROLE] }, readScope: { guildIds: [GUILD] }, storage: { auditFile: logPath } })
  const actualConfig = failure === "missing-pin" ? { ...config, expectedApplicationId: undefined } : config
  const request: ChannelCreationRequest = { guildId: GUILD, kind: "text", name: "private-reviewed-channel", auditReason: "private-initial-overwrite-reason", operationKey: "initial-overwrite-real-composition-0001",
    ...(position === undefined ? {} : { position }),
    ...(selection === "parent" ? { parentId: PARENT, initialOverwrites: { mode: "explicit", base: "parent", targets: [{ target: { kind: "connector" }, changes: [{ permission: "VIEW_CHANNEL", state: "allow" }] }] } } : selection === "empty" ? { initialOverwrites: { mode: "explicit", base: "empty", targets: [] } } : { initialOverwrites: { mode: "restricted-view", base: "empty", audience: [{ kind: "role", roleId: ROLE }], connectorView: "allow" } }) }
  const service = new ConnectorService({ config: actualConfig, client, gateway, activityStore: activity, operationStore: store, writeCoordinator: {
    run(intent, operation, options) {
      if (failure === "coordinate-mutation") {
        request.name = "unreviewed-name"
        request.operationKey = "changed-initial-overwrite-key"
        request.initialOverwrites = { mode: "explicit", base: "empty", targets: [] }
      }
      return coordinator.run(intent, operation, options)
    },
  }, channelAdministrationOptions: { planKey: new Uint8Array(32).fill(31), clock: () => new Date(NOW), verificationTimeoutMs: 250,
    ...(failure === "missing-pin" ? { expectedApplicationId: APP } : {}) } })
  return { root, service, request, store, coordinator, logPath, counters: () => ({ posts, exactReads, repairs, reads }), body: () => lastBody, cleanup: () => rm(scratch, { recursive: true, force: true }) }
}

async function tripwire(context: { after: (fn: () => void) => void }) {
  const original = globalThis.fetch
  let count = 0
  globalThis.fetch = async () => { count++; throw new Error("Unexpected global network") }
  context.after(() => { globalThis.fetch = original; assert.equal(count, 0) })
}

test("initial overwrite selection composes real transport topology audit receipts and coordination", async context => {
  await tripwire(context)
  for (const selection of ["empty", "restricted", "parent"] as const) {
    await context.test(selection, async child => {
      const target = await fixture(selection)
      child.after(target.cleanup)
      const plan = await target.service.planChannelCreation(target.request)
      assert.equal(plan.initialOverwriteEvidence?.topologyCoverage, "complete")
      assert.equal(plan.initialOverwriteEvidence?.humanAudienceComplete, false)
      assert.equal(plan.initialPositionEvidence, undefined)
      const result = await target.service.executeChannelCreation(target.request, plan.digest)
      assert.equal(result.status, "completed")
      assert.equal(result.channelId, CREATED)
      assert.equal(result.responseMatched, true)
      assert.equal(result.readbackMatched, true)
      assert.deepEqual({ ...target.counters(), reads: 0 }, { posts: 1, exactReads: 1, repairs: 0, reads: 0 })
      if (selection === "empty") assert.deepEqual(target.body()?.permission_overwrites, [])
      if (selection === "parent") assert.ok((target.body()?.permission_overwrites as { deny: string }[]).some(row => row.deny === DISCORD_PERMISSIONS.SEND_MESSAGES.toString()))
      assert.equal((await target.coordinator.list()).claims.length, 0)
      const receipt = await target.store.get("channel-creation", operationKeyHash("initial-overwrite-real-composition-0001"))
      assert.equal(receipt?.status, "completed")
      const persisted = JSON.stringify(receipt) + await readFile(target.logPath, "utf8")
      assert.match(persisted, /initialOverwriteMode/u)
      for (const marker of ["private-reviewed-channel", "private-role-name", "private-parent-name", "private-initial-overwrite-reason", target.request.operationKey]) assert.equal(persisted.includes(marker), false)
    })
  }
})

test("initial overwrite actual composition preserves selected raw zero and immutable coordinated intent", async context => {
  await tripwire(context)
  const target = await fixture("restricted", "coordinate-mutation", 0)
  context.after(target.cleanup)
  const plan = await target.service.planChannelCreation(target.request)
  assert.equal(plan.initialPositionEvidence?.requestedPosition, 0)
  const result = await target.service.executeChannelCreation(target.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(target.body()?.position, 0)
  assert.equal(target.body()?.name, "private-reviewed-channel")
  assert.equal((target.body()?.permission_overwrites as unknown[]).length, 3)
})

test("initial overwrite actual composition quarantines response readback and survivor policy disagreements", async context => {
  await tripwire(context)
  for (const failure of ["pending-policy", "response-policy", "readback-policy", "survivor-policy", "existing-id", "rate-limit"] as const) {
    await context.test(failure, async child => {
      const target = await fixture(failure === "pending-policy" ? "parent" : "restricted", failure)
      child.after(target.cleanup)
      const plan = await target.service.planChannelCreation(target.request)
      await assert.rejects(target.service.executeChannelCreation(target.request, plan.digest))
      assert.equal(target.counters().posts, failure === "pending-policy" ? 0 : 1)
      assert.equal(target.counters().repairs, 0)
      if (["response-policy", "existing-id", "rate-limit"].includes(failure)) assert.equal(target.counters().exactReads, 0)
      const receipt = await target.store.get("channel-creation", operationKeyHash(target.request.operationKey))
      assert.equal(receipt?.status, failure === "pending-policy" ? "failed" : "uncertain")
      if (failure !== "pending-policy" && failure !== "rate-limit") assert.equal(receipt?.resourceId, failure === "existing-id" ? EXISTING : CREATED)
      assert.equal((await target.coordinator.list()).claims.length, failure === "pending-policy" ? 0 : 1)
    })
  }
})

test("initial overwrite actual composition refuses runtime pin replacement and contains provider diagnostics", async context => {
  await tripwire(context)
  for (const failure of ["missing-pin", "preflight-private"] as const) {
    const target = await fixture("restricted", failure)
    context.after(target.cleanup)
    await assert.rejects(target.service.planChannelCreation(target.request), error => {
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-authority-code-marker|private-authority-message-marker/u)
      return true
    })
    assert.equal(target.counters().posts, 0)
    if (failure === "missing-pin") assert.equal(target.counters().reads, 0)
  }
})

test("initial overwrite facade refuses inherited intent and caller callbacks before provider work", async context => {
  await tripwire(context)
  const target = await fixture("empty")
  context.after(target.cleanup)
  const { initialOverwrites, ...plain } = target.request
  const inherited = Object.assign(Object.create({ initialOverwrites }), plain)
  await assert.rejects(target.service.planChannelCreation(inherited))
  let callbacks = 0
  const options = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; throw new Error("private-options-marker") } })
  await assert.rejects(target.service.planChannelCreation(target.request, options))
  const digest = { toString() { callbacks++; throw new Error("private-digest-marker") } }
  await assert.rejects(target.service.executeChannelCreation(target.request, digest as unknown as string))
  assert.equal(callbacks, 0)
  assert.equal(target.counters().reads, 0)
})
