import assert from "node:assert/strict"
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { connectReviewedWebhookClient, callReviewedThreadTool, structured, signedState, APPROVAL } from "./reviewed-webhook-thread-protocol.js"
import { JsonlActivityLog } from "../src/activity-log.js"
import { DiscordClient } from "../src/discord-client.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import type { WebhookCompositionRequest } from "../src/webhook-composition.js"
import { WebhookCredentialStore } from "../src/webhook-credential-store.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const GUILD = "100"
const PARENT = "200"
const WEBHOOK = "300"
const BOT = "400"
const APP = "500"
const THREAD = "600"
const MESSAGE = "700"
const TOKEN = "synthetic-private-webhook-token"
const TIME = "2026-12-02T10:00:00.000Z"
const PERMISSIONS = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY
  | DISCORD_PERMISSIONS.SEND_MESSAGES | DISCORD_PERMISSIONS.SEND_MESSAGES_IN_THREADS | DISCORD_PERMISSIONS.SEND_POLLS
const BASE = { guildId: GUILD, channelId: PARENT, webhookId: WEBHOOK }
type Row = Record<string, unknown>

async function fixture(t: test.TestContext, fault?: "readback" | "bad-ack" | "interrupt" | "credential-drift" | "abort") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "webhook-composition-")))
  t.after(() => rm(root, { recursive: true, force: true }))
  const credentials = join(root, "credentials")
  await mkdir(credentials, { mode: 0o700 })
  const vault = new WebhookCredentialStore(credentials)
  await vault.write(WEBHOOK, TOKEN)
  const diagram = join(root, "local-diagram.png"), pdf = join(root, "local-notes.pdf")
  await writeFile(diagram, "synthetic diagram")
  await writeFile(pdf, "synthetic notes")
  const logPath = join(root, "activity.jsonl")
  const audit = new JsonlActivityLog(logPath)
  const operationsDir = join(root, "operations"), coordinationDir = join(root, "coordination")
  const store = new FileOperationStore(operationsDir)
  const controller = new AbortController()
  let activeToken = TOKEN, last: Row | undefined, writes = 0, exactReads = 0, credentialReads = 0, nextAttachment = 800
  const seen: { body: Row; method: string; query: string }[] = []
  const activity = { list: audit.list.bind(audit), async append(entry: Parameters<typeof audit.append>[0]) {
    await audit.append(entry)
    if (entry.status !== "pending") return
    if (fault === "abort") controller.abort()
    if (fault === "credential-drift") {
      await vault.remove(WEBHOOK)
      activeToken = "rotated-synthetic-private-webhook-token"
      await vault.write(WEBHOOK, activeToken)
    }
  } }
  const client = new DiscordClient({ token: "synthetic-private-bot-token", apiBaseUrl: "https://discord.invalid/api/v10",
    fetchImplementation: async (resource, init) => {
      const url = new URL(String(resource)), path = url.pathname.replace("/api/v10", "")
      const method = init?.method ?? "GET"
      if (path === "/applications/@me" || path === "/oauth2/applications/@me") return Response.json({ id: APP, bot: { id: BOT, bot: true } })
      if (path === "/users/@me") return Response.json({ id: BOT, bot: true, username: "private bot" })
      if (path === `/guilds/${GUILD}`) return Response.json({ id: GUILD, name: "private guild", owner_id: "999" })
      if (path === `/guilds/${GUILD}/members/${BOT}`) return Response.json({ user: { id: BOT, bot: true, username: "private bot" }, roles: [] })
      if (path === `/guilds/${GUILD}/roles`) return Response.json([{ id: GUILD, permissions: PERMISSIONS.toString(), position: 0, managed: false, name: "@everyone", color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, flags: 0, hoist: false, mentionable: false, icon: null, unicode_emoji: null }])
      if (path === `/channels/${PARENT}`) return Response.json({ id: PARENT, guild_id: GUILD, type: 0, name: "private channel", permission_overwrites: [] })
      if (path === `/channels/${THREAD}`) return Response.json({ id: THREAD, guild_id: GUILD, type: 11, parent_id: PARENT, owner_id: "900", name: "private thread",
        thread_metadata: { archived: false, locked: false, archive_timestamp: TIME, auto_archive_duration: 1440, create_timestamp: null } })
      const webhookRoute = `/webhooks/${WEBHOOK}/${activeToken}`
      assert.ok(path === webhookRoute || path === webhookRoute + `/messages/${MESSAGE}`, "Unexpected synthetic route")
      assert.equal(new Headers(init?.headers).has("authorization"), false)
      const destination = url.searchParams.get("thread_id") ?? PARENT
      if (method === "GET" && path === webhookRoute) {
        credentialReads++
        return Response.json({ id: WEBHOOK, type: 1, guild_id: GUILD, channel_id: PARENT, name: "Private releases", avatar: null, application_id: null })
      }
      if (method === "GET") {
        exactReads++
        assert.equal(last?.channel_id, destination)
        if (fault === "readback") return Response.json({ code: 0, message: "private response" }, { status: 503 })
        return Response.json(last)
      }
      if (method === "POST") assert.equal(url.searchParams.get("wait"), "true")
      assert.ok(method === "POST" || method === "PATCH")
      writes++
      if (fault === "interrupt") throw new Error("private interruption")
      const multipart = init?.body instanceof Blob ? await new Response(init.body).formData() : null
      const body = JSON.parse(multipart ? String(multipart.get("payload_json")) : String(init?.body)) as Row
      seen.push({ body, method, query: url.search })
      assert.deepEqual(body.allowed_mentions, { parse: [], roles: [], users: [], replied_user: false })
      const before = (last?.attachments ?? []) as { id: string; filename: string; url: string }[]
      const attachments = (body.attachments as { id: string; filename: string; description?: string }[] | undefined)?.map(row => {
        const keep = before.find(file => file.id === row.id)
        if (keep) return keep
        const upload = multipart?.get(`files[${row.id}]`)
        assert.ok(upload instanceof Blob)
        const id = String(nextAttachment++), fileUrl = `https://cdn.discordapp.com/attachments/${destination}/${id}/${row.filename}`
        return { id, filename: row.filename, size: upload.size, url: fileUrl, proxy_url: fileUrl, ...(row.description === undefined ? {} : { description: row.description }) }
      }) ?? before
      const embeds = (body.embeds as { title: string; image?: { url: string } }[] | undefined)?.map(embed => {
        const url = embed.image?.url
        if (!url?.startsWith("attachment://")) return embed
        return { ...embed, image: { url: attachments.find(row => `attachment://${row.filename}` === url)!.url } }
      }) ?? last?.embeds ?? []
      const components = (body.components as Row[] | undefined)?.map((row, index) => ({ ...row, id: index + 1 })) ?? []
      if (components.length) {
        assert.equal(url.searchParams.get("with_components"), "true")
        for (const key of ["content", "embeds", "attachments", "poll"]) assert.ok(!Object.hasOwn(body, key))
      }
      const pollRequest = body.poll as { question: Row; answers: Row[]; duration: number; allow_multiselect: boolean; layout_type: number } | undefined
      const poll = pollRequest && { question: pollRequest.question, answers: pollRequest.answers.map((row, i) => ({ ...row, answer_id: i + 1 })),
        expiry: new Date(Date.parse(TIME) + pollRequest.duration * 3600_000).toISOString(), allow_multiselect: pollRequest.allow_multiselect, layout_type: pollRequest.layout_type }
      last = { id: MESSAGE, channel_id: destination, guild_id: GUILD, type: 0, author: { id: WEBHOOK,
        username: body.username ?? (last?.author as Row | undefined)?.username ?? "Private releases", bot: true },
        webhook_id: WEBHOOK, content: body.content ?? last?.content ?? "", timestamp: TIME,
        edited_timestamp: method === "PATCH" ? "2026-12-02T10:00:01.000Z" : null, pinned: false, tts: false,
        flags: body.flags ?? 0, mentions: [], mention_roles: [], mention_everyone: false,
        attachments, embeds, components, ...(poll ? { poll } : {}) }
      return Response.json(fault === "bad-ack" ? { ...last, webhook_id: "301" } : last)
    } })
  const config = loadFixtureConfig({ token: "synthetic-private-bot-token", identity: { applicationId: APP, botId: BOT },
    readScope: { guildIds: [GUILD], channelIds: [PARENT, THREAD] },
    capabilities: { pollAudit: true, pollCreation: true, webhookMessageDelivery: true, webhookMessageAudit: true, webhookMessageChanges: true,
      webhookThreadAudit: true, webhookThreadPublications: true, webhookThreadEdits: true },
    scopes: { pollChannelIds: [PARENT, THREAD], webhookMessageChannelIds: [PARENT], webhookThreadGuildIds: [GUILD], webhookThreadParentChannelIds: [PARENT],
      webhookThreadWebhookIds: [WEBHOOK], webhookThreadIds: [THREAD], webhookPublicationThreadIds: [THREAD], webhookThreadEditIds: [THREAD] },
    storage: { webhookCredentialRoot: credentials, attachmentRoots: [root] }, limits: { interactionMinWriteIntervalMs: 0 },
    tools: { toolsets: ["webhooks"] } })
  const make = (operations = store) => new ConnectorService({ config, client, activityStore: activity, operationStore: operations,
    writeCoordinator: new FileWriteCoordinator(coordinationDir, operations) })
  const service = make()
  const run = async (request: WebhookCompositionRequest) => {
    const plan = await service.planWebhookComposition(request)
    return service.executeWebhookComposition(request, plan.digest, { signal: controller.signal })
  }
  return { config, service, make: () => make(new FileOperationStore(operationsDir)), store, run, controller, seen, diagram, pdf,
    logPath, coordinator: new FileWriteCoordinator(coordinationDir, store), counts: () => ({ writes, exactReads, credentialReads }) }
}

