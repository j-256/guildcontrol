import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog, type ActivityStore } from "../src/activity-log.js"
import { DiscordClient } from "../src/discord-client.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const GUILD = "100000000000000001"
const CHANNEL = "200000000000000001"
const OTHER_CHANNEL = "200000000000000002"
const MESSAGE = "400000000000000001"
const NOW = "2026-11-17T10:00:00.000Z"
const EMBED_IMAGE = "https://images.invalid/private-embed.png"
const EMBED_TITLE = "Private launch announcement"
const BASE_PERMISSIONS = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY
  | DISCORD_PERMISSIONS.ATTACH_FILES | DISCORD_PERMISSIONS.SEND_MESSAGES

async function fixture(options: { pending?: "deny" | "bytes"; response?: "bad" | "rate-limit"; mutateOnCoordinate?: boolean; privatePreflightFailure?: boolean; embeds?: "allowed" | "missing-scope" | "missing-permission" | "missing-origin"; embedMismatch?: "response" | "readback" } = {}) {
  const rawRoot = await mkdtemp(join(tmpdir(), "guildcontrol-files-integration-"))
  const root = await realpath(rawRoot)
  const filePath = join(root, "private-source-file.txt")
  const secondPath = join(root, "second-source-file.txt")
  await writeFile(filePath, "private-first-file-bytes")
  await writeFile(secondPath, "private-second-file-bytes-longer")
  const logPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(logPath)
  let permissions = BASE_PERMISSIONS
  if (options.embeds === "allowed" || options.embeds === "missing-origin") {
    permissions |= DISCORD_PERMISSIONS.EMBED_LINKS
  }
  const activityStore: ActivityStore = {
    async append(entry) {
      await log.append(entry)
      if (entry.status === "pending") {
        if (options.pending === "deny") permissions &= ~DISCORD_PERMISSIONS.ATTACH_FILES
        if (options.pending === "bytes") await writeFile(filePath, "changed-file-bytes")
      }
    },
    list: log.list.bind(log),
  }
  const store = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), store)
  let posts = 0
  let exactReads = 0
  let message: Record<string, unknown> | undefined
  const client = new DiscordClient({
    apiBaseUrl: "https://discord.invalid/api/v10",
    token: "synthetic-test-token",
    fetchImplementation: async (input, init) => {
      const path = new URL(String(input)).pathname.replace("/api/v10", "")
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
      if (path === "/applications/@me") return json({ id: APP, bot: { id: BOT, bot: true, username: "private bot" }, name: "private app", description: "" })
      if (path === "/users/@me") return json({ id: BOT, bot: true, username: "private bot" })
      if (path === `/channels/${CHANNEL}`) return json({ id: CHANNEL, guild_id: GUILD, type: 0, parent_id: null, permission_overwrites: [] })
      if (path === `/guilds/${GUILD}`) return json({ id: GUILD, owner_id: "900000000000000003", name: "private guild" })
      if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, bot: true, username: "private bot" }, roles: [], communication_disabled_until: null })
      if (path === `/guilds/${GUILD}/roles` && options.privatePreflightFailure) return json({ code: "private-authority-code-marker", message: "private-authority-message-marker" }, 403)
      if (path === `/guilds/${GUILD}/roles`) return json([{ id: GUILD, permissions: permissions.toString(), position: 0, managed: false, name: "private everyone" }])
      if (path === `/channels/${CHANNEL}/messages` && init?.method === "POST") {
        posts += 1
        if (options.response === "rate-limit") return json({ code: 20028, message: "private failure text" }, 429)
        assert.ok(init.body instanceof FormData)
        const payload = JSON.parse(String(init.body.get("payload_json"))) as {
          allowed_mentions: unknown
          attachments: { id: string; filename: string; description?: string }[]
          content?: string
          nonce: string
          embeds?: { title: string; image: { url: string } }[]
        }
        assert.deepEqual(payload.allowed_mentions, { parse: [], roles: [], users: [], replied_user: false })
        assert.equal(payload.content, " \t\n ")
        assert.deepEqual(payload.embeds, options.embeds
          ? [{ title: EMBED_TITLE, image: { url: EMBED_IMAGE } }]
          : undefined)
        const attachments = await Promise.all(payload.attachments.map(async (selected, index) => {
          assert.equal(selected.id, String(index))
          const part = init.body instanceof FormData ? init.body.get(`files[${index}]`) : null
          assert.ok(part instanceof Blob)
          return { id: String(500000000000000001n + BigInt(index)), filename: selected.filename,
            size: part.size, ...(selected.description === undefined ? {} : { description: selected.description }),
            url: "https://cdn.invalid/private-delivery", proxy_url: "https://cdn.invalid/private-proxy", width: 40, height: 40, content_type: "image/png" }
        }))
        message = { id: MESSAGE, channel_id: CHANNEL, guild_id: GUILD, author: { id: BOT, bot: true, username: "private bot" },
          type: 0, content: payload.content ?? "", timestamp: NOW, edited_timestamp: null, flags: 0,
          pinned: false, tts: false, mention_everyone: false, mentions: [], mention_roles: [], components: [],
          embeds: payload.embeds?.map(embed => ({ ...embed, type: "rich" }))
            ?? [{ type: "image", image: { url: "https://cdn.invalid/private-preview" } }], nonce: payload.nonce, attachments: attachments.reverse() }
        if (options.embedMismatch === "response") return json({ ...message, embeds: [] })
        return json(options.response === "bad" ? { ...message, content: "wrong post content" } : message)
      }
      if (path === `/channels/${CHANNEL}/messages/${MESSAGE}`) {
        exactReads += 1
        return json(options.embedMismatch === "readback" ? { ...message, embeds: [{ type: "rich", title: "Different" }] } : message)
      }
      throw new Error("Unexpected synthetic Discord route")
    },
  })
  const config = loadFixtureConfig({ token: "synthetic-test-token", capabilities: { attachments: true, embedMessages: Boolean(options.embeds) },
    scopes: {
      attachmentChannelIds: [CHANNEL],
      ...(options.embeds ? { embedMessageChannelIds: [options.embeds === "missing-scope" ? OTHER_CHANNEL : CHANNEL] } : {}),
      ...(options.embeds && options.embeds !== "missing-origin" ? { embedMessageOrigins: ["https://images.invalid"] } : {}),
    }, readScope: { guildIds: [GUILD], channelIds: [CHANNEL, OTHER_CHANNEL] },
    limits: { attachmentMaxBytes: 1024, interactionMinWriteIntervalMs: 0 }, storage: { attachmentRoots: [root], auditFile: logPath } })
  const service = new ConnectorService({ config, client, activityStore, operationStore: store, writeCoordinator: {
    run(intent, operation, runOptions) {
      if (options.mutateOnCoordinate) {
        request.channelId = "200000000000000099"
        request.files[0]!.filePath = join(root, "missing.txt")
        request.files[0]!.filename = "unreviewed.txt"
        request.content = "unreviewed changed content"
        request.operationKey = "changed-coordinator-key-0001"
      }
      return coordinator.run(intent, operation, runOptions)
    },
  },
    channelFilePublicationOptions: { clock: () => new Date(NOW), planKey: new Uint8Array(32).fill(19), randomId: () => "activity-files-integration" } })
  const request = { channelId: CHANNEL, operationKey: "channel-files-real-composition-0001", content: " \t\n ", files: [
    { filePath, filename: "first-selected.txt", description: "private accessible description" },
    { filePath: secondPath, filename: "second-selected.txt" },
  ] }
  return { service, store, coordinator, request, logPath, root, counters: () => ({ posts, exactReads }), cleanup: () => rm(rawRoot, { recursive: true, force: true }) }
}

