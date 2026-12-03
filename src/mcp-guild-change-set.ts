import type { GuildChangeSetRequest } from "./guild-change-set-plan.js"
import type { GuildChangeSetReviewView } from "./guild-change-set-view.js"

function describeState(label: string, state: GuildChangeSetReviewView["before"]): string {
  const sync = (value: boolean | null) => value === null ? "no category" : value ? "matches category" : "differs from category"
  const row = state.selectedOverwrite
  const baseline = state.targetAccess.map(effect => `${effect.permission} ${effect.before}`).join(", ")
  return `${label}: parent ${state.parentId ?? "root"}, overwrite ${row ? `allow ${row.allow}, deny ${row.deny}` : "absent"}, role baseline ${baseline}, parent policy ${sync(state.parentSynchronized)}, destination policy ${sync(state.destinationSynchronized)}`
}

export function guildChangeSetConfirmationMessage(plan: GuildChangeSetReviewView, request: GuildChangeSetRequest): string {
  const audience = request.roleId === request.guildId ? "@everyone (guild-wide baseline)" : `role ${request.roleId}`
  const lines = [
    `Approve the displayed change set in guild ${plan.guildId} using application ${plan.applicationId} and bot ${plan.botId}?`,
    `Place text channel ${request.channelId} ${request.placement} anchor ${request.anchorChannelId} under ${request.destinationParentId ?? "root"}. Set ${request.permission} to explicit ${request.state} for ${audience}.`,
    describeState("Before", plan.before),
    describeState("Intermediate", plan.intermediate),
    describeState("Final", plan.after),
  ]
  for (const [index, step] of plan.steps.entries()) {
    const effect = step.effect
    const checkpoint = plan.progress.find(entry => entry.kind === step.kind)
    lines.push(`Step ${index + 1}: ${step.kind}, ${checkpoint?.status ?? "untouched"}, ${step.writeRequired ? "write required" : "already current"}.`)
    if (effect.kind === "placement") {
      lines.push(
        `Source sibling order (${effect.sourceParentChannelId ?? "root"}): ${effect.current.sourceGroupOrder.join(", ")} -> ${effect.desired.sourceGroupOrder.join(", ")}.`,
        `Destination sibling order (${effect.destinationParentChannelId ?? "root"}): ${effect.current.destinationGroupOrder.join(", ")} -> ${effect.desired.destinationGroupOrder.join(", ")}.`,
        `Placement preserves all overwrites. Raw positions: ${effect.positionWrites.map(write => `${write.channelId} ${write.beforeRawPosition} -> ${write.submittedPosition}`).join(", ") || "unchanged"}.`,
        `Bot management authority at source and destination: ${effect.sourcePermission.manageChannels} and ${effect.destinationPermission.manageChannels}. Source and destination child counts after placement: ${effect.sourceCapacity.childCountAfter ?? "guild root"} and ${effect.destinationCapacity.childCountAfter ?? "guild root"}.`,
      )
    } else {
      lines.push(`Bot authority on the child before and after this overwrite: VIEW_CHANNEL ${effect.botPermission.viewChannelBefore} -> ${effect.botPermission.viewChannelAfter}, MANAGE_ROLES ${effect.botPermission.manageRolesBefore} -> ${effect.botPermission.manageRolesAfter}.`)
      lines.push(`Explicit overwrite changes: ${effect.changes.map(change => `${change.permission} ${change.state}`).join(", ")}. Other rows and bits are preserved.`)
    }
  }
  lines.push(
    `Role hierarchy: selected position ${plan.before.roleAuthority.targetPosition}, highest bot position ${plan.before.roleAuthority.botHighestPosition}.`,
    `Coverage: ${plan.before.coverage.topologyCount} topology entries, ${plan.before.coverage.modeledVisibleCount} with modeled metadata. Local read policy excludes ${plan.before.coverage.policyExcludedCount}. Gateway obfuscates ${plan.before.coverage.obfuscatedCount}. Unsupported types account for ${plan.before.coverage.unsupportedCount}, including ${plan.before.coverage.unsupportedObfuscatedCount} obfuscated. These counts can overlap. Opaque entries establish topology only.`,
    "Member roles combine. Administrator and member-specific overwrites can change actual access. A matching category policy can propagate later changes.",
    "If execution stops, the intermediate state may persist. Each remaining write requires matching approved effects and authority. Recovery requires fresh review.",
    `Audit reason (untrusted text): ${JSON.stringify(request.auditReason)}`,
    `Operation hash ${plan.operationKeyHash}. Reviewed digest ${plan.digest}.`,
  )
  return lines.join("\n")
}
