import assert from "node:assert/strict"
import test from "node:test"

import type { RegisteredTool, ToolAnnotations } from "@modelcontextprotocol/server"

import { CONFIG_RECIPES } from "../src/config-recipes.js"
import {
  CONNECTOR_LIMITS,
  MCP_ALWAYS_AVAILABLE_TOOL_NAMES,
  MCP_DISCOVERY_TOOL_NAME,
  MCP_DOCUMENTATION_SEARCH_TOOL_NAME,
} from "../src/constants.js"
import {
  MCP_TOOL_ACCESS_STAGES,
  MCP_TOOL_CATALOG,
  createMcpToolAccessDocument,
  createMcpToolAccessIndex,
  createMcpToolAccessManifest,
  createDiscordToolDiscoveryCatalog,
  discoverDiscordTools,
  mcpToolAccessEntry,
  mcpToolAccessContract,
  mcpToolUseGuidance,
  type CanonicalMcpToolName,
  type TrackedMcpTool,
} from "../src/mcp-tool-catalog.js"
import { mcpToolStaticRequirements } from "../src/mcp-tool-readiness.js"
import { SETUP_PRESETS } from "../src/setup-presets.js"

const COMPLETE_ANNOTATIONS = Object.freeze({
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
  readOnlyHint: true,
})

const WRITE_ANNOTATIONS = Object.freeze({
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
  readOnlyHint: false,
})

const DESTRUCTIVE_ANNOTATIONS = Object.freeze({
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
  readOnlyHint: false,
})

function trackedTool(options: {
  annotations?: ToolAnnotations
  description?: string
  name?: CanonicalMcpToolName
  title?: string
} = {}): TrackedMcpTool {
  const state = { enabled: true }
  const handle = {
    annotations: options.annotations ?? COMPLETE_ANNOTATIONS,
    description: options.description ?? "List configured Discord guilds",
    disable() {
      state.enabled = false
    },
    enable() {
      state.enabled = true
    },
    get enabled() {
      return state.enabled
    },
    set enabled(value: boolean) {
      state.enabled = value
    },
    title: options.title ?? "List Discord guilds",
  } as unknown as RegisteredTool
  return {
    handle,
    inputSchema: { additionalProperties: false, type: "object" },
    name: options.name ?? "list_guilds",
  }
}

test("tool discovery catalog rejects incomplete annotations and duplicate exact names", () => {
  const incomplete = trackedTool({
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      readOnlyHint: true,
    },
  })
  assert.throws(
    () => createDiscordToolDiscoveryCatalog([incomplete], "full"),
    /complete risk annotations/,
  )

  const duplicate = trackedTool()
  assert.throws(
    () => createDiscordToolDiscoveryCatalog([duplicate, duplicate], "full"),
    /Duplicate tracked MCP tool list_guilds/,
  )
})

test("progressive catalog disables exact handles and bounds compact summaries", () => {
  const tracked = trackedTool({ description: "x".repeat(500) })
  const catalog = createDiscordToolDiscoveryCatalog([tracked], "progressive")

  assert.equal(tracked.handle.enabled, false)
  assert.equal(catalog.entries[0]?.summary.length, CONNECTOR_LIMITS.toolDiscoverySummaryCharacters)
  assert.match(catalog.entries[0]?.summary || "", /\.\.\.$/)
})

test("tool discovery rewards distinct token evidence without substring collisions", () => {
  const catalog = createDiscordToolDiscoveryCatalog([
    trackedTool({
      description: "Read a bounded page of recent Discord messages",
      name: "read_messages",
      title: "Read recent channel messages",
    }),
    trackedTool({
      description: "Review channel order with repeated channel evidence",
      name: "audit_channel_order",
      title: "Audit channel channel order",
    }),
    trackedTool({
      description: "Review one exact role order",
      name: "plan_role_order",
      title: "Review role order",
    }),
  ], "full")

  const ranked = discoverDiscordTools({
    detail: "compact",
    limit: 5,
    query: "summarize recent channel messages",
  }, catalog)
  assert.equal(ranked.matches[0]?.name, "read_messages")
  assert.equal(ranked.matches.some(({ name }) => name === "audit_channel_order"), false)

  const collision = discoverDiscordTools({
    detail: "compact",
    limit: 5,
    query: "view",
  }, catalog)
  assert.equal(collision.matches.some(({ name }) => name === "plan_role_order"), false)
})

test("silent embed discovery exposes only configured companions and honors the read-only risk filter", () => {
  const catalog = createDiscordToolDiscoveryCatalog([
    trackedTool({ name: "plan_embed_message" }),
    trackedTool({ name: "execute_embed_message", annotations: DESTRUCTIVE_ANNOTATIONS }),
    trackedTool({ name: "verify_embed_message" }),
  ], "progressive")
  const result = discoverDiscordTools({ query: "silent", detail: "compact", limit: 5 }, catalog)
  assert.deepEqual(result.matches.map(row => row.name).sort(), ["execute_embed_message", "plan_embed_message", "verify_embed_message"])
  const reads = discoverDiscordTools({ query: "silent", detail: "compact", limit: 5, risk: "external-read" }, catalog)
  assert.deepEqual(reads.matches.map(row => row.name).sort(), ["plan_embed_message", "verify_embed_message"])
})

test("tool discovery prefers caller-retained multi-channel catch-up", () => {
  const catalog = createDiscordToolDiscoveryCatalog([
    trackedTool({
      description: "Catch up across bounded exact Discord channels with independent cursors",
      name: "catch_up_messages",
      title: "Catch up across Discord channels",
    }),
    trackedTool({
      description: "Read one bounded page of Discord messages",
      name: "read_messages",
      title: "Read Discord messages",
    }),
  ], "full")

  const result = discoverDiscordTools({
    detail: "compact",
    limit: 1,
    query: "catch up on new unread messages across channels",
  }, catalog)

  assert.equal(result.matches[0]?.name, "catch_up_messages")
})

test("tool discovery normalizes safe variants while rejecting weak multi-term matches", () => {
  const catalog = createDiscordToolDiscoveryCatalog([
    trackedTool({ name: "list_roles", title: "List Discord roles" }),
    trackedTool({ name: "plan_role_order", title: "Plan role ordering" }),
    trackedTool({
      annotations: WRITE_ANNOTATIONS,
      name: "execute_role_order",
      title: "Execute role ordering",
    }),
    trackedTool({ name: "read_messages", title: "Read Discord messages" }),
    trackedTool({
      name: "get_guild_vanity_url",
      title: "Audit privacy-bounded Discord guild vanity URL",
    }),
    trackedTool({ name: "plan_channel_creation", title: "Plan channel creation" }),
  ], "full")

  const variants = discoverDiscordTools({
    detail: "compact",
    limit: 1,
    query: "reorder roles",
  }, catalog)
  assert.equal(variants.matches[0]?.name, "execute_role_order")

  const terse = discoverDiscordTools({
    detail: "compact",
    limit: 5,
    query: "messages",
  }, catalog)
  assert.equal(terse.matches.some(({ name }) => name === "read_messages"), true)

  const vanity = discoverDiscordTools({
    detail: "compact",
    limit: 1,
    query: "check vanity invite uses",
  }, catalog)
  assert.equal(vanity.matches[0]?.name, "get_guild_vanity_url")

  const weak = discoverDiscordTools({
    detail: "compact",
    limit: 5,
    query: "create an entire Discord server",
  }, catalog)
  assert.deepEqual(weak.matches, [])
})

