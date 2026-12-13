import { type Client, specTypeSchemas, withInputRequired } from "@modelcontextprotocol/client"
import { setTimeout as delay } from "node:timers/promises"
import { z } from "zod"

import { MCP_TOOLSET_NAMES, SCHEMA_VERSION } from "../../src/constants.js"
import { GUILD_FEATURE_MCP_INVALID } from "../../src/guild-feature-mcp-contract.js"
import { GUILD_OVERVIEW_ID_PATTERN } from "../../src/guild-overview.js"
import { MCP_TOOL_ACCESS_NAMES, mcpToolAccessEntry } from "../../src/mcp-tool-catalog.js"
import { MCP_TOOL_RISK_CLASSES, type McpToolName } from "../../src/observability-catalog.js"
import { REVIEWED_PLAN_DIGEST_PATTERN } from "../../src/reviewed-plan.js"

export const id = z.string().regex(GUILD_OVERVIEW_ID_PATTERN)
export const ok = { schemaVersion: z.literal(SCHEMA_VERSION), status: z.literal("ok") }
export const digest = z.string().regex(REVIEWED_PLAN_DIGEST_PATTERN)
export interface Target {
  applicationId: string
  botId: string
  channelId: string
  guildId: string
}

export const commands = {
  "test:live": "read",
  "test:live:admin": "admin",
  "test:live:review": "review",
  "test:live:react-message-content": "react",
  "test:live:write-message-content": "write",
  "test:live:cleanup-message-content": "cleanup",
} as const
export type Mode = typeof commands[keyof typeof commands]

export function cleanupCommand(target: Target, messageId: string) {
  return [
    `GC_SANDBOX_APPLICATION_ID=${id.parse(target.applicationId)}`,
    `GC_SANDBOX_BOT_ID=${id.parse(target.botId)}`,
    `GC_SANDBOX_GUILD_ID=${id.parse(target.guildId)}`,
    `GC_SANDBOX_CHANNEL_ID=${id.parse(target.channelId)}`,
    `GC_SANDBOX_MESSAGE_ID=${id.parse(messageId)}`,
    "npm run test:live:cleanup-message-content",
  ].join(" ")
}

export function sandboxInputs(env: NodeJS.ProcessEnv) {
  const event = env.npm_lifecycle_event
  if (!event || !Object.hasOwn(commands, event)) throw new Error("Use npm run test:live to opt into live Discord reads")
  const mode = commands[event as keyof typeof commands]
  const readId = (key: string) => {
    const result = id.safeParse(env[key])
    if (!result.success) throw new Error("Missing or invalid " + key)
    return result.data
  }
  const target = {
    applicationId: readId("GC_SANDBOX_APPLICATION_ID"),
    botId: readId("GC_SANDBOX_BOT_ID"),
    channelId: readId("GC_SANDBOX_CHANNEL_ID"),
    guildId: readId("GC_SANDBOX_GUILD_ID"),
  }
  if (mode === "cleanup" || mode === "react") return { mode, target, fixtureId: readId("GC_SANDBOX_MESSAGE_ID") }
  return { mode, target, fixtureId: undefined }
}

const rateLimitMarginMs = 250
const maxRetryDelayMs = 120_000
const reactionWrites = new Set<McpToolName>(["add_reactions", "remove_own_reaction"])
const directWrites = new Set<McpToolName>(["send_message", "edit_own_message", ...reactionWrites])
const rateLimit = z.object({
  status: z.literal("rate-limited"),
  error: z.object({ statusCode: z.literal(429), retryAfterMs: z.number().int().positive().max(maxRetryDelayMs) }),
})
const failure = z.object({
  error: z.object({
    name: z.enum(["ConfigurationError", "PolicyError", "DiscordApiError", "InteractionExecutionError"]),
    statusCode: z.number().int().min(400).max(599).optional(),
  }),
})
const evidenceErrors = {
  audit_guild_community: ["error", "GuildCommunityEvidenceError", "Discord returned unknown guild Community bot permission bits"],
  get_guild_feature_configuration: ["guild-feature-evidence-unavailable", "GuildFeatureError", GUILD_FEATURE_MCP_INVALID],
  list_threads: ["error", "ThreadDiscoveryReadEvidenceError", "Discord thread discovery evidence is unavailable: authority"],
  plan_channel_clone: ["error", "ChannelCloneEvidenceError", "Discord returned channel evidence that is not safely cloneable"],
} as const

// Exceptions from the SDK and validators can contain untrusted Discord data
export class SandboxFailure extends Error {
  constructor(step: string, error?: unknown) {
    const fields = error instanceof z.ZodError ? error.issues.map(issue => issue.path.join(".")).join(", ") : ""
    super("Sandbox check failed at " + step + (fields ? " (" + fields + ")" : ""))
  }
}

type Args = Record<string, unknown>
export type ToolCall = <T>(name: McpToolName, args: Args, schema: z.ZodType<T>) => Promise<T>

export class Sandbox {
  readonly checked = new Set<McpToolName>()
  readonly declined = new Set<McpToolName>()
  readonly blocked = new Set<McpToolName>()
  step = "prepare isolated policy"

  constructor(readonly client: Client, readonly mode: Mode) {}

