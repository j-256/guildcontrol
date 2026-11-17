import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog } from "../src/activity-log.js"
import { DiscordClient } from "../src/discord-client.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const GUILD = "100000000000000001"
const CHANNEL = "200000000000000001"
const HOOK = "300000000000000001"
const OWNER = "400000000000000001"
const NOW = "2026-11-17T00:00:00.000Z"
const PRIVATE = "private-avatar-metadata-marker"
const WEBHOOK_TOKEN = "offline-avatar-webhook-credential"
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1kAAAAASUVORK5CYII=", "base64")

async function fixture(context: test.TestContext, options: { existing?: boolean; clearOnly?: boolean; runtimePinAttempt?: boolean; legacyConfigShape?: boolean } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-webhook-avatar-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  const credentials = join(root, "credentials")
  const images = join(root, "images")
  await mkdir(credentials, { mode: 0o700 })
  await mkdir(images, { mode: 0o700 })
  const filePath = join(images, "avatar.png")
  await writeFile(filePath, PNG, { mode: 0o600 })
  let globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  const permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.MANAGE_WEBHOOKS
  let hook: Record<string, unknown> | undefined = options.existing || options.clearOnly ? { id: HOOK, type: 1, channel_id: CHANNEL, guild_id: GUILD, application_id: null, name: "Existing operator relay", avatar: "opaque-old-avatar-hash", user: { id: BOT, username: PRIVATE } } : undefined
  let posts = 0
  let patches = 0
  const calls: string[] = []
  const client = new DiscordClient({ token: "offline-avatar-bot-token", apiBaseUrl: "https://avatar-management.invalid/api/v10", maxRetries: 0,
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.hostname, "avatar-management.invalid")
      assert.equal(url.search, "")
      const path = url.pathname.replace("/api/v10", "")
      calls.push(`${init?.method} ${path}`)
      const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } })
      if (path === "/applications/@me") return json({ id: APP, bot: { id: BOT, bot: true, system: false, username: PRIVATE }, name: PRIVATE, description: PRIVATE })
      if (path === "/users/@me") return json({ id: BOT, bot: true, system: false, username: PRIVATE })
      if (path === `/channels/${CHANNEL}`) return json({ id: CHANNEL, guild_id: GUILD, type: 0, name: PRIVATE, parent_id: null, permission_overwrites: [] })
      if (path === `/guilds/${GUILD}`) return json({ id: GUILD, name: PRIVATE, owner_id: OWNER, features: [], unavailable: false })
      if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, bot: true, system: false, username: PRIVATE }, roles: [], pending: false, communication_disabled_until: null })
      if (path === `/guilds/${GUILD}/roles`) return json([{ id: GUILD, name: PRIVATE, managed: false, position: 0, permissions: permissions.toString() }])
      if (path === `/channels/${CHANNEL}/webhooks` && init?.method === "POST") {
        posts++
        const body = JSON.parse(String(init.body))
        assert.match(body.avatar, /^data:image\/png;base64,/u)
        hook = { id: HOOK, type: 1, channel_id: CHANNEL, guild_id: GUILD, application_id: null, name: body.name, avatar: "opaque-new-avatar-hash", user: { id: BOT, username: PRIVATE } }
        return json({ ...hook, token: WEBHOOK_TOKEN })
      }
      if (path === `/channels/${CHANNEL}/webhooks`) return json(hook ? [hook] : [])
      if (path === `/webhooks/${HOOK}` && init?.method === "PATCH") {
        patches++
        assert.deepEqual(JSON.parse(String(init.body)), { avatar: null })
        hook = { ...hook, avatar: null }
        return json(hook)
      }
      if (path === `/webhooks/${HOOK}`) return json(hook)
      throw new Error("Unexpected synthetic avatar route")
    },
  })
  const logPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(logPath)
  const store = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), store)
  const config = loadFixtureConfig({ token: "offline-avatar-bot-token", identity: { applicationId: APP, botId: BOT },
    capabilities: { webhookAudit: true, webhookCreation: !options.clearOnly, webhookChanges: true, webhookAvatars: true },
    scopes: { webhookChannelIds: [CHANNEL] }, readScope: { guildIds: [GUILD], channelIds: [CHANNEL] },
    storage: { auditFile: logPath, ...(options.clearOnly ? {} : { webhookCredentialRoot: credentials, webhookAvatarRoots: [images] }) } })
  const serviceConfig = { ...config }
  if (options.legacyConfigShape) {
    Reflect.deleteProperty(serviceConfig, "webhookAvatarRoots")
    Reflect.deleteProperty(serviceConfig, "allowWebhookAvatars")
    for (const name of ["createWebhookWithAvatar", "modifyWebhookAvatar", "getWebhookAvatarState", "listChannelWebhookAvatarStates"]) Object.defineProperty(client, name, { value: undefined })
  }
  if (options.runtimePinAttempt) Reflect.deleteProperty(serviceConfig, "expectedApplicationId")
  const service = new ConnectorService({ client, config: serviceConfig, operationStore: store, writeCoordinator: coordinator, activityStore: log,
    webhookAvatarOptions: { clock: () => new Date(NOW), planKey: new Uint8Array(32).fill(7), randomId: () => "avatar-activity-001", ...(options.runtimePinAttempt ? { expectedApplicationId: APP, expectedBotId: BOT, client, fileRoots: [images] } : {}) } })
  return { root, filePath, credentials, calls, service, store, coordinator, logPath, posts: () => posts, patches: () => patches, globalCalls: () => globalCalls }
}

