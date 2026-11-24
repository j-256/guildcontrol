import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import test, { after, before } from "node:test"

import { JsonlActivityLog, type ActivityEntry, type ActivityStore } from "../src/activity-log.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { ScopePolicy } from "../src/policy.js"
import type { ApplicationTagEvidence } from "../src/application-tags.js"
import { FileWriteCoordinator, type WriteCoordinator } from "../src/write-coordination.js"
import { ApplicationTagEvidenceError, ApplicationTagExecutionError, ApplicationTagOperationConflictError, ApplicationTagPlanChangedError, DiscordApiError, WriteCoordinationQuarantinedError } from "../src/errors.js"
import { loadFixtureConfig } from "./config-fixture.js"

const domain = await import(new URL("../src/application-tag-service.ts", import.meta.url).href).catch(() => null) as typeof import("../src/application-tag-service.js") | null
const APP = "900000000000000001"
const BOT = "900000000000000002"
const TIME = "2026-11-24T00:00:00.000Z"
const PRIVATE_TAG = "Private tag"
const REASON = "Private operator reason"
const priorFetch = globalThis.fetch
let networkCalls = 0
before(() => { globalThis.fetch = async () => { networkCalls++; throw new Error("Unexpected provider request") } })
after(() => { globalThis.fetch = priorFetch; assert.equal(networkCalls, 0) })

function request(tags: readonly string[] = ["Alpha", PRIVATE_TAG]) {
  return { acknowledgeGlobalApplicationChange: true as const, tags, operationKey: "application-tag-operation", reviewReason: REASON }
}

function normalize(value: unknown) {
  assert.equal(typeof domain?.normalizeApplicationTagChangeRequest, "function", "tag-set normalization must be implemented")
  return domain!.normalizeApplicationTagChangeRequest(value as Parameters<NonNullable<typeof domain>["normalizeApplicationTagChangeRequest"]>[0])
}

async function harness() {
  assert.equal(typeof domain?.ApplicationTagService, "function", "reviewed tag lifecycle must be implemented")
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-app-tags-"))
  const operationStore = new FileOperationStore(join(directory, "operations"))
  const entries: ActivityEntry[] = [], calls: string[] = []
  const state = { tags: ["Old tag"], coverage: "reported" as ApplicationTagEvidence["coverage"], writes: 0, denied: false, coordinates: 0, postReads: 0, failure: null as unknown, response: null as ((value: ApplicationTagEvidence) => unknown) | null, readback: null as ((value: ApplicationTagEvidence) => unknown) | null }
  const activityStore: ActivityStore = { async append(value) { entries.push(structuredClone(value)) }, async list() { return { file: "/synthetic/activity", entries, skippedLines: 0 } } }
  const policy = { assertApplicationTagAuditAllowed() { if (state.denied) throw new Error("PRIVATE_POLICY") }, assertApplicationTagChangeAllowed() { if (state.denied) throw new Error("PRIVATE_POLICY") } } as unknown as ScopePolicy
  const client = {
    async getCurrentApplicationTagEvidence() { calls.push("application"); const value = { applicationId: APP, botId: BOT, tags: state.coverage === "reported" ? [...state.tags] : null, coverage: state.coverage }; if (state.writes) { state.postReads++; if (state.readback) return state.readback(value) as ApplicationTagEvidence }; return value },
    async getCurrentUser() { calls.push("bot"); return { id: BOT, bot: true, username: "Private bot name" } },
    async modifyCurrentApplicationTags(input: { tags: readonly string[] }) { calls.push("patch"); assert.deepEqual(Object.keys(input), ["tags"]); state.writes++; if (state.failure) throw state.failure; state.tags = [...input.tags]; const value = { applicationId: APP, botId: BOT, tags: [...state.tags], coverage: "reported" as const }; return state.response ? state.response(value) as ApplicationTagEvidence : value },
  }
  const writeCoordinator: WriteCoordinator = { async run(_intent, operation) { state.coordinates++; return operation() } }
  const options = { activityStore, client, operationStore, policy, writeCoordinator, planKey: new Uint8Array(32).fill(9), clock: () => new Date(TIME), randomId: () => "application-tag-activity" }
  return { directory, operationStore, entries, calls, state, client, options, service: new domain!.ApplicationTagService(options), async cleanup() { await rm(directory, { recursive: true, force: true }) } }
}

