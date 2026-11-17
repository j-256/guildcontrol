import assert from "node:assert/strict"
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  ChannelFilePublicationService,
  normalizeChannelFilePublicationRequest,
  type ChannelFilePublicationRequest,
  type ChannelFilePublicationServiceOptions,
} from "../src/channel-file-publication-service.js"
import {
  FileOperationStore,
  operationKeyHash,
  type OperationStore,
} from "../src/operation-store.js"
import { ScopePolicy } from "../src/policy.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import type { DiscordMessage } from "../src/types.js"
import type { ActivityEntry, ActivityStore } from "../src/activity-log.js"
import {
  AttachmentMessageExecutionError,
  AttachmentMessageOperationConflictError,
  AttachmentMessagePlanChangedError,
  DiscordApiError,
  PolicyError,
} from "../src/errors.js"
import { InteractionLimiter } from "../src/interaction-limiter.js"
import { loadFixtureConfig } from "./config-fixture.js"
const APP = "900000000000000001",
  BOT = "900000000000000002",
  GUILD = "100000000000000001",
  CHANNEL = "200000000000000001",
  ROLE = "300000000000000001",
  MESSAGE = "400000000000000001",
  NOW = "2026-11-17T10:00:00.000Z",
  KEY = "channel-files-operation-0001"
const PERMISSIONS =
  DISCORD_PERMISSIONS.VIEW_CHANNEL |
  DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY |
  DISCORD_PERMISSIONS.SEND_MESSAGES |
  DISCORD_PERMISSIONS.ATTACH_FILES

