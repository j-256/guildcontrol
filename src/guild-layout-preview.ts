import { z } from "zod"

import {
  CONNECTOR_LIMITS,
  DISCORD_CHANNEL_TYPES,
  GUILD_SCAFFOLD_SYMBOL_PATTERN,
} from "./constants.js"
import {
  normalizeGuildBlueprintRequest,
  type GuildBlueprintRequest,
  type NormalizedGuildBlueprintRequest,
} from "./guild-blueprint-service.js"
import {
  discordPermissionBitfield,
  discordPermissionNames,
  DISCORD_PERMISSION_NAMES,
  evaluatePrincipalPermissions,
  unknownDiscordPermissionBits,
  type DiscordPermissionName,
  type PermissionRoleEvidence,
} from "./permissions.js"
import {
  capturePublicTemplateValue,
  captureRetainedPublicTemplateAnalysis,
  PUBLIC_TEMPLATE_ANALYSIS_LIMITS,
  publicGuildTemplateAnalysisSchema,
  type PublicGuildTemplateAnalysis,
  type PublicTemplateField,
} from "./public-template-analysis.js"
import { ROLE_CREATION_HIGH_RISK_PERMISSIONS } from "./role-administration-service.js"
import type { DiscordChannel, DiscordPermissionOverwrite } from "./types.js"

const INPUT_OR_RESULT_INVALID = "Guild layout preview input or result is invalid or unavailable"
const MAX_CELLS = 16_000
const MAX_RESULT_BYTES = 2_097_152
const graphLimits = PUBLIC_TEMPLATE_ANALYSIS_LIMITS

const roleRefSchema = z.string().regex(/^role:(0|[1-9][0-9]{0,2})$/u)
const channelRefSchema = z.string().regex(/^channel:(0|[1-9][0-9]{0,2})$/u)
const keySchema = z.string().min(1).max(CONNECTOR_LIMITS.scaffoldSymbolCharacters).regex(GUILD_SCAFFOLD_SYMBOL_PATTERN)
const permissionSchema = z.enum(DISCORD_PERMISSION_NAMES)

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length
}

export const guildLayoutAnalysisInputSchema = z.strictObject({
  kind: z.literal("analysis"),
  snapshot: publicGuildTemplateAnalysisSchema.describe("Caller-retained template analysis or supported guild capture."),
  everyoneRoleRef: roleRefSchema.optional().describe("Explicit snapshot role reference for the @everyone permission baseline."),
  roleRefs: z.array(roleRefSchema).max(graphLimits.roles).refine(unique).optional()
    .describe("Optional exact snapshot role references for the modeled access columns."),
})

export const guildLayoutBlueprintControlsSchema = z.strictObject({
  kind: z.literal("blueprint"),
  everyonePermissions: z.array(permissionSchema).max(DISCORD_PERMISSION_NAMES.length).refine(unique).optional()
    .describe("Optional hypothetical @everyone permission baseline for the blueprint preview."),
  roleKeys: z.array(keySchema).max(CONNECTOR_LIMITS.scaffoldRoles).refine(unique).optional()
    .describe("Optional role symbols declared in the blueprint to show as access columns."),
})

export type GuildLayoutPreviewInput =
  | { kind: "analysis"; snapshot: PublicGuildTemplateAnalysis; everyoneRoleRef?: string; roleRefs?: readonly string[] }
  | { kind: "blueprint"; request: GuildBlueprintRequest; everyonePermissions?: readonly DiscordPermissionName[]; roleKeys?: readonly string[] }

function field<T extends z.ZodType>(value: T) {
  return z.discriminatedUnion("state", [
    z.strictObject({ state: z.literal("missing") }),
    z.strictObject({ state: z.literal("null") }),
    z.strictObject({ state: z.literal("withheld") }),
    z.strictObject({ state: z.literal("value"), value }),
  ])
}

