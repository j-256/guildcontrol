import { randomBytes } from "node:crypto"
import { types } from "node:util"
import { DISCORD_LIMITS, DISCORD_SNOWFLAKE_MAX, INVITE_LIMITS, ONBOARDING_LIMITS, SCHEMA_VERSION } from "./constants.js"
import { DIRECT_GUILD_CHANNEL_TYPES, exactGatewayChannelLayout, reconcileGuildChannelHttpEvidence, sameGatewayChannelLayout } from "./guild-channel-evidence.js"
import type { GatewayChannelLayoutSnapshot, GatewayChannelLayoutSource } from "./gateway-channel-layout.js"
import { evaluateGuildSecurityAudit, type GuildSecurityAuditEvidence, type GuildSecurityAuditEvaluation, type GuildSecurityAuditRole, type GuildSecurityAuditSection } from "./guild-security-audit.js"
import { createInviteReference } from "./invite-service.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { ALL_KNOWN_PERMISSION_BITS, DISCORD_PERMISSIONS } from "./permissions.js"
import type { DiscordChannel, RequestOptions } from "./types.js"

export interface GuildSecurityAuditRequest { readonly guildId: string }
export interface GuildSecurityAuditResult extends GuildSecurityAuditEvaluation { readonly applicationId: string; readonly botId: string; readonly guildId: string; readonly schemaVersion: number; readonly status: "ok" }
type Read = (options?: RequestOptions) => Promise<unknown>
type GuildRead = (guildId: string, options?: RequestOptions) => Promise<unknown>
export interface GuildSecurityAuditClient {
 getCurrentApplication?: Read; getCurrentUser?: Read; getGuildSecurityEvidence?: GuildRead; getGuildRoles?: GuildRead; getGuildChannels?: GuildRead
 getGuildMember?: (guildId: string, botId: string, options?: RequestOptions) => Promise<unknown>
 getGuildRoleMemberCounts?: GuildRead; getGuildOnboarding?: GuildRead; listGuildSecurityInvites?: GuildRead; listGuildWebhooks?: GuildRead; listGuildAutoModerationRules?: GuildRead
}
export interface GuildSecurityAuditServiceOptions { readonly client: GuildSecurityAuditClient; readonly policy: { assertGuildSecurityAuditable(guildId: string): void; channelIdReadable(channelId: string, parentId?: string | null): boolean }; readonly layoutSource?: Pick<GatewayChannelLayoutSource, "layoutEnabled" | "getChannelLayout">; readonly inviteReferenceKey?: Uint8Array }
const LIMITS = Object.freeze({ bytes: 8_388_608, nodes: 524_288, depth: 32, keys: 1_000, array: DISCORD_LIMITS.guildWebhooks, permissionCharacters: 256, keyBytes: 1_024, methodDepth: 16 })
const APPLY = Reflect.apply
const TYPED_PROTO = Object.getPrototypeOf(Uint8Array.prototype), BYTE_LENGTH = Object.getOwnPropertyDescriptor(TYPED_PROTO, "byteLength")!.get!, BUFFER = Object.getOwnPropertyDescriptor(TYPED_PROTO, "buffer")!.get!, SET = Uint8Array.prototype.set
const RESIZABLE = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "resizable")!.get!
const EARLY_ABORT_FLAG = (() => { const controller = new AbortController(), signal = controller.signal, before = Object.getOwnPropertyDescriptors(signal); controller.abort(); return Reflect.ownKeys(before).find(key => typeof key === "symbol" && Reflect.getOwnPropertyDescriptor(before, key)?.value?.value === false && Object.getOwnPropertyDescriptor(signal, key)?.value === true) })()
type Data = Record<string, unknown>
class GuildSecurityAuditError extends Error { constructor() { super("Discord guild security audit evidence is invalid or unavailable"); this.name = "GuildSecurityAuditError" } }
function fail(): never { throw new GuildSecurityAuditError() }
function cancelled(): never { throw new DOMException("Discord guild security audit cancelled", "AbortError") }
function assertActive(options: RequestOptions): void { captureGuildSecurityAuditRequestOptions(options) }
function safePrototypes(): void { if (Object.getPrototypeOf(Object.prototype) !== null || Object.getPrototypeOf(Array.prototype) !== Object.prototype || Object.getOwnPropertyDescriptor(Object.prototype, "toJSON") || Object.getOwnPropertyDescriptor(Array.prototype, "toJSON")) fail() }
function freeze<T>(value: T): T { if (value && typeof value === "object" && !Object.isFrozen(value)) { for (const child of Object.values(value)) freeze(child); Object.freeze(value) }; return value }
function capture<T>(value: T): T {
 try {
  safePrototypes(); let nodes = 0, bytes = 0; const active = new Set<object>()
  function copy(item: unknown, depth: number): unknown {
   if (++nodes > LIMITS.nodes || depth > LIMITS.depth) fail()
   if (item === null || typeof item === "boolean") return item
   if (typeof item === "number") { if (!Number.isFinite(item) || Object.is(item, -0)) fail(); return item }
   if (typeof item === "string") { encodeURIComponent(item); bytes += Buffer.byteLength(item); if (bytes > LIMITS.bytes) fail(); return item }
   if (!item || typeof item !== "object" || types.isProxy(item) || active.has(item)) fail()
   const array = Array.isArray(item), prototype = Object.getPrototypeOf(item), keys = Reflect.ownKeys(item)
   if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) fail()
   if (keys.some(key => typeof key !== "string" || key === "toJSON" || key === "__proto__")) fail()
   for (const key in item) if (!Object.hasOwn(item, key)) fail()
   active.add(item)
   try {
    if (array) { const length = Object.getOwnPropertyDescriptor(item, "length")!.value as number; if (length > LIMITS.array || keys.length !== length + 1) fail(); return Array.from({ length }, (_, index) => { const descriptor = Object.getOwnPropertyDescriptor(item, String(index)); if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail(); return copy(descriptor.value, depth + 1) }) }
    if (keys.length > LIMITS.keys) fail()
    const result: Data = Object.create(null) as Data
    for (const key of keys as string[]) { const descriptor = Object.getOwnPropertyDescriptor(item, key)!; if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail(); encodeURIComponent(key); bytes += Buffer.byteLength(key); if (bytes > LIMITS.bytes) fail(); result[key] = copy(descriptor.value, depth + 1) }
    return result
   } finally { active.delete(item) }
  }
  const result = copy(value, 0); safePrototypes(); if (Buffer.byteLength(JSON.stringify(result)) > LIMITS.bytes) fail(); return freeze(result as T)
 } catch { fail() }
}
function record(value: unknown, required: readonly string[] = [], allowed?: readonly string[]): Data { if (!value || typeof value !== "object" || Array.isArray(value)) fail(); const raw = value as Data; if (required.some(key => !Object.hasOwn(raw, key)) || allowed && Object.keys(raw).some(key => !allowed.includes(key))) fail(); return raw }
function list(value: unknown, maximum: number): unknown[] { if (!Array.isArray(value) || value.length > maximum) fail(); return value }
function id(value: unknown): string { if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail(); return value }
function integer(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) fail(); return value }
function bits(value: unknown): bigint { if (typeof value !== "string" || value.length > LIMITS.permissionCharacters || !/^(?:0|[1-9][0-9]*)$/u.test(value)) fail(); return BigInt(value) }
function ownOptions(value: unknown, allowed: readonly string[]): Data {
 if (!value || typeof value !== "object" || types.isProxy(value) || Array.isArray(value)) fail()
 const proto = Object.getPrototypeOf(value); if (proto !== Object.prototype && proto !== null) fail()
 const keys = Reflect.ownKeys(value); if (keys.some(key => typeof key !== "string" || !allowed.includes(key))) fail()
 const result: Data = Object.create(null) as Data
 for (const key of allowed) { const descriptor = Object.getOwnPropertyDescriptor(value, key); if (!descriptor) { if (key in value) fail(); continue }; if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail(); result[key] = descriptor.value }
 return result
}
export function captureGuildSecurityAuditRequest(value: unknown): Readonly<GuildSecurityAuditRequest> { try { const raw = record(capture(value), ["guildId"], ["guildId"]); return Object.freeze({ guildId: id(raw.guildId) }) } catch { fail() } }
export function captureGuildSecurityAuditRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
 const raw = ownOptions(value, ["signal"])
 try { return captureNativeRequestOptions(raw) } catch {
  const signal = raw.signal
  if (EARLY_ABORT_FLAG && signal && typeof signal === "object" && !types.isProxy(signal)) { const descriptor = Object.getOwnPropertyDescriptor(signal, EARLY_ABORT_FLAG); if (descriptor && Object.hasOwn(descriptor, "value") && descriptor.value === true) cancelled() }
  fail()
 }
}
function method<T>(object: unknown, name: string, optional = false): T {
 if (!object || typeof object !== "object" || types.isProxy(object)) fail()
 for (let current: object | null = object, depth = 0; current && current !== Object.prototype && depth < LIMITS.methodDepth; current = Object.getPrototypeOf(current) as object | null, depth++) {
  if (types.isProxy(current)) fail(); const descriptor = Object.getOwnPropertyDescriptor(current, name); if (!descriptor) continue
  if (!Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "function" || types.isProxy(descriptor.value)) fail()
  const operation = descriptor.value as (...args: unknown[]) => unknown; return ((...args: unknown[]) => APPLY(operation, object, args)) as T
 }
 if (optional) return undefined as T
 fail()
}
function optionalMethod<T>(object: unknown, name: string): T | undefined { try { return method<T>(object, name, true) } catch { return undefined } }
function keyCopy(value: unknown): Uint8Array { if (!value || types.isProxy(value) || !types.isUint8Array(value)) fail(); const length = BYTE_LENGTH.call(value) as number, buffer = BUFFER.call(value) as ArrayBuffer; if (length < 32 || length > LIMITS.keyBytes || types.isSharedArrayBuffer(buffer) || RESIZABLE.call(buffer)) fail(); const copied = new Uint8Array(length); SET.call(copied, value); return copied }
function unavailable<T>(reason: string): GuildSecurityAuditSection<T> { return { state: "unavailable", reasonCodes: [reason], data: null } }
function section<T>(data: T, reasons: string[] = []): GuildSecurityAuditSection<T> { return { state: reasons.length ? "partial" : "checked", reasonCodes: [...new Set(reasons)], data } }
function uniqueIds(values: unknown, maximum: number): string[] { const ids = list(values, maximum).map(id); if (new Set(ids).size !== ids.length) fail(); return ids }
function uniqueBy<T>(values: T[], key: (value: T) => string): T[] { if (new Set(values.map(key)).size !== values.length) fail(); return values }
function roleEvidence(raw: unknown, guildId: string): GuildSecurityAuditRole[] {
 const rows = list(raw, DISCORD_LIMITS.guildRoles).map(value => { const row = record(value, ["id", "position", "permissions", "managed"]); const roleId = id(row.id), position = integer(row.position); bits(row.permissions); if (typeof row.managed !== "boolean") fail(); let botId: string | null = null; if (Object.hasOwn(row, "tags")) { const tags = record(row.tags); if (Object.hasOwn(tags, "bot_id")) botId = id(tags.bot_id) }; return { id: roleId, position, permissions: row.permissions as string, managed: row.managed, botId } })
 const everyone = rows.find(row => row.id === guildId)
 if (rows.length < 1 || new Set(rows.map(row => row.id)).size !== rows.length || !everyone || everyone.position !== 0 || everyone.managed || everyone.botId !== null) fail()
 return rows
}
function channelProjection(value: unknown, guildId: string): DiscordChannel {
 const row = record(value, ["id", "guild_id", "type"]); if (row.guild_id !== guildId) fail()
 const projected: DiscordChannel = { id: id(row.id), guild_id: guildId, type: integer(row.type) }
 if (Object.hasOwn(row, "parent_id")) projected.parent_id = row.parent_id === null ? null : id(row.parent_id)
 if (Object.hasOwn(row, "position")) projected.position = integer(row.position)
 if (Object.hasOwn(row, "permission_overwrites")) {
  const seen = new Set<string>(); projected.permission_overwrites = list(row.permission_overwrites, DISCORD_LIMITS.channelPermissionOverwrites).map(value => { const entry = record(value, ["id", "type", "allow", "deny"]); const target = id(entry.id); if (entry.type !== 0 && entry.type !== 1 || seen.has(`${entry.type}:${target}`)) fail(); seen.add(`${entry.type}:${target}`); bits(entry.allow); bits(entry.deny); return { id: target, type: entry.type, allow: entry.allow as string, deny: entry.deny as string } })
 }
 return projected
}
export class GuildSecurityAuditService {
 readonly #client: GuildSecurityAuditClient; readonly #policy: GuildSecurityAuditServiceOptions["policy"]; readonly #layout: GuildSecurityAuditServiceOptions["layoutSource"]; readonly #key: Uint8Array
 constructor(options: GuildSecurityAuditServiceOptions) { try { const raw = ownOptions(options, ["client", "policy", "layoutSource", "inviteReferenceKey"]); this.#client = raw.client as GuildSecurityAuditClient; this.#policy = raw.policy as GuildSecurityAuditServiceOptions["policy"]; this.#layout = raw.layoutSource as GuildSecurityAuditServiceOptions["layoutSource"]; this.#key = keyCopy(Object.hasOwn(raw, "inviteReferenceKey") ? raw.inviteReferenceKey : randomBytes(32)) } catch { fail() } }
 async audit(applicationId: string, botId: string, input: GuildSecurityAuditRequest, supplied: RequestOptions = {}): Promise<Readonly<GuildSecurityAuditResult>> {
  const options = captureGuildSecurityAuditRequestOptions(supplied)
  try {
   const request = captureGuildSecurityAuditRequest(input), appId = id(applicationId), actorId = id(botId), guildId = request.guildId
   const scope = method<(guildId: string) => void>(this.#policy, "assertGuildSecurityAuditable"); scope(guildId); assertActive(options)
   const canRead = method<(channelId: string, parent?: string | null) => boolean>(this.#policy, "channelIdReadable")
   const guild = method<GuildRead>(this.#client, "getGuildSecurityEvidence"), roles = method<GuildRead>(this.#client, "getGuildRoles")
   const member = optionalMethod<NonNullable<GuildSecurityAuditClient["getGuildMember"]>>(this.#client, "getGuildMember"), channels = optionalMethod<GuildRead>(this.#client, "getGuildChannels"), counts = optionalMethod<GuildRead>(this.#client, "getGuildRoleMemberCounts"), onboarding = optionalMethod<GuildRead>(this.#client, "getGuildOnboarding"), invites = optionalMethod<GuildRead>(this.#client, "listGuildSecurityInvites"), webhooks = optionalMethod<GuildRead>(this.#client, "listGuildWebhooks"), automod = optionalMethod<GuildRead>(this.#client, "listGuildAutoModerationRules")
   const layoutRead = optionalMethod<(guildId: string) => GatewayChannelLayoutSnapshot>(this.#layout, "getChannelLayout")
   const read = async (operation: () => Promise<unknown>) => { assertActive(options); const result = await operation(); assertActive(options); return capture(result) }
   const optional = async <T>(port: GuildRead | undefined, project: (raw: unknown) => T, reasons: (data: T) => string[] = () => []): Promise<GuildSecurityAuditSection<T>> => { if (!port) return unavailable("source-unavailable"); let raw: unknown; try { raw = await read(() => port(guildId, options)) } catch { assertActive(options); return unavailable("request-failed") }; try { const data = project(raw); return section(data, reasons(data)) } catch { return unavailable("invalid-evidence") } }
   const core = await Promise.all([read(() => guild(guildId, options)), read(() => roles(guildId, options))]); const g = record(core[0], ["id", "ownerId", "verificationLevel", "explicitContentFilter", "mfaLevel", "approximateMemberCount"])
   if (g.id !== guildId) fail(); const ownerId = id(g.ownerId), roleRows = roleEvidence(core[1], guildId), roleMap = new Map(roleRows.map(role => [role.id, role]))
   const nullableNumber = (value: unknown) => value === null ? null : integer(value)
   const safety = { membershipScreeningEnabled: typeof g.membershipScreeningEnabled === "boolean" ? g.membershipScreeningEnabled : null, verificationLevel: nullableNumber(g.verificationLevel), explicitContentFilter: nullableNumber(g.explicitContentFilter), mfaLevel: nullableNumber(g.mfaLevel), approximateMemberCount: nullableNumber(g.approximateMemberCount) }
   const bot: GuildSecurityAuditEvidence["bot"] = await optional(member ? (guildId, options) => member(guildId, actorId, options) : undefined, value => { const raw = record(value, ["user", "roles"]), u = record(raw.user, ["id", "bot"]); if (u.id !== actorId || u.bot !== true) fail(); const roleIds = uniqueIds(raw.roles, DISCORD_LIMITS.guildRoles); if (roleIds.some(id => !roleMap.has(id))) fail(); return { roleIds } })
   let effective: bigint | null = null
   if (actorId === ownerId) effective = ALL_KNOWN_PERMISSION_BITS
   else if (bot.data) { effective = bits(roleMap.get(guildId)!.permissions); for (const roleId of bot.data.roleIds) effective |= bits(roleMap.get(roleId)!.permissions); if ((effective & DISCORD_PERMISSIONS.ADMINISTRATOR) !== 0n) effective |= ALL_KNOWN_PERMISSION_BITS }
   const allowed = (name: "MANAGE_GUILD" | "MANAGE_WEBHOOKS") => effective !== null && (effective & DISCORD_PERMISSIONS[name]) !== 0n
   const gated = <T>(name: "MANAGE_GUILD" | "MANAGE_WEBHOOKS", operation: () => Promise<GuildSecurityAuditSection<T>>) => effective === null ? Promise.resolve(unavailable<T>("permission-unavailable")) : allowed(name) ? operation() : Promise.resolve(unavailable<T>("permission-missing"))
   const channelSection = async (): Promise<GuildSecurityAuditEvidence["channels"]> => {
    if (!channels) return unavailable("source-unavailable")
    let before: GatewayChannelLayoutSnapshot | undefined
    if (layoutRead) try { before = exactGatewayChannelLayout(capture(layoutRead(guildId)), guildId) } catch {}
    let raw: unknown
    try { raw = await read(() => channels(guildId, options)) } catch { assertActive(options); return unavailable("request-failed") }
    try {
     const http = list(raw, DISCORD_LIMITS.guildChannels).map(row => channelProjection(row, guildId)); if (new Set(http.map(row => row.id)).size !== http.length) fail()
     let selected = http, hidden: number | null = null, gatewayCount: number | null = null; const reasons: string[] = []
     if (before && layoutRead) try { const after = exactGatewayChannelLayout(capture(layoutRead(guildId)), guildId); if (!sameGatewayChannelLayout(before, after)) { reasons.push("gateway-drift") } else { const reconciled = reconcileGuildChannelHttpEvidence(http, guildId, after); selected = reconciled.channels; hidden = after.channels.filter(row => row.obfuscated).length; gatewayCount = after.channels.length } } catch { reasons.push("gateway-unavailable") }
     else reasons.push("gateway-unavailable")
     const scoped = selected.filter(channel => { const value = canRead(channel.id, channel.parent_id); if (typeof value !== "boolean") fail(); return value }), excluded = selected.length - scoped.length
     const unsupported = scoped.filter(channel => !DIRECT_GUILD_CHANNEL_TYPES.has(channel.type)).length
     if (hidden === null || hidden > 0) reasons.push("hidden-channels"); if (excluded) reasons.push("channel-scope-restricted"); if (unsupported) reasons.push("unsupported-channels")
     if (scoped.some(channel => channel.permission_overwrites?.some(row => ((bits(row.allow) | bits(row.deny)) & ~ALL_KNOWN_PERMISSION_BITS) !== 0n))) reasons.push("unknown-permission-bits")
     return section({ channels: scoped, coverage: { httpChannelCount: http.length, inScopeChannelCount: scoped.length, excludedChannelCount: excluded, hiddenChannelCount: hidden, unsupportedChannelCount: unsupported, gatewayChannelCount: gatewayCount } }, reasons)
    } catch { return unavailable("invalid-evidence") }
   }
   const roleCounts = () => optional(counts, raw => { const rows = record(raw), data: Record<string, number> = Object.create(null) as Record<string, number>; for (const [roleId, value] of Object.entries(rows)) { if (id(roleId) === guildId || !roleMap.has(roleId)) fail(); data[roleId] = integer(value) }; return data }, data => roleRows.some(row => row.id !== guildId && !Object.hasOwn(data, row.id)) ? ["role-holder-count-unavailable"] : [])
   const onboard = () => optional(onboarding, raw => { const row = record(raw, ["guildId", "enabled", "prompts"]); if (row.guildId !== guildId || typeof row.enabled !== "boolean") fail(); const ids: string[] = []; let total = 0; for (const prompt of list(row.prompts, ONBOARDING_LIMITS.auditPrompts)) for (const choice of list(record(prompt, ["options"]).options, ONBOARDING_LIMITS.auditOptionsPerPrompt)) { if (++total > ONBOARDING_LIMITS.auditTotalOptions) fail(); ids.push(...uniqueIds(record(choice, ["roleIds"]).roleIds, ONBOARDING_LIMITS.auditReferencesPerOption)) }; return { enabled: row.enabled, roleIds: [...new Set(ids)] } }, data => data.roleIds.some(id => !roleMap.has(id)) ? ["referenced-role-unavailable"] : [])
   const invitation = () => optional(invites, raw => uniqueBy(list(raw, INVITE_LIMITS.inventory).map(value => { const row = record(value, ["code", "channelId", "roleIds", "maxAge", "maxUses"]); if (typeof row.code !== "string" || row.code.length < 1 || row.code.length > INVITE_LIMITS.codeCharacters || row.code === "." || row.code === ".." || /[\u0000-\u001f\u007f]/u.test(row.code)) fail(); if (row.channelId !== null) id(row.channelId); return { reference: createInviteReference(this.#key, guildId, row.code), roleIds: row.roleIds === null ? null : uniqueIds(row.roleIds, DISCORD_LIMITS.guildRoles), maxAge: nullableNumber(row.maxAge), maxUses: nullableNumber(row.maxUses) } }), row => row.reference), data => { const reasons: string[] = []; if (data.some(row => row.roleIds === null)) reasons.push("missing-invite-role-metadata"); if (data.some(row => row.maxAge === null || row.maxUses === null)) reasons.push("missing-invite-lifetime-metadata"); if (data.some(row => row.roleIds?.some(id => !roleMap.has(id)))) reasons.push("referenced-role-unavailable"); return reasons })
   const hooks = () => optional(webhooks, raw => uniqueBy(list(raw, DISCORD_LIMITS.guildWebhooks).map(value => { const row = record(value, ["id", "type"]); if (Object.hasOwn(row, "guildId") && row.guildId !== null && row.guildId !== guildId) fail(); return { id: id(row.id), type: integer(row.type) } }), row => row.id))
   const rules = () => optional(automod, raw => uniqueBy(list(raw, DISCORD_LIMITS.autoModerationRules).map(value => { const row = record(value, ["id", "guildId", "enabled", "trigger"]), trigger = record(row.trigger, ["type"]); if (row.guildId !== guildId || typeof row.enabled !== "boolean") fail(); return { id: id(row.id), enabled: row.enabled, triggerType: integer(trigger.type) } }), row => row.id))
   const [channelData, countData, onboardingData, inviteData, webhookData, automodData] = await Promise.all([channelSection(), roleCounts(), gated("MANAGE_GUILD", onboard), gated("MANAGE_GUILD", invitation), gated("MANAGE_WEBHOOKS", hooks), gated("MANAGE_GUILD", rules)])
   assertActive(options)
   const evidence: GuildSecurityAuditEvidence = { guildId, ownerId, botId: actorId, safety, roles: roleRows, bot, channels: channelData, roleCounts: countData, onboarding: onboardingData, invites: inviteData, webhooks: webhookData, automod: automodData }
   return capture({ ...evaluateGuildSecurityAudit(evidence), schemaVersion: SCHEMA_VERSION, status: "ok", applicationId: appId, botId: actorId, guildId }) as Readonly<GuildSecurityAuditResult>
  } catch { assertActive(options); fail() }
 }
}
