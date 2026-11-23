import assert from "node:assert/strict"
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { after, before } from "node:test"
import { JsonlActivityLog } from "../src/activity-log.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { DiscordApiError } from "../src/errors.js"

const APP = "100", BOT = "200", GUILD = "300", CHANNEL = "400", MESSAGE = "500", ROLE = "600", USER = "700"
const NOW = "2026-11-23T00:10:00.000Z", PRIVATE = "PRIVATE_ATTACHMENT_EDIT_VALUE", KEY = new Uint8Array(32).fill(23)
const originalFetch = globalThis.fetch
let globalCalls = 0
before(() => { globalThis.fetch = async () => { globalCalls++; throw new Error("Unexpected global fetch") } })
after(() => { globalThis.fetch = originalFetch; assert.equal(globalCalls, 0) })
async function domain() { const d = await import("../src/message-attachment-edit-service.js").catch(() => null); assert.ok(d, "Reviewed message attachment edit domain must exist"); return d }
function attachment(id: string, filename: string, size = 0) { return { id, filename, size, url: "https://cdn.invalid/private", proxy_url: "https://proxy.invalid/private" } }
function safe(error: unknown): boolean { assert.ok(error instanceof Error); assert.doesNotMatch(String(error) + JSON.stringify(error), /PRIVATE_ATTACHMENT_EDIT|cdn\.invalid|proxy\.invalid/u); assert.equal(Object.hasOwn(error, "cause"), false); return true }
async function fixture(context: test.TestContext) {
  const d = await domain(), errors = await import("../src/errors.js")
  const root = await realpath(await mkdtemp(join(tmpdir(), "message-attachment-edit-")))
  await chmod(root, 0o700); context.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, "new.txt"); await writeFile(file, "private upload bytes")
  const calls: string[] = [], writes: any[] = []
  const state: any = { permissions: P.VIEW_CHANNEL | P.READ_MESSAGE_HISTORY | P.SEND_MESSAGES | P.ATTACH_FILES | P.SEND_MESSAGES_IN_THREADS, allowed: true, type: 0, parent: null, archived: false, locked: false, member: true, now: NOW, gets: 0, patches: 0, response: undefined, readback: undefined, hook: undefined, failure: undefined,
    message: { id: MESSAGE, channel_id: CHANNEL, guild_id: GUILD, author: { id: BOT, bot: true, username: PRIVATE }, type: 0, flags: 0, content: `Original <@${USER}>`, timestamp: "2026-11-23T00:00:00.000Z", edited_timestamp: null, pinned: true, tts: false, mention_everyone: false, mentions: [{ id: USER, username: PRIVATE }], mention_roles: [], attachments: [attachment("1", "retained.txt"), attachment("4", "removed.txt", 9)], embeds: [], components: [], sticker_items: [] } }
  const event = (name: string) => { calls.push(name); state.hook?.(name) }
  const client: any = {
    async getCurrentApplication() { event("app"); return { id: APP, bot: { id: BOT, bot: true }, name: PRIVATE } },
    async getCurrentUser() { event("bot"); return { id: BOT, bot: true, username: PRIVATE } },
    async getChannel(id: string) { event("channel"); return { id, guild_id: GUILD, type: id === CHANNEL ? state.type : 0, parent_id: id === CHANNEL ? state.parent : null, permission_overwrites: [], ...(id === CHANNEL && state.parent ? { thread_metadata: { archived: state.archived, locked: state.locked, archive_timestamp: NOW, auto_archive_duration: 60 } } : {}) } },
    async getGuild() { event("guild"); return { id: GUILD, owner_id: "800", name: PRIVATE } },
    async getGuildMember() { event("member"); return { user: { id: BOT, bot: true }, roles: [ROLE], pending: false, communication_disabled_until: null } },
    async getGuildRoles() { event("roles"); return [{ id: GUILD, name: "everyone", permissions: "0", managed: false, position: 0 }, { id: ROLE, name: PRIVATE, permissions: state.permissions.toString(), managed: true, position: 1 }] },
    async getThreadMember(id: string) { event("thread-member"); if (!state.member) throw new Error(PRIVATE); return { id, user_id: BOT, flags: 0, join_timestamp: NOW } },
    async getMessageForAttachmentEdit(channelId: string, messageId: string) { assert.equal(channelId, CHANNEL); assert.equal(messageId, MESSAGE); event("message"); return state.patches && state.readback ? state.readback(structuredClone(state.message)) : structuredClone(state.message) },
    async editMessageAttachments(channelId: string, messageId: string, input: any, options: any) {
      assert.equal(channelId, CHANNEL); assert.equal(messageId, MESSAGE); assert.deepEqual(Object.keys(options).filter(key => key !== "signal"), [])
      event("PATCH"); state.patches++; writes.push(input)
      if (state.failure) throw state.failure
      const retained = input.retained.map((selected: any) => { assert.deepEqual(Object.keys(selected), ["id"]); const found = state.message.attachments.find((item: any) => item.id === selected.id); assert.ok(found); return found })
      const added = input.uploads.map((upload: any, i: number) => ({ ...attachment(String(900 + i), upload.filename, upload.bytes.byteLength), ...(Object.hasOwn(upload, "description") ? { description: upload.description } : {}) }))
      state.message = { ...state.message, attachments: [...added, ...retained].reverse(), edited_timestamp: "2026-11-23T00:10:00.000Z", ...(Object.hasOwn(input, "content") ? { content: input.content, mention_everyone: false, mentions: [], mention_roles: [] } : {}) }
      state.hook?.("after-PATCH")
      return state.response ? state.response(structuredClone(state.message)) : structuredClone(state.message)
    },
  }
  const actualStore = new FileOperationStore(join(root, "operations")), actualActivity = new JsonlActivityLog(join(root, "activity.jsonl"))
  const store: any = { async get(kind: any, hash: string) { state.gets++; event("store-get"); return actualStore.get(kind, hash) }, async reserve(receipt: any) { event("reserve"); return actualStore.reserve(receipt) }, async finish(receipt: any) { event("finish"); return actualStore.finish(receipt) } }
  const activity: any = { async append(entry: any) { event(`audit-${entry.status}`); await actualActivity.append(entry) }, list: actualActivity.list.bind(actualActivity) }
  const policy: any = { assertMessageAttachmentEditAllowed(channel: any) { event("policy"); if (!state.allowed || channel.id !== CHANNEL || channel.guild_id !== GUILD) throw new Error(PRIVATE); return GUILD }, assertChannelReadable(channel: any) { if (channel.guild_id !== GUILD) throw new Error(PRIVATE); return GUILD } }
  const options: any = { client, policy, operationStore: store, activityStore: activity, attachmentRoots: [root], attachmentMaxBytes: 1024, planKey: new Uint8Array(KEY), clock: () => new Date(state.now), randomId: () => "attachment-edit-activity-1" }
  const request: any = { channelId: CHANNEL, messageId: MESSAGE, attachments: [{ kind: "retain", attachmentId: "1" }, { kind: "upload", filePath: file, description: "Selected new description" }], operationKey: "message-attachment-edit-operation-0001" }
  return { d, errors, root, file, calls, writes, state, client, actualStore, actualActivity, store, activity, policy, options, request, service: new d.MessageAttachmentEditService(options) }
}

