import assert from "node:assert/strict"
import test from "node:test"

import type {
  ActivityEntry,
  ActivityStore,
} from "../src/activity-log.js"
import {
  DISCORD_CHANNEL_FLAGS,
  INVITE_CURSOR_PATTERN,
  INVITE_REFERENCE_PATTERN,
} from "../src/constants.js"
import type {
  DiscordDeletedInviteSummary,
  DiscordGuildVanitySummary,
  DiscordInviteSummary,
} from "../src/discord-client.js"
import {
  DiscordApiError,
  InviteDeletionExecutionError,
  InviteDeletionOperationConflictError,
  InviteDeletionPlanChangedError,
  InviteEvidenceError,
  PolicyError,
} from "../src/errors.js"
import {
  InviteService,
  createInviteReference,
  normalizeInviteDeletionRequest,
  type InviteDeletionRequest,
  type InviteServiceOptions,
} from "../src/invite-service.js"
import type {
  OperationReceipt,
  OperationReservation,
  OperationStore,
} from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ScopePolicy } from "../src/policy.js"
import type {
  DiscordChannel,
  DiscordGuild,
  DiscordGuildMember,
  DiscordRole,
} from "../src/types.js"
import { escapeRegularExpression } from "./regular-expression.js"

const APPLICATION_ID = "100000000000000001"
const GUILD_ID = "200000000000000001"
const BOT_ID = "300000000000000001"
const OWNER_ID = "300000000000000002"
const BOT_ROLE_ID = "400000000000000001"
const GRANTED_ROLE_ID = "400000000000000002"
const CHANNEL_ID = "500000000000000001"
const OTHER_CHANNEL_ID = "500000000000000002"
const INVITER_ID = "600000000000000001"
const TARGET_ID = "700000000000000001"
const PRIVATE_CODE = "private-invite-capability"
const OTHER_PRIVATE_CODE = "other-private-capability"
const OPERATION_KEY = "invite-deletion-operation-0001"
const AUDIT_REASON = "Reviewed invite cleanup / case 42"
const NOW = "2026-08-21T00:00:00.000Z"

function role(id: string, permissions: bigint, position: number): DiscordRole {
  return {
    id,
    managed: false,
    name: id === GUILD_ID ? "@everyone" : `private-role-${id}`,
    permissions: permissions.toString(),
    position,
  }
}

function channel(id = CHANNEL_ID): DiscordChannel {
  return {
    guild_id: GUILD_ID,
    id,
    name: id === CHANNEL_ID ? "private-channel" : "other-private-channel",
    type: 0,
  }
}

function invite(
  code: string,
  channelId: string,
  overrides: Partial<DiscordInviteSummary> = {},
): DiscordInviteSummary {
  return {
    channelId,
    code,
    createdAt: "2026-08-20T00:00:00.000Z",
    expiresAt: null,
    flags: 1,
    guildId: GUILD_ID,
    inviterUserId: INVITER_ID,
    maxAge: 0,
    maxUses: 0,
    roleIds: [GRANTED_ROLE_ID],
    targetApplicationId: TARGET_ID,
    targetType: 2,
    targetUserId: null,
    temporary: false,
    type: 0,
    uses: 2,
    ...overrides,
  }
}

function policy(options: {
  audit?: boolean
  deletion?: boolean
  guildIds?: readonly string[]
} = {}): ScopePolicy {
  return new ScopePolicy({
    adminGuildIds: new Set(),
    allowedChannelIds: new Set(),
    allowedGuildIds: new Set([GUILD_ID]),
    allowAdministration: false,
    allowDeletions: false,
    allowInteractions: false,
    allowInviteAudit: options.audit ?? true,
    allowInviteDeletions: options.deletion ?? true,
    deleteChannelIds: new Set(),
    interactionChannelIds: new Set(),
    interactionMaxWritesPerMinute: 10,
    interactionMinWriteIntervalMs: 0,
    inviteGuildIds: new Set(options.guildIds || [GUILD_ID]),
    mentionUserIds: new Set(),
    protectedUserIds: new Set(),
  })
}

class MemoryOperationStore implements OperationStore {
  finishFailure: unknown
  readonly events: string[]
  lastReceipt: OperationReceipt | undefined
  readonly receipts = new Map<string, OperationReceipt>()

  constructor(events: string[]) {
    this.events = events
  }

  async finish(receipt: OperationReceipt): Promise<void> {
    this.events.push(`operation:${receipt.status}`)
    if (this.finishFailure) throw this.finishFailure
    this.lastReceipt = receipt
    this.receipts.set(`${receipt.kind}:${receipt.operationKeyHash}`, receipt)
  }

  async get(kind: OperationReceipt["kind"], hash: string) {
    return this.receipts.get(`${kind}:${hash}`)
  }

  async reserve(receipt: OperationReceipt): Promise<OperationReservation> {
    this.events.push("operation:reserve")
    const key = `${receipt.kind}:${receipt.operationKeyHash}`
    const existing = this.receipts.get(key)
    if (existing) return { created: false, receipt: existing }
    this.lastReceipt = receipt
    this.receipts.set(key, receipt)
    return { created: true, receipt }
  }
}

interface FixtureState {
  activityFailureAt: number | null
  botMember: DiscordGuildMember
  channels: DiscordChannel[]
  deleted: boolean
  guild: DiscordGuild
  invites: DiscordInviteSummary[]
  mutationError: unknown
  mutationGate: Promise<void> | null
  mutationStarted: (() => void) | null
  mutationUpdatesState: boolean
  readbackError: unknown
  roles: DiscordRole[]
  vanity: DiscordGuildVanitySummary
  vanityReads: number
}

