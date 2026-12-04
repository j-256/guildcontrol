import { createHmac } from "node:crypto"
import { reviewedPlanDigest } from "./reviewed-plan.js"
import { DISCORD_MESSAGE_REFERENCE_TYPES, DISCORD_SNOWFLAKE_MAX } from "./constants.js"
import { canonicalDiscordNotificationUserIds, discordReviewedNotificationAuthorization } from "./message-safety.js"
import type { ScopePolicy } from "./policy.js"

export interface ChannelFileAddressing {
  replyToMessageId?: string
  notifyReplyAuthor?: boolean
  notifyUserIds?: readonly string[]
}

export interface ChannelFileReply {
  authorId: string
  authorKind: "user" | "webhook"
  channelId: string
  guildId: string
  messageId: string
  type: number
}

export function canonicalChannelFileRecipientId(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/u.test(value) || BigInt(value) > DISCORD_SNOWFLAKE_MAX) {
    throw new RangeError("Channel file reply or notification requires a canonical Discord ID")
  }
  return value
}

export function normalizeChannelFileAddressing(value: Record<string, unknown>, content: string): ChannelFileAddressing {
  const replyToMessageId = Object.hasOwn(value, "replyToMessageId") ? canonicalChannelFileRecipientId(value.replyToMessageId) : undefined
  if (Object.hasOwn(value, "notifyReplyAuthor") && typeof value.notifyReplyAuthor !== "boolean"
    || value.notifyReplyAuthor === true && !replyToMessageId) throw new RangeError("Reply-author notification requires an exact reply target")
  const userIds = canonicalDiscordNotificationUserIds(content, value.notifyUserIds as readonly string[] | undefined)
    .map(canonicalChannelFileRecipientId)
  return {
    ...(replyToMessageId ? { replyToMessageId } : {}),
    ...(value.notifyReplyAuthor === true ? { notifyReplyAuthor: true } : {}),
    ...(userIds.length ? { notifyUserIds: userIds } : {}),
  }
}

export function channelFileNotificationReview(addressing: ChannelFileAddressing, policy: ScopePolicy, reply?: ChannelFileReply) {
  const users = addressing.notifyUserIds ?? []
  const repliedUser = addressing.notifyReplyAuthor === true
  if (repliedUser && reply?.authorKind !== "user") throw new RangeError("Reply-author notification requires a Discord user")
  const replyAuthorId = repliedUser ? canonicalChannelFileRecipientId(reply?.authorId) : undefined
  const observedUserIds = [...new Set([...users, ...(replyAuthorId ? [replyAuthorId] : [])])].sort()
  policy.assertNotificationUsers(observedUserIds)
  return {
    authorization: discordReviewedNotificationAuthorization(users, policy, replyAuthorId),
    allowed: { parse: [] as const, roles: [] as const, users, repliedUser },
    observedUserIds,
  }
}

export function projectChannelFileReply(raw: Record<string, unknown>, channelId: string, guildId: string, messageId: string): ChannelFileReply {
  const author = raw.author as Record<string, unknown> | undefined
  const type = raw.type
  if (raw.id !== messageId || raw.channel_id !== channelId || Object.hasOwn(raw, "guild_id") && raw.guild_id !== guildId
    || type !== 0 && type !== 19 || !author || typeof author !== "object" || Array.isArray(author)
    || !Object.hasOwn(author, "id") || author.system === true) throw new RangeError("Channel file reply target is ineligible")
  const authorId = canonicalChannelFileRecipientId(author.id)
  const authorKind = Object.hasOwn(raw, "webhook_id") ? "webhook" : "user"
  if (authorKind === "webhook" && raw.webhook_id !== authorId) throw new RangeError("Channel file reply target is ineligible")
  return { messageId, guildId, channelId, authorId, authorKind, type }
}

export function checkChannelFileReplyReference(raw: Record<string, unknown>, reply?: ChannelFileReply): void {
  if (!reply) {
    if (Object.hasOwn(raw, "message_reference") || Object.hasOwn(raw, "referenced_message")) {
      throw new RangeError("Unexpected channel file reply")
    }
    return
  }
  const ref = raw.message_reference
  if (!ref || typeof ref !== "object" || Array.isArray(ref)) throw new RangeError("Missing channel file reply reference")
  const row = ref as Record<string, unknown>
  if (row.message_id !== reply.messageId || row.channel_id !== reply.channelId
    || Object.hasOwn(row, "guild_id") && row.guild_id !== reply.guildId
    || Object.hasOwn(row, "type") && row.type !== DISCORD_MESSAGE_REFERENCE_TYPES.default) {
    throw new RangeError("Channel file reply reference does not match the reviewed target")
  }
  if (Object.hasOwn(raw, "referenced_message")) {
    const embedded = raw.referenced_message
    if (!embedded || typeof embedded !== "object" || Array.isArray(embedded)) throw new RangeError("Channel file reply target disappeared")
    const projected = projectChannelFileReply(embedded as Record<string, unknown>, reply.channelId, reply.guildId, reply.messageId)
    if (projected.authorId !== reply.authorId || projected.authorKind !== reply.authorKind || projected.type !== reply.type) {
      throw new RangeError("Channel file reply target changed")
    }
  }
}

export function channelFileAddressingReviewKey(token: string): Uint8Array {
  return createHmac("sha256", token).update("guildcontrol-channel-file-addressing-review-key.v1").digest()
}

export function channelFileAddressingReviewProof(key: Uint8Array, request: unknown, displayedPlan: unknown): string {
  return reviewedPlanDigest(key, { domain: "guildcontrol-channel-file-addressing-review.v1", request, displayedPlan })
}
