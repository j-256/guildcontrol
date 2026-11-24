import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import test, { after, before } from "node:test"

import { JsonlActivityLog, type ActivityEntry, type ActivityStore } from "../src/activity-log.js"
import { DirectMessageService, directMessageRequestDigest, directMessageVerificationKey, normalizeDirectMessageChangeRequest, type DirectMessageChangeRequest, type DirectMessageServiceClient } from "../src/direct-message-service.js"
import { DirectMessageExecutionError, DirectMessageOperationConflictError, DirectMessagePlanChangedError, DiscordApiError, WriteCoordinationQuarantinedError } from "../src/errors.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { ScopePolicy } from "../src/policy.js"
import type { DiscordMessage } from "../src/types.js"
import { FileWriteCoordinator, writeResourceTarget } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const USER = "900000000000000003"
const CHANNEL = "900000000000000005"
const MESSAGE = "900000000000000006"
const REPLY = "900000000000000007"
const PLAN_TIME = "2026-11-24T00:00:00.000Z"
const PREP_TIME = "2026-11-24T00:00:10.123Z"
const LATER_TIME = "2026-11-24T00:00:20.456Z"
const TOKEN = "synthetic-runtime-embed-token"
const priorFetch = globalThis.fetch
let globalCalls = 0
before(() => { globalThis.fetch = async () => { globalCalls++; throw new Error("Unexpected global request") } })
after(() => { globalThis.fetch = priorFetch; assert.equal(globalCalls, 0) })

function request(action: "send" | "edit" = "send", content?: string): DirectMessageChangeRequest {
  return { action, recipientId: USER, operationKey: "runtime-embed-operation", reviewReason: "Private runtime embed review", ...(action === "send" ? { acknowledgeExpectedRecipientContact: true } : { channelId: CHANNEL, messageId: MESSAGE }), message: { kind: "timed-embed", timestampMode: "execution-now", embed: { title: "Private runtime title", imageUrl: "https://runtime.example.test/private-image" }, ...(content === undefined ? {} : { content }) } } as unknown as DirectMessageChangeRequest
}

function message(reply = false): DiscordMessage {
  return { id: MESSAGE, channel_id: CHANNEL, author: { id: BOT, bot: true, username: "Private bot label" }, content: "Original private caption", timestamp: PLAN_TIME, edited_timestamp: null, type: reply ? 19 : 0, tts: false, flags: 0, pinned: false, mention_everyone: false, mentions: [], mention_roles: [], components: [], attachments: [], embeds: [{ title: "Original private embed" }], ...(reply ? { message_reference: { type: 0, channel_id: CHANNEL, message_id: REPLY } } : {}) }
}

async function durableText(path: string): Promise<string> {
  const parts: string[] = []
  for (const entry of await readdir(path, { withFileTypes: true })) parts.push(entry.isDirectory() ? await durableText(join(path, entry.name)) : await readFile(join(path, entry.name), "utf8"))
  return parts.join("\n")
}