class Activities implements ActivityStore {
  readonly entries: ActivityEntry[] = []
  hook?: (entry: ActivityEntry) => Promise<void>
  async append(entry: ActivityEntry) {
    await this.hook?.(entry)
    this.entries.push(entry)
  }
  async list() {
    return {
      entries: [...this.entries],
      skippedLines: 0,
      file: "/memory/activity.jsonl",
    }
  }
}
async function fixture() {
  const raw = await mkdtemp(join(tmpdir(), "channel-files-")),
    root = await realpath(raw)
  const paths = [join(root, "first.txt"), join(root, "second.txt")]
  await writeFile(paths[0]!, "first private bytes")
  await writeFile(paths[1]!, "second private bytes")
  const request: ChannelFilePublicationRequest = {
    channelId: CHANNEL,
    operationKey: KEY,
    content: " \t\n ",
    files: paths.map((filePath, index) => ({
      filePath,
      description: `Private description ${index}`,
    })),
  }
  const store = new FileOperationStore(join(root, "operations")),
    activity = new Activities(),
    calls: string[] = []
  const state = {
    permissions: PERMISSIONS,
    posts: 0,
    guild: GUILD,
    parent: undefined as string | undefined,
    type: 0,
    privateAccess: true,
    archived: false,
    locked: false,
    response: undefined as
      | ((message: DiscordMessage) => DiscordMessage)
      | undefined,
    readback: undefined as
      | ((message: DiscordMessage) => DiscordMessage)
      | undefined,
    message: undefined as DiscordMessage | undefined,
    failure: undefined as unknown,
  }
  const client: ChannelFilePublicationServiceOptions["client"] = {
    async getCurrentApplication() {
      calls.push("application")
      return {
        id: APP,
        bot: { id: BOT, bot: true, username: "private bot" },
        name: "private app",
        description: "private description",
      }
    },
    async getCurrentUser() {
      calls.push("bot")
      return { id: BOT, bot: true, username: "private bot" }
    },
    async getGuild(id) {
      calls.push("guild")
      return { id, owner_id: "900000000000000003", name: "private guild" }
    },
    async getChannel(id) {
      calls.push(`channel:${id}`)
      return {
        id,
        guild_id: state.guild,
        type: id === CHANNEL ? state.type : 0,
        permission_overwrites: [],
        ...(id === CHANNEL && state.parent
          ? {
              parent_id: state.parent,
              thread_metadata: {
                archived: state.archived,
                locked: state.locked,
                archive_timestamp: NOW,
                auto_archive_duration: 60,
              },
            }
          : { parent_id: null }),
      }
    },
    async getGuildMember() {
      calls.push("member")
      return {
        user: { id: BOT, bot: true, username: "private bot" },
        roles: [ROLE],
        communication_disabled_until: null,
      }
    },
    async getGuildRoles() {
      calls.push("roles")
      return [
        {
          id: GUILD,
          name: "everyone",
          position: 0,
          managed: false,
          permissions: "0",
        },
        {
          id: ROLE,
          name: "private role",
          position: 1,
          managed: true,
          permissions: state.permissions.toString(),
        },
      ]
    },
    async getThreadMember(threadId) {
      calls.push("thread-member")
      if (!state.privateAccess) throw new Error("private access denied")
      return { id: threadId, user_id: BOT, flags: 0, join_timestamp: NOW }
    },
    async createChannelFileMessage(channelId, input) {
      calls.push("POST")
      state.posts++
      if (state.failure) throw state.failure
      state.message = {
        id: MESSAGE,
        channel_id: channelId,
        guild_id: GUILD,
        author: { id: BOT, bot: true, username: "private bot" },
        type: 0,
        content: input.content ?? "",
        timestamp: NOW,
        edited_timestamp: null,
        flags: 0,
        pinned: false,
        tts: false,
        mention_everyone: false,
        mentions: [],
        mention_roles: [],
        components: [],
        embeds: [],
        nonce: input.nonce,
        attachments: input.files.map((file, i) => ({
          id: String(500000000000000001n + BigInt(i)),
          filename: file.filename,
          size: file.bytes.byteLength,
          ...(file.description === undefined
            ? {}
            : { description: file.description }),
          url: "https://private.invalid/attachment",
          proxy_url: "https://private.invalid/proxy",
        })),
      }
      return state.response?.(state.message) ?? state.message
    },
    async getChannelFileMessage() {
      calls.push("GET-message")
      assert.ok(state.message)
      return state.readback?.(state.message) ?? state.message
    },
  }
  const config = loadFixtureConfig({
    capabilities: { attachments: true },
    scopes: { attachmentChannelIds: [CHANNEL] },
    storage: { attachmentRoots: [root] },
    limits: { attachmentMaxBytes: 1024 },
    readScope: { channelIds: [CHANNEL] },
    token: "offline-test-only",
  })
  const options: ChannelFilePublicationServiceOptions = {
    client,
    activityStore: activity,
    operationStore: store,
    policy: new ScopePolicy(config),
    attachmentRoots: [root],
    attachmentMaxBytes: 1024,
    limiter: new InteractionLimiter({
      maxWritesPerMinute: 5,
      minWriteIntervalMs: 0,
    }),
    clock: () => new Date(NOW),
    planKey: new Uint8Array(32).fill(7),
  }
  const service = new ChannelFilePublicationService(options)
  return {
    root,
    paths,
    request,
    store,
    activity,
    calls,
    state,
    client,
    options,
    service,
    cleanup: () => rm(raw, { recursive: true, force: true }),
  }
}

test("channel files normalization is closed ordered and suppresses empty text without trimming", () => {
  const input = {
    channelId: CHANNEL,
    operationKey: KEY,
    files: [
      { filePath: "/owned/first.txt" },
      {
        filePath: "/owned/second.txt",
        filename: "selected.txt",
        description: " alt ",
      },
    ],
    content: " \t\n ",
  }
  const normalized = normalizeChannelFilePublicationRequest(input)
  assert.equal(normalized.mode, "files")
  assert.equal(normalized.content, input.content)
  assert.equal(normalized.files[0]?.filename, "first.txt")
  assert.equal(normalized.files[1]?.description, " alt ")
  assert.equal(
    normalizeChannelFilePublicationRequest({ ...input, content: "" }).content,
    null,
  )
  for (const change of [
    { files: [] },
    { files: new Array(2) },
    { files: [...input.files, input.files[0]] },
    { replyToMessageId: MESSAGE },
    { notifyUserIds: [BOT] },
    { content: "@everyone" },
    { files: [{ filePath: "/owned/a", bytes: [] }] },
    { content: " ".repeat(2001) },
  ]) {
    assert.throws(() =>
      normalizeChannelFilePublicationRequest({ ...input, ...change } as never),
    )
  }
})

