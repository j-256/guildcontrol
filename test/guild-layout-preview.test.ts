import assert from "node:assert/strict"
import test from "node:test"

import fs from "node:fs"
import { syncBuiltinESMExports } from "node:module"

import { normalizeGuildBlueprintRequest, type GuildBlueprintRequest } from "../src/guild-blueprint-service.js"
import {
  captureGuildLayoutValue,
  guildLayoutAnalysisInputSchema,
  guildLayoutBlueprintControlsSchema,
  previewGuildLayout,
  type GuildLayoutPreviewInput,
  type GuildLayoutPreviewResult,
} from "../src/guild-layout-preview.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import {
  projectPublicGuildTemplate,
  PUBLIC_TEMPLATE_ANALYSIS_LIMITS,
  type PublicGuildTemplateAnalysis,
} from "../src/public-template-analysis.js"

test("the layout preview exposes a closed versioned result without granting authority", async () => {
  const { previewGuildLayout, guildLayoutPreviewResultSchema } = await import("../src/guild-layout-preview.js")
  const snapshot = projectPublicGuildTemplate({ serialized_source_guild: { roles: [], channels: [] } })
  const result = previewGuildLayout({ kind: "analysis", snapshot })
  assert.equal(result.kind, "guild-layout-preview")
  assert.equal(result.schemaVersion, 1)
  assert.equal(result.sourceKind, "analysis")
  assert.equal(result.liveAuthority, false)
  assert.equal(result.persistence, false)
  assert.deepEqual(result.sidebar, [])
  assert.equal(guildLayoutPreviewResultSchema.safeParse(result).success, true)
  assert.equal(guildLayoutPreviewResultSchema.safeParse({ ...result, raw: snapshot }).success, false)
})

const GUILD_ID = "100000000000000001"
const ROLE_ID = "200000000000000001"
const CHANNEL_ID = "300000000000000001"
const FIXED_ERROR = { name: "RangeError", message: "Guild layout preview input or result is invalid or unavailable" }

const P = DISCORD_PERMISSIONS
const viewAndSend = P.VIEW_CHANNEL | P.SEND_MESSAGES

function role(id: number, name: string, permissions = 0n) {
  return { id, name, permissions: permissions.toString(), color: 0, hoist: false }
}

function channel(id: number, name: string, type = 0, parent: number | null = null, position = id) {
  return { id, name, type, parent_id: parent, position, permission_overwrites: [] as unknown[] }
}

function overwrite(id: number, allow = 0n, deny = 0n, type = 0) {
  return { id, type, allow: allow.toString(), deny: deny.toString() }
}

function analysis(roles: unknown[] = [], channels: unknown[] = []): PublicGuildTemplateAnalysis {
  return projectPublicGuildTemplate({ serialized_source_guild: { roles, channels } })
}

function blueprint(overrides: Partial<GuildBlueprintRequest> = {}): GuildBlueprintRequest {
  return {
    operationKey: "PRIVATE-OPERATION-KEY",
    guildId: GUILD_ID,
    auditReason: "PRIVATE_AUDIT_REASON",
    scaffold: {
      roles: [{ key: "reader", name: "Readers", primaryColor: 0 }, {
        key: "writer", name: "Writers", primaryColor: 0x00C0FF, hoist: true, permissions: ["SEND_MESSAGES"],
      }],
      channels: [
        { key: "section", name: "Public", kind: "category" },
        { key: "discussion", name: "discussion", kind: "text", parentKey: "section", topic: "Discussion topic" },
        { key: "forum", name: "forum", kind: "forum", parentKey: "section" },
      ],
    },
    profile: { name: "PRIVATE_GUILD_PROFILE" },
    ...overrides,
  }
}

function resultRow(result: GuildLayoutPreviewResult, ref: string) {
  const row = result.grid.rows.find(item => item.channelRef === ref)
  assert.ok(row, ref)
  return row
}