async function harness(initial = message()) {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-runtime-embed-")), store = new FileOperationStore(join(root, "operations"))
  const entries: ActivityEntry[] = [], calls: string[] = []
  const state = { message: structuredClone(initial), writes: 0, now: PLAN_TIME, clockCalls: [] as string[], response: null as ((value: DiscordMessage) => DiscordMessage) | null, readback: null as ((value: DiscordMessage) => DiscordMessage) | null, failure: null as unknown }
  const activity: ActivityStore = { async append(entry) { calls.push("activity:" + entry.status); entries.push(structuredClone(entry)) }, async list() { return { entries, file: "/synthetic/activity", skippedLines: 0 } } }
  const config = loadFixtureConfig({ token: TOKEN, capabilities: { directMessageDelivery: true, directMessageEditing: true, directMessageAudit: true }, scopes: { directMessageUserIds: [USER] } })
  const forbidden = async () => { throw new Error("Unselected mutation") }
  const write = (input: { embeds: readonly unknown[]; content?: string; nonce?: string }, send: boolean) => {
    calls.push(send ? "send" : "edit"); state.writes++; if (state.failure) throw state.failure
    state.message = { ...state.message, content: input.content ?? "", embeds: structuredClone(input.embeds) as unknown[], ...(send ? { type: 0, ...(input.nonce === undefined ? {} : {nonce:input.nonce}) } : { edited_timestamp: LATER_TIME }) }
    if (send) delete state.message.message_reference
    const result = structuredClone(state.message); return state.response ? state.response(result) : result
  }
  const client = {
    async getCurrentApplication() { calls.push("application"); return { id: APP, bot: { id: BOT, bot: true } } },
    async getCurrentUser() { calls.push("bot"); return { id: BOT, bot: true } },
    async getDirectMessageUser() { calls.push("recipient"); return { id: USER, bot: false, system: false, unknownFieldCount: 0 } },
    async getDirectMessageChannel() { calls.push("channel"); return { id: CHANNEL, type: 1, unknownFieldCount: 0, recipient: { id: USER, bot: false, system: false, unknownFieldCount: 0 } } },
    async createDirectMessageChannel() { calls.push("open"); state.now = LATER_TIME; return { id: CHANNEL, type: 1, unknownFieldCount: 0, recipient: { id: USER, bot: false, system: false, unknownFieldCount: 0 } } },
    async getDirectMessage() { calls.push("message"); const result = structuredClone(state.message); return state.writes && state.readback ? state.readback(result) : result },
    async createDirectRichEmbedMessage(_channel: string, input: { embeds: readonly unknown[]; content?: string; nonce: string }) { return write(input, true) },
    async editDirectRichEmbedMessage(_channel: string, _message: string, input: { embeds: readonly unknown[]; content: string }) { return write(input, false) },
    createDirectAttachmentMessage: forbidden, createDirectMessage: forbidden, createDirectComponentMessage: forbidden, deleteDirectMessage: forbidden, editDirectMessage: forbidden, editDirectComponentMessage: forbidden, listDirectMessages: forbidden,
  } as unknown as DirectMessageServiceClient
  const options = { activityStore: activity, client, operationStore: store, policy: new ScopePolicy(config), verificationKey: directMessageVerificationKey(TOKEN), planKey: new Uint8Array(32).fill(4), clock: () => { calls.push("clock"); state.clockCalls.push(state.now); return new Date(state.now) }, writeCoordinator: { async run<T>(_intent: unknown, operation: () => Promise<T>) { calls.push("coordinate"); state.now = PREP_TIME; return operation() } } }
  return { root, store, entries, calls, state, client, options, config, service: new DirectMessageService(options), async cleanup() { await rm(root, { recursive: true, force: true }) } }
}

