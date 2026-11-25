import assert from "node:assert/strict"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { TestContext } from "node:test"
import { JsonlActivityLog, type ActivityEntry } from "../src/activity-log.js"
import { ConnectorService } from "../src/service.js"
import { DISCORD_APPLICATION_FLAGS } from "../src/constants.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import type { GuildRuntimeEmbedMessageRequest } from "../src/guild-rich-embed-message-service.js"
import { loadFixtureConfig } from "./config-fixture.js"

export const RUNTIME_IDS = Object.freeze({ application: "900000000000000001", bot: "900000000000000002", guild: "100000000000000001", channel: "200000000000000001", role: "100000000000000003", owner: "100000000000000002" })
export const RUNTIME_ORIGIN = "https://approved.example"
export const RUNTIME_LITERAL = "2020-01-01T00:00:00.123Z"
const START = Date.parse("2026-11-24T00:00:00.000Z")

export function runtimeRequest(extra: Record<string, unknown> = {}): GuildRuntimeEmbedMessageRequest {
  return { embedFormat: "timed-rich", action: "create", channelId: RUNTIME_IDS.channel, content: "Private runtime caption", embeds: [{ timestampMode: "execution-now" }, { title: "Private literal", timestamp: RUNTIME_LITERAL }, { title: "Private untimed" }, { title: "Private runtime", timestampMode: "execution-now", footerText: "Private footer", footerIconUrl: `${RUNTIME_ORIGIN}/footer.png` }], operationKey: "runtime-integration-operation", ...extra } as GuildRuntimeEmbedMessageRequest
}

