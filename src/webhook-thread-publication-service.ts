import { types } from "node:util"
import { createHmac, randomUUID } from "node:crypto"
import type { ActivityStore } from "./activity-log.js"
import { DISCORD_CHANNEL_FLAGS, DISCORD_CHANNEL_TYPES } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { DiscordApiError, WebhookThreadPublicationExecutionError, WriteCoordinationQuarantinedError } from "./errors.js"
import { assertForumTags } from "./forum-post-service.js"
import type { InteractionLimiter } from "./interaction-limiter.js"
import { discordAllowedMentions } from "./message-safety.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { stableString } from "./normalize.js"
import type { OperationStore } from "./operation-store.js"
import type { DiscordPermissionName } from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, requireReviewedPlanDigest } from "./reviewed-plan.js"
import { threadAuthorityEvidence as evidence } from "./thread-governance-service.js"
import type { DiscordChannel, RequestOptions } from "./types.js"
import type { WebhookCredentialStore } from "./webhook-credential-store.js"
import {
  captureWebhookPublicationMessage, captureWebhookPublicationThread, captureWebhookThreadValue, invalidWebhookThreadEvidence, normalizeWebhookThreadMessageLookupRequest, normalizeWebhookThreadPublicationRequest,
  WebhookThreadMessageDriftError, webhookThreadDuration, webhookThreadId, webhookThreadPublicationBody, webhookThreadSlowmode,
  type NormalizedWebhookThreadPublicationRequest, type WebhookPublicationMessage, type WebhookPublicationThread,
  type WebhookThreadMessageLookupRequest, type WebhookThreadPublicationRequest, type WebhookThreadPublicationTarget, type WebhookThreadRoute,
} from "./webhook-thread-publication.js"
import {
  assertWebhookThreadAdvance, captureWebhookThreadReceipt, sameWebhookThreadReceipt, WEBHOOK_THREAD_KIND,
  webhookThreadActivity, webhookThreadTargets, type WebhookThreadFailureCode, type WebhookThreadPublicationReceipt,
} from "./webhook-thread-publication-proof.js"
import { takeWebhookThreadReservation, type WriteCoordinator, type WriteCoordinationIntent } from "./write-coordination.js"

interface Identity extends WebhookThreadRoute { schemaVersion: 1; applicationId: string; botId: string }
export interface WebhookThreadMessageAuditResult extends Identity {
  status: "ok"; threadId: string; messageId: string; content: string; notifyUserIds: string[]; timestamp: string
}
export interface WebhookThreadPublicationPlan extends Identity {
  status: "planned"; operationKeyHash: string; requestDigest: string; digest: string; reviewProof: string
  content: string; notifyUserIds: string[]; reviewReason: string; target: WebhookThreadPublicationTarget
  acknowledgeWebhookPublication: true; parentType: number; archived: boolean | null; locked: boolean | null
  requiredPermissions: string[]; warnings: string[]
}
interface Execution extends Identity { operationKeyHash: string; planDigest: string }
export interface WebhookThreadPublicationResult extends Execution {
  status: "completed"; verification: "match"; activityId: string; threadId: string; messageId: string
}
export interface WebhookThreadPublicationFailureResult extends Execution {
  status: "failed" | "uncertain" | "record-failed"; error: WebhookThreadFailureCode; activityId: string | null
  mutationAttempted: boolean; responseMatched: boolean; responseCheckpointed: boolean; readbackMatched: boolean; terminalRecorded: boolean; auditRecorded: boolean
}
export interface WebhookThreadPublicationVerificationResult extends Identity { status: "match" | "drift" | "unproven" }
type NativePort = Pick<DiscordClient, "getWebhookWithToken" | "getGuild" | "getGuildMember" | "getGuildRoles" | "getChannel" | "getThreadMember">
  & Partial<Pick<DiscordClient, "executeWebhookThreadPublication" | "getWebhookThreadPublicationThread" | "getWebhookThreadPublicationMessage">>
export interface WebhookThreadPublicationServiceOptions {
  policy: Pick<ScopePolicy, "assertWebhookThreadParentReadable" | "assertWebhookThreadMessageReadable" | "assertWebhookThreadPublicationAllowed" | "assertWebhookPostCreationAllowed" | "assertNotificationUsers">
  client: NativePort
  credentialStore: Pick<WebhookCredentialStore, "read">
  limiter: Pick<InteractionLimiter, "reserve">
  operationStore: OperationStore
  activityStore: ActivityStore
  writeCoordinator: WriteCoordinator
  verificationKey: Uint8Array
  planKey?: Uint8Array
  clock?: () => Date
  randomId?: () => string
}