if (process.argv[2] === "--runtime-embed-worker") {
  globalThis.fetch = async () => { globalCalls++; throw new Error("Unexpected worker provider request") }
  await processWorker()
} else {

test("timed embed normalization retains symbolic execution-now and rejects caller timestamps", () => {
  const normalized = normalizeDirectMessageChangeRequest(request())
  assert.equal(normalized.action, "send")
  assert.equal(normalized.message.kind, "timed-embed")
  assert.doesNotMatch(JSON.stringify(normalized), /2026-|"timestamp":/)
  const base = request() as unknown as { message: Record<string, unknown> }
  for (const body of [{ ...base.message, timestamp: PLAN_TIME }, { ...base.message, embed: { timestamp: PLAN_TIME } }, { ...base.message, timestampMode: "now" }, { ...base.message, embeds: [] }]) assert.throws(() => normalizeDirectMessageChangeRequest({ ...request(), message: body } as unknown as DirectMessageChangeRequest))
})

test("timed embed plans are symbolic stable reviews and equal-field edits still require writes", async () => {
  const h = await harness()
  try {
    const first = await h.service.plan(APP, BOT, request("edit"))
    h.state.now = LATER_TIME
    const second = await h.service.plan(APP, BOT, request("edit"))
    assert.equal(first.digest, second.digest)
    assert.equal(first.writeRequired, true)
    assert.equal(first.effect, "change")
    assert.doesNotMatch(JSON.stringify(first.desired.message), /2026-|"timestamp":/)
    assert.equal(h.state.writes, 0)
    assert.deepEqual(h.entries, [])
    assert.deepEqual(h.state.clockCalls, [PLAN_TIME, LATER_TIME])
  } finally { await h.cleanup() }
})

test("timed embed send resolves coordinated preparation time once and persists only content-free proof", async () => {
  const h = await harness()
  try {
    const value = request(), plan = await h.service.plan(APP, BOT, value)
    h.state.now = LATER_TIME
    const result = await h.service.execute(APP, BOT, value, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(h.state.writes, 1)
    assert.equal((h.state.message.embeds![0] as Record<string, unknown>).timestamp, PREP_TIME)
    const receipt = await h.store.getDirectMessage("direct-message-change", operationKeyHash("runtime-embed-operation"))
    assert.equal(receipt?.messageFormat, "timed-embed")
    assert.notEqual(receipt?.requestDigest, directMessageRequestDigest(directMessageVerificationKey(TOKEN), APP, BOT, normalizeDirectMessageChangeRequest(value)))
    assert.deepEqual(h.entries.map(entry => "stage" in entry ? entry.stage : null), ["reserved", "channel-ready", "message-dispatched", "terminal"])
    assert.doesNotMatch(await durableText(h.root) + JSON.stringify(h.entries), /Private runtime|Original private|private-image|"embed"|"embeds"|"timestampMode"/)
  } finally { await h.cleanup() }
})

test("timed embed edit preserves exact captions and existing replies while replacing one authored embed", async () => {
  for (const content of [undefined, "", "Replacement private caption"]) {
    const h = await harness(message(true))
    try {
      const value = request("edit", content), plan = await h.service.plan(APP, BOT, value)
      assert.equal(plan.desired.replyToMessageId, REPLY)
      assert.equal((await h.service.execute(APP, BOT, value, plan.digest)).status, "completed")
      assert.equal(h.state.message.content, content || "Original private caption")
      assert.equal(h.state.message.message_reference?.message_id, REPLY)
      assert.equal((h.state.message.embeds![0] as Record<string, unknown>).timestamp, PREP_TIME)
      assert.equal(h.state.writes, 1)
      assert.equal((await h.service.verify(APP, BOT, value)).status, "verified")
      const recovered = await h.service.execute(APP, BOT, value, plan.digest)
      assert.equal(recovered.recovered, true)
      assert.equal(h.state.writes, 1)
    } finally { await h.cleanup() }
  }
})

test("timed embed supports a timestamp-only single embed and never creates replies", async () => {
  const h = await harness()
  try {
    const value = { ...request(), message: { kind: "timed-embed", timestampMode: "execution-now", embed: {} } } as unknown as DirectMessageChangeRequest
    const plan = await h.service.plan(APP, BOT, value)
    await h.service.execute(APP, BOT, value, plan.digest)
    assert.deepEqual(h.state.message.embeds, [{ timestamp: PREP_TIME }])
    assert.throws(() => normalizeDirectMessageChangeRequest({ ...value, action: "reply", channelId: CHANNEL, replyToMessageId: REPLY } as unknown as DirectMessageChangeRequest))
  } finally { await h.cleanup() }
})

test("timed embed normalization and selected controls refuse callbacks before identity I/O", async () => {
  const h = await harness(); let callbacks = 0
  try {
    const base = request() as unknown as { message: Record<string, unknown> }
    const hidden = { ...request(), message: { ...base.message, get embed() { callbacks++; return {} } } }
    const proxy = new Proxy(request(), { get() { callbacks++; throw Error("PRIVATE_CALLBACK") }, getPrototypeOf() { callbacks++; throw Error("PRIVATE_CALLBACK") } })
    for (const value of [hidden, proxy]) await assert.rejects(h.service.plan(APP, BOT, value as DirectMessageChangeRequest))
    await assert.rejects(h.service.execute(APP, BOT, request(), { toString() { callbacks++; return "hmac-sha256:" + "0".repeat(64) } } as unknown as string))
    const signalDescriptor = Object.getOwnPropertyDescriptor(Object.prototype, "signal")
    try {
      Object.defineProperty(Object.prototype, "signal", { configurable: true, get() { callbacks++; return AbortSignal.abort() } })
      await assert.rejects(h.service.plan(APP, BOT, request(), {}))
    } finally { if (signalDescriptor) Object.defineProperty(Object.prototype, "signal", signalDescriptor); else Reflect.deleteProperty(Object.prototype, "signal") }
    assert.equal(callbacks, 0)
    assert.deepEqual(h.calls, [])
  } finally { await h.cleanup() }
})

test("timed embed captures mutable request and native methods before identity awaits", async () => {
  const h = await harness()
  try {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const application = h.client.getCurrentApplication.bind(h.client)
    h.client.getCurrentApplication = async options => { await gate; return application(options) }
    const value = request("edit") as unknown as { message: { embed: { title: string } } }
    const planning = h.service.plan(APP, BOT, value as unknown as DirectMessageChangeRequest)
    value.message.embed.title = "Late changed private title"
    h.client.getDirectMessage = async () => { throw Error("LATE_PORT") }
    release()
    const plan = await planning
    assert.equal((plan.desired.message as { embed: { title: string } }).embed.title, "Private runtime title")
    assert.equal(h.state.writes, 0)
  } finally { await h.cleanup() }
})

test("timed embed requires full current provider witness and exact ordinary ownership", async () => {
  const h = await harness(message(true))
  try {
    const value = request("edit"), plan = await h.service.plan(APP, BOT, value)
    h.state.message.embeds = [{ title: "Original private embed", flags: 0 }]
    await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), DirectMessagePlanChangedError)
    assert.equal(h.state.writes, 0)
    assert.deepEqual(h.entries, [])
    h.state.message = { ...message(), author: { id: USER, bot: false, username: "Private recipient" } }
    await assert.rejects(h.service.plan(APP, BOT, request("edit")))
    assert.equal(h.state.writes, 0)
  } finally { await h.cleanup() }
})

