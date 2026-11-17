import assert from "node:assert/strict"
import test from "node:test"
import { DiscordApiError } from "../src/errors.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { MemberVoiceService } from "../src/member-voice-service.js"
import type { OperationReceipt, OperationStore } from "../src/operation-store.js"
import type { ActivityEntry } from "../src/activity-log.js"

const APP = "100", BOT = "200", GUILD = "300", CHANNEL = "400", OWNER = "600", ROLE = "700"
const ALL = DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.CONNECT | DISCORD_PERMISSIONS.MUTE_MEMBERS | DISCORD_PERMISSIONS.REQUEST_TO_SPEAK
async function backend() { const module = await import("../src/stage-self-service.js").catch(() => null); assert.ok(module?.StageSelfService, "contained self Stage backend must exist"); return module }
function voice() { return { guild_id: GUILD, channel_id: CHANNEL, user_id: BOT, session_id: "private-session", mute: false, deaf: false, self_mute: true, self_deaf: false, self_video: false, self_stream: null, suppress: true, request_to_speak_timestamp: null as string | null, future: { private: "private-unknown" } } }
function future() { return new Date(Date.now() + 60_000).toISOString().replace("Z", "123456Z") }
function request(selection: { suppressed?: boolean; requestToSpeakTimestamp?: string | null } = { suppressed: false }) { return { action: "set-state" as const, guildId: GUILD, channelId: CHANNEL, ...selection, auditReason: "private-reviewed-reason", operationKey: "self-stage-operation" } }
async function fixture() {
  const module = await backend(), events: string[] = [], activities: ActivityEntry[] = []
  const state = { voice: voice() as any, app: { id: APP, name: "private-app", description: "", bot: { id: BOT, bot: true } } as any,
    guild: { id: GUILD, owner_id: OWNER } as any,
    channel: { id: CHANNEL, guild_id: GUILD, type: 13, name: "Stage label", parent_id: null, flags: 0, permission_overwrites: [] } as any,
    parent: null as any, bot: { user: { id: BOT, bot: true, username: "private-profile" }, roles: [ROLE], pending: false, communication_disabled_until: null } as any,
    roles: [{ id: GUILD, name: "@everyone", position: 0, managed: false, permissions: "0" }, { id: ROLE, name: "private-role", position: 1, managed: false, permissions: ALL.toString() }] as any[],
    allowRead: true, allowWrite: true, writes: 0, writeError: undefined as unknown, afterPending: undefined as (() => void | Promise<void>) | undefined,
  }
  const receipts = new Map<string, OperationReceipt>()
  const store: OperationStore = {
    async get(kind, key) { events.push("receipt:get"); return receipts.get(`${kind}:${key}`) },
    async reserve(row) { events.push("receipt:reserve"); const key = `${row.kind}:${row.operationKeyHash}`, old = receipts.get(key); if (old) return { created: false, receipt: old }; receipts.set(key, row); return { created: true, receipt: row } },
    async finish(row) { events.push(`receipt:${row.status}`); receipts.set(`${row.kind}:${row.operationKeyHash}`, row) },
  }
  const activityStore = { async append(entry: ActivityEntry) { events.push(`audit:${entry.status}`); activities.push(entry); if (entry.status === "pending") await state.afterPending?.() }, async list() { return { entries: activities, file: "/memory", skippedLines: 0 } } }
  const policy = { assertStageSelfAuditable() { if (!state.allowRead) throw new Error("private-read-policy") }, assertStageSelfChangeable() { if (!state.allowWrite) throw new Error("private-write-policy") } }
  const client = {
    async getCurrentApplication() { events.push("application"); return state.app as never },
    async getCurrentUser() { events.push("user"); return { id: BOT, bot: true } as never },
    async getGuild() { events.push("guild"); return state.guild as never },
    async getGuildMember(_guild: string, user: string) { events.push(`member:${user}`); assert.equal(user, BOT); return state.bot as never },
    async getGuildRoles() { events.push("roles"); return state.roles as never },
    async getChannel(id: string) { events.push(`channel:${id}`); return (id === CHANNEL ? state.channel : state.parent) as never },
    async getCurrentStageVoiceState() { events.push("voice"); return state.voice },
    async setCurrentStageState(_guild: string, input: { channelId: string; suppressed?: boolean; requestToSpeakTimestamp?: string | null }) { events.push("write"); state.writes++; if (state.writeError) throw state.writeError; assert.equal(input.channelId, CHANNEL); if (Object.hasOwn(input, "suppressed")) state.voice.suppress = input.suppressed; if (Object.hasOwn(input, "requestToSpeakTimestamp")) state.voice.request_to_speak_timestamp = input.requestToSpeakTimestamp },
  }
  const key = new Uint8Array(32).fill(7)
  function service(options: Partial<import("../src/stage-self-service.js").StageSelfServiceOptions> = {}) { return new module.StageSelfService({ client, policy, activityStore, operationStore: store, expectedApplicationId: APP, expectedBotId: BOT, planKey: key, randomId: () => "activity-stage-self", ...options }) }
  return { module, service, client, policy, activityStore, state, events, receipts, store, activities, key }
}