test("tool discovery distinguishes one reaction from an additive reaction set", () => {
  const catalog = createDiscordToolDiscoveryCatalog([
    trackedTool({
      description: "Add one own Discord reaction",
      name: "add_reaction",
      title: "Add one reaction",
    }),
    trackedTool({
      description: "Add an ordered unique set of own Discord reactions",
      name: "add_reactions",
      title: "Add multiple reactions",
    }),
  ], "full")

  const result = discoverDiscordTools({
    detail: "compact",
    limit: 1,
    query: "add multiple emoji reactions as a status menu",
  }, catalog)

  assert.equal(result.matches[0]?.name, "add_reactions")
})

test("tool discovery routes Discord task handoffs to bounded direct replies", () => {
  const catalog = createDiscordToolDiscoveryCatalog([
    trackedTool({
      description: "Inspect one bounded page of direct replies to an exact task message",
      name: "list_message_replies",
      title: "List exact Discord message replies",
    }),
    trackedTool({
      description: "List aggregate emoji reactions on one message",
      name: "list_message_reactions",
      title: "List message reactions",
    }),
  ], "full")

  const result = discoverDiscordTools({
    detail: "compact",
    limit: 1,
    query: "inspect replies to a coordination task handoff",
  }, catalog)

  assert.equal(result.matches[0]?.name, "list_message_replies")
})

test("tool discovery promotes reviewed execute entry points without crossing exact risk filters", () => {
  const catalog = createDiscordToolDiscoveryCatalog([
    trackedTool({
      name: "plan_message_deletion",
      title: "Plan exact message deletion",
    }),
    trackedTool({
      annotations: DESTRUCTIVE_ANNOTATIONS,
      name: "delete_messages",
      title: "Delete exact messages",
    }),
  ], "full")

  const natural = discoverDiscordTools({
    detail: "compact",
    limit: 1,
    query: "delete a message",
  }, catalog)
  assert.equal(natural.matches[0]?.name, "delete_messages")

  const readOnly = discoverDiscordTools({
    detail: "compact",
    limit: 1,
    query: "delete a message",
    risk: "external-read",
  }, catalog)
  assert.equal(readOnly.matches[0]?.name, "plan_message_deletion")

  const destructiveOnly = discoverDiscordTools({
    detail: "compact",
    limit: 1,
    query: "delete a message",
    risk: "destructive",
  }, catalog)
  assert.equal(destructiveOnly.matches[0]?.name, "delete_messages")

  const exact = discoverDiscordTools({
    detail: "compact",
    limit: 5,
    query: "delete_messages",
  }, catalog)
  assert.deepEqual(exact.matches.map(({ name }) => name), ["delete_messages"])

  const exactPlan = discoverDiscordTools({
    detail: "compact",
    limit: 5,
    query: "plan_message_deletion",
  }, catalog)
  assert.deepEqual(exactPlan.matches.map(({ name }) => name), ["plan_message_deletion"])
  assert.equal(
    exactPlan.matches[0]?.access.guidance.preferredNextTool,
    "delete_messages",
  )
})

test("tool access manifest classifies every tool and binds reviewed companions", () => {
  const manifest = createMcpToolAccessManifest()
  const requirementsUriTemplate = "discord://connector/tool-access/{toolName}"
  const index = createMcpToolAccessIndex(requirementsUriTemplate)
  assert.equal(
    manifest.entries.length,
    Object.keys(MCP_TOOL_CATALOG).length + MCP_ALWAYS_AVAILABLE_TOOL_NAMES.length,
  )
  assert.equal(manifest.entries[0]?.name, "add_reaction")
  assert.equal(
    manifest.entries.some(({ name }) => name === MCP_DISCOVERY_TOOL_NAME),
    true,
  )
  assert.equal(
    manifest.entries.some(({ name }) => name === MCP_DOCUMENTATION_SEARCH_TOOL_NAME),
    true,
  )
  assert.equal(
    Object.values(manifest.stageCounts).reduce((total, count) => total + count, 0),
    manifest.entries.length,
  )
  assert.deepEqual(
    Object.keys(manifest.stageCounts).sort(),
    [...MCP_TOOL_ACCESS_STAGES].sort(),
  )
  assert.equal(manifest.authorityGranted, false)
  assert.equal(manifest.credentialsRequired, false)
  assert.equal(manifest.discordContacted, false)
  assert.equal(manifest.readiness, "target-specific")
  assert.deepEqual(manifest.requirementCoverage, {
    authenticationCounts: Object.fromEntries(
      ["bot", "bot-and-stored-webhook-token", "none", "short-lived-interaction-token"]
        .map((name) => [name, manifest.entries.filter(({ requirements }) => (
          requirements.authentication === name
        )).length]),
    ),
    complete: true,
    exactToolEntries: manifest.entries.filter(({ requirements }) => (
      requirements.source === "exact-tool"
    )).length,
    permissionModeCounts: Object.fromEntries(
      ["all-listed", "conditional", "delegated-runtime", "none"]
        .map((name) => [name, manifest.entries.filter(({ requirements }) => (
          requirements.discord.permissionMode === name
        )).length]),
    ),
    targetAccessProven: false,
    targetScopeCounts: Object.fromEntries(
      ["application", "channel", "catalog", "guild", "interaction", "local", "user", "webhook"]
        .map((name) => [name, manifest.entries.filter(({ requirements }) => (
          requirements.targetScope === name
        )).length]),
    ),
    toolsetEntries: manifest.entries.filter(({ requirements }) => (
      requirements.source === "toolset"
    )).length,
    unknownEntries: 0,
  })
  assert.equal(
    manifest.requirementCoverage.exactToolEntries
      + manifest.requirementCoverage.toolsetEntries,
    manifest.entries.length,
  )
  assert.deepEqual(index.entries, manifest.entries.map(({
    name,
    stage,
    toolset,
    workflow,
  }) => ({ name, stage, toolset, workflow })))
  assert.deepEqual(index.exactRequirementToolNames, manifest.entries
    .filter(({ requirements }) => requirements.source === "exact-tool")
    .map(({ name }) => name))
  assert.deepEqual(index.requirementsResource, {
    uriTemplate: requirementsUriTemplate,
    variable: "toolName",
  })
  assert.deepEqual(index.requirementCoverage, manifest.requirementCoverage)
  assert.deepEqual(index.stageContracts, manifest.stageContracts)
  assert.deepEqual(index.workflows, manifest.workflows)
  assert.equal(index.entries.every((entry) => !("requirements" in entry)), true)
  const channelOrderDocument = createMcpToolAccessDocument(
    "execute_channel_order",
  )
  assert.deepEqual(
    channelOrderDocument.entry,
    mcpToolAccessEntry("execute_channel_order"),
  )
  assert.equal(channelOrderDocument.authorityGranted, false)
  assert.equal(channelOrderDocument.discordContacted, false)
  assert.equal(
    createMcpToolAccessDocument("get_gateway_status").readiness,
    "not-applicable",
  )
  assert.deepEqual(manifest.stageContracts["review-execute"], {
    approval: "host-write-and-signed-interactive",
    authorizationEvidence: "fresh-plan-recheck",
    discordRequest: "write",
    planDigestInput: "computed-by-execute-or-explicit",
    readiness: "target-specific",
  })
  assert.deepEqual(manifest.workflows["message-deletion"], {
    execute: ["delete_messages"],
    plan: ["plan_message_deletion"],
    verify: [],
  })

  const selected = createMcpToolAccessManifest(
    new Set(["connector", "messages"] as const),
  )
  assert.deepEqual(selected.toolsetNames, ["connector", "messages"])
  assert.equal(
    selected.entries.length,
    Object.values(MCP_TOOL_CATALOG)
      .filter(({ toolset }) => selected.toolsetNames.includes(toolset))
      .length + MCP_ALWAYS_AVAILABLE_TOOL_NAMES.length,
  )
  assert.equal(
    selected.entries.every((entry) => (
      entry.name === MCP_DISCOVERY_TOOL_NAME
      || selected.toolsetNames.includes(entry.toolset)
    )),
    true,
  )

  assert.deepEqual(mcpToolAccessContract("get_gateway_status"), {
    approval: "none",
    authorizationEvidence: "none",
    companions: { execute: [], plan: [], verify: [] },
    discordRequest: "none",
    guidance: mcpToolUseGuidance("get_gateway_status"),
    planDigestInput: "not-applicable",
    readiness: "not-applicable",
    requirements: mcpToolStaticRequirements("get_gateway_status", "gateway"),
    stage: "local",
  })
  assert.deepEqual(mcpToolAccessContract("plan_message_deletion"), {
    approval: "none",
    authorizationEvidence: "target-bound-plan",
    companions: {
      execute: ["delete_messages"],
      plan: ["plan_message_deletion"],
      verify: [],
    },
    discordRequest: "read",
    guidance: mcpToolUseGuidance("plan_message_deletion"),
    planDigestInput: "not-applicable",
    readiness: "target-specific",
    requirements: mcpToolStaticRequirements("plan_message_deletion", "deletion"),
    stage: "review-plan",
  })
  assert.deepEqual(mcpToolAccessContract("delete_messages"), {
    approval: "host-write-and-signed-interactive",
    authorizationEvidence: "fresh-plan-recheck",
    companions: {
      execute: ["delete_messages"],
      plan: ["plan_message_deletion"],
      verify: [],
    },
    discordRequest: "write",
    guidance: mcpToolUseGuidance("delete_messages"),
    planDigestInput: "computed-by-execute-or-explicit",
    readiness: "target-specific",
    requirements: mcpToolStaticRequirements("delete_messages", "deletion"),
    stage: "review-execute",
  })
  assert.equal(
    mcpToolAccessContract("verify_direct_message_change").stage,
    "receipt-verify",
  )
  assert.deepEqual(mcpToolAccessContract("send_message"), {
    approval: "host-write-approval",
    authorizationEvidence: "operation-runtime",
    companions: { execute: [], plan: [], verify: [] },
    discordRequest: "write",
    guidance: mcpToolUseGuidance("send_message"),
    planDigestInput: "not-applicable",
    readiness: "target-specific",
    requirements: mcpToolStaticRequirements("send_message", "message-writes"),
    stage: "guarded-write",
  })
  assert.deepEqual(mcpToolUseGuidance("plan_message_deletion"), {
    impact: "destructive-or-high-impact-discord-write",
    impactLabel: "Destructive or high-impact Discord change",
    impactSummary: "Performs a destructive, authority-changing, or otherwise high-impact Discord mutation",
    preferredNextAction: "call-tool",
    preferredNextTool: "delete_messages",
    preferredNextToolReason: "The execute tool prepares a fresh plan internally and requests signed review before any write",
    reviewRequirement: "signed-interactive-review",
    workflowRole: "plan",
  })
  assert.deepEqual(mcpToolUseGuidance("send_message"), {
    impact: "visible-discord-write",
    impactLabel: "Visible Discord write",
    impactSummary: "Creates or changes user-visible Discord interaction content",
    preferredNextAction: "call-tool",
    preferredNextTool: "send_message",
    preferredNextToolReason: "This tool performs the bounded write after MCP host write approval",
    reviewRequirement: "host-write-approval",
    workflowRole: "standalone",
  })
})