function fixture(options: {
  policy?: ScopePolicy
  state?: Partial<FixtureState>
} = {}) {
  const state: FixtureState = {
    activityFailureAt: null,
    botMember: {
      roles: [BOT_ROLE_ID],
      user: { bot: true, id: BOT_ID, username: "connector" },
    },
    channels: [channel(), channel(OTHER_CHANNEL_ID)],
    deleted: false,
    guild: {
      features: ["VANITY_URL"],
      id: GUILD_ID,
      name: "Private Guild",
      owner_id: OWNER_ID,
      vanity_url_code: PRIVATE_CODE,
    },
    invites: [
      invite(PRIVATE_CODE, CHANNEL_ID),
      invite(OTHER_PRIVATE_CODE, OTHER_CHANNEL_ID, {
        flags: 0,
        roleIds: [],
        targetApplicationId: null,
        targetType: null,
        uses: 0,
      }),
    ],
    mutationError: undefined,
    mutationGate: null,
    mutationStarted: null,
    mutationUpdatesState: true,
    readbackError: undefined,
    roles: [
      role(GUILD_ID, 0n, 0),
      role(BOT_ROLE_ID, DISCORD_PERMISSIONS.MANAGE_GUILD, 10),
      role(GRANTED_ROLE_ID, DISCORD_PERMISSIONS.MANAGE_ROLES, 5),
    ],
    vanity: {
      code: PRIVATE_CODE,
      unknownFieldCount: 1,
      uses: 42,
    },
    vanityReads: 0,
    ...options.state,
  }
  const activities: ActivityEntry[] = []
  const events: string[] = []
  let activityCalls = 0
  let mutationCompleted = false
  let policyCalls = 0
  const activityStore: ActivityStore = {
    async append(entry) {
      activityCalls += 1
      events.push(`activity:${entry.status}`)
      if (state.activityFailureAt === activityCalls) throw new Error("activity unavailable")
      activities.push(entry)
    },
    async list() {
      return { entries: activities, file: "/memory/activity.jsonl", skippedLines: 0 }
    },
  }
  const operationStore = new MemoryOperationStore(events)
  const basePolicy = options.policy || policy()
  const scopedPolicy: InviteServiceOptions["policy"] = {
    assertGuildInviteAuditable(guildId) {
      policyCalls += 1
      basePolicy.assertGuildInviteAuditable(guildId)
    },
    assertGuildInviteDeletable(guildId) {
      policyCalls += 1
      basePolicy.assertGuildInviteDeletable(guildId)
    },
    assertGuildInviteCreatable(guildId, channelId) {
      policyCalls += 1
      basePolicy.assertGuildInviteCreatable(guildId, channelId)
    },
    assertInviteRoleAssignmentAllowed(roleIds) {
      policyCalls += 1
      basePolicy.assertInviteRoleAssignmentAllowed(roleIds)
    },
  }
  const client: InviteServiceOptions["client"] = {
    async createChannelInvite() {
      throw new Error("Unexpected invite creation")
    },
    async deleteInvite(code, reason) {
      events.push(`write:delete:${reason}`)
      state.mutationStarted?.()
      if (state.mutationGate) await state.mutationGate
      if (state.mutationError) throw state.mutationError
      mutationCompleted = true
      if (state.mutationUpdatesState) state.deleted = true
      const target = state.invites.find((entry) => entry.code === code)
      if (!target) throw new Error("missing target")
      return {
        channelId: target.channelId,
        code,
        guildId: target.guildId,
        roleIds: [...target.roleIds],
        type: target.type,
      } satisfies DiscordDeletedInviteSummary
    },
    async getGuild() {
      events.push("read:guild")
      return state.guild
    },
    async getGuildChannels() {
      events.push("read:channels")
      return state.channels
    },
    async getGuildMember() {
      events.push("read:member")
      return state.botMember
    },
    async getGuildRoles() {
      events.push("read:roles")
      return state.roles
    },
    async getGuildVanityUrl() {
      events.push("read:vanity")
      state.vanityReads += 1
      return state.vanity
    },
    async getInvite() {
      throw new Error("Unexpected exact invite lookup")
    },
    async getInviteTargetUserIds() {
      throw new Error("Unexpected invite target-user lookup")
    },
    async getInviteTargetUsersJobStatus() {
      throw new Error("Unexpected invite target-user job lookup")
    },
    async listGuildInvites() {
      events.push(mutationCompleted ? "read:readback" : "read:invites")
      if (mutationCompleted && state.readbackError) throw state.readbackError
      return state.deleted
        ? state.invites.filter((entry) => entry.code !== PRIVATE_CODE)
        : state.invites
    },
  }
  const service = new InviteService({
    activityStore,
    client,
    clock: () => new Date(NOW),
    operationStore,
    planKey: new Uint8Array(32).fill(11),
    policy: scopedPolicy,
    randomId: () => "activity-0001",
  })
  return {
    activities,
    events,
    getPolicyCalls: () => policyCalls,
    operationStore,
    service,
    state,
  }
}

function request(inviteRef: string, overrides: Partial<InviteDeletionRequest> = {}) {
  return {
    auditReason: AUDIT_REASON,
    guildId: GUILD_ID,
    inviteRef,
    operationKey: OPERATION_KEY,
    ...overrides,
  }
}

function apiError(status: number): DiscordApiError {
  return new DiscordApiError({
    message: "Discord rejected invite deletion",
    method: "DELETE",
    route: "/invites/{invite.code}",
    status,
  })
}

async function firstReference(service: InviteService): Promise<string> {
  const result = await service.list(APPLICATION_ID, BOT_ID, GUILD_ID, { limit: 100 })
  const target = result.invites.find((entry) => entry.channel.id === CHANNEL_ID)
  assert.ok(target)
  return target.inviteRef
}

test("invite audit returns only opaque references and privacy-minimized risk evidence", async () => {
  const { service } = fixture()

  const result = await service.list(APPLICATION_ID, BOT_ID, GUILD_ID, { limit: 1 })

  assert.equal(result.invites.length, 1)
  assert.match(result.invites[0]?.inviteRef || "", INVITE_REFERENCE_PATTERN)
  assert.equal(result.page.hasMore, true)
  assert.match(result.page.nextCursor || "", INVITE_CURSOR_PATTERN)
  assert.equal(result.access.manageGuild, true)
  assert.equal(result.access.complete, true)
  assert.equal(result.privacy.capabilitiesProjectedOut, true)
  const target = result.invites.find((entry) => entry.channel.id === CHANNEL_ID)
  if (target) {
    assert.deepEqual(target.roles[0]?.highRiskPermissions, ["MANAGE_ROLES"])
    assert.equal(target.flags.guest, true)
    assert.deepEqual(target.riskFlags, [
      "already-used",
      "guest-access",
      "high-risk-role-grant",
      "non-expiring",
      "role-grant",
      "targeted",
      "unlimited-use",
    ])
  }
  const serialized = JSON.stringify(result)
  assert.doesNotMatch(serialized, new RegExp(PRIVATE_CODE))
  assert.doesNotMatch(serialized, new RegExp(OTHER_PRIVATE_CODE))
  assert.doesNotMatch(serialized, /discord\.gg|private-role-/)
})

