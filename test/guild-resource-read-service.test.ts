import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient } from "../src/discord-client.js"
import { SCHEMA_VERSION } from "../src/constants.js"

async function backend() {
  const module = await import("../src/guild-resource-read-service.js").catch(() => null)
  assert.ok(module?.GuildResourceReadService, "contained resource-read backend must exist")
  return module
}

const APP = "100"
const BOT = "200"
const GUILD = "300"
function preview() {
  return { id: GUILD, name: "  Example guild  ", description: "  Exact description  ", icon: null, splash: "a_" + "a".repeat(32), discovery_splash: null, home_header: null,
    features: ["COMMUNITY"], approximate_member_count: 4, approximate_presence_count: 8,
    emojis: [{ id: "400", name: "hello", roles: ["999"], require_colons: true, managed: false, animated: true, available: true, user: { id: "999", username: "private-uploader", avatar: "private-avatar" } }],
    stickers: [{ id: "500", guild_id: GUILD, name: "Wave", description: null, tags: "hello", type: 2, format_type: 1, available: true, user: { id: "999", username: "private-uploader" } }],
  }
}
function catalog() {
  return { sticker_packs: [{ id: "600", sku_id: "700", name: "  Standard pack  ", description: "Exact catalog description", cover_sticker_id: "800", banner_asset_id: "900", stickers: [
    { id: "800", pack_id: "600", name: "Wave", description: null, tags: "hello", type: 1, format_type: 1, sort_value: 0 },
  ] }] }
}
async function fixture() {
  const module = await backend()
  const calls: string[] = []
  const state = { preview: preview() as unknown, catalog: catalog() as unknown, guild: { id: GUILD } as unknown,
    member: { user: { id: BOT, bot: true } } as unknown,
    application: { id: APP, name: "private-app", description: "private-description", bot: { id: BOT, bot: true, username: "private-bot" } } as unknown,
    user: { id: BOT, bot: true, username: "private-bot", avatar: "private-avatar" } as unknown,
  }
  const client = {
    getCurrentApplication: async () => { calls.push("application"); return state.application as never },
    getCurrentUser: async () => { calls.push("user"); return state.user as never },
    getGuild: async () => { calls.push("guild"); return state.guild as never },
    getGuildMember: async () => { calls.push("member"); return state.member as never },
    getGuildPreview: async () => { calls.push("preview"); return state.preview },
    listStickerPacks: async () => { calls.push("packs"); return state.catalog },
  }
  const policy = { assertGuildProfileAuditable: (_id: string) => {}, assertStickerCatalogAuditable: () => {}, assertGuildWidgetImageUrlAllowed: (_id: string) => {} }
  function service(options: Partial<import("../src/guild-resource-read-service.js").GuildResourceReadServiceOptions> = {}) {
    return new module.GuildResourceReadService({ client, policy, expectedApplicationId: APP, expectedBotId: BOT, ...options })
  }
  return { module, service, client, policy, state, calls }
}

test("preview independently proves installed identity before returning exact minimized transient metadata", async () => {
  const f = await fixture()
  const result = await f.service().getGuildPreview(GUILD)
  assert.deepEqual(f.calls, ["application", "user", "guild", "member", "preview"])
  assert.deepEqual(result.application, { id: APP, botId: BOT })
  assert.equal(result.guildId, GUILD)
  assert.equal(result.preview.name, "  Example guild  ")
  assert.deepEqual(result.preview.description, { state: "reported", value: "  Exact description  " })
  assert.equal(result.preview.approximatePresenceCount, 8)
  assert.deepEqual(result.preview.mediaPresence, { icon: { state: "null" }, splash: { state: "present" }, discoverySplash: { state: "null" }, homeHeader: { state: "null" } })
  assert.equal(result.evidence.collectionComplete, true)
  assert.equal(result.evidence.completeSupportedProjection, true)
  assert.equal(result.status, "ok")
  assert.doesNotMatch(JSON.stringify(result), /private-|username|avatar|999|a_aaaa|roles/)
})