test("tool readiness distinguishes static setup, credentials, and live proof", () => {
  const manifest = createMcpToolAccessManifest()
  const byName = new Map(manifest.entries.map((entry) => [entry.name, entry]))

  assert.deepEqual(
    byName.get("send_message")?.requirements.configuration.recipeNames,
    ["message-channel"],
  )
  assert.deepEqual(byName.get("send_message")?.requirements.discord.intents, [])

  assert.deepEqual(byName.get("get_gateway_status")?.requirements.discord, {
    conditions: [],
    hierarchy: "not-applicable",
    intents: [],
    permissionMode: "none",
    permissions: [],
    verification: "not-applicable",
  })
  assert.equal(
    byName.get("send_webhook_message")?.requirements.authentication,
    "bot-and-stored-webhook-token",
  )
  assert.deepEqual(
    byName.get("send_webhook_message")?.requirements.discord.permissions,
    ["VIEW_CHANNEL"],
  )
  assert.deepEqual(
    byName.get("send_webhook_message")?.requirements.configuration.policyPaths,
    [
      "$.capabilities.webhookMessageDelivery",
      "$.readScope.channelIds",
      "$.readScope.guildIds",
      "$.scopes.webhookMessageChannelIds",
      "$.storage.webhookCredentialRoot",
    ],
  )
  assert.equal(
    byName.get("get_connector_status")?.requirements.authentication,
    "bot",
  )
  assert.deepEqual(
    byName.get("get_connector_status")?.requirements.configuration.policyPaths,
    ["$.readScope.guildIds"],
  )
  assert.equal(
    byName.get("audit_application_commands")?.requirements.targetScope,
    "guild",
  )
  assert.equal(byName.get("get_application_command_definition")?.requirements.targetScope, "guild")
  assert.deepEqual(byName.get("get_application_command_definition")?.requirements.configuration.policyPaths, ["$.readScope.guildIds"])
  assert.deepEqual(byName.get("get_application_command_definition")?.requirements.discord.permissions, [])

  assert.deepEqual(
    byName.get("inspect_application_activity_instance")?.requirements.configuration.policyPaths,
    ["$.readScope.channelIds", "$.readScope.guildIds"],
  )
  assert.equal(
    byName.get("respond_to_discord_interaction")?.requirements.authentication,
    "short-lived-interaction-token",
  )
  assert.deepEqual(
    byName.get("plan_bulk_guild_ban")?.requirements.discord.permissions,
    ["BAN_MEMBERS", "MANAGE_GUILD"],
  )
  assert.equal(
    byName.get("plan_bulk_guild_ban")?.requirements.discord.hierarchy,
    "required",
  )
  assert.deepEqual(
    byName.get("read_messages")?.requirements.configuration.presetNames,
    ["channel-reader"],
  )
  assert.deepEqual(
    byName.get("catch_up_messages")?.requirements.configuration.presetNames,
    ["channel-reader"],
  )
  assert.deepEqual(
    byName.get("catch_up_messages")?.requirements.discord,
    {
      conditions: [{
        case: "voice-or-stage-channel",
        permissions: ["CONNECT"],
      }],
      hierarchy: "not-applicable",
      intents: [{
        name: "MESSAGE_CONTENT",
        privileged: true,
        status: "required",
      }],
      permissionMode: "conditional",
      permissions: ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY"],
      verification: "operation-runtime",
    },
  )
  assert.deepEqual(
    byName.get("list_message_replies")?.requirements.configuration.presetNames,
    ["channel-reader"],
  )
  assert.deepEqual(
    byName.get("list_message_replies")?.requirements.discord,
    {
      conditions: [],
      hierarchy: "not-applicable",
      intents: [{
        name: "MESSAGE_CONTENT",
        privileged: true,
        status: "recommended",
      }],
      permissionMode: "all-listed",
      permissions: ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY"],
      verification: "operation-runtime",
    },
  )
  assert.deepEqual(
    byName.get("create_coordination_address")?.requirements,
    {
      authentication: "none",
      configuration: {
        evaluation: "operation-runtime",
        policyPaths: [],
        presetNames: [],
        recipeNames: ["coordination-channel"],
      },
      discord: {
        conditions: [],
        hierarchy: "not-applicable",
        intents: [],
        permissionMode: "none",
        permissions: [],
        verification: "not-applicable",
      },
      source: "exact-tool",
      targetScope: "local",
    },
  )
  assert.deepEqual(
    byName.get("list_coordination_addresses")?.requirements,
    byName.get("list_coordination_notes")?.requirements,
  )
  assert.deepEqual(
    byName.get("list_coordination_notes")?.requirements.discord,
    {
      conditions: [],
      hierarchy: "not-applicable",
      intents: [],
      permissionMode: "all-listed",
      permissions: ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY"],
      verification: "operation-runtime",
    },
  )
  assert.deepEqual(
    byName.get("send_coordination_note")?.requirements.configuration.policyPaths,
    [
      "$.capabilities.interactions",
      "$.readScope.channelIds",
      "$.readScope.guildIds",
      "$.scopes.interactionChannelIds",
      "$.scopes.mentionUserIds",
    ],
  )
  assert.deepEqual(
    byName.get("send_coordination_note")?.requirements.configuration.recipeNames,
    ["coordination-channel"],
  )
  assert.deepEqual(
    byName.get("send_coordination_note")?.requirements.discord,
    {
      conditions: [
        { case: "direct-channel", permissions: ["SEND_MESSAGES"] },
        { case: "thread-channel", permissions: ["SEND_MESSAGES_IN_THREADS"] },
      ],
      hierarchy: "not-applicable",
      intents: [],
      permissionMode: "conditional",
      permissions: ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY"],
      verification: "operation-runtime",
    },
  )
  assert.deepEqual(
    byName.get("plan_guild_blueprint")?.requirements.configuration.recipeNames,
    ["guild-starter", "guild-builder"],
  )
  assert.deepEqual(
    byName.get("compile_guild_blueprint_starter")?.requirements.configuration.recipeNames,
    ["guild-starter", "guild-builder"],
  )
  assert.deepEqual(
    byName.get("capture_guild_blueprint")?.requirements.configuration.recipeNames,
    ["guild-builder"],
  )
  assert.equal(
    byName.get("plan_guild_blueprint")?.requirements.discord.permissionMode,
    "delegated-runtime",
  )
  assert.deepEqual(
    byName.get("plan_component_message")?.requirements.discord.permissions,
    ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY"],
  )
  assert.deepEqual(
    byName.get("plan_component_message")?.requirements.discord.conditions,
    [
      { case: "component-media-layout", permissions: ["EMBED_LINKS"] },
      { case: "component-media-upload", permissions: ["ATTACH_FILES"] },
      { case: "direct-channel", permissions: ["SEND_MESSAGES"] },
      { case: "thread-channel", permissions: ["SEND_MESSAGES_IN_THREADS"] },
    ],
  )
  assert.deepEqual(
    byName.get("verify_component_message")?.requirements.discord.conditions,
    [],
  )
  assert.deepEqual(
    byName.get("list_voice_regions")?.requirements.configuration.policyPaths,
    [],
  )
  assert.deepEqual(
    byName.get("list_default_soundboard_sounds")?.requirements.configuration.policyPaths,
    ["$.capabilities.soundboardAudit"],
  )
  assert.deepEqual(
    byName.get("get_current_bot_profile")?.requirements.configuration.policyPaths,
    ["$.capabilities.botProfileAudit"],
  )
  assert.deepEqual(
    byName.get("parse_discord_reference")?.requirements.configuration.policyPaths,
    ["$.readScope.channelIds", "$.readScope.guildIds"],
  )
  assert.deepEqual(
    byName.get("add_reaction")?.requirements.discord.conditions,
    [{
      case: "reaction-not-already-present",
      permissions: ["ADD_REACTIONS"],
    }],
  )
  assert.deepEqual(
    byName.get("add_reactions")?.requirements,
    byName.get("add_reaction")?.requirements,
  )
  assert.deepEqual(
    byName.get("list_archived_threads")?.requirements.discord,
    {
      conditions: [{ case: "private-archive", permissions: ["MANAGE_THREADS"] }],
      hierarchy: "not-applicable",
      intents: [],
      permissionMode: "conditional",
      permissions: ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY"],
      verification: "operation-runtime",
    },
  )
  for (const entry of manifest.entries) {
    if (entry.requirements.targetScope === "guild") {
      assert.equal(
        entry.requirements.configuration.policyPaths.includes("$.readScope.guildIds"),
        true,
      )
    }
    if (entry.requirements.targetScope === "channel") {
      assert.equal(
        entry.requirements.configuration.policyPaths.includes("$.readScope.guildIds")
          && entry.requirements.configuration.policyPaths.includes("$.readScope.channelIds"),
        true,
      )
    }
  }
  assert.equal(
    manifest.entries.every(({ requirements }) => (
      requirements.discord.verification === "not-applicable"
        ? requirements.authentication === "none"
        : requirements.authentication !== "none"
    )),
    true,
  )
  assert.deepEqual(
    manifest.entries.filter(({ name, stage, requirements }) => (
      stage === "local" && requirements.authentication !== "none"
      || stage !== "local" && requirements.authentication === "none" && name !== "inspect_public_guild_template"
    )),
    [],
  )
  assert.equal(
    manifest.entries.every(({ requirements }) => (
      Object.isFrozen(requirements)
      && Object.isFrozen(requirements.configuration)
      && Object.isFrozen(requirements.configuration.policyPaths)
      && Object.isFrozen(requirements.discord)
      && Object.isFrozen(requirements.discord.conditions)
      && requirements.discord.conditions.every(Object.isFrozen)
      && Object.isFrozen(requirements.discord.intents)
      && requirements.discord.intents.every(Object.isFrozen)
      && Object.isFrozen(requirements.discord.permissions)
    )),
    true,
  )
  for (const entry of manifest.entries) {
    for (const presetName of entry.requirements.configuration.presetNames) {
      const preset = SETUP_PRESETS.find(({ name }) => name === presetName)
      assert.ok(preset)
      assert.equal(preset.toolNames.includes(entry.name), true)
    }
    for (const recipeName of entry.requirements.configuration.recipeNames) {
      const recipe = CONFIG_RECIPES.find(({ name }) => name === recipeName)
      assert.ok(recipe)
      assert.equal(recipe.toolNames.includes(entry.name), true)
    }
  }
})

