import {
  CHANNEL_TYPE_NAMES,
  DISCORD_LIMITS,
  DISCORD_LOCALES,
  DISCORD_SNOWFLAKE_MAX,
  DISCORD_SNOWFLAKE_PATTERN,
  SCHEMA_VERSION,
} from "./constants.js"
import type { DiscordClient } from "./discord-client.js"
import { DiscordApiError } from "./errors.js"
import {
  ALL_KNOWN_PERMISSION_BITS,
  discordPermissionNames,
  type DiscordPermissionName,
} from "./permissions.js"
import type { ScopePolicy } from "./policy.js"
import type { RequestOptions } from "./types.js"

export const APPLICATION_COMMAND_DEFINITION_READ_LIMITS = Object.freeze({
  aggregateCharacters: 256_000,
  aggregateNodes: 2_000,
  channelTypes: 32,
  enumValues: 16,
  enumMaximum: 100,
  fileTypeCharacters: 100,
  nameCharacters: 32,
  stringLength: 6_000,
  descriptionCharacters: DISCORD_LIMITS.applicationCommandDescriptionCharacters,
  localizations: 64,
  optionDepth: 3,
  permissionDigits: 256,
  recordFields: 64,
})

export type ObservedApplicationCommandField<T> =
  | { state: "omitted" }
  | { state: "null" }
  | { state: "reported"; value: T }

export interface ApplicationCommandDefinitionReadRequest {
  guildId: string
  scope: "global" | "guild"
  commandId: string
}

export interface ApplicationCommandReadLocalization {
  locale: string
  value: string
}

export interface ApplicationCommandReadVocabulary {
  values: string[]
  unknownValues: number
}

export interface ApplicationCommandReadDiscriminant {
  state: "known" | "unknown"
  code: number | null
  name: string
}

export interface ApplicationCommandReadChoice {
  name: string
  value: string | number
  nameLocalizations: ObservedApplicationCommandField<ApplicationCommandReadLocalization[]>
  nameLocalized: ObservedApplicationCommandField<string>
}

export interface ApplicationCommandReadOption {
  type: ApplicationCommandReadDiscriminant
  name: string
  description: string
  nameLocalizations: ObservedApplicationCommandField<ApplicationCommandReadLocalization[]>
  descriptionLocalizations: ObservedApplicationCommandField<ApplicationCommandReadLocalization[]>
  nameLocalized: ObservedApplicationCommandField<string>
  descriptionLocalized: ObservedApplicationCommandField<string>
  required: ObservedApplicationCommandField<boolean>
  autocomplete: ObservedApplicationCommandField<boolean>
  choices: ObservedApplicationCommandField<ApplicationCommandReadChoice[]>
  options: ObservedApplicationCommandField<ApplicationCommandReadOption[]>
  channelTypes: ObservedApplicationCommandField<ApplicationCommandReadVocabulary>
  minimum: ObservedApplicationCommandField<number>
  maximum: ObservedApplicationCommandField<number>
  minLength: ObservedApplicationCommandField<number>
  maxLength: ObservedApplicationCommandField<number>
  fileTypes: ObservedApplicationCommandField<string[]>
}

export interface ApplicationCommandReadObservation {
  id: string
  applicationId: string
  version: string
  type: ApplicationCommandReadDiscriminant
  name: string
  description: string
  guildId: ObservedApplicationCommandField<string>
  nameLocalizations: ObservedApplicationCommandField<ApplicationCommandReadLocalization[]>
  descriptionLocalizations: ObservedApplicationCommandField<ApplicationCommandReadLocalization[]>
  nameLocalized: ObservedApplicationCommandField<string>
  descriptionLocalized: ObservedApplicationCommandField<string>
  defaultMemberPermissions: ObservedApplicationCommandField<{ names: DiscordPermissionName[]; unknownBits: string }>
  nsfw: ObservedApplicationCommandField<boolean>
  contexts: ObservedApplicationCommandField<ApplicationCommandReadVocabulary>
  integrationTypes: ObservedApplicationCommandField<ApplicationCommandReadVocabulary>
  handler: ObservedApplicationCommandField<ApplicationCommandReadDiscriminant>
  dmPermission: ObservedApplicationCommandField<boolean>
  defaultPermission: ObservedApplicationCommandField<boolean>
  options: ObservedApplicationCommandField<ApplicationCommandReadOption[]>
}

