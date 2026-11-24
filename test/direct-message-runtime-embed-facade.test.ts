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
const PLANNING_TIME = "2026-11-24T00:00:00.000Z"
const EXECUTION_TIME = "2026-11-24T12:34:56.789Z"
const DIGEST = `hmac-sha256:${"c".repeat(64)}`
const REQUEST = { action: "edit", recipientId: RECIPIENT, channelId: CHANNEL, messageId: MESSAGE, operationKey: "runtime-embed-facade-operation", reviewReason: "Select a fresh execution-time label", message: { kind: "timed-embed", timestampMode: "execution-now", embed: { title: "Private timed presentation", imageUrl: "https://example.com/private-timed.png" } } } as unknown as DirectMessageChangeRequest

async function directory(context: test.TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-timed-facade-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test("timed embed facade captures exact request and options without running accessors", async context => {
  const root = await directory(context)
  let callbacks = 0
  let requests = 0
  const config = loadFixtureConfig({ stateHome: root, token: "synthetic-timed-facade-token", capabilities: { directMessageEditing: true }, scopes: { directMessageUserIds: [RECIPIENT] } })
  const service = new ConnectorService({ config, clientOptions: { fetchImplementation: async () => { requests++; throw new Error("Unexpected identity request") } } })
  for (const method of ["planDirectMessageChange", "verifyDirectMessageChange", "executeDirectMessageChange"] as const) {
    const invoke = (request: DirectMessageChangeRequest, options: RequestOptions = {}) => method === "executeDirectMessageChange" ? service[method](request, DIGEST, options) : service[method](request, options)
    const request = { ...REQUEST, message: { kind: "timed-embed", timestampMode: "execution-now", get embed() { callbacks++; return { title: "Private callback" } } } } as unknown as DirectMessageChangeRequest
    await assert.rejects(invoke(request))
    assert.equal(callbacks, 0)
    await assert.rejects(invoke(REQUEST, { get signal() { callbacks++; return undefined } } as unknown as RequestOptions))
    await assert.rejects(invoke(REQUEST, Object.create({ get signal() { callbacks++; return undefined } }) as RequestOptions))
  }
  await assert.rejects(service.executeDirectMessageChange(REQUEST, { toString() { callbacks++; return DIGEST } } as unknown as string))
  assert.equal(callbacks, 0)
  assert.equal(requests, 0)
})

test("timed embed facade selects execution-time ISO evidence and authenticates restart without replay", async context => {
  const root = await directory(context)
  const config = loadFixtureConfig({ stateHome: root, token: "synthetic-timed-native-token", capabilities: { directMessageEditing: true, directMessageAudit: true }, scopes: { directMessageUserIds: [RECIPIENT] } })
  const recipient = { id: RECIPIENT, username: "Private recipient", bot: false, system: false }
  let now = PLANNING_TIME
  let writes = 0
  let current: Record<string, unknown> = { id: MESSAGE, channel_id: CHANNEL, author: { id: BOT, bot: true }, content: "Private retained caption", embeds: [{ title: "Private prior presentation" }], components: [], attachments: [], mentions: [], mention_roles: [], mention_everyone: false, pinned: false, tts: false, flags: 0, type: 19, timestamp: PLANNING_TIME, edited_timestamp: null, message_reference: { type: 0, channel_id: CHANNEL, message_id: REPLY } }
  const fetchImplementation: typeof fetch = async (input, options) => {
    const url = new URL(String(input))
    assert.equal(url.origin, "https://discord.com")
    const path = url.pathname.replace(/^\/api\/v10/u, "")
    const method = options?.method ?? "GET"
    const response = (value: unknown) => Response.json(value)
    if (path === "/applications/@me") return response({ id: APPLICATION, name: "Private application", description: "", bot: { id: BOT, bot: true } })
    if (path === "/users/@me") return response({ id: BOT, bot: true, username: "Private bot" })
    if (path === `/users/${RECIPIENT}`) return response(recipient)
    if (path === `/channels/${CHANNEL}`) return response({ id: CHANNEL, type: 1, recipients: [recipient] })
    if (path === `/channels/${CHANNEL}/messages/${MESSAGE}` && method === "PATCH") {
      const body = JSON.parse(String(options?.body)) as Record<string, unknown>
      assert.deepEqual(Object.keys(body).sort(), ["allowed_mentions", "content", "embeds"])
      assert.deepEqual(body.allowed_mentions, { parse: [], replied_user: false, roles: [], users: [] })
      assert.equal(body.content, "Private retained caption")
      const embeds = body.embeds as Record<string, unknown>[]
      assert.equal(embeds.length, 1)
      assert.equal(embeds[0]!.timestamp, EXECUTION_TIME)
      assert.equal(embeds[0]!.title, "Private timed presentation")
      writes++
      current = { ...current, content: body.content, embeds: body.embeds }
      return response(current)
    }
    if (path === `/channels/${CHANNEL}/messages/${MESSAGE}` && method === "GET") return response(current)
    throw new Error(`Unexpected controlled timed route ${method} ${path}`)
  }
  const create = () => new ConnectorService({ config, clientOptions: { fetchImplementation }, directMessageOptions: { clock: () => new Date(now) } })
  const service = create()
  const plan = await service.planDirectMessageChange(REQUEST)
  assert.equal(writes, 0)
  assert.equal(plan.effect, "change")
  assert.doesNotMatch(JSON.stringify(plan.desired.message), /2026-11-24T/u)
  now = EXECUTION_TIME
  assert.equal((await service.executeDirectMessageChange(REQUEST, plan.digest)).status, "completed")
  assert.equal(writes, 1)
  now = "2026-11-25T00:00:00.000Z"
  const restarted = create()
  assert.equal((await restarted.verifyDirectMessageChange(REQUEST)).requestMatched, true)
  assert.equal((await restarted.executeDirectMessageChange(REQUEST, plan.digest)).recovered, true)
  assert.equal(writes, 1)
  current = { ...current, embeds: (current.embeds as Record<string, unknown>[]).map(row => ({ ...row, timestamp: "2026-11-24T12:34:56.790Z" })) }
  assert.equal((await restarted.verifyDirectMessageChange(REQUEST)).requestMatched, false)
  const values: string[] = []
  async function collect(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) await collect(child)
      else values.push(await readFile(child, "utf8"))
    }
  }
  await collect(root)
  assert.doesNotMatch(values.join("\n"), /Private |example\.com|private-timed|"timestampMode"|"embed"|runtime-embed-facade-operation/u)
})