test("tool discovery returns the canonical access contract in compact results", () => {
  const catalog = createDiscordToolDiscoveryCatalog([
    trackedTool({
      annotations: DESTRUCTIVE_ANNOTATIONS,
      name: "execute_role_order",
      title: "Execute role ordering",
    }),
    trackedTool({ name: "plan_role_order", title: "Plan role ordering" }),
  ], "full")
  const result = discoverDiscordTools({
    detail: "compact",
    limit: 1,
    query: "execute_role_order",
  }, catalog)

  assert.deepEqual(
    result.matches[0]?.access,
    mcpToolAccessContract("execute_role_order"),
  )
})

test("forum starter readiness separates file and moderated-tag authority", () => {
  const requirements = mcpToolStaticRequirements("plan_forum_post", "forum-posts")
  assert.deepEqual(requirements.discord.intents, [])
  assert.deepEqual(mcpToolStaticRequirements("execute_forum_post", "forum-posts").discord.intents, [])
  assert.equal(requirements.discord.permissions.includes("ATTACH_FILES"), false)
  assert.equal(requirements.discord.permissionMode, "conditional")
  assert.ok(requirements.discord.conditions.some(({ case: selected, permissions }) =>
    selected === "file-starter" && permissions.includes("ATTACH_FILES")))
  assert.ok(requirements.discord.conditions.some(({ case: selected, permissions }) =>
    selected === "moderated-tag" && permissions.includes("MANAGE_THREADS")))
  for (const path of ["$.capabilities.attachments", "$.scopes.attachmentChannelIds", "$.storage.attachmentRoots", "$.limits.attachmentMaxBytes"]) {
    assert.ok(requirements.configuration.policyPaths.includes(path))
  }
})

