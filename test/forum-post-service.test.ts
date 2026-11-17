import assert from "node:assert/strict"
import test from "node:test"
import { chmod, link, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { ActivityEntry, ActivityStore } from "../src/activity-log.js"
import {
  DISCORD_CHANNEL_FLAGS,
  DISCORD_CHANNEL_TYPES,
  DISCORD_MESSAGE_FLAGS,
} from "../src/constants.js"
import type {
  CreateForumPostInput,
  DiscordClient,
} from "../src/discord-client.js"
import {
  DiscordApiError,
  ForumPostEvidenceError,
  ForumPostExecutionError,
  ForumPostOperationConflictError,
  ForumPostPlanChangedError,
} from "../src/errors.js"
import {
  ForumPostService,
  normalizeForumPostRequest,
  type ForumPostRequest,
  type ForumPostServiceOptions,
} from "../src/forum-post-service.js"
import { InteractionLimiter } from "../src/interaction-limiter.js"
import type {
  OperationReceipt,
  OperationReservation,
  OperationStore,
} from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ScopePolicy } from "../src/policy.js"
import type {
  DiscordChannel,
  DiscordCreatedForumPost,
  DiscordGuild,
  DiscordGuildMember,
  DiscordMessage,
  DiscordRole,
} from "../src/types.js"

const APPLICATION_ID = "900000000000000001"
const GUILD_ID = "100000000000000001"
const FORUM_ID = "200000000000000001"
const THREAD_ID = "300000000000000001"
const BOT_ID = "400000000000000001"
const OWNER_ID = "500000000000000001"
const BOT_ROLE_ID = "600000000000000001"
const TAG_ID = "700000000000000001"
const MODERATED_TAG_ID = "700000000000000002"
const NOTIFY_USER_ID = "800000000000000001"
const OPERATION_KEY = "forum-post-operation-0001"
const AUDIT_REASON = "Reviewed support forum post"
const CONTENT = `Please review this with <@${NOTIFY_USER_ID}>.`
const NOW = "2026-08-20T02:00:00.000Z"

const BASE_PERMISSIONS = DISCORD_PERMISSIONS.VIEW_CHANNEL
  | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY
  | DISCORD_PERMISSIONS.SEND_MESSAGES

function role(
  id: string,
  permissions: bigint,
  position: number,
): DiscordRole {
  return {
    id,
    managed: false,
    name: id === GUILD_ID ? "@everyone" : "connector",
    permissions: permissions.toString(),
    position,
  }
}

function forum(overrides: Partial<DiscordChannel> = {}): DiscordChannel {
  return {
    available_tags: [
      {
        emoji_id: null,
        emoji_name: "📌",
        id: TAG_ID,
        moderated: false,
        name: "Support",
      },
      {
        emoji_id: null,
        emoji_name: null,
        id: MODERATED_TAG_ID,
        moderated: true,
        name: "Staff",
      },
    ],
    default_auto_archive_duration: 1_440,
    default_thread_rate_limit_per_user: 5,
    flags: 0,
    guild_id: GUILD_ID,
    id: FORUM_ID,
    name: "help-forum",
    parent_id: null,
    permission_overwrites: [],
    rate_limit_per_user: 0,
    type: DISCORD_CHANNEL_TYPES.forum,
    ...overrides,
  }
}

function message(overrides: Partial<DiscordMessage> = {}): DiscordMessage {
  return {
    attachments: [],
    author: {
      bot: true,
      id: BOT_ID,
      username: "connector",
    },
    channel_id: THREAD_ID,
    components: [],
    content: CONTENT,
    flags: 0,
    mention_everyone: false,
    mention_roles: [],
    mentions: [{ id: NOTIFY_USER_ID, username: "notified-user" }],
    tts: false,
    guild_id: GUILD_ID,
    id: THREAD_ID,
    timestamp: NOW,
    type: 0,
    ...overrides,
  }
}

function thread(overrides: Partial<DiscordChannel> = {}): DiscordChannel {
  return {
    applied_tags: [TAG_ID],
    guild_id: GUILD_ID,
    id: THREAD_ID,
    name: "Need help",
    owner_id: BOT_ID,
    parent_id: FORUM_ID,
    rate_limit_per_user: 10,
    thread_metadata: {
      archive_timestamp: NOW,
      archived: false,
      auto_archive_duration: 1_440,
      locked: false,
    },
    type: DISCORD_CHANNEL_TYPES.publicThread,
    ...overrides,
  }
}

function createdPost(
  channelOverrides: Partial<DiscordChannel> = {},
  messageOverrides: Partial<DiscordMessage> = {},
): DiscordCreatedForumPost {
  return {
    ...thread(channelOverrides),
    message: message(messageOverrides),
  }
}

function request(overrides: Partial<ForumPostRequest> = {}): ForumPostRequest {
  return {
    appliedTagIds: [TAG_ID],
    auditReason: AUDIT_REASON,
    autoArchiveDuration: 1_440,
    channelId: FORUM_ID,
    content: CONTENT,
    name: "Need help",
    notifyUserIds: [NOTIFY_USER_ID],
    operationKey: OPERATION_KEY,
    rateLimitPerUser: 10,
    ...overrides,
  }
}

function policy(options: {
  allowedForumIds?: readonly string[]
  enabled?: boolean
  notifyIds?: readonly string[]
  userMentionMode?: "allowlist" | "disabled" | "reviewed"
  attachmentsEnabled?: boolean
  attachmentIds?: readonly string[]
} = {}): ScopePolicy {
  return new ScopePolicy({
    adminGuildIds: new Set(),
    allowedChannelIds: new Set([FORUM_ID]),
    allowedGuildIds: new Set([GUILD_ID]),
    allowAdministration: false,
    allowDeletions: false,
    allowForumPosts: options.enabled ?? true,
    allowAttachments: options.attachmentsEnabled ?? false,
    attachmentChannelIds: new Set(options.attachmentIds || [FORUM_ID]),
    allowInteractions: false,
    deleteChannelIds: new Set(),
    forumPostChannelIds: new Set(options.allowedForumIds || [FORUM_ID]),
    interactionChannelIds: new Set(),
    interactionMaxWritesPerMinute: 10,
    interactionMinWriteIntervalMs: 0,
    mentionUserIds: new Set(options.notifyIds || [NOTIFY_USER_ID]),
    protectedUserIds: new Set(),
    userMentionMode: options.userMentionMode ?? "allowlist",
  })
}

class MemoryOperationStore implements OperationStore {
  finishFailure: unknown
  readonly events: string[]
  receipt: OperationReceipt | undefined
  readonly receipts = new Map<string, OperationReceipt>()
  reserveConflict: OperationReceipt | undefined

  constructor(events: string[]) {
    this.events = events
  }

  async finish(receipt: OperationReceipt): Promise<void> {
    this.events.push(`operation:${receipt.status}`)
    if (this.finishFailure) throw this.finishFailure
    this.receipt = receipt
    this.receipts.set(`${receipt.kind}:${receipt.operationKeyHash}`, receipt)
  }

