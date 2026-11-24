import assert from "node:assert/strict"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

const TARGETS=["list_public_template_sources","inspect_public_guild_template","compare_guild_template_structures"] as const
test("public template migration maps evidenced read/compare subsets without claiming import or visual parity",()=>{
  for(const [sourceId,name] of [["orygn@2.0.0","import_server_template"],["orygn@2.0.0","diff_blueprint"],["pr5ias@1.1.1","import_discord_template"],["qungtai@0.2.0","discord_get_guild_template"]] as const){
    const source=MIGRATION_SOURCE_DEFINITIONS.find(row=>row.id===sourceId)!
    const groups=source.groups.filter(row=>row.sourceNames?.includes(name))
    assert.equal(groups.length,1)
    const group=groups[0]!
    assert.equal(group.disposition,"review-required")
    for(const target of TARGETS)assert.ok(group.targetTools.includes(target),`${sourceId}:${name}:${target}`)
    assert.match(group.instruction,/publicTemplateAudit/u)
    assert.match(group.instruction,/publicTemplateCodeFiles/u)
    assert.match(group.instruction,/not.*import|import.*not/u)
    assert.match(group.instruction,/caller-retained/u)
    assert.match(group.instruction,/unknown.*bare codes/u)
  }
})
