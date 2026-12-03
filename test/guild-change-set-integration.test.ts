import assert from "node:assert/strict"
import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { DiscordClient } from "../src/discord-client.js"
import { GatewayChannelLayoutStore } from "../src/gateway-channel-layout.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import type { DiscordChannel } from "../src/types.js"
import { loadFixtureConfig } from "./config-fixture.js"

const guild = "710000000000000001"
const application = "710000000000000002"
const bot = "710000000000000003"
const owner = "710000000000000004"
const botRole = "710000000000000005"
const role = "710000000000000006"
const child = "710000000000000007"
const anchor = "710000000000000008"
const category = "710000000000000009"
const privateLabel = "transient-change-set-label"
const auditReason = "archive with an exact role exception"

async function fixture(t: test.TestContext, overwriteStatus = 204) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "guild-change-set-")))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const channels: DiscordChannel[] = [
    { id: category, type: 4, position: 0, parent_id: null },
    { id: child, type: 0, position: 1, parent_id: null },
    { id: anchor, type: 0, position: 2, parent_id: category },
  ].map(row => ({ ...row, guild_id: guild, flags: 0, name: privateLabel, permission_overwrites: [] }))
  const unrelated = { id: owner, type: 1, allow: P.VIEW_CHANNEL.toString(), deny: "0" }
  channels[1]!.permission_overwrites!.push(unrelated)
  const gateway = new GatewayChannelLayoutStore({ enabled: true, guildIds: new Set([guild]) })
  gateway.ingestDispatch("GUILD_CREATE", { id: guild, channels })
  const writes: string[] = []
  const roles = [
    [guild, 0, P.VIEW_CHANNEL | P.SEND_MESSAGES],
    [role, 1, 0n],
    [botRole, 4, P.VIEW_CHANNEL | P.SEND_MESSAGES | P.MANAGE_CHANNELS | P.MANAGE_ROLES],
  ].map(([id, position, bits]) => ({
    id, position, name: id === guild ? "@everyone" : privateLabel, permissions: String(bits), managed: false,
    color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
    flags: 0, hoist: false, mentionable: false, icon: null, unicode_emoji: null,
  }))
  const json = (value: unknown) => Response.json(value)
  const token = "synthetic-change-set-token"
  const client = new DiscordClient({
    apiBaseUrl: "https://change-set.invalid/api/v10", token, maxRetries: 0,
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.origin, "https://change-set.invalid")
      const path = url.pathname.slice("/api/v10".length)
      const method = init?.method ?? "GET"
      if (method === "GET") {
        if (path === "/applications/@me") return json({ id: application, name: privateLabel, description: "", bot: { id: bot, bot: true } })
        if (path === "/users/@me") return json({ id: bot, bot: true, username: privateLabel })
        if (path === `/guilds/${guild}`) return json({ id: guild, owner_id: owner, name: privateLabel, features: [] })
        if (path === `/guilds/${guild}/members/${bot}`) return json({ user: { id: bot, bot: true, username: privateLabel }, roles: [botRole], communication_disabled_until: null })
        if (path === `/guilds/${guild}/roles`) return json(roles)
        if (path === `/guilds/${guild}/channels`) return json(channels)
        const channel = channels.find(row => path === `/channels/${row.id}`)
        if (channel) return json(channel)
      }
      const overwriteTarget = [role, guild].find(id => path === `/channels/${child}/permissions/${id}`)
      if (method === "PUT" && overwriteTarget) {
        writes.push("access")
        const overwrite = JSON.parse(String(init?.body))
        channels[1]!.permission_overwrites!.push({ ...overwrite, id: overwriteTarget })
        gateway.ingestDispatch("CHANNEL_UPDATE", channels[1])
        return new Response(null, { status: overwriteStatus })
      }
      if (method === "PATCH" && path === `/guilds/${guild}/channels`) {
        writes.push("placement")
        for (const update of JSON.parse(String(init?.body))) {
          const channel = channels.find(row => row.id === update.id)!
          assert.ok(channel)
          channel.position = update.position
          if (Object.hasOwn(update, "parent_id")) {
            assert.equal(update.lock_permissions, false)
            channel.parent_id = update.parent_id
          }
        }
        for (const channel of channels) gateway.ingestDispatch("CHANNEL_UPDATE", channel)
        return new Response(null, { status: 204 })
      }
      assert.fail(`Unexpected test route ${method} ${path}`)
    },
  })
  const config = loadFixtureConfig({ token, identity: { applicationId: application, botId: bot },
    gateway: { enabled: true }, readScope: { guildIds: [guild] },
    capabilities: { guildChangeSets: true, channelOrderingAudit: true, channelOrderingChanges: true, permissionOverwrites: true },
    scopes: { channelOrderingGuildIds: [guild], permissionOverwriteChannelIds: [child] },
    storage: { auditFile: join(directory, "audit.jsonl") },
  })
  const service = new ConnectorService({ config, client, gateway, channelOrderingOptions: { verificationTimeoutMs: 250 } })
  return { directory, writes, service, gateway, channels, unrelated, config }
}

