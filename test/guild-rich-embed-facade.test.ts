import assert from "node:assert/strict"
import test from "node:test"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ConnectorService } from "../src/service.js"
import type { GuildRichEmbedMessageRequest } from "../src/guild-rich-embed-message-service.js"
import { DISCORD_APPLICATION_FLAGS } from "../src/constants.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001", BOT = "900000000000000002", GUILD = "100000000000000001", CHANNEL = "200000000000000001", ROLE = "100000000000000003", OWNER = "100000000000000002"
const TIME = "2026-11-24T00:00:00.000Z"
const ORIGIN = "https://approved.example"
const DIGEST = `hmac-sha256:${"c".repeat(64)}`
const EMBED = { title: "Private rich title", titleUrl: `${ORIGIN}/title`, authorName: "Private author", authorUrl: `${ORIGIN}/author`, authorIconUrl: `${ORIGIN}/author.png`, imageUrl: `${ORIGIN}/image.png`, thumbnailUrl: `${ORIGIN}/thumbnail.png`, footerText: "Private footer", footerIconUrl: `${ORIGIN}/footer.png` }
function request(values: Record<string, unknown> = {}): GuildRichEmbedMessageRequest { return { embedFormat: "rich", action: "create", channelId: CHANNEL, content: "Private original caption", embeds: [{ ...EMBED }], operationKey: "guild-rich-facade-create", ...values } as GuildRichEmbedMessageRequest }

test("guild rich facade captures format, complete layout and native options before any provider access", async context => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-guild-rich-capture-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  const config = loadFixtureConfig({ stateHome: root, token: "synthetic-guild-rich-token", capabilities: { embedMessages: true }, scopes: { embedMessageChannelIds: [CHANNEL], embedMessageOrigins: [ORIGIN] } })
  let callbacks = 0, provider = 0
  const service = new ConnectorService({ config, clientOptions: { maxRetries: 0, fetchImplementation: async () => { provider++; throw Error("Unexpected rich identity request") } } })
  for (const method of ["planEmbedMessage", "executeEmbedMessage", "verifyEmbedMessage"] as const) {
    for (const value of [Object.defineProperty(request(), "embedFormat", { enumerable: true, get() { callbacks++; return "rich" } }), request({ embeds: [Object.defineProperty({ ...EMBED }, "imageUrl", { enumerable: true, get() { callbacks++; return `${ORIGIN}/private` } })] }), request({ embedFormat: undefined })]) {
      await assert.rejects(method === "executeEmbedMessage" ? service[method](value, DIGEST) : service[method](value))
    }
    const options = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return undefined } })
    await assert.rejects(method === "executeEmbedMessage" ? service[method](request(), DIGEST, options) : service[method](request(), options))
  }
  assert.equal(callbacks, 0)
  assert.equal(provider, 0)
})

