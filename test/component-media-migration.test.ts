import assert from "node:assert/strict"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

test("audited media-builder and guild-message migrations name the explicit reviewed media lifecycle and its residuals", () => {
  for (const [sourceId, tool] of [["cappyeo@0.34.1", "components_v2_build_section"], ["cappyeo@0.34.1", "components_v2_build_media_gallery"], ["orygn@2.0.0", "send_message"], ["orygn@2.0.0", "edit_message"]] as const) {
    const source = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === sourceId)!
    const mapping = source.groups.find(row => row.sourceNames?.includes(tool))!
    assert.ok(mapping)
    assert.equal(mapping.disposition, "review-required")
    for (const target of ["preview_component_layout", "plan_component_message", "execute_component_message", "verify_component_message"] as const) assert.ok(mapping.targetTools.includes(target))
    assert.match(mapping.instruction, /layoutFormat:media/u)
    assert.match(mapping.instruction, /componentMediaOrigins/u)
    assert.match(mapping.instruction, /acknowledgeRemovedAttachmentIds/u)
    assert.match(mapping.instruction, /empty alt.*API-evidence-needed/u)
    assert.match(mapping.instruction, /emoji.*unfinished/u)
    assert.match(mapping.instruction, /provider.*unverified/u)
  }
})
