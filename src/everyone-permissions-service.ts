import { randomUUID } from "node:crypto"
import { z } from "./lazy-z.js"
import type { ActivityStore, RoleConfigurationActivity } from "./activity-log.js"
import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import { encodeDiscordAuditReason, everyonePermissionsEvidenceClient, type DiscordClient } from "./discord-client.js"
import { DiscordApiError } from "./errors.js"
import type { GatewayChannelLayoutSource } from "./gateway-channel-layout.js"
import { guildChannelAnalysisCoverage } from "./guild-channel-coverage.js"
import { readGuildSecurityAuditIdentity } from "./guild-security-audit-identity.js"
import { collectGuildChannelEvidence } from "./guild-channel-evidence.js"
import { modeledRoleImpactChannels } from "./member-role-service.js"
import { captureChannelMoveSyncValue } from "./channel-move-sync.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { stableString } from "./normalize.js"
import { operationKeyHash, type OperationStore, type StandardOperationReceipt } from "./operation-store.js"
import {
  discordPermissionBitfield, discordPermissionNames, DISCORD_PERMISSION_NAMES,
  evaluatePrincipalPermissions, type DiscordPermissionName, type PrincipalPermissionSubject,
} from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, requireReviewedPlanDigest, reviewedPlanDigest } from "./reviewed-plan.js"
import { canonicalPermissionNames, normalizeDiscordRoleInventory } from "./role-administration-service.js"
import type { DiscordChannel, DiscordRole, RequestOptions } from "./types.js"
import { writeGuildCollectionTarget, writeResourceTarget, type WriteCoordinator } from "./write-coordination.js"

const KIND = "everyone-permissions"
const LIMITATION = "Additional roles, individual overwrites, timeouts, and thread membership can change an individual member's effective permissions."
const canonicalId = z.string().regex(/^[1-9][0-9]{0,19}$/u).refine(id => BigInt(id) <= DISCORD_SNOWFLAKE_MAX)
const permissions = z.array(z.enum(DISCORD_PERMISSION_NAMES)).max(DISCORD_PERMISSION_NAMES.length)
export const everyonePermissionsInput = z.strictObject({
  acknowledgeGuildWideChange: z.literal(true).describe("Acknowledge that changing @everyone can affect ordinary member access across the guild"),
  auditReason: z.string().min(1).max(DISCORD_LIMITS.auditReasonEncodedCharacters)
    .describe("Reason bound to the review and sent to Discord when applying the role change"),
  grantPermissions: permissions.optional().describe("Named permissions to add. Exclude ADMINISTRATOR and permissions selected for revocation"),
  guildId: canonicalId.describe("Exact guild ID identifying the default @everyone role"),
  operationKey: z.string().describe("Unique one-shot operation key. Keep it unchanged between planning and execution"),
  revokePermissions: permissions.optional().describe("Named permissions to remove. At least one grant or revocation is required"),
})

export interface EveryonePermissionsRequest {
  acknowledgeGuildWideChange: true
  auditReason: string
  grantPermissions?: readonly DiscordPermissionName[] | undefined
  guildId: string
  operationKey: string
  revokePermissions?: readonly DiscordPermissionName[] | undefined
}

function captureRequest(input: EveryonePermissionsRequest) {
  const request = everyonePermissionsInput.parse(captureChannelMoveSyncValue(input))
  encodeDiscordAuditReason(request.auditReason)
  const grant = canonicalPermissionNames(request.grantPermissions)
  const revoke = canonicalPermissionNames(request.revokePermissions)
  if (!grant.length && !revoke.length || grant.some(name => revoke.includes(name)) || grant.includes("ADMINISTRATOR")) {
    throw new RangeError("Specify distinct permission deltas without an Administrator grant")
  }
  return { ...request, grantPermissions: grant, revokePermissions: revoke, operationKeyHash: operationKeyHash(request.operationKey) }
}

interface Options {
  activityStore: ActivityStore
  client: Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getGuild" | "getGuildRoles" | "getGuildRole" | "getGuildMember" | "getGuildChannels" | "modifyGuildRole">
  layoutSource: GatewayChannelLayoutSource
  operationStore: OperationStore
  policy: Pick<ScopePolicy, "assertEveryonePermissionsAllowed" | "channelIdReadable">
  writeCoordinator: WriteCoordinator
}

export class EveryonePermissionsService {
  readonly #key = createReviewedPlanKey()
  readonly #client: Options["client"]
  constructor(private readonly options: Options) {
    this.#client = everyonePermissionsEvidenceClient(options.client)
  }

