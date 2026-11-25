import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient } from "../src/discord-client.js"
import { normalizeWebhookMessageSendRequest } from "../src/webhook-message-service.js"
import { fixtureWebhookUser } from "./webhook-thread-publication-fixture.js"
import * as publication from "../src/webhook-thread-publication.js"

test.before(() => { globalThis.fetch = () => { throw new Error("Global fetch forbidden") } })

const target = { kind: "existing-thread", threadId: "4", acknowledgeThreadReopening: false } as const
const authored = { guildId: "1", parentChannelId: "2", webhookId: "3", target, acknowledgeWebhookPublication: true, content: "hello", notifyUserIds: [], reviewReason: "review", operationKey: "thread-publication-test" } as const
const timestamp = "2025-01-02T03:04:05.000Z"
const message = { id: "5", channel_id: "4", webhook_id: "3", type: 0, flags: 4, content: "hello", timestamp, edited_timestamp: null, tts: false, pinned: false, mention_everyone: false, mentions: [], mention_roles: [], embeds: [], attachments: [], components: [], author: fixtureWebhookUser("3") }

test("normalizer requires one closed acknowledged target", () => {
  assert.equal(publication.normalizeWebhookThreadPublicationRequest(authored).target.kind, "existing-thread")
  for (const replacement of [{ ...target, name: "alternate" }, { ...target, threadId: "04" }, { kind: "new-post", name: "new", appliedTagIds: [] }]) {
    assert.throws(() => publication.normalizeWebhookThreadPublicationRequest({ ...authored, target: replacement } as typeof authored))
  }
})

test("native thread execution sends an exact query without bot authorization or thread creation fields", async () => {
  let observed = false
  const client = new DiscordClient({ token: "fixture", fetchImplementation: async (url, init) => {
    const query = new URL(String(url)).search
    assert.equal(query, "?wait=true&thread_id=4")
    assert.equal(new Headers(init?.headers).has("authorization"), false)
    assert.deepEqual(JSON.parse(String(init?.body)), { content: "hello", allowed_mentions: { parse: [], replied_user: false }, flags: 4 })
    observed = true
    return Response.json(message)
  } })
  const response = await client.executeWebhookThreadPublication("3", "injected_fixture", { content: "hello", allowedMentions: { parse: [], replied_user: false }, target })
  assert.equal(observed, true)
  assert.equal(response.messageId, "5")
})

test("authored values are captured without invoking accessors or proxy traps and copied before later mutation", () => {
  let invoked = false
  const unsafe = Object.defineProperty({ ...authored }, "target", { get() { invoked = true; return target } })
  assert.throws(() => publication.normalizeWebhookThreadPublicationRequest(unsafe))
  const unsafeArray = new Proxy([], { ownKeys() { invoked = true; return [] } })
  assert.throws(() => publication.normalizeWebhookThreadPublicationRequest({ ...authored, notifyUserIds: unsafeArray }))
  assert.equal(invoked, false)
  const tags = ["12", "10"]
  const captured = publication.normalizeWebhookThreadPublicationRequest({ ...authored, target: { kind: "new-post", name: "topic", acknowledgePostCreation: true, appliedTagIds: tags } })
  tags.splice(0)
  assert.ok(captured.target.kind === "new-post")
  assert.deepEqual(captured.target.appliedTagIds, ["10", "12"])
  for (const delta of [{ acknowledgeWebhookPublication: false }, { content: "x".repeat(65_537) }, { content: "\ud800" }, { notifyUserIds: ["1"] },
    { target: { ...target, threadId: "18446744073709551616" } }, { target: { ...target, acknowledgeThreadReopening: undefined } },
    { target: { kind: "new-post", name: "post", acknowledgePostCreation: true, appliedTagIds: ["3", "3"] } }]) {
    assert.throws(() => publication.normalizeWebhookThreadPublicationRequest({ ...authored, ...delta } as typeof authored))
  }
})
test("thread evidence preserves field presence, exact semantic tags and explicit observed activity time", () => {
  const raw = { id: "4", parent_id: "2", guild_id: "1", type: 11, name: "thread", owner_id: "9",
    thread_metadata: { archived: false, locked: false, auto_archive_duration: 60, archive_timestamp: null } }
  const absent = publication.projectWebhookPublicationThread(raw)
  assert.equal(Object.hasOwn(absent, "slowmode"), false)
  const selected = publication.projectWebhookPublicationThread({ ...raw, applied_tags: ["7", "6"], rate_limit_per_user: 0, flags: 0,
    thread_metadata: { ...raw.thread_metadata, create_timestamp: null, archive_timestamp: timestamp } })
  assert.deepEqual(selected.appliedTagIds, ["6", "7"])
  assert.equal(selected.slowmode, 0)
  assert.equal(selected.flags, 0)
  assert.equal(selected.archiveTimestamp, timestamp)
  assert.equal(selected.createTimestamp, null)
  assert.throws(() => publication.projectWebhookPublicationThread({ ...raw, rate_limit_per_user: null }))
  for (const delta of [{ archived: false, locked: false, auto_archive_duration: 60 }, { ...raw.thread_metadata, archive_timestamp: "2025-02-30T00:00:00Z" }]) {
    assert.throws(() => publication.projectWebhookPublicationThread({ ...raw, thread_metadata: delta }))
  }
})
test("required plaintext message fields cannot be synthesized from other observations", () => {
  for (const field of ["type", "flags", "components", "mentions", "mention_roles", "attachments", "embeds", "author", "edited_timestamp", "pinned", "timestamp", "tts", "mention_everyone"]) {
    const raw: Record<string, unknown> = { ...message }
    delete raw[field]
    assert.throws(() => publication.projectWebhookPublicationMessage(raw), field)
  }
  for (const delta of [{ guild_id: null }, { components: null }, { embeds: [{}] }, { flags: 32768 }, { poll: {} }, { edited_timestamp: timestamp }, { thread: {} }]) {
    assert.throws(() => publication.projectWebhookPublicationMessage({ ...message, ...delta }))
  }
})
test("new-post native execution sends only creation selectors, rejects unacknowledged or oversized input before transport, and never retries", async () => {
  let calls = 0
  const client = new DiscordClient({ token: "fixture", fetchImplementation: async (url, init) => {
    calls++
    assert.equal(new URL(String(url)).search, "?wait=true")
    assert.deepEqual(JSON.parse(String(init?.body)), { content: "hello", allowed_mentions: { parse: [], replied_user: false }, flags: 4, thread_name: "new", applied_tags: [] })
    return new Response(null, { status: 429, headers: { "retry-after": "0" } })
  } })
  const input = { content: "hello", allowedMentions: { parse: [], replied_user: false }, target: { kind: "new-post", name: "new", appliedTagIds: [], acknowledgePostCreation: true } } as const
  await assert.rejects(client.executeWebhookThreadPublication("3", "injected_fixture", input))
  assert.equal(calls, 1)
  for (const delta of [{ content: "x".repeat(65537) }, { allowedMentions: { parse: ["everyone"] } }, { target: { ...input.target, threadId: "4" } }]) {
    await assert.rejects(client.executeWebhookThreadPublication("3", "injected_fixture", { ...input, ...delta } as typeof input))
  }
  assert.equal(calls, 1)
})

