import assert from "node:assert/strict"
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { JsonlActivityLog } from "../src/activity-log.js"
import { DiscordClient } from "../src/discord-client.js"
import { ConnectorService } from "../src/service.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP = "900000000000000001"
const BOT = "900000000000000002"
const GUILD = "100000000000000001"
const PACK = "200000000000000001"
const STICKER = "200000000000000002"
const TOKEN = "test-resource-read-token"
const PRIVATE = "private-resource-read-marker"

function preview() {
  return { id: GUILD, name: "  Exact NFD e\u0301  ", description: null, icon: null, splash: null, discovery_splash: null,
    features: [], approximate_member_count: 2, approximate_presence_count: 8, emojis: [], stickers: [] }
}
function catalog() {
  return { sticker_packs: [{ id: PACK, sku_id: "300000000000000001", name: "Exact standard pack", description: null,
    stickers: [{ id: STICKER, name: " Exact sticker ", description: null, tags: "", type: 1, format_type: null, sort_value: -1 }],
  }] }
}

async function fixture(context: test.TestContext, options: {
  previewEnabled?: boolean
  catalogEnabled?: boolean
  widgetImageEnabled?: boolean
  widgetImageScoped?: boolean
  widgetGuildReadable?: boolean
  failure?: "identity" | "applicationBot" | "user" | "guild" | "member" | "memberBot" | "memberGuild" | "preview403" | "preview404" | "catalog429"
} = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-resource-reads-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  let globalFetchCalls = 0
  context.mock.method(globalThis, "fetch", async () => { globalFetchCalls += 1; throw new Error("Unexpected global fetch") })
  const calls: string[] = []
  const bodies = { preview: preview() as unknown, catalog: catalog() as unknown }
  let afterApplication: (() => void) | undefined
  const client = new DiscordClient({ token: TOKEN, apiBaseUrl: "https://resource-reads.invalid/api/v10", maxRetries: 0,
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.hostname, "resource-reads.invalid")
      assert.equal(url.search, "")
      assert.equal(init?.method, "GET")
      assert.equal(new Headers(init?.headers).get("authorization"), `Bot ${TOKEN}`)
      const path = url.pathname.replace("/api/v10", "")
      calls.push(path)
      const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
      if (path === "/applications/@me") {
        afterApplication?.()
        return response({ id: options.failure === "identity" ? "1" : APP, bot: { id: options.failure === "applicationBot" ? "1" : BOT, bot: true, username: PRIVATE }, name: PRIVATE, description: PRIVATE })
      }
      if (path === "/users/@me") return response({ id: options.failure === "user" ? "1" : BOT, bot: true, username: PRIVATE })
      if (path === `/guilds/${GUILD}`) return response({ id: options.failure === "guild" ? "1" : GUILD, name: PRIVATE, owner_id: "400000000000000001", features: [] })
      if (path === `/guilds/${GUILD}/members/${BOT}`) return response({ user: { id: options.failure === "member" ? "1" : BOT, bot: options.failure !== "memberBot", username: PRIVATE }, roles: [], ...(options.failure === "memberGuild" ? { guild_id: "1" } : {}) })
      if (path === `/guilds/${GUILD}/preview`) {
        if (options.failure === "preview403" || options.failure === "preview404") return response({ code: PRIVATE, message: PRIVATE }, options.failure === "preview403" ? 403 : 404)
        return response(bodies.preview)
      }
      if (path === "/sticker-packs") {
        if (options.failure === "catalog429") return response({ code: PRIVATE, message: PRIVATE }, 429)
        return response(bodies.catalog)
      }
      throw new Error("Unexpected synthetic resource-read route")
    },
  })
  const config = loadFixtureConfig({ token: TOKEN, identity: { applicationId: APP, botId: BOT }, readScope: { guildIds: options.widgetGuildReadable === false ? ["100000000000000002"] : [GUILD] },
    capabilities: { guildProfileAudit: options.previewEnabled ?? true, stickerCatalogAudit: options.catalogEnabled ?? true, widgetImageUrls: options.widgetImageEnabled ?? false },
    scopes: { guildProfileGuildIds: options.widgetGuildReadable === false ? [] : [GUILD], widgetImageGuildIds: options.widgetImageScoped === false ? [] : [GUILD] }, storage: { auditFile: join(root, "activity.jsonl") } })
  const service = new ConnectorService({ config, client, activityStore: new JsonlActivityLog(config.auditFile) })
  return { root, calls, bodies, client, service, afterApplication(callback: () => void) { afterApplication = callback }, globalFetchCalls: () => globalFetchCalls }
}

function privateError(error: unknown): boolean {
  assert.ok(error instanceof Error)
  assert.doesNotMatch(String(error), new RegExp(PRIVATE))
  assert.equal(error.cause, undefined)
  return true
}

