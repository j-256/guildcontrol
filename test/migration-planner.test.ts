import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"

import { checkDiscordCatalog } from "../src/catalog.js"
import {
  MIGRATION_SOURCE_DEFINITIONS,
  MIGRATION_SOURCE_IDS,
} from "../src/migration-manifests.js"
import {
  MIGRATION_CATALOG_FORMAT,
  MIGRATION_DIGEST_PATTERN,
  MIGRATION_PLAN_FORMAT,
  createMigrationCatalog,
  createMigrationPlan,
  normalizeMigrationSourceId,
  verifyMigrationPlan,
} from "../src/migration-planner.js"

const AMBIENT_SECRET = "migration-planner-ambient-secret"
const PUBLISHED_SOURCE_IDS = [
  "cappyeo@0.25.0",
  "cappyeo@0.26.0",
  "cappyeo@0.27.1",
  "cappyeo@0.31.1",
  "cappyeo@0.32.0",
  "cappyeo@0.32.1",
  "hypark@0.1.1",
  "jaimen-bell@0.1.1",
  "oratorian@1.1.4",
  "pasympa@2.1.1",
  "pasympa@2.2.0",
  "targeted-reader@1.0.0",
  "willuhm@1.1.1",
]
const AUDITED_SOURCE_IDS = [
  "cappyeo@0.34.1",
  "oratorian@1.2.0",
  "orygn@2.0.0",
  "orygn@2.2.2",
  "orygn@2.3.0",
  "orygn@2.3.1",
  "orygn@2.5.0",
  "pasympa@2.4.0",
  "pasympa@2.6.2",
  "pasympa@2.7.0",
  "pasympa@2.7.1",
  "pasympa@2.8.0",
  "pr5ias@1.1.1",
  "qungtai@0.2.0",
  "thestreamcode@0.2.0",
]

