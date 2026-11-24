import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { ConnectorService } from "../src/service.js"
import type { DirectMessageChangeRequest } from "../src/direct-message-service.js"
import type { RequestOptions } from "../src/types.js"
import { loadFixtureConfig } from "./config-fixture.js"

const RECIPIENT = "100000000000000001"
const APPLICATION = "900000000000000001"
const BOT = "900000000000000002"
const CHANNEL = "200000000000000001"
const MESSAGE = "300000000000000001"
const REPLY = "300000000000000002"
const DIGEST = `hmac-sha256:${"c".repeat(64)}`
const REQUEST = { action: "edit", recipientId: RECIPIENT, channelId: CHANNEL, messageId: MESSAGE, operationKey: "embed-caption-facade-operation", reviewReason: "Replace only the reviewed caption", message: { kind: "embed-caption", content: "" } } as unknown as DirectMessageChangeRequest

async function directory(context: test.TestContext): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "guildcontrol-caption-facade-"))
  context.after(() => rm(path, { recursive: true, force: true }))
  return path
}

test("embed caption facade captures owned request and options without executing accessors", async context => {
  const root = await directory(context)
  let callbacks = 0
  let identityCalls = 0
  const config = loadFixtureConfig({ stateHome: root, token: "synthetic-caption-facade-token", capabilities: { directMessageEditing: true }, scopes: { directMessageUserIds: [RECIPIENT] } })
  const service = new ConnectorService({ config, clientOptions: { fetchImplementation: async () => { identityCalls++; throw new Error("Unexpected identity contact") } } })
  for (const method of ["planDirectMessageChange", "verifyDirectMessageChange", "executeDirectMessageChange"] as const) {
    const call = (request: DirectMessageChangeRequest, options: RequestOptions = {}) => method === "executeDirectMessageChange" ? service[method](request, DIGEST, options) : service[method](request, options)
    const request = { ...REQUEST, message: { kind: "embed-caption", get content() { callbacks++; return "Private accessor caption" } } } as unknown as DirectMessageChangeRequest
    await assert.rejects(call(request))
    assert.equal(callbacks, 0)
    await assert.rejects(call(REQUEST, { get signal() { callbacks++; return undefined } } as unknown as RequestOptions))
    const inheritedOptions = Object.create({ get signal() { callbacks++; return undefined } }) as RequestOptions
    await assert.rejects(call(REQUEST, inheritedOptions))
  }
  await assert.rejects(service.executeDirectMessageChange(REQUEST, { toString() { callbacks++; return DIGEST } } as unknown as string))
  assert.equal(callbacks, 0)
  assert.equal(identityCalls, 0)
})

test("embed caption facade uses content-only native PATCH and independently verifies preserved embeds and reply", async context => {
  for (const variant of ["static-empty", "rich-reply-whitespace", "noop"] as const) {
    const root = await directory(context)
    const config = loadFixtureConfig({ stateHome: root, token: "synthetic-caption-native-token", capabilities: { directMessageEditing: true, directMessageAudit: true }, scopes: { directMessageUserIds: [RECIPIENT] } })
    const recipient = { id: RECIPIENT, username: "Private caption recipient", bot: false, system: false }
    const caption = variant === "static-empty" ? "" : variant === "noop" ? "Private existing caption" : "   "
    const embeds = variant === "rich-reply-whitespace" ? [{ type: "rich", image: { url: "https://example.com/preserved.png", proxy_url: "https://images-ext-1.discordapp.net/external/preserved", width: 10, height: 10 } }] : [{ type: "rich", title: "Private preserved title" }]
    const reference = variant === "rich-reply-whitespace" ? { type: 0, channel_id: CHANNEL, message_id: REPLY } : undefined
    let current: Record<string, unknown> = { id: MESSAGE, channel_id: CHANNEL, author: { id: BOT, bot: true }, content: "Private existing caption", embeds, components: [], attachments: [], mentions: [], mention_roles: [], mention_everyone: false, pinned: false, tts: false, flags: 0, type: reference ? 19 : 0, timestamp: "2026-11-24T00:00:00.000Z", edited_timestamp: null, ...(reference ? { message_reference: reference } : {}) }
    const calls: { method: string; path: string; body: unknown }[] = []
    const service = new ConnectorService({ config, clientOptions: { fetchImplementation: async (input, options) => {
      const url = new URL(String(input))
      assert.equal(url.origin, "https://discord.com")
      const path = url.pathname.replace(/^\/api\/v10/u, "")
      const method = options?.method ?? "GET"
      const body = typeof options?.body === "string" ? JSON.parse(options.body) as Record<string, unknown> : null
      calls.push({ method, path, body })
      const response = (value: unknown) => new Response(JSON.stringify(value), { status: 200 })
      if (path === "/applications/@me") return response({ id: APPLICATION, name: "Private caption application", description: "", bot: { id: BOT, bot: true } })
      if (path === "/users/@me") return response({ id: BOT, bot: true, username: "Private caption bot" })
      if (path === `/users/${RECIPIENT}`) return response(recipient)
      if (path === `/channels/${CHANNEL}`) return response({ id: CHANNEL, type: 1, recipients: [recipient] })
      if (path === `/channels/${CHANNEL}/messages/${MESSAGE}` && method === "PATCH") {
        assert.deepEqual(body, { content: caption, allowed_mentions: { parse: [], replied_user: false, roles: [], users: [] } })
        current = { ...current, content: body.content }
        return response(current)
      }
      if (path === `/channels/${CHANNEL}/messages/${MESSAGE}` && method === "GET") return response(current)
      throw new Error(`Unexpected controlled route ${method} ${path}`)
    } } })
    const request = { ...REQUEST, message: { kind: "embed-caption", content: caption } } as unknown as DirectMessageChangeRequest
    const plan = await service.planDirectMessageChange(request)
    assert.equal(calls.filter(row => row.method === "PATCH").length, 0)
    const result = await service.executeDirectMessageChange(request, plan.digest)
    assert.equal(result.status, variant === "noop" ? "already-current" : "completed")
    assert.equal(calls.filter(row => row.method === "PATCH").length, variant === "noop" ? 0 : 1)
    assert.deepEqual(current.embeds, embeds)
    assert.deepEqual(current.message_reference, reference)
    assert.equal(current.content, caption)
    if (variant !== "noop") {
      const verification = await service.verifyDirectMessageChange(request)
      assert.equal(verification.requestMatched, true)
      assert.equal(verification.readbackMatched, true)
    }
    const files: string[] = []
    async function collect(path: string): Promise<void> {
      for (const entry of await readdir(path, { withFileTypes: true })) {
        const child = join(path, entry.name)
        if (entry.isDirectory()) await collect(child)
        else files.push(await readFile(child, "utf8"))
      }
    }
    await collect(root)
    assert.doesNotMatch(files.join("\n"), /Private |example\.com|preserved\.png|proxy_url|embed-caption-facade-operation/u)
  }
})
