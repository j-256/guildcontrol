import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient } from "../src/discord-client.js"
import { DiscordApiError } from "../src/errors.js"

const native = await import("../src/guild-security-audit-native.js").catch((error: NodeJS.ErrnoException) => { if (error.code === "ERR_MODULE_NOT_FOUND") return undefined; throw error })
const GUILD = "100000000000000001", OWNER = "900000000000000001", CHANNEL = "200000000000000001", ROLE = "300000000000000001"
const PRIVATE = "private-security-provider", TOKEN = "synthetic-security-audit-token"
const guild = () => ({ id: GUILD, owner_id: OWNER, verification_level: 2, explicit_content_filter: 1, mfa_level: 0, approximate_member_count: 500, name: PRIVATE, description: PRIVATE, icon: PRIVATE, owner: { username: PRIVATE }, future: { label: PRIVATE } })
const invite = () => ({ code: "synthetic-code", guild: { id: GUILD, name: PRIVATE }, channel: { id: CHANNEL, guild_id: GUILD, name: PRIVATE }, roles: [{ id: ROLE, name: PRIVATE }], max_age: 3600, max_uses: 5, inviter: { username: PRIVATE }, url: "https://discord.gg/private-security-provider", target_type: 1, target_user: { id: OWNER, username: PRIVATE } })
function response(value: unknown): Response { return new Response(JSON.stringify(value), { status: 200 }) }
function noPrivate(error: unknown): boolean { assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-security|synthetic-security-audit-token|security-audit\.invalid/u); return true }
function fixture(context: test.TestContext, expectedPath: string, handle: typeof fetch) {
  let calls = 0, globalCalls = 0, sleeps = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Global fetch forbidden") })
  context.after(() => { assert.equal(globalCalls, 0); assert.equal(sleeps, 0) })
  const client = new DiscordClient({ token: TOKEN, apiBaseUrl: "https://security-audit.invalid/api/v10", maxRetries: 3, sleep: async () => { sleeps++; throw new Error("No retry") }, fetchImplementation: async (input, init) => {
    calls++; const url = new URL(String(input)); assert.equal(url.origin, "https://security-audit.invalid"); assert.equal(url.pathname + url.search, expectedPath); assert.equal(url.hash, "")
    assert.equal(init?.method, "GET"); assert.equal(init?.body, undefined); assert.equal(init?.redirect, "error"); const headers = new Headers(init?.headers); assert.equal(headers.get("Authorization"), `Bot ${TOKEN}`); assert.equal(headers.get("X-Audit-Log-Reason"), null)
    return handle(input, init)
  } })
  return { client, calls: () => calls }
}
const guildPath = `/api/v10/guilds/${GUILD}?with_counts=true`, invitesPath = `/api/v10/guilds/${GUILD}/invites`

test("screening evidence distinguishes an explicit feature inventory from missing or malformed features", async () => {
  const native = await import("../src/guild-security-audit-native.js")
  for (const [features, expected] of [[["COMMUNITY"], false], [["MEMBER_VERIFICATION_GATE_ENABLED"], true], [null, undefined], [["COMMUNITY", 1], undefined]] as const) {
    const result = native.projectGuildSecurityEvidence({ ...guild(), features }, GUILD)
    assert.equal(result.membershipScreeningEnabled, expected)
    assert.equal(result.mfaLevel, 0)
  }
})

test("guild security native reads exact counted guild evidence and minimizes immutable output", async context => {
  const f = fixture(context, guildPath, async () => response(guild()))
  assert.equal(typeof f.client.getGuildSecurityEvidence, "function", "The exact counted-guild security port must exist")
  const result = await f.client.getGuildSecurityEvidence(GUILD)
  assert.deepEqual(result, { id: GUILD, ownerId: OWNER, verificationLevel: 2, explicitContentFilter: 1, mfaLevel: 0, approximateMemberCount: 500 })
  assert.equal(Object.isFrozen(result), true); assert.equal(f.calls(), 1); assert.doesNotMatch(JSON.stringify(result), /private|profile|icon|name|description/u)
})