test("migration catalog is deterministic, immutable, and accounts for every audited source tool", () => {
  const first = createMigrationCatalog()
  const second = createMigrationCatalog()

  assert.deepEqual(second, first)
  assert.equal(first.format, MIGRATION_CATALOG_FORMAT)
  assert.match(first.catalogDigest, MIGRATION_DIGEST_PATTERN)
  assert.deepEqual(first.sources.map(({ id }) => id), [...MIGRATION_SOURCE_IDS])
  assert.equal(new Set(first.sources.map(({ manifestDigest }) => manifestDigest)).size, first.sources.length)
  for (const id of PUBLISHED_SOURCE_IDS) assert.ok(first.sources.some((source) => source.id === id), id)
  assert.equal(Object.isFrozen(first), true)

  for (const [index, source] of first.sources.entries()) {
    const definition = MIGRATION_SOURCE_DEFINITIONS[index]
    assert.ok(definition)
    assert.equal(source.sourceInventoryDigest, definition.auditedInventoryDigest)
    assert.equal(source.sourceToolCount, definition.sourceTools.length)
    assert.equal(
      Object.values(source.dispositionToolCounts).reduce((sum, count) => sum + count, 0),
      source.sourceToolCount,
    )
    assert.equal(source.mappingCount, definition.groups.length)
    assert.match(source.registryUrl, /^https:\/\/registry\.modelcontextprotocol\.io\//)
    assert.match(source.evidenceUrl, /^https:\/\/github\.com\/[^/]+\/[^/]+\/tree\/[0-9a-f]{40}$/)
    assert.equal(source.id, `${source.id.split("@")[0]}@${source.version}`)
  }

  assert.deepEqual(first.execution, {
    activityRecordsCreated: false,
    configurationRead: false,
    credentialsRead: false,
    discordContacted: false,
    hostConfigurationRead: false,
    networkContacted: false,
    policyChanged: false,
    processStarted: false,
    sourceInspected: false,
    sourceOrHostChanged: false,
  })
})

test("audited comparable releases are selectable with complete source-bound migration accounting", async () => {
  const targetCatalog = await checkDiscordCatalog()
  for (const id of AUDITED_SOURCE_IDS) {
    const plan = await createMigrationPlan(id, { checkCatalog: async () => targetCatalog })
    assert.equal(plan.source.id, id)
    assert.equal(plan.source.auditFidelity, "tagged-source")
    assert.ok(plan.source.sourceToolCount > 0)
    assert.equal(plan.mappings.flatMap((mapping) => mapping.sourceTools).length, plan.source.sourceToolCount)
    assert.equal(verifyMigrationPlan(plan), true)
  }
})

test("PaSympa 2.8.0 keeps the tool inventory and separates local uploads and cached counts from earlier guidance", async () => {
  const catalog = await checkDiscordCatalog()
  const options = { checkCatalog: async () => catalog }
  const prior = await createMigrationPlan("pasympa@2.7.1", options)
  const current = await createMigrationPlan("pasympa@2.8.0", options)
  assert.equal(current.source.sourceInventoryDigest, prior.source.sourceInventoryDigest)
  assert.notEqual(current.source.manifestDigest, prior.source.manifestDigest)
  for (const [tool, route] of [
    ["discord_send_message", "plan_attachment_message"],
    ["discord_reply_message", "plan_attachment_message"],
    ["discord_send_embed", "plan_attachment_message"],
    ["discord_send_multiple_embeds", "plan_attachment_message"],
    ["discord_create_forum_post", "plan_forum_post"],
    ["discord_reply_to_forum", "plan_attachment_message"],
    ["discord_send_webhook_message", "plan_webhook_composition"],
  ] as const) {
    const mapping = current.mappings.find(group => group.sourceTools.includes(tool))
    assert.ok(mapping, tool)
    assert.ok(mapping.targetTools.includes(route), tool)
    assert.equal(mapping.disposition, "review-required")
    assert.match(mapping.instruction, /DISCORD_UPLOAD_DIRS/u)
    assert.doesNotMatch(mapping.instruction, /legacy single-file/u)
  }
  const inspection = current.mappings.find(group => group.sourceTools.includes("discord_list_roles"))
  assert.match(inspection?.instruction ?? "", /member_counts.*cached.*stale.*unavailable/u)
  const forum = current.mappings.find(group => group.sourceTools.includes("discord_reply_to_forum"))
  assert.match(forum?.instruction ?? "", /without a reply reference.*omit replyToMessageId/u)
  for (const tool of ["discord_set_role_permission", "discord_set_member_permission"] as const) {
    const permission = current.mappings.find(group => group.sourceTools.includes(tool))
    assert.match(permission?.instruction ?? "", /nonempty change.*disjoint/u)
  }
  assert.ok(prior.mappings.every(group => !group.instruction.includes("DISCORD_UPLOAD_DIRS")))
})

test("OrygnsCode 2.5.0 accounts for backup tools without treating a blueprint as a restorable backup", async () => {
  const catalog = await checkDiscordCatalog()
  const options = { checkCatalog: async () => catalog }
  const prior = await createMigrationPlan("orygn@2.3.1", options)
  const current = await createMigrationPlan("orygn@2.5.0", options)
  const backups = [
    "backup_server", "compare_backup", "delete_backup", "list_backups", "restore_backup", "set_backup_schedule",
  ]
  const priorNames = prior.mappings.flatMap(group => group.sourceTools)
  assert.deepEqual(current.mappings.flatMap(group => group.sourceTools).sort(), [...priorNames, ...backups].sort())
  const mapping = current.mappings.find(group => group.sourceTools.includes("restore_backup"))
  assert.deepEqual(mapping?.sourceTools, backups)
  assert.equal(mapping.disposition, "intentionally-excluded")
  assert.deepEqual(mapping.targetTools, [])
  assert.deepEqual(mapping.recipes, [])
  assert.match(mapping.instruction, /continue_id/u)
  for (const [tool, marker] of [
    ["run_setup_check", "role order"],
    ["archive_channel", "confirm_token"],
    ["reorder_channels", "confirm_token"],
    ["plan_server_build", "read-only"],
  ] as const) {
    const instruction = current.mappings.find(group => group.sourceTools.includes(tool))?.instruction
    assert.ok(instruction?.includes(marker), tool)
  }
})

test("PaSympa 2.7.1 preserves the audited 2.7.0 tool mappings under a new release identity", async () => {
  const targetCatalog = await checkDiscordCatalog()
  const options = { checkCatalog: async () => targetCatalog }
  const previous = await createMigrationPlan("pasympa@2.7.0", options)
  const updated = await createMigrationPlan("pasympa@2.7.1", options)

  assert.equal(updated.source.sourceInventoryDigest, previous.source.sourceInventoryDigest)
  assert.notEqual(updated.source.manifestDigest, previous.source.manifestDigest)
  assert.deepEqual(updated.mappings, previous.mappings)
})

test("OrygnsCode 2.3.1 preserves inventory and scopes recovery and onboarding guidance to that release", async () => {
  const targetCatalog = await checkDiscordCatalog()
  const options = { checkCatalog: async () => targetCatalog }
  const prior = await createMigrationPlan("orygn@2.3.0", options)
  const current = await createMigrationPlan("orygn@2.3.1", options)
  assert.equal(current.source.sourceInventoryDigest, prior.source.sourceInventoryDigest)
  for (const [tool, marker] of [
    ["reorder_channels", "partial batch"],
    ["update_onboarding", "inOnboarding"],
    ["execute_build_plan", "consumed plan"],
  ] as const) {
    const instruction = (plan: typeof prior) => plan.mappings.find(group => group.sourceTools.includes(tool))?.instruction
    assert.ok(instruction(current)?.includes(marker))
    assert.ok(!instruction(prior)?.includes(marker))
  }
})

test("OrygnsCode 2.3.0 separates channel archive from screening and keeps earlier mappings", async () => {
  const targetCatalog = await checkDiscordCatalog()
  const options = { checkCatalog: async () => targetCatalog }
  const previous = await createMigrationPlan("orygn@2.2.2", options)
  const updated = await createMigrationPlan("orygn@2.3.0", options)
  const previousNames = new Set(previous.mappings.flatMap(({ sourceTools }) => sourceTools))
  const addedNames = updated.mappings.flatMap(({ sourceTools }) => sourceTools)
    .filter(name => !previousNames.has(name)).sort()
  assert.deepEqual(addedNames, ["archive_channel", "get_rules_screening", "update_rules_screening"])
  assert.equal(updated.source.sourceToolCount, previous.source.sourceToolCount + addedNames.length)

  const archive = updated.mappings.find(({ sourceTools }) => sourceTools.includes("archive_channel"))
  assert.equal(archive?.disposition, "review-required")
  assert.deepEqual(archive?.targetTools, ["execute_channel_move_sync", "get_channel", "plan_channel_move_sync"])
  assert.match(archive?.instruction ?? "", /existing.*category.*undo/u)

  const screening = updated.mappings.find(({ sourceTools }) => sourceTools.includes("get_rules_screening"))
  assert.equal(screening?.disposition, "intentionally-excluded")
  assert.deepEqual(screening?.sourceTools, ["get_rules_screening", "update_rules_screening"])
  assert.deepEqual(screening?.targetTools, [])

  const systemMessages = updated.mappings.find(({ sourceTools }) => sourceTools.includes("update_server"))
  assert.match(systemMessages?.instruction ?? "", /suppressedSystemNotifications/u)
})

test("Cappyeo 0.34.1 existing-guild planning and apply map to fresh placement and access review", async () => {
  const plan = await createMigrationPlan("cappyeo@0.34.1")
  const group = plan.mappings.find(mapping => mapping.sourceTools.includes("guild_change_plan"))
  assert.ok(group)
  assert.equal(group.disposition, "review-required")
  assert.deepEqual(group.sourceTools, ["guild_change_apply", "guild_change_plan"])
  assert.deepEqual(group.targetTools, ["execute_guild_change_set", "plan_guild_change_set"])
})

test("migration preserves unsupported executor, authority, and Discord resource boundaries", async () => {
  const targetCatalog = await checkDiscordCatalog()
  const unsupported = new Map([
    ["cappyeo@0.34.1", ["events_dm_reply", "events_message_context", "workflow_start", "mcp_pipeline", "guild_change_restore", "commands_bulk_overwrite_global", "commands_bulk_overwrite_guild", "commands_edit_command_permissions"]],
    ["pasympa@2.4.0", ["discord_get_membership_screening", "discord_update_membership_screening"]],
    ["pasympa@2.6.2", ["discord_get_membership_screening", "discord_update_membership_screening"]],
    ["pasympa@2.2.0", ["discord_get_membership_screening", "discord_update_membership_screening"]],
    ["oratorian@1.2.0", ["discord_delete_forum_post", "discord_edit_invite_target_users", "discord_list_invite_target_users"]],
    ["orygn@2.0.0", ["execute_build_plan", "undo_change", "schedule_message"]],
    ["orygn@2.2.2", ["execute_build_plan", "undo_change", "schedule_message"]],
    ["qungtai@0.2.0", ["discord_create_guild_scheduled_event_exception", "discord_review_guild_join_request"]],
    ["pr5ias@1.1.1", ["discord_api"]],
    ["thestreamcode@0.2.0", ["discord_backup_restore_apply"]],
  ])
  for (const [id, sourceNames] of unsupported) {
    const plan = await createMigrationPlan(id, { checkCatalog: async () => targetCatalog })
    for (const name of sourceNames) {
      const mapping = plan.mappings.find((mapping) => mapping.sourceTools.includes(name))
      assert.ok(mapping, `${id}: ${name}`)
      assert.equal(mapping.disposition, "intentionally-excluded", `${id}: ${name}`)
      assert.deepEqual(mapping.targetTools, [], `${id}: ${name}`)
      assert.deepEqual(mapping.recipes, [], `${id}: ${name}`)
    }
  }
  for (const [id, name] of [["cappyeo@0.34.1", "channels_delete"], ["qungtai@0.2.0", "discord_delete_channel"]]) {
    const plan = await createMigrationPlan(id as string, { checkCatalog: async () => targetCatalog })
    const mapping = plan.mappings.find((mapping) => mapping.sourceTools.includes(name as string))
    assert.ok(mapping)
    assert.match(mapping.instruction, /Direct retirement supports exact guild announcement/u)
    assert.match(mapping.instruction, /follower-impact acknowledgement/u)
    assert.match(mapping.instruction, /Archived threads and DMs have no target retirement route/u)
  }
})

test("migration routes active thread retirement through separately scoped reviewed deletion", async () => {
  const targetCatalog = await checkDiscordCatalog()
  for (const [source, names] of [
    ["orygn@2.0.0", ["delete_thread", "delete_forum_post"]],
    ["pasympa@2.4.0", ["discord_delete_forum_post"]],
  ] as const) {
    const plan = await createMigrationPlan(source, { checkCatalog: async () => targetCatalog })
    for (const name of names) {
      const mapping = plan.mappings.find((entry) => entry.sourceTools.includes(name))
      assert.ok(mapping)
      assert.equal(mapping.disposition, "review-required")
      assert.ok(mapping.targetTools.includes("plan_thread_change"))
      assert.ok(mapping.targetTools.includes("execute_thread_change"))
      assert.match(mapping.instruction, /threadRetirement/u)
      assert.match(mapping.instruction, /Archived.*unsupported/u)
      assert.match(mapping.trustChange, /non-retried/u)
    }
  }
})

test("migration sources cover the scored local competitor release table", async () => {
  const comparison = await readFile("maintainers/comparison-audit.md", "utf8")
  const section = comparison
    .split("## Audited releases and source limits\n")[1]
    ?.split("## Registry matches outside the scored local comparison\n")[0]
  assert.ok(section)
  const registryUrls = [...section.matchAll(/\]\((https:\/\/registry\.modelcontextprotocol\.io\/v0\.1\/servers\/[^)]+)\)/g)]
    .map((match) => match[1] as string)
    .sort()
  const catalogUrls = createMigrationCatalog().sources
    .map(({ registryUrl }) => registryUrl)
    .sort()

  for (const registryUrl of registryUrls) assert.ok(catalogUrls.includes(registryUrl), registryUrl)
})