  async get(
    kind: OperationReceipt["kind"],
    operationKeyHash: string,
  ): Promise<OperationReceipt | undefined> {
    return this.receipts.get(`${kind}:${operationKeyHash}`)
  }

  async reserve(receipt: OperationReceipt): Promise<OperationReservation> {
    this.events.push("operation:reserve")
    if (this.reserveConflict) {
      return { created: false, receipt: this.reserveConflict }
    }
    const key = `${receipt.kind}:${receipt.operationKeyHash}`
    const existing = this.receipts.get(key)
    if (existing) return { created: false, receipt: existing }
    this.receipt = receipt
    this.receipts.set(key, receipt)
    return { created: true, receipt }
  }
}

interface FixtureState {
  activityFailureAt: number | null
  activities: ActivityEntry[]
  botMember: DiscordGuildMember
  createError: unknown
  createInput: CreateForumPostInput | null
  createReason: string | null
  created: DiscordCreatedForumPost
  events: string[]
  forum: DiscordChannel
  guild: DiscordGuild
  message: DiscordMessage
  operationStore: MemoryOperationStore
  pendingEffect: (() => void | Promise<void>) | null
  readback: DiscordChannel
  roles: DiscordRole[]
}

function fixture(options: {
  client?: Partial<ForumPostServiceOptions["client"]>
  attachmentMaxBytes?: number
  attachmentRoots?: readonly string[]
  policy?: ScopePolicy
  state?: Partial<FixtureState>
} = {}): {
  service: ForumPostService
  state: FixtureState
} {
  const events: string[] = []
  const activities: ActivityEntry[] = []
  const state: FixtureState = {
    activityFailureAt: null,
    activities,
    botMember: {
      roles: [BOT_ROLE_ID],
      user: { bot: true, id: BOT_ID, username: "connector" },
    },
    createError: null,
    createInput: null,
    createReason: null,
    created: createdPost(),
    events,
    forum: forum(),
    guild: {
      id: GUILD_ID,
      name: "Example guild",
      owner_id: OWNER_ID,
    },
    message: message(),
    operationStore: new MemoryOperationStore(events),
    pendingEffect: null,
    readback: thread(),
    roles: [
      role(GUILD_ID, 0n, 0),
      role(BOT_ROLE_ID, BASE_PERMISSIONS | DISCORD_PERMISSIONS.MANAGE_THREADS, 1),
    ],
    ...options.state,
  }
  const activityStore: ActivityStore = {
    async append(entry) {
      events.push(`activity:${entry.status}`)
      if (
        state.activityFailureAt !== null
        && activities.length === state.activityFailureAt
      ) throw new Error("activity unavailable")
      activities.push(entry)
      if (entry.status === "pending") await state.pendingEffect?.()
    },
    async list() {
      return { entries: [...activities], file: "/test/activity.jsonl", skippedLines: 0 }
    },
  }
  const client: ForumPostServiceOptions["client"] = {
    async createForumPost(_channelId, input, auditReason) {
      events.push("discord:create")
      state.createInput = input
      state.createReason = auditReason
      if (state.createError) throw state.createError
      return state.created
    },
    async getChannel(channelId) {
      events.push(`discord:get-channel:${channelId}`)
      return channelId === FORUM_ID ? state.forum : state.readback
    },
    async getGuild() {
      events.push("discord:get-guild")
      return state.guild
    },
    async getGuildMember() {
      events.push("discord:get-member")
      return state.botMember
    },
    async getGuildRoles() {
      events.push("discord:get-roles")
      return state.roles
    },
    async getMessage() {
      events.push("discord:get-message")
      return state.message
    },
  } satisfies Pick<
    DiscordClient,
    | "createForumPost"
    | "getChannel"
    | "getGuild"
    | "getGuildMember"
    | "getGuildRoles"
    | "getMessage"
  >
  Object.assign(client, options.client)
  return {
    service: new ForumPostService({
      activityStore,
      ...(options.attachmentMaxBytes !== undefined ? { attachmentMaxBytes: options.attachmentMaxBytes } : {}),
      ...(options.attachmentRoots !== undefined ? { attachmentRoots: options.attachmentRoots } : {}),
      client,
      clock: () => new Date(NOW),
      limiter: new InteractionLimiter({
        maxWritesPerMinute: 10,
        minWriteIntervalMs: 0,
      }),
      operationStore: state.operationStore,
      planKey: Uint8Array.from({ length: 32 }, () => 7),
      policy: options.policy || policy(),
      randomId: () => "activity-forum-1",
    }),
    state,
  }
}

test("forum-post normalization canonicalizes bounded exact inputs", () => {
  const normalized = normalizeForumPostRequest(request({
    appliedTagIds: [MODERATED_TAG_ID, TAG_ID],
    notifyUserIds: [NOTIFY_USER_ID],
  }))
  assert.deepEqual(normalized.appliedTagIds, [TAG_ID, MODERATED_TAG_ID])
  assert.deepEqual(normalized.notifyUserIds, [NOTIFY_USER_ID])
  assert.match(normalized.operationKeyHash, /^sha256:[a-f0-9]{64}$/)
  assert.equal(JSON.stringify(normalized).includes(OPERATION_KEY), true)

  for (const invalid of [
    request({ channelId: "0" }),
    request({ name: " forum " }),
    request({ content: "" }),
    request({ appliedTagIds: [TAG_ID, TAG_ID] }),
    request({ appliedTagIds: Array.from({ length: 6 }, (_, index) => `${900 + index}`) }),
    request({ autoArchiveDuration: 30 }),
    request({ rateLimitPerUser: 21_601 }),
    request({ auditReason: "" }),
    request({ operationKey: "short" }),
    request({ notifyUserIds: [OWNER_ID] }),
  ]) {
    assert.throws(() => normalizeForumPostRequest(invalid))
  }
})

test("forum-post planning binds exact tags, permissions, content, and private key hash", async () => {
  const { service, state } = fixture()
  const plan = await service.plan(APPLICATION_ID, BOT_ID, request())

  assert.equal(plan.parent.id, FORUM_ID)
  assert.equal(plan.parent.requireTag, false)
  assert.deepEqual(plan.selectedTags, [{ id: TAG_ID, moderated: false, name: "Support" }])
  assert.deepEqual(plan.permission.requiredPermissionNames, [
    "VIEW_CHANNEL",
    "READ_MESSAGE_HISTORY",
    "SEND_MESSAGES",
  ])
  assert.equal(plan.target.content, CONTENT)
  assert.equal(plan.target.auditReason, AUDIT_REASON)
  assert.equal(JSON.stringify(plan).includes(OPERATION_KEY), false)
  assert.match(plan.digest, /^hmac-sha256:[a-f0-9]{64}$/)

  state.forum = forum({
    available_tags: [{
      emoji_id: null,
      emoji_name: "📌",
      id: TAG_ID,
      moderated: false,
      name: "Renamed support",
    }],
  })
  const changed = await service.plan(APPLICATION_ID, BOT_ID, request({
    operationKey: "forum-post-operation-0002",
  }))
  assert.notEqual(changed.digest, plan.digest)

  const administrator = fixture({
    state: {
      roles: [
        role(GUILD_ID, 0n, 0),
        role(BOT_ROLE_ID, DISCORD_PERMISSIONS.ADMINISTRATOR, 1),
      ],
    },
  })
  const administratorPlan = await administrator.service.plan(APPLICATION_ID, BOT_ID, request())
  assert.equal(
    administratorPlan.warnings.some((warning) => warning.includes("ADMINISTRATOR")),
    true,
  )
})

