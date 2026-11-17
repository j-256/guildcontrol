import assert from "node:assert/strict"
import test from "node:test"

import type {
  ActivityEntry,
  ActivityList,
  ActivityStore,
} from "../src/activity-log.js"
import {
  ChannelMetadataService,
  normalizeChannelMetadataChangeRequest,
  type ChannelMetadataChangeRequest,
  type ChannelMetadataServiceClient,
} from "../src/channel-metadata-service.js"
import type {
  DiscordChannelMetadata,
  DiscordGuildEmojiEligibility,
  ModifyChannelMetadataInput,
} from "../src/discord-client.js"
import {
  ChannelMetadataEvidenceError,
  ChannelMetadataExecutionError,
  ChannelMetadataOperationConflictError,
  ChannelMetadataPlanChangedError,
  DiscordApiError,
} from "../src/errors.js"
import type {
  OperationKind,
  OperationReceipt,
  OperationReservation,
  OperationStore,
} from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ScopePolicy } from "../src/policy.js"

const APPLICATION_ID = "500000000000000001"
const BOT_ID = "600000000000000001"
const GUILD_ID = "700000000000000001"
const OWNER_ID = "700000000000000002"
const CHANNEL_ID = "800000000000000001"
const UNCERTAIN_CHANNEL_ID = "800000000000000002"
const OPERATION_KEY = "channel-metadata-op-001"
const PLAN_KEY = new Uint8Array(32).fill(7)

function metadata(
  overrides: Partial<DiscordChannelMetadata> = {},
): DiscordChannelMetadata {
  return {
    bitrate: null,
    defaultAutoArchiveDuration: 1_440,
    defaultThreadRateLimitPerUser: 0,
    guildId: GUILD_ID,
    id: CHANNEL_ID,
    name: "general",
    nsfw: false,
    parentId: null,
    permissionOverwrites: [],
    position: 1,
    rateLimitPerUser: 0,
    rtcRegion: null,
    topic: "General discussion",
    type: 0,
    unknownFieldCount: 0,
    userLimit: null,
    videoQualityMode: null,
    ...overrides,
  }
}

function voiceMetadata(
  overrides: Partial<DiscordChannelMetadata> = {},
): DiscordChannelMetadata {
  return metadata({
    bitrate: 96_000,
    defaultAutoArchiveDuration: null,
    defaultThreadRateLimitPerUser: null,
    rateLimitPerUser: 0,
    rtcRegion: null,
    topic: null,
    type: 2,
    userLimit: 0,
    videoQualityMode: 1,
    ...overrides,
  })
}

function cloneMetadata(value: DiscordChannelMetadata): DiscordChannelMetadata {
  return structuredClone(value)
}

class MemoryActivityStore implements ActivityStore {
  readonly entries: ActivityEntry[] = []
  failAppend = false

  async append(entry: ActivityEntry): Promise<void> {
    if (this.failAppend) throw new Error("activity unavailable")
    this.entries.push(structuredClone(entry))
  }

  async list(): Promise<ActivityList> {
    return {
      entries: structuredClone(this.entries),
      file: "/private/activity.jsonl",
      skippedLines: 0,
    }
  }
}

class MemoryOperationStore implements OperationStore {
  readonly receipts = new Map<string, OperationReceipt>()
  finishCalls = 0
  reserveCalls = 0

  #key(kind: OperationKind, hash: string): string {
    return `${kind}:${hash}`
  }

  async finish(receipt: OperationReceipt): Promise<void> {
    this.finishCalls += 1
    this.receipts.set(this.#key(receipt.kind, receipt.operationKeyHash), structuredClone(receipt))
  }

  async get(
    kind: OperationKind,
    operationKeyHash: string,
  ): Promise<OperationReceipt | undefined> {
    const receipt = this.receipts.get(this.#key(kind, operationKeyHash))
    return receipt ? structuredClone(receipt) : undefined
  }

  async reserve(receipt: OperationReceipt): Promise<OperationReservation> {
    this.reserveCalls += 1
    const key = this.#key(receipt.kind, receipt.operationKeyHash)
    const existing = this.receipts.get(key)
    if (existing) return { created: false, receipt: structuredClone(existing) }
    this.receipts.set(key, structuredClone(receipt))
    return { created: true, receipt: structuredClone(receipt) }
  }
}

class FixtureClient implements ChannelMetadataServiceClient {
  current: DiscordChannelMetadata
  emojis: DiscordGuildEmojiEligibility[] = []
  driftReadback = false
  getCalls = 0
  guildFeatures: string[] = []
  guildOwnerId = OWNER_ID
  guildPremiumTier = 0
  memberBot = true
  memberRoles: string[] = []
  patchCalls: Array<{
    auditReason: string
    channelId: string
    input: ModifyChannelMetadataInput
  }> = []
  patchError: unknown
  permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.MANAGE_CHANNELS
  private patched = false
  regionCalls = 0
  regions = [{
    custom: false,
    deprecated: false,
    id: "us-central",
    name: "US Central",
    optimal: true,
    unknownFieldCount: 0,
  }]

  constructor(initial = metadata()) {
    this.current = cloneMetadata(initial)
  }

  async getGuild() {
    return {
      features: [...this.guildFeatures],
      id: GUILD_ID,
      name: "Private guild name",
      owner_id: this.guildOwnerId,
      premium_tier: this.guildPremiumTier,
    }
  }

  async getGuildChannelMetadata(channelId: string) {
    this.getCalls += 1
    const result = cloneMetadata(this.current)
    if (this.patched && this.driftReadback) result.position += 1
    assert.equal(result.id, channelId)
    return result
  }

  async getGuildMember() {
    return {
      roles: [...this.memberRoles],
      user: {
        bot: this.memberBot,
        id: BOT_ID,
        username: "connector-bot",
      },
    }
  }

  async getGuildRoles() {
    return [{
      id: GUILD_ID,
      managed: false,
      name: "@everyone",
      permissions: this.permissions.toString(),
      position: 0,
    }]
  }

  async listGuildEmojiEligibility() {
    return structuredClone(this.emojis)
  }

  async listGuildVoiceRegions() {
    this.regionCalls += 1
    return structuredClone(this.regions)
  }

  async modifyGuildChannelMetadata(
    channelId: string,
    input: ModifyChannelMetadataInput,
    auditReason: string,
  ) {
    this.patchCalls.push({
      auditReason,
      channelId,
      input: structuredClone(input),
    })
    if (this.patchError) throw this.patchError
    this.current = {
      ...this.current,
      ...input,
    }
    this.patched = true
    return cloneMetadata(this.current)
  }
}

function policy(channelId = CHANNEL_ID) {
  return new ScopePolicy({
    adminGuildIds: new Set<string>(),
    allowedChannelIds: new Set([channelId]),
    allowedGuildIds: new Set([GUILD_ID]),
    allowAdministration: false,
    allowChannelMetadataChanges: true,
    allowDeletions: false,
    allowInteractions: false,
    channelMetadataIds: new Set([channelId]),
    deleteChannelIds: new Set<string>(),
    interactionChannelIds: new Set<string>(),
    interactionMaxWritesPerMinute: 10,
    interactionMinWriteIntervalMs: 500,
    mentionUserIds: new Set<string>(),
    protectedUserIds: new Set<string>(),
  })
}

function request(
  overrides: Partial<ChannelMetadataChangeRequest> = {},
): ChannelMetadataChangeRequest {
  return {
    auditReason: "Reviewed channel metadata",
    channelId: CHANNEL_ID,
    guildId: GUILD_ID,
    name: "announcements",
    operationKey: OPERATION_KEY,
    ...overrides,
  }
}

type ChannelMetadataRequestOverrides = {
  [Key in keyof ChannelMetadataChangeRequest]?:
    | ChannelMetadataChangeRequest[Key]
    | undefined
}

function voiceRequest(
  overrides: ChannelMetadataRequestOverrides = {},
): ChannelMetadataChangeRequest {
  const result = {
    auditReason: "Reviewed voice settings",
    bitrate: 128_000,
    channelId: CHANNEL_ID,
    guildId: GUILD_ID,
    operationKey: "channel-metadata-voice-op-001",
    rtcRegion: "us-central",
    userLimit: 25,
    videoQualityMode: "full",
    ...overrides,
  } as ChannelMetadataChangeRequest
  for (const [key, value] of Object.entries(result)) {
    if (value === undefined) {
      delete (result as unknown as Record<string, unknown>)[key]
    }
  }
  return result
}

function fixture(initial = metadata(), selectedPolicy = policy()) {
  const activityStore = new MemoryActivityStore()
  const client = new FixtureClient(initial)
  const operationStore = new MemoryOperationStore()
  const service = new ChannelMetadataService({
    activityStore,
    client,
    clock: () => new Date("2026-08-21T12:00:00.000Z"),
    operationStore,
    planKey: PLAN_KEY,
    policy: selectedPolicy,
    randomId: () => "activity-channel-metadata-001",
  })
  return { activityStore, client, operationStore, service }
}

function forumMetadata(overrides: Partial<DiscordChannelMetadata> = {}) {
  return metadata({
    defaultForumLayout: 0,
    defaultReactionEmoji: null,
    defaultSortOrder: null,
    type: 15,
    ...overrides,
  })
}

test("forum defaults review exact reaction sort and layout and preserve unrelated fields", async () => {
  const { activityStore, client, service } = fixture(forumMetadata())
  const input: ChannelMetadataChangeRequest = {
    auditReason: "Reviewed forum defaults",
    channelId: CHANNEL_ID,
    defaultForumLayout: "gallery",
    defaultReactionEmoji: { emojiId: null, emojiName: "👍" },
    defaultSortOrder: "creation-date",
    guildId: GUILD_ID,
    operationKey: OPERATION_KEY,
  }
  const plan = await service.plan(APPLICATION_ID, BOT_ID, input)
  assert.equal(plan.current.defaultSortOrder, null)
  assert.equal(plan.desired.defaultSortOrder, "creation-date")
  assert.equal(plan.desired.defaultForumLayout, "gallery")
  assert.deepEqual(plan.desired.defaultReactionEmoji, input.defaultReactionEmoji)
  const result = await service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
  assert.equal(result.status, "completed")
  assert.deepEqual(client.patchCalls[0]?.input, {
    defaultForumLayout: 2,
    defaultReactionEmoji: input.defaultReactionEmoji,
    defaultSortOrder: 1,
  })
  assert.equal(result.observed.name, "general")
  assert.doesNotMatch(JSON.stringify(activityStore.entries), /👍|general|Reviewed forum/)
})

function postingPolicyMetadata(overrides: Partial<DiscordChannelMetadata> = {}) {
  const value = forumMetadata({ flags: 2 ** 40, availableTags: [{ id: "123", name: "private-policy-tag", moderated: false,
    emojiId: null, emojiName: null, unknownFieldCount: 0 }], defaultTagSetting: null, ...overrides })
  if (value.type === 16) delete value.defaultForumLayout
  return value
}

function postingPolicyRequest(channelId = CHANNEL_ID): ChannelMetadataChangeRequest {
  return { auditReason: "Reviewed private posting policy", channelId, guildId: GUILD_ID,
    operationKey: "posting-policy-operation-001", requireTag: true, defaultTagFilter: "match-some" }
}

test("forum posting settings support exact forum and media targets with named views and preserved opaque flags", async () => {
  for (const type of [15, 16]) {
    const target = fixture(postingPolicyMetadata({ type }))
    const input = postingPolicyRequest()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    assert.equal(plan.current.requireTag, false)
    assert.equal(plan.current.defaultTagFilter, null)
    assert.equal(plan.desired.requireTag, true)
    assert.equal(plan.desired.defaultTagFilter, "match-some")
    assert.equal(plan.current.postingPolicy?.unmoderatedTagCount, 1)
    const result = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.responseMatched, true)
    assert.equal(result.readbackMatched, true)
    assert.deepEqual(target.client.patchCalls[0]?.input, { flags: 2 ** 40 + 16, defaultTagSetting: "match_some" })
    assert.doesNotMatch(JSON.stringify([target.activityStore.entries, [...target.operationStore.receipts.values()]]), /private-policy-tag|Reviewed private|match_some|flags|general/u)
  }
})