test("invite audit cursor is authenticated and bound to the complete fresh snapshot", async () => {
  const { events, service, state } = fixture()
  const first = await service.list(APPLICATION_ID, BOT_ID, GUILD_ID, { limit: 1 })
  assert.ok(first.page.nextCursor)
  const second = await service.list(APPLICATION_ID, BOT_ID, GUILD_ID, {
    cursor: first.page.nextCursor,
    limit: 1,
  })
  assert.equal(second.invites.length, 1)
  assert.notEqual(second.invites[0]?.inviteRef, first.invites[0]?.inviteRef)

  const readsBeforeTamper = events.length
  const tampered = `${first.page.nextCursor.slice(0, -1)}0`
  await assert.rejects(
    () => service.list(APPLICATION_ID, BOT_ID, GUILD_ID, { cursor: tampered }),
    /cursor is invalid or expired/,
  )
  assert.equal(events.length, readsBeforeTamper)

  state.invites[0] = invite(PRIVATE_CODE, CHANNEL_ID, { uses: 3 })
  await assert.rejects(
    () => service.list(APPLICATION_ID, BOT_ID, GUILD_ID, {
      cursor: first.page.nextCursor as string,
    }),
    /inventory changed/,
  )
})

test("exact invite lookup resolves only a current process reference", async () => {
  const { service } = fixture()
  const inviteRef = await firstReference(service)

  const result = await service.get(APPLICATION_ID, BOT_ID, GUILD_ID, inviteRef)

  assert.equal(result.invite.inviteRef, inviteRef)
  await assert.rejects(
    () => service.get(
      APPLICATION_ID,
      BOT_ID,
      GUILD_ID,
      inviteRef.replace(/[a-f0-9]$/u, "0"),
    ),
    /absent or expired/,
  )
})

test("guild vanity audit redacts the capability by default and discloses it explicitly", async () => {
  const { activities, events, operationStore, service } = fixture()

  const redacted = await service.getVanityUrl(
    APPLICATION_ID,
    BOT_ID,
    GUILD_ID,
  )
  assert.deepEqual(redacted.vanity, {
    code: null,
    codeDisclosure: "omitted",
    configured: true,
    eligible: true,
    unknownFieldCount: 1,
    uses: 42,
  })
  assert.equal(redacted.access.manageGuild, true)
  assert.equal(redacted.verification.guildCrossCheck, "match")
  assert.doesNotMatch(JSON.stringify(redacted), new RegExp(PRIVATE_CODE))

  const disclosed = await service.getVanityUrl(
    APPLICATION_ID,
    BOT_ID,
    GUILD_ID,
    { includeCode: true },
  )
  assert.equal(disclosed.vanity.code, PRIVATE_CODE)
  assert.equal(disclosed.vanity.codeDisclosure, "included")
  assert.equal(activities.length, 0)
  assert.equal(operationStore.receipts.size, 0)
  assert.deepEqual(events, [
    "read:guild",
    "read:member",
    "read:roles",
    "read:vanity",
    "read:guild",
    "read:member",
    "read:roles",
    "read:vanity",
  ])
})

test("guild vanity audit reports feature ineligibility without calling the vanity endpoint", async () => {
  const { service, state } = fixture({
    state: {
      guild: {
        features: [],
        id: GUILD_ID,
        name: "Private Guild",
        owner_id: OWNER_ID,
        vanity_url_code: null,
      },
    },
  })

  const result = await service.getVanityUrl(
    APPLICATION_ID,
    BOT_ID,
    GUILD_ID,
    { includeCode: true },
  )
  assert.deepEqual(result.vanity, {
    code: null,
    codeDisclosure: "included",
    configured: false,
    eligible: false,
    unknownFieldCount: null,
    uses: null,
  })
  assert.deepEqual(result.verification, {
    endpointCalled: false,
    guildCrossCheck: "not-applicable",
    writePerformed: false,
  })
  assert.equal(state.vanityReads, 0)
})

test("guild vanity audit fails closed on policy, authority, and changing evidence", async () => {
  const denied = fixture({ policy: policy({ audit: false }) })
  await assert.rejects(
    () => denied.service.getVanityUrl(APPLICATION_ID, BOT_ID, GUILD_ID),
    PolicyError,
  )
  assert.deepEqual(denied.events, [])

  const unauthorized = fixture({
    state: {
      roles: [
        role(GUILD_ID, 0n, 0),
        role(BOT_ROLE_ID, 0n, 10),
        role(GRANTED_ROLE_ID, DISCORD_PERMISSIONS.MANAGE_ROLES, 5),
      ],
    },
  })
  await assert.rejects(
    () => unauthorized.service.getVanityUrl(APPLICATION_ID, BOT_ID, GUILD_ID),
    /lacks guild-level MANAGE_GUILD for vanity URL audit/,
  )
  assert.equal(unauthorized.state.vanityReads, 0)

  const changed = fixture({
    state: {
      vanity: {
        code: OTHER_PRIVATE_CODE,
        unknownFieldCount: 0,
        uses: 0,
      },
    },
  })
  await assert.rejects(
    () => changed.service.getVanityUrl(APPLICATION_ID, BOT_ID, GUILD_ID),
    /changed during the audit/,
  )
  assert.equal(changed.activities.length, 0)
  assert.equal(changed.operationStore.receipts.size, 0)
})

test("guild vanity audit rejects malformed intent and evidence before disclosure", async () => {
  const invalidIntent = fixture()
  await assert.rejects(
    () => invalidIntent.service.getVanityUrl(
      APPLICATION_ID,
      BOT_ID,
      GUILD_ID,
      { includeCode: "yes" } as never,
    ),
    /code disclosure must be a boolean/,
  )
  assert.deepEqual(invalidIntent.events, [])

  const contradictory = fixture({
    state: {
      guild: {
        features: [],
        id: GUILD_ID,
        name: "Private Guild",
        owner_id: OWNER_ID,
        vanity_url_code: PRIVATE_CODE,
      },
    },
  })
  await assert.rejects(
    () => contradictory.service.getVanityUrl(APPLICATION_ID, BOT_ID, GUILD_ID),
    /contradictory guild vanity URL feature evidence/,
  )
  assert.equal(contradictory.state.vanityReads, 0)

  const malformed = fixture({
    state: {
      vanity: {
        code: PRIVATE_CODE,
        unknownFieldCount: 257,
        uses: 42,
      },
    },
  })
  await assert.rejects(
    () => malformed.service.getVanityUrl(APPLICATION_ID, BOT_ID, GUILD_ID),
    /invalid projected guild vanity URL evidence/,
  )
  assert.doesNotMatch(
    JSON.stringify(malformed.activities),
    new RegExp(PRIVATE_CODE),
  )
})