test("forum-post plans bind reviewed authorization for unlisted exact notifications", async () => {
  const configured = policy({
    notifyIds: [],
    userMentionMode: "reviewed",
  })
  const { service, state } = fixture({ policy: configured })
  const input = request()
  const plan = await service.plan(APPLICATION_ID, BOT_ID, input)
  await service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)

  assert.deepEqual(plan.notificationAuthorization, {
    replyAuthor: null,
    reviewRequired: true,
    userMentions: {
      allowlistedUserIds: [],
      authorization: "reviewed",
      reviewedUserIds: [NOTIFY_USER_ID],
    },
  })
  assert.deepEqual(state.createInput?.allowedMentions, {
    replied_user: false,
    users: [NOTIFY_USER_ID],
  })
})

test("forum-post policy, tag, and permission evidence fail closed", async () => {
  await assert.rejects(
    fixture({ policy: policy({ enabled: false }) }).service.plan(APPLICATION_ID, BOT_ID, request()),
    /disabled/,
  )
  await assert.rejects(
    fixture({ policy: policy({ allowedForumIds: [THREAD_ID] }) }).service.plan(APPLICATION_ID, BOT_ID, request()),
    /outside the forum-post scope/,
  )
  await assert.rejects(
    fixture().service.plan(APPLICATION_ID, BOT_ID, request({ appliedTagIds: [OWNER_ID] })),
    ForumPostEvidenceError,
  )
  await assert.rejects(
    fixture({
      state: { forum: forum({ flags: DISCORD_CHANNEL_FLAGS.requireTag }) },
    }).service.plan(APPLICATION_ID, BOT_ID, request({ appliedTagIds: [] })),
    /requires at least one/,
  )
  const noManage = fixture({
    state: {
      roles: [role(GUILD_ID, 0n, 0), role(BOT_ROLE_ID, BASE_PERMISSIONS, 1)],
    },
  })
  await assert.rejects(
    noManage.service.plan(APPLICATION_ID, BOT_ID, request({ appliedTagIds: [MODERATED_TAG_ID] })),
    /MANAGE_THREADS/,
  )
  const missingOverwrites = forum()
  delete missingOverwrites.permission_overwrites
  await assert.rejects(
    fixture({ state: { forum: missingOverwrites } }).service.plan(APPLICATION_ID, BOT_ID, request()),
    ForumPostEvidenceError,
  )
  await assert.rejects(
    fixture({
      state: {
        forum: forum({
          permission_overwrites: [
            { allow: "0", deny: "0", id: GUILD_ID, type: 0 },
            { allow: "0", deny: "0", id: GUILD_ID, type: 0 },
          ],
        }),
      },
    }).service.plan(APPLICATION_ID, BOT_ID, request()),
    ForumPostEvidenceError,
  )
})

test("forum-post execution journals before one write and verifies exact readback", async () => {
  const { service, state } = fixture()
  const input = request()
  const plan = await service.plan(APPLICATION_ID, BOT_ID, input)
  state.events.length = 0
  const result = await service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)

  assert.equal(result.status, "completed")
  assert.equal(result.verification, "match")
  assert.equal(result.threadId, THREAD_ID)
  assert.equal(result.messageId, THREAD_ID)
  assert.match(result.url, new RegExp(`${GUILD_ID}/${THREAD_ID}/${THREAD_ID}$`))
  assert.deepEqual(state.createInput, {
    allowedMentions: { replied_user: false, users: [NOTIFY_USER_ID] },
    appliedTagIds: [TAG_ID],
    autoArchiveDuration: 1_440,
    content: CONTENT,
    name: "Need help",
    rateLimitPerUser: 10,
  })
  assert.equal(state.createReason, AUDIT_REASON)
  assert.equal(
    state.events.indexOf("activity:pending") < state.events.indexOf("discord:create"),
    true,
  )
  assert.deepEqual(state.activities.map((entry) => entry.status), ["pending", "completed"])
  assert.equal(state.operationStore.receipt?.status, "completed")
  const persisted = JSON.stringify({
    activities: state.activities,
    receipt: state.operationStore.receipt,
  })
  for (const secret of [
    CONTENT,
    "Need help",
    AUDIT_REASON,
    OPERATION_KEY,
    TAG_ID,
    NOTIFY_USER_ID,
  ]) assert.equal(persisted.includes(secret), false)
})

test("forum-post execution treats valid readback drift as uncertain without echoing content", async () => {
  const { service, state } = fixture()
  state.readback = thread({ name: "Need help adjusted", rate_limit_per_user: 20 })
  state.message = message({ content: "Discord-adjusted body" })
  const input = request()
  const plan = await service.plan(APPLICATION_ID, BOT_ID, input)
  await assert.rejects(
    () => service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
    (error: unknown) => error instanceof ForumPostExecutionError
      && (error.result as { status: string }).status === "uncertain"
      && !JSON.stringify(error.result).includes("Discord-adjusted body"),
  )
  assert.equal(state.operationStore.receipt?.status, "uncertain")
  assert.equal(state.activities.at(-1)?.status, "uncertain")
})

test("forum-post execution rejects stale plans and spent operation keys", async () => {
  const stale = fixture()
  const input = request()
  await assert.rejects(
    stale.service.execute(APPLICATION_ID, BOT_ID, input, "invalid-digest"),
    /plan digest is invalid/,
  )
  const plan = await stale.service.plan(APPLICATION_ID, BOT_ID, input)
  stale.state.forum = forum({ flags: DISCORD_CHANNEL_FLAGS.requireTag })
  await assert.rejects(
    stale.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
    ForumPostPlanChangedError,
  )

  const spent = fixture()
  const spentPlan = await spent.service.plan(APPLICATION_ID, BOT_ID, input)
  const previousReceipt: OperationReceipt = {
    activityId: "previous-activity",
    error: null,
    guildId: GUILD_ID,
    kind: "forum-post",
    operationKeyHash: spentPlan.operationKeyHash,
    planDigest: spentPlan.digest,
    resourceId: THREAD_ID,
    schemaVersion: 1,
    status: "completed",
    timestamp: NOW,
    verification: "match",
  }
  spent.state.operationStore.receipt = previousReceipt
  spent.state.operationStore.receipts.set(
    `${previousReceipt.kind}:${previousReceipt.operationKeyHash}`,
    previousReceipt,
  )
  await assert.rejects(
    spent.service.execute(APPLICATION_ID, BOT_ID, input, spentPlan.digest),
    ForumPostOperationConflictError,
  )

  const raced = fixture()
  const racedInput = request({ operationKey: "forum-post-operation-0002" })
  const racedPlan = await raced.service.plan(APPLICATION_ID, BOT_ID, racedInput)
  raced.state.operationStore.reserveConflict = {
    activityId: "concurrent-activity",
    error: null,
    guildId: GUILD_ID,
    kind: "forum-post",
    operationKeyHash: racedPlan.operationKeyHash,
    planDigest: racedPlan.digest,
    resourceId: null,
    schemaVersion: 1,
    status: "pending",
    timestamp: NOW,
    verification: null,
  }
  await assert.rejects(
    raced.service.execute(APPLICATION_ID, BOT_ID, racedInput, racedPlan.digest),
    ForumPostOperationConflictError,
  )
  assert.equal(raced.state.events.includes("discord:create"), false)
  assert.equal(raced.state.activities.length, 0)
})

