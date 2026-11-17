import assert from "node:assert/strict"
import test from "node:test"

import {
  ApplicationCommandDefinitionReadService,
  ApplicationCommandDefinitionReadEvidenceError,
  normalizeApplicationCommandDefinitionReadRequest,
  type ApplicationCommandDefinitionReadRequest,
} from "../src/application-command-definition-read-service.js"
import { DiscordApiError, PolicyError } from "../src/errors.js"
import type { DiscordApplicationCommand, DiscordGuild } from "../src/types.js"

const APP = "100"
const BOT = "101"
const GUILD = "200"
const COMMAND = "300"
const REQUEST: ApplicationCommandDefinitionReadRequest = { guildId: GUILD, scope: "global", commandId: COMMAND }
const PRIVATE = "private-provider-payload"

function raw(overrides: Record<string, unknown> = {}): DiscordApplicationCommand {
  return {
    id: COMMAND, application_id: APP, version: "301", type: 1,
    name: "inspect", description: "Inspect the selected resource", default_member_permissions: "32",
    ...overrides,
  } as DiscordApplicationCommand
}

function fixture(value: unknown = raw(), guild: unknown = { id: GUILD }, denied = false) {
  const calls: Array<{ kind: string; applicationId?: string; guildId?: string; commandId?: string }> = []
  const service = new ApplicationCommandDefinitionReadService({
    client: {
      async getGuild(guildId) { calls.push({ kind: "guild", guildId }); return guild as DiscordGuild },
      async getGlobalApplicationCommand(applicationId, commandId) {
        calls.push({ kind: "global", applicationId, commandId }); return value as DiscordApplicationCommand
      },
      async getGuildApplicationCommand(applicationId, guildId, commandId) {
        calls.push({ kind: "guild-command", applicationId, guildId, commandId }); return value as DiscordApplicationCommand
      },
    },
    policy: { assertGuildAllowed(guildId) { if (denied || guildId !== GUILD) throw new PolicyError("Denied") } },
  })
  return { service, calls }
}

test("exact definition read returns selected text and explicit optional presence without defaults", async () => {
  const { service, calls } = fixture(raw({
    name_localizations: { de: "pruefen" }, description_localizations: null,
    nsfw: false, options: [{ type: 3, name: "kind", description: "Select kind", required: false,
      choices: [{ name: "Private choice", value: "private-choice", name_localizations: { de: "Auswahl" } }],
    }],
  }))
  const result = await service.get(APP, BOT, REQUEST)
  assert.deepEqual(calls, [
    { kind: "guild", guildId: GUILD }, { kind: "global", applicationId: APP, commandId: COMMAND },
  ])
  assert.equal(result.guildId, GUILD)
  assert.equal(result.scope, "global")
  assert.deepEqual(result.application, { id: APP, botId: BOT })
  assert.equal(result.command.description, "Inspect the selected resource")
  assert.deepEqual(result.command.contexts, { state: "omitted" })
  assert.deepEqual(result.command.nsfw, { state: "reported", value: false })
  assert.deepEqual(result.command.descriptionLocalizations, { state: "null" })
  assert.deepEqual(result.command.nameLocalizations, { state: "reported", value: [{ locale: "de", value: "pruefen" }] })
  assert.equal(result.command.options.state, "reported")
  if (result.command.options.state !== "reported") throw new Error("Expected observed options")
  const option = result.command.options.value[0]
  assert.deepEqual(option?.required, { state: "reported", value: false })
  assert.deepEqual(option?.autocomplete, { state: "omitted" })
  assert.equal(option?.choices.state, "reported")
  if (option?.choices.state === "reported") assert.equal(option.choices.value[0]?.value, "private-choice")
  assert.equal(result.status, "ok")
  assert.equal(result.privacy.persistence, "none")
})

