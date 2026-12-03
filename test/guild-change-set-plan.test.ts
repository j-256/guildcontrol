import assert from "node:assert/strict"
import test from "node:test"
import { guildChangeSetView } from "../src/guild-change-set-view.js"
import { guildChangeSetConfirmationMessage } from "../src/mcp-guild-change-set.js"
import { guildChangeSetChildRequest, normalizeGuildChangeSetRequest, type GuildChangeSetRequest } from "../src/guild-change-set-plan.js"

const request: GuildChangeSetRequest = {
  guildId: "730000000000000001", channelId: "740000000000000002",
  anchorChannelId: "740000000000000004", destinationParentId: null, placement: "below",
  roleId: "750000000000000001", permission: "VIEW_CHANNEL", state: "deny",
  acknowledgePartialExecution: true, acknowledgeParentSyncChange: true,
  auditReason: "Review bounded guild change", operationKey: "example-change-set-key",
}

test("normalization requires exact fields and explicit broad audience review", () => {
  assert.deepEqual(normalizeGuildChangeSetRequest(request), request)
  assert.throws(() => normalizeGuildChangeSetRequest({ ...request, roleId: request.guildId }))
  assert.throws(() => normalizeGuildChangeSetRequest({ ...request, raw: [] } as GuildChangeSetRequest))
})

test("child reservation identity binds its domain and credential", () => {
  const key = new Uint8Array(32).fill(10)
  const access = guildChangeSetChildRequest(request, "access", key)
  assert.notEqual(access.operationKey, guildChangeSetChildRequest(request, "placement", key).operationKey)
  assert.notEqual(access.operationKey, guildChangeSetChildRequest(request, "access", key.fill(11)).operationKey)
  assert.deepEqual(access.changes, [{permission: "VIEW_CHANNEL", state: "deny"}])
})

import { GuildChangeSetPlanner, type GuildChangeSetPlannerOptions } from "../src/guild-change-set-plan.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { SCHEMA_VERSION } from "../src/constants.js"
import { ScopePolicy } from "../src/policy.js"
import type { DiscordChannel, DiscordRole } from "../src/types.js"

const appId = "710000000000000001"
const botId = "720000000000000001"
const botRoleId = "750000000000000002"
const sourceId = "740000000000000003"
const destinationId = "740000000000000005"
function fixture() {
  const user = { id: botId, bot: true, username: "private bot" }
  const makeRole = (id: string, position: number, permissions: bigint): DiscordRole => ({
    id, managed: false, name: id === request.guildId ? "@everyone" : "private role", position,
    permissions: String(permissions), color: 0, flags: 0, hoist: false, mentionable: false,
  })
  const roles = [makeRole(request.guildId, 0, DISCORD_PERMISSIONS.VIEW_CHANNEL),
    makeRole(request.roleId, 1, 0n), makeRole(botRoleId, 2, DISCORD_PERMISSIONS.MANAGE_CHANNELS | DISCORD_PERMISSIONS.MANAGE_ROLES | DISCORD_PERMISSIONS.SEND_MESSAGES)]
  const makeChannel = (id: string, type: number, parent_id: string | null, position = 0): DiscordChannel => ({
    id, type, parent_id, position, guild_id: request.guildId, flags: 0, name: "private channel", permission_overwrites: [],
  })
  const channels = [makeChannel(sourceId, 4, null), makeChannel(destinationId, 4, null, 1),
    makeChannel(request.channelId, 0, sourceId), makeChannel(request.anchorChannelId, 0, destinationId)]
  const client = {
    getCurrentApplication: async () => ({id: appId, bot: user, name: "private", description: ""}),
    getCurrentUser: async () => user,
    getGuild: async () => ({id: request.guildId, owner_id: appId, name: "private guild"}),
    getGuildRoles: async () => roles, getGuildChannels: async () => channels,
    getGuildMember: async () => ({user, pending: false, roles: [botRoleId]}),
  }
  const unsupported = () => { throw Error("Unexpected call") }
  const options: GuildChangeSetPlannerOptions = {
    client, policy: new ScopePolicy({
      adminGuildIds: new Set(), allowedGuildIds: new Set([request.guildId]), allowedChannelIds: new Set(channels.map(row => row.id)),
      allowGuildChangeSets: true, allowChannelOrderingChanges: true, allowChannelOrderingAudit: true, channelOrderingGuildIds: new Set([request.guildId]),
      allowPermissionOverwrites: true, permissionOverwriteChannelIds: new Set([request.channelId]),
      allowAdministration: false, allowDeletions: false, allowInteractions: false, deleteChannelIds: new Set(), interactionChannelIds: new Set(),
      interactionMaxWritesPerMinute: 10, interactionMinWriteIntervalMs: 0, mentionUserIds: new Set(), protectedUserIds: new Set(),
    }),
    activityStore: {append: unsupported, list: unsupported},
    layoutSource: {layoutEnabled: true, getChannelLayoutStatus: unsupported, subscribeChannelLayouts: unsupported,
      getChannelLayout: () => ({channels: channels.map(row => ({channelId: row.id, type: row.type, parentChannelId: row.parent_id ?? null, position: row.position!, obfuscated: false})),
        complete: true, guildId: request.guildId, reason: null, revision: 1, schemaVersion: SCHEMA_VERSION, state: "ready", updatedAt: "2026-12-01T00:00:00.000Z"}),
    }, proofKey: new Uint8Array(32).fill(12),
  }
  return {channels, roles, options, plan: (changes: Partial<GuildChangeSetRequest>) => new GuildChangeSetPlanner(options).plan(appId, botId, {...request,destinationParentId: destinationId,...changes})}
}