async function durableText(directory: string): Promise<string> {
  const parts: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) parts.push(entry.isDirectory() ? await durableText(join(directory, entry.name)) : await readFile(join(directory, entry.name), "utf8"))
  return parts.join("\n")
}

if (process.argv[2] === "--application-tag-worker") {
  globalThis.fetch = async () => { networkCalls++; throw new Error("Unexpected worker provider request") }
  await processWorker()
} else {

test("application tag request is a canonical exact acknowledged membership set", () => {
  const normalized = normalize(request([PRIVATE_TAG, "Alpha"]))
  assert.deepEqual(normalized.tags, ["Alpha", PRIVATE_TAG])
  assert.equal(normalized.acknowledgeGlobalApplicationChange, true)
  assert.equal(Object.hasOwn(normalized, "operationKey"), false)
  assert.equal(normalized.reviewReason, REASON)
  assert.deepEqual(normalize(request([])).tags, [])
})

test("application tags retain exact strings and refuse hidden or incomplete selectors without callbacks", () => {
  let callbacks = 0
  for (const value of [
    { ...request(), tags: ["duplicate", "duplicate"] }, { ...request(), tags: [""] }, { ...request(), tags: [" "] }, { ...request(), tags: ["x".repeat(21)] }, { ...request(), tags: ["\ud800"] }, { ...request(), tags: ["bad\n"] }, { ...request(), tags: Array(1) }, { ...request(), tags: Array.from({ length: 6 }, (_, index) => String(index)) }, { ...request(), acknowledgeGlobalApplicationChange: false }, { ...request(), description: "Private description" }, { ...request(), reviewReason: "" }, { ...request(), tags: undefined },
    { ...request(), get tags() { callbacks++; return ["private"] } },
    new Proxy(request(), { get() { callbacks++; throw new Error("PRIVATE_PROXY") }, getPrototypeOf() { callbacks++; throw new Error("PRIVATE_PROXY") } }),
  ]) assert.throws(() => normalize(value))
  const exact = [" a ", "A", "a", "e\u0301", "é"]
  assert.deepEqual(new Set(normalize(request(exact)).tags), new Set(exact))
  Object.defineProperty(Object.prototype, "toJSON", { configurable: true, get() { callbacks++; throw new Error("PRIVATE_JSON") } })
  try { assert.throws(() => normalize(request())) } finally { delete (Object.prototype as { toJSON?: unknown }).toJSON }
  assert.equal(callbacks, 0)
})

test("application tags require canonical pinned identities, fresh bot identity and policy before I/O", async () => {
  const h = await harness()
  try {
    await assert.rejects(h.service.audit("0900000000000000001", BOT))
    assert.deepEqual(h.calls, [])
    h.state.denied = true
    await assert.rejects(h.service.audit(APP, BOT))
    await assert.rejects(h.service.plan(APP, BOT, request()))
    assert.deepEqual(h.calls, [])
    h.state.denied = false
    await assert.rejects(h.service.plan(APP, "900000000000000099", request()))
    h.client.getCurrentUser = async () => ({ id: BOT, bot: false, username: "private" })
    await assert.rejects(h.service.plan(APP, BOT, request()))
    assert.equal(h.state.writes, 0)
    assert.deepEqual(h.entries, [])
  } finally { await h.cleanup() }
})

test("application tag direct backend binds caller pins to the immutable configured policy pins", async () => {
  const h = await harness()
  try {
    const foreignApp = "900000000000000088", foreignBot = "900000000000000099"
    h.client.getCurrentApplicationTagEvidence = async () => { h.calls.push("foreign-application"); return { applicationId: foreignApp, botId: foreignBot, tags: [], coverage: "reported" } }
    h.client.getCurrentUser = async () => { h.calls.push("foreign-bot"); return { id: foreignBot, bot: true, username: "private" } }
    const policy = new ScopePolicy(loadFixtureConfig({ token: "synthetic-tag-token", capabilities: { applicationTagAudit: true, applicationTagChanges: true } }))
    const service = new domain!.ApplicationTagService({ ...h.options, policy })
    await assert.rejects(service.audit(foreignApp, foreignBot))
    await assert.rejects(service.plan(foreignApp, foreignBot, request()))
    await assert.rejects(service.execute(foreignApp, foreignBot, request(), "hmac-sha256:" + "0".repeat(64)))
    assert.deepEqual(h.calls, [])
    assert.deepEqual(h.entries, [])
  } finally { await h.cleanup() }
})

test("application tag no-op ignores provider order and never reserves or coordinates", async () => {
  const h = await harness()
  try {
    h.state.tags = [PRIVATE_TAG, "Alpha"]
    const value = request(), plan = await h.service.plan(APP, BOT, value)
    assert.equal(plan.writeRequired, false)
    assert.equal((await h.service.execute(APP, BOT, value, plan.digest)).status, "already-current")
    assert.equal(h.state.writes, 0)
    assert.equal(h.state.coordinates, 0)
    assert.deepEqual(h.entries, [])
    assert.equal(await h.operationStore.getApplication("application-tag-change", operationKeyHash(value.operationKey)), undefined)
  } finally { await h.cleanup() }
})

test("application tag explicit clearance requires reported empty response and independent readback", async () => {
  const h = await harness()
  try {
    const value = request([]), plan = await h.service.plan(APP, BOT, value)
    assert.equal(plan.diff.removed, 1)
    assert.equal((await h.service.execute(APP, BOT, value, plan.digest)).status, "completed")
    assert.deepEqual(h.state.tags, [])
    assert.equal(h.state.writes, 1)
    assert.equal(h.state.postReads, 1)
    await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), ApplicationTagOperationConflictError)
    assert.equal(h.state.writes, 1)
  } finally { await h.cleanup() }
})

