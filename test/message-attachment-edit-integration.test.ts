import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { JsonlActivityLog, type ActivityStore } from "../src/activity-log.js"
import { captureMessageAttachmentEditMcpPlan, captureMessageAttachmentEditMcpResult } from "../src/message-attachment-edit-mcp-contract.js"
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
const MESSAGE = "300000000000000001"
const KEEP = "400000000000000001"
const REMOVE = "400000000000000002"
const NEW = "400000000000000003"
const NOW = "2026-11-23T10:00:00.000Z"
const BASE = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY | DISCORD_PERMISSIONS.SEND_MESSAGES | DISCORD_PERMISSIONS.ATTACH_FILES
const file = (id: string, filename: string, size = 7) => ({ id, filename, size, url: `https://cdn.discordapp.com/attachments/${CHANNEL}/${id}/${filename}`, proxy_url: `https://media.discordapp.net/attachments/${CHANNEL}/${id}/${filename}` })
async function fixture(context: test.TestContext, mode?: "bad-response" | "bad-readback" | "rate-limit" | "deny-pending" | "mutate-input" | "rich-drift" | "rich-missing-scope" | "rich-missing-origin" | "rich-wrong-inline" | "rich-read-failed") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-attachment-edit-integration-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  const filePath = join(root, "private-source.txt")
  await writeFile(filePath, "private upload bytes")
  const store = new FileOperationStore(join(root, "operations"))
  const coordinator = new FileWriteCoordinator(join(root, "coordination"), store)
  const activityPath = join(root, "activity.jsonl")
  const log = new JsonlActivityLog(activityPath)
  let permissions = BASE | DISCORD_PERMISSIONS.EMBED_LINKS
  let patches = 0
  let reads = 0
  let claims = 0
  let postPatchReads = 0
  const seen: Record<string, unknown>[] = []
  let message: Record<string, unknown> = { id: MESSAGE, channel_id: CHANNEL, guild_id: GUILD, author: { id: BOT, bot: true, username: "private bot" }, type: 0, flags: 0, pinned: true, tts: false, content: "private existing caption", timestamp: NOW, edited_timestamp: null, mention_everyone: false, mentions: [], mention_roles: [], attachments: [file(KEEP, "kept.txt"), file(REMOVE, "removed.txt")], embeds: [], components: [] }
  const activity: ActivityStore = { async append(entry) { await log.append(entry); if (entry.status === "pending" && mode === "deny-pending") permissions &= ~DISCORD_PERMISSIONS.SEND_MESSAGES }, list: log.list.bind(log) }
  const client = new DiscordClient({ token: "synthetic-test-token", apiBaseUrl: "https://discord.invalid/api/v10", fetchImplementation: async (input, init) => {
    const path = new URL(String(input)).pathname.replace("/api/v10", "")
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
    if (path === "/applications/@me") return json({ id: APP, bot: { id: BOT, bot: true, username: "private bot" }, name: "private app", description: "" })
    if (path === "/users/@me") return json({ id: BOT, bot: true, username: "private bot" })
    if (path === `/channels/${CHANNEL}`) return json({ id: CHANNEL, guild_id: GUILD, type: 0, parent_id: null, permission_overwrites: [] })
    if (path === `/guilds/${GUILD}`) return json({ id: GUILD, owner_id: "900000000000000003", name: "private guild" })
    if (path === `/guilds/${GUILD}/members/${BOT}`) return json({ user: { id: BOT, bot: true }, roles: [], communication_disabled_until: null })
    if (path === `/guilds/${GUILD}/roles`) return json([{ id: GUILD, permissions: permissions.toString(), position: 0, managed: false, name: "private everyone" }])
    if (path === `/channels/${CHANNEL}/messages/${MESSAGE}` && init?.method === "PATCH") {
      patches += 1
      if (mode === "rate-limit") return json({ message: "private provider error", code: 20028 }, 429)
      const form = typeof init.body === "string" ? null : await new Response(init.body as Blob).formData()
      const payload = JSON.parse(form ? String(form.get("payload_json")) : init.body as string) as Record<string, unknown>
      seen.push(payload)
      assert.deepEqual(payload.allowed_mentions, { parse: [], roles: [], users: [], replied_user: false })
      const attachments = (payload.attachments as { id: string; filename?: string; description?: string }[]).map(item => {
        const retained = (message.attachments as ReturnType<typeof file>[]).find(before => before.id === item.id)
        if (retained) return retained
        const upload = form?.get(`files[${item.id}]`) as File | null
        assert.ok(upload)
        return { ...file(NEW, item.filename!, upload.size), ...(item.description === undefined ? {} : { description: item.description }) }
      })
      const embeds = (payload.embeds as { title: string; image?: { url: string } }[] | undefined)?.map(embed => {
        if (!embed.image?.url.startsWith("attachment://")) return embed
        const selected = attachments.find(attachment => `attachment://${attachment.filename}` === embed.image!.url)!
        return { ...embed, image: { url: selected.url } }
      })
      message = { ...message, attachments: attachments.reverse(), ...(embeds === undefined ? {} : { embeds }), ...(Object.hasOwn(payload, "content") ? { content: payload.content, mention_everyone: false, mentions: [], mention_roles: [] } : {}), edited_timestamp: "2026-11-23T10:00:01.000Z" }
      return json(mode === "bad-response" ? { id: MESSAGE } : message)
    }
    if (path === `/channels/${CHANNEL}/messages/${MESSAGE}` && init?.method === "GET") {
      reads += 1
      if (patches > 0) postPatchReads += 1
      if (mode === "bad-readback" && patches > 0) return json({ ...message, attachments: [] })
      if (mode === "rich-read-failed" && patches > 0) return json({ code: 0, message: "private provider response" }, 503)
      if (mode === "rich-wrong-inline" && patches > 0) return json({ ...message, embeds: [{ title: "Revised", image: { url: file(KEEP, "kept.txt").url } }] })
      return json(message)
    }
    throw new Error("Unexpected synthetic route")
  } })
  const request = { channelId: CHANNEL, messageId: MESSAGE, attachments: [{ kind: "retain" as const, attachmentId: KEEP }], operationKey: "message-attachment-edit-real-0001" }
  const coordinate = coordinator.run.bind(coordinator)
  coordinator.run = async function<T>(intent: Parameters<FileWriteCoordinator["run"]>[0], operation: () => Promise<T>, options?: Parameters<FileWriteCoordinator["run"]>[2]) {
    claims += 1
    assert.deepEqual(intent.targets, [{ kind: "channel", id: CHANNEL }, { kind: "message", id: MESSAGE }])
    if (mode === "rich-drift") message = { ...message, embeds: [{ title: "Externally changed" }] }
    if (mode === "mutate-input") { request.channelId = "200000000000000002"; request.attachments[0]!.attachmentId = REMOVE; request.operationKey = "changed-operation-key-0002" }
    return coordinate(intent, operation, options)
  }
  const config = loadFixtureConfig({ token: "synthetic-test-token", readScope: { channelIds: [CHANNEL] }, capabilities: { messageAttachmentEditing: true, embedMessages: mode !== "rich-missing-scope" }, scopes: { messageAttachmentEditChannelIds: [CHANNEL], embedMessageChannelIds: [CHANNEL], embedMessageOrigins: mode === "rich-missing-origin" ? [] : ["https://cdn.discordapp.com", "https://example.invalid"] }, storage: { attachmentRoots: [root] }, limits: { interactionMinWriteIntervalMs: 0 } })
  const service = new ConnectorService({ config, client, activityStore: activity, operationStore: store, writeCoordinator: coordinator, messageAttachmentEditOptions: { clock: () => new Date(NOW), planKey: new Uint8Array(32).fill(9) } })
  const restart = () => {
    const operationStore = new FileOperationStore(join(root, "operations"))
    return new ConnectorService({ config, client, activityStore: activity, operationStore,
      writeCoordinator: new FileWriteCoordinator(join(root, "coordination"), operationStore),
      messageAttachmentEditOptions: { clock: () => new Date(NOW), planKey: new Uint8Array(32).fill(9) } })
  }
  return { root, filePath, service, request, store, coordinator, activityPath, seen, restart, counters: () => ({ patches, reads, claims, postPatchReads }), setMessage: (value: Record<string, unknown>) => { message = { ...message, ...value } } }
}

