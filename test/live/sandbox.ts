import { Client } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { z } from "zod"
import { createConnectorConfigDocument } from "../../src/config-document.js"
import { writeConnectorConfigDocumentFile } from "../../src/config-operator.js"
import {
  CONNECTOR_NAME,
  CONNECTOR_VERSION,
  DEFAULT_TOKEN_ENVIRONMENT_VARIABLE,
  DISCORD_CHANNEL_TYPES,
  SCHEMA_VERSION,
} from "../../src/constants.js"
import { GUILD_OVERVIEW_ID_PATTERN } from "../../src/guild-overview.js"
import { DISCORD_PERMISSIONS } from "../../src/permissions.js"
import { CONNECTOR_STATUS_SCHEMA_VERSION } from "../../src/service.js"
import { checkMessage } from "./message.js"

const id = z.string().regex(GUILD_OVERVIEW_ID_PATTERN)
const target = z.object({
  GUILDCONTROL_TEST_APPLICATION_ID: id,
  GUILDCONTROL_TEST_BOT_ID: id,
  GUILDCONTROL_TEST_GUILD_ID: id,
  GUILDCONTROL_TEST_CHANNEL_ID: id,
})

const write = process.env.npm_lifecycle_event === "test:live:write-message-content"
const scenario = write ? "read, send, verify and edit one message" : "read metadata and check scope"

