import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { ConnectorService } from "../src/service.js"
import type { EmbedMessageRequest } from "../src/embed-message-service.js"
import type { RequestOptions } from "../src/types.js"
import { loadFixtureConfig } from "./config-fixture.js"
import { DISCORD_APPLICATION_FLAGS } from "../src/constants.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"

const GUILD = "100000000000000001"
const CHANNEL = "200000000000000001"
const APPLICATION = "900000000000000001"
const BOT = "900000000000000002"
const OTHER_APPLICATION = "900000000000000003"
const OWNER = "100000000000000002"
const ROLE = "100000000000000003"
const MESSAGE = "300000000000000001"
const TIME = "2026-11-24T00:00:00.000Z"
const DIGEST = `hmac-sha256:${"c".repeat(64)}`
const REQUEST = { action: "create", channelId: CHANNEL, delivery: "silent", embeds: [{ title: "Private silent publication" }], operationKey: "silent-embed-facade-operation" } as unknown as EmbedMessageRequest

test("silent embed facade captures selected request and options before identity or provider access", async context => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-silent-facade-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  let callbacks = 0
  let requests = 0
  const config = loadFixtureConfig({ stateHome: root, token: "synthetic-silent-facade-token", capabilities: { embedMessages: true }, scopes: { embedMessageChannelIds: [CHANNEL] }, readScope: { guildIds: [GUILD], channelIds: [CHANNEL] } })
  const service = new ConnectorService({ config, clientOptions: { fetchImplementation: async () => { requests++; throw new Error("Unexpected identity request") } } })
  for (const method of ["planEmbedMessage", "verifyEmbedMessage", "executeEmbedMessage"] as const) {
    const invoke = (request: EmbedMessageRequest, options: RequestOptions = {}) => method === "executeEmbedMessage" ? service[method](request, DIGEST, options) : service[method](request, options)
    for (const request of [
      { ...REQUEST, get delivery() { callbacks++; return "silent" } },
      { ...REQUEST, embeds: [{ get title() { callbacks++; return "Private callback" } }] },
      { ...REQUEST, delivery: undefined },
    ]) await assert.rejects(invoke(request as unknown as EmbedMessageRequest))
    await assert.rejects(invoke(REQUEST, { get signal() { callbacks++; return undefined } } as unknown as RequestOptions))
    await assert.rejects(invoke(REQUEST, Object.create({ get signal() { callbacks++; return undefined } }) as RequestOptions))
    assert.equal(callbacks, 0)
    assert.equal(requests, 0)
  }
  await assert.rejects(service.executeEmbedMessage(REQUEST, { toString() { callbacks++; return DIGEST } } as unknown as string))
  assert.equal(callbacks, 0)
  assert.equal(requests, 0)
})

