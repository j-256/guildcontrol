import assert from "node:assert/strict"
import { syncBuiltinESMExports } from "node:module"
import fs from "node:fs"
import fsPromises from "node:fs/promises"
import test from "node:test"
import { normalizeGuildBlueprintRequest, previewGuildBlueprintManifest } from "../src/guild-blueprint-service.js"
import { normalizeGuildScaffoldRequest } from "../src/guild-scaffold-service.js"
import { projectPublicGuildTemplate, PUBLIC_TEMPLATE_ANALYSIS_LIMITS } from "../src/public-template-analysis.js"
import {
  captureGuildTemplateProjectionValue,
  compileGuildTemplateProjection,
  guildTemplateProjectionInputSchema,
  guildTemplateProjectionResultSchema,
  type GuildTemplateProjectionInput,
  type GuildTemplateProjectionResult,
} from "../src/guild-template-projection.js"

const INVALID = { name: "RangeError", message: "Guild template projection input or result is invalid or unavailable" }
const KNOWN_SECRET = "PRIVATE_SYNTHETIC_TOKEN"
const options = { forbiddenTexts: [KNOWN_SECRET] }

function role(id = 0, name = "Reader") {
  return { id, name, permissions: "3072", color: 123, hoist: false, mentionable: true, managed: true, position: 7 }
}

function category(id = 7, name = "Discussion") {
  return { id, name, type: 4, parent_id: null, position: 3, permission_overwrites: [] }
}

function text(id = 8, name = "chat", parent_id: number | null = 7) {
  return { id, name, type: 0, parent_id, topic: "Introduce yourself", nsfw: true, rate_limit_per_user: 2, position: 11, permission_overwrites: [] }
}

function fixture(
  roles: Record<string, unknown>[] = [role()],
  channels: Record<string, unknown>[] = [text(), category()],
  settings: Record<string, unknown> = {},
): GuildTemplateProjectionInput {
  const snapshot = projectPublicGuildTemplate({
    creator: { username: "PRIVATE_PROFILE" },
    code: "PRIVATE_SOURCE_CODE",
    serialized_source_guild: { roles, channels, ...settings },
  })
  return {
    snapshot,
    guildId: "100000000000000001",
    auditReason: "Create the selected template layout",
    operationKey: "project-selected-layout",
    roles: roles.map((_, index) => ({ ref: `role:${index}` })),
    channels: channels.map((_, index) => ({ ref: `channel:${index}` })),
    acknowledgeNewAccessModel: true,
    acknowledgeTargetDefaults: true,
  }
}

function accounting(result: GuildTemplateProjectionResult, sourceRef: string, field: string) {
  const row = result.fieldAccounting.find(item => item.sourceRef === sourceRef && item.field === field)
  assert.ok(row, `${sourceRef} ${field}`)
  return row
}

function diagnose(result: GuildTemplateProjectionResult, status: "blocked" | "review-required", code: string) {
  assert.equal(result.status, status)
  assert.equal(result.request, null)
  assert.equal(result.nextTool, null)
  assert.equal(result.blueprintPreview, null)
  assert.deepEqual(result.canonicalSequence, [])
  assert.ok(result.findings.some(finding => finding.code === code), code)
  assert.equal(guildTemplateProjectionResultSchema.safeParse(result).success, true)
}

test("selected layout uses the scaffold planner and reports its category-first canonical sequence", () => {
  const input = fixture()
  const result = compileGuildTemplateProjection(input)
  assert.equal(result.status, "ready")
  assert.equal(result.targetKind, "scaffold")
  assert.equal(result.nextTool, "plan_guild_scaffold")
  assert.equal(result.blueprintPreview, null)
  assert.ok(result.status === "ready" && result.targetKind === "scaffold")
  const request = result.request
  const target = normalizeGuildScaffoldRequest(request)
  assert.deepEqual(request.roles, [{ key: "template_role_000", name: "Reader", permissions: ["VIEW_CHANNEL", "SEND_MESSAGES"], primaryColor: 123, hoist: false, mentionable: true }])
  assert.deepEqual(request.channels.map(channel => [channel.key, channel.kind]), [["template_channel_000", "text"], ["template_channel_001", "category"]])
  assert.equal(request.channels[0]?.parentKey, "template_channel_001")
  assert.equal(target.channels[1]?.request.defaultAutoArchiveDuration, 1440)
  assert.deepEqual(result.canonicalSequence, [
    { sourceRef: "role:0", key: "template_role_000", kind: "role" },
    { sourceRef: "channel:1", key: "template_channel_001", kind: "category" },
    { sourceRef: "channel:0", key: "template_channel_000", kind: "text" },
  ])
  assert.equal(accounting(result, "role:0", "managed").disposition, "unimported")
  assert.equal(accounting(result, "channel:0", "position").disposition, "unimported")
  assert.equal(guildTemplateProjectionResultSchema.safeParse(result).success, true)
  assert.deepEqual(compileGuildTemplateProjection(input), result)
})

