import assert from "node:assert/strict"
import { once } from "node:events"
import { chmodSync } from "node:fs"
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { spawn } from "node:child_process"
import test from "node:test"

import { CONNECTOR_LIMITS } from "../src/constants.js"

import {
  WriteCoordinationConflictError,
  WriteCoordinationQuarantinedError,
  WriteCoordinationResolutionError,
  WriteCoordinationStateError,
  GuildBotProfileExecutionError,
  GuildMediaExecutionError,
} from "../src/errors.js"
import {
  FileOperationStore,
  operationKeyHash,
  type DirectMessageOperationReceipt,
  type OperationKind,
  type OperationReceipt,
  type OperationReservation,
  type OperationStore,
  type StandardGuildOperationKind,
  type StandardOperationReceipt,
  type StandardApplicationOperationReceipt,
} from "../src/operation-store.js"
import {
  FileWriteCoordinator,
  WRITE_COORDINATION_GUILD_COLLECTIONS,
  writeApplicationCollectionTarget,
  writeCoordinationTargetHash,
  writeGuildCollectionTarget,
  writeGuildDepartureTargets,
  writeResourceTarget,
  type WriteCoordinationIntent,
  type WriteCoordinationTarget,
} from "../src/write-coordination.js"

const CHANNEL_ID = "200000000000000001"
const APPLICATION_ID = "150000000000000001"
const OTHER_CHANNEL_ID = "200000000000000002"
const GUILD_ID = "100000000000000001"
const MESSAGE_ID = "300000000000000001"
const OPERATION_KEY = "coordination-operation-0001"
const OTHER_OPERATION_KEY = "coordination-operation-0002"
const PLAN_DIGEST = `hmac-sha256:${"a".repeat(64)}`
const OTHER_PLAN_DIGEST = `hmac-sha256:${"b".repeat(64)}`
const CLAIM_ID = `claim_${"c".repeat(32)}`
const OTHER_CLAIM_ID = `claim_${"d".repeat(32)}`
const DEAD_PID = 2_000_000_000

class MemoryOperationStore implements OperationStore {
  readonly receipts = new Map<string, OperationReceipt>()

  #key(kind: OperationKind, hash: string): string {
    return `${kind}\0${hash}`
  }

  async finish(receipt: OperationReceipt): Promise<void> {
    this.receipts.set(this.#key(receipt.kind, receipt.operationKeyHash), receipt)
  }

  async get(
    kind: OperationKind,
    hash: string,
  ): Promise<OperationReceipt | undefined> {
    return this.receipts.get(this.#key(kind, hash))
  }

  async reserve(receipt: OperationReceipt): Promise<OperationReservation> {
    const key = this.#key(receipt.kind, receipt.operationKeyHash)
    const existing = this.receipts.get(key)
    if (existing) return { created: false, receipt: existing }
    this.receipts.set(key, receipt)
    return { created: true, receipt }
  }
}

class UnreadableOperationStore extends MemoryOperationStore {
  override async get(): Promise<OperationReceipt | undefined> {
    throw new Error("receipt store unavailable")
  }
}

function intent(
  targets: readonly WriteCoordinationTarget[] = [
    writeResourceTarget("channel", CHANNEL_ID),
  ],
  options: {
    kind?: OperationKind
    operationKey?: string
    planDigest?: string
  } = {},
): WriteCoordinationIntent {
  return {
    kind: options.kind || "channel-metadata-change",
    operationKeyHash: operationKeyHash(options.operationKey || OPERATION_KEY),
    planDigest: options.planDigest || PLAN_DIGEST,
    targets,
  }
}

function receipt(
  status: OperationReceipt["status"],
  options: {
    kind?: StandardGuildOperationKind
    operationKey?: string
    planDigest?: string
  } = {},
): StandardOperationReceipt {
  const kind = options.kind || "channel-metadata-change"
  const operationKeyHashValue = operationKeyHash(options.operationKey || OPERATION_KEY)
  return {
    activityId: "activity-0001",
    error: ["failed", "uncertain"].includes(status) ? "DiscordApiError.unknown" : null,
    guildId: GUILD_ID,
    kind,
    operationKeyHash: operationKeyHashValue,
    planDigest: options.planDigest || PLAN_DIGEST,
    resourceId: status === "completed" ? CHANNEL_ID : null,
    schemaVersion: 1,
    status,
    timestamp: "2026-08-22T01:00:00.000Z",
    verification: status === "completed" ? "match" : null,
  }
}

async function fixture(context: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-coordination-"))
  context.after(() => rm(root, { force: true, recursive: true }))
  const directory = join(root, "coordination")
  const operationStore = new MemoryOperationStore()
  const coordinator = new FileWriteCoordinator(directory, operationStore)
  return { coordinator, directory, operationStore, root }
}

async function initializeState(directory: string): Promise<void> {
  await mkdir(join(directory, "claims"), { mode: 0o700, recursive: true })
  await mkdir(join(directory, "staging"), { mode: 0o700, recursive: true })
  await mkdir(join(directory, "retired"), { mode: 0o700, recursive: true })
  await mkdir(join(directory, "resolutions"), { mode: 0o700, recursive: true })
}

async function writeStaleClaim(options: {
  claimId?: string
  directory: string
  kind?: OperationKind
  operationKey?: string
  ownerPid?: number
  planDigest?: string
  targets?: readonly WriteCoordinationTarget[]
}): Promise<void> {
  await initializeState(options.directory)
  const targets = [...(options.targets || [writeResourceTarget("channel", CHANNEL_ID)])]
  const record = {
    claimId: options.claimId || CLAIM_ID,
    createdAt: "2026-08-22T00:00:00.000Z",
    kind: options.kind || "channel-metadata-change",
    operationKeyHash: operationKeyHash(options.operationKey || OPERATION_KEY),
    ownerPid: options.ownerPid || DEAD_PID,
    planDigest: options.planDigest || PLAN_DIGEST,
    schemaVersion: 1,
    targets,
  }
  for (const target of targets) {
    const directory = join(
      options.directory,
      "claims",
      writeCoordinationTargetHash(target),
    )
    await mkdir(directory, { mode: 0o700 })
    await writeFile(
      join(directory, "claim.json"),
      `${JSON.stringify(record)}\n`,
      { mode: 0o600 },
    )
  }
}

async function claimFiles(directory: string): Promise<string[]> {
  const claims = join(directory, "claims")
  const targetDirectories = await readdir(claims).catch(() => [])
  return targetDirectories.map((target) => join(claims, target, "claim.json"))
}

test("write targets are strict, domain-hashed, and collection-aware", () => {
  const channel = writeResourceTarget("channel", CHANNEL_ID)
  const collection = writeGuildCollectionTarget("channels", GUILD_ID)
  const integration = writeResourceTarget("integration", MESSAGE_ID)
  const integrations = writeGuildCollectionTarget("integrations", GUILD_ID)
  const incidentActions = writeGuildCollectionTarget("incident-actions", GUILD_ID)
  const community = writeGuildCollectionTarget("community", GUILD_ID)
  const webhooks = writeGuildCollectionTarget("webhooks", GUILD_ID)
  const applicationEmojis = writeApplicationCollectionTarget(
    "emojis",
    APPLICATION_ID,
  )
  const globalApplicationCommands = writeApplicationCollectionTarget(
    "global-application-commands",
    APPLICATION_ID,
  )
  const applicationEntitlements = writeApplicationCollectionTarget(
    "entitlements",
    APPLICATION_ID,
  )

  assert.deepEqual(channel, { id: CHANNEL_ID, kind: "channel" })
  assert.deepEqual(collection, {
    collection: "channels",
    guildId: GUILD_ID,
    kind: "guild-collection",
  })
  assert.deepEqual(integration, { id: MESSAGE_ID, kind: "integration" })
  assert.deepEqual(integrations, {
    collection: "integrations",
    guildId: GUILD_ID,
    kind: "guild-collection",
  })
  assert.deepEqual(incidentActions, {
    collection: "incident-actions",
    guildId: GUILD_ID,
    kind: "guild-collection",
  })
  assert.deepEqual(community, {
    collection: "community",
    guildId: GUILD_ID,
    kind: "guild-collection",
  })
  assert.deepEqual(webhooks, {
    collection: "webhooks",
    guildId: GUILD_ID,
    kind: "guild-collection",
  })
  assert.deepEqual(applicationEmojis, {
    applicationId: APPLICATION_ID,
    collection: "emojis",
    kind: "application-collection",
  })
  assert.deepEqual(globalApplicationCommands, {
    applicationId: APPLICATION_ID,
    collection: "global-application-commands",
    kind: "application-collection",
  })
  assert.deepEqual(applicationEntitlements, {
    applicationId: APPLICATION_ID,
    collection: "entitlements",
    kind: "application-collection",
  })
  assert.match(writeCoordinationTargetHash(channel), /^[a-f0-9]{64}$/)
  assert.equal(
    writeCoordinationTargetHash(channel),
    writeCoordinationTargetHash(channel),
  )
  assert.notEqual(
    writeCoordinationTargetHash(channel),
    writeCoordinationTargetHash(writeResourceTarget("message", CHANNEL_ID)),
  )
  assert.throws(() => writeResourceTarget("channel", "invalid"), /target is invalid/)
  assert.throws(
    () => writeGuildCollectionTarget("channels", "invalid"),
    /target is invalid/,
  )
  assert.throws(
    () => writeApplicationCollectionTarget("emojis", "invalid"),
    /target is invalid/,
  )
})

test("coordination isolates guild Community changes to the exact collection", async (context) => {
  const { coordinator, directory } = await fixture(context)
  const community = writeGuildCollectionTarget("community", GUILD_ID)
  const result = await coordinator.run({
    kind: "guild-community-change",
    operationKeyHash: operationKeyHash(OPERATION_KEY),
    planDigest: PLAN_DIGEST,
    targets: [community],
  }, async () => (await claimFiles(directory)).length)

  assert.equal(result, 1)
  assert.deepEqual(await claimFiles(directory), [])
  await assert.rejects(
    () => coordinator.run({
      kind: "guild-community-change",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [writeGuildCollectionTarget("guild-settings", GUILD_ID)],
    }, async () => "unsafe"),
    /requires the exact Community collection target/u,
  )
  await assert.rejects(
    () => coordinator.run({
      kind: "guild-community-change",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [writeResourceTarget("channel", CHANNEL_ID)],
    }, async () => "unsafe"),
    /requires the exact Community collection target/u,
  )
})

test("guild departure claims every modeled collection for one exact guild", async (context) => {
  const { coordinator, directory } = await fixture(context)
  const targets = writeGuildDepartureTargets(GUILD_ID)

  assert.deepEqual(
    targets,
    WRITE_COORDINATION_GUILD_COLLECTIONS.map((collection) => ({
      collection,
      guildId: GUILD_ID,
      kind: "guild-collection",
    })),
  )
  const claimCount = await coordinator.run(intent(targets, {
    kind: "guild-departure",
  }), async () => (await claimFiles(directory)).length)

  assert.equal(claimCount, WRITE_COORDINATION_GUILD_COLLECTIONS.length)
  assert.deepEqual(await claimFiles(directory), [])

  const blockedTarget = writeGuildCollectionTarget("channels", GUILD_ID)
  await writeStaleClaim({ directory, targets: [blockedTarget] })
  const blockingCoordinator = new FileWriteCoordinator(
    directory,
    new MemoryOperationStore(),
    { processAlive: (pid) => pid === DEAD_PID },
  )
  let callbackCalled = false
  await assert.rejects(
    () => blockingCoordinator.run(intent(targets, {
      kind: "guild-departure",
      operationKey: OTHER_OPERATION_KEY,
    }), async () => {
      callbackCalled = true
      return "unsafe"
    }),
    WriteCoordinationConflictError,
  )
  assert.equal(callbackCalled, false)
  await assert.rejects(
    () => coordinator.run(intent(targets.slice(1), {
      kind: "guild-departure",
      operationKey: OTHER_OPERATION_KEY,
    }), async () => "unsafe"),
    /requires .* targets for guild-departure/u,
  )
  await assert.rejects(
    () => coordinator.run(intent(targets.map((target, index) => (
      index === 0 && target.kind === "guild-collection"
        ? { ...target, guildId: "100000000000000002" }
        : target
    )), {
      kind: "guild-departure",
      operationKey: OTHER_OPERATION_KEY,
    }), async () => "unsafe"),
    /requires every modeled collection for one exact guild/u,
  )
  assert.throws(
    () => writeGuildDepartureTargets("invalid"),
    /target is invalid/u,
  )
})

test("coordination rejects invalid construction and intent identities", async (context) => {
  const operationStore = new MemoryOperationStore()
  assert.throws(
    () => new FileWriteCoordinator("relative", operationStore),
    /normalized absolute path/,
  )
  assert.throws(
    () => new FileWriteCoordinator("/test/coordination", operationStore, {
      ownerPid: 0,
    }),
    /owner PID is invalid/,
  )

  const { directory } = await fixture(context)
  const invalidClaimId = new FileWriteCoordinator(directory, operationStore, {
    randomId: () => "invalid",
  })
  await assert.rejects(
    () => invalidClaimId.run(intent(), async () => "unsafe"),
    WriteCoordinationStateError,
  )
  const coordinator = new FileWriteCoordinator(directory, operationStore)
  await assert.rejects(
    () => coordinator.run({
      ...intent(),
      operationKeyHash: "invalid",
    }, async () => "unsafe"),
    WriteCoordinationStateError,
  )
  assert.deepEqual(await claimFiles(directory), [])

  await assert.rejects(
    () => invalidClaimId.run(intent([
      writeApplicationCollectionTarget("emojis", APPLICATION_ID),
    ]), async () => "unsafe"),
    /target scope does not match its operation/,
  )
  await assert.rejects(
    () => invalidClaimId.run(intent([
      writeGuildCollectionTarget("emojis", GUILD_ID),
    ], {
      kind: "application-emoji-change",
    }), async () => "unsafe"),
    /target scope does not match its operation/,
  )
  await assert.rejects(
    () => invalidClaimId.run(intent([
      writeApplicationCollectionTarget("emojis", APPLICATION_ID),
      writeApplicationCollectionTarget("emojis", GUILD_ID),
    ], {
      kind: "application-emoji-change",
    }), async () => "unsafe"),
    /requires one application collection target/,
  )
  await assert.rejects(
    () => invalidClaimId.run(intent([
      writeApplicationCollectionTarget("emojis", APPLICATION_ID),
    ], {
      kind: "application-intent-enablement",
    }), async () => "unsafe"),
    /privileged-intents collection target/,
  )
  await assert.rejects(
    () => invalidClaimId.run(intent([
      writeApplicationCollectionTarget("emojis", APPLICATION_ID),
    ], {
      kind: "bot-profile-change",
    }), async () => "unsafe"),
    /bot-profile collection target/u,
  )
  await assert.rejects(
    () => invalidClaimId.run(intent([
      writeApplicationCollectionTarget("emojis", APPLICATION_ID),
    ], {
      kind: "application-entitlement-change",
    }), async () => "unsafe"),
    /entitlement collection target/u,
  )
})

test("application emoji claims use one application-wide target", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-application-coordination-"))
  context.after(() => rm(root, { force: true, recursive: true }))
  const directory = join(root, "coordination")
  const operationStore = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(directory, operationStore)
  const target = writeApplicationCollectionTarget("emojis", APPLICATION_ID)
  const operationKeyHashValue = operationKeyHash(OPERATION_KEY)
  const result = await coordinator.run(intent([target], {
    kind: "application-emoji-change",
  }), async () => {
    const pending = {
      activityId: "application-emoji-activity-0001",
      applicationId: APPLICATION_ID,
      error: null,
      kind: "application-emoji-change" as const,
      operationKeyHash: operationKeyHashValue,
      planDigest: PLAN_DIGEST,
      resourceId: null,
      schemaVersion: 1 as const,
      status: "pending" as const,
      timestamp: "2026-08-23T00:00:00.000Z",
      verification: null,
    }
    await operationStore.reserveApplication(pending)
    await operationStore.finishApplication({
      ...pending,
      resourceId: MESSAGE_ID,
      status: "completed",
      timestamp: "2026-08-23T00:00:01.000Z",
      verification: "match",
    })
    return "application-wide"
  })

  assert.equal(result, "application-wide")
  assert.deepEqual(await claimFiles(directory), [])
  assert.notEqual(
    writeCoordinationTargetHash(target),
    writeCoordinationTargetHash(writeGuildCollectionTarget("emojis", APPLICATION_ID)),
  )
})

test("application intent claims use the exact application-wide security target", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-application-intent-coordination-"))
  context.after(() => rm(root, { force: true, recursive: true }))
  const directory = join(root, "coordination")
  const operationStore = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(directory, operationStore)
  const target = writeApplicationCollectionTarget(
    "privileged-intents",
    APPLICATION_ID,
  )
  const operationKeyHashValue = operationKeyHash(OPERATION_KEY)

  const result = await coordinator.run(intent([target], {
    kind: "application-intent-enablement",
  }), async () => {
    const pending = {
      activityId: "application-intent-activity-0001",
      applicationId: APPLICATION_ID,
      error: null,
      kind: "application-intent-enablement" as const,
      operationKeyHash: operationKeyHashValue,
      planDigest: PLAN_DIGEST,
      resourceId: null,
      schemaVersion: 1 as const,
      status: "pending" as const,
      timestamp: "2026-08-24T00:00:00.000Z",
      verification: null,
    }
    await operationStore.reserveApplication(pending)
    await operationStore.finishApplication({
      ...pending,
      resourceId: APPLICATION_ID,
      status: "completed",
      timestamp: "2026-08-24T00:00:01.000Z",
      verification: "match",
    })
    return "application-security"
  })

  assert.equal(result, "application-security")
  assert.deepEqual(await claimFiles(directory), [])
  assert.notEqual(
    writeCoordinationTargetHash(target),
    writeCoordinationTargetHash(
      writeApplicationCollectionTarget("emojis", APPLICATION_ID),
    ),
  )
})