test("application tag current-set changes invalidate process-keyed review before reservation", async () => {
  const h = await harness()
  try {
    const value = request(), plan = await h.service.plan(APP, BOT, value)
    h.state.tags.push("Drift")
    await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), ApplicationTagPlanChangedError)
    assert.equal(h.state.writes, 0)
    assert.deepEqual(h.entries, [])
  } finally { await h.cleanup() }
})

test("application tag request, evidence and all selected methods are captured before awaits", async () => {
  const h = await harness()
  try {
    const currentTags = ["Old tag"]
    h.client.getCurrentApplicationTagEvidence = async () => ({ applicationId: APP, botId: BOT, tags: currentTags, coverage: "reported" })
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    h.client.getCurrentUser = async () => { await gate; return { id: BOT, bot: true, username: "private" } }
    const value = request([PRIVATE_TAG]), pending = h.service.plan(APP, BOT, value)
    value.tags = ["Changed request"]
    value.reviewReason = "Changed reason"
    await Promise.resolve()
    currentTags.push("Late evidence mutation")
    h.client.getCurrentUser = async () => { throw new Error("LATE_PORT") }
    h.client.modifyCurrentApplicationTags = async () => { throw new Error("LATE_PORT") }
    release()
    const plan = await pending
    assert.deepEqual(plan.current, ["Old tag"])
    assert.deepEqual(plan.desired, [PRIVATE_TAG])
    assert.equal(plan.reviewReason, REASON)
  } finally { await h.cleanup() }
})