for (const state of ["allow","deny"] as const) {
  test(`both domain planners prove the ${state} sequence against its intermediate state`, async () => {
    const f = fixture()
    const plan = await f.plan({state})
    assert.deepEqual(plan.steps.map(step => step.kind), state === "allow" ? ["placement","access"] : ["access","placement"])
    assert.ok(plan.steps.every(step => step.writeRequired))
    assert.equal(plan.before.parentId, sourceId)
    assert.equal(plan.intermediate.parentId, state === "allow" ? destinationId : sourceId)
    assert.equal(plan.after.parentId, destinationId)
    assert.equal(plan.after.selectedOverwrite?.[state], DISCORD_PERMISSIONS.VIEW_CHANNEL.toString())
    assert.equal(plan.after.parentSynchronized, false)
    assert.ok(!JSON.stringify(plan).includes("private"))
    const child = f.channels.find(row => row.id === request.channelId)!
    child.parent_id = destinationId
    child.position = 1
    child.permission_overwrites = [{id: request.roleId, type: 0, allow: state === "allow" ? "1024" : "0", deny: state === "deny" ? "1024" : "0"}]
    assert.deepEqual((await f.plan({state})).before, plan.after)
  })
}

test("role peers, foreign parent, incomplete permission subsets and prospective bot self-lockout block review", async () => {
  const f = fixture()
  await assert.rejects(f.plan({destinationParentId: null}), /exact destination/)
  f.roles[1]!.position = 2
  await assert.rejects(f.plan({}), /hierarchy/)
  f.roles[1]!.position = 1
  f.roles[1]!.permissions = String(DISCORD_PERMISSIONS.BAN_MEMBERS)
  await assert.rejects(f.plan({}), /subset/)
  f.roles[1]!.permissions = "0"
  await assert.rejects(f.plan({roleId:request.guildId,acknowledgeEveryone:true,state:"deny"}), /VIEW_CHANNEL|prospective/)
})

test("an out-of-scope sibling blocks a whole-group position write", async () => {
  const f = fixture()
  const sibling = {...f.channels[2]!, id: "740000000000000006", position: 1}
  f.channels.push(sibling)
  await assert.rejects(f.plan({}), /affected sibling group/)
})

test("unrelated opaque channels contribute topology and exclude their metadata", async () => {
  const f = fixture()
  const opaque = {...f.channels[2]!, id: "740000000000000006", type: 77, parent_id: null}
  f.channels.push(opaque)
  const first = await f.plan({})
  opaque.topic = "sensitive opaque topic"
  assert.deepEqual(await f.plan({}), first)
  opaque.position = 1
  assert.notDeepEqual((await f.plan({})).before, first.before)
  assert.ok(!JSON.stringify(first).includes("opaque topic"))
})

test("surviving overwrite and destination metadata drift change the approved boundary", async () => {
  const f = fixture()
  const first = await f.plan({})
  f.channels[1]!.permission_overwrites = [{id: request.guildId, type: 0, allow: "0", deny: "2048"}]
  const second = await f.plan({})
  assert.notEqual(first.before.survivorProof, second.before.survivorProof)
  assert.equal(second.before.destinationSynchronized, false)
  f.channels[2]!.permission_overwrites = [...f.channels[1]!.permission_overwrites!]
  const third = await f.plan({})
  assert.equal(third.before.destinationSynchronized, true)
  assert.equal(third.intermediate.destinationSynchronized, false)
})

