import assert from "node:assert/strict"
import {
  chmod,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import {
  resolveConnectorConfigDocumentAuditFile,
} from "../src/config.js"
import {
  CONNECTOR_LIMITS,
  DISCORD_CHANNEL_TYPES,
  MCP_TOOLSET_NAMES,
} from "../src/constants.js"
import {
  ConfigDocumentError,
  ConfigurationError,
  PolicyError,
} from "../src/errors.js"
import { ScopePolicy } from "../src/policy.js"
import type { DiscordChannel } from "../src/types.js"
import {
  fixtureConfigInput,
  loadFixtureConfig as loadConnectorConfig,
} from "./config-fixture.js"

const TOKEN = "test-discord-token"
const APPLICATION_ID = "900000000000000001"
const BOT_ID = "900000000000000002"
const GUILD_ID = "100000000000000001"
const OTHER_GUILD_ID = "100000000000000002"
const CHANNEL_ID = "200000000000000001"
const OTHER_CHANNEL_ID = "200000000000000002"
const ROLE_ID = "300000000000000001"
const OTHER_ROLE_ID = "300000000000000002"
const USER_ID = "400000000000000001"
const OTHER_USER_ID = "400000000000000002"
const INTEGRATION_ID = "500000000000000001"
const OTHER_INTEGRATION_ID = "500000000000000002"
const SKU_ID = "600000000000000001"
const OTHER_SKU_ID = "600000000000000002"

function channel(overrides: Partial<DiscordChannel> = {}): DiscordChannel {
  return {
    guild_id: GUILD_ID,
    id: CHANNEL_ID,
    name: "general",
    type: 0,
    ...overrides,
  }
}

test("configuration requires the dedicated Discord bot token", () => {
  assert.throws(
    () => loadConnectorConfig({}, { homeDirectory: "/test/home" }),
    (error: unknown) => (
      error instanceof ConfigDocumentError
      && /Credential environment variable DISCORD_BOT_TOKEN is unavailable/.test(error.message)
    ),
  )
})

test("credential-free activity-state resolution is absolute and lexical-canonical", () => {
  const fixture = fixtureConfigInput({})
  assert.equal(
    resolveConnectorConfigDocumentAuditFile(
      fixture.document,
      {
        stateHome: "relative-state",
      },
      { homeDirectory: "/test/home" },
    ),
    "/test/home/.local/state/guildcontrol/activity.jsonl",
  )
  assert.equal(
    loadConnectorConfig({
      token: TOKEN,
      storage: {
        auditFile: "/test/shared/activity.jsonl",
      },
    }).auditFile,
    "/test/shared/activity.jsonl",
  )
})

test("configuration parses bounded scope and deletion controls", () => {
  const config = loadConnectorConfig({
    token: `  ${TOKEN}  `,
    stateHome: "/test/state",
    capabilities: {
      administration: true,
      announcementCrossposts: true,
      banAudit: true,
      deletions: true,
      interactions: true,
      memberDirectory: true,
      permissionOverwrites: true,
      permissionSyncs: true,
      pinManagement: true,
    },
    identity: {
      applicationId: "300000000000000001",
      botId: "300000000000000002",
    },
    limits: {
      interactionMaxWritesPerMinute: 12,
      interactionMinWriteIntervalMs: 750,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      adminGuildIds: [GUILD_ID],
      announcementCrosspostChannelIds: [CHANNEL_ID],
      banAuditGuildIds: [GUILD_ID],
      deleteChannelIds: [CHANNEL_ID],
      interactionChannelIds: [OTHER_CHANNEL_ID],
      mentionUserIds: [USER_ID],
      memberDirectoryGuildIds: [GUILD_ID],
      permissionOverwriteChannelIds: [CHANNEL_ID],
      permissionSyncChannelIds: [CHANNEL_ID],
      pinChannelIds: [CHANNEL_ID],
      protectedUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" })

  assert.equal(config.token, TOKEN)
  assert.deepEqual([...config.allowedChannelIds], [CHANNEL_ID, OTHER_CHANNEL_ID])
  assert.deepEqual([...config.allowedGuildIds], [GUILD_ID])
  assert.equal(config.readChannelMode, "allowlist")
  assert.equal(config.readGuildMode, "allowlist")
  assert.deepEqual([...config.adminGuildIds], [GUILD_ID])
  assert.deepEqual([...config.deleteChannelIds], [CHANNEL_ID])
  assert.deepEqual([...config.interactionChannelIds], [OTHER_CHANNEL_ID])
  assert.deepEqual([...config.mentionUserIds], [USER_ID])
  assert.equal(config.userMentionMode, "allowlist")
  assert.deepEqual([...config.protectedUserIds], [USER_ID])
  assert.equal(config.allowAdministration, true)
  assert.equal(config.allowAnnouncementCrossposts, true)
  assert.deepEqual([...config.announcementCrosspostChannelIds], [CHANNEL_ID])
  assert.equal(config.allowAttachments, false)
  assert.equal(config.allowBanAudit, true)
  assert.deepEqual([...config.banAuditGuildIds], [GUILD_ID])
  assert.deepEqual([...config.attachmentChannelIds], [])
  assert.deepEqual(config.attachmentRoots, [])
  assert.equal(config.allowDeletions, true)
  assert.equal(config.allowForumPosts, false)
  assert.deepEqual([...config.forumPostChannelIds], [])
  assert.equal(config.allowGateway, false)
  assert.equal(config.allowInteractions, true)
  assert.equal(config.allowMemberDirectory, true)
  assert.deepEqual([...config.memberDirectoryGuildIds], [GUILD_ID])
  assert.equal(config.allowNicknameChanges, false)
  assert.equal(config.allowOtherMemberNicknameChanges, false)
  assert.deepEqual([...config.nicknameGuildIds], [])
  assert.equal(config.allowMemberRoleChanges, false)
  assert.equal(config.allowBulkMemberRoleChanges, false)
  assert.deepEqual([...config.bulkMemberRoleGuildIds], [])
  assert.deepEqual([...config.bulkMemberRoleIds], [])
  assert.deepEqual([...config.memberRoleGuildIds], [])
  assert.deepEqual([...config.memberRoleIds], [])
  assert.equal(config.allowPermissionOverwrites, true)
  assert.deepEqual([...config.permissionOverwriteChannelIds], [CHANNEL_ID])
  assert.equal(config.allowPermissionSyncs, true)
  assert.deepEqual([...config.permissionSyncChannelIds], [CHANNEL_ID])
  assert.equal(config.allowPinManagement, true)
  assert.deepEqual([...config.pinChannelIds], [CHANNEL_ID])
  assert.equal(config.allowRoleCreation, false)
  assert.deepEqual([...config.roleCreationGuildIds], [])
  assert.equal(config.interactionMaxWritesPerMinute, 12)
  assert.equal(config.interactionMinWriteIntervalMs, 750)
  assert.equal(config.expectedApplicationId, "300000000000000001")
  assert.equal(config.expectedBotId, "300000000000000002")
  assert.equal(config.gatewayEventBufferSize, 100)
  assert.equal(config.mcpToolSurface, "full")
  assert.equal(config.mcpReadResponseMaxBytes, 1_048_576)
  assert.equal(config.threadMessageWriteMode, "exact")
  assert.equal(config.threadReadMode, "inherit")
  assert.deepEqual([...config.mcpToolsets], MCP_TOOLSET_NAMES)
  assert.deepEqual(config.observability, {
    export: undefined,
    exportEnabled: false,
    jsonLogsEnabled: false,
  })
  assert.equal(config.auditFile, "/test/state/guildcontrol/activity.jsonl")
})

test("configuration strictly parses the MCP tool surface and risk-separated toolsets", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    tools: {
      toolsets: ["messages", "connector"],
      surface: "progressive",
    },
  }, { homeDirectory: "/test/home" })

  assert.equal(config.mcpToolSurface, "progressive")
  assert.deepEqual([...config.mcpToolsets].sort(), ["connector", "messages"])
  assert.deepEqual(new ScopePolicy(config).describe(), {
    administrationEnabled: false,
    administrationGuildIds: [],
    applicationCommandChangesEnabled: false,
    applicationCommandGuildIds: [],
    globalApplicationCommandChangesEnabled: false,
    applicationTagAuditEnabled: false,
    applicationTagChangesEnabled: false,
    applicationEmojiAuditEnabled: false,
    applicationEmojiChangesEnabled: false,
    applicationEmojiCreationEnabled: false,
    applicationEmojiRootCount: 0,
    applicationConsumableEntitlementSkuIds: [],
    applicationConsumableEntitlementUserIds: [],
    applicationEntitlementConsumptionEnabled: false,
    applicationIntentChangesEnabled: false,
    guildMediaChangesEnabled: false,
    guildMediaGuildIds: [],
    guildMediaRootCount: 0,
    guildBotProfileAuditEnabled: false,
    guildBotProfileChangesEnabled: false,
    guildBotProfileGuildIds: [],
    guildBotProfileRootCount: 0,
    botProfileAuditEnabled: false,
    botProfileChangesEnabled: false,
    botProfileImageReplacementEnabled: false,
    botProfileRootCount: 0,
    applicationEntitlementGuildIds: [],
    applicationEntitlementUserIds: [],
    applicationMonetizationAuditEnabled: false,
    applicationMonetizationSkuIds: [],
    applicationSubscriptionUserIds: [],
    applicationTestEntitlementChangesEnabled: false,
    applicationTestEntitlementGuildIds: [],
    applicationTestEntitlementSkuIds: [],
    applicationTestEntitlementUserIds: [],
    applicationRoleConnectionMetadataChangesEnabled: false,
    announcementCrosspostChannelIds: [],
    announcementCrosspostsEnabled: false,
    announcementSubscriptionAuditEnabled: false,
    announcementSubscriptionChangesEnabled: false,
    announcementSubscriptionSourceChannelIds: [],
    announcementSubscriptionTargetChannelIds: [],
    allowedChannelIds: [],
    allowedGuildIds: [GUILD_ID],
    attachmentChannelIds: [],
    attachmentMaxBytes: 10 * 1_024 * 1_024,
    attachmentRootCount: 0,
    attachmentsEnabled: false,
    messageAttachmentEditChannelIds: [],
    messageAttachmentEditingEnabled: false,
    automodAlertChannelIds: [],
    automodAuditEnabled: false,
    automodChangesEnabled: false,
    automodGuildIds: [],
    banAuditEnabled: false,
    banAuditGuildIds: [],
    bulkBanAuditEnabled: false,
    bulkBanGuildIds: [],
    bulkBansEnabled: false,
    bulkMemberRoleChangesEnabled: false,
    bulkMemberRoleGuildIds: [],
    bulkMemberRoleCount: 0,
    channelCloneAuditEnabled: false,
    channelCloneGuildIds: [],
    channelCloneSourceIds: [],
    channelCloningEnabled: false,
    channelCreationEnabled: false,
    channelCreationGuildIds: [],
    channelInitialOverwritesEnabled: false,
    channelInitialOverwriteRoleIds: [],
    channelInitialOverwriteUserIds: [],
    channelDeletionAuditEnabled: false,
    channelDeletionIds: [],
    channelDeletionsEnabled: false,
    channelMetadataChangesEnabled: false,
    channelMetadataIds: [],
    channelOrderingAuditEnabled: false,
    channelOrderingChangesEnabled: false,
    channelOrderingGuildIds: [],
    componentLinkOrigins: [],
    deleteChannelIds: [],
    deletionsEnabled: false,
    directMessageAttachmentsEnabled: false,
    directMessageAuditEnabled: false,
    directMessageDeletionEnabled: false,
    directMessageDeliveryEnabled: false,
    directMessageEditingEnabled: false,
    directMessageUserIds: [],
    embedMessageOrigins: [],
    componentMediaOrigins: [],
    richEmbedMessagesReady: false,
    embedMessageChannelIds: [],
    embedMessagesEnabled: false,
    forumPostChannelIds: [],
    forumPostsEnabled: false,
    forumTagAuditEnabled: false,
    forumTagChangesEnabled: false,
    forumTagChannelIds: [],
    gatewayEnabled: false,
    gatewayEventBufferSize: 100,
    guildScaffoldGuildIds: [],
    guildScaffoldsEnabled: false,
    guildSecurityAuditEnabled: false,
    guildSecurityGuildIds: [],
    publicTemplateAuditEnabled: false,
    publicTemplateSourceCount: 0,
    guildTemplateAuditEnabled: false,
    guildTemplateChangesEnabled: false,
    guildTemplateGuildIds: [],
    integrationAuditEnabled: false,
    integrationDeletionsEnabled: false,
    integrationGuildIds: [],
    integrationIds: [],
    guildExpressionAuditEnabled: false,
    guildExpressionChangesEnabled: false,
    guildExpressionCreationEnabled: false,
    guildExpressionGuildIds: [],
    guildExpressionRootCount: 0,
    guildIncidentAuditEnabled: false,
    guildIncidentChangesEnabled: false,
    guildIncidentGuildIds: [],
    guildProfileAuditEnabled: false,
    guildProfileChangesEnabled: false,
    guildProfileGuildIds: [],
    guildPruneAuditEnabled: false,
    guildPruneGuildIds: [],
    guildPruneIncludeRoleIds: [],
    guildPruneMaxMembers: 25,
    guildPrunesEnabled: false,
    guildCommunityAuditEnabled: false,
    guildCommunityChangesEnabled: false,
    guildCommunityGuildIds: [],
    guildFeatureAuditEnabled: false,
    guildFeatureChangesEnabled: false,
    guildFeatureGuildIds: [],
    guildDepartureGuildIds: [],
    guildDeparturesEnabled: false,
    guildSettingsAuditEnabled: false,
    guildSettingsChangesEnabled: false,
    guildSettingsGuildIds: [],
    scheduledEventAuditEnabled: false,
    scheduledEventChangesEnabled: false,
    scheduledEventCoverChangesEnabled: false,
    scheduledEventGuildIds: [],
    scheduledEventRootCount: 0,
    scheduledEventUserAuditEnabled: false,
    widgetImageUrlsEnabled: false,
    widgetImageGuildIds: [],
    stickerCatalogAuditEnabled: false,
    soundboardAuditEnabled: false,
    soundboardChangesEnabled: false,
    soundboardCreationEnabled: false,
    soundboardGuildIds: [],
    soundboardPlaybackChannelIds: [],
    soundboardPlaybackEnabled: false,
    soundboardPlaybackSourceGuildIds: [],
    soundboardRootCount: 0,
    stageChannelIds: [],
    stageEventIds: [],
    stageEventAssociationsEnabled: false,
    stageInstanceAuditEnabled: false,
    stageInstanceChangesEnabled: false,
    stageStartNotificationsEnabled: false,
    interactionChannelIds: [],
    interactionMaxWritesPerMinute: 10,
    interactionMinWriteIntervalMs: 500,
    interactionsEnabled: false,
    inviteAuditEnabled: false,
    inviteTargetAuditEnabled: false,
    inviteTargetChangesEnabled: false,
    inviteTargetChangeGuildIds: [],
    inviteTargetChangeChannelIds: [],
    inviteTargetUserIds: [],
    inviteTargetGuildIds: [],
    inviteCapabilityRootCount: 0,
    inviteCreationChannelIds: [],
    reusableInviteCreationEnabled: false,
    reusableInviteChannelIds: [],
    inviteCreationEnabled: false,
    eventInviteCreationEnabled: false,
    streamInviteCreationEnabled: false,
    embeddedAppInviteCreationEnabled: false,
    inviteTargetApplicationIds: [],
    inviteStreamUserIds: [],
    eventInviteGuildIds: [],
    eventInviteIds: [],
    inviteDeletionsEnabled: false,
    inviteGuildIds: [],
    inviteRoleAssignmentEnabled: false,
    inviteRoleIds: [],
    onboardingAuditEnabled: false,
    onboardingChangesEnabled: false,
    onboardingGuildIds: [],
    welcomeScreenAuditEnabled: false,
    welcomeScreenChangesEnabled: false,
    welcomeScreenGuildIds: [],
    widgetPublicExposureEnabled: false,
    widgetSettingsAuditEnabled: false,
    widgetSettingsChangesEnabled: false,
    widgetSettingsGuildIds: [],
    memberDirectoryEnabled: false,
    memberDirectoryGuildIds: [],
    nicknameChangesEnabled: false,
    nicknameGuildIds: [],
    otherMemberNicknameChangesEnabled: false,
    memberRoleChangesEnabled: false,
    memberRoleGuildIds: [],
    memberRoleCount: 0,
    memberVerificationChangesEnabled: false,
    memberVerificationGuildIds: [],
    stageSelfAuditEnabled: false,
    stageSelfChangesEnabled: false,
    stageParticipantAuditEnabled: false,
    stageParticipantChangesEnabled: false,
    memberVoiceAuditEnabled: false,
    memberVoiceChangesEnabled: false,
    memberVoiceChannelIds: [],
    memberVoiceGuildIds: [],
    crossGuildMessageForwardingEnabled: false,
    messageForwardingEnabled: false,
    messageForwardSourceChannelIds: [],
    messageForwardTargetChannelIds: [],
    nativeCommandChangesEnabled: false,
    nativeCommandName: "guildcontrol",
    nativeInteractionChannelIds: [],
    nativeInteractionGuildIds: [],
    nativeInteractionMaxPending: 25,
    nativeInteractionsEnabled: false,
    nativeInteractionTtlSeconds: 600,
    nativeInteractionUserIds: [],
    mentionUserCount: 0,
    userMentionMode: "disabled",
    mcpToolsets: ["connector", "messages"],
    mcpToolSurface: "progressive",
    mcpReadResponseMaxBytes: 1_048_576,
    permissionOverwriteChannelIds: [],
    permissionOverwritesEnabled: false,
    threadDiscoveryEnabled: false,
    threadIndexedSearchEnabled: false,
    threadDiscoveryGuildIds: [],
    threadDiscoveryChannelIds: [],
    channelTypeConversionsEnabled: false,
    channelTypeConversionGuildIds: [],
    channelTypeConversionChannelIds: [],
    guildChangeSetsEnabled: false,
    channelMoveSyncChangesEnabled: false,
    channelMoveSyncCategoryIds: [],
    permissionSyncChannelIds: [],
    permissionSyncsEnabled: false,
    protectedUserCount: 0,
    pinChannelIds: [],
    pinManagementEnabled: false,
    pollAuditEnabled: false,
    pollChannelIds: [],
    pollCreationEnabled: false,
    pollEndingEnabled: false,
    pollVoterAuditEnabled: false,
    reactionChannelIds: [],
    reactionModerationEnabled: false,
    reactionUserAuditEnabled: false,
    readChannelScope: "all-visible",
    readGuildScope: "allowlist",
    roleCreationEnabled: false,
    roleCreationGuildIds: [],
    everyonePermissionsEnabled: false,
    everyonePermissionGuildIds: [],
    roleConfigurationEnabled: false,
    roleConfigurationIds: [],
    roleDeletionAuditEnabled: false,
    roleDeletionIds: [],
    roleDeletionsEnabled: false,
    roleOrderingAuditEnabled: false,
    roleOrderingChangesEnabled: false,
    roleOrderingGuildIds: [],
    threadCreationEnabled: false,
    threadAuditEnabled: false,
    threadChangesEnabled: false,
    threadRetirementEnabled: false,
    threadRetirementIds: [],
    voiceDirectoryEnabled: false,
    voiceDirectoryGuildIds: [],
    voiceDirectoryChannelIds: [],
    threadMemberDirectoryEnabled: false,
    threadMemberDirectoryIds: [],
    roleNotificationsEnabled: false,
    broadcastNotificationsEnabled: false,
    roleNotificationGuildIds: [],
    roleNotificationChannelIds: [],
    roleNotificationRoleIds: [],
    broadcastNotificationGuildIds: [],
    broadcastNotificationChannelIds: [],
    threadGuildIds: [],
    threadIds: [],
    threadMemberUserIds: [],
    threadMessageWriteMode: "exact",
    threadParentIds: [],
    threadReadMode: "inherit",
    webhookAvatarsEnabled: false,
    webhookAvatarRootCount: 0,
    webhookAuditEnabled: false,
    webhookChannelIds: [],
    webhookGuildIds: [],
    webhookChangesEnabled: false,
    webhookCreationEnabled: false,
    webhookDeletionsEnabled: false,
    webhookThreadAuditEnabled: false,
    webhookThreadPublicationsEnabled: false,
    webhookThreadEditsEnabled: false,
    webhookThreadDeletionsEnabled: false,
    webhookThreadGuildIds: [],
    webhookThreadParentChannelIds: [],
    webhookThreadWebhookIds: [],
    webhookThreadIds: [],
    webhookPublicationThreadIds: [],
    webhookPostParentChannelIds: [],
    webhookThreadEditIds: [],
    webhookThreadDeleteIds: [],
    webhookMessageAuditEnabled: false,
    webhookMessageChannelIds: [],
    webhookMessageChangesEnabled: false,
    webhookMessageDeletionsEnabled: false,
    webhookMessageDeliveryEnabled: false,
  })

  for (const environment of [
    {
      tools: {
        surface: "hidden" as never,
      },
    },
  ]) {
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        ...environment,
      }, { homeDirectory: "/test/home" }),
      ConfigurationError,
    )
  }
})

test("configuration and policy isolate exact-beneficiary application monetization audits", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      applicationMonetizationAudit: true,
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
    scopes: {
      applicationEntitlementGuildIds: [GUILD_ID],
      applicationEntitlementUserIds: [USER_ID],
      applicationMonetizationSkuIds: [SKU_ID],
      applicationSubscriptionUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowApplicationMonetizationAudit, true)
  assert.deepEqual([...config.applicationEntitlementGuildIds], [GUILD_ID])
  assert.deepEqual([...config.applicationEntitlementUserIds], [USER_ID])
  assert.deepEqual([...config.applicationMonetizationSkuIds], [SKU_ID])
  assert.deepEqual([...config.applicationSubscriptionUserIds], [USER_ID])
  policy.assertApplicationEntitlementsAuditable(
    { id: GUILD_ID, type: "guild" },
    [SKU_ID],
  )
  policy.assertApplicationEntitlementsAuditable(
    { id: USER_ID, type: "user" },
    [SKU_ID],
  )
  policy.assertApplicationSubscriptionsAuditable(USER_ID, SKU_ID)
  assert.deepEqual(policy.applicationMonetizationSkuScope(), [SKU_ID])
  assert.deepEqual(
    {
      applicationMonetizationAuditEnabled:
        policy.describe().applicationMonetizationAuditEnabled,
      applicationEntitlementGuildIds: policy.describe().applicationEntitlementGuildIds,
      applicationEntitlementUserIds: policy.describe().applicationEntitlementUserIds,
      applicationMonetizationSkuIds: policy.describe().applicationMonetizationSkuIds,
      applicationSubscriptionUserIds: policy.describe().applicationSubscriptionUserIds,
    },
    {
      applicationMonetizationAuditEnabled: true,
      applicationEntitlementGuildIds: [GUILD_ID],
      applicationEntitlementUserIds: [USER_ID],
      applicationMonetizationSkuIds: [SKU_ID],
      applicationSubscriptionUserIds: [USER_ID],
    },
  )

  assert.throws(
    () => policy.assertApplicationEntitlementsAuditable(
      { id: OTHER_GUILD_ID, type: "guild" },
      [SKU_ID],
    ),
    /outside the configured read scope/,
  )
  assert.throws(
    () => policy.assertApplicationEntitlementsAuditable(
      { id: OTHER_USER_ID, type: "user" },
      [SKU_ID],
    ),
    /outside the application entitlement scope/,
  )
  assert.throws(
    () => policy.assertApplicationEntitlementsAuditable(
      { id: USER_ID, type: "user" },
      [OTHER_SKU_ID],
    ),
    /SKU .* outside the application monetization scope/,
  )
  assert.throws(
    () => policy.assertApplicationSubscriptionsAuditable(OTHER_USER_ID, SKU_ID),
    /outside the application subscription scope/,
  )

  const entitlementOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: { applicationMonetizationAudit: true },
    scopes: {
      applicationEntitlementUserIds: [USER_ID],
      applicationMonetizationSkuIds: [SKU_ID],
    },
  }, { homeDirectory: "/test/home" }))
  entitlementOnly.assertApplicationEntitlementsAuditable(
    { id: USER_ID, type: "user" },
    [SKU_ID],
  )
  assert.throws(
    () => entitlementOnly.assertApplicationSubscriptionsAuditable(USER_ID, SKU_ID),
    /outside the application subscription scope/,
  )

  const subscriptionOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: { applicationMonetizationAudit: true },
    scopes: {
      applicationMonetizationSkuIds: [SKU_ID],
      applicationSubscriptionUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" }))
  subscriptionOnly.assertApplicationSubscriptionsAuditable(USER_ID, SKU_ID)
  assert.throws(
    () => subscriptionOnly.assertApplicationEntitlementsAuditable(
      { id: USER_ID, type: "user" },
      [SKU_ID],
    ),
    /outside the application entitlement scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.applicationMonetizationSkuScope(),
    /application monetization audit is disabled/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { applicationMonetizationAudit: true },
      scopes: { applicationEntitlementUserIds: [USER_ID] },
    }, { homeDirectory: "/test/home" }),
    /requires .*applicationMonetizationSkuIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { applicationMonetizationAudit: true },
      scopes: { applicationMonetizationSkuIds: [SKU_ID] },
    }, { homeDirectory: "/test/home" }),
    /requires at least one exact application entitlement beneficiary or subscription user/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { applicationMonetizationAudit: true },
      readScope: { guildIds: [GUILD_ID] },
      scopes: {
        applicationEntitlementGuildIds: [OTHER_GUILD_ID],
        applicationMonetizationSkuIds: [SKU_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /applicationEntitlementGuildIds.*subset/,
  )
})

test("configuration and policy isolate application entitlement write authority", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      applicationEntitlementConsumption: true,
      applicationTestEntitlementChanges: true,
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
    scopes: {
      applicationConsumableEntitlementSkuIds: [SKU_ID],
      applicationConsumableEntitlementUserIds: [USER_ID],
      applicationMonetizationSkuIds: [SKU_ID],
      applicationTestEntitlementGuildIds: [GUILD_ID],
      applicationTestEntitlementSkuIds: [SKU_ID],
      applicationTestEntitlementUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowApplicationEntitlementConsumption, true)
  assert.equal(config.allowApplicationTestEntitlementChanges, true)
  assert.equal(config.allowApplicationMonetizationAudit, false)
  assert.deepEqual([...config.applicationConsumableEntitlementSkuIds], [SKU_ID])
  assert.deepEqual([...config.applicationConsumableEntitlementUserIds], [USER_ID])
  assert.deepEqual([...config.applicationTestEntitlementGuildIds], [GUILD_ID])
  assert.deepEqual([...config.applicationTestEntitlementSkuIds], [SKU_ID])
  assert.deepEqual([...config.applicationTestEntitlementUserIds], [USER_ID])
  policy.assertApplicationEntitlementConsumptionAllowed(USER_ID, SKU_ID)
  policy.assertApplicationTestEntitlementChangeAllowed(
    { id: GUILD_ID, type: "guild" },
    SKU_ID,
  )
  policy.assertApplicationTestEntitlementChangeAllowed(
    { id: USER_ID, type: "user" },
    SKU_ID,
  )
  assert.deepEqual(
    {
      applicationConsumableEntitlementSkuIds:
        policy.describe().applicationConsumableEntitlementSkuIds,
      applicationConsumableEntitlementUserIds:
        policy.describe().applicationConsumableEntitlementUserIds,
      applicationEntitlementConsumptionEnabled:
        policy.describe().applicationEntitlementConsumptionEnabled,
      applicationTestEntitlementChangesEnabled:
        policy.describe().applicationTestEntitlementChangesEnabled,
      applicationTestEntitlementGuildIds:
        policy.describe().applicationTestEntitlementGuildIds,
      applicationTestEntitlementSkuIds:
        policy.describe().applicationTestEntitlementSkuIds,
      applicationTestEntitlementUserIds:
        policy.describe().applicationTestEntitlementUserIds,
    },
    {
      applicationConsumableEntitlementSkuIds: [SKU_ID],
      applicationConsumableEntitlementUserIds: [USER_ID],
      applicationEntitlementConsumptionEnabled: true,
      applicationTestEntitlementChangesEnabled: true,
      applicationTestEntitlementGuildIds: [GUILD_ID],
      applicationTestEntitlementSkuIds: [SKU_ID],
      applicationTestEntitlementUserIds: [USER_ID],
    },
  )

  assert.throws(
    () => policy.assertApplicationEntitlementConsumptionAllowed(
      OTHER_USER_ID,
      SKU_ID,
    ),
    /outside the application entitlement consumption scope/u,
  )
  assert.throws(
    () => policy.assertApplicationTestEntitlementChangeAllowed(
      { id: USER_ID, type: "user" },
      OTHER_SKU_ID,
    ),
    /outside the application test entitlement scope/u,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertApplicationEntitlementConsumptionAllowed(USER_ID, SKU_ID),
    /consumption is disabled/u,
  )
  assert.throws(
    () => disabled.assertApplicationTestEntitlementChangeAllowed(
      { id: USER_ID, type: "user" },
      SKU_ID,
    ),
    /changes are disabled/u,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { applicationEntitlementConsumption: true },
      scopes: { applicationMonetizationSkuIds: [SKU_ID] },
    }, { homeDirectory: "/test/home" }),
    /requires exact consumable entitlement SKU and user allowlists/u,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { applicationTestEntitlementChanges: true },
      scopes: { applicationMonetizationSkuIds: [SKU_ID] },
    }, { homeDirectory: "/test/home" }),
    /requires an exact test entitlement SKU allowlist/u,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        applicationMonetizationSkuIds: [SKU_ID],
        applicationTestEntitlementSkuIds: [OTHER_SKU_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /applicationTestEntitlementSkuIds.*subset/u,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: { guildIds: [GUILD_ID] },
      scopes: {
        applicationMonetizationSkuIds: [SKU_ID],
        applicationTestEntitlementGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /applicationTestEntitlementGuildIds.*subset/u,
  )
})

