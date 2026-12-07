import { types } from "node:util"
import { z } from "zod"
import { DISCORD_CHANNEL_TYPES, GUILD_AFK_TIMEOUT_SECONDS, GUILD_DEFAULT_MESSAGE_NOTIFICATIONS, GUILD_EXPLICIT_CONTENT_FILTERS, GUILD_VERIFICATION_LEVELS, GUILD_SYSTEM_CHANNEL_KNOWN_FLAG_MASK } from "./constants.js"
import { DISCORD_PERMISSIONS } from "./permissions.js"
import { normalizeGuildBlueprintRequest, type GuildBlueprintRequest } from "./guild-blueprint-service.js"

export const PUBLIC_TEMPLATE_ANALYSIS_LIMITS = Object.freeze({ roles: 250, channels: 500, overwrites: 10000, sourceBytes: 1048576, bytes: 8388608, nodes: 500000, depth: 32, keys: 128, array: 25000, nameCharacters: 100, topicCharacters: 4096, symbolCharacters: 128, maskCharacters: 1024, forbiddenTexts: 32, forbiddenTextCharacters: 4096, findingCharacters: 512, findings: 24000, differences: 16000, pathEntries: 1000, pathBytes: 1048576 })
export type PublicTemplateField<T> = { state: "missing" } | { state: "null" } | { state: "withheld" } | { state: "value"; value: T }
const STATES = ["missing", "null", "value", "withheld"] as const
const ROLE_FIELDS = ["providerSymbol", "name", "permissions", "color", "hoist", "mentionable", "position", "managed"] as const
const CHANNEL_FIELDS = ["providerSymbol", "name", "type", "parentSymbol", "parentRef", "position", "topic", "nsfw", "bitrate", "userLimit", "slowmode", "permissionOverwrites"] as const
const SETTING_FIELDS = ["afkChannelSymbol", "afkChannelRef", "afkTimeout", "defaultMessageNotifications", "explicitContentFilter", "preferredLocale", "systemChannelSymbol", "systemChannelRef", "systemChannelFlags", "verificationLevel"] as const
const FIELDS = [...ROLE_FIELDS, ...CHANNEL_FIELDS, ...SETTING_FIELDS, "dirty", "usageCount"] as const
export const PUBLIC_TEMPLATE_FINDING_TEXT = Object.freeze({
  ELEVATED_ROLE_PERMISSIONS: ["A reported role contains elevated permission bits", "Review the reported role; template data does not prove member access"],
  UNKNOWN_PERMISSION_BITS: ["Reported permission bits include unmodeled flags", "Retain the exact mask and qualify unmodeled behavior"],
  UNSUPPORTED_CHANNEL_TYPE: ["A channel type is unsupported by this analysis", "Retain it as opaque structure rather than assume ordinary channel behavior"],
  UNSUPPORTED_OVERWRITE_TYPE: ["An overwrite target type is unsupported", "Do not infer role or member identity from this target"],
  DUPLICATE_ROLE_SYMBOL: ["Multiple roles report the same symbol", "Use local references and do not merge ambiguous symbols"],
  DUPLICATE_CHANNEL_SYMBOL: ["Multiple channels report the same symbol", "Use local references and explicitly resolve ambiguous parents"],
  DANGLING_PARENT_REFERENCE: ["A parent symbol has no reported channel", "Treat the parent relationship as unresolved"],
  AMBIGUOUS_PARENT_REFERENCE: ["A parent symbol names multiple channels", "Resolve the relationship without choosing an arbitrary channel"],
  CYCLIC_CHANNEL_PARENTS: ["Reported channel parent references contain a cycle", "Review the reported topology without interpreting it as live structure"],
  DANGLING_OVERWRITE_ROLE: ["A role overwrite symbol has no reported role", "Treat the referenced role as unresolved"],
  AMBIGUOUS_OVERWRITE_ROLE: ["A role overwrite symbol names multiple roles", "Do not choose one role by array order"],
  DANGLING_SETTING_REFERENCE: ["A setting symbol has no reported channel", "Treat the setting reference as unresolved"],
  AMBIGUOUS_SETTING_REFERENCE: ["A setting symbol names multiple channels", "Resolve the setting without choosing an arbitrary channel"],
  DIRTY_TEMPLATE: ["The provider reports an unsynchronized template", "Review the retained snapshot rather than assume current guild state"],
  UNKNOWN_SETTING_VALUE: ["A reported setting has an unmodeled value", "Retain the reported scalar without assuming its meaning"],
  COMPARISON_AMBIGUOUS: ["Retained labels or parent paths do not uniquely identify a match", "Use an explicit one-to-one local-reference mapping"],
  CAPTURE_PROJECTION_LOSS: ["A retained capture omits structural evidence", "Compare only reported fields and retain the capture omission codes"],
} as const)
const CODES = Object.keys(PUBLIC_TEMPLATE_FINDING_TEXT) as [keyof typeof PUBLIC_TEMPLATE_FINDING_TEXT, ...(keyof typeof PUBLIC_TEMPLATE_FINDING_TEXT)[]]
const CAPTURE_CODES = ["AUTOMOD_UNKNOWN_EVIDENCE", "BLUEPRINT_RESOURCE_LIMIT", "BLUEPRINT_VALIDATION_FAILED", "CAPTURE_CHANGED", "CHANNEL_AMBIGUOUS_NAME", "CHANNEL_FORUM_CONFIGURATION_OMITTED", "CHANNEL_ORDER_OMITTED", "CHANNEL_PARENT_OMITTED", "CHANNEL_PERMISSION_OVERWRITES_OMITTED", "CHANNEL_UNREPRESENTABLE", "CHANNEL_UNSUPPORTED_TYPE", "CHANNEL_UNKNOWN_EVIDENCE", "COMMUNITY_EVIDENCE_OMITTED", "CHANNEL_REFERENCE_UNRESOLVED", "EXACT_CHANNEL_REFERENCE_RETAINED", "EXACT_ROLE_REFERENCE_RETAINED", "ONBOARDING_UNKNOWN_EVIDENCE", "ONBOARDING_UNKNOWN_ENUM", "ROLE_ADMINISTRATOR_OMITTED", "ROLE_AMBIGUOUS_NAME", "ROLE_COSMETICS_OMITTED", "ROLE_MANAGED_OMITTED", "ROLE_ORDER_OMITTED", "ROLE_UNREPRESENTABLE", "ROLE_REFERENCE_UNRESOLVED", "ROLE_UNKNOWN_EVIDENCE", "ROLE_UNKNOWN_PERMISSION_BITS", "SCAFFOLD_BELOW_MINIMUM", "SETTINGS_UNKNOWN_ENUM", "SETTINGS_UNKNOWN_SYSTEM_FLAGS", "WELCOME_SCREEN_UNAVAILABLE", "WELCOME_SCREEN_UNKNOWN_EVIDENCE"] as const
const REASONS = [...CAPTURE_CODES, "REPORTED_SNAPSHOT_ONLY", "ROLE_FIELDS_UNAVAILABLE", "CHANNEL_FIELDS_UNAVAILABLE", "SETTINGS_FIELDS_UNAVAILABLE", "TEXT_WITHHELD", "UNKNOWN_FIELDS", "UNKNOWN_PERMISSION_BITS", "UNSUPPORTED_CHANNEL_TYPE", "UNRESOLVED_REFERENCES", "CAPTURE_PROJECTION_LOSS"] as const
const LIMITATIONS = ["reported-structure-only", "no-live-identity-or-authority", "no-member-access-proof", "everyone-identity-not-inferred", "no-executable-remediation", "unknown-fields-discarded"] as const
const PRIVACY = { creatorProfiles: "omitted", codesAndUrls: "omitted", rawPayloads: "omitted", text: "transient-untrusted", persistence: "none" } as const
function wellFormed(value: string): boolean { return !/[\uD800-\uDFFF]/u.test(value) }
function invalid(): never { throw new RangeError("Public template analysis input is invalid or unavailable") }
function field<T extends z.ZodType>(value: T) { return z.discriminatedUnion("state", [z.strictObject({ state: z.literal("missing") }), z.strictObject({ state: z.literal("null") }), z.strictObject({ state: z.literal("withheld") }), z.strictObject({ state: z.literal("value"), value })]) }
const integer = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const symbol = z.union([integer, z.string().min(1).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.symbolCharacters).regex(/^(0|[1-9][0-9]*)$/u)])
const maskSchema = z.string().min(1).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.maskCharacters).regex(/^(0|[1-9][0-9]*)$/u)
const refSchema = z.string().regex(/^(role|channel):(0|[1-9][0-9]{0,2})$/u)
const overwriteSchema = z.strictObject({ targetSymbol: field(symbol), type: field(integer), allow: field(maskSchema), deny: field(maskSchema) })
const roleSchema = z.strictObject({ ref: refSchema, providerSymbol: field(symbol), name: field(z.string().max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.nameCharacters)), permissions: field(maskSchema), color: field(z.number().int().min(0).max(0xFFFFFF)), hoist: field(z.boolean()), mentionable: field(z.boolean()), position: field(integer), managed: field(z.boolean()) })
const channelSchema = z.strictObject({ ref: refSchema, providerSymbol: field(symbol), name: field(z.string().max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.nameCharacters)), type: field(integer), parentSymbol: field(symbol), parentRef: field(z.string().regex(/^channel:(0|[1-9][0-9]{0,2})$/u)), position: field(integer), topic: field(z.string().max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.topicCharacters)), nsfw: field(z.boolean()), bitrate: field(integer), userLimit: field(integer), slowmode: field(integer), permissionOverwrites: field(z.array(overwriteSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.overwrites)) })
const settingsSchema = z.strictObject({ afkChannelSymbol: field(symbol), afkChannelRef: field(z.string().regex(/^channel:(0|[1-9][0-9]{0,2})$/u)), afkTimeout: field(integer), defaultMessageNotifications: field(integer), explicitContentFilter: field(integer), preferredLocale: field(z.string().max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.nameCharacters)), systemChannelSymbol: field(symbol), systemChannelRef: field(z.string().regex(/^channel:(0|[1-9][0-9]{0,2})$/u)), systemChannelFlags: field(maskSchema), verificationLevel: field(integer) })
const findingSchema = z.strictObject({ code: z.enum(CODES), refs: z.array(refSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.roles + PUBLIC_TEMPLATE_ANALYSIS_LIMITS.channels), field: z.enum(FIELDS).nullable(), message: z.string().max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.findingCharacters), recommendation: z.string().max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.findingCharacters) }).superRefine((value, context) => { const text = PUBLIC_TEMPLATE_FINDING_TEXT[value.code]; if (value.message !== text[0] || value.recommendation !== text[1]) context.addIssue({ code: "custom", message: "Fixed finding text required" }) })
const coverageSchema = z.strictObject({ sourceGuildState: z.enum(["missing", "null", "value"]), roleState: z.enum(STATES), channelState: z.enum(STATES), unresolvedReferenceCount: integer, sourceRoleCount: integer.nullable(), sourceChannelCount: integer.nullable(), roleCount: integer.nullable(), channelCount: integer.nullable(), overwriteCount: integer, unknownFieldCount: integer, withheldFieldCount: integer, reasonCodes: z.array(z.enum(REASONS)).max(REASONS.length) })
export const publicGuildTemplateAnalysisSchema = z.strictObject({ schemaVersion: z.literal(1), kind: z.literal("public-guild-template-analysis"), provenance: z.strictObject({ kind: z.literal("public-template"), liveAuthority: z.literal(false) }), metadata: z.strictObject({ dirty: field(z.boolean()), usageCount: field(integer) }), graph: z.strictObject({ roles: field(z.array(roleSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.roles)), channels: field(z.array(channelSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.channels)), settings: settingsSchema }), findings: z.array(findingSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.findings), coverage: coverageSchema, privacy: z.strictObject({ creatorProfiles: z.literal(PRIVACY.creatorProfiles), codesAndUrls: z.literal(PRIVACY.codesAndUrls), rawPayloads: z.literal(PRIVACY.rawPayloads), text: z.literal(PRIVACY.text), persistence: z.literal(PRIVACY.persistence) }), limitations: z.tuple([z.literal(LIMITATIONS[0]), z.literal(LIMITATIONS[1]), z.literal(LIMITATIONS[2]), z.literal(LIMITATIONS[3]), z.literal(LIMITATIONS[4]), z.literal(LIMITATIONS[5])]) })
export type PublicGuildTemplateAnalysis = z.infer<typeof publicGuildTemplateAnalysisSchema>
type InternalAnalysis = Omit<PublicGuildTemplateAnalysis, "provenance"> & { provenance: { kind: "public-template" | "caller-retained-blueprint-capture"; liveAuthority: false } }
type Role = z.infer<typeof roleSchema>
type Channel = z.infer<typeof channelSchema>
type Finding = z.infer<typeof findingSchema>
type Coverage = z.infer<typeof coverageSchema>
const sideSchema = z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("analysis"), snapshot: publicGuildTemplateAnalysisSchema }), z.strictObject({ kind: z.literal("guild-blueprint-capture"), capture: z.unknown() })])
const mappingSchema = z.strictObject({ leftRef: refSchema, rightRef: refSchema })
export const publicTemplateComparisonInputSchema = z.strictObject({ left: sideSchema.describe("First retained snapshot or capture to compare."), right: sideSchema.describe("Second retained snapshot or capture to compare."), roleMappings: z.array(mappingSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.roles).optional().describe("Explicit one-to-one matches between left and right role references."), channelMappings: z.array(mappingSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.channels).optional().describe("Explicit one-to-one matches between left and right channel references.") })
export type PublicTemplateComparisonInput = z.infer<typeof publicTemplateComparisonInputSchema>
const matchesSchema = z.strictObject({ matched: z.array(z.strictObject({ leftRef: refSchema, rightRef: refSchema, via: z.enum(["explicit", "unique-label", "unique-typed-path"]) })).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.channels), leftOnly: z.array(refSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.channels), rightOnly: z.array(refSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.channels), ambiguousLeft: z.array(refSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.channels), ambiguousRight: z.array(refSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.channels) })
export const publicTemplateComparisonResultSchema = z.strictObject({ schemaVersion: z.literal(1), kind: z.literal("public-template-structure-comparison"), provenance: z.strictObject({ left: z.enum(["caller-retained-analysis", "caller-retained-blueprint-capture"]), right: z.enum(["caller-retained-analysis", "caller-retained-blueprint-capture"]), liveAuthority: z.literal(false) }), roles: matchesSchema, channels: matchesSchema, differences: z.array(z.strictObject({ resource: z.enum(["role", "channel", "settings"]), leftRef: z.union([refSchema, z.literal("settings")]), rightRef: z.union([refSchema, z.literal("settings")]), field: z.enum(FIELDS), leftState: z.enum(STATES), rightState: z.enum(STATES) })).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.differences), findings: z.array(findingSchema).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.findings), coverage: z.strictObject({ left: coverageSchema, right: coverageSchema, comparedFields: integer, changedFields: integer, unavailableFields: integer, unresolvedReferences: integer }), privacy: z.strictObject({ comparedValues: z.literal("omitted"), callerText: z.literal("omitted"), persistence: z.literal("none") }), limitations: z.tuple([z.literal("caller-retained-only"), z.literal("unmatched-does-not-prove-live-absence"), z.literal("no-write-authority")]) })
export type PublicTemplateComparisonResult = z.infer<typeof publicTemplateComparisonResultSchema>

