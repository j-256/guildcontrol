import assert from "node:assert/strict"
import test from "node:test"
import { MemberVoiceService } from "../src/member-voice-service.js"
import { DiscordApiError } from "../src/errors.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import type { OperationReceipt, OperationStore } from "../src/operation-store.js"
import type { ActivityEntry } from "../src/activity-log.js"

const APP = "100", BOT = "200", GUILD = "300", CHANNEL = "400", TARGET = "500", OWNER = "600", BOT_ROLE = "700", TARGET_ROLE = "800"
async function backend() {
  const module = await import("../src/stage-participant-service.js").catch(() => null)
  assert.ok(module?.StageParticipantService, "contained Stage participant backend must exist")
  return module
}
function voice() { return { guild_id: GUILD, channel_id: CHANNEL, user_id: TARGET, session_id: "private-session", mute: false, deaf: false, self_mute: true, self_deaf: false, self_video: false, self_stream: null, suppress: true, request_to_speak_timestamp: null as string | null, future: { private: "private-unknown" } } }
function request(suppressed = false) { return { action: "set-suppressed" as const, guildId: GUILD, channelId: CHANNEL, userId: TARGET, suppressed, auditReason: "private-reviewed-reason", operationKey: "stage-participant-operation" } }
async function fixture() {
  const module = await backend(), events: string[] = [], activities: ActivityEntry[] = []
  const state = { voice: voice() as unknown, app: { id: APP, name: "private-app", description: "", bot: { id: BOT, bot: true, username: "private-bot" } } as unknown,
    guild: { id: GUILD, owner_id: OWNER } as unknown,
    channel: { id: CHANNEL, guild_id: GUILD, type: 13, name: "Stage label", parent_id: null, flags: 0, permission_overwrites: [] } as unknown,
    parent: null as unknown,
    bot: { user: { id: BOT, bot: true, username: "private-bot" }, roles: [BOT_ROLE], pending: false, communication_disabled_until: null } as unknown,
    target: { user: { id: TARGET, bot: false as boolean | undefined, username: "private-member" }, roles: [TARGET_ROLE], pending: false, communication_disabled_until: null } as unknown,
    roles: [{ id: GUILD, name: "@everyone", position: 0, managed: false, permissions: "0" }, { id: BOT_ROLE, name: "private-role", position: 10, managed: false, permissions: (DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.CONNECT | DISCORD_PERMISSIONS.MUTE_MEMBERS).toString() }, { id: TARGET_ROLE, name: "private-target-role", position: 1, managed: false, permissions: "0" }] as unknown,
    allowRead: true, allowWrite: true, writes: 0, writeError: undefined as unknown, afterPending: undefined as (() => void | Promise<void>) | undefined,
  }
  const receipts = new Map<string, OperationReceipt>()
  const store: OperationStore = {
    async get(kind, key) { events.push("receipt:get"); return receipts.get(`${kind}:${key}`) },
    async reserve(receipt) { events.push("receipt:reserve"); const key = `${receipt.kind}:${receipt.operationKeyHash}`, old = receipts.get(key); if (old) return { created: false, receipt: old }; receipts.set(key, receipt); return { created: true, receipt } },
    async finish(receipt) { events.push(`receipt:${receipt.status}`); receipts.set(`${receipt.kind}:${receipt.operationKeyHash}`, receipt) },
  }
  const activityStore = { async append(entry: ActivityEntry) { events.push(`audit:${entry.status}`); activities.push(entry); if (entry.status === "pending") await state.afterPending?.() }, async list() { return { entries: activities, file: "/memory", skippedLines: 0 } } }
  const policy = { assertStageParticipantAuditable() { if (!state.allowRead) throw new Error("private-read-policy") }, assertStageParticipantChangeable() { if (!state.allowWrite) throw new Error("private-write-policy") } }
  const client = {
    async getCurrentApplication() { events.push("application"); return state.app as never },
    async getCurrentUser() { events.push("user"); return { id: BOT, bot: true, username: "private-bot" } },
    async getGuild() { events.push("guild"); return state.guild as never },
    async getGuildMember(_guild: string, user: string) { events.push(`member:${user}`); return (user === BOT ? state.bot : state.target) as never },
    async getGuildRoles() { events.push("roles"); return state.roles as never },
    async getChannel(id: string) { events.push(`channel:${id}`); return (id === CHANNEL ? state.channel : state.parent) as never },
    async getStageParticipantVoiceState() { events.push("voice"); return state.voice },
    async setStageParticipantSuppressed(_guild: string, _user: string, input: { channelId: string; suppressed: boolean }) {
      events.push("write"); state.writes++; if (state.writeError) throw state.writeError
      const current = state.voice as ReturnType<typeof voice>; current.suppress = input.suppressed
      if (input.suppressed) current.request_to_speak_timestamp = null
      else if ((state.target as any).user.bot !== true) current.request_to_speak_timestamp = new Date().toISOString()
    },
  }
  const key = new Uint8Array(32).fill(7)
  function service(options: Partial<import("../src/stage-participant-service.js").StageParticipantServiceOptions> = {}) { return new module.StageParticipantService({ client, policy, activityStore, operationStore: store, expectedApplicationId: APP, expectedBotId: BOT, planKey: key, randomId: () => "activity-stage", ...options }) }
  return { module, service, client, policy, activityStore, state, events, receipts, store, activities, key }
}

