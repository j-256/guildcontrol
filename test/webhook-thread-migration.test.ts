import assert from "node:assert/strict"
import test from "node:test"
import { checkDiscordCatalog } from "../src/catalog.js"
import { createMigrationPlan } from "../src/migration-planner.js"

test("audited webhook thread routing reauthors reviewed plaintext targets and preserves lifecycle gaps", async () => {
  const catalog = await checkDiscordCatalog()
  for (const [source, tool] of [["cappyeo@0.34.1", "webhooks_execute"], ["qungtai@0.2.0", "discord_execute_webhook"]] as const) {
    const plan = await createMigrationPlan(source, { checkCatalog: async () => catalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(tool))
    assert.ok(mapping)
    for (const name of ["get_webhook_thread_message", "plan_webhook_thread_publication", "execute_webhook_thread_publication", "verify_webhook_thread_publication"] as const) assert.ok(mapping.targetTools.includes(name), `${source}/${name}`)
    assert.match(mapping.instruction, /webhookThreadAudit.*webhookThreadPublications/u)
    assert.match(mapping.instruction, /explicit.*reopening/u)
    assert.match(mapping.instruction, /thread-message edit.*delet.*unfinished/u)
    assert.match(mapping.instruction, /first message/u)
    assert.match(mapping.instruction, /rich.*unfinished/u)
  }
})
