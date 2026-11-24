import assert from "node:assert/strict"
import test from "node:test"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { ConnectorService } from "../src/service.js"
import type { DirectMessageChangeRequest } from "../src/direct-message-service.js"
import type { RequestOptions } from "../src/types.js"
import { loadFixtureConfig } from "./config-fixture.js"
import { InteractionLimiter } from "../src/interaction-limiter.js"
import { CONNECTOR_LIMITS } from "../src/constants.js"

const RECIPIENT = "100000000000000001"
const APPLICATION = "900000000000000001", BOT = "900000000000000002"
const CHANNEL = "200000000000000001", MESSAGE = "300000000000000001"
const REQUEST = { action: "send", acknowledgeExpectedRecipientContact: true, recipientId: RECIPIENT, operationKey: "direct-rich-facade-operation-0001", reviewReason: "Review the destination", message: { kind: "rich-embeds", embeds: [{ imageUrl: "https://example.com/reviewed.png" }] } } as const

test("rich DM facade refuses accessor-bearing request/options before callbacks or identity contact", async context => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-rich-facade-"))
  context.after(() => rm(directory, { recursive: true, force: true }))
  let callbacks = 0, calls = 0
  const config = loadFixtureConfig({ stateHome: directory, token: "synthetic-rich-facade-token", capabilities: { directMessageDelivery: true, directMessageEditing: true }, scopes: { directMessageUserIds: [RECIPIENT] } })
  const service = new ConnectorService({ config, clientOptions: { fetchImplementation: async () => { calls++; throw new Error("Unexpected identity contact") } } })
  for (const method of ["planDirectMessageChange", "verifyDirectMessageChange", "executeDirectMessageChange"] as const) {
    const value = { ...REQUEST, message: { ...REQUEST.message, embeds: [{ get imageUrl() { callbacks++; return "https://example.com/changed.png" } }] } }
    const call = (request: DirectMessageChangeRequest, options: RequestOptions) => method === "executeDirectMessageChange"
      ? service[method](request, `hmac-sha256:${"c".repeat(64)}`, options) : service[method](request, options)
    await assert.rejects(call(value as DirectMessageChangeRequest, {}))
    const inheritedKind = Object.create({ kind: "rich-embeds" }) as Record<string, unknown>
    Object.defineProperty(inheritedKind, "embeds", { enumerable: true, get() { callbacks++; return REQUEST.message.embeds } })
    await assert.rejects(call({ ...REQUEST, message: inheritedKind } as unknown as DirectMessageChangeRequest, {}))
    await assert.rejects(call(REQUEST as unknown as DirectMessageChangeRequest, { get signal() { callbacks++; return undefined } } as unknown as RequestOptions))
    const inheritedOptions = Object.create({ get signal() { callbacks++; return AbortSignal.abort() } }) as RequestOptions
    await assert.rejects(call(REQUEST as unknown as DirectMessageChangeRequest, inheritedOptions))
    const proxyPrototype = new Proxy({}, { getOwnPropertyDescriptor() { callbacks++; throw new Error("Private proxy prototype") } })
    await assert.rejects(call(REQUEST as unknown as DirectMessageChangeRequest, Object.create(proxyPrototype) as RequestOptions))
  }
  await assert.rejects(service.executeDirectMessageChange(REQUEST as unknown as DirectMessageChangeRequest, { toString() { callbacks++; return `hmac-sha256:${"c".repeat(64)}` } } as unknown as string))
  assert.equal(Object.hasOwn(Object.prototype, "signal"), false)
  Object.defineProperty(Object.prototype, "signal", { configurable: true, get() { callbacks++; return AbortSignal.abort() } })
  try { await assert.rejects(service.planDirectMessageChange(REQUEST as unknown as DirectMessageChangeRequest)) }
  finally { Reflect.deleteProperty(Object.prototype, "signal") }
  assert.equal(callbacks, 0)
  assert.equal(calls, 0)
})

