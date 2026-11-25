import assert from "node:assert/strict"
import test from "node:test"

import { DiscordClient } from "../src/discord-client.js"
import * as features from "../src/guild-features.js"

import { baseGuild } from "./guild-feature-fixture.js"

const request = {
  guildId: "100", operationKey: "test-feature-0001", reviewReason: "bounded change",
  acknowledgeGuildWideFeatureChange: true, changes: { invitesDisabled: false }, acknowledgeInvitePauseChange: true,
}

test("capture owns exact acknowledged selections and refuses unknown or active input", () => {
  const copy = structuredClone(request)
  const result = features.normalizeGuildFeatureChangeRequest(copy)
  copy.changes.invitesDisabled = true
  assert.deepEqual(result.changes, { invitesDisabled: false })
  assert.match(result.operationKeyHash, /^sha256:/)
  for (const change of [
    { changes: {} }, { changes: { communityEnabled: true } }, { changes: { features: [] } },
    { acknowledgeInvitePauseChange: undefined }, { acknowledgePublicDiscovery: true }, { extra: 1 },
  ]) assert.throws(() => features.normalizeGuildFeatureChangeRequest({ ...request, ...change }))
  let reads = 0
  assert.throws(() => features.captureGuildFeatureChangeRequest({ ...request, get reviewReason() { reads++; return "private" } }))
  assert.equal(reads, 0)
})

test("native preflight preserves every other flag and requests exact routing clearance", () => {
  const changes = { communityEnabled: false, discoveryEnabled: false } as const
  assert.deepEqual(features.guildFeatureBody({ beforeFeatures: baseGuild.features, changes }), {
    features: ["UNKNOWN"], rules_channel_id: null, public_updates_channel_id: null, safety_alerts_channel_id: null,
  })
  assert.deepEqual(features.guildFeatureBody({ beforeFeatures: ["INVITES_DISABLED"], changes: { invitesDisabled: false } }), { features: [] })
  assert.throws(() => features.guildFeatureBody({ beforeFeatures: baseGuild.features, changes: { communityEnabled: false } }))
  assert.throws(() => features.guildFeatureBody({ beforeFeatures: [], changes: { discoveryEnabled: true } }))
})

test("projected guild evidence preserves exact timestamps and distinguishes partial from invalid", () => {
  const complete = features.projectGuildFeatureEvidence(baseGuild, "100")
  assert.equal(complete.preserved.complete, true)
  assert.match(JSON.stringify(complete.preserved), /01:00:00\+01:00/)
  const partial: Partial<typeof baseGuild> = { ...baseGuild }
  delete partial.widget_enabled
  assert.deepEqual(features.projectGuildFeatureEvidence(partial, "100").preserved, { complete: false, missingFields: ["widget_enabled"] })
  delete partial.rules_channel_id
  assert.throws(() => features.projectGuildFeatureEvidence(partial, "100"))
  assert.throws(() => features.projectGuildFeatureEvidence({ ...baseGuild, incidents_data: { ...baseGuild.incidents_data, invites_disabled_until: "2026-02-30T12:00:00Z" } }, "100"))
})

test("native feature PATCH is protected, exact and strict about success status", async () => {
  const calls: Array<{ method: string | undefined; body: unknown }> = []
  let status = 200
  const client = new DiscordClient({ token: "fixture", fetchImplementation: async (_url, init) => {
    calls.push({ method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null })
    return Response.json(baseGuild, { status })
  } })
  const input = { beforeFeatures: ["INVITES_DISABLED"], changes: { invitesDisabled: false } }
  assert.equal((await client.modifyGuildFeatures("100", input, "fixture reason")).id, "100")
  assert.equal((await client.getGuildFeatureEvidence("100")).ownerId, "200")
  status = 201
  await assert.rejects(client.modifyGuildFeatures("100", input, "fixture reason"))
  assert.deepEqual(calls, [{ method: "PATCH", body: { features: [] } }, { method: "GET", body: null }, { method: "PATCH", body: { features: [] } }])
})

test("feature observations reject contradictory duplicate provider keys without leaking the private values", async () => {
  const client = new DiscordClient({ token: "hidden", fetchImplementation: async () => new Response(JSON.stringify(baseGuild).replace('"features":', '"features":["PRIVATE"],"features":')) })
  await assert.rejects(client.getGuildFeatureEvidence("100"), error => error instanceof Error && !error.message.includes("PRIVATE"))
})