function states(result: GuildLayoutPreviewResult, ref: string) {
  return resultRow(result, ref).cells.map(cell => cell.state)
}

test("role baselines respect private view, role overwrite precedence, Administrator, and implicit denial", () => {
  const snapshot = analysis(
    [role(43, "Editors", 0n), role(2, "Deliberate baseline", viewAndSend), role(9, "Administrators", P.ADMINISTRATOR)],
    [
      { ...channel(1, "private"), permission_overwrites: [overwrite(2, 0n, P.VIEW_CHANNEL), overwrite(43, P.VIEW_CHANNEL, P.SEND_MESSAGES)] },
      { ...channel(2, "precedence"), permission_overwrites: [overwrite(2, 0n, P.SEND_MESSAGES), overwrite(43, P.SEND_MESSAGES)] },
    ],
  )
  const result = previewGuildLayout({ kind: "analysis", snapshot, everyoneRoleRef: "role:1" })
  assert.deepEqual(result.grid.columns.map(column => column.ref), ["role:1", "role:0", "role:2"])
  assert.deepEqual(states(result, "channel:0"), ["hidden", "visible-read-only", "visible-writable"])
  assert.deepEqual(states(result, "channel:1"), ["visible-read-only", "visible-writable", "visible-writable"])
  const hidden = resultRow(result, "channel:0").cells[0]!
  assert.equal(hidden.view, "denied")
  assert.equal(hidden.write, "denied")
  assert.deepEqual(result.roles[2]?.permissions, { state: "value", unknownBits: false, elevated: ["ADMINISTRATOR"] })
  assert.doesNotMatch(JSON.stringify(result), /[0-9]{18}|providerSymbol/u)
})

test("category view-only, forum and media post creation, voice and Stage CONNECT use distinct write kinds", () => {
  const snapshot = analysis([role(12, "Everyone", viewAndSend | P.CONNECT)], [
    channel(1, "folder", 4), channel(2, "text", 0), channel(3, "announcements", 5),
    channel(4, "forum", 15), channel(5, "media", 16), channel(6, "voice", 2), channel(7, "stage", 13),
    { ...channel(8, "blocked-voice", 2), permission_overwrites: [overwrite(12, 0n, P.CONNECT)] },
  ])
  const result = previewGuildLayout({ kind: "analysis", snapshot, everyoneRoleRef: "role:0" })
  assert.deepEqual(result.grid.rows.map(row => {
    const { writeKind, view, write } = row.cells[0]!
    return [writeKind, view, write]
  }), [
    ["not-applicable", "allowed", "not-applicable"], ["send-messages", "allowed", "allowed"],
    ["send-messages", "allowed", "allowed"], ["create-post", "allowed", "allowed"],
    ["create-post", "allowed", "allowed"], ["connect", "allowed", "allowed"], ["connect", "allowed", "allowed"],
    ["connect", "allowed", "denied"],
  ])
  assert.match(result.markdown, /Stage speaking/u)
})