test("sticker catalog is global and preserves every accepted row without inherited guild authority", async () => {
  const f = await fixture()
  const result = await f.service().listStickerPacks()
  assert.deepEqual(f.calls, ["application", "user", "packs"])
  assert.equal(result.packs[0]?.name, "  Standard pack  ")
  assert.deepEqual(result.packs[0]?.stickers[0]?.packId, { state: "reported", value: "600" })
  assert.deepEqual(result.packs[0]?.stickers[0]?.sortValue, { state: "reported", value: 0 })
  assert.deepEqual(result.page, { observed: 1, returned: 1, safetyLimit: 200 })
  assert.equal(result.evidence.collectionComplete, true)
  assert.equal(result.status, "ok")
  assert.doesNotMatch(JSON.stringify(result), /private-|banner_asset_id|"900"|guildId|creator|avatar|https:/)
})

test("read policy and configured canonical pins fail before provider work", async () => {
  const f = await fixture()
  f.policy.assertGuildProfileAuditable = () => { throw new Error("private-policy-marker") }
  await assert.rejects(f.service().getGuildPreview(GUILD), error => { assert.doesNotMatch(String(error), /private-/); assert.equal((error as Error).cause, undefined); return true })
  assert.deepEqual(f.calls, [])
  f.policy.assertStickerCatalogAuditable = () => { throw new Error("private-catalog-policy") }
  await assert.rejects(f.service().listStickerPacks())
  assert.deepEqual(f.calls, [])
  f.policy.assertGuildProfileAuditable = () => {}
  for (const pin of [undefined, "0", "0100", "not-id"]) {
    const service = new f.module.GuildResourceReadService({ client: f.client, policy: f.policy, expectedBotId: BOT, ...(pin === undefined ? {} : { expectedApplicationId: pin }) })
    await assert.rejects(service.getGuildPreview(GUILD))
    assert.deepEqual(f.calls, [])
  }
})

test("preview refuses foreign application bot guild or member before requesting preview", async () => {
  for (const field of ["application", "user", "guild", "member"] as const) {
    const f = await fixture()
    f.state[field] = field === "application" ? { ...(f.state.application as object), id: "999" } : field === "user" ? { id: "999", bot: true } : field === "guild" ? { id: "999" } : { user: { id: "999", bot: true } }
    await assert.rejects(f.service().getGuildPreview(GUILD))
    assert.equal(f.calls.includes("preview"), false)
  }
})

test("catalog omission null and future format preserve qualified field state without defaults", async () => {
  const f = await fixture()
  const raw = catalog()
  raw.sticker_packs[0]!.description = null as unknown as string
  raw.sticker_packs[0]!.stickers[0]!.format_type = null as unknown as number
  delete (raw.sticker_packs[0]!.stickers[0] as any).sort_value
  delete (raw.sticker_packs[0]!.stickers[0] as any).pack_id
  ;(raw.sticker_packs[0] as any).private_extra = "private-secret"
  f.state.catalog = raw
  const result = await f.service().listStickerPacks()
  assert.equal(result.status, "partial")
  assert.equal(result.evidence.collectionComplete, true)
  assert.equal(result.evidence.completeSupportedProjection, false)
  assert.equal(result.evidence.unknownFieldCount, 1)
  assert.deepEqual(result.packs[0]?.description, { state: "null" })
  assert.deepEqual(result.packs[0]?.stickers[0]?.format, { state: "null" })
  assert.deepEqual(result.packs[0]?.stickers[0]?.packId, { state: "omitted" })
  assert.deepEqual(result.packs[0]?.stickers[0]?.sortValue, { state: "omitted" })
  assert.doesNotMatch(JSON.stringify(result), /private_extra|private-secret/)
})

