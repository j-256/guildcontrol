import assert from "node:assert/strict"
import test from "node:test"
import { projectPublicGuildTemplate, compareGuildTemplateStructures, capturePublicTemplateValue, publicGuildTemplateAnalysisSchema, publicTemplateComparisonInputSchema, publicTemplateComparisonResultSchema, PUBLIC_TEMPLATE_ANALYSIS_LIMITS, type PublicTemplateField } from "../src/public-template-analysis.js"

const originalFetch = globalThis.fetch
let globalCalls = 0
test.before(() => { globalThis.fetch = (async () => { globalCalls++; throw Error("Global network forbidden in pure graph tests") }) as typeof fetch })
test.after(() => { globalThis.fetch = originalFetch; assert.equal(globalCalls, 0) })

function data<T>(field: PublicTemplateField<T>): T { assert.equal(field.state, "value"); return (field as { state: "value"; value: T }).value }
function role(id: number | string = 0, name = "Analysis role", permissions: number | string = "0") { return { id, name, permissions, color: 0, hoist: false, mentionable: false } }
function channel(id: number | string = 0, name = "analysis-channel", parent: number | string | null = null, type = 0) { return { id, name, type, parent_id: parent, position: 0, permission_overwrites: [] as unknown[] } }
function raw(roles: unknown[] = [role()], channels: unknown[] = [channel()]) { return { code: "PRIVATE_CALL_CODE", is_dirty: null, usage_count: 0, serialized_source_guild: { roles, channels, afk_channel_id: null, system_channel_id: null, verification_level: 0 } } }
function snapshot(roles: unknown[] = [role()], channels: unknown[] = [channel()]) { return projectPublicGuildTemplate(raw(roles, channels)) }
function comparison(left: ReturnType<typeof snapshot>, right: ReturnType<typeof snapshot>, extra: Record<string, unknown> = {}) { return compareGuildTemplateStructures({ left: { kind: "analysis", snapshot: left }, right: { kind: "analysis", snapshot: right }, ...extra }) }

test("public template placeholders and field states preserve zero without live identity or invented metadata", () => {
  const result = snapshot(), roles = data(result.graph.roles), channels = data(result.graph.channels)
  assert.equal(result.kind, "public-guild-template-analysis"); assert.equal(result.provenance.liveAuthority, false)
  assert.equal(data(roles[0]!.providerSymbol), 0); assert.equal(data(roles[0]!.permissions), "0")
  assert.equal(roles[0]!.ref, "role:0"); assert.equal(roles[0]!.position.state, "missing"); assert.equal(roles[0]!.managed.state, "missing")
  assert.equal(channels[0]!.parentSymbol.state, "null"); assert.equal(data(channels[0]!.position), 0)
  assert.equal(result.metadata.dirty.state, "null"); assert.equal(data(result.metadata.usageCount), 0)
  assert.equal(result.graph.settings.preferredLocale.state, "missing")
  assert.equal(publicGuildTemplateAnalysisSchema.safeParse(result).success, true)
  assert.equal(result.findings.some(row => row.code.includes("EVERYONE")), false)
})

test("public template masks retain exact future bits and reject unsafe or invalid scalar contracts", () => {
  const future = (1n << 100n).toString(), result = snapshot([role(0, "Future", future)])
  assert.equal(data(data(result.graph.roles)[0]!.permissions), future)
  assert.ok(result.findings.some(row => row.code === "UNKNOWN_PERMISSION_BITS"))
  assert.equal(data(data(snapshot([role(0, "Padded", "0008")]).graph.roles)[0]!.permissions), "8")
  for (const permissions of [9007199254740992, -1, 0.5, "-1", "1e9", "", {}, NaN]) assert.throws(() => snapshot([role(0, "Invalid", permissions as never)]), /Public template analysis/u)
  for (const patch of [{ type: 0.5 }, { position: -1 }, { nsfw: "false" }, { bitrate: Infinity }]) assert.throws(() => snapshot([role()], [{ ...channel(), ...patch }]))
})