test("invite audit applies local policy before Discord and requires complete MANAGE_GUILD", async () => {
  const disabled = fixture({ policy: policy({ audit: false }) })
  await assert.rejects(
    () => disabled.service.list(APPLICATION_ID, BOT_ID, GUILD_ID),
    (error: unknown) => error instanceof PolicyError,
  )
  assert.deepEqual(disabled.events, [])

  const underprivileged = fixture({
    state: {
      roles: [role(GUILD_ID, 0n, 0), role(BOT_ROLE_ID, 0n, 10)],
    },
  })
  await assert.rejects(
    () => underprivileged.service.list(APPLICATION_ID, BOT_ID, GUILD_ID),
    /lacks guild-level MANAGE_GUILD/,
  )

  const invalidChannel = fixture({
    state: { channels: [channel(OTHER_CHANNEL_ID)] },
  })
  await assert.rejects(
    () => invalidChannel.service.list(APPLICATION_ID, BOT_ID, GUILD_ID),
    (error: unknown) => error instanceof InviteEvidenceError,
  )

  const contradictoryTarget = fixture({
    state: {
      invites: [invite(PRIVATE_CODE, CHANNEL_ID, { targetUserId: TARGET_ID })],
    },
  })
  await assert.rejects(
    () => contradictoryTarget.service.list(APPLICATION_ID, BOT_ID, GUILD_ID),
    /contradictory application invite evidence/,
  )

  const contradictoryLifetime = fixture({
    state: {
      invites: [invite(PRIVATE_CODE, CHANNEL_ID, { maxAge: 60 })],
    },
  })
  await assert.rejects(
    () => contradictoryLifetime.service.list(APPLICATION_ID, BOT_ID, GUILD_ID),
    /contradictory guild invite evidence/,
  )
})

test("invite deletion plan is stable, code-free, and separately gated", async () => {
  const { service } = fixture()
  const inviteRef = await firstReference(service)
  const first = await service.plan(APPLICATION_ID, BOT_ID, request(inviteRef))
  const second = await service.plan(APPLICATION_ID, BOT_ID, request(inviteRef))

  assert.equal(first.digest, second.digest)
  assert.equal(first.target.inviteRef, inviteRef)
  assert.equal(first.operationKeyHash.includes(OPERATION_KEY), false)
  assert.doesNotMatch(JSON.stringify(first), new RegExp(PRIVATE_CODE))
  assert.match(first.warnings.join("\n"), /does not remove members or roles granted/)

  const disabled = fixture({ policy: policy({ deletion: false }) })
  const disabledRef = await firstReference(disabled.service)
  await assert.rejects(
    () => disabled.service.plan(APPLICATION_ID, BOT_ID, request(disabledRef)),
    /invite deletion is disabled/,
  )
  await assert.rejects(
    () => service.plan(APPLICATION_ID, BOT_ID, request(inviteRef, {
      auditReason: `Do not persist ${PRIVATE_CODE}`,
    })),
    /must not contain the target invite code/,
  )
  const inviteUrl = fixture()
  await assert.rejects(
    () => inviteUrl.service.plan(APPLICATION_ID, BOT_ID, request(inviteRef, {
      auditReason: "Revoke https://discord.gg/private-capability",
    })),
    /must not contain an invite URL/,
  )
  assert.deepEqual(inviteUrl.events, [])
})

test("invite deletion records pending state before one write and verifies absence", async () => {
  const { activities, events, operationStore, service } = fixture()
  const inviteRef = await firstReference(service)
  events.length = 0
  const plan = await service.plan(APPLICATION_ID, BOT_ID, request(inviteRef))
  events.length = 0

  const result = await service.execute(
    APPLICATION_ID,
    BOT_ID,
    request(inviteRef),
    plan.digest,
  )

  assert.equal(result.status, "completed")
  assert.equal(result.verifiedAbsent, true)
  assert.deepEqual(events.slice(5, 9), [
    "operation:reserve",
    "activity:pending",
    `write:delete:${AUDIT_REASON}`,
    "read:guild",
  ])
  assert.equal(events.filter((entry) => entry.startsWith("write:")).length, 1)
  assert.equal(activities[0]?.status, "pending")
  assert.equal(activities.at(-1)?.status, "completed")
  assert.equal(operationStore.lastReceipt?.status, "completed")
  assert.equal(operationStore.lastReceipt?.resourceId, inviteRef)
  const serialized = JSON.stringify({ activities, receipt: operationStore.lastReceipt, result })
  assert.doesNotMatch(serialized, new RegExp(PRIVATE_CODE))
  assert.doesNotMatch(serialized, new RegExp(escapeRegularExpression(AUDIT_REASON)))
})

test("invite deletion rejects a stale plan before reservation or mutation", async () => {
  const { events, service, state } = fixture()
  const inviteRef = await firstReference(service)
  const plan = await service.plan(APPLICATION_ID, BOT_ID, request(inviteRef))
  events.length = 0
  state.invites[0] = invite(PRIVATE_CODE, CHANNEL_ID, { maxUses: 2 })

  await assert.rejects(
    () => service.execute(APPLICATION_ID, BOT_ID, request(inviteRef), plan.digest),
    (error: unknown) => error instanceof InviteDeletionPlanChangedError,
  )
  assert.equal(events.some((entry) => entry.startsWith("operation:")), false)
  assert.equal(events.some((entry) => entry.startsWith("write:")), false)
})

