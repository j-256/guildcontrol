import assert from "node:assert/strict"
import test from "node:test"

import type { ActivityEntry, ActivityStore } from "../src/activity-log.js"
import { DISCORD_CHANNEL_TYPES } from "../src/constants.js"
import type {
  DiscordForumTagState,
  DiscordGuildEmojiEligibility,
  ModifyForumTagInput,
} from "../src/discord-client.js"
import {
  DiscordApiError,
  ForumTagEvidenceError,
  ForumTagExecutionError,
  ForumTagOperationConflictError,
  ForumTagPlanChangedError,
} from "../src/errors.js"
import {
  ForumTagService,
  normalizeForumTagChangeRequest,
  type ForumTagChangeRequest,
  type ForumTagServiceClient,
} from "../src/forum-tag-service.js"
import type {
  OperationReceipt,
  OperationReservation,
  OperationStore,
} from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import type { ScopePolicy } from "../src/policy.js"
import type { DiscordGuildMember, DiscordRole } from "../src/types.js"

const APPLICATION_ID = "100000000000000001"
const GUILD_ID = "200000000000000001"
const FORUM_ID = "300000000000000001"
const BOT_ID = "400000000000000001"
const OWNER_ID = "400000000000000002"
const BOT_ROLE_ID = "500000000000000001"
const RESTRICTED_ROLE_ID = "500000000000000002"
const SUPPORT_TAG_ID = "600000000000000001"
const STAFF_TAG_ID = "600000000000000002"
const CREATED_TAG_ID = "600000000000000003"
const CUSTOM_EMOJI_ID = "700000000000000001"
const OPERATION_KEY = "forum-tag-operation-0001"
const AUDIT_REASON = "Reviewed forum-tag change / case 42"
const NOW = "2026-08-22T18:00:00.000Z"

function role(id: string, permissions: bigint, position: number): DiscordRole {
  return {
    id,
    managed: id === BOT_ROLE_ID,
    name: id === GUILD_ID ? "@everyone" : "connector",
    permissions: permissions.toString(),
    position,
  }
}

function forum(overrides: Partial<DiscordForumTagState> = {}): DiscordForumTagState {
  return {
    flags: 16,
    guildId: GUILD_ID,
    id: FORUM_ID,
    permissionOverwriteUnknownFieldCount: 0,
    permissionOverwrites: [],
    tags: [{
      emojiId: null,
      emojiName: "📌",
      id: SUPPORT_TAG_ID,
      moderated: false,
      name: "Support",
      unknownFieldCount: 0,
    }, {
      emojiId: CUSTOM_EMOJI_ID,
      emojiName: null,
      id: STAFF_TAG_ID,
      moderated: true,
      name: "Staff",
      unknownFieldCount: 0,
    }],
    type: 15,
    unknownFieldCount: 0,
    ...overrides,
  }
}

class MemoryOperationStore implements OperationStore {
  readonly events: string[]
  finishCalls = 0
  finishFailureAt: number | null = null
  lastReceipt: OperationReceipt | undefined
  readonly receipts = new Map<string, OperationReceipt>()
  readonly history: OperationReceipt[] = []

  constructor(events: string[]) {
    this.events = events
  }

  async finish(receipt: OperationReceipt): Promise<void> {
    this.history.push(receipt)
    this.finishCalls += 1
    this.events.push(`operation:${receipt.status}`)
    if (this.finishFailureAt === this.finishCalls) {
      throw new Error("operation store unavailable")
    }
    this.lastReceipt = receipt
    this.receipts.set(`${receipt.kind}:${receipt.operationKeyHash}`, receipt)
  }

  async get(kind: OperationReceipt["kind"], hash: string) {
    return this.receipts.get(`${kind}:${hash}`)
  }

