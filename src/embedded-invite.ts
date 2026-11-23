import { projectApplicationFlagEvidence } from "./application-posture.js"
import { captureChannelMoveSyncData, captureChannelMoveSyncValue } from "./channel-move-sync.js"
import { DISCORD_APPLICATION_FLAGS, DISCORD_CHANNEL_TYPES, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import type { DiscordApplication, RequestOptions } from "./types.js"

export const EMBEDDED_INVITE_LIMITS = Object.freeze({ applicationResponseBytes: 262_144, inviteResponseBytes: 262_144, inventoryBytes: 8_388_608, bytes: 8_388_608, depth: 16, nodes: 524_288, keys: 128, array: 1_000, flagDecimalDigits: 256 })
export type EmbeddedInviteEvidenceReason = "input" | "eligibility-unavailable" | "not-embedded" | "application-drift" | "target" | "snapshot" | "cancelled"
const REASONS: readonly EmbeddedInviteEvidenceReason[] = Object.freeze(["input", "eligibility-unavailable", "not-embedded", "application-drift", "target", "snapshot", "cancelled"])
export class EmbeddedInviteEvidenceError extends Error {
  readonly reasonCode: EmbeddedInviteEvidenceReason
  constructor(reason: EmbeddedInviteEvidenceReason = "snapshot") {
    const safe = REASONS.includes(reason) ? reason : "snapshot"
    super(`Discord embedded invite evidence is unavailable: ${safe}`)
    this.name = "EmbeddedInviteEvidenceError"
    this.reasonCode = safe
  }
}
function fail(reason: EmbeddedInviteEvidenceReason = "snapshot"): never { throw new EmbeddedInviteEvidenceError(reason) }
export function captureEmbeddedInviteData<T>(value: T): T {
  try { return captureChannelMoveSyncData(value) } catch { fail("snapshot") }
}
export function captureEmbeddedInviteValue<T>(value: T): T {
  try { return captureChannelMoveSyncValue(value) } catch { fail("snapshot") }
}
export function captureEmbeddedInviteRequestOptions(value: RequestOptions): Readonly<RequestOptions> {
  try { return captureNativeRequestOptions(value) } catch { fail("cancelled") }
}
export function canonicalEmbeddedInviteId(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) fail("input")
  return value
}
export interface EmbeddedInviteSpecialTarget { kind: "embedded-application"; applicationId: string; acknowledgeApplicationLaunch: true }
export interface EmbeddedInviteTransportTarget { kind: "embedded-application"; applicationId: string }
export type EmbeddedInviteMetadataSource = "current-application" | "exact-application"
export interface EmbeddedInviteApplicationExpected { applicationId: string; metadataSource: EmbeddedInviteMetadataSource }
export interface EmbeddedInviteExpected { guildId: string; channelId: string; applicationId: string }
export interface EmbeddedInviteEligibilityView {
  applicationId: string
  flagSource: "flags-new" | "flags"
  embedded: true
  unknownFlagCount: number
}
export interface EmbeddedInviteApplicationView extends EmbeddedInviteEligibilityView {
  metadataSource: EmbeddedInviteMetadataSource
  recipientEligibilityVerified: false
  guildEligibilityVerified: false
  regionEligibilityVerified: false
  installationVerified: false
  launchVerified: false
}
export interface EmbeddedInviteTargetProof extends EmbeddedInviteExpected {
  targetType: 2
  basis: "reported-embedded-application-target"
  eligibility: EmbeddedInviteEligibilityView
}
declare const EMBEDDED_APPLICATION_BRAND: unique symbol
export interface EmbeddedInviteApplicationSnapshot { readonly [EMBEDDED_APPLICATION_BRAND]: true }
type Data = Record<string, unknown>
function record(value: unknown, keys?: readonly string[], required: readonly string[] = []): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const raw = value as Data
  if (keys && Object.keys(raw).some(key => !keys.includes(key)) || required.some(key => !Object.hasOwn(raw, key))) fail()
  return raw
}
function own(value: Data, key: string): unknown { if (!Object.hasOwn(value, key)) fail(); return value[key] }
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}
export function normalizeEmbeddedInviteTarget(value: unknown): Readonly<EmbeddedInviteSpecialTarget> {
  try {
    const raw = record(captureEmbeddedInviteData(value), ["kind", "applicationId", "acknowledgeApplicationLaunch"], ["kind", "applicationId", "acknowledgeApplicationLaunch"])
    if (raw.kind !== "embedded-application" || raw.acknowledgeApplicationLaunch !== true) fail()
    return freeze({ kind: "embedded-application", applicationId: canonicalEmbeddedInviteId(raw.applicationId), acknowledgeApplicationLaunch: true })
  } catch { fail("input") }
}
export function normalizeEmbeddedInviteTransportTarget(value: unknown): Readonly<EmbeddedInviteTransportTarget> {
  try {
    const raw = record(captureEmbeddedInviteData(value), ["kind", "applicationId"], ["kind", "applicationId"])
    if (raw.kind !== "embedded-application") fail()
    return freeze({ kind: "embedded-application", applicationId: canonicalEmbeddedInviteId(raw.applicationId) })
  } catch { fail("input") }
}
export function normalizeEmbeddedInviteExpected(value: unknown): Readonly<EmbeddedInviteExpected> {
  try {
    const raw = record(captureEmbeddedInviteData(value), ["guildId", "channelId", "applicationId"], ["guildId", "channelId", "applicationId"])
    return freeze({ guildId: canonicalEmbeddedInviteId(raw.guildId), channelId: canonicalEmbeddedInviteId(raw.channelId), applicationId: canonicalEmbeddedInviteId(raw.applicationId) })
  } catch { fail("input") }
}
function applicationExpected(value: EmbeddedInviteApplicationExpected): Readonly<EmbeddedInviteApplicationExpected> {
  const raw = record(captureEmbeddedInviteData(value), ["applicationId", "metadataSource"], ["applicationId", "metadataSource"])
  if (raw.metadataSource !== "current-application" && raw.metadataSource !== "exact-application") fail()
  return freeze({ applicationId: canonicalEmbeddedInviteId(raw.applicationId), metadataSource: raw.metadataSource })
}
const KNOWN_APPLICATION_FLAGS = Object.values(DISCORD_APPLICATION_FLAGS).reduce((mask, flag) => mask | flag, 0n)
function flagCount(value: bigint): number {
  let remaining = value, count = 0
  while (remaining !== 0n) { remaining &= remaining - 1n; count++ }
  return count
}
function eligibility(rawValue: unknown, applicationId: string): { view: Readonly<EmbeddedInviteEligibilityView>; flagValue: string } {
  const raw = record(rawValue)
  if (Buffer.byteLength(JSON.stringify(raw), "utf8") > EMBEDDED_INVITE_LIMITS.applicationResponseBytes || canonicalEmbeddedInviteId(own(raw, "id")) !== applicationId) fail("eligibility-unavailable")
  const hasNew = Object.hasOwn(raw, "flags_new"), hasLegacy = Object.hasOwn(raw, "flags")
  const minimized = Object.create(null) as Data
  let newValue: bigint | undefined, legacyValue: bigint | undefined
  if (hasNew) {
    if (typeof raw.flags_new !== "string" || raw.flags_new.length > EMBEDDED_INVITE_LIMITS.flagDecimalDigits || !/^(?:0|[1-9][0-9]*)$/u.test(raw.flags_new)) fail("eligibility-unavailable")
    minimized.flags_new = raw.flags_new
    newValue = BigInt(raw.flags_new)
  }
  if (hasLegacy) {
    if (typeof raw.flags !== "number" || !Number.isSafeInteger(raw.flags) || raw.flags < 0 || Object.is(raw.flags, -0)) fail("eligibility-unavailable")
    minimized.flags = raw.flags
    legacyValue = BigInt(raw.flags)
  }
  if (!hasNew && !hasLegacy || newValue !== undefined && legacyValue !== undefined && (newValue & DISCORD_APPLICATION_FLAGS.embedded) !== (legacyValue & DISCORD_APPLICATION_FLAGS.embedded)) fail("eligibility-unavailable")
  const projected = projectApplicationFlagEvidence(minimized as unknown as DiscordApplication)
  if (!projected) fail("eligibility-unavailable")
  if ((projected.value & DISCORD_APPLICATION_FLAGS.embedded) === 0n) fail("not-embedded")
  return { view: freeze({ applicationId, flagSource: projected.source, embedded: true, unknownFlagCount: flagCount(projected.value & ~KNOWN_APPLICATION_FLAGS) }), flagValue: projected.value.toString() }
}
interface ApplicationState { witness: Readonly<{ applicationId: string; metadataSource: EmbeddedInviteMetadataSource; flagSource: EmbeddedInviteEligibilityView["flagSource"]; flagValue: string }>; view: Readonly<EmbeddedInviteApplicationView> }
const APPLICATIONS = new WeakMap<object, ApplicationState>()
export function snapshotEmbeddedInviteApplication(value: unknown, expected: EmbeddedInviteApplicationExpected): EmbeddedInviteApplicationSnapshot {
  try {
    const selection = applicationExpected(expected), raw = captureEmbeddedInviteData(value), observed = eligibility(raw, selection.applicationId)
    const witness = freeze({ ...selection, flagSource: observed.view.flagSource, flagValue: observed.flagValue })
    const view: EmbeddedInviteApplicationView = { ...observed.view, metadataSource: selection.metadataSource, recipientEligibilityVerified: false, guildEligibilityVerified: false, regionEligibilityVerified: false, installationVerified: false, launchVerified: false }
    const result = Object.freeze({}) as EmbeddedInviteApplicationSnapshot
    APPLICATIONS.set(result, freeze({ witness, view }))
    return result
  } catch (error) {
    if (error instanceof EmbeddedInviteEvidenceError && error.reasonCode === "not-embedded") fail("not-embedded")
    fail("eligibility-unavailable")
  }
}
function trusted(value: EmbeddedInviteApplicationSnapshot): ApplicationState {
  if (!value || typeof value !== "object") fail("snapshot")
  const state = APPLICATIONS.get(value)
  if (!state) fail("snapshot")
  return state
}
export function embeddedInviteApplicationView(value: EmbeddedInviteApplicationSnapshot): Readonly<EmbeddedInviteApplicationView> { return trusted(value).view }
export function embeddedInviteApplicationWitness(value: EmbeddedInviteApplicationSnapshot): Readonly<Record<string, unknown>> { return trusted(value).witness }
export function assertEmbeddedInviteApplicationsMatch(before: EmbeddedInviteApplicationSnapshot, after: EmbeddedInviteApplicationSnapshot): void {
  const a = trusted(before).witness, b = trusted(after).witness
  if (a.applicationId !== b.applicationId || a.metadataSource !== b.metadataSource || a.flagSource !== b.flagSource || a.flagValue !== b.flagValue) fail("application-drift")
}
export function assertEmbeddedInviteTarget(value: unknown, expected: EmbeddedInviteExpected): Readonly<EmbeddedInviteTargetProof> {
  try {
    const selection = normalizeEmbeddedInviteExpected(expected), raw = record(captureEmbeddedInviteData(value))
    if (Buffer.byteLength(JSON.stringify(raw), "utf8") > EMBEDDED_INVITE_LIMITS.inviteResponseBytes || own(raw, "target_type") !== 2) fail()
    const application = eligibility(own(raw, "target_application"), selection.applicationId)
    if (Object.hasOwn(raw, "target_application_id") && canonicalEmbeddedInviteId(raw.target_application_id) !== selection.applicationId) fail()
    for (const field of ["target_user", "target_user_id", "target_message_id"]) if (Object.hasOwn(raw, field) && raw[field] !== null) fail()
    if (Object.hasOwn(raw, "target_channel_id") && raw.target_channel_id !== null && canonicalEmbeddedInviteId(raw.target_channel_id) !== selection.channelId) fail()
    if (Object.hasOwn(raw, "guild_id") && canonicalEmbeddedInviteId(raw.guild_id) !== selection.guildId) fail()
    if (Object.hasOwn(raw, "channel")) {
      const channel = record(raw.channel)
      if (Object.hasOwn(channel, "id") && canonicalEmbeddedInviteId(channel.id) !== selection.channelId || Object.hasOwn(channel, "guild_id") && canonicalEmbeddedInviteId(channel.guild_id) !== selection.guildId || Object.hasOwn(channel, "type") && channel.type !== DISCORD_CHANNEL_TYPES.voice) fail()
    }
    return freeze({ ...selection, targetType: 2, basis: "reported-embedded-application-target", eligibility: application.view })
  } catch { fail("target") }
}
