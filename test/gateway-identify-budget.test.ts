import assert from "node:assert/strict"
import test from "node:test"

import { GATEWAY_DEFAULTS } from "../src/constants.js"
import type { GatewayBotDiscovery } from "../src/gateway-discovery.js"
import {
  GatewayIdentifyBudget,
  getProcessGatewayIdentifyBudget,
  type GatewayIdentifyScheduler,
} from "../src/gateway-identify-budget.js"

class Scheduler implements GatewayIdentifyScheduler {
  now = 0
  nextId = 0
  readonly jobs = new Map<number, { at: number; run: () => void }>()
  clearTimeout(id: unknown) { this.jobs.delete(id as number) }
  setTimeout(run: () => void, delay: number) {
    const id = ++this.nextId
    this.jobs.set(id, { at: this.now + delay, run })
    return id
  }
  runNext() {
    const next = [...this.jobs].sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
    if (!next) return false
    this.jobs.delete(next[0])
    this.now = next[1].at
    next[1].run()
    return true
  }
}

function discovery(remaining = 100, resetAfterMs = 60_000, maxConcurrency = 1): GatewayBotDiscovery {
  return { url: "wss://gateway.discord.gg/?v=10&encoding=json", shards: 4, sessionStartLimit: { total: 100, remaining, resetAfterMs, maxConcurrency } }
}

function fixture(options: { remaining?: number; resetAfterMs?: number; maxConcurrency?: number } = {}) {
  const scheduler = new Scheduler()
  const state = { discovery: discovery(options.remaining, options.resetAfterMs, options.maxConcurrency), calls: 0 }
  const budget = new GatewayIdentifyBudget({
    clock: () => scheduler.now,
    scheduler,
    initialDiscovery: state.discovery,
    async discoverGateway() { state.calls += 1; return structuredClone(state.discovery) },
  })
  const sent: Array<{ id: string; time: number }> = []
  const completed: boolean[] = []
  const failures: string[] = []
  function request(id: string, shardId = 0, willSend = true) {
    return budget.request({ shardId,
      send() { if (willSend) sent.push({ id, time: scheduler.now }); return willSend },
      onSent(value) { completed.push(value) },
      onFailure(value) { failures.push(value) },
    })
  }
  return { scheduler, state, budget, request, sent, completed, failures }
}

async function settle() { for (let index = 0; index < 12; index += 1) await Promise.resolve() }

test("shared Identify budget serializes distinct same-shard requests and admits independent buckets", () => {
  const target = fixture({ maxConcurrency: 2 })
  target.request("first")
  target.request("same-shard-second")
  target.request("other-bucket", 1)
  assert.deepEqual(target.sent, [{ id: "first", time: 0 }, { id: "other-bucket", time: 0 }])
  target.scheduler.runNext()
  assert.deepEqual(target.sent.at(-1), { id: "same-shard-second", time: 5_000 })
  assert.equal(target.budget.remaining, 97)
})

test("shared Identify budget cancels unsent requests without debit and charges before callbacks", () => {
  const target = fixture()
  target.request("unsent", 0, false)
  assert.equal(target.budget.remaining, 100)
  target.request("first")
  const cancel = target.request("canceled")
  target.request("survivor")
  cancel()
  target.scheduler.runNext()
  assert.deepEqual(target.sent.map(({ id }) => id), ["first", "survivor"])
  let callbackRemaining = -1
  target.budget.request({ shardId: 1, send: () => true, onSent() { callbackRemaining = target.budget.remaining; throw new Error("callback failed") }, onFailure() {} })
  target.scheduler.runNext()
  assert.equal(callbackRemaining, 97)
  assert.equal(target.budget.remaining, 97)
})

test("shared Identify budget does not refill debits from repeated same-window discovery", async () => {
  const target = fixture({ remaining: 2 })
  target.request("spent")
  target.state.discovery = discovery(100)
  await target.budget.discovery()
  assert.equal(target.budget.remaining, 1)
  target.state.discovery = discovery(0)
  await target.budget.discovery()
  assert.equal(target.budget.remaining, 0)
  target.request("denied", 1)
  target.scheduler.runNext()
  assert.deepEqual(target.failures, ["session-start-limit-exhausted"])
  assert.equal(target.sent.length, 1)
})

test("Gateway discovery admits reported starts without refilling or looping on zero reset", async () => {
  const target = fixture({ remaining: 2, resetAfterMs: 0 })
  target.request("first")
  await settle()
  assert.deepEqual(target.sent, [{ id: "first", time: 0 }])
  assert.equal(target.state.calls, 0)
  await target.budget.discovery()
  assert.equal(target.budget.remaining, 1)
  target.request("second")
  target.scheduler.runNext()
  assert.deepEqual(target.sent.at(-1), { id: "second", time: GATEWAY_DEFAULTS.identifyMinimumIntervalMs })
  target.state.discovery = discovery(2)
  await target.budget.discovery()
  assert.equal(target.budget.remaining, 0)
  target.request("denied")
  target.scheduler.runNext()
  await settle()
  assert.deepEqual(target.failures, ["session-start-limit-exhausted"])
})

test("a zero reset can establish a later timed window without replenishing local starts", async () => {
  const target = fixture({ remaining: 1, resetAfterMs: 0 })
  target.request("first")
  await settle()
  target.state.discovery = discovery(2, 1_000)
  await target.budget.discovery()
  assert.equal(target.budget.remaining, 0)
  target.scheduler.now = 1_001
  target.state.discovery = discovery(2)
  target.request("after-reset")
  await settle()
  assert.equal(target.budget.remaining, 2)
  target.scheduler.runNext()
  assert.deepEqual(target.sent.map(({ id }) => id), ["first", "after-reset"])
})

