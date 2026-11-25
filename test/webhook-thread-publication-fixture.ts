import { realpathSync } from "node:fs"
import { join } from "node:path"
import { JsonlActivityLog } from "../src/activity-log.js"
import { DiscordClient } from "../src/discord-client.js"
import { InteractionLimiter } from "../src/interaction-limiter.js"
import { FileOperationStore } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS as PERMISSIONS } from "../src/permissions.js"
import type { WebhookThreadPublicationRequest } from "../src/webhook-thread-publication.js"
import { WebhookThreadPublicationService, webhookThreadPublicationVerificationKey } from "../src/webhook-thread-publication-service.js"
import { FileWriteCoordinator } from "../src/write-coordination.js"

export const fixtureIds = { guildId: "100", parentChannelId: "200", webhookId: "300", botId: "400", applicationId: "500", threadId: "600", messageId: "700" }
const { guildId, parentChannelId, webhookId, botId, threadId, messageId } = fixtureIds
export const fixturePublication: WebhookThreadPublicationRequest = { guildId, parentChannelId, webhookId, content: "private publication", operationKey: "unique-thread-publication-key",
  reviewReason: "private review", notifyUserIds: [], acknowledgeWebhookPublication: true, target: { kind: "new-post", name: "private post title", appliedTagIds: ["800"], acknowledgePostCreation: true } }
