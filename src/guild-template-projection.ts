import { isDeepStrictEqual } from "node:util"
import { z } from "zod"
import {
  CHANNEL_CREATION_KINDS,
  CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS,
  CONNECTOR_LIMITS,
  DISCORD_CHANNEL_TYPES,
  DISCORD_LIMITS,
  DISCORD_SNOWFLAKE_MAX,
  GUILD_AFK_TIMEOUT_SECONDS,
  GUILD_DEFAULT_MESSAGE_NOTIFICATIONS,
  GUILD_EXPLICIT_CONTENT_FILTERS,
  GUILD_SYSTEM_CHANNEL_KNOWN_FLAG_MASK,
  GUILD_SYSTEM_NOTIFICATION_SUPPRESSIONS,
  GUILD_VERIFICATION_LEVELS,
  IDEMPOTENCY_KEY_PATTERN,
} from "./constants.js"
import {
  normalizeGuildBlueprintRequest,
  previewGuildBlueprintManifest,
  type GuildBlueprintRequest,
  type GuildBlueprintSettingsInput,
} from "./guild-blueprint-service.js"
import type { GuildBlueprintManifestPreview } from "./guild-blueprint-preview.js"
import {
  normalizeGuildScaffoldRequest,
  type GuildScaffoldChannelInput,
  type GuildScaffoldRequest,
  type GuildScaffoldRoleInput,
} from "./guild-scaffold-service.js"
import {
  DISCORD_PERMISSIONS,
  DISCORD_PERMISSION_NAMES,
  discordPermissionBitfield,
  discordPermissionNames,
} from "./permissions.js"
import {
  capturePublicTemplateValue,
  captureRetainedPublicTemplateAnalysis,
  PUBLIC_TEMPLATE_ANALYSIS_LIMITS,
  publicGuildTemplateAnalysisSchema,
  type PublicGuildTemplateAnalysis,
  type PublicTemplateField,
} from "./public-template-analysis.js"
import { logicalRoleNameKey } from "./role-administration-service.js"
import { encodeDiscordAuditReason } from "./write-input.js"

const INVALID_PROJECTION = "Guild template projection input or result is invalid or unavailable"
const MINIMUM_RESOURCES = 2
const graphLimits = PUBLIC_TEMPLATE_ANALYSIS_LIMITS
const roleRefSchema = z.string().regex(/^role:(0|[1-9][0-9]{0,2})$/u)
const channelRefSchema = z.string().regex(/^channel:(0|[1-9][0-9]{0,2})$/u)
const sourceRefSchema = z.union([roleRefSchema, channelRefSchema, z.enum(["settings", "source"])])
const roleKeySchema = z.string().regex(/^template_role_[0-9]{3}$/u)
const channelKeySchema = z.string().regex(/^template_channel_[0-9]{3}$/u)
const resourceKeySchema = z.union([roleKeySchema, channelKeySchema])
const numberSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const stateSchema = z.enum(["missing", "null", "value", "withheld", "unreported"])
const countSchema = (max: number) => numberSchema.max(max)
const settingNames = [
  "verificationLevel",
  "explicitContentFilter",
  "defaultMessageNotifications",
  "afkTimeout",
  "systemChannelFlags",
  "systemChannelRef",
  "afkChannelRef",
] as const
const settingNameSchema = z.enum(settingNames)
const roleOmissions = ["providerSymbol", "managed", "roleMembership", "roleCosmetics"] as const
const channelOmissions = ["providerSymbol", "parentSymbol", "bitrate", "userLimit"] as const
const settingOmissions = ["afkChannelSymbol", "systemChannelSymbol", "preferredLocale", "profileAndMedia"] as const
const accountingFieldSchema = z.enum([
  "name", "permissions", "color", "hoist", "mentionable", "position", ...roleOmissions,
  "type", "parentRef", "permissionOverwrites", "topic", "nsfw", "slowmode",
  "autoArchiveDuration", "forumConfiguration", ...channelOmissions.slice(1),
  ...settingNames, ...settingOmissions, "unknownFields",
])
const MAX_ACCOUNTING_ROWS = graphLimits.roles * (6 + roleOmissions.length)
  + graphLimits.channels * (10 + channelOmissions.length)
  + settingNames.length + settingOmissions.length + 1
const MAX_FINDINGS = MAX_ACCOUNTING_ROWS + 5
const targetNameSchema = z.string().min(1).max(graphLimits.nameCharacters)
  .refine(value => value.trim() === value && !/[\u0000-\u001F\u007F]/u.test(value))
const targetTopicSchema = z.string().min(1).max(DISCORD_LIMITS.channelTopicCharacters)
  .refine(value => value.trim().length > 0 && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value))
const commonRequestFields = {
  guildId: z.string().regex(/^[1-9][0-9]{0,19}$/u)
    .refine(value => value.length < 20 || value <= DISCORD_SNOWFLAKE_MAX.toString())
    .describe("Exact target guild ID to use in the emitted scaffold or blueprint request."),
  auditReason: z.string().min(1).max(DISCORD_LIMITS.auditReasonEncodedCharacters)
    .refine(value => {
      try { encodeDiscordAuditReason(value); return true }
      catch { return false }
    }).describe("Reason to carry into the generated downstream request."),
  operationKey: z.string().min(CONNECTOR_LIMITS.idempotencyKeyMinimumCharacters)
    .max(CONNECTOR_LIMITS.idempotencyKeyCharacters).regex(IDEMPOTENCY_KEY_PATTERN)
    .describe("Stable operation key to carry into downstream planning and execution. The compiler does not reserve it."),
}

export const guildTemplateProjectionInputSchema = z.strictObject({
  snapshot: publicGuildTemplateAnalysisSchema.describe("Complete caller-retained analysis from inspect_public_guild_template."),
  ...commonRequestFields,
  roles: z.array(z.strictObject({ ref: roleRefSchema, name: targetNameSchema.optional() })).max(graphLimits.roles)
    .describe("Select exact role references from the snapshot and optionally rename them for the target."),
  channels: z.array(z.strictObject({ ref: channelRefSchema, name: targetNameSchema.optional() })).max(graphLimits.channels)
    .describe("Select channel references and their required parents from the snapshot. Each selection may supply a target name."),
  roleOrder: z.array(roleRefSchema).min(2).max(graphLimits.roles).optional()
    .describe("Optional ordering of selected role references in the target blueprint."),
  channelOrders: z.array(z.array(channelRefSchema).min(2).max(graphLimits.channels)).min(1)
    .max(Math.floor(graphLimits.channels / 2)).optional()
    .describe("Optional ordering chains of selected channels that share a parent and ordering group."),
  settingsFields: z.array(settingNameSchema).min(1).max(settingNames.length).optional()
    .describe("Select supported snapshot settings to include in the target request."),
  acknowledgeNewAccessModel: z.literal(true).optional()
    .describe("Acknowledge that the generated request does not recreate the source access model."),
  acknowledgeTargetDefaults: z.literal(true).optional()
    .describe("Acknowledge that omitted settings take their real target defaults."),
})
export type GuildTemplateProjectionInput = z.infer<typeof guildTemplateProjectionInputSchema>