test("invite deletion classifies definite refusal and uncertain dispatch without secret data", async () => {
  const refused = fixture()
  const refusedRef = await firstReference(refused.service)
  const refusedPlan = await refused.service.plan(
    APPLICATION_ID,
    BOT_ID,
    request(refusedRef),
  )
  refused.state.mutationError = apiError(403)
  await assert.rejects(
    () => refused.service.execute(
      APPLICATION_ID,
      BOT_ID,
      request(refusedRef),
      refusedPlan.digest,
    ),
    (error: unknown) => {
      assert.ok(error instanceof InviteDeletionExecutionError)
      assert.equal((error.result as { status: string }).status, "failed")
      assert.doesNotMatch(JSON.stringify(error.result), new RegExp(PRIVATE_CODE))
      return true
    },
  )

  const uncertain = fixture()
  const uncertainRef = await firstReference(uncertain.service)
  const uncertainPlan = await uncertain.service.plan(
    APPLICATION_ID,
    BOT_ID,
    request(uncertainRef),
  )
  uncertain.state.mutationError = new Error(`network failure ${PRIVATE_CODE}`)
  await assert.rejects(
    () => uncertain.service.execute(
      APPLICATION_ID,
      BOT_ID,
      request(uncertainRef),
      uncertainPlan.digest,
    ),
    (error: unknown) => {
      assert.ok(error instanceof InviteDeletionExecutionError)
      assert.equal((error.result as { status: string }).status, "uncertain")
      assert.doesNotMatch(JSON.stringify(error.result), new RegExp(PRIVATE_CODE))
      assert.equal(error.cause, undefined)
      return true
    },
  )
  uncertain.events.length = 0
  await assert.rejects(
    () => uncertain.service.execute(
      APPLICATION_ID,
      BOT_ID,
      request(uncertainRef, { operationKey: "invite-deletion-operation-0002" }),
      uncertainPlan.digest,
    ),
    (error: unknown) => (
      error instanceof InviteDeletionExecutionError
      && (error.result as { status: string }).status === "blocked-prior-uncertain"
    ),
  )
  assert.deepEqual(uncertain.events, [])
})

test("invite deletion blocks duplicate operation keys and pending-activity failure", async () => {
  const conflict = fixture()
  const inviteRef = await firstReference(conflict.service)
  const plan = await conflict.service.plan(APPLICATION_ID, BOT_ID, request(inviteRef))
  const normalized = normalizeInviteDeletionRequest(request(inviteRef))
  conflict.operationStore.receipts.set(`invite-deletion:${normalized.operationKeyHash}`, {
    activityId: "prior-activity",
    error: null,
    guildId: GUILD_ID,
    kind: "invite-deletion",
    operationKeyHash: normalized.operationKeyHash,
    planDigest: plan.digest,
    resourceId: null,
    schemaVersion: 1,
    status: "pending",
    timestamp: NOW,
    verification: null,
  })
  await assert.rejects(
    () => conflict.service.plan(APPLICATION_ID, BOT_ID, request(inviteRef)),
    (error: unknown) => error instanceof InviteDeletionOperationConflictError,
  )

  const auditFailure = fixture({ state: { activityFailureAt: 1 } })
  const failureRef = await firstReference(auditFailure.service)
  const failurePlan = await auditFailure.service.plan(
    APPLICATION_ID,
    BOT_ID,
    request(failureRef),
  )
  await assert.rejects(
    () => auditFailure.service.execute(
      APPLICATION_ID,
      BOT_ID,
      request(failureRef),
      failurePlan.digest,
    ),
    (error: unknown) => (
      error instanceof InviteDeletionExecutionError
      && (error.result as { status: string }).status === "blocked-audit-failed"
    ),
  )
  assert.equal(auditFailure.events.some((entry) => entry.startsWith("write:")), false)
})

function targetChangeAuthorityFixture(grant = false) {
  const key = new Uint8Array(32).fill(17), events: string[] = []
  const state = {
    allowed: true, roleAllowed: true, layoutComplete: true, obfuscated: false, revision: 1, now: NOW,
    guild: { id: GUILD_ID, name: "private-guild", owner_id: OWNER_ID },
    member: { user: { id: BOT_ID, bot: true, username: "private-bot" }, roles: [BOT_ROLE_ID] },
    roles: [role(GUILD_ID, 0n, 0), role(BOT_ROLE_ID, DISCORD_PERMISSIONS.MANAGE_GUILD | DISCORD_PERMISSIONS.MANAGE_ROLES | DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.SEND_MESSAGES, 10), role(GRANTED_ROLE_ID, DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.SEND_MESSAGES, 5)],
    channels: [{ ...channel(), position: 0, parent_id: null, permission_overwrites: [] }] as DiscordChannel[],
    native: { type: 0, code: PRIVATE_CODE, guild: { id: GUILD_ID }, guild_id: GUILD_ID, channel: { id: CHANNEL_ID }, inviter: { id: INVITER_ID }, created_at: NOW, expires_at: "2026-08-21T01:00:00.000Z", max_age: 3600, max_uses: 100, uses: 3, temporary: false, flags: 0, roles: grant ? [{ id: GRANTED_ROLE_ID }] : [] } as Record<string, unknown>,
    hook: undefined as undefined | ((shape: string, value: unknown) => unknown), onChannels: undefined as undefined | (() => void),
  }
  const read = <T>(shape: string, value: T): T => { events.push(shape); return (state.hook ? state.hook(shape, value) : value) as T }
  const unexpected = async (): Promise<never> => { throw new Error("Unexpected legacy or mutation dependency") }
  const client: InviteServiceOptions["client"] = {
    createChannelInvite: unexpected, deleteInvite: unexpected, getGuildVanityUrl: unexpected, getInvite: unexpected, getInviteTargetUserIds: unexpected, getInviteTargetUsersJobStatus: unexpected, listGuildInvites: unexpected,
    async getGuild() { return read("guild", state.guild) }, async getGuildMember() { return read("member", state.member) }, async getGuildRoles() { return read("roles", state.roles) }, async getGuildChannels() { state.onChannels?.(); return read("channels", state.channels) },
    async listGuildInvitesForTargetChange() { return read("native", [state.native, { type: 0, code: OTHER_PRIVATE_CODE, guild: { id: GUILD_ID }, channel: { id: OTHER_CHANNEL_ID } }]) },
  }
  const options: InviteServiceOptions = {
    client, clock: () => new Date(state.now), planKey: key,
    policy: { assertGuildInviteAuditable() { throw new Error("No inspection capability") }, assertGuildInviteDeletable() { throw new Error("No deletion capability") }, assertGuildInviteCreatable() { throw new Error("No creation capability") }, assertInviteRoleAssignmentAllowed(ids) { events.push("role-policy"); assert.deepEqual(ids, (state.native.roles as Array<{ id: string }>).map(role => role.id)); if (!state.roleAllowed) throw new PolicyError("Roles disabled") }, assertInviteTargetChangeAllowed(guildId, channelId) { if (!state.allowed || guildId !== GUILD_ID || channelId !== CHANNEL_ID) throw new PolicyError("Outside target change scope") } },
    activityStore: { append: unexpected, async list() { throw new Error("No activity reads") } }, operationStore: { get: unexpected, reserve: unexpected, finish: unexpected },
    layoutSource: { layoutEnabled: true, getChannelLayout(guildId) { return { channels: state.channels.map(c => ({ channelId: c.id, parentChannelId: c.parent_id ?? null, position: c.position ?? 0, type: c.type, obfuscated: state.obfuscated })), complete: state.layoutComplete, guildId, reason: null, revision: state.revision, schemaVersion: 1, state: "ready", updatedAt: NOW } }, getChannelLayoutStatus() { throw new Error("Unused status") }, subscribeChannelLayouts() { return () => undefined } },
  }
  const service = new InviteService(options)
  return { state, events, client, options, service, key }
}