export interface ApplicationCommandDefinitionReadResult {
  application: { id: string; botId: string }
  guildId: string
  scope: "global" | "guild"
  commandId: string
  command: ApplicationCommandReadObservation
  evidence: {
    unknownFieldCount: number
    unknownOptionTypeCount: number
    unknownCommandTypeCount: number
    unknownEnumValueCount: number
    unknownLocaleCount: number
    unknownPermissionBits: string
    missingRequiredFieldCount: number
    completeSupportedProjection: boolean
    localizationCoverage: "observed-values-only"
    defaultsApplied: false
  }
  privacy: {
    persistence: "none"
    rawPayloads: "omitted"
    unknownFieldValues: "omitted"
    text: "selected-transient-untrusted"
  }
  schemaVersion: number
  status: "ok" | "partial"
  warnings: readonly string[]
}

export interface ApplicationCommandDefinitionReadServiceClient extends Pick<
  DiscordClient,
  "getGuild" | "getGlobalApplicationCommand" | "getGuildApplicationCommand"
> {}

export interface ApplicationCommandDefinitionReadServiceOptions {
  client: ApplicationCommandDefinitionReadServiceClient
  policy: Pick<ScopePolicy, "assertGuildAllowed">
}

export class ApplicationCommandDefinitionReadEvidenceError extends Error {
  override name = "ApplicationCommandDefinitionReadEvidenceError"
  constructor() {
    super("Discord application-command definition evidence is invalid or unavailable")
  }
}

const MISSING = Symbol("missing-command-field")
const COMMAND_TYPES: Readonly<Record<number, string>> = Object.freeze({ 1: "chat-input", 2: "user", 3: "message", 4: "primary-entry-point" })
const OPTION_TYPES: Readonly<Record<number, string>> = Object.freeze({ 1: "subcommand", 2: "subcommand-group", 3: "string", 4: "integer", 5: "boolean", 6: "user", 7: "channel", 8: "role", 9: "mentionable", 10: "number", 11: "attachment" })
const CONTEXTS: Readonly<Record<number, string>> = Object.freeze({ 0: "guild", 1: "bot-dm", 2: "private-channel" })
const INSTALLATIONS: Readonly<Record<number, string>> = Object.freeze({ 0: "guild-install", 1: "user-install" })
const HANDLERS: Readonly<Record<number, string>> = Object.freeze({ 1: "application", 2: "discord-launch-activity" })
const LOCALES: ReadonlySet<string> = new Set(DISCORD_LOCALES)
const REQUEST_KEYS = ["commandId", "guildId", "scope"] as const
const LOCALIZATION_KEYS = ["name_localizations", "description_localizations", "name_localized", "description_localized"] as const
const COMMAND_KEYS = ["id", "application_id", "version", "type", "name", "description", "guild_id", "default_member_permissions", "nsfw", "contexts", "integration_types", "handler", "dm_permission", "default_permission", "options", ...LOCALIZATION_KEYS] as const
const OPTION_KEYS = ["type", "name", "description", "required", "autocomplete", "choices", "options", "channel_types", "min_value", "max_value", "min_length", "max_length", "file_types", ...LOCALIZATION_KEYS] as const
const OPTION_COMMON_KEYS = ["type", "name", "description", "required", ...LOCALIZATION_KEYS] as const
const OPTION_EXTRA_KEYS: Readonly<Record<number, readonly string[]>> = Object.freeze({
  1: ["options"],
  2: ["options"],
  3: ["autocomplete", "choices", "min_length", "max_length"],
  4: ["autocomplete", "choices", "min_value", "max_value"],
  5: [],
  6: [],
  7: ["channel_types"],
  8: [],
  9: [],
  10: ["autocomplete", "choices", "min_value", "max_value"],
  11: ["file_types"],
})
const CHOICE_KEYS = ["name", "value", "name_localizations", "name_localized"] as const
const NUMBER_BOUND = 2 ** 53

interface EvidenceContext {
  characters: number
  nodes: number
  active: Set<object>
  unknownFieldCount: number
  unknownOptionTypeCount: number
  unknownCommandTypeCount: number
  unknownEnumValueCount: number
  unknownLocaleCount: number
  unknownPermissionBits: bigint
  missingRequiredFieldCount: number
}

type DataRecord = Record<string, unknown>

function fail(): never {
  throw new ApplicationCommandDefinitionReadEvidenceError()
}

function canonicalId(value: unknown): value is string {
  return typeof value === "string" && DISCORD_SNOWFLAKE_PATTERN.test(value)
    && BigInt(value) > 0n && BigInt(value) <= DISCORD_SNOWFLAKE_MAX && BigInt(value).toString() === value
}

