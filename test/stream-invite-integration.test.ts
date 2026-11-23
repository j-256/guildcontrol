import assert from "node:assert/strict"
import { chmod, mkdtemp, readdir, readFile, realpath, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog } from "../src/activity-log.js"
import { DiscordClient } from "../src/discord-client.js"
import { WriteCoordinationQuarantinedError } from "../src/errors.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "100000000000000001", BOT = "200000000000000001", GUILD = "300000000000000001"
const CHANNEL = "400000000000000001", SUBJECT = "500000000000000001", ROLE = "600000000000000001"
const OTHER = "700000000000000001", RECIPIENT = "800000000000000001"
const PRIVATE_CODE = "stream-invite-private-code", PROFILE = "stream-invite-private-profile"
const SESSION = "stream-invite-private-session", REASON = "stream-invite-private-review-reason"
const PRIVATE_UNKNOWN = "stream-invite-private-unknown-value"
const CHANNEL_LABEL = "stream-invite-channel-label", GUILD_LABEL = "stream-invite-guild-label"
type Drift = "stopped" | "session" | "connect"
interface FixtureOptions {
  privateHost?: boolean
  protectedSubject?: boolean
  subjectIsBot?: boolean
  exactAcceptance?: boolean
  mutateCaller?: "identity" | "coordination"
  mutatePinsOnCoordination?: boolean
  wrongScope?: "subject" | "channel-read" | "guild-read" | "creation-channel" | "disabled"
  onPending?: Drift
  afterPost?: Drift
  malformedPost?: "target" | "age" | "204"
  queryForeign?: boolean
  audit?: boolean
}

async function persistedText(root: string, excludedFile: string): Promise<string> {
  const values: string[] = []
  async function collect(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) await collect(child)
      else if (child !== excludedFile) values.push(await readFile(child, "utf8"))
    }
  }
  await collect(root)
  const text = values.join("\n")
  assert.doesNotMatch(text, new RegExp([CHANNEL_LABEL, GUILD_LABEL].join("|")))
  return text
}