test("guild security native preserves missing safety metadata as null and future nonnegative enums as evidence", () => {
  assert.equal(typeof native?.projectGuildSecurityEvidence, "function")
  assert.deepEqual(native!.projectGuildSecurityEvidence({ id: GUILD, owner_id: OWNER }, GUILD), { id: GUILD, ownerId: OWNER, verificationLevel: null, explicitContentFilter: null, mfaLevel: null, approximateMemberCount: null })
  assert.deepEqual(native!.projectGuildSecurityEvidence({ id: GUILD, owner_id: OWNER, verification_level: 0, explicit_content_filter: 99, mfa_level: Number.MAX_SAFE_INTEGER, approximate_member_count: 0 }, GUILD), { id: GUILD, ownerId: OWNER, verificationLevel: 0, explicitContentFilter: 99, mfaLevel: Number.MAX_SAFE_INTEGER, approximateMemberCount: 0 })
})

test("guild security native refuses malformed present guild evidence without coercion or callback metadata", () => {
  let callbacks = 0
  for (const field of ["verification_level", "explicit_content_filter", "mfa_level", "approximate_member_count"]) for (const value of [null, undefined, "0", false, -1, -0, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, { valueOf() { callbacks++; return 0 } }]) assert.throws(() => native!.projectGuildSecurityEvidence({ ...guild(), [field]: value }, GUILD), noPrivate)
  for (const raw of [{}, { ...guild(), id: "100000000000000002" }, { id: GUILD }, { ...guild(), owner_id: "01" }, { ...guild(), owner_id: "18446744073709551616" }, Object.create(guild()), new Proxy(guild(), { get() { callbacks++; return undefined } }), Object.defineProperty(guild(), "verification_level", { enumerable: true, get() { callbacks++; return 0 } }), Object.defineProperty(guild(), "unknown", { enumerable: true, get() { callbacks++; return PRIVATE } })]) assert.throws(() => native!.projectGuildSecurityEvidence(raw, GUILD), noPrivate)
  const before = Object.getOwnPropertyDescriptor(Object.prototype, "verification_level")
  try { Object.defineProperty(Object.prototype, "verification_level", { configurable: true, get() { callbacks++; return 0 } }); assert.throws(() => native!.projectGuildSecurityEvidence({ id: GUILD, owner_id: OWNER }, GUILD), noPrivate) }
  finally { if (before) Object.defineProperty(Object.prototype, "verification_level", before); else Reflect.deleteProperty(Object.prototype, "verification_level") }
  assert.equal(callbacks, 0)
})

test("guild security invite transport admits finite reusable special-target and unknown metadata without write acknowledgements", async context => {
  const raws = [invite(), { code: "reusable", channel: { id: CHANNEL }, roles: [], max_age: 0, max_uses: 0, target_type: 2, target_application: { id: OWNER, name: PRIVATE } }, { code: "unavailable" }, { code: "large-finite", channel: null, roles: [{ id: "4" }, { id: "2" }], max_age: 900000, max_uses: 1000 }]
  const f = fixture(context, invitesPath, async () => response(raws))
  assert.equal(typeof f.client.listGuildSecurityInvites, "function")
  const result = await f.client.listGuildSecurityInvites(GUILD)
  assert.deepEqual(result, [
    { code: "synthetic-code", channelId: CHANNEL, roleIds: [ROLE], maxAge: 3600, maxUses: 5 },
    { code: "reusable", channelId: CHANNEL, roleIds: [], maxAge: 0, maxUses: 0 },
    { code: "unavailable", channelId: null, roleIds: null, maxAge: null, maxUses: null },
    { code: "large-finite", channelId: null, roleIds: ["2", "4"], maxAge: 900000, maxUses: 1000 },
  ])
  assert.equal(Object.isFrozen(result), true); assert.equal(Object.isFrozen(result[0]), true); assert.equal(Object.isFrozen(result[0]!.roleIds), true)
  assert.doesNotMatch(JSON.stringify(result), /private|https:|username|target_type|target_application|target_user|name/u); assert.equal(f.calls(), 1)
})