  async reserve(receipt: OperationReceipt): Promise<OperationReservation> {
    this.history.push(receipt)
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
  emojis: DiscordGuildEmojiEligibility[]
  forum: DiscordForumTagState
  mutationError: unknown
  preflightError: unknown
  pendingEffect: (() => void) | null
  readbackDrift: boolean
  readbackOrderDrift: boolean
  readbackTypeOverride: number | null
  responseDrift: boolean
  responseOrderDrift: boolean
  responseTypeOverride: number | null
  roles: DiscordRole[]
}

function fixture(options: { permissions?: bigint; state?: Partial<FixtureState> } = {}) {
  const permissions = options.permissions
    ?? DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.MANAGE_CHANNELS
  const state: FixtureState = {
    activityFailureAt: null,
    botMember: {
      roles: [BOT_ROLE_ID],
      user: { bot: true, id: BOT_ID, username: "connector" },
    },
    emojis: [{ id: CUSTOM_EMOJI_ID, available: true, managed: false, roleIds: [] }],
    forum: forum(),
    mutationError: undefined,
    preflightError: undefined,
    pendingEffect: null,
    readbackDrift: false,
    readbackOrderDrift: false,
    readbackTypeOverride: null,
    responseDrift: false,
    responseOrderDrift: false,
    responseTypeOverride: null,
    roles: [
      role(GUILD_ID, 0n, 0),
      role(BOT_ROLE_ID, permissions, 10),
      role(RESTRICTED_ROLE_ID, 0n, 1),
    ],
    ...options.state,
  }
  const activities: ActivityEntry[] = []
  const events: string[] = []
  const patches: Array<{
    auditReason: string
    channelId: string
    tags: readonly ModifyForumTagInput[]
  }> = []
  let activityCalls = 0
  let forumReads = 0
  let patched = false
  const activityStore: ActivityStore = {
    async append(entry) {
      activityCalls += 1
      events.push(`activity:${entry.status}`)
      if (state.activityFailureAt === activityCalls) {
        throw new Error("activity store unavailable")
      }
      activities.push(entry)
      if (entry.status === "pending") state.pendingEffect?.()
    },
    async list() {
      return { entries: activities, file: "/memory/activity.jsonl", skippedLines: 0 }
    },
  }
  const operationStore = new MemoryOperationStore(events)
  const client: ForumTagServiceClient = {
    async listGuildEmojiEligibility(guildId) {
      assert.equal(guildId, GUILD_ID)
      events.push("discord:emoji-eligibility")
      return structuredClone(state.emojis)
    },
    async getGuild(guildId) {
      return { id: guildId, name: "Private Guild", owner_id: OWNER_ID }
    },
    async getGuildForumTags(channelId) {
      forumReads += 1
      assert.equal(channelId, FORUM_ID)
      const result = structuredClone(state.forum)
      if (patched && state.readbackDrift && result.tags[0]) {
        result.tags[0].moderated = !result.tags[0].moderated
      }
      if (patched && state.readbackOrderDrift) result.tags.reverse()
      if (patched && state.readbackTypeOverride !== null) result.type = state.readbackTypeOverride
      return result
    },
    async getGuildMember(guildId, userId) {
      assert.equal(guildId, GUILD_ID)
      assert.equal(userId, BOT_ID)
      return structuredClone(state.botMember)
    },
    async getGuildRoles(guildId) {
      assert.equal(guildId, GUILD_ID)
      return structuredClone(state.roles)
    },
    async modifyGuildForumTags(channelId, tags, auditReason) {
      events.push("discord:patch")
      patches.push({
        auditReason,
        channelId,
        tags: structuredClone(tags),
      })
      if (state.mutationError) throw state.mutationError
      state.forum = {
        ...state.forum,
        tags: tags.map((tag) => ({
          emojiId: tag.emojiId,
          emojiName: tag.emojiName,
          id: tag.id ?? CREATED_TAG_ID,
          moderated: tag.moderated,
          name: tag.name,
          unknownFieldCount: 0,
        })),
      }
      patched = true
      const response = structuredClone(state.forum)
      if (state.responseDrift && response.tags[0]) {
        response.tags[0].moderated = !response.tags[0].moderated
      }
      if (state.responseOrderDrift) response.tags.reverse()
      if (state.responseTypeOverride !== null) response.type = state.responseTypeOverride
      return response
    },
  }
  let policyCalls = 0
  const policy: Pick<
    ScopePolicy,
    | "assertForumTagAuditConfigured"
    | "assertForumTagAuditable"
    | "assertForumTagChangeConfigured"
    | "assertForumTagChangeable"
  > = {
    assertForumTagAuditConfigured(channelId) {
      policyCalls += 1
      assert.equal(channelId, FORUM_ID)
      if (state.preflightError) throw state.preflightError
    },
    assertForumTagAuditable(channel) {
      policyCalls += 1
      assert.equal(channel.id, FORUM_ID)
      assert.equal(channel.type, state.forum.type)
      return GUILD_ID
    },
    assertForumTagChangeConfigured(channelId) {
      policyCalls += 1
      assert.equal(channelId, FORUM_ID)
      if (state.preflightError) throw state.preflightError
    },
    assertForumTagChangeable(channel) {
      policyCalls += 1
      assert.equal(channel.id, FORUM_ID)
      assert.equal(channel.type, state.forum.type)
      return GUILD_ID
    },
  }
  const service = new ForumTagService({
    activityStore,
    client,
    clock: () => new Date(NOW),
    operationStore,
    planKey: new Uint8Array(32).fill(23),
    policy,
    randomId: () => "forum-tag-activity-0001",
  })
  return {
    activities,
    events,
    get forumReads() { return forumReads },
    get policyCalls() { return policyCalls },
    operationStore,
    patches,
    service,
    state,
  }
}

function request(
  overrides: Record<string, unknown> = {},
): ForumTagChangeRequest {
  const base = {
    auditReason: AUDIT_REASON,
    channelId: FORUM_ID,
    guildId: GUILD_ID,
    operationKey: OPERATION_KEY,
  }
  const record = overrides
  if (record.action === "update-metadata") {
    return {
      ...base,
      action: "update-metadata",
      ...(Object.hasOwn(record, "moderated")
        ? { moderated: record.moderated as boolean }
        : {}),
      ...(Object.hasOwn(record, "name") ? { name: record.name as string } : {}),
      operationKey: record.operationKey as string | undefined ?? OPERATION_KEY,
      tagId: record.tagId as string,
      ...(Object.hasOwn(record, "unicodeEmoji")
        ? { unicodeEmoji: record.unicodeEmoji as string | null }
        : {}),
    }
  }
  if (record.action === "delete") {
    return {
      ...base,
      action: "delete",
      operationKey: record.operationKey as string | undefined ?? OPERATION_KEY,
      tagId: record.tagId as string,
    }
  }
  return {
    ...base,
    action: "create",
    ...(record.moderated === undefined ? {} : { moderated: record.moderated as boolean }),
    name: record.name as string | undefined ?? "Resolved",
    operationKey: record.operationKey as string | undefined ?? OPERATION_KEY,
    unicodeEmoji: Object.hasOwn(record, "unicodeEmoji")
      ? record.unicodeEmoji as string | null
      : "✅",
  }
}

test("forum-tag normalization preserves omitted versus cleared emoji state", () => {
  const omitted = normalizeForumTagChangeRequest(request({
    action: "update-metadata",
    name: "Escalated",
    tagId: STAFF_TAG_ID,
  }))
  const cleared = normalizeForumTagChangeRequest(request({
    action: "update-metadata",
    tagId: STAFF_TAG_ID,
    unicodeEmoji: null,
  }))

  assert.equal(Object.hasOwn(omitted, "unicodeEmoji"), false)
  assert.equal(Object.hasOwn(cleared, "unicodeEmoji"), true)
  assert.equal(cleared.action, "update-metadata")
  if (cleared.action !== "update-metadata") throw new Error("Unexpected action")
  assert.equal(cleared.unicodeEmoji, null)
  assert.throws(
    () => normalizeForumTagChangeRequest(request({
      action: "update-metadata",
      tagId: STAFF_TAG_ID,
    })),
    /metadata update request is invalid/,
  )
  assert.throws(
    () => normalizeForumTagChangeRequest({
      ...request(),
      customEmojiId: CUSTOM_EMOJI_ID,
    } as never),
    /creation request is invalid/,
  )
  assert.throws(
    () => normalizeForumTagChangeRequest(request({ unicodeEmoji: "plain-text" })),
    /one NFC emoji/,
  )
})

test("forum-tag audit requires only VIEW_CHANNEL and returns a transient strict projection", async () => {
  const target = fixture({ permissions: DISCORD_PERMISSIONS.VIEW_CHANNEL })

  const result = await target.service.audit(APPLICATION_ID, BOT_ID, FORUM_ID)

  assert.equal(result.status, "ok")
  assert.equal(result.access.manageChannels, false)
  assert.equal(result.access.requiredPermissions.join(","), "VIEW_CHANNEL")
  assert.equal(result.inventory.returned, 2)
  assert.equal(result.tags[1]?.emoji.kind, "custom")
  assert.equal(result.privacy.persistence, "content-free-activity-only")
  assert.equal(target.activities.length, 0)
  assert.equal(target.operationStore.receipts.size, 0)
})

test("forum-tag scope rejects an exact channel before reading Discord forum state", async () => {
  const target = fixture({ state: { preflightError: new Error("outside scope") } })

  await assert.rejects(
    () => target.service.audit(APPLICATION_ID, BOT_ID, FORUM_ID),
    /outside scope/,
  )
  await assert.rejects(
    () => target.service.plan(APPLICATION_ID, BOT_ID, request()),
    /outside scope/,
  )
  assert.equal(target.forumReads, 0)
})

test("forum-tag plans preserve ordered tags and custom emoji IDs", async () => {
  const target = fixture()

  const plan = await target.service.plan(
    APPLICATION_ID,
    BOT_ID,
    request(),
  )

  assert.equal(plan.status, "planned")
  assert.equal(plan.mutation, "create")
  assert.equal(plan.desiredTags.length, 3)
  assert.equal(plan.desiredTags[0]?.id, SUPPORT_TAG_ID)
  assert.deepEqual(plan.desiredTags[1]?.emoji, {
    emojiId: CUSTOM_EMOJI_ID,
    kind: "custom",
  })
  assert.equal(plan.desiredTags[2]?.id, null)
  assert.deepEqual(plan.desiredTags[2]?.emoji, {
    kind: "unicode",
    unicodeEmoji: "✅",
  })
  assert.equal(plan.access.manageChannels, true)
  assert.equal(plan.digest.startsWith("hmac-sha256:"), true)
  assert.equal(target.activities.length, 0)
})

test("forum-tag creation is record-free when one exact semantic match exists", async () => {
  const target = fixture()
  const exactRequest = request({
    name: "Support",
    unicodeEmoji: "📌",
  })
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, exactRequest)
  const result = await target.service.execute(
    APPLICATION_ID,
    BOT_ID,
    exactRequest,
    plan.digest,
  )

  assert.equal(plan.status, "already-current")
  assert.equal(result.status, "already-current")
  assert.equal(result.tagId, SUPPORT_TAG_ID)
  assert.equal(target.patches.length, 0)
  assert.equal(target.activities.length, 0)
  assert.equal(target.operationStore.receipts.size, 0)
})

