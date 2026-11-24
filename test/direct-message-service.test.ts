import assert from "node:assert/strict"
import {
  mkdtemp,
  readFile,
  realpath,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { after, before } from "node:test"
import { spawnSync } from "node:child_process"

import type {
  ActivityEntry,
  ActivityStore,
} from "../src/activity-log.js"
import {
  DISCORD_MESSAGE_FLAGS,
  DISCORD_MESSAGE_REFERENCE_TYPES,
  DISCORD_MESSAGE_TYPES,
} from "../src/constants.js"
import {
  DirectMessageService,
  directMessageRequestDigest,
  directMessageVerificationKey,
  normalizeDirectMessageChangeRequest,
  type DirectMessageChangeRequest,
  type DirectMessageComponentBody,
  type DirectMessageServiceClient,
} from "../src/direct-message-service.js"
import {
  DirectMessageEvidenceError,
  DirectMessageExecutionError,
  DirectMessageOperationConflictError,
  DirectMessagePlanChangedError,
  DiscordApiError,
  InteractionRateLimitError,
  WriteCoordinationQuarantinedError,
  PolicyError,
} from "../src/errors.js"
import { DiscordClient } from "../src/discord-client.js"
import { InteractionLimiter } from "../src/interaction-limiter.js"
import {
  FileOperationStore,
  operationKeyHash,
  type DirectMessageOperationReceipt,
  type DirectMessageOperationStore,
} from "../src/operation-store.js"
import { ScopePolicy } from "../src/policy.js"
import type { DiscordMessage } from "../src/types.js"
import type {
  WriteCoordinationIntent,
  WriteCoordinator,
} from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const priorGlobalFetch = globalThis.fetch
let globalRequests = 0
before(() => { globalThis.fetch = async () => { globalRequests++; throw new Error("Unexpected global provider request") } })
after(() => { globalThis.fetch = priorGlobalFetch; assert.equal(globalRequests,0) })

const APPLICATION_ID = "900000000000000001"
const BOT_ID = "900000000000000002"
const RECIPIENT_ID = "900000000000000003"
const OTHER_RECIPIENT_ID = "900000000000000004"
const CHANNEL_ID = "900000000000000005"
const MESSAGE_ID = "900000000000000006"
const RESULT_MESSAGE_ID = "900000000000000007"
const TOKEN = "test-direct-message-token"
const OPERATION_KEY = "direct-message-operation-key"
const TIMESTAMP = "2026-08-25T12:00:00.000Z"
const COMPONENT_TEXT = "private component marker"

class MemoryActivityStore implements ActivityStore {
  readonly entries: ActivityEntry[] = []

  async append(entry: ActivityEntry): Promise<void> {
    this.entries.push(entry)
  }

  async list() {
    return {
      entries: [...this.entries],
      file: "/memory/activity.jsonl",
      skippedLines: 0,
    }
  }
}

class SelectiveActivityStore extends MemoryActivityStore {
  #appendCount = 0
  readonly #fail: (entry: ActivityEntry, appendCount: number) => boolean

  constructor(fail: (entry: ActivityEntry, appendCount: number) => boolean) {
    super()
    this.#fail = fail
  }

  override async append(entry: ActivityEntry): Promise<void> {
    this.#appendCount += 1
    if (this.#fail(entry, this.#appendCount)) {
      throw new Error("private activity sink failed")
    }
    await super.append(entry)
  }
}

const PASSTHROUGH_COORDINATOR: WriteCoordinator = {
  async run<T>(_intent: unknown, operation: () => Promise<T>): Promise<T> {
    return operation()
  },
}

function policy(capabilities: {
  attachments?: boolean
  audit?: boolean
  deletion?: boolean
  delivery?: boolean
  editing?: boolean
} = {}, attachmentRoots: readonly string[] = [], componentLinkOrigins: readonly string[] = []): ScopePolicy {
  return new ScopePolicy(loadFixtureConfig({
    capabilities: {
      directMessageAudit: capabilities.audit ?? false,
      directMessageAttachments: capabilities.attachments ?? false,
      directMessageDeletion: capabilities.deletion ?? false,
      directMessageDelivery: capabilities.delivery ?? false,
      directMessageEditing: capabilities.editing ?? false,
    },
    scopes: {
      componentLinkOrigins,
      directMessageUserIds: [RECIPIENT_ID],
    },
    storage: { attachmentRoots },
    token: TOKEN,
  }))
}

function rawMessage(overrides: Partial<DiscordMessage> = {}): DiscordMessage {
  return {
    author: {
      bot: true,
      id: BOT_ID,
      username: "Connector Profile",
    },
    channel_id: CHANNEL_ID,
    content: "private secret marker",
    id: MESSAGE_ID,
    timestamp: TIMESTAMP,
    type: 0,
    ...overrides,
  }
}

function componentBody(content = COMPONENT_TEXT): DirectMessageComponentBody {
  return {
    components: [{
      accentColor: 0x12_34_56,
      components: [
        { content, kind: "text" },
        { divider: true, kind: "separator", spacing: "large" },
      ],
      kind: "container",
      spoiler: false,
    }, {
      content: "private component footer",
      kind: "text",
    }],
    kind: "components-v2",
  }
}

function rawComponentMessage(
  content = COMPONENT_TEXT,
  overrides: Partial<DiscordMessage> = {},
): DiscordMessage {
  return rawMessage({
    components: [{
      accent_color: 0x12_34_56,
      components: [
        { content, id: 2, type: 10 },
        { divider: true, id: 3, spacing: 2, type: 14 },
      ],
      id: 1,
      spoiler: false,
      type: 17,
    }, {
      content: "private component footer",
      id: 4,
      type: 10,
    }],
    content: "",
    flags: DISCORD_MESSAGE_FLAGS.isComponentsV2,
    ...overrides,
  })
}

function rawAttachmentMessage(options: {
  content?: string
  description?: string
  filename?: string
  messageId?: string
  replyToMessageId?: string
  sizeBytes?: number
} = {}, overrides: Partial<DiscordMessage> = {}): DiscordMessage {
  const replyToMessageId = options.replyToMessageId
  return rawMessage({
    attachments: [{
      content_type: "application/octet-stream",
      ...(options.description === undefined
        ? {}
        : { description: options.description }),
      filename: options.filename ?? "report.txt",
      id: "900000000000000008",
      proxy_url: "https://media.discord.test/private-proxy",
      size: options.sizeBytes ?? 22,
      url: "https://cdn.discord.test/private-file",
    }],
    content: options.content ?? "",
    id: options.messageId ?? MESSAGE_ID,
    ...(replyToMessageId === undefined
      ? {}
      : {
          message_reference: {
            channel_id: CHANNEL_ID,
            message_id: replyToMessageId,
            type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
          },
          type: DISCORD_MESSAGE_TYPES.reply,
        }),
    ...overrides,
  })
}

function clientFixture(options: {
  calls?: string[]
  message?: DiscordMessage
  recipientBot?: boolean
} = {}): DirectMessageServiceClient {
  const calls = options.calls ?? []
  const message = options.message ?? rawMessage()
  return {
    async createDirectEmbedMessage() { calls.push("create-embed-message"); return message },
    async editDirectEmbedMessage() { calls.push("edit-embed-message"); return message },
    async createDirectAttachmentMessage() {
      calls.push("create-attachment-message")
      return message
    },
    async createDirectComponentMessage() {
      calls.push("create-component-message")
      return message
    },
    async createDirectMessage() {
      calls.push("create-message")
      return message
    },
    async createDirectMessageChannel(recipientId) {
      calls.push("create-channel")
      return {
        id: CHANNEL_ID,
        recipient: {
          bot: options.recipientBot ?? false,
          id: recipientId,
          system: false,
          unknownFieldCount: 0,
        },
        type: 1,
        unknownFieldCount: 0,
      }
    },
    async deleteDirectMessage() {
      calls.push("delete-message")
    },
    async editDirectMessage() {
      calls.push("edit-message")
      return message
    },
    async editDirectComponentMessage() {
      calls.push("edit-component-message")
      return message
    },
    async getCurrentApplication() {
      calls.push("get-application")
      return {
        bot: { bot: true, id: BOT_ID, username: "Connector Profile" },
        description: "private application description",
        id: APPLICATION_ID,
        name: "Private Application",
      }
    },
    async getCurrentUser() {
      calls.push("get-current-user")
      return { bot: true, id: BOT_ID, username: "Connector Profile" }
    },
    async getDirectMessage() {
      calls.push("get-message")
      return message
    },
    async getDirectMessageChannel(_channelId, recipientId) {
      calls.push("get-channel")
      return {
        id: CHANNEL_ID,
        recipient: {
          bot: options.recipientBot ?? false,
          id: recipientId,
          system: false,
          unknownFieldCount: 0,
        },
        type: 1,
        unknownFieldCount: 0,
      }
    },
    async getDirectMessageUser(userId) {
      calls.push("get-user")
      return {
        bot: options.recipientBot ?? false,
        id: userId,
        system: false,
        unknownFieldCount: 3,
      }
    },
    async listDirectMessages() {
      calls.push("list-messages")
      return [message]
    },
  }
}

function sendRequest(content = "private secret marker"): DirectMessageChangeRequest {
  return {
    acknowledgeExpectedRecipientContact: true,
    action: "send",
    message: { content, kind: "text" },
    operationKey: OPERATION_KEY,
    recipientId: RECIPIENT_ID,
    reviewReason: "operator private reason",
  }
}

function replyRequest(content = "private reply marker"): DirectMessageChangeRequest {
  return {
    acknowledgeExpectedRecipientContact: true,
    action: "reply",
    channelId: CHANNEL_ID,
    message: { content, kind: "text" },
    operationKey: `${OPERATION_KEY}-reply`,
    recipientId: RECIPIENT_ID,
    replyToMessageId: MESSAGE_ID,
    reviewReason: "review exact private reply",
  }
}

function editRequest(content = "private replacement marker"): DirectMessageChangeRequest {
  return {
    action: "edit",
    channelId: CHANNEL_ID,
    message: { content, kind: "text" },
    messageId: MESSAGE_ID,
    operationKey: `${OPERATION_KEY}-edit`,
    recipientId: RECIPIENT_ID,
    reviewReason: "review exact private edit",
  }
}

function componentSendRequest(
  content = COMPONENT_TEXT,
): DirectMessageChangeRequest {
  return {
    acknowledgeExpectedRecipientContact: true,
    action: "send",
    message: componentBody(content),
    operationKey: `${OPERATION_KEY}-components-send`,
    recipientId: RECIPIENT_ID,
    reviewReason: "review exact static private layout",
  }
}

function componentReplyRequest(
  content = COMPONENT_TEXT,
): DirectMessageChangeRequest {
  return {
    acknowledgeExpectedRecipientContact: true,
    action: "reply",
    channelId: CHANNEL_ID,
    message: componentBody(content),
    operationKey: `${OPERATION_KEY}-components-reply`,
    recipientId: RECIPIENT_ID,
    replyToMessageId: MESSAGE_ID,
    reviewReason: "review exact static private reply layout",
  }
}

function componentEditRequest(
  content = "private replacement component marker",
): DirectMessageChangeRequest {
  return {
    action: "edit",
    channelId: CHANNEL_ID,
    message: componentBody(content),
    messageId: MESSAGE_ID,
    operationKey: `${OPERATION_KEY}-components-edit`,
    recipientId: RECIPIENT_ID,
    reviewReason: "review exact static private edit layout",
  }
}

function attachmentSendRequest(filePath: string): DirectMessageChangeRequest {
  return {
    acknowledgeExpectedRecipientContact: true,
    action: "send",
    message: {
      content: "Requested private report attached",
      description: "Reviewed private report",
      filePath,
      filename: "private-report.txt",
      kind: "attachment",
    },
    operationKey: `${OPERATION_KEY}-attachment-send`,
    recipientId: RECIPIENT_ID,
    reviewReason: "review exact private file delivery",
  }
}

function attachmentReplyRequest(filePath: string): DirectMessageChangeRequest {
  return {
    acknowledgeExpectedRecipientContact: true,
    action: "reply",
    channelId: CHANNEL_ID,
    message: {
      content: "Requested private report attached",
      description: "Reviewed private report",
      filePath,
      filename: "private-report.txt",
      kind: "attachment",
    },
    operationKey: `${OPERATION_KEY}-attachment-reply`,
    recipientId: RECIPIENT_ID,
    replyToMessageId: MESSAGE_ID,
    reviewReason: "review exact private file reply",
  }
}

function deleteRequest(): DirectMessageChangeRequest {
  return {
    acknowledgeIrreversibleDeletion: true,
    action: "delete",
    channelId: CHANNEL_ID,
    messageId: MESSAGE_ID,
    operationKey: `${OPERATION_KEY}-delete`,
    recipientId: RECIPIENT_ID,
    reviewReason: "review irreversible private deletion",
  }
}

function apiError(status: number): DiscordApiError {
  return new DiscordApiError({
    message: "private Discord transport detail",
    method: "POST",
    route: "/users/@me/channels",
    status,
  })
}

function wrappedOperationStore(
  base: FileOperationStore,
  overrides: Partial<Pick<
    DirectMessageOperationStore,
    | "checkpointDirectMessage"
    | "finishDirectMessage"
    | "getDirectMessage"
    | "reserveDirectMessage"
  >> = {},
): DirectMessageOperationStore {
  return {
    checkpointDirectMessage: overrides.checkpointDirectMessage
      ?? ((receipt) => base.checkpointDirectMessage(receipt)),
    finish: (receipt) => base.finish(receipt),
    finishDirectMessage: overrides.finishDirectMessage
      ?? ((receipt) => base.finishDirectMessage(receipt)),
    get: (kind, hash) => base.get(kind, hash),
    getDirectMessage: overrides.getDirectMessage
      ?? ((kind, hash) => base.getDirectMessage(kind, hash)),
    reserve: (receipt) => base.reserve(receipt),
    reserveDirectMessage: overrides.reserveDirectMessage
      ?? ((receipt) => base.reserveDirectMessage(receipt)),
  }
}

test("direct-message requests are closed and require action-specific acknowledgement", () => {
  for (const request of [
    sendRequest(),
    replyRequest(),
    editRequest(),
    deleteRequest(),
    componentSendRequest(),
    componentReplyRequest(),
    componentEditRequest(),
  ]) {
    const normalized = normalizeDirectMessageChangeRequest(request)
    assert.equal(normalized.action, request.action)
    assert.match(normalized.operationKeyHash, /^sha256:[a-f0-9]{64}$/)
    assert.doesNotMatch(JSON.stringify(normalized), /direct-message-operation-key/)
  }
  const normalizedComponents = normalizeDirectMessageChangeRequest(
    componentSendRequest(),
  )
  assert.equal(normalizedComponents.action, "send")
  if (normalizedComponents.message.kind !== "components-v2") {
    assert.fail("Expected a normalized Components V2 body")
  }
  assert.deepEqual(normalizedComponents.message.components[0], {
    accentColor: 0x12_34_56,
    components: [
      { content: COMPONENT_TEXT, kind: "text" },
      { divider: true, kind: "separator", spacing: "large" },
    ],
    kind: "container",
    spoiler: false,
  })
  const attachmentPath = join(tmpdir(), "private-report.txt")
  const attachmentNormalizationRequest: DirectMessageChangeRequest = {
    acknowledgeExpectedRecipientContact: true,
    action: "send",
    message: { filePath: attachmentPath, kind: "attachment" },
    operationKey: `${OPERATION_KEY}-attachment-normalization`,
    recipientId: RECIPIENT_ID,
    reviewReason: "review attachment normalization",
  }
  const normalizedAttachment = normalizeDirectMessageChangeRequest(
    attachmentNormalizationRequest,
  )
  if (
    normalizedAttachment.action !== "send"
    || normalizedAttachment.message.kind !== "attachment"
  ) {
    assert.fail("Expected a normalized attachment body")
  }
  assert.deepEqual(normalizedAttachment.message, {
    content: null,
    description: null,
    filePath: attachmentPath,
    filename: "private-report.txt",
    kind: "attachment",
  })
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      ...editRequest(),
      message: { filePath: attachmentPath, kind: "attachment" },
    } as unknown as DirectMessageChangeRequest),
    /valid only for send and reply/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      ...attachmentSendRequest(attachmentPath),
      message: {
        filePath: attachmentPath,
        kind: "attachment",
        url: "https://cdn.discord.test/private-file",
      },
    } as unknown as DirectMessageChangeRequest),
    /requires one exact absolute file path/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      ...sendRequest(),
      content: "legacy private body",
    } as unknown as DirectMessageChangeRequest),
    /requires exact body/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      ...sendRequest(),
      message: {
        ...componentBody(),
        content: "mixed private body",
      },
    } as unknown as DirectMessageChangeRequest),
    /requires exact kind and components/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      ...sendRequest(),
      message: {
        components: [{ customId: "unsafe", kind: "button" }],
        kind: "components-v2",
      },
    } as unknown as DirectMessageChangeRequest),
    /kind must be container, link-row, request-row, separator, or text/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      ...sendRequest(),
      message: {
        components: [
          { content: "Private request", kind: "text" },
          {
            buttons: [{ label: "Open", style: "primary" }],
            kind: "request-row",
          },
        ],
        kind: "components-v2",
      },
    } as unknown as DirectMessageChangeRequest),
    /cannot contain request buttons/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      ...sendRequest(),
      acknowledgeExpectedRecipientContact: false,
    } as unknown as DirectMessageChangeRequest),
    /contact acknowledgement/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      ...sendRequest(),
      userName: "fuzzy target",
    } as unknown as DirectMessageChangeRequest),
    /requires exact body/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      ...deleteRequest(),
      acknowledgeIrreversibleDeletion: false,
    } as unknown as DirectMessageChangeRequest),
    /irreversible acknowledgement/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      ...editRequest(),
      reviewReason: " padded reason ",
    }),
    /review reason/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      ...replyRequest(),
      channelId: "0",
    } as DirectMessageChangeRequest),
    /channel ID/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest([] as unknown as DirectMessageChangeRequest),
    /exact object/,
  )
  assert.throws(
    () => normalizeDirectMessageChangeRequest({
      action: "broadcast",
    } as unknown as DirectMessageChangeRequest),
    /send, reply, edit, or delete/,
  )
  assert.throws(
    () => directMessageVerificationKey("   "),
    /non-empty secret/,
  )
})

