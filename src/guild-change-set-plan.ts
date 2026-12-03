import type { ActivityStore } from "./activity-log.js"
import { ChannelOrderingService, normalizeChannelOrderingRequest, type ChannelOrderingPlan, type ChannelOrderingRequest } from "./channel-ordering-service.js"
import { ChannelPermissionOverwriteService, normalizeChannelPermissionOverwriteRequest, type ChannelPermissionOverwritePlan, type ChannelPermissionOverwriteRequest } from "./channel-permission-overwrite-service.js"
import { canonicalChannelMoveSyncId, canonicalChannelMoveSyncOverwrites, captureChannelMoveSyncData, captureChannelMoveSyncRequestOptions, CHANNEL_MOVE_SYNC_VOLATILE_FIELDS } from "./channel-move-sync.js"
import { DISCORD_CHANNEL_FLAGS, DISCORD_CHANNEL_TYPES } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import type { GatewayChannelLayoutSource } from "./gateway-channel-layout.js"
import { collectGuildChannelEvidence, DIRECT_GUILD_CHANNEL_TYPES, exactGatewayChannelLayout, sameGatewayChannelLayout } from "./guild-channel-evidence.js"
import { exactIsoTimestampInstant, normalizeExactIsoTimestamp } from "./exact-iso-timestamp.js"
import { stableString } from "./normalize.js"
import { operationKeyHash, type OperationStore } from "./operation-store.js"
import { evaluateGuildMemberPermissions } from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { reviewedPlanDigest } from "./reviewed-plan.js"
import { normalizeDiscordRoleInventory } from "./role-administration-service.js"
import type { DiscordChannel, RequestOptions } from "./types.js"

export interface GuildChangeSetRequest extends ChannelOrderingRequest {
  destinationParentId: string | null
  roleId: string
  permission: "VIEW_CHANNEL" | "SEND_MESSAGES"
  state: "allow" | "deny"
  acknowledgePartialExecution: true
  acknowledgeParentSyncChange: true
  acknowledgeEveryone?: true
}

const projectionBlockers = new WeakMap<Error, string>()

function blocked(code: string, message: string): never {
  const error = new Error(message)
  projectionBlockers.set(error, code)
  throw error
}

export function guildChangeSetBlocker(error: unknown): string {
  return (error instanceof Error && projectionBlockers.get(error)) || "evidence-or-request-unavailable"
}

export type GuildChangeSetStepKind = "placement" | "access"
const fields = new Set(["guildId", "channelId", "anchorChannelId", "destinationParentId", "placement", "roleId", "permission", "state", "auditReason", "operationKey", "acknowledgePartialExecution", "acknowledgeParentSyncChange", "acknowledgeEveryone"])

function placementRequest(r: GuildChangeSetRequest, operationKey: string): ChannelOrderingRequest {
  return { guildId: r.guildId, channelId: r.channelId, anchorChannelId: r.anchorChannelId, placement: r.placement, auditReason: r.auditReason, operationKey }
}

function accessRequest(r: GuildChangeSetRequest, operationKey: string): ChannelPermissionOverwriteRequest {
  return { channelId: r.channelId, targetId: r.roleId, targetType: "role", auditReason: r.auditReason, operationKey, mode: "update", changes: [{ permission: r.permission, state: r.state }] }
}

export function normalizeGuildChangeSetRequest(input: GuildChangeSetRequest): GuildChangeSetRequest {
  const r = captureChannelMoveSyncData(input)
  if (!r || typeof r !== "object" || Array.isArray(r) || Object.keys(r).some(key => !fields.has(key))
    || r.acknowledgePartialExecution !== true || r.acknowledgeParentSyncChange !== true
    || ("acknowledgeEveryone" in r && r.acknowledgeEveryone !== true)
    || (r.roleId === r.guildId && r.acknowledgeEveryone !== true)
    || (r.permission !== "VIEW_CHANNEL" && r.permission !== "SEND_MESSAGES")
    || (r.state !== "allow" && r.state !== "deny")) throw new RangeError("Invalid guild change-set fields or acknowledgements")
  for (const id of [r.channelId, r.anchorChannelId, r.guildId, r.roleId]) canonicalChannelMoveSyncId(id)
  if (r.destinationParentId !== null) canonicalChannelMoveSyncId(r.destinationParentId)
  normalizeChannelOrderingRequest(placementRequest(r, r.operationKey))
  normalizeChannelPermissionOverwriteRequest(accessRequest(r, r.operationKey))
  return Object.freeze({ ...r })
}