test("public template topology retains duplicate symbols, dangling references, cycles and unsupported types", () => {
  const a = channel(0, "a", 1), b = channel(1, "b", 0), missing = channel(2, "missing", 99, 999)
  missing.permission_overwrites = [{ id: 999, type: 0, allow: "0", deny: "0" }]
  const result = snapshot([role(0, "one"), role(0, "two", "8")], [a, b, missing])
  for (const code of ["DUPLICATE_ROLE_SYMBOL", "DANGLING_PARENT_REFERENCE", "CYCLIC_CHANNEL_PARENTS", "UNSUPPORTED_CHANNEL_TYPE", "DANGLING_OVERWRITE_ROLE", "ELEVATED_ROLE_PERMISSIONS"]) assert.ok(result.findings.some(row => row.code === code), code)
  assert.equal(data(result.graph.roles).length, 2); assert.equal(data(result.graph.channels).length, 3)
  assert.equal(data(data(result.graph.channels)[2]!.type), 999)
  assert.ok(result.findings.every(row => !JSON.stringify(row).includes("missing")))
})

test("public template absent families, explicit null and empty arrays remain distinct", () => {
  const missing = projectPublicGuildTemplate({ serialized_source_guild: {} }), nulls = projectPublicGuildTemplate({ serialized_source_guild: { roles: null, channels: null } }), empty = snapshot([], [])
  assert.equal(missing.graph.roles.state, "missing"); assert.equal(nulls.graph.roles.state, "null"); assert.equal(data(empty.graph.roles).length, 0)
  assert.equal(projectPublicGuildTemplate({ serialized_source_guild: null }).coverage.sourceGuildState, "null")
  assert.equal(projectPublicGuildTemplate({}).coverage.sourceGuildState, "missing")
})

test("public template text is withheld across every modeled text family without echoing profiles, codes or unknown fields", () => {
  const result = projectPublicGuildTemplate({ ...raw([role(0, "has SECRET_TOKEN"), role(1, "https://discord.new/UNKNOWN_CODE")], [{ ...channel(0, "PRIVATE_CALL_CODE"), topic: "ordinary SECRET_TOKEN topic" }]), creator: { username: "PRIVATE_PROFILE" }, PRIVATE_UNKNOWN_FIELD: "PRIVATE_UNKNOWN_VALUE", serialized_source_guild: { ...raw().serialized_source_guild, roles: [role(0, "has SECRET_TOKEN")], channels: [{ ...channel(0, "PRIVATE_CALL_CODE"), topic: "https://discord.com/template/UNKNOWN_CODE" }], preferred_locale: "SECRET_TOKEN" } }, { forbiddenTexts: ["SECRET_TOKEN", "PRIVATE_CALL_CODE"] })
  const r = data(result.graph.roles)[0]!, c = data(result.graph.channels)[0]!
  assert.equal(r.name.state, "withheld"); assert.equal(c.name.state, "withheld"); assert.equal(c.topic.state, "withheld"); assert.equal(result.graph.settings.preferredLocale.state, "withheld")
  assert.doesNotMatch(JSON.stringify(result), /SECRET_TOKEN|PRIVATE_CALL_CODE|PRIVATE_PROFILE|PRIVATE_UNKNOWN_FIELD|PRIVATE_UNKNOWN_VALUE|UNKNOWN_CODE/u)
  assert.ok(result.coverage.unknownFieldCount > 0)
  assert.equal(data(data(snapshot([role(0, "An unknowable bare code")]).graph.roles)[0]!.name), "An unknowable bare code")
})

test("public template complete inventory and aggregate overwrite bounds reject whole overflow", () => {
  const roles = Array.from({ length: 250 }, (_, i) => role(i, `Role ${i}`)), channels = Array.from({ length: 500 }, (_, i) => channel(i, `channel-${i}`))
  for (let i = 0; i < 20; i++) channels[i]!.permission_overwrites = Array.from({ length: 500 }, (_, id) => ({ id, type: 1, allow: "0", deny: "0" }))
  const result = snapshot(roles, channels)
  assert.equal(data(result.graph.roles).length, 250); assert.equal(data(result.graph.channels).length, 500); assert.equal(result.coverage.overwriteCount, 10000)
  assert.throws(() => snapshot([...roles, role(999)], [])); assert.throws(() => snapshot([], [...channels, channel(999)]))
  channels[20]!.permission_overwrites.push({ id: 1, type: 1, allow: "0", deny: "0" }); assert.throws(() => snapshot(roles, channels))
  assert.throws(() => projectPublicGuildTemplate({ padding: "x".repeat(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.sourceBytes) }))
})