test("configuration keeps Gateway disabled and requires pinned bounded scope when enabled", () => {
  const enabled = loadConnectorConfig({
    token: TOKEN,
    gateway: {
      enabled: true,
      eventBufferSize: 250,
    },
    identity: {
      applicationId: "300000000000000001",
      botId: "300000000000000002",
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  assert.equal(enabled.allowGateway, true)
  assert.equal(enabled.gatewayEventBufferSize, 250)

  for (const value of ["0", "1001", "1.5"]) {
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        gateway: {
          eventBufferSize: Number(value),
        },
      }, { homeDirectory: "/test/home" }),
      /expected number to be|expected int|must be an integer between 1 and 1000/,
    )
  }
})

test("configuration and policy isolate exact-user private-message authority", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      directMessageAudit: true,
      directMessageDeletion: true,
      directMessageDelivery: true,
      directMessageEditing: true,
    },
    readScope: {
      guildIds: [OTHER_GUILD_ID],
    },
    scopes: {
      directMessageUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowDirectMessageAudit, true)
  assert.equal(config.allowDirectMessageDeletion, true)
  assert.equal(config.allowDirectMessageDelivery, true)
  assert.equal(config.allowDirectMessageEditing, true)
  assert.deepEqual([...config.directMessageUserIds], [USER_ID])
  assert.doesNotThrow(() => policy.assertDirectMessageAuditAllowed(USER_ID))
  assert.doesNotThrow(() => policy.assertDirectMessageDeletionAllowed(USER_ID))
  assert.doesNotThrow(() => policy.assertDirectMessageDeliveryAllowed(USER_ID))
  assert.doesNotThrow(() => policy.assertDirectMessageEditingAllowed(USER_ID))
  assert.throws(
    () => policy.assertDirectMessageAuditAllowed("400000000000000002"),
    /outside the direct-message scope/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: { directMessageAudit: true },
    scopes: { directMessageUserIds: [USER_ID] },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertDirectMessageAuditAllowed(USER_ID))
  assert.throws(
    () => auditOnly.assertDirectMessageDeliveryAllowed(USER_ID),
    /delivery is disabled/,
  )
  assert.throws(
    () => auditOnly.assertDirectMessageEditingAllowed(USER_ID),
    /editing is disabled/,
  )
  assert.throws(
    () => auditOnly.assertDirectMessageDeletionAllowed(USER_ID),
    /deletion is disabled/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { directMessageDelivery: true },
    }, { homeDirectory: "/test/home" }),
    /require an exact direct-message user allowlist/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        directMessages: true,
      } as never,
      directMessageUserIds: [USER_ID],
    } as never, { homeDirectory: "/test/home" }),
    /unknown|unrecognized|strict/i,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        directMessageUserIds: Array.from(
          { length: CONNECTOR_LIMITS.directMessageUserAllowlist + 1 },
          (_value, index) => String(500000000000000000n + BigInt(index)),
        ),
      },
    }, { homeDirectory: "/test/home" }),
    new RegExp(`<=${CONNECTOR_LIMITS.directMessageUserAllowlist} items|at most ${CONNECTOR_LIMITS.directMessageUserAllowlist} unique IDs`),
  )
})

test("configuration and policy independently gate exact-user private attachments", async (context) => {
  const temporary = await mkdtemp(join(tmpdir(), "guildcontrol-private-attachment-policy-"))
  context.after(() => rm(temporary, { force: true, recursive: true }))
  const root = await realpath(temporary)
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      directMessageAttachments: true,
      directMessageDelivery: true,
    },
    limits: { attachmentMaxBytes: 512 },
    scopes: { directMessageUserIds: [USER_ID] },
    storage: { attachmentRoots: [root] },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowDirectMessageAttachments, true)
  assert.equal(config.allowDirectMessageDelivery, true)
  assert.equal(config.attachmentMaxBytes, 512)
  assert.deepEqual(config.attachmentRoots, [root])
  assert.equal(policy.describe().directMessageAttachmentsEnabled, true)
  assert.doesNotThrow(
    () => policy.assertDirectMessageAttachmentAllowed(USER_ID),
  )
  assert.throws(
    () => policy.assertDirectMessageAttachmentAllowed("400000000000000002"),
    /outside the direct-message scope/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { directMessageAttachments: true },
      scopes: { directMessageUserIds: [USER_ID] },
      storage: { attachmentRoots: [root] },
    }, { homeDirectory: "/test/home" }),
    /requires.*directMessageDelivery/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        directMessageAttachments: true,
        directMessageDelivery: true,
      },
      scopes: { directMessageUserIds: [USER_ID] },
    }, { homeDirectory: "/test/home" }),
    /requires.*storage\.attachmentRoots/,
  )

  const guildOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: { attachments: true },
    readScope: { channelIds: [CHANNEL_ID], guildIds: [GUILD_ID] },
    scopes: { attachmentChannelIds: [CHANNEL_ID] },
    storage: { attachmentRoots: [root] },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => guildOnly.assertDirectMessageAttachmentAllowed(USER_ID),
    /delivery is disabled/,
  )
})

test("configuration and policy isolate reviewed guild application-command changes", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: { applicationCommandChanges: true },
    readScope: { guildIds: [GUILD_ID] },
    scopes: { applicationCommandGuildIds: [GUILD_ID] },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowApplicationCommandChanges, true)
  assert.deepEqual([...config.applicationCommandGuildIds], [GUILD_ID])
  assert.equal(policy.describe().applicationCommandChangesEnabled, true)
  assert.deepEqual(policy.describe().applicationCommandGuildIds, [GUILD_ID])
  assert.doesNotThrow(
    () => policy.assertGuildApplicationCommandChangeAllowed(GUILD_ID),
  )
  assert.throws(
    () => policy.assertGuildApplicationCommandChangeAllowed(OTHER_GUILD_ID),
    /configured read scope/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { applicationCommandChanges: true },
    }, { homeDirectory: "/test/home" }),
    /applicationCommandChanges.*requires.*applicationCommandGuildIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: { guildIds: [GUILD_ID] },
      scopes: { applicationCommandGuildIds: [OTHER_GUILD_ID] },
    }, { homeDirectory: "/test/home" }),
    /applicationCommandGuildIds.*subset.*guildIds/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: { applicationCommandGuildIds: [GUILD_ID] },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildApplicationCommandChangeAllowed(GUILD_ID),
    /changes are disabled/,
  )
})

test("configuration and policy isolate reviewed global application-command changes", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: { globalApplicationCommandChanges: true },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowGlobalApplicationCommandChanges, true)
  assert.equal(policy.describe().globalApplicationCommandChangesEnabled, true)
  assert.doesNotThrow(() => policy.assertGlobalApplicationCommandChangeAllowed())

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGlobalApplicationCommandChangeAllowed(),
    /global application-command changes are disabled/,
  )
})

test("configuration and policy isolate native Interaction ingress and command changes", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      nativeCommandChanges: true,
      nativeInteractions: true,
    },
    identity: {
      applicationId: "300000000000000001",
      botId: "300000000000000002",
    },
    limits: {
      nativeInteractionMaxPending: 12,
      nativeInteractionTtlSeconds: 300,
    },
    readScope: {
      channelIds: [CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    runtime: {
      nativeCommandName: "private-request",
    },
    scopes: {
      nativeInteractionChannelIds: [CHANNEL_ID],
      nativeInteractionGuildIds: [GUILD_ID],
      nativeInteractionUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(config)

  assert.equal(config.allowNativeCommandChanges, true)
  assert.equal(config.allowNativeInteractions, true)
  assert.equal(config.nativeCommandName, "private-request")
  assert.deepEqual([...config.nativeInteractionGuildIds], [GUILD_ID])
  assert.deepEqual([...config.nativeInteractionChannelIds], [CHANNEL_ID])
  assert.deepEqual([...config.nativeInteractionUserIds], [USER_ID])
  assert.equal(config.nativeInteractionMaxPending, 12)
  assert.equal(config.nativeInteractionTtlSeconds, 300)
  enabled.assertNativeCommandChangeAllowed(GUILD_ID)
  enabled.assertNativeInteractionAllowed(GUILD_ID, CHANNEL_ID, USER_ID)
  assert.deepEqual(
    enabled.assertNativeInteractionTargetAllowed(GUILD_ID, CHANNEL_ID),
    [USER_ID],
  )
  assert.throws(
    () => enabled.assertNativeCommandChangeAllowed(OTHER_GUILD_ID),
    /configured read scope/,
  )
  assert.throws(
    () => enabled.assertNativeInteractionAllowed(GUILD_ID, OTHER_CHANNEL_ID, USER_ID),
    /outside the native Interaction scope/,
  )
  assert.throws(
    () => enabled.assertNativeInteractionAllowed(GUILD_ID, CHANNEL_ID, "400000000000000002"),
    /outside the native Interaction scope/,
  )
  assert.throws(
    () => enabled.assertNativeInteractionTargetAllowed(GUILD_ID, OTHER_CHANNEL_ID),
    /outside the native Interaction scope/,
  )
  assert.deepEqual(enabled.describe().nativeInteractionGuildIds, [GUILD_ID])
  assert.deepEqual(enabled.describe().nativeInteractionChannelIds, [CHANNEL_ID])
  assert.deepEqual(enabled.describe().nativeInteractionUserIds, [USER_ID])
  assert.equal(enabled.describe().nativeCommandChangesEnabled, true)
  assert.equal(enabled.describe().nativeInteractionsEnabled, true)

  for (const environment of [
    {
      capabilities: {
        nativeCommandChanges: true,
      },
      identity: {
        applicationId: "300000000000000001",
        botId: "300000000000000002",
      },
    },
    {
      capabilities: {
        nativeInteractions: true,
      },
      identity: {
        applicationId: "300000000000000001",
        botId: "300000000000000002",
      },
      scopes: {
        nativeInteractionGuildIds: [GUILD_ID],
      },
    },
    {
      runtime: {
        nativeCommandName: "Not Valid",
      },
    },
    {
      limits: {
        nativeInteractionTtlSeconds: 29,
      },
    },
    {
      limits: {
        nativeInteractionTtlSeconds: 841,
      },
    },
    {
      limits: {
        nativeInteractionMaxPending: 101,
      },
    },
  ]) {
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        ...environment,
      }, { homeDirectory: "/test/home" }),
      ConfigurationError,
    )
  }

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        nativeInteractionChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
})

test("configuration rejects deletion channels outside a read channel allowlist", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        deleteChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    ConfigurationError,
  )
})

test("configuration and policy isolate webhook audit and administration authority", async (context) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-webhook-root-")))
  context.after(() => rm(root, { force: true, recursive: true }))
  await chmod(root, 0o700)
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      webhookAudit: true,
      webhookChanges: true,
      webhookCreation: true,
      webhookDeletions: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      webhookChannelIds: [CHANNEL_ID],
      webhookGuildIds: [GUILD_ID],
    },
    storage: {
      webhookCredentialRoot: root,
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(config)

  assert.equal(config.allowWebhookAudit, true)
  assert.equal(config.allowWebhookChanges, true)
  assert.equal(config.allowWebhookCreation, true)
  assert.equal(config.allowWebhookDeletions, true)
  assert.deepEqual([...config.webhookChannelIds], [CHANNEL_ID])
  assert.deepEqual([...config.webhookGuildIds], [GUILD_ID])
  assert.equal(enabled.assertChannelWebhookAuditable(channel()), GUILD_ID)
  assert.doesNotThrow(() => enabled.assertGuildWebhookAuditable(GUILD_ID))
  assert.equal(enabled.assertChannelWebhookChangeable(channel()), GUILD_ID)
  assert.equal(enabled.assertChannelWebhookCreatable(channel()), GUILD_ID)
  assert.equal(enabled.assertChannelWebhookDeletable(channel()), GUILD_ID)
  assert.deepEqual(
    {
      webhookAuditEnabled: enabled.describe().webhookAuditEnabled,
      webhookChannelIds: enabled.describe().webhookChannelIds,
      webhookGuildIds: enabled.describe().webhookGuildIds,
      webhookChangesEnabled: enabled.describe().webhookChangesEnabled,
      webhookCreationEnabled: enabled.describe().webhookCreationEnabled,
      webhookDeletionsEnabled: enabled.describe().webhookDeletionsEnabled,
    },
    {
      webhookAuditEnabled: true,
      webhookChannelIds: [CHANNEL_ID],
      webhookGuildIds: [GUILD_ID],
      webhookChangesEnabled: true,
      webhookCreationEnabled: true,
      webhookDeletionsEnabled: true,
    },
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      webhookChannelIds: [CHANNEL_ID],
      webhookGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertChannelWebhookAuditable(channel()),
    /webhook audit is disabled/,
  )
  assert.throws(
    () => disabled.assertGuildWebhookAuditable(GUILD_ID),
    /webhook audit is disabled/,
  )

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      webhookAudit: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertChannelWebhookAuditable(channel()),
    /requires an explicit channel allowlist/,
  )

  const deletionDisabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      webhookAudit: true,
    },
    scopes: {
      webhookChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => deletionDisabled.assertChannelWebhookDeletable(channel()),
    /webhook deletion is disabled/,
  )
  assert.throws(
    () => deletionDisabled.assertChannelWebhookChangeable(channel()),
    /webhook changes are disabled/,
  )
  assert.throws(
    () => deletionDisabled.assertChannelWebhookCreatable(channel()),
    /webhook creation is disabled/,
  )
  assert.throws(
    () => enabled.assertChannelWebhookAuditable(channel({ id: OTHER_CHANNEL_ID })),
    /outside the webhook scope/,
  )
  assert.throws(
    () => enabled.assertGuildWebhookAuditable(OTHER_GUILD_ID),
    /configured read scope|guild webhook scope/,
  )
  assert.throws(
    () => enabled.assertChannelWebhookAuditable(channel({
      type: DISCORD_CHANNEL_TYPES.publicThread,
    })),
    /does not support webhook inventory/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        webhookDeletions: true,
      },
      scopes: {
        webhookChannelIds: [CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.webhookAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        webhookAudit: true,
        webhookCreation: true,
      },
      readScope: {
        channelIds: [CHANNEL_ID],
        guildIds: [GUILD_ID],
      },
      scopes: {
        webhookChannelIds: [CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /require \$\.storage\.webhookCredentialRoot/,
  )
  for (const capability of [
    "webhookChanges",
    "webhookCreation",
  ]) {
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        capabilities: {
          [capability]: true,
        },
        scopes: {
          webhookChannelIds: [CHANNEL_ID],
        },
      }, { homeDirectory: "/test/home" }),
      /requires \$\.capabilities\.webhookAudit/,
    )
  }
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        webhookChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.webhookChannelIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        webhookGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.webhookGuildIds must be a subset/,
  )

  const guildOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      webhookAudit: true,
      webhookChanges: true,
      webhookCreation: true,
      webhookDeletions: true,
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
    scopes: {
      webhookGuildIds: [GUILD_ID],
    },
    storage: {
      webhookCredentialRoot: root,
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => guildOnly.assertGuildWebhookAuditable(GUILD_ID))
  assert.throws(
    () => guildOnly.assertChannelWebhookAuditable(channel()),
    /explicit channel allowlist/,
  )
  assert.throws(
    () => guildOnly.assertChannelWebhookChangeable(channel()),
    /explicit channel allowlist/,
  )
  assert.equal(guildOnly.describe().webhookAuditEnabled, true)
  assert.equal(guildOnly.describe().webhookChangesEnabled, false)
  assert.equal(guildOnly.describe().webhookCreationEnabled, false)
  assert.equal(guildOnly.describe().webhookDeletionsEnabled, false)

  const channelOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      webhookAudit: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      webhookChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.equal(channelOnly.assertChannelWebhookAuditable(channel()), GUILD_ID)
  assert.throws(
    () => channelOnly.assertGuildWebhookAuditable(GUILD_ID),
    /explicit guild allowlist/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        webhookAudit: "sometimes" as never,
      },
    }, { homeDirectory: "/test/home" }),
    /expected boolean/,
  )
})

test("configuration and policy isolate credential-safe webhook messages", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-webhook-messages-")))
  await chmod(root, 0o700)
  try {
    const config = loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        webhookMessageAudit: true,
        webhookMessageChanges: true,
        webhookMessageDeletions: true,
        webhookMessageDelivery: true,
      },
      readScope: {
        channelIds: [CHANNEL_ID],
        guildIds: [GUILD_ID],
      },
      scopes: {
        webhookMessageChannelIds: [CHANNEL_ID],
      },
      storage: {
        webhookCredentialRoot: root,
      },
    }, { homeDirectory: "/test/home" })
    const enabled = new ScopePolicy(config)

    assert.equal(config.webhookCredentialRoot, root)
    assert.deepEqual([...config.webhookMessageChannelIds], [CHANNEL_ID])
    assert.equal(enabled.assertChannelWebhookMessageAuditable(channel()), GUILD_ID)
    assert.equal(enabled.assertChannelWebhookMessageChangeable(channel()), GUILD_ID)
    assert.equal(enabled.assertChannelWebhookMessageDeletable(channel()), GUILD_ID)
    assert.equal(enabled.assertChannelWebhookMessageDeliverable(channel()), GUILD_ID)
    assert.deepEqual(
      {
        audit: enabled.describe().webhookMessageAuditEnabled,
        changes: enabled.describe().webhookMessageChangesEnabled,
        channels: enabled.describe().webhookMessageChannelIds,
        deletions: enabled.describe().webhookMessageDeletionsEnabled,
        delivery: enabled.describe().webhookMessageDeliveryEnabled,
      },
      {
        audit: true,
        changes: true,
        channels: [CHANNEL_ID],
        deletions: true,
        delivery: true,
      },
    )
    assert.throws(
      () => enabled.assertChannelWebhookMessageDeliverable(channel({
        type: DISCORD_CHANNEL_TYPES.forum,
      })),
      /does not support webhook message delivery/,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        capabilities: {
          webhookMessageDelivery: true,
        },
        readScope: {
          channelIds: [CHANNEL_ID],
          guildIds: [GUILD_ID],
        },
        scopes: {
          webhookMessageChannelIds: [CHANNEL_ID],
        },
      }, { homeDirectory: "/test/home" }),
      /require \$\.storage\.webhookCredentialRoot/,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        capabilities: {
          webhookMessageChanges: true,
        },
        readScope: {
          channelIds: [CHANNEL_ID],
          guildIds: [GUILD_ID],
        },
        scopes: {
          webhookMessageChannelIds: [CHANNEL_ID],
        },
        storage: {
          webhookCredentialRoot: root,
        },
      }, { homeDirectory: "/test/home" }),
      /require \$\.capabilities\.webhookMessageAudit/,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        readScope: {
          channelIds: [CHANNEL_ID],
          guildIds: [GUILD_ID],
        },
        scopes: {
          webhookMessageChannelIds: [OTHER_CHANNEL_ID],
        },
      }, { homeDirectory: "/test/home" }),
      /webhookMessageChannelIds must be a subset/,
    )
    const loadConfiguredRoot = () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        webhookMessageDelivery: true,
      },
      readScope: {
        channelIds: [CHANNEL_ID],
        guildIds: [GUILD_ID],
      },
      scopes: {
        webhookMessageChannelIds: [CHANNEL_ID],
      },
      storage: {
        webhookCredentialRoot: root,
      },
    }, { homeDirectory: "/test/home" })
    await chmod(root, 0o750)
    assert.throws(
      loadConfiguredRoot,
      /canonical 0700 directories/,
    )
    await chmod(root, 0o600)
    assert.throws(
      loadConfiguredRoot,
      /canonical 0700 directories/,
    )
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

test("configuration and policy isolate integration audit and exact-ID deletion", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      integrationAudit: true,
      integrationDeletions: true,
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
    scopes: {
      integrationGuildIds: [GUILD_ID],
      integrationIds: [INTEGRATION_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(config)

  assert.equal(config.allowIntegrationAudit, true)
  assert.equal(config.allowIntegrationDeletions, true)
  assert.deepEqual([...config.integrationGuildIds], [GUILD_ID])
  assert.deepEqual([...config.integrationIds], [INTEGRATION_ID])
  enabled.assertGuildIntegrationAuditable(GUILD_ID)
  enabled.assertGuildIntegrationDeletable(GUILD_ID, INTEGRATION_ID)
  assert.deepEqual(
    {
      integrationAuditEnabled: enabled.describe().integrationAuditEnabled,
      integrationDeletionsEnabled: enabled.describe().integrationDeletionsEnabled,
      integrationGuildIds: enabled.describe().integrationGuildIds,
      integrationIds: enabled.describe().integrationIds,
    },
    {
      integrationAuditEnabled: true,
      integrationDeletionsEnabled: true,
      integrationGuildIds: [GUILD_ID],
      integrationIds: [INTEGRATION_ID],
    },
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      integrationGuildIds: [GUILD_ID],
      integrationIds: [INTEGRATION_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildIntegrationAuditable(GUILD_ID),
    /integration audit is disabled/,
  )

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      integrationAudit: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertGuildIntegrationAuditable(GUILD_ID),
    /requires an explicit guild allowlist/,
  )

  const deletionDisabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      integrationAudit: true,
    },
    scopes: {
      integrationGuildIds: [GUILD_ID],
      integrationIds: [INTEGRATION_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => deletionDisabled.assertGuildIntegrationDeletable(GUILD_ID, INTEGRATION_ID),
    /integration deletion is disabled/,
  )
  assert.throws(
    () => enabled.assertGuildIntegrationAuditable(OTHER_GUILD_ID),
    /outside the configured read scope/,
  )
  assert.throws(
    () => enabled.assertGuildIntegrationDeletable(GUILD_ID, OTHER_INTEGRATION_ID),
    /outside the integration deletion scope/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        integrationDeletions: true,
      },
      scopes: {
        integrationGuildIds: [GUILD_ID],
        integrationIds: [INTEGRATION_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.integrationAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        integrationGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.integrationGuildIds must be a subset/,
  )
})

test("configuration and policy isolate reviewed guild departure", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: { guildDepartures: true },
    readScope: { guildIds: [GUILD_ID] },
    scopes: { guildDepartureGuildIds: [GUILD_ID] },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(config)

  assert.equal(config.allowGuildDepartures, true)
  assert.deepEqual([...config.guildDepartureGuildIds], [GUILD_ID])
  enabled.assertGuildDepartureAllowed(GUILD_ID)
  assert.deepEqual(
    {
      guildDepartureGuildIds: enabled.describe().guildDepartureGuildIds,
      guildDeparturesEnabled: enabled.describe().guildDeparturesEnabled,
    },
    {
      guildDepartureGuildIds: [GUILD_ID],
      guildDeparturesEnabled: true,
    },
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    readScope: { guildIds: [GUILD_ID] },
    scopes: { guildDepartureGuildIds: [GUILD_ID] },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildDepartureAllowed(GUILD_ID),
    /guild departure is disabled/,
  )
  assert.throws(
    () => enabled.assertGuildDepartureAllowed(OTHER_GUILD_ID),
    /outside the configured read scope/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { guildDepartures: true },
    }, { homeDirectory: "/test/home" }),
    /requires .*guildDepartureGuildIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: { guildIds: [GUILD_ID] },
      scopes: { guildDepartureGuildIds: [OTHER_GUILD_ID] },
    }, { homeDirectory: "/test/home" }),
    /guildDepartureGuildIds.*subset/,
  )
})

