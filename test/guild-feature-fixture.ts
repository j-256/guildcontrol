import { join } from "node:path"

import { JsonlActivityLog } from "../src/activity-log.js"
import { DiscordClient } from "../src/discord-client.js"
import { GuildCommunityService } from "../src/guild-community-service.js"
import type { GatewayChannelLayoutSource } from "../src/gateway-channel-layout.js"
import { FileOperationStore } from "../src/operation-store.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import type { DiscordChannel } from "../src/types.js"

export const baseGuild = {
  id: "100", owner_id: "200", features: ["UNKNOWN", "COMMUNITY", "DISCOVERABLE"],
  rules_channel_id: "301", public_updates_channel_id: "302", safety_alerts_channel_id: null,
  verification_level: 2, default_message_notifications: 1, explicit_content_filter: 1,
  system_channel_flags: 512, system_channel_id: null, afk_channel_id: null, afk_timeout: 300,
  preferred_locale: "future-Locale", premium_progress_bar_enabled: false, widget_enabled: true,
  widget_channel_id: null, incidents_data: { invites_disabled_until: "2026-01-02T01:00:00+01:00", dms_disabled_until: null },
}

export const featureRequest = {
  guildId: "100", operationKey: "test-feature-0001", reviewReason: "private audit text",
  acknowledgeGuildWideFeatureChange: true, changes: { communityEnabled: false, discoveryEnabled: false },
  acknowledgeCommunityDisablement: true,
} as const

export function featureFixture(directory: string) {
  const state = {
    guild: structuredClone(baseGuild) as Record<string, unknown>, transportCalls: 0, reads: 0, channelReads: 0, writes: 0, fail: 0,
    channels: ["301", "302"].map(id => ({ id, type: 0, position: 1, parent_id: null, guild_id: "100", permission_overwrites: [] })) as DiscordChannel[],
    tweakResponse: (guild: Record<string, unknown>) => guild, rolePermissions: "8",
  }
  const client = new DiscordClient({ token: "feature-fixture", fetchImplementation: async (url, init) => {
    state.transportCalls++
    const path = new URL(String(url)).pathname
    if (path.endsWith("/oauth2/applications/@me") || path.endsWith("/applications/@me")) return Response.json({ id: "500", bot: { id: "400" }, flags: 0 })
    if (path.endsWith("/users/@me")) return Response.json({ id: "400", bot: true })
    if (path.endsWith("/members/400")) return Response.json({ user: { id: "400", bot: true }, roles: [], pending: false })
    if (path.endsWith("/roles")) return Response.json([{ id: "100", managed: false, name: "@everyone", position: 0, permissions: state.rolePermissions }])
    if (path.endsWith("/channels")) { state.channelReads++; return Response.json(state.channels) }
    if (!path.endsWith("/guilds/100")) throw new Error("Unexpected fixture path")
    if (init?.method === "PATCH") {
      state.writes++
      if (state.fail) return Response.json({ message: "private refusal" }, { status: state.fail })
      Object.assign(state.guild, JSON.parse(String(init.body)))
      return Response.json(state.tweakResponse(structuredClone(state.guild)))
    }
    state.reads++
    return Response.json(state.guild)
  } })
  const activityStore = new JsonlActivityLog(join(directory, "activity.jsonl"))
  const operationStore = new FileOperationStore(join(directory, "operations"))
  const writeCoordinator = new FileWriteCoordinator(join(directory, "coordination"), operationStore)
  const layoutSource: GatewayChannelLayoutSource = {
    layoutEnabled: true,
    getChannelLayout: () => ({ complete: true, guildId: "100", state: "ready", schemaVersion: 1, reason: null, revision: 1, updatedAt: "2026-01-01T00:00:00.000Z",
      channels: state.channels.map(channel => ({ channelId: channel.id, parentChannelId: channel.parent_id ?? null, position: channel.position ?? 0, obfuscated: false, type: channel.type })) }),
    subscribeChannelLayouts: () => () => undefined,
    getChannelLayoutStatus() { throw new Error("Unexpected status read") },
  }
  const policy = { assertGuildFeatureTopologyReadable() {}, assertGuildFeatureAuditable() {}, assertGuildFeatureChangeable() {}, assertGuildCommunityAuditable() {}, assertGuildCommunityChangeable() {} }
  const community = new GuildCommunityService({ client, activityStore, operationStore, layoutSource, policy })
  return { state, client, activityStore, operationStore, writeCoordinator, policy, community, layoutSource }
}