test("forum-tag creation rejects ambiguous semantic duplicates", async () => {
  const duplicateId = "600000000000000004"
  const target = fixture({
    state: {
      forum: forum({
        tags: [
          ...forum().tags,
          { ...forum().tags[0]!, id: duplicateId },
        ],
      }),
    },
  })

  await assert.rejects(
    () => target.service.plan(
      APPLICATION_ID,
      BOT_ID,
      request({ name: "Support", unicodeEmoji: "📌" }),
    ),
    /multiple exact matches/,
  )
})

test("forum-tag update preserves an existing custom emoji when omitted", async () => {
  const target = fixture()
  const update = request({
    action: "update-metadata",
    name: "Team",
    tagId: STAFF_TAG_ID,
  })
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, update)
  const result = await target.service.execute(
    APPLICATION_ID,
    BOT_ID,
    update,
    plan.digest,
  )

  assert.equal(result.status, "completed")
  assert.equal(result.tagId, STAFF_TAG_ID)
  assert.equal(target.patches.length, 1)
  assert.deepEqual(target.patches[0]?.tags[1], {
    emojiId: CUSTOM_EMOJI_ID,
    emojiName: null,
    id: STAFF_TAG_ID,
    moderated: true,
    name: "Team",
  })
})

test("forum-tag deletion exposes unknown usage impact and verifies the full inventory", async () => {
  const target = fixture({ state: { forum: forum({ flags: 0 }) } })
  const deletion = request({
    action: "delete",
    tagId: SUPPORT_TAG_ID,
  })
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, deletion)
  const result = await target.service.execute(
    APPLICATION_ID,
    BOT_ID,
    deletion,
    plan.digest,
  )

  assert.equal(plan.impact.tagUsage, "unknown-unavailable")
  assert.equal(plan.impact.activeThreadsEnumerated, false)
  assert.deepEqual(plan.desiredTags.map(({ id }) => id), [STAFF_TAG_ID])
  assert.equal(result.observed.tags.length, 1)
  assert.equal(result.readbackMatched, true)
})

test("future forum-tag fields block writes but remain count-only in audit", async () => {
  const target = fixture({
    state: {
      forum: forum({
        tags: forum().tags.map((tag, index) => ({
          ...tag,
          unknownFieldCount: index === 0 ? 1 : 0,
        })),
      }),
    },
  })
  const audit = await target.service.audit(APPLICATION_ID, BOT_ID, FORUM_ID)

  assert.equal(audit.inventory.unknownTagFields, 1)
  await assert.rejects(
    () => target.service.plan(APPLICATION_ID, BOT_ID, request()),
    /future tag fields/,
  )
})

test("unknown permission-overwrite fields block forum-tag permission claims", async () => {
  const target = fixture({
    state: {
      forum: forum({ permissionOverwriteUnknownFieldCount: 1 }),
    },
  })

  await assert.rejects(
    () => target.service.audit(APPLICATION_ID, BOT_ID, FORUM_ID),
    /permission-overwrite evidence contains unknown fields/,
  )
  await assert.rejects(
    () => target.service.plan(APPLICATION_ID, BOT_ID, request()),
    /permission-overwrite evidence contains unknown fields/,
  )
})

test("forum-tag execution reserves, audits, mutates once, and records no tag text", async () => {
  const target = fixture()
  const change = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
  const result = await target.service.execute(
    APPLICATION_ID,
    BOT_ID,
    change,
    plan.digest,
  )

  assert.equal(result.status, "completed")
  assert.equal(result.tagId, CREATED_TAG_ID)
  assert.deepEqual(target.events, [
    "operation:reserve",
    "activity:pending",
    "discord:patch",
    "operation:completed",
    "activity:completed",
  ])
  assert.deepEqual(target.activities.map(({ status }) => status), ["pending", "completed"])
  assert.equal(target.operationStore.lastReceipt?.resourceId, CREATED_TAG_ID)
  const durable = JSON.stringify({
    activities: target.activities,
    receipt: target.operationStore.lastReceipt,
  })
  assert.doesNotMatch(durable, /Resolved|✅|Reviewed forum-tag change|forum-tag-operation-0001/)
})

test("forum-tag execution rejects stale plans before reservation or mutation", async () => {
  const target = fixture()
  const change = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
  target.state.forum.tags[0]!.moderated = true

  await assert.rejects(
    () => target.service.execute(
      APPLICATION_ID,
      BOT_ID,
      change,
      plan.digest,
    ),
    ForumTagPlanChangedError,
  )
  assert.equal(target.patches.length, 0)
  assert.equal(target.operationStore.receipts.size, 0)
})

test("known Discord rejections fail safely without quarantining the forum", async () => {
  const target = fixture({
    state: {
      mutationError: new DiscordApiError({
        message: "Discord API PATCH /channels/{channel.id} returned 400: rejected",
        method: "PATCH",
        route: "/channels/{channel.id}",
        status: 400,
      }),
    },
  })
  const change = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)

  await assert.rejects(
    () => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest),
    (error: unknown) => {
      assert(error instanceof ForumTagExecutionError)
      assert.equal((error.result as { status: string }).status, "failed")
      return true
    },
  )
  assert.deepEqual(target.activities.map(({ status }) => status), ["pending", "failed"])
  assert.equal(target.operationStore.lastReceipt?.status, "failed")
})