const fieldStateSchema = z.enum(["missing", "null", "withheld", "value"])
const roleIdentitySchema = z.union([roleRefSchema, keySchema])
const channelIdentitySchema = z.union([channelRefSchema, keySchema])
const columnRefSchema = z.union([roleIdentitySchema, z.literal("@everyone")])
const countSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const presentationSchema = z.enum(["reported", "authored", "unknown"])
const typeSchema = z.enum(["category", "text", "announcement", "forum", "media", "voice", "stage", "unsupported", "unknown"])
const nameSchema = field(z.string().max(graphLimits.nameCharacters))
const topicSchema = field(z.string().max(graphLimits.topicCharacters))
const colorSchema = field(z.strictObject({
  numeric: z.number().int().min(0).max(0xFFFFFF),
  hex: z.string().regex(/^#[0-9A-F]{6}$/u),
  default: z.boolean(),
}))
const permissionsSummarySchema = z.strictObject({
  state: fieldStateSchema,
  unknownBits: z.boolean().nullable(),
  elevated: z.array(permissionSchema).max(DISCORD_PERMISSION_NAMES.length),
})
const roleSchema = z.strictObject({
  ref: roleIdentitySchema,
  name: nameSchema,
  color: colorSchema,
  hoist: field(z.boolean()),
  permissions: permissionsSummarySchema,
  presentation: presentationSchema,
})
const sidebarRowSchema = z.strictObject({
  ref: channelIdentitySchema,
  parentRef: field(channelIdentitySchema),
  group: z.enum(["root", "category-child", "unresolved"]),
  type: typeSchema,
  sourceType: field(countSchema),
  name: nameSchema,
  topic: topicSchema,
  position: field(countSchema),
  orderUnknown: z.boolean(),
  presentation: presentationSchema,
})
const reasonSchema = z.enum([
  "ROLE_INVENTORY_UNAVAILABLE",
  "CHANNEL_INVENTORY_UNAVAILABLE",
  "EVERYONE_IDENTITY_UNSPECIFIED",
  "EVERYONE_PERMISSIONS_UNSPECIFIED",
  "EVERYONE_PERMISSIONS_UNAVAILABLE",
  "ROLE_PERMISSIONS_UNAVAILABLE",
  "UNKNOWN_ROLE_PERMISSION_BITS",
  "UNSUPPORTED_CHANNEL_TYPE",
  "CHANNEL_TYPE_UNAVAILABLE",
  "OVERWRITES_UNAVAILABLE",
  "UNKNOWN_OVERWRITE_TYPE",
  "UNRESOLVED_OVERWRITE_ROLE",
  "DUPLICATE_ROLE_OVERWRITE",
  "OVERWRITE_MASK_UNAVAILABLE",
  "UNKNOWN_OVERWRITE_PERMISSION_BITS",
  "CONTRADICTORY_OVERWRITE_MASKS",
  "MEMBER_OVERWRITES_EXCLUDED",
  "CHANNEL_PARENT_UNRESOLVED",
  "CHANNEL_ORDER_UNKNOWN",
  "LATER_ROLE_CONFIGURATION",
  "LATER_CHANNEL_METADATA",
  "LATER_CHANNEL_PERMISSION_OVERWRITES",
  "LATER_ROLE_ORDER",
  "LATER_CHANNEL_ORDER",
  "PROFILE_OUT_OF_MODEL",
  "SETTINGS_OUT_OF_MODEL",
  "COMMUNITY_OUT_OF_MODEL",
  "WELCOME_SCREEN_OUT_OF_MODEL",
  "ONBOARDING_OUT_OF_MODEL",
  "AUTOMOD_OUT_OF_MODEL",
  "PUBLICATION_OUT_OF_MODEL",
])
const cellSchema = z.strictObject({
  columnRef: columnRefSchema,
  state: z.enum(["visible-writable", "visible-read-only", "hidden", "unknown"]),
  view: z.enum(["allowed", "denied", "unknown"]),
  write: z.enum(["allowed", "denied", "unknown", "not-applicable"]),
  writeKind: z.enum(["send-messages", "create-post", "connect", "not-applicable", "unknown"]),
  reasonCodes: z.array(reasonSchema).max(reasonSchema.options.length),
})
const columnSchema = z.strictObject({
  ref: columnRefSchema,
  roleRef: roleIdentitySchema.nullable(),
  kind: z.enum(["everyone", "role"]),
})
const orderRefSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("scaffold"), ref: keySchema }),
  z.strictObject({ kind: z.literal("unresolved-exact") }),
])
const orderChainLimit = CONNECTOR_LIMITS.guildBlueprintConvergenceTargets
const phaseCountsSchema = z.strictObject({
  roleConfigurations: countSchema,
  roleOrder: countSchema,
  channelMetadata: countSchema,
  channelOrders: countSchema,
  channelPermissionOverwrites: countSchema,
  profile: countSchema,
  settings: countSchema,
  community: countSchema,
  welcomeScreen: countSchema,
  onboarding: countSchema,
  autoModerationRules: countSchema,
  publications: countSchema,
})
const authority = {
  discordContacted: false,
  liveStateAssessed: false,
  writeAuthorityGranted: false,
  scopeGranted: false,
  approvalGranted: false,
} as const
const warnings = [
  "This preview is local and transient. It grants no authority and does not describe live access.",
  "Each column represents only the everyone baseline and, where selected, one role. Owner, member overrides, extra roles, timeouts, onboarding, membership gates, bans, and thread membership are outside this model.",
  "Write means sending messages in text or announcement channels, creating posts in forums or media channels, or connecting to voice or Stage. Voice capacity, region, actual entry eligibility, and Stage speaking are outside this model.",
  "Blueprint access is hypothetical for new resources with no initial overwrites. Adopted resources and later phases may differ.",
  "The sidebar presents retained or authored evidence. It does not establish Discord client display order.",
] as const

export const guildLayoutPreviewResultSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal("guild-layout-preview"),
  sourceKind: z.enum(["analysis", "blueprint"]),
  liveAuthority: z.literal(false),
  persistence: z.literal(false),
  authority: z.strictObject({
    discordContacted: z.literal(false),
    liveStateAssessed: z.literal(false),
    writeAuthorityGranted: z.literal(false),
    scopeGranted: z.literal(false),
    approvalGranted: z.literal(false),
  }),
  sidebar: z.array(sidebarRowSchema).max(graphLimits.channels),
  roles: z.array(roleSchema).max(graphLimits.roles),
  grid: z.strictObject({
    columns: z.array(columnSchema).max(graphLimits.roles + 1),
    rows: z.array(z.strictObject({
      channelRef: channelIdentitySchema,
      cells: z.array(cellSchema).max(graphLimits.roles + 1),
    })).max(graphLimits.channels),
  }),
  coverage: z.strictObject({
    roleState: fieldStateSchema,
    channelState: fieldStateSchema,
    baseline: z.enum(["reported-everyone", "hypothetical-new-resources", "unavailable"]),
    roleCount: countSchema,
    channelCount: countSchema,
    roleColumnCount: countSchema,
    excludedRoleColumnCount: countSchema,
    cellCount: countSchema.max(MAX_CELLS),
    unknownCellCount: countSchema.max(MAX_CELLS),
    excludedMemberOverwriteCount: countSchema,
    unresolvedChannelCount: countSchema,
    reasonCodes: z.array(reasonSchema).max(reasonSchema.options.length),
    phaseCounts: phaseCountsSchema.nullable(),
  }),
  orderConstraints: z.strictObject({
    roles: z.array(orderRefSchema).max(orderChainLimit),
    channels: z.array(z.strictObject({
      chain: z.array(orderRefSchema).max(orderChainLimit),
      reparentingAcknowledged: z.boolean(),
    })).max(orderChainLimit),
  }),
  markdown: z.string().max(MAX_RESULT_BYTES),
  warnings: z.tuple([
    z.literal(warnings[0]), z.literal(warnings[1]), z.literal(warnings[2]),
    z.literal(warnings[3]), z.literal(warnings[4]),
  ]),
})