test("forum posting settings require explicit complete evidence and a locally eligible tag", async () => {
  for (const missing of ["flags", "availableTags", "defaultTagSetting"] as const) {
    const initial = postingPolicyMetadata()
    delete initial[missing]
    const target = fixture(initial)
    const read = await target.service.get(CHANNEL_ID)
    if (missing === "flags") assert.equal(Object.hasOwn(read.metadata, "requireTag"), false)
    if (missing === "defaultTagSetting") assert.equal(Object.hasOwn(read.metadata, "defaultTagFilter"), false)
    await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, postingPolicyRequest()), ChannelMetadataEvidenceError)
    assert.equal(target.client.patchCalls.length, 0)
  }
  for (const availableTags of [[], [{ id: "123", name: "moderated", moderated: true, emojiId: null, emojiName: null, unknownFieldCount: 0 }]]) {
    await assert.rejects(() => fixture(postingPolicyMetadata({ availableTags })).service.plan(APPLICATION_ID, BOT_ID, postingPolicyRequest()), /unmoderated/u)
  }
  await assert.rejects(() => fixture(metadata()).service.plan(APPLICATION_ID, BOT_ID, postingPolicyRequest()), /does not support/u)
})

test("forum posting settings reject raw flags and malformed named filter choices", () => {
  for (const fields of [{ requireTag: null }, { requireTag: 1 }, { defaultTagFilter: null },
    { defaultTagFilter: "match_all" }, { defaultTagFilter: 0 }, { flags: 16 }, { defaultTagSetting: "match_all" }]) {
    assert.throws(() => normalizeChannelMetadataChangeRequest({ ...postingPolicyRequest(), ...fields } as ChannelMetadataChangeRequest))
  }
})

test("forum posting settings no-op stays record-free with complete policy evidence", async () => {
  const target = fixture(postingPolicyMetadata({ flags: 2 ** 40 + 16, defaultTagSetting: "match_some" }))
  const input = postingPolicyRequest()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  assert.equal(plan.status, "already-current")
  assert.equal((await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)).status, "already-current")
  assert.equal(target.client.patchCalls.length, 0)
  assert.equal(target.operationStore.reserveCalls, 0)
  assert.deepEqual(target.activityStore.entries, [])
})

test("forum posting settings recheck current policy and authority after pending audit before PATCH", async () => {
  for (const drift of ["flags", "tags", "permissions", "reservation"] as const) {
    const target = fixture(postingPolicyMetadata())
    const input = postingPolicyRequest()
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    const append = target.activityStore.append.bind(target.activityStore)
    target.activityStore.append = async (entry) => {
      await append(entry)
      if (entry.status !== "pending") return
      if (drift === "flags") target.client.current.flags = 2 ** 41
      if (drift === "tags") target.client.current.availableTags![0]!.moderated = true
      if (drift === "permissions") target.client.permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL
      if (drift === "reservation") {
        const receipt = [...target.operationStore.receipts.values()][0]!
        receipt.activityId = "different-operation-owner"
      }
    }
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ChannelMetadataExecutionError)
    assert.equal(target.client.patchCalls.length, 0, drift)
    assert.equal([...target.operationStore.receipts.values()][0]?.status, "failed", drift)
    assert.equal(target.activityStore.entries.at(-1)?.status, "failed", drift)
  }
})

test("forum posting settings require both complete PATCH response and independent readback to match", async () => {
  for (const [index, source] of ["response", "readback"].entries()) {
    const channelId = `81000000000000000${index}`
    const target = fixture(postingPolicyMetadata({ id: channelId }), policy(channelId))
    const input = postingPolicyRequest(channelId)
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    if (source === "response") {
      const modify = target.client.modifyGuildChannelMetadata.bind(target.client)
      target.client.modifyGuildChannelMetadata = async (...args) => ({ ...await modify(...args), flags: 2 ** 40 })
    } else {
      const get = target.client.getGuildChannelMetadata.bind(target.client)
      target.client.getGuildChannelMetadata = async (id) => {
        const value = await get(id)
        if (target.client.patchCalls.length > 0) delete value.defaultTagSetting
        return value
      }
    }
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) =>
      error instanceof ChannelMetadataExecutionError && (error.result as { status: string }).status === "uncertain")
    assert.equal(target.client.patchCalls.length, 1)
    assert.equal([...target.operationStore.receipts.values()][0]?.status, "uncertain")
    assert.doesNotMatch(JSON.stringify(target.activityStore.entries), /private-policy-tag|Reviewed private|general/u)
  }
})