test("ambiguous forum-tag outcomes quarantine later same-channel execution", async () => {
  const target = fixture({
    state: { responseDrift: true },
  })
  const change = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)

  await assert.rejects(
    () => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest),
    (error: unknown) => {
      assert(error instanceof ForumTagExecutionError)
      assert.equal((error.result as { status: string }).status, "uncertain")
      return true
    },
  )
  const later = request({
    operationKey: "forum-tag-operation-0002",
    name: "Later",
  })
  const laterPlan = await target.service.plan(APPLICATION_ID, BOT_ID, later)
  await assert.rejects(
    () => target.service.execute(
      APPLICATION_ID,
      BOT_ID,
      later,
      laterPlan.digest,
    ),
    (error: unknown) => {
      assert(error instanceof ForumTagExecutionError)
      assert.equal(
        (error.result as { status: string }).status,
        "blocked-prior-uncertain",
      )
      return true
    },
  )
  assert.equal(target.patches.length, 1)
})

test("pending activity failure blocks the forum-tag mutation after reservation", async () => {
  const target = fixture({ state: { activityFailureAt: 1 } })
  const change = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)

  await assert.rejects(
    () => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest),
    (error: unknown) => {
      assert(error instanceof ForumTagExecutionError)
      assert.equal((error.result as { status: string }).status, "blocked-audit-failed")
      return true
    },
  )
  assert.equal(target.patches.length, 0)
  assert.equal(target.operationStore.lastReceipt?.status, "failed")
})

test("completion recording failures are reported and quarantine the forum", async () => {
  const target = fixture()
  target.operationStore.finishFailureAt = 1
  const change = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)

  await assert.rejects(
    () => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest),
    (error: unknown) => {
      assert(error instanceof ForumTagExecutionError)
      assert.equal(
        (error.result as { status: string }).status,
        "completed-record-failed",
      )
      return true
    },
  )
  assert.deepEqual(target.activities.map(({ status }) => status), ["pending", "completed"])
})

test("forum-tag planning requires MANAGE_CHANNELS", async () => {
  const target = fixture({ permissions: DISCORD_PERMISSIONS.VIEW_CHANNEL })

  await assert.rejects(
    () => target.service.plan(APPLICATION_ID, BOT_ID, request()),
    ForumTagEvidenceError,
  )
  assert.equal(target.patches.length, 0)
})


function customEmojiRequest(action: "create" | "update-metadata" = "create"): ForumTagChangeRequest {
  return {
    action,
    auditReason: AUDIT_REASON,
    channelId: FORUM_ID,
    customEmojiId: CUSTOM_EMOJI_ID,
    guildId: GUILD_ID,
    name: "Custom selected",
    operationKey: OPERATION_KEY,
    ...(action === "update-metadata" ? { tagId: SUPPORT_TAG_ID } : {}),
  } as ForumTagChangeRequest
}

test("forum-tag custom emoji requests accept exact IDs and reject Unicode presence conflicts", () => {
  for (const action of ["create", "update-metadata"] as const) {
    const normalized = normalizeForumTagChangeRequest(customEmojiRequest(action))
    assert.equal(normalized.action, action)
    assert.ok("customEmojiId" in normalized)
    assert.equal(normalized.customEmojiId, CUSTOM_EMOJI_ID)
    if (normalized.action === "update-metadata") assert.ok(normalized.requestedFields.includes("customEmojiId"))
    for (const customEmojiId of [null, undefined, "", "not-an-id", "0"]) {
      assert.throws(() => normalizeForumTagChangeRequest({ ...customEmojiRequest(action), customEmojiId } as never), /emoji|request is invalid/u)
    }
    for (const unicodeEmoji of [null, "✅", undefined]) {
      assert.throws(() => normalizeForumTagChangeRequest({ ...customEmojiRequest(action), unicodeEmoji } as never), /emoji|request is invalid/u)
    }
  }
})

test("forum-tag custom emoji create and update use exact eligible IDs with full ordered tag readback", async () => {
  for (const action of ["create", "update-metadata"] as const) {
    const target = fixture({ state: { emojis: [{ id: CUSTOM_EMOJI_ID, available: true, managed: false, roleIds: [action === "create" ? BOT_ROLE_ID : GUILD_ID] }] } })
    const change = customEmojiRequest(action)
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
    assert.equal(plan.localLimits.customEmojiIntroduction, true)
    assert.equal(plan.customEmojiEvidence?.selectedId, CUSTOM_EMOJI_ID)
    const index = action === "create" ? 2 : 0
    assert.deepEqual(plan.desiredTags[index]?.emoji, { emojiId: CUSTOM_EMOJI_ID, kind: "custom" })
    const result = await target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.readbackMatched, true)
    assert.equal(result.responseMatched, true)
    assert.equal(target.patches.length, 1)
    assert.equal(target.patches[0]?.tags[index]?.emojiId, CUSTOM_EMOJI_ID)
    assert.equal(target.patches[0]?.tags[index]?.emojiName, null)
    assert.deepEqual(result.observed.tags[index]?.emoji, { emojiId: CUSTOM_EMOJI_ID, kind: "custom" })
    assert.deepEqual(result.observed.tags.map(({ id }) => id), action === "create" ? [SUPPORT_TAG_ID, STAFF_TAG_ID, CREATED_TAG_ID] : [SUPPORT_TAG_ID, STAFF_TAG_ID])
    assert.doesNotMatch(JSON.stringify([target.activities, target.operationStore.lastReceipt]), /Custom selected|CUSTOM|customEmoji|roleIds|Reviewed forum-tag|forum-tag-operation|inventoryDigest/u)
  }
})

