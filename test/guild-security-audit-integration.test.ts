import assert from "node:assert/strict"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { ConnectorService } from "../src/service.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { captureGuildSecurityAuditMcpResult } from "../src/guild-security-audit-mcp-contract.js"
import { createInviteReference } from "../src/invite-service.js"
import { loadFixtureConfig } from "./config-fixture.js"

const GUILD = "100000000000000001", CHANNEL = "200000000000000001", ROLE = "300000000000000001"
const APP = "900000000000000001", BOT = "900000000000000002", OWNER = "900000000000000003"
const PRIVATE = "private-security-evidence"

test("native transport through facade collector evaluator and MCP projection reads fresh without persistence", async context => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-security-integration-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  const config = loadFixtureConfig({ token: "synthetic-security-integration-token", stateHome: root, capabilities: { guildSecurityAudit: true }, scopes: { guildSecurityGuildIds: [GUILD] }, readScope: { guildIds: [GUILD], channelMode: "allowlist", channelIds: [CHANNEL] } })
  const requests: string[] = []
  let activityCalls = 0, globalFetchCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalFetchCalls++; throw new Error("Global network forbidden") })
  const referenceKey = new Uint8Array(32).fill(7)
  const expectedReference = createInviteReference(referenceKey, GUILD, "private-invite-capability")
  const service = new ConnectorService({ config, inviteOptions: { planKey: referenceKey }, activityStore: { async append() { activityCalls++; throw new Error("No activity write") }, async list() { activityCalls++; throw new Error("No activity read") } }, clientOptions: { apiBaseUrl: "https://security-integration.invalid/api/v10", maxRetries: 0, fetchImplementation: async (input, init) => {
    assert.equal(init?.method, "GET")
    assert.equal(init?.body, undefined)
    const url = new URL(String(input))
    assert.equal(url.origin, "https://security-integration.invalid")
    const route = url.pathname.slice("/api/v10".length) + url.search
    requests.push(route)
    let value: unknown
    if (route === "/applications/@me") value = { id: APP, bot: { id: BOT }, name: PRIVATE }
    else if (route === "/users/@me") value = { id: BOT, bot: true, username: PRIVATE }
    else if (route === `/guilds/${GUILD}?with_counts=true`) value = { id: GUILD, owner_id: OWNER, verification_level: 2, explicit_content_filter: 2, features: ["COMMUNITY", "MEMBER_VERIFICATION_GATE_ENABLED", "WELCOME_SCREEN_ENABLED"], rules_channel_id: CHANNEL, welcome_screen: { description: PRIVATE }, mfa_level: 1, approximate_member_count: 20, name: PRIVATE }
    else if (route === `/guilds/${GUILD}/roles`) value = [{ id: GUILD, permissions: "0", position: 0, managed: false, name: "@everyone" }, { id: ROLE, permissions: String(DISCORD_PERMISSIONS.MANAGE_GUILD | DISCORD_PERMISSIONS.MANAGE_WEBHOOKS), position: 1, managed: true, tags: { bot_id: BOT }, name: PRIVATE }]
    else if (route === `/guilds/${GUILD}/members/${BOT}`) value = { user: { id: BOT, bot: true, username: PRIVATE }, roles: [ROLE] }
    else if (route === `/guilds/${GUILD}/channels`) value = [{ id: CHANNEL, guild_id: GUILD, type: 0, parent_id: null, position: 0, permission_overwrites: [], name: PRIVATE, topic: PRIVATE }]
    else if (route === `/guilds/${GUILD}/roles/member-counts`) value = { [ROLE]: 1 }
    else if (route === `/guilds/${GUILD}/onboarding`) value = { guild_id: GUILD, enabled: true, mode: 0, prompts: [{ id: "400000000000000001", type: 0, title: PRIVATE, single_select: false, required: false, in_onboarding: true, options: [] }], default_channel_ids: [CHANNEL] }
    else if (route === `/guilds/${GUILD}/invites`) value = [{ code: "private-invite-capability", guild: { id: GUILD }, channel: { id: CHANNEL }, roles: [], max_age: 0, max_uses: 0 }]
    else if (route === `/guilds/${GUILD}/webhooks`) value = [{ id: "500000000000000001", type: 1, guild_id: GUILD, channel_id: CHANNEL, application_id: null, name: PRIVATE, token: "private-webhook-capability" }]
    else if (route === `/guilds/${GUILD}/auto-moderation/rules`) value = []
    else throw new Error("Unexpected read route")
    return new Response(JSON.stringify(value), { status: 200 })
  } } })
  referenceKey.fill(9)
  for (let pass = 0; pass < 2; pass++) {
    const result = await service.auditGuildSecurity({ guildId: GUILD })
    assert.deepEqual(captureGuildSecurityAuditMcpResult(result, { applicationId: APP, botId: BOT, guildId: GUILD }), JSON.parse(JSON.stringify(result)))
    assert.equal(result.checks.find(check => check.code === "webhooks")?.state, "checked")
    assert.equal(result.checks.find(check => check.code === "onboarding-power")?.state, "checked")
    const [rules, guide, mfa] = result.setupReview
    assert.equal(rules.membershipScreeningEnabled, true)
    assert.equal(rules.state, "manual-check")
    assert.equal(guide.onboardingEnabled, true)
    assert.equal(guide.state, "manual-check")
    assert.equal(mfa.state, "enabled")
    assert.ok(result.findings.some(row => row.code === "invites-permanent"))
    assert.ok(result.findings.flatMap(row => row.targets).some(target => target.kind === "invite" && target.reference === expectedReference))
    assert.ok(result.findings.some(row => row.code === "webhooks"))
    assert.ok(result.findings.some(row => row.code === "automod-none"))
    assert.equal(result.coverage.complete, false)
    assert.doesNotMatch(JSON.stringify(result), /private-security|private-invite|private-webhook|username|topic|token/u)
  }
  for (const route of ["/applications/@me", "/users/@me", `/guilds/${GUILD}?with_counts=true`, `/guilds/${GUILD}/roles`]) assert.equal(requests.filter(value => value === route).length, 2)
  const completedReads = requests.length
  await assert.rejects(service.auditGuildSecurity({ guildId: "100000000000000002" }), /scope/u)
  let selectorCalls = 0
  await assert.rejects(service.auditGuildSecurity(Object.defineProperty({}, "guildId", { get() { selectorCalls++; return GUILD } }) as { guildId: string }), /invalid or unavailable/u)
  assert.equal(selectorCalls, 0)
  assert.equal(requests.length, completedReads)
  assert.equal(requests.some(route => route.includes("messages") || route.endsWith("/members") || route.includes("audit-logs")), false)
  assert.equal(globalFetchCalls, 0)
  assert.equal(activityCalls, 0)
  assert.deepEqual(await readdir(root), [])
})
