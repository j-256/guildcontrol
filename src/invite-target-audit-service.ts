import { types as utilTypes } from "node:util"
import { DISCORD_SNOWFLAKE_MAX, INVITE_LIMITS, SCHEMA_VERSION } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { InviteEvidenceError } from "./errors.js"
import {
  INVITE_TARGET_AUDIT_LIMITS, captureInviteTargetAuditRequestOptions, captureInviteTargetAuditValue,
  decodeInviteTargetUsersCursor, encodeInviteTargetUsersCursor, inviteTargetUsersSetDigest,
  inviteTargetUsersView, normalizeInviteTargetAuditRequest, normalizeInviteTargetUsersListRequest,
  projectInviteTargetUsersJob, snapshotInviteTargetUsers,
  type InviteTargetAuditRequest, type InviteTargetUsersListRequest, type InviteTargetUsersJobView,
} from "./invite-target-audit.js"
import { createInviteReference, type InviteService, type InviteTargetAuditAccess, type InviteTargetAuditAuthority } from "./invite-service.js"
import type { ScopePolicy } from "./policy.js"
import { REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"
import type { RequestOptions } from "./types.js"

export type { InviteTargetAuditRequest, InviteTargetUsersListRequest, InviteTargetUsersJobView } from "./invite-target-audit.js"
export interface InviteTargetAuditServiceClient extends Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser"> {
  getInviteTargetUsersForAudit?: DiscordClient["getInviteTargetUsersForAudit"]
  getInviteTargetUsersJobStatusForAudit?: DiscordClient["getInviteTargetUsersJobStatusForAudit"]
}
export interface InviteTargetAuditServiceOptions {
  client: InviteTargetAuditServiceClient
  policy: Pick<ScopePolicy, "assertInviteTargetAuditable">
  authority: Pick<InviteService, "reviewInviteTargetAuditAuthority">
  cursorKey: Uint8Array
  expectedApplicationId?: string
  expectedBotId?: string
}
export interface InviteTargetAuditResultContext extends InviteTargetAuditRequest {
  applicationId: string
  botId: string
  access: InviteTargetAuditAccess
  schemaVersion: number
  status: "ok"
}
export interface InviteTargetUsersListResult extends InviteTargetAuditResultContext {
  userIds: string[]
  userCount: number
  emptyListMeaning: "not-inferred" | "not-applicable"
  setDigest: string
  page: {
    requestedLimit: number
    returned: number
    total: number
    offset: number
    hasMore: boolean
    nextCursor: string | null
  }
  limits: { aggregateUserIds: 10000; csvBytes: 262144; pageMaximum: 1000 }
  atomicSnapshotVerified: false
  recipientEligibilityVerified: false
}
export interface InviteTargetUsersJobStatusResult extends InviteTargetAuditResultContext {
  job: InviteTargetUsersJobView
  atomicSnapshotVerified: false
  jobAttributionVerified: false
  currentRecipientSetVerified: false
}

const nativeAbort = AbortSignal.prototype.throwIfAborted
const CANONICAL_ID = /^[1-9][0-9]{0,19}$/u
const KEY_MINIMUM_BYTES = 32
const KEY_MAXIMUM_BYTES = 1024
const TYPED_ARRAY_PROTOTYPE = Object.getPrototypeOf(Uint8Array.prototype)
const TYPED_ARRAY_BYTE_LENGTH = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, "byteLength")!.get!
const TYPED_ARRAY_BUFFER = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, "buffer")!.get!
const TYPED_ARRAY_SET = Uint8Array.prototype.set
function copyCursorKey(key: Uint8Array): Uint8Array {
  try {
    if (!utilTypes.isUint8Array(key) || utilTypes.isProxy(key)) fail()
    const length = TYPED_ARRAY_BYTE_LENGTH.call(key) as number
    if (length < KEY_MINIMUM_BYTES || length > KEY_MAXIMUM_BYTES || utilTypes.isSharedArrayBuffer(TYPED_ARRAY_BUFFER.call(key))) fail()
    const copy = new Uint8Array(length)
    TYPED_ARRAY_SET.call(copy, key)
    return copy
  } catch { fail() }
}
function fail(): never { throw new InviteEvidenceError("Discord invite target audience evidence is invalid or unavailable") }
function record(value: unknown, keys?: readonly string[], required: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const result = value as Record<string, unknown>
  if (keys && (Object.keys(result).length !== keys.length || keys.some(key => !Object.hasOwn(result, key))) || required.some(key => !Object.hasOwn(result, key))) fail()
  return result
}
function canonicalId(value: unknown): value is string {
  return typeof value === "string" && CANONICAL_ID.test(value) && BigInt(value) <= DISCORD_SNOWFLAKE_MAX
}
function abort(options: RequestOptions): void { if (options.signal) nativeAbort.call(options.signal) }

