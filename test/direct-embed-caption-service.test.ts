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
const TIME = "2026-11-24T00:00:00.000Z"
const TOKEN = "synthetic-caption-token"
const priorFetch = globalThis.fetch
let globalCalls = 0
before(() => { globalThis.fetch = async () => { globalCalls++; throw new Error("Unexpected global request") } })
after(() => { globalThis.fetch = priorFetch; assert.equal(globalCalls, 0) })

function request(content = "New private caption"): DirectMessageChangeRequest {
  return { action: "edit", channelId: CHANNEL, messageId: MESSAGE, recipientId: USER, operationKey: "caption-operation-key", reviewReason: "Private caption review", message: { kind: "embed-caption", content } } as unknown as DirectMessageChangeRequest
}

function message(rich = false, reply = false): DiscordMessage {
  return { id: MESSAGE, channel_id: CHANNEL, author: { id: BOT, bot: true, username: "Private bot label" }, content: "Original private caption", timestamp: TIME, edited_timestamp: null, type: reply ? 19 : 0, tts: false, flags: 0, pinned: false, mention_everyone: false, mentions: [], mention_roles: [], components: [], attachments: [], embeds: rich ? [{ title: "Private embed title", image: { url: "https://caption.example.test/private-image", proxy_url: "https://proxy.example.test/private-image", width: 0, height: 12 } }] : [{ title: "Private embed title", color: 0 }], ...(reply ? { message_reference: { type: 0, channel_id: CHANNEL, message_id: REPLY } } : {}) }
}

async function durableText(path: string): Promise<string> {
  const parts: string[] = []
  for (const entry of await readdir(path, { withFileTypes: true })) parts.push(entry.isDirectory() ? await durableText(join(path, entry.name)) : await readFile(join(path, entry.name), "utf8"))
  return parts.join("\n")
}

function revokeRecipient(ids: ReadonlySet<string>): void {
  const mutable = ids as Set<string>
  mutable.clear()
}

async function harness(initial = message()) {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-caption-"))
  const store = new FileOperationStore(join(root, "operations.json"))
  const entries: ActivityEntry[] = []
  const activity: ActivityStore = { async append(entry) { entries.push(structuredClone(entry)) }, async list() { return { entries, file: "/synthetic/activity", skippedLines: 0 } } }
  const config = loadFixtureConfig({ token: TOKEN, capabilities: { directMessageEditing: true, directMessageAudit: true }, scopes: { directMessageUserIds: [USER] } })
  const calls: string[] = []
  const state = { message: structuredClone(initial), writes: 0, failure: null as unknown, response: null as ((value: DiscordMessage) => DiscordMessage) | null, readback: null as ((value: DiscordMessage) => DiscordMessage) | null }
  const forbidden = async () => { throw new Error("Unselected mutation") }
  const client = {
    async getCurrentApplication() { calls.push("application"); return { id: APP, bot: { id: BOT, bot: true } } },
    async getCurrentUser() { calls.push("bot"); return { id: BOT, bot: true } },
    async getDirectMessageChannel() { calls.push("channel"); return { id: CHANNEL, type: 1, unknownFieldCount: 0, recipient: { id: USER, bot: false, system: false, unknownFieldCount: 0 } } },
    async getDirectMessage() { calls.push("message"); const value = structuredClone(state.message); return state.writes && state.readback ? state.readback(value) : value },
    async editDirectEmbedCaptionMessage(channelId: string, messageId: string, input: { content: string }) { calls.push("caption"); assert.equal(channelId, CHANNEL); assert.equal(messageId, MESSAGE); assert.deepEqual(Object.keys(input), ["content"]); state.writes++; if (state.failure) throw state.failure; state.message = { ...state.message, content: input.content, edited_timestamp: TIME }; const value = structuredClone(state.message); return state.response ? state.response(value) : value },
    createDirectAttachmentMessage: forbidden, createDirectMessage: forbidden, createDirectComponentMessage: forbidden, createDirectMessageChannel: forbidden, deleteDirectMessage: forbidden, editDirectMessage: forbidden, editDirectComponentMessage: forbidden, getDirectMessageUser: forbidden, listDirectMessages: forbidden,
  } as unknown as DirectMessageServiceClient & { editDirectEmbedCaptionMessage(channelId: string, messageId: string, input: { content: string }): Promise<DiscordMessage> }
  const options = { activityStore: activity, client, operationStore: store, policy: new ScopePolicy(config), verificationKey: directMessageVerificationKey(TOKEN), planKey: new Uint8Array(32).fill(4), clock: () => new Date(TIME), writeCoordinator: { async run<T>(_intent: unknown, operation: () => Promise<T>) { return operation() } } }
  return { root, store, entries, calls, state, client, options, config, service: new DirectMessageService(options), async cleanup() { await rm(root, { recursive: true, force: true }) } }
}

