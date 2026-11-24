import { randomUUID } from "node:crypto"
import { isDeepStrictEqual, types } from "node:util"

import type { ActivityStore, ApplicationTagActivity } from "./activity-log.js"
import { normalizeApplicationTags, type ApplicationTagEvidence } from "./application-tags.js"
import { DISCORD_SNOWFLAKE_MAX, SCHEMA_VERSION } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { ApplicationTagEvidenceError, ApplicationTagExecutionError, ApplicationTagOperationConflictError, ApplicationTagPlanChangedError, DiscordApiError, PolicyError, WriteCoordinationConflictError, WriteCoordinationQuarantinedError, WriteCoordinationStateError } from "./errors.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { operationKeyHash, type OperationStore, type StandardApplicationOperationReceipt } from "./operation-store.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, reviewedPlanDigest, REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import type { RequestOptions } from "./types.js"
import { writeApplicationCollectionTarget, type WriteCoordinator } from "./write-coordination.js"

export interface ApplicationTagChangeRequest {
  acknowledgeGlobalApplicationChange: true
  tags: readonly string[]
  operationKey: string
  reviewReason: string
}
export interface NormalizedApplicationTagChangeRequest extends Omit<ApplicationTagChangeRequest, "operationKey"> { readonly operationKeyHash: string }
export interface ApplicationTagAudit {
  schemaVersion: number
  status: "ok"
  applicationId: string
  botId: string
  tags: readonly string[] | null
  coverage: "reported" | "omitted"
  tagCount: number | null
}
export interface ApplicationTagDiff { added: number; removed: number; unchanged: number }
export interface ApplicationTagPlan {
  schemaVersion: number
  status: "already-current" | "planned"
  applicationId: string
  botId: string
  acknowledgement: "global-application-change"
  createdAt: string
  current: readonly string[]
  desired: readonly string[]
  diff: ApplicationTagDiff
  digest: string
  effect: "change" | "none"
  writeRequired: boolean
  operationKeyHash: string
  reviewReason: string
  privacy: { tagsPersisted: false; text: "transient-untrusted" }
  verification: { applicationIdentity: "exact"; independentReadback: true; requestRetries: false; response: "exact-reported-tag-set" }
  risks: readonly string[]
  warnings: readonly string[]
}
export interface ApplicationTagResult {
  schemaVersion: number
  status: "already-current" | "completed"
  applicationId: string
  botId: string
  activityId: string | null
  operationKeyHash: string
  planDigest: string
  observed: readonly string[]
}
export interface ApplicationTagServiceClient {
  getCurrentApplicationTagEvidence: DiscordClient["getCurrentApplicationTagEvidence"]
  modifyCurrentApplicationTags: DiscordClient["modifyCurrentApplicationTags"]
  getCurrentUser: DiscordClient["getCurrentUser"]
}
export interface ApplicationTagServiceOptions {
  activityStore: ActivityStore
  client: ApplicationTagServiceClient
  operationStore: OperationStore
  policy: ScopePolicy
  writeCoordinator: WriteCoordinator
  clock?: () => Date
  randomId?: () => string
  planKey?: Uint8Array
}