function own(record: DataRecord, key: string): unknown | typeof MISSING {
  const descriptor = Object.getOwnPropertyDescriptor(record, key)
  if (!descriptor) return MISSING
  if (!Object.hasOwn(descriptor, "value") || descriptor.value === undefined) fail()
  return descriptor.value
}

function required(record: DataRecord, key: string): unknown {
  const value = own(record, key)
  if (value === MISSING) fail()
  return value
}

function dataRecord(value: unknown, allowed: readonly string[], context: EvidenceContext): DataRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const keys = Object.keys(value)
  if (keys.length > APPLICATION_COMMAND_DEFINITION_READ_LIMITS.recordFields) fail()
  context.nodes += 1
  if (context.nodes > APPLICATION_COMMAND_DEFINITION_READ_LIMITS.aggregateNodes) fail()
  context.unknownFieldCount += keys.filter((key) => !allowed.includes(key)).length
  return value as DataRecord
}

function denseArray(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail()
  const copied: unknown[] = []
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index)
    if (!descriptor || !Object.hasOwn(descriptor, "value") || descriptor.value === undefined) fail()
    copied.push(descriptor.value)
  }
  return copied
}

function text(value: unknown, minimum: number, maximum: number, context: EvidenceContext): string {
  if (typeof value !== "string") fail()
  try { encodeURIComponent(value) } catch { fail() }
  const length = [...value].length
  context.characters += length
  if (length < minimum || length > maximum || context.characters > APPLICATION_COMMAND_DEFINITION_READ_LIMITS.aggregateCharacters) fail()
  return value
}

function integer(value: unknown, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) fail()
  return value
}

function bool(value: unknown): boolean {
  if (typeof value !== "boolean") fail()
  return value
}

function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > NUMBER_BOUND) fail()
  return value
}

function observed<T>(record: DataRecord, key: string, parse: (value: unknown) => T, nullable = false): ObservedApplicationCommandField<T> {
  const value = own(record, key)
  if (value === MISSING) return { state: "omitted" }
  if (value === null) {
    if (!nullable) fail()
    return { state: "null" }
  }
  return { state: "reported", value: parse(value) }
}

function localizations(value: unknown, maximum: number, context: EvidenceContext, minimum = 1): ApplicationCommandReadLocalization[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail()
  const record = value as DataRecord
  const keys = Object.keys(record)
  if (keys.length > APPLICATION_COMMAND_DEFINITION_READ_LIMITS.localizations) fail()
  const values: ApplicationCommandReadLocalization[] = []
  for (const locale of keys) {
    if (!LOCALES.has(locale)) { context.unknownLocaleCount += 1; continue }
    context.nodes += 1
    if (context.nodes > APPLICATION_COMMAND_DEFINITION_READ_LIMITS.aggregateNodes) fail()
    values.push({ locale, value: text(required(record, locale), minimum, maximum, context) })
  }
  return values
}

function localizationFields(
  record: DataRecord,
  context: EvidenceContext,
  nameMaximum: number = APPLICATION_COMMAND_DEFINITION_READ_LIMITS.nameCharacters,
  descriptionMinimum: number = 1,
  descriptionMaximum: number = APPLICATION_COMMAND_DEFINITION_READ_LIMITS.descriptionCharacters,
) {
  return {
    nameLocalizations: observed(record, "name_localizations", (value) => localizations(value, nameMaximum, context), true),
    descriptionLocalizations: observed(record, "description_localizations", (value) => localizations(value, descriptionMaximum, context, descriptionMinimum), true),
    nameLocalized: observed(record, "name_localized", (value) => text(value, 1, nameMaximum, context)),
    descriptionLocalized: observed(record, "description_localized", (value) => text(value, descriptionMinimum, descriptionMaximum, context)),
  }
}

function vocabulary(value: unknown, names: Readonly<Record<number, string>>, maximum: number, context: EvidenceContext): ApplicationCommandReadVocabulary {
  const codes = denseArray(value, maximum).map((entry) => integer(entry, 0, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.enumMaximum))
  if (new Set(codes).size !== codes.length) fail()
  const result: ApplicationCommandReadVocabulary = { values: [], unknownValues: 0 }
  for (const code of codes) {
    const name = names[code]
    if (name) result.values.push(name)
    else { result.unknownValues += 1; context.unknownEnumValueCount += 1 }
  }
  return result
}

