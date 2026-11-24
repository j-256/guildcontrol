import assert from "node:assert/strict"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

test("combined security migration maps the exact audited source tool once with explicit coverage limits", () => {
  const source = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === "orygn@2.0.0")!
  const mappings = source.groups.filter(row => row.sourceNames?.includes("audit_server_security"))
  assert.equal(mappings.length, 1)
  const mapping = mappings[0]!
  assert.equal(mapping.disposition, "review-required")
  assert.deepEqual(mapping.targetTools, ["audit_guild_security"])
  assert.match(mapping.instruction, /guildSecurityAudit.*guildSecurityGuildIds/u)
  assert.match(mapping.instruction, /missing evidence remains unknown/u)
  assert.match(mapping.instruction, /not proofs of safety, exploitability or acceptance/u)
  assert.deepEqual(mapping.recipes, [])
})
