import test from "node:test"
import assert from "node:assert/strict"
import { normalizeWebhookThreadMessageChangeRequest, projectWebhookThreadExistingMessage, webhookThreadEditBody } from "../src/webhook-thread-message-change.js"
import { fixtureIds, fixtureTimestamp, fixtureWebhookUser } from "./webhook-thread-publication-fixture.js"
import { projectWebhookPublicationMessage } from "../src/webhook-thread-publication.js"

const { guildId, parentChannelId, webhookId, threadId, messageId } = fixtureIds
export const changeRoute = { guildId, parentChannelId, webhookId, threadId, messageId }
const common = { ...changeRoute, operationKey: "private-message-change-key", reviewReason: "private reason", acknowledgeWebhookMessageChange: true, acknowledgeLimitedVisibleEvidence: true } as const
const edit = { ...common, action: "edit", content: "new text", notifyUserIds: [], suppressEmbeds: true } as const
const remove = { ...common, action: "delete", acknowledgeIrreversibleDeletion: true } as const
const wire = { id: messageId, channel_id: threadId, webhook_id: webhookId, author: fixtureWebhookUser(webhookId), content: "", type: 0, flags: 4, tts: false, pinned: true, timestamp: fixtureTimestamp, edited_timestamp: fixtureTimestamp, mentions: [], mention_roles: [], mention_everyone: false, components: [], embeds: [{ type: "rich", description: "private body" }], attachments: [] }
test("authored selection is closed and PATCH explicitly owns only selected fields", () => {
  assert.equal(normalizeWebhookThreadMessageChangeRequest(edit).action, "edit")
  assert.equal(normalizeWebhookThreadMessageChangeRequest(remove).action, "delete")
  for (const bad of [{ ...edit, acknowledgeIrreversibleDeletion: true }, { ...remove, content: "x" }, { ...edit, suppressEmbeds: false }, { ...edit, threadId: parentChannelId }]) assert.throws(() => normalizeWebhookThreadMessageChangeRequest(bad as never))
  assert.deepEqual(JSON.parse(JSON.stringify(webhookThreadEditBody({ content: edit.content, allowedMentions: { parse: [], replied_user: false }, suppressEmbeds: true }))), { content: edit.content, allowed_mentions: { parse: [], replied_user: false }, flags: 4 })
})
test("existing rich edited projection validates users and present numeric metadata independently of publication", () => {
  const message = projectWebhookThreadExistingMessage(wire, "test-token")
  assert.equal(message.view.editedTimestamp, fixtureTimestamp)
  assert.equal(message.view.embedCount, 1)
  assert.equal(message.view.pinned, true)
  assert.throws(() => projectWebhookPublicationMessage(wire))
  for (const bad of [{ ...wire, position: null }, { ...wire, author: { id: webhookId } }, { ...wire, mentions: [{ id: "42" }] }, { ...wire, flags: null }, { ...wire, edited_timestamp: "yesterday" }]) assert.throws(() => projectWebhookThreadExistingMessage(bad, "test-token"))
})

import { DiscordClient } from "../src/discord-client.js"
test("native message edit and deletion use exactly the reviewed thread and strict envelopes", async () => {
  const calls: string[] = []
  let status = 200
  const client = new DiscordClient({ token: "test-bot", fetchImplementation: async (url, init) => {
    const uri = new URL(String(url))
    assert.equal(uri.search, "?thread_id=" + threadId)
    assert.ok(uri.pathname.endsWith("/messages/" + messageId))
    assert.equal(new Headers(init?.headers).has("authorization"), false)
    calls.push(String(init?.method))
    if (init?.method === "PATCH") assert.deepEqual(JSON.parse(String(init.body)), { content: edit.content, allowed_mentions: { parse: [], replied_user: false }, flags: 4 })
    return status === 204 ? new Response(null, { status }) : Response.json(wire, { status })
  } })
  const args = [webhookId, "fixture-token", threadId, messageId] as const
  await client.getWebhookThreadExistingMessage(...args)
  await client.editWebhookThreadMessage(...args, { content: edit.content, allowedMentions: { parse: [], replied_user: false }, suppressEmbeds: true })
  await assert.rejects(client.deleteWebhookThreadMessage(...args))
  status = 204
  await client.deleteWebhookThreadMessage(...args)
  await assert.rejects(client.getWebhookThreadExistingMessage(...args))
  assert.deepEqual(calls, ["GET", "PATCH", "DELETE", "DELETE", "GET"])
})

test("malformed populated components, embeds, attachments, polls and snapshots are rejected before display or deletion review", () => {
  const invalid = [
    { embeds: [{ description: "missing type" }] }, { embeds: [{ type: "rich", fields: [{ name: "x", value: "y" }] }] },
    { attachments: [{ id: "81", filename: "x", size: 2, url: "https://example.invalid/x", proxy_url: "https://example.invalid/x", width: null }] },
    { components: [{ type: 1, id: 1 }] }, { components: [{ type: 1, id: 1, components: [{ type: 2, id: 2 }] }] },
    { poll: { question: { text: "Q" }, answers: [], layout_type: 1, allow_multiselect: false } }, { message_snapshots: [{ message: {} }] },
  ]
  for (const fields of invalid) assert.throws(() => projectWebhookThreadExistingMessage({ ...wire, ...fields }, "fixture-token"))
})

