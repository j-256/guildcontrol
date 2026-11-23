import assert from "node:assert/strict"
import { chmod, mkdtemp, readdir, readFile, realpath, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog } from "../src/activity-log.js"
import { DISCORD_APPLICATION_FLAGS } from "../src/constants.js"
import { DiscordClient } from "../src/discord-client.js"
import { WriteCoordinationQuarantinedError } from "../src/errors.js"
import { GatewayChannelLayoutStore } from "../src/gateway-channel-layout.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "100000000000000001", BOT = "200000000000000001", GUILD = "300000000000000001"
const CHANNEL = "400000000000000001", TARGET = "500000000000000001", ROLE = "600000000000000001"
const OTHER = "700000000000000001", RECIPIENT = "800000000000000001", GRANT = "900000000000000001"
const PRIVATE_CODE = "embedded-invite-private-code", PROFILE = "embedded-invite-private-profile"
const REASON = "embedded-invite-private-review-reason", PRIVATE_UNKNOWN = "embedded-invite-private-unknown-value"
const CHANNEL_LABEL = "embedded-invite-channel-label", GUILD_LABEL = "embedded-invite-guild-label"
const EMBEDDED = DISCORD_APPLICATION_FLAGS.embedded

type Drift = "eligibility" | "source" | "value" | "connect"
interface FixtureOptions {
  ownTarget?: boolean
  exactAcceptance?: boolean
  roleGrant?: boolean
  mutateCaller?: "identity" | "coordination"
  mutatePinsOnCoordination?: boolean
  mutateOwnMetadataAfterIdentity?: boolean
  wrongScope?: "application" | "channel-read" | "guild-read" | "creation-channel" | "disabled"
  onPending?: Drift
  afterPost?: Drift
  malformedPost?: "target" | "flags" | "age" | "204"
  queryForeign?: boolean
  unavailableTarget?: boolean
  audit?: boolean
}

async function persistedText(root: string, excluded: string): Promise<string> {
  const parts: string[] = []
  async function collect(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) await collect(child)
      else if (child !== excluded) parts.push(await readFile(child, "utf8"))
    }
  }
  await collect(root)
  const value = parts.join("\n")
  assert.doesNotMatch(value, new RegExp([CHANNEL_LABEL, GUILD_LABEL].join("|")))
  return value
}