async function assertPrivateRecords(root: string): Promise<void> {
  async function walk(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) await walk(child)
      else if (entry.name !== "private-source.txt") assert.doesNotMatch(await readFile(child, "utf8"), /private existing|private upload|private bot|private everyone|private guild|kept\.txt|removed\.txt|selected\.txt|old\.png|revised\.png|filePath|filename|description|proxy_url|https:\/\/|attachments"/u)
    }
  }
  await walk(root)
}

test("attachment edit real facade removes excluded IDs, preserves pinned caption and independently reads metadata", async context => {
  const f = await fixture(context)
  const plan = await f.service.planMessageAttachmentEdit(f.request)
  assert.deepEqual(plan.target.removedAttachmentIds, [REMOVE])
  const outputContext = { request: f.request, applicationId: APP, botId: BOT, maximumBytes: 10_485_760 }
  assert.deepEqual(captureMessageAttachmentEditMcpPlan(plan, outputContext), plan)
  const result = await f.service.executeMessageAttachmentEdit(f.request, plan.digest)
  assert.equal(result.status, "completed")
  assert.deepEqual(captureMessageAttachmentEditMcpResult(result, outputContext, plan.digest), result)
  assert.deepEqual(result.attachments.map(item => item.id), [KEEP])
  assert.equal(f.counters().patches, 1)
  assert.equal(f.counters().claims, 1)
  assert.equal((await f.coordinator.list()).claims.length, 0)
  assert.equal((await f.store.get("message-attachment-edit", operationKeyHash(f.request.operationKey)))?.resourceId, MESSAGE)
  await assertPrivateRecords(f.root)
})