test("incomplete and ambiguous role-only evidence stays unknown, with no inheritance from a category", () => {
  const future = 1n << 100n
  const snapshot = analysis([
    role(1, "Base", viewAndSend), role(22, "Future", future), role(2, "One"), role(2, "Two"),
    { id: 9, name: "Missing", permissions: null },
  ], [
    channel(1, "valid"),
    { ...channel(2, "null"), permission_overwrites: null },
    { ...channel(3, "ambiguous"), permission_overwrites: [overwrite(2)] },
    { ...channel(4, "dangling"), permission_overwrites: [overwrite(1007)] },
    { ...channel(5, "duplicate"), permission_overwrites: [overwrite(1), overwrite(1)] },
    { ...channel(6, "future"), permission_overwrites: [overwrite(1, future)] },
    { ...channel(7, "unknown-type"), permission_overwrites: [overwrite(1, 0n, 0n, 44)] },
    { ...channel(8, "missing-mask"), permission_overwrites: [{ id: 1, type: 0, allow: "0" }] },
    channel(9, "future-type", 404),
    channel(10, "category", 4),
    { id: 11, type: 0, name: "child-with-no-list", parent_id: 10 },
    { id: 12, name: "no-type", parent_id: null, permission_overwrites: [] },
    { ...channel(13, "members-ignored"), permission_overwrites: [{ type: 1 }, overwrite(433, future, future, 1)] },
    { ...channel(14, "overlapping-masks"), permission_overwrites: [overwrite(1, P.VIEW_CHANNEL, P.VIEW_CHANNEL)] },
  ])
  const result = previewGuildLayout({ kind: "analysis", snapshot, everyoneRoleRef: "role:0" })
  assert.deepEqual(states(result, "channel:0"), ["visible-writable", "unknown", "visible-writable", "visible-writable", "unknown"])
  const expected = [
    "OVERWRITES_UNAVAILABLE", "UNRESOLVED_OVERWRITE_ROLE", "UNRESOLVED_OVERWRITE_ROLE",
    "DUPLICATE_ROLE_OVERWRITE", "UNKNOWN_OVERWRITE_PERMISSION_BITS", "UNKNOWN_OVERWRITE_TYPE",
    "OVERWRITE_MASK_UNAVAILABLE", "UNSUPPORTED_CHANNEL_TYPE",
  ]
  for (const [index, reason] of expected.entries()) {
    const cell = resultRow(result, `channel:${index + 1}`).cells[0]!
    assert.equal(cell.state, "unknown", reason)
    assert.ok(cell.reasonCodes.some(value => value === reason), reason)
  }
  assert.equal(resultRow(result, "channel:0").cells[1]?.reasonCodes[0], "UNKNOWN_ROLE_PERMISSION_BITS")
  assert.equal(resultRow(result, "channel:0").cells[4]?.reasonCodes[0], "ROLE_PERMISSIONS_UNAVAILABLE")
  assert.equal(resultRow(result, "channel:10").cells[0]?.reasonCodes[0], "OVERWRITES_UNAVAILABLE")
  assert.equal(resultRow(result, "channel:11").cells[0]?.reasonCodes[0], "CHANNEL_TYPE_UNAVAILABLE")
  assert.equal(resultRow(result, "channel:12").cells[0]?.state, "visible-writable")
  assert.equal(resultRow(result, "channel:13").cells[0]?.reasonCodes[0], "CONTRADICTORY_OVERWRITE_MASKS")
  assert.equal(result.coverage.excludedMemberOverwriteCount, 2)
  assert.ok(result.coverage.reasonCodes.includes("MEMBER_OVERWRITES_EXCLUDED"))
  assert.doesNotMatch(JSON.stringify(result), /1007|targetSymbol/u)
})