async function fixture(context: test.TestContext, options: FixtureOptions = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-embedded-invite-integration-")))
  await chmod(root, 0o700)
  context.after(() => rm(root, { recursive: true, force: true }))
  let globalCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  context.after(() => assert.equal(globalCalls, 0))
  const applicationId = options.ownTarget ? APP : TARGET
  const createdAt = new Date().toISOString(), expiresAt = new Date(Date.parse(createdAt) + 3_600_000).toISOString()
  const channel = { id: CHANNEL, guild_id: GUILD, name: CHANNEL_LABEL, type: 2, flags: 0, parent_id: null, position: 0, permission_overwrites: [] }
  const metadata: Record<string, unknown> = { id: applicationId, flags_new: EMBEDDED.toString(), flags: Number(EMBEDDED), name: PROFILE, owner: { id: OTHER, username: PROFILE }, team: { name: PROFILE }, icon: PROFILE, private_unknown: PRIVATE_UNKNOWN }
  const invite = { type: 0, code: PRIVATE_CODE, guild: { id: GUILD }, guild_id: GUILD, channel: { id: CHANNEL, guild_id: GUILD, type: 2 }, inviter: { id: BOT, bot: true }, max_age: 3600, max_uses: 1, temporary: false, uses: 0, flags: 0, roles: options.roleGrant ? [{ id: GRANT }] : [], created_at: createdAt, expires_at: expiresAt, target_type: 2, target_application: { id: applicationId, flags_new: EMBEDDED.toString(), flags: Number(EMBEDDED), name: PROFILE } }
  let connect = true
  const drift = (kind: Drift) => {
    if (kind === "eligibility") Object.assign(metadata, { flags_new: "0", flags: 0 })
    if (kind === "source") delete metadata.flags_new
    if (kind === "value") metadata.flags_new = (EMBEDDED | (1n << 100n)).toString()
    if (kind === "connect") connect = false
  }
  const calls: Array<{ path: string; method: string; query: string }> = []
  const request = { guildId: GUILD, channelId: CHANNEL, acceptance: options.exactAcceptance ? { kind: "exact-users" as const, userIds: [RECIPIENT] } : { kind: "bearer" as const }, acknowledgeBearerCapability: true as const, auditReason: REASON, maxAgeSeconds: 3600, maxUses: 1, operationKey: "embedded-invite-integration-0001", outputFile: join(root, "invite.json"), roleAssignment: options.roleGrant ? { kind: "grant" as const, acknowledgePersistentGrants: true as const, roleIds: [GRANT] } : { kind: "none" as const }, temporaryMembership: false, specialTarget: { kind: "embedded-application" as const, applicationId, acknowledgeApplicationLaunch: true as const } }
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } })
  const client = new DiscordClient({ token: "synthetic-embedded-invite-token", fetchImplementation: async (input, init) => {
    const url = new URL(String(input)), path = url.pathname.replace("/api/v10", ""), method = init?.method ?? "GET"
    assert.equal(url.origin, "https://discord.com")
    calls.push({ path, method, query: url.search })
    if (path === "/applications/@me") {
      if (options.mutateCaller === "identity") request.specialTarget.applicationId = OTHER
      return json({ ...(options.ownTarget ? metadata : { flags_new: "0", flags: 0 }), id: APP, name: PROFILE, description: "", bot: { id: BOT, username: PROFILE, bot: true } })
    }
    if (path === `/applications/${TARGET}`) { assert.equal(options.ownTarget ?? false, false); return options.unavailableTarget ? new Response(JSON.stringify({ message: PROFILE, code: 50001 }), { status: 403, headers: { "content-type": "application/json" } }) : json(metadata) }
    if (path === "/users/@me") { if (options.mutateOwnMetadataAfterIdentity) drift("eligibility"); return json({ id: BOT, username: PROFILE, bot: true }) }
    if (path === `/guilds/${GUILD}`) return json({ id: GUILD, name: GUILD_LABEL, owner_id: OTHER })
    if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, username: PROFILE, bot: true }, roles: [ROLE], pending: false, communication_disabled_until: null })
    if (path === `/guilds/${GUILD}/roles`) return json([
      { id: GUILD, name: "@everyone", managed: false, position: 0, permissions: "0" },
      { id: ROLE, name: "bot", managed: false, position: 10, permissions: (P.VIEW_CHANNEL | P.CREATE_INSTANT_INVITE | (connect ? P.CONNECT : 0n) | (options.audit || options.exactAcceptance ? P.MANAGE_GUILD : 0n) | (options.roleGrant ? P.MANAGE_ROLES : 0n)).toString() },
      { id: GRANT, name: "grant", managed: false, position: 1, permissions: P.VIEW_CHANNEL.toString() },
    ])
    if (path === `/guilds/${GUILD}/channels`) return json([channel])
    if (path === `/channels/${CHANNEL}/invites` && method === "POST") {
      const expected = { max_age: 3600, max_uses: 1, temporary: false, unique: true, ...(options.roleGrant ? { role_ids: [GRANT] } : {}), target_type: 2, target_application_id: applicationId }
      if (options.exactAcceptance) {
        assert.ok(init?.body instanceof FormData)
        assert.deepEqual(JSON.parse(String(init.body.get("payload_json"))), expected)
        const recipients = init.body.get("target_users_file")
        assert.ok(recipients instanceof Blob)
        assert.equal(await recipients.text(), `user_id\n${RECIPIENT}\n`)
      } else assert.deepEqual(JSON.parse(String(init?.body)), expected)
      if (options.afterPost) drift(options.afterPost)
      if (options.malformedPost === "204") return new Response(null, { status: 204 })
      return json(options.malformedPost === "target" ? { ...invite, target_application: { id: OTHER, flags: Number(EMBEDDED) } } : options.malformedPost === "flags" ? { ...invite, target_application: { id: applicationId } } : options.malformedPost === "age" ? { ...invite, max_age: 0 } : invite)
    }
    if (path === `/invites/${PRIVATE_CODE}/target-users/job-status`) return json({ status: 2, total_users: 1, processed_users: 1, created_at: createdAt, completed_at: createdAt, error_message: null })
    if (path === `/invites/${PRIVATE_CODE}/target-users`) return new Response(`user_id\r\n${RECIPIENT}\r\n`, { status: 200, headers: { "content-type": "text/csv" } })
    if (path === `/invites/${PRIVATE_CODE}`) return json(options.queryForeign ? { ...invite, target_application: { id: OTHER, flags: Number(EMBEDDED) } } : invite)
    if (path === `/guilds/${GUILD}/invites`) return json([invite])
    throw new Error(`Unexpected synthetic route ${method} ${path}`)
  } })
  const config = loadFixtureConfig({ token: "synthetic-embedded-invite-token", identity: { applicationId: APP, botId: BOT }, capabilities: { inviteCreation: true, embeddedAppInviteCreation: options.wrongScope !== "disabled", ...(options.audit ? { inviteAudit: true } : {}), ...(options.roleGrant ? { inviteRoleAssignment: true } : {}) }, gateway: { enabled: Boolean(options.roleGrant) }, readScope: { guildIds: [options.wrongScope === "guild-read" ? OTHER : GUILD], channelIds: options.wrongScope === "creation-channel" ? [CHANNEL, OTHER] : [CHANNEL] }, scopes: { inviteCreationChannelIds: [options.wrongScope === "creation-channel" ? OTHER : CHANNEL], inviteTargetApplicationIds: [options.wrongScope === "application" ? OTHER : applicationId], ...(options.roleGrant ? { inviteRoleIds: [GRANT] } : {}), ...(options.audit ? { inviteGuildIds: [GUILD] } : {}) }, storage: { auditFile: join(root, "activity.jsonl"), inviteCapabilityRoots: [root] } })
  if (options.wrongScope === "channel-read") config.allowedChannelIds = new Set([OTHER])
  const gateway = new GatewayChannelLayoutStore({ enabled: Boolean(options.roleGrant), guildIds: new Set([GUILD]) })
  if (options.roleGrant) assert.equal(gateway.ingestDispatch("GUILD_CREATE", { id: GUILD, channels: [channel] }), true)
  const activity = new JsonlActivityLog(config.auditFile), operationStore = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), operationStore)
  const service = new ConnectorService({ config, client, gateway, operationStore, writeCoordinator: { run(intent, operation, coordinationOptions) {
    if (options.mutatePinsOnCoordination) { config.expectedApplicationId = OTHER; config.expectedBotId = OTHER }
    if (options.mutateCaller === "coordination") { request.specialTarget.applicationId = OTHER; request.channelId = OTHER }
    return coordinator.run(intent, operation, coordinationOptions)
  } }, activityStore: { async append(entry) { await activity.append(entry); if (entry.status === "pending" && options.onPending) drift(options.onPending) }, list: activity.list.bind(activity) } })
  return { root, config, service, request, calls, metadata, activity, operationStore, coordinator, applicationId }
}