test("selected supported settings produce a real settings phase and exact production preview", () => {
  const input = fixture([role()], [text(), category()], {
    verification_level: 3, explicit_content_filter: 1, default_message_notifications: 1,
    afk_timeout: 900, system_channel_flags: "37", system_channel_id: 8, afk_channel_id: null,
    preferred_locale: "en-US",
  })
  const result = compileGuildTemplateProjection({ ...input, settingsFields: [
    "verificationLevel", "explicitContentFilter", "defaultMessageNotifications", "afkTimeout",
    "systemChannelFlags", "systemChannelRef", "afkChannelRef",
  ] })
  assert.ok(result.status === "ready" && result.targetKind === "blueprint")
  assert.equal(result.nextTool, "plan_guild_blueprint")
  assert.deepEqual(result.request.settings, {
    verificationLevel: "high", explicitContentFilter: "members-without-roles",
    defaultMessageNotifications: "only-mentions", afkTimeoutSeconds: 900,
    suppressedSystemNotifications: ["guild-reminders", "join-notifications", "role-subscription-purchase-notification-replies"],
    systemChannel: { kind: "scaffold", key: "template_channel_000" }, afkChannel: null,
  })
  assert.equal(normalizeGuildBlueprintRequest(result.request).scaffold.channels[0]?.kind, "category")
  assert.deepEqual(result.blueprintPreview, previewGuildBlueprintManifest(result.request))
  assert.equal(accounting(result, "settings", "preferredLocale").disposition, "unimported")
})

test("an explicit same-parent order chain yields genuine channel ordering only", () => {
  const result = compileGuildTemplateProjection({
    ...fixture([role(), role(1, "Writer")], [text(), category(), { ...text(9, "forum"), type: 15 }]),
    channelOrders: [["channel:2", "channel:0"]],
    roleOrder: ["role:1", "role:0"],
  })
  assert.ok(result.status === "ready" && result.targetKind === "blueprint")
  assert.deepEqual(result.request.channelOrders, [{ channels: [
    { kind: "scaffold", key: "template_channel_002" },
    { kind: "scaffold", key: "template_channel_000" },
  ] }])
  assert.deepEqual(result.request.roleOrder, [
    { kind: "scaffold", key: "template_role_001" },
    { kind: "scaffold", key: "template_role_000" },
  ])
  assert.equal(result.request.settings, undefined)
  assert.deepEqual(result.blueprintPreview.sequence.map(entry => entry.kind), ["structure", "role-ordering", "channel-ordering"])
  assert.equal(accounting(result, "channel:0", "position").disposition, "authored")
  assert.equal(accounting(result, "channel:1", "position").disposition, "unimported")
})

test("new access intent is required even with an empty overwrite array", () => {
  const { acknowledgeNewAccessModel, ...input } = fixture()
  const result = compileGuildTemplateProjection(input)
  assert.equal(acknowledgeNewAccessModel, true)
  diagnose(result, "review-required", "NEW_ACCESS_ACKNOWLEDGEMENT_REQUIRED")
  assert.equal(accounting(result, "channel:0", "permissionOverwrites").count, 0)
  assert.equal(result.authority.writeAuthorityGranted, false)
  assert.equal(result.limitations.accessPreserved, false)
})

