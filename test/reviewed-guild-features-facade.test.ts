import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import test from "node:test"
import { featureRequest } from "./guild-feature-fixture.js"
import { reviewedGuildFeatureFixture as fixture } from "./reviewed-guild-features-fixture.js"

test("feature facade refuses old Community write authority before contacting feature state", async context => {
  const f = await fixture(context, false)
  await assert.rejects(f.service.planGuildFeatureChange(featureRequest), /disabled/u)
  assert.equal(f.state.reads, 0)
  assert.equal(f.state.writes, 0)
})

test("feature facade binds real native execution and read-only verification to one identity", async context => {
  const f = await fixture(context, true, true)
  const plan = await f.service.planGuildFeatureChange(featureRequest)
  assert.equal(plan.applicationId, "500")
  assert.equal(plan.botId, "400")
  const result = await f.service.executeGuildFeatureChange(featureRequest, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(f.state.writes, 1)
  assert.deepEqual(f.state.guild.features, ["UNKNOWN"])
  assert.equal(f.state.guild.rules_channel_id, null)
  const audit = await readFile(join(f.directory, "activity.jsonl"), "utf8")
  assert.equal((await f.service.verifyGuildFeatureChange(featureRequest)).status, "match")
  assert.equal(f.state.writes, 1)
  assert.equal(await readFile(join(f.directory, "activity.jsonl"), "utf8"), audit)
})

test("feature facade exposes a separate write-incapable fresh no-op check", async context => {
  const f = await fixture(context)
  const request = { guildId: "100", operationKey: "feature-facade-noop-0001", reviewReason: "Review the exact persistent invite flag", acknowledgeGuildWideFeatureChange: true, acknowledgeInvitePauseChange: true, changes: { invitesDisabled: false } } as const
  const plan = await f.service.planGuildFeatureChange(request)
  assert.equal(plan.writeRequired, false)
  assert.equal((await f.service.checkGuildFeatureNoOp(request, plan.digest)).status, "already-current")
  assert.equal((await f.service.verifyGuildFeatureChange(request)).status, "unproven")
  assert.equal(f.state.writes, 0)
  await assert.rejects(readFile(join(f.directory, "activity.jsonl")), { code: "ENOENT" })
})

test("an available old Community layout cannot authorize feature topology with Gateway off", async context => {
  const f = await fixture(context, true, false, true)
  assert.equal(f.config.allowGateway, false)
  assert.equal(f.layoutSource.layoutEnabled, true)
  await assert.rejects(f.service.planGuildFeatureChange(featureRequest))
  assert.equal(f.state.channelReads, 0)
  assert.equal(f.state.writes, 0)
})
