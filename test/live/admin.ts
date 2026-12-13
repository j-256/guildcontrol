import { randomUUID } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import { z } from "zod"
import { id, ok, type Sandbox, type Target } from "./harness.js"

const rows = z.array(z.object({}))
const inventoryPauseMs = 2_500

export async function checkAdmin(sandbox: Sandbox, target: Target, unknownEveryoneBits: boolean) {
  const { call } = sandbox
  const { applicationId, botId, guildId, channelId } = target
  const guild = { guildId }, channel = { channelId }
  const guildRef = z.object({ id: z.literal(guildId) })
  const channelRef = z.object({ id: z.literal(channelId) })
  const application = z.object({ id: z.literal(applicationId), botId: z.literal(botId) })
  const identity = { applicationId: z.literal(applicationId), botId: z.literal(botId) }
  const scoped = { ...ok, guildId: z.literal(guildId) }
  const nested = { ...ok, guild: guildRef }
  const permission = z.object({ administrator: z.literal(true), confidence: z.literal("complete") })

  await call("discover_discord_tools", { query: "get_channel", limit: 1 }, z.object({
    ...ok, matches: z.tuple([z.object({ name: z.literal("get_channel"), enabled: z.literal(true) })]),
  }))
  await call("search_guildcontrol_docs", { query: "channel", limit: 1 }, z.object({
    ...ok, matches: rows.length(1), authorityGranted: z.literal(false), discordContacted: z.literal(false),
  }))
  await call("parse_discord_reference", { reference: "https://discord.com/channels/" + guildId + "/" + channelId },
    z.object({ status: z.literal("parsed"), ids: z.object({ guildId: scoped.guildId, channelId: z.literal(channelId) }) }))
  await call("get_observability_status", {}, z.object({ ...ok, operations: z.object({}), privacy: z.object({}) }))
  await call("list_activity", {}, z.object({ ...ok, entries: rows.length(0), skippedLines: z.literal(0) }))
  await call("audit_bot_installations", {}, z.object({
    status: z.literal("complete"), configuredGuildIds: z.tuple([scoped.guildId]), installedInScopeGuildIds: z.tuple([scoped.guildId]),
  }))
  await call("list_guilds", { limit: 200 }, z.object({ ...ok, guilds: z.tuple([guildRef]) }))
  await call("get_server_overview", guild, z.object({
    ...scoped, applicationId: identity.applicationId, botUserId: identity.botId,
    channels: z.object({ status: z.literal("observed"), total: z.number().positive() }),
    roles: z.object({ status: z.literal("observed"), inventoryCount: z.number().positive() }),
  }))
  await call("audit_application_posture", {}, z.object({ ...ok, ...identity, findings: rows }))
  await call("audit_application_commands", guild, z.object({ ...nested, application, commands: rows, permissions: rows }))
  await call("audit_application_role_connection_metadata", {}, z.object({ ...ok, application, records: rows }))
  await call("audit_application_skus", {}, z.object({ ...ok, application, records: rows }))
  await call("get_current_application_tags", {}, z.object({ ...ok, ...identity, tags: z.array(z.string()).nullable() }))
  await call("list_application_emojis", {}, z.object({ ...ok, ...identity, emojis: rows }))
  await call("get_current_bot_profile", {}, z.object({ ...ok, ...identity, profile: z.object({}) }))
  await call("find_guild_resources", { ...guild, query: "guildcontrol", kinds: ["channels", "roles"] },
    z.object({ ...scoped, candidates: rows, coverage: z.object({ channels: z.object({}), roles: z.object({}) }) }))
  await call("explain_principal_permissions", { ...guild, ...channel, subjectKind: "connector", action: "send-message" },
    z.object({ ...scoped, channel: channelRef, permissions: permission.extend({ allowed: z.literal(true) }) }))
  await call("audit_channel_role_access", channel, z.object({ ...scoped, channel: channelRef, roles: rows.min(1) }))
  await call("list_channel_permission_overwrites", channel, z.object({
    ...ok, requestedChannel: channelRef, sourceChannel: channelRef, inherited: z.literal(false), overwrites: rows,
  }))
  await call("audit_guild_security", guild, z.object({ ...scoped, ...identity, findings: rows, coverage: z.object({}) }))
  await call("get_guild_member", { ...guild, userId: botId }, z.object({
    ...scoped, member: z.object({ bot: z.literal(true), userId: identity.botId }),
  }))
  await call("query_guild_members", { ...guild, selection: { mode: "browse", limit: 2 } }, z.object({
    ...scoped, members: z.array(z.object({ userId: id })).min(1).max(2),
  }))
  const { entries } = await call("list_guild_audit_entries", { ...guild, limit: 1 }, z.object({
    ...scoped, entries: z.array(z.object({ id })).max(1),
  }))
  if (entries[0]) {
    const entryId = entries[0].id
    await call("get_guild_audit_entry", { ...guild, entryId }, z.object({
      ...scoped, found: z.literal(true), entry: z.object({ id: z.literal(entryId) }),
    }))
  }
  await call("audit_role_order", guild, z.object({ ...nested, ...identity, order: rows.min(1) }))
  await call("audit_channel_order", guild, z.object({ ...nested, ...identity, groups: rows.min(1) }))
  await call("get_guild_preview", guild, z.object({
    ...scoped, application, preview: guildRef, evidence: z.object({ collectionComplete: z.literal(true) }),
  }))
  await call("get_guild_widget_image_url", guild, z.object({
    ...scoped, application, widgetRequestMade: z.literal(false), imageFetched: z.literal(false),
  }))
  await call("get_guild_profile", guild, z.object({ ...scoped, ...identity, profile: z.object({}) }))
  await call("get_guild_media", guild, z.object({ ...scoped, ...identity, media: z.object({}) }))
  await call("get_guild_bot_profile", guild, z.object({ ...scoped, ...identity, profile: z.object({}) }))
  await call("get_guild_settings", guild, z.object({ ...scoped, ...identity, configuration: z.object({}) }))
  if (unknownEveryoneBits) {
    await sandbox.expectEvidenceError("audit_guild_community", guild)
    await sandbox.expectEvidenceError("get_guild_feature_configuration", guild)
  } else {
    await call("audit_guild_community", guild, z.object({
      ...scoped, ...identity, configuration: z.object({ communityEnabled: z.boolean() }),
      privacy: z.object({ featureValues: z.literal("digests-only"), channelNamesAndTopics: z.literal("omitted") }),
    }))
    await call("get_guild_feature_configuration", guild, z.object({
      ...scoped, ...identity, administrator: z.literal(true), manageGuild: z.literal(true),
      current: z.object({}), featureCount: z.number().int().nonnegative(),
    }))
  }
  await call("get_guild_incident_actions", guild, z.object({ ...scoped, ...identity, actions: z.object({}) }))
  await call("list_guild_bans", guild, z.object({ ...scoped, ...identity, bans: rows }))
  await call("list_guild_invites", guild, z.object({ ...nested, ...identity, invites: rows }))
  await call("get_guild_vanity_url", guild, z.object({
    ...scoped, ...identity, vanity: z.object({ code: z.null(), codeDisclosure: z.literal("omitted") }),
    verification: z.object({ writePerformed: z.literal(false) }),
  }))
  await call("list_guild_integrations", guild, z.object({ ...nested, ...identity, integrations: rows }))
  for (const name of ["get_guild_onboarding", "get_guild_welcome_screen", "get_guild_widget_settings"] as const) {
    await delay(inventoryPauseMs)
    await call(name, guild, z.object({ ...nested, ...identity, configuration: z.object({}) }))
  }
  await call("list_voice_regions", {}, z.object({ ...ok, regions: rows.min(1) }))
  await call("list_guild_voice_regions", guild, z.object({ ...ok, regions: rows.min(1) }))
  await call("list_guild_templates", guild, z.object({ ...nested, ...identity, templates: rows }))
  await call("list_default_soundboard_sounds", {}, z.object({ ...ok, sounds: rows }))
  const readStatus = z.enum(["ok", "partial"])
  await call("list_sticker_packs", {}, z.object({
    ...ok, status: readStatus, application, packs: rows, page: z.object({ returned: z.number().int() }),
    evidence: z.object({ collectionComplete: z.literal(true), completeSupportedProjection: z.boolean() }),
    privacy: z.object({ persistence: z.literal("none"), rawPayloads: z.literal("omitted") }),
  }).refine(value => value.packs.length === value.page.returned
    && value.evidence.completeSupportedProjection === (value.status === "ok")))
  await call("list_guild_soundboard_sounds", guild, z.object({ ...nested, sounds: rows }))
  for (const kind of ["emoji", "sticker"]) {
    await call("list_guild_expressions", { ...guild, kind }, z.object({ ...nested, kind: z.literal(kind), expressions: rows }))
  }
  await call("list_automod_rules", guild, z.object({ ...nested, rules: rows }))
  await delay(inventoryPauseMs)
  await call("list_scheduled_events", guild, z.object({ ...nested, events: rows, subscriberCountsIncluded: z.literal(false) }))
  await call("list_active_threads", { ...guild, parentChannelId: channelId }, z.object({ ...scoped, threads: rows }))
  await call("list_archived_threads", channel, z.object({ ...ok, channel: channelRef, threads: rows }))
  if (unknownEveryoneBits) {
    await sandbox.expectEvidenceError("list_threads", { ...guild, ...channel })
  } else {
    await call("list_threads", { ...guild, ...channel }, z.object({
      ...scoped, status: readStatus, application, channel: channelRef, mode: z.literal("list"),
      authorization: z.object({ refreshed: z.literal(true) }),
      page: z.object({ kind: z.literal("list"), activeThreads: rows, archivedThreads: rows }),
    }))
  }
  await call("list_announcement_subscriptions", { targetChannelId: channelId }, z.object({
    ...ok, target: z.object({ guild: guildRef, channel: channelRef, subscriptions: rows }),
    privacy: z.object({ credentialsProjectedOut: z.literal(true), messageDataAccessed: z.literal(false) }),
  }))
  await call("list_channel_webhooks", channel, z.object({ ...nested, channel: channelRef, webhooks: rows }))
  await delay(inventoryPauseMs)
  await call("audit_guild_webhooks", guild, z.object({ ...scoped, application, findings: rows }))
  await call("get_gateway_status", {}, z.object({
    ...ok, enabled: z.literal(true), connection: z.object({ state: z.literal("ready") }),
    privacy: z.object({ contentStored: z.literal(false), privilegedIntentsRequested: z.literal(false) }),
  }))
  await call("get_gateway_events", {}, z.object({ ...ok, events: rows }))

  const compiled = z.literal("compiled")
  const { components } = await call("compile_component_template", {
    template: "announcement", headline: "Fixture", priority: "information", body: "Sandbox preview",
  }, z.object({ status: compiled, components: z.array(z.record(z.string(), z.unknown())).min(1) }))
  await call("preview_component_layout", { components }, z.object({ ...ok, mentionedUserIds: z.tuple([]) }))
  await call("preview_embed_message", { embeds: [{ title: "Sandbox preview" }] }, z.object({ ...ok, aggregateCharacters: z.number().positive() }))
  const { request } = await call("compile_guild_blueprint_starter", {
    ...guild, starter: "project", auditReason: "Sandbox preview", operationKey: randomUUID(),
  }, z.object({ status: compiled, request: z.looseObject({ guildId: scoped.guildId }) }))
  await call("preview_guild_blueprint", request, z.object({ status: z.literal("previewed"), requestDigest: z.string().min(1) }))
  await call("preview_guild_layout", { kind: "blueprint", request }, z.object({
    schemaVersion: ok.schemaVersion, kind: z.literal("guild-layout-preview"), sourceKind: z.literal("blueprint"),
    liveAuthority: z.literal(false), persistence: z.literal(false),
  }))
}