test("configuration and policy require an exact administration guild and protect exact users", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        adminGuildIds: ["999999999999999999"],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      adminGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertMemberAdministrationAllowed(GUILD_ID, USER_ID),
    /administration is disabled/,
  )

  const policy = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      administration: true,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      adminGuildIds: [GUILD_ID],
      protectedUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => policy.assertMemberAdministrationAllowed(GUILD_ID, USER_ID),
    /protected from administration/,
  )
  policy.assertMemberAdministrationAllowed(GUILD_ID, "400000000000000002")
  assert.throws(
    () => policy.assertMemberAdministrationAllowed(
      OTHER_GUILD_ID,
      "400000000000000002",
    ),
    /outside the administration scope/,
  )
  assert.deepEqual(policy.describe(), {
    administrationEnabled: true,
    administrationGuildIds: [GUILD_ID],
    applicationCommandChangesEnabled: false,
    applicationCommandGuildIds: [],
    globalApplicationCommandChangesEnabled: false,
    applicationTagAuditEnabled: false,
    applicationTagChangesEnabled: false,
    applicationEmojiAuditEnabled: false,
    applicationEmojiChangesEnabled: false,
    applicationEmojiCreationEnabled: false,
    applicationEmojiRootCount: 0,
    applicationConsumableEntitlementSkuIds: [],
    applicationConsumableEntitlementUserIds: [],
    applicationEntitlementConsumptionEnabled: false,
    applicationIntentChangesEnabled: false,
    guildMediaChangesEnabled: false,
    guildMediaGuildIds: [],
    guildMediaRootCount: 0,
    guildBotProfileAuditEnabled: false,
    guildBotProfileChangesEnabled: false,
    guildBotProfileGuildIds: [],
    guildBotProfileRootCount: 0,
    botProfileAuditEnabled: false,
    botProfileChangesEnabled: false,
    botProfileImageReplacementEnabled: false,
    botProfileRootCount: 0,
    applicationEntitlementGuildIds: [],
    applicationEntitlementUserIds: [],
    applicationMonetizationAuditEnabled: false,
    applicationMonetizationSkuIds: [],
    applicationSubscriptionUserIds: [],
    applicationTestEntitlementChangesEnabled: false,
    applicationTestEntitlementGuildIds: [],
    applicationTestEntitlementSkuIds: [],
    applicationTestEntitlementUserIds: [],
    applicationRoleConnectionMetadataChangesEnabled: false,
    announcementCrosspostChannelIds: [],
    announcementCrosspostsEnabled: false,
    announcementSubscriptionAuditEnabled: false,
    announcementSubscriptionChangesEnabled: false,
    announcementSubscriptionSourceChannelIds: [],
    announcementSubscriptionTargetChannelIds: [],
    allowedChannelIds: [],
    allowedGuildIds: [GUILD_ID, OTHER_GUILD_ID],
    attachmentChannelIds: [],
    attachmentMaxBytes: 10 * 1_024 * 1_024,
    attachmentRootCount: 0,
    attachmentsEnabled: false,
    messageAttachmentEditChannelIds: [],
    messageAttachmentEditingEnabled: false,
    automodAlertChannelIds: [],
    automodAuditEnabled: false,
    automodChangesEnabled: false,
    automodGuildIds: [],
    banAuditEnabled: false,
    banAuditGuildIds: [],
    bulkBanAuditEnabled: false,
    bulkBanGuildIds: [],
    bulkBansEnabled: false,
    bulkMemberRoleChangesEnabled: false,
    bulkMemberRoleGuildIds: [],
    bulkMemberRoleCount: 0,
    channelCloneAuditEnabled: false,
    channelCloneGuildIds: [],
    channelCloneSourceIds: [],
    channelCloningEnabled: false,
    channelCreationEnabled: false,
    channelCreationGuildIds: [],
    channelInitialOverwritesEnabled: false,
    channelInitialOverwriteRoleIds: [],
    channelInitialOverwriteUserIds: [],
    channelDeletionAuditEnabled: false,
    channelDeletionIds: [],
    channelDeletionsEnabled: false,
    channelMetadataChangesEnabled: false,
    channelMetadataIds: [],
    channelOrderingAuditEnabled: false,
    channelOrderingChangesEnabled: false,
    channelOrderingGuildIds: [],
    componentLinkOrigins: [],
    deleteChannelIds: [],
    deletionsEnabled: false,
    directMessageAttachmentsEnabled: false,
    directMessageAuditEnabled: false,
    directMessageDeletionEnabled: false,
    directMessageDeliveryEnabled: false,
    directMessageEditingEnabled: false,
    directMessageUserIds: [],
    embedMessageOrigins: [],
    componentMediaOrigins: [],
    richEmbedMessagesReady: false,
    embedMessageChannelIds: [],
    embedMessagesEnabled: false,
    forumPostChannelIds: [],
    forumPostsEnabled: false,
    forumTagAuditEnabled: false,
    forumTagChangesEnabled: false,
    forumTagChannelIds: [],
    gatewayEnabled: false,
    gatewayEventBufferSize: 100,
    guildScaffoldGuildIds: [],
    guildScaffoldsEnabled: false,
    guildSecurityAuditEnabled: false,
    guildSecurityGuildIds: [],
    publicTemplateAuditEnabled: false,
    publicTemplateSourceCount: 0,
    guildTemplateAuditEnabled: false,
    guildTemplateChangesEnabled: false,
    guildTemplateGuildIds: [],
    integrationAuditEnabled: false,
    integrationDeletionsEnabled: false,
    integrationGuildIds: [],
    integrationIds: [],
    guildExpressionAuditEnabled: false,
    guildExpressionChangesEnabled: false,
    guildExpressionCreationEnabled: false,
    guildExpressionGuildIds: [],
    guildExpressionRootCount: 0,
    guildIncidentAuditEnabled: false,
    guildIncidentChangesEnabled: false,
    guildIncidentGuildIds: [],
    guildProfileAuditEnabled: false,
    guildProfileChangesEnabled: false,
    guildProfileGuildIds: [],
    guildPruneAuditEnabled: false,
    guildPruneGuildIds: [],
    guildPruneIncludeRoleIds: [],
    guildPruneMaxMembers: 25,
    guildPrunesEnabled: false,
    guildCommunityAuditEnabled: false,
    guildCommunityChangesEnabled: false,
    guildCommunityGuildIds: [],
    guildFeatureAuditEnabled: false,
    guildFeatureChangesEnabled: false,
    guildFeatureGuildIds: [],
    guildDepartureGuildIds: [],
    guildDeparturesEnabled: false,
    guildSettingsAuditEnabled: false,
    guildSettingsChangesEnabled: false,
    guildSettingsGuildIds: [],
    scheduledEventAuditEnabled: false,
    scheduledEventChangesEnabled: false,
    scheduledEventCoverChangesEnabled: false,
    scheduledEventGuildIds: [],
    scheduledEventRootCount: 0,
    scheduledEventUserAuditEnabled: false,
    widgetImageUrlsEnabled: false,
    widgetImageGuildIds: [],
    stickerCatalogAuditEnabled: false,
    soundboardAuditEnabled: false,
    soundboardChangesEnabled: false,
    soundboardCreationEnabled: false,
    soundboardGuildIds: [],
    soundboardPlaybackChannelIds: [],
    soundboardPlaybackEnabled: false,
    soundboardPlaybackSourceGuildIds: [],
    soundboardRootCount: 0,
    stageChannelIds: [],
    stageEventIds: [],
    stageEventAssociationsEnabled: false,
    stageInstanceAuditEnabled: false,
    stageInstanceChangesEnabled: false,
    stageStartNotificationsEnabled: false,
    interactionChannelIds: [],
    interactionMaxWritesPerMinute: 10,
    interactionMinWriteIntervalMs: 500,
    interactionsEnabled: false,
    inviteAuditEnabled: false,
    inviteTargetAuditEnabled: false,
    inviteTargetChangesEnabled: false,
    inviteTargetChangeGuildIds: [],
    inviteTargetChangeChannelIds: [],
    inviteTargetUserIds: [],
    inviteTargetGuildIds: [],
    inviteCapabilityRootCount: 0,
    inviteCreationChannelIds: [],
    reusableInviteCreationEnabled: false,
    reusableInviteChannelIds: [],
    inviteCreationEnabled: false,
    eventInviteCreationEnabled: false,
    streamInviteCreationEnabled: false,
    embeddedAppInviteCreationEnabled: false,
    inviteTargetApplicationIds: [],
    inviteStreamUserIds: [],
    eventInviteGuildIds: [],
    eventInviteIds: [],
    inviteDeletionsEnabled: false,
    inviteGuildIds: [],
    inviteRoleAssignmentEnabled: false,
    inviteRoleIds: [],
    onboardingAuditEnabled: false,
    onboardingChangesEnabled: false,
    onboardingGuildIds: [],
    welcomeScreenAuditEnabled: false,
    welcomeScreenChangesEnabled: false,
    welcomeScreenGuildIds: [],
    widgetPublicExposureEnabled: false,
    widgetSettingsAuditEnabled: false,
    widgetSettingsChangesEnabled: false,
    widgetSettingsGuildIds: [],
    memberDirectoryEnabled: false,
    memberDirectoryGuildIds: [],
    nicknameChangesEnabled: false,
    nicknameGuildIds: [],
    otherMemberNicknameChangesEnabled: false,
    memberRoleChangesEnabled: false,
    memberRoleGuildIds: [],
    memberRoleCount: 0,
    memberVerificationChangesEnabled: false,
    memberVerificationGuildIds: [],
    stageSelfAuditEnabled: false,
    stageSelfChangesEnabled: false,
    stageParticipantAuditEnabled: false,
    stageParticipantChangesEnabled: false,
    memberVoiceAuditEnabled: false,
    memberVoiceChangesEnabled: false,
    memberVoiceChannelIds: [],
    memberVoiceGuildIds: [],
    crossGuildMessageForwardingEnabled: false,
    messageForwardingEnabled: false,
    messageForwardSourceChannelIds: [],
    messageForwardTargetChannelIds: [],
    nativeCommandChangesEnabled: false,
    nativeCommandName: "guildcontrol",
    nativeInteractionChannelIds: [],
    nativeInteractionGuildIds: [],
    nativeInteractionMaxPending: 25,
    nativeInteractionsEnabled: false,
    nativeInteractionTtlSeconds: 600,
    nativeInteractionUserIds: [],
    mentionUserCount: 0,
    userMentionMode: "disabled",
    mcpToolsets: [...MCP_TOOLSET_NAMES],
    mcpToolSurface: "full",
    mcpReadResponseMaxBytes: 1_048_576,
    permissionOverwriteChannelIds: [],
    permissionOverwritesEnabled: false,
    threadDiscoveryEnabled: false,
    threadIndexedSearchEnabled: false,
    threadDiscoveryGuildIds: [],
    threadDiscoveryChannelIds: [],
    channelTypeConversionsEnabled: false,
    channelTypeConversionGuildIds: [],
    channelTypeConversionChannelIds: [],
    guildChangeSetsEnabled: false,
    channelMoveSyncChangesEnabled: false,
    channelMoveSyncCategoryIds: [],
    permissionSyncChannelIds: [],
    permissionSyncsEnabled: false,
    protectedUserCount: 1,
    pinChannelIds: [],
    pinManagementEnabled: false,
    pollAuditEnabled: false,
    pollChannelIds: [],
    pollCreationEnabled: false,
    pollEndingEnabled: false,
    pollVoterAuditEnabled: false,
    reactionChannelIds: [],
    reactionModerationEnabled: false,
    reactionUserAuditEnabled: false,
    readChannelScope: "all-visible",
    readGuildScope: "allowlist",
    roleCreationEnabled: false,
    roleCreationGuildIds: [],
    everyonePermissionsEnabled: false,
    everyonePermissionGuildIds: [],
    roleConfigurationEnabled: false,
    roleConfigurationIds: [],
    roleDeletionAuditEnabled: false,
    roleDeletionIds: [],
    roleDeletionsEnabled: false,
    roleOrderingAuditEnabled: false,
    roleOrderingChangesEnabled: false,
    roleOrderingGuildIds: [],
    threadCreationEnabled: false,
    threadAuditEnabled: false,
    threadChangesEnabled: false,
    threadRetirementEnabled: false,
    threadRetirementIds: [],
    voiceDirectoryEnabled: false,
    voiceDirectoryGuildIds: [],
    voiceDirectoryChannelIds: [],
    threadMemberDirectoryEnabled: false,
    threadMemberDirectoryIds: [],
    roleNotificationsEnabled: false,
    broadcastNotificationsEnabled: false,
    roleNotificationGuildIds: [],
    roleNotificationChannelIds: [],
    roleNotificationRoleIds: [],
    broadcastNotificationGuildIds: [],
    broadcastNotificationChannelIds: [],
    threadGuildIds: [],
    threadIds: [],
    threadMemberUserIds: [],
    threadMessageWriteMode: "exact",
    threadParentIds: [],
    threadReadMode: "inherit",
    webhookAvatarsEnabled: false,
    webhookAvatarRootCount: 0,
    webhookAuditEnabled: false,
    webhookChannelIds: [],
    webhookGuildIds: [],
    webhookChangesEnabled: false,
    webhookCreationEnabled: false,
    webhookDeletionsEnabled: false,
    webhookThreadAuditEnabled: false,
    webhookThreadPublicationsEnabled: false,
    webhookThreadEditsEnabled: false,
    webhookThreadDeletionsEnabled: false,
    webhookThreadGuildIds: [],
    webhookThreadParentChannelIds: [],
    webhookThreadWebhookIds: [],
    webhookThreadIds: [],
    webhookPublicationThreadIds: [],
    webhookPostParentChannelIds: [],
    webhookThreadEditIds: [],
    webhookThreadDeleteIds: [],
    webhookMessageAuditEnabled: false,
    webhookMessageChannelIds: [],
    webhookMessageChangesEnabled: false,
    webhookMessageDeletionsEnabled: false,
    webhookMessageDeliveryEnabled: false,
  })
})

test("configuration and policy require an opt-in exact member-directory guild scope", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      memberDirectory: true,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      memberDirectoryGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(policy.describe().memberDirectoryEnabled, true)
  assert.deepEqual(policy.describe().memberDirectoryGuildIds, [GUILD_ID])
  assert.doesNotThrow(() => policy.assertMemberDirectoryAllowed(GUILD_ID))
  assert.throws(
    () => policy.assertMemberDirectoryAllowed(OTHER_GUILD_ID),
    /outside the member-directory scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertMemberDirectoryAllowed(GUILD_ID),
    /member directory is disabled/,
  )

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      memberDirectory: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertMemberDirectoryAllowed(GUILD_ID),
    /requires an explicit guild allowlist/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        memberDirectoryGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.memberDirectoryGuildIds must be a subset/,
  )
})

test("configuration and policy require an opt-in exact ban-audit guild scope", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      banAudit: true,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      banAuditGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(policy.describe().banAuditEnabled, true)
  assert.deepEqual(policy.describe().banAuditGuildIds, [GUILD_ID])
  assert.doesNotThrow(() => policy.assertBanAuditAllowed(GUILD_ID))
  assert.throws(
    () => policy.assertBanAuditAllowed(OTHER_GUILD_ID),
    /outside the ban-audit scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertBanAuditAllowed(GUILD_ID),
    /ban audit is disabled/,
  )

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      banAudit: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertBanAuditAllowed(GUILD_ID),
    /requires an explicit guild allowlist/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        banAuditGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.banAuditGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        banAudit: "sometimes" as never,
      },
    }, { homeDirectory: "/test/home" }),
    /expected boolean/,
  )
})

test("configuration and policy isolate reviewed bulk guild bans", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      bulkBanAudit: true,
      bulkBans: true,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      bulkBanGuildIds: [GUILD_ID],
      protectedUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowBulkBanAudit, true)
  assert.equal(config.allowBulkBans, true)
  assert.deepEqual([...config.bulkBanGuildIds], [GUILD_ID])
  assert.equal(policy.describe().bulkBanAuditEnabled, true)
  assert.equal(policy.describe().bulkBansEnabled, true)
  assert.deepEqual(policy.describe().bulkBanGuildIds, [GUILD_ID])
  assert.doesNotThrow(() => policy.assertBulkBanAuditAllowed(GUILD_ID))
  assert.doesNotThrow(() => policy.assertBulkBanExecutionAllowed(GUILD_ID))
  assert.throws(
    () => policy.assertBulkBanAuditAllowed(OTHER_GUILD_ID),
    /outside the bulk-ban scope/,
  )
  assert.throws(
    () => policy.assertUserNotProtected(USER_ID),
    /protected from administration/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      bulkBanAudit: true,
    },
    scopes: {
      bulkBanGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertBulkBanAuditAllowed(GUILD_ID))
  assert.throws(
    () => auditOnly.assertBulkBanExecutionAllowed(GUILD_ID),
    /bulk bans are disabled/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        bulkBans: true,
      },
      scopes: {
        bulkBanGuildIds: [GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.capabilities\.bulkBans requires \$\.capabilities\.bulkBanAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        bulkBanAudit: true,
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.capabilities\.bulkBanAudit requires \$\.scopes\.bulkBanGuildIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        bulkBanGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.bulkBanGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        bulkBanAudit: "sometimes" as never,
      },
    }, { homeDirectory: "/test/home" }),
    /expected boolean/,
  )
})

test("configuration and policy isolate bounded reviewed guild prunes", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildPruneAudit: true,
      guildPrunes: true,
    },
    limits: {
      guildPruneMaxMembers: 12,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      guildPruneGuildIds: [GUILD_ID],
      guildPruneIncludeRoleIds: [ROLE_ID],
      protectedUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowGuildPruneAudit, true)
  assert.equal(config.allowGuildPrunes, true)
  assert.deepEqual([...config.guildPruneGuildIds], [GUILD_ID])
  assert.deepEqual([...config.guildPruneIncludeRoleIds], [ROLE_ID])
  assert.equal(config.guildPruneMaxMembers, 12)
  assert.equal(policy.describe().guildPruneAuditEnabled, true)
  assert.equal(policy.describe().guildPrunesEnabled, true)
  assert.deepEqual(policy.describe().guildPruneGuildIds, [GUILD_ID])
  assert.deepEqual(policy.describe().guildPruneIncludeRoleIds, [ROLE_ID])
  assert.equal(policy.describe().guildPruneMaxMembers, 12)
  assert.doesNotThrow(() => policy.assertGuildPruneAuditAllowed(GUILD_ID, [ROLE_ID]))
  assert.doesNotThrow(() => policy.assertGuildPruneExecutionAllowed(GUILD_ID, [ROLE_ID]))
  assert.throws(
    () => policy.assertGuildPruneAuditAllowed(OTHER_GUILD_ID, [ROLE_ID]),
    /outside the guild prune scope/,
  )
  assert.throws(
    () => policy.assertGuildPruneAuditAllowed(GUILD_ID, [OTHER_ROLE_ID]),
    /outside the guild prune include-role scope/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildPruneAudit: true,
    },
    scopes: {
      guildPruneGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertGuildPruneAuditAllowed(GUILD_ID, []))
  assert.throws(
    () => auditOnly.assertGuildPruneExecutionAllowed(GUILD_ID, []),
    /guild prunes are disabled/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildPrunes: true,
      },
      scopes: {
        guildPruneGuildIds: [GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.capabilities\.guildPrunes requires \$\.capabilities\.guildPruneAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildPruneAudit: true,
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.capabilities\.guildPruneAudit requires \$\.scopes\.guildPruneGuildIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        guildPruneGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.guildPruneGuildIds must be a subset/,
  )
  for (const guildPruneMaxMembers of [0, 251]) {
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        limits: { guildPruneMaxMembers },
      }, { homeDirectory: "/test/home" }),
      /\$\.limits\.guildPruneMaxMembers/,
    )
  }
  const excessiveRoleIds = Array.from(
    { length: CONNECTOR_LIMITS.guildPruneRoleAllowlist + 1 },
    (_, index) => (300_000_000_000_001_000n + BigInt(index)).toString(),
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        guildPruneIncludeRoleIds: excessiveRoleIds,
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.guildPruneIncludeRoleIds/,
  )
})

test("configuration and policy isolate capability-safe invite audit and revocation", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      inviteAudit: true,
      inviteDeletions: true,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      inviteGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowInviteAudit, true)
  assert.equal(config.allowInviteDeletions, true)
  assert.deepEqual([...config.inviteGuildIds], [GUILD_ID])
  assert.equal(policy.describe().inviteAuditEnabled, true)
  assert.equal(policy.describe().inviteDeletionsEnabled, true)
  assert.deepEqual(policy.describe().inviteGuildIds, [GUILD_ID])
  assert.doesNotThrow(() => policy.assertGuildInviteAuditable(GUILD_ID))
  assert.doesNotThrow(() => policy.assertGuildInviteDeletable(GUILD_ID))
  assert.throws(
    () => policy.assertGuildInviteAuditable(OTHER_GUILD_ID),
    /outside the invite-audit scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildInviteAuditable(GUILD_ID),
    /invite audit is disabled/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      inviteAudit: true,
    },
    scopes: {
      inviteGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertGuildInviteAuditable(GUILD_ID))
  assert.throws(
    () => auditOnly.assertGuildInviteDeletable(GUILD_ID),
    /invite deletion is disabled/,
  )

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      inviteAudit: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertGuildInviteAuditable(GUILD_ID),
    /requires an explicit guild allowlist/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        inviteGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.inviteGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        inviteDeletions: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.inviteAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        inviteAudit: "sometimes" as never,
      },
    }, { homeDirectory: "/test/home" }),
    /expected boolean/,
  )
})

test("configuration and policy isolate finite private-file invite creation", async (context) => {
  const capabilityRoot = await realpath(
    await mkdtemp(join(tmpdir(), "guildcontrol-invite-policy-")),
  )
  context.after(() => rm(capabilityRoot, { recursive: true, force: true }))
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      inviteCreation: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      inviteCreationChannelIds: [CHANNEL_ID],
    },
    storage: {
      inviteCapabilityRoots: [capabilityRoot],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowInviteCreation, true)
  assert.deepEqual([...config.inviteCreationChannelIds], [CHANNEL_ID])
  assert.deepEqual(config.inviteCapabilityRoots, [capabilityRoot])
  assert.equal(policy.describe().inviteCreationEnabled, true)
  assert.deepEqual(policy.describe().inviteCreationChannelIds, [CHANNEL_ID])
  assert.equal(policy.describe().inviteCapabilityRootCount, 1)
  assert.doesNotThrow(() => policy.assertGuildInviteCreatable(GUILD_ID, CHANNEL_ID))
  assert.throws(
    () => policy.assertGuildInviteCreatable(GUILD_ID, OTHER_CHANNEL_ID),
    /outside the invite-creation scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildInviteCreatable(GUILD_ID, CHANNEL_ID),
    /invite creation is disabled/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { inviteCreation: true },
      storage: { inviteCapabilityRoots: [capabilityRoot] },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.scopes\.inviteCreationChannelIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { inviteCreation: true },
      scopes: { inviteCreationChannelIds: [CHANNEL_ID] },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.storage\.inviteCapabilityRoots/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: { channelIds: [CHANNEL_ID] },
      scopes: { inviteCreationChannelIds: [OTHER_CHANNEL_ID] },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.inviteCreationChannelIds must be a subset/,
  )
  await chmod(capabilityRoot, 0o777)
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { inviteCreation: true },
      scopes: { inviteCreationChannelIds: [CHANNEL_ID] },
      storage: { inviteCapabilityRoots: [capabilityRoot] },
    }, { homeDirectory: "/test/home" }),
    /not group or world writable/,
  )
  await chmod(capabilityRoot, 0o700)
})

test("configuration and policy separately gate persistent invite role assignment", async (context) => {
  const capabilityRoot = await realpath(
    await mkdtemp(join(tmpdir(), "guildcontrol-invite-role-policy-")),
  )
  context.after(() => rm(capabilityRoot, { recursive: true, force: true }))
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      inviteCreation: true,
      inviteRoleAssignment: true,
    },
    gateway: { enabled: true },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      channelIds: [CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      inviteCreationChannelIds: [CHANNEL_ID],
      inviteRoleIds: [ROLE_ID],
    },
    storage: { inviteCapabilityRoots: [capabilityRoot] },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowInviteRoleAssignment, true)
  assert.deepEqual([...config.inviteRoleIds], [ROLE_ID])
  assert.equal(policy.describe().inviteRoleAssignmentEnabled, true)
  assert.deepEqual(policy.describe().inviteRoleIds, [ROLE_ID])
  assert.doesNotThrow(() => policy.assertInviteRoleAssignmentAllowed([ROLE_ID]))
  assert.throws(
    () => policy.assertInviteRoleAssignmentAllowed(["350000000000000002"]),
    /outside the invite role-assignment scope/,
  )

  for (const [document, expected] of [
    [{
      capabilities: { inviteRoleAssignment: true },
      scopes: { inviteRoleIds: [ROLE_ID] },
    }, /requires \$\.capabilities\.inviteCreation/],
    [{
      capabilities: { inviteCreation: true, inviteRoleAssignment: true },
      scopes: { inviteCreationChannelIds: [CHANNEL_ID] },
      storage: { inviteCapabilityRoots: [capabilityRoot] },
    }, /requires \$\.scopes\.inviteRoleIds/],
    [{
      capabilities: { inviteCreation: true, inviteRoleAssignment: true },
      scopes: {
        inviteCreationChannelIds: [CHANNEL_ID],
        inviteRoleIds: [ROLE_ID],
      },
      storage: { inviteCapabilityRoots: [capabilityRoot] },
    }, /requires \$\.gateway\.enabled/],
  ] as const) {
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        readScope: {
          channelIds: [CHANNEL_ID],
          guildIds: [GUILD_ID],
        },
        ...document,
      }, { homeDirectory: "/test/home" }),
      expected,
    )
  }
})

test("configuration and policy isolate reviewed guild onboarding", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      onboardingAudit: true,
      onboardingChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      onboardingGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowOnboardingAudit, true)
  assert.equal(config.allowOnboardingChanges, true)
  assert.deepEqual([...config.onboardingGuildIds], [GUILD_ID])
  assert.equal(policy.describe().onboardingAuditEnabled, true)
  assert.equal(policy.describe().onboardingChangesEnabled, true)
  assert.deepEqual(policy.describe().onboardingGuildIds, [GUILD_ID])
  assert.doesNotThrow(() => policy.assertGuildOnboardingAuditable(GUILD_ID))
  assert.doesNotThrow(() => policy.assertGuildOnboardingChangeable(GUILD_ID))
  assert.throws(
    () => policy.assertGuildOnboardingAuditable(OTHER_GUILD_ID),
    /outside the onboarding-audit scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildOnboardingAuditable(GUILD_ID),
    /onboarding audit is disabled/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      onboardingAudit: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    scopes: {
      onboardingGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertGuildOnboardingAuditable(GUILD_ID))
  assert.throws(
    () => auditOnly.assertGuildOnboardingChangeable(GUILD_ID),
    /onboarding changes are disabled/,
  )

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      onboardingAudit: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertGuildOnboardingAuditable(GUILD_ID),
    /requires an explicit guild allowlist/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        onboardingGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.onboardingGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        onboardingChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.onboardingAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        onboardingAudit: "sometimes" as never,
      },
    }, { homeDirectory: "/test/home" }),
    /expected boolean/,
  )
})

test("configuration and policy isolate reviewed guild Welcome Screens", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      welcomeScreenAudit: true,
      welcomeScreenChanges: true,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      welcomeScreenGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowWelcomeScreenAudit, true)
  assert.equal(config.allowWelcomeScreenChanges, true)
  assert.deepEqual([...config.welcomeScreenGuildIds], [GUILD_ID])
  assert.equal(policy.describe().welcomeScreenAuditEnabled, true)
  assert.equal(policy.describe().welcomeScreenChangesEnabled, true)
  assert.deepEqual(policy.describe().welcomeScreenGuildIds, [GUILD_ID])
  assert.doesNotThrow(() => policy.assertGuildWelcomeScreenAuditable(GUILD_ID))
  assert.doesNotThrow(() => policy.assertGuildWelcomeScreenChangeable(GUILD_ID))
  assert.throws(
    () => policy.assertGuildWelcomeScreenAuditable(OTHER_GUILD_ID),
    /outside the Welcome Screen audit scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildWelcomeScreenAuditable(GUILD_ID),
    /Welcome Screen audit is disabled/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      welcomeScreenAudit: true,
    },
    scopes: {
      welcomeScreenGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertGuildWelcomeScreenAuditable(GUILD_ID))
  assert.throws(
    () => auditOnly.assertGuildWelcomeScreenChangeable(GUILD_ID),
    /Welcome Screen changes are disabled/,
  )

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      welcomeScreenAudit: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertGuildWelcomeScreenAuditable(GUILD_ID),
    /requires an explicit guild allowlist/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        welcomeScreenGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.welcomeScreenGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        welcomeScreenChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.welcomeScreenAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        welcomeScreenAudit: "sometimes" as never,
      },
    }, { homeDirectory: "/test/home" }),
    /expected boolean/,
  )
})

test("configuration and policy isolate reviewed authenticated widget settings", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      widgetPublicExposure: true,
      widgetSettingsAudit: true,
      widgetSettingsChanges: true,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      widgetSettingsGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowWidgetSettingsAudit, true)
  assert.equal(config.allowWidgetSettingsChanges, true)
  assert.equal(config.allowWidgetPublicExposure, true)
  assert.deepEqual([...config.widgetSettingsGuildIds], [GUILD_ID])
  assert.equal(policy.describe().widgetSettingsAuditEnabled, true)
  assert.equal(policy.describe().widgetSettingsChangesEnabled, true)
  assert.equal(policy.describe().widgetPublicExposureEnabled, true)
  assert.deepEqual(policy.describe().widgetSettingsGuildIds, [GUILD_ID])
  assert.doesNotThrow(() => policy.assertGuildWidgetSettingsAuditable(GUILD_ID))
  assert.doesNotThrow(() => policy.assertGuildWidgetSettingsChangeable(GUILD_ID))
  assert.doesNotThrow(() => policy.assertGuildWidgetPublicExposureChangeable(GUILD_ID))
  assert.throws(
    () => policy.assertGuildWidgetSettingsAuditable(OTHER_GUILD_ID),
    /outside the widget-settings audit scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildWidgetSettingsAuditable(GUILD_ID),
    /widget-settings audit is disabled/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      widgetSettingsAudit: true,
    },
    scopes: {
      widgetSettingsGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertGuildWidgetSettingsAuditable(GUILD_ID))
  assert.throws(
    () => auditOnly.assertGuildWidgetSettingsChangeable(GUILD_ID),
    /widget-settings changes are disabled/,
  )

  const changesOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      widgetSettingsAudit: true,
      widgetSettingsChanges: true,
    },
    scopes: {
      widgetSettingsGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => changesOnly.assertGuildWidgetSettingsChangeable(GUILD_ID))
  assert.throws(
    () => changesOnly.assertGuildWidgetPublicExposureChangeable(GUILD_ID),
    /widget public exposure is disabled/,
  )

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      widgetSettingsAudit: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertGuildWidgetSettingsAuditable(GUILD_ID),
    /requires an explicit guild allowlist/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        widgetSettingsGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.widgetSettingsGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        widgetSettingsChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.widgetSettingsAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        widgetPublicExposure: true,
        widgetSettingsAudit: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.widgetSettingsChanges/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        widgetSettingsAudit: "sometimes" as never,
      },
    }, { homeDirectory: "/test/home" }),
    /expected boolean/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        widgetSettingsGuildIds: Array.from(
          { length: 101 },
          (_, index) => (500_000_000_000_000_000n + BigInt(index)).toString(),
        ),
      },
    }, { homeDirectory: "/test/home" }),
    /at most 100 unique IDs/,
  )
})

test("configuration and policy isolate reviewed guild settings", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildSettingsAudit: true,
      guildSettingsChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      guildSettingsGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowGuildSettingsAudit, true)
  assert.equal(config.allowGuildSettingsChanges, true)
  assert.deepEqual([...config.guildSettingsGuildIds], [GUILD_ID])
  assert.equal(policy.describe().guildSettingsAuditEnabled, true)
  assert.equal(policy.describe().guildSettingsChangesEnabled, true)
  assert.deepEqual(policy.describe().guildSettingsGuildIds, [GUILD_ID])
  assert.doesNotThrow(() => policy.assertGuildSettingsAuditable(GUILD_ID))
  assert.doesNotThrow(() => policy.assertGuildSettingsChangeable(GUILD_ID))
  assert.throws(
    () => policy.assertGuildSettingsAuditable(OTHER_GUILD_ID),
    /outside the guild-settings scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildSettingsAuditable(GUILD_ID),
    /guild-settings audit is disabled/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildSettingsAudit: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    scopes: {
      guildSettingsGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertGuildSettingsAuditable(GUILD_ID))
  assert.throws(
    () => auditOnly.assertGuildSettingsChangeable(GUILD_ID),
    /guild-settings changes are disabled/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildSettingsChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.guildSettingsAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildSettingsAudit: true,
      },
      identity: {
        applicationId: APPLICATION_ID,
        botId: BOT_ID,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.scopes\.guildSettingsGuildIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        guildSettingsGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.guildSettingsGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        guildSettingsGuildIds: Array.from(
          { length: 101 },
          (_, index) => (510_000_000_000_000_000n + BigInt(index)).toString(),
        ),
      },
    }, { homeDirectory: "/test/home" }),
    /at most 100 unique IDs/,
  )
})

test("configuration and policy isolate reviewed guild Community changes", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildCommunityAudit: true,
      guildCommunityChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      guildCommunityGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowGuildCommunityAudit, true)
  assert.equal(config.allowGuildCommunityChanges, true)
  assert.deepEqual([...config.guildCommunityGuildIds], [GUILD_ID])
  assert.equal(policy.describe().guildCommunityAuditEnabled, true)
  assert.equal(policy.describe().guildCommunityChangesEnabled, true)
  assert.deepEqual(policy.describe().guildCommunityGuildIds, [GUILD_ID])
  assert.doesNotThrow(() => policy.assertGuildCommunityAuditable(GUILD_ID))
  assert.doesNotThrow(() => policy.assertGuildCommunityChangeable(GUILD_ID))
  assert.throws(
    () => policy.assertGuildCommunityAuditable(OTHER_GUILD_ID),
    /outside the guild Community scope/u,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildCommunityAuditable(GUILD_ID),
    /guild Community audit is disabled/u,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildCommunityAudit: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    scopes: {
      guildCommunityGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertGuildCommunityAuditable(GUILD_ID))
  assert.throws(
    () => auditOnly.assertGuildCommunityChangeable(GUILD_ID),
    /guild Community changes are disabled/u,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildCommunityChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.guildCommunityAudit/u,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildCommunityAudit: true,
      },
      identity: {
        applicationId: APPLICATION_ID,
        botId: BOT_ID,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.scopes\.guildCommunityGuildIds/u,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        guildCommunityGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.guildCommunityGuildIds must be a subset/u,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        guildCommunityGuildIds: Array.from(
          { length: 101 },
          (_, index) => (515_000_000_000_000_000n + BigInt(index)).toString(),
        ),
      },
    }, { homeDirectory: "/test/home" }),
    /at most 100 unique IDs/u,
  )
})

test("configuration and policy isolate reviewed guild incident actions", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildIncidentAudit: true,
      guildIncidentChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      guildIncidentGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowGuildIncidentAudit, true)
  assert.equal(config.allowGuildIncidentChanges, true)
  assert.deepEqual([...config.guildIncidentGuildIds], [GUILD_ID])
  assert.equal(policy.describe().guildIncidentAuditEnabled, true)
  assert.equal(policy.describe().guildIncidentChangesEnabled, true)
  assert.deepEqual(policy.describe().guildIncidentGuildIds, [GUILD_ID])
  assert.doesNotThrow(() => policy.assertGuildIncidentAuditable(GUILD_ID))
  assert.doesNotThrow(() => policy.assertGuildIncidentChangeable(GUILD_ID))
  assert.throws(
    () => policy.assertGuildIncidentAuditable(OTHER_GUILD_ID),
    /outside the guild incident-action scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildIncidentAuditable(GUILD_ID),
    /guild incident-action audit is disabled/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildIncidentAudit: true,
    },
    scopes: {
      guildIncidentGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertGuildIncidentAuditable(GUILD_ID))
  assert.throws(
    () => auditOnly.assertGuildIncidentChangeable(GUILD_ID),
    /guild incident-action changes are disabled/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildIncidentChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.guildIncidentAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildIncidentAudit: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.scopes\.guildIncidentGuildIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        guildIncidentGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.guildIncidentGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        guildIncidentGuildIds: Array.from(
          { length: 101 },
          (_, index) => (520_000_000_000_000_000n + BigInt(index)).toString(),
        ),
      },
    }, { homeDirectory: "/test/home" }),
    /at most 100 unique IDs/,
  )
})