export function guildChangeSetChildRequest(r: GuildChangeSetRequest, kind: "access", proofKey: Uint8Array): ChannelPermissionOverwriteRequest
export function guildChangeSetChildRequest(r: GuildChangeSetRequest, kind: "placement", proofKey: Uint8Array): ChannelOrderingRequest
export function guildChangeSetChildRequest(r: GuildChangeSetRequest, kind: GuildChangeSetStepKind, proofKey: Uint8Array): ChannelOrderingRequest | ChannelPermissionOverwriteRequest
export function guildChangeSetChildRequest(r: GuildChangeSetRequest, kind: GuildChangeSetStepKind, proofKey: Uint8Array) {
  const key = reviewedPlanDigest(proofKey, ["guild-change-set-child-key.v1", kind, operationKeyHash(r.operationKey)]).split(":")[1]!
  return kind === "placement" ? placementRequest(r, key) : accessRequest(r, key)
}

export function guildChangeSetChildEffect(kind: GuildChangeSetStepKind, plan: ChannelOrderingPlan | ChannelPermissionOverwritePlan) {
  if (kind === "placement" && "positionWrites" in plan) {
    const { current, desired, positionWrites, destinationParentChannelId, sourceParentChannelId, destinationCapacity, sourceCapacity, destinationPermission, sourcePermission, targetMovePermission, status, mode } = plan
    return { kind, current, desired, positionWrites, destinationParentChannelId, sourceParentChannelId, destinationCapacity, sourceCapacity, destinationPermission, sourcePermission, targetMovePermission, status, mode }
  }
  if (kind === "access" && "desiredOverwrite" in plan) {
    const { action, changes, currentOverwrite, desiredOverwrite, targetAccess, parentSync, botPermission, status } = plan
    return { kind, action, changes, currentOverwrite, desiredOverwrite, targetAccess, parentSync, botPermission, status }
  }
  throw new RangeError("Child effect does not match the change-set step")
}

export interface GuildChangeSetPlannerOptions {
  client: Pick<DiscordClient, "getGuild" | "getGuildMember" | "getGuildRoles" | "getGuildChannels" | "getCurrentApplication" | "getCurrentUser">
  layoutSource: GatewayChannelLayoutSource
  proofKey: Uint8Array
  policy: ScopePolicy
  activityStore: ActivityStore
}

function unavailable(): never { throw new Error("Guild change-set projection cannot perform a mutation") }

const projectionStore: OperationStore = {
  get: async () => undefined, reserve: unavailable, finish: unavailable,
}

export class GuildChangeSetPlanner {
  constructor(private readonly dependencies: GuildChangeSetPlannerOptions) {}

