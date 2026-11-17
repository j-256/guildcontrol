import assert from "node:assert/strict"
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import type { OperationReceipt, OperationStore } from "../src/operation-store.js"
import type { ActivityEntry, ActivityStore } from "../src/activity-log.js"

const APP = "100000000000000001"
const BOT = "200000000000000001"
const GUILD = "300000000000000001"
const CHANNEL = "400000000000000001"
const HOOK = "500000000000000001"
const NEW_HOOK = "500000000000000002"
const ROLE = "600000000000000001"
const OWNER = "700000000000000001"
const NOW = "2026-11-17T00:00:00.000Z"
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1kAAAAASUVORK5CYII=", "base64")

async function backend() {
  const module = await import("../src/webhook-avatar-service.js").catch(() => null)
  assert.ok(module?.WebhookAvatarService, "selected avatar backend must exist")
  return module
}
function avatarState(id = HOOK, hash: string | null = "opaque-old-hash") {
  return { webhook: { id, applicationId: null as string | null, channelId: CHANNEL, creatorUserId: BOT, guildId: GUILD, name: "Private relay", sourceChannelId: null, sourceGuildId: null, type: 1 }, avatarHash: hash, creatorObserved: true, guildObserved: true, unknownFieldCount: 0 }
}
function createRequest(avatar: unknown = { action: "clear" }) {
  return { channelId: CHANNEL, name: "Private relay", operationKey: "avatar-create-operation-001", auditReason: "Private audit reason", avatar }
}
function changeRequest(avatar: unknown = { action: "clear" }) {
  return { channelId: CHANNEL, webhookId: HOOK, operationKey: "avatar-change-operation-001", auditReason: "Private audit reason", avatar }
}
async function fixture() {
  const module = await backend()
  const directory = await realpath(await mkdtemp(join(tmpdir(), "webhook-avatar-backend-")))
  const filePath = join(directory, "avatar.png")
  await writeFile(filePath, PNG, { mode: 0o600 })
  const events: string[] = []
  const activities: ActivityEntry[] = []
  const receipts = new Map<string, OperationReceipt>()
  const storedTokens: string[] = []
  const permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.MANAGE_WEBHOOKS
  const state = {
    guild: { id: GUILD, name: "Private guild", owner_id: OWNER },
    member: { user: { id: BOT, bot: true, username: "private-bot" }, roles: [ROLE], communication_disabled_until: null as string | null },
    channel: { id: CHANNEL, guild_id: GUILD, type: 0, name: "Private channel", parent_id: null, permission_overwrites: [] as import("../src/types.js").DiscordPermissionOverwrite[] },
    roles: [{ id: GUILD, name: "@everyone", permissions: permissions.toString(), position: 0, managed: false }, { id: ROLE, name: "Private role", permissions: "0", position: 1, managed: false }],
    inventory: [avatarState()] as unknown[],
    mutationError: undefined as unknown,
    response: avatarState(NEW_HOOK, null) as unknown,
    pendingEffect: undefined as (() => void | Promise<void>) | undefined,
    finishFailure: false,
    terminalActivityFailure: false,
    custodyFailure: false,
  }
  const operationStore: OperationStore = {
    async get(kind, key) { events.push("receipt:get"); return receipts.get(`${kind}:${key}`) },
    async reserve(receipt) { events.push("receipt:reserve"); const key = `${receipt.kind}:${receipt.operationKeyHash}`; const existing = receipts.get(key); if (existing) return { created: false, receipt: existing }; receipts.set(key, receipt); return { created: true, receipt } },
    async finish(receipt) { events.push(`receipt:${receipt.status}`); if (state.finishFailure) throw new Error("private-finish-error"); receipts.set(`${receipt.kind}:${receipt.operationKeyHash}`, receipt) },
  }
  const activityStore: ActivityStore = {
    async append(entry) { events.push(`activity:${entry.status}`); if (entry.status !== "pending" && state.terminalActivityFailure) throw new Error("private-activity-error"); activities.push(entry); if (entry.status === "pending") await state.pendingEffect?.() },
    async list() { return { entries: activities, file: "/memory/activity.jsonl", skippedLines: 0 } },
  }
  const policy = {
    assertChannelWebhookIdCreatable: (_id: string) => {}, assertChannelWebhookIdChangeable: (_id: string) => {},
    assertChannelWebhookAvatarCreatable: (_id: string) => {}, assertChannelWebhookAvatarChangeable: (_id: string) => {},
    assertChannelWebhookCreatable: (_channel: unknown) => GUILD, assertChannelWebhookChangeable: (_channel: unknown) => GUILD,
  }
  const client = {
    async getCurrentApplication() { events.push("read:app"); return { id: APP, name: "Private app", description: "Private description", bot: { id: BOT, bot: true, username: "private-bot" } } },
    async getCurrentUser() { events.push("read:user"); return { id: BOT, bot: true, username: "private-bot" } },
    async getChannel() { events.push("read:channel"); return state.channel }, async getGuild() { events.push("read:guild"); return state.guild },
    async getGuildMember() { events.push("read:member"); return state.member }, async getGuildRoles() { events.push("read:roles"); return state.roles },
    async listChannelWebhookAvatarStates() { events.push("read:inventory"); return state.inventory as never },
    async getWebhookAvatarState(id: string) { events.push("read:exact"); return state.inventory.find((row: any) => row.webhook.id === id) as never },
    async createWebhookWithAvatar(_channelId: string, _input: unknown, sink: (identity: { webhookId: string; channelId: string; guildId: string; type: 1 }, token: string) => Promise<void>) {
      events.push("write:create"); if (state.mutationError) throw state.mutationError
      await sink({ webhookId: NEW_HOOK, channelId: CHANNEL, guildId: GUILD, type: 1 }, "private-token-canary")
      state.inventory.push(state.response)
      return state.response as never
    },
    async modifyWebhookAvatar(id: string, input: any) {
      events.push("write:modify"); if (state.mutationError) throw state.mutationError
      const current = state.inventory.find((row: any) => row.webhook.id === id) as ReturnType<typeof avatarState>
      const changed = { ...current, avatarHash: input.avatar.kind === "clear" ? null : "opaque-new-hash" }
      state.inventory = state.inventory.map((row: any) => row.webhook.id === id ? changed : row)
      return changed as never
    },
  }
  function service(overrides: Partial<import("../src/webhook-avatar-service.js").WebhookAvatarServiceOptions> = {}) {
    return new module.WebhookAvatarService({ client, policy, activityStore, operationStore, credentialStore: { async write(_id, token) { storedTokens.push(token); if (state.custodyFailure) throw new Error("private-custody-error") } }, fileRoots: [directory], expectedApplicationId: APP, expectedBotId: BOT, planKey: new Uint8Array(32).fill(8), clock: () => new Date(NOW), randomId: () => "avatar-activity", ...overrides })
  }
  return { module, directory, filePath, events, activities, receipts, storedTokens, state, client, policy, operationStore, activityStore, service, async cleanup() { await rm(directory, { recursive: true, force: true }) } }
}

