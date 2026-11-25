import { createHmac, randomUUID } from "node:crypto"
import { types } from "node:util"
import type { ActivityStore } from "./activity-log.js"
import { DISCORD_CHANNEL_TYPES } from "./constants.js"
import { readWebhookThreadMessageEvidence, type DiscordClient } from "./discord-client.js"
import { DiscordApiError, WebhookThreadMessageChangeExecutionError, WriteCoordinationQuarantinedError } from "./errors.js"
import type { InteractionLimiter } from "./interaction-limiter.js"
import { discordAllowedMentions } from "./message-safety.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { stableString } from "./normalize.js"
import type { OperationStore } from "./operation-store.js"
import type { DiscordPermissionName } from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, requireReviewedPlanDigest } from "./reviewed-plan.js"
import { threadAuthorityEvidence } from "./thread-governance-service.js"
import type { DiscordChannel, RequestOptions } from "./types.js"
import type { WebhookCredentialStore } from "./webhook-credential-store.js"
import { captureWebhookThreadExistingMessage, invalidWebhookThreadChange as fail, normalizeWebhookThreadMessageChangeRequest, webhookThreadEditBody, webhookThreadEmbeddedDigest,
  type NormalizedWebhookThreadMessageChangeRequest, type WebhookThreadExistingMessage, type WebhookThreadExistingMessageView, type WebhookThreadMessageChangeRequest } from "./webhook-thread-message-change.js"
import { assertWebhookThreadChangeAdvance, captureWebhookThreadChangeReceipt, sameWebhookThreadChangeReceipt, WEBHOOK_THREAD_CHANGE_KIND,
  webhookThreadChangeActivity, webhookThreadChangeTargets, type WebhookThreadChangeReceipt, type WebhookThreadFailureCode } from "./webhook-thread-message-change-proof.js"
import { captureWebhookThreadValue, normalizeWebhookThreadMessageLookupRequest, webhookThreadId, type WebhookPublicationThread, type WebhookThreadMessageLookupRequest } from "./webhook-thread-publication.js"
import { readJoinedWebhookThread, readWebhookThreadAuthority, webhookThreadPortCapture } from "./webhook-thread-publication-service.js"
import { takeWebhookThreadChangeReservation, type WriteCoordinator, type WriteCoordinationIntent } from "./write-coordination.js"

type Action = WebhookThreadMessageChangeRequest["action"]
interface Identity extends WebhookThreadMessageLookupRequest { schemaVersion: 1; applicationId: string; botId: string }
export interface WebhookThreadExistingMessageAuditResult extends Identity, WebhookThreadExistingMessageView { status: "ok" }
export interface WebhookThreadMessageChangePlan extends Identity {
  action: Action; status: "planned"; operationKeyHash: string; requestDigest: string; digest: string; reviewProof: string; reviewReason: string
  acknowledgeWebhookMessageChange: true; acknowledgeLimitedVisibleEvidence: true; acknowledgeIrreversibleDeletion: boolean
  before: WebhookThreadExistingMessageView; after: { content: string; notifyUserIds: string[]; suppressEmbeds: true } | null
  noOp: boolean; parentType: number; archived: boolean; locked: boolean; requiredPermissions: string[]; warnings: string[]
}
interface Execution extends Identity { action: Action; operationKeyHash: string; planDigest: string }
export interface WebhookThreadMessageChangeResult extends Execution { status: "completed" | "no-op"; verification: "match"; activityId: string | null }
export interface WebhookThreadMessageChangeFailureResult extends Execution {
  status: "failed" | "uncertain" | "record-failed"; error: WebhookThreadFailureCode; activityId: string | null
  mutationAttempted: boolean; responseMatched: boolean; readbackMatched: boolean; terminalRecorded: boolean; auditRecorded: boolean
}
export interface WebhookThreadMessageChangeVerificationResult extends Identity { action: Action; status: "match" | "drift" | "unproven" }
type NativePort = Pick<DiscordClient, "getWebhookWithToken" | "getGuild" | "getGuildMember" | "getGuildRoles" | "getChannel" | "getThreadMember">
  & Partial<Pick<DiscordClient, "getWebhookThreadPublicationThread" | "getWebhookThreadExistingMessage" | "editWebhookThreadMessage" | "deleteWebhookThreadMessage">>
