import { randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import type { ActivityStore, WebhookMessageActivity } from "./activity-log.js"
import { readMessageAttachmentEditFileSnapshot, type AttachmentFileSnapshot } from "./attachment-file.js"
import { discordAttachmentPathId } from "./attachment-cdn.js"
import { composeEmbedInlineUploads, INLINE_UPLOAD_POSITIONS } from "./channel-file-inline-image.js"
import { DISCORD_CHANNEL_TYPES, SCHEMA_VERSION } from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { DiscordApiError, WebhookMessageExecutionError } from "./errors.js"
import { reviewGuildRichEmbedLayout, reviewGuildRichEmbedPresentation } from "./guild-rich-embed.js"
import type { InteractionLimiter } from "./interaction-limiter.js"
import { captureMessageAttachmentEditValue } from "./message-attachment-edit-evidence.js"
import { compileAttachmentEditPresentation } from "./message-attachment-edit-presentation.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { discordMessageUrl, stableString } from "./normalize.js"
import type { OperationStore, StandardOperationReceipt } from "./operation-store.js"
import type { DiscordPermissionName } from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import { createReviewedPlanKey, requireReviewedPlanDigest, reviewedPlanDigest } from "./reviewed-plan.js"
import { threadAuthorityEvidence } from "./thread-governance-service.js"
import type { DiscordChannel, RequestOptions } from "./types.js"
import {
  normalizeWebhookCompositionRequest, type NormalizedWebhookComposition, type WebhookCompositionRequest,
} from "./webhook-composition.js"
import { observeWebhookCompositionMessage, type ObservedWebhookComposition } from "./webhook-composition-message.js"
import { sealWebhookCompositionProjection, webhookCompositionRequestProof } from "./webhook-composition-proof.js"
import type { WebhookCredentialStore } from "./webhook-credential-store.js"
import { webhookThreadChangeTargets } from "./webhook-thread-message-change-proof.js"
import { webhookThreadTargets } from "./webhook-thread-publication-proof.js"
import { readJoinedWebhookThread, readWebhookThreadAuthority } from "./webhook-thread-publication-service.js"
import { invalidWebhookThreadEvidence as invalid, webhookThreadId } from "./webhook-thread-publication.js"
import { type WriteCoordinator, writeResourceTarget } from "./write-coordination.js"

type Native = Parameters<DiscordClient["writeWebhookCompositionMessage"]>[3]
type Client = Pick<DiscordClient, "getCurrentApplication" | "getCurrentUser" | "getWebhookWithToken" | "getGuild"
  | "getGuildMember" | "getGuildRoles" | "getChannel" | "getThreadMember" | "getWebhookThreadPublicationThread"
  | "readWebhookCompositionMessage" | "writeWebhookCompositionMessage">
type Authority = Awaited<ReturnType<typeof readWebhookThreadAuthority>>
type Selection = NormalizedWebhookComposition
const SEND_KIND = "webhook-message-send"
const EDIT_KIND = "webhook-message-edit"
const T = DISCORD_CHANNEL_TYPES

export interface WebhookCompositionServiceOptions {
  client: Client
  credentials: Pick<WebhookCredentialStore, "read">
  policy: ScopePolicy
  operations: OperationStore
  activity: ActivityStore
  coordination: WriteCoordinator
  limiter: Pick<InteractionLimiter, "reserve">
  roots: readonly string[]
  maxBytes: number
  proofKey: Uint8Array
  applicationId: string
  botId: string
}

function equal(left: unknown, right: unknown): boolean {
  return stableString(left) === stableString(right)
}

function kind(selection: Selection): typeof SEND_KIND | typeof EDIT_KIND {
  return selection.action === "send" ? SEND_KIND : EDIT_KIND
}

function nonRetryableRefusal(error: unknown): boolean {
  return error instanceof DiscordApiError && Number.isSafeInteger(error.status)
    && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429
}

export class WebhookCompositionService {
  readonly #key = createReviewedPlanKey()
  constructor(private readonly deps: WebhookCompositionServiceOptions) {}

  #scope(selection: Selection, parent?: DiscordChannel): void {
    const { action, guildId, channelId, webhookId, threadId } = selection
    const policy = this.deps.policy
    if (threadId !== null) {
      if (action === "send") policy.assertWebhookThreadPublicationAllowed(guildId, channelId, webhookId, threadId)
      else policy.assertWebhookThreadEditAllowed(guildId, channelId, webhookId, threadId)
    } else if (parent) {
      const allowed = action === "send" ? policy.assertChannelWebhookMessageDeliverable(parent) : policy.assertChannelWebhookMessageChangeable(parent)
      if (allowed !== guildId) invalid()
    } else {
      policy.assertGuildAllowed(guildId)
      if (!policy.channelIdReadable(channelId)) invalid()
      if (action === "send") policy.assertChannelWebhookMessageIdDeliverable(channelId)
      else {
        policy.assertWebhookMessageChangesEnabled()
        policy.assertChannelWebhookMessageIdAuditable(channelId)
      }
    }
  }

  async #authority(selection: Selection, options: Readonly<RequestOptions>) {
    const { deps } = this
    const applicationId = webhookThreadId(deps.applicationId), botId = webhookThreadId(deps.botId)
    const ids = { applicationId, botId, guildId: selection.guildId,
      parentChannelId: selection.channelId, webhookId: selection.webhookId, schemaVersion: SCHEMA_VERSION as 1 }
    const guard = () => { options.signal?.throwIfAborted(); this.#scope(selection) }
    const check = Object.assign(async () => guard(), { guard })
    const read = async <R>(checkNow: typeof check, operation: () => Promise<R>): Promise<R> => {
      checkNow.guard()
      const result = captureMessageAttachmentEditValue(await operation())
      checkNow.guard()
      return result
    }
    const [app, bot] = await Promise.all([read(check, () => deps.client.getCurrentApplication(options)),
      read(check, () => deps.client.getCurrentUser(options))])
    if (app.id !== applicationId || app.bot?.id !== botId || app.bot?.bot !== true || bot.id !== botId || bot.bot !== true
      || bot.system === true || app.bot.system === true) invalid()
    const ctx = {
      ids, options, ports: {
        getCredential: deps.credentials.read.bind(deps.credentials),
        getWebhookWithToken: deps.client.getWebhookWithToken.bind(deps.client),
        getGuild: deps.client.getGuild.bind(deps.client),
        getGuildMember: deps.client.getGuildMember.bind(deps.client),
        getGuildRoles: deps.client.getGuildRoles.bind(deps.client),
        getChannel: deps.client.getChannel.bind(deps.client),
        getThreadMember: deps.client.getThreadMember.bind(deps.client),
        getThread: deps.client.getWebhookThreadPublicationThread.bind(deps.client),
      },
    }
    const authority = await readWebhookThreadAuthority(ctx, check, read, this.#key)
    this.#scope(selection, authority.parent)
    const thread = selection.threadId === null ? null
      : await readJoinedWebhookThread(ctx, check, read, authority, selection.threadId, true)
    if (thread && (thread.archived || thread.locked)) invalid()
    if (!thread && authority.parent.type !== T.text && authority.parent.type !== T.announcement) invalid()
    const required: DiscordPermissionName[] = thread ? ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY"] : ["SEND_MESSAGES"]
    if (selection.poll) required.push("SEND_POLLS")
    const permissions = threadAuthorityEvidence.permissions(authority.principal, required, true, "webhook composition")
    if (thread && !threadAuthorityEvidence.hasPermission(permissions, "SEND_MESSAGES_IN_THREADS")) invalid()
    return { authority, thread, ids }
  }

  async #observe(selection: Selection, authority: Authority, messageId: string, options: RequestOptions) {
    const raw = await this.deps.client.readWebhookCompositionMessage(selection.webhookId, authority.token, selection.threadId, messageId, options)
    const observed = observeWebhookCompositionMessage(raw, selection, messageId)
    if (observed.applicationId !== null && observed.applicationId !== authority.webhook.applicationId) invalid()
    return observed
  }

  async #prepare(selection: Selection, options: Readonly<RequestOptions>) {
    const { authority, thread, ids } = await this.#authority(selection, options)
    const before = selection.messageId ? await this.#observe(selection, authority, selection.messageId, options) : null
    if (before && Boolean(before.components) !== Boolean(selection.components)) invalid()
    const effectiveContent = selection.content.kind === "replace" ? selection.content.value : before?.content ?? ""
    const layout = selection.presentation?.kind === "replace" ? selection.presentation.layout
      : selection.presentation?.kind === "clear" ? null : before?.presentation.layout ?? null
    const origins = layout ? reviewGuildRichEmbedLayout(layout).destinations : []
    const beforeIds = new Set(before?.attachmentMetadata.map(row => row.id))
    if (selection.presentation?.kind === "replace" && origins.some(({ field, url }) =>
      field !== "titleUrl" && field !== "authorUrl"
      && beforeIds.has(discordAttachmentPathId(url, selection.threadId ?? selection.channelId) ?? ""))) invalid()
    const destination: DiscordChannel = thread ? { id: thread.threadId, type: thread.type,
      guild_id: thread.guildId, parent_id: thread.parentChannelId } : authority.parent
    const guard = () => {
      options.signal?.throwIfAborted()
      this.#scope(selection, authority.parent)
      if (selection.poll && this.deps.policy.assertPollCreatable(destination) !== selection.guildId) invalid()
      if (origins.length) this.deps.policy.assertGuildRichEmbedOrigins(origins.map(item => item.url))
    }
    guard()
    const retained = selection.attachmentsSelected ? selection.attachments.filter(row => row.kind === "retain").map(row => row.attachmentId)
      : [...beforeIds]
    if (retained.some(id => !beforeIds.has(id))) invalid()
    if ((!selection.presentation || selection.presentation.kind === "preserve")
      && before?.presentation.inlineUploads.some(binding => !retained.includes(binding.attachmentId))) invalid()

    const uploads = selection.attachments.filter(row => row.kind === "upload")
    const embedInput = compileAttachmentEditPresentation(selection.presentation)
    if (selection.presentation?.kind === "replace") {
      reviewGuildRichEmbedPresentation(selection.presentation.layout, effectiveContent)
      composeEmbedInlineUploads(embedInput, embedInput.embeds, uploads, effectiveContent)
    }
    if (!effectiveContent && !layout && !retained.length && !uploads.length && !selection.components && !selection.poll) invalid()
    const retainedMetadata = before?.attachmentMetadata.filter(row => retained.includes(row.id)) ?? []
    const names = new Set(retainedMetadata.map(row => row.filename.normalize("NFKC").toLocaleLowerCase("en-US")))
    const paths = new Set<string>(), files: AttachmentFileSnapshot[] = []
    let remaining = this.deps.maxBytes, slot = 0
    const uploadReviews = []
    for (const upload of uploads) {
      guard()
      const key = upload.filename.normalize("NFKC").toLocaleLowerCase("en-US")
      if (names.has(key) || remaining < 1) invalid()
      names.add(key)
      const file = await readMessageAttachmentEditFileSnapshot({ filePath: upload.filePath, roots: this.deps.roots, maxBytes: remaining, planKey: this.#key })
      if (paths.has(file.review.canonicalPath)) invalid()
      paths.add(file.review.canonicalPath)
      remaining -= file.review.sizeBytes
      files.push(file)
      while (retained.includes(String(slot))) slot++
      uploadReviews.push({ ...file.review, slot: slot++, filename: upload.filename, description: upload.description })
    }
    guard()

    const username = selection.username ?? before?.username ?? authority.webhook.name
    if (typeof username !== "string" || !username) invalid()
    const native: Native = {
      ...(selection.content.kind === "replace" ? { content: selection.content.value } : {}),
      ...embedInput,
      ...(selection.username === undefined ? {} : { username: selection.username }),
      ...(selection.poll ? { poll: selection.poll } : {}),
      ...(selection.components ? { components: selection.components } : {}),
      attachmentsSelected: selection.attachmentsSelected,
      retained: retained.map(id => ({ id })),
      uploads: uploadReviews.map((file, i) => ({ slot: file.slot, bytes: files[i]!.bytes, filename: file.filename,
        ...(file.description === null ? {} : { description: file.description }) })),
    }
    const target = {
      content: selection.content, presentation: selection.presentation ?? { kind: "preserve" as const },
      attachmentsSelected: selection.attachmentsSelected, retainedAttachmentIds: retained,
      removedAttachmentIds: [...beforeIds].filter(id => !retained.includes(id)), uploads: uploadReviews,
      components: selection.components, username, poll: selection.poll === null ? null : {
        question: selection.poll.question, answers: selection.poll.answers, durationHours: selection.poll.durationHours,
        allowMultiselect: selection.poll.allowMultiselect,
      },
    }
    const safeBefore = before && { content: before.content, presentation: before.presentation, username: before.username,
      components: before.components, pinned: before.pinned,
      attachments: before.attachmentMetadata.map(row => ({ id: row.id, filename: row.filename, sizeBytes: row.size })) }
    const writeRequired = before === null || before.content !== effectiveContent
      || Boolean(target.removedAttachmentIds.length || uploadReviews.length)
      || target.presentation.kind === "replace" || target.presentation.kind === "clear" && before.presentation.layout !== null
      || !equal(before.components, selection.components)
    const reviewed = { ...ids, channelId: selection.threadId ?? selection.channelId, threadId: selection.threadId,
      action: selection.action, messageId: selection.messageId, operationKeyHash: selection.operationKeyHash,
      before: safeBefore, target, writeRequired, status: "planned" as const }
    const digest = reviewedPlanDigest(this.#key, { domain: "guildcontrol-webhook-composition.v1", reviewed, before,
      thread, authorityDigest: authority.authorityDigest, authored: selection.authored,
      files: files.map(file => ({ binding: file.binding, digest: file.contentDigest })) })
    return { authority, thread, before, guard, native, reviewed: { ...reviewed, digest }, effectiveContent, layout,
      retainedMetadata, beforeIds }
  }

  async plan(input: WebhookCompositionRequest, options: RequestOptions = {}) {
    const selection = normalizeWebhookCompositionRequest(input), captured = captureNativeRequestOptions(options)
    captured.signal?.throwIfAborted()
    if (await this.deps.operations.get(kind(selection), selection.operationKeyHash)) invalid()
    const { reviewed } = await this.#prepare(selection, captured)
    return sealWebhookCompositionProjection(this.deps.proofKey, "plan", {
      ...reviewed, requestProof: webhookCompositionRequestProof(this.deps.proofKey, selection.authored),
    })
  }

  #match(observed: ObservedWebhookComposition, prepared: {
    before: ObservedWebhookComposition | null
    layout: ObservedWebhookComposition["presentation"]["layout"]
    effectiveContent: string
    retainedMetadata: ObservedWebhookComposition["attachmentMetadata"]
    beforeIds: ReadonlySet<string>
    reviewed: { target: {
      username: string
      components: Selection["components"]
      uploads: readonly { filename: string; sizeBytes: number; description: string | null }[]
      presentation: NonNullable<Selection["presentation"]>
    } }
  }) {
    const { before, layout, effectiveContent, retainedMetadata, beforeIds, reviewed } = prepared
    const { target } = reviewed
    if (observed.username !== target.username || observed.content !== effectiveContent
      || observed.pinned !== (before?.pinned ?? false) || before && observed.timestamp !== before.timestamp
      || !equal(observed.components, target.components) || !equal(observed.presentation.layout, layout)) invalid()
    if (observed.attachmentMetadata.length !== retainedMetadata.length + target.uploads.length) invalid()
    for (const retained of retainedMetadata) {
      if (!equal(retained, observed.attachmentMetadata.find(row => row.id === retained.id))) invalid()
    }
    const fresh = observed.attachmentMetadata.filter(row => !retainedMetadata.some(retained => retained.id === row.id))
    if (fresh.some(row => beforeIds.has(row.id))) invalid()
    for (const upload of target.uploads) {
      const matches = fresh.filter(row => row.filename === upload.filename)
      const found = matches[0] as (Record<string, unknown> & { id: string; size: number }) | undefined
      if (matches.length !== 1 || !found || found.size !== upload.sizeBytes
        || (upload.description === null ? Object.hasOwn(found, "description") : found.description !== upload.description)) invalid()
    }
    const wanted = target.presentation.kind === "replace"
      ? (target.presentation.inlineUploads ?? []).map(binding => ({ ...binding, attachmentId: fresh.find(row => row.filename === binding.filename)?.id }))
        .sort((left, right) => left.embedIndex - right.embedIndex
          || INLINE_UPLOAD_POSITIONS.indexOf(left.position) - INLINE_UPLOAD_POSITIONS.indexOf(right.position))
      : target.presentation.kind === "clear" ? [] : before?.presentation.inlineUploads ?? []
    if (!equal(observed.presentation.inlineUploads, wanted)) invalid()
  }

  async execute(input: WebhookCompositionRequest, digest: string, supplied: RequestOptions = {}) {
    requireReviewedPlanDigest(digest)
    const selection = normalizeWebhookCompositionRequest(input), options = captureNativeRequestOptions(supplied)
    const { deps } = this
    options.signal?.throwIfAborted()
    const { operationKeyHash, webhookId, messageId, guildId } = selection
    const operation = kind(selection)
    if (await deps.operations.get(operation, operationKeyHash)) invalid()
    const prepared = await this.#prepare(selection, options)
    if (prepared.reviewed.digest !== digest) invalid()
    if (!prepared.reviewed.writeRequired && messageId !== null) return sealWebhookCompositionProjection(deps.proofKey, "result", {
      status: "noop" as const, action: selection.action, applicationId: prepared.reviewed.applicationId,
      botId: prepared.reviewed.botId, guildId, channelId: prepared.reviewed.channelId, threadId: selection.threadId,
      webhookId, messageId, activityId: null, operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION,
      url: discordMessageUrl(guildId, prepared.reviewed.channelId, messageId),
    })
    const { threadId } = selection
    const scope = { guildId, webhookId, parentChannelId: selection.channelId, botId: prepared.reviewed.botId }
    const targets = threadId !== null && messageId !== null
      ? webhookThreadChangeTargets({ ...scope, threadId, messageId })
      : [...webhookThreadTargets({ ...scope, existingThreadId: threadId }),
        ...(messageId === null ? [] : [writeResourceTarget("message", messageId)])]
    return deps.coordination.run({ kind: operation, operationKeyHash, planDigest: digest, targets }, async () => {
      const first = await this.#prepare(selection, options)
      if (first.reviewed.digest !== digest) invalid()
      first.guard()
      const channelId = first.reviewed.channelId
      deps.limiter.reserve(channelId)
      const pending: StandardOperationReceipt = { activityId: randomUUID(), error: null, guildId, kind: operation, operationKeyHash,
        planDigest: digest, resourceId: null, schemaVersion: SCHEMA_VERSION, status: "pending", timestamp: new Date().toISOString(), verification: null }
      const reservation = await deps.operations.reserve(pending)
      if (!reservation.created || !isDeepStrictEqual(reservation.receipt, pending)) invalid()
      const assertOwned = async () => {
        const row = await deps.operations.get(operation, operationKeyHash)
        if (!isDeepStrictEqual(row, pending)) invalid()
      }
      const activity = (receipt: StandardOperationReceipt, observedId: string | null): WebhookMessageActivity => ({
        channelId, webhookId, error: receipt.error, guildId, kind: operation, messageId: observedId, status: receipt.status,
        id: receipt.activityId, operationKeyHash, planDigest: digest, timestamp: receipt.timestamp,
        verification: receipt.verification, schemaVersion: SCHEMA_VERSION,
      })
      let pendingRecorded = false, dispatched = false, acknowledged = false, observedId = messageId
      const failure = (status: string, error: string, operationRecordError: string | null, activityRecordError: string | null) =>
        new WebhookMessageExecutionError("Reviewed Discord webhook composition did not finish with complete outcome recording", sealWebhookCompositionProjection(deps.proofKey, "failure", {
          activityId: pending.activityId, channelId, error, guildId, messageId: observedId,
          operationKeyHash, planDigest: digest, operationRecordError, activityRecordError,
          schemaVersion: SCHEMA_VERSION, status, webhookId,
        }))
      try {
        await deps.activity.append(activity(pending, messageId))
        pendingRecorded = true
        const fresh = await this.#prepare(selection, options)
        if (fresh.reviewed.digest !== digest) invalid()
        await assertOwned()
        fresh.guard()
        dispatched = true
        const response = await deps.client.writeWebhookCompositionMessage(webhookId, fresh.authority.token,
          selection.threadId, fresh.native, messageId, options)
        acknowledged = true
        const immediate = observeWebhookCompositionMessage(response, selection, messageId ?? undefined)
        if (immediate.applicationId !== null && immediate.applicationId !== fresh.authority.webhook.applicationId) invalid()
        this.#match(immediate, fresh)
        observedId = immediate.id
        const now = await this.#authority(selection, options)
        if (now.authority.authorityDigest !== fresh.authority.authorityDigest
          || now.authority.webhook.name !== fresh.authority.webhook.name) invalid()
        const readback = await this.#observe(selection, now.authority, immediate.id, options)
        this.#match(readback, fresh)
        if (!equal(readback, immediate)) invalid()
        await assertOwned()
        fresh.guard()
      } catch (error) {
        const status = !dispatched || !acknowledged && nonRetryableRefusal(error) ? "failed" : "uncertain"
        const terminal: StandardOperationReceipt = { ...pending, status, error: pendingRecorded ? "WebhookCompositionEvidenceError" : "PendingActivityRecordError",
          timestamp: new Date().toISOString(), resourceId: status === "failed" ? null : observedId }
        let operationRecordError: string | null = null, activityRecordError: string | null = null
        try { await assertOwned(); await deps.operations.finish(terminal) } catch { operationRecordError = "OperationRecordError" }
        if (pendingRecorded) {
          try { await deps.activity.append(activity(terminal, observedId)) } catch { activityRecordError = "ActivityRecordError" }
        }
        throw failure(operationRecordError ? "uncertain" : pendingRecorded ? status : "blocked-audit-failed",
          terminal.error!, operationRecordError, activityRecordError)
      }
      const complete: StandardOperationReceipt = { ...pending, status: "completed", verification: "match",
        timestamp: new Date().toISOString(), resourceId: observedId }
      try { await deps.operations.finish(complete) }
      catch { throw failure("completed-operation-record-failed", "OperationRecordError", "OperationRecordError", null) }
      try { await deps.activity.append(activity(complete, observedId)) }
      catch { throw failure("completed-audit-failed", "ActivityRecordError", null, "ActivityRecordError") }
      return sealWebhookCompositionProjection(deps.proofKey, "result", { status: "completed" as const, action: selection.action, applicationId: first.reviewed.applicationId,
        botId: first.reviewed.botId, guildId, channelId, threadId: selection.threadId, webhookId, messageId: observedId!,
        activityId: pending.activityId, operationKeyHash, planDigest: digest, schemaVersion: SCHEMA_VERSION,
        url: discordMessageUrl(guildId, channelId, observedId!) })
    })
  }
}
