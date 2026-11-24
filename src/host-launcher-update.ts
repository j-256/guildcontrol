import { createHash } from "node:crypto"
import { homedir } from "node:os"
import { basename, isAbsolute, resolve } from "node:path"
import { types } from "node:util"
import { CONNECTOR_NPX_ARGUMENTS, CONNECTOR_NPX_COMMAND } from "./constants.js"
import { ConfigurationError } from "./errors.js"
import { verifyHostActivationPlan, type HostActivationPlan } from "./host-activation.js"
import { inspectHostJsonTarget, readHostByteSnapshot, readHostBytePresentSnapshot, type HostBytePresentSnapshot } from "./host-file.js"
import { publishHostFileBytes, withHostChangeLock } from "./host-file-publication.js"
import { resolveHostLauncherRelease, type HostLauncherRelease, type HostLauncherReleaseOptions, type HostLauncherReleaseSource } from "./host-launcher-release.js"
import { clearCodexLauncherEdit, materializeCodexLauncherEdit, reviewCodexLauncherText, type CodexLauncherEdit, type CodexLauncherReview, type CodexLauncherSelection } from "./host-toml-launcher.js"
import { stableString } from "./normalize.js"

export const HOST_LAUNCHER_UPDATE_PLAN_FORMAT = "guildcontrol.host-launcher-update-plan.v1"
export const HOST_LAUNCHER_UPDATE_APPLY_FORMAT = "guildcontrol.host-launcher-update-apply.v1"
const DIGEST_DOMAIN = "guildcontrol-host-launcher-update-v1\0"
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/u
const PATH_CHARACTERS = 4_096
const CAPTURE_LIMITS = Object.freeze({ nodes: 100_000, depth: 32, text: 1_048_576 })
const LIMITATIONS = Object.freeze([
  "Only the selected generated-compatible Codex stdio launcher pin and explicitly selected absent timeout are changed; unrelated TOML bytes and existing timeout values are preserved",
  "The file result does not prove host loading, credential resolution, release installation, startup, MCP negotiation or Discord access; restart or reload the host separately",
  "Freshness binds private target paths and stable filesystem metadata without a stable private-content hash; exact bytes are rechecked during apply, but this is not a content commitment against a privileged filesystem adversary",
  "Complete candidate context can confirm already-suspected private references from the digest even though path values are absent from the plan",
  "A retained private backup contains the entire original host file, including possible credential material; JavaScript strings cannot be securely erased",
  "The sibling lock coordinates GuildControl operations only; external writers can race the final publication window",
  "Owner-only modes and directory synchronization depend on portable platform semantics; review host ACLs and crash durability where unavailable",
  "Registry lookup bounds accepted response bytes and elapsed time; native response buffering is not a peak-memory or streaming-consumption limit",
  "After interrupted or uncertain publication, inspect the selected file, retained backup and sibling artifacts before removing a lock or replanning",
])
export interface HostLauncherTarget { readonly file: string; readonly source: "explicit" | "codex-home" | "user-home" }
export interface HostLauncherUpdateOptions {
  readonly target: HostLauncherTarget
  readonly releaseSource?: HostLauncherReleaseSource
  readonly timeoutMode?: CodexLauncherSelection["timeoutMode"]
  readonly releaseOptions?: HostLauncherReleaseOptions
}
export interface ApplyHostLauncherUpdateOptions extends HostLauncherUpdateOptions { readonly confirmation: string; readonly planDigest: string }
function fail(message = "Host launcher update requires an exact supported selection"): never { throw new ConfigurationError(message) }
function own(value: unknown, allowed: readonly string[], required: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || types.isProxy(value)) fail()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) fail()
  const keys = Reflect.ownKeys(value)
  if (keys.some(key => typeof key !== "string" || !allowed.includes(key)) || required.some(key => !Object.hasOwn(value, key))) fail()
  const copy: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const key of allowed) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor) { if (key in value) fail(); continue }
    if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail()
    copy[key] = descriptor.value
  }
  return copy
}
function captureActivation(value: unknown): HostActivationPlan {
  let nodes = 0, text = 0
  function clone(value: unknown, depth: number): unknown {
    if (++nodes > CAPTURE_LIMITS.nodes || depth > CAPTURE_LIMITS.depth) fail()
    if (typeof value === "string") { text += value.length; if (text > CAPTURE_LIMITS.text) fail(); return value }
    if (value === null || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return value
    if (!value || typeof value !== "object" || types.isProxy(value)) fail()
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype || value.length > CAPTURE_LIMITS.nodes - nodes) fail()
      const keys = Reflect.ownKeys(value)
      if (keys.length !== value.length + 1) fail()
      const result: unknown[] = []
      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
        if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail()
        result.push(clone(descriptor.value, depth + 1))
      }
      return Object.freeze(result)
    }
    const data = own(value, Object.getOwnPropertyNames(value))
    const result = Object.create(null) as Record<string, unknown>
    for (const [key, child] of Object.entries(data)) result[key] = clone(child, depth + 1)
    return Object.freeze(result)
  }
  const captured = clone(value, 0)
  if (!verifyHostActivationPlan(captured)) fail()
  if (captured.launch.command !== CONNECTOR_NPX_COMMAND || stableString(captured.launch.args.slice(0, -2)) !== stableString([...CONNECTOR_NPX_ARGUMENTS, "serve"])) fail()
  return captured
}
function path(value: unknown, canonical: boolean): string {
  if (typeof value !== "string" || !value || value.length > PATH_CHARACTERS || value.trim() !== value || value.includes("\0")) fail()
  const target = resolve(value)
  if (canonical && (!isAbsolute(value) || target !== value)) fail()
  encodeURIComponent(target)
  return target
}
export function resolveHostLauncherTarget(options: { readonly file?: string; readonly codexHome?: string; readonly homeDirectory?: string } = {}): Readonly<HostLauncherTarget> {
  const data = own(options, ["file", "codexHome", "homeDirectory"])
  if (Object.hasOwn(data, "file")) return Object.freeze({ file: path(data.file, false), source: "explicit" })
  if (Object.hasOwn(data, "codexHome")) return Object.freeze({ file: resolve(path(data.codexHome, true), "config.toml"), source: "codex-home" })
  return Object.freeze({ file: resolve(path(Object.hasOwn(data, "homeDirectory") ? data.homeDirectory : homedir(), true), ".codex", "config.toml"), source: "user-home" })
}
function capture(activation: HostActivationPlan, options: HostLauncherUpdateOptions | ApplyHostLauncherUpdateOptions, apply: boolean) {
  const plan = captureActivation(activation)
  const data = own(options, ["target", "releaseSource", "timeoutMode", "releaseOptions", ...(apply ? ["confirmation", "planDigest"] : [])], ["target", ...(apply ? ["confirmation", "planDigest"] : [])])
  const targetData = own(data.target, ["file", "source"], ["file", "source"])
  if (!["explicit", "codex-home", "user-home"].includes(targetData.source as string)) fail()
  const target = Object.freeze({ file: path(targetData.file, true), source: targetData.source as HostLauncherTarget["source"] })
  const releaseSource = Object.hasOwn(data, "releaseSource") ? data.releaseSource : "installed"
  const timeoutMode = Object.hasOwn(data, "timeoutMode") ? data.timeoutMode : "preserve"
  if (releaseSource !== "installed" && releaseSource !== "registry-latest" || timeoutMode !== "preserve" && timeoutMode !== "insert-if-missing") fail()
  if (apply && data.confirmation !== plan.launch.serverName) fail("Host launcher confirmation must exactly match the selected server name")
  if (apply && (typeof data.planDigest !== "string" || !DIGEST_PATTERN.test(data.planDigest))) fail("Host launcher plan digest is invalid")
  return { activation: plan, target, releaseSource: releaseSource as HostLauncherReleaseSource, timeoutMode: timeoutMode as CodexLauncherSelection["timeoutMode"], releaseOptions: data.releaseOptions as HostLauncherReleaseOptions | undefined, planDigest: data.planDigest as string | undefined }
}
function selection(context: ReturnType<typeof capture>, release: HostLauncherRelease): CodexLauncherSelection {
  const source = context.activation.policy.source
  return Object.freeze({ serverName: context.activation.launch.serverName, policy: source.kind === "config" ? Object.freeze({ kind: "config", path: source.file }) : Object.freeze({ kind: "profile", name: source.name }), targetVersion: release.version, timeoutMode: context.timeoutMode })
}
function privacy(changed: boolean, network: boolean, pathReturned = false) {
  return Object.freeze({ activityRecordsCreated: false, credentialValuesReturned: false, discordContacted: false, hostConfigurationChanged: changed, hostConfigurationRead: true, hostPathReturned: pathReturned, networkContacted: network, possibleCredentialMaterialRead: true, privateHostBytesHashed: false, processStarted: false, rawHostConfigurationReturned: false, unrelatedHostStateReturned: false })
}
function prepare(context: ReturnType<typeof capture>, release: HostLauncherRelease) {
  const selected = selection(context, release)
  let handle: CodexLauncherEdit | undefined, snapshot: HostBytePresentSnapshot<CodexLauncherReview> | undefined, desiredBytes: Buffer | undefined
  try {
    snapshot = readHostBytePresentSnapshot(context.target.file, bytes => {
      const reviewed = reviewCodexLauncherText(bytes, selected)
      handle = reviewed.handle
      return reviewed.review
    })
    const materialized = materializeCodexLauncherEdit(handle!)
    try { desiredBytes = Buffer.from(materialized) } finally { materialized.fill(0) }
    const change = Object.freeze({ ...snapshot.document, backupRequired: snapshot.document.writeRequired, restartRequired: true, strategy: "splice-selected-launcher-tokens" as const, unrelatedBytes: "preserved" as const })
    const digest = createHash("sha256").update(DIGEST_DOMAIN).update(stableString({ activationDigest: context.activation.activationDigest, target: snapshot.target, binding: snapshot.binding, source: context.target.source, releaseSource: release.source, targetVersion: release.version, timeoutMode: context.timeoutMode, change })).digest("hex")
    const report = Object.freeze({ format: HOST_LAUNCHER_UPDATE_PLAN_FORMAT, schemaVersion: 1 as const, status: "ready" as const, adapter: Object.freeze({ id: "codex" as const, hostServerName: selected.serverName, activationDigest: context.activation.activationDigest }), targetSource: context.target.source, release, change, confirmation: Object.freeze({ requiredValue: selected.serverName }), fileReview: snapshot.fileReview, planDigest: `sha256:${digest}`, limitations: Object.freeze([...LIMITATIONS, ...snapshot.document.limitations]), privacy: privacy(false, release.registryChecked) })
    return { snapshot, desiredBytes, report, selected }
  } catch (error) {
    snapshot?.bytes.fill(0)
    desiredBytes?.fill(0)
    throw error
  } finally { if (handle) clearCodexLauncherEdit(handle) }
}
export type HostLauncherUpdatePlanReport = ReturnType<typeof prepare>["report"]
function clear(prepared: ReturnType<typeof prepare>): void { prepared.snapshot.bytes.fill(0); prepared.desiredBytes.fill(0) }
async function resolved(context: ReturnType<typeof capture>): Promise<Readonly<HostLauncherRelease>> {
  try { return await resolveHostLauncherRelease(context.releaseSource, context.releaseOptions) }
  catch { fail("Host launcher release lookup failed; check the selected source or use installed offline") }
}
export async function planHostLauncherUpdate(activation: HostActivationPlan, options: HostLauncherUpdateOptions): Promise<HostLauncherUpdatePlanReport> {
  const context = capture(activation, options, false)
  const release = await resolved(context)
  try {
    const prepared = prepare(context, release)
    try { return prepared.report } finally { clear(prepared) }
  } catch { fail("Host launcher file review failed; check private file custody and the exact supported launcher selection") }
}
function readReviewed(file: string, selected: CodexLauncherSelection, options?: { readonly allowAbsent?: boolean }) {
  return readHostByteSnapshot(file, bytes => {
    const reviewed = reviewCodexLauncherText(bytes, selected)
    try { return reviewed.review } finally { clearCodexLauncherEdit(reviewed.handle) }
  }, options)
}
function verify(file: string, selected: CodexLauncherSelection): "exact-selected-launcher-and-bytes" {
  const snapshot = readReviewed(file, selected)
  try {
    if (snapshot.state !== "present" || snapshot.document.writeRequired || snapshot.document.oldVersion !== selected.targetVersion) fail()
    return "exact-selected-launcher-and-bytes"
  } finally { if (snapshot.state === "present") snapshot.bytes.fill(0) }
}
export async function applyHostLauncherUpdate(activation: HostActivationPlan, options: ApplyHostLauncherUpdateOptions) {
  const context = capture(activation, options, true)
  const release = await resolved(context)
  let phase: "review" | "freshness" | "publication" = "review"
  try {
    const fileContext = inspectHostJsonTarget(context.target.file)
    return withHostChangeLock(fileContext.directory, basename(fileContext.target), () => {
      const prepared = prepare(context, release)
      try {
        phase = "freshness"
        if (prepared.report.planDigest !== context.planDigest) fail()
        phase = "publication"
        return publishHostFileBytes({ snapshot: prepared.snapshot, desiredBytes: prepared.desiredBytes, readSnapshot: (file, options) => readReviewed(file, prepared.selected, options), verify: file => verify(file, prepared.selected), mapReport: (verification, backupFile) => Object.freeze({ format: HOST_LAUNCHER_UPDATE_APPLY_FORMAT, schemaVersion: 1 as const, status: prepared.report.change.writeRequired ? "applied" as const : "unchanged" as const, adapter: prepared.report.adapter, targetSource: prepared.report.targetSource, release, change: prepared.report.change, planDigest: prepared.report.planDigest, verification, backup: Object.freeze({ created: backupFile !== undefined, ...(backupFile === undefined ? {} : { file: backupFile }) }), limitations: prepared.report.limitations, privacy: privacy(prepared.report.change.writeRequired, release.registryChecked, backupFile !== undefined) }) })
      } finally { clear(prepared) }
    })
  } catch {
    if ((phase as string) === "freshness") fail("Host launcher changed after review; rerun host plan")
    if ((phase as string) === "publication") fail("Host launcher publication did not complete; inspect the selected file and retained private sibling artifacts before replanning")
    fail("Host launcher apply could not obtain a fresh private file review or sibling lock; inspect custody and lock ownership before replanning")
  }
}
export type HostLauncherUpdateApplyReport = Awaited<ReturnType<typeof applyHostLauncherUpdate>>
