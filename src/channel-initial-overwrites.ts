import { types as utilTypes } from "node:util"

import { DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { DISCORD_CHANNEL_PERMISSION_NAMES, DISCORD_PERMISSIONS, discordPermissionBitfield, type DiscordChannelPermissionName } from "./permissions.js"
import type { RequestOptions } from "./types.js"

export const INITIAL_CHANNEL_OVERWRITE_LIMITS = Object.freeze({ rows: 100 })
export type InitialChannelOverwriteTarget = { kind: "everyone" } | { kind: "role"; roleId: string } | { kind: "member"; userId: string } | { kind: "connector" }
export type InitialChannelOverwriteState = "allow" | "deny" | "inherit"
export interface InitialChannelOverwriteChange { permission: DiscordChannelPermissionName; state: InitialChannelOverwriteState }
type Base = { base: "empty"; acknowledgeParentReplacement?: true } | { base: "parent" }
export type InitialChannelOverwriteSelection = Base & ({ mode: "explicit"; targets: readonly { target: InitialChannelOverwriteTarget; changes: readonly InitialChannelOverwriteChange[] }[] } | { mode: "restricted-view"; audience: readonly ({ kind: "role"; roleId: string } | { kind: "member"; userId: string })[]; connectorView: "allow" })
export type InitialChannelOverwrites = InitialChannelOverwriteSelection
export type NormalizedInitialChannelOverwrites = InitialChannelOverwriteSelection
export interface InitialChannelOverwriteRow { id: string; type: 0 | 1; allow: string; deny: string }
export interface InitialChannelResolvedOverwriteTarget { id: string; type: 0 | 1; target: InitialChannelOverwriteTarget }
export interface InitialChannelNamedOverwriteRow extends InitialChannelResolvedOverwriteTarget { allow: DiscordChannelPermissionName[]; deny: DiscordChannelPermissionName[] }
export interface InitialChannelOverwriteDiff extends InitialChannelResolvedOverwriteTarget {
  before: InitialChannelNamedOverwriteRow | null
  after: InitialChannelNamedOverwriteRow | null
  changes: { permission: DiscordChannelPermissionName; before: InitialChannelOverwriteState; after: InitialChannelOverwriteState }[]
  reason: "explicit" | "restricted-view" | "parent-replacement"
}
export interface InitialChannelOverwriteCompilation {
  mode: "explicit" | "restricted-view"
  base: "empty" | "parent"
  permissionOverwrites: InitialChannelOverwriteRow[]
  overwrites: InitialChannelNamedOverwriteRow[]
  parentOverwrites: InitialChannelNamedOverwriteRow[]
  diffs: InitialChannelOverwriteDiff[]
  discardedParentOverwrites: InitialChannelNamedOverwriteRow[]
  selectedTargets: InitialChannelResolvedOverwriteTarget[]
  modifiedTargets: InitialChannelResolvedOverwriteTarget[]
  retainedPositiveTargets: InitialChannelResolvedOverwriteTarget[]
  inheritedPositiveOverwrites: InitialChannelNamedOverwriteRow[]
  requiredRoleScopeIds: string[]
  requiredUserScopeIds: string[]
  requiredMemberIds: string[]
  outgoingPermissionNames: DiscordChannelPermissionName[]
  parentSyncExpected: boolean | null
  parentReplacementAcknowledged: boolean
  memberViewDenialIds: string[]
  residualViewGrantRemovals: InitialChannelResolvedOverwriteTarget[]
}
export interface CompileInitialChannelOverwritesInput { selection: InitialChannelOverwriteSelection; guildId: string; botId: string; parentId: string | null; parentOverwrites: unknown }

const GRAPH_LIMITS = Object.freeze({ depth: 24, nodes: 100_000, array: 1_000, keys: 128, keyCharacters: 256, bytes: 2_500_000 })
const CHANNEL_MASK = discordPermissionBitfield(DISCORD_CHANNEL_PERMISSION_NAMES)
const VIEW = DISCORD_PERMISSIONS.VIEW_CHANNEL
const SIGNAL_ABORTED = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!
const SIGNAL_ABORT = AbortSignal.prototype.throwIfAborted
const SIGNAL_ANY = AbortSignal.any.bind(AbortSignal)
const TARGET_ORDER = Object.freeze({ everyone: 0, role: 1, member: 2, connector: 3 })
export type InitialChannelOverwriteEvidenceReason = "input-evidence" | "overwrite-evidence" | "capacity"
export class InitialChannelOverwriteEvidenceError extends RangeError {
  override name = "InitialChannelOverwriteEvidenceError"
  readonly reasonCode: InitialChannelOverwriteEvidenceReason
  constructor(reasonCode: InitialChannelOverwriteEvidenceReason = "input-evidence") {
    if (!["input-evidence", "overwrite-evidence", "capacity"].includes(reasonCode)) throw new RangeError("Initial channel overwrite error reason is invalid")
    super("Initial channel overwrite selection or complete policy evidence is invalid or unavailable")
    this.reasonCode = reasonCode
  }
}
interface BitRow { id: string; type: 0 | 1; allow: bigint; deny: bigint }
function fail(reason: InitialChannelOverwriteEvidenceReason = "input-evidence"): never { throw new InitialChannelOverwriteEvidenceError(reason) }
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail()
  return value
}
function compareIds(left: string, right: string): number { return BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0 }
function record(value: unknown, allowed?: readonly string[], required: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value)) fail()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) fail()
  const keys = Reflect.ownKeys(value)
  if (keys.length > GRAPH_LIMITS.keys) fail()
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const key of keys) {
    if (typeof key !== "string" || key.length > GRAPH_LIMITS.keyCharacters || allowed && !allowed.includes(key)) fail()
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!("value" in descriptor) || !descriptor.enumerable) fail()
    result[key] = descriptor.value
  }
  if (required.some(key => !Object.hasOwn(result, key))) fail()
  return result
}
function boundedArray(value: unknown, minimum: number = 0, maximum: number = INITIAL_CHANNEL_OVERWRITE_LIMITS.rows): unknown[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) fail(value && Array.isArray(value) && value.length > maximum ? "capacity" : "input-evidence")
  return value
}
function names(bits: bigint): DiscordChannelPermissionName[] { return DISCORD_CHANNEL_PERMISSION_NAMES.filter(name => (bits & DISCORD_PERMISSIONS[name]) !== 0n) }
function bits(value: unknown): bigint {
  if (typeof value !== "string" || value.length > 64 || !/^(0|[1-9][0-9]*)$/u.test(value)) fail("overwrite-evidence")
  const parsed = BigInt(value)
  if ((parsed & ~CHANNEL_MASK) !== 0n) fail("overwrite-evidence")
  return parsed
}