test("Stage participant audit uses exact finite REST evidence and honest read-only canChange", async () => {
  const f = await fixture(); f.state.allowWrite = false
  const result = await f.service().audit(APP, BOT, { guildId: GUILD, channelId: CHANNEL, userId: TARGET })
  assert.equal(result.canChange.allowed, false)
  assert.equal(result.state.suppressed, true)
  assert.deepEqual(result.member.bot, { state: "reported", value: false })
  assert.equal(result.state.sessionObserved, true)
  assert.equal(result.reviewReasonSentToDiscord, false)
  assert.doesNotMatch(JSON.stringify(result), /private-app|private-session|private-member|private-unknown|session_id|rawRemainder|requestTimestampCanonical/)
  assert.equal(f.state.writes, 0); assert.equal(f.activities.length, 0)
  f.state.allowRead = false; f.events.length = 0
  await assert.rejects(f.service().audit(APP, BOT, { guildId: GUILD, channelId: CHANNEL, userId: TARGET }))
  assert.deepEqual(f.events, [])
})

test("Stage participant change performs one204-backed PATCH without bot voice joining or reason header", async () => {
  const f = await fixture(), service = f.service(), input = request(false)
  const plan = await service.plan(APP, BOT, input)
  assert.equal(plan.writeRequired, true); assert.equal(plan.requestedSuppressed, false)
  const result = await service.execute(APP, BOT, input, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(result.responseMatched, true); assert.equal(result.readbackMatched, true)
  assert.equal(result.observed.suppressed, false); assert.equal(result.reviewReasonSentToDiscord, false)
  assert.equal(f.state.writes, 1); assert.equal(f.events.filter(x => x === "application").length, 3)
  assert.doesNotMatch(JSON.stringify(f.activities), /private-|session|requestToSpeak|timestampCanonical|auditReason|role/)
  assert.doesNotMatch(JSON.stringify(result), /private-app|private-session|private-member|private-unknown|session_id|rawRemainder/)
})

test("Stage participant noop is only suppressedtrue plus null request and creates no records", async () => {
  const f = await fixture(), service = f.service(), input = request(true), plan = await service.plan(APP, BOT, input)
  assert.equal(plan.status, "already-current")
  const result = await service.execute(APP, BOT, input, plan.digest)
  assert.equal(result.status, "already-current"); assert.equal(result.responseMatched, false)
  assert.equal(f.state.writes, 0); assert.equal(f.activities.length, 0); assert.equal(f.receipts.size, 0)
  for (const kind of [false, undefined]) {
    const g = await fixture(); (g.state.target as any).user.bot = kind; if (kind === undefined) delete (g.state.target as any).user.bot
    const raw = g.state.voice as ReturnType<typeof voice>; raw.suppress = false; raw.request_to_speak_timestamp = new Date().toISOString()
    const next = g.service(), input = request(false), plan = await next.plan(APP, BOT, input)
    assert.equal(plan.writeRequired, true)
    assert.equal((await next.execute(APP, BOT, input, plan.digest)).status, "completed"); assert.equal(g.state.writes, 1)
  }
})

test("Stage participant exact request and options refuse callbacks and self before providers", async () => {
  const f = await fixture(); let callbacks = 0
  for (const value of [{ ...request(), userId: BOT }, { ...request(), userId: "0500" }, { ...request(), suppressed: null }, Object.create(request()), Object.defineProperty({ ...request() }, "suppressed", { enumerable: true, get() { callbacks++; return true } }), new Proxy(request(), { getPrototypeOf() { callbacks++; return Object.prototype } })]) await assert.rejects(f.service().plan(APP, BOT, value as never))
  await assert.rejects(f.service().plan(APP, BOT, request(), Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })))
  assert.equal(callbacks, 0); assert.deepEqual(f.events, [])
})