async function targetChangeReview(f: ReturnType<typeof targetChangeAuthorityFixture>, ack = false, reuse = false) {
  return f.service.reviewInviteTargetChangeAuthority(APPLICATION_ID, BOT_ID, { guildId: GUILD_ID, channelId: CHANNEL_ID, inviteRef: createInviteReference(f.key, GUILD_ID, PRIVATE_CODE), ...(ack ? { acknowledgePersistentGrants: true } : {}), ...(reuse ? { acknowledgeReusableInvite: true } : {}) })
}

test("existing invite target change authority uses genuine scope and strict native evidence without creation files or receipts", async () => {
  const f = targetChangeAuthorityFixture()
  f.state.roles[1]!.permissions = DISCORD_PERMISSIONS.MANAGE_GUILD.toString()
  const review = await targetChangeReview(f)
  assert.equal(review.code, PRIVATE_CODE); assert.equal(review.invite.uses, 3); assert.equal(review.invite.inviterUserId, INVITER_ID)
  assert.equal(review.access.manageGuild, true); assert.equal(review.roleAssignment.kind, "none")
  assert.match(review.identityDigest, /^hmac-sha256:/); assert.match(review.authorityDigest, /^hmac-sha256:/)
  assert.equal(f.events.includes("role-policy"), false)
  const initialIdentity = review.identityDigest, initialAuthority = review.authorityDigest
  f.state.native.uses = 4
  const later = await targetChangeReview(f)
  assert.equal(later.identityDigest, initialIdentity); assert.equal(later.authorityDigest, initialAuthority)
  f.state.native.max_uses = 99
  assert.notEqual((await targetChangeReview(f)).identityDigest, initialIdentity)
  f.state.roles[2]!.permissions = (DISCORD_PERMISSIONS.VIEW_CHANNEL).toString()
  assert.notEqual((await targetChangeReview(f)).authorityDigest, initialAuthority)
})

test("existing invite role-bearing target change reuses persistent grant review and full security freshness", async () => {
  const f = targetChangeAuthorityFixture(true), review = await targetChangeReview(f, true)
  assert.equal(review.roleAssignment.kind, "grant"); assert.equal(review.access.manageRoles, true)
  assert.equal(review.roleAssignment.impact.projection, "minimum-new-member")
  assert.deepEqual(review.roleAssignment.roleIds, [GRANTED_ROLE_ID]); assert.equal(review.roleAssignment.impact.coverage.status, "complete")
  const previous = review.authorityDigest
  f.state.revision++
  assert.notEqual((await targetChangeReview(f, true)).authorityDigest, previous)
  f.state.channels.push({ id: OTHER_CHANNEL_ID, guild_id: GUILD_ID, type: 18, position: 1, parent_id: null })
  const partial = await targetChangeReview(f, true)
  assert.equal(partial.roleAssignment.kind, "grant")
  assert.equal(partial.roleAssignment.impact.coverage.status, "partial")
  assert.notEqual(partial.authorityDigest, previous)
})

test("existing invite role-bearing target changes preserve each compiler gate and do not need create permission", async () => {
  for (const failure of ["ack", "role-policy", "manage-roles", "hierarchy", "managed", "administrator", "future-role-bit", "guild-subset", "hidden", "http-hidden", "layout", "gateway-drift", "temporary", "channel-subset"] as const) {
    const f = targetChangeAuthorityFixture(true)
    if (failure === "role-policy") f.state.roleAllowed = false
    if (failure === "manage-roles") f.state.roles[1]!.permissions = DISCORD_PERMISSIONS.MANAGE_GUILD.toString()
    if (failure === "hierarchy") f.state.roles[2]!.position = 10
    if (failure === "managed") f.state.roles[2]!.managed = true
    if (failure === "administrator") f.state.roles[2]!.permissions = DISCORD_PERMISSIONS.ADMINISTRATOR.toString()
    if (failure === "future-role-bit") f.state.roles[2]!.permissions = (1n << 100n).toString()
    if (failure === "guild-subset") f.state.roles[2]!.permissions = DISCORD_PERMISSIONS.BAN_MEMBERS.toString()
    if (failure === "hidden") f.state.obfuscated = true
    if (failure === "http-hidden") f.state.channels[0]!.flags = DISCORD_CHANNEL_FLAGS.channelObfuscated
    if (failure === "layout") f.state.layoutComplete = false
    if (failure === "gateway-drift") f.state.onChannels = () => { f.state.revision++ }
    if (failure === "temporary") f.state.native.temporary = true
    if (failure === "channel-subset") f.state.channels[0]!.permission_overwrites = [{ id: BOT_ID, type: 1, allow: "0", deny: DISCORD_PERMISSIONS.SEND_MESSAGES.toString() }]
    await assert.rejects(targetChangeReview(f, failure !== "ack"), failure)
  }
  const f = targetChangeAuthorityFixture(true)
  f.state.roles[1]!.permissions = (BigInt(f.state.roles[1]!.permissions) | (1n << 100n)).toString()
  assert.equal((await targetChangeReview(f, true)).roleAssignment.kind, "grant")
})

