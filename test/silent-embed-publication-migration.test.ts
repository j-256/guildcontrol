import assert from "node:assert/strict"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

test("silent embed migration retains a reviewed static-only source qualification", () => {
  for (const [sourceId, tool] of [["qungtai@0.2.0", "discord_send_message"], ["pr5ias@1.1.1", "send_message"]] as const) {
    const source = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === sourceId)!
    const group = source.groups.find(row => row.sourceNames?.includes(tool))!
    assert.match(group.instruction, /supported static-embed publication subcase/u)
    assert.match(group.instruction, /delivery:silent with action:create/u)
    assert.match(group.instruction, /flags4096\/TTSfalse response plus independent readback/u)
    assert.match(group.instruction, /does not import plaintext silent sends, stickers, TTS, suppression controls, edits or mixed source combinations/u)
    assert.match(group.instruction, /reauthored rather than translated/u)
    for (const name of ["plan_embed_message", "execute_embed_message", "verify_embed_message"] as const) assert.ok(group.targetTools.includes(name))
  }
  const source = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === "cappyeo@0.34.1")!
  const group = source.groups.find(row => row.sourceNames?.includes("messages_send"))
  assert.ok(group)
  assert.doesNotMatch(group.instruction, /delivery:silent with action:create/u)
})
