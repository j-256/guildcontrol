import { SCHEMA_VERSION } from "./constants.js"
import type { GuildChangeSetPlan, GuildChangeSetRequest } from "./guild-change-set-plan.js"
import type { GuildChangeSetService } from "./guild-change-set-service.js"

function stateView(state: GuildChangeSetPlan["before"]) {
  const { channelId, parentId, roleId, permission, selectedOverwrite, parentSynchronized, destinationSynchronized, roleAuthority } = state
  return {
    channelId, parentId, roleId, permission, selectedOverwrite, parentSynchronized, destinationSynchronized, roleAuthority,
    targetAccess: state.targetAccess.map(({ permission, before }) => ({ permission, before })),
    coverage: state.coverage,
  }
}

export function guildChangeSetView(
  plan: Awaited<ReturnType<GuildChangeSetService["plan"]>>,
  request: GuildChangeSetRequest,
) {
  const { status, digest, blocker, operationKeyHash, progress } = plan
  const { guildId, channelId, anchorChannelId, destinationParentId, placement, roleId, permission, state } = request
  const base = {
    schemaVersion: SCHEMA_VERSION, status, digest, blocker, operationKeyHash, progress,
    target: { guildId, channelId, anchorChannelId, destinationParentId, placement, roleId, permission, state },
  }
  if (!("before" in plan)) return base
  return {
    ...base,
    applicationId: plan.applicationId, botId: plan.botId, guildId: plan.guildId,
    before: stateView(plan.before), intermediate: stateView(plan.intermediate), after: stateView(plan.after),
    steps: plan.steps.map(({ kind, writeRequired, effect }) => {
      if (effect.kind === "placement") {
        const { current, desired, positionWrites, sourceParentChannelId, destinationParentChannelId, sourcePermission, destinationPermission, targetMovePermission, sourceCapacity, destinationCapacity } = effect
        return { kind, writeRequired, effect: { kind: effect.kind, current, desired, positionWrites, sourceParentChannelId, destinationParentChannelId, sourcePermission, destinationPermission, targetMovePermission, sourceCapacity, destinationCapacity } }
      }
      const { action, changes, botPermission, currentOverwrite, desiredOverwrite, parentSync, targetAccess } = effect
      return { kind, writeRequired, effect: { kind: effect.kind, action, changes, botPermission, currentOverwrite, desiredOverwrite, parentSync, targetAccess } }
    }),
  }
}

export type GuildChangeSetReviewView = Extract<ReturnType<typeof guildChangeSetView>, { steps: unknown }>