test("bot-profile claims use the exact application-wide profile target", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-bot-profile-coordination-"))
  context.after(() => rm(root, { force: true, recursive: true }))
  const directory = join(root, "coordination")
  const operationStore = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(directory, operationStore)
  const target = writeApplicationCollectionTarget("bot-profile", APPLICATION_ID)
  const operationKeyHashValue = operationKeyHash(OPERATION_KEY)

  const result = await coordinator.run(intent([target], {
    kind: "bot-profile-change",
  }), async () => {
    const pending = {
      activityId: "bot-profile-activity-0001",
      applicationId: APPLICATION_ID,
      error: null,
      kind: "bot-profile-change" as const,
      operationKeyHash: operationKeyHashValue,
      planDigest: PLAN_DIGEST,
      resourceId: null,
      schemaVersion: 1 as const,
      status: "pending" as const,
      timestamp: "2026-08-28T00:00:00.000Z",
      verification: null,
    }
    await operationStore.reserveApplication(pending)
    await operationStore.finishApplication({
      ...pending,
      resourceId: MESSAGE_ID,
      status: "completed",
      timestamp: "2026-08-28T00:00:01.000Z",
      verification: "match",
    })
    return "application-profile"
  })

  assert.equal(result, "application-profile")
  assert.deepEqual(await claimFiles(directory), [])
  assert.notEqual(
    writeCoordinationTargetHash(target),
    writeCoordinationTargetHash(
      writeApplicationCollectionTarget("privileged-intents", APPLICATION_ID),
    ),
  )
})

test("linked-role metadata claims use the exact application-wide schema target", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-linked-role-coordination-"))
  context.after(() => rm(root, { force: true, recursive: true }))
  const directory = join(root, "coordination")
  const operationStore = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(directory, operationStore)
  const target = writeApplicationCollectionTarget(
    "role-connection-metadata",
    APPLICATION_ID,
  )
  const operationKeyHashValue = operationKeyHash(OPERATION_KEY)

  await assert.rejects(
    () => coordinator.run(intent([
      writeApplicationCollectionTarget("privileged-intents", APPLICATION_ID),
    ], {
      kind: "application-role-connection-metadata-change",
    }), async () => "unsafe"),
    /role-connection-metadata collection target/u,
  )

  const result = await coordinator.run(intent([target], {
    kind: "application-role-connection-metadata-change",
  }), async () => {
    const pending = {
      activityId: "application-role-connection-metadata-activity-0001",
      applicationId: APPLICATION_ID,
      error: null,
      kind: "application-role-connection-metadata-change" as const,
      operationKeyHash: operationKeyHashValue,
      planDigest: PLAN_DIGEST,
      resourceId: null,
      schemaVersion: 1 as const,
      status: "pending" as const,
      timestamp: "2026-08-25T00:00:00.000Z",
      verification: null,
    }
    await operationStore.reserveApplication(pending)
    await operationStore.finishApplication({
      ...pending,
      resourceId: APPLICATION_ID,
      status: "completed",
      timestamp: "2026-08-25T00:00:01.000Z",
      verification: "match",
    })
    return "linked-role-schema"
  })

  assert.equal(result, "linked-role-schema")
  assert.deepEqual(await claimFiles(directory), [])
  assert.notEqual(
    writeCoordinationTargetHash(target),
    writeCoordinationTargetHash(
      writeApplicationCollectionTarget("privileged-intents", APPLICATION_ID),
    ),
  )
})

test("global command claims use the exact application-wide command target", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-global-command-coordination-"))
  context.after(() => rm(root, { force: true, recursive: true }))
  const directory = join(root, "coordination")
  const operationStore = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(directory, operationStore)
  const target = writeApplicationCollectionTarget(
    "global-application-commands",
    APPLICATION_ID,
  )
  const operationKeyHashValue = operationKeyHash(OPERATION_KEY)

  await assert.rejects(
    () => coordinator.run(intent([
      writeApplicationCollectionTarget("emojis", APPLICATION_ID),
    ], {
      kind: "global-application-command-change",
    }), async () => "unsafe"),
    /global-application-commands collection target/u,
  )

  const result = await coordinator.run(intent([target], {
    kind: "global-application-command-change",
  }), async () => {
    const pending = {
      activityId: "global-application-command-activity-0001",
      applicationId: APPLICATION_ID,
      error: null,
      kind: "global-application-command-change" as const,
      operationKeyHash: operationKeyHashValue,
      planDigest: PLAN_DIGEST,
      resourceId: null,
      schemaVersion: 1 as const,
      status: "pending" as const,
      timestamp: "2026-08-26T00:00:00.000Z",
      verification: null,
    }
    await operationStore.reserveApplication(pending)
    await operationStore.finishApplication({
      ...pending,
      resourceId: MESSAGE_ID,
      status: "completed",
      timestamp: "2026-08-26T00:00:01.000Z",
      verification: "match",
    })
    return "global-commands"
  })

  assert.equal(result, "global-commands")
  assert.deepEqual(await claimFiles(directory), [])
  assert.notEqual(
    writeCoordinationTargetHash(target),
    writeCoordinationTargetHash(
      writeApplicationCollectionTarget("emojis", APPLICATION_ID),
    ),
  )
})

test("application entitlement claims use one exact application-wide lifecycle target", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-entitlement-coordination-"))
  context.after(() => rm(root, { force: true, recursive: true }))
  const directory = join(root, "coordination")
  const operationStore = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(directory, operationStore)
  const target = writeApplicationCollectionTarget("entitlements", APPLICATION_ID)
  const operationKeyHashValue = operationKeyHash(OPERATION_KEY)
  const common = {
    action: "consume" as const,
    activityId: "application-entitlement-activity-0001",
    applicationId: APPLICATION_ID,
    beneficiaryId: "400000000000000001",
    beneficiaryType: "user" as const,
    creationOperationKeyHash: null,
    entitlementId: MESSAGE_ID,
    error: null,
    fulfillmentReferenceHash: `sha256:${"f".repeat(64)}`,
    kind: "application-entitlement-change" as const,
    operationKeyHash: operationKeyHashValue,
    planDigest: PLAN_DIGEST,
    resourceId: MESSAGE_ID,
    schemaVersion: 2 as const,
    skuId: "600000000000000001",
  }

  const result = await coordinator.run(intent([target], {
    kind: "application-entitlement-change",
  }), async () => {
    await operationStore.reserveApplication({
      ...common,
      stage: "reserved",
      status: "pending",
      timestamp: "2026-08-27T00:00:00.000Z",
      verification: null,
    })
    await operationStore.finishApplication({
      ...common,
      stage: "terminal",
      status: "completed",
      timestamp: "2026-08-27T00:00:01.000Z",
      verification: "match",
    })
    return "application-entitlements"
  })

  assert.equal(result, "application-entitlements")
  assert.deepEqual(await claimFiles(directory), [])
  assert.notEqual(
    writeCoordinationTargetHash(target),
    writeCoordinationTargetHash(
      writeApplicationCollectionTarget("emojis", APPLICATION_ID),
    ),
  )
})

test("coordination accepts one exact maximum-size deletion batch and rejects expansion", async (context) => {
  const { coordinator, directory } = await fixture(context)
  const messageTargets = Array.from(
    { length: 100 },
    (_, index) => writeResourceTarget(
      "message",
      (300_000_000_000_000_001n + BigInt(index)).toString(),
    ),
  )
  let publishedTargets = 0

  const result = await coordinator.run({
    kind: "message-deletion",
    operationKeyHash: operationKeyHash(OPERATION_KEY),
    planDigest: PLAN_DIGEST,
    targets: messageTargets,
  }, async () => {
    publishedTargets = (await claimFiles(directory)).length
    return "done"
  })

  assert.equal(result, "done")
  assert.equal(publishedTargets, 100)
  assert.deepEqual(await claimFiles(directory), [])
  await assert.rejects(
    () => coordinator.run({
      kind: "message-deletion",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [
        ...messageTargets,
        writeResourceTarget("message", "300000000000000101"),
      ],
    }, async () => "unsafe"),
    /requires 1-100 targets/,
  )
  await assert.rejects(
    () => coordinator.run(intent(messageTargets.slice(0, 9)), async () => "unsafe"),
    /requires 1-8 targets for channel-metadata-change/,
  )
})

test("coordination requires two through 200 unique member targets for bulk guild bans", async (context) => {
  const { coordinator, directory } = await fixture(context)
  const memberCollection = writeGuildCollectionTarget("members", GUILD_ID)
  const memberTargets = Array.from(
    { length: 200 },
    (_, index) => writeResourceTarget(
      "member",
      (400_000_000_000_000_001n + BigInt(index)).toString(),
    ),
  )

  const publishedTargets = await coordinator.run({
    kind: "bulk-guild-ban",
    operationKeyHash: operationKeyHash(OPERATION_KEY),
    planDigest: PLAN_DIGEST,
    targets: [memberCollection, ...memberTargets],
  }, async () => (await claimFiles(directory)).length)

  assert.equal(publishedTargets, 201)
  assert.deepEqual(await claimFiles(directory), [])
  await assert.rejects(
    () => coordinator.run({
      kind: "bulk-guild-ban",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [memberCollection, ...memberTargets.slice(0, 1)],
    }, async () => "unsafe"),
    /requires 3-201 targets for bulk-guild-ban/,
  )
  await assert.rejects(
    () => coordinator.run({
      kind: "bulk-guild-ban",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [
        memberCollection,
        ...memberTargets,
        writeResourceTarget("member", "400000000000000201"),
      ],
    }, async () => "unsafe"),
    /requires 3-201 targets/,
  )
  await assert.rejects(
    () => coordinator.run({
      kind: "bulk-guild-ban",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [memberCollection, memberTargets[0]!, memberTargets[0]!],
    }, async () => "unsafe"),
    /unique exact members/,
  )
  await assert.rejects(
    () => coordinator.run({
      kind: "bulk-guild-ban",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [memberCollection, memberTargets[0]!, writeResourceTarget("role", MESSAGE_ID)],
    }, async () => "unsafe"),
    /unique exact members/,
  )
})

test("coordination bounds bulk member-role changes to one role and exact members", async (context) => {
  const { coordinator, directory } = await fixture(context)
  const memberCollection = writeGuildCollectionTarget("members", GUILD_ID)
  const roleTarget = writeResourceTarget("role", MESSAGE_ID)
  const memberTargets = Array.from(
    { length: 25 },
    (_, index) => writeResourceTarget(
      "member",
      (500_000_000_000_000_001n + BigInt(index)).toString(),
    ),
  )
  const publishedTargets = await coordinator.run({
    kind: "bulk-member-role-change",
    operationKeyHash: operationKeyHash(OPERATION_KEY),
    planDigest: PLAN_DIGEST,
    targets: [memberCollection, roleTarget, ...memberTargets],
  }, async () => (await claimFiles(directory)).length)
  assert.equal(publishedTargets, 27)
  assert.deepEqual(await claimFiles(directory), [])

  await assert.rejects(
    () => coordinator.run({
      kind: "bulk-member-role-change",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [memberCollection, roleTarget, memberTargets[0]!],
    }, async () => "unsafe"),
    new RegExp(`requires 4-${CONNECTOR_LIMITS.bulkMemberRoleTargets + 2} targets for bulk-member-role-change`),
  )
  await assert.rejects(
    () => coordinator.run({
      kind: "bulk-member-role-change",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [memberCollection, roleTarget, memberTargets[0]!, memberTargets[0]!],
    }, async () => "unsafe"),
    /one member collection, one exact role, and unique exact members/,
  )
  await assert.rejects(
    () => coordinator.run({
      kind: "bulk-member-role-change",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [
        memberCollection,
        roleTarget,
        writeResourceTarget("role", "300000000000000002"),
        memberTargets[0]!,
      ],
    }, async () => "unsafe"),
    /one member collection, one exact role, and unique exact members/,
  )
})

test("coordination requires one member collection and one through six unique roles for guild prune", async (context) => {
  const { coordinator, directory } = await fixture(context)
  const memberCollection = writeGuildCollectionTarget("members", GUILD_ID)
  const roleTargets = Array.from(
    { length: 6 },
    (_, index) => writeResourceTarget(
      "role",
      (400_000_000_000_001_001n + BigInt(index)).toString(),
    ),
  )

  const publishedTargets = await coordinator.run({
    kind: "guild-prune",
    operationKeyHash: operationKeyHash(OPERATION_KEY),
    planDigest: PLAN_DIGEST,
    targets: [memberCollection, ...roleTargets],
  }, async () => (await claimFiles(directory)).length)

  assert.equal(publishedTargets, 7)
  assert.deepEqual(await claimFiles(directory), [])
  await assert.rejects(
    () => coordinator.run({
      kind: "guild-prune",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [memberCollection],
    }, async () => "unsafe"),
    /requires 2-7 targets for guild-prune/,
  )
  await assert.rejects(
    () => coordinator.run({
      kind: "guild-prune",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [memberCollection, roleTargets[0]!, roleTargets[0]!],
    }, async () => "unsafe"),
    /one member collection and exact roles/,
  )
  await assert.rejects(
    () => coordinator.run({
      kind: "guild-prune",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [
        memberCollection,
        ...roleTargets,
        writeResourceTarget("role", "400000000000001007"),
      ],
    }, async () => "unsafe"),
    /requires 2-7 targets for guild-prune/,
  )
  await assert.rejects(
    () => coordinator.run({
      kind: "guild-prune",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [
        writeGuildCollectionTarget("roles", GUILD_ID),
        roleTargets[0]!,
      ],
    }, async () => "unsafe"),
    /one member collection and exact roles/,
  )
  await assert.rejects(
    () => coordinator.run({
      kind: "guild-prune",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [memberCollection, writeResourceTarget("member", MESSAGE_ID)],
    }, async () => "unsafe"),
    /one member collection and exact roles/,
  )
})

test("coordination permits only the exact role-deletion evidence target count", async (context) => {
  const { coordinator, directory } = await fixture(context)
  const targets = [
    writeResourceTarget("role", "300000000000000001"),
    writeGuildCollectionTarget("application-commands", GUILD_ID),
    writeGuildCollectionTarget("automod", GUILD_ID),
    writeGuildCollectionTarget("channels", GUILD_ID),
    writeGuildCollectionTarget("emojis", GUILD_ID),
    writeGuildCollectionTarget("integrations", GUILD_ID),
    writeGuildCollectionTarget("invites", GUILD_ID),
    writeGuildCollectionTarget("members", GUILD_ID),
    writeGuildCollectionTarget("onboarding", GUILD_ID),
    writeGuildCollectionTarget("roles", GUILD_ID),
  ]

  const result = await coordinator.run({
    kind: "role-deletion",
    operationKeyHash: operationKeyHash(OPERATION_KEY),
    planDigest: PLAN_DIGEST,
    targets,
  }, async () => (await claimFiles(directory)).length)

  assert.equal(result, targets.length)
  assert.deepEqual(await claimFiles(directory), [])
  await assert.rejects(
    () => coordinator.run({
      kind: "role-deletion",
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY),
      planDigest: PLAN_DIGEST,
      targets: [
        ...targets,
        writeGuildCollectionTarget("templates", GUILD_ID),
      ],
    }, async () => "unsafe"),
    /requires 1-10 targets for role-deletion/,
  )
})

