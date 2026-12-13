import { Client } from "@modelcontextprotocol/client"
import assert from "node:assert/strict"
import { test } from "node:test"
import { operationKeyHash } from "../src/write-input.js"
import { askToDeleteMessage, cleanupMessage, runWrite } from "./live/cleanup.js"
import { cleanupCommand, Sandbox, sandboxInputs } from "./live/harness.js"
import { checkMessage, checkReactions, readFixture } from "./live/message.js"

const target = { channelId: "300000000000000001", guildId: "200000000000000001" }
const botId = "100000000000000001"
const messageId = "400000000000000001"
const exact = { channelId: target.channelId, messageId }
const completed = { ...target, messageId, schemaVersion: 1, status: "completed" }

const identity = { ...target, botId, applicationId: botId }
const synthetic = {
  ...target, id: messageId, type: 0,
  content: "GuildControl sandbox test 10203040-1234-4389-a011-492543200000 (edited)",
  pinned: false, messageReference: null, forwardedSnapshotCount: 0,
  attachments: [], embeds: [], components: [], reactions: [],
  author: { bot: true, id: botId }, mentionEveryone: false, mentionRoleIds: [], mentions: [],
}
const ok = { schemaVersion: 1, status: "ok", guildId: target.guildId }

test("sandbox cleanup shows the exact ID and defaults to no unless explicitly confirmed", async () => {
  const ask = (answer: string) => askToDeleteMessage(messageId, async prompt => {
    assert.equal(prompt, `Delete test message ${messageId}? [y/N] `)
    return answer
  })
  for (const answer of ["y", "Y", "yes", "YES", " Yes "]) assert.equal(await ask(answer), true)
  for (const answer of ["", " ", "n", "No", "maybe", "yes please", "delete " + messageId]) {
    assert.equal(await ask(answer), false)
  }
})

test("sandbox recovery command pins only the verified target and message", () => {
  const command = cleanupCommand({ ...identity, applicationId: "100000000000000002" }, messageId)
  const [assignments, script] = command.split(" npm run ")
  assert.equal(script, "test:live:cleanup-message-content")
  assert.ok(assignments)
  const env = Object.fromEntries(assignments.split(" ").map(pair => pair.split("=")))
  assert.equal(Object.keys(env).length, 5)
  assert.deepEqual(sandboxInputs({ ...env, npm_lifecycle_event: script }), {
    mode: "cleanup", target: { ...identity, applicationId: "100000000000000002" }, fixtureId: messageId,
  })
  assert.throws(() => cleanupCommand(identity, "bad; command"))
  assert.throws(() => cleanupCommand({ ...identity, guildId: "bad" }, messageId))
})

function fixture(failure?: "uncertain" | "wrong-author" | "wrong-channel") {
  const calls: string[] = []
  let content: string | undefined
  const run = () => checkMessage(async (name, args, schema) => {
    calls.push(name)
    switch (name) {
      case "send_message":
        assert.equal(args.channelId, target.channelId)
        assert.ok(args.idempotencyKey)
        assert.ok(typeof args.content === "string" && !args.content.includes("@"))
        if (failure === "uncertain") throw new Error("uncertain send")
        content = args.content
        return schema.parse({
          ...completed, activityId: "send", localReplay: false,
          ...(failure === "wrong-channel" ? { channelId: "300000000000000002" } : {}),
        })
      case "get_message":
        assert.deepEqual(args, exact)
        return schema.parse({
          ...ok, message: {
            ...synthetic, content,
            author: { bot: true, id: failure === "wrong-author" ? "100000000000000002" : botId },
          },
        })
      case "edit_own_message":
        assert.ok(typeof args.content === "string")
        assert.deepEqual(args, { ...exact, content: content + " (edited)" })
        content = args.content
        return schema.parse({ ...completed, activityId: "edit" })
      case "list_activity":
        return schema.parse({
          schemaVersion: 1, status: "ok", skippedLines: 0,
          entries: [
            { id: "unrelated" },
            { ...completed, kind: "message-edit", id: "edit" },
            { ...completed, kind: "message-edit", id: "edit", status: "pending" },
            { ...completed, kind: "message-send", id: "send" },
            { ...completed, kind: "message-send", id: "send", status: "pending", messageId: null },
          ],
        })
      default:
        assert.fail("Unexpected sandbox call")
    }
  }, { ...target, botId }, id => assert.equal(id, messageId))
  return { calls, run }
}

test("sandbox checks only the new message and verifies both audit pairs", async () => {
  const { calls, run } = fixture()
  await run()
  assert.deepEqual(calls, ["send_message", "get_message", "edit_own_message", "get_message", "list_activity"])
})

test("sandbox stops on an uncertain send, wrong channel or unexpected author", async () => {
  for (const failure of ["uncertain", "wrong-channel", "wrong-author"] as const) {
    const { calls, run } = fixture(failure)
    await assert.rejects(run)
    assert.deepEqual(calls, failure === "wrong-author" ? ["send_message", "get_message"] : ["send_message"])
  }
})

