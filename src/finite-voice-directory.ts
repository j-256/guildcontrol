import { DISCORD_CHANNEL_TYPES, DISCORD_GATEWAY_INTENTS, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { validateGatewayBotDiscovery, type GatewayBotDiscovery } from "./gateway-discovery.js"
import type { GatewayErrorCategory } from "./gateway-events.js"
import type { GatewayIdentifyCoordinator, GatewayIdentifyFailureCategory } from "./gateway-identify-coordinator.js"
import {
  GatewayShardSession,
  type GatewayScheduler,
  type GatewayShardDispatch,
  type GatewaySocket,
} from "./gateway-shard-session.js"
import { calculateGatewayShardId } from "./gateway-topology.js"

export const FINITE_VOICE_DIRECTORY_LIMITS = Object.freeze({ deadlineMs: 30_000, channels: 500, voiceStates: 2_000, occupants: 250 })
export const FINITE_VOICE_DIRECTORY_FAILURES = Object.freeze([
  "busy", "cancelled", "timeout", "discovery", "identify-admission", "identity", "routing", "continuity",
  "unavailable", "baseline", "channel-limit", "voice-state-limit", "occupant-limit", "gateway-payload", "gateway-failure",
] as const)
export type FiniteVoiceDirectoryFailure = typeof FINITE_VOICE_DIRECTORY_FAILURES[number]
const INTENTS = DISCORD_GATEWAY_INTENTS.guilds | DISCORD_GATEWAY_INTENTS.guildVoiceStates
const INPUT_KEYS = ["applicationId", "botId", "guildId", "channelId", "channelType", "parentId", "signal"]
const FLAG_KEYS = ["mute", "deaf", "self_mute", "self_deaf", "suppress", "self_stream", "self_video"]
const VOICE_CHANNEL_TYPES: ReadonlySet<number> = new Set([DISCORD_CHANNEL_TYPES.voice, DISCORD_CHANNEL_TYPES.stageVoice])
const TIMESTAMP_MAX_CHARACTERS = 64
const ACTIVE_APPLICATIONS = new Set<string>()

export class FiniteVoiceDirectoryError extends Error {
  override name = "FiniteVoiceDirectoryError"
  readonly reasonCode: FiniteVoiceDirectoryFailure

  constructor(reasonCode: FiniteVoiceDirectoryFailure) {
    super("Discord finite voice directory could not establish a bounded baseline")
    this.reasonCode = (FINITE_VOICE_DIRECTORY_FAILURES as readonly unknown[]).includes(reasonCode) ? reasonCode : "gateway-failure"
  }
}

export interface FiniteVoiceDirectoryInput {
  applicationId: string
  botId: string
  guildId: string
  channelId: string
  channelType: 2 | 13
  parentId: string | null
  signal?: AbortSignal
}

export interface FiniteVoiceDirectorySnapshot {
  guildId: string
  channelId: string
  baselineSequence: number
  receivedAt: string
  source: "discord-gateway-guild-create"
  coverage: "finite-gateway-baseline"
  currentOccupancyVerified: false
  occupants: Array<{
    userId: string
    serverMute: boolean | null
    serverDeaf: boolean | null
    selfMute: boolean | null
    selfDeaf: boolean | null
    suppressed: boolean | null
  }>
}

export interface FiniteVoiceDirectoryCollectorOptions {
  token: string
  discoverGateway(options: { signal: AbortSignal }): Promise<GatewayBotDiscovery>
  createIdentifyCoordinator(options: {
    discovery: GatewayBotDiscovery
    shardId: number
    onFailure: (category: GatewayIdentifyFailureCategory) => void
  }): Pick<GatewayIdentifyCoordinator, "request" | "stop">
  clock?: () => number
  scheduler?: GatewayScheduler
  webSocketFactory?: (url: string) => GatewaySocket
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function snowflake(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/u.test(value) && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}

function projectBaseline(
  data: Record<string, unknown>,
  input: FiniteVoiceDirectoryInput,
): FiniteVoiceDirectorySnapshot["occupants"] {
  if (!Array.isArray(data.channels)) throw new FiniteVoiceDirectoryError("routing")
  if (data.channels.length > FINITE_VOICE_DIRECTORY_LIMITS.channels) throw new FiniteVoiceDirectoryError("channel-limit")
  const channels = new Map<string, unknown>()
  let targetFound = false
  for (const item of Array.from(data.channels) as unknown[]) {
    const channel = record(item)
    if (!channel || !snowflake(channel.id) || channels.has(channel.id)
      || channel.guild_id !== undefined && channel.guild_id !== input.guildId) throw new FiniteVoiceDirectoryError("routing")
    channels.set(channel.id, channel.type)
    if (channel.id === input.channelId) {
      if (channel.type !== input.channelType || (channel.parent_id ?? null) !== input.parentId) throw new FiniteVoiceDirectoryError("routing")
      targetFound = true
    }
  }
  if (!targetFound) throw new FiniteVoiceDirectoryError("routing")
  if (!Array.isArray(data.voice_states)) throw new FiniteVoiceDirectoryError("baseline")
  if (data.voice_states.length > FINITE_VOICE_DIRECTORY_LIMITS.voiceStates) throw new FiniteVoiceDirectoryError("voice-state-limit")
  const seen = new Set<string>()
  const projected: Array<{ channelId: string; occupant: FiniteVoiceDirectorySnapshot["occupants"][number] }> = []
  for (const item of Array.from(data.voice_states) as unknown[]) {
    const state = record(item)
    if (!state || !snowflake(state.user_id) || !snowflake(state.channel_id) || seen.has(state.user_id)
      || state.guild_id !== undefined && state.guild_id !== input.guildId
      || FLAG_KEYS.some((key) => state[key] !== undefined && typeof state[key] !== "boolean")
      || state.request_to_speak_timestamp !== undefined && state.request_to_speak_timestamp !== null
        && (typeof state.request_to_speak_timestamp !== "string" || state.request_to_speak_timestamp.length > TIMESTAMP_MAX_CHARACTERS
          || !/^\d{4}-\d{2}-\d{2}T/u.test(state.request_to_speak_timestamp) || !Number.isFinite(Date.parse(state.request_to_speak_timestamp)))) {
      throw new FiniteVoiceDirectoryError("baseline")
    }
    const channelType = channels.get(state.channel_id)
    if (channels.has(state.channel_id) && (typeof channelType !== "number" || !VOICE_CHANNEL_TYPES.has(channelType))) throw new FiniteVoiceDirectoryError("routing")
    seen.add(state.user_id)
    projected.push({ channelId: state.channel_id, occupant: {
      userId: state.user_id,
      serverMute: state.mute === undefined ? null : state.mute as boolean,
      serverDeaf: state.deaf === undefined ? null : state.deaf as boolean,
      selfMute: state.self_mute === undefined ? null : state.self_mute as boolean,
      selfDeaf: state.self_deaf === undefined ? null : state.self_deaf as boolean,
      suppressed: state.suppress === undefined ? null : state.suppress as boolean,
    } })
  }
  const occupants = projected.filter((state) => state.channelId === input.channelId).map((state) => state.occupant)
  if (occupants.length > FINITE_VOICE_DIRECTORY_LIMITS.occupants) throw new FiniteVoiceDirectoryError("occupant-limit")
  return occupants
}

function gatewayFailure(category: GatewayErrorCategory): FiniteVoiceDirectoryFailure {
  if (category === "invalid-ready-identity" || category === "authentication-failed") return "identity"
  if (category === "invalid-ready-shard" || category === "invalid-shard" || category === "invalid-shard-routing") return "routing"
  if (category === "invalid-gateway-payload") return "gateway-payload"
  if (category === "identify-budget-exhausted" || category === "session-start-limit-exhausted") return "identify-admission"
  if (["protocol-error", "heartbeat-timeout", "network-error", "connection-timeout", "authentication-timeout", "outbound-budget-exhausted", "rate-limited"].includes(category)) return "continuity"
  return "gateway-failure"
}

export class FiniteVoiceDirectoryCollector {
  readonly #options: FiniteVoiceDirectoryCollectorOptions
  readonly #scheduler: GatewayScheduler
  readonly #clock: () => number
  #cancel: (() => void) | undefined

  constructor(options: FiniteVoiceDirectoryCollectorOptions) {
    if (!options || typeof options.token !== "string" || !options.token.trim()
      || typeof options.discoverGateway !== "function" || typeof options.createIdentifyCoordinator !== "function") {
      throw new RangeError("Finite voice directory collector options are invalid")
    }
    this.#options = options
    this.#clock = options.clock ?? Date.now
    this.#scheduler = options.scheduler ?? {
      clearTimeout(handle) { clearTimeout(handle as ReturnType<typeof setTimeout>) },
      setTimeout(handler, milliseconds) { return setTimeout(handler, milliseconds) },
    }
  }

  stop(): void { this.#cancel?.() }

  async collect(request: FiniteVoiceDirectoryInput): Promise<FiniteVoiceDirectorySnapshot> {
    if (!record(request) || !Object.keys(request).every((key) => INPUT_KEYS.includes(key))
      || ![request.applicationId, request.botId, request.guildId, request.channelId].every(snowflake)
      || !VOICE_CHANNEL_TYPES.has(request.channelType)
      || request.parentId !== null && !snowflake(request.parentId)
      || request.signal !== undefined && !(request.signal instanceof AbortSignal)) throw new RangeError("Finite voice directory requires exact identity and channel evidence")
    const input: FiniteVoiceDirectoryInput = { applicationId: request.applicationId, botId: request.botId,
      guildId: request.guildId, channelId: request.channelId, channelType: request.channelType, parentId: request.parentId,
      ...(request.signal === undefined ? {} : { signal: request.signal }) }
    if (input.signal?.aborted) throw new FiniteVoiceDirectoryError("cancelled")
    if (this.#cancel || ACTIVE_APPLICATIONS.has(input.applicationId)) throw new FiniteVoiceDirectoryError("busy")
    ACTIVE_APPLICATIONS.add(input.applicationId)
    const controller = new AbortController()
    return new Promise((resolve, reject) => {
      let done = false
      let ready = false
      let session: GatewayShardSession | undefined
      let coordinator: Pick<GatewayIdentifyCoordinator, "request" | "stop"> | undefined
      let deadline: unknown
      const finish = (reason?: FiniteVoiceDirectoryFailure, snapshot?: FiniteVoiceDirectorySnapshot): void => {
        if (done) return
        done = true
        if (deadline !== undefined) this.#scheduler.clearTimeout(deadline)
        input.signal?.removeEventListener("abort", cancel)
        controller.abort()
        session?.stop()
        try { coordinator?.stop() } catch {}
        this.#cancel = undefined
        ACTIVE_APPLICATIONS.delete(input.applicationId)
        if (reason) reject(new FiniteVoiceDirectoryError(reason))
        else if (snapshot) resolve(snapshot)
      }
      const cancel = (): void => finish("cancelled")
      this.#cancel = cancel
      input.signal?.addEventListener("abort", cancel, { once: true })
      deadline = this.#scheduler.setTimeout(() => finish("timeout"), FINITE_VOICE_DIRECTORY_LIMITS.deadlineMs)
      const dispatch = (event: GatewayShardDispatch, shardId: number, shardCount: number): void => {
        if (done) return
        if (!ready || event.shardId !== shardId || !Number.isSafeInteger(event.sequence) || event.sequence < 0) {
          finish("routing")
          return
        }
        if (event.name !== "GUILD_CREATE" && event.name !== "GUILD_DELETE") return
        const data = record(event.data)
        if (!data || !snowflake(data.id) || data.guild_id !== undefined && data.guild_id !== data.id
          || calculateGatewayShardId(data.id, shardCount) !== shardId) {
          finish("routing")
          return
        }
        if (data.id !== input.guildId) return
        if (event.name === "GUILD_DELETE" || data.unavailable === true) {
          finish("unavailable")
          return
        }
        if (data.unavailable !== undefined && data.unavailable !== false) {
          finish("baseline")
          return
        }
        try {
          const receivedAt = new Date(this.#clock()).toISOString()
          const occupants = projectBaseline(data, input)
          finish(undefined, { guildId: input.guildId, channelId: input.channelId,
            baselineSequence: event.sequence, receivedAt, source: "discord-gateway-guild-create",
            coverage: "finite-gateway-baseline", currentOccupancyVerified: false, occupants })
        } catch (error) {
          finish(error instanceof FiniteVoiceDirectoryError ? error.reasonCode : "baseline")
        }
      }
      void (async () => {
        let phase: FiniteVoiceDirectoryFailure = "discovery"
        try {
          const discovery = validateGatewayBotDiscovery(await this.#options.discoverGateway({ signal: controller.signal }))
          if (done) return
          const shardId = calculateGatewayShardId(input.guildId, discovery.shards)
          phase = "identify-admission"
          coordinator = this.#options.createIdentifyCoordinator({ discovery, shardId, onFailure: () => finish("identify-admission") })
          if (done) {
            try { coordinator.stop() } catch {}
            return
          }
          phase = "gateway-failure"
          session = new GatewayShardSession({
            applicationId: input.applicationId, botId: input.botId, token: this.#options.token,
            gatewayUrl: discovery.url, shardCount: discovery.shards, shardId, intents: INTENTS,
            identifyCoordinator: coordinator, reconnectPolicy: "forbidden", scheduler: this.#scheduler,
            clock: this.#clock,
            ...(this.#options.webSocketFactory ? { webSocketFactory: this.#options.webSocketFactory } : {}),
            onState: (_id, state) => { if (!done && state === "ready") ready = true },
            onFatal: (_id, category) => finish(gatewayFailure(category)),
            onDispatch: (event) => dispatch(event, shardId, discovery.shards),
            onContinuityGap: () => { queueMicrotask(() => finish("continuity")) },
            onReconnect: () => finish("continuity"),
            onResume: () => finish("continuity"),
          })
          session.start()
        } catch {
          finish(phase)
        }
      })()
    })
  }
}