test("application tag admission never invokes selected getters, proxies or function metadata", async () => {
  for (const key of ["getCurrentApplicationTagEvidence", "getCurrentUser", "modifyCurrentApplicationTags"]) {
    const h = await harness(); let callbacks = 0
    try {
      Object.defineProperty(h.client, key, { configurable: true, get() { callbacks++; throw new Error("PRIVATE_METHOD") } })
      await assert.rejects(h.service.plan(APP, BOT, request()))
      assert.equal(callbacks, 0); assert.deepEqual(h.calls, [])
    } finally { await h.cleanup() }
  }
  const h = await harness(); let callbacks = 0
  try {
    const fn = h.client.getCurrentApplicationTagEvidence
    for (const key of ["name", "length"]) Object.defineProperty(fn, key, { configurable: true, get() { callbacks++; throw new Error("PRIVATE_METADATA") } })
    assert.equal((await h.service.audit(APP, BOT)).coverage, "reported")
    await assert.rejects(h.service.plan(APP, BOT, request(), { get signal(): AbortSignal { callbacks++; throw new Error("PRIVATE_SIGNAL") } }))
    Object.defineProperty(Object.prototype, "signal", { configurable: true, get() { callbacks++; return AbortSignal.abort() } })
    try { await assert.rejects(h.service.plan(APP, BOT, request())) } finally { delete (Object.prototype as { signal?: unknown }).signal }
    await assert.rejects(h.service.execute(APP, BOT, request(), { toString() { callbacks++; return "hmac-sha256:" + "0".repeat(64) } } as unknown as string))
    assert.equal(callbacks, 0)
  } finally { await h.cleanup() }
})

test("application tags recheck identity and current membership after pending activity", async () => {
  for (const mode of ["identity", "tags"] as const) {
    const h = await harness()
    try {
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      const append = h.options.activityStore.append
      h.options.activityStore.append = async entry => { await append(entry); if (entry.status === "pending") { if (mode === "tags") h.state.tags = ["Late tag"]; else h.client.getCurrentApplicationTagEvidence = async () => ({ applicationId: APP, botId: "900000000000000099", tags: h.state.tags, coverage: "reported" }) } }
      if (mode === "identity") {
        const read = h.client.getCurrentApplicationTagEvidence
        h.client.getCurrentApplicationTagEvidence = async () => { const current = await read(); return h.entries.length ? { ...current, botId: "900000000000000099" } : current }
      }
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), ApplicationTagExecutionError)
      assert.equal(h.state.writes, 0)
      assert.equal((await h.operationStore.getApplication("application-tag-change", operationKeyHash(value.operationKey)))?.status, "failed")
    } finally { await h.cleanup() }
  }
})

test("application tags enforce LAST receipt ownership, policy and cancellation before PATCH", async () => {
  for (const mode of ["receipt", "policy", "abort"] as const) {
    const h = await harness(), controller = new AbortController()
    try {
      const value = request(), plan = await h.service.plan(APP, BOT, value), get = h.operationStore.getApplication.bind(h.operationStore)
      h.operationStore.getApplication = async (...args) => {
        const stored = await get(...args)
        if (stored?.status === "pending") {
          if (mode === "receipt") return { ...stored, timestamp: "2026-11-24T00:00:01.000Z" }
          if (mode === "policy") h.state.denied = true
          if (mode === "abort") controller.abort(new Error("PRIVATE_ABORT"))
        }
        return stored
      }
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest, { signal: controller.signal }), ApplicationTagExecutionError)
      assert.equal(h.state.writes, 0)
      assert.equal((await get("application-tag-change", operationKeyHash(value.operationKey)))?.status, mode === "receipt" ? "pending" : "failed")
    } finally { await h.cleanup() }
  }
})

test("application tags require independent reported matching response and GET without rescue or retry", async () => {
  for (const boundary of ["response", "readback"] as const) for (const mode of ["omitted", "wrong", "identity", "null", "duplicate"] as const) {
    const h = await harness()
    try {
      h.state[boundary] = current => mode === "omitted" ? { ...current, coverage: "omitted", tags: null } : mode === "wrong" ? { ...current, tags: ["Wrong"] } : mode === "identity" ? { ...current, applicationId: "900000000000000099" } : mode === "null" ? { ...current, tags: null } : { ...current, tags: [PRIVATE_TAG, PRIVATE_TAG] }
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), ApplicationTagExecutionError)
      assert.equal(h.state.writes, 1)
      assert.equal(h.state.postReads, boundary === "response" ? 0 : 1)
      assert.equal((await h.operationStore.getApplication("application-tag-change", operationKeyHash(value.operationKey)))?.status, "uncertain")
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), ApplicationTagOperationConflictError)
      assert.equal(h.state.writes, 1)
    } finally { await h.cleanup() }
  }
})

