import { randomUUID } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import { z } from "zod"
import { INTERACTION_DEFAULTS } from "../../src/constants.js"
import { id, ok, type ToolCall, type Target } from "./harness.js"

const emoji = "\u{1f9ea}"
const marker = /^GuildControl sandbox test [0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?: \(edited\))?$/u
type MessageTarget = Pick<Target, "botId" | "channelId" | "guildId">

function scope({ channelId, guildId }: MessageTarget) {
  return { channelId: z.literal(channelId), guildId: z.literal(guildId) }
}

export async function readFixture(call: ToolCall, target: MessageTarget, messageId: string, expected?: string | readonly string[]) {
  const { guildId, botId, channelId } = target
  const allowed = typeof expected === "string" ? [expected] : expected
  const { message } = await call("get_message", { channelId, messageId }, z.object({
    ...ok, guildId: z.literal(guildId),
    message: z.object({
      ...scope(target), id: z.literal(messageId), type: z.literal(0),
      author: z.object({ bot: z.literal(true), id: z.literal(botId) }),
      content: z.string().regex(marker).refine(value => allowed === undefined || allowed.includes(value)),
      pinned: z.literal(false), messageReference: z.null(), forwardedSnapshotCount: z.literal(0),
      mentionEveryone: z.literal(false), mentionRoleIds: z.tuple([]), mentions: z.tuple([]),
      attachments: z.tuple([]), embeds: z.tuple([]), components: z.tuple([]), reactions: z.tuple([]),
    }),
  }))
  return message
}

export async function checkMessage(call: ToolCall, target: MessageTarget,
  onSent: (messageId: string, contents: readonly string[]) => void) {
  const { channelId } = target
  const completed = {
    ...scope(target), activityId: z.string().min(1), schemaVersion: ok.schemaVersion, status: z.literal("completed"),
  }
  const initial = "GuildControl sandbox test " + randomUUID()
  const edited = initial + " (edited)"
  const sent = await call("send_message", {
    channelId, content: initial, idempotencyKey: randomUUID(),
  }, z.object({ ...completed, localReplay: z.literal(false), messageId: id }))
  onSent(sent.messageId, [initial, edited])
  await readFixture(call, target, sent.messageId, initial)
  await delay(INTERACTION_DEFAULTS.minWriteIntervalMs)
  const messageId = z.literal(sent.messageId)
  const edit = await call("edit_own_message", {
    channelId, messageId: sent.messageId, content: edited,
  }, z.object({ ...completed, messageId }))
  const message = await readFixture(call, target, sent.messageId, edited)

  const record = (kind: string, activityId: string, status: string) => z.object({
    ...scope(target),
    id: z.literal(activityId),
    kind: z.literal(kind),
    messageId: status === "pending" && kind === "message-send" ? z.null() : messageId,
    status: z.literal(status),
  })
  // The durable activity log can also contain writes from other connector processes
  await call("list_activity", {}, z.object({
    ...ok, skippedLines: z.literal(0),
    entries: z.array(z.looseObject({ id: z.string() }))
      .transform(rows => rows.filter(row => row.id === edit.activityId || row.id === sent.activityId))
      .pipe(z.tuple([
        record("message-edit", edit.activityId, "completed"),
        record("message-edit", edit.activityId, "pending"),
        record("message-send", sent.activityId, "completed"),
        record("message-send", sent.activityId, "pending"),
      ])),
  }))
  return message
}

export async function checkReactions(call: ToolCall, target: MessageTarget, messageId: string) {
  const { botId, channelId, guildId } = target
  const exact = { channelId, messageId }
  const ids = { ...scope(target), messageId: z.literal(messageId) }
  const completed = { ...ids, schemaVersion: ok.schemaVersion, status: z.literal("completed") }
  const inventory = z.object({
    ...ok, guildId: z.literal(guildId), channel: z.object({ id: z.literal(channelId) }),
    message: z.object({ id: z.literal(messageId) }), reactions: z.tuple([]),
  })
  const symbol = z.object({ kind: z.literal("unicode"), name: z.literal(emoji) })
  await call("list_message_reactions", exact, inventory)
  await delay(INTERACTION_DEFAULTS.minWriteIntervalMs)
  await call("add_reactions", { ...exact, emojis: [emoji] }, z.object({
    ...completed, addedCount: z.literal(1), existingCount: z.literal(0),
  }))
  try {
    await call("list_message_reactions", exact, inventory.extend({
      reactions: z.tuple([z.object({ emoji: symbol, me: z.literal(true), count: z.literal(1) })]),
    }))
    await call("list_reaction_users", { ...exact, emoji }, z.object({
      ...ok, ...ids, emoji: symbol, users: z.tuple([z.object({ bot: z.literal(true), id: z.literal(botId) })]),
    }))
  } finally {
    await delay(INTERACTION_DEFAULTS.minWriteIntervalMs)
    await call("remove_own_reaction", { ...exact, emoji }, z.object(completed))
    await call("list_message_reactions", exact, inventory)
  }
}