test("existing target change authority refuses hostile source evidence and captures each result before sibling awaits", async () => {
  for (const source of ["guild", "member", "roles", "channels", "native"] as const) {
    const f = targetChangeAuthorityFixture(); let callbacks = 0
    f.state.hook = (shape, value) => {
      if (shape !== source) return value
      return new Proxy(value as object, { ownKeys() { callbacks++; throw new Error(PRIVATE_CODE) } })
    }
    await assert.rejects(targetChangeReview(f), error => { assert.doesNotMatch(String(error), new RegExp(PRIVATE_CODE)); return true })
    assert.equal(callbacks, 0)
  }
  const f = targetChangeAuthorityFixture()
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  f.client.getGuildRoles = async () => { await gate; return f.state.roles }
  const pending = targetChangeReview(f)
  await new Promise(resolve => setImmediate(resolve))
  f.state.guild.owner_id = BOT_ID
  release()
  const reviewed = await pending
  assert.equal(reviewed.access.botIsGuildOwner, false)
})


test("existing target change authority refuses malformed context missing ports policy and abort before any read", async () => {
  const f = targetChangeAuthorityFixture(), request = { guildId: GUILD_ID, channelId: CHANNEL_ID, inviteRef: createInviteReference(f.key, GUILD_ID, PRIVATE_CODE) }
  for (const input of [{ ...request, acknowledgePersistentGrants: false }, { ...request, inviteRef: PRIVATE_CODE }, { ...request, channelId: "0500" }, { ...request, roles: [] }]) await assert.rejects(f.service.reviewInviteTargetChangeAuthority(APPLICATION_ID, BOT_ID, input as never))
  const abort = new AbortController(); abort.abort(new Proxy({}, { get() { throw new Error(PRIVATE_CODE) } }))
  await assert.rejects(f.service.reviewInviteTargetChangeAuthority(APPLICATION_ID, BOT_ID, request, { signal: abort.signal }))
  f.state.allowed = false
  await assert.rejects(targetChangeReview(f)); assert.deepEqual(f.events, [])
  f.state.allowed = true; delete f.client.listGuildInvitesForTargetChange
  await assert.rejects(targetChangeReview(f)); assert.deepEqual(f.events, [])
  delete f.options.policy.assertInviteTargetChangeAllowed
  const noPolicy = new InviteService(f.options)
  await assert.rejects(noPolicy.reviewInviteTargetChangeAuthority(APPLICATION_ID, BOT_ID, request)); assert.deepEqual(f.events, [])
})

test("existing target change role collection requires own channel security fields before Gateway reconciliation", async () => {
  for (const field of ["position", "permission_overwrites"]) {
    const f = targetChangeAuthorityFixture(true); let callbacks = 0
    f.state.hook = (shape, value) => {
      if (shape !== "channels") return value
      return (value as DiscordChannel[]).map(row => { const copy = { ...row }; delete (copy as Record<string, unknown>)[field]; return copy })
    }
    Object.defineProperty(Object.prototype, field, { configurable: true, get() { callbacks++; return field === "position" ? 0 : [] } })
    try { await assert.rejects(targetChangeReview(f, true)); assert.equal(callbacks, 0) }
    finally { delete (Object.prototype as Record<string, unknown>)[field] }
  }
})


test("existing target change authority admits the complete guild role bound and binds security beyond impact", async () => {
  const f = targetChangeAuthorityFixture(true)
  const ids = Array.from({ length: 248 }, (_, i) => String(800000000000000000n + BigInt(i)))
  f.state.native.roles = ids.map(id => ({ id }))
  f.state.roles = [f.state.roles[0]!, f.state.roles[1]!, ...ids.map(id => role(id, 0n, 1))]
  const result = await targetChangeReview(f, true)
  assert.equal(result.roleAssignment.kind, "grant")
  assert.equal(result.roleAssignment.kind === "grant" ? result.roleAssignment.assignedRoles.length : 0, 248)
  const digest = result.authorityDigest
  f.state.channels[0]!.permission_overwrites = [{ id: BOT_ID, type: 1, allow: DISCORD_PERMISSIONS.SEND_MESSAGES.toString(), deny: "0" }]
  const after = await targetChangeReview(f, true)
  assert.equal(after.roleAssignment.kind === "grant" ? after.roleAssignment.impact.changedChannels : -1, 0)
  assert.notEqual(after.authorityDigest, digest)
})

test("existing target change authority binds target absence but ignores incidental provider profile changes", async () => {
  const f = targetChangeAuthorityFixture(), before = await targetChangeReview(f)
  f.state.native.inviter = { id: INVITER_ID, username: "another-private-profile" }
  assert.equal((await targetChangeReview(f)).identityDigest, before.identityDigest)
  f.state.native.target_type = null
  assert.notEqual((await targetChangeReview(f)).identityDigest, before.identityDigest)
  f.state.native.roles = null
  await assert.rejects(targetChangeReview(f))
})


test("existing guest target change proves a fresh voice host without narrowing ordinary invite channel types", async () => {
  for (const type of [0, 5, 13, 15, 18]) {
    const f = targetChangeAuthorityFixture(); f.state.channels[0]!.type = type; f.state.native.flags = 1
    await assert.rejects(targetChangeReview(f), `guest host type ${type}`)
  }
  for (const reportedType of [undefined, 2]) {
    const f = targetChangeAuthorityFixture(); f.state.channels[0]!.type = 2; f.state.native.flags = 1
    f.state.native.channel = { id: CHANNEL_ID, ...(reportedType === undefined ? {} : { type: reportedType }) }
    assert.equal((await targetChangeReview(f)).invite.flags, 1)
  }
  const contradictory = targetChangeAuthorityFixture(); contradictory.state.channels[0]!.type = 2; contradictory.state.native.flags = 1; contradictory.state.native.channel = { id: CHANNEL_ID, type: 0 }
  await assert.rejects(targetChangeReview(contradictory))
  for (const type of [0, 2, 5, 13, 15, 18]) {
    const ordinary = targetChangeAuthorityFixture(); ordinary.state.channels[0]!.type = type
    assert.equal((await targetChangeReview(ordinary)).invite.flags, 0)
  }
})