test("configuration and policy isolate reviewed guild profile text", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildProfileAudit: true,
      guildProfileChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      guildProfileGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(config)

  assert.equal(config.allowGuildProfileAudit, true)
  assert.equal(config.allowGuildProfileChanges, true)
  assert.deepEqual([...config.guildProfileGuildIds], [GUILD_ID])
  assert.equal(enabled.describe().guildProfileAuditEnabled, true)
  assert.equal(enabled.describe().guildProfileChangesEnabled, true)
  assert.deepEqual(enabled.describe().guildProfileGuildIds, [GUILD_ID])
  assert.doesNotThrow(() => enabled.assertGuildProfileAuditable(GUILD_ID))
  assert.doesNotThrow(() => enabled.assertGuildProfileChangeable(GUILD_ID))
  assert.throws(
    () => enabled.assertGuildProfileAuditable(OTHER_GUILD_ID),
    /outside the guild profile scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildProfileAuditable(GUILD_ID),
    /guild profile audit is disabled/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildProfileAudit: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    scopes: {
      guildProfileGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertGuildProfileAuditable(GUILD_ID))
  assert.throws(
    () => auditOnly.assertGuildProfileChangeable(GUILD_ID),
    /guild profile changes are disabled/,
  )

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildProfileChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.guildProfileAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildProfileAudit: true,
      },
      identity: {
        applicationId: APPLICATION_ID,
        botId: BOT_ID,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.scopes\.guildProfileGuildIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        guildProfileGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.guildProfileGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildProfileAudit: "sometimes" as never,
      },
    }, { homeDirectory: "/test/home" }),
    /expected boolean/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        guildProfileGuildIds: Array.from(
          { length: 101 },
          (_, index) => (530_000_000_000_000_000n + BigInt(index)).toString(),
        ),
      },
    }, { homeDirectory: "/test/home" }),
    /at most 100 unique IDs/,
  )
})

test("configuration and policy isolate reviewed member nickname authority", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        nicknameGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.nicknameGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        otherMemberNicknameChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.capabilities\.otherMemberNicknameChanges requires \$\.capabilities\.nicknameChanges/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      nicknameGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertNicknameChangeAllowed(GUILD_ID),
    /nickname changes are disabled/,
  )

  const missingGuilds = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      nicknameChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => missingGuilds.assertNicknameChangeAllowed(GUILD_ID),
    /require an explicit guild allowlist/,
  )

  const selfOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      nicknameChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      nicknameGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  selfOnly.assertNicknameChangeAllowed(GUILD_ID)
  assert.throws(
    () => selfOnly.assertNicknameChangeAllowed(OTHER_GUILD_ID),
    /outside the nickname-change scope/,
  )
  assert.throws(
    () => selfOnly.assertOtherMemberNicknameChangeAllowed(GUILD_ID, USER_ID),
    /other-member nickname changes are disabled/,
  )
  assert.deepEqual(selfOnly.describe().nicknameGuildIds, [GUILD_ID])
  assert.equal(selfOnly.describe().nicknameChangesEnabled, true)
  assert.equal(selfOnly.describe().otherMemberNicknameChangesEnabled, false)

  const otherMembers = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      nicknameChanges: true,
      otherMemberNicknameChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    scopes: {
      nicknameGuildIds: [GUILD_ID],
      protectedUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" }))
  otherMembers.assertOtherMemberNicknameChangeAllowed(
    GUILD_ID,
    "400000000000000002",
  )
  assert.throws(
    () => otherMembers.assertOtherMemberNicknameChangeAllowed(GUILD_ID, USER_ID),
    /protected from administration/,
  )
  assert.equal(otherMembers.describe().otherMemberNicknameChangesEnabled, true)

  const excessiveGuilds = Array.from(
    { length: CONNECTOR_LIMITS.memberNicknameGuildAllowlist + 1 },
    (_, index) => (600_000_000_000_000_000n + BigInt(index)).toString(),
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        nicknameGuildIds: excessiveGuilds,
      },
    }, { homeDirectory: "/test/home" }),
    /must contain at most 100 unique IDs/,
  )
})

test("configuration and policy isolate reviewed member verification authority", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        memberVerificationGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.memberVerificationGuildIds must be a subset/u,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        memberVerificationChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.scopes\.memberVerificationGuildIds/u,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      memberVerificationGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertMemberVerificationChangeAllowed(GUILD_ID, USER_ID),
    /member verification changes are disabled/u,
  )

  const policy = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      memberVerificationChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      memberVerificationGuildIds: [GUILD_ID],
      protectedUserIds: [USER_ID],
    },
    tools: {
      surface: "progressive",
      toolsets: ["member-verification"],
    },
  }, { homeDirectory: "/test/home" }))
  policy.assertMemberVerificationChangeAllowed(
    GUILD_ID,
    "400000000000000002",
  )
  assert.throws(
    () => policy.assertMemberVerificationChangeAllowed(
      OTHER_GUILD_ID,
      "400000000000000002",
    ),
    /outside the member verification scope/u,
  )
  assert.throws(
    () => policy.assertMemberVerificationChangeAllowed(GUILD_ID, USER_ID),
    /protected from administration/u,
  )
  assert.equal(policy.describe().memberVerificationChangesEnabled, true)
  assert.deepEqual(policy.describe().memberVerificationGuildIds, [GUILD_ID])
  assert.deepEqual(policy.describe().mcpToolsets, ["member-verification"])
})

test("configuration and policy isolate exact member-role authority", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        memberRoleGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.memberRoleGuildIds must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      memberRoleGuildIds: [GUILD_ID],
      memberRoleIds: [ROLE_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertMemberRoleChangeAllowed(GUILD_ID, USER_ID, ROLE_ID),
    /member-role changes are disabled/,
  )

  const missingGuilds = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      memberRoleChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    scopes: {
      memberRoleIds: [ROLE_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => missingGuilds.assertMemberRoleChangeAllowed(GUILD_ID, USER_ID, ROLE_ID),
    /require an explicit guild allowlist/,
  )

  const missingRoles = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      memberRoleChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    scopes: {
      memberRoleGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => missingRoles.assertMemberRoleChangeAllowed(GUILD_ID, USER_ID, ROLE_ID),
    /require an exact role allowlist/,
  )

  const policy = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      memberRoleChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      memberRoleGuildIds: [GUILD_ID],
      memberRoleIds: [ROLE_ID, OTHER_ROLE_ID],
      protectedUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" }))
  policy.assertMemberRoleChangeAllowed(
    GUILD_ID,
    "400000000000000002",
    ROLE_ID,
  )
  assert.throws(
    () => policy.assertMemberRoleChangeAllowed(OTHER_GUILD_ID, "400000000000000002", ROLE_ID),
    /outside the member-role scope/,
  )
  assert.throws(
    () => policy.assertMemberRoleChangeAllowed(GUILD_ID, "400000000000000002", "300000000000000003"),
    /outside the member-role scope/,
  )
  assert.throws(
    () => policy.assertMemberRoleChangeAllowed(GUILD_ID, USER_ID, ROLE_ID),
    /protected from administration/,
  )
  assert.equal(policy.describe().memberRoleChangesEnabled, true)
  assert.deepEqual(policy.describe().memberRoleGuildIds, [GUILD_ID])
  assert.equal(policy.describe().memberRoleCount, 2)

  const excessiveRoles = Array.from(
    { length: 101 },
    (_, index) => (500_000_000_000_000_000n + BigInt(index)).toString(),
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        memberRoleIds: excessiveRoles,
      },
    }, { homeDirectory: "/test/home" }),
    /must contain at most 100 unique IDs/,
  )
})

test("configuration and policy isolate exact bulk member-role authority", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: { guildIds: [GUILD_ID] },
      scopes: {
        bulkMemberRoleGuildIds: [OTHER_GUILD_ID],
        bulkMemberRoleIds: [ROLE_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.bulkMemberRoleGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { bulkMemberRoleChanges: true },
      scopes: { bulkMemberRoleGuildIds: [GUILD_ID] },
    }, { homeDirectory: "/test/home" }),
    /requires exact batch guild and role allowlists/,
  )

  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: { bulkMemberRoleChanges: true },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: { guildIds: [GUILD_ID, OTHER_GUILD_ID] },
    scopes: {
      bulkMemberRoleGuildIds: [GUILD_ID],
      bulkMemberRoleIds: [ROLE_ID, OTHER_ROLE_ID],
      protectedUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" })
  assert.equal(config.allowBulkMemberRoleChanges, true)
  assert.deepEqual([...config.bulkMemberRoleGuildIds], [GUILD_ID])
  assert.deepEqual([...config.bulkMemberRoleIds], [ROLE_ID, OTHER_ROLE_ID])
  const batchPolicy = new ScopePolicy(config)
  batchPolicy.assertBulkMemberRoleChangeAllowed(
    GUILD_ID,
    "400000000000000002",
    ROLE_ID,
  )
  assert.throws(
    () => batchPolicy.assertMemberRoleChangeAllowed(
      GUILD_ID,
      "400000000000000002",
      ROLE_ID,
    ),
    /member-role changes are disabled/,
  )
  assert.throws(
    () => batchPolicy.assertBulkMemberRoleChangeAllowed(
      OTHER_GUILD_ID,
      "400000000000000002",
      ROLE_ID,
    ),
    /outside the bulk member-role scope/,
  )
  assert.throws(
    () => batchPolicy.assertBulkMemberRoleChangeAllowed(
      GUILD_ID,
      "400000000000000002",
      "300000000000000003",
    ),
    /outside the bulk member-role scope/,
  )
  assert.throws(
    () => batchPolicy.assertBulkMemberRoleChangeAllowed(GUILD_ID, USER_ID, ROLE_ID),
    /protected from administration/,
  )
  assert.equal(batchPolicy.describe().bulkMemberRoleChangesEnabled, true)
  assert.deepEqual(batchPolicy.describe().bulkMemberRoleGuildIds, [GUILD_ID])
  assert.equal(batchPolicy.describe().bulkMemberRoleCount, 2)
})

test("configuration and policy isolate exact member voice audit and changes", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        memberVoiceGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.memberVoiceGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        memberVoiceChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.memberVoiceChannelIds must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      memberVoiceChannelIds: [CHANNEL_ID],
      memberVoiceGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertMemberVoiceAuditable(GUILD_ID),
    /member voice audit is disabled/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      memberVoiceAudit: true,
    },
    scopes: {
      memberVoiceChannelIds: [CHANNEL_ID],
      memberVoiceGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.doesNotThrow(() => auditOnly.assertMemberVoiceAuditable(GUILD_ID))
  assert.doesNotThrow(() => auditOnly.assertMemberVoiceChannelAllowed(CHANNEL_ID))
  assert.throws(
    () => auditOnly.assertMemberVoiceChangeable(GUILD_ID, USER_ID),
    /member voice changes are disabled/,
  )
  assert.throws(
    () => auditOnly.assertMemberVoiceChannelAllowed(OTHER_CHANNEL_ID),
    /outside the configured channel scope/,
  )

  const enabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      memberVoiceAudit: true,
      memberVoiceChanges: true,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      memberVoiceChannelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      memberVoiceGuildIds: [GUILD_ID],
      protectedUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" }))
  enabled.assertMemberVoiceChangeable(GUILD_ID, "400000000000000002")
  assert.throws(
    () => enabled.assertMemberVoiceChangeable(GUILD_ID, USER_ID),
    /protected from administration/,
  )
  assert.throws(
    () => enabled.assertMemberVoiceAuditable(OTHER_GUILD_ID),
    /outside the member voice scope/,
  )
  assert.equal(enabled.describe().memberVoiceAuditEnabled, true)
  assert.equal(enabled.describe().memberVoiceChangesEnabled, true)
  assert.deepEqual(enabled.describe().memberVoiceChannelIds, [CHANNEL_ID, OTHER_CHANNEL_ID])
  assert.deepEqual(enabled.describe().memberVoiceGuildIds, [GUILD_ID])

  const emptyChannels = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      memberVoiceAudit: true,
    },
    scopes: {
      memberVoiceGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => emptyChannels.assertMemberVoiceAuditable(GUILD_ID),
    /requires an exact channel allowlist/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        memberVoiceChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.memberVoiceAudit/,
  )
})

test("configuration and policy isolate exact channel creation authority", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        channelCreationGuildIds: ["999999999999999999"],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      channelCreationGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertChannelCreationAllowed(GUILD_ID),
    /creation is disabled/,
  )

  const enabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      channelCreation: true,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      channelCreationGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  enabled.assertChannelCreationAllowed(GUILD_ID)
  assert.throws(
    () => enabled.assertChannelCreationAllowed(OTHER_GUILD_ID),
    /outside the channel creation scope/,
  )
  assert.equal(enabled.describe().channelCreationEnabled, true)
  assert.deepEqual(enabled.describe().channelCreationGuildIds, [GUILD_ID])

  const moderationOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      administration: true,
    },
    scopes: {
      adminGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => moderationOnly.assertChannelCreationAllowed(GUILD_ID),
    /creation is disabled/,
  )
})

test("configuration and policy isolate reviewed metadata changes to exact readable channels", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        channelMetadataIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.channelMetadataIds must be a subset/,
  )

  const disabledConfig = loadConnectorConfig({
    token: TOKEN,
    readScope: {
      channelIds: [CHANNEL_ID],
    },
    scopes: {
      channelMetadataIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const disabled = new ScopePolicy(disabledConfig)
  assert.equal(disabledConfig.allowChannelMetadataChanges, false)
  assert.throws(
    () => disabled.assertChannelMetadataChangeAllowed(channel()),
    /channel-metadata changes are disabled/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      channelMetadataChanges: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
    },
    scopes: {
      channelMetadataIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  assert.equal(enabledConfig.allowChannelMetadataChanges, true)
  assert.deepEqual([...enabledConfig.channelMetadataIds], [CHANNEL_ID])
  assert.equal(enabled.assertChannelMetadataChangeAllowed(channel()), GUILD_ID)
  assert.throws(
    () => enabled.assertChannelMetadataChangeAllowed(channel({ id: OTHER_CHANNEL_ID })),
    /outside the channel-metadata scope/,
  )
  assert.equal(enabled.describe().channelMetadataChangesEnabled, true)
  assert.deepEqual(enabled.describe().channelMetadataIds, [CHANNEL_ID])

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      channelMetadataChanges: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertChannelMetadataChangeAllowed(channel()),
    /require an explicit channel allowlist/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        channelMetadataChanges: "sometimes" as never,
      },
    }, { homeDirectory: "/test/home" }),
    /expected boolean/,
  )
})

test("configuration and policy isolate exact role creation authority", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        roleCreationGuildIds: ["999999999999999999"],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      roleCreationGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertRoleCreationAllowed(GUILD_ID),
    /role creation is disabled/,
  )

  const enabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      roleCreation: true,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      roleCreationGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  enabled.assertRoleCreationAllowed(GUILD_ID)
  assert.throws(
    () => enabled.assertRoleCreationAllowed(OTHER_GUILD_ID),
    /outside the role creation scope/,
  )
  assert.equal(enabled.describe().roleCreationEnabled, true)
  assert.deepEqual(enabled.describe().roleCreationGuildIds, [GUILD_ID])
})

test("configuration and policy isolate reviewed role configuration to exact roles", () => {
  const disabledConfig = loadConnectorConfig({
    token: TOKEN,
    scopes: {
      roleConfigurationIds: [ROLE_ID],
    },
  }, { homeDirectory: "/test/home" })
  const disabled = new ScopePolicy(disabledConfig)
  assert.equal(disabledConfig.allowRoleConfiguration, false)
  assert.throws(
    () => disabled.assertRoleConfigurationAllowed(GUILD_ID, ROLE_ID),
    /role configuration is disabled/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      roleConfiguration: true,
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
    scopes: {
      roleConfigurationIds: [ROLE_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  assert.equal(enabledConfig.allowRoleConfiguration, true)
  assert.deepEqual([...enabledConfig.roleConfigurationIds], [ROLE_ID])
  enabled.assertRoleConfigurationAllowed(GUILD_ID, ROLE_ID)
  assert.throws(
    () => enabled.assertRoleConfigurationAllowed(GUILD_ID, "999999999999999999"),
    /outside the role-configuration scope/,
  )
  assert.throws(
    () => enabled.assertRoleConfigurationAllowed(OTHER_GUILD_ID, ROLE_ID),
    /configured read scope/,
  )
  assert.equal(enabled.describe().roleConfigurationEnabled, true)
  assert.deepEqual(enabled.describe().roleConfigurationIds, [ROLE_ID])

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      roleConfiguration: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertRoleConfigurationAllowed(GUILD_ID, ROLE_ID),
    /requires an explicit role allowlist/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        roleConfiguration: "sometimes" as never,
      },
    }, { homeDirectory: "/test/home" }),
    /expected boolean/,
  )
  const excessiveRoleIds = Array.from(
    { length: CONNECTOR_LIMITS.roleConfigurationAllowlist + 1 },
    (_, index) => (500_000_000_000_000_000n + BigInt(index)).toString(),
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        roleConfigurationIds: excessiveRoleIds,
      },
    }, { homeDirectory: "/test/home" }),
    /must contain at most 100 unique IDs/,
  )
})

test("configuration and policy separate role-order audit from exact-guild changes", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        roleOrderingChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.roleOrderingAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        roleOrderingGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const auditConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      roleOrderingAudit: true,
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
    scopes: {
      roleOrderingGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const audit = new ScopePolicy(auditConfig)
  audit.assertRoleOrderingAuditable(GUILD_ID)
  assert.throws(
    () => audit.assertRoleOrderingChangeable(GUILD_ID),
    /changes are disabled/,
  )
  assert.deepEqual(audit.describe().roleOrderingGuildIds, [GUILD_ID])
  assert.equal(audit.describe().roleOrderingAuditEnabled, true)
  assert.equal(audit.describe().roleOrderingChangesEnabled, false)

  const changesConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      roleOrderingAudit: true,
      roleOrderingChanges: true,
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
    scopes: {
      roleOrderingGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const changes = new ScopePolicy(changesConfig)
  changes.assertRoleOrderingChangeable(GUILD_ID)
  assert.equal(changes.describe().roleOrderingChangesEnabled, true)
  assert.throws(
    () => changes.assertRoleOrderingAuditable(OTHER_GUILD_ID),
    /configured read scope/,
  )

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      roleOrderingAudit: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertRoleOrderingAuditable(GUILD_ID),
    /requires an explicit guild allowlist/,
  )

  const excessiveGuildIds = Array.from(
    { length: CONNECTOR_LIMITS.roleOrderingGuildAllowlist + 1 },
    (_, index) => (600_000_000_000_000_000n + BigInt(index)).toString(),
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        roleOrderingGuildIds: excessiveGuildIds,
      },
    }, { homeDirectory: "/test/home" }),
    /must contain at most 100 unique IDs/,
  )
})

test("configuration and policy separate channel-clone audit from exact-source changes", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        channelCloning: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.channelCloneAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        channelCloneAudit: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.scopes\.channelCloneGuildIds and \$\.scopes\.channelCloneSourceIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        channelCloneGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        channelCloneSourceIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const auditConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      channelCloneAudit: true,
    },
    identity: {
      applicationId: ROLE_ID,
      botId: USER_ID,
    },
    readScope: {
      channelIds: [CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      channelCloneGuildIds: [GUILD_ID],
      channelCloneSourceIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const audit = new ScopePolicy(auditConfig)
  audit.assertChannelCloneAuditable(GUILD_ID, CHANNEL_ID)
  assert.throws(
    () => audit.assertChannelCloneable(GUILD_ID, CHANNEL_ID),
    /cloning is disabled/,
  )
  assert.deepEqual(audit.describe().channelCloneGuildIds, [GUILD_ID])
  assert.deepEqual(audit.describe().channelCloneSourceIds, [CHANNEL_ID])
  assert.equal(audit.describe().channelCloneAuditEnabled, true)
  assert.equal(audit.describe().channelCloningEnabled, false)

  const changesConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      channelCloneAudit: true,
      channelCloning: true,
    },
    identity: {
      applicationId: ROLE_ID,
      botId: USER_ID,
    },
    readScope: {
      channelIds: [CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      channelCloneGuildIds: [GUILD_ID],
      channelCloneSourceIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const changes = new ScopePolicy(changesConfig)
  changes.assertChannelCloneable(GUILD_ID, CHANNEL_ID)
  assert.equal(changes.describe().channelCloningEnabled, true)
  assert.throws(
    () => changes.assertChannelCloneAuditable(GUILD_ID, OTHER_CHANNEL_ID),
    /source scope/,
  )

  const excessiveSources = Array.from(
    { length: CONNECTOR_LIMITS.channelCloneSourceAllowlist + 1 },
    (_, index) => (620_000_000_000_000_000n + BigInt(index)).toString(),
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        channelCloneSourceIds: excessiveSources,
      },
    }, { homeDirectory: "/test/home" }),
    /must contain at most 100 unique IDs/,
  )
})

test("configuration and policy separate channel-order audit from exact-guild changes", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        channelOrderingChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.channelOrderingAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        channelOrderingAudit: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.scopes\.channelOrderingGuildIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        channelOrderingGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const auditConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      channelOrderingAudit: true,
    },
    identity: {
      applicationId: ROLE_ID,
      botId: USER_ID,
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
    scopes: {
      channelOrderingGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const audit = new ScopePolicy(auditConfig)
  audit.assertChannelOrderingAuditable(GUILD_ID)
  assert.throws(
    () => audit.assertChannelOrderingChangeable(GUILD_ID),
    /changes are disabled/,
  )
  assert.deepEqual(audit.describe().channelOrderingGuildIds, [GUILD_ID])
  assert.equal(audit.describe().channelOrderingAuditEnabled, true)
  assert.equal(audit.describe().channelOrderingChangesEnabled, false)

  const changesConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      channelOrderingAudit: true,
      channelOrderingChanges: true,
    },
    identity: {
      applicationId: ROLE_ID,
      botId: USER_ID,
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
    scopes: {
      channelOrderingGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const changes = new ScopePolicy(changesConfig)
  changes.assertChannelOrderingChangeable(GUILD_ID)
  assert.equal(changes.describe().channelOrderingChangesEnabled, true)
  assert.throws(
    () => changes.assertChannelOrderingAuditable(OTHER_GUILD_ID),
    /configured read scope/,
  )

  const excessiveGuildIds = Array.from(
    { length: CONNECTOR_LIMITS.channelOrderingGuildAllowlist + 1 },
    (_, index) => (610_000_000_000_000_000n + BigInt(index)).toString(),
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        channelOrderingGuildIds: excessiveGuildIds,
      },
    }, { homeDirectory: "/test/home" }),
    /must contain at most 100 unique IDs/,
  )
})

test("configuration and policy separate reviewed channel-deletion audit from execution", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        channelDeletions: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.channelDeletionAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        channelDeletionAudit: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.scopes\.channelDeletionIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        channelDeletionAudit: true,
      },
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        channelDeletionIds: [CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.gateway\.enabled/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        channelDeletionIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const auditConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      channelDeletionAudit: true,
    },
    gateway: {
      enabled: true,
    },
    identity: {
      applicationId: ROLE_ID,
      botId: USER_ID,
    },
    readScope: {
      channelIds: [CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      channelDeletionIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const audit = new ScopePolicy(auditConfig)
  audit.assertChannelDeletionAuditable(GUILD_ID, CHANNEL_ID)
  assert.throws(
    () => audit.assertChannelDeletionAllowed(GUILD_ID, CHANNEL_ID),
    /deletion is disabled/,
  )
  assert.equal(audit.describe().channelDeletionAuditEnabled, true)
  assert.deepEqual(audit.describe().channelDeletionIds, [CHANNEL_ID])
  assert.equal(audit.describe().channelDeletionsEnabled, false)

  const changesConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      channelDeletionAudit: true,
      channelDeletions: true,
    },
    gateway: {
      enabled: true,
    },
    identity: {
      applicationId: ROLE_ID,
      botId: USER_ID,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      channelDeletionIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const changes = new ScopePolicy(changesConfig)
  changes.assertChannelDeletionAllowed(GUILD_ID, CHANNEL_ID)
  assert.equal(changes.describe().channelDeletionsEnabled, true)
  assert.throws(
    () => changes.assertChannelDeletionAuditable(GUILD_ID, OTHER_CHANNEL_ID),
    /channel-deletion scope/,
  )

  const excessiveIds = Array.from(
    { length: CONNECTOR_LIMITS.channelDeletionAllowlist + 1 },
    (_, index) => (630_000_000_000_000_000n + BigInt(index)).toString(),
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        channelDeletionIds: excessiveIds,
      },
    }, { homeDirectory: "/test/home" }),
    /must contain at most 100 unique IDs/,
  )
})

test("configuration and policy separate reviewed role-deletion audit from execution", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        roleDeletions: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.roleDeletionAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        roleDeletionAudit: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.scopes\.roleDeletionIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        roleDeletionAudit: true,
      },
      identity: {
        applicationId: APPLICATION_ID,
        botId: BOT_ID,
      },
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        roleDeletionIds: [ROLE_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.gateway\.enabled/,
  )

  const auditConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      roleDeletionAudit: true,
    },
    gateway: {
      enabled: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
    scopes: {
      roleDeletionIds: [ROLE_ID],
    },
  }, { homeDirectory: "/test/home" })
  const audit = new ScopePolicy(auditConfig)
  audit.assertRoleDeletionAuditable(GUILD_ID, ROLE_ID)
  assert.throws(
    () => audit.assertRoleDeletionAllowed(GUILD_ID, ROLE_ID),
    /role deletion is disabled/,
  )
  assert.equal(audit.describe().roleDeletionAuditEnabled, true)
  assert.deepEqual(audit.describe().roleDeletionIds, [ROLE_ID])
  assert.equal(audit.describe().roleDeletionsEnabled, false)

  const changesConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      roleDeletionAudit: true,
      roleDeletions: true,
    },
    gateway: {
      enabled: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      guildIds: [GUILD_ID],
    },
    scopes: {
      roleDeletionIds: [ROLE_ID],
    },
  }, { homeDirectory: "/test/home" })
  const changes = new ScopePolicy(changesConfig)
  changes.assertRoleDeletionAllowed(GUILD_ID, ROLE_ID)
  assert.equal(changes.describe().roleDeletionsEnabled, true)
  assert.throws(
    () => changes.assertRoleDeletionAuditable(GUILD_ID, OTHER_ROLE_ID),
    /role-deletion scope/,
  )
  assert.throws(
    () => changes.assertRoleDeletionAuditable(OTHER_GUILD_ID, ROLE_ID),
    /configured read scope/,
  )

  const excessiveIds = Array.from(
    { length: CONNECTOR_LIMITS.roleDeletionAllowlist + 1 },
    (_, index) => (640_000_000_000_000_000n + BigInt(index)).toString(),
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        roleDeletionIds: excessiveIds,
      },
    }, { homeDirectory: "/test/home" }),
    /must contain at most 100 unique IDs/,
  )
})

test("configuration and policy isolate exact guild scaffold authority", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        guildScaffoldGuildIds: ["999999999999999999"],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      guildScaffoldGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildScaffoldAllowed(GUILD_ID),
    /guild scaffolds are disabled/,
  )

  const enabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildScaffolds: true,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      guildScaffoldGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  enabled.assertGuildScaffoldAllowed(GUILD_ID)
  assert.throws(
    () => enabled.assertGuildScaffoldAllowed(OTHER_GUILD_ID),
    /outside the guild scaffold scope/,
  )
  assert.equal(enabled.describe().guildScaffoldsEnabled, true)
  assert.deepEqual(enabled.describe().guildScaffoldGuildIds, [GUILD_ID])
})

test("configuration and policy separate capability-safe Guild Template audit from changes", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        guildTemplateGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildTemplateChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.guildTemplateAudit/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      guildTemplateGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertGuildTemplateAuditable(GUILD_ID),
    /guild-template audit is disabled/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildTemplateAudit: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    scopes: {
      guildTemplateGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" }))
  auditOnly.assertGuildTemplateAuditable(GUILD_ID)
  assert.throws(
    () => auditOnly.assertGuildTemplateChangeable(GUILD_ID),
    /guild-template changes are disabled/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildTemplateAudit: true,
      guildTemplateChanges: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      guildTemplateGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  enabled.assertGuildTemplateAuditable(GUILD_ID)
  enabled.assertGuildTemplateChangeable(GUILD_ID)
  assert.throws(
    () => enabled.assertGuildTemplateAuditable(OTHER_GUILD_ID),
    /outside the guild-template scope/,
  )
  assert.equal(enabled.describe().guildTemplateAuditEnabled, true)
  assert.equal(enabled.describe().guildTemplateChangesEnabled, true)
  assert.deepEqual(enabled.describe().guildTemplateGuildIds, [GUILD_ID])

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      guildTemplateAudit: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertGuildTemplateAuditable(GUILD_ID),
    /requires an explicit guild allowlist/,
  )
})

test("configuration and policy isolate forum posts to exact readable channels", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        forumPostChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    readScope: {
      channelIds: [CHANNEL_ID],
    },
    scopes: {
      forumPostChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertForumPostAllowed(channel()),
    /forum posts are disabled/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      forumPosts: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
    },
    scopes: {
      forumPostChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  assert.equal(enabledConfig.allowForumPosts, true)
  assert.deepEqual([...enabledConfig.forumPostChannelIds], [CHANNEL_ID])
  assert.equal(enabled.assertForumPostAllowed(channel()), GUILD_ID)
  assert.throws(
    () => enabled.assertForumPostAllowed(channel({ id: OTHER_CHANNEL_ID })),
    /outside the forum-post scope/,
  )
  assert.equal(enabled.describe().forumPostsEnabled, true)
  assert.deepEqual(enabled.describe().forumPostChannelIds, [CHANNEL_ID])
})