if (process.argv[2] === "--caption-worker") {
  globalThis.fetch = async () => { globalCalls++; throw new Error("Unexpected worker provider request") }
  await processWorker()
} else {

test("embed caption normalization is edit-only and preserves explicit empty and whitespace", () => {
  for (const content of ["", " \n\t ", "Replacement caption"]) {
    const normalized = normalizeDirectMessageChangeRequest(request(content))
    assert.equal(normalized.action, "edit")
    assert.deepEqual(normalized.action === "edit" && normalized.message, { kind: "embed-caption", content })
  }
  for (const action of ["send", "reply"]) assert.throws(() => normalizeDirectMessageChangeRequest({ ...request(), action, acknowledgeExpectedRecipientContact: true, ...(action === "reply" ? { replyToMessageId: REPLY } : {}) } as unknown as DirectMessageChangeRequest))
})

test("embed caption edits static and rich replies without replacing preserved embed or reply", async () => {
  for (const rich of [false, true]) for (const content of ["Replacement caption", "", "  \n  "]) {
    const initial = message(rich, true), h = await harness(initial)
    try {
      const value = request(content), plan = await h.service.plan(APP, BOT, value)
      assert.equal(plan.writeRequired, true)
      assert.deepEqual(plan.desired.message, { kind: "embed-caption", content })
      assert.equal(plan.current?.replyToMessageId, REPLY)
      assert.equal((await h.service.execute(APP, BOT, value, plan.digest)).status, "completed")
      assert.equal(h.state.writes, 1)
      assert.equal(h.state.message.content, content)
      assert.deepEqual(h.state.message.embeds, initial.embeds)
      assert.deepEqual(h.state.message.message_reference, initial.message_reference)
      assert.deepEqual(h.entries.map(entry => "stage" in entry ? entry.stage : null), ["reserved", "message-dispatched", "terminal"])
      const durable = await durableText(join(h.root, "operations.json"))
      assert.doesNotMatch(durable + JSON.stringify(h.entries), /private-image|Private embed title|Private bot label|Replacement caption|Original private caption|Private caption review/)
    } finally { await h.cleanup() }
  }
})

test("embed caption normalization rejects hidden selectors and invalid exact text without callbacks", () => {
  let callbacks = 0
  const base = request() as unknown as Record<string, unknown>
  const accessor = { ...base, message: { kind: "embed-caption", get content() { callbacks++; return "secret" } } }
  const proxy = new Proxy(base, { get() { callbacks++; throw new Error("PRIVATE_GETTER") }, getPrototypeOf() { callbacks++; throw new Error("PRIVATE_GETTER") } })
  for (const value of [accessor, proxy, { ...base, message: { kind: "embed-caption", content: undefined } }, { ...base, message: { kind: "embed-caption", content: "", embeds: [] } }, { ...base, message: { content: "" } }]) assert.throws(() => normalizeDirectMessageChangeRequest(value as unknown as DirectMessageChangeRequest))
  for (const content of ["x".repeat(2001), "\u0000", "\ud800", "https://caption.example.test", "@everyone", "<@&123>"]) assert.throws(() => normalizeDirectMessageChangeRequest(request(content)))
  assert.equal(callbacks, 0)
})

test("embed caption genuine no-op has no reservation, activity, or mutation", async () => {
  const h = await harness()
  try {
    const value = request(h.state.message.content), plan = await h.service.plan(APP, BOT, value)
    assert.equal(plan.writeRequired, false)
    assert.equal((await h.service.execute(APP, BOT, value, plan.digest)).status, "already-current")
    assert.equal(h.state.writes, 0)
    assert.deepEqual(h.entries, [])
    assert.equal(await h.store.getDirectMessage("direct-message-change", operationKeyHash("caption-operation-key")), undefined)
  } finally { await h.cleanup() }
})

test("embed caption requires exact scope, pinned identities, and owned ordinary embedded messages", async () => {
  const invalid: DiscordMessage[] = [
    { ...message(), embeds: [] }, { ...message(), author: { id: USER, bot: false } }, { ...message(), flags: 4 }, { ...message(), tts: true }, { ...message(), pinned: true }, { ...message(), attachments: [{ id: REPLY, filename: "private", size: 1 }] }, { ...message(), components: [{ type: 10, content: "Private component" }] }, { ...message(), poll: {} }, { ...message(), mentions: [{ id: USER }] }, { ...message(), timestamp: "invalid" }, { ...message(), channel_id: REPLY }, { ...message(true), embeds: [{ image: { url: "https://caption.example.test", unknown_field: true } }] }, { ...message(false, true), message_reference: { message_id: REPLY, channel_id: USER } },
  ] as DiscordMessage[]
  for (const current of invalid) {
    const h = await harness(current)
    try { await assert.rejects(h.service.plan(APP, BOT, request())); assert.equal(h.state.writes, 0); assert.deepEqual(h.entries, []) } finally { await h.cleanup() }
  }
  const h = await harness()
  try {
    await assert.rejects(h.service.plan("0900000000000000001", BOT, request()))
    assert.deepEqual(h.calls, [])
    revokeRecipient(h.config.directMessageUserIds)
    await assert.rejects(h.service.plan(APP, BOT, request()))
    assert.deepEqual(h.calls, [])
  } finally { await h.cleanup() }
})

test("embed caption complete before witness detects authored, provider, reply and edit-time drift", async () => {
  for (const change of [
    (value: DiscordMessage) => { value.embeds = [{ title: "Different private title" }] },
    (value: DiscordMessage) => { ((value.embeds![0] as Record<string, unknown>).image as Record<string, unknown>).width = 1 },
    (value: DiscordMessage) => { value.edited_timestamp = TIME },
    (value: DiscordMessage) => { value.message_reference = { message_id: USER, channel_id: CHANNEL } },
  ]) {
    const h = await harness(message(true, true))
    try { const value = request(), plan = await h.service.plan(APP, BOT, value); change(h.state.message); await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), DirectMessagePlanChangedError); assert.equal(h.state.writes, 0); assert.deepEqual(h.entries, []) } finally { await h.cleanup() }
  }
})