test("new reads reject accessor and proxy provider graphs without executing callbacks", async () => {
  for (const mode of ["accessor", "proxy", "inherited", "sparse", "cycle", "toJSON"]) {
    const f = await fixture()
    let callbacks = 0
    const raw = preview()
    if (mode === "accessor") Object.defineProperty(raw.emojis[0]!, "name", { enumerable: true, get() { callbacks++; return "hidden" } })
    if (mode === "proxy") raw.emojis[0] = new Proxy(raw.emojis[0]!, { getPrototypeOf() { callbacks++; return Object.prototype } })
    if (mode === "inherited") raw.emojis[0] = Object.create(raw.emojis[0]!)
    if (mode === "sparse") delete raw.emojis[0]
    if (mode === "cycle") (raw as any).cycle = raw
    if (mode === "toJSON") (raw as any).toJSON = () => { callbacks++; return {} }
    f.state.preview = raw
    await assert.rejects(f.service().getGuildPreview(GUILD))
    assert.equal(callbacks, 0, mode)
  }
})

test("global catalog preserves empty and decomposed response strings without guild write normalization", async () => {
  const f = await fixture()
  const raw = catalog()
  raw.sticker_packs[0]!.name = ""
  raw.sticker_packs[0]!.description = ""
  raw.sticker_packs[0]!.stickers[0]!.name = "e\u0301"
  raw.sticker_packs[0]!.stickers[0]!.tags = ""
  raw.sticker_packs[0]!.stickers[0]!.sort_value = -4
  f.state.catalog = raw
  const result = await f.service().listStickerPacks()
  assert.equal(result.packs[0]?.name, "")
  assert.deepEqual(result.packs[0]?.description, { state: "reported", value: "" })
  assert.equal(result.packs[0]?.stickers[0]?.name, "e\u0301")
  assert.equal(result.packs[0]?.stickers[0]?.tags, "")
  assert.deepEqual(result.packs[0]?.stickers[0]?.sortValue, { state: "reported", value: -4 })
})

test("standard catalog and guild preview do not silently treat the other sticker family's keys as covered", async () => {
  const f = await fixture()
  ;((f.state.catalog as ReturnType<typeof catalog>).sticker_packs[0]!.stickers[0] as any).guild_id = "private-family-marker"
  const packs = await f.service().listStickerPacks()
  assert.equal(packs.evidence.unknownFieldCount, 1)
  assert.equal(packs.status, "partial")
  ;((f.state.preview as ReturnType<typeof preview>).stickers[0] as any).pack_id = "private-pack-marker"
  const guild = await f.service().getGuildPreview(GUILD)
  assert.equal(guild.evidence.unknownFieldCount, 1)
  assert.equal(guild.status, "partial")
  assert.doesNotMatch(JSON.stringify([packs, guild]), /private-family-marker|private-pack-marker/)
})

test("future sticker enum values are count-only and known opposite families are refused", async () => {
  for (const key of ["type", "format_type"] as const) {
    const f = await fixture()
    const raw = catalog()
    raw.sticker_packs[0]!.stickers[0]![key] = 99
    f.state.catalog = raw
    const result = await f.service().listStickerPacks()
    const observed = key === "type" ? result.packs[0]!.stickers[0]!.type : (result.packs[0]!.stickers[0]!.format as { state: "reported"; value: unknown }).value
    assert.deepEqual(observed, { state: "unknown", code: null, name: "unknown" })
    assert.equal(result.evidence.unknownEnumValueCount, 1)
    assert.equal(result.evidence.collectionComplete, true)
    assert.equal(result.status, "partial")
    assert.doesNotMatch(JSON.stringify(result), /"code":99/)
  }
  for (const scope of ["preview", "catalog"] as const) {
    const f = await fixture()
    if (scope === "preview") (f.state.preview as ReturnType<typeof preview>).stickers[0]!.type = 1
    else (f.state.catalog as ReturnType<typeof catalog>).sticker_packs[0]!.stickers[0]!.type = 2
    await assert.rejects(scope === "preview" ? f.service().getGuildPreview(GUILD) : f.service().listStickerPacks())
  }
})