test("self Stage audit has independent per-action permission eligibility and no caller user target", async () => {
  const f = await fixture(); f.state.roles[1].permissions = (DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.CONNECT).toString()
  const audit = await f.service().audit(APP, BOT, { guildId: GUILD, channelId: CHANNEL })
  assert.equal(audit.member.id, BOT); assert.equal(audit.canChange.suppress.allowed, true); assert.equal(audit.canChange.clearRequest.allowed, true)
  assert.equal(audit.canChange.unsuppress.reason, "missing-mute-members"); assert.equal(audit.canChange.setRequest.reason, "missing-request-to-speak")
  assert.doesNotMatch(JSON.stringify(audit), /private-session|private-profile|private-unknown|private-app|session_id|rawRemainder|requestTimestampCanonical/)
  f.state.allowRead = false; f.events.length = 0
  await assert.rejects(f.service().audit(APP, BOT, { guildId: GUILD, channelId: CHANNEL })); assert.deepEqual(f.events, [])
})

test("self Stage sparse and compound desired selection dispatch once and keep exact nanos", async () => {
  for (const selection of [{ suppressed: false }, { requestToSpeakTimestamp: future() }, { suppressed: false, requestToSpeakTimestamp: future() }, { requestToSpeakTimestamp: null }]) {
    const f = await fixture(); if (selection.requestToSpeakTimestamp === null) f.state.voice.request_to_speak_timestamp = "2020-01-01T00:00:00.000000001Z"
    const service = f.service(), input = request(selection), plan = await service.plan(APP, BOT, input)
    assert.equal(plan.writeRequired, true); assert.deepEqual(plan.selectedFields, Object.keys(selection))
    const result = await service.execute(APP, BOT, input, plan.digest)
    assert.equal(result.status, "completed"); assert.equal(result.responseMatched, true); assert.equal(result.userId, BOT); assert.equal(f.state.writes, 1)
    assert.deepEqual(result.requested, plan.requested); assert.equal(f.events.filter(x => x === "application").length, 3)
    assert.doesNotMatch(JSON.stringify(f.activities), /private-session|private-reviewed|private-profile|session_id|requestToSpeakTimestamp|auditReason|2020-/)
    const selected = f.activities[0] as any
    assert.equal(selected.requestedSelfSuppressed, selection.suppressed ?? null)
    assert.equal(selected.requestTimestampAction, !Object.hasOwn(selection, "requestToSpeakTimestamp") ? "preserve" : selection.requestToSpeakTimestamp === null ? "clear" : "set")
    assert.equal(selected.requestTimestampHash === null, !selection.requestToSpeakTimestamp)
  }
})

test("self Stage noops require all selected values equal and have no records or response", async () => {
  for (const selection of [{ suppressed: true }, { requestToSpeakTimestamp: null }, { suppressed: true, requestToSpeakTimestamp: null }]) {
    const f = await fixture(), service = f.service(), input = request(selection), plan = await service.plan(APP, BOT, input)
    assert.equal(plan.writeRequired, false)
    const result = await service.execute(APP, BOT, input, plan.digest)
    assert.equal(result.status, "already-current"); assert.equal(result.responseMatched, false); assert.equal(result.activityId, null)
    assert.equal(f.state.writes, 0); assert.equal(f.activities.length, 0); assert.equal(f.receipts.size, 0)
  }
})