test("configuration and policy separate exact stable-forum tag audit from changes", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        forumTagChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        forumTagChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.forumTagAudit/,
  )

  const forum = channel({ type: DISCORD_CHANNEL_TYPES.forum })
  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    scopes: {
      forumTagChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertForumTagAuditable(forum),
    /forum-tag audit is disabled/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      forumTagAudit: true,
    },
    scopes: {
      forumTagChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.equal(auditOnly.assertForumTagAuditable(forum), GUILD_ID)
  assert.equal(auditOnly.assertForumTagAuditable(channel({ type: 16 })), GUILD_ID)
  assert.throws(
    () => auditOnly.assertForumTagChangeable(forum),
    /forum-tag changes are disabled/,
  )
  assert.throws(
    () => auditOnly.assertForumTagAuditable(channel({ type: 14 })),
    /requires an exact forum or media channel/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      forumTagAudit: true,
      forumTagChanges: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
    },
    scopes: {
      forumTagChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  assert.equal(enabled.assertForumTagAuditable(forum), GUILD_ID)
  assert.equal(enabled.assertForumTagChangeable(forum), GUILD_ID)
  assert.throws(
    () => enabled.assertForumTagAuditable(channel({
      id: OTHER_CHANNEL_ID,
      type: DISCORD_CHANNEL_TYPES.forum,
    })),
    /outside the forum-tag scope/,
  )
  assert.equal(enabled.describe().forumTagAuditEnabled, true)
  assert.equal(enabled.describe().forumTagChangesEnabled, true)
  assert.deepEqual(enabled.describe().forumTagChannelIds, [CHANNEL_ID])

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      forumTagAudit: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => empty.assertForumTagAuditable(forum),
    /requires an explicit channel allowlist/,
  )
})

test("configuration and policy isolate thread creation to exact readable parents", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        threadParentIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.threadParentIds must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    readScope: {
      channelIds: [CHANNEL_ID],
    },
    scopes: {
      threadParentIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertThreadCreatable(channel()),
    /thread creation is disabled/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      threadCreation: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
    },
    scopes: {
      threadParentIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  assert.equal(enabledConfig.allowThreadCreation, true)
  assert.deepEqual([...enabledConfig.threadParentIds], [CHANNEL_ID])
  assert.equal(enabled.assertThreadCreatable(channel()), GUILD_ID)
  assert.throws(
    () => enabled.assertThreadCreatable(channel({ id: OTHER_CHANNEL_ID })),
    /outside the thread-creation scope/,
  )
  assert.equal(enabled.describe().threadCreationEnabled, true)
  assert.deepEqual(enabled.describe().threadParentIds, [CHANNEL_ID])
})

test("configuration and policy isolate exact thread governance and membership", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        threadChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.threadAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        threadGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.threadGuildIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        threadIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.threadIds must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    readScope: {
      channelIds: [CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      threadGuildIds: [GUILD_ID],
      threadIds: [CHANNEL_ID],
      threadMemberUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertThreadAuditable(GUILD_ID, CHANNEL_ID),
    /thread audit is disabled/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      threadAudit: true,
      threadChanges: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      threadGuildIds: [GUILD_ID],
      threadIds: [CHANNEL_ID],
      threadMemberUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  enabled.assertThreadAuditable(GUILD_ID, CHANNEL_ID)
  enabled.assertThreadChangeAllowed(GUILD_ID, CHANNEL_ID)
  enabled.assertThreadMemberUserAllowed(USER_ID)
  assert.throws(
    () => enabled.assertThreadAuditable(GUILD_ID, OTHER_CHANNEL_ID),
    /outside the thread-governance scope/,
  )
  assert.throws(
    () => enabled.assertThreadAuditable(OTHER_GUILD_ID, CHANNEL_ID),
    /outside the configured read scope/,
  )
  assert.throws(
    () => enabled.assertThreadMemberUserAllowed("400000000000000002"),
    /outside the thread-membership scope/,
  )
  assert.equal(enabled.describe().threadAuditEnabled, true)
  assert.equal(enabled.describe().threadChangesEnabled, true)
  assert.deepEqual(enabled.describe().threadGuildIds, [GUILD_ID])
  assert.deepEqual(enabled.describe().threadIds, [CHANNEL_ID])
  assert.deepEqual(enabled.describe().threadMemberUserIds, [USER_ID])
})

test("configuration and policy isolate pin management to exact readable channels", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        pinChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    readScope: {
      channelIds: [CHANNEL_ID],
    },
    scopes: {
      pinChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertChannelPinManageable(channel()),
    /pin management is disabled/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      pinManagement: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
    },
    scopes: {
      pinChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  assert.equal(enabledConfig.allowPinManagement, true)
  assert.deepEqual([...enabledConfig.pinChannelIds], [CHANNEL_ID])
  assert.equal(enabled.assertChannelPinManageable(channel()), GUILD_ID)
  assert.throws(
    () => enabled.assertChannelPinManageable(channel({ id: OTHER_CHANNEL_ID })),
    /outside the pin-management scope/,
  )
  assert.equal(enabled.describe().pinManagementEnabled, true)
  assert.deepEqual(enabled.describe().pinChannelIds, [CHANNEL_ID])
})

test("thread retirement requires separate authority and exact audited readable IDs", () => {
  const base = {
    token: TOKEN,
    capabilities: { threadAudit: true, threadChanges: true },
    readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID] },
    scopes: { threadGuildIds: [GUILD_ID], threadIds: [CHANNEL_ID, OTHER_CHANNEL_ID] },
  }
  const target = channel({ type: DISCORD_CHANNEL_TYPES.publicThread, parent_id: OTHER_CHANNEL_ID })
  const ordinary = new ScopePolicy(loadConnectorConfig(base, { homeDirectory: "/test/home" }))
  assert.throws(() => ordinary.assertThreadRetirementAllowed(target), /retirement is disabled/)
  const enabled = new ScopePolicy(loadConnectorConfig({
    ...base,
    capabilities: { threadAudit: true, threadChanges: false, threadRetirement: true },
    scopes: { ...base.scopes, threadRetirementIds: [CHANNEL_ID] },
  }, { homeDirectory: "/test/home" }))
  assert.equal(enabled.assertThreadRetirementAllowed(target), GUILD_ID)
  assert.equal(enabled.describe().threadRetirementEnabled, true)
  assert.equal(enabled.describe().threadChangesEnabled, false)
  assert.throws(() => enabled.assertThreadChangeAllowed(GUILD_ID, CHANNEL_ID), /thread changes are disabled/)
  assert.throws(() => enabled.assertThreadRetirementAllowed({ ...target, id: OTHER_CHANNEL_ID }), /retirement scope/)
  assert.throws(() => enabled.assertThreadRetirementAllowed({ ...target, type: DISCORD_CHANNEL_TYPES.text }), /thread target/)
  assert.throws(() => loadConnectorConfig({
    ...base, capabilities: { threadRetirement: true },
  }, { homeDirectory: "/test/home" }), /requires thread audit/)
  assert.throws(() => loadConnectorConfig({
    ...base, scopes: { ...base.scopes, threadIds: [CHANNEL_ID], threadRetirementIds: [OTHER_CHANNEL_ID] },
  }, { homeDirectory: "/test/home" }), /subset of the exact thread audit/)
})

test("configuration and policy isolate announcement crossposts to exact readable channels", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        announcementCrosspostChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    readScope: {
      channelIds: [CHANNEL_ID],
    },
    scopes: {
      announcementCrosspostChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertChannelAnnouncementCrosspostable(channel({
      type: DISCORD_CHANNEL_TYPES.announcement,
    })),
    /announcement crossposts are disabled/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      announcementCrossposts: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
    },
    scopes: {
      announcementCrosspostChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  const announcement = channel({ type: DISCORD_CHANNEL_TYPES.announcement })
  assert.equal(enabledConfig.allowAnnouncementCrossposts, true)
  assert.deepEqual(
    [...enabledConfig.announcementCrosspostChannelIds],
    [CHANNEL_ID],
  )
  assert.equal(
    enabled.assertChannelAnnouncementCrosspostable(announcement),
    GUILD_ID,
  )
  assert.throws(
    () => enabled.assertChannelAnnouncementCrosspostable(channel({
      id: OTHER_CHANNEL_ID,
      type: DISCORD_CHANNEL_TYPES.announcement,
    })),
    /outside the announcement-crosspost scope/,
  )
  assert.equal(enabled.describe().announcementCrosspostsEnabled, true)
  assert.deepEqual(
    enabled.describe().announcementCrosspostChannelIds,
    [CHANNEL_ID],
  )
})

test("configuration and policy require exact dual scopes and separate cross-guild message-forward authority", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        messageForwardSourceChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        messageForwarding: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires exact source and target channel allowlists/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        crossGuildMessageForwarding: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.messageForwarding/,
  )

  const environment = {
    token: TOKEN,
    capabilities: {
      messageForwarding: true,
    },
    identity: {
      applicationId: APPLICATION_ID,
      botId: BOT_ID,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      messageForwardSourceChannelIds: [CHANNEL_ID],
      messageForwardTargetChannelIds: [OTHER_CHANNEL_ID],
    },
  }
  const sameGuildConfig = loadConnectorConfig(environment, {
    homeDirectory: "/test/home",
  })
  const sameGuild = new ScopePolicy(sameGuildConfig)
  assert.equal(sameGuildConfig.allowMessageForwarding, true)
  assert.equal(sameGuildConfig.allowCrossGuildMessageForwarding, false)
  assert.deepEqual([...sameGuildConfig.messageForwardSourceChannelIds], [CHANNEL_ID])
  assert.deepEqual([...sameGuildConfig.messageForwardTargetChannelIds], [OTHER_CHANNEL_ID])
  assert.equal(sameGuild.assertMessageForwardSource(channel()), GUILD_ID)
  assert.equal(
    sameGuild.assertMessageForwardTarget(channel({ id: OTHER_CHANNEL_ID })),
    GUILD_ID,
  )
  assert.throws(
    () => sameGuild.assertMessageForwardSource(channel({ id: OTHER_CHANNEL_ID })),
    /outside the message-forward source scope/,
  )
  assert.throws(
    () => sameGuild.assertMessageForwardTarget(channel({
      id: OTHER_CHANNEL_ID,
      type: DISCORD_CHANNEL_TYPES.publicThread,
    })),
    /direct text and announcement targets only/,
  )
  assert.throws(
    () => sameGuild.assertMessageForwardGuildBoundary(GUILD_ID, OTHER_GUILD_ID),
    /Cross-guild Discord message forwarding is disabled/,
  )
  assert.deepEqual(
    {
      crossGuild: sameGuild.describe().crossGuildMessageForwardingEnabled,
      enabled: sameGuild.describe().messageForwardingEnabled,
      sources: sameGuild.describe().messageForwardSourceChannelIds,
      targets: sameGuild.describe().messageForwardTargetChannelIds,
    },
    {
      crossGuild: false,
      enabled: true,
      sources: [CHANNEL_ID],
      targets: [OTHER_CHANNEL_ID],
    },
  )

  const crossGuild = new ScopePolicy(loadConnectorConfig({
    ...environment,
    capabilities: {
      ...environment.capabilities,
      crossGuildMessageForwarding: true,
    },
  }, { homeDirectory: "/test/home" }))
  crossGuild.assertMessageForwardGuildBoundary(GUILD_ID, OTHER_GUILD_ID)
  assert.equal(crossGuild.describe().crossGuildMessageForwardingEnabled, true)
})

test("configuration and policy independently scope announcement subscription audit and changes", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        announcementSubscriptionSourceChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.announcementSubscriptionSourceChannelIds must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        announcementSubscriptionChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.announcementSubscriptionAudit/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      announcementSubscriptionAudit: true,
      announcementSubscriptionChanges: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
    },
    scopes: {
      announcementSubscriptionSourceChannelIds: [OTHER_CHANNEL_ID],
      announcementSubscriptionTargetChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  const source = channel({
    id: OTHER_CHANNEL_ID,
    type: DISCORD_CHANNEL_TYPES.announcement,
  })
  const target = channel({ type: DISCORD_CHANNEL_TYPES.text })

  assert.equal(enabledConfig.allowAnnouncementSubscriptionAudit, true)
  assert.equal(enabledConfig.allowAnnouncementSubscriptionChanges, true)
  assert.deepEqual(
    [...enabledConfig.announcementSubscriptionSourceChannelIds],
    [OTHER_CHANNEL_ID],
  )
  assert.deepEqual(
    [...enabledConfig.announcementSubscriptionTargetChannelIds],
    [CHANNEL_ID],
  )
  assert.equal(enabled.assertAnnouncementSubscriptionTargetAuditable(target), GUILD_ID)
  assert.equal(enabled.assertAnnouncementSubscriptionTargetChangeable(target), GUILD_ID)
  assert.equal(enabled.assertAnnouncementSubscriptionSourceChangeable(source), GUILD_ID)
  assert.deepEqual({
    audit: enabled.describe().announcementSubscriptionAuditEnabled,
    changes: enabled.describe().announcementSubscriptionChangesEnabled,
    sources: enabled.describe().announcementSubscriptionSourceChannelIds,
    targets: enabled.describe().announcementSubscriptionTargetChannelIds,
  }, {
    audit: true,
    changes: true,
    sources: [OTHER_CHANNEL_ID],
    targets: [CHANNEL_ID],
  })

  assert.throws(
    () => enabled.assertAnnouncementSubscriptionTargetAuditable(channel({
      id: OTHER_CHANNEL_ID,
      type: DISCORD_CHANNEL_TYPES.text,
    })),
    /outside the announcement-subscription target scope/,
  )
  assert.throws(
    () => enabled.assertAnnouncementSubscriptionTargetAuditable(channel({
      type: DISCORD_CHANNEL_TYPES.announcement,
    })),
    /targets must be direct guild text channels/,
  )
  assert.throws(
    () => enabled.assertAnnouncementSubscriptionSourceChangeable(channel({
      id: OTHER_CHANNEL_ID,
      type: DISCORD_CHANNEL_TYPES.text,
    })),
    /sources must be direct guild announcement channels/,
  )

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      announcementSubscriptionAudit: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID],
    },
    scopes: {
      announcementSubscriptionTargetChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.equal(auditOnly.assertAnnouncementSubscriptionTargetAuditable(target), GUILD_ID)
  assert.throws(
    () => auditOnly.assertAnnouncementSubscriptionTargetChangeable(target),
    /changes are disabled/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertAnnouncementSubscriptionTargetIdAuditable(CHANNEL_ID),
    /audit is disabled/,
  )
})

test("configuration and policy separate poll audit, voter, creation, and ending authority", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        pollChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.pollChannelIds must be a subset/,
  )
  for (const capability of [
    "pollCreation",
    "pollEnding",
    "pollVoterAudit",
  ]) {
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        capabilities: {
          [capability]: true,
        },
      }, { homeDirectory: "/test/home" }),
      /require \$\.capabilities\.pollAudit/,
    )
  }

  const auditOnly = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      pollAudit: true,
    },
    scopes: {
      pollChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.equal(auditOnly.assertPollAuditable(channel()), GUILD_ID)
  assert.throws(() => auditOnly.assertPollVotersAuditable(channel()), /voter audit is disabled/)
  assert.throws(() => auditOnly.assertPollCreatable(channel()), /creation is disabled/)
  assert.throws(() => auditOnly.assertPollEndable(channel()), /ending is disabled/)

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      pollAudit: true,
      pollCreation: true,
      pollEnding: true,
      pollVoterAudit: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
    },
    scopes: {
      pollChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  assert.equal(enabled.assertPollAuditable(channel()), GUILD_ID)
  assert.equal(enabled.assertPollVotersAuditable(channel()), GUILD_ID)
  assert.equal(enabled.assertPollCreatable(channel()), GUILD_ID)
  assert.equal(enabled.assertPollEndable(channel()), GUILD_ID)
  assert.throws(
    () => enabled.assertPollAuditable(channel({ id: OTHER_CHANNEL_ID })),
    /outside the poll scope/,
  )
  assert.equal(enabled.describe().pollAuditEnabled, true)
  assert.deepEqual(enabled.describe().pollChannelIds, [CHANNEL_ID])
  assert.equal(enabled.describe().pollCreationEnabled, true)
  assert.equal(enabled.describe().pollEndingEnabled, true)
  assert.equal(enabled.describe().pollVoterAuditEnabled, true)

  const empty = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      pollAudit: true,
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(() => empty.assertPollAuditable(channel()), /requires an explicit channel allowlist/)
})

test("configuration and policy isolate permission overwrites to exact readable channels", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        permissionOverwriteChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    readScope: {
      channelIds: [CHANNEL_ID],
    },
    scopes: {
      permissionOverwriteChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertChannelPermissionOverwriteAllowed(channel()),
    /permission-overwrite changes are disabled/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      permissionOverwrites: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
    },
    scopes: {
      permissionOverwriteChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  assert.equal(enabledConfig.allowPermissionOverwrites, true)
  assert.deepEqual([...enabledConfig.permissionOverwriteChannelIds], [CHANNEL_ID])
  assert.equal(enabled.assertChannelPermissionOverwriteAllowed(channel()), GUILD_ID)
  assert.throws(
    () => enabled.assertChannelPermissionOverwriteAllowed(channel({ id: OTHER_CHANNEL_ID })),
    /outside the permission-overwrite scope/,
  )
  assert.equal(enabled.describe().permissionOverwritesEnabled, true)
  assert.deepEqual(enabled.describe().permissionOverwriteChannelIds, [CHANNEL_ID])
})

test("configuration and policy isolate parent-category permission sync to an exact opt-in child scope", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { permissionSyncs: true },
      readScope: { channelIds: [CHANNEL_ID] },
    }, { homeDirectory: "/test/home" }),
    /permissionSyncChannelIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: { channelIds: [CHANNEL_ID] },
      scopes: { permissionSyncChannelIds: [OTHER_CHANNEL_ID] },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    readScope: { channelIds: [CHANNEL_ID] },
    scopes: { permissionSyncChannelIds: [CHANNEL_ID] },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertChannelPermissionSyncAllowed(channel()),
    /permission synchronization is disabled/,
  )

  const enabledConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: { permissionSyncs: true },
    readScope: { channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID] },
    scopes: { permissionSyncChannelIds: [CHANNEL_ID] },
  }, { homeDirectory: "/test/home" })
  const enabled = new ScopePolicy(enabledConfig)
  assert.equal(enabledConfig.allowPermissionSyncs, true)
  assert.deepEqual([...enabledConfig.permissionSyncChannelIds], [CHANNEL_ID])
  assert.equal(enabled.assertChannelPermissionSyncAllowed(channel()), GUILD_ID)
  assert.throws(
    () => enabled.assertChannelPermissionSyncAllowed(channel({ id: OTHER_CHANNEL_ID })),
    /outside the parent-category permission-sync scope/,
  )
  assert.equal(enabled.describe().permissionSyncsEnabled, true)
  assert.deepEqual(enabled.describe().permissionSyncChannelIds, [CHANNEL_ID])
})

test("configuration rejects interaction channels outside exact read scope and invalid guard limits", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        interactionChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
  const invalidLimits = [
    { interactionMaxWritesPerMinute: 0 },
    { interactionMaxWritesPerMinute: 1.5 },
    { interactionMinWriteIntervalMs: 60_001 },
  ]
  for (const limits of invalidLimits) {
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        limits,
      }, { homeDirectory: "/test/home" }),
      /expected int|must be an integer between/,
    )
  }
  const tooManyMentionUsers = Array.from(
    { length: 101 },
    (_value, index) => String(500000000000000000n + BigInt(index)),
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        mentionUserIds: tooManyMentionUsers,
      },
    }, { homeDirectory: "/test/home" }),
    /at most 100 unique IDs/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        protectedUserIds: tooManyMentionUsers,
      },
    }, { homeDirectory: "/test/home" }),
    /at most 100 unique IDs/,
  )
})

test("configuration and policy isolate static embed messages to an exact channel scope", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      embedMessages: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      embedMessageChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(config.allowEmbedMessages, true)
  assert.deepEqual([...config.embedMessageChannelIds], [CHANNEL_ID])
  assert.equal(policy.describe().embedMessagesEnabled, true)
  assert.deepEqual(policy.describe().embedMessageChannelIds, [CHANNEL_ID])
  assert.equal(policy.assertChannelEmbedMessageAllowed(channel()), GUILD_ID)
  assert.throws(
    () => policy.assertChannelEmbedMessageAllowed(channel({ id: OTHER_CHANNEL_ID })),
    /outside the embed-message scope/,
  )

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertChannelEmbedMessageAllowed(channel()),
    /embed messages are disabled/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        embedMessages: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires .*embedMessageChannelIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        embedMessageChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
})

test("configuration rejects ambiguous deletion toggles and malformed IDs", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        deletions: "yes" as never,
      },
    }, { homeDirectory: "/test/home" }),
    /expected boolean/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      identity: {
        applicationId: "not-an-id",
      },
    }, { homeDirectory: "/test/home" }),
    /must be a Discord snowflake/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      identity: {
        botId: "not-an-id",
      },
    }, { homeDirectory: "/test/home" }),
    /must be a Discord snowflake/,
  )
})

test("scope policy allows visible reads by default but rejects direct messages", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)
  const directMessage = channel()
  delete directMessage.guild_id

  assert.equal(policy.assertChannelReadable(channel()), GUILD_ID)
  assert.throws(
    () => policy.assertChannelReadable(directMessage),
    PolicyError,
  )
  assert.throws(
    () => policy.assertChannelDeletable(channel()),
    /deletion is disabled/,
  )
})

test("scope policy enforces guild, read channel, and deletion channel allowlists", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      deletions: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      deleteChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)

  assert.equal(policy.assertChannelDeletable(channel()), GUILD_ID)
  assert.throws(
    () => policy.assertChannelDeletable(channel({ id: OTHER_CHANNEL_ID })),
    /outside the deletion scope/,
  )
  assert.throws(
    () => policy.assertChannelReadable(channel({ guild_id: "999999999999999999" })),
    /outside the configured read scope/,
  )
  assert.deepEqual(policy.describe(), {
    administrationEnabled: false,
    administrationGuildIds: [],
    applicationCommandChangesEnabled: false,
    applicationCommandGuildIds: [],
    globalApplicationCommandChangesEnabled: false,
    applicationTagAuditEnabled: false,
    applicationTagChangesEnabled: false,
    applicationEmojiAuditEnabled: false,
    applicationEmojiChangesEnabled: false,
    applicationEmojiCreationEnabled: false,
    applicationEmojiRootCount: 0,
    applicationConsumableEntitlementSkuIds: [],
    applicationConsumableEntitlementUserIds: [],
    applicationEntitlementConsumptionEnabled: false,
    applicationIntentChangesEnabled: false,
    guildMediaChangesEnabled: false,
    guildMediaGuildIds: [],
    guildMediaRootCount: 0,
    guildBotProfileAuditEnabled: false,
    guildBotProfileChangesEnabled: false,
    guildBotProfileGuildIds: [],
    guildBotProfileRootCount: 0,
    botProfileAuditEnabled: false,
    botProfileChangesEnabled: false,
    botProfileImageReplacementEnabled: false,
    botProfileRootCount: 0,
    applicationEntitlementGuildIds: [],
    applicationEntitlementUserIds: [],
    applicationMonetizationAuditEnabled: false,
    applicationMonetizationSkuIds: [],
    applicationSubscriptionUserIds: [],
    applicationTestEntitlementChangesEnabled: false,
    applicationTestEntitlementGuildIds: [],
    applicationTestEntitlementSkuIds: [],
    applicationTestEntitlementUserIds: [],
    applicationRoleConnectionMetadataChangesEnabled: false,
    announcementCrosspostChannelIds: [],
    announcementCrosspostsEnabled: false,
    announcementSubscriptionAuditEnabled: false,
    announcementSubscriptionChangesEnabled: false,
    announcementSubscriptionSourceChannelIds: [],
    announcementSubscriptionTargetChannelIds: [],
    allowedChannelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
    allowedGuildIds: [GUILD_ID],
    attachmentChannelIds: [],
    attachmentMaxBytes: 10 * 1_024 * 1_024,
    attachmentRootCount: 0,
    attachmentsEnabled: false,
    messageAttachmentEditChannelIds: [],
    messageAttachmentEditingEnabled: false,
    automodAlertChannelIds: [],
    automodAuditEnabled: false,
    automodChangesEnabled: false,
    automodGuildIds: [],
    banAuditEnabled: false,
    banAuditGuildIds: [],
    bulkBanAuditEnabled: false,
    bulkBanGuildIds: [],
    bulkBansEnabled: false,
    bulkMemberRoleChangesEnabled: false,
    bulkMemberRoleGuildIds: [],
    bulkMemberRoleCount: 0,
    channelCloneAuditEnabled: false,
    channelCloneGuildIds: [],
    channelCloneSourceIds: [],
    channelCloningEnabled: false,
    channelCreationEnabled: false,
    channelCreationGuildIds: [],
    channelInitialOverwritesEnabled: false,
    channelInitialOverwriteRoleIds: [],
    channelInitialOverwriteUserIds: [],
    channelDeletionAuditEnabled: false,
    channelDeletionIds: [],
    channelDeletionsEnabled: false,
    channelMetadataChangesEnabled: false,
    channelMetadataIds: [],
    channelOrderingAuditEnabled: false,
    channelOrderingChangesEnabled: false,
    channelOrderingGuildIds: [],
    componentLinkOrigins: [],
    deleteChannelIds: [CHANNEL_ID],
    deletionsEnabled: true,
    directMessageAttachmentsEnabled: false,
    directMessageAuditEnabled: false,
    directMessageDeletionEnabled: false,
    directMessageDeliveryEnabled: false,
    directMessageEditingEnabled: false,
    directMessageUserIds: [],
    embedMessageOrigins: [],
    componentMediaOrigins: [],
    richEmbedMessagesReady: false,
    embedMessageChannelIds: [],
    embedMessagesEnabled: false,
    forumPostChannelIds: [],
    forumPostsEnabled: false,
    forumTagAuditEnabled: false,
    forumTagChangesEnabled: false,
    forumTagChannelIds: [],
    gatewayEnabled: false,
    gatewayEventBufferSize: 100,
    guildScaffoldGuildIds: [],
    guildScaffoldsEnabled: false,
    guildSecurityAuditEnabled: false,
    guildSecurityGuildIds: [],
    publicTemplateAuditEnabled: false,
    publicTemplateSourceCount: 0,
    guildTemplateAuditEnabled: false,
    guildTemplateChangesEnabled: false,
    guildTemplateGuildIds: [],
    integrationAuditEnabled: false,
    integrationDeletionsEnabled: false,
    integrationGuildIds: [],
    integrationIds: [],
    guildExpressionAuditEnabled: false,
    guildExpressionChangesEnabled: false,
    guildExpressionCreationEnabled: false,
    guildExpressionGuildIds: [],
    guildExpressionRootCount: 0,
    guildIncidentAuditEnabled: false,
    guildIncidentChangesEnabled: false,
    guildIncidentGuildIds: [],
    guildProfileAuditEnabled: false,
    guildProfileChangesEnabled: false,
    guildProfileGuildIds: [],
    guildPruneAuditEnabled: false,
    guildPruneGuildIds: [],
    guildPruneIncludeRoleIds: [],
    guildPruneMaxMembers: 25,
    guildPrunesEnabled: false,
    guildCommunityAuditEnabled: false,
    guildCommunityChangesEnabled: false,
    guildCommunityGuildIds: [],
    guildFeatureAuditEnabled: false,
    guildFeatureChangesEnabled: false,
    guildFeatureGuildIds: [],
    guildDepartureGuildIds: [],
    guildDeparturesEnabled: false,
    guildSettingsAuditEnabled: false,
    guildSettingsChangesEnabled: false,
    guildSettingsGuildIds: [],
    scheduledEventAuditEnabled: false,
    scheduledEventChangesEnabled: false,
    scheduledEventCoverChangesEnabled: false,
    scheduledEventGuildIds: [],
    scheduledEventRootCount: 0,
    scheduledEventUserAuditEnabled: false,
    widgetImageUrlsEnabled: false,
    widgetImageGuildIds: [],
    stickerCatalogAuditEnabled: false,
    soundboardAuditEnabled: false,
    soundboardChangesEnabled: false,
    soundboardCreationEnabled: false,
    soundboardGuildIds: [],
    soundboardPlaybackChannelIds: [],
    soundboardPlaybackEnabled: false,
    soundboardPlaybackSourceGuildIds: [],
    soundboardRootCount: 0,
    stageChannelIds: [],
    stageEventIds: [],
    stageEventAssociationsEnabled: false,
    stageInstanceAuditEnabled: false,
    stageInstanceChangesEnabled: false,
    stageStartNotificationsEnabled: false,
    interactionChannelIds: [],
    interactionMaxWritesPerMinute: 10,
    interactionMinWriteIntervalMs: 500,
    interactionsEnabled: false,
    inviteAuditEnabled: false,
    inviteTargetAuditEnabled: false,
    inviteTargetChangesEnabled: false,
    inviteTargetChangeGuildIds: [],
    inviteTargetChangeChannelIds: [],
    inviteTargetUserIds: [],
    inviteTargetGuildIds: [],
    inviteCapabilityRootCount: 0,
    inviteCreationChannelIds: [],
    reusableInviteCreationEnabled: false,
    reusableInviteChannelIds: [],
    inviteCreationEnabled: false,
    eventInviteCreationEnabled: false,
    streamInviteCreationEnabled: false,
    embeddedAppInviteCreationEnabled: false,
    inviteTargetApplicationIds: [],
    inviteStreamUserIds: [],
    eventInviteGuildIds: [],
    eventInviteIds: [],
    inviteDeletionsEnabled: false,
    inviteGuildIds: [],
    inviteRoleAssignmentEnabled: false,
    inviteRoleIds: [],
    onboardingAuditEnabled: false,
    onboardingChangesEnabled: false,
    onboardingGuildIds: [],
    welcomeScreenAuditEnabled: false,
    welcomeScreenChangesEnabled: false,
    welcomeScreenGuildIds: [],
    widgetPublicExposureEnabled: false,
    widgetSettingsAuditEnabled: false,
    widgetSettingsChangesEnabled: false,
    widgetSettingsGuildIds: [],
    memberDirectoryEnabled: false,
    memberDirectoryGuildIds: [],
    nicknameChangesEnabled: false,
    nicknameGuildIds: [],
    otherMemberNicknameChangesEnabled: false,
    memberRoleChangesEnabled: false,
    memberRoleGuildIds: [],
    memberRoleCount: 0,
    memberVerificationChangesEnabled: false,
    memberVerificationGuildIds: [],
    stageSelfAuditEnabled: false,
    stageSelfChangesEnabled: false,
    stageParticipantAuditEnabled: false,
    stageParticipantChangesEnabled: false,
    memberVoiceAuditEnabled: false,
    memberVoiceChangesEnabled: false,
    memberVoiceChannelIds: [],
    memberVoiceGuildIds: [],
    crossGuildMessageForwardingEnabled: false,
    messageForwardingEnabled: false,
    messageForwardSourceChannelIds: [],
    messageForwardTargetChannelIds: [],
    nativeCommandChangesEnabled: false,
    nativeCommandName: "guildcontrol",
    nativeInteractionChannelIds: [],
    nativeInteractionGuildIds: [],
    nativeInteractionMaxPending: 25,
    nativeInteractionsEnabled: false,
    nativeInteractionTtlSeconds: 600,
    nativeInteractionUserIds: [],
    mentionUserCount: 0,
    userMentionMode: "disabled",
    mcpToolsets: [...MCP_TOOLSET_NAMES],
    mcpToolSurface: "full",
    mcpReadResponseMaxBytes: 1_048_576,
    permissionOverwriteChannelIds: [],
    permissionOverwritesEnabled: false,
    threadDiscoveryEnabled: false,
    threadIndexedSearchEnabled: false,
    threadDiscoveryGuildIds: [],
    threadDiscoveryChannelIds: [],
    channelTypeConversionsEnabled: false,
    channelTypeConversionGuildIds: [],
    channelTypeConversionChannelIds: [],
    guildChangeSetsEnabled: false,
    channelMoveSyncChangesEnabled: false,
    channelMoveSyncCategoryIds: [],
    permissionSyncChannelIds: [],
    permissionSyncsEnabled: false,
    protectedUserCount: 0,
    pinChannelIds: [],
    pinManagementEnabled: false,
    pollAuditEnabled: false,
    pollChannelIds: [],
    pollCreationEnabled: false,
    pollEndingEnabled: false,
    pollVoterAuditEnabled: false,
    reactionChannelIds: [],
    reactionModerationEnabled: false,
    reactionUserAuditEnabled: false,
    readChannelScope: "allowlist",
    readGuildScope: "allowlist",
    roleCreationEnabled: false,
    roleCreationGuildIds: [],
    everyonePermissionsEnabled: false,
    everyonePermissionGuildIds: [],
    roleConfigurationEnabled: false,
    roleConfigurationIds: [],
    roleDeletionAuditEnabled: false,
    roleDeletionIds: [],
    roleDeletionsEnabled: false,
    roleOrderingAuditEnabled: false,
    roleOrderingChangesEnabled: false,
    roleOrderingGuildIds: [],
    threadCreationEnabled: false,
    threadAuditEnabled: false,
    threadChangesEnabled: false,
    threadRetirementEnabled: false,
    threadRetirementIds: [],
    voiceDirectoryEnabled: false,
    voiceDirectoryGuildIds: [],
    voiceDirectoryChannelIds: [],
    threadMemberDirectoryEnabled: false,
    threadMemberDirectoryIds: [],
    roleNotificationsEnabled: false,
    broadcastNotificationsEnabled: false,
    roleNotificationGuildIds: [],
    roleNotificationChannelIds: [],
    roleNotificationRoleIds: [],
    broadcastNotificationGuildIds: [],
    broadcastNotificationChannelIds: [],
    threadGuildIds: [],
    threadIds: [],
    threadMemberUserIds: [],
    threadMessageWriteMode: "exact",
    threadParentIds: [],
    threadReadMode: "inherit",
    webhookAvatarsEnabled: false,
    webhookAvatarRootCount: 0,
    webhookAuditEnabled: false,
    webhookChannelIds: [],
    webhookGuildIds: [],
    webhookChangesEnabled: false,
    webhookCreationEnabled: false,
    webhookDeletionsEnabled: false,
    webhookThreadAuditEnabled: false,
    webhookThreadPublicationsEnabled: false,
    webhookThreadEditsEnabled: false,
    webhookThreadDeletionsEnabled: false,
    webhookThreadGuildIds: [],
    webhookThreadParentChannelIds: [],
    webhookThreadWebhookIds: [],
    webhookThreadIds: [],
    webhookPublicationThreadIds: [],
    webhookPostParentChannelIds: [],
    webhookThreadEditIds: [],
    webhookThreadDeleteIds: [],
    webhookMessageAuditEnabled: false,
    webhookMessageChannelIds: [],
    webhookMessageChangesEnabled: false,
    webhookMessageDeletionsEnabled: false,
    webhookMessageDeliveryEnabled: false,
  })
})