test("required defaults are acknowledged and source null topic stays absent", () => {
  const { acknowledgeTargetDefaults, ...input } = fixture(
    [{ id: 0, name: "Reader" }],
    [{ id: 8, name: "chat", type: 0, parent_id: null, topic: null }],
  )
  assert.equal(acknowledgeTargetDefaults, true)
  const unacknowledged = compileGuildTemplateProjection(input)
  diagnose(unacknowledged, "review-required", "TARGET_DEFAULTS_ACKNOWLEDGEMENT_REQUIRED")
  for (const [field, expected] of [["permissions", []], ["color", 0], ["hoist", false], ["mentionable", false]] as const) {
    const row = accounting(unacknowledged, "role:0", field)
    assert.equal(row.sourceState, "missing")
    assert.equal(row.disposition, "defaulted")
    assert.deepEqual(row.targetDefault, expected)
  }
  assert.equal(accounting(unacknowledged, "channel:0", "autoArchiveDuration").targetDefault, 1440)
  assert.equal(accounting(unacknowledged, "channel:0", "nsfw").targetDefault, false)
  assert.equal(accounting(unacknowledged, "channel:0", "slowmode").targetDefault, 0)
  const confirmed = compileGuildTemplateProjection({ ...input, acknowledgeTargetDefaults: true })
  assert.ok(confirmed.status === "ready" && confirmed.targetKind === "scaffold")
  assert.equal(Object.hasOwn(confirmed.request.channels[0]!, "topic"), false)
  assert.equal(accounting(confirmed, "channel:0", "topic").sourceState, "null")
  assert.equal(accounting(confirmed, "channel:0", "topic").disposition, "preserved")
  const target = normalizeGuildScaffoldRequest(confirmed.request)
  assert.deepEqual(target.roles[0]?.request.permissions, [])
  assert.equal(target.roles[0]?.request.primaryColor, 0)
  assert.equal(target.roles[0]?.request.mentionable, false)
  assert.equal(target.roles[0]?.request.hoist, false)
  assert.equal(target.channels[0]?.request.rateLimitPerUser, 0)
  assert.equal(target.channels[0]?.request.nsfw, false)
  assert.equal(target.channels[0]?.request.defaultAutoArchiveDuration, 1440)
})

test("the retained result requires acknowledgement of its recorded target defaults", () => {
  const input = fixture([{ id: 8, name: "Reader" }, { id: 9, name: "Writer" }], [])
  const ready = compileGuildTemplateProjection(input)
  assert.equal(ready.status, "ready")
  assert.equal(ready.fieldAccounting.filter(row => row.disposition === "defaulted").length, 8)
  assert.equal(guildTemplateProjectionResultSchema.safeParse(ready).success, true)
  const contradictory = {
    ...ready,
    acknowledgements: { ...ready.acknowledgements, targetDefaults: false, targetDefaultsRequired: false },
  }
  assert.equal(guildTemplateProjectionResultSchema.safeParse(contradictory).success, false)
  assert.equal(guildTemplateProjectionResultSchema.safeParse({
    ...ready, acknowledgements: { ...ready.acknowledgements, targetDefaultsRequired: false },
  }).success, false)
})

test("retained diagnostics agree with their access and default acknowledgement findings", () => {
  const input = fixture([{ id: 8, name: "Reader" }, { id: 9, name: "Writer" }], [])
  delete input.acknowledgeNewAccessModel
  delete input.acknowledgeTargetDefaults
  const review = compileGuildTemplateProjection(input)
  diagnose(review, "review-required", "NEW_ACCESS_ACKNOWLEDGEMENT_REQUIRED")
  assert.equal(review.acknowledgements.targetDefaultsRequired, true)
  const invalid = [
    { ...review, findings: review.findings.filter(row => row.code !== "NEW_ACCESS_ACKNOWLEDGEMENT_REQUIRED") },
    { ...review, findings: review.findings.filter(row => row.code !== "TARGET_DEFAULTS_ACKNOWLEDGEMENT_REQUIRED") },
    { ...review, findings: [...review.findings, review.findings[0]!] },
    { ...review, findings: review.findings.map(row => ({ ...row, sourceRef: "role:0" })) },
    { ...review, acknowledgements: { ...review.acknowledgements, newAccessModel: true } },
    { ...review, acknowledgements: { ...review.acknowledgements, targetDefaults: true } },
    { ...review, acknowledgements: { ...review.acknowledgements, targetDefaultsRequired: false } },
  ]
  for (const candidate of invalid) assert.equal(guildTemplateProjectionResultSchema.safeParse(candidate).success, false)
})