test("preview home header omission and future features stay explicit without raw reflection", async () => {
  const f = await fixture()
  const raw = preview()
  delete (raw as any).home_header
  raw.features.push("FUTURE_PRIVATE_FEATURE")
  ;(raw as any).future_private_key = { text: "private-marker" }
  f.state.preview = raw
  const result = await f.service().getGuildPreview(GUILD)
  assert.deepEqual(result.preview.mediaPresence.homeHeader, { state: "omitted" })
  assert.deepEqual(result.preview.features, { values: ["COMMUNITY"], unknownValues: 1 })
  assert.equal(result.evidence.missingSpecFieldCount, 1)
  assert.equal(result.evidence.unknownFieldCount, 1)
  assert.equal(result.evidence.unknownEnumValueCount, 1)
  assert.equal(result.status, "partial")
  assert.doesNotMatch(JSON.stringify(result), /FUTURE_PRIVATE_FEATURE|future_private_key|private-marker/)
})

test("catalog observations preserve row order and reject invalid associations or nullable optional IDs", async () => {
  const f = await fixture()
  const raw = catalog()
  raw.sticker_packs[0]!.stickers.push({ ...raw.sticker_packs[0]!.stickers[0]!, id: "801", name: "Second", sort_value: -8 })
  f.state.catalog = raw
  const result = await f.service().listStickerPacks()
  assert.deepEqual(result.packs[0]!.stickers.map(sticker => sticker.id), ["800", "801"])
  for (const change of ["pack_id", "cover_sticker_id", "banner_asset_id", "foreign-cover"] as const) {
    const target = catalog()
    if (change === "pack_id") target.sticker_packs[0]!.stickers[0]!.pack_id = "999"
    else if (change === "foreign-cover") target.sticker_packs[0]!.cover_sticker_id = "999"
    else (target.sticker_packs[0] as any)[change] = null
    f.state.catalog = target
    await assert.rejects(f.service().listStickerPacks())
  }
})

test("every response is captured before the next provider await can mutate prior evidence", async () => {
  const f = await fixture()
  const application = f.state.application as any
  const user = f.state.user as any
  const guild = f.state.guild as any
  const member = f.state.member as any
  f.client.getCurrentUser = async () => { application.id = "999"; return user as never }
  f.client.getGuild = async () => { user.id = "999"; return guild as never }
  f.client.getGuildMember = async () => { guild.id = "999"; return member as never }
  f.client.getGuildPreview = async () => { member.user.id = "999"; return f.state.preview }
  const result = await f.service().getGuildPreview(GUILD)
  assert.equal(result.application.id, APP)
  assert.equal(result.application.botId, BOT)
  assert.equal(result.guildId, GUILD)
})

test("fresh identity is rechecked for every read and no unsupported method causes fallback", async () => {
  const f = await fixture()
  const service = f.service()
  await service.listStickerPacks()
  f.state.user = { id: "999", bot: true }
  await assert.rejects(service.listStickerPacks())
  assert.equal(f.calls.filter(call => call === "application").length, 2)
  assert.equal(f.calls.filter(call => call === "packs").length, 1)
  const g = await fixture()
  const { listStickerPacks: _packs, ...noPacks } = g.client
  await assert.rejects(g.service({ client: noPacks }).listStickerPacks())
  assert.deepEqual(g.calls, [])
  const { getGuildPreview: _preview, ...noPreview } = g.client
  await assert.rejects(g.service({ client: noPreview }).getGuildPreview(GUILD))
  assert.deepEqual(g.calls, [])
})

test("collection and field limits reject the entire response instead of truncating success", async () => {
  for (const mode of ["packs", "per-pack", "duplicate-pack", "duplicate-sticker", "missing-id", "alias", "name", "description", "tags", "text-budget"] as const) {
    const f = await fixture()
    const raw = catalog()
    const pack = raw.sticker_packs[0]!
    if (mode === "packs") raw.sticker_packs = Array.from({ length: 201 }, (_, index) => { const { cover_sticker_id: _cover, ...rest } = pack; return { ...rest, id: String(1000 + index), stickers: [] } }) as never
    if (mode === "per-pack") pack.stickers = Array.from({ length: 201 }, (_, index) => ({ ...pack.stickers[0]!, id: String(1000 + index) }))
    if (mode === "duplicate-pack") raw.sticker_packs.push(structuredClone(pack))
    if (mode === "duplicate-sticker") pack.stickers.push(structuredClone(pack.stickers[0]!))
    if (mode === "missing-id") delete (pack.stickers[0] as any).id
    if (mode === "alias") pack.stickers[0]!.id = "0800"
    if (mode === "name") pack.name = "x".repeat(257)
    if (mode === "description") pack.description = "x".repeat(4097)
    if (mode === "tags") pack.stickers[0]!.tags = "x".repeat(513)
    if (mode === "text-budget") (raw as any).private_extra = "x".repeat(250_001)
    f.state.catalog = raw
    await assert.rejects(f.service().listStickerPacks(), error => { assert.equal((error as Error).cause, undefined); return true })
  }
})

