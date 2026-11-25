import assert from "node:assert/strict"
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type test from "node:test"
import { JsonlActivityLog } from "../src/activity-log.js"
import { componentMediaVerificationKey } from "../src/component-media-proof.js"
import type { ComponentMediaMessageRequest } from "../src/component-media-request.js"
import { ComponentMessageService, type ComponentMessageServiceOptions } from "../src/component-message-service.js"
import { DiscordClient } from "../src/discord-client.js"
import { InteractionLimiter } from "../src/interaction-limiter.js"
import { FileOperationStore } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ScopePolicy } from "../src/policy.js"
import { requestButtonVerificationKey } from "../src/request-button.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001", BOT = "900000000000000002", GUILD = "100000000000000001", CHANNEL = "200000000000000001"
const MESSAGE = "300000000000000001", FILE = "400000000000000001", OWNER = "500000000000000001"
const TOKEN = "synthetic-component-media-service", DATE = "2026-01-02T03:04:05.000Z", ORIGIN = "https://reviewed-media.example"
const permissions = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY | DISCORD_PERMISSIONS.SEND_MESSAGES | DISCORD_PERMISSIONS.ATTACH_FILES | DISCORD_PERMISSIONS.EMBED_LINKS
type Data = Record<string, unknown>

export function componentMediaFileRequest(dir: string): ComponentMediaMessageRequest {
  return { layoutFormat: "media", action: "create", channelId: CHANNEL, operationKey: "media-fixture-operation", components: [
    { kind: "file", media: { kind: "attachment", ref: "Manual" } },
    { kind: "media-gallery", items: [{ media: { kind: "remote", url: ORIGIN + "/reviewed.jpg" }, description: "Private alt text" }] },
  ], attachments: [{ kind: "upload", ref: "Manual", filePath: join(dir, "input-private.txt"), filename: "private.txt", description: "Private attachment description" }] }
}
export function componentMediaTextRequest(key = "media-text-operation"): ComponentMediaMessageRequest {
  return { layoutFormat: "media", action: "create", channelId: CHANNEL, operationKey: key, components: [{ kind: "text", content: "Private reviewed text" }] }
}
export function createComponentMediaServiceFixture(dir: string, override: Partial<ComponentMessageServiceOptions> = {}) {
  const bot = { id: BOT, bot: true, username: "connector" }
  let bits = permissions, botId = BOT, flags = 262144
  let stored: Data | null = null
  let memberTimeout: string | null = null
  let status = 200
  let returned: (value: Data) => Data = value => value
  let readback: (value: Data) => Data = value => value
  let calls = 0
  const mutations: { method: string; multipart: boolean; files: string[] }[] = []
  const client = new DiscordClient({ token: TOKEN, apiBaseUrl: "https://provider.invalid/api/v10", maxRetries: 0,
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.origin, "https://provider.invalid")
      const path = url.pathname.replace("/api/v10", "")
      const method = init?.method ?? "GET"
      calls++
      const json = (value: unknown, code = 200) => new Response(JSON.stringify(value), { status: code, headers: { "content-type": "application/json" } })
      if (method === "GET") {
        if (path === "/oauth2/applications/@me" || path === "/applications/@me") return json({ id: APP, bot: { ...bot, id: botId }, flags })
        if (path === "/users/@me") return json(bot)
        if (path === "/channels/" + CHANNEL) return json({ id: CHANNEL, guild_id: GUILD, type: 0, permission_overwrites: [] })
        if (path === "/guilds/" + GUILD) return json({ id: GUILD, name: "Reviewed guild", owner_id: OWNER })
        if (path.endsWith("/members/" + BOT)) return json({ roles: [], user: bot, communication_disabled_until: memberTimeout })
        if (path.endsWith("/roles")) return json([{ id: GUILD, managed: false, name: "@everyone", permissions: bits.toString(), position: 0 }])
        if (path.endsWith("/messages/" + MESSAGE)) return stored ? json(readback(structuredClone(stored))) : json({}, 404)
        throw Error("Unexpected read " + path)
      }
      assert.equal(path, "/channels/" + CHANNEL + "/messages" + (method === "PATCH" ? "/" + MESSAGE : ""))
      const multipart = init?.body instanceof Blob
      const form = multipart ? await new Request(url, init).formData() : null
      const body = JSON.parse(String(form ? form.get("payload_json") : init?.body)) as { attachments: { id: string; filename?: string; description?: string }[]; components: Data[]; nonce?: string; flags: number }
      const files = form ? await Promise.all([...form.values()].filter((value): value is File => typeof value !== "string").map(file => file.text())) : []
      mutations.push({ method, multipart, files })
      if (status !== 200) return json({ message: "private-provider-error" }, status)
      const previous = stored?.attachments as Data[] | undefined
      const attachments = body.attachments.map(row => {
        if (row.filename === undefined) {
          assert.deepEqual(Object.keys(row), ["id"])
          const retained = previous?.find(item => item.id === row.id)
          assert.ok(retained)
          return retained
        }
        return { id: FILE, filename: row.filename, size: Buffer.byteLength(files[Number(row.id)]!), ...(row.description === undefined ? {} : { description: row.description }),
          url: "https://cdn.discordapp.com/attachments/" + CHANNEL + "/" + FILE + "/" + row.filename, proxy_url: "https://proxy.example/asset" }
      })
      function media(raw: Data) { return raw.url === "attachment://private.txt" ? { ...raw, id: "901", attachment_id: FILE } : { ...raw, id: "902" } }
      let nextId = 1
      function component(raw: Data): Data {
        const node = { ...raw, id: nextId++ }
        if (raw.type === 13) return { ...node, file: media(raw.file as Data), size: null, name: null }
        if (raw.type === 12) return { ...node, items: (raw.items as Data[]).map(item => ({ ...item, media: media(item.media as Data) })) }
        if (raw.type === 9) return { ...node, components: (raw.components as Data[]).map(component), accessory: component(raw.accessory as Data) }
        if (Array.isArray(raw.components)) return { ...node, components: raw.components.map(component) }
        return node
      }
      stored = { type: 0, id: MESSAGE, channel_id: CHANNEL, guild_id: GUILD, author: bot, content: "", tts: false, pinned: false, edited_timestamp: null,
        timestamp: DATE, embeds: [], flags: body.flags, mention_roles: [], mention_everyone: false, mentions: [], attachments, components: body.components.map(component),
        ...(body.nonce === undefined ? {} : { nonce: body.nonce }) }
      return json(returned(structuredClone(stored)))
    } })
  const store = new FileOperationStore(join(dir, "ops")), log = new JsonlActivityLog(join(dir, "audit.jsonl"))
  const config = loadFixtureConfig({ token: TOKEN, capabilities: { interactions: true, attachments: true, messageAttachmentEditing: true, nativeInteractions: true },
    readScope: { channelIds: [CHANNEL] }, scopes: { attachmentChannelIds: [CHANNEL], interactionChannelIds: [CHANNEL], messageAttachmentEditChannelIds: [CHANNEL], componentMediaOrigins: [ORIGIN],
      nativeInteractionChannelIds: [CHANNEL], nativeInteractionGuildIds: [GUILD], nativeInteractionUserIds: [OWNER] }, storage: { attachmentRoots: [dir], auditFile: join(dir, "audit.jsonl") } })
  const options: ComponentMessageServiceOptions = {
    activityStore: log, operationStore: store, writeCoordinator: new FileWriteCoordinator(join(dir, "coordination"), store), client, policy: new ScopePolicy(config),
    attachmentRoots: [dir], attachmentMaxBytes: 1024, mediaVerificationKey: componentMediaVerificationKey(TOKEN), requestButtonKey: requestButtonVerificationKey(TOKEN),
    requestButtonReadiness: () => ({ commandId: "111111111111111111", commandVersion: "222222222222222222", guildId: GUILD, phase: "ready", ready: true, gatewayDelivery: "verified", schemaVersion: 1, componentMediaProofVersion: "gcm1" }),
    clock: () => new Date(DATE), limiter: new InteractionLimiter({ minWriteIntervalMs: 0, maxWritesPerMinute: 100 }), ...override,
  }
  const service = new ComponentMessageService(options)
  return { service, store, log, client, config, options, mutations, calls: () => calls, message: () => stored, setMessage: (raw: Data | null) => { stored = raw },
    setMemberTimeout: (value: string | null) => { memberTimeout = value },
    setStatus: (code: number) => { status = code }, setBits: (value: bigint) => { bits = value }, setBot: (id: string) => { botId = id }, setFlags: (value: number) => { flags = value },
    response: (fn: typeof returned) => { returned = fn }, readback: (fn: typeof readback) => { readback = fn } }
}
export async function componentMediaFixtureDirectory(context: test.TestContext) {
  const dir = await mkdtemp(join(await realpath(tmpdir()), "guildcontrol-component-service-"))
  context.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, "input-private.txt"), "private-upload-bytes", { mode: 0o600 })
  return dir
}
export const componentMediaFixtureIds = Object.freeze({ applicationId: APP, botId: BOT, guildId: GUILD, channelId: CHANNEL, messageId: MESSAGE, attachmentId: FILE, ownerId: OWNER, origin: ORIGIN, permissions })