test("timed embed requires exact immediate and independent timestamps without readback rescue", async () => {
  for (const boundary of ["response", "readback"] as const) for (const timestamp of ["2026-11-24T00:00:10.124Z", "2026-11-24T00:00:10.123000001Z", null]) {
    const h = await harness()
    try {
      h.state[boundary] = value => {
        const embed = value.embeds![0] as Record<string, unknown>
        if (timestamp === null) delete embed.timestamp; else embed.timestamp = timestamp
        return value
      }
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), error => { assert.ok(error instanceof DirectMessageExecutionError); assert.equal((error.result as { status: string }).status, "uncertain"); return true })
      assert.equal(h.state.writes, 1)
      const receipt = await h.store.getDirectMessage("direct-message-change", operationKeyHash("runtime-embed-operation"))
      assert.equal(receipt?.status, "uncertain")
      assert.equal(receipt?.requestDigest.length, 76)
      assert.equal(h.calls.filter(call => call === "message").length, boundary === "response" ? 0 : 1)
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), DirectMessageOperationConflictError)
      assert.equal(h.state.writes, 1)
    } finally { await h.cleanup() }
  }
})

test("timed embed stable effect authenticates candidate time during verification without selecting a new clock", async () => {
  const h = await harness()
  try {
    const value = request(), plan = await h.service.plan(APP, BOT, value)
    await h.service.execute(APP, BOT, value, plan.digest)
    const clocks = h.state.clockCalls.length
    h.state.now = LATER_TIME
    assert.equal((await h.service.verify(APP, BOT, value)).status, "verified")
    for (const timestamp of ["2026-11-24T00:00:10.124Z", "2026-11-24T00:00:10.123000001Z"]) {
      ;(h.state.message.embeds![0] as Record<string, unknown>).timestamp = timestamp
      const verification = await h.service.verify(APP, BOT, value)
      assert.equal(verification.status, "blocked")
      assert.equal(verification.reason, "request-mismatch")
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), DirectMessageOperationConflictError)
    }
    assert.equal(h.state.clockCalls.length, clocks)
    assert.equal(h.state.writes, 1)
  } finally { await h.cleanup() }
})

test("timed embed rechecks policy, cancellation and full owned LAST receipt after preparation", async () => {
  for (const mode of ["policy", "abort", "receipt"] as const) {
    const h = await harness(), controller = new AbortController()
    try {
      const value = request("edit"), plan = await h.service.plan(APP, BOT, value), get = h.store.getDirectMessage.bind(h.store)
      h.store.getDirectMessage = async (...args) => {
        const receipt = await get(...args)
        if (receipt?.status === "pending" && receipt.stage === "reserved") {
          if (mode === "policy") (h.config.directMessageUserIds as Set<string>).clear()
          if (mode === "abort") controller.abort(new Error("PRIVATE_CANCEL"))
          if (mode === "receipt") return { ...receipt, requestDigest: "hmac-sha256:" + "0".repeat(64) }
        }
        return receipt
      }
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest, { signal: controller.signal }), DirectMessageExecutionError)
      assert.equal(h.state.writes, 0)
      const receipt = await get("direct-message-change", operationKeyHash("runtime-embed-operation"))
      assert.equal(receipt?.status, mode === "receipt" ? "pending" : "failed")
    } finally { await h.cleanup() }
  }
})