const KIND = "application-tag-change"
const REQUEST_KEYS = ["acknowledgeGlobalApplicationChange", "tags", "operationKey", "reviewReason"] as const
const RECEIPT_KEYS = ["activityId", "applicationId", "error", "kind", "operationKeyHash", "planDigest", "resourceId", "schemaVersion", "status", "timestamp", "verification"] as const
const LIMITS = Object.freeze({ reviewReasonCharacters: 512, captureBytes: 65_536, captureNodes: 512, captureDepth: 8, captureArray: 32, captureKeys: 32, prototypeDepth: 16, planKeyBytes: 32 })
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u
const HASH = /^sha256:[a-f0-9]{64}$/u
const CLAIM = /^claim_[a-f0-9]{32}$/u
const PRIVACY = Object.freeze({ tagsPersisted: false as const, text: "transient-untrusted" as const })
const VERIFICATION = Object.freeze({ applicationIdentity: "exact" as const, independentReadback: true as const, requestRetries: false as const, response: "exact-reported-tag-set" as const })
const RISKS = Object.freeze(["This replaces the exact tag membership of the pinned application globally", "Tag order, public placement, discovery ranking, eligibility, and provider acceptance are unverified", "The operation key is one-shot and the mutation is never retried or rolled back"])
const WARNINGS = Object.freeze(["Tag text and review reasons are transient untrusted text and never enter durable records", "This workflow changes no description, localization, installation setting, URL, application flag, or bot user profile", "The provider offers no conditional update in this workflow; fresh proof and exact response plus independent readback are required"])
const TYPED_ARRAY = Object.getPrototypeOf(Uint8Array.prototype) as object
const BYTE_LENGTH = Object.getOwnPropertyDescriptor(TYPED_ARRAY, "byteLength")!.get!
const BUFFER = Object.getOwnPropertyDescriptor(TYPED_ARRAY, "buffer")!.get!
const SET = Uint8Array.prototype.set
const APPLY = Reflect.apply
const DATE_TIME = Date.prototype.getTime
const DATE_ISO = Date.prototype.toISOString