export type GuildLayoutPreviewResult = z.infer<typeof guildLayoutPreviewResultSchema>

function invalid(): never {
  throw new RangeError(INPUT_OR_RESULT_INVALID)
}

export function captureGuildLayoutValue(input: unknown): unknown {
  try {
    return capturePublicTemplateValue(input)
  } catch {
    return invalid()
  }
}

const optionsSchema = z.strictObject({
  forbiddenTexts: z.array(z.string().min(1).max(graphLimits.forbiddenTextCharacters)).max(graphLimits.forbiddenTexts).optional(),
})
const analysisEnvelopeSchema = guildLayoutAnalysisInputSchema.extend({ snapshot: z.unknown() })
const blueprintEnvelopeSchema = guildLayoutBlueprintControlsSchema.extend({ request: z.unknown() })

const DISCORD_SENSITIVE_URLS = [
  /(?:discord\.new|discord\.gg|cdn\.discordapp\.com|media\.discordapp\.net)\//iu,
  /discord(?:app)?\.com\/(?:invite|template|oauth2|api\/(?:v[0-9]+\/)?(?:invites|guilds\/templates|webhooks))\//iu,
]
const DISCORD_CREDENTIAL = /(?:mfa\.[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{20,30}\.[A-Za-z0-9_-]{6,8}\.[A-Za-z0-9_-]{20,})/u
const MARKDOWN_CONTROLS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu
const ELEVATED_PERMISSIONS = new Set<DiscordPermissionName>([
  "ADMINISTRATOR",
  ...ROLE_CREATION_HIGH_RISK_PERMISSIONS,
])

const SYNTHETIC_GUILD_ID = "100000000000000001"
const SYNTHETIC_OWNER_ID = "200000000000000001"
const SYNTHETIC_BASELINE_ID = "300000000000000000"
const SYNTHETIC_CHANNEL_ID = "400000000000000001"
const SYNTHETIC_ROLE_ID_START = 300000000000000001n
const EVALUATION_EPOCH = new Date(0)

const CHANNEL_TYPE_NAMES = new Map<number, ModeledType>([
  [DISCORD_CHANNEL_TYPES.category, "category"],
  [DISCORD_CHANNEL_TYPES.text, "text"],
  [DISCORD_CHANNEL_TYPES.announcement, "announcement"],
  [DISCORD_CHANNEL_TYPES.forum, "forum"],
  [DISCORD_CHANNEL_TYPES.media, "media"],
  [DISCORD_CHANNEL_TYPES.voice, "voice"],
  [DISCORD_CHANNEL_TYPES.stageVoice, "stage"],
])
const WRITE_KINDS = {
  category: "not-applicable",
  text: "send-messages",
  announcement: "send-messages",
  forum: "create-post",
  media: "create-post",
  voice: "connect",
  stage: "connect",
  unsupported: "unknown",
  unknown: "unknown",
} as const satisfies Record<ChannelType, GridCell["writeKind"]>
const WRITE_PERMISSIONS = {
  "send-messages": "SEND_MESSAGES",
  "create-post": "SEND_MESSAGES",
  connect: "CONNECT",
} as const satisfies Record<string, DiscordPermissionName>

type Role = z.infer<typeof roleSchema>
type SidebarRow = z.infer<typeof sidebarRowSchema>
type GridCell = z.infer<typeof cellSchema>
type Column = z.infer<typeof columnSchema>
type Reason = z.infer<typeof reasonSchema>
type ChannelType = z.infer<typeof typeSchema>
type ModeledType = Exclude<ChannelType, "unsupported" | "unknown">
type PhaseCounts = z.infer<typeof phaseCountsSchema>
type OrderRef = z.infer<typeof orderRefSchema>
type Coverage = GuildLayoutPreviewResult["coverage"]
type GridRow = GuildLayoutPreviewResult["grid"]["rows"][number]

interface ChannelEvidence {
  row: Omit<SidebarRow, "group" | "orderUnknown">
  overwrites: ReadonlyMap<string, DiscordPermissionOverwrite>
  reasons: readonly Reason[]
  excludedMembers: number
}

interface PrincipalEvidence {
  bits: bigint | undefined
  reason: Reason | undefined
}

interface ReviewEvidence {
  roleState: Coverage["roleState"]
  channelState: Coverage["channelState"]
  roles: Role[]
  channels: ChannelEvidence[]
  columns: Column[]
  baseline: Coverage["baseline"]
  everyone: PrincipalEvidence
  principals: ReadonlyMap<string, PrincipalEvidence>
  roleIds: ReadonlyMap<string, string>
  reasons: Reason[]
  phaseCounts: PhaseCounts | null
  orderConstraints: GuildLayoutPreviewResult["orderConstraints"]
}

function ownObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some(key => !keys.includes(key))) invalid()
  return value as Record<string, unknown>
}

function value<T>(field: PublicTemplateField<T>): T | undefined {
  return field.state === "value" ? field.value : undefined
}

function reported<T>(value: T): { state: "value"; value: T } {
  return { state: "value", value }
}

function optional<T>(value: T | undefined): PublicTemplateField<T> {
  return value === undefined ? { state: "missing" } : reported(value)
}

function secret(text: string, forbidden: readonly string[]): boolean {
  return forbidden.some(item => text.includes(item))
    || DISCORD_SENSITIVE_URLS.some(pattern => pattern.test(text))
    || DISCORD_CREDENTIAL.test(text)
}