test("null nonnullable role and channel values block and missing topic is accounted as a default", () => {
  for (const field of ["permissions", "color", "hoist", "mentionable"]) {
    const result = compileGuildTemplateProjection(fixture([{ ...role(), [field]: null }]))
    diagnose(result, "blocked", "SOURCE_FIELD_UNAVAILABLE")
    assert.equal(accounting(result, "role:0", field).sourceState, "null")
    assert.equal(accounting(result, "role:0", field).disposition, "blocked")
  }
  for (const [source, field] of [["nsfw", "nsfw"], ["rate_limit_per_user", "slowmode"]]) {
    const result = compileGuildTemplateProjection(fixture([role()], [{ ...text(8, "chat", null), [source!]: null }]))
    diagnose(result, "blocked", "SOURCE_FIELD_UNAVAILABLE")
    assert.equal(accounting(result, "channel:0", field!).sourceState, "null")
  }
  const { topic, ...row } = text(8, "chat", null)
  assert.ok(topic)
  const result = compileGuildTemplateProjection(fixture([role()], [row]))
  assert.equal(accounting(result, "channel:0", "topic").disposition, "defaulted")
  assert.equal(accounting(result, "channel:0", "topic").targetDefault, null)
})

test("overwrite counts and unavailable evidence are disclosed without raw metadata", () => {
  const channelWithOverwrites = {
    ...text(), permission_overwrites: [
      { id: 0, type: 0, allow: "0", deny: "1024" },
      { id: 12, type: 1, allow: "0", deny: "2048" },
    ],
    PRIVATE_FIELD: "PRIVATE_FIELD_VALUE",
  }
  const { permission_overwrites, ...without } = text(9, "forum")
  assert.deepEqual(permission_overwrites, [])
  const result = compileGuildTemplateProjection(fixture([role()], [channelWithOverwrites, category(), { ...without, type: 15 }]))
  assert.equal(result.status, "ready")
  assert.equal(accounting(result, "channel:0", "permissionOverwrites").count, 2)
  assert.equal(accounting(result, "channel:2", "permissionOverwrites").sourceState, "missing")
  assert.equal(accounting(result, "channel:2", "forumConfiguration").disposition, "unimported")
  assert.equal(result.sourceCoverage.unknownFieldCount, 1)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|targetSymbol|parentSymbol.*value":|initialOverwrites/u)
})

test("unsupported channel kinds and unknown or Administrator permissions block the whole request", () => {
  for (const type of [2, 5, 13, 16, 999]) {
    diagnose(compileGuildTemplateProjection(fixture([role()], [{ ...text(8, "chat", null), type }])), "blocked", "UNSUPPORTED_CHANNEL_TYPE")
  }
  for (const [permissions, code] of [["8", "ADMINISTRATOR_PERMISSION"], [(1n << 100n).toString(), "UNKNOWN_PERMISSION_BITS"]]) {
    diagnose(compileGuildTemplateProjection(fixture([{ ...role(), permissions }])), "blocked", code!)
  }
})

test("invalid or unsupported selected settings never silently remove their phase", () => {
  for (const [field, settings] of [
    ["verificationLevel", { verification_level: 9 }],
    ["explicitContentFilter", { explicit_content_filter: null }],
    ["systemChannelFlags", { system_channel_flags: "64" }],
    ["afkTimeout", { afk_timeout: 61 }],
    ["systemChannelRef", { system_channel_id: 7 }],
    ["afkChannelRef", { afk_channel_id: 8 }],
    ["defaultMessageNotifications", {}],
  ] as const) {
    const result = compileGuildTemplateProjection({ ...fixture([role()], [text(), category()], settings), settingsFields: [field] })
    diagnose(result, "blocked", "SELECTED_SETTING_UNREPRESENTABLE")
    assert.equal(result.targetKind, "blueprint")
  }
  const result = compileGuildTemplateProjection({ ...fixture([role()], [text(), category()], { system_channel_id: null, system_channel_flags: 0 }), settingsFields: ["systemChannelRef", "systemChannelFlags"] })
  assert.ok(result.status === "ready" && result.targetKind === "blueprint")
  assert.deepEqual(result.request.settings, { systemChannel: null, suppressedSystemNotifications: [] })
})

