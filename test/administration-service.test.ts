import assert from "node:assert/strict"
import test from "node:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { JsonlActivityLog } from "../src/activity-log.js"

import type {
  ActivityEntry,
  ActivityStore,
} from "../src/activity-log.js"
import {
  AdministrationService,
  normalizeMemberModerationRequest,
  type AdministrationServiceOptions,
  type MemberModerationRequest,
} from "../src/administration-service.js"
import {
  AdministrationOperationConflictError,
  DiscordApiError,
} from "../src/errors.js"
import type {
  OperationReceipt,
  OperationReservation,
  OperationStore,
} from "../src/operation-store.js"
import { operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ScopePolicy } from "../src/policy.js"
import type {
  DiscordBan,
  DiscordGuildMember,
  DiscordRole,
  DiscordUser,
} from "../src/types.js"

const GUILD_ID = "100000000000000001"
const APPLICATION_ID = "150000000000000001"
const BOT_ID = "200000000000000001"
const TARGET_ID = "300000000000000001"
const OWNER_ID = "400000000000000001"
const BOT_ROLE_ID = "500000000000000001"
const TARGET_ROLE_ID = "500000000000000002"
const HIGH_TARGET_ROLE_ID = "500000000000000003"
const AUDIT_REASON = "Reviewed safety incident 42"
const NOW = "2026-08-19T00:00:00.000Z"
const OPERATION_KEY = "member-moderation-operation-0001"

function user(id: string, username: string, bot = false): DiscordUser {
  return { bot, global_name: null, id, username }
}

function role(
  id: string,
  permissions: bigint,
  position: number,
  name: string,
): DiscordRole {
  return {
    id,
    managed: false,
    name,
    permissions: permissions.toString(),
    position,
  }
}

function policy(options: {
  enabled?: boolean
  protectedUserIds?: readonly string[]
} = {}): ScopePolicy {
  return new ScopePolicy({
    adminGuildIds: new Set([GUILD_ID]),
    allowedChannelIds: new Set(),
    allowedGuildIds: new Set([GUILD_ID]),
    allowAdministration: options.enabled ?? true,
    allowDeletions: false,
    allowInteractions: false,
    deleteChannelIds: new Set(),
    interactionChannelIds: new Set(),
    interactionMaxWritesPerMinute: 10,
    interactionMinWriteIntervalMs: 500,
    mentionUserIds: new Set(),
    protectedUserIds: new Set(options.protectedUserIds || []),
  })
}

