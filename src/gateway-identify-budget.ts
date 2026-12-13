import { DISCORD_SNOWFLAKE_MAX, DISCORD_SNOWFLAKE_PATTERN, GATEWAY_DEFAULTS } from "./constants.js"
import { validateGatewayBotDiscovery, type GatewayBotDiscovery } from "./gateway-discovery.js"
import type { RequestOptions } from "./types.js"

export type GatewayIdentifyFailureCategory = "identify-budget-exhausted" | "session-start-limit-exhausted"
export interface GatewayIdentifyScheduler {
  clearTimeout(handle: unknown): void
  setTimeout(handler: () => void, milliseconds: number): unknown
}
export interface GatewayIdentifyBudgetOptions {
  clock?: () => number
  discoverGateway?: (options: RequestOptions) => Promise<GatewayBotDiscovery>
  initialDiscovery?: GatewayBotDiscovery
  maxConcurrency?: number
  remaining?: number
  scheduler?: GatewayIdentifyScheduler
}
export interface GatewayIdentifyBudgetRequest {
  shardId: number
  send: () => boolean
  onSent: (sent: boolean) => void
  onFailure: (category: GatewayIdentifyFailureCategory) => void
}
interface Entry extends GatewayIdentifyBudgetRequest { active: boolean }
interface Queue { entries: Entry[]; nextAt: number; timer?: unknown }
interface DiscoveryRefresh {
  controller: AbortController
  promise: Promise<GatewayBotDiscovery>
  waiters: number
  settled: boolean
  abandoned: boolean
}
const DEFAULT_SCHEDULER: GatewayIdentifyScheduler = {
  clearTimeout(handle) { clearTimeout(handle as ReturnType<typeof setTimeout>) },
  setTimeout(handler, milliseconds) { return setTimeout(handler, milliseconds) },
}

export class GatewayIdentifyBudgetEvidenceError extends Error {
  override name = "GatewayIdentifyBudgetEvidenceError"
}

export class GatewayIdentifyBudget {
  readonly #clock: () => number
  readonly #scheduler: GatewayIdentifyScheduler
  readonly #discover: GatewayIdentifyBudgetOptions["discoverGateway"]
  readonly #queues = new Map<number, Queue>()
  readonly #processing = new Set<number>()
  readonly #histories = new Map<number, number[]>()
  #consumers = 0
  #remaining = 0
  #maxConcurrency = 0
  #resetAt = Number.POSITIVE_INFINITY
  #initialized = false
  #incompatible = false
  #refreshing: DiscoveryRefresh | undefined

  constructor(options: GatewayIdentifyBudgetOptions) {
    this.#clock = options.clock ?? (() => performance.now())
    this.#scheduler = options.scheduler ?? DEFAULT_SCHEDULER
    this.#discover = options.discoverGateway
    if (typeof this.#clock !== "function" || typeof this.#scheduler.setTimeout !== "function"
      || typeof this.#scheduler.clearTimeout !== "function" || options.discoverGateway !== undefined && typeof options.discoverGateway !== "function") {
      throw new RangeError("Gateway Identify budget options are invalid")
    }
    if (options.initialDiscovery) this.#apply(validateGatewayBotDiscovery(options.initialDiscovery), this.#now(), this.#now())
    else if (options.maxConcurrency !== undefined || options.remaining !== undefined) {
      if (!Number.isSafeInteger(options.maxConcurrency) || options.maxConcurrency! < 1
        || !Number.isSafeInteger(options.remaining) || options.remaining! < 0) throw new RangeError("Gateway Identify budget options are invalid")
      this.#maxConcurrency = options.maxConcurrency!
      this.#remaining = options.remaining!
      this.#initialized = true
    }
  }