test("forum posting settings allow independent search defaults and disabling required tags without inventing missing evidence", async () => {
  const search = fixture(forumMetadata({ defaultTagSetting: null }))
  const input: ChannelMetadataChangeRequest = { ...postingPolicyRequest(), defaultTagFilter: "match-all" }
  delete input.requireTag
  const plan = await search.service.plan(APPLICATION_ID, BOT_ID, input)
  assert.equal(plan.current.requireTag, undefined)
  assert.equal((await search.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)).status, "completed")
  assert.deepEqual(search.client.patchCalls[0]?.input, { defaultTagSetting: "match_all" })
  const disable = fixture(postingPolicyMetadata({ flags: 2 ** 40 + 16, availableTags: [] }))
  const disableInput: ChannelMetadataChangeRequest = { ...postingPolicyRequest(), requireTag: false }
  delete disableInput.defaultTagFilter
  const disablePlan = await disable.service.plan(APPLICATION_ID, BOT_ID, disableInput)
  assert.equal((await disable.service.execute(APPLICATION_ID, BOT_ID, disableInput, disablePlan.digest)).status, "completed")
  assert.deepEqual(disable.client.patchCalls[0]?.input, { flags: 2 ** 40 })
})

test("forum posting settings bind every tag field and reject incomplete or swapped reservation evidence", async () => {
  const target = fixture(postingPolicyMetadata())
  const input = postingPolicyRequest()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  target.client.current.availableTags![0]!.name = "changed-tag"
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ChannelMetadataPlanChangedError)
  assert.equal(target.operationStore.reserveCalls, 0)
  target.client.current.availableTags![0]!.unknownFieldCount = 1
  await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, input), /unknown fields/u)
  const swapped = fixture(postingPolicyMetadata())
  const swappedPlan = await swapped.service.plan(APPLICATION_ID, BOT_ID, input)
  const reserve = swapped.operationStore.reserve.bind(swapped.operationStore)
  swapped.operationStore.reserve = async (receipt) => {
    const result = await reserve(receipt)
    return { ...result, receipt: { ...result.receipt, planDigest: "hmac-sha256:wrong-owner" } }
  }
  await assert.rejects(() => swapped.service.execute(APPLICATION_ID, BOT_ID, input, swappedPlan.digest))
  assert.deepEqual(swapped.activityStore.entries, [])
  assert.equal(swapped.client.patchCalls.length, 0)
})

test("forum posting settings preserve valid observed non-NFC tag names through policy plans and unrelated renames", async () => {
  const initial = postingPolicyMetadata()
  initial.availableTags![0]!.name = "cafe\u0301"
  const target = fixture(initial)
  const read = await target.service.get(CHANNEL_ID)
  assert.equal(read.metadata.postingPolicy?.availableTagCount, 1)
  const rename = request({ name: "renamed-forum", operationKey: "observed-non-nfc-rename-001" })
  const renamePlan = await target.service.plan(APPLICATION_ID, BOT_ID, rename)
  assert.equal((await target.service.execute(APPLICATION_ID, BOT_ID, rename, renamePlan.digest)).status, "completed")
  assert.equal(target.client.current.availableTags![0]!.name, "cafe\u0301")
  const input = postingPolicyRequest()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  target.client.current.availableTags![0]!.name = "caf\u00e9"
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ChannelMetadataPlanChangedError)
  assert.equal(target.client.patchCalls.length, 1)
  target.client.current.availableTags![0]!.name = "cafe\u0301"
  const result = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(target.client.current.availableTags![0]!.name, "cafe\u0301")
})

test("forum posting settings never retry timeout or rate-limit mutations and keep their outcomes uncertain", async () => {
  for (const [index, status] of [408, 429].entries()) {
    const channelId = `82000000000000000${index}`
    const target = fixture(postingPolicyMetadata({ id: channelId }), policy(channelId))
    const input = postingPolicyRequest(channelId)
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    target.client.patchError = new DiscordApiError({ message: "private server rejection", method: "PATCH",
      route: "/channels/{channel.id}", status })
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) =>
      error instanceof ChannelMetadataExecutionError && (error.result as { status: string }).status === "uncertain")
    assert.equal(target.client.patchCalls.length, 1)
    assert.equal([...target.operationStore.receipts.values()][0]?.status, "uncertain")
    assert.equal(target.activityStore.entries.at(-1)?.status, "uncertain")
    assert.doesNotMatch(JSON.stringify(target.activityStore.entries), /private server/u)
  }
})

test("forum defaults clear reaction and sort explicitly and reject absent evidence or incompatible type", async () => {
  const input: ChannelMetadataChangeRequest = {
    auditReason: "Clear defaults",
    channelId: CHANNEL_ID,
    defaultReactionEmoji: null,
    defaultSortOrder: null,
    guildId: GUILD_ID,
    operationKey: "forum-clear-defaults-001",
  }
  const { service } = fixture(forumMetadata({
    defaultReactionEmoji: { emojiId: null, emojiName: "👍" },
    defaultSortOrder: 1,
  }))
  const plan = await service.plan(APPLICATION_ID, BOT_ID, input)
  assert.equal(plan.desired.defaultReactionEmoji, null)
  assert.equal(plan.desired.defaultSortOrder, null)
  assert.equal((await service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)).status, "completed")
  for (const initial of [metadata(), metadata({ type: 15 })]) {
    await assert.rejects(() => fixture(initial).service.plan(APPLICATION_ID, BOT_ID, input))
  }
  await assert.rejects(() => fixture(forumMetadata({ type: 16 })).service.plan(
    APPLICATION_ID, BOT_ID, { ...input, defaultForumLayout: "list" },
  ))
})

test("forum defaults reject raw or malformed reaction and semantic values", () => {
  for (const fields of [
    { defaultReactionEmoji: { emojiId: null, emojiName: "words" } },
    { defaultReactionEmoji: { emojiId: "123", emojiName: "👍" } },
    { defaultReactionEmoji: { emojiId: null, emojiName: null } },
    { defaultReactionEmoji: { emojiId: null, emojiName: "👍", url: "https://example.com" } },
    { defaultSortOrder: 1 },
    { defaultForumLayout: "media" },
  ]) assert.throws(() => normalizeChannelMetadataChangeRequest({
    ...request(), ...fields,
  } as ChannelMetadataChangeRequest))
})

test("forum default evidence drift invalidates approval before a write", async () => {
  const { client, service } = fixture(forumMetadata())
  const input: ChannelMetadataChangeRequest = { ...request(), defaultForumLayout: "list" }
  const plan = await service.plan(APPLICATION_ID, BOT_ID, input)
  client.current.defaultReactionEmoji = { emojiId: null, emojiName: "👍" }
  await assert.rejects(() => service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ChannelMetadataPlanChangedError)
  assert.equal(client.patchCalls.length, 0)
})

test("custom forum reaction binds complete available guild emoji and role evidence", async () => {
  const input: ChannelMetadataChangeRequest = {
    ...request(), defaultReactionEmoji: { emojiId: "123", emojiName: null },
  }
  const { client, service } = fixture(forumMetadata())
  client.emojis = [{
    available: true, id: "123", managed: false, roleIds: [],
  }]
  const plan = await service.plan(APPLICATION_ID, BOT_ID, input)
  assert.equal(plan.forumEmojiEvidence?.selectedId, "123")
  assert.doesNotMatch(JSON.stringify(plan.forumEmojiEvidence), /private-emoji-name/)
  client.emojis[0]!.managed = true
  await assert.rejects(() => service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ChannelMetadataPlanChangedError)
  assert.equal(client.patchCalls.length, 0)
  client.emojis[0]!.roleIds = ["124"]
  await assert.rejects(() => service.plan(APPLICATION_ID, BOT_ID, input), ChannelMetadataEvidenceError)
  client.emojis[0]!.roleIds = []
  client.emojis[0]!.available = false
  await assert.rejects(() => service.plan(APPLICATION_ID, BOT_ID, input), ChannelMetadataEvidenceError)
  client.emojis = []
  await assert.rejects(() => service.plan(APPLICATION_ID, BOT_ID, input), ChannelMetadataEvidenceError)
})

test("forum default independent readback drift is reported without retry or content persistence", async () => {
  const channelId = "830000000000000001"
  const { client, service } = fixture(forumMetadata({ id: channelId }), policy(channelId))
  const input: ChannelMetadataChangeRequest = { ...request({ channelId }), defaultForumLayout: "list" }
  const plan = await service.plan(APPLICATION_ID, BOT_ID, input)
  client.driftReadback = true
  await assert.rejects(() => service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) => {
    assert(error instanceof ChannelMetadataExecutionError)
    assert.equal((error.result as { status: string }).status, "uncertain")
    assert.equal((error.result as { responseMatched: boolean }).responseMatched, true)
    assert.equal((error.result as { readbackMatched: boolean }).readbackMatched, false)
    return true
  })
  assert.equal(client.patchCalls.length, 1)
})