test("standard pack reads preserve bounded long tags and flag documentation conflicts", async () => {
  const f = await fixture()
  const raw = catalog()
  const sticker = raw.sticker_packs[0]!.stickers[0]!
  f.state.catalog = raw
  for (const tags of ["x".repeat(201), "x".repeat(512)]) {
    sticker.tags = tags
    const result = await f.service().listStickerPacks()
    assert.equal(result.packs[0]?.stickers[0]?.tags, tags)
    assert.equal(result.evidence.collectionComplete, true)
    assert.equal(result.evidence.documentationConflictCount, 1)
    assert.equal(result.status, "partial")
  }
  sticker.tags = "\u{1f9ea}".repeat(200)
  assert.equal((await f.service().listStickerPacks()).evidence.documentationConflictCount, 0)
  sticker.type = 99
  await assert.rejects(f.service().listStickerPacks())
  const guild = preview()
  guild.stickers[0]!.tags = "x".repeat(201)
  f.state.preview = guild
  await assert.rejects(f.service().getGuildPreview(GUILD))
})

test("request options reject callbacks and cancellation remains bound to the original signal", async () => {
  for (const mode of ["options-getter", "options-proxy", "signal-proxy", "signal-prototype", "signal-override"]) {
    const f = await fixture()
    let callbacks = 0
    const signal = new AbortController().signal
    let options: any = { signal }
    if (mode === "options-getter") options = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return signal } })
    if (mode === "options-proxy") options = new Proxy(options, { getPrototypeOf() { callbacks++; return Object.prototype } })
    if (mode === "signal-proxy") options.signal = new Proxy(signal, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } })
    if (mode === "signal-prototype") Object.setPrototypeOf(signal, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
    if (mode === "signal-override") Object.defineProperty(signal, "throwIfAborted", { get() { callbacks++; return () => {} } })
    await assert.rejects(f.service().listStickerPacks(options))
    assert.equal(callbacks, 0)
    assert.deepEqual(f.calls, [])
  }
  const f = await fixture()
  const original = new AbortController()
  const replacement = new AbortController()
  const options = { signal: original.signal }
  f.client.getCurrentApplication = async () => { options.signal = replacement.signal; original.abort(); return f.state.application as never }
  await assert.rejects(f.service().listStickerPacks(options))
  assert.equal(f.calls.includes("packs"), false)
})

test("provider failures and malformed graphs never reflect text codes routes causes or custom errors", async () => {
  for (const at of ["getCurrentApplication", "getCurrentUser", "getGuild", "getGuildMember", "getGuildPreview", "listStickerPacks"] as const) {
    const f = await fixture()
    let callbacks = 0
    f.client[at] = async () => { throw new Proxy(new Error("private-provider-text", { cause: new Error("private-cause") }), { getPrototypeOf() { callbacks++; throw new Error("private-error-prototype") } }) }
    await assert.rejects(at === "listStickerPacks" ? f.service().listStickerPacks() : f.service().getGuildPreview(GUILD), error => {
      assert.equal((error as Error).cause, undefined)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-/)
      return true
    })
    assert.equal(callbacks, 0)
  }
})

test("preview permits empty emoji display text while enforcing its documented guild name bounds", async () => {
  const f = await fixture()
  const raw = preview()
  raw.emojis[0]!.name = ""
  f.state.preview = raw
  assert.equal((await f.service().getGuildPreview(GUILD)).preview.emojis[0]?.name, "")
  for (const name of ["x", "x".repeat(101)]) {
    raw.name = name
    await assert.rejects(f.service().getGuildPreview(GUILD))
  }
})