test("guild bot presentation metadata keeps independent self-member authority", () => {
  for (const name of ["get_guild_bot_profile", "plan_guild_bot_profile_change", "execute_guild_bot_profile_change"] as const) {
    assert.equal(MCP_TOOL_CATALOG[name].toolset, "guild-bot-profile")
    const requirements = mcpToolStaticRequirements(name, "guild-bot-profile")
    assert.equal(requirements.targetScope, "guild")
    assert.deepEqual(requirements.discord.permissions, [])
    assert.deepEqual(requirements.discord.intents, [])
    assert.ok(requirements.configuration.policyPaths.includes("$.capabilities.guildBotProfileAudit"))
    assert.ok(requirements.configuration.policyPaths.includes("$.scopes.guildBotProfileGuildIds"))
    assert.equal(requirements.configuration.policyPaths.includes("$.capabilities.botProfileChanges"), false)
  }
  assert.equal(MCP_TOOL_CATALOG.plan_guild_bot_profile_change.workflow, MCP_TOOL_CATALOG.execute_guild_bot_profile_change.workflow)
})


test("attachment publication readiness distinguishes own-message reads from external replies", () => {
  const requirement = mcpToolStaticRequirements("plan_attachment_message", "attachments")
  assert.ok(requirement.configuration.policyPaths.includes("$.limits.attachmentMaxBytes"))
  assert.ok(requirement.discord.intents.some(value => value.name === "MESSAGE_CONTENT" && value.status === "conditional"))
  assert.ok(requirement.discord.permissions.includes("ATTACH_FILES"))
  assert.ok(!requirement.configuration.policyPaths.includes("$.capabilities.embedMessages"))
  assert.deepEqual(requirement.configuration.conditionalPolicyPaths, [
    { case: "embeds is provided", policyPaths: ["$.capabilities.embedMessages", "$.scopes.embedMessageChannelIds"] },
    { case: "authored embeds include HTTP(S) destinations", policyPaths: ["$.scopes.embedMessageOrigins"] },
    { case: "an exact user or reply-author notification is selected", policyPaths: ["$.notifications.userMentions", "$.scopes.mentionUserIds"] },
  ])
  assert.ok(requirement.discord.conditions.some(value =>
    value.case === "authored-embeds" && value.permissions.includes("EMBED_LINKS"),
  ))
})


test("initial position readiness keeps Gateway conditional on the selected creation variant", () => {
  const requirements = mcpToolStaticRequirements("plan_channel_creation", "channel-creation")
  assert.ok(requirements.discord.intents.some(value => value.name === "GUILDS" && value.status === "conditional"))
  assert.ok(requirements.discord.conditions.some(value => value.case === "explicit-initial-position-requires-complete-Gateway-topology"))
  assert.equal(requirements.configuration.policyPaths.includes("$.capabilities.channelOrderingChanges"), false)
})

test("guild previews and sticker catalogs expose separate read authority", () => {
  assert.equal(MCP_TOOL_CATALOG.get_guild_preview.toolset, "guild-profile")
  const preview = mcpToolStaticRequirements("get_guild_preview", "guild-profile")
  assert.equal(preview.targetScope, "guild")
  assert.deepEqual(preview.configuration.policyPaths, ["$.capabilities.guildProfileAudit", "$.readScope.guildIds", "$.scopes.guildProfileGuildIds"])
  assert.deepEqual(preview.discord.permissions, [])
  assert.deepEqual(preview.discord.intents, [])
  assert.equal(MCP_TOOL_CATALOG.list_sticker_packs.toolset, "sticker-catalog")
  const catalog = mcpToolStaticRequirements("list_sticker_packs", "sticker-catalog")
  assert.equal(catalog.targetScope, "catalog")
  assert.equal(catalog.authentication, "bot")
  assert.deepEqual(catalog.configuration.policyPaths, ["$.capabilities.stickerCatalogAudit"])
  assert.deepEqual(catalog.discord.permissions, [])
  assert.deepEqual(catalog.discord.intents, [])
})

test("webhook avatar setup is conditional on selected action without adding Gateway or authority", () => {
  for (const name of ["plan_webhook_creation", "execute_webhook_creation", "plan_webhook_change", "execute_webhook_change"] as const) {
    const requirement = mcpToolStaticRequirements(name, "webhooks")
    assert.equal(requirement.source, "exact-tool")
    assert.equal(requirement.targetScope, "channel")
    assert.ok(requirement.configuration.policyPaths.includes("$.capabilities.webhookAvatars"))
    assert.ok(requirement.configuration.policyPaths.includes("$.storage.webhookAvatarRoots"))
    assert.ok(requirement.discord.conditions.some(row => row.case === "default-avatar-selection-requires-independent-avatar-policy"))
    assert.ok(requirement.discord.conditions.some(row => row.case === "set-default-avatar-requires-owned-image-roots"))
    assert.deepEqual(requirement.discord.permissions, ["VIEW_CHANNEL", "MANAGE_WEBHOOKS"])
    assert.deepEqual(requirement.discord.intents, [])
  }
})

test("initial overwrite readiness reports conditional exact scopes and guild permission proof", () => {
  for (const name of ["plan_channel_creation", "execute_channel_creation"] as const) {
    const requirements = mcpToolStaticRequirements(name, "channel-creation")
    for (const path of ["$.capabilities.channelInitialOverwrites", "$.scopes.channelInitialOverwriteRoleIds", "$.scopes.channelInitialOverwriteUserIds", "$.gateway.enabled"]) assert.ok(requirements.configuration.policyPaths.includes(path))
    assert.equal(requirements.discord.hierarchy, "not-applicable")
    assert.equal(requirements.discord.permissions.includes("MANAGE_ROLES"), false)
    assert.ok(requirements.discord.conditions.some(value => value.case === "outgoing-MANAGE_ROLES-requires-guild-administrator" && value.permissions.includes("ADMINISTRATOR")))
    assert.ok(requirements.discord.conditions.some(value => value.case === "initial-overwrites-require-guild-subset-for-all-allow-and-deny-bits"))
  }
})