  async plan(applicationId: string, botId: string, input: GuildChangeSetRequest, supplied: RequestOptions = {}) {
    const request = normalizeGuildChangeSetRequest(input)
    const options = captureChannelMoveSyncRequestOptions(supplied)
    const { client, layoutSource, policy, activityStore, proofKey } = this.dependencies
    const { guildId, channelId, roleId, destinationParentId } = request
    canonicalChannelMoveSyncId(applicationId)
    canonicalChannelMoveSyncId(botId)
    policy.assertGuildChangeSetAllowed(guildId, channelId)
    policy.assertChannelPermissionOverwriteAllowed({ id: channelId, guild_id: guildId, type: DISCORD_CHANNEL_TYPES.text })
    for (const id of [request.anchorChannelId, destinationParentId]) {
      if (id !== null && !policy.channelIdReadable(id)) blocked("endpoint-outside-read-scope", "Guild change-set endpoints are outside configured read scope")
    }
    options.signal?.throwIfAborted()
    const baseline = exactGatewayChannelLayout(layoutSource.getChannelLayout(guildId), guildId)
    async function read<T>(pending: Promise<T>): Promise<T> {
      const result = await pending
      options.signal?.throwIfAborted()
      return captureChannelMoveSyncData(result)
    }
    const [application, user, guild, member, roles, evidence] = await Promise.all([
      read(client.getCurrentApplication(options)), read(client.getCurrentUser(options)), read(client.getGuild(guildId, options)),
      read(client.getGuildMember(guildId, botId, options)), read(client.getGuildRoles(guildId, options)),
      collectGuildChannelEvidence({ guildId, layoutSource, readChannels: () => read(client.getGuildChannels(guildId, options)) }),
    ])
    options.signal?.throwIfAborted()
    if (!sameGatewayChannelLayout(baseline, exactGatewayChannelLayout(layoutSource.getChannelLayout(guildId), guildId))) {
      blocked("topology-changed", "Guild change-set topology changed during authorization reads")
    }
    if (!layoutSource.layoutEnabled || application.id !== applicationId || application.bot?.id !== botId || application.bot.bot !== true
      || user.id !== botId || user.bot !== true || user.system || application.bot.system || guild.id !== guildId
      || member.user?.id !== botId || member.user.bot !== true || member.user.system || member.pending === true) blocked("identity-unavailable", "Guild change-set identity evidence is incomplete")
    if (member.communication_disabled_until != null && exactIsoTimestampInstant(normalizeExactIsoTimestamp(member.communication_disabled_until)) > BigInt(Date.now()) * 1_000_000n) {
      blocked("bot-timeout", "Guild change-set bot is timed out")
    }
    const roleInventory = normalizeDiscordRoleInventory(roles, guildId)
    const role = roleInventory.find(row => row.id === roleId)
    const authority = evaluateGuildMemberPermissions({ guildId, member, roles })
    if (!role || !authority.complete || roleId !== guildId && (role.managed || role.management.type !== "standard"
      || role.position >= authority.highestRolePosition || (BigInt(role.permissions) & ~BigInt(authority.effectivePermissions)) !== 0n)) blocked("role-authority-unproven", "Guild change-set role hierarchy or permission subset is unproven")

    const layout = structuredClone(evidence.layout)
    const hasModeledMetadata = (type: number) => DIRECT_GUILD_CHANNEL_TYPES.has(type) && type !== DISCORD_CHANNEL_TYPES.directory
    const channels = structuredClone(evidence.channels).filter(row => policy.channelIdReadable(row.id) && hasModeledMetadata(row.type))
    const visibleIds = new Set(channels.map(row => row.id))
    const unsupportedRows = layout.channels.filter(row => !hasModeledMetadata(row.type))
    const coverage = {
      topologyCount: layout.channels.length,
      modeledVisibleCount: visibleIds.size,
      policyExcludedCount: layout.channels.filter(row => !policy.channelIdReadable(row.channelId)).length,
      obfuscatedCount: evidence.view.obfuscatedChannelCount,
      unsupportedCount: unsupportedRows.length,
      unsupportedObfuscatedCount: unsupportedRows.filter(row => row.obfuscated).length,
    }
    for (const row of channels) {
      if (row.flags !== undefined && (!Number.isSafeInteger(row.flags) || row.flags < 0
        || (BigInt(row.flags) & BigInt(DISCORD_CHANNEL_FLAGS.channelObfuscated)) !== 0n)) {
        blocked("channel-visibility-unproven", "Guild change-set channel visibility evidence disagrees")
      }
    }
    function channel(id: string): DiscordChannel {
      const found = channels.find(row => row.id === id)
      if (!found) blocked("channel-evidence-unavailable", "Required guild change-set channel metadata is unavailable")
      return found
    }
    const target = channel(channelId)
    const anchor = channel(request.anchorChannelId)
    if (target.type !== DISCORD_CHANNEL_TYPES.text || anchor.type !== DISCORD_CHANNEL_TYPES.text || (anchor.parent_id ?? null) !== destinationParentId) blocked("channel-type-or-destination-mismatch", "Guild change-set requires ordinary text channels and an exact destination")
    policy.assertChannelPermissionOverwriteAllowed(target)
    for (const id of [target.parent_id, destinationParentId]) {
      if (id != null) {
        const parent = channel(id)
        if (parent.type !== DISCORD_CHANNEL_TYPES.category || !policy.channelIdReadable(id)) {
          blocked("parent-outside-scope", "Guild change-set parent is unavailable or outside configured read scope")
        }
      }
    }
    const snapshotClient = {
      getChannel: async (id: string) => channel(id),
      getGuild: async () => guild, getGuildMember: async () => member, getGuildRoles: async () => roles,
      getGuildChannels: async () => channels, editChannelPermissionOverwrite: unavailable,
      deleteChannelPermissionOverwrite: unavailable, modifyGuildChannelPositions: unavailable,
    }
    const frozenLayout: GatewayChannelLayoutSource = {
      layoutEnabled: true,
      getChannelLayout: () => ({
        ...layout, channels: layout.channels.map(row => ({ ...row, obfuscated: row.obfuscated || !visibleIds.has(row.channelId) })),
      }),
      getChannelLayoutStatus: unavailable, subscribeChannelLayouts: unavailable,
    }
    const shared = { client: snapshotClient, operationStore: projectionStore, policy, activityStore }
    const placement = new ChannelOrderingService({ ...shared, layoutSource: frozenLayout })
    const access = new ChannelPermissionOverwriteService(shared)
    const accessInput = guildChangeSetChildRequest(request, "access", proofKey)
    const placementInput = guildChangeSetChildRequest(request, "placement", proofKey)
    const planAccess = () => access.projectChangeSetAccess(applicationId, botId, accessInput, options)
    const planPlacement = async () => {
      const plan = await placement.plan(applicationId, botId, placementInput, options)
      const affected = new Set([...plan.current.sourceGroupOrder, ...plan.current.destinationGroupOrder])
      if ([...affected].some(id => !policy.channelIdReadable(id) || !channels.some(row => row.id === id))) {
        blocked("affected-group-outside-scope", "Guild change-set affected sibling group is outside visible, configured read scope")
      }
      return plan
    }
    const roleAuthority = { targetPermissions: role.permissions, targetPosition: role.position, botHighestPosition: authority.highestRolePosition, botGuildPermissions: authority.effectivePermissions }
    const roleProof = reviewedPlanDigest(proofKey, ["guild-change-set-roles.v1", roleInventory, guild.owner_id, [...member.roles].sort(), member.communication_disabled_until ?? null])
    function snapshot(accessPlan: ChannelPermissionOverwritePlan) {
      const rows = canonicalChannelMoveSyncOverwrites(target.permission_overwrites)
      const matches = (id: string | null) => id === null ? null : stableString(rows) === stableString(canonicalChannelMoveSyncOverwrites(channel(id).permission_overwrites))
      const metadata = channels.map(row => {
        const management = Object.fromEntries(Object.entries(row).filter(([key]) => !(CHANNEL_MOVE_SYNC_VOLATILE_FIELDS as readonly string[]).includes(key)))
        if (row.permission_overwrites !== undefined) management.permission_overwrites = canonicalChannelMoveSyncOverwrites(row.permission_overwrites)
        return management
      })
      return { channelId, parentId: target.parent_id ?? null, roleId, permission: request.permission,
        selectedOverwrite: rows.find(row => row.id === roleId && row.type === 0) ?? null,
        targetAccess: accessPlan.targetAccess.impacts.map(({permission, before}) => ({permission, before})),
        parentSynchronized: matches(target.parent_id ?? null), destinationSynchronized: matches(destinationParentId),
        topology: structuredClone(layout.channels), roleAuthority, coverage,
        survivorProof: reviewedPlanDigest(proofKey, ["guild-change-set-survivors.v1", metadata, roleProof, evidence.view.httpMode]),
      }
    }
    const before = snapshot(await planAccess())
    const states = [before]
    const steps = []
    const kinds: GuildChangeSetStepKind[] = request.state === "deny" ? ["access","placement"] : ["placement","access"]
    for (const kind of kinds) {
      options.signal?.throwIfAborted()
      const plan = kind === "placement" ? await planPlacement() : await planAccess()
      const writeRequired = plan.status === "planned"
      steps.push({kind, writeRequired, effect: guildChangeSetChildEffect(kind, plan)})
      if ("positionWrites" in plan) {
        for (const write of plan.positionWrites) {
          const entry = layout.channels.find(row => row.channelId === write.channelId)!
          entry.position = write.submittedPosition
          if (write.parentChange) entry.parentChannelId = write.parentChange.destinationParentChannelId
          const http = channels.find(row => row.id === write.channelId)
          if (http) {
            http.position = write.submittedPosition
            if (write.parentChange) http.parent_id = entry.parentChannelId
          }
        }
      } else if (writeRequired) {
        const desired = plan.desiredOverwrite
        if (!desired) throw new Error("Guild change-set access projection lacks a desired overwrite")
        target.permission_overwrites = [...target.permission_overwrites!.filter(row => row.id !== roleId),
          { id: roleId, type: 0, allow: desired.allow, deny: desired.deny }]
      }
      states.push(snapshot(await planAccess()))
    }
    options.signal?.throwIfAborted()
    return { applicationId, botId, guildId, before, intermediate: states[1]!, after: states[2]!, steps }
  }
}

export type GuildChangeSetPlan = Awaited<ReturnType<GuildChangeSetPlanner["plan"]>>