test("channel metadata request normalization preserves explicit fields and canonicalizes empty topic", () => {
  const normalized = normalizeChannelMetadataChangeRequest({
    auditReason: "Reviewed channel metadata",
    channelId: CHANNEL_ID,
    guildId: GUILD_ID,
    nsfw: false,
    operationKey: OPERATION_KEY,
    rateLimitPerUser: 0,
    topic: "",
  })

  assert.deepEqual(normalized.requestedFields, ["nsfw", "rateLimitPerUser", "topic"])
  assert.equal(normalized.topic, null)
  assert.equal(normalized.nsfw, false)
  assert.match(normalized.operationKeyHash, /^sha256:[a-f0-9]{64}$/)
})

test("channel metadata request normalization preserves semantic voice settings", () => {
  const normalized = normalizeChannelMetadataChangeRequest(voiceRequest())

  assert.deepEqual(normalized.requestedFields, [
    "bitrate",
    "rtcRegion",
    "userLimit",
    "videoQualityMode",
  ])
  assert.equal(normalized.bitrate, 128_000)
  assert.equal(normalized.rtcRegion, "us-central")
  assert.equal(normalized.userLimit, 25)
  assert.equal(normalized.videoQualityMode, "full")
})

test("channel metadata request normalization rejects missing, undefined, unknown, and invalid fields", () => {
  assert.throws(
    () => normalizeChannelMetadataChangeRequest({
      auditReason: "Reviewed",
      channelId: CHANNEL_ID,
      guildId: GUILD_ID,
      operationKey: OPERATION_KEY,
    }),
    /at least one explicit field/,
  )
  assert.throws(
    () => normalizeChannelMetadataChangeRequest({
      ...request(),
      name: undefined,
    } as unknown as ChannelMetadataChangeRequest),
    /cannot be undefined/,
  )
  assert.throws(
    () => normalizeChannelMetadataChangeRequest({
      ...request(),
      parentId: CHANNEL_ID,
    } as ChannelMetadataChangeRequest),
    /request is invalid/,
  )
  assert.throws(
    () => normalizeChannelMetadataChangeRequest(request({ rateLimitPerUser: 21_601 })),
    /between 0 and 21600/,
  )
})

test("channel metadata read returns a strict transient projection inside ordinary scope", async () => {
  const { service } = fixture()

  const result = await service.get(CHANNEL_ID)

  assert.equal(result.status, "ok")
  assert.equal(result.metadata.name, "general")
  assert.equal(result.metadata.topic, "General discussion")
  assert.deepEqual(result.metadata.applicableFields, [
    "defaultAutoArchiveDuration",
    "defaultThreadRateLimitPerUser",
    "name",
    "nsfw",
    "rateLimitPerUser",
    "topic",
  ])
  assert.deepEqual(result.privacy, {
    persistence: "none",
    rawPayloads: "omitted",
    text: "included",
    unknownFields: "counts-only",
  })
})

test("channel metadata planning preserves omitted fields and binds complete authority evidence", async () => {
  const { service } = fixture()

  const plan = await service.plan(APPLICATION_ID, BOT_ID, request())

  assert.equal(plan.status, "planned")
  assert.deepEqual(plan.requestedFields, ["name"])
  assert.deepEqual(plan.changedFields, ["name"])
  assert.equal(plan.current.topic, "General discussion")
  assert.equal(plan.desired.topic, "General discussion")
  assert.equal(plan.desired.name, "announcements")
  assert.equal(plan.access.viewChannel, true)
  assert.equal(plan.access.manageChannels, true)
  assert.match(plan.digest, /^hmac-sha256:[a-f0-9]{64}$/)
})

test("channel metadata planning rejects inapplicable fields and incomplete permission authority", async () => {
  const category = metadata({
    defaultAutoArchiveDuration: null,
    defaultThreadRateLimitPerUser: null,
    nsfw: null,
    rateLimitPerUser: null,
    topic: null,
    type: 4,
  })
  const categoryFixture = fixture(category)
  await assert.rejects(
    categoryFixture.service.plan(
      APPLICATION_ID,
      BOT_ID,
      {
        auditReason: "Reviewed channel metadata",
        channelId: CHANNEL_ID,
        guildId: GUILD_ID,
        operationKey: OPERATION_KEY,
        topic: "not applicable",
      },
    ),
    /does not support metadata field topic/,
  )

  const permissionFixture = fixture()
  permissionFixture.client.permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL
  await assert.rejects(
    permissionFixture.service.plan(APPLICATION_ID, BOT_ID, request()),
    ChannelMetadataEvidenceError,
  )

  const voice = metadata({
    bitrate: 96_000,
    defaultAutoArchiveDuration: null,
    defaultThreadRateLimitPerUser: null,
    topic: null,
    type: 2,
    userLimit: 0,
    videoQualityMode: 1,
  })
  const voiceFixture = fixture(voice)
  await assert.rejects(
    voiceFixture.service.plan(APPLICATION_ID, BOT_ID, request()),
    /effective channel-metadata authority/,
  )
  voiceFixture.client.permissions |= DISCORD_PERMISSIONS.CONNECT
  const voicePlan = await voiceFixture.service.plan(APPLICATION_ID, BOT_ID, request())
  assert.equal(voicePlan.access.connect, true)
  assert.deepEqual(voicePlan.access.requiredChangePermissions, [
    "MANAGE_CHANNELS",
    "VIEW_CHANNEL",
    "CONNECT",
  ])
})

test("channel metadata planning binds guild-owner authority without weakening exact bot evidence", async () => {
  const ownerFixture = fixture()
  ownerFixture.client.guildOwnerId = BOT_ID
  ownerFixture.client.permissions = 0n

  const plan = await ownerFixture.service.plan(APPLICATION_ID, BOT_ID, request())

  assert.equal(plan.access.botGuildOwner, true)
  assert.equal(plan.access.botAdministrator, false)
  assert.equal(plan.access.viewChannel, true)
  assert.equal(plan.access.manageChannels, true)

  const nonBotFixture = fixture()
  nonBotFixture.client.memberBot = false
  await assert.rejects(
    nonBotFixture.service.plan(APPLICATION_ID, BOT_ID, request()),
    /invalid connector membership evidence/,
  )

  const everyoneMemberRoleFixture = fixture()
  everyoneMemberRoleFixture.client.memberRoles = [GUILD_ID]
  await assert.rejects(
    everyoneMemberRoleFixture.service.plan(APPLICATION_ID, BOT_ID, request()),
    /invalid connector membership evidence/,
  )
})

test("channel metadata planning binds boost-aware voice limits and exact region availability", async () => {
  const { client, service } = fixture(voiceMetadata())
  client.permissions |= DISCORD_PERMISSIONS.CONNECT
  client.guildPremiumTier = 1

  const plan = await service.plan(APPLICATION_ID, BOT_ID, voiceRequest())

  assert.equal(plan.status, "planned")
  assert.deepEqual(plan.changedFields, [
    "bitrate",
    "rtcRegion",
    "userLimit",
    "videoQualityMode",
  ])
  assert.equal(plan.current.videoQualityMode, "automatic")
  assert.equal(plan.desired.videoQualityMode, "full")
  assert.deepEqual(plan.voiceSettings, {
    bitrateMaximum: 128_000,
    guildPremiumTier: 1,
    guildVipRegions: false,
    rtcRegionValidation: {
      inventoryCount: 1,
      inventoryDigest: plan.voiceSettings?.rtcRegionValidation.kind === "available"
        ? plan.voiceSettings.rtcRegionValidation.inventoryDigest
        : "missing",
      kind: "available",
      selected: {
        custom: false,
        deprecated: false,
        id: "us-central",
        name: "US Central",
        optimal: true,
        unknownFieldCount: 0,
      },
    },
    userLimitMaximum: 99,
  })
  assert.match(
    plan.voiceSettings?.rtcRegionValidation.kind === "available"
      ? plan.voiceSettings.rtcRegionValidation.inventoryDigest
      : "",
    /^hmac-sha256:[a-f0-9]{64}$/,
  )
  assert.equal(client.regionCalls, 1)

  const vip = fixture(voiceMetadata())
  vip.client.permissions |= DISCORD_PERMISSIONS.CONNECT
  vip.client.guildFeatures = ["VIP_REGIONS"]
  const vipPlan = await vip.service.plan(
    APPLICATION_ID,
    BOT_ID,
    voiceRequest({ bitrate: 384_000, rtcRegion: undefined }),
  )
  assert.equal(vipPlan.voiceSettings?.bitrateMaximum, 384_000)
  assert.equal(vipPlan.voiceSettings?.guildPremiumTier, 0)
  assert.equal(vipPlan.voiceSettings?.guildVipRegions, true)
  assert.deepEqual(
    vipPlan.voiceSettings?.rtcRegionValidation,
    { kind: "not-requested" },
  )
  assert.equal(vip.client.regionCalls, 0)
})

