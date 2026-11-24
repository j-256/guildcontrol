import assert from "node:assert/strict"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

test("layout preview migration separates source visual review from structural export",()=>{
  const source=MIGRATION_SOURCE_DEFINITIONS.find(row=>row.id==="pr5ias@1.1.1")!
  const preview=source.groups.find(row=>row.sourceNames?.includes("preview_blueprint"))!
  const exported=source.groups.find(row=>row.sourceNames?.includes("export_server_structure"))!
  assert.ok(preview.targetTools.includes("preview_guild_layout"))
  assert.ok(preview.targetTools.includes("preview_guild_blueprint"))
  assert.match(preview.instruction,/everyoneRoleRef/u);assert.match(preview.instruction,/everyonePermissions/u)
  assert.match(preview.instruction,/unknown/u);assert.match(preview.instruction,/hypothetical/u)
  assert.equal(exported.targetTools.includes("preview_guild_layout"),false)
  assert.ok(exported.targetTools.includes("capture_guild_blueprint"))
})