test("attachment edit real facade combines retained IDs and owned uploads with response reordering", async context => {
  const f = await fixture(context)
  const request = { ...f.request, attachments: [{ kind: "retain" as const, attachmentId: KEEP }, { kind: "upload" as const, filePath: f.filePath, filename: "selected.txt", description: "private description" }], content: "replacement" }
  const plan = await f.service.planMessageAttachmentEdit(request)
  const outputContext = { request, applicationId: APP, botId: BOT, maximumBytes: 10_485_760 }
  assert.deepEqual(captureMessageAttachmentEditMcpPlan(plan, outputContext), plan)
  const result = await f.service.executeMessageAttachmentEdit(request, plan.digest)
  assert.deepEqual(captureMessageAttachmentEditMcpResult(result, outputContext, plan.digest), result)
  assert.deepEqual(result.attachments.map(item => item.id).sort(), [KEEP, NEW])
  assert.equal(f.counters().patches, 1)
  await assertPrivateRecords(f.root)
})

test("attachment edit real noop performs no claim, PATCH, receipt or activity", async context => {
  const f = await fixture(context)
  f.setMessage({ attachments: [file(KEEP, "kept.txt")] })
  const plan = await f.service.planMessageAttachmentEdit(f.request)
  assert.equal(plan.writeRequired, false)
  const result = await f.service.executeMessageAttachmentEdit(f.request, plan.digest)
  assert.equal(result.status, "already-current")
  assert.equal(result.activityId, null)
  assert.equal(f.counters().claims, 0)
  assert.equal(f.counters().patches, 0)
  assert.equal(await f.store.get("message-attachment-edit", operationKeyHash(f.request.operationKey)), undefined)
  await assert.rejects(readFile(f.activityPath), { code: "ENOENT" })
})

test("attachment edit real facade captures exact intent before coordinator callbacks", async context => {
  const f = await fixture(context, "mutate-input")
  const plan = await f.service.planMessageAttachmentEdit(f.request)
  const result = await f.service.executeMessageAttachmentEdit(f.request, plan.digest)
  assert.equal(result.channelId, CHANNEL)
  assert.deepEqual(result.attachments.map(item => item.id), [KEEP])
  assert.equal(result.operationKeyHash, operationKeyHash("message-attachment-edit-real-0001"))
  assert.equal(f.counters().patches, 1)
})

test("attachment edit real facade retains uncertainty and refuses malformed immediate response without rescue", async context => {
  for (const mode of ["bad-response", "bad-readback", "rate-limit", "deny-pending"] as const) await context.test(mode, async child => {
    const f = await fixture(child, mode)
    const plan = await f.service.planMessageAttachmentEdit(f.request)
    await assert.rejects(f.service.executeMessageAttachmentEdit(f.request, plan.digest))
    assert.equal(f.counters().patches, mode === "deny-pending" ? 0 : 1)
    const receipt = await f.store.get("message-attachment-edit", operationKeyHash(f.request.operationKey))
    assert.equal(receipt?.status, mode === "deny-pending" ? "failed" : "uncertain")
    assert.equal((await f.coordinator.list()).claims.length, mode === "deny-pending" ? 0 : 1)
    if (mode === "bad-response" || mode === "rate-limit") assert.equal(f.counters().postPatchReads, 0)
    await assertPrivateRecords(f.root)
  })
})

test("attachment edit facade rejects a non-string digest without invoking coercion", async context => {
  const f = await fixture(context)
  let callbacks = 0
  await assert.rejects(f.service.executeMessageAttachmentEdit(f.request, { toString() { callbacks += 1; return "invalid" } } as never), /digest/u)
  assert.equal(callbacks, 0)
  assert.deepEqual(f.counters(), { patches: 0, reads: 0, claims: 0, postPatchReads: 0 })
})