test("selected avatar normalizers capture exact closed intent and refuse legacy-field mixtures", async () => {
  const module = await backend()
  const normalized = module.normalizeWebhookAvatarCreationRequest(createRequest() as never)
  assert.equal(normalized.mode, "avatar")
  assert.deepEqual(normalized.requestedFields, ["avatar"])
  assert.deepEqual({ ...normalized.avatar }, { action: "clear" })
  assert.throws(() => module.normalizeWebhookAvatarCreationRequest({ ...createRequest(), avatar: undefined } as never))
  assert.throws(() => module.normalizeWebhookAvatarChangeRequest({ ...changeRequest(), name: "hidden-name" } as never))
  assert.throws(() => module.normalizeWebhookAvatarChangeRequest({ ...changeRequest(), destinationChannelId: CHANNEL } as never))
  let callbacks = 0
  const request = Object.defineProperty(createRequest(), "name", { enumerable: true, get() { callbacks++; return "hidden" } })
  assert.throws(() => module.normalizeWebhookAvatarCreationRequest(request as never))
  assert.equal(callbacks, 0)
})

test("avatar clear creation retains nullable app ownership and private custody without a file root", async () => {
  const f = await fixture()
  try {
    const service = f.service({ fileRoots: [] })
    const req = createRequest()
    const plan = await service.planCreation(APP, BOT, req as never)
    assert.equal(plan.mode, "avatar")
    assert.equal(plan.action, "create")
    assert.deepEqual({ ...plan.desired }, { isSet: false })
    const result = await service.executeCreation(APP, BOT, req as never, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.webhookId, NEW_HOOK)
    assert.equal(result.credentialStored, true)
    assert.deepEqual(result.avatar, { observed: true, isSet: false, verification: "metadata-only" })
    assert.equal(f.storedTokens.length, 1)
    assert.equal(f.events.filter(value => value === "write:create").length, 1)
    assert.equal(f.events.filter(value => value === "read:exact").length, 1)
    assert.doesNotMatch(JSON.stringify({ plan, result, activities: f.activities, receipts: [...f.receipts.values()] }), /private-token-canary|opaque-old-hash|canonicalPath|contentDigest|avatar\.png/)
  } finally { await f.cleanup() }
})