function captureOwnedValue(value: unknown, maximumBytes: number): unknown {
  try {
    if (Object.getPrototypeOf(Object.prototype) !== null || Object.getPrototypeOf(Array.prototype) !== Object.prototype || Object.getOwnPropertyDescriptor(Object.prototype, "toJSON") || Object.getOwnPropertyDescriptor(Array.prototype, "toJSON")) invalid()
    const active = new WeakSet<object>(); let nodes = 0, bytes = 0
    function charge(count: number): void { if (count > maximumBytes - bytes) invalid(); bytes += count }
    function chargeString(item: string): void {
      if (item.length > maximumBytes - bytes - 2) invalid()
      charge(2)
      for (let index = 0; index < item.length; index++) {
        const point = item.charCodeAt(index)
        if (point >= 0xD800 && point <= 0xDBFF) { const next = item.charCodeAt(++index); if (!(next >= 0xDC00 && next <= 0xDFFF)) invalid(); charge(4) }
        else if (point >= 0xDC00 && point <= 0xDFFF) invalid()
        else if (point === 34 || point === 92) charge(2)
        else if (point < 32) charge([8, 9, 10, 12, 13].includes(point) ? 2 : 6)
        else charge(point < 128 ? 1 : point < 2048 ? 2 : 3)
      }
    }
    function copy(item: unknown, depth: number): unknown {
      if (++nodes > PUBLIC_TEMPLATE_ANALYSIS_LIMITS.nodes || depth > PUBLIC_TEMPLATE_ANALYSIS_LIMITS.depth) invalid()
      if (item === null) { charge(4); return item }
      if (typeof item === "boolean") { charge(item ? 4 : 5); return item }
      if (typeof item === "string") { chargeString(item); return item }
      if (typeof item === "number") { if (!Number.isFinite(item) || Object.is(item, -0)) invalid(); charge(String(item).length); return item }
      if (!item || typeof item !== "object" || types.isProxy(item) || active.has(item)) invalid()
      const array = Array.isArray(item), prototype = Object.getPrototypeOf(item)
      if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) invalid()
      const keys = Reflect.ownKeys(item)
      if (array) { const length = Object.getOwnPropertyDescriptor(item, "length")?.value as number; if (!Number.isSafeInteger(length) || length > PUBLIC_TEMPLATE_ANALYSIS_LIMITS.array || keys.length !== length + 1) invalid(); charge(2 + Math.max(0, length - 1)) }
      else { if (keys.length > PUBLIC_TEMPLATE_ANALYSIS_LIMITS.keys) invalid(); charge(2 + Math.max(0, keys.length - 1)) }
      active.add(item)
      const output = array ? [] as unknown[] : Object.create(null) as Record<string, unknown>
      for (const key of keys) {
        if (array && key === "length") continue
        if (typeof key !== "string" || array && !/^(0|[1-9][0-9]*)$/u.test(key)) invalid()
        if (!array) { chargeString(key); charge(1) }
        const descriptor = Object.getOwnPropertyDescriptor(item, key)!
        if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) invalid()
        Object.defineProperty(output, key, { value: copy(descriptor.value, depth + 1), enumerable: true, configurable: true, writable: true })
      }
      active.delete(item); return output
    }
    return copy(value, 0)
  } catch { return invalid() }
}
export function capturePublicTemplateValue(value: unknown): unknown { return captureOwnedValue(value, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.bytes) }
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) invalid(); return value as Record<string, unknown> }
function array(value: unknown, maximum: number): unknown[] { if (!Array.isArray(value) || value.length > maximum) invalid(); return value }
function own(value: object, key: string): boolean { return Object.hasOwn(value, key) }
function number(value: unknown, maximum = Number.MAX_SAFE_INTEGER): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > maximum) invalid(); return value }
function mask(value: unknown): string { if (typeof value === "number") return String(number(value)); if (typeof value !== "string" || !/^[0-9]+$/u.test(value) || value.length > PUBLIC_TEMPLATE_ANALYSIS_LIMITS.maskCharacters) invalid(); return BigInt(value).toString() }
function boolean(value: unknown): boolean { if (typeof value !== "boolean") invalid(); return value }
function text(value: unknown, maximum: number): string { if (typeof value !== "string" || !wellFormed(value) || value.length > maximum || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value)) invalid(); return value }
function symbolValue(value: unknown): string | number { if (typeof value === "number") return number(value); const result = text(value, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.symbolCharacters); if (!/^(0|[1-9][0-9]*)$/u.test(result)) invalid(); return result }
function forbidden(options: { forbiddenTexts?: readonly string[] } | undefined): string[] { if (options === undefined) return []; const row = object(capturePublicTemplateValue(options)); if (Object.keys(row).some(key => key !== "forbiddenTexts")) invalid(); if (!own(row, "forbiddenTexts")) return []; return array(row.forbiddenTexts, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.forbiddenTexts).map(value => { const result = text(value, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.forbiddenTextCharacters); if (!result) invalid(); return result }) }
function secret(value: string, denied: readonly string[]): boolean { return denied.some(item => value.includes(item)) || /(?:https?:\/\/)?(?:www\.)?(?:discord\.new\/|discord(?:app)?\.com\/(?:template\/|api\/v[0-9]+\/guilds\/templates\/))/iu.test(value) || /(?:mfa\.[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{20,30}\.[A-Za-z0-9_-]{6,8}\.[A-Za-z0-9_-]{20,})/u.test(value) }
function read<T>(row: Record<string, unknown>, key: string, parse: (value: unknown) => T, denied: readonly string[] = []): PublicTemplateField<T> { if (!own(row, key)) return { state: "missing" }; if (row[key] === null) return { state: "null" }; const value = parse(row[key]); return typeof value === "string" && secret(value, denied) ? { state: "withheld" } : { state: "value", value } }
function value<T>(field: PublicTemplateField<T>): T | undefined { return field.state === "value" ? field.value : undefined }
function rows<T>(field: PublicTemplateField<T[]>): T[] { return value(field) ?? [] }
function key(value: string | number): string { return String(value) }
const ROOT_KEYS = ["code", "name", "description", "usage_count", "creator_id", "creator", "created_at", "updated_at", "source_guild_id", "serialized_source_guild", "is_dirty"]
const SOURCE_KEYS = ["id", "name", "icon", "roles", "channels", "afk_channel_id", "afk_timeout", "default_message_notifications", "explicit_content_filter", "preferred_locale", "system_channel_id", "system_channel_flags", "verification_level"]
function unknown(row: Record<string, unknown>, known: readonly string[]): number { return Object.keys(row).filter(name => !known.includes(name)).length }
function finding(code: Finding["code"], refs: string[], fieldName: Finding["field"] = null): Finding { return { code, refs: [...new Set(refs)].sort(), field: fieldName, message: PUBLIC_TEMPLATE_FINDING_TEXT[code][0], recommendation: PUBLIC_TEMPLATE_FINDING_TEXT[code][1] } }
const KNOWN_MASK = Object.values(DISCORD_PERMISSIONS).reduce((all, bits) => all | bits, 0n)
const ELEVATED_MASK = DISCORD_PERMISSIONS.ADMINISTRATOR | DISCORD_PERMISSIONS.MANAGE_GUILD | DISCORD_PERMISSIONS.MANAGE_ROLES | DISCORD_PERMISSIONS.MANAGE_WEBHOOKS | DISCORD_PERMISSIONS.KICK_MEMBERS | DISCORD_PERMISSIONS.BAN_MEMBERS
const SUPPORTED_TYPES = new Set<number>([DISCORD_CHANNEL_TYPES.text, DISCORD_CHANNEL_TYPES.voice, DISCORD_CHANNEL_TYPES.category, DISCORD_CHANNEL_TYPES.announcement, DISCORD_CHANNEL_TYPES.stageVoice, DISCORD_CHANNEL_TYPES.forum, DISCORD_CHANNEL_TYPES.media])
function symbols<T extends { ref: string; providerSymbol: PublicTemplateField<string | number> }>(items: T[]): Map<string, T[]> { const result = new Map<string, T[]>(); for (const row of items) { const symbol = value(row.providerSymbol); if (symbol !== undefined) { const group = result.get(key(symbol)) ?? []; group.push(row); result.set(key(symbol), group) } } return result }
function deriveParents(channels: Channel[]): void {
  const bySymbol = symbols(channels)
  for (const row of channels) {
    if (row.parentSymbol.state === "null") row.parentRef = { state: "null" }
    else if (row.parentSymbol.state === "withheld") row.parentRef = { state: "withheld" }
    else if (row.parentSymbol.state === "value") { const parent = bySymbol.get(key(row.parentSymbol.value)); row.parentRef = parent?.length === 1 ? { state: "value", value: parent[0]!.ref } : { state: "missing" } }
    else row.parentRef = { state: "missing" }
  }
}
function deriveSettingsParents(graph: PublicGuildTemplateAnalysis["graph"]): void {
  const bySymbol = symbols(rows(graph.channels))
  for (const [symbolName, refName] of [["afkChannelSymbol", "afkChannelRef"], ["systemChannelSymbol", "systemChannelRef"]] as const) {
    const source = graph.settings[symbolName]
    if (source.state === "null") graph.settings[refName] = { state: "null" }
    else if (source.state === "withheld") graph.settings[refName] = { state: "withheld" }
    else if (source.state === "value") { const targets = bySymbol.get(key(source.value)); graph.settings[refName] = targets?.length === 1 ? { state: "value", value: targets[0]!.ref } : { state: "missing" } }
    else graph.settings[refName] = { state: "missing" }
  }
}
function analyze(graph: PublicGuildTemplateAnalysis["graph"], dirty: PublicTemplateField<boolean>): Finding[] {
  const result: Finding[] = [], roles = rows(graph.roles), channels = rows(graph.channels), roleSymbols = symbols(roles), channelSymbols = symbols(channels)
  for (const group of roleSymbols.values()) if (group.length > 1) result.push(finding("DUPLICATE_ROLE_SYMBOL", group.map(row => row.ref), "providerSymbol"))
  for (const group of channelSymbols.values()) if (group.length > 1) result.push(finding("DUPLICATE_CHANNEL_SYMBOL", group.map(row => row.ref), "providerSymbol"))
  for (const row of roles) if (row.permissions.state === "value") { const bits = BigInt(row.permissions.value); if (bits & ELEVATED_MASK) result.push(finding("ELEVATED_ROLE_PERMISSIONS", [row.ref], "permissions")); if (bits & ~KNOWN_MASK) result.push(finding("UNKNOWN_PERMISSION_BITS", [row.ref], "permissions")) }
  const parents = new Map<string, string>()
  for (const row of channels) {
    if (row.type.state === "value" && !SUPPORTED_TYPES.has(row.type.value)) result.push(finding("UNSUPPORTED_CHANNEL_TYPE", [row.ref], "type"))
    const parent = value(row.parentSymbol)
    if (parent !== undefined) { const targets = channelSymbols.get(key(parent)) ?? []; if (targets.length !== 1) result.push(finding(targets.length ? "AMBIGUOUS_PARENT_REFERENCE" : "DANGLING_PARENT_REFERENCE", [row.ref, ...targets.map(target => target.ref)], "parentSymbol")); }
    if (row.parentRef.state === "value") parents.set(row.ref, row.parentRef.value)
    for (const overwrite of rows(row.permissionOverwrites)) {
      if (overwrite.type.state === "value" && overwrite.type.value > 1) result.push(finding("UNSUPPORTED_OVERWRITE_TYPE", [row.ref], "permissionOverwrites"))
      if (overwrite.type.state === "value" && overwrite.type.value === 0 && overwrite.targetSymbol.state === "value") { const targets = roleSymbols.get(key(overwrite.targetSymbol.value)) ?? []; if (targets.length !== 1) result.push(finding(targets.length ? "AMBIGUOUS_OVERWRITE_ROLE" : "DANGLING_OVERWRITE_ROLE", [row.ref, ...targets.map(target => target.ref)], "permissionOverwrites")) }
      if ([overwrite.allow, overwrite.deny].some(bits => bits.state === "value" && (BigInt(bits.value) & ~KNOWN_MASK) !== 0n)) result.push(finding("UNKNOWN_PERMISSION_BITS", [row.ref], "permissionOverwrites"))
    }
  }
  const seenCycles = new Set<string>()
  for (const start of channels) { const path: string[] = []; let current: string | undefined = start.ref; while (current !== undefined && !path.includes(current)) { path.push(current); current = parents.get(current) } if (current !== undefined) { const cycle = path.slice(path.indexOf(current)).sort(), id = cycle.join("\0"); if (!seenCycles.has(id)) { seenCycles.add(id); result.push(finding("CYCLIC_CHANNEL_PARENTS", cycle, "parentSymbol")) } } }
  for (const fieldName of ["afkChannelSymbol", "systemChannelSymbol"] as const) { const ref = value(graph.settings[fieldName]); if (ref !== undefined && (channelSymbols.get(key(ref))?.length ?? 0) !== 1) result.push(finding((channelSymbols.get(key(ref))?.length ?? 0) > 1 ? "AMBIGUOUS_SETTING_REFERENCE" : "DANGLING_SETTING_REFERENCE", [], fieldName)) }
  const known = { afkTimeout: Object.values(GUILD_AFK_TIMEOUT_SECONDS), defaultMessageNotifications: GUILD_DEFAULT_MESSAGE_NOTIFICATIONS.map((_, index) => index), explicitContentFilter: GUILD_EXPLICIT_CONTENT_FILTERS.map((_, index) => index), verificationLevel: GUILD_VERIFICATION_LEVELS.map((_, index) => index) }
  for (const fieldName of Object.keys(known) as (keyof typeof known)[]) { const item = value(graph.settings[fieldName]); if (item !== undefined && !(known[fieldName] as readonly number[]).includes(item)) result.push(finding("UNKNOWN_SETTING_VALUE", [], fieldName)) }
  const systemFlags = value(graph.settings.systemChannelFlags); if (systemFlags !== undefined && (BigInt(systemFlags) & ~BigInt(GUILD_SYSTEM_CHANNEL_KNOWN_FLAG_MASK)) !== 0n) result.push(finding("UNKNOWN_SETTING_VALUE", [], "systemChannelFlags"))
  if (value(dirty) === true) result.push(finding("DIRTY_TEMPLATE", [], "dirty"))
  return result
}
function unresolvedInGraph(graph: PublicGuildTemplateAnalysis["graph"], findings: Finding[]): number {
  const roleSymbols = symbols(rows(graph.roles)), cycleRefs = new Set(findings.filter(row => row.code === "CYCLIC_CHANNEL_PARENTS").flatMap(row => row.refs))
  let count = 0
  for (const row of rows(graph.channels)) {
    if (row.parentRef.state === "withheld" || row.parentSymbol.state === "value" && row.parentRef.state !== "value" || cycleRefs.has(row.ref)) count++
    for (const overwrite of rows(row.permissionOverwrites)) if (overwrite.type.state !== "value" || overwrite.type.value !== 0 || overwrite.targetSymbol.state !== "value" || roleSymbols.get(key(overwrite.targetSymbol.value))?.length !== 1) count++
  }
  for (const [symbolName, refName] of [["afkChannelSymbol", "afkChannelRef"], ["systemChannelSymbol", "systemChannelRef"]] as const) if (graph.settings[refName].state === "withheld" || graph.settings[symbolName].state === "value" && graph.settings[refName].state !== "value") count++
  return count
}
function graphCoverage(graph: PublicGuildTemplateAnalysis["graph"], findings: Finding[], sourceGuildState: Coverage["sourceGuildState"], unknownFieldCount: number): Coverage {
  const roleRows = graph.roles, channelRows = graph.channels, withheld = countWithheld(graph), reasons = new Set<Coverage["reasonCodes"][number]>(["REPORTED_SNAPSHOT_ONLY"])
  if (withheld) reasons.add("TEXT_WITHHELD"); if (unknownFieldCount) reasons.add("UNKNOWN_FIELDS")
  if (roleRows.state !== "value" || rows(roleRows).some(row => ROLE_FIELDS.some(name => row[name].state === "missing" || row[name].state === "withheld"))) reasons.add("ROLE_FIELDS_UNAVAILABLE")
  if (channelRows.state !== "value" || rows(channelRows).some(row => CHANNEL_FIELDS.some(name => row[name].state === "missing" || row[name].state === "withheld"))) reasons.add("CHANNEL_FIELDS_UNAVAILABLE")
  if (SETTING_FIELDS.some(name => graph.settings[name].state === "missing" || graph.settings[name].state === "withheld")) reasons.add("SETTINGS_FIELDS_UNAVAILABLE")
  if (findings.some(row => row.code === "UNKNOWN_PERMISSION_BITS")) reasons.add("UNKNOWN_PERMISSION_BITS")
  if (findings.some(row => row.code === "UNSUPPORTED_CHANNEL_TYPE")) reasons.add("UNSUPPORTED_CHANNEL_TYPE")
  const unresolvedReferenceCount = unresolvedInGraph(graph, findings)
  if (unresolvedReferenceCount) reasons.add("UNRESOLVED_REFERENCES")
  const roleCount = roleRows.state === "value" ? roleRows.value.length : null, channelCount = channelRows.state === "value" ? channelRows.value.length : null
  return { sourceGuildState, roleState: roleRows.state, channelState: channelRows.state, unresolvedReferenceCount, sourceRoleCount: roleCount, sourceChannelCount: channelCount, roleCount, channelCount, overwriteCount: rows(channelRows).reduce((count, row) => count + rows(row.permissionOverwrites).length, 0), unknownFieldCount, withheldFieldCount: withheld, reasonCodes: [...reasons].sort() }
}
function countWithheld(value: unknown): number { if (!value || typeof value !== "object") return 0; if (own(value, "state") && (value as { state: unknown }).state === "withheld") return 1; return Object.values(value).reduce<number>((sum, item) => sum + countWithheld(item), 0) }
function finish(analysis: PublicGuildTemplateAnalysis): PublicGuildTemplateAnalysis {
  return publicGuildTemplateAnalysisSchema.parse(capturePublicTemplateValue(analysis))
}
export function projectPublicGuildTemplate(raw: unknown, options?: { forbiddenTexts?: readonly string[] }): PublicGuildTemplateAnalysis {
  try {
    const input = object(captureOwnedValue(raw, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.sourceBytes)), denied = forbidden(options)
    if (typeof input.code === "string" && input.code.length > 0 && input.code.length <= PUBLIC_TEMPLATE_ANALYSIS_LIMITS.symbolCharacters) denied.push(input.code)
    const sourceState = !own(input, "serialized_source_guild") ? "missing" : input.serialized_source_guild === null ? "null" : "value", source = sourceState === "value" ? object(input.serialized_source_guild) : Object.create(null) as Record<string, unknown>
    let unknownCount = unknown(input, ROOT_KEYS) + unknown(source, SOURCE_KEYS), overwriteCount = 0
    const roleRows = read(source, "roles", item => array(item, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.roles).map((rawRow, index): Role => { const row = object(rawRow); unknownCount += unknown(row, ["id", "name", "permissions", "color", "hoist", "mentionable", "position", "managed"]); return { ref: `role:${index}`, providerSymbol: read(row, "id", symbolValue, denied), name: read(row, "name", item => text(item, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.nameCharacters), denied), permissions: read(row, "permissions", mask), color: read(row, "color", item => number(item, 0xFFFFFF)), hoist: read(row, "hoist", boolean), mentionable: read(row, "mentionable", boolean), position: read(row, "position", number), managed: read(row, "managed", boolean) } }))
    const channelRows = read(source, "channels", item => array(item, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.channels).map((rawRow, index): Channel => { const row = object(rawRow); unknownCount += unknown(row, ["id", "name", "type", "parent_id", "position", "topic", "nsfw", "bitrate", "user_limit", "rate_limit_per_user", "permission_overwrites"]); const overwrites = read(row, "permission_overwrites", item => array(item, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.overwrites).map(rawOverwrite => { const overwrite = object(rawOverwrite); if (++overwriteCount > PUBLIC_TEMPLATE_ANALYSIS_LIMITS.overwrites) invalid(); unknownCount += unknown(overwrite, ["id", "type", "allow", "deny"]); return { targetSymbol: read(overwrite, "id", symbolValue, denied), type: read(overwrite, "type", number), allow: read(overwrite, "allow", mask), deny: read(overwrite, "deny", mask) } })); return { ref: `channel:${index}`, providerSymbol: read(row, "id", symbolValue, denied), name: read(row, "name", item => text(item, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.nameCharacters), denied), type: read(row, "type", number), parentSymbol: read(row, "parent_id", symbolValue, denied), parentRef: { state: "missing" }, position: read(row, "position", number), topic: read(row, "topic", item => text(item, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.topicCharacters), denied), nsfw: read(row, "nsfw", boolean), bitrate: read(row, "bitrate", number), userLimit: read(row, "user_limit", number), slowmode: read(row, "rate_limit_per_user", number), permissionOverwrites: overwrites } }))
    deriveParents(rows(channelRows))
    const graph: PublicGuildTemplateAnalysis["graph"] = { roles: roleRows, channels: channelRows, settings: { afkChannelSymbol: read(source, "afk_channel_id", symbolValue, denied), afkChannelRef: { state: "missing" }, afkTimeout: read(source, "afk_timeout", number), defaultMessageNotifications: read(source, "default_message_notifications", number), explicitContentFilter: read(source, "explicit_content_filter", number), preferredLocale: read(source, "preferred_locale", item => text(item, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.nameCharacters), denied), systemChannelSymbol: read(source, "system_channel_id", symbolValue, denied), systemChannelRef: { state: "missing" }, systemChannelFlags: read(source, "system_channel_flags", mask), verificationLevel: read(source, "verification_level", number) } }
    deriveSettingsParents(graph)
    const metadata = { dirty: read(input, "is_dirty", boolean), usageCount: read(input, "usage_count", number) }, findings = analyze(graph, metadata.dirty)
    return finish({ schemaVersion: 1, kind: "public-guild-template-analysis", provenance: { kind: "public-template", liveAuthority: false }, metadata, graph, findings, coverage: graphCoverage(graph, findings, sourceState, unknownCount), privacy: { creatorProfiles: "omitted", codesAndUrls: "omitted", rawPayloads: "omitted", text: "transient-untrusted", persistence: "none" }, limitations: [...LIMITATIONS] })
  } catch { return invalid() }
}

const captureCoverageSchema = z.strictObject({ autoModerationRules: z.strictObject({ captured: integer, returned: integer, visibility: z.literal("connector-visible") }), channels: z.strictObject({ captured: integer, returned: integer, visibility: z.literal("discord-and-policy-bounded") }), community: z.strictObject({ captured: z.boolean(), evidence: z.enum(["complete", "incomplete", "unavailable"]), liveEnabled: z.boolean().nullable() }), domains: z.tuple([z.literal("structure"), z.literal("profile"), z.literal("settings"), z.literal("community"), z.literal("welcome-screen"), z.literal("onboarding"), z.literal("auto-moderation")]), exactChannelReferences: integer, exactRoleReferences: integer, roles: z.strictObject({ captured: integer, returned: integer }) })
const captureSchema = z.strictObject({ applicationId: z.string().regex(/^[1-9][0-9]{0,19}$/u), botId: z.string().regex(/^[1-9][0-9]{0,19}$/u), guildId: z.string().regex(/^[1-9][0-9]{0,19}$/u), captureWindow: z.strictObject({ completedAt: z.iso.datetime({ offset: true }), passes: z.literal(2), startedAt: z.iso.datetime({ offset: true }), stable: z.literal(true) }), limitations: z.strictObject({ atomicSnapshot: z.literal(false), completeBackup: z.literal(false), crossGuildPortable: z.literal(false), messageRecovery: z.literal(false), originalIdRestoration: z.literal(false), rollback: z.literal(false) }), operationKeyHash: z.string().regex(/^sha256:[a-f0-9]{64}$/u), privacy: z.strictObject({ activityPersistence: z.literal("none"), attachments: z.literal("not-read"), autoModerationExecutionEvents: z.literal("not-read"), components: z.literal("not-read"), memberProfiles: z.literal("connector-bot-identity-only"), messageContent: z.literal("not-read"), rawPayloads: z.literal("omitted"), recoveryAttestations: z.literal("transient-process-bound"), returnedText: z.literal("transient-caller-retained"), serverPersistence: z.literal("none"), webhooks: z.literal("not-read") }), schemaVersion: z.literal(1), freshPlanRequired: z.literal(true), status: z.enum(["ready", "review-required"]), blockers: z.tuple([]), blueprint: z.unknown(), captureDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/u), coverage: captureCoverageSchema, omissions: z.array(z.strictObject({ code: z.enum(CAPTURE_CODES), message: z.string().max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.forbiddenTextCharacters), resourceId: z.string().max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.symbolCharacters).nullable(), resourceType: z.enum(["auto-moderation", "capture", "channel", "community", "role"]) })).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.findings), recoveryBindings: z.array(z.unknown()).max(PUBLIC_TEMPLATE_ANALYSIS_LIMITS.array), nextAction: z.enum(["retain-blueprint-and-plan", "review-or-edit-omissions-before-plan"]), plannerReady: z.literal(true) })
function captureAnalysis(input: unknown, denied: readonly string[]): InternalAnalysis {
  const parsed = captureSchema.parse(input), blueprint = object(parsed.blueprint)
  normalizeGuildBlueprintRequest(blueprint as unknown as GuildBlueprintRequest)
  if (blueprint.guildId !== parsed.guildId || Date.parse(parsed.captureWindow.startedAt) > Date.parse(parsed.captureWindow.completedAt)) invalid()
  const scaffold = object(blueprint.scaffold), roleRows = array(scaffold.roles, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.roles), channelRows = array(scaffold.channels, PUBLIC_TEMPLATE_ANALYSIS_LIMITS.channels)
  if (parsed.coverage.roles.captured !== roleRows.length || parsed.coverage.channels.captured !== channelRows.length || parsed.coverage.roles.returned < roleRows.length || parsed.coverage.channels.returned < channelRows.length || parsed.coverage.roles.returned > PUBLIC_TEMPLATE_ANALYSIS_LIMITS.roles || parsed.coverage.channels.returned > PUBLIC_TEMPLATE_ANALYSIS_LIMITS.channels) invalid()
  const roleData = roleRows.map(item => { const row = object(item), output: Record<string, unknown> = { name: row.name }; for (const key of ["hoist", "mentionable"] as const) if (own(row, key)) output[key] = row[key]; if (own(row, "primaryColor")) output.color = row.primaryColor; if (own(row, "permissions")) { let bits = 0n; for (const permission of array(row.permissions, Object.keys(DISCORD_PERMISSIONS).length)) { if (typeof permission !== "string" || !own(DISCORD_PERMISSIONS, permission)) invalid(); bits |= DISCORD_PERMISSIONS[permission as keyof typeof DISCORD_PERMISSIONS] } output.permissions = bits.toString() } return output })
  const channelData = channelRows.map(item => { const row = object(item), kind = row.kind, output: Record<string, unknown> = { name: row.name, type: kind === "category" ? DISCORD_CHANNEL_TYPES.category : kind === "text" ? DISCORD_CHANNEL_TYPES.text : kind === "forum" ? DISCORD_CHANNEL_TYPES.forum : invalid() }; for (const name of ["topic", "nsfw"] as const) if (own(row, name)) output[name] = row[name]; if (own(row, "rateLimitPerUser")) output.rate_limit_per_user = row.rateLimitPerUser; return output })
  const source: Record<string, unknown> = { roles: roleData, channels: channelData }
  const capturedSettingRefs: { name: "afkChannelRef" | "systemChannelRef"; reference: Record<string, unknown> }[] = []
  if (own(blueprint, "settings")) {
    const settings = object(blueprint.settings)
    if (own(settings, "afkTimeoutSeconds")) source.afk_timeout = settings.afkTimeoutSeconds
    for (const [from, to, names] of [["verificationLevel", "verification_level", GUILD_VERIFICATION_LEVELS], ["defaultMessageNotifications", "default_message_notifications", GUILD_DEFAULT_MESSAGE_NOTIFICATIONS], ["explicitContentFilter", "explicit_content_filter", GUILD_EXPLICIT_CONTENT_FILTERS]] as const) if (own(settings, from)) { const index = (names as readonly unknown[]).indexOf(settings[from]); if (index < 0) invalid(); source[to] = index }
    const suppressionBits: Readonly<Record<string, number>> = Object.freeze({ "guild-reminders": 1 << 2, "join-notification-replies": 1 << 3, "join-notifications": 1 << 0, "premium-subscriptions": 1 << 1, "role-subscription-purchase-notification-replies": 1 << 5, "role-subscription-purchase-notifications": 1 << 4 })
    if (own(settings, "suppressedSystemNotifications")) { let bits = 0; for (const name of array(settings.suppressedSystemNotifications, Object.keys(suppressionBits).length)) { if (typeof name !== "string" || !own(suppressionBits, name)) invalid(); bits |= suppressionBits[name]! } source.system_channel_flags = String(bits) }
    for (const [from, to, refName] of [["afkChannel", "afk_channel_id", "afkChannelRef"], ["systemChannel", "system_channel_id", "systemChannelRef"]] as const) if (own(settings, from)) { if (settings[from] === null) source[to] = null; else capturedSettingRefs.push({ name: refName, reference: object(settings[from]) }) }
  }
  const analysis: InternalAnalysis = projectPublicGuildTemplate({ serialized_source_guild: source }, { forbiddenTexts: denied })
  const channelKeys = new Map(channelRows.map((item, index) => [object(item).key, `channel:${index}`]))
  rows(analysis.graph.channels).forEach((row, index) => { const original = object(channelRows[index]); if (!own(original, "parentKey")) row.parentRef = { state: "null" }; else { const parentRef = channelKeys.get(original.parentKey); if (!parentRef) invalid(); row.parentRef = { state: "value", value: parentRef } } })
  let externalSettings = 0
  for (const item of capturedSettingRefs) { if (item.reference.kind === "scaffold") { const ref = channelKeys.get(item.reference.key); if (!ref) invalid(); analysis.graph.settings[item.name] = { state: "value", value: ref } } else { analysis.graph.settings[item.name] = { state: "missing" }; externalSettings++ } }
  analysis.findings = analyze(analysis.graph, analysis.metadata.dirty)
  analysis.provenance = { kind: "caller-retained-blueprint-capture", liveAuthority: false }
  analysis.coverage = graphCoverage(analysis.graph, analysis.findings, "value", analysis.coverage.unknownFieldCount)
  analysis.coverage.unresolvedReferenceCount += externalSettings
  if (analysis.coverage.unresolvedReferenceCount && !analysis.coverage.reasonCodes.includes("UNRESOLVED_REFERENCES")) analysis.coverage.reasonCodes.push("UNRESOLVED_REFERENCES")
  analysis.coverage.sourceRoleCount = parsed.coverage.roles.returned; analysis.coverage.sourceChannelCount = parsed.coverage.channels.returned
  analysis.coverage.reasonCodes = [...new Set<Coverage["reasonCodes"][number]>([...analysis.coverage.reasonCodes, "CAPTURE_PROJECTION_LOSS", ...parsed.omissions.map(row => row.code)])].sort()
  analysis.findings.push(finding("CAPTURE_PROJECTION_LOSS", []))
  return analysis
}
function validateSnapshot(input: PublicGuildTemplateAnalysis, denied: readonly string[]): PublicGuildTemplateAnalysis {
  const analysis = publicGuildTemplateAnalysisSchema.parse(input), roles = rows(analysis.graph.roles), channels = rows(analysis.graph.channels)
  roles.forEach((row, index) => { if (row.ref !== `role:${index}`) invalid() }); channels.forEach((row, index) => { if (row.ref !== `channel:${index}`) invalid() })
  const expectedParents = channels.map(row => row.parentRef), expectedSettings = [analysis.graph.settings.afkChannelRef, analysis.graph.settings.systemChannelRef]
  deriveParents(channels); deriveSettingsParents(analysis.graph)
  channels.forEach((row, index) => { if (JSON.stringify(row.parentRef) !== JSON.stringify(expectedParents[index])) invalid() })
  if (JSON.stringify([analysis.graph.settings.afkChannelRef, analysis.graph.settings.systemChannelRef]) !== JSON.stringify(expectedSettings)) invalid()
  if (analysis.coverage.sourceGuildState !== "value" && (analysis.graph.roles.state !== "missing" || analysis.graph.channels.state !== "missing" || SETTING_FIELDS.some(name => analysis.graph.settings[name].state !== "missing"))) invalid()
  const reportedFindings = analyze(analysis.graph, analysis.metadata.dirty), expectedCoverage = graphCoverage(analysis.graph, reportedFindings, analysis.coverage.sourceGuildState, analysis.coverage.unknownFieldCount)
  if (expectedCoverage.overwriteCount > PUBLIC_TEMPLATE_ANALYSIS_LIMITS.overwrites || analysis.coverage.unknownFieldCount > PUBLIC_TEMPLATE_ANALYSIS_LIMITS.nodes) invalid()
  for (const name of Object.keys(expectedCoverage) as (keyof Coverage)[]) {
    const reported = analysis.coverage[name], expected = expectedCoverage[name]
    if (name === "reasonCodes" ? JSON.stringify([...reported as Coverage["reasonCodes"]].sort()) !== JSON.stringify(expected) : reported !== expected) invalid()
  }
  for (const row of [...roles, ...channels]) for (const name of ["name", "providerSymbol", "parentSymbol", "topic"] as const) {
    if (!own(row, name)) continue
    const container = row as unknown as Record<string, PublicTemplateField<unknown>>, item = container[name]!
    if (item.state === "value" && typeof item.value === "string" && secret(item.value, denied)) container[name] = { state: "withheld" }
  }
  for (const name of ["preferredLocale", "afkChannelSymbol", "systemChannelSymbol"] as const) {
    const item = analysis.graph.settings[name]
    if (item.state === "value" && typeof item.value === "string" && secret(item.value, denied)) analysis.graph.settings[name] = { state: "withheld" }
  }
  for (const row of channels) for (const overwrite of rows(row.permissionOverwrites)) if (overwrite.targetSymbol.state === "value" && typeof overwrite.targetSymbol.value === "string" && secret(overwrite.targetSymbol.value, denied)) overwrite.targetSymbol = { state: "withheld" }
  deriveParents(channels); deriveSettingsParents(analysis.graph)
  analysis.findings = analyze(analysis.graph, analysis.metadata.dirty)
  analysis.coverage = graphCoverage(analysis.graph, analysis.findings, analysis.coverage.sourceGuildState, analysis.coverage.unknownFieldCount)
  return analysis
}
function unmappedReferences(analysis: InternalAnalysis, roleRefs: Map<string, string>, channelRefs: Map<string, string>): number {
  const roleSymbols = symbols(rows(analysis.graph.roles)), cycleRefs = new Set(analysis.findings.filter(row => row.code === "CYCLIC_CHANNEL_PARENTS").flatMap(row => row.refs))
  let count = 0
  for (const row of rows(analysis.graph.channels)) {
    if (row.parentRef.state === "value" && !cycleRefs.has(row.ref) && !channelRefs.has(row.parentRef.value)) count++
    for (const overwrite of rows(row.permissionOverwrites)) if (overwrite.type.state === "value" && overwrite.type.value === 0 && overwrite.targetSymbol.state === "value") {
      const targets = roleSymbols.get(key(overwrite.targetSymbol.value))
      if (targets?.length === 1 && !roleRefs.has(targets[0]!.ref)) count++
    }
  }
  for (const name of ["afkChannelRef", "systemChannelRef"] as const) { const item = analysis.graph.settings[name]; if (item.state === "value" && !channelRefs.has(item.value)) count++ }
  return count
}
interface PathInterner { ids: Map<string, number>; bytes: number }
export function captureRetainedPublicTemplateAnalysis(input: unknown, options?: { forbiddenTexts?: readonly string[] }): PublicGuildTemplateAnalysis {
  try {
    const captured = publicGuildTemplateAnalysisSchema.parse(capturePublicTemplateValue(input))
    return validateSnapshot(captured, forbidden(options))
  } catch { return invalid() }
}