function notFound(route: string): DiscordApiError {
  return new DiscordApiError({
    message: `Discord API GET ${route} returned 404: Unknown resource`,
    method: "GET",
    route,
    status: 404,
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
  applyWrites: boolean
  appendFailureAt: number | null
  ban: DiscordBan | undefined
  botMember: DiscordGuildMember
  guildId: string
  guildOwnerId: string
  now: Date
  roles: DiscordRole[]
  targetMember: DiscordGuildMember | undefined
  targetUser: DiscordUser
  timeoutResponse: DiscordGuildMember | undefined
  writeGate: Promise<void> | undefined
  writeError: unknown
}

function fixture(options: {
  afterPending?: () => void | Promise<void>
  activityStore?: ActivityStore
  operationStore?: MemoryOperationStore
  planKey?: Uint8Array
  policy?: ScopePolicy
  state?: Partial<FixtureState>
} = {}) {
  const permissions = DISCORD_PERMISSIONS.KICK_MEMBERS
    | DISCORD_PERMISSIONS.BAN_MEMBERS
    | DISCORD_PERMISSIONS.MODERATE_MEMBERS
  const state: FixtureState = {
    applyWrites: true,
    appendFailureAt: null,
    ban: undefined,
    botMember: {
      roles: [BOT_ROLE_ID],
      user: user(BOT_ID, "connector-bot", true),
    },
    guildId: GUILD_ID,
    guildOwnerId: OWNER_ID,
    now: new Date(NOW),
    roles: [
      role(GUILD_ID, 0n, 0, "@everyone"),
      role(BOT_ROLE_ID, permissions, 10, "connector-role"),
      role(TARGET_ROLE_ID, 0n, 1, "member-role"),
      role(HIGH_TARGET_ROLE_ID, 0n, 9, "elevated-member-role"),
    ],
    targetMember: {
      communication_disabled_until: null,
      nick: "target nick",
      roles: [TARGET_ROLE_ID],
      user: user(TARGET_ID, "target-user"),
    },
    targetUser: user(TARGET_ID, "target-user"),
    timeoutResponse: undefined,
    writeGate: undefined,
    writeError: undefined,
    ...options.state,
  }
  const activities: ActivityEntry[] = []
  const events: string[] = []
  const operationStore = options.operationStore || new MemoryOperationStore(events)
  let appendCalls = 0
  const activityStore: ActivityStore = {
    async append(entry) {
      appendCalls += 1
      if (state.appendFailureAt === appendCalls) {
        throw new Error("activity unavailable")
      }
      await options.activityStore?.append(entry)
      activities.push(entry)
      events.push(`audit:${entry.status}`)
      if (entry.status === "pending") await options.afterPending?.()
    },
    async list() {
      return { entries: activities, file: "/memory/activity.jsonl", skippedLines: 0 }
    },
  }
  const client: AdministrationServiceOptions["client"] = {
    async createGuildBan() {
      events.push("write:ban")
      if (state.writeError) throw state.writeError
      await state.writeGate
      if (state.applyWrites) {
        state.ban = { user: state.targetUser }
        state.targetMember = undefined
      }
    },
    async getGuild(_guildId) {
      return { id: state.guildId, name: "guild", owner_id: state.guildOwnerId }
    },
    async getGuildBan(guildId, userId) {
      if (!state.ban) throw notFound(`/guilds/${guildId}/bans/${userId}`)
      return state.ban
    },
    async getGuildMember(guildId, userId) {
      if (userId === state.botMember.user?.id) return state.botMember
      if (!state.targetMember) {
        throw notFound(`/guilds/${guildId}/members/${userId}`)
      }
      return state.targetMember
    },
    async getGuildRoles() {
      return state.roles
    },
    async getUser() {
      return state.targetUser
    },
    async modifyGuildMemberTimeout(_guildId, userId, input) {
      events.push("write:timeout")
      if (state.writeError) throw state.writeError
      await state.writeGate
      if (state.applyWrites && state.targetMember) {
        state.targetMember.communication_disabled_until = input.communicationDisabledUntil
      }
      return state.timeoutResponse || {
        communication_disabled_until: input.communicationDisabledUntil,
        roles: state.targetMember?.roles || [],
        user: user(userId, "target-user"),
      }
    },
    async removeGuildBan() {
      events.push("write:unban")
      if (state.writeError) throw state.writeError
      await state.writeGate
      if (state.applyWrites) state.ban = undefined
    },
    async removeGuildMember() {
      events.push("write:kick")
      if (state.writeError) throw state.writeError
      await state.writeGate
      if (state.applyWrites) state.targetMember = undefined
    },
  }
  const administration = new AdministrationService({
    activityStore,
    client,
    clock: () => new Date(state.now),
    operationStore,
    planKey: options.planKey || new Uint8Array(32).fill(7),
    policy: options.policy || policy(),
    randomId: () => "activity-1",
  })
  const service = {
    execute: (
      botId: string,
      request: MemberModerationRequest,
      expectedDigest: string,
    ) => administration.execute(
      APPLICATION_ID,
      botId,
      request,
      expectedDigest,
    ),
    plan: (botId: string, request: MemberModerationRequest) => (
      administration.plan(APPLICATION_ID, botId, request)
    ),
  }
  return { activities, administration, client, events, operationStore, service, state }
}

function request(
  action: MemberModerationRequest["action"] = "kick",
): MemberModerationRequest {
  return {
    action,
    auditReason: AUDIT_REASON,
    ...(action === "ban" ? { deleteMessageSeconds: 3_600 } : {}),
    ...(action === "timeout" ? { durationMinutes: 60 } : {}),
    guildId: GUILD_ID,
    operationKey: OPERATION_KEY,
    userId: TARGET_ID,
  }
}

test("member moderation normalization enforces exact action parameters and encoded reason bounds", () => {
  assert.deepEqual(normalizeMemberModerationRequest({
    action: "ban",
    auditReason: AUDIT_REASON,
    guildId: GUILD_ID,
    operationKey: OPERATION_KEY,
    userId: TARGET_ID,
  }), {
    action: "ban",
    auditReason: AUDIT_REASON,
    deleteMessageSeconds: 0,
    durationMinutes: null,
    guildId: GUILD_ID,
    operationKey: OPERATION_KEY,
    operationKeyHash: operationKeyHash(OPERATION_KEY),
    userId: TARGET_ID,
  })
  assert.throws(
    () => normalizeMemberModerationRequest({
      ...request("timeout"),
      durationMinutes: 40_320,
    }),
    /between 1 and 40319/,
  )
  assert.throws(
    () => normalizeMemberModerationRequest({
      ...request("kick"),
      deleteMessageSeconds: 0,
    }),
    /does not accept action parameters/,
  )
  assert.throws(
    () => normalizeMemberModerationRequest({
      ...request("kick"),
      auditReason: "é".repeat(200),
    }),
    /URL-encoded characters/,
  )
  assert.throws(
    () => normalizeMemberModerationRequest({
      ...request("kick"),
      unsupported: true,
    } as MemberModerationRequest),
    /request is invalid/,
  )
  assert.throws(
    () => normalizeMemberModerationRequest({
      ...request("kick"),
      guildId: "0",
    }),
    /exact snowflake IDs/,
  )
  assert.throws(
    () => normalizeMemberModerationRequest({
      ...request("kick"),
      operationKey: "short",
    }),
    /operation key/,
  )
})

test("member moderation plans are deterministic, keyed, and exclude mutable display names", async () => {
  const { administration, service, state } = fixture()
  const first = await service.plan(BOT_ID, request("kick"))
  state.targetUser.username = "changed-outside-member"
  if (state.targetMember?.user) state.targetMember.user.username = "changed-display"
  const second = await service.plan(BOT_ID, request("kick"))
  state.roles[3] = role(HIGH_TARGET_ROLE_ID, 0n, 8, "unrelated-role-changed")
  const unrelatedRoleChange = await service.plan(BOT_ID, request("kick"))
  const changedReason = await service.plan(BOT_ID, {
    ...request("kick"),
    auditReason: "Different reviewed reason",
  })
  const changedApplication = await administration.plan(
    "150000000000000002",
    BOT_ID,
    request("kick"),
  )
  const changedOperationKey = await service.plan(BOT_ID, {
    ...request("kick"),
    operationKey: "member-moderation-operation-0002",
  })
  state.botMember = {
    ...state.botMember,
    user: user("200000000000000002", "alternate-connector", true),
  }
  const changedBot = await administration.plan(
    APPLICATION_ID,
    "200000000000000002",
    request("kick"),
  )
  const other = fixture({ planKey: new Uint8Array(32).fill(8) }).service

  assert.equal(first.digest, second.digest)
  assert.equal(first.digest, unrelatedRoleChange.digest)
  assert.equal(second.target.username, "changed-display")
  assert.notEqual(first.digest, changedReason.digest)
  assert.notEqual(first.digest, changedApplication.digest)
  assert.notEqual(first.digest, changedOperationKey.digest)
  assert.notEqual(first.digest, changedBot.digest)
  assert.equal(first.applicationId, APPLICATION_ID)
  assert.equal(first.botId, BOT_ID)
  assert.equal(first.operationKeyHash, operationKeyHash(OPERATION_KEY))
  assert.equal(first.target.id, TARGET_ID)
  assert.equal(first.auditReason, AUDIT_REASON)
  assert.equal(first.permission.required, "KICK_MEMBERS")
  assert.equal(first.permission.botHighestRolePosition, 10)
  assert.notEqual(first.digest, (await other.plan(BOT_ID, request("kick"))).digest)
})

test("member moderation rejects reserved keys before reading Discord", async () => {
  const events: string[] = []
  const operationStore = new MemoryOperationStore(events)
  const hash = operationKeyHash(OPERATION_KEY)
  operationStore.receipts.set(`member-moderation:${hash}`, {
    activityId: "activity-existing",
    error: null,
    guildId: GUILD_ID,
    kind: "member-moderation",
    operationKeyHash: hash,
    planDigest: `hmac-sha256:${"a".repeat(64)}`,
    resourceId: TARGET_ID,
    schemaVersion: 1,
    status: "completed",
    timestamp: NOW,
    verification: "match",
  })
  const { service } = fixture({
    operationStore,
    state: { guildId: "999999999999999999" },
  })

  await assert.rejects(
    () => service.plan(BOT_ID, request("kick")),
    (error: unknown) => {
      assert.equal(error instanceof AdministrationOperationConflictError, true)
      assert.doesNotMatch(JSON.stringify(error), new RegExp(OPERATION_KEY))
      return true
    },
  )
  assert.deepEqual(events, [])
})

test("member moderation validates pinned identities and positive guild ownership", async () => {
  const fixtureData = fixture()
  await assert.rejects(
    () => fixtureData.administration.plan("0", BOT_ID, request("kick")),
    /application and bot snowflakes/,
  )
  await assert.rejects(
    () => fixtureData.administration.plan(APPLICATION_ID, "0", request("kick")),
    /application and bot snowflakes/,
  )
  fixtureData.state.guildOwnerId = "0"
  await assert.rejects(
    () => fixtureData.service.plan(BOT_ID, request("kick")),
    /incomplete or mismatched guild evidence/,
  )
})

test("member moderation rejects disabled scope, protected IDs, self-targeting, and the guild owner", async () => {
  await assert.rejects(
    () => fixture({ policy: policy({ enabled: false }) }).service.plan(
      BOT_ID,
      request("kick"),
    ),
    /administration is disabled/,
  )
  await assert.rejects(
    () => fixture({
      policy: policy({ protectedUserIds: [TARGET_ID] }),
    }).service.plan(BOT_ID, request("kick")),
    /protected from administration/,
  )
  await assert.rejects(
    () => fixture().service.plan(BOT_ID, {
      ...request("kick"),
      userId: BOT_ID,
    }),
    /cannot moderate itself/,
  )
  await assert.rejects(
    () => fixture().service.plan(BOT_ID, {
      ...request("kick"),
      userId: OWNER_ID,
    }),
    /guild owner cannot be moderated/,
  )
})

test("member moderation rejects mismatched Discord guild, member, ban, and user identities", async () => {
  const mismatchedGuild = fixture({
    state: { guildId: "999999999999999999" },
  })
  await assert.rejects(
    () => mismatchedGuild.service.plan(BOT_ID, request("kick")),
    /mismatched guild evidence/,
  )

  const mismatchedBot = fixture({
    state: {
      botMember: {
        roles: [BOT_ROLE_ID],
        user: user("999999999999999999", "wrong-bot", true),
      },
    },
  })
  await assert.rejects(
    () => mismatchedBot.service.plan(BOT_ID, request("kick")),
    /different connector bot member/,
  )

  const mismatchedTarget = fixture({
    state: {
      targetMember: {
        roles: [TARGET_ROLE_ID],
        user: user("999999999999999999", "wrong-target"),
      },
    },
  })
  await assert.rejects(
    () => mismatchedTarget.service.plan(BOT_ID, request("kick")),
    /different target member/,
  )

  const mismatchedBan = fixture({
    state: { ban: { user: user("999999999999999999", "wrong-ban") } },
  })
  await assert.rejects(
    () => mismatchedBan.service.plan(BOT_ID, request("unban")),
    /different guild ban/,
  )

  const mismatchedUser = fixture({
    state: {
      targetMember: undefined,
      targetUser: user("999999999999999999", "wrong-user"),
    },
  })
  await assert.rejects(
    () => mismatchedUser.service.plan(BOT_ID, request("ban")),
    /different user/,
  )
})

test("member moderation fails closed on permission, hierarchy, and role evidence", async () => {
  const missingPermission = fixture()
  missingPermission.state.roles[1] = role(BOT_ROLE_ID, 0n, 10, "connector-role")
  await assert.rejects(
    () => missingPermission.service.plan(BOT_ID, request("kick")),
    /lacks KICK_MEMBERS/,
  )

  const hierarchy = fixture()
  hierarchy.state.roles[2] = role(TARGET_ROLE_ID, 0n, 10, "member-role")
  await assert.rejects(
    () => hierarchy.service.plan(BOT_ID, request("kick")),
    /highest role is not above/,
  )

  const incomplete = fixture()
  incomplete.state.targetMember = {
    ...incomplete.state.targetMember as DiscordGuildMember,
    roles: ["999999999999999999"],
  }
  await assert.rejects(
    () => incomplete.service.plan(BOT_ID, request("kick")),
    /permission evidence is incomplete/,
  )

  const administrator = fixture()
  administrator.state.roles[2] = role(
    TARGET_ROLE_ID,
    DISCORD_PERMISSIONS.ADMINISTRATOR,
    1,
    "member-role",
  )
  await assert.rejects(
    () => administrator.service.plan(BOT_ID, request("timeout")),
    /administrators cannot be timed out/,
  )
})

test("member moderation enforces action-specific member, ban, and timeout state", async () => {
  const absent = fixture({ state: { targetMember: undefined } })
  await assert.rejects(
    () => absent.service.plan(BOT_ID, request("kick")),
    /requires a current guild member/,
  )
  const nonMemberBan = await absent.service.plan(BOT_ID, request("ban"))
  assert.equal(nonMemberBan.target.membership, "non-member")

  const alreadyBanned = fixture({
    state: { ban: { user: user(TARGET_ID, "banned-user") } },
  })
  await assert.rejects(
    () => alreadyBanned.service.plan(BOT_ID, request("ban")),
    /already banned/,
  )

  const noBan = fixture()
  await assert.rejects(
    () => noBan.service.plan(BOT_ID, request("unban")),
    /requires an existing guild ban/,
  )
  const unban = await alreadyBanned.service.plan(BOT_ID, request("unban"))
  assert.equal(unban.target.banState, "banned")
  assert.equal(unban.target.username, "banned-user")

  await assert.rejects(
    () => fixture().service.plan(BOT_ID, request("remove-timeout")),
    /requires a currently active timeout/,
  )
  const timedOut = fixture()
  if (timedOut.state.targetMember) {
    timedOut.state.targetMember.communication_disabled_until = "2026-08-20T00:00:00.000Z"
  }
  const removal = await timedOut.service.plan(BOT_ID, request("remove-timeout"))
  assert.equal(removal.target.currentTimeoutUntil, "2026-08-20T00:00:00.000Z")
})

test("member moderation execution journals pending before writing and persists no reason or profile data", async () => {
  const { activities, events, service } = fixture()
  const reviewed = await service.plan(BOT_ID, request("kick"))

  const result = await service.execute(BOT_ID, request("kick"), reviewed.digest)

  assert.equal(result.status, "completed")
  assert.deepEqual(events, [
    "operation:reserve",
    "audit:pending",
    "write:kick",
    "operation:completed",
    "audit:completed",
  ])
  assert.deepEqual(activities.map((entry) => entry.status), ["pending", "completed"])
  const serialized = JSON.stringify(activities)
  assert.doesNotMatch(serialized, /Reviewed safety|target-user|target nick|member-role/)
  assert.match(serialized, new RegExp(TARGET_ID))
})

test("member moderation dispatches every reviewed action through the same audit workflow", async () => {
  const cases: Array<{
    action: MemberModerationRequest["action"]
    expectedWrite: string
    prepare?: (state: FixtureState) => void
  }> = [
    { action: "ban", expectedWrite: "write:ban" },
    {
      action: "remove-timeout",
      expectedWrite: "write:timeout",
      prepare(state) {
        if (state.targetMember) {
          state.targetMember.communication_disabled_until = "2026-08-20T00:00:00.000Z"
        }
      },
    },
    {
      action: "unban",
      expectedWrite: "write:unban",
      prepare(state) {
        state.ban = { user: user(TARGET_ID, "banned-user") }
      },
    },
  ]

  for (const entry of cases) {
    const fixtureData = fixture()
    entry.prepare?.(fixtureData.state)
    const actionRequest = request(entry.action)
    const reviewed = await fixtureData.service.plan(BOT_ID, actionRequest)
    const result = await fixtureData.service.execute(
      BOT_ID,
      actionRequest,
      reviewed.digest,
    )

    assert.equal(result.action, entry.action)
    assert.deepEqual(fixtureData.events, [
      "operation:reserve",
      "audit:pending",
      entry.expectedWrite,
      "operation:completed",
      "audit:completed",
    ])
  }
})

test("member moderation reports exact fresh readback drift for every action class", async () => {
  const cases: Array<{
    action: MemberModerationRequest["action"]
    prepare?: (state: FixtureState) => void
  }> = [
    { action: "kick" },
    { action: "ban" },
    { action: "timeout" },
    {
      action: "remove-timeout",
      prepare(state) {
        if (state.targetMember) {
          state.targetMember.communication_disabled_until = "2026-08-20T00:00:00.000Z"
        }
      },
    },
    {
      action: "unban",
      prepare(state) {
        state.ban = { user: user(TARGET_ID, "banned-user") }
      },
    },
  ]

  for (const entry of cases) {
    const fixtureData = fixture({ state: { applyWrites: false } })
    entry.prepare?.(fixtureData.state)
    const actionRequest = request(entry.action)
    const reviewed = await fixtureData.service.plan(BOT_ID, actionRequest)
    const result = await fixtureData.service.execute(
      BOT_ID,
      actionRequest,
      reviewed.digest,
    )

    assert.equal(result.status, "completed-with-drift")
    assert.equal(result.verification, "drift")
    assert.equal(fixtureData.operationStore.lastReceipt?.status, "completed")
    assert.equal(fixtureData.operationStore.lastReceipt?.verification, "drift")
    const finalActivity = fixtureData.activities.at(-1)
    assert.equal(finalActivity?.kind, "member-moderation")
    if (finalActivity?.kind !== "member-moderation") {
      throw new Error("Expected terminal member moderation activity")
    }
    assert.equal(finalActivity.status, "completed-with-drift")
    assert.equal(finalActivity.verification, "drift")
  }
})

test("member moderation serializes same-member writes and revalidates after the first", async () => {
  let releaseWrite: () => void = () => undefined
  const writeGate = new Promise<void>((resolve) => {
    releaseWrite = resolve
  })
  const fixtureData = fixture({ state: { writeGate } })
  const timeoutRequest = request("timeout")
  const kickRequest = {
    ...request("kick"),
    operationKey: "member-moderation-operation-0002",
  }
  const timeoutPlan = await fixtureData.service.plan(BOT_ID, timeoutRequest)
  const kickPlan = await fixtureData.service.plan(BOT_ID, kickRequest)
  const first = fixtureData.service.execute(BOT_ID, timeoutRequest, timeoutPlan.digest)
  while (!fixtureData.events.includes("write:timeout")) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  const second = fixtureData.service.execute(BOT_ID, kickRequest, kickPlan.digest)
  const earlyState = await Promise.race([
    second.then(() => "settled", () => "settled"),
    new Promise<"waiting">((resolve) => setImmediate(() => resolve("waiting"))),
  ])

  assert.equal(earlyState, "waiting")
  releaseWrite()
  await first
  await assert.rejects(
    () => second,
    (error: unknown) => (
      error instanceof Error
      && error.name === "AdministrationPlanChangedError"
    ),
  )
  assert.deepEqual(
    fixtureData.events.filter((event) => event.startsWith("write:")),
    ["write:timeout"],
  )
})

test("member moderation refuses changed plans before journaling or writing", async () => {
  const { activities, events, service, state } = fixture()
  const reviewed = await service.plan(BOT_ID, request("kick"))
  state.targetMember = {
    ...state.targetMember as DiscordGuildMember,
    roles: [HIGH_TARGET_ROLE_ID],
  }

  await assert.rejects(
    () => service.execute(BOT_ID, request("kick"), reviewed.digest),
    (error: unknown) => (
      error instanceof Error
      && error.name === "AdministrationPlanChangedError"
    ),
  )
  assert.deepEqual(events, [])
  assert.deepEqual(activities, [])
})

test("member moderation blocks the write when pending audit journaling fails", async () => {
  const fixtureData = fixture()
  const reviewed = await fixtureData.service.plan(BOT_ID, request("kick"))
  fixtureData.state.appendFailureAt = 1

  await assert.rejects(
    () => fixtureData.service.execute(BOT_ID, request("kick"), reviewed.digest),
    /pending activity could not be recorded/,
  )
  assert.deepEqual(fixtureData.events, [
    "operation:reserve",
    "operation:failed",
  ])
})

test("member moderation distinguishes known Discord rejection from uncertain outcomes", async () => {
  const known = fixture()
  const knownPlan = await known.service.plan(BOT_ID, request("kick"))
  known.state.writeError = new DiscordApiError({
    code: 50013,
    message: "Missing Permissions with private detail",
    method: "DELETE",
    route: `/guilds/${GUILD_ID}/members/${TARGET_ID}`,
    status: 403,
  })
  await assert.rejects(
    () => known.service.execute(BOT_ID, request("kick"), knownPlan.digest),
    (error: unknown) => {
      assert.equal(error instanceof Error && error.name, "AdministrationExecutionError")
      const result = (error as { result: { error: string; status: string } }).result
      assert.equal(result.status, "failed")
      assert.equal(result.error, "DiscordApiError.403.50013")
      return true
    },
  )
  assert.equal(known.activities.at(-1)?.status, "failed")
  assert.doesNotMatch(JSON.stringify(known.activities), /private detail/)

  const uncertain = fixture()
  const uncertainPlan = await uncertain.service.plan(BOT_ID, request("kick"))
  uncertain.state.writeError = new Error("socket closed after request")
  await assert.rejects(
    () => uncertain.service.execute(
      BOT_ID,
      request("kick"),
      uncertainPlan.digest,
    ),
    (error: unknown) => {
      const result = (error as { result: { status: string } }).result
      assert.equal(result.status, "uncertain")
      return true
    },
  )
  assert.equal(uncertain.activities.at(-1)?.status, "uncertain")

  const limited = fixture()
  const limitedPlan = await limited.service.plan(BOT_ID, request("kick"))
  limited.state.writeError = new DiscordApiError({
    message: "Rate limited",
    method: "DELETE",
    retryAfterMs: 1_500,
    route: `/guilds/${GUILD_ID}/members/${TARGET_ID}`,
    status: 429,
  })
  await assert.rejects(
    () => limited.service.execute(BOT_ID, request("kick"), limitedPlan.digest),
    (error: unknown) => {
      const result = (error as {
        result: { retryAfterMs: number | null; status: string }
      }).result
      assert.equal(result.status, "uncertain")
      assert.equal(result.retryAfterMs, 1_500)
      return true
    },
  )
})

test("timeout execution uses the final clock and validates the returned exact member state", async () => {
  const { service, state } = fixture()
  const reviewed = await service.plan(BOT_ID, request("timeout"))
  assert.equal(reviewed.parameters.estimatedTimeoutUntil, "2026-08-19T01:00:00.000Z")
  state.now = new Date("2026-08-19T00:05:00.000Z")

  const result = await service.execute(BOT_ID, request("timeout"), reviewed.digest)

  assert.equal(result.timeoutUntil, "2026-08-19T01:05:00.000Z")

  const mismatch = fixture()
  const mismatchPlan = await mismatch.service.plan(BOT_ID, request("timeout"))
  mismatch.state.timeoutResponse = {
    communication_disabled_until: "2026-08-19T01:00:00.000Z",
    roles: [],
    user: user("999999999999999999", "wrong-user"),
  }
  await assert.rejects(
    () => mismatch.service.execute(
      BOT_ID,
      request("timeout"),
      mismatchPlan.digest,
    ),
    (error: unknown) => {
      const result = (error as { result: { status: string } }).result
      assert.equal(result.status, "uncertain")
      return true
    },
  )
})

test("member moderation reports a successful write whose terminal audit append fails", async () => {
  const fixtureData = fixture()
  const reviewed = await fixtureData.service.plan(BOT_ID, request("kick"))
  fixtureData.state.appendFailureAt = 2

  await assert.rejects(
    () => fixtureData.service.execute(
      BOT_ID,
      request("kick"),
      reviewed.digest,
    ),
    (error: unknown) => {
      const result = (error as { result: { status: string } }).result
      assert.equal(result.status, "completed-audit-failed")
      return true
    },
  )
  assert.deepEqual(fixtureData.events, [
    "operation:reserve",
    "audit:pending",
    "write:kick",
    "operation:completed",
  ])
})

test("member moderation quarantines its target when the terminal receipt cannot be stored", async () => {
  const fixtureData = fixture()
  const firstRequest = request("timeout")
  const firstPlan = await fixtureData.service.plan(BOT_ID, firstRequest)
  fixtureData.operationStore.finishFailure = new Error("private receipt failure")

  await assert.rejects(
    () => fixtureData.service.execute(BOT_ID, firstRequest, firstPlan.digest),
    (error: unknown) => {
      const result = (error as { result: { operationRecordError: string; status: string } }).result
      assert.equal(result.status, "completed-operation-record-failed")
      assert.equal(result.operationRecordError, "Error")
      assert.doesNotMatch(JSON.stringify(result), /private receipt failure/)
      return true
    },
  )
  fixtureData.operationStore.finishFailure = undefined
  const secondRequest = {
    ...request("remove-timeout"),
    operationKey: "member-moderation-operation-0002",
  }
  const secondPlan = await fixtureData.service.plan(BOT_ID, secondRequest)

  await assert.rejects(
    () => fixtureData.service.execute(BOT_ID, secondRequest, secondPlan.digest),
    (error: unknown) => {
      const result = (error as { result: { status: string } }).result
      assert.equal(result.status, "blocked-prior-uncertain")
      return true
    },
  )
  assert.deepEqual(
    fixtureData.events.filter((event) => event.startsWith("write:")),
    ["write:timeout"],
  )
})


function secondsRequest(durationSeconds = 61): MemberModerationRequest {
  const result = request("timeout")
  delete result.durationMinutes
  return { ...result, durationSeconds }
}

test("timeout seconds normalize as a distinct exact unit without changing legacy requests", () => {
  for (const durationSeconds of [1, 59, 61, 2_419_140]) {
    const normalized = normalizeMemberModerationRequest(secondsRequest(durationSeconds))
    assert.equal(normalized.durationSeconds, durationSeconds)
    assert.equal(normalized.durationMinutes, null)
    assert.equal(normalized.deleteMessageSeconds, null)
  }
  assert.equal(Object.hasOwn(normalizeMemberModerationRequest(request("timeout")), "durationSeconds"), false)
  for (const durationSeconds of [0, -1, 1.5, 2_419_141, NaN, Infinity, null, undefined, "1"]) {
    assert.throws(() => normalizeMemberModerationRequest({ ...secondsRequest(), durationSeconds } as MemberModerationRequest), RangeError)
  }
  assert.throws(() => normalizeMemberModerationRequest({ ...request("timeout"), durationSeconds: 60 }), RangeError)
  assert.throws(() => normalizeMemberModerationRequest({ ...secondsRequest(), durationMinutes: undefined } as unknown as MemberModerationRequest), RangeError)
  for (const action of ["ban", "kick", "unban", "remove-timeout"] as const) {
    assert.throws(() => normalizeMemberModerationRequest({ ...request(action), durationSeconds: 1 }), RangeError)
  }
})

test("timeout seconds bind their unit and execute exact duration from the final dispatch clock", async () => {
  const target = fixture({ afterPending: () => { target.state.now = new Date("2026-08-19T00:05:00.123Z") } })
  const reviewed = await target.service.plan(BOT_ID, secondsRequest())
  assert.equal(reviewed.parameters.durationSeconds, 61)
  assert.equal(reviewed.parameters.durationMinutes, null)
  assert.equal(reviewed.parameters.estimatedTimeoutUntil, "2026-08-19T00:01:01.000Z")
  const minutes = await target.service.plan(BOT_ID, { ...request("timeout"), durationMinutes: 1 })
  const seconds = await target.service.plan(BOT_ID, secondsRequest(60))
  assert.notEqual(minutes.digest, seconds.digest)
  const result = await target.service.execute(BOT_ID, secondsRequest(), reviewed.digest)
  assert.equal(result.timeoutUntil, "2026-08-19T00:06:01.123Z")
  assert.equal(result.verification, "match")
  assert.equal(target.events.filter(event => event === "write:timeout").length, 1)
  assert.equal((target.activities[0] as { durationSeconds: number }).durationSeconds, 61)
  assert.doesNotMatch(JSON.stringify([target.activities, target.operationStore.lastReceipt]), /Reviewed safety|target-user|connector-role/u)
})

test("timeout seconds repeat authority and target proof after pending audit before dispatch", async () => {
  for (const change of ["authority", "owner", "timeout", "membership"]) {
    const target = fixture({ afterPending: () => {
      if (change === "authority") target.state.roles.find(item => item.id === BOT_ROLE_ID)!.permissions = "0"
      if (change === "owner") target.state.guildOwnerId = TARGET_ID
      if (change === "timeout") target.state.targetMember!.communication_disabled_until = "2026-08-19T00:30:00.000Z"
      if (change === "membership") target.state.targetMember = undefined
    } })
    const plan = await target.service.plan(BOT_ID, secondsRequest())
    await assert.rejects(target.service.execute(BOT_ID, secondsRequest(), plan.digest))
    assert.equal(target.events.some(event => event.startsWith("write:")), false, change)
    assert.equal(target.operationStore.lastReceipt?.status, "failed")
  }
})

test("timeout seconds require immutable returned reservation and last exact pending ownership", async () => {
  for (const change of ["reserve", "last", "extra"]) {
    const store = new MemoryOperationStore([])
    if (change === "reserve") {
      const reserve = store.reserve.bind(store)
      store.reserve = async value => { const result = await reserve(value); result.receipt.activityId = "foreign-owner"; return result }
    } else {
      let pendingReads = 0
      const get = store.get.bind(store)
      store.get = async (kind, hash) => {
        const result = await get(kind, hash)
        if (result?.status === "pending" && ++pendingReads === 2) return change === "last"
          ? { ...result, activityId: "foreign-owner" }
          : { ...result, unexpected: undefined } as unknown as OperationReceipt
        return result
      }
    }
    const target = fixture({ operationStore: store })
    const plan = await target.service.plan(BOT_ID, secondsRequest())
    await assert.rejects(target.service.execute(BOT_ID, secondsRequest(), plan.digest))
    assert.equal(target.events.some(event => event.startsWith("write:")), false, change)
    if (change === "reserve") assert.equal(target.activities.length, 0)
  }
})

test("timeout seconds honor cancellation after last receipt evidence without dispatch", async () => {
  const controller = new AbortController()
  const store = new MemoryOperationStore([])
  const get = store.get.bind(store)
  let pendingReads = 0
  store.get = async (kind, hash) => { const value = await get(kind, hash); if (value?.status === "pending" && ++pendingReads === 2) controller.abort(); return value }
  const target = fixture({ operationStore: store })
  const plan = await target.service.plan(BOT_ID, secondsRequest())
  await assert.rejects(target.administration.execute(APPLICATION_ID, BOT_ID, secondsRequest(), plan.digest, { signal: controller.signal }))
  assert.equal(target.events.some(event => event.startsWith("write:")), false)
  assert.equal(store.lastReceipt?.status, "failed")
})

test("timeout seconds require explicit current response and readback expiry evidence", async () => {
  const before = fixture()
  delete before.state.targetMember!.communication_disabled_until
  await assert.rejects(before.service.plan(BOT_ID, secondsRequest()))
  for (const malformed of [undefined, "not-a-timestamp", "1", "2026-02-31T00:00:00Z"]) {
    const target = fixture()
    const plan = await target.service.plan(BOT_ID, secondsRequest())
    target.state.timeoutResponse = { roles: [], user: user(TARGET_ID, "target-user"), ...(malformed !== undefined ? { communication_disabled_until: malformed } : {}) }
    await assert.rejects(target.service.execute(BOT_ID, secondsRequest(), plan.digest), (error: unknown) => {
      assert.equal((error as { result: { status: string } }).result.status, "uncertain")
      return true
    })
  }
  const drift = fixture({ state: { applyWrites: false } })
  const plan = await drift.service.plan(BOT_ID, secondsRequest())
  assert.equal((await drift.service.execute(BOT_ID, secondsRequest(), plan.digest)).status, "completed-with-drift")
})

test("timeout seconds keep ambiguous dispatch and private error names bounded", async () => {
  for (const failure of [408, 429, "private"] as const) {
    const target = fixture()
    const plan = await target.service.plan(BOT_ID, secondsRequest())
    target.state.writeError = failure === "private" ? Object.assign(new Error("private reason detail"), { name: "PrivateMemberNameSecret" })
      : new DiscordApiError({ message: "private API detail", method: "PATCH", route: "/private", status: failure })
    await assert.rejects(target.service.execute(BOT_ID, secondsRequest(), plan.digest), (error: unknown) => {
      assert.equal((error as { result: { status: string } }).result.status, "uncertain")
      return true
    })
    assert.equal(target.events.filter(event => event === "write:timeout").length, 1)
    assert.doesNotMatch(JSON.stringify([target.activities, target.operationStore.lastReceipt]), /PrivateMemberNameSecret|private reason|private API/u)
    await assert.rejects(target.service.execute(BOT_ID, { ...secondsRequest(), operationKey: "different-attempt-key-0001" }, plan.digest))
    assert.equal(target.events.filter(event => event === "write:timeout").length, 1)
  }
})


test("timeout seconds persist predispatch failure with unknown expiry through the real JSONL parser", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-seconds-audit-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  const activityStore = new JsonlActivityLog(join(root, "activity.jsonl"))
  const target = fixture({ activityStore, afterPending: () => {
    target.state.roles.find(role => role.id === BOT_ROLE_ID)!.permissions = "0"
  } })
  const plan = await target.service.plan(BOT_ID, secondsRequest())
  await assert.rejects(target.service.execute(BOT_ID, secondsRequest(), plan.digest))
  const result = await activityStore.list()
  assert.equal(result.skippedLines, 0)
  assert.deepEqual(result.entries.map(entry => entry.status), ["failed", "pending"])
  assert.equal((result.entries[0] as { timeoutUntil: string | null }).timeoutUntil, null)
  assert.equal((result.entries[0] as { durationSeconds: number }).durationSeconds, 61)
  assert.equal(target.events.some(event => event.startsWith("write:")), false)
})


test("timeout seconds validate the captured numeric selector once", () => {
  let reads = 0
  const input = { ...secondsRequest(), get durationSeconds() { reads += 1; return reads === 1 ? 61 : Infinity } }
  assert.equal(normalizeMemberModerationRequest(input).durationSeconds, 61)
  assert.equal(reads, 1)
})

test("timeout seconds independently reject missing or malformed GET expiry and target identity", async () => {
  for (const changed of ["missing", "invalid", "calendar", "identity"]) {
    const target = fixture()
    const plan = await target.service.plan(BOT_ID, secondsRequest())
    const modify = target.client.modifyGuildMemberTimeout
    target.client.modifyGuildMemberTimeout = async (...args) => {
      const response = await modify(...args)
      if (changed === "missing") delete target.state.targetMember!.communication_disabled_until
      if (changed === "invalid") target.state.targetMember!.communication_disabled_until = "1"
      if (changed === "calendar") target.state.targetMember!.communication_disabled_until = "2026-02-31T00:00:00Z"
      if (changed === "identity") target.state.targetMember!.user = user(OWNER_ID, "private wrong user")
      return response
    }
    await assert.rejects(target.service.execute(BOT_ID, secondsRequest(), plan.digest), (error: unknown) => {
      assert.equal((error as { result: { status: string } }).result.status, "uncertain")
      return true
    })
    assert.equal(target.events.filter(event => event === "write:timeout").length, 1)
    assert.equal(target.operationStore.lastReceipt?.status, "uncertain")
    assert.doesNotMatch(JSON.stringify([target.activities, target.operationStore.lastReceipt]), /private wrong user/u)
  }
})


test("timeout seconds reject impossible observed current calendar dates", async () => {
  const target = fixture()
  target.state.targetMember!.communication_disabled_until = "2026-02-31T00:00:00Z"
  await assert.rejects(target.service.plan(BOT_ID, secondsRequest()))
})