test("configuration and policy isolate AutoMod audit, changes, and alert channels", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      automodAudit: true,
      automodChanges: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      automodAlertChannelIds: [CHANNEL_ID],
      automodGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const scoped = new ScopePolicy(config)

  assert.equal(config.allowAutomodAudit, true)
  assert.equal(config.allowAutomodChanges, true)
  assert.deepEqual([...config.automodGuildIds], [GUILD_ID])
  assert.deepEqual([...config.automodAlertChannelIds], [CHANNEL_ID])
  scoped.assertAutomodAuditable(GUILD_ID)
  scoped.assertAutomodChangeAllowed(GUILD_ID)
  scoped.assertAutomodAlertChannelAllowed(CHANNEL_ID)
  assert.equal(scoped.automodAlertChannelAllowed(CHANNEL_ID), true)
  assert.equal(scoped.automodAlertChannelAllowed(OTHER_CHANNEL_ID), false)
  assert.throws(
    () => scoped.assertAutomodAuditable(OTHER_GUILD_ID),
    /configured read scope/,
  )
  assert.throws(
    () => scoped.assertAutomodAlertChannelAllowed(OTHER_CHANNEL_ID),
    /outside the AutoMod alert scope/,
  )
  const description = scoped.describe()
  assert.equal(description.automodAuditEnabled, true)
  assert.equal(description.automodChangesEnabled, true)
  assert.deepEqual(description.automodGuildIds, [GUILD_ID])
  assert.deepEqual(description.automodAlertChannelIds, [CHANNEL_ID])

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        automodChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.automodAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        automodGuildIds: [OTHER_GUILD_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        automodAlertChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
})

test("configuration and policy isolate guild expression audit, changes, and local creation roots", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "guildcontrol-config-expression-"))
  const root = await realpath(temporary)
  try {
    const config = loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        guildExpressionAudit: true,
        guildExpressionChanges: true,
      },
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        guildExpressionGuildIds: [GUILD_ID],
      },
      storage: {
        guildExpressionRoots: [root],
      },
    }, { homeDirectory: "/test/home" })
    const scoped = new ScopePolicy(config)

    assert.equal(config.allowGuildExpressionAudit, true)
    assert.equal(config.allowGuildExpressionChanges, true)
    assert.deepEqual([...config.guildExpressionGuildIds], [GUILD_ID])
    assert.deepEqual(config.guildExpressionRoots, [root])
    scoped.assertGuildExpressionAuditable(GUILD_ID)
    scoped.assertGuildExpressionChangeAllowed(GUILD_ID)
    assert.throws(
      () => scoped.assertGuildExpressionAuditable(OTHER_GUILD_ID),
      /configured read scope/,
    )
    const description = scoped.describe()
    assert.equal(description.guildExpressionAuditEnabled, true)
    assert.equal(description.guildExpressionChangesEnabled, true)
    assert.equal(description.guildExpressionCreationEnabled, true)
    assert.equal(description.guildExpressionRootCount, 1)
    assert.equal(JSON.stringify(description).includes(root), false)

    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        capabilities: {
          guildExpressionChanges: true,
        },
      }, { homeDirectory: "/test/home" }),
      /requires \$\.capabilities\.guildExpressionAudit/,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        readScope: {
          guildIds: [GUILD_ID],
        },
        scopes: {
          guildExpressionGuildIds: [OTHER_GUILD_ID],
        },
      }, { homeDirectory: "/test/home" }),
      /must be a subset/,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        storage: {
          guildExpressionRoots: ["relative/path"],
        },
      }, { homeDirectory: "/test/home" }),
      ConfigurationError,
    )
  } finally {
    await rm(temporary, { force: true, recursive: true })
  }
})

test("configuration and policy bind application emojis to pinned identity and local roots", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "guildcontrol-config-application-emoji-"))
  const root = await realpath(temporary)
  try {
    const config = loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        applicationEmojiAudit: true,
        applicationEmojiChanges: true,
      },
      identity: {
        applicationId: "900000000000000001",
        botId: "900000000000000002",
      },
      storage: {
        applicationEmojiRoots: [root],
      },
    }, { homeDirectory: "/test/home" })
    const scoped = new ScopePolicy(config)

    assert.equal(config.allowApplicationEmojiAudit, true)
    assert.equal(config.allowApplicationEmojiChanges, true)
    assert.deepEqual(config.applicationEmojiRoots, [root])
    scoped.assertApplicationEmojiAuditable()
    scoped.assertApplicationEmojiChangeAllowed()
    const description = scoped.describe()
    assert.equal(description.applicationEmojiAuditEnabled, true)
    assert.equal(description.applicationEmojiChangesEnabled, true)
    assert.equal(description.applicationEmojiCreationEnabled, true)
    assert.equal(description.applicationEmojiRootCount, 1)
    assert.equal(JSON.stringify(description).includes(root), false)

    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        capabilities: {
          applicationEmojiChanges: true,
        },
      }, { homeDirectory: "/test/home" }),
      /requires \$\.capabilities\.applicationEmojiAudit/,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        storage: {
          applicationEmojiRoots: ["relative/path"],
        },
      }, { homeDirectory: "/test/home" }),
      ConfigurationError,
    )
  } finally {
    await rm(temporary, { force: true, recursive: true })
  }
})

test("configuration and policy isolate additive application intent changes", () => {
  const enabled = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      applicationIntentChanges: true,
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(enabled)

  assert.equal(enabled.allowApplicationIntentChanges, true)
  assert.equal(policy.describe().applicationIntentChangesEnabled, true)
  assert.doesNotThrow(() => policy.assertApplicationIntentChangeAllowed())

  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))
  assert.equal(disabled.describe().applicationIntentChangesEnabled, false)
  assert.throws(
    () => disabled.assertApplicationIntentChangeAllowed(),
    /privileged-intent changes are disabled/,
  )
})

test("configuration and policy isolate bot-profile reads, changes, and image roots", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "guildcontrol-config-bot-profile-"))
  const root = await realpath(temporary)
  try {
    const config = loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        botProfileAudit: true,
        botProfileChanges: true,
      },
      storage: {
        botProfileRoots: [root],
      },
    }, { homeDirectory: "/test/home" })
    const policy = new ScopePolicy(config)

    assert.equal(config.allowBotProfileAudit, true)
    assert.equal(config.allowBotProfileChanges, true)
    assert.deepEqual(config.botProfileRoots, [root])
    policy.assertBotProfileAuditable()
    policy.assertBotProfileChangeAllowed()
    const description = policy.describe()
    assert.equal(description.botProfileAuditEnabled, true)
    assert.equal(description.botProfileChangesEnabled, true)
    assert.equal(description.botProfileImageReplacementEnabled, true)
    assert.equal(description.botProfileRootCount, 1)
    assert.equal(JSON.stringify(description).includes(root), false)

    const clearOnly = new ScopePolicy(loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        botProfileAudit: true,
        botProfileChanges: true,
      },
    }, { homeDirectory: "/test/home" }))
    clearOnly.assertBotProfileChangeAllowed()
    assert.equal(clearOnly.describe().botProfileImageReplacementEnabled, false)

    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        capabilities: {
          botProfileChanges: true,
        },
      }, { homeDirectory: "/test/home" }),
      /requires \$\.capabilities\.botProfileAudit/u,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        storage: {
          botProfileRoots: ["relative/path"],
        },
      }, { homeDirectory: "/test/home" }),
      ConfigurationError,
    )
  } finally {
    await rm(temporary, { force: true, recursive: true })
  }
})

test("configuration and policy isolate soundboard audit, changes, and local audio roots", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "guildcontrol-config-soundboard-"))
  const root = await realpath(temporary)
  try {
    const config = loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        soundboardAudit: true,
        soundboardChanges: true,
      },
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        soundboardGuildIds: [GUILD_ID],
      },
      storage: {
        soundboardRoots: [root],
      },
    }, { homeDirectory: "/test/home" })
    const scoped = new ScopePolicy(config)

    assert.equal(config.allowSoundboardAudit, true)
    assert.equal(config.allowSoundboardChanges, true)
    assert.deepEqual([...config.soundboardGuildIds], [GUILD_ID])
    assert.deepEqual(config.soundboardRoots, [root])
    scoped.assertSoundboardAuditEnabled()
    scoped.assertSoundboardAuditable(GUILD_ID)
    scoped.assertSoundboardChangeAllowed(GUILD_ID)
    assert.throws(
      () => scoped.assertSoundboardAuditable(OTHER_GUILD_ID),
      /configured read scope/,
    )
    const description = scoped.describe()
    assert.equal(description.soundboardAuditEnabled, true)
    assert.equal(description.soundboardChangesEnabled, true)
    assert.equal(description.soundboardCreationEnabled, true)
    assert.equal(description.soundboardRootCount, 1)
    assert.equal(JSON.stringify(description).includes(root), false)

    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        capabilities: {
          soundboardChanges: true,
        },
      }, { homeDirectory: "/test/home" }),
      /requires \$\.capabilities\.soundboardAudit/,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        readScope: {
          guildIds: [GUILD_ID],
        },
        scopes: {
          soundboardGuildIds: [OTHER_GUILD_ID],
        },
      }, { homeDirectory: "/test/home" }),
      /must be a subset/,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        storage: {
          soundboardRoots: ["relative/path"],
        },
      }, { homeDirectory: "/test/home" }),
      ConfigurationError,
    )
  } finally {
    await rm(temporary, { force: true, recursive: true })
  }
})

test("configuration and policy isolate guarded soundboard playback to exact channels and sources", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      soundboardPlayback: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID],
      guildIds: [GUILD_ID, OTHER_GUILD_ID],
    },
    scopes: {
      soundboardPlaybackChannelIds: [CHANNEL_ID],
      soundboardPlaybackSourceGuildIds: [GUILD_ID],
    },
  }, { homeDirectory: "/test/home" })
  const scoped = new ScopePolicy(config)

  assert.equal(config.allowSoundboardPlayback, true)
  assert.deepEqual([...config.soundboardPlaybackChannelIds], [CHANNEL_ID])
  assert.deepEqual([...config.soundboardPlaybackSourceGuildIds], [GUILD_ID])
  scoped.assertSoundboardPlaybackChannelIdAllowed(CHANNEL_ID)
  scoped.assertSoundboardPlaybackSourceGuildAllowed(GUILD_ID)
  assert.equal(scoped.assertSoundboardPlaybackChannel(channel({
    type: DISCORD_CHANNEL_TYPES.voice,
  })), GUILD_ID)
  assert.throws(
    () => scoped.assertSoundboardPlaybackChannel(channel({ type: DISCORD_CHANNEL_TYPES.stageVoice })),
    /ordinary voice channel/,
  )
  assert.throws(
    () => scoped.assertSoundboardPlaybackChannelIdAllowed(OTHER_CHANNEL_ID),
    /outside the soundboard playback scope/,
  )
  assert.throws(
    () => scoped.assertSoundboardPlaybackSourceGuildAllowed(OTHER_GUILD_ID),
    /outside the soundboard playback source scope/,
  )
  assert.deepEqual(scoped.describe().soundboardPlaybackChannelIds, [CHANNEL_ID])
  assert.equal(scoped.describe().soundboardPlaybackEnabled, true)
  assert.deepEqual(scoped.describe().soundboardPlaybackSourceGuildIds, [GUILD_ID])

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: { soundboardPlayback: true },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.scopes\.soundboardPlaybackChannelIds/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: { channelIds: [CHANNEL_ID] },
      scopes: { soundboardPlaybackChannelIds: [OTHER_CHANNEL_ID] },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: { guildIds: [GUILD_ID] },
      scopes: { soundboardPlaybackSourceGuildIds: [OTHER_GUILD_ID] },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
})

test("configuration and policy isolate scheduled event audit, changes, and cover roots", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "guildcontrol-config-event-"))
  const root = await realpath(temporary)
  try {
    const config = loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        scheduledEventAudit: true,
        scheduledEventChanges: true,
        scheduledEventUserAudit: true,
      },
      readScope: {
        guildIds: [GUILD_ID],
      },
      scopes: {
        scheduledEventGuildIds: [GUILD_ID],
      },
      storage: {
        scheduledEventRoots: [root],
      },
    }, { homeDirectory: "/test/home" })
    const scoped = new ScopePolicy(config)

    assert.equal(config.allowScheduledEventAudit, true)
    assert.equal(config.allowScheduledEventChanges, true)
    assert.equal(config.allowScheduledEventUserAudit, true)
    assert.deepEqual([...config.scheduledEventGuildIds], [GUILD_ID])
    assert.deepEqual(config.scheduledEventRoots, [root])
    scoped.assertScheduledEventAuditable(GUILD_ID)
    scoped.assertScheduledEventChangeAllowed(GUILD_ID)
    scoped.assertScheduledEventUsersAuditable(GUILD_ID)
    assert.throws(
      () => scoped.assertScheduledEventAuditable(OTHER_GUILD_ID),
      /configured read scope/,
    )
    const description = scoped.describe()
    assert.equal(description.scheduledEventAuditEnabled, true)
    assert.equal(description.scheduledEventChangesEnabled, true)
    assert.equal(description.scheduledEventCoverChangesEnabled, true)
    assert.equal(description.scheduledEventRootCount, 1)
    assert.equal(description.scheduledEventUserAuditEnabled, true)
    assert.equal(JSON.stringify(description).includes(root), false)

    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        capabilities: {
          scheduledEventChanges: true,
        },
      }, { homeDirectory: "/test/home" }),
      /requires \$\.capabilities\.scheduledEventAudit/,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        capabilities: {
          scheduledEventUserAudit: true,
        },
      }, { homeDirectory: "/test/home" }),
      /requires \$\.capabilities\.scheduledEventAudit/,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        readScope: {
          guildIds: [GUILD_ID],
        },
        scopes: {
          scheduledEventGuildIds: [OTHER_GUILD_ID],
        },
      }, { homeDirectory: "/test/home" }),
      /must be a subset/,
    )
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        storage: {
          scheduledEventRoots: ["relative/path"],
        },
      }, { homeDirectory: "/test/home" }),
      ConfigurationError,
    )
  } finally {
    await rm(temporary, { force: true, recursive: true })
  }
})

test("configuration and policy isolate Stage instances to exact channels", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      stageInstanceAudit: true,
      stageInstanceChanges: true,
      stageStartNotifications: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      stageChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)
  const stageChannel = channel({ type: DISCORD_CHANNEL_TYPES.stageVoice })

  assert.equal(config.allowStageInstanceAudit, true)
  assert.equal(config.allowStageInstanceChanges, true)
  assert.equal(config.allowStageStartNotifications, true)
  assert.deepEqual([...config.stageChannelIds], [CHANNEL_ID])
  assert.deepEqual(policy.stageInstanceAuditChannelIds(), [CHANNEL_ID])
  assert.equal(policy.assertStageInstanceAuditable(stageChannel), GUILD_ID)
  assert.equal(policy.assertStageInstanceChangeAllowed(stageChannel, true), GUILD_ID)
  assert.throws(
    () => policy.assertStageInstanceAuditable(channel()),
    /requires an exact Stage channel/,
  )
  assert.throws(
    () => policy.assertStageInstanceAuditable(channel({
      id: OTHER_CHANNEL_ID,
      type: DISCORD_CHANNEL_TYPES.stageVoice,
    })),
    /outside the Stage-instance scope/,
  )
  const description = policy.describe()
  assert.deepEqual(description.stageChannelIds, [CHANNEL_ID])
  assert.equal(description.stageInstanceAuditEnabled, true)
  assert.equal(description.stageInstanceChangesEnabled, true)
  assert.equal(description.stageStartNotificationsEnabled, true)

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        stageInstanceChanges: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.stageInstanceAudit/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        stageInstanceAudit: true,
        stageStartNotifications: true,
      },
    }, { homeDirectory: "/test/home" }),
    /requires \$\.capabilities\.stageInstanceChanges/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        stageChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /must be a subset/,
  )
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        stageChannelIds: Array.from(
          { length: CONNECTOR_LIMITS.stageInstanceChannels + 1 },
          (_, index) => String(500000000000000000n + BigInt(index)),
        ),
      },
    }, { homeDirectory: "/test/home" }),
    /at most 25 unique IDs/,
  )
})

test("configuration and policy isolate local attachments to exact channels and roots", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "guildcontrol-config-attachment-"))
  const root = await realpath(temporary)
  try {
    const linkedTarget = join(root, "linked-target")
    const linkedRoot = join(root, "linked-root")
    await mkdir(linkedTarget)
    await symlink(linkedTarget, linkedRoot)
    const config = loadConnectorConfig({
      token: TOKEN,
      capabilities: {
        attachments: true,
      },
      limits: {
        attachmentMaxBytes: 2048,
      },
      readScope: {
        channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
        guildIds: [GUILD_ID],
      },
      scopes: {
        attachmentChannelIds: [CHANNEL_ID],
      },
      storage: {
        attachmentRoots: [root],
      },
    }, { homeDirectory: "/test/home" })
    const policy = new ScopePolicy(config)

    assert.equal(config.allowAttachments, true)
    assert.deepEqual([...config.attachmentChannelIds], [CHANNEL_ID])
    assert.deepEqual(config.attachmentRoots, [root])
    assert.equal(config.attachmentMaxBytes, 2_048)
    assert.equal(policy.assertChannelAttachmentAllowed(channel()), GUILD_ID)
    assert.throws(
      () => policy.assertChannelAttachmentAllowed(channel({ id: OTHER_CHANNEL_ID })),
      /outside the attachment scope/,
    )
    const description = policy.describe()
    assert.equal(description.attachmentsEnabled, true)
    assert.equal(description.attachmentRootCount, 1)
    assert.equal(JSON.stringify(description).includes(root), false)

    for (const environment of [
      {
        scopes: {
          attachmentChannelIds: ["999999999999999999"],
        },
      },
      {
        limits: {
          attachmentMaxBytes: 10 * 1_024 * 1_024 + 1,
        },
      },
      {
        storage: {
          attachmentRoots: ["relative/path"],
        },
      },
      {
        storage: {
          attachmentRoots: ["[not-json"],
        },
      },
      {
        storage: {
          attachmentRoots: [root, root],
        },
      },
      {
        storage: {
          attachmentRoots: [linkedRoot],
        },
      },
      {
        storage: {
          attachmentRoots: [`${root}/`],
        },
      },
      {
        storage: {
          attachmentRoots: ["/"],
        },
      },
    ]) {
      assert.throws(
        () => loadConnectorConfig({
          token: TOKEN,
          ...environment,
          readScope: {
            channelIds: [CHANNEL_ID],
          },
        }, { homeDirectory: "/test/home" }),
        ConfigurationError,
      )
    }
  } finally {
    await rm(temporary, { force: true, recursive: true })
  }
})

test("scope policy requires exact interaction channels and exact notification users", () => {
  const policy = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      interactions: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      componentLinkOrigins: ["https://docs.example.com"],
      interactionChannelIds: [OTHER_CHANNEL_ID],
      mentionUserIds: [USER_ID],
    },
  }, { homeDirectory: "/test/home" }))

  assert.equal(policy.assertChannelInteractable(channel({ id: OTHER_CHANNEL_ID })), GUILD_ID)
  assert.throws(
    () => policy.assertChannelInteractable(channel()),
    /outside the interaction scope/,
  )
  policy.assertNotificationUsers([USER_ID])
  assert.equal(policy.describe().userMentionMode, "allowlist")
  assert.throws(
    () => policy.assertNotificationUsers(["400000000000000002"]),
    /outside the notification scope/,
  )
  const disabled = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    notifications: { userMentions: "disabled" },
  }, { homeDirectory: "/test/home" }))
  assert.throws(
    () => disabled.assertNotificationUsers([USER_ID]),
    /notifications are disabled/,
  )
  assert.deepEqual(disabled.notificationAuthorization([]), {
    allowlistedUserIds: [],
    authorization: "direct",
    reviewedUserIds: [],
  })
  const reviewed = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    notifications: { userMentions: "reviewed" },
    scopes: { mentionUserIds: [USER_ID] },
  }, { homeDirectory: "/test/home" }))
  assert.deepEqual(
    reviewed.notificationAuthorization([USER_ID, "400000000000000002"]),
    {
      allowlistedUserIds: [USER_ID],
      authorization: "reviewed",
      reviewedUserIds: ["400000000000000002"],
    },
  )
  assert.throws(
    () => reviewed.assertNotificationUsers(["400000000000000002"]),
    /requires signed interactive notification review/,
  )
  policy.assertComponentLinkOrigins(["https://docs.example.com"])
  assert.throws(
    () => policy.assertComponentLinkOrigins(["https://example.com"]),
    /outside the exact configured origin scope/,
  )
})

test("scope policy inherits parent read scope for threads but keeps deletion exact-ID gated", () => {
  const config = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      deletions: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      deleteChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)
  const thread = channel({
    id: OTHER_CHANNEL_ID,
    parent_id: CHANNEL_ID,
    type: 11,
  })

  assert.equal(policy.assertChannelReadable(thread), GUILD_ID)
  assert.deepEqual(policy.filterChannels([channel(), thread]), [channel(), thread])
  assert.equal(policy.describe().threadReadMode, "inherit")
  assert.throws(
    () => policy.assertChannelDeletable(thread),
    /outside the deletion scope/,
  )

  const ordinaryChild = channel({
    id: "200000000000000003",
    parent_id: CHANNEL_ID,
    type: DISCORD_CHANNEL_TYPES.text,
  })
  assert.throws(
    () => policy.assertChannelReadable(ordinaryChild),
    /outside the configured read scope/,
  )

  const exact = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    readScope: {
      channelIds: [CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    threads: { reads: "exact" },
  }, { homeDirectory: "/test/home" }))
  assert.equal(exact.describe().threadReadMode, "exact")
  assert.throws(
    () => exact.assertChannelReadable(thread),
    /outside the configured read scope/,
  )
})

test("scope policy limits parent-inherited writes to message publication", () => {
  const policy = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      deletions: true,
      interactions: true,
      threadAudit: true,
      threadChanges: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID],
      guildIds: [GUILD_ID],
    },
    scopes: {
      deleteChannelIds: [CHANNEL_ID],
      interactionChannelIds: [CHANNEL_ID],
      threadGuildIds: [GUILD_ID],
      threadIds: [CHANNEL_ID],
    },
    threads: {
      messageWrites: "inherit",
      reads: "inherit",
    },
  }, { homeDirectory: "/test/home" }))
  const child = channel({
    id: OTHER_CHANNEL_ID,
    parent_id: CHANNEL_ID,
    type: DISCORD_CHANNEL_TYPES.publicThread,
  })

  assert.equal(policy.assertChannelMessagePublishable(child), GUILD_ID)
  assert.throws(
    () => policy.assertChannelInteractable(child),
    /outside the interaction scope/,
  )
  assert.throws(
    () => policy.assertChannelDeletable(child),
    /outside the deletion scope/,
  )
  assert.throws(
    () => policy.assertThreadChangeAllowed(GUILD_ID, child.id),
    /outside the thread-governance scope/,
  )
})