test("direct-message send planning remains read-only and profile-minimized", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-plan-"))
  try {
    const calls: string[] = []
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: clientFixture({ calls }),
      clock: () => new Date(TIMESTAMP),
      operationStore: new FileOperationStore(directory),
      planKey: new Uint8Array(32).fill(7),
      policy: policy({ delivery: true }),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })

    const plan = await service.plan(
      APPLICATION_ID,
      BOT_ID,
      sendRequest(),
    )

    assert.equal(plan.status, "planned")
    assert.equal(plan.channel, null)
    assert.equal(plan.desired.preview, null)
    assert.deepEqual(calls, ["get-application", "get-current-user", "get-user"])
    assert.doesNotMatch(JSON.stringify(plan), /Private Application|Connector Profile/)
    assert.equal(plan.recipient.id, RECIPIENT_ID)
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message Components V2 links require exact origins before Discord contact", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-link-plan-"))
  try {
    const base = componentSendRequest()
    if (base.action !== "send") assert.fail("Expected a direct-message send request")
    const request: DirectMessageChangeRequest = {
      ...base,
      message: {
        components: [
          { content: "Read the guide", kind: "text" },
          {
            buttons: [{ label: "Guide", url: "https://docs.example.com/guide" }],
            kind: "link-row",
          },
        ],
        kind: "components-v2",
      },
    }
    const blockedCalls: string[] = []
    const blocked = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: clientFixture({ calls: blockedCalls }),
      operationStore: new FileOperationStore(directory),
      policy: policy({ delivery: true }),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })

    await assert.rejects(
      blocked.plan(APPLICATION_ID, BOT_ID, request),
      /Component link origin https:\/\/docs\.example\.com is outside the exact configured origin scope/,
    )
    assert.deepEqual(blockedCalls, [])

    const allowedCalls: string[] = []
    const allowed = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: clientFixture({ calls: allowedCalls }),
      operationStore: new FileOperationStore(directory),
      policy: policy({ delivery: true }, [], ["https://docs.example.com"]),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const plan = await allowed.plan(APPLICATION_ID, BOT_ID, request)

    assert.equal(plan.status, "planned")
    assert.deepEqual(plan.desired.linkOrigins, ["https://docs.example.com"])
    assert.deepEqual(plan.desired.linkUrls, ["https://docs.example.com/guide"])
    assert.match(plan.desired.preview ?? "", /https:\/\/docs\.example\.com\/guide/)
    assert.ok(plan.warnings.some((warning) => warning.includes("verify redirects")))
    assert.deepEqual(allowedCalls, ["get-application", "get-current-user", "get-user"])
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message owned-file send and reply bind, upload, and recover without reopening the file", async (t) => {
  for (const action of ["send", "reply"] as const) {
    await t.test(action, async () => {
      const temporary = await mkdtemp(join(tmpdir(), `guildcontrol-dm-attachment-${action}-`))
      try {
        const root = await realpath(temporary)
        const filePath = join(root, "private-report.txt")
        const fileBytes = Buffer.from("reviewed private bytes")
        await writeFile(filePath, fileBytes)
        const request = action === "send"
          ? attachmentSendRequest(filePath)
          : attachmentReplyRequest(filePath)
        const replyTarget = rawMessage({
          author: {
            bot: false,
            id: RECIPIENT_ID,
            username: "Private Recipient",
          },
          content: "private request",
          id: MESSAGE_ID,
        })
        const attachmentMessage = rawAttachmentMessage({
          content: "Requested private report attached",
          description: "Reviewed private report",
          filename: "private-report.txt",
          messageId: RESULT_MESSAGE_ID,
          ...(action === "reply" ? { replyToMessageId: MESSAGE_ID } : {}),
          sizeBytes: fileBytes.byteLength,
        })
        const calls: string[] = []
        let uploadInput: Parameters<
          DirectMessageServiceClient["createDirectAttachmentMessage"]
        >[1] | null = null
        const client: DirectMessageServiceClient = {
          ...clientFixture({ calls, message: attachmentMessage }),
          async createDirectAttachmentMessage(_channelId, input) {
            calls.push("create-attachment-message")
            uploadInput = input
            return attachmentMessage
          },
          async getDirectMessage(_channelId, messageId) {
            calls.push("get-message")
            return messageId === MESSAGE_ID ? replyTarget : attachmentMessage
          },
        }
        const store = new FileOperationStore(join(root, "receipts"))
        const activity = new MemoryActivityStore()
        const service = new DirectMessageService({
          activityStore: activity,
          attachmentMaxBytes: 1_024,
          attachmentRoots: [root],
          client,
          clock: () => new Date(TIMESTAMP),
          operationStore: store,
          planKey: new Uint8Array(32).fill(action === "send" ? 30 : 31),
          policy: policy({ attachments: true, delivery: true }, [root]),
          randomId: () => `direct_message_activity_attachment_${action}`,
          verificationKey: directMessageVerificationKey(TOKEN),
          writeCoordinator: PASSTHROUGH_COORDINATOR,
        })

        const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
        assert.equal(plan.status, "planned")
        assert.equal(plan.file?.canonicalPath, filePath)
        assert.equal(plan.file?.filename, "private-report.txt")
        assert.equal(plan.file?.description, "Reviewed private report")
        assert.equal(plan.file?.sizeBytes, fileBytes.byteLength)
        assert.equal(plan.file?.maxBytes, 1_024)
        assert.equal(plan.file?.ownerMatchesProcess, true)
        assert.equal(plan.file?.singleLink, true)
        assert.equal(plan.file?.stableRead, true)
        assert.equal(calls.includes("create-channel"), false)
        assert.equal(calls.includes("create-attachment-message"), false)
        assert.doesNotMatch(JSON.stringify(plan), /reviewed private bytes|contentDigest|inode/)

        const result = await service.execute(
          APPLICATION_ID,
          BOT_ID,
          request,
          plan.digest,
        )
        assert.equal(result.status, "completed")
        assert.equal(result.messageId, RESULT_MESSAGE_ID)
        assert.equal(
          calls.filter((call) => call === "create-attachment-message").length,
          1,
        )
        assert.equal(
          calls.filter((call) => call === "create-channel").length,
          action === "send" ? 1 : 0,
        )
        assert.deepEqual(uploadInput, {
          bytes: new Uint8Array(fileBytes),
          content: "Requested private report attached",
          description: "Reviewed private report",
          filename: "private-report.txt",
          nonce: (uploadInput as { nonce: string } | null)?.nonce,
          ...(action === "reply" ? { replyToMessageId: MESSAGE_ID } : {}),
        })
        assert.match((uploadInput as { nonce: string } | null)?.nonce ?? "", /^[A-Za-z0-9_-]+$/)

        const receipt = await store.getDirectMessage(
          "direct-message-change",
          operationKeyHash(request.operationKey),
        )
        assert.equal(receipt?.messageFormat, "attachment")
        assert.equal(receipt?.attachmentSizeBytes, fileBytes.byteLength)
        const durable = JSON.stringify({ activity: activity.entries, receipt })
        assert.doesNotMatch(
          durable,
          /private-report|reviewed private|Reviewed private|canonicalPath|contentDigest|filePath/,
        )

        await rm(filePath)
        calls.length = 0
        const recovered = new DirectMessageService({
          activityStore: activity,
          attachmentMaxBytes: 1_024,
          attachmentRoots: [root],
          client,
          operationStore: store,
          policy: policy({ attachments: true, delivery: true }, [root]),
          verificationKey: directMessageVerificationKey(TOKEN),
          writeCoordinator: PASSTHROUGH_COORDINATOR,
        })
        const verification = await recovered.verify(
          APPLICATION_ID,
          BOT_ID,
          action === "send"
            ? attachmentSendRequest(join(root, "missing-private-report.txt"))
            : attachmentReplyRequest(join(root, "missing-private-report.txt")),
        )
        assert.equal(verification.status, "blocked")
        assert.equal(verification.reason, "request-mismatch")
        assert.equal(calls.length, 0)

        const matchedVerification = await recovered.verify(
          APPLICATION_ID,
          BOT_ID,
          request,
        )
        assert.equal(matchedVerification.status, "verified")
        assert.equal(calls.includes("create-attachment-message"), false)
        assert.equal(calls.includes("create-channel"), false)
      } finally {
        await rm(temporary, { force: true, recursive: true })
      }
    })
  }
})

test("direct-message owned-file execution rejects byte drift before durable or Discord writes", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "guildcontrol-dm-attachment-drift-"))
  try {
    const root = await realpath(temporary)
    const filePath = join(root, "private-report.txt")
    await writeFile(filePath, "first private bytes")
    const calls: string[] = []
    const store = new FileOperationStore(join(root, "receipts"))
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      attachmentMaxBytes: 1_024,
      attachmentRoots: [root],
      client: clientFixture({ calls }),
      operationStore: store,
      planKey: new Uint8Array(32).fill(32),
      policy: policy({ attachments: true, delivery: true }, [root]),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const request = attachmentSendRequest(filePath)
    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
    await writeFile(filePath, "other private bytes")
    calls.length = 0

    await assert.rejects(
      service.execute(APPLICATION_ID, BOT_ID, request, plan.digest),
      DirectMessagePlanChangedError,
    )
    assert.equal(calls.includes("create-channel"), false)
    assert.equal(calls.includes("create-attachment-message"), false)
    assert.equal(
      await store.getDirectMessage(
        "direct-message-change",
        operationKeyHash(request.operationKey),
      ),
      undefined,
    )
  } finally {
    await rm(temporary, { force: true, recursive: true })
  }
})

test("direct-message reads expose content and bounded counts without profiles or attachment URLs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-read-"))
  try {
    const message = rawMessage({
      attachments: [{
        filename: "private-name.txt",
        id: "900000000000000007",
        size: 12,
        url: "https://cdn.discord.test/private-url",
      }],
      components: [{ private_component: "omitted" }],
      embeds: [{ description: "private embed" }],
      reactions: [],
    })
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: clientFixture({ message }),
      operationStore: new FileOperationStore(directory),
      policy: policy({ audit: true }),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })

    const page = await service.list(
      APPLICATION_ID,
      BOT_ID,
      RECIPIENT_ID,
      CHANNEL_ID,
    )

    assert.equal(page.messages[0]?.content, "private secret marker")
    assert.equal(page.messages[0]?.attachmentCount, 1)
    assert.equal(page.messages[0]?.componentCount, 1)
    assert.equal(page.messages[0]?.embedCount, 1)
    const serialized = JSON.stringify(page)
    assert.doesNotMatch(serialized, /private-url|private-name|private embed|Connector Profile/)
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message reads normalize static Components V2 and quarantine unsupported rich state", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-component-read-"))
  try {
    const supported = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: clientFixture({ message: rawComponentMessage() }),
      operationStore: new FileOperationStore(directory),
      policy: policy({ audit: true }),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const message = await supported.get(
      APPLICATION_ID,
      BOT_ID,
      RECIPIENT_ID,
      CHANNEL_ID,
      MESSAGE_ID,
    )

    assert.equal(message.presentation, "static-components-v2")
    assert.equal(message.flags, DISCORD_MESSAGE_FLAGS.isComponentsV2)
    assert.equal(message.content, "")
    assert.equal(message.componentCount, 2)
    assert.match(message.componentPreview ?? "", /Text Display/)
    assert.match(message.componentPreview ?? "", new RegExp(COMPONENT_TEXT))
    assert.deepEqual(message.componentLayout, componentBody().components)
    assert.doesNotMatch(JSON.stringify(message.componentLayout), /"id"/)

    const linked = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: clientFixture({
        message: rawComponentMessage(COMPONENT_TEXT, {
          components: [
            { content: COMPONENT_TEXT, id: 1, type: 10 },
            {
              components: [{
                disabled: false,
                id: 3,
                label: "Reviewed guide",
                style: 5,
                type: 2,
                url: "https://docs.example.com/guide",
              }],
              id: 2,
              type: 1,
            },
          ],
        }),
      }),
      operationStore: new FileOperationStore(directory),
      policy: policy({ audit: true }),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const linkedView = await linked.get(
      APPLICATION_ID,
      BOT_ID,
      RECIPIENT_ID,
      CHANNEL_ID,
      MESSAGE_ID,
    )
    assert.equal(linkedView.presentation, "static-components-v2")
    assert.match(
      JSON.stringify(linkedView.componentLayout),
      /https:\/\/docs\.example\.com\/guide/,
    )
    assert.doesNotMatch(JSON.stringify(linkedView.componentLayout), /"id"/)

    for (const unsupportedMessage of [
      rawComponentMessage(COMPONENT_TEXT, {
        components: [{
          custom_id: "private-button-id",
          id: 1,
          label: "Private action",
          style: 1,
          type: 2,
        }],
      }),
      rawComponentMessage(COMPONENT_TEXT, { tts: true }),
    ]) {
      const unsupported = new DirectMessageService({
        activityStore: new MemoryActivityStore(),
        client: clientFixture({ message: unsupportedMessage }),
        operationStore: new FileOperationStore(directory),
        policy: policy({ audit: true }),
        verificationKey: directMessageVerificationKey(TOKEN),
        writeCoordinator: PASSTHROUGH_COORDINATOR,
      })
      const view = await unsupported.get(
        APPLICATION_ID,
        BOT_ID,
        RECIPIENT_ID,
        CHANNEL_ID,
        MESSAGE_ID,
      )
      assert.equal(view.presentation, "unsupported-rich")
      assert.equal(view.componentLayout, null)
      assert.equal(view.componentPreview, null)
      assert.doesNotMatch(JSON.stringify(view), /private-button-id|Private action/)
    }
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message reads project one bounded attachment without attachment URLs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-attachment-read-"))
  try {
    const message = rawAttachmentMessage({
      content: "Requested private report attached",
      description: "Reviewed private report",
      filename: "private-report.txt",
      sizeBytes: 22,
    })
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: clientFixture({ message }),
      operationStore: new FileOperationStore(directory),
      policy: policy({ audit: true }),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })

    const view = await service.get(
      APPLICATION_ID,
      BOT_ID,
      RECIPIENT_ID,
      CHANNEL_ID,
      MESSAGE_ID,
    )

    assert.equal(view.presentation, "single-attachment")
    assert.deepEqual(view.attachment, {
      description: "Reviewed private report",
      filename: "private-report.txt",
      id: "900000000000000008",
      sizeBytes: 22,
    })
    assert.doesNotMatch(
      JSON.stringify(view),
      /private-file|private-proxy|application\/octet-stream|content_type|proxy_url/,
    )

    for (const unsupportedMessage of [
      rawAttachmentMessage({}, { pinned: true }),
      rawAttachmentMessage({}, { mention_everyone: true }),
      rawAttachmentMessage({}, {
        attachments: [{
          filename: "../unsafe.txt",
          id: "900000000000000008",
          size: 22,
          url: "https://cdn.discord.test/unsafe",
        }],
      }),
    ]) {
      const unsupported = new DirectMessageService({
        activityStore: new MemoryActivityStore(),
        client: clientFixture({ message: unsupportedMessage }),
        operationStore: new FileOperationStore(directory),
        policy: policy({ audit: true }),
        verificationKey: directMessageVerificationKey(TOKEN),
        writeCoordinator: PASSTHROUGH_COORDINATOR,
      })
      const unsupportedView = await unsupported.get(
        APPLICATION_ID,
        BOT_ID,
        RECIPIENT_ID,
        CHANNEL_ID,
        MESSAGE_ID,
      )
      assert.equal(unsupportedView.presentation, "unsupported-rich")
      assert.equal(unsupportedView.attachment, null)
      assert.doesNotMatch(JSON.stringify(unsupportedView), /unsafe/)
    }
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message reply, edit, and deletion coordinate exact targets and verify readback", async (t) => {
  const cases: Array<{
    action: "delete" | "edit" | "reply"
    request: DirectMessageChangeRequest
    resultMessageId: string
  }> = [
    { action: "reply", request: replyRequest(), resultMessageId: RESULT_MESSAGE_ID },
    { action: "edit", request: editRequest(), resultMessageId: MESSAGE_ID },
    { action: "delete", request: deleteRequest(), resultMessageId: MESSAGE_ID },
  ]

  for (const entry of cases) {
    await t.test(entry.action, async () => {
      const directory = await mkdtemp(join(tmpdir(), `guildcontrol-dm-${entry.action}-`))
      try {
        const calls: string[] = []
        let capturedIntent: WriteCoordinationIntent | undefined
        let current = rawMessage()
        let exists = true
        const reply = rawMessage({
          content: "private reply marker",
          id: RESULT_MESSAGE_ID,
          message_reference: {
            channel_id: CHANNEL_ID,
            message_id: MESSAGE_ID,
            type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
          },
          type: DISCORD_MESSAGE_TYPES.reply,
        })
        const base = clientFixture({ calls })
        const client: DirectMessageServiceClient = {
          ...base,
          async createDirectMessage(_channelId, input) {
            calls.push("create-message")
            assert.equal(entry.action, "reply")
            assert.equal(input.content, "private reply marker")
            assert.equal(input.replyToMessageId, MESSAGE_ID)
            return reply
          },
          async deleteDirectMessage() {
            calls.push("delete-message")
            assert.equal(entry.action, "delete")
            exists = false
          },
          async editDirectMessage(_channelId, _messageId, content) {
            calls.push("edit-message")
            assert.equal(entry.action, "edit")
            current = rawMessage({ content })
            return current
          },
          async getDirectMessage(_channelId, messageId) {
            calls.push("get-message")
            if (!exists) throw apiError(404)
            if (entry.action === "reply" && messageId === RESULT_MESSAGE_ID) {
              return reply
            }
            return current
          },
        }
        const activities = new MemoryActivityStore()
        const coordinator: WriteCoordinator = {
          async run<T>(intent: WriteCoordinationIntent, operation: () => Promise<T>) {
            capturedIntent = intent
            return operation()
          },
        }
        const service = new DirectMessageService({
          activityStore: activities,
          client,
          clock: () => new Date(TIMESTAMP),
          operationStore: new FileOperationStore(directory),
          planKey: new Uint8Array(32).fill(11),
          policy: policy({
            deletion: entry.action === "delete",
            delivery: entry.action === "reply",
            editing: entry.action === "edit",
          }),
          randomId: () => `direct_message_activity_${entry.action}`,
          verificationKey: directMessageVerificationKey(TOKEN),
          writeCoordinator: coordinator,
        })

        const plan = await service.plan(APPLICATION_ID, BOT_ID, entry.request)
        const result = await service.execute(
          APPLICATION_ID,
          BOT_ID,
          entry.request,
          plan.digest,
        )

        assert.equal(result.status, "completed")
        assert.equal(result.messageId, entry.resultMessageId)
        assert.deepEqual(capturedIntent, {
          kind: "direct-message-change",
          operationKeyHash: operationKeyHash(entry.request.operationKey),
          planDigest: plan.digest,
          targets: [
            { id: RECIPIENT_ID, kind: "user" },
            { id: CHANNEL_ID, kind: "channel" },
            { id: MESSAGE_ID, kind: "message" },
          ],
        })
        assert.deepEqual(
          activities.entries.map((activity) => (
            activity.kind === "direct-message-change" ? activity.stage : null
          )),
          ["reserved", "message-dispatched", "terminal"],
        )
        const verification = await service.verify(
          APPLICATION_ID,
          BOT_ID,
          entry.request,
        )
        assert.equal(verification.status, "verified")
        assert.equal(verification.readbackMatched, true)
      } finally {
        await rm(directory, { force: true, recursive: true })
      }
    })
  }
})

