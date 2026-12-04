import { canonicalChannelFileRecipientId, normalizeChannelFileAddressing } from "./channel-file-addressing.js"
import { WEBHOOK_COMPOSITION_USERNAME_CHARACTERS, type NormalizedWebhookComposition } from "./webhook-composition.js"
import { WEBHOOK_COMPONENTS_V2_FLAG } from "./webhook-composition-message.js"
import type { MessageAttachmentEditEmbedInput } from "./message-attachment-edit-presentation.js"
import { composeEmbedInlineUploads, embedInlineUploads, inlineImageMime, type EmbedInlineUploadSelection } from "./channel-file-inline-image.js"
import { projectWebhookThreadExistingMessage, webhookThreadEditBody, type WebhookThreadMessageEditInput } from "./webhook-thread-message-change.js"
import { captureWebhookThreadValue, webhookThreadId, webhookThreadPublicationBody, projectWebhookPublicationMessage, projectWebhookPublicationThread, invalidWebhookThreadEvidence, type ExecuteWebhookThreadPublicationInput } from "./webhook-thread-publication.js"
import { assertGuildFeatureId, guildFeatureBody, projectGuildFeatureEvidence, GUILD_FEATURE_LIMITS, type GuildFeatureGuildEvidence, type ModifyGuildFeaturesInput } from "./guild-features.js"
import { SILENT_EMBED_PUBLICATION_LIMITS, captureSilentEmbedPublicationValue, captureSilentEmbedPublicationRequestOptions, canonicalSilentEmbedPublicationId } from "./silent-embed-publication.js"
import { APPLICATION_TAG_LIMITS, normalizeApplicationTags, projectApplicationTagEvidence, type ApplicationTagEvidence } from "./application-tags.js"
import { parseStrictConfigJson } from "./config-document.js"
import {
  captureEventInviteValue,
  captureEventInviteRequestOptions,
  canonicalEventInviteId,
  EVENT_INVITE_LIMITS,
} from "./event-invite.js"
import {
  captureStreamInviteValue,
  captureStreamInviteRequestOptions,
  canonicalStreamInviteId,
  normalizeStreamInviteTransportTarget,
  STREAM_INVITE_LIMITS,
  type StreamInviteTransportTarget,
} from "./stream-invite.js"
import {
  captureEmbeddedInviteValue,
  captureEmbeddedInviteRequestOptions,
  canonicalEmbeddedInviteId,
  normalizeEmbeddedInviteTransportTarget,
  EMBEDDED_INVITE_LIMITS,
  type EmbeddedInviteTransportTarget,
} from "./embedded-invite.js"
import {
  captureInviteTargetAuditValue,
  canonicalInviteTargetAuditId,
  captureInviteTargetAuditRequestOptions,
  INVITE_TARGET_AUDIT_LIMITS,
} from "./invite-target-audit.js"
import {
  captureInviteTargetChangeValue,
  captureInviteTargetChangeRequestOptions,
  normalizeInviteTargetChangeTransportInput,
  type InviteTargetChangeTransportInput,
} from "./invite-target-change.js"
import { encodeInviteTargetReplacementCsv } from "./invite-target-replacement.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import type { ActiveMetadataReadClient } from "./thread-discovery.js"
import { CANDIDATE_LIMITS, projectCandidateChannels, projectCandidateMember, projectCandidateMembers, type CandidateMember } from "./guild-resource-candidates.js"
import { MEMBER_EXPORT_LIMITS, projectMemberExportPage, type MemberExportRecord } from "./member-export.js"
import { normalizeMemberDirectoryQuery } from "./member-directory-service.js"
import {
  assertGuildOverviewNotAborted,
  canonicalGuildOverviewId,
  GUILD_OVERVIEW_LIMITS,
  GuildOverviewEvidenceError,
  parseGuildOverviewJson,
  projectGuildOverviewChannelInventory,
  projectGuildOverviewMemberPage,
  projectGuildOverviewRoleInventory,
  projectGuildOverviewMetrics,
  type GuildOverviewMemberEvidence,
  type GuildOverviewMetricsEvidence,
} from "./guild-overview.js"
import { componentMediaFilename, componentMediaUploadDescription, eligibleComponentMediaFlags } from "./component-media-validation.js"
import { canonicalDiscordNotificationUserIds } from "./message-safety.js"
import { assertCompiledComponentMediaLayout, captureComponentMediaValue, canonicalComponentMediaId, COMPONENT_MEDIA_LIMITS, type DiscordComponentMediaNode } from "./component-media-layout.js"
import { assertCompiledGuildRichEmbedLayout, captureGuildRichEmbedValue, captureGuildRichEmbedRequestOptions, canonicalGuildRichEmbedId, GUILD_RICH_EMBED_LIMITS, type DiscordGuildRichEmbed } from "./guild-rich-embed.js"
import { assertCompiledDirectRichEmbedLayout, captureDirectRichEmbedValue, DIRECT_RICH_EMBED_LIMITS, type DiscordDirectRichEmbed } from "./direct-rich-embed.js"
import { canonicalGuildSecurityAuditId, captureGuildSecurityAuditRequestOptions, assertGuildSecurityAuditNotAborted, parseGuildSecurityAuditNativeJson, projectGuildSecurityEvidence, projectGuildSecurityInvites, GUILD_SECURITY_AUDIT_NATIVE_LIMITS, type GuildSecurityEvidence, type GuildSecurityInviteEvidence } from "./guild-security-audit-native.js"
import { encodeDiscordAuditReason } from "./write-input.js"
export { encodeDiscordAuditReason } from "./write-input.js"
import { exactIsoTimestampInstant, normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import {
  captureThreadDiscoveryData,
  captureThreadDiscoveryRequestOptions,
  normalizeThreadArchiveNativeQuery,
  normalizeThreadSearchNativeQuery,
  compileThreadArchiveNativeQuery,
  compileThreadSearchNativeQuery,
  THREAD_DISCOVERY_LIMITS,
  type ThreadArchiveNativeQuery,
  type ThreadSearchNativeQuery,
} from "./thread-discovery.js"
import {
  captureChannelTypeConversionData,
  captureChannelTypeConversionRequestOptions,
  projectChannelTypeConversionWebhooks,
  CHANNEL_TYPE_CONVERSION_LIMITS,
  type ChannelTypeConversionWebhookSnapshot,
} from "./channel-type-conversion.js"
import {
  captureChannelMoveSyncData,
  captureChannelMoveSyncRequestOptions,
  canonicalChannelMoveSyncId,
  canonicalChannelMoveSyncOverwrites,
  CHANNEL_MOVE_SYNC_LIMITS,
  type ChannelMoveSyncOverwrite,
} from "./channel-move-sync.js"
import { setTimeout as wait } from "node:timers/promises"
import { randomBytes } from "node:crypto"
import { types as utilTypes } from "node:util"
import { DISCORD_CHANNEL_PERMISSION_NAMES, DISCORD_PERMISSIONS } from "./permissions.js"
import { INITIAL_CHANNEL_OVERWRITE_LIMITS } from "./channel-initial-overwrites.js"
import {
  captureStageAssociationData,
  captureStageAssociationRequestOptions,
  normalizeStageAssociationTopic,
  STAGE_ASSOCIATION_LIMITS,
} from "./stage-event-association.js"
import {
  captureStageParticipantData,
  captureStageParticipantRequestOptions,
  STAGE_PARTICIPANT_LIMITS,
} from "./stage-participant.js"

import { normalizeStageSelfSelection, type StageSelfSelection } from "./stage-self.js"

import { normalizeForumDefaultReaction, type ForumDefaultReaction } from "./forum-defaults.js"

import {
  APPLICATION_ACTIVITY_INSTANCE_LIMITS,
  AUDIT_LOG_LIMITS,
  BAN_AUDIT_LIMITS,
  CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS,
  CONNECTOR_LIMITS,
  DIRECT_MESSAGE_RESPONSE_LIMITS,
  DISCORD_API_BASE_URL,
  DISCORD_APPLICATION_FLAGS,
  DISCORD_CHANNEL_FLAGS,
  DISCORD_CHANNEL_TYPES,
  DISCORD_FORUM_TAG_FILTERS,
  DISCORD_FORUM_LAYOUTS,
  DISCORD_FORUM_SORT_ORDERS,
  DISCORD_GUILD_MEMBER_FLAGS,
  DISCORD_LIMITS,
  DISCORD_LOCALES,
  type DiscordLocale,
  DISCORD_MESSAGE_FLAGS,
  GATEWAY_DEFAULTS,
  GUILD_TEMPLATE_LIMITS,
  INVITE_LIMITS,
  MEMBER_DIRECTORY_LIMITS,
  NATIVE_INTERACTION_DEFAULTS,
  ONBOARDING_LIMITS,
  POLL_LIMITS,
  REACTION_LIMITS,
  WELCOME_SCREEN_LIMITS,
  DISCORD_MESSAGE_REFERENCE_TYPES,
  DISCORD_SNOWFLAKE_MAX,
  DISCORD_SNOWFLAKE_PATTERN,
  DISCORD_USER_AGENT,
  DISCORD_VIDEO_QUALITY_MODES,
  GUILD_AFK_TIMEOUT_SECONDS,
  GUILD_SYSTEM_CHANNEL_KNOWN_FLAG_MASK,
} from "./constants.js"
import {
  normalizeApplicationActivityInstanceId,
  projectApplicationActivityInstance,
  type DiscordApplicationActivityInstance,
} from "./application-activity-instance.js"
import {
  compileComponentLayout,
  normalizeComponentLayout,
  assertCompiledComponentLayout,
  DISCORD_COMPONENT_TYPES,
  type DiscordStaticComponent,
} from "./component-layout.js"
import {
  currentBotProfileBody,
  projectCurrentBotProfile,
  type DiscordCurrentBotProfile,
  type ModifyCurrentBotProfileInput,
} from "./bot-profile.js"
import {
  GUILD_BOT_PROFILE_PRESERVATION_KEY_BYTES,
  guildBotProfileBody,
  projectGuildBotProfile,
  type DiscordGuildBotProfile,
  type ModifyCurrentGuildBotProfileInput,
} from "./guild-bot-profile.js"
import {
  GUILD_MEDIA_PRESERVATION_KEY_BYTES,
  guildMediaBody,
  projectGuildMedia,
  type DiscordGuildMediaState,
  type ModifyGuildMediaInput,
} from "./guild-media.js"
import {
  captureWebhookAvatarData,
  projectWebhookAvatarInventory,
  projectWebhookAvatarState,
  webhookAvatarBody,
  WEBHOOK_AVATAR_LIMITS,
  WebhookAvatarTransportEvidenceError,
  type DiscordWebhookAvatarState,
  type WebhookAvatarUpload,
} from "./webhook-avatar.js"
import {
  assertCompiledEmbedLayout,
  parseDiscordEmbedPresentation,
  type DiscordStaticEmbed,
} from "./embed-layout.js"
import {
  ApplicationEmojiEvidenceError,
  ApplicationMonetizationEvidenceError,
  AutoModerationEvidenceError,
  ChannelMetadataEvidenceError,
  DirectMessageEvidenceError,
  DiscordApiError,
  errorMessage,
  ForumPostEvidenceError,
  ForumTagEvidenceError,
  GuildExpressionEvidenceError,
  IntegrationEvidenceError,
  GuildTemplateEvidenceError,
  InviteEvidenceError,
  MemberNicknameEvidenceError,
  MemberVerificationEvidenceError,
  MemberVoiceEvidenceError,
  OnboardingEvidenceError,
  redactText,
  RoleConfigurationEvidenceError,
  ScheduledEventEvidenceError,
  SoundboardEvidenceError,
  StageInstanceEvidenceError,
  ThreadGovernanceEvidenceError,
  WelcomeScreenEvidenceError,
  WebhookEvidenceError,
  WidgetSettingsEvidenceError,
  VoiceRegionEvidenceError,
} from "./errors.js"
import {
  projectGatewayBotDiscovery,
  type GatewayBotDiscovery,
} from "./gateway-discovery.js"
import {
  projectGatewayChannelRoute,
  type GatewayChannelRoute,
} from "./gateway-topology.js"
import type {
  EmojiFileFormat,
  StickerFileFormat,
} from "./guild-expression-file.js"
import {
  inspectRoleIconBytes,
  type RoleIconFileFormat,
} from "./role-icon-file.js"
import { assertRoleIconUnicodeEmoji } from "./role-icon.js"
import type { ScheduledEventCoverFormat } from "./scheduled-event-file.js"
import type { SoundboardFileFormat } from "./soundboard-file.js"
import {
  normalizeDesiredGuildProfileDescription,
  normalizeDesiredGuildProfileName,
  projectGuildProfile,
  type DiscordGuildProfile,
} from "./guild-profile.js"
import {
  guildIncidentActionsBody,
  projectGuildIncidentMutationResponse,
  projectGuildIncidentState,
  type DiscordGuildIncidentActions,
  type DiscordGuildIncidentState,
  type ModifyGuildIncidentActionsInput,
} from "./guild-incident.js"
import {
  applicationRoleConnectionMetadataSchemaBody,
  projectApplicationRoleConnectionMetadataSchema,
  type DiscordApplicationRoleConnectionMetadataBody,
} from "./application-role-connection-metadata-definition.js"
import {
  guildApplicationCommandApiBody,
  type GuildApplicationCommandDefinition,
} from "./guild-application-command-definition.js"
import {
  globalApplicationCommandApiBody,
  type GlobalApplicationCommandDefinition,
} from "./global-application-command-definition.js"
import {
  normalizeDesiredMemberNickname,
  projectMemberNickname,
} from "./member-nickname.js"
import {
  DISCORD_REST_OPERATIONS,
  type DiscordRestOperation,
} from "./observability-catalog.js"
import type {
  OperationObservation,
  OperationalErrorCategory,
  OperationalObserver,
} from "./observability.js"
import type {
  DiscordApplication,
  DiscordApplicationCommand,
  DiscordApplicationEntitlement,
  DiscordApplicationRoleConnectionMetadata,
  DiscordApplicationSku,
  DiscordBan,
  DiscordChannel,
  DiscordCreatedForumPost,
  DiscordErrorBody,
  DiscordGuild,
  DiscordGuildAuditLog,
  DiscordGuildMember,
  DiscordMessage,
  DiscordMessagePinPage,
  DiscordMessageSearchIndexing,
  DiscordMessageSearchResponse,
  DiscordPermissionOverwrite,
  DiscordPollVoters,
  DiscordReactionType,
  DiscordRole,
  DiscordSkuSubscription,
  DiscordThreadList,
  DiscordThreadMember,
  DiscordUser,
  MessageCursor,
  RequestOptions,
} from "./types.js"

export type FetchImplementation = (
  input: string | URL | globalThis.Request,
  init?: RequestInit,
) => Promise<Response>

export type SleepImplementation = (
  milliseconds: number,
  signal?: AbortSignal,
) => Promise<void>

export interface DiscordClientOptions {
  apiBaseUrl?: string
  fetchImplementation?: FetchImplementation
  maxAutomaticRetryWaitMs?: number
  maxRetries?: number
  observer?: Pick<OperationalObserver, "startDiscordRequest">
  requestTimeoutMs?: number
  sleep?: SleepImplementation
  token: string
}

export type CreateGuildApplicationCommandInput = GuildApplicationCommandDefinition
export type EditGuildApplicationCommandInput = GuildApplicationCommandDefinition
export type CreateGlobalApplicationCommandInput = GlobalApplicationCommandDefinition

export type {
  DiscordCurrentBotProfile,
  ModifyCurrentBotProfileImageInput,
  ModifyCurrentBotProfileInput,
} from "./bot-profile.js"
export type EditGlobalApplicationCommandInput = GlobalApplicationCommandDefinition

export interface GuildPageOptions extends RequestOptions {
  after?: string
  before?: string
  limit?: number
}

export interface DiscordGuildMembershipPage {
  discardedFieldCount: number
  guildIds: string[]
}

export interface GuildAuditLogPageOptions extends RequestOptions {
  actionType?: number
  actorUserId?: string
  after?: string
  before?: string
  limit?: number
  targetId?: string
}

export interface GuildBanPageOptions extends RequestOptions {
  after?: string
  limit?: number
}

export interface GuildMemberPageOptions extends RequestOptions {
  after?: string
  limit?: number
}

export interface GuildMemberSearchOptions extends RequestOptions {
  limit?: number
  query: string
}

export interface MessagePageOptions extends MessageCursor, RequestOptions {
  limit?: number
}

export interface MessagePinPageOptions extends RequestOptions {
  before?: string
  limit?: number
}

export interface ReactionUserPageOptions extends RequestOptions {
  after?: string
  limit?: number
  type?: DiscordReactionType
}

export type DiscordForumTagFilter = typeof DISCORD_FORUM_TAG_FILTERS[keyof typeof DISCORD_FORUM_TAG_FILTERS]

export interface DiscordChannelMetadata {
  flags?: number
  availableTags?: DiscordForumTagSummary[]
  defaultTagSetting?: DiscordForumTagFilter | null
  defaultForumLayout?: number
  defaultReactionEmoji?: ForumDefaultReaction | null
  defaultSortOrder?: number | null
  bitrate: number | null
  defaultAutoArchiveDuration: number | null
  defaultThreadRateLimitPerUser: number | null
  guildId: string
  id: string
  name: string
  nsfw: boolean | null
  parentId: string | null
  permissionOverwrites: DiscordPermissionOverwrite[]
  position: number
  rateLimitPerUser: number | null
  rtcRegion: string | null
  topic: string | null
  type: number
  unknownFieldCount: number
  userLimit: number | null
  videoQualityMode: number | null
}

export interface DiscordVoiceRegion {
  custom: boolean
  deprecated: boolean
  id: string
  name: string
  optimal: boolean
  unknownFieldCount: number
}

export interface DiscordForumTagSummary {
  emojiId: string | null
  emojiName: string | null
  id: string
  moderated: boolean
  name: string
  unknownFieldCount: number
}

export interface DiscordForumTagState {
  flags: number
  guildId: string
  id: string
  permissionOverwriteUnknownFieldCount: number
  permissionOverwrites: DiscordPermissionOverwrite[]
  tags: DiscordForumTagSummary[]
  type: number
  unknownFieldCount: number
}

export interface ModifyForumTagInput {
  emojiId: string | null
  emojiName: string | null
  id?: string
  moderated: boolean
  name: string
}

export interface DiscordThreadStateSummary {
  appliedTagIds?: string[]
  archived: boolean
  autoArchiveDuration: number
  flags?: number
  guildId: string
  id: string
  invitable: boolean | null
  locked: boolean
  name: string
  ownerId: string
  parentId: string
  rateLimitPerUser: number
  type: number
  unknownFieldCount: number
  unknownMetadataFieldCount: number
}

export const THREAD_MEMBER_DIRECTORY_LIMITS = Object.freeze({
  defaultLimit: 25,
  maxLimit: 100,
})
const THREAD_MEMBER_DIRECTORY_RESPONSE_BYTES = 1_024 * 1_024
const THREAD_MEMBER_DIRECTORY_OPTION_KEYS = ["afterUserId", "limit", "signal"] as const
const THREAD_MEMBER_DIRECTORY_ROW_KEYS = ["flags", "id", "join_timestamp", "member", "user_id"] as const

export interface ThreadMemberDirectoryOptions extends RequestOptions {
  afterUserId?: string
  limit?: number
}

export interface DiscordThreadMemberDirectoryRecord {
  flags: number
  joinedAt: string
  threadId: string
  unknownFieldCount: number
  userId: string
}

export interface DiscordThreadMemberDirectoryPage {
  embeddedMembersDiscarded: number
  members: DiscordThreadMemberDirectoryRecord[]
  nextAfterUserId: string | null
  pagination: "page-observation-not-snapshot"
}

export type ModifyThreadStateInput =
  | { appliedTagIds: readonly string[] }
  | { archived: boolean }
  | { autoArchiveDuration: number }
  | { invitable: boolean }
  | { flags: number }
  | { locked: boolean }
  | { name: string }
  | { rateLimitPerUser: number }

export interface DiscordStageInstanceSummary {
  channelId: string
  discoverableDisabled: boolean
  guildId: string
  id: string
  privacyLevel: 1 | 2
  scheduledEventId: string | null
  topic: string
  unknownFieldCount: number
}

export const DISCORD_STAGE_INSTANCE_PRIVACY_LEVELS = Object.freeze({
  guildOnly: 2,
  public: 1,
} as const)

export interface CreateStageInstanceInput {
  channelId: string
  sendStartNotification: boolean
  topic: string
}

export interface ModifyStageInstanceInput {
  topic: string
}

export interface CreateAssociatedStageInstanceInput extends CreateStageInstanceInput {
  scheduledEventId: string
}

export interface ModifyAssociatedStageInstanceInput {
  topic: string
}

export type RawStageAssociationObservation =
  | { kind: "present"; raw: unknown }
  | { kind: "absent"; status: 404; code: 10067 }

const STAGE_ASSOCIATION_UNKNOWN_INSTANCE_CODE = 10067
const STAGE_ASSOCIATION_TRANSPORT_EVIDENCE_REASONS = Object.freeze([
  "stage-response",
  "event-response",
  "delete-response",
  "cancelled-after-response",
] as const)

export type StageAssociationTransportEvidenceReason =
  typeof STAGE_ASSOCIATION_TRANSPORT_EVIDENCE_REASONS[number]

export class StageAssociationTransportEvidenceError extends Error {
  override name = "StageAssociationTransportEvidenceError"
  readonly reasonCode: StageAssociationTransportEvidenceReason
  readonly knownStageInstanceId: string | null

  constructor(options: {
    reasonCode: StageAssociationTransportEvidenceReason
    knownStageInstanceId: string | null
  }) {
    super("Discord Stage association response evidence is unavailable")
    if (!STAGE_ASSOCIATION_TRANSPORT_EVIDENCE_REASONS.includes(options.reasonCode)) {
      throw new RangeError("Discord Stage association evidence reason is invalid")
    }
    if (options.knownStageInstanceId !== null) {
      assertCanonicalPositiveSnowflake(options.knownStageInstanceId, "Discord Stage instance ID")
    }
    this.reasonCode = options.reasonCode
    this.knownStageInstanceId = options.knownStageInstanceId
  }
}

export interface ModifyChannelMetadataInput {
  flags?: number
  defaultTagSetting?: DiscordForumTagFilter
  defaultForumLayout?: number
  defaultReactionEmoji?: ForumDefaultReaction | null
  defaultSortOrder?: number | null
  bitrate?: number
  defaultAutoArchiveDuration?: number
  defaultThreadRateLimitPerUser?: number
  name?: string
  nsfw?: boolean
  rateLimitPerUser?: number
  rtcRegion?: string | null
  topic?: string | null
  userLimit?: number
  videoQualityMode?: number
}

export interface DiscordWebhookSummary {
  applicationId: string | null
  channelId: string | null
  creatorUserId: string | null
  guildId: string | null
  id: string
  name: string | null
  sourceChannelId: string | null
  sourceGuildId: string | null
  type: number
}

export interface DiscordFollowedChannel {
  sourceChannelId: string
  webhookId: string
}

export interface CreateWebhookInput {
  name: string
}

export interface ExecuteWebhookMessageInput {
  allowedMentions: DiscordAllowedMentions
  content: string
}

export interface ModifyWebhookMessageInput extends ExecuteWebhookMessageInput {}

export type WebhookCredentialSink = (
  webhook: DiscordWebhookSummary,
  token: string,
) => Promise<void>

export interface ModifyWebhookInput {
  channelId?: string
  name?: string
}

export interface CreateWebhookWithAvatarInput {
  name: string
  avatar: WebhookAvatarUpload
}

export interface ModifyWebhookAvatarInput {
  avatar: WebhookAvatarUpload
}

export type WebhookAvatarCredentialSink = (
  identity: Readonly<{ webhookId: string; channelId: string; guildId: string; type: 1 }>,
  token: string,
) => Promise<void>

export type { DiscordWebhookAvatarState, WebhookAvatarUpload } from "./webhook-avatar.js"

export type DiscordGuildIntegrationType =
  | "discord"
  | "guild_subscription"
  | "twitch"
  | "unknown"
  | "youtube"

export interface DiscordGuildIntegrationSummary {
  accountPresent: true
  applicationId: string | null
  associatedBotUserId: string | null
  enableEmoticons: boolean | null
  enabled: boolean
  expireBehavior: 0 | 1 | null
  expireGracePeriod: number | null
  id: string
  knownScopes: string[]
  linkedUserPresent: boolean
  revoked: boolean | null
  roleId: string | null
  subscriberCount: number | null
  syncedAt: string | null
  syncing: boolean | null
  type: DiscordGuildIntegrationType
  unknownFieldCounts: {
    account: number
    application: number
    bot: number
    integration: number
    user: number
  }
  unknownScopeCount: number
}

export interface DiscordInviteSummary {
  channelId: string | null
  code: string
  createdAt: string
  expiresAt: string | null
  flags: number
  guildId: string | null
  inviterUserId: string | null
  maxAge: number
  maxUses: number
  roleIds: string[]
  targetApplicationId: string | null
  targetType: number | null
  targetUserId: string | null
  temporary: boolean
  type: number
  unknownFieldCount?: number
  uses: number
}

export interface DiscordGuildVanitySummary {
  code: string | null
  unknownFieldCount: number
  uses: number
}

export interface DiscordApplicationCommandPermission {
  allowed: boolean
  id: string
  type: 1 | 2 | 3
  unknownFieldCount: number
}

export interface DiscordGuildApplicationCommandPermissions {
  applicationId: string
  commandId: string
  guildId: string
  permissions: DiscordApplicationCommandPermission[]
  unknownFieldCount: number
}

export interface DiscordInviteIdentitySummary {
  channelId: string | null
  code: string
  guildId: string | null
  roleIds: string[]
  type: number
}

export type DiscordDeletedInviteSummary = DiscordInviteIdentitySummary

export interface CreateChannelInviteInput {
  maxAgeSeconds: number
  maxUses: number
  roleIds: readonly string[]
  targetUserIds: readonly string[] | null
  temporaryMembership: boolean
}

export interface CreateChannelSpecialInviteInput extends CreateChannelInviteInput {
  readonly specialTarget: Readonly<StreamInviteTransportTarget | EmbeddedInviteTransportTarget>
}

export interface DiscordInviteTargetUsersJobStatus {
  completedAt: string | null
  createdAt: string
  errorPresent: boolean
  processedUsers: number
  status: 0 | 1 | 2 | 3
  totalUsers: number
  unknownFieldCount: number
}

export interface DiscordGuildTemplateSummary {
  code: string
  createdAt: string
  creatorId: string
  description: string | null
  isDirty: boolean | null
  name: string
  serializedSourceGuild: Record<string, unknown>
  sourceGuildId: string
  unknownFieldCount: number
  updatedAt: string
  usageCount: number
}

export interface CreateGuildTemplateInput {
  description: string | null
  name: string
}

export interface ModifyGuildTemplateInput {
  description?: string | null
  name?: string
}

export const DISCORD_ONBOARDING_MODES = Object.freeze({
  advanced: 1,
  default: 0,
} as const)

export const DISCORD_ONBOARDING_PROMPT_TYPES = Object.freeze({
  dropdown: 1,
  multipleChoice: 0,
} as const)

export interface DiscordOnboardingEmoji {
  animated: boolean
  id: string | null
  name: string | null
}

export interface DiscordGuildOnboardingOption {
  channelIds: string[]
  description: string | null
  emoji: DiscordOnboardingEmoji | null
  id: string
  roleIds: string[]
  title: string
}

export interface DiscordGuildOnboardingPrompt {
  id: string
  inOnboarding: boolean
  options: DiscordGuildOnboardingOption[]
  required: boolean
  singleSelect: boolean
  title: string
  type: number
}

export interface DiscordGuildOnboarding {
  defaultChannelIds: string[]
  enabled: boolean
  guildId: string
  mode: number
  prompts: DiscordGuildOnboardingPrompt[]
  unknownEnumCount: number
  unknownFieldCount: number
}

export interface DiscordOnboardingEmojiInput {
  animated: boolean
  id: string | null
  name: string | null
}

export interface ModifyGuildOnboardingOptionInput {
  channelIds: readonly string[]
  description: string | null
  emoji: DiscordOnboardingEmojiInput | null
  id?: string
  roleIds: readonly string[]
  title: string
}

export interface ModifyGuildOnboardingPromptInput {
  id: string
  inOnboarding: boolean
  options: readonly ModifyGuildOnboardingOptionInput[]
  required: boolean
  singleSelect: boolean
  title: string
  type: 0 | 1
}

export interface DiscordGuildWelcomeScreenChannel {
  channelId: string
  description: string
  emojiId: string | null
  emojiName: string | null
  unknownFieldCount: number
}

export interface DiscordGuildWelcomeScreen {
  description: string | null
  unknownFieldCount: number
  welcomeChannels: DiscordGuildWelcomeScreenChannel[]
}

export interface ModifyGuildWelcomeScreenChannelInput {
  channelId: string
  description: string
  emojiId: string | null
  emojiName: string | null
}

export interface ModifyGuildWelcomeScreenInput {
  description: string | null
  enabled: boolean
  welcomeChannels: readonly ModifyGuildWelcomeScreenChannelInput[]
}

export interface DiscordGuildWidgetSettings {
  channelId: string | null
  enabled: boolean
  unknownFieldCount: number
}

export interface ModifyGuildWidgetSettingsInput {
  channelId: string | null
  enabled: boolean
}

export interface ModifyGuildSettingsInput {
  afkChannelId?: string | null
  afkTimeoutSeconds?: 60 | 300 | 900 | 1_800 | 3_600
  defaultMessageNotifications?: 0 | 1
  explicitContentFilter?: 0 | 1 | 2
  preferredLocale?: DiscordLocale
  premiumProgressBarEnabled?: boolean
  suppressedSystemNotifications?: number
  systemChannelId?: string | null
  verificationLevel?: 0 | 1 | 2 | 3 | 4
}

export interface ModifyGuildCommunityInput {
  features: readonly string[]
  publicUpdatesChannelId: string
  rulesChannelId: string
  safetyAlertsChannelId: string | null
}

export interface ModifyGuildProfileInput {
  description?: string | null
  name?: string
}

export interface ModifyGuildOnboardingInput {
  defaultChannelIds: readonly string[]
  enabled: boolean
  mode: 0 | 1
  prompts: readonly ModifyGuildOnboardingPromptInput[]
}

export const DISCORD_AUTO_MODERATION_EVENT_TYPES = Object.freeze({
  memberUpdate: 2,
  messageSend: 1,
} as const)

export const DISCORD_AUTO_MODERATION_TRIGGER_TYPES = Object.freeze({
  keyword: 1,
  keywordPreset: 4,
  memberProfile: 6,
  mentionSpam: 5,
  spam: 3,
} as const)

export const DISCORD_AUTO_MODERATION_ACTION_TYPES = Object.freeze({
  blockMemberInteraction: 4,
  blockMessage: 1,
  sendAlertMessage: 2,
  timeout: 3,
} as const)

export const DISCORD_AUTO_MODERATION_KEYWORD_PRESETS = Object.freeze({
  profanity: 1,
  sexualContent: 2,
  slurs: 3,
} as const)

export type DiscordAutoModerationEventType =
  typeof DISCORD_AUTO_MODERATION_EVENT_TYPES[
    keyof typeof DISCORD_AUTO_MODERATION_EVENT_TYPES
  ]
export type DiscordAutoModerationTriggerType =
  typeof DISCORD_AUTO_MODERATION_TRIGGER_TYPES[
    keyof typeof DISCORD_AUTO_MODERATION_TRIGGER_TYPES
  ]
export type DiscordAutoModerationKeywordPreset =
  typeof DISCORD_AUTO_MODERATION_KEYWORD_PRESETS[
    keyof typeof DISCORD_AUTO_MODERATION_KEYWORD_PRESETS
  ]

export type DiscordAutoModerationTrigger =
  | {
      allowList: string[]
      keywordFilter: string[]
      regexPatterns: string[]
      type: 1
    }
  | {
      allowList: string[]
      keywordFilter: string[]
      regexPatterns: string[]
      type: 6
    }
  | {
      type: 3
    }
  | {
      allowList: string[]
      presets: DiscordAutoModerationKeywordPreset[]
      type: 4
    }
  | {
      mentionRaidProtectionEnabled: boolean
      mentionTotalLimit: number
      type: 5
    }

export type DiscordAutoModerationAction =
  | {
      customMessage: string | null
      type: 1
    }
  | {
      channelId: string
      type: 2
    }
  | {
      durationSeconds: number
      type: 3
    }
  | {
      type: 4
    }

export interface DiscordAutoModerationRuleSummary {
  actions: DiscordAutoModerationAction[]
  creatorUserId: string
  enabled: boolean
  eventType: DiscordAutoModerationEventType
  exemptChannelIds: string[]
  exemptRoleIds: string[]
  guildId: string
  id: string
  name: string
  trigger: DiscordAutoModerationTrigger
  unknownFieldCount?: number
}

export interface CreateGuildAutoModerationRuleInput {
  actions: DiscordAutoModerationAction[]
  exemptChannelIds: string[]
  exemptRoleIds: string[]
  name: string
  trigger: DiscordAutoModerationTrigger
}

export interface ModifyGuildAutoModerationRuleInput {
  actions?: DiscordAutoModerationAction[]
  enabled?: boolean
  exemptChannelIds?: string[]
  exemptRoleIds?: string[]
  name?: string
  trigger?: DiscordAutoModerationTrigger
}

export interface DiscordGuildEmojiEligibility {
  id: string
  available: boolean
  managed: boolean
  roleIds: string[]
}

export interface DiscordGuildEmojiSummary {
  animated: boolean
  available: boolean
  creatorUserId: string | null
  id: string
  managed: boolean
  name: string
  requiresColons: boolean
  roleIds: string[]
  unknownFieldCount?: number
}

export interface DiscordApplicationEmojiSummary {
  animated: boolean
  available: boolean
  id: string
  managed: boolean
  name: string
  requiresColons: boolean
  unknownFieldCount: number
  uploaderProjectedOut: true
}

export interface DiscordApplicationEmojiInventory {
  items: DiscordApplicationEmojiSummary[]
  unknownFieldCount: number
}

export interface DiscordGuildStickerSummary {
  available: boolean
  creatorUserId: string | null
  description: string | null
  formatType: number
  guildId: string
  id: string
  name: string
  tags: string
  type: number
}

export interface DiscordSoundboardSoundSummary {
  available: boolean
  creatorUserId: string | null
  emojiId: string | null
  emojiName: string | null
  guildId: string | null
  id: string
  name: string
  unknownFieldCount: number
  volume: number
}

export const DISCORD_SCHEDULED_EVENT_ENTITY_TYPES = Object.freeze({
  external: 3,
  stage: 1,
  voice: 2,
} as const)

export const DISCORD_SCHEDULED_EVENT_STATUSES = Object.freeze({
  active: 2,
  canceled: 4,
  completed: 3,
  scheduled: 1,
} as const)

export const DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES = Object.freeze({
  daily: 3,
  monthly: 1,
  weekly: 2,
  yearly: 0,
} as const)

export type DiscordScheduledEventEntityType =
  typeof DISCORD_SCHEDULED_EVENT_ENTITY_TYPES[keyof typeof DISCORD_SCHEDULED_EVENT_ENTITY_TYPES]
export type DiscordScheduledEventStatus =
  typeof DISCORD_SCHEDULED_EVENT_STATUSES[keyof typeof DISCORD_SCHEDULED_EVENT_STATUSES]
export type DiscordScheduledEventRecurrenceFrequency =
  typeof DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES[
    keyof typeof DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES
  ]

export interface DiscordScheduledEventRecurrenceNWeekday {
  day: number
  n: number
}

export interface DiscordScheduledEventRecurrenceRule {
  byMonth: number[] | null
  byMonthDay: number[] | null
  byNWeekday: DiscordScheduledEventRecurrenceNWeekday[] | null
  byWeekday: number[] | null
  byYearDay: number[] | null
  count: number | null
  endTime: string | null
  frequency: DiscordScheduledEventRecurrenceFrequency
  interval: number
  startTime: string
}

export interface DiscordScheduledEventRecurrenceInput {
  byMonth: number[] | null
  byMonthDay: number[] | null
  byNWeekday: DiscordScheduledEventRecurrenceNWeekday[] | null
  byWeekday: number[] | null
  frequency: DiscordScheduledEventRecurrenceFrequency
  interval: number
  startTime: string
}

export interface DiscordScheduledEventSummary {
  channelId: string | null
  creatorUserId: string | null
  description: string | null
  entityId: string | null
  entityType: DiscordScheduledEventEntityType
  guildId: string
  hasCoverImage: boolean
  id: string
  location: string | null
  name: string
  privacyLevel: 2
  recurrenceRule: DiscordScheduledEventRecurrenceRule | null
  scheduledEndTime: string | null
  scheduledStartTime: string
  status: DiscordScheduledEventStatus
  subscriberCount: number | null
}

export interface ScheduledEventReadOptions extends RequestOptions {
  includeSubscriberCount?: boolean
}

export interface ScheduledEventUserPageOptions extends RequestOptions {
  after?: string
  limit?: number
}

export interface DiscordScheduledEventUserSummary {
  bot: boolean
  eventId: string
  userId: string
}

export interface ScheduledEventCoverInput {
  bytes: Uint8Array
  format: ScheduledEventCoverFormat
}

export interface CreateGuildScheduledEventInput {
  channelId: string | null
  cover?: ScheduledEventCoverInput
  description?: string
  entityType: DiscordScheduledEventEntityType
  location: string | null
  name: string
  recurrenceRule?: DiscordScheduledEventRecurrenceInput
  scheduledEndTime?: string
  scheduledStartTime: string
}

export interface ModifyGuildScheduledEventInput {
  channelId?: string | null
  cover?: ScheduledEventCoverInput | null
  description?: string | null
  entityType?: DiscordScheduledEventEntityType
  location?: string | null
  name?: string
  recurrenceRule?: DiscordScheduledEventRecurrenceInput | null
  scheduledEndTime?: string
  scheduledStartTime?: string
  status?: Exclude<DiscordScheduledEventStatus, 1>
}

export type SearchAuthorType =
  | "-bot"
  | "-user"
  | "-webhook"
  | "bot"
  | "user"
  | "webhook"

export type SearchHasType =
  | "-embed"
  | "-file"
  | "-image"
  | "-link"
  | "-poll"
  | "-snapshot"
  | "-sound"
  | "-sticker"
  | "-video"
  | "embed"
  | "file"
  | "image"
  | "link"
  | "poll"
  | "snapshot"
  | "sound"
  | "sticker"
  | "video"

export type SearchEmbedType = "article" | "gif" | "image" | "sound" | "video"
export type SearchSortBy = "relevance" | "timestamp"
export type SearchSortOrder = "asc" | "desc"

const SEARCH_AUTHOR_TYPES: ReadonlySet<string> = new Set([
  "-bot",
  "-user",
  "-webhook",
  "bot",
  "user",
  "webhook",
])
const SEARCH_EMBED_TYPES: ReadonlySet<string> = new Set([
  "article",
  "gif",
  "image",
  "sound",
  "video",
])
const SEARCH_HAS_TYPES: ReadonlySet<string> = new Set([
  "-embed",
  "-file",
  "-image",
  "-link",
  "-poll",
  "-snapshot",
  "-sound",
  "-sticker",
  "-video",
  "embed",
  "file",
  "image",
  "link",
  "poll",
  "snapshot",
  "sound",
  "sticker",
  "video",
])
const SEARCH_SORT_BY_VALUES: ReadonlySet<string> = new Set(["relevance", "timestamp"])
const SEARCH_SORT_ORDER_VALUES: ReadonlySet<string> = new Set(["asc", "desc"])
const ISO_8601_TIMESTAMP_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})$/
const CHANNEL_NAME_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const CHANNEL_TOPIC_CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u
const ROLE_NAME_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const EXPRESSION_TEXT_CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u
const WEBHOOK_NAME_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const WEBHOOK_FORBIDDEN_NAME_PATTERN = /(?:clyde|discord)/iu
const WEBHOOK_REPEATED_WHITESPACE_PATTERN = /\s{2,}/u
const CREATE_WEBHOOK_INPUT_KEYS = ["name"] as const
const MODIFY_WEBHOOK_INPUT_KEYS = ["channelId", "name"] as const
const CREATE_POLL_INPUT_KEYS: ReadonlySet<string> = new Set(["allowMultiselect", "answers", "durationHours", "nonce", "question"])
const CREATE_FORUM_POST_INPUT_KEYS: ReadonlySet<string> = new Set([
  "allowedMentions", "appliedTagIds", "autoArchiveDuration", "content", "files", "name", "rateLimitPerUser",
])
const FORUM_POST_FILE_KEYS: ReadonlySet<string> = new Set(["bytes", "filename", "description"])
const CREATE_POLL_ANSWER_KEYS: ReadonlySet<string> = new Set(["text", "emoji", "customEmojiId"])
const POLL_TEXT_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const VOICE_CHANNEL_STATUS_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u
const POLL_EMOJI_CONTROL_OR_SPACE_PATTERN = /[\u0000-\u0020\u007F]/u
const POLL_EMOJI_CODE_POINT_PATTERN = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3)/u
const ALLOWED_MENTION_PARSE_KEYS = ["parse", "replied_user"] as const
const ALLOWED_MENTION_USER_KEYS = ["replied_user", "users"] as const
const BROADCAST_MESSAGE_INPUT_KEYS = ["audience", "content", "nonce"] as const
const BROADCAST_MESSAGE_ROLE_AUDIENCE_KEYS = ["kind", "roleIds"] as const
const BROADCAST_MESSAGE_BROAD_AUDIENCE_KEYS = ["kind"] as const
const BROADCAST_MESSAGE_BODY_MENTION_PATTERN = /<@|@everyone|@here/iu
const EMOJI_FORMAT_MEDIA_TYPES: Readonly<Record<EmojiFileFormat, string>> = Object.freeze({
  avif: "image/avif",
  gif: "image/gif",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
})
const STICKER_FORMAT_UPLOADS: Readonly<Record<
  StickerFileFormat,
  { extension: string; mediaType: string }
>> = Object.freeze({
  apng: { extension: "png", mediaType: "image/png" },
  gif: { extension: "gif", mediaType: "image/gif" },
  lottie: { extension: "json", mediaType: "application/json" },
  png: { extension: "png", mediaType: "image/png" },
})
const SOUNDBOARD_FORMAT_MEDIA_TYPES: Readonly<Record<
  SoundboardFileFormat,
  "audio/mpeg" | "audio/ogg"
>> = Object.freeze({
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
})
const AUTO_MODERATION_EVENT_TYPE_VALUES: ReadonlySet<number> = new Set(
  Object.values(DISCORD_AUTO_MODERATION_EVENT_TYPES),
)
const AUTO_MODERATION_TRIGGER_TYPE_VALUES: ReadonlySet<number> = new Set(
  Object.values(DISCORD_AUTO_MODERATION_TRIGGER_TYPES),
)
const AUTO_MODERATION_ACTION_TYPE_VALUES: ReadonlySet<number> = new Set(
  Object.values(DISCORD_AUTO_MODERATION_ACTION_TYPES),
)
const AUTO_MODERATION_PRESET_VALUES: ReadonlySet<number> = new Set(
  Object.values(DISCORD_AUTO_MODERATION_KEYWORD_PRESETS),
)
const SCHEDULED_EVENT_COVER_MEDIA_TYPES: Readonly<Record<
  ScheduledEventCoverFormat,
  "image/jpeg" | "image/png"
>> = Object.freeze({
  jpeg: "image/jpeg",
  png: "image/png",
})
const SCHEDULED_EVENT_ENTITY_TYPE_VALUES: ReadonlySet<number> = new Set(
  Object.values(DISCORD_SCHEDULED_EVENT_ENTITY_TYPES),
)
const SCHEDULED_EVENT_STATUS_VALUES: ReadonlySet<number> = new Set(
  Object.values(DISCORD_SCHEDULED_EVENT_STATUSES),
)
const SCHEDULED_EVENT_RECURRENCE_FREQUENCY_VALUES: ReadonlySet<number> = new Set(
  Object.values(DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES),
)
const SCHEDULED_EVENT_DAILY_WEEKDAY_SETS: ReadonlySet<string> = new Set([
  "0,1,2,3,4",
  "1,2,3,4,5",
  "4,5",
  "5,6",
  "6,0",
  "6,0,1,2,3",
])
const URL_DOT_PATH_SEGMENTS: ReadonlySet<string> = new Set([".", ".."])

export interface GuildMessageSearchOptions extends RequestOptions {
  attachmentExtensions?: readonly string[]
  attachmentFilenames?: readonly string[]
  authorIds?: readonly string[]
  authorTypes?: readonly SearchAuthorType[]
  channelIds?: readonly string[]
  content?: string
  embedProviders?: readonly string[]
  embedTypes?: readonly SearchEmbedType[]
  has?: readonly SearchHasType[]
  includeNsfw?: boolean
  limit?: number
  linkHostnames?: readonly string[]
  maxId?: string
  mentionEveryone?: boolean
  mentionRoleIds?: readonly string[]
  mentionUserIds?: readonly string[]
  minId?: string
  offset?: number
  pinned?: boolean
  repliedToMessageIds?: readonly string[]
  repliedToUserIds?: readonly string[]
  slop?: number
  sortBy?: SearchSortBy
  sortOrder?: SearchSortOrder
}

export interface ArchivedThreadPageOptions extends RequestOptions {
  before?: string
  limit?: number
}

export interface ApplicationEntitlementPageOptions extends RequestOptions {
  after?: string
  before?: string
  includeEnded?: boolean
  includeDeleted?: boolean
  limit?: number
}

export interface ApplicationSubscriptionPageOptions extends RequestOptions {
  after?: string
  before?: string
  limit?: number
}

export type ApplicationEntitlementBeneficiary =
  | { guildId: string; type: "guild" }
  | { type: "user"; userId: string }

export interface CreateApplicationTestEntitlementInput {
  beneficiary: ApplicationEntitlementBeneficiary
  skuId: string
}

export type DiscordAllowedMentions =
  | {
    parse: readonly []
    replied_user: boolean
  }
  | {
    replied_user: boolean
    users: readonly string[]
  }

export interface CreateMessageInput {
  allowedMentions: DiscordAllowedMentions
  content: string
  nonce: string
  reply?: {
    guildId: string
    messageId: string
  }
}

export type BroadcastMessageAudience =
  | { kind: "roles"; roleIds: readonly string[] }
  | { kind: "everyone" }
  | { kind: "here" }

export interface CreateBroadcastMessageInput {
  audience: BroadcastMessageAudience
  content: string
  nonce: string
}

export interface CreateDirectMessageInput {
  content: string
  nonce: string
  replyToMessageId?: string
}

export interface CreateDirectEmbedMessageInput {
  content?: string
  embeds: readonly DiscordStaticEmbed[]
  nonce: string
}

export interface EditDirectEmbedMessageInput {
  content: string
  embeds: readonly DiscordStaticEmbed[]
}

export interface CreateDirectRichEmbedMessageInput {
  content?: string
  embeds: readonly DiscordDirectRichEmbed[]
  nonce: string
}

export interface EditDirectRichEmbedMessageInput {
  content: string
  embeds: readonly DiscordDirectRichEmbed[]
}

export interface EditDirectEmbedCaptionMessageInput {
  content: string
}

export interface CreateDirectComponentMessageInput {
  components: readonly DiscordStaticComponent[]
  nonce: string
  replyToMessageId?: string
}

export interface CreateDirectAttachmentMessageInput {
  bytes: Uint8Array
  content?: string
  description?: string
  filename: string
  nonce: string
  replyToMessageId?: string
}

export interface DiscordDirectMessageUserEvidence {
  bot: boolean
  id: string
  system: boolean
  unknownFieldCount: number
}

export interface DiscordDirectMessageChannelEvidence {
  id: string
  recipient: DiscordDirectMessageUserEvidence
  type: typeof DISCORD_CHANNEL_TYPES.dm
  unknownFieldCount: number
}

export interface CreateMessageForwardInput {
  nonce: string
  sourceChannelId: string
  sourceGuildId: string
  sourceMessageId: string
}

export interface CreateComponentMessageInput {
  allowedMentions: DiscordAllowedMentions
  components: readonly DiscordStaticComponent[]
  nonce: string
  reply?: {
    guildId: string
    messageId: string
  }
}

export interface ComponentMediaMessageUpload {
  slot: number
  bytes: Uint8Array
  filename: string
  description?: string
}
export interface CreateComponentMediaMessageInput {
  allowedMentions: DiscordAllowedMentions
  components: readonly DiscordComponentMediaNode[]
  uploads: readonly ComponentMediaMessageUpload[]
  nonce: string
  reply?: { guildId: string; messageId: string }
}
export interface EditComponentMediaMessageInput {
  allowedMentions: DiscordAllowedMentions
  components: readonly DiscordComponentMediaNode[]
  retained: readonly { id: string; filename: string }[]
  uploads: readonly ComponentMediaMessageUpload[]
  flags: number
}

export interface CreateGuildRichEmbedMessageInput {
  allowedMentions: DiscordAllowedMentions
  content?: string
  embeds: readonly DiscordGuildRichEmbed[]
  nonce: string
  delivery: "ordinary" | "silent"
  reply?: { guildId: string; messageId: string }
}
export interface EditGuildRichEmbedMessageInput {
  allowedMentions: DiscordAllowedMentions
  content: string
  embeds: readonly DiscordGuildRichEmbed[]
}

export interface CreateEmbedMessageInput {
  allowedMentions: DiscordAllowedMentions
  content?: string
  embeds: readonly DiscordStaticEmbed[]
  nonce: string
  reply?: {
    guildId: string
    messageId: string
  }
}

export interface CreatePollInput {
  allowMultiselect: boolean
  answers: ReadonlyArray<{
    customEmojiId?: string
    emoji?: string
    text: string
  }>
  durationHours: number
  nonce: string
  question: string
}

export interface PollVoterPageOptions extends RequestOptions {
  after?: string
  limit?: number
}

export interface CreateChannelFileMessageInput extends EmbedInlineUploadSelection {
  content?: string
  embeds?: readonly DiscordGuildRichEmbed[]
  files: readonly { bytes: Uint8Array; filename: string; description?: string }[]
  nonce: string
  reply?: { guildId: string; messageId: string }
  notifyUserIds?: readonly string[]
  notifyReplyAuthor?: boolean
}

export interface RetainedMessageAttachmentInput { id: string }
export interface EditMessageAttachmentUploadInput { slot: number; bytes: Uint8Array; filename: string; description?: string }
export interface EditMessageAttachmentsInput extends MessageAttachmentEditEmbedInput {
  retained: readonly RetainedMessageAttachmentInput[]
  uploads: readonly EditMessageAttachmentUploadInput[]
  content?: string
}
export interface WebhookCompositionNativeInput extends EditMessageAttachmentsInput {
  attachmentsSelected: boolean
  components?: NonNullable<NormalizedWebhookComposition["components"]>
  poll?: NonNullable<NormalizedWebhookComposition["poll"]>
  username?: string
}

export const MESSAGE_ATTACHMENT_EDIT_TRANSPORT_LIMITS = Object.freeze({ responseBytes: 262_144, wireBytes: 12 * 1_024 * 1_024 })

export const CHANNEL_FILE_MESSAGE_RESPONSE_LIMITS = Object.freeze({ messageBytes: 256 * 1_024 })

export interface CreateAttachmentMessageInput {
  allowedMentions: DiscordAllowedMentions
  bytes: Uint8Array
  content?: string
  description?: string
  filename: string
  nonce: string
  reply?: {
    guildId: string
    messageId: string
  }
}

export interface CreateGuildChannelInput {
  availableTags?: readonly CreateGuildChannelForumTagInput[]
  bitrate?: number
  defaultAutoArchiveDuration?: number
  defaultForumLayout?: number
  defaultReactionEmoji?: {
    emojiId: string | null
    emojiName: string | null
  } | null
  defaultSortOrder?: number | null
  defaultTagSetting?: DiscordForumTagFilter
  defaultThreadRateLimitPerUser?: number
  flags?: number
  name: string
  nsfw?: boolean
  parentId?: string
  position?: number
  permissionOverwrites?: readonly CreateGuildChannelPermissionOverwriteInput[]
  rateLimitPerUser?: number
  rtcRegion?: string | null
  topic?: string | null
  type: number
  userLimit?: number
  videoQualityMode?: number
}

export const GUILD_CHANNEL_CREATION_RESPONSE_LIMITS = Object.freeze({
  inventoryBytes: 2_500_000,
  channelBytes: 256 * 1_024,
})

export interface CreateGuildChannelForumTagInput {
  emojiId: string | null
  emojiName: string | null
  moderated: boolean
  name: string
}

export interface CreateGuildChannelPermissionOverwriteInput {
  allow: string
  deny: string
  id: string
  type: 0 | 1
}

export interface CreateGuildChannelWithInitialOverwritesInput extends CreateGuildChannelInput {
  permissionOverwrites: readonly CreateGuildChannelPermissionOverwriteInput[]
}

export class InitialChannelOverwriteResponseError extends Error {
  override name = "InitialChannelOverwriteResponseError"
  readonly channelId: string | null

  constructor(channelId: string | null) {
    if (channelId !== null) assertCanonicalPositiveSnowflake(channelId, "Discord initial overwrite channel ID")
    super("Discord initial overwrite creation response evidence is unavailable")
    this.channelId = channelId
  }
}

export type ModifyGuildChannelPositionInput =
  | {
      id: string
      position: number
    }
  | {
      id: string
      lockPermissions: false
      parentId: string | null
      position: number
    }

export interface CreateGuildRoleInput {
  hoist: boolean
  mentionable: boolean
  name: string
  permissions: string
  primaryColor: number
}

export interface ModifyGuildRoleInput {
  colors?: {
    primaryColor: number
    secondaryColor: number | null
    tertiaryColor: number | null
  }
  hoist?: boolean
  mentionable?: boolean
  name?: string
  permissions?: string
  roleIcon?:
    | { kind: "clear" }
    | { kind: "image"; bytes: Uint8Array; format: RoleIconFileFormat }
    | { kind: "unicode"; value: string }
}

export interface ModifyGuildRolePositionInput {
  id: string
  position: number
}

export type DiscordGuildRoleMemberCounts = Readonly<Record<string, number>>

export interface CreateGuildEmojiInput {
  bytes: Uint8Array
  format: EmojiFileFormat
  name: string
  roleIds: readonly string[]
}

export interface CreateApplicationEmojiInput {
  bytes: Uint8Array
  format: EmojiFileFormat
  name: string
}

export interface ModifyApplicationEmojiInput {
  name: string
}

export interface ModifyGuildEmojiInput {
  name?: string
  roleIds?: readonly string[]
}

export interface CreateGuildStickerInput {
  bytes: Uint8Array
  description: string
  format: StickerFileFormat
  name: string
  tags: string
}

export interface ModifyGuildStickerInput {
  description?: string | null
  name?: string
  tags?: string
}

export interface CreateGuildSoundboardSoundInput {
  bytes: Uint8Array
  emojiId: string | null
  emojiName: string | null
  format: SoundboardFileFormat
  name: string
  volume: number
}

export interface ModifyGuildSoundboardSoundInput {
  emojiId?: string | null
  emojiName?: string | null
  name?: string
  volume?: number | null
}

export interface EditChannelPermissionOverwriteInput {
  allow: string
  deny: string
  type: 0 | 1
}

export interface CreateForumPostInput {
  allowedMentions: DiscordAllowedMentions
  appliedTagIds?: readonly string[]
  autoArchiveDuration?: number
  content?: string
  files?: readonly {
    bytes: Uint8Array
    filename: string
    description?: string
  }[]
  name: string
  rateLimitPerUser?: number
}

export interface CreateThreadFromMessageInput {
  autoArchiveDuration: number
  name: string
  rateLimitPerUser: number
}

export interface CreateThreadWithoutMessageInput extends CreateThreadFromMessageInput {
  invitable?: boolean
  type: number
}

export interface EditMessageInput {
  allowedMentions: DiscordAllowedMentions
  content: string
}

export interface EditComponentMessageInput {
  allowedMentions: DiscordAllowedMentions
  components: readonly DiscordStaticComponent[]
  flags: number
}

export interface EditEmbedMessageInput {
  allowedMentions: DiscordAllowedMentions
  content: string
  embeds: readonly DiscordStaticEmbed[]
}

export interface EditDirectComponentMessageInput {
  components: readonly DiscordStaticComponent[]
  flags: typeof DISCORD_MESSAGE_FLAGS.isComponentsV2
}

export interface ModifyGuildMemberTimeoutInput {
  communicationDisabledUntil: string | null
}

export interface DiscordBulkGuildBanResponse {
  bannedUserIds: string[]
  failedUserIds: string[]
}

export interface DiscordGuildPruneResponse {
  pruned: number
}

export interface ModifyCurrentApplicationFlagsInput {
  flags: number
}

const CURRENT_APPLICATION_LIMITED_INTENT_FLAG_MASK =
  DISCORD_APPLICATION_FLAGS.gatewayPresenceLimited
  | DISCORD_APPLICATION_FLAGS.gatewayGuildMembersLimited
  | DISCORD_APPLICATION_FLAGS.gatewayMessageContentLimited

export interface DiscordVoiceStateSummary {
  channelId: string | null
  deaf: boolean
  guildId: string | null
  mute: boolean
  selfDeaf: boolean
  selfMute: boolean
  suppressed: boolean
  unknownFieldCount: number
  userId: string
}

export interface DiscordGuildMemberVoiceUpdate {
  deaf: boolean
  mute: boolean
  unknownFieldCount: number
  userId: string
}

export interface DiscordGuildMemberNicknameUpdate {
  nickname: string | null
  userId: string
}

export interface DiscordGuildMemberVerificationUpdate {
  bypassesVerification: boolean
  flags: number
  userId: string
}

export type ModifyGuildMemberVoiceInput =
  | { channelId: string | null }
  | { deaf: boolean }
  | { mute: boolean }

export interface ModifyChannelTypeConversionInput {
  type: 0 | 5
}

export interface ModifyChannelMoveSyncInput {
  parentId: string
  permissionOverwrites: readonly ChannelMoveSyncOverwrite[]
}

export interface SetCurrentStageStateInput extends StageSelfSelection {
  channelId: string
}

export interface SetStageParticipantSuppressedInput {
  channelId: string
  suppressed: boolean
}

const THREAD_DISCOVERY_SEARCH_SUCCESS_ENVELOPE = Symbol("thread-discovery-search")
const THREAD_DISCOVERY_SEARCH_SUCCESS_STATUSES = Object.freeze([200, 202] as const)
const GUILD_LOCALE_PRIVATE_DIAGNOSTICS = Symbol("guild-locale-private-diagnostics")

export interface ThreadSearchDiscoveryResponse {
  status: 200 | 202
  body: unknown
}

interface RequestParameters extends RequestOptions {
  candidateMemberRead?: { absence?: DiscordApiError }
  webhookMessageRead?: WebhookMessageReadInvocation
  accept?: string
  authentication?: "bot" | "none"
  auditReason?: string
  automaticRateLimitRetry?: false
  body?: unknown
  diagnosticRoute?: string
  privateDiagnostics?: typeof GUILD_LOCALE_PRIVATE_DIAGNOSTICS
  expectedSuccessStatus?: number
  expectedSuccessStatuses?: readonly number[]
  successEnvelope?: typeof THREAD_DISCOVERY_SEARCH_SUCCESS_ENVELOPE
  maxResponseBytes?: number
  multipartBody?: FormData | Blob
  requireEmptySuccessBody?: boolean
  projectStrictGuildRead?: (body: string) => unknown
  responseFormat?: "json" | "text"
  suppressFailureCause?: boolean
}

class DiscordTransportError extends Error {
  readonly operationalCategory: OperationalErrorCategory

  constructor(
    message: string,
    operationalCategory: OperationalErrorCategory,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = "DiscordTransportError"
    this.operationalCategory = operationalCategory
  }
}

function finishObservation(
  observation: OperationObservation | undefined,
  completion: Parameters<OperationObservation["end"]>[0],
): void {
  try {
    observation?.end(completion)
  } catch {}
}

function requestErrorCategory(error: unknown): OperationalErrorCategory {
  if (error instanceof DiscordTransportError) return error.operationalCategory
  if (error instanceof GuildOverviewEvidenceError) return "discord-client-error"
  if (error instanceof DiscordApiError) {
    if (error.status === 429) return "discord-rate-limited"
    if (error.status >= 500) return "discord-server-error"
    return "discord-client-error"
  }
  if (error instanceof Error && error.name === "AbortError") return "cancelled"
  return "network-error"
}

function defaultSleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return wait(milliseconds, undefined, signal ? { signal } : undefined)
}

function startRequestTimeout(milliseconds: number): {
  clear: () => void
  signal: AbortSignal
} {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new Error("request timed out"))
  }, milliseconds)
  return {
    clear: () => clearTimeout(timer),
    signal: controller.signal,
  }
}

function errorBody(value: unknown): DiscordErrorBody | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  return value as DiscordErrorBody
}

function privateOwnDataErrorBody(value: unknown): DiscordErrorBody | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const result = Object.create(null) as DiscordErrorBody
  const code = Object.getOwnPropertyDescriptor(value, "code")
  if (code && Object.hasOwn(code, "value") && code.enumerable
    && typeof code.value === "number" && Number.isSafeInteger(code.value) && code.value >= 0) result.code = code.value as number
  const retry = Object.getOwnPropertyDescriptor(value, "retry_after")
  if (retry && Object.hasOwn(retry, "value") && retry.enumerable
    && typeof retry.value === "number" && Number.isFinite(retry.value) && retry.value >= 0) result.retry_after = retry.value as number
  return result
}

function parseJson(text: string): unknown {
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function retryAfterHeaderMilliseconds(
  headers: Headers,
): number | undefined {
  const retryAfter = headers.get("retry-after")
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.ceil(seconds * 1_000)
    }
    const date = Date.parse(retryAfter)
    const now = Date.now()
    if (!Number.isNaN(date) && date >= now) return date - now
  }
  return undefined
}

function retryAfterMilliseconds(
  body: DiscordErrorBody | undefined,
  headers: Headers,
): number | undefined {
  const bodySeconds = body?.retry_after
  if (
    typeof bodySeconds === "number"
    && Number.isFinite(bodySeconds)
    && bodySeconds >= 0
  ) {
    return Math.ceil(bodySeconds * 1_000)
  }

  const retryAfterMs = retryAfterHeaderMilliseconds(headers)
  if (retryAfterMs !== undefined) return retryAfterMs

  const resetAfter = headers.get("x-ratelimit-reset-after")
  if (resetAfter) {
    const seconds = Number(resetAfter)
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.ceil(seconds * 1_000)
    }
  }
  return undefined
}

const TRANSIENT_READ_STATUSES: ReadonlySet<number> = new Set([502, 503, 504])
const READ_RETRY_BASE_DELAY_MS = 100

function localReadRetryDelay(attempt: number, maximumMs: number): number {
  return Math.min(
    maximumMs,
    READ_RETRY_BASE_DELAY_MS * (2 ** Math.min(attempt, 16)),
  )
}

function transientReadRetryDelay(
  response: Response,
  attempt: number,
  maximumMs: number,
): number | undefined {
  const retryAfterPresent = response.headers.has("retry-after")
  if (retryAfterPresent) {
    const delay = retryAfterHeaderMilliseconds(response.headers)
    return delay !== undefined && delay <= maximumMs ? delay : undefined
  }
  return localReadRetryDelay(attempt, maximumMs)
}

type QueryScalar = boolean | number | string
type QueryValue = QueryScalar | readonly QueryScalar[] | undefined

const CHANNEL_FILE_MESSAGE_CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u
const TYPED_ARRAY_PROTOTYPE = Object.getPrototypeOf(Uint8Array.prototype) as object
const TYPED_ARRAY_BYTE_LENGTH = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, "byteLength")!.get!
const TYPED_ARRAY_BUFFER = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, "buffer")!.get!

const DIRECT_STATIC_EMBED_FLAGS = 0
const DIRECT_STATIC_EMBED_CONTENT_CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u
const DIRECT_STATIC_EMBED_SNAPSHOT_LIMITS = Object.freeze({
  arrayItems: 100,
  depth: 16,
  nodes: 4_096,
  objectKeys: 32,
})

const PRIVATE_OWN_DATA_RESPONSE_OPERATIONS: ReadonlySet<DiscordRestOperation> = new Set([
  "create_reusable_channel_invite",
  "get_reusable_channel_invite_metadata",
  "get_guild_overview_metrics",
  "list_guild_overview_members",
  "list_guild_overview_channels",
  "list_guild_member_export_page",
  "list_guild_candidate_channels",
  "get_guild_candidate_member",
  "search_guild_candidate_members",
  "list_guild_overview_roles",
  "get_guild_feature_evidence",
  "modify_guild_features",
  "create_component_media_message",
  "edit_component_media_message",
  "get_component_media_message",
  "create_guild_rich_embed_message",
  "edit_guild_rich_embed_message",
  "get_guild_rich_embed_message",
  "create_silent_embed_message",
  "get_silent_embed_message",
  "get_current_application_tag_evidence",
  "modify_current_application_tags",
  "create_direct_rich_embed_message",
  "edit_direct_rich_embed_message",
  "edit_direct_embed_caption_message",
])

const NUMERIC_PROVIDER_CODE_OPERATIONS: ReadonlySet<DiscordRestOperation> = new Set([
  "get_guild_overview_metrics",
  "list_guild_overview_members",
  "list_guild_overview_channels",
  "list_guild_member_export_page",
  "list_guild_candidate_channels",
  "get_guild_candidate_member",
  "search_guild_candidate_members",
  "list_guild_overview_roles",
  "execute_webhook_thread_publication",
  "get_webhook_thread_publication_message",
  "get_webhook_thread_existing_message",
  "edit_webhook_thread_message",
  "delete_webhook_thread_message",
  "get_webhook_thread_publication_thread",
  "get_guild_feature_evidence",
  "modify_guild_features",
  "create_component_media_message",
  "edit_component_media_message",
  "get_component_media_message",
  "create_guild_rich_embed_message",
  "edit_guild_rich_embed_message",
  "get_guild_rich_embed_message",
  "create_silent_embed_message",
  "get_silent_embed_message",
  "get_current_application_tag_evidence",
  "modify_current_application_tags",
  "create_direct_rich_embed_message",
  "edit_direct_rich_embed_message",
  "edit_direct_embed_caption_message",
  "get_guild_security_evidence",
  "list_guild_security_invites",
  "get_message_for_attachment_edit",
  "edit_message_attachments",
  "replace_invite_target_users_for_management",
  "list_guild_invites_for_target_change",
  "add_invite_target_user_for_management",
  "remove_invite_target_user_for_management",
  "bulk_add_invite_target_users_for_management",
  "bulk_remove_invite_target_users_for_management",
  "get_invite_target_users_for_audit",
  "get_invite_target_users_job_status_for_audit",
  "get_current_application_for_invite",
  "get_invite_target_application",
  "get_invite_target_voice_state",
  "create_channel_special_invite",
  "get_special_invite",
  "get_scheduled_event_for_invite",
  "create_channel_event_invite",
  "get_event_invite",
  "get_event_invite_target_users_job_status",
  "get_event_invite_target_user_ids",
  "list_guild_event_invites",
  "get_channel_for_thread_discovery",
  "get_active_threads_for_discovery",
  "get_archived_threads_for_discovery",
  "get_thread_membership_for_discovery",
  "search_threads_for_discovery",
  "get_channel_for_type_conversion",
  "get_guild_channels_for_type_conversion",
  "get_active_threads_for_type_conversion",
  "get_archived_threads_for_type_conversion",
  "get_webhooks_for_type_conversion",
  "modify_channel_type_conversion",
  "get_channel_for_move_sync",
  "get_guild_channels_for_move_sync",
  "modify_channel_move_sync",
  "get_current_stage_voice_state",
  "set_current_stage_state",
  "get_stage_participant_voice_state",
  "set_stage_participant_suppressed",
  "get_stage_instance_for_association",
  "get_stage_association_scheduled_event",
  "create_associated_stage_instance",
  "modify_associated_stage_instance",
  "delete_associated_stage_instance",
  "create_guild_channel_with_initial_overwrites",
  "create_webhook_with_avatar",
  "modify_webhook_avatar",
  "get_webhook_avatar_state",
  "list_channel_webhook_avatar_states",
  "get_guild_preview",
  "list_sticker_packs",
  "create_channel_file_message",
  "get_channel_file_message",
  "create_positioned_guild_channel",
  "get_guild_channel_creation_inventory",
  "get_created_guild_channel",
])

const CONTENT_SENSITIVE_REST_OPERATIONS: ReadonlySet<DiscordRestOperation> = new Set([
  "get_guild_overview_metrics",
  "list_guild_overview_members",
  "list_guild_overview_channels",
  "list_guild_member_export_page",
  "list_guild_candidate_channels",
  "get_guild_candidate_member",
  "search_guild_candidate_members",
  "list_guild_overview_roles",
  "execute_webhook_thread_publication",
  "get_webhook_thread_publication_message",
  "get_webhook_thread_existing_message",
  "edit_webhook_thread_message",
  "delete_webhook_thread_message",
  "get_webhook_thread_publication_thread",
  "get_guild_feature_evidence",
  "modify_guild_features",
  "create_component_media_message",
  "edit_component_media_message",
  "get_component_media_message",
  "create_guild_rich_embed_message",
  "edit_guild_rich_embed_message",
  "get_guild_rich_embed_message",
  "create_silent_embed_message",
  "get_silent_embed_message",
  "get_current_application_tag_evidence",
  "modify_current_application_tags",
  "create_direct_rich_embed_message",
  "edit_direct_rich_embed_message",
  "edit_direct_embed_caption_message",
  "get_guild_security_evidence",
  "list_guild_security_invites",
  "get_message_for_attachment_edit",
  "edit_message_attachments",
  "replace_invite_target_users_for_management",
  "list_guild_invites_for_target_change",
  "add_invite_target_user_for_management",
  "remove_invite_target_user_for_management",
  "bulk_add_invite_target_users_for_management",
  "bulk_remove_invite_target_users_for_management",
  "get_invite_target_users_for_audit",
  "get_invite_target_users_job_status_for_audit",
  "get_current_application_for_invite",
  "get_invite_target_application",
  "get_invite_target_voice_state",
  "create_channel_special_invite",
  "get_special_invite",
  "get_scheduled_event_for_invite",
  "create_channel_event_invite",
  "get_event_invite",
  "get_event_invite_target_users_job_status",
  "get_event_invite_target_user_ids",
  "list_guild_event_invites",
  "get_channel_for_thread_discovery",
  "get_active_threads_for_discovery",
  "get_archived_threads_for_discovery",
  "get_thread_membership_for_discovery",
  "search_threads_for_discovery",
  "get_channel_for_type_conversion",
  "get_guild_channels_for_type_conversion",
  "get_active_threads_for_type_conversion",
  "get_archived_threads_for_type_conversion",
  "get_webhooks_for_type_conversion",
  "modify_channel_type_conversion",
  "get_channel_for_move_sync",
  "get_guild_channels_for_move_sync",
  "modify_channel_move_sync",
  "get_current_stage_voice_state",
  "set_current_stage_state",
  "get_stage_participant_voice_state",
  "set_stage_participant_suppressed",
  "get_stage_instance_for_association",
  "get_stage_association_scheduled_event",
  "create_associated_stage_instance",
  "modify_associated_stage_instance",
  "delete_associated_stage_instance",
  "create_guild_channel_with_initial_overwrites",
  "create_webhook_with_avatar",
  "modify_webhook_avatar",
  "get_webhook_avatar_state",
  "list_channel_webhook_avatar_states",
  "get_guild_preview",
  "list_sticker_packs",
  "create_positioned_guild_channel",
  "get_guild_channel_creation_inventory",
  "get_created_guild_channel",
  "create_channel_file_message",
  "get_channel_file_message",
  "create_direct_embed_message",
  "edit_direct_embed_message",
  "get_direct_message",
  "list_direct_messages",
  "get_guild_media",
  "modify_guild_media",
  "get_guild_bot_profile",
  "modify_current_guild_bot_profile",
  "add_own_reaction",
  "add_thread_member",
  "bulk_guild_ban",
  "begin_guild_prune",
  "crosspost_message",
  "create_application_emoji",
  "create_component_message",
  "create_forum_post",
  "create_forum_channel",
  "get_created_forum_channel",
  "get_forum_post_thread",
  "get_forum_post_starter_message",
  "create_direct_attachment_message",
  "create_guild_auto_moderation_rule",
  "create_guild_application_command",
  "create_guild_ban",
  "create_interaction_response",
  "create_interaction_followup",
  "create_immediate_interaction_response",
  "create_guild_emoji",
  "create_guild_soundboard_sound",
  "send_soundboard_sound",
  "create_guild_sticker",
  "create_guild_template",
  "get_reusable_channel_invite_metadata",
  "create_reusable_channel_invite",
  "create_channel_invite",
  "create_stage_instance",
  "create_webhook",
  "execute_webhook",
  "delete_application_emoji",
  "delete_guild_channel",
  "delete_guild_auto_moderation_rule",
  "delete_guild_emoji",
  "delete_guild_soundboard_sound",
  "delete_guild_sticker",
  "delete_guild_template",
  "delete_guild_integration",
  "delete_webhook",
  "delete_webhook_message",
  "delete_stage_instance",
  "delete_all_message_reactions",
  "delete_all_message_reactions_for_emoji",
  "delete_own_reaction",
  "delete_user_reaction",
  "edit_component_message",
  "edit_guild_application_command",
  "edit_original_interaction_response",
  "follow_announcement_channel",
  "consume_application_entitlement",
  "create_application_test_entitlement",
  "delete_application_test_entitlement",
  "get_application_emoji",
  "get_application_activity_instance",
  "get_application_entitlement",
  "get_global_application_command",
  "get_guild_application_command",
  "get_current_user_voice_state",
  "get_guild_auto_moderation_rule",
  "get_guild_emoji",
  "get_guild_incident_actions",
  "get_guild_vanity_url",
  "get_guild_profile",
  "get_forum_tags",
  "get_guild_soundboard_sound",
  "get_guild_sticker",
  "get_guild_voice_state",
  "get_thread_member",
  "list_thread_members",
  "get_thread_state",
  "get_stage_instance",
  "get_channel_metadata",
  "get_guild_onboarding",
  "get_guild_welcome_screen",
  "get_invite",
  "get_invite_target_users",
  "get_invite_target_users_job_status",
  "get_interaction_followup",
  "get_webhook",
  "get_webhook_message",
  "join_thread",
  "list_guild_invites",
  "list_guild_integrations",
  "list_guild_webhooks",
  "list_application_emojis",
  "list_application_entitlements",
  "list_application_role_connection_metadata",
  "list_application_skus",
  "list_application_subscriptions",
  "get_application_subscription",
  "list_channel_webhooks",
  "list_guild_auto_moderation_rules",
  "list_global_application_commands",
  "list_current_user_guilds",
  "list_guild_application_command_permissions",
  "list_guild_application_commands",
  "list_guild_emojis",
  "list_default_soundboard_sounds",
  "list_guild_soundboard_sounds",
  "list_guild_stickers",
  "list_guild_templates",
  "trigger_typing_indicator",
  "list_guild_scheduled_event_users",
  "leave_guild",
  "leave_thread",
  "list_reaction_users",
  "modify_application_emoji",
  "modify_guild_emoji",
  "modify_forum_tags",
  "modify_guild_soundboard_sound",
  "modify_guild_auto_moderation_rule",
  "modify_guild_sticker",
  "modify_guild_template",
  "modify_current_member_nickname",
  "modify_guild_member_nickname",
  "modify_guild_member_verification_bypass",
  "modify_guild_member_timeout",
  "modify_guild_member_voice",
  "modify_thread_state",
  "modify_webhook",
  "modify_webhook_message",
  "modify_stage_instance",
  "modify_guild_onboarding",
  "modify_guild_incident_actions",
  "replace_channel_permission_overwrites",
  "modify_guild_profile",
  "modify_guild_channel_positions",
  "modify_guild_role_positions",
  "modify_guild_welcome_screen",
  "modify_channel_metadata",
  "replace_application_role_connection_metadata",
  "delete_invite",
  "search_guild_members",
  "search_guild_messages",
  "set_voice_channel_status",
  "sync_guild_template",
  "remove_thread_member",
  "remove_guild_ban",
  "remove_guild_member",
])

const THREAD_METADATA_RESPONSE_KEYS = [
  "archive_timestamp",
  "archived",
  "auto_archive_duration",
  "create_timestamp",
  "invitable",
  "locked",
] as const

const STAGE_INSTANCE_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "channel_id",
  "discoverable_disabled",
  "guild_id",
  "guild_scheduled_event_id",
  "id",
  "privacy_level",
  "topic",
])

const SOUNDBOARD_SOUND_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "available",
  "emoji_id",
  "emoji_name",
  "guild_id",
  "name",
  "sound_id",
  "user",
  "volume",
])

const CHANNEL_METADATA_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.category,
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.stageVoice,
  DISCORD_CHANNEL_TYPES.text,
  DISCORD_CHANNEL_TYPES.voice,
])
const CHANNEL_METADATA_TOPIC_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.text,
])
const CHANNEL_METADATA_NSFW_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.stageVoice,
  DISCORD_CHANNEL_TYPES.text,
  DISCORD_CHANNEL_TYPES.voice,
])
const CHANNEL_METADATA_RATE_LIMIT_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.stageVoice,
  DISCORD_CHANNEL_TYPES.text,
  DISCORD_CHANNEL_TYPES.voice,
])
const CHANNEL_METADATA_AUTO_ARCHIVE_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.text,
])
const CHANNEL_METADATA_THREAD_RATE_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.text,
])
const CHANNEL_METADATA_VOICE_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.stageVoice,
  DISCORD_CHANNEL_TYPES.voice,
])
const CHANNEL_METADATA_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "applied_tags",
  "application_id",
  "available_tags",
  "bitrate",
  "default_auto_archive_duration",
  "default_forum_layout",
  "default_reaction_emoji",
  "default_sort_order",
  "default_tag_setting",
  "default_thread_rate_limit_per_user",
  "flags",
  "guild_id",
  "icon",
  "id",
  "last_message_id",
  "last_pin_timestamp",
  "managed",
  "member",
  "member_count",
  "message_count",
  "name",
  "nsfw",
  "owner_id",
  "parent_id",
  "permission_overwrites",
  "permissions",
  "position",
  "rate_limit_per_user",
  "recipients",
  "rtc_region",
  "thread_metadata",
  "topic",
  "total_message_sent",
  "type",
  "user_limit",
  "video_quality_mode",
])
const THREAD_STATE_RESPONSE_KEYS: readonly string[] = [...CHANNEL_METADATA_RESPONSE_KEYS]
const CHANNEL_METADATA_OVERWRITE_KEYS: ReadonlySet<string> = new Set([
  "allow",
  "deny",
  "id",
  "type",
])
const MODIFY_CHANNEL_METADATA_KEYS: ReadonlySet<string> = new Set([
  "flags",
  "defaultTagSetting",
  "bitrate",
  "defaultAutoArchiveDuration",
  "defaultThreadRateLimitPerUser",
  "name",
  "nsfw",
  "rateLimitPerUser",
  "rtcRegion",
  "topic",
  "userLimit",
  "videoQualityMode",
  "defaultForumLayout",
  "defaultReactionEmoji",
  "defaultSortOrder",
])
const FORUM_TAG_RESPONSE_KEYS = [
  "emoji_id",
  "emoji_name",
  "id",
  "moderated",
  "name",
] as const
const MODIFY_FORUM_TAG_KEYS = [
  "emojiId",
  "emojiName",
  "id",
  "moderated",
  "name",
] as const

function inviteEvidenceError(): InviteEvidenceError {
  return new InviteEvidenceError("Discord returned an invalid guild invite inventory")
}

const INVITE_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "approximate_member_count",
  "approximate_presence_count",
  "channel",
  "code",
  "created_at",
  "expires_at",
  "flags",
  "guild",
  "guild_scheduled_event",
  "inviter",
  "max_age",
  "max_uses",
  "roles",
  "stage_instance",
  "target_application",
  "target_type",
  "target_user",
  "temporary",
  "type",
  "uses",
])
const INVITE_ROLE_KEYS: ReadonlySet<string> = new Set([
  "color",
  "colors",
  "icon",
  "id",
  "name",
  "position",
  "unicode_emoji",
])

function projectedInviteId(value: unknown): string | null {
  if (value === undefined || value === null) return null
  const id = typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>).id
    : undefined
  if (
    !value
    || typeof value !== "object"
    || Array.isArray(value)
    || typeof id !== "string"
  ) {
    throw inviteEvidenceError()
  }
  try {
    assertPositiveSnowflake(id, "Discord invite projected ID")
  } catch {
    throw inviteEvidenceError()
  }
  return id
}

function inviteTimestamp(value: unknown, nullable: boolean): string | null {
  if (nullable && value === null) return null
  if (
    typeof value !== "string"
    || !ISO_8601_TIMESTAMP_PATTERN.test(value)
    || Number.isNaN(Date.parse(value))
  ) {
    throw inviteEvidenceError()
  }
  return new Date(value).toISOString()
}

function inviteInteger(value: unknown, maximum = Number.MAX_SAFE_INTEGER): number {
  if (
    !Number.isSafeInteger(value)
    || (value as number) < 0
    || (value as number) > maximum
  ) {
    throw inviteEvidenceError()
  }
  return value as number
}

function inviteCode(record: Record<string, unknown>): string {
  if (
    typeof record.code !== "string"
    || record.code.length < 1
    || record.code.length > INVITE_LIMITS.codeCharacters
    || URL_DOT_PATH_SEGMENTS.has(record.code)
    || /[\u0000-\u001F\u007F]/u.test(record.code)
  ) {
    throw inviteEvidenceError()
  }
  try {
    encodeURIComponent(record.code)
  } catch {
    throw inviteEvidenceError()
  }
  return record.code
}

function projectGuildVanityUrl(value: unknown): DiscordGuildVanitySummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new InviteEvidenceError(
      "Discord returned invalid guild vanity URL evidence",
    )
  }
  const record = value as Record<string, unknown>
  let code: string | null
  try {
    code = record.code === null ? null : inviteCode(record)
  } catch {
    throw new InviteEvidenceError(
      "Discord returned invalid guild vanity URL evidence",
    )
  }
  if (!Number.isSafeInteger(record.uses) || (record.uses as number) < 0) {
    throw new InviteEvidenceError(
      "Discord returned invalid guild vanity URL evidence",
    )
  }
  return {
    code,
    unknownFieldCount: Object.keys(record)
      .filter((key) => key !== "code" && key !== "uses")
      .length,
    uses: record.uses as number,
  }
}

function projectInviteRoleIds(value: unknown): string[] {
  const roles = value ?? []
  if (!Array.isArray(roles) || roles.length > INVITE_LIMITS.roleIds) {
    throw inviteEvidenceError()
  }
  const roleIds = roles.map(projectedInviteId)
  if (roleIds.some((roleId) => roleId === null)) throw inviteEvidenceError()
  const exactRoleIds = roleIds as string[]
  if (new Set(exactRoleIds).size !== exactRoleIds.length) throw inviteEvidenceError()
  return exactRoleIds.sort(compareDiscordSnowflakes)
}

function projectInviteIdentity(value: unknown): DiscordInviteIdentitySummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw inviteEvidenceError()
  }
  const record = value as Record<string, unknown>
  return {
    channelId: projectedInviteId(record.channel),
    code: inviteCode(record),
    guildId: projectedInviteId(record.guild),
    roleIds: projectInviteRoleIds(record.roles),
    type: inviteInteger(record.type),
  }
}

const INVITE_TARGET_USERS_JOB_KEYS: ReadonlySet<string> = new Set([
  "completed_at",
  "created_at",
  "error_message",
  "processed_users",
  "status",
  "total_users",
])

function projectInviteTargetUsersJobStatus(
  value: unknown,
): DiscordInviteTargetUsersJobStatus {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw inviteEvidenceError()
  }
  const record = value as Record<string, unknown>
  const status = inviteInteger(record.status, 3)
  const totalUsers = inviteInteger(record.total_users, INVITE_LIMITS.targetUserIds)
  const processedUsers = inviteInteger(
    record.processed_users,
    INVITE_LIMITS.targetUserIds,
  )
  const errorMessage = record.error_message
  if (
    processedUsers > totalUsers
    || !(errorMessage === null || (
      typeof errorMessage === "string"
      && errorMessage.length <= INVITE_LIMITS.capabilityFileBytes
    ))
  ) {
    throw inviteEvidenceError()
  }
  return {
    completedAt: inviteTimestamp(record.completed_at, true),
    createdAt: inviteTimestamp(record.created_at, false) as string,
    errorPresent: errorMessage !== null,
    processedUsers,
    status: status as DiscordInviteTargetUsersJobStatus["status"],
    totalUsers,
    unknownFieldCount: countUnknownFields(
      record,
      [...INVITE_TARGET_USERS_JOB_KEYS],
    ),
  }
}

function projectInviteTargetUserIds(value: string): string[] {
  const lines = value.split(/\r?\n/u)
  if (lines.at(-1) === "") lines.pop()
  if (
    lines[0] !== "user_id"
    || lines.length < 2
    || lines.length > INVITE_LIMITS.targetUserIds + 1
  ) {
    throw inviteEvidenceError()
  }
  const ids = lines.slice(1)
  try {
    for (const id of ids) {
      assertPositiveSnowflake(id, "Discord invite target user ID")
      if (BigInt(id).toString() !== id) throw inviteEvidenceError()
    }
  } catch {
    throw inviteEvidenceError()
  }
  if (new Set(ids).size !== ids.length) throw inviteEvidenceError()
  return ids.sort(compareDiscordSnowflakes)
}

const CREATE_CHANNEL_INVITE_INPUT_KEYS: ReadonlySet<string> = new Set([
  "maxAgeSeconds",
  "maxUses",
  "roleIds",
  "targetUserIds",
  "temporaryMembership",
])
const STREAM_INVITE_TARGET_TYPE = 1
const EMBEDDED_APPLICATION_INVITE_TARGET_TYPE = 2

function canonicalInviteRoleIds(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > INVITE_LIMITS.roleIds) return false
  try {
    for (const id of value) {
      assertPositiveSnowflake(id, "Discord invite role ID")
      if (BigInt(id).toString() !== id) return false
    }
  } catch {
    return false
  }
  if (new Set(value).size !== value.length) return false
  return value.every((id, index) => (
    index === 0 || compareDiscordSnowflakes(value[index - 1] as string, id) < 0
  ))
}

function canonicalInviteTargetUserIds(value: unknown): boolean {
  if (value === null) return true
  if (
    !Array.isArray(value)
    || value.length < 1
    || value.length > INVITE_LIMITS.targetUserIds
  ) return false
  try {
    for (const id of value) {
      assertPositiveSnowflake(id, "Discord invite target user ID")
      if (BigInt(id).toString() !== id) return false
    }
  } catch {
    return false
  }
  if (new Set(value).size !== value.length) return false
  return value.every((id, index) => (
    index === 0 || compareDiscordSnowflakes(value[index - 1] as string, id) < 0
  ))
}

function assertCreateChannelInviteInput(input: CreateChannelInviteInput): void {
  if (
    !input
    || typeof input !== "object"
    || Array.isArray(input)
    || !hasOnlyKeys(
      input as unknown as Record<string, unknown>,
      [...CREATE_CHANNEL_INVITE_INPUT_KEYS],
    )
    || !Number.isInteger(input.maxAgeSeconds)
    || input.maxAgeSeconds < INVITE_LIMITS.minAgeSeconds
    || input.maxAgeSeconds > INVITE_LIMITS.maxAgeSeconds
    || !Number.isInteger(input.maxUses)
    || input.maxUses < 1
    || input.maxUses > INVITE_LIMITS.maxUses
    || !canonicalInviteRoleIds(input.roleIds)
    || !canonicalInviteTargetUserIds(input.targetUserIds)
    || typeof input.temporaryMembership !== "boolean"
  ) {
    throw new RangeError(
      "Discord invite creation requires finite age, finite uses, canonical acceptance, canonical role assignment, and explicit temporary membership",
    )
  }
}

function encodedInviteCode(code: string, description: string): string {
  if (
    typeof code !== "string"
    || code.length < 1
    || code.length > INVITE_LIMITS.codeCharacters
    || URL_DOT_PATH_SEGMENTS.has(code)
    || /[\u0000-\u001F\u007F]/u.test(code)
  ) {
    throw new RangeError(`${description} code is invalid`)
  }
  try {
    return encodeURIComponent(code)
  } catch {
    throw new RangeError(`${description} code is invalid`)
  }
}

function inviteTargetUsersCsv(ids: readonly string[]): string {
  return `user_id\n${ids.join("\n")}\n`
}

function parseReusableInviteEvidence(value: unknown): unknown {
  if (typeof value !== "string") throw inviteEvidenceError()
  try { return parseStrictConfigJson(value.endsWith("\n") ? value : value + "\n") } catch { throw inviteEvidenceError() }
}

function projectReusableInvite(value: unknown): DiscordInviteSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw inviteEvidenceError()
  const record = value as Record<string, unknown>
  if (!Object.hasOwn(record, "expires_at") || record.guild_scheduled_event != null || record.stage_instance != null
    || (Object.hasOwn(record, "roles") && (!Array.isArray(record.roles) || record.roles.length !== 0))) throw inviteEvidenceError()
  return projectInviteSummary(value, (timestamp, nullable) => nullable && timestamp === null ? null : normalizeExactIsoTimestamp(timestamp))
}

function projectInvite(value: unknown): DiscordInviteSummary {
  return projectInviteSummary(value, inviteTimestamp)
}

function projectInviteSummary(value: unknown, timestamp: typeof inviteTimestamp): DiscordInviteSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw inviteEvidenceError()
  }
  const record = value as Record<string, unknown>
  if (
    typeof record.temporary !== "boolean"
  ) {
    throw inviteEvidenceError()
  }
  const rolesValue = record.roles ?? []
  const exactRoleIds = projectInviteRoleIds(rolesValue)
  if (!Array.isArray(rolesValue)) throw inviteEvidenceError()
  const roles = rolesValue
  const unknownFieldCount = countUnknownFields(record, [...INVITE_RESPONSE_KEYS])
    + roles.reduce((total, role) => {
        if (!role || typeof role !== "object" || Array.isArray(role)) {
          throw inviteEvidenceError()
        }
        return total + countUnknownFields(
          role as Record<string, unknown>,
          [...INVITE_ROLE_KEYS],
        )
      }, 0)
  const targetType = record.target_type === undefined || record.target_type === null
    ? null
    : inviteInteger(record.target_type)
  return {
    channelId: projectedInviteId(record.channel),
    code: inviteCode(record),
    createdAt: timestamp(record.created_at, false) as string,
    expiresAt: timestamp(record.expires_at, true),
    flags: record.flags === undefined ? 0 : inviteInteger(record.flags),
    guildId: projectedInviteId(record.guild),
    inviterUserId: projectedInviteId(record.inviter),
    maxAge: inviteInteger(record.max_age, INVITE_LIMITS.maxAgeSeconds),
    maxUses: inviteInteger(record.max_uses, INVITE_LIMITS.maxUses),
    roleIds: exactRoleIds,
    targetApplicationId: projectedInviteId(record.target_application),
    targetType,
    targetUserId: projectedInviteId(record.target_user),
    temporary: record.temporary,
    type: inviteInteger(record.type),
    ...(unknownFieldCount > 0 ? { unknownFieldCount } : {}),
    uses: inviteInteger(record.uses),
  }
}

const GUILD_TEMPLATE_KEYS: ReadonlySet<string> = new Set([
  "code",
  "created_at",
  "creator",
  "creator_id",
  "description",
  "is_dirty",
  "name",
  "serialized_source_guild",
  "source_guild_id",
  "updated_at",
  "usage_count",
])

function guildTemplateEvidenceError(): GuildTemplateEvidenceError {
  return new GuildTemplateEvidenceError("Discord returned invalid guild-template evidence")
}

function guildTemplateText(
  value: unknown,
  maximum: number,
  nullable: boolean,
  minimum = 1,
): string | null {
  if (nullable && value === null) return null
  if (
    typeof value !== "string"
    || [...value].length < minimum
    || [...value].length > maximum
    || /[\u0000-\u001F\u007F]/u.test(value)
  ) {
    throw guildTemplateEvidenceError()
  }
  try {
    encodeURIComponent(value)
  } catch {
    throw guildTemplateEvidenceError()
  }
  return value
}

function guildTemplateCode(value: unknown): string {
  if (
    typeof value !== "string"
    || value.length < 1
    || value.length > GUILD_TEMPLATE_LIMITS.codeCharacters
    || URL_DOT_PATH_SEGMENTS.has(value)
    || /[\u0000-\u001F\u007F]/u.test(value)
  ) {
    throw guildTemplateEvidenceError()
  }
  try {
    encodeURIComponent(value)
  } catch {
    throw guildTemplateEvidenceError()
  }
  return value
}

function guildTemplateTimestamp(value: unknown): string {
  if (
    typeof value !== "string"
    || !ISO_8601_TIMESTAMP_PATTERN.test(value)
    || Number.isNaN(Date.parse(value))
  ) {
    throw guildTemplateEvidenceError()
  }
  return new Date(value).toISOString()
}

function projectGuildTemplate(value: unknown): DiscordGuildTemplateSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw guildTemplateEvidenceError()
  }
  const record = value as Record<string, unknown>
  if (
    typeof record.creator_id !== "string"
    || typeof record.source_guild_id !== "string"
    || !record.creator
    || typeof record.creator !== "object"
    || Array.isArray(record.creator)
    || (record.creator as Record<string, unknown>).id !== record.creator_id
  ) {
    throw guildTemplateEvidenceError()
  }
  try {
    assertPositiveSnowflake(record.creator_id, "Discord guild-template creator ID")
    assertPositiveSnowflake(record.source_guild_id, "Discord guild-template source guild ID")
  } catch {
    throw guildTemplateEvidenceError()
  }
  if (
    !Number.isSafeInteger(record.usage_count)
    || (record.usage_count as number) < 0
    || !record.serialized_source_guild
    || typeof record.serialized_source_guild !== "object"
    || Array.isArray(record.serialized_source_guild)
    || !(record.is_dirty === null || typeof record.is_dirty === "boolean")
  ) {
    throw guildTemplateEvidenceError()
  }
  return {
    code: guildTemplateCode(record.code),
    createdAt: guildTemplateTimestamp(record.created_at),
    creatorId: record.creator_id,
    description: guildTemplateText(
      record.description,
      GUILD_TEMPLATE_LIMITS.descriptionCharacters,
      true,
      0,
    ),
    isDirty: record.is_dirty,
    name: guildTemplateText(
      record.name,
      GUILD_TEMPLATE_LIMITS.nameCharacters,
      false,
    ) as string,
    serializedSourceGuild: record.serialized_source_guild as Record<string, unknown>,
    sourceGuildId: record.source_guild_id,
    unknownFieldCount: Object.keys(record)
      .filter((key) => !GUILD_TEMPLATE_KEYS.has(key)).length,
    updatedAt: guildTemplateTimestamp(record.updated_at),
    usageCount: record.usage_count as number,
  }
}

function assertGuildTemplateInput(
  value: CreateGuildTemplateInput | ModifyGuildTemplateInput,
  requireName: boolean,
): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord guild-template metadata must be an object")
  }
  const keys = Object.keys(value)
  if (
    keys.some((key) => key !== "description" && key !== "name")
    || requireName && !keys.includes("name")
    || !requireName && keys.length < 1
  ) {
    throw new RangeError("Discord guild-template metadata fields are invalid")
  }
  if (value.name !== undefined) {
    guildTemplateText(value.name, GUILD_TEMPLATE_LIMITS.nameCharacters, false)
  }
  if (value.description !== undefined) {
    guildTemplateText(
      value.description,
      GUILD_TEMPLATE_LIMITS.descriptionCharacters,
      true,
      0,
    )
  }
}

function encodedGuildTemplateCode(code: string): string {
  return encodeURIComponent(guildTemplateCode(code))
}

const ONBOARDING_KEYS = [
  "default_channel_ids",
  "enabled",
  "guild_id",
  "mode",
  "prompts",
] as const
const ONBOARDING_PROMPT_KEYS = [
  "id",
  "in_onboarding",
  "options",
  "required",
  "single_select",
  "title",
  "type",
] as const
const ONBOARDING_OPTION_KEYS = [
  "channel_ids",
  "description",
  "emoji",
  "id",
  "role_ids",
  "title",
] as const
const ONBOARDING_EMOJI_KEYS = ["animated", "id", "name"] as const
const APPLICATION_EMOJI_KEYS = [
  "animated",
  "available",
  "id",
  "managed",
  "name",
  "require_colons",
  "roles",
  "user",
] as const
const APPLICATION_EMOJI_INVENTORY_KEYS = ["items"] as const
const ONBOARDING_INPUT_KEYS = [
  "defaultChannelIds",
  "enabled",
  "mode",
  "prompts",
] as const
const ONBOARDING_PROMPT_INPUT_KEYS = [
  "id",
  "inOnboarding",
  "options",
  "required",
  "singleSelect",
  "title",
  "type",
] as const
const ONBOARDING_OPTION_INPUT_KEYS = [
  "channelIds",
  "description",
  "emoji",
  "id",
  "roleIds",
  "title",
] as const
const ONBOARDING_EMOJI_INPUT_KEYS = ["animated", "id", "name"] as const
const ONBOARDING_ENUM_VALUES: ReadonlySet<number> = new Set([0, 1])
const ONBOARDING_TEXT_CONTROL_PATTERN = /[\u0000\u007F]/u

interface ProjectedOnboardingOption {
  option: DiscordGuildOnboardingOption
  unknownFieldCount: number
}

interface ProjectedOnboardingPrompt {
  prompt: DiscordGuildOnboardingPrompt
  unknownEnumCount: number
  unknownFieldCount: number
}

function onboardingEvidenceError(options?: ErrorOptions): OnboardingEvidenceError {
  return new OnboardingEvidenceError(
    "Discord returned invalid guild onboarding evidence",
    options,
  )
}

function countUnknownFields(
  value: Record<string, unknown>,
  knownKeys: readonly string[],
): number {
  return Object.keys(value).filter((key) => !knownKeys.includes(key)).length
}

function onboardingReturnedText(
  value: unknown,
  nullable: boolean,
): string | null {
  if (value === null && nullable) return null
  if (
    typeof value !== "string"
    || [...value].length > ONBOARDING_LIMITS.auditTextCharacters
    || ONBOARDING_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw onboardingEvidenceError()
  }
  try {
    assertValidUnicode(value, "Discord onboarding text")
  } catch (error) {
    throw onboardingEvidenceError({ cause: error })
  }
  return value
}

function onboardingReturnedIds(
  value: unknown,
  maximum: number,
): string[] {
  if (!Array.isArray(value) || value.length > maximum) {
    throw onboardingEvidenceError()
  }
  const ids: string[] = []
  try {
    for (const entry of value) {
      assertPositiveSnowflake(entry as string, "Discord onboarding reference ID")
      ids.push(entry as string)
    }
  } catch (error) {
    throw onboardingEvidenceError({ cause: error })
  }
  return ids
}

function projectOnboardingEmoji(
  value: unknown,
): { emoji: DiscordOnboardingEmoji | null; unknownFieldCount: number } {
  if (value === undefined || value === null) {
    return { emoji: null, unknownFieldCount: 0 }
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw onboardingEvidenceError()
  }
  const record = value as Record<string, unknown>
  const id = record.id
  const name = record.name
  if (
    !Object.hasOwn(record, "id")
    || !Object.hasOwn(record, "name")
    || !(id === null || typeof id === "string")
    || !(name === null || typeof name === "string")
    || !(record.animated === undefined || typeof record.animated === "boolean")
    || (id === null && name === null)
  ) {
    throw onboardingEvidenceError()
  }
  try {
    if (typeof id === "string") {
      assertPositiveSnowflake(id, "Discord onboarding emoji ID")
    }
    if (typeof name === "string") onboardingReturnedText(name, false)
  } catch (error) {
    if (error instanceof OnboardingEvidenceError) throw error
    throw onboardingEvidenceError({ cause: error })
  }
  return {
    emoji: {
      animated: record.animated === true,
      id,
      name,
    },
    unknownFieldCount: countUnknownFields(record, ONBOARDING_EMOJI_KEYS),
  }
}

function projectOnboardingOption(value: unknown): ProjectedOnboardingOption {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw onboardingEvidenceError()
  }
  const record = value as Record<string, unknown>
  if (
    typeof record.id !== "string"
    || !Array.isArray(record.channel_ids)
    || !Array.isArray(record.role_ids)
    || !(record.description === null || typeof record.description === "string")
  ) {
    throw onboardingEvidenceError()
  }
  try {
    assertPositiveSnowflake(record.id, "Discord onboarding option ID")
  } catch (error) {
    throw onboardingEvidenceError({ cause: error })
  }
  const emoji = projectOnboardingEmoji(record.emoji)
  return {
    option: {
      channelIds: onboardingReturnedIds(
        record.channel_ids,
        ONBOARDING_LIMITS.auditReferencesPerOption,
      ),
      description: onboardingReturnedText(record.description, true),
      emoji: emoji.emoji,
      id: record.id,
      roleIds: onboardingReturnedIds(
        record.role_ids,
        ONBOARDING_LIMITS.auditReferencesPerOption,
      ),
      title: onboardingReturnedText(record.title, false) as string,
    },
    unknownFieldCount:
      countUnknownFields(record, ONBOARDING_OPTION_KEYS)
      + emoji.unknownFieldCount,
  }
}

function projectOnboardingPrompt(value: unknown): ProjectedOnboardingPrompt {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw onboardingEvidenceError()
  }
  const record = value as Record<string, unknown>
  if (
    typeof record.id !== "string"
    || !Number.isSafeInteger(record.type)
    || !Array.isArray(record.options)
    || record.options.length > ONBOARDING_LIMITS.auditOptionsPerPrompt
    || typeof record.single_select !== "boolean"
    || typeof record.required !== "boolean"
    || typeof record.in_onboarding !== "boolean"
  ) {
    throw onboardingEvidenceError()
  }
  try {
    assertPositiveSnowflake(record.id, "Discord onboarding prompt ID")
  } catch (error) {
    throw onboardingEvidenceError({ cause: error })
  }
  const options = record.options.map(projectOnboardingOption)
  return {
    prompt: {
      id: record.id,
      inOnboarding: record.in_onboarding,
      options: options.map((entry) => entry.option),
      required: record.required,
      singleSelect: record.single_select,
      title: onboardingReturnedText(record.title, false) as string,
      type: record.type as number,
    },
    unknownEnumCount: ONBOARDING_ENUM_VALUES.has(record.type as number) ? 0 : 1,
    unknownFieldCount:
      countUnknownFields(record, ONBOARDING_PROMPT_KEYS)
      + options.reduce((total, entry) => total + entry.unknownFieldCount, 0),
  }
}

function projectGuildOnboarding(
  value: unknown,
  guildId: string,
): DiscordGuildOnboarding {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw onboardingEvidenceError()
  }
  const record = value as Record<string, unknown>
  if (
    record.guild_id !== guildId
    || typeof record.enabled !== "boolean"
    || !Number.isSafeInteger(record.mode)
    || !Array.isArray(record.prompts)
    || record.prompts.length > ONBOARDING_LIMITS.auditPrompts
  ) {
    throw onboardingEvidenceError()
  }
  const prompts = record.prompts.map(projectOnboardingPrompt)
  const optionCount = prompts.reduce(
    (total, entry) => total + entry.prompt.options.length,
    0,
  )
  if (optionCount > ONBOARDING_LIMITS.auditTotalOptions) {
    throw onboardingEvidenceError()
  }
  return {
    defaultChannelIds: onboardingReturnedIds(
      record.default_channel_ids,
      DISCORD_LIMITS.guildChannels,
    ),
    enabled: record.enabled,
    guildId,
    mode: record.mode as number,
    prompts: prompts.map((entry) => entry.prompt),
    unknownEnumCount:
      (ONBOARDING_ENUM_VALUES.has(record.mode as number) ? 0 : 1)
      + prompts.reduce((total, entry) => total + entry.unknownEnumCount, 0),
    unknownFieldCount:
      countUnknownFields(record, ONBOARDING_KEYS)
      + prompts.reduce((total, entry) => total + entry.unknownFieldCount, 0),
  }
}

function assertOnboardingInputText(
  value: unknown,
  maximum: number,
  name: string,
  allowEmpty = false,
): asserts value is string {
  if (
    typeof value !== "string"
    || value.trim() !== value
    || (!allowEmpty && value.length === 0)
    || [...value].length > maximum
    || ONBOARDING_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw new RangeError(`${name} is invalid`)
  }
  assertValidUnicode(value, name)
}

function assertOnboardingInputIds(
  value: unknown,
  maximum: number,
  name: string,
): asserts value is readonly string[] {
  if (!Array.isArray(value) || value.length > maximum) {
    throw new RangeError(`${name} is invalid`)
  }
  for (const entry of value) {
    assertPositiveSnowflake(entry as string, name)
  }
  if (new Set(value).size !== value.length) {
    throw new RangeError(`${name} must be unique`)
  }
}

function assertOnboardingEmojiInput(
  value: unknown,
): asserts value is DiscordOnboardingEmojiInput | null {
  if (value === null) return
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord onboarding emoji must be an exact object or null")
  }
  const record = value as Record<string, unknown>
  if (
    !hasOnlyKeys(record, ONBOARDING_EMOJI_INPUT_KEYS)
    || typeof record.animated !== "boolean"
    || !(record.id === null || typeof record.id === "string")
    || !(record.name === null || typeof record.name === "string")
    || (record.id === null && record.name === null)
    || (record.id === null && record.animated)
  ) {
    throw new RangeError("Discord onboarding emoji is invalid")
  }
  if (typeof record.id === "string") {
    assertPositiveSnowflake(record.id, "Discord onboarding emoji ID")
  }
  if (typeof record.name === "string") {
    assertOnboardingInputText(
      record.name,
      ONBOARDING_LIMITS.optionTitleCharacters,
      "Discord onboarding emoji name",
    )
  }
}

function assertModifyGuildOnboardingInput(
  value: unknown,
): asserts value is ModifyGuildOnboardingInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord onboarding input must be an exact object")
  }
  const input = value as Record<string, unknown>
  if (
    !hasOnlyKeys(input, ONBOARDING_INPUT_KEYS)
    || typeof input.enabled !== "boolean"
    || !ONBOARDING_ENUM_VALUES.has(input.mode as number)
    || !Array.isArray(input.prompts)
    || input.prompts.length > ONBOARDING_LIMITS.prompts
  ) {
    throw new RangeError("Discord onboarding input is invalid")
  }
  assertOnboardingInputIds(
    input.defaultChannelIds,
    ONBOARDING_LIMITS.defaultChannels,
    "Discord onboarding default channel IDs",
  )
  let optionCount = 0
  const promptIds: string[] = []
  const optionIds: string[] = []
  for (const promptValue of input.prompts) {
    if (!promptValue || typeof promptValue !== "object" || Array.isArray(promptValue)) {
      throw new RangeError("Discord onboarding prompt must be an exact object")
    }
    const prompt = promptValue as Record<string, unknown>
    if (
      !hasOnlyKeys(prompt, ONBOARDING_PROMPT_INPUT_KEYS)
      || typeof prompt.id !== "string"
      || !ONBOARDING_ENUM_VALUES.has(prompt.type as number)
      || typeof prompt.singleSelect !== "boolean"
      || typeof prompt.required !== "boolean"
      || typeof prompt.inOnboarding !== "boolean"
      || !Array.isArray(prompt.options)
      || prompt.options.length > ONBOARDING_LIMITS.optionsPerPrompt
    ) {
      throw new RangeError("Discord onboarding prompt is invalid")
    }
    assertPositiveSnowflake(prompt.id, "Discord onboarding prompt ID")
    promptIds.push(prompt.id)
    assertOnboardingInputText(
      prompt.title,
      ONBOARDING_LIMITS.promptTitleCharacters,
      "Discord onboarding prompt title",
    )
    optionCount += prompt.options.length
    for (const optionValue of prompt.options) {
      if (!optionValue || typeof optionValue !== "object" || Array.isArray(optionValue)) {
        throw new RangeError("Discord onboarding option must be an exact object")
      }
      const option = optionValue as Record<string, unknown>
      if (
        !hasOnlyKeys(option, ONBOARDING_OPTION_INPUT_KEYS)
        || !(option.id === undefined || typeof option.id === "string")
        || !(option.description === null || typeof option.description === "string")
      ) {
        throw new RangeError("Discord onboarding option is invalid")
      }
      if (typeof option.id === "string") {
        assertPositiveSnowflake(option.id, "Discord onboarding option ID")
        optionIds.push(option.id)
      }
      assertOnboardingInputText(
        option.title,
        ONBOARDING_LIMITS.optionTitleCharacters,
        "Discord onboarding option title",
      )
      if (typeof option.description === "string") {
        assertOnboardingInputText(
          option.description,
          ONBOARDING_LIMITS.optionDescriptionCharacters,
          "Discord onboarding option description",
          true,
        )
      }
      assertOnboardingInputIds(
        option.channelIds,
        ONBOARDING_LIMITS.optionReferences,
        "Discord onboarding option channel IDs",
      )
      assertOnboardingInputIds(
        option.roleIds,
        ONBOARDING_LIMITS.optionReferences,
        "Discord onboarding option role IDs",
      )
      assertOnboardingEmojiInput(option.emoji)
    }
  }
  if (optionCount > ONBOARDING_LIMITS.prompts * ONBOARDING_LIMITS.optionsPerPrompt) {
    throw new RangeError("Discord onboarding option count is invalid")
  }
  if (new Set(promptIds).size !== promptIds.length) {
    throw new RangeError("Discord onboarding prompt IDs must be unique")
  }
  if (new Set(optionIds).size !== optionIds.length) {
    throw new RangeError("Discord onboarding option IDs must be unique")
  }
}

const WELCOME_SCREEN_KEYS = ["description", "welcome_channels"] as const
const WELCOME_SCREEN_CHANNEL_KEYS = [
  "channel_id",
  "description",
  "emoji_id",
  "emoji_name",
] as const
const WELCOME_SCREEN_INPUT_KEYS = [
  "description",
  "enabled",
  "welcomeChannels",
] as const
const WELCOME_SCREEN_CHANNEL_INPUT_KEYS = [
  "channelId",
  "description",
  "emojiId",
  "emojiName",
] as const
const WELCOME_SCREEN_TEXT_CONTROL_PATTERN = /[\u0000-\u001F\u007F]/u

const WIDGET_SETTINGS_KEYS = ["channel_id", "enabled"] as const
const WIDGET_SETTINGS_INPUT_KEYS = ["channelId", "enabled"] as const
const GUILD_SETTINGS_INPUT_KEYS = [
  "afkChannelId",
  "afkTimeoutSeconds",
  "defaultMessageNotifications",
  "explicitContentFilter",
  "preferredLocale",
  "premiumProgressBarEnabled",
  "suppressedSystemNotifications",
  "systemChannelId",
  "verificationLevel",
] as const
const GUILD_COMMUNITY_INPUT_KEYS = [
  "features",
  "publicUpdatesChannelId",
  "rulesChannelId",
  "safetyAlertsChannelId",
] as const
const GUILD_FEATURE_PATTERN = /^[A-Z0-9_]+$/u
const GUILD_PROFILE_INPUT_KEYS = [
  "description",
  "name",
] as const

const VOICE_STATE_KEYS = [
  "channel_id",
  "deaf",
  "discoverable_disabled",
  "guild_id",
  "member",
  "mute",
  "request_to_speak_timestamp",
  "self_deaf",
  "self_mute",
  "self_stream",
  "self_video",
  "session_id",
  "suppress",
  "user_id",
] as const
const GUILD_MEMBER_KEYS = [
  "avatar",
  "avatar_decoration_data",
  "banner",
  "collectibles",
  "communication_disabled_until",
  "deaf",
  "flags",
  "joined_at",
  "mute",
  "nick",
  "pending",
  "permissions",
  "premium_since",
  "roles",
  "user",
] as const

function memberVoiceEvidenceError(options?: ErrorOptions): MemberVoiceEvidenceError {
  return new MemberVoiceEvidenceError(
    "Discord returned invalid member voice evidence",
    options,
  )
}

function projectVoiceState(
  value: unknown,
  guildId: string,
  userId: string,
): DiscordVoiceStateSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw memberVoiceEvidenceError()
  }
  const record = value as Record<string, unknown>
  try {
    assertPositiveSnowflake(record.user_id as string, "Discord voice-state user ID")
    if (record.user_id !== userId) {
      throw new RangeError("Discord voice-state user ID does not match the request")
    }
    if (typeof record.guild_id === "string") {
      assertPositiveSnowflake(record.guild_id, "Discord voice-state guild ID")
      if (record.guild_id !== guildId) {
        throw new RangeError("Discord voice-state guild ID does not match the request")
      }
    } else if (record.guild_id !== undefined) {
      throw new RangeError("Discord voice-state guild ID is invalid")
    }
    if (typeof record.channel_id === "string") {
      assertPositiveSnowflake(record.channel_id, "Discord voice-state channel ID")
    } else if (record.channel_id !== null) {
      throw new RangeError("Discord voice-state channel ID is invalid")
    }
    if (
      typeof record.mute !== "boolean"
      || typeof record.deaf !== "boolean"
      || typeof record.self_deaf !== "boolean"
      || typeof record.self_mute !== "boolean"
      || typeof record.suppress !== "boolean"
    ) {
      throw new RangeError("Discord voice-state moderation and self-state fields are invalid")
    }
  } catch (error) {
    throw memberVoiceEvidenceError({ cause: error })
  }
  return {
    channelId: record.channel_id as string | null,
    deaf: record.deaf as boolean,
    guildId: typeof record.guild_id === "string" ? record.guild_id : null,
    mute: record.mute as boolean,
    selfDeaf: record.self_deaf as boolean,
    selfMute: record.self_mute as boolean,
    suppressed: record.suppress as boolean,
    unknownFieldCount: countUnknownFields(record, VOICE_STATE_KEYS),
    userId: record.user_id as string,
  }
}

function projectGuildMemberVoiceUpdate(
  value: unknown,
  userId: string,
): DiscordGuildMemberVoiceUpdate {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw memberVoiceEvidenceError()
  }
  const record = value as Record<string, unknown>
  const user = record.user
  try {
    if (!user || typeof user !== "object" || Array.isArray(user)) {
      throw new RangeError("Discord guild-member update omitted its user")
    }
    assertPositiveSnowflake(
      (user as Record<string, unknown>).id as string,
      "Discord guild-member update user ID",
    )
    if ((user as Record<string, unknown>).id !== userId) {
      throw new RangeError("Discord guild-member update user ID does not match the request")
    }
    if (typeof record.mute !== "boolean" || typeof record.deaf !== "boolean") {
      throw new RangeError("Discord guild-member update voice fields are invalid")
    }
  } catch (error) {
    throw memberVoiceEvidenceError({ cause: error })
  }
  return {
    deaf: record.deaf as boolean,
    mute: record.mute as boolean,
    unknownFieldCount: countUnknownFields(record, GUILD_MEMBER_KEYS),
    userId: (user as Record<string, unknown>).id as string,
  }
}

function projectGuildMemberNicknameUpdate(
  value: unknown,
  userId: string,
): DiscordGuildMemberNicknameUpdate {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MemberNicknameEvidenceError(
      "Discord returned invalid member nickname evidence",
    )
  }
  const record = value as Record<string, unknown>
  const user = record.user
  try {
    if (!user || typeof user !== "object" || Array.isArray(user)) {
      throw new RangeError("Discord guild-member update omitted its user")
    }
    assertPositiveSnowflake(
      (user as Record<string, unknown>).id as string,
      "Discord guild-member update user ID",
    )
    if ((user as Record<string, unknown>).id !== userId) {
      throw new RangeError("Discord guild-member update user ID does not match the request")
    }
    return {
      nickname: projectMemberNickname(record.nick),
      userId,
    }
  } catch (error) {
    throw new MemberNicknameEvidenceError(
      "Discord returned invalid member nickname evidence",
      { cause: error },
    )
  }
}

function projectGuildMemberVerificationUpdate(
  value: unknown,
  userId: string,
): DiscordGuildMemberVerificationUpdate {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MemberVerificationEvidenceError(
      "Discord returned invalid member verification evidence",
    )
  }
  const record = value as Record<string, unknown>
  const user = record.user
  try {
    if (!user || typeof user !== "object" || Array.isArray(user)) {
      throw new RangeError("Discord guild-member update omitted its user")
    }
    assertPositiveSnowflake(
      (user as Record<string, unknown>).id as string,
      "Discord guild-member update user ID",
    )
    if ((user as Record<string, unknown>).id !== userId) {
      throw new RangeError("Discord guild-member update user ID does not match the request")
    }
    if (!Number.isSafeInteger(record.flags) || (record.flags as number) < 0) {
      throw new RangeError("Discord guild-member update flags are invalid")
    }
    const flags = record.flags as number
    return {
      bypassesVerification: (
        BigInt(flags) & BigInt(DISCORD_GUILD_MEMBER_FLAGS.bypassesVerification)
      ) !== 0n,
      flags,
      userId,
    }
  } catch (error) {
    throw new MemberVerificationEvidenceError(
      "Discord returned invalid member verification evidence",
      { cause: error },
    )
  }
}

function memberVoiceBody(input: ModifyGuildMemberVoiceInput): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord member voice input must be an exact object")
  }
  const record = input as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length !== 1) {
    throw new RangeError("Discord member voice input must control exactly one field")
  }
  if (keys[0] === "channelId") {
    if (!(record.channelId === null || typeof record.channelId === "string")) {
      throw new RangeError("Discord member voice channel ID is invalid")
    }
    if (typeof record.channelId === "string") {
      assertPositiveSnowflake(record.channelId, "Discord member voice channel ID")
    }
    return { channel_id: record.channelId }
  }
  if (keys[0] === "mute" && typeof record.mute === "boolean") {
    return { mute: record.mute }
  }
  if (keys[0] === "deaf" && typeof record.deaf === "boolean") {
    return { deaf: record.deaf }
  }
  throw new RangeError("Discord member voice input contains an unsupported field")
}

function widgetSettingsEvidenceError(options?: ErrorOptions): WidgetSettingsEvidenceError {
  return new WidgetSettingsEvidenceError(
    "Discord returned invalid widget-settings evidence",
    options,
  )
}

function projectGuildWidgetSettings(value: unknown): DiscordGuildWidgetSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw widgetSettingsEvidenceError()
  }
  const record = value as Record<string, unknown>
  if (
    typeof record.enabled !== "boolean"
    || !(record.channel_id === null || typeof record.channel_id === "string")
  ) {
    throw widgetSettingsEvidenceError()
  }
  if (typeof record.channel_id === "string") {
    try {
      assertPositiveSnowflake(record.channel_id, "Discord widget channel ID")
    } catch (error) {
      throw widgetSettingsEvidenceError({ cause: error })
    }
  }
  return {
    channelId: record.channel_id,
    enabled: record.enabled,
    unknownFieldCount: countUnknownFields(record, WIDGET_SETTINGS_KEYS),
  }
}

function assertModifyGuildWidgetSettingsInput(
  value: unknown,
): asserts value is ModifyGuildWidgetSettingsInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord widget-settings input must be an exact object")
  }
  const input = value as Record<string, unknown>
  if (
    !hasOnlyKeys(input, WIDGET_SETTINGS_INPUT_KEYS)
    || typeof input.enabled !== "boolean"
    || !(input.channelId === null || typeof input.channelId === "string")
  ) {
    throw new RangeError("Discord widget-settings input is invalid")
  }
  if (typeof input.channelId === "string") {
    assertPositiveSnowflake(input.channelId, "Discord widget channel ID")
  }
}

function assertModifyGuildSettingsInput(
  value: unknown,
): asserts value is ModifyGuildSettingsInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord guild-settings input must be an exact object")
  }
  const input = value as Record<string, unknown>
  const keys = Object.keys(input)
  if (keys.length < 1 || !hasOnlyKeys(input, GUILD_SETTINGS_INPUT_KEYS)) {
    throw new RangeError("Discord guild-settings input must contain supported fields only")
  }
  for (const key of ["afkChannelId", "systemChannelId"] as const) {
    if (!Object.hasOwn(input, key)) continue
    if (!(input[key] === null || typeof input[key] === "string")) {
      throw new RangeError(`Discord guild-settings ${key} is invalid`)
    }
    if (typeof input[key] === "string") {
      assertPositiveSnowflake(input[key], `Discord guild-settings ${key}`)
    }
  }
  if (
    Object.hasOwn(input, "afkTimeoutSeconds")
    && !GUILD_AFK_TIMEOUT_SECONDS.includes(input.afkTimeoutSeconds as never)
  ) {
    throw new RangeError("Discord guild-settings AFK timeout is invalid")
  }
  if (
    Object.hasOwn(input, "defaultMessageNotifications")
    && ![0, 1].includes(input.defaultMessageNotifications as number)
  ) {
    throw new RangeError("Discord guild-settings notification default is invalid")
  }
  if (
    Object.hasOwn(input, "explicitContentFilter")
    && ![0, 1, 2].includes(input.explicitContentFilter as number)
  ) {
    throw new RangeError("Discord guild-settings content filter is invalid")
  }
  if (
    Object.hasOwn(input, "premiumProgressBarEnabled")
    && typeof input.premiumProgressBarEnabled !== "boolean"
  ) {
    throw new RangeError("Discord guild-settings premium progress bar value is invalid")
  }
  if (Object.hasOwn(input, "preferredLocale")
    && !(DISCORD_LOCALES as readonly unknown[]).includes(input.preferredLocale)) {
    throw new RangeError("Discord guild-settings preferred locale is invalid")
  }
  if (
    Object.hasOwn(input, "suppressedSystemNotifications")
    && (
      !Number.isSafeInteger(input.suppressedSystemNotifications)
      || (input.suppressedSystemNotifications as number) < 0
      || (input.suppressedSystemNotifications as number)
        > GUILD_SYSTEM_CHANNEL_KNOWN_FLAG_MASK
    )
  ) {
    throw new RangeError("Discord guild-settings system notification mask is invalid")
  }
  if (
    Object.hasOwn(input, "verificationLevel")
    && ![0, 1, 2, 3, 4].includes(input.verificationLevel as number)
  ) {
    throw new RangeError("Discord guild-settings verification level is invalid")
  }
}

function guildSettingsBody(input: ModifyGuildSettingsInput): Record<string, unknown> {
  return {
    ...(Object.hasOwn(input, "afkChannelId")
      ? { afk_channel_id: input.afkChannelId }
      : {}),
    ...(Object.hasOwn(input, "afkTimeoutSeconds")
      ? { afk_timeout: input.afkTimeoutSeconds }
      : {}),
    ...(Object.hasOwn(input, "defaultMessageNotifications")
      ? { default_message_notifications: input.defaultMessageNotifications }
      : {}),
    ...(Object.hasOwn(input, "explicitContentFilter")
      ? { explicit_content_filter: input.explicitContentFilter }
      : {}),
    ...(Object.hasOwn(input, "preferredLocale")
      ? { preferred_locale: input.preferredLocale }
      : {}),
    ...(Object.hasOwn(input, "premiumProgressBarEnabled")
      ? { premium_progress_bar_enabled: input.premiumProgressBarEnabled }
      : {}),
    ...(Object.hasOwn(input, "suppressedSystemNotifications")
      ? { system_channel_flags: input.suppressedSystemNotifications }
      : {}),
    ...(Object.hasOwn(input, "systemChannelId")
      ? { system_channel_id: input.systemChannelId }
      : {}),
    ...(Object.hasOwn(input, "verificationLevel")
      ? { verification_level: input.verificationLevel }
      : {}),
  }
}

function assertModifyGuildCommunityInput(
  value: unknown,
): asserts value is ModifyGuildCommunityInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord guild Community input must be an exact object")
  }
  const input = value as Record<string, unknown>
  if (
    !hasOnlyKeys(input, GUILD_COMMUNITY_INPUT_KEYS)
    || !Array.isArray(input.features)
    || input.features.length < 1
    || input.features.length > DISCORD_LIMITS.guildFeatures
    || input.features.some((feature) => (
      typeof feature !== "string"
      || feature.length < 1
      || feature.length > DISCORD_LIMITS.guildFeatureCharacters
      || !GUILD_FEATURE_PATTERN.test(feature)
    ))
    || new Set(input.features).size !== input.features.length
    || JSON.stringify(input.features) !== JSON.stringify([...input.features].sort())
    || !input.features.includes("COMMUNITY")
    || typeof input.rulesChannelId !== "string"
    || typeof input.publicUpdatesChannelId !== "string"
    || !(input.safetyAlertsChannelId === null || typeof input.safetyAlertsChannelId === "string")
  ) {
    throw new RangeError("Discord guild Community input is invalid")
  }
  assertPositiveSnowflake(input.rulesChannelId, "Discord guild Community rules channel ID")
  assertPositiveSnowflake(
    input.publicUpdatesChannelId,
    "Discord guild Community public-updates channel ID",
  )
  if (input.safetyAlertsChannelId !== null) {
    assertPositiveSnowflake(
      input.safetyAlertsChannelId,
      "Discord guild Community safety-alerts channel ID",
    )
  }
  if (input.rulesChannelId === input.publicUpdatesChannelId) {
    throw new RangeError(
      "Discord guild Community rules and public-updates channels must be distinct",
    )
  }
}

function guildCommunityBody(input: ModifyGuildCommunityInput): Record<string, unknown> {
  return {
    features: [...input.features],
    public_updates_channel_id: input.publicUpdatesChannelId,
    rules_channel_id: input.rulesChannelId,
    safety_alerts_channel_id: input.safetyAlertsChannelId,
  }
}

function assertModifyGuildProfileInput(
  value: unknown,
): asserts value is ModifyGuildProfileInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord guild profile input must be an exact object")
  }
  const input = value as Record<string, unknown>
  const keys = Object.keys(input)
  if (keys.length < 1 || !hasOnlyKeys(input, GUILD_PROFILE_INPUT_KEYS)) {
    throw new RangeError("Discord guild profile input must contain supported fields only")
  }
  if (Object.hasOwn(input, "name")) {
    normalizeDesiredGuildProfileName(input.name)
  }
  if (Object.hasOwn(input, "description")) {
    normalizeDesiredGuildProfileDescription(input.description)
  }
}

function guildProfileBody(input: ModifyGuildProfileInput): Record<string, unknown> {
  return {
    ...(Object.hasOwn(input, "description")
      ? { description: input.description }
      : {}),
    ...(Object.hasOwn(input, "name") ? { name: input.name } : {}),
  }
}

function welcomeScreenEvidenceError(options?: ErrorOptions): WelcomeScreenEvidenceError {
  return new WelcomeScreenEvidenceError(
    "Discord returned invalid Welcome Screen evidence",
    options,
  )
}

function welcomeScreenReturnedText(
  value: unknown,
  maximum: number,
  nullable: boolean,
  allowEmpty: boolean,
): string | null {
  if (value === null && nullable) return null
  if (
    typeof value !== "string"
    || (!allowEmpty && [...value].length < 1)
    || [...value].length > maximum
    || WELCOME_SCREEN_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw welcomeScreenEvidenceError()
  }
  try {
    assertValidUnicode(value, "Discord Welcome Screen text")
  } catch (error) {
    throw welcomeScreenEvidenceError({ cause: error })
  }
  return value
}

function projectGuildWelcomeScreen(value: unknown): DiscordGuildWelcomeScreen {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw welcomeScreenEvidenceError()
  }
  const record = value as Record<string, unknown>
  if (
    !(record.description === null || typeof record.description === "string")
    || !Array.isArray(record.welcome_channels)
    || record.welcome_channels.length > WELCOME_SCREEN_LIMITS.channels
  ) {
    throw welcomeScreenEvidenceError()
  }
  const channelIds = new Set<string>()
  const welcomeChannels = record.welcome_channels.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw welcomeScreenEvidenceError()
    }
    const channel = value as Record<string, unknown>
    if (
      typeof channel.channel_id !== "string"
      || typeof channel.description !== "string"
      || !(channel.emoji_id === null || typeof channel.emoji_id === "string")
      || !(channel.emoji_name === null || typeof channel.emoji_name === "string")
      || (channel.emoji_id !== null && channel.emoji_name === null)
    ) {
      throw welcomeScreenEvidenceError()
    }
    try {
      assertPositiveSnowflake(channel.channel_id, "Discord Welcome Screen channel ID")
      if (channelIds.has(channel.channel_id)) {
        throw new RangeError("Discord Welcome Screen channel IDs must be unique")
      }
      channelIds.add(channel.channel_id)
      if (typeof channel.emoji_id === "string") {
        assertPositiveSnowflake(channel.emoji_id, "Discord Welcome Screen emoji ID")
      }
      if (typeof channel.emoji_name === "string") {
        welcomeScreenReturnedText(
          channel.emoji_name,
          CONNECTOR_LIMITS.interactionEmojiCharacters,
          false,
          false,
        )
      }
    } catch (error) {
      if (error instanceof WelcomeScreenEvidenceError) throw error
      throw welcomeScreenEvidenceError({ cause: error })
    }
    return {
      channelId: channel.channel_id,
      description: welcomeScreenReturnedText(
        channel.description,
        WELCOME_SCREEN_LIMITS.channelDescriptionCharacters,
        false,
        false,
      ) as string,
      emojiId: channel.emoji_id,
      emojiName: channel.emoji_name,
      unknownFieldCount: countUnknownFields(
        channel,
        WELCOME_SCREEN_CHANNEL_KEYS,
      ),
    }
  })
  return {
    description: welcomeScreenReturnedText(
      record.description,
      WELCOME_SCREEN_LIMITS.descriptionCharacters,
      true,
      true,
    ),
    unknownFieldCount: countUnknownFields(record, WELCOME_SCREEN_KEYS),
    welcomeChannels,
  }
}

function assertWelcomeScreenInputText(
  value: unknown,
  maximum: number,
  name: string,
  nullable: boolean,
): asserts value is string | null {
  if (value === null && nullable) return
  if (
    typeof value !== "string"
    || [...value].length < 1
    || [...value].length > maximum
    || value.trim() !== value
    || value.normalize("NFC") !== value
    || WELCOME_SCREEN_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw new RangeError(`${name} is invalid`)
  }
  assertValidUnicode(value, name)
}

function assertModifyGuildWelcomeScreenInput(
  value: unknown,
): asserts value is ModifyGuildWelcomeScreenInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord Welcome Screen input must be an exact object")
  }
  const input = value as Record<string, unknown>
  if (
    !hasOnlyKeys(input, WELCOME_SCREEN_INPUT_KEYS)
    || typeof input.enabled !== "boolean"
    || !Array.isArray(input.welcomeChannels)
    || input.welcomeChannels.length > WELCOME_SCREEN_LIMITS.channels
  ) {
    throw new RangeError("Discord Welcome Screen input is invalid")
  }
  assertWelcomeScreenInputText(
    input.description,
    WELCOME_SCREEN_LIMITS.descriptionCharacters,
    "Discord Welcome Screen description",
    true,
  )
  const channelIds = new Set<string>()
  for (const value of input.welcomeChannels) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new RangeError("Discord Welcome Screen channel input must be an exact object")
    }
    const channel = value as Record<string, unknown>
    if (
      !hasOnlyKeys(channel, WELCOME_SCREEN_CHANNEL_INPUT_KEYS)
      || typeof channel.channelId !== "string"
      || !(channel.emojiId === null || typeof channel.emojiId === "string")
      || !(channel.emojiName === null || typeof channel.emojiName === "string")
      || (channel.emojiId !== null && channel.emojiName === null)
    ) {
      throw new RangeError("Discord Welcome Screen channel input is invalid")
    }
    assertPositiveSnowflake(channel.channelId, "Discord Welcome Screen channel ID")
    if (channelIds.has(channel.channelId)) {
      throw new RangeError("Discord Welcome Screen channel IDs must be unique")
    }
    channelIds.add(channel.channelId)
    assertWelcomeScreenInputText(
      channel.description,
      WELCOME_SCREEN_LIMITS.channelDescriptionCharacters,
      "Discord Welcome Screen channel description",
      false,
    )
    if (typeof channel.emojiId === "string") {
      assertPositiveSnowflake(channel.emojiId, "Discord Welcome Screen emoji ID")
    }
    if (typeof channel.emojiName === "string") {
      assertWelcomeScreenInputText(
        channel.emojiName,
        CONNECTOR_LIMITS.interactionEmojiCharacters,
        "Discord Welcome Screen emoji name",
        false,
      )
    }
  }
}

function projectWebhook(value: unknown): DiscordWebhookSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WebhookEvidenceError("Discord returned an invalid webhook object")
  }
  const record = value as Record<string, unknown>
  const user = record.user
  if (
    typeof record.id !== "string"
    || !Number.isSafeInteger(record.type)
    || !(record.name === null || typeof record.name === "string")
    || !(
      record.guild_id === null
      || record.guild_id === undefined
      || typeof record.guild_id === "string"
    )
    || !(record.channel_id === null || typeof record.channel_id === "string")
    || !(
      record.application_id === null
      || typeof record.application_id === "string"
    )
    || !(user === null || user === undefined || (
      user !== null
      && typeof user === "object"
      && !Array.isArray(user)
      && typeof (user as Record<string, unknown>).id === "string"
    ))
  ) {
    throw new WebhookEvidenceError("Discord returned an invalid webhook object")
  }
  let sourceChannelId: string | null = null
  let sourceGuildId: string | null = null
  try {
    assertPositiveSnowflake(record.id, "Discord webhook ID")
    if (typeof record.guild_id === "string") {
      assertPositiveSnowflake(record.guild_id, "Discord webhook guild ID")
    }
    if (typeof record.channel_id === "string") {
      assertPositiveSnowflake(record.channel_id, "Discord webhook channel ID")
    }
    if (typeof record.application_id === "string") {
      assertPositiveSnowflake(record.application_id, "Discord webhook application ID")
    }
    if (user && typeof user === "object") {
      assertPositiveSnowflake(
        (user as Record<string, unknown>).id as string,
        "Discord webhook creator ID",
      )
    }
    if (typeof record.name === "string") {
      if (
        [...record.name].length < 1
        || [...record.name].length > DISCORD_LIMITS.webhookNameCharacters
        || /[\u0000-\u001F\u007F]/u.test(record.name)
      ) {
        throw new RangeError("Discord webhook name is invalid")
      }
      assertValidUnicode(record.name, "Discord webhook name")
    }
    if (record.type === 2) {
      const sourceChannel = record.source_channel
      const sourceGuild = record.source_guild
      const sourceUnavailable = sourceChannel === undefined && sourceGuild === undefined
      if (!sourceUnavailable) {
        if (
          !sourceChannel
          || typeof sourceChannel !== "object"
          || Array.isArray(sourceChannel)
          || typeof (sourceChannel as Record<string, unknown>).id !== "string"
          || !sourceGuild
          || typeof sourceGuild !== "object"
          || Array.isArray(sourceGuild)
          || typeof (sourceGuild as Record<string, unknown>).id !== "string"
        ) {
          throw new RangeError("Discord Channel Follower source identity is invalid")
        }
        sourceChannelId = (sourceChannel as Record<string, unknown>).id as string
        sourceGuildId = (sourceGuild as Record<string, unknown>).id as string
        assertPositiveSnowflake(
          sourceChannelId,
          "Discord Channel Follower source channel ID",
        )
        assertPositiveSnowflake(
          sourceGuildId,
          "Discord Channel Follower source guild ID",
        )
      }
    }
  } catch (error) {
    throw new WebhookEvidenceError("Discord returned an invalid webhook object", {
      cause: error,
    })
  }
  return {
    applicationId: typeof record.application_id === "string"
      ? record.application_id
      : null,
    channelId: typeof record.channel_id === "string" ? record.channel_id : null,
    creatorUserId: user && typeof user === "object"
      ? (user as Record<string, unknown>).id as string
      : null,
    guildId: typeof record.guild_id === "string" ? record.guild_id : null,
    id: record.id,
    name: record.name,
    sourceChannelId,
    sourceGuildId,
    type: record.type as number,
  }
}

function projectFollowedChannel(
  value: unknown,
  sourceChannelId: string,
): DiscordFollowedChannel {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WebhookEvidenceError("Discord returned an invalid followed-channel object")
  }
  const record = value as Record<string, unknown>
  if (
    !hasOnlyKeys(record, ["channel_id", "webhook_id"])
    || typeof record.channel_id !== "string"
    || typeof record.webhook_id !== "string"
  ) {
    throw new WebhookEvidenceError("Discord returned an invalid followed-channel object")
  }
  try {
    assertPositiveSnowflake(record.channel_id, "Discord followed source channel ID")
    assertPositiveSnowflake(record.webhook_id, "Discord followed target webhook ID")
  } catch (error) {
    throw new WebhookEvidenceError("Discord returned an invalid followed-channel object", {
      cause: error,
    })
  }
  if (record.channel_id !== sourceChannelId) {
    throw new WebhookEvidenceError(
      "Discord returned a followed-channel object for another source channel",
    )
  }
  return {
    sourceChannelId: record.channel_id,
    webhookId: record.webhook_id,
  }
}

function assertWebhookNameInput(value: unknown): asserts value is string {
  if (
    typeof value !== "string"
    || [...value].length < 1
    || [...value].length > DISCORD_LIMITS.webhookNameCharacters
    || value !== value.trim()
    || WEBHOOK_REPEATED_WHITESPACE_PATTERN.test(value)
    || WEBHOOK_NAME_CONTROL_PATTERN.test(value)
    || WEBHOOK_FORBIDDEN_NAME_PATTERN.test(value)
  ) {
    throw new RangeError("Discord webhook name is invalid")
  }
  assertValidUnicode(value, "Discord webhook name")
}

function webhookAvatarOwnRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)
    || Array.isArray(value)) throw new RangeError()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) throw new RangeError()
  return value as Record<string, unknown>
}

function webhookAvatarOwnValue(record: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key)
  if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new RangeError()
  return descriptor.value
}

function webhookAvatarInputBody(value: unknown, create: boolean): Record<string, unknown> {
  try {
    const record = webhookAvatarOwnRecord(value)
    const expected = create ? ["name", "avatar"] : ["avatar"]
    const keys = Reflect.ownKeys(record)
    if (keys.length !== expected.length || keys.some(key => typeof key !== "string"
      || !expected.includes(key))) throw new RangeError()
    const name = create ? webhookAvatarOwnValue(record, "name") : undefined
    if (create) assertWebhookNameInput(name)
    const avatar = webhookAvatarBody(webhookAvatarOwnValue(record, "avatar") as WebhookAvatarUpload)
    return { ...(create ? { name } : {}), avatar }
  } catch {
    throw new RangeError("Discord webhook avatar input must contain exact static image or clear data")
  }
}

function webhookAvatarOptions(options: RequestOptions): RequestOptions {
  try { return capturedChannelCreationOptions(options) } catch {
    throw new RangeError("Discord webhook avatar options require an exact AbortSignal")
  }
}

function assertWebhookAvatarAuditReason(value: unknown): asserts value is string {
  try {
    if (typeof value !== "string") throw new RangeError()
    encodeDiscordAuditReason(value)
  } catch {
    throw new RangeError("Discord webhook avatar audit reason must be valid bounded text")
  }
}

function webhookAvatarKnownId(value: unknown): string | null {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) return null
  const descriptor = Object.getOwnPropertyDescriptor(value, "id")
  if (!descriptor || !("value" in descriptor) || typeof descriptor.value !== "string") return null
  try {
    assertCanonicalPositiveSnowflake(descriptor.value, "Discord webhook avatar ID")
    return descriptor.value
  } catch { return null }
}

function webhookAvatarMinimalCreation(value: unknown, expectedChannelId: string): {
  identity: Readonly<{ webhookId: string; channelId: string; guildId: string; type: 1 }>
  token: string
} {
  const record = webhookAvatarOwnRecord(value)
  const webhookId = webhookAvatarOwnValue(record, "id")
  const channelId = webhookAvatarOwnValue(record, "channel_id")
  const guildId = webhookAvatarOwnValue(record, "guild_id")
  const type = webhookAvatarOwnValue(record, "type")
  const token = webhookAvatarOwnValue(record, "token")
  if (typeof webhookId !== "string" || typeof channelId !== "string"
    || typeof guildId !== "string" || type !== 1 || channelId !== expectedChannelId
    || typeof token !== "string" || token.length < 1
    || token.length > DISCORD_LIMITS.webhookTokenCharacters
    || /\s|[\u0000-\u001F\u007F]/u.test(token)) throw new RangeError()
  assertCanonicalPositiveSnowflake(webhookId, "Discord webhook avatar ID")
  assertCanonicalPositiveSnowflake(channelId, "Discord webhook avatar channel ID")
  assertCanonicalPositiveSnowflake(guildId, "Discord webhook avatar guild ID")
  encodeURIComponent(token)
  return { identity: Object.freeze({ webhookId, channelId, guildId, type: 1 }), token }
}

function projectCreatedWebhook(
  value: unknown,
  channelId: string,
): { token: string; webhook: DiscordWebhookSummary } {
  const projected = projectWebhook(value)
  const record = value as Record<string, unknown>
  if (
    projected.type !== 1
    || projected.channelId !== channelId
    || projected.guildId === null
    || typeof record.token !== "string"
    || record.token.length < 1
    || record.token.length > DISCORD_LIMITS.webhookTokenCharacters
    || /\s|[\u0000-\u001F\u007F]/u.test(record.token)
  ) {
    throw new WebhookEvidenceError(
      "Discord returned an invalid Incoming webhook creation result",
    )
  }
  return {
    token: record.token as string,
    webhook: projected,
  }
}

const WEBHOOK_THREAD_MESSAGE_OPERATIONS: ReadonlySet<DiscordRestOperation> = new Set(["get_webhook_thread_existing_message", "edit_webhook_thread_message", "delete_webhook_thread_message"])

async function boundedDiscordResponseText(
  response: Response,
  maxBytes: number,
  invalid: () => never,
): Promise<string> {
  if (!response.body) return ""
  const reader = response.body.getReader()
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let text = ""
  let bytes = 0
  function decode(chunk?: Uint8Array): string {
    try {
      return decoder.decode(chunk, { stream: chunk !== undefined })
    } catch {
      return invalid()
    }
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return text + decode()
      bytes += value.byteLength
      if (bytes > maxBytes) return invalid()
      text += decode(value)
    }
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}

interface WebhookMessageReadInvocation { webhookId: string; token: string; threadId: string; messageId: string; absence: DiscordApiError | undefined }
const WEBHOOK_THREAD_READS = new WeakMap<RequestOptions, WebhookMessageReadInvocation>()
const WEBHOOK_THREAD_MESSAGE_DIAGNOSTIC_ROUTE = "/webhooks/{webhook.id}/{webhook.token}/messages/{message.id}"

export async function readWebhookThreadMessageEvidence(read: DiscordClient["getWebhookThreadExistingMessage"], webhookId: string, token: string, threadId: string, messageId: string, options: RequestOptions) {
  const selected = captureNativeRequestOptions(options)
  const invocation: WebhookMessageReadInvocation = { webhookId, token, threadId, messageId, absence: undefined }
  WEBHOOK_THREAD_READS.set(selected, invocation)
  try {
    const message = await read(webhookId, token, threadId, messageId, selected)
    if (!message) return invalidWebhookThreadEvidence()
    return message
  } catch (error) {
    if (invocation.absence && error === invocation.absence) return null
    throw error
  } finally { WEBHOOK_THREAD_READS.delete(selected) }
}

function webhookPublicationJson(value: unknown, options: RequestOptions): unknown {
  if (options.signal?.aborted || typeof value !== "string") return invalidWebhookThreadEvidence()
  try { return parseStrictConfigJson(value.endsWith("\n") ? value : value + "\n") } catch { return invalidWebhookThreadEvidence() }
}

function webhookTokenRoute(webhookId: string, token: string): string {
  assertPositiveSnowflake(webhookId, "Discord webhook ID")
  if (
    typeof token !== "string"
    || token.length < 1
    || token.length > DISCORD_LIMITS.webhookTokenCharacters
    || /\s|[\u0000-\u001F\u007F]/u.test(token)
  ) {
    throw new RangeError("Discord webhook credential is invalid")
  }
  try {
    return `/webhooks/${webhookId}/${encodeURIComponent(token)}`
  } catch (error) {
    throw new RangeError("Discord webhook credential is invalid", { cause: error })
  }
}

const GUILD_INTEGRATION_KEYS = [
  "account",
  "application",
  "enable_emoticons",
  "enabled",
  "expire_behavior",
  "expire_grace_period",
  "id",
  "name",
  "revoked",
  "role_id",
  "scopes",
  "subscriber_count",
  "synced_at",
  "syncing",
  "type",
  "user",
] as const
const GUILD_INTEGRATION_ACCOUNT_KEYS = ["id", "name"] as const
const GUILD_INTEGRATION_APPLICATION_KEYS = [
  "bot",
  "description",
  "icon",
  "id",
  "name",
] as const
const GUILD_INTEGRATION_USER_KEYS = [
  "accent_color",
  "avatar",
  "avatar_decoration_data",
  "banner",
  "bot",
  "collectibles",
  "discriminator",
  "email",
  "flags",
  "global_name",
  "id",
  "locale",
  "mfa_enabled",
  "premium_type",
  "primary_guild",
  "public_flags",
  "system",
  "username",
  "verified",
] as const
const GUILD_INTEGRATION_TYPES: ReadonlySet<string> = new Set([
  "discord",
  "guild_subscription",
  "twitch",
  "youtube",
])
const KNOWN_DISCORD_OAUTH_SCOPES: ReadonlySet<string> = new Set([
  "activities.read",
  "activities.write",
  "applications.builds.read",
  "applications.builds.upload",
  "applications.commands",
  "applications.commands.permissions.update",
  "applications.commands.update",
  "applications.entitlements",
  "applications.store.update",
  "bot",
  "connections",
  "dm_channels.read",
  "email",
  "gdm.join",
  "guilds",
  "guilds.join",
  "guilds.members.read",
  "identify",
  "identify.premium",
  "messages.read",
  "openid",
  "relationships.read",
  "role_connections.write",
  "rpc",
  "rpc.activities.write",
  "rpc.notifications.read",
  "rpc.voice.read",
  "rpc.voice.write",
  "sdk.social_layer",
  "sdk.social_layer_presence",
  "voice",
  "webhook.incoming",
])
const INTEGRATION_TEXT_MAX_CHARACTERS = 4_096
const INTEGRATION_SCOPE_MAX_CHARACTERS = 128
const INTEGRATION_TYPE_MAX_CHARACTERS = 128
const INTEGRATION_SCOPE_PATTERN = /^[a-z0-9._:-]+$/

function integrationEvidenceError(cause?: unknown): IntegrationEvidenceError {
  return new IntegrationEvidenceError(
    "Discord returned invalid guild integration evidence",
    cause === undefined ? undefined : { cause },
  )
}

function integrationRecord(value: unknown): Record<string, unknown> {
  if (
    !value
    || typeof value !== "object"
    || Array.isArray(value)
    || Object.keys(value).length > CONNECTOR_LIMITS.integrationObjectFields
  ) {
    throw integrationEvidenceError()
  }
  return value as Record<string, unknown>
}

function integrationProfileContainerFieldCount(value: unknown): number {
  if (value === undefined || value === null) return 0
  return Object.keys(integrationRecord(value)).length
}

function validateIntegrationText(
  value: unknown,
  nullable = false,
  maximum = INTEGRATION_TEXT_MAX_CHARACTERS,
): void {
  if (value === null && nullable) return
  if (
    typeof value !== "string"
    || [...value].length > maximum
    || /[\u0000-\u001F\u007F]/u.test(value)
  ) {
    throw integrationEvidenceError()
  }
  try {
    assertValidUnicode(value, "Discord integration text")
  } catch (error) {
    throw integrationEvidenceError(error)
  }
}

function integrationIdentity(
  value: unknown,
  requireBot = false,
): { id: string; unknownFieldCount: number } {
  const record = integrationRecord(value)
  if (typeof record.id !== "string") throw integrationEvidenceError()
  try {
    assertPositiveSnowflake(record.id, "Discord integration user ID")
  } catch (error) {
    throw integrationEvidenceError(error)
  }
  for (const key of [
    "avatar",
    "banner",
    "discriminator",
    "email",
    "global_name",
    "locale",
    "username",
  ]) {
    if (record[key] !== undefined) validateIntegrationText(record[key], true)
  }
  for (const key of ["bot", "mfa_enabled", "system", "verified"]) {
    if (record[key] !== undefined && typeof record[key] !== "boolean") {
      throw integrationEvidenceError()
    }
  }
  if (requireBot && record.bot !== true) throw integrationEvidenceError()
  for (const key of ["accent_color", "flags", "premium_type", "public_flags"]) {
    if (
      record[key] !== undefined
      && !(key === "accent_color" && record[key] === null)
      && (!Number.isSafeInteger(record[key]) || (record[key] as number) < 0)
    ) {
      throw integrationEvidenceError()
    }
  }
  const nestedProfileFieldCount = [
    "avatar_decoration_data",
    "collectibles",
    "primary_guild",
  ].reduce(
    (total, key) => total + integrationProfileContainerFieldCount(record[key]),
    0,
  )
  return {
    id: record.id,
    unknownFieldCount:
      countUnknownFields(record, GUILD_INTEGRATION_USER_KEYS)
      + nestedProfileFieldCount,
  }
}

function optionalIntegrationBoolean(value: unknown): boolean | null {
  if (value === undefined || value === null) return null
  if (typeof value !== "boolean") throw integrationEvidenceError()
  return value
}

function optionalIntegrationCount(value: unknown): number | null {
  if (value === undefined || value === null) return null
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw integrationEvidenceError()
  }
  return value as number
}

function optionalIntegrationTimestamp(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (
    typeof value !== "string"
    || value.length > 64
    || !ISO_8601_TIMESTAMP_PATTERN.test(value)
    || Number.isNaN(Date.parse(value))
  ) {
    throw integrationEvidenceError()
  }
  return new Date(value).toISOString()
}

function projectGuildIntegration(value: unknown): DiscordGuildIntegrationSummary {
  const record = integrationRecord(value)
  const account = integrationRecord(record.account)
  if (
    typeof record.id !== "string"
    || typeof record.name !== "string"
    || typeof record.type !== "string"
    || typeof record.enabled !== "boolean"
    || typeof account.id !== "string"
    || typeof account.name !== "string"
  ) {
    throw integrationEvidenceError()
  }
  try {
    assertPositiveSnowflake(record.id, "Discord integration ID")
    validateIntegrationText(record.name)
    if (record.type.length < 1) throw integrationEvidenceError()
    validateIntegrationText(record.type, false, INTEGRATION_TYPE_MAX_CHARACTERS)
    validateIntegrationText(account.id)
    validateIntegrationText(account.name)
  } catch (error) {
    if (error instanceof IntegrationEvidenceError) throw error
    throw integrationEvidenceError(error)
  }
  let roleId: string | null = null
  if (record.role_id !== undefined && record.role_id !== null) {
    if (typeof record.role_id !== "string") throw integrationEvidenceError()
    try {
      assertPositiveSnowflake(record.role_id, "Discord integration role ID")
    } catch (error) {
      throw integrationEvidenceError(error)
    }
    roleId = record.role_id
  }
  let linkedUserPresent = false
  let userUnknownFieldCount = 0
  if (record.user !== undefined && record.user !== null) {
    const user = integrationIdentity(record.user)
    linkedUserPresent = true
    userUnknownFieldCount = user.unknownFieldCount
  }
  let applicationId: string | null = null
  let associatedBotUserId: string | null = null
  let applicationUnknownFieldCount = 0
  let botUnknownFieldCount = 0
  if (record.application !== undefined && record.application !== null) {
    const application = integrationRecord(record.application)
    if (
      typeof application.id !== "string"
      || typeof application.name !== "string"
      || typeof application.description !== "string"
      || !(application.icon === null || typeof application.icon === "string")
    ) {
      throw integrationEvidenceError()
    }
    try {
      assertPositiveSnowflake(application.id, "Discord integration application ID")
      validateIntegrationText(application.name)
      validateIntegrationText(application.description)
      validateIntegrationText(application.icon, true)
    } catch (error) {
      throw integrationEvidenceError(error)
    }
    if (application.bot !== undefined && application.bot !== null) {
      const bot = integrationIdentity(application.bot, true)
      associatedBotUserId = bot.id
      botUnknownFieldCount = bot.unknownFieldCount
    }
    applicationId = application.id
    applicationUnknownFieldCount = countUnknownFields(
      application,
      GUILD_INTEGRATION_APPLICATION_KEYS,
    )
  }
  const rawScopes = record.scopes ?? []
  if (
    !Array.isArray(rawScopes)
    || rawScopes.length > CONNECTOR_LIMITS.integrationOauthScopes
  ) {
    throw integrationEvidenceError()
  }
  const scopes = new Set<string>()
  for (const value of rawScopes) {
    if (
      typeof value !== "string"
      || value.length < 1
      || value.length > INTEGRATION_SCOPE_MAX_CHARACTERS
      || !INTEGRATION_SCOPE_PATTERN.test(value)
      || scopes.has(value)
    ) {
      throw integrationEvidenceError()
    }
    scopes.add(value)
  }
  let expireBehavior: 0 | 1 | null = null
  if (record.expire_behavior !== undefined && record.expire_behavior !== null) {
    if (record.expire_behavior !== 0 && record.expire_behavior !== 1) {
      throw integrationEvidenceError()
    }
    expireBehavior = record.expire_behavior
  }
  const knownScopes = [...scopes]
    .filter((scope) => KNOWN_DISCORD_OAUTH_SCOPES.has(scope))
    .sort()
  const type = GUILD_INTEGRATION_TYPES.has(record.type)
    ? record.type as DiscordGuildIntegrationType
    : "unknown"
  return {
    accountPresent: true,
    applicationId,
    associatedBotUserId,
    enableEmoticons: optionalIntegrationBoolean(record.enable_emoticons),
    enabled: record.enabled,
    expireBehavior,
    expireGracePeriod: optionalIntegrationCount(record.expire_grace_period),
    id: record.id,
    knownScopes,
    linkedUserPresent,
    revoked: optionalIntegrationBoolean(record.revoked),
    roleId,
    subscriberCount: optionalIntegrationCount(record.subscriber_count),
    syncedAt: optionalIntegrationTimestamp(record.synced_at),
    syncing: optionalIntegrationBoolean(record.syncing),
    type,
    unknownFieldCounts: {
      account: countUnknownFields(account, GUILD_INTEGRATION_ACCOUNT_KEYS),
      application: applicationUnknownFieldCount,
      bot: botUnknownFieldCount,
      integration: countUnknownFields(record, GUILD_INTEGRATION_KEYS),
      user: userUnknownFieldCount,
    },
    unknownScopeCount: scopes.size - knownScopes.length,
  }
}

const GUILD_EMOJI_KEYS: ReadonlySet<string> = new Set([
  "animated",
  "available",
  "id",
  "managed",
  "name",
  "require_colons",
  "roles",
  "user",
])

function projectGuildEmoji(value: unknown): DiscordGuildEmojiSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new GuildExpressionEvidenceError("Discord returned an invalid guild emoji object")
  }
  const record = value as Record<string, unknown>
  const roles = record.roles ?? []
  const user = record.user
  if (
    typeof record.id !== "string"
    || typeof record.name !== "string"
    || !Array.isArray(roles)
    || roles.some((roleId) => typeof roleId !== "string")
    || !(record.animated === undefined || typeof record.animated === "boolean")
    || !(record.available === undefined || typeof record.available === "boolean")
    || !(record.managed === undefined || typeof record.managed === "boolean")
    || !(record.require_colons === undefined || typeof record.require_colons === "boolean")
    || !(user === undefined || (
      user !== null
      && typeof user === "object"
      && !Array.isArray(user)
      && typeof (user as Record<string, unknown>).id === "string"
    ))
  ) {
    throw new GuildExpressionEvidenceError("Discord returned an invalid guild emoji object")
  }
  try {
    assertPositiveSnowflake(record.id, "Discord guild emoji ID")
    for (const roleId of roles as string[]) {
      assertPositiveSnowflake(roleId, "Discord guild emoji role ID")
    }
    const creatorUserId = user === undefined
      ? null
      : (user as Record<string, unknown>).id as string
    if (creatorUserId !== null) {
      assertPositiveSnowflake(creatorUserId, "Discord guild emoji creator ID")
    }
    const unknownFieldCount = countUnknownFields(record, [...GUILD_EMOJI_KEYS])
    return {
      animated: record.animated === true,
      available: record.available !== false,
      creatorUserId,
      id: record.id,
      managed: record.managed === true,
      name: record.name,
      requiresColons: record.require_colons !== false,
      roleIds: [...roles as string[]],
      ...(unknownFieldCount > 0 ? { unknownFieldCount } : {}),
    }
  } catch (error) {
    if (error instanceof GuildExpressionEvidenceError) throw error
    throw new GuildExpressionEvidenceError("Discord returned an invalid guild emoji object", {
      cause: error,
    })
  }
}

function applicationEmojiEvidenceError(
  options?: ErrorOptions,
): ApplicationEmojiEvidenceError {
  return new ApplicationEmojiEvidenceError(
    "Discord returned invalid application emoji evidence",
    options,
  )
}

function projectApplicationEmoji(value: unknown): DiscordApplicationEmojiSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw applicationEmojiEvidenceError()
  }
  const record = value as Record<string, unknown>
  const roles = record.roles
  const user = record.user
  if (
    typeof record.id !== "string"
    || typeof record.name !== "string"
    || !Array.isArray(roles)
    || roles.length !== 0
    || !user
    || typeof user !== "object"
    || Array.isArray(user)
    || typeof (user as Record<string, unknown>).id !== "string"
    || !(record.animated === undefined || typeof record.animated === "boolean")
    || !(record.available === undefined || typeof record.available === "boolean")
    || !(record.managed === undefined || typeof record.managed === "boolean")
    || !(record.require_colons === undefined || typeof record.require_colons === "boolean")
  ) {
    throw applicationEmojiEvidenceError()
  }
  try {
    assertPositiveSnowflake(record.id, "Discord application emoji ID")
    assertPositiveSnowflake(
      (user as Record<string, unknown>).id as string,
      "Discord application emoji uploader ID",
    )
    assertGuildExpressionName(record.name, "emoji")
  } catch (error) {
    if (error instanceof ApplicationEmojiEvidenceError) throw error
    throw applicationEmojiEvidenceError({ cause: error })
  }
  return {
    animated: record.animated === true,
    available: record.available !== false,
    id: record.id,
    managed: record.managed === true,
    name: record.name,
    requiresColons: record.require_colons !== false,
    unknownFieldCount: countUnknownFields(record, APPLICATION_EMOJI_KEYS),
    uploaderProjectedOut: true,
  }
}

function projectGuildSticker(
  value: unknown,
  guildId: string,
): DiscordGuildStickerSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new GuildExpressionEvidenceError("Discord returned an invalid guild sticker object")
  }
  const record = value as Record<string, unknown>
  const user = record.user
  if (
    typeof record.id !== "string"
    || typeof record.name !== "string"
    || !(record.description === null || typeof record.description === "string")
    || typeof record.tags !== "string"
    || !Number.isSafeInteger(record.type)
    || !Number.isSafeInteger(record.format_type)
    || !(record.available === undefined || typeof record.available === "boolean")
    || !(record.guild_id === undefined || typeof record.guild_id === "string")
    || !(user === undefined || (
      user !== null
      && typeof user === "object"
      && !Array.isArray(user)
      && typeof (user as Record<string, unknown>).id === "string"
    ))
  ) {
    throw new GuildExpressionEvidenceError("Discord returned an invalid guild sticker object")
  }
  try {
    assertPositiveSnowflake(record.id, "Discord guild sticker ID")
    assertPositiveSnowflake(guildId, "Discord guild sticker guild ID")
    if (typeof record.guild_id === "string") {
      assertPositiveSnowflake(record.guild_id, "Discord guild sticker response guild ID")
      if (record.guild_id !== guildId) {
        throw new GuildExpressionEvidenceError("Discord returned a guild sticker for another guild")
      }
    }
    const creatorUserId = user === undefined
      ? null
      : (user as Record<string, unknown>).id as string
    if (creatorUserId !== null) {
      assertPositiveSnowflake(creatorUserId, "Discord guild sticker creator ID")
    }
    return {
      available: record.available !== false,
      creatorUserId,
      description: record.description as string | null,
      formatType: record.format_type as number,
      guildId,
      id: record.id,
      name: record.name,
      tags: record.tags,
      type: record.type as number,
    }
  } catch (error) {
    if (error instanceof GuildExpressionEvidenceError) throw error
    throw new GuildExpressionEvidenceError("Discord returned an invalid guild sticker object", {
      cause: error,
    })
  }
}

function soundboardEvidenceError(
  message = "Discord returned an invalid soundboard sound",
  cause?: unknown,
): SoundboardEvidenceError {
  return new SoundboardEvidenceError(
    message,
    cause === undefined ? undefined : { cause },
  )
}

function assertSoundboardName(
  value: unknown,
  description: string,
): asserts value is string {
  if (
    typeof value !== "string"
    || [...value].length < DISCORD_LIMITS.soundboardNameMinimumCharacters
    || [...value].length > DISCORD_LIMITS.soundboardNameCharacters
    || value.trim() !== value
    || EXPRESSION_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw new RangeError(
      `${description} must contain ${DISCORD_LIMITS.soundboardNameMinimumCharacters}-${DISCORD_LIMITS.soundboardNameCharacters} trimmed characters without unsupported controls`,
    )
  }
  assertValidUnicode(value, description)
}

function assertSoundboardEmojiName(
  value: unknown,
  description: string,
): asserts value is string | null {
  if (value === null) return
  if (
    typeof value !== "string"
    || [...value].length < 1
    || [...value].length > CONNECTOR_LIMITS.interactionEmojiCharacters
    || EXPRESSION_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw new RangeError(`${description} is invalid`)
  }
  assertValidUnicode(value, description)
}

function projectSoundboardSound(
  value: unknown,
  expectedGuildId: string | null,
): DiscordSoundboardSoundSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw soundboardEvidenceError()
  }
  const record = value as Record<string, unknown>
  const user = record.user
  try {
    assertPositiveSnowflake(record.sound_id as string, "Discord soundboard sound ID")
    assertSoundboardName(record.name, "Discord soundboard sound name")
    if (
      typeof record.volume !== "number"
      || !Number.isFinite(record.volume)
      || record.volume < 0
      || record.volume > 1
      || typeof record.available !== "boolean"
      || !(record.emoji_id === null || typeof record.emoji_id === "string")
      || !(record.guild_id === undefined || typeof record.guild_id === "string")
      || !(user === undefined || (
        user !== null
        && typeof user === "object"
        && !Array.isArray(user)
        && typeof (user as Record<string, unknown>).id === "string"
      ))
    ) {
      throw new RangeError("Discord soundboard sound fields are invalid")
    }
    assertSoundboardEmojiName(record.emoji_name, "Discord soundboard Unicode emoji")
    if (typeof record.emoji_id === "string") {
      assertPositiveSnowflake(record.emoji_id, "Discord soundboard custom emoji ID")
    }
    if (record.emoji_id !== null && record.emoji_name !== null) {
      throw new RangeError("Discord soundboard sound has conflicting emoji fields")
    }
    if (expectedGuildId === null) {
      if (record.guild_id !== undefined) {
        throw new RangeError("Discord default sound unexpectedly names a guild")
      }
    } else {
      assertPositiveSnowflake(expectedGuildId, "Discord soundboard guild ID")
      if (typeof record.guild_id === "string") {
        assertPositiveSnowflake(record.guild_id, "Discord soundboard response guild ID")
        if (record.guild_id !== expectedGuildId) {
          throw new RangeError("Discord returned a soundboard sound for another guild")
        }
      }
    }
    const creatorUserId = expectedGuildId !== null && user !== undefined
      ? (user as Record<string, unknown>).id as string
      : null
    if (creatorUserId !== null) {
      assertPositiveSnowflake(creatorUserId, "Discord soundboard sound creator ID")
    }
    return {
      available: record.available,
      creatorUserId,
      emojiId: record.emoji_id,
      emojiName: record.emoji_name,
      guildId: expectedGuildId,
      id: record.sound_id as string,
      name: record.name,
      unknownFieldCount: Object.keys(record)
        .filter((key) => !SOUNDBOARD_SOUND_RESPONSE_KEYS.has(key)).length,
      volume: record.volume,
    }
  } catch (error) {
    if (error instanceof SoundboardEvidenceError) throw error
    throw soundboardEvidenceError(undefined, error)
  }
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  const keys = Object.keys(value)
  return keys.every((key) => allowed.includes(key))
}

function stageInstanceEvidenceError(
  message = "Discord returned an invalid Stage instance",
  cause?: unknown,
): StageInstanceEvidenceError {
  return new StageInstanceEvidenceError(
    message,
    cause === undefined ? undefined : { cause },
  )
}

function capturedAssociatedStageInput(
  input: unknown,
  create: boolean,
): CreateAssociatedStageInstanceInput | ModifyAssociatedStageInstanceInput {
  try {
    const captured = captureStageAssociationData(input)
    if (!captured || typeof captured !== "object" || Array.isArray(captured)) {
      throw new RangeError()
    }
    const record = captured as Record<string, unknown>
    const keys = create
      ? ["channelId", "scheduledEventId", "topic", "sendStartNotification"]
      : ["topic"]
    if (Object.keys(record).length !== keys.length || !hasOnlyKeys(record, keys)) {
      throw new RangeError()
    }
    normalizeStageAssociationTopic(record.topic)
    if (create) {
      assertCanonicalPositiveSnowflake(record.channelId as string, "Discord Stage channel ID")
      assertCanonicalPositiveSnowflake(record.scheduledEventId as string, "Discord Stage event ID")
      if (typeof record.sendStartNotification !== "boolean") throw new RangeError()
    }
    return captured as CreateAssociatedStageInstanceInput | ModifyAssociatedStageInstanceInput
  } catch {
    throw new RangeError("Discord associated Stage input must contain exact bounded own data")
  }
}

function assertStageAssociationAuditReason(value: unknown): asserts value is string {
  try {
    if (typeof value !== "string") throw new RangeError()
    encodeDiscordAuditReason(value)
  } catch {
    throw new RangeError("Discord Stage association audit reason must be valid bounded text")
  }
}

function stageAssociationKnownId(value: unknown): string | null {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) return null
  const descriptor = Object.getOwnPropertyDescriptor(value, "id")
  if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) return null
  try {
    assertCanonicalPositiveSnowflake(descriptor.value, "Discord Stage instance ID")
    return descriptor.value as string
  } catch { return null }
}

function assertStageAssociationNotAborted(
  options: Readonly<RequestOptions>,
  knownStageInstanceId: string | null = null,
): void {
  if (options.signal && NATIVE_CREATION_SIGNAL_ABORTED.call(options.signal)) {
    throw new StageAssociationTransportEvidenceError({
      reasonCode: "cancelled-after-response",
      knownStageInstanceId,
    })
  }
}

function capturedStageAssociationResponse(
  value: unknown,
  options: Readonly<RequestOptions>,
  event: boolean,
): unknown {
  const knownStageInstanceId = event ? null : stageAssociationKnownId(value)
  assertStageAssociationNotAborted(options, knownStageInstanceId)
  try {
    const captured = captureStageAssociationData(value)
    if (!captured || typeof captured !== "object" || Array.isArray(captured)) {
      throw new RangeError()
    }
    return captured
  } catch {
    throw new StageAssociationTransportEvidenceError({
      reasonCode: event ? "event-response" : "stage-response",
      knownStageInstanceId,
    })
  }
}

function capturedStageParticipantSuppressionInput(value: unknown): SetStageParticipantSuppressedInput {
  try {
    const captured = captureStageParticipantData(value)
    if (!captured || typeof captured !== "object" || Array.isArray(captured)) throw new RangeError()
    const record = captured as Record<string, unknown>
    if (Object.keys(record).length !== 2 || !hasOnlyKeys(record, ["channelId", "suppressed"])
      || typeof record.suppressed !== "boolean") throw new RangeError()
    assertCanonicalPositiveSnowflake(record.channelId as string, "Discord Stage participant channel ID")
    return { channelId: record.channelId as string, suppressed: record.suppressed }
  } catch {
    throw new RangeError("Discord Stage participant input requires exact channel and suppression data")
  }
}

function assertEventInviteNotAborted(options: Readonly<RequestOptions>): void {
  if (options.signal && NATIVE_CREATION_SIGNAL_ABORTED.call(options.signal)) {
    throw new DiscordTransportError("Discord event-invite request was cancelled", "cancelled")
  }
}

function assertStreamInviteNotAborted(options: Readonly<RequestOptions>): void {
  if (options.signal && NATIVE_CREATION_SIGNAL_ABORTED.call(options.signal)) {
    throw new DiscordTransportError("Discord stream-invite request was cancelled", "cancelled")
  }
}

const INVITE_TARGET_CHANGE_TRANSPORT_LIMITS = Object.freeze({ inventoryInvites: 1_000, inventoryBytes: 8_388_608, acknowledgementBytes: 65_536 })
function assertInviteTargetChangeNotAborted(options: Readonly<RequestOptions>): void {
  const signal = Object.getOwnPropertyDescriptor(options, "signal")?.value as AbortSignal | undefined
  if (signal && NATIVE_CREATION_SIGNAL_ABORTED.call(signal)) {
    throw new DiscordTransportError("Discord invite target-change request was cancelled", "cancelled")
  }
}
function capturedInviteTargetChangeInventory(value: unknown): unknown {
  try {
    const captured = captureInviteTargetChangeValue(value)
    if (!Array.isArray(captured) || captured.length > INVITE_TARGET_CHANGE_TRANSPORT_LIMITS.inventoryInvites
      || Buffer.byteLength(JSON.stringify(captured), "utf8") > INVITE_TARGET_CHANGE_TRANSPORT_LIMITS.inventoryBytes) throw new RangeError()
    return captured
  } catch {
    throw new DiscordTransportError("Discord invite target-change inventory evidence is unavailable", "discord-client-error")
  }
}

function assertInviteTargetAuditNotAborted(options: Readonly<RequestOptions>): void {
  const signal = Object.getOwnPropertyDescriptor(options, "signal")?.value as AbortSignal | undefined
  if (signal && NATIVE_CREATION_SIGNAL_ABORTED.call(signal)) {
    throw new DiscordTransportError("Discord invite target-audit request was cancelled", "cancelled")
  }
}

function capturedInviteTargetAuditCsv(value: unknown): string {
  try {
    if (typeof value !== "string") throw new RangeError()
    const captured = captureInviteTargetAuditValue(value)
    if (Buffer.byteLength(captured, "utf8") > INVITE_TARGET_AUDIT_LIMITS.csvBytes) throw new RangeError()
    return captured
  } catch {
    throw new DiscordTransportError("Discord invite target-audit CSV evidence is unavailable", "discord-client-error")
  }
}

function capturedInviteTargetAuditJob(value: unknown): unknown {
  try {
    const captured = captureInviteTargetAuditValue(value)
    if (!captured || typeof captured !== "object" || Array.isArray(captured)
      || Buffer.byteLength(JSON.stringify(captured), "utf8") > INVITE_TARGET_AUDIT_LIMITS.jobBytes) throw new RangeError()
    return captured
  } catch {
    throw new DiscordTransportError("Discord invite target-audit job evidence is unavailable", "discord-client-error")
  }
}

function capturedStreamInviteResponse(value: unknown, maxBytes: number): unknown {
  try {
    const captured = captureStreamInviteValue(value)
    if (!captured || typeof captured !== "object" || Array.isArray(captured)
      || Buffer.byteLength(JSON.stringify(captured), "utf8") > maxBytes) throw new RangeError()
    return captured
  } catch {
    throw new DiscordTransportError("Discord stream-invite response evidence is unavailable", "discord-client-error")
  }
}

function assertEmbeddedInviteNotAborted(options: Readonly<RequestOptions>): void {
  if (options.signal && NATIVE_CREATION_SIGNAL_ABORTED.call(options.signal)) {
    throw new DiscordTransportError("Discord embedded-invite request was cancelled", "cancelled")
  }
}

function capturedEmbeddedInviteResponse(value: unknown, maxBytes: number): unknown {
  try {
    const captured = captureEmbeddedInviteValue(value)
    if (!captured || typeof captured !== "object" || Array.isArray(captured)
      || Buffer.byteLength(JSON.stringify(captured), "utf8") > maxBytes) throw new RangeError()
    return captured
  } catch {
    throw new DiscordTransportError("Discord embedded-invite response evidence is unavailable", "discord-client-error")
  }
}

function capturedSpecialInviteInput(value: CreateChannelSpecialInviteInput): CreateChannelSpecialInviteInput {
  const captured = captureStreamInviteValue(value)
  if (!captured || typeof captured !== "object" || Array.isArray(captured)
    || !Object.hasOwn(captured, "specialTarget")) {
    throw new RangeError("Discord stream-invite input requires a finite exact stream target")
  }
  const { specialTarget, ...finite } = captured
  if (specialTarget && typeof specialTarget === "object" && !Array.isArray(specialTarget)
    && Object.hasOwn(specialTarget, "kind") && specialTarget.kind === "embedded-application") normalizeEmbeddedInviteTransportTarget(specialTarget)
  else normalizeStreamInviteTransportTarget(specialTarget)
  assertCreateChannelInviteInput(finite)
  for (const id of finite.roleIds) canonicalStreamInviteId(id)
  if (finite.targetUserIds !== null) {
    for (const id of finite.targetUserIds) canonicalStreamInviteId(id)
  }
  if (finite.temporaryMembership && finite.roleIds.length > 0) {
    throw new RangeError("Discord stream-invite role assignment cannot claim temporary membership")
  }
  return captured
}

function capturedEventInviteResponse(value: unknown, inventory = false): unknown {
  try {
    const captured = captureEventInviteValue(value)
    if (inventory) {
      if (!Array.isArray(captured) || captured.length > INVITE_LIMITS.inventory
        || captured.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
        throw new RangeError()
      }
    } else if (!captured || typeof captured !== "object" || Array.isArray(captured)) {
      throw new RangeError()
    }
    return captured
  } catch {
    throw new DiscordTransportError("Discord event-invite response evidence is unavailable", "discord-client-error")
  }
}

function projectEventInviteTargetUsersJobStatus(value: unknown): DiscordInviteTargetUsersJobStatus {
  try {
    const raw = capturedEventInviteResponse(value) as Record<string, unknown>
    exactIsoTimestampInstant(raw.created_at)
    if (raw.completed_at !== null) exactIsoTimestampInstant(raw.completed_at)
    return captureEventInviteValue(projectInviteTargetUsersJobStatus(raw))
  } catch {
    throw new DiscordTransportError("Discord event-invite job status evidence is unavailable", "discord-client-error")
  }
}

function capturedEventInviteInput(value: CreateChannelInviteInput): CreateChannelInviteInput {
  const captured = captureEventInviteValue(value)
  assertCreateChannelInviteInput(captured)
  for (const id of captured.roleIds) canonicalEventInviteId(id)
  if (captured.targetUserIds !== null) {
    for (const id of captured.targetUserIds) canonicalEventInviteId(id)
  }
  return captured
}

function assertThreadDiscoveryNotAborted(options: Readonly<RequestOptions>): void {
  if (options.signal && NATIVE_CREATION_SIGNAL_ABORTED.call(options.signal)) {
    throw new DiscordTransportError("Discord thread discovery request was cancelled", "cancelled")
  }
}

function capturedThreadDiscoveryResponse(value: unknown): Record<string, unknown> {
  try {
    const captured = captureThreadDiscoveryData(value)
    if (!captured || typeof captured !== "object" || Array.isArray(captured)) throw new RangeError()
    return captured as Record<string, unknown>
  } catch {
    throw new DiscordTransportError("Discord thread discovery response evidence is unavailable", "discord-client-error")
  }
}

function capturedThreadDiscoveryMembership(value: unknown): Record<string, unknown> {
  const captured = capturedThreadDiscoveryResponse(value)
  const projected: Record<string, unknown> = {}
  for (const key of ["id", "user_id", "join_timestamp", "flags"]) {
    if (!Object.hasOwn(captured, key)) continue
    if (typeof captured[key] !== (key === "flags" ? "number" : "string")) {
      throw new DiscordTransportError("Discord thread discovery membership evidence is unavailable", "discord-client-error")
    }
    projected[key] = captured[key]
  }
  return projected
}

function capturedChannelTypeConversionInput(value: unknown): ModifyChannelTypeConversionInput {
  try {
    const captured = captureChannelTypeConversionData(value)
    if (!captured || typeof captured !== "object" || Array.isArray(captured)) throw new RangeError()
    const record = captured as Record<string, unknown>
    if (Object.keys(record).length !== 1 || !hasOnlyKeys(record, ["type"]) || record.type !== 0 && record.type !== 5) throw new RangeError()
    return { type: record.type }
  } catch {
    throw new RangeError("Discord channel conversion input requires only a supported type")
  }
}

function assertChannelTypeConversionReason(value: unknown): asserts value is string {
  try {
    if (typeof value !== "string") throw new RangeError()
    encodeDiscordAuditReason(value)
  } catch {
    throw new RangeError("Discord channel conversion audit reason must be valid bounded text")
  }
}

function assertChannelTypeConversionNotAborted(options: Readonly<RequestOptions>): void {
  if (options.signal && NATIVE_CREATION_SIGNAL_ABORTED.call(options.signal)) {
    throw new DiscordTransportError("Discord channel conversion request was cancelled", "cancelled")
  }
}

function capturedChannelTypeConversionResponse(value: unknown, inventory: boolean): unknown {
  try {
    const captured = captureChannelTypeConversionData(value)
    const record = (item: unknown) => item !== null && typeof item === "object" && !Array.isArray(item)
    if (inventory ? !Array.isArray(captured) || !captured.every(record) : !record(captured)) throw new RangeError()
    return captured
  } catch {
    throw new DiscordTransportError("Discord channel conversion response evidence is unavailable", "discord-client-error")
  }
}

function capturedChannelMoveSyncInput(value: unknown): ModifyChannelMoveSyncInput {
  try {
    const captured = captureChannelMoveSyncData(value)
    if (!captured || typeof captured !== "object" || Array.isArray(captured)) throw new RangeError()
    const record = captured as Record<string, unknown>
    if (Object.keys(record).length !== 2 || !hasOnlyKeys(record, ["parentId", "permissionOverwrites"])) throw new RangeError()
    return {
      parentId: canonicalChannelMoveSyncId(record.parentId),
      permissionOverwrites: canonicalChannelMoveSyncOverwrites(record.permissionOverwrites),
    }
  } catch {
    throw new RangeError("Discord channel move-sync requires an exact parent and complete overwrite policy")
  }
}

function assertChannelMoveSyncAuditReason(value: unknown): asserts value is string {
  try {
    if (typeof value !== "string") throw new RangeError()
    encodeDiscordAuditReason(value)
  } catch {
    throw new RangeError("Discord channel move-sync audit reason must be valid bounded text")
  }
}

function assertChannelMoveSyncNotAborted(options: Readonly<RequestOptions>): void {
  if (options.signal && NATIVE_CREATION_SIGNAL_ABORTED.call(options.signal)) {
    throw new DiscordTransportError("Discord channel move-sync request was cancelled", "cancelled")
  }
}

function capturedChannelMoveSyncResponse(value: unknown, inventory: boolean): unknown {
  try {
    const captured = captureChannelMoveSyncData(value)
    const record = (item: unknown) => item !== null && typeof item === "object" && !Array.isArray(item)
    if (inventory ? !Array.isArray(captured) || !captured.every(record) : !record(captured)) throw new RangeError()
    return captured
  } catch {
    throw new DiscordTransportError("Discord channel move-sync response evidence is unavailable", "discord-client-error")
  }
}

function capturedCurrentStageStateInput(value: unknown): SetCurrentStageStateInput {
  try {
    const captured = captureStageParticipantData(value)
    if (!captured || typeof captured !== "object" || Array.isArray(captured)) throw new RangeError()
    const record = captured as Record<string, unknown>
    if (!hasOnlyKeys(record, ["channelId", "suppressed", "requestToSpeakTimestamp"])) throw new RangeError()
    assertCanonicalPositiveSnowflake(record.channelId as string, "Discord current Stage channel ID")
    const selection = normalizeStageSelfSelection({
      ...(Object.hasOwn(record, "suppressed") ? { suppressed: record.suppressed } : {}),
      ...(Object.hasOwn(record, "requestToSpeakTimestamp") ? { requestToSpeakTimestamp: record.requestToSpeakTimestamp } : {}),
    })
    return { channelId: record.channelId as string, ...selection }
  } catch {
    throw new RangeError("Discord current Stage input requires an exact channel and selected state fields")
  }
}

function assertStageParticipantNotAborted(options: Readonly<RequestOptions>): void {
  if (options.signal && NATIVE_CREATION_SIGNAL_ABORTED.call(options.signal)) {
    throw new DiscordTransportError("Discord Stage participant request was cancelled", "cancelled")
  }
}

function assertStageTopic(value: unknown, description: string): asserts value is string {
  if (
    typeof value !== "string"
    || value.length < 1
    || [...value].length > DISCORD_LIMITS.stageTopicCharacters
    || !value.trim()
    || EXPRESSION_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw new RangeError(
      `${description} must contain 1-${DISCORD_LIMITS.stageTopicCharacters} nonblank characters without unsupported controls`,
    )
  }
  assertValidUnicode(value, description)
}

function projectStageInstance(value: unknown): DiscordStageInstanceSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw stageInstanceEvidenceError()
  }
  const record = value as Record<string, unknown>
  const association = Object.getOwnPropertyDescriptor(record, "guild_scheduled_event_id")
  if (!association || !Object.hasOwn(association, "value")) {
    throw stageInstanceEvidenceError()
  }
  try {
    assertPositiveSnowflake(record.id as string, "Discord Stage-instance ID")
    assertPositiveSnowflake(record.guild_id as string, "Discord Stage-instance guild ID")
    assertPositiveSnowflake(record.channel_id as string, "Discord Stage-instance channel ID")
    assertStageTopic(record.topic, "Discord Stage-instance topic")
    if (
      record.privacy_level !== DISCORD_STAGE_INSTANCE_PRIVACY_LEVELS.public
      && record.privacy_level !== DISCORD_STAGE_INSTANCE_PRIVACY_LEVELS.guildOnly
    ) {
      throw new RangeError("Discord Stage-instance privacy level is unsupported")
    }
    if (typeof record.discoverable_disabled !== "boolean") {
      throw new RangeError("Discord Stage-instance discoverability field is invalid")
    }
    if (association.value !== null) {
      assertCanonicalPositiveSnowflake(
        association.value as string,
        "Discord Stage-instance scheduled event ID",
      )
    }
  } catch (error) {
    if (error instanceof StageInstanceEvidenceError) throw error
    throw stageInstanceEvidenceError(undefined, error)
  }
  return {
    channelId: record.channel_id as string,
    discoverableDisabled: record.discoverable_disabled as boolean,
    guildId: record.guild_id as string,
    id: record.id as string,
    privacyLevel: record.privacy_level as 1 | 2,
    scheduledEventId: association.value as string | null,
    topic: record.topic as string,
    unknownFieldCount: Object.keys(record)
      .filter((key) => !STAGE_INSTANCE_RESPONSE_KEYS.has(key)).length,
  }
}

function assertCreateStageInstanceInput(
  input: CreateStageInstanceInput,
): void {
  if (
    !input
    || typeof input !== "object"
    || Array.isArray(input)
    || !hasOnlyKeys(input as unknown as Record<string, unknown>, [
      "channelId",
      "sendStartNotification",
      "topic",
    ])
  ) {
    throw new RangeError("Discord Stage-instance creation input is invalid")
  }
  assertPositiveSnowflake(input.channelId, "Discord Stage-instance channel ID")
  assertStageTopic(input.topic, "Discord Stage-instance topic")
  if (typeof input.sendStartNotification !== "boolean") {
    throw new RangeError("Discord Stage start notification setting must be a boolean")
  }
}

function assertModifyStageInstanceInput(
  input: ModifyStageInstanceInput,
): void {
  if (
    !input
    || typeof input !== "object"
    || Array.isArray(input)
    || Object.keys(input).join("\0") !== "topic"
  ) {
    throw new RangeError("Discord Stage-instance update input is invalid")
  }
  assertStageTopic(input.topic, "Discord Stage-instance topic")
}

function autoModerationReturnedText(
  value: unknown,
  maximum: number,
  description: string,
): string {
  if (
    typeof value !== "string"
    || value.length < 1
    || [...value].length > maximum
    || value.trim() !== value
    || EXPRESSION_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw new AutoModerationEvidenceError(
      `Discord returned invalid AutoMod ${description}`,
    )
  }
  try {
    assertValidUnicode(value, `Discord AutoMod ${description}`)
  } catch (error) {
    throw new AutoModerationEvidenceError(
      `Discord returned invalid AutoMod ${description}`,
      { cause: error },
    )
  }
  return value
}

function autoModerationReturnedStrings(
  value: unknown,
  maximumEntries: number,
  maximumCharacters: number,
  description: string,
): string[] {
  if (!Array.isArray(value) || value.length > maximumEntries) {
    throw new AutoModerationEvidenceError(
      `Discord returned invalid AutoMod ${description}`,
    )
  }
  const result = value.map((entry) => autoModerationReturnedText(
    entry,
    maximumCharacters,
    description,
  )).sort()
  if (new Set(result).size !== result.length) {
    throw new AutoModerationEvidenceError(
      `Discord returned duplicate AutoMod ${description}`,
    )
  }
  return result
}

function autoModerationReturnedSnowflakes(
  value: unknown,
  maximum: number,
  description: string,
): string[] {
  if (!Array.isArray(value) || value.length > maximum) {
    throw new AutoModerationEvidenceError(
      `Discord returned invalid AutoMod ${description}`,
    )
  }
  const result: string[] = []
  for (const entry of value) {
    if (typeof entry !== "string") {
      throw new AutoModerationEvidenceError(
        `Discord returned invalid AutoMod ${description}`,
      )
    }
    try {
      assertPositiveSnowflake(entry, `Discord AutoMod ${description}`)
    } catch (error) {
      throw new AutoModerationEvidenceError(
        `Discord returned invalid AutoMod ${description}`,
        { cause: error },
      )
    }
    result.push(entry)
  }
  if (new Set(result).size !== result.length) {
    throw new AutoModerationEvidenceError(
      `Discord returned duplicate AutoMod ${description}`,
    )
  }
  return result.sort((left, right) => {
    const leftId = BigInt(left)
    const rightId = BigInt(right)
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
  })
}

function projectAutoModerationTrigger(
  triggerType: number,
  value: unknown,
): DiscordAutoModerationTrigger {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AutoModerationEvidenceError(
      "Discord returned invalid AutoMod trigger metadata",
    )
  }
  const metadata = value as Record<string, unknown>
  if (
    triggerType === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.keyword
    || triggerType === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.memberProfile
  ) {
    if (!hasOnlyKeys(metadata, ["allow_list", "keyword_filter", "regex_patterns"])) {
      throw new AutoModerationEvidenceError(
        "Discord returned unsupported AutoMod keyword metadata",
      )
    }
    const keywordFilter = autoModerationReturnedStrings(
      metadata.keyword_filter ?? [],
      DISCORD_LIMITS.autoModerationKeywordEntries,
      DISCORD_LIMITS.autoModerationKeywordCharacters,
      "keyword filter",
    )
    const regexPatterns = autoModerationReturnedStrings(
      metadata.regex_patterns ?? [],
      DISCORD_LIMITS.autoModerationRegexPatterns,
      DISCORD_LIMITS.autoModerationRegexCharacters,
      "regex patterns",
    )
    if (keywordFilter.length === 0 && regexPatterns.length === 0) {
      throw new AutoModerationEvidenceError(
        "Discord returned an empty AutoMod keyword trigger",
      )
    }
    return {
      allowList: autoModerationReturnedStrings(
        metadata.allow_list ?? [],
        DISCORD_LIMITS.autoModerationAllowListKeywords,
        DISCORD_LIMITS.autoModerationKeywordCharacters,
        "allow list",
      ),
      keywordFilter,
      regexPatterns,
      type: triggerType,
    }
  }
  if (triggerType === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.spam) {
    if (Object.keys(metadata).length !== 0) {
      throw new AutoModerationEvidenceError(
        "Discord returned unsupported AutoMod spam metadata",
      )
    }
    return { type: DISCORD_AUTO_MODERATION_TRIGGER_TYPES.spam }
  }
  if (triggerType === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.keywordPreset) {
    if (!hasOnlyKeys(metadata, ["allow_list", "presets"])) {
      throw new AutoModerationEvidenceError(
        "Discord returned unsupported AutoMod preset metadata",
      )
    }
    if (!Array.isArray(metadata.presets) || metadata.presets.length < 1) {
      throw new AutoModerationEvidenceError(
        "Discord returned invalid AutoMod keyword presets",
      )
    }
    const presets = metadata.presets.map((entry) => {
      if (!Number.isSafeInteger(entry) || !AUTO_MODERATION_PRESET_VALUES.has(entry as number)) {
        throw new AutoModerationEvidenceError(
          "Discord returned unsupported AutoMod keyword presets",
        )
      }
      return entry as DiscordAutoModerationKeywordPreset
    }).sort((left, right) => left - right)
    if (new Set(presets).size !== presets.length) {
      throw new AutoModerationEvidenceError(
        "Discord returned duplicate AutoMod keyword presets",
      )
    }
    return {
      allowList: autoModerationReturnedStrings(
        metadata.allow_list ?? [],
        DISCORD_LIMITS.autoModerationAllowListPresetKeywords,
        DISCORD_LIMITS.autoModerationKeywordCharacters,
        "preset allow list",
      ),
      presets,
      type: DISCORD_AUTO_MODERATION_TRIGGER_TYPES.keywordPreset,
    }
  }
  if (triggerType === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.mentionSpam) {
    if (!hasOnlyKeys(metadata, [
      "mention_raid_protection_enabled",
      "mention_total_limit",
    ])) {
      throw new AutoModerationEvidenceError(
        "Discord returned unsupported AutoMod mention metadata",
      )
    }
    if (
      !Number.isSafeInteger(metadata.mention_total_limit)
      || (metadata.mention_total_limit as number) < 1
      || (metadata.mention_total_limit as number) > DISCORD_LIMITS.autoModerationMentionLimit
      || !(
        metadata.mention_raid_protection_enabled === undefined
        || typeof metadata.mention_raid_protection_enabled === "boolean"
      )
    ) {
      throw new AutoModerationEvidenceError(
        "Discord returned invalid AutoMod mention metadata",
      )
    }
    return {
      mentionRaidProtectionEnabled: metadata.mention_raid_protection_enabled === true,
      mentionTotalLimit: metadata.mention_total_limit as number,
      type: DISCORD_AUTO_MODERATION_TRIGGER_TYPES.mentionSpam,
    }
  }
  throw new AutoModerationEvidenceError(
    "Discord returned an unsupported AutoMod trigger type",
  )
}

function projectAutoModerationActions(
  value: unknown,
): DiscordAutoModerationAction[] {
  if (
    !Array.isArray(value)
    || value.length < 1
    || value.length > DISCORD_LIMITS.autoModerationActions
  ) {
    throw new AutoModerationEvidenceError("Discord returned invalid AutoMod actions")
  }
  const actions = value.map((entry): DiscordAutoModerationAction => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new AutoModerationEvidenceError("Discord returned invalid AutoMod action")
    }
    const action = entry as Record<string, unknown>
    if (
      !Number.isSafeInteger(action.type)
      || !AUTO_MODERATION_ACTION_TYPE_VALUES.has(action.type as number)
      || !hasOnlyKeys(action, ["metadata", "type"])
    ) {
      throw new AutoModerationEvidenceError("Discord returned invalid AutoMod action")
    }
    const metadata = action.metadata === undefined
      ? {}
      : action.metadata
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
      throw new AutoModerationEvidenceError(
        "Discord returned invalid AutoMod action metadata",
      )
    }
    const record = metadata as Record<string, unknown>
    if (action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.blockMessage) {
      if (!hasOnlyKeys(record, ["custom_message"])) {
        throw new AutoModerationEvidenceError(
          "Discord returned unsupported AutoMod block-message metadata",
        )
      }
      return {
        customMessage: record.custom_message === undefined
          ? null
          : autoModerationReturnedText(
              record.custom_message,
              DISCORD_LIMITS.autoModerationCustomMessageCharacters,
              "custom block message",
            ),
        type: DISCORD_AUTO_MODERATION_ACTION_TYPES.blockMessage,
      }
    }
    if (action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.sendAlertMessage) {
      if (
        !hasOnlyKeys(record, ["channel_id"])
        || typeof record.channel_id !== "string"
      ) {
        throw new AutoModerationEvidenceError(
          "Discord returned invalid AutoMod alert metadata",
        )
      }
      try {
        assertPositiveSnowflake(record.channel_id, "Discord AutoMod alert channel ID")
      } catch (error) {
        throw new AutoModerationEvidenceError(
          "Discord returned invalid AutoMod alert metadata",
          { cause: error },
        )
      }
      return {
        channelId: record.channel_id,
        type: DISCORD_AUTO_MODERATION_ACTION_TYPES.sendAlertMessage,
      }
    }
    if (action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.timeout) {
      if (
        !hasOnlyKeys(record, ["duration_seconds"])
        || !Number.isSafeInteger(record.duration_seconds)
        || (record.duration_seconds as number) < 1
        || (record.duration_seconds as number) > DISCORD_LIMITS.autoModerationTimeoutSeconds
      ) {
        throw new AutoModerationEvidenceError(
          "Discord returned invalid AutoMod timeout metadata",
        )
      }
      return {
        durationSeconds: record.duration_seconds as number,
        type: DISCORD_AUTO_MODERATION_ACTION_TYPES.timeout,
      }
    }
    if (Object.keys(record).length !== 0) {
      throw new AutoModerationEvidenceError(
        "Discord returned unsupported AutoMod interaction-block metadata",
      )
    }
    return { type: DISCORD_AUTO_MODERATION_ACTION_TYPES.blockMemberInteraction }
  }).sort((left, right) => left.type - right.type)
  if (new Set(actions.map((action) => action.type)).size !== actions.length) {
    throw new AutoModerationEvidenceError("Discord returned duplicate AutoMod action types")
  }
  return actions
}

function assertAutoModerationCompatibility(
  eventType: number,
  trigger: DiscordAutoModerationTrigger,
  actions: readonly DiscordAutoModerationAction[],
): void {
  const profile = trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.memberProfile
  const expectedEventType = profile
    ? DISCORD_AUTO_MODERATION_EVENT_TYPES.memberUpdate
    : DISCORD_AUTO_MODERATION_EVENT_TYPES.messageSend
  if (eventType !== expectedEventType) {
    throw new AutoModerationEvidenceError(
      "Discord returned an incompatible AutoMod event and trigger",
    )
  }
  if (profile) {
    if (
      actions.length !== 1
      || actions[0]?.type !== DISCORD_AUTO_MODERATION_ACTION_TYPES.blockMemberInteraction
    ) {
      throw new AutoModerationEvidenceError(
        "Discord returned incompatible member-profile AutoMod actions",
      )
    }
    return
  }
  if (actions.some((action) => (
    action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.blockMemberInteraction
  ))) {
    throw new AutoModerationEvidenceError(
      "Discord returned a profile-only action for a message AutoMod rule",
    )
  }
  if (
    actions.some((action) => action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.timeout)
    && trigger.type !== DISCORD_AUTO_MODERATION_TRIGGER_TYPES.keyword
    && trigger.type !== DISCORD_AUTO_MODERATION_TRIGGER_TYPES.mentionSpam
  ) {
    throw new AutoModerationEvidenceError(
      "Discord returned a timeout action for an incompatible AutoMod trigger",
    )
  }
}

const AUTO_MODERATION_RULE_KEYS: ReadonlySet<string> = new Set([
  "actions",
  "creator_id",
  "enabled",
  "event_type",
  "exempt_channels",
  "exempt_roles",
  "guild_id",
  "id",
  "name",
  "trigger_metadata",
  "trigger_type",
])

function projectGuildAutoModerationRule(
  value: unknown,
  guildId: string,
): DiscordAutoModerationRuleSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AutoModerationEvidenceError("Discord returned an invalid AutoMod rule")
  }
  const record = value as Record<string, unknown>
  if (
    typeof record.id !== "string"
    || typeof record.guild_id !== "string"
    || typeof record.creator_id !== "string"
    || typeof record.name !== "string"
    || !Number.isSafeInteger(record.event_type)
    || !AUTO_MODERATION_EVENT_TYPE_VALUES.has(record.event_type as number)
    || !Number.isSafeInteger(record.trigger_type)
    || !AUTO_MODERATION_TRIGGER_TYPE_VALUES.has(record.trigger_type as number)
    || typeof record.enabled !== "boolean"
  ) {
    throw new AutoModerationEvidenceError("Discord returned an invalid AutoMod rule")
  }
  try {
    assertPositiveSnowflake(guildId, "Discord AutoMod guild ID")
    assertPositiveSnowflake(record.id, "Discord AutoMod rule ID")
    assertPositiveSnowflake(record.guild_id, "Discord AutoMod response guild ID")
    assertPositiveSnowflake(record.creator_id, "Discord AutoMod creator ID")
    if (record.guild_id !== guildId) {
      throw new AutoModerationEvidenceError(
        "Discord returned an AutoMod rule for another guild",
      )
    }
    const trigger = projectAutoModerationTrigger(
      record.trigger_type as number,
      record.trigger_metadata,
    )
    const actions = projectAutoModerationActions(record.actions)
    assertAutoModerationCompatibility(record.event_type as number, trigger, actions)
    const exemptChannelIds = autoModerationReturnedSnowflakes(
      record.exempt_channels,
      DISCORD_LIMITS.autoModerationExemptChannels,
      "exempt channel IDs",
    )
    if (
      trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.memberProfile
      && exemptChannelIds.length > 0
    ) {
      throw new AutoModerationEvidenceError(
        "Discord returned channel exemptions for a member-profile AutoMod rule",
      )
    }
    const unknownFieldCount = countUnknownFields(record, [...AUTO_MODERATION_RULE_KEYS])
    return {
      actions,
      creatorUserId: record.creator_id,
      enabled: record.enabled,
      eventType: record.event_type as DiscordAutoModerationEventType,
      exemptChannelIds,
      exemptRoleIds: autoModerationReturnedSnowflakes(
        record.exempt_roles,
        DISCORD_LIMITS.autoModerationExemptRoles,
        "exempt role IDs",
      ),
      guildId,
      id: record.id,
      name: autoModerationReturnedText(
        record.name,
        DISCORD_LIMITS.autoModerationRuleNameCharacters,
        "rule name",
      ),
      trigger,
      ...(unknownFieldCount > 0 ? { unknownFieldCount } : {}),
    }
  } catch (error) {
    if (error instanceof AutoModerationEvidenceError) throw error
    throw new AutoModerationEvidenceError(
      "Discord returned an invalid AutoMod rule",
      { cause: error },
    )
  }
}

function canonicalScheduledEventTimestamp(
  value: unknown,
  description: string,
): string {
  if (
    typeof value !== "string"
    || !ISO_8601_TIMESTAMP_PATTERN.test(value)
    || Number.isNaN(Date.parse(value))
  ) {
    throw new ScheduledEventEvidenceError(
      `Discord returned an invalid scheduled event ${description}`,
    )
  }
  return new Date(Date.parse(value)).toISOString()
}

function scheduledEventIntegerArray(
  value: unknown,
  description: string,
  minimum: number,
  maximum: number,
): number[] | null {
  if (value === null) return null
  if (
    !Array.isArray(value)
    || value.length < 1
    || value.some((entry) => (
      !Number.isSafeInteger(entry)
      || (entry as number) < minimum
      || (entry as number) > maximum
    ))
  ) {
    throw new ScheduledEventEvidenceError(
      `Discord returned invalid scheduled event recurrence ${description}`,
    )
  }
  const result = value as number[]
  if (new Set(result).size !== result.length) {
    throw new ScheduledEventEvidenceError(
      `Discord returned duplicate scheduled event recurrence ${description}`,
    )
  }
  return [...result]
}

function projectScheduledEventRecurrence(
  value: unknown,
): DiscordScheduledEventRecurrenceRule | null {
  if (value === null) return null
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ScheduledEventEvidenceError(
      "Discord returned an invalid scheduled event recurrence rule",
    )
  }
  const record = value as Record<string, unknown>
  if (
    !Number.isSafeInteger(record.frequency)
    || !SCHEDULED_EVENT_RECURRENCE_FREQUENCY_VALUES.has(record.frequency as number)
    || !Number.isSafeInteger(record.interval)
    || (record.interval as number) < 1
    || !(record.end === null || typeof record.end === "string")
    || !(record.count === null || (
      Number.isSafeInteger(record.count)
      && (record.count as number) >= 1
    ))
  ) {
    throw new ScheduledEventEvidenceError(
      "Discord returned invalid scheduled event recurrence fields",
    )
  }
  const byWeekday = scheduledEventIntegerArray(
    record.by_weekday,
    "weekdays",
    0,
    6,
  )
  const byMonth = scheduledEventIntegerArray(
    record.by_month,
    "months",
    1,
    12,
  )
  const byMonthDay = scheduledEventIntegerArray(
    record.by_month_day,
    "month days",
    1,
    31,
  )
  const byYearDay = scheduledEventIntegerArray(
    record.by_year_day,
    "year days",
    1,
    364,
  )
  let byNWeekday: DiscordScheduledEventRecurrenceNWeekday[] | null = null
  if (record.by_n_weekday !== null) {
    if (
      !Array.isArray(record.by_n_weekday)
      || record.by_n_weekday.length < 1
      || record.by_n_weekday.some((entry) => (
        !entry
        || typeof entry !== "object"
        || Array.isArray(entry)
        || !Number.isSafeInteger((entry as Record<string, unknown>).n)
        || ((entry as Record<string, unknown>).n as number) < 1
        || ((entry as Record<string, unknown>).n as number) > 5
        || !Number.isSafeInteger((entry as Record<string, unknown>).day)
        || ((entry as Record<string, unknown>).day as number) < 0
        || ((entry as Record<string, unknown>).day as number) > 6
      ))
    ) {
      throw new ScheduledEventEvidenceError(
        "Discord returned invalid scheduled event recurrence numbered weekdays",
      )
    }
    byNWeekday = record.by_n_weekday.map((entry) => ({
      day: (entry as Record<string, unknown>).day as number,
      n: (entry as Record<string, unknown>).n as number,
    }))
    if (
      new Set(byNWeekday.map((entry) => `${entry.n}:${entry.day}`)).size
      !== byNWeekday.length
    ) {
      throw new ScheduledEventEvidenceError(
        "Discord returned duplicate scheduled event recurrence numbered weekdays",
      )
    }
  }
  const groups = [
    byWeekday !== null,
    byNWeekday !== null,
    byMonth !== null || byMonthDay !== null,
  ].filter(Boolean).length
  if (groups > 1 || (byMonth === null) !== (byMonthDay === null)) {
    throw new ScheduledEventEvidenceError(
      "Discord returned mutually incompatible scheduled event recurrence fields",
    )
  }
  const frequency = record.frequency as DiscordScheduledEventRecurrenceFrequency
  const interval = record.interval as number
  if (
    frequency === DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES.daily
    && (
      interval !== 1
      || byNWeekday !== null
      || byMonth !== null
      || byMonthDay !== null
      || (byWeekday !== null && !SCHEDULED_EVENT_DAILY_WEEKDAY_SETS.has(byWeekday.join(",")))
    )
  ) {
    throw new ScheduledEventEvidenceError(
      "Discord returned an unsupported daily scheduled event recurrence",
    )
  }
  if (
    frequency === DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES.weekly
    && (
      (interval !== 1 && interval !== 2)
      || byNWeekday !== null
      || byMonth !== null
      || byMonthDay !== null
      || (byWeekday !== null && byWeekday.length !== 1)
    )
  ) {
    throw new ScheduledEventEvidenceError(
      "Discord returned an unsupported weekly scheduled event recurrence",
    )
  }
  if (
    frequency === DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES.monthly
    && (
      interval !== 1
      || byWeekday !== null
      || byMonth !== null
      || byMonthDay !== null
      || (byNWeekday !== null && byNWeekday.length !== 1)
    )
  ) {
    throw new ScheduledEventEvidenceError(
      "Discord returned an unsupported monthly scheduled event recurrence",
    )
  }
  if (
    frequency === DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES.yearly
    && (
      interval !== 1
      || byWeekday !== null
      || byNWeekday !== null
      || (byMonth !== null && byMonth.length !== 1)
      || (byMonthDay !== null && byMonthDay.length !== 1)
    )
  ) {
    throw new ScheduledEventEvidenceError(
      "Discord returned an unsupported yearly scheduled event recurrence",
    )
  }
  return {
    byMonth,
    byMonthDay,
    byNWeekday,
    byWeekday,
    byYearDay,
    count: record.count as number | null,
    endTime: record.end === null
      ? null
      : canonicalScheduledEventTimestamp(record.end, "recurrence end time"),
    frequency,
    interval,
    startTime: canonicalScheduledEventTimestamp(
      record.start,
      "recurrence start time",
    ),
  }
}

function assertScheduledEventReturnedText(
  value: unknown,
  minimum: number,
  maximum: number,
  description: string,
): asserts value is string {
  if (
    typeof value !== "string"
    || value.length < minimum
    || value.length > maximum
    || EXPRESSION_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw new ScheduledEventEvidenceError(
      `Discord returned an invalid scheduled event ${description}`,
    )
  }
  try {
    assertValidUnicode(value, `Discord scheduled event ${description}`)
  } catch (error) {
    throw new ScheduledEventEvidenceError(
      `Discord returned an invalid scheduled event ${description}`,
      { cause: error },
    )
  }
}

function projectGuildScheduledEvent(
  value: unknown,
  guildId: string,
  includeSubscriberCount: boolean,
): DiscordScheduledEventSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ScheduledEventEvidenceError(
      "Discord returned an invalid scheduled event object",
    )
  }
  const record = value as Record<string, unknown>
  try {
    assertPositiveSnowflake(guildId, "Discord scheduled event guild ID")
    assertPositiveSnowflake(record.id as string, "Discord scheduled event ID")
    assertPositiveSnowflake(record.guild_id as string, "Discord scheduled event response guild ID")
    if (record.guild_id !== guildId) {
      throw new ScheduledEventEvidenceError(
        "Discord returned a scheduled event for another guild",
      )
    }
    if (record.channel_id !== null) {
      assertPositiveSnowflake(
        record.channel_id as string,
        "Discord scheduled event channel ID",
      )
    }
    if (record.creator_id !== undefined && record.creator_id !== null) {
      assertPositiveSnowflake(
        record.creator_id as string,
        "Discord scheduled event creator ID",
      )
    }
    if (record.entity_id !== null) {
      assertPositiveSnowflake(
        record.entity_id as string,
        "Discord scheduled event entity ID",
      )
    }
    assertScheduledEventReturnedText(
      record.name,
      1,
      DISCORD_LIMITS.scheduledEventNameCharacters,
      "name",
    )
    if (record.description !== undefined && record.description !== null) {
      assertScheduledEventReturnedText(
        record.description,
        1,
        DISCORD_LIMITS.scheduledEventDescriptionCharacters,
        "description",
      )
    }
    if (
      record.privacy_level !== 2
      || !Number.isSafeInteger(record.status)
      || !SCHEDULED_EVENT_STATUS_VALUES.has(record.status as number)
      || !Number.isSafeInteger(record.entity_type)
      || !SCHEDULED_EVENT_ENTITY_TYPE_VALUES.has(record.entity_type as number)
      || !(record.image === undefined || record.image === null || (
        typeof record.image === "string"
        && record.image.length >= 1
        && record.image.length <= 256
        && !EXPRESSION_TEXT_CONTROL_PATTERN.test(record.image)
      ))
      || !(record.user_count === undefined || (
        Number.isSafeInteger(record.user_count)
        && (record.user_count as number) >= 0
      ))
      || (includeSubscriberCount && record.user_count === undefined)
    ) {
      throw new ScheduledEventEvidenceError(
        "Discord returned invalid scheduled event metadata",
      )
    }
    const entityType = record.entity_type as DiscordScheduledEventEntityType
    let location: string | null = null
    if (entityType === DISCORD_SCHEDULED_EVENT_ENTITY_TYPES.external) {
      if (
        record.channel_id !== null
        || !record.entity_metadata
        || typeof record.entity_metadata !== "object"
        || Array.isArray(record.entity_metadata)
      ) {
        throw new ScheduledEventEvidenceError(
          "Discord returned invalid external scheduled event hosting",
        )
      }
      const rawLocation = (record.entity_metadata as Record<string, unknown>).location
      assertScheduledEventReturnedText(
        rawLocation,
        1,
        DISCORD_LIMITS.scheduledEventLocationCharacters,
        "location",
      )
      location = rawLocation
      if (record.scheduled_end_time === null) {
        throw new ScheduledEventEvidenceError(
          "Discord returned an external scheduled event without an end time",
        )
      }
    } else if (
      typeof record.channel_id !== "string"
      || record.entity_metadata !== null
    ) {
      throw new ScheduledEventEvidenceError(
        "Discord returned invalid channel scheduled event hosting",
      )
    }
    const scheduledStartTime = canonicalScheduledEventTimestamp(
      record.scheduled_start_time,
      "start time",
    )
    const scheduledEndTime = record.scheduled_end_time === null
      ? null
      : canonicalScheduledEventTimestamp(record.scheduled_end_time, "end time")
    if (
      scheduledEndTime !== null
      && Date.parse(scheduledEndTime) <= Date.parse(scheduledStartTime)
    ) {
      throw new ScheduledEventEvidenceError(
        "Discord returned a scheduled event whose end is not after its start",
      )
    }
    return {
      channelId: record.channel_id as string | null,
      creatorUserId: record.creator_id === undefined
        ? null
        : record.creator_id as string | null,
      description: record.description === undefined
        ? null
        : record.description as string | null,
      entityId: record.entity_id as string | null,
      entityType,
      guildId,
      hasCoverImage: typeof record.image === "string",
      id: record.id as string,
      location,
      name: record.name,
      privacyLevel: 2,
      recurrenceRule: projectScheduledEventRecurrence(record.recurrence_rule),
      scheduledEndTime,
      scheduledStartTime,
      status: record.status as DiscordScheduledEventStatus,
      subscriberCount: includeSubscriberCount
        ? record.user_count as number
        : null,
    }
  } catch (error) {
    if (error instanceof ScheduledEventEvidenceError) throw error
    throw new ScheduledEventEvidenceError(
      "Discord returned an invalid scheduled event object",
      { cause: error },
    )
  }
}

function projectGuildScheduledEventUser(
  value: unknown,
  eventId: string,
): DiscordScheduledEventUserSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ScheduledEventEvidenceError(
      "Discord returned an invalid scheduled event user object",
    )
  }
  const record = value as Record<string, unknown>
  if (
    Object.keys(record).sort().join("\0") !== "guild_scheduled_event_id\0user"
    || record.guild_scheduled_event_id !== eventId
    || !record.user
    || typeof record.user !== "object"
    || Array.isArray(record.user)
  ) {
    throw new ScheduledEventEvidenceError(
      "Discord returned invalid or expanded scheduled event user evidence",
    )
  }
  const user = record.user as Record<string, unknown>
  try {
    assertPositiveSnowflake(user.id as string, "Discord scheduled event user ID")
  } catch (error) {
    throw new ScheduledEventEvidenceError(
      "Discord returned an invalid scheduled event user identity",
      { cause: error },
    )
  }
  if (user.bot !== undefined && typeof user.bot !== "boolean") {
    throw new ScheduledEventEvidenceError(
      "Discord returned an invalid scheduled event user bot flag",
    )
  }
  return {
    bot: user.bot ?? false,
    eventId,
    userId: user.id as string,
  }
}

function channelMetadataEvidenceError(options?: ErrorOptions): ChannelMetadataEvidenceError {
  return new ChannelMetadataEvidenceError(
    "Discord returned invalid guild channel metadata evidence",
    options,
  )
}

const VOICE_REGION_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "custom",
  "deprecated",
  "id",
  "name",
  "optimal",
])

function voiceRegionEvidenceError(options?: ErrorOptions): VoiceRegionEvidenceError {
  return new VoiceRegionEvidenceError(
    "Discord returned invalid voice-region evidence",
    options,
  )
}

function projectVoiceRegions(value: unknown): DiscordVoiceRegion[] {
  if (!Array.isArray(value) || value.length > DISCORD_LIMITS.voiceRegions) {
    throw voiceRegionEvidenceError()
  }
  const seen = new Set<string>()
  const regions = value.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw voiceRegionEvidenceError()
    }
    const record = entry as Record<string, unknown>
    if (
      typeof record.id !== "string"
      || record.id.length < 1
      || record.id.length > DISCORD_LIMITS.voiceRegionIdCharacters
      || record.id.trim() !== record.id
      || CHANNEL_NAME_CONTROL_PATTERN.test(record.id)
      || typeof record.name !== "string"
      || record.name.length < 1
      || record.name.length > DISCORD_LIMITS.voiceRegionNameCharacters
      || record.name.trim() !== record.name
      || CHANNEL_NAME_CONTROL_PATTERN.test(record.name)
      || typeof record.optimal !== "boolean"
      || typeof record.deprecated !== "boolean"
      || typeof record.custom !== "boolean"
      || seen.has(record.id)
    ) throw voiceRegionEvidenceError()
    try {
      assertValidUnicode(record.id, "Discord voice region ID")
      assertValidUnicode(record.name, "Discord voice region name")
    } catch (error) {
      throw voiceRegionEvidenceError({ cause: error })
    }
    seen.add(record.id)
    return {
      custom: record.custom,
      deprecated: record.deprecated,
      id: record.id,
      name: record.name,
      optimal: record.optimal,
      unknownFieldCount: Object.keys(record)
        .filter((key) => !VOICE_REGION_RESPONSE_KEYS.has(key)).length,
    }
  })
  return regions.sort((left, right) => (
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  ))
}

function returnedChannelMetadataText(
  value: unknown,
  maximum: number,
  name: string,
  allowNull: boolean,
): string | null {
  if (allowNull && (value === undefined || value === null)) return null
  if (
    typeof value !== "string"
    || (!allowNull && value.length < 1)
    || value.length > maximum
    || (name === "name"
      ? CHANNEL_NAME_CONTROL_PATTERN.test(value)
      : CHANNEL_TOPIC_CONTROL_PATTERN.test(value))
  ) {
    throw channelMetadataEvidenceError()
  }
  try {
    assertValidUnicode(value, `Discord channel ${name}`)
  } catch (error) {
    throw channelMetadataEvidenceError({ cause: error })
  }
  return value
}

function returnedChannelMetadataInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const result = value === undefined || value === null ? fallback : value
  if (
    typeof result !== "number"
    || !Number.isSafeInteger(result)
    || result < minimum
    || result > maximum
  ) {
    throw channelMetadataEvidenceError()
  }
  return result
}

function projectChannelMetadataOverwrites(value: unknown): {
  overwrites: DiscordPermissionOverwrite[]
  unknownFieldCount: number
} {
  if (!Array.isArray(value) || value.length > DISCORD_LIMITS.channelPermissionOverwrites) {
    throw channelMetadataEvidenceError()
  }
  const seen = new Set<string>()
  let unknownFieldCount = 0
  const overwrites = value.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw channelMetadataEvidenceError()
    }
    const record = entry as Record<string, unknown>
    try {
      assertPositiveSnowflake(record.id as string, "Discord channel overwrite ID")
      if (record.type !== 0 && record.type !== 1) throw new RangeError()
      const allow = assertPermissionBitfield(
        record.allow as string,
        "Discord channel overwrite allow field",
      )
      const deny = assertPermissionBitfield(
        record.deny as string,
        "Discord channel overwrite deny field",
      )
      if ((allow & deny) !== 0n) throw new RangeError()
    } catch (error) {
      throw channelMetadataEvidenceError({ cause: error })
    }
    const id = record.id as string
    if (seen.has(id)) throw channelMetadataEvidenceError()
    seen.add(id)
    unknownFieldCount += Object.keys(record)
      .filter((key) => !CHANNEL_METADATA_OVERWRITE_KEYS.has(key)).length
    return {
      allow: record.allow as string,
      deny: record.deny as string,
      id,
      type: record.type as 0 | 1,
    }
  }).sort((left, right) => {
    const leftId = BigInt(left.id)
    const rightId = BigInt(right.id)
    return leftId < rightId ? -1 : leftId > rightId ? 1 : left.type - right.type
  })
  return { overwrites, unknownFieldCount }
}

function projectGuildChannelMetadata(
  value: unknown,
  expectedChannelId: string,
): DiscordChannelMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw channelMetadataEvidenceError()
  }
  const record = value as Record<string, unknown>
  try {
    assertPositiveSnowflake(record.id as string, "Discord channel metadata ID")
    assertPositiveSnowflake(record.guild_id as string, "Discord channel metadata guild ID")
  } catch (error) {
    throw channelMetadataEvidenceError({ cause: error })
  }
  if (
    record.id !== expectedChannelId
    || typeof record.type !== "number"
    || !Number.isSafeInteger(record.type)
    || !CHANNEL_METADATA_TYPES.has(record.type)
    || !Number.isSafeInteger(record.position)
    || (record.position as number) < 0
    || !Array.isArray(record.permission_overwrites)
    || !(
      record.parent_id === undefined
      || record.parent_id === null
      || typeof record.parent_id === "string"
        && DISCORD_SNOWFLAKE_PATTERN.test(record.parent_id)
        && BigInt(record.parent_id) >= 1n
        && BigInt(record.parent_id) <= DISCORD_SNOWFLAKE_MAX
    )
    || !(record.nsfw === undefined || typeof record.nsfw === "boolean")
  ) {
    throw channelMetadataEvidenceError()
  }
  const type = record.type
  const name = returnedChannelMetadataText(
    record.name,
    DISCORD_LIMITS.channelNameCharacters,
    "name",
    false,
  ) as string
  const topicMaximum = type === DISCORD_CHANNEL_TYPES.forum
      || type === DISCORD_CHANNEL_TYPES.media
    ? DISCORD_LIMITS.forumChannelTopicCharacters
    : DISCORD_LIMITS.channelTopicCharacters
  const rawTopic = returnedChannelMetadataText(
    record.topic,
    topicMaximum,
    "topic",
    true,
  )
  const rawNsfw = record.nsfw ?? false
  const rawRateLimit = returnedChannelMetadataInteger(
    record.rate_limit_per_user,
    0,
    0,
    DISCORD_LIMITS.channelRateLimitSeconds,
  )
  const rawThreadRateLimit = returnedChannelMetadataInteger(
    record.default_thread_rate_limit_per_user,
    0,
    0,
    DISCORD_LIMITS.channelRateLimitSeconds,
  )
  const rawAutoArchive = record.default_auto_archive_duration === undefined
      || record.default_auto_archive_duration === null
    ? null
    : returnedChannelMetadataInteger(
        record.default_auto_archive_duration,
        0,
        0,
        CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS.at(-1) as number,
      )
  if (
    rawAutoArchive !== null
    && !(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[]).includes(rawAutoArchive)
  ) {
    throw channelMetadataEvidenceError()
  }
  const voiceLike = CHANNEL_METADATA_VOICE_TYPES.has(type)
  const rawBitrate = voiceLike
    ? returnedChannelMetadataInteger(
        record.bitrate,
        -1,
        DISCORD_LIMITS.channelBitrateMinimum,
        type === DISCORD_CHANNEL_TYPES.stageVoice
          ? DISCORD_LIMITS.stageChannelBitrateMaximum
          : DISCORD_LIMITS.voiceChannelBitrateMaximum,
      )
    : null
  const rawUserLimit = voiceLike
    ? returnedChannelMetadataInteger(
        record.user_limit,
        0,
        0,
        type === DISCORD_CHANNEL_TYPES.stageVoice
          ? DISCORD_LIMITS.stageChannelUserLimit
          : DISCORD_LIMITS.voiceChannelUserLimit,
      )
    : null
  const rawRtcRegion = voiceLike
    ? returnedChannelMetadataText(
        record.rtc_region,
        DISCORD_LIMITS.voiceRegionIdCharacters,
        "voice region",
        true,
      )
    : null
  const rawVideoQualityMode = voiceLike
    ? returnedChannelMetadataInteger(
        record.video_quality_mode,
        DISCORD_VIDEO_QUALITY_MODES.auto,
        DISCORD_VIDEO_QUALITY_MODES.auto,
        DISCORD_VIDEO_QUALITY_MODES.full,
      )
    : null
  if (
    typeof rawRtcRegion === "string"
    && (
      rawRtcRegion.length < 1
      || rawRtcRegion.trim() !== rawRtcRegion
      || CHANNEL_NAME_CONTROL_PATTERN.test(rawRtcRegion)
    )
  ) throw channelMetadataEvidenceError()
  if (
    (!CHANNEL_METADATA_TOPIC_TYPES.has(type) && rawTopic !== null)
    || (!CHANNEL_METADATA_NSFW_TYPES.has(type) && rawNsfw !== false)
    || (!CHANNEL_METADATA_RATE_LIMIT_TYPES.has(type) && rawRateLimit !== 0)
    || (!CHANNEL_METADATA_AUTO_ARCHIVE_TYPES.has(type) && rawAutoArchive !== null)
    || (!CHANNEL_METADATA_THREAD_RATE_TYPES.has(type) && rawThreadRateLimit !== 0)
    || (!voiceLike && record.bitrate !== undefined && record.bitrate !== null)
    || (!voiceLike && record.user_limit !== undefined && record.user_limit !== null
      && record.user_limit !== 0)
    || (!voiceLike && record.rtc_region !== undefined && record.rtc_region !== null)
    || (!voiceLike && record.video_quality_mode !== undefined
      && record.video_quality_mode !== null && record.video_quality_mode !== 0)
  ) {
    throw channelMetadataEvidenceError()
  }
  const forum = type === DISCORD_CHANNEL_TYPES.forum
  const forumOrMedia = forum || type === DISCORD_CHANNEL_TYPES.media
  let defaultReactionEmoji: ForumDefaultReaction | null | undefined
  try {
    if (Object.hasOwn(record, "default_reaction_emoji")) {
      const raw = record.default_reaction_emoji
      if (raw !== null && (!raw || typeof raw !== "object" || Array.isArray(raw)
        || Object.keys(raw).some((key) => key !== "emoji_id" && key !== "emoji_name"))) throw new RangeError("reaction")
      const reaction = raw as Record<string, unknown> | null
      defaultReactionEmoji = normalizeForumDefaultReaction(reaction === null ? null : {
        emojiId: reaction.emoji_id, emojiName: reaction.emoji_name,
      })
    }
    if (Object.hasOwn(record, "default_sort_order") && record.default_sort_order !== null
      && !Object.values(DISCORD_FORUM_SORT_ORDERS).includes(record.default_sort_order as 0 | 1)) throw new RangeError("sort")
    if (Object.hasOwn(record, "default_forum_layout")
      && !Object.values(DISCORD_FORUM_LAYOUTS).includes(record.default_forum_layout as 0 | 1 | 2)) throw new RangeError("layout")
    if ((!forumOrMedia && (Object.hasOwn(record, "default_reaction_emoji") || Object.hasOwn(record, "default_sort_order")))
      || (!forum && Object.hasOwn(record, "default_forum_layout"))) throw new RangeError("type")
  } catch (error) {
    throw channelMetadataEvidenceError({ cause: error })
  }
  let availableTags: DiscordForumTagSummary[] | undefined
  try {
    if (forumOrMedia) {
      if (Object.hasOwn(record, "flags") && (!Number.isSafeInteger(record.flags) || (record.flags as number) < 0)) throw new RangeError("flags")
      if (Object.hasOwn(record, "default_tag_setting") && record.default_tag_setting !== null
        && !Object.values(DISCORD_FORUM_TAG_FILTERS).includes(record.default_tag_setting as DiscordForumTagFilter)) throw new RangeError("tag filter")
      if (Object.hasOwn(record, "available_tags")) {
        if (!Array.isArray(record.available_tags) || record.available_tags.length > DISCORD_LIMITS.forumAvailableTags) throw new RangeError("tags")
        availableTags = Array.from(record.available_tags, projectForumTag)
        if (new Set(availableTags.map(({ id }) => id)).size !== availableTags.length) throw new RangeError("duplicate tags")
      }
    } else if (Object.hasOwn(record, "default_tag_setting") || Object.hasOwn(record, "available_tags")) throw new RangeError("posting type")
  } catch {
    throw channelMetadataEvidenceError()
  }
  const projectedOverwrites = projectChannelMetadataOverwrites(record.permission_overwrites)
  return {
    ...(forumOrMedia && Object.hasOwn(record, "flags") ? { flags: record.flags as number } : {}),
    ...(availableTags === undefined ? {} : { availableTags }),
    ...(forumOrMedia && Object.hasOwn(record, "default_tag_setting") ? { defaultTagSetting: record.default_tag_setting as DiscordForumTagFilter | null } : {}),
    ...(defaultReactionEmoji !== undefined ? { defaultReactionEmoji } : {}),
    ...(Object.hasOwn(record, "default_sort_order") ? { defaultSortOrder: record.default_sort_order as number | null } : {}),
    ...(Object.hasOwn(record, "default_forum_layout") ? { defaultForumLayout: record.default_forum_layout as number } : {}),
    bitrate: rawBitrate,
    defaultAutoArchiveDuration: CHANNEL_METADATA_AUTO_ARCHIVE_TYPES.has(type)
      ? rawAutoArchive
      : null,
    defaultThreadRateLimitPerUser: CHANNEL_METADATA_THREAD_RATE_TYPES.has(type)
      ? rawThreadRateLimit
      : null,
    guildId: record.guild_id as string,
    id: expectedChannelId,
    name,
    nsfw: CHANNEL_METADATA_NSFW_TYPES.has(type) ? rawNsfw as boolean : null,
    parentId: (record.parent_id as string | null | undefined) ?? null,
    permissionOverwrites: projectedOverwrites.overwrites,
    position: record.position as number,
    rateLimitPerUser: CHANNEL_METADATA_RATE_LIMIT_TYPES.has(type)
      ? rawRateLimit
      : null,
    rtcRegion: rawRtcRegion,
    topic: CHANNEL_METADATA_TOPIC_TYPES.has(type) ? rawTopic : null,
    type,
    unknownFieldCount: Object.keys(record)
      .filter((key) => !CHANNEL_METADATA_RESPONSE_KEYS.has(key)).length
      + projectedOverwrites.unknownFieldCount,
    userLimit: rawUserLimit,
    videoQualityMode: rawVideoQualityMode,
  }
}

function forumTagEvidenceError(options?: ErrorOptions): ForumTagEvidenceError {
  return new ForumTagEvidenceError(
    "Discord returned invalid forum-tag evidence",
    options,
  )
}

function assertForumTagName(
  value: unknown,
  description: string,
): asserts value is string {
  if (
    typeof value !== "string"
    || [...value].length > DISCORD_LIMITS.forumTagNameCharacters
    || CHANNEL_NAME_CONTROL_PATTERN.test(value)
  ) {
    throw new RangeError(
      `${description} must contain 0-${DISCORD_LIMITS.forumTagNameCharacters} characters without controls`,
    )
  }
  assertValidUnicode(value, description)
}

function assertForumTagEmojiName(
  value: unknown,
  description: string,
): asserts value is string | null {
  if (value === null) return
  if (
    typeof value !== "string"
    || value.length < 1
    || value.length > CONNECTOR_LIMITS.interactionEmojiCharacters
    || POLL_EMOJI_CONTROL_OR_SPACE_PATTERN.test(value)
  ) {
    throw new RangeError(`${description} is invalid`)
  }
  assertValidUnicode(value, description)
  const graphemes = [
    ...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(value),
  ]
  if (graphemes.length !== 1 || !POLL_EMOJI_CODE_POINT_PATTERN.test(value)) {
    throw new RangeError(`${description} must be one Unicode emoji grapheme`)
  }
}

function projectForumTag(value: unknown): DiscordForumTagSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw forumTagEvidenceError()
  }
  const record = value as Record<string, unknown>
  const emojiId = record.emoji_id ?? null
  const emojiName = record.emoji_name ?? null
  try {
    assertPositiveSnowflake(record.id as string, "Discord forum tag ID")
    assertForumTagName(record.name, "Discord forum tag name")
    if (typeof record.moderated !== "boolean") {
      throw new RangeError("Discord forum tag moderation state is invalid")
    }
    if (!(emojiId === null || typeof emojiId === "string")) {
      throw new RangeError("Discord forum tag custom emoji ID is invalid")
    }
    if (typeof emojiId === "string") {
      assertPositiveSnowflake(emojiId, "Discord forum tag custom emoji ID")
    }
    assertForumTagEmojiName(emojiName, "Discord forum tag Unicode emoji")
    if (emojiId !== null && emojiName !== null) {
      throw new RangeError("Discord forum tag emoji fields conflict")
    }
  } catch (error) {
    throw forumTagEvidenceError({ cause: error })
  }
  return {
    emojiId,
    emojiName,
    id: record.id as string,
    moderated: record.moderated as boolean,
    name: record.name as string,
    unknownFieldCount: countUnknownFields(record, FORUM_TAG_RESPONSE_KEYS),
  }
}

function projectGuildForumTagState(
  value: unknown,
  expectedChannelId: string,
): DiscordForumTagState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw forumTagEvidenceError()
  }
  const record = value as Record<string, unknown>
  try {
    assertPositiveSnowflake(record.id as string, "Discord forum channel ID")
    assertPositiveSnowflake(record.guild_id as string, "Discord forum guild ID")
    if (
      record.id !== expectedChannelId
      || !(record.type === DISCORD_CHANNEL_TYPES.forum || record.type === DISCORD_CHANNEL_TYPES.media)
      || !Array.isArray(record.available_tags)
      || record.available_tags.length > DISCORD_LIMITS.forumAvailableTags
    ) {
      throw new RangeError("Discord forum channel identity or tag inventory is invalid")
    }
    const flags = record.flags
    if (!Number.isSafeInteger(flags) || (flags as number) < 0) {
      throw new RangeError("Discord forum channel flags are invalid")
    }
    const tags = Array.from(record.available_tags, projectForumTag)
    if (new Set(tags.map((tag) => tag.id)).size !== tags.length) {
      throw new RangeError("Discord forum tag IDs must be unique")
    }
    const projectedOverwrites = projectChannelMetadataOverwrites(
      record.permission_overwrites,
    )
    return {
      flags: flags as number,
      guildId: record.guild_id as string,
      id: expectedChannelId,
      permissionOverwriteUnknownFieldCount: projectedOverwrites.unknownFieldCount,
      permissionOverwrites: projectedOverwrites.overwrites,
      tags,
      type: record.type,
      unknownFieldCount: countUnknownFields(
        record,
        [...CHANNEL_METADATA_RESPONSE_KEYS],
      ),
    }
  } catch (error) {
    if (error instanceof ForumTagEvidenceError) throw error
    throw forumTagEvidenceError({ cause: error })
  }
}

function forumTagBody(tags: readonly ModifyForumTagInput[]): Record<string, unknown> {
  if (
    !Array.isArray(tags)
    || tags.length > DISCORD_LIMITS.forumAvailableTags
  ) {
    throw new RangeError("Discord forum tags must be a bounded array")
  }
  const ids = new Set<string>()
  let tagsWithoutIds = 0
  const availableTags = tags.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new RangeError("Discord forum tag input must be an exact object")
    }
    const record = value as unknown as Record<string, unknown>
    if (
      !hasOnlyKeys(record, MODIFY_FORUM_TAG_KEYS)
      || !Object.hasOwn(record, "emojiId")
      || !Object.hasOwn(record, "emojiName")
      || !Object.hasOwn(record, "moderated")
      || !Object.hasOwn(record, "name")
      || typeof value.moderated !== "boolean"
      || !(value.emojiId === null || typeof value.emojiId === "string")
    ) {
      throw new RangeError("Discord forum tag input is invalid")
    }
    assertForumTagName(value.name, "Discord forum tag name")
    assertForumTagEmojiName(value.emojiName, "Discord forum tag Unicode emoji")
    if (value.id === undefined) {
      tagsWithoutIds += 1
    } else {
      assertPositiveSnowflake(value.id, "Discord forum tag ID")
      if (ids.has(value.id)) {
        throw new RangeError("Discord forum tag IDs must be unique")
      }
      ids.add(value.id)
    }
    if (typeof value.emojiId === "string") {
      assertPositiveSnowflake(value.emojiId, "Discord forum tag custom emoji ID")
    }
    if (value.emojiId !== null && value.emojiName !== null) {
      throw new RangeError("Discord forum tag emoji fields conflict")
    }
    return {
      ...(value.id === undefined ? {} : { id: value.id }),
      emoji_id: value.emojiId,
      emoji_name: value.emojiName,
      moderated: value.moderated,
      name: value.name,
    }
  })
  if (tagsWithoutIds > 1) {
    throw new RangeError("Discord forum tag input may create at most one tag")
  }
  return { available_tags: availableTags }
}

function threadGovernanceEvidenceError(options?: ErrorOptions): ThreadGovernanceEvidenceError {
  return new ThreadGovernanceEvidenceError(
    "Discord returned invalid thread-governance evidence",
    options,
  )
}

function projectThreadState(
  value: unknown,
  expectedThreadId: string,
): DiscordThreadStateSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw threadGovernanceEvidenceError()
  }
  const record = value as Record<string, unknown>
  const metadata = record.thread_metadata
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    throw threadGovernanceEvidenceError()
  }
  const threadMetadata = metadata as Record<string, unknown>
  try {
    assertPositiveSnowflake(record.id as string, "Discord thread ID")
    assertPositiveSnowflake(record.guild_id as string, "Discord thread guild ID")
    assertPositiveSnowflake(record.parent_id as string, "Discord thread parent ID")
    assertPositiveSnowflake(record.owner_id as string, "Discord thread owner ID")
    if (record.id !== expectedThreadId) {
      throw new RangeError("Discord thread ID does not match the request")
    }
    if (
      record.type !== DISCORD_CHANNEL_TYPES.announcementThread
      && record.type !== DISCORD_CHANNEL_TYPES.publicThread
      && record.type !== DISCORD_CHANNEL_TYPES.privateThread
    ) {
      throw new RangeError("Discord channel is not a supported guild thread")
    }
    if (
      typeof record.name !== "string"
      || record.name.length < 1
      || record.name.length > DISCORD_LIMITS.channelNameCharacters
      || CHANNEL_NAME_CONTROL_PATTERN.test(record.name)
    ) {
      throw new RangeError("Discord thread name is invalid")
    }
    assertValidUnicode(record.name, "Discord thread name")
    if (
      typeof threadMetadata.archived !== "boolean"
      || typeof threadMetadata.locked !== "boolean"
      || !Number.isSafeInteger(threadMetadata.auto_archive_duration)
      || !(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[])
        .includes(threadMetadata.auto_archive_duration as number)
    ) {
      throw new RangeError("Discord thread lifecycle state is invalid")
    }
    if (typeof threadMetadata.archive_timestamp !== "string") {
      throw new RangeError("Discord thread archive timestamp is missing")
    }
    assertIsoTimestamp(
      threadMetadata.archive_timestamp,
      "Discord thread archive timestamp",
    )
    if (threadMetadata.create_timestamp !== undefined && threadMetadata.create_timestamp !== null) {
      assertIsoTimestamp(
        threadMetadata.create_timestamp as string,
        "Discord thread creation timestamp",
      )
    }
    const privateThread = record.type === DISCORD_CHANNEL_TYPES.privateThread
    if (
      (privateThread && typeof threadMetadata.invitable !== "boolean")
      || (!privateThread && threadMetadata.invitable !== undefined)
    ) {
      throw new RangeError("Discord thread invitation state is invalid")
    }
  } catch (error) {
    throw threadGovernanceEvidenceError({ cause: error })
  }
  const rateLimitPerUser = record.rate_limit_per_user ?? 0
  if (
    typeof rateLimitPerUser !== "number"
    || !Number.isSafeInteger(rateLimitPerUser)
    || rateLimitPerUser < 0
    || rateLimitPerUser > DISCORD_LIMITS.channelRateLimitSeconds
  ) {
    throw threadGovernanceEvidenceError()
  }
  let appliedTagIds: string[] | undefined
  if (record.applied_tags !== undefined) {
    if (!Array.isArray(record.applied_tags)
      || record.applied_tags.length > DISCORD_LIMITS.forumAppliedTags
      || new Set(record.applied_tags).size !== record.applied_tags.length) {
      throw threadGovernanceEvidenceError()
    }
    try {
      for (const id of record.applied_tags) assertPositiveSnowflake(id, "Discord applied tag ID")
    } catch (error) {
      throw threadGovernanceEvidenceError({ cause: error })
    }
    appliedTagIds = [...record.applied_tags as string[]].sort()
  }
  if (record.flags !== undefined && (
    typeof record.flags !== "number"
    || !Number.isSafeInteger(record.flags)
    || record.flags < 0
    || (BigInt(record.flags) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n
  )) throw threadGovernanceEvidenceError()
  return {
    ...(appliedTagIds === undefined ? {} : { appliedTagIds }),
    archived: threadMetadata.archived as boolean,
    autoArchiveDuration: threadMetadata.auto_archive_duration as number,
    ...(record.flags === undefined ? {} : { flags: record.flags as number }),
    guildId: record.guild_id as string,
    id: expectedThreadId,
    invitable: record.type === DISCORD_CHANNEL_TYPES.privateThread
      ? threadMetadata.invitable as boolean
      : null,
    locked: threadMetadata.locked as boolean,
    name: record.name as string,
    ownerId: record.owner_id as string,
    parentId: record.parent_id as string,
    rateLimitPerUser,
    type: record.type as number,
    unknownFieldCount: countUnknownFields(record, THREAD_STATE_RESPONSE_KEYS),
    unknownMetadataFieldCount: countUnknownFields(
      threadMetadata,
      THREAD_METADATA_RESPONSE_KEYS,
    ),
  }
}

function projectExactThreadMember(
  value: unknown,
  threadId: string,
  userId: string,
): DiscordThreadMember {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw threadGovernanceEvidenceError()
  }
  const record = value as Record<string, unknown>
  try {
    assertPositiveSnowflake(record.id as string, "Discord thread-member thread ID")
    assertPositiveSnowflake(record.user_id as string, "Discord thread-member user ID")
    if (record.id !== threadId || record.user_id !== userId) {
      throw new RangeError("Discord thread-member identity does not match the request")
    }
    if (typeof record.join_timestamp !== "string") {
      throw new RangeError("Discord thread-member join timestamp is missing")
    }
    assertIsoTimestamp(
      record.join_timestamp,
      "Discord thread-member join timestamp",
    )
    if (
      typeof record.flags !== "number"
      || !Number.isSafeInteger(record.flags)
      || record.flags < 0
      || record.member !== undefined
    ) {
      throw new RangeError("Discord thread-member state is invalid")
    }
  } catch (error) {
    throw threadGovernanceEvidenceError({ cause: error })
  }
  return {
    flags: record.flags as number,
    id: threadId,
    join_timestamp: record.join_timestamp as string,
    unknown_field_count: countUnknownFields(
      record,
      ["flags", "id", "join_timestamp", "member", "user_id"],
    ),
    user_id: userId,
  }
}

function assertThreadDirectorySnowflake(value: string, name: string): void {
  assertPositiveSnowflake(value, name)
  if (value.startsWith("0")) throw new RangeError(`${name} must be canonical`)
}

function projectThreadMemberDirectory(
  value: unknown,
  threadId: string,
  afterUserId: string | undefined,
  limit: number,
): DiscordThreadMemberDirectoryPage {
  if (!Array.isArray(value) || value.length > limit) throw threadGovernanceEvidenceError()
  let previousUserId = afterUserId === undefined ? 0n : BigInt(afterUserId)
  let embeddedMembersDiscarded = 0
  const members: DiscordThreadMemberDirectoryRecord[] = []
  for (let index = 0; index < value.length; index += 1) {
    const candidate: unknown = value[index]
    if (!Object.hasOwn(value, index) || !candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw threadGovernanceEvidenceError()
    }
    const row = candidate as Record<string, unknown>
    try {
      assertThreadDirectorySnowflake(row.id as string, "Discord thread directory thread ID")
      assertThreadDirectorySnowflake(row.user_id as string, "Discord thread directory user ID")
      if (row.id !== threadId || BigInt(row.user_id as string) <= previousUserId
        || typeof row.join_timestamp !== "string" || typeof row.flags !== "number"
        || !Number.isSafeInteger(row.flags) || row.flags < 0) {
        throw new RangeError("Discord thread directory row is invalid")
      }
      assertIsoTimestamp(row.join_timestamp, "Discord thread directory join timestamp")
      if (row.member !== undefined) {
        if (!row.member || typeof row.member !== "object" || Array.isArray(row.member)) {
          throw new RangeError("Discord thread directory member expansion is invalid")
        }
        const user = (row.member as Record<string, unknown>).user
        if (!user || typeof user !== "object" || Array.isArray(user)
          || (user as Record<string, unknown>).id !== row.user_id) {
          throw new RangeError("Discord thread directory expanded identity differs")
        }
        embeddedMembersDiscarded += 1
      }
    } catch (error) {
      throw threadGovernanceEvidenceError({ cause: error })
    }
    previousUserId = BigInt(row.user_id as string)
    members.push({
      flags: row.flags as number,
      joinedAt: row.join_timestamp as string,
      threadId,
      unknownFieldCount: countUnknownFields(row, THREAD_MEMBER_DIRECTORY_ROW_KEYS),
      userId: row.user_id as string,
    })
  }
  return {
    embeddedMembersDiscarded,
    members,
    nextAfterUserId: members.at(-1)?.userId ?? null,
    pagination: "page-observation-not-snapshot",
  }
}

function threadStateBody(input: ModifyThreadStateInput): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord thread-state input must be an exact object")
  }
  const record = input as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length !== 1 || record[keys[0] as string] === undefined) {
    throw new RangeError("Discord thread-state input must contain exactly one field")
  }
  if ("appliedTagIds" in input) {
    if (!Array.isArray(input.appliedTagIds)
      || input.appliedTagIds.length > DISCORD_LIMITS.forumAppliedTags
      || new Set(input.appliedTagIds).size !== input.appliedTagIds.length) {
      throw new RangeError("Discord applied tags must be a bounded unique ID array")
    }
    for (const id of input.appliedTagIds) assertPositiveSnowflake(id, "Discord applied tag ID")
    return { applied_tags: [...input.appliedTagIds].sort() }
  }
  if ("flags" in input) {
    if (!Number.isSafeInteger(input.flags) || input.flags < 0
      || (BigInt(input.flags) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n) {
      throw new RangeError("Discord thread flags must be a safe unobfuscated numeric bitfield")
    }
    return { flags: input.flags }
  }
  if ("name" in input) {
    if (
      typeof input.name !== "string"
      || input.name.length < 1
      || input.name.length > DISCORD_LIMITS.channelNameCharacters
      || input.name.trim() !== input.name
      || CHANNEL_NAME_CONTROL_PATTERN.test(input.name)
    ) {
      throw new RangeError("Discord thread name is invalid")
    }
    assertValidUnicode(input.name, "Discord thread name")
    return { name: input.name }
  }
  if ("autoArchiveDuration" in input) {
    if (!(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[]).includes(
      input.autoArchiveDuration,
    )) {
      throw new RangeError("Discord thread auto-archive duration is unsupported")
    }
    return { auto_archive_duration: input.autoArchiveDuration }
  }
  if ("rateLimitPerUser" in input) {
    assertIntegerRange(
      input.rateLimitPerUser,
      0,
      DISCORD_LIMITS.channelRateLimitSeconds,
      "Discord thread slowmode seconds",
    )
    return { rate_limit_per_user: input.rateLimitPerUser }
  }
  for (const key of ["archived", "invitable", "locked"] as const) {
    if (key in input) {
      const value = record[key]
      if (typeof value !== "boolean") {
        throw new RangeError(`Discord thread ${key} state must be a boolean`)
      }
      return { [key]: value }
    }
  }
  throw new RangeError("Discord thread-state input field is unsupported")
}

function channelMetadataBody(input: ModifyChannelMetadataInput): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord channel metadata input must be an exact object")
  }
  const record = input as Record<string, unknown>
  const keys = Object.keys(record)
  if (
    keys.length < 1
    || keys.some((key) => !MODIFY_CHANNEL_METADATA_KEYS.has(key))
    || keys.some((key) => record[key] === undefined)
  ) {
    throw new RangeError("Discord channel metadata input must contain supported explicit fields")
  }
  if (input.name !== undefined) {
    if (
      typeof input.name !== "string"
      || input.name.length < 1
      || input.name.length > DISCORD_LIMITS.channelNameCharacters
      || input.name.trim() !== input.name
      || CHANNEL_NAME_CONTROL_PATTERN.test(input.name)
    ) {
      throw new RangeError("Discord channel metadata name is invalid")
    }
    assertValidUnicode(input.name, "Discord channel metadata name")
  }
  if (input.topic !== undefined && input.topic !== null) {
    if (
      typeof input.topic !== "string"
      || input.topic.length > DISCORD_LIMITS.forumChannelTopicCharacters
      || (input.topic.length > 0 && input.topic.trim() !== input.topic)
      || CHANNEL_TOPIC_CONTROL_PATTERN.test(input.topic)
    ) {
      throw new RangeError("Discord channel metadata topic is invalid")
    }
    assertValidUnicode(input.topic, "Discord channel metadata topic")
  }
  if (input.nsfw !== undefined && typeof input.nsfw !== "boolean") {
    throw new RangeError("Discord channel metadata NSFW setting must be a boolean")
  }
  assertIntegerRange(
    input.rateLimitPerUser,
    0,
    DISCORD_LIMITS.channelRateLimitSeconds,
    "Discord channel metadata slowmode seconds",
  )
  assertIntegerRange(
    input.defaultThreadRateLimitPerUser,
    0,
    DISCORD_LIMITS.channelRateLimitSeconds,
    "Discord channel metadata default thread slowmode seconds",
  )
  assertIntegerRange(
    input.bitrate,
    DISCORD_LIMITS.channelBitrateMinimum,
    DISCORD_LIMITS.voiceChannelBitrateMaximum,
    "Discord channel metadata bitrate",
  )
  assertIntegerRange(
    input.userLimit,
    0,
    DISCORD_LIMITS.stageChannelUserLimit,
    "Discord channel metadata user limit",
  )
  if (
    input.rtcRegion !== undefined
    && input.rtcRegion !== null
    && (
      typeof input.rtcRegion !== "string"
      || input.rtcRegion.length < 1
      || input.rtcRegion.length > DISCORD_LIMITS.voiceRegionIdCharacters
      || input.rtcRegion.trim() !== input.rtcRegion
      || CHANNEL_NAME_CONTROL_PATTERN.test(input.rtcRegion)
    )
  ) throw new RangeError("Discord channel metadata voice region is invalid")
  if (typeof input.rtcRegion === "string") {
    assertValidUnicode(input.rtcRegion, "Discord channel metadata voice region")
  }
  if (
    input.videoQualityMode !== undefined
    && !([
      DISCORD_VIDEO_QUALITY_MODES.auto,
      DISCORD_VIDEO_QUALITY_MODES.full,
    ] as readonly number[]).includes(input.videoQualityMode)
  ) throw new RangeError("Discord channel metadata video quality mode is unsupported")
  if (
    input.defaultAutoArchiveDuration !== undefined
    && !(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[])
      .includes(input.defaultAutoArchiveDuration)
  ) {
    throw new RangeError("Discord channel metadata default auto-archive duration is unsupported")
  }
  if (input.flags !== undefined && (!Number.isSafeInteger(input.flags) || input.flags < 0)) throw new RangeError("Invalid forum posting flags")
  if (input.defaultTagSetting !== undefined && !Object.values(DISCORD_FORUM_TAG_FILTERS).includes(input.defaultTagSetting)) throw new RangeError("Invalid forum tag filter")
  if (Object.hasOwn(input, "defaultReactionEmoji")) normalizeForumDefaultReaction(input.defaultReactionEmoji)
  if (input.defaultSortOrder !== undefined && input.defaultSortOrder !== null
    && !Object.values(DISCORD_FORUM_SORT_ORDERS).includes(input.defaultSortOrder as 0 | 1)) throw new RangeError("Invalid forum default sort order")
  if (input.defaultForumLayout !== undefined
    && !Object.values(DISCORD_FORUM_LAYOUTS).includes(input.defaultForumLayout as 0 | 1 | 2)) throw new RangeError("Invalid forum default layout")
  return {
    ...(input.flags !== undefined ? { flags: input.flags } : {}),
    ...(input.defaultTagSetting !== undefined ? { default_tag_setting: input.defaultTagSetting } : {}),
    ...(input.defaultForumLayout !== undefined ? { default_forum_layout: input.defaultForumLayout } : {}),
    ...(input.defaultSortOrder !== undefined ? { default_sort_order: input.defaultSortOrder } : {}),
    ...(input.defaultReactionEmoji !== undefined ? { default_reaction_emoji: input.defaultReactionEmoji === null ? null : {
      emoji_id: input.defaultReactionEmoji.emojiId, emoji_name: input.defaultReactionEmoji.emojiName,
    } } : {}),
    ...(input.bitrate !== undefined ? { bitrate: input.bitrate } : {}),
    ...(input.defaultAutoArchiveDuration !== undefined
      ? { default_auto_archive_duration: input.defaultAutoArchiveDuration }
      : {}),
    ...(input.defaultThreadRateLimitPerUser !== undefined
      ? { default_thread_rate_limit_per_user: input.defaultThreadRateLimitPerUser }
      : {}),
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.nsfw !== undefined ? { nsfw: input.nsfw } : {}),
    ...(input.rateLimitPerUser !== undefined
      ? { rate_limit_per_user: input.rateLimitPerUser }
      : {}),
    ...(input.rtcRegion !== undefined ? { rtc_region: input.rtcRegion } : {}),
    ...(input.topic !== undefined ? { topic: input.topic } : {}),
    ...(input.userLimit !== undefined ? { user_limit: input.userLimit } : {}),
    ...(input.videoQualityMode !== undefined
      ? { video_quality_mode: input.videoQualityMode }
      : {}),
  }
}

function queryString(values: Record<string, QueryValue>): string {
  const parameters = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      for (const entry of value) parameters.append(name, String(entry))
      continue
    }
    parameters.set(name, String(value))
  }
  const query = parameters.toString()
  return query ? `?${query}` : ""
}

function assertIntegerRange(
  value: number | undefined,
  minimum: number,
  maximum: number,
  name: string,
): void {
  if (
    value !== undefined
    && (!Number.isInteger(value) || value < minimum || value > maximum)
  ) {
    throw new RangeError(`${name} must be an integer between ${minimum} and ${maximum}`)
  }
}

function assertBoundedLimit(
  value: number | undefined,
  maximum: number,
  name: string,
): void {
  if (
    value !== undefined
    && (!Number.isInteger(value) || value < 1 || value > maximum)
  ) {
    throw new RangeError(`${name} must be an integer between 1 and ${maximum}`)
  }
}

function assertBoundedArray(
  values: readonly string[] | undefined,
  maximum: number,
  name: string,
): void {
  if (!values) return
  if (values.length < 1 || values.length > maximum) {
    throw new RangeError(`${name} must contain between 1 and ${maximum} values`)
  }
  if (new Set(values).size !== values.length) {
    throw new RangeError(`${name} must not contain duplicates`)
  }
}

function assertBoundedStrings(
  values: readonly string[] | undefined,
  maximumValues: number,
  maximumLength: number,
  name: string,
): void {
  assertBoundedArray(values, maximumValues, name)
  if (values?.some((value) => value.length < 1 || value.length > maximumLength)) {
    throw new RangeError(`${name} values must contain between 1 and ${maximumLength} characters`)
  }
}

function assertAllowedValue(
  value: string | undefined,
  allowed: ReadonlySet<string>,
  name: string,
): void {
  if (value !== undefined && !allowed.has(value)) {
    throw new RangeError(`${name} is not supported by Discord`)
  }
}

function assertAllowedValues(
  values: readonly string[] | undefined,
  allowed: ReadonlySet<string>,
  name: string,
): void {
  const invalid = values?.find((value) => !allowed.has(value))
  if (invalid !== undefined) {
    throw new RangeError(`${name} contains unsupported value ${JSON.stringify(invalid)}`)
  }
}

function assertSearchSnowflake(value: string | undefined, name: string): void {
  if (value !== undefined && !DISCORD_SNOWFLAKE_PATTERN.test(value)) {
    throw new RangeError(`${name} must be a Discord snowflake`)
  }
}

function assertPositiveSnowflake(value: string, name: string): void {
  if (
    typeof value !== "string"
    || !DISCORD_SNOWFLAKE_PATTERN.test(value)
    || BigInt(value) < 1n
    || BigInt(value) > DISCORD_SNOWFLAKE_MAX
  ) {
    throw new RangeError(`${name} must be a positive Discord snowflake`)
  }
}

function assertCanonicalPositiveSnowflake(value: string, name: string): void {
  assertPositiveSnowflake(value, name)
  if (BigInt(value).toString() !== value) {
    throw new RangeError(`${name} must be a canonical Discord snowflake`)
  }
}

function snapshotDirectStaticEmbedInput(input: unknown): unknown {
  const active = new Set<object>()
  let nodes = 0
  function copy(value: unknown, depth: number): unknown {
    nodes += 1
    if (nodes > DIRECT_STATIC_EMBED_SNAPSHOT_LIMITS.nodes || depth > DIRECT_STATIC_EMBED_SNAPSHOT_LIMITS.depth) throw new RangeError()
    if (value === null || typeof value === "string" || typeof value === "boolean") return value
    if (typeof value === "number" && Number.isFinite(value)) return value
    if (!value || typeof value !== "object" || active.has(value)) throw new RangeError()
    const array = Array.isArray(value)
    const prototype = Object.getPrototypeOf(value)
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) throw new RangeError()
    const keys = Reflect.ownKeys(value)
    if (keys.some((key) => typeof key !== "string" || key === "toJSON" || key === "__proto__")) throw new RangeError()
    for (const key in value) if (!Object.hasOwn(value, key)) throw new RangeError()
    active.add(value)
    try {
      if (array) {
        const length = Object.getOwnPropertyDescriptor(value, "length")?.value as unknown
        if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0
          || length > DIRECT_STATIC_EMBED_SNAPSHOT_LIMITS.arrayItems || keys.length !== length + 1) throw new RangeError()
        const snapshot: unknown[] = []
        for (let index = 0; index < length; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
          if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new RangeError()
          snapshot.push(copy(descriptor.value, depth + 1))
        }
        return snapshot
      }
      if (keys.length > DIRECT_STATIC_EMBED_SNAPSHOT_LIMITS.objectKeys) throw new RangeError()
      const snapshot: Record<string, unknown> = Object.create(null) as Record<string, unknown>
      for (const key of keys as string[]) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key)
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new RangeError()
        snapshot[key] = copy(descriptor.value, depth + 1)
      }
      return snapshot
    } finally {
      active.delete(value)
    }
  }
  return copy(input, 0)
}

function directStaticEmbedBody(
  inputValue: CreateDirectEmbedMessageInput | EditDirectEmbedMessageInput,
  create: boolean,
): Record<string, unknown> {
  try {
    const input = snapshotDirectStaticEmbedInput(inputValue) as CreateDirectEmbedMessageInput | EditDirectEmbedMessageInput
    if (
      !input || typeof input !== "object" || Array.isArray(input)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(input))
    ) throw new RangeError()
    const allowedKeys = create ? ["content", "embeds", "nonce"] : ["content", "embeds"]
    for (const key of Reflect.ownKeys(input)) {
      if (typeof key !== "string" || !allowedKeys.includes(key)) throw new RangeError()
      const descriptor = Object.getOwnPropertyDescriptor(input, key)
      if (!descriptor || !("value" in descriptor)) throw new RangeError()
    }
    if (!Object.hasOwn(input, "embeds") || (!create && !Object.hasOwn(input, "content"))) {
      throw new RangeError()
    }
    const contentPresent = Object.hasOwn(input, "content")
    const content = contentPresent ? input.content : undefined
    if (contentPresent || !create) {
      if (
        typeof content !== "string"
        || content.length > DISCORD_LIMITS.messageContentCharacters
        || (create && content.length === 0)
        || DIRECT_STATIC_EMBED_CONTENT_CONTROL_PATTERN.test(content)
        || /https?:\/\//iu.test(content)
      ) throw new RangeError()
      encodeURIComponent(content)
    }
    assertCompiledEmbedLayout(input.embeds)
    const embeds = input.embeds
    const body: Record<string, unknown> = {
      allowed_mentions: { parse: [], roles: [], users: [], replied_user: false },
      ...(content === undefined ? {} : { content }),
      embeds,
      flags: DIRECT_STATIC_EMBED_FLAGS,
    }
    if (create) {
      const nonce = (input as CreateDirectEmbedMessageInput).nonce
      if (
        !Object.hasOwn(input, "nonce") || typeof nonce !== "string"
        || !/^[A-Za-z0-9_-]+$/u.test(nonce)
        || nonce.length > DISCORD_LIMITS.messageNonceCharacters
      ) throw new RangeError()
      body.enforce_nonce = true
      body.nonce = nonce
      body.tts = false
    }
    return body
  } catch {
    throw new RangeError("Discord direct static embed input is invalid")
  }
}

const GUILD_RICH_EMBED_ORDINARY_FLAGS = 0
function guildRichEmbedBody(value: CreateGuildRichEmbedMessageInput | EditGuildRichEmbedMessageInput, channelId: string, create: boolean): Readonly<Record<string, unknown>> {
  try {
    const input = captureGuildRichEmbedValue(value)
    const allowed = create ? ["allowedMentions", "content", "embeds", "nonce", "reply", "delivery"] : ["allowedMentions", "content", "embeds"]
    const required = create ? ["allowedMentions", "embeds", "nonce", "delivery"] : ["allowedMentions", "content", "embeds"]
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(input, key))) throw new RangeError()
    assertCompiledGuildRichEmbedLayout(input.embeds)
    if (Object.hasOwn(input, "content") && (typeof input.content !== "string" || input.content.length > DISCORD_LIMITS.messageContentCharacters
      || DIRECT_STATIC_EMBED_CONTENT_CONTROL_PATTERN.test(input.content) || /https?:\/\//iu.test(input.content))) throw new RangeError()
    assertAllowedMentions(input.allowedMentions)
    if ("users" in input.allowedMentions) for (const id of input.allowedMentions.users) canonicalGuildRichEmbedId(id)
    const body = Object.assign(Object.create(null) as Record<string, unknown>, {
      allowed_mentions: input.allowedMentions,
      ...(Object.hasOwn(input, "content") ? { content: input.content } : {}),
      embeds: input.embeds,
      flags: GUILD_RICH_EMBED_ORDINARY_FLAGS,
    })
    if (create) {
      const selected = input as CreateGuildRichEmbedMessageInput
      if (selected.delivery !== "ordinary" && selected.delivery !== "silent" || typeof selected.nonce !== "string"
        || !/^[A-Za-z0-9_-]+$/u.test(selected.nonce) || selected.nonce.length > DISCORD_LIMITS.messageNonceCharacters) throw new RangeError()
      body.flags = selected.delivery === "silent" ? DISCORD_MESSAGE_FLAGS.suppressNotifications : GUILD_RICH_EMBED_ORDINARY_FLAGS
      body.enforce_nonce = true
      body.nonce = selected.nonce
      body.tts = false
      if (Object.hasOwn(selected, "reply")) {
        const reply = selected.reply
        if (!reply || typeof reply !== "object" || Array.isArray(reply) || Object.keys(reply).sort().join("\0") !== "guildId\0messageId") throw new RangeError()
        body.message_reference = { channel_id: channelId, fail_if_not_exists: true, guild_id: canonicalGuildRichEmbedId(reply.guildId), message_id: canonicalGuildRichEmbedId(reply.messageId), type: DISCORD_MESSAGE_REFERENCE_TYPES.default }
      }
    }
    if (Buffer.byteLength(JSON.stringify(body)) > GUILD_RICH_EMBED_LIMITS.requestBytes) throw new RangeError()
    return Object.freeze(body)
  } catch { throw new RangeError("Guild rich embed input is invalid or unavailable") }
}
function assertGuildRichEmbedNotAborted(options: Readonly<RequestOptions>): void {
  const signal = Object.getOwnPropertyDescriptor(options, "signal")?.value as AbortSignal | undefined
  if (signal && NATIVE_CREATION_SIGNAL_ABORTED.call(signal)) throw new DiscordTransportError("Guild rich embed request was cancelled", "cancelled")
}
function guildRichEmbedResponse(value: unknown): DiscordMessage {
  try {
    if (typeof value !== "string") throw new RangeError()
    const captured: unknown = captureGuildRichEmbedValue(parseStrictConfigJson(value.endsWith("\n") ? value : `${value}\n`))
    if (!captured || typeof captured !== "object" || Array.isArray(captured)) throw new RangeError()
    return captured as DiscordMessage
  } catch { throw new DiscordTransportError("Guild rich embed response is invalid or unavailable", "discord-client-error") }
}

function silentEmbedBody(value: CreateEmbedMessageInput, channelId: string): Readonly<Record<string, unknown>> {
  try {
    const input = captureSilentEmbedPublicationValue(value)
    const allowed = ["allowedMentions", "content", "embeds", "nonce", "reply"]
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).some(key => !allowed.includes(key))
      || ["allowedMentions", "embeds", "nonce"].some(key => !Object.hasOwn(input, key))) throw new RangeError()
    assertCompiledEmbedLayout(input.embeds)
    if (Object.hasOwn(input, "content")) assertMessageContent(input.content!)
    parseDiscordEmbedPresentation(Object.hasOwn(input, "content") ? input.content : "", input.embeds)
    if (typeof input.nonce !== "string" || !/^[A-Za-z0-9_-]+$/u.test(input.nonce) || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) throw new RangeError()
    assertAllowedMentions(input.allowedMentions)
    if ("users" in input.allowedMentions) for (const id of input.allowedMentions.users) canonicalSilentEmbedPublicationId(id)
    let reference: Record<string, unknown> | undefined
    if (Object.hasOwn(input, "reply")) {
      const reply = input.reply
      if (!reply || typeof reply !== "object" || Array.isArray(reply) || Object.keys(reply).sort().join("\0") !== "guildId\0messageId") throw new RangeError()
      reference = { channel_id: channelId, fail_if_not_exists: true, guild_id: canonicalSilentEmbedPublicationId(reply.guildId), message_id: canonicalSilentEmbedPublicationId(reply.messageId), type: DISCORD_MESSAGE_REFERENCE_TYPES.default }
    }
    const body = Object.assign(Object.create(null) as Record<string, unknown>, {
      allowed_mentions: input.allowedMentions,
      ...(Object.hasOwn(input, "content") ? { content: input.content } : {}),
      embeds: input.embeds,
      enforce_nonce: true,
      flags: DISCORD_MESSAGE_FLAGS.suppressNotifications,
      ...(reference ? { message_reference: reference } : {}),
      nonce: input.nonce,
      tts: false,
    })
    if (Buffer.byteLength(JSON.stringify(body)) > SILENT_EMBED_PUBLICATION_LIMITS.requestBytes) throw new RangeError()
    return Object.freeze(body)
  } catch { throw new RangeError("Silent embed publication input is invalid or unavailable") }
}
function assertSilentEmbedNotAborted(options: Readonly<RequestOptions>): void {
  const signal = Object.getOwnPropertyDescriptor(options, "signal")?.value as AbortSignal | undefined
  if (signal && NATIVE_CREATION_SIGNAL_ABORTED.call(signal)) throw new DiscordTransportError("Silent embed publication request was cancelled", "cancelled")
}
function silentEmbedResponse(value: unknown): DiscordMessage {
  try {
    if (typeof value !== "string") throw new RangeError()
    const response: unknown = captureSilentEmbedPublicationValue(parseStrictConfigJson(value.endsWith("\n") ? value : `${value}\n`))
    if (!response || typeof response !== "object" || Array.isArray(response)) throw new RangeError()
    return response as DiscordMessage
  } catch { throw new DiscordTransportError("Silent embed publication response is invalid or unavailable", "discord-client-error") }
}

function applicationTagOptions(value: RequestOptions): Readonly<RequestOptions> {
  try {
    if (!value || typeof value !== "object" || utilTypes.isProxy(value)) throw new RangeError()
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null || Object.getPrototypeOf(Object.prototype) !== null
      || !Object.hasOwn(value, "signal") && "signal" in value) throw new RangeError()
    return captureNativeRequestOptions(value)
  } catch { throw new RangeError("Application tag options are invalid or unavailable") }
}
function applicationTagBody(value: { tags: readonly string[] }): Readonly<{ tags: readonly string[] }> {
  try {
    if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) throw new RangeError()
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null || Reflect.ownKeys(value).length !== 1) throw new RangeError()
    const descriptor = Object.getOwnPropertyDescriptor(value, "tags")
    if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) throw new RangeError()
    return Object.freeze(Object.assign(Object.create(null) as { tags: readonly string[] }, { tags: normalizeApplicationTags(descriptor.value) }))
  } catch { throw new RangeError("Application tag input is invalid or unavailable") }
}
function assertApplicationTagsNotAborted(options: Readonly<RequestOptions>): void {
  const signal = Object.getOwnPropertyDescriptor(options, "signal")?.value as AbortSignal | undefined
  if (signal && NATIVE_CREATION_SIGNAL_ABORTED.call(signal)) throw new DiscordTransportError("Application tag request was cancelled", "cancelled")
}
function applicationTagResponse(value: unknown): ApplicationTagEvidence {
  try {
    if (typeof value !== "string") throw new RangeError()
    return projectApplicationTagEvidence(parseStrictConfigJson(value.endsWith("\n") ? value : `${value}\n`))
  } catch { throw new DiscordTransportError("Application tag response is invalid or unavailable", "discord-client-error") }
}

function directRichEmbedBody(
  value: CreateDirectRichEmbedMessageInput | EditDirectRichEmbedMessageInput,
  create: boolean,
): Readonly<Record<string, unknown>> {
  try {
    const input = captureDirectRichEmbedValue(value)
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new RangeError()
    const allowed = create ? ["content", "embeds", "nonce"] : ["content", "embeds"]
    if (Object.keys(input).some(key => !allowed.includes(key))
      || !Object.hasOwn(input, "embeds")
      || !create && !Object.hasOwn(input, "content")) throw new RangeError()
    assertCompiledDirectRichEmbedLayout(input.embeds)
    const hasContent = Object.hasOwn(input, "content")
    const content = hasContent ? input.content : undefined
    if (hasContent && (typeof content !== "string"
      || create && content.length === 0
      || content.length > DISCORD_LIMITS.messageContentCharacters
      || DIRECT_STATIC_EMBED_CONTENT_CONTROL_PATTERN.test(content)
      || /https?:\/\//iu.test(content))) throw new RangeError()
    const body = Object.assign(Object.create(null) as Record<string, unknown>, {
      allowed_mentions: { parse: [], roles: [], users: [], replied_user: false },
      ...(hasContent ? { content } : {}),
      embeds: input.embeds,
    })
    if (create) {
      const nonce = (input as CreateDirectRichEmbedMessageInput).nonce
      if (!Object.hasOwn(input, "nonce") || typeof nonce !== "string"
        || !/^[A-Za-z0-9_-]+$/u.test(nonce)
        || nonce.length > DISCORD_LIMITS.messageNonceCharacters) throw new RangeError()
      body.enforce_nonce = true
      body.nonce = nonce
    }
    if (new TextEncoder().encode(JSON.stringify(body)).byteLength > DIRECT_RICH_EMBED_LIMITS.requestBytes) throw new RangeError()
    return Object.freeze(body)
  } catch { throw new RangeError("Discord direct rich embed input is invalid or unavailable") }
}

function directEmbedCaptionBody(value: EditDirectEmbedCaptionMessageInput): Readonly<Record<string, unknown>> {
  try {
    const input = captureDirectRichEmbedValue(value)
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).length !== 1 || !Object.hasOwn(input, "content")) throw new RangeError()
    const content = input.content
    if (typeof content !== "string" || content.length > DISCORD_LIMITS.messageContentCharacters
      || DIRECT_STATIC_EMBED_CONTENT_CONTROL_PATTERN.test(content) || /https?:\/\//iu.test(content)) throw new RangeError()
    const body = Object.assign(Object.create(null) as Record<string, unknown>, {
      allowed_mentions: { parse: [], roles: [], users: [], replied_user: false },
      content,
    })
    if (new TextEncoder().encode(JSON.stringify(body)).byteLength > DIRECT_RICH_EMBED_LIMITS.requestBytes) throw new RangeError()
    return Object.freeze(body)
  } catch { throw new RangeError("Discord direct embed caption input is invalid or unavailable") }
}

function directRichEmbedOptions(value: RequestOptions): Readonly<RequestOptions> {
  try {
    if (!value || typeof value !== "object" || utilTypes.isProxy(value)) throw new RangeError()
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null
      || Object.getPrototypeOf(Object.prototype) !== null
      || prototype === Object.prototype && !Object.hasOwn(value, "signal") && Object.hasOwn(Object.prototype, "signal")) throw new RangeError()
    return captureNativeRequestOptions(value)
  } catch { throw new RangeError("Discord direct rich embed options are invalid or unavailable") }
}

function directRichEmbedIdentity(value: unknown): string {
  try {
    if (typeof value !== "string") throw new RangeError()
    assertCanonicalPositiveSnowflake(value, "Discord direct rich embed identity")
    return value
  } catch { throw new RangeError("Discord direct rich embed identity is invalid or unavailable") }
}

function assertDirectRichEmbedNotAborted(options: Readonly<RequestOptions>): void {
  const signal = Object.getOwnPropertyDescriptor(options, "signal")?.value as AbortSignal | undefined
  if (signal && NATIVE_CREATION_SIGNAL_ABORTED.call(signal)) throw new DiscordTransportError("Discord direct rich embed request was cancelled", "cancelled")
}

function capturedDirectRichEmbedMessage(value: unknown): DiscordMessage {
  try {
    const captured = captureDirectRichEmbedValue(value)
    if (!captured || typeof captured !== "object" || Array.isArray(captured)) throw new RangeError()
    return captured as DiscordMessage
  } catch { throw new DiscordTransportError("Discord direct rich embed response is invalid or unavailable", "discord-client-error") }
}

function assertInteractionToken(value: string): void {
  if (!/^[A-Za-z0-9._~-]{1,512}$/.test(value)) {
    throw new RangeError("Discord Interaction token is invalid")
  }
}

function assertInteractionContent(value: string): void {
  if (
    typeof value !== "string"
    || value.length < 1
    || value.length > NATIVE_INTERACTION_DEFAULTS.responseCharacters
    || !value.trim()
    || value.includes("\0")
  ) {
    throw new RangeError(
      `Discord Interaction response must be 1-${NATIVE_INTERACTION_DEFAULTS.responseCharacters} nonempty characters`,
    )
  }
}

function encodedReactionEmoji(emoji: string): string {
  if (
    typeof emoji !== "string"
    || emoji.length < 1
    || emoji.length > CONNECTOR_LIMITS.interactionEmojiCharacters
  ) {
    throw new RangeError(
      `Discord reaction emoji must contain between 1 and ${CONNECTOR_LIMITS.interactionEmojiCharacters} characters`,
    )
  }
  try {
    return encodeURIComponent(emoji)
  } catch (error) {
    throw new RangeError("Discord reaction emoji contains invalid Unicode", { cause: error })
  }
}

function assertSearchSnowflakes(
  values: readonly string[] | undefined,
  name: string,
): void {
  if (values?.some((value) => !DISCORD_SNOWFLAKE_PATTERN.test(value))) {
    throw new RangeError(`${name} values must be Discord snowflakes`)
  }
}

function assertPermissionBitfield(value: string, name: string): bigint {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new RangeError(`${name} must be a canonical unsigned decimal bitfield`)
  }
  return BigInt(value)
}

function assertIsoTimestamp(value: string | undefined, name: string): void {
  if (
    value !== undefined
    && (
      !ISO_8601_TIMESTAMP_PATTERN.test(value)
      || Number.isNaN(Date.parse(value))
    )
  ) {
    throw new RangeError(`${name} must be an ISO 8601 timestamp`)
  }
}

function assertExclusiveCursors(
  values: Record<string, string | undefined>,
): void {
  const present = Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name)
  if (present.length > 1) {
    throw new RangeError(`${present.join(", ")} are mutually exclusive`)
  }
}

function assertMessageContent(content: string): void {
  if (typeof content !== "string" || !content.trim()) {
    throw new RangeError("Discord message content must not be blank")
  }
  if (content.length > DISCORD_LIMITS.messageContentCharacters) {
    throw new RangeError(
      `Discord message content must not exceed ${DISCORD_LIMITS.messageContentCharacters} characters`,
    )
  }
}

function broadcastMessageAllowedMentions(input: CreateBroadcastMessageInput) {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || !hasOnlyKeys(input as unknown as Record<string, unknown>, BROADCAST_MESSAGE_INPUT_KEYS)) {
    throw new RangeError("Discord broadcast message input must be an exact object")
  }
  assertMessageContent(input.content)
  assertValidUnicode(input.content, "Discord broadcast message content")
  if (typeof input.nonce !== "string" || !input.nonce.trim()
    || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) {
    throw new RangeError("Discord broadcast message nonce is invalid")
  }
  assertValidUnicode(input.nonce, "Discord broadcast message nonce")
  const audience = input.audience
  if (!audience || typeof audience !== "object" || Array.isArray(audience)) {
    throw new RangeError("Discord broadcast audience must be an exact object")
  }
  let prefix: string
  let roleIds: string[] | undefined
  if (audience.kind === "roles") {
    if (!hasOnlyKeys(audience as unknown as Record<string, unknown>, BROADCAST_MESSAGE_ROLE_AUDIENCE_KEYS)
      || !Array.isArray(audience.roleIds) || audience.roleIds.length < 1
      || audience.roleIds.length > CONNECTOR_LIMITS.broadcastNotificationRoles
      || new Set(audience.roleIds).size !== audience.roleIds.length) {
      throw new RangeError("Discord broadcast role audience is invalid")
    }
    for (const roleId of audience.roleIds) {
      assertPositiveSnowflake(roleId, "Discord broadcast role ID")
      if (roleId.startsWith("0")) throw new RangeError("Discord broadcast role ID must be canonical")
    }
    roleIds = [...audience.roleIds].sort((left, right) => (
      BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0
    ))
    prefix = roleIds.map((roleId) => `<@&${roleId}>`).join(" ")
  } else if (audience.kind === "everyone" || audience.kind === "here") {
    if (!hasOnlyKeys(audience as unknown as Record<string, unknown>, BROADCAST_MESSAGE_BROAD_AUDIENCE_KEYS)) {
      throw new RangeError("Discord broadcast audience contains unsupported fields")
    }
    prefix = `@${audience.kind}`
  } else {
    throw new RangeError("Discord broadcast audience kind is invalid")
  }
  const separator = input.content.indexOf("\n")
  const body = input.content.slice(separator + 1)
  if (separator < 0 || input.content.slice(0, separator) !== prefix
    || !body.trim() || BROADCAST_MESSAGE_BODY_MENTION_PATTERN.test(body)) {
    throw new RangeError("Discord broadcast content must have its canonical audience prefix and mention-free body")
  }
  return roleIds === undefined
    ? { parse: ["everyone"], replied_user: false }
    : { parse: [], roles: roleIds, replied_user: false }
}

const DIRECT_MESSAGE_USER_FIELDS = new Set([
  "avatar",
  "avatar_decoration_data",
  "banner",
  "banner_color",
  "bot",
  "clan",
  "collectibles",
  "discriminator",
  "display_name_styles",
  "email",
  "flags",
  "global_name",
  "id",
  "locale",
  "mfa_enabled",
  "premium_type",
  "primary_guild",
  "public_flags",
  "system",
  "username",
  "verified",
])

const DIRECT_MESSAGE_CHANNEL_FIELDS = new Set([
  "flags",
  "icon",
  "id",
  "last_message_id",
  "last_pin_timestamp",
  "name",
  "owner_id",
  "recipients",
  "type",
])

function projectDirectMessageUser(
  value: unknown,
  expectedId: string,
): DiscordDirectMessageUserEvidence {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DirectMessageEvidenceError(
      "Discord returned invalid direct-message user evidence",
    )
  }
  const record = value as Record<string, unknown>
  if (
    record.id !== expectedId
    || typeof record.username !== "string"
    || (record.bot !== undefined && typeof record.bot !== "boolean")
    || (record.system !== undefined && typeof record.system !== "boolean")
  ) {
    throw new DirectMessageEvidenceError(
      "Discord returned direct-message user evidence for a different or invalid identity",
    )
  }
  return {
    bot: record.bot === true,
    id: expectedId,
    system: record.system === true,
    unknownFieldCount: Object.keys(record)
      .filter((key) => !DIRECT_MESSAGE_USER_FIELDS.has(key)).length,
  }
}

function projectDirectMessageChannel(
  value: unknown,
  expectedChannelId: string | undefined,
  expectedRecipientId: string,
): DiscordDirectMessageChannelEvidence {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DirectMessageEvidenceError(
      "Discord returned invalid direct-message channel evidence",
    )
  }
  const record = value as Record<string, unknown>
  if (
    typeof record.id !== "string"
    || (expectedChannelId !== undefined && record.id !== expectedChannelId)
    || record.type !== DISCORD_CHANNEL_TYPES.dm
    || record.guild_id !== undefined
    || !Array.isArray(record.recipients)
    || record.recipients.length !== 1
  ) {
    throw new DirectMessageEvidenceError(
      "Discord returned a channel outside the exact one-to-one direct-message boundary",
    )
  }
  assertPositiveSnowflake(record.id, "Discord direct-message channel ID")
  return {
    id: record.id,
    recipient: projectDirectMessageUser(
      record.recipients[0],
      expectedRecipientId,
    ),
    type: DISCORD_CHANNEL_TYPES.dm,
    unknownFieldCount: Object.keys(record)
      .filter((key) => !DIRECT_MESSAGE_CHANNEL_FIELDS.has(key)).length,
  }
}

function assertPollText(value: string, maximum: number, name: string): void {
  if (
    typeof value !== "string"
    || value.length < 1
    || value.length > maximum
    || value.trim() !== value
    || POLL_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw new RangeError(`${name} must contain 1-${maximum} trimmed characters without controls`)
  }
  assertValidUnicode(value, name)
}

function assertPollEmoji(value: string): void {
  if (
    typeof value !== "string"
    || value.length < 1
    || value.length > CONNECTOR_LIMITS.interactionEmojiCharacters
    || POLL_EMOJI_CONTROL_OR_SPACE_PATTERN.test(value)
  ) {
    throw new RangeError("Discord poll answer emoji is invalid")
  }
  const segments = [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(value)]
  if (segments.length !== 1 || !POLL_EMOJI_CODE_POINT_PATTERN.test(value)) {
    throw new RangeError("Discord poll answer emoji must be one Unicode emoji")
  }
}

function assertCreatePollInput(input: CreatePollInput): void {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || Object.keys(input).some((key) => !CREATE_POLL_INPUT_KEYS.has(key) || (input as unknown as Record<string, unknown>)[key] === undefined)) {
    throw new RangeError("Discord poll input must contain only explicit supported fields")
  }
  assertPollText(input.question, POLL_LIMITS.questionCharacters, "Discord poll question")
  if (
    !Array.isArray(input.answers)
    || input.answers.length < POLL_LIMITS.answersMinimum
    || input.answers.length > POLL_LIMITS.answers
  ) {
    throw new RangeError(
      `Discord poll answers must contain ${POLL_LIMITS.answersMinimum}-${POLL_LIMITS.answers} entries`,
    )
  }
  const logicalAnswers = new Set<string>()
  for (const answer of input.answers) {
    if (!answer || typeof answer !== "object" || Array.isArray(answer)
      || Object.keys(answer).some((key) => !CREATE_POLL_ANSWER_KEYS.has(key) || (answer as Record<string, unknown>)[key] === undefined)) {
      throw new RangeError("Discord poll answers must contain only explicit supported fields")
    }
    assertPollText(answer.text, POLL_LIMITS.answerCharacters, "Discord poll answer")
    const logical = answer.text.normalize("NFKC").toLocaleLowerCase("en-US")
    if (logicalAnswers.has(logical)) {
      throw new RangeError("Discord poll answers must be logically unique")
    }
    logicalAnswers.add(logical)
    if (Object.hasOwn(answer, "emoji") && Object.hasOwn(answer, "customEmojiId")) throw new RangeError("Discord poll emoji selectors are mutually exclusive")
    if (answer.customEmojiId !== undefined) {
      assertPositiveSnowflake(answer.customEmojiId, "Discord poll custom emoji ID")
      if (BigInt(answer.customEmojiId).toString() !== answer.customEmojiId) throw new RangeError("Discord poll custom emoji ID must be canonical")
    }
    if (answer.emoji !== undefined) assertPollEmoji(answer.emoji)
  }
  if (
    !Number.isInteger(input.durationHours)
    || input.durationHours < 1
    || input.durationHours > POLL_LIMITS.durationHours
  ) {
    throw new RangeError(
      `Discord poll duration must be an integer between 1 and ${POLL_LIMITS.durationHours} hours`,
    )
  }
  if (typeof input.allowMultiselect !== "boolean") {
    throw new RangeError("Discord poll multiselect setting must be a boolean")
  }
  if (
    typeof input.nonce !== "string"
    || input.nonce.length < 1
    || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters
  ) {
    throw new RangeError(
      `Discord poll nonce must contain between 1 and ${DISCORD_LIMITS.messageNonceCharacters} characters`,
    )
  }
}

function snapshotChannelFileMessageInput(value: CreateChannelFileMessageInput): Omit<CreateChannelFileMessageInput, "files"> & {
  files: readonly { bytes: Uint8Array<ArrayBuffer>; filename: string; description?: string }[]
} {
  try {
    function ownData(input: unknown, required: readonly string[], optional: readonly string[]): Record<string, unknown> {
      if (!input || typeof input !== "object" || utilTypes.isProxy(input) || Array.isArray(input)
        || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) throw new RangeError()
      const allowed = new Set([...required, ...optional])
      const keys = Reflect.ownKeys(input)
      if (keys.some((key) => typeof key !== "string" || !allowed.has(key))
        || required.some((key) => !Object.hasOwn(input, key))) throw new RangeError()
      const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>
      for (const key of keys as string[]) {
        const descriptor = Object.getOwnPropertyDescriptor(input, key)
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new RangeError()
        result[key] = descriptor.value
      }
      return result
    }
    const input = ownData(value, ["files", "nonce"], ["content", "embeds", "inlineImage", "inlineUploads", "reply", "notifyUserIds", "notifyReplyAuthor"])
    if (utilTypes.isProxy(input.files) || !Array.isArray(input.files) || Object.getPrototypeOf(input.files) !== Array.prototype) throw new RangeError()
    const length = Object.getOwnPropertyDescriptor(input.files, "length")?.value as unknown
    if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 1
      || length > DISCORD_LIMITS.channelMessageFiles || Reflect.ownKeys(input.files).length !== length + 1) throw new RangeError()
    let totalBytes = 0
    const files: Array<{ bytes: Uint8Array<ArrayBuffer>; filename: string; description?: string }> = []
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(input.files, String(index))
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new RangeError()
      const file = ownData(descriptor.value, ["bytes", "filename"], ["description"])
      const bytes = file.bytes
      if (utilTypes.isProxy(bytes) || !(bytes instanceof Uint8Array) || Object.getPrototypeOf(bytes) !== Uint8Array.prototype
        || Object.getOwnPropertySymbols(bytes).length !== 0
        || ["byteLength", "byteOffset", "length", "buffer", "constructor", "toJSON"].some((key) => Object.hasOwn(bytes, key))) throw new RangeError()
      const byteLength = TYPED_ARRAY_BYTE_LENGTH.call(bytes) as number
      const buffer = TYPED_ARRAY_BUFFER.call(bytes) as ArrayBuffer
      if (utilTypes.isProxy(buffer) || Object.getPrototypeOf(buffer) !== ArrayBuffer.prototype
        || byteLength < 1 || byteLength > DISCORD_LIMITS.attachmentBytes - totalBytes) throw new RangeError()
      const resizable = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "resizable")?.get
      if (resizable?.call(buffer)) throw new RangeError()
      const copied = new Uint8Array(byteLength)
      Uint8Array.prototype.set.call(copied, bytes)
      totalBytes += byteLength
      files.push({ bytes: copied, filename: file.filename as string,
        ...(Object.hasOwn(file, "description") ? { description: file.description as string } : {}) })
    }
    const content = input.content
    if (Object.hasOwn(input, "content")) {
      if (typeof content !== "string" || content.length > DISCORD_LIMITS.messageContentCharacters
        || CHANNEL_FILE_MESSAGE_CONTROL_PATTERN.test(content) || /<@&|@everyone|@here/iu.test(content)) throw new RangeError()
      encodeURIComponent(content)
    }
    if (typeof input.nonce !== "string" || !/^[A-Za-z0-9_-]+$/u.test(input.nonce)
      || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) throw new RangeError()
    const filenames = new Set<string>()
    for (const file of files) {
      assertAttachmentFilename(file.filename)
      if (file.filename.normalize("NFC") !== file.filename) throw new RangeError()
      const nameKey = file.filename.normalize("NFKC").toLocaleLowerCase("en-US")
      if (filenames.has(nameKey)) throw new RangeError()
      filenames.add(nameKey)
      if (Object.hasOwn(file, "description")) {
        if (typeof file.description !== "string" || !file.description.trim()
          || file.description.length > DISCORD_LIMITS.attachmentDescriptionCharacters
          || CHANNEL_FILE_MESSAGE_CONTROL_PATTERN.test(file.description)) throw new RangeError()
        encodeURIComponent(file.description)
      }
    }
    const embeds = Object.hasOwn(input, "embeds") ? captureGuildRichEmbedValue(input.embeds) : undefined
    if (Object.hasOwn(input, "embeds")) assertCompiledGuildRichEmbedLayout(embeds)
    const inline = composeEmbedInlineUploads(input, embeds as readonly DiscordGuildRichEmbed[] | undefined, files, (content ?? "") as string)
    let reply: CreateChannelFileMessageInput["reply"]
    if (Object.hasOwn(input, "reply")) {
      const target = ownData(input.reply, ["guildId", "messageId"], [])
      reply = { guildId: canonicalChannelFileRecipientId(target.guildId), messageId: canonicalChannelFileRecipientId(target.messageId) }
    }
    const addressing = normalizeChannelFileAddressing({
      ...(reply ? { replyToMessageId: reply.messageId } : {}),
      ...(Object.hasOwn(input, "notifyUserIds") ? { notifyUserIds: captureGuildRichEmbedValue(input.notifyUserIds) } : {}),
      ...(Object.hasOwn(input, "notifyReplyAuthor") ? { notifyReplyAuthor: input.notifyReplyAuthor } : {}),
    }, (content ?? "") as string)
    return {
      files,
      ...(reply ? { reply } : {}),
      ...(addressing.notifyUserIds ? { notifyUserIds: addressing.notifyUserIds } : {}),
      ...(addressing.notifyReplyAuthor ? { notifyReplyAuthor: true } : {}),
      nonce: input.nonce,
      ...inline?.selection,
      ...(content ? { content: content as string } : {}),
      ...(embeds === undefined ? {} : { embeds: inline?.wire ?? embeds as readonly DiscordGuildRichEmbed[] }),
    }
  } catch {
    throw new RangeError("Discord channel file message input is invalid")
  }
}

const ATTACHMENT_EDIT_TYPED_ARRAY_SET = Uint8Array.prototype.set
const ATTACHMENT_EDIT_ENCODE_MULTIPART = Request.prototype.blob
const ATTACHMENT_EDIT_BLOB_SIZE = Object.getOwnPropertyDescriptor(Blob.prototype, "size")!.get!
function assertAttachmentEditSerialization(): void {
  if (Object.getPrototypeOf(Array.prototype) !== Object.prototype || Object.getPrototypeOf(Object.prototype) !== null
    || Object.getOwnPropertyDescriptor(Object.prototype, "toJSON") || Object.getOwnPropertyDescriptor(Array.prototype, "toJSON")) throw new RangeError()
}
function attachmentEditOwnData(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new RangeError()
  const allowed = [...required, ...optional], keys = Reflect.ownKeys(value)
  if (keys.some(key => typeof key !== "string" || !allowed.includes(key)) || required.some(key => !Object.hasOwn(value, key))
    || allowed.some(key => !Object.hasOwn(value, key) && key in value)) throw new RangeError()
  for (const key in value) if (!Object.hasOwn(value, key)) throw new RangeError()
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const key of keys as string[]) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!("value" in descriptor) || !descriptor.enumerable) throw new RangeError()
    result[key] = descriptor.value
  }
  return result
}
function attachmentEditArray(value: unknown): unknown[] {
  if (utilTypes.isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) throw new RangeError()
  const length: unknown = Object.getOwnPropertyDescriptor(value, "length")?.value
  if (typeof length !== "number" || !Number.isSafeInteger(length) || length > DISCORD_LIMITS.channelMessageFiles
    || Reflect.ownKeys(value).length !== length + 1) throw new RangeError()
  for (const key in value) if (!Object.hasOwn(value, key)) throw new RangeError()
  return Array.from({ length }, (_, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new RangeError()
    return descriptor.value as unknown
  })
}
function snapshotMessageAttachmentEdit(value: EditMessageAttachmentsInput, descriptionUnit: "utf16" | "media-code-points" = "utf16"): {
  retained: readonly Readonly<RetainedMessageAttachmentInput>[]
  uploads: readonly { slot: number; bytes: Uint8Array<ArrayBuffer>; filename: string; description?: string }[]
  content?: string
  embeds?: readonly DiscordGuildRichEmbed[]
  inlineUploads?: readonly import("./channel-file-inline-image.js").EmbedInlineUpload[]
} {
  try {
    assertAttachmentEditSerialization()
    const input = attachmentEditOwnData(value, ["retained", "uploads"], ["content", "embeds", "inlineUploads"])
    const retained = attachmentEditArray(input.retained).map(value => {
      const item = attachmentEditOwnData(value, ["id"])
      assertCanonicalPositiveSnowflake(item.id as string, "Discord retained attachment ID")
      return Object.freeze({ id: item.id as string })
    })
    const retainedIds = new Set(retained.map(item => item.id))
    if (retainedIds.size !== retained.length) throw new RangeError()
    const slots = new Set<number>(), filenames = new Set<string>()
    let totalBytes = 0
    const uploads = attachmentEditArray(input.uploads).map(value => {
      const item = attachmentEditOwnData(value, ["slot", "bytes", "filename"], ["description"])
      if (typeof item.slot !== "number" || !Number.isInteger(item.slot) || Object.is(item.slot, -0)
        || item.slot < 0 || item.slot >= DISCORD_LIMITS.channelMessageFiles || slots.has(item.slot) || retainedIds.has(String(item.slot))) throw new RangeError()
      slots.add(item.slot)
      const bytes = item.bytes
      if (utilTypes.isProxy(bytes) || !utilTypes.isUint8Array(bytes) || Object.getPrototypeOf(bytes) !== Uint8Array.prototype
        || Object.getOwnPropertySymbols(bytes).length !== 0 || ["byteLength", "byteOffset", "length", "buffer", "constructor", "toJSON"].some(key => Object.hasOwn(bytes, key))) throw new RangeError()
      const byteLength = TYPED_ARRAY_BYTE_LENGTH.call(bytes) as number, buffer = TYPED_ARRAY_BUFFER.call(bytes) as ArrayBuffer
      if (Object.getPrototypeOf(buffer) !== ArrayBuffer.prototype || byteLength < 1 || byteLength > DISCORD_LIMITS.attachmentBytes - totalBytes
        || Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "resizable")?.get?.call(buffer)) throw new RangeError()
      const copied = new Uint8Array(byteLength)
      ATTACHMENT_EDIT_TYPED_ARRAY_SET.call(copied, bytes)
      totalBytes += byteLength
      assertAttachmentFilename(item.filename as string)
      const filename = item.filename as string, key = filename.normalize("NFKC").toLocaleLowerCase("en-US")
      if (filename.normalize("NFC") !== filename || filenames.has(key)) throw new RangeError()
      filenames.add(key)
      if (Object.hasOwn(item, "description")) {
        if (descriptionUnit === "media-code-points") componentMediaUploadDescription(item.description)
        else {
          if (typeof item.description !== "string" || !item.description.trim() || item.description.length > DISCORD_LIMITS.attachmentDescriptionCharacters
            || CHANNEL_FILE_MESSAGE_CONTROL_PATTERN.test(item.description)) throw new RangeError()
          encodeURIComponent(item.description)
        }
      }
      return Object.freeze({ slot: item.slot, bytes: copied, filename, ...(Object.hasOwn(item, "description") ? { description: item.description as string } : {}) })
    })
    if (retained.length + uploads.length > DISCORD_LIMITS.channelMessageFiles) throw new RangeError()
    if (Object.hasOwn(input, "content")) {
      if (typeof input.content !== "string" || input.content.length > DISCORD_LIMITS.messageContentCharacters || CHANNEL_FILE_MESSAGE_CONTROL_PATTERN.test(input.content)) throw new RangeError()
      encodeURIComponent(input.content)
    }
    const embeds = Object.hasOwn(input, "embeds") ? captureGuildRichEmbedValue(input.embeds) : undefined
    if (Object.hasOwn(input, "embeds") && (!Array.isArray(embeds) || embeds.length !== 0)) assertCompiledGuildRichEmbedLayout(embeds)
    const inline = composeEmbedInlineUploads(input, embeds as readonly DiscordGuildRichEmbed[] | undefined, uploads, (input.content ?? "") as string)
    return Object.freeze({
      retained: Object.freeze(retained), uploads: Object.freeze(uploads),
      ...(Object.hasOwn(input, "content") ? { content: input.content as string } : {}),
      ...(embeds === undefined ? {} : { embeds: inline?.wire ?? embeds as readonly DiscordGuildRichEmbed[] }),
      ...(inline?.selection.inlineUploads ? { inlineUploads: inline.selection.inlineUploads } : {}),
    })
  } catch { throw new RangeError("Discord message attachment edit input is invalid") }
}
function captureAttachmentEditOptions(value: RequestOptions): Readonly<RequestOptions> {
  try {
    assertAttachmentEditSerialization()
    if (!value || typeof value !== "object" || utilTypes.isProxy(value)
      || Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null
      || !Object.hasOwn(value, "signal") && "signal" in value) throw new RangeError()
    return captureNativeRequestOptions(value)
  } catch { throw new RangeError("Discord message attachment edit options are invalid or unavailable") }
}
function assertAttachmentEditNotAborted(options: Readonly<RequestOptions>): void {
  const signal = Object.getOwnPropertyDescriptor(options, "signal")?.value as AbortSignal | undefined
  if (signal && NATIVE_CREATION_SIGNAL_ABORTED.call(signal)) throw new DiscordTransportError("Discord message attachment edit was cancelled", "cancelled")
}
function capturedAttachmentEditResponse(value: unknown): unknown {
  try {
    const result = captureInviteTargetAuditValue(value)
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new RangeError()
    return result
  } catch { throw new DiscordTransportError("Discord message attachment edit response evidence is unavailable", "discord-client-error") }
}

const COMPONENT_MEDIA_NATIVE_LIMITS = Object.freeze({ wireBytes: 12 * 1024 * 1024, responseBytes: COMPONENT_MEDIA_LIMITS.responseBytes })
type ComponentMediaNativeSnapshot = Readonly<{
  body: Readonly<Record<string, unknown>>
  uploads: ReturnType<typeof snapshotMessageAttachmentEdit>["uploads"]
}>
function componentMediaNativeSnapshot(value: CreateComponentMediaMessageInput | EditComponentMediaMessageInput, channelId: string, create: boolean): ComponentMediaNativeSnapshot {
  try {
    assertAttachmentEditSerialization()
    const input = attachmentEditOwnData(value, create ? ["allowedMentions", "components", "uploads", "nonce"] : ["allowedMentions", "components", "retained", "uploads", "flags"], create ? ["reply"] : [])
    const components = captureComponentMediaValue(input.components)
    assertCompiledComponentMediaLayout(components)
    const allowedMentions = captureComponentMediaValue(input.allowedMentions) as DiscordAllowedMentions
    assertAllowedMentions(allowedMentions)
    if ("users" in allowedMentions) for (const id of allowedMentions.users) canonicalComponentMediaId(id)
    if (allowedMentions.replied_user && (!create || !Object.hasOwn(input, "reply"))) throw new RangeError()
    const retained = create ? [] : attachmentEditArray(input.retained).map(raw => {
      const row = captureComponentMediaValue(attachmentEditOwnData(raw, ["id", "filename"]))
      return { id: canonicalComponentMediaId(row.id), filename: componentMediaFilename(row.filename, false) }
    })
    const files = snapshotMessageAttachmentEdit({ retained: retained.map(({ id }) => ({ id })), uploads: input.uploads } as EditMessageAttachmentsInput, "media-code-points")
    const names = [...retained, ...files.uploads].map(file => file.filename)
    if (new Set(names.map(name => name.normalize("NFKC").toLocaleLowerCase("en-US"))).size !== names.length) throw new RangeError()
    const textDisplays: string[] = []
    const references = new Set<string>()
    function visit(value: unknown): void {
      if (!value || typeof value !== "object") return
      if (Array.isArray(value)) { for (const item of value) visit(item); return }
      if ("type" in value && value.type === DISCORD_COMPONENT_TYPES.textDisplay && "content" in value && typeof value.content === "string") textDisplays.push(value.content)
      for (const [key, item] of Object.entries(value)) {
        if (key === "url" && typeof item === "string" && item.startsWith("attachment://")) references.add(item.slice("attachment://".length))
        else visit(item)
      }
    }
    visit(components)
    for (const file of files.uploads) {
      componentMediaFilename(file.filename, true)
      if (!references.has(file.filename)) throw new RangeError()
    }
    if ([...references].some(name => !names.includes(name))) throw new RangeError()
    if ("users" in allowedMentions) canonicalDiscordNotificationUserIds(textDisplays.join("\n"), allowedMentions.users)
    const body: Record<string, unknown> = Object.assign(Object.create(null) as Record<string, unknown>, {
      allowed_mentions: allowedMentions,
      attachments: [...files.retained.map(file => ({ id: file.id })), ...files.uploads.map(file => ({ id: String(file.slot), filename: file.filename, ...(Object.hasOwn(file, "description") ? { description: file.description } : {}) }))],
      components,
      flags: DISCORD_MESSAGE_FLAGS.isComponentsV2,
    })
    if (create) {
      if (typeof input.nonce !== "string" || !/^[A-Za-z0-9_-]+$/u.test(input.nonce) || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) throw new RangeError()
      body.enforce_nonce = true; body.nonce = input.nonce; body.tts = false
      if (Object.hasOwn(input, "reply")) {
        const reply = captureComponentMediaValue(attachmentEditOwnData(input.reply, ["guildId", "messageId"]))
        body.message_reference = { channel_id: channelId, fail_if_not_exists: true, guild_id: canonicalComponentMediaId(reply.guildId), message_id: canonicalComponentMediaId(reply.messageId), type: DISCORD_MESSAGE_REFERENCE_TYPES.default }
      }
    } else {
      if (!eligibleComponentMediaFlags(input.flags)) throw new RangeError()
      body.flags = input.flags
    }
    if (Buffer.byteLength(JSON.stringify(body)) > COMPONENT_MEDIA_NATIVE_LIMITS.wireBytes) throw new RangeError()
    return Object.freeze({ body: captureComponentMediaValue(body), uploads: files.uploads })
  } catch { throw new RangeError("Discord component media input is invalid or unavailable") }
}
export function assertComponentMediaNativeInput(channelId: string, action: "create" | "edit", body: CreateComponentMediaMessageInput | EditComponentMediaMessageInput): void {
  if (action !== "create" && action !== "edit") throw new RangeError("Discord component media action is invalid")
  componentMediaNativeSnapshot(body, canonicalComponentMediaId(channelId), action === "create")
}
function captureComponentMediaNativeOptions(value: RequestOptions): Readonly<RequestOptions> {
  try {
    assertAttachmentEditSerialization()
    if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Object.getPrototypeOf(value) !== null && Object.getPrototypeOf(value) !== Object.prototype
      || !Object.hasOwn(value, "signal") && "signal" in value) throw new RangeError()
    return captureNativeRequestOptions(value)
  } catch { throw new RangeError("Discord component media options are invalid or unavailable") }
}
function assertComponentMediaNativeNotAborted(options: Readonly<RequestOptions>): void {
  const signal = Object.getOwnPropertyDescriptor(options, "signal")?.value as AbortSignal | undefined
  if (signal && NATIVE_CREATION_SIGNAL_ABORTED.call(signal)) throw new DiscordTransportError("Discord component media request was cancelled", "cancelled")
}
function componentMediaNativeResponse(value: unknown): DiscordMessage {
  try {
    if (typeof value !== "string") throw new RangeError()
    const result: unknown = captureComponentMediaValue(parseStrictConfigJson(value.endsWith("\n") ? value : `${value}\n`))
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new RangeError()
    return result as DiscordMessage
  } catch { throw new DiscordTransportError("Discord component media response is invalid or unavailable", "discord-client-error") }
}

function assertAttachmentFilename(filename: string): void {
  if (
    typeof filename !== "string"
    || filename.length < 1
    || filename.length > DISCORD_LIMITS.attachmentFilenameCharacters
    || filename.trim() !== filename
    || filename === "."
    || filename === ".."
    || /[\\/\u0000-\u001F\u007F]/u.test(filename)
  ) {
    throw new RangeError("Discord attachment filename is invalid")
  }
  assertValidUnicode(filename, "Discord attachment filename")
}

function assertValidUnicode(value: string, name: string): void {
  try {
    encodeURIComponent(value)
  } catch (error) {
    throw new RangeError(`${name} contains invalid Unicode`, { cause: error })
  }
}

const CREATE_CHANNEL_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.category,
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.stageVoice,
  DISCORD_CHANNEL_TYPES.text,
  DISCORD_CHANNEL_TYPES.voice,
])
const CREATE_CHANNEL_TOPIC_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.text,
])
const CREATE_CHANNEL_VOICE_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.stageVoice,
  DISCORD_CHANNEL_TYPES.voice,
])
const CREATE_CHANNEL_SLOWMODE_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.stageVoice,
  DISCORD_CHANNEL_TYPES.text,
  DISCORD_CHANNEL_TYPES.voice,
])
const CREATE_CHANNEL_NSFW_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.stageVoice,
  DISCORD_CHANNEL_TYPES.text,
  DISCORD_CHANNEL_TYPES.voice,
])
const CREATE_CHANNEL_THREAD_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.announcement,
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
  DISCORD_CHANNEL_TYPES.text,
])
const CREATE_CHANNEL_TAG_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.forum,
  DISCORD_CHANNEL_TYPES.media,
])
const CREATE_CHANNEL_FORUM_TYPES: ReadonlySet<number> = new Set([
  DISCORD_CHANNEL_TYPES.forum,
])
const CREATE_CHANNEL_FLAG_MASKS: ReadonlyMap<number, number> = new Map([
  [DISCORD_CHANNEL_TYPES.text, DISCORD_CHANNEL_FLAGS.isSpoilerChannel],
  [DISCORD_CHANNEL_TYPES.voice, DISCORD_CHANNEL_FLAGS.isSpoilerChannel],
  [DISCORD_CHANNEL_TYPES.announcement, DISCORD_CHANNEL_FLAGS.isSpoilerChannel],
  [DISCORD_CHANNEL_TYPES.forum,
    DISCORD_CHANNEL_FLAGS.requireTag | DISCORD_CHANNEL_FLAGS.isSpoilerChannel],
  [DISCORD_CHANNEL_TYPES.media,
    DISCORD_CHANNEL_FLAGS.requireTag
      | DISCORD_CHANNEL_FLAGS.hideMediaDownloadOptions
      | DISCORD_CHANNEL_FLAGS.isSpoilerChannel],
])
const CREATE_GUILD_CHANNEL_INPUT_KEYS = [
  "availableTags",
  "bitrate",
  "defaultAutoArchiveDuration",
  "defaultForumLayout",
  "defaultReactionEmoji",
  "defaultSortOrder",
  "defaultTagSetting",
  "defaultThreadRateLimitPerUser",
  "flags",
  "name",
  "nsfw",
  "parentId",
  "position",
  "permissionOverwrites",
  "rateLimitPerUser",
  "rtcRegion",
  "topic",
  "type",
  "userLimit",
  "videoQualityMode",
] as const
const CREATE_GUILD_CHANNEL_OVERWRITE_KEYS = [
  "allow",
  "deny",
  "id",
  "type",
] as const
const CREATE_GUILD_CHANNEL_REACTION_KEYS = [
  "emojiId",
  "emojiName",
] as const
const CREATE_GUILD_CHANNEL_TAG_KEYS = [
  "emojiId",
  "emojiName",
  "moderated",
  "name",
] as const

function createField(
  value: unknown,
  types: ReadonlySet<number>,
  type: number,
  name: string,
): void {
  if (value !== undefined && !types.has(type)) {
    throw new RangeError(`Discord channel type does not accept ${name}`)
  }
}

function assertCreateGuildChannelTags(
  tags: readonly CreateGuildChannelForumTagInput[],
): void {
  if (!Array.isArray(tags) || tags.length > DISCORD_LIMITS.forumAvailableTags) {
    throw new RangeError("Discord channel available tags must be a bounded array")
  }
  for (const tag of tags) {
    if (
      !tag
      || typeof tag !== "object"
      || Array.isArray(tag)
      || !hasOnlyKeys(
        tag as unknown as Record<string, unknown>,
        CREATE_GUILD_CHANNEL_TAG_KEYS,
      )
      || typeof tag.moderated !== "boolean"
      || !(tag.emojiId === null || typeof tag.emojiId === "string")
    ) {
      throw new RangeError("Discord channel available tag is invalid")
    }
    assertForumTagName(tag.name, "Discord channel available tag name")
    assertForumTagEmojiName(tag.emojiName, "Discord channel available tag Unicode emoji")
    if (typeof tag.emojiId === "string") {
      assertPositiveSnowflake(tag.emojiId, "Discord channel available tag custom emoji ID")
    }
    if (tag.emojiId !== null && tag.emojiName !== null) {
      throw new RangeError("Discord channel available tag emoji fields conflict")
    }
  }
}

const POSITIONED_CHANNEL_SNAPSHOT_LIMITS = Object.freeze({
  nodes: 16_384,
  depth: 16,
  objectKeys: 64,
})

export const GUILD_RESOURCE_READ_RESPONSE_LIMITS = Object.freeze({
  previewBytes: 2_500_000,
  stickerPacksBytes: 2_500_000,
})

const GUILD_RESOURCE_READ_GRAPH_LIMITS = Object.freeze({
  nodes: 250_000,
  depth: 24,
  objectKeys: 256,
  arrayItems: 10_000,
})

function captureGuildResourceRead(value: unknown): unknown {
  const active = new Set<object>()
  let nodes = 0
  function copy(item: unknown, depth: number): unknown {
    if (++nodes > GUILD_RESOURCE_READ_GRAPH_LIMITS.nodes
      || depth > GUILD_RESOURCE_READ_GRAPH_LIMITS.depth) throw new RangeError()
    if (item === null || typeof item === "string" || typeof item === "boolean"
      || typeof item === "number" && Number.isFinite(item)) return item
    if (!item || typeof item !== "object" || utilTypes.isProxy(item)
      || active.has(item)) throw new RangeError()
    const array = Array.isArray(item)
    const prototype = Object.getPrototypeOf(item)
    if (array ? prototype !== Array.prototype
      : prototype !== Object.prototype && prototype !== null) throw new RangeError()
    const keys = Reflect.ownKeys(item)
    if (keys.some(key => typeof key !== "string" || key === "toJSON"
      || key === "__proto__")) throw new RangeError()
    for (const key in item) if (!Object.hasOwn(item, key)) throw new RangeError()
    active.add(item)
    try {
      if (array) {
        const length: unknown = Object.getOwnPropertyDescriptor(item, "length")?.value
        if (typeof length !== "number" || !Number.isSafeInteger(length)
          || length < 0 || length > GUILD_RESOURCE_READ_GRAPH_LIMITS.arrayItems
          || keys.length !== length + 1) throw new RangeError()
        const result: unknown[] = []
        for (let index = 0; index < length; index++) {
          const descriptor = Object.getOwnPropertyDescriptor(item, String(index))
          if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
            throw new RangeError()
          }
          result.push(copy(descriptor.value, depth + 1))
        }
        return result
      }
      if (keys.length > GUILD_RESOURCE_READ_GRAPH_LIMITS.objectKeys) throw new RangeError()
      const result: Record<string, unknown> = {}
      for (const key of keys as string[]) {
        const descriptor = Object.getOwnPropertyDescriptor(item, key)
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
          throw new RangeError()
        }
        Object.defineProperty(result, key, {
          value: copy(descriptor.value, depth + 1),
          enumerable: true,
          configurable: true,
          writable: true,
        })
      }
      return result
    } finally {
      active.delete(item)
    }
  }
  try { return copy(value, 0) } catch {
    throw new DiscordTransportError(
      "Discord resource read returned unavailable own-data evidence",
      "discord-client-error",
    )
  }
}

function capturedGuildResourceReadOptions(options: RequestOptions): RequestOptions {
  try { return capturedChannelCreationOptions(options) } catch {
    throw new RangeError("Discord resource read options require an exact AbortSignal")
  }
}

function assertGuildResourceReadNotAborted(options: RequestOptions): void {
  if (options.signal && NATIVE_CREATION_SIGNAL_ABORTED.call(options.signal)) {
    throw new DiscordTransportError("Discord resource read was cancelled", "cancelled")
  }
}

function snapshotPositionedChannelInput(
  value: unknown,
): CreateGuildChannelInput {
  const active = new Set<object>()
  let nodes = 0
  function copy(item: unknown, depth: number): unknown {
    if (
      ++nodes > POSITIONED_CHANNEL_SNAPSHOT_LIMITS.nodes ||
      depth > POSITIONED_CHANNEL_SNAPSHOT_LIMITS.depth
    ) {
      throw new RangeError()
    }
    if (
      item === null ||
      typeof item === "string" ||
      typeof item === "boolean" ||
      (typeof item === "number" && Number.isFinite(item))
    )
      return item
    if (
      !item ||
      typeof item !== "object" ||
      utilTypes.isProxy(item) ||
      active.has(item)
    )
      throw new RangeError()
    const array = Array.isArray(item)
    const prototype = Object.getPrototypeOf(item)
    if (
      array
        ? prototype !== Array.prototype
        : prototype !== Object.prototype && prototype !== null
    )
      throw new RangeError()
    const keys = Reflect.ownKeys(item)
    if (
      keys.some(
        (key) =>
          typeof key !== "string" || key === "toJSON" || key === "__proto__",
      )
    )
      throw new RangeError()
    for (const key in item)
      if (!Object.hasOwn(item, key)) throw new RangeError()
    active.add(item)
    try {
      if (array) {
        const length = Object.getOwnPropertyDescriptor(item, "length")
          ?.value as unknown
        if (
          typeof length !== "number" ||
          !Number.isSafeInteger(length) ||
          length < 0 ||
          length > DISCORD_LIMITS.channelPermissionOverwrites ||
          keys.length !== length + 1
        )
          throw new RangeError()
        const result: unknown[] = []
        for (let index = 0; index < length; index++) {
          const descriptor = Object.getOwnPropertyDescriptor(
            item,
            String(index),
          )
          if (!descriptor || !("value" in descriptor) || !descriptor.enumerable)
            throw new RangeError()
          result.push(copy(descriptor.value, depth + 1))
        }
        return result
      }
      if (keys.length > POSITIONED_CHANNEL_SNAPSHOT_LIMITS.objectKeys)
        throw new RangeError()
      const result: Record<string, unknown> = Object.create(null) as Record<
        string,
        unknown
      >
      for (const key of keys as string[]) {
        const descriptor = Object.getOwnPropertyDescriptor(item, key)
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable)
          throw new RangeError()
        result[key] = copy(descriptor.value, depth + 1)
      }
      return result
    } finally {
      active.delete(item)
    }
  }
  try {
    return copy(value, 0) as CreateGuildChannelInput
  } catch {
    throw new RangeError(
      "Discord positioned channel input must contain closed own data",
    )
  }
}

const NATIVE_CREATION_SIGNAL_PROTOTYPE = AbortSignal.prototype
const NATIVE_CREATION_SIGNAL_ABORTED = Object.getOwnPropertyDescriptor(
  NATIVE_CREATION_SIGNAL_PROTOTYPE, "aborted",
)!.get!
const NATIVE_ABORT_SIGNAL = AbortSignal.abort.bind(AbortSignal)

function capturedChannelCreationOptions(value: RequestOptions): RequestOptions {
  try {
    if (
      !value ||
      typeof value !== "object" ||
      utilTypes.isProxy(value) ||
      Array.isArray(value)
    )
      throw new RangeError()
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null)
      throw new RangeError()
    const keys = Reflect.ownKeys(value)
    if (keys.some((key) => key !== "signal")) throw new RangeError()
    if (!Object.hasOwn(value, "signal")) return {}
    const descriptor = Object.getOwnPropertyDescriptor(value, "signal")
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
      throw new RangeError()
    }
    const signal: unknown = descriptor.value
    if (
      !signal ||
      typeof signal !== "object" ||
      utilTypes.isProxy(signal) ||
      Object.getPrototypeOf(signal) !== NATIVE_CREATION_SIGNAL_PROTOTYPE
    )
      throw new RangeError()
    for (const key of Reflect.ownKeys(signal)) {
      const own = Object.getOwnPropertyDescriptor(signal, key)
      if (typeof key !== "symbol" || !own || !("value" in own)
        || utilTypes.isProxy(own.value)) throw new RangeError()
    }
    if (NATIVE_CREATION_SIGNAL_ABORTED.call(signal)) return { signal: NATIVE_ABORT_SIGNAL() }
    return captureNativeRequestOptions({ signal: signal as AbortSignal })
  } catch {
    throw new RangeError(
      "Discord channel creation options require an exact AbortSignal",
    )
  }
}

function assertPositionedChannelIds(input: CreateGuildChannelInput): void {
  if (input.parentId !== undefined) {
    assertCanonicalPositiveSnowflake(
      input.parentId,
      "Discord channel parent ID",
    )
  }
  for (const tag of input.availableTags ?? []) {
    if (tag.emojiId !== null) {
      assertCanonicalPositiveSnowflake(
        tag.emojiId,
        "Discord channel tag emoji ID",
      )
    }
  }
  if (
    input.defaultReactionEmoji?.emojiId !== undefined &&
    input.defaultReactionEmoji.emojiId !== null
  ) {
    assertCanonicalPositiveSnowflake(
      input.defaultReactionEmoji.emojiId,
      "Discord channel default reaction emoji ID",
    )
  }
  for (const overwrite of input.permissionOverwrites ?? []) {
    assertCanonicalPositiveSnowflake(
      overwrite.id,
      "Discord overwrite target ID",
    )
  }
}

const INITIAL_OVERWRITE_CHANNEL_PERMISSION_BITS = DISCORD_CHANNEL_PERMISSION_NAMES.reduce(
  (mask, name) => mask | DISCORD_PERMISSIONS[name], 0n,
)
const INITIAL_OVERWRITE_MASK_DIGITS = INITIAL_OVERWRITE_CHANNEL_PERMISSION_BITS.toString().length
const INITIAL_OVERWRITE_SCALAR_FIELDS = Object.freeze({
  bitrate: "bitrate",
  defaultAutoArchiveDuration: "default_auto_archive_duration",
  defaultForumLayout: "default_forum_layout",
  defaultSortOrder: "default_sort_order",
  defaultTagSetting: "default_tag_setting",
  defaultThreadRateLimitPerUser: "default_thread_rate_limit_per_user",
  flags: "flags",
  name: "name",
  nsfw: "nsfw",
  parentId: "parent_id",
  position: "position",
  rateLimitPerUser: "rate_limit_per_user",
  rtcRegion: "rtc_region",
  topic: "topic",
  type: "type",
  userLimit: "user_limit",
  videoQualityMode: "video_quality_mode",
})

function capturedInitialOverwriteInput(value: CreateGuildChannelWithInitialOverwritesInput): CreateGuildChannelWithInitialOverwritesInput {
  try {
    const input = snapshotPositionedChannelInput(value)
    if (!Object.hasOwn(input, "permissionOverwrites") || !Array.isArray(input.permissionOverwrites)
      || input.permissionOverwrites.length > INITIAL_CHANNEL_OVERWRITE_LIMITS.rows) throw new RangeError()
    const ids = new Set<string>()
    for (const row of input.permissionOverwrites) {
      if (!row || typeof row !== "object" || Array.isArray(row)
        || Object.keys(row).length !== CREATE_GUILD_CHANNEL_OVERWRITE_KEYS.length
        || CREATE_GUILD_CHANNEL_OVERWRITE_KEYS.some(key => !Object.hasOwn(row, key))) throw new RangeError()
      assertCanonicalPositiveSnowflake(row.id, "Discord initial overwrite target ID")
      if (ids.has(row.id) || row.type !== 0 && row.type !== 1) throw new RangeError()
      ids.add(row.id)
      for (const value of [row.allow, row.deny]) {
        if (typeof value !== "string" || value.length > INITIAL_OVERWRITE_MASK_DIGITS
          || !/^(0|[1-9][0-9]*)$/u.test(value)) throw new RangeError()
      }
      const allow = BigInt(row.allow)
      const deny = BigInt(row.deny)
      if ((allow & deny) !== 0n || ((allow | deny) & ~INITIAL_OVERWRITE_CHANNEL_PERMISSION_BITS) !== 0n) {
        throw new RangeError()
      }
    }
    assertCreateGuildChannelInput(input)
    assertPositionedChannelIds(input)
    return input as CreateGuildChannelWithInitialOverwritesInput
  } catch {
    throw new RangeError("Discord initial overwrites require exact closed channel creation data")
  }
}

function initialOverwriteChannelBody(input: CreateGuildChannelWithInitialOverwritesInput): Record<string, unknown> {
  const body: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const [field, wire] of Object.entries(INITIAL_OVERWRITE_SCALAR_FIELDS)) {
    const value = input[field as keyof CreateGuildChannelInput]
    if (value !== undefined) body[wire] = value
  }
  if (input.availableTags !== undefined) {
    body.available_tags = input.availableTags.map(tag => ({
      emoji_id: tag.emojiId, emoji_name: tag.emojiName, moderated: tag.moderated, name: tag.name,
    }))
  }
  if (input.defaultReactionEmoji !== undefined) {
    body.default_reaction_emoji = input.defaultReactionEmoji === null ? null : {
      emoji_id: input.defaultReactionEmoji.emojiId, emoji_name: input.defaultReactionEmoji.emojiName,
    }
  }
  body.permission_overwrites = input.permissionOverwrites.map(row => ({
    allow: row.allow, deny: row.deny, id: row.id, type: row.type,
  }))
  return body
}

function initialOverwriteKnownId(value: unknown): string | null {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) return null
  const id = Object.getOwnPropertyDescriptor(value, "id")
  if (!id || !("value" in id) || typeof id.value !== "string") return null
  try {
    assertCanonicalPositiveSnowflake(id.value, "Discord initial overwrite channel ID")
    return id.value
  } catch { return null }
}

function assertInitialOverwriteNotAborted(options: RequestOptions): void {
  if (options.signal && NATIVE_CREATION_SIGNAL_ABORTED.call(options.signal)) {
    throw new DiscordTransportError("Discord initial overwrite creation was cancelled", "cancelled")
  }
}

function assertCreateGuildChannelInput(input: CreateGuildChannelInput): void {
  if (
    !input
    || typeof input !== "object"
    || Array.isArray(input)
    || !hasOnlyKeys(
      input as unknown as Record<string, unknown>,
      CREATE_GUILD_CHANNEL_INPUT_KEYS,
    )
  ) {
    throw new RangeError("Discord channel creation input must be an object")
  }
  if (Object.hasOwn(input, "position")
    && (!Number.isInteger(input.position) || (input.position as number) < 0
      || (input.position as number) > DISCORD_LIMITS.channelPosition)) {
    throw new RangeError("Discord initial channel position is invalid")
  }
  if (!CREATE_CHANNEL_TYPES.has(input.type)) {
    throw new RangeError("Discord channel creation type is not supported")
  }
  if (
    typeof input.name !== "string"
    || input.name.length < 1
    || input.name.length > DISCORD_LIMITS.channelNameCharacters
    || input.name.trim() !== input.name
    || CHANNEL_NAME_CONTROL_PATTERN.test(input.name)
  ) {
    throw new RangeError(
      `Discord channel name must contain 1-${DISCORD_LIMITS.channelNameCharacters} characters without surrounding whitespace or controls`,
    )
  }
  assertValidUnicode(input.name, "Discord channel name")
  if (input.parentId !== undefined) {
    assertPositiveSnowflake(input.parentId, "Discord channel parent ID")
  }
  if (input.topic !== undefined && input.topic !== null) {
    if (
      typeof input.topic !== "string"
      || input.topic.length > DISCORD_LIMITS.channelTopicCharacters
      || CHANNEL_TOPIC_CONTROL_PATTERN.test(input.topic)
    ) {
      throw new RangeError(
        `Discord channel topic must contain at most ${DISCORD_LIMITS.channelTopicCharacters} characters without unsupported controls`,
      )
    }
    assertValidUnicode(input.topic, "Discord channel topic")
  }
  if (input.nsfw !== undefined && typeof input.nsfw !== "boolean") {
    throw new RangeError("Discord channel NSFW setting must be a boolean")
  }
  assertIntegerRange(
    input.rateLimitPerUser,
    0,
    DISCORD_LIMITS.channelRateLimitSeconds,
    "Discord channel slowmode seconds",
  )
  assertIntegerRange(
    input.defaultThreadRateLimitPerUser,
    0,
    DISCORD_LIMITS.channelRateLimitSeconds,
    "Discord default thread slowmode seconds",
  )
  assertIntegerRange(
    input.bitrate,
    DISCORD_LIMITS.channelBitrateMinimum,
    DISCORD_LIMITS.voiceChannelBitrateMaximum,
    "Discord channel bitrate",
  )
  assertIntegerRange(
    input.userLimit,
    0,
    DISCORD_LIMITS.stageChannelUserLimit,
    "Discord channel user limit",
  )
  if (
    input.defaultAutoArchiveDuration !== undefined
    && !(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[])
      .includes(input.defaultAutoArchiveDuration)
  ) {
    throw new RangeError("Discord channel default auto-archive duration is not supported")
  }
  if (input.videoQualityMode !== undefined && !(
    [
      DISCORD_VIDEO_QUALITY_MODES.auto,
      DISCORD_VIDEO_QUALITY_MODES.full,
    ] as readonly number[]
  ).includes(input.videoQualityMode)) {
    throw new RangeError("Discord channel video quality mode is not supported")
  }
  if (
    input.rtcRegion !== undefined
    && input.rtcRegion !== null
    && (
      typeof input.rtcRegion !== "string"
      || input.rtcRegion.length < 1
      || input.rtcRegion.length > DISCORD_LIMITS.voiceRegionIdCharacters
      || CHANNEL_NAME_CONTROL_PATTERN.test(input.rtcRegion)
    )
  ) {
    throw new RangeError("Discord channel voice region is invalid")
  }
  if (typeof input.rtcRegion === "string") {
    assertValidUnicode(input.rtcRegion, "Discord channel voice region")
  }
  if (Object.hasOwn(input, "defaultTagSetting")
    && !Object.values(DISCORD_FORUM_TAG_FILTERS).includes(input.defaultTagSetting as DiscordForumTagFilter)) {
    throw new RangeError("Discord initial forum tag search default is unsupported")
  }
  if (
    input.defaultSortOrder !== undefined
    && input.defaultSortOrder !== null
    && !(
      [
        DISCORD_FORUM_SORT_ORDERS.latestActivity,
        DISCORD_FORUM_SORT_ORDERS.creationDate,
      ] as readonly number[]
    ).includes(input.defaultSortOrder)
  ) {
    throw new RangeError("Discord channel default sort order is not supported")
  }
  if (
    input.defaultForumLayout !== undefined
    && !(
      [
        DISCORD_FORUM_LAYOUTS.notSet,
        DISCORD_FORUM_LAYOUTS.list,
        DISCORD_FORUM_LAYOUTS.gallery,
      ] as readonly number[]
    ).includes(input.defaultForumLayout)
  ) {
    throw new RangeError("Discord channel default forum layout is not supported")
  }
  if (input.defaultReactionEmoji !== undefined && input.defaultReactionEmoji !== null) {
    const reaction = input.defaultReactionEmoji
    if (
      !reaction
      || typeof reaction !== "object"
      || Array.isArray(reaction)
      || !hasOnlyKeys(
        reaction as unknown as Record<string, unknown>,
        CREATE_GUILD_CHANNEL_REACTION_KEYS,
      )
    ) {
      throw new RangeError("Discord channel default reaction is invalid")
    }
    if (
      !(reaction.emojiId === null || typeof reaction.emojiId === "string")
      || !(reaction.emojiName === null || typeof reaction.emojiName === "string")
      || (reaction.emojiId === null) === (reaction.emojiName === null)
    ) {
      throw new RangeError("Discord channel default reaction requires exactly one emoji")
    }
    if (typeof reaction.emojiId === "string") {
      assertPositiveSnowflake(reaction.emojiId, "Discord channel default reaction emoji ID")
    }
    assertForumTagEmojiName(
      reaction.emojiName,
      "Discord channel default reaction Unicode emoji",
    )
  }
  if (input.availableTags !== undefined) {
    assertCreateGuildChannelTags(input.availableTags)
  }
  if (input.permissionOverwrites !== undefined) {
    if (
      !Array.isArray(input.permissionOverwrites)
      || input.permissionOverwrites.length > DISCORD_LIMITS.channelPermissionOverwrites
    ) {
      throw new RangeError("Discord channel permission overwrites must be a bounded array")
    }
    const targetIds = new Set<string>()
    for (const overwrite of input.permissionOverwrites) {
      if (!overwrite || typeof overwrite !== "object" || Array.isArray(overwrite)) {
        throw new RangeError("Discord channel permission overwrite is invalid")
      }
      if (!hasOnlyKeys(
        overwrite as unknown as Record<string, unknown>,
        CREATE_GUILD_CHANNEL_OVERWRITE_KEYS,
      )) throw new RangeError("Discord channel permission overwrite is invalid")
      assertPositiveSnowflake(overwrite.id, "Discord channel permission overwrite target ID")
      if (overwrite.type !== 0 && overwrite.type !== 1) {
        throw new RangeError("Discord channel permission overwrite type is invalid")
      }
      if (targetIds.has(overwrite.id)) {
        throw new RangeError("Discord channel permission overwrite targets must be unique")
      }
      targetIds.add(overwrite.id)
      if (
        typeof overwrite.allow !== "string"
        || typeof overwrite.deny !== "string"
        || !/^(0|[1-9][0-9]*)$/u.test(overwrite.allow)
        || !/^(0|[1-9][0-9]*)$/u.test(overwrite.deny)
        || (BigInt(overwrite.allow) & BigInt(overwrite.deny)) !== 0n
      ) {
        throw new RangeError("Discord channel permission overwrite bitfields are invalid")
      }
    }
  }
  if (
    input.flags !== undefined
    && (
      !Number.isSafeInteger(input.flags)
      || input.flags < 0
      || (BigInt(input.flags) & ~BigInt(
        CREATE_CHANNEL_FLAG_MASKS.get(input.type) ?? 0,
      )) !== 0n
    )
  ) {
    throw new RangeError("Discord channel creation flags are not supported for this type")
  }
  if (
    input.flags !== undefined
    && (input.flags & DISCORD_CHANNEL_FLAGS.isSpoilerChannel) !== 0
    && input.nsfw === true
  ) {
    throw new RangeError("Discord spoiler-channel flag requires NSFW to be false")
  }
  createField(input.topic, CREATE_CHANNEL_TOPIC_TYPES, input.type, "topic")
  createField(input.bitrate, CREATE_CHANNEL_VOICE_TYPES, input.type, "bitrate")
  createField(input.userLimit, CREATE_CHANNEL_VOICE_TYPES, input.type, "userLimit")
  createField(input.rtcRegion, CREATE_CHANNEL_VOICE_TYPES, input.type, "rtcRegion")
  createField(input.videoQualityMode, CREATE_CHANNEL_VOICE_TYPES, input.type, "videoQualityMode")
  createField(input.rateLimitPerUser, CREATE_CHANNEL_SLOWMODE_TYPES, input.type, "rateLimitPerUser")
  createField(input.nsfw, CREATE_CHANNEL_NSFW_TYPES, input.type, "nsfw")
  createField(
    input.defaultAutoArchiveDuration,
    CREATE_CHANNEL_THREAD_TYPES,
    input.type,
    "defaultAutoArchiveDuration",
  )
  createField(
    input.defaultThreadRateLimitPerUser,
    CREATE_CHANNEL_THREAD_TYPES,
    input.type,
    "defaultThreadRateLimitPerUser",
  )
  createField(input.availableTags, CREATE_CHANNEL_TAG_TYPES, input.type, "availableTags")
  createField(
    input.defaultReactionEmoji,
    CREATE_CHANNEL_TAG_TYPES,
    input.type,
    "defaultReactionEmoji",
  )
  createField(input.defaultSortOrder, CREATE_CHANNEL_TAG_TYPES, input.type, "defaultSortOrder")
  createField(input.defaultTagSetting, CREATE_CHANNEL_TAG_TYPES, input.type, "defaultTagSetting")
  createField(
    input.defaultForumLayout,
    CREATE_CHANNEL_FORUM_TYPES,
    input.type,
    "defaultForumLayout",
  )
  if (
    input.type === DISCORD_CHANNEL_TYPES.voice
    && input.userLimit !== undefined
    && input.userLimit > DISCORD_LIMITS.voiceChannelUserLimit
  ) {
    throw new RangeError("Discord voice channel user limit is too large")
  }
  if (
    input.type === DISCORD_CHANNEL_TYPES.stageVoice
    && input.bitrate !== undefined
    && input.bitrate > DISCORD_LIMITS.stageChannelBitrateMaximum
  ) {
    throw new RangeError("Discord Stage channel bitrate is too large")
  }
  if (input.type === DISCORD_CHANNEL_TYPES.category && input.parentId !== undefined) {
    throw new RangeError("Discord category creation does not accept a parent")
  }
}

function assertCreateForumPostInput(input: CreateForumPostInput): void {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord forum-post input must be an object")
  }
  if (Object.keys(input).some((key) => !CREATE_FORUM_POST_INPUT_KEYS.has(key))) throw new RangeError("Discord forum-post input contains unsupported fields")
  if (input.files !== undefined && !Object.hasOwn(input, "files")
    || input.content !== undefined && !Object.hasOwn(input, "content")) throw new RangeError("Discord forum-post starter fields must be explicit own properties")
  if (
    typeof input.name !== "string"
    || input.name.length < 1
    || input.name.length > DISCORD_LIMITS.channelNameCharacters
    || input.name.trim() !== input.name
    || CHANNEL_NAME_CONTROL_PATTERN.test(input.name)
  ) {
    throw new RangeError(
      `Discord forum-post name must contain 1-${DISCORD_LIMITS.channelNameCharacters} characters without surrounding whitespace or controls`,
    )
  }
  assertValidUnicode(input.name, "Discord forum-post name")
  if (Object.hasOwn(input, "content") || !Object.hasOwn(input, "files")) {
    assertMessageContent(input.content as string)
    if (CHANNEL_TOPIC_CONTROL_PATTERN.test(input.content!)) throw new RangeError("Discord forum-post content contains unsupported control characters")
    assertValidUnicode(input.content!, "Discord forum-post content")
  }
  if (Object.hasOwn(input, "files")) {
    if (!Array.isArray(input.files) || input.files.length < 1 || input.files.length > DISCORD_LIMITS.forumPostFiles) {
      throw new RangeError("Discord forum-post files exceed the bounded file count")
    }
    let totalBytes = 0
    const filenames = new Set<string>()
    for (const file of Array.from(input.files)) {
      if (!file || typeof file !== "object" || Array.isArray(file)
        || Object.keys(file).some((key) => !FORUM_POST_FILE_KEYS.has(key) || (file as Record<string, unknown>)[key] === undefined)
        || !(file.bytes instanceof Uint8Array) || file.bytes.byteLength < 1
        || file.bytes.byteLength > DISCORD_LIMITS.attachmentBytes) throw new RangeError("Discord forum-post file evidence is invalid")
      totalBytes += file.bytes.byteLength
      if (totalBytes > DISCORD_LIMITS.attachmentBytes) throw new RangeError("Discord forum-post files exceed the aggregate byte bound")
      assertAttachmentFilename(file.filename)
      const filenameKey = file.filename.normalize("NFKC").toLocaleLowerCase("en-US")
      if (filenames.has(filenameKey)) throw new RangeError("Discord forum-post upload filenames must be unique")
      filenames.add(filenameKey)
      if (file.description !== undefined) {
        if (typeof file.description !== "string" || !file.description.trim()
          || file.description.length > DISCORD_LIMITS.attachmentDescriptionCharacters || CHANNEL_TOPIC_CONTROL_PATTERN.test(file.description)) {
          throw new RangeError("Discord forum-post file description is invalid")
        }
        assertValidUnicode(file.description, "Discord forum-post file description")
      }
    }
  }
  if (
    input.autoArchiveDuration !== undefined
    && !(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[])
      .includes(input.autoArchiveDuration)
  ) {
    throw new RangeError("Discord forum-post auto-archive duration is not supported")
  }
  assertIntegerRange(
    input.rateLimitPerUser,
    0,
    DISCORD_LIMITS.channelRateLimitSeconds,
    "Discord forum-post slowmode seconds",
  )
  if (input.appliedTagIds !== undefined) {
    if (
      !Array.isArray(input.appliedTagIds)
      || input.appliedTagIds.length < 1
      || input.appliedTagIds.length > DISCORD_LIMITS.forumAppliedTags
      || new Set(input.appliedTagIds).size !== input.appliedTagIds.length
      || input.appliedTagIds.some((value) => (
        typeof value !== "string" || !DISCORD_SNOWFLAKE_PATTERN.test(value)
      ))
    ) {
      throw new RangeError(
        `Discord forum-post tag IDs must contain 1-${DISCORD_LIMITS.forumAppliedTags} unique snowflakes`,
      )
    }
  }
  assertAllowedMentions(input.allowedMentions)
}

function assertCreateThreadFromMessageInput(
  input: CreateThreadFromMessageInput,
): void {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord anchored thread input must be an object")
  }
  if (
    typeof input.name !== "string"
    || input.name.length < 1
    || input.name.length > DISCORD_LIMITS.channelNameCharacters
    || input.name.trim() !== input.name
    || CHANNEL_NAME_CONTROL_PATTERN.test(input.name)
  ) {
    throw new RangeError(
      `Discord thread name must contain 1-${DISCORD_LIMITS.channelNameCharacters} characters without surrounding whitespace or controls`,
    )
  }
  assertValidUnicode(input.name, "Discord thread name")
  if (
    !(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS as readonly number[])
      .includes(input.autoArchiveDuration)
  ) {
    throw new RangeError("Discord thread auto-archive duration is not supported")
  }
  assertIntegerRange(
    input.rateLimitPerUser,
    0,
    DISCORD_LIMITS.channelRateLimitSeconds,
    "Discord thread slowmode seconds",
  )
}

function assertCreateThreadWithoutMessageInput(
  input: CreateThreadWithoutMessageInput,
): void {
  assertCreateThreadFromMessageInput(input)
  if (
    input.type !== DISCORD_CHANNEL_TYPES.publicThread
    && input.type !== DISCORD_CHANNEL_TYPES.privateThread
    && input.type !== DISCORD_CHANNEL_TYPES.announcementThread
  ) {
    throw new RangeError("Discord standalone thread type is not supported")
  }
  if (input.type !== DISCORD_CHANNEL_TYPES.privateThread) {
    if (input.invitable !== undefined) {
      throw new RangeError("Discord public thread creation does not accept invitable")
    }
    return
  }
  if (typeof input.invitable !== "boolean") {
    throw new RangeError("Discord private thread creation requires explicit invitable state")
  }
}

function assertCreateGuildRoleInput(input: CreateGuildRoleInput): void {
  if (
    typeof input.name !== "string"
    || input.name.length < 1
    || input.name.length > DISCORD_LIMITS.roleNameCharacters
    || input.name.trim() !== input.name
    || ROLE_NAME_CONTROL_PATTERN.test(input.name)
  ) {
    throw new RangeError(
      `Discord role name must contain 1-${DISCORD_LIMITS.roleNameCharacters} characters without surrounding whitespace or controls`,
    )
  }
  assertValidUnicode(input.name, "Discord role name")
  if (
    typeof input.permissions !== "string"
    || !/^(0|[1-9][0-9]*)$/.test(input.permissions)
  ) {
    throw new RangeError("Discord role permissions must be a canonical decimal bitfield")
  }
  if (typeof input.primaryColor !== "number") {
    throw new RangeError("Discord role primary color must be a number")
  }
  assertIntegerRange(
    input.primaryColor,
    0,
    DISCORD_LIMITS.roleColor,
    "Discord role primary color",
  )
  if (typeof input.hoist !== "boolean") {
    throw new RangeError("Discord role hoist setting must be a boolean")
  }
  if (typeof input.mentionable !== "boolean") {
    throw new RangeError("Discord role mentionable setting must be a boolean")
  }
}

const MODIFY_GUILD_ROLE_KEYS: ReadonlySet<string> = new Set([
  "colors",
  "hoist",
  "mentionable",
  "name",
  "permissions",
  "roleIcon",
])
const MODIFY_GUILD_ROLE_COLOR_KEYS: ReadonlySet<string> = new Set([
  "primaryColor",
  "secondaryColor",
  "tertiaryColor",
])

function roleConfigurationEvidenceError(options?: ErrorOptions): RoleConfigurationEvidenceError {
  return new RoleConfigurationEvidenceError(
    "Discord returned invalid role-configuration evidence",
    options,
  )
}

function projectGuildRoleMemberCounts(value: unknown): DiscordGuildRoleMemberCounts {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw roleConfigurationEvidenceError()
  }
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length > DISCORD_LIMITS.guildRoles - 1) {
    throw roleConfigurationEvidenceError()
  }
  const validated = entries.map(([roleId, count]) => {
    try {
      assertPositiveSnowflake(roleId, "Discord role member-count role ID")
    } catch (error) {
      throw roleConfigurationEvidenceError({ cause: error })
    }
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      throw roleConfigurationEvidenceError()
    }
    return [roleId, count] as const
  })
  const projected: Record<string, number> = {}
  for (const [roleId, count] of validated.sort(([left], [right]) => {
    const leftId = BigInt(left)
    const rightId = BigInt(right)
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
  })) {
    projected[roleId] = count
  }
  return projected
}

function modifyGuildRoleBody(input: ModifyGuildRoleInput): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord role configuration input must be an exact object")
  }
  const record = input as Record<string, unknown>
  const keys = Object.keys(record)
  if (
    keys.length < 1
    || keys.some((key) => !MODIFY_GUILD_ROLE_KEYS.has(key))
    || keys.some((key) => record[key] === undefined)
  ) {
    throw new RangeError("Discord role configuration input requires supported explicit fields")
  }
  if (input.name !== undefined) {
    if (
      typeof input.name !== "string"
      || input.name.length < 1
      || input.name.length > DISCORD_LIMITS.roleNameCharacters
      || input.name.trim() !== input.name
      || ROLE_NAME_CONTROL_PATTERN.test(input.name)
    ) {
      throw new RangeError(
        `Discord role name must contain 1-${DISCORD_LIMITS.roleNameCharacters} characters without surrounding whitespace or controls`,
      )
    }
    assertValidUnicode(input.name, "Discord role name")
  }
  if (input.colors !== undefined) {
    if (
      !input.colors
      || typeof input.colors !== "object"
      || Array.isArray(input.colors)
      || Object.keys(input.colors).length !== MODIFY_GUILD_ROLE_COLOR_KEYS.size
      || Object.keys(input.colors).some((key) => !MODIFY_GUILD_ROLE_COLOR_KEYS.has(key))
    ) {
      throw new RangeError("Discord role colors must be a complete exact object")
    }
    assertIntegerRange(
      input.colors.primaryColor,
      0,
      DISCORD_LIMITS.roleColor,
      "Discord role primary color",
    )
    for (const [name, color] of [
      ["secondary", input.colors.secondaryColor],
      ["tertiary", input.colors.tertiaryColor],
    ] as const) {
      if (color !== null) {
        assertIntegerRange(
          color,
          0,
          DISCORD_LIMITS.roleColor,
          `Discord role ${name} color`,
        )
      }
    }
  }
  if (input.hoist !== undefined && typeof input.hoist !== "boolean") {
    throw new RangeError("Discord role hoist setting must be a boolean")
  }
  if (input.mentionable !== undefined && typeof input.mentionable !== "boolean") {
    throw new RangeError("Discord role mentionable setting must be a boolean")
  }
  if (
    input.permissions !== undefined
    && (typeof input.permissions !== "string" || !/^(0|[1-9][0-9]*)$/.test(input.permissions))
  ) {
    throw new RangeError("Discord role permissions must be a canonical decimal bitfield")
  }
  let roleIcon: { icon: string | null; unicode_emoji: string | null } | undefined
  if (input.roleIcon !== undefined) {
    if (
      !input.roleIcon
      || typeof input.roleIcon !== "object"
      || Array.isArray(input.roleIcon)
      || !["clear", "image", "unicode"].includes(input.roleIcon.kind)
    ) {
      throw new RangeError("Discord role icon input must be one exact tagged intent")
    }
    if (input.roleIcon.kind === "clear") {
      if (Object.keys(input.roleIcon).length !== 1) {
        throw new RangeError("Discord role icon clear input must be exact")
      }
      roleIcon = { icon: null, unicode_emoji: null }
    } else if (input.roleIcon.kind === "unicode") {
      if (Object.keys(input.roleIcon).sort().join("\0") !== "kind\0value") {
        throw new RangeError("Discord role icon Unicode input must be exact")
      }
      assertRoleIconUnicodeEmoji(input.roleIcon.value)
      roleIcon = { icon: null, unicode_emoji: input.roleIcon.value }
    } else {
      if (
        Object.keys(input.roleIcon).sort().join("\0") !== "bytes\0format\0kind"
        || !(input.roleIcon.bytes instanceof Uint8Array)
        || !["jpeg", "png"].includes(input.roleIcon.format)
      ) {
        throw new RangeError("Discord role icon image input must be exact")
      }
      const details = inspectRoleIconBytes(input.roleIcon.bytes)
      if (details.format !== input.roleIcon.format) {
        throw new RangeError("Discord role icon image format does not match its bytes")
      }
      roleIcon = {
        icon: `data:${details.mediaType};base64,${Buffer.from(input.roleIcon.bytes).toString("base64")}`,
        unicode_emoji: null,
      }
    }
  }
  return {
    ...(input.colors !== undefined
      ? {
          colors: {
            primary_color: input.colors.primaryColor,
            secondary_color: input.colors.secondaryColor,
            tertiary_color: input.colors.tertiaryColor,
          },
        }
      : {}),
    ...(input.hoist !== undefined ? { hoist: input.hoist } : {}),
    ...(input.mentionable !== undefined ? { mentionable: input.mentionable } : {}),
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.permissions !== undefined ? { permissions: input.permissions } : {}),
    ...roleIcon,
  }
}

function modifyGuildRolePositionsBody(
  positions: readonly ModifyGuildRolePositionInput[],
): Array<{ id: string; position: number }> {
  if (
    !Array.isArray(positions)
    || positions.length < 1
    || positions.length > DISCORD_LIMITS.guildRoles
  ) {
    throw new RangeError(
      `Discord role-position input must contain 1-${DISCORD_LIMITS.guildRoles} entries`,
    )
  }
  const ids = new Set<string>()
  return positions.map((position) => {
    if (
      !position
      || typeof position !== "object"
      || Array.isArray(position)
      || Object.keys(position).sort().join("\0") !== "id\0position"
      || typeof position.id !== "string"
      || !DISCORD_SNOWFLAKE_PATTERN.test(position.id)
      || BigInt(position.id) < 1n
      || BigInt(position.id) > DISCORD_SNOWFLAKE_MAX
      || ids.has(position.id)
      || !Number.isSafeInteger(position.position)
      || position.position < 0
      || position.position >= DISCORD_LIMITS.guildRoles
    ) {
      throw new RangeError("Discord role-position input contains an invalid entry")
    }
    ids.add(position.id)
    return {
      id: position.id,
      position: position.position,
    }
  })
}

function modifyGuildChannelPositionsBody(
  positions: readonly ModifyGuildChannelPositionInput[],
): Array<{
  id: string
  lock_permissions?: false
  parent_id?: string | null
  position: number
}> {
  if (
    !Array.isArray(positions)
    || positions.length < 1
    || positions.length > DISCORD_LIMITS.guildChannels
  ) {
    throw new RangeError(
      `Discord channel-position input must contain 1-${DISCORD_LIMITS.guildChannels} entries`,
    )
  }
  const ids = new Set<string>()
  let parentChangeCount = 0
  return positions.map((position) => {
    const keys = position && typeof position === "object" && !Array.isArray(position)
      ? Object.keys(position).sort().join("\0")
      : ""
    const changesParent = keys === "id\0lockPermissions\0parentId\0position"
    if (
      !position
      || typeof position !== "object"
      || Array.isArray(position)
      || (keys !== "id\0position" && !changesParent)
      || typeof position.id !== "string"
      || !DISCORD_SNOWFLAKE_PATTERN.test(position.id)
      || BigInt(position.id) < 1n
      || BigInt(position.id) > DISCORD_SNOWFLAKE_MAX
      || ids.has(position.id)
      || !Number.isSafeInteger(position.position)
      || position.position < 0
      || position.position >= DISCORD_LIMITS.guildChannels
    ) {
      throw new RangeError("Discord channel-position input contains an invalid entry")
    }
    if (changesParent) {
      const move = position as Extract<
        ModifyGuildChannelPositionInput,
        { lockPermissions: false }
      >
      if (
        move.lockPermissions !== false
        || !(move.parentId === null || (
          typeof move.parentId === "string"
          && DISCORD_SNOWFLAKE_PATTERN.test(move.parentId)
          && BigInt(move.parentId) >= 1n
          && BigInt(move.parentId) <= DISCORD_SNOWFLAKE_MAX
          && move.parentId !== move.id
        ))
        || parentChangeCount > 0
      ) {
        throw new RangeError("Discord channel-position input contains an invalid parent change")
      }
      parentChangeCount += 1
    }
    ids.add(position.id)
    return {
      id: position.id,
      ...(changesParent
        ? {
            lock_permissions: false as const,
            parent_id: (position as Extract<
              ModifyGuildChannelPositionInput,
              { lockPermissions: false }
            >).parentId,
          }
        : {}),
      position: position.position,
    }
  })
}

function assertGuildExpressionName(name: string, kind: "emoji" | "sticker"): void {
  const maximum = kind === "emoji"
    ? DISCORD_LIMITS.emojiNameCharacters
    : DISCORD_LIMITS.stickerNameCharacters
  const valid = typeof name === "string"
    && name.length >= 2
    && name.length <= maximum
    && name.trim() === name
    && !EXPRESSION_TEXT_CONTROL_PATTERN.test(name)
    && (kind !== "emoji" || /^[A-Za-z0-9_]+$/u.test(name))
  if (!valid) {
    throw new RangeError(
      kind === "emoji"
        ? `Discord emoji name must contain 2-${maximum} ASCII letters, digits, or underscores`
        : `Discord sticker name must contain 2-${maximum} trimmed characters without controls`,
    )
  }
  assertValidUnicode(name, `Discord ${kind} name`)
}

function assertGuildEmojiRoleIds(roleIds: readonly string[]): void {
  if (
    !Array.isArray(roleIds)
    || roleIds.length > DISCORD_LIMITS.guildRoles
    || new Set(roleIds).size !== roleIds.length
  ) {
    throw new RangeError("Discord emoji role IDs must be a bounded unique array")
  }
  for (const roleId of roleIds) {
    assertPositiveSnowflake(roleId, "Discord emoji role ID")
  }
}

function assertGuildExpressionBytes(
  bytes: Uint8Array,
  maximum: number,
  kind: "emoji" | "soundboard" | "sticker",
): void {
  if (
    !(bytes instanceof Uint8Array)
    || bytes.byteLength < 1
    || bytes.byteLength > maximum
  ) {
    throw new RangeError(
      `Discord ${kind} bytes must contain between 1 and ${maximum} bytes`,
    )
  }
}

function assertStickerDescription(description: string | null): void {
  if (description === null) return
  if (
    typeof description !== "string"
    || description.length === 1
    || description.length > DISCORD_LIMITS.stickerDescriptionCharacters
    || EXPRESSION_TEXT_CONTROL_PATTERN.test(description)
  ) {
    throw new RangeError(
      `Discord sticker description must be empty or contain 2-${DISCORD_LIMITS.stickerDescriptionCharacters} characters without controls`,
    )
  }
  assertValidUnicode(description, "Discord sticker description")
}

function assertStickerTags(tags: string): void {
  if (
    typeof tags !== "string"
    || tags.length < 1
    || tags.length > DISCORD_LIMITS.stickerTagCharacters
    || !tags.trim()
    || EXPRESSION_TEXT_CONTROL_PATTERN.test(tags)
  ) {
    throw new RangeError(
      `Discord sticker tags must contain 1-${DISCORD_LIMITS.stickerTagCharacters} characters without controls`,
    )
  }
  assertValidUnicode(tags, "Discord sticker tags")
}

function assertCreateGuildEmojiInput(input: CreateGuildEmojiInput): void {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord emoji creation input must be an object")
  }
  assertGuildExpressionName(input.name, "emoji")
  assertGuildExpressionBytes(input.bytes, DISCORD_LIMITS.emojiBytes, "emoji")
  if (!Object.hasOwn(EMOJI_FORMAT_MEDIA_TYPES, input.format)) {
    throw new RangeError("Discord emoji format is unsupported")
  }
  assertGuildEmojiRoleIds(input.roleIds)
}

function assertCreateApplicationEmojiInput(input: CreateApplicationEmojiInput): void {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord application emoji creation input must be an object")
  }
  assertGuildExpressionName(input.name, "emoji")
  assertGuildExpressionBytes(
    input.bytes,
    DISCORD_LIMITS.emojiBytes,
    "emoji",
  )
  if (!Object.hasOwn(EMOJI_FORMAT_MEDIA_TYPES, input.format)) {
    throw new RangeError("Discord application emoji format is unsupported")
  }
}

function assertModifyApplicationEmojiInput(input: ModifyApplicationEmojiInput): void {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord application emoji update input must be an object")
  }
  assertGuildExpressionName(input.name, "emoji")
}

function assertModifyGuildEmojiInput(input: ModifyGuildEmojiInput): void {
  if (
    !input
    || typeof input !== "object"
    || Array.isArray(input)
    || (input.name === undefined && input.roleIds === undefined)
  ) {
    throw new RangeError("Discord emoji update must contain a name or role IDs")
  }
  if (input.name !== undefined) assertGuildExpressionName(input.name, "emoji")
  if (input.roleIds !== undefined) assertGuildEmojiRoleIds(input.roleIds)
}

function assertCreateGuildStickerInput(input: CreateGuildStickerInput): void {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord sticker creation input must be an object")
  }
  assertGuildExpressionName(input.name, "sticker")
  if (typeof input.description !== "string") {
    throw new RangeError("Discord sticker creation description must be a string")
  }
  assertStickerDescription(input.description)
  assertStickerTags(input.tags)
  assertGuildExpressionBytes(input.bytes, DISCORD_LIMITS.stickerBytes, "sticker")
  if (!Object.hasOwn(STICKER_FORMAT_UPLOADS, input.format)) {
    throw new RangeError("Discord sticker format is unsupported")
  }
}

function assertModifyGuildStickerInput(input: ModifyGuildStickerInput): void {
  if (
    !input
    || typeof input !== "object"
    || Array.isArray(input)
    || (
      input.name === undefined
      && input.description === undefined
      && input.tags === undefined
    )
  ) {
    throw new RangeError("Discord sticker update must contain a name, description, or tags")
  }
  if (input.name !== undefined) assertGuildExpressionName(input.name, "sticker")
  if (input.description !== undefined) assertStickerDescription(input.description)
  if (input.tags !== undefined) assertStickerTags(input.tags)
}

function assertSoundboardEmojiPair(
  emojiId: string | null | undefined,
  emojiName: string | null | undefined,
  required: boolean,
): void {
  if (
    (required && (emojiId === undefined || emojiName === undefined))
    || ((emojiId === undefined) !== (emojiName === undefined))
    || !(emojiId === undefined || emojiId === null || typeof emojiId === "string")
  ) {
    throw new RangeError("Discord soundboard emoji fields must be one complete nullable pair")
  }
  if (emojiId === undefined || emojiName === undefined) return
  assertSoundboardEmojiName(emojiName, "Discord soundboard Unicode emoji")
  if (emojiId !== null) assertPositiveSnowflake(emojiId, "Discord soundboard custom emoji ID")
  if (emojiId !== null && emojiName !== null) {
    throw new RangeError("Discord soundboard custom and Unicode emoji are mutually exclusive")
  }
  if (emojiName !== null) {
    const graphemes = [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(emojiName)]
    if (
      graphemes.length !== 1
      || POLL_EMOJI_CONTROL_OR_SPACE_PATTERN.test(emojiName)
      || !POLL_EMOJI_CODE_POINT_PATTERN.test(emojiName)
    ) {
      throw new RangeError("Discord soundboard Unicode emoji must be one emoji grapheme")
    }
  }
}

function assertSoundboardVolume(
  volume: unknown,
  nullable: boolean,
): asserts volume is number | null {
  if (nullable && volume === null) return
  if (
    typeof volume !== "number"
    || !Number.isFinite(volume)
    || volume < 0
    || volume > 1
  ) {
    throw new RangeError("Discord soundboard volume must be a finite number from 0 through 1")
  }
}

function assertCreateGuildSoundboardSoundInput(
  input: CreateGuildSoundboardSoundInput,
): void {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord soundboard creation input must be an object")
  }
  assertSoundboardName(input.name, "Discord soundboard sound name")
  if (input.name.normalize("NFC") !== input.name) {
    throw new RangeError("Discord soundboard sound name must use NFC normalization")
  }
  assertGuildExpressionBytes(input.bytes, DISCORD_LIMITS.soundboardBytes, "soundboard")
  if (!Object.hasOwn(SOUNDBOARD_FORMAT_MEDIA_TYPES, input.format)) {
    throw new RangeError("Discord soundboard audio format is unsupported")
  }
  assertSoundboardVolume(input.volume, false)
  assertSoundboardEmojiPair(input.emojiId, input.emojiName, true)
}

function assertModifyGuildSoundboardSoundInput(
  input: ModifyGuildSoundboardSoundInput,
): void {
  if (
    !input
    || typeof input !== "object"
    || Array.isArray(input)
    || (
      input.name === undefined
      && input.volume === undefined
      && input.emojiId === undefined
      && input.emojiName === undefined
    )
  ) {
    throw new RangeError(
      "Discord soundboard update must contain a name, volume, or complete emoji pair",
    )
  }
  if (input.name !== undefined) {
    assertSoundboardName(input.name, "Discord soundboard sound name")
    if (input.name.normalize("NFC") !== input.name) {
      throw new RangeError("Discord soundboard sound name must use NFC normalization")
    }
  }
  if (input.volume !== undefined) assertSoundboardVolume(input.volume, true)
  assertSoundboardEmojiPair(input.emojiId, input.emojiName, false)
}

function assertAutoModerationInputText(
  value: unknown,
  maximum: number,
  description: string,
): asserts value is string {
  if (
    typeof value !== "string"
    || value.length < 1
    || [...value].length > maximum
    || value.trim() !== value
    || EXPRESSION_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw new RangeError(`Discord AutoMod ${description} is invalid`)
  }
  assertValidUnicode(value, `Discord AutoMod ${description}`)
}

function assertAutoModerationInputStrings(
  value: unknown,
  maximumEntries: number,
  maximumCharacters: number,
  description: string,
): asserts value is string[] {
  if (!Array.isArray(value) || value.length > maximumEntries) {
    throw new RangeError(`Discord AutoMod ${description} are invalid`)
  }
  for (const entry of value) {
    assertAutoModerationInputText(entry, maximumCharacters, description)
  }
  if (new Set(value).size !== value.length) {
    throw new RangeError(`Discord AutoMod ${description} contain duplicates`)
  }
}

function assertAutoModerationInputSnowflakes(
  value: unknown,
  maximum: number,
  description: string,
): asserts value is string[] {
  if (!Array.isArray(value) || value.length > maximum) {
    throw new RangeError(`Discord AutoMod ${description} are invalid`)
  }
  for (const entry of value) {
    if (typeof entry !== "string") {
      throw new RangeError(`Discord AutoMod ${description} are invalid`)
    }
    assertPositiveSnowflake(entry, `Discord AutoMod ${description}`)
  }
  if (new Set(value).size !== value.length) {
    throw new RangeError(`Discord AutoMod ${description} contain duplicates`)
  }
}

function assertAutoModerationTriggerInput(
  value: unknown,
): asserts value is DiscordAutoModerationTrigger {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord AutoMod trigger must be an object")
  }
  const trigger = value as Record<string, unknown>
  if (
    !Number.isSafeInteger(trigger.type)
    || !AUTO_MODERATION_TRIGGER_TYPE_VALUES.has(trigger.type as number)
  ) {
    throw new RangeError("Discord AutoMod trigger type is unsupported")
  }
  if (
    trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.keyword
    || trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.memberProfile
  ) {
    if (!hasOnlyKeys(trigger, ["allowList", "keywordFilter", "regexPatterns", "type"])) {
      throw new RangeError("Discord AutoMod keyword trigger fields are invalid")
    }
    assertAutoModerationInputStrings(
      trigger.keywordFilter,
      DISCORD_LIMITS.autoModerationKeywordEntries,
      DISCORD_LIMITS.autoModerationKeywordCharacters,
      "keyword filter",
    )
    assertAutoModerationInputStrings(
      trigger.regexPatterns,
      DISCORD_LIMITS.autoModerationRegexPatterns,
      DISCORD_LIMITS.autoModerationRegexCharacters,
      "regex patterns",
    )
    assertAutoModerationInputStrings(
      trigger.allowList,
      DISCORD_LIMITS.autoModerationAllowListKeywords,
      DISCORD_LIMITS.autoModerationKeywordCharacters,
      "allow list",
    )
    if (trigger.keywordFilter.length === 0 && trigger.regexPatterns.length === 0) {
      throw new RangeError("Discord AutoMod keyword trigger must contain a keyword or regex")
    }
    return
  }
  if (trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.spam) {
    if (!hasOnlyKeys(trigger, ["type"])) {
      throw new RangeError("Discord AutoMod spam trigger fields are invalid")
    }
    return
  }
  if (trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.keywordPreset) {
    if (!hasOnlyKeys(trigger, ["allowList", "presets", "type"])) {
      throw new RangeError("Discord AutoMod preset trigger fields are invalid")
    }
    if (
      !Array.isArray(trigger.presets)
      || trigger.presets.length < 1
      || trigger.presets.some((preset) => (
        !Number.isSafeInteger(preset)
        || !AUTO_MODERATION_PRESET_VALUES.has(preset as number)
      ))
      || new Set(trigger.presets).size !== trigger.presets.length
    ) {
      throw new RangeError("Discord AutoMod keyword presets are invalid")
    }
    assertAutoModerationInputStrings(
      trigger.allowList,
      DISCORD_LIMITS.autoModerationAllowListPresetKeywords,
      DISCORD_LIMITS.autoModerationKeywordCharacters,
      "preset allow list",
    )
    return
  }
  if (!hasOnlyKeys(trigger, [
    "mentionRaidProtectionEnabled",
    "mentionTotalLimit",
    "type",
  ])) {
    throw new RangeError("Discord AutoMod mention trigger fields are invalid")
  }
  if (
    !Number.isSafeInteger(trigger.mentionTotalLimit)
    || (trigger.mentionTotalLimit as number) < 1
    || (trigger.mentionTotalLimit as number) > DISCORD_LIMITS.autoModerationMentionLimit
    || typeof trigger.mentionRaidProtectionEnabled !== "boolean"
  ) {
    throw new RangeError("Discord AutoMod mention trigger metadata is invalid")
  }
}

function assertAutoModerationActionsInput(
  value: unknown,
): asserts value is DiscordAutoModerationAction[] {
  if (
    !Array.isArray(value)
    || value.length < 1
    || value.length > DISCORD_LIMITS.autoModerationActions
  ) {
    throw new RangeError("Discord AutoMod actions are invalid")
  }
  const types = new Set<number>()
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new RangeError("Discord AutoMod action must be an object")
    }
    const action = entry as Record<string, unknown>
    if (
      !Number.isSafeInteger(action.type)
      || !AUTO_MODERATION_ACTION_TYPE_VALUES.has(action.type as number)
      || types.has(action.type as number)
    ) {
      throw new RangeError("Discord AutoMod action type is invalid or duplicated")
    }
    types.add(action.type as number)
    if (action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.blockMessage) {
      if (
        !hasOnlyKeys(action, ["customMessage", "type"])
        || !(action.customMessage === null || typeof action.customMessage === "string")
      ) {
        throw new RangeError("Discord AutoMod block-message action is invalid")
      }
      if (typeof action.customMessage === "string") {
        assertAutoModerationInputText(
          action.customMessage,
          DISCORD_LIMITS.autoModerationCustomMessageCharacters,
          "custom block message",
        )
      }
    } else if (action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.sendAlertMessage) {
      if (
        !hasOnlyKeys(action, ["channelId", "type"])
        || typeof action.channelId !== "string"
      ) {
        throw new RangeError("Discord AutoMod alert action is invalid")
      }
      assertPositiveSnowflake(action.channelId, "Discord AutoMod alert channel ID")
    } else if (action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.timeout) {
      if (
        !hasOnlyKeys(action, ["durationSeconds", "type"])
        || !Number.isSafeInteger(action.durationSeconds)
        || (action.durationSeconds as number) < 1
        || (action.durationSeconds as number) > DISCORD_LIMITS.autoModerationTimeoutSeconds
      ) {
        throw new RangeError("Discord AutoMod timeout action is invalid")
      }
    } else if (!hasOnlyKeys(action, ["type"])) {
      throw new RangeError("Discord AutoMod interaction-block action is invalid")
    }
  }
}

function assertAutoModerationInputCompatibility(
  trigger: DiscordAutoModerationTrigger,
  actions: readonly DiscordAutoModerationAction[],
  exemptChannelIds: readonly string[],
): void {
  const profile = trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.memberProfile
  if (profile) {
    if (
      actions.length !== 1
      || actions[0]?.type !== DISCORD_AUTO_MODERATION_ACTION_TYPES.blockMemberInteraction
      || exemptChannelIds.length > 0
    ) {
      throw new RangeError(
        "Discord member-profile AutoMod rules require only interaction blocking and no channel exemptions",
      )
    }
    return
  }
  if (actions.some((action) => (
    action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.blockMemberInteraction
  ))) {
    throw new RangeError("Discord interaction blocking is limited to member-profile AutoMod rules")
  }
  if (
    actions.some((action) => action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.timeout)
    && trigger.type !== DISCORD_AUTO_MODERATION_TRIGGER_TYPES.keyword
    && trigger.type !== DISCORD_AUTO_MODERATION_TRIGGER_TYPES.mentionSpam
  ) {
    throw new RangeError("Discord AutoMod timeout is incompatible with this trigger")
  }
}

function assertCreateGuildAutoModerationRuleInput(
  value: unknown,
): asserts value is CreateGuildAutoModerationRuleInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord AutoMod creation input must be an object")
  }
  const input = value as Record<string, unknown>
  if (!hasOnlyKeys(input, [
    "actions",
    "exemptChannelIds",
    "exemptRoleIds",
    "name",
    "trigger",
  ])) {
    throw new RangeError("Discord AutoMod creation fields are invalid")
  }
  assertAutoModerationInputText(
    input.name,
    DISCORD_LIMITS.autoModerationRuleNameCharacters,
    "rule name",
  )
  assertAutoModerationTriggerInput(input.trigger)
  assertAutoModerationActionsInput(input.actions)
  assertAutoModerationInputSnowflakes(
    input.exemptRoleIds,
    DISCORD_LIMITS.autoModerationExemptRoles,
    "exempt role IDs",
  )
  assertAutoModerationInputSnowflakes(
    input.exemptChannelIds,
    DISCORD_LIMITS.autoModerationExemptChannels,
    "exempt channel IDs",
  )
  assertAutoModerationInputCompatibility(
    input.trigger,
    input.actions,
    input.exemptChannelIds,
  )
}

function assertModifyGuildAutoModerationRuleInput(
  value: unknown,
): asserts value is ModifyGuildAutoModerationRuleInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RangeError("Discord AutoMod update input must be an object")
  }
  const input = value as Record<string, unknown>
  if (
    !hasOnlyKeys(input, [
      "actions",
      "enabled",
      "exemptChannelIds",
      "exemptRoleIds",
      "name",
      "trigger",
    ])
    || Object.keys(input).length === 0
    || !(input.enabled === undefined || typeof input.enabled === "boolean")
  ) {
    throw new RangeError("Discord AutoMod update fields are invalid")
  }
  if (input.name !== undefined) {
    assertAutoModerationInputText(
      input.name,
      DISCORD_LIMITS.autoModerationRuleNameCharacters,
      "rule name",
    )
  }
  if (input.trigger !== undefined) assertAutoModerationTriggerInput(input.trigger)
  if (input.actions !== undefined) assertAutoModerationActionsInput(input.actions)
  if (input.exemptRoleIds !== undefined) {
    assertAutoModerationInputSnowflakes(
      input.exemptRoleIds,
      DISCORD_LIMITS.autoModerationExemptRoles,
      "exempt role IDs",
    )
  }
  if (input.exemptChannelIds !== undefined) {
    assertAutoModerationInputSnowflakes(
      input.exemptChannelIds,
      DISCORD_LIMITS.autoModerationExemptChannels,
      "exempt channel IDs",
    )
  }
  if (input.trigger !== undefined && input.actions !== undefined) {
    assertAutoModerationInputCompatibility(
      input.trigger,
      input.actions,
      input.exemptChannelIds ?? [],
    )
  }
}

function autoModerationTriggerMetadataBody(
  trigger: DiscordAutoModerationTrigger,
): Record<string, unknown> {
  if (
    trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.keyword
    || trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.memberProfile
  ) {
    return {
      allow_list: trigger.allowList,
      keyword_filter: trigger.keywordFilter,
      regex_patterns: trigger.regexPatterns,
    }
  }
  if (trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.spam) return {}
  if (trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.keywordPreset) {
    return {
      allow_list: trigger.allowList,
      presets: trigger.presets,
    }
  }
  return {
    mention_raid_protection_enabled: trigger.mentionRaidProtectionEnabled,
    mention_total_limit: trigger.mentionTotalLimit,
  }
}

function autoModerationActionBody(
  action: DiscordAutoModerationAction,
): Record<string, unknown> {
  if (action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.blockMessage) {
    return {
      type: action.type,
      ...(action.customMessage === null
        ? {}
        : { metadata: { custom_message: action.customMessage } }),
    }
  }
  if (action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.sendAlertMessage) {
    return { metadata: { channel_id: action.channelId }, type: action.type }
  }
  if (action.type === DISCORD_AUTO_MODERATION_ACTION_TYPES.timeout) {
    return { metadata: { duration_seconds: action.durationSeconds }, type: action.type }
  }
  return { type: action.type }
}

function autoModerationEventType(
  trigger: DiscordAutoModerationTrigger,
): DiscordAutoModerationEventType {
  return trigger.type === DISCORD_AUTO_MODERATION_TRIGGER_TYPES.memberProfile
    ? DISCORD_AUTO_MODERATION_EVENT_TYPES.memberUpdate
    : DISCORD_AUTO_MODERATION_EVENT_TYPES.messageSend
}

function assertScheduledEventInputText(
  value: string,
  minimum: number,
  maximum: number,
  description: string,
): void {
  if (
    typeof value !== "string"
    || value.length < minimum
    || value.length > maximum
    || value.trim() !== value
    || EXPRESSION_TEXT_CONTROL_PATTERN.test(value)
  ) {
    throw new RangeError(
      `Discord scheduled event ${description} must contain ${minimum}-${maximum} trimmed characters without controls`,
    )
  }
  assertValidUnicode(value, `Discord scheduled event ${description}`)
}

function assertScheduledEventCoverInput(
  cover: ScheduledEventCoverInput,
): void {
  if (
    !cover
    || typeof cover !== "object"
    || Array.isArray(cover)
    || !(cover.bytes instanceof Uint8Array)
    || cover.bytes.byteLength < 1
    || cover.bytes.byteLength > DISCORD_LIMITS.scheduledEventCoverBytes
    || !Object.hasOwn(SCHEDULED_EVENT_COVER_MEDIA_TYPES, cover.format)
  ) {
    throw new RangeError("Discord scheduled event cover input is invalid")
  }
}

function assertScheduledEventRecurrenceInput(
  recurrence: DiscordScheduledEventRecurrenceInput,
): void {
  if (!recurrence || typeof recurrence !== "object" || Array.isArray(recurrence)) {
    throw new RangeError("Discord scheduled event recurrence must be an object")
  }
  assertIsoTimestamp(
    recurrence.startTime,
    "Discord scheduled event recurrence start time",
  )
  if (
    !SCHEDULED_EVENT_RECURRENCE_FREQUENCY_VALUES.has(recurrence.frequency)
    || !Number.isSafeInteger(recurrence.interval)
    || recurrence.interval < 1
  ) {
    throw new RangeError("Discord scheduled event recurrence frequency or interval is invalid")
  }
  const arrays = [
    [recurrence.byWeekday, 0, 6, "weekdays"],
    [recurrence.byMonth, 1, 12, "months"],
    [recurrence.byMonthDay, 1, 31, "month days"],
  ] as const
  for (const [values, minimum, maximum, description] of arrays) {
    if (values === null) continue
    if (
      !Array.isArray(values)
      || values.length < 1
      || new Set(values).size !== values.length
      || values.some((value) => (
        !Number.isSafeInteger(value)
        || value < minimum
        || value > maximum
      ))
    ) {
      throw new RangeError(
        `Discord scheduled event recurrence ${description} are invalid`,
      )
    }
  }
  if (recurrence.byNWeekday !== null && (
    !Array.isArray(recurrence.byNWeekday)
    || recurrence.byNWeekday.length < 1
    || new Set(
      recurrence.byNWeekday.map((entry) => `${entry?.n}:${entry?.day}`),
    ).size !== recurrence.byNWeekday.length
    || recurrence.byNWeekday.some((entry) => (
      !entry
      || typeof entry !== "object"
      || Array.isArray(entry)
      || !Number.isSafeInteger(entry.n)
      || entry.n < 1
      || entry.n > 5
      || !Number.isSafeInteger(entry.day)
      || entry.day < 0
      || entry.day > 6
    ))
  )) {
    throw new RangeError(
      "Discord scheduled event recurrence numbered weekdays are invalid",
    )
  }
  const groups = [
    recurrence.byWeekday !== null,
    recurrence.byNWeekday !== null,
    recurrence.byMonth !== null || recurrence.byMonthDay !== null,
  ].filter(Boolean).length
  if (groups > 1 || (recurrence.byMonth === null) !== (recurrence.byMonthDay === null)) {
    throw new RangeError(
      "Discord scheduled event recurrence fields are mutually incompatible",
    )
  }
  if (
    recurrence.frequency === DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES.daily
    && (
      recurrence.interval !== 1
      || recurrence.byNWeekday !== null
      || recurrence.byMonth !== null
      || recurrence.byMonthDay !== null
      || (
        recurrence.byWeekday !== null
        && !SCHEDULED_EVENT_DAILY_WEEKDAY_SETS.has(recurrence.byWeekday.join(","))
      )
    )
  ) {
    throw new RangeError("Discord daily scheduled event recurrence is unsupported")
  }
  if (
    recurrence.frequency === DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES.weekly
    && (
      (recurrence.interval !== 1 && recurrence.interval !== 2)
      || recurrence.byNWeekday !== null
      || recurrence.byMonth !== null
      || recurrence.byMonthDay !== null
      || recurrence.byWeekday?.length !== 1
    )
  ) {
    throw new RangeError("Discord weekly scheduled event recurrence is unsupported")
  }
  if (
    recurrence.frequency === DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES.monthly
    && (
      recurrence.interval !== 1
      || recurrence.byWeekday !== null
      || recurrence.byMonth !== null
      || recurrence.byMonthDay !== null
      || recurrence.byNWeekday?.length !== 1
    )
  ) {
    throw new RangeError("Discord monthly scheduled event recurrence is unsupported")
  }
  if (
    recurrence.frequency === DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES.yearly
    && (
      recurrence.interval !== 1
      || recurrence.byWeekday !== null
      || recurrence.byNWeekday !== null
      || recurrence.byMonth?.length !== 1
      || recurrence.byMonthDay?.length !== 1
    )
  ) {
    throw new RangeError("Discord yearly scheduled event recurrence is unsupported")
  }
  if (recurrence.frequency === DISCORD_SCHEDULED_EVENT_RECURRENCE_FREQUENCIES.yearly) {
    const month = recurrence.byMonth![0] as number
    const day = recurrence.byMonthDay![0] as number
    const date = new Date(Date.UTC(2000, month - 1, day))
    if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      throw new RangeError("Discord yearly scheduled event recurrence date is invalid")
    }
  }
}

function scheduledEventRecurrenceBody(
  recurrence: DiscordScheduledEventRecurrenceInput,
): Record<string, unknown> {
  assertScheduledEventRecurrenceInput(recurrence)
  return {
    by_month: recurrence.byMonth,
    by_month_day: recurrence.byMonthDay,
    by_n_weekday: recurrence.byNWeekday,
    by_weekday: recurrence.byWeekday,
    frequency: recurrence.frequency,
    interval: recurrence.interval,
    start: recurrence.startTime,
  }
}

function assertCreateGuildScheduledEventInput(
  input: CreateGuildScheduledEventInput,
): void {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord scheduled event creation input must be an object")
  }
  assertScheduledEventInputText(
    input.name,
    1,
    DISCORD_LIMITS.scheduledEventNameCharacters,
    "name",
  )
  if (input.description !== undefined) {
    assertScheduledEventInputText(
      input.description,
      1,
      DISCORD_LIMITS.scheduledEventDescriptionCharacters,
      "description",
    )
  }
  assertIsoTimestamp(input.scheduledStartTime, "Discord scheduled event start time")
  assertIsoTimestamp(input.scheduledEndTime, "Discord scheduled event end time")
  if (
    input.scheduledEndTime !== undefined
    && Date.parse(input.scheduledEndTime) <= Date.parse(input.scheduledStartTime)
  ) {
    throw new RangeError("Discord scheduled event end time must be after its start time")
  }
  if (!SCHEDULED_EVENT_ENTITY_TYPE_VALUES.has(input.entityType)) {
    throw new RangeError("Discord scheduled event entity type is unsupported")
  }
  if (input.entityType === DISCORD_SCHEDULED_EVENT_ENTITY_TYPES.external) {
    if (input.channelId !== null || input.scheduledEndTime === undefined) {
      throw new RangeError(
        "Discord external scheduled event requires a null channel and an end time",
      )
    }
    assertScheduledEventInputText(
      input.location as string,
      1,
      DISCORD_LIMITS.scheduledEventLocationCharacters,
      "location",
    )
  } else {
    assertPositiveSnowflake(
      input.channelId as string,
      "Discord scheduled event channel ID",
    )
    if (input.location !== null) {
      throw new RangeError(
        "Discord channel scheduled event location must be null",
      )
    }
  }
  if (input.cover !== undefined) assertScheduledEventCoverInput(input.cover)
  if (input.recurrenceRule !== undefined) {
    assertScheduledEventRecurrenceInput(input.recurrenceRule)
    if (
      Date.parse(input.recurrenceRule.startTime)
      !== Date.parse(input.scheduledStartTime)
    ) {
      throw new RangeError(
        "Discord scheduled event recurrence must start with the event",
      )
    }
  }
}

function assertModifyGuildScheduledEventInput(
  input: ModifyGuildScheduledEventInput,
): void {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("Discord scheduled event update input must be an object")
  }
  const fields = [
    input.channelId,
    input.cover,
    input.description,
    input.entityType,
    input.location,
    input.name,
    input.recurrenceRule,
    input.scheduledEndTime,
    input.scheduledStartTime,
    input.status,
  ]
  if (fields.every((value) => value === undefined)) {
    throw new RangeError("Discord scheduled event update must contain a change")
  }
  if (input.name !== undefined) {
    assertScheduledEventInputText(
      input.name,
      1,
      DISCORD_LIMITS.scheduledEventNameCharacters,
      "name",
    )
  }
  if (input.description !== undefined && input.description !== null) {
    assertScheduledEventInputText(
      input.description,
      1,
      DISCORD_LIMITS.scheduledEventDescriptionCharacters,
      "description",
    )
  }
  assertIsoTimestamp(input.scheduledStartTime, "Discord scheduled event start time")
  assertIsoTimestamp(input.scheduledEndTime, "Discord scheduled event end time")
  if (
    input.scheduledStartTime !== undefined
    && input.scheduledEndTime !== undefined
    && Date.parse(input.scheduledEndTime) <= Date.parse(input.scheduledStartTime)
  ) {
    throw new RangeError("Discord scheduled event end time must be after its start time")
  }
  const hostingChanged = input.entityType !== undefined
    || input.channelId !== undefined
    || input.location !== undefined
  if (hostingChanged) {
    if (
      input.entityType === undefined
      || input.channelId === undefined
      || input.location === undefined
    ) {
      throw new RangeError(
        "Discord scheduled event hosting update must be complete",
      )
    }
    if (input.entityType === DISCORD_SCHEDULED_EVENT_ENTITY_TYPES.external) {
      if (input.channelId !== null || input.scheduledEndTime === undefined) {
        throw new RangeError(
          "Discord external scheduled event update requires a null channel and an end time",
        )
      }
      assertScheduledEventInputText(
        input.location as string,
        1,
        DISCORD_LIMITS.scheduledEventLocationCharacters,
        "location",
      )
    } else if (
      input.entityType === DISCORD_SCHEDULED_EVENT_ENTITY_TYPES.stage
      || input.entityType === DISCORD_SCHEDULED_EVENT_ENTITY_TYPES.voice
    ) {
      assertPositiveSnowflake(
        input.channelId as string,
        "Discord scheduled event channel ID",
      )
      if (input.location !== null) {
        throw new RangeError(
          "Discord channel scheduled event location must be null",
        )
      }
    } else {
      throw new RangeError("Discord scheduled event entity type is unsupported")
    }
  }
  if (input.cover !== undefined && input.cover !== null) {
    assertScheduledEventCoverInput(input.cover)
  }
  if (input.recurrenceRule !== undefined && input.recurrenceRule !== null) {
    assertScheduledEventRecurrenceInput(input.recurrenceRule)
    if (
      input.scheduledStartTime !== undefined
      && Date.parse(input.recurrenceRule.startTime)
      !== Date.parse(input.scheduledStartTime)
    ) {
      throw new RangeError(
        "Discord scheduled event recurrence must start with the event",
      )
    }
  }
  if (input.status !== undefined) {
    if (
      input.status !== DISCORD_SCHEDULED_EVENT_STATUSES.active
      && input.status !== DISCORD_SCHEDULED_EVENT_STATUSES.completed
      && input.status !== DISCORD_SCHEDULED_EVENT_STATUSES.canceled
    ) {
      throw new RangeError("Discord scheduled event target status is unsupported")
    }
    if (fields.slice(0, -1).some((value) => value !== undefined)) {
      throw new RangeError(
        "Discord scheduled event status transition must not include metadata changes",
      )
    }
  }
}

function assertAllowedMentions(allowedMentions: DiscordAllowedMentions): void {
  if (
    !allowedMentions
    || typeof allowedMentions !== "object"
    || Array.isArray(allowedMentions)
  ) {
    throw new RangeError("Discord allowed mentions must be an exact object")
  }
  const value = allowedMentions as Record<string, unknown>
  if (typeof value.replied_user !== "boolean") {
    throw new RangeError("Discord replied-user mention setting must be a boolean")
  }
  const keys = Object.keys(value).sort()
  if ("parse" in value) {
    if (
      keys.join("\0") !== ALLOWED_MENTION_PARSE_KEYS.join("\0")
      || !Array.isArray(value.parse)
      || value.parse.length !== 0
    ) {
      throw new RangeError("Discord allowed mention parsing must be empty")
    }
    return
  }
  if (
    keys.join("\0") !== ALLOWED_MENTION_USER_KEYS.join("\0")
    || !Array.isArray(value.users)
    || value.users.some((userId) => typeof userId !== "string")
  ) {
    throw new RangeError("Discord allowed mentions must contain exact user IDs")
  }
  const users = value.users as string[]
  assertBoundedArray(
    users,
    DISCORD_LIMITS.allowedMentionUsers,
    "Discord allowed mention user IDs",
  )
  assertSearchSnowflakes(
    users,
    "Discord allowed mention user IDs",
  )
  if (new Set(users).size !== users.length) {
    throw new RangeError("Discord allowed mention user IDs must be unique")
  }
}

const GUILD_COMMAND_PERMISSION_KEYS: ReadonlySet<string> = new Set([
  "application_id",
  "guild_id",
  "id",
  "permissions",
])
const COMMAND_PERMISSION_KEYS: ReadonlySet<string> = new Set([
  "id",
  "permission",
  "type",
])

function compareDiscordSnowflakes(left: string, right: string): number {
  const leftId = BigInt(left)
  const rightId = BigInt(right)
  return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
}

function projectCurrentUserGuildMembershipPage(
  value: unknown,
  maximumGuilds: number,
): DiscordGuildMembershipPage {
  const invalid = (): DiscordTransportError => new DiscordTransportError(
    "Discord returned invalid bot guild-membership evidence",
    "discord-client-error",
  )
  if (!Array.isArray(value) || value.length > maximumGuilds) throw invalid()
  const guildIds: string[] = []
  const seenGuildIds = new Set<string>()
  let discardedFieldCount = 0
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw invalid()
    const record = item as Record<string, unknown>
    const guildId = record.id
    if (
      typeof guildId !== "string"
      || !DISCORD_SNOWFLAKE_PATTERN.test(guildId)
      || BigInt(guildId) < 1n
      || BigInt(guildId) > DISCORD_SNOWFLAKE_MAX
      || BigInt(guildId).toString() !== guildId
      || seenGuildIds.has(guildId)
    ) throw invalid()
    seenGuildIds.add(guildId)
    guildIds.push(guildId)
    discardedFieldCount += Object.keys(record).filter((key) => key !== "id").length
    if (!Number.isSafeInteger(discardedFieldCount)) throw invalid()
  }
  return { discardedFieldCount, guildIds }
}

function projectBulkGuildBanResponse(
  value: unknown,
  requestedUserIds: readonly string[],
): DiscordBulkGuildBanResponse {
  const invalid = (): DiscordTransportError => new DiscordTransportError(
    "Discord returned invalid bulk guild ban evidence",
    "discord-client-error",
  )
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid()
  const record = value as Record<string, unknown>
  if (Object.keys(record).sort().join("\0") !== "banned_users\0failed_users") {
    throw invalid()
  }
  if (!Array.isArray(record.banned_users) || !Array.isArray(record.failed_users)) {
    throw invalid()
  }
  const bannedUserIds = record.banned_users
  const failedUserIds = record.failed_users
  if (
    bannedUserIds.length > requestedUserIds.length
    || failedUserIds.length > requestedUserIds.length
    || bannedUserIds.some((userId) => typeof userId !== "string")
    || failedUserIds.some((userId) => typeof userId !== "string")
  ) {
    throw invalid()
  }
  try {
    for (const userId of [...bannedUserIds, ...failedUserIds]) {
      assertPositiveSnowflake(userId, "Discord bulk guild ban response user ID")
    }
  } catch {
    throw invalid()
  }
  const responseUserIds = [...bannedUserIds, ...failedUserIds] as string[]
  const responseSet = new Set(responseUserIds)
  const requestedSet = new Set(requestedUserIds)
  if (
    responseSet.size !== responseUserIds.length
    || responseSet.size !== requestedSet.size
    || [...responseSet].some((userId) => !requestedSet.has(userId))
  ) {
    throw invalid()
  }
  return {
    bannedUserIds: [...bannedUserIds].sort(compareDiscordSnowflakes) as string[],
    failedUserIds: [...failedUserIds].sort(compareDiscordSnowflakes) as string[],
  }
}

function projectGuildPruneResponse(value: unknown): DiscordGuildPruneResponse {
  const invalid = (): DiscordTransportError => new DiscordTransportError(
    "Discord returned invalid guild prune evidence",
    "discord-client-error",
  )
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid()
  const record = value as Record<string, unknown>
  if (Object.keys(record).join("\0") !== "pruned") throw invalid()
  if (!Number.isSafeInteger(record.pruned) || (record.pruned as number) < 0) throw invalid()
  return { pruned: record.pruned as number }
}

function assertGuildPruneParameters(
  guildId: string,
  days: number,
  includeRoleIds: readonly string[],
): void {
  assertPositiveSnowflake(guildId, "Discord guild prune guild ID")
  assertIntegerRange(
    days,
    DISCORD_LIMITS.guildPruneDaysMinimum,
    DISCORD_LIMITS.guildPruneDaysMaximum,
    "Discord guild prune inactivity days",
  )
  if (
    !Array.isArray(includeRoleIds)
    || includeRoleIds.length > DISCORD_LIMITS.guildPruneIncludeRoles
    || new Set(includeRoleIds).size !== includeRoleIds.length
  ) {
    throw new RangeError(
      `Discord guild prune include roles must contain at most ${DISCORD_LIMITS.guildPruneIncludeRoles} unique IDs`,
    )
  }
  for (const roleId of includeRoleIds) {
    assertPositiveSnowflake(roleId, "Discord guild prune include-role ID")
  }
}

function projectGuildApplicationCommandPermissions(
  value: unknown,
  applicationId: string,
  guildId: string,
): DiscordGuildApplicationCommandPermissions[] {
  if (
    !Array.isArray(value)
    || value.length > DISCORD_LIMITS.guildApplicationCommandPermissions
  ) {
    throw new DiscordTransportError(
      "Discord returned invalid application-command permission evidence",
      "discord-client-error",
    )
  }
  const commandIds = new Set<string>()
  return value.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new DiscordTransportError(
        "Discord returned invalid application-command permission evidence",
        "discord-client-error",
      )
    }
    const record = entry as Record<string, unknown>
    if (
      typeof record.id !== "string"
      || record.application_id !== applicationId
      || record.guild_id !== guildId
      || commandIds.has(record.id)
      || !Array.isArray(record.permissions)
      || record.permissions.length > DISCORD_LIMITS.applicationCommandPermissionOverwrites
    ) {
      throw new DiscordTransportError(
        "Discord returned invalid application-command permission evidence",
        "discord-client-error",
      )
    }
    try {
      assertPositiveSnowflake(record.id, "Discord application-command permission ID")
    } catch (error) {
      throw new DiscordTransportError(
        "Discord returned invalid application-command permission evidence",
        "discord-client-error",
        { cause: error },
      )
    }
    commandIds.add(record.id)
    const permissionKeys = new Set<string>()
    const permissions: DiscordApplicationCommandPermission[] = record.permissions.map((permission) => {
      if (!permission || typeof permission !== "object" || Array.isArray(permission)) {
        throw new DiscordTransportError(
          "Discord returned invalid application-command permission evidence",
          "discord-client-error",
        )
      }
      const item = permission as Record<string, unknown>
      if (
        typeof item.id !== "string"
        || (item.type !== 1 && item.type !== 2 && item.type !== 3)
        || typeof item.permission !== "boolean"
      ) {
        throw new DiscordTransportError(
          "Discord returned invalid application-command permission evidence",
          "discord-client-error",
        )
      }
      try {
        assertPositiveSnowflake(item.id, "Discord application-command overwrite ID")
      } catch (error) {
        throw new DiscordTransportError(
          "Discord returned invalid application-command permission evidence",
          "discord-client-error",
          { cause: error },
        )
      }
      const key = `${item.type}:${item.id}`
      if (permissionKeys.has(key)) {
        throw new DiscordTransportError(
          "Discord returned duplicate application-command permission evidence",
          "discord-client-error",
        )
      }
      permissionKeys.add(key)
      return {
        allowed: item.permission,
        id: item.id,
        type: item.type as 1 | 2 | 3,
        unknownFieldCount: countUnknownFields(item, [...COMMAND_PERMISSION_KEYS]),
      }
    }).sort((left, right) => (
      left.type - right.type || compareDiscordSnowflakes(left.id, right.id)
    ))
    return {
      applicationId,
      commandId: record.id,
      guildId,
      permissions,
      unknownFieldCount: countUnknownFields(
        record,
        [...GUILD_COMMAND_PERMISSION_KEYS],
      ),
    }
  }).sort((left, right) => compareDiscordSnowflakes(left.commandId, right.commandId))
}

const STRICT_RESOURCE_SINGLE_READS: ReadonlySet<DiscordRestOperation> = new Set([
  "list_guild_member_export_page",
  "list_guild_candidate_channels",
  "get_guild_candidate_member",
  "search_guild_candidate_members",
  "get_current_application",
  "get_current_user",
  "get_guild",
  "get_guild_member",
  "get_guild_roles",
  "get_channel_for_thread_discovery",
  "get_active_threads_for_discovery",
  "get_thread_membership_for_discovery",
])

function activeMetadataFields(body: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new GuildOverviewEvidenceError()
  const fields: Record<string, unknown> = Object.create(null)
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(body, key)
    if (descriptor) fields[key] = descriptor.value
  }
  return fields
}

type EveryonePermissionsClient = Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getGuild" | "getGuildMember" | "getGuildRoles" | "getGuildChannels" | "getGuildRole" | "modifyGuildRole">

export function everyonePermissionsEvidenceClient(client: EveryonePermissionsClient): EveryonePermissionsClient {
  function strict(options: RequestOptions = {}, maxResponseBytes: number = GUILD_OVERVIEW_LIMITS.guildResponseBytes): RequestParameters {
    return {
      ...captureNativeRequestOptions(options), automaticRateLimitRetry: false, expectedSuccessStatus: 200,
      maxResponseBytes, projectStrictGuildRead: parseGuildOverviewJson, suppressFailureCause: true,
    }
  }
  return {
    getCurrentApplication: options => client.getCurrentApplication(strict(options)),
    getCurrentUser: options => client.getCurrentUser(strict(options)),
    getGuild: (guildId, options) => client.getGuild(guildId, strict(options)),
    getGuildMember: (guildId, botId, options) => client.getGuildMember(guildId, botId, strict(options)),
    getGuildRoles: (guildId, options) => client.getGuildRoles(guildId, strict(options, GUILD_OVERVIEW_LIMITS.roleResponseBytes)),
    getGuildChannels: (guildId, options) => client.getGuildChannels(guildId, strict(options, GUILD_OVERVIEW_LIMITS.channelResponseBytes)),
    getGuildRole: (guildId, roleId, options) => client.getGuildRole(guildId, roleId, strict(options)),
    modifyGuildRole: (guildId, roleId, input, reason, options) => client.modifyGuildRole(guildId, roleId, input, reason, strict(options)),
  }
}

export class DiscordClient {
  readonly #guildMediaPreservationKey = randomBytes(GUILD_MEDIA_PRESERVATION_KEY_BYTES)
  readonly #guildBotProfilePreservationKey = randomBytes(GUILD_BOT_PROFILE_PRESERVATION_KEY_BYTES)
  readonly #apiBaseUrl: string
  readonly #fetch: FetchImplementation
  readonly #maxAutomaticRetryWaitMs: number
  readonly #maxRetries: number
  readonly #observer: Pick<OperationalObserver, "startDiscordRequest"> | undefined
  readonly #requestTimeoutMs: number
  readonly #sleep: SleepImplementation
  readonly #token: string

  constructor(options: DiscordClientOptions) {
    const apiBaseUrl = options.apiBaseUrl || DISCORD_API_BASE_URL
    let apiBaseUrlEnd = apiBaseUrl.length
    while (apiBaseUrlEnd > 0 && apiBaseUrl.charCodeAt(apiBaseUrlEnd - 1) === 47) {
      apiBaseUrlEnd -= 1
    }
    this.#apiBaseUrl = apiBaseUrl.slice(0, apiBaseUrlEnd)
    this.#fetch = options.fetchImplementation || globalThis.fetch
    this.#maxAutomaticRetryWaitMs = options.maxAutomaticRetryWaitMs
      ?? DISCORD_LIMITS.automaticRetryWaitMs
    this.#maxRetries = options.maxRetries ?? DISCORD_LIMITS.retries
    this.#observer = options.observer
    this.#requestTimeoutMs = options.requestTimeoutMs ?? DISCORD_LIMITS.requestTimeoutMs
    this.#sleep = options.sleep || defaultSleep
    this.#token = options.token
  }

  async #request<T>(
    operation: DiscordRestOperation,
    route: string,
    parameters: RequestParameters = {},
  ): Promise<T> {
    const method = DISCORD_REST_OPERATIONS[operation]
    const successEnvelope = operation === "search_threads_for_discovery"
      && parameters.successEnvelope === THREAD_DISCOVERY_SEARCH_SUCCESS_ENVELOPE
    // Method classification is authoritative; legacy false markers may only narrow retries
    const automaticReadRetry = method === "GET"
      && parameters.automaticRateLimitRetry !== false
    const url = new URL(`${this.#apiBaseUrl}${route}`)
    const queryIndex = route.indexOf("?")
    const diagnosticRoute = parameters.diagnosticRoute
      ?? (queryIndex === -1 ? route : route.slice(0, queryIndex))
    const guildLocalePrivateDiagnostics = operation === "modify_guild_settings"
      && parameters.privateDiagnostics === GUILD_LOCALE_PRIVATE_DIAGNOSTICS
    const contentSensitive = parameters.projectStrictGuildRead !== undefined || CONTENT_SENSITIVE_REST_OPERATIONS.has(operation)
      || guildLocalePrivateDiagnostics
    const headers = new Headers({
      Accept: parameters.accept ?? "application/json",
      "User-Agent": DISCORD_USER_AGENT,
    })
    if (parameters.authentication !== "none") {
      headers.set("Authorization", `Bot ${this.#token}`)
    }
    if (parameters.body !== undefined && parameters.multipartBody !== undefined) {
      throw new TypeError("Discord request cannot contain JSON and multipart bodies")
    }
    let body: RequestInit["body"]
    if (parameters.body !== undefined) {
      body = JSON.stringify(parameters.body)
      headers.set("Content-Type", "application/json")
    } else if (parameters.multipartBody !== undefined) {
      body = parameters.multipartBody
    }
    if (parameters.auditReason !== undefined) {
      headers.set("X-Audit-Log-Reason", encodeDiscordAuditReason(parameters.auditReason))
    }
    let observation: OperationObservation | undefined
    try {
      observation = this.#observer?.startDiscordRequest(operation)
    } catch {}

    const execute = async (): Promise<T> => {
      for (let attempt = 0; attempt <= this.#maxRetries; attempt += 1) {
        const timeout = startRequestTimeout(this.#requestTimeoutMs)
        const timeoutSignal = timeout.signal
        const signal = parameters.signal
          ? AbortSignal.any([parameters.signal, timeoutSignal])
          : timeoutSignal
        const transportFailure = (error: unknown): DiscordTransportError => {
          const category = timeoutSignal.aborted && !parameters.signal?.aborted
            ? "timeout"
            : parameters.signal?.aborted
              ? "cancelled"
              : "network-error"
          const message = contentSensitive
            ? "request failed"
            : redactText(errorMessage(error), [this.#token])
          return new DiscordTransportError(
            `Discord API ${method} ${diagnosticRoute} failed${attempt > 0 ? ` after ${attempt + 1} attempts` : ""}: ${message}`,
            category,
            parameters.suppressFailureCause || contentSensitive
              ? undefined
              : { cause: error },
          )
        }
        const retryReadAfter = async (delayMs: number): Promise<void> => {
          if (parameters.signal?.aborted) {
            throw transportFailure(parameters.signal.reason)
          }
          try {
            observation?.retry()
          } catch {}
          try {
            await this.#sleep(delayMs, parameters.signal)
          } catch (error) {
            throw transportFailure(error)
          }
          if (parameters.signal?.aborted) {
            throw transportFailure(parameters.signal.reason)
          }
        }
        let response: Response
        try {
          const requestInit: RequestInit = {
            headers,
            method,
            redirect: "error",
            signal,
          }
          if (operation === "get_message_for_attachment_edit" || operation === "edit_message_attachments"
            || operation === "get_guild_security_evidence" || operation === "list_guild_security_invites"
            || PRIVATE_OWN_DATA_RESPONSE_OPERATIONS.has(operation)) Object.setPrototypeOf(requestInit, null)
          if (body !== undefined) requestInit.body = body
          response = await this.#fetch(url, requestInit)
        } catch (error) {
          timeout.clear()
          const failure = transportFailure(error)
          if (
            automaticReadRetry
            && attempt < this.#maxRetries
            && !parameters.signal?.aborted
          ) {
            await retryReadAfter(localReadRetryDelay(
              attempt,
              this.#maxAutomaticRetryWaitMs,
            ))
            continue
          }
          throw failure
        }
        try {
          const rateLimitScope = response.headers.get("X-RateLimit-Scope")
          observation?.response({
            sharedRateLimit: rateLimitScope?.trim().toLowerCase() === "shared",
            statusCode: response.status,
          })
        } catch {}

        let responseText: string
        try {
          if (parameters.projectStrictGuildRead) {
            if (response.status === 401) {
              // Authentication failure remains authoritative even without a readable body
              void response.body?.cancel().catch(() => {})
              responseText = ""
            } else {
              responseText = await boundedDiscordResponseText(response, parameters.maxResponseBytes!, () => {
                throw new GuildOverviewEvidenceError()
              }).catch((error: unknown) => {
                // The HTTP denial still proves lost access on a final active-authority refresh
                if (response.status === 403 && STRICT_RESOURCE_SINGLE_READS.has(operation)) return ""
                throw error
              })
            }
          } else {
            responseText = WEBHOOK_THREAD_MESSAGE_OPERATIONS.has(operation)
              ? await boundedDiscordResponseText(response, DISCORD_LIMITS.forumChannelResponseBytes, invalidWebhookThreadEvidence).catch(invalidWebhookThreadEvidence)
              : await response.text()
          }
        } catch (error) {
          timeout.clear()
          if (error instanceof GuildOverviewEvidenceError && !parameters.signal?.aborted) throw error
          const failure = transportFailure(error)
          if (
            automaticReadRetry
            && attempt < this.#maxRetries
            && !parameters.signal?.aborted
          ) {
            await retryReadAfter(localReadRetryDelay(
              attempt,
              this.#maxAutomaticRetryWaitMs,
            ))
            continue
          }
          throw failure
        }
        timeout.clear()
        if (
          parameters.maxResponseBytes !== undefined
          && new TextEncoder().encode(responseText).byteLength
            > parameters.maxResponseBytes
        ) {
          throw new DiscordTransportError(
            `Discord API ${method} ${diagnosticRoute} exceeded its local response bound`,
            "discord-client-error",
          )
        }
        const strictMessageError = WEBHOOK_THREAD_MESSAGE_OPERATIONS.has(operation) && !response.ok
        let parsedBody: unknown
        if (strictMessageError) {
          try { parsedBody = webhookPublicationJson(responseText, parameters) } catch { parsedBody = undefined }
        } else if (operation === "get_guild_candidate_member" && response.status === 404) {
          try { parsedBody = parseGuildOverviewJson(responseText) } catch { parsedBody = undefined }
        } else if (!parameters.projectStrictGuildRead || !response.ok) parsedBody = parseJson(responseText)
        const discordError = strictMessageError || parameters.projectStrictGuildRead !== undefined || PRIVATE_OWN_DATA_RESPONSE_OPERATIONS.has(operation)
          ? privateOwnDataErrorBody(parsedBody)
          : errorBody(parsedBody)
        const retryAfterMs = response.status === 429
          ? retryAfterMilliseconds(discordError, response.headers)
          : undefined

        if (
          response.status === 429
          && automaticReadRetry
          && attempt < this.#maxRetries
          && retryAfterMs !== undefined
          && retryAfterMs <= this.#maxAutomaticRetryWaitMs
        ) {
          await retryReadAfter(retryAfterMs)
          continue
        }

        if (
          automaticReadRetry
          && TRANSIENT_READ_STATUSES.has(response.status)
          && attempt < this.#maxRetries
        ) {
          const delayMs = transientReadRetryDelay(
            response,
            attempt,
            this.#maxAutomaticRetryWaitMs,
          )
          if (delayMs !== undefined) {
            await retryReadAfter(delayMs)
            continue
          }
        }

        if (!response.ok) {
          const detail = contentSensitive
            ? "request failed"
            : discordError?.message || response.statusText || "request failed"
          const rawCode: unknown = discordError?.code
          const code = parameters.projectStrictGuildRead !== undefined || NUMERIC_PROVIDER_CODE_OPERATIONS.has(operation) || guildLocalePrivateDiagnostics
            ? typeof rawCode === "number" && Number.isSafeInteger(rawCode) && rawCode >= 0 ? rawCode : undefined
            : discordError?.code
          const errorOptions = {
            ...(code !== undefined ? { code } : {}),
            message: redactText(
              `Discord API ${method} ${diagnosticRoute} returned ${response.status}${attempt > 0 ? ` after ${attempt + 1} attempts` : ""}: ${detail}`,
              [this.#token],
            ),
            method,
            ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
            route: diagnosticRoute,
            status: response.status,
          }
          if (PRIVATE_OWN_DATA_RESPONSE_OPERATIONS.has(operation)) Object.setPrototypeOf(errorOptions, null)
          const error = new DiscordApiError(errorOptions)
          if (operation === "get_guild_candidate_member" && parameters.candidateMemberRead && response.status === 404 && code === 10007) {
            parameters.candidateMemberRead.absence = error
          }
          if (operation === "get_webhook_thread_existing_message" && parameters.webhookMessageRead && response.status === 404 && code === 10008) {
            parameters.webhookMessageRead.absence = error
          }
          throw error
        }

        if (
          successEnvelope
            ? parameters.expectedSuccessStatuses === undefined
              || !parameters.expectedSuccessStatuses.includes(response.status)
            : parameters.expectedSuccessStatus !== undefined
              && response.status !== parameters.expectedSuccessStatus
        ) {
          if (parameters.projectStrictGuildRead) throw new GuildOverviewEvidenceError()
          throw new DiscordTransportError(
            `Discord API ${method} ${diagnosticRoute} returned an unexpected success status`,
            "discord-client-error",
          )
        }
        if (parameters.requireEmptySuccessBody && responseText.length !== 0) {
          throw new DiscordTransportError(
            `Discord API ${method} ${diagnosticRoute} returned an unexpected success body`,
            "discord-client-error",
          )
        }

        if (parameters.projectStrictGuildRead) return parameters.projectStrictGuildRead(responseText) as T
        const value = parameters.responseFormat === "text" ? responseText : parsedBody
        return (successEnvelope ? { status: response.status, body: value } : value) as T
      }
      throw new DiscordTransportError(
        `Discord API ${method} ${diagnosticRoute} exhausted retries`,
        "network-error",
      )
    }

    try {
      const result = observation ? await observation.run(execute) : await execute()
      finishObservation(observation, { outcome: "ok" })
      return result
    } catch (error) {
      finishObservation(observation, {
        errorCategory: requestErrorCategory(error),
        outcome: "error",
        ...(error instanceof DiscordApiError ? { statusCode: error.status } : {}),
      })
      throw error
    }
  }

  getCurrentApplication(options: RequestOptions = {}): Promise<DiscordApplication> {
    return this.#request("get_current_application", "/applications/@me", options)
  }

  async getCurrentApplicationTagEvidence(options: RequestOptions = {}): Promise<ApplicationTagEvidence> {
    const capturedOptions = applicationTagOptions(options)
    assertApplicationTagsNotAborted(capturedOptions)
    const response = await this.#request<unknown>("get_current_application_tag_evidence", "/applications/@me", {
      ...capturedOptions,
      automaticRateLimitRetry: false,
      expectedSuccessStatus: 200,
      diagnosticRoute: "/applications/@me",
      maxResponseBytes: APPLICATION_TAG_LIMITS.responseBytes,
      responseFormat: "text",
      suppressFailureCause: true,
    })
    assertApplicationTagsNotAborted(capturedOptions)
    const result = applicationTagResponse(response)
    assertApplicationTagsNotAborted(capturedOptions)
    return result
  }

  async modifyCurrentApplicationTags(input: { tags: readonly string[] }, options: RequestOptions = {}): Promise<ApplicationTagEvidence> {
    const body = applicationTagBody(input), capturedOptions = applicationTagOptions(options)
    assertApplicationTagsNotAborted(capturedOptions)
    const response = await this.#request<unknown>("modify_current_application_tags", "/applications/@me", {
      ...capturedOptions,
      body,
      automaticRateLimitRetry: false,
      expectedSuccessStatus: 200,
      diagnosticRoute: "/applications/@me",
      maxResponseBytes: APPLICATION_TAG_LIMITS.responseBytes,
      responseFormat: "text",
      suppressFailureCause: true,
    })
    assertApplicationTagsNotAborted(capturedOptions)
    const result = applicationTagResponse(response)
    assertApplicationTagsNotAborted(capturedOptions)
    return result
  }

  async getApplicationActivityInstance(
    applicationId: string,
    instanceId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationActivityInstance> {
    assertSearchSnowflake(
      applicationId,
      "Discord application Activity-instance application ID",
    )
    const normalizedInstanceId = normalizeApplicationActivityInstanceId(instanceId)
    const response = await this.#request<unknown>(
      "get_application_activity_instance",
      `/applications/${applicationId}/activity-instances/${encodeURIComponent(normalizedInstanceId)}`,
      {
        ...options,
        diagnosticRoute: "/applications/{application.id}/activity-instances/{instance.id}",
        maxResponseBytes: APPLICATION_ACTIVITY_INSTANCE_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    return projectApplicationActivityInstance(
      response,
      applicationId,
      normalizedInstanceId,
    )
  }

  modifyCurrentApplicationFlags(
    input: ModifyCurrentApplicationFlagsInput,
    options: RequestOptions = {},
  ): Promise<DiscordApplication> {
    if (
      !input
      || typeof input !== "object"
      || Array.isArray(input)
      || Object.keys(input).join("\0") !== "flags"
      || !Number.isSafeInteger(input.flags)
      || input.flags <= 0
      || (
        BigInt(input.flags)
        & ~CURRENT_APPLICATION_LIMITED_INTENT_FLAG_MASK
      ) !== 0n
    ) {
      throw new RangeError("Discord current-application flags input is invalid")
    }
    return this.#request(
      "modify_current_application_flags",
      "/applications/@me",
      {
        ...options,
        automaticRateLimitRetry: false,
        body: { flags: input.flags },
        expectedSuccessStatus: 200,
      },
    )
  }

  getCurrentUser(options: RequestOptions = {}): Promise<DiscordUser> {
    return this.#request("get_current_user", "/users/@me", options)
  }

  async getCurrentBotProfile(
    expectedBotId: string,
    options: RequestOptions = {},
  ): Promise<DiscordCurrentBotProfile> {
    const response = await this.#request<unknown>(
      "get_current_user",
      "/users/@me",
      {
        ...options,
        suppressFailureCause: true,
      },
    )
    return projectCurrentBotProfile(response, expectedBotId)
  }

  async getGuildMedia(guildId: string, options: RequestOptions = {}): Promise<DiscordGuildMediaState> {
    assertPositiveSnowflake(guildId, "Discord guild media guild ID")
    if (BigInt(guildId).toString() !== guildId) throw new RangeError("Discord guild media requires an exact positive guild ID")
    const response = await this.#request<unknown>("get_guild_media", `/guilds/${guildId}`, {
      ...(options.signal ? { signal: options.signal } : {}),
      diagnosticRoute: "/guilds/{guild.id}",
      maxResponseBytes: CONNECTOR_LIMITS.guildMediaResponseBytes,
      expectedSuccessStatus: 200,
      suppressFailureCause: true,
    })
    return projectGuildMedia(response, guildId, this.#guildMediaPreservationKey)
  }

  async modifyGuildMedia(
    guildId: string,
    input: ModifyGuildMediaInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildMediaState> {
    assertPositiveSnowflake(guildId, "Discord guild media guild ID")
    if (BigInt(guildId).toString() !== guildId) throw new RangeError("Discord guild media requires an exact positive guild ID")
    if (typeof auditReason !== "string") throw new RangeError("Discord guild media audit reason must be a string")
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>("modify_guild_media", `/guilds/${guildId}`, {
      ...(options.signal ? { signal: options.signal } : {}),
      body: guildMediaBody(input),
      auditReason,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/guilds/{guild.id}",
      maxResponseBytes: CONNECTOR_LIMITS.guildMediaResponseBytes,
      expectedSuccessStatus: 200,
      suppressFailureCause: true,
    })
    return projectGuildMedia(response, guildId, this.#guildMediaPreservationKey)
  }

  async getGuildBotProfile(
    guildId: string,
    expectedBotId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildBotProfile> {
    assertPositiveSnowflake(guildId, "Discord guild bot profile guild ID")
    assertPositiveSnowflake(expectedBotId, "Discord guild bot profile bot ID")
    if (BigInt(guildId).toString() !== guildId || BigInt(expectedBotId).toString() !== expectedBotId) throw new RangeError("Discord guild bot profile requires exact positive IDs")
    const response = await this.#request<unknown>("get_guild_bot_profile", `/guilds/${guildId}/members/${expectedBotId}`, {
      ...(options.signal ? { signal: options.signal } : {}),
      diagnosticRoute: "/guilds/{guild.id}/members/{user.id}",
      maxResponseBytes: DISCORD_LIMITS.guildBotProfileResponseBytes,
      expectedSuccessStatus: 200,
      suppressFailureCause: true,
    })
    return projectGuildBotProfile(response, guildId, expectedBotId, this.#guildBotProfilePreservationKey)
  }

  async modifyCurrentGuildBotProfile(
    guildId: string,
    expectedBotId: string,
    input: ModifyCurrentGuildBotProfileInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildBotProfile> {
    assertPositiveSnowflake(guildId, "Discord guild bot profile guild ID")
    assertPositiveSnowflake(expectedBotId, "Discord guild bot profile bot ID")
    if (BigInt(guildId).toString() !== guildId || BigInt(expectedBotId).toString() !== expectedBotId) throw new RangeError("Discord guild bot profile requires exact positive IDs")
    if (typeof auditReason !== "string") throw new RangeError("Discord guild bot profile audit reason must be a string")
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>("modify_current_guild_bot_profile", `/guilds/${guildId}/members/@me`, {
      ...(options.signal ? { signal: options.signal } : {}),
      body: guildBotProfileBody(input),
      auditReason,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/guilds/{guild.id}/members/@me",
      maxResponseBytes: DISCORD_LIMITS.guildBotProfileResponseBytes,
      expectedSuccessStatus: 200,
      suppressFailureCause: true,
    })
    return projectGuildBotProfile(response, guildId, expectedBotId, this.#guildBotProfilePreservationKey)
  }

  async modifyCurrentBotProfile(
    expectedBotId: string,
    input: ModifyCurrentBotProfileInput,
    options: RequestOptions = {},
  ): Promise<DiscordCurrentBotProfile> {
    const response = await this.#request<unknown>(
      "modify_current_bot_profile",
      "/users/@me",
      {
        ...options,
        automaticRateLimitRetry: false,
        body: currentBotProfileBody(input),
        expectedSuccessStatus: 200,
        suppressFailureCause: true,
      },
    )
    return projectCurrentBotProfile(response, expectedBotId)
  }

  async getGatewayBot(options: RequestOptions = {}): Promise<GatewayBotDiscovery> {
    const response = await this.#request<unknown>(
      "get_gateway_bot",
      "/gateway/bot",
      {
        ...options,
        maxResponseBytes: GATEWAY_DEFAULTS.discoveryResponseBytes,
        suppressFailureCause: true,
      },
    )
    return projectGatewayBotDiscovery(response)
  }

  async getGatewayChannelRoute(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<GatewayChannelRoute> {
    assertPositiveSnowflake(channelId, "Discord Gateway channel-route channel ID")
    const response = await this.#request<unknown>(
      "get_gateway_channel_route",
      `/channels/${channelId}`,
      {
        ...options,
        diagnosticRoute: "/channels/{channel.id}",
        maxResponseBytes: GATEWAY_DEFAULTS.channelRouteResponseBytes,
        suppressFailureCause: true,
      },
    )
    return projectGatewayChannelRoute(response, channelId)
  }

  listApplicationRoleConnectionMetadata(
    applicationId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationRoleConnectionMetadata[]> {
    assertSearchSnowflake(
      applicationId,
      "Discord application role-connection metadata application ID",
    )
    return this.#request(
      "list_application_role_connection_metadata",
      `/applications/${applicationId}/role-connections/metadata`,
      {
        ...options,
        diagnosticRoute: "/applications/{application.id}/role-connections/metadata",
        maxResponseBytes: DISCORD_LIMITS.applicationRoleConnectionMetadataResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  replaceApplicationRoleConnectionMetadata(
    applicationId: string,
    input: readonly DiscordApplicationRoleConnectionMetadataBody[],
    options: RequestOptions = {},
  ): Promise<DiscordApplicationRoleConnectionMetadata[]> {
    assertSearchSnowflake(
      applicationId,
      "Discord application role-connection metadata application ID",
    )
    let body: DiscordApplicationRoleConnectionMetadataBody[]
    try {
      body = applicationRoleConnectionMetadataSchemaBody(
        projectApplicationRoleConnectionMetadataSchema(input),
      )
    } catch {
      throw new RangeError("Discord application role-connection metadata input is invalid")
    }
    return this.#request(
      "replace_application_role_connection_metadata",
      `/applications/${applicationId}/role-connections/metadata`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body,
        diagnosticRoute: "/applications/{application.id}/role-connections/metadata",
        expectedSuccessStatus: 200,
        maxResponseBytes: DISCORD_LIMITS.applicationRoleConnectionMetadataResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  listApplicationSkus(
    applicationId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationSku[]> {
    assertSearchSnowflake(applicationId, "Discord application SKU application ID")
    return this.#request(
      "list_application_skus",
      `/applications/${applicationId}/skus`,
      {
        ...options,
        diagnosticRoute: "/applications/{application.id}/skus",
        maxResponseBytes: DISCORD_LIMITS.applicationSkuResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  getApplicationEntitlement(
    applicationId: string,
    entitlementId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationEntitlement> {
    assertSearchSnowflake(applicationId, "Discord application entitlement application ID")
    assertSearchSnowflake(entitlementId, "Discord application entitlement ID")
    return this.#request(
      "get_application_entitlement",
      "/applications/" + applicationId + "/entitlements/" + entitlementId,
      {
        ...options,
        diagnosticRoute: "/applications/{application.id}/entitlements/{entitlement.id}",
        maxResponseBytes: DISCORD_LIMITS.applicationEntitlementRecordResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  createApplicationTestEntitlement(
    applicationId: string,
    input: CreateApplicationTestEntitlementInput,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationEntitlement> {
    assertSearchSnowflake(applicationId, "Discord application test entitlement application ID")
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new RangeError("Discord application test entitlement input is invalid")
    }
    const keys = Object.keys(input).sort()
    if (keys.length !== 2 || keys[0] !== "beneficiary" || keys[1] !== "skuId") {
      throw new RangeError("Discord application test entitlement input is invalid")
    }
    assertSearchSnowflake(input.skuId, "Discord application test entitlement SKU ID")
    if (
      !input.beneficiary
      || typeof input.beneficiary !== "object"
      || Array.isArray(input.beneficiary)
    ) {
      throw new RangeError("Discord application test entitlement beneficiary is invalid")
    }
    const beneficiaryKeys = Object.keys(input.beneficiary).sort()
    let ownerId: string
    let ownerType: 1 | 2
    if (input.beneficiary.type === "guild") {
      if (
        beneficiaryKeys.length !== 2
        || beneficiaryKeys[0] !== "guildId"
        || beneficiaryKeys[1] !== "type"
      ) {
        throw new RangeError("Discord application test entitlement beneficiary is invalid")
      }
      assertSearchSnowflake(
        input.beneficiary.guildId,
        "Discord application test entitlement guild ID",
      )
      ownerId = input.beneficiary.guildId
      ownerType = 1
    } else if (input.beneficiary.type === "user") {
      if (
        beneficiaryKeys.length !== 2
        || beneficiaryKeys[0] !== "type"
        || beneficiaryKeys[1] !== "userId"
      ) {
        throw new RangeError("Discord application test entitlement beneficiary is invalid")
      }
      assertSearchSnowflake(
        input.beneficiary.userId,
        "Discord application test entitlement user ID",
      )
      ownerId = input.beneficiary.userId
      ownerType = 2
    } else {
      throw new RangeError("Discord application test entitlement beneficiary type is invalid")
    }
    return this.#request(
      "create_application_test_entitlement",
      `/applications/${applicationId}/entitlements`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          owner_id: ownerId,
          owner_type: ownerType,
          sku_id: input.skuId,
        },
        diagnosticRoute: "/applications/{application.id}/entitlements",
        maxResponseBytes: DISCORD_LIMITS.applicationEntitlementRecordResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  async deleteApplicationTestEntitlement(
    applicationId: string,
    entitlementId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertSearchSnowflake(applicationId, "Discord application test entitlement application ID")
    assertSearchSnowflake(entitlementId, "Discord application test entitlement ID")
    await this.#request<void>(
      "delete_application_test_entitlement",
      `/applications/${applicationId}/entitlements/${entitlementId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/applications/{application.id}/entitlements/{entitlement.id}",
        expectedSuccessStatus: 204,
        maxResponseBytes: DISCORD_LIMITS.applicationEntitlementRecordResponseBytes,
        requireEmptySuccessBody: true,
        suppressFailureCause: true,
      },
    )
  }

  async consumeApplicationEntitlement(
    applicationId: string,
    entitlementId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertSearchSnowflake(applicationId, "Discord consumable entitlement application ID")
    assertSearchSnowflake(entitlementId, "Discord consumable entitlement ID")
    await this.#request<void>(
      "consume_application_entitlement",
      `/applications/${applicationId}/entitlements/${entitlementId}/consume`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/applications/{application.id}/entitlements/{entitlement.id}/consume",
        expectedSuccessStatus: 204,
        maxResponseBytes: DISCORD_LIMITS.applicationEntitlementRecordResponseBytes,
        requireEmptySuccessBody: true,
        suppressFailureCause: true,
      },
    )
  }

  async listApplicationEntitlements(
    applicationId: string,
    beneficiary: ApplicationEntitlementBeneficiary,
    skuIds: readonly string[],
    options: ApplicationEntitlementPageOptions = {},
  ): Promise<DiscordApplicationEntitlement[]> {
    if (options.includeEnded !== undefined && typeof options.includeEnded !== "boolean"
      || options.includeDeleted !== undefined && typeof options.includeDeleted !== "boolean") {
      throw new RangeError("Discord application entitlement history inclusion settings must be booleans")
    }
    assertSearchSnowflake(applicationId, "Discord application entitlement application ID")
    if (!beneficiary || typeof beneficiary !== "object") {
      throw new RangeError("Discord application entitlement beneficiary is invalid")
    }
    if (beneficiary.type === "guild") {
      assertSearchSnowflake(beneficiary.guildId, "Discord application entitlement guild ID")
    } else if (beneficiary.type === "user") {
      assertSearchSnowflake(beneficiary.userId, "Discord application entitlement user ID")
    } else {
      throw new RangeError("Discord application entitlement beneficiary type is invalid")
    }
    assertBoundedArray(
      skuIds,
      CONNECTOR_LIMITS.applicationMonetizationSkuFilters,
      "Discord application entitlement SKU filters",
    )
    for (const skuId of skuIds) {
      assertSearchSnowflake(skuId, "Discord application entitlement SKU ID")
    }
    if (options.before !== undefined && options.after !== undefined) {
      throw new RangeError("Discord application entitlement page accepts only one cursor")
    }
    assertSearchSnowflake(options.before, "Discord application entitlement before cursor")
    assertSearchSnowflake(options.after, "Discord application entitlement after cursor")
    assertBoundedLimit(
      options.limit,
      DISCORD_LIMITS.applicationEntitlementPage,
      "Discord application entitlement page limit",
    )
    const limit = options.limit ?? CONNECTOR_LIMITS.applicationMonetizationPageDefault
    const response = await this.#request<unknown>(
      "list_application_entitlements",
      `/applications/${applicationId}/entitlements${queryString({
        after: options.after,
        before: options.before,
        exclude_deleted: !(options.includeDeleted ?? false),
        exclude_ended: !(options.includeEnded ?? false),
        guild_id: beneficiary.type === "guild" ? beneficiary.guildId : undefined,
        limit,
        sku_ids: skuIds.join(","),
        user_id: beneficiary.type === "user" ? beneficiary.userId : undefined,
      })}`,
      {
        ...(options.signal ? { signal: options.signal } : {}),
        diagnosticRoute: "/applications/{application.id}/entitlements",
        maxResponseBytes: DISCORD_LIMITS.applicationEntitlementResponseBytes,
        suppressFailureCause: true,
      },
    )
    if (!Array.isArray(response) || response.length > limit) {
      throw new ApplicationMonetizationEvidenceError(
        "Discord returned an invalid bounded application entitlement page",
      )
    }
    return response as DiscordApplicationEntitlement[]
  }

  async getApplicationSubscription(
    skuId: string,
    subscriptionId: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<DiscordSkuSubscription> {
    assertPositiveSnowflake(skuId, "Discord application subscription SKU ID")
    assertPositiveSnowflake(subscriptionId, "Discord application subscription ID")
    assertPositiveSnowflake(userId, "Discord application subscription user ID")
    if ([skuId, subscriptionId, userId].some((id) => BigInt(id).toString() !== id)) {
      throw new RangeError("Discord application subscription IDs must be exact positive snowflakes")
    }
    const response = await this.#request<unknown>(
      "get_application_subscription",
      `/skus/${skuId}/subscriptions/${subscriptionId}${queryString({ user_id: userId })}`,
      {
        ...(options.signal ? { signal: options.signal } : {}),
        diagnosticRoute: "/skus/{sku.id}/subscriptions/{subscription.id}",
        maxResponseBytes: DISCORD_LIMITS.applicationSubscriptionRecordResponseBytes,
        suppressFailureCause: true,
      },
    )
    if (!response || typeof response !== "object" || Array.isArray(response)) {
      throw new ApplicationMonetizationEvidenceError("Discord returned an invalid application subscription record")
    }
    return response as DiscordSkuSubscription
  }

  async listApplicationSubscriptions(
    skuId: string,
    userId: string,
    options: ApplicationSubscriptionPageOptions = {},
  ): Promise<DiscordSkuSubscription[]> {
    assertSearchSnowflake(skuId, "Discord application subscription SKU ID")
    assertSearchSnowflake(userId, "Discord application subscription user ID")
    if (options.before !== undefined && options.after !== undefined) {
      throw new RangeError("Discord application subscription page accepts only one cursor")
    }
    assertSearchSnowflake(options.before, "Discord application subscription before cursor")
    assertSearchSnowflake(options.after, "Discord application subscription after cursor")
    assertBoundedLimit(
      options.limit,
      DISCORD_LIMITS.applicationSubscriptionPage,
      "Discord application subscription page limit",
    )
    const limit = options.limit ?? CONNECTOR_LIMITS.applicationMonetizationPageDefault
    const response = await this.#request<unknown>(
      "list_application_subscriptions",
      `/skus/${skuId}/subscriptions${queryString({
        after: options.after,
        before: options.before,
        limit,
        user_id: userId,
      })}`,
      {
        ...(options.signal ? { signal: options.signal } : {}),
        diagnosticRoute: "/skus/{sku.id}/subscriptions",
        maxResponseBytes: DISCORD_LIMITS.applicationSubscriptionResponseBytes,
        suppressFailureCause: true,
      },
    )
    if (!Array.isArray(response) || response.length > limit) {
      throw new ApplicationMonetizationEvidenceError(
        "Discord returned an invalid bounded application subscription page",
      )
    }
    return response as DiscordSkuSubscription[]
  }

  getGlobalApplicationCommand(
    applicationId: string,
    commandId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationCommand> {
    assertCanonicalPositiveSnowflake(applicationId, "Discord application-command application ID")
    assertCanonicalPositiveSnowflake(commandId, "Discord application-command ID")
    return this.#request(
      "get_global_application_command",
      `/applications/${applicationId}/commands/${commandId}`,
      {
        ...options,
        diagnosticRoute: "/applications/{application.id}/commands/{command.id}",
        maxResponseBytes: DISCORD_LIMITS.applicationCommandInventoryResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  getGuildApplicationCommand(
    applicationId: string,
    guildId: string,
    commandId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationCommand> {
    assertCanonicalPositiveSnowflake(applicationId, "Discord application-command application ID")
    assertCanonicalPositiveSnowflake(guildId, "Discord application-command guild ID")
    assertCanonicalPositiveSnowflake(commandId, "Discord application-command ID")
    return this.#request(
      "get_guild_application_command",
      `/applications/${applicationId}/guilds/${guildId}/commands/${commandId}`,
      {
        ...options,
        diagnosticRoute: "/applications/{application.id}/guilds/{guild.id}/commands/{command.id}",
        maxResponseBytes: DISCORD_LIMITS.applicationCommandInventoryResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  listGlobalApplicationCommands(
    applicationId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationCommand[]> {
    assertSearchSnowflake(applicationId, "Discord application-command application ID")
    return this.#request(
      "list_global_application_commands",
      `/applications/${applicationId}/commands?with_localizations=false`,
      {
        ...options,
        diagnosticRoute: "/applications/{application.id}/commands",
        maxResponseBytes: DISCORD_LIMITS.applicationCommandInventoryResponseBytes,
      },
    )
  }

  listGlobalApplicationCommandsWithLocalizations(
    applicationId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationCommand[]> {
    assertSearchSnowflake(applicationId, "Discord application-command application ID")
    return this.#request(
      "list_global_application_commands",
      `/applications/${applicationId}/commands?with_localizations=true`,
      {
        ...options,
        diagnosticRoute: "/applications/{application.id}/commands",
        maxResponseBytes: DISCORD_LIMITS.applicationCommandInventoryResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  createGlobalApplicationCommand(
    applicationId: string,
    input: CreateGlobalApplicationCommandInput,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationCommand> {
    assertSearchSnowflake(applicationId, "Discord application-command application ID")
    const body = globalApplicationCommandApiBody(input)
    return this.#request(
      "create_global_application_command",
      `/applications/${applicationId}/commands`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body,
        diagnosticRoute: "/applications/{application.id}/commands",
        expectedSuccessStatus: 201,
        maxResponseBytes: DISCORD_LIMITS.applicationCommandInventoryResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  editGlobalApplicationCommand(
    applicationId: string,
    commandId: string,
    input: EditGlobalApplicationCommandInput,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationCommand> {
    assertSearchSnowflake(applicationId, "Discord application-command application ID")
    assertSearchSnowflake(commandId, "Discord application-command ID")
    const { type: _type, ...body } = globalApplicationCommandApiBody(input)
    return this.#request(
      "edit_global_application_command",
      `/applications/${applicationId}/commands/${commandId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body,
        diagnosticRoute: "/applications/{application.id}/commands/{command.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: DISCORD_LIMITS.applicationCommandInventoryResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  async deleteGlobalApplicationCommand(
    applicationId: string,
    commandId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertSearchSnowflake(applicationId, "Discord application-command application ID")
    assertSearchSnowflake(commandId, "Discord application-command ID")
    await this.#request<void>(
      "delete_global_application_command",
      `/applications/${applicationId}/commands/${commandId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/applications/{application.id}/commands/{command.id}",
        expectedSuccessStatus: 204,
        suppressFailureCause: true,
      },
    )
  }

  listGuildApplicationCommands(
    applicationId: string,
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationCommand[]> {
    assertSearchSnowflake(applicationId, "Discord application-command application ID")
    assertSearchSnowflake(guildId, "Discord application-command guild ID")
    return this.#request(
      "list_guild_application_commands",
      `/applications/${applicationId}/guilds/${guildId}/commands`,
      {
        ...options,
        diagnosticRoute: "/applications/{application.id}/guilds/{guild.id}/commands",
        maxResponseBytes: DISCORD_LIMITS.applicationCommandInventoryResponseBytes,
      },
    )
  }

  listGuildApplicationCommandsWithLocalizations(
    applicationId: string,
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationCommand[]> {
    assertSearchSnowflake(applicationId, "Discord application-command application ID")
    assertSearchSnowflake(guildId, "Discord application-command guild ID")
    return this.#request(
      "list_guild_application_commands",
      `/applications/${applicationId}/guilds/${guildId}/commands?with_localizations=true`,
      {
        ...options,
        diagnosticRoute: "/applications/{application.id}/guilds/{guild.id}/commands",
        maxResponseBytes: DISCORD_LIMITS.applicationCommandInventoryResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  async listGuildApplicationCommandPermissions(
    applicationId: string,
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildApplicationCommandPermissions[]> {
    assertSearchSnowflake(applicationId, "Discord application-command application ID")
    assertSearchSnowflake(guildId, "Discord application-command guild ID")
    const response = await this.#request<unknown>(
      "list_guild_application_command_permissions",
      `/applications/${applicationId}/guilds/${guildId}/commands/permissions`,
      {
        ...options,
        diagnosticRoute: "/applications/{application.id}/guilds/{guild.id}/commands/permissions",
        maxResponseBytes: DISCORD_LIMITS.applicationCommandInventoryResponseBytes,
        suppressFailureCause: true,
      },
    )
    return projectGuildApplicationCommandPermissions(response, applicationId, guildId)
  }

  createGuildApplicationCommand(
    applicationId: string,
    guildId: string,
    input: CreateGuildApplicationCommandInput,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationCommand> {
    assertSearchSnowflake(applicationId, "Discord application-command application ID")
    assertSearchSnowflake(guildId, "Discord application-command guild ID")
    const body = guildApplicationCommandApiBody(input)
    return this.#request(
      "create_guild_application_command",
      `/applications/${applicationId}/guilds/${guildId}/commands`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body,
        diagnosticRoute: "/applications/{application.id}/guilds/{guild.id}/commands",
        expectedSuccessStatus: 201,
        maxResponseBytes: DISCORD_LIMITS.applicationCommandInventoryResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  editGuildApplicationCommand(
    applicationId: string,
    guildId: string,
    commandId: string,
    input: EditGuildApplicationCommandInput,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationCommand> {
    assertSearchSnowflake(applicationId, "Discord application-command application ID")
    assertSearchSnowflake(guildId, "Discord application-command guild ID")
    assertSearchSnowflake(commandId, "Discord application-command ID")
    const { type: _type, ...body } = guildApplicationCommandApiBody(input)
    return this.#request(
      "edit_guild_application_command",
      `/applications/${applicationId}/guilds/${guildId}/commands/${commandId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body,
        diagnosticRoute: "/applications/{application.id}/guilds/{guild.id}/commands/{command.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: DISCORD_LIMITS.applicationCommandInventoryResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  async deleteGuildApplicationCommand(
    applicationId: string,
    guildId: string,
    commandId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertSearchSnowflake(applicationId, "Discord application-command application ID")
    assertSearchSnowflake(guildId, "Discord application-command guild ID")
    assertSearchSnowflake(commandId, "Discord application-command ID")
    await this.#request<void>(
      "delete_guild_application_command",
      `/applications/${applicationId}/guilds/${guildId}/commands/${commandId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/applications/{application.id}/guilds/{guild.id}/commands/{command.id}",
        expectedSuccessStatus: 204,
        suppressFailureCause: true,
      },
    )
  }

  async createDeferredInteractionResponse(
    interactionId: string,
    interactionToken: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertSearchSnowflake(interactionId, "Discord Interaction ID")
    assertInteractionToken(interactionToken)
    await this.#request<void>(
      "create_interaction_response",
      `/interactions/${interactionId}/${encodeURIComponent(interactionToken)}/callback`,
      {
        ...options,
        authentication: "none",
        automaticRateLimitRetry: false,
        body: {
          data: { flags: 64 },
          type: 5,
        },
        diagnosticRoute: "/interactions/{interaction.id}/{interaction.token}/callback",
        suppressFailureCause: true,
      },
    )
  }

  async createImmediateInteractionResponse(
    interactionId: string,
    interactionToken: string,
    content: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertSearchSnowflake(interactionId, "Discord Interaction ID")
    assertInteractionToken(interactionToken)
    assertInteractionContent(content)
    await this.#request<void>(
      "create_immediate_interaction_response",
      `/interactions/${interactionId}/${encodeURIComponent(interactionToken)}/callback`,
      {
        ...options,
        authentication: "none",
        automaticRateLimitRetry: false,
        body: {
          data: {
            allowed_mentions: {
              parse: [],
              replied_user: false,
            },
            content,
            flags: 64,
          },
          type: 4,
        },
        diagnosticRoute: "/interactions/{interaction.id}/{interaction.token}/callback",
        suppressFailureCause: true,
      },
    )
  }

  editOriginalInteractionResponse(
    applicationId: string,
    interactionToken: string,
    content: string,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(applicationId, "Discord Interaction application ID")
    assertInteractionToken(interactionToken)
    assertInteractionContent(content)
    return this.#request(
      "edit_original_interaction_response",
      `/webhooks/${applicationId}/${encodeURIComponent(interactionToken)}/messages/@original`,
      {
        ...options,
        authentication: "none",
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: {
            parse: [],
            replied_user: false,
          },
          attachments: [],
          components: [],
          content,
          embeds: [],
        },
        diagnosticRoute: "/webhooks/{application.id}/{interaction.token}/messages/@original",
        maxResponseBytes: DISCORD_LIMITS.interactionMessageResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  createInteractionFollowup(
    applicationId: string,
    interactionToken: string,
    content: string,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(applicationId, "Discord Interaction application ID")
    assertInteractionToken(interactionToken)
    assertInteractionContent(content)
    return this.#request(
      "create_interaction_followup",
      `/webhooks/${applicationId}/${encodeURIComponent(interactionToken)}`,
      {
        ...options,
        authentication: "none",
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: {
            parse: [],
            replied_user: false,
          },
          attachments: [],
          components: [],
          content,
          embeds: [],
          flags: DISCORD_MESSAGE_FLAGS.ephemeral,
        },
        diagnosticRoute: "/webhooks/{application.id}/{interaction.token}",
        maxResponseBytes: DISCORD_LIMITS.interactionMessageResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  getInteractionFollowup(
    applicationId: string,
    interactionToken: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(applicationId, "Discord Interaction application ID")
    assertInteractionToken(interactionToken)
    assertSearchSnowflake(messageId, "Discord Interaction follow-up message ID")
    return this.#request(
      "get_interaction_followup",
      `/webhooks/${applicationId}/${encodeURIComponent(interactionToken)}/messages/${messageId}`,
      {
        ...options,
        authentication: "none",
        automaticRateLimitRetry: false,
        diagnosticRoute: "/webhooks/{application.id}/{interaction.token}/messages/{message.id}",
        maxResponseBytes: DISCORD_LIMITS.interactionMessageResponseBytes,
        suppressFailureCause: true,
      },
    )
  }

  getUser(userId: string, options: RequestOptions = {}): Promise<DiscordUser> {
    return this.#request("get_user", `/users/${userId}`, options)
  }

  async getDirectMessageUser(
    userId: string,
    options: RequestOptions = {},
  ): Promise<DiscordDirectMessageUserEvidence> {
    assertPositiveSnowflake(userId, "Discord direct-message user ID")
    const response = await this.#request<unknown>(
      "get_direct_message_user",
      `/users/${userId}`,
      {
        ...options,
        diagnosticRoute: "/users/{user.id}",
        suppressFailureCause: true,
      },
    )
    return projectDirectMessageUser(response, userId)
  }

  async createDirectMessageChannel(
    recipientId: string,
    options: RequestOptions = {},
  ): Promise<DiscordDirectMessageChannelEvidence> {
    assertPositiveSnowflake(recipientId, "Discord direct-message recipient ID")
    const response = await this.#request<unknown>(
      "create_direct_message_channel",
      "/users/@me/channels",
      {
        ...options,
        automaticRateLimitRetry: false,
        body: { recipient_id: recipientId },
        suppressFailureCause: true,
      },
    )
    return projectDirectMessageChannel(response, undefined, recipientId)
  }

  listCurrentUserGuilds(options: GuildPageOptions = {}): Promise<DiscordGuild[]> {
    assertBoundedLimit(
      options.limit,
      DISCORD_LIMITS.currentUserGuilds,
      "Discord guild page limit",
    )
    assertExclusiveCursors({ after: options.after, before: options.before })
    const route = `/users/@me/guilds${queryString({
      after: options.after,
      before: options.before,
      limit: options.limit,
      with_counts: false,
    })}`
    return this.#request("list_current_user_guilds", route, options)
  }

  async listCurrentUserGuildMemberships(
    options: GuildPageOptions = {},
  ): Promise<DiscordGuildMembershipPage> {
    assertBoundedLimit(
      options.limit,
      DISCORD_LIMITS.currentUserGuilds,
      "Discord guild-membership page limit",
    )
    assertExclusiveCursors({ after: options.after, before: options.before })
    const limit = options.limit ?? DISCORD_LIMITS.currentUserGuilds
    const route = `/users/@me/guilds${queryString({
      after: options.after,
      before: options.before,
      limit,
      with_counts: false,
    })}`
    const response = await this.#request<unknown>(
      "list_current_user_guilds",
      route,
      {
        ...options,
        maxResponseBytes: DISCORD_LIMITS.currentUserGuildResponseBytes,
        suppressFailureCause: true,
      },
    )
    return projectCurrentUserGuildMembershipPage(response, limit)
  }

  async leaveGuild(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord departure guild ID")
    await this.#request<void>(
      "leave_guild",
      `/users/@me/guilds/${guildId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/users/@me/guilds/{guild.id}",
        expectedSuccessStatus: 204,
        suppressFailureCause: true,
      },
    )
  }

  async listVoiceRegions(
    options: RequestOptions = {},
  ): Promise<DiscordVoiceRegion[]> {
    const response = await this.#request<unknown>(
      "list_voice_regions",
      "/voice/regions",
      { ...options, suppressFailureCause: true },
    )
    return projectVoiceRegions(response)
  }

  async listGuildVoiceRegions(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordVoiceRegion[]> {
    assertPositiveSnowflake(guildId, "Discord voice-region guild ID")
    const response = await this.#request<unknown>(
      "list_guild_voice_regions",
      `/guilds/${guildId}/regions`,
      { ...options, suppressFailureCause: true },
    )
    return projectVoiceRegions(response)
  }

  getGuildChannels(guildId: string, options: RequestOptions = {}): Promise<DiscordChannel[]> {
    return this.#request("get_guild_channels", `/guilds/${guildId}/channels`, options)
  }

  async getGuildPreview(guildId: string, options: RequestOptions = {}): Promise<unknown> {
    assertCanonicalPositiveSnowflake(guildId, "Discord guild preview ID")
    const captured = capturedGuildResourceReadOptions(options)
    const response = await this.#request<unknown>(
      "get_guild_preview", `/guilds/${guildId}/preview`, {
        ...captured,
        diagnosticRoute: "/guilds/{guild.id}/preview",
        expectedSuccessStatus: 200,
        maxResponseBytes: GUILD_RESOURCE_READ_RESPONSE_LIMITS.previewBytes,
        suppressFailureCause: true,
      },
    )
    assertGuildResourceReadNotAborted(captured)
    return captureGuildResourceRead(response)
  }

  async listStickerPacks(options: RequestOptions = {}): Promise<unknown> {
    const captured = capturedGuildResourceReadOptions(options)
    const response = await this.#request<unknown>("list_sticker_packs", "/sticker-packs", {
      ...captured,
      diagnosticRoute: "/sticker-packs",
      expectedSuccessStatus: 200,
      maxResponseBytes: GUILD_RESOURCE_READ_RESPONSE_LIMITS.stickerPacksBytes,
      suppressFailureCause: true,
    })
    assertGuildResourceReadNotAborted(captured)
    return captureGuildResourceRead(response)
  }

  async getGuildChannelCreationInventory(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordChannel[]> {
    assertCanonicalPositiveSnowflake(guildId, "Discord channel creation guild ID")
    const captured = Object.freeze(capturedChannelCreationOptions(options))
    assertGuildResourceReadNotAborted(captured)
    const response = await this.#request<unknown>(
      "get_guild_channel_creation_inventory", `/guilds/${guildId}/channels`, {
        ...captured,
        diagnosticRoute: "/guilds/{guild.id}/channels",
        maxResponseBytes: GUILD_CHANNEL_CREATION_RESPONSE_LIMITS.inventoryBytes,
        suppressFailureCause: true,
      },
    )
    assertGuildResourceReadNotAborted(captured)
    if (!Array.isArray(response) || response.length > DISCORD_LIMITS.guildChannels
      || Array.from(response).some(channel => !channel
        || typeof channel !== "object" || Array.isArray(channel))) {
      throw new ChannelMetadataEvidenceError("Discord returned invalid channel creation inventory")
    }
    return response as DiscordChannel[]
  }

  async getCreatedGuildChannel(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<DiscordChannel> {
    assertCanonicalPositiveSnowflake(channelId, "Discord created channel ID")
    const captured = Object.freeze(capturedChannelCreationOptions(options))
    assertGuildResourceReadNotAborted(captured)
    const response = await this.#request<unknown>(
      "get_created_guild_channel", `/channels/${channelId}`, {
        ...captured,
        diagnosticRoute: "/channels/{channel.id}",
        maxResponseBytes: GUILD_CHANNEL_CREATION_RESPONSE_LIMITS.channelBytes,
        suppressFailureCause: true,
      },
    )
    assertGuildResourceReadNotAborted(captured)
    if (!response || typeof response !== "object" || Array.isArray(response)) {
      throw new ChannelMetadataEvidenceError("Discord returned an invalid created channel record")
    }
    return response as DiscordChannel
  }

  async getCreatedForumChannel(channelId: string, options: RequestOptions = {}): Promise<DiscordChannel> {
    assertPositiveSnowflake(channelId, "Discord created forum channel ID")
    if (BigInt(channelId).toString() !== channelId) throw new RangeError("Discord created forum channel ID must be an exact positive snowflake")
    const response = await this.#request<unknown>("get_created_forum_channel", `/channels/${channelId}`, {
      ...(options.signal ? { signal: options.signal } : {}),
      diagnosticRoute: "/channels/{channel.id}",
      maxResponseBytes: DISCORD_LIMITS.forumChannelResponseBytes,
      suppressFailureCause: true,
    })
    if (!response || typeof response !== "object" || Array.isArray(response)) throw new ChannelMetadataEvidenceError("Discord returned an invalid created forum channel record")
    return response as DiscordChannel
  }

  async createGuildChannelWithInitialOverwrites(
    guildId: string,
    input: CreateGuildChannelWithInitialOverwritesInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordChannel> {
    const capturedInput = capturedInitialOverwriteInput(input)
    const capturedOptions = Object.freeze(capturedChannelCreationOptions(options))
    assertCanonicalPositiveSnowflake(guildId, "Discord initial overwrite guild ID")
    try {
      if (typeof auditReason !== "string") throw new RangeError()
      encodeDiscordAuditReason(auditReason)
    } catch {
      throw new RangeError("Discord initial overwrite audit reason must be valid bounded text")
    }
    assertInitialOverwriteNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "create_guild_channel_with_initial_overwrites", `/guilds/${guildId}/channels`, {
        ...capturedOptions,
        auditReason,
        automaticRateLimitRetry: false,
        body: initialOverwriteChannelBody(capturedInput),
        diagnosticRoute: "/guilds/{guild.id}/channels",
        expectedSuccessStatus: 201,
        maxResponseBytes: GUILD_CHANNEL_CREATION_RESPONSE_LIMITS.channelBytes,
        suppressFailureCause: true,
      },
    )
    const channelId = initialOverwriteKnownId(response)
    try {
      assertInitialOverwriteNotAborted(capturedOptions)
      const captured = captureGuildResourceRead(response)
      if (!captured || typeof captured !== "object" || Array.isArray(captured)) throw new RangeError()
      return captured as DiscordChannel
    } catch { throw new InitialChannelOverwriteResponseError(channelId) }
  }

  createGuildChannel(
    guildId: string,
    input: CreateGuildChannelInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordChannel> {
    if (utilTypes.isProxy(input)) {
      throw new RangeError("Discord positioned channel input must contain closed own data")
    }
    const positioned = input && typeof input === "object" && Object.hasOwn(input, "position")
    if (!positioned && input && typeof input === "object" && "position" in input) {
      throw new RangeError("Discord initial channel position must be an own field")
    }
    if (positioned) {
      input = snapshotPositionedChannelInput(input)
      options = capturedChannelCreationOptions(options)
      assertCanonicalPositiveSnowflake(guildId, "Discord channel creation guild ID")
    } else {
      assertPositiveSnowflake(guildId, "Discord channel creation guild ID")
    }
    assertCreateGuildChannelInput(input)
    if (positioned) assertPositionedChannelIds(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord channel creation audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    const forumOrMedia = CREATE_CHANNEL_TAG_TYPES.has(input.type)
    return this.#request(positioned ? "create_positioned_guild_channel" : forumOrMedia ? "create_forum_channel" : "create_guild_channel", `/guilds/${guildId}/channels`, {
      ...options,
      auditReason,
      automaticRateLimitRetry: false,
      ...(positioned || forumOrMedia ? {
        diagnosticRoute: "/guilds/{guild.id}/channels",
        maxResponseBytes: positioned ? GUILD_CHANNEL_CREATION_RESPONSE_LIMITS.channelBytes : DISCORD_LIMITS.forumChannelResponseBytes,
        suppressFailureCause: true,
      } : {}),
      body: {
        ...(input.availableTags !== undefined
          ? {
              available_tags: input.availableTags.map((tag) => ({
                emoji_id: tag.emojiId,
                emoji_name: tag.emojiName,
                moderated: tag.moderated,
                name: tag.name,
              })),
            }
          : {}),
        ...(input.bitrate !== undefined ? { bitrate: input.bitrate } : {}),
        ...(input.defaultAutoArchiveDuration !== undefined
          ? { default_auto_archive_duration: input.defaultAutoArchiveDuration }
          : {}),
        ...(input.defaultForumLayout !== undefined
          ? { default_forum_layout: input.defaultForumLayout }
          : {}),
        ...(input.defaultReactionEmoji !== undefined
          ? {
              default_reaction_emoji: input.defaultReactionEmoji === null
                ? null
                : {
                    emoji_id: input.defaultReactionEmoji.emojiId,
                    emoji_name: input.defaultReactionEmoji.emojiName,
                  },
            }
          : {}),
        ...(input.defaultSortOrder !== undefined
          ? { default_sort_order: input.defaultSortOrder }
          : {}),
        ...(input.defaultTagSetting !== undefined ? { default_tag_setting: input.defaultTagSetting } : {}),
        ...(input.defaultThreadRateLimitPerUser !== undefined
          ? {
              default_thread_rate_limit_per_user:
                input.defaultThreadRateLimitPerUser,
            }
          : {}),
        ...(input.flags !== undefined ? { flags: input.flags } : {}),
        name: input.name,
        ...(positioned ? { position: input.position } : {}),
        ...(input.nsfw !== undefined ? { nsfw: input.nsfw } : {}),
        ...(input.parentId !== undefined ? { parent_id: input.parentId } : {}),
        ...(input.permissionOverwrites !== undefined
          ? {
              permission_overwrites: input.permissionOverwrites.map((overwrite) => ({
                allow: overwrite.allow,
                deny: overwrite.deny,
                id: overwrite.id,
                type: overwrite.type,
              })),
            }
          : {}),
        ...(input.rateLimitPerUser !== undefined
          ? { rate_limit_per_user: input.rateLimitPerUser }
          : {}),
        ...(input.rtcRegion !== undefined ? { rtc_region: input.rtcRegion } : {}),
        ...(input.topic !== undefined ? { topic: input.topic } : {}),
        type: input.type,
        ...(input.userLimit !== undefined ? { user_limit: input.userLimit } : {}),
        ...(input.videoQualityMode !== undefined
          ? { video_quality_mode: input.videoQualityMode }
          : {}),
      },
    })
  }

  async getChannelForThreadDiscovery(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(channelId, "Discord thread discovery channel ID")
    const capturedOptions = captureThreadDiscoveryRequestOptions(options)
    assertThreadDiscoveryNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_channel_for_thread_discovery", `/channels/${channelId}`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: THREAD_DISCOVERY_LIMITS.parentResponseBytes,
        suppressFailureCause: true,
      },
    )
    assertThreadDiscoveryNotAborted(capturedOptions)
    return capturedThreadDiscoveryResponse(response)
  }

  async getActiveThreadsForDiscovery(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(guildId, "Discord thread discovery guild ID")
    const capturedOptions = captureThreadDiscoveryRequestOptions(options)
    assertThreadDiscoveryNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_active_threads_for_discovery", `/guilds/${guildId}/threads/active`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/threads/active",
        expectedSuccessStatus: 200,
        maxResponseBytes: THREAD_DISCOVERY_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    assertThreadDiscoveryNotAborted(capturedOptions)
    return capturedThreadDiscoveryResponse(response)
  }

  async getArchivedThreadsForDiscovery(
    channelId: string,
    input: ThreadArchiveNativeQuery,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const captured = normalizeThreadArchiveNativeQuery(input)
    const query = compileThreadArchiveNativeQuery(captured)
    assertCanonicalPositiveSnowflake(channelId, "Discord thread discovery channel ID")
    const capturedOptions = captureThreadDiscoveryRequestOptions(options)
    assertThreadDiscoveryNotAborted(capturedOptions)
    const route = query.visibility === "joined-private"
      ? `/channels/${channelId}/users/@me/threads/archived/private`
      : `/channels/${channelId}/threads/archived/${query.visibility}`
    const response = await this.#request<unknown>(
      "get_archived_threads_for_discovery", `${route}?${query.query}`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}/threads/archived/{visibility}",
        expectedSuccessStatus: 200,
        maxResponseBytes: THREAD_DISCOVERY_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    assertThreadDiscoveryNotAborted(capturedOptions)
    return capturedThreadDiscoveryResponse(response)
  }

  async getThreadMembershipForDiscovery(
    threadId: string,
    botId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(threadId, "Discord thread discovery membership thread ID")
    assertCanonicalPositiveSnowflake(botId, "Discord thread discovery membership bot ID")
    const capturedOptions = captureThreadDiscoveryRequestOptions(options)
    assertThreadDiscoveryNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_thread_membership_for_discovery", `/channels/${threadId}/thread-members/${botId}?with_member=false`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{thread.id}/thread-members/{bot.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: THREAD_DISCOVERY_LIMITS.parentResponseBytes,
        suppressFailureCause: true,
      },
    )
    assertThreadDiscoveryNotAborted(capturedOptions)
    return capturedThreadDiscoveryMembership(response)
  }

  async searchThreadsForDiscovery(
    channelId: string,
    input: ThreadSearchNativeQuery,
    options: RequestOptions = {},
  ): Promise<ThreadSearchDiscoveryResponse> {
    const captured = normalizeThreadSearchNativeQuery(input)
    const query = compileThreadSearchNativeQuery(captured)
    assertCanonicalPositiveSnowflake(channelId, "Discord thread discovery channel ID")
    const capturedOptions = captureThreadDiscoveryRequestOptions(options)
    assertThreadDiscoveryNotAborted(capturedOptions)
    const response = await this.#request<ThreadSearchDiscoveryResponse>(
      "search_threads_for_discovery", `/channels/${channelId}/threads/search?${query}`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}/threads/search",
        expectedSuccessStatuses: THREAD_DISCOVERY_SEARCH_SUCCESS_STATUSES,
        successEnvelope: THREAD_DISCOVERY_SEARCH_SUCCESS_ENVELOPE,
        maxResponseBytes: THREAD_DISCOVERY_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    assertThreadDiscoveryNotAborted(capturedOptions)
    return { status: response.status, body: capturedThreadDiscoveryResponse(response.body) }
  }

  async getChannelForTypeConversion(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(channelId, "Discord channel conversion target ID")
    const capturedOptions = captureChannelTypeConversionRequestOptions(options)
    assertChannelTypeConversionNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_channel_for_type_conversion", `/channels/${channelId}`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: CHANNEL_TYPE_CONVERSION_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    assertChannelTypeConversionNotAborted(capturedOptions)
    return capturedChannelTypeConversionResponse(response, false)
  }

  async getGuildChannelsForTypeConversion(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(guildId, "Discord channel conversion target ID")
    const capturedOptions = captureChannelTypeConversionRequestOptions(options)
    assertChannelTypeConversionNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_guild_channels_for_type_conversion", `/guilds/${guildId}/channels`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/channels",
        expectedSuccessStatus: 200,
        maxResponseBytes: CHANNEL_TYPE_CONVERSION_LIMITS.inventoryBytes,
        suppressFailureCause: true,
      },
    )
    assertChannelTypeConversionNotAborted(capturedOptions)
    return capturedChannelTypeConversionResponse(response, true)
  }

  async getActiveThreadsForTypeConversion(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(guildId, "Discord channel conversion target ID")
    const capturedOptions = captureChannelTypeConversionRequestOptions(options)
    assertChannelTypeConversionNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_active_threads_for_type_conversion", `/guilds/${guildId}/threads/active`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/threads/active",
        expectedSuccessStatus: 200,
        maxResponseBytes: CHANNEL_TYPE_CONVERSION_LIMITS.inventoryBytes,
        suppressFailureCause: true,
      },
    )
    assertChannelTypeConversionNotAborted(capturedOptions)
    return capturedChannelTypeConversionResponse(response, false)
  }

  async getArchivedThreadsForTypeConversion(
    channelId: string,
    kind: "public" | "private",
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(channelId, "Discord channel conversion target ID")
    if (kind !== "public" && kind !== "private") throw new RangeError("Discord conversion archive kind is invalid")
    const capturedOptions = captureChannelTypeConversionRequestOptions(options)
    assertChannelTypeConversionNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_archived_threads_for_type_conversion", `/channels/${channelId}/threads/archived/${kind}?limit=${CHANNEL_TYPE_CONVERSION_LIMITS.archivePage}`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}/threads/archived/{kind}",
        expectedSuccessStatus: 200,
        maxResponseBytes: CHANNEL_TYPE_CONVERSION_LIMITS.inventoryBytes,
        suppressFailureCause: true,
      },
    )
    assertChannelTypeConversionNotAborted(capturedOptions)
    return capturedChannelTypeConversionResponse(response, false)
  }

  async getWebhooksForTypeConversion(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<readonly ChannelTypeConversionWebhookSnapshot[]> {
    assertCanonicalPositiveSnowflake(channelId, "Discord channel conversion target ID")
    const capturedOptions = captureChannelTypeConversionRequestOptions(options)
    assertChannelTypeConversionNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_webhooks_for_type_conversion", `/channels/${channelId}/webhooks`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}/webhooks",
        expectedSuccessStatus: 200,
        maxResponseBytes: CHANNEL_TYPE_CONVERSION_LIMITS.inventoryBytes,
        suppressFailureCause: true,
      },
    )
    assertChannelTypeConversionNotAborted(capturedOptions)
    try {
      return projectChannelTypeConversionWebhooks(response, null, channelId)
    } catch {
      throw new DiscordTransportError("Discord channel conversion webhook evidence is unavailable", "discord-client-error")
    }
  }

  async modifyChannelTypeConversion(
    channelId: string,
    input: ModifyChannelTypeConversionInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const capturedInput = capturedChannelTypeConversionInput(input)
    assertCanonicalPositiveSnowflake(channelId, "Discord channel conversion target ID")
    assertChannelTypeConversionReason(auditReason)
    const capturedOptions = captureChannelTypeConversionRequestOptions(options)
    assertChannelTypeConversionNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "modify_channel_type_conversion", `/channels/${channelId}`, {
        ...capturedOptions,
        auditReason,
        automaticRateLimitRetry: false,
        body: { type: capturedInput.type },
        diagnosticRoute: "/channels/{channel.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: CHANNEL_TYPE_CONVERSION_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    assertChannelTypeConversionNotAborted(capturedOptions)
    return capturedChannelTypeConversionResponse(response, false)
  }

  async getChannelForMoveSync(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const capturedChannelId = canonicalChannelMoveSyncId(channelId)
    const capturedOptions = captureChannelMoveSyncRequestOptions(options)
    assertChannelMoveSyncNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_channel_for_move_sync", `/channels/${capturedChannelId}`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: CHANNEL_MOVE_SYNC_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    assertChannelMoveSyncNotAborted(capturedOptions)
    return capturedChannelMoveSyncResponse(response, false)
  }

  async getGuildChannelsForMoveSync(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const capturedGuildId = canonicalChannelMoveSyncId(guildId)
    const capturedOptions = captureChannelMoveSyncRequestOptions(options)
    assertChannelMoveSyncNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_guild_channels_for_move_sync", `/guilds/${capturedGuildId}/channels`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/channels",
        expectedSuccessStatus: 200,
        maxResponseBytes: CHANNEL_MOVE_SYNC_LIMITS.inventoryBytes,
        suppressFailureCause: true,
      },
    )
    assertChannelMoveSyncNotAborted(capturedOptions)
    return capturedChannelMoveSyncResponse(response, true)
  }

  async modifyChannelMoveSync(
    channelId: string,
    input: ModifyChannelMoveSyncInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const capturedInput = capturedChannelMoveSyncInput(input)
    const capturedChannelId = canonicalChannelMoveSyncId(channelId)
    assertChannelMoveSyncAuditReason(auditReason)
    const capturedOptions = captureChannelMoveSyncRequestOptions(options)
    assertChannelMoveSyncNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "modify_channel_move_sync", `/channels/${capturedChannelId}`, {
        ...capturedOptions,
        auditReason,
        automaticRateLimitRetry: false,
        body: { parent_id: capturedInput.parentId, permission_overwrites: capturedInput.permissionOverwrites },
        diagnosticRoute: "/channels/{channel.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: CHANNEL_MOVE_SYNC_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    assertChannelMoveSyncNotAborted(capturedOptions)
    return capturedChannelMoveSyncResponse(response, false)
  }

  modifyGuildChannelPositions(
    guildId: string,
    positions: readonly ModifyGuildChannelPositionInput[],
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord channel-ordering guild ID")
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord channel-ordering audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    return this.#request<void>(
      "modify_guild_channel_positions",
      `/guilds/${guildId}/channels`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: modifyGuildChannelPositionsBody(positions),
        diagnosticRoute: "/guilds/{guild.id}/channels",
        expectedSuccessStatus: 204,
        requireEmptySuccessBody: true,
        suppressFailureCause: true,
      },
    )
  }

  deleteGuildChannel(
    channelId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordChannel> {
    assertPositiveSnowflake(channelId, "Discord channel-deletion channel ID")
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord channel-deletion audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    return this.#request("delete_guild_channel", `/channels/${channelId}`, {
      ...options,
      auditReason,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/channels/{channel.id}",
      suppressFailureCause: true,
    })
  }

  createForumPost(
    channelId: string,
    input: CreateForumPostInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordCreatedForumPost> {
    assertPositiveSnowflake(channelId, "Discord forum-post channel ID")
    if (BigInt(channelId).toString() !== channelId) throw new RangeError("Discord forum-post channel ID must be an exact positive snowflake")
    assertCreateForumPostInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord forum-post audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    const payload = {
      ...(input.appliedTagIds !== undefined ? { applied_tags: input.appliedTagIds } : {}),
      ...(input.autoArchiveDuration !== undefined ? { auto_archive_duration: input.autoArchiveDuration } : {}),
      message: {
        allowed_mentions: input.allowedMentions,
        ...(input.content !== undefined ? { content: input.content } : {}),
        ...(input.files === undefined ? {} : { attachments: input.files.map((file, index) => ({
          id: String(index), filename: file.filename,
          ...(file.description === undefined ? {} : { description: file.description }),
        })) }),
      },
      name: input.name,
      ...(input.rateLimitPerUser !== undefined ? { rate_limit_per_user: input.rateLimitPerUser } : {}),
    }
    let multipartBody: FormData | undefined
    if (input.files !== undefined) {
      multipartBody = new FormData()
      multipartBody.set("payload_json", JSON.stringify(payload))
      for (const [index, file] of input.files.entries()) multipartBody.set(`files[${index}]`, new Blob([Uint8Array.from(file.bytes)]), file.filename)
    }
    return this.#request("create_forum_post", `/channels/${channelId}/threads`, {
      ...options,
      auditReason,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/channels/{channel.id}/threads",
      maxResponseBytes: DISCORD_LIMITS.forumPostResponseBytes,
      suppressFailureCause: true,
      ...(multipartBody === undefined ? { body: payload } : { multipartBody }),
    })
  }

  async getForumPostThread(threadId: string, options: RequestOptions = {}): Promise<DiscordChannel> {
    assertPositiveSnowflake(threadId, "Discord forum-post thread ID")
    if (BigInt(threadId).toString() !== threadId) throw new RangeError("Discord forum-post thread ID must be an exact positive snowflake")
    const response = await this.#request<unknown>("get_forum_post_thread", `/channels/${threadId}`, {
      ...(options.signal ? { signal: options.signal } : {}),
      diagnosticRoute: "/channels/{thread.id}",
      maxResponseBytes: DISCORD_LIMITS.forumPostResponseBytes,
      suppressFailureCause: true,
    })
    if (!response || typeof response !== "object" || Array.isArray(response)) throw new ForumPostEvidenceError("Discord returned an invalid forum-post thread record")
    return response as DiscordChannel
  }

  async getForumPostStarterMessage(threadId: string, options: RequestOptions = {}): Promise<DiscordMessage> {
    assertPositiveSnowflake(threadId, "Discord forum-post thread ID")
    if (BigInt(threadId).toString() !== threadId) throw new RangeError("Discord forum-post thread ID must be an exact positive snowflake")
    const response = await this.#request<unknown>("get_forum_post_starter_message", `/channels/${threadId}/messages/${threadId}`, {
      ...(options.signal ? { signal: options.signal } : {}),
      diagnosticRoute: "/channels/{thread.id}/messages/{thread.id}",
      maxResponseBytes: DISCORD_LIMITS.forumPostResponseBytes,
      suppressFailureCause: true,
    })
    if (!response || typeof response !== "object" || Array.isArray(response)) throw new ForumPostEvidenceError("Discord returned an invalid forum-post starter message record")
    return response as DiscordMessage
  }

  createThreadFromMessage(
    channelId: string,
    messageId: string,
    input: CreateThreadFromMessageInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordChannel> {
    assertPositiveSnowflake(channelId, "Discord anchored thread parent channel ID")
    assertPositiveSnowflake(messageId, "Discord anchored thread source message ID")
    assertCreateThreadFromMessageInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord thread creation audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    return this.#request(
      "create_thread_from_message",
      `/channels/${channelId}/messages/${messageId}/threads`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          auto_archive_duration: input.autoArchiveDuration,
          name: input.name,
          rate_limit_per_user: input.rateLimitPerUser,
        },
      },
    )
  }

  createThreadWithoutMessage(
    channelId: string,
    input: CreateThreadWithoutMessageInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordChannel> {
    assertPositiveSnowflake(channelId, "Discord standalone thread parent channel ID")
    assertCreateThreadWithoutMessageInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord thread creation audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    return this.#request("create_thread_without_message", `/channels/${channelId}/threads`, {
      ...options,
      auditReason,
      automaticRateLimitRetry: false,
      body: {
        auto_archive_duration: input.autoArchiveDuration,
        ...(input.invitable !== undefined ? { invitable: input.invitable } : {}),
        name: input.name,
        rate_limit_per_user: input.rateLimitPerUser,
        type: input.type,
      },
    })
  }

  getGuild(guildId: string, options: RequestOptions = {}): Promise<DiscordGuild> {
    assertPositiveSnowflake(guildId, "Discord guild ID")
    return this.#request("get_guild", `/guilds/${guildId}`, options)
  }

  async #readStrictGuildResource<T>(
    operation: "get_current_application" | "get_current_user" | "get_guild" | "get_guild_member" | "get_guild_roles" | "get_channel_for_thread_discovery" | "get_active_threads_for_discovery" | "get_thread_membership_for_discovery" | "list_guild_member_export_page" | "list_guild_candidate_channels" | "get_guild_candidate_member" | "search_guild_candidate_members" | "get_guild_overview_metrics" | "list_guild_overview_members" | "list_guild_overview_channels" | "list_guild_overview_roles",
    route: string,
    diagnosticRoute: string,
    maxResponseBytes: number,
    options: RequestOptions,
    project: (body: unknown) => T,
    candidateMemberRead?: { absence?: DiscordApiError },
  ): Promise<T> {
    const captured = captureNativeRequestOptions(options)
    assertGuildOverviewNotAborted(captured)
    const result = await this.#request<T>(operation, route, {
      ...captured, diagnosticRoute, maxResponseBytes, expectedSuccessStatus: 200,
      ...(STRICT_RESOURCE_SINGLE_READS.has(operation) ? { automaticRateLimitRetry: false } : {}),
      ...(candidateMemberRead ? { candidateMemberRead } : {}),
      suppressFailureCause: true,
      projectStrictGuildRead: (body) => {
        assertGuildOverviewNotAborted(captured)
        return project(parseGuildOverviewJson(body))
      },
    })
    assertGuildOverviewNotAborted(captured)
    return result
  }

  #resourceIdentityClient(): Pick<ActiveMetadataReadClient, "getCurrentApplication" | "getCurrentUser"> {
    return Object.freeze({
      getCurrentApplication: (options: RequestOptions = {}) =>
        this.#readStrictGuildResource(
          "get_current_application",
          "/applications/@me",
          "/applications/@me",
          GUILD_OVERVIEW_LIMITS.guildResponseBytes,
          options,
          (body) => {
            const app = activeMetadataFields(body, ["id", "flags", "flags_new", "bot"])
            app.bot = activeMetadataFields(app.bot, ["id", "bot", "system"])
            return app
          },
        ),
      getCurrentUser: (options: RequestOptions = {}) =>
        this.#readStrictGuildResource(
          "get_current_user",
          "/users/@me",
          "/users/@me",
          GUILD_OVERVIEW_LIMITS.guildResponseBytes,
          options,
          (body) => activeMetadataFields(body, ["id", "bot", "system"]),
        ),
    })
  }

  prepareResourceIdentityClient(): Pick<ActiveMetadataReadClient, "getCurrentApplication" | "getCurrentUser"> {
    return this.#resourceIdentityClient()
  }

  prepareActiveMetadataClient(): ActiveMetadataReadClient {
    const id = canonicalGuildOverviewId
    const authorityBytes = GUILD_OVERVIEW_LIMITS.guildResponseBytes
    return Object.freeze<ActiveMetadataReadClient>({
      ...this.#resourceIdentityClient(),
      getGuild: (guild, options = {}) =>
        this.#readStrictGuildResource(
          "get_guild",
          `/guilds/${id(guild)}`,
          "/guilds/{guild.id}",
          authorityBytes,
          options,
          (body) => activeMetadataFields(body, ["id", "owner_id"]),
        ),
      getGuildMember: (guild, bot, options = {}) =>
        this.#readStrictGuildResource(
          "get_guild_member",
          `/guilds/${id(guild)}/members/${id(bot)}`,
          "/guilds/{guild.id}/members/{user.id}",
          authorityBytes,
          options,
          (body) => {
            const member = activeMetadataFields(body, [
              "user",
              "roles",
              "guild_id",
              "pending",
              "communication_disabled_until",
            ])
            member.user = activeMetadataFields(member.user, ["id", "bot", "system"])
            return member
          },
        ),
      getGuildRoles: (guild, options = {}) =>
        this.#readStrictGuildResource(
          "get_guild_roles",
          `/guilds/${id(guild)}/roles`,
          "/guilds/{guild.id}/roles",
          GUILD_OVERVIEW_LIMITS.roleResponseBytes,
          options,
          (body) => {
            if (
              !Array.isArray(body) || body.length > DISCORD_LIMITS.guildRoles
            ) throw new GuildOverviewEvidenceError()
            return body.map((row) => {
              const role = activeMetadataFields(row, [
                "id",
                "position",
                "permissions",
                "guild_id",
                "guildId",
                "guild",
              ])
              if (
                Object.hasOwn(role, "guild_id") && role.guild_id !== guild ||
                Object.hasOwn(role, "guildId") && role.guildId !== guild ||
                Object.hasOwn(role, "guild") && activeMetadataFields(role.guild, ["id"]).id !== guild
              ) throw new GuildOverviewEvidenceError()
              return { id: role.id, position: role.position, permissions: role.permissions }
            })
          },
        ),
      getChannelForThreadDiscovery: (parent, options = {}) =>
        this.#readStrictGuildResource(
          "get_channel_for_thread_discovery",
          `/channels/${id(parent)}`,
          "/channels/{channel.id}",
          THREAD_DISCOVERY_LIMITS.parentResponseBytes,
          options,
          (body) =>
            activeMetadataFields(body, ["id", "guild_id", "name", "type", "flags", "permission_overwrites"]),
        ),
      getActiveThreadsForDiscovery: (guild, options = {}) =>
        this.#readStrictGuildResource(
          "get_active_threads_for_discovery",
          `/guilds/${id(guild)}/threads/active`,
          "/guilds/{guild.id}/threads/active",
          THREAD_DISCOVERY_LIMITS.responseBytes,
          options,
          (body) => {
            const snapshot = activeMetadataFields(body, ["threads", "has_more", "members", "first_messages"])
            for (const key of ["members", "first_messages"]) {
              if (Object.hasOwn(snapshot, key) && !Array.isArray(snapshot[key])) throw new GuildOverviewEvidenceError()
              delete snapshot[key]
            }
            return snapshot
          },
        ),
      getThreadMembershipForDiscovery: (thread, bot, options = {}) =>
        this.#readStrictGuildResource(
          "get_thread_membership_for_discovery",
          `/channels/${id(thread)}/thread-members/${id(bot)}?with_member=false`,
          "/channels/{thread.id}/thread-members/{bot.id}",
          THREAD_DISCOVERY_LIMITS.parentResponseBytes,
          options,
          (body) => activeMetadataFields(body, ["id", "user_id", "flags", "join_timestamp"]),
        ),
    })
  }

  async listGuildCandidateChannels(guildId: string, options: RequestOptions = {}): Promise<DiscordChannel[]> {
    const id = canonicalGuildOverviewId(guildId)
    return this.#readStrictGuildResource(
      "list_guild_candidate_channels",
      `/guilds/${id}/channels`,
      "/guilds/{guild.id}/channels",
      GUILD_OVERVIEW_LIMITS.channelResponseBytes,
      options,
      (body) => projectCandidateChannels(body, id),
    )
  }
  async getGuildCandidateMember(
    guildId: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<CandidateMember | null> {
    const id = canonicalGuildOverviewId(guildId), user = canonicalGuildOverviewId(userId)
    const invocation: { absence?: DiscordApiError } = Object.create(null)
    try {
      return await this.#readStrictGuildResource(
        "get_guild_candidate_member",
        `/guilds/${id}/members/${user}`,
        "/guilds/{guild.id}/members/{user.id}",
        GUILD_OVERVIEW_LIMITS.memberResponseBytes,
        options,
        (body) => projectCandidateMember(body, id, user),
        invocation,
      )
    } catch (error) {
      if (invocation.absence && error === invocation.absence) return null
      throw error
    }
  }
  async searchGuildCandidateMembers(
    guildId: string,
    query: string,
    limit: number,
    options: RequestOptions = {},
  ): Promise<CandidateMember[]> {
    const id = canonicalGuildOverviewId(guildId), prefix = normalizeMemberDirectoryQuery(query)
    if (!Number.isInteger(limit) || limit < 1 || limit > CANDIDATE_LIMITS.members) {
      throw new RangeError("Discord member prefix limit is invalid")
    }
    const suffix = queryString({ query: prefix, limit })
    return this.#readStrictGuildResource(
      "search_guild_candidate_members",
      `/guilds/${id}/members/search${suffix}`,
      "/guilds/{guild.id}/members/search",
      GUILD_OVERVIEW_LIMITS.memberResponseBytes,
      options,
      (body) => projectCandidateMembers(body, id, limit),
    )
  }

  async getGuildOverviewMetrics(guildId: string, options: RequestOptions = {}): Promise<Readonly<GuildOverviewMetricsEvidence>> {
    const id = canonicalGuildOverviewId(guildId)
    return this.#readStrictGuildResource(
      "get_guild_overview_metrics", `/guilds/${id}?with_counts=true`, "/guilds/{guild.id}",
      GUILD_OVERVIEW_LIMITS.guildResponseBytes, options, body => projectGuildOverviewMetrics(body, id),
    )
  }

  async listGuildMemberExportPage(guildId: string, afterUserId: string | undefined, limit: number, options: RequestOptions = {}): Promise<readonly MemberExportRecord[]> {
    const id = canonicalGuildOverviewId(guildId)
    const after = afterUserId === undefined ? undefined : canonicalGuildOverviewId(afterUserId)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MEMBER_EXPORT_LIMITS.nativePage) throw new RangeError("Discord member export page limit is invalid")
    const query = new URLSearchParams({ limit: String(limit) })
    if (after !== undefined) query.set("after", after)
    return this.#readStrictGuildResource(
      "list_guild_member_export_page", `/guilds/${id}/members?${query}`, "/guilds/{guild.id}/members",
      GUILD_OVERVIEW_LIMITS.memberResponseBytes, options, raw => projectMemberExportPage(raw, id, after, limit),
    )
  }

  async listGuildOverviewMembers(guildId: string, afterUserId: string | undefined, options: RequestOptions = {}): Promise<readonly Readonly<GuildOverviewMemberEvidence>[]> {
    const id = canonicalGuildOverviewId(guildId)
    const after = afterUserId === undefined ? undefined : canonicalGuildOverviewId(afterUserId)
    const query = queryString({ after, limit: GUILD_OVERVIEW_LIMITS.memberPageSize })
    return this.#readStrictGuildResource(
      "list_guild_overview_members", `/guilds/${id}/members${query}`, "/guilds/{guild.id}/members",
      GUILD_OVERVIEW_LIMITS.memberResponseBytes, options, body => projectGuildOverviewMemberPage(body, after),
    )
  }

  async listGuildOverviewChannels(guildId: string, options: RequestOptions = {}): Promise<DiscordChannel[]> {
    const id = canonicalGuildOverviewId(guildId)
    return this.#readStrictGuildResource(
      "list_guild_overview_channels", `/guilds/${id}/channels`, "/guilds/{guild.id}/channels",
      GUILD_OVERVIEW_LIMITS.channelResponseBytes, options, body => projectGuildOverviewChannelInventory(body, id),
    )
  }

  async listGuildOverviewRoles(guildId: string, options: RequestOptions = {}): Promise<DiscordRole[]> {
    const id = canonicalGuildOverviewId(guildId)
    return this.#readStrictGuildResource(
      "list_guild_overview_roles", `/guilds/${id}/roles`, "/guilds/{guild.id}/roles",
      GUILD_OVERVIEW_LIMITS.roleResponseBytes, options, body => projectGuildOverviewRoleInventory(body, id),
    )
  }

  async getGuildSecurityEvidence(guildId: string, options: RequestOptions = {}): Promise<Readonly<GuildSecurityEvidence>> {
    const id = canonicalGuildSecurityAuditId(guildId)
    const captured = captureGuildSecurityAuditRequestOptions(options)
    assertGuildSecurityAuditNotAborted(captured)
    const response: unknown = await this.#request("get_guild_security_evidence", `/guilds/${id}?with_counts=true`, Object.assign(Object.create(null) as RequestParameters, {
      ...captured,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/guilds/{guild.id}",
      expectedSuccessStatus: 200,
      maxResponseBytes: GUILD_SECURITY_AUDIT_NATIVE_LIMITS.guildResponseBytes,
      responseFormat: "text",
      suppressFailureCause: true,
    }))
    assertGuildSecurityAuditNotAborted(captured)
    const result = projectGuildSecurityEvidence(parseGuildSecurityAuditNativeJson(response), id)
    assertGuildSecurityAuditNotAborted(captured)
    return result
  }

  async listGuildSecurityInvites(guildId: string, options: RequestOptions = {}): Promise<readonly Readonly<GuildSecurityInviteEvidence>[]> {
    const id = canonicalGuildSecurityAuditId(guildId)
    const captured = captureGuildSecurityAuditRequestOptions(options)
    assertGuildSecurityAuditNotAborted(captured)
    const response: unknown = await this.#request("list_guild_security_invites", `/guilds/${id}/invites`, Object.assign(Object.create(null) as RequestParameters, {
      ...captured,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/guilds/{guild.id}/invites",
      expectedSuccessStatus: 200,
      maxResponseBytes: GUILD_SECURITY_AUDIT_NATIVE_LIMITS.inviteResponseBytes,
      responseFormat: "text",
      suppressFailureCause: true,
    }))
    assertGuildSecurityAuditNotAborted(captured)
    const result = projectGuildSecurityInvites(parseGuildSecurityAuditNativeJson(response), id)
    assertGuildSecurityAuditNotAborted(captured)
    return result
  }

  async getGuildProfile(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildProfile> {
    assertPositiveSnowflake(guildId, "Discord guild profile guild ID")
    const response = await this.#request<unknown>(
      "get_guild_profile",
      `/guilds/${guildId}`,
      {
        ...options,
        suppressFailureCause: true,
      },
    )
    return projectGuildProfile(response, guildId)
  }

  async getGuildIncidentActions(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildIncidentState> {
    assertPositiveSnowflake(guildId, "Discord guild incident-action guild ID")
    const response = await this.#request<unknown>(
      "get_guild_incident_actions",
      `/guilds/${guildId}`,
      {
        ...options,
        suppressFailureCause: true,
      },
    )
    return projectGuildIncidentState(response, guildId)
  }

  async modifyGuildIncidentActions(
    guildId: string,
    input: ModifyGuildIncidentActionsInput,
    options: RequestOptions = {},
  ): Promise<DiscordGuildIncidentActions> {
    assertPositiveSnowflake(guildId, "Discord guild incident-action guild ID")
    const response = await this.#request<unknown>(
      "modify_guild_incident_actions",
      `/guilds/${guildId}/incident-actions`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: guildIncidentActionsBody(input),
        suppressFailureCause: true,
      },
    )
    return projectGuildIncidentMutationResponse(response)
  }

  async modifyGuildProfile(
    guildId: string,
    input: ModifyGuildProfileInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildProfile> {
    assertPositiveSnowflake(guildId, "Discord guild profile guild ID")
    assertModifyGuildProfileInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord guild profile audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_guild_profile",
      `/guilds/${guildId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: guildProfileBody(input),
        suppressFailureCause: true,
      },
    )
    return projectGuildProfile(response, guildId)
  }

  modifyGuildSettings(
    guildId: string,
    input: ModifyGuildSettingsInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuild> {
    return this.#modifyGuildSettings(guildId, input, auditReason, options, false)
  }

  modifyGuildSettingsForLocaleReview(
    guildId: string,
    input: ModifyGuildSettingsInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuild> {
    return this.#modifyGuildSettings(guildId, input, auditReason, options, true)
  }

  async #modifyGuildSettings(
    guildId: string,
    input: ModifyGuildSettingsInput,
    auditReason: string,
    options: RequestOptions,
    forceLocaleReview: boolean,
  ): Promise<DiscordGuild> {
    assertPositiveSnowflake(guildId, "Discord guild-settings guild ID")
    assertModifyGuildSettingsInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord guild-settings audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    return this.#request("modify_guild_settings", `/guilds/${guildId}`, {
      ...options,
      ...(forceLocaleReview || Object.hasOwn(input, "preferredLocale") ? {
        diagnosticRoute: "/guilds/{guild.id}",
        expectedSuccessStatus: 200,
        privateDiagnostics: GUILD_LOCALE_PRIVATE_DIAGNOSTICS,
      } : {}),
      auditReason,
      automaticRateLimitRetry: false,
      body: guildSettingsBody(input),
      suppressFailureCause: true,
    })
  }

  async getGuildFeatureEvidence(guildId: string, options: RequestOptions = {}): Promise<GuildFeatureGuildEvidence> {
    return this.#guildFeatureRequest(guildId, undefined, undefined, options)
  }

  async modifyGuildFeatures(guildId: string, input: ModifyGuildFeaturesInput, reviewReason: string, options: RequestOptions = {}): Promise<GuildFeatureGuildEvidence> {
    if (typeof reviewReason !== "string") throw new RangeError("Invalid guild feature review reason")
    encodeDiscordAuditReason(reviewReason)
    return this.#guildFeatureRequest(guildId, guildFeatureBody(input), reviewReason, options)
  }

  async #guildFeatureRequest(guildId: string, body: ReturnType<typeof guildFeatureBody> | undefined, auditReason: string | undefined, options: RequestOptions): Promise<GuildFeatureGuildEvidence> {
    assertGuildFeatureId(guildId)
    const captured = captureNativeRequestOptions(options)
    const response = await this.#request<unknown>(body ? "modify_guild_features" : "get_guild_feature_evidence", `/guilds/${guildId}`, {
      ...captured, ...(body ? { body } : {}), ...(auditReason !== undefined ? { auditReason } : {}), automaticRateLimitRetry: false,
      expectedSuccessStatus: 200, diagnosticRoute: "/guilds/{guild.id}", maxResponseBytes: GUILD_FEATURE_LIMITS.responseBytes,
      responseFormat: "text", suppressFailureCause: true,
    })
    if (captured.signal?.aborted || typeof response !== "string") throw new RangeError("Guild feature response unavailable")
    let payload: unknown
    try { payload = parseStrictConfigJson(response.endsWith("\n") ? response : `${response}\n`) } catch { throw new RangeError("Guild feature response unavailable") }
    const evidence = projectGuildFeatureEvidence(payload, guildId)
    if (body && !evidence.preserved.complete) throw new RangeError("Guild feature mutation response is incomplete")
    return evidence
  }

  async modifyGuildCommunity(
    guildId: string,
    input: ModifyGuildCommunityInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuild> {
    assertPositiveSnowflake(guildId, "Discord guild Community guild ID")
    assertModifyGuildCommunityInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord guild Community audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    return this.#request("modify_guild_community", `/guilds/${guildId}`, {
      ...options,
      auditReason,
      automaticRateLimitRetry: false,
      body: guildCommunityBody(input),
      suppressFailureCause: true,
    })
  }

  async getGuildOnboarding(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildOnboarding> {
    assertPositiveSnowflake(guildId, "Discord onboarding guild ID")
    const response = await this.#request<unknown>(
      "get_guild_onboarding",
      `/guilds/${guildId}/onboarding`,
      {
        ...options,
        suppressFailureCause: true,
      },
    )
    return projectGuildOnboarding(response, guildId)
  }

  async modifyGuildOnboarding(
    guildId: string,
    input: ModifyGuildOnboardingInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildOnboarding> {
    assertPositiveSnowflake(guildId, "Discord onboarding guild ID")
    assertModifyGuildOnboardingInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord onboarding audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_guild_onboarding",
      `/guilds/${guildId}/onboarding`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          default_channel_ids: input.defaultChannelIds,
          enabled: input.enabled,
          mode: input.mode,
          prompts: input.prompts.map((prompt) => ({
            id: prompt.id,
            in_onboarding: prompt.inOnboarding,
            options: prompt.options.map((option) => ({
              channel_ids: option.channelIds,
              description: option.description,
              emoji_animated: option.emoji?.animated ?? false,
              emoji_id: option.emoji?.id ?? null,
              emoji_name: option.emoji?.name ?? null,
              ...(option.id !== undefined ? { id: option.id } : {}),
              role_ids: option.roleIds,
              title: option.title,
            })),
            required: prompt.required,
            single_select: prompt.singleSelect,
            title: prompt.title,
            type: prompt.type,
          })),
        },
        suppressFailureCause: true,
      },
    )
    return projectGuildOnboarding(response, guildId)
  }

  async getGuildWelcomeScreen(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildWelcomeScreen | null> {
    assertPositiveSnowflake(guildId, "Discord Welcome Screen guild ID")
    try {
      const response = await this.#request<unknown>(
        "get_guild_welcome_screen",
        `/guilds/${guildId}/welcome-screen`,
        {
          ...options,
          suppressFailureCause: true,
        },
      )
      return projectGuildWelcomeScreen(response)
    } catch (error) {
      if (
        error instanceof DiscordApiError
        && error.status === 404
        && error.code === 10_069
      ) {
        return null
      }
      throw error
    }
  }

  async getGuildWidgetSettings(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildWidgetSettings> {
    assertPositiveSnowflake(guildId, "Discord widget-settings guild ID")
    const response = await this.#request<unknown>(
      "get_guild_widget_settings",
      `/guilds/${guildId}/widget`,
      {
        ...options,
        suppressFailureCause: true,
      },
    )
    return projectGuildWidgetSettings(response)
  }

  async modifyGuildWidgetSettings(
    guildId: string,
    input: ModifyGuildWidgetSettingsInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildWidgetSettings> {
    assertPositiveSnowflake(guildId, "Discord widget-settings guild ID")
    assertModifyGuildWidgetSettingsInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord widget-settings audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_guild_widget_settings",
      `/guilds/${guildId}/widget`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          channel_id: input.channelId,
          enabled: input.enabled,
        },
        suppressFailureCause: true,
      },
    )
    return projectGuildWidgetSettings(response)
  }

  async modifyGuildWelcomeScreen(
    guildId: string,
    input: ModifyGuildWelcomeScreenInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildWelcomeScreen> {
    assertPositiveSnowflake(guildId, "Discord Welcome Screen guild ID")
    assertModifyGuildWelcomeScreenInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord Welcome Screen audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_guild_welcome_screen",
      `/guilds/${guildId}/welcome-screen`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          description: input.description,
          enabled: input.enabled,
          welcome_channels: input.welcomeChannels.map((channel) => ({
            channel_id: channel.channelId,
            description: channel.description,
            emoji_id: channel.emojiId,
            emoji_name: channel.emojiName,
          })),
        },
        suppressFailureCause: true,
      },
    )
    return projectGuildWelcomeScreen(response)
  }

  getGuildAuditLog(
    guildId: string,
    options: GuildAuditLogPageOptions = {},
  ): Promise<DiscordGuildAuditLog> {
    if (
      typeof guildId !== "string"
      || !DISCORD_SNOWFLAKE_PATTERN.test(guildId)
      || BigInt(guildId) < 1n
      || BigInt(guildId) > DISCORD_SNOWFLAKE_MAX
    ) {
      throw new RangeError("Discord guild audit-log guild ID must be a snowflake")
    }
    for (const [name, value, allowZero] of [
      ["actor user ID", options.actorUserId, false],
      ["after cursor", options.after, true],
      ["before cursor", options.before, false],
    ] as const) {
      if (
        value !== undefined
        && (
          typeof value !== "string"
          || !DISCORD_SNOWFLAKE_PATTERN.test(value)
          || BigInt(value) > DISCORD_SNOWFLAKE_MAX
          || (allowZero ? BigInt(value) < 0n : BigInt(value) < 1n)
        )
      ) {
        throw new RangeError(`Discord guild audit-log ${name} must be a snowflake`)
      }
    }
    if (options.targetId !== undefined) {
      assertPositiveSnowflake(options.targetId, "Discord guild audit-log target ID")
      if (BigInt(options.targetId).toString() !== options.targetId) throw new RangeError("Discord guild audit-log target ID must be canonical")
    }
    assertExclusiveCursors({ after: options.after, before: options.before })
    assertBoundedLimit(
      options.limit,
      AUDIT_LOG_LIMITS.responseEntries,
      "Discord guild audit-log page limit",
    )
    if (
      options.actionType !== undefined
      && (
        !Number.isSafeInteger(options.actionType)
        || options.actionType < 1
      )
    ) {
      throw new RangeError("Discord guild audit-log action type must be a positive safe integer")
    }
    const route = `/guilds/${guildId}/audit-logs${queryString({
      action_type: options.actionType,
      after: options.after,
      before: options.before,
      limit: options.limit,
      target_id: options.targetId,
      user_id: options.actorUserId,
    })}`
    return this.#request("get_guild_audit_log", route, options)
  }

  getGuildMember(
    guildId: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildMember> {
    assertPositiveSnowflake(guildId, "Discord guild member guild ID")
    assertPositiveSnowflake(userId, "Discord guild member user ID")
    return this.#request("get_guild_member", `/guilds/${guildId}/members/${userId}`, options)
  }

  async getCurrentStageVoiceState(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(guildId, "Discord current Stage guild ID")
    const capturedOptions = captureStageParticipantRequestOptions(options)
    assertStageParticipantNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_current_stage_voice_state", `/guilds/${guildId}/voice-states/@me`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/voice-states/@me",
        expectedSuccessStatus: 200,
        maxResponseBytes: STAGE_PARTICIPANT_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    assertStageParticipantNotAborted(capturedOptions)
    try {
      const captured = captureStageParticipantData(response)
      if (!captured || typeof captured !== "object" || Array.isArray(captured)) throw new RangeError()
      return captured
    } catch {
      throw new DiscordTransportError("Discord current Stage response evidence is unavailable", "discord-client-error")
    }
  }

  async setCurrentStageState(
    guildId: string,
    input: SetCurrentStageStateInput,
    options: RequestOptions = {},
  ): Promise<void> {
    const capturedInput = capturedCurrentStageStateInput(input)
    const body: { channel_id: string; suppress?: boolean; request_to_speak_timestamp?: string | null } = { channel_id: capturedInput.channelId }
    if (Object.hasOwn(capturedInput, "suppressed")) body.suppress = capturedInput.suppressed as boolean
    if (Object.hasOwn(capturedInput, "requestToSpeakTimestamp")) body.request_to_speak_timestamp = capturedInput.requestToSpeakTimestamp as string | null
    assertCanonicalPositiveSnowflake(guildId, "Discord current Stage guild ID")
    const capturedOptions = captureStageParticipantRequestOptions(options)
    assertStageParticipantNotAborted(capturedOptions)
    await this.#request<void>(
      "set_current_stage_state", `/guilds/${guildId}/voice-states/@me`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        body,
        diagnosticRoute: "/guilds/{guild.id}/voice-states/@me",
        expectedSuccessStatus: 204,
        requireEmptySuccessBody: true,
        maxResponseBytes: STAGE_PARTICIPANT_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    assertStageParticipantNotAborted(capturedOptions)
  }

  async getStageParticipantVoiceState(
    guildId: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(guildId, "Discord Stage participant guild ID")
    assertCanonicalPositiveSnowflake(userId, "Discord Stage participant user ID")
    const capturedOptions = captureStageParticipantRequestOptions(options)
    assertStageParticipantNotAborted(capturedOptions)
    const response = await this.#request<unknown>(
      "get_stage_participant_voice_state", `/guilds/${guildId}/voice-states/${userId}`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/voice-states/{user.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: STAGE_PARTICIPANT_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    assertStageParticipantNotAborted(capturedOptions)
    try {
      const captured = captureStageParticipantData(response)
      if (!captured || typeof captured !== "object" || Array.isArray(captured)) throw new RangeError()
      return captured
    } catch {
      throw new DiscordTransportError("Discord Stage participant response evidence is unavailable", "discord-client-error")
    }
  }

  async setStageParticipantSuppressed(
    guildId: string,
    userId: string,
    input: SetStageParticipantSuppressedInput,
    options: RequestOptions = {},
  ): Promise<void> {
    const capturedInput = capturedStageParticipantSuppressionInput(input)
    const capturedOptions = captureStageParticipantRequestOptions(options)
    assertCanonicalPositiveSnowflake(guildId, "Discord Stage participant guild ID")
    assertCanonicalPositiveSnowflake(userId, "Discord Stage participant user ID")
    assertStageParticipantNotAborted(capturedOptions)
    await this.#request<void>(
      "set_stage_participant_suppressed", `/guilds/${guildId}/voice-states/${userId}`, {
        ...capturedOptions,
        automaticRateLimitRetry: false,
        body: { channel_id: capturedInput.channelId, suppress: capturedInput.suppressed },
        diagnosticRoute: "/guilds/{guild.id}/voice-states/{user.id}",
        expectedSuccessStatus: 204,
        requireEmptySuccessBody: true,
        maxResponseBytes: STAGE_PARTICIPANT_LIMITS.responseBytes,
        suppressFailureCause: true,
      },
    )
    assertStageParticipantNotAborted(capturedOptions)
  }

  async getGuildVoiceState(
    guildId: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<DiscordVoiceStateSummary> {
    assertPositiveSnowflake(guildId, "Discord member voice guild ID")
    assertPositiveSnowflake(userId, "Discord member voice user ID")
    const response = await this.#request<unknown>(
      "get_guild_voice_state",
      `/guilds/${guildId}/voice-states/${userId}`,
      {
        ...options,
        diagnosticRoute: "/guilds/{guild.id}/voice-states/{user.id}",
        suppressFailureCause: true,
      },
    )
    return projectVoiceState(response, guildId, userId)
  }

  async getCurrentUserVoiceState(
    guildId: string,
    botId: string,
    options: RequestOptions = {},
  ): Promise<DiscordVoiceStateSummary> {
    assertPositiveSnowflake(guildId, "Discord current-user voice guild ID")
    assertPositiveSnowflake(botId, "Discord current-user voice bot ID")
    const response = await this.#request<unknown>(
      "get_current_user_voice_state",
      `/guilds/${guildId}/voice-states/@me`,
      {
        ...options,
        diagnosticRoute: "/guilds/{guild.id}/voice-states/@me",
        suppressFailureCause: true,
      },
    )
    return projectVoiceState(response, guildId, botId)
  }

  listGuildMembers(
    guildId: string,
    options: GuildMemberPageOptions = {},
  ): Promise<DiscordGuildMember[]> {
    assertPositiveSnowflake(guildId, "Discord member-directory guild ID")
    if (options.after !== undefined) {
      assertPositiveSnowflake(options.after, "Discord member-directory after cursor")
    }
    assertBoundedLimit(
      options.limit,
      MEMBER_DIRECTORY_LIMITS.listPage,
      "Discord member-directory list limit",
    )
    const route = `/guilds/${guildId}/members${queryString({
      after: options.after,
      limit: options.limit,
    })}`
    return this.#request("list_guild_members", route, options)
  }

  searchGuildMembers(
    guildId: string,
    options: GuildMemberSearchOptions,
  ): Promise<DiscordGuildMember[]> {
    assertPositiveSnowflake(guildId, "Discord member-directory guild ID")
    if (
      typeof options.query !== "string"
      || options.query.trim() !== options.query
      || options.query.length < MEMBER_DIRECTORY_LIMITS.queryMinimumCharacters
      || options.query.length > MEMBER_DIRECTORY_LIMITS.queryCharacters
      || /[\u0000-\u001F\u007F]/u.test(options.query)
    ) {
      throw new RangeError(
        `Discord member-directory query must contain ${MEMBER_DIRECTORY_LIMITS.queryMinimumCharacters}-${MEMBER_DIRECTORY_LIMITS.queryCharacters} trimmed characters without controls`,
      )
    }
    try {
      encodeURIComponent(options.query)
    } catch {
      throw new RangeError("Discord member-directory query must contain valid Unicode")
    }
    assertBoundedLimit(
      options.limit,
      MEMBER_DIRECTORY_LIMITS.searchPage,
      "Discord member-directory search limit",
    )
    const route = `/guilds/${guildId}/members/search${queryString({
      limit: options.limit,
      query: options.query,
    })}`
    return this.#request("search_guild_members", route, options)
  }

  getGuildRoles(guildId: string, options: RequestOptions = {}): Promise<DiscordRole[]> {
    return this.#request("get_guild_roles", `/guilds/${guildId}/roles`, options)
  }

  getGuildRole(
    guildId: string,
    roleId: string,
    options: RequestOptions = {},
  ): Promise<DiscordRole> {
    if (
      !DISCORD_SNOWFLAKE_PATTERN.test(guildId)
      || !DISCORD_SNOWFLAKE_PATTERN.test(roleId)
    ) {
      throw new RangeError("Discord exact role lookup requires snowflake IDs")
    }
    return this.#request(
      "get_guild_role",
      `/guilds/${guildId}/roles/${roleId}`,
      options,
    )
  }

  async getGuildRoleMemberCounts(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildRoleMemberCounts> {
    assertPositiveSnowflake(guildId, "Discord role member-count guild ID")
    const response = await this.#request<unknown>(
      "get_guild_role_member_counts",
      `/guilds/${guildId}/roles/member-counts`,
      { ...options, suppressFailureCause: true },
    )
    return projectGuildRoleMemberCounts(response)
  }

  async deleteGuildRole(
    guildId: string,
    roleId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord role-deletion guild ID")
    assertPositiveSnowflake(roleId, "Discord role-deletion role ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "delete_guild_role",
      `/guilds/${guildId}/roles/${roleId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/roles/{role.id}",
        expectedSuccessStatus: 204,
        suppressFailureCause: true,
      },
    )
  }

  async listApplicationEmojis(
    applicationId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationEmojiInventory> {
    assertPositiveSnowflake(applicationId, "Discord application emoji application ID")
    const response = await this.#request<unknown>(
      "list_application_emojis",
      `/applications/${applicationId}/emojis`,
      options,
    )
    if (!response || typeof response !== "object" || Array.isArray(response)) {
      throw applicationEmojiEvidenceError()
    }
    const record = response as Record<string, unknown>
    if (
      !Array.isArray(record.items)
      || record.items.length > DISCORD_LIMITS.applicationEmojis
    ) {
      throw applicationEmojiEvidenceError()
    }
    return {
      items: record.items.map(projectApplicationEmoji),
      unknownFieldCount: countUnknownFields(
        record,
        APPLICATION_EMOJI_INVENTORY_KEYS,
      ),
    }
  }

  async getApplicationEmoji(
    applicationId: string,
    emojiId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationEmojiSummary> {
    assertPositiveSnowflake(applicationId, "Discord application emoji application ID")
    assertPositiveSnowflake(emojiId, "Discord application emoji ID")
    const response = await this.#request<unknown>(
      "get_application_emoji",
      `/applications/${applicationId}/emojis/${emojiId}`,
      options,
    )
    return projectApplicationEmoji(response)
  }

  async createApplicationEmoji(
    applicationId: string,
    input: CreateApplicationEmojiInput,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationEmojiSummary> {
    assertPositiveSnowflake(applicationId, "Discord application emoji application ID")
    assertCreateApplicationEmojiInput(input)
    const mediaType = EMOJI_FORMAT_MEDIA_TYPES[input.format]
    const image = `data:${mediaType};base64,${Buffer.from(input.bytes).toString("base64")}`
    const response = await this.#request<unknown>(
      "create_application_emoji",
      `/applications/${applicationId}/emojis`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: { image, name: input.name },
      },
    )
    return projectApplicationEmoji(response)
  }

  async modifyApplicationEmoji(
    applicationId: string,
    emojiId: string,
    input: ModifyApplicationEmojiInput,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationEmojiSummary> {
    assertPositiveSnowflake(applicationId, "Discord application emoji application ID")
    assertPositiveSnowflake(emojiId, "Discord application emoji ID")
    assertModifyApplicationEmojiInput(input)
    const response = await this.#request<unknown>(
      "modify_application_emoji",
      `/applications/${applicationId}/emojis/${emojiId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: { name: input.name },
      },
    )
    return projectApplicationEmoji(response)
  }

  async deleteApplicationEmoji(
    applicationId: string,
    emojiId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(applicationId, "Discord application emoji application ID")
    assertPositiveSnowflake(emojiId, "Discord application emoji ID")
    await this.#request<void>(
      "delete_application_emoji",
      `/applications/${applicationId}/emojis/${emojiId}`,
      { ...options, automaticRateLimitRetry: false },
    )
  }

  async listGuildEmojiEligibility(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildEmojiEligibility[]> {
    assertPositiveSnowflake(guildId, "Discord guild emoji guild ID")
    const response = await this.#request<unknown>(
      "list_guild_emojis",
      `/guilds/${guildId}/emojis`,
      options,
    )
    if (!Array.isArray(response) || response.length > DISCORD_LIMITS.guildEmojis) {
      throw channelMetadataEvidenceError()
    }
    const seen = new Set<string>()
    return response.map((candidate) => {
      try {
        if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new RangeError("emoji")
        const record = candidate as Record<string, unknown>
        assertPositiveSnowflake(record.id as string, "Discord emoji ID")
        if (seen.has(record.id as string) || typeof record.available !== "boolean"
          || typeof record.managed !== "boolean" || !Array.isArray(record.roles)
          || record.roles.length > DISCORD_LIMITS.guildRoles
          || new Set(record.roles).size !== record.roles.length) throw new RangeError("eligibility")
        for (const roleId of record.roles) assertPositiveSnowflake(roleId as string, "Discord emoji role ID")
        seen.add(record.id as string)
        return { id: record.id as string, available: record.available, managed: record.managed, roleIds: [...record.roles] as string[] }
      } catch (error) {
        throw channelMetadataEvidenceError({ cause: error })
      }
    })
  }

  async listGuildEmojis(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildEmojiSummary[]> {
    assertPositiveSnowflake(guildId, "Discord guild emoji guild ID")
    const response = await this.#request<unknown>(
      "list_guild_emojis",
      `/guilds/${guildId}/emojis`,
      options,
    )
    if (!Array.isArray(response) || response.length > DISCORD_LIMITS.guildEmojis) {
      throw new GuildExpressionEvidenceError("Discord returned an invalid guild emoji inventory")
    }
    return response.map(projectGuildEmoji)
  }

  async getGuildEmoji(
    guildId: string,
    emojiId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildEmojiSummary> {
    assertPositiveSnowflake(guildId, "Discord guild emoji guild ID")
    assertPositiveSnowflake(emojiId, "Discord guild emoji ID")
    const response = await this.#request<unknown>(
      "get_guild_emoji",
      `/guilds/${guildId}/emojis/${emojiId}`,
      options,
    )
    return projectGuildEmoji(response)
  }

  async createGuildEmoji(
    guildId: string,
    input: CreateGuildEmojiInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildEmojiSummary> {
    assertPositiveSnowflake(guildId, "Discord guild emoji guild ID")
    assertCreateGuildEmojiInput(input)
    encodeDiscordAuditReason(auditReason)
    const mediaType = EMOJI_FORMAT_MEDIA_TYPES[input.format]
    const image = `data:${mediaType};base64,${Buffer.from(input.bytes).toString("base64")}`
    const response = await this.#request<unknown>(
      "create_guild_emoji",
      `/guilds/${guildId}/emojis`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          image,
          name: input.name,
          roles: input.roleIds,
        },
      },
    )
    return projectGuildEmoji(response)
  }

  async modifyGuildEmoji(
    guildId: string,
    emojiId: string,
    input: ModifyGuildEmojiInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildEmojiSummary> {
    assertPositiveSnowflake(guildId, "Discord guild emoji guild ID")
    assertPositiveSnowflake(emojiId, "Discord guild emoji ID")
    assertModifyGuildEmojiInput(input)
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_guild_emoji",
      `/guilds/${guildId}/emojis/${emojiId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.roleIds !== undefined ? { roles: input.roleIds } : {}),
        },
      },
    )
    return projectGuildEmoji(response)
  }

  async deleteGuildEmoji(
    guildId: string,
    emojiId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord guild emoji guild ID")
    assertPositiveSnowflake(emojiId, "Discord guild emoji ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "delete_guild_emoji",
      `/guilds/${guildId}/emojis/${emojiId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
      },
    )
  }

  async listGuildStickers(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildStickerSummary[]> {
    assertPositiveSnowflake(guildId, "Discord guild sticker guild ID")
    const response = await this.#request<unknown>(
      "list_guild_stickers",
      `/guilds/${guildId}/stickers`,
      options,
    )
    if (!Array.isArray(response) || response.length > DISCORD_LIMITS.guildStickers) {
      throw new GuildExpressionEvidenceError("Discord returned an invalid guild sticker inventory")
    }
    return response.map((sticker) => projectGuildSticker(sticker, guildId))
  }

  async getGuildSticker(
    guildId: string,
    stickerId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildStickerSummary> {
    assertPositiveSnowflake(guildId, "Discord guild sticker guild ID")
    assertPositiveSnowflake(stickerId, "Discord guild sticker ID")
    const response = await this.#request<unknown>(
      "get_guild_sticker",
      `/guilds/${guildId}/stickers/${stickerId}`,
      options,
    )
    return projectGuildSticker(response, guildId)
  }

  async createGuildSticker(
    guildId: string,
    input: CreateGuildStickerInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildStickerSummary> {
    assertPositiveSnowflake(guildId, "Discord guild sticker guild ID")
    assertCreateGuildStickerInput(input)
    encodeDiscordAuditReason(auditReason)
    const upload = STICKER_FORMAT_UPLOADS[input.format]
    const form = new FormData()
    form.set("name", input.name)
    form.set("description", input.description)
    form.set("tags", input.tags)
    form.set(
      "file",
      new Blob([Uint8Array.from(input.bytes)], { type: upload.mediaType }),
      `sticker.${upload.extension}`,
    )
    const response = await this.#request<unknown>(
      "create_guild_sticker",
      `/guilds/${guildId}/stickers`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        multipartBody: form,
      },
    )
    return projectGuildSticker(response, guildId)
  }

  async modifyGuildSticker(
    guildId: string,
    stickerId: string,
    input: ModifyGuildStickerInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildStickerSummary> {
    assertPositiveSnowflake(guildId, "Discord guild sticker guild ID")
    assertPositiveSnowflake(stickerId, "Discord guild sticker ID")
    assertModifyGuildStickerInput(input)
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_guild_sticker",
      `/guilds/${guildId}/stickers/${stickerId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.tags !== undefined ? { tags: input.tags } : {}),
        },
      },
    )
    return projectGuildSticker(response, guildId)
  }

  async deleteGuildSticker(
    guildId: string,
    stickerId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord guild sticker guild ID")
    assertPositiveSnowflake(stickerId, "Discord guild sticker ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "delete_guild_sticker",
      `/guilds/${guildId}/stickers/${stickerId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
      },
    )
  }

  async listDefaultSoundboardSounds(
    options: RequestOptions = {},
  ): Promise<DiscordSoundboardSoundSummary[]> {
    const response = await this.#request<unknown>(
      "list_default_soundboard_sounds",
      "/soundboard-default-sounds",
      options,
    )
    if (!Array.isArray(response) || response.length > DISCORD_LIMITS.soundboardSounds) {
      throw new SoundboardEvidenceError(
        "Discord returned an invalid default soundboard inventory",
      )
    }
    const sounds = response.map((sound) => projectSoundboardSound(sound, null))
    if (new Set(sounds.map((sound) => sound.id)).size !== sounds.length) {
      throw new SoundboardEvidenceError(
        "Discord returned duplicate default soundboard sound IDs",
      )
    }
    return sounds.sort((left, right) => {
      const leftId = BigInt(left.id)
      const rightId = BigInt(right.id)
      return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
    })
  }

  async listGuildSoundboardSounds(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordSoundboardSoundSummary[]> {
    assertPositiveSnowflake(guildId, "Discord soundboard guild ID")
    const response = await this.#request<unknown>(
      "list_guild_soundboard_sounds",
      `/guilds/${guildId}/soundboard-sounds`,
      options,
    )
    if (
      !response
      || typeof response !== "object"
      || Array.isArray(response)
      || !Array.isArray((response as Record<string, unknown>).items)
      || ((response as Record<string, unknown>).items as unknown[]).length
        > DISCORD_LIMITS.soundboardSounds
      || Object.keys(response).some((key) => key !== "items")
    ) {
      throw new SoundboardEvidenceError(
        "Discord returned an invalid guild soundboard inventory",
      )
    }
    const sounds = ((response as Record<string, unknown>).items as unknown[])
      .map((sound) => projectSoundboardSound(sound, guildId))
    if (new Set(sounds.map((sound) => sound.id)).size !== sounds.length) {
      throw new SoundboardEvidenceError(
        "Discord returned duplicate guild soundboard sound IDs",
      )
    }
    return sounds.sort((left, right) => {
      const leftId = BigInt(left.id)
      const rightId = BigInt(right.id)
      return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
    })
  }

  async getGuildSoundboardSound(
    guildId: string,
    soundId: string,
    options: RequestOptions = {},
  ): Promise<DiscordSoundboardSoundSummary> {
    assertPositiveSnowflake(guildId, "Discord soundboard guild ID")
    assertPositiveSnowflake(soundId, "Discord soundboard sound ID")
    const response = await this.#request<unknown>(
      "get_guild_soundboard_sound",
      `/guilds/${guildId}/soundboard-sounds/${soundId}`,
      options,
    )
    const sound = projectSoundboardSound(response, guildId)
    if (sound.id !== soundId) {
      throw new SoundboardEvidenceError(
        "Discord returned another soundboard sound for an exact lookup",
      )
    }
    return sound
  }

  async sendSoundboardSound(
    channelId: string,
    soundId: string,
    sourceGuildId: string | undefined,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(channelId, "Discord soundboard playback channel ID")
    assertPositiveSnowflake(soundId, "Discord soundboard playback sound ID")
    if (sourceGuildId !== undefined) {
      assertPositiveSnowflake(
        sourceGuildId,
        "Discord soundboard playback source guild ID",
      )
    }
    await this.#request<void>(
      "send_soundboard_sound",
      `/channels/${channelId}/send-soundboard-sound`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          sound_id: soundId,
          ...(sourceGuildId === undefined
            ? {}
            : { source_guild_id: sourceGuildId }),
        },
        diagnosticRoute: "/channels/{channel.id}/send-soundboard-sound",
        expectedSuccessStatus: 204,
        suppressFailureCause: true,
      },
    )
  }

  async createGuildSoundboardSound(
    guildId: string,
    input: CreateGuildSoundboardSoundInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordSoundboardSoundSummary> {
    assertPositiveSnowflake(guildId, "Discord soundboard guild ID")
    assertCreateGuildSoundboardSoundInput(input)
    encodeDiscordAuditReason(auditReason)
    const mediaType = SOUNDBOARD_FORMAT_MEDIA_TYPES[input.format]
    const sound = `data:${mediaType};base64,${Buffer.from(input.bytes).toString("base64")}`
    const response = await this.#request<unknown>(
      "create_guild_soundboard_sound",
      `/guilds/${guildId}/soundboard-sounds`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          emoji_id: input.emojiId,
          emoji_name: input.emojiName,
          name: input.name,
          sound,
          volume: input.volume,
        },
      },
    )
    return projectSoundboardSound(response, guildId)
  }

  async modifyGuildSoundboardSound(
    guildId: string,
    soundId: string,
    input: ModifyGuildSoundboardSoundInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordSoundboardSoundSummary> {
    assertPositiveSnowflake(guildId, "Discord soundboard guild ID")
    assertPositiveSnowflake(soundId, "Discord soundboard sound ID")
    assertModifyGuildSoundboardSoundInput(input)
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_guild_soundboard_sound",
      `/guilds/${guildId}/soundboard-sounds/${soundId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          ...(input.emojiId !== undefined ? { emoji_id: input.emojiId } : {}),
          ...(input.emojiName !== undefined ? { emoji_name: input.emojiName } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.volume !== undefined ? { volume: input.volume } : {}),
        },
      },
    )
    const sound = projectSoundboardSound(response, guildId)
    if (sound.id !== soundId) {
      throw new SoundboardEvidenceError(
        "Discord returned another soundboard sound after an exact update",
      )
    }
    return sound
  }

  async deleteGuildSoundboardSound(
    guildId: string,
    soundId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord soundboard guild ID")
    assertPositiveSnowflake(soundId, "Discord soundboard sound ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "delete_guild_soundboard_sound",
      `/guilds/${guildId}/soundboard-sounds/${soundId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
      },
    )
  }

  async listGuildAutoModerationRules(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordAutoModerationRuleSummary[]> {
    assertPositiveSnowflake(guildId, "Discord AutoMod guild ID")
    const response = await this.#request<unknown>(
      "list_guild_auto_moderation_rules",
      `/guilds/${guildId}/auto-moderation/rules`,
      options,
    )
    if (
      !Array.isArray(response)
      || response.length > DISCORD_LIMITS.autoModerationRules
    ) {
      throw new AutoModerationEvidenceError(
        "Discord returned an invalid AutoMod rule inventory",
      )
    }
    const rules = response.map((rule) => projectGuildAutoModerationRule(rule, guildId))
    if (new Set(rules.map((rule) => rule.id)).size !== rules.length) {
      throw new AutoModerationEvidenceError(
        "Discord returned duplicate AutoMod rule IDs",
      )
    }
    return rules.sort((left, right) => {
      const leftId = BigInt(left.id)
      const rightId = BigInt(right.id)
      return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
    })
  }

  async getGuildAutoModerationRule(
    guildId: string,
    ruleId: string,
    options: RequestOptions = {},
  ): Promise<DiscordAutoModerationRuleSummary> {
    assertPositiveSnowflake(guildId, "Discord AutoMod guild ID")
    assertPositiveSnowflake(ruleId, "Discord AutoMod rule ID")
    const response = await this.#request<unknown>(
      "get_guild_auto_moderation_rule",
      `/guilds/${guildId}/auto-moderation/rules/${ruleId}`,
      options,
    )
    const rule = projectGuildAutoModerationRule(response, guildId)
    if (rule.id !== ruleId) {
      throw new AutoModerationEvidenceError(
        "Discord returned another AutoMod rule for an exact lookup",
      )
    }
    return rule
  }

  async createGuildAutoModerationRule(
    guildId: string,
    input: CreateGuildAutoModerationRuleInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordAutoModerationRuleSummary> {
    assertPositiveSnowflake(guildId, "Discord AutoMod guild ID")
    assertCreateGuildAutoModerationRuleInput(input)
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "create_guild_auto_moderation_rule",
      `/guilds/${guildId}/auto-moderation/rules`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          actions: input.actions.map(autoModerationActionBody),
          enabled: false,
          event_type: autoModerationEventType(input.trigger),
          exempt_channels: input.exemptChannelIds,
          exempt_roles: input.exemptRoleIds,
          name: input.name,
          trigger_metadata: autoModerationTriggerMetadataBody(input.trigger),
          trigger_type: input.trigger.type,
        },
      },
    )
    return projectGuildAutoModerationRule(response, guildId)
  }

  async modifyGuildAutoModerationRule(
    guildId: string,
    ruleId: string,
    input: ModifyGuildAutoModerationRuleInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordAutoModerationRuleSummary> {
    assertPositiveSnowflake(guildId, "Discord AutoMod guild ID")
    assertPositiveSnowflake(ruleId, "Discord AutoMod rule ID")
    assertModifyGuildAutoModerationRuleInput(input)
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_guild_auto_moderation_rule",
      `/guilds/${guildId}/auto-moderation/rules/${ruleId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          ...(input.actions !== undefined
            ? { actions: input.actions.map(autoModerationActionBody) }
            : {}),
          ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
          ...(input.exemptChannelIds !== undefined
            ? { exempt_channels: input.exemptChannelIds }
            : {}),
          ...(input.exemptRoleIds !== undefined
            ? { exempt_roles: input.exemptRoleIds }
            : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.trigger !== undefined
            ? { trigger_metadata: autoModerationTriggerMetadataBody(input.trigger) }
            : {}),
        },
      },
    )
    const rule = projectGuildAutoModerationRule(response, guildId)
    if (rule.id !== ruleId) {
      throw new AutoModerationEvidenceError(
        "Discord returned another AutoMod rule after an exact update",
      )
    }
    return rule
  }

  async deleteGuildAutoModerationRule(
    guildId: string,
    ruleId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord AutoMod guild ID")
    assertPositiveSnowflake(ruleId, "Discord AutoMod rule ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "delete_guild_auto_moderation_rule",
      `/guilds/${guildId}/auto-moderation/rules/${ruleId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
      },
    )
  }

  async listGuildScheduledEvents(
    guildId: string,
    options: ScheduledEventReadOptions = {},
  ): Promise<DiscordScheduledEventSummary[]> {
    assertPositiveSnowflake(guildId, "Discord scheduled event guild ID")
    if (
      options.includeSubscriberCount !== undefined
      && typeof options.includeSubscriberCount !== "boolean"
    ) {
      throw new RangeError(
        "Discord scheduled event subscriber-count option must be a boolean",
      )
    }
    const includeSubscriberCount = options.includeSubscriberCount === true
    const response = await this.#request<unknown>(
      "list_guild_scheduled_events",
      `/guilds/${guildId}/scheduled-events${queryString({
        with_user_count: includeSubscriberCount ? true : undefined,
      })}`,
      options.signal ? { signal: options.signal } : {},
    )
    if (
      !Array.isArray(response)
      || response.length > DISCORD_LIMITS.scheduledEvents
    ) {
      throw new ScheduledEventEvidenceError(
        "Discord returned an invalid scheduled event inventory",
      )
    }
    const events = response.map((event) => projectGuildScheduledEvent(
      event,
      guildId,
      includeSubscriberCount,
    ))
    if (new Set(events.map((event) => event.id)).size !== events.length) {
      throw new ScheduledEventEvidenceError(
        "Discord returned duplicate scheduled event IDs",
      )
    }
    return events
  }

  async listGuildScheduledEventUsers(
    guildId: string,
    eventId: string,
    options: ScheduledEventUserPageOptions = {},
  ): Promise<DiscordScheduledEventUserSummary[]> {
    assertPositiveSnowflake(guildId, "Discord scheduled event guild ID")
    assertPositiveSnowflake(eventId, "Discord scheduled event ID")
    if (options.after !== undefined) {
      assertPositiveSnowflake(options.after, "Discord scheduled event user cursor")
    }
    assertBoundedLimit(
      options.limit,
      DISCORD_LIMITS.scheduledEventUsers,
      "Discord scheduled event user page limit",
    )
    const limit = options.limit ?? CONNECTOR_LIMITS.scheduledEventUserPageDefault
    const response = await this.#request<unknown>(
      "list_guild_scheduled_event_users",
      `/guilds/${guildId}/scheduled-events/${eventId}/users${queryString({
        after: options.after,
        limit,
        with_member: false,
      })}`,
      options.signal ? { signal: options.signal } : {},
    )
    if (!Array.isArray(response) || response.length > limit) {
      throw new ScheduledEventEvidenceError(
        "Discord returned an invalid bounded scheduled event user page",
      )
    }
    const users = response.map((value) => projectGuildScheduledEventUser(value, eventId))
    let previousId = options.after === undefined ? 0n : BigInt(options.after)
    for (const user of users) {
      const userId = BigInt(user.userId)
      if (userId <= previousId) {
        throw new ScheduledEventEvidenceError(
          "Discord returned unordered or duplicate scheduled event user identities",
        )
      }
      previousId = userId
    }
    return users
  }

  async getStageInstanceForAssociation(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<RawStageAssociationObservation> {
    assertCanonicalPositiveSnowflake(channelId, "Discord Stage channel ID")
    const captured = captureStageAssociationRequestOptions(options)
    assertStageAssociationNotAborted(captured)
    let response: unknown
    try {
      response = await this.#request<unknown>(
        "get_stage_instance_for_association", `/stage-instances/${channelId}`, {
          ...captured,
          diagnosticRoute: "/stage-instances/{channel.id}",
          expectedSuccessStatus: 200,
          maxResponseBytes: STAGE_ASSOCIATION_LIMITS.stageResponseBytes,
          suppressFailureCause: true,
        },
      )
    } catch (error) {
      assertStageAssociationNotAborted(captured)
      if (error instanceof DiscordApiError && error.status === 404
        && error.code === STAGE_ASSOCIATION_UNKNOWN_INSTANCE_CODE) {
        return { kind: "absent", status: 404, code: STAGE_ASSOCIATION_UNKNOWN_INSTANCE_CODE }
      }
      throw error
    }
    return { kind: "present", raw: capturedStageAssociationResponse(response, captured, false) }
  }

  async getStageAssociationScheduledEvent(
    guildId: string,
    scheduledEventId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(guildId, "Discord Stage event guild ID")
    assertCanonicalPositiveSnowflake(scheduledEventId, "Discord Stage event ID")
    const captured = captureStageAssociationRequestOptions(options)
    assertStageAssociationNotAborted(captured)
    const response = await this.#request<unknown>(
      "get_stage_association_scheduled_event",
      `/guilds/${guildId}/scheduled-events/${scheduledEventId}`, {
        ...captured,
        diagnosticRoute: "/guilds/{guild.id}/scheduled-events/{scheduled_event.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: STAGE_ASSOCIATION_LIMITS.eventResponseBytes,
        suppressFailureCause: true,
      },
    )
    return capturedStageAssociationResponse(response, captured, true)
  }

  async createAssociatedStageInstance(
    input: CreateAssociatedStageInstanceInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const capturedInput = capturedAssociatedStageInput(input, true) as CreateAssociatedStageInstanceInput
    const captured = captureStageAssociationRequestOptions(options)
    assertStageAssociationAuditReason(auditReason)
    assertStageAssociationNotAborted(captured)
    const response = await this.#request<unknown>(
      "create_associated_stage_instance", "/stage-instances", {
        ...captured,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          channel_id: capturedInput.channelId,
          guild_scheduled_event_id: capturedInput.scheduledEventId,
          privacy_level: DISCORD_STAGE_INSTANCE_PRIVACY_LEVELS.guildOnly,
          topic: capturedInput.topic,
          send_start_notification: capturedInput.sendStartNotification,
        },
        diagnosticRoute: "/stage-instances",
        expectedSuccessStatus: 200,
        maxResponseBytes: STAGE_ASSOCIATION_LIMITS.stageResponseBytes,
        suppressFailureCause: true,
      },
    )
    return capturedStageAssociationResponse(response, captured, false)
  }

  async modifyAssociatedStageInstance(
    channelId: string,
    input: ModifyAssociatedStageInstanceInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const capturedInput = capturedAssociatedStageInput(input, false)
    const captured = captureStageAssociationRequestOptions(options)
    assertCanonicalPositiveSnowflake(channelId, "Discord Stage channel ID")
    assertStageAssociationAuditReason(auditReason)
    assertStageAssociationNotAborted(captured)
    const response = await this.#request<unknown>(
      "modify_associated_stage_instance", `/stage-instances/${channelId}`, {
        ...captured,
        auditReason,
        automaticRateLimitRetry: false,
        body: { topic: capturedInput.topic },
        diagnosticRoute: "/stage-instances/{channel.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: STAGE_ASSOCIATION_LIMITS.stageResponseBytes,
        suppressFailureCause: true,
      },
    )
    return capturedStageAssociationResponse(response, captured, false)
  }

  async deleteAssociatedStageInstance(
    channelId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertCanonicalPositiveSnowflake(channelId, "Discord Stage channel ID")
    const captured = captureStageAssociationRequestOptions(options)
    assertStageAssociationAuditReason(auditReason)
    assertStageAssociationNotAborted(captured)
    await this.#request<void>(
      "delete_associated_stage_instance", `/stage-instances/${channelId}`, {
        ...captured,
        auditReason,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/stage-instances/{channel.id}",
        expectedSuccessStatus: 204,
        requireEmptySuccessBody: true,
        maxResponseBytes: STAGE_ASSOCIATION_LIMITS.stageResponseBytes,
        suppressFailureCause: true,
      },
    )
    assertStageAssociationNotAborted(captured)
  }

  async getStageInstance(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<DiscordStageInstanceSummary> {
    assertPositiveSnowflake(channelId, "Discord Stage-instance channel ID")
    const response = await this.#request<unknown>(
      "get_stage_instance",
      `/stage-instances/${channelId}`,
      options,
    )
    const stageInstance = projectStageInstance(response)
    if (stageInstance.channelId !== channelId) {
      throw stageInstanceEvidenceError(
        "Discord returned another Stage instance for an exact channel lookup",
      )
    }
    return stageInstance
  }

  async createStageInstance(
    input: CreateStageInstanceInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordStageInstanceSummary> {
    assertCreateStageInstanceInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord Stage-instance audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "create_stage_instance",
      "/stage-instances",
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          channel_id: input.channelId,
          privacy_level: DISCORD_STAGE_INSTANCE_PRIVACY_LEVELS.guildOnly,
          send_start_notification: input.sendStartNotification,
          topic: input.topic,
        },
      },
    )
    const stageInstance = projectStageInstance(response)
    if (stageInstance.channelId !== input.channelId) {
      throw stageInstanceEvidenceError(
        "Discord returned another Stage instance after exact creation",
      )
    }
    return stageInstance
  }

  async modifyStageInstance(
    channelId: string,
    input: ModifyStageInstanceInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordStageInstanceSummary> {
    assertPositiveSnowflake(channelId, "Discord Stage-instance channel ID")
    assertModifyStageInstanceInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord Stage-instance audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_stage_instance",
      `/stage-instances/${channelId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: { topic: input.topic },
      },
    )
    const stageInstance = projectStageInstance(response)
    if (stageInstance.channelId !== channelId) {
      throw stageInstanceEvidenceError(
        "Discord returned another Stage instance after an exact update",
      )
    }
    return stageInstance
  }

  async deleteStageInstance(
    channelId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(channelId, "Discord Stage-instance channel ID")
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord Stage-instance audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "delete_stage_instance",
      `/stage-instances/${channelId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
      },
    )
  }

  async getGuildScheduledEvent(
    guildId: string,
    eventId: string,
    options: ScheduledEventReadOptions = {},
  ): Promise<DiscordScheduledEventSummary> {
    assertPositiveSnowflake(guildId, "Discord scheduled event guild ID")
    assertPositiveSnowflake(eventId, "Discord scheduled event ID")
    if (
      options.includeSubscriberCount !== undefined
      && typeof options.includeSubscriberCount !== "boolean"
    ) {
      throw new RangeError(
        "Discord scheduled event subscriber-count option must be a boolean",
      )
    }
    const includeSubscriberCount = options.includeSubscriberCount === true
    const response = await this.#request<unknown>(
      "get_guild_scheduled_event",
      `/guilds/${guildId}/scheduled-events/${eventId}${queryString({
        with_user_count: includeSubscriberCount ? true : undefined,
      })}`,
      options.signal ? { signal: options.signal } : {},
    )
    const event = projectGuildScheduledEvent(
      response,
      guildId,
      includeSubscriberCount,
    )
    if (event.id !== eventId) {
      throw new ScheduledEventEvidenceError(
        "Discord returned another scheduled event for an exact lookup",
      )
    }
    return event
  }

  async createGuildScheduledEvent(
    guildId: string,
    input: CreateGuildScheduledEventInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordScheduledEventSummary> {
    assertPositiveSnowflake(guildId, "Discord scheduled event guild ID")
    assertCreateGuildScheduledEventInput(input)
    encodeDiscordAuditReason(auditReason)
    const image = input.cover === undefined
      ? undefined
      : `data:${SCHEDULED_EVENT_COVER_MEDIA_TYPES[input.cover.format]};base64,${Buffer.from(input.cover.bytes).toString("base64")}`
    const response = await this.#request<unknown>(
      "create_guild_scheduled_event",
      `/guilds/${guildId}/scheduled-events`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          channel_id: input.channelId,
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          entity_metadata: input.entityType
            === DISCORD_SCHEDULED_EVENT_ENTITY_TYPES.external
            ? { location: input.location }
            : null,
          entity_type: input.entityType,
          ...(image !== undefined ? { image } : {}),
          name: input.name,
          privacy_level: 2,
          ...(input.recurrenceRule !== undefined
            ? { recurrence_rule: scheduledEventRecurrenceBody(input.recurrenceRule) }
            : {}),
          ...(input.scheduledEndTime !== undefined
            ? { scheduled_end_time: input.scheduledEndTime }
            : {}),
          scheduled_start_time: input.scheduledStartTime,
        },
      },
    )
    return projectGuildScheduledEvent(response, guildId, false)
  }

  async modifyGuildScheduledEvent(
    guildId: string,
    eventId: string,
    input: ModifyGuildScheduledEventInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordScheduledEventSummary> {
    assertPositiveSnowflake(guildId, "Discord scheduled event guild ID")
    assertPositiveSnowflake(eventId, "Discord scheduled event ID")
    assertModifyGuildScheduledEventInput(input)
    encodeDiscordAuditReason(auditReason)
    const image = input.cover === undefined
      ? undefined
      : input.cover === null
        ? null
        : `data:${SCHEDULED_EVENT_COVER_MEDIA_TYPES[input.cover.format]};base64,${Buffer.from(input.cover.bytes).toString("base64")}`
    const response = await this.#request<unknown>(
      "modify_guild_scheduled_event",
      `/guilds/${guildId}/scheduled-events/${eventId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          ...(input.channelId !== undefined
            ? { channel_id: input.channelId }
            : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.entityType !== undefined
            ? {
                entity_metadata: input.entityType
                  === DISCORD_SCHEDULED_EVENT_ENTITY_TYPES.external
                  ? { location: input.location }
                  : null,
                entity_type: input.entityType,
              }
            : {}),
          ...(image !== undefined ? { image } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.recurrenceRule !== undefined
            ? {
                recurrence_rule: input.recurrenceRule === null
                  ? null
                  : scheduledEventRecurrenceBody(input.recurrenceRule),
              }
            : {}),
          ...(input.scheduledEndTime !== undefined
            ? { scheduled_end_time: input.scheduledEndTime }
            : {}),
          ...(input.scheduledStartTime !== undefined
            ? { scheduled_start_time: input.scheduledStartTime }
            : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      },
    )
    const event = projectGuildScheduledEvent(response, guildId, false)
    if (event.id !== eventId) {
      throw new ScheduledEventEvidenceError(
        "Discord returned another scheduled event after an exact update",
      )
    }
    return event
  }

  async deleteGuildScheduledEvent(
    guildId: string,
    eventId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord scheduled event guild ID")
    assertPositiveSnowflake(eventId, "Discord scheduled event ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "delete_guild_scheduled_event",
      `/guilds/${guildId}/scheduled-events/${eventId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
      },
    )
  }

  createGuildRole(
    guildId: string,
    input: CreateGuildRoleInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordRole> {
    if (!DISCORD_SNOWFLAKE_PATTERN.test(guildId)) {
      throw new RangeError("Discord role creation guild ID must be a snowflake")
    }
    assertCreateGuildRoleInput(input)
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord role creation audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    return this.#request("create_guild_role", `/guilds/${guildId}/roles`, {
      ...options,
      auditReason,
      automaticRateLimitRetry: false,
      body: {
        colors: {
          primary_color: input.primaryColor,
          secondary_color: null,
          tertiary_color: null,
        },
        hoist: input.hoist,
        mentionable: input.mentionable,
        name: input.name,
        permissions: input.permissions,
      },
    })
  }

  modifyGuildRole(
    guildId: string,
    roleId: string,
    input: ModifyGuildRoleInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordRole> {
    assertPositiveSnowflake(guildId, "Discord role-configuration guild ID")
    assertPositiveSnowflake(roleId, "Discord role-configuration role ID")
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord role-configuration audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    return this.#request(
      "modify_guild_role",
      `/guilds/${guildId}/roles/${roleId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: modifyGuildRoleBody(input),
        suppressFailureCause: true,
      },
    )
  }

  modifyGuildRolePositions(
    guildId: string,
    positions: readonly ModifyGuildRolePositionInput[],
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordRole[]> {
    assertPositiveSnowflake(guildId, "Discord role-ordering guild ID")
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord role-ordering audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    return this.#request(
      "modify_guild_role_positions",
      `/guilds/${guildId}/roles`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: modifyGuildRolePositionsBody(positions),
        diagnosticRoute: "/guilds/{guild.id}/roles",
        expectedSuccessStatus: 200,
        suppressFailureCause: true,
      },
    )
  }

  async addGuildMemberRole(
    guildId: string,
    userId: string,
    roleId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord member-role guild ID")
    assertPositiveSnowflake(userId, "Discord member-role user ID")
    assertPositiveSnowflake(roleId, "Discord member-role role ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "add_guild_member_role",
      `/guilds/${guildId}/members/${userId}/roles/${roleId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
      },
    )
  }

  async removeGuildMemberRole(
    guildId: string,
    userId: string,
    roleId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord member-role guild ID")
    assertPositiveSnowflake(userId, "Discord member-role user ID")
    assertPositiveSnowflake(roleId, "Discord member-role role ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "remove_guild_member_role",
      `/guilds/${guildId}/members/${userId}/roles/${roleId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
      },
    )
  }

  getGuildBan(
    guildId: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<DiscordBan> {
    assertPositiveSnowflake(guildId, "Discord ban-audit guild ID")
    assertPositiveSnowflake(userId, "Discord ban-audit user ID")
    return this.#request("get_guild_ban", `/guilds/${guildId}/bans/${userId}`, options)
  }

  listGuildBans(
    guildId: string,
    options: GuildBanPageOptions = {},
  ): Promise<DiscordBan[]> {
    assertPositiveSnowflake(guildId, "Discord ban-audit guild ID")
    if (options.after !== undefined) {
      assertPositiveSnowflake(options.after, "Discord ban-audit after cursor")
    }
    assertBoundedLimit(
      options.limit,
      BAN_AUDIT_LIMITS.responseEntries,
      "Discord ban-audit list limit",
    )
    const route = `/guilds/${guildId}/bans${queryString({
      after: options.after,
      limit: options.limit,
    })}`
    return this.#request("list_guild_bans", route, options)
  }

  async listGuildInvites(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordInviteSummary[]> {
    assertPositiveSnowflake(guildId, "Discord invite-audit guild ID")
    const response = await this.#request<unknown>(
      "list_guild_invites",
      `/guilds/${guildId}/invites`,
      { ...options, suppressFailureCause: true },
    )
    if (!Array.isArray(response) || response.length > INVITE_LIMITS.inventory) {
      throw inviteEvidenceError()
    }
    return response.map(projectInvite)
  }

  async getGuildVanityUrl(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildVanitySummary> {
    assertPositiveSnowflake(guildId, "Discord guild vanity URL guild ID")
    const response = await this.#request<unknown>(
      "get_guild_vanity_url",
      `/guilds/${guildId}/vanity-url`,
      { ...options, suppressFailureCause: true },
    )
    return projectGuildVanityUrl(response)
  }

  async getCurrentApplicationForInvite(
    options: RequestOptions = {},
  ): Promise<unknown> {
    const captured = captureEmbeddedInviteRequestOptions(options)
    assertEmbeddedInviteNotAborted(captured)
    const response = await this.#request<unknown>(
      "get_current_application_for_invite",
      "/applications/@me",
      {
        ...captured,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/applications/@me",
        expectedSuccessStatus: 200,
        maxResponseBytes: EMBEDDED_INVITE_LIMITS.applicationResponseBytes,
        suppressFailureCause: true,
      },
    )
    assertEmbeddedInviteNotAborted(captured)
    return capturedEmbeddedInviteResponse(response, EMBEDDED_INVITE_LIMITS.applicationResponseBytes)
  }

  async getInviteTargetApplication(
    applicationId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    canonicalEmbeddedInviteId(applicationId)
    const captured = captureEmbeddedInviteRequestOptions(options)
    assertEmbeddedInviteNotAborted(captured)
    const response = await this.#request<unknown>(
      "get_invite_target_application",
      `/applications/${applicationId}`,
      {
        ...captured,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/applications/{application.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: EMBEDDED_INVITE_LIMITS.applicationResponseBytes,
        suppressFailureCause: true,
      },
    )
    assertEmbeddedInviteNotAborted(captured)
    return capturedEmbeddedInviteResponse(response, EMBEDDED_INVITE_LIMITS.applicationResponseBytes)
  }

  async getInviteTargetVoiceState(
    guildId: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    canonicalStreamInviteId(guildId)
    canonicalStreamInviteId(userId)
    const captured = captureStreamInviteRequestOptions(options)
    assertStreamInviteNotAborted(captured)
    const response = await this.#request<unknown>(
      "get_invite_target_voice_state",
      `/guilds/${guildId}/voice-states/${userId}`,
      {
        ...captured,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/voice-states/{user.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: STREAM_INVITE_LIMITS.voiceResponseBytes,
        suppressFailureCause: true,
      },
    )
    assertStreamInviteNotAborted(captured)
    return capturedStreamInviteResponse(response, STREAM_INVITE_LIMITS.voiceResponseBytes)
  }

  async createChannelSpecialInvite(
    channelId: string,
    input: CreateChannelSpecialInviteInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    canonicalStreamInviteId(channelId)
    const capturedInput = capturedSpecialInviteInput(input)
    const embedded = capturedInput.specialTarget.kind === "embedded-application"
    const captured = embedded ? captureEmbeddedInviteRequestOptions(options) : captureStreamInviteRequestOptions(options)
    const auditError = embedded ? "Discord embedded-invite audit reason is invalid" : "Discord stream-invite audit reason is invalid"
    if (typeof auditReason !== "string") throw new RangeError(auditError)
    try {
      encodeDiscordAuditReason(auditReason)
    } catch {
      throw new RangeError(auditError)
    }
    const payload: Record<string, unknown> = {
      max_age: capturedInput.maxAgeSeconds,
      max_uses: capturedInput.maxUses,
      temporary: capturedInput.temporaryMembership,
      unique: true,
      ...(capturedInput.specialTarget.kind === "embedded-application"
        ? { target_type: EMBEDDED_APPLICATION_INVITE_TARGET_TYPE, target_application_id: capturedInput.specialTarget.applicationId }
        : { target_type: STREAM_INVITE_TARGET_TYPE, target_user_id: capturedInput.specialTarget.userId }),
    }
    if (capturedInput.roleIds.length > 0) payload.role_ids = [...capturedInput.roleIds]
    let multipartBody: FormData | undefined
    if (capturedInput.targetUserIds !== null) {
      multipartBody = new FormData()
      multipartBody.append("payload_json", JSON.stringify(payload))
      multipartBody.append(
        "target_users_file",
        new Blob([inviteTargetUsersCsv(capturedInput.targetUserIds)], { type: "text/csv" }),
        "target-users.csv",
      )
    }
    if (embedded) assertEmbeddedInviteNotAborted(captured)
    else assertStreamInviteNotAborted(captured)
    const response = await this.#request<unknown>(
      "create_channel_special_invite",
      `/channels/${channelId}/invites`,
      {
        ...captured,
        auditReason,
        automaticRateLimitRetry: false,
        ...(multipartBody === undefined ? { body: payload } : { multipartBody }),
        diagnosticRoute: "/channels/{channel.id}/invites",
        expectedSuccessStatus: 200,
        maxResponseBytes: embedded ? EMBEDDED_INVITE_LIMITS.inviteResponseBytes : STREAM_INVITE_LIMITS.inviteResponseBytes,
        suppressFailureCause: true,
      },
    )
    if (embedded) {
      assertEmbeddedInviteNotAborted(captured)
      return capturedEmbeddedInviteResponse(response, EMBEDDED_INVITE_LIMITS.inviteResponseBytes)
    }
    assertStreamInviteNotAborted(captured)
    return capturedStreamInviteResponse(response, STREAM_INVITE_LIMITS.inviteResponseBytes)
  }

  async getSpecialInvite(
    code: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const encodedCode = encodedInviteCode(code, "Discord stream-invite lookup")
    const captured = captureStreamInviteRequestOptions(options)
    assertStreamInviteNotAborted(captured)
    const response = await this.#request<unknown>(
      "get_special_invite",
      `/invites/${encodedCode}`,
      {
        ...captured,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/invites/{invite.code}",
        expectedSuccessStatus: 200,
        maxResponseBytes: STREAM_INVITE_LIMITS.inviteResponseBytes,
        suppressFailureCause: true,
      },
    )
    assertStreamInviteNotAborted(captured)
    return capturedStreamInviteResponse(response, STREAM_INVITE_LIMITS.inviteResponseBytes)
  }

  async getScheduledEventForInvite(
    guildId: string,
    scheduledEventId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    canonicalEventInviteId(guildId)
    canonicalEventInviteId(scheduledEventId)
    const captured = captureEventInviteRequestOptions(options)
    assertEventInviteNotAborted(captured)
    const response = await this.#request<unknown>(
      "get_scheduled_event_for_invite",
      `/guilds/${guildId}/scheduled-events/${scheduledEventId}`,
      {
        ...captured,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/scheduled-events/{scheduled_event.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: EVENT_INVITE_LIMITS.eventResponseBytes,
        suppressFailureCause: true,
      },
    )
    assertEventInviteNotAborted(captured)
    return capturedEventInviteResponse(response)
  }

  async createChannelEventInvite(
    channelId: string,
    input: CreateChannelInviteInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    canonicalEventInviteId(channelId)
    const capturedInput = capturedEventInviteInput(input)
    const captured = captureEventInviteRequestOptions(options)
    if (typeof auditReason !== "string") throw new RangeError("Discord event-invite audit reason is invalid")
    try {
      encodeDiscordAuditReason(auditReason)
    } catch {
      throw new RangeError("Discord event-invite audit reason is invalid")
    }
    const payload: Record<string, unknown> = {
      max_age: capturedInput.maxAgeSeconds,
      max_uses: capturedInput.maxUses,
      temporary: capturedInput.temporaryMembership,
      unique: true,
    }
    if (capturedInput.roleIds.length > 0) payload.role_ids = [...capturedInput.roleIds]
    let multipartBody: FormData | undefined
    if (capturedInput.targetUserIds !== null) {
      multipartBody = new FormData()
      multipartBody.append("payload_json", JSON.stringify(payload))
      multipartBody.append(
        "target_users_file",
        new Blob([inviteTargetUsersCsv(capturedInput.targetUserIds)], { type: "text/csv" }),
        "target-users.csv",
      )
    }
    assertEventInviteNotAborted(captured)
    const response = await this.#request<unknown>(
      "create_channel_event_invite",
      `/channels/${channelId}/invites`,
      {
        ...captured,
        auditReason,
        automaticRateLimitRetry: false,
        ...(multipartBody === undefined ? { body: payload } : { multipartBody }),
        diagnosticRoute: "/channels/{channel.id}/invites",
        expectedSuccessStatus: 200,
        maxResponseBytes: EVENT_INVITE_LIMITS.inviteResponseBytes,
        suppressFailureCause: true,
      },
    )
    assertEventInviteNotAborted(captured)
    return capturedEventInviteResponse(response)
  }

  async getEventInvite(
    code: string,
    scheduledEventId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const encodedCode = encodedInviteCode(code, "Discord event-invite lookup")
    canonicalEventInviteId(scheduledEventId)
    const captured = captureEventInviteRequestOptions(options)
    assertEventInviteNotAborted(captured)
    const response = await this.#request<unknown>(
      "get_event_invite",
      `/invites/${encodedCode}${queryString({ guild_scheduled_event_id: scheduledEventId })}`,
      {
        ...captured,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/invites/{invite.code}",
        expectedSuccessStatus: 200,
        maxResponseBytes: EVENT_INVITE_LIMITS.inviteResponseBytes,
        suppressFailureCause: true,
      },
    )
    assertEventInviteNotAborted(captured)
    return capturedEventInviteResponse(response)
  }

  async listGuildInvitesForTargetChange(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    canonicalInviteTargetAuditId(guildId)
    const captured = captureInviteTargetChangeRequestOptions(options)
    assertInviteTargetChangeNotAborted(captured)
    const response = await this.#request<unknown>(
      "list_guild_invites_for_target_change",
      `/guilds/${guildId}/invites`,
      Object.assign(Object.create(null) as RequestParameters, {
        ...captured,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/invites",
        expectedSuccessStatus: 200,
        maxResponseBytes: INVITE_TARGET_CHANGE_TRANSPORT_LIMITS.inventoryBytes,
        suppressFailureCause: true,
      }),
    )
    assertInviteTargetChangeNotAborted(captured)
    const result = capturedInviteTargetChangeInventory(response)
    assertInviteTargetChangeNotAborted(captured)
    return result
  }

  async changeInviteTargetUsersForManagement(
    code: string,
    input: InviteTargetChangeTransportInput,
    options: RequestOptions = {},
  ): Promise<void> {
    const encodedCode = encodedInviteCode(code, "Discord invite target-change request")
    const selected = normalizeInviteTargetChangeTransportInput(input)
    const captured = captureInviteTargetChangeRequestOptions(options)
    assertInviteTargetChangeNotAborted(captured)
    const single = selected.userIds.length === 1
    const operation = single
      ? selected.action === "add" ? "add_invite_target_user_for_management" : "remove_invite_target_user_for_management"
      : selected.action === "add" ? "bulk_add_invite_target_users_for_management" : "bulk_remove_invite_target_users_for_management"
    const suffix = single ? selected.userIds[0]! : selected.action === "add" ? "bulk-add" : "bulk-delete"
    await this.#request<void>(
      operation,
      `/invites/${encodedCode}/target-users/${suffix}`,
      Object.assign(Object.create(null) as RequestParameters, {
        ...captured,
        automaticRateLimitRetry: false,
        ...(single ? {} : { body: { user_ids: [...selected.userIds] } }),
        diagnosticRoute: single ? "/invites/{invite.code}/target-users/{user.id}" : selected.action === "add" ? "/invites/{invite.code}/target-users/bulk-add" : "/invites/{invite.code}/target-users/bulk-delete",
        expectedSuccessStatus: 204,
        maxResponseBytes: INVITE_TARGET_CHANGE_TRANSPORT_LIMITS.acknowledgementBytes,
        requireEmptySuccessBody: true,
        suppressFailureCause: true,
      }),
    )
    assertInviteTargetChangeNotAborted(captured)
  }

  async replaceInviteTargetUsersForManagement(
    code: string,
    userIds: readonly string[],
    options: RequestOptions = {},
  ): Promise<void> {
    const encodedCode = encodedInviteCode(code, "Discord invite target-replacement request")
    const csv = encodeInviteTargetReplacementCsv(userIds)
    const captured = captureInviteTargetChangeRequestOptions(options)
    assertInviteTargetChangeNotAborted(captured)
    const multipartBody = new FormData()
    multipartBody.set("target_users_file", new Blob([csv], { type: "text/csv" }), "target-users.csv")
    await this.#request<void>(
      "replace_invite_target_users_for_management",
      `/invites/${encodedCode}/target-users`,
      Object.assign(Object.create(null) as RequestParameters, {
        ...captured,
        multipartBody,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/invites/{invite.code}/target-users",
        expectedSuccessStatus: 204,
        maxResponseBytes: INVITE_TARGET_CHANGE_TRANSPORT_LIMITS.acknowledgementBytes,
        requireEmptySuccessBody: true,
        suppressFailureCause: true,
      }),
    )
    assertInviteTargetChangeNotAborted(captured)
  }

  async getInviteTargetUsersForAudit(
    code: string,
    options: RequestOptions = {},
  ): Promise<string> {
    const encodedCode = encodedInviteCode(code, "Discord invite target-audit lookup")
    const captured = captureInviteTargetAuditRequestOptions(options)
    assertInviteTargetAuditNotAborted(captured)
    // Unselected request controls must not inherit ambient prototype properties
    const response = await this.#request<unknown>(
      "get_invite_target_users_for_audit",
      `/invites/${encodedCode}/target-users`,
      Object.assign(Object.create(null) as RequestParameters, {
        ...captured,
        accept: "text/csv",
        automaticRateLimitRetry: false,
        diagnosticRoute: "/invites/{invite.code}/target-users",
        expectedSuccessStatus: 200,
        maxResponseBytes: INVITE_TARGET_AUDIT_LIMITS.csvBytes,
        responseFormat: "text" as const,
        suppressFailureCause: true,
      }),
    )
    assertInviteTargetAuditNotAborted(captured)
    const result = capturedInviteTargetAuditCsv(response)
    assertInviteTargetAuditNotAborted(captured)
    return result
  }

  async getInviteTargetUsersJobStatusForAudit(
    code: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const encodedCode = encodedInviteCode(code, "Discord invite target-audit job lookup")
    const captured = captureInviteTargetAuditRequestOptions(options)
    assertInviteTargetAuditNotAborted(captured)
    const response = await this.#request<unknown>(
      "get_invite_target_users_job_status_for_audit",
      `/invites/${encodedCode}/target-users/job-status`,
      Object.assign(Object.create(null) as RequestParameters, {
        ...captured,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/invites/{invite.code}/target-users/job-status",
        expectedSuccessStatus: 200,
        maxResponseBytes: INVITE_TARGET_AUDIT_LIMITS.jobBytes,
        suppressFailureCause: true,
      }),
    )
    assertInviteTargetAuditNotAborted(captured)
    const result = capturedInviteTargetAuditJob(response)
    assertInviteTargetAuditNotAborted(captured)
    return result
  }

  async getEventInviteTargetUsersJobStatus(
    code: string,
    options: RequestOptions = {},
  ): Promise<DiscordInviteTargetUsersJobStatus> {
    const encodedCode = encodedInviteCode(code, "Discord event-invite target-user job lookup")
    const captured = captureEventInviteRequestOptions(options)
    assertEventInviteNotAborted(captured)
    const response = await this.#request<unknown>(
      "get_event_invite_target_users_job_status",
      `/invites/${encodedCode}/target-users/job-status`,
      {
        ...captured,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/invites/{invite.code}/target-users/job-status",
        expectedSuccessStatus: 200,
        maxResponseBytes: EVENT_INVITE_LIMITS.inviteResponseBytes,
        suppressFailureCause: true,
      },
    )
    assertEventInviteNotAborted(captured)
    return projectEventInviteTargetUsersJobStatus(response)
  }

  async getEventInviteTargetUserIds(
    code: string,
    options: RequestOptions = {},
  ): Promise<string[]> {
    const encodedCode = encodedInviteCode(code, "Discord event-invite target-user lookup")
    const captured = captureEventInviteRequestOptions(options)
    assertEventInviteNotAborted(captured)
    const response = await this.#request<string>(
      "get_event_invite_target_user_ids",
      `/invites/${encodedCode}/target-users`,
      {
        ...captured,
        accept: "text/csv",
        automaticRateLimitRetry: false,
        diagnosticRoute: "/invites/{invite.code}/target-users",
        expectedSuccessStatus: 200,
        maxResponseBytes: INVITE_LIMITS.targetUsersCsvBytes,
        responseFormat: "text",
        suppressFailureCause: true,
      },
    )
    assertEventInviteNotAborted(captured)
    const ids = projectInviteTargetUserIds(response)
    for (const id of ids) canonicalEventInviteId(id)
    return captureEventInviteValue(ids)
  }

  async listGuildEventInvites(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    canonicalEventInviteId(guildId)
    const captured = captureEventInviteRequestOptions(options)
    assertEventInviteNotAborted(captured)
    const response = await this.#request<unknown>(
      "list_guild_event_invites",
      `/guilds/${guildId}/invites`,
      {
        ...captured,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/invites",
        expectedSuccessStatus: 200,
        maxResponseBytes: EVENT_INVITE_LIMITS.inventoryBytes,
        suppressFailureCause: true,
      },
    )
    assertEventInviteNotAborted(captured)
    return capturedEventInviteResponse(response, true)
  }

  async createChannelInvite(
    channelId: string,
    input: CreateChannelInviteInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordInviteSummary> {
    assertPositiveSnowflake(channelId, "Discord invite-creation channel ID")
    assertCreateChannelInviteInput(input)
    encodeDiscordAuditReason(auditReason)
    const payload: Record<string, unknown> = {
      max_age: input.maxAgeSeconds,
      max_uses: input.maxUses,
      temporary: input.temporaryMembership,
      unique: true,
    }
    if (input.roleIds.length > 0) payload.role_ids = [...input.roleIds]
    let multipartBody: FormData | undefined
    if (input.targetUserIds !== null) {
      multipartBody = new FormData()
      multipartBody.append("payload_json", JSON.stringify(payload))
      multipartBody.append(
        "target_users_file",
        new Blob([inviteTargetUsersCsv(input.targetUserIds)], { type: "text/csv" }),
        "target-users.csv",
      )
    }
    const response = await this.#request<unknown>(
      "create_channel_invite",
      `/channels/${channelId}/invites`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        ...(multipartBody === undefined
          ? { body: payload }
          : { multipartBody }),
        diagnosticRoute: "/channels/{channel.id}/invites",
        suppressFailureCause: true,
      },
    )
    return projectInvite(response)
  }

  async createReusableChannelInvite(channelId: string, maxAgeSeconds: number, maxUses: number, auditReason: string, options: RequestOptions = {}) {
    canonicalInviteTargetAuditId(channelId)
    encodeDiscordAuditReason(auditReason)
    if (!Number.isInteger(maxAgeSeconds) || maxAgeSeconds < 0 || maxAgeSeconds > INVITE_LIMITS.maxAgeSeconds
      || maxAgeSeconds > 0 && maxAgeSeconds < INVITE_LIMITS.minAgeSeconds
      || !Number.isInteger(maxUses) || maxUses < 0 || maxUses > INVITE_LIMITS.maxUses) throw new RangeError("Invalid reusable invite limits")
    const captured = captureInviteTargetAuditRequestOptions(options)
    const response = await this.#request<unknown>("create_reusable_channel_invite", `/channels/${channelId}/invites`, {
      ...captured, auditReason, automaticRateLimitRetry: false, diagnosticRoute: "/channels/{channel.id}/invites",
      body: { max_age: maxAgeSeconds, max_uses: maxUses, temporary: false, unique: true },
      expectedSuccessStatus: 200, maxResponseBytes: EVENT_INVITE_LIMITS.responseBytes, responseFormat: "text", suppressFailureCause: true,
    })
    return projectReusableInvite(parseReusableInviteEvidence(response))
  }

  async getReusableChannelInviteMetadata(channelId: string, code: string, options: RequestOptions = {}) {
    canonicalInviteTargetAuditId(channelId)
    encodedInviteCode(code, "Reusable invite metadata")
    const captured = captureInviteTargetAuditRequestOptions(options)
    const response = await this.#request<unknown>("get_reusable_channel_invite_metadata", `/channels/${channelId}/invites`, {
      ...captured, automaticRateLimitRetry: false, diagnosticRoute: "/channels/{channel.id}/invites",
      expectedSuccessStatus: 200, maxResponseBytes: EVENT_INVITE_LIMITS.inventoryBytes, responseFormat: "text", suppressFailureCause: true,
    })
    const rows = parseReusableInviteEvidence(response)
    if (!Array.isArray(rows) || rows.length > INVITE_LIMITS.inventory) throw inviteEvidenceError()
    const matches = rows.filter(row => row && typeof row === "object" && row.code === code)
    if (matches.length !== 1) throw inviteEvidenceError()
    return projectReusableInvite(matches[0])
  }

  async getInvite(
    code: string,
    options: RequestOptions = {},
  ): Promise<DiscordInviteIdentitySummary> {
    const encodedCode = encodedInviteCode(code, "Discord exact invite lookup")
    const response = await this.#request<unknown>(
      "get_invite",
      `/invites/${encodedCode}`,
      {
        ...options,
        authentication: "none",
        diagnosticRoute: "/invites/{invite.code}",
        suppressFailureCause: true,
      },
    )
    return projectInviteIdentity(response)
  }

  async getInviteTargetUsersJobStatus(
    code: string,
    options: RequestOptions = {},
  ): Promise<DiscordInviteTargetUsersJobStatus> {
    const encodedCode = encodedInviteCode(
      code,
      "Discord invite target-user job lookup",
    )
    const response = await this.#request<unknown>(
      "get_invite_target_users_job_status",
      `/invites/${encodedCode}/target-users/job-status`,
      {
        ...options,
        diagnosticRoute: "/invites/{invite.code}/target-users/job-status",
        maxResponseBytes: INVITE_LIMITS.targetUsersCsvBytes,
        suppressFailureCause: true,
      },
    )
    return projectInviteTargetUsersJobStatus(response)
  }

  async getInviteTargetUserIds(
    code: string,
    options: RequestOptions = {},
  ): Promise<string[]> {
    const encodedCode = encodedInviteCode(code, "Discord invite target-user lookup")
    const response = await this.#request<string>(
      "get_invite_target_users",
      `/invites/${encodedCode}/target-users`,
      {
        ...options,
        accept: "text/csv",
        diagnosticRoute: "/invites/{invite.code}/target-users",
        maxResponseBytes: INVITE_LIMITS.targetUsersCsvBytes,
        responseFormat: "text",
        suppressFailureCause: true,
      },
    )
    return projectInviteTargetUserIds(response)
  }

  async listGuildTemplates(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildTemplateSummary[]> {
    assertPositiveSnowflake(guildId, "Discord guild-template guild ID")
    const response = await this.#request<unknown>(
      "list_guild_templates",
      `/guilds/${guildId}/templates`,
      { ...options, suppressFailureCause: true },
    )
    if (
      !Array.isArray(response)
      || response.length > GUILD_TEMPLATE_LIMITS.inventory
    ) {
      throw guildTemplateEvidenceError()
    }
    const templates = response.map(projectGuildTemplate)
    if (new Set(templates.map(({ code }) => code)).size !== templates.length) {
      throw guildTemplateEvidenceError()
    }
    return templates
  }

  async createGuildTemplate(
    guildId: string,
    input: CreateGuildTemplateInput,
    options: RequestOptions = {},
  ): Promise<DiscordGuildTemplateSummary> {
    assertPositiveSnowflake(guildId, "Discord guild-template guild ID")
    assertGuildTemplateInput(input, true)
    const response = await this.#request<unknown>(
      "create_guild_template",
      `/guilds/${guildId}/templates`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          description: input.description,
          name: input.name,
        },
        suppressFailureCause: true,
      },
    )
    return projectGuildTemplate(response)
  }

  async syncGuildTemplate(
    guildId: string,
    code: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildTemplateSummary> {
    assertPositiveSnowflake(guildId, "Discord guild-template guild ID")
    const response = await this.#request<unknown>(
      "sync_guild_template",
      `/guilds/${guildId}/templates/${encodedGuildTemplateCode(code)}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/templates/{template.code}",
        suppressFailureCause: true,
      },
    )
    return projectGuildTemplate(response)
  }

  async modifyGuildTemplate(
    guildId: string,
    code: string,
    input: ModifyGuildTemplateInput,
    options: RequestOptions = {},
  ): Promise<DiscordGuildTemplateSummary> {
    assertPositiveSnowflake(guildId, "Discord guild-template guild ID")
    assertGuildTemplateInput(input, false)
    const response = await this.#request<unknown>(
      "modify_guild_template",
      `/guilds/${guildId}/templates/${encodedGuildTemplateCode(code)}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
        },
        diagnosticRoute: "/guilds/{guild.id}/templates/{template.code}",
        suppressFailureCause: true,
      },
    )
    return projectGuildTemplate(response)
  }

  async deleteGuildTemplate(
    guildId: string,
    code: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildTemplateSummary> {
    assertPositiveSnowflake(guildId, "Discord guild-template guild ID")
    const response = await this.#request<unknown>(
      "delete_guild_template",
      `/guilds/${guildId}/templates/${encodedGuildTemplateCode(code)}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/templates/{template.code}",
        suppressFailureCause: true,
      },
    )
    return projectGuildTemplate(response)
  }

  async deleteInvite(
    code: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordDeletedInviteSummary> {
    const encodedCode = encodedInviteCode(code, "Discord invite deletion")
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "delete_invite",
      `/invites/${encodedCode}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/invites/{invite.code}",
        suppressFailureCause: true,
      },
    )
    return projectInviteIdentity(response)
  }

  modifyGuildMemberTimeout(
    guildId: string,
    userId: string,
    input: ModifyGuildMemberTimeoutInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildMember> {
    assertPositiveSnowflake(guildId, "Discord member-moderation guild ID")
    assertPositiveSnowflake(userId, "Discord member-moderation user ID")
    if (input.communicationDisabledUntil !== null) {
      assertIsoTimestamp(
        input.communicationDisabledUntil,
        "Discord member timeout expiration",
      )
    }
    encodeDiscordAuditReason(auditReason)
    return this.#request("modify_guild_member_timeout", `/guilds/${guildId}/members/${userId}`, {
      ...options,
      auditReason,
      automaticRateLimitRetry: false,
      body: {
        communication_disabled_until: input.communicationDisabledUntil,
      },
      diagnosticRoute: "/guilds/{guild.id}/members/{user.id}",
      suppressFailureCause: true,
    })
  }

  async modifyCurrentMemberNickname(
    guildId: string,
    expectedBotId: string,
    nickname: string | null,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildMemberNicknameUpdate> {
    assertPositiveSnowflake(guildId, "Discord member nickname guild ID")
    assertPositiveSnowflake(expectedBotId, "Discord member nickname bot ID")
    normalizeDesiredMemberNickname(nickname)
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_current_member_nickname",
      `/guilds/${guildId}/members/@me`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: { nick: nickname },
        diagnosticRoute: "/guilds/{guild.id}/members/@me",
        suppressFailureCause: true,
      },
    )
    return projectGuildMemberNicknameUpdate(response, expectedBotId)
  }

  async modifyGuildMemberNickname(
    guildId: string,
    userId: string,
    nickname: string | null,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildMemberNicknameUpdate> {
    assertPositiveSnowflake(guildId, "Discord member nickname guild ID")
    assertPositiveSnowflake(userId, "Discord member nickname user ID")
    normalizeDesiredMemberNickname(nickname)
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_guild_member_nickname",
      `/guilds/${guildId}/members/${userId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: { nick: nickname },
        diagnosticRoute: "/guilds/{guild.id}/members/{user.id}",
        suppressFailureCause: true,
      },
    )
    return projectGuildMemberNicknameUpdate(response, userId)
  }

  async modifyGuildMemberVerificationBypass(
    guildId: string,
    userId: string,
    flags: number,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildMemberVerificationUpdate> {
    assertPositiveSnowflake(guildId, "Discord member verification guild ID")
    assertPositiveSnowflake(userId, "Discord member verification user ID")
    if (!Number.isSafeInteger(flags) || flags < 0) {
      throw new RangeError("Discord member verification flags must be a nonnegative safe integer")
    }
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_guild_member_verification_bypass",
      `/guilds/${guildId}/members/${userId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: { flags },
        diagnosticRoute: "/guilds/{guild.id}/members/{user.id}",
        suppressFailureCause: true,
      },
    )
    return projectGuildMemberVerificationUpdate(response, userId)
  }

  async modifyGuildMemberVoice(
    guildId: string,
    userId: string,
    input: ModifyGuildMemberVoiceInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildMemberVoiceUpdate> {
    assertPositiveSnowflake(guildId, "Discord member voice guild ID")
    assertPositiveSnowflake(userId, "Discord member voice user ID")
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_guild_member_voice",
      `/guilds/${guildId}/members/${userId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: memberVoiceBody(input),
        diagnosticRoute: "/guilds/{guild.id}/members/{user.id}",
        suppressFailureCause: true,
      },
    )
    return projectGuildMemberVoiceUpdate(response, userId)
  }

  async removeGuildMember(
    guildId: string,
    userId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord member-moderation guild ID")
    assertPositiveSnowflake(userId, "Discord member-moderation user ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>("remove_guild_member", `/guilds/${guildId}/members/${userId}`, {
      ...options,
      auditReason,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/guilds/{guild.id}/members/{user.id}",
      suppressFailureCause: true,
    })
  }

  async createGuildBan(
    guildId: string,
    userId: string,
    deleteMessageSeconds: number,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord member-moderation guild ID")
    assertPositiveSnowflake(userId, "Discord member-moderation user ID")
    assertIntegerRange(
      deleteMessageSeconds,
      0,
      DISCORD_LIMITS.banDeleteMessageSeconds,
      "Discord ban message-history deletion seconds",
    )
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>("create_guild_ban", `/guilds/${guildId}/bans/${userId}`, {
      ...options,
      auditReason,
      automaticRateLimitRetry: false,
      body: { delete_message_seconds: deleteMessageSeconds },
      diagnosticRoute: "/guilds/{guild.id}/bans/{user.id}",
      suppressFailureCause: true,
    })
  }

  async getGuildPruneCount(
    guildId: string,
    days: number,
    includeRoleIds: readonly string[],
    options: RequestOptions = {},
  ): Promise<DiscordGuildPruneResponse> {
    assertGuildPruneParameters(guildId, days, includeRoleIds)
    const route = `/guilds/${guildId}/prune${queryString({
      days,
      include_roles: includeRoleIds.length > 0 ? includeRoleIds.join(",") : undefined,
    })}`
    const response = await this.#request<unknown>("get_guild_prune_count", route, {
      ...options,
      diagnosticRoute: "/guilds/{guild.id}/prune",
      expectedSuccessStatus: 200,
      maxResponseBytes: DISCORD_LIMITS.guildPruneResponseBytes,
      suppressFailureCause: true,
    })
    return projectGuildPruneResponse(response)
  }

  async beginGuildPrune(
    guildId: string,
    days: number,
    includeRoleIds: readonly string[],
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildPruneResponse> {
    assertGuildPruneParameters(guildId, days, includeRoleIds)
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "begin_guild_prune",
      `/guilds/${guildId}/prune`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          compute_prune_count: true,
          days,
          ...(includeRoleIds.length > 0 ? { include_roles: includeRoleIds } : {}),
        },
        diagnosticRoute: "/guilds/{guild.id}/prune",
        expectedSuccessStatus: 200,
        maxResponseBytes: DISCORD_LIMITS.guildPruneResponseBytes,
        suppressFailureCause: true,
      },
    )
    return projectGuildPruneResponse(response)
  }

  async bulkGuildBan(
    guildId: string,
    userIds: readonly string[],
    deleteMessageSeconds: number,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordBulkGuildBanResponse> {
    assertPositiveSnowflake(guildId, "Discord bulk guild ban guild ID")
    if (
      !Array.isArray(userIds)
      || userIds.length < 2
      || userIds.length > DISCORD_LIMITS.bulkGuildBanUsers
    ) {
      throw new RangeError(
        `Discord bulk guild ban user IDs must contain between 2 and ${DISCORD_LIMITS.bulkGuildBanUsers} values`,
      )
    }
    if (new Set(userIds).size !== userIds.length) {
      throw new RangeError("Discord bulk guild ban user IDs must not contain duplicates")
    }
    for (const userId of userIds) {
      assertPositiveSnowflake(userId, "Discord bulk guild ban user ID")
    }
    assertIntegerRange(
      deleteMessageSeconds,
      0,
      DISCORD_LIMITS.banDeleteMessageSeconds,
      "Discord bulk guild ban message-history deletion seconds",
    )
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "bulk_guild_ban",
      `/guilds/${guildId}/bulk-ban`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: {
          delete_message_seconds: deleteMessageSeconds,
          user_ids: userIds,
        },
        diagnosticRoute: "/guilds/{guild.id}/bulk-ban",
        expectedSuccessStatus: 200,
        maxResponseBytes: DISCORD_LIMITS.bulkGuildBanResponseBytes,
        suppressFailureCause: true,
      },
    )
    return projectBulkGuildBanResponse(response, userIds)
  }

  async removeGuildBan(
    guildId: string,
    userId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord member-moderation guild ID")
    assertPositiveSnowflake(userId, "Discord member-moderation user ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>("remove_guild_ban", `/guilds/${guildId}/bans/${userId}`, {
      ...options,
      auditReason,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/guilds/{guild.id}/bans/{user.id}",
      suppressFailureCause: true,
    })
  }

  getChannel(channelId: string, options: RequestOptions = {}): Promise<DiscordChannel> {
    return this.#request("get_channel", `/channels/${channelId}`, options)
  }

  async triggerTypingIndicator(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(channelId, "Discord typing-indicator channel ID")
    await this.#request<void>(
      "trigger_typing_indicator",
      `/channels/${channelId}/typing`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}/typing",
        expectedSuccessStatus: 204,
        suppressFailureCause: true,
      },
    )
  }

  async getDirectMessageChannel(
    channelId: string,
    recipientId: string,
    options: RequestOptions = {},
  ): Promise<DiscordDirectMessageChannelEvidence> {
    assertPositiveSnowflake(channelId, "Discord direct-message channel ID")
    assertPositiveSnowflake(recipientId, "Discord direct-message recipient ID")
    const response = await this.#request<unknown>(
      "get_direct_message_channel",
      `/channels/${channelId}`,
      {
        ...options,
        diagnosticRoute: "/channels/{channel.id}",
        suppressFailureCause: true,
      },
    )
    return projectDirectMessageChannel(response, channelId, recipientId)
  }

  async getThreadState(
    threadId: string,
    options: RequestOptions = {},
  ): Promise<DiscordThreadStateSummary> {
    assertPositiveSnowflake(threadId, "Discord thread-governance thread ID")
    const response = await this.#request<unknown>(
      "get_thread_state",
      `/channels/${threadId}`,
      {
        ...options,
        diagnosticRoute: "/channels/{thread.id}",
        suppressFailureCause: true,
      },
    )
    return projectThreadState(response, threadId)
  }

  async modifyThreadState(
    threadId: string,
    input: ModifyThreadStateInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordThreadStateSummary> {
    assertPositiveSnowflake(threadId, "Discord thread-governance thread ID")
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_thread_state",
      `/channels/${threadId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: threadStateBody(input),
        diagnosticRoute: "/channels/{thread.id}",
        suppressFailureCause: true,
      },
    )
    return projectThreadState(response, threadId)
  }

  async getGuildChannelMetadata(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<DiscordChannelMetadata> {
    assertPositiveSnowflake(channelId, "Discord channel metadata ID")
    const response = await this.#request<unknown>(
      "get_channel_metadata",
      `/channels/${channelId}`,
      { ...options, suppressFailureCause: true },
    )
    return projectGuildChannelMetadata(response, channelId)
  }

  async modifyGuildChannelMetadata(
    channelId: string,
    input: ModifyChannelMetadataInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordChannelMetadata> {
    assertPositiveSnowflake(channelId, "Discord channel metadata ID")
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord channel metadata audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_channel_metadata",
      `/channels/${channelId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: channelMetadataBody(input),
        suppressFailureCause: true,
      },
    )
    return projectGuildChannelMetadata(response, channelId)
  }

  async setVoiceChannelStatus(
    channelId: string,
    status: string | null,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(channelId, "Discord voice channel status ID")
    if (
      status !== null
      && (
        typeof status !== "string"
        || status.length < 1
        || [...status].length > DISCORD_LIMITS.voiceChannelStatusCharacters
        || status.trim() !== status
        || VOICE_CHANNEL_STATUS_CONTROL_PATTERN.test(status)
      )
    ) {
      throw new RangeError(
        `Discord voice channel status must be null or contain 1-${DISCORD_LIMITS.voiceChannelStatusCharacters} trimmed characters without controls`,
      )
    }
    if (status !== null) assertValidUnicode(status, "Discord voice channel status")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "set_voice_channel_status",
      `/channels/${channelId}/voice-status`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: { status },
        diagnosticRoute: "/channels/{channel.id}/voice-status",
        expectedSuccessStatus: 204,
        suppressFailureCause: true,
      },
    )
  }

  async getGuildForumTags(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<DiscordForumTagState> {
    assertPositiveSnowflake(channelId, "Discord forum channel ID")
    const response = await this.#request<unknown>(
      "get_forum_tags",
      `/channels/${channelId}`,
      {
        ...options,
        diagnosticRoute: "/channels/{channel.id}",
        suppressFailureCause: true,
      },
    )
    return projectGuildForumTagState(response, channelId)
  }

  async modifyGuildForumTags(
    channelId: string,
    tags: readonly ModifyForumTagInput[],
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordForumTagState> {
    assertPositiveSnowflake(channelId, "Discord forum channel ID")
    if (typeof auditReason !== "string") {
      throw new RangeError("Discord forum-tag audit reason must be a string")
    }
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_forum_tags",
      `/channels/${channelId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: forumTagBody(tags),
        diagnosticRoute: "/channels/{channel.id}",
        suppressFailureCause: true,
      },
    )
    return projectGuildForumTagState(response, channelId)
  }

  async listChannelWebhooks(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<DiscordWebhookSummary[]> {
    assertPositiveSnowflake(channelId, "Discord webhook channel ID")
    const response = await this.#request<unknown>(
      "list_channel_webhooks",
      `/channels/${channelId}/webhooks`,
      options,
    )
    if (!Array.isArray(response)) {
      throw new WebhookEvidenceError("Discord returned an invalid channel webhook inventory")
    }
    if (response.length > DISCORD_LIMITS.webhooksPerChannel) {
      throw new WebhookEvidenceError("Discord returned an invalid channel webhook inventory")
    }
    return response.map(projectWebhook)
  }

  async listGuildWebhooks(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordWebhookSummary[]> {
    assertPositiveSnowflake(guildId, "Discord webhook guild ID")
    const response = await this.#request<unknown>(
      "list_guild_webhooks",
      `/guilds/${guildId}/webhooks`,
      {
        ...options,
        diagnosticRoute: "/guilds/{guild.id}/webhooks",
        maxResponseBytes: DISCORD_LIMITS.guildWebhookResponseBytes,
        suppressFailureCause: true,
      },
    )
    if (!Array.isArray(response) || response.length > DISCORD_LIMITS.guildWebhooks) {
      throw new WebhookEvidenceError("Discord returned an invalid guild webhook inventory")
    }
    return response.map(projectWebhook)
  }

  async createWebhookWithAvatar(
    channelId: string,
    input: CreateWebhookWithAvatarInput,
    credentialSink: WebhookAvatarCredentialSink,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordWebhookAvatarState> {
    assertCanonicalPositiveSnowflake(channelId, "Discord webhook avatar channel ID")
    const body = webhookAvatarInputBody(input, true)
    const captured = webhookAvatarOptions(options)
    if (typeof credentialSink !== "function" || utilTypes.isProxy(credentialSink)) {
      throw new RangeError("Discord webhook avatar creation requires private credential custody")
    }
    assertWebhookAvatarAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "create_webhook_with_avatar", `/channels/${channelId}/webhooks`, {
        ...captured,
        auditReason,
        automaticRateLimitRetry: false,
        body,
        diagnosticRoute: "/channels/{channel.id}/webhooks",
        expectedSuccessStatus: 200,
        maxResponseBytes: WEBHOOK_AVATAR_LIMITS.recordBytes,
        suppressFailureCause: true,
      },
    )
    const webhookId = webhookAvatarKnownId(response)
    let minimal: ReturnType<typeof webhookAvatarMinimalCreation>
    try { minimal = webhookAvatarMinimalCreation(response, channelId) } catch {
      throw new WebhookAvatarTransportEvidenceError({ reasonCode: "response-evidence", webhookId, credentialStored: false })
    }
    let privateResponse: unknown
    let capturedResponse = false
    try { privateResponse = captureWebhookAvatarData(response); capturedResponse = true } catch {}
    try { await credentialSink(minimal.identity, minimal.token) } catch {
      throw new WebhookAvatarTransportEvidenceError({ reasonCode: "custody", webhookId, credentialStored: false })
    }
    try {
      if (!capturedResponse) throw new RangeError()
      assertGuildResourceReadNotAborted(captured)
      return projectWebhookAvatarState(privateResponse, channelId, minimal.identity.guildId)
    } catch {
      throw new WebhookAvatarTransportEvidenceError({ reasonCode: "response-evidence", webhookId, credentialStored: true })
    }
  }

  async modifyWebhookAvatar(
    webhookId: string,
    input: ModifyWebhookAvatarInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordWebhookAvatarState> {
    assertCanonicalPositiveSnowflake(webhookId, "Discord webhook avatar ID")
    const body = webhookAvatarInputBody(input, false)
    const captured = webhookAvatarOptions(options)
    assertWebhookAvatarAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_webhook_avatar", `/webhooks/${webhookId}`, {
        ...captured,
        auditReason,
        automaticRateLimitRetry: false,
        body,
        diagnosticRoute: "/webhooks/{webhook.id}",
        expectedSuccessStatus: 200,
        maxResponseBytes: WEBHOOK_AVATAR_LIMITS.recordBytes,
        suppressFailureCause: true,
      },
    )
    const observedId = webhookAvatarKnownId(response)
    try {
      assertGuildResourceReadNotAborted(captured)
      const state = projectWebhookAvatarState(captureWebhookAvatarData(response))
      if (state.webhook.id !== webhookId || state.webhook.type !== 1) throw new RangeError()
      return state
    } catch {
      throw new WebhookAvatarTransportEvidenceError({ reasonCode: "response-evidence", webhookId: observedId, credentialStored: false })
    }
  }

  async getWebhookAvatarState(
    webhookId: string,
    options: RequestOptions = {},
  ): Promise<DiscordWebhookAvatarState> {
    assertCanonicalPositiveSnowflake(webhookId, "Discord webhook avatar ID")
    const captured = webhookAvatarOptions(options)
    const response = await this.#request<unknown>("get_webhook_avatar_state", `/webhooks/${webhookId}`, {
      ...captured,
      diagnosticRoute: "/webhooks/{webhook.id}",
      expectedSuccessStatus: 200,
      maxResponseBytes: WEBHOOK_AVATAR_LIMITS.recordBytes,
      suppressFailureCause: true,
    })
    const observedId = webhookAvatarKnownId(response)
    try {
      assertGuildResourceReadNotAborted(captured)
      const state = projectWebhookAvatarState(captureWebhookAvatarData(response))
      if (state.webhook.id !== webhookId) throw new RangeError()
      return state
    } catch {
      throw new WebhookAvatarTransportEvidenceError({ reasonCode: "response-evidence", webhookId: observedId, credentialStored: false })
    }
  }

  async listChannelWebhookAvatarStates(
    channelId: string,
    options: RequestOptions = {},
  ): Promise<DiscordWebhookAvatarState[]> {
    assertCanonicalPositiveSnowflake(channelId, "Discord webhook avatar channel ID")
    const captured = webhookAvatarOptions(options)
    const response = await this.#request<unknown>("list_channel_webhook_avatar_states", `/channels/${channelId}/webhooks`, {
      ...captured,
      diagnosticRoute: "/channels/{channel.id}/webhooks",
      expectedSuccessStatus: 200,
      maxResponseBytes: WEBHOOK_AVATAR_LIMITS.inventoryBytes,
      suppressFailureCause: true,
    })
    try {
      assertGuildResourceReadNotAborted(captured)
      return projectWebhookAvatarInventory(captureWebhookAvatarData(response), channelId)
    } catch {
      throw new WebhookAvatarTransportEvidenceError({ reasonCode: "response-evidence", webhookId: null, credentialStored: false })
    }
  }

  async createWebhook(
    channelId: string,
    input: CreateWebhookInput,
    credentialSink: WebhookCredentialSink,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordWebhookSummary> {
    assertPositiveSnowflake(channelId, "Discord webhook channel ID")
    if (
      !input
      || typeof input !== "object"
      || Array.isArray(input)
      || !hasOnlyKeys(input as unknown as Record<string, unknown>, CREATE_WEBHOOK_INPUT_KEYS)
    ) {
      throw new RangeError("Discord webhook creation must be an exact object")
    }
    assertWebhookNameInput(input.name)
    if (typeof credentialSink !== "function") {
      throw new RangeError("Discord webhook creation requires private credential custody")
    }
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "create_webhook",
      `/channels/${channelId}/webhooks`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: { name: input.name },
        diagnosticRoute: "/channels/{channel.id}/webhooks",
        suppressFailureCause: true,
      },
    )
    const created = projectCreatedWebhook(response, channelId)
    await credentialSink(created.webhook, created.token)
    return created.webhook
  }

  async getWebhookWithToken(
    webhookId: string,
    token: string,
    options: RequestOptions = {},
  ): Promise<DiscordWebhookSummary> {
    const route = webhookTokenRoute(webhookId, token)
    const response = await this.#request<unknown>("get_webhook", route, {
      ...options,
      authentication: "none",
      expectedSuccessStatus: 200,
      diagnosticRoute: "/webhooks/{webhook.id}/{webhook.token}",
      suppressFailureCause: true,
    })
    const webhook = projectWebhook(response)
    if (webhook.id !== webhookId) {
      throw new WebhookEvidenceError(
        "Discord returned a different webhook than the credential target",
      )
    }
    return webhook
  }

  async executeWebhookThreadPublication(webhookId: string, token: string, input: ExecuteWebhookThreadPublicationInput, options: RequestOptions = {}) {
    const captured = captureNativeRequestOptions(options)
    const route = webhookTokenRoute(webhookThreadId(webhookId), token)
    const { body, threadId } = webhookThreadPublicationBody(input)
    const response = await this.#request<unknown>("execute_webhook_thread_publication", route + (threadId === null ? "?wait=true" : `?wait=true&thread_id=${threadId}`), {
      ...captured, authentication: "none", automaticRateLimitRetry: false, body,
      diagnosticRoute: "/webhooks/{webhook.id}/{webhook.token}", expectedSuccessStatus: 200,
      maxResponseBytes: DISCORD_LIMITS.forumChannelResponseBytes, responseFormat: "text", suppressFailureCause: true,
    })
    const message = projectWebhookPublicationMessage(webhookPublicationJson(response, captured))
    if (message.webhookId !== webhookId || threadId !== null && message.threadId !== threadId) return invalidWebhookThreadEvidence()
    return message
  }

  async getWebhookThreadPublicationMessage(webhookId: string, token: string, threadId: string, messageId: string, options: RequestOptions = {}) {
    const captured = captureNativeRequestOptions(options)
    const route = webhookTokenRoute(webhookThreadId(webhookId), token)
    const response = await this.#request<unknown>("get_webhook_thread_publication_message", `${route}/messages/${webhookThreadId(messageId)}?thread_id=${webhookThreadId(threadId)}`, {
      ...captured, authentication: "none", automaticRateLimitRetry: false,
      diagnosticRoute: "/webhooks/{webhook.id}/{webhook.token}/messages/{message.id}", expectedSuccessStatus: 200,
      maxResponseBytes: DISCORD_LIMITS.forumChannelResponseBytes, responseFormat: "text", suppressFailureCause: true,
    })
    const message = projectWebhookPublicationMessage(webhookPublicationJson(response, captured))
    if (message.webhookId !== webhookId || message.threadId !== threadId || message.messageId !== messageId) return invalidWebhookThreadEvidence()
    return message
  }

  async getWebhookThreadExistingMessage(webhookId: string, token: string, threadId: string, messageId: string, options: RequestOptions = {}) {
    return this.#existingThreadMessage("get_webhook_thread_existing_message", webhookId, token, threadId, messageId, options)
  }

  async editWebhookThreadMessage(webhookId: string, token: string, threadId: string, messageId: string, input: WebhookThreadMessageEditInput, options: RequestOptions = {}) {
    return this.#existingThreadMessage("edit_webhook_thread_message", webhookId, token, threadId, messageId, options, webhookThreadEditBody(input))
  }

  async #existingThreadMessage(operation: "get_webhook_thread_existing_message" | "edit_webhook_thread_message", webhookId: string, token: string, threadId: string, messageId: string, options: RequestOptions, body?: ReturnType<typeof webhookThreadEditBody>) {
    const captured = captureNativeRequestOptions(options)
    const route = webhookTokenRoute(webhookThreadId(webhookId), token)
    const invocation = WEBHOOK_THREAD_READS.get(options)
    const selected = invocation && operation === "get_webhook_thread_existing_message" && invocation.webhookId === webhookId
      && invocation.token === token && invocation.threadId === threadId && invocation.messageId === messageId
    if (selected) WEBHOOK_THREAD_READS.delete(options)
    const response = await this.#request<unknown>(operation, `${route}/messages/${webhookThreadId(messageId)}?thread_id=${webhookThreadId(threadId)}`, {
      ...captured, authentication: "none", automaticRateLimitRetry: false, ...(body === undefined ? {} : { body }),
      ...(selected ? { webhookMessageRead: invocation } : {}),
      diagnosticRoute: WEBHOOK_THREAD_MESSAGE_DIAGNOSTIC_ROUTE, expectedSuccessStatus: 200,
      maxResponseBytes: DISCORD_LIMITS.forumChannelResponseBytes, responseFormat: "text", suppressFailureCause: true,
    })
    const message = projectWebhookThreadExistingMessage(webhookPublicationJson(response, captured), token)
    if (message.webhookId !== webhookId || message.threadId !== threadId || message.messageId !== messageId) return invalidWebhookThreadEvidence()
    return message
  }

  async deleteWebhookThreadMessage(webhookId: string, token: string, threadId: string, messageId: string, options: RequestOptions = {}): Promise<void> {
    const captured = captureNativeRequestOptions(options)
    const route = webhookTokenRoute(webhookThreadId(webhookId), token)
    await this.#request<void>("delete_webhook_thread_message", `${route}/messages/${webhookThreadId(messageId)}?thread_id=${webhookThreadId(threadId)}`, {
      ...captured, authentication: "none", automaticRateLimitRetry: false, expectedSuccessStatus: 204, requireEmptySuccessBody: true,
      diagnosticRoute: "/webhooks/{webhook.id}/{webhook.token}/messages/{message.id}", maxResponseBytes: DISCORD_LIMITS.forumChannelResponseBytes, suppressFailureCause: true,
    })
  }

  async getWebhookThreadPublicationThread(threadId: string, options: RequestOptions = {}) {
    const captured = captureNativeRequestOptions(options)
    const response = await this.#request<unknown>("get_webhook_thread_publication_thread", `/channels/${webhookThreadId(threadId)}`, {
      ...captured, automaticRateLimitRetry: false, diagnosticRoute: "/channels/{thread.id}", expectedSuccessStatus: 200,
      maxResponseBytes: DISCORD_LIMITS.forumChannelResponseBytes, responseFormat: "text", suppressFailureCause: true,
    })
    const thread = projectWebhookPublicationThread(webhookPublicationJson(response, captured))
    if (thread.threadId !== threadId) return invalidWebhookThreadEvidence()
    return thread
  }

  async executeWebhookMessage(
    webhookId: string,
    token: string,
    input: ExecuteWebhookMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertMessageContent(input.content)
    assertAllowedMentions(input.allowedMentions)
    const route = webhookTokenRoute(webhookId, token)
    return this.#request<DiscordMessage>(
      "execute_webhook",
      `${route}?wait=true`,
      {
        ...options,
        authentication: "none",
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: input.allowedMentions,
          content: input.content,
          flags: DISCORD_MESSAGE_FLAGS.suppressEmbeds,
        },
        diagnosticRoute: "/webhooks/{webhook.id}/{webhook.token}",
        expectedSuccessStatus: 200,
        suppressFailureCause: true,
      },
    )
  }

  async readWebhookCompositionMessage(
    webhookId: string, token: string, threadId: string | null, messageId: string, options: RequestOptions = {},
  ): Promise<unknown> {
    const route = webhookTokenRoute(webhookThreadId(webhookId), token) + `/messages/${webhookThreadId(messageId)}`
    const query = threadId === null ? "" : `?thread_id=${webhookThreadId(threadId)}`
    const captured = captureNativeRequestOptions(options)
    return this.#request("get_webhook_message", route + query, {
      ...captured, authentication: "none", automaticRateLimitRetry: false, expectedSuccessStatus: 200,
      diagnosticRoute: WEBHOOK_THREAD_MESSAGE_DIAGNOSTIC_ROUTE, maxResponseBytes: MESSAGE_ATTACHMENT_EDIT_TRANSPORT_LIMITS.responseBytes,
      suppressFailureCause: true,
    })
  }

  async writeWebhookCompositionMessage(
    webhookId: string, token: string, threadId: string | null, input: WebhookCompositionNativeInput,
    messageId: string | null, options: RequestOptions = {},
  ): Promise<unknown> {
    const captured = captureAttachmentEditOptions(options)
    const common = attachmentEditOwnData(input, ["retained", "uploads", "attachmentsSelected"],
      ["content", "embeds", "inlineUploads", "components", "poll", "username"])
    const edit = messageId !== null
    const baseRoute = webhookTokenRoute(webhookThreadId(webhookId), token)
    const route = edit ? baseRoute + `/messages/${webhookThreadId(messageId)}` : baseRoute
    const query = new URLSearchParams()
    if (!edit) query.set("wait", "true")
    if (threadId !== null) query.set("thread_id", webhookThreadId(threadId))
    const attachmentInput = {
      retained: common.retained, uploads: common.uploads,
      ...(Object.hasOwn(common, "content") ? { content: common.content } : {}),
      ...(Object.hasOwn(common, "embeds") ? { embeds: common.embeds } : {}),
      ...(Object.hasOwn(common, "inlineUploads") ? { inlineUploads: common.inlineUploads } : {}),
    } as EditMessageAttachmentsInput
    const snapshot = snapshotMessageAttachmentEdit(attachmentInput)
    if (typeof common.attachmentsSelected !== "boolean" || !common.attachmentsSelected && snapshot.uploads.length
      || !edit && snapshot.retained.length || edit && (Object.hasOwn(common, "username") || Object.hasOwn(common, "poll"))) {
      throw new RangeError("Invalid Discord webhook composition")
    }
    const components = Object.hasOwn(common, "components") ? normalizeComponentLayout(captureWebhookThreadValue(common.components)) : undefined
    if (components && (components.some(row => row.kind !== "text" && row.kind !== "separator")
      || snapshot.uploads.length || snapshot.retained.length || snapshot.embeds !== undefined || snapshot.content !== undefined
      || Object.hasOwn(common, "poll") || edit && common.attachmentsSelected)) throw new RangeError("Invalid Discord webhook component composition")
    if (components) query.set("with_components", "true")
    const username = Object.hasOwn(common, "username") ? common.username : undefined
    if (Object.hasOwn(common, "username") && (typeof username !== "string" || !username
      || username.trim() !== username || username.length > WEBHOOK_COMPOSITION_USERNAME_CHARACTERS || /[\p{Cc}\p{Cf}]/u.test(username))) {
      throw new RangeError("Invalid Discord webhook display name")
    }
    const poll = Object.hasOwn(common, "poll") ? captureWebhookThreadValue(common.poll) as WebhookCompositionNativeInput["poll"] : undefined
    if (Object.hasOwn(common, "poll") && (!poll || !Array.isArray(poll.answers) || poll.answers.some(answer => answer.customEmojiId !== null))) {
      throw new RangeError("Invalid Discord webhook poll composition")
    }
    const payload = {
      allowed_mentions: { parse: [], roles: [], users: [], replied_user: false },
      ...(snapshot.content === undefined ? {} : { content: snapshot.content }),
      ...(snapshot.embeds === undefined ? {} : { embeds: snapshot.embeds }),
      ...(username === undefined ? {} : { username }),
      ...(components ? { components: compileComponentLayout(components), flags: WEBHOOK_COMPONENTS_V2_FLAG } : {}),
      ...(poll ? { poll: { question: { text: poll.question }, answers: poll.answers.map(answer => ({
        poll_media: { text: answer.text, ...(answer.emoji === null ? {} : { emoji: { name: answer.emoji } }) },
      })), duration: poll.durationHours, allow_multiselect: poll.allowMultiselect, layout_type: 1 } } : {}),
      ...(common.attachmentsSelected && !components && (edit || snapshot.uploads.length) ? { attachments: [
        ...snapshot.retained.map(row => ({ id: row.id })),
        ...snapshot.uploads.map(row => ({ id: String(row.slot), filename: row.filename,
          ...(Object.hasOwn(row, "description") ? { description: row.description } : {}) })),
      ] } : {}),
    }
    const method = edit ? "PATCH" : "POST"
    const parameters: RequestParameters = {
      ...captured, authentication: "none", automaticRateLimitRetry: false, expectedSuccessStatus: 200,
      diagnosticRoute: edit ? WEBHOOK_THREAD_MESSAGE_DIAGNOSTIC_ROUTE : "/webhooks/{webhook.id}/{webhook.token}",
      maxResponseBytes: MESSAGE_ATTACHMENT_EDIT_TRANSPORT_LIMITS.responseBytes, suppressFailureCause: true,
    }
    if (snapshot.uploads.length === 0) parameters.body = payload
    else {
      const form = new FormData()
      form.set("payload_json", JSON.stringify(payload))
      const inline = new Set(snapshot.inlineUploads?.map(binding => binding.filename))
      for (const file of snapshot.uploads) {
        const type = inline.has(file.filename) ? inlineImageMime(file.filename) : ""
        form.set(`files[${file.slot}]`, new Blob([file.bytes], { type }), file.filename)
      }
      const encoded = await ATTACHMENT_EDIT_ENCODE_MULTIPART.call(new Request(`${this.#apiBaseUrl}${route}`, { method, body: form }))
      if (ATTACHMENT_EDIT_BLOB_SIZE.call(encoded) > MESSAGE_ATTACHMENT_EDIT_TRANSPORT_LIMITS.wireBytes) throw new RangeError("Discord webhook composition exceeds the wire limit")
      parameters.multipartBody = encoded
    }
    assertAttachmentEditNotAborted(captured)
    const suffix = query.size ? `?${query}` : ""
    return this.#request(edit ? "modify_webhook_message" : "execute_webhook", route + suffix, parameters)
  }

  async getWebhookMessage(
    webhookId: string,
    token: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertPositiveSnowflake(messageId, "Discord webhook message ID")
    const route = webhookTokenRoute(webhookId, token)
    return this.#request<DiscordMessage>(
      "get_webhook_message",
      `${route}/messages/${messageId}`,
      {
        ...options,
        authentication: "none",
        diagnosticRoute: "/webhooks/{webhook.id}/{webhook.token}/messages/{message.id}",
        suppressFailureCause: true,
      },
    )
  }

  async modifyWebhookMessage(
    webhookId: string,
    token: string,
    messageId: string,
    input: ModifyWebhookMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertPositiveSnowflake(messageId, "Discord webhook message ID")
    assertMessageContent(input.content)
    assertAllowedMentions(input.allowedMentions)
    const route = webhookTokenRoute(webhookId, token)
    return this.#request<DiscordMessage>(
      "modify_webhook_message",
      `${route}/messages/${messageId}`,
      {
        ...options,
        authentication: "none",
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: input.allowedMentions,
          content: input.content,
          flags: DISCORD_MESSAGE_FLAGS.suppressEmbeds,
        },
        diagnosticRoute: "/webhooks/{webhook.id}/{webhook.token}/messages/{message.id}",
        suppressFailureCause: true,
      },
    )
  }

  async deleteWebhookMessage(
    webhookId: string,
    token: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(messageId, "Discord webhook message ID")
    const route = webhookTokenRoute(webhookId, token)
    await this.#request<void>(
      "delete_webhook_message",
      `${route}/messages/${messageId}`,
      {
        ...options,
        authentication: "none",
        automaticRateLimitRetry: false,
        diagnosticRoute: "/webhooks/{webhook.id}/{webhook.token}/messages/{message.id}",
        expectedSuccessStatus: 204,
        suppressFailureCause: true,
      },
    )
  }

  async followAnnouncementChannel(
    sourceChannelId: string,
    targetChannelId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordFollowedChannel> {
    assertPositiveSnowflake(
      sourceChannelId,
      "Discord announcement source channel ID",
    )
    assertPositiveSnowflake(
      targetChannelId,
      "Discord announcement target channel ID",
    )
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "follow_announcement_channel",
      `/channels/${sourceChannelId}/followers`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: { webhook_channel_id: targetChannelId },
        diagnosticRoute: "/channels/{channel.id}/followers",
        expectedSuccessStatus: 200,
        suppressFailureCause: true,
      },
    )
    return projectFollowedChannel(response, sourceChannelId)
  }

  async modifyWebhook(
    webhookId: string,
    input: ModifyWebhookInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordWebhookSummary> {
    assertPositiveSnowflake(webhookId, "Discord webhook ID")
    if (
      !input
      || typeof input !== "object"
      || Array.isArray(input)
      || !hasOnlyKeys(input as unknown as Record<string, unknown>, MODIFY_WEBHOOK_INPUT_KEYS)
    ) {
      throw new RangeError("Discord webhook modification must be an exact object")
    }
    const body: Record<string, unknown> = {}
    if (input.name !== undefined) {
      assertWebhookNameInput(input.name)
      body.name = input.name
    }
    if (input.channelId !== undefined) {
      assertPositiveSnowflake(input.channelId, "Discord webhook destination channel ID")
      body.channel_id = input.channelId
    }
    if (Object.keys(body).length === 0) {
      throw new RangeError("Discord webhook modification requires a name or destination channel")
    }
    encodeDiscordAuditReason(auditReason)
    const response = await this.#request<unknown>(
      "modify_webhook",
      `/webhooks/${webhookId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body,
        diagnosticRoute: "/webhooks/{webhook.id}",
        suppressFailureCause: true,
      },
    )
    const projected = projectWebhook(response)
    if (projected.id !== webhookId) {
      throw new WebhookEvidenceError(
        "Discord returned a different webhook than the modified target",
      )
    }
    return projected
  }

  async listGuildIntegrations(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordGuildIntegrationSummary[]> {
    assertPositiveSnowflake(guildId, "Discord integration guild ID")
    const response = await this.#request<unknown>(
      "list_guild_integrations",
      `/guilds/${guildId}/integrations`,
      {
        ...options,
        diagnosticRoute: "/guilds/{guild.id}/integrations",
        expectedSuccessStatus: 200,
        suppressFailureCause: true,
      },
    )
    if (!Array.isArray(response) || response.length > DISCORD_LIMITS.guildIntegrations) {
      throw integrationEvidenceError()
    }
    const integrations = response.map(projectGuildIntegration)
    const ids = new Set(integrations.map(({ id }) => id))
    if (ids.size !== integrations.length) throw integrationEvidenceError()
    return integrations.sort((left, right) => left.id.localeCompare(right.id))
  }

  async deleteGuildIntegration(
    guildId: string,
    integrationId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(guildId, "Discord integration guild ID")
    assertPositiveSnowflake(integrationId, "Discord integration ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "delete_guild_integration",
      `/guilds/${guildId}/integrations/${integrationId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/guilds/{guild.id}/integrations/{integration.id}",
        expectedSuccessStatus: 204,
        suppressFailureCause: true,
      },
    )
  }

  async deleteWebhook(
    webhookId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(webhookId, "Discord webhook ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>("delete_webhook", `/webhooks/${webhookId}`, {
      ...options,
      auditReason,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/webhooks/{webhook.id}",
      expectedSuccessStatus: 204,
      suppressFailureCause: true,
    })
  }

  async editChannelPermissionOverwrite(
    channelId: string,
    overwriteId: string,
    input: EditChannelPermissionOverwriteInput,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertSearchSnowflake(channelId, "Discord permission-overwrite channel ID")
    assertSearchSnowflake(overwriteId, "Discord permission-overwrite target ID")
    if (input.type !== 0 && input.type !== 1) {
      throw new RangeError("Discord permission-overwrite target type must be 0 or 1")
    }
    const allow = assertPermissionBitfield(
      input.allow,
      "Discord permission-overwrite allow field",
    )
    const deny = assertPermissionBitfield(
      input.deny,
      "Discord permission-overwrite deny field",
    )
    if ((allow & deny) !== 0n) {
      throw new RangeError("Discord permission-overwrite allow and deny fields must not overlap")
    }
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "edit_channel_permission_overwrite",
      `/channels/${channelId}/permissions/${overwriteId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        expectedSuccessStatus: 204,
        requireEmptySuccessBody: true,
        suppressFailureCause: true,
        body: {
          allow: input.allow,
          deny: input.deny,
          type: input.type,
        },
      },
    )
  }

  async deleteChannelPermissionOverwrite(
    channelId: string,
    overwriteId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertSearchSnowflake(channelId, "Discord permission-overwrite channel ID")
    assertSearchSnowflake(overwriteId, "Discord permission-overwrite target ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "delete_channel_permission_overwrite",
      `/channels/${channelId}/permissions/${overwriteId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
      },
    )
  }

  async replaceChannelPermissionOverwrites(
    channelId: string,
    overwrites: readonly DiscordPermissionOverwrite[],
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<DiscordChannel> {
    assertSearchSnowflake(channelId, "Discord permission-sync channel ID")
    if (
      !Array.isArray(overwrites)
      || overwrites.length > DISCORD_LIMITS.channelPermissionOverwrites
    ) {
      throw new RangeError("Discord permission-sync overwrites must be a bounded array")
    }
    const seen = new Set<string>()
    const bodyOverwrites = overwrites.map((overwrite) => {
      assertSearchSnowflake(overwrite.id, "Discord permission-sync overwrite target ID")
      if (seen.has(overwrite.id)) {
        throw new RangeError(`Discord permission-sync overwrite target ${overwrite.id} is duplicated`)
      }
      seen.add(overwrite.id)
      if (overwrite.type !== 0 && overwrite.type !== 1) {
        throw new RangeError("Discord permission-sync overwrite target type must be 0 or 1")
      }
      const allow = assertPermissionBitfield(
        overwrite.allow,
        "Discord permission-sync overwrite allow field",
      )
      const deny = assertPermissionBitfield(
        overwrite.deny,
        "Discord permission-sync overwrite deny field",
      )
      if ((allow & deny) !== 0n) {
        throw new RangeError("Discord permission-sync overwrite allow and deny fields must not overlap")
      }
      return {
        allow: allow.toString(),
        deny: deny.toString(),
        id: overwrite.id,
        type: overwrite.type,
      }
    })
    encodeDiscordAuditReason(auditReason)
    return this.#request<DiscordChannel>(
      "replace_channel_permission_overwrites",
      `/channels/${channelId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
        body: { permission_overwrites: bodyOverwrites },
        diagnosticRoute: "/channels/{channel.id}",
        expectedSuccessStatus: 200,
        suppressFailureCause: true,
      },
    )
  }

  async listThreadMemberDirectory(
    threadId: string,
    options: ThreadMemberDirectoryOptions = {},
  ): Promise<DiscordThreadMemberDirectoryPage> {
    assertThreadDirectorySnowflake(threadId, "Discord thread directory thread ID")
    if (!options || typeof options !== "object" || Array.isArray(options)
      || Reflect.ownKeys(options).some((key) => typeof key !== "string"
        || !(THREAD_MEMBER_DIRECTORY_OPTION_KEYS as readonly string[]).includes(key))) {
      throw new RangeError("Discord thread directory options must be an exact object")
    }
    const { afterUserId, limit: requestedLimit, ...requestOptions } = options
    if (afterUserId !== undefined) assertThreadDirectorySnowflake(afterUserId, "Discord thread directory cursor")
    const limit = requestedLimit === undefined ? THREAD_MEMBER_DIRECTORY_LIMITS.defaultLimit : requestedLimit
    if (!Number.isInteger(limit) || limit < 1 || limit > THREAD_MEMBER_DIRECTORY_LIMITS.maxLimit) {
      throw new RangeError("Discord thread directory page limit is invalid")
    }
    const query = new URLSearchParams({
      with_member: "true",
      ...(afterUserId === undefined ? {} : { after: afterUserId }),
      limit: String(limit),
    })
    const response = await this.#request<unknown>(
      "list_thread_members",
      `/channels/${threadId}/thread-members?${query}`,
      {
        ...requestOptions,
        diagnosticRoute: "/channels/{thread.id}/thread-members",
        expectedSuccessStatus: 200,
        maxResponseBytes: THREAD_MEMBER_DIRECTORY_RESPONSE_BYTES,
        suppressFailureCause: true,
      },
    )
    return projectThreadMemberDirectory(response, threadId, afterUserId, limit)
  }

  getThreadMember(
    threadId: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<DiscordThreadMember> {
    if (
      !DISCORD_SNOWFLAKE_PATTERN.test(threadId)
      || !DISCORD_SNOWFLAKE_PATTERN.test(userId)
    ) {
      throw new RangeError("Discord exact thread-member lookup requires snowflake IDs")
    }
    return this.#request<unknown>(
      "get_thread_member",
      `/channels/${threadId}/thread-members/${userId}?with_member=false`,
      {
        ...options,
        diagnosticRoute: "/channels/{thread.id}/thread-members/{user.id}",
        suppressFailureCause: true,
      },
    ).then((response) => projectExactThreadMember(response, threadId, userId))
  }

  async addThreadMember(
    threadId: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(threadId, "Discord thread-governance thread ID")
    assertPositiveSnowflake(userId, "Discord thread-governance user ID")
    await this.#request<void>(
      "add_thread_member",
      `/channels/${threadId}/thread-members/${userId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{thread.id}/thread-members/{user.id}",
        suppressFailureCause: true,
      },
    )
  }

  async joinThread(
    threadId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(threadId, "Discord thread-governance thread ID")
    await this.#request<void>(
      "join_thread",
      `/channels/${threadId}/thread-members/@me`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{thread.id}/thread-members/@me",
        suppressFailureCause: true,
      },
    )
  }

  async leaveThread(
    threadId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(threadId, "Discord thread-governance thread ID")
    await this.#request<void>(
      "leave_thread",
      `/channels/${threadId}/thread-members/@me`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{thread.id}/thread-members/@me",
        suppressFailureCause: true,
      },
    )
  }

  async removeThreadMember(
    threadId: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(threadId, "Discord thread-governance thread ID")
    assertPositiveSnowflake(userId, "Discord thread-governance user ID")
    await this.#request<void>(
      "remove_thread_member",
      `/channels/${threadId}/thread-members/${userId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{thread.id}/thread-members/{user.id}",
        suppressFailureCause: true,
      },
    )
  }

  listMessages(channelId: string, options: MessagePageOptions = {}): Promise<DiscordMessage[]> {
    assertBoundedLimit(
      options.limit,
      DISCORD_LIMITS.channelMessages,
      "Discord message page limit",
    )
    assertExclusiveCursors({
      after: options.after,
      around: options.around,
      before: options.before,
    })
    const route = `/channels/${channelId}/messages${queryString({
      after: options.after,
      around: options.around,
      before: options.before,
      limit: options.limit,
    })}`
    return this.#request("list_messages", route, options)
  }

  listDirectMessages(
    channelId: string,
    options: MessagePageOptions = {},
  ): Promise<DiscordMessage[]> {
    assertPositiveSnowflake(channelId, "Discord direct-message channel ID")
    assertBoundedLimit(
      options.limit,
      DISCORD_LIMITS.channelMessages,
      "Discord direct-message page limit",
    )
    assertSearchSnowflake(options.before, "Discord direct-message page cursor")
    if (options.after !== undefined || options.around !== undefined) {
      throw new RangeError(
        "Discord direct-message history supports only an exact before cursor",
      )
    }
    return this.#request(
      "list_direct_messages",
      `/channels/${channelId}/messages${queryString({
        before: options.before,
        limit: options.limit,
      })}`,
      {
        ...options,
        maxResponseBytes: DIRECT_MESSAGE_RESPONSE_LIMITS.pageBytes,
        diagnosticRoute: "/channels/{channel.id}/messages",
        suppressFailureCause: true,
      },
    )
  }

  async getSilentEmbedMessage(channelId: string, messageId: string, options: RequestOptions = {}): Promise<DiscordMessage> {
    const channel = canonicalSilentEmbedPublicationId(channelId), message = canonicalSilentEmbedPublicationId(messageId)
    const capturedOptions = captureSilentEmbedPublicationRequestOptions(options)
    assertSilentEmbedNotAborted(capturedOptions)
    const response = await this.#request<unknown>("get_silent_embed_message", `/channels/${channel}/messages/${message}`, Object.assign(Object.create(null) as RequestParameters, {
      ...capturedOptions,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
      expectedSuccessStatus: 200,
      maxResponseBytes: SILENT_EMBED_PUBLICATION_LIMITS.responseBytes,
      responseFormat: "text" as const,
      suppressFailureCause: true,
    }))
    assertSilentEmbedNotAborted(capturedOptions)
    const result = silentEmbedResponse(response)
    assertSilentEmbedNotAborted(capturedOptions)
    return result
  }

  getMessage(
    channelId: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    return this.#request("get_message", `/channels/${channelId}/messages/${messageId}`, options)
  }

  getDirectMessage(
    channelId: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertPositiveSnowflake(channelId, "Discord direct-message channel ID")
    assertPositiveSnowflake(messageId, "Discord direct-message message ID")
    return this.#request(
      "get_direct_message",
      `/channels/${channelId}/messages/${messageId}`,
      {
        ...options,
        maxResponseBytes: DIRECT_MESSAGE_RESPONSE_LIMITS.messageBytes,
        diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
        suppressFailureCause: true,
      },
    )
  }

  crosspostMessage(
    channelId: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(channelId, "Discord announcement-crosspost channel ID")
    assertSearchSnowflake(messageId, "Discord announcement-crosspost message ID")
    return this.#request(
      "crosspost_message",
      `/channels/${channelId}/messages/${messageId}/crosspost`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}/messages/{message.id}/crosspost",
        suppressFailureCause: true,
      },
    )
  }

  listPollAnswerVoters(
    channelId: string,
    messageId: string,
    answerId: number,
    options: PollVoterPageOptions = {},
  ): Promise<DiscordPollVoters> {
    assertSearchSnowflake(channelId, "Discord poll channel ID")
    assertSearchSnowflake(messageId, "Discord poll message ID")
    if (!Number.isSafeInteger(answerId) || answerId < 1) {
      throw new RangeError("Discord poll answer ID must be a positive safe integer")
    }
    assertSearchSnowflake(options.after, "Discord poll voter cursor")
    assertBoundedLimit(
      options.limit,
      POLL_LIMITS.voterPage,
      "Discord poll voter page limit",
    )
    return this.#request(
      "list_poll_answer_voters",
      `/channels/${channelId}/polls/${messageId}/answers/${answerId}${queryString({
        after: options.after,
        limit: options.limit,
      })}`,
      options,
    )
  }

  listMessagePins(
    channelId: string,
    options: MessagePinPageOptions = {},
  ): Promise<DiscordMessagePinPage> {
    assertSearchSnowflake(channelId, "Discord pin channel ID")
    assertBoundedLimit(
      options.limit,
      DISCORD_LIMITS.channelPins,
      "Discord message pin page limit",
    )
    assertIsoTimestamp(options.before, "Discord message pin cursor")
    return this.#request(
      "list_message_pins",
      `/channels/${channelId}/messages/pins${queryString({
        before: options.before,
        limit: options.limit,
      })}`,
      options,
    )
  }

  async pinMessage(
    channelId: string,
    messageId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertSearchSnowflake(channelId, "Discord pin channel ID")
    assertSearchSnowflake(messageId, "Discord pinned message ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "pin_message",
      `/channels/${channelId}/messages/pins/${messageId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
      },
    )
  }

  async unpinMessage(
    channelId: string,
    messageId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertSearchSnowflake(channelId, "Discord pin channel ID")
    assertSearchSnowflake(messageId, "Discord pinned message ID")
    encodeDiscordAuditReason(auditReason)
    await this.#request<void>(
      "unpin_message",
      `/channels/${channelId}/messages/pins/${messageId}`,
      {
        ...options,
        auditReason,
        automaticRateLimitRetry: false,
      },
    )
  }

  createBroadcastMessage(
    channelId: string,
    input: CreateBroadcastMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertPositiveSnowflake(channelId, "Discord broadcast message channel ID")
    if (channelId.startsWith("0")) throw new RangeError("Discord broadcast message channel ID must be canonical")
    const allowedMentions = broadcastMessageAllowedMentions(input)
    return this.#request("create_message", `/channels/${channelId}/messages`, {
      ...options,
      automaticRateLimitRetry: false,
      body: {
        allowed_mentions: allowedMentions,
        content: input.content,
        enforce_nonce: true,
        nonce: input.nonce,
      },
    })
  }

  createMessage(
    channelId: string,
    input: CreateMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertMessageContent(input.content)
    if (!input.nonce || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) {
      throw new RangeError(
        `Discord message nonce must contain between 1 and ${DISCORD_LIMITS.messageNonceCharacters} characters`,
      )
    }
    assertAllowedMentions(input.allowedMentions)
    const messageReference = input.reply
      ? {
          channel_id: channelId,
          fail_if_not_exists: true,
          guild_id: input.reply.guildId,
          message_id: input.reply.messageId,
          type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
        }
      : undefined
    return this.#request("create_message", `/channels/${channelId}/messages`, {
      ...options,
      body: {
        allowed_mentions: input.allowedMentions,
        content: input.content,
        enforce_nonce: true,
        ...(messageReference ? { message_reference: messageReference } : {}),
        nonce: input.nonce,
      },
    })
  }

  createDirectMessage(
    channelId: string,
    input: CreateDirectMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertPositiveSnowflake(channelId, "Discord direct-message channel ID")
    assertMessageContent(input.content)
    if (!input.nonce || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) {
      throw new RangeError(
        `Discord direct-message nonce must contain between 1 and ${DISCORD_LIMITS.messageNonceCharacters} characters`,
      )
    }
    assertSearchSnowflake(
      input.replyToMessageId,
      "Discord direct-message reply target ID",
    )
    return this.#request(
      "create_direct_message",
      `/channels/${channelId}/messages`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: {
            parse: [],
            replied_user: false,
          },
          content: input.content,
          enforce_nonce: true,
          ...(input.replyToMessageId === undefined
            ? {}
            : {
                message_reference: {
                  channel_id: channelId,
                  fail_if_not_exists: true,
                  message_id: input.replyToMessageId,
                  type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
                },
              }),
          nonce: input.nonce,
        },
        diagnosticRoute: "/channels/{channel.id}/messages",
        suppressFailureCause: true,
      },
    )
  }

  createDirectEmbedMessage(
    channelId: string,
    input: CreateDirectEmbedMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertCanonicalPositiveSnowflake(channelId, "Discord direct-message channel ID")
    const body = directStaticEmbedBody(input, true)
    return this.#request("create_direct_embed_message", `/channels/${channelId}/messages`, {
      ...options,
      automaticRateLimitRetry: false,
      body,
      diagnosticRoute: "/channels/{channel.id}/messages",
      maxResponseBytes: DIRECT_MESSAGE_RESPONSE_LIMITS.messageBytes,
      suppressFailureCause: true,
    })
  }

  async createDirectRichEmbedMessage(
    channelId: string,
    input: CreateDirectRichEmbedMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    const channel = directRichEmbedIdentity(channelId)
    const body = directRichEmbedBody(input, true)
    const capturedOptions = directRichEmbedOptions(options)
    assertDirectRichEmbedNotAborted(capturedOptions)
    const raw: unknown = await this.#request("create_direct_rich_embed_message", `/channels/${channel}/messages`, Object.assign(Object.create(null) as RequestParameters, {
      ...capturedOptions,
      automaticRateLimitRetry: false,
      body,
      diagnosticRoute: "/channels/{channel.id}/messages",
      expectedSuccessStatus: 200,
      maxResponseBytes: DIRECT_RICH_EMBED_LIMITS.responseBytes,
      suppressFailureCause: true,
    }))
    assertDirectRichEmbedNotAborted(capturedOptions)
    const captured = capturedDirectRichEmbedMessage(raw)
    assertDirectRichEmbedNotAborted(capturedOptions)
    return captured
  }

  createDirectComponentMessage(
    channelId: string,
    input: CreateDirectComponentMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertPositiveSnowflake(channelId, "Discord direct-message channel ID")
    assertCompiledComponentLayout(input.components)
    if (!input.nonce || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) {
      throw new RangeError(
        `Discord direct-message nonce must contain between 1 and ${DISCORD_LIMITS.messageNonceCharacters} characters`,
      )
    }
    assertSearchSnowflake(
      input.replyToMessageId,
      "Discord direct-message reply target ID",
    )
    return this.#request(
      "create_direct_message",
      `/channels/${channelId}/messages`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: {
            parse: [],
            replied_user: false,
          },
          components: input.components,
          enforce_nonce: true,
          flags: DISCORD_MESSAGE_FLAGS.isComponentsV2,
          ...(input.replyToMessageId === undefined
            ? {}
            : {
                message_reference: {
                  channel_id: channelId,
                  fail_if_not_exists: true,
                  message_id: input.replyToMessageId,
                  type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
                },
              }),
          nonce: input.nonce,
        },
        diagnosticRoute: "/channels/{channel.id}/messages",
        suppressFailureCause: true,
      },
    )
  }

  createDirectAttachmentMessage(
    channelId: string,
    input: CreateDirectAttachmentMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertPositiveSnowflake(channelId, "Discord direct-message channel ID")
    if (input.content !== undefined) assertMessageContent(input.content)
    if (
      !(input.bytes instanceof Uint8Array)
      || input.bytes.byteLength < 1
      || input.bytes.byteLength > DISCORD_LIMITS.attachmentBytes
    ) {
      throw new RangeError(
        `Discord direct-message attachment bytes must contain between 1 and ${DISCORD_LIMITS.attachmentBytes} bytes`,
      )
    }
    assertAttachmentFilename(input.filename)
    if (
      input.description !== undefined
      && (
        !input.description.trim()
        || input.description.length > DISCORD_LIMITS.attachmentDescriptionCharacters
      )
    ) {
      throw new RangeError(
        `Discord direct-message attachment description must contain 1-${DISCORD_LIMITS.attachmentDescriptionCharacters} characters`,
      )
    }
    if (input.description !== undefined) {
      assertValidUnicode(input.description, "Discord direct-message attachment description")
    }
    if (!input.nonce || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) {
      throw new RangeError(
        `Discord direct-message nonce must contain between 1 and ${DISCORD_LIMITS.messageNonceCharacters} characters`,
      )
    }
    assertSearchSnowflake(
      input.replyToMessageId,
      "Discord direct-message reply target ID",
    )
    const payload = {
      allowed_mentions: {
        parse: [],
        replied_user: false,
      },
      attachments: [{
        ...(input.description === undefined
          ? {}
          : { description: input.description }),
        filename: input.filename,
        id: "0",
      }],
      ...(input.content === undefined ? {} : { content: input.content }),
      enforce_nonce: true,
      ...(input.replyToMessageId === undefined
        ? {}
        : {
            message_reference: {
              channel_id: channelId,
              fail_if_not_exists: true,
              message_id: input.replyToMessageId,
              type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
            },
          }),
      nonce: input.nonce,
    }
    const form = new FormData()
    form.set("payload_json", JSON.stringify(payload))
    form.set("files[0]", new Blob([Uint8Array.from(input.bytes)]), input.filename)
    return this.#request(
      "create_direct_attachment_message",
      `/channels/${channelId}/messages`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}/messages",
        multipartBody: form,
        suppressFailureCause: true,
      },
    )
  }

  createMessageForward(
    targetChannelId: string,
    input: CreateMessageForwardInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(targetChannelId, "Discord message-forward target channel ID")
    assertSearchSnowflake(input.sourceChannelId, "Discord message-forward source channel ID")
    assertSearchSnowflake(input.sourceGuildId, "Discord message-forward source guild ID")
    assertSearchSnowflake(input.sourceMessageId, "Discord message-forward source message ID")
    if (input.sourceChannelId === targetChannelId) {
      throw new RangeError("Discord message-forward source and target channels must differ")
    }
    if (!input.nonce || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) {
      throw new RangeError(
        `Discord message-forward nonce must contain between 1 and ${DISCORD_LIMITS.messageNonceCharacters} characters`,
      )
    }
    return this.#request(
      "create_message_forward",
      `/channels/${targetChannelId}/messages`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: { parse: [], replied_user: false },
          enforce_nonce: true,
          flags: DISCORD_MESSAGE_FLAGS.suppressNotifications,
          message_reference: {
            channel_id: input.sourceChannelId,
            fail_if_not_exists: true,
            guild_id: input.sourceGuildId,
            message_id: input.sourceMessageId,
            type: DISCORD_MESSAGE_REFERENCE_TYPES.forward,
          },
          nonce: input.nonce,
        },
      },
    )
  }

  createComponentMessage(
    channelId: string,
    input: CreateComponentMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(channelId, "Discord component-message channel ID")
    assertCompiledComponentLayout(input.components)
    if (!input.nonce || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) {
      throw new RangeError(
        `Discord message nonce must contain between 1 and ${DISCORD_LIMITS.messageNonceCharacters} characters`,
      )
    }
    assertAllowedMentions(input.allowedMentions)
    if (input.reply) {
      assertSearchSnowflake(input.reply.guildId, "Discord component-message reply guild ID")
      assertSearchSnowflake(input.reply.messageId, "Discord component-message reply message ID")
    }
    const messageReference = input.reply
      ? {
          channel_id: channelId,
          fail_if_not_exists: true,
          guild_id: input.reply.guildId,
          message_id: input.reply.messageId,
          type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
        }
      : undefined
    return this.#request(
      "create_component_message",
      `/channels/${channelId}/messages`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: input.allowedMentions,
          components: input.components,
          enforce_nonce: true,
          flags: DISCORD_MESSAGE_FLAGS.isComponentsV2,
          ...(messageReference ? { message_reference: messageReference } : {}),
          nonce: input.nonce,
        },
      },
    )
  }

  async #componentMediaRequest(operation: "create_component_media_message" | "edit_component_media_message" | "get_component_media_message", route: string, options: Readonly<RequestOptions>, snapshot?: ComponentMediaNativeSnapshot): Promise<DiscordMessage> {
    assertComponentMediaNativeNotAborted(options)
    const parameters: RequestParameters = Object.assign(Object.create(null) as RequestParameters, {
      ...options,
      automaticRateLimitRetry: false,
      diagnosticRoute: operation === "create_component_media_message" ? "/channels/{channel.id}/messages" : "/channels/{channel.id}/messages/{message.id}",
      expectedSuccessStatus: 200,
      maxResponseBytes: COMPONENT_MEDIA_NATIVE_LIMITS.responseBytes,
      responseFormat: "text",
      suppressFailureCause: true,
    })
    if (snapshot && snapshot.uploads.length === 0) parameters.body = snapshot.body
    else if (snapshot) {
      try {
        const form = new FormData()
        form.set("payload_json", JSON.stringify(snapshot.body))
        for (const file of snapshot.uploads) form.set(`files[${file.slot}]`, new Blob([file.bytes]), file.filename)
        const request = new Request(`${this.#apiBaseUrl}${route}`, Object.assign(Object.create(null) as RequestInit, { method: DISCORD_REST_OPERATIONS[operation], body: form }))
        const encoded = await ATTACHMENT_EDIT_ENCODE_MULTIPART.call(request)
        assertComponentMediaNativeNotAborted(options)
        if (ATTACHMENT_EDIT_BLOB_SIZE.call(encoded) > COMPONENT_MEDIA_NATIVE_LIMITS.wireBytes) throw new RangeError()
        parameters.multipartBody = encoded
      } catch {
        assertComponentMediaNativeNotAborted(options)
        throw new RangeError("Discord component media encoded body is invalid or exceeds the supported bound")
      }
    }
    assertAttachmentEditSerialization()
    assertComponentMediaNativeNotAborted(options)
    const raw = await this.#request<unknown>(operation, route, parameters)
    assertComponentMediaNativeNotAborted(options)
    const result = componentMediaNativeResponse(raw)
    assertComponentMediaNativeNotAborted(options)
    return result
  }

  async createComponentMediaMessage(channelId: string, input: CreateComponentMediaMessageInput, options: RequestOptions = {}): Promise<DiscordMessage> {
    const channel = canonicalComponentMediaId(channelId), snapshot = componentMediaNativeSnapshot(input, channel, true), capturedOptions = captureComponentMediaNativeOptions(options)
    return this.#componentMediaRequest("create_component_media_message", `/channels/${channel}/messages`, capturedOptions, snapshot)
  }

  async editComponentMediaMessage(channelId: string, messageId: string, input: EditComponentMediaMessageInput, options: RequestOptions = {}): Promise<DiscordMessage> {
    const channel = canonicalComponentMediaId(channelId), message = canonicalComponentMediaId(messageId), snapshot = componentMediaNativeSnapshot(input, channel, false), capturedOptions = captureComponentMediaNativeOptions(options)
    return this.#componentMediaRequest("edit_component_media_message", `/channels/${channel}/messages/${message}`, capturedOptions, snapshot)
  }

  async getComponentMediaMessage(channelId: string, messageId: string, options: RequestOptions = {}): Promise<DiscordMessage> {
    const channel = canonicalComponentMediaId(channelId), message = canonicalComponentMediaId(messageId), capturedOptions = captureComponentMediaNativeOptions(options)
    return this.#componentMediaRequest("get_component_media_message", `/channels/${channel}/messages/${message}`, capturedOptions)
  }

  async createGuildRichEmbedMessage(channelId: string, input: CreateGuildRichEmbedMessageInput, options: RequestOptions = {}): Promise<DiscordMessage> {
    const channel = canonicalGuildRichEmbedId(channelId), body = guildRichEmbedBody(input, channel, true)
    const capturedOptions = captureGuildRichEmbedRequestOptions(options)
    assertGuildRichEmbedNotAborted(capturedOptions)
    const response = await this.#request<unknown>("create_guild_rich_embed_message", `/channels/${channel}/messages`, Object.assign(Object.create(null) as RequestParameters, {
      ...capturedOptions,
      automaticRateLimitRetry: false,
      body,
      diagnosticRoute: "/channels/{channel.id}/messages",
      expectedSuccessStatus: 200,
      maxResponseBytes: GUILD_RICH_EMBED_LIMITS.responseBytes,
      responseFormat: "text" as const,
      suppressFailureCause: true,
    }))
    assertGuildRichEmbedNotAborted(capturedOptions)
    const result = guildRichEmbedResponse(response)
    assertGuildRichEmbedNotAborted(capturedOptions)
    return result
  }

  async editGuildRichEmbedMessage(channelId: string, messageId: string, input: EditGuildRichEmbedMessageInput, options: RequestOptions = {}): Promise<DiscordMessage> {
    const channel = canonicalGuildRichEmbedId(channelId), message = canonicalGuildRichEmbedId(messageId), body = guildRichEmbedBody(input, channel, false)
    const capturedOptions = captureGuildRichEmbedRequestOptions(options)
    assertGuildRichEmbedNotAborted(capturedOptions)
    const response = await this.#request<unknown>("edit_guild_rich_embed_message", `/channels/${channel}/messages/${message}`, Object.assign(Object.create(null) as RequestParameters, {
      ...capturedOptions,
      automaticRateLimitRetry: false,
      body,
      diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
      expectedSuccessStatus: 200,
      maxResponseBytes: GUILD_RICH_EMBED_LIMITS.responseBytes,
      responseFormat: "text" as const,
      suppressFailureCause: true,
    }))
    assertGuildRichEmbedNotAborted(capturedOptions)
    const result = guildRichEmbedResponse(response)
    assertGuildRichEmbedNotAborted(capturedOptions)
    return result
  }

  async getGuildRichEmbedMessage(channelId: string, messageId: string, options: RequestOptions = {}): Promise<DiscordMessage> {
    const channel = canonicalGuildRichEmbedId(channelId), message = canonicalGuildRichEmbedId(messageId)
    const capturedOptions = captureGuildRichEmbedRequestOptions(options)
    assertGuildRichEmbedNotAborted(capturedOptions)
    const response = await this.#request<unknown>("get_guild_rich_embed_message", `/channels/${channel}/messages/${message}`, Object.assign(Object.create(null) as RequestParameters, {
      ...capturedOptions,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
      expectedSuccessStatus: 200,
      maxResponseBytes: GUILD_RICH_EMBED_LIMITS.responseBytes,
      responseFormat: "text" as const,
      suppressFailureCause: true,
    }))
    assertGuildRichEmbedNotAborted(capturedOptions)
    const result = guildRichEmbedResponse(response)
    assertGuildRichEmbedNotAborted(capturedOptions)
    return result
  }

  async createSilentEmbedMessage(channelId: string, input: CreateEmbedMessageInput, options: RequestOptions = {}): Promise<DiscordMessage> {
    const channel = canonicalSilentEmbedPublicationId(channelId), body = silentEmbedBody(input, channel)
    const capturedOptions = captureSilentEmbedPublicationRequestOptions(options)
    assertSilentEmbedNotAborted(capturedOptions)
    const response = await this.#request<unknown>("create_silent_embed_message", `/channels/${channel}/messages`, Object.assign(Object.create(null) as RequestParameters, {
      ...capturedOptions,
      automaticRateLimitRetry: false,
      body,
      diagnosticRoute: "/channels/{channel.id}/messages",
      expectedSuccessStatus: 200,
      maxResponseBytes: SILENT_EMBED_PUBLICATION_LIMITS.responseBytes,
      responseFormat: "text" as const,
      suppressFailureCause: true,
    }))
    assertSilentEmbedNotAborted(capturedOptions)
    const result = silentEmbedResponse(response)
    assertSilentEmbedNotAborted(capturedOptions)
    return result
  }

  createEmbedMessage(
    channelId: string,
    input: CreateEmbedMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(channelId, "Discord embed-message channel ID")
    assertCompiledEmbedLayout(input.embeds)
    if (input.content !== undefined) assertMessageContent(input.content)
    if (!input.nonce || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) {
      throw new RangeError(
        `Discord message nonce must contain between 1 and ${DISCORD_LIMITS.messageNonceCharacters} characters`,
      )
    }
    assertAllowedMentions(input.allowedMentions)
    if (input.reply) {
      assertSearchSnowflake(input.reply.guildId, "Discord embed-message reply guild ID")
      assertSearchSnowflake(input.reply.messageId, "Discord embed-message reply message ID")
    }
    const messageReference = input.reply
      ? {
          channel_id: channelId,
          fail_if_not_exists: true,
          guild_id: input.reply.guildId,
          message_id: input.reply.messageId,
          type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
        }
      : undefined
    return this.#request(
      "create_embed_message",
      `/channels/${channelId}/messages`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: input.allowedMentions,
          ...(input.content === undefined ? {} : { content: input.content }),
          embeds: input.embeds,
          enforce_nonce: true,
          ...(messageReference ? { message_reference: messageReference } : {}),
          nonce: input.nonce,
        },
      },
    )
  }

  createPoll(
    channelId: string,
    input: CreatePollInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(channelId, "Discord poll channel ID")
    assertCreatePollInput(input)
    return this.#request("create_poll", `/channels/${channelId}/messages`, {
      ...options,
      automaticRateLimitRetry: false,
      body: {
        enforce_nonce: true,
        nonce: input.nonce,
        poll: {
          allow_multiselect: input.allowMultiselect,
          answers: input.answers.map((answer) => ({
            poll_media: {
              ...(answer.customEmojiId !== undefined ? { emoji: { id: answer.customEmojiId } }
                : answer.emoji !== undefined ? { emoji: { name: answer.emoji } } : {}),
              text: answer.text,
            },
          })),
          duration: input.durationHours,
          layout_type: 1,
          question: { text: input.question },
        },
      },
    })
  }

  endPoll(
    channelId: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(channelId, "Discord poll channel ID")
    assertSearchSnowflake(messageId, "Discord poll message ID")
    return this.#request(
      "end_poll",
      `/channels/${channelId}/polls/${messageId}/expire`,
      {
        ...options,
        automaticRateLimitRetry: false,
      },
    )
  }

  createChannelFileMessage(
    channelId: string,
    input: CreateChannelFileMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertCanonicalPositiveSnowflake(channelId, "Discord channel file message channel ID")
    const snapshot = snapshotChannelFileMessageInput(input)
    const payload = {
      allowed_mentions: { parse: [], roles: [], users: snapshot.notifyUserIds ?? [], replied_user: snapshot.notifyReplyAuthor === true },
      ...(snapshot.reply ? { message_reference: {
        type: DISCORD_MESSAGE_REFERENCE_TYPES.default, channel_id: channelId, guild_id: snapshot.reply.guildId,
        message_id: snapshot.reply.messageId, fail_if_not_exists: true,
      } } : {}),
      attachments: snapshot.files.map((file, index) => ({ id: String(index), filename: file.filename,
        ...(file.description === undefined ? {} : { description: file.description }) })),
      ...(snapshot.content === undefined ? {} : { content: snapshot.content }),
      ...(snapshot.embeds === undefined ? {} : { embeds: snapshot.embeds }),
      enforce_nonce: true,
      flags: 0,
      nonce: snapshot.nonce,
      tts: false,
    }
    const form = new FormData()
    form.set("payload_json", JSON.stringify(payload))
    const inline = new Set(embedInlineUploads(snapshot).map(binding => binding.filename))
    for (const [index, file] of snapshot.files.entries()) {
      const type = inline.has(file.filename) ? inlineImageMime(file.filename) : ""
      form.set(`files[${index}]`, new Blob([file.bytes], { type }), file.filename)
    }
    return this.#request("create_channel_file_message", `/channels/${channelId}/messages`, {
      ...options,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/channels/{channel.id}/messages",
      expectedSuccessStatus: 200,
      maxResponseBytes: CHANNEL_FILE_MESSAGE_RESPONSE_LIMITS.messageBytes,
      multipartBody: form,
      suppressFailureCause: true,
    })
  }

  async getMessageForAttachmentEdit(
    channelId: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(channelId, "Discord attachment edit channel ID")
    assertCanonicalPositiveSnowflake(messageId, "Discord attachment edit message ID")
    const capturedOptions = captureAttachmentEditOptions(options)
    assertAttachmentEditNotAborted(capturedOptions)
    const raw: unknown = await this.#request("get_message_for_attachment_edit", `/channels/${channelId}/messages/${messageId}`, Object.assign(Object.create(null) as RequestParameters, {
      ...capturedOptions,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
      expectedSuccessStatus: 200,
      maxResponseBytes: MESSAGE_ATTACHMENT_EDIT_TRANSPORT_LIMITS.responseBytes,
      suppressFailureCause: true,
    }))
    assertAttachmentEditNotAborted(capturedOptions)
    const captured = capturedAttachmentEditResponse(raw)
    assertAttachmentEditNotAborted(capturedOptions)
    return captured
  }

  async editMessageAttachments(
    channelId: string,
    messageId: string,
    input: EditMessageAttachmentsInput,
    options: RequestOptions = {},
  ): Promise<unknown> {
    assertCanonicalPositiveSnowflake(channelId, "Discord attachment edit channel ID")
    assertCanonicalPositiveSnowflake(messageId, "Discord attachment edit message ID")
    const snapshot = snapshotMessageAttachmentEdit(input)
    const capturedOptions = captureAttachmentEditOptions(options)
    assertAttachmentEditNotAborted(capturedOptions)
    const route = `/channels/${channelId}/messages/${messageId}`
    const payload = {
      allowed_mentions: { parse: [], roles: [], users: [], replied_user: false },
      attachments: [...snapshot.retained.map(item => ({ id: item.id })), ...snapshot.uploads.map(item => ({
        id: String(item.slot), filename: item.filename,
        ...(Object.hasOwn(item, "description") ? { description: item.description } : {}),
      }))],
      ...(Object.hasOwn(snapshot, "content") ? { content: snapshot.content } : {}),
      ...(snapshot.embeds === undefined ? {} : { embeds: snapshot.embeds }),
    }
    const parameters: RequestParameters = Object.assign(Object.create(null) as RequestParameters, {
      ...capturedOptions,
      automaticRateLimitRetry: false,
      diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
      expectedSuccessStatus: 200,
      maxResponseBytes: MESSAGE_ATTACHMENT_EDIT_TRANSPORT_LIMITS.responseBytes,
      suppressFailureCause: true,
    })
    if (snapshot.uploads.length === 0) {
      if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > MESSAGE_ATTACHMENT_EDIT_TRANSPORT_LIMITS.wireBytes) {
        throw new RangeError("Discord message attachment edit encoded body exceeds the supported bound")
      }
      parameters.body = payload
    } else {
      try {
        const form = new FormData()
        form.set("payload_json", JSON.stringify(payload))
        const inline = new Set(snapshot.inlineUploads?.map(binding => binding.filename))
        for (const file of snapshot.uploads) {
          const type = inline.has(file.filename) ? inlineImageMime(file.filename) : ""
          form.set(`files[${file.slot}]`, new Blob([file.bytes], { type }), file.filename)
        }
        const request = new Request(`${this.#apiBaseUrl}${route}`, Object.assign(Object.create(null) as RequestInit, { method: "PATCH", body: form }))
        const encoded = await ATTACHMENT_EDIT_ENCODE_MULTIPART.call(request)
        assertAttachmentEditNotAborted(capturedOptions)
        if (ATTACHMENT_EDIT_BLOB_SIZE.call(encoded) > MESSAGE_ATTACHMENT_EDIT_TRANSPORT_LIMITS.wireBytes) {
          throw new RangeError()
        }
        parameters.multipartBody = encoded
      } catch {
        assertAttachmentEditNotAborted(capturedOptions)
        throw new RangeError("Discord message attachment edit encoded body is invalid or exceeds the supported bound")
      }
    }
    assertAttachmentEditNotAborted(capturedOptions)
    const raw: unknown = await this.#request("edit_message_attachments", route, parameters)
    assertAttachmentEditNotAborted(capturedOptions)
    const captured = capturedAttachmentEditResponse(raw)
    assertAttachmentEditNotAborted(capturedOptions)
    return captured
  }

  getChannelFileMessage(
    channelId: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertCanonicalPositiveSnowflake(channelId, "Discord channel file message channel ID")
    assertCanonicalPositiveSnowflake(messageId, "Discord channel file message ID")
    return this.#request("get_channel_file_message", `/channels/${channelId}/messages/${messageId}`, {
      ...options,
      diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
      expectedSuccessStatus: 200,
      maxResponseBytes: CHANNEL_FILE_MESSAGE_RESPONSE_LIMITS.messageBytes,
      suppressFailureCause: true,
    })
  }

  createAttachmentMessage(
    channelId: string,
    input: CreateAttachmentMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(channelId, "Discord attachment channel ID")
    if (input.content !== undefined) assertMessageContent(input.content)
    if (
      !(input.bytes instanceof Uint8Array)
      || input.bytes.byteLength < 1
      || input.bytes.byteLength > DISCORD_LIMITS.attachmentBytes
    ) {
      throw new RangeError(
        `Discord attachment bytes must contain between 1 and ${DISCORD_LIMITS.attachmentBytes} bytes`,
      )
    }
    assertAttachmentFilename(input.filename)
    if (
      input.description !== undefined
      && (
        !input.description.trim()
        || input.description.length > DISCORD_LIMITS.attachmentDescriptionCharacters
      )
    ) {
      throw new RangeError(
        `Discord attachment description must contain 1-${DISCORD_LIMITS.attachmentDescriptionCharacters} characters`,
      )
    }
    if (input.description !== undefined) {
      assertValidUnicode(input.description, "Discord attachment description")
    }
    if (!input.nonce || input.nonce.length > DISCORD_LIMITS.messageNonceCharacters) {
      throw new RangeError(
        `Discord message nonce must contain between 1 and ${DISCORD_LIMITS.messageNonceCharacters} characters`,
      )
    }
    assertAllowedMentions(input.allowedMentions)
    if (input.reply) {
      assertSearchSnowflake(input.reply.guildId, "Discord attachment reply guild ID")
      assertSearchSnowflake(input.reply.messageId, "Discord attachment reply message ID")
    }
    const messageReference = input.reply
      ? {
          channel_id: channelId,
          fail_if_not_exists: true,
          guild_id: input.reply.guildId,
          message_id: input.reply.messageId,
          type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
        }
      : undefined
    const payload = {
      allowed_mentions: input.allowedMentions,
      attachments: [{
        ...(input.description !== undefined ? { description: input.description } : {}),
        filename: input.filename,
        id: "0",
      }],
      ...(input.content !== undefined ? { content: input.content } : {}),
      enforce_nonce: true,
      ...(messageReference ? { message_reference: messageReference } : {}),
      nonce: input.nonce,
    }
    const form = new FormData()
    form.set("payload_json", JSON.stringify(payload))
    form.set("files[0]", new Blob([Uint8Array.from(input.bytes)]), input.filename)
    return this.#request("create_attachment_message", `/channels/${channelId}/messages`, {
      ...options,
      automaticRateLimitRetry: false,
      multipartBody: form,
    })
  }

  editMessage(
    channelId: string,
    messageId: string,
    input: EditMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertMessageContent(input.content)
    assertAllowedMentions(input.allowedMentions)
    return this.#request("edit_message", `/channels/${channelId}/messages/${messageId}`, {
      ...options,
      body: {
        allowed_mentions: input.allowedMentions,
        content: input.content,
      },
    })
  }

  editDirectMessage(
    channelId: string,
    messageId: string,
    content: string,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertPositiveSnowflake(channelId, "Discord direct-message channel ID")
    assertPositiveSnowflake(messageId, "Discord direct-message message ID")
    assertMessageContent(content)
    return this.#request(
      "edit_direct_message",
      `/channels/${channelId}/messages/${messageId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: {
            parse: [],
            replied_user: false,
          },
          content,
        },
        diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
        suppressFailureCause: true,
      },
    )
  }

  editDirectEmbedMessage(
    channelId: string,
    messageId: string,
    input: EditDirectEmbedMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertCanonicalPositiveSnowflake(channelId, "Discord direct-message channel ID")
    assertCanonicalPositiveSnowflake(messageId, "Discord direct-message message ID")
    const body = directStaticEmbedBody(input, false)
    return this.#request("edit_direct_embed_message", `/channels/${channelId}/messages/${messageId}`, {
      ...options,
      automaticRateLimitRetry: false,
      body,
      diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
      maxResponseBytes: DIRECT_MESSAGE_RESPONSE_LIMITS.messageBytes,
      suppressFailureCause: true,
    })
  }

  async editDirectRichEmbedMessage(
    channelId: string,
    messageId: string,
    input: EditDirectRichEmbedMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    const channel = directRichEmbedIdentity(channelId)
    const message = directRichEmbedIdentity(messageId)
    const body = directRichEmbedBody(input, false)
    const capturedOptions = directRichEmbedOptions(options)
    assertDirectRichEmbedNotAborted(capturedOptions)
    const raw: unknown = await this.#request("edit_direct_rich_embed_message", `/channels/${channel}/messages/${message}`, Object.assign(Object.create(null) as RequestParameters, {
      ...capturedOptions,
      automaticRateLimitRetry: false,
      body,
      diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
      expectedSuccessStatus: 200,
      maxResponseBytes: DIRECT_RICH_EMBED_LIMITS.responseBytes,
      suppressFailureCause: true,
    }))
    assertDirectRichEmbedNotAborted(capturedOptions)
    const captured = capturedDirectRichEmbedMessage(raw)
    assertDirectRichEmbedNotAborted(capturedOptions)
    return captured
  }

  async editDirectEmbedCaptionMessage(
    channelId: string,
    messageId: string,
    input: EditDirectEmbedCaptionMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    const channel = directRichEmbedIdentity(channelId)
    const message = directRichEmbedIdentity(messageId)
    const body = directEmbedCaptionBody(input)
    const capturedOptions = directRichEmbedOptions(options)
    assertDirectRichEmbedNotAborted(capturedOptions)
    const raw: unknown = await this.#request("edit_direct_embed_caption_message", `/channels/${channel}/messages/${message}`, Object.assign(Object.create(null) as RequestParameters, {
      ...capturedOptions,
      automaticRateLimitRetry: false,
      body,
      diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
      expectedSuccessStatus: 200,
      maxResponseBytes: DIRECT_RICH_EMBED_LIMITS.responseBytes,
      suppressFailureCause: true,
    }))
    assertDirectRichEmbedNotAborted(capturedOptions)
    const captured = capturedDirectRichEmbedMessage(raw)
    assertDirectRichEmbedNotAborted(capturedOptions)
    return captured
  }

  editDirectComponentMessage(
    channelId: string,
    messageId: string,
    input: EditDirectComponentMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertPositiveSnowflake(channelId, "Discord direct-message channel ID")
    assertPositiveSnowflake(messageId, "Discord direct-message message ID")
    assertCompiledComponentLayout(input.components)
    if (input.flags !== DISCORD_MESSAGE_FLAGS.isComponentsV2) {
      throw new RangeError(
        "Discord direct component-message edit must preserve the exact IS_COMPONENTS_V2 flag",
      )
    }
    return this.#request(
      "edit_direct_message",
      `/channels/${channelId}/messages/${messageId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: {
            parse: [],
            replied_user: false,
          },
          components: input.components,
          flags: input.flags,
        },
        diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
        suppressFailureCause: true,
      },
    )
  }

  editComponentMessage(
    channelId: string,
    messageId: string,
    input: EditComponentMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(channelId, "Discord component-message channel ID")
    assertSearchSnowflake(messageId, "Discord component-message message ID")
    assertCompiledComponentLayout(input.components)
    if (
      !Number.isSafeInteger(input.flags)
      || input.flags < 0
      || input.flags > 0xFF_FF_FF_FF
      || (input.flags & DISCORD_MESSAGE_FLAGS.isComponentsV2) === 0
    ) {
      throw new RangeError(
        "Discord component-message edit flags must preserve IS_COMPONENTS_V2",
      )
    }
    assertAllowedMentions(input.allowedMentions)
    return this.#request(
      "edit_component_message",
      `/channels/${channelId}/messages/${messageId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: input.allowedMentions,
          components: input.components,
          flags: input.flags,
        },
      },
    )
  }

  editEmbedMessage(
    channelId: string,
    messageId: string,
    input: EditEmbedMessageInput,
    options: RequestOptions = {},
  ): Promise<DiscordMessage> {
    assertSearchSnowflake(channelId, "Discord embed-message channel ID")
    assertSearchSnowflake(messageId, "Discord embed-message message ID")
    assertCompiledEmbedLayout(input.embeds)
    if (input.content) assertMessageContent(input.content)
    assertAllowedMentions(input.allowedMentions)
    return this.#request(
      "edit_embed_message",
      `/channels/${channelId}/messages/${messageId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        body: {
          allowed_mentions: input.allowedMentions,
          content: input.content,
          embeds: input.embeds,
        },
      },
    )
  }

  async addOwnReaction(
    channelId: string,
    messageId: string,
    emoji: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(channelId, "Discord reaction channel ID")
    assertPositiveSnowflake(messageId, "Discord reaction message ID")
    const encodedEmoji = encodedReactionEmoji(emoji)
    await this.#request<void>(
      "add_own_reaction",
      `/channels/${channelId}/messages/${messageId}/reactions/${encodedEmoji}/@me`,
      {
        ...options,
        diagnosticRoute: "/channels/{channel.id}/messages/{message.id}/reactions/{emoji}/@me",
        expectedSuccessStatus: 204,
      },
    )
  }

  async deleteOwnReaction(
    channelId: string,
    messageId: string,
    emoji: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(channelId, "Discord reaction channel ID")
    assertPositiveSnowflake(messageId, "Discord reaction message ID")
    const encodedEmoji = encodedReactionEmoji(emoji)
    await this.#request<void>(
      "delete_own_reaction",
      `/channels/${channelId}/messages/${messageId}/reactions/${encodedEmoji}/@me`,
      {
        ...options,
        diagnosticRoute: "/channels/{channel.id}/messages/{message.id}/reactions/{emoji}/@me",
        expectedSuccessStatus: 204,
      },
    )
  }

  async listReactionUsers(
    channelId: string,
    messageId: string,
    emoji: string,
    options: ReactionUserPageOptions = {},
  ): Promise<DiscordUser[]> {
    assertPositiveSnowflake(channelId, "Discord reaction channel ID")
    assertPositiveSnowflake(messageId, "Discord reaction message ID")
    assertSearchSnowflake(options.after, "Discord reaction user cursor")
    assertBoundedLimit(
      options.limit,
      REACTION_LIMITS.userPage,
      "Discord reaction user page limit",
    )
    if (options.type !== undefined && options.type !== 0 && options.type !== 1) {
      throw new RangeError("Discord reaction type must be normal or burst")
    }
    const encodedEmoji = encodedReactionEmoji(emoji)
    const query = queryString({
      after: options.after,
      limit: options.limit,
      type: options.type,
    })
    return this.#request<DiscordUser[]>(
      "list_reaction_users",
      `/channels/${channelId}/messages/${messageId}/reactions/${encodedEmoji}${query}`,
      {
        ...(options.signal ? { signal: options.signal } : {}),
        diagnosticRoute: "/channels/{channel.id}/messages/{message.id}/reactions/{emoji}",
        expectedSuccessStatus: 200,
      },
    )
  }

  async deleteUserReaction(
    channelId: string,
    messageId: string,
    emoji: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(channelId, "Discord reaction channel ID")
    assertPositiveSnowflake(messageId, "Discord reaction message ID")
    assertPositiveSnowflake(userId, "Discord reaction user ID")
    const encodedEmoji = encodedReactionEmoji(emoji)
    await this.#request<void>(
      "delete_user_reaction",
      `/channels/${channelId}/messages/${messageId}/reactions/${encodedEmoji}/${userId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}/messages/{message.id}/reactions/{emoji}/{user.id}",
        expectedSuccessStatus: 204,
      },
    )
  }

  async deleteAllMessageReactionsForEmoji(
    channelId: string,
    messageId: string,
    emoji: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(channelId, "Discord reaction channel ID")
    assertPositiveSnowflake(messageId, "Discord reaction message ID")
    const encodedEmoji = encodedReactionEmoji(emoji)
    await this.#request<void>(
      "delete_all_message_reactions_for_emoji",
      `/channels/${channelId}/messages/${messageId}/reactions/${encodedEmoji}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}/messages/{message.id}/reactions/{emoji}",
        expectedSuccessStatus: 204,
      },
    )
  }

  async deleteAllMessageReactions(
    channelId: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(channelId, "Discord reaction channel ID")
    assertPositiveSnowflake(messageId, "Discord reaction message ID")
    await this.#request<void>(
      "delete_all_message_reactions",
      `/channels/${channelId}/messages/${messageId}/reactions`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}/messages/{message.id}/reactions",
        expectedSuccessStatus: 204,
      },
    )
  }

  searchGuildMessages(
    guildId: string,
    options: GuildMessageSearchOptions = {},
  ): Promise<DiscordMessageSearchIndexing | DiscordMessageSearchResponse> {
    assertBoundedLimit(
      options.limit,
      DISCORD_LIMITS.guildMessageSearch,
      "Discord guild message search limit",
    )
    assertIntegerRange(
      options.offset,
      0,
      DISCORD_LIMITS.searchOffset,
      "Discord guild message search offset",
    )
    assertIntegerRange(
      options.slop,
      0,
      DISCORD_LIMITS.searchSlop,
      "Discord guild message search slop",
    )
    if (
      options.content !== undefined
      && options.content.length > DISCORD_LIMITS.searchContentCharacters
    ) {
      throw new RangeError(
        `Discord guild message search content must not exceed ${DISCORD_LIMITS.searchContentCharacters} characters`,
      )
    }
    assertBoundedArray(
      options.channelIds,
      DISCORD_LIMITS.searchChannelIds,
      "Discord guild message search channel IDs",
    )
    assertSearchSnowflakes(
      options.channelIds,
      "Discord guild message search channel IDs",
    )
    for (const [name, values] of [
      ["author IDs", options.authorIds],
      ["mentioned role IDs", options.mentionRoleIds],
      ["mentioned user IDs", options.mentionUserIds],
      ["replied-to message IDs", options.repliedToMessageIds],
      ["replied-to user IDs", options.repliedToUserIds],
    ] as const) {
      assertBoundedArray(
        values,
        DISCORD_LIMITS.searchFilterIds,
        `Discord guild message search ${name}`,
      )
      assertSearchSnowflakes(values, `Discord guild message search ${name}`)
    }
    assertBoundedArray(
      options.authorTypes,
      DISCORD_LIMITS.searchFilterStrings,
      "Discord guild message search author types",
    )
    assertBoundedArray(
      options.embedTypes,
      DISCORD_LIMITS.searchFilterStrings,
      "Discord guild message search embed types",
    )
    assertBoundedArray(
      options.has,
      DISCORD_LIMITS.searchFilterStrings,
      "Discord guild message search has filters",
    )
    assertAllowedValues(
      options.authorTypes,
      SEARCH_AUTHOR_TYPES,
      "Discord guild message search author types",
    )
    assertAllowedValues(
      options.embedTypes,
      SEARCH_EMBED_TYPES,
      "Discord guild message search embed types",
    )
    assertAllowedValues(
      options.has,
      SEARCH_HAS_TYPES,
      "Discord guild message search has filters",
    )
    assertBoundedStrings(
      options.attachmentFilenames,
      DISCORD_LIMITS.searchFilterStrings,
      DISCORD_LIMITS.searchFilenameCharacters,
      "Discord guild message search attachment filenames",
    )
    for (const [name, values] of [
      ["attachment extensions", options.attachmentExtensions],
      ["embed providers", options.embedProviders],
      ["link hostnames", options.linkHostnames],
    ] as const) {
      assertBoundedStrings(
        values,
        DISCORD_LIMITS.searchFilterStrings,
        DISCORD_LIMITS.searchFilterCharacters,
        `Discord guild message search ${name}`,
      )
    }
    assertAllowedValue(
      options.sortBy,
      SEARCH_SORT_BY_VALUES,
      "Discord guild message search sort field",
    )
    assertAllowedValue(
      options.sortOrder,
      SEARCH_SORT_ORDER_VALUES,
      "Discord guild message search sort order",
    )
    assertSearchSnowflake(options.minId, "Discord guild message search minimum ID")
    assertSearchSnowflake(options.maxId, "Discord guild message search maximum ID")
    if (options.minId && options.maxId && BigInt(options.minId) >= BigInt(options.maxId)) {
      throw new RangeError("Discord guild message search minimum ID must be less than maximum ID")
    }
    if (options.slop !== undefined && !options.content?.trim()) {
      throw new RangeError("Discord guild message search slop requires content")
    }
    if (options.sortBy === "relevance" && options.sortOrder !== undefined) {
      throw new RangeError("Discord guild message search sort order cannot accompany relevance")
    }
    const route = `/guilds/${guildId}/messages/search${queryString({
      attachment_extension: options.attachmentExtensions,
      attachment_filename: options.attachmentFilenames,
      author_id: options.authorIds,
      author_type: options.authorTypes,
      channel_id: options.channelIds,
      content: options.content,
      embed_provider: options.embedProviders,
      embed_type: options.embedTypes,
      has: options.has,
      include_nsfw: options.includeNsfw,
      limit: options.limit,
      link_hostname: options.linkHostnames,
      max_id: options.maxId,
      mention_everyone: options.mentionEveryone,
      mentions: options.mentionUserIds,
      mentions_role_id: options.mentionRoleIds,
      min_id: options.minId,
      offset: options.offset,
      pinned: options.pinned,
      replied_to_message_id: options.repliedToMessageIds,
      replied_to_user_id: options.repliedToUserIds,
      slop: options.slop,
      sort_by: options.sortBy,
      sort_order: options.sortOrder,
    })}`
    return this.#request("search_guild_messages", route, options)
  }

  listActiveGuildThreads(
    guildId: string,
    options: RequestOptions = {},
  ): Promise<DiscordThreadList> {
    return this.#request("list_active_guild_threads", `/guilds/${guildId}/threads/active`, options)
  }

  listPublicArchivedThreads(
    channelId: string,
    options: ArchivedThreadPageOptions = {},
  ): Promise<DiscordThreadList> {
    assertIntegerRange(
      options.limit,
      DISCORD_LIMITS.archivedThreadsMinimum,
      DISCORD_LIMITS.archivedThreads,
      "Discord archived thread limit",
    )
    assertIsoTimestamp(options.before, "Discord public archived thread cursor")
    return this.#request(
      "list_public_archived_threads",
      `/channels/${channelId}/threads/archived/public${queryString({
        before: options.before,
        limit: options.limit,
      })}`,
      options,
    )
  }

  listPrivateArchivedThreads(
    channelId: string,
    options: ArchivedThreadPageOptions = {},
  ): Promise<DiscordThreadList> {
    assertIntegerRange(
      options.limit,
      DISCORD_LIMITS.archivedThreadsMinimum,
      DISCORD_LIMITS.archivedThreads,
      "Discord archived thread limit",
    )
    assertIsoTimestamp(options.before, "Discord private archived thread cursor")
    return this.#request(
      "list_private_archived_threads",
      `/channels/${channelId}/threads/archived/private${queryString({
        before: options.before,
        limit: options.limit,
      })}`,
      options,
    )
  }

  listJoinedPrivateArchivedThreads(
    channelId: string,
    options: ArchivedThreadPageOptions = {},
  ): Promise<DiscordThreadList> {
    assertIntegerRange(
      options.limit,
      DISCORD_LIMITS.archivedThreadsMinimum,
      DISCORD_LIMITS.archivedThreads,
      "Discord archived thread limit",
    )
    assertSearchSnowflake(options.before, "Discord joined-private archived thread cursor")
    return this.#request(
      "list_joined_private_archived_threads",
      `/channels/${channelId}/users/@me/threads/archived/private${queryString({
        before: options.before,
        limit: options.limit,
      })}`,
      options,
    )
  }

  async deleteMessage(
    channelId: string,
    messageId: string,
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    await this.#request<void>("delete_message", `/channels/${channelId}/messages/${messageId}`, {
      ...options,
      auditReason,
    })
  }

  async deleteDirectMessage(
    channelId: string,
    messageId: string,
    options: RequestOptions = {},
  ): Promise<void> {
    assertPositiveSnowflake(channelId, "Discord direct-message channel ID")
    assertPositiveSnowflake(messageId, "Discord direct-message message ID")
    await this.#request<void>(
      "delete_direct_message",
      `/channels/${channelId}/messages/${messageId}`,
      {
        ...options,
        automaticRateLimitRetry: false,
        diagnosticRoute: "/channels/{channel.id}/messages/{message.id}",
        expectedSuccessStatus: 204,
        suppressFailureCause: true,
      },
    )
  }

  async bulkDeleteMessages(
    channelId: string,
    messageIds: readonly string[],
    auditReason: string,
    options: RequestOptions = {},
  ): Promise<void> {
    await this.#request<void>("bulk_delete_messages", `/channels/${channelId}/messages/bulk-delete`, {
      ...options,
      auditReason,
      body: { messages: messageIds },
    })
  }
}