function reviewText(field: PublicTemplateField<string>, forbidden: readonly string[]): PublicTemplateField<string> {
  return field.state === "value" && secret(field.value, forbidden) ? { state: "withheld" } : field
}

function color(field: PublicTemplateField<number>): Role["color"] {
  if (field.state !== "value") return field
  const { value: numeric } = field
  return reported({ numeric, hex: `#${numeric.toString(16).toUpperCase().padStart(6, "0")}`, default: numeric === 0 })
}

function permissionSummary(field: PublicTemplateField<string>): Role["permissions"] {
  if (field.state !== "value") return { state: field.state, unknownBits: null, elevated: [] }
  const bits = BigInt(field.value)
  return {
    state: "value",
    unknownBits: unknownDiscordPermissionBits(bits) !== 0n,
    elevated: discordPermissionNames(bits).filter(name => ELEVATED_PERMISSIONS.has(name)),
  }
}

function principal(field: PublicTemplateField<string>, missingReason: Reason): PrincipalEvidence {
  if (field.state !== "value") return { bits: undefined, reason: missingReason }
  const bits = BigInt(field.value)
  return unknownDiscordPermissionBits(bits) === 0n
    ? { bits, reason: undefined }
    : { bits: undefined, reason: "UNKNOWN_ROLE_PERMISSION_BITS" }
}

function createRoleIds(refs: readonly string[], everyoneRef?: string): Map<string, string> {
  return new Map(refs.map((ref, index) => [
    ref, ref === everyoneRef ? SYNTHETIC_GUILD_ID : String(SYNTHETIC_ROLE_ID_START + BigInt(index)),
  ]))
}

function selectColumns(refs: readonly string[], selection?: readonly string[], everyoneRef?: string): Column[] {
  const available = new Set(refs)
  const chosen = selection ?? refs
  if (chosen.some(ref => !available.has(ref))
    || (everyoneRef !== undefined && everyoneRef !== "@everyone" && !available.has(everyoneRef))) invalid()
  const columns: Column[] = everyoneRef === undefined ? [] : [{
    kind: "everyone",
    ref: everyoneRef,
    roleRef: everyoneRef === "@everyone" ? null : everyoneRef,
  }]
  for (const ref of chosen) {
    if (ref !== everyoneRef) columns.push({ kind: "role", ref, roleRef: ref })
  }
  return columns
}

type AnalysisGraph = PublicGuildTemplateAnalysis["graph"]
type AnalysisRole = Extract<AnalysisGraph["roles"], { state: "value" }>["value"][number]
type AnalysisChannel = Extract<AnalysisGraph["channels"], { state: "value" }>["value"][number]

function indexRoleSymbols(roles: readonly AnalysisRole[]): Map<string, string | null> {
  const symbols = new Map<string, string | null>()
  for (const role of roles) {
    const symbol = value(role.providerSymbol)
    if (symbol === undefined) continue
    const key = String(symbol)
    symbols.set(key, symbols.has(key) ? null : role.ref)
  }
  return symbols
}

function channelType(source: PublicTemplateField<number>): ChannelType {
  return source.state !== "value" ? "unknown" : CHANNEL_TYPE_NAMES.get(source.value) ?? "unsupported"
}

function analysisChannel(
  channel: AnalysisChannel,
  symbols: ReadonlyMap<string, string | null>,
  roleIds: ReadonlyMap<string, string>,
  forbidden: readonly string[],
): ChannelEvidence {
  const type = channelType(channel.type)
  const reasons = new Set<Reason>()
  if (type === "unsupported") reasons.add("UNSUPPORTED_CHANNEL_TYPE")
  if (type === "unknown") reasons.add("CHANNEL_TYPE_UNAVAILABLE")
  const overwrites = new Map<string, DiscordPermissionOverwrite>()
  let excludedMembers = 0

  if (channel.permissionOverwrites.state !== "value") {
    reasons.add("OVERWRITES_UNAVAILABLE")
  } else {
    const seen = new Set<string>()
    for (const row of channel.permissionOverwrites.value) {
      const overwriteType = value(row.type)
      if (overwriteType === 1) {
        excludedMembers++
        continue
      }
      if (overwriteType !== 0) {
        reasons.add("UNKNOWN_OVERWRITE_TYPE")
        continue
      }
      const target = value(row.targetSymbol)
      const ref = target === undefined ? undefined : symbols.get(String(target))
      const id = ref ? roleIds.get(ref) : undefined
      if (!id) {
        reasons.add("UNRESOLVED_OVERWRITE_ROLE")
        continue
      }
      if (seen.has(id)) {
        reasons.add("DUPLICATE_ROLE_OVERWRITE")
        continue
      }
      seen.add(id)
      const allow = value(row.allow)
      const deny = value(row.deny)
      if (allow === undefined || deny === undefined) {
        reasons.add("OVERWRITE_MASK_UNAVAILABLE")
        continue
      }
      const allowBits = BigInt(allow)
      const denyBits = BigInt(deny)
      if (unknownDiscordPermissionBits(allowBits | denyBits) !== 0n) {
        reasons.add("UNKNOWN_OVERWRITE_PERMISSION_BITS")
        continue
      }
      if ((allowBits & denyBits) !== 0n) {
        reasons.add("CONTRADICTORY_OVERWRITE_MASKS")
        continue
      }
      overwrites.set(id, { id, type: 0, allow, deny })
    }
  }
  return {
    row: {
      ref: channel.ref,
      parentRef: channel.parentRef,
      type,
      sourceType: channel.type,
      name: reviewText(channel.name, forbidden),
      topic: reviewText(channel.topic, forbidden),
      position: channel.position,
      presentation: "reported",
    },
    overwrites,
    reasons: [...reasons],
    excludedMembers,
  }
}