export interface WebhookThreadMessageChangeServiceOptions {
  policy: Pick<ScopePolicy, "assertWebhookThreadParentReadable" | "assertWebhookThreadMessageReadable" | "assertWebhookThreadEditAllowed" | "assertWebhookThreadDeleteAllowed" | "assertChannelDeletable" | "assertNotificationUsers">
  client: NativePort; credentialStore: Pick<WebhookCredentialStore, "read">; limiter: Pick<InteractionLimiter, "reserve">; operationStore: OperationStore
  activityStore: ActivityStore; writeCoordinator: WriteCoordinator; verificationKey: Uint8Array; planKey?: Uint8Array; clock?: () => Date; randomId?: () => string
}
const REFUSALS = new Set([400, 401, 403, 404, 405, 413, 415, 422])
const READ_PERMISSIONS = ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY"] as const
const MESSAGE_ROUTE = "/webhooks/{webhook.id}/{webhook.token}/messages/{message.id}"
const UNKNOWN_MESSAGE = 10008
export function webhookThreadMessageChangeWarnings(action: Action): string[] {
  return [
    "Review covers bounded visible evidence. Discord can omit suppressed embeds and other hidden data.",
    "Verification observes the selected message and surviving thread. Activity counters, rendering, and notification delivery are outside its coverage.",
    action === "edit" ? "Editing keeps embed suppression on and omits unselected rich fields. Discord controls the edited timestamp and webhook acceptance." : "Deletion permanently removes the exact message, including hidden contents. GuildControl cannot recover it.",
  ]
}
function keyed(key: Uint8Array, domain: "request" | "review" | "plan" | "effect" | "receipt", value: unknown) {
  return "hmac-sha256:" + createHmac("sha256", key).update("guildcontrol-webhook-thread-message-change-" + domain + ".v1\0").update(stableString(value)).digest("hex")
}
export function webhookThreadMessageChangeVerificationKey(token: string): Uint8Array {
  if (typeof token !== "string" || !token.length) return fail()
  return createHmac("sha256", token).update("guildcontrol-webhook-thread-message-change-verification-key.v1\0").digest()
}
function identity(app: string, bot: string, r: WebhookThreadMessageLookupRequest): Identity {
  return { schemaVersion: 1, applicationId: webhookThreadId(app), botId: webhookThreadId(bot), guildId: r.guildId, parentChannelId: r.parentChannelId, webhookId: r.webhookId, threadId: r.threadId, messageId: r.messageId }
}
export function webhookThreadMessageChangeRequestDigest(key: Uint8Array, applicationId: string, botId: string, authored: WebhookThreadMessageChangeRequest): string {
  const request = normalizeWebhookThreadMessageChangeRequest(authored)
  return keyed(key, "request", { identity: identity(applicationId, botId, request), request })
}
export function webhookThreadMessageChangeReviewProof(key: Uint8Array, plan: Omit<WebhookThreadMessageChangePlan, "reviewProof">): string {
  return keyed(key, "review", captureWebhookThreadValue(plan))
}
function capturePorts(deps: WebhookThreadMessageChangeServiceOptions, selected: "read" | Action) {
  const { method, assertCurrent } = webhookThreadPortCapture()
  const c = deps.client, p = deps.policy, store = deps.operationStore
  const read = {
    getCredential: method(deps.credentialStore, "read"), getReceipt: method(store, "get"), getWebhookWithToken: method(c, "getWebhookWithToken"),
    getGuild: method(c, "getGuild"), getGuildMember: method(c, "getGuildMember"), getGuildRoles: method(c, "getGuildRoles"),
    getChannel: method(c, "getChannel"), getThreadMember: method(c, "getThreadMember"), getThread: method(c, "getWebhookThreadPublicationThread"),
    getMessage: method(c, "getWebhookThreadExistingMessage"), parentReadable: method(p, "assertWebhookThreadParentReadable"), threadReadable: method(p, "assertWebhookThreadMessageReadable"),
  }
  const mutation = selected === "edit" ? { action: selected, edit: method(c, "editWebhookThreadMessage"), allowed: method(p, "assertWebhookThreadEditAllowed"), notifications: method(p, "assertNotificationUsers") }
    : selected === "delete" ? { action: selected, remove: method(c, "deleteWebhookThreadMessage"), allowed: method(p, "assertWebhookThreadDeleteAllowed"), deletable: method(p, "assertChannelDeletable") } : null
  const write = mutation && { mutation, reserve: method(store, "reserve"), finish: method(store, "finish"), append: method(deps.activityStore, "append"),
    limit: method(deps.limiter, "reserve"), coordinate: method(deps.writeCoordinator, "runWebhookThreadMessageChange") }
  return { ...read, write, assertCurrent }
}
interface Context { ids: Identity; ports: ReturnType<typeof capturePorts>; options: Readonly<RequestOptions>; verifiedDeletionThread?: DiscordChannel }
interface Authored extends Context { request: NormalizedWebhookThreadMessageChangeRequest; requestDigest: string }
interface Check { (): Promise<void>; guard(): void }
type Authority = Awaited<ReturnType<typeof readWebhookThreadAuthority>>
interface Observation { message: WebhookThreadExistingMessage | null; thread: WebhookPublicationThread; authority: Authority }
class LostOwnership extends Error {}
function dataField(value: unknown, name: string): unknown {
  if (!value || typeof value !== "object" || types.isProxy(value)) return undefined
  return Object.getOwnPropertyDescriptor(value, name)?.value
}
function definiteRefusal(error: unknown, action: Action) {
  if (!error || typeof error !== "object" || types.isProxy(error) || Object.getPrototypeOf(error) !== DiscordApiError.prototype) return false
  const status = dataField(error, "status")
  return typeof status === "number" && REFUSALS.has(status) && dataField(error, "route") === MESSAGE_ROUTE && dataField(error, "method") === (action === "edit" ? "PATCH" : "DELETE")
}
function equal(a: unknown, b: unknown) { return stableString(a) === stableString(b) }
function desired(r: Extract<WebhookThreadMessageChangeRequest, { action: "edit" }>) {
  return { content: r.content, notifyUserIds: [...r.notifyUserIds], suppressEmbeds: true as const }
}
function matchesEdit(m: WebhookThreadExistingMessage, r: Extract<WebhookThreadMessageChangeRequest, { action: "edit" }>) {
  return m.editable && m.view.content === r.content && equal(m.view.notifyUserIds, r.notifyUserIds) && m.view.suppressEmbeds
}
function requiredPermissions(thread: WebhookPublicationThread, action: Action): DiscordPermissionName[] {
  return [...READ_PERMISSIONS, action === "edit" ? "SEND_MESSAGES_IN_THREADS" : "MANAGE_MESSAGES", ...(thread.locked ? ["MANAGE_THREADS" as const] : [])]
}
function execution(ctx: Authored, planDigest: string): Execution { return { ...ctx.ids, action: ctx.request.action, operationKeyHash: ctx.request.operationKeyHash, planDigest } }
function safeOptions(options: WebhookThreadMessageChangeServiceOptions): WebhookThreadMessageChangeServiceOptions {
  if (!options || types.isProxy(options) || ![Object.prototype, null].includes(Object.getPrototypeOf(options))) return fail()
  const result = Object.create(null) as WebhookThreadMessageChangeServiceOptions
  const keys = ["client", "policy", "credentialStore", "limiter", "operationStore", "activityStore", "writeCoordinator", "verificationKey", "planKey", "clock", "randomId"]
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== "string" || !keys.includes(key)) return fail()
    const property = Object.getOwnPropertyDescriptor(options, key)!
    if (!("value" in property) || !property.enumerable || property.value && types.isProxy(property.value)) return fail()
    if ((key === "clock" || key === "randomId") && property.value !== undefined && typeof property.value !== "function") return fail()
    Object.defineProperty(result, key, { enumerable: true, value: property.value })
  }
  return result
}
export class WebhookThreadMessageChangeService {
  readonly #deps: WebhookThreadMessageChangeServiceOptions
  readonly #key: Uint8Array
  readonly #planKey: Uint8Array
  constructor(options: WebhookThreadMessageChangeServiceOptions) {
    this.#deps = safeOptions(options)
    const { verificationKey, planKey } = this.#deps
    if (!types.isUint8Array(verificationKey) || planKey !== undefined && !types.isUint8Array(planKey)) fail()
    this.#key = new Uint8Array(verificationKey)
    this.#planKey = new Uint8Array(planKey ?? createReviewedPlanKey())
    if (this.#key.length < 32 || this.#planKey.length < 32) fail()
  }
  assertPortsAvailable(selected: "read" | Action): () => void {
    if (selected !== "read" && selected !== "edit" && selected !== "delete") return fail()
    return capturePorts(this.#deps, selected).assertCurrent
  }
  #context(app: string, bot: string, authored: WebhookThreadMessageChangeRequest, options: RequestOptions, read = false): Authored {
    const request = normalizeWebhookThreadMessageChangeRequest(authored)
    const ids = identity(app, bot, request)
    return { request, ids, requestDigest: keyed(this.#key, "request", { identity: ids, request }), options: captureNativeRequestOptions(options), ports: capturePorts(this.#deps, read ? "read" : request.action) }
  }
  #guard(ctx: Context, request?: NormalizedWebhookThreadMessageChangeRequest) {
    if (ctx.options.signal?.aborted) fail()
    const { guildId, parentChannelId, webhookId, threadId } = ctx.ids
    const ports = ctx.ports
    ports.assertCurrent()
    ports.parentReadable(guildId, parentChannelId, webhookId)
    ports.threadReadable(guildId, parentChannelId, webhookId, threadId)
    if (request) {
      const selected = ports.write?.mutation
      if (!selected || selected.action !== request.action) return fail()
      selected.allowed(guildId, parentChannelId, webhookId, threadId)
      if (selected.action === "edit" && request.action === "edit") selected.notifications(request.notifyUserIds)
      if (selected.action === "delete" && ctx.verifiedDeletionThread && selected.deletable(ctx.verifiedDeletionThread) !== guildId) fail()
    }
    ports.assertCurrent()
  }
  async #owned(ctx: Context, row: WebhookThreadChangeReceipt) {
    try {
      if (sameWebhookThreadChangeReceipt(row, captureWebhookThreadChangeReceipt(await ctx.ports.getReceipt(WEBHOOK_THREAD_CHANGE_KIND, row.operationKeyHash)))) return
    } catch {}
    throw new LostOwnership()
  }
  #check(ctx: Context, request?: NormalizedWebhookThreadMessageChangeRequest, row?: WebhookThreadChangeReceipt): Check {
    const guard = () => this.#guard(ctx, request)
    return Object.assign(async () => { guard(); if (row) { await this.#owned(ctx, row); guard() } }, { guard })
  }
  async #read<T>(check: Check, run: () => Promise<T>): Promise<T> {
    await check()
    check.guard()
    let value: T
    try { value = captureWebhookThreadValue(await run()) } catch { check.guard(); return fail() }
    await check()
    return value
  }
  #authority(ctx: Context, check: Check) { return readWebhookThreadAuthority(ctx, check, this.#read.bind(this), this.#key) }
  async #joined(ctx: Context, check: Check, authority: Authority) {
    const thread = await readJoinedWebhookThread(ctx, check, this.#read.bind(this), authority, ctx.ids.threadId, false)
    const selected = ctx.ports.write?.mutation
    if (selected) {
      const type = authority.parent.type
      if (selected.action === "edit" ? thread.archived : type === DISCORD_CHANNEL_TYPES.forum || type === DISCORD_CHANNEL_TYPES.media) fail()
      const required = requiredPermissions(thread, selected.action)
      const permissions = threadAuthorityEvidence.permissions(authority.principal, required.filter(p => p !== "SEND_MESSAGES_IN_THREADS"), true, "webhook thread message change")
      if (selected.action === "edit" && !threadAuthorityEvidence.hasPermission(permissions, "SEND_MESSAGES_IN_THREADS")) fail()
      if (selected.action === "delete") {
        ctx.verifiedDeletionThread = Object.freeze({ id: thread.threadId, guild_id: thread.guildId, parent_id: thread.parentChannelId, type: thread.type })
        if (selected.deletable(ctx.verifiedDeletionThread) !== ctx.ids.guildId) fail()
      }
    }
    return thread
  }
  #exact(message: WebhookThreadExistingMessage, ids: Identity) {
    if (message.threadId !== ids.threadId || message.messageId !== ids.messageId || message.webhookId !== ids.webhookId || message.guildId !== undefined && message.guildId !== ids.guildId) fail()
  }
  async #observe(ctx: Context, check: Check): Promise<Observation> {
    const first = await this.#authority(ctx, check)
    const thread = await this.#joined(ctx, check, first)
    const { ids, ports } = ctx
    await check()
    check.guard()
    let message: WebhookThreadExistingMessage | null = null
    try {
      const observed = await readWebhookThreadMessageEvidence(ports.getMessage, ids.webhookId, first.token, ids.threadId, ids.messageId, ctx.options)
      if (observed !== null) {
        message = captureWebhookThreadExistingMessage(observed)
        this.#exact(message, ids)
      }
    } catch { check.guard(); return fail() }
    await check()
    const authority = await this.#authority(ctx, check)
    const after = await this.#joined(ctx, check, authority)
    if (authority.authorityDigest !== first.authorityDigest || !equal(thread, after)
      || message?.embeddedThreadDigest !== undefined && message.embeddedThreadDigest !== webhookThreadEmbeddedDigest(authority.token, after)) fail()
    await check()
    return { message, authority, thread: after }
  }
  async get(app: string, bot: string, lookup: WebhookThreadMessageLookupRequest, options: RequestOptions = {}): Promise<WebhookThreadExistingMessageAuditResult> {
    const ctx = { ids: identity(app, bot, normalizeWebhookThreadMessageLookupRequest(lookup)), ports: capturePorts(this.#deps, "read"), options: captureNativeRequestOptions(options) }
    const { message } = await this.#observe(ctx, this.#check(ctx))
    if (!message) return fail()
    return { ...ctx.ids, status: "ok", ...message.view }
  }
  async #build(ctx: Authored, check: Check) {
    const observed = await this.#observe(ctx, check)
    const { request } = ctx
    const message = observed.message ?? fail()
    if (request.action === "edit" && (!message.editable || observed.thread.archived)) fail()
    const display = { ...ctx.ids, action: request.action, status: "planned" as const, operationKeyHash: request.operationKeyHash, requestDigest: ctx.requestDigest,
      reviewReason: request.reviewReason, acknowledgeWebhookMessageChange: true as const, acknowledgeLimitedVisibleEvidence: true as const, acknowledgeIrreversibleDeletion: request.action === "delete",
      before: message.view, after: request.action === "edit" ? desired(request) : null, noOp: request.action === "edit" && matchesEdit(message, request),
      parentType: observed.authority.parent.type, archived: observed.thread.archived, locked: observed.thread.locked, requiredPermissions: requiredPermissions(observed.thread, request.action),
      warnings: webhookThreadMessageChangeWarnings(request.action) }
    const digest = keyed(this.#planKey, "plan", { display, visible: message.visibleDigest, authority: observed.authority.authorityDigest, thread: observed.thread })
    const reviewed = { ...display, digest }
    return { plan: { ...reviewed, reviewProof: webhookThreadMessageChangeReviewProof(this.#key, reviewed) }, message, authority: observed.authority, thread: observed.thread }
  }
  async #unspent(ctx: Authored, check: Check) {
    await check()
    if (await ctx.ports.getReceipt(WEBHOOK_THREAD_CHANGE_KIND, ctx.request.operationKeyHash) !== undefined) fail()
    await check()
  }
  async plan(app: string, bot: string, authored: WebhookThreadMessageChangeRequest, options: RequestOptions = {}): Promise<WebhookThreadMessageChangePlan> {
    const ctx = this.#context(app, bot, authored, options), check = this.#check(ctx, ctx.request)
    await this.#unspent(ctx, check)
    const { plan } = await this.#build(ctx, check)
    await this.#unspent(ctx, check)
    return plan
  }
  async checkNoOp(app: string, bot: string, authored: WebhookThreadMessageChangeRequest, digest: string, options: RequestOptions = {}): Promise<WebhookThreadMessageChangeResult> {
    requireReviewedPlanDigest(digest)
    const ctx = this.#context(app, bot, authored, options, true)
    if (ctx.request.action !== "edit") return fail()
    const { plan } = await this.#build(ctx, this.#check(ctx))
    if (!plan.noOp || plan.digest !== digest) return fail()
    return { ...execution(ctx, digest), activityId: null, status: "no-op", verification: "match" }
  }
  #receiptProof(row: WebhookThreadChangeReceipt) { return keyed(this.#key, "receipt", { ...row, receiptProof: null }) }
  #complete(ctx: Authored, row: WebhookThreadChangeReceipt) {
    return row.status === "completed" && Object.entries(ctx.ids).every(([key, value]) => Reflect.get(row, key) === value)
      && row.action === ctx.request.action && row.operationKeyHash === ctx.request.operationKeyHash && row.requestDigest === ctx.requestDigest && row.receiptProof === this.#receiptProof(row)
  }
  #effect(ctx: Authored, observed: Observation) {
    return keyed(this.#key, "effect", { ids: ctx.ids, requestDigest: ctx.requestDigest, thread: observed.thread, authority: observed.authority.authorityDigest,
      message: observed.message?.visibleDigest ?? { route: "exact-message", status: 404, code: UNKNOWN_MESSAGE } })
  }
  async verify(app: string, bot: string, authored: WebhookThreadMessageChangeRequest, options: RequestOptions = {}): Promise<WebhookThreadMessageChangeVerificationResult> {
    const ctx = this.#context(app, bot, authored, options, true)
    const ids = { ...ctx.ids, action: ctx.request.action }
    this.#guard(ctx)
    try {
      const receipt = captureWebhookThreadChangeReceipt(await ctx.ports.getReceipt(WEBHOOK_THREAD_CHANGE_KIND, ctx.request.operationKeyHash))
      this.#guard(ctx)
      if (!this.#complete(ctx, receipt)) return { ...ids, status: "unproven" }
      const check = this.#check(ctx, undefined, receipt)
      const observed = await this.#observe(ctx, check)
      await check()
      return { ...ids, status: this.#effect(ctx, observed) === receipt.effectDigest ? "match" : "drift" }
    } catch { this.#guard(ctx); return { ...ids, status: "unproven" } }
  }
  async #change(ctx: Authored, planDigest: string, enter: ReturnType<typeof takeWebhookThreadChangeReservation>, admit: (failure: WebhookThreadMessageChangeExecutionError) => void) {
    const { ids, request } = ctx
    const write = ctx.ports.write ?? fail()
    const association = execution(ctx, planDigest)
    const row = captureWebhookThreadChangeReceipt({ ...association, kind: WEBHOOK_THREAD_CHANGE_KIND, activityId: (this.#deps.randomId ?? randomUUID)(),
      timestamp: (this.#deps.clock ?? (() => new Date()))().toISOString(), resourceId: ids.messageId, requestDigest: ctx.requestDigest, effectDigest: null,
      receiptProof: null, status: "pending", verification: null, error: null })
    const check = this.#check(ctx, request, row)
    let reservationInvoked = false, reserved = false, refused = false
    let stage: "reserve" | "pending-audit" | "precondition" | "dispatch" | "readback" | "terminal" = "reserve"
    const progress = { mutationAttempted: false, responseMatched: false, readbackMatched: false, terminalRecorded: false, auditRecorded: false }
    try {
      const claim = captureWebhookThreadValue(await enter(() => this.#guard(ctx, request), () => { reservationInvoked = true; return write.reserve(row) }))
      if (claim.created !== true || !sameWebhookThreadChangeReceipt(captureWebhookThreadChangeReceipt(claim.receipt), row)) throw new LostOwnership()
      reserved = true
      stage = "precondition"
      await check()
      stage = "pending-audit"
      await write.append(webhookThreadChangeActivity(row))
      stage = "precondition"
      const final = await this.#build(ctx, check)
      if (final.plan.digest !== planDigest || final.plan.noOp) fail()
      const { mutation } = write
      const args = [ids.webhookId, final.authority.token, ids.threadId, ids.messageId] as const
      let invoke: () => Promise<WebhookThreadExistingMessage | void>
      if (mutation.action === "edit" && request.action === "edit") {
        const input = { content: request.content, allowedMentions: discordAllowedMentions(request.notifyUserIds, false), suppressEmbeds: true as const }
        webhookThreadEditBody(input)
        const edit = mutation.edit
        invoke = () => edit(...args, input, ctx.options)
      } else if (mutation.action === "delete" && request.action === "delete") {
        const remove = mutation.remove
        invoke = () => remove(...args, ctx.options)
      } else return fail()
      write.limit(ids.threadId)
      await check()
      check.guard()
      stage = "dispatch"
      let raw: WebhookThreadExistingMessage | void
      try {
        progress.mutationAttempted = true
        raw = await invoke()
      } catch (cause) {
        refused = definiteRefusal(cause, request.action)
        throw cause
      }
      let response: WebhookThreadExistingMessage | null = null
      if (request.action === "edit") {
        if (raw === undefined) return fail()
        response = captureWebhookThreadExistingMessage(raw)
        this.#exact(response, ids)
        if (!matchesEdit(response, request) || response.unselectedDigest !== final.message.unselectedDigest) fail()
      } else if (raw !== undefined) return fail()
      progress.responseMatched = true
      stage = "readback"
      await check()
      const observed = await this.#observe(ctx, check)
      if (!equal(final.thread, observed.thread) || final.authority.authorityDigest !== observed.authority.authorityDigest
        || !equal(response, observed.message)) fail()
      progress.readbackMatched = true
      stage = "terminal"
      const terminal = { ...row, status: "completed" as const, verification: "match" as const, effectDigest: this.#effect(ctx, observed) }
      const completed = captureWebhookThreadChangeReceipt({ ...terminal, receiptProof: this.#receiptProof(terminal) })
      assertWebhookThreadChangeAdvance(row, completed)
      await check()
      await write.append(webhookThreadChangeActivity(completed))
      progress.auditRecorded = true
      await check()
      await write.finish(completed)
      await this.#owned(ctx, completed)
      progress.terminalRecorded = true
      this.#guard(ctx, request)
      return completed
    } catch (cause) {
      if (!reservationInvoked) throw cause
      const uncertain = progress.mutationAttempted && !refused
      const recordFailure = stage === "reserve" || stage === "pending-audit" || stage === "terminal"
      const ownershipLost = !!cause && typeof cause === "object" && !types.isProxy(cause) && Object.getPrototypeOf(cause) === LostOwnership.prototype
      let error: WebhookThreadFailureCode = ownershipLost ? "ownership-lost" : refused ? "refused" : recordFailure ? "record-unavailable" : uncertain ? "mutation-unproven" : "precondition"
      let status: WebhookThreadMessageChangeFailureResult["status"] = recordFailure ? "record-failed" : uncertain ? "uncertain" : "failed"
      if (reserved && !recordFailure && !ownershipLost) {
        try {
          await this.#owned(ctx, row)
          const terminal = captureWebhookThreadChangeReceipt({ ...row, status: uncertain ? "uncertain" : "failed", error })
          await write.append(webhookThreadChangeActivity(terminal))
          progress.auditRecorded = true
          await this.#owned(ctx, row)
          await write.finish(terminal)
          await this.#owned(ctx, terminal)
          progress.terminalRecorded = true
        } catch (recordError) {
          status = "record-failed"
          error = recordError instanceof LostOwnership ? "ownership-lost" : "record-unavailable"
        }
      }
      const failure = new WebhookThreadMessageChangeExecutionError(Object.freeze({ ...association, status, error, activityId: reserved ? row.activityId : null, ...progress }))
      admit(failure)
      throw failure
    }
  }
  async execute(app: string, bot: string, authored: WebhookThreadMessageChangeRequest, planDigest: string, options: RequestOptions = {}): Promise<WebhookThreadMessageChangeResult> {
    requireReviewedPlanDigest(planDigest)
    const ctx = this.#context(app, bot, authored, options)
    const check = this.#check(ctx, ctx.request)
    let admitted: WebhookThreadMessageChangeExecutionError | undefined
    let duplicate = false
    try {
      await this.#unspent(ctx, check)
      const { plan } = await this.#build(ctx, check)
      if (plan.digest !== planDigest) return fail()
      if (plan.noOp) return { ...execution(ctx, planDigest), activityId: null, status: "no-op", verification: "match" }
      await check()
      const intent: WriteCoordinationIntent = captureWebhookThreadValue({ kind: WEBHOOK_THREAD_CHANGE_KIND, operationKeyHash: ctx.request.operationKeyHash, planDigest, targets: webhookThreadChangeTargets(ctx.ids) })
      const write = ctx.ports.write ?? fail()
      const result = await write.coordinate(intent, async gate => {
        const enter = takeWebhookThreadChangeReservation(gate, intent)
        const previous = await ctx.ports.getReceipt(WEBHOOK_THREAD_CHANGE_KIND, ctx.request.operationKeyHash)
        if (previous !== undefined) {
          const row = captureWebhookThreadChangeReceipt(previous)
          if (!this.#complete(ctx, row) || row.planDigest !== planDigest) return fail()
          const owned = this.#check(ctx, ctx.request, row)
          const observed = await this.#observe(ctx, owned)
          await owned()
          if (this.#effect(ctx, observed) !== row.effectDigest) return fail()
          duplicate = true
          return row
        }
        return this.#change(ctx, planDigest, enter, failure => { admitted = failure })
      })
      const settled = captureWebhookThreadChangeReceipt(result)
      if (duplicate || !this.#complete(ctx, settled) || settled.planDigest !== planDigest) return fail()
      await this.#owned(ctx, settled)
      this.#guard(ctx, ctx.request)
      return { ...execution(ctx, planDigest), status: "completed", verification: "match", activityId: settled.activityId }
    } catch (cause) {
      const quarantined = !!cause && typeof cause === "object" && !types.isProxy(cause) && Object.getPrototypeOf(cause) === WriteCoordinationQuarantinedError.prototype
      const candidate = quarantined ? dataField(cause, "cause") : cause
      if (admitted && candidate === admitted) throw admitted
      const claimId = quarantined ? dataField(cause, "claimId") : undefined
      if (typeof claimId === "string" && /^claim_[a-f0-9]{32}$/u.test(claimId)) throw new WriteCoordinationQuarantinedError(claimId)
      return fail()
    }
  }
}