test("forum-tag custom emoji selection rejects foreign, unavailable, restricted, and incomplete eligibility", async () => {
  const invalidInventories: unknown[] = [
    null,
    {},
    [null],
    [],
    [{ id: CUSTOM_EMOJI_ID, available: false, managed: false, roleIds: [] }],
    [{ id: CUSTOM_EMOJI_ID, available: true, roleIds: [] }],
    [{ id: CUSTOM_EMOJI_ID, available: true, managed: null, roleIds: [] }],
    [{ id: CUSTOM_EMOJI_ID, available: true, managed: "true", roleIds: [] }],
    [{ id: CUSTOM_EMOJI_ID, available: false, managed: true, roleIds: [] }],
    [{ id: CUSTOM_EMOJI_ID, available: true, managed: true, roleIds: [RESTRICTED_ROLE_ID] }],
    [{ id: CUSTOM_EMOJI_ID, available: true, managed: true, roleIds: [OWNER_ID] }],
    [{ id: CUSTOM_EMOJI_ID, available: true, managed: false, roleIds: [RESTRICTED_ROLE_ID] }],
    [{ id: CUSTOM_EMOJI_ID, available: true, managed: false, roleIds: [OWNER_ID] }],
    [{ id: CUSTOM_EMOJI_ID, managed: false, roleIds: [] }],
    [{ id: CUSTOM_EMOJI_ID, available: true, managed: false, roleIds: [BOT_ROLE_ID, BOT_ROLE_ID] }],
    [{ id: CUSTOM_EMOJI_ID, available: true, managed: false, roleIds: ["invalid"] }],
    [{ id: CUSTOM_EMOJI_ID, available: true, managed: false, roleIds: [] }, { id: CUSTOM_EMOJI_ID, available: true, managed: false, roleIds: [] }],
    Array.from({ length: 1_001 }, (_, index) => ({ id: String(BigInt(CUSTOM_EMOJI_ID) + BigInt(index)), available: true, managed: false, roleIds: [] })),
  ]
  for (const emojis of invalidInventories) {
    const target = fixture({ state: { emojis: emojis as DiscordGuildEmojiEligibility[] } })
    await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, customEmojiRequest()), /emoji|eligibility/u)
    assert.equal(target.patches.length, 0)
    assert.equal(target.operationStore.receipts.size, 0)
  }
})

test("forum-tag custom emoji eligibility freshness binds the complete minimized inventory", async () => {
  const otherId = "700000000000000002"
  const target = fixture({ state: { emojis: [
    { id: CUSTOM_EMOJI_ID, available: true, managed: false, roleIds: [BOT_ROLE_ID, GUILD_ID] },
    { id: otherId, available: true, managed: false, roleIds: [] },
  ] } })
  const change = customEmojiRequest()
  const first = await target.service.plan(APPLICATION_ID, BOT_ID, change)
  target.state.emojis.reverse()
  target.state.emojis.find(({ id }) => id === CUSTOM_EMOJI_ID)!.roleIds.reverse()
  const reordered = await target.service.plan(APPLICATION_ID, BOT_ID, change)
  assert.equal(reordered.digest, first.digest)
  target.state.emojis.find(({ id }) => id === otherId)!.available = false
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, first.digest), ForumTagPlanChangedError)
  assert.equal(target.patches.length, 0)
  assert.equal(target.operationStore.receipts.size, 0)
})

test("forum-tag custom emoji eligibility changes invalidate reviewed dispatch", async () => {
  for (const field of ["available", "managed", "roles"] as const) {
    const target = fixture()
    const change = customEmojiRequest()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
    if (field === "available") target.state.emojis[0]!.available = false
    if (field === "managed") target.state.emojis[0]!.managed = true
    if (field === "roles") target.state.emojis[0]!.roleIds = [RESTRICTED_ROLE_ID]
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest))
    assert.equal(target.patches.length, 0)
    assert.equal(target.operationStore.receipts.size, 0)
  }
})

test("forum-tag Unicode clearing avoids custom eligibility reads and custom outcomes reject drift", async () => {
  const clearing = fixture()
  const clear = request({ action: "update-metadata", tagId: STAFF_TAG_ID, unicodeEmoji: null })
  const plan = await clearing.service.plan(APPLICATION_ID, BOT_ID, clear)
  const result = await clearing.service.execute(APPLICATION_ID, BOT_ID, clear, plan.digest)
  assert.deepEqual(result.observed.tags[1]?.emoji, { kind: "none" })
  assert.equal(clearing.events.includes("discord:emoji-eligibility"), false)
  for (const drift of ["responseDrift", "readbackDrift"] as const) {
    const target = fixture({ state: { [drift]: true } })
    const change = customEmojiRequest()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest),
      (error: unknown) => error instanceof ForumTagExecutionError && (error.result as { status: string }).status === "uncertain")
    assert.equal(target.patches.length, 1)
  }
})


test("forum-tag custom emoji semantic no-op remains record-free after eligibility proof", async () => {
  const target = fixture()
  const change: ForumTagChangeRequest = {
    ...customEmojiRequest(), action: "create", name: "Staff", moderated: true,
  }
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
  const result = await target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest)
  assert.equal(plan.status, "already-current")
  assert.equal(result.status, "already-current")
  assert.equal(result.tagId, STAFF_TAG_ID)
  assert.ok(target.events.includes("discord:emoji-eligibility"))
  assert.equal(target.patches.length, 0)
  assert.equal(target.activities.length, 0)
  assert.equal(target.operationStore.receipts.size, 0)
})


function reorderRequest(orderedTagIds: readonly string[] = [STAFF_TAG_ID, SUPPORT_TAG_ID]): ForumTagChangeRequest {
  return {
    action: "reorder",
    auditReason: AUDIT_REASON,
    channelId: FORUM_ID,
    guildId: GUILD_ID,
    operationKey: OPERATION_KEY,
    orderedTagIds,
  }
}

test("forum-tag reorder normalization accepts only bounded dense unique exact tag ID orders", () => {
  const ids = [STAFF_TAG_ID, SUPPORT_TAG_ID]
  const normalized = normalizeForumTagChangeRequest(reorderRequest(ids))
  assert.equal(normalized.action, "reorder")
  if (normalized.action !== "reorder") throw new Error("Unexpected action")
  assert.deepEqual(normalized.orderedTagIds, [STAFF_TAG_ID, SUPPORT_TAG_ID])
  ids.reverse()
  assert.deepEqual(normalized.orderedTagIds, [STAFF_TAG_ID, SUPPORT_TAG_ID])
  assert.deepEqual((normalizeForumTagChangeRequest(reorderRequest([])) as { orderedTagIds: string[] }).orderedTagIds, [])
  for (const orderedTagIds of [null, "all", [STAFF_TAG_ID, STAFF_TAG_ID], ["0"], ["bad"], new Array(1), Array.from({ length: 21 }, (_, index) => String(BigInt(SUPPORT_TAG_ID) + BigInt(index)))]) {
    assert.throws(() => normalizeForumTagChangeRequest({ ...reorderRequest(), orderedTagIds } as never), /reorder|ordering/u)
  }
  for (const extra of [{ name: "changed" }, { tagId: SUPPORT_TAG_ID }, { customEmojiId: CUSTOM_EMOJI_ID }, { tags: [] }]) {
    assert.throws(() => normalizeForumTagChangeRequest({ ...reorderRequest(), ...extra } as never), /reorder|ordering/u)
  }
})