function analysisEvidence(
  input: z.infer<typeof analysisEnvelopeSchema>,
  forbidden: readonly string[],
): ReviewEvidence {
  const { graph } = captureRetainedPublicTemplateAnalysis(input.snapshot, { forbiddenTexts: forbidden })
  const sourceRoles = value(graph.roles) ?? []
  const sourceChannels = value(graph.channels) ?? []
  const roleRefs = sourceRoles.map(role => role.ref)
  const columns = selectColumns(roleRefs, input.roleRefs, input.everyoneRoleRef)
  const roleIds = createRoleIds(roleRefs, input.everyoneRoleRef)
  const everyoneRole = sourceRoles.find(role => role.ref === input.everyoneRoleRef)
  const everyone: PrincipalEvidence = everyoneRole
    ? principal(everyoneRole.permissions, "EVERYONE_PERMISSIONS_UNAVAILABLE")
    : { bits: undefined, reason: "EVERYONE_IDENTITY_UNSPECIFIED" }
  const symbols = indexRoleSymbols(sourceRoles)
  const reasons: Reason[] = []
  if (graph.roles.state !== "value") reasons.push("ROLE_INVENTORY_UNAVAILABLE")
  if (graph.channels.state !== "value") reasons.push("CHANNEL_INVENTORY_UNAVAILABLE")

  return {
    roleState: graph.roles.state,
    channelState: graph.channels.state,
    roles: sourceRoles.map(role => ({
      ref: role.ref,
      name: reviewText(role.name, forbidden),
      color: color(role.color),
      hoist: role.hoist,
      permissions: permissionSummary(role.permissions),
      presentation: "reported",
    })),
    channels: sourceChannels.map(row => analysisChannel(row, symbols, roleIds, forbidden)),
    columns,
    baseline: everyone.bits === undefined ? "unavailable" : "reported-everyone",
    everyone,
    principals: new Map(sourceRoles.map(role => [role.ref, principal(role.permissions, "ROLE_PERMISSIONS_UNAVAILABLE")])),
    roleIds,
    reasons,
    phaseCounts: null,
    orderConstraints: { roles: [], channels: [] },
  }
}

const PHASE_REASONS = {
  roleConfigurations: "LATER_ROLE_CONFIGURATION",
  roleOrder: "LATER_ROLE_ORDER",
  channelMetadata: "LATER_CHANNEL_METADATA",
  channelOrders: "LATER_CHANNEL_ORDER",
  channelPermissionOverwrites: "LATER_CHANNEL_PERMISSION_OVERWRITES",
  profile: "PROFILE_OUT_OF_MODEL",
  settings: "SETTINGS_OUT_OF_MODEL",
  community: "COMMUNITY_OUT_OF_MODEL",
  welcomeScreen: "WELCOME_SCREEN_OUT_OF_MODEL",
  onboarding: "ONBOARDING_OUT_OF_MODEL",
  autoModerationRules: "AUTOMOD_OUT_OF_MODEL",
  publications: "PUBLICATION_OUT_OF_MODEL",
} as const satisfies Record<keyof PhaseCounts, Reason>

function blueprintPhases(request: NormalizedGuildBlueprintRequest): PhaseCounts {
  return {
    roleConfigurations: request.roleConfigurations?.length ?? 0,
    roleOrder: request.roleOrder?.length ?? 0,
    channelMetadata: request.channelMetadata?.length ?? 0,
    channelOrders: request.channelOrders?.length ?? 0,
    channelPermissionOverwrites: request.channelPermissionOverwrites?.length ?? 0,
    profile: request.profile === undefined ? 0 : 1,
    settings: request.settings === undefined ? 0 : 1,
    community: request.community === undefined ? 0 : 1,
    welcomeScreen: request.welcomeScreen === undefined ? 0 : 1,
    onboarding: request.onboarding === undefined ? 0 : 1,
    autoModerationRules: request.autoModerationRules?.length ?? 0,
    publications: request.publications?.length ?? 0,
  }
}

function symbolicOrder(reference: { kind: "exact" } | { kind: "scaffold"; key: string }): OrderRef {
  return reference.kind === "scaffold"
    ? { kind: "scaffold", ref: reference.key }
    : { kind: "unresolved-exact" }
}