test("guild security invites reject malformed roles and contradictory explicit guild or channel identities", () => {
  let callbacks = 0
  for (const patch of [{ guild: null }, { guild: {} }, { guild: { id: OWNER } }, { guild_id: OWNER }, { guild_id: null }, { channel: {} }, { channel: "missing" }, { channel: { id: "0" } }, { channel: { id: CHANNEL, guild_id: OWNER } }, { channel_id: OWNER }, { roles: null }, { roles: [ROLE] }, { roles: [{}] }, { roles: [{ id: "01" }] }, { roles: [{ id: ROLE }, { id: ROLE }] }, { roles: Array(1) }, { roles: new Proxy([], { get() { callbacks++; return [] } }) }, { max_age: null }, { max_uses: null }, { max_age: -1 }, { max_uses: "0" }]) assert.throws(() => native!.projectGuildSecurityInvites([{ ...invite(), ...patch }], GUILD), noPrivate)
  for (const code of [undefined, null, "", ".", "..", "a\n", "a".repeat(257), "\ud800", { toString() { callbacks++; return "code" } }]) assert.throws(() => native!.projectGuildSecurityInvites([{ ...invite(), code }], GUILD), noPrivate)
  assert.throws(() => native!.projectGuildSecurityInvites([invite(), invite()], GUILD), noPrivate)
  assert.equal(callbacks, 0)
})

test("guild security native refuses overbound inventories while retaining every supported invite and role", () => {
  const rows = Array.from({ length: 1000 }, (_, index) => ({ code: `code-${index}`, roles: Array.from({ length: 250 }, (_, role) => ({ id: String(role + 1) })) }))
  const result = native!.projectGuildSecurityInvites(rows, GUILD)
  assert.equal(result.length, 1000); assert.equal(result[999]!.roleIds!.length, 250)
  assert.throws(() => native!.projectGuildSecurityInvites([...rows, { code: "overbound" }], GUILD), noPrivate)
  assert.throws(() => native!.projectGuildSecurityInvites([{ code: "roles-overbound", roles: Array.from({ length: 251 }, (_, role) => ({ id: String(role + 1) })) }], GUILD), noPrivate)
})

test("guild security transports refuse invalid IDs and unsafe request options before fetch or callbacks", async context => {
  let callbacks = 0
  const f = fixture(context, guildPath, async () => response(guild()))
  for (const id of ["0", "01", "18446744073709551616", {}, new Proxy({}, { get() { callbacks++; return GUILD } })]) {
    await assert.rejects(f.client.getGuildSecurityEvidence(id as never), noPrivate); await assert.rejects(f.client.listGuildSecurityInvites(id as never), noPrivate)
  }
  for (const options of [null, [], { auditReason: PRIVATE }, { body: {} }, { with_counts: false }, { authentication: "none" }, { automaticRateLimitRetry: true }, { signal: {} }, Object.create({ signal: new AbortController().signal }), Object.create(new Proxy({}, { has() { callbacks++; return false } })), Object.defineProperty({}, "signal", { get() { callbacks++; return undefined } }), new Proxy({}, { ownKeys() { callbacks++; return [] } }), new Proxy({}, { getPrototypeOf() { callbacks++; throw new Error(PRIVATE) } }), new Proxy({}, { getOwnPropertyDescriptor() { callbacks++; throw new Error(PRIVATE) } })]) {
    await assert.rejects(f.client.getGuildSecurityEvidence(GUILD, options as never), noPrivate); await assert.rejects(f.client.listGuildSecurityInvites(GUILD, options as never), noPrivate)
  }
  assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
})

test("guild security transports require exact200 with private numeric provider diagnostics and one attempt", async context => {
  for (const invites of [false, true]) for (const status of [201, 202, 204, 206, 301, 400, 403, 404, 429, 503]) for (const code of [50013, PRIVATE]) {
    const f = fixture(context, invites ? invitesPath : guildPath, async () => status === 204 ? new Response(null, { status }) : new Response(JSON.stringify({ code, message: PRIVATE, retry_after: 0.001 }), { status }))
    await assert.rejects(invites ? f.client.listGuildSecurityInvites(GUILD) : f.client.getGuildSecurityEvidence(GUILD), error => { noPrivate(error); if (error instanceof DiscordApiError) { assert.equal(error.code, code === 50013 ? 50013 : undefined); assert.equal(error.route, invites ? "/guilds/{guild.id}/invites" : "/guilds/{guild.id}") }; return true })
    assert.equal(f.calls(), 1)
  }
})