const optionsSchema = z.strictObject({
  forbiddenTexts: z.array(z.string().min(1).max(graphLimits.forbiddenTextCharacters)).max(graphLimits.forbiddenTexts).optional(),
})
const targetPermissionNames = DISCORD_PERMISSION_NAMES.filter(name => name !== "ADMINISTRATOR")
const permissionListSchema = z.array(z.enum(targetPermissionNames)).max(targetPermissionNames.length)
  .refine(items => new Set(items).size === items.length)
const categorySchema = z.strictObject({
  key: channelKeySchema,
  kind: z.literal("category"),
  name: targetNameSchema,
})
const channelFields = {
  key: channelKeySchema,
  kind: z.enum(["text", "forum"]),
  name: targetNameSchema,
  parentKey: channelKeySchema.optional(),
  topic: targetTopicSchema.optional(),
}
const roleFields = {
  key: roleKeySchema,
  name: targetNameSchema,
  permissions: permissionListSchema,
  primaryColor: countSchema(DISCORD_LIMITS.roleColor),
  hoist: z.boolean(),
  mentionable: z.boolean(),
}
const scaffoldFields = {
  roles: z.array(z.strictObject({
    ...roleFields,
    permissions: roleFields.permissions.optional(),
    primaryColor: roleFields.primaryColor.optional(),
    hoist: roleFields.hoist.optional(),
    mentionable: roleFields.mentionable.optional(),
  })).max(CONNECTOR_LIMITS.scaffoldRoles),
  channels: z.array(z.union([
    categorySchema,
    z.strictObject({
      ...channelFields,
      nsfw: z.boolean().optional(),
      rateLimitPerUser: countSchema(DISCORD_LIMITS.channelRateLimitSeconds).optional(),
    }),
  ])).max(CONNECTOR_LIMITS.scaffoldChannels),
}
function validResourceCount(count: number): boolean {
  return count >= MINIMUM_RESOURCES && count <= CONNECTOR_LIMITS.scaffoldSteps
}
function validScaffoldSize(value: { roles: readonly unknown[]; channels: readonly unknown[] }): boolean {
  return validResourceCount(value.roles.length + value.channels.length)
}
const scaffoldRequestSchema = z.strictObject({ ...commonRequestFields, ...scaffoldFields })
  .refine(validScaffoldSize, "A bounded scaffold is required")
const roleReferenceSchema = z.strictObject({ kind: z.literal("scaffold"), key: roleKeySchema })
const channelReferenceSchema = z.strictObject({ kind: z.literal("scaffold"), key: channelKeySchema })
const blueprintPhaseFields = {
  roleOrder: z.array(roleReferenceSchema).min(2).max(CONNECTOR_LIMITS.scaffoldRoles).optional(),
  channelOrders: z.array(z.strictObject({
    channels: z.array(channelReferenceSchema).min(2).max(CONNECTOR_LIMITS.scaffoldChannels),
  })).min(1).max(Math.floor(CONNECTOR_LIMITS.scaffoldChannels / 2)).optional(),
  settings: z.strictObject({
    verificationLevel: z.enum(GUILD_VERIFICATION_LEVELS).optional(),
    explicitContentFilter: z.enum(GUILD_EXPLICIT_CONTENT_FILTERS).optional(),
    defaultMessageNotifications: z.enum(GUILD_DEFAULT_MESSAGE_NOTIFICATIONS).optional(),
    afkTimeoutSeconds: z.literal(GUILD_AFK_TIMEOUT_SECONDS).optional(),
    suppressedSystemNotifications: z.array(z.enum(GUILD_SYSTEM_NOTIFICATION_SUPPRESSIONS))
      .max(GUILD_SYSTEM_NOTIFICATION_SUPPRESSIONS.length).optional(),
    systemChannel: channelReferenceSchema.nullable().optional(),
    afkChannel: z.null().optional(),
  }).refine(settings => Object.values(settings).some(value => value !== undefined), "A selected setting is required").optional(),
}
function hasBlueprintPhase(value: { roleOrder?: unknown; channelOrders?: unknown; settings?: unknown }): boolean {
  return value.roleOrder !== undefined || value.channelOrders !== undefined || value.settings !== undefined
}
const blueprintRequestSchema = z.strictObject({
  ...commonRequestFields,
  scaffold: z.strictObject(scaffoldFields).refine(validScaffoldSize, "A bounded scaffold is required"),
  ...blueprintPhaseFields,
}).refine(hasBlueprintPhase, "A selected blueprint phase is required")

const digestSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/u)
const previewEntryKindSchema = z.enum(["structure", "role-ordering", "channel-ordering", "settings"])
const MAX_PREVIEW_REFS = CONNECTOR_LIMITS.scaffoldSteps + CONNECTOR_LIMITS.scaffoldChannels
const blueprintPreviewSchema = z.strictObject({
  authority: z.strictObject({
    discordContacted: z.literal(false),
    executablePlanCreated: z.literal(false),
    liveStateAssessed: z.literal(false),
    requestDigestAuthority: z.literal("comparison-only-not-an-approval"),
    writeAuthorityGranted: z.literal(false),
  }),
  normalizedManifest: z.strictObject({
    guildId: commonRequestFields.guildId,
    auditReason: commonRequestFields.auditReason,
    operationKeyHash: digestSchema,
    ...blueprintPhaseFields,
    scaffold: z.strictObject({
      roles: z.array(z.strictObject(roleFields)).max(CONNECTOR_LIMITS.scaffoldRoles),
      channels: z.array(z.union([
        categorySchema,
        z.strictObject({
          ...channelFields,
          nsfw: z.boolean(),
          rateLimitPerUser: countSchema(DISCORD_LIMITS.channelRateLimitSeconds),
          defaultAutoArchiveDuration: z.literal(CHANNEL_DEFAULT_AUTO_ARCHIVE_DURATIONS),
        }),
      ])).max(CONNECTOR_LIMITS.scaffoldChannels),
      stepLimit: z.literal(CONNECTOR_LIMITS.scaffoldStepLimit),
    }).refine(validScaffoldSize, "A bounded scaffold is required"),
  }).refine(hasBlueprintPhase, "A selected blueprint phase is required"),
  operationKeyHash: digestSchema,
  privacy: z.strictObject({
    manifestPersistence: z.literal("none"),
    rawOperationKeyReturned: z.literal(false),
    responseContent: z.literal("transient-untrusted-caller-input"),
  }),
  requestDigest: z.string().regex(/^hmac-sha256:[0-9a-f]{64}$/u),
  schemaVersion: z.literal(1),
  sequence: z.array(z.strictObject({
    dependsOn: z.array(z.string().max(48)).max(1),
    id: z.string().max(48),
    kind: previewEntryKindSchema,
    manifestIndex: countSchema(CONNECTOR_LIMITS.scaffoldSteps).optional(),
    manifestPath: z.string().max(128),
    potentialWriteStages: z.array(z.enum([
      "create-additive-resource", "order-resolved-role-adjacency",
      "order-resolved-channel-adjacency", "configure-guild-settings",
    ])).length(1),
    references: z.array(z.strictObject({
      kind: z.literal("scaffold"),
      key: resourceKeySchema,
      path: z.string().max(128),
      relationship: z.enum(["declares", "uses"]),
      resource: z.enum(["channel", "role"]),
    })).max(MAX_PREVIEW_REFS),
    sequenceIndex: countSchema(CONNECTOR_LIMITS.scaffoldSteps + 1),
  })).min(2).max(CONNECTOR_LIMITS.scaffoldSteps + 2),
  status: z.literal("previewed"),
  summary: z.strictObject({
    entries: numberSchema,
    exactReferences: z.literal(0),
    potentialWriteStages: numberSchema,
    scaffoldDeclarations: numberSchema,
    scaffoldReferences: numberSchema,
  }),
  warnings: z.array(z.string().max(graphLimits.findingCharacters)).length(4),
})

const findingText = Object.freeze({
  TARGET_RESOURCE_LIMIT: "The selection does not fit the target scaffold resource limits",
  NEW_ACCESS_ACKNOWLEDGEMENT_REQUIRED: "Acknowledge that target access is independent of the source template",
  TARGET_DEFAULTS_ACKNOWLEDGEMENT_REQUIRED: "Acknowledge the target defaults disclosed in field accounting",
  SOURCE_FIELD_UNAVAILABLE: "A required source field is missing, null, or withheld",
  SOURCE_FIELD_INVALID: "A reported source field cannot be used by the target scaffold",
  TARGET_ROLE_NAME_RESERVED: "The selected target role name is reserved by Discord",
  SOURCE_PARENT_UNREPRESENTABLE: "The source parent must be an explicit root or a selected rooted category",
  ADMINISTRATOR_PERMISSION: "A selected role requires Administrator, which the target scaffold cannot grant",
  UNKNOWN_PERMISSION_BITS: "A selected role contains permission bits the target scaffold cannot represent",
  UNSUPPORTED_CHANNEL_TYPE: "A selected source channel type cannot be created by the target scaffold",
  SELECTED_SETTING_UNREPRESENTABLE: "A selected source setting is unavailable or cannot be represented by the target blueprint",
  CHANNEL_ORDER_CROSSES_PARENTS: "A channel order chain must remain within one selected source parent",
  TARGET_REQUEST_INVALID: "The target planner rejected the selected fields, names, or order constraints",
})
type FindingCode = keyof typeof findingText
const findingSchema = z.strictObject({
  code: z.enum(Object.keys(findingText) as [FindingCode, ...FindingCode[]]),
  message: z.string().max(graphLimits.findingCharacters),
  sourceRef: sourceRefSchema,
}).refine(row => row.message === findingText[row.code], "Fixed projection finding text is required")
const reasonSchema = z.enum([
  "REPORTED_VALUE", "EXPLICIT_SOURCE_ABSENCE", "NAME_OVERRIDE", "EXPLICIT_TARGET_ORDER",
  "TARGET_DEFAULT", "SOURCE_IDENTITY_OMITTED", "SOURCE_ORDER_OMITTED", "SOURCE_FIELD_UNAVAILABLE",
  "SOURCE_FIELD_INVALID", "TARGET_ROLE_NAME_RESERVED", "SOURCE_PARENT_UNREPRESENTABLE", "ADMINISTRATOR_PERMISSION",
  "UNKNOWN_PERMISSION_BITS", "UNSUPPORTED_CHANNEL_TYPE", "SELECTED_SETTING_UNREPRESENTABLE",
  "UNSUPPORTED_FIELD", "SETTING_NOT_SELECTED", "OVERWRITES_NOT_IMPORTED",
  "OVERWRITE_EVIDENCE_UNAVAILABLE", "UNKNOWN_FIELDS_DISCARDED",
])
const targetDefaults = Object.freeze({
  permissions: Object.freeze([] as const),
  color: 0,
  hoist: false,
  mentionable: false,
  topic: null,
  nsfw: false,
  slowmode: 0,
  autoArchiveDuration: 1440,
} as const)
const accountingSchema = z.strictObject({
  sourceRef: sourceRefSchema,
  field: accountingFieldSchema,
  sourceState: stateSchema,
  disposition: z.enum(["preserved", "authored", "defaulted", "unimported", "blocked"]),
  reasonCode: reasonSchema,
  count: numberSchema.optional(),
  targetDefault: z.union([z.literal(0), z.literal(1440), z.literal(false), z.null(), z.tuple([])]).optional(),
}).refine(row => {
  const expected = targetDefaults[row.field as keyof typeof targetDefaults]
  return row.disposition === "defaulted"
    ? expected !== undefined && isDeepStrictEqual(row.targetDefault, expected)
    : row.targetDefault === undefined
}, "A defaulted field must disclose its target default")
const bindingSchema = z.union([
  z.strictObject({ sourceRef: roleRefSchema, key: roleKeySchema, kind: z.literal("role") }),
  z.strictObject({ sourceRef: channelRefSchema, key: channelKeySchema, kind: z.enum(CHANNEL_CREATION_KINDS) }),
])
const newAccessReviewCode = "NEW_ACCESS_ACKNOWLEDGEMENT_REQUIRED"
const targetDefaultsReviewCode = "TARGET_DEFAULTS_ACKNOWLEDGEMENT_REQUIRED"
const reviewCodeSet = new Set<FindingCode>([newAccessReviewCode, targetDefaultsReviewCode])

