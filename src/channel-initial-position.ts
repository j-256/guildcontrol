import { types as utilTypes, isDeepStrictEqual } from "node:util"

import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import type { DiscordChannel } from "./types.js"
import type { GatewayChannelLayoutEntry, GatewayChannelLayoutSnapshot, GatewayChannelLayoutSource } from "./gateway-channel-layout.js"
import { collectGuildChannelEvidence, exactGatewayChannelLayout, type GuildChannelEvidence, type GuildChannelEvidenceView } from "./guild-channel-evidence.js"
import { reviewedPlanDigest } from "./reviewed-plan.js"

const SIGNAL_ABORTED = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
const SIGNAL_THROW_IF_ABORTED = AbortSignal.prototype.throwIfAborted
const SIGNAL_ADD_LISTENER = EventTarget.prototype.addEventListener
const SIGNAL_REMOVE_LISTENER = EventTarget.prototype.removeEventListener

export function assertInitialPositionSignal(signal: unknown): asserts signal is AbortSignal {
  if (!signal || typeof signal !== "object" || utilTypes.isProxy(signal) || Object.getPrototypeOf(signal) !== AbortSignal.prototype) throw new InitialChannelPositionEvidenceError()
  for (const key of Reflect.ownKeys(signal)) {
    const descriptor = Object.getOwnPropertyDescriptor(signal, key)!
    if (typeof key === "string" || !("value" in descriptor) || descriptor.value && typeof descriptor.value === "object" && utilTypes.isProxy(descriptor.value)) throw new InitialChannelPositionEvidenceError()
  }
  try { SIGNAL_ABORTED.call(signal) } catch { throw new InitialChannelPositionEvidenceError() }
}

export function assertInitialPositionNotAborted(signal?: AbortSignal): void {
  if (signal) SIGNAL_THROW_IF_ABORTED.call(signal)
}

const SNAPSHOT_LIMITS = Object.freeze({ depth: 24, nodes: 50_000, array: 10_000, keys: 256, text: 2_500_000 })
export const INITIAL_POSITION_VERIFICATION = Object.freeze({ defaultTimeoutMs: 10_000, maximumTimeoutMs: 60_000 })

export interface InitialChannelPositionEvidence extends GuildChannelEvidenceView {
  requestedPosition: number
  topologyCoverage: "complete"
  topologyDigest: string
  tiedChannels: readonly GatewayChannelLayoutEntry[]
  survivorsMustRemainUnchanged: true
  visualRankGuaranteed: false
}

export class InitialChannelPositionEvidenceError extends Error {
  override name = "InitialChannelPositionEvidenceError"
  constructor() { super("Discord initial channel position evidence is unavailable") }
}

export function canonicalInitialPositionId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) throw new InitialChannelPositionEvidenceError()
}

export function captureInitialPositionValue<T>(value: T): T {
  let nodes = 0
  let text = 0
  const active = new Set<object>()
  function copy(item: unknown, depth: number): unknown {
    if (++nodes > SNAPSHOT_LIMITS.nodes || depth > SNAPSHOT_LIMITS.depth) throw new InitialChannelPositionEvidenceError()
    if (item === null || typeof item === "boolean" || typeof item === "number" && Number.isFinite(item)) return item
    if (typeof item === "string") { text += item.length; if (text > SNAPSHOT_LIMITS.text) throw new InitialChannelPositionEvidenceError(); return item }
    if (!item || typeof item !== "object" || utilTypes.isProxy(item) || active.has(item)) throw new InitialChannelPositionEvidenceError()
    const array = Array.isArray(item)
    const prototype = Object.getPrototypeOf(item)
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) throw new InitialChannelPositionEvidenceError()
    const keys = Reflect.ownKeys(item)
    if (keys.some(key => typeof key !== "string" || key === "toJSON" || key === "__proto__")) throw new InitialChannelPositionEvidenceError()
    for (const key in item) if (!Object.hasOwn(item, key)) throw new InitialChannelPositionEvidenceError()
    active.add(item)
    try {
      if (array) {
        const length: unknown = Object.getOwnPropertyDescriptor(item, "length")?.value
        if (typeof length !== "number" || !Number.isSafeInteger(length) || length > SNAPSHOT_LIMITS.array || keys.length !== length + 1) throw new InitialChannelPositionEvidenceError()
        return Array.from({ length }, (_, index) => {
          const descriptor = Object.getOwnPropertyDescriptor(item, String(index))
          if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new InitialChannelPositionEvidenceError()
          return copy(descriptor.value, depth + 1)
        })
      }
      if (keys.length > SNAPSHOT_LIMITS.keys) throw new InitialChannelPositionEvidenceError()
      const result: Record<string, unknown> = {}
      for (const key of keys as string[]) {
        const descriptor = Object.getOwnPropertyDescriptor(item, key)
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new InitialChannelPositionEvidenceError()
        Object.defineProperty(result, key, { value: copy(descriptor.value, depth + 1), enumerable: true, configurable: true, writable: true })
      }
      return result
    } finally { active.delete(item) }
  }
  return (value === undefined ? undefined : copy(value, 0)) as T
}