test("attachment edit planning signs complete mixed retention and owned upload before one exact edit", async context => {
  const f = await fixture(context), plan = await f.service.plan(APP, BOT, f.request)
  assert.equal(plan.writeRequired, true); assert.equal(plan.status, "planned"); assert.equal(plan.message.pinned, true)
  assert.deepEqual(plan.target.retainedAttachmentIds, ["1"]); assert.deepEqual(plan.target.removedAttachmentIds, ["4"])
  assert.equal(plan.target.uploads[0]?.slot, 0); assert.equal(plan.target.uploads[0]?.filename, "new.txt"); assert.equal(plan.totalBytes, 20)
  const result = await f.service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(result.messageId, MESSAGE); assert.equal(f.writes.length, 1)
  assert.deepEqual(result.attachments.map((a: any) => a.id).sort(), ["1", "900"])
  assert.equal(Object.hasOwn(f.writes[0], "content"), false)
  assert.ok(f.calls.indexOf("audit-pending") < f.calls.indexOf("PATCH")); assert.equal((await f.actualStore.get("message-attachment-edit", operationKeyHash(f.request.operationKey)))?.status, "completed")
  const persisted = await readFile(join(f.root, "activity.jsonl"), "utf8"); assert.doesNotMatch(persisted, /PRIVATE_ATTACHMENT_EDIT|retained\.txt|new\.txt|description|filePath|content|contentDigest|cdn\.invalid/u)
})