test("scope policy attenuates native search to exact configured channel IDs", () => {
  const thirdChannelId = "200000000000000003"
  const scoped = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
    readScope: {
      channelIds: [OTHER_CHANNEL_ID, CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" }))
  const open = new ScopePolicy(loadConnectorConfig({
    token: TOKEN,
  }, { homeDirectory: "/test/home" }))

  assert.deepEqual(
    scoped.constrainSearchChannelIds(undefined, 500),
    [CHANNEL_ID, OTHER_CHANNEL_ID],
  )
  assert.deepEqual(
    scoped.constrainSearchChannelIds([OTHER_CHANNEL_ID], 500),
    [OTHER_CHANNEL_ID],
  )
  assert.throws(
    () => scoped.constrainSearchChannelIds([thirdChannelId], 500),
    /outside the exact configured search scope/,
  )
  assert.throws(
    () => scoped.constrainSearchChannelIds(undefined, 1),
    /provide an exact subset/,
  )
  assert.equal(open.constrainSearchChannelIds(undefined, 500), undefined)
  assert.deepEqual(
    open.constrainSearchChannelIds([thirdChannelId], 500),
    [thirdChannelId],
  )
})

test("configuration and policy isolate reaction identities and moderation to exact channels", () => {
  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      readScope: {
        channelIds: [CHANNEL_ID],
      },
      scopes: {
        reactionChannelIds: [OTHER_CHANNEL_ID],
      },
    }, { homeDirectory: "/test/home" }),
    /\$\.scopes\.reactionChannelIds must be a subset/,
  )
  for (const capability of [
    "reactionUserAudit",
    "reactionModeration",
  ]) {
    assert.throws(
      () => loadConnectorConfig({
        token: TOKEN,
        capabilities: {
          [capability]: true,
        },
      }, { homeDirectory: "/test/home" }),
      /exact reaction-channel allowlist/,
    )
  }

  const auditConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      reactionUserAudit: true,
    },
    readScope: {
      channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID],
    },
    scopes: {
      reactionChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const auditPolicy = new ScopePolicy(auditConfig)
  assert.equal(auditPolicy.assertChannelReactionAuditable(channel()), GUILD_ID)
  assert.throws(
    () => auditPolicy.assertChannelReactionAuditable(channel({ id: OTHER_CHANNEL_ID })),
    /outside the reaction scope/,
  )
  assert.throws(
    () => auditPolicy.assertChannelReactionModeratable(channel()),
    /reaction moderation is disabled/,
  )
  assert.equal(auditPolicy.describe().reactionUserAuditEnabled, true)
  assert.equal(auditPolicy.describe().reactionModerationEnabled, false)

  const moderationConfig = loadConnectorConfig({
    token: TOKEN,
    capabilities: {
      reactionModeration: true,
    },
    identity: {
      applicationId: "300000000000000001",
      botId: "300000000000000002",
    },
    readScope: {
      channelIds: [CHANNEL_ID],
    },
    scopes: {
      reactionChannelIds: [CHANNEL_ID],
    },
  }, { homeDirectory: "/test/home" })
  const moderationPolicy = new ScopePolicy(moderationConfig)
  assert.equal(
    moderationPolicy.assertChannelReactionModeratable(channel()),
    GUILD_ID,
  )
  assert.equal(moderationPolicy.describe().reactionModerationEnabled, true)
  assert.equal(moderationPolicy.describe().reactionUserAuditEnabled, false)
  assert.deepEqual(moderationPolicy.describe().reactionChannelIds, [CHANNEL_ID])

  assert.throws(
    () => loadConnectorConfig({
      token: TOKEN,
      scopes: {
        reactionChannelIds: Array.from(
          { length: CONNECTOR_LIMITS.reactionChannelAllowlist + 1 },
          (_, index) => String(600000000000000000n + BigInt(index)),
        ),
      },
    }, { homeDirectory: "/test/home" }),
    /at most 100 unique IDs/,
  )
})

test("deliberate role and broadcast notifications require independent exact authority", () => {
  const base = {
    token: TOKEN,
    readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID] },
    scopes: {
      roleNotificationGuildIds: [GUILD_ID], roleNotificationChannelIds: [CHANNEL_ID], roleNotificationRoleIds: [ROLE_ID],
      broadcastNotificationGuildIds: [GUILD_ID], broadcastNotificationChannelIds: [OTHER_CHANNEL_ID],
    },
  }
  const roles = { kind: "roles" as const, roleIds: [ROLE_ID] }
  const disabled = new ScopePolicy(loadConnectorConfig(base, { homeDirectory: "/test/home" }))
  assert.throws(() => disabled.assertBroadcastMessageAllowed(channel(), roles), /disabled/u)
  const roleOnly = new ScopePolicy(loadConnectorConfig({ ...base, capabilities: { roleNotifications: true } }, { homeDirectory: "/test/home" }))
  assert.equal(roleOnly.assertBroadcastMessageAllowed(channel(), roles), GUILD_ID)
  assert.throws(() => roleOnly.assertBroadcastMessageAllowed(channel(), { kind: "everyone" }), /disabled/u)
  assert.throws(() => roleOnly.assertBroadcastMessageAllowed(channel({ id: OTHER_CHANNEL_ID }), roles), /scope/u)
  assert.throws(() => roleOnly.assertBroadcastMessageAllowed(channel(), { kind: "roles", roleIds: [OTHER_ROLE_ID] }), /scope/u)
  assert.throws(() => roleOnly.assertBroadcastMessageAllowed(channel(), { kind: "roles", roleIds: [GUILD_ID] }), /everyone|scope/u)
  const broadcastOnly = new ScopePolicy(loadConnectorConfig({ ...base, capabilities: { broadcastNotifications: true } }, { homeDirectory: "/test/home" }))
  for (const kind of ["everyone", "here"] as const) {
    assert.equal(broadcastOnly.assertBroadcastMessageAllowed(channel({ id: OTHER_CHANNEL_ID }), { kind }), GUILD_ID)
    assert.throws(() => broadcastOnly.assertBroadcastMessageAllowed(channel(), { kind }), /scope/u)
  }
  assert.throws(() => broadcastOnly.assertBroadcastMessageAllowed(channel(), roles), /disabled/u)
  assert.throws(() => broadcastOnly.assertBroadcastMessageAllowed(channel({ id: OTHER_CHANNEL_ID, type: DISCORD_CHANNEL_TYPES.publicThread }), { kind: "here" }), /direct|type/u)
  for (const scopes of [{ roleNotificationGuildIds: [OTHER_GUILD_ID] }, { broadcastNotificationChannelIds: [ROLE_ID] }]) {
    assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, ...scopes } }, { homeDirectory: "/test/home" }), /subset/u)
  }
})

test("thread-member directory needs separate discovery authority within exact audit scope", () => {
  const base = { token: TOKEN, capabilities: { threadAudit: true },
    readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID] },
    scopes: { threadGuildIds: [GUILD_ID], threadIds: [CHANNEL_ID, OTHER_CHANNEL_ID] } }
  const ordinary = new ScopePolicy(loadConnectorConfig(base, { homeDirectory: "/test/home" }))
  assert.throws(() => ordinary.assertThreadMemberDirectoryAllowed(GUILD_ID, CHANNEL_ID), /disabled/u)
  const enabled = new ScopePolicy(loadConnectorConfig({ ...base, capabilities: { ...base.capabilities, threadMemberDirectory: true },
    scopes: { ...base.scopes, threadMemberDirectoryIds: [CHANNEL_ID] } }, { homeDirectory: "/test/home" }))
  enabled.assertThreadMemberDirectoryAllowed(GUILD_ID, CHANNEL_ID)
  assert.equal(enabled.describe().threadMemberDirectoryEnabled, true)
  assert.throws(() => enabled.assertThreadMemberDirectoryAllowed(GUILD_ID, OTHER_CHANNEL_ID), /scope/u)
  assert.throws(() => enabled.assertThreadMemberDirectoryAllowed(OTHER_GUILD_ID, CHANNEL_ID), /scope/u)
  assert.throws(() => loadConnectorConfig({ ...base, capabilities: { threadMemberDirectory: true } }, { homeDirectory: "/test/home" }), /requires thread audit/u)
  assert.throws(() => loadConnectorConfig({ ...base, scopes: { threadGuildIds: [GUILD_ID], threadIds: [CHANNEL_ID], threadMemberDirectoryIds: [OTHER_CHANNEL_ID] } }, { homeDirectory: "/test/home" }), /subset/u)
})

test("finite voice directory requires independent exact guild and channel scope", () => {
  const base = { token: TOKEN, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID] },
    scopes: { voiceDirectoryGuildIds: [GUILD_ID], voiceDirectoryChannelIds: [CHANNEL_ID] } }
  const disabled = new ScopePolicy(loadConnectorConfig(base, { homeDirectory: "/test/home" }))
  assert.throws(() => disabled.assertVoiceDirectoryAllowed(GUILD_ID, CHANNEL_ID), /disabled/u)
  const config = loadConnectorConfig({ ...base, capabilities: { voiceDirectory: true } }, { homeDirectory: "/test/home" })
  const policy = new ScopePolicy(config)
  policy.assertVoiceDirectoryAllowed(GUILD_ID, CHANNEL_ID)
  assert.equal(config.allowGateway, false)
  assert.equal(policy.describe().voiceDirectoryEnabled, true)
  assert.deepEqual(policy.describe().voiceDirectoryChannelIds, [CHANNEL_ID])
  assert.throws(() => policy.assertVoiceDirectoryAllowed(GUILD_ID, OTHER_CHANNEL_ID), /scope/u)
  assert.throws(() => policy.assertVoiceDirectoryAllowed(OTHER_GUILD_ID, CHANNEL_ID), /scope/u)
  for (const scopes of [{ voiceDirectoryGuildIds: [OTHER_GUILD_ID] }, { voiceDirectoryChannelIds: [ROLE_ID] }]) {
    assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, ...scopes } }, { homeDirectory: "/test/home" }), /subset/u)
  }
})

test("guild-specific bot presentation has independent exact guild authority and owned roots", async (context) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-guild-bot-policy-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  const base = { token: TOKEN, readScope: { guildIds: [GUILD_ID] }, scopes: { guildBotProfileGuildIds: [GUILD_ID] } }
  const disabled = new ScopePolicy(loadConnectorConfig(base))
  assert.throws(() => disabled.assertGuildBotProfileAuditable(GUILD_ID), PolicyError)
  const globalOnly = new ScopePolicy(loadConnectorConfig({ ...base, capabilities: { botProfileAudit: true, botProfileChanges: true } }))
  assert.throws(() => globalOnly.assertGuildBotProfileChangeAllowed(GUILD_ID), PolicyError)
  const config = loadConnectorConfig({ ...base, capabilities: { guildBotProfileAudit: true, guildBotProfileChanges: true }, storage: { guildBotProfileRoots: [root] } })
  assert.deepEqual(config.guildBotProfileRoots, [root])
  const policy = new ScopePolicy(config)
  assert.doesNotThrow(() => policy.assertGuildBotProfileAuditable(GUILD_ID))
  assert.doesNotThrow(() => policy.assertGuildBotProfileChangeAllowed(GUILD_ID))
  assert.throws(() => policy.assertGuildBotProfileChangeAllowed(OTHER_GUILD_ID), PolicyError)
  assert.throws(() => loadConnectorConfig({ ...base, capabilities: { guildBotProfileChanges: true } }))
  assert.throws(() => loadConnectorConfig({ ...base, capabilities: { guildBotProfileAudit: true }, scopes: { guildBotProfileGuildIds: [OTHER_GUILD_ID] } }))
})

test("guild server media needs independent exact write scope and local owned roots", async (context) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-guild-media-policy-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  const base = {
    token: TOKEN, readScope: { guildIds: [GUILD_ID] },
    scopes: { guildProfileGuildIds: [GUILD_ID], guildMediaGuildIds: [GUILD_ID] },
  }
  const textOnly = new ScopePolicy(loadConnectorConfig({
    ...base, capabilities: { guildProfileAudit: true, guildProfileChanges: true },
  }))
  assert.throws(() => textOnly.assertGuildMediaChangeAllowed(GUILD_ID), PolicyError)
  const config = loadConnectorConfig({ ...base,
    capabilities: { guildProfileAudit: true, guildMediaChanges: true },
    storage: { guildMediaRoots: [root] },
  })
  const policy = new ScopePolicy(config)
  assert.deepEqual(config.guildMediaRoots, [root])
  assert.equal(config.allowGuildProfileChanges, false)
  assert.doesNotThrow(() => policy.assertGuildMediaChangeAllowed(GUILD_ID))
  assert.throws(() => policy.assertGuildMediaChangeAllowed(OTHER_GUILD_ID), PolicyError)
  assert.equal(policy.describe().guildMediaChangesEnabled, true)
  assert.deepEqual(policy.describe().guildMediaGuildIds, [GUILD_ID])
  assert.equal(policy.describe().guildMediaRootCount, 1)
  assert.throws(() => loadConnectorConfig({ ...base, capabilities: { guildMediaChanges: true } }))
  assert.throws(() => loadConnectorConfig({ ...base, scopes: { guildMediaGuildIds: [GUILD_ID] } }), /subset/u)
  assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, guildMediaGuildIds: [OTHER_GUILD_ID] } }), /subset/u)
  for (const guildId of ["0", `0${GUILD_ID}`]) {
    assert.throws(() => loadConnectorConfig({ token: TOKEN,
      readScope: { guildIds: [guildId] }, scopes: { guildProfileGuildIds: [guildId], guildMediaGuildIds: [guildId] },
    }), /canonical positive/u)
  }
})

test("standard sticker catalog authority is independent of guild expression and soundboard scopes", () => {
  const disabled = new ScopePolicy(loadConnectorConfig({ token: TOKEN }))
  assert.throws(() => disabled.assertStickerCatalogAuditable(), PolicyError)
  assert.equal(disabled.describe().stickerCatalogAuditEnabled, false)
  const enabled = new ScopePolicy(loadConnectorConfig({ token: TOKEN, capabilities: { stickerCatalogAudit: true } }))
  assert.doesNotThrow(() => enabled.assertStickerCatalogAuditable())
  assert.equal(enabled.describe().stickerCatalogAuditEnabled, true)
  assert.throws(() => enabled.assertGuildExpressionAuditable(GUILD_ID), PolicyError)
  assert.throws(() => enabled.assertSoundboardAuditable(GUILD_ID), PolicyError)
})

test("webhook default avatar authority requires its own gate and exact action scope", async context => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-avatar-policy-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  const disabled = new ScopePolicy(loadConnectorConfig({ token: TOKEN, capabilities: { webhookAudit: true, webhookChanges: true }, scopes: { webhookChannelIds: [CHANNEL_ID] } }))
  assert.throws(() => disabled.assertChannelWebhookAvatarChangeable(CHANNEL_ID), PolicyError)
  assert.equal(disabled.describe().webhookAvatarsEnabled, false)
  const config = loadConnectorConfig({ token: TOKEN, capabilities: { webhookAudit: true, webhookChanges: true, webhookAvatars: true }, scopes: { webhookChannelIds: [CHANNEL_ID] }, storage: { webhookAvatarRoots: [root] } })
  const policy = new ScopePolicy(config)
  assert.deepEqual(config.webhookAvatarRoots, [root])
  assert.doesNotThrow(() => policy.assertChannelWebhookAvatarChangeable(CHANNEL_ID))
  assert.throws(() => policy.assertChannelWebhookAvatarChangeable(OTHER_CHANNEL_ID), PolicyError)
  assert.throws(() => policy.assertChannelWebhookAvatarCreatable(CHANNEL_ID), PolicyError)
  assert.equal(policy.describe().webhookAvatarRootCount, 1)
  assert.equal(policy.describe().webhookAvatarsEnabled, true)
  const clearOnly = loadConnectorConfig({ token: TOKEN, capabilities: { webhookAudit: true, webhookChanges: true, webhookAvatars: true }, scopes: { webhookChannelIds: [CHANNEL_ID] } })
  assert.deepEqual(clearOnly.webhookAvatarRoots, [])
  assert.doesNotThrow(() => new ScopePolicy(clearOnly).assertChannelWebhookAvatarChangeable(CHANNEL_ID))
  assert.throws(() => loadConnectorConfig({ token: TOKEN, capabilities: { webhookAvatars: true } }), /webhookAudit/u)
})


test("initial channel overwrite authority has separate exact principal gates", () => {
  const base = { token: TOKEN, readScope: { guildIds: [GUILD_ID] }, capabilities: { channelCreation: true }, scopes: { channelCreationGuildIds: [GUILD_ID] } }
  const disabled = new ScopePolicy(loadConnectorConfig(base))
  assert.throws(() => disabled.assertChannelInitialOverwritesAllowed(GUILD_ID), PolicyError)
  assert.equal(disabled.describe().channelInitialOverwritesEnabled, false)
  const config = loadConnectorConfig({ ...base, capabilities: { ...base.capabilities, channelInitialOverwrites: true }, scopes: { ...base.scopes, channelInitialOverwriteRoleIds: [CHANNEL_ID], channelInitialOverwriteUserIds: [OTHER_CHANNEL_ID], protectedUserIds: [GUILD_ID] } })
  const policy = new ScopePolicy(config)
  assert.doesNotThrow(() => policy.assertChannelInitialOverwritesAllowed(GUILD_ID))
  assert.doesNotThrow(() => policy.assertChannelInitialOverwriteRoleAllowed(GUILD_ID, CHANNEL_ID))
  assert.doesNotThrow(() => policy.assertChannelInitialOverwriteUserAllowed(GUILD_ID, OTHER_CHANNEL_ID))
  assert.throws(() => policy.assertChannelInitialOverwriteRoleAllowed(GUILD_ID, OTHER_CHANNEL_ID), PolicyError)
  assert.throws(() => policy.assertChannelInitialOverwriteUserAllowed(GUILD_ID, CHANNEL_ID), PolicyError)
  assert.throws(() => policy.assertChannelInitialOverwritesAllowed(OTHER_CHANNEL_ID), PolicyError)
  assert.equal(policy.describe().channelInitialOverwritesEnabled, true)
  assert.deepEqual(policy.describe().channelInitialOverwriteRoleIds, [CHANNEL_ID])
  assert.deepEqual(policy.describe().channelInitialOverwriteUserIds, [OTHER_CHANNEL_ID])
  const protectedPolicy = new ScopePolicy(loadConnectorConfig({ ...base, capabilities: { ...base.capabilities, channelInitialOverwrites: true }, scopes: { ...base.scopes, channelInitialOverwriteUserIds: [OTHER_CHANNEL_ID], protectedUserIds: [OTHER_CHANNEL_ID] } }))
  assert.throws(() => protectedPolicy.assertChannelInitialOverwriteUserAllowed(GUILD_ID, OTHER_CHANNEL_ID), PolicyError)
  const gateWithoutCreation = new ScopePolicy(loadConnectorConfig({ ...base, capabilities: { channelInitialOverwrites: true } }))
  assert.throws(() => gateWithoutCreation.assertChannelInitialOverwritesAllowed(GUILD_ID), PolicyError)
  assert.equal(gateWithoutCreation.describe().channelInitialOverwritesEnabled, false)
  for (const id of ["0", `0${GUILD_ID}`, "18446744073709551616", "99999999999999999999"]) {
    assert.throws(() => loadConnectorConfig({ token: TOKEN, scopes: { channelInitialOverwriteRoleIds: [id] } }), /canonical positive/u)
    assert.throws(() => loadConnectorConfig({ token: TOKEN, scopes: { channelInitialOverwriteUserIds: [id] } }), /canonical positive/u)
  }
})

test("associated Stage changes require independent event scope without borrowing event CRUD authority", () => {
  const base = { token: TOKEN, readScope: { guildIds: [GUILD_ID] }, capabilities: { stageInstanceAudit: true, stageInstanceChanges: true, scheduledEventAudit: true }, scopes: { stageChannelIds: [CHANNEL_ID], scheduledEventGuildIds: [GUILD_ID] } }
  const disabled = new ScopePolicy(loadConnectorConfig(base))
  assert.throws(() => disabled.assertStageEventAssociationAllowed(GUILD_ID, CHANNEL_ID, OTHER_CHANNEL_ID), PolicyError)
  assert.equal(disabled.describe().stageEventAssociationsEnabled, false)
  const config = loadConnectorConfig({ ...base, capabilities: { ...base.capabilities, stageEventAssociations: true }, scopes: { ...base.scopes, stageEventIds: [OTHER_CHANNEL_ID] } })
  const policy = new ScopePolicy(config)
  assert.doesNotThrow(() => policy.assertStageEventAssociationAllowed(GUILD_ID, CHANNEL_ID, OTHER_CHANNEL_ID))
  assert.throws(() => policy.assertScheduledEventChangeAllowed(GUILD_ID), PolicyError)
  assert.throws(() => policy.assertStageEventAssociationAllowed(GUILD_ID, CHANNEL_ID, OTHER_CHANNEL_ID, true), PolicyError)
  assert.throws(() => policy.assertStageEventAssociationAllowed(GUILD_ID, OTHER_CHANNEL_ID, OTHER_CHANNEL_ID), PolicyError)
  assert.throws(() => policy.assertStageEventAssociationAllowed(OTHER_GUILD_ID, CHANNEL_ID, OTHER_CHANNEL_ID), PolicyError)
  assert.throws(() => policy.assertStageEventAssociationAllowed(GUILD_ID, CHANNEL_ID, CHANNEL_ID), PolicyError)
  assert.equal(policy.describe().stageEventAssociationsEnabled, true)
  assert.deepEqual(policy.describe().stageEventIds, [OTHER_CHANNEL_ID])
  for (const id of ["0", `0${OTHER_CHANNEL_ID}`, "18446744073709551616", "99999999999999999999"]) assert.throws(() => loadConnectorConfig({ token: TOKEN, scopes: { stageEventIds: [id] } }), /canonical positive/u)
})

test("widget image URLs require independent exact read policy and canonical guild IDs", () => {
  const disabled = loadConnectorConfig({ token: TOKEN, readScope: { guildIds: [GUILD_ID] } })
  assert.equal(disabled.allowWidgetImageUrls, false)
  assert.throws(() => new ScopePolicy(disabled).assertGuildWidgetImageUrlAllowed(GUILD_ID), PolicyError)
  assert.throws(() => loadConnectorConfig({ token: TOKEN, capabilities: { widgetImageUrls: true } }), /widgetImageGuildIds/)
  const enabled = loadConnectorConfig({ token: TOKEN, readScope: { guildIds: [GUILD_ID] }, capabilities: { widgetImageUrls: true }, scopes: { widgetImageGuildIds: [GUILD_ID] } })
  const policy = new ScopePolicy(enabled)
  policy.assertGuildWidgetImageUrlAllowed(GUILD_ID)
  assert.throws(() => policy.assertGuildWidgetImageUrlAllowed(OTHER_GUILD_ID), PolicyError)
  assert.equal(policy.describe().widgetImageUrlsEnabled, true)
  assert.deepEqual(policy.describe().widgetImageGuildIds, [GUILD_ID])
  for (const guildId of ["0", "01", "18446744073709551616"]) assert.throws(() => loadConnectorConfig({ token: TOKEN, scopes: { widgetImageGuildIds: [guildId] } }))
  assert.throws(() => loadConnectorConfig({ token: TOKEN, readScope: { guildIds: [OTHER_GUILD_ID] }, scopes: { widgetImageGuildIds: [GUILD_ID] } }), /guild/)
})

test("Stage participant reads and changes intersect independent exact member-voice authority", () => {
  const base = { token: TOKEN, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, capabilities: { memberVoiceAudit: true }, scopes: { memberVoiceGuildIds: [GUILD_ID], memberVoiceChannelIds: [CHANNEL_ID], protectedUserIds: [OTHER_USER_ID] } }
  const disabled = loadConnectorConfig(base)
  assert.equal(disabled.allowStageParticipantAudit, false)
  assert.equal(disabled.allowStageParticipantChanges, false)
  assert.throws(() => new ScopePolicy(disabled).assertStageParticipantAuditable(GUILD_ID, CHANNEL_ID), PolicyError)
  assert.throws(() => loadConnectorConfig({ ...base, capabilities: { stageParticipantAudit: true } }), /memberVoiceAudit/)
  assert.throws(() => loadConnectorConfig({ ...base, capabilities: { memberVoiceAudit: true, stageParticipantChanges: true } }), /stageParticipantAudit/)
  const read = loadConnectorConfig({ ...base, capabilities: { memberVoiceAudit: true, stageParticipantAudit: true } })
  const readPolicy = new ScopePolicy(read)
  readPolicy.assertStageParticipantAuditable(GUILD_ID, CHANNEL_ID)
  assert.throws(() => readPolicy.assertStageParticipantChangeable(GUILD_ID, CHANNEL_ID, USER_ID), PolicyError)
  assert.throws(() => readPolicy.assertStageParticipantAuditable(GUILD_ID, OTHER_CHANNEL_ID), PolicyError)
  assert.throws(() => readPolicy.assertStageParticipantAuditable(OTHER_GUILD_ID, CHANNEL_ID), PolicyError)
  assert.throws(() => loadConnectorConfig({ ...base, capabilities: { memberVoiceAudit: true, stageParticipantAudit: true, stageParticipantChanges: true } }), /memberVoiceChanges/)
  const write = loadConnectorConfig({ ...base, capabilities: { memberVoiceAudit: true, memberVoiceChanges: true, stageParticipantAudit: true, stageParticipantChanges: true } })
  const writePolicy = new ScopePolicy(write)
  writePolicy.assertStageParticipantChangeable(GUILD_ID, CHANNEL_ID, USER_ID)
  assert.throws(() => writePolicy.assertStageParticipantChangeable(GUILD_ID, CHANNEL_ID, OTHER_USER_ID), PolicyError)
  assert.equal(writePolicy.describe().stageParticipantAuditEnabled, true)
  assert.equal(writePolicy.describe().stageParticipantChangesEnabled, true)
})

test("self Stage authority is independently scoped without granting other-member changes", () => {
  const base = { token: TOKEN, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, capabilities: { memberVoiceAudit: true }, scopes: { memberVoiceGuildIds: [GUILD_ID], memberVoiceChannelIds: [CHANNEL_ID], protectedUserIds: [USER_ID] } }
  assert.equal(loadConnectorConfig(base).allowStageSelfAudit, false)
  assert.equal(loadConnectorConfig(base).allowStageSelfChanges, false)
  assert.throws(() => loadConnectorConfig({ ...base, capabilities: { stageSelfAudit: true } }), /memberVoiceAudit/u)
  assert.throws(() => loadConnectorConfig({ ...base, capabilities: { memberVoiceAudit: true, stageSelfChanges: true } }), /stageSelfAudit/u)
  const read = new ScopePolicy(loadConnectorConfig({ ...base, capabilities: { memberVoiceAudit: true, stageSelfAudit: true } }))
  read.assertStageSelfAuditable(GUILD_ID, CHANNEL_ID)
  assert.throws(() => read.assertStageSelfChangeable(GUILD_ID, CHANNEL_ID), PolicyError)
  const config = loadConnectorConfig({ ...base, capabilities: { memberVoiceAudit: true, stageSelfAudit: true, stageSelfChanges: true } })
  const write = new ScopePolicy(config)
  write.assertStageSelfChangeable(GUILD_ID, CHANNEL_ID)
  assert.equal(config.allowMemberVoiceChanges, false)
  assert.equal(config.allowStageParticipantChanges, false)
  assert.throws(() => write.assertMemberVoiceChangeable(GUILD_ID, USER_ID), PolicyError)
  assert.throws(() => write.assertStageSelfChangeable(OTHER_GUILD_ID, CHANNEL_ID), PolicyError)
  assert.throws(() => write.assertStageSelfChangeable(GUILD_ID, OTHER_CHANNEL_ID), PolicyError)
  assert.equal(write.describe().stageSelfAuditEnabled, true)
  assert.equal(write.describe().stageSelfChangesEnabled, true)
  for (const invalid of ["0", "01", "18446744073709551616"]) assert.throws(() => loadConnectorConfig({ ...base, capabilities: { memberVoiceAudit: true, stageSelfAudit: true }, scopes: { memberVoiceGuildIds: [invalid], memberVoiceChannelIds: [CHANNEL_ID] } }))
})

test("combined channel move sync intersects ordering sync and exact destination authority", () => {
  const base = { token: TOKEN, capabilities: { channelOrderingAudit: true, channelOrderingChanges: true, permissionSyncs: true }, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID, OTHER_CHANNEL_ID, USER_ID] }, scopes: { channelOrderingGuildIds: [GUILD_ID], permissionSyncChannelIds: [CHANNEL_ID], channelMoveSyncCategoryIds: [OTHER_CHANNEL_ID] } }
  assert.equal(loadConnectorConfig(base).allowChannelMoveSyncChanges, false)
  const enabled = loadConnectorConfig({ ...base, capabilities: { ...base.capabilities, channelMoveSyncChanges: true } })
  const policy = new ScopePolicy(enabled)
  const child = channel()
  const destination = channel({ id: OTHER_CHANNEL_ID, type: 4, parent_id: null })
  assert.equal(policy.assertChannelMoveSyncAllowed(child, destination), GUILD_ID)
  assert.throws(() => new ScopePolicy(loadConnectorConfig(base)).assertChannelMoveSyncAllowed(child, destination), PolicyError)
  for (const removed of ["channelOrderingAudit", "channelOrderingChanges", "permissionSyncs"] as const) assert.throws(() => loadConnectorConfig({ ...base, capabilities: { ...base.capabilities, [removed]: false, channelMoveSyncChanges: true } }))
  assert.throws(() => loadConnectorConfig({ ...base, capabilities: { ...base.capabilities, channelMoveSyncChanges: true }, scopes: { ...base.scopes, channelMoveSyncCategoryIds: [] } }), /channelMoveSyncCategoryIds/u)
  assert.throws(() => policy.assertChannelMoveSyncAllowed(channel({ id: OTHER_CHANNEL_ID }), destination), PolicyError)
  assert.throws(() => policy.assertChannelMoveSyncAllowed(child, channel({ id: USER_ID, type: 4 })), PolicyError)
  assert.throws(() => policy.assertChannelMoveSyncAllowed(child, channel({ id: OTHER_CHANNEL_ID, type: 0 })), PolicyError)
  assert.throws(() => policy.assertChannelMoveSyncAllowed(child, channel({ id: OTHER_CHANNEL_ID, type: 4, guild_id: OTHER_GUILD_ID })), PolicyError)
  assert.equal(policy.describe().channelMoveSyncChangesEnabled, true)
  assert.deepEqual(policy.describe().channelMoveSyncCategoryIds, [OTHER_CHANNEL_ID])
  for (const invalid of ["0", "01", "18446744073709551616"]) assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, channelMoveSyncCategoryIds: [invalid] } }))
  assert.throws(() => loadConnectorConfig({ ...base, readScope: { ...base.readScope, channelIds: [CHANNEL_ID] } }), /subset/u)
})