test("published source releases retain exact version-specific tool inventories", async () => {
  const targetCatalog = await checkDiscordCatalog()
  const plans = new Map(await Promise.all(PUBLISHED_SOURCE_IDS.map(async (id) => [
    id,
    await createMigrationPlan(id, { checkCatalog: async () => targetCatalog }),
  ] as const)))
  const sourceTools = (id: string) => plans.get(id)?.mappings.flatMap(({ sourceTools }) => sourceTools) ?? []

  for (const id of PUBLISHED_SOURCE_IDS) assert.equal(plans.get(id)?.source.id, id)
  assert.deepEqual(sourceTools("cappyeo@0.25.0"), sourceTools("cappyeo@0.26.0"))
  assert.deepEqual(sourceTools("cappyeo@0.26.0"), sourceTools("cappyeo@0.27.1"))
  assert.equal(sourceTools("cappyeo@0.27.1").includes("workflow_start"), false)
  assert.equal(sourceTools("cappyeo@0.31.1").includes("workflow_start"), true)
  assert.equal(sourceTools("cappyeo@0.31.1").includes("members_bulk_add_role"), false)
  assert.equal(sourceTools("cappyeo@0.32.0").includes("members_bulk_add_role"), true)
  assert.deepEqual(sourceTools("cappyeo@0.32.1"), sourceTools("cappyeo@0.32.0"))
  assert.equal(sourceTools("pasympa@2.1.1").includes("discord_search_guild_messages"), false)
  assert.equal(sourceTools("pasympa@2.1.1").includes("discord_get_message_attachments"), false)
  assert.equal(sourceTools("pasympa@2.2.0").includes("discord_search_guild_messages"), true)
  assert.equal(sourceTools("pasympa@2.2.0").includes("discord_get_message_attachments"), true)
  assert.equal(plans.get("cappyeo@0.27.1")?.mappings.find(({ id }) => id === "orchestration")?.outcome, "Intent planning and connector-owned tool pipelines")
  assert.equal(plans.get("cappyeo@0.31.1")?.mappings.find(({ id }) => id === "members")?.instruction.includes("members_bulk_add_role"), false)
  assert.equal(plans.get("pasympa@2.1.1")?.mappings.find(({ id }) => id === "messages-and-reactions")?.outcome.includes("attachments"), false)
})

test("Cappyeo 0.32.0 bulk role grants map to reviewed target workflow", async () => {
  const targetCatalog = await checkDiscordCatalog()
  const plan = await createMigrationPlan("cappyeo@0.32.0", {
    checkCatalog: async () => targetCatalog,
  })
  const members = plan.mappings.find(({ id }) => id === "members")

  assert.equal(plan.source.id, "cappyeo@0.32.0")
  assert.ok(members)
  assert.ok(members.sourceTools.includes("members_bulk_add_role"))
  assert.ok(members.targetTools.includes("plan_bulk_member_role_change"))
  assert.ok(members.targetTools.includes("execute_bulk_member_role_change"))
})

test("PaSympa 2.6.2 migration maps standalone announcement threads to reviewed public creation", async () => {
  const plan = await createMigrationPlan("pasympa@2.6.2")
  const creation = plan.mappings.find(({ sourceTools }) => sourceTools.includes("discord_create_thread"))

  assert.ok(creation)
  assert.equal(creation.disposition, "review-required")
  assert.match(creation.instruction, /standalone public creation in text and announcement channels/u)
  assert.match(creation.instruction, /Standalone private creation uses text parents only/u)
})

test("PaSympa 2.7.0 migration maps reviewed embed-and-file sends and file-bearing forum openers", async () => {
  const plan = await createMigrationPlan("pasympa@2.7.0")
  const messages = plan.mappings.find(({ sourceTools }) => sourceTools.includes("discord_send_message"))

  assert.ok(messages)
  assert.equal(messages.disposition, "review-required")
  assert.ok(messages.targetTools.includes("plan_attachment_message"))
  assert.ok(messages.targetTools.includes("execute_attachment_message"))

  const embeds = plan.mappings.find(({ sourceTools }) => sourceTools.includes("discord_send_embed"))
  assert.equal(embeds, messages)
  assert.match(messages.instruction, /optional authored embeds/u)
  assert.match(messages.instruction, /legacy single-file shape/u)

  const forums = plan.mappings.find(({ sourceTools }) => sourceTools.includes("discord_create_forum_post"))
  assert.ok(forums)
  assert.ok(forums.targetTools.includes("plan_forum_post"))
  assert.ok(forums.targetTools.includes("execute_forum_post"))
  assert.match(forums.instruction, /Owned local-file starters/u)

  const bulkRoles = plan.mappings.find(({ sourceTools }) => sourceTools.includes("discord_bulk_add_role"))
  assert.ok(bulkRoles)
  assert.ok(bulkRoles.targetTools.includes("plan_bulk_member_role_change"))
  assert.match(bulkRoles.instruction, /2-100 exact members/u)
})