function discriminant(code: number, names: Readonly<Record<number, string>>): ApplicationCommandReadDiscriminant {
  const name = names[code]
  return name === undefined
    ? { state: "unknown", code: null, name: "unknown" }
    : { state: "known", code, name }
}

function choices(value: unknown, context: EvidenceContext, optionType: number): ApplicationCommandReadChoice[] {
  return denseArray(value, DISCORD_LIMITS.applicationCommandChoices).map((value) => {
    const record = dataRecord(value, CHOICE_KEYS, context)
    const selected = required(record, "value")
    let choiceValue: string | number
    if (optionType === 3) {
      choiceValue = text(selected, 0, DISCORD_LIMITS.applicationCommandChoiceCharacters, context)
    } else if (optionType === 4) {
      choiceValue = integer(selected, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)
    } else if (optionType === 10) {
      choiceValue = number(selected)
    } else {
      choiceValue = typeof selected === "string"
        ? text(selected, 0, DISCORD_LIMITS.applicationCommandChoiceCharacters, context)
        : number(selected)
    }
    return {
      name: text(required(record, "name"), 1, DISCORD_LIMITS.applicationCommandChoiceCharacters, context),
      value: choiceValue,
      nameLocalizations: observed(record, "name_localizations", (value) => localizations(value, DISCORD_LIMITS.applicationCommandChoiceCharacters, context), true),
      nameLocalized: observed(record, "name_localized", (value) => text(value, 1, DISCORD_LIMITS.applicationCommandChoiceCharacters, context)),
    }
  })
}

function options(value: unknown, depth: number, parent: number | null, context: EvidenceContext): ApplicationCommandReadOption[] {
  if (depth > APPLICATION_COMMAND_DEFINITION_READ_LIMITS.optionDepth) fail()
  const entries = denseArray(value, DISCORD_LIMITS.applicationCommandOptions)
  const result: ApplicationCommandReadOption[] = []
  for (const value of entries) {
    const record = dataRecord(value, OPTION_KEYS, context)
    if (context.active.has(record)) fail()
    context.active.add(record)
    const code = integer(required(record, "type"), 1, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.enumMaximum)
    const name = OPTION_TYPES[code] ?? "unknown"
    if (name === "unknown") context.unknownOptionTypeCount += 1
    const extraKeys = OPTION_EXTRA_KEYS[code]
    if (extraKeys !== undefined) {
      const allowed = new Set<string>([...OPTION_COMMON_KEYS, ...extraKeys])
      if (Object.keys(record).some((key) => OPTION_KEYS.includes(key as typeof OPTION_KEYS[number]) && !allowed.has(key))) fail()
    }
    if ((parent === 2 && code !== 1 && name !== "unknown") || (parent === 1 && (code === 1 || code === 2))) fail()
    const children = observed(record, "options", (value) => options(value, depth + 1, code, context))
    if (code > 2 && name !== "unknown" && children.state === "reported" && children.value.length > 0) fail()
    const output: ApplicationCommandReadOption = {
      type: discriminant(code, OPTION_TYPES), name: text(required(record, "name"), 1, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.nameCharacters, context),
      description: text(required(record, "description"), 1, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.descriptionCharacters, context),
      ...localizationFields(record, context),
      required: observed(record, "required", bool), autocomplete: observed(record, "autocomplete", bool),
      choices: observed(record, "choices", (value) => choices(value, context, code)), options: children,
      channelTypes: observed(record, "channel_types", (value) => vocabulary(value, CHANNEL_TYPE_NAMES, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.channelTypes, context)),
      minimum: observed(record, "min_value", (value) => code === 4 ? integer(value, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) : number(value)),
      maximum: observed(record, "max_value", (value) => code === 4 ? integer(value, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) : number(value)),
      minLength: observed(record, "min_length", (value) => integer(value, 0, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.stringLength)),
      maxLength: observed(record, "max_length", (value) => integer(value, 1, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.stringLength)),
      fileTypes: observed(record, "file_types", (value) => denseArray(value, DISCORD_LIMITS.applicationCommandFileTypes).map((entry) => text(entry, 1, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.fileTypeCharacters, context))),
    }
    if (output.autocomplete.state === "reported" && output.autocomplete.value && output.choices.state === "reported") fail()
    if (output.minimum.state === "reported" && output.maximum.state === "reported" && output.minimum.value > output.maximum.value) fail()
    if (output.minLength.state === "reported" && output.maxLength.state === "reported" && output.minLength.value > output.maxLength.value) fail()
    result.push(output)
    context.active.delete(record)
  }
  if (parent === null && result.some(({ type }) => type.code === 1 || type.code === 2)
    && result.some(({ type }) => type.name !== "unknown" && type.code !== 1 && type.code !== 2)) fail()
  return result
}