test("reusable existing target authority admits acknowledged zero policies with genuine optional persistent grants", async () => {
  for (const granting of [false, true]) for (const patch of [{ max_age: 0, expires_at: null }, { max_uses: 0, uses: 2147483647 }, { max_age: 0, expires_at: null, max_uses: 0, uses: 900 }]) {
    const f = targetChangeAuthorityFixture(granting)
    Object.assign(f.state.native, patch)
    const review = await targetChangeReview(f, granting, true)
    assert.equal(review.invite.maxAgeSeconds, patch.max_age ?? 3600); assert.equal(review.invite.maxUses, patch.max_uses ?? 100); assert.equal(review.invite.expiresAt, patch.max_age === 0 ? null : "2026-08-21T01:00:00.000Z")
    assert.equal(review.roleAssignment.kind, granting ? "grant" : "none"); assert.equal(review.access.manageGuild, true)
    assert.equal(f.events.includes("role-policy"), granting)
    assert.equal((BigInt(f.state.roles[1]!.permissions) & DISCORD_PERMISSIONS.CREATE_INSTANT_INVITE) === 0n, true)
  }
  const finite = targetChangeAuthorityFixture(), ordinary = await targetChangeReview(finite), acknowledged = await targetChangeReview(finite, false, true)
  assert.deepEqual(acknowledged, ordinary)
})

test("reusable existing target authority requires acknowledgement before supporting evidence and retains all role gates", async () => {
  for (const patch of [{ max_age: 0, expires_at: null }, { max_uses: 0 }]) {
    const f = targetChangeAuthorityFixture(true); Object.assign(f.state.native, patch)
    await assert.rejects(targetChangeReview(f, true)); assert.deepEqual(f.events, ["native"])
  }
  for (const failure of ["persistent-ack", "scope", "role-policy", "manage-roles", "hierarchy", "layout", "temporary", "guest", "missing-roles", "null-roles"] as const) {
    const f = targetChangeAuthorityFixture(true); Object.assign(f.state.native, { max_age: 0, expires_at: null, max_uses: 0 })
    if (failure === "scope") f.state.allowed = false
    if (failure === "role-policy") f.state.roleAllowed = false
    if (failure === "manage-roles") f.state.roles[1]!.permissions = DISCORD_PERMISSIONS.MANAGE_GUILD.toString()
    if (failure === "hierarchy") f.state.roles[2]!.position = 10
    if (failure === "layout") f.state.layoutComplete = false
    if (failure === "temporary") f.state.native.temporary = true
    if (failure === "guest") f.state.native.flags = 1
    if (failure === "missing-roles") delete f.state.native.roles
    if (failure === "null-roles") f.state.native.roles = null
    await assert.rejects(targetChangeReview(f, failure !== "persistent-ack", true), failure)
  }
})

test("reusable existing target authority captures acknowledgement before inventory awaits and forwards the final snapshot", async () => {
  const f = targetChangeAuthorityFixture(true); Object.assign(f.state.native, { max_age: 0, expires_at: null, max_uses: 0, uses: 1000 })
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  f.client.listGuildInvitesForTargetChange = async () => { f.events.push("native"); await gate; return [f.state.native] }
  f.state.onChannels = () => { f.state.now = "2026-08-22T00:00:00.000Z" }
  const request = { guildId: GUILD_ID, channelId: CHANNEL_ID, inviteRef: createInviteReference(f.key, GUILD_ID, PRIVATE_CODE), acknowledgeReusableInvite: true, acknowledgePersistentGrants: true }
  const pending = f.service.reviewInviteTargetChangeAuthority(APPLICATION_ID, BOT_ID, request as never)
  request.acknowledgeReusableInvite = false; request.acknowledgePersistentGrants = false; release()
  const review = await pending
  assert.equal(review.invite.expiresAt, null); assert.equal(review.roleAssignment.kind, "grant")
  const finite = targetChangeAuthorityFixture()
  finite.state.onChannels = () => { finite.state.now = "2026-08-21T02:00:00.000Z" }
  await assert.rejects(targetChangeReview(finite))
})

test("reusable existing target authority rejects hostile acknowledgement before HTTP with no callbacks", async () => {
  const f = targetChangeAuthorityFixture(); let callbacks = 0
  const base = { guildId: GUILD_ID, channelId: CHANNEL_ID, inviteRef: createInviteReference(f.key, GUILD_ID, PRIVATE_CODE) }
  for (const value of [false, undefined, null, 1, "true"]) await assert.rejects(f.service.reviewInviteTargetChangeAuthority(APPLICATION_ID, BOT_ID, { ...base, acknowledgeReusableInvite: value } as never))
  for (const value of [Object.defineProperty({ ...base }, "acknowledgeReusableInvite", { enumerable: true, get() { callbacks++; throw new Error(PRIVATE_CODE) } }), Object.assign(Object.create({ acknowledgeReusableInvite: true }), base), new Proxy({ ...base, acknowledgeReusableInvite: true }, { ownKeys() { callbacks++; throw new Error(PRIVATE_CODE) } })]) await assert.rejects(f.service.reviewInviteTargetChangeAuthority(APPLICATION_ID, BOT_ID, value as never), error => { assert.doesNotMatch(String(error), new RegExp(PRIVATE_CODE)); return true })
  assert.equal(callbacks, 0); assert.deepEqual(f.events, [])
})

test("existing target authority requires own persistent consent after asynchronous inventory evidence", async () => {
  for (const reusable of [false, true]) for (const consent of [false, true]) {
    const f = targetChangeAuthorityFixture(true)
    if (reusable) Object.assign(f.state.native, { max_age: 0, expires_at: null, max_uses: 0 })
    let callbacks = 0, returned = false
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, "acknowledgePersistentGrants")
    f.state.hook = (shape, value) => {
      if (shape === "native") Object.defineProperty(Object.prototype, "acknowledgePersistentGrants", { configurable: true, get() { callbacks++; Reflect.deleteProperty(Object.prototype, "acknowledgePersistentGrants"); return true } })
      return value
    }
    try { try { await targetChangeReview(f, consent, reusable); returned = true } catch {} }
    finally { if (previous) Object.defineProperty(Object.prototype, "acknowledgePersistentGrants", previous); else Reflect.deleteProperty(Object.prototype, "acknowledgePersistentGrants") }
    assert.equal(returned, consent)
    assert.equal(callbacks, 0)
    if (!consent) assert.deepEqual(f.events, ["native"])
  }
})