test("rich DM facade uses actual native ports, content-free files and exact independent readback", async context => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-rich-facade-native-"))
  context.after(() => rm(directory, { recursive: true, force: true }))
  let now = Date.parse("2026-11-24T00:00:00.000Z"), globalCalls = 0
  const calls: { method: string; path: string; body: Record<string, unknown> | null }[] = []
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global URL fetch") })
  const config = loadFixtureConfig({ stateHome: directory, token: "synthetic-rich-facade-native-token", capabilities: { directMessageDelivery: true, directMessageEditing: true, directMessageAudit: true }, scopes: { directMessageUserIds: [RECIPIENT] } })
  const recipient = { id: RECIPIENT, username: "Private synthetic recipient", bot: false, system: false }
  let message: Record<string, unknown> | null = null
  const service = new ConnectorService({ config, directMessageOptions: { clock: () => new Date(now), limiter: new InteractionLimiter({ clock: () => now, maxWritesPerMinute: CONNECTOR_LIMITS.directMessageMaxWritesPerMinute, minWriteIntervalMs: CONNECTOR_LIMITS.directMessageMinWriteIntervalMs }) }, clientOptions: { fetchImplementation: async (input, options) => {
    const url = new URL(String(input)), path = url.pathname.replace(/^\/api\/v10/u, ""), method = options?.method ?? "GET"
    assert.equal(url.origin, "https://discord.com")
    const body = typeof options?.body === "string" ? JSON.parse(options.body) as Record<string, unknown> : null
    calls.push({ method, path, body })
    const response = (value: unknown) => new Response(JSON.stringify(value), { status: 200 })
    if (path === "/applications/@me") return response({ id: APPLICATION, name: "Private synthetic application", description: "", bot: { id: BOT, bot: true } })
    if (path === "/users/@me") return response({ id: BOT, bot: true, username: "Private synthetic bot" })
    if (path === `/users/${RECIPIENT}`) return response(recipient)
    if (path === "/users/@me/channels" || path === `/channels/${CHANNEL}`) return response({ id: CHANNEL, type: 1, recipients: [recipient] })
    if ((method === "POST" && path === `/channels/${CHANNEL}/messages`) || (method === "PATCH" && path === `/channels/${CHANNEL}/messages/${MESSAGE}`)) {
      assert.deepEqual(body?.allowed_mentions, { parse: [], replied_user: false, roles: [], users: [] })
      assert.equal(Object.hasOwn(body!, "flags"), false)
      assert.equal(Object.hasOwn(body!, "tts"), false)
      message = { id: MESSAGE, channel_id: CHANNEL, author: { id: BOT, bot: true }, content: body?.content ?? "", embeds: body?.embeds, components: [], attachments: [], mentions: [], mention_roles: [], mention_everyone: false, pinned: false, tts: false, flags: 0, type: 0, timestamp: "2026-11-24T00:00:00.000Z", edited_timestamp: null }
      return response(message)
    }
    if (path === `/channels/${CHANNEL}/messages/${MESSAGE}` && method === "GET" && message) return response(message)
    throw new Error(`Unexpected controlled route ${method} ${path}`)
  } } })
  const request = { ...REQUEST, message: { ...REQUEST.message, content: "Private reviewed caption" } } as unknown as DirectMessageChangeRequest
  const plan = await service.planDirectMessageChange(request)
  assert.deepEqual(plan.desired.linkUrls, ["https://example.com/reviewed.png"])
  assert.equal(calls.filter(row => row.method === "POST").length, 0)
  const result = await service.executeDirectMessageChange(request, plan.digest)
  assert.equal(result.status, "completed")
  assert.equal(calls.filter(row => row.method === "POST" && row.path.endsWith("/messages")).length, 1)
  assert.ok(calls.some(row => row.method === "GET" && row.path.endsWith(`/messages/${MESSAGE}`)))
  const verified = await service.verifyDirectMessageChange(request)
  assert.equal(verified.requestMatched, true)
  assert.equal(verified.readbackMatched, true)
  now += 60_000
  const edit = { action: "edit", recipientId: RECIPIENT, channelId: CHANNEL, messageId: MESSAGE, operationKey: "direct-rich-facade-edit-0001", reviewReason: "Replace the exact reviewed presentation", message: { kind: "rich-embeds", embeds: [{ title: "Static replacement without destinations" }] } } as DirectMessageChangeRequest
  const editPlan = await service.planDirectMessageChange(edit)
  assert.deepEqual(editPlan.desired.linkUrls, [])
  const edited = await service.executeDirectMessageChange(edit, editPlan.digest)
  assert.equal(edited.status, "completed")
  assert.equal((message as Record<string, unknown> | null)?.content, "Private reviewed caption")
  assert.equal(calls.filter(row => row.method === "PATCH").length, 1)
  assert.equal((await service.verifyDirectMessageChange(edit)).readbackMatched, true)
  const files: string[] = []
  async function collect(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) await collect(child)
      else files.push(await readFile(child, "utf8"))
    }
  }
  await collect(directory)
  assert.ok(files.some(value => value.includes('"messageFormat":"rich-embeds"')))
  assert.doesNotMatch(files.join("\n"), /example\.com|Private reviewed caption|Static replacement|imageUrl|Private synthetic|direct-rich-facade-operation/u)
  assert.equal(globalCalls, 0)
})
