import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog, type ActivityStore } from "../src/activity-log.js"
import { normalizeChannelFilePublicationRequest } from "../src/channel-file-publication-service.js"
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
const REPLY_TARGET = "400000000000000002"
const REPLY_AUTHOR = "600000000000000001"
const SELECTED_USER = "600000000000000002"
const REPLY_CAPTION = `Release assets for <@${SELECTED_USER}>`
const NOW = "2026-11-17T10:00:00.000Z"
const EMBED_IMAGE = "https://images.invalid/private-embed.png"
const EMBED_TITLE = "Private launch announcement"
const BASE_PERMISSIONS = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY
  | DISCORD_PERMISSIONS.ATTACH_FILES | DISCORD_PERMISSIONS.SEND_MESSAGES

const MULTI_INLINE_WIRE = [{ title: EMBED_TITLE, image: { url: "attachment://release.png" },
  thumbnail: { url: "attachment://thumb.webp" }, author: { name: "Publisher", icon_url: "attachment://thumb.webp" } },
{ title: "Details", footer: { text: "Release engineering", icon_url: "attachment://release.png" } }]

type ImageObservation = "cdn" | "echo" | "foreign-response" | "foreign-readback" | "foreign-row" | "bad-signature" | "near-limit" | "bad-media" | "interrupt" | "multiple" | "swapped-icon" | "missing-thumb" | "partial-create" | "partial-readback"