test("exact guild definitions bind their own guild and keep observed null permission evidence", async () => {
  const { service, calls } = fixture(raw({ guild_id: GUILD, type: 2, name: "Inspect User", description: "", default_member_permissions: null }))
  const result = await service.get(APP, BOT, { ...REQUEST, scope: "guild" })
  assert.equal(calls[1]?.kind, "guild-command")
  assert.deepEqual(result.command.guildId, { state: "reported", value: GUILD })
  assert.deepEqual(result.command.defaultMemberPermissions, { state: "null" })
  assert.deepEqual(result.command.options, { state: "omitted" })
  assert.equal(result.command.type.name, "user")
})

test("definition reads return count-only future evidence and preserve safe known fields", async () => {
  const { service } = fixture(raw({
    [PRIVATE]: { secret: PRIVATE }, name_localizations: { de: "pruefen", "future-locale": PRIVATE },
    contexts: [0, 99], options: [{ type: 99, name: "future", description: "Future option", [PRIVATE]: PRIVATE }],
  }))
  const result = await service.get(APP, BOT, REQUEST)
  assert.equal(result.status, "partial")
  assert.equal(result.evidence.unknownFieldCount, 2)
  assert.equal(result.evidence.unknownLocaleCount, 1)
  assert.equal(result.evidence.unknownOptionTypeCount, 1)
  assert.equal(result.evidence.completeSupportedProjection, false)
  assert.equal(JSON.stringify(result).includes(PRIVATE), false)
  assert.deepEqual(result.command.contexts, { state: "reported", value: { values: ["guild"], unknownValues: 1 } })
})

test("definition requests reject malformed authority before any remote call", async (context) => {
  const bad: unknown[] = [null, [], { ...REQUEST, scope: "other" }, { ...REQUEST, applicationId: APP },
    ...["0", "01", "-1", "18446744073709551616", null].map((commandId) => ({ ...REQUEST, commandId })),
    { ...REQUEST, guildId: "00" }, Object.create(REQUEST),
  ]
  for (const request of bad) await context.test(String(request), async () => {
    const { service, calls } = fixture()
    await assert.rejects(() => service.get(APP, BOT, request as ApplicationCommandDefinitionReadRequest), RangeError)
    assert.equal(calls.length, 0)
  })
  const { service, calls } = fixture(undefined, undefined, true)
  await assert.rejects(() => service.get(APP, BOT, REQUEST), PolicyError)
  assert.equal(calls.length, 0)
  assert.equal(Object.isFrozen(normalizeApplicationCommandDefinitionReadRequest(REQUEST)), true)
})

test("definition reads refuse anchor drift before fetching command data", async (context) => {
  for (const guild of [{ id: "201" }, {}, Object.create({ id: GUILD }), { id: "0200" }]) {
    await context.test(JSON.stringify(guild), async () => {
      const { service, calls } = fixture(raw(), guild)
      await assert.rejects(() => service.get(APP, BOT, REQUEST), ApplicationCommandDefinitionReadEvidenceError)
      assert.equal(calls.length, 1)
    })
  }
})

test("definition evidence rejects identity drift malformed nodes sparse arrays and unsafe values", async (context) => {
  const sparse = new Array(1)
  const cycle = { type: 1, name: "loop", description: "Loop", options: [] as unknown[] }
  cycle.options.push(cycle)
  const bad = [
    raw({ id: "301" }), raw({ id: "0300" }), raw({ application_id: "999" }), raw({ version: "0301" }),
    raw({ guild_id: GUILD }), raw({ description: undefined }), raw({ options: null }), raw({ options: sparse }),
    raw({ options: [cycle] }), raw({ options: [{ type: 3, name: "query", description: "Query", min_value: Infinity }] }),
    raw({ options: [{ type: 3, name: "query", description: "Query", required: null }] }),
    raw({ name: "\ud800" }), raw({ name_localizations: { de: 42 } }),
    raw({ options: [{ type: 3, name: "query", description: "Query", choices: [{ name: "bad", value: NaN }] }] }),
  ]
  const inherited = Object.create({ id: COMMAND })
  Object.assign(inherited, raw()); Reflect.deleteProperty(inherited, "id"); bad.push(inherited)
  for (const [index, value] of bad.entries()) await context.test(String(index), async () => {
    const { service, calls } = fixture(value)
    await assert.rejects(() => service.get(APP, BOT, REQUEST), (error: unknown) => (
      error instanceof ApplicationCommandDefinitionReadEvidenceError && !error.message.includes(PRIVATE) && error.cause === undefined
    ))
    assert.equal(calls.length, 2)
  })
})