test("attachment edit noop preserves original mentions and avoids roots claims reservation and activity", async context => {
  const f = await fixture(context); f.options.attachmentRoots = []; f.request.attachments = [{ kind: "retain", attachmentId: "4" }, { kind: "retain", attachmentId: "1" }]
  const service = new f.d.MessageAttachmentEditService(f.options), plan = await service.plan(APP, BOT, f.request), result = await service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(plan.writeRequired, false); assert.equal(plan.status, "already-current"); assert.equal(result.status, "already-current"); assert.equal(result.activityId, null)
  assert.equal(f.calls.includes("reserve"), false); assert.equal(f.calls.includes("audit-pending"), false); assert.deepEqual(f.writes, [])
})

test("attachment edit remove-only needs no roots or ATTACH_FILES and caption replacement suppresses parsed mentions", async context => {
  const f = await fixture(context); f.options.attachmentRoots = []; f.state.permissions &= ~P.ATTACH_FILES; f.request.attachments = []; f.request.content = `Literal @everyone <@&${USER}>`
  const service = new f.d.MessageAttachmentEditService(f.options), plan = await service.plan(APP, BOT, f.request), result = await service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.deepEqual(result.attachments, []); assert.deepEqual(f.writes[0], { retained: [], uploads: [], content: `Literal @everyone <@&${USER}>` })
})

test("attachment edit refuses unsupported presentation before owned file access", async context => {
  for (const patch of [{ author: { id: USER, bot: true } }, { flags: 1 }, { type: 19 }, { embeds: [{}] }, { components: [{}] }, { webhook_id: USER }, { poll: {} }]) {
    const f = await fixture(context); Object.assign(f.state.message, patch); f.request.attachments[1].filePath = join(f.root, "missing.txt")
    await assert.rejects(f.service.plan(APP, BOT, f.request), safe); assert.deepEqual(f.writes, []); assert.equal(f.calls.includes("reserve"), false)
  }
  const empty = await fixture(context); empty.state.message.content = ""; empty.state.message.mentions = []; empty.request.attachments = []
  await assert.rejects(empty.service.plan(APP, BOT, empty.request), safe)
})

test("attachment edit captures raw request options pins key and selected functions before awaits", async context => {
  const f = await fixture(context), opts = { signal: new AbortController().signal }, second = new AbortController()
  const raw = f.d.captureMessageAttachmentEditRequest(f.request)
  assert.equal(raw.operationKey, f.request.operationKey); assert.equal(Object.isFrozen(raw), true)
  const normalized = f.d.normalizeMessageAttachmentEditRequest(raw); assert.equal(Object.hasOwn(normalized, "operationKey"), false)
  const plan = await f.service.plan(APP, BOT, f.request)
  f.state.hook = (event: string) => { if (event === "app") { f.request.messageId = USER; f.request.attachments = []; opts.signal = second.signal; f.options.planKey.fill(8); f.client.editMessageAttachments = async () => { throw new Error(PRIVATE) } } }
  assert.equal((await f.service.execute(APP, BOT, f.request, plan.digest, opts)).status, "completed"); assert.equal(f.writes.length, 1)
})