test("channel metadata planning validates voice and Stage limits and region selection", async () => {
  const cases: Array<{
    configure?: (client: FixtureClient) => void
    initial: DiscordChannelMetadata
    message: RegExp
    request: ChannelMetadataChangeRequest
  }> = [
    {
      initial: voiceMetadata(),
      message: /current 96000 bps limit/,
      request: voiceRequest({ bitrate: 96_001, rtcRegion: undefined }),
    },
    {
      initial: voiceMetadata(),
      message: /current 99 limit/,
      request: voiceRequest({ bitrate: 96_000, rtcRegion: undefined, userLimit: 100 }),
    },
    {
      initial: voiceMetadata({ bitrate: 64_000, type: 13 }),
      message: /current 64000 bps limit/,
      request: voiceRequest({ bitrate: 64_001, rtcRegion: undefined }),
    },
    {
      initial: voiceMetadata({ bitrate: 64_000, type: 13 }),
      message: /between 0 and 10000/,
      request: voiceRequest({ rtcRegion: undefined, userLimit: 10_001 }),
    },
    {
      initial: voiceMetadata(),
      message: /not available to this guild/,
      request: voiceRequest({ bitrate: 96_000, rtcRegion: "antarctica" }),
    },
    {
      configure(client) {
        client.regions[0] = { ...client.regions[0]!, deprecated: true }
      },
      initial: voiceMetadata(),
      message: /voice region is deprecated/,
      request: voiceRequest({ bitrate: 96_000 }),
    },
  ]

  for (const entry of cases) {
    const { client, service } = fixture(entry.initial)
    client.permissions |= DISCORD_PERMISSIONS.CONNECT
    entry.configure?.(client)
    await assert.rejects(
      async () => service.plan(APPLICATION_ID, BOT_ID, entry.request),
      entry.message,
    )
  }
})

test("automatic voice-region planning does not fetch a region inventory", async () => {
  const { client, service } = fixture(voiceMetadata({ rtcRegion: "us-central" }))
  client.permissions |= DISCORD_PERMISSIONS.CONNECT

  const plan = await service.plan(
    APPLICATION_ID,
    BOT_ID,
    voiceRequest({
      bitrate: undefined,
      rtcRegion: null,
      userLimit: undefined,
      videoQualityMode: undefined,
    }),
  )

  assert.deepEqual(plan.requestedFields, ["rtcRegion"])
  assert.deepEqual(plan.voiceSettings?.rtcRegionValidation, { kind: "automatic" })
  assert.equal(client.regionCalls, 0)
})

test("already-current channel metadata execution skips reservation, activity, and write", async () => {
  const { activityStore, client, operationStore, service } = fixture()
  const noChange = request({ name: "general" })
  const plan = await service.plan(APPLICATION_ID, BOT_ID, noChange)

  const result = await service.execute(
    APPLICATION_ID,
    BOT_ID,
    noChange,
    plan.digest,
  )

  assert.equal(result.status, "already-current")
  assert.equal(result.activityId, null)
  assert.equal(client.patchCalls.length, 0)
  assert.equal(operationStore.reserveCalls, 0)
  assert.equal(activityStore.entries.length, 0)
})

test("channel metadata execution writes only changed fields and records content-free evidence", async () => {
  const { activityStore, client, operationStore, service } = fixture()
  const change = request({
    name: "announcements",
    topic: null,
  })
  const plan = await service.plan(APPLICATION_ID, BOT_ID, change)

  const result = await service.execute(
    APPLICATION_ID,
    BOT_ID,
    change,
    plan.digest,
  )

  assert.equal(result.status, "completed")
  assert.equal(result.verification, "match")
  assert.equal(result.responseMatched, true)
  assert.equal(result.readbackMatched, true)
  assert.deepEqual(client.patchCalls, [{
    auditReason: "Reviewed channel metadata",
    channelId: CHANNEL_ID,
    input: { name: "announcements", topic: null },
  }])
  assert.deepEqual(
    activityStore.entries.map(({ status }) => status),
    ["pending", "completed"],
  )
  assert.equal(operationStore.reserveCalls, 1)
  assert.equal(operationStore.finishCalls, 1)
  const serialized = JSON.stringify(activityStore.entries)
  for (const forbidden of [
    "General discussion",
    "announcements",
    "Reviewed channel metadata",
    OPERATION_KEY,
  ]) {
    assert.equal(serialized.includes(forbidden), false)
  }
})

test("channel metadata execution writes an exact sparse voice patch and keeps activity content-free", async () => {
  const { activityStore, client, service } = fixture(voiceMetadata())
  client.permissions |= DISCORD_PERMISSIONS.CONNECT
  client.guildPremiumTier = 1
  const change = voiceRequest()
  const plan = await service.plan(APPLICATION_ID, BOT_ID, change)

  const result = await service.execute(
    APPLICATION_ID,
    BOT_ID,
    change,
    plan.digest,
  )

  assert.equal(result.status, "completed")
  assert.equal(result.responseMatched, true)
  assert.equal(result.readbackMatched, true)
  assert.deepEqual(client.patchCalls, [{
    auditReason: "Reviewed voice settings",
    channelId: CHANNEL_ID,
    input: {
      bitrate: 128_000,
      rtcRegion: "us-central",
      userLimit: 25,
      videoQualityMode: 2,
    },
  }])
  assert.equal(client.regionCalls, 2)
  const serialized = JSON.stringify(activityStore.entries)
  for (const forbidden of [
    "US Central",
    "us-central",
    "Private guild name",
    "Reviewed voice settings",
    change.operationKey,
  ]) {
    assert.equal(serialized.includes(forbidden), false)
  }
})

test("channel metadata execution rejects stale plans before reservation or write", async () => {
  const { client, operationStore, service } = fixture()
  const change = request()
  const plan = await service.plan(APPLICATION_ID, BOT_ID, change)
  client.current.position = 2

  await assert.rejects(
    service.execute(APPLICATION_ID, BOT_ID, change, plan.digest),
    ChannelMetadataPlanChangedError,
  )
  assert.equal(client.patchCalls.length, 0)
  assert.equal(operationStore.reserveCalls, 0)

  const typeDriftFixture = fixture()
  const topicChange: ChannelMetadataChangeRequest = {
    auditReason: "Reviewed channel metadata",
    channelId: CHANNEL_ID,
    guildId: GUILD_ID,
    operationKey: "channel-metadata-op-type-drift",
    topic: "Updated topic",
  }
  const topicPlan = await typeDriftFixture.service.plan(
    APPLICATION_ID,
    BOT_ID,
    topicChange,
  )
  typeDriftFixture.client.current = metadata({
    defaultAutoArchiveDuration: null,
    defaultThreadRateLimitPerUser: null,
    nsfw: null,
    rateLimitPerUser: null,
    topic: null,
    type: 4,
  })
  await assert.rejects(
    typeDriftFixture.service.execute(
      APPLICATION_ID,
      BOT_ID,
      topicChange,
      topicPlan.digest,
    ),
    ChannelMetadataPlanChangedError,
  )
  assert.equal(typeDriftFixture.operationStore.reserveCalls, 0)
})

test("channel metadata reconciliation recognizes only a completed matching receipt", async () => {
  const target = fixture()
  const change = request()
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, change)
  await target.service.execute(APPLICATION_ID, BOT_ID, change, plan.digest)

  await assert.rejects(
    target.service.plan(APPLICATION_ID, BOT_ID, change),
    /already been reserved/,
  )
  const converged = await target.service.reconcilePlan(
    APPLICATION_ID,
    BOT_ID,
    change,
  )
  assert.equal(converged.writeRequired, false)

  target.client.current.name = "later-drift"
  await assert.rejects(
    target.service.reconcilePlan(APPLICATION_ID, BOT_ID, change),
    /already been reserved/,
  )
})