test("sandbox Discord through GuildControl stdio - " + scenario, async () => {
  if (!write && process.env.npm_lifecycle_event !== "test:live") {
    throw new Error("Use npm run test:live to opt into live Discord reads")
  }
  const token = process.env[DEFAULT_TOKEN_ENVIRONMENT_VARIABLE]
  if (!token) throw new Error("Missing DISCORD_BOT_TOKEN")
  const parsed = target.safeParse(process.env)
  if (!parsed.success) {
    throw new Error("Missing or invalid sandbox IDs: " + parsed.error.issues.map(issue => issue.path[0]).join(", "))
  }
  const {
    GUILDCONTROL_TEST_APPLICATION_ID: applicationId,
    GUILDCONTROL_TEST_BOT_ID: botId,
    GUILDCONTROL_TEST_GUILD_ID: guildId,
    GUILDCONTROL_TEST_CHANNEL_ID: channelId,
  } = parsed.data
  const client = new Client({ name: "guildcontrol-sandbox", version: CONNECTOR_VERSION })
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-sandbox-"))
  let step = "prepare isolated policy"
  try {
    const root = await realpath(directory)
    const file = join(root, "sandbox.json")
    await writeConnectorConfigDocumentFile(file, createConnectorConfigDocument({
      applicationId,
      botId,
      channelIds: [channelId],
      guildIds: [guildId],
      name: "sandbox",
      storage: { auditFile: join(root, "activity.jsonl") },
      threadReadMode: "exact",
      ...(write ? {
        capabilities: { interactions: true },
        scopes: { interactionChannelIds: [channelId] },
      } : {}),
      toolsets: write
        ? ["connector", "guilds", "roles", "messages", "message-writes", "activity"]
        : ["connector", "guilds", "roles"],
      toolSurface: "full",
    }))
    step = "connect to built server"
    const transport = new StdioClientTransport({
      args: ["dist/bin.js", "serve", "--config", file],
      command: process.execPath,
      env: { [DEFAULT_TOKEN_ENVIRONMENT_VARIABLE]: token },
      stderr: "ignore",
    })
    await client.connect(transport)
    const server = client.getServerVersion()
    if (server?.name !== CONNECTOR_NAME || server.version !== CONNECTOR_VERSION) throw new Error()

    step = "verify catalog write annotations"
    const { tools } = await client.listTools()
    const writes = tools.filter(tool => tool.annotations?.readOnlyHint !== true).map(tool => tool.name).sort()
    const expected = write ? ["edit_own_message", "send_message", "signal_command_processing"] : []
    if (!isDeepStrictEqual(writes, expected)) throw new Error()

    async function call<T>(name: string, args: Record<string, string>, schema: z.ZodType<T>) {
      step = name + " request"
      const result = await client.callTool({ name, arguments: args })
      if (result.isError) {
        const error = z.object({ error: z.object({
          name: z.enum(["ConfigurationError", "PolicyError", "DiscordApiError", "InteractionExecutionError"]),
        }) }).safeParse(result.structuredContent)
        if (error.success) step += " (" + error.data.error.name + ")"
        throw new Error()
      }
      step = name + " response"
      return schema.parse(result.structuredContent)
    }

    const ok = { schemaVersion: z.literal(SCHEMA_VERSION), status: z.literal("ok") }
    const guild = { ...ok, guildId: z.literal(guildId) }
    const channel = { id: z.literal(channelId), type: z.literal(DISCORD_CHANNEL_TYPES.text) }
    await call("get_connector_status", {}, z.object({
      schemaVersion: z.literal(CONNECTOR_STATUS_SCHEMA_VERSION),
      status: z.literal("ok"),
      application: z.object({ id: z.literal(applicationId) }),
      bot: z.object({ id: z.literal(botId) }),
      policy: z.object({
        allowedGuildIds: z.tuple([z.literal(guildId)]),
        allowedChannelIds: z.tuple([z.literal(channelId)]),
        readGuildScope: z.literal("allowlist"),
        readChannelScope: z.literal("allowlist"),
        interactionsEnabled: z.literal(write),
        interactionChannelIds: write ? z.tuple([z.literal(channelId)]) : z.tuple([]),
        userMentionMode: z.literal("disabled"),
      }),
    }))
    await call("list_channels", { guildId }, z.object({
      ...guild,
      channels: z.tuple([z.object(channel)]),
      page: z.object({ hasMore: z.literal(false), totalVisible: z.literal(1) }),
    }))
    await call("get_channel", { channelId }, z.object({
      ...ok,
      metadata: z.object({ ...channel, guildId: z.literal(guildId) }),
    }))
    const { permissions } = await call("explain_channel_access", { channelId }, z.object({
      ...guild,
      botId: z.literal(botId),
      channel: z.object(channel),
      permissions: z.object({
        confidence: z.literal("complete"),
        canReadMessages: z.boolean(),
        effectivePermissions: z.string().regex(/^\d+$/u),
      }),
    }))
    const everyone = z.object({ id: z.literal(guildId), permissions: z.string() })
    const { roles } = await call("list_roles", { guildId }, z.object({
      ...guild, roles: z.array(z.object({ id, permissions: z.string() })),
    }))
    const { role } = await call("get_role", { guildId, roleId: guildId }, z.object({ ...guild, role: everyone }))
    step = "compare everyone permissions with role inventory"
    if (roles.find(item => item.id === guildId)?.permissions !== role.permissions) throw new Error()

    // A channel ID cannot identify another guild
    step = "reject out-of-scope guild before lookup"
    const denied = await client.callTool({ name: "list_channels", arguments: { guildId: channelId } })
    if (!denied.isError) throw new Error()
    z.object({ error: z.object({ name: z.literal("PolicyError") }) }).parse(denied.structuredContent)

    if (write) {
      step = "verify channel read history and send permissions"
      if (!permissions.canReadMessages || !(BigInt(permissions.effectivePermissions) & DISCORD_PERMISSIONS.SEND_MESSAGES)) {
        throw new Error()
      }
      await checkMessage(call, { botId, channelId, guildId })
    }
  } catch (error) {
    // SDK and schema exceptions may include untrusted Discord data
    const fields = error instanceof z.ZodError ? error.issues.map(issue => issue.path.join(".")).join(", ") : ""
    throw new Error("Sandbox check failed at " + step + (fields ? " (" + fields + ")" : ""))
  } finally {
    try {
      await client.close()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
})