function hasTargetDefaults(accounting: readonly Accounting[]): boolean {
  return accounting.some(row => row.disposition === "defaulted")
}

function missingAcknowledgements(
  acknowledgements: { newAccessModel: boolean; targetDefaults: boolean },
  defaultsRequired: boolean,
): FindingCode[] {
  const missing: FindingCode[] = []
  if (!acknowledgements.newAccessModel) missing.push(newAccessReviewCode)
  if (defaultsRequired && !acknowledgements.targetDefaults) missing.push(targetDefaultsReviewCode)
  return missing
}
export const guildTemplateProjectionResultSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal("guild-template-projection"),
  status: z.enum(["ready", "review-required", "blocked"]),
  targetKind: z.enum(["scaffold", "blueprint"]),
  request: z.union([scaffoldRequestSchema, blueprintRequestSchema]).nullable(),
  nextTool: z.enum(["plan_guild_scaffold", "plan_guild_blueprint"]).nullable(),
  blueprintPreview: blueprintPreviewSchema.nullable(),
  bindings: z.array(bindingSchema).max(graphLimits.roles + graphLimits.channels),
  canonicalSequence: z.array(bindingSchema).max(CONNECTOR_LIMITS.scaffoldSteps),
  summary: z.strictObject({
    selectedRoles: countSchema(graphLimits.roles),
    selectedChannels: countSchema(graphLimits.channels),
    excludedRoles: countSchema(graphLimits.roles).nullable(),
    excludedChannels: countSchema(graphLimits.channels).nullable(),
    selectedSettings: countSchema(settingNames.length),
    selectedOverwriteCount: countSchema(graphLimits.overwrites),
    unavailableOverwriteEvidenceChannels: countSchema(graphLimits.channels),
  }),
  fieldAccounting: z.array(accountingSchema).max(MAX_ACCOUNTING_ROWS),
  findings: z.array(findingSchema).max(MAX_FINDINGS),
  sourceCoverage: publicGuildTemplateAnalysisSchema.shape.coverage,
  acknowledgements: z.strictObject({
    newAccessModel: z.boolean(),
    targetDefaults: z.boolean(),
    targetDefaultsRequired: z.boolean(),
  }),
  authority: z.strictObject({
    discordContacted: z.literal(false),
    liveStateAssessed: z.literal(false),
    executablePlanCreated: z.literal(false),
    writeAuthorityGranted: z.literal(false),
    scopeGranted: z.literal(false),
    approvalGranted: z.literal(false),
  }),
  privacy: z.strictObject({
    sourcePayloadReturned: z.literal(false),
    knownCapabilityTextReturned: z.literal(false),
    persisted: z.literal(false),
  }),
  limitations: z.strictObject({
    accessPreserved: z.literal(false),
    publicVisibilityGuaranteed: z.literal(false),
    visualFidelityGuaranteed: z.literal(false),
    originalOrderPreserved: z.literal(false),
    freshPlanRequired: z.literal(true),
  }),
}).superRefine((result, context) => {
  const defaultsRequired = hasTargetDefaults(result.fieldAccounting)
  const missing = missingAcknowledgements(result.acknowledgements, defaultsRequired)
  const reviewFindings = result.findings.filter(row => reviewCodeSet.has(row.code))
  if (result.acknowledgements.targetDefaultsRequired !== defaultsRequired
    || reviewFindings.length !== missing.length
    || !missing.every(code => reviewFindings.some(row => row.code === code && row.sourceRef === "source"))) {
    context.addIssue({ code: "custom", message: "Projection acknowledgements must agree with the field accounting and findings" })
    return
  }
  const blocked = result.findings.some(row => !reviewCodeSet.has(row.code))
  const initialStatus = blocked ? "blocked" : result.findings.length ? "review-required" : "ready"
  const ready = result.status === "ready"
  const validReady = result.request !== null
    && missing.length === 0
    && result.bindings.length === result.canonicalSequence.length
    && (result.targetKind === "scaffold"
      ? result.nextTool === "plan_guild_scaffold" && "roles" in result.request && result.blueprintPreview === null
        && matchesScaffold(result.request, result.bindings, result.canonicalSequence)
      : result.nextTool === "plan_guild_blueprint" && "scaffold" in result.request
        && result.blueprintPreview !== null
        && matchesBlueprint(result.request, result.blueprintPreview, result.bindings, result.canonicalSequence))
  const validDiagnosis = result.request === null && result.nextTool === null
    && result.blueprintPreview === null && result.canonicalSequence.length === 0
  if (result.status !== initialStatus || !(ready ? validReady : validDiagnosis)) {
    context.addIssue({ code: "custom", message: "Projection result status must agree with its request, preview, and planner" })
  }
})

type ScaffoldSequence = {
  roles: readonly { key: string }[]
  channels: readonly { key: string; kind: ChannelKind }[]
}

function canonicalBindings(structure: ScaffoldSequence, bindings: Binding[]): Binding[] {
  const byKey = new Map(bindings.map(binding => [binding.key, binding]))
  if (byKey.size !== bindings.length
    || containsDuplicate(bindings.map(binding => binding.sourceRef))
    || byKey.size !== structure.roles.length + structure.channels.length) invalid()
  const ordered = [...structure.roles.map(role => ({ ...role, kind: "role" as const })), ...structure.channels]
  return ordered.map(row => {
    const binding = byKey.get(row.key)
    if (!binding || binding.kind !== row.kind) invalid()
    return binding
  })
}

function matchesScaffold(
  request: z.infer<typeof scaffoldRequestSchema>, bindings: Binding[], sequence: Binding[],
): boolean {
  try {
    const normalized = normalizeGuildScaffoldRequest(request as GuildScaffoldRequest)
    return isDeepStrictEqual(sequence, canonicalBindings(normalized, bindings))
  } catch {
    return false
  }
}

function matchesBlueprint(
  request: z.infer<typeof blueprintRequestSchema>,
  preview: z.infer<typeof blueprintPreviewSchema>,
  bindings: Binding[],
  sequence: Binding[],
): boolean {
  try {
    const exact = previewGuildBlueprintManifest(request as GuildBlueprintRequest)
    return isDeepStrictEqual(preview, exact)
      && isDeepStrictEqual(sequence, canonicalBindings(exact.normalizedManifest.scaffold, bindings))
  } catch {
    return false
  }
}