test("file coordinator publishes private content-free claims and releases them", async (context) => {
  const { coordinator, directory } = await fixture(context)
  let release: (() => void) | undefined
  let started: (() => void) | undefined
  const operationStarted = new Promise<void>((resolvePromise) => {
    started = resolvePromise
  })
  const operationRelease = new Promise<void>((resolvePromise) => {
    release = resolvePromise
  })

  const running = coordinator.run(intent([
    writeResourceTarget("message", MESSAGE_ID),
    writeResourceTarget("channel", CHANNEL_ID),
    writeResourceTarget("channel", CHANNEL_ID),
  ]), async () => {
    started?.()
    await operationRelease
    return "done"
  })
  await operationStarted

  const files = await claimFiles(directory)
  assert.equal(files.length, 2)
  const serialized = (await Promise.all(files.map((file) => readFile(file, "utf8"))))
    .join("\n")
  assert.doesNotMatch(serialized, new RegExp(OPERATION_KEY))
  assert.doesNotMatch(serialized, /private content|audit reason|https?:\/\//)
  assert.equal((await lstat(directory)).mode & 0o777, 0o700)
  for (const file of files) {
    assert.equal((await lstat(file)).mode & 0o777, 0o600)
    assert.equal((await lstat(join(file, ".."))).mode & 0o777, 0o700)
  }
  const listed = await coordinator.list()
  assert.equal(listed.claims.length, 1)
  assert.equal(listed.claims[0]?.publishedTargetCount, 2)
  assert.equal(listed.claims[0]?.state, "active")

  release?.()
  assert.equal(await running, "done")
  assert.deepEqual(await claimFiles(directory), [])
})

test("claim listing tolerates an atomic concurrent release", async (context) => {
  const { coordinator } = await fixture(context)
  let release: (() => void) | undefined
  let started: (() => void) | undefined
  const operationStarted = new Promise<void>((resolvePromise) => {
    started = resolvePromise
  })
  const operationRelease = new Promise<void>((resolvePromise) => {
    release = resolvePromise
  })
  const running = coordinator.run(intent(), async () => {
    started?.()
    await operationRelease
    return "done"
  })
  await operationStarted

  const listings = Array.from({ length: 100 }, () => coordinator.list())
  release?.()
  const reports = await Promise.all(listings)
  assert.equal(await running, "done")
  assert.equal(
    reports.every((report) => report.status === "ok"),
    true,
  )
})

test("claim listing rejects an incomplete state hierarchy", async (context) => {
  const { coordinator, directory } = await fixture(context)
  await initializeState(directory)
  await rm(join(directory, "resolutions"), { recursive: true })

  await assert.rejects(
    () => coordinator.list(),
    /coordination directory is incomplete/,
  )
})

test("overlapping same-process claims wait while disjoint targets remain concurrent", async (context) => {
  const { directory, operationStore, root } = await fixture(context)
  const aliasRoot = join(root, "alias")
  await symlink(root, aliasRoot)
  const first = new FileWriteCoordinator(directory, operationStore)
  const second = new FileWriteCoordinator(
    join(aliasRoot, "coordination"),
    operationStore,
  )
  let releaseFirst: (() => void) | undefined
  let firstStarted: (() => void) | undefined
  let secondStarted = false
  let disjointStarted = false
  const firstReady = new Promise<void>((resolvePromise) => {
    firstStarted = resolvePromise
  })
  const firstRelease = new Promise<void>((resolvePromise) => {
    releaseFirst = resolvePromise
  })
  let markDisjointStarted: (() => void) | undefined
  const disjointReady = new Promise<void>((resolvePromise) => {
    markDisjointStarted = resolvePromise
  })

  const firstRun = first.run(intent(), async () => {
    firstStarted?.()
    await firstRelease
    return "first"
  })
  await firstReady
  const secondRun = second.run(intent(undefined, {
    operationKey: OTHER_OPERATION_KEY,
    planDigest: OTHER_PLAN_DIGEST,
  }), async () => {
    secondStarted = true
    return "second"
  })
  const disjointRun = second.run(intent([
    writeResourceTarget("channel", OTHER_CHANNEL_ID),
  ], {
    operationKey: "coordination-operation-0003",
    planDigest: `hmac-sha256:${"e".repeat(64)}`,
  }), async () => {
    disjointStarted = true
    markDisjointStarted?.()
    return "disjoint"
  })

  await disjointReady
  assert.equal(secondStarted, false)
  assert.equal(disjointStarted, true)
  assert.equal(await disjointRun, "disjoint")
  releaseFirst?.()
  assert.equal(await firstRun, "first")
  assert.equal(await secondRun, "second")
  assert.equal(secondStarted, true)
})

test("guild bot profile coordination requires one exact nickname member and guild collection pair", async (context) => {
  const { coordinator, operationStore } = await fixture(context)
  const member = writeResourceTarget("member", MESSAGE_ID)
  const collection = writeGuildCollectionTarget("members", GUILD_ID)
  const invalid = [[member], [collection], [member, member],
    [member, writeGuildCollectionTarget("roles", GUILD_ID)],
    [writeResourceTarget("channel", CHANNEL_ID), collection],
    [member, collection, writeResourceTarget("role", CHANNEL_ID)],
    [writeResourceTarget("member", "01"), collection],
    [member, writeGuildCollectionTarget("members", "0")],
    [writeApplicationCollectionTarget("bot-profile", APPLICATION_ID)],
  ]
  for (const targets of invalid) await assert.rejects(
    coordinator.run(intent(targets, { kind: "guild-bot-profile-change" }), async () => assert.fail("Invalid targets must not run")),
    WriteCoordinationStateError,
  )
  const result = await coordinator.run(intent([member, collection], { kind: "guild-bot-profile-change" }), async () => {
    await operationStore.finish({ ...receipt("completed"), kind: "guild-bot-profile-change", resourceId: MESSAGE_ID })
    return guildBotResult()
  })
  assert.equal(result.status, "completed")
})

function guildBotResult(status: "completed" | "already-current" = "completed") {
  return { activityId: status === "already-current" ? null : "activity-0001", botId: MESSAGE_ID,
    changedFields: status === "already-current" ? [] : ["avatar"], guildId: GUILD_ID,
    operationKeyHash: operationKeyHash(OPERATION_KEY), planDigest: PLAN_DIGEST, schemaVersion: 1, status }
}

async function completedGuildBotUncertainty(context: test.TestContext, generic = false) {
  const target = await fixture(context)
  const targets = [writeResourceTarget("member", MESSAGE_ID), writeGuildCollectionTarget("members", GUILD_ID)]
  const coordinator = new FileWriteCoordinator(target.directory, target.operationStore, { ownerPid: DEAD_PID, processAlive: () => false })
  await assert.rejects(coordinator.run(intent(targets, { kind: "guild-bot-profile-change" }), async () => {
    await target.operationStore.finish({ ...receipt("completed"), kind: "guild-bot-profile-change", resourceId: MESSAGE_ID })
    if (generic) throw new Error("private-unknown-callback-error")
    throw new GuildBotProfileExecutionError("Verified presentation has uncertain recording", { ...guildBotResult(), status: "uncertain" })
  }), WriteCoordinationQuarantinedError)
  const claim = (await coordinator.list()).claims[0]!
  return { ...target, targets, claim, guardDirectory: join(target.directory, "outcome-guards", claim.claimId),
    guardFile: join(target.directory, "outcome-guards", claim.claimId, "guard.json") }
}

test("guild bot profile callback uncertainty survives completed receipts and coordinator restart", async (context) => {
  for (const generic of [false, true]) {
    const target = await completedGuildBotUncertainty(context, generic)
    assert.equal((await claimFiles(target.directory)).length, 2)
    assert.doesNotMatch(await readFile(target.guardFile, "utf8"), /private-unknown-callback-error/u)
    const restarted = new FileWriteCoordinator(target.directory, target.operationStore, { processAlive: () => false })
    await assert.rejects(restarted.run(intent(target.targets, { kind: "member-nickname-change", operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Retained guard must block restart")), WriteCoordinationQuarantinedError)
    assert.equal((await restarted.list()).claims[0]?.receiptState, "uncertain")
    await restarted.resolve(target.claim.claimId, target.claim.claimId)
    assert.deepEqual(await claimFiles(target.directory), [])
    assert.deepEqual(await readdir(join(target.directory, "outcome-guards")), [])
    assert.equal(await restarted.run(intent(target.targets, { kind: "member-nickname-change", operationKey: OTHER_OPERATION_KEY }), async () => "resolved"), "resolved")
  }
})

test("guild bot profile known completion, failed refusal and record-free no-op settle only their own guards", async (context) => {
  for (const outcome of ["completed", "failed", "blocked-audit-failed", "already-current"] as const) {
    const target = await fixture(context)
    const targets = [writeResourceTarget("member", MESSAGE_ID), writeGuildCollectionTarget("members", GUILD_ID)]
    const operation = target.coordinator.run(intent(targets, { kind: "guild-bot-profile-change" }), async () => {
      if (outcome !== "already-current") await target.operationStore.finish({ ...receipt(outcome === "blocked-audit-failed" ? "failed" : outcome), kind: "guild-bot-profile-change", resourceId: MESSAGE_ID })
      if (outcome === "failed" || outcome === "blocked-audit-failed") throw new GuildBotProfileExecutionError("Known refusal", { ...guildBotResult(), status: outcome })
      return guildBotResult(outcome)
    })
    if (outcome === "failed" || outcome === "blocked-audit-failed") await assert.rejects(operation, GuildBotProfileExecutionError)
    else assert.equal((await operation).status, outcome)
    assert.deepEqual(await claimFiles(target.directory), [])
    assert.deepEqual(await readdir(join(target.directory, "outcome-guards")), [])
    if (outcome === "already-current") assert.equal(target.operationStore.receipts.size, 0)
  }
})

test("guild bot profile nominal completion cannot settle missing receipts or changed result identity", async (context) => {
  for (const changed of ["missing-receipt", "bot", "guild", "plan", "operation"] as const) {
    const target = await fixture(context)
    const targets = [writeResourceTarget("member", MESSAGE_ID), writeGuildCollectionTarget("members", GUILD_ID)]
    await assert.rejects(target.coordinator.run(intent(targets, { kind: "guild-bot-profile-change" }), async () => {
      if (changed !== "missing-receipt") await target.operationStore.finish({ ...receipt("completed"), kind: "guild-bot-profile-change", resourceId: MESSAGE_ID })
      return { ...guildBotResult(),
        ...(changed === "bot" ? { botId: CHANNEL_ID } : {}),
        ...(changed === "guild" ? { guildId: APPLICATION_ID } : {}),
        ...(changed === "plan" ? { planDigest: OTHER_PLAN_DIGEST } : {}),
        ...(changed === "operation" ? { operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY) } : {}),
      }
    }), WriteCoordinationQuarantinedError)
    assert.equal((await claimFiles(target.directory)).length, 2)
    assert.equal((await readdir(join(target.directory, "outcome-guards"))).length, 1)
  }
})

test("guild bot profile guards remain reviewable when every target claim was already retired", async (context) => {
  const target = await completedGuildBotUncertainty(context)
  for (const selected of target.targets) await rm(join(target.directory, "claims", writeCoordinationTargetHash(selected)), { recursive: true })
  const restarted = new FileWriteCoordinator(target.directory, target.operationStore, { processAlive: () => false })
  assert.equal((await restarted.list()).claims[0]?.publishedTargetCount, 0)
  await assert.rejects(restarted.run(intent(target.targets, { kind: "member-nickname-change", operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Orphan guard must still protect all targets")), WriteCoordinationQuarantinedError)
  await restarted.resolve(target.claim.claimId, target.claim.claimId)
  assert.deepEqual(await readdir(join(target.directory, "outcome-guards")), [])
})

test("guild bot profile guard identities cannot be reused or removed after callback tampering", async (context) => {
  const target = await completedGuildBotUncertainty(context)
  const collision = new FileWriteCoordinator(target.directory, target.operationStore, { randomId: () => target.claim.claimId, processAlive: () => false })
  await assert.rejects(collision.run(intent(target.targets, { kind: "guild-bot-profile-change", operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Reused claim ID must not wait on itself")), WriteCoordinationStateError)
  const active = await fixture(context)
  const targets = [writeResourceTarget("member", MESSAGE_ID), writeGuildCollectionTarget("members", GUILD_ID)]
  let marker = ""
  await assert.rejects(active.coordinator.run(intent(targets, { kind: "guild-bot-profile-change" }), async () => {
    await active.operationStore.finish({ ...receipt("completed"), kind: "guild-bot-profile-change", resourceId: MESSAGE_ID })
    const [claimId] = await readdir(join(active.directory, "outcome-guards"))
    marker = join(active.directory, "outcome-guards", claimId!, "guard.json")
    const guard = JSON.parse(await readFile(marker, "utf8"))
    guard.planDigest = OTHER_PLAN_DIGEST
    await writeFile(marker, `${JSON.stringify(guard)}\n`)
    return guildBotResult()
  }))
  assert.equal((await claimFiles(active.directory)).length, 2)
  assert.equal(JSON.parse(await readFile(marker, "utf8")).planDigest, OTHER_PLAN_DIGEST)
})

test("guild bot profile orphaned guards block overlap after partial claim cleanup and resolve safely", async (context) => {
  const target = await completedGuildBotUncertainty(context)
  const targets = target.claim.targets
  const first = join(target.directory, "claims", writeCoordinationTargetHash(targets[0]!))
  await rm(first, { recursive: true })
  const restarted = new FileWriteCoordinator(target.directory, target.operationStore, { processAlive: () => false })
  await assert.rejects(restarted.run(intent([targets[0]!], { kind: "member-nickname-change", operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Guard must cover a removed claim")), WriteCoordinationQuarantinedError)
  const lastFile = join(target.directory, "claims", writeCoordinationTargetHash(targets[1]!), "claim.json")
  const failingResolver = new FileWriteCoordinator(target.directory, target.operationStore, { processAlive: () => {
    chmodSync(lastFile, 0o644)
    return false
  } })
  await assert.rejects(failingResolver.resolve(target.claim.claimId, target.claim.claimId), WriteCoordinationStateError)
  assert.equal((await readFile(target.guardFile, "utf8")).includes(target.claim.claimId), true)
  await chmod(lastFile, 0o600)
  await restarted.resolve(target.claim.claimId, target.claim.claimId)
  assert.deepEqual(await claimFiles(target.directory), [])
  assert.deepEqual(await readdir(join(target.directory, "outcome-guards")), [])
})

test("guild bot profile outcome guard tampering and unsafe records fail closed", async (context) => {
  for (const changed of ["identity", "public", "symlink", "malformed", "missing", "public-directory"] as const) {
    const target = await completedGuildBotUncertainty(context)
    if (changed === "identity") {
      const record = JSON.parse(await readFile(target.guardFile, "utf8"))
      record.planDigest = OTHER_PLAN_DIGEST
      await writeFile(target.guardFile, `${JSON.stringify(record)}\n`)
    }
    if (changed === "public") await chmod(target.guardFile, 0o644)
    if (changed === "symlink") {
      const saved = join(target.root, "saved-guard.json")
      await rename(target.guardFile, saved)
      await symlink(saved, target.guardFile)
    }
    if (changed === "malformed") await writeFile(target.guardFile, "{")
    if (changed === "missing") await rm(target.guardFile)
    if (changed === "public-directory") await chmod(target.guardDirectory, 0o755)
    const restarted = new FileWriteCoordinator(target.directory, target.operationStore, { processAlive: () => false })
    let called = false
    await assert.rejects(restarted.run(intent(target.targets, { kind: "member-nickname-change", operationKey: OTHER_OPERATION_KEY }), async () => { called = true }))
    assert.equal(called, false)
    assert.equal((await claimFiles(target.directory)).length, 2)
  }
})

test("guild bot profile guard publication failure prevents the callback", async (context) => {
  const target = await fixture(context)
  await initializeState(target.directory)
  await mkdir(join(target.directory, "outcome-guards"), { mode: 0o755 })
  let called = false
  await assert.rejects(target.coordinator.run(intent([writeResourceTarget("member", MESSAGE_ID), writeGuildCollectionTarget("members", GUILD_ID)], { kind: "guild-bot-profile-change" }), async () => { called = true }), WriteCoordinationStateError)
  assert.equal(called, false)
})

test("guild bot profile claims overlap exact self nickname and retain uncertain member authority", async (context) => {
  const { coordinator, directory, operationStore } = await fixture(context)
  const targets = [writeResourceTarget("member", MESSAGE_ID), writeGuildCollectionTarget("members", GUILD_ID)]
  let release: () => void = () => undefined
  let started: () => void = () => undefined
  const ready = new Promise<void>((resolve) => { started = resolve })
  const held = new Promise<void>((resolve) => { release = resolve })
  const nickname = coordinator.run(intent(targets, { kind: "member-nickname-change" }), async () => {
    started()
    await held
  })
  await ready
  let profileStarted = false
  const profile = coordinator.run(intent(targets, { kind: "guild-bot-profile-change", operationKey: OTHER_OPERATION_KEY }), async () => {
    profileStarted = true
    const knownMember = { ...receipt("uncertain"), kind: "guild-bot-profile-change" as const,
      operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY), resourceId: MESSAGE_ID }
    await operationStore.finish(knownMember)
    return { status: "uncertain" }
  })
  const quarantined = assert.rejects(profile, WriteCoordinationQuarantinedError)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(profileStarted, false)
  release()
  await nickname
  await quarantined
  assert.equal(profileStarted, true)
  assert.equal((await claimFiles(directory)).length, targets.length)
  await assert.rejects(coordinator.run(intent(targets, { kind: "member-nickname-change" }), async () => assert.fail("Uncertain profile claim must block nickname")), WriteCoordinationQuarantinedError)
})

test("guild bot profile coordination refuses foreign receipt guild or bot identity", async (context) => {
  for (const foreign of ["bot", "guild"] as const) {
    const { coordinator, directory, operationStore } = await fixture(context)
    const targets = [writeResourceTarget("member", MESSAGE_ID), writeGuildCollectionTarget("members", GUILD_ID)]
    await assert.rejects(coordinator.run(intent(targets, { kind: "guild-bot-profile-change" }), async () => {
      await operationStore.finish({ ...receipt("completed"), kind: "guild-bot-profile-change",
        guildId: foreign === "guild" ? APPLICATION_ID : GUILD_ID,
        resourceId: foreign === "bot" ? CHANNEL_ID : MESSAGE_ID })
    }), WriteCoordinationQuarantinedError)
    assert.equal((await claimFiles(directory)).length, targets.length)
  }
})

test("member verification claims overlap other exact-member administration", async (context) => {
  const { coordinator } = await fixture(context)
  const targets = [
    writeResourceTarget("member", MESSAGE_ID),
    writeGuildCollectionTarget("members", GUILD_ID),
  ]
  let releaseFirst: (() => void) | undefined
  let firstStarted: (() => void) | undefined
  let secondStarted = false
  const firstReady = new Promise<void>((resolvePromise) => {
    firstStarted = resolvePromise
  })
  const firstRelease = new Promise<void>((resolvePromise) => {
    releaseFirst = resolvePromise
  })

  const nickname = coordinator.run(intent(targets, {
    kind: "member-nickname-change",
  }), async () => {
    firstStarted?.()
    await firstRelease
    return "nickname"
  })
  await firstReady
  const verification = coordinator.run(intent(targets, {
    kind: "member-verification-change",
    operationKey: OTHER_OPERATION_KEY,
    planDigest: OTHER_PLAN_DIGEST,
  }), async () => {
    secondStarted = true
    return "verification"
  })

  await new Promise<void>((resolvePromise) => setImmediate(resolvePromise))
  assert.equal(secondStarted, false)
  releaseFirst?.()
  assert.equal(await nickname, "nickname")
  assert.equal(await verification, "verification")
  assert.equal(secondStarted, true)
})

test("failed partial acquisition releases owned targets without running the callback", async (context) => {
  const { directory, operationStore } = await fixture(context)
  const blockedTarget = writeResourceTarget("message", MESSAGE_ID)
  await writeStaleClaim({
    directory,
    targets: [blockedTarget],
  })
  const coordinator = new FileWriteCoordinator(directory, operationStore, {
    processAlive: (pid) => pid === DEAD_PID,
  })
  let callbackCalled = false

  await assert.rejects(
    () => coordinator.run(intent([
      writeResourceTarget("channel", CHANNEL_ID),
      blockedTarget,
    ], {
      operationKey: OTHER_OPERATION_KEY,
      planDigest: OTHER_PLAN_DIGEST,
    }), async () => {
      callbackCalled = true
      return "unsafe"
    }),
    WriteCoordinationConflictError,
  )
  assert.equal(callbackCalled, false)
  const files = await claimFiles(directory)
  assert.deepEqual(files, [join(
    directory,
    "claims",
    writeCoordinationTargetHash(blockedTarget),
    "claim.json",
  )])
})

test("dead claims recover only from safe receipt evidence", async (context) => {
  const { directory, operationStore } = await fixture(context)
  const coordinator = new FileWriteCoordinator(directory, operationStore, {
    processAlive: (pid) => pid !== DEAD_PID,
  })

  await writeStaleClaim({ directory })
  assert.equal(await coordinator.run(intent(undefined, {
    operationKey: OTHER_OPERATION_KEY,
    planDigest: OTHER_PLAN_DIGEST,
  }), async () => "recovered-missing"), "recovered-missing")

  await writeStaleClaim({ directory })
  operationStore.receipts.set(
    `channel-metadata-change\0${operationKeyHash(OPERATION_KEY)}`,
    receipt("completed"),
  )
  assert.equal(await coordinator.run(intent(undefined, {
    operationKey: OTHER_OPERATION_KEY,
    planDigest: OTHER_PLAN_DIGEST,
  }), async () => "recovered-terminal"), "recovered-terminal")

  await writeStaleClaim({ directory })
  operationStore.receipts.set(
    `channel-metadata-change\0${operationKeyHash(OPERATION_KEY)}`,
    receipt("failed"),
  )
  assert.equal(await coordinator.run(intent(undefined, {
    operationKey: OTHER_OPERATION_KEY,
    planDigest: OTHER_PLAN_DIGEST,
  }), async () => "recovered-failed"), "recovered-failed")

  await writeStaleClaim({ directory, planDigest: OTHER_PLAN_DIGEST })
  assert.equal(await coordinator.run(intent(undefined, {
    operationKey: OTHER_OPERATION_KEY,
    planDigest: OTHER_PLAN_DIGEST,
  }), async () => "recovered-different-plan"), "recovered-different-plan")
})

test("pending and uncertain dead claims remain quarantined", async (context) => {
  const { directory, operationStore } = await fixture(context)
  const coordinator = new FileWriteCoordinator(directory, operationStore, {
    processAlive: () => false,
  })

  await writeStaleClaim({ directory })
  operationStore.receipts.set(
    `channel-metadata-change\0${operationKeyHash(OPERATION_KEY)}`,
    receipt("pending"),
  )
  await assert.rejects(
    () => coordinator.run(intent(undefined, {
      operationKey: OTHER_OPERATION_KEY,
      planDigest: OTHER_PLAN_DIGEST,
    }), async () => "unsafe"),
    WriteCoordinationQuarantinedError,
  )
  assert.equal((await coordinator.list()).claims[0]?.state, "review-required")

  operationStore.receipts.set(
    `channel-metadata-change\0${operationKeyHash(OPERATION_KEY)}`,
    receipt("uncertain"),
  )
  await assert.rejects(
    () => coordinator.run(intent(undefined, {
      operationKey: OTHER_OPERATION_KEY,
      planDigest: OTHER_PLAN_DIGEST,
    }), async () => "unsafe"),
    WriteCoordinationQuarantinedError,
  )
})

test("unknown owner liveness remains quarantined", async (context) => {
  const { directory, operationStore } = await fixture(context)
  await writeStaleClaim({ directory })
  const coordinator = new FileWriteCoordinator(directory, operationStore, {
    processAlive() {
      throw new Error("liveness unavailable")
    },
  })

  const [listed] = (await coordinator.list()).claims
  assert.equal(listed?.ownerState, "unknown")
  assert.equal(listed?.state, "review-required")
  await assert.rejects(
    () => coordinator.run(intent(undefined, {
      operationKey: OTHER_OPERATION_KEY,
      planDigest: OTHER_PLAN_DIGEST,
    }), async () => "unsafe"),
    WriteCoordinationQuarantinedError,
  )
})

test("unreadable receipt evidence remains quarantined", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-coordination-unreadable-"))
  context.after(() => rm(root, { force: true, recursive: true }))
  const directory = join(root, "coordination")
  const coordinator = new FileWriteCoordinator(
    directory,
    new UnreadableOperationStore(),
    { processAlive: () => false },
  )
  await writeStaleClaim({ directory })

  const listed = await coordinator.list()
  assert.equal(listed.claims[0]?.receiptState, "unreadable")
  assert.equal(listed.claims[0]?.state, "review-required")
  await assert.rejects(
    () => coordinator.run(intent(undefined, {
      operationKey: OTHER_OPERATION_KEY,
      planDigest: OTHER_PLAN_DIGEST,
    }), async () => "unsafe"),
    WriteCoordinationQuarantinedError,
  )
})

test("application claims stay quarantined when application receipt evidence is unsupported", async (context) => {
  const { directory, operationStore } = await fixture(context)
  const target = writeApplicationCollectionTarget("emojis", APPLICATION_ID)
  await writeStaleClaim({
    directory,
    kind: "application-emoji-change",
    targets: [target],
  })
  const coordinator = new FileWriteCoordinator(directory, operationStore, {
    processAlive: () => false,
  })

  const [listed] = (await coordinator.list()).claims
  assert.equal(listed?.receiptState, "unreadable")
  assert.equal(listed?.state, "review-required")
  await assert.rejects(
    () => coordinator.run(intent([target], {
      kind: "application-emoji-change",
      operationKey: OTHER_OPERATION_KEY,
      planDigest: OTHER_PLAN_DIGEST,
    }), async () => "unsafe"),
    WriteCoordinationQuarantinedError,
  )
})

test("partial multi-target publication remains recoverable without widening scope", async (context) => {
  const { directory, operationStore } = await fixture(context)
  const targets = [
    writeResourceTarget("channel", CHANNEL_ID),
    writeResourceTarget("message", MESSAGE_ID),
  ] as const
  await writeStaleClaim({ directory, targets })
  await rm(join(
    directory,
    "claims",
    writeCoordinationTargetHash(targets[1]),
  ), { recursive: true })
  const coordinator = new FileWriteCoordinator(directory, operationStore, {
    processAlive: () => false,
  })

  const [listed] = (await coordinator.list()).claims
  assert.equal(listed?.publishedTargetCount, 1)
  assert.equal(listed?.state, "auto-reclaimable")
  assert.deepEqual(listed?.targets, targets)
  assert.equal(await coordinator.run(intent([targets[0]], {
    operationKey: OTHER_OPERATION_KEY,
    planDigest: OTHER_PLAN_DIGEST,
  }), async () => "recovered"), "recovered")
  assert.deepEqual(await claimFiles(directory), [])
})

test("callback outcomes release settled claims and retain ambiguous claims", async (context) => {
  const { coordinator, directory, operationStore } = await fixture(context)
  const preReservation = new Error("pre-reservation")
  await assert.rejects(
    () => coordinator.run(intent(), async () => {
      throw preReservation
    }),
    (error: unknown) => error === preReservation,
  )
  assert.deepEqual(await claimFiles(directory), [])

  const terminal = new Error("known-terminal")
  await assert.rejects(
    () => coordinator.run(intent(), async () => {
      await operationStore.reserve(receipt("pending"))
      await operationStore.finish(receipt("failed"))
      throw terminal
    }),
    (error: unknown) => error === terminal,
  )
  assert.deepEqual(await claimFiles(directory), [])

  operationStore.receipts.clear()
  await assert.rejects(
    () => coordinator.run(intent(), async () => {
      await operationStore.reserve(receipt("pending"))
      throw new Error("ambiguous")
    }),
    WriteCoordinationQuarantinedError,
  )
  assert.equal((await claimFiles(directory)).length, 1)

  await coordinator.resolve(
    (await coordinator.list()).claims[0]!.claimId,
    (await coordinator.list()).claims[0]!.claimId,
  )
  operationStore.receipts.clear()
  await assert.rejects(
    () => coordinator.run(intent(), async () => {
      await operationStore.reserve(receipt("pending"))
      return "ambiguous-success"
    }),
    WriteCoordinationQuarantinedError,
  )
  assert.equal((await coordinator.list()).claims[0]?.receiptState, "pending")
})

test("only a verified resumable frontier pause may release a matching pending receipt", async (context) => {
  const normal = await fixture(context)
  const scaffoldIntent = intent([
    writeGuildCollectionTarget("channels", GUILD_ID),
    writeGuildCollectionTarget("roles", GUILD_ID),
  ], { kind: "guild-scaffold" })
  const result = await normal.coordinator.run(
    scaffoldIntent,
    async () => {
      await normal.operationStore.reserve(receipt("pending", {
        kind: "guild-scaffold",
      }))
      return { status: "paused" as const }
    },
    { releasePendingOnVerifiedPause: true },
  )
  assert.equal(result.status, "paused")
  assert.deepEqual(await claimFiles(normal.directory), [])
  assert.equal(
    normal.operationStore.receipts.get(
      `guild-scaffold\0${operationKeyHash(OPERATION_KEY)}`,
    )?.status,
    "pending",
  )

  const bulk = await fixture(context)
  const bulkIntent = intent([
    writeGuildCollectionTarget("members", GUILD_ID),
    writeResourceTarget("role", MESSAGE_ID),
    writeResourceTarget("member", "500000000000000001"),
    writeResourceTarget("member", "500000000000000002"),
  ], { kind: "bulk-member-role-change" })
  const bulkResult = await bulk.coordinator.run(
    bulkIntent,
    async () => {
      await bulk.operationStore.reserve(receipt("pending", {
        kind: "bulk-member-role-change",
      }))
      return { status: "paused" as const }
    },
    { releasePendingOnVerifiedPause: true },
  )
  assert.equal(bulkResult.status, "paused")
  assert.deepEqual(await claimFiles(bulk.directory), [])

  const unsupported = await fixture(context)
  let called = false
  await assert.rejects(
    () => unsupported.coordinator.run(
      intent(),
      async () => {
        called = true
        return "unsafe"
      },
      { releasePendingOnVerifiedPause: true },
    ),
    /Only resumable Discord frontier workflows/,
  )
  assert.equal(called, false)
  assert.deepEqual(await claimFiles(unsupported.directory), [])

  const notPaused = await fixture(context)
  await assert.rejects(
    () => notPaused.coordinator.run(
      scaffoldIntent,
      async () => {
        await notPaused.operationStore.reserve(receipt("pending", {
          kind: "guild-scaffold",
        }))
        return { status: "completed" as const }
      },
      { releasePendingOnVerifiedPause: true },
    ),
    WriteCoordinationQuarantinedError,
  )
  assert.equal(
    (await notPaused.coordinator.list()).claims[0]?.state,
    "review-required",
  )

  const interrupted = await fixture(context)
  await assert.rejects(
    () => interrupted.coordinator.run(
      scaffoldIntent,
      async () => {
        await interrupted.operationStore.reserve(receipt("pending", {
          kind: "guild-scaffold",
        }))
        throw new Error("interrupted")
      },
      { releasePendingOnVerifiedPause: true },
    ),
    WriteCoordinationQuarantinedError,
  )
  assert.equal(
    (await interrupted.coordinator.list()).claims[0]?.state,
    "review-required",
  )
  assert.equal((await claimFiles(interrupted.directory)).length, 2)
})

test("claim cleanup failure reports safely and remains recoverable", async (context) => {
  const { coordinator, directory } = await fixture(context)
  try {
    await assert.rejects(
      () => coordinator.run(intent(), async () => {
        await chmod(join(directory, "claims"), 0o500)
        return "completed-before-cleanup"
      }),
      WriteCoordinationStateError,
    )
  } finally {
    await chmod(join(directory, "claims"), 0o700)
  }

  const [listed] = (await coordinator.list()).claims
  assert.equal(listed?.state, "auto-reclaimable")
  assert.equal(await coordinator.run(intent(undefined, {
    operationKey: OTHER_OPERATION_KEY,
    planDigest: OTHER_PLAN_DIGEST,
  }), async () => "recovered"), "recovered")
  assert.deepEqual(await claimFiles(directory), [])
})

test("operator resolution requires exact confirmation and a stopped owner", async (context) => {
  const { directory, operationStore } = await fixture(context)
  await writeStaleClaim({ directory })
  operationStore.receipts.set(
    `channel-metadata-change\0${operationKeyHash(OPERATION_KEY)}`,
    receipt("pending"),
  )
  const live = new FileWriteCoordinator(directory, operationStore, {
    processAlive: () => true,
  })
  await assert.rejects(
    () => live.resolve(CLAIM_ID, CLAIM_ID),
    /owner must be stopped/,
  )

  const stopped = new FileWriteCoordinator(directory, operationStore, {
    clock: () => new Date("2026-08-22T02:00:00.000Z"),
    processAlive: () => false,
  })
  await assert.rejects(
    () => stopped.resolve(CLAIM_ID, OTHER_CLAIM_ID),
    WriteCoordinationResolutionError,
  )
  assert.deepEqual(await stopped.resolve(CLAIM_ID, CLAIM_ID), {
    claimId: CLAIM_ID,
    releasedTargetCount: 1,
    schemaVersion: 1,
    status: "resolved",
  })
  assert.deepEqual(await claimFiles(directory), [])
  const acknowledgement = await readFile(
    join(directory, "resolutions", CLAIM_ID, "acknowledgement.json"),
    "utf8",
  )
  assert.match(acknowledgement, /operator-reviewed/)
  assert.doesNotMatch(acknowledgement, new RegExp(OPERATION_KEY))
  assert.deepEqual(await stopped.resolve(CLAIM_ID, CLAIM_ID), {
    claimId: CLAIM_ID,
    releasedTargetCount: 0,
    schemaVersion: 1,
    status: "already-resolved",
  })
})

test("operator resolution resumes after acknowledgement and partial release", async (context) => {
  const { directory, operationStore } = await fixture(context)
  const targets = [
    writeResourceTarget("channel", CHANNEL_ID),
    writeResourceTarget("message", MESSAGE_ID),
  ] as const
  await writeStaleClaim({ directory, targets })
  const firstHash = writeCoordinationTargetHash(targets[0])
  const firstClaimDirectory = join(directory, "claims", firstHash)
  const claim = JSON.parse(await readFile(
    join(firstClaimDirectory, "claim.json"),
    "utf8",
  )) as Record<string, unknown>
  const resolutionDirectory = join(directory, "resolutions", CLAIM_ID)
  await mkdir(resolutionDirectory, { mode: 0o700 })
  await writeFile(
    join(resolutionDirectory, "acknowledgement.json"),
    `${JSON.stringify({
      claim,
      reason: "operator-reviewed",
      resolvedAt: "2026-08-22T02:00:00.000Z",
      resolverPid: 1234,
      schemaVersion: 1,
    })}\n`,
    { mode: 0o600 },
  )
  await rename(
    firstClaimDirectory,
    join(directory, "retired", `${CLAIM_ID}-${firstHash}`),
  )
  const coordinator = new FileWriteCoordinator(directory, operationStore, {
    processAlive: () => false,
  })

  assert.deepEqual(await coordinator.resolve(CLAIM_ID, CLAIM_ID), {
    claimId: CLAIM_ID,
    releasedTargetCount: 1,
    schemaVersion: 1,
    status: "resolved",
  })
  assert.deepEqual(await claimFiles(directory), [])
  assert.deepEqual(await readdir(join(directory, "retired")), [])
  assert.equal(
    (await coordinator.resolve(CLAIM_ID, CLAIM_ID)).status,
    "already-resolved",
  )
})

test("concurrent operator resolution publishes one immutable acknowledgement", async (context) => {
  const { directory, operationStore } = await fixture(context)
  await writeStaleClaim({ directory })
  const first = new FileWriteCoordinator(directory, operationStore, {
    ownerPid: 1234,
    processAlive: () => false,
  })
  const second = new FileWriteCoordinator(directory, operationStore, {
    ownerPid: 5678,
    processAlive: () => false,
  })

  const results = await Promise.all([
    first.resolve(CLAIM_ID, CLAIM_ID),
    second.resolve(CLAIM_ID, CLAIM_ID),
  ])
  assert.equal(
    results.reduce((sum, result) => sum + result.releasedTargetCount, 0),
    1,
  )
  assert.deepEqual(await claimFiles(directory), [])
  assert.deepEqual(await readdir(join(directory, "retired")), [])
  assert.deepEqual(await readdir(join(directory, "staging")), [])
  const acknowledgement = JSON.parse(await readFile(
    join(directory, "resolutions", CLAIM_ID, "acknowledgement.json"),
    "utf8",
  )) as Record<string, unknown>
  assert.equal(acknowledgement.reason, "operator-reviewed")
})

test("coordination state rejects public, linked, malformed, and oversized records", async (context) => {
  const { directory, operationStore, root } = await fixture(context)
  const coordinator = new FileWriteCoordinator(directory, operationStore, {
    processAlive: () => false,
  })
  await writeStaleClaim({ directory })
  const [file] = await claimFiles(directory)
  if (!file) throw new Error("claim fixture missing")
  const original = await readFile(file, "utf8")

  await chmod(file, 0o644)
  await assert.rejects(() => coordinator.list(), WriteCoordinationStateError)
  await chmod(file, 0o600)
  const linked = join(root, "linked-claim.json")
  await link(file, linked)
  await assert.rejects(() => coordinator.list(), WriteCoordinationStateError)
  await rm(linked)

  await writeFile(file, "{\n")
  await assert.rejects(() => coordinator.list(), WriteCoordinationStateError)
  await writeFile(file, `${original}\n`)
  await assert.rejects(() => coordinator.list(), WriteCoordinationStateError)
  await writeFile(file, `${"x".repeat(16_384)}\n`)
  await assert.rejects(() => coordinator.list(), WriteCoordinationStateError)

  const symlinkTarget = join(root, "symlink-target.json")
  await writeFile(symlinkTarget, original, { mode: 0o600 })
  await rm(file)
  await symlink(symlinkTarget, file)
  await assert.rejects(() => coordinator.list(), WriteCoordinationStateError)
})

test("coordination state rejects inconsistent multi-target records", async (context) => {
  const { directory, operationStore } = await fixture(context)
  const targets = [
    writeResourceTarget("channel", CHANNEL_ID),
    writeResourceTarget("message", MESSAGE_ID),
  ] as const
  await writeStaleClaim({ directory, targets })
  const messageFile = join(
    directory,
    "claims",
    writeCoordinationTargetHash(targets[1]),
    "claim.json",
  )
  const changed = JSON.parse(await readFile(messageFile, "utf8")) as Record<string, unknown>
  changed.planDigest = OTHER_PLAN_DIGEST
  await writeFile(messageFile, `${JSON.stringify(changed)}\n`)
  const coordinator = new FileWriteCoordinator(directory, operationStore, {
    processAlive: () => false,
  })

  await assert.rejects(
    () => coordinator.list(),
    /claim ID has conflicting records/,
  )
})

test("a live child process owns its target and a dead pre-reservation child is recovered", async (context) => {
  const { directory, operationStore } = await fixture(context)
  const moduleUrl = pathToFileURL(
    join(process.cwd(), "src", "write-coordination.ts"),
  ).href
  const storeUrl = pathToFileURL(join(process.cwd(), "src", "operation-store.ts")).href
  const script = `
    import { FileWriteCoordinator, writeResourceTarget } from ${JSON.stringify(moduleUrl)}
    import { operationKeyHash } from ${JSON.stringify(storeUrl)}
    const store = { finish: async () => {}, get: async () => undefined, reserve: async (receipt) => ({ created: true, receipt }) }
    const coordinator = new FileWriteCoordinator(${JSON.stringify(directory)}, store)
    await coordinator.run({
      kind: "channel-metadata-change",
      operationKeyHash: operationKeyHash(${JSON.stringify(OPERATION_KEY)}),
      planDigest: ${JSON.stringify(PLAN_DIGEST)},
      targets: [writeResourceTarget("channel", ${JSON.stringify(CHANNEL_ID)})],
    }, async () => {
      process.stdout.write("held\\n")
      setInterval(() => {}, 1000)
      await new Promise(() => {})
    })
  `
  const child = spawn(process.execPath, [
    "--import",
    "tsx",
    "--input-type=module",
    "--eval",
    script,
  ], {
    cwd: process.cwd(),
    stdio: ["ignore", "pipe", "pipe"],
  })
  context.after(() => {
    if (child.exitCode === null) child.kill("SIGTERM")
  })
  const [chunk] = await once(child.stdout, "data") as [Buffer]
  assert.equal(chunk.toString("utf8"), "held\n")

  const coordinator = new FileWriteCoordinator(directory, operationStore)
  await assert.rejects(
    () => coordinator.run(intent(undefined, {
      operationKey: OTHER_OPERATION_KEY,
      planDigest: OTHER_PLAN_DIGEST,
    }), async () => "blocked"),
    WriteCoordinationConflictError,
  )
  child.kill("SIGTERM")
  await once(child, "close")

  assert.equal(await coordinator.run(intent(undefined, {
    operationKey: OTHER_OPERATION_KEY,
    planDigest: OTHER_PLAN_DIGEST,
  }), async () => "recovered"), "recovered")
})

function guildMediaTargets() {
  return [writeResourceTarget("member", MESSAGE_ID), ...(["guild-settings", "community", "roles", "members"] as const).map(collection => writeGuildCollectionTarget(collection,GUILD_ID))]
}
function guildMediaResult(status: "completed" | "already-current" = "completed") {
  return { ...guildBotResult(status), applicationId: APPLICATION_ID, changedFields: status === "already-current" ? [] : ["icon"] }
}
function guildMediaReceipt(status: OperationReceipt["status"]) {
  return { ...receipt(status),kind:"guild-media-change" as const,resourceId:GUILD_ID }
}

test("guild media coordination requires all five exact authority and preservation targets", async context => {
  const target=await fixture(context), targets=guildMediaTargets()
  const invalid=[...targets.map((_item,index)=>targets.filter((_value,i)=>i!==index)),[...targets,writeResourceTarget("role",CHANNEL_ID)],
    [...targets.slice(1),targets[1]!],targets.map(t=>t.kind==="guild-collection"&&t.collection==="roles"?writeGuildCollectionTarget("roles",APPLICATION_ID):t),
    targets.map(t=>t.kind==="guild-collection"&&t.collection==="roles"?writeGuildCollectionTarget("channels",GUILD_ID):t),
    targets.map(t=>t.kind==="guild-collection"?writeGuildCollectionTarget(t.collection,"01"):t),
    targets.map(t=>t.kind==="member"?writeResourceTarget("member","01"):t)]
  for(const selected of invalid) await assert.rejects(target.coordinator.run(intent(selected,{kind:"guild-media-change"}),async()=>assert.fail("Invalid media target set")),WriteCoordinationStateError)
  const result=await target.coordinator.run(intent(targets,{kind:"guild-media-change"}),async()=>{await target.operationStore.finish(guildMediaReceipt("completed"));return guildMediaResult()})
  assert.equal(result.status,"completed")
  assert.deepEqual(await claimFiles(target.directory),[])
})

async function retainedGuildMedia(context:test.TestContext, outcome="uncertain") {
  const target=await fixture(context), targets=guildMediaTargets()
  const coordinator=new FileWriteCoordinator(target.directory,target.operationStore,{ownerPid:DEAD_PID,processAlive:()=>false})
  await assert.rejects(coordinator.run(intent(targets,{kind:"guild-media-change"}),async()=>{
    const status=outcome==="pending-failed"?"pending":outcome==="audit-failed"?"failed":outcome==="uncertain"?"uncertain":"completed"
    await target.operationStore.finish(guildMediaReceipt(status))
    if(outcome==="generic")throw new Error("private-callback-error")
    throw new GuildMediaExecutionError("Media outcome needs review",{...guildMediaResult(),status:outcome==="pending-failed"?"failed":outcome==="audit-failed"?"blocked-audit-failed":"uncertain"})
  }),WriteCoordinationQuarantinedError)
  const claim=(await coordinator.list()).claims[0]!
  return {...target,targets,claim,guardFile:join(target.directory,"outcome-guards",claim.claimId,"guard.json")}
}

test("guild media ambiguity retains five claims and guard across restart including persisted completion",async context=>{
  for(const outcome of ["pending-failed","uncertain","completed-then-throw","audit-failed","generic"]){
    const target=await retainedGuildMedia(context,outcome)
    assert.equal((await claimFiles(target.directory)).length,5)
    const restarted=new FileWriteCoordinator(target.directory,target.operationStore,{processAlive:()=>false})
    assert.equal((await restarted.list()).claims[0]?.receiptState,"uncertain")
    for(const selected of target.targets)await assert.rejects(restarted.run(intent([selected],{operationKey:OTHER_OPERATION_KEY}),async()=>assert.fail("Retained media target must block")),WriteCoordinationQuarantinedError)
    assert.doesNotMatch(await readFile(target.guardFile,"utf8"),/private-callback-error|iconHash|filePath/u)
    await restarted.resolve(target.claim.claimId,target.claim.claimId)
    assert.deepEqual(await claimFiles(target.directory),[])
    assert.deepEqual(await readdir(join(target.directory,"outcome-guards")),[])
  }
})

test("guild media verified completion no-op and exact typed failure settle only their receipts",async context=>{
  for(const outcome of ["completed","already-current","failed"]as const){
    const target=await fixture(context)
    const operation=target.coordinator.run(intent(guildMediaTargets(),{kind:"guild-media-change"}),async()=>{
      if(outcome!=="already-current")await target.operationStore.finish(guildMediaReceipt(outcome))
      if(outcome==="failed")throw new GuildMediaExecutionError("Known refusal",{...guildMediaResult(),status:"failed"})
      return guildMediaResult(outcome)
    })
    if(outcome==="failed")await assert.rejects(operation,GuildMediaExecutionError);else assert.equal((await operation).status,outcome)
    assert.deepEqual(await claimFiles(target.directory),[])
    assert.deepEqual(await readdir(join(target.directory,"outcome-guards")),[])
  }
})

test("guild media guard identity partial and orphan cleanup remain reviewable and resolvable",async context=>{
  for(const remaining of [0,2]){
    const target=await retainedGuildMedia(context)
    for(const selected of target.targets.slice(remaining))await rm(join(target.directory,"claims",writeCoordinationTargetHash(selected)),{recursive:true})
    const restarted=new FileWriteCoordinator(target.directory,target.operationStore,{processAlive:()=>false})
    assert.equal((await restarted.list()).claims[0]?.publishedTargetCount,remaining)
    await assert.rejects(restarted.run(intent([target.targets[0]!]),async()=>assert.fail("Orphan guard must block")),WriteCoordinationQuarantinedError)
    await restarted.resolve(target.claim.claimId,target.claim.claimId)
    assert.deepEqual(await readdir(join(target.directory,"outcome-guards")),[])
  }
})

test("guild media guard publication failure denies callback and unsafe guards cannot settle",async context=>{
  const denied=await fixture(context)
  await initializeState(denied.directory)
  await writeFile(join(denied.directory,"outcome-guards"),"blocked",{mode:0o600})
  await assert.rejects(denied.coordinator.run(intent(guildMediaTargets(),{kind:"guild-media-change"}),async()=>assert.fail("Guard must precede callback")),WriteCoordinationStateError)
  for(const change of ["malformed","public","symlink","missing","identity"]){
    const target=await retainedGuildMedia(context)
    if(change==="malformed")await writeFile(target.guardFile,"{private",{mode:0o600})
    if(change==="public")await chmod(target.guardFile,0o644)
    if(change==="symlink"){await rm(target.guardFile);await symlink(join(target.root,"missing"),target.guardFile)}
    if(change==="missing")await rm(target.guardFile)
    if(change==="identity"){const guard=JSON.parse(await readFile(target.guardFile,"utf8"));guard.planDigest=OTHER_PLAN_DIGEST;await writeFile(target.guardFile,JSON.stringify(guard))}
    const restarted=new FileWriteCoordinator(target.directory,target.operationStore,{processAlive:()=>false})
    await assert.rejects(restarted.run(intent([target.targets[0]!]),async()=>assert.fail("Unsafe guard must block")))
    assert.equal((await claimFiles(target.directory)).length,5)
  }
})

test("guild media callback settlement rejects mismatched application bot guild activity and receipt bindings",async context=>{
  for(const change of ["application","bot","guild","activity","resource","missing-receipt"]){
    const target=await fixture(context)
    await assert.rejects(target.coordinator.run(intent(guildMediaTargets(),{kind:"guild-media-change"}),async()=>{
      if(change!=="missing-receipt")await target.operationStore.finish({...guildMediaReceipt("completed"),...(change==="resource"?{resourceId:MESSAGE_ID}:{})})
      return {...guildMediaResult(),...(change==="application"?{applicationId:"01"}:{}),...(change==="bot"?{botId:CHANNEL_ID}:{}),...(change==="guild"?{guildId:APPLICATION_ID}:{}),...(change==="activity"?{activityId:"other-activity"}:{})}
    }),WriteCoordinationQuarantinedError)
    assert.equal((await claimFiles(target.directory)).length,5)
  }
})

test("guild media persisted completion remains quarantined with fresh disk receipt store and every legacy overlap",async context=>{
  const target=await fixture(context)
  const operations=join(target.root,"disk-operations")
  const store=new FileOperationStore(operations)
  const coordinator=new FileWriteCoordinator(target.directory,store,{ownerPid:DEAD_PID,processAlive:()=>false})
  await assert.rejects(coordinator.run(intent(guildMediaTargets(),{kind:"guild-media-change"}),async()=>{
    await store.reserve(guildMediaReceipt("pending"))
    await store.finish(guildMediaReceipt("completed"))
    throw new GuildMediaExecutionError("Persisted completion has uncertain callback",{...guildMediaResult(),status:"uncertain"})
  }),WriteCoordinationQuarantinedError)
  const restarted=new FileWriteCoordinator(target.directory,new FileOperationStore(operations),{processAlive:()=>false})
  const overlaps: Array<{kind:OperationKind;target:WriteCoordinationTarget}>=[
    {kind:"guild-settings-change",target:writeGuildCollectionTarget("guild-settings",GUILD_ID)},
    {kind:"guild-community-change",target:writeGuildCollectionTarget("community",GUILD_ID)},
    {kind:"role-creation",target:writeGuildCollectionTarget("roles",GUILD_ID)},
    {kind:"member-role-change",target:writeGuildCollectionTarget("members",GUILD_ID)},
    {kind:"member-nickname-change",target:writeResourceTarget("member",MESSAGE_ID)},
  ]
  for(const overlap of overlaps)await assert.rejects(restarted.run(intent([overlap.target],{kind:overlap.kind,operationKey:OTHER_OPERATION_KEY}),async()=>assert.fail("Legacy overlap must remain blocked")),WriteCoordinationQuarantinedError)
  const claims=await restarted.list()
  assert.equal(claims.claims[0]?.publishedTargetCount,5)
  assert.equal(claims.claims[0]?.receiptState,"uncertain")
  assert.equal((await new FileOperationStore(operations).get("guild-media-change",operationKeyHash(OPERATION_KEY)))?.resourceId,GUILD_ID)
})

test("guild media process death retains prearmed guards with pending or completed disk receipts", { timeout: 15_000 }, async (context) => {
  for (const status of ["pending", "completed"] as const) {
    const target = await fixture(context)
    const operations = join(target.root, "disk-operations")
    const coordinatorUrl = pathToFileURL(join(process.cwd(), "src", "write-coordination.ts")).href
    const storeUrl = pathToFileURL(join(process.cwd(), "src", "operation-store.ts")).href
    const script = `
      import { FileWriteCoordinator } from ${JSON.stringify(coordinatorUrl)}
      import { FileOperationStore } from ${JSON.stringify(storeUrl)}
      const store = new FileOperationStore(${JSON.stringify(operations)})
      const coordinator = new FileWriteCoordinator(${JSON.stringify(target.directory)}, store)
      await coordinator.run(${JSON.stringify(intent(guildMediaTargets(), { kind: "guild-media-change" }))}, async () => {
        await store.reserve(${JSON.stringify(guildMediaReceipt("pending"))})
        if (${JSON.stringify(status)} === "completed") await store.finish(${JSON.stringify(guildMediaReceipt("completed"))})
        process.stdout.write("held\\n")
        setInterval(() => {}, 1000)
        await new Promise(() => {})
      })
    `
    const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", script], {
      cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"],
    })
    context.after(() => { if (child.exitCode === null) child.kill("SIGTERM") })
    const [chunk] = await once(child.stdout, "data") as [Buffer]
    assert.equal(chunk.toString("utf8"), "held\n")
    child.kill("SIGTERM")
    await once(child, "close")
    const restarted = new FileWriteCoordinator(target.directory, new FileOperationStore(operations))
    const listed = (await restarted.list()).claims[0]!
    assert.equal(listed.ownerState, "dead")
    assert.equal(listed.receiptState, "uncertain")
    assert.equal(listed.publishedTargetCount, 5)
    await assert.rejects(restarted.run(intent([writeGuildCollectionTarget("guild-settings", GUILD_ID)]), async () => assert.fail("Dead media owner must not auto-recover")), WriteCoordinationQuarantinedError)
    await restarted.resolve(listed.claimId, listed.claimId)
    assert.deepEqual(await claimFiles(target.directory), [])
  }
})


test("guarded terminal settlement requires the exact guard after awaited receipt evidence", async (context) => {
  for (const kind of ["guild-bot-profile-change", "guild-media-change"] as const) {
    for (const outcome of ["completed", "failed", "already-current"] as const) {
      for (const change of ["missing-guard", "missing-directory", "changed-identity", "public-root"] as const) {
        const target = await fixture(context)
        const disk = new FileOperationStore(join(target.root, "operations"))
        let changed = false
        const store: OperationStore = {
          reserve: (value) => disk.reserve(value),
          finish: (value) => disk.finish(value),
          get: async (selectedKind, hash) => {
            const value = await disk.get(selectedKind, hash)
            if (!changed) {
              const guards = join(target.directory, "outcome-guards")
              const [claimId] = await readdir(guards)
              assert.ok(claimId)
              if (change === "public-root") await chmod(guards, 0o755)
              else if (change === "missing-directory") await rm(guards, { recursive: true })
              else if (change === "missing-guard") await rm(join(guards, claimId), { recursive: true })
              else {
                const path = join(guards, claimId, "guard.json")
                const guard = JSON.parse(await readFile(path, "utf8"))
                await writeFile(path, `${JSON.stringify({ ...guard, planDigest: OTHER_PLAN_DIGEST })}\n`)
              }
              changed = true
            }
            return value
          },
        }
        const targets = kind === "guild-media-change" ? guildMediaTargets()
          : [writeResourceTarget("member", MESSAGE_ID), writeGuildCollectionTarget("members", GUILD_ID)]
        const coordinator = new FileWriteCoordinator(target.directory, store, { ownerPid: DEAD_PID, processAlive: () => false })
        await assert.rejects(coordinator.run(intent(targets, { kind }), async () => {
          if (outcome !== "already-current") {
            await disk.reserve(kind === "guild-media-change" ? guildMediaReceipt("pending")
              : { ...receipt("pending"), kind, resourceId: MESSAGE_ID })
            await disk.finish(kind === "guild-media-change" ? guildMediaReceipt(outcome)
              : { ...receipt(outcome), kind, resourceId: MESSAGE_ID })
          }
          const result = kind === "guild-media-change" ? guildMediaResult(outcome === "failed" ? "completed" : outcome)
            : guildBotResult(outcome === "failed" ? "completed" : outcome)
          if (outcome === "failed") {
            if (kind === "guild-media-change") throw new GuildMediaExecutionError("Known refusal", { ...result, status: "failed" })
            throw new GuildBotProfileExecutionError("Known refusal", { ...result, status: "failed" })
          }
          return result
        }), (error: unknown) => {
          assert.ok(error instanceof WriteCoordinationQuarantinedError)
          assert.match(error.claimId, /^claim_[a-f0-9]+$/u)
          return true
        })
        assert.equal(changed, true)
        assert.equal((await claimFiles(target.directory)).length, targets.length, `${kind}/${outcome}/${change}`)
        const restarted = new FileWriteCoordinator(target.directory, new FileOperationStore(join(target.root, "operations")), { processAlive: () => false })
        if (change === "changed-identity" || change === "public-root") await assert.rejects(restarted.list(), WriteCoordinationStateError)
        else {
          const listed = (await restarted.list()).claims[0]!
          assert.equal(listed.receiptState, "unreadable")
          assert.equal(listed.state, "review-required")
        }
        await assert.rejects(restarted.run(intent([targets[0]!], { operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Missing exact guard must block restart")), change === "public-root" ? WriteCoordinationStateError : WriteCoordinationQuarantinedError)
        assert.equal((await claimFiles(target.directory)).length, targets.length)
      }
    }
  }
})

test("guarded partial acquisition without a guard or receipt releases only its unpublished callback claims", async (context) => {
  for (const kind of ["guild-bot-profile-change", "guild-media-change"] as const) {
    const target = await fixture(context)
    const targets = kind === "guild-media-change" ? guildMediaTargets()
      : [writeResourceTarget("member", MESSAGE_ID), writeGuildCollectionTarget("members", GUILD_ID)]
    const blocked = targets[targets.length - 1]!
    await writeStaleClaim({ directory: target.directory, targets: [blocked] })
    const coordinator = new FileWriteCoordinator(target.directory, target.operationStore, { processAlive: (pid) => pid === DEAD_PID })
    await assert.rejects(coordinator.run(intent(targets, { kind }), async () => assert.fail("Partial acquisition must not invoke callback")), WriteCoordinationConflictError)
    assert.deepEqual(await claimFiles(target.directory), [join(target.directory, "claims", writeCoordinationTargetHash(blocked), "claim.json")])
    assert.equal(target.operationStore.receipts.size, 0)
    await assert.rejects(readdir(join(target.directory, "outcome-guards")), { code: "ENOENT" })
  }
})


function coordinatedDirectReceipt(action: DirectMessageOperationReceipt["action"] = "send"): DirectMessageOperationReceipt {
  return {
    action, activityId: "activity-direct-0001", attachmentSizeBytes: null, channelId: CHANNEL_ID,
    error: null, kind: "direct-message-change", messageFormat: action === "delete" ? null : "text",
    messageId: MESSAGE_ID, operationKeyHash: operationKeyHash(OPERATION_KEY), planDigest: PLAN_DIGEST,
    recipientId: APPLICATION_ID, replyToMessageId: action === "reply" ? OTHER_CHANNEL_ID : null,
    requestDigest: `hmac-sha256:${"e".repeat(64)}`, schemaVersion: 2, stage: "terminal", status: "completed",
    timestamp: "2026-11-17T01:00:00.000Z", verification: "match",
  }
}
function directClaimTargets(action: DirectMessageOperationReceipt["action"]) {
  return [writeResourceTarget("user", APPLICATION_ID), ...(action === "send" ? [] : [
    writeResourceTarget("channel", CHANNEL_ID), writeResourceTarget("message", action === "reply" ? OTHER_CHANNEL_ID : MESSAGE_ID),
  ])]
}

test("direct-message coordination rejects foreign receipt identities before settling or restart recovery", async (context) => {
  const changes: Array<Partial<DirectMessageOperationReceipt>> = [
    { recipientId: GUILD_ID }, { channelId: OTHER_CHANNEL_ID }, { messageId: OTHER_CHANNEL_ID },
    { action: "send" }, { action: "reply", replyToMessageId: OTHER_CHANNEL_ID },
    { kind: "channel-metadata-change" } as unknown as Partial<DirectMessageOperationReceipt>,
    { schemaVersion: 1 } as unknown as Partial<DirectMessageOperationReceipt>,
    { operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY) }, { verification: "drift" }, { error: "Error" },
    { stage: "reserved" }, { requestDigest: "invalid" }, { messageFormat: null },
  ]
  for (const change of changes) {
    const target = await fixture(context)
    const receipt = { ...coordinatedDirectReceipt("edit"), ...change }
    const store: OperationStore = Object.assign(target.operationStore, { async getDirectMessage() { return receipt } })
    const coordinator = new FileWriteCoordinator(target.directory, store, { ownerPid: DEAD_PID, processAlive: () => false })
    const targets = directClaimTargets("edit")
    await assert.rejects(coordinator.run(intent(targets, { kind: "direct-message-change" }), async () => { throw new Error("provider outcome requires review") }), WriteCoordinationQuarantinedError)
    assert.equal((await claimFiles(target.directory)).length, 3)
    const restarted = new FileWriteCoordinator(target.directory, store, { processAlive: () => false })
    assert.equal((await restarted.list()).claims[0]?.receiptState, "unreadable")
    await assert.rejects(restarted.run(intent([targets[0]!], { operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Foreign receipt cannot release exact recipient")), WriteCoordinationQuarantinedError)
    assert.equal((await claimFiles(target.directory)).length, 3)
  }
  const target = await fixture(context)
  const store: OperationStore = Object.assign(target.operationStore, { async getDirectMessage() { return { ...coordinatedDirectReceipt("reply"), replyToMessageId: MESSAGE_ID } } })
  await assert.rejects(new FileWriteCoordinator(target.directory, store).run(intent(directClaimTargets("reply"), { kind: "direct-message-change" }), async () => "must not settle"), WriteCoordinationQuarantinedError)
  assert.equal((await claimFiles(target.directory)).length, 3)
})

test("direct-message exact completed and failed receipts preserve existing settlement semantics", async (context) => {
  for (const action of ["send", "reply", "edit", "delete"] as const) {
    for (const status of ["completed", "failed"] as const) {
      const target = await fixture(context)
      const receipt: DirectMessageOperationReceipt = { ...coordinatedDirectReceipt(action), status,
        error: status === "failed" ? "Error" : null, verification: status === "completed" ? "match" : null }
      const store: OperationStore = Object.assign(target.operationStore, { async getDirectMessage() { return receipt } })
      const coordinator = new FileWriteCoordinator(target.directory, store)
      await assert.rejects(coordinator.run(intent(directClaimTargets(action), { kind: "direct-message-change" }), async () => { throw new Error("completed receipt persisted before terminal activity failed") }), /completed receipt persisted/u)
      assert.deepEqual(await claimFiles(target.directory), [])
    }
  }
})

test("direct-message reply coordination binds the source reference rather than the newly sent message", async (context) => {
  const target = await fixture(context)
  const receipt = coordinatedDirectReceipt("reply")
  const store: OperationStore = Object.assign(target.operationStore, { async getDirectMessage() { return receipt } })
  assert.equal(await new FileWriteCoordinator(target.directory, store).run(intent(directClaimTargets("reply"), { kind: "direct-message-change" }), async () => "settled"), "settled")
  assert.deepEqual(await claimFiles(target.directory), [])
})

test("direct-message coordination keeps caption edits and rejects invalid caption or embed reply receipt formats", async context => {
  for (const [action, format, allowed] of [
    ["edit", "embed-caption", true],
    ["send", "embed-caption", false],
    ["reply", "embed-caption", false],
    ["reply", "rich-embeds", false],
  ] as const) {
    const target = await fixture(context)
    const receipt = { ...coordinatedDirectReceipt(action), messageFormat: format } as DirectMessageOperationReceipt
    const store: OperationStore = Object.assign(target.operationStore, { async getDirectMessage() { return receipt } })
    const coordinator = new FileWriteCoordinator(target.directory, store, { ownerPid: DEAD_PID, processAlive: () => false })
    const run = () => coordinator.run(intent(directClaimTargets(action), { kind: "direct-message-change" }), async () => "settled")
    if (allowed) {
      assert.equal(await run(), "settled")
      assert.deepEqual(await claimFiles(target.directory), [])
    } else {
      await assert.rejects(run(), WriteCoordinationQuarantinedError)
      assert.equal((await claimFiles(target.directory)).length, directClaimTargets(action).length)
      assert.equal((await new FileWriteCoordinator(target.directory, store, { processAlive: () => false }).list()).claims[0]?.receiptState, "unreadable")
    }
  }
})

test("direct-message coordination cannot independently compare an otherwise valid request witness", async (context) => {
  const target = await fixture(context)
  const receipt = { ...coordinatedDirectReceipt(), requestDigest: `hmac-sha256:${"f".repeat(64)}` }
  const store: OperationStore = Object.assign(target.operationStore, { async getDirectMessage() { return receipt } })
  assert.equal(await new FileWriteCoordinator(target.directory, store).run(intent(directClaimTargets("send"), { kind: "direct-message-change" }), async () => "service must verify request witness"), "service must verify request witness")
  assert.deepEqual(await claimFiles(target.directory), [])
})

function applicationTagReceipt(): StandardApplicationOperationReceipt {
  return { kind: "application-tag-change", schemaVersion: 1, activityId: "application-tag-coordination", applicationId: APPLICATION_ID, operationKeyHash: operationKeyHash(OPERATION_KEY), planDigest: PLAN_DIGEST, resourceId: APPLICATION_ID, status: "completed", timestamp: "2026-11-24T00:00:00.000Z", error: null, verification: "match" }
}

test("application tag coordination settles exact completed or definite failed application records", async context => {
  for (const status of ["completed", "failed"] as const) {
    const target = await fixture(context)
    const row = { ...applicationTagReceipt(), status, resourceId: status === "failed" ? null : APPLICATION_ID, error: status === "failed" ? "Error" : null, verification: status === "failed" ? null : "match" } as StandardApplicationOperationReceipt
    const store = Object.assign(target.operationStore, { async getApplication() { return row } })
    const coordinator = new FileWriteCoordinator(target.directory, store)
    assert.equal(await coordinator.run(intent([writeApplicationCollectionTarget("application-tags", APPLICATION_ID)], { kind: "application-tag-change" }), async () => "settled"), "settled")
    assert.deepEqual(await claimFiles(target.directory), [])
  }
})

test("application tag coordination refuses foreign, malformed and unreadable terminal records", async context => {
  for (const change of [
    { applicationId: GUILD_ID }, { resourceId: GUILD_ID }, { kind: "application-intent-enablement" },
    { schemaVersion: 2 }, { verification: "drift" }, { tags: ["Private tag"] },
    { operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY) }, { error: "Error" },
  ]) {
    const target = await fixture(context)
    const row = { ...applicationTagReceipt(), ...change } as StandardApplicationOperationReceipt
    const store = Object.assign(target.operationStore, { async getApplication() { return row } })
    const coordinator = new FileWriteCoordinator(target.directory, store, { ownerPid: DEAD_PID, processAlive: () => false })
    await assert.rejects(coordinator.run(intent([writeApplicationCollectionTarget("application-tags", APPLICATION_ID)], { kind: "application-tag-change" }), async () => "must remain quarantined"), WriteCoordinationQuarantinedError)
    assert.equal((await claimFiles(target.directory)).length, 1)
    assert.equal((await new FileWriteCoordinator(target.directory, store, { processAlive: () => false }).list()).claims[0]?.receiptState, "unreadable")
  }
})

test("application tag coordination keeps pending and uncertain application outcomes quarantined", async context => {
  for (const status of ["pending", "uncertain"] as const) {
    const target = await fixture(context)
    const row = { ...applicationTagReceipt(), status, resourceId: status === "pending" ? null : APPLICATION_ID, error: status === "pending" ? null : "Error", verification: null } as StandardApplicationOperationReceipt
    const store = Object.assign(target.operationStore, { async getApplication() { return row } })
    const coordinator = new FileWriteCoordinator(target.directory, store, { ownerPid: DEAD_PID, processAlive: () => false })
    await assert.rejects(coordinator.run(intent([writeApplicationCollectionTarget("application-tags", APPLICATION_ID)], { kind: "application-tag-change" }), async () => "must remain quarantined"), WriteCoordinationQuarantinedError)
    assert.equal((await claimFiles(target.directory)).length, 1)
    assert.equal((await new FileWriteCoordinator(target.directory, store, { processAlive: () => false }).list()).claims[0]?.receiptState, status)
  }
  const target = await fixture(context)
  await assert.rejects(target.coordinator.run(intent([writeApplicationCollectionTarget("bot-profile", APPLICATION_ID)], { kind: "application-tag-change" }), async () => "wrong scope"), WriteCoordinationStateError)
})


test("direct-message valid pending stages remain quarantined rather than becoming malformed evidence", async (context) => {
  for (const action of ["send", "reply", "edit", "delete"] as const) {
    for (const stage of ["reserved", ...(action === "send" ? ["channel-ready" as const] : []), "message-dispatched"] as const) {
      const target = await fixture(context)
      const receipt: DirectMessageOperationReceipt = { ...coordinatedDirectReceipt(action), status: "pending", stage, verification: null,
        channelId: action === "send" && stage === "reserved" ? null : CHANNEL_ID,
        messageId: stage === "reserved" && (action === "send" || action === "reply") || stage === "channel-ready" ? null : MESSAGE_ID }
      const store: OperationStore = Object.assign(target.operationStore, { async getDirectMessage() { return receipt } })
      const coordinator = new FileWriteCoordinator(target.directory, store)
      await assert.rejects(coordinator.run(intent(directClaimTargets(action), { kind: "direct-message-change" }), async () => "interrupted pending stage"), WriteCoordinationQuarantinedError)
      assert.equal((await coordinator.list()).claims[0]?.receiptState, "pending")
      assert.equal((await claimFiles(target.directory)).length, action === "send" ? 1 : 3)
    }
  }
})

function coordinatedAttachmentReceipt(status: OperationReceipt["status"] = "completed"): StandardOperationReceipt {
  return { ...receipt(status, { kind: "attachment-message" }), resourceId: status === "completed" ? MESSAGE_ID : null }
}

test("attachment coordination rejects malformed or foreign receipt evidence and retains its exact channel across restart", async (context) => {
  let getterReads = 0
  const changes: Array<[string, (value: StandardOperationReceipt) => unknown]> = [
    ["kind", value => ({ ...value, kind: "channel-metadata-change" })],
    ["schema", value => ({ ...value, schemaVersion: 2 })],
    ["operation key", value => ({ ...value, operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY) })],
    ["plan", value => ({ ...value, planDigest: OTHER_PLAN_DIGEST })],
    ["activity", value => ({ ...value, activityId: "" })],
    ["private activity", value => ({ ...value, activityId: "private file name" })],
    ["zero guild", value => ({ ...value, guildId: "0" })],
    ["noncanonical guild", value => ({ ...value, guildId: "01" })],
    ["overflow guild", value => ({ ...value, guildId: "18446744073709551616" })],
    ["noncanonical resource", value => ({ ...value, resourceId: "0300" })],
    ["completed without resource", value => ({ ...value, resourceId: null })],
    ["completed drift", value => ({ ...value, verification: "drift" })],
    ["completed error", value => ({ ...value, error: "Error" })],
    ["unknown status", value => ({ ...value, status: "approved" })],
    ["pending resource", value => ({ ...value, status: "pending", verification: null })],
    ["pending error", value => ({ ...value, status: "pending", resourceId: null, error: "Error", verification: null })],
    ["failed without error", value => ({ ...value, status: "failed", verification: null })],
    ["failed verification", value => ({ ...value, status: "failed", error: "Error" })],
    ["uncertain without error", value => ({ ...value, status: "uncertain", verification: null })],
    ["uncertain verification", value => ({ ...value, status: "uncertain", error: "Error" })],
    ["private error", value => ({ ...value, status: "failed", error: "private file name", verification: null })],
    ["invalid timestamp", value => ({ ...value, timestamp: "not-a-timestamp" })],
    ["impossible timestamp", value => ({ ...value, timestamp: "2026-02-31T00:00:00.000Z" })],
    ["extra key", value => ({ ...value, privatePayload: undefined })],
    ["symbol key", value => ({ ...value, [Symbol("private")]: "discarded" })],
    ["nonenumerable extra", value => Object.defineProperty({ ...value }, "privatePayload", { value: undefined })],
    ["inherited record", value => Object.create(value)],
    ["custom prototype", value => Object.assign(Object.create({ privatePayload: "discarded" }), value)],
    ["accessor", value => Object.defineProperty({ ...value }, "status", { enumerable: true, get() { getterReads += 1; return "completed" } })],
    ["missing field", value => { const { error, ...rest } = value; void error; return rest }],
  ]
  for (const [label, change] of changes) {
    await context.test(label, async (caseContext) => {
      const target = await fixture(caseContext)
      const disk = new FileOperationStore(join(target.root, "operations"))
      const store: OperationStore = {
        reserve: value => disk.reserve(value),
        finish: value => disk.finish(value),
        async get(kind, hash) {
          const value = await disk.get(kind, hash)
          return value ? change(value as StandardOperationReceipt) as OperationReceipt : undefined
        },
      }
      const coordinator = new FileWriteCoordinator(target.directory, store, { ownerPid: DEAD_PID, processAlive: () => false })
      await assert.rejects(coordinator.run(intent(undefined, { kind: "attachment-message" }), async () => {
        await disk.reserve(coordinatedAttachmentReceipt("pending"))
        await disk.finish(coordinatedAttachmentReceipt())
        throw new Error("terminal recording failure")
      }), WriteCoordinationQuarantinedError)
      assert.equal((await claimFiles(target.directory)).length, 1)
      const restarted = new FileWriteCoordinator(target.directory, store, { processAlive: () => false })
      assert.equal((await restarted.list()).claims[0]?.receiptState, "unreadable")
      await assert.rejects(restarted.run(intent(undefined, { kind: "attachment-message", operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Invalid attachment receipt cannot release channel")), WriteCoordinationQuarantinedError)
      assert.equal((await claimFiles(target.directory)).length, 1)
    })
  }
  assert.equal(getterReads, 0)
})

test("attachment coordination requires exactly one canonical channel before invoking the callback", async (context) => {
  for (const targets of [
    [],
    [writeResourceTarget("message", MESSAGE_ID)],
    [writeResourceTarget("channel", CHANNEL_ID), writeResourceTarget("channel", OTHER_CHANNEL_ID)],
    [writeResourceTarget("channel", CHANNEL_ID), writeResourceTarget("channel", CHANNEL_ID)],
    [writeGuildCollectionTarget("channels", GUILD_ID)],
    [writeResourceTarget("channel", "0")],
    [writeResourceTarget("channel", "0200")],
    Object.assign([writeResourceTarget("channel", CHANNEL_ID)], {
      *[Symbol.iterator]() { yield writeResourceTarget("message", MESSAGE_ID) },
    }),
    Object.assign([writeResourceTarget("channel", CHANNEL_ID)], {
      *[Symbol.iterator]() {
        yield writeResourceTarget("channel", CHANNEL_ID)
        yield writeResourceTarget("channel", OTHER_CHANNEL_ID)
      },
    }),
  ]) {
    const target = await fixture(context)
    await assert.rejects(target.coordinator.run(intent(targets, { kind: "attachment-message" }), async () => assert.fail("Invalid topology must not invoke callback")), WriteCoordinationStateError)
    assert.deepEqual(await claimFiles(target.directory), [])
  }
})

test("attachment valid terminal disk receipts retain completion-record failure settlement semantics", async (context) => {
  for (const status of ["completed", "failed"] as const) {
    for (const callbackThrows of [false, true]) {
      const target = await fixture(context)
      const disk = new FileOperationStore(join(target.root, "operations"))
      const coordinator = new FileWriteCoordinator(target.directory, disk)
      const recordingFailure = new Error("terminal activity recording failed")
      const run = coordinator.run(intent(undefined, { kind: "attachment-message" }), async () => {
        await disk.reserve(coordinatedAttachmentReceipt("pending"))
        await disk.finish(coordinatedAttachmentReceipt(status))
        if (callbackThrows) throw recordingFailure
        return "settled"
      })
      if (callbackThrows) await assert.rejects(run, error => error === recordingFailure)
      else assert.equal(await run, "settled")
      assert.deepEqual(await claimFiles(target.directory), [])
      assert.equal((await disk.get("attachment-message", operationKeyHash(OPERATION_KEY)))?.status, status)
    }
  }
})

test("attachment pending and uncertain receipts retain claims while known failed resources may settle", async (context) => {
  for (const [status, knownResource] of [
    ["pending", false], ["uncertain", false], ["uncertain", true], ["failed", true],
  ] as const) {
    const target = await fixture(context)
    const value = { ...coordinatedAttachmentReceipt(status), resourceId: knownResource ? MESSAGE_ID : null }
    const store: OperationStore = Object.assign(target.operationStore, { async get() { return value } })
    const coordinator = new FileWriteCoordinator(target.directory, store)
    const run = coordinator.run(intent(undefined, { kind: "attachment-message" }), async () => "returned")
    if (status === "failed") {
      assert.equal(await run, "returned")
      assert.deepEqual(await claimFiles(target.directory), [])
    } else {
      await assert.rejects(run, WriteCoordinationQuarantinedError)
      assert.equal((await coordinator.list()).claims[0]?.receiptState, status)
      assert.equal((await claimFiles(target.directory)).length, 1)
    }
  }
})

test("attachment receipts validate their available identities without inventing channel or guild binding", async (context) => {
  const target = await fixture(context)
  const value = Object.assign(Object.create(null), coordinatedAttachmentReceipt(), { guildId: OTHER_CHANNEL_ID }) as StandardOperationReceipt
  const store: OperationStore = Object.assign(target.operationStore, { async get() { return value } })
  assert.equal(await new FileWriteCoordinator(target.directory, store).run(intent(undefined, { kind: "attachment-message" }), async () => "backend owns guild and message proof"), "backend owns guild and message proof")
  assert.deepEqual(await claimFiles(target.directory), [])
})

function channelCreationTargets(parent = true): WriteCoordinationTarget[] {
  return [writeGuildCollectionTarget("channels", GUILD_ID), ...(parent ? [writeResourceTarget("channel", CHANNEL_ID)] : [])]
}
function coordinatedChannelCreationReceipt(status: OperationReceipt["status"] = "completed"): StandardOperationReceipt {
  return { ...receipt(status, { kind: "channel-creation" }), resourceId: status === "completed" ? MESSAGE_ID : null }
}

test("channel creation coordination rejects malformed foreign or mismatched receipts across restart", async (context) => {
  let getterReads = 0
  const changes: Array<[string, (value: StandardOperationReceipt) => unknown]> = [
    ["null", () => null],
    ["primitive", () => true],
    ["kind", value => ({ ...value, kind: "channel-metadata-change" })],
    ["schema", value => ({ ...value, schemaVersion: 2 })],
    ["key", value => ({ ...value, operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY) })],
    ["plan", value => ({ ...value, planDigest: OTHER_PLAN_DIGEST })],
    ["foreign guild", value => ({ ...value, guildId: OTHER_CHANNEL_ID })],
    ["noncanonical guild", value => ({ ...value, guildId: "01" })],
    ["zero resource", value => ({ ...value, resourceId: "0" })],
    ["noncanonical resource", value => ({ ...value, resourceId: "0300" })],
    ["overflow resource", value => ({ ...value, resourceId: "18446744073709551616" })],
    ["empty activity", value => ({ ...value, activityId: "" })],
    ["private activity", value => ({ ...value, activityId: "private channel name" })],
    ["invalid timestamp", value => ({ ...value, timestamp: "not-a-timestamp" })],
    ["impossible timestamp", value => ({ ...value, timestamp: "2026-02-31T00:00:00.000Z" })],
    ["extra key", value => ({ ...value, privatePayload: undefined })],
    ["symbol", value => ({ ...value, [Symbol("private")]: "unrequested" })],
    ["nonenumerable extra", value => Object.defineProperty({ ...value }, "private", { value: undefined })],
    ["inherited", value => Object.create(value)],
    ["custom prototype", value => Object.assign(Object.create({ private: "unrequested" }), value)],
    ["accessor", value => Object.defineProperty({ ...value }, "status", { enumerable: true, get() { getterReads++; return "completed" } })],
    ["missing field", value => { const { verification, ...rest } = value; void verification; return rest }],
    ["completed missing resource", value => ({ ...value, resourceId: null })],
    ["completed missing verification", value => ({ ...value, verification: null })],
    ["completed error", value => ({ ...value, error: "Error" })],
    ["pending resource", value => ({ ...value, status: "pending", verification: null })],
    ["pending error", value => ({ ...value, status: "pending", resourceId: null, error: "Error", verification: null })],
    ["failed resource", value => ({ ...value, status: "failed", error: "Error", verification: null })],
    ["failed missing error", value => ({ ...value, status: "failed", resourceId: null, verification: null })],
    ["failed verification", value => ({ ...value, status: "failed", resourceId: null, error: "Error" })],
    ["uncertain missing error", value => ({ ...value, status: "uncertain", verification: null })],
    ["uncertain verification", value => ({ ...value, status: "uncertain", error: "Error" })],
    ["private error", value => ({ ...value, status: "uncertain", error: "private channel name", verification: null })],
    ["unknown status", value => ({ ...value, status: "approved" })],
  ]
  for (const [label, change] of changes) {
    await context.test(label, async caseContext => {
      const target = await fixture(caseContext)
      const disk = new FileOperationStore(join(target.root, "operations"))
      const store: OperationStore = {
        reserve: value => disk.reserve(value), finish: value => disk.finish(value),
        async get(kind, hash) { const value = await disk.get(kind, hash); return value ? change(value as StandardOperationReceipt) as OperationReceipt : undefined },
      }
      const coordinator = new FileWriteCoordinator(target.directory, store, { ownerPid: DEAD_PID, processAlive: () => false })
      await assert.rejects(coordinator.run(intent(channelCreationTargets(), { kind: "channel-creation" }), async () => {
        await disk.reserve(coordinatedChannelCreationReceipt("pending"))
        await disk.finish(coordinatedChannelCreationReceipt())
        throw new Error("terminal recording failure")
      }), WriteCoordinationQuarantinedError)
      assert.equal((await claimFiles(target.directory)).length, 2)
      const restarted = new FileWriteCoordinator(target.directory, store, { processAlive: () => false })
      assert.equal((await restarted.list()).claims[0]?.receiptState, "unreadable")
      await assert.rejects(restarted.run(intent([writeResourceTarget("channel", CHANNEL_ID)], { operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Invalid creation receipt cannot release parent")), WriteCoordinationQuarantinedError)
      assert.equal((await claimFiles(target.directory)).length, 2)
    })
  }
  assert.equal(getterReads, 0)
})

test("channel creation coordination requires one exact channels collection and optional canonical parent", async context => {
  const guild = writeGuildCollectionTarget("channels", GUILD_ID)
  const parent = writeResourceTarget("channel", CHANNEL_ID)
  for (const targets of [
    [], [parent], [writeGuildCollectionTarget("roles", GUILD_ID)],
    [guild, guild], [guild, writeGuildCollectionTarget("channels", OTHER_CHANNEL_ID)],
    [guild, writeResourceTarget("member", MESSAGE_ID)], [guild, parent, parent],
    [guild, parent, writeResourceTarget("channel", OTHER_CHANNEL_ID)],
    [writeGuildCollectionTarget("channels", "0100")], [writeGuildCollectionTarget("channels", "0")],
    [guild, writeResourceTarget("channel", "0200")], [guild, writeResourceTarget("channel", "0")],
  ]) {
    const target = await fixture(context)
    await assert.rejects(target.coordinator.run(intent(targets, { kind: "channel-creation" }), async () => assert.fail("Invalid creation topology must not run")), WriteCoordinationStateError)
    assert.deepEqual(await claimFiles(target.directory), [])
  }
})

test("strict standard coordination receipt snapshots reject proxies without reflecting payload fields", async context => {
  for (const kind of ["attachment-message", "channel-creation"] as const) {
    const target = await fixture(context)
    let traps = 0
    const value = new Proxy(kind === "attachment-message" ? coordinatedAttachmentReceipt() : coordinatedChannelCreationReceipt(), {
      getPrototypeOf() { traps++; return Object.prototype },
      ownKeys(value) { traps++; return Reflect.ownKeys(value) },
      get(value, key) {
        if (key === "then") return undefined
        traps++
        return Reflect.get(value, key)
      },
    })
    const store: OperationStore = Object.assign(target.operationStore, { async get() { return value } })
    const coordinator = new FileWriteCoordinator(target.directory, store)
    const targets = kind === "attachment-message" ? [writeResourceTarget("channel", CHANNEL_ID)] : channelCreationTargets()
    await assert.rejects(coordinator.run(intent(targets, { kind }), async () => "must not settle"), WriteCoordinationQuarantinedError)
    assert.equal(traps, 0)
    assert.equal((await claimFiles(target.directory)).length, targets.length)
  }
})

test("channel creation terminal disk receipts preserve match drift failure and recording-failure settlement", async context => {
  for (const parent of [false, true]) {
    for (const outcome of ["match", "drift", "failed"] as const) {
      for (const throws of [false, true]) {
        const target = await fixture(context)
        const disk = new FileOperationStore(join(target.root, "operations"))
        const coordinator = new FileWriteCoordinator(target.directory, disk)
        const recordingError = new Error("terminal recording failed")
        const run = coordinator.run(intent(channelCreationTargets(parent), { kind: "channel-creation" }), async () => {
          await disk.reserve(coordinatedChannelCreationReceipt("pending"))
          await disk.finish(outcome === "failed" ? coordinatedChannelCreationReceipt("failed") : { ...coordinatedChannelCreationReceipt(), verification: outcome })
          if (throws) throw recordingError
          return "settled"
        })
        if (throws) await assert.rejects(run, error => error === recordingError)
        else assert.equal(await run, "settled")
        assert.deepEqual(await claimFiles(target.directory), [])
        assert.equal((await disk.get("channel-creation", operationKeyHash(OPERATION_KEY)))?.status, outcome === "failed" ? "failed" : "completed")
      }
    }
  }
})

test("channel creation pending and uncertain disk receipts retain guild and parent claims across restart", async context => {
  for (const [status, resourceId] of [["pending", null], ["uncertain", null], ["uncertain", MESSAGE_ID]] as const) {
    const target = await fixture(context)
    const disk = new FileOperationStore(join(target.root, "operations"))
    const coordinator = new FileWriteCoordinator(target.directory, disk, { ownerPid: DEAD_PID, processAlive: () => false })
    await assert.rejects(coordinator.run(intent(channelCreationTargets(), { kind: "channel-creation" }), async () => {
      await disk.reserve(coordinatedChannelCreationReceipt("pending"))
      if (status === "uncertain") await disk.finish({ ...coordinatedChannelCreationReceipt(status), resourceId })
      return "interrupted"
    }), WriteCoordinationQuarantinedError)
    const restarted = new FileWriteCoordinator(target.directory, new FileOperationStore(join(target.root, "operations")), { processAlive: () => false })
    assert.equal((await restarted.list()).claims[0]?.receiptState, status)
    for (const blocked of channelCreationTargets()) {
      await assert.rejects(restarted.run(intent([blocked], { operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Unresolved creation must block every claimed target")), WriteCoordinationQuarantinedError)
    }
    assert.equal((await claimFiles(target.directory)).length, 2)
  }
})

test("channel creation missing-receipt cleanup remains compatible without inventing a terminal guard", async context => {
  const target = await fixture(context)
  const failure = new Error("before receipt reservation")
  await assert.rejects(target.coordinator.run(intent(channelCreationTargets(), { kind: "channel-creation" }), async () => { throw failure }), error => error === failure)
  assert.deepEqual(await claimFiles(target.directory), [])
  assert.equal(await target.coordinator.run(intent(channelCreationTargets(false), { kind: "channel-creation", operationKey: OTHER_OPERATION_KEY }), async () => "record-free verified no-op"), "record-free verified no-op")
  assert.deepEqual(await claimFiles(target.directory), [])
})

function webhookAvatarTargets(kind: "webhook-creation" | "webhook-change", move = false): WriteCoordinationTarget[] {
  return [writeGuildCollectionTarget("webhooks", GUILD_ID), writeResourceTarget("channel", CHANNEL_ID),
    ...(kind === "webhook-change" ? [writeResourceTarget("webhook", MESSAGE_ID)] : []),
    ...(move ? [writeResourceTarget("channel", OTHER_CHANNEL_ID)] : [])]
}

function webhookAvatarReceipt(kind: "webhook-creation" | "webhook-change", status: OperationReceipt["status"] = "completed"): StandardOperationReceipt {
  return { ...receipt(status, { kind }), resourceId: status === "completed" || status === "uncertain" ? MESSAGE_ID : null }
}

test("webhook coordination refuses foreign or malformed standard receipts without retiring claims", async context => {
  for (const kind of ["webhook-creation", "webhook-change"] as const) {
    for (const mutate of [
      (value: any) => { value.kind = "channel-creation" }, (value: any) => { value.guildId = OTHER_CHANNEL_ID },
      (value: any) => { value.operationKeyHash = operationKeyHash(OTHER_OPERATION_KEY) }, (value: any) => { value.planDigest = OTHER_PLAN_DIGEST },
      (value: any) => { value.resourceId = "0300" }, (value: any) => { value.schemaVersion = 2 },
      (value: any) => { value.status = "completed-with-drift" }, (value: any) => { value.timestamp = "2026-02-30T00:00:00.000Z" },
      (value: any) => { value.extra = "private-marker" }, (value: any) => { Object.defineProperty(value, "guildId", { enumerable: false }) }, (value: any) => { value.error = "private error" },
      (value: any) => { value.verification = null }, (value: any) => { value.status = "pending" },
      ...(kind === "webhook-change" ? [(value: any) => { value.resourceId = OTHER_CHANNEL_ID }] : []),
    ]) {
      const target = await fixture(context)
      const value = webhookAvatarReceipt(kind)
      mutate(value)
      const coordinator = new FileWriteCoordinator(target.directory, Object.assign(target.operationStore, { async get() { return value } }))
      await assert.rejects(coordinator.run(intent(webhookAvatarTargets(kind), { kind }), async () => "must not settle"), WriteCoordinationQuarantinedError)
      assert.equal((await claimFiles(target.directory)).length, webhookAvatarTargets(kind).length)
    }
  }
})

test("webhook coordination validates exact collection and resource topology", async context => {
  for (const kind of ["webhook-creation", "webhook-change"] as const) {
    const correct = webhookAvatarTargets(kind)
    for (const targets of [[], [correct[0]!], correct.slice(1), [...correct, correct[0]!],
      correct.map(target => target.kind === "guild-collection" ? writeGuildCollectionTarget("roles", GUILD_ID) : target),
      correct.map(target => target.kind === "channel" ? writeResourceTarget("channel", "0200") : target),
      [...correct, writeResourceTarget("member", MESSAGE_ID)]]) {
      const target = await fixture(context)
      await assert.rejects(target.coordinator.run(intent(targets, { kind }), async () => assert.fail("Invalid webhook topology must not run")), WriteCoordinationStateError)
      assert.deepEqual(await claimFiles(target.directory), [])
    }
  }
})

test("webhook terminal match drift and record-failure cleanup retains the standard boundary", async context => {
  for (const kind of ["webhook-creation", "webhook-change"] as const) {
    for (const verification of ["match", "drift"] as const) {
      const target = await fixture(context)
      const disk = new FileOperationStore(join(target.root, "operations"))
      const coordinator = new FileWriteCoordinator(target.directory, disk)
      const error = new Error("terminal activity failed after completed receipt")
      await assert.rejects(coordinator.run(intent(webhookAvatarTargets(kind, kind === "webhook-change"), { kind }), async () => {
        await disk.reserve(webhookAvatarReceipt(kind, "pending"))
        await disk.finish({ ...webhookAvatarReceipt(kind), verification })
        throw error
      }), caught => caught === error)
      assert.deepEqual(await claimFiles(target.directory), [])
      assert.equal((await disk.get(kind, operationKeyHash(OPERATION_KEY)))?.verification, verification)
    }
  }
})

test("strict standard coordination receipts reject non-enumerable fields across supported kinds", async context => {
  for (const kind of ["attachment-message", "channel-creation", "webhook-creation", "webhook-change"] as const) {
    const target = await fixture(context)
    const value = kind === "attachment-message" ? coordinatedAttachmentReceipt() : kind === "channel-creation" ? coordinatedChannelCreationReceipt() : webhookAvatarReceipt(kind)
    Object.defineProperty(value, "guildId", { enumerable: false })
    const targets = kind === "attachment-message" ? [writeResourceTarget("channel", CHANNEL_ID)] : kind === "channel-creation" ? channelCreationTargets() : webhookAvatarTargets(kind)
    const coordinator = new FileWriteCoordinator(target.directory, Object.assign(target.operationStore, { async get() { return value } }))
    await assert.rejects(coordinator.run(intent(targets, { kind }), async () => "must not retire"), WriteCoordinationQuarantinedError)
    assert.equal((await claimFiles(target.directory)).length, targets.length)
  }
})

test("webhook receipt adapters cannot execute property callbacks during settlement", async context => {
  for (const kind of ["webhook-creation", "webhook-change"] as const) {
    for (const mode of ["getter", "proxy"]) {
      const target = await fixture(context)
      let callbacks = 0
      const receiptValue = webhookAvatarReceipt(kind)
      let value = receiptValue
      if (mode === "getter") Object.defineProperty(value, "resourceId", { enumerable: true, get() { callbacks++; throw new Error("private-receipt-callback") } })
      else value = new Proxy(receiptValue, { get(value, key) { if (key === "then") return undefined; callbacks++; return Reflect.get(value, key) }, getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys(value) { callbacks++; return Reflect.ownKeys(value) } })
      const coordinator = new FileWriteCoordinator(target.directory, Object.assign(target.operationStore, { async get() { return value } }))
      await assert.rejects(coordinator.run(intent(webhookAvatarTargets(kind), { kind }), async () => "must not settle"), WriteCoordinationQuarantinedError)
      assert.equal(callbacks, 0)
    }
  }
})

test("pending or uncertain webhook disk receipts retain every intersecting claim across restart", async context => {
  for (const kind of ["webhook-creation", "webhook-change"] as const) {
    for (const status of ["pending", "uncertain"] as const) {
      const target = await fixture(context)
      const disk = new FileOperationStore(join(target.root, "operations"))
      const targets = webhookAvatarTargets(kind)
      const coordinator = new FileWriteCoordinator(target.directory, disk, { ownerPid: DEAD_PID, processAlive: () => false })
      await assert.rejects(coordinator.run(intent(targets, { kind }), async () => {
        await disk.reserve(webhookAvatarReceipt(kind, "pending"))
        if (status === "uncertain") await disk.finish(webhookAvatarReceipt(kind, status))
        return "interrupted"
      }), WriteCoordinationQuarantinedError)
      const restarted = new FileWriteCoordinator(target.directory, new FileOperationStore(join(target.root, "operations")), { processAlive: () => false })
      assert.equal((await restarted.list()).claims[0]?.receiptState, status)
      for (const blocked of targets) await assert.rejects(restarted.run(intent([blocked], { kind: "webhook-deletion", operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Unresolved webhook state must block overlapping administration")), WriteCoordinationQuarantinedError)
      assert.equal((await claimFiles(target.directory)).length, targets.length)
    }
  }
})

test("Stage coordination requires an exact channel and optional scheduled-event collection", async context => {
  const channel = writeResourceTarget("channel", CHANNEL_ID)
  const events = writeGuildCollectionTarget("scheduled-events", GUILD_ID)
  for (const targets of [[], [events], [writeResourceTarget("member", MESSAGE_ID)], [channel, channel], [channel, writeGuildCollectionTarget("channels", GUILD_ID)], [channel, events, writeResourceTarget("channel", OTHER_CHANNEL_ID)], [writeResourceTarget("channel", "0200")]]) {
    const target = await fixture(context)
    await assert.rejects(target.coordinator.run(intent(targets, { kind: "stage-instance-change" }), async () => assert.fail("Malformed Stage scope must refuse before operation")), WriteCoordinationStateError)
  }
})

test("associated Stage coordination rejects unreadable terminal receipts and preserves both claims", async context => {
  let callbacks = 0
  for (const change of [
    (value: StandardOperationReceipt) => ({ ...value, guildId: OTHER_CHANNEL_ID }),
    (value: StandardOperationReceipt) => ({ ...value, kind: "scheduled-event-change" }),
    (value: StandardOperationReceipt) => ({ ...value, resourceId: null }),
    (value: StandardOperationReceipt) => ({ ...value, extra: "private-event-marker" }),
    (value: StandardOperationReceipt) => Object.defineProperty({ ...value }, "status", { enumerable: true, get() { callbacks++; throw new Error("private-stage-marker") } }),
    (value: StandardOperationReceipt) => new Proxy(value, { get(_target, key) { if (key === "then") return undefined; callbacks++; throw new Error("private-stage-marker") }, ownKeys() { callbacks++; throw new Error("private-stage-marker") } }),
  ]) {
    const target = await fixture(context)
    const disk = new FileOperationStore(join(target.root, "operations"))
    const store: OperationStore = { reserve: value => disk.reserve(value), finish: value => disk.finish(value), async get(kind, key) {
      const value = await disk.get(kind, key)
      return value ? change(value as StandardOperationReceipt) as OperationReceipt : undefined
    } }
    const coordinator = new FileWriteCoordinator(target.directory, store, { ownerPid: DEAD_PID, processAlive: () => false })
    const selected = [writeResourceTarget("channel", CHANNEL_ID), writeGuildCollectionTarget("scheduled-events", GUILD_ID)]
    await assert.rejects(coordinator.run(intent(selected, { kind: "stage-instance-change" }), async () => {
      await disk.reserve(receipt("pending", { kind: "stage-instance-change" }))
      await disk.finish(receipt("completed", { kind: "stage-instance-change" }))
      return "done"
    }), WriteCoordinationQuarantinedError)
    assert.equal((await claimFiles(target.directory)).length, 2)
    const restarted = new FileWriteCoordinator(target.directory, store, { processAlive: () => false })
    for (const scope of selected) await assert.rejects(restarted.run(intent([scope], { operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Unreadable Stage receipt must retain every intersecting claim")), WriteCoordinationQuarantinedError)
  }
  assert.equal(callbacks, 0)
})

test("associated Stage settlement requires match while legacy drift keeps its standard boundary", async context => {
  for (const associated of [false, true]) {
    const target = await fixture(context)
    const disk = new FileOperationStore(join(target.root, "operations"))
    const coordinator = new FileWriteCoordinator(target.directory, disk)
    const selected = [writeResourceTarget("channel", CHANNEL_ID), ...(associated ? [writeGuildCollectionTarget("scheduled-events", GUILD_ID)] : [])]
    const operation = () => coordinator.run(intent(selected, { kind: "stage-instance-change" }), async () => {
      await disk.reserve(receipt("pending", { kind: "stage-instance-change" }))
      await disk.finish({ ...receipt("completed", { kind: "stage-instance-change" }), verification: "drift" })
      return "legacy drift"
    })
    if (associated) {
      await assert.rejects(operation(), WriteCoordinationQuarantinedError)
      assert.equal((await claimFiles(target.directory)).length, 2)
    } else {
      assert.equal(await operation(), "legacy drift")
      assert.deepEqual(await claimFiles(target.directory), [])
    }
  }
})

test("Stage participant coordination requires exact member channel and members collection topology", async context => {
  const member = writeResourceTarget("member", MESSAGE_ID)
  const channel = writeResourceTarget("channel", CHANNEL_ID)
  const guild = writeGuildCollectionTarget("members", GUILD_ID)
  for (const selected of [[member, channel], [member, channel, channel], [member, guild, guild], [member, channel, writeGuildCollectionTarget("roles", GUILD_ID)], [member, channel, guild, writeResourceTarget("channel", OTHER_CHANNEL_ID)], [member, writeResourceTarget("channel", "0200"), guild]]) {
    const target = await fixture(context)
    await assert.rejects(target.coordinator.run(intent(selected, { kind: "stage-participant-change" }), async () => assert.fail("Invalid Stage participant topology must refuse before operation")), WriteCoordinationStateError)
  }
})

test("Stage participant receipt uncertainty and malformed completion retain every intersecting claim", async context => {
  let callbacks = 0
  for (const change of [
    (value: StandardOperationReceipt) => ({ ...value, resourceId: OTHER_CHANNEL_ID }),
    (value: StandardOperationReceipt) => ({ ...value, guildId: OTHER_CHANNEL_ID }),
    (value: StandardOperationReceipt) => ({ ...value, verification: "drift" }),
    (value: StandardOperationReceipt) => ({ ...value, schemaVersion: 2 }),
    (value: StandardOperationReceipt) => ({ ...value, extra: "private-stage-session" }),
    (value: StandardOperationReceipt) => Object.defineProperty({ ...value }, "status", { enumerable: true, get() { callbacks++; return "completed" } }),
    (value: StandardOperationReceipt) => new Proxy(value, { get(_target, key) { if (key === "then") return undefined; callbacks++; return undefined }, ownKeys() { callbacks++; return [] } }),
  ]) {
    const target = await fixture(context)
    const disk = new FileOperationStore(join(target.root, "operations"))
    const store: OperationStore = { reserve: value => disk.reserve(value), finish: value => disk.finish(value), async get(kind, key) { const value = await disk.get(kind, key); return value ? change(value as StandardOperationReceipt) as OperationReceipt : undefined } }
    const coordinator = new FileWriteCoordinator(target.directory, store, { ownerPid: DEAD_PID, processAlive: () => false })
    const selected = [writeResourceTarget("member", MESSAGE_ID), writeResourceTarget("channel", CHANNEL_ID), writeGuildCollectionTarget("members", GUILD_ID)]
    await assert.rejects(coordinator.run(intent(selected, { kind: "stage-participant-change" }), async () => {
      await disk.reserve(receipt("pending", { kind: "stage-participant-change" }))
      await disk.finish({ ...receipt("completed", { kind: "stage-participant-change" }), resourceId: MESSAGE_ID })
      return "done"
    }), WriteCoordinationQuarantinedError)
    assert.equal((await claimFiles(target.directory)).length, selected.length)
    const restarted = new FileWriteCoordinator(target.directory, store, { processAlive: () => false })
    for (const scope of selected) await assert.rejects(restarted.run(intent([scope], { operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Malformed Stage participant receipt must retain every intersecting claim")), WriteCoordinationQuarantinedError)
  }
  assert.equal(callbacks, 0)
})

test("self Stage coordination requires exact shared voice targets and a matching bot receipt", async context => {
  const selected = [writeResourceTarget("member", MESSAGE_ID), writeResourceTarget("channel", CHANNEL_ID), writeGuildCollectionTarget("members", GUILD_ID)]
  const target = await fixture(context)
  assert.equal(await target.coordinator.run(intent(selected, { kind: "stage-self-change" }), async () => {
    await target.operationStore.reserve(receipt("pending", { kind: "stage-self-change" }))
    await target.operationStore.finish({ ...receipt("completed", { kind: "stage-self-change" }), resourceId: MESSAGE_ID })
    return "done"
  }), "done")
  assert.deepEqual(await claimFiles(target.directory), [])
  for (const targets of [selected.slice(0, 2), [...selected, selected[0]!], [selected[0]!, selected[1]!, writeGuildCollectionTarget("roles", GUILD_ID)], [writeResourceTarget("member", "0300"), ...selected.slice(1)]]) {
    await assert.rejects(target.coordinator.run(intent(targets, { kind: "stage-self-change", operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Invalid self Stage topology must refuse before operation")), WriteCoordinationStateError)
  }
  const bad = await fixture(context)
  await assert.rejects(bad.coordinator.run(intent(selected, { kind: "stage-self-change" }), async () => {
    await bad.operationStore.reserve(receipt("pending", { kind: "stage-self-change" }))
    await bad.operationStore.finish(receipt("completed", { kind: "stage-self-change" }))
  }), WriteCoordinationQuarantinedError)
  assert.equal((await claimFiles(bad.directory)).length, selected.length)
})

test("combined channel move sync coordination validates distinct category union and strict receipt outcomes", async context => {
  const selected = [writeGuildCollectionTarget("channels", GUILD_ID), writeResourceTarget("channel", CHANNEL_ID), writeResourceTarget("channel", OTHER_CHANNEL_ID)]
  const target = await fixture(context)
  assert.equal(await target.coordinator.run(intent(selected, { kind: "channel-move-sync" }), async () => {
    await target.operationStore.reserve(receipt("pending", { kind: "channel-move-sync" }))
    await target.operationStore.finish(receipt("completed", { kind: "channel-move-sync" }))
    return "done"
  }), "done")
  for (const targets of [selected.slice(1), [...selected, selected[1]!], [...selected, writeResourceTarget("member", MESSAGE_ID)], [writeGuildCollectionTarget("roles", GUILD_ID), ...selected.slice(1)], [selected[0]!, writeResourceTarget("channel", "0200"), selected[2]!]]) await assert.rejects(target.coordinator.run(intent(targets, { kind: "channel-move-sync", operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Invalid move sync claim topology must refuse")), WriteCoordinationStateError)
  const bad = await fixture(context)
  await assert.rejects(bad.coordinator.run(intent(selected, { kind: "channel-move-sync" }), async () => {
    await bad.operationStore.reserve(receipt("pending", { kind: "channel-move-sync" }))
    await bad.operationStore.finish({ ...receipt("completed", { kind: "channel-move-sync" }), resourceId: MESSAGE_ID })
  }), WriteCoordinationQuarantinedError)
  assert.equal((await claimFiles(bad.directory)).length, selected.length)
})


test("channel type conversion coordination retains claims for a foreign completion", async context => {
  const selected = [writeGuildCollectionTarget("channels", GUILD_ID), writeResourceTarget("channel", CHANNEL_ID)]
  const target = await fixture(context)
  assert.equal(await target.coordinator.run(intent(selected, { kind: "channel-type-conversion" }), async () => {
    await target.operationStore.reserve(receipt("pending", { kind: "channel-type-conversion" }))
    await target.operationStore.finish(receipt("completed", { kind: "channel-type-conversion" }))
    return "done"
  }), "done")
  for (const targets of [selected.slice(1), [...selected, selected[1]!], [...selected, writeResourceTarget("member", MESSAGE_ID)], [writeGuildCollectionTarget("roles", GUILD_ID), selected[1]!], [selected[0]!, writeResourceTarget("channel", "0200")]]) await assert.rejects(target.coordinator.run(intent(targets, { kind: "channel-type-conversion", operationKey: OTHER_OPERATION_KEY }), async () => assert.fail("Invalid conversion targets must refuse before operation")), WriteCoordinationStateError)
  const bad = await fixture(context)
  await assert.rejects(bad.coordinator.run(intent(selected, { kind: "channel-type-conversion" }), async () => {
    await bad.operationStore.reserve(receipt("pending", { kind: "channel-type-conversion" }))
    await bad.operationStore.finish({ ...receipt("completed", { kind: "channel-type-conversion" }), resourceId: MESSAGE_ID })
  }), WriteCoordinationQuarantinedError)
  assert.equal((await claimFiles(bad.directory)).length, selected.length)
})


test("invite recipient coordination supports exact full role scope and rejects foreign topology", async context => {
  const roles = Array.from({ length: 250 }, (_, index) => writeResourceTarget("role", String(400000000000000001n + BigInt(index))))
  const selected = [writeResourceTarget("channel", CHANNEL_ID), writeGuildCollectionTarget("invites", GUILD_ID)]
  const valid = await fixture(context)
  assert.equal(await valid.coordinator.run(intent([...selected, ...roles], { kind: "invite-target-change" as OperationKind }), async () => "ok"), "ok")
  assert.deepEqual(await claimFiles(valid.directory), [])
  for (const targets of [[selected[0]!], [...selected, selected[0]!], [...selected, writeResourceTarget("member", MESSAGE_ID)], [...selected, ...roles, writeResourceTarget("role", "900000000000000001")], [selected[0]!, writeGuildCollectionTarget("roles", GUILD_ID)]]) {
    const invalid = await fixture(context)
    await assert.rejects(invalid.coordinator.run(intent(targets, { kind: "invite-target-change" as OperationKind }), async () => assert.fail("Invalid invite recipient topology must not run")), WriteCoordinationStateError)
    assert.deepEqual(await claimFiles(invalid.directory), [])
  }
  const creation = await fixture(context)
  assert.equal(await creation.coordinator.run(intent([...selected, ...roles, writeGuildCollectionTarget("scheduled-events", GUILD_ID)], { kind: "invite-creation" }), async () => "ok"), "ok")
})

test("pending invite recipient changes quarantine intersecting role and invite writers after restart", async context => {
  const f = await fixture(context), disk = new FileOperationStore(join(f.root, "operations"))
  const targets = [writeResourceTarget("channel", CHANNEL_ID), writeGuildCollectionTarget("invites", GUILD_ID), writeResourceTarget("role", MESSAGE_ID)]
  const coordinator = new FileWriteCoordinator(f.directory, disk, { ownerPid: DEAD_PID, processAlive: () => false })
  await assert.rejects(coordinator.run(intent(targets, { kind: "invite-target-change" as OperationKind }), async () => {
    await disk.reserve(receipt("pending", { kind: "invite-target-change" as StandardGuildOperationKind }))
    throw new Error("synthetic interrupted invite recipient change")
  }))
  assert.equal((await claimFiles(f.directory)).length, targets.length)
  const restarted = new FileWriteCoordinator(f.directory, disk, { processAlive: () => false })
  for (const intentValue of [intent([writeResourceTarget("role", MESSAGE_ID)], { kind: "role-configuration", operationKey: OTHER_OPERATION_KEY }), intent(targets.slice(0, 2), { kind: "invite-creation", operationKey: OTHER_OPERATION_KEY })]) await assert.rejects(restarted.run(intentValue, async () => assert.fail("Pending invite change must quarantine intersections")), WriteCoordinationQuarantinedError)
  assert.equal((await claimFiles(f.directory)).length, targets.length)
})


const LARGE_COORDINATED_MEMBER_BATCH = 100

test("coordination holds a hundred exact member claims and rejects an oversized role batch", async context => {
  const { coordinator, directory } = await fixture(context)
  const memberCollection = writeGuildCollectionTarget("members", GUILD_ID)
  const roleTarget = writeResourceTarget("role", MESSAGE_ID)
  const memberTargets = Array.from({ length: LARGE_COORDINATED_MEMBER_BATCH }, (_, index) => writeResourceTarget("member", (500_000_000_000_000_001n + BigInt(index)).toString()))
  const published = await coordinator.run({ kind: "bulk-member-role-change", operationKeyHash: operationKeyHash(OPERATION_KEY), planDigest: PLAN_DIGEST, targets: [memberCollection, roleTarget, ...memberTargets] }, async () => (await claimFiles(directory)).length)
  assert.equal(published, memberTargets.length + 2)
  assert.deepEqual(await claimFiles(directory), [])
  let reached = false
  await assert.rejects(coordinator.run({ kind: "bulk-member-role-change", operationKeyHash: operationKeyHash(OTHER_OPERATION_KEY), planDigest: PLAN_DIGEST, targets: [memberCollection, roleTarget, ...memberTargets, writeResourceTarget("member", "500000000000000999")] }, async () => { reached = true }), /requires/)
  assert.equal(reached, false)
  assert.deepEqual(await claimFiles(directory), [])
})