test("sidebar keeps every channel once, groups only proven category children and qualifies order", () => {
  const snapshot = analysis([role(1, "Zero")], [
    channel(10, "category", 4, null, 2), channel(11, "first listed", 0, 10, 3),
    channel(12, "second listed", 0, 10, 1), channel(13, "top", 0, null, 1),
    channel(14, "dangling", 0, 99), channel(15, "cycle-a", 0, 16), channel(16, "cycle-b", 0, 15),
    channel(17, "child of a text", 0, 13), channel(18, "unknown type under folder", 444, 10),
    { id: 19, type: 0, name: "missing-parent", position: 17, permission_overwrites: [] },
  ])
  const result = previewGuildLayout({ kind: "analysis", snapshot, everyoneRoleRef: "role:0" })
  assert.deepEqual(result.sidebar.map(row => [row.ref, row.group, row.orderUnknown]), [
    ["channel:3", "root", false], ["channel:0", "root", false],
    ["channel:2", "category-child", false], ["channel:1", "category-child", false],
    ["channel:4", "unresolved", true], ["channel:5", "unresolved", true], ["channel:6", "unresolved", true],
    ["channel:7", "unresolved", true], ["channel:8", "unresolved", true], ["channel:9", "unresolved", true],
  ])
  assert.deepEqual(result.sidebar[5]?.parentRef, { state: "value", value: "channel:6" })
  assert.deepEqual(result.sidebar[8]?.sourceType, { state: "value", value: 444 })
  assert.deepEqual(result.roles[0]?.color, { state: "value", value: { default: true, numeric: 0, hex: "#000000" } })
  assert.deepEqual(result.roles[0]?.hoist, { state: "value", value: false })
  assert.equal(result.coverage.unresolvedChannelCount, 6)
  assert.match(result.markdown, /Unresolved channels/u)
  const tied = analysis([], [channel(5, "first", 0, null, 2), channel(4, "second", 0, null, 2)])
  const tiedRows = previewGuildLayout({ kind: "analysis", snapshot: tied }).sidebar
  assert.deepEqual(tiedRows.map(row => [row.ref, row.orderUnknown]), [["channel:0", true], ["channel:1", true]])
})

test("explicit everyone selection never infers identity and complete or selected columns have exact coverage", () => {
  const snapshot = analysis([role(0, "@everyone", viewAndSend), role(27, "Base"), role(28, "Guest", P.VIEW_CHANNEL)], [channel(8, "one")])
  const without = previewGuildLayout({ kind: "analysis", snapshot })
  assert.deepEqual(without.grid.columns.map(column => column.kind), ["role", "role", "role"])
  assert.deepEqual(states(without, "channel:0"), ["unknown", "unknown", "unknown"])
  assert.ok(without.coverage.reasonCodes.includes("EVERYONE_IDENTITY_UNSPECIFIED"))

  const input = { kind: "analysis", snapshot, everyoneRoleRef: "role:1", roleRefs: ["role:2", "role:1", "role:0"] } as const
  const all = previewGuildLayout(input)
  assert.deepEqual(all.grid.columns.map(column => column.ref), ["role:1", "role:2", "role:0"])
  assert.deepEqual(states(all, "channel:0"), ["hidden", "visible-read-only", "visible-writable"])
  const onlyEveryone = previewGuildLayout({ ...input, roleRefs: [] })
  assert.deepEqual(onlyEveryone.grid.columns, [{ kind: "everyone", ref: "role:1", roleRef: "role:1" }])
  assert.equal(onlyEveryone.coverage.excludedRoleColumnCount, 2)
  assert.equal(onlyEveryone.roles.length, 3)
  assert.deepEqual(previewGuildLayout({ kind: "analysis", snapshot, roleRefs: [] }).grid.columns, [])
  for (const controls of [{ everyoneRoleRef: "role:8" }, { roleRefs: ["role:8"] }, { roleRefs: ["role:0", "role:0"] }]) {
    assert.throws(() => previewGuildLayout({ kind: "analysis", snapshot, ...controls }), FIXED_ERROR)
  }
  assert.deepEqual(previewGuildLayout(input), all)
})

test("empty and unavailable inventories retain evidence state without inventing rows", () => {
  const snapshot = projectPublicGuildTemplate({ serialized_source_guild: { roles: null } })
  const result = previewGuildLayout({ kind: "analysis", snapshot })
  assert.equal(result.coverage.roleState, "null")
  assert.equal(result.coverage.channelState, "missing")
  assert.ok(result.coverage.reasonCodes.includes("ROLE_INVENTORY_UNAVAILABLE"))
  assert.ok(result.coverage.reasonCodes.includes("CHANNEL_INVENTORY_UNAVAILABLE"))
  assert.deepEqual(result.grid, { columns: [], rows: [] })
})