test("guild security transports enforce decoded-byte limits and reject malformed successful JSON", async context => {
  for (const invites of [false, true]) {
    const prefix = invites ? '[{"code":"code","padding":"' : `{"id":"${GUILD}","owner_id":"${OWNER}","padding":"`, suffix = invites ? '"}]' : '"}', maximum = invites ? 8_388_608 : 262_144
    let text = prefix + "x".repeat(maximum - Buffer.byteLength(prefix + suffix)) + suffix
    const f = fixture(context, invites ? invitesPath : guildPath, async () => new Response(text))
    const invoke = () => invites ? f.client.listGuildSecurityInvites(GUILD) : f.client.getGuildSecurityEvidence(GUILD)
    assert.ok(await invoke()); text += " "; await assert.rejects(invoke(), /local response bound/u)
    for (const malformed of ["", "{bad", "null", invites ? "{}" : "[]"]) { text = malformed; await assert.rejects(invoke(), noPrivate) }
  }
})

test("guild security transports preserve captured native cancellation before and after provider reads", async context => {
  let callbacks = 0
  for (const invites of [false, true]) {
    const early = new AbortController(); early.abort(new Proxy({}, { get() { callbacks++; throw new Error(PRIVATE) } }))
    const f = fixture(context, invites ? invitesPath : guildPath, async () => response(invites ? [] : guild()))
    await assert.rejects(invites ? f.client.listGuildSecurityInvites(GUILD, { signal: early.signal }) : f.client.getGuildSecurityEvidence(GUILD, { signal: early.signal }), noPrivate); assert.equal(f.calls(), 0)
    const late = new AbortController(), options = { signal: late.signal }, delayed = fixture(context, invites ? invitesPath : guildPath, async () => {
      const raw = response(invites ? [] : guild()); Object.defineProperty(raw, "text", { value: async () => { options.signal = new AbortController().signal; Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } }); late.abort(new Proxy({}, { get() { callbacks++; throw new Error(PRIVATE) } })); return JSON.stringify(invites ? [] : guild()) } }); return raw
    })
    await assert.rejects(invites ? delayed.client.listGuildSecurityInvites(GUILD, options) : delayed.client.getGuildSecurityEvidence(GUILD, options), noPrivate); assert.equal(delayed.calls(), 1)
  }
  assert.equal(callbacks, 0)
})

test("existing role-count read preserves sparse omission and explicit zero instead of manufacturing holder evidence", async context => {
  const f = fixture(context, `/api/v10/guilds/${GUILD}/roles/member-counts`, async () => response({ [ROLE]: 0 }))
  assert.deepEqual(await f.client.getGuildRoleMemberCounts(GUILD), { [ROLE]: 0 })
  assert.equal(f.calls(), 1)
})

test("guild security requests isolate native request dictionaries from inherited body controls", async context => {
  let callbacks = 0
  for (const invites of [false, true]) {
    const raw = response(invites ? [] : guild())
    const f = fixture(context, invites ? invitesPath : guildPath, async (_input, init) => { assert.equal(Object.getPrototypeOf(init), null); return raw })
    const before = Object.getOwnPropertyDescriptor(Object.prototype, "body")
    try {
      Object.defineProperty(Object.prototype, "body", { configurable: true, get() { callbacks++; return undefined } })
      assert.ok(await (invites ? f.client.listGuildSecurityInvites(GUILD) : f.client.getGuildSecurityEvidence(GUILD)))
    } finally { if (before) Object.defineProperty(Object.prototype, "body", before); else Reflect.deleteProperty(Object.prototype, "body") }
  }
  assert.equal(callbacks, 0)
})

test("guild security invite evidence rejects contradictory grant aliases without inventing omitted roles", () => {
  assert.throws(() => native!.projectGuildSecurityInvites([{ ...invite(), roles: [], role_ids: [ROLE] }], GUILD), noPrivate)
  assert.deepEqual(native!.projectGuildSecurityInvites([{ ...invite(), role_ids: [ROLE] }], GUILD)[0]!.roleIds, [ROLE])
  assert.equal(native!.projectGuildSecurityInvites([{ code: "alias-only", role_ids: [ROLE] }], GUILD)[0]!.roleIds, null)
})

test("guild security reads reject duplicate JSON fields instead of accepting the last authority value", async context => {
  for (const invites of [false, true]) {
    const text = invites ? '[{"code":"code","max_age":0,"max_age":3600}]' : `{"id":"${GUILD}","owner_id":"${OWNER}","verification_level":0,"verification_level":2}`
    const f = fixture(context, invites ? invitesPath : guildPath, async () => new Response(text))
    await assert.rejects(invites ? f.client.listGuildSecurityInvites(GUILD) : f.client.getGuildSecurityEvidence(GUILD), noPrivate)
    assert.equal(f.calls(), 1)
  }
})