test("webhook composition sends and edits owned rich posts at both exact route forms", async context => {
  for (const threadId of [undefined, THREAD]) await context.test(threadId ? "existing thread" : "direct channel", async child => {
    const f = await fixture(child)
    const route = { ...BASE, ...(threadId ? { threadId } : {}) }
    const sent = await f.run({ ...route, action: "send", operationKey: "webhook-rich-send-fixture-01", username: "Release engineering",
      files: [{ filePath: f.diagram, filename: "diagram.png" }, { filePath: f.pdf, filename: "notes.pdf" }],
      embeds: [{ title: "Private release draft" }], inlineUploads: [{ embedIndex: 0, position: "image", filename: "diagram.png" }] })
    assert.equal(sent.channelId, threadId ?? PARENT)
    assert.equal(sent.messageId, MESSAGE)
    assert.deepEqual(f.seen[0]?.body.embeds, [{ title: "Private release draft", image: { url: "attachment://diagram.png" } }])
    const edited = await f.run({ ...route, action: "edit", messageId: MESSAGE, operationKey: "webhook-rich-edit-fixture-01",
      attachments: [{ kind: "retain", attachmentId: "801" }, { kind: "upload", filePath: f.diagram, filename: "updated.png" }],
      presentation: { kind: "replace", embeds: [{ title: "Private revised release" }],
        inlineUploads: [{ embedIndex: 0, position: "image", filename: "updated.png" }] } })
    assert.equal(edited.messageId, MESSAGE)
    assert.deepEqual(f.seen[1]?.body.attachments, [{ id: "801" }, { id: "0", filename: "updated.png" }])
    assert.match(f.seen[1]!.query, threadId ? /thread_id=600/u : /^$/u)
    const log = await readFile(f.logPath, "utf8")
    assert.doesNotMatch(log, /synthetic-private|Private release draft|diagram\.png|updated\.png|https:/u)
    assert.equal(f.counts().writes, 2)
  })
})

