export * from "./thread-discovery.js"
export * from "./thread-discovery-service.js"
export * from "./channel-type-conversion.js"
export * from "./channel-type-conversion-service.js"
import { isMainModule } from "./entrypoint.js"

export * from "./activity-log.js"
export * from "./activity-review.js"
export * from "./announcement-crosspost-service.js"
export * from "./announcement-subscription-service.js"
export * from "./application-command-audit-service.js"
export * from "./application-command-definition-read-service.js"
export * from "./application-emoji-service.js"
export * from "./application-posture.js"
export * from "./application-role-connection-metadata-audit-service.js"
export * from "./application-role-connection-metadata-definition.js"
export * from "./application-role-connection-metadata-service.js"
export * from "./application-sku-audit-service.js"
export * from "./audit-log-service.js"
export * from "./absolute-timeout.js"
export * from "./administration-service.js"
export * from "./attachment-file.js"
export * from "./attachment-message-service.js"
export * from "./channel-file-publication-service.js"
export * from "./message-attachment-edit-service.js"
export * from "./automod-service.js"
export * from "./ban-audit-service.js"
export * from "./bot-install.js"
export * from "./bot-profile-file.js"
export * from "./bot-profile-service.js"
export * from "./bot-profile.js"
export * from "./guild-bot-profile.js"
export * from "./guild-bot-profile-service.js"
export * from "./channel-administration-service.js"
export * from "./channel-initial-overwrites.js"
export type { InitialChannelPositionEvidence } from "./channel-initial-position.js"
export * from "./channel-clone-service.js"
export * from "./channel-deletion-service.js"
export * from "./channel-inventory-service.js"
export * from "./channel-metadata-service.js"
export * from "./channel-ordering-service.js"
export * from "./channel-permission-overwrite-service.js"
export * from "./component-link.js"
export * from "./component-layout.js"
export * from "./component-media-layout.js"
export * from "./component-media-request.js"
export * from "./component-media-proof.js"
export * from "./component-message-service.js"
export * from "./component-templates.js"
export * from "./embed-layout.js"
export * from "./direct-rich-embed.js"
export * from "./application-tags.js"
export * from "./direct-runtime-embed.js"
export * from "./silent-embed-publication.js"
export * from "./guild-rich-embed.js"
export * from "./guild-runtime-embed.js"
export * from "./guild-rich-embed-message-service.js"
export * from "./application-tag-service.js"
export * from "./embed-message-service.js"
export * from "./catalog.js"
export * from "./config.js"
export * from "./config-review.js"
export * from "./config-workbench-html.js"
export * from "./config-document.js"
export * from "./config-operator.js"
export * from "./config-recipes.js"
export * from "./constants.js"
export * from "./coordination-note.js"
export * from "./coordination-note-service.js"
export * from "./coordination-playbook.js"
export * from "./deletion-service.js"
export * from "./direct-message-service.js"
export * from "./discord-client.js"
export * from "./discord-reference.js"
export * from "./discord-gateway.js"
export * from "./errors.js"
export * from "./gateway-channel-layout.js"
export * from "./gateway-discovery.js"
export * from "./gateway-events.js"
export * from "./gateway-identify-coordinator.js"
export * from "./gateway-topology.js"
export * from "./gateway-voice-channel-status.js"
export * from "./forum-post-service.js"
export * from "./forum-tag-service.js"
export * from "./guild-application-command-definition.js"
export * from "./guild-application-command-service.js"
export * from "./guild-blueprint-starters.js"
export * from "./guild-blueprint-preview.js"
export * from "./guild-scaffold-service.js"
export * from "./guild-blueprint-capture-service.js"
export * from "./guild-blueprint-service.js"
export * from "./guild-expression-file.js"
export * from "./guild-expression-service.js"
export * from "./guild-incident.js"
export * from "./guild-incident-service.js"
export * from "./guild-media.js"
export * from "./guild-media-file.js"
export * from "./guild-media-service.js"
export * from "./guild-profile.js"
export * from "./guild-resource-read-service.js"
export * from "./guild-profile-service.js"
export * from "./guild-channel-evidence.js"
export * from "./guild-template-service.js"
export * from "./public-template-client.js"
export * from "./public-template-service.js"
export * from "./public-template-analysis.js"
export * from "./guild-template-projection.js"
export * from "./guild-layout-preview.js"
export * from "./guild-webhook-audit-service.js"
export * from "./guild-security-audit.js"
export * from "./guild-security-audit-service.js"
export * from "./host-activation-html.js"
export * from "./host-activation.js"
export * from "./host-adapters.js"
export * from "./host-detection.js"
export * from "./host-inspection.js"
export * from "./host-launcher-update.js"
export * from "./host-launcher-release.js"
export * from "./integration-service.js"
export * from "./invalid-request-pressure.js"
export * from "./interaction-limiter.js"
export * from "./interaction-service.js"
export * from "./invite-service.js"
export * from "./event-invite.js"
export * from "./event-invite-service.js"
export * from "./stream-invite.js"
export * from "./embedded-invite.js"
export * from "./invite-target-audit.js"
export * from "./invite-target-audit-service.js"
export * from "./invite-target-change.js"
export * from "./invite-target-replacement.js"
export * from "./invite-target-change-service.js"
export {
  SelectedInviteService,
  normalizeSelectedInviteCreationRequest,
  normalizeStreamInviteCreationRequest,
  normalizeEmbeddedInviteCreationRequest,
  streamInviteCapabilityByteBound,
  embeddedInviteCapabilityByteBound,
  type SelectedInviteServiceClient,
  type SelectedInviteServiceOptions,
  type SelectedInviteCreationRequest,
  type SelectedInviteCreationPlan,
  type SelectedInviteCreationResult,
  type NormalizedSelectedInviteCreationRequest,
  type StreamInviteCreationRequest,
  type StreamInviteCreationPlan,
  type StreamInviteCreationResult,
  type NormalizedStreamInviteCreationRequest,
  type EmbeddedInviteCreationRequest,
  type EmbeddedInviteCreationPlan,
  type EmbeddedInviteCreationResult,
  type NormalizedEmbeddedInviteCreationRequest,
} from "./selected-invite-service.js"
export * from "./message-attachment-read-service.js"
export * from "./message-pin-service.js"
export * from "./local-file.js"
export * from "./member-directory-service.js"
export * from "./member-role-service.js"
export * from "./member-voice-service.js"
export * from "./mcp-guidance.js"
export * from "./mcp-instructions.js"
export * from "./mcp.js"
export * from "./stdio-lifecycle.js"
export * from "./normalize.js"
export * from "./observability-catalog.js"
export * from "./observability-config.js"
export * from "./observability.js"
export * from "./onboard-html.js"
export * from "./onboard.js"
export * from "./onboarding-service.js"
export * from "./operation-store.js"
export * from "./operator.js"
export * from "./permission-service.js"
export * from "./permissions.js"
export * from "./policy.js"
export * from "./profile.js"
export * from "./request-button.js"
export * from "./reviewed-plan.js"
export * from "./role-administration-service.js"
export * from "./role-configuration-service.js"
export * from "./role-deletion-service.js"
export * from "./role-ordering-service.js"
export * from "./scheduled-event-service.js"
export * from "./service.js"
export * from "./setup-presets.js"
export * from "./channel-move-sync-service.js"
export * from "./channel-move-sync.js"
export * from "./stage-self-service.js"
export * from "./stage-self.js"
export * from "./stage-participant-service.js"
export * from "./stage-participant.js"
export * from "./exact-iso-timestamp.js"
export * from "./stage-instance-service.js"
export * from "./stage-event-association.js"
export * from "./stage-event-association-service.js"
export * from "./thread-creation-service.js"
export * from "./thread-governance-service.js"
export * from "./webhook-avatar.js"
export * from "./webhook-avatar-file.js"
export * from "./webhook-avatar-service.js"
export * from "./webhook-service.js"
export * from "./webhook-credential-store.js"
export * from "./webhook-message-service.js"
export * from "./welcome-screen-service.js"
export * from "./voice-channel-status-service.js"
export * from "./voice-region-service.js"
export * from "./write-coordination.js"
export * from "./widget-settings-service.js"
export * from "./guild-settings-service.js"
export * from "./guild-community-service.js"
export * from "./guild-features.js"
export * from "./guild-feature-service.js"
export type * from "./types.js"