test("real avatar client facade and durable stores create then clear with private custody and metadata-only proof", async context => {
  const f = await fixture(context)
  const create = { channelId: CHANNEL, name: "Operator relay", auditReason: "Selected operator branding", operationKey: "avatar-integration-create-001", avatar: { action: "set", filePath: f.filePath } }
  const plan = await f.service.planWebhookCreation(create as never)
  assert.equal((plan as unknown as { mode: string }).mode, "avatar")
  const result = await f.service.executeWebhookCreation(create as never, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.credentialStored, true)
  assert.equal(f.posts(), 1)
  assert.equal((await readdir(f.credentials)).length, 1)
  const change = { channelId: CHANNEL, webhookId: HOOK, auditReason: "Clear selected branding", operationKey: "avatar-integration-clear-001", avatar: { action: "clear" } }
  const clear = await f.service.planWebhookChange(change as never)
  assert.equal((clear as unknown as { mode: string }).mode, "avatar")
  const cleared = await f.service.executeWebhookChange(change as never, clear.digest)
  assert.equal(cleared.status, "completed")
  assert.equal(f.patches(), 1)
  const noOp = { ...change, operationKey: "avatar-integration-noop-001" }
  const noOpPlan = await f.service.planWebhookChange(noOp as never)
  const noOpResult = await f.service.executeWebhookChange(noOp as never, noOpPlan.digest)
  assert.equal(noOpResult.status, "already-current")
  assert.equal(noOpResult.responseMatched, false)
  assert.equal(f.patches(), 1)
  assert.deepEqual((await f.coordinator.list()).claims, [])
  const log = await readFile(f.logPath, "utf8")
  assert.doesNotMatch(log, /opaque-new-avatar-hash|avatar.png|data:image|Operator relay|Selected operator branding|offline-avatar-webhook-credential|private-avatar-metadata-marker/u)
  assert.match(log, /"avatarAction":"set"/u)
  assert.match(log, /"avatarAction":"clear"/u)
  assert.doesNotMatch(JSON.stringify({ plan, result, clear, cleared }), /opaque-new-avatar-hash|offline-avatar-webhook-credential|avatar.png|canonicalPath/u)
  assert.equal(f.globalCalls(), 0)
})