test("definition reads snapshot request scope across the anchor await", async () => {
  const request = { ...REQUEST }
  const service = new ApplicationCommandDefinitionReadService({ policy: { assertGuildAllowed() {} }, client: {
    async getGuild() { request.commandId = "999"; request.scope = "guild"; return { id: GUILD } as DiscordGuild },
    async getGlobalApplicationCommand(applicationId, commandId) { assert.equal(applicationId, APP); assert.equal(commandId, COMMAND); return raw() },
    async getGuildApplicationCommand() { throw new Error("Wrong route") },
  } })
  const result = await service.get(APP, BOT, request)
  assert.equal(result.commandId, COMMAND)
  assert.equal(result.scope, "global")
})

test("definition transport failures never turn into not-found or leak provider text", async () => {
  const service = new ApplicationCommandDefinitionReadService({ policy: { assertGuildAllowed() {} }, client: {
    async getGuild() { return { id: GUILD } as DiscordGuild },
    async getGlobalApplicationCommand() { throw new DiscordApiError({ code: 10063, status: 404, message: PRIVATE, method: "GET", route: PRIVATE }) },
    async getGuildApplicationCommand() { throw new Error("Wrong route") },
  } })
  await assert.rejects(() => service.get(APP, BOT, REQUEST), (error: unknown) => (
    error instanceof DiscordApiError && error.status === 404 && !JSON.stringify(error).includes(PRIVATE) && !error.message.includes(PRIVATE)
  ))
})

test("command read permission evidence is a bounded bitfield rather than a snowflake ID", async () => {
  const future = (1n << 100n).toString()
  const { service } = fixture(raw({ default_member_permissions: future }))
  const result = await service.get(APP, BOT, REQUEST)
  assert.equal(result.status, "partial")
  assert.equal(result.evidence.unknownPermissionBits, future)
  assert.deepEqual(result.command.defaultMemberPermissions, { state: "reported", value: { names: [], unknownBits: future } })
})

test("command read anchor identity must be an own data property", async () => {
  const anchor = Object.defineProperty({}, "id", { get() { return GUILD }, enumerable: true })
  const { service, calls } = fixture(raw(), anchor)
  await assert.rejects(() => service.get(APP, BOT, REQUEST), ApplicationCommandDefinitionReadEvidenceError)
  assert.equal(calls.length, 1)
})

test("command read preserves every known option kind and all known command kinds", async () => {
  const options = [
    { type: 3, name: "string", description: "String", min_length: 0, max_length: 10, choices: [{ name: "Empty", value: "" }] },
    { type: 4, name: "integer", description: "Integer", min_value: -5, max_value: 5, choices: [{ name: "One", value: 1 }] },
    { type: 5, name: "boolean", description: "Boolean" },
    { type: 6, name: "user", description: "User" },
    { type: 7, name: "channel", description: "Channel", channel_types: [0, 2] },
    { type: 8, name: "role", description: "Role" },
    { type: 9, name: "mentionable", description: "Mentionable" },
    { type: 10, name: "number", description: "Number", min_value: -1.5, max_value: 2.5, autocomplete: true },
    { type: 11, name: "attachment", description: "Attachment", file_types: ["image", ".png"] },
  ]
  const { service } = fixture(raw({ options: [{ type: 2, name: "group", description: "Group", options: [{ type: 1, name: "subcommand", description: "Subcommand", options }] }] }))
  const result = await service.get(APP, BOT, REQUEST)
  assert.equal(result.status, "ok")
  const top = result.command.options
  assert.equal(top.state, "reported")
  if (top.state !== "reported") return
  const group = top.value[0]
  assert.equal(group?.type.name, "subcommand-group")
  if (group?.options.state !== "reported") throw new Error("Missing subcommand")
  const subcommand = group.options.value[0]
  assert.equal(subcommand?.type.name, "subcommand")
  if (subcommand?.options.state !== "reported") throw new Error("Missing scalar options")
  assert.deepEqual(subcommand.options.value.map(({ type }) => type.name), ["string", "integer", "boolean", "user", "channel", "role", "mentionable", "number", "attachment"])
  assert.deepEqual(subcommand.options.value.at(-1)?.fileTypes, { state: "reported", value: ["image", ".png"] })

  for (const type of [2, 3, 4]) {
    const { service } = fixture(raw({ type, description: type === 4 ? "Launch" : "", ...(type === 4 ? { handler: 2 } : {}) }))
    const response = await service.get(APP, BOT, REQUEST)
    assert.equal(response.command.type.code, type)
  }
})