test("self Stage conditional permission gates do not require unrelated other-member authority", async () => {
  for (const selection of [{ suppressed: true }, { requestToSpeakTimestamp: null }, { suppressed: false }, { requestToSpeakTimestamp: future() }]) {
    const f = await fixture(); f.state.roles[1].permissions = (DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.CONNECT).toString()
    const service = f.service(), input = request(selection)
    if (selection.suppressed === false || typeof selection.requestToSpeakTimestamp === "string") await assert.rejects(service.plan(APP, BOT, input))
    else assert.ok(await service.plan(APP, BOT, input))
  }
  const f = await fixture(); f.state.allowWrite = false
  assert.equal((await f.service().audit(APP, BOT, { guildId: GUILD, channelId: CHANNEL })).canChange.suppress.reason, "write-policy")
  const owner = await fixture(); owner.state.guild.owner_id = BOT
  assert.ok(await owner.service().plan(APP, BOT, request()))
})

test("self Stage request capture rejects unknown selectors getters proxies and coercible digests before reads", async () => {
  const f = await fixture(); let callbacks = 0
  for (const input of [request({}), { ...request(), userId: BOT }, { ...request(), suppressed: undefined }, { ...request(), requestToSpeakTimestamp: undefined }, Object.create(request()), Object.defineProperty({ ...request() }, "suppressed", { enumerable: true, get() { callbacks++; return false } }), new Proxy(request(), { getPrototypeOf() { callbacks++; return Object.prototype } }), { ...request(), guildId: "0300" }, { ...request(), requestToSpeakTimestamp: "2026-02-31T00:00:00Z" }]) await assert.rejects(f.service().plan(APP, BOT, input as never))
  assert.throws(() => f.service().execute(APP, BOT, request(), { toString() { callbacks++; return "hmac-sha256:" + "a".repeat(64) } } as never))
  await assert.rejects(f.service().plan(APP, BOT, request(), Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })))
  assert.equal(callbacks, 0); assert.deepEqual(f.events, [])
})

test("self Stage sampled and final native deadline refuse stale intent without rebasing or horizon", async () => {
  const f = await fixture(); await assert.rejects(f.service().plan(APP, BOT, request({ requestToSpeakTimestamp: "2000-01-01T00:00:00Z" })))
  assert.ok(await f.service().plan(APP, BOT, request({ requestToSpeakTimestamp: "9999-12-31T23:59:59.999999999Z" })))
  const g = await fixture(), service = g.service(), until = new Date(Date.now() + 60_000).toISOString(), input = request({ requestToSpeakTimestamp: until }), plan = await service.plan(APP, BOT, input)
  let reads = 0
  const get = g.store.get.bind(g.store)
  g.store.get = async (kind, key) => { const row = await get(kind, key); if (g.activities.some(x => x.status === "pending") && ++reads === 2) await new Promise(resolve => setTimeout(resolve, 15)); return row }
  const futureClock = g.service({ clock: () => new Date(Date.now() + 120_000) })
  await assert.rejects(futureClock.execute(APP, BOT, input, plan.digest)); assert.equal(g.state.writes, 0)
})

test("self Stage private full-state witnesses invalidate postpending drift before dispatch", async () => {
  for (const mode of ["session", "unknown", "flags", "unselected", "identity", "role", "parent", "pending", "timeout"] as const) {
    const f = await fixture(); f.state.channel.parent_id = "900"; f.state.parent = { ...f.state.channel, id: "900", type: 4, parent_id: null }
    f.state.afterPending = () => { if (mode === "session") f.state.voice.session_id = "new-session"; if (mode === "unknown") f.state.voice.future.private = "changed"; if (mode === "flags") f.state.voice.self_mute = false; if (mode === "unselected") f.state.voice.request_to_speak_timestamp = "2020-01-01T00:00:00Z"; if (mode === "identity") f.state.app.id = "999"; if (mode === "role") f.state.roles[1].permissions = "0"; if (mode === "parent") f.state.parent.name = "new-parent"; if (mode === "pending") f.state.bot.pending = true; if (mode === "timeout") f.state.bot.communication_disabled_until = future() }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest), mode); assert.equal(f.state.writes, 0, mode)
  }
})