test("channel file publication composes real facade transport receipts activity and coordination", async (context) => {
  const target = await fixture()
  context.after(target.cleanup)
  const plan = await target.service.planAttachmentMessage(target.request)
  const result = await target.service.executeAttachmentMessage(target.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.deepEqual(result.attachments.map(file => file.filename), ["first-selected.txt", "second-selected.txt"])
  assert.deepEqual(target.counters(), { posts: 1, exactReads: 1 })
  const receipt = await target.store.get("attachment-message", operationKeyHash(target.request.operationKey))
  assert.equal(receipt?.status, "completed")
  assert.equal(receipt?.resourceId, MESSAGE)
  assert.equal((await target.coordinator.list()).claims.length, 0)
  const persisted = JSON.stringify(receipt) + await readFile(target.logPath, "utf8")
  for (const privateValue of [target.root, "private-first-file-bytes", "first-selected.txt", "private accessible description", "private-delivery", target.request.operationKey]) assert.equal(persisted.includes(privateValue), false)
  await assert.rejects(target.service.executeAttachmentMessage(target.request, plan.digest))
  assert.equal(target.counters().posts, 1)
})

test("channel file publication refreshes after audit and quarantines ambiguous real transports", async (context) => {
  for (const mode of ["deny", "bytes", "bad", "rate-limit"] as const) {
    await context.test(mode, async child => {
      const target = await fixture(mode === "deny" || mode === "bytes" ? { pending: mode } : { response: mode })
      child.after(target.cleanup)
      const plan = await target.service.planAttachmentMessage(target.request)
      await assert.rejects(target.service.executeAttachmentMessage(target.request, plan.digest))
      assert.equal(target.counters().posts, mode === "deny" || mode === "bytes" ? 0 : 1)
      assert.equal(target.counters().exactReads, 0)
      const receipt = await target.store.get("attachment-message", operationKeyHash(target.request.operationKey))
      assert.equal(receipt?.status, mode === "deny" || mode === "bytes" ? "failed" : "uncertain")
      assert.equal((await target.coordinator.list()).claims.length, mode === "deny" || mode === "bytes" ? 0 : 1)
      assert.doesNotMatch(JSON.stringify(receipt), /private failure text|private-source-file|selected.txt/u)
    })
  }
})


test("channel file facade isolates nested intent from coordinator callbacks", async context => {
  const target = await fixture({ mutateOnCoordinate: true })
  context.after(target.cleanup)
  const plan = await target.service.planAttachmentMessage(target.request)
  const result = await target.service.executeAttachmentMessage(target.request, plan.digest)
  assert.equal(result.channelId, CHANNEL)
  assert.equal(result.attachments[0]?.filename, "first-selected.txt")
  assert.equal(result.operationKeyHash, operationKeyHash("channel-files-real-composition-0001"))
  assert.deepEqual(target.counters(), { posts: 1, exactReads: 1 })
})


test("channel file preflight errors discard private authority provider diagnostics", async context => {
  const target = await fixture({ privatePreflightFailure: true })
  context.after(target.cleanup)
  await assert.rejects(target.service.planAttachmentMessage(target.request), error => {
    assert.doesNotMatch(JSON.stringify(error), /private-authority/u)
    assert.doesNotMatch(String(error), /private-authority/u)
    return true
  })
  assert.equal(target.counters().posts, 0)
})


test("channel file publication sends reviewed rich embeds in the same multipart POST", async context => {
  const target = await fixture({ embeds: "allowed" })
  context.after(target.cleanup)
  const request = { ...target.request, embeds: [{ title: EMBED_TITLE, imageUrl: EMBED_IMAGE }] }
  const plan = await target.service.planAttachmentMessage(request)
  assert.deepEqual(target.counters(), { posts: 0, exactReads: 0 })
  assert.equal(plan.target.embeds?.[0]?.title, EMBED_TITLE)
  assert.ok(plan.permission.requiredPermissionNames.includes("EMBED_LINKS"))
  await assert.rejects(target.service.executeAttachmentMessage({
    ...request, embeds: [{ ...request.embeds[0]!, title: "Changed after review" }],
  }, plan.digest))
  assert.equal(target.counters().posts, 0)
  const result = await target.service.executeAttachmentMessage(request, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(result.attachments.length, 2)
  assert.deepEqual(target.counters(), { posts: 1, exactReads: 1 })
  const receipt = await target.store.get("attachment-message", operationKeyHash(request.operationKey))
  const persisted = JSON.stringify(receipt) + await readFile(target.logPath, "utf8")
  assert.equal(persisted.includes(EMBED_TITLE), false)
  assert.equal(persisted.includes(EMBED_IMAGE), false)
})

test("rich file publication requires embed scope, permission and origin before opening files", async context => {
  for (const embeds of ["missing-scope", "missing-permission", "missing-origin"] as const) {
    await context.test(embeds, async child => {
      const target = await fixture({ embeds })
      child.after(target.cleanup)
      await assert.rejects(target.service.planAttachmentMessage({
        ...target.request,
        files: [{ filePath: join(target.root, "does-not-exist") }],
        embeds: [{ title: EMBED_TITLE, imageUrl: EMBED_IMAGE }],
      }), /embed|authority/i)
      assert.deepEqual(target.counters(), { posts: 0, exactReads: 0 })
    })
  }
})

test("rich file publication requires matching authored embeds in both observations", async context => {
  for (const embedMismatch of ["response", "readback"] as const) {
    await context.test(embedMismatch, async child => {
      const target = await fixture({ embeds: "allowed", embedMismatch })
      child.after(target.cleanup)
      const request = { ...target.request, embeds: [{ title: EMBED_TITLE, imageUrl: EMBED_IMAGE }] }
      const plan = await target.service.planAttachmentMessage(request)
      await assert.rejects(target.service.executeAttachmentMessage(request, plan.digest))
      assert.deepEqual(target.counters(), { posts: 1, exactReads: embedMismatch === "response" ? 0 : 1 })
      const receipt = await target.store.get("attachment-message", operationKeyHash(request.operationKey))
      assert.equal(receipt?.status, "uncertain")
      assert.equal((await target.coordinator.list()).claims.length, 1)
    })
  }
})