test("bounded valid catalogs are accepted whole and the next row is refused", async () => {
  const f = await fixture()
  const template = catalog().sticker_packs[0]!
  const { cover_sticker_id: _cover, ...withoutCover } = template
  const packs = Array.from({ length: 200 }, (_, index) => ({ ...withoutCover, id: String(1000 + index), stickers: [] }))
  f.state.catalog = { sticker_packs: packs }
  const result = await f.service().listStickerPacks()
  assert.equal(result.packs.length, 200)
  assert.equal(result.page.returned, 200)
  f.state.catalog = { sticker_packs: [...packs, { ...withoutCover, id: "9999", stickers: [] }] }
  await assert.rejects(f.service().listStickerPacks())
  const stickers = Array.from({ length: 200 }, (_, index) => ({ ...template.stickers[0]!, id: String(10000 + index) }))
  f.state.catalog = { sticker_packs: [{ ...withoutCover, stickers }] }
  assert.equal((await f.service().listStickerPacks()).packs[0]?.stickers.length, 200)
  f.state.catalog = { sticker_packs: [{ ...withoutCover, stickers: [...stickers, { ...template.stickers[0]!, id: "99999" }] }] }
  await assert.rejects(f.service().listStickerPacks())
})

test("bounded exact text accepts its endpoint and rejects overflow invalid Unicode and controls", async () => {
  const f = await fixture()
  const raw = catalog()
  raw.sticker_packs[0]!.name = "n".repeat(256)
  raw.sticker_packs[0]!.description = "d".repeat(4096)
  raw.sticker_packs[0]!.stickers[0]!.tags = "t".repeat(200)
  f.state.catalog = raw
  assert.equal((await f.service().listStickerPacks()).packs[0]?.name.length, 256)
  for (const bad of ["\ud800", "private\u0000control"]) {
    raw.sticker_packs[0]!.name = bad
    await assert.rejects(f.service().listStickerPacks())
  }
})

test("preview rejects contradictory optional member guild association before target access", async () => {
  for (const guildId of [GUILD, "999", null, "0300", "0"]) {
    const f = await fixture()
    f.state.member = { user: { id: BOT, bot: true }, guild_id: guildId, pending: true, communication_disabled_until: "2099-01-01T00:00:00.000Z" }
    if (guildId === GUILD) assert.equal((await f.service().getGuildPreview(GUILD)).guildId, GUILD)
    else {
      await assert.rejects(f.service().getGuildPreview(GUILD))
      assert.equal(f.calls.includes("preview"), false)
    }
  }
})

test("preview selected text uses approved read budgets rather than guild mutation constraints", async () => {
  const f = await fixture()
  const raw = preview()
  raw.description = "x".repeat(4096)
  raw.emojis[0]!.name = "e".repeat(256)
  f.state.preview = raw
  const result = await f.service().getGuildPreview(GUILD)
  assert.deepEqual(result.preview.description, { state: "reported", value: "x".repeat(4096) })
  assert.equal(result.preview.emojis[0]?.name.length, 256)
  raw.description += "x"
  await assert.rejects(f.service().getGuildPreview(GUILD))
})


test("backend-private signal prevents caller callbacks in the first legacy identity transport failure", async () => {
  for (const operation of ["preview", "packs"]) {
    const f = await fixture()
    const controller = new AbortController()
    let callbacks = 0
    let calls = 0
    let tripwire = 0
    let privateCancellationObserved = false
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => { tripwire++; throw new Error("unexpected-global-network") }
    try {
      const client = new DiscordClient({ apiBaseUrl: "https://discord.invalid/api/v10", token: "offline-placeholder", maxRetries: 0,
        fetchImplementation: async (_input, init) => {
          calls++
          Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return true } })
          controller.abort()
          privateCancellationObserved = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!.call(init!.signal) as boolean
          throw new Error("private-network-error")
        },
      })
      const service = f.service({ client })
      await assert.rejects(operation === "preview" ? service.getGuildPreview(GUILD, { signal: controller.signal }) : service.listStickerPacks({ signal: controller.signal }), error => {
        assert.equal((error as Error).cause, undefined)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /private-network-error/)
        return true
      })
      assert.equal(callbacks, 0)
      assert.equal(calls, 1)
      assert.equal(privateCancellationObserved, true)
      assert.equal(tripwire, 0)
    } finally { globalThis.fetch = originalFetch }
  }
})

