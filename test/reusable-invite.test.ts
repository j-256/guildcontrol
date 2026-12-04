import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"
import { specTypeSchemas, withInputRequired } from "@modelcontextprotocol/client"

import { normalizeInviteCreationRequest } from "../src/invite-service.js"
import { normalizeSelectedInviteCreationRequest } from "../src/selected-invite-service.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { adminReviewClient } from "./admin-review-protocol.js"
import { loadFixtureConfig } from "./config-fixture.js"

const guildId = "100", channelId = "300", applicationId = "500", botId = "400"
const privateCode = "invitetestprivate"
async function fixture(t: TestContext, enabled = true) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "reusable-invite-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const config = loadFixtureConfig({
    stateHome: root, token: "fixture-invite-auth", identity: { applicationId, botId }, readScope: { guildIds: [guildId], channelIds: [channelId] },
    storage: { inviteCapabilityRoots: [root] }, capabilities: { inviteCreation: true, ...(enabled ? { reusableInviteCreation: true } : {}) },
    scopes: { inviteCreationChannelIds: [channelId], ...(enabled ? { reusableInviteChannelIds: [channelId] } : {}) }, tools: { toolsets: ["invites"] },
  })
  const state = {
    writes: [] as object[], observed: {} as Record<string, unknown>, readbacks: 0,
    recipientCsv: "user_id\n",
    alterCreate: (_row: Record<string, unknown>) => {}, alterRead: (_row: Record<string, unknown>) => {},
  }
  const service = new ConnectorService({ config, clientOptions: { fetchImplementation: async (input, init) => {
    const path = new URL(String(input)).pathname.slice("/api/v10".length)
    if (path === "/applications/@me") return Response.json({ id: applicationId, bot: { id: botId } })
    if (path === "/users/@me") return Response.json({ id: botId, bot: true })
    if (path === "/guilds/100") return Response.json({ id: guildId, owner_id: "600", name: "Community" })
    if (path === "/guilds/100/members/400") return Response.json({ user: { id: botId, bot: true, username: "Bot" }, roles: ["101"] })
    if (path === "/guilds/100/roles") return Response.json([
      { id: guildId, name: "@everyone", permissions: "0", position: 0, managed: false },
      { id: "101", name: "Invites", permissions: String(P.VIEW_CHANNEL | P.CREATE_INSTANT_INVITE | P.MANAGE_CHANNELS), position: 1, managed: false },
    ])
    if (path === "/guilds/100/channels") return Response.json([{ id: channelId, guild_id: guildId, type: 0, name: "general", parent_id: null, position: 0, permission_overwrites: [] }])
    if (path === `/invites/${privateCode}/target-users`) return new Response(state.recipientCsv, { headers: { "Content-Type": "text/csv" } })
    if (path !== "/channels/300/invites") throw Error("Unexpected fixture route")
    assert.ok(new Headers(init?.headers).has("Authorization"))
    if (init?.method === "GET") {
      state.readbacks++
      const row = structuredClone(state.observed)
      state.alterRead(row)
      return Response.json([row])
    }
    assert.equal(init?.method, "POST")
    const body = JSON.parse(String(init.body))
    state.writes.push(body)
    const created = "2026-01-01T00:00:00.000Z"
    state.observed = { code: privateCode, type: 0, guild: { id: guildId }, channel: { id: channelId }, inviter: { id: botId },
      max_age: body.max_age, max_uses: body.max_uses, uses: 0, temporary: false, roles: [], created_at: created,
      expires_at: body.max_age === 0 ? null : new Date(Date.parse(created) + body.max_age * 1000).toISOString() }
    const row = structuredClone(state.observed)
    state.alterCreate(row)
    return Response.json(row)
  } } })
  const request = (maxAgeSeconds = 0, maxUses = 0) => ({
    guildId, channelId, maxAgeSeconds, maxUses, acknowledgeBearerCapability: true as const, permanentMembership: true as const,
    ...(maxAgeSeconds === 0 ? { acknowledgeNoExpiry: true as const } : {}), ...(maxUses === 0 ? { acknowledgeUnlimitedUses: true as const } : {}),
    outputFile: join(root, `invite-${maxAgeSeconds}-${maxUses}.json`), operationKey: `reusable-invite-${maxAgeSeconds}-${maxUses}`, auditReason: "Community welcome link",
  })
  return { state, config, service, request }
}