test("observed clear is an authority-checked no-op with no file or durable writes", async () => {
  const f = await fixture()
  try {
    f.state.inventory = [avatarState(HOOK, null)]
    const service = f.service({ fileRoots: [] })
    const req = changeRequest()
    const plan = await service.planChange(APP, BOT, req as never)
    assert.equal(plan.action, "none")
    assert.equal(plan.writeRequired, false)
    const result = await service.executeChange(APP, BOT, req as never, plan.digest)
    assert.equal(result.status, "already-current")
    assert.equal(result.responseMatched, false)
    assert.equal(result.readbackMatched, true)
    assert.equal(result.inventoryMatched, true)
    assert.equal(result.activityId, null)
    assert.equal(f.events.some(value => value.startsWith("write:")), false)
    assert.equal(f.receipts.size, 0)
    assert.equal(f.activities.length, 0)
  } finally { await f.cleanup() }
})

function executionResult(error: unknown): Record<string, unknown> {
  assert.ok(error && typeof error === "object" && "result" in error)
  return (error as { result: Record<string, unknown> }).result
}

test("creation response identity must agree with the exact private custody sink identity", async () => {
  const f = await fixture()
  try {
    f.state.response = avatarState("500000000000000003", null)
    const service = f.service()
    const req = createRequest()
    const plan = await service.planCreation(APP, BOT, req as never)
    await assert.rejects(service.executeCreation(APP, BOT, req as never, plan.digest), error => {
      const result = executionResult(error)
      assert.equal(result.status, "uncertain")
      assert.equal(result.webhookId, NEW_HOOK)
      assert.equal(result.credentialStored, true)
      return true
    })
    assert.equal(f.events.includes("read:exact"), false)
    assert.equal(f.events.filter(value => value === "write:create").length, 1)
  } finally { await f.cleanup() }
})

test("transport custody assertion cannot replace the backend's actual sink proof", async () => {
  const f = await fixture()
  try {
    const { WebhookAvatarTransportEvidenceError } = await import("../src/webhook-avatar.js")
    f.client.createWebhookWithAvatar = async () => { throw new WebhookAvatarTransportEvidenceError({ reasonCode: "response-evidence", webhookId: NEW_HOOK, credentialStored: true }) }
    const service = f.service()
    const req = createRequest()
    const plan = await service.planCreation(APP, BOT, req as never)
    await assert.rejects(service.executeCreation(APP, BOT, req as never, plan.digest), error => {
      const result = executionResult(error)
      assert.equal(result.status, "uncertain")
      assert.equal(result.webhookId, NEW_HOOK)
      assert.equal(result.credentialStored, false)
      assert.equal(result.credentialCustody, "unconfirmed")
      return true
    })
    assert.equal(f.storedTokens.length, 0)
  } finally { await f.cleanup() }
})

test("static image set is fresh reviewed and metadata-only even when a valid returned hash is unchanged", async () => {
  const f = await fixture()
  try {
    const request = createRequest({ action: "set", filePath: f.filePath })
    f.state.response = avatarState(NEW_HOOK, "opaque-old-hash")
    const service = f.service()
    const plan = await service.planCreation(APP, BOT, request as never)
    assert.equal(plan.file?.format, "png")
    assert.equal(plan.file?.animated, false)
    assert.equal(plan.file?.verification, "metadata-only")
    assert.equal(plan.file?.width, 1)
    const result = await service.executeCreation(APP, BOT, request as never, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.avatar.isSet, true)
    assert.doesNotMatch(JSON.stringify({ plan, result }), /opaque-old-hash|avatar\.png|canonicalPath|contentDigest|inode|data:image/)
    assert.doesNotMatch(JSON.stringify({ activities: f.activities, receipts: [...f.receipts.values()] }), /Private relay|Private audit reason|opaque-|avatar\.png|data:image|private-token/)
    assert.equal(f.activities.every(entry => "avatarAction" in entry && entry.avatarAction === "set"), true)
  } finally { await f.cleanup() }
})