test("real client and facade return qualified installed previews and catalog rows without persistence", async context => {
  const f = await fixture(context)
  const observed = await f.service.getGuildPreview(GUILD)
  assert.equal(observed.preview.name, "  Exact NFD e\u0301  ")
  assert.equal(observed.preview.approximatePresenceCount, 8)
  assert.deepEqual(observed.preview.mediaPresence.homeHeader, { state: "omitted" })
  assert.equal(observed.evidence.collectionComplete, true)
  assert.equal(observed.evidence.completeSupportedProjection, false)
  assert.equal(observed.status, "partial")
  const packs = await f.service.listStickerPacks()
  assert.equal(packs.page.observed, 1)
  assert.equal(packs.page.returned, 1)
  assert.equal(packs.evidence.collectionComplete, true)
  assert.equal(packs.status, "partial")
  assert.deepEqual(packs.packs[0]?.stickers[0]?.sortValue, { state: "reported", value: -1 })
  assert.deepEqual(packs.packs[0]?.stickers[0]?.format, { state: "null" })
  assert.deepEqual(f.calls, ["/applications/@me", "/users/@me", `/guilds/${GUILD}`, `/guilds/${GUILD}/members/${BOT}`, `/guilds/${GUILD}/preview`, "/applications/@me", "/users/@me", "/sticker-packs"])
  assert.doesNotMatch(JSON.stringify({ observed, packs }), new RegExp(PRIVATE))
  assert.deepEqual(await readdir(f.root), [])
  assert.equal(f.globalFetchCalls(), 0)
})

test("actual facade scope and identity refusals precede target reads", async context => {
  const disabled = await fixture(context, { previewEnabled: false, catalogEnabled: false })
  await assert.rejects(disabled.service.getGuildPreview(GUILD), privateError)
  await assert.rejects(disabled.service.listStickerPacks(), privateError)
  assert.deepEqual(disabled.calls, [])
  for (const failure of ["identity", "guild", "member"] as const) {
    const f = await fixture(context, { failure })
    await assert.rejects(f.service.getGuildPreview(GUILD), privateError)
    assert.equal(f.calls.some(path => path.endsWith("/preview")), false)
    assert.equal(f.globalFetchCalls(), 0)
  }
})

test("actual preview errors do not broaden discovery or reflect provider data", async context => {
  for (const failure of ["preview403", "preview404"] as const) {
    const f = await fixture(context, { failure })
    await assert.rejects(f.service.getGuildPreview(GUILD), privateError)
    assert.equal(f.calls.filter(path => path.endsWith("/preview")).length, 1)
    assert.equal(f.calls.some(path => path.includes("widget") || path.includes("sticker")), false)
  }
})

test("actual catalog rate limit is a sanitized failed observation without fallback", async context => {
  const f = await fixture(context, { failure: "catalog429" })
  await assert.rejects(f.service.listStickerPacks(), privateError)
  assert.deepEqual(f.calls, ["/applications/@me", "/users/@me", "/sticker-packs"])
  assert.deepEqual(await readdir(f.root), [])
})

test("facade read options capture the original signal before provider callbacks", async context => {
  const f = await fixture(context)
  const original = new AbortController()
  const options = { signal: original.signal }
  f.afterApplication(() => { options.signal = new AbortController().signal; original.abort(PRIVATE) })
  await assert.rejects(f.service.getGuildPreview(GUILD, options), privateError)
  assert.equal(f.calls.some(path => path.endsWith("/preview")), false)
})

test("older injected clients remain usable and unavailable new methods fail before provider reads", async context => {
  const f = await fixture(context)
  Object.defineProperty(f.client, "getGuildPreview", { value: undefined })
  Object.defineProperty(f.client, "listStickerPacks", { value: undefined })
  await assert.rejects(f.service.getGuildPreview(GUILD), privateError)
  await assert.rejects(f.service.listStickerPacks(), privateError)
  assert.deepEqual(f.calls, [])
})

test("widget image locator actual facade formats all five fixed styles after fresh scoped proof without requesting images", async context => {
  const f = await fixture(context, { widgetImageEnabled: true })
  const authorityReads = ["/applications/@me", "/users/@me", `/guilds/${GUILD}`, `/guilds/${GUILD}/members/${BOT}`]
  const styles = ["shield", "banner1", "banner2", "banner3", "banner4"] as const
  for (const style of styles) {
    const result = await f.service.getGuildWidgetImageUrl(GUILD, style)
    assert.deepEqual(result, {
      application: { id: APP, botId: BOT }, guildId: GUILD, style,
      url: `https://discord.com/api/guilds/${GUILD}/widget.png?style=${style}`,
      widgetRequestMade: false, imageFetched: false, availability: "unverified", schemaVersion: 1, status: "ok",
    })
    assert.deepEqual(f.calls.slice(-authorityReads.length), authorityReads)
    assert.doesNotMatch(JSON.stringify(result), new RegExp(PRIVATE))
  }
  const defaultStyle = await f.service.getGuildWidgetImageUrl(GUILD)
  const explicitDefault = await f.service.getGuildWidgetImageUrl(GUILD, undefined)
  assert.equal(defaultStyle.style, "shield")
  assert.equal(defaultStyle.url, `https://discord.com/api/guilds/${GUILD}/widget.png?style=shield`)
  assert.deepEqual(explicitDefault, defaultStyle)
  assert.equal(f.calls.length, authorityReads.length * (styles.length + 2))
  assert.equal(f.calls.some(path => /widget|\.png|preview|sticker|roles|channels/u.test(path)), false)
  assert.deepEqual(await readdir(f.root), [])
  assert.equal(f.globalFetchCalls(), 0)
})