export function frozenInitialPositionValue<T>(value: T): T {
  const result = captureInitialPositionValue(value)
  function visit(item: unknown): void {
    if (item && typeof item === "object") { for (const child of Object.values(item)) visit(child); Object.freeze(item) }
  }
  visit(result)
  return result
}

export function strictInitialPositionLayout(value: GatewayChannelLayoutSnapshot, guildId: string): GatewayChannelLayoutSnapshot {
  const snapshot = captureInitialPositionValue(value)
  if (!snapshot || !["channels", "complete", "guildId", "reason", "revision", "schemaVersion", "state", "updatedAt"].every(key => Object.hasOwn(snapshot, key))) throw new InitialChannelPositionEvidenceError()
  canonicalInitialPositionId(snapshot.guildId)
  if (!Array.isArray(snapshot.channels)) throw new InitialChannelPositionEvidenceError()
  for (const channel of snapshot.channels) {
    if (!channel || !["channelId", "obfuscated", "parentChannelId", "position", "type"].every(key => Object.hasOwn(channel, key))) throw new InitialChannelPositionEvidenceError()
    canonicalInitialPositionId(channel.channelId)
    if (channel.parentChannelId !== null) canonicalInitialPositionId(channel.parentChannelId)
    if (!Number.isSafeInteger(channel.position) || channel.position < 0 || channel.position > DISCORD_LIMITS.channelPosition) throw new InitialChannelPositionEvidenceError()
  }
  return exactGatewayChannelLayout(snapshot, guildId)
}

export function initialPositionLayoutSource(source: GatewayChannelLayoutSource): GatewayChannelLayoutSource {
  return {
    layoutEnabled: source.layoutEnabled,
    getChannelLayout: guildId => strictInitialPositionLayout(source.getChannelLayout(guildId), guildId),
    getChannelLayoutStatus: () => source.getChannelLayoutStatus(),
    subscribeChannelLayouts: listener => source.subscribeChannelLayouts(listener),
  }
}

export function strictInitialPositionInventory(value: readonly DiscordChannel[], guildId: string): DiscordChannel[] {
  const snapshot = captureInitialPositionValue(value)
  if (!Array.isArray(snapshot) || snapshot.length > DISCORD_LIMITS.guildChannels) throw new InitialChannelPositionEvidenceError()
  const seen = new Set<string>()
  for (const channel of snapshot) {
    if (!channel || !["id", "guild_id", "type", "parent_id", "position"].every(key => Object.hasOwn(channel, key))) throw new InitialChannelPositionEvidenceError()
    canonicalInitialPositionId(channel.id)
    canonicalInitialPositionId(channel.guild_id)
    if (channel.guild_id !== guildId || seen.has(channel.id) || !Number.isSafeInteger(channel.position) || channel.position! < 0 || channel.position! > DISCORD_LIMITS.channelPosition) throw new InitialChannelPositionEvidenceError()
    if (channel.parent_id !== null) canonicalInitialPositionId(channel.parent_id)
    seen.add(channel.id)
  }
  return snapshot
}

export async function collectInitialPositionEvidence(guildId: string, source: GatewayChannelLayoutSource, read: () => Promise<readonly DiscordChannel[]>): Promise<GuildChannelEvidence> {
  return collectGuildChannelEvidence({ guildId, layoutSource: initialPositionLayoutSource(source), readChannels: () => read().then(value => strictInitialPositionInventory(value, guildId)) })
}

export function initialPositionEvidenceView(evidence: GuildChannelEvidence, position: number, key: Uint8Array): InitialChannelPositionEvidence {
  return {
    ...evidence.view,
    requestedPosition: position,
    topologyCoverage: "complete",
    topologyDigest: reviewedPlanDigest(key, { domain: "guildcontrol-initial-channel-position-topology.v1", guildId: evidence.layout.guildId, channels: evidence.layout.channels }),
    tiedChannels: evidence.layout.channels.filter(channel => channel.position === position).map(channel => ({ ...channel })),
    survivorsMustRemainUnchanged: true,
    visualRankGuaranteed: false,
  }
}

interface ExpectedCreation { parentId: string | null; type: number; position?: number; allowUnspecifiedPosition?: true }

export class InitialChannelPositionWatch {
  readonly #source: GatewayChannelLayoutSource
  readonly #baseline: GatewayChannelLayoutSnapshot
  readonly #expected: ExpectedCreation
  readonly #timeoutMs: number
  readonly #unsubscribe: () => void
  readonly #wake = new Set<() => void>()
  #latest: GatewayChannelLayoutSnapshot
  #failed = false
  #armed = false
  #createdId: string | null = null
  #candidatePosition: number | null = null
  #candidateId: string | null = null
  #closed = false