test("application tags ignore provider reordering for exact response and independent membership proof", async () => {
  const h = await harness()
  try {
    h.state.response = value => ({ ...value, tags: [...value.tags!].reverse() })
    h.state.readback = value => ({ ...value, tags: [...value.tags!].reverse() })
    const value = request(), plan = await h.service.plan(APP, BOT, value)
    assert.equal((await h.service.execute(APP, BOT, value, plan.digest)).status, "completed")
  } finally { await h.cleanup() }
})

test("application tag numeric refusal and indeterminate failures stay private and one-shot", async () => {
  for (const status of [400, 403, 408, 429, 500]) {
    const h = await harness()
    try {
      h.state.failure = new DiscordApiError({ status, code: 50013, method: "PATCH", route: "/PRIVATE_ROUTE", message: "PRIVATE_PROVIDER_URL" })
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), error => { assert.ok(error instanceof ApplicationTagExecutionError); assert.doesNotMatch(String(error) + JSON.stringify(error), /PRIVATE_ROUTE|PRIVATE_PROVIDER_URL|Private tag|Old tag/); return true })
      assert.equal((await h.operationStore.getApplication("application-tag-change", operationKeyHash(value.operationKey)))?.status, status === 400 || status === 403 ? "failed" : "uncertain")
      assert.equal(h.state.writes, 1)
    } finally { await h.cleanup() }
  }
})

test("application tag acknowledged PATCH with a definite readback refusal remains uncertain", async () => {
  for (const status of [400, 403]) {
    const h = await harness()
    try {
      h.state.readback = () => { throw new DiscordApiError({ status, code: 50013, method: "GET", route: "/PRIVATE_READBACK", message: "PRIVATE_READBACK_URL" }) }
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), error => {
        assert.ok(error instanceof ApplicationTagExecutionError)
        assert.equal((error.result as { status: string }).status, "uncertain")
        assert.doesNotMatch(String(error) + JSON.stringify(error), /PRIVATE_READBACK|Private tag|Old tag/)
        return true
      })
      const stored = await h.operationStore.getApplication("application-tag-change", operationKeyHash(value.operationKey))
      assert.equal(stored?.status, "uncertain")
      assert.equal(stored?.resourceId, APP)
      assert.deepEqual(h.entries.map(entry => entry.status), ["pending", "uncertain"])
      assert.deepEqual(h.state.tags, ["Alpha", PRIVATE_TAG])
      assert.equal(h.state.writes, 1)
      assert.equal(h.state.postReads, 1)
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), ApplicationTagOperationConflictError)
      assert.equal(h.state.writes, 1)
    } finally { await h.cleanup() }
  }
})

test("application tag acknowledged PATCH with HTTP readback refusal quarantines the real application collection", async () => {
  const h = await harness()
  try {
    const coordinator = new FileWriteCoordinator(join(h.directory, "coordination"), h.operationStore)
    const service = new domain!.ApplicationTagService({ ...h.options, writeCoordinator: coordinator })
    h.state.readback = () => { throw new DiscordApiError({ status: 403, code: 50013, method: "GET", route: "/PRIVATE_READBACK", message: "PRIVATE_READBACK_URL" }) }
    const value = request(), plan = await service.plan(APP, BOT, value)
    await assert.rejects(service.execute(APP, BOT, value, plan.digest), WriteCoordinationQuarantinedError)
    const stored = await h.operationStore.getApplication("application-tag-change", operationKeyHash(value.operationKey))
    assert.equal(stored?.status, "uncertain")
    assert.equal(stored?.resourceId, APP)
    const claims = (await coordinator.list()).claims
    assert.equal(claims.length, 1)
    assert.equal(claims[0]?.receiptState, "uncertain")
    assert.equal(claims[0]?.state, "review-required")
    assert.equal(h.state.postReads, 1)
    h.state.readback = null
    const fresh = { ...request(["Other tag"]), operationKey: "fresh-after-readback-refusal" }, freshPlan = await service.plan(APP, BOT, fresh)
    await assert.rejects(service.execute(APP, BOT, fresh, freshPlan.digest), WriteCoordinationQuarantinedError)
    assert.equal(h.state.writes, 1)
    assert.doesNotMatch(await durableText(h.directory) + JSON.stringify(h.entries), /Private tag|Old tag|Private operator reason|PRIVATE_READBACK|"tags"|"reviewReason"/)
  } finally { await h.cleanup() }
})