async function fixture(context: test.TestContext, options: FixtureOptions = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-stream-invite-integration-")))
  await chmod(root, 0o700)
  context.after(() => rm(root, { recursive: true, force: true }))
  let globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  context.after(() => assert.equal(globalCalls, 0))
  const subjectId = options.subjectIsBot ? BOT : SUBJECT
  const createdAt = new Date().toISOString(), expiresAt = new Date(Date.parse(createdAt) + 3_600_000).toISOString()
  const channel = { id: CHANNEL, guild_id: GUILD, name: CHANNEL_LABEL, type: 2, flags: 0, parent_id: null, permission_overwrites: [] }
  const voice = { guild_id: GUILD, user_id: subjectId, channel_id: CHANNEL, session_id: SESSION, self_stream: true, deaf: false, mute: false, self_deaf: false, self_mute: false, self_video: false, suppress: false, request_to_speak_timestamp: null, member: { user: { id: subjectId, username: PROFILE, bot: Boolean(options.subjectIsBot) } }, provider_extension: PRIVATE_UNKNOWN }
  const invite = { type: 0, code: PRIVATE_CODE, guild: { id: GUILD }, guild_id: GUILD, channel: { id: CHANNEL, guild_id: GUILD, type: 2 }, inviter: { id: BOT, bot: true }, max_age: 3600, max_uses: 1, temporary: false, uses: 0, flags: 0, roles: [], created_at: createdAt, expires_at: expiresAt, target_type: 1, target_user: { id: subjectId, username: PROFILE, bot: Boolean(options.subjectIsBot) } }
  let connect = true
  const drift = (value: Drift) => { if (value === "stopped") voice.self_stream = false; if (value === "session") voice.session_id += "-reconnected"; if (value === "connect") connect = false }
  const calls: Array<{ path: string; method: string; query: string }> = []
  const request = { guildId: GUILD, channelId: CHANNEL, acceptance: options.exactAcceptance ? { kind: "exact-users" as const, userIds: [RECIPIENT] } : { kind: "bearer" as const }, acknowledgeBearerCapability: true as const, auditReason: REASON, maxAgeSeconds: 3600, maxUses: 1, operationKey: "stream-invite-integration-0001", outputFile: join(root, "invite.json"), roleAssignment: { kind: "none" as const }, temporaryMembership: false, specialTarget: { kind: "stream" as const, userId: subjectId, acknowledgeStreamExposure: true as const } }
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } })
  const client = new DiscordClient({ token: "synthetic-stream-invite-token", fetchImplementation: async (input, init) => {
    const url = new URL(String(input)), path = url.pathname.replace("/api/v10", ""), method = init?.method ?? "GET"
    assert.equal(url.origin, "https://discord.com")
    calls.push({ path, method, query: url.search })
    if (path === "/applications/@me") {
      if (options.mutateCaller === "identity") request.specialTarget.userId = OTHER
      return json({ id: APP, name: PROFILE, description: "", bot: { id: BOT, username: PROFILE, bot: true } })
    }
    if (path === "/users/@me") return json({ id: BOT, username: PROFILE, bot: true })
    if (path === `/guilds/${GUILD}`) return json({ id: GUILD, name: GUILD_LABEL, owner_id: OTHER })
    if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, username: PROFILE, bot: true }, roles: [ROLE], pending: false, communication_disabled_until: null })
    if (path === `/guilds/${GUILD}/roles`) return json([
      { id: GUILD, name: "@everyone", managed: false, position: 0, permissions: options.privateHost ? "0" : P.VIEW_CHANNEL.toString() },
      { id: ROLE, name: PROFILE, managed: false, position: 1, permissions: (P.VIEW_CHANNEL | P.CREATE_INSTANT_INVITE | (connect ? P.CONNECT : 0n) | (options.audit || options.exactAcceptance ? P.MANAGE_GUILD : 0n)).toString() },
    ])
    if (path === `/guilds/${GUILD}/channels`) return json([channel])
    if (path === `/guilds/${GUILD}/voice-states/${subjectId}`) { assert.equal(url.search, ""); return json(voice) }
    if (path === `/channels/${CHANNEL}/invites` && method === "POST") {
      const expected = { max_age: 3600, max_uses: 1, temporary: false, unique: true, target_type: 1, target_user_id: subjectId }
      if (options.exactAcceptance) {
        assert.ok(init?.body instanceof FormData)
        assert.deepEqual(JSON.parse(String(init.body.get("payload_json"))), expected)
        const acceptance = init.body.get("target_users_file")
        assert.ok(acceptance instanceof Blob)
        const csv = await acceptance.text()
        assert.match(csv, new RegExp(RECIPIENT))
        assert.doesNotMatch(csv, new RegExp(subjectId))
      } else assert.deepEqual(JSON.parse(String(init?.body)), expected)
      if (options.afterPost) drift(options.afterPost)
      if (options.malformedPost === "204") return new Response(null, { status: 204 })
      return json(options.malformedPost === "target" ? { ...invite, target_user: { id: OTHER } } : options.malformedPost === "age" ? { ...invite, max_age: 0 } : invite)
    }
    if (path === `/invites/${PRIVATE_CODE}/target-users/job-status`) return json({ status: 2, total_users: 1, processed_users: 1, created_at: createdAt, completed_at: createdAt, error_message: null })
    if (path === `/invites/${PRIVATE_CODE}/target-users`) return new Response(`user_id\r\n${RECIPIENT}\r\n`, { status: 200, headers: { "content-type": "text/csv" } })
    if (path === `/invites/${PRIVATE_CODE}`) { assert.equal(url.search, ""); return json(options.queryForeign ? { ...invite, target_user: { id: OTHER } } : invite) }
    if (path === `/guilds/${GUILD}/invites`) return json([invite])
    throw new Error(`Unexpected synthetic route ${method} ${path}`)
  } })
  const config = loadFixtureConfig({ token: "synthetic-stream-invite-token", identity: { applicationId: APP, botId: BOT }, capabilities: { inviteCreation: true, streamInviteCreation: options.wrongScope !== "disabled", ...(options.audit ? { inviteAudit: true } : {}) }, readScope: { guildIds: [options.wrongScope === "guild-read" ? OTHER : GUILD], channelIds: options.wrongScope === "creation-channel" ? [CHANNEL, OTHER] : [CHANNEL] }, scopes: { inviteCreationChannelIds: [options.wrongScope === "creation-channel" ? OTHER : CHANNEL], inviteStreamUserIds: [options.wrongScope === "subject" ? OTHER : subjectId], ...(options.protectedSubject ? { protectedUserIds: [subjectId] } : {}), ...(options.audit ? { inviteGuildIds: [GUILD] } : {}) }, storage: { auditFile: join(root, "activity.jsonl"), inviteCapabilityRoots: [root] } })
  if (options.wrongScope === "channel-read") config.allowedChannelIds = new Set([OTHER])
  const activity = new JsonlActivityLog(config.auditFile), operationStore = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), operationStore)
  const service = new ConnectorService({ config, client, operationStore, writeCoordinator: { run(intent, operation, coordinationOptions) {
    if (options.mutatePinsOnCoordination) { config.expectedApplicationId = OTHER; config.expectedBotId = OTHER }
    if (options.mutateCaller === "coordination") { request.specialTarget.userId = OTHER; request.channelId = OTHER }
    return coordinator.run(intent, operation, coordinationOptions)
  } }, activityStore: { async append(entry) { await activity.append(entry); if (entry.status === "pending" && options.onPending) drift(options.onPending) }, list: activity.list.bind(activity) } })
  return { root, config, service, request, calls, activity, operationStore, coordinator, subjectId }
}