test("every migration plan binds complete source accounting to the negotiated target catalog", async () => {
  const targetCatalog = await checkDiscordCatalog()
  const targetNames = new Set(targetCatalog.toolNames)

  for (const sourceId of MIGRATION_SOURCE_IDS) {
    const first = await createMigrationPlan(sourceId, {
      checkCatalog: async () => targetCatalog,
    })
    const second = await createMigrationPlan(sourceId, {
      checkCatalog: async () => targetCatalog,
    })

    assert.deepEqual(second, first)
    assert.equal(first.format, MIGRATION_PLAN_FORMAT)
    assert.equal(first.source.id, sourceId)
    assert.equal(first.target.catalogContractDigest, targetCatalog.contractDigest)
    assert.equal(first.summary.sourceToolCount, first.source.sourceToolCount)
    assert.equal(first.mappings.flatMap(({ sourceTools }) => sourceTools).length, first.source.sourceToolCount)
    assert.equal(new Set(first.mappings.flatMap(({ sourceTools }) => sourceTools)).size, first.source.sourceToolCount)
    assert.equal(verifyMigrationPlan(first), true)
    assert.match(first.planDigest, MIGRATION_DIGEST_PATTERN)
    assert.deepEqual(first.mappings.map(({ id }) => id), [...first.mappings.map(({ id }) => id)].sort())
    assert.equal(first.steps[0]?.id, "inspect-target")
    assert.equal(first.steps.at(-1)?.id, "retire-source")
    assert.equal(first.argumentsTranslated, false)
    assert.equal(first.configurationImported, false)
    assert.equal(first.hostSettingsChanged, false)

    for (const mapping of first.mappings) {
      assert.deepEqual(mapping.sourceTools, [...mapping.sourceTools].sort())
      assert.deepEqual(mapping.targetTools, [...mapping.targetTools].sort())
      assert.deepEqual(mapping.recipes, [...mapping.recipes].sort())
      if (mapping.disposition === "intentionally-excluded") {
        assert.deepEqual(mapping.targetTools, [])
        assert.deepEqual(mapping.recipes, [])
      }
      for (const tool of mapping.targetTools) assert.equal(targetNames.has(tool), true, tool)
    }
  }
})

test("migration planning reads no ambient credential, source tree, configuration, or network", async () => {
  const targetCatalog = await checkDiscordCatalog()
  const previousSecret = process.env.DISCORD_BOT_TOKEN
  const originalFetch = globalThis.fetch
  let fetchCalls = 0
  try {
    process.env.DISCORD_BOT_TOKEN = AMBIENT_SECRET
    globalThis.fetch = (async () => {
      fetchCalls += 1
      throw new Error("Migration planning attempted network access")
    }) as typeof fetch

    const plan = await createMigrationPlan("cappyeo@0.32.0", {
      checkCatalog: async () => targetCatalog,
    })
    const text = JSON.stringify(plan)

    assert.equal(fetchCalls, 0)
    assert.doesNotMatch(text, new RegExp(AMBIENT_SECRET))
    assert.doesNotMatch(text, /\/tmp\/|\/Users\/|file:\/\//)
    assert.deepEqual(plan.execution, createMigrationCatalog().execution)
  } finally {
    globalThis.fetch = originalFetch
    if (previousSecret === undefined) delete process.env.DISCORD_BOT_TOKEN
    else process.env.DISCORD_BOT_TOKEN = previousSecret
  }
})

test("migration source selection is version-exact and rejects aliases, paths, and unknown releases", () => {
  assert.equal(normalizeMigrationSourceId(" CAPPYEO@0.32.0 "), "cappyeo@0.32.0")
  assert.throws(() => normalizeMigrationSourceId("cappyeo"), /must be one of/u)
  assert.throws(() => normalizeMigrationSourceId("cappyeo@latest"), /must be one of/u)
  assert.throws(() => normalizeMigrationSourceId("./source-checkout"), /must be one of/u)
  assert.throws(() => normalizeMigrationSourceId("pasympa@2.0.0"), /must be one of/u)
})

test("migration plan verification rejects any post-plan mutation", async () => {
  const targetCatalog = await checkDiscordCatalog()
  const plan = await createMigrationPlan("hypark@0.1.1", {
    checkCatalog: async () => targetCatalog,
  })

  assert.equal(verifyMigrationPlan({
    ...plan,
    configurationImported: true as never,
  }), false)
  assert.equal(verifyMigrationPlan({
    ...plan,
    planDigest: `sha256:${"0".repeat(64)}`,
  }), false)
})


test("migration offers exact bounded thread-member pages without importing richer source authority", async () => {
  const targetCatalog = await checkDiscordCatalog()
  for (const [source, name] of [["cappyeo@0.34.1", "threads_list_members"], ["orygn@2.0.0", "list_thread_members"], ["qungtai@0.2.0", "discord_list_thread_members"]]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: async () => targetCatalog })
    const mapping = plan.mappings.find((item) => item.sourceTools.includes(name!))
    assert.ok(mapping)
    assert.equal(mapping.disposition, "review-required")
    assert.deepEqual(mapping.targetTools, ["list_thread_members"])
    assert.match(mapping.instruction, /GUILD_MEMBERS/u)
    assert.match(mapping.instruction, /Raw profiles.*not imported/u)
    assert.match(mapping.trustChange, /no write authority/u)
  }
})

test("migration offers finite voice baselines without importing cached rosters or subscription control", async () => {
  const plan = await createMigrationPlan("orygn@2.0.0", { checkCatalog: checkDiscordCatalog })
  const directory = plan.mappings.find((mapping) => mapping.sourceTools.includes("list_voice_members"))
  assert.ok(directory)
  assert.equal(directory.disposition, "review-required")
  assert.deepEqual(directory.targetTools, ["list_voice_members"])
  assert.match(directory.instruction, /finite Gateway baseline/u)
  assert.match(directory.instruction, /no persistent roster/u)
  const candidates = plan.mappings.find(mapping => mapping.sourceTools.includes("find"))
  assert.deepEqual(candidates?.targetTools, ["find_guild_resources"])
  assert.equal(candidates?.disposition, "review-required")
  for (const name of ["subscribe_events", "unsubscribe_events", "list_event_subscriptions"]) {
    const excluded = plan.mappings.find((mapping) => mapping.sourceTools.includes(name))
    assert.equal(excluded?.disposition, "intentionally-excluded")
    assert.deepEqual(excluded?.targetTools, [])
  }
})

test("migration preserves exact subscription and selected entitlement history boundaries", async () => {
  for (const source of ["cappyeo@0.32.0", "cappyeo@0.34.1"]) {
    const plan = await createMigrationPlan(source, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(({ sourceTools }) => sourceTools.includes("subscriptions_get"))
    assert.ok(mapping)
    assert.ok(mapping.targetTools.includes("get_application_subscription"))
    assert.match(mapping.instruction, /includeEnded and includeDeleted/u)
    assert.match(mapping.instruction, /entitlement links.*payment geography.*not imported/u)
    assert.match(mapping.instruction, /fulfillment.*unknown/u)
  }
})

test("migration distinguishes reviewed media text starters from unfinished rich payloads", async () => {
  for (const [source, tool] of [
    ["cappyeo@0.34.1", "channels_forum_create_thread"],
    ["pr5ias@1.1.1", "create_forum_post"],
    ["orygn@2.0.0", "create_forum_post"],
  ]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(({ sourceTools }) => sourceTools.includes(tool!))
    assert.ok(mapping, tool!)
    assert.match(mapping.instruction, /observed forum or media parent/u)
    assert.match(mapping.instruction, /Authored embeds, components, stickers.*unfinished/u)
    assert.match(mapping.instruction, /matching response and independent thread.*starter/u)
    assert.match(mapping.instruction, /Owned local-file starters require.*independent attachment scope/u)
    assert.match(mapping.instruction, /not remote byte hashes/u)
  }
})

test("migration preserves guild bot image scope and leaves bio unsupported", async () => {
  const targetCatalog = await checkDiscordCatalog()
  for (const [source, name] of [["orygn@2.0.0", "update_bot_profile"], ["qungtai@0.2.0", "discord_update_my_guild_member"]]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: async () => targetCatalog })
    const mapping = plan.mappings.find((item) => item.sourceTools.includes(name!))
    assert.ok(mapping)
    assert.equal(mapping.disposition, "review-required")
    assert.ok(mapping.targetTools.includes("plan_guild_bot_profile_change"))
    assert.ok(mapping.targetTools.includes("execute_guild_bot_profile_change"))
    assert.match(mapping.instruction, /exact guild.*local.*image/iu)
    assert.match(mapping.instruction, /Bio.*not.*migrated|bio.*unavailable/iu)
  }
})