export function captureInitialChannelOverwriteValue<T>(value: T): T {
  let count = 0
  let bytes = 0
  const active = new Set<object>()
  function copy(item: unknown, depth: number): unknown {
    if (++count > GRAPH_LIMITS.nodes || depth > GRAPH_LIMITS.depth) fail()
    if (item === null || typeof item === "boolean") return item
    if (typeof item === "number") { if (!Number.isFinite(item)) fail(); return item }
    if (typeof item === "string") {
      bytes += Buffer.byteLength(item, "utf8")
      if (bytes > GRAPH_LIMITS.bytes) fail()
      try { encodeURIComponent(item) } catch { fail() }
      return item
    }
    if (!item || typeof item !== "object" || utilTypes.isProxy(item) || active.has(item)) fail()
    active.add(item)
    try {
      if (Array.isArray(item)) {
        if (Object.getPrototypeOf(item) !== Array.prototype || item.length > GRAPH_LIMITS.array || Reflect.ownKeys(item).length !== item.length + 1) fail()
        return Object.freeze(Array.from({ length: item.length }, (_, index) => {
          const descriptor = Object.getOwnPropertyDescriptor(item, String(index))
          if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail()
          return copy(descriptor.value, depth + 1)
        }))
      }
      const data = record(item)
      const result: Record<string, unknown> = {}
      for (const key of Object.keys(data)) {
        bytes += Buffer.byteLength(key, "utf8")
        if (bytes > GRAPH_LIMITS.bytes) fail()
        Object.defineProperty(result, key, { value: copy(data[key], depth + 1), enumerable: true, writable: true, configurable: true })
      }
      return Object.freeze(result)
    } finally { active.delete(item) }
  }
  const captured = copy(value, 0)
  if (Buffer.byteLength(JSON.stringify(captured), "utf8") > GRAPH_LIMITS.bytes) fail()
  return captured as T
}

export function captureInitialChannelOverwriteRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  const data = record(value, ["signal"])
  const signal = data.signal
  if (signal === undefined) return Object.freeze({})
  if (!signal || typeof signal !== "object" || utilTypes.isProxy(signal) || Object.getPrototypeOf(signal) !== AbortSignal.prototype) fail()
  for (const key of Reflect.ownKeys(signal)) {
    const descriptor = Object.getOwnPropertyDescriptor(signal, key)!
    if (typeof key === "string" || !("value" in descriptor) || descriptor.value && typeof descriptor.value === "object" && utilTypes.isProxy(descriptor.value)) fail()
  }
  try {
    SIGNAL_ABORTED.call(signal)
    SIGNAL_ABORT.call(signal)
    return Object.freeze({ signal: SIGNAL_ANY([signal as AbortSignal]) })
  } catch { fail() }
}

function target(value: unknown, audience = false): InitialChannelOverwriteTarget {
  const data = record(value)
  if (data.kind === "everyone" || data.kind === "connector") {
    if (audience || Object.keys(data).length !== 1) fail()
    return { kind: data.kind }
  }
  if (data.kind === "role") {
    record(data, ["kind", "roleId"], ["kind", "roleId"])
    return { kind: "role", roleId: id(data.roleId) }
  }
  if (data.kind === "member") {
    record(data, ["kind", "userId"], ["kind", "userId"])
    return { kind: "member", userId: id(data.userId) }
  }
  fail()
}
function targetKey(value: InitialChannelOverwriteTarget): string { return value.kind === "role" ? `role:${value.roleId}` : value.kind === "member" ? `member:${value.userId}` : value.kind }
function targetId(value: InitialChannelOverwriteTarget): string | null { return value.kind === "role" ? value.roleId : value.kind === "member" ? value.userId : null }
function compareTargets(left: InitialChannelOverwriteTarget, right: InitialChannelOverwriteTarget): number {
  return TARGET_ORDER[left.kind] - TARGET_ORDER[right.kind] || (targetId(left) && targetId(right) ? compareIds(targetId(left)!, targetId(right)!) : 0)
}
export function normalizeInitialChannelOverwrites(value: unknown): NormalizedInitialChannelOverwrites {
  const data = record(captureInitialChannelOverwriteValue(value))
  if (data.base !== "empty" && data.base !== "parent" || data.mode !== "explicit" && data.mode !== "restricted-view") fail()
  const acknowledgement = Object.hasOwn(data, "acknowledgeParentReplacement")
  if (acknowledgement && (data.base !== "empty" || data.acknowledgeParentReplacement !== true)) fail()
  const base = data.base === "parent" ? { base: "parent" as const } : { base: "empty" as const, ...(acknowledgement ? { acknowledgeParentReplacement: true as const } : {}) }
  const seen = new Set<string>()
  const seenIds = new Set<string>()
  function select(value: InitialChannelOverwriteTarget): void {
    const selectedId = targetId(value)
    if (seen.has(targetKey(value)) || selectedId !== null && seenIds.has(selectedId)) fail()
    seen.add(targetKey(value))
    if (selectedId !== null) seenIds.add(selectedId)
  }
  if (data.mode === "explicit") {
    record(data, ["mode", "base", "targets", "acknowledgeParentReplacement"], ["mode", "base", "targets"])
    const targets = boundedArray(data.targets).map(value => {
      const item = record(value, ["target", "changes"], ["target", "changes"])
      const selected = target(item.target)
      select(selected)
      const permissions = new Set<DiscordChannelPermissionName>()
      const changes = boundedArray(item.changes, 1, DISCORD_CHANNEL_PERMISSION_NAMES.length).map(value => {
        const change = record(value, ["permission", "state"], ["permission", "state"])
        if (!(DISCORD_CHANNEL_PERMISSION_NAMES as readonly unknown[]).includes(change.permission) || change.state !== "allow" && change.state !== "deny" && change.state !== "inherit") fail()
        const permission = change.permission as DiscordChannelPermissionName
        if (permissions.has(permission) || selected.kind === "connector" && (permission !== "VIEW_CHANNEL" || change.state !== "allow")) fail()
        permissions.add(permission)
        return { permission, state: change.state as InitialChannelOverwriteState }
      }).sort((left, right) => DISCORD_CHANNEL_PERMISSION_NAMES.indexOf(left.permission) - DISCORD_CHANNEL_PERMISSION_NAMES.indexOf(right.permission))
      return { target: selected, changes }
    }).sort((left, right) => compareTargets(left.target, right.target))
    return captureInitialChannelOverwriteValue({ ...base, mode: "explicit", targets })
  }
  record(data, ["mode", "base", "audience", "connectorView", "acknowledgeParentReplacement"], ["mode", "base", "audience", "connectorView"])
  if (data.connectorView !== "allow") fail()
  const audience = boundedArray(data.audience).map(value => {
    const selected = target(value, true)
    if (selected.kind !== "role" && selected.kind !== "member") fail()
    select(selected)
    return selected
  }).sort(compareTargets)
  return captureInitialChannelOverwriteValue({ ...base, mode: "restricted-view", audience, connectorView: "allow" })
}

