import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog, type ActivityStore } from "../src/activity-log.js"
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
const NOW = "2026-11-17T10:00:00.000Z"
const PERMISSIONS = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.MANAGE_CHANNELS

type Failure = "pending-drift" | "response-position" | "survivor-drift" | "transient-drift" | "rate-limit" | "options-pin" | "preflight-private" | "coordinate-mutation"
async function fixture(failure?: Failure) {
  const rawRoot = await mkdtemp(join(tmpdir(), "guildcontrol-position-integration-"))
  const root = await realpath(rawRoot)
  const category: DiscordChannel = { id: PARENT, guild_id: GUILD, type: 4, parent_id: null, position: 0, name: "private category", permission_overwrites: [], flags: 0 }
  const existing: DiscordChannel = { id: EXISTING, guild_id: GUILD, type: 0, parent_id: PARENT, position: 1, name: "private baseline", permission_overwrites: [], flags: 0 }
  const hidden: DiscordChannel = { id: HIDDEN, guild_id: GUILD, type: 99, parent_id: PARENT, position: 2, flags: DISCORD_CHANNEL_FLAGS.channelObfuscated }
  const gateway = new GatewayChannelLayoutStore({ enabled: true, guildIds: new Set([GUILD]) })
  assert.equal(gateway.ingestDispatch("GUILD_CREATE", { id: GUILD, channels: [category, existing, hidden] }), true)
  let created: DiscordChannel | undefined
  let posts = 0
  let exactReads = 0
  let patches = 0
  const logPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(logPath)
  const activity: ActivityStore = { async append(entry) {
    await log.append(entry)
    if (entry.status === "pending" && failure === "pending-drift") {
      existing.position = 8
      gateway.ingestDispatch("CHANNEL_UPDATE", existing)
    }
  }, list: log.list.bind(log) }
  const store = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), store)
  const client = new DiscordClient({ apiBaseUrl: "https://discord.invalid/api/v10", token: "offline-position-token", maxRetries: 0,
    fetchImplementation: async (input, init) => {
      const path = new URL(String(input)).pathname.replace("/api/v10", "")
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
      if (init?.method === "PATCH") { patches += 1; throw new Error("Unexpected repair PATCH") }
      if (path === "/applications/@me") return json({ id: APP, bot: { id: BOT, bot: true, username: "private bot" }, name: "private app", description: "" })
      if (path === "/users/@me") return json({ id: BOT, bot: true, username: "private bot" })
      if (path === `/guilds/${GUILD}`) return json({ id: GUILD, name: "private guild", owner_id: OWNER, features: [] })
      if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, bot: true, username: "private bot" }, roles: [], communication_disabled_until: null })
      if (path === `/guilds/${GUILD}/roles` && failure === "preflight-private") return json({ code: "private-authority-code-marker", message: "private-authority-message-marker" }, 403)
      if (path === `/guilds/${GUILD}/roles`) return json([{ id: GUILD, name: "private everyone", permissions: PERMISSIONS.toString(), position: 0, managed: false }])
      if (path === `/guilds/${GUILD}/channels` && init?.method !== "POST") return json([category, existing, ...(created ? [created] : [])])
      if (path === `/channels/${PARENT}`) return json(category)
      if (path === `/guilds/${GUILD}/channels` && init?.method === "POST") {
        posts += 1
        if (failure === "rate-limit") return json({ code: 20028, message: "private body failure" }, 429)
        const body = JSON.parse(String(init.body))
        assert.equal(body.position, 0)
        assert.equal(body.name, "private-positioned-channel")
        created = { id: CREATED, guild_id: GUILD, name: body.name, type: body.type, parent_id: body.parent_id ?? null, position: body.position,
          permission_overwrites: [], default_auto_archive_duration: body.default_auto_archive_duration ?? 1440, nsfw: body.nsfw ?? false,
          rate_limit_per_user: body.rate_limit_per_user ?? 0, topic: body.topic ?? null, flags: 0 }
        gateway.ingestDispatch("CHANNEL_CREATE", created)
        if (failure === "survivor-drift" || failure === "transient-drift") {
          existing.position = 9
          gateway.ingestDispatch("CHANNEL_UPDATE", existing)
          if (failure === "transient-drift") { existing.position = 1; gateway.ingestDispatch("CHANNEL_UPDATE", existing) }
        }
        return json(failure === "response-position" ? { ...created, position: 1 } : created)
      }
      if (path === `/channels/${CREATED}`) { exactReads += 1; return json(created) }
      throw new Error("Unexpected synthetic channel position route")
    },
  })
  const config = loadFixtureConfig({ token: "offline-position-token", capabilities: { channelCreation: true }, gateway: { enabled: true },
    scopes: { channelCreationGuildIds: [GUILD] }, readScope: { guildIds: [GUILD] }, storage: { auditFile: logPath } })
  const serviceConfig = failure === "options-pin" ? { ...config } : config
  if (failure === "options-pin") Reflect.deleteProperty(serviceConfig, "expectedApplicationId")
  const channelAdministrationOptions = { planKey: new Uint8Array(32).fill(21), clock: () => new Date(NOW), verificationTimeoutMs: 250,
    ...(failure === "options-pin" ? { expectedApplicationId: APP } : {}) }
  const service = new ConnectorService({ config: serviceConfig, client, gateway, activityStore: activity, operationStore: store, writeCoordinator: {
    run(intent, operation, runOptions) {
      if (failure === "coordinate-mutation") {
        request.position = 1
        request.name = "unreviewed-name"
        request.parentId = HIDDEN
        request.operationKey = "changed-initial-position-key"
      }
      return coordinator.run(intent, operation, runOptions)
    },
  },
    channelAdministrationOptions })
  const request = { guildId: GUILD, kind: "text" as const, name: "private-positioned-channel", parentId: PARENT, position: 0, auditReason: "private position reason", operationKey: "initial-position-real-composition-0001" }
  return { root, service, request, store, coordinator, logPath, counters: () => ({ posts, exactReads, patches }), cleanup: () => rm(rawRoot, { recursive: true, force: true }) }
}