test("blueprint new-resource assumptions distinguish an omitted everyone baseline from zero", () => {
  const request = blueprint()
  const missing = previewGuildLayout({ kind: "blueprint", request })
  assert.deepEqual(states(missing, "discussion"), ["unknown", "unknown", "unknown"])
  assert.equal(missing.coverage.baseline, "unavailable")
  const zero = previewGuildLayout({ kind: "blueprint", request, everyonePermissions: [] })
  assert.equal(zero.coverage.baseline, "hypothetical-new-resources")
  assert.deepEqual(states(zero, "discussion"), ["hidden", "hidden", "hidden"])
  const view = previewGuildLayout({ kind: "blueprint", request, everyonePermissions: ["VIEW_CHANNEL"], roleKeys: ["writer"] })
  assert.deepEqual(states(view, "discussion"), ["visible-read-only", "visible-writable"])
  assert.deepEqual(states(view, "forum"), ["visible-read-only", "visible-writable"])
  assert.equal(view.coverage.excludedRoleColumnCount, 1)
  assert.ok(view.sidebar.every(row => row.orderUnknown))
  assert.deepEqual(view.sidebar.find(row => row.ref === "discussion")?.topic, { state: "value", value: "Discussion topic" })
  assert.deepEqual(view.roles.find(row => row.ref === "writer")?.color, { state: "value", value: { default: false, hex: "#00C0FF", numeric: 0x00C0FF } })
  assert.equal(view.coverage.phaseCounts?.profile, 1)
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE_|PRIVATE-|100000000000000001|operationKey|auditReason/u)
})

test("exact-target later phases qualify potentially adopted rows and retain only authored symbolic order constraints", () => {
  const request = blueprint({
    roleConfigurations: [{ roleId: ROLE_ID, permissions: ["SEND_MESSAGES"] }],
    channelMetadata: [{ channelId: CHANNEL_ID, topic: "PRIVATE_LATER_TOPIC" }],
    channelPermissionOverwrites: [{
      channelId: CHANNEL_ID,
      mode: "update",
      target: { kind: "role", role: { kind: "scaffold", key: "reader" } },
      changes: [{ permission: "SEND_MESSAGES", state: "deny" }],
    }],
    roleOrder: [{ kind: "scaffold", key: "writer" }, { kind: "exact", roleId: ROLE_ID }, { kind: "scaffold", key: "reader" }],
    channelOrders: [{ channels: [
      { kind: "scaffold", key: "discussion" }, { kind: "exact", channelId: CHANNEL_ID }, { kind: "scaffold", key: "forum" },
    ] }],
    settings: { verificationLevel: "low" },
  })
  const result = previewGuildLayout({ kind: "blueprint", request, everyonePermissions: ["VIEW_CHANNEL", "SEND_MESSAGES"] })
  assert.ok(result.sidebar.every(row => row.presentation === "unknown" && row.orderUnknown))
  assert.ok(result.roles.every(row => row.presentation === "unknown"))
  assert.ok(result.grid.rows.flatMap(row => row.cells).every(cell => cell.state === "unknown"))
  assert.deepEqual(result.coverage.phaseCounts, {
    roleConfigurations: 1, roleOrder: 3, channelMetadata: 1, channelOrders: 1, channelPermissionOverwrites: 1,
    profile: 1, settings: 1, community: 0, welcomeScreen: 0, onboarding: 0, autoModerationRules: 0, publications: 0,
  })
  for (const reason of ["LATER_ROLE_CONFIGURATION", "LATER_CHANNEL_METADATA", "LATER_CHANNEL_PERMISSION_OVERWRITES", "LATER_ROLE_ORDER", "LATER_CHANNEL_ORDER", "PROFILE_OUT_OF_MODEL", "SETTINGS_OUT_OF_MODEL"]) {
    assert.ok(result.coverage.reasonCodes.some(value => value === reason), reason)
  }
  assert.deepEqual(result.orderConstraints, {
    roles: [{ kind: "scaffold", ref: "writer" }, { kind: "unresolved-exact" }, { kind: "scaffold", ref: "reader" }],
    channels: [{
      chain: [{ kind: "scaffold", ref: "discussion" }, { kind: "unresolved-exact" }, { kind: "scaffold", ref: "forum" }],
      reparentingAcknowledged: false,
    }],
  })
  assert.match(result.markdown, /Authored order constraints/u)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|[0-9]{18}|operationKey|auditReason/u)
})