test("attachment edit refuses getters inherited undefined selectors forged signal and malformed options before HTTP", async context => {
  const f = await fixture(context); let callbacks = 0
  const values = [{ ...f.request, content: undefined }, { ...f.request, content: null }, { ...f.request, attachments: null }, { ...f.request, raw: {} }, Object.create(f.request), Object.defineProperty({ ...f.request }, "attachments", { enumerable: true, get() { callbacks++; throw new Error(PRIVATE) } }), new Proxy(f.request, { ownKeys() { callbacks++; throw new Error(PRIVATE) } })]
  for (const value of values) await assert.rejects(f.service.plan(APP, BOT, value), safe)
  await assert.rejects(f.service.plan(APP, BOT, f.request, { body: PRIVATE } as never), safe)
  await assert.rejects(f.service.plan(APP, BOT, f.request, { signal: Object.create(AbortSignal.prototype) }), safe)
  assert.equal(callbacks, 0); assert.deepEqual(f.calls, [])
})

test("attachment edit complete permissions and private thread membership precede file custody", async context => {
  for (const mode of ["view", "history", "send", "attach", "policy", "private", "archived", "locked"]) {
    const f = await fixture(context); f.request.attachments[1].filePath = join(f.root, "missing.txt")
    if (mode === "view") f.state.permissions &= ~P.VIEW_CHANNEL
    if (mode === "history") f.state.permissions &= ~P.READ_MESSAGE_HISTORY
    if (mode === "send") f.state.permissions &= ~P.SEND_MESSAGES
    if (mode === "attach") f.state.permissions &= ~P.ATTACH_FILES
    if (mode === "policy") f.state.allowed = false
    if (["private", "archived", "locked"].includes(mode)) { f.state.type = 12; f.state.parent = "401"; if (mode === "private") f.state.member = false; if (mode === "archived") f.state.archived = true; if (mode === "locked") f.state.locked = true }
    await assert.rejects(f.service.plan(APP, BOT, f.request), error => { safe(error); assert.doesNotMatch(String(error), /files evidence/u); return true }); assert.deepEqual(f.writes, [])
  }
  const thread = await fixture(context); thread.state.type = 12; thread.state.parent = "401"
  const plan = await thread.service.plan(APP, BOT, thread.request); assert.equal(plan.permission.privateThreadAccess, "lookup-succeeded")
  assert.equal((await thread.service.execute(APP, BOT, thread.request, plan.digest)).status, "completed")
})

test("attachment edit stale target permission and owned bytes after pending withhold PATCH", async context => {
  for (const drift of ["message", "permissions", "file", "scope", "abort"]) {
    const f = await fixture(context), controller = new AbortController(), plan = await f.service.plan(APP, BOT, f.request)
    const append = f.activity.append
    f.activity.append = async (entry: any) => { await append(entry); if (entry.status === "pending") { if (drift === "message") f.state.message.content = "changed"; if (drift === "permissions") f.state.permissions &= ~P.ATTACH_FILES; if (drift === "file") await writeFile(f.file, "changed upload bytes"); if (drift === "scope") f.state.allowed = false; if (drift === "abort") controller.abort(PRIVATE) } }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest, { signal: controller.signal }), safe); assert.deepEqual(f.writes, [])
    assert.equal((await f.actualStore.get("message-attachment-edit", operationKeyHash(f.request.operationKey)))?.status, "failed")
  }
})

test("attachment edit final awaited ownership scope and abort guards withhold edits and never finish foreign state", async context => {
  for (const mode of ["scope", "abort", "foreign"]) {
    const f = await fixture(context), plan = await f.service.plan(APP, BOT, f.request), controller = new AbortController(), get = f.store.get
    let gets = 0
    f.store.get = async (...args: any[]) => { const value = await get(...args); if (++gets === 3) { if (mode === "scope") f.state.allowed = false; if (mode === "abort") controller.abort(PRIVATE); if (mode === "foreign") return { ...value, activityId: "foreign-activity" } }; return value }
    let finishes = 0; const finish = f.store.finish; f.store.finish = async (...args: any[]) => { finishes++; return finish(...args) }
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest, { signal: controller.signal }), safe); assert.deepEqual(f.writes, []); if (mode === "foreign") assert.equal(finishes, 0)
  }
})