type Result = z.infer<typeof guildTemplateProjectionResultSchema>
type SharedResult = Omit<Result, "status" | "targetKind" | "request" | "nextTool" | "blueprintPreview">
type ProjectionChannelInput =
  | { kind: "category"; key: string; name: string; parentKey?: never }
  | (Pick<GuildScaffoldChannelInput, "key" | "name" | "nsfw" | "parentKey" | "rateLimitPerUser" | "topic">
    & { kind: "text" | "forum" })
type ProjectionStructure = {
  channels: readonly ProjectionChannelInput[]
  roles: readonly GuildScaffoldRoleInput[]
}
type ProjectionScaffoldRequest = Pick<GuildScaffoldRequest, "auditReason" | "guildId" | "operationKey"> & ProjectionStructure
type ProjectionSettings = Pick<GuildBlueprintSettingsInput,
  "verificationLevel" | "explicitContentFilter" | "defaultMessageNotifications" | "afkTimeoutSeconds" | "suppressedSystemNotifications">
  & { afkChannel?: null; systemChannel?: ScaffoldReference | null }
type ProjectionBlueprintRequest = Pick<GuildBlueprintRequest, "auditReason" | "guildId" | "operationKey">
  & {
    scaffold: ProjectionStructure
    channelOrders?: readonly { channels: readonly ScaffoldReference[] }[]
    roleOrder?: readonly ScaffoldReference[]
    settings?: ProjectionSettings
  }
export type GuildTemplateProjectionResult = SharedResult & (
  | { status: "ready"; targetKind: "scaffold"; request: ProjectionScaffoldRequest; nextTool: "plan_guild_scaffold"; blueprintPreview: null }
  | { status: "ready"; targetKind: "blueprint"; request: ProjectionBlueprintRequest; nextTool: "plan_guild_blueprint"; blueprintPreview: GuildBlueprintManifestPreview }
  | { status: "review-required" | "blocked"; targetKind: Result["targetKind"]; request: null; nextTool: null; blueprintPreview: null }
)

type Accounting = z.infer<typeof accountingSchema>
type Binding = z.infer<typeof bindingSchema>
type Field = Accounting["field"]
type Finding = z.infer<typeof findingSchema>
type Role = Extract<PublicGuildTemplateAnalysis["graph"]["roles"], { state: "value" }>["value"][number]
type Channel = Extract<PublicGuildTemplateAnalysis["graph"]["channels"], { state: "value" }>["value"][number]
type Settings = PublicGuildTemplateAnalysis["graph"]["settings"]
type Setting = typeof settingNames[number]
type ChannelKind = GuildScaffoldChannelInput["kind"]
type ScaffoldReference = z.infer<typeof channelReferenceSchema>