test("shared Identify budget requires fresh discovery after reset and retains bucket spacing", async () => {
  const target = fixture({ remaining: 1, resetAfterMs: 1_000 })
  target.request("first")
  target.scheduler.now = 1_001
  assert.equal(target.budget.remaining, 0)
  target.state.discovery = discovery(5)
  target.request("after-reset")
  assert.equal(target.sent.length, 1)
  await settle()
  assert.equal(target.state.calls, 1)
  assert.equal(target.budget.remaining, 5)
  target.scheduler.runNext()
  assert.deepEqual(target.sent.at(-1), { id: "after-reset", time: 5_000 })
  assert.equal(target.budget.remaining, 4)
})

test("shared Identify budget retains per-shard hourly limits across consumers and resets", async () => {
  const target = fixture({ resetAfterMs: 1_000_000 })
  for (let index = 0; index < GATEWAY_DEFAULTS.identifyBudget; index += 1) {
    target.request(String(index))
    if (index > 0) target.scheduler.runNext()
  }
  target.scheduler.now += 1_000_001
  target.state.discovery = discovery(100, 1_000_000)
  await target.budget.discovery()
  target.request("eleventh")
  assert.deepEqual(target.failures, ["identify-budget-exhausted"])
  assert.equal(target.sent.length, 10)
})

test("shared discovery serializes callers and one aborted waiter cannot cancel other consumers", async () => {
  const scheduler = new Scheduler()
  let resolve: (value: GatewayBotDiscovery) => void = () => undefined
  let calls = 0
  const budget = new GatewayIdentifyBudget({ clock: () => scheduler.now, scheduler,
    discoverGateway(options) { calls += 1; assert.ok(options.signal instanceof AbortSignal); return new Promise((done) => { resolve = done }) },
  })
  const controller = new AbortController()
  const canceled = budget.discovery({ signal: controller.signal })
  const survivor = budget.discovery()
  await settle()
  controller.abort()
  await assert.rejects(canceled, { name: "AbortError" })
  resolve(discovery(4))
  await survivor
  assert.equal(calls, 1)
  assert.equal(budget.remaining, 4)
})

test("shared Identify admission pauses during discovery and refuses incompatible live concurrency", async () => {
  const target = fixture()
  const release = target.budget.registerConsumer()
  target.state.discovery = discovery(100, 60_000, 2)
  await assert.rejects(() => target.budget.discovery(), /concurrency/u)
  target.request("blocked")
  assert.equal(target.sent.length, 0)
  release()
  await target.budget.discovery()
  assert.equal(target.budget.maxConcurrency, 2)
})

test("process Identify registry reuses one verified pair and rejects application bot mismatch", () => {
  const first = getProcessGatewayIdentifyBudget({ applicationId: "100000000000000091", botId: "200000000000000091", async discoverGateway() { return discovery() } })
  const second = getProcessGatewayIdentifyBudget({ applicationId: "100000000000000091", botId: "200000000000000091", async discoverGateway() { throw new Error("unselected factory") } })
  assert.equal(first, second)
  assert.throws(() => getProcessGatewayIdentifyBudget({ applicationId: "100000000000000091", botId: "200000000000000092", async discoverGateway() { return discovery() } }), /identity/u)
})


test("shared discovery aborts its provider after the last canceled waiter and fences late metadata", async () => {
  const scheduler = new Scheduler()
  const signals: AbortSignal[] = []
  const resolvers: Array<(value: GatewayBotDiscovery) => void> = []
  const budget = new GatewayIdentifyBudget({ clock: () => scheduler.now, scheduler,
    discoverGateway(options) { signals.push(options.signal!); return new Promise((resolve) => resolvers.push(resolve)) },
  })
  const controller = new AbortController()
  const pending = budget.discovery({ signal: controller.signal })
  await settle()
  controller.abort()
  assert.equal(signals[0]?.aborted, true)
  await assert.rejects(pending, { name: "AbortError" })
  const newer = budget.discovery()
  await settle()
  resolvers[0]!(discovery(99, 60_000, 2))
  await settle()
  assert.equal(budget.maxConcurrency, 0)
  assert.equal(budget.remaining, 0)
  resolvers[1]!(discovery(3))
  await newer
  assert.equal(budget.remaining, 3)
})

test("shared Identify reserves allowance against reentrant sends in another bucket", () => {
  const target = fixture({ remaining: 1, maxConcurrency: 2 })
  target.budget.request({ shardId: 0, send() { target.request("reentrant", 1); return true }, onSent() {}, onFailure() {} })
  assert.equal(target.budget.remaining, 0)
  assert.equal(target.sent.length, 0)
  assert.deepEqual(target.failures, ["session-start-limit-exhausted"])
})


test("implicit reset refresh survives an unrelated canceled discovery waiter", async () => {
  const scheduler = new Scheduler()
  let resolve: (value: GatewayBotDiscovery) => void = () => undefined
  let providerSignal: AbortSignal | undefined
  const budget = new GatewayIdentifyBudget({ clock: () => scheduler.now, scheduler, initialDiscovery: discovery(1, 1_000),
    discoverGateway(options) { providerSignal = options.signal; return new Promise((done) => { resolve = done }) },
  })
  budget.request({ shardId: 0, send: () => true, onSent() {}, onFailure() {} })
  scheduler.now = 1_001
  let sent = false
  budget.request({ shardId: 0, send() { sent = true; return true }, onSent() {}, onFailure() {} })
  const controller = new AbortController()
  const canceled = budget.discovery({ signal: controller.signal })
  await settle()
  controller.abort()
  await assert.rejects(canceled, { name: "AbortError" })
  assert.equal(providerSignal?.aborted, false)
  resolve(discovery(3))
  await settle()
  scheduler.runNext()
  assert.equal(sent, true)
  assert.equal(budget.remaining, 2)
})