test("guild rich real facade/native stores create ordinary and silent, preserve and clear captions, and verify stable effects", async context => {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-guild-rich-flow-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  const config = loadFixtureConfig({ stateHome: root, token: "synthetic-guild-rich-token", capabilities: { embedMessages: true }, readScope: { guildIds: [GUILD], channelIds: [CHANNEL] }, scopes: { embedMessageChannelIds: [CHANNEL], embedMessageOrigins: [ORIGIN] }, limits: { interactionMinWriteIntervalMs: 0, interactionMaxWritesPerMinute: 60 } })
  const permission = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY | DISCORD_PERMISSIONS.SEND_MESSAGES | DISCORD_PERMISSIONS.EMBED_LINKS
  const state = { applicationId: APP, flags: Number(DISCORD_APPLICATION_FLAGS.gatewayMessageContent), writes: 0, sequence: 300000000000000000n, messages: new Map<string, Record<string, unknown>>(), wires: [] as Record<string, unknown>[] }
  const originalFetch = globalThis.fetch
  let globalCalls = 0
  globalThis.fetch = (async () => { globalCalls++; throw Error("Unexpected global network") }) as typeof fetch
  context.after(() => { globalThis.fetch = originalFetch; assert.equal(globalCalls, 0) })
  const native: typeof fetch = async (input, options) => {
    const url = new URL(String(input)), path = url.pathname.replace(/^\/api\/v10/u, ""), method = options?.method ?? "GET"
    assert.equal(url.origin, "https://discord.com")
    if (path === "/applications/@me") return Response.json({ id: state.applicationId, name: "Private application", description: "", flags: state.flags, bot_public: false, bot_require_code_grant: false, bot: { id: BOT, bot: true } })
    if (path === "/users/@me") return Response.json({ id: BOT, bot: true, username: "Private bot" })
    if (path === `/channels/${CHANNEL}`) return Response.json({ id: CHANNEL, guild_id: GUILD, name: "Private channel", type: 0, permission_overwrites: [] })
    if (path === `/guilds/${GUILD}`) return Response.json({ id: GUILD, owner_id: OWNER, name: "Private guild" })
    if (path === `/guilds/${GUILD}/members/${BOT}`) return Response.json({ user: { id: BOT, bot: true }, roles: [ROLE] })
    if (path === `/guilds/${GUILD}/roles`) return Response.json([{ id: GUILD, managed: false, name: "@everyone", permissions: "0", position: 0 }, { id: ROLE, managed: true, name: "Private role", permissions: permission.toString(), position: 1 }])
    if (path === `/channels/${CHANNEL}/messages` && method === "POST") {
      const wire = JSON.parse(String(options?.body)) as Record<string, unknown>
      assert.deepEqual(Object.keys(wire).sort(), ["allowed_mentions", "content", "embeds", "enforce_nonce", "flags", "nonce", "tts"])
      assert.equal(wire.tts, false); assert.equal(wire.enforce_nonce, true)
      assert.deepEqual(wire.allowed_mentions, { parse: [], replied_user: false })
      const first = (wire.embeds as Record<string, unknown>[])[0]!
      assert.equal(first.url, EMBED.titleUrl)
      assert.deepEqual(first.author, { name: EMBED.authorName, url: EMBED.authorUrl, icon_url: EMBED.authorIconUrl })
      assert.deepEqual(first.footer, { text: EMBED.footerText, icon_url: EMBED.footerIconUrl })
      assert.deepEqual(first.image, { url: EMBED.imageUrl }); assert.deepEqual(first.thumbnail, { url: EMBED.thumbnailUrl })
      const id = String(++state.sequence), message = { id, channel_id: CHANNEL, guild_id: GUILD, author: { id: BOT, bot: true }, content: wire.content, embeds: wire.embeds, attachments: [], components: [], sticker_items: [], mentions: [], mention_roles: [], mention_everyone: false, flags: wire.flags, tts: false, pinned: false, type: 0, timestamp: TIME, edited_timestamp: null, nonce: wire.nonce }
      state.messages.set(id, message); state.writes++; state.wires.push(wire)
      return Response.json(message)
    }
    const target = new RegExp(`^/channels/${CHANNEL}/messages/([0-9]+)$`, "u").exec(path)?.[1]
    if (target && method === "GET") { assert.ok(state.messages.has(target)); return Response.json(state.messages.get(target)) }
    if (target && method === "PATCH") {
      const wire = JSON.parse(String(options?.body)) as Record<string, unknown>
      assert.deepEqual(Object.keys(wire).sort(), ["allowed_mentions", "content", "embeds", "flags"])
      assert.equal(wire.flags, 0); assert.deepEqual(wire.allowed_mentions, { parse: [], replied_user: false })
      const before = state.messages.get(target); assert.ok(before)
      const message = { ...before, content: wire.content, embeds: wire.embeds, flags: 0, edited_timestamp: "2026-11-24T00:00:01.000Z" }
      state.messages.set(target, message); state.writes++; state.wires.push(wire)
      return Response.json(message)
    }
    throw Error(`Unexpected controlled guild rich route ${method} ${path}`)
  }
  const create = () => new ConnectorService({ config, clientOptions: { maxRetries: 0, fetchImplementation: native } })
  const service = create()
  await service.getApplicationPosture()
  state.applicationId = OWNER
  await assert.rejects(service.planEmbedMessage(request()))
  state.applicationId = APP; state.flags = 0
  await assert.rejects(service.planEmbedMessage(request()))
  state.flags = Number(DISCORD_APPLICATION_FLAGS.gatewayMessageContent)
  const ordinary = request(), plan = await service.planEmbedMessage(ordinary), ordinaryResult = await service.executeEmbedMessage(ordinary, plan.digest)
  assert.equal(ordinaryResult.status, "completed"); assert.equal(state.wires.at(-1)?.flags, 0)
  const silent = request({ operationKey: "guild-rich-facade-silent", delivery: "silent" }), silentPlan = await service.planEmbedMessage(silent)
  assert.equal((await service.executeEmbedMessage(silent, silentPlan.digest)).status, "completed"); assert.equal(state.wires.at(-1)?.flags, 4096)
  assert.equal((await create().verifyEmbedMessage(silent)).status, "verified")
  const preserve = request({ action: "edit", messageId: ordinaryResult.messageId, content: undefined, embeds: [{ ...EMBED, title: "Private updated title" }], operationKey: "guild-rich-facade-preserve" })
  Reflect.deleteProperty(preserve, "content")
  const preservedPlan = await service.planEmbedMessage(preserve)
  assert.equal(preservedPlan.target.presentation.content, ordinary.content)
  assert.equal((await service.executeEmbedMessage(preserve, preservedPlan.digest)).status, "completed")
  assert.equal(state.wires.at(-1)?.content, ordinary.content)
  assert.equal((await create().verifyEmbedMessage(preserve)).status, "verified")
  const altered = state.messages.get(ordinaryResult.messageId)!
  state.messages.set(ordinaryResult.messageId, { ...altered, content: "Private tampered caption" })
  const mismatch = await create().verifyEmbedMessage(preserve)
  assert.equal(mismatch.requestMatched, false); assert.equal(mismatch.readbackMatched, false)
  state.messages.set(ordinaryResult.messageId, altered)
  const clear = request({ action: "edit", messageId: ordinaryResult.messageId, content: "", operationKey: "guild-rich-facade-clear" }), clearPlan = await service.planEmbedMessage(clear)
  assert.equal((await service.executeEmbedMessage(clear, clearPlan.digest)).status, "completed"); assert.equal(state.wires.at(-1)?.content, "")
  const noop = request({ action: "edit", messageId: ordinaryResult.messageId, content: "", operationKey: "guild-rich-facade-noop" }), noopPlan = await service.planEmbedMessage(noop), writes = state.writes
  assert.equal(noopPlan.writeRequired, false); assert.equal((await service.executeEmbedMessage(noop, noopPlan.digest)).status, "already-current"); assert.equal(state.writes, writes)
  await assert.rejects(create().executeEmbedMessage(ordinary, plan.digest)); assert.equal(state.writes, writes)
  const fresh = request({ operationKey: "guild-rich-facade-revoked" }), freshPlan = await service.planEmbedMessage(fresh)
  ;(config.embedMessageOrigins as Set<string>).clear()
  await assert.rejects(service.executeEmbedMessage(fresh, freshPlan.digest)); assert.equal(state.writes, writes)
  const records: string[] = []
  async function collect(path: string): Promise<void> { for (const entry of await readdir(path, { withFileTypes: true })) { const child = join(path, entry.name); if (entry.isDirectory()) await collect(child); else records.push(await readFile(child, "utf8")) } }
  await collect(root)
  assert.doesNotMatch(records.join("\n"), /Private |approved\.example|"embedFormat"|"embeds"|"content"|guild-rich-facade-/u)
})