function permissions(value: unknown, context: EvidenceContext): { names: DiscordPermissionName[]; unknownBits: string } {
  if (typeof value !== "string" || value.length > APPLICATION_COMMAND_DEFINITION_READ_LIMITS.permissionDigits || !/^(0|[1-9][0-9]*)$/.test(value)) fail()
  const bits = BigInt(value)
  const unknownBits = bits & ~ALL_KNOWN_PERMISSION_BITS
  context.unknownPermissionBits |= unknownBits
  return { names: discordPermissionNames(bits), unknownBits: unknownBits.toString() }
}

export function normalizeApplicationCommandDefinitionReadRequest(value: ApplicationCommandDefinitionReadRequest): Readonly<ApplicationCommandDefinitionReadRequest> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).length !== REQUEST_KEYS.length || Object.keys(value).some((key) => !REQUEST_KEYS.includes(key as typeof REQUEST_KEYS[number]))) {
    throw new RangeError("Application-command definition request requires exact known fields")
  }
  const record = value as unknown as DataRecord
  const entries = REQUEST_KEYS.map((key) => Object.getOwnPropertyDescriptor(record, key))
  if (entries.some((entry) => !entry || !Object.hasOwn(entry, "value"))) throw new RangeError("Application-command definition request requires own data fields")
  const commandId = entries[0]?.value as unknown
  const guildId = entries[1]?.value as unknown
  const scope = entries[2]?.value as unknown
  if (!canonicalId(commandId) || !canonicalId(guildId) || (scope !== "global" && scope !== "guild")) {
    throw new RangeError("Application-command definition request requires canonical IDs and an exact scope")
  }
  return Object.freeze({ commandId, guildId, scope })
}

async function fetchEvidence<T>(invoke: () => Promise<T>, signal: AbortSignal | undefined, route: string): Promise<T> {
  if (signal?.aborted) throw new DOMException("Application-command definition read cancelled", "AbortError")
  try { return await invoke() } catch (error) {
    if (signal?.aborted) throw new DOMException("Application-command definition read cancelled", "AbortError")
    if (error instanceof DiscordApiError) {
      throw new DiscordApiError({
        message: "Discord application-command definition request failed", method: "GET", route,
        status: Number.isSafeInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500,
        ...(Number.isSafeInteger(error.code) && (error.code as number) >= 0 ? { code: error.code as number } : {}),
        ...(Number.isFinite(error.retryAfterMs) && (error.retryAfterMs as number) >= 0 ? { retryAfterMs: error.retryAfterMs as number } : {}),
      })
    }
    fail()
  }
}

export class ApplicationCommandDefinitionReadService {
  readonly #client: ApplicationCommandDefinitionReadServiceClient
  readonly #policy: Pick<ScopePolicy, "assertGuildAllowed">

  constructor(options: ApplicationCommandDefinitionReadServiceOptions) {
    this.#client = options.client
    this.#policy = options.policy
  }