test("embed caption captures request, options and selected native ports before identity awaits", async () => {
  const h = await harness()
  try {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const original = h.client.getCurrentApplication
    h.client.getCurrentApplication = async (...args) => { await gate; return original(...args) }
    const value = request() as DirectMessageChangeRequest & { message: { content: string } }
    const pending = h.service.plan(APP, BOT, value)
    value.message.content = "Changed after capture"
    h.client.getDirectMessage = async () => { throw new Error("LATE_PORT") }
    h.client.editDirectEmbedCaptionMessage = async () => { throw new Error("LATE_PORT") }
    release()
    const plan = await pending
    assert.equal(plan.desired.message?.kind === "embed-caption" && plan.desired.message.content, "New private caption")
    assert.equal(h.state.writes, 0)
  } finally { await h.cleanup() }
})

test("embed caption rejects missing or accessor native ports and hostile options before I/O", async () => {
  for (const port of ["getDirectMessage", "editDirectEmbedCaptionMessage"]) for (const accessor of [false, true]) {
    const h = await harness(); let callbacks = 0
    try {
      if (accessor) Object.defineProperty(h.client, port, { configurable: true, get() { callbacks++; throw new Error("PRIVATE_PORT") } })
      else delete (h.client as unknown as Record<string, unknown>)[port]
      await assert.rejects(h.service.plan(APP, BOT, request()))
      assert.equal(callbacks, 0); assert.deepEqual(h.calls, [])
    } finally { await h.cleanup() }
  }
  const h = await harness(); let callbacks = 0
  try {
    await assert.rejects(h.service.plan(APP, BOT, request(), { get signal(): AbortSignal { callbacks++; throw new Error("PRIVATE_SIGNAL") } }))
    Object.defineProperty(Object.prototype, "signal", { configurable: true, get() { callbacks++; return AbortSignal.abort() } })
    try { await assert.rejects(h.service.plan(APP, BOT, request())) } finally { delete (Object.prototype as { signal?: unknown }).signal }
    await assert.rejects(h.service.execute(APP, BOT, request(), { toString() { callbacks++; return "hmac-sha256:" + "0".repeat(64) } } as unknown as string))
    assert.equal(callbacks, 0); assert.deepEqual(h.calls, [])
  } finally { await h.cleanup() }
})

