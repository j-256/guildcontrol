import assert from "node:assert/strict"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

test("template projection migration maps only exact audited importer outcomes and keeps unsupported fidelity explicit",()=>{
  for(const [sourceId,tool] of [["orygn@2.0.0","import_server_template"],["pr5ias@1.1.1","import_discord_template"]] as const){
    const source=MIGRATION_SOURCE_DEFINITIONS.find(row=>row.id===sourceId)!,group=source.groups.find(row=>row.sourceNames?.includes(tool))!
    assert.ok(group.targetTools.includes("compile_guild_template_projection"))
    for(const name of ["list_public_template_sources","inspect_public_guild_template","plan_guild_scaffold","plan_guild_blueprint"] as const)assert.ok(group.targetTools.includes(name))
    assert.match(group.instruction,/acknowledgeNewAccessModel/u);assert.match(group.instruction,/acknowledgeTargetDefaults/u)
    assert.match(group.instruction,/scaffold.*blueprint/u);assert.match(group.instruction,/private.*unsupported/u)
    assert.match(group.instruction,/fresh.*review/u);assert.match(group.instruction,/unknown bare codes/u)
  }
  for(const [sourceId,tool] of [["orygn@2.0.0","diff_blueprint"],["qungtai@0.2.0","discord_get_guild_template"],["pr5ias@1.1.1","preview_blueprint"]] as const){
    const group=MIGRATION_SOURCE_DEFINITIONS.find(row=>row.id===sourceId)!.groups.find(row=>row.sourceNames?.includes(tool))!
    assert.equal(group.targetTools.includes("compile_guild_template_projection"),false)
  }
})