test("forum-post execution classifies rejected, uncertain, and malformed outcomes", async () => {
  for (const scenario of [
    {
      error: new DiscordApiError({
        code: 50_013,
        message: "missing permissions",
        method: "POST",
        route: `/channels/${FORUM_ID}/threads`,
        status: 403,
      }),
      status: "failed",
    },
    {
      error: new DiscordApiError({
        code: 0,
        message: "server unavailable",
        method: "POST",
        route: `/channels/${FORUM_ID}/threads`,
        status: 503,
      }),
      status: "uncertain",
    },
    {
      error: new Error("network down"),
      status: "uncertain",
    },
  ] as const) {
    const target = fixture({ state: { createError: scenario.error } })
    const input = request()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    await assert.rejects(
      target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
      (error: unknown) => (
        error instanceof ForumPostExecutionError
        && (error.result as { status: string }).status === scenario.status
      ),
    )
    assert.equal(target.state.operationStore.receipt?.status, scenario.status)
    assert.equal(target.state.activities.at(-1)?.status, scenario.status)
  }

  const malformed = fixture({
    state: {
      created: createdPost({ parent_id: OWNER_ID }),
    },
  })
  const malformedInput = request()
  const malformedPlan = await malformed.service.plan(APPLICATION_ID, BOT_ID, malformedInput)
  await assert.rejects(
    malformed.service.execute(APPLICATION_ID, BOT_ID, malformedInput, malformedPlan.digest),
    (error: unknown) => (
      error instanceof ForumPostExecutionError
      && (error.result as { status: string; threadId: string }).status === "uncertain"
      && (error.result as { threadId: string }).threadId === THREAD_ID
    ),
  )

  const missingStarter = fixture({
    state: { created: thread() as DiscordCreatedForumPost },
  })
  const missingStarterInput = request()
  const missingStarterPlan = await missingStarter.service.plan(APPLICATION_ID, BOT_ID, missingStarterInput)
  await assert.rejects(
    missingStarter.service.execute(
      APPLICATION_ID, BOT_ID,
      missingStarterInput,
      missingStarterPlan.digest,
    ),
    (error: unknown) => (
      error instanceof ForumPostExecutionError
      && (error.result as { status: string }).status === "uncertain"
    ),
  )
})

test("forum-post pending activity failure blocks Discord and spends the key", async () => {
  const target = fixture({ state: { activityFailureAt: 0 } })
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  await assert.rejects(
    target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
    (error: unknown) => (
      error instanceof ForumPostExecutionError
      && (error.result as { status: string }).status === "blocked-audit-failed"
    ),
  )
  assert.equal(target.state.events.includes("discord:create"), false)
  assert.equal(target.state.operationStore.receipt?.status, "failed")
})

test("forum-post completion reports local receipt and activity failures safely", async () => {
  const receiptFailure = fixture()
  const receiptInput = request()
  const receiptPlan = await receiptFailure.service.plan(APPLICATION_ID, BOT_ID, receiptInput)
  receiptFailure.state.operationStore.finishFailure = new Error("receipt unavailable")
  await assert.rejects(
    receiptFailure.service.execute(APPLICATION_ID, BOT_ID, receiptInput, receiptPlan.digest),
    (error: unknown) => (
      error instanceof ForumPostExecutionError
      && (error.result as { status: string }).status
        === "completed-operation-record-failed"
      && JSON.stringify(error.result).includes(CONTENT) === false
    ),
  )
  assert.equal(
    receiptFailure.state.events.filter((event) => event === "discord:create").length,
    1,
  )
  assert.deepEqual(
    receiptFailure.state.activities.map((entry) => entry.status),
    ["pending", "completed"],
  )

  const activityFailure = fixture({ state: { activityFailureAt: 1 } })
  const activityInput = request({ operationKey: "forum-post-operation-0002" })
  const activityPlan = await activityFailure.service.plan(APPLICATION_ID, BOT_ID, activityInput)
  await assert.rejects(
    activityFailure.service.execute(APPLICATION_ID, BOT_ID, activityInput, activityPlan.digest),
    (error: unknown) => (
      error instanceof ForumPostExecutionError
      && (error.result as { status: string }).status === "completed-audit-failed"
      && JSON.stringify(error.result).includes(CONTENT) === false
    ),
  )
  assert.equal(activityFailure.state.operationStore.receipt?.status, "completed")
  assert.deepEqual(
    activityFailure.state.activities.map((entry) => entry.status),
    ["pending"],
  )
})

test("forum-post same-target lock blocks a queued write after an uncertain outcome", async () => {
  let createCalls = 0
  let markFirstStarted: (() => void) | undefined
  let releaseFirst: (() => void) | undefined
  const firstStarted = new Promise<void>((resolve) => {
    markFirstStarted = resolve
  })
  const firstRelease = new Promise<void>((resolve) => {
    releaseFirst = resolve
  })
  const target = fixture({
    client: {
      async createForumPost() {
        createCalls += 1
        markFirstStarted?.()
        await firstRelease
        throw new Error("transport outcome unavailable")
      },
    },
  })
  const firstInput = request()
  const secondInput = request({ operationKey: "forum-post-operation-0002" })
  const [firstPlan, secondPlan] = await Promise.all([
    target.service.plan(APPLICATION_ID, BOT_ID, firstInput),
    target.service.plan(APPLICATION_ID, BOT_ID, secondInput),
  ])
  const firstOutcome = target.service.execute(
    APPLICATION_ID, BOT_ID,
    firstInput,
    firstPlan.digest,
  ).catch((error: unknown) => error)
  await firstStarted
  const secondOutcome = target.service.execute(
    APPLICATION_ID, BOT_ID,
    secondInput,
    secondPlan.digest,
  ).catch((error: unknown) => error)
  await new Promise<void>((resolve) => setImmediate(resolve))

  assert.equal(createCalls, 1)
  releaseFirst?.()
  const [firstError, secondError] = await Promise.all([
    firstOutcome,
    secondOutcome,
  ])

  assert.equal(firstError instanceof ForumPostExecutionError, true)
  assert.equal(
    (firstError as ForumPostExecutionError).result
      && ((firstError as ForumPostExecutionError).result as { status: string }).status,
    "uncertain",
  )
  assert.equal(secondError instanceof ForumPostExecutionError, true)
  assert.equal(
    (secondError as ForumPostExecutionError).result
      && ((secondError as ForumPostExecutionError).result as { status: string }).status,
    "blocked-prior-uncertain",
  )
  assert.equal(createCalls, 1)
})