test("Stage participant captures full typed roles parent and raw session before postpending review", async () => {
  for (const mode of ["session", "remainder", "flag", "authority", "role", "parent", "identity", "bot-kind"] as const) {
    const f = await fixture(); (f.state.channel as any).parent_id = "900"; f.state.parent = { id: "900", guild_id: GUILD, type: 4, name: "private-parent", parent_id: null, flags: 0, permission_overwrites: [] }
    f.state.afterPending = () => {
      const raw = f.state.voice as ReturnType<typeof voice>
      if (mode === "session") raw.session_id = "private-new-session"
      if (mode === "remainder") raw.future.private = "private-changed"
      if (mode === "flag") raw.self_mute = false
      if (mode === "authority") (f.state.roles as any[])[1].permissions = "0"
      if (mode === "role") (f.state.roles as any[])[2].position = 15
      if (mode === "parent") (f.state.parent as any).permission_overwrites = [{ id: GUILD, type: 0, allow: "0", deny: DISCORD_PERMISSIONS.CONNECT.toString() }]
      if (mode === "identity") (f.state.app as any).id = "999"
      if (mode === "bot-kind") (f.state.target as any).user.bot = true
    }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest), mode)
    assert.equal(f.state.writes, 0, mode)
  }
})

test("Stage participant mismatching or malformed readback is uncertain after one acknowledged write", async () => {
  for (const mode of ["session", "suppressed", "request", "remainder", "403", "invalid-ack"] as const) {
    const f = await fixture(), write = f.client.setStageParticipantSuppressed.bind(f.client), get = f.client.getStageParticipantVoiceState.bind(f.client)
    f.client.setStageParticipantSuppressed = async (...args) => { await write(...args); if (mode === "invalid-ack") return null as never }
    f.client.getStageParticipantVoiceState = async () => {
      if (f.state.writes) {
        if (mode === "403") throw new DiscordApiError({ method: "GET", route: "/private", status: 403, message: "private-provider" })
        const raw = f.state.voice as ReturnType<typeof voice>
        if (mode === "session") raw.session_id = "private-new-session"
        if (mode === "suppressed") raw.suppress = true
        if (mode === "request") raw.request_to_speak_timestamp = null
        if (mode === "remainder") raw.future.private = "changed"
      }
      return get()
    }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest), error => { assert.equal((error as any).result.status, "uncertain"); assert.equal((error as Error).cause, undefined); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-/); return true })
    assert.equal(f.state.writes, 1)
  }
})

test("Stage participant foreign audit or LAST evidence is never terminally overwritten", async () => {
  for (const mode of ["audit", "last", "throw", "proxy"] as const) {
    const f = await fixture(); let armed = false, reads = 0, callbacks = 0
    f.state.afterPending = () => {
      armed = true
      if (mode === "audit") { const [key, receipt] = [...f.receipts][0]!; f.receipts.set(key, { ...receipt, activityId: "foreign" }); throw new Error("private-audit") }
    }
    const get = f.store.get.bind(f.store)
    f.store.get = async (kind, hash) => {
      const row = await get(kind, hash)
      if (armed && ++reads >= 2) {
        if (mode === "last") return { ...row!, activityId: "foreign" }
        if (mode === "throw") throw new Error("private-store")
        if (mode === "proxy") return new Proxy(row!, { ownKeys() { callbacks++; return [] } })
      }
      return row
    }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest))
    assert.equal(f.state.writes, 0); assert.equal(callbacks, 0)
    assert.equal(f.events.some(x => x === "receipt:failed" || x === "receipt:uncertain"), false, mode)
  }
})

