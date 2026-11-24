import { createHash } from "node:crypto"
import { basename } from "node:path"

import { ConfigurationError } from "./errors.js"
import {
  createHostAdapterCatalog,
  findHostAdapter,
  type HostAdapter,
  type HostAdapterId,
} from "./host-adapters.js"
import type { HostActivationPlan } from "./host-activation.js"
import {
  HOST_JSON_MAX_BYTES,
  inspectHostJsonTarget,
  readHostJsonSnapshot,
  type HostFileReview,
  type HostJsonSnapshot,
} from "./host-file.js"
import {
  inspectHostAdapterFile,
  type HostInspectionReport,
} from "./host-inspection.js"
import { stableString } from "./normalize.js"
import { publishHostFileBytes, withHostChangeLock } from "./host-file-publication.js"

export const HOST_CHANGE_PLAN_FORMAT = "guildcontrol.host-change-plan.v1"
export const HOST_CHANGE_APPLY_FORMAT = "guildcontrol.host-change-apply.v1"
export const HOST_CHANGE_SCHEMA_VERSION = 1
export const HOST_CHANGE_PLAN_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/

const HOST_CHANGE_PLAN_DIGEST_DOMAIN = "guildcontrol-host-change-plan-v1\0"
const SHARED_ADAPTER_IDS = new Set<HostAdapterId>([
  "claude-code",
  "cursor",
  "mcp-json",
  "vscode",
])
const HOST_CHANGE_LIMITATIONS = Object.freeze([
  "A successful file change does not prove that the host loaded this path, accepted its schema, resolved its credential, started the server, negotiated MCP, or reached Discord.",
  "Existing JSON is byte-, depth-, and node-bounded; non-finite, unsafe-integer, and negative-zero values fail closed before planning.",
  "Freshness binds stable filesystem identity metadata rather than hashing private host bytes; it is not a content commitment against a privileged filesystem adversary.",
  "The reported digests commit to the selected activation, adapter, explicit target path, and metadata, so complete candidate context can confirm already-suspected private references even though no path value is returned.",
  "Shared JSON documents are serialized with canonical indentation, so whitespace is normalized while unrelated JSON values are preserved semantically.",
  "Possible credential strings parsed from an existing host file cannot be reliably erased from the JavaScript runtime heap.",
  "A retained backup contains the complete previous private host file, including any credential material already stored there.",
  "The sibling lock coordinates this connector's operations; an external writer that ignores it can still race the final publication window.",
  "Owner-only modes and directory synchronization are enforced only where the platform exposes portable filesystem semantics; otherwise review host-side ACLs and crash durability.",
  "An interrupted apply can leave a sibling lock or temporary artifact; never remove one until no apply operation can still be using it.",
])

export type HostChangeOperation = "create" | "unchanged" | "update"
export type HostOwnedEntryChange = "add" | "replace" | "unchanged"
export type HostChangeStrategy = "merge-owned-records" | "replace-dedicated-document"

export interface HostChangeSummary {
  readonly backupRequired: boolean
  readonly canonicalJsonRewrite: boolean
  readonly operation: HostChangeOperation
  readonly sensitiveInputs: {
    readonly added: number
    readonly replaced: number
    readonly unchanged: number
  }
  readonly serverEntry: HostOwnedEntryChange
  readonly strategy: HostChangeStrategy
  readonly unrelatedState: "not-applicable" | "preserved" | "replaced"
}