test("embed caption rechecks policy, native cancellation and owned pending after LAST receipt await", async () => {
  for (const mode of ["policy", "abort", "receipt"] as const) {
    const h = await harness(), controller = new AbortController()
    try {
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      const get = h.store.getDirectMessage.bind(h.store)
      h.store.getDirectMessage = async (...args) => {
        const receipt = await get(...args)
        if (receipt?.status === "pending" && receipt.stage === "reserved") {
          if (mode === "policy") revokeRecipient(h.config.directMessageUserIds)
          if (mode === "abort") controller.abort(new Error("PRIVATE_CANCEL"))
          if (mode === "receipt") return { ...receipt, planDigest: "hmac-sha256:" + "0".repeat(64) }
        }
        return receipt
      }
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest, { signal: controller.signal }), DirectMessageExecutionError)
      assert.equal(h.state.writes, 0)
      const terminal = await get("direct-message-change", operationKeyHash("caption-operation-key"))
      assert.equal(terminal?.status, mode === "receipt" ? "pending" : "failed")
    } finally { await h.cleanup() }
  }
})

test("embed caption proves response and independent readback preservation without retries", async () => {
  for (const boundary of ["response", "readback"] as const) for (const field of ["content", "layout", "timestamp", "reference", "metadata"] as const) {
    const h = await harness(message(true, true))
    try {
      h.state[boundary] = value => {
        if (field === "content") value.content = "Wrong caption"
        if (field === "layout") value.embeds = [{ title: "Wrong embed" }]
        if (field === "timestamp") value.timestamp = "2026-11-24T00:00:01.000Z"
        if (field === "reference") value.message_reference = { message_id: USER, channel_id: CHANNEL }
        if (field === "metadata") value.embeds = [{ image: { url: "https://caption.example.test/private-image", width: -1 } }]
        return value
      }
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), DirectMessageExecutionError)
      assert.equal(h.state.writes, 1)
      assert.equal((await h.store.getDirectMessage("direct-message-change", operationKeyHash("caption-operation-key")))?.status, "uncertain")
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), DirectMessageOperationConflictError)
      assert.equal(h.state.writes, 1)
    } finally { await h.cleanup() }
  }
})

test("embed caption allows modeled provider enrichment while retaining exact authored layout", async () => {
  const h = await harness(message(true, true))
  try {
    h.state.response = value => { ((value.embeds![0] as Record<string, unknown>).image as Record<string, unknown>).width = 10; return value }
    h.state.readback = value => { ((value.embeds![0] as Record<string, unknown>).image as Record<string, unknown>).height = 20; return value }
    const value = request(), plan = await h.service.plan(APP, BOT, value)
    assert.equal((await h.service.execute(APP, BOT, value, plan.digest)).status, "completed")
  } finally { await h.cleanup() }
})

test("embed caption status classification and early callback errors remain private", async () => {
  for (const status of [400, 403, 408, 429, 500]) {
    const h = await harness()
    try {
      h.state.failure = new DiscordApiError({ status, code: 50013, method: "PATCH", route: "/private-url", message: "PRIVATE_PROVIDER_TEXT" })
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), error => { assert.ok(error instanceof DirectMessageExecutionError); assert.doesNotMatch(String(error) + JSON.stringify(error), /PRIVATE_PROVIDER_TEXT|private-url/); return true })
      assert.equal(h.state.writes, 1)
      assert.equal((await h.store.getDirectMessage("direct-message-change", operationKeyHash("caption-operation-key")))?.status, status === 400 || status === 403 ? "failed" : "uncertain")
    } finally { await h.cleanup() }
  }
  for (const method of ["getDirectMessage", "reserveDirectMessage"] as const) {
    const h = await harness()
    try {
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      h.store[method] = async () => { throw new Error("PRIVATE_JOURNAL_PATH") }
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), error => { assert.doesNotMatch(String(error) + JSON.stringify(error), /PRIVATE_JOURNAL_PATH/); return true })
      assert.equal(h.state.writes, 0)
    } finally { await h.cleanup() }
  }
})

test("embed caption token-keyed completed recovery binds caption, layout and reply with a new plan key", async () => {
  const h = await harness(message(true, true))
  try {
    const value = request(""), plan = await h.service.plan(APP, BOT, value)
    await h.service.execute(APP, BOT, value, plan.digest)
    const restarted = new DirectMessageService({ ...h.options, planKey: new Uint8Array(32).fill(21) })
    assert.equal((await restarted.verify(APP, BOT, value)).status, "verified")
    assert.equal((await restarted.execute(APP, BOT, value, plan.digest)).recovered, true)
    assert.equal(h.state.writes, 1)
    await assert.rejects(restarted.execute(APP, BOT, request("Other caption"), plan.digest), DirectMessageOperationConflictError)
    h.state.message.embeds = [{ title: "Changed retained layout" }]
    assert.equal((await restarted.verify(APP, BOT, value)).status, "blocked")
    const normal = normalizeDirectMessageChangeRequest(value)
    assert.notEqual(directMessageRequestDigest(directMessageVerificationKey(TOKEN), APP, BOT, normal), (await h.store.getDirectMessage("direct-message-change", operationKeyHash("caption-operation-key")))?.requestDigest)
    assert.equal(h.state.writes, 1)
  } finally { await h.cleanup() }
})