function blueprintEvidence(
  input: z.infer<typeof blueprintEnvelopeSchema>,
  forbidden: readonly string[],
): ReviewEvidence {
  const captured = input.request as GuildBlueprintRequest
  const request = normalizeGuildBlueprintRequest(captured)
  const privateTexts = [...forbidden, request.auditReason, captured.operationKey]
  const phaseCounts = blueprintPhases(request)
  const { roles, channels } = request.scaffold
  const roleRefs = roles.map(role => role.key)
  const columns = selectColumns(roleRefs, input.roleKeys, "@everyone")
  if ([...roleRefs, ...channels.map(channel => channel.key)].some(ref => secret(ref, privateTexts))) invalid()
  const roleIds = createRoleIds(roleRefs)
  const baseBits = input.everyonePermissions === undefined ? undefined : discordPermissionBitfield(input.everyonePermissions)
  const altersEveryone = request.roleConfigurations?.some(role => role.roleId === request.guildId) ?? false
  const roleAdoptionUnknown = phaseCounts.roleConfigurations > 0
  const channelMetadataUnknown = phaseCounts.channelMetadata > 0
  const channelReparentingUnknown = request.channelOrders?.some(order => order.acknowledgeReparenting === true) ?? false
  const overwriteAdoptionUnknown = phaseCounts.channelPermissionOverwrites > 0
  const channelReasons: Reason[] = []
  if (channelMetadataUnknown) channelReasons.push("LATER_CHANNEL_METADATA")
  if (overwriteAdoptionUnknown) channelReasons.push("LATER_CHANNEL_PERMISSION_OVERWRITES")

  return {
    roleState: "value",
    channelState: "value",
    roles: roles.map(role => ({
      ref: role.key,
      name: reviewText(reported(role.name), privateTexts),
      color: color(optional(role.primaryColor)),
      hoist: optional(role.hoist),
      permissions: permissionSummary(reported(discordPermissionBitfield(role.permissions ?? []).toString())),
      presentation: roleAdoptionUnknown ? "unknown" : "authored",
    })),
    channels: channels.map(channel => ({
      row: {
        ref: channel.key,
        parentRef: channel.parentKey === undefined ? { state: "null" } : reported(channel.parentKey),
        type: channel.kind,
        sourceType: reported(DISCORD_CHANNEL_TYPES[channel.kind]),
        name: reviewText(reported(channel.name), privateTexts),
        topic: reviewText(optional(channel.topic), privateTexts),
        position: { state: "missing" },
        presentation: channelMetadataUnknown || channelReparentingUnknown ? "unknown" : "authored",
      },
      overwrites: new Map(),
      reasons: channelReasons,
      excludedMembers: 0,
    })),
    columns,
    baseline: baseBits === undefined ? "unavailable" : "hypothetical-new-resources",
    everyone: {
      bits: baseBits,
      reason: altersEveryone ? "LATER_ROLE_CONFIGURATION" : baseBits === undefined ? "EVERYONE_PERMISSIONS_UNSPECIFIED" : undefined,
    },
    principals: new Map(roles.map(role => [role.key, {
      bits: discordPermissionBitfield(role.permissions ?? []),
      reason: roleAdoptionUnknown ? "LATER_ROLE_CONFIGURATION" : undefined,
    }])),
    roleIds,
    reasons: (Object.keys(phaseCounts) as (keyof PhaseCounts)[])
      .filter(name => phaseCounts[name] > 0)
      .map(name => PHASE_REASONS[name]),
    phaseCounts,
    orderConstraints: {
      roles: request.roleOrder?.map(symbolicOrder) ?? [],
      channels: request.channelOrders?.map(order => ({
        chain: order.channels.map(symbolicOrder),
        reparentingAcknowledged: order.acknowledgeReparenting === true,
      })) ?? [],
    },
  }
}

function orderedSiblings(
  rows: readonly ChannelEvidence[],
  group: SidebarRow["group"],
  sourceKind: GuildLayoutPreviewResult["sourceKind"],
): SidebarRow[] {
  const positions = new Set<number>()
  let orderUnknown = sourceKind === "blueprint" || group === "unresolved"
  for (const { row } of rows) {
    const position = value(row.position)
    if (position === undefined || positions.has(position)) orderUnknown = true
    else positions.add(position)
  }
  const ordered = rows.map(({ row }) => ({ ...row, group, orderUnknown }))
  if (!orderUnknown) ordered.sort((first, second) => value(first.position)! - value(second.position)!)
  return ordered
}

function buildSidebar(channels: readonly ChannelEvidence[], sourceKind: GuildLayoutPreviewResult["sourceKind"]): SidebarRow[] {
  const byRef = new Map(channels.map(channel => [channel.row.ref, channel.row]))
  const roots: ChannelEvidence[] = []
  const children = new Map<string, ChannelEvidence[]>()
  const unresolved: ChannelEvidence[] = []
  for (const channel of channels) {
    const { parentRef, type } = channel.row
    if (parentRef.state === "null") {
      roots.push(channel)
      continue
    }
    const parent = parentRef.state === "value" ? byRef.get(parentRef.value) : undefined
    if (parent?.type === "category" && parent.parentRef.state === "null"
      && type !== "category" && type !== "unsupported" && type !== "unknown") {
      const group = children.get(parent.ref) ?? []
      group.push(channel)
      children.set(parent.ref, group)
    } else {
      unresolved.push(channel)
    }
  }
  return [
    ...orderedSiblings(roots, "root", sourceKind).flatMap(root => [
      root, ...orderedSiblings(children.get(root.ref) ?? [], "category-child", sourceKind),
    ]),
    ...orderedSiblings(unresolved, "unresolved", sourceKind),
  ]
}

function evaluatorRole(id: string, bits: bigint): PermissionRoleEvidence {
  return { id, name: "", permissions: bits.toString(), position: 0, managed: false }
}

function gridCell(
  evidence: ReviewEvidence,
  entry: ChannelEvidence,
  column: Column,
): GridCell {
  const writeKind = WRITE_KINDS[entry.row.type]
  const extra = column.kind === "role" ? evidence.principals.get(column.ref) : undefined
  const reasons = [...entry.reasons]
  if (evidence.everyone.reason) reasons.push(evidence.everyone.reason)
  if (extra?.reason) reasons.push(extra.reason)
  if (reasons.length > 0) return {
    columnRef: column.ref,
    state: "unknown",
    view: "unknown",
    write: writeKind === "not-applicable" ? "not-applicable" : "unknown",
    writeKind,
    reasonCodes: [...new Set(reasons)],
  }
  if (writeKind === "unknown") return invalid()
  const extraId = extra ? evidence.roleIds.get(column.ref) : SYNTHETIC_BASELINE_ID
  if (!extraId || evidence.everyone.bits === undefined || (extra && extra.bits === undefined)) return invalid()
  const roleEvidence = [
    evaluatorRole(SYNTHETIC_GUILD_ID, evidence.everyone.bits),
    evaluatorRole(extraId, extra?.bits ?? 0n),
  ]
  const overwrites: DiscordPermissionOverwrite[] = []
  const everyoneOverwrite = entry.overwrites.get(SYNTHETIC_GUILD_ID)
  if (everyoneOverwrite) overwrites.push(everyoneOverwrite)
  const roleOverwrite = entry.overwrites.get(extraId)
  if (roleOverwrite) overwrites.push(roleOverwrite)
  const numericType = value(entry.row.sourceType)
  if (numericType === undefined) return invalid()
  const channel: DiscordChannel = {
    id: SYNTHETIC_CHANNEL_ID, guild_id: SYNTHETIC_GUILD_ID, type: numericType, permission_overwrites: overwrites,
  }
  const allowed = (permission: DiscordPermissionName): boolean => {
    const result = evaluatePrincipalPermissions({
      channel,
      permissionChannel: channel,
      guildId: SYNTHETIC_GUILD_ID,
      guildOwnerId: SYNTHETIC_OWNER_ID,
      now: EVALUATION_EPOCH,
      roles: roleEvidence,
      subject: { kind: "role", id: extraId },
      requestedPermissions: [permission],
    })
    if (result.confidence !== "complete" || result.allowed === null) return invalid()
    return result.allowed
  }
  const visible = allowed("VIEW_CHANNEL")
  const writable = visible && writeKind !== "not-applicable" && allowed(WRITE_PERMISSIONS[writeKind])
  return {
    columnRef: column.ref,
    state: visible ? (writable ? "visible-writable" : "visible-read-only") : "hidden",
    view: visible ? "allowed" : "denied",
    write: writeKind === "not-applicable" ? "not-applicable" : writable ? "allowed" : "denied",
    writeKind,
    reasonCodes: [],
  }
}