test("widget image locator actual facade requires its independent capability exact guild scope and readable guild", async context => {
  const disabled = await fixture(context, { widgetImageEnabled: false })
  await assert.rejects(disabled.service.getGuildWidgetImageUrl(GUILD), privateError)
  assert.deepEqual(disabled.calls, [])
  assert.deepEqual(await readdir(disabled.root), [])
  assert.equal(disabled.globalFetchCalls(), 0)
  await assert.rejects(fixture(context, { widgetImageEnabled: true, widgetImageScoped: false }), /widgetImageUrls requires exact/u)
  await assert.rejects(fixture(context, { widgetImageEnabled: true, widgetGuildReadable: false, previewEnabled: false }), /widgetImageGuildIds.*readScope|widgetImageGuildIds.*guild/u)
  const f = await fixture(context, { widgetImageEnabled: true })
  await assert.rejects(f.service.getGuildWidgetImageUrl("100000000000000002"), privateError)
  assert.deepEqual(f.calls, [])
})

test("widget image locator actual facade rejects malformed styles IDs and options before provider callbacks", async context => {
  const f = await fixture(context, { widgetImageEnabled: true })
  let callbacks = 0
  const coercion = { toString() { callbacks++; return "shield" }, valueOf() { callbacks++; return 1 } }
  const proxy = new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] }, get() { callbacks++; return undefined } })
  for (const style of [null, "", "Shield", "banner5", "shield&redirect=elsewhere", 1, coercion, proxy]) await assert.rejects(f.service.getGuildWidgetImageUrl(GUILD, style as never), privateError)
  for (const id of ["0", `0${GUILD}`, "18446744073709551616", "1/other", coercion, proxy]) await assert.rejects(f.service.getGuildWidgetImageUrl(id as never), privateError)
  const getter = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
  const signal = new AbortController().signal
  Object.setPrototypeOf(signal, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
  for (const options of [getter, proxy, { signal }, { unknown: true }]) await assert.rejects(f.service.getGuildWidgetImageUrl(GUILD, "shield", options as never), privateError)
  assert.equal(callbacks, 0)
  assert.deepEqual(f.calls, [])
  assert.equal(f.globalFetchCalls(), 0)
})

test("widget image locator actual facade refuses contradictory identity guild and member anchors on every call", async context => {
  for (const failure of ["identity", "applicationBot", "user", "guild", "member", "memberBot", "memberGuild"] as const) {
    const f = await fixture(context, { widgetImageEnabled: true, failure })
    await assert.rejects(f.service.getGuildWidgetImageUrl(GUILD), privateError)
    assert.equal(f.calls.length > 0, true)
    assert.equal(f.calls.some(path => /widget|\.png|preview|sticker/u.test(path)), false)
    assert.deepEqual(await readdir(f.root), [])
  }
  const mutableOptions: { widgetImageEnabled: boolean; failure?: "guild" } = { widgetImageEnabled: true }
  const f = await fixture(context, mutableOptions)
  assert.equal((await f.service.getGuildWidgetImageUrl(GUILD)).status, "ok")
  const readsBefore = f.calls.length
  mutableOptions.failure = "guild"
  await assert.rejects(f.service.getGuildWidgetImageUrl(GUILD), privateError)
  assert.equal(f.calls.length > readsBefore, true)
  assert.equal(f.calls.filter(path => path === "/applications/@me").length, 2)
  assert.equal(f.calls.filter(path => path === `/guilds/${GUILD}`).length, 2)
  assert.equal(f.globalFetchCalls(), 0)
})

test("widget image locator actual facade preserves original native cancellation without fetching or persisting", async context => {
  const f = await fixture(context, { widgetImageEnabled: true })
  const early = new AbortController()
  early.abort(PRIVATE)
  await assert.rejects(f.service.getGuildWidgetImageUrl(GUILD, "shield", { signal: early.signal }), privateError)
  assert.deepEqual(f.calls, [])
  const original = new AbortController()
  const options = { signal: original.signal }
  let callbacks = 0
  f.afterApplication(() => {
    options.signal = new AbortController().signal
    Object.defineProperty(original.signal, "aborted", { get() { callbacks++; return false } })
    Object.defineProperty(original.signal, "throwIfAborted", { value() { callbacks++ } })
    original.abort(PRIVATE)
  })
  await assert.rejects(f.service.getGuildWidgetImageUrl(GUILD, "banner4", options), privateError)
  assert.deepEqual(f.calls, ["/applications/@me"])
  assert.equal(callbacks, 0)
  assert.deepEqual(await readdir(f.root), [])
  assert.equal(f.globalFetchCalls(), 0)
})