export interface HostChangePlanReport {
  readonly adapter: {
    readonly activationDigest: string
    readonly adapterDigest: string
    readonly hostServerName: string
    readonly id: HostAdapterId
    readonly title: string
  }
  readonly change: HostChangeSummary
  readonly confirmation: {
    readonly requiredValue: string
  }
  readonly fileReview: {
    readonly directory: {
      readonly canonical: true
      readonly owner: "platform-unverified" | "trusted"
      readonly writableByOthers: false | "platform-unverified"
    }
    readonly existingFile: HostFileReview | null
    readonly state: "absent" | "present"
  }
  readonly format: typeof HOST_CHANGE_PLAN_FORMAT
  readonly limitations: readonly string[]
  readonly planDigest: string
  readonly privacy: {
    readonly activityRecordsCreated: false
    readonly credentialValuesReturned: false
    readonly discordContacted: false
    readonly hostConfigurationChanged: false
    readonly hostConfigurationRead: boolean
    readonly hostPathReturned: false
    readonly networkContacted: false
    readonly possibleCredentialMaterialRead: boolean
    readonly privateHostBytesHashed: false
    readonly processStarted: false
    readonly rawHostConfigurationReturned: false
    readonly unrelatedHostStateReturned: false
  }
  readonly schemaVersion: typeof HOST_CHANGE_SCHEMA_VERSION
  readonly status: "ready"
}

export interface HostChangeApplyReport {
  readonly adapter: HostChangePlanReport["adapter"]
  readonly backup: {
    readonly created: boolean
    readonly file?: string
  }
  readonly change: HostChangeSummary
  readonly format: typeof HOST_CHANGE_APPLY_FORMAT
  readonly inspection: HostInspectionReport
  readonly limitations: readonly string[]
  readonly planDigest: string
  readonly privacy: {
    readonly activityRecordsCreated: false
    readonly credentialValuesReturned: false
    readonly discordContacted: false
    readonly hostConfigurationChanged: boolean
    readonly hostConfigurationRead: true
    readonly hostPathReturned: boolean
    readonly networkContacted: false
    readonly possibleCredentialMaterialRead: boolean
    readonly privateHostBytesHashed: false
    readonly processStarted: false
    readonly rawHostConfigurationReturned: false
    readonly unrelatedHostStateReturned: false
  }
  readonly schemaVersion: typeof HOST_CHANGE_SCHEMA_VERSION
  readonly status: "applied" | "unchanged"
}

export interface ApplyHostChangeOptions {
  readonly confirmation: string
  readonly inspect?: typeof inspectHostAdapterFile
  readonly planDigest: string
}

interface PreparedHostChange {
  readonly adapter: HostAdapter
  readonly desiredBytes: Buffer
  readonly desiredDocument: Readonly<Record<string, unknown>>
  readonly report: HostChangePlanReport
  readonly snapshot: HostJsonSnapshot
}

interface DocumentChange {
  readonly desiredDocument: Readonly<Record<string, unknown>>
  readonly sensitiveInputs: HostChangeSummary["sensitiveInputs"]
  readonly serverEntry: HostOwnedEntryChange
  readonly strategy: HostChangeStrategy
}

function deepFreeze<Value>(value: Value): Value {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function exactValue(left: unknown, right: unknown): boolean {
  return stableString(left) === stableString(right)
}

function ownValue(value: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(value, key) ? value[key] : undefined
}

function cloneRecord(value: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value))
}

function setOwnValue(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  })
}

function expectedServer(adapter: HostAdapter): {
  readonly collection: "mcpServers" | "servers"
  readonly value: Readonly<Record<string, unknown>>
} {
  const collection = adapter.id === "vscode" ? "servers" : "mcpServers"
  const container = ownValue(adapter.configuration, collection)
  if (!isRecord(container)) {
    throw new ConfigurationError(`Host adapter ${adapter.id} has an invalid server collection`)
  }
  const value = ownValue(container, adapter.hostServerName)
  if (!isRecord(value)) {
    throw new ConfigurationError(`Host adapter ${adapter.id} has an invalid server entry`)
  }
  return { collection, value }
}