async function fixture(options: { addressing?: "reply" | "wrong-reference" | "wrong-audience" | "deny-audience" | "target-drift" | "notify-only" | "silent-reply" | "reply-author-only"; webhookReply?: boolean; reviewedOnlyAudience?: boolean; inline?: ImageObservation; pending?: "deny" | "bytes"; response?: "bad" | "rate-limit"; mutateOnCoordinate?: boolean; privatePreflightFailure?: boolean; embeds?: "allowed" | "missing-scope" | "missing-permission" | "missing-origin"; embedMismatch?: "response" | "readback" } = {}) {
  const multiple = options.inline === "multiple" || options.inline === "swapped-icon" || options.inline === "missing-thumb"
  const rawRoot = await mkdtemp(join(tmpdir(), "guildcontrol-files-integration-"))
  const root = await realpath(rawRoot)
  const filePath = join(root, "private-source-file.txt")
  const secondPath = join(root, "second-source-file.txt")
  await writeFile(filePath, options.inline ? Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3wAAAABJRU5ErkJggg==", "base64") : "private-first-file-bytes")
  await writeFile(secondPath, "private-second-file-bytes-longer")
  const logPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(logPath)
  let permissions = BASE_PERMISSIONS
  if (options.embeds === "allowed" || options.embeds === "missing-origin") {
    permissions |= DISCORD_PERMISSIONS.EMBED_LINKS
  }
  let currentReplyAuthor = REPLY_AUTHOR
  const activityStore: ActivityStore = {
    async append(entry) {
      await log.append(entry)
      if (entry.status === "pending") {
        if (options.addressing === "target-drift") currentReplyAuthor = SELECTED_USER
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
      if (path === `/channels/${CHANNEL}/messages/${REPLY_TARGET}`) {
        return json({ id: REPLY_TARGET, channel_id: CHANNEL, guild_id: GUILD, type: 0,
          content: "private reply body", author: { id: currentReplyAuthor, username: "private recipient" },
          ...(options.webhookReply ? { webhook_id: currentReplyAuthor } : {}) })
      }
      if (path === `/channels/${CHANNEL}/messages` && init?.method === "POST") {
        posts += 1
        if (options.response === "rate-limit") return json({ code: 20028, message: "private failure text" }, 429)
        assert.ok(init.body instanceof FormData)
        const payload = JSON.parse(String(init.body.get("payload_json"))) as {
          allowed_mentions: { users: string[]; replied_user: boolean }; message_reference?: Record<string, unknown>
          attachments: { id: string; filename: string; description?: string }[]
          content?: string
          nonce: string
          embeds?: { title: string; image: { url: string } }[]
        }
        const expectedUsers = options.addressing && !["silent-reply", "reply-author-only"].includes(options.addressing) ? [SELECTED_USER] : []
        const hasReply = Boolean(options.addressing && options.addressing !== "notify-only")
        const repliedUser = hasReply && options.addressing !== "silent-reply"
        assert.deepEqual(payload.allowed_mentions, { parse: [], roles: [], users: expectedUsers, replied_user: repliedUser })
        assert.equal(payload.content, options.addressing ? REPLY_CAPTION : " \t\n ")
        if (hasReply) assert.deepEqual(payload.message_reference, { type: 0, channel_id: CHANNEL,
          guild_id: GUILD, message_id: REPLY_TARGET, fail_if_not_exists: true })
        else assert.equal(payload.message_reference, undefined)
        if (options.inline === "near-limit") assert.ok(Buffer.byteLength(JSON.stringify(payload.embeds)) > 65000)
        else if (multiple) assert.deepEqual(payload.embeds, MULTI_INLINE_WIRE)
        else assert.deepEqual(payload.embeds, options.embeds
          ? [{ title: EMBED_TITLE, image: { url: options.inline ? "attachment://release.png" : EMBED_IMAGE } }]
          : undefined)
        const attachments = await Promise.all(payload.attachments.map(async (selected, index) => {
          assert.equal(selected.id, String(index))
          const part = init.body instanceof FormData ? init.body.get(`files[${index}]`) : null
          assert.ok(part instanceof Blob)
          if (options.inline && index === 0) assert.equal(part.type, "image/png")
          if (multiple && index === 1) assert.equal(part.type, "image/webp")
          return { id: String(500000000000000001n + BigInt(index)), filename: selected.filename,
            size: part.size, ...(selected.description === undefined ? {} : { description: selected.description }),
            url: options.inline ? `https://cdn.discordapp.com/attachments/${CHANNEL}/${500000000000000001n + BigInt(index)}/${selected.filename}` : "https://cdn.invalid/private-delivery", proxy_url: "https://cdn.invalid/private-proxy", width: 40, height: 40, content_type: "image/png" }
        }))
        const multipleEmbeds = (signature: string) => {
          const signed = (index: number) => `${attachments[index]!.url}?ex=abcdef12&is=abcdef11&hm=${signature.repeat(64)}`
          return [{ title: EMBED_TITLE, image: { url: signed(0), height: 1 }, thumbnail: { url: signed(1) },
            author: { name: "Publisher", icon_url: signed(1), proxy_icon_url: "https://proxy.invalid/a" } },
          { title: "Details", footer: { text: "Release engineering", icon_url: signed(0) } }]
        }
        const embedRows = multiple ? multipleEmbeds("a") : payload.embeds?.map(embed => {
          if (!options.inline || !embed.image) return { ...embed, type: "rich" }
          const signed = `${attachments[0]!.url}?ex=abcdef12&is=abcdef11&hm=${"a".repeat(64)}`
          const url = options.inline === "echo" ? embed.image.url : signed
          return { ...embed, type: "rich", image: { url, width: options.inline === "bad-media" ? -1 : 1, height: 1 } }
        })
        if (options.inline === "foreign-row") attachments[0]!.url = attachments[1]!.url
        message = { id: MESSAGE, channel_id: CHANNEL, guild_id: GUILD, author: { id: BOT, bot: true, username: "private bot" },
          type: hasReply ? 19 : 0, content: payload.content ?? "", timestamp: NOW, edited_timestamp: null, flags: 0,
          pinned: false, tts: false, mention_everyone: false,
          mentions: [...(repliedUser ? [REPLY_AUTHOR] : []), ...expectedUsers].map(id => ({ id })),
          mention_roles: [], components: [],
          ...(hasReply ? { message_reference: { type: 0, channel_id: CHANNEL, guild_id: GUILD,
            message_id: REPLY_TARGET }, referenced_message: { id: REPLY_TARGET, channel_id: CHANNEL, guild_id: GUILD,
            type: 0, author: { id: REPLY_AUTHOR }, content: "private reply body",
            ...(options.webhookReply ? { webhook_id: REPLY_AUTHOR } : {}) } } : {}),
          embeds: embedRows
            ?? [{ type: "image", image: { url: "https://cdn.invalid/private-preview" } }], nonce: payload.nonce, attachments: attachments.toReversed() }
        if (multiple) {
          const readback = multipleEmbeds("b")
          if (options.inline === "swapped-icon") readback[0]!.author!.icon_url = attachments[0]!.url
          if (options.inline === "missing-thumb") delete readback[0]!.thumbnail
          const response = options.inline === "missing-thumb" ? { ...message, embeds: readback } : message
          message = { ...message, embeds: readback }
          return json(response)
        }
        if (options.inline === "foreign-response") return json({ ...message, embeds: [{ title: EMBED_TITLE, image: { url: attachments[1]!.url } }] })
        if (options.inline === "interrupt") throw new Error("synthetic interruption after dispatch")
        if (options.embedMismatch === "response") return json({ ...message, embeds: [] })
        return json(options.response === "bad" ? { ...message, content: "wrong post content" } : message,
          options.inline === "partial-create" ? 206 : 200)
      }
      if (path === `/channels/${CHANNEL}/messages/${MESSAGE}`) {
        exactReads += 1
        if (options.addressing === "wrong-reference") return json({ ...message, message_reference: { message_id: MESSAGE, channel_id: CHANNEL } })
        if (options.addressing === "wrong-audience") return json({ ...message, mentions: [{ id: REPLY_AUTHOR }] })
        if (options.inline === "cdn" || options.inline === "bad-signature") {
          const signature = options.inline === "cdn" ? "b".repeat(64) : "malformed"
          return json({ ...message, embeds: [{ title: EMBED_TITLE, image: {
            url: `https://cdn.discordapp.com/attachments/${CHANNEL}/500000000000000001/release.png?ex=abcdef14&is=abcdef13&hm=${signature}&`,
          } }] })
        }
        if (options.inline === "foreign-readback") return json({ ...message, embeds: [{ title: EMBED_TITLE, image: { url: EMBED_IMAGE } }] })
        return json(options.embedMismatch === "readback" ? { ...message, embeds: [{ type: "rich", title: "Different" }] } : message,
          options.inline === "partial-readback" ? 206 : 200)
      }
      throw new Error("Unexpected synthetic Discord route")
    },
  })
  const config = loadFixtureConfig({ token: "synthetic-test-token", capabilities: { attachments: true, embedMessages: Boolean(options.embeds) },
    scopes: {
      attachmentChannelIds: [CHANNEL],
      ...(options.addressing && options.addressing !== "deny-audience" && !options.reviewedOnlyAudience ? { mentionUserIds: [REPLY_AUTHOR, SELECTED_USER] } : {}),
      ...(options.embeds ? { embedMessageChannelIds: [options.embeds === "missing-scope" ? OTHER_CHANNEL : CHANNEL] } : {}),
      ...(options.embeds && options.embeds !== "missing-origin" ? { embedMessageOrigins: ["https://images.invalid"] } : {}),
    }, ...(options.addressing ? { notifications: { userMentions: options.addressing === "deny-audience" ? "disabled" as const
      : options.reviewedOnlyAudience ? "reviewed" as const : "allowlist" as const } } : {}), readScope: { guildIds: [GUILD], channelIds: [CHANNEL, OTHER_CHANNEL] },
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
  return { config, service, store, coordinator, request, logPath, root, counters: () => ({ posts, exactReads }), cleanup: () => rm(rawRoot, { recursive: true, force: true }) }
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

test("inline release image binds one upload on the wire and in each exact observation", async context => {
  for (const inline of ["cdn", "echo", "foreign-response", "foreign-readback", "foreign-row", "bad-signature", "bad-media", "interrupt"] as const) {
    await context.test(inline, async child => {
      const target = await fixture({ embeds: "missing-origin", inline })
      child.after(target.cleanup)
      const request = { ...target.request, embeds: [{ title: EMBED_TITLE }],
        files: [{ ...target.request.files[0]!, filename: "release.png" }, { ...target.request.files[1]!, filename: "notes.pdf" }],
        inlineImage: { embedIndex: 0, filename: "release.png" } }
      const plan = await target.service.planAttachmentMessage(request)
      assert.deepEqual(plan.target.inlineImage, request.inlineImage)
      const execute = () => target.service.executeAttachmentMessage(request, plan.digest)
      const success = inline === "cdn" || inline === "echo"
      if (success) assert.equal((await execute()).status, "completed")
      else await assert.rejects(execute)
      const receipt = await target.store.get("attachment-message", operationKeyHash(request.operationKey))
      assert.equal(receipt?.status, success ? "completed" : "uncertain")
      if (!success && inline !== "interrupt") assert.equal(receipt?.error, "AttachmentMessageStateError.message")
      await assert.rejects(execute)
      assert.deepEqual(target.counters(), { posts: 1, exactReads: success || inline === "foreign-readback" || inline === "bad-signature" ? 1 : 0 })
      const persisted = JSON.stringify(receipt) + await readFile(target.logPath, "utf8")
      for (const secret of [EMBED_TITLE, "release.png", "notes.pdf", "cdn.discordapp.com", target.root]) assert.ok(!persisted.includes(secret))
    })
  }
})

test("inline image selection rejects missing, ambiguous and incompatible bindings", () => {
  const selection = { embedIndex: 0, filename: "release.png" }
  const base = { channelId: CHANNEL, operationKey: "inline-selection-00001",
    files: [{ filePath: "/source/release.png" }], embeds: [{ title: EMBED_TITLE }], inlineImage: selection }
  for (const override of [
    { embeds: [] }, { embeds: [{ title: EMBED_TITLE, imageUrl: EMBED_IMAGE }] },
    { inlineImage: { ...selection, embedIndex: 1 } }, { inlineImage: { ...selection, embedIndex: 0.5 } },
    { inlineImage: { ...selection, extra: 1 } }, { inlineImage: { ...selection, filename: "Release.png" } },
    ...["diagram.svg", "two words.png", "a%3F.png"].map(filename => ({
      files: [{ filePath: "/source/file", filename }], inlineImage: { ...selection, filename },
    })),
    { files: [{ filePath: "/source/release.png" }, { filePath: "/second/RELEASE.PNG" }] },
  ]) assert.throws(() => normalizeChannelFilePublicationRequest({ ...base, ...override }))
  const { embeds, ...withoutEmbeds } = base
  assert.throws(() => normalizeChannelFilePublicationRequest(withoutEmbeds))
  const second = { ...base, embeds: [...embeds, { title: "Second" }], inlineImage: { ...selection, embedIndex: 1 } }
  assert.deepEqual(normalizeChannelFilePublicationRequest(second).inlineImage, second.inlineImage)
})

test("inline image keeps external destinations under independent origin policy", async context => {
  const target = await fixture({ embeds: "missing-origin" })
  context.after(target.cleanup)
  await assert.rejects(target.service.planAttachmentMessage({ ...target.request,
    files: [{ filePath: "/does-not-exist", filename: "release.png" }],
    embeds: [{ title: EMBED_TITLE, thumbnailUrl: EMBED_IMAGE }],
    inlineImage: { embedIndex: 0, filename: "release.png" },
  }), /origin/i)
  assert.deepEqual(target.counters(), { posts: 0, exactReads: 0 })
})

test("inline image CDN expansion preserves a near-limit authored presentation", async context => {
  const target = await fixture({ embeds: "allowed", inline: "near-limit" })
  context.after(target.cleanup)
  const url = "https://images.invalid/".padEnd(2022, "a")
  const embeds = Array.from({ length: 8 }, () => ({
    title: "a", titleUrl: url, authorName: "a", authorUrl: url, authorIconUrl: url, thumbnailUrl: url,
  }))
  const request = { ...target.request, embeds, files: [{ ...target.request.files[0]!, filename: "release.png" }],
    inlineImage: { embedIndex: 0, filename: "release.png" } }
  const plan = await target.service.planAttachmentMessage(request)
  assert.equal((await target.service.executeAttachmentMessage(request, plan.digest)).status, "completed")
  assert.deepEqual(target.counters(), { posts: 1, exactReads: 1 })
})


test("file publication proves every inline upload at its authored position", async context => {
  for (const inline of ["multiple", "swapped-icon", "missing-thumb"] as const) {
    await context.test(inline, async child => {
      const target = await fixture({ embeds: "missing-origin", inline })
      child.after(target.cleanup)
      const request = { ...target.request, files: [
        { ...target.request.files[0]!, filename: "release.png" },
        { ...target.request.files[1]!, filename: "thumb.webp" },
      ], embeds: [{ title: EMBED_TITLE, authorName: "Publisher" },
        { title: "Details", footerText: "Release engineering" }],
      inlineUploads: [
        { embedIndex: 0, position: "image", filename: "release.png" },
        { embedIndex: 0, position: "thumbnail", filename: "thumb.webp" },
        { embedIndex: 0, position: "authorIcon", filename: "thumb.webp" },
        { embedIndex: 1, position: "footerIcon", filename: "release.png" },
      ] as const }
      const plan = await target.service.planAttachmentMessage(request)
      assert.deepEqual(plan.target.inlineUploads, request.inlineUploads)
      const execute = () => target.service.executeAttachmentMessage(request, plan.digest)
      if (inline === "multiple") assert.equal((await execute()).status, "completed")
      else await assert.rejects(execute)
      await assert.rejects(execute)
      assert.deepEqual(target.counters(), { posts: 1, exactReads: inline === "missing-thumb" ? 0 : 1 })
      const receipt = await target.store.get("attachment-message", operationKeyHash(request.operationKey))
      assert.equal(receipt?.status, inline === "multiple" ? "completed" : "uncertain")
      const persisted = JSON.stringify(receipt) + await readFile(target.logPath, "utf8")
      for (const value of [EMBED_TITLE, "release.png", "thumb.webp", "cdn.discordapp.com"]) assert.ok(!persisted.includes(value))
    })
  }
})

test("inline uploads require unique positions and exact compatible selections", () => {
  const binding = { embedIndex: 0, position: "image", filename: "release.png" } as const
  const base = { channelId: CHANNEL, operationKey: "inline-selection-00001",
    files: [{ filePath: "/source/release.png" }], embeds: [{ title: EMBED_TITLE }],
    inlineUploads: [binding] }
  assert.deepEqual(normalizeChannelFilePublicationRequest(base).inlineUploads, [binding])
  for (const override of [
    { inlineUploads: [] },
    { inlineUploads: [binding, binding] },
    { inlineUploads: [{ ...binding, position: "authorIcon" as const }] },
    { inlineUploads: [{ ...binding, position: "footerIcon" as const }] },
    { inlineUploads: [{ ...binding, position: "thumbnail" as const, extra: true }] },
    { inlineUploads: [{ ...binding, filename: "Release.png" }] },
    { inlineImage: { embedIndex: 0, filename: "release.png" } },
    { embeds: [{ title: EMBED_TITLE, imageUrl: EMBED_IMAGE }] },
  ]) assert.throws(() => normalizeChannelFilePublicationRequest({ ...base, ...override }))
})


test("inline upload capture accepts all four positions across ten authored embeds", () => {
  const embeds = Array.from({ length: 10 }, (_, index) => ({ title: `Card ${index}`, authorName: "Author", footerText: "Footer" }))
  const positions = ["image", "thumbnail", "authorIcon", "footerIcon"] as const
  const inlineUploads = embeds.flatMap((_, embedIndex) =>
    positions.map(position => ({ embedIndex, position, filename: "release.png" })))
  const request = { channelId: CHANNEL, operationKey: "inline-selection-00001",
    files: [{ filePath: "/source/release.png" }], embeds, inlineUploads }
  assert.deepEqual(normalizeChannelFilePublicationRequest(request).inlineUploads, inlineUploads)
  assert.throws(() => normalizeChannelFilePublicationRequest({ ...request, inlineUploads: [...inlineUploads, inlineUploads[0]!] }))
})


test("inline publication requires HTTP 200 from both Discord observations", async context => {
  for (const inline of ["partial-create", "partial-readback"] as const) {
    await context.test(inline, async child => {
      const target = await fixture({ embeds: "missing-origin", inline })
      child.after(target.cleanup)
      const request = { ...target.request, embeds: [{ title: EMBED_TITLE }],
        files: [{ ...target.request.files[0]!, filename: "release.png" }],
        inlineImage: { embedIndex: 0, filename: "release.png" } }
      const plan = await target.service.planAttachmentMessage(request)
      await assert.rejects(target.service.executeAttachmentMessage(request, plan.digest))
      assert.deepEqual(target.counters(), { posts: 1, exactReads: inline === "partial-create" ? 0 : 1 })
      assert.equal((await target.store.get("attachment-message", operationKeyHash(request.operationKey)))?.status, "uncertain")
    })
  }
})

test("a collection reply binds its exact target and separately selected notification audience", async context => {
  for (const addressing of ["reply", "wrong-reference", "wrong-audience", "target-drift", "deny-audience", "notify-only", "silent-reply", "reply-author-only"] as const) {
    await context.test(addressing, async child => {
      const f = await fixture({ addressing, embeds: "allowed" })
      child.after(f.cleanup)
      const request = { ...f.request, content: REPLY_CAPTION, embeds: [{ title: EMBED_TITLE, imageUrl: EMBED_IMAGE }],
        ...(addressing === "notify-only" ? {} : { replyToMessageId: REPLY_TARGET, notifyReplyAuthor: addressing !== "silent-reply" }),
        notifyUserIds: ["silent-reply", "reply-author-only"].includes(addressing) ? [] : [SELECTED_USER] }
      if (addressing === "deny-audience") {
        await assert.rejects(f.service.planAttachmentMessage(request))
        assert.equal(f.counters().posts, 0)
        return
      }
      const plan = await f.service.planAttachmentMessage(request)
      assert.deepEqual(plan.mentionPolicy.users, request.notifyUserIds)
      assert.equal(plan.reply?.messageId, addressing === "notify-only" ? undefined : REPLY_TARGET)
      const execute = () => f.service.executeAttachmentMessage(request, plan.digest)
      if (["reply", "notify-only", "silent-reply", "reply-author-only"].includes(addressing)) assert.equal((await execute()).status, "completed")
      else await assert.rejects(execute)
      assert.equal(f.counters().posts, addressing === "target-drift" ? 0 : 1)
      const receipt = await f.store.get("attachment-message", operationKeyHash(request.operationKey))
      assert.ok(receipt)
      const persisted = JSON.stringify(receipt) + await readFile(f.logPath, "utf8")
      for (const value of [REPLY_TARGET, REPLY_AUTHOR, SELECTED_USER, REPLY_CAPTION, "private reply body"]) assert.ok(!persisted.includes(value))
    })
  }
})


test("collection reply author notifications require a user and exact recipient authority", async context => {
  const webhook = await fixture({ addressing: "silent-reply", webhookReply: true })
  context.after(webhook.cleanup)
  const reply = { ...webhook.request, content: REPLY_CAPTION, replyToMessageId: REPLY_TARGET }
  await assert.rejects(webhook.service.planAttachmentMessage({ ...reply, notifyReplyAuthor: true }))
  assert.equal(webhook.counters().posts, 0)
  const silent = await webhook.service.planAttachmentMessage(reply)
  assert.equal((await webhook.service.executeAttachmentMessage(reply, silent.digest)).status, "completed")

  const reviewed = await fixture({ addressing: "notify-only", reviewedOnlyAudience: true })
  context.after(reviewed.cleanup)
  await assert.rejects(reviewed.service.planAttachmentMessage({
    ...reviewed.request, content: REPLY_CAPTION, notifyUserIds: [SELECTED_USER],
  }))
  assert.equal(reviewed.counters().posts, 0)
})

test("signed collection reply review rejects changes to the addressed audience", async context => {
  const { connectReviewedWebhookClient, callReviewedThreadTool, signedState, structured, APPROVAL } =
    await import("./reviewed-webhook-thread-protocol.js")
  const f = await fixture({ addressing: "reply" })
  context.after(f.cleanup)
  const client = await connectReviewedWebhookClient(context, f.config, f.service)
  const request = { ...f.request, content: REPLY_CAPTION, replyToMessageId: REPLY_TARGET,
    notifyReplyAuthor: true, notifyUserIds: [SELECTED_USER] }
  const execute = (value: unknown, state?: string, response?: unknown) =>
    callReviewedThreadTool(client, "execute_attachment_message", "confirm_attachment_message", value, state, response)
  const first = await execute(request)
  const state = signedState(first)
  assert.match(JSON.stringify(first), /Exact reply/u)
  assert.match(JSON.stringify(first), new RegExp(REPLY_AUTHOR, "u"))
  const payload = JSON.parse(Buffer.from(state.split(".")[1]!, "base64url").toString("utf8")).p
  assert.equal(payload.mode, "files-with-reviewed-addressing")
  assert.deepEqual(Object.keys(payload).sort(), ["mode", "planDigest", "requestDigest"])
  assert.equal(structured(await execute({ ...request, notifyReplyAuthor: false }, state, APPROVAL)).status, "confirmation-invalid")
  assert.equal(structured(await execute({ ...request, notifyUserIds: [] }, state, APPROVAL)).status, "confirmation-invalid")
  assert.equal(structured(await execute(request, state, { action: "cancel" })).status, "confirmation-declined")
  assert.equal(f.counters().posts, 0)
  assert.equal(structured(await execute(request, state, APPROVAL)).status, "completed")
  assert.equal(f.counters().posts, 1)
})

test("signed collection reply review withholds a replaced reply author", async context => {
  const { connectReviewedWebhookClient, callReviewedThreadTool } = await import("./reviewed-webhook-thread-protocol.js")
  const f = await fixture({ addressing: "reply" })
  context.after(f.cleanup)
  const service = new Proxy(f.service, { get(target, key) {
    if (key === "planAttachmentMessage") return async (request: import("../src/service.js").AttachmentPublicationRequest) => {
      const plan = await target.planAttachmentMessage(request)
      if ("file" in plan || !plan.reply) return plan
      return { ...plan, reply: { ...plan.reply, authorId: "600000000000000003" } }
    }
    const value: unknown = Reflect.get(target, key, target)
    return typeof value === "function" ? value.bind(target) : value
  } })
  const client = await connectReviewedWebhookClient(context, f.config, service)
  const attempted = await callReviewedThreadTool(client, "execute_attachment_message", "confirm_attachment_message", {
    ...f.request, content: REPLY_CAPTION, replyToMessageId: REPLY_TARGET, notifyReplyAuthor: true, notifyUserIds: [SELECTED_USER],
  })
  assert.notEqual(attempted.resultType, "input_required")
  assert.doesNotMatch(JSON.stringify(attempted), /600000000000000003/u)
  assert.equal(f.counters().posts, 0)
})