test("set on an already-set avatar still updates once while preserving every modeled target field", async () => {
  const f = await fixture()
  try {
    const service = f.service()
    const req = changeRequest({ action: "set", filePath: f.filePath })
    const plan = await service.planChange(APP, BOT, req as never)
    assert.equal(plan.action, "update")
    assert.equal(plan.writeRequired, true)
    assert.equal(plan.current?.isSet, true)
    assert.equal(plan.desired.isSet, true)
    const result = await service.executeChange(APP, BOT, req as never, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.credentialStored, null)
    assert.equal(f.events.filter(value => value === "write:modify").length, 1)
    assert.equal(f.storedTokens.length, 0)
  } finally { await f.cleanup() }
})

test("configured and passed identities cannot diverge or fall back to provider identity", async () => {
  const f = await fixture()
  try {
    for (const [app, bot] of [[OWNER, BOT], [APP, OWNER], ["0100", BOT]]) {
      await assert.rejects(f.service().planCreation(app!, bot!, createRequest() as never))
      assert.equal(f.events.length, 0)
    }
    await assert.rejects(f.service({ expectedApplicationId: undefined } as never).planCreation(APP, BOT, createRequest() as never))
    assert.equal(f.events.length, 0)
  } finally { await f.cleanup() }
})

test("fresh complete authority refusal wins before the missing set file is inspected", async () => {
  const changes: Array<(state: Awaited<ReturnType<typeof fixture>>["state"]) => void> = [
    state => { state.roles[0]!.permissions = "0" },
    state => { state.roles[0]!.permissions = (1n << 100n).toString() },
    state => { state.member.roles = [OWNER] },
    state => { (state.member as any).pending = true },
    state => { state.member.communication_disabled_until = "2099-01-01T00:00:00.000Z" },
    state => { state.member.communication_disabled_until = "2026-02-31T00:00:00Z" },
    state => { delete (state.member as any).communication_disabled_until },
    state => { state.member.user.bot = false },
    state => { (state.member.user as any).system = "false" },
    state => { delete (state.channel as any).permission_overwrites },
    state => { state.channel.permission_overwrites = [{ id: OWNER, type: 0, allow: "0", deny: "1024" }] },
    state => { state.channel.permission_overwrites = [{ id: GUILD, type: 0, allow: "1024", deny: "1024" }] },
  ]
  for (const change of changes) {
    const f = await fixture()
    try {
      change(f.state)
      await assert.rejects(f.service().planCreation(APP, BOT, createRequest({ action: "set", filePath: join(f.directory, "missing.png") }) as never), error => {
        assert.equal((error as { reasonCode: string }).reasonCode, "state-evidence")
        assert.equal((error as Error).cause, undefined)
        return true
      })
      assert.equal(f.events.some(value => value.startsWith("write:")), false)
    } finally { await f.cleanup() }
  }
})

test("new avatar and existing channel capability gates refuse before provider and file work", async () => {
  for (const gate of ["assertChannelWebhookAvatarCreatable", "assertChannelWebhookAvatarChangeable"] as const) {
    const f = await fixture()
    try {
      f.policy[gate] = () => { throw new Error("private-policy-denied") }
      await assert.rejects(gate.endsWith("Creatable") ? f.service().planCreation(APP, BOT, createRequest({ action: "set", filePath: f.filePath }) as never) : f.service().planChange(APP, BOT, changeRequest({ action: "set", filePath: f.filePath }) as never))
      assert.equal(f.events.length, 0)
    } finally { await f.cleanup() }
  }
})

