import assert from "node:assert/strict"
import test from "node:test"

import type {
  ActivityEntry,
  ActivityStore,
} from "../src/activity-log.js"
import {
  ChannelAdministrationService,
  logicalChannelNameKey,
  normalizeChannelCreationRequest,
  type ChannelAdministrationServiceOptions,
  type ChannelCreationRequest,
  type GuildScaffoldChannelCreationRequest,
} from "../src/channel-administration-service.js"
import { DISCORD_CHANNEL_TYPES } from "../src/constants.js"
import {
  ChannelCreationExecutionError,
  ChannelCreationOperationConflictError,
  ChannelCreationPlanChangedError,
  DiscordApiError,
} from "../src/errors.js"
import type { GuildScaffoldAuthority } from "../src/guild-scaffold-authority.js"
import { GUILD_SCAFFOLD_AUTHORITY } from "../src/guild-scaffold-authority.js"
import type { CreateGuildChannelInput, DiscordGuildEmojiEligibility } from "../src/discord-client.js"
import type {
  OperationReceipt,
  OperationReservation,
  OperationStore,
} from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ScopePolicy } from "../src/policy.js"
import type {
  DiscordChannel,
  DiscordGuildMember,
  DiscordRole,
} from "../src/types.js"

const GUILD_ID = "100000000000000001"
const BOT_ID = "200000000000000001"
const OWNER_ID = "300000000000000001"
const BOT_ROLE_ID = "400000000000000001"
const CATEGORY_ID = "500000000000000001"
const CREATED_CHANNEL_ID = "600000000000000001"
const AUDIT_REASON = "Reviewed support channel creation"
const OPERATION_KEY = "channel-create-operation-0001"
const NOW = "2026-08-20T00:00:00.000Z"

test("logical channel name keys collapse separators and trim their boundaries", () => {
  assert.equal(logicalChannelNameKey(" _Customer---Help_ "), "customer-help")
  assert.equal(logicalChannelNameKey("---"), "")
  assert.equal(logicalChannelNameKey("Customer-Help"), "customer-help")
  assert.equal(
    logicalChannelNameKey(`alpha${"-".repeat(100_000)}omega`),
    "alpha-omega",
  )
})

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

function category(overrides: Partial<DiscordChannel> = {}): DiscordChannel {
  return {
    guild_id: GUILD_ID,
    id: CATEGORY_ID,
    name: "Support",
    parent_id: null,
    permission_overwrites: [],
    position: 0,
    type: DISCORD_CHANNEL_TYPES.category,
    ...overrides,
  }
}

function createdChannel(overrides: Partial<DiscordChannel> = {}): DiscordChannel {
  return {
    default_auto_archive_duration: 1_440,
    guild_id: GUILD_ID,
    id: CREATED_CHANNEL_ID,
    name: "customer-help",
    nsfw: false,
    parent_id: CATEGORY_ID,
    permission_overwrites: [],
    position: 1,
    rate_limit_per_user: 0,
    topic: "Private support queue",
    type: DISCORD_CHANNEL_TYPES.text,
    ...overrides,
  }
}

function request(overrides: Partial<ChannelCreationRequest> = {}): ChannelCreationRequest {
  return {
    auditReason: AUDIT_REASON,
    guildId: GUILD_ID,
    kind: "text",
    name: "customer-help",
    operationKey: OPERATION_KEY,
    parentId: CATEGORY_ID,
    topic: "Private support queue",
    ...overrides,
  }
}

function requestWithoutTopic(kind: ChannelCreationRequest["kind"]): ChannelCreationRequest {
  const result = request({ kind })
  delete result.topic
  return result
}

function policy(options: { enabled?: boolean; guildIds?: readonly string[] } = {}): ScopePolicy {
  return new ScopePolicy({
    adminGuildIds: new Set(),
    allowedChannelIds: new Set(),
    allowedGuildIds: new Set([GUILD_ID]),
    allowAdministration: false,
    allowChannelCreation: options.enabled ?? true,
    allowDeletions: false,
    allowInteractions: false,
    channelCreationGuildIds: new Set(options.guildIds || [GUILD_ID]),
    deleteChannelIds: new Set(),
    interactionChannelIds: new Set(),
    interactionMaxWritesPerMinute: 10,
    interactionMinWriteIntervalMs: 500,
    mentionUserIds: new Set(),
    protectedUserIds: new Set(),
  })
}

class MemoryOperationStore implements OperationStore {
  finishFailure: unknown
  readonly events: string[]
  receipt: OperationReceipt | undefined

  constructor(events: string[]) {
    this.events = events
  }

  async finish(receipt: OperationReceipt): Promise<void> {
    this.events.push(`operation:${receipt.status}`)
    if (this.finishFailure) throw this.finishFailure
    this.receipt = receipt
  }

  async get(): Promise<OperationReceipt | undefined> {
    return this.receipt
  }

  async reserve(receipt: OperationReceipt): Promise<OperationReservation> {
    this.events.push("operation:reserve")
    if (this.receipt) return { created: false, receipt: this.receipt }
    this.receipt = receipt
    return { created: true, receipt }
  }
}

interface FixtureState {
  activityFailureAt: number | null
  addCreatedToChannels: boolean
  botMember: DiscordGuildMember
  channels: DiscordChannel[]
  createError: unknown
  createGate: Promise<void> | null
  createStarted: (() => void) | null
  created: DiscordChannel
  guildId: string
  guildName: string
  guildFeatures: string[] | undefined
  guildPremiumTier: number | undefined
  voiceRegions: Array<{ id: string; name: string; custom: boolean; deprecated: boolean; optimal: boolean; unknownFieldCount: number }>
  ownerId: string
  readback: DiscordChannel
  readbackError: unknown
  roles: DiscordRole[]
  emojis: DiscordGuildEmojiEligibility[]
  pendingEffect: (() => void | Promise<void>) | null
}

function fixture(options: {
  policy?: ScopePolicy
  state?: Partial<FixtureState>
} = {}) {
  const permissions = DISCORD_PERMISSIONS.MANAGE_CHANNELS
    | DISCORD_PERMISSIONS.VIEW_CHANNEL
  const state: FixtureState = {
    activityFailureAt: null,
    emojis: [],
    pendingEffect: null,
    addCreatedToChannels: false,
    botMember: {
      roles: [BOT_ROLE_ID],
      user: { bot: true, id: BOT_ID, username: "connector" },
    },
    channels: [category()],
    createError: undefined,
    createGate: null,
    createStarted: null,
    created: createdChannel(),
    guildId: GUILD_ID,
    guildName: "Private Guild Name",
    guildFeatures: ["COMMUNITY", "NEWS"],
    guildPremiumTier: 0,
    voiceRegions: [{ id: "us-central", custom: false, deprecated: false, optimal: true, name: "US Central", unknownFieldCount: 0 }],
    ownerId: OWNER_ID,
    readback: createdChannel(),
    readbackError: undefined,
    roles: [
      role(GUILD_ID, permissions, 0),
      role(BOT_ROLE_ID, 0n, 10),
    ],
    ...options.state,
  }
  const activities: ActivityEntry[] = []
  const events: string[] = []
  let activityCalls = 0
  const activityStore: ActivityStore = {
    async append(entry) {
      activityCalls += 1
      events.push(`activity:${entry.status}`)
      if (state.activityFailureAt === activityCalls) {
        throw new Error("activity unavailable")
      }
      activities.push(entry)
      if (entry.status === "pending") await state.pendingEffect?.()
    },
    async list() {
      return { entries: activities, file: "/memory/activity.jsonl", skippedLines: 0 }
    },
  }
  const operationStore = new MemoryOperationStore(events)
  const createInputs: CreateGuildChannelInput[] = []
  const client: ChannelAdministrationServiceOptions["client"] = {
    async createGuildChannel(_guildId, _input, _reason) {
      createInputs.push(_input)
      events.push("write:create")
      state.createStarted?.()
      if (state.createGate) await state.createGate
      if (state.createError) throw state.createError
      if (
        state.addCreatedToChannels
        && !state.channels.some((channel) => channel.id === state.created.id)
      ) {
        state.channels.push(state.created)
      }
      return state.created
    },
    async getChannel() {
      events.push("read:created")
      if (state.readbackError) throw state.readbackError
      return state.readback
    },
    async getGuild() {
      events.push("read:guild")
      return {
        id: state.guildId,
        name: state.guildName,
        ...(state.guildFeatures === undefined ? {} : { features: state.guildFeatures }),
        owner_id: state.ownerId,
        ...(state.guildPremiumTier === undefined ? {} : { premium_tier: state.guildPremiumTier }),
      }
    },
    async getGuildChannels() {
      events.push("read:channels")
      return state.channels
    },
    async getGuildMember() {
      events.push("read:member")
      return state.botMember
    },
    async listGuildEmojiEligibility(guildId) {
      assert.equal(guildId, GUILD_ID)
      events.push("read:emojis")
      return state.emojis
    },
    async listGuildVoiceRegions() {
      return state.voiceRegions
    },
    async getGuildRoles() {
      events.push("read:roles")
      return state.roles
    },
  }
  const service = new ChannelAdministrationService({
    activityStore,
    client,
    clock: () => new Date(NOW),
    operationStore,
    planKey: new Uint8Array(32).fill(7),
    policy: options.policy || policy(),
    randomId: () => "activity-0001",
  })
  return {
    activityStore,
    activities,
    client,
    createInputs,
    events,
    operationStore,
    service,
    state,
  }
}

function siblingService(
  target: ReturnType<typeof fixture>,
  operationStore: OperationStore,
): ChannelAdministrationService {
  return new ChannelAdministrationService({
    activityStore: target.activityStore,
    client: target.client,
    clock: () => new Date(NOW),
    operationStore,
    planKey: new Uint8Array(32).fill(7),
    policy: policy(),
    randomId: () => "activity-sibling",
  })
}

function executionResult(error: unknown): Record<string, unknown> {
  assert.ok(error instanceof ChannelCreationExecutionError)
  assert.ok(error.result && typeof error.result === "object")
  return error.result as Record<string, unknown>
}

