import { ChannelOrderingExecutionError, ChannelPermissionOverwriteExecutionError, DiscordApiError, WriteCoordinationQuarantinedError } from "./errors.js"
import { guildChangeSetBlocker, guildChangeSetChildRequest, normalizeGuildChangeSetRequest, type GuildChangeSetPlan, type GuildChangeSetPlanner, type GuildChangeSetRequest, type GuildChangeSetStepKind } from "./guild-change-set-plan.js"
import { CHANGE_SET_KIND, CHANGE_SET_MARKER_KIND, captureGuildChangeSetReceipt, type GuildChangeSetReceipt } from "./guild-change-set-receipt.js"
import { operationKeyHash, type OperationReceipt, type OperationStore, type StandardOperationReceipt } from "./operation-store.js"
import { createReviewedPlanKey, requireReviewedPlanDigest, reviewedPlanDigest } from "./reviewed-plan.js"
import type { RequestOptions } from "./types.js"
import { writeGuildCollectionTarget, writeResourceTarget, type WriteCoordinator } from "./write-coordination.js"

type Kind = GuildChangeSetStepKind
type Request = GuildChangeSetRequest
type Progress = { kind: Kind; status: "untouched" | "verified" | "already-current" | "uncertain" | "failed" }
interface ChildResult {
  status: string
  activityId: string | null
  operationKeyHash: string
  planDigest: string
  guildId: string
  channelId: string
  anchorChannelId?: string
  layoutMatched?: boolean
  verification?: string
  targetId?: string
  targetType?: string
  targetMatched?: boolean
  overwriteSetMatched?: boolean
}
type Context = [applicationId: string, botId: string, request: Request]
interface Dependencies {
  planner: Pick<GuildChangeSetPlanner, "plan">
  operationStore: OperationStore
  coordination: WriteCoordinator
  proofKey: Uint8Array
  authorize(...args: [...Context, RequestOptions]): Promise<void>
  prepareChild(...args: [...Context, Kind, RequestOptions]): Promise<{ digest: string; effect: unknown }>
  dispatch(...args: [...Context, Kind, string, RequestOptions, () => Promise<void>]): Promise<ChildResult>
}
interface Review {
  manifest: GuildChangeSetReceipt
  projection: GuildChangeSetPlan
  progress: Progress[]
  blocker: string | null
  existing: boolean
}

function childKind(kind: Kind) { return kind === "access" ? "channel-permission-overwrite" : "channel-ordering" }
function steps(r: Request): Kind[] { return r.state === "deny" ? ["access", "placement"] : ["placement", "access"] }
function stateAt(m: GuildChangeSetReceipt, index: number) { return [m.beforeProof, m.intermediateProof, m.afterProof][index]! }
function effectAt(m: GuildChangeSetReceipt, index: number) { return index === 0 ? m.firstEffect : m.secondEffect }
function needsWrite(m: GuildChangeSetReceipt, i: number) { return (m.writeMask & (1 << i)) !== 0 }

function settledFailure(
  failure: unknown, guardFailure: Error | undefined, armed: boolean, reservedActivityId: string | undefined,
  receipt: OperationReceipt, request: Request, kind: Kind,
): boolean {
  const ErrorClass = kind === "placement" ? ChannelOrderingExecutionError : ChannelPermissionOverwriteExecutionError
  if (!(failure instanceof ErrorClass) || reservedActivityId === undefined || receipt.activityId !== reservedActivityId
    || receipt.status !== "failed" || receipt.error === null || receipt.resourceId !== null || receipt.verification !== null) return false
  const cause = failure.cause
  if (guardFailure !== undefined ? cause !== guardFailure
    : !armed || !(cause instanceof DiscordApiError) || !Number.isInteger(cause.status) || cause.status < 400 || cause.status >= 500
      || cause.status === 408 || cause.status === 429
      || (kind === "placement" ? cause.method !== "PATCH" || cause.route !== "/guilds/{guild.id}/channels"
        : cause.method !== "PUT" || cause.route !== `/channels/${request.channelId}/permissions/${request.roleId}`)) return false
  if (!failure.result || typeof failure.result !== "object" || Array.isArray(failure.result)) return false
  const result = failure.result as Record<string, unknown>
  return result.status === "failed" && result.error === receipt.error && result.operationRecordError === null && result.activityRecordError === null
    && result.activityId === reservedActivityId && result.guildId === request.guildId && result.channelId === request.channelId
    && result.planDigest === receipt.planDigest && result.operationKeyHash === receipt.operationKeyHash
    && (kind === "placement" ? result.anchorChannelId === request.anchorChannelId : result.targetId === request.roleId && result.targetType === "role")
}