test("captured outer options cannot replace cancellation while the private signal stays unfrozen", async () => {
  for (const operation of ["preview", "packs"]) {
    const f = await fixture()
    const controller = new AbortController()
    let replaced: boolean | undefined
    let identityCalls = 0
    let privateSignalFrozen: boolean | undefined
    f.client.getCurrentApplication = async (options?: import("../src/types.js").RequestOptions) => {
      identityCalls++
      assert.ok(options?.signal)
      privateSignalFrozen = Object.isFrozen(options.signal)
      replaced = Reflect.set(options, "signal", new AbortController().signal)
      controller.abort()
      return f.state.application as never
    }
    await assert.rejects(operation === "preview" ? f.service().getGuildPreview(GUILD, { signal: controller.signal }) : f.service().listStickerPacks({ signal: controller.signal }))
    assert.equal(identityCalls, 1)
    assert.equal(replaced, false)
    assert.equal(privateSignalFrozen, false)
    assert.equal(f.calls.includes("user"), false)
    assert.equal(f.calls.includes("preview"), false)
    assert.equal(f.calls.includes("packs"), false)
  }
})


test("widget locator returns every fixed style and default after only fresh installed identity reads", async () => {
  const f = await fixture()
  assert.deepEqual(f.module.GUILD_WIDGET_IMAGE_STYLES, ["shield", "banner1", "banner2", "banner3", "banner4"])
  assert.equal(Object.isFrozen(f.module.GUILD_WIDGET_IMAGE_STYLES), true)
  const service = f.service()
  for (const style of [undefined, ...f.module.GUILD_WIDGET_IMAGE_STYLES]) {
    f.calls.length = 0
    const result = await service.getGuildWidgetImageUrl(GUILD, style)
    assert.deepEqual(f.calls, ["application", "user", "guild", "member"])
    assert.deepEqual(result, { application: { id: APP, botId: BOT }, guildId: GUILD, style: style ?? "shield", url: `https://discord.com/api/guilds/${GUILD}/widget.png?style=${style ?? "shield"}`, widgetRequestMade: false, imageFetched: false, availability: "unverified", schemaVersion: SCHEMA_VERSION, status: "ok" })
    assert.doesNotMatch(JSON.stringify(result), /private-|username|avatar|enabled|instant_invite|presence/)
  }
})

test("widget locator rejects invalid scalar intent and policy before any provider callback", async () => {
  for (const field of ["guild", "style"] as const) {
    for (const value of [null, "", "0", "0300", "../300", "banner5", {}, new String("shield")]) {
      const f = await fixture()
      let callbacks = 0
      const coercible = Object.assign({}, { toString() { callbacks++; return "shield" } })
      for (const bad of [value, coercible, new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype } })]) {
        await assert.rejects(f.service().getGuildWidgetImageUrl(field === "guild" ? bad as never : GUILD, field === "style" ? bad as never : undefined))
        assert.equal(callbacks, 0)
        assert.deepEqual(f.calls, [])
      }
    }
  }
  const f = await fixture()
  f.policy.assertGuildWidgetImageUrlAllowed = () => { throw new Error("private-policy") }
  await assert.rejects(f.service().getGuildWidgetImageUrl(GUILD), error => { assert.doesNotMatch(String(error), /private-policy/); assert.equal((error as Error).cause, undefined); return true })
  assert.deepEqual(f.calls, [])
})