test("avatar facade digest validation refuses conversion callbacks before any provider read", async context => {
  for (const [kind, selected] of [["creation", true], ["change", true], ["creation", false], ["change", false]] as const) {
    const f = await fixture(context)
    let callbacks = 0
    const digest = { toString() { callbacks++; return `hmac-sha256:${"a".repeat(64)}` } }
    const common = { channelId: CHANNEL, auditReason: "Selected branding", operationKey: `avatar-digest-${kind}-operation-001`, ...(selected ? { avatar: { action: "clear" as const } } : {}) }
    await assert.rejects(kind === "creation"
      ? f.service.executeWebhookCreation({ ...common, name: "Operator relay" }, digest as never)
      : f.service.executeWebhookChange({ ...common, ...(selected ? {} : { name: "Operator relay" }), webhookId: HOOK }, digest as never))
    assert.equal(callbacks, 0)
    assert.deepEqual(f.calls, [])
    assert.equal(f.posts(), 0)
    assert.equal(f.patches(), 0)
    assert.equal(f.globalCalls(), 0)
  }
})

test("avatar creation never adopts a token for an ID already in the reviewed inventory", async context => {
  const f = await fixture(context, { existing: true })
  const request = { channelId: CHANNEL, name: "New operator relay", auditReason: "Selected branding", operationKey: "avatar-existing-id-create-001", avatar: { action: "set" as const, filePath: f.filePath } }
  const plan = await f.service.planWebhookCreation(request)
  await assert.rejects(f.service.executeWebhookCreation(request, plan.digest))
  assert.equal(f.posts(), 1)
  assert.deepEqual(await readdir(f.credentials), [])
  const receipt = await f.store.get("webhook-creation", operationKeyHash(request.operationKey))
  assert.equal(receipt?.status, "uncertain")
  assert.equal(receipt?.resourceId, HOOK)
  assert.equal(f.calls.includes(`GET /webhooks/${HOOK}`), false)
  assert.equal((await f.coordinator.list()).claims[0]?.receiptState, "uncertain")
  assert.equal(f.globalCalls(), 0)
})

test("avatar clear works without image roots or credential storage and grants no creation authority", async context => {
  const f = await fixture(context, { clearOnly: true })
  const change = { channelId: CHANNEL, webhookId: HOOK, auditReason: "Clear branding", operationKey: "avatar-clear-only-change-001", avatar: { action: "clear" as const } }
  const plan = await f.service.planWebhookChange(change)
  const result = await f.service.executeWebhookChange(change, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(f.patches(), 1)
  assert.equal(f.posts(), 0)
  assert.deepEqual(await readdir(f.credentials), [])
  f.calls.length = 0
  await assert.rejects(f.service.planWebhookCreation({ channelId: CHANNEL, name: "Operator relay", auditReason: "Create branding", operationKey: "avatar-clear-only-create-001", avatar: { action: "clear" } }))
  assert.deepEqual(f.calls, [])
  assert.equal(f.globalCalls(), 0)
})

test("runtime avatar options cannot replace a missing configured identity pin", async context => {
  const f = await fixture(context, { runtimePinAttempt: true })
  await assert.rejects(f.service.planWebhookCreation({ channelId: CHANNEL, name: "Operator relay", auditReason: "Selected branding", operationKey: "avatar-runtime-pin-create-001", avatar: { action: "set", filePath: f.filePath } }))
  assert.deepEqual(f.calls, [])
  assert.equal(f.posts(), 0)
  assert.deepEqual(await readdir(f.credentials), [])
  assert.equal(f.globalCalls(), 0)
})

test("legacy webhook clients and config fields remain usable until an avatar action is selected", async context => {
  const f = await fixture(context, { legacyConfigShape: true })
  const request = { channelId: CHANNEL, name: "Operator relay", auditReason: "Selected branding", operationKey: "webhook-legacy-client-plan-001" }
  const plan = await f.service.planWebhookCreation(request)
  assert.equal(plan.status, "planned")
  assert.equal(Object.hasOwn(plan, "mode"), false)
  f.calls.length = 0
  await assert.rejects(f.service.planWebhookCreation({ ...request, avatar: { action: "clear" } }))
  assert.deepEqual(f.calls, [])
  assert.equal(f.posts(), 0)
  assert.equal(f.globalCalls(), 0)
})