test("actual planner rejects logical collisions until the caller authors a safe override", () => {
  const input = fixture([role(0, "Support Team"), role(1, "support_team")], [text(), category()])
  diagnose(compileGuildTemplateProjection(input), "blocked", "TARGET_REQUEST_INVALID")
  const result = compileGuildTemplateProjection({ ...input, roles: [{ ref: "role:1" }, { ref: "role:0", name: "Reader" }] })
  assert.ok(result.status === "ready" && result.targetKind === "scaffold")
  assert.deepEqual(result.request.roles.map(item => item.name), ["support_team", "Reader"])
  assert.equal(accounting(result, "role:0", "name").disposition, "authored")
  diagnose(compileGuildTemplateProjection(fixture([role()], [text(8, "Q A"), category(), text(9, "q-a")])), "blocked", "TARGET_REQUEST_INVALID")
})

test("reserved logical role names block the exact source row and allow safe replacement", () => {
  for (const reserved of ["@everyone", "@EVERYONE___", "＠ＥＶＥＲＹＯＮＥ"]) {
    const input = fixture([role(42, reserved), role(0, "Writer")], [])
    const blocked = compileGuildTemplateProjection(input)
    diagnose(blocked, "blocked", "TARGET_ROLE_NAME_RESERVED")
    assert.deepEqual(blocked.findings.map(({ code, sourceRef }) => [code, sourceRef]), [
      ["TARGET_ROLE_NAME_RESERVED", "role:0"],
    ])
    assert.equal(accounting(blocked, "role:0", "name").disposition, "blocked")
    assert.equal(accounting(blocked, "role:0", "name").reasonCode, "TARGET_ROLE_NAME_RESERVED")
    assert.equal(accounting(blocked, "role:1", "name").disposition, "preserved")

    const replacement = compileGuildTemplateProjection({ ...input, roles: [
      { ref: "role:0", name: "Reader" }, { ref: "role:1" },
    ] })
    assert.ok(replacement.status === "ready" && replacement.targetKind === "scaffold")
    assert.deepEqual(replacement.request.roles.map(item => item.name), ["Reader", "Writer"])
    assert.equal(accounting(replacement, "role:0", "name").disposition, "authored")
  }
})

test("a reserved role override blocks its source row without rewriting the retained name state", () => {
  const input = fixture([role(0, "Reader"), role(1, "Writer")], [])
  const blocked = compileGuildTemplateProjection({ ...input, roles: [
    { ref: "role:0" }, { ref: "role:1", name: "＠ＥＶＥＲＹＯＮＥ" },
  ] })
  diagnose(blocked, "blocked", "TARGET_ROLE_NAME_RESERVED")
  assert.deepEqual(blocked.findings.map(({ code, sourceRef }) => [code, sourceRef]), [
    ["TARGET_ROLE_NAME_RESERVED", "role:1"],
  ])
  const name = accounting(blocked, "role:1", "name")
  assert.equal(name.disposition, "blocked")
  assert.equal(name.sourceState, "value")
  assert.equal(name.reasonCode, "TARGET_ROLE_NAME_RESERVED")
})

test("selected source parents must be explicit, selected and rooted categories", () => {
  const { parent_id, ...parentMissing } = text()
  assert.equal(parent_id, 7)
  for (const rows of [
    [parentMissing, category()],
    [text(), category(), category(7, "Another")],
    [text(8, "chat", 99), category()],
    [text(), { ...category(), parent_id: 8 }],
    [text(), text(7, "parent", null)],
    [text(), { ...category(), parent_id: 9 }, category(9, "Grandparent")],
  ]) diagnose(compileGuildTemplateProjection(fixture([role()], rows)), "blocked", "SOURCE_PARENT_UNREPRESENTABLE")
  const input = fixture()
  diagnose(compileGuildTemplateProjection({ ...input, channels: [{ ref: "channel:0" }] }), "blocked", "SOURCE_PARENT_UNREPRESENTABLE")
})