test("channel metadata execution rejects voice capability and region inventory drift", async () => {
  const tierFixture = fixture(voiceMetadata())
  tierFixture.client.permissions |= DISCORD_PERMISSIONS.CONNECT
  tierFixture.client.guildPremiumTier = 1
  const tierRequest = voiceRequest({
    operationKey: "channel-metadata-tier-drift",
  })
  const tierPlan = await tierFixture.service.plan(APPLICATION_ID, BOT_ID, tierRequest)
  tierFixture.client.guildPremiumTier = 2

  await assert.rejects(
    tierFixture.service.execute(
      APPLICATION_ID,
      BOT_ID,
      tierRequest,
      tierPlan.digest,
    ),
    ChannelMetadataPlanChangedError,
  )
  assert.equal(tierFixture.client.patchCalls.length, 0)

  const regionFixture = fixture(voiceMetadata())
  regionFixture.client.permissions |= DISCORD_PERMISSIONS.CONNECT
  regionFixture.client.guildPremiumTier = 1
  const regionRequest = voiceRequest({
    operationKey: "channel-metadata-region-drift",
  })
  const regionPlan = await regionFixture.service.plan(APPLICATION_ID, BOT_ID, regionRequest)
  regionFixture.client.regions[0] = {
    ...regionFixture.client.regions[0]!,
    optimal: false,
  }

  await assert.rejects(
    regionFixture.service.execute(
      APPLICATION_ID,
      BOT_ID,
      regionRequest,
      regionPlan.digest,
    ),
    ChannelMetadataPlanChangedError,
  )
  assert.equal(regionFixture.client.patchCalls.length, 0)
})

test("channel metadata execution reports complete response or readback drift", async () => {
  const { client, service } = fixture()
  client.driftReadback = true
  const change = request()
  const plan = await service.plan(APPLICATION_ID, BOT_ID, change)

  const result = await service.execute(
    APPLICATION_ID,
    BOT_ID,
    change,
    plan.digest,
  )

  assert.equal(result.status, "completed-with-drift")
  assert.equal(result.responseMatched, true)
  assert.equal(result.readbackMatched, false)
  assert.equal(result.observed.position, 2)
})

test("channel metadata 4xx failures settle while ambiguous failures permanently block the channel", async () => {
  const failedFixture = fixture()
  failedFixture.client.patchError = new DiscordApiError({
    code: 50_013,
    message: "Discord rejected the request",
    method: "PATCH",
    route: `/channels/${CHANNEL_ID}`,
    status: 403,
  })
  const failedRequest = request({ operationKey: "channel-metadata-op-403" })
  const failedPlan = await failedFixture.service.plan(
    APPLICATION_ID,
    BOT_ID,
    failedRequest,
  )
  await assert.rejects(
    failedFixture.service.execute(
      APPLICATION_ID,
      BOT_ID,
      failedRequest,
      failedPlan.digest,
    ),
    (error: unknown) => {
      assert(error instanceof ChannelMetadataExecutionError)
      assert.deepEqual(
        (error.result as { status: string }).status,
        "failed",
      )
      return true
    },
  )

  const uncertainMetadata = metadata({ id: UNCERTAIN_CHANNEL_ID })
  const uncertainFixture = fixture(
    uncertainMetadata,
    policy(UNCERTAIN_CHANNEL_ID),
  )
  uncertainFixture.client.patchError = new Error("transport failed")
  const uncertainRequest = request({
    channelId: UNCERTAIN_CHANNEL_ID,
    operationKey: "channel-metadata-op-uncertain",
  })
  const uncertainPlan = await uncertainFixture.service.plan(
    APPLICATION_ID,
    BOT_ID,
    uncertainRequest,
  )
  await assert.rejects(
    uncertainFixture.service.execute(
      APPLICATION_ID,
      BOT_ID,
      uncertainRequest,
      uncertainPlan.digest,
    ),
    (error: unknown) => {
      assert(error instanceof ChannelMetadataExecutionError)
      assert.equal((error.result as { status: string }).status, "uncertain")
      return true
    },
  )

  const laterRequest = request({
    channelId: UNCERTAIN_CHANNEL_ID,
    operationKey: "channel-metadata-op-later",
  })
  await assert.rejects(
    uncertainFixture.service.execute(
      APPLICATION_ID,
      BOT_ID,
      laterRequest,
      uncertainPlan.digest,
    ),
    (error: unknown) => {
      assert(error instanceof ChannelMetadataExecutionError)
      assert.equal(
        (error.result as { status: string }).status,
        "blocked-prior-uncertain",
      )
      return true
    },
  )
})


const STRICT_FORUM_SETTING_CASES: Array<{
  fields: Partial<ChannelMetadataChangeRequest>
  drift: Partial<DiscordChannelMetadata>
  patch: ModifyChannelMetadataInput
}> = [
  { fields: { defaultReactionEmoji: { emojiId: null, emojiName: "👍" } }, drift: { defaultReactionEmoji: { emojiId: null, emojiName: "👎" } }, patch: { defaultReactionEmoji: { emojiId: null, emojiName: "👍" } } },
  { fields: { defaultSortOrder: "creation-date" }, drift: { defaultSortOrder: 1 }, patch: { defaultSortOrder: 1 } },
  { fields: { defaultForumLayout: "list" }, drift: { defaultForumLayout: 1 }, patch: { defaultForumLayout: 1 } },
  { fields: { defaultThreadRateLimitPerUser: 10 }, drift: { defaultThreadRateLimitPerUser: 3 }, patch: { defaultThreadRateLimitPerUser: 10 } },
  { fields: { defaultAutoArchiveDuration: 60 }, drift: { defaultAutoArchiveDuration: 4_320 }, patch: { defaultAutoArchiveDuration: 60 } },
  { fields: { rateLimitPerUser: 10 }, drift: { rateLimitPerUser: 3 }, patch: { rateLimitPerUser: 10 } },
  { fields: { requireTag: true }, drift: { flags: 2 ** 40 + 16 }, patch: { flags: 2 ** 40 + 16 } },
  { fields: { defaultTagFilter: "match-some" }, drift: { defaultTagSetting: "match_all" }, patch: { defaultTagSetting: "match_some" } },
]
let strictForumTargetSequence = 0
function strictForumFixture(type = 15) {
  strictForumTargetSequence += 1
  const channelId = (840000000000000000n + BigInt(strictForumTargetSequence)).toString()
  return { ...fixture(postingPolicyMetadata({ type, id: channelId }), policy(channelId)), channelId }
}
function strictForumRequest(channelId: string, fields: Partial<ChannelMetadataChangeRequest>): ChannelMetadataChangeRequest {
  return { auditReason: "Private reviewed forum settings", channelId, guildId: GUILD_ID,
    operationKey: OPERATION_KEY, ...fields }
}
function afterPending(target: ReturnType<typeof fixture>, effect: () => void) {
  const append = target.activityStore.append.bind(target.activityStore)
  target.activityStore.append = async (entry) => {
    await append(entry)
    if (entry.status === "pending") effect()
  }
}

test("every selected forum/media default rejects authority and selected-state drift before and after pending audit", async () => {
  for (const type of [15, 16]) for (const entry of STRICT_FORUM_SETTING_CASES) {
    if (type === 16 && entry.fields.defaultForumLayout !== undefined) continue
    for (const stage of ["before", "pending"]) for (const drift of ["permission", "overwrite", "bot", "roles", "guild", "selected-state", "receipt"]) {
      const target = strictForumFixture(type)
      const input = strictForumRequest(target.channelId, entry.fields)
      const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
      const change = () => {
        if (drift === "permission") target.client.permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL
        if (drift === "overwrite") target.client.current.permissionOverwrites = [{ id: GUILD_ID, type: 0, allow: "0", deny: DISCORD_PERMISSIONS.MANAGE_CHANNELS.toString() }]
        if (drift === "bot") target.client.memberBot = false
        if (drift === "roles") target.client.memberRoles = ["125"]
        if (drift === "guild") {
          const get = target.client.getGuild.bind(target.client)
          target.client.getGuild = async () => ({ ...await get(), id: OWNER_ID })
        }
        if (drift === "selected-state") Object.assign(target.client.current, entry.drift)
        if (drift === "receipt") {
          if (stage === "pending") [...target.operationStore.receipts.values()][0]!.activityId = "foreign-owner"
          else target.operationStore.receipts.set(`channel-metadata-change:${plan.operationKeyHash}`, {
            activityId: "foreign-owner", error: null, guildId: GUILD_ID, kind: "channel-metadata-change",
            operationKeyHash: plan.operationKeyHash, planDigest: plan.digest, resourceId: null,
            schemaVersion: 1, status: "pending", timestamp: "2026-08-21T12:00:00.000Z", verification: null,
          })
        }
      }
      if (stage === "pending") afterPending(target, change)
      else change()
      await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest),
        stage === "before" ? drift === "receipt" ? ChannelMetadataOperationConflictError : ChannelMetadataPlanChangedError : ChannelMetadataExecutionError,
        `${type}/${Object.keys(entry.fields)[0]}/${stage}/${drift}`)
      assert.equal(target.client.patchCalls.length, 0)
      if (stage === "pending") {
        assert.equal([...target.operationStore.receipts.values()][0]?.status, "failed")
        assert.equal([...target.operationStore.receipts.values()][0]?.resourceId, null)
        await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ChannelMetadataOperationConflictError)
      } else assert.equal(target.operationStore.reserveCalls, 0)
    }
  }
})

