import assert from "node:assert/strict"
import { test } from "node:test"
import { checkMessage } from "./live/message.js"

const target = { channelId: "300000000000000001", guildId: "200000000000000001" }
const botId = "100000000000000001"
const messageId = "400000000000000001"
const exact = { channelId: target.channelId, messageId }
const completed = { ...target, messageId, schemaVersion: 1, status: "completed" }

function fixture(failure?: "uncertain" | "wrong-author" | "wrong-channel") {
  const calls: string[] = []
  let content: string | undefined
  const run = () => checkMessage(async (name, args, schema) => {
    calls.push(name)
    switch (name) {
      case "send_message":
        assert.equal(args.channelId, target.channelId)
        assert.ok(args.idempotencyKey)
        assert.ok(args.content && !args.content.includes("@"))
        if (failure === "uncertain") throw new Error("uncertain send")
        content = args.content
        return schema.parse({
          ...completed, activityId: "send", localReplay: false,
          ...(failure === "wrong-channel" ? { channelId: "300000000000000002" } : {}),
        })
      case "get_message":
        assert.deepEqual(args, exact)
        return schema.parse({
          schemaVersion: 1, status: "ok", guildId: target.guildId,
          message: {
            ...target, id: messageId, content,
            author: { bot: true, id: failure === "wrong-author" ? "100000000000000002" : botId },
            mentionEveryone: false, mentionRoleIds: [], mentions: [],
          },
        })
      case "edit_own_message":
        assert.deepEqual(args, { ...exact, content: content + " (edited)" })
        content = args.content
        return schema.parse({ ...completed, activityId: "edit" })
      case "list_activity":
        return schema.parse({
          schemaVersion: 1, status: "ok", skippedLines: 0,
          entries: [
            { ...completed, kind: "message-edit", id: "edit" },
            { ...completed, kind: "message-edit", id: "edit", status: "pending" },
            { ...completed, kind: "message-send", id: "send" },
            { ...completed, kind: "message-send", id: "send", status: "pending", messageId: null },
          ],
        })
      default:
        assert.fail("Unexpected sandbox call")
    }
  }, { ...target, botId })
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