test("self Stage every malformed ACK collateral or postack provider error remains uncertain with no ACK rescue", async () => {
  for (const mode of ["ack", "session", "suppressed", "request", "flags", "unknown", "403", "404"] as const) {
    const f = await fixture(), write = f.client.setCurrentStageState.bind(f.client), get = f.client.getCurrentStageVoiceState.bind(f.client)
    f.client.setCurrentStageState = async (...args) => { await write(...args); if (mode === "ack") return null as never }
    f.client.getCurrentStageVoiceState = async () => { if (f.state.writes) { if (mode === "403" || mode === "404") throw new DiscordApiError({ method: "GET", route: "/private", status: Number(mode), message: "private-provider" }); if (mode === "session") f.state.voice.session_id = "changed"; if (mode === "suppressed") f.state.voice.suppress = true; if (mode === "request") f.state.voice.request_to_speak_timestamp = "2020-01-01T00:00:00Z"; if (mode === "flags") f.state.voice.self_deaf = true; if (mode === "unknown") f.state.voice.future.private = "changed" }; return get() }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest), error => { assert.equal((error as any).result.status, "uncertain"); assert.equal((error as Error).cause, undefined); assert.doesNotMatch(JSON.stringify(error), /private-/); return true })
    assert.equal(f.state.writes, 1); assert.equal(f.events.filter(x => x === "voice").length, mode === "ack" ? 3 : mode === "403" || mode === "404" ? 3 : 4)
  }
})

test("self Stage reserve FIRST LAST audit and completion ownership never overwrite unproven rows", async () => {
  for (const mode of ["reserve", "first", "last", "audit", "completion"] as const) {
    const f = await fixture(), get = f.store.get.bind(f.store), reserve = f.store.reserve.bind(f.store); let reads = 0, callbacks = 0
    if (mode === "reserve") f.store.reserve = async row => { const out = await reserve(row); return { ...out, receipt: { ...out.receipt, guildId: "999" } } }
    f.state.afterPending = () => { if (mode === "audit") { const [key, row] = [...f.receipts][0]!; f.receipts.set(key, { ...row, activityId: "foreign" }); throw new Error("private-audit") } }
    f.store.get = async (kind, hash) => { const row = await get(kind, hash); if (mode === "completion" && f.state.writes) throw new Error("private-store"); if (f.activities.some(x => x.status === "pending") && ++reads === (mode === "first" ? 1 : 2)) { if (mode === "first" || mode === "last") { const bad = { ...row!, activityId: "foreign" }; f.receipts.set(`${kind}:${hash}`, bad); return new Proxy(bad, { ownKeys() { callbacks++; return [] } }) } }; return row }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest)); assert.equal(callbacks, 0)
    assert.equal(f.events.some(x => /receipt:(failed|uncertain|completed)/u.test(x)), false, mode)
    assert.equal(f.state.writes, mode === "completion" ? 1 : 0)
  }
})

test("self Stage ordinary audit-failure cleanup proves own receipt and categories stay private", async () => {
  for (const status of [403, 408, 429, 503]) {
    const f = await fixture(); f.state.writeError = new DiscordApiError({ method: "PATCH", route: "/private", status, message: "private-provider" })
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest), e => { assert.equal((e as any).result.status, status === 403 ? "failed" : "uncertain"); return true }); assert.equal(f.state.writes, 1)
  }
  const f = await fixture(); f.state.afterPending = () => { throw new Error("private-audit") }
  const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
  await assert.rejects(service.execute(APP, BOT, input, plan.digest), e => { assert.equal((e as any).result.status, "blocked-audit-failed"); return true }); assert.equal(f.events.includes("receipt:failed"), true)
})

test("self Stage native LAST abort and private copied key keep the last dispatch window pure", async () => {
  for (const mode of ["abort", "caller"] as const) {
    const f = await fixture(), controller = new AbortController(), input = request(); let last = false, clockAfterLast = 0, reads = 0
    const service = f.service({ clock: () => { if (last && !f.state.writes) clockAfterLast++; return new Date() } }), plan = await service.plan(APP, BOT, input)
    f.key.fill(3); assert.equal((await service.plan(APP, BOT, input)).digest, plan.digest)
    const get = f.store.get.bind(f.store)
    f.store.get = async (kind, hash) => { const row = await get(kind, hash); if (f.activities.some(x => x.status === "pending") && ++reads === 2) { last = true; if (mode === "abort") controller.abort(new Proxy(new Error("private"), { getPrototypeOf() { throw new Error("callback") } })); else { input.suppressed = true; input.channelId = "999" } }; return row }
    if (mode === "abort") await assert.rejects(service.execute(APP, BOT, input, plan.digest, { signal: controller.signal }))
    else { assert.equal((await service.execute(APP, BOT, input, plan.digest)).requested.suppressed, false); assert.equal(clockAfterLast, 0) }
    assert.equal(f.state.writes, mode === "abort" ? 0 : 1)
  }
})