function mergeVscodeInputs(
  root: Record<string, unknown>,
  adapter: HostAdapter,
): HostChangeSummary["sensitiveInputs"] {
  const actualValue = ownValue(root, "inputs")
  if (actualValue !== undefined && !Array.isArray(actualValue)) {
    throw new ConfigurationError("VS Code host configuration inputs must be an array")
  }
  const expectedInputs = Array.isArray(adapter.configuration.inputs)
    ? adapter.configuration.inputs.filter(isRecord)
    : []
  if (expectedInputs.length === 0) {
    return Object.freeze({ added: 0, replaced: 0, unchanged: 0 })
  }
  const inputs = actualValue === undefined ? [] : [...actualValue as unknown[]]
  let added = 0
  let replaced = 0
  let unchanged = 0
  for (const expected of expectedInputs) {
    const indexes = inputs.flatMap((value, index) => (
      isRecord(value) && value.id === expected.id ? [index] : []
    ))
    if (indexes.length > 1) {
      throw new ConfigurationError("VS Code host configuration has an ambiguous generated input")
    }
    const index = indexes[0]
    if (index === undefined) {
      inputs.push(expected)
      added += 1
    } else if (exactValue(inputs[index], expected)) {
      unchanged += 1
    } else {
      inputs[index] = expected
      replaced += 1
    }
  }
  root.inputs = inputs
  return Object.freeze({ added, replaced, unchanged })
}

function mergeSharedDocument(
  document: unknown,
  adapter: HostAdapter,
): DocumentChange {
  if (!isRecord(document)) {
    throw new ConfigurationError("Host configuration root must be one JSON object")
  }
  const expected = expectedServer(adapter)
  const actualCollection = ownValue(document, expected.collection)
  if (actualCollection !== undefined && !isRecord(actualCollection)) {
    throw new ConfigurationError("Host configuration server collection must be one JSON object")
  }
  const collection = actualCollection === undefined ? {} : cloneRecord(actualCollection)
  const existing = ownValue(collection, adapter.hostServerName)
  const serverEntry: HostOwnedEntryChange = !Object.hasOwn(collection, adapter.hostServerName)
    ? "add"
    : exactValue(existing, expected.value)
      ? "unchanged"
      : "replace"
  setOwnValue(collection, adapter.hostServerName, expected.value)
  const root = cloneRecord(document)
  root[expected.collection] = collection
  const sensitiveInputs = adapter.id === "vscode"
    ? mergeVscodeInputs(root, adapter)
    : Object.freeze({ added: 0, replaced: 0, unchanged: 0 })
  return {
    desiredDocument: root,
    sensitiveInputs,
    serverEntry,
    strategy: "merge-owned-records",
  }
}

function dedicatedServerChange(document: unknown, adapter: HostAdapter): HostOwnedEntryChange {
  if (!isRecord(document)) return "replace"
  const expected = expectedServer(adapter)
  const collection = ownValue(document, expected.collection)
  if (!isRecord(collection) || !Object.hasOwn(collection, adapter.hostServerName)) return "replace"
  return exactValue(ownValue(collection, adapter.hostServerName), expected.value)
    ? "unchanged"
    : "replace"
}

function createDocumentChange(snapshot: HostJsonSnapshot, adapter: HostAdapter): DocumentChange {
  if (snapshot.state === "absent") {
    if (SHARED_ADAPTER_IDS.has(adapter.id)) {
      return mergeSharedDocument({}, adapter)
    }
    return {
      desiredDocument: adapter.configuration,
      sensitiveInputs: Object.freeze({ added: 0, replaced: 0, unchanged: 0 }),
      serverEntry: "add",
      strategy: "replace-dedicated-document",
    }
  }
  if (SHARED_ADAPTER_IDS.has(adapter.id)) {
    return mergeSharedDocument(snapshot.document, adapter)
  }
  if (!isRecord(snapshot.document)) {
    throw new ConfigurationError("Dedicated host extension root must be one JSON object")
  }
  return {
    desiredDocument: adapter.configuration,
    sensitiveInputs: Object.freeze({ added: 0, replaced: 0, unchanged: 0 }),
    serverEntry: dedicatedServerChange(snapshot.document, adapter),
    strategy: "replace-dedicated-document",
  }
}

function planDigest(value: unknown): string {
  return `sha256:${createHash("sha256")
    .update(HOST_CHANGE_PLAN_DIGEST_DOMAIN)
    .update(stableString(value))
    .digest("hex")}`
}