test("channel files uses one multipart operation and complete metadata association with actual spent receipts", async () => {
  const f = await fixture()
  try {
    const plan = await f.service.plan(APP, BOT, f.request)
    assert.equal(plan.mode, "files")
    assert.equal(plan.files.length, 2)
    assert.equal(plan.target.content, f.request.content)
    const result = await f.service.execute(APP, BOT, f.request, plan.digest)
    assert.equal(result.status, "completed")
    assert.equal(result.attachments.length, 2)
    assert.equal(f.state.posts, 1)
    assert.equal(f.calls.filter((call) => call === "GET-message").length, 1)
    await assert.rejects(
      f.service.execute(APP, BOT, f.request, plan.digest),
      AttachmentMessageOperationConflictError,
    )
    assert.equal(f.state.posts, 1)
    const receipt = await f.store.get(
      "attachment-message",
      operationKeyHash(KEY),
    )
    assert.equal(receipt?.resourceId, MESSAGE)
    assert.equal(receipt?.verification, "match")
    assert.doesNotMatch(
      JSON.stringify({ receipt, activity: f.activity.entries }),
      /first\.txt|second\.txt|private bytes|Private description|private role|private bot/,
    )
  } finally {
    await f.cleanup()
  }
})

function wrappedStore(
  base: FileOperationStore,
  overrides: Partial<OperationStore>,
): OperationStore {
  return {
    get: (kind, hash) => base.get(kind, hash),
    reserve: (receipt) => base.reserve(receipt),
    finish: (receipt) => base.finish(receipt),
    ...overrides,
  }
}

test("channel files reject accessors without reading and capture nested caller input before awaits", async () => {
  let reads = 0
  const body = {
    channelId: CHANNEL,
    operationKey: KEY,
    files: [{ filePath: "/owned/a" }],
  }
  for (const object of [
    Object.defineProperty({ ...body }, "content", {
      enumerable: true,
      get() {
        reads++
        return "unreviewed"
      },
    }),
    {
      ...body,
      files: [
        Object.defineProperty({}, "filePath", {
          enumerable: true,
          get() {
            reads++
            return "/owned/a"
          },
        }),
      ],
    },
    {
      ...body,
      files: Object.assign([{ filePath: "/owned/a" }], { extra: "hidden" }),
    },
  ]) {
    assert.throws(() => normalizeChannelFilePublicationRequest(object as never))
  }
  assert.equal(reads, 0)
  const f = await fixture()
  try {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const original = f.client.getCurrentApplication!
    f.client.getCurrentApplication = async (options) => {
      await gate
      return original(options)
    }
    const pending = f.service.plan(APP, BOT, f.request)
    f.request.files[0]!.filename = "changed.txt"
    f.request.content = "changed content"
    release()
    const plan = await pending
    assert.equal(plan.files[0]?.filename, "first.txt")
    assert.equal(plan.target.content, " \t\n ")
  } finally {
    await f.cleanup()
  }
})

test("channel files prove complete authority before initial and postpending file reads", async () => {
  for (const afterPending of [false, true]) {
    const f = await fixture()
    try {
      const request = {
        ...f.request,
        files: [{ filePath: join(f.root, "missing-file") }],
      }
      if (!afterPending) {
        f.state.permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL
        await assert.rejects(
          f.service.plan(APP, BOT, request),
          /authority evidence/,
        )
      } else {
        const plan = await f.service.plan(APP, BOT, f.request)
        f.activity.hook = async (entry) => {
          if (entry.status === "pending") {
            await rm(f.paths[0]!)
            f.state.permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL
          }
        }
        await assert.rejects(
          f.service.execute(APP, BOT, f.request, plan.digest),
          (error) => {
            assert.ok(error instanceof AttachmentMessageExecutionError)
            assert.equal(
              (error.result as { error: string }).error,
              "AttachmentMessageStateError.authority",
            )
            return true
          },
        )
      }
      assert.equal(f.state.posts, 0)
    } finally {
      await f.cleanup()
    }
  }
})