test("source placeholders are local only and ordinal keys preserve selection past ten", () => {
  const channels = [category(0), ...Array.from({ length: 11 }, (_, index) => text(index + 1, `room-${index}`, 0))]
  const input = fixture([role(0)], channels)
  input.channels.reverse()
  const result = compileGuildTemplateProjection(input)
  assert.ok(result.status === "ready" && result.targetKind === "scaffold")
  assert.equal(result.request.channels[0]?.parentKey, "template_channel_011")
  assert.equal(result.canonicalSequence[1]?.sourceRef, "channel:0")
  assert.deepEqual(result.canonicalSequence.slice(-2).map(entry => [entry.sourceRef, entry.key]), [["channel:2", "template_channel_009"], ["channel:1", "template_channel_010"]])
  assert.doesNotMatch(JSON.stringify(result), /"providerSymbol"[^}]*"value":"?0/u)
})

test("resource limits and invalid channel order do not truncate or reparent", () => {
  const tooManyRoles = fixture(Array.from({ length: 11 }, (_, index) => role(index, `Role ${index}`)), [])
  diagnose(compileGuildTemplateProjection(tooManyRoles), "blocked", "TARGET_RESOURCE_LIMIT")
  const tooManyChannels = fixture([], Array.from({ length: 21 }, (_, index) => category(index, `Category ${index}`)))
  diagnose(compileGuildTemplateProjection(tooManyChannels), "blocked", "TARGET_RESOURCE_LIMIT")
  const tooManyCombined = fixture(Array.from({ length: 10 }, (_, index) => role(index, `Role ${index}`)), Array.from({ length: 16 }, (_, index) => category(index, `Category ${index}`)))
  diagnose(compileGuildTemplateProjection(tooManyCombined), "blocked", "TARGET_RESOURCE_LIMIT")
  diagnose(compileGuildTemplateProjection(fixture([role()], [])), "blocked", "TARGET_RESOURCE_LIMIT")
  const input = fixture([role()], [text(), category(), text(9, "root", null)])
  diagnose(compileGuildTemplateProjection({ ...input, channelOrders: [["channel:0", "channel:2"]] }), "blocked", "CHANNEL_ORDER_CROSSES_PARENTS")
  const sameParentMixedFamily = { ...input, channelOrders: [["channel:1", "channel:2"]] }
  diagnose(compileGuildTemplateProjection(sameParentMixedFamily), "blocked", "TARGET_REQUEST_INVALID")
})

test("invalid selections and forged retained coverage fail with one private error", () => {
  const input = fixture()
  for (const patch of [
    { roles: [{ ref: "role:0" }, { ref: "role:0" }] },
    { roles: [{ ref: "channel:0" }] }, { roles: [{ ref: "role:1" }] },
    { channels: [{ ref: "channel:0" }, { ref: "channel:0" }] },
    { roleOrder: ["role:0", "role:0"] },
    { channelOrders: [["channel:0", "channel:1"], ["channel:1", "channel:0"]] },
    { channelOrders: [["channel:0", "channel:2"]] },
    { channelOrders: [] }, { settingsFields: [] }, { roleOrder: [] },
    { settingsFields: ["verificationLevel", "verificationLevel"] },
    { acknowledgeReparenting: true }, { acknowledgeNewAccessModel: false },
    { code: "PRIVATE_UNKNOWN" }, { guildId: "100000000000000001\n" }, { operationKey: "project-selected-layout\n" },
  ]) assert.throws(() => compileGuildTemplateProjection({ ...input, ...patch } as GuildTemplateProjectionInput), INVALID)
  const forged = structuredClone(input)
  forged.snapshot.coverage.roleCount = 50
  assert.throws(() => compileGuildTemplateProjection(forged), INVALID)
  assert.equal(guildTemplateProjectionInputSchema.safeParse({ ...input, roleOrder: [{ ref: "role:0" }] }).success, false)
})