test("associated Stage setup reports independent scopes and creator-sensitive local authority", () => {
  for (const name of ["plan_stage_instance_change", "execute_stage_instance_change"] as const) {
    const requirements = mcpToolStaticRequirements(name, "stage-instances")
    for (const path of ["$.capabilities.stageEventAssociations", "$.scopes.stageEventIds", "$.capabilities.scheduledEventAudit", "$.scopes.scheduledEventGuildIds"]) assert.ok(requirements.configuration.policyPaths.includes(path))
    assert.equal(requirements.configuration.policyPaths.includes("$.capabilities.scheduledEventChanges"), false)
    assert.equal(requirements.configuration.policyPaths.includes("$.gateway.enabled"), false)
    assert.ok(requirements.discord.conditions.some(row => row.case === "associated-other-or-unknown-creator-local-policy" && row.permissions.includes("MANAGE_EVENTS")))
    assert.ok(requirements.discord.conditions.some(row => row.case === "start-notification" && row.permissions.includes("MENTION_EVERYONE")))
  }
})

test("widget image URL setup keeps exact independent read authority without management permission", () => {
  assert.equal(MCP_TOOL_CATALOG.get_guild_widget_image_url.toolset, "widget-images")
  const requirement = mcpToolStaticRequirements("get_guild_widget_image_url", "widget-images")
  assert.equal(requirement.targetScope, "guild")
  assert.equal(requirement.authentication, "bot")
  assert.deepEqual(requirement.configuration.policyPaths, ["$.capabilities.widgetImageUrls", "$.readScope.guildIds", "$.scopes.widgetImageGuildIds"])
  assert.deepEqual(requirement.discord.permissions, [])
  assert.deepEqual(requirement.discord.intents, [])
})

test("Stage participant tools keep separate exact read and reviewed MUTE authority without Gateway or joined-bot requirements", () => {
  for (const name of ["get_stage_participant", "plan_stage_participant_change", "execute_stage_participant_change"] as const) {
    assert.equal(MCP_TOOL_CATALOG[name].toolset, "stage-participants")
    const requirement = mcpToolStaticRequirements(name, "stage-participants")
    assert.deepEqual(requirement.discord.intents, [])
    assert.equal(requirement.targetScope, "channel")
    assert.ok(requirement.configuration.policyPaths.includes("$.capabilities.stageParticipantAudit"))
    assert.ok(requirement.configuration.policyPaths.includes("$.capabilities.memberVoiceAudit"))
    assert.ok(requirement.configuration.policyPaths.includes("$.scopes.memberVoiceGuildIds"))
    assert.ok(requirement.configuration.policyPaths.includes("$.scopes.memberVoiceChannelIds"))
    assert.equal(requirement.configuration.policyPaths.includes("$.gateway.enabled"), false)
    assert.deepEqual(requirement.discord.permissions, name === "get_stage_participant" ? ["VIEW_CHANNEL", "CONNECT"] : ["VIEW_CHANNEL", "CONNECT", "MUTE_MEMBERS"])
    for (const permission of ["MOVE_MEMBERS", "MANAGE_CHANNELS", "SPEAK"] as const) assert.equal(requirement.discord.permissions.includes(permission), false)
    if (name !== "get_stage_participant") {
      assert.ok(requirement.configuration.policyPaths.includes("$.capabilities.stageParticipantChanges"))
      assert.ok(requirement.configuration.policyPaths.includes("$.capabilities.memberVoiceChanges"))
      assert.ok(requirement.configuration.policyPaths.includes("$.scopes.protectedUserIds"))
    }
  }
  assert.equal(MCP_TOOL_CATALOG.plan_stage_participant_change.workflow, MCP_TOOL_CATALOG.execute_stage_participant_change.workflow)
})

test("self Stage readiness separates conditional action grants from other-member write authority", () => {
  for (const name of ["get_current_stage_state", "plan_current_stage_state_change", "execute_current_stage_state_change"] as const) {
    assert.equal(MCP_TOOL_CATALOG[name].toolset, "stage-self")
    const requirement = mcpToolStaticRequirements(name, "stage-self")
    assert.deepEqual(requirement.discord.intents, [])
    assert.deepEqual(requirement.discord.permissions, ["VIEW_CHANNEL", "CONNECT"])
    assert.ok(requirement.configuration.policyPaths.includes("$.capabilities.stageSelfAudit"))
    assert.ok(requirement.configuration.policyPaths.includes("$.capabilities.memberVoiceAudit"))
    assert.equal(requirement.configuration.policyPaths.includes("$.capabilities.memberVoiceChanges"), false)
    assert.equal(requirement.configuration.policyPaths.includes("$.scopes.protectedUserIds"), false)
    assert.equal(requirement.configuration.policyPaths.includes("$.gateway.enabled"), false)
    if (name !== "get_current_stage_state") {
      assert.ok(requirement.configuration.policyPaths.includes("$.capabilities.stageSelfChanges"))
      assert.ok(requirement.discord.conditions.some(row => row.case === "selected-self-unsuppression" && row.permissions.includes("MUTE_MEMBERS")))
      assert.ok(requirement.discord.conditions.some(row => row.case === "selected-nonnull-request-time" && row.permissions.includes("REQUEST_TO_SPEAK")))
    }
  }
})

test("combined channel move sync readiness exposes intersected write scopes and complete Gateway proof", () => {
  for (const name of ["plan_channel_move_sync", "execute_channel_move_sync"] as const) {
    assert.equal(MCP_TOOL_CATALOG[name].toolset, "channel-move-sync")
    const requirements = mcpToolStaticRequirements(name, "channel-move-sync")
    for (const path of ["$.capabilities.channelMoveSyncChanges", "$.capabilities.channelOrderingAudit", "$.capabilities.channelOrderingChanges", "$.capabilities.permissionSyncs", "$.scopes.channelOrderingGuildIds", "$.scopes.permissionSyncChannelIds", "$.scopes.channelMoveSyncCategoryIds", "$.scopes.protectedUserIds", "$.gateway.enabled"]) assert.ok(requirements.configuration.policyPaths.includes(path), path)
    assert.deepEqual([...requirements.discord.permissions].sort(), ["VIEW_CHANNEL", "MANAGE_CHANNELS", "MANAGE_ROLES"].sort())
    assert.ok(requirements.discord.intents.some(row => row.name === "GUILDS" && row.status === "required"))
    assert.equal(requirements.discord.hierarchy, "not-applicable")
    assert.ok(requirements.discord.conditions.some(row => row.case === "voice-or-stage-child-local-effective-authority" && row.permissions.includes("CONNECT")))
  }
})