test("channel files deny sparse roles unknown permission bits and incomplete pinned/member identity", async () => {
  for (const mutation of [
    "sparse",
    "unknown",
    "bot",
    "pending",
    "overwrites",
    "application",
  ]) {
    const f = await fixture()
    try {
      const originalRoles = f.client.getGuildRoles
      if (mutation === "sparse")
        f.client.getGuildRoles = async () => new Array(2)
      if (mutation === "unknown") f.state.permissions |= 1n << 63n
      if (mutation === "bot")
        f.client.getGuildMember = async () => ({
          user: { id: BOT, username: "bot" },
          roles: [ROLE],
        })
      if (mutation === "pending")
        f.client.getGuildMember = async () => ({
          user: { id: BOT, bot: true, username: "bot" },
          roles: [ROLE],
          pending: true,
        })
      if (mutation === "overwrites") {
        const old = f.client.getChannel
        f.client.getChannel = async (...args) => ({
          ...(await old(...args)),
          permission_overwrites: new Array(1),
        })
      }
      if (mutation === "application")
        f.client.getCurrentApplication = async () => ({ id: APP }) as never
      await assert.rejects(f.service.plan(APP, BOT, f.request))
      assert.equal(f.state.posts, 0)
      f.client.getGuildRoles = originalRoles
    } finally {
      await f.cleanup()
    }
  }
})

test("channel files enforce combined budget file custody and ordered provenance drift before POST", async () => {
  for (const mutation of [
    "aggregate",
    "bytes",
    "rename",
    "description",
    "order",
  ]) {
    const f = await fixture()
    try {
      if (mutation === "aggregate") {
        const service = new ChannelFilePublicationService({
          ...f.options,
          attachmentMaxBytes: 25,
        })
        await assert.rejects(service.plan(APP, BOT, f.request))
      } else {
        const plan = await f.service.plan(APP, BOT, f.request)
        if (mutation === "bytes")
          f.activity.hook = async (entry) => {
            if (entry.status === "pending")
              await writeFile(f.paths[0]!, "changed private bytes")
          }
        const changed = structuredClone(f.request)
        if (mutation === "rename") changed.files[0]!.filename = "renamed.txt"
        if (mutation === "description")
          changed.files[0]!.description = "Changed description"
        if (mutation === "order") changed.files = [...changed.files].reverse()
        await assert.rejects(
          f.service.execute(APP, BOT, changed, plan.digest),
          mutation === "bytes"
            ? AttachmentMessageExecutionError
            : AttachmentMessagePlanChangedError,
        )
      }
      assert.equal(f.state.posts, 0)
    } finally {
      await f.cleanup()
    }
  }
})

test("channel files validate full returned reservation and final own receipt without getters", async () => {
  for (const phase of ["returned", "stored"] as const)
    for (const mutation of ["timestamp", "extra", "getter"] as const) {
      const f = await fixture()
      let reads = 0,
        audited = false
      try {
        f.activity.hook = async (entry) => {
          if (entry.status === "pending") audited = true
        }
        const mutate = (receipt: object) =>
          mutation === "extra"
            ? { ...receipt, extra: "unrequested" }
            : mutation === "timestamp"
              ? { ...receipt, timestamp: "2026-11-17T11:00:00.000Z" }
              : Object.defineProperty({ ...receipt }, "timestamp", {
                  enumerable: true,
                  get() {
                    reads++
                    return NOW
                  },
                })
        const store = wrappedStore(f.store, {
          async reserve(receipt) {
            const result = await f.store.reserve(receipt)
            return phase === "returned"
              ? ({ ...result, receipt: mutate(result.receipt) } as never)
              : result
          },
          async get(kind, hash) {
            const receipt = await f.store.get(kind, hash)
            return phase === "stored" && audited && receipt
              ? (mutate(receipt) as never)
              : receipt
          },
        })
        const service = new ChannelFilePublicationService({
          ...f.options,
          operationStore: store,
        })
        const plan = await service.plan(APP, BOT, f.request)
        await assert.rejects(service.execute(APP, BOT, f.request, plan.digest))
        assert.equal(f.state.posts, 0)
        assert.equal(reads, 0)
        if (phase === "returned") assert.equal(f.activity.entries.length, 0)
      } finally {
        await f.cleanup()
      }
    }
})