test("command read rejects bounded collection overflow and never reflects rejected text", async (context) => {
  const option = { type: 3, name: "value", description: "Value" }
  const cases = [
    raw({ description: "x".repeat(101) }),
    raw({ options: Array.from({ length: 26 }, () => option) }),
    raw({ options: [{ ...option, choices: Array.from({ length: 26 }, () => ({ name: "Choice", value: "value" })) }] }),
    raw({ name_localizations: Object.fromEntries(Array.from({ length: 65 }, (_, index) => [`locale-${index}`, PRIVATE])) }),
    raw({ options: [{ type: 2, name: "group", description: "Group", options: [{ type: 1, name: "sub", description: "Sub", options: [{ type: 1, name: "nested", description: "Nested" }] }] }] }),
  ]
  for (const [index, value] of cases.entries()) await context.test(String(index), async () => {
    const { service } = fixture(value)
    await assert.rejects(() => service.get(APP, BOT, REQUEST), (error: unknown) => error instanceof ApplicationCommandDefinitionReadEvidenceError && !error.message.includes(PRIVATE))
  })
})

test("command read cancellation cannot leak a caller-authored abort reason or fetch a command", async () => {
  const controller = new AbortController()
  let commandCalls = 0
  const service = new ApplicationCommandDefinitionReadService({ policy: { assertGuildAllowed() {} }, client: {
    async getGuild(_guildId, options) { assert.equal(options?.signal, controller.signal); controller.abort(PRIVATE); return { id: GUILD } as DiscordGuild },
    async getGlobalApplicationCommand() { commandCalls += 1; return raw() },
    async getGuildApplicationCommand() { commandCalls += 1; return raw() },
  } })
  await assert.rejects(() => service.get(APP, BOT, REQUEST, { signal: controller.signal }), (error: unknown) => error instanceof DOMException && error.name === "AbortError" && !error.message.includes(PRIVATE))
  assert.equal(commandCalls, 0)
})

test("command read future command option and handler discriminants expose counts without raw codes", async () => {
  const unknownCommand = await fixture(raw({ type: 99, description: "Future command" })).service.get(APP, BOT, REQUEST)
  assert.deepEqual(unknownCommand.command.type, { state: "unknown", code: null, name: "unknown" })
  assert.equal(unknownCommand.evidence.unknownCommandTypeCount, 1)
  const unknownOption = await fixture(raw({ options: [{ type: 99, name: "future", description: "Future option" }] })).service.get(APP, BOT, REQUEST)
  if (unknownOption.command.options.state !== "reported") throw new Error("Missing observed option")
  assert.deepEqual(unknownOption.command.options.value[0]?.type, { state: "unknown", code: null, name: "unknown" })
  assert.equal(unknownOption.evidence.unknownOptionTypeCount, 1)
  const unknownHandler = await fixture(raw({ type: 4, handler: 99 })).service.get(APP, BOT, REQUEST)
  assert.deepEqual(unknownHandler.command.handler, { state: "reported", value: { state: "unknown", code: null, name: "unknown" } })
  assert.equal(unknownHandler.evidence.unknownEnumValueCount, 1)
})

