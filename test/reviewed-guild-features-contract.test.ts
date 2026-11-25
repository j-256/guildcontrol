import assert from "node:assert/strict"
import test from "node:test"
import { Ajv2020 } from "ajv/dist/2020.js"
import { guildFeatureFailureResultSchema, guildFeaturePlanInputSchema, guildFeatureExecuteInputSchema, privateGuildFeatureMcpInput, parseGuildFeatureMcpAudit, parseGuildFeatureMcpPlan } from "../src/guild-feature-mcp-contract.js"
import { guildFeatureRequestDigest, guildFeatureVerificationKey } from "../src/guild-feature-service.js"
import { featureRequest } from "./guild-feature-fixture.js"
import { reviewedGuildFeatureFixture } from "./reviewed-guild-features-fixture.js"

const invalid = "Discord guild feature input or evidence is invalid or unavailable"

test("guild feature published and runtime requests agree on closed conditional acknowledgement structure", () => {
  for (const schema of [guildFeaturePlanInputSchema, guildFeatureExecuteInputSchema]) {
    const advertised = new Ajv2020({ strict: false }).compile(schema.toJSONSchema())
    const request = { ...featureRequest }
    assert.equal(schema.safeParse(request).success, true)
    assert.equal(advertised(request), true, JSON.stringify(advertised.errors))
    const missing = { ...request } as Record<string, unknown>
    delete missing.acknowledgeCommunityDisablement
    for (const value of [missing, { ...request, changes: {} }, { ...request, features: [] }, { ...request, changes: { communityEnabled: true } }, { ...request, changes: { invitesDisabled: true } }, { ...request, changes: { discoveryEnabled: true } }, { ...request, acknowledgeRaidAlertChange: true }]) {
      assert.equal(schema.safeParse(value).success, false)
      assert.equal(advertised(value), false, JSON.stringify(value))
    }
    const invitation = { ...request, changes: { invitesDisabled: false }, acknowledgeInvitePauseChange: true } as Record<string, unknown>
    delete invitation.acknowledgeCommunityDisablement
    assert.equal(schema.safeParse(invitation).success, true)
    assert.equal(advertised(invitation), true)
  }
})

test("guild feature private Standard Schema rejects hostile and unknown values without disclosing them", () => {
  let callbacks = 0
  const value = { ...featureRequest }
  Object.defineProperty(value, "changes", { enumerable: true, get() { callbacks++; throw Error("private caller value") } })
  const schema = privateGuildFeatureMcpInput(guildFeaturePlanInputSchema)
  for (const input of [value, { ...featureRequest, privateUnknownField: "private caller value" }]) {
    const result = schema["~standard"].validate(input)
    assert.deepEqual(result, { issues: [{ message: invalid }] })
  }
  assert.equal(callbacks, 0)
})

test("guild feature plan projection binds exact guild identity, request digest and no-op truth", async context => {
  const f = await reviewedGuildFeatureFixture(context, true, true)
  const plan = await f.service.planGuildFeatureChange(featureRequest)
  const pins = { applicationId: "500", botId: "400" }
  const digest = guildFeatureRequestDigest(guildFeatureVerificationKey("feature-fixture"), "500", "400", featureRequest)
  assert.deepEqual(parseGuildFeatureMcpPlan(plan, featureRequest, pins, digest, guildFeatureVerificationKey("feature-fixture")), plan)
  for (const bad of [{ ...plan, guildId: "101" }, { ...plan, botId: "401" }, { ...plan, requestDigest: "hmac-sha256:" + "f".repeat(64) }, { ...plan, writeRequired: false, status: "already-current" }, { ...plan, topology: null }, { ...plan, changes: { invitesDisabled: true } }]) assert.throws(() => parseGuildFeatureMcpPlan(bad, featureRequest, pins, digest, guildFeatureVerificationKey("feature-fixture")))
  assert.equal(f.state.writes, 0)
})

test("authenticated Community review rejects replaced routing, topology and warnings under the same plan digest", async context => {
  const f = await reviewedGuildFeatureFixture(context, true, true)
  const plan = await f.service.planGuildFeatureChange(featureRequest)
  const key = guildFeatureVerificationKey("feature-fixture")
  const digest = guildFeatureRequestDigest(key, "500", "400", featureRequest)
  const pins = { applicationId: "500", botId: "400" }
  assert.ok(plan.routingToClear && plan.topology)
  for (const substitution of [
    { routingToClear: { ...plan.routingToClear, rulesChannelId: null } },
    { routingToClear: { ...plan.routingToClear, safetyAlertsChannelId: "303" } },
    { topology: { ...plan.topology, opaqueChannelCount: plan.topology.opaqueChannelCount + 1 } },
    { warnings: [] }, { warnings: ["untrusted warning"] },
  ]) assert.throws(() => parseGuildFeatureMcpPlan({ ...plan, ...substitution }, featureRequest, pins, digest, key))
  const audit = await f.service.getGuildFeatureConfiguration("100")
  assert.throws(() => parseGuildFeatureMcpAudit({ ...audit, warnings: ["untrusted warning"] }, "100", pins))
  assert.match(plan.warnings.join(" "), /undocumented/i)
})

test("published and private feature failure schemas enforce the returned execution stages", () => {
  const base = { schemaVersion: 1, applicationId: "500", botId: "400", guildId: "100", activityId: "owned",
    operationKeyHash: "sha256:" + "b".repeat(64), planDigest: "hmac-sha256:" + "a".repeat(64),
    status: "failed", error: "refused", mutationAttempted: true, responseMatched: false, readbackMatched: false, auditRecorded: true, terminalRecorded: true }
  const advertised = new Ajv2020({ strict: false }).compile(guildFeatureFailureResultSchema.toJSONSchema())
  const cases: Array<[Record<string, unknown>, boolean]> = [
    [{}, true], [{ error: "ownership-lost" }, false], [{ auditRecorded: false }, false], [{ responseMatched: true }, false],
    [{ status: "uncertain", error: "ownership-lost", responseMatched: true, terminalRecorded: false, auditRecorded: false }, true],
    [{ status: "uncertain", error: "ownership-lost" }, false], [{ status: "uncertain", error: "mutation-unproven", activityId: null }, false],
    [{ status: "record-failed", error: "record-unavailable", responseMatched: true, readbackMatched: true }, true],
    [{ status: "record-failed", error: "record-unavailable" }, false],
  ]
  for (const [change, expected] of cases) {
    const value = { ...base, ...change }
    assert.equal(guildFeatureFailureResultSchema.safeParse(value).success, expected, JSON.stringify(change))
    assert.equal(advertised(value), expected, JSON.stringify(change))
  }
})
