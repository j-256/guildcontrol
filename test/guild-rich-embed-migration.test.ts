import assert from "node:assert/strict"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"
import { createDiscordToolDiscoveryCatalog, discoverDiscordTools, type TrackedMcpTool } from "../src/mcp-tool-catalog.js"
import type { RegisteredTool } from "@modelcontextprotocol/server"

function tracked(name: "plan_embed_message" | "execute_embed_message" | "verify_embed_message"): TrackedMcpTool {
  return { name, inputSchema: { type: "object" }, handle: { enabled: true, enable() {}, disable() {}, annotations: { readOnlyHint: name !== "execute_embed_message", destructiveHint: name === "execute_embed_message", idempotentHint: name !== "execute_embed_message", openWorldHint: true } } as unknown as RegisteredTool }
}

test("guild rich migration covers the audited HTTP fields while keeping source payloads and compound variants qualified", () => {
  for (const [sourceId, tool] of [["pasympa@2.4.0", "discord_send_embed"], ["pr5ias@1.1.1", "send_message"]] as const) {
    const source = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === sourceId)!
    assert.ok(source)
    const group = source.groups.find(row => row.sourceNames?.includes(tool))!
    assert.ok(group)
    assert.match(group.instruction, /embedFormat:rich/u)
    assert.match(group.instruction, /scopes\.embedMessageOrigins/u)
    for (const field of ["titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl", "footerIconUrl"]) assert.ok(group.instruction.includes(field))
    assert.match(group.instruction, /omitted caption preserves.*empty string clears/u)
    assert.match(group.instruction, /delivery:silent.*CREATE/u)
    assert.match(group.instruction, /embed-message tools accept no attachment references or multipart payloads/u)
    assert.match(group.instruction, /with authored embeds and local files, use the separately reviewed files collection/u)
    assert.match(group.instruction, /reauthored.*not translated/u)
    for (const name of ["plan_embed_message", "execute_embed_message", "verify_embed_message"] as const) assert.ok(group.targetTools.includes(name))
  }
})

test("guild rich media discovery resolves the existing reviewed companions", () => {
  const catalog = createDiscordToolDiscoveryCatalog([tracked("plan_embed_message"), tracked("execute_embed_message"), tracked("verify_embed_message")], "progressive")
  for (const query of ["thumbnail", "footer icon", "embed media"]) {
    const result = discoverDiscordTools({ query, detail: "compact", limit: 5 }, catalog)
    assert.ok(result.matches.some(row => row.name === "plan_embed_message"), query)
  }
})