test("strict forum settings preserve sparse selected bodies and complete untouched metadata", async () => {
  for (const type of [15, 16]) for (const entry of STRICT_FORUM_SETTING_CASES) {
    if (type === 16 && entry.fields.defaultForumLayout !== undefined) continue
    const target = strictForumFixture(type)
    const input = strictForumRequest(target.channelId, entry.fields)
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    const result = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.responseMatched, true)
    assert.equal(result.readbackMatched, true)
    assert.deepEqual(target.client.patchCalls[0]?.input, entry.patch)
    assert.equal(target.client.patchCalls.length, 1)
    assert.equal(target.client.getCalls, 4)
    assert.equal(target.client.current.name, "general")
    assert.equal(target.client.current.position, 1)
    assert.equal(target.client.current.availableTags?.[0]?.name, "private-policy-tag")
  }
})

test("strict forum selection uses requested presence even when the selected default is unchanged", async () => {
  const target = strictForumFixture()
  const input = strictForumRequest(target.channelId, { defaultReactionEmoji: null, name: "renamed-forum" })
  const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
  assert.deepEqual(plan.changedFields, ["name"])
  afterPending(target, () => { target.client.permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL })
  await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ChannelMetadataExecutionError)
  assert.equal(target.client.patchCalls.length, 0)
})

test("strict forum no-op remains record-free and unrelated generic/nonforum changes keep legacy flow", async () => {
  const noOp = strictForumFixture()
  const noOpInput = strictForumRequest(noOp.channelId, { defaultReactionEmoji: null })
  const noOpPlan = await noOp.service.plan(APPLICATION_ID, BOT_ID, noOpInput)
  assert.equal((await noOp.service.execute(APPLICATION_ID, BOT_ID, noOpInput, noOpPlan.digest)).status, "already-current")
  assert.equal(noOp.operationStore.reserveCalls, 0)
  assert.deepEqual(noOp.activityStore.entries, [])
  for (const initial of [postingPolicyMetadata(), metadata(), voiceMetadata()]) {
    for (const fields of initial.type === 15 ? [{ name: "renamed" }, { topic: "new topic" }, { nsfw: true }]
      : initial.type === 2 ? [{ rateLimitPerUser: 10 }] : [{ rateLimitPerUser: 10 }, { defaultThreadRateLimitPerUser: 10 }, { defaultAutoArchiveDuration: 60 }]) {
      const target = fixture(initial)
      if (initial.type === 2) target.client.permissions |= DISCORD_PERMISSIONS.CONNECT
      const input = strictForumRequest(CHANNEL_ID, fields)
      const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
      afterPending(target, () => { target.client.permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL })
      assert.equal((await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)).status, "completed")
      assert.equal(target.client.getCalls, 3)
      assert.equal(target.client.patchCalls.length, 1)
    }
  }
})

test("strict forum settings reject corrupted returned reservations before pending activity", async () => {
  for (const patch of [{ activityId: "other-owner" }, { kind: "forum-tag-change" }, { status: "completed" },
    { guildId: OWNER_ID }, { resourceId: CHANNEL_ID }, { operationKeyHash: "sha256:other-owner" },
    { planDigest: "hmac-sha256:other-owner" }, { schemaVersion: 2 }, { timestamp: "2020-01-01T00:00:00.000Z" },
    { error: "UnexpectedError" }, { verification: "match" }]) {
    const target = strictForumFixture()
    const input = strictForumRequest(target.channelId, { defaultReactionEmoji: { emojiId: null, emojiName: "👍" } })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    const reserve = target.operationStore.reserve.bind(target.operationStore)
    target.operationStore.reserve = async (receipt) => {
      const result = await reserve(receipt)
      return { ...result, receipt: Object.assign(result.receipt, patch) } as OperationReservation
    }
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ChannelMetadataOperationConflictError)
    assert.deepEqual(target.activityStore.entries, [])
    assert.equal(target.client.patchCalls.length, 0)
  }
})

test("strict forum settings recheck every pending receipt field after audit and final async evidence", async () => {
  for (const stage of ["audit", "roles", "emoji"]) for (const patch of [{ activityId: "other-owner" }, { kind: "forum-tag-change" }, { status: "completed" },
    { guildId: OWNER_ID }, { resourceId: CHANNEL_ID }, { operationKeyHash: "sha256:other-owner" },
    { planDigest: "hmac-sha256:other-owner" }, { schemaVersion: 2 }, { timestamp: "2020-01-01T00:00:00.000Z" },
    { error: "UnexpectedError" }, { verification: "match" }, { additionalField: "private-extra" }]) {
    const target = strictForumFixture()
    target.client.emojis = [{ id: "123", available: true, managed: true, roleIds: [] }]
    const input = strictForumRequest(target.channelId, { defaultReactionEmoji: { emojiId: "123", emojiName: null } })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    let pending = false
    const corrupt = () => Object.assign([...target.operationStore.receipts.values()][0]!, patch)
    afterPending(target, () => { pending = true; if (stage === "audit") corrupt() })
    if (stage === "roles") {
      const get = target.client.getGuildRoles.bind(target.client)
      target.client.getGuildRoles = async () => { const roles = await get(); if (pending) corrupt(); return roles }
    }
    if (stage === "emoji") {
      const get = target.client.listGuildEmojiEligibility.bind(target.client)
      target.client.listGuildEmojiEligibility = async () => { const emojis = await get(); if (pending) corrupt(); return emojis }
    }
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ChannelMetadataExecutionError)
    assert.equal(target.client.patchCalls.length, 0, `${stage}/${Object.keys(patch)[0]}`)
    assert.equal([...target.operationStore.receipts.values()][0]?.status, "failed")
  }
})

test("custom default reaction rejects unknown roles and malformed complete inventory rows before reservation", async () => {
  const selected = { id: "123", available: true, managed: false, roleIds: [] as string[] }
  const sparseInventory = new Array<DiscordGuildEmojiEligibility>(2)
  sparseInventory[0] = selected
  const sparseRoles = new Array<string>(2)
  sparseRoles[0] = GUILD_ID
  for (const emojis of [
    [{ ...selected, roleIds: [GUILD_ID, OWNER_ID] }], [selected, { id: "124", available: false, managed: true, roleIds: [OWNER_ID] }],
    sparseInventory, [{ ...selected, roleIds: sparseRoles }], [{ ...selected, roleIds: [GUILD_ID, GUILD_ID] }],
    [{ ...selected, available: undefined }], [{ ...selected, managed: undefined }], [{ ...selected, managed: "true" }],
    [selected, selected], [{ ...selected, extra: "private-unknown-field" }],
  ]) {
    const target = strictForumFixture()
    target.client.emojis = emojis as DiscordGuildEmojiEligibility[]
    const input = strictForumRequest(target.channelId, { defaultReactionEmoji: { emojiId: "123", emojiName: null } })
    await assert.rejects(() => target.service.plan(APPLICATION_ID, BOT_ID, input), ChannelMetadataEvidenceError)
    assert.equal(target.operationStore.reserveCalls, 0)
    assert.equal(target.client.patchCalls.length, 0)
  }
})

test("custom default reaction binds both managed transitions and complete unselected eligibility after pending audit", async () => {
  for (const type of [15, 16]) for (const managed of [false, true]) for (const drift of ["managed", "available", "selected-roles", "unselected-roles"]) {
    const target = strictForumFixture(type)
    target.client.emojis = [{ id: "123", available: true, managed, roleIds: [GUILD_ID] }, { id: "124", available: false, managed: false, roleIds: [] }]
    const input = strictForumRequest(target.channelId, { defaultReactionEmoji: { emojiId: "123", emojiName: null } })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    afterPending(target, () => {
      if (drift === "managed") target.client.emojis[0]!.managed = !managed
      if (drift === "available") target.client.emojis[0]!.available = false
      if (drift === "selected-roles") target.client.emojis[0]!.roleIds = [OWNER_ID]
      if (drift === "unselected-roles") target.client.emojis[1]!.roleIds = [GUILD_ID]
    })
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), ChannelMetadataExecutionError)
    assert.equal(target.client.patchCalls.length, 0)
    assert.equal([...target.operationStore.receipts.values()][0]?.status, "failed")
  }
})