test("command read rejects known fields and choice values from incompatible option variants", async (context) => {
  const cases = [
    { type: 4, choices: [{ name: "Wrong type", value: "1" }] },
    { type: 4, choices: [{ name: "Fraction", value: 1.5 }] },
    { type: 4, choices: [{ name: "Outside Int53", value: 9_007_199_254_740_992 }] },
    { type: 4, min_value: 1.5 }, { type: 4, max_value: -1.5 },
    { type: 10, choices: [{ name: "Wrong type", value: "1.5" }] },
    { type: 3, choices: [{ name: "Wrong type", value: 1 }] },
    { type: 5, choices: [{ name: "Wrong variant", value: "value" }] },
    { type: 3, min_value: 1 }, { type: 3, max_value: 1 },
    { type: 4, min_length: 1 }, { type: 10, max_length: 2 },
    { type: 7, file_types: ["image"] }, { type: 11, channel_types: [0] },
    { type: 8, autocomplete: false }, { type: 2, autocomplete: false },
    { type: 3, options: [] },
  ]
  for (const [index, fields] of cases.entries()) await context.test(String(index), async () => {
    const { service } = fixture(raw({ options: [{ name: "value", description: "Value", ...fields }] }))
    await assert.rejects(() => service.get(APP, BOT, REQUEST), ApplicationCommandDefinitionReadEvidenceError)
  })
})

test("command read response-only required flags on subcommands remain explicit observations", async () => {
  const { service } = fixture(raw({ options: [{ type: 2, name: "group", description: "Group", required: false, options: [{ type: 1, name: "sub", description: "Sub", required: false }] }] }))
  const result = await service.get(APP, BOT, REQUEST)
  if (result.command.options.state !== "reported") throw new Error("Missing group")
  assert.deepEqual(result.command.options.value[0]?.required, { state: "reported", value: false })
})

test("command read description localizations retain empty user and message values only", async (context) => {
  for (const type of [2, 3]) await context.test(`empty context description ${type}`, async () => {
    const { service } = fixture(raw({ type, description: "", description_localizations: { de: "" }, description_localized: "" }))
    const result = await service.get(APP, BOT, REQUEST)
    assert.deepEqual(result.command.descriptionLocalizations, { state: "reported", value: [{ locale: "de", value: "" }] })
    assert.deepEqual(result.command.descriptionLocalized, { state: "reported", value: "" })
    assert.equal(result.status, "ok")
    const invalid = fixture(raw({ type, description: "", description_localizations: { de: "Not empty" } }))
    await assert.rejects(() => invalid.service.get(APP, BOT, REQUEST), ApplicationCommandDefinitionReadEvidenceError)
  })
  for (const type of [1, 4]) await context.test(`nonempty typed description ${type}`, async () => {
    const { service } = fixture(raw({ type, description_localized: "" }))
    await assert.rejects(() => service.get(APP, BOT, REQUEST), ApplicationCommandDefinitionReadEvidenceError)
  })
  const { service } = fixture(raw({ options: [{ type: 3, name: "value", description: "Value", description_localized: "" }] }))
  await assert.rejects(() => service.get(APP, BOT, REQUEST), ApplicationCommandDefinitionReadEvidenceError)
})

test("command read aggregate character and node budgets reject individually bounded trees", async () => {
  for (const budget of ["characters", "nodes"]) {
    const long = budget === "characters"
    const localizations = Object.fromEntries((long ? ["de", "fr"] : ["de", "fr", "ja"]).map((locale) => [locale, long ? "x".repeat(100) : "x"]))
    const options = Array.from({ length: 25 }, (_, index) => ({
      type: 3,
      name: `option${index}`.padEnd(long ? 32 : 10, "x"),
      description: long ? "x".repeat(100) : "Option",
      ...(long ? { description_localizations: localizations } : {}),
      choices: Array.from({ length: 25 }, (_, choice) => ({
        name: `choice${choice}`.padEnd(long ? 100 : 10, "x"),
        value: long ? "x".repeat(100) : "x",
        name_localizations: localizations,
      })),
    }))
    const { service } = fixture(raw({ options }))
    await assert.rejects(() => service.get(APP, BOT, REQUEST), ApplicationCommandDefinitionReadEvidenceError)
  }
})