function fail(): never { throw new ApplicationTagEvidenceError() }
function safeAncestors(): void {
  if (Object.getPrototypeOf(Object.prototype) !== null || Object.getPrototypeOf(Array.prototype) !== Object.prototype || Object.getOwnPropertyDescriptor(Object.prototype, "toJSON") || Object.getOwnPropertyDescriptor(Array.prototype, "toJSON")) fail()
}
function record(value: unknown, keys?: readonly string[]): Record<string, unknown> {
  safeAncestors()
  if (!value || typeof value !== "object" || types.isProxy(value) || Array.isArray(value)) fail()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) fail()
  if (keys) {
    const actual = Reflect.ownKeys(value)
    if (actual.length !== keys.length || actual.some(key => typeof key !== "string" || !keys.includes(key))) fail()
  }
  return value as Record<string, unknown>
}
function own(value: Record<string, unknown>, key: string, optional = false): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor) { if (key in value || !optional) fail(); return undefined }
  if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail()
  return descriptor.value
}
function immutable<T>(value: T): T {
  safeAncestors(); let nodes = 0, bytes = 0
  const active = new Set<object>()
  function copy(item: unknown, depth: number): unknown {
    if (++nodes > LIMITS.captureNodes || depth > LIMITS.captureDepth) fail()
    if (item === null || typeof item === "boolean") return item
    if (typeof item === "string") { encodeURIComponent(item); bytes += Buffer.byteLength(item); if (bytes > LIMITS.captureBytes) fail(); return item }
    if (typeof item === "number") { if (!Number.isFinite(item) || Object.is(item, -0)) fail(); return item }
    if (!item || typeof item !== "object" || types.isProxy(item) || active.has(item)) fail()
    active.add(item)
    try {
      if (Array.isArray(item)) {
        if (Object.getPrototypeOf(item) !== Array.prototype) fail()
        const length: unknown = Object.getOwnPropertyDescriptor(item, "length")?.value
        if (typeof length !== "number" || length > LIMITS.captureArray || Reflect.ownKeys(item).length !== length + 1) fail()
        return Object.freeze(Array.from({ length }, (_, index) => copy(own(item as unknown as Record<string, unknown>, String(index)), depth + 1)))
      }
      const source = record(item), keys = Reflect.ownKeys(source)
      if (keys.length > LIMITS.captureKeys || keys.some(key => typeof key !== "string" || key === "toJSON" || key === "__proto__")) fail()
      const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>
      for (const key of keys as string[]) result[key] = copy(own(source, key), depth + 1)
      return Object.freeze(result)
    } finally { active.delete(item) }
  }
  try { const result = copy(value, 0); safeAncestors(); if (Buffer.byteLength(JSON.stringify(result)) > LIMITS.captureBytes) fail(); return result as T } catch { fail() }
}
function id(value: unknown): string { if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail(); return value }
function reason(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > LIMITS.reviewReasonCharacters || CONTROL.test(value)) fail()
  try { encodeURIComponent(value) } catch { fail() }
  return value
}
export function captureApplicationTagChangeRequest(value: ApplicationTagChangeRequest): Readonly<ApplicationTagChangeRequest> {
  const raw = record(value, REQUEST_KEYS)
  if (own(raw, "acknowledgeGlobalApplicationChange") !== true) fail()
  const key = own(raw, "operationKey")
  if (typeof key !== "string") fail()
  try { operationKeyHash(key) } catch { fail() }
  return Object.freeze({ acknowledgeGlobalApplicationChange: true, tags: normalizeApplicationTags(own(raw, "tags")), operationKey: key, reviewReason: reason(own(raw, "reviewReason")) })
}
export function normalizeApplicationTagChangeRequest(value: ApplicationTagChangeRequest): NormalizedApplicationTagChangeRequest {
  const captured = captureApplicationTagChangeRequest(value)
  return Object.freeze({ acknowledgeGlobalApplicationChange: true, tags: captured.tags, operationKeyHash: operationKeyHash(captured.operationKey), reviewReason: captured.reviewReason })
}
export function captureApplicationTagRequestOptions(value: RequestOptions = {}): Readonly<RequestOptions> {
  const raw = record(value), keys = Reflect.ownKeys(raw)
  if (keys.some(key => key !== "signal")) fail()
  own(raw, "signal", true)
  try { return captureNativeRequestOptions(value) } catch { fail() }
}
function port(target: unknown, key: string): (...args: unknown[]) => unknown {
  if (!target || typeof target !== "object") fail()
  let current: object | null = target
  for (let depth = 0; current && current !== Object.prototype && depth < LIMITS.prototypeDepth; depth++) {
    if (types.isProxy(current)) fail()
    const descriptor = Object.getOwnPropertyDescriptor(current, key)
    if (descriptor) {
      if (!Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "function" || types.isProxy(descriptor.value)) fail()
      const fn = descriptor.value as (...args: unknown[]) => unknown
      return (...args) => APPLY(fn, target, args)
    }
    current = Object.getPrototypeOf(current) as object | null
  }
  fail()
}
function copiedKey(value: Uint8Array): Uint8Array {
  try {
    if (types.isProxy(value) || !types.isUint8Array(value)) fail()
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Uint8Array.prototype && prototype !== Buffer.prototype || BYTE_LENGTH.call(value) !== LIMITS.planKeyBytes || types.isSharedArrayBuffer(BUFFER.call(value))) fail()
    const copy = new Uint8Array(LIMITS.planKeyBytes); SET.call(copy, value); return copy
  } catch { fail() }
}
function evidence(value: unknown, applicationId: string, botId: string): ApplicationTagEvidence {
  const raw = record(value, ["applicationId", "botId", "tags", "coverage"])
  if (id(own(raw, "applicationId")) !== applicationId || id(own(raw, "botId")) !== botId) fail()
  const coverage = own(raw, "coverage"), tags = own(raw, "tags")
  if (coverage === "omitted" && tags === null) return Object.freeze({ applicationId, botId, tags: null, coverage })
  if (coverage !== "reported") fail()
  return Object.freeze({ applicationId, botId, tags: normalizeApplicationTags(tags), coverage })
}
function user(value: unknown, botId: string): void {
  const raw = record(value)
  if (id(own(raw, "id")) !== botId || own(raw, "bot") !== true) fail()
  const system = own(raw, "system", true)
  if (system !== undefined && system !== false) fail()
}
function errorMetadata(value: unknown): { status: number | null; code: number | null; kind: string } {
  if (!value || typeof value !== "object" || types.isProxy(value)) return { status: null, code: null, kind: "Error" }
  let current: object | null = value
  for (let depth = 0; current && depth < LIMITS.prototypeDepth; depth++) {
    if (types.isProxy(current)) break
    if (current === DiscordApiError.prototype) {
      const status = Object.getOwnPropertyDescriptor(value, "status"), code = Object.getOwnPropertyDescriptor(value, "code")
      const a: unknown = status && Object.hasOwn(status, "value") ? status.value : null, b: unknown = code && Object.hasOwn(code, "value") ? code.value : null
      return { status: typeof a === "number" && Number.isInteger(a) && a >= 100 && a <= 599 ? a : null, code: typeof b === "number" && Number.isSafeInteger(b) && b >= 0 ? b : null, kind: "DiscordApiError" }
    }
    for (const [prototype, kind] of [[PolicyError.prototype, "PolicyError"], [WriteCoordinationConflictError.prototype, "WriteCoordinationConflictError"], [WriteCoordinationQuarantinedError.prototype, "WriteCoordinationQuarantinedError"], [WriteCoordinationStateError.prototype, "WriteCoordinationStateError"]] as const) if (current === prototype) return { status: null, code: null, kind }
    current = Object.getPrototypeOf(current) as object | null
  }
  return { status: null, code: null, kind: "Error" }
}
function safeError(value: unknown): string { const data = errorMetadata(value); return data.kind === "DiscordApiError" ? `DiscordApiError.${data.status ?? "unknown"}.${data.code ?? "unknown"}` : data.kind }
function boundaryError(value: unknown): Error {
  const data = errorMetadata(value)
  if (data.kind === "PolicyError") return new PolicyError("Application tag policy is unavailable or denied")
  if (data.kind === "WriteCoordinationStateError") return new WriteCoordinationStateError("Application tag coordination state is unavailable")
  if (value && typeof value === "object" && !types.isProxy(value) && ["WriteCoordinationConflictError", "WriteCoordinationQuarantinedError"].includes(data.kind)) {
    const claim = Object.getOwnPropertyDescriptor(value, "claimId")
    if (claim && Object.hasOwn(claim, "value") && typeof claim.value === "string" && CLAIM.test(claim.value)) return data.kind === "WriteCoordinationConflictError" ? new WriteCoordinationConflictError(claim.value) : new WriteCoordinationQuarantinedError(claim.value)
  }
  return new ApplicationTagEvidenceError()
}
function receipt(value: unknown): StandardApplicationOperationReceipt {
  const raw = immutable(value), row = record(raw, RECEIPT_KEYS)
  const activityId = own(row, "activityId"), operationHash = own(row, "operationKeyHash"), planDigest = own(row, "planDigest")
  if (own(row, "kind") !== KIND || own(row, "schemaVersion") !== 1 || typeof activityId !== "string" || !IDENTIFIER.test(activityId) || typeof operationHash !== "string" || !HASH.test(operationHash) || typeof planDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(planDigest)) fail()
  id(own(row, "applicationId"))
  const status = own(row, "status"), error = own(row, "error"), resource = own(row, "resourceId"), verification = own(row, "verification"), timestamp = own(row, "timestamp")
  if (typeof timestamp !== "string" || !Number.isFinite(Date.parse(timestamp)) || !["pending", "completed", "failed", "uncertain"].includes(status as string) || verification !== null && verification !== "match" || !(error === null || typeof error === "string" && IDENTIFIER.test(error))) fail()
  if (status === "pending" && (error !== null || resource !== null || verification !== null) || status === "failed" && (error === null || resource !== null || verification !== null) || status === "completed" && (error !== null || resource !== row.applicationId || verification !== "match") || status === "uncertain" && (error === null || resource !== row.applicationId || verification !== null)) fail()
  return raw as StandardApplicationOperationReceipt
}

