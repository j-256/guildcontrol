import type { CallToolResult, McpServer } from "@modelcontextprotocol/server"
import { z } from "zod"
import { catalogOnlyResult } from "./catalog-contract.js"
import { diffChannelMoveSyncOverwrites, type ChannelMoveSyncOverwrite } from "./channel-move-sync.js"
import { CONNECTOR_WEBSITE_URL, DISCORD_CHANNEL_TYPES } from "./constants.js"
import { DISCORD_PERMISSIONS, evaluatePrincipalPermissions } from "./permissions.js"
import type { DiscordChannel } from "./types.js"

export const DEMO_TOOL = "demo_channel_visibility"
export const DEMO_INSTRUCTIONS = `Browse every production GuildControl tool here, including its arguments and approval requirements. On a configured connection, focused and progressive discovery load tools on demand. Run ${DEMO_TOOL} with empty arguments to preview a channel move in a bundled sample guild. This is the only tool that runs in the Inspector. All production calls return CATALOG_ONLY.`

const guildId = "100000000000000001"
const ownerId = "100000000000000002"
const staffRoleId = "100000000000000003"
const view = String(DISCORD_PERMISSIONS.VIEW_CHANNEL)
const roles = [
  { id: guildId, name: "@everyone", position: 0, managed: false, permissions: view },
  { id: staffRoleId, name: "Staff", position: 1, managed: false, permissions: "0" },
]
const staffOnly: ChannelMoveSyncOverwrite[] = [
  { id: guildId, type: 0, allow: "0", deny: view },
  { id: staffRoleId, type: 0, allow: view, deny: "0" },
]
const publicView: ChannelMoveSyncOverwrite[] = [{ id: guildId, type: 0, allow: view, deny: "0" }]
const channels = {
  "#staff": { id: "100000000000000004", permission_overwrites: staffOnly },
  "#welcome": { id: "100000000000000005", permission_overwrites: publicView },
}
const destinations = {
  Community: { id: "100000000000000006", permission_overwrites: publicView },
  "Staff archive": { id: "100000000000000007", permission_overwrites: staffOnly },
}
const inputSchema = z.strictObject({
  channel: z.enum(["#staff", "#welcome"]).default("#staff").describe("Sample text channel to preview. Defaults to #staff."),
  destination: z.enum(["Community", "Staff archive"]).default("Community").describe("Sample category whose permission rules would replace the channel's rules. Defaults to Community."),
})
const outputSchema = z.object({
  source: z.literal("Bundled sample guild"),
  channel: inputSchema.shape.channel,
  destination: inputSchema.shape.destination,
  visibility: z.array(z.object({ role: z.string(), before: z.boolean(), after: z.boolean() })),
  ruleChanges: z.array(z.string()),
  destinationRules: z.array(z.string()),
})

function canView(channel: DiscordChannel, roleId: string): boolean {
  const result = evaluatePrincipalPermissions({
    action: "view-channel",
    channel,
    guildId,
    guildOwnerId: ownerId,
    permissionChannel: channel,
    roles,
    subject: { id: roleId, kind: "role" },
  })
  if (result.allowed === null || result.confidence !== "complete") throw new Error("Incomplete sample guild permissions")
  return result.allowed
}

function viewRule(overwrite: ChannelMoveSyncOverwrite | null): string {
  if (BigInt(overwrite?.allow ?? 0) & DISCORD_PERMISSIONS.VIEW_CHANNEL) return "allow"
  if (BigInt(overwrite?.deny ?? 0) & DISCORD_PERMISSIONS.VIEW_CHANNEL) return "deny"
  return "inherit"
}

function preview(input: unknown): CallToolResult {
  const parsed = inputSchema.safeParse(input ?? {})
  if (!parsed.success) return {
    isError: true,
    content: [{ type: "text", text: "Choose a listed sample channel and destination, or run with empty arguments for #staff and Community." }],
  }
  const { channel, destination } = parsed.data
  const before = { ...channels[channel], guild_id: guildId, type: DISCORD_CHANNEL_TYPES.text }
  const category = destinations[destination]
  const after = { ...before, parent_id: category.id, permission_overwrites: category.permission_overwrites }
  const visibility = roles.map(role => ({ role: role.name, before: canView(before, role.id), after: canView(after, role.id) }))
  const diff = diffChannelMoveSyncOverwrites(before.permission_overwrites, after.permission_overwrites)
  const ruleChanges = diff.changes.map(change => {
    const role = roles.find(row => row.id === change.targetId)!
    return `${role.name} changes from ${viewRule(change.before)} to ${viewRule(change.after)} for View Channel.`
  })
  const destinationRules = roles.map(role => {
    const overwrite = category.permission_overwrites.find(row => row.id === role.id)
    return `${role.name}: ${viewRule(overwrite ?? null)}`
  })
  const structuredContent = { source: "Bundled sample guild", channel, destination, visibility, ruleChanges, destinationRules }
  const text = [
    `Bundled sample guild. Visibility if ${channel} moves to ${destination} and syncs permissions`,
    ...visibility.map(row => {
      if (row.before && row.after) return `${row.role} retains access.`
      if (row.before) return `${row.role} loses access.`
      if (row.after) return `${row.role} gains access.`
      return `${channel} stays hidden from ${row.role}.`
    }),
    ...(ruleChanges.length ? ruleChanges : ["The View Channel rules already match."]),
    `${destination} View Channel rules (${destinationRules.join(", ")}).`,
    "Each row evaluates a role on its own with @everyone. This preview uses invented data and makes no Discord requests.",
    `Try another destination, or connect your own guild at ${CONNECTOR_WEBSITE_URL}/start/getting-started/`,
  ].join("\n")
  return { content: [{ type: "text", text }], structuredContent }
}

export function registerCatalogDemo(server: McpServer): void {
  server.registerTool(DEMO_TOOL, {
    title: "Try a channel visibility preview",
    description: "See which roles gain or lose sight of a sample channel when it inherits a destination category's rules. Run with empty arguments for #staff and Community. Uses bundled data and makes no Discord requests or changes. On a credentialed connector, use explain_channel_access to inspect the bot's actual channel permissions.",
    inputSchema,
    outputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, preview)
  const advertisedOutput = z.toJSONSchema(outputSchema)
  server.server.setRequestHandler("tools/call", ({ params }) => {
    if (params.name === DEMO_TOOL) return server.server.projectCallToolResult(preview(params.arguments), advertisedOutput)
    return server.server.projectCallToolResult(catalogOnlyResult(DEMO_INSTRUCTIONS), undefined)
  })
}