const fail = invalidWebhookThreadEvidence
const TYPES = DISCORD_CHANNEL_TYPES
const UNKNOWN_RESOURCE_CODES = Object.freeze({ webhook: 10015, channel: 10003, message: 10008 })
const READ_PERMISSIONS = ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY"] as const
const REFUSALS = new Set([400, 401, 403, 404, 405, 413, 415, 422])
const COMMON_WARNINGS = [
  "The archive timestamp is observed provider activity metadata. Its value may change during publication.",
  "Verification covers modeled fields with known evidence. Omitted optional metadata, later changes, delivery and rendering are outside this proof.",
]
export function webhookThreadPublicationWarnings(kind: WebhookThreadPublicationTarget["kind"]): string[] {
  return [...COMMON_WARNINGS, ...(kind === "existing-thread" ? [
    "Publishing can reopen an archived thread. Locked or private thread acceptance depends on Discord.",
  ] : [
    "Discord assigns the new thread ID. Another actor or local workflow may change the new thread between observations.",
    "A matching post and message do not establish that this was the first message or that publication caused every observed field.",
    "Forum or media post acceptance depends on Discord.",
  ])]
}
type Domain = "request" | "review" | "plan" | "authority" | "credential" | "response" | "checkpoint" | "effect" | "receipt"
function keyed(key: Uint8Array, domain: Domain, value: unknown): string {
  return "hmac-sha256:" + createHmac("sha256", key).update(`guildcontrol-webhook-thread-publication-${domain}.v1\0`).update(stableString(value)).digest("hex")
}
export function webhookThreadPublicationVerificationKey(token: string): Uint8Array {
  if (typeof token !== "string" || !token.length) return fail()
  return createHmac("sha256", token).update("guildcontrol-webhook-thread-publication-verification-key.v1\0").digest()
}
export function webhookThreadPublicationReviewProof(key: Uint8Array, plan: Omit<WebhookThreadPublicationPlan, "reviewProof">): string {
  return keyed(key, "review", captureWebhookThreadValue(plan))
}
function identity(applicationId: string, botId: string, route: WebhookThreadRoute): Identity {
  return { schemaVersion: 1, applicationId: webhookThreadId(applicationId), botId: webhookThreadId(botId), guildId: route.guildId, parentChannelId: route.parentChannelId, webhookId: route.webhookId }
}
export function webhookThreadPublicationRequestDigest(key: Uint8Array, applicationId: string, botId: string, authored: WebhookThreadPublicationRequest): string {
  const request = normalizeWebhookThreadPublicationRequest(authored)
  return keyed(key, "request", { identity: identity(applicationId, botId, request), request })
}
const PORT_PROTOTYPE_LIMIT = 8
const APPLY_METHOD = Reflect.apply
function dataMethod(owner: object, name: PropertyKey): (...args: unknown[]) => unknown {
  let current: object | null = owner
  for (let depth = 0; current && current !== Object.prototype && depth < PORT_PROTOTYPE_LIMIT; depth++) {
    if (types.isProxy(current)) return fail()
    const descriptor = Object.getOwnPropertyDescriptor(current, name)
    if (descriptor) {
      if (!Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "function" || types.isProxy(descriptor.value)) return fail()
      return descriptor.value
    }
    current = Object.getPrototypeOf(current)
  }
  return fail()
}
export function webhookThreadPortCapture() {
  const checks: Array<() => void> = []
  function method<T extends object, K extends keyof T>(owner: T, name: K): NonNullable<T[K]> {
    const callable = dataMethod(owner, name)
    checks.push(() => { if (dataMethod(owner, name) !== callable) fail() })
    return ((...args: unknown[]) => APPLY_METHOD(callable, owner, args)) as NonNullable<T[K]>
  }
  return { method, assertCurrent() { for (const check of checks) check() } }
}
function capturePorts(deps: WebhookThreadPublicationServiceOptions, write: boolean) {
  const { method, assertCurrent } = webhookThreadPortCapture()
  const client = deps.client
  const store = deps.operationStore
  return {
    getCredential: method(deps.credentialStore, "read"), getReceipt: method(store, "get"),
    getWebhookWithToken: method(client, "getWebhookWithToken"), getGuild: method(client, "getGuild"),
    getGuildMember: method(client, "getGuildMember"), getGuildRoles: method(client, "getGuildRoles"),
    getChannel: method(client, "getChannel"), getThreadMember: method(client, "getThreadMember"),
    getThread: method(client, "getWebhookThreadPublicationThread"), getMessage: method(client, "getWebhookThreadPublicationMessage"),
    write: write ? { publish: method(client, "executeWebhookThreadPublication"), checkpoint: method(store, "checkpointWebhookThreadPublication"),
      reserve: method(store, "reserve"), finish: method(store, "finish"), coordinate: method(deps.writeCoordinator, "runWebhookThreadPublication") } : null,
    assertCurrent,
  }
}
interface Context {
  ports: ReturnType<typeof capturePorts>
  ids: Identity
  options: Readonly<RequestOptions>
  existingThreadId: string | null
}
interface Authored extends Context { request: NormalizedWebhookThreadPublicationRequest; requestDigest: string }
interface Check { (): Promise<void>; guard(): void }
class LostOwnership extends Error {}
class ChangedResource extends Error {}
class MissingResource extends Error {}
function equal(a: unknown, b: unknown): boolean { return stableString(a) === stableString(b) }
function nativeInput(r: NormalizedWebhookThreadPublicationRequest) {
  return { content: r.content, target: r.target, allowedMentions: discordAllowedMentions(r.notifyUserIds, false) }
}
function forum(type: number): boolean { return type === TYPES.forum || type === TYPES.media }
function defaults(channel: DiscordChannel) {
  const duration = channel.default_auto_archive_duration
  const slowmode = channel.default_thread_rate_limit_per_user
  return { ...(duration === undefined ? {} : { archiveDuration: webhookThreadDuration(duration) }),
    ...(slowmode === undefined ? {} : { slowmode: webhookThreadSlowmode(slowmode) }) }
}
function sameThreadJoin(thread: WebhookPublicationThread, context: Pick<Context, "ids">, parentType: number, threadId: string) {
  const { ids } = context
  if (thread.threadId !== threadId || threadId === ids.parentChannelId || thread.guildId !== ids.guildId || thread.parentChannelId !== ids.parentChannelId) throw new ChangedResource()
  if (thread.type === TYPES.privateThread ? parentType !== TYPES.text : thread.type === TYPES.announcementThread ? parentType !== TYPES.announcement
    : thread.type !== TYPES.publicThread || parentType !== TYPES.text && !forum(parentType)) throw new ChangedResource()
  if (forum(parentType) && !Array.isArray(thread.appliedTagIds)) return fail()
}
function assertMessage(message: WebhookPublicationMessage, ids: Identity, threadId: string, messageId?: string, request?: NormalizedWebhookThreadPublicationRequest) {
  webhookThreadId(message.messageId)
  if (message.webhookId !== ids.webhookId || message.threadId !== threadId || message.guildId !== undefined && message.guildId !== ids.guildId
    || messageId !== undefined && message.messageId !== messageId || request && (message.content !== request.content || !equal(message.notifyUserIds, request.notifyUserIds) || message.pinned)) throw new ChangedResource()
}
function messageEffect(message: WebhookPublicationMessage) {
  const { guildId: _guild, thread: _embedded, ...effect } = message
  return effect
}
function assertThreadEffect(thread: WebhookPublicationThread, built: BuiltPlan, selection: WebhookThreadPublicationTarget): void {
  if (thread.archived) fail()
  if (built.before) {
    const expected = { ...built.before, archived: false, archiveTimestamp: thread.archiveTimestamp }
    if (!equal(thread, expected)) fail()
    return
  }
  const parent = built.authority.parentDefaults
  if (selection.kind !== "new-post" || thread.type !== TYPES.publicThread || thread.name !== selection.name || thread.locked
    || !equal(thread.appliedTagIds, selection.appliedTagIds) || parent.archiveDuration !== undefined && parent.archiveDuration !== thread.archiveDuration
    || parent.slowmode !== undefined && parent.slowmode !== thread.slowmode) fail()
}
export class WebhookThreadPublicationService {
  readonly #deps: WebhookThreadPublicationServiceOptions
  readonly #key: Uint8Array
  readonly #planKey: Uint8Array
  constructor(options: WebhookThreadPublicationServiceOptions) {
    if (!(options.verificationKey instanceof Uint8Array) || options.verificationKey.length < 32) fail()
    this.#key = Uint8Array.from(options.verificationKey)
    this.#planKey = Uint8Array.from(options.planKey ?? createReviewedPlanKey())
    this.#deps = { ...options }
  }
  assertPortsAvailable(write: boolean): void { capturePorts(this.#deps, write) }
  #context(applicationId: string, botId: string, authored: WebhookThreadPublicationRequest, options: RequestOptions, write = true): Authored {
    const request = normalizeWebhookThreadPublicationRequest(authored)
    const ids = identity(applicationId, botId, request)
    webhookThreadPublicationBody(nativeInput(request))
    return { ids, request, ports: capturePorts(this.#deps, write), requestDigest: keyed(this.#key, "request", { identity: ids, request }), existingThreadId: request.target.kind === "existing-thread" ? request.target.threadId : null, options: captureNativeRequestOptions(options) }
  }
  #guard(context: Context, write?: NormalizedWebhookThreadPublicationRequest): void {
    const { ids, existingThreadId } = context
    const { policy } = this.#deps
    if (context.options.signal?.aborted) fail()
    context.ports.assertCurrent()
    policy.assertWebhookThreadParentReadable(ids.guildId, ids.parentChannelId, ids.webhookId)
    if (existingThreadId !== null) policy.assertWebhookThreadMessageReadable(ids.guildId, ids.parentChannelId, ids.webhookId, existingThreadId)
    if (write) {
      if (!context.ports.write) fail()
      if (existingThreadId === null) policy.assertWebhookPostCreationAllowed(ids.guildId, ids.parentChannelId, ids.webhookId)
      else policy.assertWebhookThreadPublicationAllowed(ids.guildId, ids.parentChannelId, ids.webhookId, existingThreadId)
      policy.assertNotificationUsers(write.notifyUserIds)
    }
  }
  async #owned(ctx: Context, row: WebhookThreadPublicationReceipt) {
    try {
      const current = captureWebhookThreadReceipt(await ctx.ports.getReceipt(WEBHOOK_THREAD_KIND, row.operationKeyHash))
      if (!sameWebhookThreadReceipt(current, row)) throw new LostOwnership()
    } catch { throw new LostOwnership() }
  }
  #check(context: Context, write?: NormalizedWebhookThreadPublicationRequest, owner?: () => WebhookThreadPublicationReceipt): Check {
    const guard = () => this.#guard(context, write)
    return Object.assign(async () => {
      guard()
      if (owner) { await this.#owned(context, owner()); guard() }
    }, { guard })
  }
  async #read<T>(check: Check, run: () => Promise<T>, resource?: keyof typeof UNKNOWN_RESOURCE_CODES): Promise<T> {
    await check()
    check.guard()
    let value: T
    try { value = captureWebhookThreadValue(await run()) }
    catch (cause) {
      check.guard()
      if (resource === "message" && cause instanceof WebhookThreadMessageDriftError) throw cause
      if (resource && cause instanceof DiscordApiError && cause.status === 404 && cause.code === UNKNOWN_RESOURCE_CODES[resource]) throw new MissingResource()
      return fail()
    }
    await check()
    return value
  }
  #authority(ctx: Context, check: Check) { return readWebhookThreadAuthority(ctx, check, this.#read.bind(this), this.#key) }
  #thread(ctx: Context, check: Check, authority: Authority, threadId: string, requireArchivedMembership: boolean) {
    return readJoinedWebhookThread(ctx, check, this.#read.bind(this), authority, threadId, requireArchivedMembership)
  }
  async #build(ctx: Authored, check: Check) {
    const { ids, request } = ctx
    const authority = await this.#authority(ctx, check)
    const selection = request.target
    const requiredPermissions: DiscordPermissionName[] = [...READ_PERMISSIONS]
    let before: WebhookPublicationThread | null = null
    if (selection.kind === "existing-thread") {
      before = await this.#thread(ctx, check, authority, selection.threadId, true)
      if (before.archived && !selection.acknowledgeThreadReopening) fail()
      requiredPermissions.push("SEND_MESSAGES_IN_THREADS")
      if (before.locked) requiredPermissions.push("MANAGE_THREADS")
    } else {
      if (!forum(authority.parent.type) || (BigInt(authority.parent.flags!) & BigInt(DISCORD_CHANNEL_FLAGS.requireTag)) !== 0n && !selection.appliedTagIds.length) fail()
      requiredPermissions.push("SEND_MESSAGES")
      const selected = selection.appliedTagIds.map(id => authority.availableTags.find(t => t.id === id) ?? fail())
      if (selected.some(t => t.moderated)) requiredPermissions.push("MANAGE_THREADS")
    }
    // The parent supplies inherited overwrites; SEND_MESSAGES_IN_THREADS applies only inside its child
    const permissions = evidence.permissions(authority.principal, requiredPermissions.filter(p => p !== "SEND_MESSAGES_IN_THREADS"), true, "webhook thread publisher")
    if (before && !evidence.hasPermission(permissions, "SEND_MESSAGES_IN_THREADS")) fail()
    const display = { ...ids, status: "planned" as const, operationKeyHash: request.operationKeyHash, requestDigest: ctx.requestDigest,
      content: request.content, notifyUserIds: [...request.notifyUserIds], reviewReason: request.reviewReason, target: selection, acknowledgeWebhookPublication: true as const,
      parentType: authority.parent.type, archived: before?.archived ?? null, locked: before?.locked ?? null, requiredPermissions, warnings: webhookThreadPublicationWarnings(selection.kind) }
    const digest = keyed(this.#planKey, "plan", { display, before, authorityDigest: authority.authorityDigest })
    const reviewed = { ...display, digest }
    return { plan: { ...reviewed, reviewProof: webhookThreadPublicationReviewProof(this.#key, reviewed) }, before, authority }
  }
  async #unspent(ctx: Authored) {
    const check = this.#check(ctx, ctx.request)
    await check()
    if (await ctx.ports.getReceipt(WEBHOOK_THREAD_KIND, ctx.request.operationKeyHash) !== undefined) fail()
    await check()
  }
  async plan(applicationId: string, botId: string, authored: WebhookThreadPublicationRequest, options: RequestOptions = {}): Promise<WebhookThreadPublicationPlan> {
    const ctx = this.#context(applicationId, botId, authored, options)
    await this.#unspent(ctx)
    const built = await this.#build(ctx, this.#check(ctx, ctx.request))
    await this.#unspent(ctx)
    return built.plan
  }
  async #observe(ctx: Context, check: Check, threadId: string, messageId: string, request?: NormalizedWebhookThreadPublicationRequest, authorityBefore?: Authority) {
    const first = authorityBefore ?? await this.#authority(ctx, check)
    const a = await this.#thread(ctx, check, first, threadId, false)
    const current = await this.#authority(ctx, check)
    if (current.authorityDigest !== first.authorityDigest) throw new ChangedResource()
    let message: WebhookPublicationMessage
    try {
      message = captureWebhookPublicationMessage(await this.#read(check, () => ctx.ports.getMessage(ctx.ids.webhookId, current.token, threadId, messageId, ctx.options), "message"))
    } catch (cause) {
      if (cause instanceof WebhookThreadMessageDriftError) {
        if (cause.messageId === messageId && cause.threadId === threadId && cause.webhookId === ctx.ids.webhookId && (cause.guildId === undefined || cause.guildId === ctx.ids.guildId)) throw new ChangedResource()
        return fail()
      }
      throw cause
    }
    assertMessage(message, ctx.ids, threadId, messageId, request)
    const refreshed = await this.#authority(ctx, check)
    const b = await this.#thread(ctx, check, refreshed, threadId, false)
    if (first.authorityDigest !== refreshed.authorityDigest || !equal(a, b) || message.thread && !equal(message.thread, a)) throw new ChangedResource()
    return { message, thread: b, authorityDigest: refreshed.authorityDigest }
  }
  async get(applicationId: string, botId: string, lookup: WebhookThreadMessageLookupRequest, options: RequestOptions = {}): Promise<WebhookThreadMessageAuditResult> {
    const request = normalizeWebhookThreadMessageLookupRequest(lookup)
    const ids = identity(applicationId, botId, request)
    const ctx = { ids, options: captureNativeRequestOptions(options), existingThreadId: request.threadId, ports: capturePorts(this.#deps, false) }
    const check = this.#check(ctx)
    const { message } = await this.#observe(ctx, check, request.threadId, request.messageId)
    await check()
    return { ...ids, status: "ok", threadId: request.threadId, messageId: request.messageId, content: message.content, notifyUserIds: [...message.notifyUserIds], timestamp: message.timestamp }
  }
  #checkpointProof(row: WebhookThreadPublicationReceipt) {
    const { effectDigest: _effect, receiptProof: _receipt, status: _status, error: _error, verification: _verification, ...reservation } = row
    return keyed(this.#key, "checkpoint", { ...reservation, checkpointProof: null })
  }
  #receiptProof(row: WebhookThreadPublicationReceipt) { return keyed(this.#key, "receipt", { ...row, receiptProof: null }) }
  #complete(ctx: Authored, row: WebhookThreadPublicationReceipt): boolean {
    return row.status === "completed" && row.applicationId === ctx.ids.applicationId && row.botId === ctx.ids.botId && row.guildId === ctx.ids.guildId
      && row.parentChannelId === ctx.ids.parentChannelId && row.webhookId === ctx.ids.webhookId && row.existingThreadId === ctx.existingThreadId
      && row.operationKeyHash === ctx.request.operationKeyHash && row.requestDigest === ctx.requestDigest
      && row.checkpointProof === this.#checkpointProof(row) && row.receiptProof === this.#receiptProof(row)
  }
  #effect(ctx: Authored, observed: Observation) {
    return keyed(this.#key, "effect", { ids: ctx.ids, requestDigest: ctx.requestDigest, thread: observed.thread,
      message: messageEffect(observed.message), authorityDigest: observed.authorityDigest })
  }
  async verify(applicationId: string, botId: string, authored: WebhookThreadPublicationRequest, options: RequestOptions = {}): Promise<WebhookThreadPublicationVerificationResult> {
    const ctx = this.#context(applicationId, botId, authored, options, false)
    this.#guard(ctx)
    let row: WebhookThreadPublicationReceipt
    try { row = captureWebhookThreadReceipt(await ctx.ports.getReceipt(WEBHOOK_THREAD_KIND, ctx.request.operationKeyHash)) }
    catch { this.#guard(ctx); return { ...ctx.ids, status: "unproven" } }
    this.#guard(ctx)
    if (!this.#complete(ctx, row)) return { ...ctx.ids, status: "unproven" }
    const check = this.#check(ctx, undefined, () => row)
    try {
      const observed = await this.#observe(ctx, check, row.threadId!, row.messageId!, ctx.request)
      await check()
      return { ...ctx.ids, status: this.#effect(ctx, observed) === row.effectDigest ? "match" : "drift" }
    } catch (error) {
      this.#guard(ctx)
      try { await this.#owned(ctx, row) } catch { this.#guard(ctx); return { ...ctx.ids, status: "unproven" } }
      this.#guard(ctx)
      return { ...ctx.ids, status: error instanceof ChangedResource || error instanceof MissingResource ? "drift" : "unproven" }
    }
  }
  async #publish(ctx: Authored, built: BuiltPlan, planDigest: string, enter: ReturnType<typeof takeWebhookThreadReservation>, admit: (failure: WebhookThreadPublicationExecutionError) => void) {
    const { ids, request } = ctx
    const { activityStore } = this.#deps
    const write = ctx.ports.write ?? fail()
    const execution = { ...ids, operationKeyHash: request.operationKeyHash, planDigest }
    const reservation = captureWebhookThreadReceipt({ ...execution, kind: WEBHOOK_THREAD_KIND, activityId: (this.#deps.randomId ?? randomUUID)(),
      timestamp: (this.#deps.clock ?? (() => new Date()))().toISOString(), resourceId: ids.webhookId, existingThreadId: ctx.existingThreadId,
      threadId: null, messageId: null, responseDigest: null, checkpointProof: null, effectDigest: null, receiptProof: null,
      requestDigest: ctx.requestDigest, error: null, status: "pending", verification: null })
    let owner = reservation
    let reservationInvoked = false
    let reserved = false
    let refused = false
    let stage: "reserve" | "pending-audit" | "precondition" | "dispatch" | "checkpoint" | "readback" | "terminal" = "reserve"
    const progress = { mutationAttempted: false, responseMatched: false, responseCheckpointed: false, readbackMatched: false, terminalRecorded: false, auditRecorded: false }
    const check = this.#check(ctx, request, () => owner)
    try {
      const claim = await enter(() => this.#guard(ctx, request), () => {
        reservationInvoked = true
        return write.reserve(reservation)
      })
      if (claim.created !== true || !sameWebhookThreadReceipt(captureWebhookThreadReceipt(claim.receipt), reservation)) throw new LostOwnership()
      reserved = true
      stage = "precondition"
      await check()
      stage = "pending-audit"
      await activityStore.append(webhookThreadActivity(owner))
      stage = "precondition"
      await check()
      const final = await this.#build(ctx, check)
      await check()
      if (final.plan.digest !== planDigest || built.plan.digest !== planDigest) fail()
      const input = nativeInput(request)
      const publish = write.publish
      const token = final.authority.token
      this.#deps.limiter.reserve(ctx.existingThreadId ?? ids.parentChannelId)
      this.#guard(ctx, request)
      stage = "dispatch"
      let raw: WebhookPublicationMessage
      try {
        progress.mutationAttempted = true
        raw = await publish(ids.webhookId, token, input, ctx.options)
      }
      catch (cause) {
        refused = cause instanceof DiscordApiError && REFUSALS.has(cause.status)
        throw cause
      }
      const response = captureWebhookPublicationMessage(raw)
      await check()
      assertMessage(response, ids, ctx.existingThreadId ?? webhookThreadId(response.threadId), undefined, request)
      if (response.threadId === ids.parentChannelId) fail()
      if (response.thread) {
        sameThreadJoin(response.thread, ctx, final.authority.parent.type, response.threadId)
        assertThreadEffect(response.thread, final, request.target)
      }
      progress.responseMatched = true
      stage = "checkpoint"
      const associated = { ...owner, threadId: response.threadId, messageId: response.messageId, responseDigest: keyed(this.#key, "response", response) }
      const checkpoint = captureWebhookThreadReceipt({ ...associated, checkpointProof: this.#checkpointProof(associated) })
      assertWebhookThreadAdvance(owner, checkpoint)
      await write.checkpoint(owner, checkpoint)
      owner = checkpoint
      await this.#owned(ctx, owner)
      progress.responseCheckpointed = true
      stage = "readback"
      this.#guard(ctx, request)
      const observed = await this.#observe(ctx, check, response.threadId, response.messageId, request, final.authority)
      await check()
      if (!equal(messageEffect(response), messageEffect(observed.message)) || response.thread && !equal(response.thread, observed.thread)) fail()
      assertThreadEffect(observed.thread, final, request.target)
      progress.readbackMatched = true
      stage = "terminal"
      const terminal = { ...owner, status: "completed" as const, verification: "match" as const, effectDigest: this.#effect(ctx, observed) }
      const completed = captureWebhookThreadReceipt({ ...terminal, receiptProof: this.#receiptProof(terminal) })
      await activityStore.append(webhookThreadActivity(completed))
      progress.auditRecorded = true
      await check()
      await write.finish(completed)
      owner = completed
      await this.#owned(ctx, completed)
      progress.terminalRecorded = true
      this.#guard(ctx, request)
      return completed
    } catch (cause) {
      if (!reservationInvoked) throw cause
      const uncertain = progress.mutationAttempted && !refused
      const recordFailure = ["reserve", "pending-audit", "checkpoint", "terminal"].includes(stage)
      let error: WebhookThreadFailureCode = cause instanceof LostOwnership ? "ownership-lost" : refused ? "refused" : recordFailure ? "record-unavailable" : uncertain ? "mutation-unproven" : "precondition"
      let status: WebhookThreadPublicationFailureResult["status"] = recordFailure ? "record-failed" : uncertain ? "uncertain" : "failed"
      if (reserved && !recordFailure && !(cause instanceof LostOwnership)) {
        try {
          await this.#owned(ctx, owner)
          const terminal = captureWebhookThreadReceipt({ ...owner, status: uncertain ? "uncertain" : "failed", error })
          await activityStore.append(webhookThreadActivity(terminal))
          progress.auditRecorded = true
          await this.#owned(ctx, owner)
          await write.finish(terminal)
          await this.#owned(ctx, terminal)
          progress.terminalRecorded = true
        } catch (recordError) {
          status = "record-failed"
          error = recordError instanceof LostOwnership ? "ownership-lost" : "record-unavailable"
        }
      }
      const failure = new WebhookThreadPublicationExecutionError(Object.freeze({ ...execution, status, error, activityId: reserved ? reservation.activityId : null, ...progress }))
      admit(failure)
      throw failure
    }
  }
  async execute(applicationId: string, botId: string, authored: WebhookThreadPublicationRequest, planDigest: string, options: RequestOptions = {}): Promise<WebhookThreadPublicationResult> {
    requireReviewedPlanDigest(planDigest)
    const ctx = this.#context(applicationId, botId, authored, options)
    const check = this.#check(ctx, ctx.request)
    let admitted: WebhookThreadPublicationExecutionError | undefined
    let duplicate = false
    try {
      await this.#unspent(ctx)
      const built = await this.#build(ctx, check)
      if (built.plan.digest !== planDigest) fail()
      await check()
      const intent: WriteCoordinationIntent = captureWebhookThreadValue({ kind: WEBHOOK_THREAD_KIND, operationKeyHash: ctx.request.operationKeyHash, planDigest,
        targets: webhookThreadTargets({ ...ctx.ids, existingThreadId: ctx.existingThreadId }) })
      const write = ctx.ports.write ?? fail()
      const result = await write.coordinate(intent, async gate => {
        const enter = takeWebhookThreadReservation(gate, intent)
        const previous = await ctx.ports.getReceipt(WEBHOOK_THREAD_KIND, ctx.request.operationKeyHash)
        if (previous !== undefined) {
          await check()
          const row = captureWebhookThreadReceipt(previous)
          if (!this.#complete(ctx, row) || row.planDigest !== planDigest) fail()
          const owned = this.#check(ctx, ctx.request, () => row)
          const observed = await this.#observe(ctx, owned, row.threadId!, row.messageId!, ctx.request)
          await owned()
          if (this.#effect(ctx, observed) !== row.effectDigest) fail()
          duplicate = true
          return row
        }
        return this.#publish(ctx, built, planDigest, enter, failure => { admitted = failure })
      })
      const settled = captureWebhookThreadReceipt(result)
      if (duplicate || !this.#complete(ctx, settled) || settled.planDigest !== planDigest) fail()
      return { ...ctx.ids, status: "completed", verification: "match", operationKeyHash: ctx.request.operationKeyHash, planDigest,
        activityId: settled.activityId, threadId: settled.threadId!, messageId: settled.messageId! }
    } catch (error) {
      const candidate = error instanceof WriteCoordinationQuarantinedError ? error.cause : error
      if (candidate instanceof WebhookThreadPublicationExecutionError) {
        if (candidate === admitted) throw candidate
        return fail()
      }
      throw error
    }
  }
}

interface Authority {
  token: string
  webhook: Awaited<ReturnType<DiscordClient["getWebhookWithToken"]>>
  parent: Parameters<typeof evidence.permissions>[0]["parent"]
  principal: Parameters<typeof evidence.permissions>[0]
  parentDefaults: ReturnType<typeof defaults>
  availableTags: Array<{ id: string; moderated: boolean }>
  authorityDigest: string
}
interface Observation { message: WebhookPublicationMessage; thread: WebhookPublicationThread; authorityDigest: string }
interface BuiltPlan { plan: WebhookThreadPublicationPlan; before: WebhookPublicationThread | null; authority: Authority }

interface JoinedContext {
  ids: Identity
  options: Readonly<RequestOptions>
  ports: Pick<Context["ports"], "getCredential" | "getWebhookWithToken" | "getGuild" | "getGuildMember" | "getGuildRoles" | "getChannel" | "getThreadMember" | "getThread">
}
type JoinedRead = <T>(check: Check, run: () => Promise<T>, resource?: keyof typeof UNKNOWN_RESOURCE_CODES) => Promise<T>
export async function readWebhookThreadAuthority(ctx: JoinedContext, check: Check, read: JoinedRead, key: Uint8Array): Promise<Authority> {
  const { ids, options } = ctx
  const client = ctx.ports
  const token = await read(check, () => client.getCredential(ids.webhookId))
  const hook = await read(check, () => client.getWebhookWithToken(ids.webhookId, token, options), "webhook")
  if (hook.id !== ids.webhookId || hook.type !== 1 || hook.guildId !== ids.guildId || hook.channelId !== ids.parentChannelId) throw new ChangedResource()
  const guild = evidence.guild(await read(check, () => client.getGuild(ids.guildId, options)), ids.guildId)
  const member = evidence.member(await read(check, () => client.getGuildMember(ids.guildId, ids.botId, options)), ids.botId, true)
  const roles = evidence.roles(await read(check, () => client.getGuildRoles(ids.guildId, options)), ids.guildId, [member])
  webhookThreadId(guild.owner_id)
  for (const role of roles) webhookThreadId(role.id)
  const channel = await read(check, () => client.getChannel(ids.parentChannelId, options), "channel")
  if (channel.id !== ids.parentChannelId || channel.guild_id !== ids.guildId || typeof channel.name !== "string" || !channel.name.length) throw new ChangedResource()
  const overwrites = evidence.overwrites(channel.permission_overwrites, new Set(roles.map(role => role.id)))
  for (const overwrite of overwrites) webhookThreadId(overwrite.id)
  const parent = { ...channel, guild_id: ids.guildId, name: channel.name, permission_overwrites: overwrites }
  let availableTags: Array<{ id: string; moderated: boolean }> = []
  if (forum(parent.type)) {
    if (typeof parent.flags !== "number" || !Number.isSafeInteger(parent.flags) || parent.flags < 0) fail()
    assertForumTags(parent.available_tags)
    availableTags = parent.available_tags.map(tag => ({ id: webhookThreadId(tag.id), moderated: tag.moderated })).sort((a,b) => a.id.localeCompare(b.id))
  }
  const parentDefaults = defaults(parent)
  const principal = { guildId: ids.guildId, guildOwnerId: guild.owner_id, member, parent, roles, subjectId: ids.botId }
  evidence.permissions(principal, READ_PERMISSIONS, true, "webhook thread reader")
  const authorityDigest = keyed(key, "authority", { ids, credential: keyed(key, "credential", token), hook: { type: hook.type, applicationId: hook.applicationId },
    ownerId: guild.owner_id, memberRoles: [...member.roles].sort(), roles: roles.map(({ id, permissions, position, managed }) => ({ id, permissions, position, managed })).sort((a,b) => a.id.localeCompare(b.id)),
    parentType: parent.type, overwrites, availableTags, parentDefaults, ...(parent.flags === undefined ? {} : { flags: parent.flags }) })
  return { token, webhook: hook, parent, parentDefaults, principal, availableTags, authorityDigest }
}
export async function readJoinedWebhookThread(ctx: JoinedContext, check: Check, read: JoinedRead, authority: Authority, threadId: string, requireArchivedMembership: boolean) {
  const client = ctx.ports
  const thread = captureWebhookPublicationThread(await read(check, () => client.getThread(threadId, ctx.options), "channel"))
  sameThreadJoin(thread, ctx, authority.parent.type, threadId)
  if (thread.appliedTagIds?.some(id => forum(authority.parent.type) && !authority.availableTags.some(tag => tag.id === id))) fail()
  if (thread.type === TYPES.privateThread || requireArchivedMembership && thread.archived) {
    evidence.threadMember(await read(check, () => client.getThreadMember(threadId, ctx.ids.botId, ctx.options)), threadId, ctx.ids.botId)
  }
  return thread
}