function assertPrivate(value: unknown): void {
  assert.doesNotMatch(typeof value === "string" ? value : JSON.stringify(value), new RegExp([PRIVATE_CODE, PROFILE, SESSION, PRIVATE_UNKNOWN, REASON].join("|")))
}

test("stream invite actual facade and strict transport deliver only v5 private target capability", async context => {
  for (const exactAcceptance of [false, true]) {
    const f = await fixture(context, { exactAcceptance })
    const plan = await f.service.planInviteCreation(f.request)
    assert.equal(plan.specialTarget?.kind === "stream" ? plan.specialTarget.userId : undefined, SUBJECT)
    assert.equal(plan.streamProof?.access.connect, true)
    assert.equal(plan.streamProof?.voice.uninterruptedStreamVerified, false)
    assert.equal(Object.hasOwn(plan, "eventProof"), false)
    assert.doesNotMatch(JSON.stringify(plan.streamProof), new RegExp([PROFILE, SESSION, PRIVATE_UNKNOWN].join("|")))
    const result = await f.service.executeInviteCreation(f.request, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.streamProof?.targetResponseMatched, true)
    assert.equal(result.streamProof?.targetReadbackMatched, true)
    const content = await readFile(f.request.outputFile, "utf8"), capability = JSON.parse(content)
    assert.equal(capability.schemaVersion, 5)
    assert.equal(capability.url, `https://discord.gg/${PRIVATE_CODE}`)
    assert.deepEqual(capability.specialTarget, f.request.specialTarget)
    assert.doesNotMatch(content, new RegExp([PROFILE, SESSION, PRIVATE_UNKNOWN, REASON, "self_stream", "session_id"].join("|")))
    assert.equal((await stat(f.request.outputFile)).mode & 0o777, 0o600)
    const records = await f.activity.list()
    assert.equal(records.skippedLines, 0)
    assert.equal(records.entries.length, 2)
    assert.ok(records.entries.every(entry => entry.kind === "invite-creation" && entry.streamTargetUserId === SUBJECT))
    assertPrivate(result); assertPrivate(records); assertPrivate(await persistedText(f.root, f.request.outputFile))
    assert.equal(f.calls.filter(call => call.method === "POST").length, 1)
    assert.ok(f.calls.filter(call => call.path === `/guilds/${GUILD}/voice-states/${SUBJECT}`).length >= 5)
    assert.ok(f.calls.every(call => !call.path.includes("scheduled-events") && !call.query))
  }
})

test("stream invite actual facade captures caller selection before identity and durable coordination awaits", async context => {
  const identity = await fixture(context, { mutateCaller: "identity" }), planned = await identity.service.planInviteCreation(identity.request)
  assert.equal(identity.request.specialTarget.userId, OTHER)
  assert.equal(planned.specialTarget?.kind === "stream" ? planned.specialTarget.userId : undefined, SUBJECT)
  const coordinated = await fixture(context, { mutateCaller: "coordination", mutatePinsOnCoordination: true })
  const original = structuredClone(coordinated.request), plan = await coordinated.service.planInviteCreation(coordinated.request)
  const result = await coordinated.service.executeInviteCreation(coordinated.request, plan.digest)
  assert.equal(coordinated.request.specialTarget.userId, OTHER)
  assert.equal(coordinated.config.expectedBotId, OTHER)
  assert.equal(result.specialTarget?.kind === "stream" ? result.specialTarget.userId : undefined, SUBJECT)
  assert.equal(result.channelId, CHANNEL)
  assert.equal(JSON.parse(await readFile(original.outputFile, "utf8")).specialTarget.userId, SUBJECT)
})