test("application tag callback errors and admitted-error poisoning cannot escape through public failures", async () => {
  for (const method of ["getApplication", "reserveApplication"] as const) {
    const h = await harness()
    try {
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      h.operationStore[method] = async () => { throw new Error("PRIVATE_JOURNAL_PATH") }
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), error => { assert.doesNotMatch(String(error) + JSON.stringify(error), /PRIVATE_JOURNAL_PATH/); return true })
      assert.equal(h.state.writes, 0)
    } finally { await h.cleanup() }
  }
  const h = await harness()
  try {
    h.state.failure = new Error("PRIVATE_NATIVE")
    h.options.writeCoordinator.run = async (_intent, operation) => { try { return await operation() } catch (error) { assert.ok(error instanceof ApplicationTagExecutionError); Object.assign(error, { message: "PRIVATE_POISON", result: { private: "PRIVATE_POISON" }, extra: "PRIVATE_POISON" }); throw error } }
    const value = request(), plan = await h.service.plan(APP, BOT, value)
    await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), error => { assert.ok(error instanceof ApplicationTagExecutionError); assert.doesNotMatch(String(error) + JSON.stringify(error), /PRIVATE_POISON|PRIVATE_NATIVE/); assert.equal((error.result as { status: string }).status, "uncertain"); return true })
  } finally { await h.cleanup() }
})

test("application tag boundary refuses forged typed errors and proxy failures without reading private fields", async () => {
  let callbacks = 0
  const poisoned = new ApplicationTagExecutionError({ private: "PRIVATE_FORGED_RESULT" })
  Object.assign(poisoned, { message: "PRIVATE_FORGED_MESSAGE", extra: "PRIVATE_FORGED_EXTRA" })
  const prototypeOnly = Object.assign(Object.create(ApplicationTagOperationConflictError.prototype) as object, { message: "PRIVATE_FORGED_MESSAGE", receipt: { private: "PRIVATE_FORGED_RECEIPT" } })
  const proxy = new Proxy({}, { get() { callbacks++; throw new Error("PRIVATE_PROXY") }, getPrototypeOf() { callbacks++; throw new Error("PRIVATE_PROXY") } })
  for (const failure of [poisoned, prototypeOnly, proxy]) {
    const h = await harness()
    try {
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      h.operationStore.getApplication = async () => { throw failure }
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), error => { assert.ok(error instanceof ApplicationTagEvidenceError); assert.doesNotMatch(String(error) + JSON.stringify(error), /PRIVATE_FORGED|PRIVATE_PROXY/); return true })
      assert.equal(h.state.writes, 0)
    } finally { await h.cleanup() }
  }
  assert.equal(callbacks, 0)
})

test("application tag postdispatch ownership ambiguity leaves pending instead of settling an unowned record", async () => {
  const h = await harness()
  try {
    const value = request(), plan = await h.service.plan(APP, BOT, value), get = h.operationStore.getApplication.bind(h.operationStore)
    h.operationStore.getApplication = async (...args) => { const stored = await get(...args); return stored && h.state.writes ? { ...stored, timestamp: "2026-11-24T00:00:01.000Z" } : stored }
    await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), error => { assert.ok(error instanceof ApplicationTagExecutionError); assert.equal((error.result as { ownershipLost: boolean }).ownershipLost, true); return true })
    assert.equal(h.state.writes, 1)
    assert.equal((await get("application-tag-change", operationKeyHash(value.operationKey)))?.status, "pending")
    assert.deepEqual(h.entries.map(entry => entry.status), ["pending"])
  } finally { await h.cleanup() }
})