test("attachment edit invalid immediate response cannot be rescued by matching independent GET", async context => {
  for (const change of [(m: any) => ({ ...m, attachments: [] }), (m: any) => ({ ...m, content: "changed" }), (m: any) => ({ ...m, pinned: false }), (m: any) => ({ ...m, attachments: [...m.attachments, m.attachments[0]] })]) {
    const f = await fixture(context), plan = await f.service.plan(APP, BOT, f.request); f.state.response = change
    const before = f.calls.filter(x => x === "message").length
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { safe(error); assert.equal((error as any).result.status, "uncertain"); return true })
    assert.equal(f.writes.length, 1); assert.equal(f.calls.filter(x => x === "message").length - before, 2)
  }
})

test("attachment edit independent retained metadata identity and replacement mention drift remains uncertain", async context => {
  for (const change of [(m: any) => ({ ...m, attachments: m.attachments.map((a: any) => a.id === "1" ? { ...a, description: "changed" } : a) }), (m: any) => ({ ...m, attachments: m.attachments.map((a: any) => a.id === "900" ? { ...a, id: "901" } : a) }), (m: any) => ({ ...m, mentions: [{ id: USER }] })]) {
    const f = await fixture(context); f.request.content = "Replacement"; const plan = await f.service.plan(APP, BOT, f.request); f.state.readback = change
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { safe(error); assert.equal((error as any).result.status, "uncertain"); return true }); assert.equal(f.writes.length, 1)
  }
})

test("attachment edit ambiguous provider and terminal failures spend keys without retry", async context => {
  for (const status of [403, 408, 429, 503]) {
    const f = await fixture(context), plan = await f.service.plan(APP, BOT, f.request); f.state.failure = new DiscordApiError({ status, code: 50013, method: "PATCH", route: "/private", message: PRIVATE })
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { safe(error); assert.equal((error as any).result.status, status === 403 ? "failed" : "uncertain"); return true }); assert.equal(f.writes.length, 1)
    await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), safe); assert.equal(f.writes.length, 1)
  }
  const f = await fixture(context), plan = await f.service.plan(APP, BOT, f.request)
  f.store.finish = async () => { throw new Error(PRIVATE) }
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { safe(error); assert.equal((error as any).result.status, "completed-operation-record-failed"); return true }); assert.equal(f.writes.length, 1)
})

