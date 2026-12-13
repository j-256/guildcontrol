import { randomUUID } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import { z } from "zod"
import { INTERACTION_DEFAULTS, SCHEMA_VERSION } from "../../src/constants.js"
import { GUILD_OVERVIEW_ID_PATTERN } from "../../src/guild-overview.js"

const id = z.string().regex(GUILD_OVERVIEW_ID_PATTERN)

type Call = <T>(name: string, args: Record<string, string>, schema: z.ZodType<T>) => Promise<T>

export async function checkMessage(
  call: Call,
  { botId, channelId, guildId }: { botId: string, channelId: string, guildId: string },
) {
  const target = { channelId: z.literal(channelId), guildId: z.literal(guildId) }
  const completed = {
    ...target,
    activityId: z.string().min(1),
    schemaVersion: z.literal(SCHEMA_VERSION),
    status: z.literal("completed"),
  }
  const initial = "GuildControl sandbox test " + randomUUID()
  const edited = initial + " (edited)"
  const sent = await call("send_message", {
    channelId, content: initial, idempotencyKey: randomUUID(),
  }, z.object({
    ...completed,
    localReplay: z.literal(false),
    messageId: id,
  }))
  const exact = { channelId, messageId: sent.messageId }
  const messageId = z.literal(sent.messageId)
  const ok = { schemaVersion: z.literal(SCHEMA_VERSION), status: z.literal("ok") }
  async function verify(content: string) {
    await call("get_message", exact, z.object({
      ...ok,
      guildId: target.guildId,
      message: z.object({
        ...target,
        id: messageId,
        author: z.object({ bot: z.literal(true), id: z.literal(botId) }),
        content: z.literal(content),
        mentionEveryone: z.literal(false),
        mentionRoleIds: z.tuple([]),
        mentions: z.tuple([]),
      }),
    }))
  }
  await verify(initial)
  await delay(INTERACTION_DEFAULTS.minWriteIntervalMs)
  const edit = await call("edit_own_message", { ...exact, content: edited }, z.object({ ...completed, messageId }))
  await verify(edited)

  const record = (kind: string, activityId: string, status: string) => z.object({
    ...target,
    id: z.literal(activityId),
    kind: z.literal(kind),
    messageId: status === "pending" && kind === "message-send" ? z.null() : messageId,
    status: z.literal(status),
  })
  await call("list_activity", {}, z.object({
    ...ok,
    entries: z.tuple([
      record("message-edit", edit.activityId, "completed"),
      record("message-edit", edit.activityId, "pending"),
      record("message-send", sent.activityId, "completed"),
      record("message-send", sent.activityId, "pending"),
    ]),
    skippedLines: z.literal(0),
  }))
}
