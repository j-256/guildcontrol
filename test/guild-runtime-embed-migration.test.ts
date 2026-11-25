import assert from "node:assert/strict"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

test("guild runtime embed migration qualifies audited guild send edit and multiple timestamp intents", () => {
  const cases = [
    ["pasympa@2.4.0", "discord_send_embed"],
    ["pasympa@2.4.0", "discord_edit_embed"],
    ["pasympa@2.4.0", "discord_send_multiple_embeds"],
    ["pr5ias@1.1.1", "send_message"],
    ["pr5ias@1.1.1", "edit_message"],
  ] as const
  for (const [sourceId, tool] of cases) {
    const source = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === sourceId)!
    const mapping = source.groups.find(row => row.sourceNames?.includes(tool))!
    for (const target of ["plan_embed_message", "execute_embed_message", "verify_embed_message"] as const) assert.ok(mapping.targetTools.includes(target))
    assert.match(mapping.instruction, /embedFormat:timed-rich/u)
    assert.match(mapping.instruction, /timestampMode:execution-now/u)
    assert.match(mapping.instruction, /one local.*preparation/u)
    assert.match(mapping.instruction, /literal.*omitted/u)
    assert.match(mapping.instruction, /no.*dispatch.*guarantee/u)
    assert.match(mapping.instruction, /no.*resampling/u)
    assert.doesNotMatch(mapping.instruction, /runtime timestamps.*remain unsupported/u)
  }
})