  async get(applicationId: string, botId: string, value: ApplicationCommandDefinitionReadRequest, optionsValue: RequestOptions = {}): Promise<ApplicationCommandDefinitionReadResult> {
    const request = normalizeApplicationCommandDefinitionReadRequest(value)
    const signal = optionsValue.signal
    const transportOptions: RequestOptions = signal ? Object.freeze({ signal }) : Object.freeze({})
    if (!canonicalId(applicationId) || !canonicalId(botId)) throw new RangeError("Application-command definition read identity is invalid")
    this.#policy.assertGuildAllowed(request.guildId)
    const anchor = await fetchEvidence(() => this.#client.getGuild(request.guildId, transportOptions), signal, "/guilds/{guild.id}")
    if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)) fail()
    const anchorId = required(anchor as unknown as DataRecord, "id")
    if (!canonicalId(anchorId) || anchorId !== request.guildId) fail()
    const raw = request.scope === "global"
      ? await fetchEvidence(() => this.#client.getGlobalApplicationCommand(applicationId, request.commandId, transportOptions), signal, "/applications/{application.id}/commands/{command.id}")
      : await fetchEvidence(() => this.#client.getGuildApplicationCommand(applicationId, request.guildId, request.commandId, transportOptions), signal, "/applications/{application.id}/guilds/{guild.id}/commands/{command.id}")
    if (signal?.aborted) throw new DOMException("Application-command definition read cancelled", "AbortError")
    const context: EvidenceContext = { characters: 0, nodes: 0, active: new Set(), unknownFieldCount: 0, unknownOptionTypeCount: 0, unknownCommandTypeCount: 0, unknownEnumValueCount: 0, unknownLocaleCount: 0, unknownPermissionBits: 0n, missingRequiredFieldCount: 0 }
    const record = dataRecord(raw, COMMAND_KEYS, context)
    const id = required(record, "id")
    const app = required(record, "application_id")
    const version = required(record, "version")
    if (!canonicalId(id) || id !== request.commandId || !canonicalId(app) || app !== applicationId || !canonicalId(version)) fail()
    const guildId = observed(record, "guild_id", (value) => { if (!canonicalId(value)) fail(); return value }, true)
    if (request.scope === "guild" ? guildId.state !== "reported" || guildId.value !== request.guildId : guildId.state === "reported") fail()
    const code = integer(required(record, "type"), 1, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.enumMaximum)
    const type = COMMAND_TYPES[code] ?? "unknown"
    if (type === "unknown") context.unknownCommandTypeCount += 1
    const commandOptions = observed(record, "options", (value) => options(value, 1, null, context))
    if (code !== 1 && type !== "unknown" && commandOptions.state === "reported" && commandOptions.value.length > 0) fail()
    const description = text(required(record, "description"), code === 1 || code === 4 ? 1 : 0, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.descriptionCharacters, context)
    if ((code === 2 || code === 3) && description !== "") fail()
    const defaultMemberPermissions = observed(record, "default_member_permissions", (value) => permissions(value, context), true)
    if (defaultMemberPermissions.state === "omitted") context.missingRequiredFieldCount += 1
    const command: ApplicationCommandReadObservation = {
      id, applicationId: app, version, type: discriminant(code, COMMAND_TYPES), guildId,
      name: text(required(record, "name"), 1, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.nameCharacters, context), description,
      ...localizationFields(record, context, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.nameCharacters,
        code === 1 || code === 4 ? 1 : 0, code === 2 || code === 3 ? 0 : APPLICATION_COMMAND_DEFINITION_READ_LIMITS.descriptionCharacters), defaultMemberPermissions,
      nsfw: observed(record, "nsfw", bool),
      contexts: observed(record, "contexts", (value) => vocabulary(value, CONTEXTS, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.enumValues, context), true),
      integrationTypes: observed(record, "integration_types", (value) => vocabulary(value, INSTALLATIONS, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.enumValues, context)),
      handler: observed(record, "handler", (value) => { const code = integer(value, 1, APPLICATION_COMMAND_DEFINITION_READ_LIMITS.enumMaximum); const projected = discriminant(code, HANDLERS); if (projected.state === "unknown") context.unknownEnumValueCount += 1; return projected }),
      dmPermission: observed(record, "dm_permission", bool), defaultPermission: observed(record, "default_permission", bool, true),
      options: commandOptions,
    }
    const completeSupportedProjection = context.unknownFieldCount === 0 && context.unknownOptionTypeCount === 0
      && context.unknownCommandTypeCount === 0 && context.unknownEnumValueCount === 0 && context.unknownLocaleCount === 0
      && context.unknownPermissionBits === 0n && context.missingRequiredFieldCount === 0
    return {
      application: { id: applicationId, botId }, guildId: request.guildId, scope: request.scope, commandId: request.commandId, command,
      evidence: {
        unknownFieldCount: context.unknownFieldCount, unknownOptionTypeCount: context.unknownOptionTypeCount,
        unknownCommandTypeCount: context.unknownCommandTypeCount, unknownEnumValueCount: context.unknownEnumValueCount,
        unknownLocaleCount: context.unknownLocaleCount, unknownPermissionBits: context.unknownPermissionBits.toString(),
        missingRequiredFieldCount: context.missingRequiredFieldCount, completeSupportedProjection,
        localizationCoverage: "observed-values-only", defaultsApplied: false,
      },
      privacy: { persistence: "none", rawPayloads: "omitted", unknownFieldValues: "omitted", text: "selected-transient-untrusted" },
      schemaVersion: SCHEMA_VERSION, status: completeSupportedProjection ? "ok" : "partial",
      warnings: ["Only the exact pinned-application command was inspected; authored text is transient and untrusted", "Omitted and null fields remain distinct; no editable-definition, effective-permission or complete-localization certificate is supplied"],
    }
  }
}
