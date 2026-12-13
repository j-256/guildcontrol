import { join } from "node:path"
import { createConnectorConfigDocument, type ConnectorConfigDocument } from "../../src/config-document.js"
import type { McpToolsetName } from "../../src/constants.js"
import type { Mode, Target } from "./harness.js"

const basic: McpToolsetName[] = ["connector", "guilds", "roles"]

function access(mode: Mode, guildId: string, channelId: string, root: string): {
  toolsets: McpToolsetName[]
  capabilities?: ConnectorConfigDocument["capabilities"]
  scopes?: ConnectorConfigDocument["scopes"]
  storage?: ConnectorConfigDocument["storage"]
  gatewayEnabled?: boolean
} {
  const guild = [guildId], channel = [channelId]
  const auditFile = join(root, "activity.jsonl")
  switch (mode) {
    case "read":
      return { toolsets: basic, storage: { auditFile } }
    case "admin":
      return {
        toolsets: [...basic, "activity", "announcement-subscriptions", "application-emojis", "application-tags", "audit-logs", "automod",
          "bans", "bot-profile", "channel-metadata", "channel-ordering", "embed-messages", "gateway",
          "guild-blueprints", "guild-bot-profile", "guild-expressions", "guild-incidents", "guild-media",
          "guild-profile", "guild-settings", "guild-templates", "integrations", "interactions", "invites",
          "members", "observability", "onboarding", "permission-overwrites", "permissions", "role-ordering",
          "scheduled-events", "soundboard", "threads", "webhooks", "welcome-screen", "widget-images", "widget-settings"],
        gatewayEnabled: true,
        capabilities: {
          announcementSubscriptionAudit: true, widgetImageUrls: true,
          applicationEmojiAudit: true, applicationTagAudit: true, automodAudit: true, banAudit: true,
          botProfileAudit: true, channelOrderingAudit: true, guildBotProfileAudit: true,
          guildExpressionAudit: true, guildIncidentAudit: true, guildProfileAudit: true,
          guildSecurityAudit: true, guildSettingsAudit: true, guildTemplateAudit: true,
          integrationAudit: true, inviteAudit: true, memberDirectory: true, onboardingAudit: true,
          roleOrderingAudit: true, scheduledEventAudit: true, soundboardAudit: true,
          webhookAudit: true, welcomeScreenAudit: true, widgetSettingsAudit: true,
        },
        scopes: {
          announcementSubscriptionTargetChannelIds: channel, widgetImageGuildIds: guild,
          automodGuildIds: guild, banAuditGuildIds: guild, channelOrderingGuildIds: guild,
          guildBotProfileGuildIds: guild, guildExpressionGuildIds: guild, guildIncidentGuildIds: guild,
          guildMediaGuildIds: guild, guildProfileGuildIds: guild, guildSecurityGuildIds: guild,
          guildSettingsGuildIds: guild, guildTemplateGuildIds: guild, integrationGuildIds: guild,
          inviteGuildIds: guild, memberDirectoryGuildIds: guild, onboardingGuildIds: guild,
          roleOrderingGuildIds: guild, scheduledEventGuildIds: guild, soundboardGuildIds: guild,
          webhookGuildIds: guild, webhookChannelIds: channel, welcomeScreenGuildIds: guild,
          widgetSettingsGuildIds: guild,
        },
        storage: { auditFile },
      }
    case "review":
      return {
        toolsets: [...basic, "activity", "application-commands", "automod", "channel-creation", "channel-metadata", "embed-messages",
          "guild-blueprints", "guild-profile", "guild-scaffolds", "guild-settings", "guild-templates",
          "interactions", "invites", "member-nicknames", "permission-overwrites", "polls", "role-creation",
          "scheduled-events", "threads", "webhooks"],
        capabilities: {
          applicationCommandChanges: true, guildProfileAudit: true, guildProfileChanges: true,
          guildSettingsAudit: true, guildSettingsChanges: true, guildTemplateAudit: true, guildTemplateChanges: true,
          inviteCreation: true, reusableInviteCreation: true, nicknameChanges: true,
          automodAudit: true, automodChanges: true, channelCreation: true, channelMetadataChanges: true,
          embedMessages: true, guildScaffolds: true, interactions: true, permissionOverwrites: true,
          pollAudit: true, pollCreation: true, roleCreation: true, scheduledEventAudit: true,
          scheduledEventChanges: true, threadCreation: true, webhookAudit: true, webhookCreation: true,
        },
        scopes: {
          applicationCommandGuildIds: guild, guildProfileGuildIds: guild, guildSettingsGuildIds: guild,
          guildTemplateGuildIds: guild, inviteCreationChannelIds: channel, reusableInviteChannelIds: channel,
          nicknameGuildIds: guild, automodGuildIds: guild, channelCreationGuildIds: guild, channelMetadataIds: channel,
          embedMessageChannelIds: channel, guildScaffoldGuildIds: guild, interactionChannelIds: channel,
          permissionOverwriteChannelIds: channel, pollChannelIds: channel, roleCreationGuildIds: guild,
          scheduledEventGuildIds: guild, threadParentIds: channel, webhookChannelIds: channel, webhookGuildIds: guild,
        },
        storage: { auditFile, webhookCredentialRoot: root, inviteCapabilityRoots: [join(root, "invites")] },
      }
    case "react":
      return {
        toolsets: [...basic, "messages", "interactions"],
        capabilities: { interactions: true, reactionUserAudit: true },
        scopes: { interactionChannelIds: channel, reactionChannelIds: channel },
      }
    case "write":
      return {
        toolsets: [...basic, "messages", "message-writes", "activity", "interactions", "deletion"],
        capabilities: { interactions: true, reactionUserAudit: true, deletions: true },
        scopes: { interactionChannelIds: channel, reactionChannelIds: channel, deleteChannelIds: channel },
      }
    case "cleanup":
      return {
        toolsets: [...basic, "messages", "deletion"],
        capabilities: { deletions: true },
        scopes: { deleteChannelIds: channel },
      }
  }
}

export function sandboxPolicy(mode: Mode, target: Target, root: string) {
  const { applicationId, botId, guildId, channelId } = target
  return createConnectorConfigDocument({
    applicationId,
    botId,
    channelIds: [channelId],
    guildIds: [guildId],
    name: "sandbox",
    threadReadMode: "exact",
    toolSurface: "full",
    ...access(mode, guildId, channelId, root),
  })
}