test("application tag terminal storage and activity failures retain the standard completion boundary", async () => {
  for (const mode of ["receipt", "activity"] as const) {
    const h = await harness()
    try {
      const value = request(), plan = await h.service.plan(APP, BOT, value)
      if (mode === "receipt") h.operationStore.finishApplication = async () => { throw new Error("PRIVATE_RECEIPT") }
      else { const append = h.options.activityStore.append; h.options.activityStore.append = async entry => { if (entry.status === "completed") throw new Error("PRIVATE_ACTIVITY"); await append(entry) } }
      await assert.rejects(h.service.execute(APP, BOT, value, plan.digest), error => { assert.ok(error instanceof ApplicationTagExecutionError); assert.equal((error.result as { status: string }).status, mode === "receipt" ? "completed-operation-record-failed" : "completed-activity-record-failed"); assert.doesNotMatch(JSON.stringify(error), /PRIVATE_RECEIPT|PRIVATE_ACTIVITY/); return true })
      assert.equal(h.state.writes, 1)
      assert.equal((await h.operationStore.getApplication("application-tag-change", operationKeyHash(value.operationKey)))?.status, mode === "receipt" ? "pending" : "completed")
    } finally { await h.cleanup() }
  }
})

test("application tag default plan key supports the actual crypto randomBytes output", async () => {
  const h = await harness()
  try {
    const options = { ...h.options }
    Reflect.deleteProperty(options, "planKey")
    const service = new domain!.ApplicationTagService(options)
    assert.equal((await service.audit(APP, BOT)).coverage, "reported")
  } finally { await h.cleanup() }
})

test("application tag plan key uses a native immutable byte copy with no caller getters", async () => {
  const h = await harness(); let callbacks = 0
  try {
    const key = new Uint8Array(32).fill(3)
    Object.defineProperty(key, "length", { get() { callbacks++; throw new Error("PRIVATE_KEY") } })
    Object.defineProperty(key, Symbol.iterator, { get() { callbacks++; throw new Error("PRIVATE_KEY") } })
    const service = new domain!.ApplicationTagService({ ...h.options, planKey: key })
    const value = request(), before = await service.plan(APP, BOT, value)
    key.fill(7)
    assert.equal((await service.plan(APP, BOT, value)).digest, before.digest)
    assert.equal(callbacks, 0)
    assert.throws(() => new domain!.ApplicationTagService({ ...h.options, planKey: new Proxy(new Uint8Array(32), {}) }), ApplicationTagEvidenceError)
    for (const invalid of [new Uint8Array(31), new Uint8Array(33), new Uint8Array(new SharedArrayBuffer(32)), Buffer.from(new SharedArrayBuffer(32))]) assert.throws(() => new domain!.ApplicationTagService({ ...h.options, planKey: invalid }), ApplicationTagEvidenceError)
    assert.equal((await new domain!.ApplicationTagService({ ...h.options, planKey: Buffer.alloc(32) }).audit(APP, BOT)).coverage, "reported")
  } finally { await h.cleanup() }
})

test("application tag actual processes refuse completed replay and preserve uncertain collection quarantine", async context => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-app-tag-process-"))
  try {
    for (const outcome of ["completed", "uncertain"]) {
      const directory = join(root, outcome); await mkdir(directory)
      const rows: { pid: number; phase: string; writes: number; status: string }[] = []
      for (const phase of ["write", "restart"]) {
        const child = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), "--application-tag-worker", directory, phase, outcome], { encoding: "utf8", timeout: 30_000 })
        assert.equal(child.status, 0, child.stderr + child.stdout)
        const line = child.stdout.split("\n").find(value => value.startsWith("APPLICATION_TAG_WORKER=")); assert.ok(line)
        rows.push(JSON.parse(line.slice("APPLICATION_TAG_WORKER=".length)) as typeof rows[number])
      }
      assert.notEqual(rows[0]!.pid, rows[1]!.pid)
      assert.equal(rows[0]!.writes, 1); assert.equal(rows[1]!.writes, 0)
      assert.equal(rows[1]!.status, outcome === "completed" ? "completed-replay-refused" : "collection-quarantined")
      context.diagnostic(JSON.stringify({ outcome, rows }))
    }
  } finally { await rm(root, { recursive: true, force: true }) }
})