for (const [age, uses] of [[3600, 3], [0, 3], [3600, 0], [0, 0]] as const) {
  test(`ordinary reusable invite independently reviews and verifies age ${age} and uses ${uses}`, async t => {
    const f = await fixture(t)
    const request = f.request(age, uses)
    const plan = await f.service.planReusableInviteCreation(request)
    assert.equal(plan.intent.maxAgeSeconds, age)
    assert.equal(plan.intent.maxUses, uses)
    const result = await f.service.executeReusableInviteCreation(request, plan.digest)
    assert.equal(result.verified, true)
    assert.deepEqual(f.state.writes, [{ max_age: age, max_uses: uses, temporary: false, unique: true }])
    assert.equal(f.state.readbacks, 1)
    assert.doesNotMatch(JSON.stringify([plan, result]), new RegExp(privateCode))
    assert.match(await readFile(request.outputFile, "utf8"), new RegExp(privateCode))
    assert.equal((await stat(request.outputFile)).mode & 0o777, 0o600)
    await assert.rejects(f.service.executeReusableInviteCreation(request, plan.digest))
    assert.equal(f.state.writes.length, 1)
  })
}

test("reusable invite rejects missing acknowledgements, extra variants, legacy policy, and occupied files", async t => {
  const legacy = await fixture(t, false)
  await assert.rejects(legacy.service.planReusableInviteCreation(legacy.request()))
  const f = await fixture(t)
  for (const change of [
    { acknowledgeNoExpiry: false }, { acknowledgeUnlimitedUses: false }, { maxUses: -1 },
    { permanentMembership: false }, { roleAssignment: { kind: "grant", roleIds: ["101"] } },
    { eventAssociation: {} }, { specialTarget: {} }, { acceptance: { kind: "exact-users", userIds: ["111"] } },
  ]) await assert.rejects(f.service.planReusableInviteCreation({ ...f.request(), ...change } as ReturnType<typeof f.request>))
  const request = f.request()
  await writeFile(request.outputFile, "existing")
  await assert.rejects(f.service.planReusableInviteCreation(request))
  assert.equal(await readFile(request.outputFile, "utf8"), "existing")
  assert.equal(f.state.writes.length, 0)
})

for (const which of ["alterCreate", "alterRead"] as const) {
  for (const change of ["channel", "expires_at", "max_uses", "roles", "guild_scheduled_event", "target_user", "created_at"] as const) {
    test(`reusable invite withholds private delivery on ${which} mismatch in ${change}`, async t => {
      const f = await fixture(t)
      const request = f.request(3600, 0)
      f.state[which] = row => {
        if (change === "expires_at") delete row.expires_at
        else if (change === "max_uses") row.max_uses = null
        else if (change === "created_at") row.created_at = "2025-01-01T00:00:00Z"
        else row[change] = change === "roles" ? [{ id: "101" }] : { id: "700" }
      }
      const plan = await f.service.planReusableInviteCreation(request)
      await assert.rejects(f.service.executeReusableInviteCreation(request, plan.digest), error => {
        assert.doesNotMatch(String(error), new RegExp(privateCode))
        return true
      })
      await assert.rejects(stat(request.outputFile), { code: "ENOENT" })
      assert.equal(f.state.writes.length, 1)
    })
  }
}

test("finite bearer, targeted, role, event, stream, and application paths reject each unlimited dimension", async t => {
  const f = await fixture(t)
  const { permanentMembership, ...finite } = f.request(3600, 5)
  void permanentMembership
  const ordinary = { ...finite, temporaryMembership: false, acceptance: { kind: "bearer" } as const, roleAssignment: { kind: "none" } as const }
  for (const limits of [{ maxUses: 0 }, { maxAgeSeconds: 0 }]) {
    for (const change of [{}, { acceptance: { kind: "exact-users", userIds: ["701"] } as const }, { roleAssignment: { kind: "grant", roleIds: ["101"], acknowledgePersistentGrants: true } as const }]) {
      assert.throws(() => normalizeInviteCreationRequest({ ...ordinary, ...change, ...limits } as Parameters<typeof normalizeInviteCreationRequest>[0]))
    }
    for (const selection of [
      { eventAssociation: { scheduledEventId: "700", acknowledgeEventExposure: true } },
      { specialTarget: { kind: "stream", userId: "701", acknowledgeStreamExposure: true } },
      { specialTarget: { kind: "embedded-application", applicationId: "702", acknowledgeApplicationLaunch: true } },
    ]) assert.throws(() => normalizeSelectedInviteCreationRequest({ ...ordinary, ...selection, ...limits }))
  }
})