test("all known opaque webhook inventory survives selected changes without a presence veto", async () => {
  const f = await fixture()
  try {
    const opaque = avatarState("500000000000000004", null)
    opaque.webhook.type = 2
    opaque.webhook.channelId = null as never
    opaque.webhook.guildId = null as never
    opaque.webhook.creatorUserId = null as never
    opaque.creatorObserved = false
    opaque.guildObserved = false
    f.state.inventory.push(opaque)
    const application = structuredClone(opaque)
    application.webhook.id = "500000000000000005"
    application.webhook.type = 3
    f.state.inventory.push(application)
    const service = f.service()
    const req = changeRequest()
    const plan = await service.planChange(APP, BOT, req as never)
    assert.equal(plan.inventory.returned, 3)
    assert.equal((await service.executeChange(APP, BOT, req as never, plan.digest)).status, "completed")
    assert.equal(f.state.inventory.length, 3)
  } finally { await f.cleanup() }
})

test("postpending review refreshes authority before any fresh image and refuses image drift", async () => {
  for (const scenario of ["permission", "timeout", "target", "image"]) {
    const f = await fixture()
    try {
      const service = f.service()
      const req = changeRequest({ action: "set", filePath: f.filePath })
      const plan = await service.planChange(APP, BOT, req as never)
      f.state.pendingEffect = async () => {
        if (scenario === "permission") { f.state.roles[0]!.permissions = "0"; await rm(f.filePath) }
        if (scenario === "timeout") f.state.member.communication_disabled_until = "2099-01-01T00:00:00.000Z"
        if (scenario === "target") (f.state.inventory[0] as ReturnType<typeof avatarState>).webhook.applicationId = OWNER
        if (scenario === "image") await writeFile(f.filePath, Buffer.concat([PNG, Buffer.from("invalid-extra-bytes")]), { mode: 0o600 })
      }
      await assert.rejects(service.executeChange(APP, BOT, req as never, plan.digest), error => {
        assert.equal(executionResult(error).status, "failed", scenario)
        return true
      })
      assert.equal(f.events.includes("write:modify"), false, scenario)
    } finally { await f.cleanup() }
  }
})

test("full reservation return and last stored pending proof cannot be replaced by same-key rows", async () => {
  for (const scenario of ["returned-timestamp", "returned-extra", "returned-getter", "last-id", "last-extra", "last-abort"]) {
    const f = await fixture()
    try {
      const service = f.service()
      const req = changeRequest()
      const plan = await service.planChange(APP, BOT, req as never)
      let callbacks = 0
      if (scenario.startsWith("returned")) {
        const reserve = f.operationStore.reserve.bind(f.operationStore)
        f.operationStore.reserve = async receipt => {
          const value = await reserve(receipt)
          if (scenario === "returned-timestamp") return { ...value, receipt: { ...value.receipt, timestamp: "2026-11-16T00:00:00.000Z" } }
          if (scenario === "returned-extra") return { ...value, receipt: { ...value.receipt, private: "private-marker" } } as never
          return Object.defineProperty({}, "created", { enumerable: true, get() { callbacks++; return true } }) as never
        }
      }
      const controller = new AbortController()
      if (scenario.startsWith("last")) {
        const get = f.operationStore.get.bind(f.operationStore)
        let calls = 0
        f.operationStore.get = async (...args) => {
          const value = await get(...args)
          if (++calls === 3) {
            if (scenario === "last-id") return { ...value!, activityId: "foreign-activity" }
            if (scenario === "last-extra") return { ...value!, private: "private-marker" } as never
            controller.abort(new Proxy(new Error("private-abort"), { getPrototypeOf() { callbacks++; throw new Error("private-trap") } }))
          }
          return value
        }
      }
      await assert.rejects(service.executeChange(APP, BOT, req as never, plan.digest, { signal: controller.signal }))
      assert.equal(callbacks, 0, scenario)
      assert.equal(f.events.includes("write:modify"), false, scenario)
      for (const value of f.receipts.values()) if (value.status === "pending" || value.status === "failed") assert.equal(value.resourceId, null)
    } finally { await f.cleanup() }
  }
})

test("malformed mutation response cannot be rescued by a matching independent GET", async () => {
  for (const field of ["avatarHash", "guildObserved", "creatorObserved", "name", "applicationId"]) {
    const f = await fixture()
    try {
      const bad = avatarState(NEW_HOOK, null)
      if (field === "name" || field === "applicationId") (bad.webhook as any)[field] = field === "name" ? "Wrong name" : undefined
      else delete (bad as any)[field]
      f.state.response = bad
      const service = f.service()
      const req = createRequest()
      const plan = await service.planCreation(APP, BOT, req as never)
      await assert.rejects(service.executeCreation(APP, BOT, req as never, plan.digest), error => {
        assert.equal(executionResult(error).status, "uncertain")
        assert.equal(executionResult(error).webhookId, NEW_HOOK)
        assert.equal((error as Error).cause, undefined)
        return true
      })
      assert.equal(f.events.includes("read:exact"), false, field)
    } finally { await f.cleanup() }
  }
})