  constructor(source: GatewayChannelLayoutSource, baseline: GatewayChannelLayoutSnapshot, expected: ExpectedCreation, timeoutMs: number) {
    if (expected.position === undefined && expected.allowUnspecifiedPosition !== true) throw new InitialChannelPositionEvidenceError()
    this.#source = source
    this.#baseline = frozenInitialPositionValue(strictInitialPositionLayout(baseline, baseline.guildId))
    this.#latest = this.#baseline
    this.#expected = { ...expected }
    this.#timeoutMs = timeoutMs
    this.#unsubscribe = source.subscribeChannelLayouts(guildId => { if (guildId === baseline.guildId) this.#observe() })
    this.#observe()
  }

  #observe(): void {
    if (this.#closed) return
    try {
      const layout = strictInitialPositionLayout(this.#source.getChannelLayout(this.#baseline.guildId), this.#baseline.guildId)
      if (layout.revision < this.#latest.revision || layout.revision > this.#latest.revision + 1
        || layout.revision === this.#latest.revision && !isDeepStrictEqual(layout, this.#latest)) throw new InitialChannelPositionEvidenceError()
      if (!this.#armed && !isDeepStrictEqual(layout, this.#baseline)) throw new InitialChannelPositionEvidenceError()
      const oldIds = new Set(this.#baseline.channels.map(channel => channel.channelId))
      const byId = new Map(layout.channels.map(channel => [channel.channelId, channel]))
      for (const before of this.#baseline.channels) if (!isDeepStrictEqual(before, byId.get(before.channelId))) throw new InitialChannelPositionEvidenceError()
      const added = layout.channels.filter(channel => !oldIds.has(channel.channelId))
      if (added.length > 1 || this.#candidateId !== null && added.length !== 1) throw new InitialChannelPositionEvidenceError()
      if (added.length === 1) {
        const channel = added[0]!
        if (!this.#armed || layout.revision <= this.#baseline.revision || channel.obfuscated
          || channel.type !== this.#expected.type || channel.parentChannelId !== this.#expected.parentId || this.#expected.position !== undefined && channel.position !== this.#expected.position
          || this.#candidatePosition !== null && channel.position !== this.#candidatePosition
          || this.#candidateId !== null && this.#candidateId !== channel.channelId
          || this.#createdId !== null && this.#createdId !== channel.channelId) throw new InitialChannelPositionEvidenceError()
        this.#candidatePosition = channel.position
        this.#candidateId = channel.channelId
      }
      this.#latest = layout
    } catch { this.#failed = true }
    for (const wake of this.#wake) wake()
  }

  arm(): void { this.#observe(); this.#assertHealthy(); this.#armed = true }
  assertBeforeDispatch(): void {
    this.#assertHealthy()
    if (!this.#armed || this.#candidateId !== null || this.#createdId !== null || !isDeepStrictEqual(this.#latest, this.#baseline)) throw new InitialChannelPositionEvidenceError()
  }
  expect(id: string, position?: number): void {
    canonicalInitialPositionId(id)
    if (this.#expected.allowUnspecifiedPosition) {
      if (!Number.isSafeInteger(position) || position! < 0 || position! > DISCORD_LIMITS.channelPosition) this.#failed = true
      else this.#expected.position = position!
    }
    this.#createdId = id
    if (this.#candidateId !== null && this.#candidateId !== id) this.#failed = true
    this.#observe()
    this.#assertHealthy()
  }
  #assertHealthy(): void { if (this.#failed || this.#closed) throw new InitialChannelPositionEvidenceError() }
  async wait(signal?: AbortSignal): Promise<void> {
    this.#observe(); this.#assertHealthy()
    if (this.#candidateId === this.#createdId && this.#createdId !== null) return
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: unknown) => { clearTimeout(timer); signal && SIGNAL_REMOVE_LISTENER.call(signal, "abort", abort); this.#wake.delete(check); error === undefined ? resolve() : reject(error) }
      const check = () => { if (this.#failed) finish(new InitialChannelPositionEvidenceError()); else if (this.#candidateId === this.#createdId && this.#createdId !== null) finish() }
      const abort = () => finish(new InitialChannelPositionEvidenceError())
      const timer = setTimeout(() => finish(new InitialChannelPositionEvidenceError()), this.#timeoutMs)
      this.#wake.add(check); signal && SIGNAL_ADD_LISTENER.call(signal, "abort", abort, { once: true }); if (signal && SIGNAL_ABORTED.call(signal)) abort(); else check()
    })
  }
  assertPost(layout: GatewayChannelLayoutSnapshot): void {
    this.#observe(); this.#assertHealthy()
    if (this.#createdId === null || this.#candidateId !== this.#createdId || !isDeepStrictEqual(this.#latest, strictInitialPositionLayout(layout, this.#baseline.guildId))) throw new InitialChannelPositionEvidenceError()
  }
  close(): void {
    if (this.#closed) return
    this.#closed = true
    this.#wake.clear()
    try { this.#unsubscribe() } catch { throw new InitialChannelPositionEvidenceError() }
  }
}
