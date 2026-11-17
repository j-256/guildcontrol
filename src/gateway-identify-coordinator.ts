import {
  GatewayIdentifyBudget,
  type GatewayIdentifyFailureCategory,
  type GatewayIdentifyScheduler,
} from "./gateway-identify-budget.js"

export type { GatewayIdentifyFailureCategory, GatewayIdentifyScheduler } from "./gateway-identify-budget.js"

export interface GatewayIdentifyCoordinatorOptions {
  budget?: GatewayIdentifyBudget
  clock?: () => number
  maxConcurrency?: number
  onFailure: (category: GatewayIdentifyFailureCategory) => void
  onIdentify?: () => void
  remaining?: number
  scheduler?: GatewayIdentifyScheduler
  shardCount: number
  shardIds: readonly number[]
}

interface IdentifyEntry {
  initial: boolean
  send?: () => boolean
  shardId: number
  cancelBudget?: () => void
}
interface IdentifyQueue { entries: IdentifyEntry[]; submitted?: IdentifyEntry }

export class GatewayIdentifyCoordinator {
  readonly #budget: GatewayIdentifyBudget
  readonly #initial = new Map<number, IdentifyEntry>()
  readonly #onFailure: GatewayIdentifyCoordinatorOptions["onFailure"]
  readonly #onIdentify: () => void
  readonly #pending = new Map<number, IdentifyEntry>()
  readonly #queues = new Map<number, IdentifyQueue>()
  readonly #release: () => void
  readonly #shardIds: ReadonlySet<number>
  #stopped = false

  constructor(options: GatewayIdentifyCoordinatorOptions) {
    if (!options || !Array.isArray(options.shardIds) || options.shardIds.length < 1
      || !Number.isSafeInteger(options.shardCount) || options.shardCount < 1 || typeof options.onFailure !== "function"
      || (!options.budget && (!Number.isSafeInteger(options.maxConcurrency) || options.maxConcurrency! < 1
        || !Number.isSafeInteger(options.remaining) || options.remaining! < 0
        || !options.scheduler || typeof options.scheduler.setTimeout !== "function" || typeof options.scheduler.clearTimeout !== "function"))) {
      throw new RangeError("Gateway Identify coordinator options are invalid")
    }
    const shardIds = [...options.shardIds]
    if (shardIds.some((id, index) => !Number.isSafeInteger(id) || id < 0 || id >= options.shardCount
      || index > 0 && id <= shardIds[index - 1]!)) throw new RangeError("Gateway Identify shard IDs must be unique and ascending")
    this.#budget = options.budget ?? new GatewayIdentifyBudget({
      clock: options.clock ?? Date.now,
      maxConcurrency: options.maxConcurrency!,
      remaining: options.remaining!,
      scheduler: options.scheduler!,
    })
    if (this.#budget.maxConcurrency < 1) throw new RangeError("Gateway Identify coordinator requires initialized budget discovery")
    this.#onFailure = options.onFailure
    this.#onIdentify = options.onIdentify ?? (() => undefined)
    this.#shardIds = new Set(shardIds)
    this.#release = this.#budget.registerConsumer()
    for (const shardId of shardIds) {
      const entry: IdentifyEntry = { initial: true, shardId }
      this.#initial.set(shardId, entry)
      this.#queue(shardId).entries.push(entry)
    }
  }

  get remaining(): number { return this.#budget.remaining }

  request(shardId: number, send: () => boolean): () => void {
    if (this.#stopped || !this.#shardIds.has(shardId) || typeof send !== "function" || this.#pending.has(shardId)) throw new RangeError("Gateway Identify request is invalid")
    const entry = this.#initial.get(shardId) ?? { initial: false, shardId }
    if (!entry.initial) this.#queue(shardId).entries.push(entry)
    entry.send = send
    this.#pending.set(shardId, entry)
    this.#process(this.#key(shardId))
    let active = true
    return () => {
      if (!active) return
      active = false
      if (this.#pending.get(shardId) !== entry) return
      this.#pending.delete(shardId)
      const queue = this.#queue(shardId)
      entry.cancelBudget?.()
      delete entry.cancelBudget
      delete entry.send
      if (queue.submitted === entry) delete queue.submitted
      if (!entry.initial) {
        const index = queue.entries.indexOf(entry)
        if (index >= 0) queue.entries.splice(index, 1)
      }
      this.#process(this.#key(shardId))
    }
  }

  stop(): void {
    if (this.#stopped) return
    this.#stopped = true
    for (const queue of this.#queues.values()) {
      for (const entry of queue.entries) entry.cancelBudget?.()
      queue.entries.length = 0
      delete queue.submitted
    }
    this.#pending.clear()
    this.#initial.clear()
    this.#release()
  }

  #key(shardId: number): number { return shardId % this.#budget.maxConcurrency }
  #queue(shardId: number): IdentifyQueue {
    const key = this.#key(shardId)
    let queue = this.#queues.get(key)
    if (!queue) { queue = { entries: [] }; this.#queues.set(key, queue) }
    return queue
  }

  #fail(category: GatewayIdentifyFailureCategory): void {
    if (this.#stopped) return
    this.stop()
    try { this.#onFailure(category) } catch {}
  }

  #process(key: number): void {
    if (this.#stopped) return
    const queue = this.#queues.get(key)
    const entry = queue?.entries[0]
    if (!queue || queue.submitted || !entry?.send) return
    queue.submitted = entry
    const cancel = this.#budget.request({
      shardId: entry.shardId,
      send: entry.send,
      onFailure: (category) => this.#fail(category),
      onSent: (sent) => {
        if (this.#stopped || queue.submitted !== entry) return
        delete queue.submitted
        delete entry.cancelBudget
        delete entry.send
        this.#pending.delete(entry.shardId)
        if (sent) {
          this.#initial.delete(entry.shardId)
          queue.entries.shift()
          try { this.#onIdentify() } catch {}
        } else if (!entry.initial) queue.entries.shift()
        this.#process(key)
      },
    })
    if (queue.submitted === entry) entry.cancelBudget = cancel
  }
}