test("closed controls and the full blueprint normalizer reject unknown fields, unsupported intent and unavailable selections privately", () => {
  const request = blueprint()
  const input = { kind: "blueprint", request } as const
  assert.equal(guildLayoutBlueprintControlsSchema.safeParse(input).success, false)
  assert.equal(guildLayoutAnalysisInputSchema.safeParse({ kind: "analysis", snapshot: analysis(), request }).success, false)
  const invalidInputs: unknown[] = [
    { ...input, PRIVATE_UNKNOWN_FIELD: true },
    { ...input, request: { ...request, PRIVATE_UNKNOWN_FIELD: "PRIVATE_UNKNOWN_VALUE" } },
    { ...input, request: { ...request, scaffold: { ...request.scaffold, PRIVATE_UNKNOWN_FIELD: true } } },
    { ...input, request: { ...request, scaffold: { ...request.scaffold, roles: [{ key: "rogue", name: "Rogue", permissions: ["ADMINISTRATOR"] }] } } },
    { ...input, request: { ...request, scaffold: { ...request.scaffold, channels: [{ key: "child", name: "child", parentKey: "dangling", kind: "text" }] } } },
    { ...input, everyonePermissions: ["VIEW_CHANNEL", "VIEW_CHANNEL"] },
    { ...input, everyonePermissions: ["PRIVATE_UNKNOWN_PERMISSION"] },
    { ...input, roleKeys: ["writer", "writer"] },
    { ...input, roleKeys: ["private-unknown-key"] },
  ]
  for (const value of invalidInputs) assert.throws(() => previewGuildLayout(value as GuildLayoutPreviewInput), FIXED_ERROR)
})

test("privacy controls withhold known secrets and capabilities while escaping caller Markdown without changing evidence states", () => {
  const dangerous = "[click](https://example.org) | <img src=x> \\| ```\n# extra heading\u202e line"
  const snapshot = analysis([
    role(1, "Includes PRIVATE_TOKEN"), role(2, "https://discord.gg/PRIVATE_INVITE"),
    role(3, "https://discord.new/PRIVATE_TEMPLATE"), role(4, "an unknowable bare code"),
    role(5, "backtick `` | pipe ~ and \\|"),
  ], [{ ...channel(8, "display"), topic: dangerous }])
  const input = { kind: "analysis", snapshot } as const
  const result = previewGuildLayout(input, { forbiddenTexts: ["PRIVATE_TOKEN"] })
  assert.deepEqual(result.roles.map(row => row.name.state), ["withheld", "withheld", "withheld", "value", "value"])
  assert.deepEqual(result.sidebar[0]?.topic, { state: "value", value: dangerous })
  assert.match(result.markdown, /an unknowable bare code/u)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_TOKEN|PRIVATE_INVITE|PRIVATE_TEMPLATE/u)
  assert.doesNotMatch(result.markdown, /\u202e|^# extra heading|^\x60\x60\x60/mu)
  assert.match(result.markdown, /\x60{4}.*<img src=x>.*\\u202E.*\x60{4}/u)
  assert.throws(() => previewGuildLayout({ ...input, forbiddenTexts: ["PRIVATE_TOKEN"] } as GuildLayoutPreviewInput), FIXED_ERROR)

  const request = blueprint()
  const withSecretName = { ...request, scaffold: { ...request.scaffold, roles: [{ key: "reader", name: "SECRET_AUTHOR" }] } }
  const authored = previewGuildLayout({ kind: "blueprint", request: withSecretName }, { forbiddenTexts: ["SECRET_AUTHOR"] })
  assert.deepEqual(authored.roles[0]?.name, { state: "withheld" })
  assert.doesNotMatch(JSON.stringify(authored), /SECRET_AUTHOR/u)
  assert.throws(() => previewGuildLayout({ kind: "blueprint", request }, { forbiddenTexts: ["discussion"] }), FIXED_ERROR)
})