test("direct-message Components V2 reply and same-format edit verify exact readback", async (t) => {
  for (const action of ["reply", "edit"] as const) {
    await t.test(action, async () => {
      const directory = await mkdtemp(join(tmpdir(), `guildcontrol-dm-components-${action}-`))
      try {
        const calls: string[] = []
        const target = action === "reply"
          ? rawMessage({
              author: { id: RECIPIENT_ID, username: "Private Recipient" },
              content: "private recipient prompt",
            })
          : rawComponentMessage("private original component marker")
        const request = action === "reply"
          ? componentReplyRequest()
          : componentEditRequest()
        let current = target
        const response = rawComponentMessage(
          action === "reply"
            ? COMPONENT_TEXT
            : "private replacement component marker",
          action === "reply"
            ? {
                id: RESULT_MESSAGE_ID,
                message_reference: {
                  channel_id: CHANNEL_ID,
                  message_id: MESSAGE_ID,
                  type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
                },
                type: DISCORD_MESSAGE_TYPES.reply,
              }
            : {},
        )
        const base = clientFixture({ calls, message: target })
        const client: DirectMessageServiceClient = {
          ...base,
          async createDirectComponentMessage(_channelId, input) {
            calls.push("create-component-message")
            assert.equal(action, "reply")
            assert.equal(input.replyToMessageId, MESSAGE_ID)
            current = response
            return response
          },
          async createDirectMessage() {
            assert.fail("Static private replies must not use the text mutation")
          },
          async editDirectComponentMessage(_channelId, _messageId, input) {
            calls.push("edit-component-message")
            assert.equal(action, "edit")
            assert.equal(input.flags, DISCORD_MESSAGE_FLAGS.isComponentsV2)
            current = response
            return response
          },
          async editDirectMessage() {
            assert.fail("Static private edits must not use the text mutation")
          },
          async getDirectMessage(_channelId, messageId) {
            calls.push("get-message")
            return action === "reply" && messageId === MESSAGE_ID
              ? target
              : current
          },
        }
        const service = new DirectMessageService({
          activityStore: new MemoryActivityStore(),
          client,
          clock: () => new Date(TIMESTAMP),
          operationStore: new FileOperationStore(directory),
          planKey: new Uint8Array(32).fill(action === "reply" ? 24 : 25),
          policy: policy({ delivery: true, editing: true }),
          randomId: () => `direct_message_activity_components_${action}`,
          verificationKey: directMessageVerificationKey(TOKEN),
          writeCoordinator: PASSTHROUGH_COORDINATOR,
        })
        const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
        const result = await service.execute(
          APPLICATION_ID,
          BOT_ID,
          request,
          plan.digest,
        )

        assert.equal(result.status, "completed")
        assert.equal(
          result.messageId,
          action === "reply" ? RESULT_MESSAGE_ID : MESSAGE_ID,
        )
        assert.equal(
          calls.filter((call) => call === (action === "reply"
            ? "create-component-message"
            : "edit-component-message")).length,
          1,
        )
        const verified = await service.verify(
          APPLICATION_ID,
          BOT_ID,
          request,
        )
        assert.equal(verified.status, "verified")
      } finally {
        await rm(directory, { force: true, recursive: true })
      }
    })
  }
})

test("direct-message identical edit is a record-free no-op", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-noop-"))
  try {
    let coordinationCalls = 0
    const activities = new MemoryActivityStore()
    const request = editRequest("private secret marker")
    const service = new DirectMessageService({
      activityStore: activities,
      client: clientFixture(),
      operationStore: new FileOperationStore(directory),
      planKey: new Uint8Array(32).fill(12),
      policy: policy({ editing: true }),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: {
        async run<T>(_intent: WriteCoordinationIntent, operation: () => Promise<T>) {
          coordinationCalls += 1
          return operation()
        },
      },
    })

    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
    assert.equal(plan.effect, "none")
    assert.equal(plan.status, "already-current")
    const result = await service.execute(
      APPLICATION_ID,
      BOT_ID,
      request,
      plan.digest,
    )
    assert.equal(result.status, "already-current")
    assert.equal(result.activityId, null)
    assert.equal(coordinationCalls, 0)
    assert.deepEqual(activities.entries, [])
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message Components V2 edits are no-op exact and reject format conversion", async () => {
  const noOpDirectory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-component-noop-"))
  try {
    const calls: string[] = []
    const request = componentEditRequest(COMPONENT_TEXT)
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: clientFixture({ calls, message: rawComponentMessage() }),
      operationStore: new FileOperationStore(noOpDirectory),
      policy: policy({ editing: true }),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
    assert.equal(plan.effect, "none")
    assert.equal(plan.status, "already-current")
    const result = await service.execute(
      APPLICATION_ID,
      BOT_ID,
      request,
      plan.digest,
    )
    assert.equal(result.status, "already-current")
    assert.equal(calls.includes("edit-component-message"), false)
  } finally {
    await rm(noOpDirectory, { force: true, recursive: true })
  }

  for (const entry of [
    {
      message: rawComponentMessage(),
      request: editRequest(),
    },
    {
      message: rawMessage(),
      request: componentEditRequest(),
    },
    {
      message: rawComponentMessage(COMPONENT_TEXT, { pinned: true }),
      request: componentEditRequest(),
    },
  ]) {
    const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-component-format-"))
    try {
      const service = new DirectMessageService({
        activityStore: new MemoryActivityStore(),
        client: clientFixture({ message: entry.message }),
        operationStore: new FileOperationStore(directory),
        policy: policy({ editing: true }),
        verificationKey: directMessageVerificationKey(TOKEN),
        writeCoordinator: PASSTHROUGH_COORDINATOR,
      })
      await assert.rejects(
        () => service.plan(APPLICATION_ID, BOT_ID, entry.request),
        /same-format connector-authored message/,
      )
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  }
})

test("direct-message execution refuses changed exact message evidence before coordination", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-stale-plan-"))
  try {
    const calls: string[] = []
    let current = rawMessage()
    let coordinationCalls = 0
    const base = clientFixture({ calls })
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: {
        ...base,
        async getDirectMessage() {
          calls.push("get-message")
          return current
        },
      },
      operationStore: new FileOperationStore(directory),
      planKey: new Uint8Array(32).fill(19),
      policy: policy({ editing: true }),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: {
        async run<T>(_intent: WriteCoordinationIntent, operation: () => Promise<T>) {
          coordinationCalls += 1
          return operation()
        },
      },
    })
    const request = editRequest()
    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
    current = rawMessage({ content: "concurrent private change" })
    await assert.rejects(
      () => service.execute(APPLICATION_ID, BOT_ID, request, plan.digest),
      DirectMessagePlanChangedError,
    )
    assert.equal(coordinationCalls, 0)
    assert.equal(calls.includes("edit-message"), false)
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message send execution checkpoints exact identities and recovers without redispatch", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-execute-"))
  try {
    const calls: string[] = []
    let capturedIntent: WriteCoordinationIntent | undefined
    const activities = new MemoryActivityStore()
    const store = new FileOperationStore(directory)
    const service = new DirectMessageService({
      activityStore: activities,
      client: clientFixture({ calls }),
      clock: () => new Date(TIMESTAMP),
      operationStore: store,
      planKey: new Uint8Array(32).fill(9),
      policy: policy({ delivery: true }),
      randomId: () => "direct_message_activity_1",
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: {
        async run<T>(intent: WriteCoordinationIntent, operation: () => Promise<T>) {
          capturedIntent = intent
          return operation()
        },
      },
    })
    const request = sendRequest()
    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
    const result = await service.execute(
      APPLICATION_ID,
      BOT_ID,
      request,
      plan.digest,
    )

    assert.equal(result.status, "completed")
    assert.equal(result.channelId, CHANNEL_ID)
    assert.equal(result.messageId, MESSAGE_ID)
    assert.equal(calls.filter((call) => call === "create-channel").length, 1)
    assert.equal(calls.filter((call) => call === "create-message").length, 1)
    assert.deepEqual(capturedIntent, {
      kind: "direct-message-change",
      operationKeyHash: operationKeyHash(request.operationKey),
      planDigest: plan.digest,
      targets: [{ id: RECIPIENT_ID, kind: "user" }],
    })
    assert.deepEqual(
      activities.entries.map((entry) => (
        entry.kind === "direct-message-change" ? entry.stage : null
      )),
      ["reserved", "channel-ready", "message-dispatched", "terminal"],
    )

    const verified = await service.verify(
      APPLICATION_ID,
      BOT_ID,
      request,
    )
    assert.equal(verified.status, "verified")
    assert.equal(verified.requestMatched, true)
    assert.equal(verified.readbackMatched, true)

    const recovered = await service.execute(
      APPLICATION_ID,
      BOT_ID,
      request,
      plan.digest,
    )
    assert.equal(recovered.recovered, true)
    assert.equal(calls.filter((call) => call === "create-channel").length, 1)
    assert.equal(calls.filter((call) => call === "create-message").length, 1)

    const beforeDigestMismatch = calls.length
    await assert.rejects(
      () => service.execute(
        APPLICATION_ID,
        BOT_ID,
        request,
        `hmac-sha256:${"b".repeat(64)}`,
      ),
      DirectMessageOperationConflictError,
    )
    assert.equal(calls.length, beforeDigestMismatch)

    const beforeMismatch = calls.length
    await assert.rejects(
      () => service.execute(
        APPLICATION_ID,
        BOT_ID,
        sendRequest("different private content"),
        plan.digest,
      ),
      DirectMessageOperationConflictError,
    )
    assert.equal(calls.length, beforeMismatch)

    const receiptFiles = (await readdir(directory, { recursive: true }))
      .filter((entry) => entry.endsWith(".json"))
    const receiptBytes = (await Promise.all(receiptFiles.map((entry) => (
      readFile(join(directory, entry), "utf8")
    )))).join("\n")
    assert.doesNotMatch(
      receiptBytes,
      /private secret marker|operator private reason|Private Application|Connector Profile/,
    )
    assert.doesNotMatch(
      JSON.stringify(activities.entries),
      /private secret marker|operator private reason|Private Application|Connector Profile/,
    )
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message Components V2 send persists only its format and recovers after restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-component-send-"))
  try {
    const calls: string[] = []
    const activities = new MemoryActivityStore()
    const store = new FileOperationStore(directory)
    const base = clientFixture({ calls, message: rawComponentMessage() })
    const client: DirectMessageServiceClient = {
      ...base,
      async createDirectComponentMessage(channelId, input) {
        calls.push("create-component-message")
        assert.equal(channelId, CHANNEL_ID)
        assert.equal(input.replyToMessageId, undefined)
        assert.deepEqual(input.components, [{
          accent_color: 0x12_34_56,
          components: [
            { content: COMPONENT_TEXT, type: 10 },
            { divider: true, spacing: 2, type: 14 },
          ],
          spoiler: false,
          type: 17,
        }, {
          content: "private component footer",
          type: 10,
        }])
        return rawComponentMessage(COMPONENT_TEXT, { nonce: input.nonce })
      },
      async createDirectMessage() {
        assert.fail("Components V2 must not use the plain-text mutation")
      },
    }
    const planKey = new Uint8Array(32).fill(23)
    const options = {
      activityStore: activities,
      client,
      clock: () => new Date(TIMESTAMP),
      operationStore: store,
      planKey,
      policy: policy({ delivery: true }),
      randomId: () => "direct_message_activity_components",
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    }
    const service = new DirectMessageService(options)
    const request = componentSendRequest()
    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)

    assert.equal(plan.desired.message?.kind, "components-v2")
    assert.match(plan.desired.preview ?? "", new RegExp(COMPONENT_TEXT))
    assert.match(plan.warnings.join("\n"), /irreversible/)
    const result = await service.execute(
      APPLICATION_ID,
      BOT_ID,
      request,
      plan.digest,
    )
    assert.equal(result.status, "completed")
    assert.equal(calls.filter((call) => call === "create-component-message").length, 1)

    const receipt = await store.getDirectMessage(
      "direct-message-change",
      operationKeyHash(request.operationKey),
    )
    assert.equal(receipt?.messageFormat, "components-v2")
    assert.deepEqual(
      activities.entries
        .filter((entry) => entry.kind === "direct-message-change")
        .map((entry) => entry.messageFormat),
      ["components-v2", "components-v2", "components-v2", "components-v2"],
    )

    const restarted = new DirectMessageService({
      ...options,
      activityStore: new MemoryActivityStore(),
    })
    const recovered = await restarted.execute(
      APPLICATION_ID,
      BOT_ID,
      request,
      plan.digest,
    )
    assert.equal(recovered.recovered, true)
    assert.equal(calls.filter((call) => call === "create-component-message").length, 1)

    const receiptFiles = (await readdir(directory, { recursive: true }))
      .filter((entry) => entry.endsWith(".json"))
    const receiptBytes = (await Promise.all(receiptFiles.map((entry) => (
      readFile(join(directory, entry), "utf8")
    )))).join("\n")
    assert.doesNotMatch(
      receiptBytes,
      /private component marker|private component footer|static private layout/,
    )
    assert.doesNotMatch(
      JSON.stringify(activities.entries),
      /private component marker|private component footer|static private layout/,
    )
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message verification recovers an uncertain dispatch without scanning or retrying", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-verify-"))
  try {
    const calls: string[] = []
    let failReadback = true
    const base = clientFixture({ calls })
    const client: DirectMessageServiceClient = {
      ...base,
      async getDirectMessage() {
        calls.push("get-message")
        if (failReadback) {
          failReadback = false
          throw apiError(500)
        }
        return rawMessage()
      },
    }
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client,
      clock: () => new Date(TIMESTAMP),
      operationStore: new FileOperationStore(directory),
      planKey: new Uint8Array(32).fill(13),
      policy: policy({ delivery: true }),
      randomId: () => "direct_message_activity_uncertain",
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const request = sendRequest()
    const absentCalls = calls.length
    const absent = await service.verify(
      APPLICATION_ID,
      BOT_ID,
      sendRequest("different operation with no receipt"),
    )
    assert.equal(absent.status, "not-found")
    assert.equal(absent.reason, "operation-not-found")
    assert.equal(calls.length, absentCalls)

    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
    await assert.rejects(
      () => service.execute(APPLICATION_ID, BOT_ID, request, plan.digest),
      (error: unknown) => (
        error instanceof DirectMessageExecutionError
        && (error.result as Record<string, unknown>).status === "uncertain"
      ),
    )
    assert.equal(calls.filter((call) => call === "create-message").length, 1)

    const recovered = await service.verify(
      APPLICATION_ID,
      BOT_ID,
      request,
    )
    assert.equal(recovered.status, "verified")
    assert.equal(recovered.receiptStatus, "uncertain")
    assert.equal(recovered.requestMatched, true)
    assert.equal(recovered.readbackMatched, true)

    const beforeMismatch = calls.length
    const mismatch = await service.verify(
      APPLICATION_ID,
      BOT_ID,
      sendRequest("changed caller-retained content"),
    )
    assert.equal(mismatch.status, "blocked")
    assert.equal(mismatch.reason, "request-mismatch")
    assert.equal(calls.length, beforeMismatch)

    await assert.rejects(
      () => service.execute(APPLICATION_ID, BOT_ID, request, plan.digest),
      DirectMessageOperationConflictError,
    )
    assert.equal(calls.filter((call) => call === "create-message").length, 1)
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message verification blocks pending and failed receipts before Discord access", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-verify-state-"))
  try {
    const calls: string[] = []
    const store = new FileOperationStore(directory)
    const request = sendRequest()
    const normalized = normalizeDirectMessageChangeRequest(request)
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: clientFixture({ calls }),
      clock: () => new Date(TIMESTAMP),
      operationStore: store,
      planKey: new Uint8Array(32).fill(14),
      policy: policy({ delivery: true }),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
    const receipt: DirectMessageOperationReceipt = {
      action: "send",
      activityId: "direct_message_activity_pending",
      attachmentSizeBytes: null,
      channelId: null,
      error: null,
      kind: "direct-message-change",
      messageFormat: "text",
      messageId: null,
      operationKeyHash: normalized.operationKeyHash,
      planDigest: plan.digest,
      recipientId: RECIPIENT_ID,
      replyToMessageId: null,
      requestDigest: directMessageRequestDigest(
        directMessageVerificationKey(TOKEN),
        APPLICATION_ID,
        BOT_ID,
        normalized,
      ),
      schemaVersion: 2,
      stage: "reserved",
      status: "pending",
      timestamp: TIMESTAMP,
      verification: null,
    }
    assert.equal((await store.reserveDirectMessage(receipt)).created, true)
    const beforeVerify = calls.length
    const pending = await service.verify(APPLICATION_ID, BOT_ID, request)
    assert.equal(pending.status, "blocked")
    assert.equal(pending.reason, "operation-pending")
    assert.equal(calls.length, beforeVerify)

    await store.finishDirectMessage({
      ...receipt,
      error: "DiscordApiError.403.unknown",
      stage: "terminal",
      status: "failed",
    })
    const failed = await service.verify(APPLICATION_ID, BOT_ID, request)
    assert.equal(failed.status, "blocked")
    assert.equal(failed.reason, "operation-failed")
    assert.equal(calls.length, beforeVerify)
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message execution quarantines a creation response with parsed mentions", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-mentions-"))
  try {
    const calls: string[] = []
    const activities = new MemoryActivityStore()
    const service = new DirectMessageService({
      activityStore: activities,
      client: clientFixture({
        calls,
        message: rawMessage({
          mentions: [{
            id: RECIPIENT_ID,
            username: "Private Recipient",
          }],
        }),
      }),
      clock: () => new Date(TIMESTAMP),
      operationStore: new FileOperationStore(directory),
      planKey: new Uint8Array(32).fill(8),
      policy: policy({ delivery: true }),
      randomId: () => "direct_message_activity_mentions",
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const request = sendRequest()
    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)

    await assert.rejects(
      () => service.execute(
        APPLICATION_ID,
        BOT_ID,
        request,
        plan.digest,
      ),
      (error: unknown) => (
        error instanceof DirectMessageExecutionError
        && (error.result as Record<string, unknown>).status === "uncertain"
      ),
    )

    assert.equal(calls.filter((call) => call === "create-message").length, 1)
    assert.equal(
      activities.entries.at(-1)?.kind,
      "direct-message-change",
    )
    assert.equal(
      activities.entries.at(-1)?.status,
      "uncertain",
    )
    assert.doesNotMatch(
      JSON.stringify(activities.entries),
      /Private Recipient|private secret marker|operator private reason/,
    )
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message execution distinguishes deterministic refusal from ambiguous dispatch", async (t) => {
  for (const expected of [
    { receiptReason: "operation-failed", status: 403, terminal: "failed" },
    { receiptReason: "operation-uncertain", status: 429, terminal: "uncertain" },
    { receiptReason: "operation-uncertain", status: 500, terminal: "uncertain" },
  ] as const) {
    await t.test(String(expected.status), async () => {
      const directory = await mkdtemp(join(tmpdir(), `guildcontrol-dm-error-${expected.status}-`))
      try {
        const calls: string[] = []
        const base = clientFixture({ calls })
        const client: DirectMessageServiceClient = {
          ...base,
          async createDirectMessageChannel() {
            calls.push("create-channel")
            throw apiError(expected.status)
          },
        }
        const activities = new MemoryActivityStore()
        const service = new DirectMessageService({
          activityStore: activities,
          client,
          clock: () => new Date(TIMESTAMP),
          operationStore: new FileOperationStore(directory),
          planKey: new Uint8Array(32).fill(expected.status % 255),
          policy: policy({ delivery: true }),
          randomId: () => `direct_message_activity_error_${expected.status}`,
          verificationKey: directMessageVerificationKey(TOKEN),
          writeCoordinator: PASSTHROUGH_COORDINATOR,
        })
        const request = {
          ...sendRequest(),
          operationKey: `${OPERATION_KEY}-${expected.status}`,
        } satisfies DirectMessageChangeRequest
        const plan = await service.plan(APPLICATION_ID, BOT_ID, request)

        await assert.rejects(
          () => service.execute(APPLICATION_ID, BOT_ID, request, plan.digest),
          (error: unknown) => (
            error instanceof DirectMessageExecutionError
            && (error.result as Record<string, unknown>).status === expected.terminal
          ),
        )
        assert.equal(calls.filter((call) => call === "create-channel").length, 1)
        assert.equal(calls.includes("create-message"), false)
        assert.equal(activities.entries.at(-1)?.status, expected.terminal)
        assert.doesNotMatch(
          JSON.stringify(activities.entries),
          /private Discord transport detail|users\/@me\/channels/,
        )

        const beforeVerify = calls.length
        const verification = await service.verify(
          APPLICATION_ID,
          BOT_ID,
          request,
        )
        assert.equal(verification.status, "blocked")
        assert.equal(verification.reason, expected.receiptReason)
        assert.equal(calls.length, beforeVerify)
      } finally {
        await rm(directory, { force: true, recursive: true })
      }
    })
  }
})