test("self Stage readiness separates scoped reads and conditional self permissions from other-member authority", () => {
  for (const name of ["get_current_stage_state", "plan_current_stage_state_change", "execute_current_stage_state_change"] as const) {
    assert.equal(MCP_TOOL_CATALOG[name].toolset, "stage-self")
    const requirement = mcpToolStaticRequirements(name, "stage-self")
    assert.deepEqual(requirement.discord.intents, [])
    assert.deepEqual(requirement.discord.permissions, ["VIEW_CHANNEL", "CONNECT"])
    assert.ok(requirement.configuration.policyPaths.includes("$.capabilities.stageSelfAudit"))
    assert.ok(requirement.configuration.policyPaths.includes("$.capabilities.memberVoiceAudit"))
    assert.ok(requirement.configuration.policyPaths.includes("$.scopes.memberVoiceGuildIds"))
    assert.ok(requirement.configuration.policyPaths.includes("$.scopes.memberVoiceChannelIds"))
    assert.equal(requirement.configuration.policyPaths.includes("$.capabilities.memberVoiceChanges"), false)
    assert.equal(requirement.configuration.policyPaths.includes("$.scopes.protectedUserIds"), false)
    assert.equal(requirement.configuration.policyPaths.includes("$.gateway.enabled"), false)
    if (name !== "get_current_stage_state") {
      assert.ok(requirement.configuration.policyPaths.includes("$.capabilities.stageSelfChanges"))
      assert.equal(requirement.discord.permissionMode, "conditional")
      assert.ok(requirement.discord.conditions.some(row => row.case === "selected-self-unsuppression" && row.permissions.includes("MUTE_MEMBERS")))
      assert.ok(requirement.discord.conditions.some(row => row.case === "selected-nonnull-request-time" && row.permissions.includes("REQUEST_TO_SPEAK")))
    }
  }
  assert.equal(MCP_TOOL_CATALOG.plan_current_stage_state_change.workflow, MCP_TOOL_CATALOG.execute_current_stage_state_change.workflow)
})

test("combined move sync access contracts keep review read-only and signed execution destructive without granting authority", () => {
  const plan = mcpToolAccessEntry("plan_channel_move_sync")
  const execute = mcpToolAccessEntry("execute_channel_move_sync")
  assert.equal(plan.toolset, "channel-move-sync")
  assert.equal(execute.toolset, "channel-move-sync")
  const document = createMcpToolAccessDocument("execute_channel_move_sync")
  assert.equal(document.authorityGranted, false)
  assert.equal(document.discordContacted, false)
  assert.deepEqual(createMcpToolAccessManifest().workflows["channel-move-sync"], { execute: ["execute_channel_move_sync"], plan: ["plan_channel_move_sync"], verify: [] })
  assert.equal(MCP_TOOL_CATALOG.plan_channel_move_sync.workflow, MCP_TOOL_CATALOG.execute_channel_move_sync.workflow)
})


test("channel type conversion readiness separates native management and local dependency inspection", () => {
  for (const name of ["plan_channel_type_conversion", "execute_channel_type_conversion"] as const) {
    assert.equal(MCP_TOOL_CATALOG[name].toolset, "channel-type-conversion")
    const requirements = mcpToolStaticRequirements(name, "channel-type-conversion")
    for (const path of ["$.capabilities.channelTypeConversions", "$.scopes.channelTypeConversionGuildIds", "$.scopes.channelTypeConversionChannelIds", "$.gateway.enabled"]) assert.ok(requirements.configuration.policyPaths.includes(path), path)
    assert.deepEqual([...requirements.discord.permissions].sort(), ["VIEW_CHANNEL", "MANAGE_CHANNELS"].sort())
    assert.ok(requirements.discord.intents.some(row => row.name === "GUILDS" && row.status === "required"))
    assert.equal(requirements.discord.hierarchy, "not-applicable")
    const local = requirements.discord.conditions.find(row => row.case === "local-thread-and-webhook-collateral-inspection")
    assert.ok(local)
    assert.deepEqual([...local.permissions].sort(), ["READ_MESSAGE_HISTORY", "MANAGE_THREADS", "MANAGE_WEBHOOKS"].sort())
    assert.ok(!requirements.discord.permissions.includes("MANAGE_ROLES"))
  }
})

test("channel type conversion access metadata exposes only the paired reviewed workflow and no authority grant", () => {
  assert.equal(MCP_TOOL_CATALOG.plan_channel_type_conversion.toolset, "channel-type-conversion")
  assert.equal(MCP_TOOL_CATALOG.execute_channel_type_conversion.toolset, "channel-type-conversion")
  assert.equal(MCP_TOOL_CATALOG.plan_channel_type_conversion.workflow, MCP_TOOL_CATALOG.execute_channel_type_conversion.workflow)
  const entry = createMcpToolAccessDocument("execute_channel_type_conversion")
  assert.equal(entry.authorityGranted, false)
  assert.equal(entry.discordContacted, false)
  assert.deepEqual(createMcpToolAccessManifest().workflows["channel-type-conversion"], { execute: ["execute_channel_type_conversion"], plan: ["plan_channel_type_conversion"], verify: [] })
})


test("thread discovery readiness keeps metadata independent from optional starter content", () => {
  for (const name of ["list_threads", "search_threads"] as const) {
    assert.equal(MCP_TOOL_CATALOG[name].toolset, "thread-discovery")
    const requirements = mcpToolStaticRequirements(name, "thread-discovery")
    for (const path of ["$.scopes.threadDiscoveryGuildIds", "$.scopes.threadDiscoveryChannelIds", "$.threads.reads"]) assert.ok(requirements.configuration.policyPaths.includes(path), path)
    assert.deepEqual([...requirements.discord.permissions].sort(), ["VIEW_CHANNEL", "READ_MESSAGE_HISTORY"].sort())
    assert.equal(requirements.discord.hierarchy, "not-applicable")
    assert.ok(!requirements.configuration.policyPaths.includes("$.gateway.enabled"))
    assert.ok(!requirements.discord.intents.some(row => row.name === "GUILD_MEMBERS"))
  }
  const listing = mcpToolStaticRequirements("list_threads", "thread-discovery")
  assert.ok(listing.configuration.policyPaths.includes("$.capabilities.threadDiscovery"))
  assert.ok(!listing.configuration.policyPaths.includes("$.capabilities.threadIndexedSearch"))
  assert.deepEqual(listing.discord.intents, [])
  const indexed = mcpToolStaticRequirements("search_threads", "thread-discovery")
  assert.ok(indexed.configuration.policyPaths.includes("$.capabilities.threadIndexedSearch"))
  assert.ok(!indexed.configuration.policyPaths.includes("$.capabilities.threadDiscovery"))
  assert.ok(indexed.discord.intents.some(row => row.name === "MESSAGE_CONTENT" && row.status === "conditional"))
})


test("event invite readiness preserves ordinary creation with conditional exact event authority", () => {
  for (const name of ["plan_invite_creation", "execute_invite_creation"] as const) {
    const requirements = mcpToolStaticRequirements(name, "invites")
    for (const path of ["$.capabilities.inviteCreation", "$.scopes.inviteCreationChannelIds", "$.capabilities.eventInviteCreation", "$.scopes.eventInviteGuildIds", "$.scopes.eventInviteIds", "$.storage.inviteCapabilityRoots"]) assert.ok(requirements.configuration.policyPaths.includes(path))
    assert.equal(requirements.discord.permissionMode, "conditional")
    assert.equal(requirements.discord.intents.some(row => row.privileged && row.status === "required"), false)
    assert.ok(MCP_TOOL_CATALOG[name].keywords.includes("event"))
  }
})


test("stream invite readiness is conditional and does not grant voice moderation", () => {
  for (const name of ["plan_invite_creation", "execute_invite_creation"] as const) {
    const requirements = mcpToolStaticRequirements(name, "invites")
    for (const path of ["$.capabilities.streamInviteCreation", "$.scopes.inviteStreamUserIds", "$.capabilities.inviteCreation", "$.scopes.inviteCreationChannelIds"]) assert.ok(requirements.configuration.policyPaths.includes(path))
    const stream = requirements.discord.conditions.find(row => row.case === "stream-target")
    assert.ok(stream)
    assert.deepEqual(new Set(stream.permissions), new Set(["VIEW_CHANNEL", "CONNECT", "CREATE_INSTANT_INVITE"]))
    assert.equal(requirements.configuration.policyPaths.includes("$.capabilities.memberVoiceChanges"), false)
    assert.equal(requirements.discord.intents.some(row => row.name === "GUILD_VOICE_STATES"), false)
    assert.ok(MCP_TOOL_CATALOG[name].keywords.includes("stream"))
  }
})