test("migration allows eligible managed forum tag emoji without broad asset authority", async () => {
  const plan = await createMigrationPlan("orygn@2.0.0", { checkCatalog: checkDiscordCatalog })
  const mapping = plan.mappings.find((item) => item.sourceTools.includes("create_forum_tag"))
  assert.ok(mapping)
  assert.match(mapping.instruction, /including managed emoji/u)
  assert.doesNotMatch(mapping.instruction, /unmanaged custom/u)
  assert.ok(mapping.targetTools.includes("plan_forum_tag_change"))
})

test("migration scopes preferred guild locale to the documented reviewed subset", async () => {
  const targetCatalog = await checkDiscordCatalog()
  for (const [source, name] of [
    ["cappyeo@0.34.1", "guild_modify"], ["orygn@2.0.0", "update_server"],
    ["qungtai@0.2.0", "discord_update_guild"], ["thestreamcode@0.2.0", "discord_update_guild_settings"],
  ]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: async () => targetCatalog })
    const mapping = plan.mappings.find(({ sourceTools }) => sourceTools.includes(name!))
    assert.ok(mapping, name!)
    assert.ok(mapping.targetTools.includes("plan_guild_settings_change"))
    assert.ok(mapping.targetTools.includes("execute_guild_settings_change"))
    assert.match(mapping.instruction, /documented.*locale strings/u)
    assert.match(mapping.instruction, /with or without Community, preserving exact features/u)
    assert.match(mapping.instruction, /HTTP 200 plus independent full modeled readback/u)
    assert.match(mapping.instruction, /provider eligibility, null\/reset, preview-only ar\/he, and blueprint locale.*unclaimed/u)
  }
})

test("migration separates server media authority and does not import remote image payloads", async () => {
  const targetCatalog = await checkDiscordCatalog()
  for (const [source, name] of [["cappyeo@0.34.1", "guild_modify"], ["orygn@2.0.0", "update_server"], ["qungtai@0.2.0", "discord_update_guild"]]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: async () => targetCatalog })
    const mapping = plan.mappings.find(({ sourceTools }) => sourceTools.includes(name!))
    assert.ok(mapping)
    for (const tool of ["get_guild_media", "plan_guild_media_change", "execute_guild_media_change"] as const) assert.ok(mapping.targetTools.includes(tool))
    assert.match(mapping.instruction, /independent exact-guild media lifecycle with owned local files/u)
    assert.match(mapping.instruction, /Remote inputs require caller-side reconstruction/u)
    assert.match(mapping.instruction, /remote byte equality.*home_header remain unclaimed/u)
  }
})

test("audited source audit tools map to bounded forward and target-filtered reads", async () => {
  const targetCatalog = await checkDiscordCatalog()
  for (const [source, name] of [["cappyeo@0.34.1", "audit_log_get"], ["orygn@2.0.0", "get_audit_log"], ["qungtai@0.2.0", "discord_list_guild_audit_log_entries"], ["thestreamcode@0.2.0", "discord_list_audit_log"]]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: async () => targetCatalog })
    const mapping = plan.mappings.find(({ sourceTools }) => sourceTools.includes(name!))
    assert.ok(mapping)
    assert.ok(mapping.targetTools.includes("list_guild_audit_entries"))
    assert.match(mapping.instruction, /ascending afterEntryId.*exact targetId/u)
    assert.match(mapping.instruction, /schema-only.*live honoring unverified/u)
    assert.match(mapping.instruction, /bounded observation.*absence/u)
  }
})


test("source timeout outcomes distinguish reviewed duration units and fixed absolute expiry", async () => {
  const plan = await createMigrationPlan("thestreamcode@0.2.0", { checkCatalog: checkDiscordCatalog })
  const mapping = plan.mappings.find(({ sourceTools }) => sourceTools.includes("discord_timeout_member"))
  assert.ok(mapping)
  assert.ok(mapping.targetTools.includes("plan_member_moderation"))
  assert.match(mapping.instruction, /exactly one of durationMinutes, durationSeconds or fixed absolute timeoutUntil/u)
  assert.match(mapping.instruction, /Duration expiry is calculated at final dispatch/u)
  assert.match(mapping.instruction, /source absolute communication_disabled_until as timeoutUntil/u)
})

test("authored command inspection maps to exact transient definitions without write authority", async () => {
  const targetCatalog = await checkDiscordCatalog()
  for (const [source, name] of [["cappyeo@0.34.1", "commands_get_global"], ["orygn@2.0.0", "list_app_commands"], ["pr5ias@1.1.1", "list_commands"], ["thestreamcode@0.2.0", "discord_list_application_commands"]]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: async () => targetCatalog })
    const mapping = plan.mappings.find(({ sourceTools }) => sourceTools.includes(name!))
    assert.ok(mapping)
    assert.ok(mapping.targetTools.includes("get_application_command_definition"))
    assert.match(mapping.instruction, /omitted, null and reported/u)
    assert.match(mapping.instruction, /no write capability/u)
    assert.match(mapping.instruction, /not an automatic rich inventory export/u)
  }
})

test("PaSympa embed DM tools map to reviewed static and linked media fields with preserved edit text", async () => {
  const plan = await createMigrationPlan("pasympa@2.4.0", { checkCatalog: checkDiscordCatalog })
  for (const name of ["discord_send_dm_embed", "discord_edit_dm_embed"]) {
    const mapping = plan.mappings.find(({ sourceTools }) => sourceTools.includes(name))
    assert.ok(mapping)
    assert.equal(mapping.disposition, "review-required")
    for (const tool of ["plan_direct_message_change", "execute_direct_message_change", "verify_direct_message_change", "get_direct_message"] as const) assert.ok(mapping.targetTools.includes(tool))
    assert.match(mapping.instruction, /omitted or empty.*preserves.*plaintext/u)
    for (const field of ["titleUrl", "authorUrl", "authorIconUrl", "imageUrl", "thumbnailUrl"]) assert.ok(mapping.instruction.includes(field))
    assert.match(mapping.instruction, /For caption-only replacement or an explicit empty string, choose edit-only message.kind embed-caption/u)
    assert.match(mapping.instruction, /timestamp:true, choose message.kind timed-embed with timestampMode execution-now/u)
    assert.match(mapping.instruction, /not exact network dispatch or provider time/u)
    assert.match(mapping.instruction, /New embed replies, full embed removal and file composition remain unsupported/u)
  }
})