test("self Stage uncertain outcomes share the old same-member voice quarantine", async () => {
  const f = await fixture(); f.state.writeError = new DiscordApiError({ method: "PATCH", route: "/private", status: 429, message: "private" })
  const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
  await assert.rejects(service.execute(APP, BOT, input, plan.digest))
  const legacy = new MemberVoiceService({ activityStore: f.activityStore, client: { ...f.client, getGuildVoiceState: async () => { throw new Error("unexpected provider") }, modifyGuildMemberVoice: async () => { throw new Error("unexpected write") } }, operationStore: f.store, policy: f.policy as never })
  f.events.length = 0
  await assert.rejects(legacy.execute(APP, BOT, { action: "set-server-mute", enabled: true, guildId: GUILD, userId: BOT, auditReason: "review", operationKey: "legacy-after-self" }, plan.digest), e => { assert.equal((e as any).result.status, "blocked-prior-uncertain"); return true })
  assert.deepEqual(f.events, [])
})

test("self Stage native deadline expires during LAST while postack exact readback may naturally be past", async () => {
  for (const mode of ["expire-last", "past-readback"] as const) {
    const f = await fixture(), sample = Date.now(), until = new Date(sample + 120).toISOString(), input = request({ requestToSpeakTimestamp: until })
    const service = f.service({ clock: () => new Date(sample) }), plan = await service.plan(APP, BOT, input)
    let reads = 0, lastReached = false
    const get = f.store.get.bind(f.store), write = f.client.setCurrentStageState.bind(f.client)
    if (mode === "expire-last") f.store.get = async (kind, hash) => { const row = await get(kind, hash); if (f.activities.some(x => x.status === "pending") && ++reads === 2) { lastReached = true; await new Promise(resolve => setTimeout(resolve, Math.max(1, sample + 145 - Date.now()))) }; return row }
    else f.client.setCurrentStageState = async (...args) => { await write(...args); await new Promise(resolve => setTimeout(resolve, Math.max(1, sample + 145 - Date.now()))) }
    if (mode === "expire-last") { await assert.rejects(service.execute(APP, BOT, input, plan.digest)); assert.equal(lastReached, true); assert.equal(f.state.writes, 0) }
    else { const result = await service.execute(APP, BOT, input, plan.digest); assert.equal(result.status, "completed"); assert.equal(f.state.writes, 1); assert.ok(Date.now() > Date.parse(until)) }
  }
})

test("self Stage complete provider capture and private cancellation refuse zero caller callbacks", async () => {
  for (const mode of ["roles", "member", "voice", "channel", "original-cancel"] as const) {
    const f = await fixture(), controller = new AbortController(); let callbacks = 0
    if (mode === "roles") Object.defineProperty(f.state.roles[1], "permissions", { enumerable: true, get() { callbacks++; return ALL.toString() } })
    if (mode === "member") f.state.bot.user = Object.create(f.state.bot.user)
    if (mode === "voice") f.state.voice = new Proxy(f.state.voice, { ownKeys() { callbacks++; return [] } })
    if (mode === "channel") Object.defineProperty(f.state.channel, "flags", { enumerable: true, get() { callbacks++; return 0 } })
    if (mode === "original-cancel") f.client.getCurrentApplication = async (...args: unknown[]) => { const options = args[0] as import("../src/types.js").RequestOptions; assert.notEqual(options.signal, controller.signal); assert.equal(Reflect.set(options, "signal", new AbortController().signal), false); Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } }); controller.abort(new Proxy(new Error("private-reason"), { getPrototypeOf() { callbacks++; return Error.prototype } })); return f.state.app as never }
    await assert.rejects(f.service().plan(APP, BOT, request(), { signal: controller.signal }), error => { assert.equal((error as Error).cause, undefined); assert.doesNotMatch(String(error), /private-reason/); return true })
    assert.equal(callbacks, 0, mode); assert.equal(f.state.writes, 0)
  }
})

