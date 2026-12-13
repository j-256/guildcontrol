import { randomUUID } from "node:crypto"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { z } from "zod"
import { operationKeyHash } from "../../src/write-input.js"
import { digest, ok, type Sandbox, type Target } from "./harness.js"

const betweenPlansMs = 3_000
const eventInventoryPauseMs = 15_000
const hourMs = 60 * 60 * 1_000

export async function checkReviews(sandbox: Sandbox, { guildId, channelId, applicationId, botId }: Target, inviteRoot: string) {
  const { call } = sandbox
  const guild = { guildId }, channel = { channelId }
  const name = "gc-test-" + randomUUID().slice(0, 12)
  const { components } = await call("compile_component_template", {
    template: "announcement", headline: "Fixture", priority: "information", body: name,
  }, z.object({ status: z.literal("compiled"), components: z.array(z.record(z.string(), z.unknown())).min(1) }))
  const start = Date.now() + 24 * hourMs
  const auditReason = "GuildControl sandbox refusal test"
  const { configuration } = await call("get_guild_settings", guild, z.object({
    ...ok, guildId: z.literal(guildId), configuration: z.object({ premiumProgressBarEnabled: z.boolean() }),
  }))
  const invite = {
    ...guild, ...channel, auditReason, acknowledgeBearerCapability: true,
    outputFile: join(inviteRoot, "test.invite"), maxAgeSeconds: 120, maxUses: 1,
  }
  const scaffold = {
    channels: [{ key: "test-channel", kind: "text", name }],
    roles: [{ key: "test-role", name, permissions: [] }], stepLimit: 2,
  }
  const scenarios = [
    ["channel_creation", { ...guild, kind: "text", name, auditReason }],
    ["role_creation", { ...guild, name, permissions: [], auditReason }],
    ["poll_creation", { ...channel, question: name, answers: [{ text: "One" }, { text: "Two" }], durationHours: 1 }],
    ["guild_scaffold", { ...guild, auditReason, ...scaffold }],
    ["guild_profile_change", { ...guild, auditReason, name }],
    ["member_nickname_change", { ...guild, auditReason, nickname: name, target: { kind: "current-bot" } }],
    ["guild_application_command_change", {
      ...guild, action: "create",
      definition: {
        name, type: "chat-input", defaultMemberPermissions: [], description: "Sandbox preview", nsfw: false,
        nameLocalizations: [], descriptionLocalizations: [], options: [],
      },
    }],
    ["embed_message", { ...channel, action: "create", embeds: [{ title: name }] }],
    ["channel_metadata_change", { ...guild, ...channel, topic: name, auditReason }],
    ["thread_creation", { parentChannelId: channelId, mode: "standalone-public", name, auditReason }],
    ["component_message", { ...channel, action: "create", components }],
    ["channel_permission_overwrite", {
      ...channel, mode: "update", targetType: "role", targetId: guildId, auditReason,
      changes: [{ state: "deny", permission: "ADD_REACTIONS" }],
    }],
    ["webhook_creation", { ...channel, name, auditReason }],
    ["invite_creation", {
      ...invite, acceptance: { kind: "bearer" }, roleAssignment: { kind: "none" }, temporaryMembership: false,
    }],
    ["guild_settings_change", { ...guild, auditReason, premiumProgressBarEnabled: !configuration.premiumProgressBarEnabled }],
    ["reusable_invite_creation", { ...invite, permanentMembership: true }],
    ["guild_template_change", { ...guild, action: "create", name, description: null, auditReason }],
    ["guild_blueprint", { ...guild, scaffold, profile: { name }, auditReason }],
    ["automod_change", {
      ...guild, action: "create", name, auditReason, trigger: { type: "keyword", keywordFilter: [name] },
      actions: [{ type: "block-message" }],
    }],
    ["scheduled_event_change", {
      ...guild, action: "create", name, auditReason, hosting: { entityType: "external", location: "Sandbox" },
      scheduledStartTime: new Date(start).toISOString(), scheduledEndTime: new Date(start + hourMs).toISOString(),
    }],
  ] as const

  for (const [operation, intent] of scenarios) {
    await delay(betweenPlansMs)
    const args = { ...intent, operationKey: randomUUID() }
    const key = z.literal(operationKeyHash(args.operationKey))
    const plan = await call(`plan_${operation}`, args, z.object({
      status: z.literal("planned"), schemaVersion: ok.schemaVersion, digest,
      applicationId: z.literal(applicationId).optional(),
      botId: z.literal(botId).optional(),
      operationKeyHash: key.optional(),
      operation: z.object({ operationKeyHash: key }).optional(),
      guildId: z.literal(guildId).optional(),
      guild: z.object({ id: z.literal(guildId) }).optional(),
      channel: z.object({ id: z.literal(channelId) }).optional(),
    }).refine(value => (value.guild || value.guildId || value.channel) && (value.operationKeyHash || value.operation)))
    // Execution refreshes the scheduled-event inventory before requesting confirmation
    if (operation === "scheduled_event_change") await delay(eventInventoryPauseMs)
    await sandbox.review(`execute_${operation}`, args, plan.digest)
  }
  sandbox.step = "verify declined invites left no capability files"
  if ((await readdir(inviteRoot)).length) throw new Error()
  await call("list_activity", {}, z.object({ ...ok, entries: z.tuple([]), skippedLines: z.literal(0) }))
}