test("direct-message execution keeps a post-mutation 403 readback uncertain", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-readback-403-"))
  try {
    const calls: string[] = []
    const base = clientFixture({ calls })
    const client: DirectMessageServiceClient = {
      ...base,
      async getDirectMessage() {
        calls.push("get-message")
        throw apiError(403)
      },
    }
    const activities = new MemoryActivityStore()
    const operationStore = new FileOperationStore(directory)
    const service = new DirectMessageService({
      activityStore: activities,
      client,
      clock: () => new Date(TIMESTAMP),
      operationStore,
      planKey: new Uint8Array(32).fill(17),
      policy: policy({ delivery: true }),
      randomId: () => "direct_message_activity_readback_403",
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const request = {
      ...sendRequest(),
      operationKey: `${OPERATION_KEY}-readback-403`,
    } satisfies DirectMessageChangeRequest
    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)

    await assert.rejects(
      () => service.execute(APPLICATION_ID, BOT_ID, request, plan.digest),
      (error: unknown) => (
        error instanceof DirectMessageExecutionError
        && (error.result as Record<string, unknown>).status === "uncertain"
      ),
    )

    assert.equal(calls.filter((call) => call === "create-message").length, 1)
    assert.equal(activities.entries.at(-1)?.status, "uncertain")
    const receipt = await operationStore.getDirectMessage(
      "direct-message-change",
      operationKeyHash(request.operationKey),
    )
    assert.equal(receipt?.status, "uncertain")
    assert.equal(receipt?.channelId, CHANNEL_ID)
    assert.equal(receipt?.messageId, MESSAGE_ID)
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message pending activity failure blocks Discord contact and settles failed", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-pending-audit-"))
  try {
    const calls: string[] = []
    const service = new DirectMessageService({
      activityStore: new SelectiveActivityStore((_entry, count) => count === 1),
      client: clientFixture({ calls }),
      clock: () => new Date(TIMESTAMP),
      operationStore: new FileOperationStore(directory),
      planKey: new Uint8Array(32).fill(15),
      policy: policy({ delivery: true }),
      randomId: () => "direct_message_activity_pending_audit_failure",
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const request = sendRequest()
    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
    await assert.rejects(
      () => service.execute(APPLICATION_ID, BOT_ID, request, plan.digest),
      (error: unknown) => (
        error instanceof DirectMessageExecutionError
        && (error.result as Record<string, unknown>).status === "blocked-audit-failed"
      ),
    )
    assert.equal(calls.includes("create-channel"), false)
    assert.equal(calls.includes("create-message"), false)
    const beforeVerify = calls.length
    const verification = await service.verify(APPLICATION_ID, BOT_ID, request)
    assert.equal(verification.reason, "operation-failed")
    assert.equal(calls.length, beforeVerify)
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message completion reports operation and activity finalization failures safely", async (t) => {
  await t.test("operation receipt", async () => {
    const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-receipt-failure-"))
    try {
      const calls: string[] = []
      const activities = new MemoryActivityStore()
      const baseStore = new FileOperationStore(directory)
      const service = new DirectMessageService({
        activityStore: activities,
        client: clientFixture({ calls }),
        clock: () => new Date(TIMESTAMP),
        operationStore: wrappedOperationStore(baseStore, {
          async finishDirectMessage(receipt) {
            if (receipt.status === "completed") {
              throw new Error("private operation store detail")
            }
            await baseStore.finishDirectMessage(receipt)
          },
        }),
        planKey: new Uint8Array(32).fill(16),
        policy: policy({ delivery: true }),
        randomId: () => "direct_message_activity_receipt_failure",
        verificationKey: directMessageVerificationKey(TOKEN),
        writeCoordinator: PASSTHROUGH_COORDINATOR,
      })
      const request = sendRequest()
      const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
      await assert.rejects(
        () => service.execute(APPLICATION_ID, BOT_ID, request, plan.digest),
        (error: unknown) => (
          error instanceof DirectMessageExecutionError
          && (error.result as Record<string, unknown>).status
            === "completed-operation-record-failed"
        ),
      )
      assert.equal(calls.filter((call) => call === "create-message").length, 1)
      assert.equal(activities.entries.at(-1)?.status, "uncertain")
      assert.doesNotMatch(
        JSON.stringify(activities.entries),
        /private operation store detail|private secret marker|operator private reason/,
      )
      const verification = await service.verify(APPLICATION_ID, BOT_ID, request)
      assert.equal(verification.reason, "operation-pending")
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  await t.test("terminal activity", async () => {
    const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-terminal-audit-failure-"))
    try {
      const calls: string[] = []
      const activities = new SelectiveActivityStore((entry) => (
        entry.kind === "direct-message-change" && entry.status === "completed"
      ))
      const service = new DirectMessageService({
        activityStore: activities,
        client: clientFixture({ calls }),
        clock: () => new Date(TIMESTAMP),
        operationStore: new FileOperationStore(directory),
        planKey: new Uint8Array(32).fill(17),
        policy: policy({ delivery: true }),
        randomId: () => "direct_message_activity_terminal_failure",
        verificationKey: directMessageVerificationKey(TOKEN),
        writeCoordinator: PASSTHROUGH_COORDINATOR,
      })
      const request = sendRequest()
      const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
      await assert.rejects(
        () => service.execute(APPLICATION_ID, BOT_ID, request, plan.digest),
        (error: unknown) => (
          error instanceof DirectMessageExecutionError
          && (error.result as Record<string, unknown>).status
            === "completed-activity-record-failed"
        ),
      )
      assert.equal(calls.filter((call) => call === "create-message").length, 1)
      const recovered = await service.execute(
        APPLICATION_ID,
        BOT_ID,
        request,
        plan.digest,
      )
      assert.equal(recovered.recovered, true)
      assert.equal(calls.filter((call) => call === "create-message").length, 1)
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })
})

test("direct-message limiter rejects a second same-recipient operation before durable or Discord writes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-rate-limit-"))
  try {
    const calls: string[] = []
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: clientFixture({ calls }),
      clock: () => new Date(TIMESTAMP),
      limiter: new InteractionLimiter({
        clock: () => 1_000,
        maxWritesPerMinute: 5,
        minWriteIntervalMs: 5_000,
      }),
      operationStore: new FileOperationStore(directory),
      planKey: new Uint8Array(32).fill(18),
      policy: policy({ delivery: true }),
      randomId: () => "direct_message_activity_rate_limit",
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const first = sendRequest()
    const firstPlan = await service.plan(APPLICATION_ID, BOT_ID, first)
    await service.execute(APPLICATION_ID, BOT_ID, first, firstPlan.digest)
    const second = {
      ...sendRequest("second private message"),
      operationKey: `${OPERATION_KEY}-second`,
    } satisfies DirectMessageChangeRequest
    const secondPlan = await service.plan(APPLICATION_ID, BOT_ID, second)
    const beforeWrites = calls.filter((call) => (
      call === "create-channel" || call === "create-message"
    )).length
    await assert.rejects(
      () => service.execute(
        APPLICATION_ID,
        BOT_ID,
        second,
        secondPlan.digest,
      ),
      (error: unknown) => (
        error instanceof InteractionRateLimitError
        && error.retryAfterMs === 5_000
      ),
    )
    assert.equal(
      calls.filter((call) => (
        call === "create-channel" || call === "create-message"
      )).length,
      beforeWrites,
    )
    const verification = await service.verify(APPLICATION_ID, BOT_ID, second)
    assert.equal(verification.status, "not-found")
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message edits reject legacy sticker and reaction state", async () => {
  for (const message of [
    rawMessage({
      sticker_items: [],
      stickers: [{
        format_type: 1,
        id: "900000000000000007",
        name: "Private Sticker",
      }],
    }),
    rawMessage({
      reactions: [{
        burst_colors: [],
        count: 1,
        count_details: { burst: 0, normal: 1 },
        emoji: { id: null, name: "x" },
        me: false,
        me_burst: false,
      }],
    }),
  ]) {
    const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-plain-edit-"))
    try {
      const service = new DirectMessageService({
        activityStore: new MemoryActivityStore(),
        client: clientFixture({ message }),
        operationStore: new FileOperationStore(directory),
        policy: policy({ editing: true }),
        verificationKey: directMessageVerificationKey(TOKEN),
        writeCoordinator: PASSTHROUGH_COORDINATOR,
      })

      await assert.rejects(
        () => service.plan(APPLICATION_ID, BOT_ID, {
          action: "edit",
          channelId: CHANNEL_ID,
          message: { content: "replacement", kind: "text" },
          messageId: MESSAGE_ID,
          operationKey: OPERATION_KEY,
          recipientId: RECIPIENT_ID,
          reviewReason: "review exact plain edit",
        }),
        DirectMessageEvidenceError,
      )
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  }
})

test("direct-message deletion accepts exact static Components V2 and rejects richer state", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-component-delete-"))
  try {
    const calls: string[] = []
    let exists = true
    const message = rawComponentMessage()
    const base = clientFixture({ calls, message })
    const store = new FileOperationStore(directory)
    const client: DirectMessageServiceClient = {
      ...base,
      async deleteDirectMessage() {
        calls.push("delete-message")
        exists = false
      },
      async getDirectMessage() {
        calls.push("get-message")
        if (!exists) throw apiError(404)
        return message
      },
    }
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client,
      clock: () => new Date(TIMESTAMP),
      operationStore: store,
      planKey: new Uint8Array(32).fill(26),
      policy: policy({ deletion: true }),
      randomId: () => "direct_message_activity_component_delete",
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const request = deleteRequest()
    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
    assert.equal(plan.current?.presentation, "static-components-v2")
    const result = await service.execute(
      APPLICATION_ID,
      BOT_ID,
      request,
      plan.digest,
    )
    assert.equal(result.status, "completed")
    assert.equal(calls.filter((call) => call === "delete-message").length, 1)
    const receipt = await store.getDirectMessage(
      "direct-message-change",
      operationKeyHash(request.operationKey),
    )
    assert.equal(receipt?.messageFormat, null)
    const verified = await service.verify(APPLICATION_ID, BOT_ID, request)
    assert.equal(verified.status, "verified")
  } finally {
    await rm(directory, { force: true, recursive: true })
  }

  for (const message of [
    rawComponentMessage(COMPONENT_TEXT, { pinned: true }),
    rawComponentMessage(COMPONENT_TEXT, {
      reactions: [{
        burst_colors: [],
        count: 1,
        count_details: { burst: 0, normal: 1 },
        emoji: { id: null, name: "x" },
        me: false,
        me_burst: false,
      }],
    }),
    rawComponentMessage(COMPONENT_TEXT, {
      components: [{ custom_id: "unsafe", id: 1, type: 2 }],
    }),
  ]) {
    const unsafeDirectory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-component-delete-unsafe-"))
    try {
      const service = new DirectMessageService({
        activityStore: new MemoryActivityStore(),
        client: clientFixture({ message }),
        operationStore: new FileOperationStore(unsafeDirectory),
        policy: policy({ deletion: true }),
        verificationKey: directMessageVerificationKey(TOKEN),
        writeCoordinator: PASSTHROUGH_COORDINATOR,
      })
      await assert.rejects(
        () => service.plan(APPLICATION_ID, BOT_ID, deleteRequest()),
        /exact supported connector-authored message/,
      )
    } finally {
      await rm(unsafeDirectory, { force: true, recursive: true })
    }
  }
})

test("direct-message deletion accepts one exact URL-free attachment projection", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-attachment-delete-"))
  try {
    const calls: string[] = []
    let exists = true
    const message = rawAttachmentMessage({
      description: "Reviewed private report",
      filename: "private-report.txt",
      sizeBytes: 22,
    })
    const client: DirectMessageServiceClient = {
      ...clientFixture({ calls, message }),
      async deleteDirectMessage() {
        calls.push("delete-message")
        exists = false
      },
      async getDirectMessage() {
        calls.push("get-message")
        if (!exists) throw apiError(404)
        return message
      },
    }
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client,
      clock: () => new Date(TIMESTAMP),
      operationStore: new FileOperationStore(directory),
      planKey: new Uint8Array(32).fill(33),
      policy: policy({ deletion: true }),
      randomId: () => "direct_message_activity_attachment_delete",
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })
    const request = deleteRequest()
    const plan = await service.plan(APPLICATION_ID, BOT_ID, request)
    assert.equal(plan.current?.presentation, "single-attachment")
    assert.equal(plan.current?.attachment?.filename, "private-report.txt")
    assert.doesNotMatch(JSON.stringify(plan.current), /private-file|private-proxy/)

    const result = await service.execute(
      APPLICATION_ID,
      BOT_ID,
      request,
      plan.digest,
    )
    assert.equal(result.status, "completed")
    assert.equal(calls.filter((call) => call === "delete-message").length, 1)
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message edit and deletion reject messages not owned by the connector", async () => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-owner-"))
  try {
    const service = new DirectMessageService({
      activityStore: new MemoryActivityStore(),
      client: clientFixture({
        message: rawMessage({
          author: {
            id: RECIPIENT_ID,
            username: "Private Recipient",
          },
        }),
      }),
      operationStore: new FileOperationStore(directory),
      policy: policy({ deletion: true, editing: true }),
      verificationKey: directMessageVerificationKey(TOKEN),
      writeCoordinator: PASSTHROUGH_COORDINATOR,
    })

    await assert.rejects(
      () => service.plan(APPLICATION_ID, BOT_ID, {
        action: "edit",
        channelId: CHANNEL_ID,
        message: { content: "replacement", kind: "text" },
        messageId: MESSAGE_ID,
        operationKey: OPERATION_KEY,
        recipientId: RECIPIENT_ID,
        reviewReason: "review exact edit",
      }),
      DirectMessageEvidenceError,
    )
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("direct-message policy never infers recipient scope from another user", () => {
  const scoped = policy({ audit: true })
  assert.doesNotThrow(() => scoped.assertDirectMessageAuditAllowed(RECIPIENT_ID))
  assert.throws(
    () => scoped.assertDirectMessageAuditAllowed(OTHER_RECIPIENT_ID),
    PolicyError,
  )
  assert.throws(
    () => scoped.assertDirectMessageAttachmentAllowed(RECIPIENT_ID),
    /delivery is disabled/,
  )
})

test("static embed DM intent preserves omitted edit text and forbids embed replies and raw selectors", () => {
  const body = { kind: "embeds", embeds: [{ title: "Private reviewed title" }] }
  const send = normalizeDirectMessageChangeRequest({ ...sendRequest(), message: body } as DirectMessageChangeRequest)
  const edit = normalizeDirectMessageChangeRequest({ ...editRequest(), message: { ...body, content: "" } } as DirectMessageChangeRequest)
  assert.equal(send.action !== "delete" && (send.message as unknown as { contentMode: string }).contentMode, "replace")
  assert.equal(edit.action !== "delete" && (edit.message as unknown as { contentMode: string }).contentMode, "preserve")
  assert.throws(() => normalizeDirectMessageChangeRequest({ ...replyRequest(), message: body } as unknown as DirectMessageChangeRequest), /embed.*reply|reply.*embed/i)
  for (const invalid of [
    { ...body, url: "https://example.test" },
    { ...body, content: undefined },
    { ...body, embeds: [{ title: "Title", image: { url: "https://example.test" } }] },
    { ...body, content: "<@&123>" },
  ]) assert.throws(() => normalizeDirectMessageChangeRequest({ ...sendRequest(), message: invalid } as unknown as DirectMessageChangeRequest))
})

function rawEmbedMessage(content = "", overrides: Partial<DiscordMessage> = {}): DiscordMessage {
  return rawMessage({ attachments: [], components: [], embeds: [{ title: "Private reviewed title" }], content,
    edited_timestamp: null, flags: 0, mention_everyone: false, mention_roles: [], mentions: [], pinned: false, tts: false, ...overrides })
}

function embedRequest(action: "send" | "edit" = "send", content?: string): DirectMessageChangeRequest {
  return { ...(action === "send" ? sendRequest() : editRequest()),
    message: { kind: "embeds", embeds: [{ title: "Private reviewed title" }], ...(content === undefined ? {} : { content }) },
  } as DirectMessageChangeRequest
}

async function embedHarness(options: {
  initial?: DiscordMessage
  activityStore?: MemoryActivityStore
  store?: (base: FileOperationStore) => DirectMessageOperationStore
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-dm-embed-"))
  const base = new FileOperationStore(join(directory, "operations.json"))
  const activity = options.activityStore ?? new MemoryActivityStore()
  const calls: string[] = []
  const state = { message: options.initial ?? rawEmbedMessage(), createCalls: 0, editCalls: 0, deleted: false,
    response: undefined as ((message: DiscordMessage) => DiscordMessage) | undefined,
    readback: undefined as ((message: DiscordMessage) => DiscordMessage) | undefined,
    beforeRead: undefined as (() => void) | undefined,
    failure: undefined as unknown,
  }
  const client = clientFixture({ calls })
  client.createDirectEmbedMessage = async (_channel, input) => {
    state.createCalls += 1; calls.push("create-embed-message")
    if (state.failure) throw state.failure
    state.message = rawEmbedMessage(input.content ?? "", { embeds: [...input.embeds], nonce: input.nonce, id: RESULT_MESSAGE_ID })
    return state.response?.(state.message) ?? state.message
  }
  client.editDirectEmbedMessage = async (_channel, _message, input) => {
    state.editCalls += 1; calls.push("edit-embed-message")
    if (state.failure) throw state.failure
    state.message = { ...state.message, content: input.content, embeds: [...input.embeds] }
    return state.response?.(state.message) ?? state.message
  }
  client.getDirectMessage = async () => {
    calls.push("get-message"); state.beforeRead?.()
    if (state.deleted) throw new DiscordApiError({ code: 10008, message: "Unknown message", method: "GET", route: "/channels/{channel.id}/messages/{message.id}", status: 404 })
    return state.readback?.(state.message) ?? state.message
  }
  client.listDirectMessages = async () => [state.message]
  client.deleteDirectMessage = async () => { calls.push("delete-message"); state.deleted = true }
  const store = options.store?.(base) ?? base
  const serviceOptions = { activityStore: activity, client, operationStore: store,
    policy: policy({ audit: true, deletion: true, delivery: true, editing: true }),
    clock: () => new Date(TIMESTAMP), planKey: new Uint8Array(32).fill(3), verificationKey: directMessageVerificationKey(TOKEN), writeCoordinator: PASSTHROUGH_COORDINATOR,
  }
  const service = new DirectMessageService(serviceOptions)
  return { activity, base, calls, client, directory, service, serviceOptions, state,
    async cleanup() { await rm(directory, { recursive: true, force: true }) } }
}

test("static embed DM send preserves exact text, checkpoints both stages and recovers without replay", async () => {
  const h = await embedHarness()
  try {
    const request = embedRequest("send", "  private exact text  ")
    const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
    const result = await h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(h.state.message.content, "  private exact text  ")
    assert.equal(h.state.createCalls, 1)
    assert.deepEqual(h.activity.entries.map((entry) => "stage" in entry ? entry.stage : null), ["reserved", "channel-ready", "message-dispatched", "terminal"])
    assert.ok(h.calls.indexOf("get-channel") > h.calls.indexOf("create-channel"))
    assert.equal(h.calls.filter((call) => call === "create-channel").length, 1)
    const restarted = new DirectMessageService({ ...h.serviceOptions, planKey: new Uint8Array(32).fill(8) })
    assert.equal((await restarted.execute(APPLICATION_ID, BOT_ID, request, plan.digest)).recovered, true)
    assert.equal(h.state.createCalls, 1)
    const records = JSON.stringify({ activity: h.activity.entries, receipt: await h.base.getDirectMessage("direct-message-change", operationKeyHash(OPERATION_KEY)) })
    assert.doesNotMatch(records, /private exact text|Private reviewed title|operator private reason|Connector Profile/)
  } finally { await h.cleanup() }
})

test("static embed DM edit preserves omitted and empty plaintext and exact ordinary reply; witness rejects restart drift", async () => {
  for (const content of [undefined, "", "  replacement  "]) {
    const h = await embedHarness({ initial: rawEmbedMessage("  original exact  ", { embeds: [], type: DISCORD_MESSAGE_TYPES.reply,
      message_reference: { message_id: RESULT_MESSAGE_ID, channel_id: CHANNEL_ID, type: DISCORD_MESSAGE_REFERENCE_TYPES.default } }) })
    try {
      const request = embedRequest("edit", content)
      const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
      assert.equal(plan.desired.message?.kind === "embeds" && plan.desired.message.content, content ? content : "  original exact  ")
      await h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest)
      assert.equal(h.state.message.content, content ? content : "  original exact  ")
      assert.equal(h.state.editCalls, 1)
      assert.equal((await h.service.verify(APPLICATION_ID, BOT_ID, request)).status, "verified")
      const restarted = new DirectMessageService({ ...h.serviceOptions, planKey: new Uint8Array(32).fill(9) })
      assert.equal((await restarted.execute(APPLICATION_ID, BOT_ID, request, plan.digest)).recovered, true)
      h.state.message = { ...h.state.message, content: "later private drift" }
      const verification = await restarted.verify(APPLICATION_ID, BOT_ID, request)
      assert.notEqual(verification.status, "verified")
      if (!content) assert.equal(verification.requestMatched, false)
      await assert.rejects(restarted.execute(APPLICATION_ID, BOT_ID, request, plan.digest), DirectMessageOperationConflictError)
      assert.equal(h.state.editCalls, 1)
    } finally { await h.cleanup() }
  }
})

test("static embed DM strict audit and deletion retain separate scope and refuse unknown rich formats", async () => {
  const h = await embedHarness()
  try {
    const view = await h.service.get(APPLICATION_ID, BOT_ID, RECIPIENT_ID, CHANNEL_ID, MESSAGE_ID)
    assert.equal(view.presentation, "static-embeds")
    assert.equal(view.embedLayout?.[0]?.title, "Private reviewed title")
    assert.equal((await h.service.list(APPLICATION_ID, BOT_ID, RECIPIENT_ID, CHANNEL_ID)).messages[0]?.presentation, "static-embeds")
    const denied = new DirectMessageService({ ...h.serviceOptions, policy: policy({ audit: true }) })
    await assert.rejects(denied.plan(APPLICATION_ID, BOT_ID, deleteRequest()), PolicyError)
    h.state.message = rawEmbedMessage("", { embeds: [{ title: "Title", image: { url: "https://example.test/image" }, video: {url: "https://example.test/video"} } as never] })
    assert.equal((await h.service.get(APPLICATION_ID, BOT_ID, RECIPIENT_ID, CHANNEL_ID, MESSAGE_ID)).presentation, "unsupported-rich")
    await assert.rejects(h.service.plan(APPLICATION_ID, BOT_ID, deleteRequest()), DirectMessageEvidenceError)
    h.state.message = rawEmbedMessage()
    const plan = await h.service.plan(APPLICATION_ID, BOT_ID, deleteRequest())
    assert.equal((await h.service.execute(APPLICATION_ID, BOT_ID, deleteRequest(), plan.digest)).status, "completed")
    assert.equal(h.state.deleted, true)
  } finally { await h.cleanup() }
})

test("static embed DM response and independent GET each require complete unnormalized evidence", async () => {
  const mutations: ((message: DiscordMessage) => DiscordMessage)[] = [
    (message) => { const copy = { ...message }; delete copy.flags; return copy },
    (message) => { const copy = { ...message }; delete copy.attachments; return copy },
    (message) => { const copy = { ...message }; delete copy.mention_everyone; return copy },
    (message) => { const copy = { ...message }; delete copy.edited_timestamp; return copy },
    (message) => ({ ...message, components: new Array(1) }),
    (message) => ({ ...message, flags: DISCORD_MESSAGE_FLAGS.suppressEmbeds }),
    (message) => ({ ...message, content: message.content.trim() }),
    (message) => ({ ...message, mention_roles: [RECIPIENT_ID] }),
    (message) => ({ ...message, nonce: "unexpected" }),
    (message) => ({ ...message, interaction_metadata: {} as never }),
    (message) => ({ ...message, timestamp: "2026-02-31T12:00:00.000Z" }),
    (message) => ({ ...message, embeds: [{ title: "unreviewed" }] }),
  ]
  for (const phase of ["response", "readback"] as const) {
    for (const mutate of mutations) {
      const h = await embedHarness()
      try {
        const request = embedRequest("send", "  exact body  ")
        const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
        h.state[phase] = mutate
        await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest), (error: unknown) => error instanceof DirectMessageExecutionError && (error.result as { status: string }).status === "uncertain")
        assert.equal(h.state.createCalls, 1)
        assert.equal((await h.base.getDirectMessage("direct-message-change", operationKeyHash(OPERATION_KEY)))?.status, "uncertain")
      } finally { await h.cleanup() }
    }
  }
})

test("static embed DM rebuilds full evidence after both pending stages and aborts without a message write", async () => {
  for (const stage of ["reserved", "channel-ready"] as const) {
    for (const change of ["recipient", "application", "channel", "policy"] as const) {
      let h: Awaited<ReturnType<typeof embedHarness>>
      const activity = new SelectiveActivityStore((entry) => {
        if ("stage" in entry && entry.stage === stage) {
          if (change === "recipient") h.client.getDirectMessageUser = async () => ({ id: RECIPIENT_ID, bot: true, system: false, unknownFieldCount: 3 })
          if (change === "application") h.client.getCurrentApplication = async () => ({ id: OTHER_RECIPIENT_ID } as never)
          if (change === "channel") h.client.getDirectMessageChannel = async () => ({ id: OTHER_RECIPIENT_ID, type: 1, unknownFieldCount: 0, recipient: { id: RECIPIENT_ID, bot: false, system: false, unknownFieldCount: 0 } })
          if (change === "policy") delete h.client.createDirectEmbedMessage
        }
        return false
      })
      h = await embedHarness({ activityStore: activity })
      try {
        const request = embedRequest()
        const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
        // The reserved stage has no channel yet, so only channel-ready can prove this change
        if (stage === "reserved" && change === "channel") continue
        await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest), DirectMessageExecutionError)
        assert.equal(h.state.createCalls, 0)
        assert.equal(h.calls.filter((call) => call === "create-channel").length, stage === "reserved" ? 0 : 1)
      } finally { await h.cleanup() }
    }
  }
})