test("application tag audit preserves omission and reviewed replacement proves both response and GET", async () => {
  const h = await harness()
  try {
    assert.deepEqual((await h.service.audit(APP, BOT)).tags, ["Old tag"])
    h.state.coverage = "omitted"
    const audit = await h.service.audit(APP, BOT)
    assert.equal(audit.tags, null)
    assert.equal(audit.coverage, "omitted")
    await assert.rejects(h.service.plan(APP, BOT, request()))
    h.state.coverage = "reported"
    const value = request(), plan = await h.service.plan(APP, BOT, value)
    assert.deepEqual({ ...plan.diff }, { added: 2, removed: 1, unchanged: 0 })
    assert.equal(plan.writeRequired, true)
    const result = await h.service.execute(APP, BOT, value, plan.digest)
    assert.equal(result.status, "completed")
    assert.deepEqual(result.observed, ["Alpha", PRIVATE_TAG])
    assert.equal(h.state.writes, 1)
    assert.deepEqual(h.entries.map(entry => entry.status), ["pending", "completed"])
    assert.doesNotMatch(await durableText(h.directory) + JSON.stringify(h.entries), /Private tag|Old tag|Private operator reason|"tags"|"reviewReason"/)
  } finally { await h.cleanup() }
})

}

async function processWorker(): Promise<void> {
  const [directory, phase, outcome] = process.argv.slice(3)
  assert.ok(directory && phase && outcome)
  const h = await harness()
  try {
    const operations = join(directory, "operations"), activityFile = join(directory, "activity.jsonl"), store = new FileOperationStore(operations), activityStore = new JsonlActivityLog(activityFile), coordinator = new FileWriteCoordinator(join(directory, "coordination"), store)
    const policy = new ScopePolicy(loadFixtureConfig({ token: "synthetic-tag-token", capabilities: { applicationTagAudit: true, applicationTagChanges: true } }))
    const service = new domain!.ApplicationTagService({ ...h.options, policy, operationStore: store, activityStore, writeCoordinator: coordinator, planKey: new Uint8Array(32).fill(phase === "write" ? 9 : 29) })
    const value = request(); let status: string
    if (phase === "write") {
      const plan = await service.plan(APP, BOT, value)
      await writeFile(join(directory, "digest.json"), JSON.stringify({ digest: plan.digest }))
      if (outcome === "uncertain") h.state.readback = () => { throw new Error("PRIVATE_PROCESS_READBACK") }
      try { status = (await service.execute(APP, BOT, value, plan.digest)).status } catch (error) { assert.equal(outcome, "uncertain"); assert.ok(error instanceof WriteCoordinationQuarantinedError, String(error)); status = "uncertain" }
      assert.equal(status, outcome)
      await writeFile(join(directory, "provider.json"), JSON.stringify(h.state.tags))
    } else {
      h.state.tags = JSON.parse(await readFile(join(directory, "provider.json"), "utf8")) as string[]
      const { digest } = JSON.parse(await readFile(join(directory, "digest.json"), "utf8")) as { digest: string }
      assert.deepEqual((await service.audit(APP, BOT)).tags, ["Alpha", PRIVATE_TAG])
      await assert.rejects(service.execute(APP, BOT, value, digest), ApplicationTagOperationConflictError)
      if (outcome === "uncertain") {
        const fresh = { ...request(["Other tag"]), operationKey: "fresh-after-restart" }, plan = await service.plan(APP, BOT, fresh)
        await assert.rejects(service.execute(APP, BOT, fresh, plan.digest), WriteCoordinationQuarantinedError)
        status = "collection-quarantined"
      } else { assert.equal((await coordinator.list()).claims.length, 0); status = "completed-replay-refused" }
    }
    const durable = await durableText(operations) + await durableText(join(directory, "coordination")) + await readFile(activityFile, "utf8")
    assert.doesNotMatch(durable, /Private tag|Old tag|Private operator reason|PRIVATE_PROCESS_READBACK|"tags"|"reviewReason"|"username"|https?:/)
    assert.equal(networkCalls, 0)
    console.log("APPLICATION_TAG_WORKER=" + JSON.stringify({ pid: process.pid, phase, writes: h.state.writes, status }))
  } finally { await h.cleanup() }
}