function serializedDocument(document: Readonly<Record<string, unknown>>): Buffer {
  const bytes = Buffer.from(`${JSON.stringify(document, null, 2)}\n`, "utf8")
  if (bytes.byteLength > HOST_JSON_MAX_BYTES) {
    bytes.fill(0)
    throw new ConfigurationError("Merged host configuration exceeds the bounded JSON file size")
  }
  return bytes
}

function prepareHostChange(
  activation: HostActivationPlan,
  adapterId: HostAdapterId,
  file: string,
): PreparedHostChange {
  const adapter = findHostAdapter(createHostAdapterCatalog(activation), adapterId)
  if (adapter.format !== "json") {
    throw new ConfigurationError(
      `Host adapter ${adapter.id} renders ${adapter.format.toUpperCase()} and cannot be installed as JSON`,
    )
  }
  let snapshot: HostJsonSnapshot | undefined
  let desiredBytes: Buffer | undefined
  try {
    snapshot = readHostJsonSnapshot(file, { allowAbsent: true })
    const documentChange = createDocumentChange(snapshot, adapter)
    desiredBytes = serializedDocument(documentChange.desiredDocument)
    const exactBytes = snapshot.state === "present"
      && snapshot.bytes.equals(desiredBytes)
    const operation: HostChangeOperation = snapshot.state === "absent"
      ? "create"
      : exactBytes
        ? "unchanged"
        : "update"
    const change = deepFreeze({
      backupRequired: operation === "update",
      canonicalJsonRewrite: operation !== "unchanged",
      operation,
      sensitiveInputs: documentChange.sensitiveInputs,
      serverEntry: documentChange.serverEntry,
      strategy: documentChange.strategy,
      unrelatedState: SHARED_ADAPTER_IDS.has(adapter.id)
        ? "preserved" as const
        : operation === "update"
          ? "replaced" as const
          : "not-applicable" as const,
    })
    const digest = planDigest({
      activationDigest: adapter.activationDigest,
      adapterDigest: adapter.adapterDigest,
      adapterId: adapter.id,
      binding: snapshot.binding,
      change,
      hostServerName: adapter.hostServerName,
      target: snapshot.target,
    })
    const present = snapshot.state === "present"
    const report = deepFreeze({
      adapter: {
        activationDigest: adapter.activationDigest,
        adapterDigest: adapter.adapterDigest,
        hostServerName: adapter.hostServerName,
        id: adapter.id,
        title: adapter.title,
      },
      change,
      confirmation: { requiredValue: adapter.hostServerName },
      fileReview: {
        directory: {
          canonical: true as const,
          owner: process.platform === "win32" ? "platform-unverified" as const : "trusted" as const,
          writableByOthers: process.platform === "win32" ? "platform-unverified" as const : false as const,
        },
        existingFile: snapshot.state === "present" ? snapshot.fileReview : null,
        state: snapshot.state,
      },
      format: HOST_CHANGE_PLAN_FORMAT as typeof HOST_CHANGE_PLAN_FORMAT,
      limitations: HOST_CHANGE_LIMITATIONS,
      planDigest: digest,
      privacy: {
        activityRecordsCreated: false as const,
        credentialValuesReturned: false as const,
        discordContacted: false as const,
        hostConfigurationChanged: false as const,
        hostConfigurationRead: present,
        hostPathReturned: false as const,
        networkContacted: false as const,
        possibleCredentialMaterialRead: present,
        privateHostBytesHashed: false as const,
        processStarted: false as const,
        rawHostConfigurationReturned: false as const,
        unrelatedHostStateReturned: false as const,
      },
      schemaVersion: HOST_CHANGE_SCHEMA_VERSION as typeof HOST_CHANGE_SCHEMA_VERSION,
      status: "ready" as const,
    })
    return {
      adapter,
      desiredBytes,
      desiredDocument: documentChange.desiredDocument,
      report,
      snapshot,
    }
  } catch (error) {
    if (snapshot?.state === "present") snapshot.bytes.fill(0)
    desiredBytes?.fill(0)
    throw error
  }
}

