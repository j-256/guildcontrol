import { CONNECTOR_LIMITS, DISCORD_CHANNEL_TYPES, DISCORD_SNOWFLAKE_MAX, INVITE_LIMITS } from "./constants.js"
import { InviteEvidenceError } from "./errors.js"
import { exactIsoTimestampInstant } from "./exact-iso-timestamp.js"
import { captureInviteTargetAuditValue } from "./invite-target-audit.js"

export interface InviteTargetChangeNativeView {
  type: 0
  guildId: string
  channelId: string
  inviterUserId: string | null
  createdAt: string
  expiresAt: string | null
  maxAgeSeconds: number
  maxUses: number
  uses: number
  temporaryMembership: boolean
  flags: number
  roleIds: readonly string[]
  target: { kind: "ordinary" }
}
declare const snapshotBrand: unique symbol
export interface InviteTargetNativeSnapshot { readonly [snapshotBrand]: true }
interface Snapshot { code: string; view: Readonly<InviteTargetChangeNativeView>; identity: Readonly<Record<string, unknown>> }
const snapshots = new WeakMap<InviteTargetNativeSnapshot, Snapshot>()
const SELECTOR_FIELDS = Object.freeze(["target_type", "target_user", "target_application", "target_channel_id", "target_message_id", "guild_scheduled_event", "target_user_id", "target_application_id", "guild_scheduled_event_id", "role_ids"])
const KNOWN_INVITE_FLAGS = 1
function fail(): never { throw new InviteEvidenceError("Discord invite target change native evidence is unavailable") }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  return value as Record<string, unknown>
}
function own(value: Record<string, unknown>, field: string): unknown { if (!Object.hasOwn(value, field)) fail(); return value[field] }
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail()
  return value
}
function integer(value: unknown, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0) || value < minimum || value > maximum) fail()
  return value
}
function code(value: unknown): string {
  if (typeof value !== "string" || !value.length || value.length > INVITE_LIMITS.codeCharacters || value === "." || value === ".." || /[\u0000-\u001f\u007f]/u.test(value)) fail()
  try { encodeURIComponent(value) } catch { fail() }
  return value
}
function stored(handle: InviteTargetNativeSnapshot): Snapshot { const value = snapshots.get(handle); if (!value) fail(); return value }

export function snapshotInviteTargetNative(value: unknown, expected: { guildId: string; channelId: string; now: string; acknowledgeReusableInvite?: true }): InviteTargetNativeSnapshot {
  try {
    const context = record(captureInviteTargetAuditValue(expected))
    const acknowledgedReuse = Object.hasOwn(context, "acknowledgeReusableInvite")
    if (Object.keys(context).length !== (acknowledgedReuse ? 4 : 3) || (acknowledgedReuse ? context.acknowledgeReusableInvite !== true : "acknowledgeReusableInvite" in context)) fail()
    const guildId = id(own(context, "guildId")), channelId = id(own(context, "channelId")), now = exactIsoTimestampInstant(own(context, "now"))
    const raw = record(captureInviteTargetAuditValue(value))
    if (own(raw, "type") !== 0 || id(own(record(own(raw, "guild")), "id")) !== guildId || id(own(raw, "guild_id")) !== guildId) fail()
    const channel = record(own(raw, "channel"))
    if (id(own(channel, "id")) !== channelId || Object.hasOwn(channel, "guild_id") && id(channel.guild_id) !== guildId) fail()
    const inviteCode = code(own(raw, "code")), inviterUserId = id(own(record(own(raw, "inviter")), "id"))
    const createdAt = own(raw, "created_at"), expiresAt = own(raw, "expires_at")
    const created = exactIsoTimestampInstant(createdAt)
    if (typeof createdAt !== "string" || created > now) fail()
    const maxAgeSeconds = integer(own(raw, "max_age"), 0, INVITE_LIMITS.maxAgeSeconds)
    const maxUses = integer(own(raw, "max_uses"), 0, INVITE_LIMITS.maxUses)
    if ((maxAgeSeconds === 0 || maxUses === 0) && !acknowledgedReuse) fail()
    if (maxAgeSeconds === 0) { if (expiresAt !== null) fail() }
    else {
      const expires = exactIsoTimestampInstant(expiresAt)
      if (typeof expiresAt !== "string" || expires <= created || expires <= now) fail()
    }
    const uses = integer(own(raw, "uses"), 0, maxUses === 0 ? CONNECTOR_LIMITS.inviteTargetUnlimitedUseCounter : maxUses - 1)
    const flags = integer(own(raw, "flags"), 0, KNOWN_INVITE_FLAGS)
    if (flags === KNOWN_INVITE_FLAGS && Object.hasOwn(channel, "type") && channel.type !== DISCORD_CHANNEL_TYPES.voice) fail()
    const temporaryMembership = own(raw, "temporary")
    if (typeof temporaryMembership !== "boolean") fail()
    const rawRoles = own(raw, "roles")
    if (!Array.isArray(rawRoles) || rawRoles.length > INVITE_LIMITS.roleIds) fail()
    const roleIds = rawRoles.map(role => id(own(record(role), "id"))).sort((a, b) => BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0)
    if (new Set(roleIds).size !== roleIds.length || (temporaryMembership || flags === KNOWN_INVITE_FLAGS) && roleIds.length > 0) fail()
    const selectorPresence = SELECTOR_FIELDS.map(field => {
      if (!Object.hasOwn(raw, field)) return { field, presence: "absent" }
      if (raw[field] !== null) fail()
      return { field, presence: "null" }
    })
    const view = captureInviteTargetAuditValue<InviteTargetChangeNativeView>({ type: 0, guildId, channelId, inviterUserId, createdAt, expiresAt, maxAgeSeconds, maxUses, uses, temporaryMembership, flags, roleIds, target: { kind: "ordinary" } })
    const { uses: ignored, ...immutable } = view
    void ignored
    const identity = captureInviteTargetAuditValue({ code: inviteCode, ...immutable, selectorPresence, channelGuildIdPresence: Object.hasOwn(channel, "guild_id") ? "present" : "absent" })
    const handle = Object.freeze({}) as InviteTargetNativeSnapshot
    snapshots.set(handle, { code: inviteCode, view, identity })
    return handle
  } catch { fail() }
}
export function inviteTargetNativeView(handle: InviteTargetNativeSnapshot): Readonly<InviteTargetChangeNativeView> { return stored(handle).view }
export function inviteTargetNativeIdentity(handle: InviteTargetNativeSnapshot): Readonly<Record<string, unknown>> { return stored(handle).identity }
export function inviteTargetNativeCode(handle: InviteTargetNativeSnapshot): string { return stored(handle).code }