test("forum/media text plans bind pinned application identity and exact observed parent type", async () => {
  for (const type of [DISCORD_CHANNEL_TYPES.forum, DISCORD_CHANNEL_TYPES.media]) {
    const target = fixture({ state: { forum: forum({ type }) } })
    const input = request()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    assert.deepEqual(plan.application, { id: APPLICATION_ID, botId: BOT_ID })
    assert.equal(plan.parent.type, type)
    const other = await target.service.plan(OWNER_ID, BOT_ID, input)
    assert.notEqual(other.digest, plan.digest)
    await assert.rejects(
      () => target.service.execute(OWNER_ID, BOT_ID, input, plan.digest),
      ForumPostPlanChangedError,
    )
    assert.equal(target.state.createInput, null)
    const result = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.verification, "match")
    assert.equal(target.state.events.filter((event) => event === "discord:create").length, 1)
  }
})

test("forum/media text plans require explicit safe flags and dense known authorization and tags", async () => {
  for (const invalid of ["flags-missing", "flags-null", "obfuscated", "tags-sparse", "tags-unknown", "overwrites-sparse", "overwrite-unknown", "roles-sparse", "membership-sparse", "requested-sparse"] as const) {
    const target = fixture({ state: { forum: forum({ type: DISCORD_CHANNEL_TYPES.media }) } })
    const input = request()
    if (invalid === "flags-missing") delete target.state.forum.flags
    if (invalid === "flags-null") target.state.forum.flags = null as never
    if (invalid === "obfuscated") target.state.forum.flags = DISCORD_CHANNEL_FLAGS.channelObfuscated
    if (invalid === "tags-sparse") target.state.forum.available_tags = new Array(1)
    if (invalid === "tags-unknown") Object.assign(target.state.forum.available_tags![0]!, { future_permission: true })
    if (invalid === "overwrites-sparse") target.state.forum.permission_overwrites = new Array(1)
    if (invalid === "overwrite-unknown") target.state.forum.permission_overwrites = [{ id: GUILD_ID, type: 0, allow: "0", deny: "0", future_permission: true } as never]
    if (invalid === "roles-sparse") target.state.roles = new Array(1)
    if (invalid === "membership-sparse") target.state.botMember.roles = new Array(1)
    if (invalid === "requested-sparse") input.appliedTagIds = new Array(1)
    await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, input))
    assert.equal(target.state.createInput, null)
  }
  for (const field of ["embeds", "flags", "message"] as const) {
    assert.throws(() => normalizeForumPostRequest({ ...request(), [field]: [] } as ForumPostRequest))
  }
})

test("forum/media creation rechecks complete HMAC evidence after pending activity before dispatch", async () => {
  for (const type of [DISCORD_CHANNEL_TYPES.forum, DISCORD_CHANNEL_TYPES.media]) {
    for (const changed of ["type", "flags", "tags", "permissions", "membership", "request"] as const) {
      const target = fixture({ state: { forum: forum({ type }) } })
      const input = request()
      const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
      target.state.pendingEffect = () => {
        if (changed === "type") target.state.forum.type = type === DISCORD_CHANNEL_TYPES.forum ? DISCORD_CHANNEL_TYPES.media : DISCORD_CHANNEL_TYPES.forum
        if (changed === "flags") target.state.forum.flags = DISCORD_CHANNEL_FLAGS.requireTag
        if (changed === "tags") target.state.forum.available_tags![0]!.name = "Changed after pending"
        if (changed === "permissions") target.state.roles[1]!.permissions = "0"
        if (changed === "membership") target.state.botMember.roles = []
        if (changed === "request") input.content = "Caller mutation after review"
      }
      if (changed === "request") {
        const result = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
        assert.equal(result.status, "completed")
        assert.equal(target.state.createInput?.content, CONTENT)
      } else {
        await assert.rejects(
          () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
          (error: unknown) => error instanceof ForumPostExecutionError
            && (error.result as { status: string }).status === "failed",
        )
        assert.equal(target.state.createInput, null)
        assert.equal(target.state.operationStore.receipt?.status, "failed")
      }
      await assert.rejects(
        () => target.service.execute(APPLICATION_ID, BOT_ID, request(), plan.digest),
        ForumPostOperationConflictError,
      )
    }
  }
})

test("forum/media final review accepts only the immutable exact own pending reservation", async () => {
  for (const field of ["activityId", "guildId", "operationKeyHash", "planDigest", "resourceId", "status", "timestamp", "verification", "error", "schemaVersion", "kind"] as const) {
    const target = fixture({ state: { forum: forum({ type: DISCORD_CHANNEL_TYPES.media }) } })
    const input = request()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    target.state.pendingEffect = () => {
      const receipt = target.state.operationStore.receipt!
      const changed = { ...receipt } as Record<string, unknown>
      changed[field] = field === "schemaVersion" ? 2 : "foreign-pending-value"
      target.state.operationStore.receipt = changed as unknown as OperationReceipt
      target.state.operationStore.receipts.set(`forum-post:${plan.operationKeyHash}`, changed as unknown as OperationReceipt)
    }
    await assert.rejects(
      () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
      (error: unknown) => error instanceof ForumPostExecutionError
        && (error.result as { status: string }).status === "failed",
    )
    assert.equal(target.state.createInput, null)
  }
  const target = fixture()
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  target.state.pendingEffect = () => { target.state.operationStore.receipt!.activityId = "mutated-reference" }
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ForumPostExecutionError)
  assert.equal(target.state.createInput, null)
})

test("forum/media response and independent GET must each exactly match reviewed text semantics", async () => {
  for (const fromResponse of [false, true]) {
    for (const field of ["name", "content", "tags", "archive", "slowmode", "locked", "flags", "mentions", "roles", "tts", "missing-slowmode", "missing-tags"] as const) {
      const target = fixture({ state: { forum: forum({ type: DISCORD_CHANNEL_TYPES.media }) } })
      const input = request()
      const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
      const selectedThread = fromResponse ? target.state.created : target.state.readback
      const selectedMessage = fromResponse ? target.state.created.message! : target.state.message
      if (field === "name") selectedThread.name = "Unexpected title"
      if (field === "content") selectedMessage.content = "Unexpected body"
      if (field === "tags") selectedThread.applied_tags = []
      if (field === "archive") selectedThread.thread_metadata!.auto_archive_duration = 60
      if (field === "slowmode") selectedThread.rate_limit_per_user = 20
      if (field === "locked") selectedThread.thread_metadata!.locked = true
      if (field === "flags") selectedMessage.flags = 4
      if (field === "mentions") selectedMessage.mentions = []
      if (field === "roles") selectedMessage.mention_roles = [BOT_ROLE_ID]
      if (field === "tts") selectedMessage.tts = true
      if (field === "missing-slowmode") delete selectedThread.rate_limit_per_user
      if (field === "missing-tags") delete selectedThread.applied_tags
      await assert.rejects(
        () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
        (error: unknown) => error instanceof ForumPostExecutionError
          && (error.result as { status: string }).status === "uncertain",
      )
      assert.equal(target.state.events.filter((event) => event === "discord:create").length, 1)
      assert.equal(target.state.operationStore.receipt?.status, "uncertain")
    }
  }
})