  async #review(applicationId: string, botId: string, request: ReturnType<typeof captureRequest>, options: RequestOptions) {
    const client = this.#client
    const { layoutSource, policy } = this.options
    const { guildId, grantPermissions, revokePermissions } = request
    policy.assertEveryonePermissionsAllowed(guildId)
    await readGuildSecurityAuditIdentity(client, { applicationId, botId }, options)
    const [guild, member, inventory, topology] = await Promise.all([
      client.getGuild(guildId, options), client.getGuildMember(guildId, botId, options), client.getGuildRoles(guildId, options),
      collectGuildChannelEvidence({ guildId, layoutSource, readChannels: () => client.getGuildChannels(guildId, options) }),
    ])
    canonicalId.parse(applicationId)
    canonicalId.parse(botId)
    canonicalId.parse(guild.owner_id)
    if (guild.id !== guildId || member.user?.id !== botId || member.user.bot !== true || !Array.isArray(member.roles)
      || member.roles.includes(guildId) || member.pending === true || member.communication_disabled_until != null) {
      throw new Error("Incomplete guild or connector bot identity and authority")
    }
    if (topology.layout.channels.some(channel => !policy.channelIdReadable(channel.channelId))) {
      throw new Error("Guild-wide impact requires read scope for every direct channel")
    }
    if (topology.view.obfuscatedChannelCount > 0) throw new Error("Hidden channel metadata prevents guild-wide impact review")
    const coverage = guildChannelAnalysisCoverage(topology.layout.channels)
    const roles = normalizeDiscordRoleInventory(inventory, guildId)
    if (roles.some(role => !canonicalId.safeParse(role.id).success || role.unknownPermissionBits !== "0" || role.unknownFieldCount > 0)) {
      throw new Error("Unknown role evidence prevents guild-wide permission review")
    }
    const current = inventory.find(role => role.id === guildId)!
    const currentBits = BigInt(current.permissions)
    const desiredBits = (currentBits | discordPermissionBitfield(grantPermissions)) & ~discordPermissionBitfield(revokePermissions)
    const desired = { ...current, permissions: String(desiredBits) }
    const proposed = inventory.map(role => role.id === guildId ? desired : role)
    const connector: PrincipalPermissionSubject = { kind: "connector", id: botId, member }
    const ordinary: PrincipalPermissionSubject = { kind: "role", id: guildId }
    const evaluate = (roleSet: DiscordRole[], subject: PrincipalPermissionSubject, channel?: DiscordChannel) => {
      const evidence = evaluatePrincipalPermissions({
        subject, roles: roleSet, guildId, guildOwnerId: guild.owner_id!, requestedPermissions: DISCORD_PERMISSION_NAMES,
        ...(channel ? { channel, permissionChannel: channel } : {}),
      })
      if (evidence.confidence !== "complete" || evidence.unknownPermissionBits !== "0") throw new Error("Incomplete or unknown permission evidence")
      return evidence.effectivePermissionNames.filter(name => !evidence.ineffectivePermissions.includes(name))
    }
    const botBefore = evaluate(inventory, connector)
    const botAfter = evaluate(proposed, connector)
    if (!member.roles.some(id => roles.some(role => role.id === id && role.position > 0))
      || !botBefore.includes("MANAGE_ROLES") || !botAfter.includes("MANAGE_ROLES")
      || grantPermissions.some(name => !botBefore.includes(name))) {
      throw new Error("Insufficient connector hierarchy, MANAGE_ROLES or grant authority before or after the change")
    }
    const channels = modeledRoleImpactChannels(topology.channels, guildId, new Set(roles.map(role => role.id))).map(channel => {
      const before = evaluate(inventory, ordinary, channel)
      const after = evaluate(proposed, ordinary, channel)
      const connectorBefore = evaluate(inventory, connector, channel)
      const connectorAfter = evaluate(proposed, connector, channel)
      const gains = after.filter(name => !before.includes(name))
      if (!connectorBefore.includes("VIEW_CHANNEL") || !connectorAfter.includes("VIEW_CHANNEL")
        || gains.some(name => !connectorBefore.includes(name))) {
        throw new Error("Guild baseline would exceed connector channel authority or remove required visibility")
      }
      const overwrite = channel.permission_overwrites?.find(entry => entry.type === 0 && entry.id === guildId)
      const shield = overwrite ? BigInt(overwrite.allow!) | BigInt(overwrite.deny!) : 0n
      const shieldedPermissions = discordPermissionNames((currentBits ^ desiredBits) & shield)
      return { channelId: channel.id, before, after, connectorBefore, connectorAfter, changed: stableString(before) !== stableString(after), shieldedPermissions }
    })
    const review = {
      applicationId, botId, guildId, roleId: guildId, operationKeyHash: request.operationKeyHash,
      grantPermissions, revokePermissions, currentPermissions: discordPermissionNames(currentBits),
      proposedPermissions: discordPermissionNames(desiredBits), botBefore, botAfter, channels, coverage,
      limitation: LIMITATION, auditReason: request.auditReason, acknowledgeGuildWideChange: true,
      status: coverage.status !== "complete" ? "blocked" : currentBits === desiredBits ? "already-current" : "planned",
      writeRequired: currentBits !== desiredBits, executable: coverage.status === "complete",
    }
    const digest = reviewedPlanDigest(this.#key, {
      domain: KIND, review, ownerId: guild.owner_id, memberRoles: [...member.roles].sort(),
      roles: [...inventory].sort((a, b) => a.id.localeCompare(b.id)), layout: topology.layout,
      overwrites: topology.channels.map(channel => ({ id: channel.id, overwrites: channel.permission_overwrites })),
    })
    return { desired, plan: { ...review, digest, schemaVersion: SCHEMA_VERSION } }
  }

  async plan(applicationId: string, botId: string, input: EveryonePermissionsRequest, options: RequestOptions) {
    return (await this.#review(applicationId, botId, captureRequest(input), captureNativeRequestOptions(options))).plan
  }

  async execute(applicationId: string, botId: string, input: EveryonePermissionsRequest, digest: string, options: RequestOptions) {
    const request = captureRequest(input)
    requireReviewedPlanDigest(digest)
    const capturedOptions = captureNativeRequestOptions(options)
    const client = this.#client
    const { activityStore, operationStore, writeCoordinator } = this.options
    const fresh = async () => {
      const { desired, plan } = await this.#review(applicationId, botId, request, capturedOptions)
      if (plan.digest !== digest) throw new Error("Guild-wide permission plan changed")
      if (!plan.executable) throw new Error("Unsupported direct channel types prevent complete guild-wide impact review")
      return { desired, plan }
    }
    const { plan } = await fresh()
    const { guildId, operationKeyHash: key } = request
    if (await operationStore.get(KIND, key)) throw new Error("Guild-wide permission operation key is spent")
    const result = { guildId, roleId: guildId, planDigest: digest, operationKeyHash: key, schemaVersion: SCHEMA_VERSION }
    if (!plan.writeRequired) return { ...result, status: "already-current" as const }
    return writeCoordinator.run({
      kind: KIND, planDigest: digest, operationKeyHash: key, targets: [
        writeResourceTarget("role", guildId), writeResourceTarget("member", botId),
        writeGuildCollectionTarget("roles", guildId), writeGuildCollectionTarget("channels", guildId),
        ...plan.channels.map(channel => writeResourceTarget("channel", channel.channelId)),
      ],
    }, async () => {
      const { desired } = await fresh()
      const id = randomUUID()
      const receipt = (status: StandardOperationReceipt["status"], error: string | null): StandardOperationReceipt => ({
        kind: KIND, activityId: id, guildId, operationKeyHash: key, planDigest: digest, resourceId: status === "completed" ? guildId : null,
        status, error, schemaVersion: 1, timestamp: new Date().toISOString(), verification: status === "completed" ? "match" : null,
      })
      const record = async (item: StandardOperationReceipt) => {
        const entry: RoleConfigurationActivity = { kind: KIND, id, guildId, roleId: guildId, requestedFields: ["permissions"],
          operationKeyHash: key, planDigest: digest, schemaVersion: SCHEMA_VERSION, timestamp: item.timestamp,
          status: item.status, error: item.error, verification: item.status === "completed" ? "match" : null }
        await activityStore.append(entry)
      }
      const pending = receipt("pending", null)
      if (!(await operationStore.reserve(pending)).created) throw new Error("Guild-wide permission operation key is spent")
      let phase: "preflight" | "dispatch" | "readback" = "preflight"
      try {
        await record(pending)
        await fresh()
        phase = "dispatch"
        const response = await client.modifyGuildRole(guildId, guildId, { permissions: desired.permissions }, request.auditReason, capturedOptions)
        phase = "readback"
        const readback = await client.getGuildRole(guildId, guildId, capturedOptions)
        if (stableString(response) !== stableString(desired) || stableString(readback) !== stableString(desired)) {
          throw new Error("Default role readback did not match")
        }
      } catch (error) {
        const refused = phase === "dispatch" && error instanceof DiscordApiError && [400, 401, 403, 404].includes(error.status)
        const failed = phase === "preflight" || refused
        const terminal = receipt(failed ? "failed" : "uncertain", refused ? "discord-refused" : phase)
        await operationStore.finish(terminal)
        await record(terminal)
        throw new Error(`Guild-wide permission change ${terminal.status} during ${phase}`)
      }
      const completed = receipt("completed", null)
      await record(completed)
      await operationStore.finish(completed)
      return { ...result, status: "completed" as const }
    })
  }
}