function clearPrepared(prepared: PreparedHostChange): void {
  prepared.desiredBytes.fill(0)
  if (prepared.snapshot.state === "present") prepared.snapshot.bytes.fill(0)
}

export function planHostAdapterFile(
  activation: HostActivationPlan,
  adapterId: HostAdapterId,
  file: string,
): HostChangePlanReport {
  const prepared = prepareHostChange(activation, adapterId, file)
  try {
    return prepared.report
  } finally {
    clearPrepared(prepared)
  }
}

function verifyExactHostProjection(
  activation: HostActivationPlan,
  adapterId: HostAdapterId,
  file: string,
  inspect: typeof inspectHostAdapterFile,
): HostInspectionReport {
  const inspection = inspect(activation, adapterId, file)
  if (inspection.status !== "match") {
    throw new ConfigurationError("Host adapter projection did not verify exactly")
  }
  return inspection
}

function applyReport(
  prepared: PreparedHostChange,
  inspection: HostInspectionReport,
  backupFile?: string,
): HostChangeApplyReport {
  const changed = prepared.report.change.operation !== "unchanged"
  return deepFreeze({
    adapter: prepared.report.adapter,
    backup: {
      created: backupFile !== undefined,
      ...(backupFile === undefined ? {} : { file: backupFile }),
    },
    change: prepared.report.change,
    format: HOST_CHANGE_APPLY_FORMAT as typeof HOST_CHANGE_APPLY_FORMAT,
    inspection,
    limitations: HOST_CHANGE_LIMITATIONS,
    planDigest: prepared.report.planDigest,
    privacy: {
      activityRecordsCreated: false as const,
      credentialValuesReturned: false as const,
      discordContacted: false as const,
      hostConfigurationChanged: changed,
      hostConfigurationRead: true as const,
      hostPathReturned: backupFile !== undefined,
      networkContacted: false as const,
      possibleCredentialMaterialRead: prepared.snapshot.state === "present",
      privateHostBytesHashed: false as const,
      processStarted: false as const,
      rawHostConfigurationReturned: false as const,
      unrelatedHostStateReturned: false as const,
    },
    schemaVersion: HOST_CHANGE_SCHEMA_VERSION as typeof HOST_CHANGE_SCHEMA_VERSION,
    status: changed ? "applied" as const : "unchanged" as const,
  })
}

export function applyHostAdapterFile(
  activation: HostActivationPlan,
  adapterId: HostAdapterId,
  file: string,
  options: ApplyHostChangeOptions,
): HostChangeApplyReport {
  const adapter = findHostAdapter(createHostAdapterCatalog(activation), adapterId)
  if (adapter.format !== "json") {
    throw new ConfigurationError(
      `Host adapter ${adapter.id} renders ${adapter.format.toUpperCase()} and cannot be installed as JSON`,
    )
  }
  if (options.confirmation !== adapter.hostServerName) {
    throw new ConfigurationError(
      `Host configuration confirmation must exactly match ${adapter.hostServerName}`,
    )
  }
  if (!HOST_CHANGE_PLAN_DIGEST_PATTERN.test(options.planDigest)) {
    throw new ConfigurationError("Host configuration plan digest is invalid")
  }
  const context = inspectHostJsonTarget(file)
  const targetName = basename(context.target)
  return withHostChangeLock(context.directory, targetName, () => {
    const prepared = prepareHostChange(activation, adapterId, context.target)
    try {
      if (prepared.report.planDigest !== options.planDigest) {
        throw new ConfigurationError(
          "Host configuration changed after review; rerun host plan",
        )
      }
      return publishHostFileBytes({
        snapshot: prepared.snapshot,
        desiredBytes: prepared.desiredBytes,
        readSnapshot: readHostJsonSnapshot,
        verify: (target) => verifyExactHostProjection(
          activation,
          adapterId,
          target,
          options.inspect ?? inspectHostAdapterFile,
        ),
        mapReport: (inspection, backupFile) => applyReport(prepared, inspection, backupFile),
      })
    } finally {
      clearPrepared(prepared)
    }
  })
}