test("reusable invite rejects an unscoped channel and accessors before reading the guild", async t => {
  const f = await fixture(t)
  await assert.rejects(f.service.planReusableInviteCreation({ ...f.request(), channelId: "301" }))
  let invoked = false
  const request = Object.defineProperty(f.request(), "maxUses", { enumerable: true, get() { invoked = true; return 0 } })
  await assert.rejects(f.service.planReusableInviteCreation(request))
  assert.equal(invoked, false)
  assert.deepEqual(f.state.writes, [])
})

test("unproven expiry or recipient evidence withholds delivery and leaves a content-free uncertain record", async t => {
  for (const failure of ["missing expiry", "unexpected recipients", "invalid recipients"]) {
    const f = await fixture(t)
    const request = f.request()
    if (failure === "missing expiry") f.state.alterRead = row => { delete row.expires_at }
    else f.state.recipientCsv = failure === "unexpected recipients" ? "user_id\n701\n" : privateCode
    const plan = await f.service.planReusableInviteCreation(request)
    await assert.rejects(f.service.executeReusableInviteCreation(request, plan.digest))
    const audit = await f.service.listActivity()
    assert.match(JSON.stringify(audit.entries), /uncertain/u)
    assert.doesNotMatch(JSON.stringify(audit.entries), new RegExp(privateCode + "|Community welcome link"))
    await assert.rejects(stat(request.outputFile), { code: "ENOENT" })
    await assert.rejects(f.service.executeReusableInviteCreation(request, plan.digest))
    assert.equal(f.state.writes.length, 1)
  }
})

for (const variant of ["matched offsets", "read drift", "short lifetime", "invalid calendar"] as const) {
  test(`reusable invite requires exact calendar and lifetime evidence for ${variant}`, async t => {
    const f = await fixture(t)
    const request = f.request(3600, 3)
    const date = variant === "invalid calendar" ? "2026-02-30" : "2026-02-28"
    const setTimestamps = (row: Record<string, unknown>, read: boolean) => {
      const offset = read ? "+01:00" : "Z"
      const fraction = read && variant === "read drift" ? "123456780" : "123456789"
      row.created_at = date + (read ? "T01" : "T00") + ":00:00." + fraction + offset
      row.expires_at = date + (read ? "T02" : "T01") + ":00:00." + (variant === "short lifetime" ? "123456788" : fraction) + offset
    }
    f.state.alterCreate = row => setTimestamps(row, false)
    f.state.alterRead = row => setTimestamps(row, true)
    const plan = await f.service.planReusableInviteCreation(request)
    const execution = f.service.executeReusableInviteCreation(request, plan.digest)
    if (variant === "matched offsets") {
      await execution
      assert.equal(JSON.parse(await readFile(request.outputFile, "utf8")).createdAt, "2026-02-28T00:00:00.123456789Z")
    } else {
      await assert.rejects(execution, variant)
      await assert.rejects(stat(request.outputFile), { code: "ENOENT" })
    }
    assert.equal(f.state.writes.length, 1)
  })
}

test("local MCP reusable invite confirmation binds both unlimited dimensions and private destination", async t => {
  const f = await fixture(t)
  const client = await adminReviewClient(t, f.config, f.service)
  const request = f.request()
  const plan = await client.callTool({ name: "plan_reusable_invite_creation", arguments: request })
  assert.notEqual(plan.isError, true, JSON.stringify(plan.content))
  const { digest } = plan.structuredContent as { digest: string }
  const execute = (fields: object, state?: string) => client.request({
    method: "tools/call", params: { name: "execute_reusable_invite_creation", arguments: { ...fields, planDigest: digest },
      ...(state ? { requestState: state, inputResponses: { reusableInviteApproval: { action: "accept", content: { approve: true } } } } : {}) },
  }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
  const prompt = await execute(request)
  assert.ok("requestState" in prompt && typeof prompt.requestState === "string", JSON.stringify(prompt))
  assert.match(JSON.stringify(prompt.inputRequests), /no expir/iu)
  assert.match(JSON.stringify(prompt.inputRequests), /unlimited uses/iu)
  await execute({ ...request, outputFile: request.outputFile + "-other" }, prompt.requestState)
  assert.deepEqual(f.state.writes, [])
  const response = await execute(request, prompt.requestState)
  assert.match(JSON.stringify(response), /completed/u)
  assert.doesNotMatch(JSON.stringify(response), new RegExp(privateCode))
  await execute(request, prompt.requestState)
  assert.equal(f.state.writes.length, 1)
})