function assertPrivate(value: unknown): void {
  assert.doesNotMatch(typeof value === "string" ? value : JSON.stringify(value), new RegExp([PRIVATE_CODE, PROFILE, PRIVATE_UNKNOWN, REASON].join("|")))
}

test("embedded actual facade uses own current capture or exact foreign app and privately delivers all acceptance and role modes", async context => {
  for (const ownTarget of [false, true]) for (const exactAcceptance of [false, true]) for (const roleGrant of [false, true]) {
    const f = await fixture(context, { ownTarget, exactAcceptance, roleGrant }), plan = await f.service.planInviteCreation(f.request)
    assert.equal(plan.embeddedProof?.application.metadataSource, ownTarget ? "current-application" : "exact-application")
    assert.equal(plan.embeddedProof?.application.installationVerified, false)
    assert.equal(plan.embeddedProof?.application.launchVerified, false)
    assert.equal(Object.hasOwn(plan, "eventProof"), false); assert.equal(Object.hasOwn(plan, "streamProof"), false)
    assert.doesNotMatch(JSON.stringify(plan.embeddedProof), new RegExp([PROFILE, PRIVATE_UNKNOWN].join("|")))
    const result = await f.service.executeInviteCreation(f.request, plan.digest)
    assert.equal(result.status, "completed"); assert.equal(result.embeddedProof?.applicationReadbackMatched, true)
    const content = await readFile(f.request.outputFile, "utf8"), capability = JSON.parse(content)
    assert.equal(capability.schemaVersion, 6); assert.equal(capability.url, `https://discord.gg/${PRIVATE_CODE}`)
    assert.deepEqual(capability.specialTarget, f.request.specialTarget)
    assert.doesNotMatch(content, new RegExp([PROFILE, PRIVATE_UNKNOWN, REASON, "flags_new", "flagSource", "owner", "team"].join("|")))
    assert.equal((await stat(f.request.outputFile)).mode & 0o777, 0o600)
    const records = await f.activity.list()
    assert.equal(records.skippedLines, 0)
    assert.ok(records.entries.every(entry => entry.kind === "invite-creation" && entry.embeddedTargetApplicationId === f.applicationId))
    assertPrivate(result); assertPrivate(records); assertPrivate(await persistedText(f.root, f.request.outputFile))
    assert.equal(f.calls.filter(call => call.method === "POST").length, 1)
    assert.equal(f.calls.filter(call => call.path === "/applications/@me").length, 5)
    assert.equal(f.calls.filter(call => call.path === `/applications/${TARGET}`).length, ownTarget ? 0 : 5)
    assert.ok(f.calls.every(call => !call.path.includes("voice-states") && !call.path.includes("scheduled-events") && !call.query))
  }
})