test("stream invite private hosting and protected or bot subjects do not require member moderation authority", async context => {
  for (const subjectIsBot of [false, true]) {
    const f = await fixture(context, { privateHost: true, protectedSubject: true, subjectIsBot })
    assert.equal(f.config.allowMemberVoiceChanges, false)
    assert.equal(f.config.allowEventInviteCreation, false)
    const plan = await f.service.planInviteCreation(f.request)
    assert.equal(plan.specialTarget?.kind === "stream" ? plan.specialTarget.userId : undefined, f.subjectId)
    assert.equal((await f.service.executeInviteCreation(f.request, plan.digest)).status, "completed")
    assert.ok(f.calls.every(call => call.method === "GET" || call.path === `/channels/${CHANNEL}/invites`))
    assert.ok(!f.calls.some(call => call.path === `/guilds/${GUILD}/members/${SUBJECT}`))
  }
})

test("stream invite exact local authority intersections refuse before every provider call", async context => {
  for (const wrongScope of ["subject", "channel-read", "guild-read", "creation-channel", "disabled"] as const) {
    const f = await fixture(context, { wrongScope })
    await assert.rejects(f.service.planInviteCreation(f.request))
    await assert.rejects(f.service.executeInviteCreation(f.request, `hmac-sha256:${"a".repeat(64)}`))
    assert.equal(f.calls.length, 0)
  }
})

test("stream invite full postpending review refuses stopped session and CONNECT drift before POST", async context => {
  for (const onPending of ["stopped", "session", "connect"] as const) {
    const f = await fixture(context, { onPending }), plan = await f.service.planInviteCreation(f.request)
    await assert.rejects(f.service.executeInviteCreation(f.request, plan.digest))
    assert.equal(f.calls.filter(call => call.method === "POST").length, 0)
    await assert.rejects(readFile(f.request.outputFile), { code: "ENOENT" })
    const receipt = await f.operationStore.get("invite-creation", operationKeyHash(f.request.operationKey))
    assert.equal(receipt?.status, "failed")
    assertPrivate(await persistedText(f.root, f.request.outputFile))
  }
})

test("stream invite postack drift and malformed POST retain member quarantine without capability delivery", async context => {
  const cases: FixtureOptions[] = [
    { afterPost: "stopped" }, { afterPost: "session" }, { afterPost: "connect" },
    { malformedPost: "target" }, { malformedPost: "age" }, { malformedPost: "204" }, { queryForeign: true },
  ]
  for (const options of cases) {
    const f = await fixture(context, options), plan = await f.service.planInviteCreation(f.request)
    await assert.rejects(f.service.executeInviteCreation(f.request, plan.digest), error => {
      assert.ok(error instanceof WriteCoordinationQuarantinedError)
      assert.equal((error.cause as { result?: { status?: string } }).result?.status, "uncertain")
      assertPrivate(error)
      return true
    })
    await assert.rejects(readFile(f.request.outputFile), { code: "ENOENT" })
    assert.equal(f.calls.filter(call => call.method === "POST").length, 1)
    if (options.malformedPost) assert.ok(!f.calls.some(call => call.path === `/invites/${PRIVATE_CODE}`))
    const claims = await f.coordinator.list()
    assert.equal(claims.claims.length, 1)
    const targets = claims.claims[0]!.targets
    assert.ok(targets.some(target => target.kind === "member" && target.id === SUBJECT))
    assert.ok(targets.some(target => target.kind === "channel" && target.id === CHANNEL))
    assert.ok(targets.some(target => target.kind === "guild-collection" && target.collection === "invites" && target.guildId === GUILD))
    assert.ok(!targets.some(target => target.kind === "guild-collection" && target.collection === "scheduled-events"))
    const before = f.calls.length
    await assert.rejects(f.service.executeInviteCreation({ ...f.request, operationKey: "stream-invite-next-operation", outputFile: join(f.root, "next.json") }, plan.digest), WriteCoordinationQuarantinedError)
    assert.equal(f.calls.length, before)
    assertPrivate(await persistedText(f.root, f.request.outputFile))
  }
})

test("stream invite references resolve through the same connector audit inventory and lookup", async context => {
  const f = await fixture(context, { audit: true }), plan = await f.service.planInviteCreation(f.request)
  const result = await f.service.executeInviteCreation(f.request, plan.digest)
  const inventory = await f.service.listGuildInvites(GUILD)
  assert.equal(inventory.invites.length, 1)
  assert.equal(inventory.invites[0]!.inviteRef, result.inviteRef)
  const lookup = await f.service.getGuildInvite(GUILD, result.inviteRef)
  assert.equal(lookup.invite.inviteRef, result.inviteRef)
  assertPrivate(inventory); assertPrivate(lookup)
})