function summarize(
  evidence: ReviewEvidence,
  sidebar: readonly SidebarRow[],
  gridRows: readonly GridRow[],
): Coverage {
  const reasons = new Set(evidence.reasons)
  if (evidence.everyone.reason) reasons.add(evidence.everyone.reason)
  let excludedMemberOverwriteCount = 0
  for (const channel of evidence.channels) {
    excludedMemberOverwriteCount += channel.excludedMembers
    for (const reason of channel.reasons) reasons.add(reason)
  }
  if (excludedMemberOverwriteCount > 0) reasons.add("MEMBER_OVERWRITES_EXCLUDED")
  const unresolvedChannelCount = sidebar.filter(row => row.group === "unresolved").length
  if (unresolvedChannelCount > 0) reasons.add("CHANNEL_PARENT_UNRESOLVED")
  if (sidebar.some(row => row.orderUnknown)) reasons.add("CHANNEL_ORDER_UNKNOWN")
  let unknownCellCount = 0
  for (const row of gridRows) {
    for (const cell of row.cells) {
      if (cell.state === "unknown") unknownCellCount++
      for (const reason of cell.reasonCodes) reasons.add(reason)
    }
  }
  const roleColumnCount = evidence.columns.filter(column => column.kind === "role").length
  const analysisEveryoneColumn = evidence.columns.some(column => column.kind === "everyone" && column.roleRef !== null)
  return {
    roleState: evidence.roleState,
    channelState: evidence.channelState,
    baseline: evidence.baseline,
    roleCount: evidence.roles.length,
    channelCount: sidebar.length,
    roleColumnCount,
    excludedRoleColumnCount: evidence.roles.length - roleColumnCount - Number(analysisEveryoneColumn),
    cellCount: gridRows.length * evidence.columns.length,
    unknownCellCount,
    excludedMemberOverwriteCount,
    unresolvedChannelCount,
    reasonCodes: [...reasons].sort(),
    phaseCounts: evidence.phaseCounts,
  }
}