test("protected native reads enforce strict bounded responses and sanitize provider and transport diagnostics", async () => {
  const confidential = "private-transport-diagnostic"
  const large = JSON.stringify({ ...message, unrelated: "x".repeat(600_000) })
  const responses = [() => new Response(large), () => Response.json({ message: confidential, code: 40300 }, { status: 403 }), () => { throw new Error(confidential) }]
  for (const response of responses) {
    let attempts = 0
    const client = new DiscordClient({ token: "fixture", fetchImplementation: async () => { attempts++; return response() } })
    await assert.rejects(client.getWebhookThreadPublicationMessage("3", "fixture_private_transport", "4", "5"), error => {
      const description = String(error) + JSON.stringify(error)
      assert.equal(description.includes(confidential), false)
      assert.equal(description.includes("fixture_private_transport"), false)
      return true
    })
    assert.equal(attempts, 1)
  }
})

test("legacy webhook service rejects thread selection and legacy native calls omit routing selectors", async () => {
  const ordinary = { content: "hello", operationKey: "ordinary-compatibility-key", webhookId: "3", target }
  assert.throws(() => normalizeWebhookMessageSendRequest(ordinary))
  const observed: Array<{ query: string; fields: string[] }> = []
  const client = new DiscordClient({ token: "fixture", fetchImplementation: async (url, init) => {
    observed.push({ query: new URL(String(url)).search, fields: init?.body ? Object.keys(JSON.parse(String(init.body))).sort() : [] })
    return Response.json(message)
  } })
  const input = { content: ordinary.content, allowedMentions: { parse: [], replied_user: false }, thread_id: "4", thread_name: "name", applied_tags: ["1"] } as const
  await client.executeWebhookMessage("3", "fixture_private", input)
  await client.getWebhookMessage("3", "fixture_private", "5")
  assert.deepEqual(observed, [{ query: "?wait=true", fields: ["allowed_mentions", "content", "flags"] }, { query: "", fields: [] }])
})

test("author and mentions validate the complete standard UserResponse while retaining only IDs", () => {
  const valid = fixtureWebhookUser("3")
  for (const slot of ["author", "mentions"] as const) {
    const project = (user: unknown) => publication.projectWebhookPublicationMessage({ ...message, [slot]: slot === "author" ? user : [user] })
    for (const key of Object.keys(valid)) {
      const partial = { ...valid } as Record<string, unknown>
      delete partial[key]
      assert.throws(() => project(partial), key)
    }
    for (const delta of [{ id: "03" }, { username: null }, { avatar: false }, { discriminator: 0 }, { public_flags: 2 ** 31 }, { flags: 1.25 },
      { global_name: {} }, { primary_guild: {} }, { primary_guild: { ...valid.primary_guild, identity_guild_id: "03" } },
      { primary_guild: { ...valid.primary_guild, identity_enabled: 1 } }, { primary_guild: { ...valid.primary_guild, tag: true } }, { primary_guild: { ...valid.primary_guild, badge: {} } }]) {
      assert.throws(() => project({ ...valid, ...delta }))
    }
    const result = project(valid)
    assert.doesNotMatch(JSON.stringify(result), /private identity|private display|private avatar|private badge|primary_guild/)
    assert.deepEqual(result.notifyUserIds, slot === "mentions" ? ["3"] : [])
    project({ ...valid, avatar: null, global_name: null, primary_guild: null })
  }
})