test("static embed DM exact stage ownership rejects swapped reservations and full stored receipt drift", async () => {
  for (const stage of ["reservation", "reserved", "channel-ready"] as const) {
    for (const mutation of ["timestamp", "extra", "activityId"] as const) {
      let currentStage = ""
      const h = await embedHarness({ activityStore: new SelectiveActivityStore((entry) => { if ("stage" in entry) currentStage = entry.stage; return false }),
        store: (base) => wrappedOperationStore(base, {
          async reserveDirectMessage(receipt) {
            const result = await base.reserveDirectMessage(receipt)
            if (stage !== "reservation") return result
            return { created: true, receipt: { ...result.receipt, activityId: "foreign-reservation" } }
          },
          async getDirectMessage(kind, hash) {
            const receipt = await base.getDirectMessage(kind, hash)
            if (!receipt || currentStage !== stage) return receipt
            return { ...receipt, ...(mutation === "extra" ? { arbitrary: true } : mutation === "timestamp" ? { timestamp: "2026-08-25T12:01:00.000Z" } : { activityId: "foreign-stage" }) }
          },
        }) })
      try {
        const request = embedRequest()
        const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
        await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest))
        assert.equal(h.state.createCalls, 0)
        assert.equal(h.calls.filter((call) => call === "create-channel").length, stage === "channel-ready" ? 1 : 0)
        if (stage === "reservation") assert.equal(h.activity.entries.length, 0)
      } finally { await h.cleanup() }
    }
  }
})

test("static embed DM last stage receipt read precedes live abort check", async () => {
  for (const stage of ["reserved", "channel-ready"] as const) {
    const abort = new AbortController()
    let currentStage = ""
    const h = await embedHarness({ activityStore: new SelectiveActivityStore((entry) => { if ("stage" in entry) currentStage = entry.stage; return false }),
      store: (base) => wrappedOperationStore(base, { async getDirectMessage(kind, hash) {
        const receipt = await base.getDirectMessage(kind, hash)
        if (receipt && currentStage === stage) abort.abort(new Error("private abort message"))
        return receipt
      } }) })
    try {
      const request = embedRequest()
      const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
      await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest, { signal: abort.signal }), DirectMessageExecutionError)
      assert.equal(h.state.createCalls, 0)
      assert.equal(h.calls.filter((call) => call === "create-channel").length, stage === "reserved" ? 0 : 1)
      assert.doesNotMatch(JSON.stringify(h.activity.entries), /private abort message/)
    } finally { await h.cleanup() }
  }
})

test("static embed DM pending edit rechecks complete body, reply and preserved text with no PATCH", async () => {
  for (const mutate of [
    (message: DiscordMessage) => ({ ...message, content: "changed preserved body" }),
    (message: DiscordMessage) => ({ ...message, pinned: true }),
    (message: DiscordMessage) => ({ ...message, embeds: [{ title: "changed current embed" }] }),
    (message: DiscordMessage) => ({ ...message, type: DISCORD_MESSAGE_TYPES.reply, message_reference: { message_id: RESULT_MESSAGE_ID } }),
  ]) {
    let h: Awaited<ReturnType<typeof embedHarness>>
    const activity = new SelectiveActivityStore((entry) => { if ("stage" in entry && entry.stage === "reserved") h.state.message = mutate(h.state.message); return false })
    h = await embedHarness({ initial: rawEmbedMessage("original", { embeds: [{ title: "Old reviewed title" }] }), activityStore: activity })
    try {
      const request = embedRequest("edit")
      const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
      await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest), DirectMessageExecutionError)
      assert.equal(h.state.editCalls, 0)
    } finally { await h.cleanup() }
  }
})

test("static embed DM no-op is record-free, unsupported conversion and missing transports fail before reservation", async () => {
  const h = await embedHarness()
  try {
    const request = embedRequest("edit")
    const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
    assert.equal(plan.effect, "none")
    assert.equal((await h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest)).activityId, null)
    assert.equal(h.activity.entries.length, 0)
    for (const current of [rawComponentMessage(), rawAttachmentMessage(), rawEmbedMessage("", { flags: 4 }), rawEmbedMessage("https://example.test", { embeds: [] })]) {
      h.state.message = current
      await assert.rejects(h.service.plan(APPLICATION_ID, BOT_ID, request))
    }
    delete h.client.createDirectEmbedMessage
    await assert.rejects(h.service.plan(APPLICATION_ID, BOT_ID, embedRequest()), DirectMessageEvidenceError)
    assert.equal(h.activity.entries.length, 0)
  } finally { await h.cleanup() }
})

test("static embed DM failures retain fixed categories and distinguish ambiguous numeric API outcomes", async () => {
  for (const failure of [apiError(408), apiError(429), apiError(503), Object.assign(new Error("private body marker"), { name: "PrivateArbitraryErrorName" })]) {
    const h = await embedHarness()
    try {
      const request = embedRequest()
      const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
      h.state.failure = failure
      await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest), (error: unknown) => error instanceof DirectMessageExecutionError && (error.result as { status: string }).status === "uncertain")
      assert.equal(h.state.createCalls, 1)
      assert.doesNotMatch(JSON.stringify(h.activity.entries), /PrivateArbitraryErrorName|private body marker|Private reviewed title/)
      await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest), DirectMessageOperationConflictError)
      assert.equal(h.state.createCalls, 1)
    } finally { await h.cleanup() }
  }
  const h = await embedHarness()
  try {
    h.client.createDirectMessageChannel = async () => { throw apiError(403) }
    const request = embedRequest()
    const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
    await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest), (error: unknown) => error instanceof DirectMessageExecutionError && (error.result as { status: string }).status === "failed")
    assert.equal(h.state.createCalls, 0)
  } finally { await h.cleanup() }
})

test("static embed DM completion record failures preserve truthful stage outcomes without mutation replay", async () => {
  for (const failure of ["pending-audit", "completed-receipt", "completed-activity"] as const) {
    const privateFailure = Object.assign(new Error("private terminal marker"), { name: "PrivateTerminalName" })
    const activity = new SelectiveActivityStore((entry) => {
      if (entry.kind === "direct-message-change" && (failure === "pending-audit" && entry.stage === "reserved" || failure === "completed-activity" && entry.status === "completed")) throw privateFailure
      return false
    })
    const h = await embedHarness({ activityStore: activity, store: (base) => wrappedOperationStore(base, {
      async finishDirectMessage(receipt) {
        if (failure === "completed-receipt" && receipt.status === "completed") throw privateFailure
        await base.finishDirectMessage(receipt)
      },
    }) })
    try {
      const request = embedRequest()
      const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
      const expectedStatus = failure === "pending-audit" ? "failed" : failure === "completed-receipt" ? "completed-operation-record-failed" : "completed-activity-record-failed"
      await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest), (error: unknown) => {
        assert.ok(error instanceof DirectMessageExecutionError)
        assert.equal((error.result as { status: string }).status, expectedStatus)
        assert.doesNotMatch(JSON.stringify(error.result), /PrivateTerminalName|private terminal marker/)
        return true
      })
      assert.equal(h.state.createCalls, failure === "pending-audit" ? 0 : 1)
      assert.equal((await h.base.getDirectMessage("direct-message-change", operationKeyHash(OPERATION_KEY)))?.status,
        failure === "pending-audit" ? "failed" : failure === "completed-receipt" ? "pending" : "completed")
      if (failure !== "completed-activity") await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest), DirectMessageOperationConflictError)
      assert.equal(h.state.createCalls, failure === "pending-audit" ? 0 : 1)
      assert.doesNotMatch(JSON.stringify(h.activity.entries), /PrivateTerminalName|private terminal marker/)
    } finally { await h.cleanup() }
  }
})