test("native derives every supported combination from the complete observed set", () => {
  for (const community of [undefined, false] as const) for (const discovery of [undefined, false, true]) {
    for (const invites of [undefined, false, true]) for (const raid of [undefined, false, true]) {
      const changes = {
        ...(community === undefined ? {} : { communityEnabled: community }), ...(discovery === undefined ? {} : { discoveryEnabled: discovery }),
        ...(invites === undefined ? {} : { invitesDisabled: invites }), ...(raid === undefined ? {} : { raidAlertsDisabled: raid }),
      }
      const input = { beforeFeatures: ["COMMUNITY", "DISCOVERABLE", "UNCHANGED"], changes }
      if (!Object.keys(changes).length || community === false && discovery !== false) {
        assert.throws(() => features.guildFeatureBody(input))
        continue
      }
      const expected = ["UNCHANGED"]
      if (community === undefined) expected.push("COMMUNITY")
      if (discovery !== false) expected.push("DISCOVERABLE")
      if (invites) expected.push("INVITES_DISABLED")
      if (raid) expected.push("RAID_ALERTS_DISABLED")
      const body = features.guildFeatureBody(input)
      assert.deepEqual(body.features, expected.sort())
      assert.equal(Object.hasOwn(body, "rules_channel_id"), community === false)
    }
  }
})
test("complete projection distinguishes every missing preserved key and incident null semantics", () => {
  for (const key of ["verification_level", "default_message_notifications", "explicit_content_filter", "system_channel_flags", "system_channel_id", "afk_channel_id",
    "afk_timeout", "preferred_locale", "premium_progress_bar_enabled", "widget_enabled", "widget_channel_id", "incidents_data"]) {
    const input: Record<string, unknown> = { ...baseGuild }
    delete input[key]
    assert.deepEqual(features.projectGuildFeatureEvidence(input, "100").preserved, { complete: false, missingFields: [key] })
  }
  const preserved = (incidents_data: unknown) => features.projectGuildFeatureEvidence({ ...baseGuild, incidents_data }, "100").preserved
  assert.notDeepEqual(preserved(null), preserved({ dms_disabled_until: null, invites_disabled_until: null }))
  assert.deepEqual(preserved({ dms_disabled_until: null }), { complete: false, missingFields: ["incidents_data.invites_disabled_until"] })
  for (const changes of [
    { owner_id: "0200" }, { features: ["A", "A"] }, { system_channel_flags: -1 }, { preferred_locale: "a".repeat(101) },
    { preferred_locale: "\uD800" }, { rules_channel_id: "0301" }, { afk_timeout: 123 }, { incidents_data: { dms_disabled_until: false } },
  ]) assert.throws(() => features.projectGuildFeatureEvidence({ ...baseGuild, ...changes }, "100"))
})

test("native options, exact selection ownership and failures keep private caller and provider material out of diagnostics", async () => {
  let calls = 0
  const client = new DiscordClient({ token: "token-secret", fetchImplementation: async (url, init) => {
    calls++
    assert.equal(new URL(String(url)).pathname, "/api/v10/guilds/100")
    assert.equal(new Headers(init?.headers).get("X-Audit-Log-Reason"), "private%20reason")
    return Response.json({ code: "private-code", message: "private-provider-secret", retry_after: 0 }, { status: 429 })
  } })
  const valid = { beforeFeatures: ["RAID_ALERTS_DISABLED"], changes: { raidAlertsDisabled: false } }
  const invalid = [{ ...valid, features: [] }, { beforeFeatures: ["RAID_ALERTS_DISABLED", "RAID_ALERTS_DISABLED"], changes: valid.changes },
    { beforeFeatures: ["PRIVATE-EVENT"], changes: valid.changes }, { ...valid, changes: { raidAlertsDisabled: "false" } }, { ...valid, changes: {} }]
  for (const input of invalid) await assert.rejects(client.modifyGuildFeatures("100", input as typeof valid, "private reason"))
  await assert.rejects(client.modifyGuildFeatures("100", valid, "private reason", { method: "PUT" } as never))
  assert.equal(calls, 0)
  await assert.rejects(client.modifyGuildFeatures("100", valid, "private reason"), error => {
    assert.ok(error instanceof Error)
    assert.doesNotMatch(error.message, /private|token-secret/)
    return true
  })
  assert.equal(calls, 1)
})

test("native mutation response requires complete preserved guild evidence independently", async () => {
  const partial: Partial<typeof baseGuild> = { ...baseGuild }
  delete partial.widget_channel_id
  const client = new DiscordClient({ token: "fixture", fetchImplementation: async () => Response.json(partial) })
  assert.equal((await client.getGuildFeatureEvidence("100")).preserved.complete, false)
  await assert.rejects(client.modifyGuildFeatures("100", { beforeFeatures: baseGuild.features, changes: { invitesDisabled: true } }, "fixture"))
})
