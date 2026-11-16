import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"

import { MCP_ALWAYS_AVAILABLE_TOOL_NAMES } from "../src/constants.js"
import { MCP_PROMPT_NAMES } from "../src/mcp-guidance-catalog.js"
import {
  MCP_TOOL_CATALOG,
  mcpToolAccessEntry,
} from "../src/mcp-tool-catalog.js"
import type { McpToolName } from "../src/observability-catalog.js"

interface SkillRoute {
  name: string
  entrypoint: string
  tools: string[]
  prompts: string[]
  handoffs: {
    plan: string
    execute: string
    approval: string
    authorizationEvidence: string
    automaticExecution: boolean
  }[]
}

const root = new URL("../", import.meta.url)
const readAsset = (path: string) => readFile(new URL(path, root), "utf8")
const knownTools = new Set<string>([
  ...Object.keys(MCP_TOOL_CATALOG),
  ...MCP_ALWAYS_AVAILABLE_TOOL_NAMES,
])
const knownPrompts = new Set<string>(Object.values(MCP_PROMPT_NAMES))

async function readManifest(): Promise<{ schemaVersion: number; version: string; skills: SkillRoute[] }> {
  return JSON.parse(await readAsset("skills/manifest.json"))
}

test("shipped skill references resolve to canonical read and plan contracts", async () => {
  const manifest = await readManifest()
  assert.equal(manifest.schemaVersion, 1)
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  assert.ok(manifest.skills.length > 0)
  for (const route of manifest.skills) {
    assert.match(route.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    assert.equal(route.entrypoint, `skills/${route.name}/SKILL.md`)
    const text = await readAsset(route.entrypoint)
    assert.ok(text.startsWith(`---\nname: ${route.name}\n`))
    assert.match(text, /\ndescription: Use when /)
    assert.ok(text.includes(`version: "${manifest.version}"`))
    for (const name of route.tools) {
      assert.ok(knownTools.has(name), `${route.name}: unknown tool ${name}`)
      assert.ok(text.includes(`\`${name}\``), `${route.name}: undocumented tool ${name}`)
      const contract = mcpToolAccessEntry(name as McpToolName)
      assert.ok(["local", "live-read", "review-plan"].includes(contract.stage), `${name} grants write authority in a review skill`)
      assert.notEqual(contract.discordRequest, "write")
    }
    for (const name of route.prompts) {
      assert.ok(knownPrompts.has(name), `${route.name}: unknown prompt ${name}`)
      assert.ok(text.includes(`\`${name}\``), `${route.name}: undocumented prompt ${name}`)
    }
    for (const match of text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) {
      const name = match[1]!
      assert.ok(
        route.tools.includes(name)
          || route.prompts.includes(name)
          || route.handoffs.some((handoff) => handoff.execute === name),
        `${route.name}: unclassified canonical reference ${name}`,
      )
    }
  }
})

test("optional skill handoffs retain canonical signed review and destructive authority boundaries", async () => {
  const manifest = await readManifest()
  const moderation = manifest.skills.find((route) => route.name === "guildcontrol-moderation-review")
  assert.ok(moderation)
  assert.deepEqual(moderation.handoffs.map((handoff) => handoff.plan).sort(), ["plan_member_moderation", "plan_message_deletion"])
  for (const route of manifest.skills) {
    for (const handoff of route.handoffs) {
      assert.equal(handoff.automaticExecution, false)
      assert.ok(route.tools.includes(handoff.plan))
      assert.ok(knownTools.has(handoff.execute))
      const plan = mcpToolAccessEntry(handoff.plan as McpToolName)
      const execute = mcpToolAccessEntry(handoff.execute as McpToolName)
      assert.equal(plan.stage, "review-plan")
      assert.ok(plan.companions.execute.some((name) => name === handoff.execute))
      assert.equal(execute.riskClass, "destructive-write")
      assert.equal(execute.stage, "review-execute")
      assert.equal(handoff.approval, "host-write-and-signed-interactive")
      assert.equal(handoff.approval, execute.approval)
      assert.equal(handoff.authorizationEvidence, "fresh-plan-recheck")
      assert.equal(handoff.authorizationEvidence, execute.authorizationEvidence)
      assert.equal(execute.guidance.reviewRequirement, "signed-interactive-review")
      const text = await readAsset(route.entrypoint)
      assert.ok(text.includes(`\`${handoff.execute}\``))
      assert.match(text, /host write approval/i)
      assert.match(text, /signed interactive confirmation/i)
      assert.match(text, /Stop after (?:the )?review/)
    }
  }
})