test("self Stage lossless equivalent offsets match but one nanosecond and unselected collateral do not", async () => {
  for (const mode of ["equivalent", "nanosecond", "unselected-suppression"] as const) {
    const f = await fixture(), input = request({ requestToSpeakTimestamp: "9999-01-01T01:00:00.123456789+01:00" }), service = f.service(), plan = await service.plan(APP, BOT, input)
    const write = f.client.setCurrentStageState.bind(f.client)
    f.client.setCurrentStageState = async (...args) => { await write(...args); f.state.voice.request_to_speak_timestamp = mode === "nanosecond" ? "9999-01-01T00:00:00.123456790Z" : "9999-01-01T01:00:00.123456789+01:00"; if (mode === "unselected-suppression") f.state.voice.suppress = false }
    if (mode === "equivalent") assert.equal((await service.execute(APP, BOT, input, plan.digest)).status, "completed")
    else await assert.rejects(service.execute(APP, BOT, input, plan.digest), e => { assert.equal((e as any).result.status, "uncertain"); return true })
    assert.equal(f.state.writes, 1)
  }
})

test("self Stage foreign early-gate cleanup and returned partial reservations cannot adopt ownership", async () => {
  for (const mode of ["early-policy", "early-abort", "partial-reserve"] as const) {
    const f = await fixture(), controller = new AbortController(), reserve = f.store.reserve.bind(f.store)
    if (mode === "partial-reserve") f.store.reserve = async row => { const out = await reserve(row); const changed = { ...out.receipt } as Partial<OperationReceipt>; delete changed.timestamp; return { ...out, receipt: changed as OperationReceipt } }
    else f.state.afterPending = () => { const [key, row] = [...f.receipts][0]!; f.receipts.set(key, { ...row, activityId: "foreign" }); if (mode === "early-policy") f.state.allowWrite = false; else controller.abort() }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest, { signal: controller.signal }), e => { assert.equal((e as any).result.status, "uncertain"); return true })
    assert.equal(f.state.writes, 0); assert.equal(f.events.some(x => /receipt:(failed|uncertain|completed)/u.test(x)), false)
  }
})

test("self Stage configured pins and own full bot membership are mandatory before self voice reads", async () => {
  for (const mode of ["app-pin", "bot-pin", "member-foreign", "pending-omitted", "timeout-omitted", "unknown-bits", "parent-type", "guild-owner"] as const) {
    const f = await fixture()
    if (mode === "app-pin") f.state.app.id = "999"
    if (mode === "bot-pin") f.state.app.bot.id = "999"
    if (mode === "member-foreign") f.state.bot.guild_id = "999"
    if (mode === "pending-omitted") delete f.state.bot.pending
    if (mode === "timeout-omitted") delete f.state.bot.communication_disabled_until
    if (mode === "unknown-bits") f.state.roles[1].permissions = (ALL | 1n << 63n).toString()
    if (mode === "parent-type") { f.state.channel.parent_id = "900"; f.state.parent = { ...f.state.channel, id: "900", parent_id: null } }
    if (mode === "guild-owner") delete f.state.guild.owner_id
    await assert.rejects(f.service().audit(APP, BOT, { guildId: GUILD, channelId: CHANNEL }), mode); assert.equal(f.events.includes("voice"), false, mode)
  }
  const f = await fixture(); await assert.rejects(f.service({ expectedApplicationId: undefined } as never).audit(APP, BOT, { guildId: GUILD, channelId: CHANNEL })); assert.deepEqual(f.events, [])
})

test("self Stage terminal record failures retain the unchanged standard completion boundary", async () => {
  for (const mode of ["finish-before", "finish-after", "audit"] as const) {
    const f = await fixture(), finish = f.store.finish.bind(f.store), append = f.activityStore.append.bind(f.activityStore)
    if (mode !== "audit") f.store.finish = async row => { if (mode === "finish-after") await finish(row); throw new Error("private-store") }
    else f.activityStore.append = async entry => { if (entry.status === "completed") throw new Error("private-audit"); return append(entry) }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest), e => { assert.equal((e as any).result.status, mode === "audit" ? "completed-audit-failed" : "completed-operation-record-failed"); assert.equal((e as Error).cause, undefined); return true })
    assert.equal(f.state.writes, 1); assert.equal([...f.receipts.values()][0]?.status, mode === "finish-before" ? "pending" : "completed")
  }
})