if (isMainModule(import.meta.url)) {
  process.stderr.write(
    "[guildctl] The package library entrypoint does not run an MCP server. Use `guildctl serve --config FILE` or `node dist/bin.js serve --config FILE`.\n",
  )
  process.exitCode = 1
}

export * from "./webhook-thread-publication.js"
export * from "./webhook-thread-publication-service.js"
export * from "./webhook-thread-message-change.js"
export * from "./webhook-thread-message-change-service.js"

export { MEMBER_EXPORT_FIELDS, MEMBER_EXPORT_FORMAT, MEMBER_EXPORT_LIMITS, MEMBER_EXPORT_WARNINGS, normalizeMemberExportRequest,
  type MemberExportArtifact, type MemberExportContext, type MemberExportCoverage, type MemberExportDocument,
  type MemberExportLimits, type MemberExportRecord, type MemberExportRequest, type MemberExportResult,
  type MemberExportTimestamp, type NormalizedMemberExportRequest } from "./member-export.js"
export { buildMemberExportArtifact, serializeMemberExportDocument } from "./member-export-artifact.js"
export { validateMemberExportResult } from "./member-export-mcp-contract.js"
export { GuildMemberExportService, type GuildMemberExportServiceOptions } from "./member-export-service.js"
export { GuildResourceCandidateService, type GuildResourceCandidateServiceOptions } from "./guild-resource-candidate-service.js"
export { CANDIDATE_LIMITS, normalizeFindGuildResourcesRequest, type CandidateCoverage, type CandidateMember, type FindGuildResourcesRequest, type NormalizedFindGuildResourcesRequest, type GuildResourceCandidate, type FindGuildResourcesResult, type CandidateReason, type ResourceKind } from "./guild-resource-candidates.js"
export type { ActiveThreadMetadataRequest, ActiveThreadMetadataObservation, ActiveThreadMetadataParent, ActiveThreadMetadataRow, ActiveThreadMetadataReason } from "./thread-discovery.js"
export { GuildOverviewService, type GuildOverviewServiceOptions } from "./guild-overview-service.js"
export {
  GUILD_OVERVIEW_FAILURE_CODES,
  GUILD_OVERVIEW_LIMITS,
  GUILD_OVERVIEW_WARNINGS,
  GuildOverviewEvidenceError,
  normalizeGuildOverviewRequest,
  type GuildOverviewActiveThreadObservation,
  type GuildOverviewActiveThreadParent,
  type GuildOverviewActiveThreadsSection,
  type GuildOverviewChannelsSection,
  type GuildOverviewFailureCode,
  type GuildOverviewMemberCounts,
  type GuildOverviewMemberEvidence,
  type GuildOverviewMemberTypesSection,
  type GuildOverviewMetricsEvidence,
  type GuildOverviewMetricsSection,
  type GuildOverviewPremiumTier,
  type GuildOverviewRequest,
  type GuildOverviewResult,
  type GuildOverviewRolesSection,
  type GuildOverviewThreadTypeCount,
  type GuildOverviewUnavailableSection,
  type NormalizedGuildOverviewRequest,
} from "./guild-overview.js"