test("forum/media predispatch cancellation fails with no POST while 408 and 429 outcomes stay uncertain", async () => {
  const controller = new AbortController()
  const target = fixture()
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  target.state.pendingEffect = () => { controller.abort() }
  await assert.rejects(
    () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest, { signal: controller.signal }),
    (error: unknown) => error instanceof ForumPostExecutionError
      && (error.result as { status: string }).status === "failed",
  )
  assert.equal(target.state.createInput, null)
  for (const status of [408, 429]) {
    const target = fixture({ state: { createError: new DiscordApiError({ message: "No outcome proof", method: "POST", route: "/channels/{channel.id}/threads", status }) } })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    await assert.rejects(
      () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
      (error: unknown) => error instanceof ForumPostExecutionError
        && (error.result as { status: string }).status === "uncertain",
    )
    assert.equal(target.state.events.filter((event) => event === "discord:create").length, 1)
  }
})

test("forum/media failures never retain caller-defined error names", async () => {
  const failure = new Error("private-failure-body")
  failure.name = "PrivateUserNameTokenExample"
  const target = fixture({ state: { createError: failure } })
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ForumPostExecutionError)
  const persisted = JSON.stringify({ activity: target.state.activities, receipt: target.state.operationStore.receipt })
  assert.doesNotMatch(persisted, /PrivateUserNameTokenExample|private-failure-body/u)
})

test("forum/media starter evidence accepts absent REST guild IDs, nullable timestamps and HAS_THREAD", async () => {
  for (const type of [DISCORD_CHANNEL_TYPES.forum, DISCORD_CHANNEL_TYPES.media]) {
    const target = fixture({ state: { forum: forum({ type }) } })
    delete target.state.created.message!.guild_id
    delete target.state.message.guild_id
    target.state.created.message!.flags = DISCORD_MESSAGE_FLAGS.hasThread
    target.state.message.flags = DISCORD_MESSAGE_FLAGS.hasThread
    target.state.created.thread_metadata!.archive_timestamp = null as never
    target.state.readback.thread_metadata!.archive_timestamp = null as never
    const input = request()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    const result = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.verification, "match")
  }
})

test("forum/media starter rejects conflicting guild IDs or flag observations", async () => {
  for (const changed of ["response-guild", "get-guild", "flag-mismatch", "unknown-flag"] as const) {
    const target = fixture()
    if (changed === "response-guild") target.state.created.message!.guild_id = OWNER_ID
    if (changed === "get-guild") target.state.message.guild_id = OWNER_ID
    if (changed === "flag-mismatch") target.state.message.flags = DISCORD_MESSAGE_FLAGS.hasThread
    if (changed === "unknown-flag") target.state.message.flags = 128
    const input = request()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    await assert.rejects(
      () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
      (error: unknown) => error instanceof ForumPostExecutionError
        && (error.result as { status: string }).status === "uncertain",
    )
  }
})

test("forum/media text allows bounded derived link embeds without claiming their contents", async () => {
  const target = fixture()
  target.state.created.message!.embeds = [{ title: "First generated preview" }]
  target.state.message.embeds = [{ title: "Later generated preview" }]
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  const result = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
  assert.equal(result.status, "completed")
  assert.doesNotMatch(JSON.stringify(result), /generated preview/u)
})

test("forum/media complete local starter evidence rejects missing arrays and future fields", async () => {
  for (const changed of ["attachments", "components", "mentions", "mention_roles", "flags", "tts", "mention_everyone", "sparse-mentions", "sparse-embeds"] as const) {
    const target = fixture()
    const selected = target.state.message
    if (changed === "sparse-mentions") selected.mentions = new Array(1)
    else if (changed === "sparse-embeds") selected.embeds = new Array(1)
    else delete selected[changed]
    const input = request()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    await assert.rejects(
      () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
      (error: unknown) => error instanceof ForumPostExecutionError
        && (error.result as { status: string }).status === "uncertain",
    )
  }
})

test("forum/media post readback preserves the exact original parent type", async () => {
  for (const type of [DISCORD_CHANNEL_TYPES.forum, DISCORD_CHANNEL_TYPES.media]) {
    let parentReads = 0
    const target = fixture({ client: {
      async getChannel(channelId) {
        if (channelId !== FORUM_ID) return thread()
        parentReads += 1
        return forum({ type: parentReads === 4 ? type === DISCORD_CHANNEL_TYPES.forum ? DISCORD_CHANNEL_TYPES.media : DISCORD_CHANNEL_TYPES.forum : type })
      },
    } })
    const input = request()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    await assert.rejects(
      () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
      (error: unknown) => error instanceof ForumPostExecutionError
        && (error.result as { status: string }).status === "uncertain",
    )
    assert.equal(target.state.events.filter((event) => event === "discord:create").length, 1)
  }
})

test("forum/media exact creation prefers injected bounded thread and starter wrappers", async () => {
  const calls: string[] = []
  const target = fixture({ client: {
    async getForumPostThread(threadId) {
      assert.equal(threadId, THREAD_ID)
      calls.push("thread")
      return thread()
    },
    async getForumPostStarterMessage(threadId) {
      assert.equal(threadId, THREAD_ID)
      calls.push("starter")
      return message()
    },
    async getMessage() { throw new Error("legacy starter fallback must not run") },
  } })
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  assert.equal((await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)).status, "completed")
  assert.deepEqual(calls, ["thread", "starter"])
  assert.equal(target.state.events.includes(`discord:get-channel:${THREAD_ID}`), false)
})

test("forum/media final reservation ownership is rechecked after fresh network evidence", async () => {
  let roleReads = 0
  const target = fixture({ client: {
    async getGuildRoles() {
      roleReads += 1
      if (roleReads === 3) target.state.operationStore.receipt!.activityId = "changed-during-final-fetch"
      return [role(GUILD_ID, 0n, 0), role(BOT_ROLE_ID, BASE_PERMISSIONS, 1)]
    },
  } })
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  await assert.rejects(
    () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
    (error: unknown) => error instanceof ForumPostExecutionError
      && (error.result as { status: string }).status === "failed",
  )
  assert.equal(target.state.createInput, null)
})

