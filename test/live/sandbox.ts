import { Client } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { z } from "zod"

import { writeConnectorConfigDocumentFile } from "../../src/config-operator.js"
import {
  CONNECTOR_NAME,
  CONNECTOR_VERSION,
  DEFAULT_TOKEN_ENVIRONMENT_VARIABLE,
  DISCORD_CHANNEL_TYPES,
  MCP_ALWAYS_AVAILABLE_TOOL_NAMES,
} from "../../src/constants.js"
import { selectedCanonicalMcpToolNames } from "../../src/mcp-tool-catalog.js"
import { MCP_TOOL_RISK_CLASSES } from "../../src/observability-catalog.js"
import { DISCORD_PERMISSIONS, unknownDiscordPermissionBits } from "../../src/permissions.js"
import { CONNECTOR_STATUS_SCHEMA_VERSION } from "../../src/service.js"
import { checkAdmin } from "./admin.js"
import { cleanupMessage, requireTerminal, runWrite } from "./cleanup.js"
import { cleanupCommand, commands, id, ok, Sandbox, SandboxFailure, sandboxInputs } from "./harness.js"
import { checkReactions, readFixture } from "./message.js"
import { sandboxPolicy } from "./policy.js"
import { checkReviews } from "./review.js"

const args = process.argv.slice(2)
if (args.length === 1 && ["--help", "-h"].includes(args[0]!)) {
  console.log([
    "Usage: npm run <test command> [-- --help]",
    ...Object.entries(commands).map(([event, mode]) => "  " + event + " (" + mode + ")"),
    "Requires DISCORD_BOT_TOKEN and decimal GC_SANDBOX_APPLICATION_ID, GC_SANDBOX_BOT_ID,",
    "GC_SANDBOX_GUILD_ID and GC_SANDBOX_CHANNEL_ID. Reaction and cleanup modes require GC_SANDBOX_MESSAGE_ID.",
    "React reads the selected test post, adds a reaction, and removes it. Write sends, reads,",
    "edits, and reacts to a visible test post. Cleanup reads a selected test post.",
    "Write and cleanup require a terminal for signed cleanup. Review declines every proposed change.",
    "See CONTRIBUTING.md for permissions. Exit 0 on success, 1 on test failure, 2 on invalid arguments.",
  ].join("\n"))
} else if (args.length) {
  console.error("Unexpected live test arguments. Use --help for usage.")
  process.exitCode = 2
} else {
  test("sandbox Discord through the built GuildControl stdio server", runSandbox)
}

