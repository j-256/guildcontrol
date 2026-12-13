import { randomUUID } from "node:crypto"
import { createInterface } from "node:readline/promises"
import { z } from "zod"
import { DISCORD_CHANNEL_TYPES } from "../../src/constants.js"
import { operationKeyHash } from "../../src/write-input.js"
import { digest, ok, type Sandbox, type Target } from "./harness.js"
import { checkMessage, checkReactions, readFixture } from "./message.js"

export function requireTerminal() {
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw new Error("Live message cleanup requires a terminal for signed interactive confirmation")
  }
}

export async function askToDeleteMessage(messageId: string, question: (prompt: string) => Promise<string>) {
  const answer = (await question(`Delete test message ${messageId}? [y/N] `)).trim().toLowerCase()
  return answer === "y" || answer === "yes"
}

async function confirmDeletion(messageId: string, prompt: string) {
  requireTerminal()
  const terminal = createInterface({ input: process.stdin, output: process.stderr })
  try {
    // Keep the complete transient confirmation visible without interpreting Discord control sequences
    const safe = prompt.replace(/[\p{Cc}\p{Cf}]/gu, char =>
      char === "\n" ? char : "\\u{" + char.codePointAt(0)?.toString(16) + "}")
    process.stderr.write("\n" + safe + "\n")
    return await askToDeleteMessage(messageId, question => terminal.question(question))
  } finally {
    terminal.close()
  }
}

export async function runWrite(sandbox: Sandbox, target: Target, report: (messageId: string) => void) {
  let sent: { id: string; contents: readonly string[] } | undefined
  try {
    const message = await checkMessage(sandbox.call, target, (id, contents) => {
      sent = { id, contents }
      report(id)
    })
    sent = { id: message.id, contents: [message.content] }
    await checkReactions(sandbox.call, target, message.id)
  } finally {
    // A failed edit or audit can leave either version of the exact fixture on Discord
    if (sent) await cleanupMessage(sandbox, target, sent.id, sent.contents)
  }
}

export async function cleanupMessage(sandbox: Sandbox, target: Target, messageId: string, expected?: readonly string[]) {
  const { guildId, botId, channelId, applicationId } = target
  const message = await readFixture(sandbox.call, target, messageId, expected)
  const args = {
    channelId, messageIds: [messageId], auditReason: "Clean up GuildControl sandbox test", operationKey: randomUUID(),
  }
  const exact = z.tuple([z.literal(messageId)])
  const schemaVersion = ok.schemaVersion
  const key = z.literal(operationKeyHash(args.operationKey))
  const plan = await sandbox.call("plan_message_deletion", args, z.object({
    schemaVersion, status: z.literal("planned"), digest, operationKeyHash: key, auditReason: z.literal(args.auditReason),
    application: z.object({ id: z.literal(applicationId) }), bot: z.object({ id: z.literal(botId) }),
    guild: z.object({ id: z.literal(guildId) }),
    channel: z.object({ id: z.literal(channelId), type: z.literal(DISCORD_CHANNEL_TYPES.text) }),
    messageIds: exact,
    messages: z.tuple([z.object({
      id: z.literal(messageId), type: z.literal(message.type),
      author: z.object({ bot: z.literal(true), id: z.literal(botId) }),
      contentPreview: z.literal(message.content), truncated: z.literal(false), attachmentFilenames: z.tuple([]),
    })]),
    permission: z.object({
      confidence: z.literal("complete"), canReadMessages: z.literal(true), permissionSourceChannelId: z.literal(channelId),
    }),
    operations: z.tuple([z.object({ kind: z.literal("individual"), messageIds: exact })]),
  }))
  const result = await sandbox.review("delete_messages", args, plan.digest, prompt => confirmDeletion(messageId, prompt))
  sandbox.step = "verify exact message deletion"
  z.object({
    schemaVersion, status: z.literal("completed"), planDigest: z.literal(plan.digest), operationKeyHash: key,
    guildId: z.literal(guildId), channelId: z.literal(channelId),
    deletedMessageIds: exact, observedAbsentMessageIds: exact, remainingMessageIds: z.tuple([]), verifiedAbsent: z.literal(true),
  }).parse(result)
  sandbox.checked.add("delete_messages")
}