test("forum/media plain text proof rejects known unrequested decorations independently in POST and GET", async () => {
  const decorations: Record<string, unknown> = {
    message_reference: { message_id: OWNER_ID },
    referenced_message: { id: OWNER_ID },
    message_snapshots: [{ message: { content: "private-forwarded-content" } }],
    poll: { question: { text: "Unexpected poll" } },
    sticker_items: [{ id: TAG_ID }],
    stickers: [{ id: TAG_ID }],
    interaction: { id: OWNER_ID },
    interaction_metadata: { id: OWNER_ID },
    application_id: APPLICATION_ID,
    thread: { id: OWNER_ID },
  }
  for (const fromResponse of [true, false]) {
    for (const [field, value] of Object.entries(decorations)) {
      const target = fixture()
      const selected = fromResponse ? target.state.created.message! : target.state.message
      Object.assign(selected, { [field]: value })
      const input = request()
      const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
      await assert.rejects(
        () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
        (error: unknown) => error instanceof ForumPostExecutionError
          && (error.result as { status: string }).status === "uncertain",
      )
      assert.equal(target.state.events.filter((event) => event === "discord:create").length, 1)
      assert.doesNotMatch(JSON.stringify(target.state.activities), /private-forwarded-content|Unexpected poll/u)
    }
  }
})

test("forum/media plain starter accepts only schema-backed empty and null decoration observations", async () => {
  const target = fixture()
  for (const selected of [target.state.created.message!, target.state.message]) {
    Object.assign(selected, {
      referenced_message: null,
      message_snapshots: [],
      sticker_items: [],
      stickers: [],
      thread: { id: THREAD_ID },
    })
    selected.flags = DISCORD_MESSAGE_FLAGS.hasThread
  }
  const input = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  assert.equal((await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)).status, "completed")
  for (const field of ["message_reference", "poll", "interaction", "interaction_metadata", "application_id", "message_snapshots", "sticker_items", "stickers", "thread"]) {
    const target = fixture()
    Object.assign(target.state.message, { [field]: null })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ForumPostExecutionError)
  }
})

async function localFileFixture(t: { after: (callback: () => Promise<void>) => void }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "forum-starter-files-")))
  t.after(() => rm(root, { recursive: true, force: true }))
  const files = [
    { filePath: join(root, "first.txt"), filename: "first.txt", description: "First accessible description" },
    { filePath: join(root, "second.txt"), filename: "second.txt" },
  ]
  await writeFile(files[0]!.filePath, "alpha bytes")
  await writeFile(files[1]!.filePath, "beta bytes")
  const target = fixture({
    attachmentMaxBytes: 64,
    attachmentRoots: [root],
    policy: policy({ attachmentsEnabled: true }),
  })
  target.state.roles[1]!.permissions = (BASE_PERMISSIONS | DISCORD_PERMISSIONS.ATTACH_FILES).toString()
  const attachments = files.map((file, index) => ({
    id: `91000000000000000${index + 1}`,
    filename: file.filename,
    description: file.description ?? null,
    size: index === 0 ? 11 : 10,
    url: "https://cdn.discordapp.com/private-fixture-image",
    proxy_url: "https://media.discordapp.net/private-fixture-image",
  }))
  target.state.created.message!.attachments = structuredClone(attachments)
  target.state.message.attachments = structuredClone(attachments).reverse()
  return { ...target, attachments, files, root }
}

test("forum/media file starter normalization preserves exact ordered files and optional text", () => {
  const files = [{ filePath: "/test/first.txt", description: "Description" }, { filePath: "/test/second.txt", filename: "Second.txt" }]
  const normalized = normalizeForumPostRequest({ ...request(), files })
  assert.deepEqual(normalized.files, [
    { filePath: "/test/first.txt", filename: "first.txt", description: "Description" },
    { filePath: "/test/second.txt", filename: "Second.txt", description: null },
  ])
  const fileOnly = { ...request(), files, notifyUserIds: [] }
  delete fileOnly.content
  assert.equal(normalizeForumPostRequest(fileOnly).content, null)
  for (const value of [
    { ...fileOnly, files: [] }, { ...fileOnly, files: new Array(1) },
    { ...fileOnly, files: Array.from({ length: 11 }, () => files[0]) },
    { ...fileOnly, content: null }, { ...fileOnly, content: " " },
    { ...fileOnly, files: [{ filePath: "relative.txt" }] },
    { ...fileOnly, files: [{ ...files[0], url: "https://example.com/file" }] },
    { ...fileOnly, files: [{ filePath: "/test/first.txt", filename: "../bad.txt" }] },
    { ...fileOnly, files: [{ filePath: "/test/first.txt", description: "" }] },
    { ...fileOnly, files: [{ filePath: "/test/first.txt", filename: "First.txt" }, { filePath: "/test/second.txt", filename: "first.txt" }] },
    { ...fileOnly, files: [{ filePath: "/test/first.txt", filename: "①.txt" }, { filePath: "/test/second.txt", filename: "1.txt" }] },
    { ...fileOnly, files: [{ filePath: "/test/first.txt" }, { filePath: "/test/./first.txt", filename: "unique.txt" }] },
  ]) assert.throws(() => normalizeForumPostRequest(value as ForumPostRequest))
})

test("forum/media file starters create text-plus-multiple and files-only with final reviewed snapshots", async (t) => {
  for (const withText of [true, false]) {
    const target = await localFileFixture(t)
    target.state.forum.type = DISCORD_CHANNEL_TYPES.media
    const input = request({ files: target.files })
    if (!withText) {
      delete input.content
      input.notifyUserIds = []
      target.state.created.message!.content = ""
      target.state.message.content = ""
      target.state.created.message!.mentions = []
      target.state.message.mentions = []
    }
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    assert.equal(plan.attachments?.verification, "metadata-only")
    assert.equal(plan.attachments?.totalBytes, 21)
    assert.equal(plan.attachments?.maximumBytes, 64)
    assert.deepEqual(plan.attachments?.files.map((file) => file.filename), ["first.txt", "second.txt"])
    assert.match(plan.attachments!.files[0]!.contentDigest, /^hmac-sha256:/u)
    assert.equal(plan.target.content, withText ? CONTENT : null)
    const result = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(target.state.events.filter((event) => event === "discord:create").length, 1)
    assert.equal(new TextDecoder().decode(target.state.createInput?.files?.[0]?.bytes), "alpha bytes")
    assert.equal(target.state.createInput?.files?.length, 2)
    assert.equal(target.state.createInput?.content, withText ? CONTENT : undefined)
    const persisted = JSON.stringify({ result, activity: target.state.activities, receipt: target.state.operationStore.receipt })
    for (const privateValue of [target.root, "first.txt", "second.txt", "alpha bytes", "First accessible description", "private-fixture-image", AUDIT_REASON]) {
      assert.equal(persisted.includes(privateValue), false)
    }
  }
})

test("forum file reads require both exact capabilities and ATTACH_FILES first", async (t) => {
  for (const denied of ["forum", "attachment", "scope", "permission"] as const) {
    const target = fixture({
      attachmentMaxBytes: 64,
      attachmentRoots: ["/nonexistent-root"],
      policy: policy({ enabled: denied !== "forum", attachmentsEnabled: denied !== "attachment", attachmentIds: denied === "scope" ? [THREAD_ID] : [FORUM_ID] }),
    })
    if (denied !== "permission") target.state.roles[1]!.permissions = (BASE_PERMISSIONS | DISCORD_PERMISSIONS.ATTACH_FILES).toString()
    await assert.rejects(
      () => target.service.plan(APPLICATION_ID, BOT_ID, request({ files: [{ filePath: "/nonexistent-file" }] })),
      denied === "permission" ? /ATTACH_FILES/u : /disabled|scope/u,
    )
    assert.equal(target.state.activities.length, 0)
  }
  const target = await localFileFixture(t)
  const noRoots = fixture({ attachmentMaxBytes: 64, attachmentRoots: [], policy: policy({ attachmentsEnabled: true }), state: { roles: target.state.roles } })
  await assert.rejects(() => noRoots.service.plan(APPLICATION_ID, BOT_ID, request({ files: target.files })))
})

