import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { loadConnectorConfigDocument } from "../src/config.js"
import { DISCORD_APPLICATION_FLAGS } from "../src/constants.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ConnectorService } from "../src/service.js"
import { cleanupMessage } from "./live/cleanup.js"
import { Sandbox } from "./live/harness.js"
import { checkMessage, checkReactions } from "./live/message.js"
import { sandboxPolicy } from "./live/policy.js"
import { connectReviewedWebhookClient as connectReviewedClient } from "./reviewed-webhook-thread-protocol.js"

const target = {
  applicationId: "100000000000000001", botId: "100000000000000002",
  guildId: "200000000000000001", channelId: "300000000000000001",
}
const messageId = "400000000000000001"
const emoji = "\u{1f9ea}"

test("offline sandbox writes cross MCP and REST with signed cleanup and exact absence readback", async t => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-sandbox-integration-"))
  t.after(() => rm(directory, { force: true, recursive: true }))
  const root = await realpath(directory)
  const config = loadConnectorConfigDocument(sandboxPolicy("write", target, root), {
    DISCORD_BOT_TOKEN: "synthetic-offline-fixture", XDG_STATE_HOME: root,
  })
  const { applicationId, botId, guildId, channelId } = target
  const bot = { id: botId, bot: true, username: "fixture" }
  const channel = { id: channelId, type: 0, name: "fixture", guild_id: guildId, permission_overwrites: [] }
  const messages = "/channels/" + channelId + "/messages"
  const item = messages + "/" + messageId
  const reaction = item + "/reactions/" + encodeURIComponent(emoji)
  const writes: string[] = []
  let content: string | undefined
  let reacted = false
  let absent = false
  const provider: typeof fetch = async (input, options) => {
    const { origin, pathname: path } = new URL(String(input))
    assert.equal(origin, "https://sandbox.invalid")
    const method = options?.method ?? "GET"
    if (method !== "GET") writes.push(method + " " + path)
    if (path === "/applications/@me") return Response.json({
      id: applicationId, bot, name: "fixture", description: "", bot_public: false, bot_require_code_grant: false,
      flags: Number(DISCORD_APPLICATION_FLAGS.gatewayMessageContent),
    })
    if (path === "/users/@me") return Response.json(bot)
    if (path === "/channels/" + channelId) return Response.json(channel)
    const guild = "/guilds/" + guildId
    if (path === guild) return Response.json({ id: guildId, owner_id: "500000000000000001", name: "fixture" })
    if (path === guild + "/members/" + botId) return Response.json({ user: bot, roles: [] })
    if (path === guild + "/roles") return Response.json([{
      id: guildId, name: "@everyone", position: 0, managed: false,
      permissions: (DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY
        | DISCORD_PERMISSIONS.SEND_MESSAGES | DISCORD_PERMISSIONS.ADD_REACTIONS).toString(),
    }])
    if (path === reaction && method === "GET") return Response.json(reacted ? [bot] : [])
    if (path === reaction + "/@me" && (method === "PUT" || method === "DELETE")) {
      reacted = method === "PUT"
      return new Response(null, { status: 204 })
    }
    if (path === item && method === "DELETE") {
      assert.ok(content)
      assert.equal(reacted, false)
      content = undefined
      return new Response(null, { status: 204 })
    }
    let nonce: string | undefined
    if ((path === messages && method === "POST") || (path === item && method === "PATCH")) {
      const body = JSON.parse(String(options?.body))
      assert.deepEqual(body.allowed_mentions.parse, [])
      nonce = body.nonce
      content = body.content
    } else if (path !== item || method !== "GET") {
      assert.fail("Unexpected offline route " + method + " " + path)
    }
    if (!content) {
      absent = true
      return Response.json({ code: 10008, message: "Unknown Message" }, { status: 404 })
    }
    return Response.json({
      id: messageId, type: 0, channel_id: channelId, guild_id: guildId, author: bot, content, nonce,
      timestamp: "2025-01-01T00:00:00.000Z", mentions: [], mention_roles: [], mention_everyone: false,
      attachments: [], embeds: [], components: [], flags: 0, tts: false, pinned: false,
      reactions: reacted ? [{
        emoji: { id: null, name: emoji }, count: 1, count_details: { normal: 1, burst: 0 },
        me: true, me_burst: false, burst_colors: [],
      }] : [],
    })
  }
  const service = new ConnectorService({
    config, clientOptions: { apiBaseUrl: "https://sandbox.invalid", fetchImplementation: provider, maxRetries: 0 },
  })
  const client = await connectReviewedClient(t, config, service)
  const run = new Sandbox(client, "write")
  const message = await checkMessage(run.call, target, id => assert.equal(id, messageId))
  await checkReactions(run.call, target, message.id)

  // Substitute only the terminal decision on this in-memory server with an injected provider
  const review = run.review.bind(run)
  t.mock.method(run, "review", (name: "delete_messages", args: Record<string, unknown>, digest: string) =>
    review(name, args, digest, async prompt => {
      assert.ok(prompt.includes(message.id) && prompt.includes(message.content) && prompt.includes(digest))
      assert.ok(prompt.includes("individual: " + message.id))
      return true
    }))
  await cleanupMessage(run, target, message.id, message.content)
  assert.deepEqual(writes, [
    "POST " + messages, "PATCH " + item, "PUT " + reaction + "/@me", "DELETE " + reaction + "/@me", "DELETE " + item,
  ])
  assert.equal(absent, true)
  assert.equal(run.checked.has("delete_messages"), true)
  const audit = await readFile(config.auditFile, "utf8")
  assert.ok(audit.includes(message.id))
  assert.ok(!audit.includes("GuildControl sandbox test"))
})