test("Stage participant uncertain write shares member voice quarantine", async () => {
  const f = await fixture(); f.state.writeError = new DiscordApiError({ method: "PATCH", route: "/private", status: 429, message: "private-provider" })
  const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
  await assert.rejects(service.execute(APP, BOT, input, plan.digest))
  const legacy = new MemberVoiceService({ activityStore: f.activityStore, client: { ...f.client, getGuildVoiceState: async () => { throw new Error("unexpected legacy provider") }, modifyGuildMemberVoice: async () => { throw new Error("unexpected legacy write") } }, operationStore: f.store, policy: f.policy as never })
  f.events.length = 0
  await assert.rejects(legacy.execute(APP, BOT, { action: "set-server-mute", enabled: true, guildId: GUILD, userId: TARGET, auditReason: "review", operationKey: "legacy-after-stage" }, plan.digest), error => { assert.equal((error as any).result.status, "blocked-prior-uncertain"); return true })
  assert.deepEqual(f.events, [])
})


test("Stage participant pending and optional bot kind remain observed rather than defaulted", async () => {
  const f = await fixture(); delete (f.state.bot as any).pending
  await assert.rejects(f.service().audit(APP, BOT, { guildId: GUILD, channelId: CHANNEL, userId: TARGET }))
  assert.equal(f.events.includes("voice"), false)
  const g = await fixture(); delete (g.state.target as any).pending; delete (g.state.target as any).user.bot
  const audit = await g.service().audit(APP, BOT, { guildId: GUILD, channelId: CHANNEL, userId: TARGET })
  assert.deepEqual(audit.member.bot, { state: "omitted" }); assert.equal(audit.canChange.reason, "pending-state-unavailable"); assert.equal(audit.canChange.allowed, false)
  await assert.rejects(g.service().plan(APP, BOT, request()))
  const h = await fixture(); (h.state.target as any).pending = null
  await assert.rejects(h.service().audit(APP, BOT, { guildId: GUILD, channelId: CHANNEL, userId: TARGET }))
})

test("Stage participant bot and unknown unsuppress use the reviewed timestamp alternatives", async () => {
  for (const kind of [true, false, undefined]) for (const reported of [true, false]) {
    const f = await fixture(); if (kind === undefined) delete (f.state.target as any).user.bot; else (f.state.target as any).user.bot = kind
    f.client.setStageParticipantSuppressed = async (_guild, _user, input) => { f.state.writes++; const current = f.state.voice as ReturnType<typeof voice>; current.suppress = input.suppressed; current.request_to_speak_timestamp = reported ? "2026-01-01T00:00:00.123456789Z" : null }
    const service = f.service(), input = request(false), plan = await service.plan(APP, BOT, input)
    const accepted = kind === undefined || kind === true && !reported || kind === false && reported
    if (!accepted) await assert.rejects(service.execute(APP, BOT, input, plan.digest), error => { assert.equal((error as any).result.status, "uncertain"); return true })
    else { const result = await service.execute(APP, BOT, input, plan.digest); assert.equal(result.status, "completed"); assert.equal(result.postconditionObserved.kindUnverified, kind === undefined); assert.equal(result.postconditionObserved.serverAssignedRequestTimeVerified, false) }
  }
})