const REVIEW_SENSITIVE_URLS = [
  "https://discord.com/api/v10/webhooks/123/synthetic-versioned-hook",
  "https://discord.com/api/webhooks/123/synthetic-unversioned-hook",
  "https://cdn.discordapp.com/attachments/123/456/file?ex=1&is=2&hm=synthetic-cdn",
  "https://media.discordapp.net/attachments/123/456/file?ex=1&is=2&hm=synthetic-media",
  "https://discord.com/oauth2/authorize?state=synthetic-oauth",
]

test("known Discord webhook, attachment and OAuth URLs are withheld wherever embedded in display text", () => {
  const labels = REVIEW_SENSITIVE_URLS.map(url => `Label ${url} end`)
  const topic = labels.join("\n")
  const snapshot = analysis(
    labels.map((label, index) => role(index, label)),
    [{ ...channel(1, "room"), name: labels[0], topic }],
  )
  const retained = previewGuildLayout({ kind: "analysis", snapshot })
  assert.deepEqual(retained.roles.map(row => row.name.state), labels.map(() => "withheld"))
  assert.equal(retained.sidebar[0]?.name.state, "withheld")
  assert.equal(retained.sidebar[0]?.topic.state, "withheld")

  const request = blueprint({
    scaffold: {
      roles: labels.map((name, index) => ({ key: `reader-${index}`, name })),
      channels: [{ kind: "text", key: "main-room", name: "main-room", topic }],
    },
  })
  const authored = previewGuildLayout({ kind: "blueprint", request })
  assert.deepEqual(authored.roles.map(row => row.name.state), labels.map(() => "withheld"))
  assert.equal(authored.sidebar[0]?.topic.state, "withheld")
  for (const url of REVIEW_SENSITIVE_URLS) {
    assert.equal(JSON.stringify(retained).includes(url), false)
    assert.equal(JSON.stringify(authored).includes(url), false)
  }
})

test("blueprint review rejects scaffold keys that expose the operation key or audit reason", () => {
  const operationKey = "synthetic-review-op-key"
  const auditReason = "synthetic-audit-key"
  const base = blueprint({ operationKey, auditReason })

  const requests = [
    { ...base, scaffold: { ...base.scaffold, roles: [{ key: operationKey, name: "Reader" }] } },
    { ...base, scaffold: { ...base.scaffold, channels: [{ kind: "text", key: auditReason, name: "Discussion" }] } },
  ] satisfies GuildBlueprintRequest[]
  for (const request of requests) {
    assert.doesNotThrow(() => normalizeGuildBlueprintRequest(request))
    assert.throws(() => previewGuildLayout({ kind: "blueprint", request }), FIXED_ERROR)
  }
})

test("blueprint review withholds colliding labels and topics with valid keys and full public privacy options", () => {
  const operationKey = "synthetic-review-op-key"
  const auditReason = "Synthetic blueprint audit reason"
  const forbiddenTexts = Array.from(
    { length: PUBLIC_TEMPLATE_ANALYSIS_LIMITS.forbiddenTexts },
    (_, index) => `externally-denied-${index}`,
  )
  const request = blueprint({
    operationKey,
    auditReason,
    scaffold: {
      roles: [
        { key: "reader", name: auditReason },
        { key: "editor", name: forbiddenTexts.at(-1)! },
      ],
      channels: [{ kind: "text", key: "main-room", name: "main-room", topic: `Contains ${operationKey} embedded` }],
    },
  })
  const result = previewGuildLayout({ kind: "blueprint", request }, { forbiddenTexts })
  assert.deepEqual(result.roles.map(role => [role.ref, role.name.state]), [
    ["editor", "withheld"], ["reader", "withheld"],
  ])
  assert.equal(result.sidebar[0]?.name.state, "value")
  assert.equal(result.sidebar[0]?.topic.state, "withheld")
  const serialized = JSON.stringify(result)
  for (const text of [auditReason, operationKey, forbiddenTexts.at(-1)!]) {
    assert.equal(serialized.includes(text), false)
  }
})

