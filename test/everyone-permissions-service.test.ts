import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"

import { specTypeSchemas, withInputRequired } from "@modelcontextprotocol/client"
import { adminReviewClient } from "./admin-review-protocol.js"
import { mcpToolAccessEntry } from "../src/mcp-tool-catalog.js"
import { writeResourceTarget } from "../src/write-coordination.js"
import { operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import type { DiscordPermissionOverwrite } from "../src/types.js"
import { loadFixtureConfig } from "./config-fixture.js"
import { featureFixture } from "./guild-feature-fixture.js"
import { shutdownGateway } from "./shutdown-fixture.js"

const guildId = "100", botId = "400", applicationId = "500"
const request = {
  guildId, grantPermissions: ["SEND_MESSAGES"] as const, acknowledgeGuildWideChange: true as const,
  operationKey: "permission-baseline-test", auditReason: "Private reason for community access",
}

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

async function fixture(t: TestContext, enabled = true) {
  const root = await mkdtemp(join(tmpdir(), "everyone-permissions-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const base = featureFixture(root)
  const config = loadFixtureConfig({
    token: "synthetic-baseline-test", stateHome: root, identity: { applicationId, botId },
    readScope: { guildIds: [guildId] }, gateway: { enabled: true },
    ...(enabled ? { capabilities: { everyonePermissions: true }, scopes: { everyonePermissionGuildIds: [guildId] } } : {}),
  })
  const role = (id: string, name: string, position: number, bits: bigint) => ({
    id, name, managed: false, color: 0, flags: 0, mentionable: false, hoist: false,
    position, permissions: String(bits), icon: null, unicode_emoji: null,
  })
  const everyone = role(guildId, "@everyone", 0, P.VIEW_CHANNEL)
  const botRole = role("101", "Moderators", 2, P.MANAGE_ROLES | P.SEND_MESSAGES)
  const overwrite: DiscordPermissionOverwrite = { type: 0, id: guildId, deny: String(P.SEND_MESSAGES), allow: "0" }
  base.state.channels[1]!.permission_overwrites = [overwrite]
  const writes: object[] = []
  const state = { ambiguous: false, refuse: false, duplicateAt: "" }
  const service = new ConnectorService({
    config, gateway: { ...shutdownGateway(), ...base.layoutSource },
    activityStore: base.activityStore, operationStore: base.operationStore, writeCoordinator: base.writeCoordinator,
    clientOptions: { fetchImplementation: async (input, init) => {
      const path = new URL(String(input)).pathname.slice("/api/v10".length)
      if (path === "/applications/@me") return Response.json({ id: applicationId, bot: { id: botId } })
      if (path === "/users/@me") return Response.json({ id: botId, bot: true })
      if (path === "/guilds/100") return Response.json({ id: guildId, owner_id: "200", name: "Guild", features: [] })
      if (path === "/guilds/100/members/400") return Response.json({ user: { id: botId, bot: true, username: "Bot" }, roles: ["101"] })
      if (path === "/guilds/100/roles") {
        const inventory = JSON.stringify([everyone, botRole])
        return new Response(state.duplicateAt === "inventory" ? inventory.replace('"permissions":', '"permissions":"0","permissions":') : inventory)
      }
      if (path === "/guilds/100/channels") return Response.json(base.state.channels)
      if (path === "/guilds/100/roles/100") {
        if (init?.method === "PATCH") {
          const patch = JSON.parse(String(init.body)) as { permissions: string }
          writes.push(patch)
          if (state.refuse) return Response.json({ code: 50013 }, { status: 403 })
          Object.assign(everyone, patch)
        }
        if (state.duplicateAt === (init?.method === "PATCH" ? "acknowledgement" : "readback")) {
          return new Response(JSON.stringify(everyone).replace('"permissions":', '"permissions":"0","permissions":'))
        }
        return Response.json(init?.method === "GET" && state.ambiguous ? { ...everyone, hoist: true } : everyone)
      }
      throw Error("Unexpected fixture route")
    } },
  })
  return { service, config, everyone, botRole, writes, state, base }
}

for (const phase of ["inventory", "acknowledgement", "readback"]) {
  test(`guild-wide baseline rejects conflicting raw role fields during ${phase}`, async t => {
    const f = await fixture(t)
    const plan = await f.service.planEveryonePermissions(request)
    f.state.duplicateAt = phase
    if (phase === "inventory") {
      await assert.rejects(f.service.planEveryonePermissions(request))
      await assert.rejects(f.service.executeEveryonePermissions(request, plan.digest))
      assert.equal(f.writes.length, 0)
    } else {
      await assert.rejects(f.service.executeEveryonePermissions(request, plan.digest), /quarantined/u)
      assert.equal(f.writes.length, 1)
      const receipt = await f.base.operationStore.get("everyone-permissions", operationKeyHash(request.operationKey))
      assert.equal(receipt?.status, "uncertain")
    }
  })
}

test("guild-wide baseline captures caller-owned fields without evaluating accessors", async t => {
  const f = await fixture(t)
  let called = false
  const input = Object.defineProperty({ ...request }, "grantPermissions", { enumerable: true, get() { called = true; return ["SEND_MESSAGES"] } })
  await assert.rejects(f.service.planEveryonePermissions(input))
  assert.equal(called, false)
})

test("guild-wide baseline readiness exposes the all-direct-channel read prerequisite", () => {
  for (const name of ["plan_everyone_permissions", "execute_everyone_permissions"] as const) {
    const { requirements } = mcpToolAccessEntry(name)
    assert.ok(requirements.configuration.policyPaths.includes("$.readScope.channelIds"))
    assert.ok(requirements.discord.conditions.some(entry => entry.case.includes("every-direct-channel") && entry.permissions.includes("VIEW_CHANNEL")))
  }
})

test("guild baseline review distinguishes ordinary member gains and an overwrite shielding the channel", async t => {
  const f = await fixture(t)
  const plan = await f.service.planEveryonePermissions(request)
  const [open, shielded] = plan.channels
  assert.ok(!open!.before.includes("SEND_MESSAGES"))
  assert.ok(open!.after.includes("SEND_MESSAGES"))
  assert.ok(!shielded!.after.includes("SEND_MESSAGES"))
  assert.deepEqual(shielded!.shieldedPermissions, ["SEND_MESSAGES"])
  assert.deepEqual(f.writes, [])
})

test("guild baseline refuses self-lockout and grants beyond the connector's authority", async t => {
  const f = await fixture(t)
  f.everyone.permissions = String(P.VIEW_CHANNEL | P.MANAGE_ROLES)
  f.botRole.permissions = String(P.SEND_MESSAGES)
  await assert.rejects(f.service.planEveryonePermissions({ ...request, grantPermissions: [], revokePermissions: ["MANAGE_ROLES"] }), /authority|MANAGE_ROLES/u)
  await assert.rejects(f.service.planEveryonePermissions({ ...request, grantPermissions: ["BAN_MEMBERS"] }), /authority|grant/u)
})

test("guild baseline rejects legacy policy, stale topology, spent keys and ambiguous independent role readback", async t => {
  const off = await fixture(t, false)
  await assert.rejects(off.service.planEveryonePermissions(request), /disabled|scope/u)
  const f = await fixture(t)
  const original = await f.service.planEveryonePermissions(request)
  f.base.state.channels[0]!.position = 2
  await assert.rejects(f.service.executeEveryonePermissions(request, original.digest), /changed|match/u)
  assert.deepEqual(f.writes, [])
  const current = await f.service.planEveryonePermissions(request)
  const result = await f.service.executeEveryonePermissions(request, current.digest)
  assert.equal(result.status, "completed")
  assert.deepEqual(f.writes, [{ permissions: String(P.VIEW_CHANNEL | P.SEND_MESSAGES) }])
  await assert.rejects(f.service.executeEveryonePermissions(request, current.digest))
  const next = { ...request, operationKey: "baseline-second-operation", grantPermissions: [], revokePermissions: ["SEND_MESSAGES"] as const }
  const plan = await f.service.planEveryonePermissions(next)
  f.state.ambiguous = true
  await assert.rejects(f.service.executeEveryonePermissions(next, plan.digest), /uncertain|readback|quarantin/u)
  assert.equal(f.writes.length, 2)
})

test("guild-wide MCP tools require signed approval bound to this request and cannot replay it", async t => {
  const f = await fixture(t)
  const client = await adminReviewClient(t, f.config, f.service)
  const tools = await client.listTools()
  assert.ok(tools.tools.find(tool => tool.name === "execute_everyone_permissions")?.annotations?.destructiveHint)
  const response = await client.callTool({ name: "plan_everyone_permissions", arguments: request })
  assert.notEqual(response.isError, true, JSON.stringify(response))
  const planDigest = (response.structuredContent as { digest: string }).digest
  const args = { ...request, planDigest }
  const call = (fields: object, state?: string, approval?: "decline" | "accept") => client.request({
    method: "tools/call", params: { name: "execute_everyone_permissions", arguments: fields, ...(state ? { requestState: state } : {}),
      ...(approval ? { inputResponses: { everyonePermissionsApproval: { action: approval, content: { approve: true } } } } : {}) },
  }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
  const prompt = await call(args)
  assert.ok("requestState" in prompt && typeof prompt.requestState === "string", JSON.stringify(prompt))
  assert.match(JSON.stringify(prompt.inputRequests), /SEND_MESSAGES/u)
  const declined = await call(args, prompt.requestState, "decline")
  assert.match(JSON.stringify(declined), /confirmation-declined/u)
  await call({ ...args, auditReason: "other" }, prompt.requestState, "accept")
  assert.equal(f.writes.length, 0)
  const applied = await call(args, prompt.requestState, "accept")
  assert.match(JSON.stringify(applied), /completed/u)
  await call(args, prompt.requestState, "accept")
  assert.equal(f.writes.length, 1)
})

test("guild-wide review cannot execute with an opaque channel or overlap a channel policy writer", async t => {
  const f = await fixture(t)
  f.base.state.channels[0]!.type = 77
  const opaque = await f.service.planEveryonePermissions(request)
  assert.deepEqual(opaque.coverage.unsupportedChannels.map(c => c.channelId), ["301"])
  await assert.rejects(f.service.executeEveryonePermissions(request, opaque.digest), /coverage|Unsupported/u)
  f.base.state.channels[0]!.type = 0
  const plan = await f.service.planEveryonePermissions(request)
  const entered = gate()
  const release = gate()
  const coordinated = gate()
  const original = f.base.writeCoordinator.run.bind(f.base.writeCoordinator)
  t.mock.method(f.base.writeCoordinator, "run", (...args: Parameters<typeof original>) => {
    if (args[0].kind === "everyone-permissions") coordinated.resolve()
    return original(...args)
  })
  const incumbent = f.base.writeCoordinator.run({
    kind: "channel-permission-overwrite", operationKeyHash: operationKeyHash("other-channel-operation"),
    planDigest: plan.digest, targets: [writeResourceTarget("channel", "301"), writeResourceTarget("member", "200")],
  }, async () => { entered.resolve(); await release.promise })
  await entered.promise
  const waiting = f.service.executeEveryonePermissions(request, plan.digest)
  await coordinated.promise
  f.base.state.channels[0]!.position = 3
  release.resolve()
  await incumbent
  await assert.rejects(waiting, /changed/u)
  assert.equal(f.writes.length, 0)
  const after = await f.service.planEveryonePermissions(request)
  f.state.refuse = true
  await assert.rejects(f.service.executeEveryonePermissions(request, after.digest), /failed/u)
  assert.equal(f.writes.length, 1)
  assert.equal((await f.base.operationStore.get("everyone-permissions", operationKeyHash(request.operationKey)))?.status, "failed")
})

test("guild baseline rejects contradictory, duplicate, unknown, raw, and Administrator grants", async t => {
  const f = await fixture(t)
  for (const change of [
    { revokePermissions: ["SEND_MESSAGES"] }, { grantPermissions: ["SEND_MESSAGES", "SEND_MESSAGES"] },
    { grantPermissions: ["UNKNOWN"] }, { permissions: "8" }, { grantPermissions: ["ADMINISTRATOR"] },
    { roleId: "101" }, { acknowledgeGuildWideChange: false }, { guildId: "101" },
  ]) await assert.rejects(f.service.planEveryonePermissions({ ...request, ...change } as typeof request))
  assert.equal(f.writes.length, 0)
})