async function runSandbox(context: TestContext) {
  const { mode, target, fixtureId } = sandboxInputs(process.env)
  const cleanup = mode === "write" || mode === "cleanup"
  if (cleanup) requireTerminal()
  const { applicationId, botId, guildId, channelId } = target
  const reactions = mode === "write" || mode === "react"
  const interactions = reactions || mode === "review"
  const token = process.env[DEFAULT_TOKEN_ENVIRONMENT_VARIABLE]
  if (!token) throw new Error("Missing DISCORD_BOT_TOKEN")
  const client = new Client({ name: "guildcontrol-sandbox", version: CONNECTOR_VERSION }, {
    capabilities: { elicitation: {} },
    versionNegotiation: { mode: { pin: "2026-07-28" } },
  })
  const sandbox = new Sandbox(client, mode)
  const { call } = sandbox
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-sandbox-"))
  try {
    const root = await realpath(directory)
    const file = join(root, "sandbox.json")
    const inviteRoot = join(root, "invites")
    const attachments = join(root, "attachments")
    const attachment = join(attachments, "fixture.txt")
    if (mode === "review") {
      await mkdir(inviteRoot, { mode: 0o700 })
      await mkdir(attachments, { mode: 0o700 })
      await writeFile(attachment, "Synthetic sandbox attachment", { flag: "wx", mode: 0o600 })
    }
    const policy = sandboxPolicy(mode, target, root)
    await writeConnectorConfigDocumentFile(file, policy)
    sandbox.step = "connect to built server"
    const transport = new StdioClientTransport({
      args: ["dist/bin.js", "serve", "--config", file],
      command: process.execPath,
      env: { [DEFAULT_TOKEN_ENVIRONMENT_VARIABLE]: token },
      stderr: "ignore",
    })
    await client.connect(transport)
    const server = client.getServerVersion()
    if (server?.name !== CONNECTOR_NAME || server.version !== CONNECTOR_VERSION) throw new Error()

    sandbox.step = "verify catalog and write annotations"
    const { tools } = await client.listTools()
    const expected = [...MCP_ALWAYS_AVAILABLE_TOOL_NAMES, ...selectedCanonicalMcpToolNames(new Set(policy.tools.toolsets))]
    if (!isDeepStrictEqual(tools.map(tool => tool.name).sort(), expected.sort())) throw new Error()
    const reads = new Set(["discord-read", "local-read"])
    const writes = expected.filter(name => !reads.has(MCP_TOOL_RISK_CLASSES[name]))
    if (!isDeepStrictEqual(tools.filter(t => t.annotations?.readOnlyHint !== true).map(t => t.name).sort(), writes)) {
      throw new Error()
    }

    if (cleanup && tools.find(tool => tool.name === "delete_messages")?.annotations?.destructiveHint !== true) {
      throw new Error()
    }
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
        interactionsEnabled: z.literal(interactions),
        interactionChannelIds: interactions ? z.tuple([z.literal(channelId)]) : z.tuple([]),
        reactionUserAuditEnabled: z.literal(reactions),
        reactionChannelIds: reactions ? z.tuple([z.literal(channelId)]) : z.tuple([]),
        deletionsEnabled: z.literal(cleanup),
        deleteChannelIds: cleanup ? z.tuple([z.literal(channelId)]) : z.tuple([]),
        userMentionMode: z.literal("disabled"),
      }),
    }))
    await call("list_channels", { guildId }, z.object({
      ...guild,
      channels: z.tuple([z.object(channel)]),
      page: z.object({ hasMore: z.literal(false), totalVisible: z.literal(1) }),
    }))
    const { metadata } = await call("get_channel", { channelId }, z.object({
      ...ok,
      metadata: z.object({ ...channel, guildId: z.literal(guildId), unknownFieldCount: z.number().int().nonnegative() }),
    }))
    const { permissions } = await call("explain_channel_access", { channelId }, z.object({
      ...guild,
      botId: z.literal(botId),
      channel: z.object(channel),
      permissions: z.object({
        confidence: z.literal("complete"),
        administrator: mode === "admin" || mode === "review" ? z.literal(true) : z.boolean(),
        canReadMessages: z.boolean(),
        effectivePermissions: z.string().regex(/^\d+$/u),
      }),
    }))
    const everyone = z.object({ id: z.literal(guildId), permissions: z.string() })
    const { roles } = await call("list_roles", { guildId }, z.object({
      ...guild, roles: z.array(z.object({ id, permissions: z.string() })),
    }))
    const { role } = await call("get_role", { guildId, roleId: guildId }, z.object({ ...guild, role: everyone }))
    sandbox.step = "compare everyone permissions with role inventory"
    if (roles.find(item => item.id === guildId)?.permissions !== role.permissions) throw new Error()

    // A channel ID cannot identify another guild
    sandbox.step = "reject out-of-scope guild before lookup"
    const denied = await client.callTool({ name: "list_channels", arguments: { guildId: channelId } })
    if (!denied.isError) throw new Error()
    z.object({ error: z.object({ name: z.literal("PolicyError") }) }).parse(denied.structuredContent)

    if (reactions) {
      sandbox.step = "verify channel read history and reaction permissions"
      if (!permissions.canReadMessages || !(BigInt(permissions.effectivePermissions) & DISCORD_PERMISSIONS.ADD_REACTIONS)) {
        throw new Error()
      }
    }
    if (mode === "cleanup") await cleanupMessage(sandbox, target, fixtureId)
    if (mode === "react") {
      const fixture = await readFixture(call, target, fixtureId)
      await checkReactions(call, target, fixture.id)
      await readFixture(call, target, fixture.id, fixture.content)
    }
    if (mode === "admin") await checkAdmin(sandbox, target, unknownDiscordPermissionBits(BigInt(role.permissions)) !== 0n)
    if (mode === "review") await checkReviews(sandbox, target, inviteRoot, attachment, metadata.unknownFieldCount > 0)
    if (mode === "write") {
      sandbox.step = "verify send permission"
      if (!(BigInt(permissions.effectivePermissions) & DISCORD_PERMISSIONS.SEND_MESSAGES)) {
        throw new Error()
      }
      await runWrite(sandbox, target, messageId => {
        process.stderr.write(`Sandbox message ID ${messageId}\nIf interrupted, inspect the post before requesting cleanup:\n${cleanupCommand(target, messageId)}\n`)
      })
    }
  } catch (error) {
    if (error instanceof SandboxFailure) throw error
    throw new SandboxFailure(sandbox.step, error)
  } finally {
    context.diagnostic(sandbox.report())
    try {
      await client.close()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
}