test("known credentials and recognized URLs are withheld or refused across both requests", () => {
  const encoded = fixture([role(0, KNOWN_SECRET)], [text(8, "chat", null)])
  const hidden = compileGuildTemplateProjection(encoded, options)
  diagnose(hidden, "blocked", "SOURCE_FIELD_UNAVAILABLE")
  assert.equal(accounting(hidden, "role:0", "name").sourceState, "withheld")
  const result = compileGuildTemplateProjection({ ...encoded, roles: [{ ref: "role:0", name: "Replacement" }], settingsFields: ["afkChannelRef"], snapshot: fixture([role(0, KNOWN_SECRET)], [text(8, "chat", null)], { afk_channel_id: null }).snapshot }, options)
  assert.ok(result.status === "ready" && result.targetKind === "blueprint")
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/u)
  const hiddenTopic = compileGuildTemplateProjection(fixture([role()], [{ ...text(8, "chat", null), topic: "https://discord.new/unknown-capability" }]), options)
  diagnose(hiddenTopic, "blocked", "SOURCE_FIELD_UNAVAILABLE")
  assert.equal(accounting(hiddenTopic, "channel:0", "topic").sourceState, "withheld")
  for (const patch of [
    { auditReason: KNOWN_SECRET }, { operationKey: KNOWN_SECRET },
    { roles: [{ ref: "role:0", name: KNOWN_SECRET }] },
    { channels: [{ ref: "channel:0", name: "discord.com/template/unknown" }] },
    { auditReason: "https://discord.com/api/v10/guilds/templates/unknown" },
    { auditReason: "mfa.synthetic_credential_1234567890123" },
  ]) assert.throws(() => compileGuildTemplateProjection({ ...fixture(), ...patch }, options), INVALID)
})

test("bounded owned capture rejects hostile input, malformed options and cumulative overflow without invoking callbacks", () => {
  const input = fixture()
  let callbacks = 0
  const getter = { ...input, get auditReason() { callbacks++; throw Error("PRIVATE_GETTER") } }
  const proxy = new Proxy(input, { getPrototypeOf() { callbacks++; throw Error("PRIVATE_PROXY") } })
  const nested = { ...input, roles: [Object.defineProperty({ ref: "role:0" }, "name", { enumerable: true, get() { callbacks++; throw Error("PRIVATE_NESTED") } })] }
  for (const value of [getter, proxy, nested, { ...input, channels: [ , { ref: "channel:0" }] }, Object.create(input)]) {
    assert.throws(() => compileGuildTemplateProjection(value as GuildTemplateProjectionInput), INVALID)
  }
  const optionGetter = { get forbiddenTexts() { callbacks++; throw Error("PRIVATE_OPTION") } }
  for (const value of [optionGetter, new Proxy(options, { getPrototypeOf() { callbacks++; throw Error("PRIVATE_OPTION") } }), { forbiddenTexts: [""] }, { other: KNOWN_SECRET }, { forbiddenTexts: Array(33).fill("denied") }]) {
    assert.throws(() => compileGuildTemplateProjection(input, value as typeof options), INVALID)
  }
  assert.equal(callbacks, 0)
  const chunk = "x".repeat(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.bytes / 16)
  assert.throws(() => captureGuildTemplateProjectionValue(Array(16).fill(chunk)), INVALID)
  assert.throws(() => compileGuildTemplateProjection({ ...input, roles: Array(251).fill({ ref: "role:0" }) }), INVALID)
  assert.equal(JSON.stringify(captureGuildTemplateProjectionValue({ own: "value" })), '{"own":"value"}')
})

test("the strict result couples request, preview, status and target planner and rejects additional fields", () => {
  const scaffold = compileGuildTemplateProjection(fixture())
  const blueprint = compileGuildTemplateProjection({ ...fixture([role()], [text(), category()], { verification_level: 1 }), settingsFields: ["verificationLevel"] })
  for (const candidate of [
    { ...scaffold, targetKind: "blueprint" },
    { ...scaffold, request: { ...scaffold.request, stepLimit: 1 } },
    { ...scaffold, status: "blocked" },
    { ...scaffold, nextTool: null },
    { ...scaffold, canonicalSequence: [...scaffold.canonicalSequence].reverse() },
    { ...scaffold, bindings: scaffold.bindings.map(binding => ({ ...binding, sourceRef: "role:1" })) },
    { ...scaffold, blueprintPreview: blueprint.blueprintPreview },
    { ...blueprint, nextTool: "plan_guild_scaffold" },
    { ...blueprint, blueprintPreview: null },
    { ...blueprint, request: scaffold.request },
    { ...blueprint, request: { ...blueprint.request, guildId: "100000000000000002" } },
    { ...blueprint, request: { ...blueprint.request, operationKey: "another-operation-key" } },
    { ...blueprint, request: { ...blueprint.request, settings: {} } },
    { ...blueprint, authority: { ...blueprint.authority, discordContacted: true } },
  ]) assert.equal(guildTemplateProjectionResultSchema.safeParse(candidate).success, false)
})

