import assert from "node:assert/strict"
import { chmod, mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { FileOperationStore } from "../src/operation-store.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { WriteCoordinationQuarantinedError } from "../src/errors.js"
import { DiscordClient } from "../src/discord-client.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "100000000000000001"
const BOT = "200000000000000001"
const GUILD = "300000000000000001"
const CHANNEL = "400000000000000001"
const EVENT = "500000000000000001"
const ROLE = "600000000000000001"
const PRIVATE_CODE = "event-invite-private-code"
const PRIVATE_TEXT = "event-invite-private-profile-location"

async function fixture(context: test.TestContext, options: {
  entityType?: 1 | 2 | 3
  privateHost?: boolean
  revokeOnPending?: boolean
  mutateCaller?: boolean
  queryForeign?: boolean
  mutatePinsOnCoordination?: boolean
  audit?: boolean
} = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-event-invite-integration-")))
  await chmod(root, 0o700)
  context.after(() => rm(root, { recursive: true, force: true }))
  let globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  context.after(() => assert.equal(globalCalls, 0))
  const calls: Array<{ path: string; method: string; query: string }> = []
  const entityType = options.entityType ?? 3
  const channelType = entityType === 1 ? 13 : entityType === 2 ? 2 : 0
  const createdAt = new Date().toISOString()
  const expiresAt = new Date(Date.parse(createdAt) + 3_600_000).toISOString()
  const event = {
    id: EVENT, guild_id: GUILD, channel_id: entityType === 3 ? null : CHANNEL,
    name: PRIVATE_TEXT, description: null, creator_id: null, image: null,
    scheduled_start_time: createdAt, scheduled_end_time: entityType === 3 ? expiresAt : null,
    status: 1, entity_type: entityType, entity_id: null, privacy_level: 2,
    recurrence_rule: null, guild_scheduled_event_exceptions: [],
    entity_metadata: entityType === 3 ? { location: PRIVATE_TEXT } : null,
  }
  const { entity_metadata: _metadata, ...expansion } = event
  let revoked = false
  const channel = { id: CHANNEL, guild_id: GUILD, name: PRIVATE_TEXT, type: channelType, flags: 0, parent_id: null, permission_overwrites: [] }
  const invite = {
    type: 0, code: PRIVATE_CODE, guild: { id: GUILD }, guild_id: GUILD,
    channel: { id: CHANNEL, type: channelType }, inviter: { id: BOT, bot: true },
    max_age: 3600, max_uses: 1, temporary: false, uses: 0, flags: 0,
    roles: [], created_at: createdAt, expires_at: expiresAt,
  }
  const request = {
    guildId: GUILD, channelId: CHANNEL, acceptance: { kind: "bearer" as const },
    acknowledgeBearerCapability: true as const, auditReason: "Reviewed event access",
    maxAgeSeconds: 3600, maxUses: 1, operationKey: "event-invite-integration-0001",
    outputFile: join(root, "invite.json"), roleAssignment: { kind: "none" as const },
    temporaryMembership: false,
    eventAssociation: { scheduledEventId: EVENT, acknowledgeEventExposure: true as const },
  }
  const client = new DiscordClient({ token: "synthetic-event-invite-token", fetchImplementation: async (input, init) => {
    const url = new URL(String(input)), path = url.pathname.replace("/api/v10", ""), method = init?.method ?? "GET"
    calls.push({ path, method, query: url.search })
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
    if (path === "/applications/@me") {
      if (options.mutateCaller) request.eventAssociation.scheduledEventId = "500000000000000002"
      return json({ id: APP, name: PRIVATE_TEXT, description: "", bot: { id: BOT, username: PRIVATE_TEXT, bot: true } })
    }
    if (path === "/users/@me") return json({ id: BOT, username: PRIVATE_TEXT, bot: true })
    if (path === `/guilds/${GUILD}`) return json({ id: GUILD, name: PRIVATE_TEXT, owner_id: "700000000000000001" })
    if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, username: PRIVATE_TEXT, bot: true }, roles: [ROLE], pending: false, communication_disabled_until: null })
    if (path === `/guilds/${GUILD}/roles`) return json([
      { id: GUILD, name: "@everyone", managed: false, position: 0, permissions: options.privateHost ? "0" : P.VIEW_CHANNEL.toString() },
      { id: ROLE, name: PRIVATE_TEXT, managed: false, position: 1, permissions: ((revoked ? P.VIEW_CHANNEL : P.VIEW_CHANNEL | P.CREATE_INSTANT_INVITE) | (options.audit ? P.MANAGE_GUILD : 0n)).toString() },
    ])
    if (path === `/guilds/${GUILD}/channels`) return json([channel])
    if (path === `/guilds/${GUILD}/invites`) return json([invite])
    if (path === `/guilds/${GUILD}/scheduled-events/${EVENT}`) return json(event)
    if (path === `/channels/${CHANNEL}/invites` && method === "POST") {
      assert.deepEqual(JSON.parse(String(init?.body)), { max_age: 3600, max_uses: 1, temporary: false, unique: true })
      return json(invite)
    }
    if (path === `/invites/${PRIVATE_CODE}`) {
      assert.equal(url.search, `?guild_scheduled_event_id=${EVENT}`)
      return json({ ...invite, guild_scheduled_event: options.queryForeign ? { ...expansion, id: "500000000000000002" } : expansion })
    }
    throw new Error(`Unexpected synthetic route ${method} ${path}`)
  } })
  const config = loadFixtureConfig({ token: "synthetic-event-invite-token", identity: { applicationId: APP, botId: BOT },
    capabilities: { inviteCreation: true, eventInviteCreation: true, ...(options.audit ? { inviteAudit: true } : {}) },
    readScope: { guildIds: [GUILD], channelIds: [CHANNEL] },
    scopes: { inviteCreationChannelIds: [CHANNEL], eventInviteGuildIds: [GUILD], eventInviteIds: [EVENT], ...(options.audit ? { inviteGuildIds: [GUILD] } : {}) },
    storage: { auditFile: join(root, "activity.jsonl"), inviteCapabilityRoots: [root] },
  })
  const { JsonlActivityLog } = await import("../src/activity-log.js")
  const activity = new JsonlActivityLog(config.auditFile)
  const operationStore = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), operationStore)
  const service = new ConnectorService({ config, client, operationStore, writeCoordinator: {
    run(intent, operation, coordinationOptions) {
      if (options.mutatePinsOnCoordination) config.expectedApplicationId = "700000000000000001"
      return coordinator.run(intent, operation, coordinationOptions)
    },
  }, activityStore: {
    async append(entry) { await activity.append(entry); if (options.revokeOnPending && entry.status === "pending") revoked = true },
    list: activity.list.bind(activity),
  } })
  return { root, service, request, calls, activity, coordinator }
}