test("public template owned capture refuses hostile graph controls without callbacks or private exceptions", () => {
  let callbacks = 0
  const getter = { ...raw(), get serialized_source_guild() { callbacks++; throw Error("PRIVATE_GETTER") } }
  const proxy = new Proxy(raw(), { getPrototypeOf() { callbacks++; throw Error("PRIVATE_PROXY") } })
  const nested = raw(); nested.serialized_source_guild.roles = [Object.defineProperty(role(), "name", { enumerable: true, get() { callbacks++; throw Error("PRIVATE_GETTER") } })]
  for (const value of [getter, proxy, nested, { roles: new Array(2) }]) assert.throws(() => projectPublicGuildTemplate(value), error => { assert.doesNotMatch(String(error), /PRIVATE_GETTER|PRIVATE_PROXY/u); return true })
  Object.defineProperty(Object.prototype, "toJSON", { configurable: true, get() { callbacks++; throw Error("PRIVATE_JSON") } })
  try { assert.throws(() => capturePublicTemplateValue(raw())) } finally { Reflect.deleteProperty(Object.prototype, "toJSON") }
  assert.equal(callbacks, 0)
})

test("template comparison never matches cross-snapshot symbols or indices and never returns compared values", () => {
  const left = snapshot([role(0, "Alpha", "8"), role(1, "Beta", "0")], []), right = snapshot([role(0, "Beta", "0"), role(1, "Alpha", "16")], [])
  const result = comparison(left, right)
  assert.deepEqual(result.roles.matched, [{ leftRef: "role:0", rightRef: "role:1", via: "unique-label" }, { leftRef: "role:1", rightRef: "role:0", via: "unique-label" }])
  assert.ok(result.differences.some(row => row.field === "permissions" && row.leftState === "value" && row.rightState === "value"))
  assert.doesNotMatch(JSON.stringify(result), /Alpha|Beta|"8"|"16"|serialized_source_guild/u)
  assert.equal(publicTemplateComparisonResultSchema.safeParse(result).success, true)
})

test("template comparison honors explicit one-to-one refs and qualified typed parent paths", () => {
  const left = snapshot([role(0, "Same"), role(1, "Same")], [channel(0, "Parent", null, 4), channel(1, "child", 0)]), right = snapshot([role(9, "Same"), role(8, "Same")], [channel(6, "Parent", null, 4), channel(7, "child", 6)])
  assert.equal(comparison(left, right).roles.matched.length, 0)
  assert.equal(comparison(left, right).channels.matched.length, 2)
  const explicit = comparison(left, right, { roleMappings: [{ leftRef: "role:0", rightRef: "role:1" }] })
  assert.equal(explicit.roles.matched[0]!.via, "explicit")
  for (const roleMappings of [[{ leftRef: "role:0", rightRef: "role:0" }, { leftRef: "role:0", rightRef: "role:1" }], [{ leftRef: "role:0", rightRef: "role:9" }], [{ leftRef: "channel:0", rightRef: "role:0" }]]) assert.throws(() => comparison(left, right, { roleMappings }))
  const corrupt = structuredClone(left); data(corrupt.graph.roles)[0]!.ref = "role:9"; assert.throws(() => comparison(corrupt, right))
  assert.equal(publicTemplateComparisonInputSchema.safeParse({ left: { kind: "analysis", snapshot: left }, right: { kind: "analysis", snapshot: right }, raw: "PRIVATE" }).success, false)
})

function capture() {
  return { applicationId: "900000000000000001", botId: "900000000000000002", guildId: "100000000000000001", captureWindow: { completedAt: "2026-11-24T00:00:00.000Z", passes: 2, startedAt: "2026-11-24T00:00:00.000Z", stable: true }, limitations: { atomicSnapshot: false, completeBackup: false, crossGuildPortable: false, messageRecovery: false, originalIdRestoration: false, rollback: false }, operationKeyHash: `sha256:${"a".repeat(64)}`, privacy: { activityPersistence: "none", attachments: "not-read", autoModerationExecutionEvents: "not-read", components: "not-read", memberProfiles: "connector-bot-identity-only", messageContent: "not-read", rawPayloads: "omitted", recoveryAttestations: "transient-process-bound", returnedText: "transient-caller-retained", serverPersistence: "none", webhooks: "not-read" }, schemaVersion: 1, freshPlanRequired: true, status: "review-required", blockers: [], blueprint: { auditReason: "PRIVATE_REASON", guildId: "100000000000000001", operationKey: "private-capture-operation", scaffold: { roles: [{ key: "role", name: "Analysis role" }], channels: [{ key: "category", kind: "category", name: "Analysis category" }] }, profile: { name: "PRIVATE_CAPTURE_NAME" } }, captureDigest: `sha256:${"b".repeat(64)}`, coverage: { autoModerationRules: { captured: 0, returned: 0, visibility: "connector-visible" }, channels: { captured: 1, returned: 5, visibility: "discord-and-policy-bounded" }, community: { captured: false, evidence: "unavailable", liveEnabled: null }, domains: ["structure", "profile", "settings", "community", "welcome-screen", "onboarding", "auto-moderation"], exactChannelReferences: 0, exactRoleReferences: 0, roles: { captured: 1, returned: 3 } }, omissions: [{ code: "ROLE_ADMINISTRATOR_OMITTED", message: "PRIVATE_OMISSION_TEXT", resourceId: "200000000000000001", resourceType: "role" }], recoveryBindings: [], nextAction: "review-or-edit-omissions-before-plan", plannerReady: true }
}

