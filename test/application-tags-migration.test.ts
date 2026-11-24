import assert from "node:assert/strict"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

test("audited application settings migration selects only reviewed tag membership", () => {
  const source = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === "cappyeo@0.34.1")!
  const mappings = source.groups.filter(row => row.sourceNames?.includes("application_modify_current"))
  assert.equal(mappings.length, 1)
  const mapping = mappings[0]!
  assert.equal(mapping.disposition, "review-required")
  assert.ok(mapping.targetTools.includes("get_current_application_tags"))
  assert.ok(mapping.targetTools.includes("plan_application_tag_change"))
  assert.ok(mapping.targetTools.includes("execute_application_tag_change"))
  assert.match(mapping.instruction, /tags-only/u)
  assert.match(mapping.instruction, /omitted.*unavailable/u)
  assert.match(mapping.instruction, /description.*installation.*URLs.*flags.*remain unsupported/u)
  assert.match(mapping.instruction, /membership.*order/u)
  assert.match(mapping.instruction, /content-free/u)
  const reads = source.groups.filter(row => row.sourceNames?.includes("application_get_current"))
  assert.equal(reads.length, 1)
  assert.ok(reads[0]!.targetTools.includes("get_current_application_tags"))
})