test("attachment edit identical-caption replacement still writes when parsed mentions require suppression", async context => {
  const f = await fixture(context); f.request.attachments = [{ kind: "retain", attachmentId: "1" }, { kind: "retain", attachmentId: "4" }]; f.request.content = f.state.message.content
  const plan = await f.service.plan(APP, BOT, f.request)
  assert.equal(plan.writeRequired, true)
  const result = await f.service.execute(APP, BOT, f.request, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(f.writes.length, 1); assert.deepEqual(f.state.message.mentions, [])
})

test("attachment edit generated upload slots avoid retained small IDs and never reuse removed IDs", async context => {
  const f = await fixture(context), other = join(f.root, "other.txt"); await writeFile(other, "more")
  f.state.message.attachments = [attachment("1", "retained.txt"), attachment("2", "also-retained.txt")]
  f.request.attachments = [{ kind: "retain", attachmentId: "1" }, { kind: "retain", attachmentId: "2" }, { kind: "upload", filePath: f.file }, { kind: "upload", filePath: other }]
  const plan = await f.service.plan(APP, BOT, f.request); assert.deepEqual(plan.target.uploads.map((u: any) => u.slot), [0, 3])
  assert.equal((await f.service.execute(APP, BOT, f.request, plan.digest)).status, "completed"); assert.deepEqual(f.writes[0].uploads.map((u: any) => u.slot), [0, 3])
  const replaced = await fixture(context); replaced.state.message.attachments[0].size = 20; replaced.request.attachments = [{ kind: "upload", filePath: replaced.file, filename: "retained.txt" }]
  const replacement = await replaced.service.plan(APP, BOT, replaced.request); assert.equal(replacement.writeRequired, true)
  const result = await replaced.service.execute(APP, BOT, replaced.request, replacement.digest); assert.deepEqual(result.attachments.map((a: any) => a.id), ["900"])
})

test("attachment edit file custody has separate keyed domain and rejects empty or aggregate overflow uploads", async context => {
  const f = await fixture(context), files = await import("../src/attachment-file.js")
  const edit = await files.readMessageAttachmentEditFileSnapshot({ filePath: f.file, roots: [f.root], maxBytes: 1024, planKey: KEY }), creation = await files.readChannelPublicationFileSnapshot({ filePath: f.file, roots: [f.root], maxBytes: 1024, planKey: KEY })
  assert.deepEqual(edit.bytes, creation.bytes); assert.notEqual(edit.contentDigest, creation.contentDigest)
  await writeFile(f.file, ""); await assert.rejects(f.service.plan(APP, BOT, f.request), safe)
  await writeFile(f.file, "x".repeat(1025)); await assert.rejects(f.service.plan(APP, BOT, f.request), safe)
  assert.deepEqual(f.writes, [])
})

test("attachment edit rejects contradictory message guild and missing own authority fields without callbacks", async context => {
  const wrong = await fixture(context); wrong.state.message.guild_id = "301"; await assert.rejects(wrong.service.plan(APP, BOT, wrong.request), safe)
  for (const method of ["getCurrentApplication", "getCurrentUser", "getChannel", "getGuild", "getGuildMember", "getGuildRoles"]) {
    const f = await fixture(context), original = f.client[method]; let callbacks = 0
    f.client[method] = async (...args: any[]) => { const result = await original(...args); return new Proxy(result, { ownKeys() { callbacks++; throw new Error(PRIVATE) } }) }
    await assert.rejects(f.service.plan(APP, BOT, f.request), safe); assert.equal(callbacks, 0); assert.deepEqual(f.writes, [])
  }
  const f = await fixture(context); let callbacks = 0
  Object.defineProperty(f.client, "getCurrentApplication", { get() { callbacks++; throw new Error(PRIVATE) } })
  await assert.rejects(f.service.plan(APP, BOT, f.request), safe); assert.equal(callbacks, 0); assert.deepEqual(f.calls, [])
})

test("attachment edit stale review and postmutation permission loss retain signed plan and uncertainty boundaries", async context => {
  const f = await fixture(context), plan = await f.service.plan(APP, BOT, f.request)
  f.state.message.pinned = false
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { assert.ok(error instanceof f.errors.MessageAttachmentEditPlanChangedError); return true }); assert.equal(f.calls.includes("reserve"), false)
  const g = await fixture(context), p = await g.service.plan(APP, BOT, g.request)
  g.state.hook = (event: string) => { if (event === "after-PATCH") g.state.permissions &= ~P.READ_MESSAGE_HISTORY }
  await assert.rejects(g.service.execute(APP, BOT, g.request, p.digest), error => { safe(error); assert.equal((error as any).result.status, "uncertain"); return true }); assert.equal(g.writes.length, 1)
})

test("attachment edit never admits forged or prior invocation typed errors from ports", async context => {
  const f = await fixture(context), plan = await f.service.plan(APP, BOT, f.request)
  const fake = new f.errors.MessageAttachmentEditExecutionError({ error: PRIVATE })
  f.store.get = async () => { throw fake }
  await assert.rejects(f.service.execute(APP, BOT, f.request, plan.digest), error => { safe(error); assert.notEqual(error, fake); return true })
  const g = await fixture(context), p = await g.service.plan(APP, BOT, g.request)
  g.state.failure = new Error(PRIVATE); let previous: unknown
  try { await g.service.execute(APP, BOT, g.request, p.digest) } catch (error) { previous = error }
  assert.ok(previous instanceof g.errors.MessageAttachmentEditExecutionError)
  g.store.get = async () => { throw previous }
  await assert.rejects(g.service.execute(APP, BOT, g.request, p.digest), error => { safe(error); assert.notEqual(error, previous); return true })
})