test("silent embed facade uses fresh pinned identity and intent with one native publication and stable completed verification", async context => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-silent-native-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  const config = loadFixtureConfig({ stateHome: root, token: "synthetic-silent-native-token", capabilities: { embedMessages: true }, scopes: { embedMessageChannelIds: [CHANNEL] }, readScope: { guildIds: [GUILD], channelIds: [CHANNEL] } })
  const permission = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY | DISCORD_PERMISSIONS.EMBED_LINKS | DISCORD_PERMISSIONS.SEND_MESSAGES
  const state = { applicationId: APPLICATION, flags: Number(DISCORD_APPLICATION_FLAGS.gatewayMessageContent), writes: 0, reads: 0, message: null as Record<string, unknown> | null }
  const fetchImplementation: typeof fetch = async (input, options) => {
    const url = new URL(String(input))
    assert.equal(url.origin, "https://discord.com")
    const path = url.pathname.replace(/^\/api\/v10/u, "")
    const method = options?.method ?? "GET"
    if (path === "/applications/@me") return Response.json({ id: state.applicationId, name: "Private application", description: "", flags: state.flags, bot_public: false, bot_require_code_grant: false, bot: { id: BOT, bot: true } })
    if (path === "/users/@me") return Response.json({ id: BOT, bot: true, username: "Private bot" })
    if (path === `/channels/${CHANNEL}`) return Response.json({ id: CHANNEL, guild_id: GUILD, name: "Private channel", type: 0, permission_overwrites: [] })
    if (path === `/guilds/${GUILD}`) return Response.json({ id: GUILD, name: "Private guild", owner_id: OWNER })
    if (path === `/guilds/${GUILD}/members/${BOT}`) return Response.json({ user: { id: BOT, bot: true, username: "Private bot" }, roles: [ROLE] })
    if (path === `/guilds/${GUILD}/roles`) return Response.json([{ id: GUILD, managed: false, name: "@everyone", permissions: "0", position: 0 }, { id: ROLE, managed: true, name: "Private role", permissions: permission.toString(), position: 1 }])
    if (path === `/channels/${CHANNEL}/messages` && method === "POST") {
      const body = JSON.parse(String(options?.body)) as Record<string, unknown>
      assert.deepEqual(Object.keys(body).sort(), ["allowed_mentions", "embeds", "enforce_nonce", "flags", "nonce", "tts"])
      assert.equal(body.flags, 4096)
      assert.equal(body.tts, false)
      assert.equal(body.enforce_nonce, true)
      assert.deepEqual(body.allowed_mentions, { parse: [], replied_user: false })
      assert.deepEqual(body.embeds, [{ title: "Private silent publication" }])
      state.writes++
      state.message = { id: MESSAGE, guild_id: GUILD, channel_id: CHANNEL, author: { id: BOT, bot: true }, content: "", embeds: body.embeds, attachments: [], components: [], mentions: [], mention_roles: [], mention_everyone: false, pinned: false, type: 0, flags: body.flags, tts: body.tts, timestamp: TIME, edited_timestamp: null, nonce: body.nonce, sticker_items: [] }
      return Response.json(state.message)
    }
    if (path === `/channels/${CHANNEL}/messages/${MESSAGE}` && method === "GET") { state.reads++; return Response.json(state.message) }
    throw new Error(`Unexpected controlled silent route ${method} ${path}`)
  }
  const create = () => new ConnectorService({ config, clientOptions: { fetchImplementation } })
  const service = create()
  await service.getApplicationPosture()
  state.applicationId = OTHER_APPLICATION
  await assert.rejects(service.planEmbedMessage(REQUEST))
  state.applicationId = APPLICATION
  state.flags = 0
  await assert.rejects(service.planEmbedMessage(REQUEST))
  state.flags = Number(DISCORD_APPLICATION_FLAGS.gatewayMessageContent)
  const plan = await service.planEmbedMessage(REQUEST)
  assert.equal(state.writes, 0)
  assert.equal(plan.writeRequired, true)
  assert.equal((plan as unknown as { delivery: string }).delivery, "silent")
  assert.equal((await service.executeEmbedMessage(REQUEST, plan.digest)).status, "completed")
  assert.equal(state.writes, 1)
  assert.ok(state.reads > 0)
  const restarted = create()
  const verified = await restarted.verifyEmbedMessage(REQUEST)
  assert.equal(verified.requestMatched, true)
  assert.equal(verified.readbackMatched, true)
  await assert.rejects(restarted.executeEmbedMessage(REQUEST, plan.digest))
  assert.equal(state.writes, 1)
  state.message = { ...state.message, flags: 0 }
  assert.equal((await restarted.verifyEmbedMessage(REQUEST)).status, "drifted")
  const records: string[] = []
  async function collect(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) await collect(child)
      else records.push(await readFile(child, "utf8"))
    }
  }
  await collect(root)
  assert.doesNotMatch(records.join("\n"), /Private |"delivery"|"embeds"|"content"|silent-embed-facade-operation/u)
})