export const existingPublication: WebhookThreadPublicationRequest = { ...fixturePublication, target: { kind: "existing-thread", threadId, acknowledgeThreadReopening: true } }
export const fixtureTimestamp = "2025-02-17T10:30:21.123456+00:00"
interface FixtureUserResponse {
  id: string
  username: string
  avatar: string | null
  discriminator: string
  public_flags: number
  flags: number
  global_name: string | null
  primary_guild: { identity_guild_id: string | null; identity_enabled: boolean | null; tag: string | null; badge: string | null } | null
}
export function fixtureWebhookUser(id: string): FixtureUserResponse {
  return { id, username: "private identity", avatar: "private avatar", discriminator: "0000", public_flags: 0, flags: 0,
    global_name: "private display", primary_guild: { identity_guild_id: guildId, identity_enabled: true, tag: "PG", badge: "private badge" } }
}
type FixtureRow = Record<string, unknown>
export function webhookThreadFixture(root: string) {
  const directory = realpathSync(root)
  const state = {
    missing: null as { resource: "webhook" | "parent" | "thread" | "message"; body: Record<string, unknown> } | null,
    identityCalls: 0, allowRead: true, allowWrite: true, allowExactThread: true, memberStatus: 200, writes: 0, contentGets: 0, threadGets: 0, membershipGets: 0, status: 200,
    permissions: PERMISSIONS.READ_MESSAGE_HISTORY | PERMISSIONS.VIEW_CHANNEL | PERMISSIONS.SEND_MESSAGES | PERMISSIONS.SEND_MESSAGES_IN_THREADS,
    parent: { id: parentChannelId, guild_id: guildId, type: 15, name: "private parent", permission_overwrites: [], flags: 16, available_tags: [{ id: "800", name: "private tag", moderated: false, emoji_id: null, emoji_name: null }] } as FixtureRow,
    thread: { id: threadId, guild_id: guildId, parent_id: parentChannelId, owner_id: "900", name: "private post title", type: 11,
      applied_tags: ["800"], thread_metadata: { archived: false, locked: false, archive_timestamp: null, auto_archive_duration: 1440, create_timestamp: null } } as FixtureRow,
    message: { id: messageId, channel_id: threadId, webhook_id: webhookId, content: fixturePublication.content, author: fixtureWebhookUser(webhookId),
      type: 0, flags: 4, tts: false, pinned: false, timestamp: fixtureTimestamp, edited_timestamp: null, mention_everyone: false, mentions: [], mention_roles: [], components: [], embeds: [], attachments: [] } as FixtureRow,
    onPost: () => {}, onThread: () => {}, onGet: () => {}, onParent: () => {}, onMembership: () => {},
    postResponse: (value: FixtureRow) => value,
    onChange: () => {}, changeResponse: (value: FixtureRow) => value,
  }
  const client = new DiscordClient({ token: "private-bot-fixture", fetchImplementation: async (url, init) => {
    const uri = new URL(String(url))
    const path = uri.pathname.replace(/^\/api\/v10/u, "")
    if (state.missing && init?.method === "GET") {
      const resource = path === "/channels/" + parentChannelId ? "parent" : path === "/channels/" + threadId ? "thread"
        : path.endsWith("/messages/" + messageId) ? "message" : path.startsWith("/webhooks/") ? "webhook" : null
      if (resource === state.missing.resource) return Response.json(state.missing.body, { status: 404 })
    }
    if (path === "/applications/@me" || path === "/oauth2/applications/@me") { state.identityCalls++; return Response.json({ id: fixtureIds.applicationId, bot: { id: botId } }) }
    if (path === "/users/@me") { state.identityCalls++; return Response.json({ id: botId, bot: true, username: "connector" }) }
    if (path === "/guilds/" + guildId) return Response.json({ id: guildId, name: "private guild", owner_id: "999" })
    if (path === "/guilds/" + guildId + "/members/" + botId) return Response.json({ roles: [], user: { id: botId, bot: true, username: "private bot" } })
    if (path === "/guilds/" + guildId + "/roles") return Response.json([{ id: guildId, permissions: String(state.permissions), position: 0, managed: false, name: "@everyone",
      color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, flags: 0, hoist: false, mentionable: false, icon: null, unicode_emoji: null }])
    if (path === "/channels/" + parentChannelId) { state.onParent(); return Response.json(state.parent) }
    if (path === "/channels/" + threadId) { state.threadGets++; state.onThread(); return Response.json(state.thread) }
    if (path === "/channels/" + threadId + "/thread-members/" + botId) {
      state.membershipGets++; state.onMembership()
      return state.memberStatus === 200 ? Response.json({ id: threadId, user_id: botId, flags: 0, join_timestamp: fixtureTimestamp }) : Response.json({}, { status: state.memberStatus })
    }
    if (path.startsWith("/webhooks/" + webhookId + "/")) {
      if (new Headers(init?.headers).has("authorization")) throw new Error("Unexpected authorization on private route")
      if (init?.method === "POST") {
        state.writes++
        state.onPost()
        if (state.status !== 200) return new Response(null, { status: state.status })
        const body = JSON.parse(String(init.body)) as FixtureRow
        if (uri.searchParams.get("wait") !== "true") throw new Error("Missing response")
        if (uri.searchParams.has("thread_id")) {
          if (uri.search !== "?wait=true&thread_id=" + threadId || "thread_name" in body || "applied_tags" in body) throw new Error("Wrong existing selector")
        } else if (uri.search !== "?wait=true" || body.thread_name !== "private post title" || !Array.isArray(body.applied_tags)) throw new Error("Wrong creation selector")
        Object.assign(state.thread.thread_metadata as object, { archived: false, archive_timestamp: fixtureTimestamp })
        return Response.json(state.postResponse(structuredClone(state.message)))
      }
      if (path.endsWith("/messages/" + messageId)) {
        if (uri.search !== "?thread_id=" + threadId) throw new Error("Wrong read selector")
        if (init?.method === "PATCH" || init?.method === "DELETE") {
          state.writes++
          state.onChange()
          if (state.status !== 200) return Response.json({}, { status: state.status })
          if (init.method === "DELETE") {
            state.missing = { resource: "message", body: { code: 10008 } }
            return new Response(null, { status: 204 })
          }
          const body = JSON.parse(String(init.body))
          Object.assign(state.message, { content: body.content, mentions: (body.allowed_mentions.users ?? []).map(fixtureWebhookUser),
            flags: Number(state.message.flags) | body.flags, edited_timestamp: fixtureTimestamp })
          return Response.json(state.changeResponse(structuredClone(state.message)))
        }
        state.contentGets++; state.onGet()
        return Response.json(state.message)
      }
      return Response.json({ id: webhookId, guild_id: guildId, channel_id: parentChannelId, type: 1, name: "private hook", application_id: null })
    }
    throw new Error("Unexpected fixture request")
  } })
  const policy = {
    assertWebhookThreadParentReadable() { if (!state.allowRead) throw new Error("No parent read") },
    assertWebhookThreadMessageReadable() { if (!state.allowExactThread) throw new Error("No thread read") },
    assertWebhookThreadPublicationAllowed() { if (!state.allowWrite) throw new Error("No publication") },
    assertWebhookPostCreationAllowed() { if (!state.allowWrite) throw new Error("No creation") },
    assertNotificationUsers(userIds: readonly string[]) { return { authorization: "direct" as const, allowlistedUserIds: [...userIds], reviewedUserIds: [] } },
  }
  const operationStore = new FileOperationStore(join(directory, "operations"))
  const activityStore = new JsonlActivityLog(join(directory, "activity.jsonl"))
  const writeCoordinator = new FileWriteCoordinator(join(directory, "coordination"), operationStore)
  const options = { client, policy, operationStore, activityStore, writeCoordinator, credentialStore: { async read() { return "private-webhook-fixture" } },
    limiter: new InteractionLimiter({ maxWritesPerMinute: 60, minWriteIntervalMs: 0 }), verificationKey: webhookThreadPublicationVerificationKey("private-bot-fixture") }
  return { state, options, service: new WebhookThreadPublicationService(options) }
}