test("forum-tag reorder moves only array positions and verifies exact complete ordered metadata", async () => {
  const target = fixture()
  const prior = structuredClone(target.state.forum)
  const change = reorderRequest()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
  assert.equal(plan.mutation, "reorder")
  assert.equal(plan.target, null)
  assert.equal(plan.localLimits.reorder, true)
  assert.match(plan.risks.join(" "), /order/u)
  assert.deepEqual(plan.currentTags.map(({ id }) => id), [SUPPORT_TAG_ID, STAFF_TAG_ID])
  assert.deepEqual(plan.desiredTags.map(({ id }) => id), [STAFF_TAG_ID, SUPPORT_TAG_ID])
  const result = await target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.tagId, null)
  assert.equal(result.responseMatched, true)
  assert.equal(result.readbackMatched, true)
  assert.equal(target.patches.length, 1)
  assert.deepEqual(target.state.forum, { ...prior, tags: [prior.tags[1], prior.tags[0]] })
  assert.deepEqual(target.patches[0]?.tags, [
    { id: STAFF_TAG_ID, emojiId: CUSTOM_EMOJI_ID, emojiName: null, moderated: true, name: "Staff" },
    { id: SUPPORT_TAG_ID, emojiId: null, emojiName: "📌", moderated: false, name: "Support" },
  ])
  assert.equal(target.activities.every((entry) => entry.kind === "forum-tag-change" && entry.action === "reorder" && entry.tagId === null), true)
  assert.equal(target.operationStore.history.every(({ resourceId }) => resourceId === FORUM_ID), true)
  assert.equal(target.events.includes("discord:emoji-eligibility"), false)
  assert.doesNotMatch(JSON.stringify([target.activities, target.operationStore.history]), /Staff|Support|📌|Reviewed forum-tag|orderedTagIds|forum-tag-operation/u)
  await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, change), ForumTagOperationConflictError)
})

test("forum-tag unchanged and empty complete orders are record-free no-ops", async () => {
  for (const empty of [false, true]) {
    const target = fixture({ state: { forum: forum({ ...(empty ? { tags: [] } : {}) }) } })
    const change = reorderRequest(empty ? [] : [SUPPORT_TAG_ID, STAFF_TAG_ID])
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
    const result = await target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest)
    assert.equal(plan.status, "already-current")
    assert.equal(plan.target, null)
    assert.equal(result.status, "already-current")
    assert.equal(result.tagId, null)
    assert.equal(target.activities.length, 0)
    assert.equal(target.patches.length, 0)
    assert.equal(target.operationStore.history.length, 0)
  }
})

test("forum-tag reorder requires a complete fresh permutation of exactly the observed tag IDs", async () => {
  for (const ids of [[], [SUPPORT_TAG_ID], [SUPPORT_TAG_ID, CREATED_TAG_ID], [SUPPORT_TAG_ID, STAFF_TAG_ID, CREATED_TAG_ID]]) {
    const target = fixture()
    await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, reorderRequest(ids)), /complete|permutation/u)
    assert.equal(target.patches.length, 0)
  }
  for (const changed of ["new-tag", "removed-tag", "metadata", "current-order"] as const) {
    const target = fixture()
    const change = reorderRequest()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
    if (changed === "new-tag") target.state.forum.tags.push({ ...target.state.forum.tags[0]!, id: CREATED_TAG_ID })
    if (changed === "removed-tag") target.state.forum.tags.pop()
    if (changed === "metadata") target.state.forum.tags[0]!.name = "changed-before-reorder"
    if (changed === "current-order") target.state.forum.tags.reverse()
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest), ForumTagPlanChangedError)
    assert.equal(target.patches.length, 0)
    assert.equal(target.operationStore.history.length, 0)
  }
})

test("forum-tag reorder preserves strict unknown-field, dense inventory, stable forum and permission gates", async () => {
  for (const invalid of ["unknown", "unknown-no-op", "sparse", "unsupported-type", "permissions"] as const) {
    const target = fixture({ ...(invalid === "permissions" ? { permissions: DISCORD_PERMISSIONS.VIEW_CHANNEL } : {}) })
    if (invalid === "unknown" || invalid === "unknown-no-op") target.state.forum.tags[0]!.unknownFieldCount = 1
    if (invalid === "sparse") target.state.forum.tags = new Array(2)
    if (invalid === "unsupported-type") target.state.forum.type = 14
    await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, reorderRequest(invalid === "unknown-no-op" ? [SUPPORT_TAG_ID, STAFF_TAG_ID] : undefined)), ForumTagEvidenceError)
    assert.equal(target.patches.length, 0)
  }
})

test("forum-tag reorder rejects order drift in either response or independent complete readback", async () => {
  for (const drift of ["responseOrderDrift", "readbackOrderDrift"] as const) {
    const target = fixture({ state: { [drift]: true } })
    const change = reorderRequest()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest),
      (error: unknown) => error instanceof ForumTagExecutionError && (error.result as { status: string }).status === "uncertain")
    assert.equal(target.patches.length, 1)
    assert.equal(target.operationStore.lastReceipt?.resourceId, FORUM_ID)
    assert.equal(target.operationStore.history.every(({ resourceId }) => resourceId === FORUM_ID), true)
    assert.equal(target.activities.every((entry) => entry.kind === "forum-tag-change" && entry.tagId === null), true)
  }
})

test("forum-tag reorder retains channel identity through pending audit and failed or uncertain mutation outcomes", async () => {
  for (const state of [
    { activityFailureAt: 1 },
    { mutationError: new DiscordApiError({ message: "Discord request failed", method: "PATCH", route: "/channels/{channel.id}", status: 403 }) },
    { mutationError: new Error("network lost") },
  ]) {
    const target = fixture({ state })
    const change = reorderRequest()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest), ForumTagExecutionError)
    assert.equal(target.patches.length, "activityFailureAt" in state ? 0 : 1)
    assert.equal(target.operationStore.history.every(({ resourceId }) => resourceId === FORUM_ID), true)
    assert.equal(target.activities.every((entry) => entry.kind === "forum-tag-change" && entry.tagId === null), true)
  }
})


test("forum-tag reorder repeats exact review after pending activity and refuses intervening inventory or authority drift", async () => {
  for (const changed of ["name", "order", "permission"] as const) {
    const target = fixture()
    const change = reorderRequest()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
    target.state.pendingEffect = () => {
      if (changed === "name") target.state.forum.tags[0]!.name = "Changed after audit"
      if (changed === "order") target.state.forum.tags.reverse()
      if (changed === "permission") target.state.roles.find(({ id }) => id === BOT_ROLE_ID)!.permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL.toString()
    }
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest), (error: unknown) => {
      assert.ok(error instanceof ForumTagExecutionError)
      assert.equal((error.result as { status: string }).status, "failed")
      return true
    })
    assert.equal(target.patches.length, 0)
    assert.equal(target.operationStore.lastReceipt?.status, "failed")
    assert.equal(target.operationStore.lastReceipt?.resourceId, FORUM_ID)
    await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, change), ForumTagOperationConflictError)
    assert.equal(target.activities.every((entry) => entry.kind === "forum-tag-change" && entry.tagId === null), true)
  }
})