test("abort during identity capture returns no projection", async () => {
  const f = fixture()
  const controller = new AbortController()
  const getUser = f.options.client.getCurrentUser
  f.options.client.getCurrentUser = async options => {
    assert.ok(options?.signal)
    controller.abort()
    return getUser()
  }
  await assert.rejects(new GuildChangeSetPlanner(f.options).plan(appId,botId,{...request,destinationParentId:destinationId},{signal:controller.signal}))
})

import { ChannelPermissionOverwriteService } from "../src/channel-permission-overwrite-service.js"
import { DiscordApiError } from "../src/errors.js"

for (const outcome of ["revoked",408,429] as const) {
  test(`access child checks authority after pending audit and records ${outcome} precisely`, async () => {
    const f = fixture()
    const id = outcome === "revoked" ? request.channelId : "740000000000000" + outcome
    const target = { ...f.channels[2]!, id }
    const calls: string[] = []
    const child = new ChannelPermissionOverwriteService({
      client: {
        ...f.options.client,
        getChannel: async channelId => channelId === id ? target : f.channels.find(row => row.id === channelId)!,
        deleteChannelPermissionOverwrite: async () => { throw Error("Unexpected delete") },
        editChannelPermissionOverwrite: async () => {
          calls.push("write")
          throw new DiscordApiError({ message: "Ambiguous dispatch", method: "PUT", route: "overwrite", status: Number(outcome) })
        },
      },
      operationStore: {
        get: async () => undefined,
        reserve: async receipt => { calls.push("reserve"); return {created:true,receipt} },
        finish: async receipt => { calls.push(receipt.status) },
      },
      activityStore: {
        append: async record => { calls.push(record.status) },
        list: async () => { throw Error("Unexpected list") },
      },
      policy: new ScopePolicy({
        adminGuildIds: new Set(), allowedGuildIds: new Set([request.guildId]), allowedChannelIds: new Set([id,sourceId]),
        allowPermissionOverwrites: true, permissionOverwriteChannelIds: new Set([id]),
        allowAdministration: false, allowDeletions: false, allowInteractions: false, deleteChannelIds: new Set(), interactionChannelIds: new Set(),
        interactionMaxWritesPerMinute: 10, interactionMinWriteIntervalMs: 0, mentionUserIds: new Set(), protectedUserIds: new Set(),
      }),
    })
    const operation = guildChangeSetChildRequest({...request,channelId:id},"access",f.options.proofKey)
    const plan = await child.plan(appId,botId,operation)
    await assert.rejects(child.execute(appId,botId,operation,plan.digest,{},async () => {
      calls.push("check")
      if (outcome === "revoked") throw Error("Revoked")
    }))
    assert.deepEqual(calls, outcome === "revoked"
      ? ["reserve","pending","check","failed","failed"]
      : ["reserve","pending","check","write","uncertain","uncertain"])
  })
}

test("guild change set reports overlapping scope, unsupported and Gateway coverage without disclosing unrelated IDs", async () => {
  const f = fixture()
  const visibleUnsupported = "740000000000000006"
  const scopedOutVoice = "740000000000000007"
  const hiddenUnsupported = "740000000000000008"
  for (const [id, type] of [[visibleUnsupported, 77], [scopedOutVoice, 2]] as const) {
    f.channels.push({ ...f.channels[2]!, id, type, parent_id: null })
  }
  const { layoutSource } = f.options
  const read = layoutSource.getChannelLayout.bind(layoutSource)
  layoutSource.getChannelLayout = guildId => {
    const original = read(guildId)
    return { ...original, channels: [...original.channels, { channelId: hiddenUnsupported, type: 77, parentChannelId: null, position: 0, obfuscated: true }] }
  }
  const projection = await f.plan({})
  const coverage = { topologyCount: 7, modeledVisibleCount: 4, policyExcludedCount: 3, obfuscatedCount: 1, unsupportedCount: 2, unsupportedObfuscatedCount: 1 }
  assert.deepEqual(projection.before.coverage, coverage)
  assert.deepEqual(projection.after.coverage, coverage)
  const target = { ...request, destinationParentId: destinationId }
  const view = guildChangeSetView({ ...projection, digest: "reviewed", status: "planned", progress: [], blocker: null, operationKeyHash: "hashed" }, target)
  assert.ok("steps" in view)
  assert.deepEqual(view.intermediate.coverage, coverage)
  const review = guildChangeSetConfirmationMessage(view, target)
  assert.match(review, /Local read policy excludes 3/u)
  assert.match(review, /Unsupported types account for 2, including 1 obfuscated/u)
  for (const privateValue of [visibleUnsupported, scopedOutVoice, hiddenUnsupported, projection.before.survivorProof]) {
    assert.ok(!JSON.stringify(view).includes(privateValue))
    assert.ok(!review.includes(privateValue))
  }
})