test("timed embed keeps successful mutation followed by GET403 uncertain and private", async () => {
  const h = await harness()
  try {
    h.state.readback = () => { throw new DiscordApiError({ status: 403, code: 50013, method: "GET", route: "/PRIVATE_RUNTIME_ROUTE", message: "PRIVATE_RUNTIME_URL" }) }
    const value = request(), plan = await h.service.plan(APP, BOT, value)
    await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), error => { assert.ok(error instanceof DirectMessageExecutionError); assert.equal((error.result as { status: string }).status, "uncertain"); assert.doesNotMatch(JSON.stringify(error), /PRIVATE_RUNTIME|Private runtime/); return true })
    assert.equal(h.state.writes, 1)
    assert.equal((await h.store.getDirectMessage("direct-message-change", operationKeyHash("runtime-embed-operation")))?.status, "uncertain")
  } finally { await h.cleanup() }
})

test("timed embed LAST receipt metadata ambiguity keeps pending without a false terminal activity", async () => {
  for (const field of ["timestamp", "activityId", "timestamp-once"] as const) {
    const h = await harness()
    try {
      const value = request("edit"), plan = await h.service.plan(APP, BOT, value), get = h.store.getDirectMessage.bind(h.store)
      let altered = false
      h.store.getDirectMessage = async (...args) => {
        const receipt = await get(...args)
        if (receipt?.status !== "pending" || field === "timestamp-once" && altered) return receipt
        altered = true
        return { ...receipt, [field === "activityId" ? "activityId" : "timestamp"]: field === "activityId" ? "foreign-activity-id" : LATER_TIME }
      }
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), DirectMessageExecutionError)
      assert.equal((await get("direct-message-change", operationKeyHash("runtime-embed-operation")))?.status, "pending")
      assert.deepEqual(h.entries.map(entry => entry.status), ["pending"])
      assert.equal(h.state.writes, 0)
    } finally { await h.cleanup() }
  }
})

test("timed embed keeps one effective digest through delayed pending and all durable stages", async () => {
  const h = await harness()
  try {
    const digests: string[] = []
    const reserve = h.store.reserveDirectMessage.bind(h.store), checkpoint = h.store.checkpointDirectMessage.bind(h.store), finish = h.store.finishDirectMessage.bind(h.store)
    h.store.reserveDirectMessage = async receipt => { digests.push(receipt.requestDigest); h.state.now = LATER_TIME; return reserve(receipt) }
    h.store.checkpointDirectMessage = async receipt => { digests.push(receipt.requestDigest); return checkpoint(receipt) }
    h.store.finishDirectMessage = async receipt => { digests.push(receipt.requestDigest); return finish(receipt) }
    const value = request(), plan = await h.service.plan(APP, BOT, value)
    await h.service.execute(APP, BOT, value, plan.digest)
    assert.equal(new Set(digests).size, 1)
    assert.equal(digests.length, 4)
    assert.equal((h.state.message.embeds![0] as Record<string, unknown>).timestamp, PREP_TIME)
    assert.ok(h.state.clockCalls.includes(LATER_TIME))
  } finally { await h.cleanup() }
})

test("timed embed clock callbacks cannot bypass final policy or native cancellation", async () => {
  for (const mode of ["policy", "abort", "invalid"] as const) {
    const h = await harness(), controller = new AbortController()
    try {
      const value = request("edit"), plan = await h.service.plan(APP, BOT, value)
      let poisoned = false
      const service = new DirectMessageService({ ...h.options, clock: () => {
        if (h.calls.includes("coordinate") && !poisoned) {
          poisoned = true
          if (mode === "policy") (h.config.directMessageUserIds as Set<string>).clear()
          if (mode === "abort") controller.abort(new Error("PRIVATE_CLOCK_ABORT"))
          if (mode === "invalid") return new Date(Number.NaN)
        }
        return new Date(h.state.now)
      } })
      await assert.rejects(service.execute(APP, BOT, value, plan.digest, { signal: controller.signal }))
      assert.equal(h.state.writes, 0)
      if (mode === "invalid") assert.equal(await h.store.getDirectMessage("direct-message-change", operationKeyHash("runtime-embed-operation")), undefined)
    } finally { await h.cleanup() }
  }
})