export async function runtimeIntegrationFixture(context: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-runtime-integration-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  const config = loadFixtureConfig({ stateHome: root, token: "synthetic-runtime-integration-token", capabilities: { embedMessages: true }, tools: { toolsets: ["embed-messages"] }, readScope: { guildIds: [RUNTIME_IDS.guild], channelIds: [RUNTIME_IDS.channel] }, scopes: { embedMessageChannelIds: [RUNTIME_IDS.channel], embedMessageOrigins: [RUNTIME_ORIGIN] }, limits: { interactionMinWriteIntervalMs: 0, interactionMaxWritesPerMinute: 60 } })
  const permission = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY | DISCORD_PERMISSIONS.SEND_MESSAGES | DISCORD_PERMISSIONS.EMBED_LINKS
  const state = { clockCalls: 0, clockDisabled: false, offset: 0, writes: 0, sequence: 300000000000000000n, messages: new Map<string, Record<string, unknown>>(), wires: [] as Record<string, unknown>[], pendingCount: 0, transform: null as ((message: Record<string, unknown>, phase: "response" | "readback") => Record<string, unknown>) | null }
  class AdvancingAudit extends JsonlActivityLog {
    override async append(entry: ActivityEntry): Promise<void> {
      await super.append(entry)
      if ((entry.kind === "embed-message-create" || entry.kind === "embed-message-edit") && entry.status === "pending") { state.pendingCount++; state.offset += 60_000 }
    }
  }
  const audit = new AdvancingAudit(config.auditFile)
  const native: typeof fetch = async (input, options) => {
    const url = new URL(String(input)), path = url.pathname.replace(/^\/api\/v10/u, ""), method = options?.method ?? "GET"
    assert.equal(url.origin, "https://discord.com")
    if (path === "/applications/@me") return Response.json({ id: RUNTIME_IDS.application, name: "Private application", description: "", flags: Number(DISCORD_APPLICATION_FLAGS.gatewayMessageContent), bot_public: false, bot_require_code_grant: false, bot: { id: RUNTIME_IDS.bot, bot: true } })
    if (path === "/users/@me") return Response.json({ id: RUNTIME_IDS.bot, bot: true, username: "Private bot" })
    if (path === `/channels/${RUNTIME_IDS.channel}`) return Response.json({ id: RUNTIME_IDS.channel, guild_id: RUNTIME_IDS.guild, name: "Private channel", type: 0, permission_overwrites: [] })
    if (path === `/guilds/${RUNTIME_IDS.guild}`) return Response.json({ id: RUNTIME_IDS.guild, owner_id: RUNTIME_IDS.owner, name: "Private guild" })
    if (path === `/guilds/${RUNTIME_IDS.guild}/members/${RUNTIME_IDS.bot}`) return Response.json({ user: { id: RUNTIME_IDS.bot, bot: true }, roles: [RUNTIME_IDS.role] })
    if (path === `/guilds/${RUNTIME_IDS.guild}/roles`) return Response.json([{ id: RUNTIME_IDS.guild, managed: false, name: "@everyone", permissions: "0", position: 0 }, { id: RUNTIME_IDS.role, managed: true, name: "Private role", permissions: permission.toString(), position: 1 }])
    if (path === `/channels/${RUNTIME_IDS.channel}/messages` && method === "POST") {
      const wire = JSON.parse(String(options?.body)) as Record<string, unknown>
      assert.deepEqual(Object.keys(wire).sort(), ["allowed_mentions", "content", "embeds", "enforce_nonce", "flags", "nonce", "tts"])
      assert.equal(wire.tts, false); assert.equal(wire.enforce_nonce, true)
      assert.deepEqual(wire.allowed_mentions, { parse: [], replied_user: false })
      assert.doesNotMatch(String(options?.body), /timestampMode|execution-now/u)
      const id = String(++state.sequence), message = { id, channel_id: RUNTIME_IDS.channel, guild_id: RUNTIME_IDS.guild, author: { id: RUNTIME_IDS.bot, bot: true }, content: wire.content, embeds: wire.embeds, attachments: [], components: [], sticker_items: [], mentions: [], mention_roles: [], mention_everyone: false, flags: wire.flags, tts: false, pinned: false, type: 0, timestamp: new Date(START).toISOString(), edited_timestamp: null, nonce: wire.nonce }
      state.messages.set(id, message); state.writes++; state.wires.push(wire)
      return Response.json(state.transform?.(message, "response") ?? message)
    }
    const target = new RegExp(`^/channels/${RUNTIME_IDS.channel}/messages/([0-9]+)$`, "u").exec(path)?.[1]
    if (target && method === "GET") { const message = state.messages.get(target); assert.ok(message); return Response.json(state.transform?.(message, "readback") ?? message) }
    if (target && method === "PATCH") {
      const wire = JSON.parse(String(options?.body)) as Record<string, unknown>
      assert.deepEqual(Object.keys(wire).sort(), ["allowed_mentions", "content", "embeds", "flags"])
      assert.equal(wire.flags, 0); assert.deepEqual(wire.allowed_mentions, { parse: [], replied_user: false })
      assert.doesNotMatch(String(options?.body), /timestampMode|execution-now/u)
      const before = state.messages.get(target); assert.ok(before)
      const message = { ...before, content: wire.content, embeds: wire.embeds, flags: 0, edited_timestamp: "2026-11-24T00:00:01.000Z" }
      state.messages.set(target, message); state.writes++; state.wires.push(wire)
      return Response.json(state.transform?.(message, "response") ?? message)
    }
    throw Error(`Unexpected controlled runtime route ${method} ${path}`)
  }
  const clock = () => { assert.equal(state.clockDisabled, false, "Restart verification must not sample a clock"); state.clockCalls++; return new Date(START + state.offset + state.clockCalls) }
  const create = () => new ConnectorService({ config, activityStore: audit, embedMessageOptions: { clock }, clientOptions: { maxRetries: 0, fetchImplementation: native } })
  async function durableText(): Promise<string> {
    const records: string[] = []
    async function collect(path: string): Promise<void> { for (const entry of await readdir(path, { withFileTypes: true })) { const child = join(path, entry.name); if (entry.isDirectory()) await collect(child); else records.push(await readFile(child, "utf8")) } }
    await collect(root)
    return records.join("\n")
  }
  return { config, create, state, durableText }
}