test("channel files last own receipt read checks the original captured AbortSignal", async () => {
  const f = await fixture(),
    abort = new AbortController(),
    options: { signal?: AbortSignal } = { signal: abort.signal }
  let audited = false
  try {
    f.activity.hook = async (entry) => {
      if (entry.status === "pending") {
        audited = true
        delete options.signal
      }
    }
    const store = wrappedStore(f.store, {
      async get(kind, hash) {
        const receipt = await f.store.get(kind, hash)
        if (receipt && audited) abort.abort(new Error("private abort"))
        return receipt
      },
    })
    const service = new ChannelFilePublicationService({
      ...f.options,
      operationStore: store,
    })
    const plan = await service.plan(APP, BOT, f.request)
    await assert.rejects(
      service.execute(APP, BOT, f.request, plan.digest, options),
      AttachmentMessageExecutionError,
    )
    assert.equal(f.state.posts, 0)
    assert.doesNotMatch(JSON.stringify(f.activity.entries), /private abort/)
  } finally {
    await f.cleanup()
  }
})

test("channel files require observed inactive bot timeout before files and after pending", async () => {
  for (const value of [
    undefined,
    "2026-11-17T11:00:00.000Z",
    "2026-02-31T10:00:00.000Z",
  ]) {
    const f = await fixture()
    try {
      f.client.getGuildMember = async () => ({
        user: { id: BOT, bot: true, username: "bot" },
        roles: [ROLE],
        ...(value === undefined ? {} : { communication_disabled_until: value }),
      })
      await assert.rejects(f.service.plan(APP, BOT, f.request))
      assert.equal(f.state.posts, 0)
    } finally {
      await f.cleanup()
    }
  }
  const f = await fixture()
  try {
    f.client.getGuildMember = async () => ({
      user: { id: BOT, bot: true, username: "bot" },
      roles: [ROLE],
      communication_disabled_until: null,
    })
    const plan = await f.service.plan(APP, BOT, f.request)
    f.activity.hook = async (entry) => {
      if (entry.status === "pending")
        f.client.getGuildMember = async () => ({
          user: { id: BOT, bot: true, username: "bot" },
          roles: [ROLE],
          communication_disabled_until: "2026-11-17T11:00:00.000Z",
        })
    }
    await assert.rejects(
      f.service.execute(APP, BOT, f.request, plan.digest),
      AttachmentMessageExecutionError,
    )
    assert.equal(f.state.posts, 0)
  } finally {
    await f.cleanup()
  }
})

test("channel files discard private provider preflight errors and retain separate disabled policy", async () => {
  for (const method of [
    "getCurrentApplication",
    "getCurrentUser",
    "getChannel",
    "getGuild",
    "getGuildMember",
    "getGuildRoles",
    "getThreadMember",
  ] as const) {
    const f = await fixture()
    try {
      if (method === "getThreadMember") {
        f.state.type = 12
        f.state.parent = "200000000000000002"
      }
      const error = new DiscordApiError({
        code: "private-provider-code" as never,
        message: "private-provider-message",
        method: "GET",
        route: "/private-provider-route",
        status: 403,
      })
      f.client[method] = async () => {
        throw error
      }
      await assert.rejects(f.service.plan(APP, BOT, f.request), (failure) => {
        assert.ok(failure instanceof Error)
        assert.doesNotMatch(failure.message, /private-provider/)
        assert.equal("cause" in failure, false)
        return true
      })
      assert.equal(f.state.posts, 0)
    } finally {
      await f.cleanup()
    }
  }
  const f = await fixture()
  try {
    const service = new ChannelFilePublicationService({
      ...f.options,
      policy: new ScopePolicy(
        loadFixtureConfig({
          capabilities: { attachments: false },
          readScope: { channelIds: [CHANNEL] },
          token: "offline-test-only",
        }),
      ),
    })
    await assert.rejects(service.plan(APP, BOT, f.request), PolicyError)
    assert.equal(f.state.posts, 0)
  } finally {
    await f.cleanup()
  }
})