test("embedded own target uses the exact same current-app observation after current-bot identity await", async context => {
  const f = await fixture(context, { ownTarget: true, mutateOwnMetadataAfterIdentity: true })
  const plan = await f.service.planInviteCreation(f.request)
  assert.equal(f.metadata.flags_new, "0")
  assert.equal(plan.embeddedProof?.application.embedded, true)
  assert.equal(f.calls.filter(call => call.path === "/applications/@me").length, 1)
  assert.ok(!f.calls.some(call => call.path === `/applications/${APP}`))
})

test("embedded root captures caller target and connector pins before identity and durable coordination awaits", async context => {
  const identity = await fixture(context, { mutateCaller: "identity" }), planned = await identity.service.planInviteCreation(identity.request)
  assert.equal(identity.request.specialTarget.applicationId, OTHER); assert.equal(planned.specialTarget?.kind, "embedded-application")
  assert.equal(planned.specialTarget?.kind === "embedded-application" ? planned.specialTarget.applicationId : null, TARGET)
  const coordinated = await fixture(context, { mutateCaller: "coordination", mutatePinsOnCoordination: true })
  const original = structuredClone(coordinated.request), plan = await coordinated.service.planInviteCreation(coordinated.request)
  const result = await coordinated.service.executeInviteCreation(coordinated.request, plan.digest)
  assert.equal(coordinated.request.specialTarget.applicationId, OTHER); assert.equal(coordinated.config.expectedBotId, OTHER)
  assert.equal(result.specialTarget?.kind === "embedded-application" ? result.specialTarget.applicationId : null, TARGET)
  assert.equal(result.channelId, CHANNEL)
  assert.equal(JSON.parse(await readFile(original.outputFile, "utf8")).specialTarget.applicationId, TARGET)
})

test("embedded exact local scope intersections refuse before provider HTTP", async context => {
  for (const wrongScope of ["application", "channel-read", "guild-read", "creation-channel", "disabled"] as const) {
    const f = await fixture(context, { wrongScope })
    await assert.rejects(f.service.planInviteCreation(f.request))
    await assert.rejects(f.service.executeInviteCreation(f.request, `hmac-sha256:${"a".repeat(64)}`))
    assert.equal(f.calls.length, 0)
  }
})