test("initial position composes real client Gateway receipts audit and guild coordination", async context => {
  const target = await fixture()
  context.after(target.cleanup)
  const plan = await target.service.planChannelCreation(target.request)
  assert.equal(plan.target.position, 0)
  assert.equal(plan.initialPositionEvidence?.topologyCoverage, "complete")
  assert.equal(plan.initialPositionEvidence?.obfuscatedChannelCount, 1)
  assert.equal(plan.parent?.visibleChildren, 1)
  assert.equal(plan.parent?.completeChildren, 2)
  const result = await target.service.executeChannelCreation(target.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.channelId, CREATED)
  assert.deepEqual(target.counters(), { posts: 1, exactReads: 1, patches: 0 })
  assert.equal((await target.coordinator.list()).claims.length, 0)
  const receipt = await target.store.get("channel-creation", operationKeyHash(target.request.operationKey))
  assert.equal(receipt?.status, "completed")
  assert.equal(receipt?.resourceId, CREATED)
  const persisted = JSON.stringify(receipt) + await readFile(target.logPath, "utf8")
  for (const value of ["private-positioned-channel", "private category", "private position reason", target.request.operationKey]) assert.equal(persisted.includes(value), false)
})

test("initial position refuses post-audit and post-dispatch drift without normalization or retry", async context => {
  for (const failure of ["pending-drift", "response-position", "survivor-drift", "transient-drift", "rate-limit"] as const) {
    await context.test(failure, async child => {
      const target = await fixture(failure)
      child.after(target.cleanup)
      const plan = await target.service.planChannelCreation(target.request)
      await assert.rejects(target.service.executeChannelCreation(target.request, plan.digest))
      assert.equal(target.counters().posts, failure === "pending-drift" ? 0 : 1)
      assert.equal(target.counters().patches, 0)
      if (failure === "response-position" || failure === "rate-limit") assert.equal(target.counters().exactReads, 0)
      const receipt = await target.store.get("channel-creation", operationKeyHash(target.request.operationKey))
      assert.equal(receipt?.status, failure === "pending-drift" ? "failed" : "uncertain")
      assert.equal((await target.coordinator.list()).claims.length, failure === "pending-drift" ? 0 : 1)
    })
  }
})


test("initial position runtime test options cannot supply a missing configured application pin", async context => {
  const target = await fixture("options-pin")
  context.after(target.cleanup)
  await assert.rejects(target.service.planChannelCreation(target.request))
  assert.equal(target.counters().posts, 0)
})


test("initial position captures nested intent before coordination and discards private preflight failures", async context => {
  await context.test("coordinator mutation", async child => {
    const target = await fixture("coordinate-mutation")
    child.after(target.cleanup)
    const plan = await target.service.planChannelCreation(target.request)
    const result = await target.service.executeChannelCreation(target.request, plan.digest)
    assert.equal(result.observed.position, 0)
    assert.equal(result.observed.name, "private-positioned-channel")
    assert.equal(result.operationKeyHash, operationKeyHash("initial-position-real-composition-0001"))
    assert.equal(target.counters().posts, 1)
  })
  await context.test("private authority error", async child => {
    const target = await fixture("preflight-private")
    child.after(target.cleanup)
    await assert.rejects(target.service.planChannelCreation(target.request), error => {
      assert.doesNotMatch(JSON.stringify(error), /private-authority/u)
      assert.doesNotMatch(String(error), /private-authority/u)
      return true
    })
    assert.equal(target.counters().posts, 0)
  })
})