test("static embed DM strict identity denies aliases and incomplete bot proof before reservation", async () => {
  for (const change of ["application-alias", "recipient-alias", "bot-marker", "channel-identity"] as const) {
    const h = await embedHarness()
    try {
      if (change === "bot-marker") h.client.getCurrentApplication = async () => ({ id: APPLICATION_ID, bot: { id: BOT_ID } } as never)
      if (change === "channel-identity") h.client.getDirectMessageChannel = async () => ({ id: OTHER_RECIPIENT_ID, type: 1, unknownFieldCount: 0, recipient: { bot: false, system: false, id: RECIPIENT_ID, unknownFieldCount: 0 } })
      const request = change === "recipient-alias" ? { ...embedRequest(), recipientId: `0${RECIPIENT_ID}` } : embedRequest(change === "channel-identity" ? "edit" : "send")
      await assert.rejects(h.service.plan(change === "application-alias" ? `0${APPLICATION_ID}` : APPLICATION_ID, BOT_ID, request))
      assert.equal(h.activity.entries.length, 0)
      assert.equal(h.state.createCalls + h.state.editCalls, 0)
    } finally { await h.cleanup() }
  }
})

test("static embed DM captures the original caller signal before awaiting pending audit", async () => {
  const controller = new AbortController()
  const options: { signal?: AbortSignal } = { signal: controller.signal }
  const h = await embedHarness({ activityStore: new SelectiveActivityStore((entry) => {
    if ("stage" in entry && entry.stage === "reserved") { controller.abort(); delete options.signal }
    return false
  }) })
  try {
    const request = embedRequest()
    const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
    await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest, options), DirectMessageExecutionError)
    assert.equal(h.state.createCalls, 0)
    assert.equal(h.calls.includes("create-channel"), false)
  } finally { await h.cleanup() }
})

test("static embed DM completed recovery requires strict pinned identity and exact one-to-one evidence", async () => {
  for (const change of ["bot-proof", "channel-type", "channel-id", "recipient-marker"] as const) {
    const h = await embedHarness()
    try {
      const request = embedRequest()
      const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
      await h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest)
      if (change === "bot-proof") h.client.getCurrentApplication = async () => ({ id: APPLICATION_ID } as never)
      else h.client.getDirectMessageChannel = async () => ({ id: change === "channel-id" ? OTHER_RECIPIENT_ID : CHANNEL_ID,
        type: change === "channel-type" ? 3 : 1, unknownFieldCount: 0,
        recipient: { id: RECIPIENT_ID, bot: change === "recipient-marker" ? undefined : false, system: false, unknownFieldCount: 0 } } as never)
      await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest), DirectMessageEvidenceError)
      await assert.rejects(h.service.verify(APPLICATION_ID, BOT_ID, request), DirectMessageEvidenceError)
      assert.equal(h.state.createCalls, 1)
    } finally { await h.cleanup() }
  }
})

test("static embed pending verification never certifies an unresolved effective request witness", async () => {
  const h = await embedHarness()
  try {
    const request = embedRequest()
    const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
    await h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest)
    const receipt = await h.base.getDirectMessage("direct-message-change", operationKeyHash(OPERATION_KEY))
    assert.ok(receipt)
    const service = new DirectMessageService({ ...h.serviceOptions, operationStore: wrappedOperationStore(h.base, {
      async getDirectMessage() { return { ...receipt, status: "pending", stage: "reserved", channelId: null, messageId: null, verification: null } },
    }) })
    for (const candidate of [request, embedRequest("send", "different body")]) {
      const verification = await service.verify(APPLICATION_ID, BOT_ID, candidate)
      assert.equal(verification.status, "blocked")
      assert.equal(verification.requestMatched, false)
    }
  } finally { await h.cleanup() }
})

test("recognized static embed deletion binds a distinct stable witness and enforces strict restart evidence", async () => {
  const h = await embedHarness()
  try {
    const request = deleteRequest()
    const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
    await h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest)
    const receipt = await h.base.getDirectMessage("direct-message-change", operationKeyHash(`${OPERATION_KEY}-delete`))
    assert.ok(receipt)
    assert.notEqual(receipt.requestDigest, directMessageRequestDigest(directMessageVerificationKey(TOKEN), APPLICATION_ID, BOT_ID, normalizeDirectMessageChangeRequest(request)))
    const restarted = new DirectMessageService({ ...h.serviceOptions, planKey: new Uint8Array(32).fill(9) })
    assert.equal((await restarted.verify(APPLICATION_ID, BOT_ID, request)).status, "verified")
    h.client.getCurrentApplication = async () => ({ id: APPLICATION_ID } as never)
    await assert.rejects(restarted.verify(APPLICATION_ID, BOT_ID, request), DirectMessageEvidenceError)
    await assert.rejects(restarted.execute(APPLICATION_ID, BOT_ID, request, plan.digest), DirectMessageEvidenceError)
    assert.equal(h.calls.filter((call) => call === "delete-message").length, 1)
  } finally { await h.cleanup() }
})

test("static embed deletion accepts only numeric UnknownMessage absence and never UnknownChannel or generic 404", async () => {
  const unknownMessage = () => new DiscordApiError({ code: 10008, message: "Unknown message", method: "GET", route: "/channels/{channel.id}/messages/{message.id}", status: 404 })
  for (const failure of [
    new DiscordApiError({ code: 10003, message: "Unknown channel", method: "GET", route: "/private", status: 404 }),
    apiError(404),
    new DiscordApiError({ code: "10008" as never, message: "Unknown message", method: "GET", route: "/private", status: 404 }),
    new DiscordApiError({ code: 10008, message: "Forbidden", method: "GET", route: "/private", status: 403 }),
  ]) {
    const h = await embedHarness()
    try {
      const baseline = h.client.getDirectMessage
      h.client.getDirectMessage = async (...args) => { if (h.state.deleted) throw failure; return baseline(...args) }
      const request = deleteRequest()
      const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
      await assert.rejects(h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest), (error: unknown) => error instanceof DirectMessageExecutionError && (error.result as { status: string }).status === "uncertain")
      const restarted = new DirectMessageService({ ...h.serviceOptions, planKey: new Uint8Array(32).fill(9) })
      await assert.rejects(restarted.verify(APPLICATION_ID, BOT_ID, request))
      assert.equal(h.calls.filter((call) => call === "delete-message").length, 1)
    } finally { await h.cleanup() }
  }
  const h = await embedHarness()
  try {
    const baseline = h.client.getDirectMessage
    h.client.getDirectMessage = async (...args) => { if (h.state.deleted) throw unknownMessage(); return baseline(...args) }
    const request = deleteRequest()
    const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
    assert.equal((await h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest)).status, "completed")
    assert.equal((await new DirectMessageService({ ...h.serviceOptions, planKey: new Uint8Array(32).fill(9) }).verify(APPLICATION_ID, BOT_ID, request)).status, "verified")
  } finally { await h.cleanup() }
})

test("completed static embed restart recovery rejects every missing own normal-message field", async () => {
  for (const key of ["id", "channel_id", "author", "type", "content", "timestamp", "edited_timestamp", "flags", "attachments", "components", "embeds", "mentions", "mention_roles", "mention_everyone", "pinned", "tts"] as const) {
    const h = await embedHarness()
    try {
      const request = embedRequest()
      const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
      await h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest)
      const changed = { ...h.state.message }
      delete changed[key]
      h.state.message = changed
      const restarted = new DirectMessageService({ ...h.serviceOptions, planKey: new Uint8Array(32).fill(9) })
      await assert.rejects(restarted.verify(APPLICATION_ID, BOT_ID, request))
      await assert.rejects(restarted.execute(APPLICATION_ID, BOT_ID, request, plan.digest))
      assert.equal(h.state.createCalls, 1)
    } finally { await h.cleanup() }
  }
})

test("static embed DM accepts byte-exact whitespace-only send replace preserve read and recovery", async () => {
  const whitespace = " \t\n\r "
  for (const action of ["send", "replace", "preserve"] as const) {
    const h = await embedHarness({ initial: rawEmbedMessage(action === "preserve" ? whitespace : "old content", { embeds: [{ title: "Old title" }] }) })
    try {
      const request = embedRequest(action === "send" ? "send" : "edit", action === "preserve" ? undefined : whitespace)
      const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
      assert.equal(plan.desired.message?.kind === "embeds" && plan.desired.message.content, whitespace)
      await h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest)
      assert.equal(h.state.message.content, whitespace)
      const messageId = action === "send" ? RESULT_MESSAGE_ID : MESSAGE_ID
      const observed = await h.service.get(APPLICATION_ID, BOT_ID, RECIPIENT_ID, CHANNEL_ID, messageId)
      assert.equal(observed.presentation, "static-embeds")
      assert.equal(observed.content, whitespace)
      assert.equal((await h.service.list(APPLICATION_ID, BOT_ID, RECIPIENT_ID, CHANNEL_ID)).messages[0]?.content, whitespace)
      const restarted = new DirectMessageService({ ...h.serviceOptions, planKey: new Uint8Array(32).fill(9) })
      assert.equal((await restarted.verify(APPLICATION_ID, BOT_ID, request)).status, "verified")
      assert.equal((await restarted.execute(APPLICATION_ID, BOT_ID, request, plan.digest)).recovered, true)
      assert.equal(h.state.createCalls + h.state.editCalls, 1)
    } finally { await h.cleanup() }
  }
})

test("static embed DM exact plaintext rejects raw overlength padding and restricted controls before contact", async () => {
  const h = await embedHarness()
  try {
    for (const content of [" ".repeat(2500) + "body" + " ".repeat(2500), "x\u0001y", "x\u007Fy", "\uD800", "https://example.test", "<@&123>", "@here"]) {
      await assert.rejects(h.service.plan(APPLICATION_ID, BOT_ID, embedRequest("send", content)))
      assert.equal(h.state.createCalls, 0)
      assert.equal(h.calls.includes("create-channel"), false)
      assert.equal(h.activity.entries.length, 0)
    }
  } finally { await h.cleanup() }
})

test("rich embed DM intent has a closed distinct layout and preserves edit content semantics", () => {
  for (const content of [undefined, "", "   "]) {
    const raw = { ...editRequest(), message: { kind: "rich-embeds", embeds: [{ imageUrl: "HTTPS://EXAMPLE.test:443/image.png" }], ...(content === undefined ? {} : { content }) } }
    const normalized = normalizeDirectMessageChangeRequest(raw as DirectMessageChangeRequest)
    assert.equal(normalized.action !== "delete" && normalized.message.kind, "rich-embeds")
    const message = (normalized as any).message
    assert.equal(message.layout.version, "guildcontrol-direct-rich-embed-layout.v1")
    assert.equal(message.layout.embeds[0].imageUrl, "https://example.test/image.png")
    assert.equal(message.contentMode, content === undefined || content === "" ? "preserve" : "replace")
  }
  assert.throws(() => normalizeDirectMessageChangeRequest({ ...replyRequest(), message: { kind: "rich-embeds", embeds: [{ title: "Title" }] } } as unknown as DirectMessageChangeRequest))
})

test("static embed DM normalized and witness golden bytes remain unchanged", async () => {
  const rows: unknown[] = []
  for (const action of ["send", "edit", "delete"] as const) {
    const h = await embedHarness({ initial: rawEmbedMessage("old text") })
    try {
      const request = action === "delete" ? deleteRequest() : embedRequest(action, "  exact text  ")
      const plan = await h.service.plan(APPLICATION_ID, BOT_ID, request)
      await h.service.execute(APPLICATION_ID, BOT_ID, request, plan.digest)
      const receipt = await h.base.getDirectMessage("direct-message-change", normalizeDirectMessageChangeRequest(request).operationKeyHash)
      rows.push({normalized:normalizeDirectMessageChangeRequest(request),planDigest:plan.digest,requestDigest:receipt?.requestDigest,nonce:h.state.message.nonce ?? null})
    } finally { await h.cleanup() }
  }
  assert.deepEqual(rows, [{"normalized":{"operationKeyHash":"sha256:46c3e2ede17832d3a2cd5ec3e22c7c144007008ed87740077e42c5c674ba6727","recipientId":"900000000000000003","reviewReason":"operator private reason","acknowledgeExpectedRecipientContact":true,"action":"send","message":{"embeds":[{"authorName":null,"color":null,"description":null,"fields":[],"footerText":null,"timestamp":null,"title":"Private reviewed title"}],"content":"  exact text  ","kind":"embeds","contentMode":"replace"}},"planDigest":"hmac-sha256:85dcf60df4077a8e3f17048dd074747869b2681d03e8b08a544e1ba897efd415","requestDigest":"hmac-sha256:838585b1999db52f8f36287ef24b1104be1a8f67153daf4095c1c0514b4fd56b","nonce":"8ZrNqSczp4PhGw0l6ALXrAFse"},{"normalized":{"operationKeyHash":"sha256:8ebd4987f8a1beceab0783391acb592663b7f15f784030fb6e68eef1a68a403a","recipientId":"900000000000000003","reviewReason":"review exact private edit","action":"edit","channelId":"900000000000000005","message":{"embeds":[{"authorName":null,"color":null,"description":null,"fields":[],"footerText":null,"timestamp":null,"title":"Private reviewed title"}],"content":"  exact text  ","kind":"embeds","contentMode":"replace"},"messageId":"900000000000000006"},"planDigest":"hmac-sha256:fe63b108aa96a956fcd12d5680032cdc6ae2a68b534ef6bb37f283931c209017","requestDigest":"hmac-sha256:aa8fc43beb2ef72f3f20e641e522e4942920ec635fcf74312994dbe3d3be67f6","nonce":null},{"normalized":{"operationKeyHash":"sha256:326eb840736b7bd2d0c6342be868cae26edde565b76af558a5486a7be3d2b0c6","recipientId":"900000000000000003","reviewReason":"review irreversible private deletion","acknowledgeIrreversibleDeletion":true,"action":"delete","channelId":"900000000000000005","messageId":"900000000000000006"},"planDigest":"hmac-sha256:29cc4688379c070d27a6d7d3fcd5a09b615af06c134ebc9b5d4e12210aad10f9","requestDigest":"hmac-sha256:048fd9af1cb27dbb305e3e66803780e008aaacf65886d6508b627ef0b39f051f","nonce":null}])
})


function richRequest(action: "send" | "edit" = "send", embeds: unknown[] = [{title:"Rich title",titleUrl:"https://example.test/title",authorName:"Rich author",authorUrl:"https://example.test/author",authorIconUrl:"https://example.test/icon",imageUrl:"https://example.test/image",thumbnailUrl:"https://example.test/thumb"}], content?: string): DirectMessageChangeRequest {
  return {...(action === "send" ? sendRequest() : editRequest()),message:{kind:"rich-embeds",embeds,...(content === undefined ? {} : {content})}} as DirectMessageChangeRequest
}
async function richHarness(options: Parameters<typeof embedHarness>[0] = {}) {
  const h = await embedHarness(options)
  h.client.createDirectRichEmbedMessage = h.client.createDirectEmbedMessage!
  h.client.editDirectRichEmbedMessage = h.client.editDirectEmbedMessage!
  return h
}

test("rich embed DM send compiles every selector, captures disclosure review, and accepts independent provider enrichment", async () => {
 const h = await richHarness()
 try {
  const request = richRequest("send",undefined,"  reviewed rich caption  ")
  h.state.response = message => ({...message,embeds:message.embeds!.map(embed => ({...(embed as object),type:"rich",image:{...(embed as any).image,proxy_url:"https://proxy.example.test/first",width:0}})) as never})
  h.state.readback = message => ({...message,embeds:message.embeds!.map(embed => ({...(embed as object),type:"rich",flags:16,image:{...(embed as any).image,proxy_url:"https://proxy.example.test/second",height:100,flags:32}})) as never})
  const plan = await h.service.plan(APPLICATION_ID,BOT_ID,request)
  assert.equal(plan.desired.message?.kind,"rich-embeds"); assert.equal(plan.desired.linkUrls.length,5); assert.deepEqual(plan.desired.linkOrigins,[])
  assert.ok(plan.warnings.some(value=>/Discord.*fetch|fetch.*Discord/u.test(value)))
  assert.equal((await h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest)).status,"completed")
  assert.equal(h.state.createCalls,1)
  const wire = h.state.message.embeds![0] as any
  assert.equal(wire.url,"https://example.test/title"); assert.equal(wire.author.url,"https://example.test/author"); assert.equal(wire.author.icon_url,"https://example.test/icon"); assert.equal(wire.image.url,"https://example.test/image"); assert.equal(wire.thumbnail.url,"https://example.test/thumb")
  const view = await h.service.get(APPLICATION_ID,BOT_ID,RECIPIENT_ID,CHANNEL_ID,RESULT_MESSAGE_ID)
  assert.equal(view.presentation,"rich-embeds"); assert.equal(view.richEmbed?.observations[0]?.flags.present,true); assert.doesNotMatch(JSON.stringify(view),/proxy\.example/u)
  assert.equal((await h.service.verify(APPLICATION_ID,BOT_ID,request)).status,"verified")
  const restarted = new DirectMessageService({...h.serviceOptions,planKey:new Uint8Array(32).fill(17)})
  assert.equal((await restarted.execute(APPLICATION_ID,BOT_ID,request,plan.digest)).recovered,true)
  const receipt = await h.base.getDirectMessage("direct-message-change",normalizeDirectMessageChangeRequest(request).operationKeyHash)
  assert.equal(receipt?.messageFormat,"rich-embeds"); assert.doesNotMatch(JSON.stringify([h.activity.entries,receipt]),/https:|Rich title|Rich author|reviewed rich caption|proxy/)
 } finally {await h.cleanup()}
})