test("channel files response and independent GET each prove full selected metadata without rescue", async () => {
  const mutations: ((message: DiscordMessage) => DiscordMessage)[] = [
    (message) => {
      const value = { ...message }
      delete value.flags
      return value
    },
    (message) => ({ ...message, content: "changed body" }),
    (message) => ({ ...message, attachments: message.attachments!.slice(1) }),
    (message) => ({
      ...message,
      attachments: [
        ...message.attachments!,
        {
          ...message.attachments![0]!,
          id: "500000000000000003",
          filename: "extra.txt",
        },
      ],
    }),
    (message) => ({ ...message, attachments: new Array(2) }),
    (message) => ({
      ...message,
      attachments: message.attachments!.map((file, index) =>
        index === 0 ? { ...file, size: file.size + 1 } : file,
      ),
    }),
    (message) => ({
      ...message,
      attachments: message.attachments!.map((file, index) =>
        index === 0
          ? { ...file, description: "wrong selected description" }
          : file,
      ),
    }),
    (message) => ({
      ...message,
      attachments: message.attachments!.map((file, index) =>
        index === 0 ? { ...file, filename: "wrong.txt" } : file,
      ),
    }),
    (message) => ({
      ...message,
      attachments: message.attachments!.map((file) => ({
        ...file,
        id: "500000000000000009",
      })),
    }),
    (message) => ({ ...message, nonce: "unreviewed" }),
    (message) => ({ ...message, message_reference: { message_id: MESSAGE } }),
    (message) => ({ ...message, timestamp: "2026-02-31T12:00:00.000Z" }),
    (message) => ({ ...message, mention_everyone: true }),
  ]
  for (const phase of ["response", "readback"] as const)
    for (const mutate of mutations) {
      const f = await fixture()
      try {
        const plan = await f.service.plan(APP, BOT, f.request)
        f.state[phase] = mutate
        await assert.rejects(
          f.service.execute(APP, BOT, f.request, plan.digest),
          (failure) => {
            assert.ok(failure instanceof AttachmentMessageExecutionError)
            assert.equal(
              (failure.result as { status: string }).status,
              "uncertain",
            )
            assert.equal(
              (failure.result as { messageId: string }).messageId,
              MESSAGE,
            )
            return true
          },
        )
        assert.equal(f.state.posts, 1)
        assert.equal(
          f.calls.filter((call) => call === "GET-message").length,
          phase === "response" ? 0 : 1,
        )
      } finally {
        await f.cleanup()
      }
    }
})

test("channel files allow generated previews attachment metadata and harmless ordering while matching returned IDs", async () => {
  const f = await fixture()
  try {
    f.state.response = (message) => ({
      ...message,
      embeds: [
        {
          type: "image",
          image: { url: "https://untrusted.invalid/generated" },
        },
      ],
      attachments: message.attachments!.map((file) => ({
        ...file,
        width: 120,
        height: null,
        flags: 8,
        duration_secs: 5,
        ephemeral: true,
      })),
    })
    f.state.readback = (message) => ({
      ...message,
      embeds: [],
      attachments: [...message.attachments!].reverse(),
    })
    const plan = await f.service.plan(APP, BOT, f.request)
    const result = await f.service.execute(APP, BOT, f.request, plan.digest)
    assert.equal(result.attachments.length, 2)
    assert.doesNotMatch(
      JSON.stringify(result),
      /untrusted|generated|private\.invalid|width|ephemeral/,
    )
  } finally {
    await f.cleanup()
  }
  const mismatch = await fixture()
  try {
    mismatch.state.readback = (message) => ({
      ...message,
      attachments: message.attachments!.map((file, index) =>
        index === 0 ? { ...file, id: "500000000000000019" } : file,
      ),
    })
    const plan = await mismatch.service.plan(APP, BOT, mismatch.request)
    await assert.rejects(
      mismatch.service.execute(APP, BOT, mismatch.request, plan.digest),
      AttachmentMessageExecutionError,
    )
    assert.equal(mismatch.state.posts, 1)
  } finally {
    await mismatch.cleanup()
  }
})