test("hostile input and options do not invoke callbacks or retain private exception strings", () => {
  const input = { kind: "analysis", snapshot: analysis() } as const
  let callbacks = 0
  const tripwire = (): never => { callbacks++; throw Error("PRIVATE_CALLBACK") }
  const options = { get forbiddenTexts() { return tripwire() } }
  const hostile = [
    { get kind() { return tripwire() } }, new Proxy(input, { getPrototypeOf: tripwire }),
    { ...input, snapshot: new Proxy(input.snapshot, { ownKeys: tripwire }) },
    { ...input, roleRefs: [, "role:0"] },
    Object.assign(Object.create({ kind: "analysis" }) as object, { snapshot: input.snapshot }),
    { ...input, ["__proto__"]: {} },
  ]
  for (const candidate of hostile) {
    assert.throws(() => previewGuildLayout(candidate as GuildLayoutPreviewInput), FIXED_ERROR)
  }
  const badOptions = [options, new Proxy({}, { ownKeys: tripwire }), { forbiddenTexts: [new Proxy([], { get: tripwire })] }, { unknown: "PRIVATE" }, { forbiddenTexts: [""] }]
  for (const candidate of badOptions) {
    assert.throws(() => previewGuildLayout(input, candidate as typeof options), FIXED_ERROR)
  }
  assert.throws(() => captureGuildLayoutValue({ pad: "x".repeat(8 * 1024 * 1024) }), FIXED_ERROR)
  assert.equal(callbacks, 0)
  const copy = captureGuildLayoutValue({ kind: "analysis", values: [1, "one", null] })
  assert.equal(JSON.stringify(copy), '{"kind":"analysis","values":[1,"one",null]}')
})

test("preview makes no filesystem, fetch or persistence calls and rejects full grids over either budget", (context) => {
  let callbacks = 0
  const tripwire = (): never => { callbacks++; throw Error("SIDE_EFFECT") }
  context.mock.method(globalThis, "fetch", tripwire)
  const fsMocks = ["readFileSync", "writeFileSync", "openSync", "readFile", "writeFile"] as const
  const mocks = fsMocks.map(method => context.mock.method(fs, method, tripwire))
  syncBuiltinESMExports()
  try {
    const roles = Array.from({ length: 33 }, (_, index) => role(index, `R${index}`, viewAndSend))
    const channels = Array.from({ length: 500 }, (_, index) => channel(index, `channel-${index}`))
    const input = { kind: "analysis", snapshot: analysis(roles, channels), everyoneRoleRef: "role:0" } as const
    assert.throws(() => previewGuildLayout(input), FIXED_ERROR)
    const selected = previewGuildLayout({ ...input, roleRefs: ["role:1", "role:2"] })
    assert.equal(selected.sidebar.length, 500)
    assert.equal(selected.grid.rows.length, 500)
    assert.equal(selected.coverage.cellCount, 1500)
    assert.equal(selected.coverage.excludedRoleColumnCount, 30)
    const longTopics = channels.map(row => ({ ...row, topic: "`".repeat(1600) }))
    assert.throws(() => previewGuildLayout({ kind: "analysis", snapshot: analysis([], longTopics) }), FIXED_ERROR)
  } finally {
    for (const mock of mocks) mock.mock.restore()
    syncBuiltinESMExports()
  }
  assert.equal(callbacks, 0)
})