test("rich embed DM replacement starts from known text static or rich and can finish as static without changing lifecycle", async () => {
 for (const initial of [rawEmbedMessage("  old text  ",{embeds:[]}),rawEmbedMessage("  old text  "),rawEmbedMessage("  old text  ",{embeds:[{image:{url:"https://example.test/old"}}] as never})]) {
  const h = await richHarness({initial})
  try {
   const request = richRequest("edit",[{title:"Replacement static only"}],"")
   const plan = await h.service.plan(APPLICATION_ID,BOT_ID,request)
   assert.equal(plan.desired.message?.kind === "rich-embeds" && plan.desired.message.content,"  old text  ")
   await h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest)
   assert.deepEqual(h.state.message.embeds,[{title:"Replacement static only"}]);assert.equal(h.state.message.content,"  old text  ")
   const current=await h.service.get(APPLICATION_ID,BOT_ID,RECIPIENT_ID,CHANNEL_ID,MESSAGE_ID)
   assert.equal(current.presentation,"static-embeds");assert.equal(Object.hasOwn(current,"richEmbed"),false)
   assert.equal((await h.service.verify(APPLICATION_ID,BOT_ID,request)).status,"verified")
   assert.equal((await new DirectMessageService({...h.serviceOptions,planKey:new Uint8Array(32).fill(18)}).execute(APPLICATION_ID,BOT_ID,request,plan.digest)).recovered,true)
   assert.equal((await h.base.getDirectMessage("direct-message-change",normalizeDirectMessageChangeRequest(request).operationKeyHash))?.messageFormat,"rich-embeds")
  }finally{await h.cleanup()}
 }
})

test("rich embed DM full replacement preserves exact reply and whitespace while no-op stays record-free", async () => {
 for (const content of [undefined,"","   "]) {
  const initial=rawEmbedMessage("old",{embeds:[{image:{url:"https://example.test/old"}}] as never,type:DISCORD_MESSAGE_TYPES.reply,message_reference:{message_id:RESULT_MESSAGE_ID,channel_id:CHANNEL_ID,type:DISCORD_MESSAGE_REFERENCE_TYPES.default}})
  const h=await richHarness({initial})
  try {
   const request=richRequest("edit",[{thumbnailUrl:"https://example.test/new"}],content),plan=await h.service.plan(APPLICATION_ID,BOT_ID,request)
   await h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest)
   assert.equal(h.state.message.content,content ? content : "old");assert.deepEqual(h.state.message.embeds,[{thumbnail:{url:"https://example.test/new"}}]);assert.deepEqual(h.state.message.message_reference,initial.message_reference)
   assert.equal((await h.service.verify(APPLICATION_ID,BOT_ID,request)).status,"verified")
  }finally{await h.cleanup()}
 }
 const h=await richHarness({initial:rawEmbedMessage("same",{embeds:[{title:"Same"}]})})
 try {const request=richRequest("edit",[{title:"Same"}],"same"),plan=await h.service.plan(APPLICATION_ID,BOT_ID,request);assert.equal(plan.writeRequired,false);assert.equal((await h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest)).status,"already-current");assert.equal(h.activity.entries.length,0);assert.equal(h.state.editCalls,0);assert.equal(await h.base.getDirectMessage("direct-message-change",normalizeDirectMessageChangeRequest(request).operationKeyHash) ?? null,null)}finally{await h.cleanup()}
})

test("rich embed DM before witness binds provider metadata and both staged pending reviews", async () => {
 for(const stage of ["before-execute","reserved","channel-ready"]){
  const initial=rawEmbedMessage("old",{embeds:[{image:{url:"https://example.test/old",proxy_url:"https://proxy.example.test/old",width:0}}] as never}),h=await richHarness({initial})
  try {
   let identityChanged=false;const user=h.client.getCurrentUser;h.client.getCurrentUser=async (...args)=>identityChanged?{id:RECIPIENT_ID,bot:true,username:"recipient"}:user(...args)
   const request=richRequest(stage==="channel-ready"?"send":"edit"),plan=await h.service.plan(APPLICATION_ID,BOT_ID,request)
   const mutate=()=>{if(stage==="channel-ready")identityChanged=true;else (h.state.message.embeds![0] as any).image.proxy_url="https://proxy.example.test/changed"}
   if(stage==="before-execute")mutate();else{const append=h.activity.append.bind(h.activity);h.activity.append=async entry=>{await append(entry);if("stage" in entry&&entry.stage===stage)mutate()}}
   await assert.rejects(h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest));assert.equal(h.state.createCalls+h.state.editCalls,0)
  }finally{await h.cleanup()}
 }
})

test("rich embed DM response and GET independently reject authored or complete-envelope contradictions without rescue", async () => {
 const mutations:Array<(message:DiscordMessage)=>DiscordMessage>=[
  message=>({...message,embeds:[{image:{url:"https://example.test/wrong",proxy_url:"https://example.test/image"}}] as never}),
  message=>({...message,embeds:[{image:{proxy_url:"https://example.test/image"}}] as never}),
  message=>({...message,embeds:[{image:{url:"https://example.test/image",width:null}}] as never}),
  message=>({...message,flags:4}),message=>({...message,tts:true}),message=>({...message,pinned:true}),message=>({...message,mention_everyone:true}),
  message=>{const raw={...message};delete raw.attachments;return raw},message=>({...message,author:{id:RECIPIENT_ID,bot:false,username:"recipient"}}),
 ]
 for(const stage of ["response","readback"] as const)for(const mutate of mutations){const h=await richHarness();try{h.state[stage]=mutate;const request=richRequest("send",[{imageUrl:"https://example.test/image"}]),plan=await h.service.plan(APPLICATION_ID,BOT_ID,request);await assert.rejects(h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest),error=>error instanceof DirectMessageExecutionError&&(error.result as any).status==="uncertain");assert.equal(h.state.createCalls,1);assert.equal(h.calls.filter(value=>value==="create-channel").length,1)}finally{await h.cleanup()}}
})

test("rich embed DM scope ownership and same old-static conversion gates refuse before reservation", async () => {
 for(const action of ["send","edit"] as const){const h=await richHarness();try{const denied=new DirectMessageService({...h.serviceOptions,policy:policy({audit:true})});await assert.rejects(denied.plan(APPLICATION_ID,BOT_ID,richRequest(action)),PolicyError);assert.equal(h.calls.length,0)}finally{await h.cleanup()}}
 for(const patch of [{author:{id:RECIPIENT_ID,bot:false}},{attachments:[{id:MESSAGE_ID}]},{components:[{type:1}]},{reactions:[{}]},{pinned:true},{flags:64}]){const h=await richHarness({initial:rawEmbedMessage("old",patch as never)});try{await assert.rejects(h.service.plan(APPLICATION_ID,BOT_ID,richRequest("edit")));assert.equal(h.state.editCalls,0);assert.equal(h.activity.entries.length,0)}finally{await h.cleanup()}}
 const h=await richHarness({initial:rawEmbedMessage("old",{embeds:[{image:{url:"https://example.test/old"}}] as never})});try{await assert.rejects(h.service.plan(APPLICATION_ID,BOT_ID,embedRequest("edit")),DirectMessageEvidenceError)}finally{await h.cleanup()}
})

test("rich embed DM captures request ports and options before awaits without invoking getters", async () => {
 let callbacks=0
 const h=await richHarness()
 try{
  const raw=richRequest() as any
  for(const value of [new Proxy(raw,{get(){callbacks++;return undefined}}),Object.defineProperty({...raw},"message",{enumerable:true,get(){callbacks++;return raw.message}}),{...raw,message:Object.defineProperty({...raw.message},"embeds",{enumerable:true,get(){callbacks++;return[]}})},Object.create(raw)])await assert.rejects(h.service.plan(APPLICATION_ID,BOT_ID,value))
  await assert.rejects(h.service.plan(APPLICATION_ID,BOT_ID,raw,Object.defineProperty({},"signal",{enumerable:true,get(){callbacks++;return undefined}})))
  const port=h.client.createDirectRichEmbedMessage!;for(const field of ["name","length","bind"])Object.defineProperty(port,field,{configurable:true,get(){callbacks++;return undefined}})
  const plan=await h.service.plan(APPLICATION_ID,BOT_ID,raw),original=h.client.getCurrentApplication;let release!:()=>void,entered!:()=>void;const enteredPromise=new Promise<void>(resolve=>{entered=resolve}),gate=new Promise<void>(resolve=>{release=resolve})
  h.client.getCurrentApplication=async (...args)=>{entered();await gate;return original(...args)}
  const executing=h.service.execute(APPLICATION_ID,BOT_ID,raw,plan.digest);await enteredPromise
  raw.message.embeds[0].imageUrl="https://changed.example.test/image";h.client.createDirectRichEmbedMessage=async()=>{throw new Error("Replaced selected callback")};release()
  await executing;assert.equal((h.state.message.embeds![0] as any).image.url,"https://example.test/image");assert.equal(callbacks,0)
 }finally{await h.cleanup()}
})


test("rich embed DM preflight callback failures never escape raw private error objects", async () => {
 let callbacks=0
 for(const failure of [new Error("PRIVATE_RICH_CALLBACK https://private.example.test/path"),new Proxy({},{get(){callbacks++;throw new Error("PRIVATE_RICH_CALLBACK")}}),Object.defineProperty(new DiscordApiError({message:"PRIVATE_RICH_CALLBACK",method:"GET",route:"/private/route",status:403}),"message",{get(){callbacks++;return "PRIVATE_RICH_CALLBACK"}})]) {
  const h=await richHarness()
  try {h.client.getCurrentApplication=async()=>{throw failure};await assert.rejects(h.service.plan(APPLICATION_ID,BOT_ID,richRequest()),error=>{assert.notEqual(error,failure);assert.ok(error instanceof Error);assert.doesNotMatch(String(error)+JSON.stringify(error),/PRIVATE_RICH_CALLBACK|private\.example/);assert.equal(Object.hasOwn(error,"cause"),false);return true});assert.equal(callbacks,0);assert.equal(h.state.createCalls,0)}finally{await h.cleanup()}
 }
})

test("rich embed DM local journal failures sanitize opaque prototype traps without callbacks", async () => {
 let callbacks=0
 const failure=new Proxy({},{getPrototypeOf(){callbacks++;throw new Error("PRIVATE_RICH_JOURNAL")},get(){callbacks++;throw new Error("PRIVATE_RICH_JOURNAL")}})
 const activity=new SelectiveActivityStore(()=>{throw failure}),h=await richHarness({activityStore:activity})
 try {const request=richRequest(),plan=await h.service.plan(APPLICATION_ID,BOT_ID,request);await assert.rejects(h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest),error=>{assert.ok(error instanceof DirectMessageExecutionError);assert.doesNotMatch(String(error)+JSON.stringify(error),/PRIVATE_RICH_JOURNAL/);return true});assert.equal(callbacks,0);assert.equal(h.state.createCalls,0)}finally{await h.cleanup()}
})

test("rich embed DM request-local capture remains isolated from concurrent legacy planning and execution", async () => {
 const h=await richHarness()
 try {
  let entered!:()=>void,release!:()=>void,first=true;const ready=new Promise<void>(resolve=>{entered=resolve}),gate=new Promise<void>(resolve=>{release=resolve}),original=h.client.getCurrentApplication
  h.client.getCurrentApplication=async(...args)=>{if(first){first=false;entered();await gate}return original(...args)}
  const rich=h.service.plan(APPLICATION_ID,BOT_ID,richRequest());await ready
  const legacy=embedRequest(),legacyPlan=await h.service.plan(APPLICATION_ID,BOT_ID,legacy)
  assert.equal(legacyPlan.desired.message?.kind,"embeds")
  await h.service.execute(APPLICATION_ID,BOT_ID,legacy,legacyPlan.digest)
  release();const richPlan=await rich;assert.equal(richPlan.desired.message?.kind,"rich-embeds");assert.equal(richPlan.desired.linkUrls.length,5)
  assert.equal(h.state.createCalls,1);assert.equal(h.state.message.embeds?.some((row:any)=>Object.hasOwn(row,"image")),false)
 }finally{await h.cleanup()}
})

test("rich embed DM deletion retains its own digest and exact unknown-message absence after restart", async () => {
 const h=await richHarness({initial:rawEmbedMessage("old",{embeds:[{image:{url:"https://example.test/delete",proxy_url:"https://proxy.example.test/delete"}}] as never})})
 try {
  const request=deleteRequest(),plan=await h.service.plan(APPLICATION_ID,BOT_ID,request)
  await h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest)
  const receipt=await h.base.getDirectMessage("direct-message-change",normalizeDirectMessageChangeRequest(request).operationKeyHash)
  assert.equal(receipt?.messageFormat,null)
  const restarted=new DirectMessageService({...h.serviceOptions,planKey:new Uint8Array(32).fill(23)})
  assert.equal((await restarted.verify(APPLICATION_ID,BOT_ID,request)).status,"verified")
  assert.equal((await restarted.execute(APPLICATION_ID,BOT_ID,request,plan.digest)).recovered,true)
  const original=h.client.getDirectMessage
  for(const error of [new DiscordApiError({status:404,code:10003,method:"GET",route:"/private",message:"Private unknown channel"}),new DiscordApiError({status:404,method:"GET",route:"/private",message:"Private generic missing"}),new DiscordApiError({status:403,code:50013,method:"GET",route:"/private",message:"Private forbidden"})]){h.client.getDirectMessage=async()=>{throw error};await assert.rejects(restarted.verify(APPLICATION_ID,BOT_ID,request))}
  h.client.getDirectMessage=original
  const changed={...request,messageId:RESULT_MESSAGE_ID} as DirectMessageChangeRequest
  assert.equal((await restarted.verify(APPLICATION_ID,BOT_ID,changed)).reason,"request-mismatch")
  assert.doesNotMatch(JSON.stringify([receipt,h.activity.entries]),/https:|proxy|old/)
 }finally{await h.cleanup()}
})

test("rich embed DM LAST receipt ownership and cancellation prevent message dispatch at every pending stage", async () => {
 for(const stage of ["reserved","channel-ready"] as const)for(const mode of ["ownership","cancel"] as const){let current="";const abort=new AbortController();let callbacks=0;const activity=new SelectiveActivityStore(entry=>{if("stage" in entry)current=entry.stage;return false}),h=await richHarness({activityStore:activity,store:base=>wrappedOperationStore(base,{async getDirectMessage(kind,hash){const receipt=await base.getDirectMessage(kind,hash);if(receipt&&current===stage){if(mode==="cancel")abort.abort(new Proxy({},{get(){callbacks++;throw new Error("PRIVATE_RICH_ABORT")}}));else return {...receipt,timestamp:"2026-08-26T00:00:00.000Z"}}return receipt}})})
  try{const request=richRequest(),plan=await h.service.plan(APPLICATION_ID,BOT_ID,request);await assert.rejects(h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest,{signal:abort.signal}),DirectMessageExecutionError);assert.equal(h.state.createCalls,0);assert.equal(h.calls.filter(value=>value==="create-channel").length,stage==="reserved"?0:1);assert.equal(callbacks,0);assert.doesNotMatch(JSON.stringify(h.activity.entries),/PRIVATE_RICH_ABORT|https:/)}finally{await h.cleanup()}
 }
})