const CHANNEL_KINDS: ReadonlyMap<number, ChannelKind> = new Map([
  [DISCORD_CHANNEL_TYPES.category, "category"],
  [DISCORD_CHANNEL_TYPES.text, "text"],
  [DISCORD_CHANNEL_TYPES.forum, "forum"],
])
const SYSTEM_NOTIFICATION_BITS = Object.freeze({
  "guild-reminders": 1n << 2n,
  "join-notification-replies": 1n << 3n,
  "join-notifications": 1n << 0n,
  "premium-subscriptions": 1n << 1n,
  "role-subscription-purchase-notification-replies": 1n << 5n,
  "role-subscription-purchase-notifications": 1n << 4n,
})
const KNOWN_PERMISSION_BITS = discordPermissionBitfield(DISCORD_PERMISSION_NAMES)
const RESERVED_ROLE_NAME_KEY = logicalRoleNameKey("@everyone")
const PUBLIC_TEMPLATE_URL_PATTERN = /(?:https?:\/\/)?(?:www\.)?(?:discord\.new\/|discord(?:app)?\.com\/(?:template\/|api\/v[0-9]+\/guilds\/templates\/))/iu
const DISCORD_CREDENTIAL_PATTERN = /(?:mfa\.[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{20,30}\.[A-Za-z0-9_-]{6,8}\.[A-Za-z0-9_-]{20,})/u

function invalid(): never {
  throw new RangeError(INVALID_PROJECTION)
}

export function captureGuildTemplateProjectionValue(input: unknown): unknown {
  try { return capturePublicTemplateValue(input) }
  catch { return invalid() }
}

function unsafeTargetText(text: string, forbidden: readonly string[]): boolean {
  return PUBLIC_TEMPLATE_URL_PATTERN.test(text) || DISCORD_CREDENTIAL_PATTERN.test(text)
    || forbidden.some(value => text.includes(value))
}

function containsDuplicate(values: readonly string[]): boolean {
  return new Set(values).size !== values.length
}

function rows<T>(field: PublicTemplateField<T[]>): T[] {
  return field.state === "value" ? field.value : []
}

function select<T extends { ref: string }>(
  source: T[],
  selection: { ref: string; name?: string | undefined }[],
  prefix: "role" | "channel",
): { source: T; key: string; name?: string }[] {
  const byRef = new Map(source.map(row => [row.ref, row]))
  if (containsDuplicate(selection.map(row => row.ref))) invalid()
  return selection.map((row, index) => {
    const source = byRef.get(row.ref)
    if (!source) invalid()
    return {
      source,
      key: `template_${prefix}_${String(index).padStart(3, "0")}`,
      ...(row.name === undefined ? {} : { name: row.name }),
    }
  })
}

function channelKind(channel: Channel): ChannelKind | undefined {
  return channel.type.state === "value" ? CHANNEL_KINDS.get(channel.type.value) : undefined
}

function createReport(fieldAccounting: Accounting[], findings: Finding[]) {
  function finding(code: FindingCode, sourceRef = "source"): void {
    findings.push({ code, sourceRef, message: findingText[code] })
  }
  function record(
    sourceRef: string, field: Field, sourceState: Accounting["sourceState"],
    disposition: Accounting["disposition"], reasonCode: Accounting["reasonCode"], count?: number,
  ): void {
    const targetDefault = disposition === "defaulted" ? targetDefaults[field as keyof typeof targetDefaults] : undefined
    fieldAccounting.push({
      sourceRef, field, sourceState, disposition, reasonCode,
      ...(count === undefined ? {} : { count }),
      ...(targetDefault === undefined ? {} : { targetDefault: targetDefault !== null && typeof targetDefault === "object" ? [] : targetDefault }),
    })
  }
  function block(
    sourceRef: string, field: Field, sourceState: Accounting["sourceState"],
    code: Extract<Accounting["reasonCode"], FindingCode>,
  ): undefined {
    finding(code, sourceRef)
    record(sourceRef, field, sourceState, "blocked", code)
    return undefined
  }
  function scalar<T, U>(
    ref: string, field: Field, input: PublicTemplateField<T>, convert: (value: T) => U | undefined,
    invalidCode: Parameters<typeof block>[3] = "SOURCE_FIELD_INVALID",
    missing: "default" | "block" = "default",
  ): U | undefined {
    if (input.state === "value") {
      const output = convert(input.value)
      if (output === undefined) return block(ref, field, input.state, invalidCode)
      record(ref, field, input.state, "preserved", "REPORTED_VALUE")
      return output
    }
    if (input.state === "missing" && missing === "default") {
      record(ref, field, input.state, "defaulted", "TARGET_DEFAULT")
      return undefined
    }
    return block(ref, field, input.state, missing === "block" ? invalidCode : "SOURCE_FIELD_UNAVAILABLE")
  }
  function name(ref: string, field: PublicTemplateField<string>, override: string | undefined): string | undefined {
    if (override === undefined) {
      return scalar(ref, "name", field, value => targetNameSchema.safeParse(value).success ? value : undefined,
        field.state === "value" ? "SOURCE_FIELD_INVALID" : "SOURCE_FIELD_UNAVAILABLE", "block")
    }
    record(ref, "name", field.state, "authored", "NAME_OVERRIDE")
    return override
  }
  function position(ref: string, source: PublicTemplateField<number>, ordered: ReadonlySet<string>): void {
    if (ordered.has(ref)) record(ref, "position", source.state, "authored", "EXPLICIT_TARGET_ORDER")
    else record(ref, "position", source.state, "unimported", "SOURCE_ORDER_OMITTED")
  }
  return { block, finding, name, position, record, scalar }
}
type Report = ReturnType<typeof createReport>

function roleRequest(
  selected: { source: Role; key: string; name?: string },
  order: ReadonlySet<string>,
  report: Report,
): GuildScaffoldRoleInput | undefined {
  const { source, key } = selected
  const ref = source.ref
  const candidateName = selected.name ?? (source.name.state === "value" ? source.name.value : undefined)
  const name = candidateName !== undefined && logicalRoleNameKey(candidateName) === RESERVED_ROLE_NAME_KEY
    ? report.block(ref, "name", source.name.state, "TARGET_ROLE_NAME_RESERVED")
    : report.name(ref, source.name, selected.name)
  const permissionBits = source.permissions.state === "value" ? BigInt(source.permissions.value) : undefined
  let permissions: GuildScaffoldRoleInput["permissions"]
  if (permissionBits !== undefined && (permissionBits & DISCORD_PERMISSIONS.ADMINISTRATOR) !== 0n) {
    report.block(ref, "permissions", "value", "ADMINISTRATOR_PERMISSION")
  } else {
    permissions = report.scalar(ref, "permissions", source.permissions, value => {
      const bits = BigInt(value)
      return bits & ~KNOWN_PERMISSION_BITS ? undefined : discordPermissionNames(bits)
    }, "UNKNOWN_PERMISSION_BITS")
  }
  const primaryColor = report.scalar(ref, "color", source.color, value => value)
  const hoist = report.scalar(ref, "hoist", source.hoist, value => value)
  const mentionable = report.scalar(ref, "mentionable", source.mentionable, value => value)
  report.position(ref, source.position, order)
  report.record(ref, "providerSymbol", source.providerSymbol.state, "unimported", "SOURCE_IDENTITY_OMITTED")
  report.record(ref, "managed", source.managed.state, "unimported", "SOURCE_IDENTITY_OMITTED")
  report.record(ref, "roleMembership", "unreported", "unimported", "UNSUPPORTED_FIELD")
  report.record(ref, "roleCosmetics", "unreported", "unimported", "UNSUPPORTED_FIELD")
  if (name === undefined) return undefined
  return {
    key, name,
    ...(permissions === undefined ? {} : { permissions }),
    ...(primaryColor === undefined ? {} : { primaryColor }),
    ...(hoist === undefined ? {} : { hoist }),
    ...(mentionable === undefined ? {} : { mentionable }),
  }
}

function channelRequest(
  selected: { source: Channel; key: string; name?: string },
  selectedChannels: ReadonlyMap<string, { source: Channel; key: string }>,
  order: ReadonlySet<string>,
  report: Report,
): ProjectionChannelInput | undefined {
  const { source, key } = selected
  const ref = source.ref
  const name = report.name(ref, source.name, selected.name)
  const kind = report.scalar(ref, "type", source.type, value => CHANNEL_KINDS.get(value),
    source.type.state === "value" ? "UNSUPPORTED_CHANNEL_TYPE" : "SOURCE_FIELD_UNAVAILABLE", "block")
  const parent = source.parentRef.state === "value" ? selectedChannels.get(source.parentRef.value) : undefined
  let parentKey: string | undefined
  if (source.parentRef.state === "null") {
    report.record(ref, "parentRef", "null", "preserved", "EXPLICIT_SOURCE_ABSENCE")
  } else if (kind !== undefined && kind !== "category" && parent !== undefined
    && channelKind(parent.source) === "category" && parent.source.parentRef.state === "null") {
    parentKey = parent.key
    report.record(ref, "parentRef", "value", "preserved", "REPORTED_VALUE")
  } else {
    report.block(ref, "parentRef", source.parentRef.state, "SOURCE_PARENT_UNREPRESENTABLE")
  }
  report.position(ref, source.position, order)
  report.record(ref, "providerSymbol", source.providerSymbol.state, "unimported", "SOURCE_IDENTITY_OMITTED")
  report.record(ref, "parentSymbol", source.parentSymbol.state, "unimported", "SOURCE_IDENTITY_OMITTED")
  for (const field of ["bitrate", "userLimit"] as const) {
    report.record(ref, field, source[field].state, "unimported", "UNSUPPORTED_FIELD")
  }
  const overwrites = source.permissionOverwrites
  report.record(ref, "permissionOverwrites", overwrites.state, "unimported",
    overwrites.state === "value" ? "OVERWRITES_NOT_IMPORTED" : "OVERWRITE_EVIDENCE_UNAVAILABLE",
    overwrites.state === "value" ? overwrites.value.length : undefined)
  let topic: string | undefined
  let nsfw: boolean | undefined
  let rateLimitPerUser: number | undefined
  if (kind === "text" || kind === "forum") {
    if (source.topic.state === "null") report.record(ref, "topic", "null", "preserved", "EXPLICIT_SOURCE_ABSENCE")
    else topic = report.scalar(ref, "topic", source.topic, value => targetTopicSchema.safeParse(value).success ? value : undefined)
    nsfw = report.scalar(ref, "nsfw", source.nsfw, value => value)
    rateLimitPerUser = report.scalar(ref, "slowmode", source.slowmode, value => (
      value <= DISCORD_LIMITS.channelRateLimitSeconds ? value : undefined
    ))
    report.record(ref, "autoArchiveDuration", "unreported", "defaulted", "TARGET_DEFAULT")
    if (kind === "forum") report.record(ref, "forumConfiguration", "unreported", "unimported", "UNSUPPORTED_FIELD")
  } else {
    for (const field of ["topic", "nsfw", "slowmode"] as const) {
      report.record(ref, field, source[field].state, "unimported", "UNSUPPORTED_FIELD")
    }
  }
  if (name === undefined || kind === undefined) return undefined
  if (kind === "category") return { key, kind, name }
  return {
    key, kind, name,
    ...(parentKey === undefined ? {} : { parentKey }),
    ...(topic === undefined ? {} : { topic }),
    ...(nsfw === undefined ? {} : { nsfw }),
    ...(rateLimitPerUser === undefined ? {} : { rateLimitPerUser }),
  }
}

function settingsRequest(
  source: Settings,
  selection: readonly Setting[],
  selectedChannels: ReadonlyMap<string, { source: Channel; key: string }>,
  report: Report,
): ProjectionBlueprintRequest["settings"] {
  const result: ProjectionSettings = {}
  function preserve<T, U>(field: Setting, input: PublicTemplateField<T>, convert: (value: T) => U | undefined): U | undefined {
    return report.scalar("settings", field, input, convert, "SELECTED_SETTING_UNREPRESENTABLE", "block")
  }
  for (const field of settingNames) {
    if (!selection.includes(field)) {
      report.record("settings", field, source[field].state, "unimported", "SETTING_NOT_SELECTED")
      continue
    }
    switch (field) {
      case "verificationLevel": {
        const value = preserve(field, source[field], index => GUILD_VERIFICATION_LEVELS[index])
        if (value !== undefined) result.verificationLevel = value
        break
      }
      case "explicitContentFilter": {
        const value = preserve(field, source[field], index => GUILD_EXPLICIT_CONTENT_FILTERS[index])
        if (value !== undefined) result.explicitContentFilter = value
        break
      }
      case "defaultMessageNotifications": {
        const value = preserve(field, source[field], index => GUILD_DEFAULT_MESSAGE_NOTIFICATIONS[index])
        if (value !== undefined) result.defaultMessageNotifications = value
        break
      }
      case "afkTimeout": {
        const value = preserve(field, source[field], seconds => GUILD_AFK_TIMEOUT_SECONDS.find(item => item === seconds))
        if (value !== undefined) result.afkTimeoutSeconds = value
        break
      }
      case "systemChannelFlags": {
        const value = preserve(field, source[field], item => {
          const bits = BigInt(item)
          if (bits & ~BigInt(GUILD_SYSTEM_CHANNEL_KNOWN_FLAG_MASK)) return undefined
          return GUILD_SYSTEM_NOTIFICATION_SUPPRESSIONS.filter(name => (bits & SYSTEM_NOTIFICATION_BITS[name]) !== 0n)
        })
        if (value !== undefined) result.suppressedSystemNotifications = value
        break
      }
      case "afkChannelRef":
        if (source[field].state === "null") {
          result.afkChannel = null
          report.record("settings", field, "null", "preserved", "EXPLICIT_SOURCE_ABSENCE")
        } else report.block("settings", field, source[field].state, "SELECTED_SETTING_UNREPRESENTABLE")
        break
      case "systemChannelRef": {
        if (source[field].state === "null") {
          result.systemChannel = null
          report.record("settings", field, "null", "preserved", "EXPLICIT_SOURCE_ABSENCE")
        } else {
          const value = preserve(field, source[field], ref => {
            const selected = selectedChannels.get(ref)
            return selected && channelKind(selected.source) === "text"
              ? { kind: "scaffold" as const, key: selected.key } : undefined
          })
          if (value !== undefined) result.systemChannel = value
        }
        break
      }
    }
  }
  for (const field of settingOmissions) {
    const state = field === "profileAndMedia" ? "unreported" : source[field].state
    const reason = field === "afkChannelSymbol" || field === "systemChannelSymbol"
      ? "SOURCE_IDENTITY_OMITTED" : "UNSUPPORTED_FIELD"
    report.record("settings", field, state, "unimported", reason)
  }
  return selection.length ? result : undefined
}

function reference(key: string): ScaffoldReference {
  return { kind: "scaffold", key }
}

function assemble(input: GuildTemplateProjectionInput, snapshot: PublicGuildTemplateAnalysis): GuildTemplateProjectionResult {
  const roleSelection = select(rows(snapshot.graph.roles), input.roles, "role")
  const channelSelection = select(rows(snapshot.graph.channels), input.channels, "channel")
  const rolesByRef = new Map(roleSelection.map(row => [row.source.ref, row]))
  const channelsByRef = new Map(channelSelection.map(row => [row.source.ref, row]))
  const selectedSettings = input.settingsFields ?? []
  const channelOrderRefs = input.channelOrders?.flat() ?? []
  const roleOrderRefs = input.roleOrder ?? []
  if (containsDuplicate(selectedSettings) || containsDuplicate(roleOrderRefs) || containsDuplicate(channelOrderRefs)
    || roleOrderRefs.some(ref => !rolesByRef.has(ref)) || channelOrderRefs.some(ref => !channelsByRef.has(ref))) invalid()

  const fieldAccounting: Accounting[] = []
  const findings: Finding[] = []
  const report = createReport(fieldAccounting, findings)
  const targetKind = hasBlueprintPhase({ roleOrder: input.roleOrder, channelOrders: input.channelOrders, settings: input.settingsFields })
    ? "blueprint" : "scaffold"
  if (roleSelection.length > CONNECTOR_LIMITS.scaffoldRoles
    || channelSelection.length > CONNECTOR_LIMITS.scaffoldChannels
    || !validResourceCount(roleSelection.length + channelSelection.length)) report.finding("TARGET_RESOURCE_LIMIT")
  const roles: GuildScaffoldRoleInput[] = []
  const channels: ProjectionChannelInput[] = []
  const bindings: Binding[] = []
  const roleOrdering = new Set(roleOrderRefs)
  const channelOrdering = new Set(channelOrderRefs)
  let selectedOverwriteCount = 0
  let unavailableOverwriteEvidenceChannels = 0
  for (const selected of roleSelection) {
    bindings.push({ sourceRef: selected.source.ref, key: selected.key, kind: "role" })
    const role = roleRequest(selected, roleOrdering, report)
    if (role !== undefined) roles.push(role)
  }
  for (const selected of channelSelection) {
    const kind = channelKind(selected.source)
    if (kind !== undefined) bindings.push({ sourceRef: selected.source.ref, key: selected.key, kind })
    const channel = channelRequest(selected, channelsByRef, channelOrdering, report)
    if (channel !== undefined) channels.push(channel)
    const evidence = selected.source.permissionOverwrites
    if (evidence.state === "value") selectedOverwriteCount += evidence.value.length
    else unavailableOverwriteEvidenceChannels++
  }
  const settings = settingsRequest(snapshot.graph.settings, selectedSettings, channelsByRef, report)
  const roleOrder = input.roleOrder?.map(ref => reference(rolesByRef.get(ref)!.key))
  const channelOrders = input.channelOrders?.map(chain => {
    const selected = chain.map(ref => channelsByRef.get(ref)!)
    const parents = new Set(selected.flatMap(row => row.source.parentRef.state === "value"
      ? [row.source.parentRef.value] : row.source.parentRef.state === "null" ? [null] : []))
    if (parents.size > 1) report.finding("CHANNEL_ORDER_CROSSES_PARENTS", chain[0]!)
    return { channels: selected.map(row => reference(row.key)) }
  })
  if (snapshot.coverage.unknownFieldCount) {
    report.record("source", "unknownFields", "unreported", "unimported", "UNKNOWN_FIELDS_DISCARDED", snapshot.coverage.unknownFieldCount)
  }
  const defaultsRequired = hasTargetDefaults(fieldAccounting)
  const acknowledgements = {
    newAccessModel: input.acknowledgeNewAccessModel === true,
    targetDefaults: input.acknowledgeTargetDefaults === true,
    targetDefaultsRequired: defaultsRequired,
  }
  for (const code of missingAcknowledgements(acknowledgements, defaultsRequired)) report.finding(code)

  const shared: SharedResult = {
    schemaVersion: 1,
    kind: "guild-template-projection",
    bindings,
    canonicalSequence: [],
    summary: {
      selectedRoles: roleSelection.length,
      selectedChannels: channelSelection.length,
      excludedRoles: snapshot.graph.roles.state === "value" ? snapshot.graph.roles.value.length - roleSelection.length : null,
      excludedChannels: snapshot.graph.channels.state === "value" ? snapshot.graph.channels.value.length - channelSelection.length : null,
      selectedSettings: selectedSettings.length,
      selectedOverwriteCount,
      unavailableOverwriteEvidenceChannels,
    },
    fieldAccounting,
    findings,
    sourceCoverage: snapshot.coverage,
    acknowledgements,
    authority: {
      discordContacted: false,
      liveStateAssessed: false,
      executablePlanCreated: false,
      writeAuthorityGranted: false,
      scopeGranted: false,
      approvalGranted: false,
    },
    privacy: { sourcePayloadReturned: false, knownCapabilityTextReturned: false, persisted: false },
    limitations: {
      accessPreserved: false,
      publicVisibilityGuaranteed: false,
      visualFidelityGuaranteed: false,
      originalOrderPreserved: false,
      freshPlanRequired: true,
    },
  }
  const { guildId, auditReason, operationKey } = input
  const common = { guildId, auditReason, operationKey }
  if (findings.every(row => reviewCodeSet.has(row.code))) {
    try {
      const request = { ...common, roles, channels }
      const normalized = normalizeGuildScaffoldRequest(request)
      if (targetKind === "scaffold" && !findings.length) {
        return {
          ...shared, status: "ready", targetKind, request, nextTool: "plan_guild_scaffold",
          blueprintPreview: null, canonicalSequence: canonicalBindings(normalized, bindings),
        }
      }
      if (targetKind === "blueprint") {
        const blueprint: ProjectionBlueprintRequest = {
          ...common,
          scaffold: { roles, channels },
          ...(roleOrder === undefined ? {} : { roleOrder }),
          ...(channelOrders === undefined ? {} : { channelOrders }),
          ...(settings === undefined ? {} : { settings }),
        }
        const normalizedBlueprint = normalizeGuildBlueprintRequest(blueprint)
        if (!findings.length) {
          return {
            ...shared, status: "ready", targetKind, request: blueprint, nextTool: "plan_guild_blueprint",
            blueprintPreview: previewGuildBlueprintManifest(blueprint),
            canonicalSequence: canonicalBindings(normalizedBlueprint.scaffold, bindings),
          }
        }
      }
    } catch {
      report.finding("TARGET_REQUEST_INVALID")
    }
  }
  const status = findings.some(row => !reviewCodeSet.has(row.code)) ? "blocked" : "review-required"
  return { ...shared, status, targetKind, request: null, nextTool: null, blueprintPreview: null }
}

export function compileGuildTemplateProjection(
  input: GuildTemplateProjectionInput,
  options?: { forbiddenTexts?: readonly string[] },
): GuildTemplateProjectionResult {
  try {
    const projection = guildTemplateProjectionInputSchema.parse(captureGuildTemplateProjectionValue(input))
    const forbiddenTexts = options === undefined ? []
      : optionsSchema.parse(captureGuildTemplateProjectionValue(options)).forbiddenTexts ?? []
    const explicitText = [projection.auditReason, projection.operationKey, ...projection.roles.map(row => row.name), ...projection.channels.map(row => row.name)]
    if (explicitText.some(value => value !== undefined && unsafeTargetText(value, forbiddenTexts))) invalid()
    const snapshot = captureRetainedPublicTemplateAnalysis(projection.snapshot, { forbiddenTexts })
    const result = assemble(projection, snapshot)
    guildTemplateProjectionResultSchema.parse(captureGuildTemplateProjectionValue(result))
    return result
  } catch { return invalid() }
}
