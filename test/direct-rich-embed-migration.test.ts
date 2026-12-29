import assert from "node:assert/strict"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

test("audited DM embed migration preserves reviewed linked/media coverage and remaining source differences", () => {
  const source = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === "pasympa@2.4.0")!
  assert.ok(source)
  for (const name of ["discord_send_dm_embed", "discord_edit_dm_embed"]) {
    const mappings = source.groups.filter(row => row.sourceNames?.includes(name))
    assert.equal(mappings.length, 1)
    const mapping = mappings[0]!
    assert.equal(mapping.disposition, "review-required")
    assert.ok(mapping.targetTools.includes("plan_direct_message_change"))
    assert.ok(mapping.targetTools.includes("verify_direct_message_change"))
    for (const field of ["titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl"]) assert.ok(mapping.instruction.includes(field))
    assert.match(mapping.instruction, /provider-fetch disclosure/u)
    assert.match(mapping.instruction, /never fetches URLs/u)
    assert.match(mapping.instruction, /New embed replies, full embed removal and file composition remain unsupported/u)
    assert.match(mapping.instruction, /timestamp:true, choose message.kind timed-embed with timestampMode execution-now/u)
    assert.match(mapping.instruction, /Timestamp false or omission retains the existing no-timestamp route/u)
  }
})

test("audited plaintext DM editor maps caption-only replacement separately from full embed editors", () => {
  const source = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === "pasympa@2.4.0")!
  const mappings = source.groups.filter(row => row.sourceNames?.includes("discord_edit_dm"))
  assert.equal(mappings.length, 1)
  const mapping = mappings[0]!
  assert.equal(mapping.disposition, "review-required")
  assert.match(mapping.instruction, /embed-caption/u)
  assert.match(mapping.instruction, /empty string/u)
  assert.match(mapping.instruction, /preserv.*embed.*reply/u)
  assert.ok(mapping.targetTools.includes("plan_direct_message_change"))
  assert.ok(mapping.targetTools.includes("verify_direct_message_change"))
  const captionSources = MIGRATION_SOURCE_DEFINITIONS.filter(source =>
    source.groups.some(group => group.instruction.includes("embed-caption")),
  )
  assert.deepEqual(captionSources.map(source => source.id).sort(),
    ["pasympa@2.4.0", "pasympa@2.6.2", "pasympa@2.7.0", "pasympa@2.7.1", "pasympa@2.8.0"])
  for (const source of captionSources) {
    assert.equal(source.groups.find(group => group.sourceNames?.includes("discord_edit_dm"))?.instruction,
      mapping.instruction)
  }
})