test("channel creation normalization is exact, type-specific, and content bounded", () => {
  const normalized = normalizeChannelCreationRequest(request())
  assert.deepEqual(normalized, {
    auditReason: AUDIT_REASON,
    defaultAutoArchiveDuration: 1_440,
    guildId: GUILD_ID,
    kind: "text",
    name: "customer-help",
    nsfw: false,
    operationKey: OPERATION_KEY,
    operationKeyHash: normalized.operationKeyHash,
    parentId: CATEGORY_ID,
    rateLimitPerUser: 0,
    topic: "Private support queue",
  })
  assert.match(normalized.operationKeyHash, /^sha256:[a-f0-9]{64}$/)
  assert.throws(
    () => normalizeChannelCreationRequest(request({ kind: "category" })),
    /does not accept/,
  )
  assert.throws(
    () => normalizeChannelCreationRequest(request({ name: " customer-help" })),
    /surrounding whitespace/,
  )
  assert.throws(
    () => normalizeChannelCreationRequest(request({ topic: "private\u0000topic" })),
    /unsupported controls/,
  )
  assert.throws(
    () => normalizeChannelCreationRequest(request({ rateLimitPerUser: 21_601 })),
    /between 0 and 21600/,
  )
  assert.throws(
    () => normalizeChannelCreationRequest(request({ defaultAutoArchiveDuration: 30 })),
    /not supported/,
  )
})

for (const [kind, type, voice] of [
  ["announcement", 5, false],
  ["media", 16, false],
  ["stage", 13, true],
  ["voice", 2, true],
] as const) {
  test(`standalone ${kind} creation sends type-specific fields and verifies one write`, async () => {
    const targetRequest = requestWithoutTopic(kind)
    const observed = createdChannel({
      topic: null,
      type,
    })
    if (voice) delete observed.default_auto_archive_duration
    if (kind === "announcement") delete observed.rate_limit_per_user
    const target = fixture({ state: { created: observed, readback: observed } })
    const plan = await target.service.plan(BOT_ID, targetRequest)
    const result = await target.service.execute(BOT_ID, targetRequest, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.observed.type, type)
    assert.deepEqual(target.createInputs, [{
      ...(voice ? {} : { defaultAutoArchiveDuration: 1_440 }),
      name: "customer-help",
      ...(kind === "media" ? {} : { nsfw: false }),
      parentId: CATEGORY_ID,
      ...(kind === "announcement" ? {} : { rateLimitPerUser: 0 }),
      ...(voice ? {} : { topic: null }),
      type,
    }])
    assert.deepEqual(target.events.filter((event) => event === "write:create"), ["write:create"])
    assert.equal(JSON.stringify(target.activities).includes("customer-help"), false)
  })

  test(`standalone ${kind} creation cannot use internal scaffold authority`, async () => {
    const target = fixture()
    const targetRequest = requestWithoutTopic(kind)
    await assert.rejects(
      target.service.planForGuildScaffold(
        GUILD_SCAFFOLD_AUTHORITY, BOT_ID, targetRequest as GuildScaffoldChannelCreationRequest,
      ),
      /scaffold.*(?:kind|type)/u,
    )
    await assert.rejects(
      target.service.executeForGuildScaffold(
        GUILD_SCAFFOLD_AUTHORITY, BOT_ID,
        targetRequest as GuildScaffoldChannelCreationRequest, "a".repeat(64),
      ),
      /scaffold.*(?:kind|type)/u,
    )
    assert.deepEqual(target.events, [])
  })
}

test("voice and Stage creation reject topic and thread-only fields", () => {
  for (const kind of ["voice", "stage"] as const) {
    for (const fields of [{ topic: "not a voice field" }, { defaultAutoArchiveDuration: 1_440 }]) {
      assert.throws(
        () => normalizeChannelCreationRequest({ ...requestWithoutTopic(kind), ...fields }),
        /voice|Stage|topic|archive/u,
      )
    }
  }
})

test("standalone voice creation reviews selected settings and verifies their exact readback", async () => {
  const selected = {
    bitrate: 64_000, rtcRegion: null, userLimit: 12, videoQualityMode: "full" as const,
  }
  const input = { ...requestWithoutTopic("voice"), voiceSettings: selected }
  const channel = createdChannel({
    bitrate: 64_000, default_auto_archive_duration: null, rtc_region: null,
    topic: null, type: DISCORD_CHANNEL_TYPES.voice, user_limit: 12, video_quality_mode: 2,
  })
  const { createInputs, service } = fixture({ state: { created: channel, readback: channel } })
  const plan = await service.plan(BOT_ID, input)
  assert.deepEqual(plan.target.voiceSettings, selected)
  const result = await service.execute(BOT_ID, input, plan.digest)
  assert.equal(result.status, "completed")
  assert.deepEqual(result.observed.voiceSettings, selected)
  assert.deepEqual(createInputs[0], {
    bitrate: 64_000, name: input.name, nsfw: false, parentId: CATEGORY_ID,
    rateLimitPerUser: 0, rtcRegion: null, type: 2, userLimit: 12, videoQualityMode: 2,
  })
})

test("standalone voice settings cannot enter non-voice or scaffold creation", async () => {
  for (const kind of ["text", "forum", "media", "announcement", "category"] as const) {
    const input = { ...requestWithoutTopic(kind), voiceSettings: { userLimit: 3 } }
    assert.throws(() => normalizeChannelCreationRequest(input), /voice|Stage/)
  }
  const { service } = fixture()
  await assert.rejects(() => service.planForGuildScaffold(
    GUILD_SCAFFOLD_AUTHORITY, BOT_ID,
    { ...request(), voiceSettings: { userLimit: 3 } } as GuildScaffoldChannelCreationRequest,
  ), /voice|Stage/)
})

test("voice creation limits and region availability are refreshed before writes", async () => {
  const { state, service, createInputs } = fixture()
  const input = {
    ...requestWithoutTopic("voice"),
    voiceSettings: { bitrate: 128_000, rtcRegion: "us-central" },
  }
  await assert.rejects(() => service.plan(BOT_ID, input))
  state.guildPremiumTier = 1
  const plan = await service.plan(BOT_ID, input)
  assert.ok(JSON.stringify(plan.voiceSettingsEvidence).includes("us-central"))
  assert.ok(!JSON.stringify(plan.voiceSettingsEvidence).includes("US Central"))
  state.voiceRegions[0]!.deprecated = true
  await assert.rejects(() => service.execute(BOT_ID, input, plan.digest), ChannelCreationPlanChangedError)
  assert.equal(createInputs.length, 0)
})

test("voice creation does not accept missing selected settings as a matching no-op", async () => {
  const existing = createdChannel({
    type: DISCORD_CHANNEL_TYPES.voice, topic: null, default_auto_archive_duration: null,
  })
  const { service } = fixture({ state: { channels: [category(), existing] } })
  await assert.rejects(() => service.plan(BOT_ID, {
    ...requestWithoutTopic("voice"), voiceSettings: { userLimit: 3 },
  }), /conflict/)
})

test("voice creation independently verifies every selected setting", async () => {
  const channel = createdChannel({
    type: DISCORD_CHANNEL_TYPES.voice, topic: null, default_auto_archive_duration: null, user_limit: 12,
  })
  const readback = { ...channel }
  delete readback.user_limit
  const { service, createInputs } = fixture({ state: { created: channel, readback } })
  const input = { ...requestWithoutTopic("voice"), voiceSettings: { userLimit: 12 } }
  const plan = await service.plan(BOT_ID, input)
  const result = await service.execute(BOT_ID, input, plan.digest)
  assert.equal(result.status, "completed-with-drift")
  assert.equal(createInputs.length, 1)
})

test("voice creation cannot hide a mismatched create response behind a matching GET", async () => {
  const channel = createdChannel({
    type: DISCORD_CHANNEL_TYPES.voice, topic: null, default_auto_archive_duration: null,
  })
  const readback = { ...channel, user_limit: 12 }
  const { service, createInputs } = fixture({ state: { created: channel, readback } })
  const input = { ...requestWithoutTopic("voice"), voiceSettings: { userLimit: 12 } }
  const plan = await service.plan(BOT_ID, input)
  const result = await service.execute(BOT_ID, input, plan.digest)
  assert.equal(result.status, "completed-with-drift")
  assert.equal(result.responseMatched, false)
  assert.equal(result.readbackMatched, true)
  assert.equal(createInputs.length, 1)
})

test("standalone announcement and media creation reject unsupported create fields", () => {
  assert.throws(
    () => normalizeChannelCreationRequest(request({
      kind: "announcement" as ChannelCreationRequest["kind"], rateLimitPerUser: 1,
    })),
    /announcement.*slowmode/u,
  )
  assert.throws(
    () => normalizeChannelCreationRequest(request({
      kind: "media" as ChannelCreationRequest["kind"], nsfw: true,
    })),
    /media.*NSFW/u,
  )
})

test("feature-gated channel creation rejects missing, malformed, and changed evidence", async () => {
  for (const kind of ["announcement", "stage"] as const) {
    const targetRequest = requestWithoutTopic(kind)
    for (const guildFeatures of [undefined, [], ["NEWS", "NEWS"], ["\u0000"]]) {
      const target = fixture({ state: { guildFeatures } })
      await assert.rejects(() => target.service.plan(BOT_ID, targetRequest), /feature|NEWS|COMMUNITY/u)
      assert.equal(target.createInputs.length, 0)
    }
    const target = fixture()
    const plan = await target.service.plan(BOT_ID, targetRequest)
    target.state.guildFeatures = []
    await assert.rejects(
      () => target.service.execute(BOT_ID, targetRequest, plan.digest),
      ChannelCreationPlanChangedError,
    )
    assert.equal(target.createInputs.length, 0)
  }
})

test("channel creation rejects forged guild scaffold authority", async () => {
  const target = fixture()
  await assert.rejects(
    target.service.planForGuildScaffold(
      {} as GuildScaffoldAuthority,
      BOT_ID,
      { ...request(), kind: "text" },
    ),
    /scaffold authority is invalid/,
  )
  assert.deepEqual(target.events, [])
})