test("forum-tag reorder final review accepts only its exact matching pending operation identity", async () => {
  const wrongIdentity: Array<Partial<OperationReceipt>> = [
    { activityId: "different-activity" },
    { guildId: OWNER_ID },
    { kind: "thread-governance-change" },
    { operationKeyHash: "sha256:" + "0".repeat(64) },
    { planDigest: "hmac-sha256:" + "0".repeat(64) },
    { resourceId: STAFF_TAG_ID },
    { resourceId: null },
    { status: "completed" },
    { error: "UnrelatedError" },
    { verification: "match" },
  ]
  for (const tampering of [...wrongIdentity, null]) {
    const target = fixture()
    const change = reorderRequest()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
    target.state.pendingEffect = () => {
      const pending = target.operationStore.lastReceipt
      assert.ok(pending)
      if (tampering === null) target.operationStore.receipts.clear()
      else Object.assign(pending, tampering)
    }
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest), (error: unknown) => {
      assert.ok(error instanceof ForumTagExecutionError)
      assert.equal((error.result as { status: string }).status, "failed")
      return true
    })
    assert.equal(target.patches.length, 0)
  }
})


function mediaChange(action: "create" | "update-metadata" | "delete" | "reorder"): ForumTagChangeRequest {
  if (action === "create") return request()
  if (action === "update-metadata") return request({ action, tagId: STAFF_TAG_ID, name: "Team" })
  if (action === "delete") return request({ action, tagId: SUPPORT_TAG_ID })
  return reorderRequest()
}

test("forum-tag audit and every exact typed action retain observed media channel identity", async () => {
  for (const action of ["create", "update-metadata", "delete", "reorder"] as const) {
    const target = fixture({ state: { forum: forum({ type: 16, flags: 0 }) } })
    const audit = await target.service.audit(APPLICATION_ID, BOT_ID, FORUM_ID)
    assert.equal(audit.channel.type, 16)
    const change = mediaChange(action)
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
    assert.equal(plan.channel.type, 16)
    assert.equal(plan.localLimits.mediaChannels, true)
    const result = await target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.observed.channel.type, 16)
    assert.equal(target.patches.length, 1)
    assert.doesNotMatch(JSON.stringify([target.activities, target.operationStore.history]), /Support|Staff|Team|Resolved|Reviewed forum-tag/u)
  }
})

test("media tags keep exact custom emoji eligibility and complete-order safety", async () => {
  const target = fixture({ state: { forum: forum({ type: 16 }) } })
  const change = customEmojiRequest()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
  const result = await target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest)
  assert.deepEqual(result.observed.tags.at(-1)?.emoji, { emojiId: CUSTOM_EMOJI_ID, kind: "custom" })
  assert.equal(result.observed.channel.type, 16)
  const partial = fixture({ state: { forum: forum({ type: 16 }) } })
  await assert.rejects(() => partial.service.plan(APPLICATION_ID, BOT_ID, reorderRequest([SUPPORT_TAG_ID])), /complete permutation/u)
  const denied = fixture({ permissions: DISCORD_PERMISSIONS.VIEW_CHANNEL, state: { forum: forum({ type: 16 }) } })
  await assert.rejects(() => denied.service.plan(APPLICATION_ID, BOT_ID, reorderRequest()), ForumTagEvidenceError)
  const unknown = fixture({ state: { forum: forum({ type: 16, tags: [{ ...forum().tags[0]!, unknownFieldCount: 1 }] }) } })
  await assert.rejects(() => unknown.service.plan(APPLICATION_ID, BOT_ID, request()), /future tag fields/u)
})

test("forum and media writes reject observed type changes in either response or independent GET", async () => {
  for (const type of [15, 16]) {
    for (const response of [true, false]) {
      const target = fixture({ state: { forum: forum({ type, flags: 0 }),
        ...(response ? { responseTypeOverride: type === 15 ? 16 : 15 } : { readbackTypeOverride: type === 15 ? 16 : 15 }) } })
      const change = request()
      const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
      await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest),
        (error: unknown) => error instanceof ForumTagExecutionError && (error.result as { status: string }).status === "uncertain")
      assert.equal(target.patches.length, 1)
    }
  }
})

test("all forum/media tag actions repeat exact own-pending review before dispatch", async () => {
  for (const type of [15, 16]) {
    for (const action of ["create", "update-metadata", "delete", "reorder"] as const) {
      for (const changed of ["metadata", "order", "permission", "type", "flags"] as const) {
        const target = fixture({ state: { forum: forum({ type, flags: 0 }) } })
        const change = mediaChange(action)
        const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
        target.state.pendingEffect = () => {
          if (changed === "metadata") target.state.forum.tags[0]!.name = "Changed after audit"
          if (changed === "order") target.state.forum.tags.reverse()
          if (changed === "permission") target.state.roles.find(({ id }) => id === BOT_ROLE_ID)!.permissions = "0"
          if (changed === "type") target.state.forum.type = type === 15 ? 16 : 15
          if (changed === "flags") target.state.forum.flags = 16
        }
        await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest),
          (error: unknown) => error instanceof ForumTagExecutionError && (error.result as { status: string }).status === "failed")
        assert.equal(target.patches.length, 0)
        assert.equal(target.operationStore.lastReceipt?.status, "failed")
      }
    }
  }
})

test("forum/media local REQUIRE_TAG policy preserves the last unmoderated tag across delete and moderation", async () => {
  for (const type of [15, 16]) {
    for (const action of ["delete", "update-metadata"] as const) {
      const target = fixture({ state: { forum: forum({ type }) } })
      const change = request({ action, tagId: SUPPORT_TAG_ID, ...(action === "update-metadata" ? { moderated: true } : {}) })
      await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, change), /local|Local/u)
      assert.equal(target.patches.length, 0)
      const unrestricted = fixture({ state: { forum: forum({ type, flags: 0 }) } })
      const allowed = await unrestricted.service.plan(APPLICATION_ID, BOT_ID, change)
      assert.equal(allowed.writeRequired, true)
    }
  }
})