function inlineText(text: string, table = false): string {
  const visible = text.replace(MARKDOWN_CONTROLS, character =>
    `\\u${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`
  )
  if (visible.length === 0) return "(empty)"
  let longest = 0
  for (const run of visible.matchAll(/`+/gu)) longest = Math.max(longest, run[0].length)
  const fence = "`".repeat(longest + 1)
  const escaped = table ? visible.replaceAll("\\", "\\\\").replaceAll("|", "\\|") : visible
  return `${fence} ${escaped} ${fence}`
}

function fieldText(field: PublicTemplateField<string>, table = false): string {
  return field.state === "value" ? inlineText(field.value, table) : `(${field.state})`
}

const CELL_LABELS = {
  "visible-writable": "Visible / allowed",
  "visible-read-only": "Visible / denied",
  hidden: "Hidden",
  unknown: "Unknown",
} as const satisfies Record<GridCell["state"], string>

const WRITE_LABELS = {
  "not-applicable": "view only",
  "send-messages": "send messages",
  "create-post": "create posts",
  connect: "connect",
  unknown: "unknown",
} as const satisfies Record<GridCell["writeKind"], string>

const CHANNEL_LABELS = {
  category: "Category",
  text: "Text",
  announcement: "Announcement",
  forum: "Forum",
  media: "Media",
  voice: "Voice",
  stage: "Stage",
  unsupported: "Unsupported type",
  unknown: "Unknown type",
} as const satisfies Record<ChannelType, string>

function renderMarkdown(result: Omit<GuildLayoutPreviewResult, "markdown">): string {
  const { sidebar, roles, grid, coverage, orderConstraints } = result
  const lines = ["# Guild layout preview", "", ...result.warnings.map(warning => `- ${warning}`), "", "## Channel sidebar", ""]
  const channelListItem = (row: SidebarRow): string =>
    `${row.group === "category-child" ? "  " : ""}- ${fieldText(row.name)} (${inlineText(row.ref)}, ${CHANNEL_LABELS[row.type]}${row.orderUnknown ? ", order unknown" : ""}${row.presentation === "unknown" ? ", final presentation unknown" : ""})`
  const rooted = sidebar.filter(row => row.group !== "unresolved")
  lines.push(...rooted.map(channelListItem))
  const unresolved = sidebar.filter(row => row.group === "unresolved")
  if (unresolved.length > 0) {
    lines.push("", "### Unresolved channels", "", ...unresolved.map(channelListItem))
  }
  if (sidebar.length === 0) lines.push(`Channel inventory is ${coverage.channelState === "value" ? "empty" : coverage.channelState}.`)
  const topics = sidebar.filter(row => row.topic.state !== "missing")
  if (topics.length > 0) {
    lines.push("", "## Topics", "", ...topics.map(row => `- ${inlineText(row.ref)} ${fieldText(row.topic)}`))
  }

  lines.push("", "## Roles", "")
  if (roles.length === 0) lines.push(`Role inventory is ${coverage.roleState === "value" ? "empty" : coverage.roleState}.`)
  else {
    lines.push("| Role | Ref | Colour | Hoist | Elevated permissions | Presentation |", "| --- | --- | --- | --- | --- | --- |")
    for (const role of roles) {
      const colour = role.color.state === "value"
        ? `${role.color.value.hex}${role.color.value.default ? " (default)" : ""}`
        : role.color.state
      const hoist = role.hoist.state === "value" ? (role.hoist.value ? "Yes" : "No") : role.hoist.state
      const { permissions } = role
      const elevated = permissions.state !== "value" ? permissions.state : [
        permissions.elevated.join(", ") || "None reported",
        ...(permissions.unknownBits ? ["unknown bits present"] : []),
      ].join(" / ")
      lines.push(`| ${fieldText(role.name, true)} | ${inlineText(role.ref, true)} | ${colour} | ${hoist} | ${elevated} | ${role.presentation} |`)
    }
  }

  lines.push("", "## Access grid", "")
  if (grid.columns.length === 0) lines.push("No role columns selected or available.")
  if (grid.rows.length === 0) lines.push("No channel rows reported or requested.")
  if (grid.columns.length > 0 && grid.rows.length > 0) {
    const labels = grid.columns.map(column => column.kind === "everyone"
      ? `Everyone baseline (${inlineText(column.ref, true)})`
      : inlineText(column.ref, true))
    lines.push(`| Channel | Write kind | ${labels.join(" | ")} |`, `| --- | --- | ${labels.map(() => "---").join(" | ")} |`)
    for (const [index, row] of grid.rows.entries()) {
      const writeKind = WRITE_KINDS[sidebar[index]!.type]
      const labels = row.cells.map(cell => cell.state === "visible-read-only" && cell.write === "not-applicable"
        ? "Visible / view only"
        : CELL_LABELS[cell.state])
      lines.push(`| ${inlineText(row.channelRef, true)} | ${WRITE_LABELS[writeKind]} | ${labels.join(" | ")} |`)
    }
    lines.push("", "Visible / allowed and Visible / denied refer to the listed write kind. Hidden indicates denied view. Unknown indicates incomplete or out-of-model evidence.")
  }

  if (orderConstraints.roles.length || orderConstraints.channels.length) {
    const chainText = (chain: readonly OrderRef[]): string =>
      chain.map(item => item.kind === "scaffold" ? inlineText(item.ref) : "(unresolved exact target)").join(" → ")
    lines.push("", "## Authored order constraints", "")
    if (orderConstraints.roles.length > 0) lines.push(`- Roles, top to bottom: ${chainText(orderConstraints.roles)}`)
    for (const order of orderConstraints.channels) {
      lines.push(`- Channels, top to bottom: ${chainText(order.chain)}${order.reparentingAcknowledged ? " (reparenting acknowledged)" : ""}`)
    }
  }

  lines.push("", "## Coverage", "", `- Baseline: ${coverage.baseline}`, `- Role columns excluded: ${coverage.excludedRoleColumnCount}`, `- Unknown permission cells: ${coverage.unknownCellCount}`, `- Member overwrites excluded: ${coverage.excludedMemberOverwriteCount}`)
  if (coverage.reasonCodes.length) lines.push(`- Evidence limits: ${coverage.reasonCodes.join(", ")}`)
  return lines.join("\n")
}

export function previewGuildLayout(
  input: GuildLayoutPreviewInput,
  options?: { forbiddenTexts?: readonly string[] },
): GuildLayoutPreviewResult {
  try {
    const forbidden = options === undefined ? [] : optionsSchema.parse(ownObject(captureGuildLayoutValue(options), ["forbiddenTexts"])).forbiddenTexts ?? []
    const captured = ownObject(captureGuildLayoutValue(input), [
      "kind", "snapshot", "everyoneRoleRef", "roleRefs", "request", "everyonePermissions", "roleKeys",
    ])
    const sourceKind = captured.kind
    let evidence: ReviewEvidence
    if (sourceKind === "analysis") evidence = analysisEvidence(analysisEnvelopeSchema.parse(captured), forbidden)
    else if (sourceKind === "blueprint") evidence = blueprintEvidence(blueprintEnvelopeSchema.parse(captured), forbidden)
    else return invalid()
    if (evidence.channels.length * evidence.columns.length > MAX_CELLS) return invalid()
    const sidebar = buildSidebar(evidence.channels, sourceKind)
    const byRef = new Map(evidence.channels.map(entry => [entry.row.ref, entry]))
    const rows = sidebar.map(row => ({
      channelRef: row.ref,
      cells: evidence.columns.map(column => gridCell(evidence, byRef.get(row.ref)!, column)),
    }))
    const partial: Omit<GuildLayoutPreviewResult, "markdown"> = {
      schemaVersion: 1,
      kind: "guild-layout-preview",
      sourceKind,
      liveAuthority: false,
      persistence: false,
      authority: { ...authority },
      sidebar,
      roles: evidence.roles,
      grid: { columns: evidence.columns, rows },
      coverage: summarize(evidence, sidebar, rows),
      orderConstraints: evidence.orderConstraints,
      warnings: [...warnings],
    }
    const result = { ...partial, markdown: renderMarkdown(partial) }
    if (Buffer.byteLength(JSON.stringify(result), "utf8") > MAX_RESULT_BYTES) return invalid()
    return guildLayoutPreviewResultSchema.parse(result)
  } catch {
    return invalid()
  }
}
