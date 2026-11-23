import assert from "node:assert/strict"
import type { BigIntStats } from "node:fs"
import test from "node:test"
import { EventInviteService } from "../src/event-invite-service.js"
import { SelectedInviteService } from "../src/selected-invite-service.js"
import type { OperationReceipt } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import type { PrivateCapabilityFileSystem } from "../src/private-capability-file.js"

const ROOT = "/private/guildcontrol-compatibility"
const OUTPUT = `${ROOT}/event.json`
const CREATED = "2026-11-17T00:00:00.000Z"
const EXPIRES = "2026-11-17T01:00:00.000Z"

function fileSystem() {
  let opened = false, content = ""
  const metadata = (root: boolean): BigIntStats => ({
    uid: BigInt(process.getuid!()), mode: root ? 0o700n : 0o600n, dev: 1n, ino: root ? 1n : 2n, nlink: 1n,
    size: BigInt(Buffer.byteLength(content)), isDirectory: () => root, isFile: () => !root, isSymbolicLink: () => false,
  }) as BigIntStats
  const fs: PrivateCapabilityFileSystem = {
    async realpath(path) { return path },
    async lstat(path) { if (path === ROOT) return metadata(true); if (!opened) throw Object.assign(new Error(), { code: "ENOENT" }); return metadata(false) },
    async open() {
      opened = true
      return { async chmod() {}, async close() {}, async sync() {}, async stat() { return metadata(false) }, async writeFile(value) { content = value } }
    },
    async unlink() { opened = false; content = "" },
  }
  return { fs, content: () => content }
}

test("selected engine preserves the pinned pre-refactor event digest and exact private v4 bytes", async () => {
  const file = fileSystem()
  let receipt: OperationReceipt | undefined
  const event = { id: "500", guild_id: "300", channel_id: "400", name: "event", description: null, creator_id: null, image: null, scheduled_start_time: CREATED, scheduled_end_time: null, status: 1, entity_type: 2, entity_id: null, privacy_level: 2, recurrence_rule: null, guild_scheduled_event_exceptions: [], entity_metadata: null }
  const created = { type: 0, code: "event-capability", guild_id: "300", guild: { id: "300" }, channel: { id: "400" }, inviter: { id: "200" }, max_age: 3600, max_uses: 1, temporary: false, uses: 0, flags: 0, roles: [], created_at: CREATED, expires_at: EXPIRES }
  const service = new EventInviteService({
    client: {
      async getCurrentApplication() { return { id: "100", bot: { id: "200", username: "bot" }, name: "app", description: "" } },
      async getCurrentUser() { return { id: "200", bot: true, username: "bot" } },
      async getGuild() { return { id: "300", owner_id: "900", name: "guild" } },
      async getGuildMember() { return { user: { id: "200", bot: true, username: "bot" }, roles: ["600"], pending: false, communication_disabled_until: null } },
      async getGuildRoles() { return [{ id: "300", managed: false, name: "@everyone", permissions: P.VIEW_CHANNEL.toString(), position: 0 }, { id: "600", managed: false, name: "bot", permissions: (P.VIEW_CHANNEL | P.CONNECT | P.CREATE_INSTANT_INVITE).toString(), position: 10 }] },
      async getGuildChannels() { return [{ id: "400", guild_id: "300", type: 2, flags: 0, name: "voice", position: 0, parent_id: null, permission_overwrites: [] }] },
      async getScheduledEventForInvite() { return event },
      async createChannelEventInvite() { return created },
      async getEventInvite() { const { entity_metadata: ignored, ...expansion } = event; void ignored; return { ...created, guild_scheduled_event: expansion } },
    },
    policy: { assertGuildInviteAuditable() {}, assertGuildInviteCreatable() {}, assertGuildInviteDeletable() {}, assertInviteRoleAssignmentAllowed() {}, assertEventInviteCreationAllowed() {} },
    operationStore: { async get() { return receipt }, async reserve(value) { receipt = structuredClone(value); return { created: true, receipt } }, async finish(value) { receipt = structuredClone(value) } },
    activityStore: { async append() {}, async list() { return { entries: [], file: "/memory", skippedLines: 0 } } },
    capabilityRoots: [ROOT], privateFileSystem: file.fs, expectedApplicationId: "100", expectedBotId: "200", planKey: new Uint8Array(32).fill(7), clock: () => new Date(CREATED), randomId: () => "compatibility-activity",
  })
  const request = { acceptance: { kind: "bearer" as const }, acknowledgeBearerCapability: true as const, auditReason: "Reviewed event", channelId: "400", guildId: "300", maxAgeSeconds: 3600, maxUses: 1, operationKey: "compatibility-operation-0001", outputFile: OUTPUT, roleAssignment: { kind: "none" as const }, temporaryMembership: false, eventAssociation: { scheduledEventId: "500", acknowledgeEventExposure: true as const } }
  const plan = await service.plan("100", "200", request)
  assert.equal(plan.digest, "hmac-sha256:64bb29d88dc6d90f4c51b11c2cea27491367e71ba0b6e5135cdafdde67898b37")
  await service.execute("100", "200", request, plan.digest)
  assert.equal(file.content(), `${JSON.stringify({
    kind: "discord-invite-capability", schemaVersion: 4, code: "event-capability", url: "https://discord.gg/event-capability?event=500", guildId: "300", channelId: "400", createdAt: CREATED, expiresAt: EXPIRES, maxAgeSeconds: 3600, maxUses: 1, temporaryMembership: false, acceptance: { kind: "bearer", targetUserCount: 0 }, roleAssignment: { kind: "none", roleCount: 0 }, eventAssociation: { scheduledEventId: "500", acknowledgeEventExposure: true }, association: "url-query", occurrenceSelected: false, warning: "The query is not RSVP, attendance or an acceptance restriction; visibility can change and granted roles survive event completion, invite expiry and deletion",
  }, null, 2)}\n`)
})