test("exact GET and every survivor inventory record must agree with the accepted response", async () => {
  for (const scenario of ["get-avatar", "get-id", "survivor-avatar", "extra-survivor", "missing-survivor"]) {
    const f = await fixture()
    try {
      const survivor = avatarState("500000000000000007", "opaque-survivor-hash")
      f.state.inventory.push(survivor)
      const service = f.service()
      const req = changeRequest()
      const plan = await service.planChange(APP, BOT, req as never)
      const get = f.client.getWebhookAvatarState.bind(f.client)
      f.client.getWebhookAvatarState = async webhookId => {
        const value = await get(webhookId) as ReturnType<typeof avatarState>
        if (scenario === "get-avatar") return { ...value, avatarHash: "wrong-hash" } as never
        if (scenario === "get-id") return avatarState(NEW_HOOK, null) as never
        if (scenario === "survivor-avatar") survivor.avatarHash = "changed-survivor-hash"
        if (scenario === "extra-survivor") f.state.inventory.push(avatarState("500000000000000008"))
        if (scenario === "missing-survivor") f.state.inventory = f.state.inventory.filter(value => value !== survivor)
        return value as never
      }
      await assert.rejects(service.executeChange(APP, BOT, req as never, plan.digest), error => executionResult(error).status === "uncertain")
      assert.equal(f.events.filter(value => value === "write:modify").length, 1)
    } finally { await f.cleanup() }
  }
})

test("create custody persist-then-throw remains unconfirmed without retry or rollback", async () => {
  const f = await fixture()
  try {
    f.state.custodyFailure = true
    const service = f.service()
    const req = createRequest()
    const plan = await service.planCreation(APP, BOT, req as never)
    await assert.rejects(service.executeCreation(APP, BOT, req as never, plan.digest), error => {
      const result = executionResult(error)
      assert.equal(result.status, "uncertain")
      assert.equal(result.webhookId, NEW_HOOK)
      assert.equal(result.credentialStored, false)
      assert.equal(result.credentialCustody, "unconfirmed")
      assert.doesNotMatch(JSON.stringify(error), /private-token|private-custody/)
      return true
    })
    assert.equal(f.storedTokens.length, 1)
    assert.equal(f.events.filter(value => value === "write:create").length, 1)
  } finally { await f.cleanup() }
})

test("known numeric refusals differ from ambiguous408429 and server failures", async () => {
  const { DiscordApiError } = await import("../src/errors.js")
  for (const status of [400, 403, 408, 429, 503]) {
    const f = await fixture()
    try {
      f.state.mutationError = new DiscordApiError({ status, code: "private-code" as never, route: "private-route", method: "PATCH", message: "private-error" })
      const service = f.service()
      const req = changeRequest()
      const plan = await service.planChange(APP, BOT, req as never)
      await assert.rejects(service.executeChange(APP, BOT, req as never, plan.digest), error => {
        const result = executionResult(error)
        assert.equal(result.status, status === 400 || status === 403 ? "failed" : "uncertain")
        assert.equal(result.webhookId, HOOK)
        assert.doesNotMatch(JSON.stringify(error), /private-/)
        assert.equal((error as Error).cause, undefined)
        return true
      })
      assert.equal(f.events.filter(value => value === "write:modify").length, 1)
    } finally { await f.cleanup() }
  }
})

test("verified provider result retains standard completion record failure qualifications", async () => {
  for (const scenario of ["receipt", "activity"]) {
    const f = await fixture()
    try {
      const service = f.service()
      const req = changeRequest()
      const plan = await service.planChange(APP, BOT, req as never)
      if (scenario === "receipt") {
        const finish = f.operationStore.finish.bind(f.operationStore)
        f.operationStore.finish = async value => { await finish(value); throw new Error("private-after-publish") }
      } else f.state.terminalActivityFailure = true
      await assert.rejects(service.executeChange(APP, BOT, req as never, plan.digest), error => {
        const result = executionResult(error)
        assert.equal(result.status, scenario === "receipt" ? "completed-operation-record-failed" : "completed-audit-failed")
        assert.equal(result.webhookId, HOOK)
        assert.equal((result.avatar as { isSet: boolean }).isSet, false)
        assert.doesNotMatch(JSON.stringify(error), /private-after-publish/)
        return true
      })
      assert.equal([...f.receipts.values()][0]?.status, "completed")
      assert.equal(f.events.filter(value => value === "write:modify").length, 1)
    } finally { await f.cleanup() }
  }
})