test("template comparison adapts actual ready capture contracts while retaining omissions and no execution metadata", () => {
  const result = compareGuildTemplateStructures({ left: { kind: "analysis", snapshot: snapshot() }, right: { kind: "guild-blueprint-capture", capture: capture() } })
  assert.equal(result.provenance.right, "caller-retained-blueprint-capture")
  assert.ok(result.coverage.right.reasonCodes.includes("ROLE_ADMINISTRATOR_OMITTED"))
  assert.ok(result.coverage.unavailableFields > 0)
  assert.ok(result.differences.some(row => row.field === "permissions" && row.rightState === "missing"))
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|private-capture-operation|auditReason|operationKeyHash|recoveryBindings|Analysis role/u)
  assert.throws(() => compareGuildTemplateStructures({ left: { kind: "guild-blueprint-capture", capture: { ...capture(), status: "blocked", plannerReady: false } }, right: { kind: "analysis", snapshot: snapshot() } }))
})

test("public template provider symbols admit only exact numeric placeholders without unsafe identity text", () => {
  for (const id of ["private-code-label", "https://discord.new/private", "01", "-1", "1e3", "", 9007199254740992, -1, 0.5]) assert.throws(() => snapshot([role(id as never)]))
  const huge = "18446744073709551616000000000000000000"
  assert.equal(data(data(snapshot([role(huge)]).graph.roles)[0]!.providerSymbol), huge)
  assert.equal(data(data(snapshot([role("0")]).graph.roles)[0]!.providerSymbol), "0")
})

test("template comparison uses mapped topology and role overwrites instead of cross-snapshot symbol values", () => {
  const leftChild = channel(3, "child", 2), rightChild = channel(90, "child", 91)
  leftChild.permission_overwrites = [{ id: 0, type: 0, allow: "1024", deny: "0" }, { id: 1, type: 0, allow: "2048", deny: "0" }]
  rightChild.permission_overwrites = [{ id: 17, type: 0, allow: "2048", deny: "0" }, { id: 19, type: 0, allow: "1024", deny: "0" }]
  const leftRaw = raw([role(0, "Alpha", "8"), role(1, "Beta", "16")], [channel(2, "Parent", null, 4), leftChild]), rightRaw = raw([role(17, "Beta", "16"), role(19, "Alpha", "8")], [rightChild, channel(91, "Parent", null, 4)])
  Object.assign(leftRaw.serialized_source_guild, { afk_channel_id: 3, system_channel_id: 2 }); Object.assign(rightRaw.serialized_source_guild, { afk_channel_id: 90, system_channel_id: 91 })
  const result = comparison(projectPublicGuildTemplate(leftRaw), projectPublicGuildTemplate(rightRaw))
  assert.equal(result.channels.matched.length, 2)
  assert.deepEqual(result.differences, [])
})

test("template comparison retains actual capture parent keys as local topology without provider identity", () => {
  const retained = capture()
  retained.blueprint.scaffold.channels.push({ key: "child", kind: "text", name: "analysis-child", parentKey: "category" } as never)
  retained.coverage.channels.captured = 2
  const left = snapshot([role(0, "Analysis role")], [channel(9, "analysis-child", 8), channel(8, "Analysis category", null, 4)])
  const result = compareGuildTemplateStructures({ left: { kind: "analysis", snapshot: left }, right: { kind: "guild-blueprint-capture", capture: retained } })
  assert.deepEqual(result.channels.matched.map(pair => [pair.leftRef, pair.rightRef]), [["channel:0", "channel:1"], ["channel:1", "channel:0"]])
  assert.equal(result.differences.some(row => row.field === "parentRef"), false)
  assert.ok(result.coverage.right.reasonCodes.includes("ROLE_ADMINISTRATOR_OMITTED"))
})