test("channel creation plans bind live evidence and return an exact current no-op", async () => {
  const plannedFixture = fixture()
  const first = await plannedFixture.service.plan(BOT_ID, request())
  const second = await plannedFixture.service.plan(BOT_ID, request())

  assert.equal(first.status, "planned")
  assert.equal(first.action, "create")
  assert.equal(first.digest, second.digest)
  assert.equal(first.parent?.id, CATEGORY_ID)
  assert.equal(first.permission.guildManageChannels, true)
  assert.equal(first.permission.parentViewChannel, true)
  assert.match(first.warnings.join(" "), /visibility-bounded/)

  const currentFixture = fixture({ state: { channels: [category(), createdChannel()] } })
  const current = await currentFixture.service.plan(BOT_ID, request())
  const result = await currentFixture.service.execute(BOT_ID, request(), current.digest)

  assert.equal(current.status, "already-current")
  assert.equal(result.status, "already-current")
  assert.equal(result.channelId, CREATED_CHANNEL_ID)
  assert.equal(result.activityId, null)
  assert.equal(currentFixture.events.includes("write:create"), false)
  assert.equal(currentFixture.operationStore.receipt, undefined)

  const administratorFixture = fixture({
    state: {
      roles: [
        role(GUILD_ID, DISCORD_PERMISSIONS.ADMINISTRATOR, 0),
        role(BOT_ROLE_ID, 0n, 10),
      ],
    },
  })
  const administratorPlan = await administratorFixture.service.plan(BOT_ID, request())
  assert.equal(administratorPlan.permission.botAdministrator, true)
  assert.match(administratorPlan.warnings.join(" "), /has ADMINISTRATOR/)
})

test("channel creation planning fails closed on conflicts, capacity, and incomplete permissions", async () => {
  await assert.rejects(
    () => fixture({
      state: {
        channels: [category(), createdChannel({ name: "Customer Help" })],
      },
    }).service.plan(BOT_ID, request()),
    /conflicts with an existing channel/,
  )
  await assert.rejects(
    () => fixture({
      state: {
        channels: [
          category(),
          createdChannel({ type: DISCORD_CHANNEL_TYPES.forum }),
        ],
      },
    }).service.plan(BOT_ID, request()),
    /conflicts with an existing channel/,
  )
  await assert.rejects(
    () => fixture({
      state: {
        channels: [
          category(),
          createdChannel(),
          createdChannel({ id: "600000000000000002" }),
        ],
      },
    }).service.plan(BOT_ID, request()),
    /ambiguous/,
  )
  const manyChannels = Array.from({ length: 500 }, (_, index) => ({
    guild_id: GUILD_ID,
    id: String(700_000_000_000_000_000n + BigInt(index)),
    name: `other-${index}`,
    parent_id: null,
    type: DISCORD_CHANNEL_TYPES.voice,
  }))
  const uncategorizedRequest = request()
  delete uncategorizedRequest.parentId
  await assert.rejects(
    () => fixture({ state: { channels: manyChannels } }).service.plan(
      BOT_ID,
      uncategorizedRequest,
    ),
    /500-channel limit/,
  )
  await assert.rejects(
    () => fixture({
      state: {
        roles: [
          role(GUILD_ID, DISCORD_PERMISSIONS.VIEW_CHANNEL, 0),
          role(BOT_ROLE_ID, 0n, 10),
        ],
      },
    }).service.plan(BOT_ID, request()),
    /lacks guild-level MANAGE_CHANNELS/,
  )
  const incompleteParent = category()
  delete incompleteParent.permission_overwrites
  await assert.rejects(
    () => fixture({
      state: { channels: [incompleteParent] },
    }).service.plan(BOT_ID, request()),
    /parent permission evidence is incomplete/,
  )
  const fullCategory = Array.from({ length: 50 }, (_, index) => ({
    guild_id: GUILD_ID,
    id: String(800_000_000_000_000_000n + BigInt(index)),
    name: `child-${index}`,
    parent_id: CATEGORY_ID,
    type: DISCORD_CHANNEL_TYPES.voice,
  }))
  await assert.rejects(
    () => fixture({
      state: { channels: [category(), ...fullCategory] },
    }).service.plan(BOT_ID, request()),
    /50-channel limit/,
  )
  await assert.rejects(
    () => fixture({ state: { guildName: "" } }).service.plan(BOT_ID, request()),
    /incomplete or mismatched channel-creation guild evidence/,
  )
  const missingGuildIdentity = category()
  delete missingGuildIdentity.guild_id
  await assert.rejects(
    () => fixture({
      state: { channels: [missingGuildIdentity] },
    }).service.plan(BOT_ID, request()),
    /invalid or mismatched guild channel evidence/,
  )
  await assert.rejects(
    () => fixture({
      state: { channels: [category({ id: 500_000_000_000_000_001 as never })] },
    }).service.plan(BOT_ID, request()),
    /invalid or mismatched guild channel evidence/,
  )
})

test("channel creation policy is independently disabled and exact-guild scoped", async () => {
  await assert.rejects(
    () => fixture({ policy: policy({ enabled: false }) }).service.plan(BOT_ID, request()),
    /creation is disabled/,
  )
  await assert.rejects(
    () => fixture({ policy: policy({ guildIds: ["999"] }) }).service.plan(BOT_ID, request()),
    /outside the channel creation scope/,
  )
})

test("channel creation reserves, journals, writes once, and stores no Discord content", async () => {
  const target = fixture()
  const plan = await target.service.plan(BOT_ID, request())
  const result = await target.service.execute(BOT_ID, request(), plan.digest)

  assert.equal(result.status, "completed")
  assert.equal(result.channelId, CREATED_CHANNEL_ID)
  assert.deepEqual(
    target.events.filter((event) => (
      event.startsWith("operation:")
      || event.startsWith("activity:")
      || event === "write:create"
    )),
    [
      "operation:reserve",
      "activity:pending",
      "write:create",
      "operation:completed",
      "activity:completed",
    ],
  )
  assert.equal(target.activities.length, 2)
  const persisted = JSON.stringify({
    activities: target.activities,
    receipt: target.operationStore.receipt,
  })
  assert.doesNotMatch(
    persisted,
    /customer-help|Private support queue|Reviewed support|channel-create-operation-0001/,
  )
  assert.match(persisted, /600000000000000001/)
})

test("channel creation refuses changed plans and spent operation keys before writing", async () => {
  const changed = fixture()
  const plan = await changed.service.plan(BOT_ID, request())
  changed.state.channels.push({
    guild_id: GUILD_ID,
    id: "700000000000000001",
    name: "unrelated",
    parent_id: null,
    type: DISCORD_CHANNEL_TYPES.voice,
  })
  await assert.rejects(
    () => changed.service.execute(BOT_ID, request(), plan.digest),
    ChannelCreationPlanChangedError,
  )
  assert.equal(changed.events.includes("write:create"), false)

  const spent = fixture()
  const spentPlan = await spent.service.plan(BOT_ID, request())
  spent.operationStore.receipt = {
    activityId: "prior-activity",
    error: null,
    guildId: GUILD_ID,
    kind: "channel-creation",
    operationKeyHash: spentPlan.operationKeyHash,
    planDigest: spentPlan.digest,
    resourceId: null,
    schemaVersion: 1,
    status: "pending",
    timestamp: NOW,
    verification: null,
  }
  await assert.rejects(
    () => spent.service.execute(BOT_ID, request(), spentPlan.digest),
    ChannelCreationOperationConflictError,
  )
  assert.equal(spent.events.includes("write:create"), false)
})

test("channel creation serializes concurrent logical targets across operation keys", async () => {
  let releaseCreate: () => void = () => undefined
  let markCreateStarted: () => void = () => undefined
  const createGate = new Promise<void>((resolve) => {
    releaseCreate = resolve
  })
  const createStarted = new Promise<void>((resolve) => {
    markCreateStarted = resolve
  })
  const target = fixture({
    state: {
      addCreatedToChannels: true,
      createGate,
      createStarted: markCreateStarted,
    },
  })
  const siblingStore = new MemoryOperationStore(target.events)
  const sibling = siblingService(target, siblingStore)
  const firstRequest = request({ operationKey: "channel-create-concurrent-0001" })
  const secondRequest = request({ operationKey: "channel-create-concurrent-0002" })
  const firstPlan = await target.service.plan(BOT_ID, firstRequest)
  const secondPlan = await sibling.plan(BOT_ID, secondRequest)
  const firstExecution = target.service.execute(BOT_ID, firstRequest, firstPlan.digest)
  await createStarted
  const secondExecution = assert.rejects(
    () => sibling.execute(BOT_ID, secondRequest, secondPlan.digest),
    ChannelCreationPlanChangedError,
  )
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(target.events.filter((event) => event === "write:create").length, 1)
  releaseCreate()
  assert.equal((await firstExecution).status, "completed")
  await secondExecution
  assert.equal(target.events.filter((event) => event === "write:create").length, 1)
  assert.equal(siblingStore.receipt, undefined)
})

test("channel creation blocks a queued logical target after an uncertain write", async () => {
  let releaseCreate: () => void = () => undefined
  let markCreateStarted: () => void = () => undefined
  const createGate = new Promise<void>((resolve) => {
    releaseCreate = resolve
  })
  const createStarted = new Promise<void>((resolve) => {
    markCreateStarted = resolve
  })
  const target = fixture({
    state: {
      createGate,
      createStarted: markCreateStarted,
      readbackError: new Error("network unavailable"),
    },
  })
  const siblingStore = new MemoryOperationStore(target.events)
  const sibling = siblingService(target, siblingStore)
  const firstRequest = request({ operationKey: "channel-create-uncertain-0001" })
  const secondRequest = request({ operationKey: "channel-create-uncertain-0002" })
  const firstPlan = await target.service.plan(BOT_ID, firstRequest)
  const secondPlan = await sibling.plan(BOT_ID, secondRequest)
  const firstExecution = assert.rejects(
    () => target.service.execute(BOT_ID, firstRequest, firstPlan.digest),
    (error) => {
      assert.equal(executionResult(error).status, "uncertain")
      return true
    },
  )
  await createStarted
  const secondExecution = assert.rejects(
    () => sibling.execute(BOT_ID, secondRequest, secondPlan.digest),
    (error) => {
      assert.equal(executionResult(error).status, "blocked-prior-uncertain")
      return true
    },
  )
  releaseCreate()
  await Promise.all([firstExecution, secondExecution])
  assert.equal(target.events.filter((event) => event === "write:create").length, 1)
  assert.equal(siblingStore.receipt, undefined)
})

test("channel creation blocks the write when pending activity fails", async () => {
  const target = fixture({ state: { activityFailureAt: 1 } })
  const plan = await target.service.plan(BOT_ID, request())

  await assert.rejects(
    () => target.service.execute(BOT_ID, request(), plan.digest),
    (error) => {
      const result = executionResult(error)
      assert.equal(result.status, "blocked-audit-failed")
      return true
    },
  )
  assert.equal(target.events.includes("write:create"), false)
  assert.equal(target.operationStore.receipt?.status, "failed")
})