test("event invite actual facade and transport deliver only the exact private event capability", async context => {
  for (const entityType of [1, 2, 3] as const) {
    const f = await fixture(context, { entityType })
    const plan = await f.service.planInviteCreation(f.request)
    assert.equal(plan.eventAssociation?.scheduledEventId, EVENT)
    const result = await f.service.executeInviteCreation(f.request, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.eventProof?.eventQueryMatched, true)
    const content = JSON.parse(await readFile(f.request.outputFile, "utf8"))
    assert.equal(content.url, `https://discord.gg/${PRIVATE_CODE}?event=${EVENT}`)
    assert.equal((await stat(f.request.outputFile)).mode & 0o777, 0o600)
    const records = await f.activity.list()
    assert.equal(records.skippedLines, 0)
    assert.equal(records.entries.length, 2)
    for (const value of [plan, result, records]) assert.doesNotMatch(JSON.stringify(value), new RegExp(PRIVATE_CODE))
    assert.doesNotMatch(JSON.stringify(records), new RegExp(PRIVATE_TEXT))
    assert.equal(f.calls.filter(call => call.method === "POST").length, 1)
  }
})

test("event invite actual facade captures caller association before identity awaits", async context => {
  const f = await fixture(context, { mutateCaller: true })
  const plan = await f.service.planInviteCreation(f.request)
  assert.equal(f.request.eventAssociation.scheduledEventId, "500000000000000002")
  assert.equal(plan.eventAssociation?.scheduledEventId, EVENT)
})

test("event invite actual facade refuses private hosting and postpending authority loss", async context => {
  const privateHost = await fixture(context, { entityType: 2, privateHost: true })
  await assert.rejects(privateHost.service.planInviteCreation(privateHost.request))
  assert.equal(privateHost.calls.some(call => call.method === "POST"), false)
  const f = await fixture(context, { revokeOnPending: true })
  const plan = await f.service.planInviteCreation(f.request)
  await assert.rejects(f.service.executeInviteCreation(f.request, plan.digest))
  assert.equal(f.calls.some(call => call.method === "POST"), false)
})

test("event invite actual facade leaves mismatched event readback uncertain without capability delivery", async context => {
  const f = await fixture(context, { queryForeign: true })
  const plan = await f.service.planInviteCreation(f.request)
  await assert.rejects(f.service.executeInviteCreation(f.request, plan.digest), error => {
    assert.ok(error instanceof WriteCoordinationQuarantinedError)
    const result = (error.cause as { result?: { status?: string } }).result
    assert.equal(result?.status, "uncertain")
    assert.doesNotMatch(JSON.stringify(error), new RegExp(PRIVATE_CODE))
    return true
  })
  await assert.rejects(readFile(f.request.outputFile, "utf8"), { code: "ENOENT" })
  assert.equal(f.calls.filter(call => call.method === "POST").length, 1)
  const quarantined = await f.coordinator.list()
  assert.equal(quarantined.claims.length, 1)
  const targets = quarantined.claims[0]!.targets
  assert.ok(targets.some(target => target.kind === "guild-collection" && target.collection === "scheduled-events" && target.guildId === GUILD))
})


test("event invite facade refuses coercible digests without caller callbacks", async context => {
  const f = await fixture(context)
  let callbacks = 0
  const digest = { toString() { callbacks++; return `hmac-sha256:${"a".repeat(64)}` } }
  await assert.rejects(f.service.executeInviteCreation(f.request, digest as unknown as string))
  assert.equal(callbacks, 0)
  assert.equal(f.calls.length, 0)
})

test("event invite facade captures configured pins before coordination awaits", async context => {
  const f = await fixture(context, { mutatePinsOnCoordination: true })
  const plan = await f.service.planInviteCreation(f.request)
  const result = await f.service.executeInviteCreation(f.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(f.calls.filter(call => call.method === "POST").length, 1)
})


test("event invite creation references resolve through the same connector audit inventory", async context => {
  const f = await fixture(context, { audit: true })
  const plan = await f.service.planInviteCreation(f.request)
  const result = await f.service.executeInviteCreation(f.request, plan.digest)
  const inventory = await f.service.listGuildInvites(GUILD)
  assert.equal(inventory.invites.length, 1)
  assert.equal(inventory.invites[0]!.inviteRef, result.inviteRef)
  const lookup = await f.service.getGuildInvite(GUILD, result.inviteRef)
  assert.equal(lookup.invite.inviteRef, result.inviteRef)
})