test("review R1 typed paths intern bounded parent IDs and charge admission bytes before serialization", () => {
  const chain = (length: number) => snapshot([], Array.from({ length }, (_, index) => channel(index, `bounded-${index}`, index === 0 ? null : index - 1, 4)))
  const short = chain(8), stringify = JSON.stringify
  let recursiveParents = 0, serializations = 0
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
    serializations++
    const value = args[0]
    if (Array.isArray(value) && value.length === 3 && typeof value[0] === "string" && typeof value[1] === "number" && typeof value[2] === "string") recursiveParents++
    return Reflect.apply(stringify, JSON, args)
  }) as typeof JSON.stringify
  try { comparison(short, short) } finally { JSON.stringify = stringify }
  assert.equal(recursiveParents, 0)
  assert.equal(comparison(chain(80), chain(80)).channels.matched.length, 80)
  serializations = 0
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => { serializations++; return Reflect.apply(stringify, JSON, args) }) as typeof JSON.stringify
  try {
    assert.throws(() => projectPublicGuildTemplate({ padding: "x".repeat(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.sourceBytes) }))
    assert.throws(() => projectPublicGuildTemplate({ ["k".repeat(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.sourceBytes)]: 0 }))
    assert.throws(() => projectPublicGuildTemplate({ left: "x".repeat(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.sourceBytes / 2), right: "x".repeat(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.sourceBytes / 2) }))
  } finally { JSON.stringify = stringify }
  assert.equal(serializations, 0)
})

async function actualReadyCapture() {
  const { readFile } = await import("node:fs/promises"), { stripTypeScriptTypes } = await import("node:module")
  const source = await readFile(new URL("./guild-blueprint-capture-service.test.ts", import.meta.url), "utf8")
  const helpers = source.split("\ntest(")[0]! + "\nexport { capturePass, fixture, request, APPLICATION_ID, BOT_ID };"
  const text = stripTypeScriptTypes(helpers).replaceAll('"../src/', '"' + new URL("../src/", import.meta.url).href).replaceAll('.js"', '.ts"')
  const module = await import("data:text/javascript;base64," + Buffer.from(text).toString("base64"))
  const pass = module.capturePass(), { service } = module.fixture([pass, pass])
  return service.capture(module.APPLICATION_ID, module.BOT_ID, module.request())
}

test("review R2 actual generated ready captures retain known numeric settings and local system-channel identity", async () => {
  const retained = await actualReadyCapture()
  assert.equal(retained.status, "ready")
  const side = { kind: "guild-blueprint-capture" as const, capture: retained }, result = compareGuildTemplateStructures({ left: side, right: side })
  assert.deepEqual(result.differences, [])
  const known = projectPublicGuildTemplate({ serialized_source_guild: { verification_level: 0, default_message_notifications: 0, explicit_content_filter: 0 } })
  assert.equal(known.findings.some(row => row.code === "UNKNOWN_SETTING_VALUE"), false)
  const publicSettings = raw([role()], [channel(5, "Analysis category", null, 0)])
  Object.assign(publicSettings.serialized_source_guild, { afk_timeout: 300, verification_level: 2, default_message_notifications: 1, explicit_content_filter: 2, system_channel_flags: 5, system_channel_id: 5 })
  const selected = capture()
  selected.blueprint.scaffold.channels[0]!.kind = "text"
  Object.assign(selected.blueprint, { settings: { afkTimeoutSeconds: 300, verificationLevel: "medium", defaultMessageNotifications: "only-mentions", explicitContentFilter: "all-members", suppressedSystemNotifications: ["join-notifications", "guild-reminders"], systemChannel: { kind: "scaffold", key: "category" } } })
  const converted = compareGuildTemplateStructures({ left: { kind: "analysis", snapshot: projectPublicGuildTemplate(publicSettings) }, right: { kind: "guild-blueprint-capture", capture: selected } })
  assert.equal(converted.differences.some(row => ["afkTimeout", "verificationLevel", "defaultMessageNotifications", "explicitContentFilter", "systemChannelFlags", "systemChannelRef"].includes(row.field)), false)
})