test("channel creation distinguishes known Discord rejection from uncertain outcomes", async () => {
  const known = fixture({
    state: {
      createError: new DiscordApiError({
        code: 50013,
        message: "Discord API POST returned 403: Missing Permissions",
        method: "POST",
        route: `/guilds/${GUILD_ID}/channels`,
        status: 403,
      }),
    },
  })
  const knownPlan = await known.service.plan(BOT_ID, request())
  await assert.rejects(
    () => known.service.execute(BOT_ID, request(), knownPlan.digest),
    (error) => {
      assert.equal(executionResult(error).status, "failed")
      return true
    },
  )
  assert.equal(known.operationStore.receipt?.status, "failed")

  const uncertain = fixture({ state: { readbackError: new Error("network unavailable") } })
  const uncertainPlan = await uncertain.service.plan(BOT_ID, request())
  await assert.rejects(
    () => uncertain.service.execute(BOT_ID, request(), uncertainPlan.digest),
    (error) => {
      const result = executionResult(error)
      assert.equal(result.status, "uncertain")
      assert.equal(result.channelId, CREATED_CHANNEL_ID)
      return true
    },
  )
  assert.equal(uncertain.operationStore.receipt?.status, "uncertain")
  assert.equal(uncertain.operationStore.receipt?.resourceId, CREATED_CHANNEL_ID)

  const mismatchedReadback = fixture({
    state: {
      readback: createdChannel({ id: "600000000000000002" }),
    },
  })
  const mismatchedPlan = await mismatchedReadback.service.plan(BOT_ID, request())
  await assert.rejects(
    () => mismatchedReadback.service.execute(BOT_ID, request(), mismatchedPlan.digest),
    (error) => {
      const result = executionResult(error)
      assert.equal(result.status, "uncertain")
      assert.equal(result.channelId, CREATED_CHANNEL_ID)
      return true
    },
  )
  assert.equal(mismatchedReadback.operationStore.receipt?.status, "uncertain")

  const malformedReadback = fixture({
    state: {
      readback: createdChannel({ nsfw: "false" as never }),
    },
  })
  const malformedPlan = await malformedReadback.service.plan(BOT_ID, request())
  await assert.rejects(
    () => malformedReadback.service.execute(BOT_ID, request(), malformedPlan.digest),
    (error) => {
      assert.equal(executionResult(error).status, "uncertain")
      return true
    },
  )
  assert.equal(malformedReadback.operationStore.receipt?.status, "uncertain")

  const malformedCreated = fixture({
    state: {
      created: createdChannel({ id: 600_000_000_000_000_001 as never }),
    },
  })
  const malformedCreatedPlan = await malformedCreated.service.plan(BOT_ID, request())
  await assert.rejects(
    () => malformedCreated.service.execute(BOT_ID, request(), malformedCreatedPlan.digest),
    (error) => {
      const result = executionResult(error)
      assert.equal(result.status, "uncertain")
      assert.equal(result.channelId, null)
      return true
    },
  )
  assert.equal(malformedCreated.operationStore.receipt?.resourceId, null)
  assert.equal(malformedCreated.events.includes("read:created"), false)
})

test("channel creation reports verified server drift without retrying or rolling back", async () => {
  const target = fixture({
    state: { readback: createdChannel({ name: "customer-help-normalized" }) },
  })
  const plan = await target.service.plan(BOT_ID, request())
  const result = await target.service.execute(BOT_ID, request(), plan.digest)

  assert.equal(result.status, "completed-with-drift")
  assert.equal(result.observed.name, "customer-help-normalized")
  assert.equal(target.operationStore.receipt?.status, "completed")
  assert.equal(target.operationStore.receipt?.verification, "drift")
  assert.equal(target.events.filter((event) => event === "write:create").length, 1)
})

test("channel creation reports completed local record failures with the known channel ID", async () => {
  const receiptFailure = fixture()
  receiptFailure.operationStore.finishFailure = new Error("receipt unavailable")
  const receiptPlan = await receiptFailure.service.plan(BOT_ID, request())
  await assert.rejects(
    () => receiptFailure.service.execute(BOT_ID, request(), receiptPlan.digest),
    (error) => {
      const result = executionResult(error)
      assert.equal(result.status, "completed-operation-record-failed")
      assert.equal(result.channelId, CREATED_CHANNEL_ID)
      return true
    },
  )

  const auditFailure = fixture({ state: { activityFailureAt: 2 } })
  const auditPlan = await auditFailure.service.plan(BOT_ID, request())
  await assert.rejects(
    () => auditFailure.service.execute(BOT_ID, request(), auditPlan.digest),
    (error) => {
      const result = executionResult(error)
      assert.equal(result.status, "completed-audit-failed")
      assert.equal(result.channelId, CREATED_CHANNEL_ID)
      return true
    },
  )
  assert.equal(auditFailure.operationStore.receipt?.status, "completed")
})

const INITIAL_TAG_ID = "710000000000000001"
const INITIAL_EMOJI_ID = "810000000000000001"
function initialForumRequest(kind: "forum" | "media" = "forum"): ChannelCreationRequest {
  return request({ kind, forumSettings: {
    availableTags: [{ name: "Support", moderated: false, emoji: null }],
    defaultReactionEmoji: null,
    defaultSortOrder: "creation-date",
    ...(kind === "forum" ? { defaultForumLayout: "list" as const } : {}),
    defaultThreadRateLimitPerUser: 0,
    defaultTagFilter: "match-all",
    requireTag: true,
  } })
}
function initialForumChannel(kind: "forum" | "media" = "forum"): DiscordChannel {
  return createdChannel({
    type: kind === "forum" ? DISCORD_CHANNEL_TYPES.forum : DISCORD_CHANNEL_TYPES.media,
    flags: 16,
    available_tags: [{ id: INITIAL_TAG_ID, name: "Support", moderated: false, emoji_id: null, emoji_name: null }],
    default_reaction_emoji: null,
    default_sort_order: 1,
    ...(kind === "forum" ? { default_forum_layout: 1 } : {}),
    default_thread_rate_limit_per_user: 0,
    default_tag_setting: "match_all",
  })
}

test("standalone initial forum/media settings are selected atomically and independently verified", async () => {
  for (const kind of ["forum", "media"] as const) {
    const target = fixture({ state: { created: initialForumChannel(kind), readback: initialForumChannel(kind) } })
    const input = initialForumRequest(kind)
    const plan = await target.service.plan(BOT_ID, input)
    assert.deepEqual(plan.target.forumSettings, input.forumSettings)
    const result = await target.service.execute(BOT_ID, input, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.observed.forumSettings?.availableTags?.[0]?.id, INITIAL_TAG_ID)
    assert.equal(target.createInputs.length, 1)
    assert.deepEqual(target.createInputs[0]?.availableTags, [{ name: "Support", moderated: false, emojiId: null, emojiName: null }])
    assert.equal(target.createInputs[0]?.defaultTagSetting, "match_all")
    assert.equal(target.createInputs[0]?.flags, 16)
    assert.equal(target.events.includes("read:emojis"), false)
    assert.doesNotMatch(JSON.stringify([target.activities, target.operationStore.receipt]), /Support|Private support queue|Reviewed support/u)
  }
})

test("initial forum settings cannot enter unrelated kinds or scaffold authority", async () => {
  for (const kind of ["text", "category", "voice", "stage", "announcement"] as const) {
    assert.throws(() => normalizeChannelCreationRequest(request({ kind, forumSettings: { defaultSortOrder: null } })))
  }
  const target = fixture()
  const forged = initialForumRequest() as GuildScaffoldChannelCreationRequest
  await assert.rejects(() => target.service.planForGuildScaffold(GUILD_SCAFFOLD_AUTHORITY, BOT_ID, forged), /forum settings|forumSettings/u)
  await assert.rejects(() => target.service.executeForGuildScaffold(GUILD_SCAFFOLD_AUTHORITY, BOT_ID, forged, "hmac-sha256:" + "0".repeat(64)), /forum settings|forumSettings/u)
})

test("new forum settings require complete Community evidence and media preserves eligibility qualification", async () => {
  for (const features of [undefined, [], ["COMMUNITY", "COMMUNITY"], new Array(1), ["COMMUNITY", "A".repeat(10_000)]]) {
    await assert.rejects(() => fixture({ state: { guildFeatures: features } }).service.plan(BOT_ID, initialForumRequest()))
  }
  const target = fixture({ state: { guildFeatures: [] } })
  assert.match((await target.service.plan(BOT_ID, initialForumRequest("media"))).warnings.join(" "), /media.*unverified|unverified.*media/iu)
})

test("initial selected custom emoji uses strict same-guild full eligibility and allows managed assets", async () => {
  const target = fixture({ state: { emojis: [{ id: INITIAL_EMOJI_ID, available: true, managed: true, roleIds: [BOT_ROLE_ID] }] } })
  const input = initialForumRequest()
  input.forumSettings = { defaultReactionEmoji: { emojiId: INITIAL_EMOJI_ID, emojiName: null } }
  const plan = await target.service.plan(BOT_ID, input)
  assert.equal(target.events.filter((event) => event === "read:emojis").length, 1)
  target.state.emojis[0]!.managed = false
  const changed = await target.service.plan(BOT_ID, input)
  assert.notEqual(changed.digest, plan.digest)
  for (const invalid of ["unavailable", "unknown-role", "restricted", "sparse", "extra"] as const) {
    const target = fixture({ state: { emojis: [{ id: INITIAL_EMOJI_ID, available: true, managed: true, roleIds: [] }] } })
    if (invalid === "unavailable") target.state.emojis[0]!.available = false
    if (invalid === "unknown-role") target.state.emojis[0]!.roleIds = [OWNER_ID]
    if (invalid === "restricted") target.state.emojis[0]!.roleIds = [CATEGORY_ID]
    if (invalid === "restricted") target.state.roles.push(role(CATEGORY_ID, 0n, 2))
    if (invalid === "sparse") target.state.emojis = new Array(1)
    if (invalid === "extra") Object.assign(target.state.emojis[0]!, { private: "not-projected" })
    await assert.rejects(() => target.service.plan(BOT_ID, input))
  }
})