test("rich embed DM actual child processes recover completed and uncertain receipts without replay using real coordination", async () => {
 const directory=await mkdtemp(join(tmpdir(),"guildcontrol-rich-dm-process-"))
 try {
  const source=await readFile(new URL(import.meta.url),"utf8"),prefix=source.slice(0,source.indexOf('test("direct-message requests')),
    embedHelpers=source.slice(source.indexOf("function rawEmbedMessage("),source.indexOf('test("static embed DM send preserves')),
    richHelpers=source.slice(source.indexOf("function richRequest("),source.indexOf('test("rich embed DM send compiles'))
  const src=new URL("../src/",import.meta.url).href
  const workerSource=(prefix+embedHelpers+richHelpers).replaceAll('"../src/','"'+src).replace('"./config-fixture.js"',JSON.stringify(new URL("./config-fixture.js",import.meta.url).href))+`
const {JsonlActivityLog}=await import(${JSON.stringify(new URL("../src/activity-log.js",import.meta.url).href)})
const {FileWriteCoordinator}=await import(${JSON.stringify(new URL("../src/write-coordination.js",import.meta.url).href)})
const [root,phase,action,outcome]=process.argv.slice(2)
let forbidden=0;globalThis.fetch=async()=>{forbidden++;throw new Error("Unexpected worker network")}
const operationFile=join(root,"operations.json"),activityFile=join(root,"activity.jsonl"),providerFile=join(root,"synthetic-provider.json"),planFile=join(root,"synthetic-plan.json")
const h=await richHarness({initial:rawEmbedMessage("retained process text",{embeds:[{image:{url:"https://process.example.test/old",proxy_url:"https://proxy.example.test/old",width:0}}]})})
try {
 if(phase==="recover"){const saved=JSON.parse(await readFile(providerFile,"utf8"));h.state.message=saved.message;h.state.deleted=saved.deleted}
 const store=new FileOperationStore(operationFile),activity=new JsonlActivityLog(activityFile),coordinator=new FileWriteCoordinator(join(root,"coordination"),store)
 const service=new DirectMessageService({...h.serviceOptions,activityStore:activity,operationStore:store,writeCoordinator:coordinator,planKey:new Uint8Array(32).fill(phase==="write"?3:27)})
 const request=action==="delete"?deleteRequest():richRequest(action,action==="edit"?[{title:"Recovered static bridge"}]:[{imageUrl:"https://process.example.test/new"}],"process exact text")
 let status,recovered=false
 if(phase==="write"){
  if(outcome==="uncertain"){
   const read=h.client.getDirectMessage
   h.client.getDirectMessage=async(...args)=>{if(h.state.createCalls+h.state.editCalls>0||h.state.deleted)throw new Error("PRIVATE_PROCESS_READBACK");return read(...args)}
  }
  const plan=await service.plan(APPLICATION_ID,BOT_ID,request)
  await writeFile(planFile,JSON.stringify({digest:plan.digest}),{mode:0o600})
  try{status=(await service.execute(APPLICATION_ID,BOT_ID,request,plan.digest)).status}catch(error){assert.equal(outcome,"uncertain");assert.ok(error instanceof WriteCoordinationQuarantinedError);status="uncertain"}
  assert.equal(status,outcome==="uncertain"?"uncertain":"completed")
  await writeFile(providerFile,JSON.stringify({message:h.state.message,deleted:h.state.deleted}),{mode:0o600})
 } else {
  const saved=JSON.parse(await readFile(planFile,"utf8")),verified=await service.verify(APPLICATION_ID,BOT_ID,request);assert.equal(verified.status,"verified")
  if(outcome==="completed"){const result=await service.execute(APPLICATION_ID,BOT_ID,request,saved.digest);assert.equal(result.recovered,true);recovered=true}
  else {await assert.rejects(service.execute(APPLICATION_ID,BOT_ID,request,saved.digest),DirectMessageOperationConflictError);const claims=await coordinator.list();assert.equal(claims.claims.length,1);assert.equal(claims.claims[0].state,"review-required");assert.equal(claims.claims[0].receiptState,"uncertain");const fresh={...richRequest(),operationKey:"fresh-restart-operation"};const next=await service.plan(APPLICATION_ID,BOT_ID,fresh);await assert.rejects(service.execute(APPLICATION_ID,BOT_ID,fresh,next.digest),WriteCoordinationQuarantinedError);status="verified-with-quarantine"}
  assert.equal(h.state.createCalls+h.state.editCalls,0);assert.equal(h.calls.filter(value=>value==="delete-message").length,0)
 }
 const receipt=await store.getDirectMessage("direct-message-change",normalizeDirectMessageChangeRequest(request).operationKeyHash)
 assert.equal(receipt.messageFormat,action==="delete"?null:"rich-embeds")
 if(outcome==="completed")assert.equal((await coordinator.list()).claims.length,0)
 const durable=[await readFile(activityFile,"utf8")]
 async function scan(path){for(const entry of await readdir(path,{withFileTypes:true})){if(entry.isDirectory())await scan(join(path,entry.name));else durable.push(await readFile(join(path,entry.name),"utf8"))}}
 await scan(operationFile);await scan(join(root,"coordination"));assert.doesNotMatch(durable.join(""),/https:|process exact text|retained process text|Recovered static bridge|PRIVATE_PROCESS_READBACK|Connector Profile|operator private reason/)
 assert.equal(forbidden,0);console.log("WORKER_RESULT="+JSON.stringify({pid:process.pid,phase,action,outcome,status,recovered,createCalls:h.state.createCalls,editCalls:h.state.editCalls,forbidden}))
}finally{await h.cleanup()}
`
  const worker=join(directory,"worker.mts");await writeFile(worker,workerSource,{mode:0o600})
  for(const action of ["send","edit","delete"])for(const outcome of ["completed","uncertain"]){const root=join(directory,action+"-"+outcome);await import("node:fs/promises").then(fs=>fs.mkdir(root,{mode:0o700}));const rows:any[]=[]
   for(const phase of ["write","recover"]){const child=spawnSync(process.execPath,["--import","tsx",worker,root,phase,action,outcome],{encoding:"utf8",timeout:30_000});assert.equal(child.status,0,child.stderr+child.stdout);const line=child.stdout.split("\n").find(value=>value.startsWith("WORKER_RESULT="));assert.ok(line);rows.push(JSON.parse(line.slice("WORKER_RESULT=".length)))}
   assert.notEqual(rows[0].pid,rows[1].pid);assert.equal(rows[1].forbidden,0);assert.equal(rows[1].createCalls+rows[1].editCalls,0)
  }
 }finally{await rm(directory,{recursive:true,force:true})}
})


test("rich embed DM actual native POST and PATCH enforce every destination, strict200 and one dispatch", async () => {
 for(const action of ["send","edit"] as const)for(const status of [200,201,403]){
  const h=await richHarness({initial:rawEmbedMessage("old")});let calls=0,sleeps=0
  try{
   const native=new DiscordClient({token:TOKEN,maxRetries:3,sleep:async()=>{sleeps++;throw new Error("No retry")},fetchImplementation:async(input,init)=>{
    calls++;assert.equal(String(input),`https://discord.com/api/v10/channels/${CHANNEL_ID}/messages${action==="edit"?"/"+MESSAGE_ID:""}`);assert.equal(init?.method,action==="send"?"POST":"PATCH");assert.equal(init?.redirect,"error")
    const body=JSON.parse(String(init?.body));assert.deepEqual(body.allowed_mentions,{parse:[],replied_user:false,roles:[],users:[]});assert.equal(Object.hasOwn(body,"flags"),false);assert.equal(Object.hasOwn(body,"tts"),false);assert.equal(Object.hasOwn(body,"message_reference"),false)
    const embed=body.embeds[0];assert.equal(embed.url,"https://example.test/title");assert.equal(embed.author.url,"https://example.test/author");assert.equal(embed.author.icon_url,"https://example.test/icon");assert.equal(embed.image.url,"https://example.test/image");assert.equal(embed.thumbnail.url,"https://example.test/thumb")
    if(status===403)return new Response(JSON.stringify({code:50013,message:"PRIVATE_RICH_PROVIDER"}),{status})
    h.state.message=rawEmbedMessage(body.content??"",{id:action==="send"?RESULT_MESSAGE_ID:MESSAGE_ID,embeds:body.embeds,...(action==="send"?{nonce:body.nonce}:{})})
    return new Response(JSON.stringify(h.state.message),{status})
   }})
   h.client.createDirectRichEmbedMessage=(...args)=>native.createDirectRichEmbedMessage(...args);h.client.editDirectRichEmbedMessage=(...args)=>native.editDirectRichEmbedMessage(...args)
   const request=richRequest(action,undefined,"actual native caption"),plan=await h.service.plan(APPLICATION_ID,BOT_ID,request)
   if(status===200)assert.equal((await h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest)).status,"completed")
   else await assert.rejects(h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest),error=>{assert.ok(error instanceof DirectMessageExecutionError);assert.equal((error.result as any).status,status===403?"failed":"uncertain");assert.doesNotMatch(String(error)+JSON.stringify(error),/PRIVATE_RICH_PROVIDER/);return true})
   assert.equal(calls,1);assert.equal(sleeps,0)
  }finally{await h.cleanup()}
 }
})

test("rich embed DM complete wire byte budget includes caption and controls before Discord contact", async () => {
 const h=await richHarness()
 try{const url="https://example.test/"+"x".repeat(1940),embeds=Array.from({length:8},()=>({titleUrl:url,authorName:"A",authorUrl:url,authorIconUrl:url,imageUrl:url})),request=richRequest("send",embeds,"\\".repeat(2000));await assert.rejects(h.service.plan(APPLICATION_ID,BOT_ID,request),/complete request.*byte bound/u);assert.equal(h.calls.length,0);assert.equal(h.activity.entries.length,0)}finally{await h.cleanup()}
})

test("rich embed DM nested public legacy work receives a separate context", async () => {
 const h=await richHarness();let nested=false
 try {const read=h.client.getCurrentApplication;h.client.getCurrentApplication=async(...args)=>{if(!nested){nested=true;const legacy=await h.service.plan(APPLICATION_ID,BOT_ID,embedRequest());assert.equal(legacy.desired.message?.kind,"embeds")}return read(...args)};assert.equal((await h.service.plan(APPLICATION_ID,BOT_ID,richRequest())).desired.message?.kind,"rich-embeds");assert.equal(h.state.createCalls,0)}finally{await h.cleanup()}
})

test("rich embed DM exceptional error options refuse inherited selectors without callbacks", async () => {
 let callbacks=0
 const h=await richHarness()
 try {
  const failure=apiError(403);let refusal:unknown
  h.client.getCurrentApplication=async()=>{Object.defineProperty(Object.prototype,"code",{configurable:true,get(){callbacks++;throw new Error("PRIVATE_RICH_INHERITED_CODE")}});throw failure}
  try{await h.service.plan(APPLICATION_ID,BOT_ID,richRequest())}catch(error){refusal=error}finally{delete (Object.prototype as any).code}
  assert.equal(callbacks,0);assert.ok(refusal instanceof Error);assert.doesNotMatch(String(refusal)+JSON.stringify(refusal),/PRIVATE_RICH_INHERITED_CODE/)
 }finally{delete (Object.prototype as any).code;await h.cleanup()}
})

test("rich embed DM inherited aborted options refuse without callbacks",async()=>{
 let callbacks=0
 const stopped=await richHarness(),controller=new AbortController();controller.abort()
 try{
  Object.defineProperty(Object.prototype,"signal",{configurable:true,get(){callbacks++;return controller.signal}})
  let refusal:unknown;try{await stopped.service.plan(APPLICATION_ID,BOT_ID,richRequest(),{})}catch(error){refusal=error}finally{delete (Object.prototype as any).signal}
  assert.ok(refusal instanceof Error);assert.deepEqual(stopped.calls,[]);assert.equal(callbacks,0)
 }finally{delete (Object.prototype as any).signal;await stopped.cleanup()}
})


test("rich embed DM and captured deletion require a primitive digest before callbacks or evidence", async () => {
 for(const request of [richRequest(),deleteRequest()]){const h=await richHarness();let callbacks=0;try{const plan=await h.service.plan(APPLICATION_ID,BOT_ID,request),before=h.calls.length;for(const digest of [{toString(){callbacks++;return plan.digest},toJSON(){callbacks++;return "PRIVATE_RICH_DIGEST"}},new Proxy({},{get(){callbacks++;throw new Error("PRIVATE_RICH_DIGEST")}})]){await assert.rejects(h.service.execute(APPLICATION_ID,BOT_ID,request,digest as never),error=>{assert.equal(callbacks,0);assert.ok(error instanceof RangeError);assert.doesNotMatch(String(error)+JSON.stringify(error),/PRIVATE_RICH_DIGEST/);return true});assert.equal(h.calls.length,before);assert.equal(h.activity.entries.length,0)}}finally{await h.cleanup()}}
})

test("rich embed DM required selected ports refuse before evidence or any reservation", async () => {
 for(const port of ["getDirectMessage","getDirectMessageChannel","getCurrentApplication","getCurrentUser","getDirectMessageUser","createDirectMessageChannel","createDirectRichEmbedMessage"]){const h=await richHarness();try{delete (h.client as unknown as Record<string,unknown>)[port];await assert.rejects(h.service.plan(APPLICATION_ID,BOT_ID,richRequest()),DirectMessageEvidenceError);assert.equal(h.calls.length,0);assert.equal(h.activity.entries.length,0);assert.equal(h.state.createCalls,0)}finally{await h.cleanup()}}
 const h=await richHarness();try{delete h.client.createDirectRichEmbedMessage;delete h.client.editDirectRichEmbedMessage;assert.equal((await h.service.get(APPLICATION_ID,BOT_ID,RECIPIENT_ID,CHANNEL_ID,MESSAGE_ID)).presentation,"static-embeds");assert.equal((await h.service.list(APPLICATION_ID,BOT_ID,RECIPIENT_ID,CHANNEL_ID)).messages.length,1)}finally{await h.cleanup()}
})

test("rich embed DM recognized reads require complete pinned application binding without widening old static reads", async () => {
 for(const rich of [false,true])for(const method of ["get","list"] as const){const h=await richHarness({initial:rawEmbedMessage("old",rich?{embeds:[{image:{url:"https://example.test/read"}}] as never}:{})});try{h.client.getCurrentApplication=async()=>({id:APPLICATION_ID,name:"Private Application",description:"private"});const read=()=>method==="get"?h.service.get(APPLICATION_ID,BOT_ID,RECIPIENT_ID,CHANNEL_ID,MESSAGE_ID):h.service.list(APPLICATION_ID,BOT_ID,RECIPIENT_ID,CHANNEL_ID);if(rich)await assert.rejects(read(),DirectMessageEvidenceError);else assert.ok(await read())}finally{await h.cleanup()}}
})

test("rich embed DM rechecks real action scope after LAST receipt awaits before dispatch", async () => {
 for(const action of ["send","edit","delete"] as const){const h=await richHarness({initial:rawEmbedMessage("old",{embeds:[{image:{url:"https://example.test/current"}}] as never})});let revoked=false
  try{const config=loadFixtureConfig({token:TOKEN,capabilities:{directMessageAudit:true,directMessageDelivery:true,directMessageEditing:true,directMessageDeletion:true},scopes:{directMessageUserIds:[RECIPIENT_ID]}}),scoped=new ScopePolicy(config),store=wrappedOperationStore(h.base,{async getDirectMessage(kind,hash){const receipt=await h.base.getDirectMessage(kind,hash);if(receipt?.stage===(action==="send"?"channel-ready":"reserved")){(config.directMessageUserIds as Set<string>).clear();revoked=true}return receipt}}),service=new DirectMessageService({...h.serviceOptions,policy:scoped,operationStore:store}),request=action==="delete"?deleteRequest():richRequest(action),plan=await service.plan(APPLICATION_ID,BOT_ID,request)
   await assert.rejects(service.execute(APPLICATION_ID,BOT_ID,request,plan.digest));assert.equal(revoked,true);assert.equal(h.state.createCalls+h.state.editCalls,0);assert.equal(h.calls.includes("delete-message"),false)
  }finally{await h.cleanup()}
 }
})

test("rich embed DM early journal and coordinator failures never forward callback error objects", async () => {
 const failures:unknown[]=[new Error("PRIVATE_RICH_JOURNAL_PATH https://private.example.test/journal"),new DirectMessageExecutionError("PRIVATE_RICH_JOURNAL_PATH",{url:"https://private.example.test/journal"}),new DirectMessagePlanChangedError("PRIVATE_RICH_JOURNAL_PATH","PRIVATE_RICH_JOURNAL_PATH"),new DirectMessageOperationConflictError({url:"https://private.example.test/journal"}),new WriteCoordinationQuarantinedError("PRIVATE_RICH_JOURNAL_PATH")]
 let callbacks=0;failures.push(new Proxy({},{getPrototypeOf(){callbacks++;throw new Error("PRIVATE_RICH_JOURNAL_PATH")},get(){callbacks++;throw new Error("PRIVATE_RICH_JOURNAL_PATH")}}))
 for(const point of ["get","reserve","coordinator","random"] as const)for(const failure of failures){const h=await richHarness({store:base=>wrappedOperationStore(base,point==="get"?{async getDirectMessage(){throw failure}}:point==="reserve"?{async reserveDirectMessage(){throw failure}}:{})})
  try{const service=new DirectMessageService({...h.serviceOptions,...(point==="coordinator"?{writeCoordinator:{async run(){throw failure}}}:{}),...(point==="random"?{randomId:()=>{throw failure}}:{})}),request=richRequest(),plan=await service.plan(APPLICATION_ID,BOT_ID,request);await assert.rejects(service.execute(APPLICATION_ID,BOT_ID,request,plan.digest),error=>{assert.notEqual(error,failure);assert.ok(error instanceof Error);assert.doesNotMatch(String(error)+JSON.stringify(error),/PRIVATE_RICH_JOURNAL_PATH|private\.example/);assert.equal(Object.hasOwn(error,"cause"),false);return true});assert.equal(h.state.createCalls,0);assert.equal(h.activity.entries.length,0);assert.equal(await h.base.getDirectMessage("direct-message-change",normalizeDirectMessageChangeRequest(request).operationKeyHash),undefined);assert.equal(callbacks,0)}finally{await h.cleanup()}
 }
})


test("rich embed DM preserves fixed anti-spam classification and refuses replayed admitted errors", async () => {
 const h=await richHarness()
 try {const request=richRequest(),plan=await h.service.plan(APPLICATION_ID,BOT_ID,request);await h.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest);const next={...richRequest(),operationKey:"second-rich-operation"} as DirectMessageChangeRequest,nextPlan=await h.service.plan(APPLICATION_ID,BOT_ID,next);await assert.rejects(h.service.execute(APPLICATION_ID,BOT_ID,next,nextPlan.digest),InteractionRateLimitError);assert.equal(h.state.createCalls,1)}finally{await h.cleanup()}
 const first=await richHarness();let failure:unknown
 try{const request=richRequest(),plan=await first.service.plan(APPLICATION_ID,BOT_ID,request);try{await first.service.execute(APPLICATION_ID,BOT_ID,request,"hmac-sha256:"+"0".repeat(64))}catch(error){failure=error};assert.ok(failure instanceof DirectMessagePlanChangedError);assert.equal(Object.isFrozen(failure),true);assert.throws(()=>Object.assign(failure as object,{expectedDigest:"PRIVATE_REPLAYED_ERROR",extra:"https://private.example.test/replay"}),TypeError);assert.ok(plan.digest)}finally{await first.cleanup()}
 const second=await richHarness({store:base=>wrappedOperationStore(base,{async getDirectMessage(){throw failure}})})
 try{const request=richRequest(),plan=await second.service.plan(APPLICATION_ID,BOT_ID,request);await assert.rejects(second.service.execute(APPLICATION_ID,BOT_ID,request,plan.digest),error=>{assert.notEqual(error,failure);assert.ok(error instanceof Error);assert.doesNotMatch(String(error)+JSON.stringify(error),/PRIVATE_REPLAYED_ERROR|private\.example/);return true});assert.equal(second.state.createCalls,0)}finally{await second.cleanup()}
})

test("rich embed DM admitted errors reconstruct immutable pre-callback outcome snapshots", async () => {
 const h=await richHarness()
 try{h.state.failure=new Error("Private provider failure");const coordinator:WriteCoordinator={async run<T>(_intent:WriteCoordinationIntent,operation:()=>Promise<T>):Promise<T>{try{return await operation()}catch(error){assert.ok(error instanceof DirectMessageExecutionError);Object.assign(error,{message:"PRIVATE_INVOKE_ERROR https://private.example.test/outcome",extra:"PRIVATE_INVOKE_ERROR"});Object.assign(error.result as object,{status:"completed",extra:"PRIVATE_INVOKE_ERROR"});throw error}}},service=new DirectMessageService({...h.serviceOptions,writeCoordinator:coordinator}),request=richRequest(),plan=await service.plan(APPLICATION_ID,BOT_ID,request);await assert.rejects(service.execute(APPLICATION_ID,BOT_ID,request,plan.digest),error=>{assert.ok(error instanceof DirectMessageExecutionError);assert.equal((error.result as any).status,"uncertain");assert.doesNotMatch(String(error)+JSON.stringify(error),/PRIVATE_INVOKE_ERROR|private\.example/);return true});assert.equal(h.state.createCalls,1)}finally{await h.cleanup()}
})