test("embed caption actual processes recover completed and quarantine uncertain outcomes without replay", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-caption-process-"))
  try {
    for (const rich of [false, true]) for (const outcome of ["completed", "uncertain"]) {
      const directory = join(root, `${rich ? "rich" : "static"}-${outcome}`)
      await mkdir(directory)
      const rows: { pid: number; phase: string; writes: number; status: string; recovered: boolean }[] = []
      for (const phase of ["write", "recover"]) {
        const child = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), "--caption-worker", directory, phase, outcome, String(rich)], { encoding: "utf8", timeout: 30_000 })
        assert.equal(child.status, 0, child.stderr + child.stdout)
        const line = child.stdout.split("\n").find(value => value.startsWith("CAPTION_WORKER="))
        assert.ok(line)
        rows.push(JSON.parse(line.slice("CAPTION_WORKER=".length)) as typeof rows[number])
      }
      assert.notEqual(rows[0]!.pid, rows[1]!.pid)
      assert.equal(rows[0]!.writes, 1)
      assert.equal(rows[1]!.writes, 0)
      assert.equal(rows[1]!.status, outcome === "completed" ? "completed" : "quarantined")
      assert.equal(rows[1]!.recovered, outcome === "completed")
      context.diagnostic(JSON.stringify({ rich, outcome, rows }))
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

}

async function processWorker(): Promise<void> {
  const [directory, phase, outcome, rich] = process.argv.slice(3)
  assert.ok(directory && phase && outcome)
  const h = await harness(message(rich === "true", true))
  try {
    const operations = join(directory, "operations"), activityFile = join(directory, "activity.jsonl")
    const store = new FileOperationStore(operations), activityStore = new JsonlActivityLog(activityFile), coordinator = new FileWriteCoordinator(join(directory, "coordination"), store)
    const service = new DirectMessageService({ ...h.options, operationStore: store, activityStore, writeCoordinator: coordinator, planKey: new Uint8Array(32).fill(phase === "write" ? 4 : 29) })
    const value = request("")
    let status: string, recovered = false
    if (phase === "write") {
      const plan = await service.plan(APP, BOT, value)
      await writeFile(join(directory, "digest.json"), JSON.stringify({ digest: plan.digest }))
      if (outcome === "uncertain") h.state.readback = () => { throw new Error("PRIVATE_PROCESS_READBACK") }
      try { status = (await service.execute(APP, BOT, value, plan.digest)).status } catch (error) { assert.equal(outcome, "uncertain"); assert.ok(error instanceof WriteCoordinationQuarantinedError, String(error)); status = "uncertain" }
      assert.equal(status, outcome)
      await writeFile(join(directory, "provider.json"), JSON.stringify(h.state.message))
    } else {
      h.state.message = JSON.parse(await readFile(join(directory, "provider.json"), "utf8")) as DiscordMessage
      const { digest } = JSON.parse(await readFile(join(directory, "digest.json"), "utf8")) as { digest: string }
      assert.equal((await service.verify(APP, BOT, value)).status, "verified")
      if (outcome === "completed") { const result = await service.execute(APP, BOT, value, digest); recovered = result.recovered; status = result.status }
      else {
        await assert.rejects(service.execute(APP, BOT, value, digest), DirectMessageOperationConflictError)
        await assert.rejects(coordinator.run({ kind: "direct-message-change", operationKeyHash: operationKeyHash("conflicting-caption-key"), planDigest: digest, targets: [writeResourceTarget("user", USER), writeResourceTarget("channel", CHANNEL), writeResourceTarget("message", MESSAGE)] }, async () => { throw new Error("Quarantine failed") }), WriteCoordinationQuarantinedError)
        status = "quarantined"
      }
    }
    const durable = await durableText(operations) + await durableText(join(directory, "coordination")) + await readFile(activityFile, "utf8")
    assert.doesNotMatch(durable, /private-image|Private embed title|Private bot label|Original private caption|Private caption review|PRIVATE_PROCESS_READBACK|"content"|"embeds"|"layout"|"reviewReason"|https?:/)
    assert.equal(globalCalls, 0)
    console.log("CAPTION_WORKER=" + JSON.stringify({ pid: process.pid, phase, writes: h.state.writes, status, recovered }))
  } finally { await h.cleanup() }
}