test("initial partial desired no-op requires present evidence and binds full ordered tag IDs", async () => {
  const input = initialForumRequest()
  input.forumSettings = { defaultSortOrder: "creation-date" }
  const target = fixture({ state: { channels: [category(), initialForumChannel()] } })
  const plan = await target.service.plan(BOT_ID, input)
  assert.equal(plan.action, "none")
  const result = await target.service.execute(BOT_ID, input, plan.digest)
  assert.equal(result.status, "already-current")
  assert.equal(target.activities.length, 0)
  assert.equal(target.createInputs.length, 0)
  target.state.channels[1]!.available_tags![0]!.id = INITIAL_EMOJI_ID
  assert.notEqual((await target.service.plan(BOT_ID, input)).digest, plan.digest)
  delete target.state.channels[1]!.default_sort_order
  await assert.rejects(() => target.service.plan(BOT_ID, input), /conflicts/u)
})

test("initial forum settings repeat complete exact own-pending review before the single create", async () => {
  for (const changed of ["community", "permission", "capacity", "candidate", "receipt", "emoji"] as const) {
    const target = fixture({ state: { created: initialForumChannel(), readback: initialForumChannel(), emojis: [{ id: INITIAL_EMOJI_ID, available: true, managed: true, roleIds: [] }] } })
    const input = initialForumRequest()
    if (changed === "emoji") input.forumSettings!.defaultReactionEmoji = { emojiId: INITIAL_EMOJI_ID, emojiName: null }
    const plan = await target.service.plan(BOT_ID, input)
    target.state.pendingEffect = () => {
      if (changed === "community") target.state.guildFeatures = []
      if (changed === "permission") target.state.roles[0]!.permissions = "0"
      if (changed === "capacity") target.state.channels = Array.from({ length: 500 }, (_, index) => category({ id: `90000000000000${index.toString().padStart(4, "0")}` }))
      if (changed === "candidate") target.state.channels.push(initialForumChannel())
      if (changed === "receipt") target.operationStore.receipt!.activityId = "foreign-pending"
      if (changed === "emoji") target.state.emojis[0]!.available = false
    }
    await assert.rejects(() => target.service.execute(BOT_ID, input, plan.digest), (error: unknown) => executionResult(error).status === "failed")
    assert.equal(target.createInputs.length, 0)
  }
})

test("initial forum response and GET cannot hide missing settings, tag IDs/order or flags drift", async () => {
  for (const response of [true, false]) {
    for (const changed of ["missing", "tag-id", "tag-name", "flags", "reaction", "type"] as const) {
      const target = fixture({ state: { created: initialForumChannel(), readback: initialForumChannel() } })
      const input = initialForumRequest()
      const plan = await target.service.plan(BOT_ID, input)
      const channel = response ? target.state.created : target.state.readback
      if (changed === "missing") delete channel.default_sort_order
      if (changed === "tag-id") {
        if (response) channel.available_tags![0]!.id = INITIAL_EMOJI_ID
        else channel.available_tags![0]!.id = INITIAL_EMOJI_ID
      }
      if (changed === "tag-name") channel.available_tags![0]!.name = "Unexpected name"
      if (changed === "flags") channel.flags = response ? 0 : 16 + 2
      if (changed === "reaction") channel.default_reaction_emoji = { emoji_id: INITIAL_EMOJI_ID, emoji_name: null }
      if (changed === "type") channel.type = DISCORD_CHANNEL_TYPES.media
      await assert.rejects(() => target.service.execute(BOT_ID, input, plan.digest), (error: unknown) => executionResult(error).status === "uncertain")
      assert.equal(target.createInputs.length, 1)
    }
  }
})