interface Context {
  options: Readonly<RequestOptions>
  read: (...args: unknown[]) => unknown
  user: (...args: unknown[]) => unknown
  write: ((...args: unknown[]) => unknown) | null
  policy: (...args: unknown[]) => unknown
  get: ((...args: unknown[]) => unknown) | null
  reserve: ((...args: unknown[]) => unknown) | null
  finish: ((...args: unknown[]) => unknown) | null
  append: ((...args: unknown[]) => unknown) | null
  coordinate: ((...args: unknown[]) => unknown) | null
  admitted: WeakMap<object, () => Error>
}

export class ApplicationTagService {
  readonly #client: ApplicationTagServiceClient
  readonly #policy: ScopePolicy
  readonly #store: OperationStore
  readonly #activity: ActivityStore
  readonly #coordinator: WriteCoordinator
  readonly #clock: () => Date
  readonly #random: () => string
  readonly #key: Uint8Array

  constructor(options: ApplicationTagServiceOptions) {
    const raw = record(options)
    const allowed = ["client", "policy", "operationStore", "activityStore", "writeCoordinator", "clock", "randomId", "planKey"]
    if (Reflect.ownKeys(raw).some(key => typeof key !== "string" || !allowed.includes(key))) fail()
    this.#client = own(raw, "client") as ApplicationTagServiceClient
    this.#policy = own(raw, "policy") as ScopePolicy
    this.#store = own(raw, "operationStore") as OperationStore
    this.#activity = own(raw, "activityStore") as ActivityStore
    this.#coordinator = own(raw, "writeCoordinator") as WriteCoordinator
    this.#clock = (own(raw, "clock", true) ?? (() => new Date())) as () => Date
    this.#random = (own(raw, "randomId", true) ?? randomUUID) as () => string
    if (typeof this.#clock !== "function" || typeof this.#random !== "function" || types.isProxy(this.#clock) || types.isProxy(this.#random)) fail()
    this.#key = copiedKey((own(raw, "planKey", true) ?? createReviewedPlanKey()) as Uint8Array)
  }
  #timestamp(): string { const value = this.#clock(); if (!types.isDate(value) || types.isProxy(value) || Object.getPrototypeOf(value) !== Date.prototype || !Number.isFinite(DATE_TIME.call(value))) fail(); return DATE_ISO.call(value) }
  #context(options: RequestOptions, change: boolean, execute = false): Context {
    const captured = captureApplicationTagRequestOptions(options)
    return { options: captured, read: port(this.#client, "getCurrentApplicationTagEvidence"), user: port(this.#client, "getCurrentUser"), write: change ? port(this.#client, "modifyCurrentApplicationTags") : null, policy: port(this.#policy, change ? "assertApplicationTagChangeAllowed" : "assertApplicationTagAuditAllowed"), get: execute ? port(this.#store, "getApplication") : null, reserve: execute ? port(this.#store, "reserveApplication") : null, finish: execute ? port(this.#store, "finishApplication") : null, append: execute ? port(this.#activity, "append") : null, coordinate: execute ? port(this.#coordinator, "run") : null, admitted: new WeakMap() }
  }
  #admit<T extends Error>(context: Context, error: T): T {
    if (error instanceof ApplicationTagPlanChangedError) { const a = error.expectedDigest, b = error.actualDigest; context.admitted.set(error, () => Object.freeze(new ApplicationTagPlanChangedError(a, b))) }
    else if (error instanceof ApplicationTagOperationConflictError) { const data = immutable(error.receipt); context.admitted.set(error, () => Object.freeze(new ApplicationTagOperationConflictError(data))) }
    else if (error instanceof ApplicationTagExecutionError) { const data = immutable(error.result); context.admitted.set(error, () => Object.freeze(new ApplicationTagExecutionError(data))) }
    return error
  }
  async #boundary<T>(context: Context, operation: () => Promise<T>): Promise<T> {
    try { return await operation() } catch (error) { if (error && typeof error === "object" && !types.isProxy(error)) { const restore = context.admitted.get(error); if (restore) throw restore() }; throw boundaryError(error) }
  }
  async #evidence(context: Context, applicationId: string, botId: string): Promise<ApplicationTagEvidence> {
    context.policy(applicationId, botId); captureApplicationTagRequestOptions(context.options)
    const current = evidence(await context.read(context.options), applicationId, botId)
    captureApplicationTagRequestOptions(context.options)
    user(await context.user(context.options), botId)
    captureApplicationTagRequestOptions(context.options)
    return current
  }
  async #plan(context: Context, applicationId: string, botId: string, request: NormalizedApplicationTagChangeRequest): Promise<ApplicationTagPlan> {
    const current = await this.#evidence(context, applicationId, botId)
    if (current.coverage !== "reported" || current.tags === null) fail()
    const added = request.tags.filter(tag => !current.tags!.includes(tag)).length, removed = current.tags.filter(tag => !request.tags.includes(tag)).length
    const diff = Object.freeze({ added, removed, unchanged: request.tags.length - added }), effect = added || removed ? "change" : "none"
    const warnings = Object.freeze([...WARNINGS, ...(request.tags.length === 0 ? ["The desired empty set clears every reported application tag"] : [])])
    const digest = reviewedPlanDigest(this.#key, { domain: "guildcontrol-application-tag-plan.v1", applicationId, botId, request, current: current.tags, desired: request.tags, diff, risks: RISKS, warnings, privacy: PRIVACY, verification: VERIFICATION })
    return immutable({ schemaVersion: SCHEMA_VERSION, status: effect === "none" ? "already-current" : "planned", applicationId, botId, acknowledgement: "global-application-change", createdAt: this.#timestamp(), current: current.tags, desired: request.tags, diff, digest, effect, writeRequired: effect === "change", operationKeyHash: request.operationKeyHash, reviewReason: request.reviewReason, privacy: PRIVACY, verification: VERIFICATION, risks: RISKS, warnings })
  }
  async audit(applicationId: string, botId: string, options: RequestOptions = {}): Promise<ApplicationTagAudit> {
    applicationId = id(applicationId); botId = id(botId)
    const context = this.#context(options, false)
    return this.#boundary(context, async () => { const current = await this.#evidence(context, applicationId, botId); return immutable({ schemaVersion: SCHEMA_VERSION, status: "ok", ...current, tagCount: current.tags?.length ?? null }) })
  }
  async plan(applicationId: string, botId: string, value: ApplicationTagChangeRequest, options: RequestOptions = {}): Promise<ApplicationTagPlan> {
    applicationId = id(applicationId); botId = id(botId)
    const request = normalizeApplicationTagChangeRequest(value), context = this.#context(options, true)
    return this.#boundary(context, () => this.#plan(context, applicationId, botId, request))
  }
  #receipt(plan: ApplicationTagPlan, activityId: string, status: StandardApplicationOperationReceipt["status"], error: string | null): StandardApplicationOperationReceipt {
    return receipt({ kind: KIND, schemaVersion: 1, activityId, applicationId: plan.applicationId, operationKeyHash: plan.operationKeyHash, planDigest: plan.digest, resourceId: status === "completed" || status === "uncertain" ? plan.applicationId : null, status, timestamp: this.#timestamp(), error, verification: status === "completed" ? "match" : null })
  }
  #entry(plan: ApplicationTagPlan, value: StandardApplicationOperationReceipt): ApplicationTagActivity {
    return immutable({ kind: KIND, schemaVersion: SCHEMA_VERSION, id: value.activityId, applicationId: plan.applicationId, botId: plan.botId, operationKeyHash: plan.operationKeyHash, planDigest: plan.digest, currentTagCount: plan.current.length, desiredTagCount: plan.desired.length, addedTagCount: plan.diff.added, removedTagCount: plan.diff.removed, status: value.status, timestamp: value.timestamp, error: value.error, verification: value.verification as "match" | null })
  }
  async #owned(context: Context, pending: StandardApplicationOperationReceipt): Promise<void> {
    const stored = receipt(await context.get!(KIND, pending.operationKeyHash))
    if (!isDeepStrictEqual(stored, pending)) fail()
  }
  async execute(applicationId: string, botId: string, value: ApplicationTagChangeRequest, expectedDigest: string, options: RequestOptions = {}): Promise<ApplicationTagResult> {
    applicationId = id(applicationId); botId = id(botId)
    if (typeof expectedDigest !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(expectedDigest)) fail()
    const request = normalizeApplicationTagChangeRequest(value), context = this.#context(options, true, true)
    return this.#boundary(context, async () => {
      context.policy(applicationId, botId)
      const existing: unknown = await context.get!(KIND, request.operationKeyHash)
      if (existing !== undefined) throw this.#admit(context, new ApplicationTagOperationConflictError({ status: "existing-operation" }))
      const plan = await this.#plan(context, applicationId, botId, request)
      if (plan.digest !== expectedDigest) throw this.#admit(context, new ApplicationTagPlanChangedError(expectedDigest, plan.digest))
      const base = { schemaVersion: SCHEMA_VERSION, applicationId, botId, operationKeyHash: request.operationKeyHash, planDigest: plan.digest }
      if (!plan.writeRequired) return immutable({ ...base, status: "already-current", activityId: null, observed: plan.current })
      return await context.coordinate!({ kind: KIND, operationKeyHash: request.operationKeyHash, planDigest: plan.digest, targets: [writeApplicationCollectionTarget("application-tags", applicationId)] }, async () => {
        const activityId = this.#random()
        if (typeof activityId !== "string" || !IDENTIFIER.test(activityId)) fail()
        const pending = this.#receipt(plan, activityId, "pending", null)
        const reservation = record(immutable(await context.reserve!(pending)), ["created", "receipt"])
        if (own(reservation, "created") !== true || !isDeepStrictEqual(receipt(own(reservation, "receipt")), pending)) throw this.#admit(context, new ApplicationTagOperationConflictError({ status: "reservation-mismatch" }))
        let dispatched = false, mutationResponseReturned = false, owned = true
        try {
          await context.append!(this.#entry(plan, pending))
          const fresh = await this.#plan(context, applicationId, botId, request)
          if (fresh.digest !== expectedDigest) throw this.#admit(context, new ApplicationTagPlanChangedError(expectedDigest, fresh.digest))
          try { await this.#owned(context, pending) } catch { owned = false; fail() }
          context.policy(applicationId, botId); captureApplicationTagRequestOptions(context.options)
          dispatched = true
          const responseValue = await context.write!({ tags: request.tags }, context.options)
          mutationResponseReturned = true
          const response = evidence(responseValue, applicationId, botId)
          if (response.coverage !== "reported" || !isDeepStrictEqual(response.tags, request.tags)) fail()
          captureApplicationTagRequestOptions(context.options)
          const observed = evidence(await context.read(context.options), applicationId, botId)
          if (observed.coverage !== "reported" || !isDeepStrictEqual(observed.tags, request.tags)) fail()
          captureApplicationTagRequestOptions(context.options)
          try { await this.#owned(context, pending) } catch { owned = false; fail() }
        } catch (error) {
          const metadata = errorMetadata(error), definite = metadata.status !== null && metadata.status >= 400 && metadata.status < 500 && metadata.status !== 408 && metadata.status !== 429
          const status = !owned || dispatched && (mutationResponseReturned || !definite) ? "uncertain" : "failed"
          let operationRecordError: string | null = null, activityRecordError: string | null = null
          if (owned) {
            try { await this.#owned(context, pending) } catch { owned = false }
            if (owned) {
              const terminal = this.#receipt(plan, activityId, status, safeError(error))
              try { await context.finish!(terminal) } catch (failure) { operationRecordError = safeError(failure) }
              try { await context.append!(this.#entry(plan, terminal)) } catch (failure) { activityRecordError = safeError(failure) }
            }
          }
          throw this.#admit(context, new ApplicationTagExecutionError(immutable({ ...base, activityId, status: owned ? status : "uncertain", dispatched, error: safeError(error), operationRecordError, activityRecordError, ownershipLost: !owned })))
        }
        const completed = this.#receipt(plan, activityId, "completed", null)
        try { await context.finish!(completed) } catch (error) { throw this.#admit(context, new ApplicationTagExecutionError(immutable({ ...base, activityId, status: "completed-operation-record-failed", dispatched: true, error: safeError(error) }))) }
        try { await context.append!(this.#entry(plan, completed)) } catch (error) { throw this.#admit(context, new ApplicationTagExecutionError(immutable({ ...base, activityId, status: "completed-activity-record-failed", dispatched: true, error: safeError(error) }))) }
        return immutable({ ...base, activityId, status: "completed", observed: request.tags })
      }) as ApplicationTagResult
    })
  }
}