test("channel files never invoke response metadata accessors or custom preview serializers", async () => {
  for (const phase of ["response", "readback"] as const) {
    let reads = 0
    const f = await fixture()
    try {
      f.state[phase] = (message) => ({
        ...message,
        embeds: [
          Object.defineProperty({}, "title", {
            enumerable: true,
            get() {
              reads++
              return "private preview"
            },
          }),
        ],
      })
      const plan = await f.service.plan(APP, BOT, f.request)
      await assert.rejects(
        f.service.execute(APP, BOT, f.request, plan.digest),
        AttachmentMessageExecutionError,
      )
      assert.equal(reads, 0)
      assert.equal(f.state.posts, 1)
    } finally {
      await f.cleanup()
    }
  }
})

test("channel files require exact and inherited thread authority with private membership", async () => {
  for (const type of [11, 12]) {
    const f = await fixture()
    try {
      f.state.parent = "200000000000000002"
      f.state.type = type
      f.state.permissions |= DISCORD_PERMISSIONS.SEND_MESSAGES_IN_THREADS
      const service = new ChannelFilePublicationService({
        ...f.options,
        policy: new ScopePolicy(
          loadFixtureConfig({
            capabilities: { attachments: true },
            scopes: { attachmentChannelIds: [f.state.parent] },
            readScope: { channelIds: [f.state.parent] },
            threads: { reads: "inherit", messageWrites: "inherit" },
            storage: { attachmentRoots: [f.root] },
            token: "offline-test-only",
          }),
        ),
      })
      const plan = await service.plan(APP, BOT, f.request)
      assert.equal(plan.permission.permissionSourceChannelId, f.state.parent)
      assert.equal(
        plan.permission.privateThreadAccess,
        type === 12 ? "lookup-succeeded" : "not-applicable",
      )
      f.activity.hook = async (entry) => {
        if (entry.status === "pending") f.state.locked = true
      }
      await assert.rejects(
        service.execute(APP, BOT, f.request, plan.digest),
        AttachmentMessageExecutionError,
      )
      assert.equal(f.state.posts, 0)
      f.state.locked = false
      if (type === 12) {
        f.state.privateAccess = false
        await assert.rejects(
          service.plan(APP, BOT, { ...f.request, operationKey: `${KEY}-new` }),
        )
      }
    } finally {
      await f.cleanup()
    }
  }
})

test("channel files support one through ten files and exact aggregate bounds", async () => {
  for (const count of [1, 10]) {
    const f = await fixture()
    try {
      const files = []
      for (let index = 0; index < count; index++) {
        const path = join(f.root, `file-${index}.txt`)
        await writeFile(path, "x")
        files.push({
          filePath: path,
          filename: index === 0 ? "SPOILER_漢.txt" : `file-${index}.txt`,
        })
      }
      const service = new ChannelFilePublicationService({
        ...f.options,
        attachmentMaxBytes: count,
      })
      const request = {
        channelId: CHANNEL,
        files,
        operationKey: KEY,
        content: "",
      }
      const plan = await service.plan(APP, BOT, request)
      assert.equal(plan.totalBytes, count)
      assert.equal(plan.target.content, null)
      assert.equal(
        (await service.execute(APP, BOT, request, plan.digest)).attachments
          .length,
        count,
      )
    } finally {
      await f.cleanup()
    }
  }
})