test("initial custom tags/reaction share one fresh full managed eligibility proof", async () => {
  const channel = initialForumChannel()
  channel.available_tags![0]!.emoji_id = INITIAL_EMOJI_ID
  channel.default_reaction_emoji = { emoji_id: INITIAL_EMOJI_ID, emoji_name: null }
  const target = fixture({ state: { created: channel, readback: structuredClone(channel), emojis: [{ id: INITIAL_EMOJI_ID, available: true, managed: true, roleIds: [GUILD_ID] }] } })
  const input = initialForumRequest()
  input.forumSettings!.availableTags = [{ name: "Support", moderated: false, emoji: { emojiId: INITIAL_EMOJI_ID, emojiName: null } }]
  input.forumSettings!.defaultReactionEmoji = { emojiId: INITIAL_EMOJI_ID, emojiName: null }
  const plan = await target.service.plan(BOT_ID, input)
  assert.deepEqual(plan.forumEmojiEvidence?.selectedIds, [INITIAL_EMOJI_ID])
  const result = await target.service.execute(BOT_ID, input, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(target.events.filter((event) => event === "read:emojis").length, 3)
  assert.equal(target.createInputs.length, 1)
})

test("initial forum tags preserve assigned order and IDs, and reject incomplete success evidence", async () => {
  for (const changed of ["order", "emoji-missing", "tag-future", "reaction-missing", "duplicate-id", "flags-missing"] as const) {
    const channel = initialForumChannel()
    channel.available_tags!.push({ id: INITIAL_EMOJI_ID, name: "Staff", moderated: true, emoji_id: null, emoji_name: null })
    const target = fixture({ state: { created: channel, readback: structuredClone(channel) } })
    const input = initialForumRequest()
    input.forumSettings!.availableTags = [{ name: "Support", moderated: false }, { name: "Staff", moderated: true }]
    const plan = await target.service.plan(BOT_ID, input)
    if (changed === "order") target.state.readback.available_tags!.reverse()
    if (changed === "emoji-missing") delete target.state.created.available_tags![0]!.emoji_name
    if (changed === "tag-future") Object.assign(target.state.created.available_tags![0]!, { future: true })
    if (changed === "reaction-missing") delete target.state.created.default_reaction_emoji
    if (changed === "duplicate-id") target.state.readback.available_tags![1]!.id = INITIAL_TAG_ID
    if (changed === "flags-missing") delete target.state.readback.flags
    await assert.rejects(() => target.service.execute(BOT_ID, input, plan.digest), (error: unknown) => executionResult(error).status === "uncertain")
    assert.equal(target.createInputs.length, 1)
  }
})

test("initial forum final review refuses every foreign pending receipt component", async () => {
  for (const field of ["activityId", "guildId", "operationKeyHash", "planDigest", "resourceId", "status", "timestamp", "error", "verification", "schemaVersion", "kind"] as const) {
    const target = fixture({ state: { created: initialForumChannel(), readback: initialForumChannel() } })
    const input = initialForumRequest()
    const plan = await target.service.plan(BOT_ID, input)
    target.state.pendingEffect = () => { Object.assign(target.operationStore.receipt!, { [field]: field === "schemaVersion" ? 2 : "foreign-pending" }) }
    await assert.rejects(() => target.service.execute(BOT_ID, input, plan.digest), (error: unknown) => executionResult(error).status === "failed")
    assert.equal(target.createInputs.length, 0)
  }
})

test("initial forum final review rechecks reservation ownership after network evidence", async () => {
  const target = fixture({ state: { created: initialForumChannel(), readback: initialForumChannel() } })
  let calls = 0
  const original = target.client.getGuildRoles.bind(target.client)
  target.client.getGuildRoles = async (...args) => {
    calls += 1
    if (calls === 3) target.operationStore.receipt!.activityId = "changed-during-final-network"
    return original(...args)
  }
  const input = initialForumRequest()
  const plan = await target.service.plan(BOT_ID, input)
  await assert.rejects(() => target.service.execute(BOT_ID, input, plan.digest), (error: unknown) => executionResult(error).status === "failed")
  assert.equal(target.createInputs.length, 0)
})

test("initial forum creation uses the optional bounded GET and preserves strict failure privacy", async () => {
  const target = fixture({ state: { created: initialForumChannel(), readback: initialForumChannel() } })
  let reads = 0
  target.client.getCreatedForumChannel = async (channelId) => { assert.equal(channelId, CREATED_CHANNEL_ID); reads += 1; return target.state.readback }
  target.client.getChannel = async () => { throw new Error("generic fallback must not run") }
  const input = initialForumRequest()
  const plan = await target.service.plan(BOT_ID, input)
  assert.equal((await target.service.execute(BOT_ID, input, plan.digest)).status, "completed")
  assert.equal(reads, 1)
  for (const status of [408, 429]) {
    const refused = fixture({ state: { createError: new DiscordApiError({ status, method: "POST", route: "/guilds/{guild.id}/channels", message: "private-discord-message" }) } })
    const plan = await refused.service.plan(BOT_ID, input)
    await assert.rejects(() => refused.service.execute(BOT_ID, input, plan.digest), (error: unknown) => executionResult(error).status === "uncertain")
    assert.equal(refused.createInputs.length, 1)
  }
  const failure = new Error("private-error-text")
  failure.name = "PrivateErrorNameExample"
  const failed = fixture({ state: { createError: failure } })
  const failedPlan = await failed.service.plan(BOT_ID, input)
  await assert.rejects(() => failed.service.execute(BOT_ID, input, failedPlan.digest))
  assert.doesNotMatch(JSON.stringify([failed.activities, failed.operationStore.receipt]), /private-error-text|PrivateErrorNameExample/u)
})

test("initial forum settings require exact canonical bot membership before planning and final dispatch", async () => {
  for (const invalid of ["missing", "false", "sparse-role", "duplicate-role", "noncanonical-role", "noncanonical-id"] as const) {
    const target = fixture()
    if (invalid === "missing") delete target.state.botMember.user!.bot
    if (invalid === "false") target.state.botMember.user!.bot = false
    if (invalid === "sparse-role") target.state.botMember.roles = new Array(1)
    if (invalid === "duplicate-role") target.state.botMember.roles = [BOT_ROLE_ID, BOT_ROLE_ID]
    if (invalid === "noncanonical-role") target.state.botMember.roles = ["01"]
    if (invalid === "noncanonical-id") target.state.botMember.user!.id = "0200000000000000001"
    await assert.rejects(() => target.service.plan(BOT_ID, initialForumRequest()))
    assert.equal(target.createInputs.length, 0)
  }
  for (const afterPending of ["missing", "false"] as const) {
    const target = fixture({ state: { created: initialForumChannel(), readback: initialForumChannel() } })
    const input = initialForumRequest()
    const plan = await target.service.plan(BOT_ID, input)
    target.state.pendingEffect = () => {
      if (afterPending === "missing") delete target.state.botMember.user!.bot
      else target.state.botMember.user!.bot = false
    }
    await assert.rejects(() => target.service.execute(BOT_ID, input, plan.digest), (error: unknown) => executionResult(error).status === "failed")
    assert.equal(target.createInputs.length, 0)
  }
})

test("initial forum creation rejects noncanonical resource identities without retaining or reading them", async () => {
  for (const id of ["0", "01", "18446744073709551616"]) {
    const target = fixture({ state: { created: { ...initialForumChannel(), id }, readback: initialForumChannel() } })
    const input = initialForumRequest()
    const plan = await target.service.plan(BOT_ID, input)
    await assert.rejects(() => target.service.execute(BOT_ID, input, plan.digest), (error: unknown) => executionResult(error).status === "uncertain" && executionResult(error).channelId === null)
    assert.equal(target.events.includes("read:created"), false)
    assert.equal(target.operationStore.receipt?.resourceId, null)
  }
  for (const field of ["guildId", "parentId"] as const) {
    assert.throws(() => normalizeChannelCreationRequest({ ...initialForumRequest(), [field]: "01" }))
  }
})

test("initial forum settings reject unknown guild permission authority before and after reservation", async () => {
  const unknownPermissions = (DISCORD_PERMISSIONS.MANAGE_CHANNELS | DISCORD_PERMISSIONS.VIEW_CHANNEL | (1n << 80n)).toString()
  const initial = fixture()
  initial.state.roles[0]!.permissions = unknownPermissions
  await assert.rejects(() => initial.service.plan(BOT_ID, initialForumRequest()))
  const final = fixture({ state: { created: initialForumChannel(), readback: initialForumChannel() } })
  const input = initialForumRequest()
  const plan = await final.service.plan(BOT_ID, input)
  final.state.pendingEffect = () => { final.state.roles[0]!.permissions = unknownPermissions }
  await assert.rejects(() => final.service.execute(BOT_ID, input, plan.digest), (error: unknown) => executionResult(error).status === "failed")
  assert.equal(final.createInputs.length, 0)
})

test("initial forum emoji known-role proof requires a complete canonical dense role inventory", async () => {
  for (const malformed of ["sparse", "duplicate", "noncanonical", "missing-everyone", "bad-unapplied"] as const) {
    const target = fixture({ state: { emojis: [{ id: INITIAL_EMOJI_ID, available: true, managed: true, roleIds: [] }] } })
    const input = initialForumRequest()
    input.forumSettings!.defaultReactionEmoji = { emojiId: INITIAL_EMOJI_ID, emojiName: null }
    if (malformed === "sparse") target.state.roles = new Array(1)
    if (malformed === "duplicate") target.state.roles.push(target.state.roles[0]!)
    if (malformed === "noncanonical") target.state.roles.push(role("01", 0n, 5))
    if (malformed === "missing-everyone") target.state.roles.shift()
    if (malformed === "bad-unapplied") target.state.roles.push({ ...role(CREATED_CHANNEL_ID, 0n, 5), permissions: "invalid" })
    await assert.rejects(() => target.service.plan(BOT_ID, input))
    assert.equal(target.events.includes("read:emojis"), false)
  }
})

test("selected initial raw position is preserved only when explicitly supplied and rejects malformed graphs", () => {
  assert.equal(Object.hasOwn(normalizeChannelCreationRequest(request()), "position"), false)
  assert.equal((normalizeChannelCreationRequest({ ...request(), position: 0 } as never) as unknown as { position: number }).position, 0)
  for (const position of [undefined, null, -1, 0.5, Number.MAX_SAFE_INTEGER, "0"]) {
    assert.throws(() => normalizeChannelCreationRequest({ ...request(), position } as never), RangeError)
  }
  let calls = 0
  const getter = Object.defineProperty({ ...request(), position: 0 }, "name", { enumerable: true, get() { calls += 1; return "customer-help" } })
  const proxy = new Proxy({ ...request(), position: 0 }, { getPrototypeOf(target) { calls += 1; return Reflect.getPrototypeOf(target) } })
  assert.throws(() => normalizeChannelCreationRequest(getter as never), RangeError)
  assert.throws(() => normalizeChannelCreationRequest(proxy as never), RangeError)
  assert.throws(() => normalizeChannelCreationRequest({ ...request(), position: 0, raw: "unsupported" } as never), RangeError)
  assert.throws(() => normalizeChannelCreationRequest({ ...request(), guildId: `0${GUILD_ID}`, position: 0 } as never), RangeError)
  assert.equal(calls, 0)
})

const APPLICATION_ID = "700000000000000001"
function positionedFixture() {
  const f = fixture({ state: { created: createdChannel({ position: 0 }), readback: createdChannel({ position: 0 }) } })
  f.state.botMember.communication_disabled_until = null
  let layout: import("../src/gateway-channel-layout.js").GatewayChannelLayoutSnapshot = {
    channels: [{ channelId: CATEGORY_ID, obfuscated: false, parentChannelId: null, position: 0, type: 4 }],
    complete: true, guildId: GUILD_ID, reason: null, revision: 1, schemaVersion: 1, state: "ready", updatedAt: NOW,
  }
  const listeners = new Set<(guildId: string) => void>()
  const source: import("../src/gateway-channel-layout.js").GatewayChannelLayoutSource = {
    layoutEnabled: true, getChannelLayout: () => layout,
    getChannelLayoutStatus: () => ({ channels: { obfuscated: 0, retained: layout.channels.length }, enabled: true, guilds: { invalidated: 0, pending: 0, ready: 1, resuming: 0, scoped: 1, unavailable: 0 }, invalidations: 0, schemaVersion: 1, updates: layout.revision }),
    subscribeChannelLayouts: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
  function publish(channels: typeof layout.channels, changes: Partial<typeof layout> = {}) {
    layout = { ...layout, channels, revision: layout.revision + 1, ...changes }
    for (const listener of listeners) listener(GUILD_ID)
  }
  f.client.getCurrentApplication = async () => ({ id: APPLICATION_ID, name: "Private application", description: "Private description", bot: { id: BOT_ID, bot: true, username: "Private bot" } })
  f.client.getCurrentUser = async () => ({ id: BOT_ID, bot: true, username: "Private bot" })
  f.client.getGuildChannelCreationInventory = async () => { f.events.push("read:inventory"); return f.state.channels }
  f.client.getCreatedGuildChannel = async () => { f.events.push("read:exact"); if (f.state.readbackError) throw f.state.readbackError; return f.state.readback }
  const create = f.client.createGuildChannel.bind(f.client)
  f.client.createGuildChannel = async (...args) => {
    const result = await create(...args)
    f.state.channels.push(f.state.created)
    publish([...layout.channels, { channelId: f.state.created.id, obfuscated: false, parentChannelId: f.state.created.parent_id ?? null, position: f.state.created.position!, type: f.state.created.type }])
    return result
  }
  const service = new ChannelAdministrationService({ activityStore: f.activityStore, client: f.client, clock: () => new Date(NOW), operationStore: f.operationStore, planKey: new Uint8Array(32).fill(7), policy: policy(), randomId: () => "position-activity", expectedApplicationId: APPLICATION_ID, expectedBotId: BOT_ID, layoutSource: source, verificationTimeoutMs: 30 })
  return { ...f, service, source, publish, layout: () => layout, listeners }
}

test("initial position requires exact response, exact GET and continuous complete topology with fast dispatch", async () => {
  const f = positionedFixture()
  const req = request({ position: 0 })
  const plan = await f.service.plan(BOT_ID, req)
  assert.equal(plan.target.position, 0)
  assert.equal(plan.initialPositionEvidence?.gatewayChannelCount, 1)
  assert.equal(plan.initialPositionEvidence?.tiedChannels[0]?.channelId, CATEGORY_ID)
  const result = await f.service.execute(BOT_ID, req, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.observed?.position, 0)
  assert.equal(f.createInputs[0]?.position, 0)
  assert.equal(f.events.filter(value => value === "write:create").length, 1)
  assert.equal(f.events.filter(value => value === "read:exact").length, 1)
  assert.equal(f.listeners.size, 0)
})

test("initial position rejects missing submitted response fields without a rescuing GET", async () => {
  for (const field of ["id", "guild_id", "type", "parent_id", "position", "name", "nsfw", "topic", "rate_limit_per_user", "default_auto_archive_duration"]) {
    const f = positionedFixture()
    const plan = await f.service.plan(BOT_ID, request({ position: 0 }))
    delete (f.state.created as unknown as Record<string, unknown>)[field]
    await assert.rejects(f.service.execute(BOT_ID, request({ position: 0 }), plan.digest), error => {
      assert.equal(executionResult(error).status, "uncertain", field)
      assert.equal(executionResult(error).channelId, field === "id" ? null : CREATED_CHANNEL_ID)
      assert.equal((error as Error).cause, undefined)
      return true
    })
    assert.equal(f.events.filter(value => value === "read:exact").length, 0, field)
  }
})

test("initial position no-op requires own submitted fields and cannot move a logical candidate", async () => {
  for (const change of ["missing-topic", "different-position", "valid"]) {
    const f = positionedFixture()
    const candidate = createdChannel({ position: change === "different-position" ? 1 : 0 })
    const req = request({ position: 0 })
    if (change === "missing-topic") { delete candidate.topic; delete req.topic }
    f.state.channels.push(candidate)
    f.publish([...f.layout().channels, { channelId: candidate.id, obfuscated: false, parentChannelId: CATEGORY_ID, position: candidate.position!, type: 0 }])
    if (change === "valid") assert.equal((await f.service.plan(BOT_ID, req)).action, "none")
    else await assert.rejects(f.service.plan(BOT_ID, req))
    assert.equal(f.createInputs.length, 0)
  }
})

test("initial position never settles a foreign or malformed reserve return", async () => {
  for (const mode of ["foreign", "extra", "missing", "accessor"]) {
    const f = positionedFixture()
    const req = request({ position: 0 })
    const plan = await f.service.plan(BOT_ID, req)
    let reads = 0
    f.operationStore.reserve = async receipt => {
      f.operationStore.receipt = { ...receipt, activityId: "foreign-activity" }
      if (mode === "foreign") return { created: false, receipt: f.operationStore.receipt }
      if (mode === "extra") return { created: true, receipt, private: "private-marker" } as OperationReservation
      if (mode === "missing") return { created: true, receipt: { ...receipt, timestamp: "changed" } }
      return Object.defineProperty({}, "created", { enumerable: true, get() { reads++; return true } }) as OperationReservation
    }
    await assert.rejects(f.service.execute(BOT_ID, req, plan.digest))
    assert.equal(f.operationStore.receipt?.activityId, "foreign-activity", mode)
    assert.equal(f.events.some(value => value.startsWith("operation:failed")), false, mode)
    assert.equal(f.createInputs.length, 0)
    assert.equal(reads, 0)
  }
})

test("initial position captures original signal without invoking request option callbacks", async () => {
  const f = positionedFixture()
  const req = request({ position: 0 })
  let reads = 0
  const options = Object.defineProperty({}, "signal", { enumerable: true, get() { reads++; return undefined } })
  await assert.rejects(f.service.plan(BOT_ID, req, options))
  assert.equal(reads, 0)
  assert.equal(f.events.length, 0)
})

test("initial position rejects null response values that legacy projection defaults", async () => {
  for (const field of ["nsfw", "rate_limit_per_user"]) {
    const f = positionedFixture()
    const req = request({ position: 0 })
    const plan = await f.service.plan(BOT_ID, req)
    ;(f.state.created as unknown as Record<string, unknown>)[field] = null
    await assert.rejects(f.service.execute(BOT_ID, req, plan.digest), error => executionResult(error).status === "uncertain")
    assert.equal(f.events.includes("read:exact"), false)
  }
})

test("initial position latches survivor drift, invalidity and observation revision gaps even after restoration", async () => {
  for (const mode of ["position", "parent", "type", "obfuscation", "delete", "extra", "unready", "revision-gap", "reversal"]) {
    const f = positionedFixture()
    const req = request({ position: 0, operationKey: `${OPERATION_KEY}-${mode}` })
    const plan = await f.service.plan(BOT_ID, req)
    const create = f.client.createGuildChannel.bind(f.client)
    f.client.createGuildChannel = async (...args) => {
      const result = await create(...args)
      const good = f.layout()
      const changed = good.channels.map((entry, index) => index !== 0 ? entry : { ...entry,
        ...(mode === "position" ? { position: 9 } : {}), ...(mode === "parent" ? { parentChannelId: CREATED_CHANNEL_ID } : {}),
        ...(mode === "type" ? { type: 0 } : {}), ...(mode === "obfuscation" ? { obfuscated: true } : {}),
      })
      if (mode === "delete") changed.shift()
      if (mode === "extra") changed.push({ channelId: "800000000000000001", obfuscated: true, parentChannelId: null, position: 0, type: 14 })
      f.publish(changed, mode === "unready" ? { state: "resuming", complete: false, reason: "connection-gap" } : mode === "revision-gap" ? { revision: good.revision + 2 } : mode === "reversal" ? { revision: good.revision - 1 } : {})
      f.publish(good.channels, { state: "ready", complete: true, reason: null })
      return result
    }
    await assert.rejects(f.service.execute(BOT_ID, req, plan.digest), error => {
      assert.equal(executionResult(error).status, "uncertain", mode)
      return true
    })
    assert.equal(f.createInputs.length, 1)
    assert.equal(f.listeners.size, 0)
  }
})

test("initial position refuses final asynchronous survivor drift after an earlier matching Gateway dispatch", async () => {
  for (const at of ["exact-get", "final-inventory"]) {
    const f = positionedFixture()
    const req = request({ position: 0, operationKey: `${OPERATION_KEY}-${at}` })
    const plan = await f.service.plan(BOT_ID, req)
    const drift = () => f.publish(f.layout().channels.map((entry, index) => index ? entry : { ...entry, position: 4 }))
    if (at === "exact-get") f.client.getCreatedGuildChannel = async () => { drift(); return f.state.readback }
    else {
      let calls = 0
      f.client.getGuildChannelCreationInventory = async () => { if (++calls === 3) drift(); return f.state.channels }
    }
    await assert.rejects(f.service.execute(BOT_ID, req, plan.digest), error => executionResult(error).status === "uncertain")
    assert.equal(f.createInputs.length, 1)
  }
})

test("initial position rebuilds full authority after pending audit and checks stored reservation last", async () => {
  for (const mode of ["identity", "permission", "parent", "topology", "receipt", "abort"]) {
    const f = positionedFixture()
    const controller = new AbortController()
    const req = request({ position: 0, operationKey: `${OPERATION_KEY}-${mode}` })
    const plan = await f.service.plan(BOT_ID, req)
    f.state.pendingEffect = () => {
      if (mode === "identity") f.client.getCurrentUser = async () => ({ id: OWNER_ID, bot: true, username: "private" })
      if (mode === "permission") f.state.roles[0]!.permissions = "0"
      if (mode === "parent") f.state.channels[0]!.permission_overwrites = [{ id: BOT_ROLE_ID, type: 0, allow: "0", deny: DISCORD_PERMISSIONS.MANAGE_CHANNELS.toString() }]
      if (mode === "topology") f.publish(f.layout().channels.map(entry => ({ ...entry, position: 3 })))
      if (mode === "receipt" || mode === "abort") {
        const read = f.client.getGuildChannelCreationInventory!
        f.client.getGuildChannelCreationInventory = async (...args) => { const value = await read(...args); if (mode === "receipt") f.operationStore.receipt = { ...f.operationStore.receipt!, timestamp: "changed" }; else controller.abort(); return value }
      }
    }
    await assert.rejects(f.service.execute(BOT_ID, req, plan.digest, { signal: controller.signal }))
    assert.equal(f.createInputs.length, 0, mode)
    assert.equal(f.listeners.size, 0)
  }
})

test("initial position refuses signal proxy prototypes and own method/accessor overrides without callbacks", async () => {
  for (const key of ["prototype", "throwIfAborted", "aborted", "addEventListener", "removeEventListener"]) {
    const f = positionedFixture()
    let callbacks = 0
    const signal = new AbortController().signal
    if (key === "prototype") Object.setPrototypeOf(signal, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype }, get() { callbacks++; return undefined } }))
    else Object.defineProperty(signal, key, { configurable: true, get() { callbacks++; return () => { callbacks++ } } })
    await assert.rejects(f.service.plan(BOT_ID, request({ position: 0 }), { signal }))
    assert.equal(callbacks, 0, key)
    assert.equal(f.events.length, 0)
  }
})