test("forum file starter enforces aggregate limits and owned root/link boundaries", async (t) => {
  const target = await localFileFixture(t)
  const bounded = fixture({ attachmentMaxBytes: 20, attachmentRoots: [target.root], policy: policy({ attachmentsEnabled: true }), state: { roles: target.state.roles } })
  await assert.rejects(() => bounded.service.plan(APPLICATION_ID, BOT_ID, request({ files: target.files })))
  const linked = join(target.root, "linked.txt")
  await symlink(target.files[0]!.filePath, linked)
  await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, request({ files: [{ filePath: linked }] })))
  const hardLinked = join(target.root, "hard.txt")
  await link(target.files[1]!.filePath, hardLinked)
  await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, request({ files: [{ filePath: hardLinked }] })))
  const outside = fixture({ attachmentMaxBytes: 64, attachmentRoots: [join(target.root, "other")], policy: policy({ attachmentsEnabled: true }), state: { roles: target.state.roles } })
  await assert.rejects(() => outside.service.plan(APPLICATION_ID, BOT_ID, request({ files: target.files })))
})

test("forum file starter detects post-pending local bytes and authority drift without POST", async (t) => {
  for (const drift of ["bytes", "mode", "replacement", "symlink", "permission", "scope"] as const) {
    const target = await localFileFixture(t)
    const input = request({ files: target.files })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    target.state.pendingEffect = async () => {
      if (drift === "bytes") await writeFile(target.files[0]!.filePath, "delta bytes")
      if (drift === "mode") await chmod(target.files[0]!.filePath, 0o600)
      if (drift === "replacement") {
        const replacement = join(target.root, "replacement.txt")
        await writeFile(replacement, "alpha bytes")
        await rename(replacement, target.files[0]!.filePath)
      }
      if (drift === "symlink") {
        const replacement = join(target.root, "replacement.txt")
        await rename(target.files[0]!.filePath, replacement)
        await symlink(replacement, target.files[0]!.filePath)
      }
      if (drift === "permission") target.state.roles[1]!.permissions = BASE_PERMISSIONS.toString()
      if (drift === "scope") target.state.forum.id = THREAD_ID
    }
    await assert.rejects(
      () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
      (error: unknown) => error instanceof ForumPostExecutionError && (error.result as { status: string }).status === "failed",
    )
    assert.equal(target.state.createInput, null)
    assert.equal(target.state.operationStore.receipt?.status, "failed")
  }
})

test("forum file starter independently verifies complete unique attachment metadata and returned IDs", async (t) => {
  for (const fromResponse of [true, false]) {
    for (const changed of ["extra", "missing", "filename", "size", "description", "id", "duplicate-id", "duplicate-name", "sparse"] as const) {
      const target = await localFileFixture(t)
      const input = request({ files: target.files })
      const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
      const selected = fromResponse ? target.state.created.message! : target.state.message
      if (changed === "extra") selected.attachments!.push({ ...target.attachments[0]!, id: OWNER_ID, filename: "extra.txt" })
      if (changed === "missing") selected.attachments!.pop()
      if (changed === "filename") selected.attachments![0]!.filename = "unexpected.txt"
      if (changed === "size") selected.attachments![0]!.size += 1
      if (changed === "description") selected.attachments![0]!.description = "Unexpected description"
      if (changed === "id") selected.attachments![0]!.id = OWNER_ID
      if (changed === "duplicate-id") selected.attachments![0]!.id = selected.attachments![1]!.id
      if (changed === "duplicate-name") selected.attachments![0]!.filename = selected.attachments![1]!.filename
      if (changed === "sparse") selected.attachments = new Array(2)
      await assert.rejects(
        () => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
        (error: unknown) => error instanceof ForumPostExecutionError && (error.result as { status: string }).status === "uncertain",
      )
      assert.equal(target.state.events.filter((event) => event === "discord:create").length, 1)
    }
  }
})

test("forum file starter supports one or ten files inside the aggregate allowance", async (t) => {
  for (const count of [1, 10]) {
    const target = await localFileFixture(t)
    const files = []
    for (let index = 0; index < count; index += 1) {
      const filename = `bounded-${index}.txt`
      const filePath = join(target.root, filename)
      await writeFile(filePath, "x")
      files.push({ filePath, filename })
    }
    const attachments = files.map((file, index) => ({ id: `9200000000000000${index.toString().padStart(2, "0")}`, filename: file.filename, size: 1, url: "https://cdn.discordapp.com/discarded-generated-preview", content_type: "text/plain", height: null, width: null }))
    target.state.created.message!.attachments = structuredClone(attachments)
    target.state.message.attachments = structuredClone(attachments).reverse()
    const input = request({ files })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    assert.equal(plan.attachments?.files.length, count)
    assert.equal(plan.attachments?.totalBytes, count)
    assert.equal((await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)).status, "completed")
    assert.equal(target.state.createInput?.files?.length, count)
  }
})

test("forum file proof binds ordered filename and description intent without exposing filesystem causes", async (t) => {
  const target = await localFileFixture(t)
  const input = request({ files: target.files })
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  for (const files of [
    [...target.files].reverse(),
    [{ ...target.files[0]!, filename: "different.txt" }, target.files[1]!],
    [{ ...target.files[0]!, description: "Different description" }, target.files[1]!],
  ]) {
    await assert.rejects(
      () => target.service.execute(APPLICATION_ID, BOT_ID, request({ files }), plan.digest),
      ForumPostPlanChangedError,
    )
  }
  await assert.rejects(
    () => target.service.plan(APPLICATION_ID, BOT_ID, request({ files: [{ filePath: join(target.root, "private-missing-file.txt") }] })),
    (error: unknown) => error instanceof ForumPostEvidenceError && error.cause === undefined
      && !error.message.includes(target.root) && !error.message.includes("private-missing-file"),
  )
  assert.equal(target.state.createInput, null)
})

test("forum file starter uploads reviewed memory bytes if disk changes after the final snapshot", async (t) => {
  const target = await localFileFixture(t)
  let receiptReads = 0
  const originalGet = target.state.operationStore.get.bind(target.state.operationStore)
  target.state.operationStore.get = async (kind, hash) => {
    receiptReads += 1
    if (receiptReads === 4) await writeFile(target.files[0]!.filePath, "delta bytes")
    return originalGet(kind, hash)
  }
  const input = request({ files: target.files })
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  const result = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(new TextDecoder().decode(target.state.createInput?.files?.[0]?.bytes), "alpha bytes")
})