test("Stage participant provider and options capture refuses accessors proxies and cancellation callbacks", async () => {
  for (const mode of ["role", "channel", "voice", "member", "signal", "original-abort"] as const) {
    const f = await fixture(); let callbacks = 0; const controller = new AbortController()
    if (mode === "role") Object.defineProperty((f.state.roles as any[])[1], "permissions", { enumerable: true, get() { callbacks++; return "0" } })
    if (mode === "channel") f.state.channel = new Proxy(f.state.channel as object, { ownKeys() { callbacks++; return [] } })
    if (mode === "voice") Object.defineProperty(f.state.voice, "suppress", { enumerable: true, get() { callbacks++; return false } })
    if (mode === "member") (f.state.target as any).user = Object.create((f.state.target as any).user)
    if (mode === "signal") Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } })
    if (mode === "original-abort") f.client.getCurrentApplication = async (options?: import("../src/types.js").RequestOptions) => { assert.notEqual(options?.signal, controller.signal); assert.equal(Reflect.set(options!, "signal", new AbortController().signal), false); Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return true } }); controller.abort(new Proxy(new Error("private-reason"), { getPrototypeOf() { callbacks++; return Error.prototype } })); return f.state.app as never }
    await assert.rejects(f.service().plan(APP, BOT, request(), { signal: controller.signal }), error => { assert.equal((error as Error).cause, undefined); assert.doesNotMatch(String(error), /private-reason/); return true })
    assert.equal(callbacks, 0, mode); assert.equal(f.state.writes, 0)
  }
})

test("Stage participant local owner admin hierarchy protection does not prevent an authorized audit", async () => {
  for (const mode of ["owner", "administrator", "hierarchy", "missing-mute-members", "pending-member", "write-policy"] as const) {
    const f = await fixture()
    if (mode === "owner") (f.state.guild as any).owner_id = TARGET
    if (mode === "administrator") (f.state.roles as any[])[2].permissions = DISCORD_PERMISSIONS.ADMINISTRATOR.toString()
    if (mode === "hierarchy") (f.state.roles as any[])[2].position = 10
    if (mode === "missing-mute-members") (f.state.roles as any[])[1].permissions = (DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.CONNECT).toString()
    if (mode === "pending-member") (f.state.target as any).pending = true
    if (mode === "write-policy") f.state.allowWrite = false
    const service = f.service(), audit = await service.audit(APP, BOT, { guildId: GUILD, channelId: CHANNEL, userId: TARGET })
    assert.equal(audit.canChange.allowed, false, mode); assert.equal(audit.canChange.reason, mode)
    await assert.rejects(service.plan(APP, BOT, request()))
    assert.equal(f.state.writes, 0)
  }
})

test("Stage participant LAST abort and caller request mutation cannot change the reviewed write", async () => {
  for (const mode of ["abort", "intent"] as const) {
    const f = await fixture(), input = request(false), controller = new AbortController(), service = f.service(), plan = await service.plan(APP, BOT, input)
    let reads = 0
    const get = f.store.get.bind(f.store)
    f.store.get = async (kind, hash) => { const value = await get(kind, hash); if (f.activities.some(row => row.status === "pending") && ++reads === 2) { if (mode === "abort") controller.abort(); else { input.suppressed = true; input.channelId = "999"; f.key.fill(9) } } return value }
    if (mode === "abort") await assert.rejects(service.execute(APP, BOT, input, plan.digest, { signal: controller.signal }))
    else { const result = await service.execute(APP, BOT, input, plan.digest); assert.equal(result.channelId, CHANNEL); assert.equal(result.requestedSuppressed, false); assert.equal(result.status, "completed") }
    assert.equal(f.state.writes, mode === "abort" ? 0 : 1)
  }
})

test("Stage participant typed evidence and definite versus ambiguous error categories stay bounded", async () => {
  for (const status of [403, 408, 429]) {
    const f = await fixture(); f.state.writeError = new DiscordApiError({ method: "PATCH", route: "/private", status, message: "private-provider" })
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest), error => { assert.equal((error as any).result.status, status === 403 ? "failed" : "uncertain"); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-provider/); return true })
    const row = [...f.receipts.values()][0]!
    assert.equal(row.resourceId, null)
    assert.equal(f.state.writes, 1)
  }
  for (const mode of ["roles", "timeout", "foreign-guild", "parent-type", "missing-overwrites"]) {
    const f = await fixture()
    if (mode === "roles") (f.state.roles as any[])[2].permissions = null
    if (mode === "timeout") (f.state.bot as any).communication_disabled_until = "2099-01-01T00:00:00Z"
    if (mode === "foreign-guild") (f.state.target as any).guild_id = "999"
    if (mode === "parent-type") { (f.state.channel as any).parent_id = "900"; f.state.parent = { ...(f.state.channel as object), id: "900", parent_id: null } }
    if (mode === "missing-overwrites") delete (f.state.channel as any).permission_overwrites
    await assert.rejects(f.service().plan(APP, BOT, request()), mode)
    assert.equal(f.state.writes, 0)
  }
})