test("review R4 public snapshot coverage and provenance cannot forge source facts or collapse unavailable families", () => {
  const original = snapshot([], [])
  for (const patch of [{ sourceRoleCount: 625 }, { sourceChannelCount: 625 }, { sourceGuildState: "missing" }, { reasonCodes: ["CAPTURE_PROJECTION_LOSS"] }, { withheldFieldCount: 99 }]) {
    const forged = structuredClone(original); Object.assign(forged.coverage, patch)
    assert.throws(() => comparison(forged, original))
  }
  const internal = structuredClone(original); Object.assign(internal.provenance, { kind: "caller-retained-blueprint-capture" })
  assert.throws(() => comparison(internal, original))
  const missing = projectPublicGuildTemplate({ serialized_source_guild: {} }), nulls = projectPublicGuildTemplate({ serialized_source_guild: { roles: null, channels: null } }), compared = comparison(missing, nulls)
  assert.equal(compared.coverage.left.roleState, "missing"); assert.equal(compared.coverage.right.roleState, "null")
  assert.equal(compared.coverage.left.channelState, "missing"); assert.equal(compared.coverage.right.channelState, "null")
})

test("review R5 unresolved references count actual evidence independently of ambiguous label matches", () => {
  const dangling = raw([], []); Object.assign(dangling.serialized_source_guild, { system_channel_id: 99 })
  const d = projectPublicGuildTemplate(dangling)
  assert.ok(d.findings.some(row => row.code === "DANGLING_SETTING_REFERENCE"))
  assert.equal(comparison(d, d).coverage.unresolvedReferences, 2)
  const ambiguous = raw([], [channel(7, "one"), channel(7, "two")]); Object.assign(ambiguous.serialized_source_guild, { system_channel_id: 7 })
  const a = projectPublicGuildTemplate(ambiguous)
  assert.ok(a.findings.some(row => row.code === "AMBIGUOUS_SETTING_REFERENCE"))
  assert.equal(a.findings.some(row => row.code === "DANGLING_SETTING_REFERENCE"), false)
  assert.equal(comparison(a, a).coverage.unresolvedReferences, 2)
  const opaque = channel(); opaque.permission_overwrites = [{ id: 0, type: 1, allow: "0", deny: "0" }]
  const o = snapshot([], [opaque]); assert.equal(comparison(o, o).coverage.unresolvedReferences, 2)
  const mapped = channel(); mapped.permission_overwrites = [{ id: 0, type: 0, allow: "0", deny: "0" }]
  assert.equal(comparison(snapshot([role(0, "one")], [mapped]), snapshot([role(0, "two")], [mapped])).coverage.unresolvedReferences, 2)
})

test("retained template admission exports the same strict source-coverage and topology contract",async()=>{
  const api=await import("../src/public-template-analysis.js")
  assert.equal(typeof api.captureRetainedPublicTemplateAnalysis,"function")
  const original=snapshot()
  assert.deepEqual(api.captureRetainedPublicTemplateAnalysis(original),original)
  const forged=structuredClone(original);forged.coverage.roleCount=99
  assert.throws(()=>api.captureRetainedPublicTemplateAnalysis(forged),/invalid or unavailable/u)
  assert.throws(()=>api.captureRetainedPublicTemplateAnalysis({...original,provenance:{kind:"caller-retained-blueprint-capture",liveAuthority:false}}),/invalid or unavailable/u)
})

test("retained template admission withholds known text without mutating the caller snapshot",async()=>{
  const api=await import("../src/public-template-analysis.js")
  assert.equal(typeof api.captureRetainedPublicTemplateAnalysis,"function")
  const privateText="synthetic-retained-admission-token",original=snapshot([role(0,privateText)])
  const result=api.captureRetainedPublicTemplateAnalysis(original,{forbiddenTexts:[privateText]})
  assert.equal(data(result.graph.roles)[0]!.name.state,"withheld")
  assert.equal(data(data(original.graph.roles)[0]!.name),privateText)
  assert.doesNotMatch(JSON.stringify(result),new RegExp(privateText))
  let callbacks=0
  const options=Object.defineProperty({},"forbiddenTexts",{enumerable:true,get(){callbacks++;throw Error(privateText)}})
  assert.throws(()=>api.captureRetainedPublicTemplateAnalysis(original,options))
  assert.equal(callbacks,0)
})
