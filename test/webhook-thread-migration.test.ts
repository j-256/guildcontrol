import assert from "node:assert/strict"
import test from "node:test"
import { checkDiscordCatalog } from "../src/catalog.js"
import { createMigrationPlan } from "../src/migration-planner.js"

test("audited webhook thread routing and bounded message changes retain explicit source gaps", async () => {
  const catalog = await checkDiscordCatalog()
  for (const [source, tool] of [["cappyeo@0.34.1", "webhooks_execute"], ["qungtai@0.2.0", "discord_execute_webhook"]] as const) {
    const plan = await createMigrationPlan(source, { checkCatalog: async () => catalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(tool))
    assert.ok(mapping)
    for (const name of ["get_webhook_thread_message", "plan_webhook_thread_publication", "execute_webhook_thread_publication", "verify_webhook_thread_publication", "plan_webhook_thread_message_change", "execute_webhook_thread_message_change", "verify_webhook_thread_message_change"] as const) assert.ok(mapping.targetTools.includes(name), `${source}/${name}`)
    assert.match(mapping.instruction, /webhookThreadAudit.*webhookThreadPublications/u)
    assert.match(mapping.instruction, /explicit.*reopening/u)
    assert.match(mapping.instruction, /webhookThreadEdits.*webhookThreadDeletions/u)
    assert.match(mapping.instruction, /deleteChannelIds/u)
    assert.match(mapping.instruction, /forum.*media.*deletion.*unfinished/iu)
    assert.match(mapping.instruction, /suppressed.*hidden/u)
    assert.match(mapping.instruction, /first message/u)
    assert.match(mapping.instruction, /rich.*unfinished/u)
  }
})