test("widget locator independently refuses changed pins and contradictory installed anchors", async () => {
  for (const field of ["application", "user", "guild", "member"] as const) {
    const f = await fixture()
    const service = f.service()
    await service.getGuildWidgetImageUrl(GUILD)
    f.state[field] = field === "application" ? { id: "999", bot: { id: BOT, bot: true } } : field === "user" ? { id: "999", bot: true } : field === "guild" ? { id: "999" } : { user: { id: BOT, bot: true }, guild_id: "999" }
    await assert.rejects(service.getGuildWidgetImageUrl(GUILD))
    assert.equal(f.calls.filter(call => call === "application").length, 2)
    assert.equal(f.calls.includes("preview"), false)
    assert.equal(f.calls.includes("packs"), false)
  }
  const f = await fixture()
  for (const pin of [undefined, "0", "0100"]) {
    await assert.rejects(new f.module.GuildResourceReadService({ client: f.client, policy: f.policy, expectedBotId: BOT, ...(pin === undefined ? {} : { expectedApplicationId: pin }) }).getGuildWidgetImageUrl(GUILD))
    assert.deepEqual(f.calls, [])
  }
})

test("widget locator captures options and provider graphs without callback execution", async () => {
  for (const mode of ["options-getter", "options-proxy", "signal-override", "member-getter", "member-proxy", "member-inherited", "guild-inherited", "member-noncanonical"] as const) {
    const f = await fixture()
    let callbacks = 0
    const signal = new AbortController().signal
    let options: import("../src/types.js").RequestOptions = { signal }
    if (mode === "options-getter") options = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return signal } })
    if (mode === "options-proxy") options = new Proxy(options, { getPrototypeOf() { callbacks++; return Object.prototype } })
    if (mode === "signal-override") Object.defineProperty(signal, "aborted", { get() { callbacks++; return false } })
    if (mode === "member-getter") f.state.member = { get user() { callbacks++; return { id: BOT, bot: true } } }
    if (mode === "member-proxy") f.state.member = new Proxy({}, { ownKeys() { callbacks++; return [] } })
    if (mode === "member-inherited") f.state.member = Object.create({ user: { id: BOT, bot: true } })
    if (mode === "guild-inherited") f.state.guild = Object.create({ id: GUILD })
    if (mode === "member-noncanonical") f.state.member = { user: { id: "0200", bot: true } }
    await assert.rejects(f.service().getGuildWidgetImageUrl(GUILD, undefined, options))
    assert.equal(callbacks, 0, mode)
    if (mode.startsWith("options-") || mode === "signal-override") assert.deepEqual(f.calls, [])
  }
})

test("widget locator privately pins cancellation before provider awaits and sanitizes failures", async () => {
  for (const mode of ["pre-abort", "captured-options", "last-read-abort", "provider-error"] as const) {
    const f = await fixture()
    const controller = new AbortController()
    const options = { signal: controller.signal }
    if (mode === "pre-abort") controller.abort()
    if (mode === "captured-options") f.client.getCurrentApplication = async (captured?: import("../src/types.js").RequestOptions) => {
      assert.ok(captured?.signal)
      assert.notEqual(captured.signal, controller.signal)
      assert.equal(Reflect.set(captured, "signal", new AbortController().signal), false)
      options.signal = new AbortController().signal
      controller.abort()
      return f.state.application as never
    }
    if (mode === "last-read-abort") f.client.getGuildMember = async () => { controller.abort(); return f.state.member as never }
    let callbacks = 0
    if (mode === "provider-error") f.client.getGuild = async () => { throw new Proxy(new Error("private-provider"), { getPrototypeOf() { callbacks++; return Error.prototype } }) }
    await assert.rejects(f.service().getGuildWidgetImageUrl(GUILD, "banner4", options), error => { assert.doesNotMatch(String(error) + JSON.stringify(error), /private-provider/); assert.equal((error as Error).cause, undefined); return true })
    assert.equal(callbacks, 0)
    assert.equal(f.calls.includes("preview"), false)
    assert.equal(f.calls.includes("packs"), false)
    if (mode === "pre-abort" || mode === "captured-options") assert.deepEqual(f.calls, [])
  }
})