test("channel files reject late POST ambiguity without retry and keep all telemetry content free", async () => {
  for (const status of [
    400,
    403,
    408,
    429,
    503,
    "network",
    "arbitrary",
  ] as const) {
    const f = await fixture()
    try {
      f.state.failure =
        typeof status === "number"
          ? new DiscordApiError({
              code: "private-code" as never,
              message: "private-message",
              method: "POST",
              route: "/private-route",
              status,
            })
          : Object.assign(new Error("private-message"), {
              name: "private-name",
            })
      const plan = await f.service.plan(APP, BOT, f.request)
      await assert.rejects(
        f.service.execute(APP, BOT, f.request, plan.digest),
        (failure) => {
          assert.ok(failure instanceof AttachmentMessageExecutionError)
          assert.equal(
            (failure.result as { status: string }).status,
            status === 400 || status === 403 ? "failed" : "uncertain",
          )
          assert.doesNotMatch(
            JSON.stringify(failure.result),
            /private-code|private-message|private-route|private-name|first\.txt/,
          )
          assert.equal("cause" in failure, false)
          return true
        },
      )
      assert.equal(f.state.posts, 1)
      assert.doesNotMatch(
        JSON.stringify(f.activity.entries),
        /private-code|private-message|private-route|private-name|first\.txt/,
      )
      await assert.rejects(
        f.service.execute(APP, BOT, f.request, plan.digest),
        AttachmentMessageOperationConflictError,
      )
      assert.equal(f.state.posts, 1)
    } finally {
      await f.cleanup()
    }
  }
})

test("channel files preserve honest pending and completion record failure outcomes", async () => {
  for (const phase of ["pending", "receipt", "activity"] as const) {
    const f = await fixture()
    try {
      f.activity.hook = async (entry) => {
        if (
          (phase === "pending" && entry.status === "pending") ||
          (phase === "activity" && entry.status === "completed")
        )
          throw Object.assign(new Error("private sink body"), {
            name: "private sink name",
          })
      }
      const store = wrappedStore(f.store, {
        async finish(receipt) {
          if (phase === "receipt" && receipt.status === "completed")
            throw Object.assign(new Error("private store body"), {
              name: "private store name",
            })
          await f.store.finish(receipt)
        },
      })
      const service = new ChannelFilePublicationService({
        ...f.options,
        operationStore: store,
      })
      const plan = await service.plan(APP, BOT, f.request)
      await assert.rejects(
        service.execute(APP, BOT, f.request, plan.digest),
        (failure) => {
          assert.ok(failure instanceof AttachmentMessageExecutionError)
          assert.equal(
            (failure.result as { status: string }).status,
            phase === "pending"
              ? "failed"
              : phase === "receipt"
                ? "completed-operation-record-failed"
                : "completed-activity-record-failed",
          )
          assert.doesNotMatch(
            JSON.stringify(failure.result),
            /private sink|private store/,
          )
          return true
        },
      )
      assert.equal(f.state.posts, phase === "pending" ? 0 : 1)
    } finally {
      await f.cleanup()
    }
  }
})

test("channel files refuse primitive reservation wrappers with a fixed receipt failure", async () => {
  for (const returned of [null, true, "private reservation value", []]) {
    const f = await fixture()
    try {
      const store = wrappedStore(f.store, {
        async reserve(receipt) {
          await f.store.reserve(receipt)
          return returned as never
        },
      })
      const service = new ChannelFilePublicationService({
        ...f.options,
        operationStore: store,
      })
      const plan = await service.plan(APP, BOT, f.request)
      await assert.rejects(
        service.execute(APP, BOT, f.request, plan.digest),
        (error) => {
          assert.ok(error instanceof Error)
          assert.equal(error.name, "AttachmentMessageStateError")
          assert.doesNotMatch(error.message, /private reservation/)
          return true
        },
      )
      assert.equal(f.state.posts, 0)
      assert.equal(f.activity.entries.length, 0)
    } finally {
      await f.cleanup()
    }
  }
})