test("only the exact native read can qualify numeric unknown-message, with a bounded duplicate-free provider body", async () => {
  let body = '{"code":10008}'
  const client = new DiscordClient({ token: "test-bot", fetchImplementation: async () => new Response(body, { status: 404 }) })
  const { readWebhookThreadMessageEvidence } = await import("../src/discord-client.js")
  const read = () => readWebhookThreadMessageEvidence(client.getWebhookThreadExistingMessage.bind(client), webhookId, "private-token", threadId, messageId, {})
  for (const [source, expected] of [[body, true], ['{"code":0,"code":10008}', false], ['{"code":"10008"}', false], ["x".repeat(600_000), false]] as const) {
    body = source
    if (expected) assert.equal(await read(), null)
    else await assert.rejects(read())
  }
})

test("native absence belongs to this invocation and its verified HTTP result", async () => {
  const { readWebhookThreadMessageEvidence } = await import("../src/discord-client.js")
  const { DiscordApiError } = await import("../src/errors.js")
  const observedError = new DiscordApiError({ code: 10008, status: 404, method: "GET", route: "/webhooks/{webhook.id}/{webhook.token}/messages/{message.id}", message: "unavailable" })
  let requests = 0
  const native = new DiscordClient({ token: "test-bot", fetchImplementation: async () => { requests++; return Response.json({ code: 10008 }, { status: 404 }) } })
  const observerFailure = new DiscordClient({ token: "test-bot", observer: { startDiscordRequest() {
    return { run: async () => { throw observedError }, end() {}, response() {}, retry() {} }
  } }, fetchImplementation: async () => { throw Error("No response expected") } })
  const args = [webhookId, "private-token", threadId, messageId, {}] as const
  let older: unknown
  assert.equal(await readWebhookThreadMessageEvidence(async (...args) => {
    try { return await native.getWebhookThreadExistingMessage(...args) } catch (error) { older = error; throw error }
  }, ...args), null)
  await assert.rejects(readWebhookThreadMessageEvidence(async () => { throw older }, ...args))
  await assert.rejects(readWebhookThreadMessageEvidence(observerFailure.getWebhookThreadExistingMessage.bind(observerFailure), ...args))
  assert.equal(requests, 1)
})

test("existing rich evidence admits recursive standard shapes and rejects malformed present nested fields", () => {
  const user = fixtureWebhookUser("87")
  const component = { type: 17, id: 1, accent_color: null, spoiler: false, components: [{ type: 10, id: 2, content: "private component" }] }
  const reaction = { emoji: { id: null, name: "x" }, count: 1, count_details: { normal: 1, burst: 0 }, burst_colors: [], me: false, me_burst: false }
  const complete = { ...wire, embeds: [{ type: "rich", components: [component] }], reactions: [reaction], call: { participants: [user.id] }, interaction: { id: "88", type: 2, name: "private", user } }
  assert.equal(projectWebhookThreadExistingMessage(complete, "fixture-token").view.embedCount, 1)
  for (const change of [
    { embeds: [{ type: "rich", components: [component.components[0]] }] },
    { embeds: [{ type: "rich", components: [{ ...component, components: [{ type: 10, id: 2 }] }] }] },
    { reactions: [{ ...reaction, count_details: { normal: 1 } }] },
    { interaction: { ...complete.interaction, user: { ...user, collectibles: {} } } },
    { call: { participants: [{ id: user.id }] } }, { referenced_message: {} }, { new_provider_shape: { unknown: true } },
  ]) assert.throws(() => projectWebhookThreadExistingMessage({ ...complete, ...change }, "fixture-token"))
})

test("each fresh native 404 owns its proof slot when the prototype has a non-enumerable absence descriptor", async () => {
  const { readWebhookThreadMessageEvidence } = await import("../src/discord-client.js")
  const { DiscordApiError } = await import("../src/errors.js")
  let requests = 0, getterCalls = 0, status = 404
  const client = new DiscordClient({ token: "test-bot", fetchImplementation: async () => {
    requests++
    return Response.json({ code: status === 404 ? 10008 : 50013 }, { status })
  } })
  const args = [webhookId, "fixture-token", threadId, messageId, {}] as const
  const native = client.getWebhookThreadExistingMessage.bind(client)
  let previous: InstanceType<typeof DiscordApiError> | undefined
  await assert.rejects(native(...args), error => {
    assert.ok(error instanceof DiscordApiError)
    previous = error
    return true
  })
  assert.ok(previous)
  assert.equal(Object.hasOwn(Object.prototype, "absence"), false)
  for (const descriptor of [{ value: previous }, { get() { getterCalls++; return previous } }]) {
    Object.defineProperty(Object.prototype, "absence", { ...descriptor, enumerable: false, configurable: true })
    try {
      status = 404
      let confirmed: InstanceType<typeof DiscordApiError> | undefined
      const observed: typeof native = async (...request) => {
        try { return await native(...request) } catch (error) {
          assert.ok(error instanceof DiscordApiError && error.status === 404 && error.code === 10008)
          confirmed = error
          if ("value" in descriptor) Object.defineProperty(Object.prototype, "absence", { ...descriptor, value: error, enumerable: false, configurable: true })
          throw error
        }
      }
      assert.equal(await readWebhookThreadMessageEvidence(observed, ...args), null)
      assert.ok(confirmed)
      if ("value" in descriptor) assert.equal(Object.getOwnPropertyDescriptor(Object.prototype, "absence")?.value, confirmed)
      status = 403
      await assert.rejects(readWebhookThreadMessageEvidence(native, ...args), error => error instanceof DiscordApiError && error.status === 403)
    } finally {
      Reflect.deleteProperty(Object.prototype, "absence")
    }
  }
  assert.equal(requests, 5)
  assert.equal(getterCalls, 0)
})