test("Stage participant pending audit failure cleanup requires new own receipt evidence", async () => {
  for (const mode of ["own", "foreign-policy"] as const) {
    const f = await fixture()
    f.state.afterPending = () => {
      if (mode === "foreign-policy") { const [key, row] = [...f.receipts][0]!; f.receipts.set(key, { ...row, activityId: "foreign" }); f.state.allowWrite = false }
      else throw new Error("private-audit")
    }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest), error => { assert.equal((error as any).result.status, mode === "own" ? "blocked-audit-failed" : "uncertain"); return true })
    assert.equal(f.state.writes, 0)
    assert.equal(f.events.includes("receipt:failed"), mode === "own")
    if (mode === "foreign-policy") assert.equal([...f.receipts.values()][0]?.activityId, "foreign")
  }
})

test("Stage participant never adopts returned foreign reservation or postack unknown completion ownership", async () => {
  for (const mode of ["reserve", "completion"] as const) {
    const f = await fixture(), reserve = f.store.reserve.bind(f.store), get = f.store.get.bind(f.store)
    if (mode === "reserve") f.store.reserve = async receipt => { const reserved = await reserve(receipt); return { ...reserved, receipt: { ...reserved.receipt, guildId: "999" } } }
    if (mode === "completion") f.store.get = async (kind, hash) => { if (f.state.writes) throw new Error("private-store"); return get(kind, hash) }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest), error => { assert.equal((error as any).result.status, "uncertain"); assert.equal((error as any).result.userId, TARGET); return true })
    assert.equal(f.events.some(x => x === "receipt:failed" || x === "receipt:uncertain" || x === "receipt:completed"), false)
    assert.equal(f.state.writes, mode === "completion" ? 1 : 0)
  }
})

test("Stage participant keeps the standard terminal receipt and audit failure boundary", async () => {
  for (const mode of ["receipt", "activity"] as const) {
    const f = await fixture(), append = f.activityStore.append.bind(f.activityStore)
    if (mode === "receipt") f.store.finish = async () => { throw new Error("private-store") }
    else f.activityStore.append = async entry => { if (entry.status === "completed") throw new Error("private-audit"); return append(entry) }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    await assert.rejects(service.execute(APP, BOT, input, plan.digest), error => { assert.equal((error as any).result.status, mode === "receipt" ? "completed-operation-record-failed" : "completed-audit-failed"); assert.equal((error as Error).cause, undefined); return true })
    assert.equal(f.state.writes, 1)
    assert.equal([...f.receipts.values()][0]?.status, mode === "receipt" ? "pending" : "completed")
  }
})

test("Stage participant native LAST window has no injected clock and digest input cannot coerce", async () => {
  const f = await fixture(); let last = false, reads = 0, clockAfterLast = 0, callbacks = 0
  const get = f.store.get.bind(f.store)
  f.store.get = async (kind, hash) => { const row = await get(kind, hash); if (f.activities.some(entry => entry.status === "pending") && ++reads === 2) last = true; return row }
  const service = f.service({ clock: () => { if (last && !f.state.writes) clockAfterLast++; return new Date() } }), input = request(), first = await service.plan(APP, BOT, input)
  f.key.fill(8)
  assert.equal((await service.plan(APP, BOT, input)).digest, first.digest)
  assert.throws(() => service.execute(APP, BOT, input, { toString() { callbacks++; return first.digest } } as never))
  assert.equal(callbacks, 0)
  await service.execute(APP, BOT, input, first.digest)
  assert.equal(clockAfterLast, 0)
})

test("Stage participant qualified guild and self stream observations are not defaulted", async () => {
  for (const mode of ["null", "omitted"] as const) {
    const f = await fixture(), raw = f.state.voice as any
    if (mode === "null") { raw.guild_id = null; raw.self_stream = null }
    else { delete raw.guild_id; delete raw.self_stream }
    const service = f.service(), input = request(), plan = await service.plan(APP, BOT, input)
    assert.equal(plan.state.guild.state, mode === "null" ? "null" : "omitted")
    assert.equal(plan.state.flags.selfStream.state, mode === "null" ? "null" : "omitted")
    const result = await service.execute(APP, BOT, input, plan.digest)
    assert.equal(result.status, "completed")
  }
})