test("caller graph mutation cannot change the captured reviewed avatar or creation name", async () => {
  const f = await fixture()
  try {
    const avatar = { action: "set", filePath: f.filePath }
    const req = createRequest(avatar)
    f.state.response = avatarState(NEW_HOOK, "opaque-set-hash")
    const service = f.service()
    const plan = await service.planCreation(APP, BOT, req as never)
    let callbacks = 0
    f.state.pendingEffect = () => {
      avatar.filePath = join(f.directory, "private-replacement-missing.png")
      Object.defineProperty(req, "name", { get() { callbacks++; throw new Error("private-name-getter") } })
    }
    const result = await service.executeCreation(APP, BOT, req as never, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.avatar.isSet, true)
    assert.equal(callbacks, 0)
  } finally { await f.cleanup() }
})

test("private immutable options preserve original cancellation without invoking a proxy abort reason", async () => {
  const f = await fixture()
  try {
    const controller = new AbortController()
    let callbacks = 0
    let replaced: boolean | undefined
    f.client.getCurrentApplication = async (options?: import("../src/types.js").RequestOptions) => {
      replaced = Reflect.set(options!, "signal", new AbortController().signal)
      controller.abort(new Proxy(new Error("private-abort-reason"), { getPrototypeOf() { callbacks++; throw new Error("private-proxy-trap") }, get() { callbacks++; throw new Error("private-proxy-get") } }))
      return { id: APP, name: "Private app", description: "Private description", bot: { id: BOT, bot: true, username: "private-bot" } }
    }
    await assert.rejects(f.service().planCreation(APP, BOT, createRequest() as never, { signal: controller.signal }), error => {
      assert.equal((error as Error).cause, undefined)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-abort|private-proxy/)
      return true
    })
    assert.equal(replaced, false)
    assert.equal(callbacks, 0)
    assert.equal(f.events.includes("read:user"), false)
  } finally { await f.cleanup() }
})

test("the last stored receipt read is followed by no method-selection callback before dispatch", async () => {
  const f = await fixture()
  try {
    const req = changeRequest()
    const service = f.service()
    const plan = await service.planChange(APP, BOT, req as never)
    const get = f.operationStore.get.bind(f.operationStore)
    let calls = 0
    let lastRead = false
    f.operationStore.get = async (...args) => { const value = await get(...args); if (++calls === 3) lastRead = true; return value }
    const modify = f.client.modifyWebhookAvatar
    let postProofCallbacks = 0
    Object.defineProperty(f.client, "modifyWebhookAvatar", { get() { if (lastRead && !f.events.includes("write:modify")) postProofCallbacks++; return modify } })
    assert.equal((await service.executeChange(APP, BOT, req as never, plan.digest)).status, "completed")
    assert.equal(postProofCallbacks, 0)
  } finally { await f.cleanup() }
})

test("selected provider graphs require own full metadata and retain the known safe ID on malformed returns", async () => {
  for (const scenario of ["getter", "proxy", "missing-avatar", "alias-id"]) {
    const f = await fixture()
    try {
      let callbacks = 0
      const response = avatarState(NEW_HOOK, null)
      if (scenario === "getter") Object.defineProperty(response, "avatarHash", { enumerable: true, get() { callbacks++; return null } })
      if (scenario === "proxy") response.webhook = new Proxy(response.webhook, { getPrototypeOf() { callbacks++; return Object.prototype } })
      if (scenario === "missing-avatar") delete (response as any).avatarHash
      if (scenario === "alias-id") response.webhook.id = `0${NEW_HOOK}`
      f.state.response = response
      const req = createRequest()
      const service = f.service()
      const plan = await service.planCreation(APP, BOT, req as never)
      await assert.rejects(service.executeCreation(APP, BOT, req as never, plan.digest), error => {
        assert.equal(executionResult(error).status, "uncertain")
        assert.equal(executionResult(error).webhookId, NEW_HOOK)
        return true
      })
      assert.equal(callbacks, 0)
      assert.equal(f.events.includes("read:exact"), false)
    } finally { await f.cleanup() }
  }
})