test("initial position uses captured intrinsic cancellation methods after the final evidence read", async () => {
  const f = positionedFixture()
  const controller = new AbortController()
  const req = request({ position: 0 })
  const plan = await f.service.plan(BOT_ID, req)
  let callbacks = 0
  f.state.pendingEffect = () => {
    Object.defineProperty(controller.signal, "throwIfAborted", { get() { callbacks++; throw new Error("private callback") } })
    Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } })
    Object.defineProperty(controller.signal, "addEventListener", { get() { callbacks++; return () => {} } })
    Object.defineProperty(controller.signal, "removeEventListener", { get() { callbacks++; return () => {} } })
    controller.abort()
  }
  await assert.rejects(f.service.execute(BOT_ID, req, plan.digest, { signal: controller.signal }))
  assert.equal(callbacks, 0)
  assert.equal(f.createInputs.length, 0)
})

test("initial position composes all standalone kinds and selected voice/forum settings", async () => {
  for (const kind of ["text", "category", "announcement", "voice", "stage", "forum", "media"] as const) {
    const f = positionedFixture()
    const req = kind === "forum" || kind === "media" ? { ...initialForumRequest(kind), position: 0 } : request({ kind, position: 0 })
    if (kind === "category") { delete req.parentId; delete req.topic }
    if (kind === "voice" || kind === "stage") { delete req.topic; req.voiceSettings = { bitrate: 64_000, rtcRegion: null, userLimit: 3 } }
    const normalized = normalizeChannelCreationRequest(req)
    const channel = kind === "forum" || kind === "media" ? initialForumChannel(kind) : createdChannel()
    Object.assign(channel, { position: 0, parent_id: normalized.parentId, type: { text: 0, category: 4, announcement: 5, voice: 2, stage: 13, forum: 15, media: 16 }[kind], topic: normalized.topic, nsfw: normalized.nsfw ?? false, rate_limit_per_user: normalized.rateLimitPerUser ?? 0, default_auto_archive_duration: normalized.defaultAutoArchiveDuration })
    if (req.voiceSettings) Object.assign(channel, { bitrate: 64_000, rtc_region: null, user_limit: 3 })
    f.state.created = structuredClone(channel); f.state.readback = structuredClone(channel)
    const plan = await f.service.plan(BOT_ID, req)
    const result = await f.service.execute(BOT_ID, req, plan.digest)
    assert.equal(result.status, "completed", kind)
    assert.equal(result.observed.position, 0)
    assert.equal(f.createInputs[0]?.position, 0)
    assert.equal(Object.hasOwn(result.observed, "position"), true)
  }
})

test("initial position retains opaque hidden topology and uses full counts for capacity", async () => {
  for (const count of [1, 50, 499]) {
    const f = positionedFixture()
    const hidden = Array.from({ length: count }, (_, index) => ({ channelId: String(800000000000000000n + BigInt(index)), obfuscated: true, parentChannelId: count === 499 ? null : CATEGORY_ID, position: index, type: 14 }))
    f.publish([...f.layout().channels, ...hidden])
    const req = request({ position: 0 })
    if (count > 1) await assert.rejects(f.service.plan(BOT_ID, req))
    else {
      const plan = await f.service.plan(BOT_ID, req)
      assert.equal(plan.initialPositionEvidence?.gatewayChannelCount, 2)
      assert.equal(plan.initialPositionEvidence?.metadataCoverage, "visibility-bounded")
      assert.equal((await f.service.execute(BOT_ID, req, plan.digest)).status, "completed")
    }
  }
})

test("initial position preserves legacy optional clients while selected planning requires fresh pinned support", async () => {
  for (const field of ["getCurrentApplication", "getCurrentUser", "getGuildChannelCreationInventory", "getCreatedGuildChannel"] as const) {
    const f = positionedFixture()
    delete f.client[field]
    await assert.rejects(f.service.plan(BOT_ID, request({ position: 0 })))
    assert.equal(f.createInputs.length, 0)
    assert.equal((await f.service.plan(BOT_ID, request())).action, "create")
  }
})