test("existing all-moderated required-tag inventories remain reorderable and repairable", async () => {
  for (const type of [15, 16]) {
    const target = fixture({ state: { forum: forum({ type, tags: forum().tags.map((tag) => ({ ...tag, moderated: true })) }) } })
    const reorder = reorderRequest()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, reorder)
    assert.equal((await target.service.execute(APPLICATION_ID, BOT_ID, reorder, plan.digest)).status, "completed")
    const repair = request({ action: "update-metadata", tagId: SUPPORT_TAG_ID, moderated: false, operationKey: OPERATION_KEY + "-repair" })
    const repairPlan = await target.service.plan(APPLICATION_ID, BOT_ID, repair)
    const repaired = await target.service.execute(APPLICATION_ID, BOT_ID, repair, repairPlan.digest)
    assert.equal(repaired.observed.tags.find(({ id }) => id === SUPPORT_TAG_ID)?.moderated, false)
  }
})


test("media read-only audit and unchanged tag actions keep their existing no-record boundaries", async () => {
  const readonly = fixture({ permissions: DISCORD_PERMISSIONS.VIEW_CHANNEL, state: { forum: forum({ type: 16 }) } })
  assert.equal((await readonly.service.audit(APPLICATION_ID, BOT_ID, FORUM_ID)).channel.type, 16)
  assert.equal(readonly.activities.length, 0)
  const target = fixture({ state: { forum: forum({ type: 16 }) } })
  const change = request({ name: "Support", unicodeEmoji: "📌" })
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
  assert.equal((await target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest)).status, "already-current")
  assert.equal(target.activities.length, 0)
  assert.equal(target.operationStore.history.length, 0)
  assert.equal(target.patches.length, 0)
})

test("create, update, and delete final checks reject foreign pending receipt identity", async () => {
  for (const action of ["create", "update-metadata", "delete"] as const) {
    for (const changed of ["activity", "digest", "resource", "target"] as const) {
      const target = fixture({ state: { forum: forum({ type: 16, flags: 0 }) } })
      const change = mediaChange(action)
      const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
      target.state.pendingEffect = () => {
        const pending = target.operationStore.lastReceipt
        assert.ok(pending)
        if (changed === "activity") pending.activityId = "foreign-activity"
        if (changed === "digest") pending.planDigest = "hmac-sha256:" + "0".repeat(64)
        if (changed === "resource") pending.resourceId = STAFF_TAG_ID
        if (changed === "target") target.state.forum.tags = target.state.forum.tags.map((tag) => ({ ...tag, id: tag.id === STAFF_TAG_ID ? CREATED_TAG_ID : tag.id }))
      }
      await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest),
        (error: unknown) => error instanceof ForumTagExecutionError && (error.result as { status: string }).status === "failed")
      assert.equal(target.patches.length, 0)
    }
  }
})

test("media custom emoji eligibility is refreshed after pending activity before dispatch", async () => {
  const target = fixture({ state: { forum: forum({ type: 16 }) } })
  const change = customEmojiRequest()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
  target.state.pendingEffect = () => { target.state.emojis[0]!.available = false }
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest),
    (error: unknown) => error instanceof ForumTagExecutionError && (error.result as { status: string }).status === "failed")
  assert.equal(target.patches.length, 0)
})

test("managed forum/media tag emoji create and update use complete same-guild role eligibility", async () => {
  for (const type of [DISCORD_CHANNEL_TYPES.forum, DISCORD_CHANNEL_TYPES.media]) {
    for (const action of ["create", "update-metadata"] as const) {
      for (const roleIds of [[], [GUILD_ID], [BOT_ROLE_ID]]) {
        const target = fixture({ state: {
          forum: forum({ type }),
          emojis: [{ id: CUSTOM_EMOJI_ID, available: true, managed: true, roleIds }],
        } })
        const input = customEmojiRequest(action)
        const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
        const result = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
        assert.equal(result.status, "completed")
        assert.equal(result.responseMatched, true)
        assert.equal(result.readbackMatched, true)
        assert.equal(target.patches.length, 1)
        const index = action === "create" ? 2 : 0
        assert.deepEqual(result.observed.tags[index]?.emoji, { kind: "custom", emojiId: CUSTOM_EMOJI_ID })
        assert.doesNotMatch(JSON.stringify([target.activities, target.operationStore.lastReceipt]), /Custom selected|roleIds|managed|inventoryDigest|Reviewed forum-tag/u)
      }
    }
  }
})

test("both managed-state transitions stale tag plans before and after pending audit", async () => {
  for (const managed of [false, true]) {
    for (const afterPending of [false, true]) {
      const target = fixture({ state: { emojis: [{ id: CUSTOM_EMOJI_ID, available: true, managed, roleIds: [] }] } })
      const input = customEmojiRequest()
      const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
      if (afterPending) target.state.pendingEffect = () => { target.state.emojis[0]!.managed = !managed }
      else target.state.emojis[0]!.managed = !managed
      await assert.rejects(
        () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
        afterPending
          ? (error: unknown) => error instanceof ForumTagExecutionError && (error.result as { status: string }).status === "failed"
          : ForumTagPlanChangedError,
      )
      assert.equal(target.patches.length, 0)
      if (afterPending) {
        assert.equal(target.operationStore.lastReceipt?.status, "failed")
        await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ForumTagOperationConflictError)
      } else assert.equal(target.operationStore.receipts.size, 0)
    }
  }
})

test("custom tag emoji completeness rejects selected-plus-hole inventories and role restrictions", async () => {
  const selected = { id: CUSTOM_EMOJI_ID, available: true, managed: false, roleIds: [] as string[] }
  const sparseInventory = new Array<DiscordGuildEmojiEligibility>(2)
  sparseInventory[0] = selected
  const sparseRoles = new Array<string>(2)
  sparseRoles[0] = BOT_ROLE_ID
  for (const emojis of [sparseInventory, [{ ...selected, roleIds: sparseRoles }]]) {
    const target = fixture({ state: { emojis } })
    await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, customEmojiRequest()), ForumTagEvidenceError)
    assert.equal(target.patches.length, 0)
    assert.equal(target.operationStore.receipts.size, 0)
  }
})

test("forum-tag outcome records exclude caller-authored error names and malformed API categories", async () => {
  const privateError = new Error("private-mutation-error-text")
  privateError.name = "PrivateUserNameExample"
  const malformedApi = new DiscordApiError({ message: "private-api-error-text", method: "PATCH", route: "/channels/{channel.id}", status: 503 })
  Object.assign(malformedApi, { status: "PrivateStatusExample", code: "PrivateCodeExample" })
  for (const mutationError of [privateError, malformedApi]) {
    const target = fixture({ state: { mutationError } })
    const input = request()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ForumTagExecutionError)
    assert.doesNotMatch(JSON.stringify([target.activities, target.operationStore.lastReceipt]), /PrivateUserNameExample|PrivateStatusExample|PrivateCodeExample|private-mutation-error-text|private-api-error-text/u)
    assert.equal(target.patches.length, 1)
    assert.equal(target.operationStore.lastReceipt?.status, "uncertain")
  }
})