test("selected transport and credential write support are proved before any image read", async () => {
  for (const scenario of ["credential", "create", "get", "inventory"]) {
    const f = await fixture()
    try {
      const overrides: Partial<import("../src/webhook-avatar-service.js").WebhookAvatarServiceOptions> = {}
      if (scenario === "credential") overrides.credentialStore = {} as never
      if (scenario === "create") (f.client as any).createWebhookWithAvatar = "unsupported"
      if (scenario === "get") (f.client as any).getWebhookAvatarState = "unsupported"
      if (scenario === "inventory") (f.client as any).listChannelWebhookAvatarStates = "unsupported"
      await assert.rejects(f.service(overrides).planCreation(APP, BOT, createRequest({ action: "set", filePath: join(f.directory, "missing.png") }) as never), error => {
        assert.equal((error as { reasonCode: string }).reasonCode, "state-evidence", scenario)
        return true
      })
      assert.equal(f.events.includes("read:app"), false, scenario)
      assert.equal(f.receipts.size, 0)
    } finally { await f.cleanup() }
  }
})

test("selected review exposes transient recognizable target and honest nullable owner and creator presence", async () => {
  const f = await fixture()
  try {
    const current = avatarState(HOOK, null)
    current.creatorObserved = false
    current.webhook.creatorUserId = null as never
    f.state.inventory = [current]
    const plan = await f.service().planChange(APP, BOT, changeRequest() as never)
    assert.deepEqual({ ...plan.currentWebhook }, { name: "Private relay", applicationId: null, creatorObserved: false, creatorUserId: null, type: "incoming" })
    assert.equal(plan.applicationId, APP)
    assert.doesNotMatch(JSON.stringify(plan.currentWebhook), /avatar|opaque-|url|username|profile/)
    const created = await f.service().planCreation(APP, BOT, createRequest() as never)
    assert.equal(created.currentWebhook, null)
  } finally { await f.cleanup() }
})

test("creation never adopts a token for an ID already present in reviewed inventory", async () => {
  const f = await fixture()
  try {
    f.client.createWebhookWithAvatar = async (_channelId, _input, sink) => {
      f.events.push("write:create")
      await sink({ webhookId: HOOK, channelId: CHANNEL, guildId: GUILD, type: 1 }, "private-unrequested-existing-token")
      return avatarState(HOOK, null) as never
    }
    const service = f.service()
    const req = createRequest()
    const plan = await service.planCreation(APP, BOT, req as never)
    await assert.rejects(service.executeCreation(APP, BOT, req as never, plan.digest), error => {
      const result = executionResult(error)
      assert.equal(result.status, "uncertain")
      assert.equal(result.webhookId, HOOK)
      assert.equal(result.credentialStored, false)
      assert.equal(result.credentialCustody, "unconfirmed")
      assert.doesNotMatch(JSON.stringify(error), /private-unrequested-existing-token/)
      return true
    })
    assert.equal(f.storedTokens.length, 0)
    assert.equal(f.events.includes("read:exact"), false)
    assert.equal(f.events.filter(value => value === "write:create").length, 1)
  } finally { await f.cleanup() }
})

test("a reached creation custody callback makes a later apparent API refusal uncertain", async () => {
  const f = await fixture()
  try {
    const { DiscordApiError } = await import("../src/errors.js")
    f.client.createWebhookWithAvatar = async (_channel, _input, sink) => {
      try { await sink({ webhookId: HOOK, channelId: CHANNEL, guildId: GUILD, type: 1 }, "private-unrequested-token") } catch {}
      throw new DiscordApiError({ status: 403, code: 50013, route: "private-route", method: "POST", message: "private-after-response" })
    }
    const service = f.service()
    const req = createRequest()
    const plan = await service.planCreation(APP, BOT, req as never)
    await assert.rejects(service.executeCreation(APP, BOT, req as never, plan.digest), error => executionResult(error).status === "uncertain")
    assert.equal(f.storedTokens.length, 0)
  } finally { await f.cleanup() }
})