test("initial position distinguishes refusals from uncertain timeouts without leaking generic read/provider errors", async () => {
  for (const status of [400, 403, 408, 429, 503]) {
    const f = positionedFixture()
    const req = request({ position: 0, operationKey: `${OPERATION_KEY}-${status}` })
    const plan = await f.service.plan(BOT_ID, req)
    f.state.createError = new DiscordApiError({ message: "private-provider-message", status, code: "private-provider-code" as unknown as number, method: "POST", route: "/private-route" })
    await assert.rejects(f.service.execute(BOT_ID, req, plan.digest), error => {
      const result = executionResult(error)
      assert.equal(result.status, status === 400 || status === 403 ? "failed" : "uncertain")
      assert.equal((error as Error).cause, undefined)
      assert.doesNotMatch(JSON.stringify({ error, activities: f.activities, receipt: f.operationStore.receipt }), /private-provider|private-cause|customer-help|Private Guild/)
      return true
    })
    assert.equal(f.createInputs.length, 1)
  }
  const f = positionedFixture()
  f.client.getGuild = async () => { throw new Error("private-guild-error", { cause: new Error("private-cause") }) }
  await assert.rejects(f.service.plan(BOT_ID, request({ position: 0 })), error => {
    assert.equal((error as Error).cause, undefined)
    assert.doesNotMatch(String(error), /private-/)
    return true
  })
})

test("initial position reports completion record failures without claiming a durable guard", async () => {
  for (const failure of ["receipt", "activity"]) {
    const f = positionedFixture()
    const req = request({ position: 0 })
    const plan = await f.service.plan(BOT_ID, req)
    if (failure === "receipt") f.operationStore.finishFailure = new Error("private-error")
    else f.state.activityFailureAt = 2
    await assert.rejects(f.service.execute(BOT_ID, req, plan.digest), error => {
      const result = executionResult(error)
      assert.equal(result.status, failure === "receipt" ? "completed-operation-record-failed" : "completed-audit-failed")
      assert.equal(result.channelId, CREATED_CHANNEL_ID)
      assert.equal((error as Error).cause, undefined)
      assert.doesNotMatch(JSON.stringify(error), /private-error/)
      return true
    })
    assert.equal(f.createInputs.length, 1)
  }
})

test("initial position performs no layout provider callback after its last stored receipt proof", async () => {
  const f = positionedFixture()
  const req = request({ position: 0 })
  const plan = await f.service.plan(BOT_ID, req)
  const get = f.operationStore.get.bind(f.operationStore)
  let receiptReads = 0
  let lastReceiptRead = false
  f.operationStore.get = async () => { const value = await get(); if (++receiptReads === 3) lastReceiptRead = true; return value }
  const layout = f.source.getChannelLayout.bind(f.source)
  let callbacksAfterProof = 0
  f.source.getChannelLayout = guildId => {
    if (lastReceiptRead && !f.createInputs.length) {
      callbacksAfterProof++
      f.operationStore.receipt = { ...f.operationStore.receipt!, timestamp: "foreign-after-proof" }
    }
    return layout(guildId)
  }
  assert.equal((await f.service.execute(BOT_ID, req, plan.digest)).status, "completed")
  assert.equal(callbacksAfterProof, 0)
})

test("initial position pure dispatch proof rejects a matching external create during last receipt read", async () => {
  const f = positionedFixture()
  const req = request({ position: 0 })
  const plan = await f.service.plan(BOT_ID, req)
  const get = f.operationStore.get.bind(f.operationStore)
  let reads = 0
  f.operationStore.get = async () => {
    const result = await get()
    if (++reads === 3) f.publish([...f.layout().channels, { channelId: CREATED_CHANNEL_ID, obfuscated: false, parentChannelId: CATEGORY_ID, position: 0, type: 0 }])
    return result
  }
  await assert.rejects(f.service.execute(BOT_ID, req, plan.digest))
  assert.equal(f.createInputs.length, 0)
})

test("initial position requires complete eligible bot membership before and after pending audit", async () => {
  const changes = [
    { pending: true }, { pending: "false" }, { communication_disabled_until: "2026-08-21T00:00:00.000Z" },
    { communication_disabled_until: "private-invalid-time" }, { communication_disabled_until: 0 }, { communication_disabled_until: "2026-02-31T00:00:00Z" },
    { user: { id: BOT_ID, bot: true, username: "private-bot", system: "false" } },
  ]
  for (const afterAudit of [false, true]) for (const change of changes) {
    const f = positionedFixture()
    const req = request({ position: 0 })
    if (afterAudit) {
      const plan = await f.service.plan(BOT_ID, req)
      f.state.pendingEffect = () => { Object.assign(f.state.botMember, change) }
      await assert.rejects(f.service.execute(BOT_ID, req, plan.digest))
    } else {
      Object.assign(f.state.botMember, change)
      await assert.rejects(f.service.plan(BOT_ID, req))
    }
    assert.equal(f.createInputs.length, 0)
  }
  const f = positionedFixture()
  f.state.botMember.pending = false
  f.state.botMember.communication_disabled_until = "2026-08-19T00:00:00.000Z"
  f.state.botMember.user!.system = false
  assert.equal((await f.service.plan(BOT_ID, request({ position: 0 }))).action, "create")
})

test("initial position error diagnostics never evaluate provider error accessors or proxies", async () => {
  for (const mode of ["code-getter", "proxy"]) {
    const f = positionedFixture()
    const req = request({ position: 0 })
    const plan = await f.service.plan(BOT_ID, req)
    let callbacks = 0
    const error = new DiscordApiError({ message: "private-error", status: 403, method: "POST", route: "private-route" })
    if (mode === "code-getter") Object.defineProperty(error, "code", { get() { callbacks++; throw new Error("private-code-getter") } })
    f.state.createError = mode === "proxy" ? new Proxy(error, { getPrototypeOf() { callbacks++; throw new Error("private-proxy") } }) : error
    await assert.rejects(f.service.execute(BOT_ID, req, plan.digest), caught => {
      assert.equal(executionResult(caught).status, mode === "proxy" ? "uncertain" : "failed")
      assert.equal((caught as Error).cause, undefined)
      assert.doesNotMatch(JSON.stringify(caught), /private-/)
      return true
    })
    assert.equal(callbacks, 0)
  }
  const f = positionedFixture()
  let callbacks = 0
  f.source.getChannelLayout = () => { throw new Proxy({}, { getPrototypeOf() { callbacks++; throw new Error("private-layout-error") } }) }
  await assert.rejects(f.service.plan(BOT_ID, request({ position: 0 })))
  assert.equal(callbacks, 0)
})


test("initial position requires own explicit nullable timeout evidence", async () => {
  for (const afterAudit of [false, true]) {
    const f = positionedFixture()
    const req = request({ position: 0 })
    if (afterAudit) {
      const plan = await f.service.plan(BOT_ID, req)
      f.state.pendingEffect = () => { delete f.state.botMember.communication_disabled_until }
      await assert.rejects(f.service.execute(BOT_ID, req, plan.digest))
    } else {
      delete f.state.botMember.communication_disabled_until
      await assert.rejects(f.service.plan(BOT_ID, req))
    }
    assert.equal(f.createInputs.length, 0)
  }
})

test("initial position sanitizes postdispatch watcher cleanup failure and settles uncertainty with the known ID", async () => {
  const f = positionedFixture()
  const req = request({ position: 0 })
  const plan = await f.service.plan(BOT_ID, req)
  const subscribe = f.source.subscribeChannelLayouts.bind(f.source)
  let cleanups = 0
  f.source.subscribeChannelLayouts = listener => {
    const unsubscribe = subscribe(listener)
    return () => { cleanups++; unsubscribe(); throw new Error("private-unsubscribe-marker") }
  }
  await assert.rejects(f.service.execute(BOT_ID, req, plan.digest), error => {
    const result = executionResult(error)
    assert.equal(result.status, "uncertain")
    assert.equal(result.channelId, CREATED_CHANNEL_ID)
    assert.equal((error as Error).cause, undefined)
    assert.doesNotMatch(JSON.stringify(error), /private-unsubscribe-marker/)
    return true
  })
  assert.equal(f.operationStore.receipt?.status, "uncertain")
  assert.equal(f.activities.at(-1)?.status, "uncertain")
  assert.equal(f.createInputs.length, 1)
  assert.equal(cleanups, 1)
  assert.equal(f.listeners.size, 0)
})

test("initial position watcher cleanup cannot replace a primary refusal or verification failure", async () => {
  for (const primary of ["refusal", "readback"]) {
    const f = positionedFixture()
    const req = request({ position: 0, operationKey: `${OPERATION_KEY}-${primary}` })
    const plan = await f.service.plan(BOT_ID, req)
    const subscribe = f.source.subscribeChannelLayouts.bind(f.source)
    f.source.subscribeChannelLayouts = listener => { const unsubscribe = subscribe(listener); return () => { unsubscribe(); throw new Error("private-cleanup") } }
    if (primary === "refusal") f.state.createError = new DiscordApiError({ message: "private-refusal", method: "POST", route: "private-route", status: 403, code: 50013 })
    else f.state.readbackError = new Error("private-readback")
    await assert.rejects(f.service.execute(BOT_ID, req, plan.digest), error => {
      const result = executionResult(error)
      assert.equal(result.status, primary === "refusal" ? "failed" : "uncertain")
      assert.equal(result.error, primary === "refusal" ? "DiscordApiError.403.50013" : "InitialChannelPositionVerificationError")
      assert.equal((error as Error).cause, undefined)
      assert.doesNotMatch(JSON.stringify(error), /private-/)
      return true
    })
    assert.equal(f.operationStore.receipt?.status, primary === "refusal" ? "failed" : "uncertain")
    assert.equal(f.createInputs.length, 1)
    assert.equal(f.listeners.size, 0)
  }
})

test("initial position parent review distinguishes visible children from complete opaque topology", async () => {
  const f = positionedFixture()
  const visibleId = "800000000000000001"
  const hiddenId = "800000000000000002"
  f.state.channels.push(createdChannel({ id: visibleId, name: "existing-visible", position: 1 }))
  f.publish([...f.layout().channels,
    { channelId: visibleId, obfuscated: false, parentChannelId: CATEGORY_ID, position: 1, type: 0 },
    { channelId: hiddenId, obfuscated: true, parentChannelId: CATEGORY_ID, position: 2, type: 14 },
  ])
  const plan = await f.service.plan(BOT_ID, request({ position: 0 }))
  assert.equal(plan.parent?.visibleChildren, 1)
  assert.equal(plan.visibleInventory.parentChildren, 1)
  assert.equal(plan.parent?.completeChildren, 2)
  const legacy = await f.service.plan(BOT_ID, request())
  assert.equal(Object.hasOwn(legacy.parent!, "completeChildren"), false)
})