test("embedded invite readiness uses conditional exact application authority without voice observation", () => {
  for (const name of ["plan_invite_creation", "execute_invite_creation"] as const) {
    const requirements = mcpToolStaticRequirements(name, "invites")
    for (const path of ["$.capabilities.embeddedAppInviteCreation", "$.scopes.inviteTargetApplicationIds", "$.capabilities.inviteCreation", "$.scopes.inviteCreationChannelIds"]) assert.ok(requirements.configuration.policyPaths.includes(path))
    const embedded = requirements.discord.conditions.find(row => row.case === "embedded-application-target")
    assert.ok(embedded)
    assert.deepEqual(new Set(embedded.permissions), new Set(["VIEW_CHANNEL", "CONNECT", "CREATE_INSTANT_INVITE"]))
    assert.equal(requirements.discord.intents.some(row => row.name === "GUILD_VOICE_STATES"), false)
    assert.ok(MCP_TOOL_CATALOG[name].keywords.includes("embedded"))
  }
})

test("invite acceptance audience discovery has independent read-only scope and local inventory permission", () => {
  for (const name of ["list_invite_target_users", "get_invite_target_users_job_status"] as const) {
    assert.equal(MCP_TOOL_CATALOG[name].toolset, "invites")
    assert.ok(MCP_TOOL_CATALOG[name].keywords.includes("acceptance"))
    const requirements = mcpToolStaticRequirements(name, "invites")
    assert.ok(requirements.configuration.policyPaths.includes("$.capabilities.inviteTargetAudit"))
    assert.ok(requirements.configuration.policyPaths.includes("$.scopes.inviteTargetGuildIds"))
    assert.equal(requirements.configuration.policyPaths.includes("$.capabilities.inviteCreation"), false)
    assert.equal(requirements.configuration.policyPaths.includes("$.storage.inviteCapabilityRoots"), false)
    assert.ok(requirements.discord.conditions.some(row => row.case === "local-guild-inventory-resolution" && row.permissions.includes("MANAGE_GUILD")))
    assert.equal(requirements.discord.intents.length, 0)
  }
})


test("invite recipient change discovery keeps independent write scopes and conditional persistent-role authority", () => {
  for (const name of ["plan_invite_target_change", "execute_invite_target_change"] as const) {
    assert.equal(MCP_TOOL_CATALOG[name].toolset, "invites")
    const requirements = mcpToolStaticRequirements(name, "invites")
    for (const path of ["$.capabilities.inviteTargetChanges", "$.scopes.inviteTargetChangeGuildIds", "$.scopes.inviteTargetChangeChannelIds", "$.scopes.inviteTargetUserIds", "$.capabilities.inviteRoleAssignment", "$.scopes.inviteRoleIds"]) assert.ok(requirements.configuration.policyPaths.includes(path))
    assert.equal(requirements.configuration.policyPaths.includes("$.capabilities.inviteCreation"), false)
    assert.equal(requirements.configuration.policyPaths.includes("$.storage.inviteCapabilityRoots"), false)
    assert.ok(requirements.discord.conditions.some(row => row.case === "authenticated-role-grants" && row.permissions.includes("MANAGE_ROLES")))
    assert.ok(requirements.discord.intents.some(row => row.name === "GUILDS" && row.status === "conditional"))
  }
})

test("CSV replacement discovery returns the reviewed recipient workflow", () => {
  const catalog = createDiscordToolDiscoveryCatalog([
    trackedTool({ name: "plan_invite_target_change", title: "Review existing invite recipients" }),
    trackedTool({ name: "execute_invite_target_change", title: "Apply reviewed invite recipients" }),
    trackedTool({ name: "plan_invite_creation", title: "Create an invite" }),
  ], "full")
  const result = discoverDiscordTools({ detail: "compact", limit: 5, query: "csv replace" }, catalog)
  assert.deepEqual(result.matches.map(value => value.name).sort(), ["execute_invite_target_change", "plan_invite_target_change"])
})

test("reusable invite discovery selects recipient management", () => {
  const catalog = createDiscordToolDiscoveryCatalog([
    trackedTool({ name: "plan_invite_target_change", title: "Review existing recipients" }),
    trackedTool({ name: "execute_invite_target_change", title: "Apply reviewed recipients" }),
    trackedTool({ name: "plan_invite_creation", title: "Create an invite" }),
  ], "full")
  const result = discoverDiscordTools({ detail: "compact", limit: 5, query: "reusable" }, catalog)
  assert.deepEqual(result.matches.map(value => value.name).sort(), ["execute_invite_target_change", "plan_invite_target_change"])
})


test("public template readiness separates anonymous public reads from local custody and pure comparison", () => {
  const byName = new Map(createMcpToolAccessManifest().entries.map(entry => [entry.name, entry]))
  const inspection = byName.get("inspect_public_guild_template")!
  assert.equal(inspection.stage, "live-read")
  assert.equal(inspection.requirements.authentication, "none")
  assert.equal(inspection.requirements.targetScope, "catalog")
  assert.deepEqual(inspection.requirements.discord.permissions, [])
  assert.deepEqual(inspection.requirements.configuration.policyPaths, ["$.capabilities.publicTemplateAudit", "$.storage.publicTemplateCodeFiles"])
  const listing = byName.get("list_public_template_sources")!
  assert.equal(listing.stage, "local")
  assert.equal(listing.requirements.authentication, "none")
  assert.deepEqual(listing.requirements.configuration.policyPaths, inspection.requirements.configuration.policyPaths)
  const comparison = byName.get("compare_guild_template_structures")!
  assert.equal(comparison.stage, "local")
  assert.equal(comparison.requirements.authentication, "none")
  assert.deepEqual(comparison.requirements.configuration.policyPaths, [])
})


test("template projection readiness grants no source, write, credential or setup-recipe authority",()=>{
  const entry=createMcpToolAccessManifest().entries.find(row=>row.name==="compile_guild_template_projection")!
  assert.equal(entry.stage,"local");assert.equal(entry.requirements.authentication,"none");assert.equal(entry.requirements.targetScope,"local")
  assert.deepEqual(entry.requirements.discord.permissions,[])
  assert.deepEqual(entry.requirements.configuration.policyPaths,[])
  assert.deepEqual(entry.requirements.configuration.recipeNames,[])
  assert.deepEqual(entry.requirements.configuration.presetNames,[])
})


test("layout preview readiness requires no source or write authority",()=>{
  const entry=createMcpToolAccessManifest().entries.find(row=>row.name==="preview_guild_layout")!
  assert.equal(entry.stage,"local");assert.equal(entry.requirements.authentication,"none");assert.equal(entry.requirements.targetScope,"local")
  assert.deepEqual(entry.requirements.discord.permissions,[])
  assert.deepEqual(entry.requirements.configuration.policyPaths,[])
  assert.deepEqual(entry.requirements.configuration.recipeNames,[])
  assert.deepEqual(entry.requirements.configuration.presetNames,[])
})