test("webhook composition respects exclusive passive V2 and classic poll semantics", async context => {
  const v2 = await fixture(context)
  const components = [{ kind: "text", content: "Private components" }, { kind: "separator" }] as const
  await v2.run({ ...BASE, action: "send", operationKey: "webhook-passive-send-fixture-01", components })
  await v2.run({ ...BASE, action: "edit", operationKey: "webhook-passive-edit-fixture-01", messageId: MESSAGE,
    components: [{ kind: "text", content: "Updated passive components" }] })
  assert.deepEqual(v2.seen.map(exchange => exchange.body.flags), [1 << 15, 1 << 15])
  const poll = await fixture(context)
  await poll.run({ ...BASE, action: "send", operationKey: "webhook-poll-send-fixture-01", content: "Private vote",
    poll: { question: "When?", answers: [{ text: "Today" }, { text: "Tomorrow" }], durationHours: 2 } })
  await assert.rejects(poll.service.planWebhookComposition({ ...BASE, action: "send", operationKey: "webhook-poll-mixed-fixture-01", components, files: [{ filePath: poll.pdf }] }))
  await assert.rejects(poll.service.planWebhookComposition({ ...BASE, action: "edit", messageId: MESSAGE,
    operationKey: "webhook-poll-edit-fixture-01", content: "Unsupported poll edit" }))
  assert.equal(poll.counts().writes, 1)
})

test("webhook composition quarantines ambiguous outcomes and never replays a reserved key", async context => {
  for (const fault of ["readback", "bad-ack", "interrupt", "credential-drift", "abort"] as const) await context.test(fault, async child => {
    const f = await fixture(child, fault)
    const request = { ...BASE, action: "send" as const, operationKey: `webhook-composition-fault-${fault}`, embeds: [{ title: "Private draft" }] }
    const plan = await f.service.planWebhookComposition(request)
    await assert.rejects(f.service.executeWebhookComposition(request, plan.digest, { signal: f.controller.signal }))
    await assert.rejects(f.make().executeWebhookComposition(request, plan.digest))
    const beforeDispatch = fault === "credential-drift" || fault === "abort"
    assert.equal(f.counts().writes, beforeDispatch ? 0 : 1)
    assert.equal((await f.store.get("webhook-message-send", operationKeyHash(request.operationKey)))?.status,
      beforeDispatch ? "failed" : "uncertain")
  })
})