test("audited local-file collection migration retains partial publication boundaries", async () => {
  for (const [source, name] of [["pr5ias@1.1.1", "send_message"], ["qungtai@0.2.0", "discord_send_message"]] as const) {
    const plan = await createMigrationPlan(source, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(name))
    assert.ok(mapping)
    assert.ok(mapping.targetTools.includes("plan_attachment_message"))
    assert.ok(mapping.targetTools.includes("execute_attachment_message"))
    assert.match(mapping.instruction, /one combined byte allowance/u)
    assert.match(mapping.instruction, /fresh bytes after pending audit/u)
    assert.match(mapping.instruction, /exact replyToMessageId for eligible replies/u)
    assert.match(mapping.instruction, /optional authored embeds/u)
    assert.match(mapping.instruction, /inlineUploads with the zero-based embedIndex, position \(image, thumbnail, authorIcon, or footerIcon\), and exact upload filename/u)
    assert.match(mapping.instruction, /CDN byte integrity and rendering remain unclaimed/u)
    assert.match(mapping.instruction, /attachment-edit workflow for eligible owned messages and retention/u)
  }
})


test("audited initial position migration promises exact raw evidence without visual normalization", async () => {
  for (const [source, name] of [["cappyeo@0.34.1", "channels_create_guild_channel"], ["qungtai@0.2.0", "discord_create_guild_channel"]] as const) {
    const plan = await createMigrationPlan(source, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(name))
    assert.ok(mapping)
    assert.ok(mapping.targetTools.includes("plan_channel_creation"))
    assert.match(mapping.instruction, /initial raw position/u)
    assert.doesNotMatch(mapping.instruction, /Create-with-overwrites\/explicit-position is not reproduced/u)
    assert.match(mapping.instruction, /Zero differs from omission/u)
    assert.match(mapping.instruction, /every survivor unchanged/u)
    assert.match(mapping.instruction, /Visual rank, sibling index and provider normalization are not promised/u)
    assert.match(mapping.instruction, /Live normalization and acceptance remain unverified/u)
  }
})

test("audited preview and standard sticker reads retain installed scope and catalog qualifications", async () => {
  for (const [source, name, tool] of [["orygn@2.0.0", "get_server_preview", "get_guild_preview"], ["qungtai@0.2.0", "discord_get_guild_preview", "get_guild_preview"], ["cappyeo@0.34.1", "stickers_list_packs", "list_sticker_packs"]] as const) {
    const plan = await createMigrationPlan(source, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(name))
    assert.ok(mapping)
    assert.equal(mapping.disposition, "review-required")
    assert.deepEqual(mapping.targetTools, [tool])
    if (tool === "get_guild_preview") {
      assert.match(mapping.instruction, /exact installed guild/u)
      assert.match(mapping.instruction, /Nonmember discoverable-guild lookup.*not migrated/u)
      assert.match(mapping.instruction, /fresh configured application\/bot identity/u)
    } else {
      assert.match(mapping.instruction, /separate sticker-catalog toolset/u)
      assert.match(mapping.instruction, /No catalog pagination.*sendability guarantee/u)
      assert.match(mapping.instruction, /public widget payloads are not migrated/u)
    }
  }
  const cappyeo = await createMigrationPlan("cappyeo@0.34.1", { checkCatalog: checkDiscordCatalog })
  assert.equal(cappyeo.mappings.find(row => row.sourceTools.includes("guild_get_widget"))?.disposition, "intentionally-excluded")
})

test("audited default webhook avatars map only the bounded local static management route", async () => {
  for (const [source, name] of [["cappyeo@0.34.1", "webhooks_create"], ["orygn@2.0.0", "create_webhook"], ["pasympa@2.4.0", "discord_create_webhook"], ["pr5ias@1.1.1", "create_webhook"], ["qungtai@0.2.0", "discord_create_webhook"], ["thestreamcode@0.2.0", "discord_create_webhook"]] as const) {
    const plan = await createMigrationPlan(source, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(name))
    assert.ok(mapping, source)
    assert.ok(mapping.targetTools.includes("plan_webhook_creation"))
    assert.ok(mapping.targetTools.includes("execute_webhook_creation"))
    assert.match(mapping.instruction, /webhookAvatars and dedicated webhookAvatarRoots/u)
    assert.match(mapping.instruction, /local owned static JPEG\/PNG\/GIF set or clear/u)
    assert.match(mapping.instruction, /per-message identity overrides are not imported/u)
    assert.match(mapping.instruction, /clear needs no image roots/u)
    assert.match(mapping.instruction, /preserved standard completion-record boundary/u)
  }
})

test("audited initial permission migration preserves scope and provider qualifications", async () => {
  for (const [source, name] of [["cappyeo@0.34.1", "channels_create_guild_channel"], ["orygn@2.0.0", "create_channel"], ["pr5ias@1.1.1", "create_channel"], ["qungtai@0.2.0", "discord_create_guild_channel"]] as const) {
    const plan = await createMigrationPlan(source, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(name))
    assert.ok(mapping, source)
    assert.ok(mapping.targetTools.includes("plan_channel_creation"))
    assert.ok(mapping.targetTools.includes("execute_channel_creation"))
    assert.match(mapping.instruction, /optional initialOverwrites/u)
    assert.match(mapping.instruction, /scope for discarded restrictions/u)
    assert.match(mapping.instruction, /explicit connector VIEW/u)
    assert.match(mapping.instruction, /Owner\/admin bypass/u)
    assert.match(mapping.instruction, /Atomic visibility.*remain unverified/u)
    assert.match(mapping.instruction, /Scaffolds, blueprints and clones remain separate/u)
    assert.doesNotMatch(mapping.instruction, /Create-with-overwrites.*not reproduced/u)
  }
})

test("audited associated Stage migration states observed effects and separate authority", async () => {
  for (const [source, name] of [["cappyeo@0.34.1", "stage_instances_create"], ["orygn@2.0.0", "start_stage"], ["pr5ias@1.1.1", "start_stage"]] as const) {
    const plan = await createMigrationPlan(source, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(name))
    assert.ok(mapping, source)
    assert.ok(mapping.targetTools.includes("plan_stage_instance_change"))
    assert.ok(mapping.targetTools.includes("execute_stage_instance_change"))
    assert.match(mapping.instruction, /scheduledEventId.*acknowledgeScheduledEventEffects/u)
    assert.match(mapping.instruction, /independent Stage event-ID authority/u)
    assert.match(mapping.instruction, /notification capability and budget remain separate/u)
    assert.match(mapping.instruction, /without promising automatic activation.*causation/u)
    assert.match(mapping.instruction, /no-op sends no notification and selected absent end refuses/u)
    assert.match(mapping.instruction, /schema\/prose omission conflicts remain qualified/u)
  }
})