test("managed default reaction and Unicode/clear selection preserve exact one-shot verification", async () => {
  for (const reaction of [{ emojiId: "123", emojiName: null }, { emojiId: null, emojiName: "👍" }, null]) {
    const target = strictForumFixture()
    if (reaction === null) target.client.current.defaultReactionEmoji = { emojiId: null, emojiName: "👍" }
    target.client.emojis = [{ id: "123", available: true, managed: true, roleIds: [GUILD_ID] }]
    let inventoryReads = 0
    const list = target.client.listGuildEmojiEligibility.bind(target.client)
    target.client.listGuildEmojiEligibility = async () => { inventoryReads += 1; return list() }
    const input = strictForumRequest(target.channelId, { defaultReactionEmoji: reaction })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    const result = await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(inventoryReads, reaction?.emojiId ? 3 : 0)
    assert.deepEqual(target.client.patchCalls[0]?.input, { defaultReactionEmoji: reaction })
    assert.doesNotMatch(JSON.stringify([target.activityStore.entries, [...target.operationStore.receipts.values()]]), /Private reviewed|private-policy-tag|general|roleIds|managed/u)
  }
})

test("every strict forum default treats response and independent GET contradictions as uncertain", async () => {
  for (const type of [15, 16]) for (const entry of STRICT_FORUM_SETTING_CASES) for (const source of ["response", "readback"]) {
    if (type === 16 && entry.fields.defaultForumLayout !== undefined) continue
    const target = strictForumFixture(type)
    const input = strictForumRequest(target.channelId, entry.fields)
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    if (source === "response") {
      const modify = target.client.modifyGuildChannelMetadata.bind(target.client)
      target.client.modifyGuildChannelMetadata = async (...args) => ({ ...await modify(...args), position: 2 })
    } else target.client.driftReadback = true
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) => {
      assert(error instanceof ChannelMetadataExecutionError)
      assert.equal((error.result as { status: string }).status, "uncertain")
      assert.equal((error.result as { responseMatched: boolean }).responseMatched, source !== "response")
      assert.equal((error.result as { readbackMatched: boolean }).readbackMatched, source !== "readback")
      return true
    })
    assert.equal(target.client.patchCalls.length, 1)
    assert.equal([...target.operationStore.receipts.values()][0]?.status, "uncertain")
  }
})

test("strict forum settings stop after final cancellation and never persist caller-authored error names", async () => {
  for (const stage of ["mutation", "final-evidence"]) {
    const target = strictForumFixture()
    const input = strictForumRequest(target.channelId, { defaultReactionEmoji: { emojiId: null, emojiName: "👍" } })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    const privateError = new Error("PrivateErrorMessageMarker")
    privateError.name = "PrivateErrorNameMarker"
    const controller = new AbortController()
    if (stage === "mutation") target.client.patchError = privateError
    else {
      let pending = false
      afterPending(target, () => { pending = true })
      const get = target.client.getGuildRoles.bind(target.client)
      target.client.getGuildRoles = async () => { const roles = await get(); if (pending) controller.abort(privateError); return roles }
    }
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest, { signal: controller.signal }), ChannelMetadataExecutionError)
    assert.equal(target.client.patchCalls.length, stage === "mutation" ? 1 : 0)
    assert.equal([...target.operationStore.receipts.values()][0]?.status, stage === "mutation" ? "uncertain" : "failed")
    assert.doesNotMatch(JSON.stringify([target.activityStore.entries, [...target.operationStore.receipts.values()]]), /PrivateErrorMessageMarker|PrivateErrorNameMarker/u)
  }
})


test("strict forum identity and complete request changes invalidate review before reservation", async () => {
  for (const field of ["application", "bot", "channel", "auditReason", "operationKey", "reaction", "selectedFields"]) {
    const target = strictForumFixture()
    const input = strictForumRequest(target.channelId, { defaultReactionEmoji: { emojiId: null, emojiName: "👍" } })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    if (field === "channel") input.channelId = CHANNEL_ID
    if (field === "auditReason") input.auditReason = "Other private reason"
    if (field === "operationKey") input.operationKey = "other-metadata-operation-key"
    if (field === "reaction") input.defaultReactionEmoji = { emojiId: null, emojiName: "👎" }
    if (field === "selectedFields") input.nsfw = false
    if (field === "channel") {
      const get = target.client.getGuildChannelMetadata.bind(target.client)
      target.client.getGuildChannelMetadata = async () => get(target.channelId)
    }
    await assert.rejects(() => target.service.execute(
      field === "application" ? OWNER_ID : APPLICATION_ID,
      field === "bot" ? OWNER_ID : BOT_ID,
      input, plan.digest,
    ), ChannelMetadataPlanChangedError)
    assert.equal(target.operationStore.reserveCalls, 0)
    assert.equal(target.client.patchCalls.length, 0)
  }
})

test("strict forum final receipt reread rejects disappearance and cancellation before PATCH", async () => {
  for (const drift of ["removed", "cancelled"]) {
    const target = strictForumFixture()
    const input = strictForumRequest(target.channelId, { defaultSortOrder: "creation-date" })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    const controller = new AbortController()
    const get = target.operationStore.get.bind(target.operationStore)
    let postPendingReads = 0
    let pending = false
    afterPending(target, () => { pending = true })
    target.operationStore.get = async (...args) => {
      const receipt = await get(...args)
      if (pending) postPendingReads += 1
      if (postPendingReads === 2) {
        if (drift === "removed") return undefined
        controller.abort(new Error("private cancellation reason"))
      }
      return receipt
    }
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest, { signal: controller.signal }), ChannelMetadataExecutionError)
    assert.equal(postPendingReads, 2)
    assert.equal(target.client.patchCalls.length, 0)
    assert.equal([...target.operationStore.receipts.values()][0]?.status, "failed")
  }
})

test("strict forum custom reaction accepts known bot-role eligibility without inventory projection expansion", async () => {
  const botRoleId = "126"
  for (const managed of [false, true]) {
    const target = strictForumFixture()
    target.client.memberRoles = [botRoleId]
    const getRoles = target.client.getGuildRoles.bind(target.client)
    target.client.getGuildRoles = async () => [...await getRoles(), {
      id: botRoleId, managed: false, name: "private-bot-role", permissions: "0", position: 1,
    }]
    target.client.emojis = [{ id: "123", available: true, managed, roleIds: [botRoleId] }]
    const input = strictForumRequest(target.channelId, { defaultReactionEmoji: { emojiId: "123", emojiName: null } })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    assert.equal((await target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest)).status, "completed")
    assert.deepEqual(target.client.patchCalls[0]?.input, { defaultReactionEmoji: { emojiId: "123", emojiName: null } })
    assert.doesNotMatch(JSON.stringify([target.activityStore.entries, [...target.operationStore.receipts.values()]]), /private-bot-role|roleIds|managed/u)
  }
})

test("strict forum defaults keep refusal versus ambiguous mutation and acknowledged readback errors distinct", async () => {
  for (const stage of ["mutation", "readback"]) for (const status of [403, 408, 429]) {
    const target = strictForumFixture()
    const input = strictForumRequest(target.channelId, { defaultSortOrder: "creation-date" })
    const plan = await target.service.plan(APPLICATION_ID, BOT_ID, input)
    const apiError = new DiscordApiError({ message: "private refusal message", method: stage === "mutation" ? "PATCH" : "GET",
      route: "/channels/{channel.id}", status, code: 50013 })
    if (stage === "mutation") target.client.patchError = apiError
    else {
      const get = target.client.getGuildChannelMetadata.bind(target.client)
      target.client.getGuildChannelMetadata = async (id) => {
        if (target.client.patchCalls.length) throw apiError
        return get(id)
      }
    }
    const expected = stage === "mutation" && status === 403 ? "failed" : "uncertain"
    await assert.rejects(() => target.service.execute(APPLICATION_ID, BOT_ID, input, plan.digest), (error: unknown) => {
      assert(error instanceof ChannelMetadataExecutionError)
      assert.equal((error.result as { status: string }).status, expected)
      assert.equal((error.result as { error: string }).error, `DiscordApiError.${status}.50013`)
      return true
    })
    assert.equal(target.client.patchCalls.length, 1)
    assert.equal([...target.operationStore.receipts.values()][0]?.status, expected)
    assert.doesNotMatch(JSON.stringify(target.activityStore.entries), /private refusal/u)
  }
})