test("admitted withheld nonnullable scalars retain their withheld state and block every target family", () => {
  for (const [resource, fields] of [
    ["roles", ["permissions", "color", "hoist", "mentionable"]],
    ["channels", ["nsfw", "slowmode", "topic"]],
  ] as const) {
    for (const field of fields) {
      const input = fixture()
      const group = input.snapshot.graph[resource]
      assert.ok(group.state === "value")
      Reflect.set(group.value[0]!, field, { state: "withheld" })
      input.snapshot.coverage.withheldFieldCount++
      for (const reason of ["TEXT_WITHHELD", resource === "roles" ? "ROLE_FIELDS_UNAVAILABLE" : "CHANNEL_FIELDS_UNAVAILABLE"] as const) {
        if (!input.snapshot.coverage.reasonCodes.includes(reason)) input.snapshot.coverage.reasonCodes.push(reason)
      }
      input.snapshot.coverage.reasonCodes.sort()
      const result = compileGuildTemplateProjection(input)
      diagnose(result, "blocked", "SOURCE_FIELD_UNAVAILABLE")
      const row = accounting(result, resource === "roles" ? "role:0" : "channel:0", field)
      assert.equal(row.sourceState, "withheld")
      assert.equal(row.disposition, "blocked")
    }
  }
})

test("a full graph preserves the complete over-limit diagnosis for the transport budget check", () => {
  const input = fixture(
    Array.from({ length: 250 }, (_, index) => role(index, `Role ${index}`)),
    Array.from({ length: 500 }, (_, index) => ({ ...text(index, `room-${index}`, null), type: 15 })),
  )
  const result = compileGuildTemplateProjection(input)
  diagnose(result, "blocked", "TARGET_RESOURCE_LIMIT")
  assert.equal(result.summary.selectedRoles, 250)
  assert.equal(result.summary.selectedChannels, 500)
  assert.equal(result.bindings.at(-1)?.key, "template_channel_499")
  assert.equal(result.fieldAccounting.filter(row => row.field === "forumConfiguration").length, 500)
  const bytes = Buffer.byteLength(JSON.stringify(result))
  assert.ok(bytes > 65_536)
  assert.ok(bytes < PUBLIC_TEMPLATE_ANALYSIS_LIMITS.bytes)
})

test("an explicit complete role-only selection requires no target-default acknowledgement", () => {
  const { acknowledgeTargetDefaults, ...input } = fixture([role(), role(1, "Writer")], [])
  assert.equal(acknowledgeTargetDefaults, true)
  const result = compileGuildTemplateProjection(input)
  assert.ok(result.status === "ready" && result.targetKind === "scaffold")
  assert.equal(result.acknowledgements.targetDefaultsRequired, false)
  assert.equal(result.fieldAccounting.some(row => row.disposition === "defaulted"), false)
})

test("production compilation is deterministic and does not consult files or network", () => {
  const originalFetch = globalThis.fetch
  const originalReadFile = fs.readFile
  const originalReadFileSync = fs.readFileSync
  const originalReadFilePromise = fsPromises.readFile
  let sideEffects = 0
  function tripwire(): never { sideEffects++; throw Error("Unexpected external compiler access") }
  const input = fixture()
  try {
    globalThis.fetch = tripwire
    fs.readFile = Object.assign(tripwire, { __promisify__: tripwire })
    fs.readFileSync = tripwire
    fsPromises.readFile = tripwire
    syncBuiltinESMExports()
    const first = compileGuildTemplateProjection(input)
    assert.equal(first.status, "ready")
    assert.deepEqual(compileGuildTemplateProjection(input), first)
  } finally {
    globalThis.fetch = originalFetch
    fs.readFile = originalReadFile
    fs.readFileSync = originalReadFileSync
    fsPromises.readFile = originalReadFilePromise
    syncBuiltinESMExports()
  }
  assert.equal(sideEffects, 0)
})