test("audited widget variants distinguish pure URL synthesis from settings and public JSON", async () => {
  const cappyeo = await createMigrationPlan("cappyeo@0.34.1", { checkCatalog: checkDiscordCatalog })
  const locator = cappyeo.mappings.find(row => row.sourceTools.includes("guild_get_widget_image_url"))!
  assert.equal(locator.disposition, "review-required")
  assert.deepEqual(locator.targetTools, ["get_guild_widget_image_url"])
  assert.match(locator.instruction, /No widget or image request.*availability proof/u)
  assert.match(locator.instruction, /shield as the default/u)
  const json = cappyeo.mappings.find(row => row.sourceTools.includes("guild_get_widget"))!
  assert.deepEqual(json.targetTools, [])
  assert.match(json.instruction, /GET can generate an invite/u)
  const orygn = await createMigrationPlan("orygn@2.0.0", { checkCatalog: checkDiscordCatalog })
  const settings = orygn.mappings.find(row => row.sourceTools.includes("get_server_widget"))!
  assert.equal(settings.disposition, "review-required")
  assert.deepEqual(settings.targetTools, ["get_guild_widget_settings"])
  assert.match(settings.instruction, /authenticated widget settings, not public widget JSON/u)
  assert.match(settings.instruction, /equivalence remains uncertified/u)
})

test("absolute source member deadlines map only through fixed reviewed timeout intent", async () => {
  for (const [source, tool] of [["cappyeo@0.34.1", "members_modify"], ["qungtai@0.2.0", "discord_update_guild_member"]] as const) {
    const plan = await createMigrationPlan(source, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(tool))!
    assert.ok(mapping.targetTools.includes("plan_member_moderation"))
    assert.ok(mapping.targetTools.includes("execute_member_moderation"))
    assert.match(mapping.instruction, /fixed absolute timeoutUntil/u)
    assert.match(mapping.instruction, /never rebased or silently rounded/u)
    assert.match(mapping.instruction, /at most nine fractional digits/u)
    assert.match(mapping.instruction, /provider precision acceptance remains unverified/u)
    assert.match(mapping.instruction, /Fractional dispatch-relative durations and compound atomic member patches remain unclaimed/u)
  }
})

test("Stage migration separates reviewed other-member and pinned-bot self authority", async () => {
  const plan = await createMigrationPlan("cappyeo@0.34.1", { checkCatalog: checkDiscordCatalog })
  const other = plan.mappings.find(row => row.sourceTools.includes("guild_modify_user_voice_state"))!
  assert.equal(other.disposition, "review-required")
  assert.deepEqual(other.targetTools, ["execute_stage_participant_change", "get_stage_participant", "plan_stage_participant_change"])
  assert.match(other.instruction, /Missing bot identity stays unknown/u)
  assert.match(other.instruction, /bot need not be joined/u)
  assert.match(other.instruction, /reason stays local/u)
  assert.match(other.instruction, /empty204 acknowledgement plus independent matching state readback/u)
  const self = plan.mappings.find(row => row.sourceTools.includes("guild_modify_current_voice_state"))!
  assert.equal(self.disposition, "review-required")
  assert.deepEqual(self.targetTools, ["execute_current_stage_state_change", "get_current_stage_state", "plan_current_stage_state_change"])
  assert.match(self.instruction, /already-joined pinned bot/u)
  assert.match(self.instruction, /MUTE_MEMBERS.*REQUEST_TO_SPEAK/u)
  assert.match(self.instruction, /omitted fields.*preserv/u)
  assert.match(self.instruction, /no moderation horizon/u)
  assert.match(self.instruction, /always-PATCH.*unclaimed/u)
})

test("channel move sync migration exposes one captured-policy route without claiming native bulk or placement equivalence", async () => {
  for (const [source, name] of [["cappyeo@0.34.1", "channels_modify"], ["orygn@2.0.0", "update_channel"], ["qungtai@0.2.0", "discord_bulk_update_guild_channels"]]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(name!))!
    assert.ok(mapping.targetTools.includes("plan_channel_move_sync"))
    assert.ok(mapping.targetTools.includes("execute_channel_move_sync"))
    assert.match(mapping.instruction, /captured complete destination policy/u)
    assert.match(mapping.instruction, /raw positions.*unchanged/u)
    assert.match(mapping.instruction, /native bulk.*unclaimed/u)
    assert.doesNotMatch(mapping.instruction, /move first, inspect intermediate state/u)
  }
})


test("channel type conversion migration maps only audited explicit conversion selectors", async () => {
  for (const [source, name] of [["cappyeo@0.34.1", "channels_modify"], ["qungtai@0.2.0", "discord_update_channel"]]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(name!))!
    assert.ok(mapping.targetTools.includes("plan_channel_type_conversion"))
    assert.ok(mapping.targetTools.includes("execute_channel_type_conversion"))
    assert.match(mapping.instruction, /text.*announcement.*NEWS/u)
    assert.match(mapping.instruction, /three.*acknowledgements/u)
    assert.match(mapping.instruction, /historical.*unverified/u)
    assert.match(mapping.instruction, /mixed.*unclaimed/u)
  }
  const other = await createMigrationPlan("orygn@2.0.0", { checkCatalog: checkDiscordCatalog })
  const mapping = other.mappings.find(row => row.sourceTools.includes("update_channel"))!
  assert.ok(!mapping.targetTools.includes("plan_channel_type_conversion"))
})


test("thread discovery migration separates combined metadata from scoped native indexed search", async () => {
  for (const [source, name] of [["orygn@2.0.0", "list_threads"], ["pasympa@2.4.0", "discord_list_channel_threads"], ["pasympa@2.4.0", "discord_list_forum_threads"]]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: checkDiscordCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(name!))!
    assert.ok(mapping.targetTools.includes("list_threads"))
    assert.match(mapping.instruction, /separate active.*archive/u)
    assert.match(mapping.instruction, /timestamp.*ties/u)
    assert.match(mapping.instruction, /Message Content.*unnecessary/u)
  }
  const plan = await createMigrationPlan("qungtai@0.2.0", { checkCatalog: checkDiscordCatalog })
  const native = plan.mappings.find(row => row.sourceTools.includes("discord_search_threads"))!
  assert.equal(native.disposition, "review-required")
  assert.deepEqual(native.sourceTools, ["discord_search_threads"])
  assert.deepEqual(native.targetTools, ["search_threads"])
  assert.match(native.instruction, /acknowledgeIncidentalStarterContent/u)
  assert.match(native.instruction, /false.*enabled.*intent/u)
  assert.match(native.instruction, /true.*authoritative enabled/u)
  assert.match(native.instruction, /202.*unit.*unknown/u)
  assert.match(native.instruction, /raw.*row.*offset/u)
  const separate = await createMigrationPlan("cappyeo@0.34.1", { checkCatalog: checkDiscordCatalog })
  assert.ok(!separate.mappings.some(row => row.targetTools.includes("search_threads")))
  const pr5ias = await createMigrationPlan("pr5ias@1.1.1", { checkCatalog: checkDiscordCatalog })
  assert.ok(!pr5ias.mappings.some(row => row.targetTools.includes("list_threads")))
})