export function canonicalInitialChannelOverwriteRows(value: unknown): InitialChannelOverwriteRow[] {
  const rows = boundedArray(captureInitialChannelOverwriteValue(value))
  const seen = new Set<string>()
  return rows.map(value => {
    const data = record(value, ["id", "type", "allow", "deny"], ["id", "type", "allow", "deny"])
    const targetId = id(data.id)
    if (data.type !== 0 && data.type !== 1 || seen.has(targetId)) fail("overwrite-evidence")
    seen.add(targetId)
    const allow = bits(data.allow); const deny = bits(data.deny)
    if ((allow & deny) !== 0n) fail("overwrite-evidence")
    return { id: targetId, type: data.type as 0 | 1, allow: allow.toString(), deny: deny.toString() }
  }).sort((left, right) => compareIds(left.id, right.id))
}
export function initialChannelOverwriteRowsEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonicalInitialChannelOverwriteRows(left)) === JSON.stringify(canonicalInitialChannelOverwriteRows(right))
}

export function compileInitialChannelOverwrites(input: CompileInitialChannelOverwritesInput): InitialChannelOverwriteCompilation {
  const data = record(captureInitialChannelOverwriteValue(input), ["selection", "guildId", "botId", "parentId", "parentOverwrites"], ["selection", "guildId", "botId", "parentId", "parentOverwrites"])
  const selection = normalizeInitialChannelOverwrites(data.selection)
  const guildId = id(data.guildId); const botId = id(data.botId)
  if (guildId === botId) fail()
  const parentId = data.parentId === null ? null : id(data.parentId)
  const parent = canonicalInitialChannelOverwriteRows(data.parentOverwrites)
  if (parentId === null && (selection.base === "parent" || parent.length || "acknowledgeParentReplacement" in selection)) fail()
  if (parentId !== null && selection.base === "empty" && selection.acknowledgeParentReplacement !== true) fail()
  const parentBits: BitRow[] = parent.map(value => ({ ...value, allow: BigInt(value.allow), deny: BigInt(value.deny) }))
  const types = new Map<string, 0 | 1>([[guildId, 0], [botId, 1]])
  function claim(id: string, type: 0 | 1): void { if (types.has(id) && types.get(id) !== type) fail("overwrite-evidence"); types.set(id, type) }
  for (const row of parentBits) claim(row.id, row.type)
  function resolve(value: InitialChannelOverwriteTarget): InitialChannelResolvedOverwriteTarget {
    if (value.kind === "role" && value.roleId === guildId || value.kind === "member" && value.userId === botId) fail()
    const resolved = value.kind === "everyone" ? { id: guildId, type: 0 as const, target: value }
      : value.kind === "connector" ? { id: botId, type: 1 as const, target: value }
        : value.kind === "role" ? { id: value.roleId, type: 0 as const, target: value }
          : { id: value.userId, type: 1 as const, target: value }
    claim(resolved.id, resolved.type)
    return resolved
  }
  function identity(row: Pick<BitRow, "id" | "type">): InitialChannelResolvedOverwriteTarget {
    return { id: row.id, type: row.type, target: row.id === guildId ? { kind: "everyone" } : row.id === botId ? { kind: "connector" } : row.type === 0 ? { kind: "role", roleId: row.id } : { kind: "member", userId: row.id } }
  }
  function named(row: BitRow): InitialChannelNamedOverwriteRow { return { ...identity(row), allow: names(row.allow), deny: names(row.deny) } }
  const output = new Map<string, BitRow>((selection.base === "parent" ? parentBits : []).map(value => [value.id, { ...value }]))
  const selected = new Map<string, InitialChannelResolvedOverwriteTarget>()
  const touched = new Map<string, bigint>()
  const residual: InitialChannelResolvedOverwriteTarget[] = []
  function change(resolved: InitialChannelResolvedOverwriteTarget, permission: DiscordChannelPermissionName, state: InitialChannelOverwriteState): void {
    const bit = DISCORD_PERMISSIONS[permission]
    const before = output.get(resolved.id) ?? { id: resolved.id, type: resolved.type, allow: 0n, deny: 0n }
    const after = { ...before, allow: before.allow & ~bit, deny: before.deny & ~bit }
    if (state === "allow") after.allow |= bit
    if (state === "deny") after.deny |= bit
    touched.set(resolved.id, (touched.get(resolved.id) ?? 0n) | bit)
    if (after.allow === 0n && after.deny === 0n) output.delete(resolved.id)
    else output.set(resolved.id, after)
  }
  if (selection.mode === "explicit") {
    for (const item of selection.targets) {
      const resolved = resolve(item.target)
      if (selected.has(resolved.id)) fail()
      selected.set(resolved.id, resolved)
      for (const selectedChange of item.changes) change(resolved, selectedChange.permission, selectedChange.state)
    }
  } else {
    for (const item of [{ kind: "everyone" } as const, { kind: "connector" } as const, ...selection.audience]) {
      const resolved = resolve(item)
      if (selected.has(resolved.id)) fail()
      selected.set(resolved.id, resolved)
    }
    for (const row of [...output.values()]) {
      if (!selected.has(row.id) && (row.allow & VIEW) !== 0n) {
        const resolved = identity(row)
        residual.push(resolved)
        change(resolved, "VIEW_CHANNEL", "inherit")
      }
    }
    for (const resolved of selected.values()) change(resolved, "VIEW_CHANNEL", resolved.id === guildId ? "deny" : "allow")
  }
  if (output.size > INITIAL_CHANNEL_OVERWRITE_LIMITS.rows) fail("capacity")
  const final = [...output.values()].sort((left, right) => compareIds(left.id, right.id))
  const raw = final.map(row => ({ id: row.id, type: row.type, allow: row.allow.toString(), deny: row.deny.toString() }))
  const parentMap = new Map(parentBits.map(row => [row.id, row]))
  const diffs: InitialChannelOverwriteDiff[] = []
  function state(row: BitRow | undefined, permission: DiscordChannelPermissionName): InitialChannelOverwriteState {
    return row && (row.allow & DISCORD_PERMISSIONS[permission]) !== 0n ? "allow" : row && (row.deny & DISCORD_PERMISSIONS[permission]) !== 0n ? "deny" : "inherit"
  }
  for (const rowId of [...new Set([...parentMap.keys(), ...output.keys()])].sort(compareIds)) {
    const before = parentMap.get(rowId); const after = output.get(rowId)
    if (before && after && before.type === after.type && before.allow === after.allow && before.deny === after.deny) continue
    diffs.push({ ...identity((after ?? before)!), before: before ? named(before) : null, after: after ? named(after) : null,
      changes: DISCORD_CHANNEL_PERMISSION_NAMES.filter(permission => state(before, permission) !== state(after, permission)).map(permission => ({ permission, before: state(before, permission), after: state(after, permission) })),
      reason: parentId !== null && selection.base === "empty" && before ? "parent-replacement" : selection.mode,
    })
  }
  const discarded = selection.base === "empty" && parentId !== null ? parentBits : []
  const inherited = selection.base === "parent" ? parentBits.flatMap(row => {
    const after = output.get(row.id)
    const allow = row.allow & (after?.allow ?? 0n) & ~(touched.get(row.id) ?? 0n)
    return allow === 0n ? [] : [named({ ...row, allow, deny: 0n })]
  }) : []
  const roleScopes = new Set<string>(); const userScopes = new Set<string>(); const memberIds = new Set<string>()
  function scope(value: InitialChannelResolvedOverwriteTarget): void {
    if (value.type === 0) { if (value.id !== guildId) roleScopes.add(value.id) }
    else if (value.id !== botId) userScopes.add(value.id)
  }
  for (const value of selected.values()) { scope(value); if (value.type === 1 && value.id !== botId) memberIds.add(value.id) }
  for (const value of diffs) scope(value)
  for (const value of discarded) {
    scope(identity(value))
    if (value.id === botId && (!selected.has(botId) || ((value.allow | value.deny) & ~VIEW) !== 0n)) userScopes.add(botId)
  }
  for (const value of inherited) {
    scope(value)
    if (value.type === 1) { userScopes.add(value.id); memberIds.add(value.id) }
  }
  for (const userId of userScopes) memberIds.add(userId)
  return captureInitialChannelOverwriteValue({
    mode: selection.mode, base: selection.base, permissionOverwrites: raw, overwrites: final.map(named), parentOverwrites: parentBits.map(named), diffs,
    discardedParentOverwrites: discarded.map(named), selectedTargets: [...selected.values()].sort((left, right) => compareIds(left.id, right.id)),
    modifiedTargets: diffs.map(({ id, type, target }) => ({ id, type, target })), retainedPositiveTargets: inherited.map(({ id, type, target }) => ({ id, type, target })), inheritedPositiveOverwrites: inherited,
    requiredRoleScopeIds: [...roleScopes].sort(compareIds), requiredUserScopeIds: [...userScopes].sort(compareIds), requiredMemberIds: [...memberIds].sort(compareIds),
    outgoingPermissionNames: names(final.reduce((mask, row) => mask | row.allow | row.deny, 0n)), parentSyncExpected: parentId === null ? null : initialChannelOverwriteRowsEqual(raw, parent),
    parentReplacementAcknowledged: parentId !== null && selection.base === "empty", memberViewDenialIds: final.filter(row => row.type === 1 && (row.deny & VIEW) !== 0n).map(row => row.id),
    residualViewGrantRemovals: residual.sort((left, right) => compareIds(left.id, right.id)),
  })
}