function changeRequest(state: "allow" | "deny") {
  return {
    guildId: guild, channelId: child, anchorChannelId: anchor, destinationParentId: category,
    placement: "above", roleId: role, permission: "SEND_MESSAGES", state, auditReason,
    operationKey: "project-room-change-set", acknowledgePartialExecution: true, acknowledgeParentSyncChange: true,
  } as const
}

for (const state of ["allow", "deny"] as const) {
  test(`composed facade verifies ${state} at the approved placement boundary with durable private receipts`, async t => {
    const target = await fixture(t)
    const request = changeRequest(state)
    const plan = await target.service.planGuildChangeSet(request)
    assert.deepEqual(target.writes, [])
    assert.ok(plan.digest)
    const result = await target.service.executeGuildChangeSet(request, plan.digest)
    assert.equal(result.status, "completed")
    assert.deepEqual(target.writes, state === "deny" ? ["access", "placement"] : ["placement", "access"])
    assert.equal(target.channels[1]?.parent_id, category)
    assert.deepEqual(target.channels[1]?.permission_overwrites?.find(row => row.id === owner), target.unrelated)
    for (const entry of await readdir(target.directory, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const content = await readFile(join(entry.parentPath, entry.name), "utf8")
      for (const marker of [auditReason, privateLabel, request.operationKey]) assert.ok(!content.includes(marker), entry.name)
    }
  })
}

test("an unexpected overwrite acknowledgement stops placement even if the new row is visible", async t => {
  const target = await fixture(t, 200)
  const request = changeRequest("deny")
  const plan = await target.service.planGuildChangeSet(request)
  assert.ok(plan.digest)
  const result = await target.service.executeGuildChangeSet(request, plan.digest)
  assert.equal(result.status, "uncertain")
  assert.deepEqual(target.writes, ["access"])
  assert.equal(target.channels[1]?.parent_id, null)
  const review = await target.service.planGuildChangeSet(request)
  assert.equal(review.status, "blocked")
  assert.equal(review.digest, null)
})

test("a destination that disagrees with the anchor reports a useful blocker without writes", async t => {
  const target = await fixture(t)
  const request = { ...changeRequest("allow"), destinationParentId: null }
  const plan = await target.service.planGuildChangeSet(request)
  assert.equal(plan.status, "blocked")
  assert.equal(plan.digest, null)
  assert.equal(plan.blocker, "channel-type-or-destination-mismatch")
  assert.deepEqual(target.writes, [])
})

test("a non-administrator can close everyone posting before relocation and retain management authority", async t => {
  const target = await fixture(t)
  const request = { ...changeRequest("deny"), roleId: guild, acknowledgeEveryone: true } as const
  const plan = await target.service.planGuildChangeSet(request)
  assert.ok(plan.digest)
  const result = await target.service.executeGuildChangeSet(request, plan.digest)
  assert.equal(result.status, "completed")
  assert.deepEqual(target.writes, ["access", "placement"])
})