test("attachment edit closed journal rejects extra private fields and getter rows before persistence", async context => {
  const f = await fixture(context), log = new JsonlActivityLog(join(f.root, "journal-check.jsonl"))
  const base = { kind: "message-attachment-edit" as const, id: "journal-test", guildId: GUILD, channelId: CHANNEL, messageId: MESSAGE, operationKeyHash: operationKeyHash(f.request.operationKey), planDigest: `hmac-sha256:${"a".repeat(64)}`, schemaVersion: 1, timestamp: NOW, status: "pending" as const, error: null, verification: null }
  await log.append(base)
  for (const status of ["completed", "failed", "uncertain"] as const) await log.append({ ...base, status, error: status === "completed" ? null : "MessageAttachmentEditVerificationError", verification: status === "completed" ? "match" : null })
  let callbacks = 0
  for (const row of [{ ...base, content: PRIVATE }, { ...base, filename: PRIVATE }, { ...base, status: "completed", verification: null }, { ...base, status: "failed", error: null }, { ...base, messageId: "0500" }, Object.defineProperty({ ...base }, "messageId", { enumerable: true, get() { callbacks++; throw new Error(PRIVATE) } }), new Proxy(base, { ownKeys() { callbacks++; throw new Error(PRIVATE) } })]) await assert.rejects(log.append(row as never))
  assert.equal(callbacks, 0); assert.equal((await log.list()).entries.length, 4); assert.doesNotMatch(await readFile(join(f.root, "journal-check.jsonl"), "utf8"), /PRIVATE_ATTACHMENT_EDIT|filename|content/u)
})

test("attachment edit native key length access and postcapture signal access never call caller getters", async context => {
  const f = await fixture(context); let callbacks = 0
  const key = new Uint8Array(KEY); Object.defineProperty(key, "byteLength", { get() { callbacks++; throw new Error(PRIVATE) } }); f.options.planKey = key
  const service = new f.d.MessageAttachmentEditService(f.options), controller = new AbortController(), options = { signal: controller.signal }, plan = await service.plan(APP, BOT, f.request, options)
  f.state.hook = (event: string) => { if (event === "app") Object.defineProperty(controller.signal, "aborted", { configurable: true, get() { callbacks++; throw new Error(PRIVATE) } }) }
  assert.equal((await service.execute(APP, BOT, f.request, plan.digest, options)).status, "completed"); assert.equal(callbacks, 0)
})

test("attachment edit refuses explicitly invalid secret key instead of silently creating unrelated authority", async context => {
  const f = await fixture(context); f.options.planKey = null
  assert.throws(() => new f.d.MessageAttachmentEditService(f.options), safe)
  let callbacks = 0
  Object.defineProperty(f.options, "planKey", { get() { callbacks++; throw new Error(PRIVATE) } })
  assert.throws(() => new f.d.MessageAttachmentEditService(f.options), safe); assert.equal(callbacks, 0)
})

test("attachment edit constructor rejects foreign proxy ancestry before optional-field lookup", async context => {
  const f = await fixture(context); let callbacks = 0
  const prototype = new Proxy({}, { has() { callbacks++; return false } })
  const options = Object.assign(Object.create(prototype), f.options)
  assert.throws(() => new f.d.MessageAttachmentEditService(options), safe)
  assert.equal(callbacks, 0)
})

test("attachment edit captures selected port functions without invoking metadata getters", async context => {
  const f = await fixture(context); let callbacks = 0
  const port = f.client.getCurrentApplication
  Object.defineProperty(port, "length", { configurable: true, get() { callbacks++; return 0 } })
  Object.defineProperty(port, "name", { configurable: true, get() { callbacks++; return PRIVATE } })
  const plan = await f.service.plan(APP, BOT, f.request)
  assert.equal(plan.writeRequired, true); assert.equal(callbacks, 0)
})