export class GuildChangeSetService {
  readonly #deps: Dependencies
  readonly #reviewKey = createReviewedPlanKey()

  constructor(dependencies: Dependencies) { this.#deps = dependencies }
  #proof(domain: string, ...values: unknown[]) {
    return reviewedPlanDigest(this.#deps.proofKey, ["guild-change-set.v1", domain, ...values])
  }
  #sign(m: GuildChangeSetReceipt) {
    return this.#proof("manifest", m.guildId, m.resourceId, m.sourceParentId, m.operationKeyHash, m.requestDigest, m.writeMask,
      m.beforeProof, m.intermediateProof, m.afterProof, m.firstEffect, m.secondEffect)
  }
  #manifest(ctx: Context, p: GuildChangeSetPlan): GuildChangeSetReceipt {
    const r = ctx[2]
    const kinds = steps(r)
    if (p.applicationId !== ctx[0] || p.botId !== ctx[1] || p.guildId !== r.guildId || p.steps.length !== 2
      || kinds.some((k, i) => p.steps[i]?.kind !== k)) throw new Error("Incomplete guild change-set projection")
    const m: GuildChangeSetReceipt = {
      kind: CHANGE_SET_KIND, schemaVersion: 1, activityId: "", outcomeProof: null, error: null,
      guildId: r.guildId, resourceId: r.channelId, sourceParentId: p.before.parentId, operationKeyHash: operationKeyHash(r.operationKey),
      requestDigest: this.#proof("request", ...ctx), beforeProof: this.#proof("state", p.before),
      intermediateProof: this.#proof("state", p.intermediate), afterProof: this.#proof("state", p.after),
      firstEffect: this.#proof("effect", p.steps[0]!.effect), secondEffect: this.#proof("effect", p.steps[1]!.effect),
      writeMask: Number(p.steps[0]!.writeRequired) + 2 * Number(p.steps[1]!.writeRequired),
      planDigest: "", status: "pending", verification: null, timestamp: new Date().toISOString(),
    }
    m.planDigest = this.#sign(m)
    m.activityId = this.#proof("reservation", m.planDigest, m.timestamp)
    return m
  }
  // Marker addresses bind every scalar used to authorize a child or authenticate its historical readback
  #marker(m: GuildChangeSetReceipt, domain: string, ...values: unknown[]): StandardOperationReceipt {
    const digest = this.#proof(domain, m.planDigest, ...values)
    return {
      schemaVersion: 1, kind: CHANGE_SET_MARKER_KIND, guildId: m.guildId,
      activityId: digest, operationKeyHash: operationKeyHash(digest.slice("hmac-sha256:".length)),
      planDigest: digest, timestamp: m.timestamp, resourceId: null, status: "pending", verification: null, error: null,
    }
  }
  async #has(marker: StandardOperationReceipt) {
    const row = await this.#deps.operationStore.get(CHANGE_SET_MARKER_KIND, marker.operationKeyHash)
    if (!row) return false
    if (row.kind !== marker.kind || row.operationKeyHash !== marker.operationKeyHash || row.activityId !== marker.activityId
      || row.planDigest !== marker.planDigest || row.guildId !== marker.guildId || row.timestamp !== marker.timestamp
      || row.status !== "pending" || row.resourceId !== null || row.verification !== null || row.error !== null) throw new Error("Guild change-set checkpoint identity changed")
    return true
  }
  async #record(marker: StandardOperationReceipt, requireNew = false) {
    const reservation = await this.#deps.operationStore.reserve(marker)
    if (requireNew && !reservation.created) throw new Error("Guild change-set approval has already been consumed")
    if (!await this.#has(marker)) throw new Error("Missing guild change-set checkpoint")
  }
  #childKey(r: Request, kind: Kind) {
    return operationKeyHash(guildChangeSetChildRequest(r, kind, this.#deps.proofKey).operationKey)
  }
  #outcomeProof(m: GuildChangeSetReceipt) {
    return this.#proof("outcome", m.planDigest, m.activityId, m.status, m.error, m.verification)
  }
  async #finish(m: GuildChangeSetReceipt, status: "completed" | "failed" | "uncertain") {
    const row: GuildChangeSetReceipt = {...m, status, error: status === "failed" ? "child-failed" : status === "uncertain" ? "child-unproven" : null,
      verification: status === "completed" ? "match" : null}
    row.outcomeProof = this.#outcomeProof(row)
    await this.#deps.operationStore.finish(row)
    const stored = captureGuildChangeSetReceipt(await this.#deps.operationStore.get(CHANGE_SET_KIND, row.operationKeyHash))
    if (stored.outcomeProof !== row.outcomeProof || this.#outcomeProof(stored) !== stored.outcomeProof || this.#sign(stored) !== row.planDigest) {
      throw new Error("Guild change-set outcome could not be verified")
    }
  }
  #checkRequest(ctx: Context, manifest: GuildChangeSetReceipt) {
    const r = ctx[2]
    if (manifest.guildId !== r.guildId || manifest.resourceId !== r.channelId || manifest.operationKeyHash !== operationKeyHash(r.operationKey)
      || manifest.activityId !== this.#proof("reservation", manifest.planDigest, manifest.timestamp)
      || manifest.status !== "pending" && manifest.outcomeProof !== this.#outcomeProof(manifest)
      || manifest.requestDigest !== this.#proof("request", ...ctx) || this.#sign(manifest) !== manifest.planDigest) throw new Error("Guild change-set request binding changed")
  }
  async #history(r: Request, manifest: GuildChangeSetReceipt, existing: boolean) {
    const progress: Progress[] = []
    let frontier = 0
    let blocker: string | null = null
    for (const [i, kind] of steps(r).entries()) {
      const key = this.#childKey(r, kind)
      const child = await this.#deps.operationStore.get(childKind(kind), key)
      const armed = await this.#has(this.#marker(manifest, "in-flight", i))
      let status: Progress["status"] = needsWrite(manifest, i) ? "untouched" : "already-current"
      if (child) {
        const valid = existing && needsWrite(manifest, i) && child.kind === childKind(kind) && child.guildId === r.guildId
          && child.operationKeyHash === key && await this.#has(this.#marker(manifest, "dispatch", i, key, child.planDigest))
        if (valid && child.status === "completed" && child.verification === "match" && child.error === null
          && child.resourceId === (kind === "placement" ? r.channelId : r.roleId)) {
          const sealed = armed && await this.#has(this.#marker(manifest, "readback", i, child))
          status = sealed ? "verified" : "uncertain"
          if (!sealed) blocker = "historical-readback-unproven"
        } else {
          status = valid && child.status === "failed" && manifest.status === "failed"
            && await this.#has(this.#marker(manifest, "failure", i, child)) ? "failed" : "uncertain"
          blocker = "child-outcome-unproven"
        }
      } else if (armed) {
        status = "uncertain"
        blocker = "child-reservation-unproven"
      }
      progress.push({kind, status})
      if (i === frontier && (status === "verified" || status === "already-current")) frontier++
      else if (child) blocker ??= "child-sequence-unproven"
    }
    return {progress, frontier, blocker}
  }
  async #review(ctx: Context, options: RequestOptions): Promise<Review> {
    const r = ctx[2]
    const stored = await this.#deps.operationStore.get(CHANGE_SET_KIND, operationKeyHash(r.operationKey))
    const projection = await this.#deps.planner.plan(...ctx, options)
    const current = this.#manifest(ctx, projection)
    const manifest = stored ? captureGuildChangeSetReceipt(stored) : current
    this.#checkRequest(ctx, manifest)
    const {progress, frontier, blocker: historyBlocker} = await this.#history(r, manifest, !!stored)
    let blocker = historyBlocker
    if (this.#proof("state", projection.before) !== stateAt(manifest, frontier)
      || frontier === 0 && current.intermediateProof !== manifest.intermediateProof || current.afterProof !== manifest.afterProof) blocker ??= "reviewed-state-changed"
    for (let i = 0; i < 2; i++) {
      if (i >= frontier && (needsWrite(manifest, i) !== needsWrite(current, i) || effectAt(current, i) !== effectAt(manifest, i))) blocker ??= "reviewed-effect-changed"
    }
    if (manifest.status === "completed" && frontier !== 2 || manifest.status === "failed" || manifest.status === "uncertain") blocker ??= "terminal-operation"
    return { manifest, projection, progress, blocker, existing: !!stored }
  }
  async #digest(review: Review) {
    let digest = reviewedPlanDigest(this.#reviewKey, ["approval", review.manifest.planDigest, review.existing, review.progress, review.projection])
    while (await this.#has(this.#marker(review.manifest, "approval", digest))) {
      digest = reviewedPlanDigest(this.#reviewKey, ["renew-approval", digest])
    }
    return digest
  }
  async plan(applicationId: string, botId: string, input: Request, options: RequestOptions = {}) {
    const request = normalizeGuildChangeSetRequest(input)
    const ctx: Context = [applicationId, botId, request]
    // Keep scope and identity failures outside the status-disclosure path
    await this.#deps.authorize(...ctx, options)
    try {
      const review = await this.#review(ctx, options)
      const {progress, projection, manifest, blocker} = review
      const status = blocker ? "blocked" : manifest.status === "completed" ? "completed" : manifest.writeMask === 0 ? "already-current" : "planned"
      const digest = status === "planned" ? await this.#digest(review) : null
      await this.#deps.authorize(...ctx, options)
      return { ...projection, operationKeyHash: manifest.operationKeyHash, progress, status, blocker, digest }
    } catch (error) {
      options.signal?.throwIfAborted()
      await this.#deps.authorize(...ctx, options)
      const hash = operationKeyHash(request.operationKey)
      const progress: Progress[] = []
      return { operationKeyHash: hash, status: "blocked", blocker: guildChangeSetBlocker(error), progress, digest: null }
    }
  }
  async execute(applicationId: string, botId: string, input: Request, expectedDigest: string, options: RequestOptions = {}) {
    requireReviewedPlanDigest(expectedDigest)
    const r = normalizeGuildChangeSetRequest(input)
    const ctx: Context = [applicationId, botId, r]
    const checked = async () => {
      await this.#deps.authorize(...ctx, options)
      const review = await this.#review(ctx, options)
      if (review.blocker || review.manifest.status !== "pending" || !review.manifest.writeMask || await this.#digest(review) !== expectedDigest) {
        throw new Error("Guild change-set approval is stale or unrunnable")
      }
      return review
    }
    const initial = await checked()
    let admitted: Review | undefined
    const channelIds = new Set([r.channelId, r.anchorChannelId, initial.manifest.sourceParentId, r.destinationParentId])
    const targets = [...channelIds].flatMap(id => id ? [writeResourceTarget("channel", id)] : [])
    targets.push(writeGuildCollectionTarget("channels", r.guildId), writeResourceTarget("role", r.roleId))
    const intent = {kind: CHANGE_SET_KIND, operationKeyHash: initial.manifest.operationKeyHash, planDigest: initial.manifest.planDigest, targets} as const
    let outcome: {status: string; progress: Progress[]; operationKeyHash: string; blocker: string | null} | undefined
    const disclose = async <T extends {status: string; progress: Progress[]; operationKeyHash: string; blocker: string | null}>(value: T) => {
      await this.#deps.authorize(...ctx, options)
      try { await this.#deps.planner.plan(...ctx, options) }
      catch (error) {
        options.signal?.throwIfAborted()
        await this.#deps.authorize(...ctx, options)
        return {status: "blocked", progress: [] as Progress[], operationKeyHash: value.operationKeyHash, blocker: guildChangeSetBlocker(error)}
      }
      await this.#deps.authorize(...ctx, options)
      return value
    }
    try {
      const result = await this.#deps.coordination.run(intent, async () => {
        const review = admitted
        if (!review) throw new Error("Missing coordinated guild change-set admission")
        const m = review.manifest
        const result = (status: string, blocker: string | null, progress = review.progress) => {
          outcome = {status, blocker, progress, operationKeyHash: m.operationKeyHash}
          return outcome
        }
        if (!review.existing && !(await this.#deps.operationStore.reserve(m)).created) throw new Error("Guild change-set request is already reserved")
        await this.#record(this.#marker(m, "approval", expectedDigest), true)
        for (let i = 0; i < 2; i++) {
          const step = review.progress[i]!
          if (step.status === "already-current" || step.status === "verified") continue
          const check = async () => {
            await this.#deps.authorize(...ctx, options)
            const projected = await this.#deps.planner.plan(...ctx, options)
            if (this.#proof("state", projected.before) !== stateAt(m, i)
              || i === 0 && this.#proof("state", projected.intermediate) !== m.intermediateProof
              || this.#proof("state", projected.after) !== m.afterProof
              || this.#proof("effect", projected.steps[i]!.effect) !== effectAt(m, i)) throw new Error("Reviewed guild change-set frontier has changed")
            await this.#deps.authorize(...ctx, options)
            options.signal?.throwIfAborted()
          }
          let prepared: {digest: string; effect: unknown}
          const key = this.#childKey(r, step.kind)
          try {
            await check()
            prepared = await this.#deps.prepareChild(...ctx, step.kind, options)
            requireReviewedPlanDigest(prepared.digest)
            if (this.#proof("effect", prepared.effect) !== effectAt(m, i)) throw new Error("Child effect changed")
            await this.#record(this.#marker(m, "dispatch", i, key, prepared.digest))
          } catch { return result("paused", "pre-dispatch-check-failed") }
          let answer: Awaited<ReturnType<Dependencies["dispatch"]>> | undefined
          let enteredGuard = false
          let guardFailure: Error | undefined
          let dispatchFailure: unknown
          let reservedActivityId: string | undefined
          const readReservation = async () => {
            const owned = captureGuildChangeSetReceipt(await this.#deps.operationStore.get(CHANGE_SET_KIND, m.operationKeyHash))
            this.#checkRequest(ctx, owned)
            const pending = await this.#deps.operationStore.get(childKind(step.kind), key)
            if (owned.status !== "pending" || owned.activityId !== m.activityId || owned.planDigest !== m.planDigest
              || !pending || pending.status !== "pending" || pending.kind !== childKind(step.kind) || pending.operationKeyHash !== key
              || pending.guildId !== r.guildId || pending.planDigest !== prepared.digest || pending.error !== null
              || pending.resourceId !== null || pending.verification !== null) throw new Error("Guild change-set reservation changed before dispatch")
            return pending.activityId
          }
          const beforeMutation = async () => {
            enteredGuard = true
            try {
              reservedActivityId = await readReservation()
              await check()
              if (await readReservation() !== reservedActivityId) throw new Error("Guild change-set child reservation changed")
              await this.#record(this.#marker(m, "in-flight", i), true)
              options.signal?.throwIfAborted()
            } catch {
              guardFailure = new Error("Guild change-set guard rejected the reserved child before dispatch")
              throw guardFailure
            }
          }
          try { answer = await this.#deps.dispatch(...ctx, step.kind, prepared.digest, options, beforeMutation) }
          catch (error) { dispatchFailure = error }
          const child = await this.#deps.operationStore.get(childKind(step.kind), key)
          const armed = await this.#has(this.#marker(m, "in-flight", i))
          if (!child) {
            if (!armed && !enteredGuard && !answer && !(dispatchFailure instanceof ChannelOrderingExecutionError)
              && !(dispatchFailure instanceof ChannelPermissionOverwriteExecutionError)) return result("paused", "child-not-reserved")
            step.status = "uncertain"
            await this.#finish(m, "uncertain")
            return result("uncertain", "child-reservation-unproven")
          }
          const exact = child.kind === childKind(step.kind) && child.guildId === r.guildId && child.operationKeyHash === key && child.planDigest === prepared.digest
          if (exact && !answer && settledFailure(dispatchFailure, guardFailure, armed, reservedActivityId, child, r, step.kind)) {
            step.status = "failed"
            await this.#record(this.#marker(m, "failure", i, child))
            await this.#finish(m, "failed")
            return result("failed", guardFailure ? "reserved-child-blocked-before-dispatch" : "child-failed")
          }
          step.status = "uncertain"
          if (!armed || !exact || child.status !== "completed" || child.error !== null || child.verification !== "match"
            || answer?.status !== "completed" || child.activityId !== reservedActivityId || answer.activityId !== child.activityId || answer.operationKeyHash !== key
            || answer.planDigest !== prepared.digest || answer.guildId !== r.guildId || answer.channelId !== r.channelId
            || (step.kind === "placement" ? answer.anchorChannelId !== r.anchorChannelId || !answer.layoutMatched || answer.verification !== "match"
              : answer.targetId !== r.roleId || answer.targetType !== "role" || !answer.targetMatched || !answer.overwriteSetMatched)
            || child.resourceId !== (step.kind === "placement" ? r.channelId : r.roleId)) {
            await this.#finish(m, "uncertain")
            return result("uncertain", "child-outcome-unproven")
          }
          try {
            const observed = await this.#deps.planner.plan(...ctx, options)
            if (this.#proof("state", observed.before) !== stateAt(m, i + 1)) throw new Error("Guild change-set readback differs")
          } catch {
            await this.#finish(m, "uncertain")
            return result("uncertain", "cumulative-readback-unproven")
          }
          await this.#record(this.#marker(m, "readback", i, child))
          step.status = "verified"
        }
        await this.#finish(m, "completed")
        return result("completed", null)
      }, {releasePendingOnVerifiedPause: true, beforeChangeSetReservation: async () => { admitted = await checked() }})
      return await disclose(result)
    } catch (error) {
      if (error instanceof WriteCoordinationQuarantinedError && outcome?.status === "uncertain") {
        return disclose({...outcome, claimId: error.claimId})
      }
      throw error
    }
  }
}
