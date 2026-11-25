import assert from "node:assert/strict"
import test from "node:test"
import { checkDiscordCatalog } from "../src/catalog.js"
import { createMigrationPlan } from "../src/migration-planner.js"

test("guild feature migration reauthors audited disablement and raw arrays with explicit qualifications", async () => {
  const catalog = await checkDiscordCatalog()
  for (const [source, tool] of [["cappyeo@0.34.1", "guild_modify"], ["orygn@2.0.0", "update_server"], ["pr5ias@1.1.1", "edit_server"], ["qungtai@0.2.0", "discord_update_guild"]] as const) {
    const plan = await createMigrationPlan(source, { checkCatalog: async () => catalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(tool))
    assert.ok(mapping, `${source}/${tool}`)
    for (const name of ["get_guild_feature_configuration", "plan_guild_feature_change", "execute_guild_feature_change", "verify_guild_feature_change"] as const) assert.ok(mapping.targetTools.includes(name), `${source}/${name}`)
    assert.match(mapping.instruction, /Community disablement/u)
    assert.match(mapping.instruction, /guildFeatureAudit.*guildFeatureAuditGuildIds/u)
    assert.match(mapping.instruction, /guildFeatureChanges.*guildFeatureGuildIds/u)
    assert.match(mapping.instruction, /raw feature arrays.*not copied/u)
    assert.match(mapping.instruction, /collateral.*unverified/u)
    assert.doesNotMatch(mapping.instruction, /Community disable (?:are not imported|and.*not reproduced)/u)
  }
})