test("shared Stage authority parsers preserve current evidence and close every exported own-data boundary", async () => {
  const authority = await import("../src/stage-voice-authority.js").catch(() => null)
  assert.ok(authority, "shared closed Stage authority parsers must exist")
  const f = await fixture(); let callbacks = 0
  const roleIds = [GUILD, BOT_ROLE, TARGET_ROLE]
  const parsedRoles = authority.parseStageVoiceRoles(f.state.roles, GUILD)
  const parsedMember = authority.parseStageVoiceMember(f.state.bot, BOT, roleIds, GUILD, true)
  const parsedChannel = authority.parseStageVoiceChannel(f.state.channel, GUILD, CHANNEL, 13, roleIds)
  assert.deepEqual(parsedRoles, f.state.roles); assert.deepEqual(parsedMember.raw, f.state.bot); assert.deepEqual(parsedChannel, f.state.channel)
  assert.deepEqual(parsedMember.witness, { userId: BOT, bot: { state: "reported", value: true }, roles: [BOT_ROLE], pending: false, timeoutUntil: null })
  assert.equal(Object.isFrozen(parsedMember.raw), true)
  const proxy = new Proxy(f.state.roles as object, { getPrototypeOf() { callbacks++; return Array.prototype } })
  assert.throws(() => authority.parseStageVoiceRoles(proxy, GUILD))
  const memberGetter = Object.defineProperty({ ...(f.state.bot as object) }, "roles", { enumerable: true, get() { callbacks++; return [] } })
  assert.throws(() => authority.parseStageVoiceMember(memberGetter, BOT, roleIds, GUILD, true))
  const idsGetter = [GUILD, BOT_ROLE, TARGET_ROLE]; Object.defineProperty(idsGetter, "1", { enumerable: true, get() { callbacks++; return BOT_ROLE } })
  assert.throws(() => authority.parseStageVoiceChannel(f.state.channel, GUILD, CHANNEL, 13, idsGetter))
  assert.throws(() => authority.parseStageVoiceMember(f.state.bot, BOT, new Set(roleIds) as never, GUILD, true))
  assert.equal(callbacks, 0)
})

test("shared Stage authority parser extraction retains nullable and optional observations with legacy malformed refusals", async () => {
  const authority = await import("../src/stage-voice-authority.js").catch(() => null); assert.ok(authority)
  const f = await fixture(), roleIds = [GUILD, BOT_ROLE, TARGET_ROLE]
  const target = structuredClone(f.state.target) as any; delete target.user.bot; delete target.pending
  assert.deepEqual(authority.parseStageVoiceMember(target, TARGET, roleIds, GUILD, false).witness, { userId: TARGET, bot: { state: "omitted" }, roles: [TARGET_ROLE], pending: null, timeoutUntil: null })
  for (const mode of ["missing-timeout", "foreign-guild", "unknown-role", "sparse-role", "pending-null", "bot-missing", "system"]) {
    const value = structuredClone(f.state.bot) as any
    if (mode === "missing-timeout") delete value.communication_disabled_until
    if (mode === "foreign-guild") value.guild_id = "999"
    if (mode === "unknown-role") value.roles = ["999"]
    if (mode === "sparse-role") delete value.roles[0]
    if (mode === "pending-null") value.pending = null
    if (mode === "bot-missing") delete value.user.bot
    if (mode === "system") value.user.system = true
    assert.throws(() => authority.parseStageVoiceMember(value, BOT, roleIds, GUILD, true), mode)
  }
  const channel = structuredClone(f.state.channel) as any
  channel.permission_overwrites = [{ id: GUILD, type: 0, allow: "1024", deny: "1024" }]
  assert.throws(() => authority.parseStageVoiceChannel(channel, GUILD, CHANNEL, 13, roleIds))
  const roles = structuredClone(f.state.roles) as any[]; delete roles[1]
  assert.throws(() => authority.parseStageVoiceRoles(roles, GUILD))
})