test("webhook composition is bound to signed approval in the registered MCP adapter", async context => {
  const f = await fixture(context)
  const client = await connectReviewedWebhookClient(context, f.config, f.service)
  const args = { ...BASE, action: "send", operationKey: "webhook-signed-composition-fixture",
    files: [{ filePath: f.diagram, filename: "preview.png" }],
    embeds: [{ title: "Approved design" }],
    inlineUploads: [{ embedIndex: 0, position: "image", filename: "preview.png" }] }
  const execute = (value: unknown, state?: string, response?: unknown) =>
    callReviewedThreadTool(client, "execute_webhook_composition", "confirm_webhook_composition", value, state, response)
  const first = await execute(args)
  const state = signedState(first)
  assert.match(JSON.stringify(first), /Approved design/u)
  assert.doesNotMatch(JSON.stringify(first), /synthetic-private-webhook-token/u)
  const payload = JSON.parse(Buffer.from(state.split(".")[1]!, "base64url").toString("utf8")).p
  assert.deepEqual(Object.keys(payload).sort(), ["action", "planDigest", "requestDigest"])
  const changed = await execute({ ...args, inlineUploads: [{ ...args.inlineUploads[0], position: "thumbnail" }] }, state, APPROVAL)
  assert.equal(structured(changed).status, "confirmation-invalid")
  assert.equal(structured(await execute(args, state, { action: "cancel" })).status, "confirmation-declined")
  assert.equal(f.counts().writes, 0)
  const completed = await execute(args, state, APPROVAL)
  assert.equal(structured(completed).status, "completed")
  assert.equal(f.counts().writes, 1)
})

test("direct webhook composition refuses an out-of-scope destination before using its credential", async context => {
  const f = await fixture(context)
  const request = { ...BASE, action: "send" as const, operationKey: "webhook-out-of-scope-fixture", embeds: [{ title: "Draft" }] }
  for (const override of [{ channelId: "201" }, { guildId: "101" }]) {
    await assert.rejects(f.service.planWebhookComposition({ ...request, ...override }))
  }
  assert.deepEqual(f.counts(), { writes: 0, exactReads: 0, credentialReads: 0 })
})

test("webhook composition cannot sign a changed review even with an otherwise valid plan digest", async context => {
  const f = await fixture(context)
  const service = new Proxy(f.service, { get(target, key) {
    if (key === "planWebhookComposition") return async (request: WebhookCompositionRequest) => {
      const plan = await target.planWebhookComposition(request)
      return { ...plan, channelId: "201", target: { ...plan.target, username: "Unreviewed identity" } }
    }
    const value: unknown = Reflect.get(target, key, target)
    return typeof value === "function" ? value.bind(target) : value
  } })
  const client = await connectReviewedWebhookClient(context, f.config, service)
  const args = { ...BASE, action: "send", operationKey: "webhook-authenticated-projection", embeds: [{ title: "Draft" }] }
  const attempted = await callReviewedThreadTool(client, "execute_webhook_composition", "confirm_webhook_composition", args)
  assert.notEqual(attempted.resultType, "input_required")
  assert.doesNotMatch(JSON.stringify(attempted), /Unreviewed identity/u)
  assert.equal(f.counts().writes, 0)
})

test("rich webhook thread send refuses an unresolved local thread governance claim", async context => {
  const f = await fixture(context)
  const request = { ...BASE, threadId: THREAD, action: "send" as const,
    operationKey: "webhook-thread-overlap-fixture", embeds: [{ title: "Draft" }] }
  const plan = await f.service.planWebhookComposition(request)
  const operationKeyHash = "sha256:" + "3".repeat(64), digest = "hmac-sha256:" + "c".repeat(64)
  await assert.rejects(f.coordinator.run({
    kind: "thread-governance-change", operationKeyHash, planDigest: digest,
    targets: [{ kind: "channel", id: THREAD }],
  }, async () => {
    await f.store.reserve({ activityId: "blocked-thread-governance", error: null, guildId: GUILD,
      kind: "thread-governance-change", operationKeyHash, planDigest: digest, resourceId: null,
      schemaVersion: 1, status: "pending", timestamp: TIME, verification: null })
    throw new Error("Synthetic interrupted thread governance")
  }))
  assert.equal((await f.coordinator.list()).claims.length, 1)
  await assert.rejects(f.service.executeWebhookComposition(request, plan.digest), /claim|quarantin/iu)
  assert.equal(f.counts().writes, 0)
})
