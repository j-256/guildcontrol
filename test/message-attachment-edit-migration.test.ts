import assert from "node:assert/strict"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

for (const [source, name] of [["pr5ias@1.1.1", "edit_message"], ["qungtai@0.2.0", "discord_edit_message"]] as const) {
  test(`attachment edit migration for ${source} keeps reviewed subset and remaining gaps explicit`, () => {
    const definition = MIGRATION_SOURCE_DEFINITIONS.find(item => item.id === source)
    assert.ok(definition)
    const mapping = definition.groups.find(item => item.sourceNames?.includes(name))
    assert.ok(mapping)
    assert.equal(mapping.disposition, "review-required")
    assert.ok(mapping.targetTools.includes("plan_message_attachment_edit"))
    assert.ok(mapping.targetTools.includes("execute_message_attachment_edit"))
    assert.match(mapping.instruction, /complete desired attachment list/u)
    assert.match(mapping.instruction, /messageAttachmentEditing/u)
    assert.match(mapping.instruction, /messageAttachmentEditChannelIds/u)
    assert.match(mapping.instruction, /caption omission preserves/u)
    assert.match(mapping.instruction, /legacy plaintext.*outside durable coordination/u)
    assert.match(mapping.instruction, /presentation.kind preserve, replace, or clear/u)
    assert.match(mapping.instruction, /components, flags, polls.*remain unfinished/u)
    assert.match(mapping.instruction, /CDN byte integrity.*unverified/u)
  })
}