export class InviteTargetAuditService {
  readonly #client: InviteTargetAuditServiceClient
  readonly #policy: InviteTargetAuditServiceOptions["policy"]
  readonly #authority: InviteTargetAuditServiceOptions["authority"]
  readonly #key: Uint8Array
  readonly #applicationId: string | undefined
  readonly #botId: string | undefined

  constructor(options: InviteTargetAuditServiceOptions) {
    this.#client = options.client
    this.#policy = options.policy
    this.#authority = options.authority
    this.#key = copyCursorKey(options.cursorKey)
    this.#applicationId = options.expectedApplicationId
    this.#botId = options.expectedBotId
  }

  #pins(applicationId: string, botId: string): void {
    if (!canonicalId(applicationId) || !canonicalId(botId) || applicationId !== this.#applicationId || botId !== this.#botId) fail()
  }

  async #read<T>(operation: () => Promise<T>, options: RequestOptions): Promise<T> {
    try {
      abort(options)
      const value = captureInviteTargetAuditValue(await operation())
      abort(options)
      return value
    } catch { fail() }
  }

  async #context(applicationId: string, botId: string, request: InviteTargetAuditRequest, options: RequestOptions): Promise<InviteTargetAuditAuthority> {
    this.#policy.assertInviteTargetAuditable(request.guildId, request.channelId)
    const application = record(await this.#read(() => this.#client.getCurrentApplication(options), options), undefined, ["id", "bot"])
    const user = record(await this.#read(() => this.#client.getCurrentUser(options), options), undefined, ["id", "bot"])
    const applicationBot = record(application.bot, undefined, ["id"])
    if (application.id !== applicationId || applicationBot.id !== botId || user.id !== botId || user.bot !== true ||
      Object.hasOwn(applicationBot, "bot") && applicationBot.bot !== true ||
      Object.hasOwn(applicationBot, "system") && applicationBot.system !== false ||
      Object.hasOwn(user, "system") && user.system !== false) fail()
    const raw = record(await this.#read(() => this.#authority.reviewInviteTargetAuditAuthority(applicationId, botId, request, options), options), ["code", "identityAnchor", "access"])
    if (typeof raw.code !== "string" || raw.code.length < 1 || raw.code.length > INVITE_LIMITS.codeCharacters || raw.code === "." || raw.code === ".." || /[\u0000-\u001f\u007f]/u.test(raw.code) ||
      typeof raw.identityAnchor !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(raw.identityAnchor) || createInviteReference(this.#key, request.guildId, raw.code) !== request.inviteRef) fail()
    const access = record(raw.access, ["complete", "manageGuild", "botIsGuildOwner", "botAdministrator", "basis"])
    if (access.complete !== true || access.manageGuild !== true || typeof access.botIsGuildOwner !== "boolean" || typeof access.botAdministrator !== "boolean" || access.basis !== "local-guild-owner-or-manage-guild") fail()
    return raw as unknown as InviteTargetAuditAuthority
  }

  #same(before: InviteTargetAuditAuthority, after: InviteTargetAuditAuthority): void {
    if (before.code !== after.code || before.identityAnchor !== after.identityAnchor) fail()
  }

  async list(applicationId: string, botId: string, value: InviteTargetUsersListRequest, options: RequestOptions = {}): Promise<InviteTargetUsersListResult> {
    const request = normalizeInviteTargetUsersListRequest(value)
    const capturedOptions = captureInviteTargetAuditRequestOptions(options)
    this.#pins(applicationId, botId)
    const context = normalizeInviteTargetAuditRequest({ guildId: request.guildId, channelId: request.channelId, inviteRef: request.inviteRef })
    const cursor = request.cursor === null ? null : decodeInviteTargetUsersCursor(this.#key, request.cursor, context)
    try {
      this.#policy.assertInviteTargetAuditable(context.guildId, context.channelId)
      const read = this.#client.getInviteTargetUsersForAudit
      if (typeof read !== "function") fail()
      const selectedRead = read.bind(this.#client)
      const before = await this.#context(applicationId, botId, context, capturedOptions)
      const snapshot = snapshotInviteTargetUsers(await this.#read(() => selectedRead(before.code, capturedOptions), capturedOptions))
      const view = inviteTargetUsersView(snapshot), setDigest = inviteTargetUsersSetDigest(this.#key, snapshot)
      const offset = cursor?.offset ?? 0
      if (cursor && cursor.setDigest !== setDigest || offset > view.userCount) fail()
      const after = await this.#context(applicationId, botId, context, capturedOptions)
      this.#same(before, after)
      abort(capturedOptions)
      const userIds = view.userIds.slice(offset, offset + request.limit), nextOffset = offset + userIds.length
      const hasMore = nextOffset < view.userCount
      return captureInviteTargetAuditValue({
        ...context, applicationId, botId, access: after.access, schemaVersion: SCHEMA_VERSION, status: "ok",
        userIds, userCount: view.userCount, emptyListMeaning: view.emptyListMeaning, setDigest,
        page: { requestedLimit: request.limit, returned: userIds.length, total: view.userCount, offset, hasMore,
          nextCursor: hasMore ? encodeInviteTargetUsersCursor(this.#key, { ...context, version: 1, setDigest, offset: nextOffset }) : null },
        limits: { aggregateUserIds: INVITE_TARGET_AUDIT_LIMITS.users, csvBytes: INVITE_TARGET_AUDIT_LIMITS.csvBytes, pageMaximum: INVITE_TARGET_AUDIT_LIMITS.pageMaximum },
        atomicSnapshotVerified: false, recipientEligibilityVerified: false,
      })
    } catch { fail() }
  }

  async getJobStatus(applicationId: string, botId: string, value: InviteTargetAuditRequest, options: RequestOptions = {}): Promise<InviteTargetUsersJobStatusResult> {
    const request = normalizeInviteTargetAuditRequest(value)
    const capturedOptions = captureInviteTargetAuditRequestOptions(options)
    this.#pins(applicationId, botId)
    try {
      this.#policy.assertInviteTargetAuditable(request.guildId, request.channelId)
      const read = this.#client.getInviteTargetUsersJobStatusForAudit
      if (typeof read !== "function") fail()
      const selectedRead = read.bind(this.#client)
      const before = await this.#context(applicationId, botId, request, capturedOptions)
      const job = projectInviteTargetUsersJob(await this.#read(() => selectedRead(before.code, capturedOptions), capturedOptions))
      const after = await this.#context(applicationId, botId, request, capturedOptions)
      this.#same(before, after)
      abort(capturedOptions)
      return captureInviteTargetAuditValue({
        ...request, applicationId, botId, access: after.access, schemaVersion: SCHEMA_VERSION, status: "ok", job,
        atomicSnapshotVerified: false, jobAttributionVerified: false, currentRecipientSetVerified: false,
      })
    } catch { fail() }
  }
}