  report() {
    const toolsets = new Set([...this.checked, ...this.declined].map(name => mcpToolAccessEntry(name).toolset))
    return [
      "Verified " + this.checked.size + " distinct tools out of " + MCP_TOOL_ACCESS_NAMES.length,
      [...this.checked].sort().join(", "),
      "Confirmed refusal for " + this.declined.size + " additional tools",
      [...this.declined].sort().join(", "),
      "Combined coverage spans " + toolsets.size + " of " + MCP_TOOLSET_NAMES.length + " toolsets",
      this.blocked.size ? "Excluded from coverage after expected evidence rejections: " + [...this.blocked].sort().join(", ") : "",
    ].filter(Boolean).join("\n")
  }

  readonly call: ToolCall = async (name, args, schema) => {
    const risk = MCP_TOOL_RISK_CLASSES[name]
    const read = risk === "local-read" || risk === "discord-read"
    if (!read && !(this.mode === "write" && directWrites.has(name))
      && !(this.mode === "react" && reactionWrites.has(name))) throw new Error("Unexpected write")
    this.step = name + " request"
    try {
      return await this.#checkedCall(name, args, schema, read)
    } catch (error) {
      // Preserve the failing step if cleanup makes more calls
      throw new SandboxFailure(this.step, error)
    }
  }

  async #request(name: McpToolName, args: Args, read: boolean) {
    const request = { name, arguments: args }
    let result = await this.client.callTool(request)
    if (read && result.isError) {
      const limit = rateLimit.safeParse(result.structuredContent)
      if (limit.success) {
        await delay(limit.data.error.retryAfterMs + rateLimitMarginMs)
        result = await this.client.callTool(request)
      }
    }
    return result
  }

  async expectEvidenceError(name: keyof typeof evidenceErrors, args: Args) {
    this.step = name + " evidence rejection"
    if (MCP_TOOL_RISK_CLASSES[name] !== "discord-read" || (this.mode !== "admin" && this.mode !== "review")) throw new Error()
    const [status, category, message] = evidenceErrors[name]
    const result = await this.#request(name, args, true)
    if (!result.isError) throw new SandboxFailure(this.step)
    z.object({
      status: z.literal(status), error: z.object({ name: z.literal(category), message: z.literal(message) }),
    }).parse(result.structuredContent)
    this.blocked.add(name)
  }

  async #checkedCall<T>(name: McpToolName, args: Args, schema: z.ZodType<T>, read: boolean): Promise<T> {
    const result = await this.#request(name, args, read)
    if (result.isError) this.#fail(result.structuredContent)
    this.step = name + " response"
    const parsed = schema.parse(result.structuredContent)
    this.checked.add(name)
    return parsed
  }

  #fail(content: unknown): never {
    const parsed = failure.safeParse(content)
    if (parsed.success) {
      const { name, statusCode } = parsed.data.error
      this.step += " (" + [name, statusCode].filter(Boolean).join(" ") + ")"
    }
    throw new SandboxFailure(this.step)
  }

  async review(name: McpToolName, args: Args, planDigest: string, confirmCleanup?: (message: string) => Promise<boolean>) {
    this.step = name + " signed confirmation"
    const cleanup = name === "delete_messages" && (this.mode === "write" || this.mode === "cleanup")
    if (mcpToolAccessEntry(name).stage !== "review-execute") throw new Error()
    if (!cleanup && (this.mode !== "review" || !name.startsWith("execute_") || confirmCleanup)) throw new Error()
    const params = { name, arguments: { ...args, planDigest: digest.parse(planDigest) } }
    const initial = await this.client.request({ method: "tools/call", params },
      withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
    if (initial.resultType !== "input_required") this.#fail(initial.structuredContent)
    if (typeof initial.requestState !== "string" || !initial.requestState) throw new Error()
    const requests = z.record(z.string(), z.unknown()).parse(initial.inputRequests)
    const [key, ...others] = Object.keys(requests)
    if (!key || others.length || (cleanup && key !== "confirm_deletion")) throw new Error()
    const request = z.object({
      method: z.literal("elicitation/create"),
      params: z.object({ message: z.string().includes(planDigest) }),
    }).parse(requests[key])
    if (cleanup) {
      z.object({ params: z.object({
        requestedSchema: z.object({
          type: z.literal("object"), required: z.tuple([z.literal("approve")]),
          properties: z.strictObject({ approve: z.object({ type: z.literal("boolean") }) }),
        }),
      }) }).parse(requests[key])
    }
    const approve = cleanup && confirmCleanup && await confirmCleanup(request.params.message)
    this.step = name + (approve ? " cleanup" : " refusal")
    const result = await this.client.request({ method: "tools/call", params: {
      ...params,
      requestState: initial.requestState,
      inputResponses: { [key]: approve ? { action: "accept", content: { approve: true } } : { action: "decline" } },
    } }, specTypeSchemas.CallToolResult)
    if (result.isError) this.#fail(result.structuredContent)
    if (approve) return result.structuredContent
    z.object({ status: z.literal("confirmation-declined"), planDigest: z.literal(planDigest) }).parse(result.structuredContent)
    this.declined.add(name)
    if (cleanup) {
      this.step = "cleanup declined, inspect the exact fixture before another run"
      throw new Error()
    }
  }
}