test("rich attachment edit retains the PDF and replaces the selected inline upload", async context => {
  for (const mode of [undefined, "rich-wrong-inline", "rich-read-failed", "rich-drift"] as const) await context.test(mode ?? "replacement", async child => {
    const f = await fixture(child, mode)
    f.setMessage({ attachments: [file(KEEP, "kept.txt"), file(REMOVE, "old.png")],
      embeds: [{ title: "Before", image: { url: file(REMOVE, "old.png").url } }] })
    const request = { ...f.request, attachments: [...f.request.attachments,
      { kind: "upload" as const, filePath: f.filePath, filename: "revised.png" }],
      presentation: { kind: "replace" as const, embeds: [{ title: "Revised" }],
        inlineUploads: [{ embedIndex: 0, position: "image" as const, filename: "revised.png" }] } }
    const plan = await f.service.planMessageAttachmentEdit(request)
    assert.deepEqual(plan.message.presentation?.inlineUploads.map(binding => binding.attachmentId), [REMOVE])
    assert.deepEqual(plan.target.removedAttachmentIds, [REMOVE])
    assert.equal(plan.target.presentation?.kind, "replace")
    assert.deepEqual(captureMessageAttachmentEditMcpPlan(plan, { request, applicationId: APP, botId: BOT, maximumBytes: 10_485_760 }), plan)
    const execute = () => f.service.executeMessageAttachmentEdit(request, plan.digest)
    if (mode) await assert.rejects(execute)
    else assert.equal((await execute()).status, "completed")
    assert.equal(f.counters().patches, mode === "rich-drift" ? 0 : 1)
    if (mode !== "rich-drift") {
      assert.deepEqual(f.seen[0]?.embeds, [{ title: "Revised", image: { url: "attachment://revised.png" } }])
      await assert.rejects(execute)
      await assert.rejects(f.restart().executeMessageAttachmentEdit(request, plan.digest))
      assert.equal(f.counters().patches, 1)
      assert.equal((await f.store.get("message-attachment-edit", operationKeyHash(request.operationKey)))?.status,
        mode ? "uncertain" : "completed")
    }
    await assertPrivateRecords(f.root)
  })
})

test("rich attachment edit preserves or clears presentation only when explicitly selected", async context => {
  for (const action of ["preserve", "clear", "remove-reference", "omit"] as const) await context.test(action, async child => {
    const f = await fixture(child)
    f.setMessage({ attachments: [file(KEEP, "kept.txt"), file(REMOVE, "old.png")],
      embeds: [{ title: "Before", image: { url: file(REMOVE, "old.png").url } }] })
    const request = action === "omit" ? f.request : { ...f.request,
      ...(action === "preserve" ? { attachments: [{ kind: "retain" as const, attachmentId: REMOVE }] } : {}),
      presentation: { kind: action === "clear" ? "clear" as const : "preserve" as const } }
    if (action === "omit" || action === "remove-reference") {
      await assert.rejects(f.service.planMessageAttachmentEdit(request))
      assert.equal(f.counters().patches, 0)
    } else {
      const plan = await f.service.planMessageAttachmentEdit(request)
      assert.equal((await f.service.executeMessageAttachmentEdit(request, plan.digest)).status, "completed")
      if (action === "preserve") assert.ok(!Object.hasOwn(f.seen[0]!, "embeds"))
      else assert.deepEqual(f.seen[0]?.embeds, [])
    }
  })
})

test("rich attachment edits require independent embed and external origin authority", async context => {
  for (const mode of ["rich-missing-scope", "rich-missing-origin"] as const) await context.test(mode, async child => {
    const f = await fixture(child, mode)
    const request = { ...f.request, presentation: { kind: "replace" as const,
      embeds: [{ title: "Revised", imageUrl: "https://example.invalid/graphic.png" }] } }
    await assert.rejects(f.service.planMessageAttachmentEdit(request))
    assert.equal(f.counters().patches, 0)
  })
})

test("rich replacement rejects authored media aliases of retained or removed current attachments", async context => {
  const f = await fixture(context)
  f.setMessage({ attachments: [file(KEEP, "kept.png"), file(REMOVE, "removed.png")] })
  for (const [id, name] of [[KEEP, "kept.png"], [REMOVE, "removed.png"]] as const) {
    const imageUrl = `${file(id, name).url}?ex=abcdef12&is=abcdef11&hm=${"a".repeat(64)}`
    const request = { ...f.request, presentation: { kind: "replace" as const, embeds: [{ title: "Replacement", imageUrl }] } }
    await assert.rejects(f.service.planMessageAttachmentEdit(request))
  }
  assert.equal(f.counters().patches, 0)
})

test("preserving a rich layout refuses noncanonical aliases of its authenticated attachment", async context => {
  const f = await fixture(context)
  const image = file(REMOVE, "old.png")
  for (const url of [`${image.url}#preview`, image.proxy_url, image.url.replace("/old.png", "/%6Fld.png")]) {
    f.setMessage({ attachments: [file(KEEP, "kept.txt"), image], embeds: [{ title: "Before", image: { url } }] })
    await assert.rejects(f.service.planMessageAttachmentEdit({ ...f.request, presentation: { kind: "preserve" } }))
  }
  assert.equal(f.counters().patches, 0)
})