test("timed embed actual processes authenticate completed and eligible uncertain readback without replay", async context => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-runtime-process-"))
  try {
    for (const action of ["send", "edit"]) for (const outcome of ["completed", "uncertain"]) {
      const directory = join(root, action + "-" + outcome); await mkdir(directory)
      const rows: { pid: number; writes: number; phase: string; outcome: string }[] = []
      for (const phase of ["write", "restart"]) {
        const child = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), "--runtime-embed-worker", directory, phase, action, outcome], { cwd: process.cwd(), encoding: "utf8", timeout: 20_000 })
        assert.equal(child.status, 0, child.stdout + child.stderr)
        const line = child.stdout.split("\n").find(value => value.startsWith("RUNTIME_EMBED_WORKER="))
        assert.ok(line)
        rows.push(JSON.parse(line.slice("RUNTIME_EMBED_WORKER=".length)) as typeof rows[number])
      }
      assert.notEqual(rows[0]?.pid, rows[1]?.pid)
      assert.equal(rows[0]?.writes, 1)
      assert.equal(rows[1]?.writes, 0)
      context.diagnostic(JSON.stringify({ action, outcome, rows }))
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

}

async function processWorker(): Promise<void> {
  const [directory, phase, selectedAction, outcome] = process.argv.slice(3)
  assert.ok(directory && phase && (selectedAction === "send" || selectedAction === "edit") && outcome)
  const h = await harness(message(selectedAction === "edit"))
  try {
    const store = new FileOperationStore(join(directory, "operations")), activity = new JsonlActivityLog(join(directory, "activity.jsonl")), coordinator = new FileWriteCoordinator(join(directory, "coordination"), store)
    const service = new DirectMessageService({ ...h.options, operationStore: store, activityStore: activity, writeCoordinator: coordinator, planKey: new Uint8Array(32).fill(phase === "write" ? 4 : 19) })
    const value = request(selectedAction)
    if (phase === "write") {
      const plan = await service.plan(APP, BOT, value)
      h.state.now = PREP_TIME
      if (outcome === "uncertain") h.state.readback = () => { throw new DiscordApiError({status:403,code:50013,method:"GET",route:"/PRIVATE_RUNTIME_READBACK",message:"PRIVATE_RUNTIME_READBACK"}) }
      if (outcome === "completed") assert.equal((await service.execute(APP, BOT, value, plan.digest)).status, "completed")
      else await assert.rejects(service.execute(APP, BOT, value, plan.digest), WriteCoordinationQuarantinedError)
      await writeFile(join(directory, "synthetic-provider.json"), JSON.stringify(h.state.message))
      await writeFile(join(directory, "reviewed-digest.json"), JSON.stringify({digest:plan.digest}))
    } else {
      h.state.message = JSON.parse(await readFile(join(directory, "synthetic-provider.json"), "utf8")) as DiscordMessage
      const {digest} = JSON.parse(await readFile(join(directory, "reviewed-digest.json"), "utf8")) as {digest:string}
      h.state.now = LATER_TIME
      assert.equal((await service.verify(APP, BOT, value)).status, "verified")
      const receipt = await store.getDirectMessage("direct-message-change", operationKeyHash("runtime-embed-operation"))
      assert.equal(receipt?.status, outcome)
      assert.equal(h.state.clockCalls.length, 0)
      if (outcome === "completed") assert.equal((await service.execute(APP, BOT, value, digest)).recovered, true)
      else {
        await assert.rejects(service.execute(APP, BOT, value, digest), DirectMessageOperationConflictError)
        await assert.rejects(coordinator.run({kind:"direct-message-change",operationKeyHash:"sha256:" + "9".repeat(64),planDigest:digest,targets:[writeResourceTarget("user",USER)]},async () => { throw Error("Unexpected replay") }),WriteCoordinationQuarantinedError)
      }
      const original = (h.state.message.embeds![0] as Record<string, unknown>).timestamp
      ;(h.state.message.embeds![0] as Record<string, unknown>).timestamp = "2026-11-24T00:00:10.123000001Z"
      assert.equal((await service.verify(APP, BOT, value)).reason, "request-mismatch")
      await assert.rejects(service.execute(APP, BOT, value, digest),DirectMessageOperationConflictError)
      ;(h.state.message.embeds![0] as Record<string, unknown>).timestamp = original
      assert.equal((await service.verify(APP, BOT, value)).status,"verified")
      assert.equal(h.state.clockCalls.length, 0)
    }
    const durable = await durableText(join(directory,"operations")) + await durableText(join(directory,"coordination")) + await readFile(join(directory,"activity.jsonl"),"utf8")
    assert.doesNotMatch(durable,/Private runtime|Original private|private-image|PRIVATE_RUNTIME|"embed"|"embeds"|"timestampMode"|"content"/)
    assert.equal(globalCalls,0)
    console.log("RUNTIME_EMBED_WORKER=" + JSON.stringify({pid:process.pid,writes:h.state.writes,phase,outcome}))
  } finally { await h.cleanup() }
}