test("event invite migration reauthors exact event association with finite private custody", async () => {
  const targetCatalog = await checkDiscordCatalog()
  const plan = await createMigrationPlan("pasympa@2.4.0", { checkCatalog: async () => targetCatalog })
  const mapping = plan.mappings.find(row => row.sourceTools.includes("discord_create_event_invite"))
  assert.ok(mapping)
  assert.equal(mapping.disposition, "review-required")
  assert.ok(mapping.targetTools.includes("plan_invite_creation"))
  assert.ok(mapping.targetTools.includes("execute_invite_creation"))
  assert.match(mapping.instruction, /eventAssociation/u)
  assert.match(mapping.instruction, /finite/u)
  assert.match(mapping.instruction, /private/u)
  assert.match(mapping.instruction, /occurrence/u)
  assert.equal(plan.mappings.flatMap(row => row.sourceTools).length, plan.source.sourceToolCount)
})


test("audited stream invitation selectors migrate to exact reviewed subjects without replacing acceptance", async () => {
  const targetCatalog = await checkDiscordCatalog()
  for (const [source, tool] of [["cappyeo@0.34.1", "invites_create_channel"], ["qungtai@0.2.0", "discord_create_channel_invite"]]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: async () => targetCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(tool!))
    assert.ok(mapping)
    assert.equal(mapping.disposition, "review-required")
    assert.ok(mapping.targetTools.includes("plan_invite_creation"))
    assert.ok(mapping.targetTools.includes("execute_invite_creation"))
    assert.match(mapping.instruction, /specialTarget/u)
    assert.match(mapping.instruction, /inviteStreamUserIds/u)
    assert.match(mapping.instruction, /acceptance/u)
    assert.match(mapping.instruction, /embedded/iu)
    assert.equal(plan.mappings.flatMap(row => row.sourceTools).length, plan.source.sourceToolCount)
  }
})

test("audited embedded application invitation selectors require fresh scoped eligibility and private custody", async () => {
  const targetCatalog = await checkDiscordCatalog()
  for (const [source, tool] of [["cappyeo@0.34.1", "invites_create_channel"], ["qungtai@0.2.0", "discord_create_channel_invite"]]) {
    const plan = await createMigrationPlan(source!, { checkCatalog: async () => targetCatalog })
    const mapping = plan.mappings.find(row => row.sourceTools.includes(tool!))
    assert.ok(mapping)
    assert.equal(mapping.disposition, "review-required")
    assert.ok(mapping.targetTools.includes("plan_invite_creation"))
    assert.ok(mapping.targetTools.includes("execute_invite_creation"))
    for (const expression of [/embeddedAppInviteCreation/u, /inviteTargetApplicationIds/u, /acknowledgeApplicationLaunch/u, /EMBEDDED/u, /launch/u, /acceptance/u]) assert.match(mapping.instruction, expression)
    assert.equal(plan.mappings.flatMap(row => row.sourceTools).length, plan.source.sourceToolCount)
  }
})

test("audited invite recipient inspection migrates raw codes and CSV to scoped opaque paged reads", async () => {
  const catalog = await checkDiscordCatalog()
  const plan = await createMigrationPlan("qungtai@0.2.0", { checkCatalog: async () => catalog })
  for (const source of ["discord_list_invite_target_users", "discord_get_invite_target_users_job_status"]) {
    const mapping = plan.mappings.find(row => row.sourceTools.includes(source))
    assert.ok(mapping)
    assert.equal(mapping.disposition, "review-required")
    assert.ok(mapping.targetTools.includes("list_invite_target_users"))
    assert.ok(mapping.targetTools.includes("get_invite_target_users_job_status"))
    for (const expression of [/inviteTargetAudit/u, /inviteTargetGuildIds/u, /opaque/u, /CSV/u, /nullable/iu, /job attribution/iu]) assert.match(mapping.instruction, expression)
  }
  const writes = plan.mappings.find(row => row.sourceTools.includes("discord_add_invite_target_user"))
  assert.ok(writes)
  assert.equal(writes.targetTools.includes("list_invite_target_users"), false)
  assert.equal(new Set(plan.mappings.flatMap(row => row.sourceTools)).size, plan.source.sourceToolCount)
})

test("audited invite recipient deltas and complete replacement have separately qualified reviewed routes", async () => {
  const catalog = await checkDiscordCatalog()
  const plan = await createMigrationPlan("qungtai@0.2.0", { checkCatalog: async () => catalog })
  for (const source of ["discord_add_invite_target_user", "discord_delete_invite_target_user", "discord_bulk_add_invite_target_users", "discord_bulk_delete_invite_target_users"]) {
    const mappings = plan.mappings.filter(row => row.sourceTools.includes(source))
    assert.equal(mappings.length, 1)
    const mapping = mappings[0]!
    assert.equal(mapping.disposition, "review-required")
    assert.deepEqual([...mapping.targetTools].sort(), ["execute_invite_target_change", "plan_invite_target_change"])
    for (const expression of [/inviteTargetChanges/u, /inviteTargetChangeGuildIds/u, /inviteTargetChangeChannelIds/u, /inviteTargetUserIds/u, /actual/iu, /nonempty/iu, /1000/u, /10000/u, /persistent/iu, /204/u, /uncertain/iu, /empty\/bearer/iu]) assert.match(mapping.instruction, expression)
    assert.equal(mapping.targetTools.includes("list_invite_target_users"), false)
  }
  const replacement = plan.mappings.find(row => row.sourceTools.includes("discord_set_invite_target_users"))
  assert.ok(replacement)
  assert.equal(replacement.disposition, "review-required")
  assert.deepEqual([...replacement.targetTools].sort(), ["execute_invite_target_change", "plan_invite_target_change"])
  assert.deepEqual(replacement.sourceTools, ["discord_set_invite_target_users"])
  for (const expression of [/action replace/iu, /10000/u, /20000/u, /262144/u, /nonempty/iu, /symmetr|addition.*removal/iu, /persistent/iu, /asynchron/iu, /attribution/iu, /204/u, /uncertain/iu, /empty\/bearer.*unfinished/iu]) assert.match(replacement.instruction, expression)
  const allSources = plan.mappings.flatMap(row => row.sourceTools)
  assert.equal(allSources.length, plan.source.sourceToolCount)
  assert.equal(new Set(allSources).size, plan.source.sourceToolCount)
})

test("audited existing invite recipient routes require explicit reusable policy review", async () => {
  const catalog = await checkDiscordCatalog()
  const plan = await createMigrationPlan("qungtai@0.2.0", { checkCatalog: async () => catalog })
  for (const source of ["discord_add_invite_target_user", "discord_delete_invite_target_user", "discord_bulk_add_invite_target_users", "discord_bulk_delete_invite_target_users", "discord_set_invite_target_users"]) {
    const mapping = plan.mappings.find(row => row.sourceTools.includes(source))!
    assert.equal(mapping.disposition, "review-required")
    assert.deepEqual([...mapping.targetTools].sort(), ["execute_invite_target_change", "plan_invite_target_change"])
    assert.match(mapping.instruction, /acknowledgeReusableInvite/u)
    assert.match(mapping.instruction, /2147483647/u)
    assert.match(mapping.instruction, /null/iu)
    assert.match(mapping.instruction, /positive.*bound|bound.*positive/iu)
  }
})