test("selected engine preserves the pinned pre-embedded stream digest and exact private v5 bytes", async () => {
  const file = fileSystem()
  let receipt: OperationReceipt | undefined
  const created = { type: 0, code: "stream-capability", guild_id: "300", guild: { id: "300" }, channel: { id: "400", type: 2 }, inviter: { id: "200" }, max_age: 3600, max_uses: 1, temporary: false, uses: 0, flags: 0, roles: [], created_at: CREATED, expires_at: EXPIRES, target_type: 1, target_user: { id: "500" } }
  const service = new SelectedInviteService({
    client: {
      async getCurrentApplication() { return { id: "100", bot: { id: "200", username: "bot" }, name: "app", description: "" } },
      async getCurrentUser() { return { id: "200", bot: true, username: "bot" } },
      async getGuild() { return { id: "300", owner_id: "900", name: "guild" } },
      async getGuildMember() { return { user: { id: "200", bot: true, username: "bot" }, roles: ["600"], pending: false, communication_disabled_until: null } },
      async getGuildRoles() { return [{ id: "300", managed: false, name: "@everyone", permissions: "0", position: 0 }, { id: "600", managed: false, name: "bot", permissions: (P.VIEW_CHANNEL | P.CONNECT | P.CREATE_INSTANT_INVITE).toString(), position: 10 }] },
      async getGuildChannels() { return [{ id: "400", guild_id: "300", type: 2, flags: 0, name: "voice", position: 0, parent_id: null, permission_overwrites: [] }] },
      async getInviteTargetVoiceState() { return { guild_id: "300", user_id: "500", channel_id: "400", session_id: "private-compatibility-session", self_stream: true, deaf: false, mute: false, self_deaf: false, self_mute: false, self_video: false, suppress: false, request_to_speak_timestamp: null } },
      async createChannelSpecialInvite() { return created }, async getSpecialInvite() { return created },
    },
    policy: { assertGuildInviteAuditable() {}, assertGuildInviteCreatable() {}, assertGuildInviteDeletable() {}, assertInviteRoleAssignmentAllowed() {}, assertStreamInviteCreationAllowed() {} },
    operationStore: { async get() { return receipt }, async reserve(value) { receipt = structuredClone(value); return { created: true, receipt } }, async finish(value) { receipt = structuredClone(value) } },
    activityStore: { async append() {}, async list() { return { entries: [], file: "/memory", skippedLines: 0 } } },
    capabilityRoots: [ROOT], privateFileSystem: file.fs, expectedApplicationId: "100", expectedBotId: "200", planKey: new Uint8Array(32).fill(7), clock: () => new Date(CREATED), randomId: () => "compatibility-activity",
  })
  const specialTarget = { kind: "stream" as const, userId: "500", acknowledgeStreamExposure: true as const }
  const request = { acceptance: { kind: "bearer" as const }, acknowledgeBearerCapability: true as const, auditReason: "Reviewed stream", channelId: "400", guildId: "300", maxAgeSeconds: 3600, maxUses: 1, operationKey: "compatibility-stream-operation-0001", outputFile: `${ROOT}/stream.json`, roleAssignment: { kind: "none" as const }, temporaryMembership: false, specialTarget }
  const plan = await service.plan("100", "200", request)
  assert.equal(plan.digest, "hmac-sha256:e11bebbd5b1ea08f9b03332e135f4e8c9b6393dfb6e2b2685ec76510c53998ff")
  await service.execute("100", "200", request, plan.digest)
  assert.equal(file.content(), `${JSON.stringify({
    kind: "discord-invite-capability", schemaVersion: 5, code: "stream-capability", url: "https://discord.gg/stream-capability", guildId: "300", channelId: "400", createdAt: CREATED, expiresAt: EXPIRES, maxAgeSeconds: 3600, maxUses: 1, temporaryMembership: false, acceptance: { kind: "bearer", targetUserCount: 0 }, roleAssignment: { kind: "none", roleCount: 0 }, specialTarget, targetType: 1,
    warnings: ["Streaming was observed at matching checks; the connector cannot verify uninterrupted streaming, subject consent or recipient eligibility", "The stream subject is independent of the invite acceptance restriction", "Existing members may accept and granted roles survive invite expiry or deletion; later role or overwrite edits can change authority"],
  }, null, 2)}\n`)
})