function paths(channels: Channel[], interner: PathInterner): Map<string, string> {
  const byRef = new Map(channels.map(row => [row.ref, row])), result = new Map<string, string>(), done = new Set<string>()
  function path(row: Channel, active: Set<string>): string | undefined {
    if (done.has(row.ref)) return result.get(row.ref)
    if (active.has(row.ref) || row.name.state !== "value" || row.name.value.length === 0 || row.type.state !== "value") return undefined
    active.add(row.ref); let prefix: string | null | undefined
    if (row.parentRef.state === "null") prefix = null
    else if (row.parentRef.state === "value") { const parent = byRef.get(row.parentRef.value); if (parent) prefix = path(parent, active) }
    active.delete(row.ref); done.add(row.ref)
    if (prefix === undefined) return undefined
    const tuple = JSON.stringify([prefix === null ? null : Number(prefix), row.type.value, row.name.value]); let id = interner.ids.get(tuple); if (id === undefined) { const size = Buffer.byteLength(tuple); if (interner.ids.size >= PUBLIC_TEMPLATE_ANALYSIS_LIMITS.pathEntries || size > PUBLIC_TEMPLATE_ANALYSIS_LIMITS.pathBytes - interner.bytes) invalid(); interner.bytes += size; id = interner.ids.size; interner.ids.set(tuple, id) }; const value = String(id); result.set(row.ref, value); return value
  }
  for (const row of channels) path(row, new Set())
  return result
}
function match<T extends { ref: string }>(left: T[], right: T[], mappings: { leftRef: string; rightRef: string }[], leftLabels: Map<string, string>, rightLabels: Map<string, string>, via: "unique-label" | "unique-typed-path"): z.infer<typeof matchesSchema> {
  const leftRefs = new Set(left.map(row => row.ref)), rightRefs = new Set(right.map(row => row.ref)), usedLeft = new Set<string>(), usedRight = new Set<string>(), matched: z.infer<typeof matchesSchema>["matched"] = []
  for (const mapping of mappings) { if (!leftRefs.has(mapping.leftRef) || !rightRefs.has(mapping.rightRef) || usedLeft.has(mapping.leftRef) || usedRight.has(mapping.rightRef)) invalid(); usedLeft.add(mapping.leftRef); usedRight.add(mapping.rightRef); matched.push({ leftRef: mapping.leftRef, rightRef: mapping.rightRef, via: "explicit" }) }
  const leftGroups = new Map<string, string[]>(), rightGroups = new Map<string, string[]>()
  for (const [ref, label] of leftLabels) { const group = leftGroups.get(label) ?? []; group.push(ref); leftGroups.set(label, group) }
  for (const [ref, label] of rightLabels) { const group = rightGroups.get(label) ?? []; group.push(ref); rightGroups.set(label, group) }
  const ambiguousLeft: string[] = [], ambiguousRight: string[] = []
  for (const row of left) { if (usedLeft.has(row.ref)) continue; const label = leftLabels.get(row.ref); if (label === undefined) { ambiguousLeft.push(row.ref); continue }; const l = leftGroups.get(label)!, r = rightGroups.get(label); if (l.length > 1 || r && r.length > 1) ambiguousLeft.push(row.ref); else if (r?.length === 1 && !usedRight.has(r[0]!)) { usedLeft.add(row.ref); usedRight.add(r[0]!); matched.push({ leftRef: row.ref, rightRef: r[0]!, via }) } }
  for (const row of right) if (!usedRight.has(row.ref)) { const label = rightLabels.get(row.ref); if (label === undefined || (rightGroups.get(label)?.length ?? 0) > 1 || (leftGroups.get(label)?.length ?? 0) > 1) ambiguousRight.push(row.ref) }
  matched.sort((a, b) => Number(a.leftRef.split(":")[1]) - Number(b.leftRef.split(":")[1]))
  return { matched, leftOnly: left.filter(row => !usedLeft.has(row.ref)).map(row => row.ref), rightOnly: right.filter(row => !usedRight.has(row.ref)).map(row => row.ref), ambiguousLeft, ambiguousRight }
}
export function compareGuildTemplateStructures(input: PublicTemplateComparisonInput, options?: { forbiddenTexts?: readonly string[] }): PublicTemplateComparisonResult {
  try {
    const captured = capturePublicTemplateValue(input), parsed = publicTemplateComparisonInputSchema.parse(captured), denied = forbidden(options)
    const left = parsed.left.kind === "analysis" ? validateSnapshot(parsed.left.snapshot, denied) : captureAnalysis(parsed.left.capture, denied), right = parsed.right.kind === "analysis" ? validateSnapshot(parsed.right.snapshot, denied) : captureAnalysis(parsed.right.capture, denied)
    const leftRoles = rows(left.graph.roles), rightRoles = rows(right.graph.roles), leftChannels = rows(left.graph.channels), rightChannels = rows(right.graph.channels)
    const labels = (items: Role[]) => new Map(items.filter(row => row.name.state === "value" && row.name.value.length > 0).map(row => [row.ref, (row.name as { state: "value"; value: string }).value]))
    const interner: PathInterner = { ids: new Map(), bytes: 0 }
    const roleMatches = match(leftRoles, rightRoles, parsed.roleMappings ?? [], labels(leftRoles), labels(rightRoles), "unique-label"), channelMatches = match(leftChannels, rightChannels, parsed.channelMappings ?? [], paths(leftChannels, interner), paths(rightChannels, interner), "unique-typed-path")
    const differences: PublicTemplateComparisonResult["differences"] = []; let comparedFields = 0, unavailableFields = 0
    const leftRoleRefs = new Map(roleMatches.matched.map(pair => [pair.leftRef, pair.rightRef])), rightRoleRefs = new Map(roleMatches.matched.map(pair => [pair.rightRef, pair.rightRef])), leftChannelRefs = new Map(channelMatches.matched.map(pair => [pair.leftRef, pair.rightRef])), rightChannelRefs = new Map(channelMatches.matched.map(pair => [pair.rightRef, pair.rightRef]))
    const opaque = Symbol("unavailable")
    function semantic(fieldName: typeof FIELDS[number], fieldValue: unknown, side: "left" | "right"): unknown {
      const roleRefs = side === "left" ? leftRoleRefs : rightRoleRefs, channelRefs = side === "left" ? leftChannelRefs : rightChannelRefs
      const roleSymbols = symbols(side === "left" ? leftRoles : rightRoles), channelSymbols = symbols(side === "left" ? leftChannels : rightChannels)
      if (fieldName === "parentRef" || fieldName === "afkChannelRef" || fieldName === "systemChannelRef") return channelRefs.get(fieldValue as string) ?? opaque
      if (fieldName === "afkChannelSymbol" || fieldName === "systemChannelSymbol") { const targets = channelSymbols.get(key(fieldValue as string | number)); return targets?.length === 1 ? channelRefs.get(targets[0]!.ref) ?? opaque : opaque }
      if (fieldName === "permissionOverwrites") {
        const result: string[] = []
        for (const row of fieldValue as z.infer<typeof overwriteSchema>[]) { if (row.type.state !== "value" || row.type.value !== 0 || row.targetSymbol.state !== "value" || [row.allow, row.deny].some(bits => bits.state === "missing" || bits.state === "withheld")) return opaque; const targets = roleSymbols.get(key(row.targetSymbol.value)), target = targets?.length === 1 ? roleRefs.get(targets[0]!.ref) : undefined; if (!target) return opaque; result.push(JSON.stringify({ target, allow: row.allow, deny: row.deny })) }
        return result.sort()
      }
      return fieldValue
    }
    function compare(resource: "role" | "channel" | "settings", leftRef: string, rightRef: string, a: Record<string, unknown>, b: Record<string, unknown>, fields: readonly (typeof FIELDS[number])[]): void {
      for (const fieldName of fields) {
        if (fieldName === "providerSymbol" || fieldName === "parentSymbol" || fieldName === "afkChannelSymbol" || fieldName === "systemChannelSymbol") continue
        const l = a[fieldName] as PublicTemplateField<unknown>, r = b[fieldName] as PublicTemplateField<unknown>
        let equal = JSON.stringify(l) === JSON.stringify(r), unavailable = l.state === "missing" || l.state === "withheld" || r.state === "missing" || r.state === "withheld"
        if (l.state === "value" && r.state === "value") { const lv = semantic(fieldName, l.value, "left"), rv = semantic(fieldName, r.value, "right"); if (lv === opaque || rv === opaque) { unavailableFields++; continue }; equal = JSON.stringify(lv) === JSON.stringify(rv) }
        if (unavailable) unavailableFields++; else comparedFields++
        if (!equal) differences.push({ resource, leftRef, rightRef, field: fieldName, leftState: l.state, rightState: r.state })
      }
    }
    for (const pair of roleMatches.matched) compare("role", pair.leftRef, pair.rightRef, leftRoles.find(row => row.ref === pair.leftRef)! as unknown as Record<string, unknown>, rightRoles.find(row => row.ref === pair.rightRef)! as unknown as Record<string, unknown>, ROLE_FIELDS)
    for (const pair of channelMatches.matched) compare("channel", pair.leftRef, pair.rightRef, leftChannels.find(row => row.ref === pair.leftRef)! as unknown as Record<string, unknown>, rightChannels.find(row => row.ref === pair.rightRef)! as unknown as Record<string, unknown>, CHANNEL_FIELDS)
    compare("settings", "settings", "settings", left.graph.settings, right.graph.settings, SETTING_FIELDS)
    const findings: Finding[] = []
    if (roleMatches.ambiguousLeft.length || roleMatches.ambiguousRight.length || channelMatches.ambiguousLeft.length || channelMatches.ambiguousRight.length) findings.push(finding("COMPARISON_AMBIGUOUS", []))
    if (parsed.left.kind === "guild-blueprint-capture" || parsed.right.kind === "guild-blueprint-capture") findings.push(finding("CAPTURE_PROJECTION_LOSS", []))
    const result: PublicTemplateComparisonResult = { schemaVersion: 1, kind: "public-template-structure-comparison", provenance: { left: parsed.left.kind === "analysis" ? "caller-retained-analysis" : "caller-retained-blueprint-capture", right: parsed.right.kind === "analysis" ? "caller-retained-analysis" : "caller-retained-blueprint-capture", liveAuthority: false }, roles: roleMatches, channels: channelMatches, differences, findings, coverage: { left: left.coverage, right: right.coverage, comparedFields, changedFields: differences.length, unavailableFields, unresolvedReferences: left.coverage.unresolvedReferenceCount + right.coverage.unresolvedReferenceCount + unmappedReferences(left, leftRoleRefs, leftChannelRefs) + unmappedReferences(right, rightRoleRefs, rightChannelRefs) }, privacy: { comparedValues: "omitted", callerText: "omitted", persistence: "none" }, limitations: ["caller-retained-only", "unmatched-does-not-prove-live-absence", "no-write-authority"] }
    return publicTemplateComparisonResultSchema.parse(capturePublicTemplateValue(result))
  } catch { return invalid() }
}