test("channel type conversion has separate exact guild and channel authority", () => {
  const base = { token: TOKEN, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, scopes: { channelTypeConversionGuildIds: [GUILD_ID], channelTypeConversionChannelIds: [CHANNEL_ID] } }
  assert.equal(loadConnectorConfig(base).allowChannelTypeConversions, false)
  const policy = new ScopePolicy(loadConnectorConfig({ ...base, capabilities: { channelTypeConversions: true } }))
  assert.equal(policy.assertChannelTypeConversionAllowed(channel()), GUILD_ID)
  assert.equal(policy.assertChannelTypeConversionAllowed(channel({ type: 5 })), GUILD_ID)
  assert.throws(() => new ScopePolicy(loadConnectorConfig(base)).assertChannelTypeConversionAllowed(channel()), PolicyError)
  for (const type of [2, 4, 10, 11, 12, 13, 14, 15, 16]) assert.throws(() => policy.assertChannelTypeConversionAllowed(channel({ type })), PolicyError)
  assert.throws(() => policy.assertChannelTypeConversionAllowed(channel({ id: OTHER_CHANNEL_ID })), PolicyError)
  assert.throws(() => policy.assertChannelTypeConversionAllowed(channel({ guild_id: OTHER_GUILD_ID })), PolicyError)
  for (const key of ["channelTypeConversionGuildIds", "channelTypeConversionChannelIds"] as const) {
    assert.throws(() => loadConnectorConfig({ ...base, capabilities: { channelTypeConversions: true }, scopes: { ...base.scopes, [key]: [] } }))
    for (const id of ["0", "01", "18446744073709551616"]) assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, [key]: [id] } }))
  }
  assert.throws(() => loadConnectorConfig({ ...base, readScope: { guildIds: [OTHER_GUILD_ID], channelIds: [CHANNEL_ID] } }), /subset/u)
  assert.throws(() => loadConnectorConfig({ ...base, readScope: { guildIds: [GUILD_ID], channelIds: [OTHER_CHANNEL_ID] } }), /subset/u)
  assert.equal(policy.describe().channelTypeConversionsEnabled, true)
  assert.deepEqual(policy.describe().channelTypeConversionGuildIds, [GUILD_ID])
  assert.deepEqual(policy.describe().channelTypeConversionChannelIds, [CHANNEL_ID])
})


test("thread discovery separates metadata and indexed read authority inside exact parent scope", () => {
  const base = { token: TOKEN, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, scopes: { threadDiscoveryGuildIds: [GUILD_ID], threadDiscoveryChannelIds: [CHANNEL_ID] } }
  assert.equal(loadConnectorConfig(base).allowThreadDiscovery, false)
  assert.equal(loadConnectorConfig(base).allowThreadIndexedSearch, false)
  const listing = new ScopePolicy(loadConnectorConfig({ ...base, capabilities: { threadDiscovery: true } }))
  const indexed = new ScopePolicy(loadConnectorConfig({ ...base, capabilities: { threadIndexedSearch: true } }))
  for (const type of [0, 5, 15, 16]) {
    assert.equal(listing.assertThreadDiscoveryAllowed(channel({ type }), "list"), GUILD_ID)
    assert.equal(indexed.assertThreadDiscoveryAllowed(channel({ type }), "search"), GUILD_ID)
  }
  assert.throws(() => listing.assertThreadDiscoveryAllowed(channel(), "search"), PolicyError)
  assert.throws(() => indexed.assertThreadDiscoveryAllowed(channel(), "list"), PolicyError)
  for (const type of [2, 4, 10, 11, 12, 13, 14]) assert.throws(() => listing.assertThreadDiscoveryAllowed(channel({ type }), "list"), PolicyError)
  assert.throws(() => listing.assertThreadDiscoveryAllowed(channel({ id: OTHER_CHANNEL_ID }), "list"), PolicyError)
  assert.throws(() => listing.assertThreadDiscoveryAllowed(channel({ guild_id: OTHER_GUILD_ID }), "list"), PolicyError)
  for (const name of ["threadDiscovery", "threadIndexedSearch"]) for (const key of ["threadDiscoveryGuildIds", "threadDiscoveryChannelIds"] as const) assert.throws(() => loadConnectorConfig({ ...base, capabilities: { [name]: true }, scopes: { ...base.scopes, [key]: [] } }))
  for (const key of ["threadDiscoveryGuildIds", "threadDiscoveryChannelIds"] as const) for (const id of ["0", "01", "18446744073709551616"]) assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, [key]: [id] } }))
  assert.throws(() => loadConnectorConfig({ ...base, readScope: { guildIds: [OTHER_GUILD_ID], channelIds: [CHANNEL_ID] } }), /subset/u)
  assert.throws(() => loadConnectorConfig({ ...base, readScope: { guildIds: [GUILD_ID], channelIds: [OTHER_CHANNEL_ID] } }), /subset/u)
  assert.equal(listing.describe().threadDiscoveryEnabled, true)
  assert.equal(listing.describe().threadIndexedSearchEnabled, false)
  assert.equal(indexed.describe().threadDiscoveryEnabled, false)
  assert.equal(indexed.describe().threadIndexedSearchEnabled, true)
})


test("event invite creation requires separate local event and ordinary invite authority", async context => {
  const capabilityRoot = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-event-invite-policy-")))
  context.after(() => rm(capabilityRoot, { recursive: true, force: true }))
  const eventId = "700000000000000001", otherEventId = "700000000000000002"
  const base = { token: TOKEN, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, capabilities: { inviteCreation: true }, scopes: { inviteCreationChannelIds: [CHANNEL_ID], eventInviteGuildIds: [GUILD_ID], eventInviteIds: [eventId] }, storage: { inviteCapabilityRoots: [capabilityRoot] } }
  const ordinary = new ScopePolicy(loadConnectorConfig(base))
  assert.equal(loadConnectorConfig(base).allowEventInviteCreation, false)
  assert.doesNotThrow(() => ordinary.assertGuildInviteCreatable(GUILD_ID, CHANNEL_ID))
  assert.throws(() => ordinary.assertEventInviteCreationAllowed(GUILD_ID, CHANNEL_ID, eventId), PolicyError)
  const enabled = { ...base, capabilities: { ...base.capabilities, eventInviteCreation: true } }

  const loaded = loadConnectorConfig(enabled)
  for (const key of ["eventInviteGuildIds", "eventInviteIds"] as const) {
    for (const ids of [new Set([...(key === "eventInviteIds" ? [eventId] : [GUILD_ID]), "01"]), new Set(Array.from({ length: 101 }, (_, index) => (700000000000000000n + BigInt(index)).toString()))]) {
      const invalid = new ScopePolicy({ ...loaded, [key]: ids })
      assert.throws(() => invalid.assertEventInviteCreationAllowed(GUILD_ID, CHANNEL_ID, eventId), PolicyError)
      assert.equal(invalid.describe().eventInviteCreationEnabled, false)
    }
  }
  const policy = new ScopePolicy(loadConnectorConfig(enabled))
  assert.doesNotThrow(() => policy.assertEventInviteCreationAllowed(GUILD_ID, CHANNEL_ID, eventId))
  assert.equal(policy.describe().eventInviteCreationEnabled, true)
  assert.deepEqual(policy.describe().eventInviteGuildIds, [GUILD_ID])
  assert.deepEqual(policy.describe().eventInviteIds, [eventId])
  assert.equal(policy.describe().inviteRoleAssignmentEnabled, false)
  for (const [guildId, channelId, selectedEvent] of [[OTHER_GUILD_ID, CHANNEL_ID, eventId], [GUILD_ID, OTHER_CHANNEL_ID, eventId], [GUILD_ID, CHANNEL_ID, otherEventId], [GUILD_ID, CHANNEL_ID, "01"]]) assert.throws(() => policy.assertEventInviteCreationAllowed(guildId!, channelId!, selectedEvent!), PolicyError)
  for (const key of ["eventInviteGuildIds", "eventInviteIds"] as const) {
    assert.throws(() => loadConnectorConfig({ ...enabled, scopes: { ...base.scopes, [key]: [] } }))
    for (const id of ["0", "01", "18446744073709551616"]) assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, [key]: [id] } }))
    assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, [key]: Array.from({ length: 101 }, (_, index) => (700000000000000000n + BigInt(index)).toString()) } }))
  }
  assert.throws(() => loadConnectorConfig({ ...enabled, capabilities: { eventInviteCreation: true } }), /inviteCreation/u)
  assert.throws(() => loadConnectorConfig({ ...base, readScope: { guildIds: [OTHER_GUILD_ID], channelIds: [CHANNEL_ID] } }), /subset/u)
})


test("stream invite authority is separate from ordinary creation and exact acceptance recipients", async context => {
  const capabilityRoot = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-stream-invite-policy-")))
  context.after(() => rm(capabilityRoot, { recursive: true, force: true }))
  const base = { token: TOKEN, capabilities: { inviteCreation: true }, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, scopes: { inviteCreationChannelIds: [CHANNEL_ID], inviteStreamUserIds: [USER_ID] }, storage: { inviteCapabilityRoots: [capabilityRoot] } }
  const ordinary = loadConnectorConfig(base)
  assert.equal(ordinary.allowStreamInviteCreation, false)
  assert.doesNotThrow(() => new ScopePolicy(ordinary).assertGuildInviteCreatable(GUILD_ID, CHANNEL_ID))
  assert.throws(() => new ScopePolicy(ordinary).assertStreamInviteCreationAllowed(GUILD_ID, CHANNEL_ID, USER_ID), PolicyError)
  const enabled = { ...base, capabilities: { ...base.capabilities, streamInviteCreation: true } }
  const loaded = loadConnectorConfig(enabled), policy = new ScopePolicy(loaded)
  assert.doesNotThrow(() => policy.assertStreamInviteCreationAllowed(GUILD_ID, CHANNEL_ID, USER_ID))
  assert.equal(policy.describe().streamInviteCreationEnabled, true)
  assert.deepEqual(policy.describe().inviteStreamUserIds, [USER_ID])
  assert.equal(policy.describe().inviteRoleAssignmentEnabled, false)
  assert.equal(policy.describe().eventInviteCreationEnabled, false)
  for (const [guild, channel, user] of [[OTHER_GUILD_ID, CHANNEL_ID, USER_ID], [GUILD_ID, OTHER_CHANNEL_ID, USER_ID], [GUILD_ID, CHANNEL_ID, OTHER_USER_ID], [GUILD_ID, CHANNEL_ID, "01"]]) assert.throws(() => policy.assertStreamInviteCreationAllowed(guild!, channel!, user!), PolicyError)
  for (const value of ["0", "01", "18446744073709551616"]) assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, inviteStreamUserIds: [value] } }))
  assert.throws(() => loadConnectorConfig({ ...enabled, scopes: { ...base.scopes, inviteStreamUserIds: [] } }))
  assert.throws(() => loadConnectorConfig({ ...enabled, capabilities: { streamInviteCreation: true } }), /inviteCreation/u)
  assert.throws(() => loadConnectorConfig({ ...enabled, readScope: { guildIds: [GUILD_ID], channelIds: [OTHER_CHANNEL_ID] } }), /subset/u)
  const many = Array.from({ length: 101 }, (_, index) => (400000000000000000n + BigInt(index)).toString())
  assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, inviteStreamUserIds: many } }))
  for (const ids of [new Set([USER_ID, "01"]), new Set(many)]) {
    const invalid = new ScopePolicy({ ...loaded, inviteStreamUserIds: ids })
    assert.throws(() => invalid.assertStreamInviteCreationAllowed(GUILD_ID, CHANNEL_ID, USER_ID), PolicyError)
    assert.equal(invalid.describe().streamInviteCreationEnabled, false)
  }
  let callbacks = 0
  for (const invalidValue of [Symbol("invalid-stream-subject"), { toString() { callbacks++; return USER_ID } }]) {
    const invalid = new ScopePolicy({ ...loaded, inviteStreamUserIds: new Set([USER_ID, invalidValue]) as unknown as ReadonlySet<string> })
    assert.equal(invalid.describe().streamInviteCreationEnabled, false)
    assert.deepEqual(invalid.describe().inviteStreamUserIds, [])
    assert.throws(() => invalid.assertStreamInviteCreationAllowed(GUILD_ID, CHANNEL_ID, USER_ID), PolicyError)
  }
  assert.equal(callbacks, 0)
  const ids = new Set([USER_ID]), copied = new ScopePolicy({ ...loaded, inviteStreamUserIds: ids })
  ids.clear(); ids.add(OTHER_USER_ID)
  assert.doesNotThrow(() => copied.assertStreamInviteCreationAllowed(GUILD_ID, CHANNEL_ID, USER_ID))
  assert.throws(() => copied.assertStreamInviteCreationAllowed(GUILD_ID, CHANNEL_ID, OTHER_USER_ID), PolicyError)
})


test("embedded application invite authority is separate from connector identity and acceptance", async context => {
  const capabilityRoot = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-embedded-invite-policy-")))
  context.after(() => rm(capabilityRoot, { recursive: true, force: true }))
  const base = { token: TOKEN, capabilities: { inviteCreation: true }, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, scopes: { inviteCreationChannelIds: [CHANNEL_ID], inviteTargetApplicationIds: [APPLICATION_ID] }, storage: { inviteCapabilityRoots: [capabilityRoot] } }
  const ordinary = loadConnectorConfig(base)
  assert.equal(ordinary.allowEmbeddedAppInviteCreation, false)
  assert.doesNotThrow(() => new ScopePolicy(ordinary).assertGuildInviteCreatable(GUILD_ID, CHANNEL_ID))
  assert.throws(() => new ScopePolicy(ordinary).assertEmbeddedAppInviteCreationAllowed(GUILD_ID, CHANNEL_ID, APPLICATION_ID), PolicyError)
  const enabled = { ...base, capabilities: { ...base.capabilities, embeddedAppInviteCreation: true } }
  const loaded = loadConnectorConfig(enabled), policy = new ScopePolicy(loaded)
  assert.doesNotThrow(() => policy.assertEmbeddedAppInviteCreationAllowed(GUILD_ID, CHANNEL_ID, APPLICATION_ID))
  assert.equal(policy.describe().embeddedAppInviteCreationEnabled, true)
  assert.deepEqual(policy.describe().inviteTargetApplicationIds, [APPLICATION_ID])
  assert.equal(policy.describe().inviteRoleAssignmentEnabled, false)
  assert.equal(policy.describe().eventInviteCreationEnabled, false)
  for (const [guild, channel, user] of [[OTHER_GUILD_ID, CHANNEL_ID, APPLICATION_ID], [GUILD_ID, OTHER_CHANNEL_ID, APPLICATION_ID], [GUILD_ID, CHANNEL_ID, OTHER_GUILD_ID], [GUILD_ID, CHANNEL_ID, "01"]]) assert.throws(() => policy.assertEmbeddedAppInviteCreationAllowed(guild!, channel!, user!), PolicyError)
  for (const value of ["0", "01", "18446744073709551616"]) assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, inviteTargetApplicationIds: [value] } }))
  assert.throws(() => loadConnectorConfig({ ...enabled, scopes: { ...base.scopes, inviteTargetApplicationIds: [] } }))
  assert.throws(() => loadConnectorConfig({ ...enabled, capabilities: { embeddedAppInviteCreation: true } }), /inviteCreation/u)
  assert.throws(() => loadConnectorConfig({ ...enabled, readScope: { guildIds: [GUILD_ID], channelIds: [OTHER_CHANNEL_ID] } }), /subset/u)
  const many = Array.from({ length: 101 }, (_, index) => (400000000000000000n + BigInt(index)).toString())
  assert.throws(() => loadConnectorConfig({ ...base, scopes: { ...base.scopes, inviteTargetApplicationIds: many } }))
  for (const ids of [new Set([APPLICATION_ID, "01"]), new Set(many)]) {
    const invalid = new ScopePolicy({ ...loaded, inviteTargetApplicationIds: ids })
    assert.throws(() => invalid.assertEmbeddedAppInviteCreationAllowed(GUILD_ID, CHANNEL_ID, APPLICATION_ID), PolicyError)
    assert.equal(invalid.describe().embeddedAppInviteCreationEnabled, false)
  }
  let callbacks = 0
  for (const invalidValue of [Symbol("invalid-embedded-application"), { toString() { callbacks++; return APPLICATION_ID } }]) {
    const invalid = new ScopePolicy({ ...loaded, inviteTargetApplicationIds: new Set([APPLICATION_ID, invalidValue]) as unknown as ReadonlySet<string> })
    assert.equal(invalid.describe().embeddedAppInviteCreationEnabled, false)
    assert.deepEqual(invalid.describe().inviteTargetApplicationIds, [])
    assert.throws(() => invalid.assertEmbeddedAppInviteCreationAllowed(GUILD_ID, CHANNEL_ID, APPLICATION_ID), PolicyError)
  }
  assert.equal(callbacks, 0)
  const ids = new Set([APPLICATION_ID]), copied = new ScopePolicy({ ...loaded, inviteTargetApplicationIds: ids })
  ids.clear(); ids.add(OTHER_GUILD_ID)
  assert.doesNotThrow(() => copied.assertEmbeddedAppInviteCreationAllowed(GUILD_ID, CHANNEL_ID, APPLICATION_ID))
  assert.throws(() => copied.assertEmbeddedAppInviteCreationAllowed(GUILD_ID, CHANNEL_ID, OTHER_GUILD_ID), PolicyError)
})

test("invite target audit has independent exact guild and channel read authority without creation", () => {
  const base = { token: TOKEN, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, scopes: { inviteTargetGuildIds: [GUILD_ID] } }
  const disabled = loadConnectorConfig(base)
  assert.equal(disabled.allowInviteTargetAudit, false)
  assert.throws(() => new ScopePolicy(disabled).assertInviteTargetAuditable(GUILD_ID, CHANNEL_ID), PolicyError)
  const loaded = loadConnectorConfig({ ...base, capabilities: { inviteTargetAudit: true } })
  const policy = new ScopePolicy(loaded)
  assert.doesNotThrow(() => policy.assertInviteTargetAuditable(GUILD_ID, CHANNEL_ID))
  assert.equal(policy.describe().inviteTargetAuditEnabled, true)
  assert.deepEqual(policy.describe().inviteTargetGuildIds, [GUILD_ID])
  assert.equal(policy.describe().inviteCreationEnabled, false)
  assert.equal(policy.describe().inviteAuditEnabled, false)
  assert.equal(policy.describe().inviteRoleAssignmentEnabled, false)
  assert.deepEqual(loaded.inviteCapabilityRoots, [])
  for (const [guild, channel] of [[OTHER_GUILD_ID, CHANNEL_ID], [GUILD_ID, OTHER_CHANNEL_ID], ["01", CHANNEL_ID]]) assert.throws(() => policy.assertInviteTargetAuditable(guild!, channel!), PolicyError)
  for (const id of ["0", "01", "18446744073709551616"]) assert.throws(() => loadConnectorConfig({ ...base, scopes: { inviteTargetGuildIds: [id] } }))
  assert.throws(() => loadConnectorConfig({ ...base, capabilities: { inviteTargetAudit: true }, scopes: { inviteTargetGuildIds: [] } }))
  assert.throws(() => loadConnectorConfig({ ...base, readScope: { guildIds: [OTHER_GUILD_ID], channelIds: [CHANNEL_ID] } }), /subset/u)
  const many = Array.from({ length: 101 }, (_, index) => (BigInt(GUILD_ID) + BigInt(index)).toString())
  assert.throws(() => loadConnectorConfig({ ...base, scopes: { inviteTargetGuildIds: many } }))
  let callbacks = 0
  for (const ids of [new Set([GUILD_ID, "01"]), new Set(many), new Set([GUILD_ID, Symbol("invalid")]), new Set([GUILD_ID, { toString(): string { callbacks++; return GUILD_ID } }])]) {
    const invalid = new ScopePolicy({ ...loaded, inviteTargetGuildIds: ids as ReadonlySet<string> })
    assert.equal(invalid.describe().inviteTargetAuditEnabled, false)
    assert.deepEqual(invalid.describe().inviteTargetGuildIds, [])
    assert.throws(() => invalid.assertInviteTargetAuditable(GUILD_ID, CHANNEL_ID), PolicyError)
  }
  assert.equal(callbacks, 0)
  const ids = new Set([GUILD_ID]), copied = new ScopePolicy({ ...loaded, inviteTargetGuildIds: ids })
  ids.clear(); ids.add(OTHER_GUILD_ID)
  assert.doesNotThrow(() => copied.assertInviteTargetAuditable(GUILD_ID, CHANNEL_ID))
  assert.throws(() => copied.assertInviteTargetAuditable(OTHER_GUILD_ID, CHANNEL_ID), PolicyError)
})


test("existing invite recipient changes use independent exact location and changed-user scopes", () => {
  const input = { token: TOKEN, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, scopes: { inviteTargetChangeGuildIds: [GUILD_ID], inviteTargetChangeChannelIds: [CHANNEL_ID], inviteTargetUserIds: [USER_ID] } }
  const disabled = loadConnectorConfig(input)
  assert.equal(disabled.allowInviteTargetChanges, false)
  assert.throws(() => new ScopePolicy(disabled).assertInviteTargetChangeAllowed(GUILD_ID, CHANNEL_ID), PolicyError)
  const loaded = loadConnectorConfig({ ...input, capabilities: { inviteTargetChanges: true } }), policy = new ScopePolicy(loaded)
  assert.doesNotThrow(() => policy.assertInviteTargetChangeAllowed(GUILD_ID, CHANNEL_ID))
  assert.doesNotThrow(() => policy.assertInviteTargetUsersChangeAllowed([USER_ID]))
  assert.equal(loaded.allowInviteCreation, false); assert.equal(loaded.allowInviteTargetAudit, false); assert.deepEqual(loaded.inviteCapabilityRoots, [])
  assert.equal(policy.describe().inviteTargetChangesEnabled, true)
  for (const [guild, channel] of [[OTHER_GUILD_ID, CHANNEL_ID], [GUILD_ID, OTHER_CHANNEL_ID], ["01", CHANNEL_ID]]) assert.throws(() => policy.assertInviteTargetChangeAllowed(guild!, channel!), PolicyError)
  for (const ids of [[], [OTHER_USER_ID], [USER_ID, USER_ID], ["0"], ["01"], ["18446744073709551616"]]) assert.throws(() => policy.assertInviteTargetUsersChangeAllowed(ids), PolicyError)
  for (const name of ["inviteTargetChangeGuildIds", "inviteTargetChangeChannelIds", "inviteTargetUserIds"]) {
    assert.throws(() => loadConnectorConfig({ ...input, capabilities: { inviteTargetChanges: true }, scopes: { ...input.scopes, [name]: [] } }))
    for (const id of ["0", "01", "18446744073709551616"]) assert.throws(() => loadConnectorConfig({ ...input, scopes: { ...input.scopes, [name]: [id] } }))
  }
  const users = new Set([USER_ID]), copy = new ScopePolicy({ ...loaded, inviteTargetUserIds: users })
  users.clear(); users.add(OTHER_USER_ID)
  assert.doesNotThrow(() => copy.assertInviteTargetUsersChangeAllowed([USER_ID]))
  assert.throws(() => copy.assertInviteTargetUsersChangeAllowed([OTHER_USER_ID]), PolicyError)
  let callbacks = 0
  const invalid = new ScopePolicy({ ...loaded, inviteTargetUserIds: new Set([USER_ID, { toString(): string { callbacks++; return OTHER_USER_ID } }]) as ReadonlySet<string> })
  assert.equal(invalid.describe().inviteTargetChangesEnabled, false)
  assert.deepEqual(invalid.describe().inviteTargetUserIds, [])
  assert.throws(() => invalid.assertInviteTargetChangeAllowed(GUILD_ID, CHANNEL_ID), PolicyError)
  const hostile = Object.defineProperty([USER_ID], "0", { enumerable: true, get() { callbacks++; return USER_ID } })
  assert.throws(() => policy.assertInviteTargetUsersChangeAllowed(hostile), PolicyError)
  assert.equal(callbacks, 0)
})

test("existing invite persistent role review retains separate role scope and Gateway without requiring creation", () => {
  const input = { token: TOKEN, identity: { applicationId: APPLICATION_ID, botId: BOT_ID }, gateway: { enabled: true }, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, capabilities: { inviteTargetChanges: true, inviteRoleAssignment: true }, scopes: { inviteTargetChangeGuildIds: [GUILD_ID], inviteTargetChangeChannelIds: [CHANNEL_ID], inviteTargetUserIds: [USER_ID], inviteRoleIds: [ROLE_ID] } }
  const loaded = loadConnectorConfig(input), policy = new ScopePolicy(loaded)
  assert.equal(loaded.allowInviteCreation, false); assert.deepEqual(loaded.inviteCapabilityRoots, [])
  assert.doesNotThrow(() => policy.assertInviteRoleAssignmentAllowed([ROLE_ID]))
  assert.equal(policy.describe().inviteRoleAssignmentEnabled, true)
  assert.throws(() => policy.assertInviteRoleAssignmentAllowed([OTHER_ROLE_ID]), PolicyError)
  assert.throws(() => loadConnectorConfig({ ...input, gateway: { enabled: false } }), /gateway.enabled/u)
  assert.throws(() => loadConnectorConfig({ ...input, capabilities: { inviteRoleAssignment: true } }), /inviteCreation|inviteTargetChanges/u)
})

test("invite replacement scopes authorize both sides of a complete symmetric difference", () => {
  const loaded = loadConnectorConfig({ token: TOKEN, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, capabilities: { inviteTargetChanges: true }, scopes: { inviteTargetChangeGuildIds: [GUILD_ID], inviteTargetChangeChannelIds: [CHANNEL_ID], inviteTargetUserIds: [USER_ID, OTHER_USER_ID] } })
  const policy = new ScopePolicy(loaded)
  assert.doesNotThrow(() => policy.assertInviteTargetReplacementUsersChangeAllowed([USER_ID], [OTHER_USER_ID]))
  assert.doesNotThrow(() => policy.assertInviteTargetReplacementUsersChangeAllowed([], [OTHER_USER_ID]))
  assert.doesNotThrow(() => policy.assertInviteTargetReplacementUsersChangeAllowed([USER_ID], []))
  for (const [added, removed] of [[[], []], [[USER_ID], [USER_ID]], [["999"], [OTHER_USER_ID]], [[USER_ID], ["999"]], [[USER_ID, USER_ID], []], [["01"], []]]) assert.throws(() => policy.assertInviteTargetReplacementUsersChangeAllowed(added!, removed!), PolicyError)
  const disabled = new ScopePolicy({ ...loaded, allowInviteTargetChanges: false })
  assert.throws(() => disabled.assertInviteTargetReplacementUsersChangeAllowed([USER_ID], [OTHER_USER_ID]), PolicyError)
  let callbacks = 0
  const getter = Object.defineProperty([USER_ID], "0", { enumerable: true, get() { callbacks++; return USER_ID } })
  const proxy = new Proxy([USER_ID], { ownKeys() { callbacks++; return ["0", "length"] } })
  const sparse = new Array<string>(1)
  const extra = Object.assign([USER_ID], { privateField: "private-value" })
  for (const ids of [getter, proxy, sparse, extra]) assert.throws(() => policy.assertInviteTargetReplacementUsersChangeAllowed(ids, [OTHER_USER_ID]), PolicyError)
  assert.equal(callbacks, 0)
})

test("invite replacement scopes cover disjoint full sets without expanding native request limits", () => {
  const ids = Array.from({ length: 20_000 }, (_, index) => String(18_000_000_000_000_000_000n + BigInt(index)))
  const loaded = loadConnectorConfig({ token: TOKEN, readScope: { guildIds: [GUILD_ID], channelIds: [CHANNEL_ID] }, capabilities: { inviteTargetChanges: true }, scopes: { inviteTargetChangeGuildIds: [GUILD_ID], inviteTargetChangeChannelIds: [CHANNEL_ID], inviteTargetUserIds: ids } })
  const policy = new ScopePolicy(loaded)
  assert.doesNotThrow(() => policy.assertInviteTargetReplacementUsersChangeAllowed(ids.slice(0, 10_000), ids.slice(10_000)))
  assert.throws(() => policy.assertInviteTargetUsersChangeAllowed(ids.slice(0, 1_001)), PolicyError)
  assert.throws(() => policy.assertInviteTargetReplacementUsersChangeAllowed(ids.slice(0, 10_001), []), PolicyError)
  assert.throws(() => policy.assertInviteTargetReplacementUsersChangeAllowed([], ids.slice(0, 10_001)), PolicyError)
  const mutableUsers = new Set(ids), copied = new ScopePolicy({ ...loaded, inviteTargetUserIds: mutableUsers })
  mutableUsers.clear()
  assert.doesNotThrow(() => copied.assertInviteTargetReplacementUsersChangeAllowed([ids[0]!], [ids.at(-1)!]))
})

test("guild change sets intersect dedicated capability, exact standalone scopes and all toolsets", () => {
  const capabilities = { guildChangeSets: true, permissionOverwrites: true, channelOrderingAudit: true, channelOrderingChanges: true }
  const scopes = { channelOrderingGuildIds: [GUILD_ID], permissionOverwriteChannelIds: [CHANNEL_ID] }
  const policy = new ScopePolicy(loadConnectorConfig({ token: TOKEN, capabilities, scopes }))
  assert.equal(policy.describe().guildChangeSetsEnabled, true)
  policy.assertGuildChangeSetAllowed(GUILD_ID, CHANNEL_ID)
  assert.throws(() => policy.assertGuildChangeSetAllowed(OTHER_GUILD_ID, CHANNEL_ID), PolicyError)
  assert.throws(() => policy.assertGuildChangeSetAllowed(GUILD_ID, OTHER_CHANNEL_ID), PolicyError)
  for (const name of ["permissionOverwrites", "channelOrderingChanges", "channelOrderingAudit"] as const) {
    assert.throws(() => loadConnectorConfig({ token: TOKEN, capabilities: { ...capabilities, [name]: false }, scopes }))
  }
  const disabled = new ScopePolicy(loadConnectorConfig({ token: TOKEN, capabilities: { ...capabilities, guildChangeSets: false }, scopes }))
  assert.throws(() => disabled.assertGuildChangeSetAllowed(GUILD_ID, CHANNEL_ID), PolicyError)
  for (const missing of ["guild-change-sets", "channel-ordering", "permission-overwrites"]) {
    const partial = new ScopePolicy(loadConnectorConfig({ token: TOKEN, capabilities, scopes, tools: { toolsets: MCP_TOOLSET_NAMES.filter(name => name !== missing) } }))
    assert.equal(partial.describe().guildChangeSetsEnabled, false)
    assert.throws(() => partial.assertGuildChangeSetAllowed(GUILD_ID, CHANNEL_ID), PolicyError)
  }
})
