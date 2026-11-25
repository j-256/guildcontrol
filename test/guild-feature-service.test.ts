import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { GuildFeatureService, guildFeatureVerificationKey } from "../src/guild-feature-service.js"
import { GuildFeatureExecutionError } from "../src/errors.js"
import { featureFixture, featureRequest } from "./guild-feature-fixture.js"

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const dir = await mkdtemp(join(tmpdir(), "guild-feature-workflow-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const deps = featureFixture(dir)
  const options = { ...deps, verificationKey: guildFeatureVerificationKey("fixture-token") }
  const service = new GuildFeatureService(options)
  return { ...deps, options, service, dir }
}
const app = "500", bot = "400"
test("real file execution clears routing once and verifies preserved state independently without a clock", async t => {
  const { service, options, state, dir, activityStore } = await fixture(t)
  const plan = await service.plan(app, bot, featureRequest)
  assert.equal(plan.writeRequired, true)
  assert.equal(plan.routingToClear?.rulesChannelId, "301")
  assert.equal(plan.topology?.modeledChannelCount, 2)
  const result = await service.execute(app, bot, featureRequest, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(state.writes, 1)
  assert.deepEqual(state.guild.features, ["UNKNOWN"])
  const verify = new GuildFeatureService({ ...options, clock() { throw new Error("verification sampled the clock") } })
  assert.equal((await verify.verify(app, bot, featureRequest)).status, "match")
  assert.equal((await verify.verify(app, bot, { ...featureRequest, reviewReason: "changed" })).status, "unproven")
  state.guild.widget_enabled = false
  assert.equal((await verify.verify(app, bot, featureRequest)).status, "drift")
  assert.deepEqual((await activityStore.list()).entries.map(row => row.status).sort(), ["completed", "pending"])
  const log = await readFile(join(dir, "activity.jsonl"), "utf8")
  for (const secret of ["UNKNOWN", "private audit text", "future-Locale", "+01:00", "fixture-token"]) assert.ok(!log.includes(secret))
  await assert.rejects(service.execute(app, bot, featureRequest, plan.digest))
  assert.equal(state.writes, 1)
})
test("a fresh no-op check cannot cross into execution", async t => {
  const { service, state, activityStore } = await fixture(t)
  const request = { ...featureRequest, changes: { invitesDisabled: false }, acknowledgeCommunityDisablement: undefined, acknowledgeInvitePauseChange: true } as const
  const { acknowledgeCommunityDisablement: _unused, ...authored } = request
  const plan = await service.plan(app, bot, authored)
  assert.equal(plan.writeRequired, false)
  assert.equal((await service.checkNoOp(app, bot, authored, plan.digest)).activityId, null)
  state.guild.features = ["INVITES_DISABLED"]
  await assert.rejects(service.checkNoOp(app, bot, authored, plan.digest))
  assert.equal(state.writes, 0)
  assert.equal(state.channelReads, 0)
  assert.deepEqual((await activityStore.list()).entries, [])
})
test("unselected response drift cannot be repaired by a matching independent GET", async t => {
  const { service, state, writeCoordinator } = await fixture(t)
  const plan = await service.plan(app, bot, featureRequest)
  state.tweakResponse = value => ({ ...value, features: [] })
  await assert.rejects(service.execute(app, bot, featureRequest, plan.digest), error => {
    assert.ok(error instanceof GuildFeatureExecutionError)
    assert.equal(error.result.status, "uncertain")
    assert.equal(error.result.responseMatched, false)
    return true
  })
  assert.equal((await writeCoordinator.list()).claims.length, 1)
  assert.equal((await service.verify(app, bot, featureRequest)).status, "unproven")
})

test("a definite refusal spends its key and keeps the coordinated targets quarantined", async t => {
  const { service, state, writeCoordinator } = await fixture(t)
  const plan = await service.plan(app, bot, featureRequest)
  state.fail = 403
  await assert.rejects(service.execute(app, bot, featureRequest, plan.digest), error => {
    assert.ok(error instanceof GuildFeatureExecutionError)
    assert.equal(error.result.error, "refused")
    assert.equal(error.result.status, "failed")
    assert.equal(error.result.terminalRecorded, true)
    assert.equal(error.result.auditRecorded, true)
    return true
  })
  assert.equal((await writeCoordinator.list()).claims.length, 1)
  assert.equal(state.writes, 1)
})

test("missing mutation port on the selected path fails before spending a key", async t => {
  const { options, operationStore, activityStore, state } = await fixture(t)
  const service = new GuildFeatureService({ ...options, client: {} as typeof options.client })
  const plan = await service.plan(app, bot, featureRequest)
  await assert.rejects(service.execute(app, bot, featureRequest, plan.digest))
  assert.deepEqual((await activityStore.list()).entries, [])
  assert.equal(await operationStore.get("guild-feature-change", plan.operationKeyHash), undefined)
  assert.equal(state.writes, 0)
})

test("no write crosses changed role, scope, preservation or topology evidence after pending audit", async t => {
  for (const change of ["role", "policy", "widget", "deadline", "topology", "features"] as const) {
    const { options, state, activityStore, policy } = await fixture(t)
    let revoked = false
    const service = new GuildFeatureService({ ...options, policy: { ...policy, assertGuildFeatureChangeable() { if (revoked) throw new Error("revoked") } }, activityStore: {
      list: limit => activityStore.list(limit), async append(entry) {
        await activityStore.append(entry)
        if (entry.status !== "pending") return
        switch (change) {
          case "role": state.rolePermissions = "32"; break
          case "policy": revoked = true; break
          case "widget": state.guild.widget_channel_id = "303"; break
          case "deadline": state.guild.incidents_data = null; break
          case "topology": state.channels[0]!.position = 10; break
          case "features": state.guild.features = ["COMMUNITY", "DISCOVERABLE", "CHANGED"]
        }
      },
    } })
    const plan = await service.plan(app, bot, featureRequest)
    await assert.rejects(service.execute(app, bot, featureRequest, plan.digest))
    assert.equal(state.writes, 0, change)
  }
})
test("foreign pending ownership blocks dispatch and terminal writes", async t => {
  const { options, state, activityStore, operationStore } = await fixture(t)
  let foreign = false, finishes = 0
  const service = new GuildFeatureService({ ...options, activityStore: {
    list: limit => activityStore.list(limit), async append(entry) { await activityStore.append(entry); foreign = true },
  }, operationStore: {
    reserve: row => operationStore.reserve(row), async finish(row) { finishes++; await operationStore.finish(row) },
    async get(kind, hash) {
      const actual = await operationStore.get(kind, hash)
      return foreign && actual ? { ...actual, activityId: "foreign-owner" } : actual
    },
  } })
  const plan = await service.plan(app, bot, featureRequest)
  await assert.rejects(service.execute(app, bot, featureRequest, plan.digest), error => {
    assert.ok(error instanceof GuildFeatureExecutionError)
    assert.equal(error.result.error, "ownership-lost")
    return true
  })
  assert.equal(state.writes, 0)
  assert.equal(finishes, 0)
})
test("verification authenticates completed metadata before returning evidence", async t => {
  const { service, options, operationStore } = await fixture(t)
  const plan = await service.plan(app, bot, featureRequest)
  await service.execute(app, bot, featureRequest, plan.digest)
  const receipt = await operationStore.get("guild-feature-change", plan.operationKeyHash)
  assert.ok(receipt?.kind === "guild-feature-change")
  for (const delta of [{ applicationId: "501" }, { activityId: "foreign" }, { timestamp: "2026-01-01T00:00:00.000Z" }, { status: "pending" }, { receiptProof: plan.digest }, { effectDigest: plan.digest }, { selectionMask: 1 }]) {
    const verifier = new GuildFeatureService({ ...options, clock() { throw new Error("clock sampled") }, operationStore: {
      get: async () => ({ ...receipt, ...delta }) as typeof receipt, reserve() { throw new Error("reservation") }, finish() { throw new Error("finish") },
    } })
    assert.deepEqual(await verifier.verify(app, bot, featureRequest), { schemaVersion: 1, applicationId: app, botId: bot, guildId: "100", status: "unproven" })
  }
  const otherToken = new GuildFeatureService({ ...options, verificationKey: guildFeatureVerificationKey("rotated") })
  assert.equal((await otherToken.verify(app, bot, featureRequest)).status, "unproven")
})
test("partial audit exposes semantic state while incomplete evidence blocks planning", async t => {
  const { service, state } = await fixture(t)
  delete state.guild.widget_enabled
  const audit = await service.get(app, bot, "100")
  assert.equal(audit.preservationComplete, false)
  assert.equal(audit.current.communityEnabled, true)
  assert.equal(state.channelReads, 0)
  assert.ok(!JSON.stringify(audit).includes("future-Locale"))
  await assert.rejects(service.plan(app, bot, featureRequest))
})
test("Manage Guild permits invite and raid toggles and cannot plan Community or Discovery changes", async t => {
  const { service, state } = await fixture(t)
  state.rolePermissions = "32"
  await assert.rejects(service.plan(app, bot, featureRequest))
  const { acknowledgeCommunityDisablement: _unused, ...base } = featureRequest
  await assert.rejects(service.plan(app, bot, { ...base, changes: { discoveryEnabled: false } }))
  const request = { ...base, changes: { invitesDisabled: true, raidAlertsDisabled: true }, acknowledgeInvitePauseChange: true, acknowledgeRaidAlertChange: true } as const
  const reads = state.channelReads
  const plan = await service.plan(app, bot, request)
  assert.equal(plan.topology, null)
  assert.equal(plan.requiredPermission, "MANAGE_GUILD")
  await service.execute(app, bot, request, plan.digest)
  assert.equal(state.channelReads, reads)
  assert.deepEqual(state.guild.features, ["COMMUNITY", "DISCOVERABLE", "INVITES_DISABLED", "RAID_ALERTS_DISABLED", "UNKNOWN"])
})


test("a clean child process verifies durable authenticated state using read-only ports and the same credential", async t => {
  const { service, dir } = await fixture(t)
  const plan = await service.plan(app, bot, featureRequest)
  await service.execute(app, bot, featureRequest, plan.digest)
  const program = `
    import { GuildFeatureService, guildFeatureVerificationKey } from "./src/guild-feature-service.ts"
    import { featureFixture, featureRequest } from "./test/guild-feature-fixture.ts"
    const fixture = featureFixture(process.argv[1])
    Object.assign(fixture.state.guild, { features: ["UNKNOWN"], rules_channel_id: null, public_updates_channel_id: null, safety_alerts_channel_id: null })
    function forbidden() { throw new Error("write or clock access") }
    const verifier = new GuildFeatureService({ ...fixture, clock: forbidden, randomId: forbidden, client: { modifyGuildFeatures: forbidden },
      policy: { assertGuildFeatureAuditable() {}, assertGuildFeatureTopologyReadable() {}, assertGuildFeatureChangeable: forbidden }, activityStore: { append: forbidden, list: forbidden },
      writeCoordinator: { run: forbidden }, operationStore: { get: fixture.operationStore.get.bind(fixture.operationStore), finish: forbidden, reserve: forbidden },
      verificationKey: guildFeatureVerificationKey("fixture-token") })
    process.stdout.write(JSON.stringify(await verifier.verify("500", "400", featureRequest)))
  `
  const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", program, dir])
  assert.deepEqual(JSON.parse(stdout), { schemaVersion: 1, applicationId: app, botId: bot, guildId: "100", status: "match" })
})

test("a failed terminal audit or terminal receipt after matching readback stays quarantined and unproven", async t => {
  for (const failure of ["audit", "receipt"] as const) {
    const { options, operationStore, activityStore, writeCoordinator } = await fixture(t)
    const service = new GuildFeatureService({ ...options, operationStore: {
      get: operationStore.get.bind(operationStore), reserve: operationStore.reserve.bind(operationStore),
      async finish(receipt) { if (failure === "receipt") throw new Error("private storage diagnostic"); await operationStore.finish(receipt) },
    }, activityStore: {
      list: activityStore.list.bind(activityStore), async append(entry) {
        if (failure === "audit" && entry.status === "completed") throw new Error("private audit diagnostic")
        await activityStore.append(entry)
      },
    } })
    const plan = await service.plan(app, bot, featureRequest)
    await assert.rejects(service.execute(app, bot, featureRequest, plan.digest), error => {
      assert.ok(error instanceof GuildFeatureExecutionError)
      assert.equal(error.result.status, "record-failed")
      assert.equal(error.result.error, "record-unavailable")
      assert.equal(error.result.mutationAttempted, true)
      assert.equal(error.result.responseMatched, true)
      assert.equal(error.result.readbackMatched, true)
      assert.equal(error.result.auditRecorded, failure === "receipt")
      assert.equal(error.result.terminalRecorded, false)
      assert.ok(!JSON.stringify(error.result).includes("private"))
      return true
    })
    assert.equal((await service.verify(app, bot, featureRequest)).status, "unproven")
    assert.equal((await writeCoordinator.list()).claims.length, 1)
  }
})

test("a matching provider response cannot conceal independent guild, incident or channel drift", async t => {
  for (const field of ["deadline", "routing", "opaque", "move", "owner"] as const) {
    const { service, state, writeCoordinator } = await fixture(t)
    const plan = await service.plan(app, bot, featureRequest)
    state.tweakResponse = value => {
      switch (field) {
        case "deadline": state.guild.incidents_data = { invites_disabled_until: null, dms_disabled_until: null }; break
        case "routing": state.guild.rules_channel_id = "301"; break
        case "opaque": state.channels.push({ id: "901", type: 88, guild_id: "100", position: 3 }); break
        case "move": state.channels[0]!.position = 10; break
        case "owner": state.guild.owner_id = "201"; break
      }
      return value
    }
    await assert.rejects(service.execute(app, bot, featureRequest, plan.digest), error => {
      assert.ok(error instanceof GuildFeatureExecutionError)
      assert.equal(error.result.responseMatched, true, field)
      assert.equal(error.result.readbackMatched, false, field)
      assert.equal(error.result.status, "uncertain", field)
      return true
    })
    assert.equal((await writeCoordinator.list()).claims.length, 1)
  }
})

test("a post-dispatch foreign receipt prevents readback or writing terminal records under another owner", async t => {
  const { options, state, operationStore } = await fixture(t)
  let foreign = false, finishes = 0
  state.tweakResponse = guild => { foreign = true; return guild }
  const service = new GuildFeatureService({ ...options, operationStore: {
    async get(kind, hash) { const row = await operationStore.get(kind, hash); return foreign && row ? { ...row, activityId: "other" } : row },
    async finish(row) { finishes++; await operationStore.finish(row) }, reserve: operationStore.reserve.bind(operationStore),
  } })
  const plan = await service.plan(app, bot, featureRequest)
  await assert.rejects(service.execute(app, bot, featureRequest, plan.digest), error => {
    assert.ok(error instanceof GuildFeatureExecutionError)
    assert.equal(error.result.status, "uncertain")
    assert.equal(error.result.error, "ownership-lost")
    assert.equal(error.result.mutationAttempted, true)
    assert.equal(error.result.terminalRecorded, false)
    return true
  })
  assert.equal(finishes, 0)
})

test("feature quarantine conflicts with existing Community, incident and invite collections in another coordinator", async t => {
  const { service, state, dir, operationStore } = await fixture(t)
  const plan = await service.plan(app, bot, featureRequest)
  state.tweakResponse = guild => ({ ...guild, features: [] })
  await assert.rejects(service.execute(app, bot, featureRequest, plan.digest))
  const { FileWriteCoordinator } = await import("../src/write-coordination.js")
  const reader = new FileWriteCoordinator(join(dir, "coordination"), operationStore)
  let callbacks = 0
  for (const [kind, collection] of [
    ["guild-community-change", "community"], ["guild-incident-action-change", "incident-actions"], ["guild-settings-change", "guild-settings"],
  ] as const) {
    await assert.rejects(reader.run({ kind, planDigest: plan.digest, operationKeyHash: plan.operationKeyHash,
      targets: [{ kind: "guild-collection", guildId: "100", collection }] }, async () => { callbacks++ }), /quarantin/u)
  }
  await assert.rejects(reader.run({ kind: "invite-target-change", planDigest: plan.digest, operationKeyHash: plan.operationKeyHash, targets: [
    { kind: "guild-collection", guildId: "100", collection: "invites" }, { kind: "channel", id: "301" },
  ] }, async () => { callbacks++ }), /quarantin/u)
  assert.equal(callbacks, 0)
})

test("public request digest binds the same owned request and identity used by planning", async t => {
  const { guildFeatureRequestDigest } = await import("../src/guild-feature-service.js")
  const { service, options } = await fixture(t)
  const plan = await service.plan(app, bot, featureRequest)
  assert.equal(guildFeatureRequestDigest(options.verificationKey, app, bot, featureRequest), plan.requestDigest)
  assert.notEqual(guildFeatureRequestDigest(options.verificationKey, "501", bot, featureRequest), plan.requestDigest)
  assert.notEqual(guildFeatureRequestDigest(options.verificationKey, app, bot, { ...featureRequest, reviewReason: "another" }), plan.requestDigest)
})

test("coordinator settlement quarantines a different completed receipt on its final read", async t => {
  const { options, operationStore, dir } = await fixture(t)
  const { FileWriteCoordinator } = await import("../src/write-coordination.js")
  const writeCoordinator = new FileWriteCoordinator(join(dir, "coordination"), {
    get: async (kind, hash) => {
      const row = await operationStore.get(kind, hash)
      return row?.kind === "guild-feature-change" && row.status === "completed" ? { ...row, effectDigest: row.requestDigest } : row
    },
    finish: operationStore.finish.bind(operationStore), reserve: operationStore.reserve.bind(operationStore),
  })
  const service = new GuildFeatureService({ ...options, writeCoordinator })
  const plan = await service.plan(app, bot, featureRequest)
  await assert.rejects(service.execute(app, bot, featureRequest, plan.digest), /quarantin/u)
  assert.equal((await writeCoordinator.list()).claims.length, 1)
})

test("an overlapping identical confirmation spends one key and leaves later work available", async t => {
  const { options, writeCoordinator, state } = await fixture(t)
  let entered = 0
  let release!: () => void
  const bothReady = new Promise<void>(resolve => { release = resolve })
  const service = new GuildFeatureService({ ...options, writeCoordinator: {
    async run(intent, operation) {
      if (++entered === 2) release()
      await bothReady
      return writeCoordinator.run(intent, operation)
    },
  } })
  const plan = await service.plan(app, bot, featureRequest)
  const attempts = await Promise.allSettled([service.execute(app, bot, featureRequest, plan.digest), service.execute(app, bot, featureRequest, plan.digest)])
  assert.equal(attempts.filter(attempt => attempt.status === "fulfilled").length, 1)
  assert.equal(state.writes, 1)
  assert.equal((await writeCoordinator.list()).claims.length, 0)
  const next = { guildId: "100", operationKey: "feature-later-after-duplicate", reviewReason: "review", acknowledgeGuildWideFeatureChange: true,
    acknowledgeInvitePauseChange: true, changes: { invitesDisabled: true } } as const
  const later = await service.plan(app, bot, next)
  assert.equal((await service.execute(app, bot, next, later.digest)).status, "completed")
})

test("selected topology rechecks Gateway authority at final prewrite, after dispatch, and in read-only verification", async t => {
  for (const stage of ["pending", "mutation", "verification"] as const) {
    const { options, policy, activityStore, state } = await fixture(t)
    let enabled = true
    policy.assertGuildFeatureTopologyReadable = () => { if (!enabled) throw new Error("Gateway disabled") }
    const service = new GuildFeatureService({ ...options, activityStore: {
      list: activityStore.list.bind(activityStore), async append(entry) {
        await activityStore.append(entry)
        if (stage === "pending" && entry.status === "pending") enabled = false
      },
    } })
    const plan = await service.plan(app, bot, featureRequest)
    if (stage === "mutation") state.tweakResponse = value => { enabled = false; return value }
    if (stage === "verification") {
      assert.equal((await service.execute(app, bot, featureRequest, plan.digest)).status, "completed")
      enabled = false
      const reads = state.transportCalls
      await assert.rejects(service.verify(app, bot, featureRequest), /Gateway disabled/)
      assert.equal(state.transportCalls, reads)
    } else {
      await assert.rejects(service.execute(app, bot, featureRequest, plan.digest), error => {
        assert.ok(error instanceof GuildFeatureExecutionError)
        assert.equal(error.result.status, stage === "pending" ? "failed" : "uncertain")
        return true
      })
    }
    assert.equal(state.writes, stage === "pending" ? 0 : 1)
  }
})

test("racing reservations keep pending, foreign, and uncertain receipts quarantined", async t => {
  for (const variant of ["pending", "foreign-completed", "uncertain"] as const) {
    const { options, operationStore, writeCoordinator, state } = await fixture(t)
    const service = new GuildFeatureService({ ...options, operationStore: {
      get: operationStore.get.bind(operationStore), finish: operationStore.finish.bind(operationStore),
      async reserve(pending) {
        assert.ok(pending.kind === "guild-feature-change")
        const owned = { ...pending, activityId: "other-operation" }
        await operationStore.reserve(owned)
        if (variant === "foreign-completed") await operationStore.finish({ ...owned, status: "completed", verification: "match", receiptProof: owned.planDigest })
        if (variant === "uncertain") await operationStore.finish({ ...owned, status: "uncertain", error: "mutation-unproven" })
        const receipt = await operationStore.get(pending.kind, pending.operationKeyHash)
        assert.ok(receipt)
        return { created: false, receipt }
      },
    } })
    const plan = await service.plan(app, bot, featureRequest)
    await assert.rejects(service.execute(app, bot, featureRequest, plan.digest))
    assert.equal(state.writes, 0)
    assert.equal((await writeCoordinator.list()).claims.length, 1)
  }
})