  get remaining(): number { return this.#remaining }
  get maxConcurrency(): number { return this.#maxConcurrency }

  registerConsumer(): () => void {
    this.#consumers += 1
    let active = true
    return () => {
      if (!active) return
      active = false
      this.#consumers -= 1
      this.clearIdleTimers()
    }
  }

  clearIdleTimers(): void {
    for (const queue of this.#queues.values()) {
      if (queue.entries.length === 0 && queue.timer !== undefined) {
        this.#scheduler.clearTimeout(queue.timer)
        delete queue.timer
      }
    }
  }

  async discovery(options: RequestOptions = {}): Promise<GatewayBotDiscovery> {
    options.signal?.throwIfAborted()
    if (!this.#refreshing) {
      if (!this.#discover) throw new GatewayIdentifyBudgetEvidenceError("Gateway Identify discovery is unavailable")
      const started = this.#now()
      const refresh: DiscoveryRefresh = {
        controller: new AbortController(), promise: Promise.resolve(undefined as unknown as GatewayBotDiscovery),
        waiters: 0, settled: false, abandoned: false,
      }
      let succeeded = false
      refresh.promise = Promise.resolve().then(() => {
        refresh.controller.signal.throwIfAborted()
        return this.#discover!({ signal: refresh.controller.signal })
      }).then((raw) => {
        refresh.controller.signal.throwIfAborted()
        const result = validateGatewayBotDiscovery(raw)
        this.#apply(result, started, this.#now())
        succeeded = true
        return result
      }).finally(() => {
        refresh.settled = true
        if (this.#refreshing !== refresh) return
        this.#refreshing = undefined
        if (succeeded && this.#now() < this.#resetAt) this.#processAll()
        else this.#failAll("session-start-limit-exhausted")
      })
      this.#refreshing = refresh
    }
    const refresh = this.#refreshing
    refresh.waiters += 1
    const signal = options.signal
    let abort: () => void = () => undefined
    let released = false
    const release = () => {
      if (released) return
      released = true
      refresh.waiters -= 1
      this.#abortUnobservedRefresh(refresh)
    }
    try {
      if (!signal) return structuredClone(await refresh.promise)
      const aborted = new Promise<never>((_resolve, reject) => {
        abort = () => { release(); reject(signal.reason) }
        signal.addEventListener("abort", abort, { once: true })
        if (signal.aborted) abort()
      })
      return structuredClone(await Promise.race([refresh.promise, aborted]))
    } finally {
      signal?.removeEventListener("abort", abort)
      release()
    }
  }

  #abortUnobservedRefresh(refresh = this.#refreshing): void {
    if (!refresh || refresh.settled || refresh.abandoned || refresh.waiters > 0
      || [...this.#queues.values()].some((queue) => queue.entries.length > 0)) return
    refresh.abandoned = true
    if (this.#refreshing === refresh) this.#refreshing = undefined
    refresh.controller.abort()
  }

  request(options: GatewayIdentifyBudgetRequest): () => void {
    if (!Number.isSafeInteger(options.shardId) || options.shardId < 0 || typeof options.send !== "function"
      || typeof options.onSent !== "function" || typeof options.onFailure !== "function") throw new RangeError("Gateway Identify budget request is invalid")
    if (!this.#initialized) {
      throw new GatewayIdentifyBudgetEvidenceError("Gateway Identify requires successful discovery before requests")
    }
    const key = options.shardId % this.#maxConcurrency
    let queue = this.#queues.get(key)
    if (!queue) { queue = { entries: [], nextAt: Number.NEGATIVE_INFINITY }; this.#queues.set(key, queue) }
    const entry: Entry = { ...options, active: true }
    queue.entries.push(entry)
    this.#process(key)
    return () => {
      if (!entry.active) return
      entry.active = false
      const index = queue.entries.indexOf(entry)
      if (index >= 0) queue.entries.splice(index, 1)
      this.#process(key)
      this.#abortUnobservedRefresh()
    }
  }

  #now(): number {
    const now = this.#clock()
    if (!Number.isFinite(now)) throw new GatewayIdentifyBudgetEvidenceError("Gateway Identify clock is invalid")
    return now
  }

  #apply(result: GatewayBotDiscovery, started: number, received: number): void {
    const observed = result.sessionStartLimit
    if (this.#initialized && (this.#incompatible || observed.maxConcurrency !== this.#maxConcurrency)) {
      if (this.#consumers > 0 || [...this.#queues.values()].some((queue) => queue.entries.length > 0 || queue.nextAt > received)) {
        this.#incompatible = true
        throw new GatewayIdentifyBudgetEvidenceError("Gateway Identify concurrency changed while consumers are active")
      }
      this.clearIdleTimers()
      this.#queues.clear()
    }
    // Discord can report a positive allowance with reset_after zero
    // Spend only the observed allowance until a timed window establishes a reset
    const untimed = observed.resetAfterMs === 0 && observed.remaining > 0
    const expired = this.#initialized && started >= this.#resetAt
    if (!this.#initialized || expired) {
      this.#remaining = observed.remaining
      this.#resetAt = untimed ? Number.POSITIVE_INFINITY : received + observed.resetAfterMs
    } else {
      this.#remaining = Math.min(this.#remaining, observed.remaining)
      if (observed.resetAfterMs > 0 && received < this.#resetAt) {
        const deadline = received + observed.resetAfterMs
        this.#resetAt = Number.isFinite(this.#resetAt) ? Math.max(this.#resetAt, deadline) : deadline
      }
    }
    this.#maxConcurrency = observed.maxConcurrency
    this.#initialized = true
    this.#incompatible = false
  }

  #processAll(): void { for (const key of this.#queues.keys()) this.#process(key) }

  #finish(queue: Queue, entry: Entry, category?: GatewayIdentifyFailureCategory, sent?: boolean): void {
    const index = queue.entries.indexOf(entry)
    if (index >= 0) queue.entries.splice(index, 1)
    entry.active = false
    try { if (category) entry.onFailure(category); else entry.onSent(sent === true) } catch {}
  }

  #failAll(category: GatewayIdentifyFailureCategory): void {
    for (const queue of this.#queues.values()) {
      for (const entry of [...queue.entries]) this.#finish(queue, entry, category)
    }
    this.clearIdleTimers()
  }

  #process(key: number): void {
    if (this.#processing.has(key) || this.#refreshing) return
    const queue = this.#queues.get(key)
    if (!queue || queue.timer !== undefined) return
    this.#processing.add(key)
    try {
      while (queue.entries.length > 0) {
        const entry = queue.entries[0]!
        let now: number
        try { now = this.#now() } catch { this.#finish(queue, entry, "identify-budget-exhausted"); continue }
        if (this.#incompatible) { this.#finish(queue, entry, "session-start-limit-exhausted"); continue }
        if (now >= this.#resetAt) {
          void this.discovery().catch(() => this.#failAll("session-start-limit-exhausted"))
          return
        }
        const delay = Math.max(0, queue.nextAt - now)
        if (delay > 0) {
          queue.timer = this.#scheduler.setTimeout(() => { delete queue.timer; this.#process(key) }, delay)
          return
        }
        const history = this.#histories.get(entry.shardId) ?? []
        const cutoff = now - GATEWAY_DEFAULTS.identifyBudgetWindowMs
        while (history[0] !== undefined && history[0] < cutoff) history.shift()
        if (history.length >= GATEWAY_DEFAULTS.identifyBudget) { this.#finish(queue, entry, "identify-budget-exhausted"); continue }
        if (this.#remaining < 1) { this.#finish(queue, entry, "session-start-limit-exhausted"); continue }
        this.#remaining -= 1
        let sent = false
        try { sent = entry.send() === true } catch {}
        if (sent) {
          history.push(now)
          this.#histories.set(entry.shardId, history)
          queue.nextAt = now + GATEWAY_DEFAULTS.identifyMinimumIntervalMs
        } else this.#remaining += 1
        this.#finish(queue, entry, undefined, sent)
      }
    } finally { this.#processing.delete(key) }
  }
}

const PROCESS_BUDGETS = new Map<string, { botId: string; budget: GatewayIdentifyBudget }>()
export function getProcessGatewayIdentifyBudget(options: {
  applicationId: string
  botId: string
  discoverGateway: NonNullable<GatewayIdentifyBudgetOptions["discoverGateway"]>
}): GatewayIdentifyBudget {
  for (const id of [options.applicationId, options.botId]) {
    if (typeof id !== "string" || !DISCORD_SNOWFLAKE_PATTERN.test(id) || BigInt(id) < 1n || BigInt(id) > DISCORD_SNOWFLAKE_MAX) throw new RangeError("Gateway Identify registry identity is invalid")
  }
  const existing = PROCESS_BUDGETS.get(options.applicationId)
  if (existing) {
    if (existing.botId !== options.botId) throw new RangeError("Gateway Identify registry application bot identity changed")
    return existing.budget
  }
  const budget = new GatewayIdentifyBudget({ discoverGateway: options.discoverGateway })
  PROCESS_BUDGETS.set(options.applicationId, { botId: options.botId, budget })
  return budget
}