test("recovery accepts a plain bot fixture and refuses mismatched or changed targets", async () => {
  const read = (changes: Record<string, unknown>, expected?: string) =>
    readFixture(async (_name, _args, schema) => schema.parse({ ...ok, message: { ...synthetic, ...changes } }),
      identity, messageId, expected)
  await read({})
  await read({ content: synthetic.content.replace(" (edited)", "") })
  for (const changes of [
    { author: { bot: false, id: botId } }, { author: { bot: true, id: target.guildId } },
    { guildId: botId }, { channelId: botId }, { id: botId }, { type: 1 },
    { content: "another message" }, { content: synthetic.content + "\n" }, { pinned: true },
    { messageReference: {} }, { forwardedSnapshotCount: 1 }, { reactions: [{}] }, { attachments: [{}] },
    { embeds: [{}] }, { components: [{}] }, { mentions: [{}] }, { mentionEveryone: true },
  ]) await assert.rejects(read(changes))
  await assert.rejects(read({}, "a different test run"))
})

test("an interrupted edit reaches cleanup only for this run's exact original or edited post", async t => {
  for (const outcome of ["original", "edited", "different"]) {
    const sdk = new Client({ name: "offline-sandbox", version: "1" })
    const run = new Sandbox(sdk, "write")
    let content = ""
    const calls: string[] = []
    t.mock.method(sdk, "callTool", async ({ name, arguments: args }: { name: string; arguments: Record<string, string> }) => {
      calls.push(name)
      assert.equal(args.channelId, target.channelId)
      if (name === "send_message") {
        content = args.content!
        return { structuredContent: { ...completed, activityId: "send", localReplay: false } }
      }
      if (name === "plan_message_deletion") {
        assert.deepEqual(args.messageIds, [messageId])
        throw new Error("stop at cleanup plan")
      }
      assert.equal(args.messageId, messageId)
      if (name === "edit_own_message") {
        if (outcome === "edited") content = args.content!
        if (outcome === "different") content = synthetic.content
        throw new Error("uncertain edit")
      }
      assert.equal(name, "get_message")
      return { structuredContent: { ...ok, message: { ...synthetic, content } } }
    })
    const reported: string[] = []
    await assert.rejects(runWrite(run, identity, id => reported.push(id)),
      outcome === "different" ? /get_message response/ : /plan_message_deletion request/)
    assert.deepEqual(reported, [messageId])
    assert.deepEqual(calls, ["send_message", "get_message", "edit_own_message", "get_message",
      ...(outcome === "different" ? [] : ["plan_message_deletion"])])
  }
})

test("the test removes only its own added reaction even if the user check fails", async () => {
  const calls: string[] = []
  const emoji = "\u{1f9ea}"
  let added = false
  await assert.rejects(checkReactions(async (name, args, schema) => {
    calls.push(name)
    assert.equal(args.messageId, messageId)
    assert.equal(args.channelId, target.channelId)
    switch (name) {
      case "list_message_reactions":
        return schema.parse({
          ...ok, message: { id: messageId }, channel: { id: target.channelId },
          reactions: added ? [{ me: true, count: 1, emoji: { kind: "unicode", name: emoji } }] : [],
        })
      case "add_reactions":
        assert.deepEqual(args.emojis, [emoji])
        added = true
        return schema.parse({ ...completed, addedCount: 1, existingCount: 0 })
      case "remove_own_reaction":
        assert.equal(args.emoji, emoji)
        added = false
        return schema.parse(completed)
      case "list_reaction_users":
        throw new Error("read failed")
      default:
        assert.fail("Unexpected sandbox call")
    }
  }, identity, messageId), /read failed/)
  assert.deepEqual(calls, [
    "list_message_reactions", "add_reactions", "list_message_reactions", "list_reaction_users",
    "remove_own_reaction", "list_message_reactions",
  ])
  assert.equal(added, false)
})

test("recovery requires one bound plan and an exact verified absence before counting a deletion", async t => {
  const digest = "hmac-sha256:" + "a".repeat(64)
  const ids = [messageId]
  for (const outcome of ["other-target", "drift", "exact"]) {
    const sdk = new Client({ name: "offline-sandbox", version: "1" })
    const run = new Sandbox(sdk, "cleanup")
    let key = ""
    t.mock.method(sdk, "callTool", async ({ name, arguments: args }: { name: string; arguments: Record<string, string> }) => {
      if (name === "get_message") return { structuredContent: { ...ok, message: synthetic } }
      assert.equal(name, "plan_message_deletion")
      assert.deepEqual(args.messageIds, ids)
      key = operationKeyHash(args.operationKey!)
      return { structuredContent: {
        schemaVersion: 1, status: "planned", digest, operationKeyHash: key, auditReason: args.auditReason,
        application: { id: botId }, bot: { id: botId }, guild: { id: target.guildId },
        channel: { id: target.channelId, type: 0 }, messageIds: ids,
        messages: [{
          id: messageId, type: 0, author: synthetic.author, contentPreview: synthetic.content,
          truncated: false, attachmentFilenames: [],
        }],
        permission: { confidence: "complete", canReadMessages: true, permissionSourceChannelId: target.channelId },
        operations: [{ kind: "individual", messageIds: outcome === "other-target" ? [botId] : ids }],
      } }
    })
    const review = t.mock.method(run, "review", async () => ({
      ...completed, planDigest: digest, operationKeyHash: key, deletedMessageIds: ids,
      observedAbsentMessageIds: outcome === "drift" ? [] : ids, remainingMessageIds: [], verifiedAbsent: true,
    }))
    const action = cleanupMessage(run, identity, messageId)
    if (outcome === "exact") await action
    else await assert.rejects(action)
    assert.equal(review.mock.callCount(), outcome === "other-target" ? 0 : 1)
    assert.equal(run.checked.has("delete_messages"), outcome === "exact")
  }
})