test("embedded postpending eligibility source value and CONNECT drift cannot dispatch", async context => {
  for (const ownTarget of [false, true]) for (const onPending of ["eligibility", "source", "value", "connect"] as const) {
    const f = await fixture(context, { ownTarget, onPending }), plan = await f.service.planInviteCreation(f.request)
    await assert.rejects(f.service.executeInviteCreation(f.request, plan.digest))
    assert.equal(f.calls.filter(call => call.method === "POST").length, 0)
    await assert.rejects(readFile(f.request.outputFile), { code: "ENOENT" })
    assert.equal((await f.operationStore.get("invite-creation", operationKeyHash(f.request.operationKey)))?.status, "failed")
    assertPrivate(await persistedText(f.root, f.request.outputFile))
  }
})

test("embedded postack drift malformed responses and target mismatch retain only exact durable claims", async context => {
  const cases: FixtureOptions[] = [
    { afterPost: "eligibility" }, { afterPost: "source" }, { afterPost: "value" }, { afterPost: "connect" },
    { ownTarget: true, afterPost: "eligibility" }, { ownTarget: true, afterPost: "source" },
    { malformedPost: "target" }, { malformedPost: "flags" }, { malformedPost: "age" }, { malformedPost: "204" }, { queryForeign: true, roleGrant: true },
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
    assert.ok(targets.some(target => target.kind === "channel" && target.id === CHANNEL))
    assert.ok(targets.some(target => target.kind === "guild-collection" && target.collection === "invites" && target.guildId === GUILD))
    assert.equal(targets.some(target => target.kind === "role" && target.id === GRANT), Boolean(options.roleGrant))
    assert.ok(targets.every(target => target.kind === "channel" || target.kind === "role" || target.kind === "guild-collection" && target.collection === "invites"))
    const before = f.calls.length
    await assert.rejects(f.service.executeInviteCreation({ ...f.request, operationKey: "embedded-next-operation", outputFile: join(f.root, "next.json") }, plan.digest), WriteCoordinationQuarantinedError)
    assert.equal(f.calls.length, before)
    assertPrivate(await persistedText(f.root, f.request.outputFile))
  }
})

test("embedded reference survives through ordinary invite audit inventory and lookup", async context => {
  const f = await fixture(context, { audit: true }), plan = await f.service.planInviteCreation(f.request)
  const result = await f.service.executeInviteCreation(f.request, plan.digest)
  const inventory = await f.service.listGuildInvites(GUILD)
  assert.equal(inventory.invites[0]?.inviteRef, result.inviteRef)
  const lookup = await f.service.getGuildInvite(GUILD, result.inviteRef)
  assert.equal(lookup.invite.inviteRef, result.inviteRef)
  assertPrivate(inventory); assertPrivate(lookup)
})

test("embedded inaccessible exact metadata refuses without retry fallback or private error leakage", async context => {
  const f = await fixture(context, { unavailableTarget: true })
  await assert.rejects(f.service.planInviteCreation(f.request), (error: any) => { assert.equal(error.reasonCode, "eligibility-unavailable"); assertPrivate(error); return true })
  assert.equal(f.calls.filter(call => call.path === `/applications/${TARGET}`).length, 1)
  assert.ok(!f.calls.some(call => call.method === "POST" || call.path.startsWith("/invites/")))
  await assert.rejects(readFile(f.request.outputFile), { code: "ENOENT" })
})

test("embedded actual metadata keeps future flag observations while discarding profile drift across custody", async context => {
  const f = await fixture(context)
  f.metadata.flags_new = (EMBEDDED | (1n << 100n)).toString()
  const plan = await f.service.planInviteCreation(f.request)
  assert.equal(plan.embeddedProof?.application.unknownFlagCount, 1)
  f.metadata.owner = { username: "changed private owner" }; f.metadata.name = "changed private name"; delete f.metadata.team; delete f.metadata.private_unknown
  assert.equal((await f.service.executeInviteCreation(f.request, plan.digest)).status, "completed")
  assertPrivate(await persistedText(f.root, f.request.outputFile))
})
