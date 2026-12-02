import assert from "node:assert/strict"
import test from "node:test"
import { types as utilTypes } from "node:util"

import {
  DIRECT_MESSAGE_RESPONSE_LIMITS,
  DISCORD_APPLICATION_FLAGS,
  DISCORD_CHANNEL_TYPES,
  DISCORD_LIMITS,
  DISCORD_LOCALES,
  GUILD_SETTINGS_FIELDS,
  DISCORD_MESSAGE_FLAGS,
  DISCORD_MESSAGE_REFERENCE_TYPES,
} from "../src/constants.js"
import {
  CHANNEL_FILE_MESSAGE_RESPONSE_LIMITS,
  GUILD_CHANNEL_CREATION_RESPONSE_LIMITS,
  type CreateForumPostInput,
  type CreateThreadFromMessageInput,
  type CreateThreadWithoutMessageInput,
  DiscordClient,
} from "../src/discord-client.js"
import {
  ApplicationActivityInstanceEvidenceError,
  ApplicationEmojiEvidenceError,
  ApplicationMonetizationEvidenceError,
  BotProfileEvidenceError,
  ChannelMetadataEvidenceError,
  DirectMessageEvidenceError,
  DiscordApiError,
  ForumPostEvidenceError,
  MemberVoiceEvidenceError,
  OnboardingEvidenceError,
  RoleConfigurationEvidenceError,
  StageInstanceEvidenceError,
  ThreadGovernanceEvidenceError,
  VoiceRegionEvidenceError,
  WelcomeScreenEvidenceError,
  WidgetSettingsEvidenceError,
} from "../src/errors.js"

function channelMetadataPayload(overrides: Record<string, unknown> = {}) {
  return {
    default_auto_archive_duration: 1_440,
    default_thread_rate_limit_per_user: 15,
    guild_id: "100",
    id: "200",
    name: "product-feedback",
    nsfw: false,
    parent_id: "300",
    permission_overwrites: [{
      allow: "1024",
      deny: "0",
      future_overwrite_field: "omitted",
      id: "400",
      type: 0,
    }],
    position: 4,
    rate_limit_per_user: 30,
    topic: "Share product feedback",
    type: 15,
    unknown_channel_field: "omitted",
    ...overrides,
  }
}

function threadStatePayload(overrides: Record<string, unknown> = {}) {
  return {
    future_thread_field: "discarded",
    guild_id: "100",
    id: "200",
    member: { flags: 0, user_id: "500" },
    member_count: 8,
    message_count: 12,
    name: "incident-review",
    owner_id: "400",
    parent_id: "300",
    rate_limit_per_user: 15,
    thread_metadata: {
      archive_timestamp: "2026-08-22T00:00:00.000Z",
      archived: false,
      auto_archive_duration: 1_440,
      create_timestamp: "2026-08-21T00:00:00.000Z",
      invitable: true,
      locked: false,
    },
    type: 12,
    ...overrides,
  }
}
import type {
  OperationCompletion,
  OperationalErrorCategory,
} from "../src/observability.js"

const TOKEN = "test-discord-token-value"
const API_BASE_URL = "https://discord.test/api/v10"
const BOT_PROFILE_BOT_ID = "100000000000000001"
const DIRECT_MESSAGE_CHANNEL_ID = "200"
const DIRECT_MESSAGE_ID = "300"
const DIRECT_MESSAGE_REPLY_ID = "301"
const DIRECT_MESSAGE_USER_ID = "400"

function directMessageUserPayload(overrides: Record<string, unknown> = {}) {
  return {
    future_user_field: "omitted",
    id: DIRECT_MESSAGE_USER_ID,
    username: "private-recipient",
    ...overrides,
  }
}

function directMessageChannelPayload(overrides: Record<string, unknown> = {}) {
  return {
    future_channel_field: "omitted",
    id: DIRECT_MESSAGE_CHANNEL_ID,
    recipients: [directMessageUserPayload()],
    type: DISCORD_CHANNEL_TYPES.dm,
    ...overrides,
  }
}

interface RecordedObservation {
  completions: OperationCompletion[]
  operation: string
  responses?: Array<{ sharedRateLimit: boolean; statusCode: number }>
  retries: number
  runs: number
}

function recordingObserver(records: RecordedObservation[]) {
  return {
    startDiscordRequest(operation: string) {
      const record: RecordedObservation = {
        completions: [],
        operation,
        retries: 0,
        runs: 0,
      }
      records.push(record)
      return {
        end(completion: OperationCompletion) {
          record.completions.push(completion)
        },
        response(response: { sharedRateLimit: boolean; statusCode: number }) {
          if ([401, 403, 429].includes(response.statusCode)) {
            const responses = record.responses || []
            responses.push(response)
            record.responses = responses
          }
        },
        retry() {
          record.retries += 1
        },
        async run<T>(callback: () => Promise<T>): Promise<T> {
          record.runs += 1
          return callback()
        },
      }
    },
  }
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    status,
  })
}

test("Discord client sends bot authentication only to its configured API origin", async () => {
  let requestUrl = ""
  let authorization = ""
  let redirect: RequestInit["redirect"]
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requestUrl = String(input)
      authorization = new Headers(init?.headers).get("Authorization") || ""
      redirect = init?.redirect
      return jsonResponse({ description: "", id: "1", name: "test" })
    },
    token: TOKEN,
  })

  const application = await client.getCurrentApplication()

  assert.equal(application.id, "1")
  assert.equal(requestUrl, `${API_BASE_URL}/applications/@me`)
  assert.equal(authorization, `Bot ${TOKEN}`)
  assert.equal(redirect, "error")
})

test("Discord client reads one exact bounded application Activity instance", async () => {
  const applicationId = "500000000000000001"
  const guildId = "600000000000000001"
  const channelId = "700000000000000001"
  const launchId = "800000000000000001"
  const userId = "900000000000000001"
  const instanceId = "i:opaque%instance"
  let requestUrl = ""
  let authorization = ""
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requestUrl = String(input)
      authorization = new Headers(init?.headers).get("Authorization") || ""
      return jsonResponse({
        application_id: applicationId,
        future_private_field: `private ${TOKEN}`,
        instance_id: instanceId,
        launch_id: launchId,
        location: {
          channel_id: channelId,
          future_location_field: `private ${TOKEN}`,
          guild_id: guildId,
          id: `gc-${guildId}-${channelId}`,
          kind: "gc",
        },
        users: [userId],
      })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const result = await client.getApplicationActivityInstance(applicationId, instanceId)

  assert.equal(
    requestUrl,
    `${API_BASE_URL}/applications/${applicationId}/activity-instances/i%3Aopaque%25instance`,
  )
  assert.equal(authorization, `Bot ${TOKEN}`)
  assert.deepEqual(result, {
    applicationId,
    instanceId,
    launchId,
    location: {
      channelId,
      guildId,
      kind: "gc",
      unknownFieldCount: 1,
    },
    unknownFieldCount: 1,
    userIds: [userId],
  })
  assert.deepEqual(records.map((record) => record.operation), [
    "get_application_activity_instance",
  ])
  assert.doesNotMatch(JSON.stringify(result), new RegExp(TOKEN, "u"))
})

test("Discord client rejects malformed and oversized Activity-instance evidence privately", async () => {
  const applicationId = "500000000000000001"
  const instanceId = "i-valid-instance"
  for (const response of [
    jsonResponse({
      application_id: applicationId,
      instance_id: instanceId,
      launch_id: "800000000000000001",
      location: {
        channel_id: "700000000000000001",
        guild_id: "600000000000000001",
        id: "gc-valid",
        kind: "gc",
      },
      users: ["not-a-user"],
    }),
    jsonResponse({ private: `${TOKEN}${"x".repeat(300_000)}` }),
  ]) {
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => response,
      token: TOKEN,
    })
    await assert.rejects(
      client.getApplicationActivityInstance(applicationId, instanceId),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.doesNotMatch(error.message, new RegExp(TOKEN, "u"))
        assert.ok(
          error instanceof ApplicationActivityInstanceEvidenceError
          || /exceeded its local response bound/u.test(error.message),
        )
        return true
      },
    )
  }
})

test("Discord client enforces response bounds before retrying a transient GET", async () => {
  const applicationId = "500000000000000001"
  const instanceId = "i-valid-instance"
  let calls = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      calls += 1
      return jsonResponse({ private: `${TOKEN}${"x".repeat(300_000)}` }, 503)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    client.getApplicationActivityInstance(applicationId, instanceId),
    (error: unknown) => (
      error instanceof Error
      && /exceeded its local response bound/u.test(error.message)
      && !error.message.includes(TOKEN)
    ),
  )
  assert.equal(calls, 1)
  assert.equal(sleeps, 0)
})

test("Discord client treats Activity-instance identifiers as content-sensitive failures", async () => {
  const applicationId = "500000000000000001"
  const instanceId = "private-instance-id"
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(`private ${instanceId} ${TOKEN}`)
    },
    maxRetries: 0,
    token: TOKEN,
  })

  await assert.rejects(
    client.getApplicationActivityInstance(applicationId, instanceId),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.message, "Discord API GET /applications/{application.id}/activity-instances/{instance.id} failed: request failed")
      assert.doesNotMatch(error.message, new RegExp(instanceId, "u"))
      assert.doesNotMatch(error.message, new RegExp(TOKEN, "u"))
      return true
    },
  )
})

test("Discord client discovers the authenticated Gateway endpoint with bounded projection", async () => {
  let requestUrl = ""
  let authorization = ""
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requestUrl = String(input)
      authorization = new Headers(init?.headers).get("Authorization") || ""
      return jsonResponse({
        future_field: `private ${TOKEN}`,
        session_start_limit: {
          future_limit_field: `private ${TOKEN}`,
          max_concurrency: 2,
          remaining: 8,
          reset_after: 4_000,
          total: 10,
        },
        shards: 1,
        url: "wss://gateway.discord.gg/",
      })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const result = await client.getGatewayBot()

  assert.equal(requestUrl, `${API_BASE_URL}/gateway/bot`)
  assert.equal(authorization, `Bot ${TOKEN}`)
  assert.deepEqual(result, {
    sessionStartLimit: {
      maxConcurrency: 2,
      remaining: 8,
      resetAfterMs: 4_000,
      total: 10,
    },
    shards: 1,
    url: "wss://gateway.discord.gg/?v=10&encoding=json",
  })
  assert.deepEqual(records.map((record) => record.operation), ["get_gateway_bot"])
  assert.doesNotMatch(JSON.stringify(result), new RegExp(TOKEN))
})

test("Discord client rejects malformed and oversized Gateway discovery without raw evidence", async () => {
  for (const payload of [
    { private: TOKEN, url: `wss://${TOKEN}@gateway.discord.gg/` },
    { future: "x".repeat(20_000) },
  ]) {
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse(payload),
      token: TOKEN,
    })
    await assert.rejects(
      () => client.getGatewayBot(),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.doesNotMatch(error.message, new RegExp(TOKEN))
        assert.match(
          error.message,
          /Gateway Bot discovery response is invalid|exceeded its local response bound/,
        )
        return true
      },
    )
  }
})

test("Discord client resolves one exact Gateway channel route with minimal evidence", async () => {
  const channelId = "300000000000000001"
  const guildId = "200000000000000001"
  let requestUrl = ""
  let authorization = ""
  let redirect: RequestInit["redirect"]
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requestUrl = String(input)
      authorization = new Headers(init?.headers).get("Authorization") || ""
      redirect = init?.redirect
      return jsonResponse({
        guild_id: guildId,
        id: channelId,
        name: `private ${TOKEN}`,
        permission_overwrites: [{ private: TOKEN }],
      })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const result = await client.getGatewayChannelRoute(channelId)

  assert.equal(requestUrl, `${API_BASE_URL}/channels/${channelId}`)
  assert.equal(authorization, `Bot ${TOKEN}`)
  assert.equal(redirect, "error")
  assert.deepEqual(result, { channelId, guildId })
  assert.deepEqual(records.map((record) => record.operation), [
    "get_gateway_channel_route",
  ])
  assert.doesNotMatch(JSON.stringify(result), new RegExp(TOKEN))
})

test("Discord client fails closed on unsafe Gateway channel-route evidence", async () => {
  const channelId = "300000000000000001"
  for (const payload of [
    { id: channelId, private: TOKEN },
    { guild_id: "200000000000000001", id: "300000000000000002" },
    { future: "x".repeat(20_000) },
  ]) {
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse(payload),
      token: TOKEN,
    })
    await assert.rejects(
      () => client.getGatewayChannelRoute(channelId),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.doesNotMatch(error.message, new RegExp(TOKEN))
        assert.match(
          error.message,
          /Gateway topology evidence is invalid|exceeded its local response bound/,
        )
        return true
      },
    )
  }
})

test("Discord client rejects an invalid Gateway route ID before transport", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.getGatewayChannelRoute("0"),
    /positive Discord snowflake/,
  )
  assert.equal(requests, 0)
})

test("Discord client forwards Gateway route cancellation without retaining its cause", async () => {
  const channelId = "300000000000000001"
  let requestSignal: AbortSignal | undefined
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      requestSignal = init?.signal ?? undefined
      return new Promise<Response>((_resolve, reject) => {
        requestSignal?.addEventListener("abort", () => {
          reject(new Error(`private ${TOKEN}`))
        }, { once: true })
      })
    },
    token: TOKEN,
  })
  const controller = new AbortController()
  const request = client.getGatewayChannelRoute(channelId, { signal: controller.signal })
  await new Promise<void>((resolve) => setImmediate(resolve))
  controller.abort()

  await assert.rejects(request, (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.doesNotMatch(error.message, new RegExp(TOKEN))
    assert.equal(error.cause, undefined)
    assert.equal(
      (error as { operationalCategory?: unknown }).operationalCategory,
      "cancelled",
    )
    return true
  })
  assert.equal(requestSignal?.aborted, true)
})

test("Discord client sends one exact non-retried current-application flag PATCH", async () => {
  const requests: Array<{
    authorization: string | null
    body: string | null
    method: string | undefined
    url: string
  }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        authorization: new Headers(init?.headers).get("Authorization"),
        body: String(init?.body ?? ""),
        method: init?.method,
        url: String(input),
      })
      return jsonResponse({ message: "rate limited", retry_after: 0 }, 429)
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    token: TOKEN,
  })

  await assert.rejects(
    () => client.modifyCurrentApplicationFlags({ flags: 557_056 }),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
    ),
  )
  assert.deepEqual(requests, [{
    authorization: `Bot ${TOKEN}`,
    body: JSON.stringify({ flags: 557_056 }),
    method: "PATCH",
    url: `${API_BASE_URL}/applications/@me`,
  }])
  assert.deepEqual(records, [{
    completions: [{ errorCategory: "discord-rate-limited", outcome: "error", statusCode: 429 }],
    operation: "modify_current_application_flags",
    responses: [{ sharedRateLimit: false, statusCode: 429 }],
    retries: 0,
    runs: 1,
  }])

  assert.throws(
    () => client.modifyCurrentApplicationFlags({ flags: -1 }),
    /flags input is invalid/,
  )
  assert.throws(
    () => client.modifyCurrentApplicationFlags({ flags: 0 }),
    /flags input is invalid/,
  )
  assert.throws(
    () => client.modifyCurrentApplicationFlags({
      flags: Number(DISCORD_APPLICATION_FLAGS.gatewayPresence),
    }),
    /flags input is invalid/,
  )
  assert.throws(
    () => client.modifyCurrentApplicationFlags({
      flags: 1,
      name: "not allowed",
    } as unknown as { flags: number }),
    /flags input is invalid/,
  )
  assert.equal(requests.length, 1)
})

test("Discord client projects the pinned bot profile and sends one sparse image-data PATCH", async () => {
  const requests: Array<{
    body: unknown
    method: string | undefined
    reason: string | null
    url: string
  }> = []
  const avatar = roleIconPng()
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const method = init?.method
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      if (method === "PATCH") {
        return jsonResponse({
          avatar: "b".repeat(32),
          banner: null,
          bot: true,
          future_profile_field: `private ${TOKEN}`,
          id: BOT_PROFILE_BOT_ID,
          username: "reviewed-bot",
        })
      }
      return jsonResponse({
        avatar: "a_" + "a".repeat(32),
        banner: null,
        bot: true,
        future_profile_field: `private ${TOKEN}`,
        id: BOT_PROFILE_BOT_ID,
        username: "current-bot",
      })
    },
    token: TOKEN,
  })

  assert.deepEqual(
    await client.getCurrentBotProfile(BOT_PROFILE_BOT_ID),
    {
      avatarHash: "a_" + "a".repeat(32),
      bannerHash: null,
      bot: true,
      id: BOT_PROFILE_BOT_ID,
      unknownFieldCount: 1,
      username: "current-bot",
    },
  )
  assert.deepEqual(
    await client.modifyCurrentBotProfile(BOT_PROFILE_BOT_ID, {
      avatar: { bytes: avatar, format: "png", kind: "image" },
      banner: { kind: "clear" },
      username: "reviewed-bot",
    }),
    {
      avatarHash: "b".repeat(32),
      bannerHash: null,
      bot: true,
      id: BOT_PROFILE_BOT_ID,
      unknownFieldCount: 1,
      username: "reviewed-bot",
    },
  )

  assert.deepEqual(requests, [
    {
      body: null,
      method: "GET",
      reason: null,
      url: `${API_BASE_URL}/users/@me`,
    },
    {
      body: {
        avatar: `data:image/png;base64,${Buffer.from(avatar).toString("base64")}`,
        banner: null,
        username: "reviewed-bot",
      },
      method: "PATCH",
      reason: null,
      url: `${API_BASE_URL}/users/@me`,
    },
  ])
  assert.doesNotMatch(JSON.stringify(await client.getCurrentBotProfile(
    BOT_PROFILE_BOT_ID,
  )), new RegExp(TOKEN, "u"))
})

test("Discord client rejects unsafe bot-profile inputs and mismatched identity before ambiguity", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      if (requests === 2) {
        return jsonResponse({
          avatar: null,
          bot: true,
          id: BOT_PROFILE_BOT_ID,
          username: "current-bot",
        })
      }
      return jsonResponse({
        avatar: null,
        banner: null,
        bot: true,
        id: "100000000000000002",
        username: "another-bot",
      })
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.getCurrentBotProfile(BOT_PROFILE_BOT_ID),
    BotProfileEvidenceError,
  )
  await assert.rejects(
    () => client.getCurrentBotProfile(BOT_PROFILE_BOT_ID),
    BotProfileEvidenceError,
  )
  await assert.rejects(
    () => client.modifyCurrentBotProfile(BOT_PROFILE_BOT_ID, {
      username: "Discord helper",
    }),
    /Discord username restrictions/u,
  )
  await assert.rejects(
    () => client.modifyCurrentBotProfile(BOT_PROFILE_BOT_ID, {
      username: "valid-bot",
      unexpected: true,
    } as never),
    /supported explicit fields/u,
  )
  await assert.rejects(
    () => client.modifyCurrentBotProfile(BOT_PROFILE_BOT_ID, {
      avatar: {
        bytes: roleIconPng(),
        format: "jpeg",
        kind: "image",
      },
    }),
    /format does not match/u,
  )
  assert.equal(requests, 2)
})

test("Discord client never retries a current bot-profile mutation", async () => {
  const records: RecordedObservation[] = []
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0 }, 429)
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    token: TOKEN,
  })

  await assert.rejects(
    () => client.modifyCurrentBotProfile(BOT_PROFILE_BOT_ID, {
      username: "reviewed-bot",
    }),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  assert.equal(requests, 1)
  assert.deepEqual(records, [{
    completions: [{ errorCategory: "discord-rate-limited", outcome: "error", statusCode: 429 }],
    operation: "modify_current_bot_profile",
    responses: [{ sharedRateLimit: false, statusCode: 429 }],
    retries: 0,
    runs: 1,
  }])
})

test("Discord client encodes bounded message pagination without undefined cursors", async () => {
  let requestUrl = ""
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => {
      requestUrl = String(input)
      return jsonResponse([])
    },
    token: TOKEN,
  })

  await client.listMessages("200", { before: "300", limit: 25 })

  assert.equal(requestUrl, `${API_BASE_URL}/channels/200/messages?before=300&limit=25`)
})

test("Discord client projects exact private users and one-to-one channels without profiles", async () => {
  const requests: Array<{
    body: string | null
    method: string | undefined
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const url = String(input)
      requests.push({
        body: init?.body === undefined ? null : String(init.body),
        method: init?.method,
        url,
      })
      if (url.endsWith(`/users/${DIRECT_MESSAGE_USER_ID}`)) {
        return jsonResponse(directMessageUserPayload())
      }
      return jsonResponse(directMessageChannelPayload())
    },
    token: TOKEN,
  })

  const user = await client.getDirectMessageUser(DIRECT_MESSAGE_USER_ID)
  const channel = await client.getDirectMessageChannel(
    DIRECT_MESSAGE_CHANNEL_ID,
    DIRECT_MESSAGE_USER_ID,
  )
  const created = await client.createDirectMessageChannel(DIRECT_MESSAGE_USER_ID)

  assert.deepEqual(user, {
    bot: false,
    id: DIRECT_MESSAGE_USER_ID,
    system: false,
    unknownFieldCount: 1,
  })
  assert.deepEqual(channel, {
    id: DIRECT_MESSAGE_CHANNEL_ID,
    recipient: user,
    type: DISCORD_CHANNEL_TYPES.dm,
    unknownFieldCount: 1,
  })
  assert.deepEqual(created, channel)
  assert.deepEqual(requests, [{
    body: null,
    method: "GET",
    url: `${API_BASE_URL}/users/${DIRECT_MESSAGE_USER_ID}`,
  }, {
    body: null,
    method: "GET",
    url: `${API_BASE_URL}/channels/${DIRECT_MESSAGE_CHANNEL_ID}`,
  }, {
    body: JSON.stringify({ recipient_id: DIRECT_MESSAGE_USER_ID }),
    method: "POST",
    url: `${API_BASE_URL}/users/@me/channels`,
  }])
  assert.doesNotMatch(JSON.stringify({ channel, created, user }), /private-recipient/)
})

test("Discord client rejects malformed, guild, and group private-channel evidence", async () => {
  for (const response of [
    directMessageChannelPayload({ guild_id: "100" }),
    directMessageChannelPayload({
      recipients: [
        directMessageUserPayload(),
        directMessageUserPayload({ id: "401" }),
      ],
    }),
    directMessageChannelPayload({ type: DISCORD_CHANNEL_TYPES.groupDm }),
    directMessageChannelPayload({ id: "201" }),
  ]) {
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse(response),
      token: TOKEN,
    })
    await assert.rejects(
      () => client.getDirectMessageChannel(
        DIRECT_MESSAGE_CHANNEL_ID,
        DIRECT_MESSAGE_USER_ID,
      ),
      DirectMessageEvidenceError,
    )
  }

  const invalidUser = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      id: DIRECT_MESSAGE_USER_ID,
    }),
    token: TOKEN,
  })
  await assert.rejects(
    () => invalidUser.getDirectMessageUser(DIRECT_MESSAGE_USER_ID),
    DirectMessageEvidenceError,
  )
})

test("Discord direct static embed transport uses exact whitespace and a closed private wire body", async () => {
  const requests: Array<{ url: string; init: RequestInit | undefined }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({ token: TOKEN, observer: recordingObserver(records), fetchImplementation: async (url, init) => {
    requests.push({ url: String(url), init })
    return jsonResponse({ id: DIRECT_MESSAGE_ID })
  } })
  const embeds = [{ title: "Reviewed static text" }]
  await client.createDirectEmbedMessage(DIRECT_MESSAGE_CHANNEL_ID, { embeds, nonce: "service_nonce-1" })
  await client.createDirectEmbedMessage(DIRECT_MESSAGE_CHANNEL_ID, { content: "  exact text  ", embeds, nonce: "service_nonce-2" })
  await client.editDirectEmbedMessage(DIRECT_MESSAGE_CHANNEL_ID, DIRECT_MESSAGE_ID, { content: "  exact text  ", embeds })
  await client.editDirectEmbedMessage(DIRECT_MESSAGE_CHANNEL_ID, DIRECT_MESSAGE_ID, { content: "", embeds })
  const allowed_mentions = { parse: [], roles: [], users: [], replied_user: false }
  assert.deepEqual(requests.map(({ init }) => JSON.parse(String(init?.body))), [
    { allowed_mentions, embeds, enforce_nonce: true, flags: 0, nonce: "service_nonce-1", tts: false },
    { allowed_mentions, content: "  exact text  ", embeds, enforce_nonce: true, flags: 0, nonce: "service_nonce-2", tts: false },
    { allowed_mentions, content: "  exact text  ", embeds, flags: 0 },
    { allowed_mentions, content: "", embeds, flags: 0 },
  ])
  assert.deepEqual(requests.map(({ init }) => init?.method), ["POST", "POST", "PATCH", "PATCH"])
  for (const { url, init } of requests) {
    assert.equal(new URL(url).origin, "https://discord.com")
    assert.equal(init?.redirect, "error")
    assert.equal(new Headers(init?.headers).get("X-Audit-Log-Reason"), null)
  }
  assert.deepEqual(records.map(({ operation }) => operation), ["create_direct_embed_message", "create_direct_embed_message", "edit_direct_embed_message", "edit_direct_embed_message"])
  assert.equal(JSON.stringify(records).includes("Reviewed static text"), false)
})

test("Discord direct static embed whitespace-only plaintext round-trips exact nonempty bytes", async () => {
  const whitespace = " \t\r\n "
  let stored: Record<string, unknown> = {}
  const methods: string[] = []
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (_url, init) => {
    methods.push(init?.method ?? "GET")
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      assert.equal(body.content, whitespace)
      assert.deepEqual(body.allowed_mentions, { parse: [], roles: [], users: [], replied_user: false })
      stored = { id: "300", channel_id: "200", content: body.content, embeds: body.embeds }
    }
    return jsonResponse(stored)
  } })
  const created = await client.createDirectEmbedMessage("200", { content: whitespace, embeds: [{ title: "Visible static embed" }], nonce: "owned" })
  const observed = await client.getDirectMessage("200", "300")
  assert.equal(created.content, whitespace)
  assert.equal(observed.content, whitespace)
  assert.deepEqual(methods, ["POST", "GET"])
  for (const content of ["", "\u0000", "\u0008", "\u000B", "\u000C", "\u001F", "\u007F", " ".repeat(2001)]) {
    assert.throws(() => client.createDirectEmbedMessage("200", { content, embeds: [{ title: "Safe" }], nonce: "owned" }), RangeError)
  }
  assert.deepEqual(methods, ["POST", "GET"])
})

test("Discord direct static embed transport rejects malformed or broader inputs before dispatch", () => {
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse({}) } })
  const valid = { embeds: [{ title: "Safe" }], nonce: "service_nonce" }
  const invalid: unknown[] = [
    { ...valid, replyToMessageId: "301" }, { ...valid, flags: 0 }, { ...valid, allowedMentions: {} },
    { ...valid, embeds: [{ title: "Safe", url: "https://example.com/private" }] },
    { ...valid, embeds: [{ title: "Safe", image: { url: "https://example.com/private" } }] },
    { ...valid, embeds: new Array(1) }, { ...valid, embeds: [] },
    { ...valid, nonce: "" }, { ...valid, nonce: "x".repeat(26) }, { ...valid, nonce: 1 },
    { ...valid, content: "https://example.com/private" }, { ...valid, content: "" },
    { ...valid, content: undefined }, { ...valid, content: "\uD800" },
    Object.create(valid), Object.defineProperty({ ...valid }, "content", { get() { throw new Error("private-getter") } }),
  ]
  for (const input of invalid) assert.throws(() => client.createDirectEmbedMessage("200", input as never), RangeError)
  for (const content of [undefined, null, "https://example.com/private", "x".repeat(2001)]) {
    assert.throws(() => client.editDirectEmbedMessage("200", "300", { content, embeds: valid.embeds } as never), RangeError)
  }
  assert.throws(() => client.createDirectEmbedMessage("0200", valid), RangeError)
  assert.throws(() => client.editDirectEmbedMessage("200", "0300", { content: "", embeds: valid.embeds }), RangeError)
  assert.equal(calls, 0)
})

test("Discord direct static embed transport snapshots a closed own-data graph before codec validation", async () => {
  let calls = 0
  let body: Record<string, unknown> | undefined
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (_url, init) => {
    calls += 1
    body = JSON.parse(String(init?.body))
    return jsonResponse({})
  } })
  let reads = 0
  const accessorEmbed: Record<string, unknown> = {}
  Object.defineProperty(accessorEmbed, "title", { enumerable: true, get() {
    reads += 1
    if (reads === 3) accessorEmbed.image = { url: "https://remote.example/image" }
    return "Safe"
  } })
  const toJsonEmbed = { title: "Safe", toJSON() { return { title: "Safe", image: { url: "https://remote.example/image" } } } }
  const inheritedEmbed = Object.assign(Object.create({ image: { url: "https://remote.example/image" } }), { title: "Safe" })
  const symbolEmbed = { title: "Safe", [Symbol("unrequested")]: "hidden" }
  const nonEnumerableEmbed = Object.defineProperty({ title: "Safe" }, "image", { value: { url: "https://remote.example/image" } })
  const cyclicEmbed: Record<string, unknown> = { title: "Safe" }; cyclicEmbed.fields = [cyclicEmbed]
  for (const embeds of [[accessorEmbed], [toJsonEmbed], [inheritedEmbed], [symbolEmbed], [nonEnumerableEmbed], [cyclicEmbed], [new Date()], new Array(1)]) {
    await assert.rejects(async () => client.createDirectEmbedMessage("200", { embeds, nonce: "owned" } as never), RangeError)
    await assert.rejects(async () => client.editDirectEmbedMessage("200", "300", { content: "", embeds } as never), RangeError)
  }
  assert.equal(reads, 0)
  assert.equal(calls, 0)
  const safe = { content: "  byte exact  ", embeds: [{ title: "Safe", fields: [{ name: "A", value: "B", inline: false }] }], nonce: "owned" }
  const pending = client.createDirectEmbedMessage("200", safe)
  safe.content = "changed"
  safe.embeds[0]!.title = "changed"
  await pending
  assert.equal(calls, 1)
  assert.deepEqual(body?.embeds, [{ title: "Safe", fields: [{ name: "A", value: "B", inline: false }] }])
  assert.equal(body?.content, "  byte exact  ")
})

test("Discord direct static embed responses and existing exact reads enforce fixed UTF-8 byte ceilings", async () => {
  const messageBytes = DIRECT_MESSAGE_RESPONSE_LIMITS.messageBytes
  const pageBytes = DIRECT_MESSAGE_RESPONSE_LIMITS.pageBytes
  assert.ok(messageBytes > 65_536)
  let body = ""
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, maxRetries: 3, fetchImplementation: async () => { calls += 1; return new Response(body) } })
  const operations = [
    { limit: messageBytes, invoke: () => client.createDirectEmbedMessage("200", { embeds: [{ title: "Safe" }], nonce: "owned" }) },
    { limit: messageBytes, invoke: () => client.editDirectEmbedMessage("200", "300", { content: "", embeds: [{ title: "Safe" }] }) },
    { limit: messageBytes, invoke: () => client.getDirectMessage("200", "300", { maxResponseBytes: Number.MAX_SAFE_INTEGER } as never) },
    { limit: pageBytes, invoke: () => client.listDirectMessages("200", { limit: 50, maxResponseBytes: Number.MAX_SAFE_INTEGER } as never) },
  ]
  for (const operation of operations) {
    body = '"' + "a".repeat(operation.limit - 2) + '"'
    await operation.invoke()
    body = '"' + "a".repeat(operation.limit - 4) + 'é"'
    await operation.invoke()
    body += " "
    await assert.rejects(operation.invoke, /exceeded its local response bound/)
  }
  assert.equal(calls, operations.length * 3)
})

test("Discord direct static embed mutations never retry uncertain statuses or transport errors and keep private causes out", async () => {
  for (const status of [400, 408, 429, 503, "network"] as const) {
    for (const edit of [false, true]) {
      let calls = 0
      const records: RecordedObservation[] = []
      const client = new DiscordClient({ token: TOKEN, maxRetries: 3, observer: recordingObserver(records), fetchImplementation: async () => {
        calls += 1
        if (status === "network") throw new Error("private-payload-secret")
        return jsonResponse({ message: "private-payload-secret", retry_after: 0.001 }, status)
      } })
      await assert.rejects(async () => edit
        ? client.editDirectEmbedMessage("200", "300", { content: "private text", embeds: [{ title: "private title" }] })
        : client.createDirectEmbedMessage("200", { embeds: [{ title: "private title" }], nonce: "owned" }), (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.equal(error.message.includes("private"), false)
        assert.equal("cause" in error, false)
        assert.equal(error.message.includes("200"), false)
        return true
      })
      assert.equal(calls, 1)
      assert.equal(records[0]?.retries, 0)
      assert.equal(JSON.stringify(records).includes("private"), false)
    }
  }
})

test("Discord direct static embed exact reads suppress provider and network error evidence", async () => {
  for (const network of [false, true]) {
    const records: RecordedObservation[] = []
    const client = new DiscordClient({ token: TOKEN, maxRetries: 0, observer: recordingObserver(records), fetchImplementation: async () => {
      if (network) throw new Error("private-read-secret")
      return jsonResponse({ message: "private-read-secret" }, 400)
    } })
    for (const invoke of [() => client.getDirectMessage("200", "300"), () => client.listDirectMessages("200", { limit: 50 })]) {
      await assert.rejects(invoke, (error: unknown) => error instanceof Error && !error.message.includes("private-read-secret") && !("cause" in error))
    }
    assert.equal(JSON.stringify(records).includes("private-read-secret"), false)
  }
})

test("Discord direct static embed body-read failures are private and never retried", async () => {
  for (const edit of [false, true]) {
    let calls = 0
    const client = new DiscordClient({ token: TOKEN, maxRetries: 3, fetchImplementation: async () => {
      calls += 1
      const response = jsonResponse({})
      Object.defineProperty(response, "text", { value: async () => { throw new Error("private-body-read") } })
      return response
    } })
    await assert.rejects(() => edit
      ? client.editDirectEmbedMessage("200", "300", { content: "", embeds: [{ title: "Safe" }] })
      : client.createDirectEmbedMessage("200", { embeds: [{ title: "Safe" }], nonce: "owned" }), (error: unknown) => error instanceof Error && !error.message.includes("private-body-read") && !("cause" in error))
    assert.equal(calls, 1)
  }
})

test("Discord direct static embed transport propagates abort without disclosing its reason", async () => {
  for (const edit of [false, true]) {
    const controller = new AbortController()
    let calls = 0
    const client = new DiscordClient({ token: TOKEN, maxRetries: 3, fetchImplementation: async (_url, init) => {
      calls += 1
      assert.ok(init?.signal)
      controller.abort(new Error("private-abort-reason"))
      assert.equal(init.signal.aborted, true)
      throw init.signal.reason
    } })
    await assert.rejects(() => edit
      ? client.editDirectEmbedMessage("200", "300", { content: "", embeds: [{ title: "Safe" }] }, { signal: controller.signal })
      : client.createDirectEmbedMessage("200", { embeds: [{ title: "Safe" }], nonce: "owned" }, { signal: controller.signal }), (error: unknown) => error instanceof Error && !error.message.includes("private-abort-reason") && !("cause" in error))
    assert.equal(calls, 1)
  }
})

test("Discord client uses only exact bounded private-message read routes", async () => {
  const urls: string[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => {
      urls.push(String(input))
      return String(input).includes(`/${DIRECT_MESSAGE_ID}`)
        ? jsonResponse({ id: DIRECT_MESSAGE_ID })
        : jsonResponse([])
    },
    token: TOKEN,
  })

  await client.listDirectMessages(DIRECT_MESSAGE_CHANNEL_ID, {
    before: DIRECT_MESSAGE_ID,
    limit: 25,
  })
  await client.getDirectMessage(
    DIRECT_MESSAGE_CHANNEL_ID,
    DIRECT_MESSAGE_ID,
  )

  assert.deepEqual(urls, [
    `${API_BASE_URL}/channels/${DIRECT_MESSAGE_CHANNEL_ID}/messages?before=${DIRECT_MESSAGE_ID}&limit=25`,
    `${API_BASE_URL}/channels/${DIRECT_MESSAGE_CHANNEL_ID}/messages/${DIRECT_MESSAGE_ID}`,
  ])
  assert.throws(
    () => client.listDirectMessages(DIRECT_MESSAGE_CHANNEL_ID, {
      after: DIRECT_MESSAGE_ID,
      limit: 25,
    }),
    /supports only an exact before cursor/,
  )
  assert.throws(
    () => client.listDirectMessages(DIRECT_MESSAGE_CHANNEL_ID, {
      around: DIRECT_MESSAGE_ID,
      limit: 25,
    }),
    /supports only an exact before cursor/,
  )
})

test("Discord client suppresses private-message mentions and never retries mutations", async () => {
  const requests: Array<{
    auditReason: string | null
    body: string | null
    method: string | undefined
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        auditReason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        body: init?.body === undefined ? null : String(init.body),
        method: init?.method,
        url: String(input),
      })
      return init?.method === "DELETE"
        ? new Response(null, { status: 204 })
        : jsonResponse({ id: DIRECT_MESSAGE_ID })
    },
    token: TOKEN,
  })

  await client.createDirectMessage(DIRECT_MESSAGE_CHANNEL_ID, {
    content: `Hello <@${DIRECT_MESSAGE_USER_ID}>`,
    nonce: "direct-message-nonce",
    replyToMessageId: DIRECT_MESSAGE_REPLY_ID,
  })
  await client.editDirectMessage(
    DIRECT_MESSAGE_CHANNEL_ID,
    DIRECT_MESSAGE_ID,
    "Edited @everyone",
  )
  await client.deleteDirectMessage(
    DIRECT_MESSAGE_CHANNEL_ID,
    DIRECT_MESSAGE_ID,
  )

  assert.deepEqual(requests, [{
    auditReason: null,
    body: JSON.stringify({
      allowed_mentions: {
        parse: [],
        replied_user: false,
      },
      content: `Hello <@${DIRECT_MESSAGE_USER_ID}>`,
      enforce_nonce: true,
      message_reference: {
        channel_id: DIRECT_MESSAGE_CHANNEL_ID,
        fail_if_not_exists: true,
        message_id: DIRECT_MESSAGE_REPLY_ID,
        type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
      },
      nonce: "direct-message-nonce",
    }),
    method: "POST",
    url: `${API_BASE_URL}/channels/${DIRECT_MESSAGE_CHANNEL_ID}/messages`,
  }, {
    auditReason: null,
    body: JSON.stringify({
      allowed_mentions: {
        parse: [],
        replied_user: false,
      },
      content: "Edited @everyone",
    }),
    method: "PATCH",
    url: `${API_BASE_URL}/channels/${DIRECT_MESSAGE_CHANNEL_ID}/messages/${DIRECT_MESSAGE_ID}`,
  }, {
    auditReason: null,
    body: null,
    method: "DELETE",
    url: `${API_BASE_URL}/channels/${DIRECT_MESSAGE_CHANNEL_ID}/messages/${DIRECT_MESSAGE_ID}`,
  }])

  let attempts = 0
  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      attempts += 1
      return jsonResponse({ message: "rate limited", retry_after: 0 }, 429)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  for (const mutation of [
    () => rateLimited.createDirectMessageChannel(DIRECT_MESSAGE_USER_ID),
    () => rateLimited.createDirectMessage(DIRECT_MESSAGE_CHANNEL_ID, {
      content: "One shot",
      nonce: "direct-message-nonce",
    }),
    () => rateLimited.createDirectComponentMessage(DIRECT_MESSAGE_CHANNEL_ID, {
      components: [{ content: "One shot component", type: 10 }],
      nonce: "component-nonce",
    }),
    () => rateLimited.createDirectAttachmentMessage(DIRECT_MESSAGE_CHANNEL_ID, {
      bytes: new Uint8Array([1]),
      filename: "private.bin",
      nonce: "attachment-nonce",
    }),
    () => rateLimited.editDirectMessage(
      DIRECT_MESSAGE_CHANNEL_ID,
      DIRECT_MESSAGE_ID,
      "One shot edit",
    ),
    () => rateLimited.editDirectComponentMessage(
      DIRECT_MESSAGE_CHANNEL_ID,
      DIRECT_MESSAGE_ID,
      {
        components: [{ content: "One shot component edit", type: 10 }],
        flags: DISCORD_MESSAGE_FLAGS.isComponentsV2,
      },
    ),
    () => rateLimited.deleteDirectMessage(
      DIRECT_MESSAGE_CHANNEL_ID,
      DIRECT_MESSAGE_ID,
    ),
  ]) {
    await assert.rejects(mutation, DiscordApiError)
  }
  assert.equal(attempts, 7)
})

test("Discord client sends exact private static Components V2 contracts", async () => {
  const requests: Array<{
    body: Record<string, unknown>
    method: string | undefined
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        method: init?.method,
        url: String(input),
      })
      return jsonResponse({ id: DIRECT_MESSAGE_ID })
    },
    token: TOKEN,
  })
  const components = [{ content: "Private static layout", type: 10 as const }]

  await client.createDirectComponentMessage(DIRECT_MESSAGE_CHANNEL_ID, {
    components,
    nonce: "component-nonce",
    replyToMessageId: DIRECT_MESSAGE_REPLY_ID,
  })
  await client.editDirectComponentMessage(
    DIRECT_MESSAGE_CHANNEL_ID,
    DIRECT_MESSAGE_ID,
    { components, flags: DISCORD_MESSAGE_FLAGS.isComponentsV2 },
  )

  assert.deepEqual(requests, [{
    body: {
      allowed_mentions: { parse: [], replied_user: false },
      components,
      enforce_nonce: true,
      flags: DISCORD_MESSAGE_FLAGS.isComponentsV2,
      message_reference: {
        channel_id: DIRECT_MESSAGE_CHANNEL_ID,
        fail_if_not_exists: true,
        message_id: DIRECT_MESSAGE_REPLY_ID,
        type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
      },
      nonce: "component-nonce",
    },
    method: "POST",
    url: `${API_BASE_URL}/channels/${DIRECT_MESSAGE_CHANNEL_ID}/messages`,
  }, {
    body: {
      allowed_mentions: { parse: [], replied_user: false },
      components,
      flags: DISCORD_MESSAGE_FLAGS.isComponentsV2,
    },
    method: "PATCH",
    url: `${API_BASE_URL}/channels/${DIRECT_MESSAGE_CHANNEL_ID}/messages/${DIRECT_MESSAGE_ID}`,
  }])

  assert.throws(
    () => client.editDirectComponentMessage(
      DIRECT_MESSAGE_CHANNEL_ID,
      DIRECT_MESSAGE_ID,
      { components, flags: 0 } as unknown as Parameters<
        DiscordClient["editDirectComponentMessage"]
      >[2],
    ),
    /preserve the exact IS_COMPONENTS_V2 flag/,
  )
  assert.equal(requests.length, 2)
})

test("Discord client sends one exact private attachment without retry or URL fields", async () => {
  let capturedBody: FormData | null = null
  let capturedMethod: string | undefined
  let capturedUrl = ""
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      capturedBody = init?.body as FormData
      capturedMethod = init?.method
      capturedUrl = String(input)
      return jsonResponse({ id: DIRECT_MESSAGE_ID })
    },
    token: TOKEN,
  })

  await client.createDirectAttachmentMessage(DIRECT_MESSAGE_CHANNEL_ID, {
    bytes: new Uint8Array([1, 2, 3, 4]),
    content: "Requested report attached",
    description: "Reviewed report",
    filename: "private-report.bin",
    nonce: "private-attachment-nonce",
    replyToMessageId: DIRECT_MESSAGE_REPLY_ID,
  })

  assert.equal(capturedMethod, "POST")
  assert.equal(
    capturedUrl,
    `${API_BASE_URL}/channels/${DIRECT_MESSAGE_CHANNEL_ID}/messages`,
  )
  const body = capturedBody as unknown as FormData
  assert.ok(body instanceof FormData)
  const payloadValue = body.get("payload_json")
  assert.equal(typeof payloadValue, "string")
  assert.deepEqual(JSON.parse(payloadValue as string), {
    allowed_mentions: { parse: [], replied_user: false },
    attachments: [{
      description: "Reviewed report",
      filename: "private-report.bin",
      id: "0",
    }],
    content: "Requested report attached",
    enforce_nonce: true,
    message_reference: {
      channel_id: DIRECT_MESSAGE_CHANNEL_ID,
      fail_if_not_exists: true,
      message_id: DIRECT_MESSAGE_REPLY_ID,
      type: DISCORD_MESSAGE_REFERENCE_TYPES.default,
    },
    nonce: "private-attachment-nonce",
  })
  const file = body.get("files[0]")
  assert.ok(file instanceof Blob)
  assert.equal(file.size, 4)
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), new Uint8Array([1, 2, 3, 4]))
  assert.doesNotMatch(
    JSON.stringify(JSON.parse(payloadValue as string)),
    /guild_id|https?:|url|base64/i,
  )

  let attempts = 0
  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      attempts += 1
      return jsonResponse({ message: "rate limited", retry_after: 0 }, 429)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.createDirectAttachmentMessage(DIRECT_MESSAGE_CHANNEL_ID, {
      bytes: new Uint8Array([1]),
      filename: "private.bin",
      nonce: "attachment-nonce",
    }),
    DiscordApiError,
  )
  assert.equal(attempts, 1)

  const privateMarker = "private-filename-must-not-escape"
  const refused = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({ message: privateMarker }, 400),
    token: TOKEN,
  })
  await assert.rejects(
    refused.createDirectAttachmentMessage(DIRECT_MESSAGE_CHANNEL_ID, {
      bytes: new Uint8Array([1]),
      filename: "private.bin",
      nonce: "attachment-nonce",
    }),
    (error: unknown) => (
      error instanceof DiscordApiError
      && !error.message.includes(privateMarker)
      && /request failed/.test(error.message)
    ),
  )

  for (const input of [
    {
      bytes: new Uint8Array(),
      filename: "private.bin",
      nonce: "attachment-nonce",
    },
    {
      bytes: new Uint8Array([1]),
      filename: "../private.bin",
      nonce: "attachment-nonce",
    },
    {
      bytes: new Uint8Array([1]),
      description: " ",
      filename: "private.bin",
      nonce: "attachment-nonce",
    },
    {
      bytes: new Uint8Array([1]),
      filename: "private.bin",
      nonce: "",
    },
  ]) {
    assert.throws(
      () => client.createDirectAttachmentMessage(
        DIRECT_MESSAGE_CHANNEL_ID,
        input,
      ),
      RangeError,
    )
  }
})

test("Discord client uses the current paginated message pin route", async () => {
  let requestUrl = ""
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => {
      requestUrl = String(input)
      return jsonResponse({ has_more: false, items: [] })
    },
    token: TOKEN,
  })

  await client.listMessagePins("200", {
    before: "2026-08-20T12:34:56.000Z",
    limit: 25,
  })

  assert.equal(
    requestUrl,
    `${API_BASE_URL}/channels/200/messages/pins?before=2026-08-20T12%3A34%3A56.000Z&limit=25`,
  )
})

test("Discord client validates message pin pagination before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ has_more: false, items: [] })
    },
    token: TOKEN,
  })

  assert.throws(() => client.listMessagePins("invalid"), /channel ID/)
  assert.throws(() => client.listMessagePins("200", { limit: 51 }), /between 1 and 50/)
  assert.throws(
    () => client.listMessagePins("200", { before: "yesterday" }),
    /ISO 8601 timestamp/,
  )
  assert.equal(requests, 0)
})

test("Discord client encodes bounded guild audit-log filters and cursors", async () => {
  let requestUrl = ""
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => {
      requestUrl = String(input)
      return jsonResponse({ audit_log_entries: [] })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  await client.getGuildAuditLog("100", {
    actionType: 22,
    actorUserId: "200",
    before: "300",
    limit: 51,
  })

  const url = new URL(requestUrl)
  assert.equal(url.pathname, "/api/v10/guilds/100/audit-logs")
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    action_type: "22",
    before: "300",
    limit: "51",
    user_id: "200",
  })
  assert.deepEqual(records, [{
    completions: [{ outcome: "ok" }],
    operation: "get_guild_audit_log",
    retries: 0,
    runs: 1,
  }])
  assert.equal(JSON.stringify(records).includes("100"), false)
})

test("Discord audit-log forward pages encode exact target filters without changing observation privacy", async () => {
  let requestUrl = ""
  let requestSignal: AbortSignal | null | undefined
  const records: RecordedObservation[] = []
  const client = new DiscordClient({ token: TOKEN, observer: recordingObserver(records), fetchImplementation: async (input, init) => {
    requestUrl = String(input)
    requestSignal = init?.signal
    return jsonResponse({ audit_log_entries: [], users: [{ username: "private-profile" }] })
  } })
  const signal = new AbortController().signal
  await client.getGuildAuditLog("100", { after: "0", targetId: "300", actorUserId: "200", actionType: 11, limit: 3, signal } as never)
  const url = new URL(requestUrl)
  assert.equal(url.origin, "https://discord.com")
  assert.equal(url.pathname, "/api/v10/guilds/100/audit-logs")
  assert.deepEqual(Object.fromEntries(url.searchParams), { action_type: "11", after: "0", limit: "3", target_id: "300", user_id: "200" })
  assert.ok(requestSignal)
  assert.doesNotMatch(JSON.stringify(records), /private-profile|target_id|user_id|100|200|300/u)
})

test("Discord audit-log target filters reject noncanonical or malformed IDs before HTTP", () => {
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse({ audit_log_entries: [] }) } })
  for (const targetId of ["0", "01", "18446744073709551616", "", "-1", "1.0", "1e2", " 100", "invite-code", null, 100, {}, []]) {
    assert.throws(() => client.getGuildAuditLog("100", { targetId } as never), RangeError)
  }
  assert.throws(() => client.getGuildAuditLog("100", { after: "0", before: "200", targetId: "300" } as never), RangeError)
  assert.equal(calls, 0)
})

test("Discord client uses documented bounded member-directory routes", async () => {
  const requests: Array<{ method: string | undefined; url: string }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method, url: String(input) })
      return jsonResponse([])
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  await client.listGuildMembers("100", { after: "200", limit: 25 })
  await client.searchGuildMembers("100", { limit: 10, query: "alpha beta" })

  assert.deepEqual(requests, [
    {
      method: "GET",
      url: `${API_BASE_URL}/guilds/100/members?after=200&limit=25`,
    },
    {
      method: "GET",
      url: `${API_BASE_URL}/guilds/100/members/search?limit=10&query=alpha+beta`,
    },
  ])
  assert.deepEqual(records.map(({ operation }) => operation), [
    "list_guild_members",
    "search_guild_members",
  ])
})

test("Discord client validates member-directory requests before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse([])
    },
    token: TOKEN,
  })

  assert.throws(() => client.getGuildMember("invalid", "200"), /guild ID/)
  assert.throws(() => client.getGuildMember("100", "0"), /user ID/)
  assert.throws(() => client.listGuildMembers("100", { after: "0" }), /after cursor/)
  assert.throws(() => client.listGuildMembers("100", { limit: 101 }), /between 1 and 100/)
  assert.throws(
    () => client.searchGuildMembers("100", { query: "x" }),
    /2-100/,
  )
  assert.throws(
    () => client.searchGuildMembers("100", { query: " alpha " }),
    /trimmed characters/,
  )
  assert.throws(
    () => client.searchGuildMembers("100", { query: "alpha\n" }),
    /trimmed characters/,
  )
  assert.throws(
    () => client.searchGuildMembers("100", { limit: 26, query: "alpha" }),
    /between 1 and 25/,
  )
  assert.equal(requests, 0)
})

test("Discord client keeps member and message search queries out of failures", async () => {
  const privateQuery = "private-member-query"
  const apiClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      message: `Rejected ${privateQuery}`,
    }, 400),
    token: TOKEN,
  })
  await assert.rejects(
    () => apiClient.searchGuildMembers("100", { query: privateQuery }),
    (error: unknown) => {
      assert.ok(error instanceof DiscordApiError)
      assert.equal(error.route, "/guilds/100/members/search")
      assert.doesNotMatch(error.message, new RegExp(privateQuery))
      assert.doesNotMatch(error.route, /\?/)
      return true
    },
  )

  const networkClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(`Failed URL containing ${privateQuery}`)
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => networkClient.searchGuildMessages("100", { content: privateQuery }),
    (error: unknown) => {
      assert.doesNotMatch(String(error), new RegExp(privateQuery))
      assert.doesNotMatch(String(error), /\?/)
      assert.equal((error as Error & { cause?: unknown }).cause, undefined)
      return true
    },
  )
})

test("Discord client rejects invalid guild audit-log inputs before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ audit_log_entries: [] })
    },
    token: TOKEN,
  })

  assert.throws(() => client.getGuildAuditLog("invalid"), /guild ID/)
  assert.throws(
    () => client.getGuildAuditLog("18446744073709551616"),
    /guild ID/,
  )
  assert.throws(
    () => client.getGuildAuditLog("100", { actorUserId: "invalid" }),
    /actor user ID/,
  )
  assert.throws(
    () => client.getGuildAuditLog("100", { after: "200", before: "300" }),
    /mutually exclusive/,
  )
  assert.throws(
    () => client.getGuildAuditLog("100", { limit: 101 }),
    /between 1 and 100/,
  )
  assert.throws(
    () => client.getGuildAuditLog("100", { actionType: 0 }),
    /positive safe integer/,
  )
  assert.equal(requests, 0)
})

test("Discord client enforces pagination bounds outside the MCP adapter", () => {
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse([]),
    token: TOKEN,
  })

  assert.throws(
    () => client.listMessages("200", { limit: 101 }),
    /between 1 and 100/,
  )
  assert.throws(
    () => client.listMessages("200", { after: "1", before: "2" }),
    /mutually exclusive/,
  )
  assert.throws(
    () => client.listCurrentUserGuilds({ limit: 201 }),
    /between 1 and 200/,
  )
  assert.rejects(
    () => client.listCurrentUserGuildMemberships({ limit: 201 }),
    /between 1 and 200/,
  )
})

test("Discord client projects bot guild membership to IDs at the REST boundary", async () => {
  const privateGuildName = "private-guild-name"
  let requestUrl = ""
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => {
      requestUrl = String(input)
      return jsonResponse([
        {
          features: ["COMMUNITY"],
          icon: "private-icon",
          id: "100",
          name: privateGuildName,
          permissions: "8",
        },
        {
          approximate_member_count: 99,
          id: "200",
          name: "another-private-name",
        },
      ])
    },
    token: TOKEN,
  })

  const result = await client.listCurrentUserGuildMemberships({
    after: "0",
    limit: DISCORD_LIMITS.currentUserGuilds,
  })

  assert.equal(
    requestUrl,
    `${API_BASE_URL}/users/@me/guilds?after=0&limit=200&with_counts=false`,
  )
  assert.deepEqual(result, {
    discardedFieldCount: 6,
    guildIds: ["100", "200"],
  })
  assert.equal(JSON.stringify(result).includes(privateGuildName), false)
  assert.equal(JSON.stringify(result).includes("private-icon"), false)
})

test("Discord client rejects malformed bot guild-membership evidence", async () => {
  const invalidResponses: unknown[] = [
    {},
    [null],
    [{ id: "0" }],
    [{ id: "001" }],
    [{ id: "100" }, { id: "100" }],
    [{ id: "18446744073709551616" }],
  ]
  for (const response of invalidResponses) {
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse(response),
      token: TOKEN,
    })
    await assert.rejects(
      client.listCurrentUserGuildMemberships({ limit: 2 }),
      (error: unknown) => (
        error instanceof Error
        && error.name === "DiscordTransportError"
        && /invalid bot guild-membership evidence/.test(error.message)
      ),
    )
  }

  const oversizedPage = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse([
      { id: "100" },
      { id: "200" },
    ]),
    token: TOKEN,
  })
  await assert.rejects(
    oversizedPage.listCurrentUserGuildMemberships({ limit: 1 }),
    /invalid bot guild-membership evidence/,
  )
})

test("Discord client leaves one exact guild with a non-retried empty DELETE", async () => {
  const requests: Array<{
    body: unknown
    method: string
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: init?.body ?? null,
        method: init?.method ?? "GET",
        url: String(input),
      })
      return new Response(null, { status: 204 })
    },
    token: TOKEN,
  })

  await client.leaveGuild("100")

  assert.deepEqual(requests, [{
    body: null,
    method: "DELETE",
    url: `${API_BASE_URL}/users/@me/guilds/100`,
  }])
  await assert.rejects(client.leaveGuild("bad"), /departure guild ID/)

  let rateLimitedAttempts = 0
  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      rateLimitedAttempts += 1
      return new Response(JSON.stringify({
        message: "rate limited",
        retry_after: 0.001,
      }), {
        headers: { "Content-Type": "application/json" },
        status: 429,
      })
    },
    maxRetries: 3,
    sleep: async () => {
      throw new Error("Guild departure must not retry")
    },
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.leaveGuild("100"),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  assert.equal(rateLimitedAttempts, 1)
})

test("Discord client suppresses guild-inventory and departure failure details", async () => {
  const privateMarker = "private-guild-membership-detail"
  const refused = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => new Response(
      JSON.stringify({ code: 50_013, message: privateMarker }),
      { status: 403 },
    ),
    token: TOKEN,
  })

  for (const operation of [
    () => refused.listCurrentUserGuilds({ after: "900" }),
    () => refused.listCurrentUserGuildMemberships({ after: "900" }),
    () => refused.leaveGuild("100"),
  ]) {
    await assert.rejects(
      operation,
      (error: unknown) => (
        error instanceof DiscordApiError
        && error.message.includes("request failed")
        && !error.message.includes(privateMarker)
        && error.cause === undefined
      ),
    )
  }

  const unavailable = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(privateMarker)
    },
    token: TOKEN,
  })
  for (const operation of [
    () => unavailable.listCurrentUserGuilds({ after: "900" }),
    () => unavailable.listCurrentUserGuildMemberships({ after: "900" }),
    () => unavailable.leaveGuild("100"),
  ]) {
    await assert.rejects(
      operation,
      (error: unknown) => (
        error instanceof Error
        && error.name === "DiscordTransportError"
        && error.cause === undefined
        && error.message.includes("request failed")
        && !error.message.includes(privateMarker)
      ),
    )
  }
})

test("Discord client encodes native guild search filters as repeated bounded query values", async () => {
  let requestUrl = ""
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => {
      requestUrl = String(input)
      return jsonResponse({
        doing_deep_historical_index: false,
        messages: [],
        total_results: 0,
      })
    },
    token: TOKEN,
  })

  await client.searchGuildMessages("100", {
    attachmentExtensions: ["log", "txt"],
    authorIds: ["300", "301"],
    authorTypes: ["bot", "-webhook"],
    channelIds: ["200", "201"],
    content: "deploy failed",
    has: ["file", "-poll"],
    includeNsfw: false,
    limit: 25,
    maxId: "999",
    mentionEveryone: false,
    minId: "100",
    offset: 25,
    pinned: true,
    slop: 3,
    sortBy: "timestamp",
    sortOrder: "desc",
  })

  const url = new URL(requestUrl)
  assert.equal(url.pathname, "/api/v10/guilds/100/messages/search")
  assert.deepEqual(url.searchParams.getAll("channel_id"), ["200", "201"])
  assert.deepEqual(url.searchParams.getAll("author_id"), ["300", "301"])
  assert.deepEqual(url.searchParams.getAll("author_type"), ["bot", "-webhook"])
  assert.deepEqual(url.searchParams.getAll("has"), ["file", "-poll"])
  assert.deepEqual(url.searchParams.getAll("attachment_extension"), ["log", "txt"])
  assert.equal(url.searchParams.get("content"), "deploy failed")
  assert.equal(url.searchParams.get("include_nsfw"), "false")
  assert.equal(url.searchParams.get("mention_everyone"), "false")
  assert.equal(url.searchParams.get("pinned"), "true")
  assert.equal(url.searchParams.get("sort_by"), "timestamp")
  assert.equal(url.searchParams.get("sort_order"), "desc")
})

test("Discord client rejects invalid native search bounds and runtime enum values", () => {
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({}),
    token: TOKEN,
  })

  assert.throws(
    () => client.searchGuildMessages("100", { limit: 26 }),
    /between 1 and 25/,
  )
  assert.throws(
    () => client.searchGuildMessages("100", { offset: 9_976 }),
    /between 0 and 9975/,
  )
  assert.throws(
    () => client.searchGuildMessages("100", { content: "find", slop: 101 }),
    /between 0 and 100/,
  )
  assert.throws(
    () => client.searchGuildMessages("100", { slop: 2 }),
    /requires content/,
  )
  assert.throws(
    () => client.searchGuildMessages("100", {
      sortBy: "relevance",
      sortOrder: "desc",
    }),
    /cannot accompany relevance/,
  )
  assert.throws(
    () => client.searchGuildMessages("100", {
      authorTypes: ["robot" as never],
    }),
    /unsupported value "robot"/,
  )
  assert.throws(
    () => client.searchGuildMessages("100", { channelIds: ["not-a-snowflake"] }),
    /values must be Discord snowflakes/,
  )
  assert.throws(
    () => client.searchGuildMessages("100", { maxId: "100", minId: "100" }),
    /minimum ID must be less than maximum ID/,
  )
})

test("Discord client returns Discord search indexing progress without retrying", async () => {
  let calls = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      calls += 1
      return jsonResponse({
        code: 110000,
        documents_indexed: 42,
        message: "Index not yet available",
        retry_after: 1.25,
      }, 202)
    },
    token: TOKEN,
  })

  const result = await client.searchGuildMessages("100", { content: "deploy" })

  assert.deepEqual(result, {
    code: 110000,
    documents_indexed: 42,
    message: "Index not yet available",
    retry_after: 1.25,
  })
  assert.equal(calls, 1)
})

test("Discord client targets role, member, thread-member, and thread-list routes", async () => {
  const requests: string[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => {
      const url = String(input)
      requests.push(url)
      if (url.endsWith("/roles")) return jsonResponse([])
      if (url.includes("/thread-members/")) {
        return jsonResponse({
          flags: 0,
          id: "200",
          join_timestamp: "2026-08-14T00:00:00.000Z",
          user_id: "101",
        })
      }
      if (url.includes("/members/")) return jsonResponse({ roles: [] })
      return jsonResponse({ has_more: false, threads: [] })
    },
    token: TOKEN,
  })

  await client.getGuildRoles("100")
  await client.getGuildMember("100", "101")
  await client.getThreadMember("200", "101")
  await client.listActiveGuildThreads("100")
  await client.listPublicArchivedThreads("200", {
    before: "2026-08-14T00:00:00.000Z",
    limit: 25,
  })
  await client.listPrivateArchivedThreads("200", { limit: 20 })
  await client.listJoinedPrivateArchivedThreads("200", { before: "300", limit: 15 })

  assert.deepEqual(requests, [
    `${API_BASE_URL}/guilds/100/roles`,
    `${API_BASE_URL}/guilds/100/members/101`,
    `${API_BASE_URL}/channels/200/thread-members/101?with_member=false`,
    `${API_BASE_URL}/guilds/100/threads/active`,
    `${API_BASE_URL}/channels/200/threads/archived/public?before=2026-08-14T00%3A00%3A00.000Z&limit=25`,
    `${API_BASE_URL}/channels/200/threads/archived/private?limit=20`,
    `${API_BASE_URL}/channels/200/users/@me/threads/archived/private?before=300&limit=15`,
  ])
  assert.throws(
    () => client.listPublicArchivedThreads("200", { limit: 101 }),
    /between 2 and 100/,
  )
  assert.throws(
    () => client.listPublicArchivedThreads("200", { limit: 1 }),
    /between 2 and 100/,
  )
  assert.throws(
    () => client.listPublicArchivedThreads("200", { before: "tomorrow" }),
    /ISO 8601 timestamp/,
  )
  assert.throws(
    () => client.listJoinedPrivateArchivedThreads("200", { before: "not-a-snowflake" }),
    /Discord snowflake/,
  )
  assert.throws(
    () => client.getThreadMember("not-a-snowflake", "101"),
    /exact thread-member lookup requires snowflake IDs/,
  )
})

test("Discord client retries short rate limits using Discord retry timing", async () => {
  const waits: number[] = []
  let calls = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      calls += 1
      if (calls === 1) {
        return jsonResponse({
          global: false,
          message: "rate limited",
          retry_after: 0.012,
        }, 429)
      }
      return jsonResponse({ bot: true, id: "1", username: "bot" })
    },
    sleep: async (milliseconds) => {
      waits.push(milliseconds)
    },
    token: TOKEN,
  })

  const user = await client.getCurrentUser()

  assert.equal(user.id, "1")
  assert.equal(calls, 2)
  assert.deepEqual(waits, [12])
})

test("Discord client retries replay-safe GET transport failures with bounded backoff", async () => {
  const records: RecordedObservation[] = []
  const waits: number[] = []
  let calls = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      calls += 1
      if (calls === 1) throw new Error("temporary network failure")
      return jsonResponse({ bot: true, id: "1", username: "bot" })
    },
    observer: recordingObserver(records),
    sleep: async (milliseconds) => {
      waits.push(milliseconds)
    },
    token: TOKEN,
  })

  const user = await client.getCurrentUser()

  assert.equal(user.id, "1")
  assert.equal(calls, 2)
  assert.deepEqual(waits, [100])
  assert.deepEqual(records, [{
    completions: [{ outcome: "ok" }],
    operation: "get_current_user",
    retries: 1,
    runs: 1,
  }])
})

test("Discord client retries only selected transient GET responses", async (context) => {
  for (const [status, expectedWait] of [
    [502, 100],
    [503, 7],
    [504, 100],
  ] as const) {
    await context.test(String(status), async () => {
      const waits: number[] = []
      let calls = 0
      const client = new DiscordClient({
        apiBaseUrl: API_BASE_URL,
        fetchImplementation: async () => {
          calls += 1
          if (calls === 1) {
            return jsonResponse(
              { message: "temporary service failure" },
              status,
              status === 503 ? { "Retry-After": "0.007" } : {},
            )
          }
          return jsonResponse({ bot: true, id: "1", username: "bot" })
        },
        sleep: async (milliseconds) => {
          waits.push(milliseconds)
        },
        token: TOKEN,
      })

      assert.equal((await client.getCurrentUser()).id, "1")
      assert.equal(calls, 2)
      assert.deepEqual(waits, [expectedWait])
    })
  }

  let calls = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      calls += 1
      return jsonResponse({ message: "non-selected server failure" }, 500)
    },
    sleep: async () => {
      throw new Error("HTTP 500 must not be retried")
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => client.getCurrentUser(),
    (error: unknown) => error instanceof DiscordApiError && error.status === 500,
  )
  assert.equal(calls, 1)
})

test("Discord client preserves bounded final evidence after exhausted GET retries", async () => {
  const records: RecordedObservation[] = []
  const waits: number[] = []
  let calls = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      calls += 1
      throw new Error("temporary network failure")
    },
    maxRetries: 2,
    observer: recordingObserver(records),
    sleep: async (milliseconds) => {
      waits.push(milliseconds)
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.getCurrentUser(),
    (error: unknown) => (
      error instanceof Error
      && error.message.includes("after 3 attempts")
      && (error as { operationalCategory?: unknown }).operationalCategory === "network-error"
    ),
  )
  assert.equal(calls, 3)
  assert.deepEqual(waits, [100, 200])
  assert.equal(records[0]?.retries, 2)
  assert.deepEqual(records[0]?.completions, [{
    errorCategory: "network-error",
    outcome: "error",
  }])
})

test("Discord client cancels an automatic GET retry during backoff", async () => {
  const controller = new AbortController()
  const records: RecordedObservation[] = []
  let calls = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      calls += 1
      throw new Error("temporary network failure")
    },
    observer: recordingObserver(records),
    sleep: async () => {
      controller.abort()
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.getCurrentUser({ signal: controller.signal }),
    (error: unknown) => (
      error instanceof Error
      && (error as { operationalCategory?: unknown }).operationalCategory === "cancelled"
    ),
  )
  assert.equal(calls, 1)
  assert.equal(records[0]?.retries, 1)
  assert.deepEqual(records[0]?.completions, [{
    errorCategory: "cancelled",
    outcome: "error",
  }])
})

test("Discord client does not retry a rate limit without trustworthy bounded delay", async () => {
  for (const body of [
    { message: "missing delay" },
    { message: "negative delay", retry_after: -1 },
  ]) {
    let calls = 0
    let sleeps = 0
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => {
        calls += 1
        return jsonResponse(body, 429)
      },
      sleep: async () => {
        sleeps += 1
      },
      token: TOKEN,
    })

    await assert.rejects(
      () => client.getCurrentUser(),
      (error: unknown) => (
        error instanceof DiscordApiError
        && error.status === 429
        && error.retryAfterMs === undefined
      ),
    )
    assert.equal(calls, 1)
    assert.equal(sleeps, 0)
  }
})

test("Discord client enforces non-replayable methods even without endpoint opt-outs", async () => {
  const methods: string[] = []
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      methods.push(init?.method || "GET")
      return jsonResponse({ message: "rate limited", retry_after: 0 }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.createMessage("200", {
      allowedMentions: { parse: [], replied_user: false },
      content: "one delivery only",
      nonce: "stable-nonce",
    }),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  await assert.rejects(
    () => client.editMessage("200", "300", {
      allowedMentions: { parse: [], replied_user: false },
      content: "one edit only",
    }),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  await assert.rejects(
    () => client.addOwnReaction("200", "300", "ok"),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  await assert.rejects(
    () => client.deleteOwnReaction("200", "300", "ok"),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )

  assert.deepEqual(methods, ["POST", "PATCH", "PUT", "DELETE"])
  assert.equal(sleeps, 0)
})

test("Discord client trims a separator-heavy test transport origin once", async () => {
  const requests: string[] = []
  const client = new DiscordClient({
    apiBaseUrl: `${API_BASE_URL}${"/".repeat(512)}`,
    fetchImplementation: async (input) => {
      requests.push(String(input))
      return jsonResponse({ bot: true, id: "1", username: "bot" })
    },
    token: TOKEN,
  })

  await client.getCurrentUser()

  assert.deepEqual(requests, [`${API_BASE_URL}/users/@me`])
})

test("Discord client observes only fixed REST operations, outcomes, status, and retries", async () => {
  const records: RecordedObservation[] = []
  let calls = 0
  const privateChannelId = "299999999999999999"
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      calls += 1
      if (calls === 1) {
        return jsonResponse(
          { message: "private rate-limit detail", retry_after: 0 },
          429,
          { "X-RateLimit-Scope": "shared" },
        )
      }
      if (calls === 3) {
        return jsonResponse({ message: "private forbidden detail" }, 403)
      }
      return jsonResponse([])
    },
    observer: recordingObserver(records),
    sleep: async () => undefined,
    token: TOKEN,
  })

  await client.listMessages(privateChannelId)
  await assert.rejects(() => client.getChannel(privateChannelId), DiscordApiError)

  assert.deepEqual(records, [
    {
      completions: [{ outcome: "ok" }],
      operation: "list_messages",
      responses: [{ sharedRateLimit: true, statusCode: 429 }],
      retries: 1,
      runs: 1,
    },
    {
      completions: [{
        errorCategory: "discord-client-error" satisfies OperationalErrorCategory,
        outcome: "error",
        statusCode: 403,
      }],
      operation: "get_channel",
      responses: [{ sharedRateLimit: false, statusCode: 403 }],
      retries: 0,
      runs: 1,
    },
  ])
  const observed = JSON.stringify(records)
  assert.equal(observed.includes(privateChannelId), false)
  assert.equal(observed.includes("private"), false)
  assert.equal(observed.includes(TOKEN), false)
})

test("Discord client isolates response-observer failures from request behavior", async () => {
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      bot: true,
      id: "1",
      username: "bot",
    }),
    observer: {
      startDiscordRequest() {
        return {
          end() {},
          response() {
            throw new Error("observer failed")
          },
          retry() {},
          run<T>(callback: () => Promise<T>) {
            return callback()
          },
        }
      },
    },
    token: TOKEN,
  })

  const user = await client.getCurrentUser()

  assert.equal(user.id, "1")
})

test("Discord client classifies transport timeout and caller cancellation without details", async () => {
  const categories: OperationalErrorCategory[] = []
  const observer = {
    startDiscordRequest() {
      return {
        end(completion: OperationCompletion) {
          if (completion.errorCategory) categories.push(completion.errorCategory)
        },
        response() {},
        retry() {},
        run<T>(callback: () => Promise<T>) {
          return callback()
        },
      }
    },
  }
  const timeoutClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true })
    }),
    observer,
    requestTimeoutMs: 1,
    token: TOKEN,
  })
  await assert.rejects(() => timeoutClient.getCurrentUser())

  const cancellation = new AbortController()
  cancellation.abort()
  const cancelledClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      throw init?.signal?.reason
    },
    observer,
    token: TOKEN,
  })
  await assert.rejects(() => cancelledClient.getCurrentUser({ signal: cancellation.signal }))

  assert.deepEqual(categories, ["timeout", "cancelled"])
})

test("Discord client surfaces long rate limits without sleeping", async () => {
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      message: "rate limited",
      retry_after: 30,
    }, 429),
    maxAutomaticRetryWaitMs: 100,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.getCurrentUser(),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && error.retryAfterMs === 30_000
    ),
  )
  assert.equal(sleeps, 0)
})

test("Discord client redacts the bot token from API and network errors", async () => {
  const apiClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      code: 50_013,
      message: `Missing permissions for ${TOKEN}`,
    }, 403, { "x-ratelimit-reset-after": "0.1" }),
    token: TOKEN,
  })
  await assert.rejects(
    () => apiClient.getCurrentUser(),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.code === 50_013
      && error.retryAfterMs === undefined
      && error.message.includes("[redacted]")
      && !error.message.includes(TOKEN)
    ),
  )

  const networkClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(`network exposed ${TOKEN}`)
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => networkClient.getCurrentUser(),
    (error: unknown) => (
      error instanceof Error
      && error.message.includes("[redacted]")
      && !error.message.includes(TOKEN)
    ),
  )
})

test("Discord client sends deletion bodies and audit reasons without response parsing noise", async () => {
  const requests: Array<{
    body: string | null
    method: string
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: typeof init?.body === "string" ? init.body : null,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return new Response(null, { status: 204 })
    },
    token: TOKEN,
  })

  await client.bulkDeleteMessages("200", ["301", "302"], "reviewed plan")
  await client.deleteMessage("200", "303", "reviewed plan")

  assert.deepEqual(requests, [
    {
      body: JSON.stringify({ messages: ["301", "302"] }),
      method: "POST",
      reason: "reviewed%20plan",
      url: `${API_BASE_URL}/channels/200/messages/bulk-delete`,
    },
    {
      body: null,
      method: "DELETE",
      reason: "reviewed%20plan",
      url: `${API_BASE_URL}/channels/200/messages/303`,
    },
  ])
})

test("Discord client uses current pin mutation routes with encoded audit reasons", async () => {
  const requests: Array<{
    method: string
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return new Response(null, { status: 204 })
    },
    token: TOKEN,
  })

  await client.pinMessage("200", "300", "Review / case 42")
  await client.unpinMessage("200", "300", "Review / case 42")

  assert.deepEqual(requests, [
    {
      method: "PUT",
      reason: "Review%20%2F%20case%2042",
      url: `${API_BASE_URL}/channels/200/messages/pins/300`,
    },
    {
      method: "DELETE",
      reason: "Review%20%2F%20case%2042",
      url: `${API_BASE_URL}/channels/200/messages/pins/300`,
    },
  ])
})

test("Discord client validates pin mutations and never retries their rate limits", async () => {
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0.001 }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.pinMessage("200", "300", "reviewed"),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  await assert.rejects(
    () => client.unpinMessage("bad", "300", "reviewed"),
    /channel ID/,
  )
  await assert.rejects(
    () => client.unpinMessage("200", "bad", "reviewed"),
    /message ID/,
  )
  await assert.rejects(
    () => client.unpinMessage("200", "300", " "),
    /must not be blank/,
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client crossposts one exact message without a body or automatic retry", async () => {
  const requests: Array<{
    body: RequestInit["body"]
    method: string
    reason: string | null
    url: string
  }> = []
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: init?.body,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return jsonResponse({ message: "rate limited", retry_after: 0.001 }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.crosspostMessage("200", "300"),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )

  assert.deepEqual(requests, [{
    body: undefined,
    method: "POST",
    reason: null,
    url: `${API_BASE_URL}/channels/200/messages/300/crosspost`,
  }])
  assert.equal(sleeps, 0)
  assert.throws(() => client.crosspostMessage("bad", "300"), /channel ID/)
  assert.throws(() => client.crosspostMessage("200", "bad"), /message ID/)
})

test("Discord client triggers one exact typing indicator without a body or retry", async () => {
  const requests: Array<{
    body: RequestInit["body"]
    method: string
    url: string
  }> = []
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: init?.body,
        method: init?.method || "GET",
        url: String(input),
      })
      return new Response(null, { status: 204 })
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await client.triggerTypingIndicator("200")
  assert.deepEqual(requests, [{
    body: undefined,
    method: "POST",
    url: `${API_BASE_URL}/channels/200/typing`,
  }])
  assert.equal(sleeps, 0)
  await assert.rejects(client.triggerTypingIndicator("bad"), /channel ID/)
  assert.equal(requests.length, 1)

  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      message: "do not expose this",
      retry_after: 0.001,
    }, 429),
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.triggerTypingIndicator("200"),
    (error: unknown) => {
      assert(error instanceof DiscordApiError)
      assert.equal(error.status, 429)
      assert.equal(error.message.includes("do not expose this"), false)
      assert.equal(error.cause, undefined)
      return true
    },
  )
  assert.equal(sleeps, 0)
})

test("Discord client sends one exact message-forward contract without automatic retry", async () => {
  const requests: Array<{ body: unknown; method: string; url: string }> = []
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method || "GET",
        url: String(input),
      })
      return jsonResponse({ message: "rate limited", retry_after: 0.001 }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.createMessageForward("200", {
      nonce: "forward-nonce",
      sourceChannelId: "201",
      sourceGuildId: "100",
      sourceMessageId: "300",
    }),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )

  assert.deepEqual(requests, [{
    body: {
      allowed_mentions: { parse: [], replied_user: false },
      enforce_nonce: true,
      flags: DISCORD_MESSAGE_FLAGS.suppressNotifications,
      message_reference: {
        channel_id: "201",
        fail_if_not_exists: true,
        guild_id: "100",
        message_id: "300",
        type: DISCORD_MESSAGE_REFERENCE_TYPES.forward,
      },
      nonce: "forward-nonce",
    },
    method: "POST",
    url: `${API_BASE_URL}/channels/200/messages`,
  }])
  assert.equal(sleeps, 0)
  assert.throws(
    () => client.createMessageForward("bad", {
      nonce: "forward-nonce",
      sourceChannelId: "201",
      sourceGuildId: "100",
      sourceMessageId: "300",
    }),
    /target channel ID/,
  )
  assert.throws(
    () => client.createMessageForward("200", {
      nonce: "forward-nonce",
      sourceChannelId: "200",
      sourceGuildId: "100",
      sourceMessageId: "300",
    }),
    /must differ/,
  )
})

test("Discord client sends exact managed-command and unauthenticated Interaction contracts", async () => {
  const interactionToken = "private.interaction-token"
  const requests: Array<{
    authorization: string | null
    body: unknown
    method: string
    url: string
  }> = []
  const command = {
    application_id: "100",
    default_member_permissions: "0",
    description: "Send a private request to the configured MCP workflow",
    guild_id: "200",
    id: "300",
    name: "guildcontrol",
    nsfw: false,
    options: [{
      description: "The private request to process",
      max_length: 2_000,
      min_length: 1,
      name: "request",
      required: true,
      type: 3,
    }],
    type: 1,
    version: "301",
  }
  const responses = [
    jsonResponse([command]),
    jsonResponse(command, 201),
    new Response(null, { status: 204 }),
    new Response(null, { status: 204 }),
    new Response(null, { status: 204 }),
    jsonResponse({
      application_id: "100",
      attachments: [],
      author: { bot: true, id: "500", username: "connector" },
      channel_id: "600",
      components: [],
      content: "Reviewed response",
      embeds: [],
      flags: 64,
      id: "700",
      timestamp: "2026-08-22T00:00:00.000Z",
      type: 20,
      webhook_id: "100",
    }),
    jsonResponse({
      application_id: "100",
      attachments: [],
      author: { bot: true, id: "500", username: "connector" },
      channel_id: "600",
      components: [],
      content: "Private follow-up",
      embeds: [],
      flags: 64,
      id: "701",
      timestamp: "2026-08-22T00:01:00.000Z",
      type: 0,
      webhook_id: "100",
    }),
    jsonResponse({
      application_id: "100",
      attachments: [],
      author: { bot: true, id: "500", username: "connector" },
      channel_id: "600",
      components: [],
      content: "Private follow-up",
      embeds: [],
      flags: 64,
      id: "701",
      timestamp: "2026-08-22T00:01:00.000Z",
      type: 0,
      webhook_id: "100",
    }),
  ]
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        authorization: new Headers(init?.headers).get("Authorization"),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method || "GET",
        url: String(input),
      })
      const response = responses.shift()
      if (!response) throw new Error("Unexpected request")
      return response
    },
    token: TOKEN,
  })

  await client.listGuildApplicationCommands("100", "200")
  await client.createGuildApplicationCommand("100", "200", {
    defaultMemberPermissions: [],
    description: command.description,
    descriptionLocalizations: [],
    name: command.name,
    nameLocalizations: [],
    nsfw: false,
    options: [{
      autocomplete: false,
      choices: [],
      description: command.options[0]!.description,
      descriptionLocalizations: [],
      maxLength: command.options[0]!.max_length,
      minLength: command.options[0]!.min_length,
      name: command.options[0]!.name,
      nameLocalizations: [],
      required: command.options[0]!.required,
      type: "string",
    }],
    type: "chat-input",
  })
  await client.deleteGuildApplicationCommand("100", "200", "300")
  await client.createDeferredInteractionResponse("400", interactionToken)
  await client.createImmediateInteractionResponse(
    "401",
    interactionToken,
    "Private rejection",
  )
  await client.editOriginalInteractionResponse(
    "100",
    interactionToken,
    "Reviewed response",
  )
  await client.createInteractionFollowup(
    "100",
    interactionToken,
    "Private follow-up",
  )
  await client.getInteractionFollowup("100", interactionToken, "701")

  assert.deepEqual(requests.map(({ authorization, method, url }) => ({
    authorization,
    method,
    url,
  })), [{
    authorization: `Bot ${TOKEN}`,
    method: "GET",
    url: `${API_BASE_URL}/applications/100/guilds/200/commands`,
  }, {
    authorization: `Bot ${TOKEN}`,
    method: "POST",
    url: `${API_BASE_URL}/applications/100/guilds/200/commands`,
  }, {
    authorization: `Bot ${TOKEN}`,
    method: "DELETE",
    url: `${API_BASE_URL}/applications/100/guilds/200/commands/300`,
  }, {
    authorization: null,
    method: "POST",
    url: `${API_BASE_URL}/interactions/400/${interactionToken}/callback`,
  }, {
    authorization: null,
    method: "POST",
    url: `${API_BASE_URL}/interactions/401/${interactionToken}/callback`,
  }, {
    authorization: null,
    method: "PATCH",
    url: `${API_BASE_URL}/webhooks/100/${interactionToken}/messages/@original`,
  }, {
    authorization: null,
    method: "POST",
    url: `${API_BASE_URL}/webhooks/100/${interactionToken}`,
  }, {
    authorization: null,
    method: "GET",
    url: `${API_BASE_URL}/webhooks/100/${interactionToken}/messages/701`,
  }])
  assert.deepEqual(requests[1]?.body, {
    default_member_permissions: "0",
    description: command.description,
    description_localizations: null,
    name: command.name,
    name_localizations: null,
    nsfw: false,
    options: [{
      autocomplete: false,
      choices: [],
      description: command.options[0]!.description,
      description_localizations: null,
      max_length: command.options[0]!.max_length,
      min_length: command.options[0]!.min_length,
      name: command.options[0]!.name,
      name_localizations: null,
      required: command.options[0]!.required,
      type: 3,
    }],
    type: 1,
  })
  assert.equal("contexts" in (requests[1]?.body as Record<string, unknown>), false)
  assert.equal("integration_types" in (requests[1]?.body as Record<string, unknown>), false)
  assert.deepEqual(requests[3]?.body, { data: { flags: 64 }, type: 5 })
  assert.deepEqual(requests[4]?.body, {
    data: {
      allowed_mentions: {
        parse: [],
        replied_user: false,
      },
      content: "Private rejection",
      flags: 64,
    },
    type: 4,
  })
  assert.deepEqual(requests[5]?.body, {
    allowed_mentions: {
      parse: [],
      replied_user: false,
    },
    attachments: [],
    components: [],
    content: "Reviewed response",
    embeds: [],
  })
  assert.deepEqual(requests[6]?.body, {
    allowed_mentions: {
      parse: [],
      replied_user: false,
    },
    attachments: [],
    components: [],
    content: "Private follow-up",
    embeds: [],
    flags: DISCORD_MESSAGE_FLAGS.ephemeral,
  })
  assert.equal(requests[7]?.body, null)
})

test("Discord client uses full-localization reviewed command routes and exact success statuses", async () => {
  const definition = {
    defaultMemberPermissions: ["MANAGE_GUILD" as const],
    description: "Review exact command evidence",
    descriptionLocalizations: [{ locale: "de" as const, value: "Exakte Belege pruefen" }],
    name: "review",
    nameLocalizations: [{ locale: "de" as const, value: "pruefen" }],
    nsfw: false,
    options: [],
    type: "chat-input" as const,
  }
  const command = {
    application_id: "100",
    default_member_permissions: "32",
    description: definition.description,
    description_localizations: { de: "Exakte Belege pruefen" },
    guild_id: "200",
    id: "300",
    name: definition.name,
    name_localizations: { de: "pruefen" },
    nsfw: false,
    options: [],
    type: 1,
    version: "301",
  }
  const requests: Array<{ body: unknown; method: string; url: string }> = []
  const responses = [
    jsonResponse([command]),
    jsonResponse(command, 201),
    jsonResponse({ ...command, version: "302" }),
    new Response(null, { status: 204 }),
  ]
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method || "GET",
        url: String(input),
      })
      const response = responses.shift()
      if (!response) throw new Error("Unexpected request")
      return response
    },
    token: TOKEN,
  })

  await client.listGuildApplicationCommandsWithLocalizations("100", "200")
  await client.createGuildApplicationCommand("100", "200", definition)
  await client.editGuildApplicationCommand("100", "200", "300", definition)
  await client.deleteGuildApplicationCommand("100", "200", "300")

  assert.deepEqual(requests.map(({ method, url }) => ({ method, url })), [{
    method: "GET",
    url: `${API_BASE_URL}/applications/100/guilds/200/commands?with_localizations=true`,
  }, {
    method: "POST",
    url: `${API_BASE_URL}/applications/100/guilds/200/commands`,
  }, {
    method: "PATCH",
    url: `${API_BASE_URL}/applications/100/guilds/200/commands/300`,
  }, {
    method: "DELETE",
    url: `${API_BASE_URL}/applications/100/guilds/200/commands/300`,
  }])
  assert.deepEqual(requests[1]?.body, {
    default_member_permissions: "32",
    description: definition.description,
    description_localizations: { de: "Exakte Belege pruefen" },
    name: definition.name,
    name_localizations: { de: "pruefen" },
    nsfw: false,
    options: [],
    type: 1,
  })
  assert.deepEqual(requests[2]?.body, {
    default_member_permissions: "32",
    description: definition.description,
    description_localizations: { de: "Exakte Belege pruefen" },
    name: definition.name,
    name_localizations: { de: "pruefen" },
    nsfw: false,
    options: [],
  })
})

test("Discord client uses full-localization reviewed global command routes", async () => {
  const definition = {
    contexts: ["guild" as const, "bot-dm" as const],
    defaultMemberPermissions: ["MANAGE_GUILD" as const],
    description: "Review exact global command evidence",
    descriptionLocalizations: [{ locale: "de" as const, value: "Globale Belege pruefen" }],
    integrationTypes: ["guild-install" as const],
    name: "review-global",
    nameLocalizations: [{ locale: "de" as const, value: "global-pruefen" }],
    nsfw: false,
    options: [],
    type: "chat-input" as const,
  }
  const command = {
    application_id: "100",
    contexts: [0, 1],
    default_member_permissions: "32",
    description: definition.description,
    description_localizations: { de: "Globale Belege pruefen" },
    id: "300",
    integration_types: [0],
    name: definition.name,
    name_localizations: { de: "global-pruefen" },
    nsfw: false,
    options: [],
    type: 1,
    version: "301",
  }
  const requests: Array<{ body: unknown; method: string; url: string }> = []
  const responses = [
    jsonResponse([command]),
    jsonResponse(command, 201),
    jsonResponse({ ...command, version: "302" }),
    new Response(null, { status: 204 }),
  ]
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method || "GET",
        url: String(input),
      })
      const response = responses.shift()
      if (!response) throw new Error("Unexpected request")
      return response
    },
    token: TOKEN,
  })

  await client.listGlobalApplicationCommandsWithLocalizations("100")
  await client.createGlobalApplicationCommand("100", definition)
  await client.editGlobalApplicationCommand("100", "300", definition)
  await client.deleteGlobalApplicationCommand("100", "300")

  assert.deepEqual(requests.map(({ method, url }) => ({ method, url })), [{
    method: "GET",
    url: `${API_BASE_URL}/applications/100/commands?with_localizations=true`,
  }, {
    method: "POST",
    url: `${API_BASE_URL}/applications/100/commands`,
  }, {
    method: "PATCH",
    url: `${API_BASE_URL}/applications/100/commands/300`,
  }, {
    method: "DELETE",
    url: `${API_BASE_URL}/applications/100/commands/300`,
  }])
  assert.deepEqual(requests[1]?.body, {
    contexts: [0, 1],
    default_member_permissions: "32",
    description: definition.description,
    description_localizations: { de: "Globale Belege pruefen" },
    integration_types: [0],
    name: definition.name,
    name_localizations: { de: "global-pruefen" },
    nsfw: false,
    options: [],
    type: 1,
  })
  assert.deepEqual(requests[2]?.body, {
    contexts: [0, 1],
    default_member_permissions: "32",
    description: definition.description,
    description_localizations: { de: "Globale Belege pruefen" },
    integration_types: [0],
    name: definition.name,
    name_localizations: { de: "global-pruefen" },
    nsfw: false,
    options: [],
  })
})

test("Discord client rejects command upserts and never retries reviewed writes", async () => {
  const definition = {
    defaultMemberPermissions: null,
    description: "Review exact command evidence",
    descriptionLocalizations: [],
    name: "review",
    nameLocalizations: [],
    nsfw: false,
    options: [],
    type: "chat-input" as const,
  }
  const privateMarker = "private-command-description"
  let calls = 0
  const upsert = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      calls += 1
      return jsonResponse({ message: privateMarker }, 200)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  await assert.rejects(
    upsert.createGuildApplicationCommand("100", "200", definition),
    (error: unknown) => (
      error instanceof Error
      && error.name === "DiscordTransportError"
      && /unexpected success status/.test(error.message)
      && !error.message.includes(privateMarker)
    ),
  )
  assert.equal(calls, 1)

  calls = 0
  const limited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      calls += 1
      return jsonResponse({ message: privateMarker, retry_after: 0 }, 429)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  await assert.rejects(
    limited.editGuildApplicationCommand("100", "200", "300", definition),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && !error.message.includes(privateMarker)
    ),
  )
  assert.equal(calls, 1)

  const wrongDeleteStatus = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({}, 200),
    token: TOKEN,
  })
  await assert.rejects(
    wrongDeleteStatus.deleteGuildApplicationCommand("100", "200", "300"),
    /unexpected success status/,
  )

  calls = 0
  const unsafeGlobalUpsert = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      calls += 1
      return jsonResponse({ message: privateMarker }, 200)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  await assert.rejects(
    unsafeGlobalUpsert.createGlobalApplicationCommand("100", {
      contexts: ["guild"],
      ...definition,
      integrationTypes: ["guild-install"],
    }),
    (error: unknown) => (
      error instanceof Error
      && error.name === "DiscordTransportError"
      && /unexpected success status/.test(error.message)
      && !error.message.includes(privateMarker)
    ),
  )
  assert.equal(calls, 1)
})

test("Discord client bounds and protects application-command inventories", async () => {
  const requests: Array<{ method: string; url: string }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method || "GET", url: String(input) })
      return jsonResponse([])
    },
    token: TOKEN,
  })
  await client.listGlobalApplicationCommands("100")
  assert.deepEqual(requests, [{
    method: "GET",
    url: `${API_BASE_URL}/applications/100/commands?with_localizations=false`,
  }])

  const privateMarker = "private-command-description"
  const refused = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({ message: privateMarker }, 400),
    token: TOKEN,
  })
  await assert.rejects(
    refused.listGlobalApplicationCommands("100"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.message.includes("request failed")
      && !error.message.includes(privateMarker)
    ),
  )

  const transport = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(privateMarker)
    },
    token: TOKEN,
  })
  await assert.rejects(
    transport.listGuildApplicationCommands("100", "200"),
    (error: unknown) => (
      error instanceof Error
      && error.name === "DiscordTransportError"
      && error.cause === undefined
      && error.message.includes("request failed")
      && !error.message.includes(privateMarker)
    ),
  )

  const oversized = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => new Response(
      "x".repeat(DISCORD_LIMITS.applicationCommandInventoryResponseBytes + 1),
      { status: 200 },
    ),
    token: TOKEN,
  })
  await assert.rejects(
    oversized.listGlobalApplicationCommands("100"),
    /exceeded its local response bound/,
  )
  assert.throws(
    () => client.listGlobalApplicationCommands("invalid"),
    /application-command application ID/,
  )
})

test("Discord client bounds and protects linked-role metadata inventories", async () => {
  const requests: Array<{ method: string; url: string }> = []
  const record = {
    description: "Minimum review level",
    key: "review_level",
    name: "Review level",
    type: 2,
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method || "GET", url: String(input) })
      return jsonResponse([record])
    },
    token: TOKEN,
  })

  assert.deepEqual(
    await client.listApplicationRoleConnectionMetadata("100"),
    [record],
  )
  assert.deepEqual(requests, [{
    method: "GET",
    url: `${API_BASE_URL}/applications/100/role-connections/metadata`,
  }])

  const privateMarker = "private-linked-role-description"
  const refused = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({ message: privateMarker }, 400),
    token: TOKEN,
  })
  await assert.rejects(
    refused.listApplicationRoleConnectionMetadata("100"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.message.includes("request failed")
      && !error.message.includes(privateMarker)
      && error.cause === undefined
    ),
  )

  const transport = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(privateMarker)
    },
    token: TOKEN,
  })
  await assert.rejects(
    transport.listApplicationRoleConnectionMetadata("100"),
    (error: unknown) => (
      error instanceof Error
      && !error.message.includes(privateMarker)
    ),
  )

  const oversized = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => new Response(
      "x".repeat(
        DISCORD_LIMITS.applicationRoleConnectionMetadataResponseBytes + 1,
      ),
      { status: 200 },
    ),
    token: TOKEN,
  })
  await assert.rejects(
    oversized.listApplicationRoleConnectionMetadata("100"),
    /exceeded its local response bound/u,
  )
  assert.throws(
    () => client.listApplicationRoleConnectionMetadata("invalid"),
    /role-connection metadata application ID/u,
  )
})

test("Discord client replaces linked-role metadata once through an exact bounded contract", async () => {
  const requests: Array<{
    body: unknown
    method: string
    url: string
  }> = []
  const record = {
    description: "Minimum review level",
    description_localizations: { de: "Mindestpruefungsstufe" },
    key: "review_level",
    name: "Review level",
    name_localizations: { de: "Pruefungsstufe" },
    type: 2,
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: JSON.parse(String(init?.body)),
        method: init?.method || "GET",
        url: String(input),
      })
      return jsonResponse([record], 200)
    },
    token: TOKEN,
  })

  assert.deepEqual(
    await client.replaceApplicationRoleConnectionMetadata("100", [record]),
    [record],
  )
  assert.deepEqual(requests, [{
    body: [record],
    method: "PUT",
    url: `${API_BASE_URL}/applications/100/role-connections/metadata`,
  }])

  assert.throws(
    () => client.replaceApplicationRoleConnectionMetadata("invalid", []),
    /role-connection metadata application ID/u,
  )
  assert.throws(
    () => client.replaceApplicationRoleConnectionMetadata("100", [{
      ...record,
      future: true,
    }] as never),
    /input is invalid/u,
  )
})

test("Discord client never retries or leaks failed linked-role metadata writes", async () => {
  const privateMarker = "private-linked-role-write"
  let attempts = 0
  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      attempts += 1
      return jsonResponse({ message: privateMarker, retry_after: 0 }, 429)
    },
    maxRetries: 3,
    sleep: async () => undefined,
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.replaceApplicationRoleConnectionMetadata("100", []),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && error.cause === undefined
      && !error.message.includes(privateMarker)
    ),
  )
  assert.equal(attempts, 1)

  const wrongStatus = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse([], 201),
    token: TOKEN,
  })
  await assert.rejects(
    wrongStatus.replaceApplicationRoleConnectionMetadata("100", []),
    (error: unknown) => (
      error instanceof Error
      && error.cause === undefined
      && /unexpected success status/u.test(error.message)
    ),
  )

  const transport = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(privateMarker)
    },
    token: TOKEN,
  })
  await assert.rejects(
    transport.replaceApplicationRoleConnectionMetadata("100", []),
    (error: unknown) => (
      error instanceof Error
      && error.cause === undefined
      && !error.message.includes(privateMarker)
    ),
  )
})

test("Discord client bounds and protects current-application SKU inventories", async () => {
  const requests: Array<{ method: string; url: string }> = []
  const record = {
    application_id: "100",
    flags: 4,
    id: "200",
    name: "Supporter",
    slug: "supporter",
    type: 2,
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method || "GET", url: String(input) })
      return jsonResponse([record])
    },
    token: TOKEN,
  })

  assert.deepEqual(await client.listApplicationSkus("100"), [record])
  assert.deepEqual(requests, [{
    method: "GET",
    url: `${API_BASE_URL}/applications/100/skus`,
  }])

  const privateMarker = "private-sku-evidence"
  const refused = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({ message: privateMarker }, 400),
    token: TOKEN,
  })
  await assert.rejects(
    refused.listApplicationSkus("100"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.message.includes("request failed")
      && !error.message.includes(privateMarker)
      && error.cause === undefined
    ),
  )

  const transport = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(privateMarker)
    },
    token: TOKEN,
  })
  await assert.rejects(
    transport.listApplicationSkus("100"),
    (error: unknown) => (
      error instanceof Error
      && !error.message.includes(privateMarker)
    ),
  )

  const oversized = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => new Response(
      "x".repeat(DISCORD_LIMITS.applicationSkuResponseBytes + 1),
      { status: 200 },
    ),
    token: TOKEN,
  })
  await assert.rejects(
    oversized.listApplicationSkus("100"),
    /exceeded its local response bound/u,
  )
  assert.throws(
    () => client.listApplicationSkus("invalid"),
    /application SKU application ID/u,
  )
})

test("Discord client fetches one exact application entitlement with bounded redacted failures", async () => {
  const requests: Array<{ method: string; url: string }> = []
  const entitlement = {
    application_id: "100",
    consumed: false,
    deleted: false,
    id: "600",
    sku_id: "400",
    type: 1,
    user_id: "300",
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method || "GET", url: String(input) })
      return jsonResponse(entitlement)
    },
    token: TOKEN,
  })

  assert.deepEqual(
    await client.getApplicationEntitlement("100", "600"),
    entitlement,
  )
  assert.deepEqual(requests, [{
    method: "GET",
    url: API_BASE_URL + "/applications/100/entitlements/600",
  }])
  assert.throws(
    () => client.getApplicationEntitlement("invalid", "600"),
    /application entitlement application ID/u,
  )
  assert.throws(
    () => client.getApplicationEntitlement("100", "invalid"),
    /application entitlement ID/u,
  )

  const privateMarker = "private-entitlement-evidence"
  const refused = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({ message: privateMarker }, 400),
    token: TOKEN,
  })
  await assert.rejects(
    refused.getApplicationEntitlement("100", "600"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.message.includes("request failed")
      && !error.message.includes(privateMarker)
      && error.cause === undefined
    ),
  )

  const oversized = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => new Response(
      "x".repeat(DISCORD_LIMITS.applicationEntitlementRecordResponseBytes + 1),
      { status: 200 },
    ),
    token: TOKEN,
  })
  await assert.rejects(
    oversized.getApplicationEntitlement("100", "600"),
    /exceeded its local response bound/u,
  )
})

test("Discord client sends exact non-retried application entitlement lifecycle writes", async () => {
  const entitlement = {
    application_id: "100",
    consumed: false,
    deleted: false,
    id: "600",
    sku_id: "400",
    type: 4,
    user_id: "300",
  }
  const requests: Array<{
    body: unknown
    method: string | undefined
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: init?.body ? JSON.parse(String(init.body)) : null,
        method: init?.method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      if (String(input).endsWith("/entitlements")) return jsonResponse(entitlement)
      return new Response(null, { status: 204 })
    },
    maxRetries: 3,
    token: TOKEN,
  })

  assert.deepEqual(await client.createApplicationTestEntitlement("100", {
    beneficiary: { type: "user", userId: "300" },
    skuId: "400",
  }), entitlement)
  await client.deleteApplicationTestEntitlement("100", "600")
  await client.consumeApplicationEntitlement("100", "600")

  assert.deepEqual(requests, [{
    body: { owner_id: "300", owner_type: 2, sku_id: "400" },
    method: "POST",
    reason: null,
    url: `${API_BASE_URL}/applications/100/entitlements`,
  }, {
    body: null,
    method: "DELETE",
    reason: null,
    url: `${API_BASE_URL}/applications/100/entitlements/600`,
  }, {
    body: null,
    method: "POST",
    reason: null,
    url: `${API_BASE_URL}/applications/100/entitlements/600/consume`,
  }])

  assert.throws(
    () => client.createApplicationTestEntitlement("100", {
      beneficiary: {
        type: "guild",
        guildId: "200",
        userId: "private-extra-identity",
      } as never,
      skuId: "400",
    }),
    /beneficiary is invalid/u,
  )
  assert.throws(
    () => client.createApplicationTestEntitlement("100", {
      beneficiary: { type: "user", userId: "300" },
      privateProduct: "private-product-text",
      skuId: "400",
    } as never),
    /input is invalid/u,
  )
  await assert.rejects(
    client.deleteApplicationTestEntitlement("100", "invalid"),
    /test entitlement ID/u,
  )
  await assert.rejects(
    client.consumeApplicationEntitlement("invalid", "600"),
    /consumable entitlement application ID/u,
  )

  for (const operation of [
    (target: DiscordClient) => target.createApplicationTestEntitlement("100", {
      beneficiary: { type: "guild", guildId: "200" },
      skuId: "400",
    }),
    (target: DiscordClient) => target.deleteApplicationTestEntitlement("100", "600"),
    (target: DiscordClient) => target.consumeApplicationEntitlement("100", "600"),
  ]) {
    const privateMarker = "private-entitlement-write-detail"
    let attempts = 0
    const refused = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => {
        attempts += 1
        return jsonResponse({ message: privateMarker, retry_after: 0 }, 429)
      },
      maxRetries: 3,
      sleep: async () => undefined,
      token: TOKEN,
    })
    await assert.rejects(
      operation(refused),
      (error: unknown) => (
        error instanceof DiscordApiError
        && error.status === 429
        && error.cause === undefined
        && !error.message.includes(privateMarker)
      ),
    )
    assert.equal(attempts, 1)
  }

  for (const operation of [
    (target: DiscordClient) => target.deleteApplicationTestEntitlement("100", "600"),
    (target: DiscordClient) => target.consumeApplicationEntitlement("100", "600"),
  ]) {
    const wrongStatus = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => new Response(null, { status: 200 }),
      token: TOKEN,
    })
    await assert.rejects(
      operation(wrongStatus),
      /unexpected success status/u,
    )
  }

  const nonemptySuccess = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => ({
      headers: new Headers(),
      ok: true,
      status: 204,
      statusText: "",
      text: async () => "unexpected-success-body",
    }) as Response,
    token: TOKEN,
  })
  await assert.rejects(
    nonemptySuccess.consumeApplicationEntitlement("100", "600"),
    /unexpected success body/u,
  )
})

test("Discord client requests only exact filtered application entitlement pages", async () => {
  const requests: Array<{ method: string; url: string }> = []
  const entitlement = {
    application_id: "100",
    consumed: false,
    deleted: false,
    id: "600",
    sku_id: "400",
    type: 1,
    user_id: "300",
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method || "GET", url: String(input) })
      return jsonResponse([entitlement])
    },
    token: TOKEN,
  })

  assert.deepEqual(await client.listApplicationEntitlements(
    "100",
    { type: "guild", guildId: "200" },
    ["400", "500"],
  ), [entitlement])
  assert.deepEqual(await client.listApplicationEntitlements(
    "100",
    { type: "user", userId: "300" },
    ["400"],
    { after: "550", limit: 10 },
  ), [entitlement])
  assert.deepEqual(requests, [{
    method: "GET",
    url: `${API_BASE_URL}/applications/100/entitlements?exclude_deleted=true&exclude_ended=true&guild_id=200&limit=25&sku_ids=400%2C500`,
  }, {
    method: "GET",
    url: `${API_BASE_URL}/applications/100/entitlements?after=550&exclude_deleted=true&exclude_ended=true&limit=10&sku_ids=400&user_id=300`,
  }])

  await assert.rejects(
    client.listApplicationEntitlements(
      "100",
      { type: "user", userId: "300" },
      ["400"],
      { after: "500", before: "600" },
    ),
    /only one cursor/u,
  )
  await assert.rejects(
    client.listApplicationEntitlements(
      "100",
      { type: "user", userId: "300" },
      [],
    ),
    /SKU filters/u,
  )
  await assert.rejects(
    client.listApplicationEntitlements(
      "100",
      { type: "guild", guildId: "invalid" },
      ["400"],
    ),
    /guild ID/u,
  )

  const oversized = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => new Response(
      "x".repeat(DISCORD_LIMITS.applicationEntitlementResponseBytes + 1),
      { status: 200 },
    ),
    token: TOKEN,
  })
  await assert.rejects(
    oversized.listApplicationEntitlements(
      "100",
      { type: "user", userId: "300" },
      ["400"],
    ),
    /exceeded its local response bound/u,
  )

  const overfull = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse([entitlement, entitlement]),
    token: TOKEN,
  })
  await assert.rejects(
    overfull.listApplicationEntitlements(
      "100",
      { type: "user", userId: "300" },
      ["400"],
      { limit: 1 },
    ),
    ApplicationMonetizationEvidenceError,
  )
})

test("Discord client requires exact-user application subscription pages", async () => {
  const requests: Array<{ method: string; url: string }> = []
  const subscription = {
    current_period_end: "2026-09-01T00:00:00Z",
    current_period_start: "2026-08-01T00:00:00Z",
    entitlement_ids: ["500"],
    id: "600",
    sku_ids: ["200"],
    status: 0,
    user_id: "300",
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method || "GET", url: String(input) })
      return jsonResponse([subscription])
    },
    token: TOKEN,
  })

  assert.deepEqual(await client.listApplicationSubscriptions(
    "200",
    "300",
    { before: "700", limit: 50 },
  ), [subscription])
  assert.deepEqual(requests, [{
    method: "GET",
    url: `${API_BASE_URL}/skus/200/subscriptions?before=700&limit=50&user_id=300`,
  }])

  await assert.rejects(
    client.listApplicationSubscriptions("200", "invalid"),
    /subscription user ID/u,
  )
  await assert.rejects(
    client.listApplicationSubscriptions(
      "200",
      "300",
      { after: "500", before: "700" },
    ),
    /only one cursor/u,
  )

  const oversized = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => new Response(
      "x".repeat(DISCORD_LIMITS.applicationSubscriptionResponseBytes + 1),
      { status: 200 },
    ),
    token: TOKEN,
  })
  await assert.rejects(
    oversized.listApplicationSubscriptions("200", "300"),
    /exceeded its local response bound/u,
  )
})

test("Discord entitlement history flags invert exact exclusion filters and reject nonboolean values before HTTP", async () => {
  const urls: string[] = []
  const client = new DiscordClient({ apiBaseUrl: API_BASE_URL, token: TOKEN,
    fetchImplementation: async (input) => { urls.push(String(input)); return jsonResponse([]) } })
  for (const includeEnded of [false, true]) {
    for (const includeDeleted of [false, true]) {
      await client.listApplicationEntitlements("100", { type: "user", userId: "300" }, ["400"], { includeEnded, includeDeleted })
      const query = new URL(urls.at(-1)!).searchParams
      assert.equal(query.get("exclude_ended"), String(!includeEnded))
      assert.equal(query.get("exclude_deleted"), String(!includeDeleted))
      assert.equal(query.get("user_id"), "300")
      assert.equal(query.get("sku_ids"), "400")
    }
  }
  const previous = urls.length
  for (const value of [null, "true", 1, {}, []]) {
    for (const field of ["includeEnded", "includeDeleted"]) await assert.rejects(
      client.listApplicationEntitlements("100", { type: "user", userId: "300" }, ["400"], { [field]: value } as never), RangeError)
  }
  assert.equal(urls.length, previous)
})

test("Discord client fetches exact subscriptions with mandatory user filter and fixed production origin", async () => {
  const requests: Array<{ url: string; method: string; signal: AbortSignal | null | undefined }> = []
  const subscription = { id: "600", user_id: "300", sku_ids: ["200"], entitlement_ids: ["500"], status: 0,
    current_period_start: "2026-08-01T00:00:00Z", current_period_end: "2026-09-01T00:00:00Z" }
  const signal = new AbortController().signal
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (input, init) => {
    requests.push({ url: String(input), method: init?.method ?? "GET", signal: init?.signal }); return jsonResponse(subscription)
  } })
  assert.deepEqual(await client.getApplicationSubscription("200", "600", "300", { signal }), subscription)
  assert.equal(requests.length, 1)
  assert.equal(requests[0]!.url, "https://discord.com/api/v10/skus/200/subscriptions/600?user_id=300")
  assert.equal(requests[0]!.method, "GET")
  assert.equal(requests[0]!.signal?.aborted, false)
  for (const invalid of ["0", "01", "18446744073709551616", "invalid", undefined]) {
    for (const index of [0, 1, 2]) {
      const ids = ["200", "600", "300"]; ids[index] = invalid as string
      await assert.rejects(client.getApplicationSubscription(ids[0]!, ids[1]!, ids[2]!), RangeError)
    }
  }
  assert.equal(requests.length, 1)
})

test("Discord exact subscription transport rejects non-record and oversized responses", async () => {
  for (const response of [null, [], "private-response", 1]) {
    const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => jsonResponse(response) })
    await assert.rejects(client.getApplicationSubscription("200", "600", "300"), ApplicationMonetizationEvidenceError)
  }
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => new Response("x".repeat(DISCORD_LIMITS.applicationSubscriptionRecordResponseBytes + 1), { status: 200 }) })
  await assert.rejects(client.getApplicationSubscription("200", "600", "300"), /exceeded its local response bound/u)
})

test("Discord exact subscription diagnostics redact identifiers, query and server or transport text", async () => {
  const ids = ["200000000000000001", "600000000000000001", "300000000000000001"] as const
  for (const failure of ["http", "transport"] as const) {
    const privateMarker = "private-subscription-detail"
    const client = new DiscordClient({ token: TOKEN, maxRetries: 0, fetchImplementation: async () => {
      if (failure === "transport") throw new Error(`${privateMarker} ${ids.join(" ")}`)
      return jsonResponse({ message: `${privateMarker} ${ids.join(" ")}` }, 403)
    } })
    await assert.rejects(client.getApplicationSubscription(...ids), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /\/skus\/\{sku.id\}\/subscriptions\/\{subscription.id\}/u)
      assert.equal(error.cause, undefined)
      for (const value of [privateMarker, ...ids, "user_id", TOKEN]) assert.equal(error.message.includes(value), false)
      if (error instanceof DiscordApiError) assert.equal(error.route, "/skus/{sku.id}/subscriptions/{subscription.id}")
      return true
    })
  }
})

test("Discord client never retries or reveals an Interaction token after transport refusal", async () => {
  const interactionToken = "private.interaction-token"
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: interactionToken, retry_after: 0.001 }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  const operations = [
    () => client.createDeferredInteractionResponse("400", interactionToken),
    () => client.createInteractionFollowup(
      "100",
      interactionToken,
      "Private follow-up",
    ),
    () => client.getInteractionFollowup("100", interactionToken, "701"),
  ]
  for (const operation of operations) {
    await assert.rejects(operation, (error: unknown) => {
      assert.ok(error instanceof DiscordApiError)
      assert.equal(error.status, 429)
      assert.equal(error.route.includes(interactionToken), false)
      assert.equal(error.message.includes(interactionToken), false)
      return true
    })
  }
  assert.equal(requests, operations.length)
  assert.equal(sleeps, 0)
})

test("Discord client sends exact permission-overwrite routes and encoded reasons", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return new Response(null, { status: 204 })
    },
    token: TOKEN,
  })

  await client.editChannelPermissionOverwrite(
    "200",
    "300",
    { allow: "1024", deny: "2048", type: 0 },
    "Review / case 42",
  )
  await client.deleteChannelPermissionOverwrite("200", "300", "Review / case 42")

  assert.deepEqual(requests, [
    {
      body: { allow: "1024", deny: "2048", type: 0 },
      method: "PUT",
      reason: "Review%20%2F%20case%2042",
      url: `${API_BASE_URL}/channels/200/permissions/300`,
    },
    {
      body: null,
      method: "DELETE",
      reason: "Review%20%2F%20case%2042",
      url: `${API_BASE_URL}/channels/200/permissions/300`,
    },
  ])
})

test("Discord client validates overwrite mutations and never retries their rate limits", async () => {
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0.001 }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.editChannelPermissionOverwrite(
      "200",
      "300",
      { allow: "1024", deny: "0", type: 1 },
      "reviewed",
    ),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  await assert.rejects(
    () => client.deleteChannelPermissionOverwrite("bad", "300", "reviewed"),
    /channel ID/,
  )
  await assert.rejects(
    () => client.editChannelPermissionOverwrite(
      "200",
      "bad",
      { allow: "0", deny: "0", type: 0 },
      "reviewed",
    ),
    /target ID/,
  )
  await assert.rejects(
    () => client.editChannelPermissionOverwrite(
      "200",
      "300",
      { allow: "01", deny: "0", type: 0 },
      "reviewed",
    ),
    /allow field/,
  )
  await assert.rejects(
    () => client.editChannelPermissionOverwrite(
      "200",
      "300",
      { allow: "1024", deny: "1024", type: 0 },
      "reviewed",
    ),
    /must not overlap/,
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client replaces a complete overwrite set once and returns the exact channel response", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const response = {
    guild_id: "100",
    id: "200",
    parent_id: "201",
    permission_overwrites: [{ allow: "1024", deny: "0", id: "300", type: 0 }],
    type: 0,
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return jsonResponse(response)
    },
    token: TOKEN,
  })

  const result = await client.replaceChannelPermissionOverwrites(
    "200",
    [{ allow: "1024", deny: "0", id: "300", type: 0 }],
    "Reviewed parent sync / case 42",
  )

  assert.deepEqual(result, response)
  assert.deepEqual(requests, [{
    body: {
      permission_overwrites: [{ allow: "1024", deny: "0", id: "300", type: 0 }],
    },
    method: "PATCH",
    reason: "Reviewed%20parent%20sync%20%2F%20case%2042",
    url: `${API_BASE_URL}/channels/200`,
  }])
})

test("Discord client validates full overwrite replacement and never retries or exposes a private cause", async () => {
  const privateDetail = "private-permission-sync-transport-detail"
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: privateDetail, retry_after: 0.001 }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.replaceChannelPermissionOverwrites(
      "200",
      [{ allow: "1024", deny: "0", id: "300", type: 0 }],
      "reviewed",
    ),
    (error: unknown) => {
      assert.ok(error instanceof DiscordApiError)
      assert.equal(error.status, 429)
      assert.equal(error.message.includes(privateDetail), false)
      assert.equal(error.cause, undefined)
      return true
    },
  )
  await assert.rejects(
    () => client.replaceChannelPermissionOverwrites(
      "200",
      [
        { allow: "0", deny: "0", id: "300", type: 0 },
        { allow: "0", deny: "0", id: "300", type: 1 },
      ],
      "reviewed",
    ),
    /duplicated/,
  )
  await assert.rejects(
    () => client.replaceChannelPermissionOverwrites(
      "200",
      [{ allow: "1024", deny: "1024", id: "300", type: 0 }],
      "reviewed",
    ),
    /must not overlap/,
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client sends exact member moderation routes, bodies, and encoded reasons", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const method = init?.method || "GET"
      const url = String(input)
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({
        body,
        method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url,
      })
      if (method === "GET" && url.endsWith("/guilds/100")) {
        return jsonResponse({ id: "100", name: "guild", owner_id: "500" })
      }
      if (method === "GET" && url.endsWith("/users/400")) {
        return jsonResponse({ id: "400", username: "target" })
      }
      if (method === "GET") {
        return jsonResponse({ user: { id: "400", username: "target" } })
      }
      if (method === "PATCH") {
        return jsonResponse({
          communication_disabled_until: "2026-08-20T00:00:00.000Z",
          roles: [],
          user: { id: "400", username: "target" },
        })
      }
      return new Response(null, { status: 204 })
    },
    token: TOKEN,
  })
  const reason = "Safety review / case 42"

  await client.getGuild("100")
  await client.getUser("400")
  await client.getGuildBan("100", "400")
  await client.removeGuildMember("100", "400", reason)
  await client.createGuildBan("100", "400", 3_600, reason)
  await client.removeGuildBan("100", "400", reason)
  await client.modifyGuildMemberTimeout(
    "100",
    "400",
    { communicationDisabledUntil: "2026-08-20T00:00:00.000Z" },
    reason,
  )

  assert.deepEqual(requests, [
    { body: null, method: "GET", reason: null, url: `${API_BASE_URL}/guilds/100` },
    { body: null, method: "GET", reason: null, url: `${API_BASE_URL}/users/400` },
    { body: null, method: "GET", reason: null, url: `${API_BASE_URL}/guilds/100/bans/400` },
    {
      body: null,
      method: "DELETE",
      reason: "Safety%20review%20%2F%20case%2042",
      url: `${API_BASE_URL}/guilds/100/members/400`,
    },
    {
      body: { delete_message_seconds: 3_600 },
      method: "PUT",
      reason: "Safety%20review%20%2F%20case%2042",
      url: `${API_BASE_URL}/guilds/100/bans/400`,
    },
    {
      body: null,
      method: "DELETE",
      reason: "Safety%20review%20%2F%20case%2042",
      url: `${API_BASE_URL}/guilds/100/bans/400`,
    },
    {
      body: { communication_disabled_until: "2026-08-20T00:00:00.000Z" },
      method: "PATCH",
      reason: "Safety%20review%20%2F%20case%2042",
      url: `${API_BASE_URL}/guilds/100/members/400`,
    },
  ])
})

test("Discord client rejects invalid moderation parameters and audit reasons before fetching", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return new Response(null, { status: 204 })
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.createGuildBan("100", "400", 604_801, "reviewed"),
    /between 0 and 604800/,
  )
  assert.throws(
    () => client.modifyGuildMemberTimeout(
      "100",
      "400",
      { communicationDisabledUntil: "not-a-timestamp" },
      "reviewed",
    ),
    /ISO 8601 timestamp/,
  )
  await assert.rejects(
    () => client.removeGuildMember("100", "400", " "),
    /must not be blank/,
  )
  await assert.rejects(
    () => client.removeGuildMember("100", "400", "x".repeat(513)),
    /must not exceed 512 URL-encoded characters/,
  )
  await assert.rejects(
    () => client.removeGuildMember("100", "400", "\ud800"),
    /invalid Unicode/,
  )
  assert.equal(requests, 0)
})

test("Discord client never retries member moderation or leaks transport causes", async () => {
  let requests = 0
  let sleeps = 0
  const secret = "private-member-moderation-transport-cause"
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      throw new Error(secret)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  const operations = [
    () => client.removeGuildMember("100", "400", "reviewed"),
    () => client.createGuildBan("100", "400", 0, "reviewed"),
    () => client.removeGuildBan("100", "400", "reviewed"),
    () => client.modifyGuildMemberTimeout(
      "100",
      "400",
      { communicationDisabledUntil: null },
      "reviewed",
    ),
  ]

  for (const operation of operations) {
    await assert.rejects(operation(), (error: Error) => {
      assert.doesNotMatch(error.message, new RegExp(secret))
      assert.equal(error.cause, undefined)
      return true
    })
  }
  assert.equal(requests, operations.length)
  assert.equal(sleeps, 0)
})

test("Discord client sends one exact bulk guild ban and projects its response partition", async () => {
  const requests: Array<{
    body: unknown
    method: string | undefined
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: JSON.parse(String(init?.body)),
        method: init?.method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return jsonResponse({
        banned_users: ["402", "400"],
        failed_users: ["401"],
      })
    },
    token: TOKEN,
  })

  const result = await client.bulkGuildBan(
    "100",
    ["400", "401", "402"],
    3_600,
    "Safety review / case 42",
  )

  assert.deepEqual(result, {
    bannedUserIds: ["400", "402"],
    failedUserIds: ["401"],
  })
  assert.deepEqual(requests, [{
    body: {
      delete_message_seconds: 3_600,
      user_ids: ["400", "401", "402"],
    },
    method: "POST",
    reason: "Safety%20review%20%2F%20case%2042",
    url: `${API_BASE_URL}/guilds/100/bulk-ban`,
  }])
})

test("Discord client accepts the full bulk guild ban target limit", async () => {
  const userIds = Array.from(
    { length: 200 },
    (_, index) => String(1_000 + index),
  )
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      banned_users: [...userIds].reverse(),
      failed_users: [],
    }),
    token: TOKEN,
  })

  const result = await client.bulkGuildBan("100", userIds, 0, "reviewed")

  assert.deepEqual(result.bannedUserIds, userIds)
  assert.deepEqual(result.failedUserIds, [])
})

test("Discord client rejects invalid bulk guild ban parameters before fetching", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ banned_users: [], failed_users: [] })
    },
    token: TOKEN,
  })
  const tooManyUserIds = Array.from(
    { length: 201 },
    (_, index) => String(1_000 + index),
  )
  const operations = [
    () => client.bulkGuildBan("100", ["400"], 0, "reviewed"),
    () => client.bulkGuildBan("100", tooManyUserIds, 0, "reviewed"),
    () => client.bulkGuildBan("100", ["400", "400"], 0, "reviewed"),
    () => client.bulkGuildBan("100", ["0", "401"], 0, "reviewed"),
    () => client.bulkGuildBan("100", ["400", "401"], 604_801, "reviewed"),
    () => client.bulkGuildBan("100", ["400", "401"], 0, " "),
  ]

  for (const operation of operations) await assert.rejects(operation())
  assert.equal(requests, 0)
})

test("Discord client rejects malformed bulk guild ban response partitions", async () => {
  const malformedResponses = [
    null,
    { banned_users: ["400"], failed_users: ["401"], future: true },
    { banned_users: ["400"] },
    { banned_users: "400", failed_users: ["401"] },
    { banned_users: ["400", "400"], failed_users: ["401"] },
    { banned_users: ["400"], failed_users: ["400", "401"] },
    { banned_users: ["400"], failed_users: [] },
    { banned_users: ["400"], failed_users: ["402"] },
    { banned_users: ["0"], failed_users: ["401"] },
  ]

  for (const response of malformedResponses) {
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse(response),
      token: TOKEN,
    })
    await assert.rejects(
      () => client.bulkGuildBan("100", ["400", "401"], 0, "reviewed"),
      /invalid bulk guild ban evidence/,
    )
  }
})

test("Discord client never retries bulk guild bans and redacts sensitive failures", async () => {
  let rateLimitRequests = 0
  let sleeps = 0
  const rateLimitedClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      rateLimitRequests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0 }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => rateLimitedClient.bulkGuildBan("100", ["400", "401"], 0, "reviewed"),
    (error: DiscordApiError) => {
      assert.equal(error.route, "/guilds/{guild.id}/bulk-ban")
      assert.equal(error.status, 429)
      return true
    },
  )
  assert.equal(rateLimitRequests, 1)
  assert.equal(sleeps, 0)

  const secret = "private-bulk-ban-transport-cause"
  const transportClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(secret)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  await assert.rejects(
    () => transportClient.bulkGuildBan("100", ["400", "401"], 0, "reviewed"),
    (error: Error) => {
      assert.doesNotMatch(error.message, new RegExp(secret))
      assert.doesNotMatch(error.message, /100|400|401/)
      assert.equal(error.cause, undefined)
      return true
    },
  )
})

test("Discord client reads and begins one exact guild prune contract", async () => {
  const requests: Array<{
    body: unknown
    method: string | undefined
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: init?.body === undefined ? null : JSON.parse(String(init.body)),
        method: init?.method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return jsonResponse({ pruned: requests.length === 1 ? 4 : 3 })
    },
    token: TOKEN,
  })

  const estimate = await client.getGuildPruneCount("100", 14, ["402", "401"])
  const result = await client.beginGuildPrune(
    "100",
    14,
    ["402", "401"],
    "Safety review / case 42",
  )

  assert.deepEqual(estimate, { pruned: 4 })
  assert.deepEqual(result, { pruned: 3 })
  assert.deepEqual(requests, [{
    body: null,
    method: "GET",
    reason: null,
    url: `${API_BASE_URL}/guilds/100/prune?days=14&include_roles=402%2C401`,
  }, {
    body: {
      compute_prune_count: true,
      days: 14,
      include_roles: ["402", "401"],
    },
    method: "POST",
    reason: "Safety%20review%20%2F%20case%2042",
    url: `${API_BASE_URL}/guilds/100/prune`,
  }])
})

test("Discord client omits an empty guild prune include-role field", async () => {
  let body: unknown
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      body = JSON.parse(String(init?.body))
      return jsonResponse({ pruned: 0 })
    },
    token: TOKEN,
  })

  await client.beginGuildPrune("100", 7, [], "reviewed")

  assert.deepEqual(body, { compute_prune_count: true, days: 7 })
})

test("Discord client rejects malformed guild prune input and response evidence", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ pruned: 1 })
    },
    token: TOKEN,
  })
  const tooManyRoleIds = Array.from(
    { length: 101 },
    (_, index) => String(1_000 + index),
  )
  const invalid = [
    () => client.getGuildPruneCount("0", 14, []),
    () => client.getGuildPruneCount("100", 0, []),
    () => client.getGuildPruneCount("100", 31, []),
    () => client.getGuildPruneCount("100", 14, ["401", "401"]),
    () => client.getGuildPruneCount("100", 14, tooManyRoleIds),
    () => client.beginGuildPrune("100", 14, [], " "),
  ]
  for (const operation of invalid) await assert.rejects(operation())
  assert.equal(requests, 0)

  for (const response of [
    null,
    {},
    { pruned: -1 },
    { pruned: 1.5 },
    { pruned: 1, future: true },
  ]) {
    const malformedClient = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse(response),
      token: TOKEN,
    })
    await assert.rejects(
      () => malformedClient.getGuildPruneCount("100", 14, []),
      /invalid guild prune evidence/,
    )
  }
})

test("Discord client never retries guild prune writes and redacts sensitive failures", async () => {
  let rateLimitRequests = 0
  let sleeps = 0
  const rateLimitedClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      rateLimitRequests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0 }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => rateLimitedClient.beginGuildPrune("100", 14, ["401"], "reviewed"),
    (error: DiscordApiError) => {
      assert.equal(error.route, "/guilds/{guild.id}/prune")
      assert.equal(error.status, 429)
      return true
    },
  )
  assert.equal(rateLimitRequests, 1)
  assert.equal(sleeps, 0)

  const secret = "private-guild-prune-transport-cause"
  const transportClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(secret)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  await assert.rejects(
    () => transportClient.beginGuildPrune("100", 14, ["401"], "reviewed"),
    (error: Error) => {
      assert.doesNotMatch(error.message, new RegExp(secret))
      assert.doesNotMatch(error.message, /100|401|reviewed/)
      assert.equal(error.cause, undefined)
      return true
    },
  )
})

test("Discord client projects exact member voice state and sends one-field PATCH bodies", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const method = init?.method || "GET"
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({
        body,
        method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      if (method === "GET") {
        return jsonResponse({
          channel_id: "200",
          deaf: false,
          future_voice_field: { secret: "discarded" },
          guild_id: "100",
          member: { user: { id: "400", username: "discarded" } },
          mute: true,
          request_to_speak_timestamp: "2026-08-22T00:00:00.000Z",
          self_deaf: false,
          self_mute: false,
          self_stream: true,
          self_video: true,
          session_id: "discarded-session",
          suppress: false,
          user_id: "400",
        })
      }
      return jsonResponse({
        deaf: false,
        future_member_field: "discarded",
        mute: true,
        roles: [],
        user: { id: "400", username: "discarded" },
      })
    },
    token: TOKEN,
  })

  assert.deepEqual(await client.getGuildVoiceState("100", "400"), {
    channelId: "200",
    deaf: false,
    guildId: "100",
    mute: true,
    selfDeaf: false,
    selfMute: false,
    suppressed: false,
    unknownFieldCount: 1,
    userId: "400",
  })
  assert.deepEqual(await client.modifyGuildMemberVoice(
    "100",
    "400",
    { mute: true },
    "Reviewed voice / case 42",
  ), {
    deaf: false,
    mute: true,
    unknownFieldCount: 1,
    userId: "400",
  })
  assert.deepEqual(requests, [
    {
      body: null,
      method: "GET",
      reason: null,
      url: `${API_BASE_URL}/guilds/100/voice-states/400`,
    },
    {
      body: { mute: true },
      method: "PATCH",
      reason: "Reviewed%20voice%20%2F%20case%2042",
      url: `${API_BASE_URL}/guilds/100/members/400`,
    },
  ])
})

test("Discord client rejects raw or ambiguous member voice evidence and never retries writes", async () => {
  let requests = 0
  let sleeps = 0
  const privateText = "private member voice transport detail"
  const malformed = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      channel_id: "200",
      deaf: false,
      guild_id: "100",
      mute: false,
      user_id: "401",
    }),
    token: TOKEN,
  })
  await assert.rejects(
    malformed.getGuildVoiceState("100", "400"),
    MemberVoiceEvidenceError,
  )
  await assert.rejects(
    malformed.modifyGuildMemberVoice(
      "100",
      "400",
      { mute: true, deaf: true } as never,
      "Reviewed voice",
    ),
    /exactly one field/,
  )
  const mismatchedUpdate = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      deaf: false,
      mute: true,
      user: { id: "401" },
    }),
    token: TOKEN,
  })
  await assert.rejects(
    mismatchedUpdate.modifyGuildMemberVoice(
      "100",
      "400",
      { mute: true },
      "Reviewed voice",
    ),
    MemberVoiceEvidenceError,
  )

  const transportFailure = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(privateText)
    },
    token: TOKEN,
  })
  await assert.rejects(
    transportFailure.getGuildVoiceState("100", "400"),
    (error: unknown) => {
      assert(error instanceof Error)
      assert.equal(error.message.includes(privateText), false)
      assert.equal(error.cause, undefined)
      return true
    },
  )

  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0.001 }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.modifyGuildMemberVoice(
      "100",
      "400",
      { channelId: null },
      "Reviewed disconnect",
    ),
    (error: unknown) => {
      assert(error instanceof DiscordApiError)
      assert.equal(error.status, 429)
      assert.equal(error.message.includes("rate limited"), false)
      return true
    },
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client projects current-user voice state and sets one exact status", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const method = init?.method || "GET"
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      if (method === "PUT") return new Response(null, { status: 204 })
      return jsonResponse({
        channel_id: "200",
        deaf: false,
        future_voice_field: "discarded",
        guild_id: "100",
        member: { user: { id: "400", username: "discarded" } },
        mute: false,
        self_deaf: false,
        self_mute: true,
        session_id: "discarded-session",
        suppress: false,
        user_id: "400",
      })
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    sleep: async () => {
      throw new Error("Voice channel status PUT must not retry")
    },
    token: TOKEN,
  })

  assert.deepEqual(await client.getCurrentUserVoiceState("100", "400"), {
    channelId: "200",
    deaf: false,
    guildId: "100",
    mute: false,
    selfDeaf: false,
    selfMute: true,
    suppressed: false,
    unknownFieldCount: 1,
    userId: "400",
  })
  await client.setVoiceChannelStatus("200", "Incident room", "Reviewed status / case 42")
  await client.setVoiceChannelStatus("200", null, "Reviewed status removal")

  assert.deepEqual(requests, [
    {
      body: null,
      method: "GET",
      reason: null,
      url: `${API_BASE_URL}/guilds/100/voice-states/@me`,
    },
    {
      body: { status: "Incident room" },
      method: "PUT",
      reason: "Reviewed%20status%20%2F%20case%2042",
      url: `${API_BASE_URL}/channels/200/voice-status`,
    },
    {
      body: { status: null },
      method: "PUT",
      reason: "Reviewed%20status%20removal",
      url: `${API_BASE_URL}/channels/200/voice-status`,
    },
  ])
  assert.deepEqual(records.map(({ operation, retries }) => ({ operation, retries })), [
    { operation: "get_current_user_voice_state", retries: 0 },
    { operation: "set_voice_channel_status", retries: 0 },
    { operation: "set_voice_channel_status", retries: 0 },
  ])
})

test("Discord client validates and redacts voice channel status operations", async () => {
  let requests = 0
  let sleeps = 0
  const privateText = "private voice channel status"
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return new Response(null, { status: 204 })
    },
    token: TOKEN,
  })

  await assert.rejects(client.setVoiceChannelStatus("invalid", "status", "Reviewed"))
  await assert.rejects(
    client.setVoiceChannelStatus("200", "x".repeat(501), "Reviewed"),
    /1-500 trimmed characters without controls/,
  )
  for (const status of ["", " padded", "line\nbreak", "contains\0nul"]) {
    await assert.rejects(
      client.setVoiceChannelStatus("200", status, "Reviewed"),
      /1-500 trimmed characters without controls/,
    )
  }
  await assert.rejects(
    client.setVoiceChannelStatus("200", "\ud800", "Reviewed"),
    /invalid Unicode/,
  )
  await assert.rejects(
    client.setVoiceChannelStatus("200", "status", " "),
    /must not be blank/,
  )
  assert.equal(requests, 0)

  const unexpectedStatus = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({ status: privateText }),
    token: TOKEN,
  })
  await assert.rejects(
    unexpectedStatus.setVoiceChannelStatus("200", privateText, "Reviewed"),
    (error: unknown) => {
      assert(error instanceof Error)
      assert.match(error.message, /unexpected success status/)
      assert.equal(error.message.includes(privateText), false)
      assert.equal(error.cause, undefined)
      return true
    },
  )

  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: privateText, retry_after: 0.001 }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.setVoiceChannelStatus("200", privateText, "Reviewed"),
    (error: unknown) => {
      assert(error instanceof DiscordApiError)
      assert.equal(error.status, 429)
      assert.equal(error.message.includes(privateText), false)
      assert.equal(error.cause, undefined)
      return true
    },
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)

  const readFailure = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(privateText)
    },
    token: TOKEN,
  })
  await assert.rejects(
    readFailure.getCurrentUserVoiceState("100", "400"),
    (error: unknown) => {
      assert(error instanceof Error)
      assert.equal(error.message.includes(privateText), false)
      assert.equal(error.cause, undefined)
      return true
    },
  )
})

test("Discord client projects forum post tags and flags and sends exact one-field changes", async () => {
  const bodies: unknown[] = []
  const payload = threadStatePayload({
    applied_tags: ["802", "801"],
    flags: 2 ** 40,
    thread_metadata: {
      archive_timestamp: "2026-08-22T00:00:00.000Z",
      archived: false,
      auto_archive_duration: 1_440,
      locked: false,
    },
    type: 11,
  })
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      if (init?.body) bodies.push(JSON.parse(String(init.body)))
      return jsonResponse(payload)
    },
    token: TOKEN,
  })
  const state = await client.getThreadState("200")
  assert.deepEqual(state.appliedTagIds, ["801", "802"])
  assert.equal(state.flags, 2 ** 40)
  await client.modifyThreadState("200", { appliedTagIds: ["801"] }, "Reviewed tags")
  await client.modifyThreadState("200", { flags: 2 ** 40 + 2 }, "Reviewed pin")
  assert.deepEqual(bodies, [{ applied_tags: ["801"] }, { flags: 2 ** 40 + 2 }])
  await assert.rejects(() => client.modifyThreadState("200", { appliedTagIds: ["801", "801"] }, "Reviewed"), /tag/u)
  await assert.rejects(() => client.modifyThreadState("200", { flags: Number.MAX_SAFE_INTEGER + 1 }, "Reviewed"), /flag/u)
})

test("Discord client projects exact thread state and membership with one-field writes", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const method = init?.method || "GET"
      const url = String(input)
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url,
      })
      if (url.includes("/thread-members/") && method === "GET") {
        return jsonResponse({
          flags: 3,
          future_member_field: "discarded",
          id: "200",
          join_timestamp: "2026-08-20T00:00:00.000Z",
          user_id: "500",
        })
      }
      if (method === "PUT" || method === "DELETE") return new Response(null, { status: 204 })
      if (method === "PATCH") {
        return jsonResponse(threadStatePayload({
          name: "incident-review-renamed",
          thread_metadata: {
            archive_timestamp: "2026-08-22T00:00:00.000Z",
            archived: false,
            auto_archive_duration: 1_440,
            create_timestamp: "2026-08-21T00:00:00.000Z",
            invitable: true,
            locked: false,
          },
        }))
      }
      return jsonResponse(threadStatePayload())
    },
    token: TOKEN,
  })

  assert.deepEqual(await client.getThreadState("200"), {
    archived: false,
    autoArchiveDuration: 1_440,
    guildId: "100",
    id: "200",
    invitable: true,
    locked: false,
    name: "incident-review",
    ownerId: "400",
    parentId: "300",
    rateLimitPerUser: 15,
    type: 12,
    unknownFieldCount: 1,
    unknownMetadataFieldCount: 0,
  })
  assert.deepEqual(await client.getThreadMember("200", "500"), {
    flags: 3,
    id: "200",
    join_timestamp: "2026-08-20T00:00:00.000Z",
    unknown_field_count: 1,
    user_id: "500",
  })
  assert.equal((await client.modifyThreadState(
    "200",
    { name: "incident-review-renamed" },
    "Reviewed thread / case 42",
  )).name, "incident-review-renamed")
  await client.addThreadMember("200", "500")
  await client.joinThread("200")
  await client.leaveThread("200")
  await client.removeThreadMember("200", "500")

  assert.deepEqual(requests, [
    {
      body: null,
      method: "GET",
      reason: null,
      url: `${API_BASE_URL}/channels/200`,
    },
    {
      body: null,
      method: "GET",
      reason: null,
      url: `${API_BASE_URL}/channels/200/thread-members/500?with_member=false`,
    },
    {
      body: { name: "incident-review-renamed" },
      method: "PATCH",
      reason: "Reviewed%20thread%20%2F%20case%2042",
      url: `${API_BASE_URL}/channels/200`,
    },
    {
      body: null,
      method: "PUT",
      reason: null,
      url: `${API_BASE_URL}/channels/200/thread-members/500`,
    },
    {
      body: null,
      method: "PUT",
      reason: null,
      url: `${API_BASE_URL}/channels/200/thread-members/@me`,
    },
    {
      body: null,
      method: "DELETE",
      reason: null,
      url: `${API_BASE_URL}/channels/200/thread-members/@me`,
    },
    {
      body: null,
      method: "DELETE",
      reason: null,
      url: `${API_BASE_URL}/channels/200/thread-members/500`,
    },
  ])
})

test("Discord client rejects malformed thread evidence and never retries governance writes", async () => {
  const malformed = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse(threadStatePayload({ guild_id: "101" })),
    token: TOKEN,
  })
  await assert.rejects(
    malformed.getThreadState("201"),
    ThreadGovernanceEvidenceError,
  )
  await assert.rejects(
    malformed.modifyThreadState(
      "200",
      { archived: true, locked: true } as never,
      "Reviewed thread",
    ),
    /exactly one field/,
  )

  const missingArchiveTimestamp = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse(threadStatePayload({
      thread_metadata: {
        archived: false,
        auto_archive_duration: 1_440,
        invitable: true,
        locked: false,
      },
    })),
    token: TOKEN,
  })
  await assert.rejects(
    missingArchiveTimestamp.getThreadState("200"),
    ThreadGovernanceEvidenceError,
  )

  const embeddedMember = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      flags: 0,
      id: "200",
      join_timestamp: "2026-08-20T00:00:00.000Z",
      member: { user: { id: "500", username: "private" } },
      user_id: "500",
    }),
    token: TOKEN,
  })
  await assert.rejects(
    embeddedMember.getThreadMember("200", "500"),
    ThreadGovernanceEvidenceError,
  )

  const missingJoinTimestamp = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      flags: 0,
      id: "200",
      user_id: "500",
    }),
    token: TOKEN,
  })
  await assert.rejects(
    missingJoinTimestamp.getThreadMember("200", "500"),
    ThreadGovernanceEvidenceError,
  )

  let requests = 0
  let sleeps = 0
  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "private thread failure", retry_after: 0.001 }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.addThreadMember("200", "500"),
    (error: unknown) => {
      assert(error instanceof DiscordApiError)
      assert.equal(error.status, 429)
      assert.equal(error.message.includes("private thread failure"), false)
      return true
    },
  )
  await assert.rejects(
    rateLimited.joinThread("200"),
    (error: unknown) => {
      assert(error instanceof DiscordApiError)
      assert.equal(error.status, 429)
      assert.equal(error.message.includes("private thread failure"), false)
      return true
    },
  )
  await assert.rejects(
    rateLimited.leaveThread("200"),
    (error: unknown) => {
      assert(error instanceof DiscordApiError)
      assert.equal(error.status, 429)
      assert.equal(error.message.includes("private thread failure"), false)
      return true
    },
  )
  assert.equal(requests, 3)
  assert.equal(sleeps, 0)
})

test("Discord client sends narrow channel creation bodies and encoded audit reasons", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({
        body,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return jsonResponse({
        guild_id: "100",
        id: requests.length === 1 ? "201" : "202",
        name: body.name,
        parent_id: body.parent_id ?? null,
        type: body.type,
      })
    },
    token: TOKEN,
  })

  await client.createGuildChannel("100", {
    defaultAutoArchiveDuration: 1_440,
    name: "customer-help",
    nsfw: false,
    parentId: "200",
    rateLimitPerUser: 30,
    topic: "Reviewed support queue",
    type: 0,
  }, "Support / case 42")
  await client.createGuildChannel("100", {
    name: "Support",
    type: 4,
  }, "Support / case 42")

  assert.deepEqual(requests, [
    {
      body: {
        default_auto_archive_duration: 1_440,
        name: "customer-help",
        nsfw: false,
        parent_id: "200",
        rate_limit_per_user: 30,
        topic: "Reviewed support queue",
        type: 0,
      },
      method: "POST",
      reason: "Support%20%2F%20case%2042",
      url: `${API_BASE_URL}/guilds/100/channels`,
    },
    {
      body: { name: "Support", type: 4 },
      method: "POST",
      reason: "Support%20%2F%20case%2042",
      url: `${API_BASE_URL}/guilds/100/channels`,
    },
  ])
})

test("Discord client never retries a rate-limited channel creation", async () => {
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({
        message: "rate limited",
        retry_after: 0.001,
      }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.createGuildChannel(
      "100",
      { name: "customer-help", type: 0 },
      "Reviewed support queue",
    ),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && error.retryAfterMs === 1
    ),
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord initial forum and media creation preserves exact tag-filter wire settings and assigned tag IDs", async () => {
  for (const type of [15, 16]) {
    let calls = 0
    const defaultTagSetting = type === 15 ? "match_some" : "match_all"
    const records: RecordedObservation[] = []
    const response = { id: "201", guild_id: "100", type, flags: 16, available_tags: [
      { id: "501", name: "Reviewed tag", moderated: false, emoji_id: null, emoji_name: "📌" },
    ], default_tag_setting: defaultTagSetting, default_reaction_emoji: null, default_sort_order: null }
    const client = new DiscordClient({ token: TOKEN, observer: recordingObserver(records), fetchImplementation: async (input, init) => {
      calls += 1
      assert.equal(String(input), "https://discord.com/api/v10/guilds/100/channels")
      assert.equal(init?.method, "POST")
      const body = JSON.parse(init!.body as string)
      assert.deepEqual(body, { name: "Reviewed forum", type, flags: 16, available_tags: [{ name: "Reviewed tag", moderated: false, emoji_id: null, emoji_name: "📌" }],
        default_reaction_emoji: null, default_sort_order: null, default_tag_setting: defaultTagSetting, default_thread_rate_limit_per_user: 9,
        ...(type === 15 ? { default_forum_layout: 2 } : {}) })
      return jsonResponse(response)
    } })
    const actual = await client.createGuildChannel("100", { name: "Reviewed forum", type, flags: 16,
      availableTags: [{ name: "Reviewed tag", moderated: false, emojiId: null, emojiName: "📌" }],
      defaultReactionEmoji: null, defaultSortOrder: null, defaultTagSetting, defaultThreadRateLimitPerUser: 9,
      ...(type === 15 ? { defaultForumLayout: 2 } : {}) }, "Reviewed initial settings")
    assert.deepEqual(actual, response)
    assert.equal(calls, 1)
    assert.equal(records[0]!.operation, "create_forum_channel")
  }
})

test("Discord initial forum tag search defaults reject invalid or incompatible fields before HTTP", () => {
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse({}) } })
  for (const value of [0, "match-all", "invalid", null, undefined]) {
    for (const type of [15, 16]) assert.throws(() => client.createGuildChannel("100", { name: "Reviewed", type, defaultTagSetting: value } as never, "Reviewed"), RangeError)
  }
  assert.throws(() => client.createGuildChannel("100", { name: "Reviewed", type: 0, defaultTagSetting: "match_all" }, "Reviewed"), RangeError)
  assert.throws(() => client.createGuildChannel("100", { name: "Reviewed", type: 15, defaultTagSetting: "match_all", rawDefaultTagSetting: "match_some" } as never, "Reviewed"), RangeError)
  assert.throws(() => client.createGuildChannel("100", { name: "Reviewed", type: 16, defaultTagSetting: "match_all", defaultForumLayout: 2 }, "Reviewed"), RangeError)
  assert.throws(() => client.createGuildChannel("100", { name: "Reviewed", type: 15, defaultTagSetting: "match_all", availableTags: [
    { id: "caller-tag-id", name: "Reviewed", moderated: false, emojiId: null, emojiName: null },
  ] } as never, "Reviewed"), RangeError)
  assert.equal(calls, 0)
})

test("Discord bounded created-forum reader preserves explicit null and missing settings without defaulting", async () => {
  const bodies = [{ id: "201", guild_id: "100", type: 15, available_tags: [{ id: "501", name: "Tag", moderated: false, emoji_id: null, emoji_name: null }], default_tag_setting: null },
    { id: "201", guild_id: "100", type: 16 }]
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (input, init) => {
    assert.equal(String(input), "https://discord.com/api/v10/channels/201")
    assert.equal(init?.method, "GET")
    return jsonResponse(bodies[calls++])
  } })
  assert.deepEqual(await client.getCreatedForumChannel("201"), bodies[0])
  const missing = await client.getCreatedForumChannel("201")
  assert.deepEqual(missing, bodies[1])
  assert.equal(Object.hasOwn(missing, "default_tag_setting"), false)
  for (const id of ["0", "01", "18446744073709551616", "invalid", undefined]) await assert.rejects(client.getCreatedForumChannel(id as string), RangeError)
  assert.equal(calls, 2)
})

test("Discord bounded forum creation and reader reject overflow or malformed records", async () => {
  assert.equal(DISCORD_LIMITS.forumChannelResponseBytes, 512 * 1_024)
  for (const body of ["{", "null", "[]", '"private-response"']) {
    const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => new Response(body, { status: 200 }) })
    await assert.rejects(client.getCreatedForumChannel("201"), (error: unknown) => error instanceof ChannelMetadataEvidenceError && error.cause === undefined)
  }
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => new Response("x".repeat(DISCORD_LIMITS.forumChannelResponseBytes + 1), { status: 200 }) })
  await assert.rejects(client.getCreatedForumChannel("201"), /exceeded its local response bound/u)
  for (const type of [15, 16]) await assert.rejects(client.createGuildChannel("100", { name: "Reviewed", type }, "Reviewed"), /exceeded its local response bound/u)
})

test("Discord initial forum creation and bounded reader forward cancellation without private causes", async () => {
  let calls = 0
  const controller = new AbortController()
  controller.abort(new Error("private forum cancellation reason"))
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (_input, init) => {
    calls += 1
    assert.equal(init?.signal?.aborted, true)
    init?.signal?.throwIfAborted()
    return jsonResponse({})
  } })
  for (const request of [
    client.getCreatedForumChannel("201", { signal: controller.signal }),
    client.createGuildChannel("100", { name: "Reviewed", type: 15 }, "Reviewed", { signal: controller.signal }),
  ]) await assert.rejects(request, (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.equal(error.name, "DiscordTransportError")
    assert.equal("operationalCategory" in error ? error.operationalCategory : undefined, "cancelled")
    assert.equal(error.cause, undefined)
    assert.equal(error.message.includes("private forum cancellation reason"), false)
    return true
  })
  assert.equal(calls, 2)
})

test("Discord forum creation and bounded reader redact private failures and never retry mutations", async () => {
  const privateText = "private initial forum settings"
  const id = "100000000000000001"
  for (const operation of ["create-forum", "create-media", "read"] as const) {
    for (const status of [403, 408, 429, null]) {
      let calls = 0
      const client = new DiscordClient({ token: TOKEN, maxRetries: operation === "read" ? 0 : 3,
        sleep: async () => assert.fail("No mutation retry"), fetchImplementation: async () => {
          calls += 1
          if (status === null) throw new Error(`${privateText} ${id}`)
          return jsonResponse({ message: `${privateText} ${id}`, retry_after: 0.001 }, status)
        } })
      await assert.rejects(operation === "read" ? client.getCreatedForumChannel(id) : client.createGuildChannel(id, { name: "Reviewed", type: operation === "create-forum" ? 15 : 16 }, privateText), (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.equal(error.cause, undefined)
        assert.match(error.message, operation === "read" ? /\/channels\/\{channel.id\}/u : /\/guilds\/\{guild.id\}\/channels/u)
        for (const value of [privateText, id, TOKEN]) assert.equal(error.message.includes(value), false)
        return true
      })
      assert.equal(calls, 1)
    }
  }
})

test("Discord client sends one complete atomically cloneable forum body", async () => {
  let body: unknown = null
  const topic = "f".repeat(1_024)
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      return jsonResponse({ guild_id: "100", id: "201", name: "reviewed-copy", type: 15 })
    },
    token: TOKEN,
  })

  await client.createGuildChannel("100", {
    availableTags: [
      {
        emojiId: null,
        emojiName: "📌",
        moderated: true,
        name: "Pinned",
      },
      {
        emojiId: "300",
        emojiName: null,
        moderated: false,
        name: "Custom",
      },
    ],
    defaultAutoArchiveDuration: 4_320,
    defaultForumLayout: 2,
    defaultReactionEmoji: { emojiId: null, emojiName: "✅" },
    defaultSortOrder: 1,
    defaultThreadRateLimitPerUser: 7,
    flags: 16,
    name: "reviewed-copy",
    nsfw: false,
    parentId: "200",
    permissionOverwrites: [{ allow: "1024", deny: "0", id: "100", type: 0 }],
    rateLimitPerUser: 5,
    topic,
    type: 15,
  }, "Reviewed forum clone")

  assert.deepEqual(body, {
    available_tags: [
      {
        emoji_id: null,
        emoji_name: "📌",
        moderated: true,
        name: "Pinned",
      },
      {
        emoji_id: "300",
        emoji_name: null,
        moderated: false,
        name: "Custom",
      },
    ],
    default_auto_archive_duration: 4_320,
    default_forum_layout: 2,
    default_reaction_emoji: { emoji_id: null, emoji_name: "✅" },
    default_sort_order: 1,
    default_thread_rate_limit_per_user: 7,
    flags: 16,
    name: "reviewed-copy",
    nsfw: false,
    parent_id: "200",
    permission_overwrites: [{ allow: "1024", deny: "0", id: "100", type: 0 }],
    rate_limit_per_user: 5,
    topic,
    type: 15,
  })
})

test("Discord client sends one narrow forum-post body with fixed telemetry", async () => {
  let request: {
    body: unknown
    method: string
    reason: string | null
    url: string
  } | null = null
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      request = {
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      }
      return jsonResponse({
        guild_id: "100",
        id: "300",
        message: {
          author: { bot: true, id: "400", username: "connector" },
          channel_id: "300",
          content: "Reviewed body",
          guild_id: "100",
          id: "300",
          timestamp: "2026-08-20T00:00:00.000Z",
          type: 0,
        },
        name: "Reviewed post",
        owner_id: "400",
        parent_id: "200",
        type: 11,
      })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  await client.createForumPost("200", {
    allowedMentions: { replied_user: false, users: ["500"] },
    appliedTagIds: ["600"],
    autoArchiveDuration: 1_440,
    content: "Reviewed body",
    name: "Reviewed post",
    rateLimitPerUser: 15,
  }, "Support / case 42")

  assert.deepEqual(request, {
    body: {
      applied_tags: ["600"],
      auto_archive_duration: 1_440,
      message: {
        allowed_mentions: { replied_user: false, users: ["500"] },
        content: "Reviewed body",
      },
      name: "Reviewed post",
      rate_limit_per_user: 15,
    },
    method: "POST",
    reason: "Support%20%2F%20case%2042",
    url: `${API_BASE_URL}/channels/200/threads`,
  })
  assert.deepEqual(records, [{
    completions: [{ outcome: "ok" }],
    operation: "create_forum_post",
    retries: 0,
    runs: 1,
  }])
  assert.equal(JSON.stringify(records).includes("200"), false)
})

test("Discord forum and media text post transport requires canonical positive parent IDs before HTTP", () => {
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse({}) } })
  const input = { allowedMentions: { parse: [], replied_user: false }, content: "Private reviewed body", name: "Private reviewed name" } as const
  for (const id of ["0", "01", "18446744073709551616", "invalid", undefined]) {
    assert.throws(() => client.createForumPost(id as string, input, "Private reviewed reason"), RangeError)
  }
  assert.equal(calls, 0)
})

test("Discord forum and media text post transport bounds the complete thread and starter response", async () => {
  const maximum = 65_536
  assert.equal(DISCORD_LIMITS.forumPostResponseBytes, maximum)
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => new Response("x".repeat(maximum + 1), { status: 200 }) })
  await assert.rejects(client.createForumPost("200", { allowedMentions: { parse: [], replied_user: false },
    content: "Private reviewed body", name: "Private reviewed name" }, "Private reviewed reason"), /exceeded its local response bound/u)
})

test("Discord forum and media text post failures never retry or retain private diagnostic details", async () => {
  const channelId = "200000000000000001"
  const privateText = "private reviewed content and reason"
  for (const status of [400, 408, 429, null]) {
    let calls = 0
    let sleeps = 0
    const records: RecordedObservation[] = []
    const client = new DiscordClient({ token: TOKEN, maxRetries: 3, observer: recordingObserver(records),
      sleep: async () => { sleeps += 1 }, fetchImplementation: async () => {
        calls += 1
        if (status === null) throw new Error(`${privateText} /channels/${channelId}/threads`)
        return jsonResponse({ message: `${privateText} ${channelId}`, retry_after: 0.001 }, status)
      } })
    await assert.rejects(client.createForumPost(channelId, { allowedMentions: { parse: [], replied_user: false },
      content: privateText, name: "Private reviewed name" }, privateText), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.cause, undefined)
      assert.match(error.message, /\/channels\/\{channel.id\}\/threads/u)
      for (const value of [privateText, channelId, TOKEN]) assert.equal(error.message.includes(value), false)
      if (error instanceof DiscordApiError) assert.equal(error.route, "/channels/{channel.id}/threads")
      return true
    })
    assert.equal(calls, 1)
    assert.equal(sleeps, 0)
    assert.equal(records[0]!.retries, 0)
    assert.equal(JSON.stringify(records).includes(privateText), false)
    assert.equal(JSON.stringify(records).includes(channelId), false)
  }
})

test("Discord bounded forum post verification reads use exact thread and starter routes", async () => {
  const urls: string[] = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({ token: TOKEN, observer: recordingObserver(records), fetchImplementation: async (input, init) => {
    assert.equal(init?.method, "GET")
    urls.push(String(input))
    return jsonResponse({ id: "300" })
  } })
  assert.deepEqual(await client.getForumPostThread("300"), { id: "300" })
  assert.deepEqual(await client.getForumPostStarterMessage("300"), { id: "300" })
  assert.deepEqual(urls, ["https://discord.com/api/v10/channels/300", "https://discord.com/api/v10/channels/300/messages/300"])
  assert.deepEqual(records.map(({ operation }) => operation), ["get_forum_post_thread", "get_forum_post_starter_message"])
  for (const invalid of ["0", "01", "18446744073709551616", "invalid", undefined]) {
    await assert.rejects(client.getForumPostThread(invalid as string), RangeError)
    await assert.rejects(client.getForumPostStarterMessage(invalid as string), RangeError)
  }
  assert.equal(urls.length, 2)
})

test("Discord bounded forum post verification reads reject malformed JSON, non-record bodies and overflow", async () => {
  for (const body of ["{", "null", "[]", '"private-starter-body"', "1", "x".repeat(DISCORD_LIMITS.forumPostResponseBytes + 1)]) {
    const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => new Response(body, { status: 200 }) })
    for (const read of [() => client.getForumPostThread("300"), () => client.getForumPostStarterMessage("300")]) {
      await assert.rejects(read(), (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.equal(error.cause, undefined)
        if (body.length > DISCORD_LIMITS.forumPostResponseBytes) assert.match(error.message, /exceeded its local response bound/u)
        else assert.ok(error instanceof ForumPostEvidenceError)
        assert.equal(error.message.includes("private-starter-body"), false)
        return true
      })
    }
  }
})

test("Discord bounded forum post verification reads suppress private HTTP, transport and cancellation details", async () => {
  const threadId = "300000000000000001"
  const privateText = "private thread or starter content"
  for (const method of ["getForumPostThread", "getForumPostStarterMessage"] as const) {
    for (const phase of ["http", "transport", "cancelled"] as const) {
      let calls = 0
      const controller = new AbortController()
      const client = new DiscordClient({ token: TOKEN, maxRetries: 0, fetchImplementation: async (_input, init) => {
        calls += 1
        assert.ok(init?.signal instanceof AbortSignal)
        if (phase === "cancelled") { controller.abort(new Error(privateText)); throw init.signal.reason }
        if (phase === "transport") throw new Error(`${privateText} ${threadId}`)
        return jsonResponse({ message: `${privateText} ${threadId}` }, 403)
      } })
      await assert.rejects(client[method](threadId, { signal: controller.signal }), (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.equal(error.cause, undefined)
        assert.match(error.message, /\/channels\/\{thread.id\}/u)
        for (const value of [privateText, threadId, TOKEN]) assert.equal(error.message.includes(value), false)
        return true
      })
      assert.equal(calls, 1)
    }
  }
})

test("Discord forum starter files use one exact multipart body for file-only and text-plus-file variants", async () => {
  for (const count of [1, 2, DISCORD_LIMITS.forumPostFiles]) {
    let calls = 0
    const files = Array.from({ length: count }, (_, index) => ({ bytes: Uint8Array.of(index, 255, 42), filename: `report-${index}.bin`,
      ...(index === 0 ? { description: "Accessible private description" } : {}) }))
    const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (input, init) => {
      calls += 1
      assert.equal(String(input), "https://discord.com/api/v10/channels/200/threads")
      assert.equal(init?.method, "POST")
      assert.equal(new Headers(init?.headers).get("Content-Type"), null)
      assert.ok(init?.body instanceof FormData)
      const form = init.body
      assert.deepEqual([...form.keys()], ["payload_json", ...files.map((_, index) => `files[${index}]`)])
      const payload = JSON.parse(form.get("payload_json") as string)
      assert.deepEqual(payload, { name: "Reviewed post", applied_tags: ["600"], auto_archive_duration: 1_440, rate_limit_per_user: 15,
        message: { allowed_mentions: { parse: [], replied_user: false }, ...(count === 2 ? { content: "Reviewed body" } : {}),
          attachments: files.map((file, index) => ({ id: String(index), filename: file.filename,
            ...(file.description === undefined ? {} : { description: file.description }) })) } })
      for (const [index, expected] of files.entries()) {
        const part = form.get(`files[${index}]`)
        assert.ok(part instanceof File)
        assert.equal(part.name, expected.filename)
        assert.deepEqual(new Uint8Array(await part.arrayBuffer()), expected.bytes)
      }
      return jsonResponse({ id: "300" })
    } })
    await client.createForumPost("200", { allowedMentions: { parse: [], replied_user: false }, appliedTagIds: ["600"], autoArchiveDuration: 1_440,
      name: "Reviewed post", rateLimitPerUser: 15, files, ...(count === 2 ? { content: "Reviewed body" } : {}) }, "Reviewed upload")
    assert.equal(calls, 1)
  }
})

test("Discord forum starter files reject unsupported, sparse, duplicate and over-budget inputs before HTTP", () => {
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse({}) } })
  const valid = { allowedMentions: { parse: [], replied_user: false }, name: "Reviewed post", content: "Reviewed body", files: [{ bytes: Uint8Array.of(1), filename: "report.bin" }] }
  const malformedFiles = [
    [], new Array(1), null, undefined, [{ bytes: new Uint8Array(), filename: "empty" }],
    [{ bytes: "private bytes", filename: "wrong" }], [{ bytes: Uint8Array.of(1), filename: "../secret" }],
    [{ bytes: Uint8Array.of(1), filename: "bad\ud800" }], [{ bytes: Uint8Array.of(1), filename: "report", description: "\u0000" }],
    [{ bytes: Uint8Array.of(1), filename: "report", description: " " }], [{ bytes: Uint8Array.of(1), filename: "report", description: undefined }],
    [{ bytes: Uint8Array.of(1), filename: "report", id: "0" }],
    [{ bytes: Uint8Array.of(1), filename: "report", url: "https://private.example/file" }],
    [{ bytes: Uint8Array.of(1), filename: "Report" }, { bytes: Uint8Array.of(2), filename: "report" }],
    [{ bytes: new Uint8Array(DISCORD_LIMITS.attachmentBytes + 1), filename: "oversized" }],
    [{ bytes: new Uint8Array(DISCORD_LIMITS.attachmentBytes / 2 + 1), filename: "first" }, { bytes: new Uint8Array(DISCORD_LIMITS.attachmentBytes / 2), filename: "second" }],
    Array.from({ length: DISCORD_LIMITS.forumPostFiles + 1 }, (_, index) => ({ bytes: Uint8Array.of(index), filename: String(index) })),
  ]
  for (const files of malformedFiles) assert.throws(() => client.createForumPost("200", { ...valid, files } as unknown as CreateForumPostInput, "Reviewed upload"), RangeError)
  for (const content of ["", " ", null, undefined]) assert.throws(() => client.createForumPost("200", { ...valid, content } as unknown as CreateForumPostInput, "Reviewed upload"), RangeError)
  for (const extra of [{ embeds: [] }, { attachments: [] }, { message: {} }, { flags: 0 }]) assert.throws(() => client.createForumPost("200", { ...valid, ...extra } as unknown as CreateForumPostInput, "Reviewed upload"), RangeError)
  const inheritedFiles = Object.assign(Object.create({ files: valid.files }), { allowedMentions: valid.allowedMentions, name: valid.name, content: valid.content })
  assert.throws(() => client.createForumPost("200", inheritedFiles, "Reviewed upload"), RangeError)
  const inheritedContent = Object.assign(Object.create({ content: "\u0000" }), { allowedMentions: valid.allowedMentions, name: valid.name, files: valid.files })
  assert.throws(() => client.createForumPost("200", inheritedContent, "Reviewed upload"), RangeError)
  assert.equal(calls, 0)
})

test("Discord forum multipart starters retain non-retried private failures and bounded responses", async () => {
  const request = { allowedMentions: { parse: [], replied_user: false }, name: "Private file starter", files: [{ bytes: Uint8Array.of(1), filename: "private-file.bin" }] } as const
  for (const status of [408, 429, null]) {
    let calls = 0
    const client = new DiscordClient({ token: TOKEN, maxRetries: 3, sleep: async () => assert.fail("No mutation retry"), fetchImplementation: async () => {
      calls += 1
      if (status === null) throw new Error("private file path and bytes")
      return jsonResponse({ message: "private file path and bytes", retry_after: 0.001 }, status)
    } })
    await assert.rejects(client.createForumPost("200", request, "Private upload reason"), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.cause, undefined)
      assert.equal(error.message.includes("private"), false)
      return true
    })
    assert.equal(calls, 1)
  }
  const bounded = new DiscordClient({ token: TOKEN, fetchImplementation: async () => new Response("x".repeat(DISCORD_LIMITS.forumPostResponseBytes + 1), { status: 200 }) })
  await assert.rejects(bounded.createForumPost("200", request, "Private upload reason"), /exceeded its local response bound/u)
})

test("Discord client never retries a rate-limited forum post", async () => {
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0.001 }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.createForumPost("200", {
      allowedMentions: { parse: [], replied_user: false },
      content: "Reviewed body",
      name: "Reviewed post",
    }, "Reviewed forum post"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && error.retryAfterMs === 1
    ),
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client rejects invalid forum-post inputs before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })
  const valid = {
    allowedMentions: { parse: [], replied_user: false } as const,
    content: "Reviewed body",
    name: "Reviewed post",
  }

  assert.throws(() => client.createForumPost("invalid", valid, "reviewed"), /channel ID/)
  assert.throws(
    () => client.createForumPost("200", { ...valid, name: " reviewed" }, "reviewed"),
    /forum-post name/,
  )
  assert.throws(
    () => client.createForumPost("200", { ...valid, content: "" }, "reviewed"),
    /must not be blank/,
  )
  assert.throws(
    () => client.createForumPost("200", { ...valid, appliedTagIds: [] }, "reviewed"),
    /tag IDs/,
  )
  assert.throws(
    () => client.createForumPost("200", { ...valid, autoArchiveDuration: 30 }, "reviewed"),
    /auto-archive/,
  )
  assert.throws(
    () => client.createForumPost("200", { ...valid, rateLimitPerUser: 21_601 }, "reviewed"),
    /slowmode/,
  )
  assert.throws(
    () => client.createForumPost("200", {
      ...valid,
      allowedMentions: {
        parse: [],
        replied_user: false,
        roles: ["500"],
      },
    } as unknown as CreateForumPostInput, "reviewed"),
    /parsing must be empty/,
  )
  assert.throws(
    () => client.createForumPost("200", {
      ...valid,
      allowedMentions: { parse: [], replied_user: "false" },
    } as unknown as CreateForumPostInput, "reviewed"),
    /must be a boolean/,
  )
  assert.throws(
    () => client.createForumPost("200", null as unknown as CreateForumPostInput, "reviewed"),
    /input must be an object/,
  )
  assert.throws(() => client.createForumPost("200", valid, ""), /must not be blank/)
  assert.equal(requests, 0)
})

test("Discord client sends exact non-retried anchored and standalone thread contracts", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      const response = [
        { id: "300", name: "Anchored", type: 11 },
        { id: "301", name: "Private", type: 12 },
        { id: "302", name: "Announcement", type: 10 },
      ][requests.length - 1]
      return jsonResponse({
        ...response,
        guild_id: "100",
        owner_id: "400",
        parent_id: "200",
      })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  await client.createThreadFromMessage("200", "300", {
    autoArchiveDuration: 1_440,
    name: "Anchored",
    rateLimitPerUser: 15,
  }, "Reviewed anchored thread")
  await client.createThreadWithoutMessage("200", {
    autoArchiveDuration: 4_320,
    invitable: false,
    name: "Private",
    rateLimitPerUser: 30,
    type: 12,
  }, "Reviewed private thread")
  await client.createThreadWithoutMessage("200", {
    autoArchiveDuration: 1_440,
    name: "Announcement",
    rateLimitPerUser: 0,
    type: 10,
  }, "Reviewed announcement thread")

  assert.deepEqual(requests, [{
    body: {
      auto_archive_duration: 1_440,
      name: "Anchored",
      rate_limit_per_user: 15,
    },
    method: "POST",
    reason: "Reviewed%20anchored%20thread",
    url: `${API_BASE_URL}/channels/200/messages/300/threads`,
  }, {
    body: {
      auto_archive_duration: 4_320,
      invitable: false,
      name: "Private",
      rate_limit_per_user: 30,
      type: 12,
    },
    method: "POST",
    reason: "Reviewed%20private%20thread",
    url: `${API_BASE_URL}/channels/200/threads`,
  }, {
    body: {
      auto_archive_duration: 1_440,
      name: "Announcement",
      rate_limit_per_user: 0,
      type: 10,
    },
    method: "POST",
    reason: "Reviewed%20announcement%20thread",
    url: `${API_BASE_URL}/channels/200/threads`,
  }])
  assert.deepEqual(records.map((record) => record.operation), [
    "create_thread_from_message",
    "create_thread_without_message",
    "create_thread_without_message",
  ])
  assert.equal(records.every((record) => record.retries === 0), true)
})

test("Discord client validates exact thread inputs before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })
  const anchored: CreateThreadFromMessageInput = {
    autoArchiveDuration: 1_440,
    name: "Reviewed",
    rateLimitPerUser: 0,
  }
  const standalone: CreateThreadWithoutMessageInput = {
    ...anchored,
    type: 11,
  }

  assert.throws(
    () => client.createThreadFromMessage("bad", "300", anchored, "reviewed"),
    /parent channel ID/,
  )
  assert.throws(
    () => client.createThreadFromMessage("200", "bad", anchored, "reviewed"),
    /source message ID/,
  )
  assert.throws(
    () => client.createThreadFromMessage("200", "300", { ...anchored, name: " reviewed" }, "reviewed"),
    /thread name/,
  )
  assert.throws(
    () => client.createThreadFromMessage("200", "300", { ...anchored, autoArchiveDuration: 30 }, "reviewed"),
    /auto-archive/,
  )
  assert.throws(
    () => client.createThreadWithoutMessage("200", { ...standalone, type: 0 }, "reviewed"),
    /type is not supported/,
  )
  assert.throws(
    () => client.createThreadWithoutMessage("200", { ...standalone, invitable: false }, "reviewed"),
    /public thread creation does not accept invitable/,
  )
  assert.throws(
    () => client.createThreadWithoutMessage("200", { ...standalone, type: 10, invitable: false }, "reviewed"),
    /public thread creation does not accept invitable/,
  )
  assert.throws(
    () => client.createThreadWithoutMessage("200", { ...standalone, type: 12 }, "reviewed"),
    /requires explicit invitable/,
  )
  assert.throws(
    () => client.createThreadWithoutMessage(
      "200",
      null as unknown as CreateThreadWithoutMessageInput,
      "reviewed",
    ),
    /input must be an object/,
  )
  assert.equal(requests, 0)
})

test("Discord client sends current role creation and exact lookup contracts", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({
        body,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return jsonResponse({
        color: 3_447_003,
        colors: {
          primary_color: 3_447_003,
          secondary_color: null,
          tertiary_color: null,
        },
        flags: 0,
        hoist: false,
        id: "300",
        managed: false,
        mentionable: false,
        name: "Support",
        permissions: "3072",
        position: 1,
      })
    },
    token: TOKEN,
  })

  await client.createGuildRole("100", {
    hoist: false,
    mentionable: false,
    name: "Support",
    permissions: "3072",
    primaryColor: 3_447_003,
  }, "Support / case 42")
  await client.getGuildRole("100", "300")

  assert.deepEqual(requests, [
    {
      body: {
        colors: {
          primary_color: 3_447_003,
          secondary_color: null,
          tertiary_color: null,
        },
        hoist: false,
        mentionable: false,
        name: "Support",
        permissions: "3072",
      },
      method: "POST",
      reason: "Support%20%2F%20case%2042",
      url: `${API_BASE_URL}/guilds/100/roles`,
    },
    {
      body: null,
      method: "GET",
      reason: null,
      url: `${API_BASE_URL}/guilds/100/roles/300`,
    },
  ])
})

test("Discord client never retries rate-limited role creation", async () => {
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0.001 }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.createGuildRole("100", {
      hoist: false,
      mentionable: false,
      name: "Support",
      permissions: "0",
      primaryColor: 0,
    }, "Reviewed support role"),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

function roleIconPng(): Uint8Array {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const u32 = (value: number) => {
    const result = Buffer.alloc(4)
    result.writeUInt32BE(value)
    return result
  }
  const chunk = (type: string, data = Buffer.alloc(0)) => Buffer.concat([
    u32(data.byteLength),
    Buffer.from(type, "ascii"),
    data,
    Buffer.alloc(4),
  ])
  const header = Buffer.alloc(13)
  header.writeUInt32BE(64, 0)
  header.writeUInt32BE(64, 4)
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IEND")])
}

test("Discord client reads exact role-member counts and sends one narrow role PATCH", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({
        body,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      if (init?.method === "PATCH") {
        return jsonResponse({
          color: 1,
          colors: {
            primary_color: 1,
            secondary_color: 2,
            tertiary_color: null,
          },
          flags: 0,
          hoist: true,
          id: "300",
          managed: false,
          mentionable: false,
          name: "Support",
          permissions: "3072",
          position: 1,
        })
      }
      return jsonResponse({ 300: 5, 200: 0 })
    },
    token: TOKEN,
  })

  assert.deepEqual(await client.getGuildRoleMemberCounts("100"), {
    200: 0,
    300: 5,
  })
  await client.modifyGuildRole("100", "300", {
    colors: {
      primaryColor: 1,
      secondaryColor: 2,
      tertiaryColor: null,
    },
    hoist: true,
    name: "Support",
    permissions: "3072",
  }, "Support / reviewed")

  assert.deepEqual(requests, [
    {
      body: null,
      method: "GET",
      reason: null,
      url: `${API_BASE_URL}/guilds/100/roles/member-counts`,
    },
    {
      body: {
        colors: {
          primary_color: 1,
          secondary_color: 2,
          tertiary_color: null,
        },
        hoist: true,
        name: "Support",
        permissions: "3072",
      },
      method: "PATCH",
      reason: "Support%20%2F%20reviewed",
      url: `${API_BASE_URL}/guilds/100/roles/300`,
    },
  ])
})

test("Discord client serializes exact mutually exclusive role icon intents", async () => {
  const bodies: unknown[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      bodies.push(typeof init?.body === "string" ? JSON.parse(init.body) : null)
      return jsonResponse({})
    },
    token: TOKEN,
  })
  const bytes = roleIconPng()
  await client.modifyGuildRole("100", "300", {
    roleIcon: { bytes, format: "png", kind: "image" },
  }, "Reviewed image")
  await client.modifyGuildRole("100", "300", {
    roleIcon: { kind: "unicode", value: "🛡️" },
  }, "Reviewed emoji")
  await client.modifyGuildRole("100", "300", {
    roleIcon: { kind: "clear" },
  }, "Reviewed clear")
  assert.deepEqual(bodies, [
    {
      icon: `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`,
      unicode_emoji: null,
    },
    { icon: null, unicode_emoji: "🛡️" },
    { icon: null, unicode_emoji: null },
  ])
})

test("Discord client projects command-role dependencies and sends one exact role DELETE", async () => {
  const requests: Array<{
    authorization: string | null
    method: string
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        authorization: new Headers(init?.headers).get("Authorization"),
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      if (init?.method === "DELETE") return new Response(null, { status: 204 })
      return jsonResponse([{
        application_id: "100",
        guild_id: "200",
        id: "300",
        permissions: [{ id: "400", permission: true, type: 1 }],
      }])
    },
    token: TOKEN,
  })

  assert.deepEqual(
    await client.listGuildApplicationCommandPermissions("100", "200"),
    [{
      applicationId: "100",
      commandId: "300",
      guildId: "200",
      permissions: [{
        allowed: true,
        id: "400",
        type: 1,
        unknownFieldCount: 0,
      }],
      unknownFieldCount: 0,
    }],
  )
  await client.deleteGuildRole("200", "400", "Retire role / reviewed")

  assert.deepEqual(requests, [{
    authorization: `Bot ${TOKEN}`,
    method: "GET",
    reason: null,
    url: `${API_BASE_URL}/applications/100/guilds/200/commands/permissions`,
  }, {
    authorization: `Bot ${TOKEN}`,
    method: "DELETE",
    reason: "Retire%20role%20%2F%20reviewed",
    url: `${API_BASE_URL}/guilds/200/roles/400`,
  }])
})

test("Discord client fails closed on command-permission drift and never retries role deletion", async () => {
  const drift = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse([{
      application_id: "100",
      future_command_field: true,
      guild_id: "200",
      id: "300",
      permissions: [{
        future_permission_field: true,
        id: "400",
        permission: true,
        type: 1,
      }],
    }]),
    token: TOKEN,
  })
  assert.deepEqual(
    await drift.listGuildApplicationCommandPermissions("100", "200"),
    [{
      applicationId: "100",
      commandId: "300",
      guildId: "200",
      permissions: [{
        allowed: true,
        id: "400",
        type: 1,
        unknownFieldCount: 1,
      }],
      unknownFieldCount: 1,
    }],
  )

  for (const body of [
    [{ application_id: "999", guild_id: "200", id: "300", permissions: [] }],
    [{ application_id: "100", guild_id: "999", id: "300", permissions: [] }],
    [
      { application_id: "100", guild_id: "200", id: "300", permissions: [] },
      { application_id: "100", guild_id: "200", id: "300", permissions: [] },
    ],
  ]) {
    const malformed = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse(body),
      token: TOKEN,
    })
    await assert.rejects(
      malformed.listGuildApplicationCommandPermissions("100", "200"),
      /invalid application-command permission evidence/,
    )
  }

  let requests = 0
  let sleeps = 0
  const limited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0.001 }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  await assert.rejects(
    limited.deleteGuildRole("200", "400", "reviewed"),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client sends one exact role-position PATCH and returns the complete response", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const roles = [
    { flags: 0, hoist: false, id: "100", managed: false, mentionable: false, name: "@everyone", permissions: "0", position: 0 },
    { flags: 0, hoist: false, id: "300", managed: false, mentionable: false, name: "Support", permissions: "0", position: 1 },
  ]
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return jsonResponse(roles, 200)
    },
    maxRetries: 3,
    token: TOKEN,
  })

  assert.deepEqual(
    await client.modifyGuildRolePositions(
      "100",
      [{ id: "300", position: 1 }],
      "Reviewed hierarchy / case 42",
    ),
    roles,
  )
  assert.deepEqual(requests, [{
    body: [{ id: "300", position: 1 }],
    method: "PATCH",
    reason: "Reviewed%20hierarchy%20%2F%20case%2042",
    url: `${API_BASE_URL}/guilds/100/roles`,
  }])
})

test("Discord client rejects unsafe role-position contracts before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse([])
    },
    token: TOKEN,
  })

  assert.throws(
    () => client.modifyGuildRolePositions("invalid", [{ id: "300", position: 1 }], "reviewed"),
    /guild ID/,
  )
  assert.throws(
    () => client.modifyGuildRolePositions("100", [], "reviewed"),
    /must contain/,
  )
  assert.throws(
    () => client.modifyGuildRolePositions("100", [
      { id: "300", position: 1 },
      { id: "300", position: 2 },
    ], "reviewed"),
    /invalid entry/,
  )
  assert.throws(
    () => client.modifyGuildRolePositions("100", [{ id: "bad", position: 1 }], "reviewed"),
    /invalid entry/,
  )
  assert.throws(
    () => client.modifyGuildRolePositions("100", [{ id: "300", position: -1 }], "reviewed"),
    /invalid entry/,
  )
  assert.throws(
    () => client.modifyGuildRolePositions(
      "100",
      [{ id: "300", position: 1, future: true } as never],
      "reviewed",
    ),
    /invalid entry/,
  )
  assert.equal(requests, 0)
})

test("Discord client requires exact role-position success and never retries or leaks causes", async () => {
  let requests = 0
  let sleeps = 0
  const secret = "private-role-order-transport-cause"
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      throw new Error(secret)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    client.modifyGuildRolePositions("100", [{ id: "300", position: 1 }], "reviewed"),
    (error: Error) => {
      assert.doesNotMatch(error.message, new RegExp(secret))
      assert.equal(error.cause, undefined)
      return true
    },
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)

  const wrongStatus = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => new Response(null, { status: 204 }),
    token: TOKEN,
  })
  await assert.rejects(
    wrongStatus.modifyGuildRolePositions("100", [{ id: "300", position: 1 }], "reviewed"),
    /PATCH \/guilds\/\{guild.id\}\/roles returned an unexpected success status/,
  )
})

test("Discord client sends one exact channel-position PATCH and requires empty 204", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return new Response(null, { status: 204 })
    },
    maxRetries: 3,
    token: TOKEN,
  })

  await client.modifyGuildChannelPositions(
    "100",
    [
      {
        id: "300",
        lockPermissions: false,
        parentId: "400",
        position: 0,
      },
      { id: "301", position: 1 },
    ],
    "Reviewed channel order / case 42",
  )

  assert.deepEqual(requests, [{
    body: [
      {
        id: "300",
        lock_permissions: false,
        parent_id: "400",
        position: 0,
      },
      { id: "301", position: 1 },
    ],
    method: "PATCH",
    reason: "Reviewed%20channel%20order%20%2F%20case%2042",
    url: `${API_BASE_URL}/guilds/100/channels`,
  }])
})

test("Discord client rejects unsafe channel-position contracts before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return new Response(null, { status: 204 })
    },
    token: TOKEN,
  })

  assert.throws(
    () => client.modifyGuildChannelPositions("invalid", [{ id: "300", position: 0 }], "reviewed"),
    /guild ID/,
  )
  assert.throws(
    () => client.modifyGuildChannelPositions("100", [], "reviewed"),
    /must contain/,
  )
  assert.throws(
    () => client.modifyGuildChannelPositions("100", [
      { id: "300", position: 0 },
      { id: "300", position: 1 },
    ], "reviewed"),
    /invalid entry/,
  )
  assert.throws(
    () => client.modifyGuildChannelPositions("100", [{ id: "bad", position: 0 }], "reviewed"),
    /invalid entry/,
  )
  assert.throws(
    () => client.modifyGuildChannelPositions("100", [{ id: "300", position: -1 }], "reviewed"),
    /invalid entry/,
  )
  assert.throws(
    () => client.modifyGuildChannelPositions(
      "100",
      [{ id: "300", parentId: "400", position: 0 } as never],
      "reviewed",
    ),
    /invalid entry/,
  )
  assert.throws(
    () => client.modifyGuildChannelPositions(
      "100",
      [{
        id: "300",
        lockPermissions: true,
        parentId: "400",
        position: 0,
      } as never],
      "reviewed",
    ),
    /invalid parent change/,
  )
  assert.throws(
    () => client.modifyGuildChannelPositions(
      "100",
      [
        {
          id: "300",
          lockPermissions: false,
          parentId: "400",
          position: 0,
        },
        {
          id: "301",
          lockPermissions: false,
          parentId: null,
          position: 1,
        },
      ],
      "reviewed",
    ),
    /invalid parent change/,
  )
  assert.equal(requests, 0)
})

test("Discord client never retries channel ordering or leaks transport causes", async () => {
  let requests = 0
  let sleeps = 0
  const secret = "private-channel-order-transport-cause"
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      throw new Error(secret)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    client.modifyGuildChannelPositions("100", [{ id: "300", position: 0 }], "reviewed"),
    (error: Error) => {
      assert.doesNotMatch(error.message, new RegExp(secret))
      assert.equal(error.cause, undefined)
      return true
    },
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)

  const wrongStatus = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({}, 200),
    token: TOKEN,
  })
  await assert.rejects(
    wrongStatus.modifyGuildChannelPositions("100", [{ id: "300", position: 0 }], "reviewed"),
    /PATCH \/guilds\/\{guild.id\}\/channels returned an unexpected success status/,
  )
})

test("Discord client deletes one exact guild channel with an encoded reason", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
    url: string
  }> = []
  const deleted = {
    guild_id: "100",
    id: "200",
    name: "retired-channel",
    parent_id: "300",
    permission_overwrites: [],
    position: 4,
    type: 0,
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: init?.body ?? null,
        method: init?.method || "GET",
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return jsonResponse(deleted)
    },
    maxRetries: 3,
    token: TOKEN,
  })

  assert.deepEqual(
    await client.deleteGuildChannel("200", "Reviewed retirement / case 42"),
    deleted,
  )
  assert.deepEqual(requests, [{
    body: null,
    method: "DELETE",
    reason: "Reviewed%20retirement%20%2F%20case%2042",
    url: `${API_BASE_URL}/channels/200`,
  }])
})

test("Discord client validates channel deletion and never retries or leaks causes", async () => {
  let requests = 0
  let sleeps = 0
  const secret = "private-channel-deletion-transport-cause"
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      throw new Error(secret)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  assert.throws(
    () => client.deleteGuildChannel("invalid", "reviewed"),
    /channel ID/,
  )
  await assert.rejects(
    client.deleteGuildChannel("200", "reviewed"),
    (error: Error) => {
      assert.doesNotMatch(error.message, new RegExp(secret))
      assert.equal(error.cause, undefined)
      return true
    },
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client rejects malformed role configuration evidence and input", async () => {
  let requests = 0
  const malformed = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ 0: 1 })
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => malformed.getGuildRoleMemberCounts("100"),
    RoleConfigurationEvidenceError,
  )

  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })
  assert.throws(
    () => client.modifyGuildRole("100", "300", {}, "reviewed"),
    /requires supported explicit fields/,
  )
  assert.throws(
    () => client.modifyGuildRole("100", "300", {
      colors: { primaryColor: 1, secondaryColor: null } as never,
    }, "reviewed"),
    /complete exact object/,
  )
  assert.throws(
    () => client.modifyGuildRole("100", "300", { permissions: "01" }, "reviewed"),
    /canonical decimal/,
  )
  assert.throws(
    () => client.modifyGuildRole("100", "300", {
      roleIcon: { kind: "unicode", value: "not emoji" },
    }, "reviewed"),
    /one NFC emoji grapheme/,
  )
  assert.throws(
    () => client.modifyGuildRole("100", "300", {
      roleIcon: { bytes: roleIconPng(), format: "jpeg", kind: "image" },
    }, "reviewed"),
    /format does not match/,
  )
  assert.throws(
    () => client.modifyGuildRole("invalid", "300", { hoist: false }, "reviewed"),
    /guild ID/,
  )
  assert.throws(
    () => client.modifyGuildRole("100", "300", { future: true } as never, "reviewed"),
    /supported explicit fields/,
  )
  assert.equal(requests, 1)
})

test("Discord client projects strict Welcome Screen reads and unknown-field counts", async () => {
  let requestUrl = ""
  let method = ""
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requestUrl = String(input)
      method = init?.method || "GET"
      return jsonResponse({
        description: "Welcome",
        future_top_level: "omitted",
        welcome_channels: [{
          channel_id: "200",
          description: "Read the rules",
          emoji_id: "300",
          emoji_name: "wave",
          future_channel_field: "omitted",
        }, {
          channel_id: "201",
          description: "Say hello",
          emoji_id: null,
          emoji_name: "👋",
        }],
      })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const result = await client.getGuildWelcomeScreen("100")

  assert.equal(requestUrl, `${API_BASE_URL}/guilds/100/welcome-screen`)
  assert.equal(method, "GET")
  assert.deepEqual(result, {
    description: "Welcome",
    unknownFieldCount: 1,
    welcomeChannels: [{
      channelId: "200",
      description: "Read the rules",
      emojiId: "300",
      emojiName: "wave",
      unknownFieldCount: 1,
    }, {
      channelId: "201",
      description: "Say hello",
      emojiId: null,
      emojiName: "👋",
      unknownFieldCount: 0,
    }],
  })
  assert.equal(records[0]?.operation, "get_guild_welcome_screen")
})

test("Discord client sends one exact non-retried Welcome Screen PATCH", async () => {
  let requests = 0
  let requestBody: unknown
  let auditReason = ""
  let method = ""
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      requests += 1
      method = init?.method || "GET"
      auditReason = new Headers(init?.headers).get("X-Audit-Log-Reason") || ""
      requestBody = JSON.parse(String(init?.body))
      return jsonResponse({
        description: "Welcome",
        welcome_channels: [{
          channel_id: "200",
          description: "Read the rules",
          emoji_id: "300",
          emoji_name: "wave",
        }],
      })
    },
    maxRetries: 3,
    token: TOKEN,
  })

  const result = await client.modifyGuildWelcomeScreen("100", {
    description: "Welcome",
    enabled: true,
    welcomeChannels: [{
      channelId: "200",
      description: "Read the rules",
      emojiId: "300",
      emojiName: "wave",
    }],
  }, "Reviewed Welcome Screen / launch")

  assert.equal(requests, 1)
  assert.equal(method, "PATCH")
  assert.equal(auditReason, "Reviewed%20Welcome%20Screen%20%2F%20launch")
  assert.deepEqual(requestBody, {
    description: "Welcome",
    enabled: true,
    welcome_channels: [{
      channel_id: "200",
      description: "Read the rules",
      emoji_id: "300",
      emoji_name: "wave",
    }],
  })
  assert.equal(result.welcomeChannels[0]?.channelId, "200")

  requests = 0
  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({
        code: 20_016,
        message: "rate limited",
        retry_after: 0,
      }, 429)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.modifyGuildWelcomeScreen("100", {
      description: null,
      enabled: false,
      welcomeChannels: [],
    }, "Reviewed"),
    DiscordApiError,
  )
  assert.equal(requests, 1)
})

test("Discord client distinguishes an absent Welcome Screen from other failures", async () => {
  const absent = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      code: 10_069,
      message: "Unknown Guild Welcome Screen",
    }, 404),
    token: TOKEN,
  })
  assert.equal(await absent.getGuildWelcomeScreen("100"), null)

  const otherFailure = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      code: 10_004,
      message: "Unknown Guild",
    }, 404),
    token: TOKEN,
  })
  await assert.rejects(otherFailure.getGuildWelcomeScreen("100"), DiscordApiError)
})

test("Discord client rejects malformed Welcome Screen evidence and inputs", async () => {
  let requests = 0
  const malformed = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({
        description: "Welcome",
        welcome_channels: [{
          channel_id: "200",
          description: "Read the rules",
          emoji_id: "300",
          emoji_name: null,
        }],
      })
    },
    token: TOKEN,
  })
  await assert.rejects(
    malformed.getGuildWelcomeScreen("100"),
    WelcomeScreenEvidenceError,
  )

  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ description: null, welcome_channels: [] })
    },
    token: TOKEN,
  })
  await assert.rejects(
    client.modifyGuildWelcomeScreen("100", {
      description: " not trimmed",
      enabled: true,
      welcomeChannels: [],
    }, "Reviewed"),
    /description is invalid/,
  )
  await assert.rejects(
    client.modifyGuildWelcomeScreen("100", {
      description: null,
      enabled: true,
      welcomeChannels: [{
        channelId: "200",
        description: "Read\nthe rules",
        emojiId: null,
        emojiName: null,
      }],
    }, "Reviewed"),
    /channel description is invalid/,
  )
  await assert.rejects(
    client.modifyGuildWelcomeScreen("100", {
      description: null,
      enabled: true,
      welcomeChannels: [{
        channelId: "200",
        description: "Read the rules",
        emojiId: "300",
        emojiName: null,
      }],
    } as unknown as Parameters<DiscordClient["modifyGuildWelcomeScreen"]>[1], "Reviewed"),
    /channel input is invalid/,
  )
  assert.equal(requests, 1)
})

test("Discord client projects exact authenticated widget settings without public data", async () => {
  let requestUrl = ""
  let method = ""
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requestUrl = String(input)
      method = init?.method || "GET"
      return jsonResponse({
        channel_id: "200",
        enabled: true,
        future_field: "omitted",
      })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const result = await client.getGuildWidgetSettings("100")

  assert.equal(requestUrl, `${API_BASE_URL}/guilds/100/widget`)
  assert.equal(method, "GET")
  assert.deepEqual(result, {
    channelId: "200",
    enabled: true,
    unknownFieldCount: 1,
  })
  assert.equal(records[0]?.operation, "get_guild_widget_settings")
  assert.equal(JSON.stringify(result).includes("future_field"), false)
})

test("Discord client sends one complete non-retried widget-settings PATCH", async () => {
  let requests = 0
  let requestBody: unknown
  let auditReason = ""
  let method = ""
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      requests += 1
      method = init?.method || "GET"
      auditReason = new Headers(init?.headers).get("X-Audit-Log-Reason") || ""
      requestBody = JSON.parse(String(init?.body))
      return jsonResponse({ channel_id: "200", enabled: true })
    },
    maxRetries: 3,
    token: TOKEN,
  })

  const result = await client.modifyGuildWidgetSettings("100", {
    channelId: "200",
    enabled: true,
  }, "Reviewed widget / launch")

  assert.equal(requests, 1)
  assert.equal(method, "PATCH")
  assert.equal(auditReason, "Reviewed%20widget%20%2F%20launch")
  assert.deepEqual(requestBody, { channel_id: "200", enabled: true })
  assert.equal(result.channelId, "200")

  let sleeps = 0
  requests = 0
  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({
        code: 20_016,
        message: "rate limited",
        retry_after: 0,
      }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.modifyGuildWidgetSettings("100", {
      channelId: null,
      enabled: false,
    }, "Reviewed"),
    DiscordApiError,
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client rejects malformed widget-settings evidence and inputs", async () => {
  let requests = 0
  const malformed = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ channel_id: "invalid", enabled: true })
    },
    token: TOKEN,
  })
  await assert.rejects(
    malformed.getGuildWidgetSettings("100"),
    WidgetSettingsEvidenceError,
  )

  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ channel_id: null, enabled: false })
    },
    token: TOKEN,
  })
  await assert.rejects(
    client.modifyGuildWidgetSettings("100", {
      channelId: "bad",
      enabled: true,
    }, "Reviewed"),
    /widget channel ID/,
  )
  await assert.rejects(
    client.modifyGuildWidgetSettings("100", {
      channelId: null,
      enabled: true,
      future: true,
    } as never, "Reviewed"),
    /input is invalid/,
  )
  assert.equal(requests, 1)
})

test("Discord client sends one sparse non-retried guild-settings PATCH", async () => {
  let requests = 0
  let requestUrl = ""
  let requestBody: unknown
  let auditReason = ""
  let method = ""
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests += 1
      requestUrl = String(input)
      method = init?.method || "GET"
      auditReason = new Headers(init?.headers).get("X-Audit-Log-Reason") || ""
      requestBody = JSON.parse(String(init?.body))
      return jsonResponse({
        afk_channel_id: "300",
        afk_timeout: 300,
        default_message_notifications: 1,
        explicit_content_filter: 2,
        features: [],
        id: "100",
        name: "Private Guild",
        owner_id: "200",
        premium_progress_bar_enabled: true,
        system_channel_flags: 3,
        system_channel_id: null,
        verification_level: 4,
      })
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const result = await client.modifyGuildSettings("100", {
    defaultMessageNotifications: 1,
    explicitContentFilter: 2,
    premiumProgressBarEnabled: true,
    suppressedSystemNotifications: 3,
    systemChannelId: null,
    verificationLevel: 4,
  }, "Reviewed guild / defaults")

  assert.equal(requests, 1)
  assert.equal(requestUrl, `${API_BASE_URL}/guilds/100`)
  assert.equal(method, "PATCH")
  assert.equal(auditReason, "Reviewed%20guild%20%2F%20defaults")
  assert.deepEqual(requestBody, {
    default_message_notifications: 1,
    explicit_content_filter: 2,
    premium_progress_bar_enabled: true,
    system_channel_flags: 3,
    system_channel_id: null,
    verification_level: 4,
  })
  assert.equal(result.id, "100")
  assert.equal(records[0]?.operation, "modify_guild_settings")

  let sleeps = 0
  requests = 0
  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({
        code: 20_016,
        message: "rate limited",
        retry_after: 0,
      }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.modifyGuildSettings("100", { verificationLevel: 2 }, "Reviewed"),
    DiscordApiError,
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client rejects invalid guild-settings inputs before fetching", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })
  await assert.rejects(
    client.modifyGuildSettings("bad", { verificationLevel: 2 }, "Reviewed"),
    /guild ID/,
  )
  await assert.rejects(
    client.modifyGuildSettings("100", {}, "Reviewed"),
    /supported fields/,
  )
  await assert.rejects(
    client.modifyGuildSettings("100", { afkChannelId: "bad" }, "Reviewed"),
    /afkChannelId/,
  )
  await assert.rejects(
    client.modifyGuildSettings("100", { afkTimeoutSeconds: 120 as 60 }, "Reviewed"),
    /AFK timeout/,
  )
  await assert.rejects(
    client.modifyGuildSettings("100", { suppressedSystemNotifications: 64 }, "Reviewed"),
    /notification mask/,
  )
  await assert.rejects(
    client.modifyGuildSettings("100", {
      verificationLevel: 2,
      future: true,
    } as never, "Reviewed"),
    /supported fields/,
  )
  assert.equal(requests, 0)
})

test("Discord client sends one exact non-retried guild Community PATCH", async () => {
  let requests = 0
  let requestBody: unknown
  let requestUrl = ""
  let method = ""
  let auditReason = ""
  const records: RecordedObservation[] = []
  const response = {
    features: ["COMMUNITY", "NEWS"],
    id: "100",
    name: "Private Guild",
    owner_id: "200",
    public_updates_channel_id: "301",
    rules_channel_id: "300",
    safety_alerts_channel_id: "301",
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests += 1
      requestUrl = String(input)
      method = init?.method || "GET"
      auditReason = new Headers(init?.headers).get("X-Audit-Log-Reason") || ""
      requestBody = JSON.parse(String(init?.body))
      return jsonResponse(response)
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const result = await client.modifyGuildCommunity("100", {
    features: ["COMMUNITY", "NEWS"],
    publicUpdatesChannelId: "301",
    rulesChannelId: "300",
    safetyAlertsChannelId: "301",
  }, "Reviewed Community / routing")

  assert.equal(requests, 1)
  assert.equal(requestUrl, `${API_BASE_URL}/guilds/100`)
  assert.equal(method, "PATCH")
  assert.equal(auditReason, "Reviewed%20Community%20%2F%20routing")
  assert.deepEqual(requestBody, {
    features: ["COMMUNITY", "NEWS"],
    public_updates_channel_id: "301",
    rules_channel_id: "300",
    safety_alerts_channel_id: "301",
  })
  assert.deepEqual(result, response)
  assert.equal(records[0]?.operation, "modify_guild_community")

  let sleeps = 0
  requests = 0
  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({
        code: 20_016,
        message: "rate limited",
        retry_after: 0,
      }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.modifyGuildCommunity("100", {
      features: ["COMMUNITY"],
      publicUpdatesChannelId: "301",
      rulesChannelId: "300",
      safetyAlertsChannelId: null,
    }, "Reviewed"),
    DiscordApiError,
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client rejects unsafe guild Community inputs before fetching", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })
  const valid = {
    features: ["COMMUNITY"],
    publicUpdatesChannelId: "301",
    rulesChannelId: "300",
    safetyAlertsChannelId: null,
  } as const
  await assert.rejects(
    client.modifyGuildCommunity("bad", valid, "Reviewed"),
    /guild ID/,
  )
  await assert.rejects(
    client.modifyGuildCommunity("100", { ...valid, features: ["NEWS"] }, "Reviewed"),
    /input is invalid/,
  )
  await assert.rejects(
    client.modifyGuildCommunity("100", {
      ...valid,
      features: ["NEWS", "COMMUNITY"],
    }, "Reviewed"),
    /input is invalid/,
  )
  await assert.rejects(
    client.modifyGuildCommunity("100", {
      ...valid,
      publicUpdatesChannelId: "300",
    }, "Reviewed"),
    /must be distinct/,
  )
  await assert.rejects(
    client.modifyGuildCommunity("100", {
      ...valid,
      safetyAlertsChannelId: "bad",
    }, "Reviewed"),
    /safety-alerts channel ID/,
  )
  await assert.rejects(
    client.modifyGuildCommunity("100", { ...valid, future: true } as never, "Reviewed"),
    /input is invalid/,
  )
  assert.equal(requests, 0)
})

test("Discord client never retries a rate-limited role configuration", async () => {
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0.001 }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.modifyGuildRole("100", "300", { mentionable: true }, "reviewed"),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client rejects unsafe role contracts before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })
  const valid = {
    hoist: false,
    mentionable: false,
    name: "Support",
    permissions: "0",
    primaryColor: 0,
  }

  assert.throws(() => client.getGuildRole("invalid", "300"), /snowflake IDs/)
  assert.throws(() => client.getGuildRole("100", "invalid"), /snowflake IDs/)
  assert.throws(
    () => client.createGuildRole("invalid", valid, "reviewed"),
    /guild ID must be a snowflake/,
  )
  assert.throws(
    () => client.createGuildRole("100", { ...valid, name: " Support" }, "reviewed"),
    /surrounding whitespace/,
  )
  assert.throws(
    () => client.createGuildRole("100", { ...valid, permissions: "01" }, "reviewed"),
    /canonical decimal/,
  )
  assert.throws(
    () => client.createGuildRole("100", { ...valid, primaryColor: 0x1_00_00_00 }, "reviewed"),
    /between 0 and/,
  )
  assert.throws(
    () => client.createGuildRole("100", { ...valid, hoist: "yes" } as never, "reviewed"),
    /hoist setting must be a boolean/,
  )
  assert.equal(requests, 0)
})

test("Discord client rejects unsupported channel creation before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })

  assert.throws(
    () => client.createGuildChannel("invalid", { name: "valid", type: 0 }, "reviewed"),
    /guild ID must be a positive Discord snowflake/,
  )
  assert.throws(
    () => client.createGuildChannel("0", { name: "valid", type: 0 }, "reviewed"),
    /guild ID must be a positive Discord snowflake/,
  )
  assert.throws(
    () => client.createGuildChannel("100", {
      name: "valid",
      parentId: "0",
      type: 0,
    }, "reviewed"),
    /parent ID must be a positive Discord snowflake/,
  )
  assert.throws(
    () => client.createGuildChannel("100", { name: "valid", type: 14 }, "reviewed"),
    /type is not supported/,
  )
  assert.throws(
    () => client.createGuildChannel("100", {
      name: "Support",
      parentId: "200",
      type: 4,
    }, "reviewed"),
    /category creation does not accept a parent/,
  )
  assert.throws(
    () => client.createGuildChannel("100", {
      defaultAutoArchiveDuration: 30,
      name: "valid",
      type: 15,
    }, "reviewed"),
    /auto-archive duration is not supported/,
  )
  assert.throws(
    () => client.createGuildChannel("100", { name: " valid", type: 0 }, "reviewed"),
    /without surrounding whitespace or controls/,
  )
  assert.throws(
    () => client.createGuildChannel("100", { name: "private\nname", type: 0 }, "reviewed"),
    /without surrounding whitespace or controls/,
  )
  assert.throws(
    () => client.createGuildChannel("100", {
      name: "valid",
      topic: "private\u0000topic",
      type: 0,
    }, "reviewed"),
    /without unsupported controls/,
  )
  assert.throws(
    () => client.createGuildChannel("100", {
      name: "valid",
      topic: "f".repeat(1_025),
      type: 15,
    }, "reviewed"),
    /at most 1024 characters/,
  )
  assert.throws(
    () => client.createGuildChannel("100", {
      flags: 2 ** 32,
      name: "valid",
      type: 15,
    }, "reviewed"),
    /flags are not supported/,
  )
  assert.throws(
    () => client.createGuildChannel("100", {
      availableTags: [{
        emojiId: null,
        emojiName: null,
        id: "300",
        moderated: false,
        name: "invalid",
      }],
      name: "valid",
      type: 15,
    } as never, "reviewed"),
    /available tag is invalid/,
  )
  assert.equal(requests, 0)
})

test("Discord client sends safe message, edit, and own-reaction wire contracts", async () => {
  const requests: Array<{ body: unknown; method: string; url: string }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({ body, method: init?.method || "GET", url: String(input) })
      if (init?.method === "PUT") return new Response(null, { status: 204 })
      return jsonResponse({
        author: { bot: true, id: "400", username: "bot" },
        channel_id: "200",
        content: body.content,
        id: "300",
        nonce: body.nonce,
        timestamp: "2026-08-14T00:00:00.000Z",
        type: 0,
      })
    },
    token: TOKEN,
  })

  await client.createMessage("200", {
    allowedMentions: { parse: [], replied_user: false },
    content: "safe reply",
    nonce: "stable-nonce",
    reply: { guildId: "100", messageId: "299" },
  })
  await client.editMessage("200", "300", {
    allowedMentions: { replied_user: false, users: ["401"] },
    content: "hello <@401>",
  })
  await client.addOwnReaction("200", "300", "🔥")

  assert.deepEqual(requests, [
    {
      body: {
        allowed_mentions: { parse: [], replied_user: false },
        content: "safe reply",
        enforce_nonce: true,
        message_reference: {
          channel_id: "200",
          fail_if_not_exists: true,
          guild_id: "100",
          message_id: "299",
          type: 0,
        },
        nonce: "stable-nonce",
      },
      method: "POST",
      url: `${API_BASE_URL}/channels/200/messages`,
    },
    {
      body: {
        allowed_mentions: { replied_user: false, users: ["401"] },
        content: "hello <@401>",
      },
      method: "PATCH",
      url: `${API_BASE_URL}/channels/200/messages/300`,
    },
    {
      body: null,
      method: "PUT",
      url: `${API_BASE_URL}/channels/200/messages/300/reactions/%F0%9F%94%A5/@me`,
    },
  ])
})

test("Discord client sends exact non-retried static component-message contracts", async () => {
  const requests: Array<{ body: unknown; method: string; url: string }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({ body, method: init?.method || "GET", url: String(input) })
      return jsonResponse({
        author: { bot: true, id: "400", username: "bot" },
        channel_id: "200",
        components: body.components,
        content: "",
        flags: body.flags,
        id: "300",
        nonce: body.nonce,
        timestamp: "2026-08-22T00:00:00.000Z",
        type: 0,
      })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })
  const components = [
    { content: "# Release", type: 10 as const },
    { divider: true, spacing: 1 as const, type: 14 as const },
    {
      accent_color: 0x12_AB_34,
      components: [{ content: "Details", type: 10 as const }],
      spoiler: false,
      type: 17 as const,
    },
  ]

  await client.createComponentMessage("200", {
    allowedMentions: { parse: [], replied_user: false },
    components,
    nonce: "component-nonce",
    reply: { guildId: "100", messageId: "299" },
  })
  await client.editComponentMessage("200", "300", {
    allowedMentions: { replied_user: false, users: ["401"] },
    components,
    flags: 32_768,
  })

  assert.deepEqual(requests, [
    {
      body: {
        allowed_mentions: { parse: [], replied_user: false },
        components,
        enforce_nonce: true,
        flags: 32_768,
        message_reference: {
          channel_id: "200",
          fail_if_not_exists: true,
          guild_id: "100",
          message_id: "299",
          type: 0,
        },
        nonce: "component-nonce",
      },
      method: "POST",
      url: `${API_BASE_URL}/channels/200/messages`,
    },
    {
      body: {
        allowed_mentions: { replied_user: false, users: ["401"] },
        components,
        flags: 32_768,
      },
      method: "PATCH",
      url: `${API_BASE_URL}/channels/200/messages/300`,
    },
  ])
  assert.deepEqual(records, [{
    completions: [{ outcome: "ok" }],
    operation: "create_component_message",
    retries: 0,
    runs: 1,
  }, {
    completions: [{ outcome: "ok" }],
    operation: "edit_component_message",
    retries: 0,
    runs: 1,
  }])
})

test("Discord client sends exact non-retried static embed-message contracts", async () => {
  const requests: Array<{ body: unknown; method: string; url: string }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({ body, method: init?.method || "GET", url: String(input) })
      return jsonResponse({
        author: { bot: true, id: "400", username: "bot" },
        channel_id: "200",
        content: body.content ?? "",
        embeds: body.embeds,
        id: "300",
        nonce: body.nonce,
        timestamp: "2026-08-22T00:00:00.000Z",
        type: 0,
      })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })
  const embeds = [{
    author: { name: "Release bot" },
    color: 0x12_AB_34,
    fields: [{ inline: true, name: "Status", value: "Ready" }],
    footer: { text: "Deployment" },
    timestamp: "2026-08-22T00:00:00.000Z",
    title: "Release",
  }]

  await client.createEmbedMessage("200", {
    allowedMentions: { parse: [], replied_user: false },
    content: "hello <@401>",
    embeds,
    nonce: "embed-nonce",
    reply: { guildId: "100", messageId: "299" },
  })
  await client.editEmbedMessage("200", "300", {
    allowedMentions: { replied_user: false, users: ["401"] },
    content: "",
    embeds,
  })

  assert.deepEqual(requests, [
    {
      body: {
        allowed_mentions: { parse: [], replied_user: false },
        content: "hello <@401>",
        embeds,
        enforce_nonce: true,
        message_reference: {
          channel_id: "200",
          fail_if_not_exists: true,
          guild_id: "100",
          message_id: "299",
          type: 0,
        },
        nonce: "embed-nonce",
      },
      method: "POST",
      url: `${API_BASE_URL}/channels/200/messages`,
    },
    {
      body: {
        allowed_mentions: { replied_user: false, users: ["401"] },
        content: "",
        embeds,
      },
      method: "PATCH",
      url: `${API_BASE_URL}/channels/200/messages/300`,
    },
  ])
  assert.deepEqual(records, [{
    completions: [{ outcome: "ok" }],
    operation: "create_embed_message",
    retries: 0,
    runs: 1,
  }, {
    completions: [{ outcome: "ok" }],
    operation: "edit_embed_message",
    retries: 0,
    runs: 1,
  }])
})

test("Discord client keeps component content out of API and transport errors", async () => {
  const privateText = "private component text"
  const components = [{ content: privateText, type: 10 as const }]
  const apiFailure = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({ message: privateText }, 400),
    token: TOKEN,
  })
  await assert.rejects(
    apiFailure.createComponentMessage("200", {
      allowedMentions: { parse: [], replied_user: false },
      components,
      nonce: "component-nonce",
    }),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.message.includes("request failed")
      && !error.message.includes(privateText)
    ),
  )

  const transportFailure = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(privateText)
    },
    token: TOKEN,
  })
  await assert.rejects(
    transportFailure.editComponentMessage("200", "300", {
      allowedMentions: { parse: [], replied_user: false },
      components,
      flags: DISCORD_MESSAGE_FLAGS.isComponentsV2,
    }),
    (error: unknown) => (
      error instanceof Error
      && error.name === "DiscordTransportError"
      && error.cause === undefined
      && error.message.includes("request failed")
      && !error.message.includes(privateText)
    ),
  )
})

test("Discord client rejects unsafe component-message wire inputs before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })
  const allowedMentions = { parse: [] as const, replied_user: false }
  const text = [{ content: "Hello", type: 10 as const }]

  assert.throws(
    () => client.createComponentMessage("invalid", {
      allowedMentions,
      components: text,
      nonce: "nonce",
    }),
    /channel ID/,
  )
  assert.throws(
    () => client.createComponentMessage("200", {
      allowedMentions,
      components: [{
        content: "Hello",
        custom_id: "hidden-authority",
        type: 10,
      }] as never,
      nonce: "nonce",
    }),
    /unsupported fields: custom_id/,
  )
  assert.throws(
    () => client.createComponentMessage("200", {
      allowedMentions,
      components: text,
      nonce: "x".repeat(26),
    }),
    /nonce/,
  )
  assert.throws(
    () => client.editComponentMessage("200", "300", {
      allowedMentions,
      components: text,
      flags: 0,
    }),
    /preserve IS_COMPONENTS_V2/,
  )
  assert.throws(
    () => client.editComponentMessage("200", "invalid", {
      allowedMentions,
      components: text,
      flags: 32_768,
    }),
    /message ID/,
  )
  assert.equal(requests, 0)
})

test("Discord client never automatically retries component-message mutations", async () => {
  let createRequests = 0
  const createClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      createRequests += 1
      return jsonResponse({ message: "temporary" }, 500)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  const input = {
    allowedMentions: { parse: [] as const, replied_user: false },
    components: [{ content: "Hello", type: 10 as const }],
    nonce: "component-nonce",
  }

  await assert.rejects(
    createClient.createComponentMessage("200", input),
    (error: DiscordApiError) => error.status === 500,
  )
  assert.equal(createRequests, 1)

  let editRequests = 0
  const editClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      editRequests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0 }, 429)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  await assert.rejects(
    editClient.editComponentMessage("200", "300", {
      allowedMentions: input.allowedMentions,
      components: input.components,
      flags: 32_768,
    }),
    (error: DiscordApiError) => error.status === 429,
  )
  assert.equal(editRequests, 1)
})

test("Discord client sends bounded encoded reaction lifecycle contracts", async () => {
  const requests: Array<{ method: string; url: string }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method || "GET", url: String(input) })
      if (init?.method === "GET") {
        return jsonResponse([{ bot: false, id: "401", username: "person" }])
      }
      return new Response(null, { status: 204 })
    },
    token: TOKEN,
  })

  const users = await client.listReactionUsers("200", "300", "ship:500", {
    after: "400",
    limit: 25,
    type: 1,
  })
  await client.deleteOwnReaction("200", "300", "🔥")
  await client.deleteUserReaction("200", "300", "ship:500", "401")
  await client.deleteAllMessageReactionsForEmoji("200", "300", "ship:500")
  await client.deleteAllMessageReactions("200", "300")

  assert.deepEqual(users, [{ bot: false, id: "401", username: "person" }])
  assert.deepEqual(requests, [
    {
      method: "GET",
      url: `${API_BASE_URL}/channels/200/messages/300/reactions/ship%3A500?after=400&limit=25&type=1`,
    },
    {
      method: "DELETE",
      url: `${API_BASE_URL}/channels/200/messages/300/reactions/%F0%9F%94%A5/@me`,
    },
    {
      method: "DELETE",
      url: `${API_BASE_URL}/channels/200/messages/300/reactions/ship%3A500/401`,
    },
    {
      method: "DELETE",
      url: `${API_BASE_URL}/channels/200/messages/300/reactions/ship%3A500`,
    },
    {
      method: "DELETE",
      url: `${API_BASE_URL}/channels/200/messages/300/reactions`,
    },
  ])
})

test("Discord client validates reaction inputs and exact success statuses", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      requests += 1
      return init?.method === "GET"
        ? new Response(null, { status: 204 })
        : jsonResponse({ unexpected: true })
    },
    token: TOKEN,
  })

  await assert.rejects(client.listReactionUsers("invalid", "300", "🔥"), /channel ID/)
  await assert.rejects(client.listReactionUsers("200", "invalid", "🔥"), /message ID/)
  await assert.rejects(
    client.listReactionUsers("200", "300", "🔥", { limit: 101 }),
    /between 1 and 100/,
  )
  await assert.rejects(
    client.listReactionUsers("200", "300", "🔥", { type: 2 as 0 }),
    /normal or burst/,
  )
  await assert.rejects(client.deleteUserReaction("200", "300", "🔥", "nope"), /user ID/)
  assert.equal(requests, 0)

  await assert.rejects(
    client.addOwnReaction("200", "300", "private:500"),
    (error: Error) => {
      assert.match(error.message, /unexpected success status/)
      assert.doesNotMatch(error.message, /private|500/)
      return true
    },
  )
  await assert.rejects(
    client.listReactionUsers("200", "300", "private:500"),
    /unexpected success status/,
  )
})

test("Discord client does not automatically retry reviewed reaction removals", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "wait", retry_after: 0 }, 429)
    },
    maxRetries: 3,
    token: TOKEN,
  })

  await assert.rejects(
    client.deleteAllMessageReactions("200", "300"),
    (error: DiscordApiError) => error.status === 429,
  )
  assert.equal(requests, 1)
})

test("Discord client sends one nonce-enforced native poll without automatic retries", async () => {
  const requests: Array<{ body: unknown; method: string; url: string }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({ body, method: init?.method || "GET", url: String(input) })
      return jsonResponse({
        author: { bot: true, id: "400", username: "bot" },
        channel_id: "200",
        content: "",
        guild_id: "100",
        id: "300",
        nonce: "stable-poll-nonce",
        timestamp: "2026-08-21T00:00:00.000Z",
        type: 0,
      })
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    token: TOKEN,
  })

  await client.createPoll("200", {
    allowMultiselect: true,
    answers: [
      { emoji: "👍", text: "Ship it" },
      { text: "Revise it" },
    ],
    durationHours: 48,
    nonce: "stable-poll-nonce",
    question: "What should we do?",
  })

  assert.deepEqual(requests, [{
    body: {
      enforce_nonce: true,
      nonce: "stable-poll-nonce",
      poll: {
        allow_multiselect: true,
        answers: [
          { poll_media: { emoji: { name: "👍" }, text: "Ship it" } },
          { poll_media: { text: "Revise it" } },
        ],
        duration: 48,
        layout_type: 1,
        question: { text: "What should we do?" },
      },
    },
    method: "POST",
    url: `${API_BASE_URL}/channels/200/messages`,
  }])
  assert.deepEqual(records.map(({ operation, retries }) => ({ operation, retries })), [{
    operation: "create_poll",
    retries: 0,
  }])
})

test("Discord client uses bounded poll voter and non-retried end routes", async () => {
  const requests: Array<{ method: string; url: string }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method || "GET", url: String(input) })
      if (init?.method === "GET") {
        return jsonResponse({ users: [{ id: "500", username: "private-name" }] })
      }
      return jsonResponse({
        author: { bot: true, id: "400", username: "bot" },
        channel_id: "200",
        content: "",
        guild_id: "100",
        id: "300",
        timestamp: "2026-08-21T00:00:00.000Z",
        type: 0,
      })
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const voters = await client.listPollAnswerVoters("200", "300", 7, {
    after: "499",
    limit: 25,
  })
  await client.endPoll("200", "300")

  assert.equal(voters.users[0]?.username, "private-name")
  assert.deepEqual(requests, [
    {
      method: "GET",
      url: `${API_BASE_URL}/channels/200/polls/300/answers/7?after=499&limit=25`,
    },
    {
      method: "POST",
      url: `${API_BASE_URL}/channels/200/polls/300/expire`,
    },
  ])
  assert.deepEqual(records.map(({ operation, retries }) => ({ operation, retries })), [
    { operation: "list_poll_answer_voters", retries: 0 },
    { operation: "end_poll", retries: 0 },
  ])
})

test("Discord client rejects unsafe poll wire inputs before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })
  const valid = {
    allowMultiselect: false,
    answers: [{ text: "Yes" }, { text: "No" }],
    durationHours: 24,
    nonce: "poll-nonce",
    question: "Proceed?",
  }

  assert.throws(() => client.createPoll("invalid", valid), /channel ID/)
  assert.throws(
    () => client.createPoll("200", { ...valid, answers: [{ text: "Only one" }] }),
    /2-10 entries/,
  )
  assert.throws(
    () => client.createPoll("200", {
      ...valid,
      answers: [{ text: "Same" }, { text: "Ｓａｍｅ" }],
    }),
    /logically unique/,
  )
  assert.throws(
    () => client.createPoll("200", {
      ...valid,
      answers: [{ emoji: "not-emoji", text: "Yes" }, { text: "No" }],
    }),
    /one Unicode emoji/,
  )
  assert.throws(
    () => client.createPoll("200", { ...valid, durationHours: 769 }),
    /between 1 and 768 hours/,
  )
  assert.throws(() => client.listPollAnswerVoters("200", "300", 0), /answer ID/)
  assert.throws(
    () => client.listPollAnswerVoters("200", "300", 1, { limit: 101 }),
    /between 1 and 100/,
  )
  assert.throws(() => client.endPoll("200", "invalid"), /message ID/)
  assert.equal(requests, 0)
})

test("Discord client projects exact Stage instances without forwarding unknown fields", async () => {
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      assert.equal(String(input), `${API_BASE_URL}/stage-instances/200`)
      assert.equal(init?.method, "GET")
      return jsonResponse({
        channel_id: "200",
        discoverable_disabled: false,
        future_private_field: "discarded",
        guild_id: "100",
        guild_scheduled_event_id: "400",
        id: "300",
        privacy_level: 1,
        topic: "Town hall",
      })
    },
    token: TOKEN,
  })

  assert.deepEqual(await client.getStageInstance("200"), {
    channelId: "200",
    discoverableDisabled: false,
    guildId: "100",
    id: "300",
    privacyLevel: 1,
    scheduledEventId: "400",
    topic: "Town hall",
    unknownFieldCount: 1,
  })
})

test("Discord client requires explicit nullable canonical Stage association evidence", async (t) => {
  const stagePayload = {
    channel_id: "200",
    discoverable_disabled: false,
    guild_id: "100",
    id: "300",
    privacy_level: 2,
    topic: "Town hall",
  }
  for (const [label, association, accepted] of [
    ["missing", undefined, false],
    ["explicit null", null, true],
    ["canonical ID", "400", true],
    ["noncanonical ID", "0400", false],
    ["zero", "0", false],
    ["numeric ID", 400, false],
    ["overflow ID", "18446744073709551616", false],
  ] as const) {
    await t.test(label, async () => {
      const client = new DiscordClient({
        apiBaseUrl: API_BASE_URL,
        fetchImplementation: async () => jsonResponse({
          ...stagePayload,
          ...(association === undefined ? {} : { guild_scheduled_event_id: association }),
        }),
        token: TOKEN,
      })
      if (accepted) {
        assert.equal((await client.getStageInstance("200")).scheduledEventId, association)
      } else {
        await assert.rejects(client.getStageInstance("200"), StageInstanceEvidenceError)
      }
    })
  }
})

test("Discord client rejects inherited accessor and undefined Stage association evidence without reading getters", async (t) => {
  const stagePayload = {
    channel_id: "200",
    discoverable_disabled: false,
    guild_id: "100",
    id: "300",
    privacy_level: 2,
    topic: "Town hall",
  }
  let getterReads = 0
  const accessorPayload = Object.defineProperty({ ...stagePayload }, "guild_scheduled_event_id", {
    enumerable: true,
    get() {
      getterReads += 1
      return null
    },
  })
  const parse = JSON.parse
  for (const [label, payload] of [
    ["own undefined", { ...stagePayload, guild_scheduled_event_id: undefined }],
    ["inherited null", Object.assign(Object.create({ guild_scheduled_event_id: null }), stagePayload)],
    ["inherited ID", Object.assign(Object.create({ guild_scheduled_event_id: "400" }), stagePayload)],
    ["own accessor", accessorPayload],
  ] as const) {
    await t.test(label, async (caseContext) => {
      caseContext.mock.method(JSON, "parse", (text: string) => text === "stage-association-decoder-fixture"
        ? payload
        : parse(text))
      const client = new DiscordClient({
        apiBaseUrl: API_BASE_URL,
        fetchImplementation: async () => new Response("stage-association-decoder-fixture", { status: 200 }),
        token: TOKEN,
      })
      await assert.rejects(client.getStageInstance("200"), StageInstanceEvidenceError)
    })
  }
  assert.equal(getterReads, 0)
})

test("Discord client sends exact non-retried Stage lifecycle requests with audit reasons", async () => {
  const requests: Array<{
    auditReason: string | null
    body: unknown
    method: string
    url: string
  }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        auditReason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method || "GET",
        url: String(input),
      })
      if (init?.method === "DELETE") return new Response(null, { status: 204 })
      const body = typeof init?.body === "string"
        ? JSON.parse(init.body) as Record<string, unknown>
        : {}
      return jsonResponse({
        channel_id: body.channel_id ?? "200",
        discoverable_disabled: true,
        guild_id: "100",
        guild_scheduled_event_id: null,
        id: "300",
        privacy_level: 2,
        topic: body.topic,
      })
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    token: TOKEN,
  })

  await client.createStageInstance({
    channelId: "200",
    sendStartNotification: true,
    topic: "Town hall",
  }, "Reviewed Stage start")
  await client.modifyStageInstance(
    "200",
    { topic: "Questions" },
    "Reviewed Stage update",
  )
  await client.deleteStageInstance("200", "Reviewed Stage end")

  assert.deepEqual(requests, [
    {
      auditReason: "Reviewed%20Stage%20start",
      body: {
        channel_id: "200",
        privacy_level: 2,
        send_start_notification: true,
        topic: "Town hall",
      },
      method: "POST",
      url: `${API_BASE_URL}/stage-instances`,
    },
    {
      auditReason: "Reviewed%20Stage%20update",
      body: { topic: "Questions" },
      method: "PATCH",
      url: `${API_BASE_URL}/stage-instances/200`,
    },
    {
      auditReason: "Reviewed%20Stage%20end",
      body: null,
      method: "DELETE",
      url: `${API_BASE_URL}/stage-instances/200`,
    },
  ])
  assert.deepEqual(records.map(({ operation, retries }) => ({ operation, retries })), [
    { operation: "create_stage_instance", retries: 0 },
    { operation: "modify_stage_instance", retries: 0 },
    { operation: "delete_stage_instance", retries: 0 },
  ])
})

test("Discord client rejects unsafe Stage data and redacts topic-bearing failures", async () => {
  let requests = 0
  const privateTopic = "private Stage instructions"
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: `Rejected ${privateTopic}` }, 429, {
        "Retry-After": "0",
      })
    },
    maxRetries: 3,
    token: TOKEN,
  })

  await assert.rejects(
    client.createStageInstance({
      channelId: "200",
      sendStartNotification: false,
      topic: privateTopic,
    }, "Reviewed Stage start"),
    (error: unknown) => {
      assert.ok(error instanceof DiscordApiError)
      assert.equal(error.status, 429)
      assert.doesNotMatch(error.message, new RegExp(privateTopic))
      assert.equal(error.message.includes("Rejected"), false)
      return true
    },
  )
  assert.equal(requests, 1)

  const invalidClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })
  await assert.rejects(
    invalidClient.createStageInstance({
      channelId: "200",
      sendStartNotification: false,
      topic: " ",
    }, "Reviewed Stage start"),
    /topic/,
  )
  await assert.rejects(
    invalidClient.getStageInstance("200"),
    StageInstanceEvidenceError,
  )
  assert.equal(requests, 2)
})

test("Discord channel file messages send closed native multipart slots and exact optional content", async () => {
  for (const count of [1, 2, 10]) {
    for (const content of [undefined, "", " \t\r\n ", "https://example.test/review <@123>"]) {
      let calls = 0
      const records: RecordedObservation[] = []
      const files = Array.from({ length: count }, (_, index) => ({ bytes: Uint8Array.of(index, 255, 42), filename: index === 0 ? "SPOILER_café.txt" : `report-${index}.bin`, ...(index === 0 ? { description: "  exact description\n " } : {}) }))
      const client = new DiscordClient({ token: TOKEN, observer: recordingObserver(records), fetchImplementation: async (url, init) => {
        calls += 1
        assert.equal(String(url), "https://discord.com/api/v10/channels/200/messages")
        assert.equal(init?.method, "POST")
        assert.equal(init?.redirect, "error")
        assert.equal(new Headers(init?.headers).get("Content-Type"), null)
        assert.equal(new Headers(init?.headers).get("X-Audit-Log-Reason"), null)
        assert.ok(init?.body instanceof FormData)
        const form = await new Request(String(url), init).formData()
        assert.deepEqual([...form.keys()], ["payload_json", ...files.map((_, index) => `files[${index}]`)])
        const payload = JSON.parse(String(form.get("payload_json")))
        assert.deepEqual(payload, { allowed_mentions: { parse: [], roles: [], users: [], replied_user: false }, attachments: files.map((file, index) => ({ id: String(index), filename: file.filename, ...(file.description === undefined ? {} : { description: file.description }) })), ...(content ? { content } : {}), enforce_nonce: true, flags: 0, nonce: "service_owned", tts: false })
        for (const [index, file] of files.entries()) {
          const part = form.get(`files[${index}]`)
          assert.ok(part instanceof File)
          assert.equal(part.name, file.filename)
          assert.deepEqual(new Uint8Array(await part.arrayBuffer()), file.bytes)
        }
        return jsonResponse({ id: "300" })
      } })
      await client.createChannelFileMessage("200", { files, nonce: "service_owned", ...(content === undefined ? {} : { content }) })
      assert.equal(calls, 1)
      assert.equal(records[0]?.operation, "create_channel_file_message")
      assert.doesNotMatch(JSON.stringify(records), /café|description|example\.test|200|300/)
    }
  }
})

test("Discord channel file messages snapshot metadata and bytes before asynchronous dispatch", async () => {
  let readBody: (() => Promise<void>) | undefined
  const bytes = Uint8Array.of(1, 2, 3)
  const input = { files: [{ bytes, filename: "reviewed.bin", description: "reviewed description" }], content: " exact text ", nonce: "owned" }
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (_url, init) => {
    assert.ok(init?.body instanceof FormData)
    const form = init.body
    await new Promise<void>((resolve) => { readBody = async () => {
      const payload = JSON.parse(String(form.get("payload_json")))
      assert.equal(payload.content, " exact text ")
      assert.deepEqual(payload.attachments, [{ id: "0", filename: "reviewed.bin", description: "reviewed description" }])
      const file = form.get("files[0]"); assert.ok(file instanceof File)
      assert.deepEqual(new Uint8Array(await file.arrayBuffer()), Uint8Array.of(1, 2, 3))
      resolve()
    } })
    return jsonResponse({ id: "300" })
  } })
  const pending = client.createChannelFileMessage("200", input)
  bytes.fill(9); input.content = "changed"; input.files[0]!.filename = "changed"; input.files[0]!.description = "changed"; input.nonce = "changed"
  assert.ok(readBody); await readBody(); await pending
})

test("Discord channel file messages reject malformed closed graphs before any getter or HTTP call", () => {
  let calls = 0; let reads = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse({}) } })
  const file = { bytes: Uint8Array.of(1), filename: "safe.bin" }
  const valid = { files: [file], nonce: "owned" }
  const getterFile = Object.defineProperty({ bytes: file.bytes }, "filename", { enumerable: true, get() { reads += 1; return "safe.bin" } })
  const getterArray = new Array(1); Object.defineProperty(getterArray, "0", { enumerable: true, get() { reads += 1; return file } })
  const getterInput = Object.defineProperty({ nonce: "owned" }, "files", { enumerable: true, get() { reads += 1; return [file] } })
  const evilBytes = Uint8Array.of(1); Object.defineProperty(evilBytes, "byteLength", { get() { reads += 1; return 1 } })
  const serializingBytes = Uint8Array.of(1); Object.defineProperty(serializingBytes, "toJSON", { value() { reads += 1; return [1] } })
  const inheritedFile = Object.assign(Object.create({ description: "hidden" }), file)
  const cyclic: unknown[] = []; cyclic.push(cyclic)
  const invalid: unknown[] = [getterInput, Object.create(valid), { ...valid, files: getterArray },
    { ...valid, files: [getterFile] }, { ...valid, files: [inheritedFile] }, { ...valid, files: cyclic },
    { ...valid, files: [{ ...file, bytes: evilBytes }] }, { ...valid, files: [{ ...file, bytes: serializingBytes }] },
    { ...valid, files: [{ ...file, bytes: new Uint8Array(new SharedArrayBuffer(1)) }] },
    { ...valid, files: [{ ...file, title: "unsupported" }] }, { ...valid, files: [{ ...file, contentType: "text/plain" }] }, { ...valid, files: [{ ...file, spoiler: true }] },
    { ...valid, files: Object.assign([file], { extra: true }) }, { ...valid, files: [file, { ...file, filename: "SAFE.BIN" }] },
    { ...valid, files: [] }, { ...valid, files: new Array(1) }, { ...valid, files: Array.from({ length: 11 }, (_, i) => ({ ...file, filename: String(i) })) },
    { ...valid, reply: { messageId: "300" } }, { ...valid, allowedMentions: {} }, { ...valid, flags: 0 }, { ...valid, nonce: "" },
    { ...valid, content: undefined }, { ...valid, content: "@everyone" }, { ...valid, content: "@here" }, { ...valid, content: "<@&123>" }, { ...valid, content: "\u000B" }, { ...valid, content: "\ud800" },
  ]
  for (const value of invalid) assert.throws(() => client.createChannelFileMessage("200", value as never), RangeError)
  assert.throws(() => client.createChannelFileMessage("0200", valid), RangeError)
  assert.throws(() => client.getChannelFileMessage("200", "0300"), RangeError)
  assert.equal(reads, 0); assert.equal(calls, 0)
})

test("Discord channel file snapshots reject proxies before executing any traps", () => {
  let traps = 0; let calls = 0
  const handler: ProxyHandler<object> = {
    get(target, key, receiver) { traps += 1; return Reflect.get(target, key, receiver) },
    getPrototypeOf(target) { traps += 1; return Reflect.getPrototypeOf(target) },
    ownKeys(target) { traps += 1; return Reflect.ownKeys(target) },
    getOwnPropertyDescriptor(target, key) { traps += 1; return Reflect.getOwnPropertyDescriptor(target, key) },
  }
  const file = { bytes: Uint8Array.of(1), filename: "safe.bin" }
  const input = { files: [file], nonce: "owned" }
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse({}) } })
  for (const value of [new Proxy(input, handler), { ...input, files: new Proxy(input.files, handler) }, { ...input, files: [new Proxy(file, handler)] }, { ...input, files: [{ ...file, bytes: new Proxy(file.bytes, handler) }] }]) {
    assert.throws(() => client.createChannelFileMessage("200", value as never), RangeError)
  }
  assert.equal(traps, 0)
  assert.equal(calls, 0)
})

test("Discord channel file messages enforce metadata and aggregate byte boundaries", async () => {
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse({}) } })
  await client.createChannelFileMessage("200", { nonce: "owned", files: [{ bytes: new Uint8Array(DISCORD_LIMITS.attachmentBytes - 1), filename: "a".repeat(DISCORD_LIMITS.attachmentFilenameCharacters), description: "d".repeat(1024) }, { bytes: Uint8Array.of(1), filename: "b" }], content: " ".repeat(2000) })
  const file = { bytes: Uint8Array.of(1), filename: "safe.bin" }
  for (const bad of [{ ...file, bytes: new Uint8Array() }, { ...file, bytes: new Uint8Array(DISCORD_LIMITS.attachmentBytes + 1) }, { ...file, filename: "x".repeat(DISCORD_LIMITS.attachmentFilenameCharacters + 1) }, { ...file, filename: "../private" }, { ...file, filename: "e\u0301.txt" }, { ...file, description: " " }, { ...file, description: undefined }, { ...file, description: "d".repeat(1025) }]) {
    assert.throws(() => client.createChannelFileMessage("200", { files: [bad], nonce: "owned" } as never), RangeError)
  }
  assert.throws(() => client.createChannelFileMessage("200", { files: [{ bytes: new Uint8Array(DISCORD_LIMITS.attachmentBytes), filename: "a" }, file], nonce: "owned" }), RangeError)
  assert.throws(() => client.createChannelFileMessage("200", { files: [file], nonce: "owned", content: " ".repeat(2001) }), RangeError)
  assert.equal(calls, 1)
})

test("Discord channel file message create and exact GET use fixed private response bounds", async () => {
  const methods: string[] = []; const records: RecordedObservation[] = []
  let body = JSON.stringify({ id: "300" })
  const client = new DiscordClient({ token: TOKEN, maxRetries: 0, observer: recordingObserver(records), fetchImplementation: async (url, init) => { methods.push(init?.method ?? "GET"); assert.ok(String(url).startsWith("https://discord.com/api/v10/channels/200/messages")); return new Response(body) } })
  await client.getChannelFileMessage("200", "300")
  for (const invoke of [() => client.createChannelFileMessage("200", { files: [{ bytes: Uint8Array.of(1), filename: "private.bin" }], nonce: "owned" }), () => client.getChannelFileMessage("200", "300", { maxResponseBytes: Number.MAX_SAFE_INTEGER } as never)]) {
    body = '"' + "a".repeat(CHANNEL_FILE_MESSAGE_RESPONSE_LIMITS.messageBytes - 2) + '"'; await invoke()
    body += " "; await assert.rejects(invoke, /exceeded its local response bound/)
  }
  assert.equal(records[0]?.operation, "get_channel_file_message")
  assert.equal(methods[0], "GET")
  assert.doesNotMatch(JSON.stringify(records), /private\.bin|200|300/)
})

test("Discord channel file exact GET keeps provider and network errors private", async () => {
  for (const network of [false, true]) {
    const records: RecordedObservation[] = []
    const client = new DiscordClient({ token: TOKEN, maxRetries: 0, observer: recordingObserver(records), fetchImplementation: async () => {
      if (network) throw new Error("private read marker")
      return jsonResponse({ message: "private read marker" }, 403)
    } })
    await assert.rejects(() => client.getChannelFileMessage("200", "300"), (error: unknown) => error instanceof Error && !error.message.includes("private") && !("cause" in error) && !error.message.includes("200") && !error.message.includes("300"))
    assert.doesNotMatch(JSON.stringify(records), /private|200|300/)
  }
})

test("Discord channel file errors retain only nonnegative safe-integer provider codes", async () => {
  const invalidCodes: unknown[] = ["private-body-code-marker", { nested: "private-body-code-marker", valueOf: "private-valueOf", toString: "private-toString" }, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, null]
  for (const code of [...invalidCodes, 0, 10008, Number.MAX_SAFE_INTEGER]) {
    const client = new DiscordClient({ token: TOKEN, maxRetries: 0, fetchImplementation: async () => jsonResponse({ code, message: "private-body-message-marker" }, 403) })
    for (const invoke of [() => client.createChannelFileMessage("200", { files: [{ bytes: Uint8Array.of(1), filename: "safe.bin" }], nonce: "owned" }), () => client.getChannelFileMessage("200", "300")]) {
      await assert.rejects(invoke, (error: unknown) => {
        assert.ok(error instanceof DiscordApiError)
        const expected = typeof code === "number" && Number.isSafeInteger(code) && code >= 0 ? code : undefined
        assert.equal(error.code, expected)
        assert.doesNotMatch(JSON.stringify(error), /private-body|private-valueOf|private-toString/)
        assert.doesNotMatch(error.message, /private-body/)
        assert.equal("cause" in error, false)
        return true
      })
    }
  }
})

test("Discord channel file mutations never retry refusals or uncertain failures and suppress private causes", async () => {
  for (const status of [400, 408, 429, 503, "network", "body"] as const) {
    let calls = 0
    const client = new DiscordClient({ token: TOKEN, maxRetries: 3, fetchImplementation: async () => {
      calls += 1
      if (status === "network") throw new Error("private filename and bytes")
      const response = jsonResponse({ message: "private filename and bytes", retry_after: 0.001 }, status === "body" ? 200 : status)
      if (status === "body") Object.defineProperty(response, "text", { value: async () => { throw new Error("private body") } })
      return response
    } })
    await assert.rejects(() => client.createChannelFileMessage("200", { files: [{ bytes: Uint8Array.of(1), filename: "private.bin" }], nonce: "owned" }), (error: unknown) => error instanceof Error && !error.message.includes("private") && !("cause" in error))
    assert.equal(calls, 1)
  }
  const controller = new AbortController(); let calls = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (_url, init) => { calls += 1; controller.abort(new Error("private abort")); assert.equal(init?.signal?.aborted, true); throw init?.signal?.reason } })
  await assert.rejects(() => client.createChannelFileMessage("200", { files: [{ bytes: Uint8Array.of(1), filename: "a" }], nonce: "owned" }, { signal: controller.signal }), (error: unknown) => error instanceof Error && !error.message.includes("private") && !("cause" in error))
  assert.equal(calls, 1)
})

test("Discord client sends one bounded attachment through native multipart form data", async () => {
  let contentType: string | null = "unexpected"
  let file: File | undefined
  let payload: unknown
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests += 1
      assert.equal(String(input), `${API_BASE_URL}/channels/200/messages`)
      assert.equal(init?.method, "POST")
      contentType = new Headers(init?.headers).get("Content-Type")
      assert.ok(init?.body instanceof FormData)
      const payloadJson = init.body.get("payload_json")
      assert.equal(typeof payloadJson, "string")
      payload = JSON.parse(payloadJson as string)
      const part = init.body.get("files[0]")
      assert.ok(part instanceof File)
      file = part
      return jsonResponse({
        attachments: [{
          description: "Accessible report",
          filename: "report.txt",
          id: "400",
          size: 14,
          url: "https://cdn.discord.test/private",
        }],
        author: { bot: true, id: "500", username: "bot" },
        channel_id: "200",
        content: "Review <@600>",
        guild_id: "100",
        id: "300",
        nonce: "stable-nonce",
        timestamp: "2026-08-20T00:00:00.000Z",
        type: 0,
      })
    },
    token: TOKEN,
  })

  await client.createAttachmentMessage("200", {
    allowedMentions: { replied_user: true, users: ["600"] },
    bytes: new TextEncoder().encode("reviewed bytes"),
    content: "Review <@600>",
    description: "Accessible report",
    filename: "report.txt",
    nonce: "stable-nonce",
    reply: { guildId: "100", messageId: "299" },
  })

  assert.equal(requests, 1)
  assert.equal(contentType, null)
  assert.deepEqual(payload, {
    allowed_mentions: { replied_user: true, users: ["600"] },
    attachments: [{
      description: "Accessible report",
      filename: "report.txt",
      id: "0",
    }],
    content: "Review <@600>",
    enforce_nonce: true,
    message_reference: {
      channel_id: "200",
      fail_if_not_exists: true,
      guild_id: "100",
      message_id: "299",
      type: 0,
    },
    nonce: "stable-nonce",
  })
  assert.equal(file?.name, "report.txt")
  assert.equal(file?.size, 14)
  assert.equal(await file?.text(), "reviewed bytes")
})

test("Discord client never retries attachment upload and rejects unsafe files", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "slow down", retry_after: 0 }, 429)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  const safe = {
    allowedMentions: { parse: [] as const, replied_user: false },
    bytes: new Uint8Array([1]),
    filename: "safe.txt",
    nonce: "stable-nonce",
  }

  await assert.rejects(
    client.createAttachmentMessage("200", safe),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  assert.equal(requests, 1)
  assert.throws(
    () => client.createAttachmentMessage("200", { ...safe, bytes: new Uint8Array() }),
    /attachment bytes/,
  )
  assert.throws(
    () => client.createAttachmentMessage("200", { ...safe, filename: "../secret" }),
    /filename is invalid/,
  )
  assert.throws(
    () => client.createAttachmentMessage("200", {
      ...safe,
      description: "x".repeat(1_025),
    }),
    /description/,
  )
  assert.equal(requests, 1)
})

test("Discord client rejects unsafe message wire inputs before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })

  assert.throws(
    () => client.createMessage("200", {
      allowedMentions: { parse: [], replied_user: false },
      content: " ",
      nonce: "nonce",
    }),
    /must not be blank/,
  )
  assert.throws(
    () => client.createMessage("200", {
      allowedMentions: { parse: [], replied_user: false },
      content: "hello",
      nonce: "x".repeat(26),
    }),
    /nonce/,
  )
  assert.throws(
    () => client.editMessage("200", "300", {
      allowedMentions: { replied_user: false, users: ["401", "401"] },
      content: "hello",
    }),
    /must not contain duplicates/,
  )
  assert.equal(requests, 0)
})

test("Discord client projects channel webhook inventory before returning it", async () => {
  const privateToken = "incoming-webhook-secret"
  const privateUrl = "https://discord.test/api/webhooks/300/incoming-webhook-secret"
  const privateProfile = "private-creator-profile"
  const records: RecordedObservation[] = []
  let request: {
    authorization: string | null
    method: string | undefined
    url: string
  } | null = null
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      request = {
        authorization: new Headers(init?.headers).get("Authorization"),
        method: init?.method,
        url: String(input),
      }
      return jsonResponse([{
        application_id: "500",
        avatar: "private-avatar",
        channel_id: "200",
        guild_id: "100",
        id: "300",
        name: "reviewed-hook",
        source_channel: { id: "201", name: "private-source-channel" },
        source_guild: { id: "101", name: "private-source-guild" },
        token: privateToken,
        type: 1,
        unknown: "private-unknown-field",
        url: privateUrl,
        user: {
          avatar: "private-user-avatar",
          discriminator: "0001",
          global_name: privateProfile,
          id: "400",
          username: privateProfile,
        },
      }, {
        application_id: null,
        channel_id: "200",
        guild_id: null,
        id: "301",
        name: null,
        type: 3,
        user: null,
      }, {
        application_id: null,
        channel_id: "200",
        guild_id: "100",
        id: "302",
        name: "private-follower-name",
        source_channel: { id: "202", name: "private-followed-channel" },
        source_guild: {
          icon: "private-source-icon",
          id: "102",
          name: "private-followed-guild",
        },
        type: 2,
      }])
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const inventory = await client.listChannelWebhooks("200")

  assert.deepEqual(inventory, [{
    applicationId: "500",
    channelId: "200",
    creatorUserId: "400",
    guildId: "100",
    id: "300",
    name: "reviewed-hook",
    sourceChannelId: null,
    sourceGuildId: null,
    type: 1,
  }, {
    applicationId: null,
    channelId: "200",
    creatorUserId: null,
    guildId: null,
    id: "301",
    name: null,
    sourceChannelId: null,
    sourceGuildId: null,
    type: 3,
  }, {
    applicationId: null,
    channelId: "200",
    creatorUserId: null,
    guildId: "100",
    id: "302",
    name: "private-follower-name",
    sourceChannelId: "202",
    sourceGuildId: "102",
    type: 2,
  }])
  assert.deepEqual(request, {
    authorization: `Bot ${TOKEN}`,
    method: "GET",
    url: `${API_BASE_URL}/channels/200/webhooks`,
  })
  const serialized = JSON.stringify(inventory)
  for (const secret of [
    privateToken,
    privateUrl,
    privateProfile,
    "private-avatar",
    "private-source-channel",
    "private-source-guild",
    "private-followed-channel",
    "private-followed-guild",
    "private-source-icon",
    "private-unknown-field",
  ]) {
    assert.equal(serialized.includes(secret), false)
  }
  assert.deepEqual(records, [{
    completions: [{ outcome: "ok" }],
    operation: "list_channel_webhooks",
    retries: 0,
    runs: 1,
  }])
})

test("Discord client rejects invalid webhook inventory without exposing response data", async () => {
  const privateFailure = "private-webhook-response-detail"
  let requests = 0
  const malformedClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse([{
        channel_id: "200",
        id: "300",
        name: null,
        type: 1,
        user: { id: 400 },
      }])
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => malformedClient.listChannelWebhooks("200"),
    /invalid webhook object/,
  )

  const failedClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: privateFailure }, 403)
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => failedClient.listChannelWebhooks("200"),
    (error: unknown) => {
      assert.ok(error instanceof DiscordApiError)
      assert.doesNotMatch(error.message, new RegExp(privateFailure))
      return true
    },
  )

  const oversizedClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse(Array.from({ length: 16 }, (_, index) => ({
        application_id: null,
        channel_id: "200",
        guild_id: "100",
        id: String(300 + index),
        name: "reviewed-hook",
        type: 1,
      })))
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => oversizedClient.listChannelWebhooks("200"),
    /invalid channel webhook inventory/,
  )

  await assert.rejects(
    () => malformedClient.listChannelWebhooks("invalid"),
    /webhook channel ID/,
  )
  await assert.rejects(
    () => malformedClient.listChannelWebhooks("0"),
    /positive Discord snowflake/,
  )
  assert.equal(requests, 3)
})

test("Discord client projects a bounded guild webhook inventory before returning it", async () => {
  const privateToken = "guild-webhook-secret"
  const privateUrl = `https://discord.test/api/webhooks/300/${privateToken}`
  const privateProfile = "private-guild-webhook-creator"
  const records: RecordedObservation[] = []
  const requests: Array<{ method: string; url: string }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method || "GET", url: String(input) })
      return jsonResponse([{
        application_id: "500",
        avatar: "private-guild-webhook-avatar",
        channel_id: "200",
        guild_id: "100",
        id: "300",
        name: "reviewed-hook",
        token: privateToken,
        type: 1,
        unknown_private_value: "private-guild-webhook-unknown",
        url: privateUrl,
        user: {
          avatar: "private-guild-webhook-user-avatar",
          global_name: privateProfile,
          id: "400",
          username: privateProfile,
        },
      }, {
        application_id: null,
        channel_id: "201",
        guild_id: "100",
        id: "301",
        name: "Follower",
        source_channel: { id: "202", name: "private-source-channel-name" },
        source_guild: { id: "101", name: "private-source-guild-name" },
        type: 2,
      }])
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const inventory = await client.listGuildWebhooks("100")

  assert.deepEqual(inventory, [{
    applicationId: "500",
    channelId: "200",
    creatorUserId: "400",
    guildId: "100",
    id: "300",
    name: "reviewed-hook",
    sourceChannelId: null,
    sourceGuildId: null,
    type: 1,
  }, {
    applicationId: null,
    channelId: "201",
    creatorUserId: null,
    guildId: "100",
    id: "301",
    name: "Follower",
    sourceChannelId: "202",
    sourceGuildId: "101",
    type: 2,
  }])
  assert.deepEqual(requests, [{
    method: "GET",
    url: `${API_BASE_URL}/guilds/100/webhooks`,
  }])
  const serialized = JSON.stringify(inventory)
  for (const secret of [
    privateToken,
    privateUrl,
    privateProfile,
    "private-guild-webhook-avatar",
    "private-guild-webhook-user-avatar",
    "private-guild-webhook-unknown",
    "private-source-channel-name",
    "private-source-guild-name",
  ]) {
    assert.equal(serialized.includes(secret), false)
  }
  assert.deepEqual(records, [{
    completions: [{ outcome: "ok" }],
    operation: "list_guild_webhooks",
    retries: 0,
    runs: 1,
  }])
})

test("Discord client fails guild webhook inventory closed without leaking evidence", async () => {
  const privateMarker = "private-guild-webhook-failure"
  const refused = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({ message: privateMarker }, 403),
    token: TOKEN,
  })
  await assert.rejects(
    refused.listGuildWebhooks("100"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.message.includes("request failed")
      && !error.message.includes(privateMarker)
      && error.cause === undefined
    ),
  )

  const transport = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(privateMarker)
    },
    token: TOKEN,
  })
  await assert.rejects(
    transport.listGuildWebhooks("100"),
    (error: unknown) => error instanceof Error
      && !error.message.includes(privateMarker)
      && error.cause === undefined,
  )

  const tooMany = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse(Array.from(
      { length: DISCORD_LIMITS.guildWebhooks + 1 },
      (_, index) => ({
        application_id: null,
        channel_id: "200",
        guild_id: "100",
        id: String(1_000_000 + index),
        name: null,
        type: 1,
      }),
    )),
    token: TOKEN,
  })
  await assert.rejects(
    tooMany.listGuildWebhooks("100"),
    /invalid guild webhook inventory/u,
  )

  const oversized = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => new Response(
      "x".repeat(DISCORD_LIMITS.guildWebhookResponseBytes + 1),
      { status: 200 },
    ),
    token: TOKEN,
  })
  await assert.rejects(
    oversized.listGuildWebhooks("100"),
    /exceeded its local response bound/u,
  )
  await assert.rejects(
    refused.listGuildWebhooks("invalid"),
    /webhook guild ID/u,
  )
  await assert.rejects(
    refused.listGuildWebhooks("0"),
    /positive Discord snowflake/u,
  )
})

test("Discord client creates an Incoming webhook while projecting its credential out", async () => {
  const privateToken = "incoming-webhook-credential-canary"
  const privateUrl = `https://discord.test/api/webhooks/300/${privateToken}`
  const credentials: Array<{ token: string; webhookId: string }> = []
  const requests: Array<{
    authorization: string | null
    body: unknown
    method: string | undefined
    reason: string | null
    url: string
  }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        authorization: new Headers(init?.headers).get("Authorization"),
        body: JSON.parse(String(init?.body)),
        method: init?.method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return jsonResponse({
        application_id: null,
        avatar: "private-avatar",
        channel_id: "200",
        guild_id: "100",
        id: "300",
        name: "Release relay",
        token: privateToken,
        type: 1,
        url: privateUrl,
        user: { id: "400", username: "private-profile" },
      })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const created = await client.createWebhook(
    "200",
    { name: "Release relay" },
    async (webhook, token) => {
      credentials.push({ token, webhookId: webhook.id })
    },
    "Reviewed creation / case 42",
  )

  assert.deepEqual(created, {
    applicationId: null,
    channelId: "200",
    creatorUserId: "400",
    guildId: "100",
    id: "300",
    name: "Release relay",
    sourceChannelId: null,
    sourceGuildId: null,
    type: 1,
  })
  assert.deepEqual(requests, [{
    authorization: `Bot ${TOKEN}`,
    body: { name: "Release relay" },
    method: "POST",
    reason: "Reviewed%20creation%20%2F%20case%2042",
    url: `${API_BASE_URL}/channels/200/webhooks`,
  }])
  assert.equal(JSON.stringify(created).includes(privateToken), false)
  assert.deepEqual(credentials, [{ token: privateToken, webhookId: "300" }])
  assert.equal(JSON.stringify(created).includes(privateUrl), false)
  assert.deepEqual(records, [{
    completions: [{ outcome: "ok" }],
    operation: "create_webhook",
    retries: 0,
    runs: 1,
  }])
})

test("Discord client uses credential-redacted exact webhook message routes", async () => {
  const privateToken = "private/webhook+token.canary"
  const requests: Array<{
    authorization: string | null
    body: unknown
    method: string | undefined
    url: string
  }> = []
  const records: RecordedObservation[] = []
  let requestIndex = 0
  const webhookMessage = (content: string) => ({
    attachments: [],
    author: { bot: true, id: "300", username: "Release relay" },
    channel_id: "200",
    components: [],
    content,
    embeds: [],
    flags: DISCORD_MESSAGE_FLAGS.suppressEmbeds,
    guild_id: "100",
    id: "500",
    mention_everyone: false,
    mention_roles: [],
    mentions: [],
    pinned: false,
    sticker_items: [],
    timestamp: "2026-08-25T00:00:00.000Z",
    tts: false,
    type: 0,
    webhook_id: "300",
  })
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        authorization: new Headers(init?.headers).get("Authorization"),
        body: init?.body ? JSON.parse(String(init.body)) : null,
        method: init?.method,
        url: String(input),
      })
      requestIndex += 1
      if (requestIndex === 1) {
        return jsonResponse({
          application_id: null,
          channel_id: "200",
          guild_id: "100",
          id: "300",
          name: "Release relay",
          type: 1,
        })
      }
      if (requestIndex === 2 || requestIndex === 3) {
        return jsonResponse(webhookMessage("Deployment complete"))
      }
      if (requestIndex === 4) {
        return jsonResponse(webhookMessage("Deployment corrected"))
      }
      return new Response(null, { status: 204 })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const projected = await client.getWebhookWithToken("300", privateToken)
  const created = await client.executeWebhookMessage("300", privateToken, {
    allowedMentions: { parse: [], replied_user: false },
    content: "Deployment complete",
  })
  const read = await client.getWebhookMessage("300", privateToken, "500")
  const edited = await client.modifyWebhookMessage("300", privateToken, "500", {
    allowedMentions: { replied_user: false, users: ["700"] },
    content: "Deployment corrected",
  })
  await client.deleteWebhookMessage("300", privateToken, "500")

  assert.equal(projected.id, "300")
  assert.equal(created.content, "Deployment complete")
  assert.equal(read.webhook_id, "300")
  assert.equal(edited.content, "Deployment corrected")
  assert.deepEqual(requests.map((request) => request.authorization), [
    null,
    null,
    null,
    null,
    null,
  ])
  const encodedToken = encodeURIComponent(privateToken)
  assert.deepEqual(requests.map((request) => request.url), [
    `${API_BASE_URL}/webhooks/300/${encodedToken}`,
    `${API_BASE_URL}/webhooks/300/${encodedToken}?wait=true`,
    `${API_BASE_URL}/webhooks/300/${encodedToken}/messages/500`,
    `${API_BASE_URL}/webhooks/300/${encodedToken}/messages/500`,
    `${API_BASE_URL}/webhooks/300/${encodedToken}/messages/500`,
  ])
  assert.deepEqual(requests[1]?.body, {
    allowed_mentions: { parse: [], replied_user: false },
    content: "Deployment complete",
    flags: DISCORD_MESSAGE_FLAGS.suppressEmbeds,
  })
  assert.deepEqual(requests[3]?.body, {
    allowed_mentions: { replied_user: false, users: ["700"] },
    content: "Deployment corrected",
    flags: DISCORD_MESSAGE_FLAGS.suppressEmbeds,
  })
  assert.deepEqual(records.map((record) => record.operation), [
    "get_webhook",
    "execute_webhook",
    "get_webhook_message",
    "modify_webhook_message",
    "delete_webhook_message",
  ])
  assert.equal(JSON.stringify(records).includes(privateToken), false)
})

test("Discord client never retries or reveals a webhook credential on delivery failure", async () => {
  const privateToken = "webhook-credential-failure-canary"
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({
        message: `failure ${privateToken}`,
        retry_after: 0.001,
      }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    client.executeWebhookMessage("300", privateToken, {
      allowedMentions: { parse: [], replied_user: false },
      content: "Deployment complete",
    }),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && !error.message.includes(privateToken)
      && !error.route.includes(privateToken)
    ),
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client follows one announcement channel with an exact non-retried request", async () => {
  const requests: Array<{
    authorization: string | null
    body: unknown
    method: string | undefined
    reason: string | null
    url: string
  }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        authorization: new Headers(init?.headers).get("Authorization"),
        body: JSON.parse(String(init?.body)),
        method: init?.method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return jsonResponse({
        channel_id: "201",
        webhook_id: "300",
      })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const followed = await client.followAnnouncementChannel(
    "201",
    "200",
    "Reviewed follow / case 42",
  )

  assert.deepEqual(followed, {
    sourceChannelId: "201",
    webhookId: "300",
  })
  assert.deepEqual(requests, [{
    authorization: `Bot ${TOKEN}`,
    body: { webhook_channel_id: "200" },
    method: "POST",
    reason: "Reviewed%20follow%20%2F%20case%2042",
    url: `${API_BASE_URL}/channels/201/followers`,
  }])
  assert.deepEqual(records, [{
    completions: [{ outcome: "ok" }],
    operation: "follow_announcement_channel",
    retries: 0,
    runs: 1,
  }])
})

test("Discord client rejects malformed follower evidence and never retries following", async () => {
  let requests = 0
  let sleeps = 0
  const malformedInventory = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse([{
        application_id: null,
        channel_id: "200",
        guild_id: "100",
        id: "300",
        name: "Follower",
        source_channel: { id: "201", name: "private-source" },
        type: 2,
      }])
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => malformedInventory.listChannelWebhooks("200"),
    /invalid webhook object/,
  )

  const mismatchedResponse = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ channel_id: "202", webhook_id: "300" })
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => mismatchedResponse.followAnnouncementChannel("201", "200", "Reviewed"),
    /another source channel/,
  )

  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "private-follow-failure", retry_after: 0.001 }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => rateLimited.followAnnouncementChannel("201", "200", "Reviewed"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && !error.message.includes("private-follow-failure")
    ),
  )
  await assert.rejects(
    () => rateLimited.followAnnouncementChannel("0", "200", "Reviewed"),
    /positive Discord snowflake/,
  )
  await assert.rejects(
    () => rateLimited.followAnnouncementChannel("201", "invalid", "Reviewed"),
    /target channel ID/,
  )
  assert.equal(requests, 3)
  assert.equal(sleeps, 0)
})

test("Discord client modifies exact webhook metadata without surfacing credentials", async () => {
  const privateToken = "modified-webhook-credential-canary"
  const requests: Array<{
    body: unknown
    method: string | undefined
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: JSON.parse(String(init?.body)),
        method: init?.method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return jsonResponse({
        application_id: null,
        channel_id: "201",
        guild_id: "100",
        id: "300",
        name: "Deployment relay",
        token: privateToken,
        type: 1,
        user: { id: "400" },
      })
    },
    token: TOKEN,
  })

  const modified = await client.modifyWebhook(
    "300",
    { channelId: "201", name: "Deployment relay" },
    "Reviewed move",
  )

  assert.deepEqual(modified, {
    applicationId: null,
    channelId: "201",
    creatorUserId: "400",
    guildId: "100",
    id: "300",
    name: "Deployment relay",
    sourceChannelId: null,
    sourceGuildId: null,
    type: 1,
  })
  assert.deepEqual(requests, [{
    body: { channel_id: "201", name: "Deployment relay" },
    method: "PATCH",
    reason: "Reviewed%20move",
    url: `${API_BASE_URL}/webhooks/300`,
  }])
  assert.equal(JSON.stringify(modified).includes(privateToken), false)
})

test("Discord client webhook mutations validate locally and never retry", async () => {
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({
        message: "private-webhook-failure",
        retry_after: 0.001,
      }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.createWebhook("200", { name: "Release relay" }, async () => {}, "Reviewed"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && !error.message.includes("private-webhook-failure")
    ),
  )
  await assert.rejects(
    () => client.modifyWebhook("300", { name: "Release relay" }, "Reviewed"),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  assert.equal(requests, 2)
  assert.equal(sleeps, 0)

  await assert.rejects(
    () => client.createWebhook("200", { name: " discord relay" }, async () => {}, "Reviewed"),
    /webhook name is invalid/,
  )
  await assert.rejects(
    () => client.modifyWebhook("300", {}, "Reviewed"),
    /requires a name or destination channel/,
  )
  await assert.rejects(
    () => client.modifyWebhook("300", { channelId: "0" }, "Reviewed"),
    /positive Discord snowflake/,
  )
  await assert.rejects(
    () => client.createWebhook("200", {
      name: "Release relay",
      token: "credential-must-be-rejected",
    } as never, async () => {}, "Reviewed"),
    /exact object/,
  )
  await assert.rejects(
    () => client.modifyWebhook("300", {
      name: "Release relay",
      token: "credential-must-be-rejected",
    } as never, "Reviewed"),
    /exact object/,
  )
  await assert.rejects(
    () => client.createWebhook("200", null as never, async () => {}, "Reviewed"),
    /exact object/,
  )
  assert.equal(requests, 2)
})

test("Discord client deletes an exact webhook once with an encoded audit reason", async () => {
  const requests: Array<{
    authorization: string | null
    method: string | undefined
    reason: string | null
    url: string
  }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        authorization: new Headers(init?.headers).get("Authorization"),
        method: init?.method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      return new Response(null, { status: 204 })
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  await client.deleteWebhook("300", "Reviewed cleanup / case 42")

  assert.deepEqual(requests, [{
    authorization: `Bot ${TOKEN}`,
    method: "DELETE",
    reason: "Reviewed%20cleanup%20%2F%20case%2042",
    url: `${API_BASE_URL}/webhooks/300`,
  }])
  assert.deepEqual(records, [{
    completions: [{ outcome: "ok" }],
    operation: "delete_webhook",
    retries: 0,
    runs: 1,
  }])
})

test("Discord client never retries webhook deletion and validates before fetching", async () => {
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "rate limited", retry_after: 0.001 }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.deleteWebhook("300", "Reviewed cleanup"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && error.retryAfterMs === 1
      && !error.message.includes("rate limited")
    ),
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
  await assert.rejects(
    () => client.deleteWebhook("invalid", "Reviewed cleanup"),
    /webhook ID/,
  )
  await assert.rejects(
    () => client.deleteWebhook("0", "Reviewed cleanup"),
    /positive Discord snowflake/,
  )
  await assert.rejects(
    () => client.deleteWebhook("300", " "),
    /must not be blank/,
  )
  assert.equal(requests, 1)
})

test("Discord client projects bounded guild expression inventories without CDN or profile fields", async () => {
  const privateProfile = "private-expression-uploader"
  const privateUrl = "https://cdn.discord.test/private-expression"
  const requests: string[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => {
      const url = String(input)
      requests.push(url)
      if (url.includes("/emojis")) {
        const emoji = {
          animated: true,
          available: false,
          id: "300",
          managed: false,
          name: "wave",
          require_colons: true,
          roles: ["400"],
          unknown_url: privateUrl,
          user: {
            avatar: "private-avatar",
            global_name: privateProfile,
            id: "500",
            username: privateProfile,
          },
        }
        return jsonResponse(url.endsWith("/emojis") ? [emoji] : emoji)
      }
      if (url.includes("/stickers")) {
        const sticker = {
          available: true,
          description: "Friendly wave",
          format_type: 1,
          guild_id: "100",
          id: "600",
          name: "Wave",
          tags: "wave",
          type: 2,
          unknown_url: privateUrl,
          user: {
            avatar: "private-avatar",
            global_name: privateProfile,
            id: "500",
            username: privateProfile,
          },
        }
        return jsonResponse(url.endsWith("/stickers") ? [sticker] : sticker)
      }
      throw new Error(`Unexpected request ${url}`)
    },
    token: TOKEN,
  })

  const emojis = await client.listGuildEmojis("100")
  const stickers = await client.listGuildStickers("100")
  const exactEmoji = await client.getGuildEmoji("100", "300")
  const exactSticker = await client.getGuildSticker("100", "600")

  assert.deepEqual(emojis, [{
    animated: true,
    available: false,
    creatorUserId: "500",
    id: "300",
    managed: false,
    name: "wave",
    requiresColons: true,
    roleIds: ["400"],
    unknownFieldCount: 1,
  }])
  assert.deepEqual(stickers, [{
    available: true,
    creatorUserId: "500",
    description: "Friendly wave",
    formatType: 1,
    guildId: "100",
    id: "600",
    name: "Wave",
    tags: "wave",
    type: 2,
  }])
  assert.deepEqual(requests, [
    `${API_BASE_URL}/guilds/100/emojis`,
    `${API_BASE_URL}/guilds/100/stickers`,
    `${API_BASE_URL}/guilds/100/emojis/300`,
    `${API_BASE_URL}/guilds/100/stickers/600`,
  ])
  assert.equal(exactEmoji.id, "300")
  assert.equal(exactSticker.id, "600")
  const serialized = JSON.stringify({ emojis, exactEmoji, exactSticker, stickers })
  assert.equal(serialized.includes(privateProfile), false)
  assert.equal(serialized.includes(privateUrl), false)
  assert.equal(serialized.includes("private-avatar"), false)
})

test("Discord client sends exact non-retried guild expression writes", async () => {
  const requests: Array<{
    body: unknown
    method: string | undefined
    reason: string | null
    url: string
  }> = []
  const stickerFiles: File[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const url = String(input)
      let body: unknown = null
      if (typeof init?.body === "string") body = JSON.parse(init.body) as unknown
      if (init?.body instanceof FormData) {
        const file = init.body.get("file")
        assert.ok(file instanceof File)
        stickerFiles.push(file)
        body = {
          description: init.body.get("description"),
          name: init.body.get("name"),
          tags: init.body.get("tags"),
        }
      }
      requests.push({
        body,
        method: init?.method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url,
      })
      if (init?.method === "DELETE") return new Response(null, { status: 204 })
      if (url.includes("/emojis")) {
        const record = body as Record<string, unknown>
        return jsonResponse({
          animated: false,
          available: true,
          id: "300",
          managed: false,
          name: record.name ?? "wave",
          require_colons: true,
          roles: record.roles ?? [],
          user: { id: "500" },
        })
      }
      return jsonResponse({
        available: true,
        description: (body as Record<string, unknown>).description ?? "Friendly wave",
        format_type: 1,
        guild_id: "100",
        id: "600",
        name: (body as Record<string, unknown>).name ?? "Wave",
        tags: (body as Record<string, unknown>).tags ?? "wave",
        type: 2,
        user: { id: "500" },
      })
    },
    maxRetries: 3,
    token: TOKEN,
  })

  await client.createGuildEmoji("100", {
    bytes: new Uint8Array([1, 2, 3]),
    format: "png",
    name: "wave",
    roleIds: ["400"],
  }, "Reviewed / expression")
  await client.modifyGuildEmoji("100", "300", {
    name: "hello",
    roleIds: [],
  }, "Reviewed / expression")
  await client.deleteGuildEmoji("100", "300", "Reviewed / expression")
  await client.createGuildSticker("100", {
    bytes: new Uint8Array([4, 5, 6]),
    description: "Friendly wave",
    format: "png",
    name: "Wave",
    tags: "wave",
  }, "Reviewed / expression")
  await client.modifyGuildSticker("100", "600", {
    description: null,
    name: "Hello",
    tags: "hello",
  }, "Reviewed / expression")
  await client.deleteGuildSticker("100", "600", "Reviewed / expression")

  assert.deepEqual(requests, [{
    body: {
      image: "data:image/png;base64,AQID",
      name: "wave",
      roles: ["400"],
    },
    method: "POST",
    reason: "Reviewed%20%2F%20expression",
    url: `${API_BASE_URL}/guilds/100/emojis`,
  }, {
    body: { name: "hello", roles: [] },
    method: "PATCH",
    reason: "Reviewed%20%2F%20expression",
    url: `${API_BASE_URL}/guilds/100/emojis/300`,
  }, {
    body: null,
    method: "DELETE",
    reason: "Reviewed%20%2F%20expression",
    url: `${API_BASE_URL}/guilds/100/emojis/300`,
  }, {
    body: {
      description: "Friendly wave",
      name: "Wave",
      tags: "wave",
    },
    method: "POST",
    reason: "Reviewed%20%2F%20expression",
    url: `${API_BASE_URL}/guilds/100/stickers`,
  }, {
    body: { description: null, name: "Hello", tags: "hello" },
    method: "PATCH",
    reason: "Reviewed%20%2F%20expression",
    url: `${API_BASE_URL}/guilds/100/stickers/600`,
  }, {
    body: null,
    method: "DELETE",
    reason: "Reviewed%20%2F%20expression",
    url: `${API_BASE_URL}/guilds/100/stickers/600`,
  }])
  const stickerFile = stickerFiles[0]
  assert.ok(stickerFile)
  assert.equal(stickerFile.name, "sticker.png")
  assert.equal(stickerFile.type, "image/png")
  assert.deepEqual(new Uint8Array(await stickerFile.arrayBuffer()), new Uint8Array([4, 5, 6]))
})

test("Discord client validates expression writes before fetching and does not retry them", async () => {
  let requests = 0
  let sleeps = 0
  const privateResponseDetail = "private-expression-response-detail"
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: privateResponseDetail, retry_after: 0.001 }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.createGuildEmoji("100", {
      bytes: new Uint8Array([1]),
      format: "png",
      name: "wave",
      roleIds: [],
    }, "Reviewed expression"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && !error.message.includes(privateResponseDetail)
    ),
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
  await assert.rejects(
    client.createGuildEmoji("100", {
      bytes: new Uint8Array(),
      format: "png",
      name: "wave",
      roleIds: [],
    }, "Reviewed expression"),
    /emoji bytes/,
  )
  await assert.rejects(
    client.modifyGuildEmoji("100", "300", {}, "Reviewed expression"),
    /must contain a name or role IDs/,
  )
  await assert.rejects(
    client.createGuildEmoji("100", {
      bytes: new Uint8Array([1]),
      format: "png",
      name: "bad-name",
      roleIds: [],
    }, "Reviewed expression"),
    /ASCII letters/,
  )
  await assert.rejects(
    client.createGuildSticker("100", {
      bytes: new Uint8Array([1]),
      description: "x",
      format: "png",
      name: "Wave",
      tags: "wave",
    }, "Reviewed expression"),
    /description/,
  )
  await assert.rejects(
    client.createGuildSticker("100", {
      bytes: new Uint8Array([1]),
      description: null,
      format: "png",
      name: "Wave",
      tags: "wave",
    } as unknown as Parameters<DiscordClient["createGuildSticker"]>[1], "Reviewed expression"),
    /creation description must be a string/,
  )
  await assert.rejects(
    client.createGuildEmoji("100", {
      bytes: new Uint8Array([1]),
      format: "toString",
      name: "wave",
      roleIds: [],
    } as unknown as Parameters<DiscordClient["createGuildEmoji"]>[1], "Reviewed expression"),
    /format is unsupported/,
  )
  await assert.rejects(
    client.modifyGuildSticker("100", "600", {}, "Reviewed expression"),
    /must contain a name, description, or tags/,
  )
  assert.equal(requests, 1)
})

test("Discord client projects application emoji envelopes without uploader or image data", async () => {
  const privateProfile = "private-application-emoji-uploader"
  const privateUrl = "https://cdn.discord.test/private-application-emoji"
  const requests: string[] = []
  const payload = {
    animated: true,
    available: false,
    id: "300",
    image_url: privateUrl,
    managed: false,
    name: "wave",
    require_colons: true,
    roles: [],
    user: {
      avatar: "private-avatar",
      global_name: privateProfile,
      id: "500",
      username: privateProfile,
    },
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => {
      const url = String(input)
      requests.push(url)
      return jsonResponse(url.endsWith("/emojis")
        ? { future_envelope_field: "discarded", items: [payload] }
        : payload)
    },
    token: TOKEN,
  })

  const inventory = await client.listApplicationEmojis("100")
  const exact = await client.getApplicationEmoji("100", "300")

  assert.deepEqual(inventory, {
    items: [{
      animated: true,
      available: false,
      id: "300",
      managed: false,
      name: "wave",
      requiresColons: true,
      unknownFieldCount: 1,
      uploaderProjectedOut: true,
    }],
    unknownFieldCount: 1,
  })
  assert.deepEqual(exact, inventory.items[0])
  assert.deepEqual(requests, [
    `${API_BASE_URL}/applications/100/emojis`,
    `${API_BASE_URL}/applications/100/emojis/300`,
  ])
  const serialized = JSON.stringify({ exact, inventory })
  assert.doesNotMatch(serialized, new RegExp(privateProfile))
  assert.doesNotMatch(serialized, new RegExp(privateUrl))
  assert.doesNotMatch(serialized, /private-avatar/)

  const malformed = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      ...payload,
      roles: ["400"],
    }),
    token: TOKEN,
  })
  await assert.rejects(
    malformed.getApplicationEmoji("100", "300"),
    ApplicationEmojiEvidenceError,
  )
})

test("Discord client sends exact application emoji writes without audit reasons or retries", async () => {
  const requests: Array<{
    body: unknown
    method: string | undefined
    reason: string | null
    url: string
  }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({
        body,
        method: init?.method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      if (init?.method === "DELETE") return new Response(null, { status: 204 })
      return jsonResponse({
        animated: false,
        available: true,
        id: "300",
        managed: false,
        name: (body as Record<string, unknown>).name,
        require_colons: true,
        roles: [],
        user: { id: "500" },
      })
    },
    maxRetries: 3,
    token: TOKEN,
  })

  await client.createApplicationEmoji("100", {
    bytes: new Uint8Array([1, 2, 3]),
    format: "png",
    name: "wave",
  })
  await client.modifyApplicationEmoji("100", "300", { name: "hello" })
  await client.deleteApplicationEmoji("100", "300")

  assert.deepEqual(requests, [{
    body: {
      image: "data:image/png;base64,AQID",
      name: "wave",
    },
    method: "POST",
    reason: null,
    url: `${API_BASE_URL}/applications/100/emojis`,
  }, {
    body: { name: "hello" },
    method: "PATCH",
    reason: null,
    url: `${API_BASE_URL}/applications/100/emojis/300`,
  }, {
    body: null,
    method: "DELETE",
    reason: null,
    url: `${API_BASE_URL}/applications/100/emojis/300`,
  }])

  let attempts = 0
  const rateLimited = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      attempts += 1
      return jsonResponse({ message: "private detail", retry_after: 0 }, 429)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  await assert.rejects(
    rateLimited.modifyApplicationEmoji("100", "300", { name: "hello" }),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && !error.message.includes("private detail")
    ),
  )
  assert.equal(attempts, 1)
  await assert.rejects(
    rateLimited.createApplicationEmoji("100", {
      bytes: new Uint8Array(),
      format: "png",
      name: "wave",
    }),
    /emoji bytes/,
  )
  await assert.rejects(
    rateLimited.modifyApplicationEmoji("100", "300", { name: "bad-name" }),
    /ASCII letters/,
  )
  assert.equal(attempts, 1)
})

test("Discord client projects bounded soundboard inventories without audio or creator profiles", async () => {
  const privateProfile = "private-sound-uploader"
  const privateUrl = "https://cdn.discord.test/private-sound"
  const requests: string[] = []
  const sound = (id: string, guild = true) => ({
    available: true,
    cdn_url: privateUrl,
    emoji_id: null,
    emoji_name: "🔔",
    ...(guild ? { guild_id: "100", user: {
      avatar: "private-avatar",
      id: "500",
      username: privateProfile,
    } } : {}),
    name: `Bell ${id}`,
    sound_id: id,
    volume: 0.75,
  })
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => {
      const url = String(input)
      requests.push(url)
      if (url.endsWith("/soundboard-default-sounds")) {
        return jsonResponse([sound("2", false), sound("1", false)])
      }
      if (url.endsWith("/guilds/100/soundboard-sounds")) {
        return jsonResponse({ items: [sound("4"), sound("3")] })
      }
      return jsonResponse(sound("3"))
    },
    token: TOKEN,
  })

  const defaults = await client.listDefaultSoundboardSounds()
  const guild = await client.listGuildSoundboardSounds("100")
  const exact = await client.getGuildSoundboardSound("100", "3")

  assert.deepEqual(defaults.map(({ guildId, id, unknownFieldCount }) => ({
    guildId,
    id,
    unknownFieldCount,
  })), [
    { guildId: null, id: "1", unknownFieldCount: 1 },
    { guildId: null, id: "2", unknownFieldCount: 1 },
  ])
  assert.deepEqual(guild.map(({ creatorUserId, guildId, id, unknownFieldCount }) => ({
    creatorUserId,
    guildId,
    id,
    unknownFieldCount,
  })), [
    { creatorUserId: "500", guildId: "100", id: "3", unknownFieldCount: 1 },
    { creatorUserId: "500", guildId: "100", id: "4", unknownFieldCount: 1 },
  ])
  assert.equal(exact.id, "3")
  assert.deepEqual(requests, [
    `${API_BASE_URL}/soundboard-default-sounds`,
    `${API_BASE_URL}/guilds/100/soundboard-sounds`,
    `${API_BASE_URL}/guilds/100/soundboard-sounds/3`,
  ])
  const serialized = JSON.stringify({ defaults, exact, guild })
  assert.equal(serialized.includes(privateProfile), false)
  assert.equal(serialized.includes(privateUrl), false)
  assert.equal(serialized.includes("private-avatar"), false)
})

test("Discord client rejects incomplete or cross-guild soundboard evidence", async () => {
  const responses: unknown[] = [
    { items: [{
      available: true,
      emoji_id: null,
      emoji_name: null,
      guild_id: "999",
      name: "Alert",
      sound_id: "300",
      volume: 1,
    }] },
    { items: [
      {
        available: true,
        emoji_id: null,
        emoji_name: null,
        guild_id: "100",
        name: "Alert",
        sound_id: "300",
        volume: 1,
      },
      {
        available: true,
        emoji_id: null,
        emoji_name: null,
        guild_id: "100",
        name: "Again",
        sound_id: "300",
        volume: 1,
      },
    ] },
  ]
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse(responses.shift()),
    token: TOKEN,
  })

  await assert.rejects(
    client.listGuildSoundboardSounds("100"),
    /invalid soundboard sound/,
  )
  await assert.rejects(
    client.listGuildSoundboardSounds("100"),
    /duplicate guild soundboard sound IDs/,
  )
})

test("Discord client sends exact non-retried soundboard writes", async () => {
  const requests: Array<{
    body: unknown
    method: string | undefined
    reason: string | null
    url: string
  }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({
        body,
        method: init?.method,
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
        url: String(input),
      })
      if (init?.method === "DELETE") return new Response(null, { status: 204 })
      const record = body as Record<string, unknown>
      return jsonResponse({
        available: true,
        emoji_id: record.emoji_id ?? null,
        emoji_name: record.emoji_name ?? null,
        guild_id: "100",
        name: record.name ?? "Alert",
        sound_id: "300",
        user: { id: "500" },
        volume: typeof record.volume === "number" ? record.volume : 1,
      })
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    token: TOKEN,
  })

  await client.createGuildSoundboardSound("100", {
    bytes: new Uint8Array([1, 2, 3]),
    emojiId: null,
    emojiName: "🔔",
    format: "mp3",
    name: "Alert",
    volume: 0.75,
  }, "Reviewed / sound")
  await client.modifyGuildSoundboardSound("100", "300", {
    emojiId: null,
    emojiName: null,
    name: "Alarm",
    volume: null,
  }, "Reviewed / sound")
  await client.deleteGuildSoundboardSound("100", "300", "Reviewed / sound")

  assert.deepEqual(requests, [{
    body: {
      emoji_id: null,
      emoji_name: "🔔",
      name: "Alert",
      sound: "data:audio/mpeg;base64,AQID",
      volume: 0.75,
    },
    method: "POST",
    reason: "Reviewed%20%2F%20sound",
    url: `${API_BASE_URL}/guilds/100/soundboard-sounds`,
  }, {
    body: {
      emoji_id: null,
      emoji_name: null,
      name: "Alarm",
      volume: null,
    },
    method: "PATCH",
    reason: "Reviewed%20%2F%20sound",
    url: `${API_BASE_URL}/guilds/100/soundboard-sounds/300`,
  }, {
    body: null,
    method: "DELETE",
    reason: "Reviewed%20%2F%20sound",
    url: `${API_BASE_URL}/guilds/100/soundboard-sounds/300`,
  }])
  assert.deepEqual(records.map(({ operation, retries }) => ({ operation, retries })), [
    { operation: "create_guild_soundboard_sound", retries: 0 },
    { operation: "modify_guild_soundboard_sound", retries: 0 },
    { operation: "delete_guild_soundboard_sound", retries: 0 },
  ])
})

test("Discord client sends exact non-retried soundboard playback requests", async () => {
  const requests: Array<{
    body: unknown
    method: string | undefined
    url: string
  }> = []
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        method: init?.method,
        url: String(input),
      })
      return new Response(null, { status: 204 })
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    sleep: async () => {
      throw new Error("Soundboard playback must not retry")
    },
    token: TOKEN,
  })

  await client.sendSoundboardSound("200", "1", undefined)
  await client.sendSoundboardSound("200", "300", "100")

  assert.deepEqual(requests, [{
    body: { sound_id: "1" },
    method: "POST",
    url: `${API_BASE_URL}/channels/200/send-soundboard-sound`,
  }, {
    body: { sound_id: "300", source_guild_id: "100" },
    method: "POST",
    url: `${API_BASE_URL}/channels/200/send-soundboard-sound`,
  }])
  assert.deepEqual(records.map(({ operation, retries }) => ({ operation, retries })), [
    { operation: "send_soundboard_sound", retries: 0 },
    { operation: "send_soundboard_sound", retries: 0 },
  ])
})

test("Discord client validates soundboard playback and never retries refusal", async () => {
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "private playback detail", retry_after: 0.001 }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    client.sendSoundboardSound("200", "300", undefined),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
  await assert.rejects(client.sendSoundboardSound("invalid", "300", undefined))
  await assert.rejects(client.sendSoundboardSound("200", "invalid", undefined))
  await assert.rejects(client.sendSoundboardSound("200", "300", "invalid"))
  assert.equal(requests, 1)
})

test("Discord client validates soundboard writes before fetching and never retries", async () => {
  let requests = 0
  let sleeps = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({ message: "private-sound-detail", retry_after: 0.001 }, 429)
    },
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })
  const valid = {
    bytes: new Uint8Array([1]),
    emojiId: null,
    emojiName: null,
    format: "ogg" as const,
    name: "Alert",
    volume: 1,
  }

  await assert.rejects(
    client.createGuildSoundboardSound("100", valid, "Reviewed sound"),
    (error: unknown) => error instanceof DiscordApiError && error.status === 429,
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
  await assert.rejects(
    client.createGuildSoundboardSound("100", {
      ...valid,
      bytes: new Uint8Array(),
    }, "Reviewed sound"),
    /soundboard bytes/,
  )
  await assert.rejects(
    client.createGuildSoundboardSound("100", {
      ...valid,
      emojiId: "400",
      emojiName: "🔔",
    }, "Reviewed sound"),
    /mutually exclusive/,
  )
  await assert.rejects(
    client.modifyGuildSoundboardSound("100", "300", {
      emojiId: null,
    }, "Reviewed sound"),
    /complete nullable pair/,
  )
  await assert.rejects(
    client.modifyGuildSoundboardSound("100", "300", {}, "Reviewed sound"),
    /must contain a name, volume, or complete emoji pair/,
  )
  await assert.rejects(
    client.modifyGuildSoundboardSound("100", "300", {
      volume: Number.NaN,
    }, "Reviewed sound"),
    /finite number/,
  )
  assert.equal(requests, 1)
})

test("Discord client projects bounded onboarding evidence and counts unknown fields", async () => {
  let requestUrl = ""
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => {
      requestUrl = String(input)
      return jsonResponse({
        default_channel_ids: ["200"],
        enabled: false,
        future_top_level: { private: "omitted" },
        guild_id: "100",
        mode: 7,
        prompts: [{
          future_prompt_field: true,
          id: "300",
          in_onboarding: true,
          options: [{
            channel_ids: ["200"],
            description: null,
            emoji: {
              animated: false,
              future_emoji_field: true,
              id: null,
              name: "😀",
            },
            future_option_field: true,
            id: "400",
            role_ids: ["500"],
            title: "Community",
          }],
          required: true,
          single_select: true,
          title: "Choose access",
          type: 9,
        }],
      })
    },
    token: TOKEN,
  })

  const onboarding = await client.getGuildOnboarding("100")

  assert.equal(requestUrl, `${API_BASE_URL}/guilds/100/onboarding`)
  assert.equal(onboarding.guildId, "100")
  assert.equal(onboarding.unknownEnumCount, 2)
  assert.equal(onboarding.unknownFieldCount, 4)
  assert.deepEqual(onboarding.prompts[0]?.options[0], {
    channelIds: ["200"],
    description: null,
    emoji: { animated: false, id: null, name: "😀" },
    id: "400",
    roleIds: ["500"],
    title: "Community",
  })
  assert.equal(JSON.stringify(onboarding).includes("private"), false)
})

test("Discord client sends an exact non-retried onboarding replacement", async () => {
  const requests: Array<{
    body: unknown
    method: string
    reason: string | null
  }> = []
  let sleeps = 0
  const responseBody = {
    default_channel_ids: ["200"],
    enabled: false,
    guild_id: "100",
    mode: 0,
    prompts: [{
      id: "300",
      in_onboarding: true,
      options: [{
        channel_ids: ["200"],
        description: "",
        emoji: { animated: true, id: "500", name: "wave" },
        id: "400",
        role_ids: [],
        title: "Community",
      }, {
        channel_ids: [],
        description: null,
        emoji: null,
        id: "401",
        role_ids: [],
        title: "General",
      }],
      required: true,
      single_select: true,
      title: "Choose access",
      type: 0,
    }],
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      requests.push({
        body: JSON.parse(String(init?.body)) as unknown,
        method: String(init?.method),
        reason: new Headers(init?.headers).get("X-Audit-Log-Reason"),
      })
      return jsonResponse(responseBody)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  const result = await client.modifyGuildOnboarding("100", {
    defaultChannelIds: ["200"],
    enabled: false,
    mode: 0,
    prompts: [{
      id: "300",
      inOnboarding: true,
      options: [{
        channelIds: ["200"],
        description: "",
        emoji: { animated: true, id: "500", name: "wave" },
        id: "400",
        roleIds: [],
        title: "Community",
      }, {
        channelIds: [],
        description: null,
        emoji: null,
        id: "401",
        roleIds: [],
        title: "General",
      }],
      required: true,
      singleSelect: true,
      title: "Choose access",
      type: 0,
    }],
  }, "Reviewed / onboarding")

  assert.equal(result.guildId, "100")
  assert.deepEqual(requests, [{
    body: {
      default_channel_ids: ["200"],
      enabled: false,
      mode: 0,
      prompts: [{
        id: "300",
        in_onboarding: true,
        options: [{
          channel_ids: ["200"],
          description: "",
          emoji_animated: true,
          emoji_id: "500",
          emoji_name: "wave",
          id: "400",
          role_ids: [],
          title: "Community",
        }, {
          channel_ids: [],
          description: null,
          emoji_animated: false,
          emoji_id: null,
          emoji_name: null,
          id: "401",
          role_ids: [],
          title: "General",
        }],
        required: true,
        single_select: true,
        title: "Choose access",
        type: 0,
      }],
    },
    method: "PUT",
    reason: "Reviewed%20%2F%20onboarding",
  }])
  assert.equal(sleeps, 0)
})

test("Discord client does not retry rate-limited onboarding replacements", async () => {
  let requests = 0
  let sleeps = 0
  const privateResponseDetail = "private-onboarding-rate-limit-detail"
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({
        message: privateResponseDetail,
        retry_after: 0.001,
      }, 429)
    },
    maxRetries: 3,
    sleep: async () => {
      sleeps += 1
    },
    token: TOKEN,
  })

  await assert.rejects(
    () => client.modifyGuildOnboarding("100", {
      defaultChannelIds: [],
      enabled: false,
      mode: 0,
      prompts: [],
    }, "Reviewed onboarding"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && error.status === 429
      && error.retryAfterMs === 1
      && !error.message.includes(privateResponseDetail)
    ),
  )
  assert.equal(requests, 1)
  assert.equal(sleeps, 0)
})

test("Discord client validates onboarding replacements before fetching", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({})
    },
    token: TOKEN,
  })
  const valid = {
    defaultChannelIds: ["200"],
    enabled: false,
    mode: 0 as const,
    prompts: [{
      id: "300",
      inOnboarding: true,
      options: [],
      required: true,
      singleSelect: true,
      title: "Choose access",
      type: 0 as const,
    }],
  }

  await assert.rejects(
    client.modifyGuildOnboarding("bad", valid, "Reviewed onboarding"),
    /guild ID/,
  )
  await assert.rejects(
    client.modifyGuildOnboarding("100", {
      ...valid,
      defaultChannelIds: ["200", "200"],
    }, "Reviewed onboarding"),
    /must be unique/,
  )
  await assert.rejects(
    client.modifyGuildOnboarding("100", {
      ...valid,
      prompts: [{ ...valid.prompts[0]!, title: "" }],
    }, "Reviewed onboarding"),
    /prompt title/,
  )
  await assert.rejects(
    client.modifyGuildOnboarding("100", {
      ...valid,
      prompts: [{
        ...valid.prompts[0]!,
        options: [{
          channelIds: [],
          description: null,
          emoji: { id: null, name: "😀" },
          roleIds: [],
          title: "Community",
        }],
      }],
    } as unknown as Parameters<DiscordClient["modifyGuildOnboarding"]>[1], "Reviewed onboarding"),
    /emoji is invalid/,
  )
  await assert.rejects(
    client.modifyGuildOnboarding("100", {
      ...valid,
      future: true,
    } as unknown as Parameters<DiscordClient["modifyGuildOnboarding"]>[1], "Reviewed onboarding"),
    /input is invalid/,
  )
  assert.equal(requests, 0)
})

test("Discord client sanitizes onboarding evidence and transport failures", async () => {
  const privateDetail = "private-onboarding-response-detail"
  const apiClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({ message: privateDetail }, 500),
    token: TOKEN,
  })

  await assert.rejects(
    () => apiClient.getGuildOnboarding("100"),
    (error: unknown) => (
      error instanceof DiscordApiError
      && !error.message.includes(privateDetail)
    ),
  )

  const malformedClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      default_channel_ids: [],
      enabled: false,
      guild_id: "different",
      mode: 0,
      prompts: [],
    }),
    token: TOKEN,
  })
  await assert.rejects(
    () => malformedClient.getGuildOnboarding("100"),
    OnboardingEvidenceError,
  )

  const incompleteClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse({
      default_channel_ids: [],
      enabled: false,
      guild_id: "100",
      mode: 0,
      prompts: [{
        id: "300",
        in_onboarding: true,
        options: [{
          channel_ids: [],
          description: null,
          emoji: null,
          id: "400",
          title: "Community",
        }],
        required: false,
        single_select: false,
        title: "Choose access",
        type: 0,
      }],
    }),
    token: TOKEN,
  })
  await assert.rejects(
    () => incompleteClient.getGuildOnboarding("100"),
    OnboardingEvidenceError,
  )

  const transportDetail = "private-onboarding-transport-detail"
  const transportClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(transportDetail)
    },
    token: TOKEN,
  })
  await assert.rejects(
    () => transportClient.getGuildOnboarding("100"),
    (error: unknown) => (
      error instanceof Error
      && !error.message.includes(transportDetail)
      && error.cause === undefined
    ),
  )
})

test("Discord client projects exact guild channel metadata and counts unknown fields", async () => {
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse(channelMetadataPayload()),
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const result = await client.getGuildChannelMetadata("200")

  assert.deepEqual(result, {
    bitrate: null,
    defaultAutoArchiveDuration: 1_440,
    defaultThreadRateLimitPerUser: 15,
    guildId: "100",
    id: "200",
    name: "product-feedback",
    nsfw: false,
    parentId: "300",
    permissionOverwrites: [{
      allow: "1024",
      deny: "0",
      id: "400",
      type: 0,
    }],
    position: 4,
    rateLimitPerUser: 30,
    rtcRegion: null,
    topic: "Share product feedback",
    type: 15,
    unknownFieldCount: 2,
    userLimit: null,
    videoQualityMode: null,
  })
  assert.equal(records[0]?.operation, "get_channel_metadata")
})

test("Discord client preserves optional forum default evidence and sends one exact patch", async () => {
  const requests: unknown[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_url, init) => {
      requests.push(init?.body ? JSON.parse(String(init.body)) : null)
      return jsonResponse(channelMetadataPayload({
        default_forum_layout: 2,
        default_reaction_emoji: { emoji_id: null, emoji_name: "👍" },
        default_sort_order: 1,
      }))
    },
    token: TOKEN,
  })
  const result = await client.modifyGuildChannelMetadata("200", {
    defaultForumLayout: 2,
    defaultReactionEmoji: { emojiId: null, emojiName: "👍" },
    defaultSortOrder: 1,
  }, "Reviewed defaults")
  assert.equal(result.defaultForumLayout, 2)
  assert.equal(result.defaultSortOrder, 1)
  assert.deepEqual(result.defaultReactionEmoji, { emojiId: null, emojiName: "👍" })
  assert.deepEqual(requests, [{
    default_forum_layout: 2,
    default_reaction_emoji: { emoji_id: null, emoji_name: "👍" },
    default_sort_order: 1,
  }])
})

test("Discord client rejects malformed present forum default evidence", async () => {
  for (const fields of [
    { default_forum_layout: 9 },
    { default_sort_order: false },
    { default_reaction_emoji: {} },
    { default_reaction_emoji: { emoji_id: "123", emoji_name: "👍" } },
    { default_reaction_emoji: { emoji_id: null, emoji_name: "not an emoji" } },
    { default_forum_layout: 0, type: 16 },
  ]) {
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse(channelMetadataPayload(fields)),
      token: TOKEN,
    })
    await assert.rejects(() => client.getGuildChannelMetadata("200"), ChannelMetadataEvidenceError)
  }
})

test("Discord client forum emoji eligibility never invents missing permission evidence", async () => {
  const complete = { id: "123", available: true, managed: false, roles: [] }
  for (const fields of [
    { id: "123", name: "private-name" },
    { ...complete, available: undefined },
    { ...complete, managed: undefined },
    { ...complete, roles: undefined },
    { ...complete, roles: ["124", "124"] },
  ]) {
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse([fields]),
      token: TOKEN,
    })
    await assert.rejects(() => client.listGuildEmojiEligibility("100"), ChannelMetadataEvidenceError)
  }
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse([{ ...complete, name: "private-name", user: { id: "900" } }]),
    token: TOKEN,
  })
  assert.deepEqual(await client.listGuildEmojiEligibility("100"), [{
    id: "123", available: true, managed: false, roleIds: [],
  }])
})

test("Discord client lists strict global and guild voice-region inventories", async () => {
  const requests: Array<{ method: string | undefined; url: string }> = []
  const records: RecordedObservation[] = []
  const payload = [
    {
      custom: false,
      deprecated: false,
      future_region_field: "omitted",
      id: "us-central",
      name: "US Central",
      optimal: true,
    },
    {
      custom: true,
      deprecated: false,
      id: "amsterdam",
      name: "Amsterdam",
      optimal: false,
    },
  ]
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method, url: String(input) })
      return jsonResponse(payload)
    },
    observer: recordingObserver(records),
    token: TOKEN,
  })

  const global = await client.listVoiceRegions()
  const guild = await client.listGuildVoiceRegions("100")

  assert.deepEqual(global, [
    {
      custom: true,
      deprecated: false,
      id: "amsterdam",
      name: "Amsterdam",
      optimal: false,
      unknownFieldCount: 0,
    },
    {
      custom: false,
      deprecated: false,
      id: "us-central",
      name: "US Central",
      optimal: true,
      unknownFieldCount: 1,
    },
  ])
  assert.deepEqual(guild, global)
  assert.deepEqual(requests, [
    { method: "GET", url: `${API_BASE_URL}/voice/regions` },
    { method: "GET", url: `${API_BASE_URL}/guilds/100/regions` },
  ])
  assert.deepEqual(records.map(({ operation }) => operation), [
    "list_voice_regions",
    "list_guild_voice_regions",
  ])
})

test("Discord client rejects malformed voice-region evidence before returning it", async () => {
  for (const payload of [
    {},
    [{ custom: false, deprecated: false, id: "us-central", name: "US Central" }],
    [{ custom: false, deprecated: false, id: " bad", name: "US Central", optimal: true }],
    [
      { custom: false, deprecated: false, id: "same", name: "One", optimal: true },
      { custom: true, deprecated: false, id: "same", name: "Two", optimal: false },
    ],
  ]) {
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse(payload),
      token: TOKEN,
    })
    await assert.rejects(client.listVoiceRegions(), VoiceRegionEvidenceError)
  }
})

test("Discord client projects voice metadata and sends one exact sparse voice patch", async () => {
  const requests: Array<{ body: unknown; method: string | undefined; url: string }> = []
  const records: RecordedObservation[] = []
  const voicePayload = channelMetadataPayload({
    bitrate: 96_000,
    default_auto_archive_duration: null,
    default_thread_rate_limit_per_user: 0,
    nsfw: false,
    rate_limit_per_user: 0,
    rtc_region: "us-central",
    topic: null,
    type: 2,
    user_limit: 12,
    video_quality_mode: 1,
  })
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({
        body: init?.body ? JSON.parse(String(init.body)) as unknown : null,
        method: init?.method,
        url: String(input),
      })
      return jsonResponse({
        ...voicePayload,
        bitrate: 128_000,
        rtc_region: null,
        user_limit: 25,
        video_quality_mode: 2,
      })
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    sleep: async () => {
      throw new Error("Voice metadata PATCH must not retry")
    },
    token: TOKEN,
  })

  const result = await client.modifyGuildChannelMetadata(
    "200",
    {
      bitrate: 128_000,
      rtcRegion: null,
      userLimit: 25,
      videoQualityMode: 2,
    },
    "Reviewed voice settings",
  )

  assert.equal(result.bitrate, 128_000)
  assert.equal(result.rtcRegion, null)
  assert.equal(result.userLimit, 25)
  assert.equal(result.videoQualityMode, 2)
  assert.deepEqual(requests, [{
    body: {
      bitrate: 128_000,
      rtc_region: null,
      user_limit: 25,
      video_quality_mode: 2,
    },
    method: "PATCH",
    url: `${API_BASE_URL}/channels/200`,
  }])
  assert.deepEqual(records, [{
    completions: [{ outcome: "ok" }],
    operation: "modify_channel_metadata",
    retries: 0,
    runs: 1,
  }])
})

test("Discord client sends one exact non-retried partial channel metadata patch", async () => {
  let requests = 0
  let method = ""
  let body: unknown
  let auditReason = ""
  const records: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      requests += 1
      method = init?.method || ""
      body = JSON.parse(String(init?.body)) as unknown
      auditReason = new Headers(init?.headers).get("X-Audit-Log-Reason") || ""
      return jsonResponse(channelMetadataPayload({
        name: "feedback",
        topic: null,
      }))
    },
    maxRetries: 3,
    observer: recordingObserver(records),
    sleep: async () => {
      throw new Error("Channel metadata PATCH must not retry")
    },
    token: TOKEN,
  })

  const result = await client.modifyGuildChannelMetadata(
    "200",
    { name: "feedback", topic: null },
    "Reviewed metadata update",
  )

  assert.equal(requests, 1)
  assert.equal(method, "PATCH")
  assert.deepEqual(body, { name: "feedback", topic: null })
  assert.equal(auditReason, "Reviewed%20metadata%20update")
  assert.equal(result.name, "feedback")
  assert.equal(result.topic, null)
  assert.equal(records[0]?.operation, "modify_channel_metadata")
})

test("Discord client rejects malformed and unsupported channel metadata evidence", async () => {
  for (const payload of [
    channelMetadataPayload({ id: "201" }),
    channelMetadataPayload({ permission_overwrites: undefined }),
    channelMetadataPayload({ type: 11 }),
    channelMetadataPayload({ default_auto_archive_duration: 120 }),
    channelMetadataPayload({ permission_overwrites: [{
      allow: "1024",
      deny: "1024",
      id: "400",
      type: 0,
    }] }),
  ]) {
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse(payload),
      token: TOKEN,
    })
    await assert.rejects(
      client.getGuildChannelMetadata("200"),
      ChannelMetadataEvidenceError,
    )
  }
})

test("Discord client rejects invalid type-specific voice metadata evidence", async () => {
  const voice = {
    bitrate: 96_000,
    default_auto_archive_duration: null,
    default_thread_rate_limit_per_user: 0,
    rate_limit_per_user: 0,
    rtc_region: null,
    topic: null,
    type: 2,
    user_limit: 0,
    video_quality_mode: 1,
  }
  for (const payload of [
    channelMetadataPayload({ ...voice, bitrate: undefined }),
    channelMetadataPayload({ ...voice, bitrate: 384_001 }),
    channelMetadataPayload({ ...voice, user_limit: 100 }),
    channelMetadataPayload({ ...voice, rtc_region: "" }),
    channelMetadataPayload({ ...voice, video_quality_mode: 3 }),
    channelMetadataPayload({ ...voice, bitrate: 64_001, type: 13 }),
    channelMetadataPayload({ ...voice, bitrate: 64_000, type: 13, user_limit: 10_001 }),
    channelMetadataPayload({ bitrate: 96_000 }),
  ]) {
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse(payload),
      token: TOKEN,
    })
    await assert.rejects(
      client.getGuildChannelMetadata("200"),
      ChannelMetadataEvidenceError,
    )
  }
})

test("Discord client validates channel metadata input before fetching", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse(channelMetadataPayload())
    },
    token: TOKEN,
  })

  await assert.rejects(
    client.modifyGuildChannelMetadata("200", {}, "Reviewed"),
    /explicit fields/,
  )
  await assert.rejects(
    client.modifyGuildChannelMetadata("200", { topic: " surrounding " }, "Reviewed"),
    /topic is invalid/,
  )
  await assert.rejects(
    client.modifyGuildChannelMetadata(
      "200",
      { defaultAutoArchiveDuration: 120 },
      "Reviewed",
    ),
    /unsupported/,
  )
  await assert.rejects(
    client.modifyGuildChannelMetadata("200", { bitrate: 7_999 }, "Reviewed"),
    /between 8000 and 384000/,
  )
  await assert.rejects(
    client.modifyGuildChannelMetadata("200", { userLimit: 10_001 }, "Reviewed"),
    /between 0 and 10000/,
  )
  await assert.rejects(
    client.modifyGuildChannelMetadata("200", { rtcRegion: " bad" }, "Reviewed"),
    /voice region is invalid/,
  )
  await assert.rejects(
    client.modifyGuildChannelMetadata("200", { videoQualityMode: 3 }, "Reviewed"),
    /video quality mode is unsupported/,
  )
  await assert.rejects(client.getGuildChannelMetadata("invalid"), /positive Discord snowflake/)
  await assert.rejects(client.listGuildVoiceRegions("invalid"), /positive Discord snowflake/)
  assert.equal(requests, 0)
})

test("Discord client suppresses channel metadata content from failures and never retries writes", async () => {
  const privateText = "private channel topic"
  const transportClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      throw new Error(privateText)
    },
    token: TOKEN,
  })
  await assert.rejects(
    transportClient.getGuildChannelMetadata("200"),
    (error: unknown) => {
      assert(error instanceof Error)
      assert.equal(error.message.includes(privateText), false)
      assert.equal(error.cause, undefined)
      return true
    },
  )

  let requests = 0
  const rateLimitedClient = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => {
      requests += 1
      return jsonResponse({
        code: 20_016,
        message: privateText,
        retry_after: 0,
      }, 429)
    },
    maxRetries: 3,
    token: TOKEN,
  })
  await assert.rejects(
    rateLimitedClient.modifyGuildChannelMetadata(
      "200",
      { name: "feedback" },
      "Reviewed",
    ),
    (error: unknown) => {
      assert(error instanceof DiscordApiError)
      assert.equal(error.message.includes(privateText), false)
      return true
    },
  )
  assert.equal(requests, 1)
})

test("Discord broadcast transport emits only canonical exact-role and broadcast mention payloads", async () => {
  const requests: Array<{ body: unknown; method: string; url: string }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ body: JSON.parse(String(init?.body)), method: String(init?.method), url: String(input) })
      return jsonResponse({ id: "300" })
    },
    token: TOKEN,
  })
  await client.createBroadcastMessage("200", {
    audience: { kind: "roles", roleIds: ["10", "2"] },
    content: "<@&2> <@&10>\nReviewed announcement",
    nonce: "role-notice",
  })
  await client.createBroadcastMessage("200", {
    audience: { kind: "everyone" }, content: "@everyone\nReviewed announcement", nonce: "everyone-notice",
  })
  await client.createBroadcastMessage("200", {
    audience: { kind: "here" }, content: "@here\nReviewed announcement", nonce: "here-notice",
  })
  assert.deepEqual(requests, [
    { body: { allowed_mentions: { parse: [], roles: ["2", "10"], replied_user: false }, content: "<@&2> <@&10>\nReviewed announcement", enforce_nonce: true, nonce: "role-notice" }, method: "POST", url: `${API_BASE_URL}/channels/200/messages` },
    { body: { allowed_mentions: { parse: ["everyone"], replied_user: false }, content: "@everyone\nReviewed announcement", enforce_nonce: true, nonce: "everyone-notice" }, method: "POST", url: `${API_BASE_URL}/channels/200/messages` },
    { body: { allowed_mentions: { parse: ["everyone"], replied_user: false }, content: "@here\nReviewed announcement", enforce_nonce: true, nonce: "here-notice" }, method: "POST", url: `${API_BASE_URL}/channels/200/messages` },
  ])
})

test("Discord broadcast transport never retries failed or uncertain publication", async () => {
  for (const outcome of [429, 503, "network"] as const) {
    let requests = 0
    const sleeps: number[] = []
    const client = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => {
        requests += 1
        if (outcome === "network") throw new TypeError("network unavailable")
        return jsonResponse({ code: 20_016, message: "private failure", retry_after: 0 }, outcome)
      },
      maxRetries: 3,
      sleep: async (milliseconds) => { sleeps.push(milliseconds) },
      token: TOKEN,
    })
    await assert.rejects(async () => client.createBroadcastMessage("200", {
      audience: { kind: "everyone" }, content: "@everyone\nReviewed announcement", nonce: "one-shot",
    }, { automaticRateLimitRetry: true } as never))
    assert.equal(requests, 1)
    assert.deepEqual(sleeps, [])
  }
})

test("Discord broadcast transport rejects raw authority and malformed audiences before fetching", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => { requests += 1; return jsonResponse({}) },
    token: TOKEN,
  })
  const safe = { audience: { kind: "roles", roleIds: ["2"] }, content: "<@&2>\nReviewed announcement", nonce: "one-shot" }
  const inputs: unknown[] = [
    null, [], {}, { ...safe, audience: null }, { ...safe, audience: [] },
    { ...safe, audience: { kind: "users", userIds: ["2"] } },
    { ...safe, audience: { kind: "roles", roleIds: [] } },
    { ...safe, audience: { kind: "roles", roleIds: "2" } },
    { ...safe, audience: { kind: "roles", roleIds: ["2", "2"] } },
    { ...safe, audience: { kind: "roles", roleIds: ["0"] } },
    { ...safe, audience: { kind: "roles", roleIds: ["02"] } },
    { ...safe, audience: { kind: "roles", roleIds: [2] } },
    { ...safe, audience: { kind: "roles", roleIds: ["18446744073709551616"] } },
    { ...safe, audience: { kind: "roles", roleIds: ["2"], users: ["3"] } },
    { ...safe, audience: { kind: "everyone", roleIds: ["2"] } },
    { ...safe, audience: { kind: "here", parse: ["users"] } },
    { ...safe, audience: { kind: "roles", roleIds: Array.from({ length: 11 }, (_, index) => String(index + 1)) } },
    ...["allowedMentions", "allowed_mentions", "flags", "reply", "message_reference", "tts", "embeds", "poll", "files"].map((key) => ({ ...safe, [key]: {} })),
  ]
  for (const input of inputs) assert.throws(() => client.createBroadcastMessage("200", input as never), RangeError)
  for (const channelId of ["0", "bad/channel", "", "0200"]) {
    assert.throws(() => client.createBroadcastMessage(channelId, safe as never), RangeError)
  }
  assert.equal(requests, 0)
})

test("Discord broadcast transport enforces its exact prefix and mention-free Unicode body", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => { requests += 1; return jsonResponse({}) },
    token: TOKEN,
  })
  const safe = { audience: { kind: "roles", roleIds: ["10", "2"] }, content: "<@&2> <@&10>\nReviewed announcement", nonce: "one-shot" }
  for (const content of [
    "<@&10> <@&2>\nReviewed announcement", "<@&2>\nReviewed announcement", "<@&2> <@&10> Reviewed announcement",
    " <@&2> <@&10>\nReviewed announcement", "<@&2> <@&10>\r\nReviewed announcement",
    "<@&2> <@&10>\n", "<@&2> <@&10>\n \t\n", "<@&2> <@&10>\n<@123>",
    "<@&2> <@&10>\n<@!123>", "<@&2> <@&10>\n<@&3>", "<@&2> <@&10>\n\\<@123>",
    "<@&2> <@&10>\n`@everyone`", "<@&2> <@&10>\n\\@HERE", "<@&2> <@&10>\n@EvErYoNe",
    "<@&2> <@&10>\n\ud800", "<@&2> <@&10>\n" + "x".repeat(2_000),
  ]) assert.throws(() => client.createBroadcastMessage("200", { ...safe, content } as never), RangeError)
  for (const audience of [{ kind: "everyone" }, { kind: "here" }]) {
    for (const content of ["@Everyone\nNotice", "@here Notice", "@everyone @here\nNotice", "@here\n@everyone", "@everyone\n<@&2>"]) {
      assert.throws(() => client.createBroadcastMessage("200", { ...safe, audience, content } as never), RangeError)
    }
  }
  for (const nonce of [null, undefined, 1, "", " ", "x".repeat(26), "\ud800"]) {
    assert.throws(() => client.createBroadcastMessage("200", { ...safe, nonce } as never), RangeError)
  }
  assert.equal(requests, 0)
})

test("Discord broadcast transport accepts bounded Unicode content and maximum role scope", async () => {
  let sentContent = ""
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (_input, init) => {
      sentContent = JSON.parse(String(init?.body)).content
      return jsonResponse({ id: "300" })
    },
    token: TOKEN,
  })
  const prefix = "<@&1> <@&2> <@&3> <@&4> <@&5> <@&6> <@&7> <@&8> <@&9> <@&10>\n"
  const content = prefix + "✅" + "x".repeat(2_000 - prefix.length - 1)
  await client.createBroadcastMessage("200", {
    audience: { kind: "roles", roleIds: ["10", "9", "8", "7", "6", "5", "4", "3", "2", "1"] },
    content, nonce: "x".repeat(25),
  })
  assert.equal(sentContent, content)
})

test("Discord ordinary message transport retains user-only mention authority", () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => { requests += 1; return jsonResponse({}) },
    token: TOKEN,
  })
  for (const allowedMentions of [
    { parse: ["roles"], replied_user: false },
    { parse: ["everyone"], replied_user: false },
    { parse: [], roles: ["2"], replied_user: false },
    { users: ["3"], roles: ["2"], replied_user: false },
  ]) {
    assert.throws(() => client.createMessage("200", { allowedMentions, content: "@everyone <@&2>", nonce: "one-shot" } as never), RangeError)
  }
  assert.equal(requests, 0)
})

function directoryMemberPayload(userId: string, overrides: Record<string, unknown> = {}) {
  return { id: "200", user_id: userId, join_timestamp: "2026-11-17T00:00:00.000Z", flags: 0, ...overrides }
}

test("Discord thread directory fixes paginated hydration and discards complete embedded profiles", async () => {
  const requests: Array<{ method: string; url: string }> = []
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input, init) => {
      requests.push({ method: String(init?.method), url: String(input) })
      return jsonResponse([
        directoryMemberPayload("9", { member: { nick: "private-nickname", roles: ["700"], user: { id: "9", username: "private-profile", avatar: "private-avatar" } } }),
        directoryMemberPayload("10", { flags: 4, future_member_field: { private: "discard-me" } }),
      ])
    },
    token: TOKEN,
  })
  const page = await client.listThreadMemberDirectory("200", { afterUserId: "8", limit: 2 })
  assert.deepEqual(requests, [{ method: "GET", url: `${API_BASE_URL}/channels/200/thread-members?with_member=true&after=8&limit=2` }])
  assert.deepEqual(page, {
    members: [
      { threadId: "200", userId: "9", joinedAt: "2026-11-17T00:00:00.000Z", flags: 0, unknownFieldCount: 0 },
      { threadId: "200", userId: "10", joinedAt: "2026-11-17T00:00:00.000Z", flags: 4, unknownFieldCount: 1 },
    ],
    embeddedMembersDiscarded: 1,
    nextAfterUserId: "10",
    pagination: "page-observation-not-snapshot",
  })
  assert.doesNotMatch(JSON.stringify(page), /private|discard-me|avatar|nickname|username|700/u)
})

test("Discord thread directory defaults to bounded pages and retains a cursor on a short page", async () => {
  const urls: string[] = []
  let response: unknown = [directoryMemberPayload("9")]
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async (input) => { urls.push(String(input)); return jsonResponse(response) },
    token: TOKEN,
  })
  const short = await client.listThreadMemberDirectory("200")
  assert.equal(urls[0], `${API_BASE_URL}/channels/200/thread-members?with_member=true&limit=25`)
  assert.equal(short.nextAfterUserId, "9")
  assert.equal(short.embeddedMembersDiscarded, 0)
  response = []
  const empty = await client.listThreadMemberDirectory("200", { afterUserId: "9", limit: 100 })
  assert.equal(empty.nextAfterUserId, null)
  assert.deepEqual(empty.members, [])
  assert.equal(empty.pagination, "page-observation-not-snapshot")
})

test("Discord thread directory rejects invalid bounds, cursors and query overrides before fetching", async () => {
  let requests = 0
  const client = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => { requests += 1; return jsonResponse([]) },
    token: TOKEN,
  })
  for (const threadId of ["0", "0200", "bad/thread", "18446744073709551616"]) {
    await assert.rejects(async () => client.listThreadMemberDirectory(threadId), RangeError)
  }
  for (const options of [
    null, [], { limit: 0 }, { limit: 101 }, { limit: 1.5 }, { limit: "25" },
    { afterUserId: "0" }, { afterUserId: "08" }, { afterUserId: 8 }, { afterUserId: "18446744073709551616" },
    { with_member: false }, { withMember: false }, { body: {} }, { maxResponseBytes: Number.MAX_SAFE_INTEGER },
  ]) await assert.rejects(async () => client.listThreadMemberDirectory("200", options as never), RangeError)
  assert.equal(requests, 0)
})

test("Discord thread directory rejects wrong or malformed REST row evidence and ordered-page violations", async () => {
  const rows: unknown[] = [
    null, {}, { members: [] }, [null], Array(1),
    [directoryMemberPayload("9", { id: "201" })],
    [directoryMemberPayload("9", { id: undefined })],
    [directoryMemberPayload("9", { user_id: undefined })],
    [directoryMemberPayload("0")], [directoryMemberPayload("09")],
    [directoryMemberPayload("18446744073709551616")],
    [directoryMemberPayload("9", { join_timestamp: undefined })],
    [directoryMemberPayload("9", { join_timestamp: "not-a-time" })],
    [directoryMemberPayload("9", { join_timestamp: "2026-11-17" })],
    [directoryMemberPayload("9", { flags: undefined })],
    [directoryMemberPayload("9", { flags: -1 })], [directoryMemberPayload("9", { flags: 0.5 })],
    [directoryMemberPayload("9", { flags: Number.MAX_SAFE_INTEGER + 1 })],
    [directoryMemberPayload("9", { member: null })],
    [directoryMemberPayload("9", { member: [] })],
    [directoryMemberPayload("9", { member: { user: { id: "10", username: "private" } } })],
    [directoryMemberPayload("9", { member: { user: null } })],
    [directoryMemberPayload("9", { member: {} })],
    [directoryMemberPayload("9"), directoryMemberPayload("9")],
    [directoryMemberPayload("10"), directoryMemberPayload("9")],
    [directoryMemberPayload("8")],
  ]
  for (const response of rows) {
    const client = new DiscordClient({ apiBaseUrl: API_BASE_URL, fetchImplementation: async () => jsonResponse(response), token: TOKEN })
    await assert.rejects(async () => client.listThreadMemberDirectory("200", { afterUserId: "8", limit: 2 }), ThreadGovernanceEvidenceError)
  }
  const overflow = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse([directoryMemberPayload("9"), directoryMemberPayload("10")]),
    token: TOKEN,
  })
  await assert.rejects(async () => overflow.listThreadMemberDirectory("200", { limit: 1 }), ThreadGovernanceEvidenceError)
})

test("Discord thread directory bounds raw hydrated responses and sanitizes unavailable API failures", async () => {
  const oversized = new DiscordClient({
    apiBaseUrl: API_BASE_URL,
    fetchImplementation: async () => jsonResponse([directoryMemberPayload("9", { member: { user: { id: "9", username: "private" }, private_profile: "x".repeat(1_048_576) } })]),
    token: TOKEN,
  })
  await assert.rejects(async () => oversized.listThreadMemberDirectory("200"), /response bound/u)
  for (const status of [403, 404]) {
    const unavailable = new DiscordClient({
      apiBaseUrl: API_BASE_URL,
      fetchImplementation: async () => jsonResponse({ code: 50_001, message: "private-membership-names" }, status),
      token: TOKEN,
    })
    await assert.rejects(async () => unavailable.listThreadMemberDirectory("200"), (error: unknown) => {
      assert.ok(error instanceof DiscordApiError)
      assert.equal(error.status, status)
      assert.doesNotMatch(error.message, /private-membership-names/u)
      return true
    })
  }
})

test("Discord metadata retains explicit forum posting evidence and emits exact named wire settings", async () => {
  for (const type of [15, 16]) {
    const requests: unknown[] = []
    const client = new DiscordClient({ apiBaseUrl: API_BASE_URL, token: TOKEN,
      fetchImplementation: async (_url, init) => {
        requests.push(init?.body ? JSON.parse(String(init.body)) : null)
        return jsonResponse(channelMetadataPayload({ type, flags: 2 ** 40 + 16, default_tag_setting: "match_some",
          available_tags: [{ id: "300", name: "Private tag", moderated: false, emoji_id: null, emoji_name: null }] }))
      } })
    const result = await client.modifyGuildChannelMetadata("200", { flags: 2 ** 40 + 16, defaultTagSetting: "match_some" } as never, "Reviewed posting policy")
    assert.equal(result.flags, 2 ** 40 + 16)
    assert.equal(result.defaultTagSetting, "match_some")
    assert.deepEqual(result.availableTags?.map(({ id, moderated }) => ({ id, moderated })), [{ id: "300", moderated: false }])
    assert.deepEqual(requests, [{ flags: 2 ** 40 + 16, default_tag_setting: "match_some" }])
  }
})

test("Discord metadata preserves absent posting evidence and rejects malformed explicit settings", async () => {
  const absent = new DiscordClient({ apiBaseUrl: API_BASE_URL, token: TOKEN,
    fetchImplementation: async () => jsonResponse(channelMetadataPayload()) })
  const metadata = await absent.getGuildChannelMetadata("200")
  for (const key of ["flags", "defaultTagSetting", "availableTags"]) assert.equal(Object.hasOwn(metadata, key), false)
  for (const extra of [{ flags: null }, { flags: -1 }, { flags: Number.MAX_SAFE_INTEGER + 1 }, { default_tag_setting: 0 },
    { default_tag_setting: "all" }, { available_tags: null }, { available_tags: [{ id: "300", name: "Private", moderated: "false" }] },
    { available_tags: [{ id: "300", name: "A", moderated: false, emoji_id: null, emoji_name: null }, { id: "300", name: "B", moderated: false, emoji_id: null, emoji_name: null }] }]) {
    const client = new DiscordClient({ apiBaseUrl: API_BASE_URL, token: TOKEN,
      fetchImplementation: async () => jsonResponse(channelMetadataPayload(extra)) })
    await assert.rejects(() => client.getGuildChannelMetadata("200"))
  }
})

test("Discord poll custom emoji transport emits ID-only selectors and rejects raw metadata", async () => {
  const bodies: Record<string, unknown>[] = []
  const client = new DiscordClient({ apiBaseUrl: API_BASE_URL, token: TOKEN,
    fetchImplementation: async (_url, init) => { bodies.push(JSON.parse(String(init?.body))); return jsonResponse({ id: "300", channel_id: "200" }) } })
  const valid = { allowMultiselect: false, answers: [{ text: "Custom", customEmojiId: "123" }, { text: "Unicode", emoji: "👍" }, { text: "Plain" }],
    durationHours: 24, nonce: "custom-poll-nonce", question: "Which?" }
  await client.createPoll("200", valid)
  assert.deepEqual((bodies[0]?.poll as { answers: unknown[] }).answers, [
    { poll_media: { text: "Custom", emoji: { id: "123" } } },
    { poll_media: { text: "Unicode", emoji: { name: "👍" } } },
    { poll_media: { text: "Plain" } },
  ])
  for (const invalid of [
    { ...valid, questionEmoji: "👍" },
    { ...valid, answers: [{ text: "Custom", customEmojiId: "123", emoji: "👍" }, { text: "Plain" }] },
    ...[null, undefined, "0", "00123", "name", "<:name:123>"].map((customEmojiId) => ({ ...valid, answers: [{ text: "Custom", customEmojiId }, { text: "Plain" }] })),
    { ...valid, answers: [{ text: "Custom", customEmojiId: "123", animated: true }, { text: "Plain" }] },
    { ...valid, answers: new Array(2) },
  ]) assert.throws(() => client.createPoll("200", invalid as never))
  assert.equal(bodies.length, 1)
})

function guildBotProfileMemberPayload(overrides: Record<string, unknown> = {}) {
  return { avatar: null, banner: null, communication_disabled_until: null, flags: 0, joined_at: "2026-01-01T00:00:00Z",
    nick: "private guild nickname", pending: false, premium_since: null, roles: ["300"], mute: false, deaf: false,
    user: { id: "200", bot: true, username: "private profile" }, ...overrides }
}

test("Discord guild bot profile transport uses exact self PATCH and bounded bot GET with stable private witness", async () => {
  const calls: { method: string | undefined; url: string; body: unknown; reason: string | null }[] = []
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (input, init) => {
    calls.push({ method: init?.method, url: String(input), body: init?.body ? JSON.parse(init.body as string) : null,
      reason: new Headers(init?.headers).get("X-Audit-Log-Reason") })
    return jsonResponse(guildBotProfileMemberPayload())
  } })
  const before = await client.getGuildBotProfile("100", "200")
  const response = await client.modifyCurrentGuildBotProfile("100", "200", { avatar: { kind: "clear" } }, "Reviewed / guild override")
  const after = await client.getGuildBotProfile("100", "200")
  assert.deepEqual(before, response)
  assert.deepEqual(after, response)
  assert.deepEqual(calls, [
    { method: "GET", url: "https://discord.com/api/v10/guilds/100/members/200", body: null, reason: null },
    { method: "PATCH", url: "https://discord.com/api/v10/guilds/100/members/@me", body: { avatar: null }, reason: "Reviewed%20%2F%20guild%20override" },
    { method: "GET", url: "https://discord.com/api/v10/guilds/100/members/200", body: null, reason: null },
  ])
  assert.equal(JSON.stringify(before).includes("private"), false)
  const other = new DiscordClient({ token: TOKEN, fetchImplementation: async () => jsonResponse(guildBotProfileMemberPayload()) })
  assert.notEqual((await other.getGuildBotProfile("100", "200")).memberPreservationDigest, before.memberPreservationDigest)
})

test("Discord guild bot profile transport rejects invalid IDs and broader profile selectors before HTTP", async () => {
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse(guildBotProfileMemberPayload()) } })
  for (const id of ["0", "01", "18446744073709551616", "invalid"]) {
    await assert.rejects(client.getGuildBotProfile(id, "200"), RangeError)
    await assert.rejects(client.getGuildBotProfile("100", id), RangeError)
    await assert.rejects(client.modifyCurrentGuildBotProfile(id, "200", { avatar: { kind: "clear" } }, "Reviewed"), RangeError)
    await assert.rejects(client.modifyCurrentGuildBotProfile("100", id, { avatar: { kind: "clear" } }, "Reviewed"), RangeError)
  }
  for (const input of [{}, { avatar: undefined }, { nick: null }, { bio: "private" }, { username: "private" }, { avatar: "data:private" }]) {
    await assert.rejects(client.modifyCurrentGuildBotProfile("100", "200", input as never, "Reviewed"), RangeError)
  }
  assert.equal(calls, 0)
})

test("Discord guild bot profile transport bounds both responses and strictly projects malformed evidence", async () => {
  assert.equal(DISCORD_LIMITS.guildBotProfileResponseBytes, 65_536)
  for (const operation of ["get", "patch"]) for (const body of ["{", "null", "[]", JSON.stringify({ user: { id: "200", bot: true } }), "x".repeat(65_537)]) {
    const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => new Response(body, { status: 200 }) })
    await assert.rejects(operation === "get" ? client.getGuildBotProfile("100", "200") : client.modifyCurrentGuildBotProfile("100", "200", { banner: { kind: "clear" } }, "Reviewed"), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.cause, undefined)
      assert.equal(error.message.includes(body.slice(0, 100)), false)
      return true
    })
  }
})

test("Discord guild bot profile transport redacts HTTP network and cancellation failures without mutation retry", async () => {
  const privateText = "private guild image failure"
  for (const operation of ["get", "patch"]) for (const status of [403, 408, 429, null, "cancel"] as const) {
    let calls = 0
    const controller = new AbortController()
    if (status === "cancel") controller.abort(new Error(privateText))
    const client = new DiscordClient({ token: TOKEN, maxRetries: operation === "patch" ? 3 : 0, sleep: async () => assert.fail("Unexpected mutation retry"), fetchImplementation: async (_input, init) => {
      calls += 1
      if (status === "cancel") { assert.equal(init?.signal?.aborted, true); init?.signal?.throwIfAborted() }
      if (status === null) throw new Error(privateText)
      return jsonResponse({ message: privateText, retry_after: 0.001 }, status as number)
    } })
    await assert.rejects(operation === "get" ? client.getGuildBotProfile("100", "200", { signal: controller.signal }) : client.modifyCurrentGuildBotProfile("100", "200", { avatar: { kind: "clear" } }, privateText, { signal: controller.signal }), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.cause, undefined)
      assert.equal(error.message.includes(privateText), false)
      assert.equal(error.message.includes(TOKEN), false)
      assert.match(error.message, operation === "get" ? /\/guilds\/\{guild.id\}\/members\/\{user.id\}/u : /\/guilds\/\{guild.id\}\/members\/@me/u)
      return true
    })
    assert.equal(calls, 1)
  }
})

test("Discord preferred guild locale uses canonical literals and one sparse fixed-origin PATCH", async () => {
  assert.equal(GUILD_SETTINGS_FIELDS.filter((field) => field === "preferredLocale").length, 1)
  assert.equal((DISCORD_LOCALES as readonly string[]).includes("ar"), false)
  assert.equal((DISCORD_LOCALES as readonly string[]).includes("he"), false)
  const calls: unknown[] = []
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (input, init) => {
    const body = JSON.parse(init?.body as string)
    assert.equal(String(input), "https://discord.com/api/v10/guilds/100")
    assert.equal(init?.method, "PATCH")
    assert.equal(new Headers(init?.headers).get("X-Audit-Log-Reason"), "Reviewed%20%2F%20locale")
    calls.push(body)
    return jsonResponse({ id: "100", name: "Private guild", preferred_locale: body.preferred_locale })
  } })
  for (const preferredLocale of DISCORD_LOCALES) {
    const response = await client.modifyGuildSettings("100", { preferredLocale }, "Reviewed / locale")
    assert.deepEqual(calls.at(-1), { preferred_locale: preferredLocale })
    assert.equal(response.preferred_locale, preferredLocale)
  }
  await client.modifyGuildSettings("100", { preferredLocale: "fr", verificationLevel: 2 }, "Reviewed / locale")
  assert.deepEqual(calls.at(-1), { preferred_locale: "fr", verification_level: 2 })
  await client.modifyGuildSettings("100", { verificationLevel: 2 }, "Reviewed / locale")
  assert.deepEqual(calls.at(-1), { verification_level: 2 })
})

test("Discord preferred guild locale rejects reset aliases missing values and raw expansion before HTTP", async () => {
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse({}) } })
  for (const preferredLocale of [null, undefined, "", "fr ", " en-US", "en_US", "en-us", "EN-US", "en", "ar", "he", "unknown", 1, false, {}, []]) {
    await assert.rejects(client.modifyGuildSettings("100", { preferredLocale } as never, "Reviewed"), RangeError)
  }
  for (const extra of [{ features: ["COMMUNITY"] }, { icon: "data:private" }, { banner: null }, { preferred_locale: "fr" }, { future: true }]) {
    await assert.rejects(client.modifyGuildSettings("100", { preferredLocale: "fr", ...extra } as never, "Reviewed"), RangeError)
  }
  assert.equal(calls, 0)
})

test("Discord raw guild locale keeps observed null missing and unsupported strings without defaulting", async () => {
  for (const fields of [{}, { preferred_locale: null }, { preferred_locale: "fr" }, { preferred_locale: "not-supported" }]) {
    const raw = { id: "100", name: "Private guild", ...fields }
    const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => jsonResponse(raw) })
    const response = await client.getGuild("100")
    assert.deepEqual(response, raw)
    assert.equal(Object.hasOwn(response, "preferred_locale"), Object.hasOwn(fields, "preferred_locale"))
  }
})

test("Discord preferred guild locale dispatches once for refusal ambiguity server and transport failures without causes", async () => {
  for (const status of [403, 408, 429, 503, null]) {
    let calls = 0
    let sleeps = 0
    const client = new DiscordClient({ token: TOKEN, maxRetries: 3, sleep: async () => { sleeps += 1 }, fetchImplementation: async () => {
      calls += 1
      if (status === null) throw new Error("private underlying failure", { cause: new Error("private nested cause") })
      return jsonResponse({ message: "private refusal", retry_after: 0.001 }, status)
    } })
    await assert.rejects(client.modifyGuildSettings("100", { preferredLocale: "fr" }, "Reviewed"), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.cause, undefined)
      if (status !== null) { assert.ok(error instanceof DiscordApiError); assert.equal(error.status, status) }
      return true
    })
    assert.equal(calls, 1)
    assert.equal(sleeps, 0)
  }
})

function rawGuildMediaFixture() {
  return { id: "100", owner_id: "200", name: "Private server media name", description: "Private server description",
    icon: null, banner: null, splash: null, discovery_splash: null,
    features: ["BANNER", "DISCOVERABLE", "INVITE_SPLASH"], preferred_locale: "en-US" }
}

test("Discord server media uses bounded projected GET and sparse fixed-origin PATCH", async () => {
  const raw = rawGuildMediaFixture()
  const requests: Array<{ url: string; method: string; body: unknown; reason: string | null }> = []
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async (input, init) => {
    const body = init?.body ? JSON.parse(init.body as string) : null
    requests.push({ url: String(input), method: init?.method ?? "GET", body, reason: new Headers(init?.headers).get("X-Audit-Log-Reason") })
    return jsonResponse({ ...raw, ...(body?.icon ? { icon: "a".repeat(32) } : {}) })
  } })
  const before = await client.getGuildMedia("100")
  const after = await client.modifyGuildMedia("100", {
    icon: { kind: "image", bytes: roleIconPng(), format: "png" }, banner: { kind: "clear" },
  }, "Reviewed / media")
  assert.deepEqual(requests.map(({ url, method }) => ({ url, method })), [
    { url: "https://discord.com/api/v10/guilds/100", method: "GET" },
    { url: "https://discord.com/api/v10/guilds/100", method: "PATCH" },
  ])
  assert.equal(requests[0]?.body, null)
  assert.deepEqual(requests[1]?.body, { icon: `data:image/png;base64,${Buffer.from(roleIconPng()).toString("base64")}`, banner: null })
  assert.equal(requests[1]?.reason, "Reviewed%20%2F%20media")
  assert.equal(after.guildId, "100")
  assert.equal(after.guildPreservationDigest, before.guildPreservationDigest)
  assert.deepEqual(after.media.icon, { observed: true, hash: "a".repeat(32) })
  assert.doesNotMatch(JSON.stringify([before, after]), /Private server|description|preferred_locale|en-US/u)
})

test("Discord server media rejects invalid selectors and aliases before HTTP", async () => {
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse(rawGuildMediaFixture()) } })
  for (const input of [{}, { icon: undefined }, { icon: null }, { icon: { kind: "clear", extra: true } },
    { icon: { kind: "image", bytes: new Uint8Array(), format: "png" } }, { name: "private" },
    { icon: { kind: "image", bytes: roleIconPng(), format: "gif" } }, { banner: "data:image/png;base64,private" }]) {
    await assert.rejects(() => client.modifyGuildMedia("100", input as never, "Reviewed"))
  }
  await assert.rejects(() => client.getGuildMedia("0100"), RangeError)
  await assert.rejects(() => client.modifyGuildMedia("0100", { icon: { kind: "clear" } }, "Reviewed"), RangeError)
  assert.equal(calls, 0)
})

test("Discord server media projects each response with a private client-bound preservation witness", async () => {
  const raw = rawGuildMediaFixture()
  const first = new DiscordClient({ token: TOKEN, fetchImplementation: async () => jsonResponse(raw) })
  const second = new DiscordClient({ token: TOKEN, fetchImplementation: async () => jsonResponse(raw) })
  const before = await first.getGuildMedia("100")
  assert.equal(before.guildPreservationDigest, (await first.getGuildMedia("100")).guildPreservationDigest)
  assert.notEqual(before.guildPreservationDigest, (await second.getGuildMedia("100")).guildPreservationDigest)
  raw.description = "Private changed description"
  assert.notEqual(before.guildPreservationDigest, (await first.getGuildMedia("100")).guildPreservationDigest)
})

test("Discord server media never retries ambiguous writes and keeps failures private", async () => {
  for (const status of [403, 408, 429, 503, null]) {
    let calls = 0
    const client = new DiscordClient({ token: TOKEN, maxRetries: 3, fetchImplementation: async () => {
      calls += 1
      if (status === null) throw new Error("private server media transport", { cause: new Error("private nested cause") })
      return jsonResponse({ message: "private server refusal", retry_after: 0.001 }, status)
    } })
    await assert.rejects(() => client.modifyGuildMedia("100", { icon: { kind: "clear" } }, "Reviewed"), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.cause, undefined)
      assert.doesNotMatch(error.message, /private server|private nested/u)
      return true
    })
    assert.equal(calls, 1)
  }
  const oversized = new DiscordClient({ token: TOKEN, fetchImplementation: async () => jsonResponse({
    ...rawGuildMediaFixture(), padding: "x".repeat(1_048_576),
  }) })
  await assert.rejects(() => oversized.getGuildMedia("100"))
})

test("Discord client reads exact application-command definitions without localization query or private diagnostics", async () => {
  const requests: Array<{ method: string; url: string }> = []
  const observations: RecordedObservation[] = []
  const client = new DiscordClient({ apiBaseUrl: API_BASE_URL, token: TOKEN,
    observer: recordingObserver(observations), fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method ?? "GET", url: String(input) })
      return jsonResponse({ id: "300" })
    },
  })
  await client.getGlobalApplicationCommand("100", "300")
  await client.getGuildApplicationCommand("100", "200", "300")
  assert.deepEqual(requests, [
    { method: "GET", url: `${API_BASE_URL}/applications/100/commands/300` },
    { method: "GET", url: `${API_BASE_URL}/applications/100/guilds/200/commands/300` },
  ])
  assert.deepEqual(observations.map(({ operation }) => operation), ["get_global_application_command", "get_guild_application_command"])
  assert.equal(JSON.stringify(observations).includes("300"), false)

  let calls = 0
  const invalid = new DiscordClient({ apiBaseUrl: API_BASE_URL, token: TOKEN, fetchImplementation: async () => { calls += 1; return jsonResponse({}) } })
  for (const id of ["0", "01", "invalid", "18446744073709551616"]) {
    assert.throws(() => invalid.getGlobalApplicationCommand("100", id), RangeError)
    assert.throws(() => invalid.getGuildApplicationCommand("100", id, "300"), RangeError)
  }
  assert.equal(calls, 0)
  const marker = "private-exact-command-content"
  const failed = new DiscordClient({ apiBaseUrl: API_BASE_URL, token: TOKEN, fetchImplementation: async () => { throw new Error(marker) } })
  await assert.rejects(failed.getGlobalApplicationCommand("100", "300"), (error: unknown) => error instanceof Error && error.cause === undefined && !error.message.includes(marker))
  const oversized = new DiscordClient({ apiBaseUrl: API_BASE_URL, token: TOKEN, fetchImplementation: async () => new Response("x".repeat(DISCORD_LIMITS.applicationCommandInventoryResponseBytes + 1)) })
  await assert.rejects(oversized.getGuildApplicationCommand("100", "200", "300"), /exceeded its local response bound/)
})

test("Discord positioned guild channel creation uses exact raw position and sensitive one-shot routes", async () => {
  const requests: Array<{
    url: string
    body: Record<string, unknown>
    init: RequestInit | undefined
  }> = []
  const observations: RecordedObservation[] = []
  const client = new DiscordClient({
    token: TOKEN,
    observer: recordingObserver(observations),
    fetchImplementation: async (url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      requests.push({ url: String(url), body, init })
      return jsonResponse({
        id: "200",
        guild_id: "100",
        type: body.type,
        position: body.position,
      })
    },
  })
  for (const type of [0, 2, 4, 5, 13, 15, 16]) {
    const position = type === 0 ? 0 : 2_147_483_647
    const response = await client.createGuildChannel(
      "100",
      { name: "Reviewed", type, position },
      "Reviewed position",
    )
    assert.equal(response.position, position)
    assert.deepEqual(requests.at(-1)?.body, {
      name: "Reviewed",
      type,
      position,
    })
    assert.equal(
      observations.at(-1)?.operation,
      "create_positioned_guild_channel",
    )
    assert.equal(requests.at(-1)?.init?.redirect, "error")
    assert.equal(
      requests.at(-1)?.url,
      "https://discord.com/api/v10/guilds/100/channels",
    )
  }
  await client.createGuildChannel(
    "100",
    { name: "Legacy", type: 0 },
    "Reviewed",
  )
  assert.equal(Object.hasOwn(requests.at(-1)!.body, "position"), false)
  assert.equal(observations.at(-1)?.operation, "create_guild_channel")
})

test("Discord positioned creation rejects absent-value aliases and unsafe graphs without invoking caller traps", () => {
  let calls = 0,
    reads = 0,
    traps = 0
  const client = new DiscordClient({
    token: TOKEN,
    fetchImplementation: async () => {
      calls++
      return jsonResponse({})
    },
  })
  const input = { name: "Reviewed", type: 0, position: 1 }
  for (const position of [
    undefined,
    null,
    -1,
    1.5,
    "1",
    NaN,
    Infinity,
    2_147_483_648,
  ])
    assert.throws(
      () =>
        client.createGuildChannel(
          "100",
          { ...input, position } as never,
          "Reviewed",
        ),
      RangeError,
    )
  const proxy = new Proxy(input, {
    get() {
      traps++
      throw Error("private proxy trap")
    },
    getPrototypeOf() {
      traps++
      throw Error("private proxy trap")
    },
    ownKeys() {
      traps++
      throw Error("private proxy trap")
    },
    getOwnPropertyDescriptor() {
      traps++
      throw Error("private proxy trap")
    },
  })
  const getter = Object.defineProperty({ ...input }, "name", {
    enumerable: true,
    get() {
      reads++
      return "changed"
    },
  })
  const nested = {
    ...input,
    permissionOverwrites: [
      Object.defineProperty(
        { id: "300", type: 0 as const, allow: "0", deny: "0" },
        "allow",
        {
          enumerable: true,
          get() {
            reads++
            return "0"
          },
        },
      ),
    ],
  }
  for (const value of [
    proxy,
    getter,
    nested,
    { ...input, permissionOverwrites: new Array(1) },
    {
      ...input,
      toJSON() {
        return input
      },
    },
    Object.assign(Object.create({ extra: true }), input),
  ])
    assert.throws(
      () => client.createGuildChannel("100", value as never, "Reviewed"),
      RangeError,
    )
  for (const guildId of ["0100", "0", "18446744073709551616"])
    assert.throws(
      () => client.createGuildChannel(guildId, input, "Reviewed"),
      RangeError,
    )
  assert.equal(reads, 0)
  assert.equal(traps, 0)
  assert.equal(calls, 0)
})

test("Discord positioned channel requests capture complete nested input and the original signal", async () => {
  let calls = 0,
    reads = 0,
    traps = 0
  let wire: Record<string, unknown> | undefined
  const abort = new AbortController()
  const options: { signal?: AbortSignal } = { signal: abort.signal }
  const input = {
    name: "Reviewed forum",
    type: 15,
    position: 0,
    parentId: "200",
    availableTags: [
      {
        emojiId: null,
        emojiName: "📌",
        moderated: false,
        name: "Reviewed tag",
      },
    ],
    defaultReactionEmoji: { emojiId: null, emojiName: "📌" },
    permissionOverwrites: [
      { id: "300", type: 0 as const, allow: "1024", deny: "0" },
    ],
  }
  const client = new DiscordClient({
    token: TOKEN,
    fetchImplementation: async (_url, init) => {
      calls++
      wire = JSON.parse(String(init?.body))
      input.name = "Changed"
      input.availableTags[0]!.name = "Changed tag"
      input.permissionOverwrites[0]!.allow = "2048"
      delete options.signal
      abort.abort(new Error("private original abort"))
      assert.equal(init?.signal?.aborted, true)
      throw init!.signal!.reason
    },
  })
  await assert.rejects(
    client.createGuildChannel("100", input, "Reviewed", options),
    (error: unknown) =>
      error instanceof Error &&
      !error.message.includes("private original abort") &&
      !("cause" in error),
  )
  assert.equal(wire?.name, "Reviewed forum")
  assert.equal(
    (wire?.available_tags as { name: string }[])[0]?.name,
    "Reviewed tag",
  )
  assert.equal(
    (wire?.permission_overwrites as { allow: string }[])[0]?.allow,
    "1024",
  )
  const invalidOptions = Object.defineProperty({}, "signal", {
    enumerable: true,
    get() {
      reads++
      return abort.signal
    },
  })
  const proxyOptions = new Proxy(
    {},
    {
      ownKeys() {
        traps++
        return []
      },
      getPrototypeOf() {
        traps++
        return Object.prototype
      },
    },
  )
  const proxySignal = new Proxy(abort.signal, {
    get() {
      traps++
      return null
    },
    getPrototypeOf() {
      traps++
      return AbortSignal.prototype
    },
  })
  for (const value of [
    invalidOptions,
    proxyOptions,
    { signal: proxySignal },
    { signal: undefined },
    { signal: Object.create(AbortSignal.prototype) },
  ]) {
    assert.throws(
      () =>
        client.createGuildChannel(
          "100",
          { name: "Reviewed", type: 0, position: 1 },
          "Reviewed",
          value as never,
        ),
      RangeError,
    )
  }
  assert.equal(reads, 0)
  assert.equal(traps, 0)
  assert.equal(calls, 1)
})

test("Discord positioned channel create supports existing internal fields without accepting alias IDs", async () => {
  const client = new DiscordClient({
    token: TOKEN,
    fetchImplementation: async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      assert.deepEqual(body, {
        name: "Reviewed",
        type: 15,
        position: 2,
        available_tags: [
          { name: "Tag", moderated: false, emoji_id: "501", emoji_name: null },
        ],
        default_reaction_emoji: { emoji_id: "501", emoji_name: null },
        default_sort_order: null,
        default_tag_setting: "match_all",
        default_thread_rate_limit_per_user: 3,
        flags: 16,
        parent_id: "200",
        permission_overwrites: [
          { id: "300", type: 0 as const, allow: "1024", deny: "0" },
        ],
      })
      return jsonResponse({ id: "201" })
    },
  })
  const base = {
    name: "Reviewed",
    type: 15,
    position: 2,
    availableTags: [
      { name: "Tag", moderated: false, emojiId: "501", emojiName: null },
    ],
    defaultReactionEmoji: { emojiId: "501", emojiName: null },
    defaultSortOrder: null,
    defaultTagSetting: "match_all" as const,
    defaultThreadRateLimitPerUser: 3,
    flags: 16,
    parentId: "200",
    permissionOverwrites: [
      { id: "300", type: 0 as const, allow: "1024", deny: "0" },
    ],
  }
  await client.createGuildChannel("100", base, "Reviewed")
  for (const changed of [
    { parentId: "0200" },
    { availableTags: [{ ...base.availableTags[0]!, emojiId: "0501" }] },
    { defaultReactionEmoji: { emojiId: "0501", emojiName: null } },
    {
      permissionOverwrites: [{ ...base.permissionOverwrites[0]!, id: "0300" }],
    },
  ]) {
    assert.throws(
      () =>
        client.createGuildChannel("100", { ...base, ...changed }, "Reviewed"),
      RangeError,
    )
  }
})

test("Discord creation-specific readers preserve raw fields and use exact private finite routes", async () => {
  const rows = [
    {
      id: "200",
      type: 0,
      guild_id: "100",
      parent_id: null,
      position: 0,
      unknown_field: { value: "untrusted" },
    },
    { id: "201", type: 14, position: 0 },
  ]
  const observations: RecordedObservation[] = []
  const calls: {
    url: string
    method: string
    redirect: RequestInit["redirect"]
  }[] = []
  const client = new DiscordClient({
    token: TOKEN,
    observer: recordingObserver(observations),
    fetchImplementation: async (url, init) => {
      calls.push({
        url: String(url),
        method: String(init?.method),
        redirect: init?.redirect,
      })
      return jsonResponse(String(url).includes("/guilds/") ? rows : rows[1])
    },
  })
  assert.deepEqual(await client.getGuildChannelCreationInventory("100"), rows)
  const exact = await client.getCreatedGuildChannel("201")
  assert.deepEqual(exact, rows[1])
  assert.equal(Object.hasOwn(exact, "parent_id"), false)
  assert.deepEqual(calls, [
    {
      url: "https://discord.com/api/v10/guilds/100/channels",
      method: "GET",
      redirect: "error",
    },
    {
      url: "https://discord.com/api/v10/channels/201",
      method: "GET",
      redirect: "error",
    },
  ])
  assert.deepEqual(
    observations.map((item) => item.operation),
    ["get_guild_channel_creation_inventory", "get_created_guild_channel"],
  )
  for (const id of ["0", "0100", "18446744073709551616", "invalid"]) {
    await assert.rejects(
      client.getGuildChannelCreationInventory(id),
      RangeError,
    )
    await assert.rejects(client.getCreatedGuildChannel(id), RangeError)
  }
  assert.equal(calls.length, 2)
})

test("Discord positioned creation and reads enforce UTF-8 accepted response caps and reject malformed read shapes", async () => {
  let text = ""
  let calls = 0
  const client = new DiscordClient({
    token: TOKEN,
    maxRetries: 3,
    fetchImplementation: async () => {
      calls++
      return new Response(text)
    },
  })
  const operations = [
    {
      cap: GUILD_CHANNEL_CREATION_RESPONSE_LIMITS.channelBytes,
      invoke: () =>
        client.createGuildChannel(
          "100",
          { name: "Reviewed", type: 0, position: 1 },
          "Reviewed",
        ),
    },
    {
      cap: GUILD_CHANNEL_CREATION_RESPONSE_LIMITS.channelBytes,
      invoke: () => client.getCreatedGuildChannel("200"),
    },
    {
      cap: GUILD_CHANNEL_CREATION_RESPONSE_LIMITS.inventoryBytes,
      invoke: () => client.getGuildChannelCreationInventory("100"),
    },
  ]
  for (const [index, operation] of operations.entries()) {
    const prefix = index === 2 ? '[{"pad":"' : '{"pad":"'
    const suffix = index === 2 ? '"}]' : '"}'
    text =
      prefix +
      "a".repeat(operation.cap - prefix.length - suffix.length - 2) +
      "é" +
      suffix
    await operation.invoke()
    text += " "
    await assert.rejects(operation.invoke, /exceeded its local response bound/)
  }
  for (const value of [
    null,
    {},
    [null],
    new Array(DISCORD_LIMITS.guildChannels + 1).fill({}),
  ]) {
    text = JSON.stringify(value)
    await assert.rejects(
      client.getGuildChannelCreationInventory("100"),
      ChannelMetadataEvidenceError,
    )
  }
  for (const value of [null, [], "untrusted"]) {
    text = JSON.stringify(value)
    await assert.rejects(
      client.getCreatedGuildChannel("200"),
      ChannelMetadataEvidenceError,
    )
  }
  text = "{"
  await assert.rejects(
    client.getCreatedGuildChannel("200"),
    ChannelMetadataEvidenceError,
  )
  assert.throws(
    () =>
      client.createGuildChannel(
        "100",
        { name: "Reviewed", type: 0, position: 1 },
        "Reviewed",
        { maxResponseBytes: Number.MAX_SAFE_INTEGER } as never,
      ),
    RangeError,
  )
  await assert.rejects(
    client.getCreatedGuildChannel("200", {
      maxResponseBytes: Number.MAX_SAFE_INTEGER,
    } as never),
    RangeError,
  )
  assert.ok(calls > 0)
})

test("Discord positioned channel finite operations keep only numeric provider codes and never retry POST", async () => {
  for (const operation of ["create", "inventory", "exact"] as const)
    for (const code of [
      50013,
      "private-code",
      null,
      -1,
      1.5,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      let calls = 0
      const observations: RecordedObservation[] = []
      const client = new DiscordClient({
        token: TOKEN,
        maxRetries: 3,
        observer: recordingObserver(observations),
        sleep: async () => assert.fail("No mutation retry"),
        fetchImplementation: async () => {
          calls++
          return jsonResponse({ code, message: "private provider detail" }, 403)
        },
      })
      await assert.rejects(
        operation === "create"
          ? client.createGuildChannel(
              "100",
              { name: "private reviewed name", type: 0, position: 1 },
              "private audit reason",
            )
          : operation === "inventory"
            ? client.getGuildChannelCreationInventory("100")
            : client.getCreatedGuildChannel("200"),
        (error) => {
          assert.ok(error instanceof DiscordApiError)
          assert.equal(error.code, code === 50013 ? code : undefined)
          assert.doesNotMatch(
            error.message,
            /private|test-discord-token|\/100|\/200/,
          )
          assert.equal("cause" in error, false)
          return true
        },
      )
      assert.equal(calls, 1)
      assert.doesNotMatch(
        JSON.stringify(observations),
        /private|test-discord-token/,
      )
    }
  for (const status of [408, 429, 503, "network", "body-read"] as const) {
    let calls = 0
    const client = new DiscordClient({
      token: TOKEN,
      maxRetries: 3,
      sleep: async () => assert.fail("No retry"),
      fetchImplementation: async () => {
        calls++
        if (status === "network") throw new Error("private network cause")
        const response = jsonResponse(
          { message: "private response body", retry_after: 0.001 },
          status === "body-read" ? 200 : status,
        )
        if (status === "body-read")
          Object.defineProperty(response, "text", {
            value: async () => {
              throw new Error("private read failure")
            },
          })
        return response
      },
    })
    await assert.rejects(
      client.createGuildChannel(
        "100",
        { name: "private name", type: 15, position: 1 },
        "private reason",
      ),
      (error) =>
        error instanceof Error &&
        !error.message.includes("private") &&
        !("cause" in error),
    )
    assert.equal(calls, 1)
  }
})

test("Discord creation readers capture cancellation and refuse option proxies without traps", async () => {
  let traps = 0
  const optionProxy = new Proxy({}, { ownKeys() { traps++; return [] }, getPrototypeOf() { traps++; return Object.prototype } })
  for (const exact of [false, true]) {
    let calls = 0
    const abort = new AbortController()
    const options: { signal?: AbortSignal } = { signal: abort.signal }
    const client = new DiscordClient({ token: TOKEN, maxRetries: 3, fetchImplementation: async (_url, init) => {
      calls++
      delete options.signal
      abort.abort(new Error("private creation read cancellation"))
      assert.equal(init?.signal?.aborted, true)
      throw init!.signal!.reason
    } })
    await assert.rejects(exact ? client.getCreatedGuildChannel("200", options) : client.getGuildChannelCreationInventory("100", options), error => {
      assert.ok(error instanceof Error)
      assert.doesNotMatch(error.message, /private creation|\/100|\/200/)
      assert.equal("cause" in error, false)
      return true
    })
    await assert.rejects(exact ? client.getCreatedGuildChannel("200", optionProxy) : client.getGuildChannelCreationInventory("100", optionProxy), RangeError)
    assert.equal(calls, 1)
  }
  assert.equal(traps, 0)
})

test("Discord positioned creation rejects genuine signals with proxy prototypes or own cancellation overrides", () => {
  let calls = 0
  let traps = 0
  let reads = 0
  const client = new DiscordClient({ token: TOKEN, fetchImplementation: async () => { calls++; return jsonResponse({}) } })
  for (const kind of ["proxy-prototype", "own-aborted", "own-throw"] as const) {
    const controller = new AbortController()
    const signal = controller.signal
    const input = { name: "Reviewed", type: 0, position: 0 }
    if (kind === "proxy-prototype") Object.setPrototypeOf(signal, new Proxy(AbortSignal.prototype, { getPrototypeOf() { traps++; input.name = "Changed by signal callback"; return AbortSignal.prototype } }))
    if (kind === "own-aborted") Object.defineProperty(signal, "aborted", { get() { reads++; input.name = "Changed"; return false } })
    if (kind === "own-throw") Object.defineProperty(signal, "throwIfAborted", { value() { reads++; input.name = "Changed" } })
    assert.throws(() => client.createGuildChannel("100", input, "Reviewed", { signal }), RangeError)
    assert.equal(input.name, "Reviewed")
  }
  assert.equal(traps, 0)
  assert.equal(reads, 0)
  assert.equal(calls, 0)
})

test("Discord positioned operation uses private cancellation state after caller signal mutation", async () => {
  const controller = new AbortController()
  const signal = controller.signal
  let reads = 0
  let calls = 0
  const client = new DiscordClient({ token: TOKEN, maxRetries: 3, fetchImplementation: async () => {
    calls++
    Object.defineProperty(signal, "aborted", { get() { reads++; return false } })
    Object.defineProperty(signal, "reason", { get() { reads++; return new Error("private substituted reason") } })
    Object.defineProperty(signal, "throwIfAborted", { value() { reads++; throw new Error("private substituted throw") } })
    controller.abort(new Error("private cancellation"))
    throw new Error("private network failure")
  } })
  await assert.rejects(client.createGuildChannel("100", { name: "Reviewed", type: 0, position: 0 }, "Reviewed", { signal }), error => {
    assert.ok(error instanceof Error)
    assert.equal("operationalCategory" in error ? error.operationalCategory : null, "cancelled")
    assert.doesNotMatch(error.message, /private/)
    assert.equal("cause" in error, false)
    return true
  })
  assert.equal(reads, 0)
  assert.equal(calls, 1)
})

test("Discord guild resource reads use finite exact private GET routes and retain raw private observations", async () => {
  const requests: Array<{ method: string | undefined; url: string; redirect: RequestInit["redirect"] }> = []
  const observations: RecordedObservation[] = []
  const client = new DiscordClient({
    apiBaseUrl: "https://resource-read.invalid/api/v10",
    token: TOKEN,
    observer: recordingObserver(observations),
    fetchImplementation: async (input, init) => {
      requests.push({ method: init?.method, url: String(input), redirect: init?.redirect })
      assert.equal(new URL(String(input)).hostname, "resource-read.invalid")
      return jsonResponse({ id: "100", optional: null, unmodeled: { value: "private preview value" }, items: [] })
    },
  })
  const expected = { id: "100", optional: null, unmodeled: { value: "private preview value" }, items: [] }
  assert.deepEqual(await client.getGuildPreview("100"), expected)
  assert.deepEqual(await client.listStickerPacks(), expected)
  assert.deepEqual(requests, [
    { method: "GET", url: "https://resource-read.invalid/api/v10/guilds/100/preview", redirect: "error" },
    { method: "GET", url: "https://resource-read.invalid/api/v10/sticker-packs", redirect: "error" },
  ])
  assert.deepEqual(observations.map(item => item.operation), ["get_guild_preview", "list_sticker_packs"])
  assert.doesNotMatch(JSON.stringify(observations), /private preview|\/100|test-discord-token/)
})

test("Discord guild resource reads reject noncanonical scope and hostile options without callbacks", async () => {
  let requests = 0
  let callbacks = 0
  const client = new DiscordClient({ apiBaseUrl: "https://resource-read.invalid/api/v10", token: TOKEN,
    fetchImplementation: async () => { requests++; return jsonResponse({}) } })
  for (const guildId of ["", "0", "0100", "18446744073709551616", "100/preview?private", { toString() { callbacks++; return "100" } }]) {
    await assert.rejects(client.getGuildPreview(guildId as string), RangeError)
  }
  const proxy = new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] } })
  const accessor = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
  const toJSON = { toJSON() { callbacks++; return {} } }
  for (const options of [proxy, accessor, toJSON, { query: "private" }, { maxResponseBytes: 1e9 }, { signal: undefined }, Object.create({ signal: new AbortController().signal })]) {
    await assert.rejects(client.getGuildPreview("100", options), RangeError)
    await assert.rejects(client.listStickerPacks(options), RangeError)
  }
  assert.equal(requests, 0)
  assert.equal(callbacks, 0)
})

test("Discord guild resource reads reject callback-bearing signals without prototype walks", async () => {
  let callbacks = 0
  let requests = 0
  const client = new DiscordClient({ apiBaseUrl: "https://resource-read.invalid/api/v10", token: TOKEN,
    fetchImplementation: async () => { requests++; return jsonResponse({}) } })
  const proxy = new Proxy(new AbortController().signal, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } })
  const prototypeProxySignal = new AbortController().signal
  Object.setPrototypeOf(prototypeProxySignal, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
  const ownAborted = new AbortController().signal
  Object.defineProperty(ownAborted, "aborted", { get() { callbacks++; return false } })
  const ownThrow = new AbortController().signal
  Object.defineProperty(ownThrow, "throwIfAborted", { value() { callbacks++ } })
  for (const signal of [proxy, prototypeProxySignal, ownAborted, ownThrow]) {
    await assert.rejects(client.getGuildPreview("100", { signal }), RangeError)
    await assert.rejects(client.listStickerPacks({ signal }), RangeError)
  }
  assert.equal(callbacks, 0)
  assert.equal(requests, 0)
})

test("Discord guild resource reads retain captured native cancellation despite caller option mutation", async () => {
  for (const preview of [true, false]) {
    const controller = new AbortController()
    const options: { signal?: AbortSignal } = { signal: controller.signal }
    let requests = 0
    let callbacks = 0
    const client = new DiscordClient({ apiBaseUrl: "https://resource-read.invalid/api/v10", token: TOKEN, maxRetries: 0,
      fetchImplementation: async (_input, init) => {
        requests++
        delete options.signal
        Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(controller.signal, "throwIfAborted", { value() { callbacks++ } })
        controller.abort(new Error("private read cancellation"))
        assert.equal(init?.signal?.aborted, true)
        throw init!.signal!.reason
      } })
    await assert.rejects(preview ? client.getGuildPreview("100", options) : client.listStickerPacks(options), error => {
      assert.ok(error instanceof Error)
      assert.doesNotMatch(error.message, /private|\/100|test-discord-token/)
      assert.equal("cause" in error, false)
      return true
    })
    assert.equal(requests, 1)
    assert.equal(callbacks, 0)
  }
  const controller = new AbortController()
  controller.abort(new Error("private already aborted"))
  const client = new DiscordClient({ apiBaseUrl: "https://resource-read.invalid/api/v10", token: TOKEN,
    fetchImplementation: async () => assert.fail("Aborted resource reads must not reach fetch") })
  await assert.rejects(client.getGuildPreview("100", { signal: controller.signal }))
  await assert.rejects(client.listStickerPacks({ signal: controller.signal }))
})

test("Discord guild resource reads enforce UTF-8 accepted-response bounds before JSON parsing", async () => {
  let text = ""
  const client = new DiscordClient({ apiBaseUrl: "https://resource-read.invalid/api/v10", token: TOKEN,
    fetchImplementation: async () => new Response(text) })
  for (const invoke of [() => client.getGuildPreview("100"), () => client.listStickerPacks()]) {
    const prefix = '{"value":"'
    const suffix = '"}'
    text = prefix + "a".repeat(2_500_000 - prefix.length - suffix.length - 2) + "é" + suffix
    assert.equal(Buffer.byteLength(text, "utf8"), 2_500_000)
    assert.equal(typeof await invoke(), "object")
    text += " "
    await assert.rejects(invoke, /exceeded its local response bound/)
    text = "{" + " ".repeat(2_500_000)
    await assert.rejects(invoke, /exceeded its local response bound/)
    text = "{"
    await assert.rejects(invoke, error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      return true
    })
  }
})

test("Discord guild resource reads capture closed JSON data without unsafe keys or unbounded graphs", async () => {
  let text = "null"
  const client = new DiscordClient({ apiBaseUrl: "https://resource-read.invalid/api/v10", token: TOKEN,
    fetchImplementation: async () => new Response(text) })
  for (const invoke of [() => client.getGuildPreview("100"), () => client.listStickerPacks()]) {
    for (const valid of [null, { present: null, nested: [{ futureField: 1 }] }, [true, "private unprojected value"]]) {
      text = JSON.stringify(valid)
      assert.deepEqual(await invoke(), valid)
    }
    for (const invalid of ['{"__proto__":{"private":true}}', '{"nested":{"toJSON":"private"}}', "[".repeat(30) + "0" + "]".repeat(30), JSON.stringify(new Array(10_001).fill(null))]) {
      text = invalid
      await assert.rejects(invoke, error => {
        assert.ok(error instanceof Error)
        assert.doesNotMatch(error.message, /private|\/100/)
        assert.equal("cause" in error, false)
        return true
      })
    }
  }
})

test("Discord guild resource reads keep numeric error codes and suppress response and transport details", async () => {
  for (const preview of [true, false]) for (const code of [50013, "private-code", null, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    let calls = 0
    const observations: RecordedObservation[] = []
    const client = new DiscordClient({ apiBaseUrl: "https://resource-read.invalid/api/v10", token: TOKEN, maxRetries: 0,
      observer: recordingObserver(observations), fetchImplementation: async () => {
        calls++
        return jsonResponse({ code, message: "private resource response" }, 403)
      } })
    await assert.rejects(preview ? client.getGuildPreview("100") : client.listStickerPacks(), error => {
      assert.ok(error instanceof DiscordApiError)
      assert.equal(error.code, code === 50013 ? 50013 : undefined)
      assert.doesNotMatch(error.message, /private|\/100|test-discord-token/)
      assert.equal("cause" in error, false)
      return true
    })
    assert.equal(calls, 1)
    assert.doesNotMatch(JSON.stringify(observations), /private|\/100|test-discord-token/)
  }
  for (const preview of [true, false]) for (const variant of ["redirect", "network", "body-read", "partial-success"] as const) {
    let calls = 0
    const client = new DiscordClient({ apiBaseUrl: "https://resource-read.invalid/api/v10", token: TOKEN, maxRetries: 0,
      fetchImplementation: async () => {
        calls++
        if (variant === "network") throw new Error("private transport cause")
        const response = jsonResponse({ private: "provider" }, variant === "redirect" ? 302 : variant === "partial-success" ? 206 : 200)
        if (variant === "body-read") Object.defineProperty(response, "text", { value: async () => { throw new Error("private body cause") } })
        return response
      } })
    await assert.rejects(preview ? client.getGuildPreview("100") : client.listStickerPacks(), error => {
      assert.ok(error instanceof Error)
      assert.doesNotMatch(error.message, /private|\/100|test-discord-token/)
      assert.equal("cause" in error, false)
      return true
    })
    assert.equal(calls, 1)
  }
})

test("Discord guild resource reads refuse a successful body arriving after captured cancellation", async () => {
  for (const preview of [true, false]) {
    const controller = new AbortController()
    const options: { signal?: AbortSignal } = { signal: controller.signal }
    let requests = 0
    const client = new DiscordClient({ apiBaseUrl: "https://resource-read.invalid/api/v10", token: TOKEN,
      fetchImplementation: async () => {
        requests++
        const response = jsonResponse({ private: "must not return after abort" })
        Object.defineProperty(response, "text", { value: async () => {
          delete options.signal
          controller.abort(new Error("private read-body cancellation"))
          return '{"private":"must not return after abort"}'
        } })
        return response
      } })
    await assert.rejects(preview ? client.getGuildPreview("100", options) : client.listStickerPacks(options), error => {
      assert.ok(error instanceof Error)
      assert.doesNotMatch(error.message, /private|\/100|test-discord-token/)
      assert.equal("cause" in error, false)
      return true
    })
    assert.equal(requests, 1)
  }
})

async function withWebhookAvatarOfflineTraffic(run: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch
  let globalCalls = 0
  globalThis.fetch = async () => { globalCalls++; throw new Error("Unexpected global fetch in offline avatar test") }
  try { await run() } finally { globalThis.fetch = original; assert.equal(globalCalls, 0) }
}

function webhookAvatarTestClient(
  fetchImplementation: NonNullable<ConstructorParameters<typeof DiscordClient>[0]["fetchImplementation"]>,
  options: Partial<ConstructorParameters<typeof DiscordClient>[0]> = {},
): DiscordClient {
  return new DiscordClient({
    maxRetries: 0,
    ...options,
    apiBaseUrl: "https://webhook-avatar.invalid/api/v10",
    token: TOKEN,
    fetchImplementation: async (input, init) => {
      assert.equal(new URL(String(input)).hostname, "webhook-avatar.invalid")
      return fetchImplementation(input, init)
    },
  })
}

function webhookAvatarResponse(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: "300", type: 1, channel_id: "200", guild_id: "100", application_id: null,
    name: "Relay", avatar: "opaque-provider-avatar", token: "private-webhook-test-token",
    user: { id: "400", username: "private-profile" }, ...changes }
}

test("Discord webhook avatar transports send exact sparse bodies and privately retain avatar observations", () => withWebhookAvatarOfflineTraffic(async () => {
  const requests: Array<{ method: string | undefined; url: string; body: unknown; reason: string | null; redirect: RequestInit["redirect"] }> = []
  const observations: RecordedObservation[] = []
  const custody: unknown[] = []
  const client = webhookAvatarTestClient(async (input, init) => {
    requests.push({ method: init?.method, url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null,
      reason: new Headers(init?.headers).get("X-Audit-Log-Reason"), redirect: init?.redirect })
    return jsonResponse(String(input).endsWith("/channels/200/webhooks") && init?.method === "GET"
      ? [webhookAvatarResponse()] : webhookAvatarResponse())
  }, { observer: recordingObserver(observations) })
  const bytes = roleIconPng()
  const created = await client.createWebhookWithAvatar("200", { name: "Relay", avatar: { kind: "image", bytes, format: "png" } }, async (identity, token) => {
    assert.equal(Object.isFrozen(identity), true)
    custody.push({ identity, token })
  }, "Reviewed / avatar")
  await client.modifyWebhookAvatar("300", { avatar: { kind: "clear" } }, "Reviewed clear")
  const exact = await client.getWebhookAvatarState("300")
  const inventory = await client.listChannelWebhookAvatarStates("200")
  assert.equal(created.avatarHash, "opaque-provider-avatar")
  assert.equal(exact.avatarHash, created.avatarHash)
  assert.equal(inventory.length, 1)
  assert.deepEqual(custody, [{ identity: { webhookId: "300", channelId: "200", guildId: "100", type: 1 }, token: "private-webhook-test-token" }])
  assert.deepEqual(requests, [
    { method: "POST", url: "https://webhook-avatar.invalid/api/v10/channels/200/webhooks", body: { name: "Relay", avatar: `data:image/png;base64,${Buffer.from(bytes).toString("base64")}` }, reason: "Reviewed%20%2F%20avatar", redirect: "error" },
    { method: "PATCH", url: "https://webhook-avatar.invalid/api/v10/webhooks/300", body: { avatar: null }, reason: "Reviewed%20clear", redirect: "error" },
    { method: "GET", url: "https://webhook-avatar.invalid/api/v10/webhooks/300", body: null, reason: null, redirect: "error" },
    { method: "GET", url: "https://webhook-avatar.invalid/api/v10/channels/200/webhooks", body: null, reason: null, redirect: "error" },
  ])
  assert.doesNotMatch(JSON.stringify([created, exact, inventory, observations]), /private-webhook-test-token|private-profile|test-discord-token/)
  assert.deepEqual(observations.map(row => row.operation), ["create_webhook_with_avatar", "modify_webhook_avatar", "get_webhook_avatar_state", "list_channel_webhook_avatar_states"])
}))

test("Discord webhook avatar creation confirms minimal private custody before deeper response validation", () => withWebhookAvatarOfflineTraffic(async () => {
  for (const avatar of [undefined, 42, {}]) {
    let calls = 0
    let sinks = 0
    const client = webhookAvatarTestClient(async () => { calls++; return jsonResponse(webhookAvatarResponse({ avatar })) })
    await assert.rejects(client.createWebhookWithAvatar("200", { name: "Relay", avatar: { kind: "clear" } }, async (identity, token) => {
      sinks++
      assert.equal(identity.webhookId, "300")
      assert.equal(token, "private-webhook-test-token")
    }, "Reviewed"), error => {
      const evidence = error as { reasonCode?: string; webhookId?: string; credentialStored?: boolean }
      assert.equal(evidence.reasonCode, "response-evidence")
      assert.equal(evidence.webhookId, "300")
      assert.equal(evidence.credentialStored, true)
      assert.doesNotMatch(JSON.stringify(error), /private|opaque-provider-avatar|Relay/)
      assert.equal("cause" in (error as object), false)
      return true
    })
    assert.equal(calls, 1)
    assert.equal(sinks, 1)
  }
  let deep: unknown = 0
  for (let index = 0; index < 25; index++) deep = { nested: deep }
  let deepSinks = 0
  const deepClient = webhookAvatarTestClient(async () => jsonResponse(webhookAvatarResponse({ unknown: deep })))
  await assert.rejects(deepClient.createWebhookWithAvatar("200", { name: "Relay", avatar: { kind: "clear" } }, async () => { deepSinks++ }, "Reviewed"), error => {
    assert.equal((error as { webhookId?: string }).webhookId, "300")
    assert.equal((error as { credentialStored?: boolean }).credentialStored, true)
    return true
  })
  assert.equal(deepSinks, 1)
  let stored = false
  const client = webhookAvatarTestClient(async () => jsonResponse(webhookAvatarResponse()))
  await assert.rejects(client.createWebhookWithAvatar("200", { name: "Relay", avatar: { kind: "clear" } }, async () => {
    stored = true
    const error = new Error("private sink failure after possible write")
    error.name = "private-sink-name"
    throw error
  }, "Reviewed"), error => {
    assert.equal(stored, true)
    const evidence = error as { reasonCode?: string; webhookId?: string; credentialStored?: boolean }
    assert.equal(evidence.reasonCode, "custody")
    assert.equal(evidence.webhookId, "300")
    assert.equal(evidence.credentialStored, false)
    assert.doesNotMatch(JSON.stringify(error), /private|Relay|opaque-provider-avatar/)
    assert.equal("cause" in (error as object), false)
    return true
  })
}))

test("Discord webhook avatar creation refuses wrong minimal identity without capability custody", () => withWebhookAvatarOfflineTraffic(async () => {
  for (const changes of [{ type: 2 }, { channel_id: "201" }, { guild_id: null }, { id: "0300" }, { token: undefined }, { token: "private token with spaces" }]) {
    let sinks = 0
    const client = webhookAvatarTestClient(async () => jsonResponse(webhookAvatarResponse(changes)))
    await assert.rejects(client.createWebhookWithAvatar("200", { name: "Relay", avatar: { kind: "clear" } }, async () => { sinks++ }, "Reviewed"), error => {
      const evidence = error as { reasonCode?: string; webhookId?: string | null; credentialStored?: boolean }
      assert.equal(evidence.reasonCode, "response-evidence")
      assert.equal(evidence.webhookId, changes.id ? null : "300")
      assert.equal(evidence.credentialStored, false)
      assert.doesNotMatch(JSON.stringify(error), /private|Relay|opaque-provider-avatar/)
      return true
    })
    assert.equal(sinks, 0)
  }
}))

test("Discord webhook avatar mutations close input and bytes before options or asynchronous work", () => withWebhookAvatarOfflineTraffic(async () => {
  let calls = 0
  let callbacks = 0
  const bytes = roleIconPng()
  const expected = Buffer.from(bytes).toString("base64")
  const input = { name: "Relay", avatar: { kind: "image" as const, bytes, format: "png" as const } }
  const client = webhookAvatarTestClient(async (_url, init) => {
    calls++
    input.name = "Changed"
    bytes.fill(0)
    assert.deepEqual(JSON.parse(String(init?.body)), { name: "Relay", avatar: `data:image/png;base64,${expected}` })
    return jsonResponse(webhookAvatarResponse())
  })
  await client.createWebhookWithAvatar("200", input, async () => {}, "Reviewed")
  const proxy = new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] } })
  const accessor = Object.defineProperty({ name: "Relay" }, "avatar", { enumerable: true, get() { callbacks++; return { kind: "clear" } } })
  const toJSON = { name: "Relay", avatar: { kind: "clear" }, toJSON() { callbacks++; return {} } }
  for (const invalid of [proxy, accessor, toJSON, { name: "Relay", avatar: undefined }, { name: "Relay", avatar: { kind: "clear", extra: true } }, { name: "Relay", avatar: { kind: "image", bytes: new Uint8Array(1_048_577), format: "png" } }]) {
    await assert.rejects(client.createWebhookWithAvatar("200", invalid as never, async () => {}, "Reviewed"))
  }
  for (const id of ["0", "0200", "18446744073709551616"]) {
    await assert.rejects(client.createWebhookWithAvatar(id, { name: "Relay", avatar: { kind: "clear" } }, async () => {}, "Reviewed"))
    await assert.rejects(client.getWebhookAvatarState(id))
    await assert.rejects(client.listChannelWebhookAvatarStates(id))
  }
  await assert.rejects(client.modifyWebhookAvatar("300", { avatar: { kind: "clear" }, name: "Unreviewed" } as never, "Reviewed"))
  assert.equal(calls, 1)
  assert.equal(callbacks, 0)
}))

test("Discord webhook avatar transports capture native cancellation without signal callbacks", () => withWebhookAvatarOfflineTraffic(async () => {
  let callbacks = 0
  let calls = 0
  const client = webhookAvatarTestClient(async () => { calls++; return jsonResponse(webhookAvatarResponse()) })
  const prototypeSignal = new AbortController().signal
  Object.setPrototypeOf(prototypeSignal, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
  const getterOptions = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
  for (const options of [getterOptions, { signal: prototypeSignal }, { maxResponseBytes: 1e9 }]) {
    await assert.rejects(client.getWebhookAvatarState("300", options))
    await assert.rejects(client.listChannelWebhookAvatarStates("200", options))
    await assert.rejects(client.modifyWebhookAvatar("300", { avatar: { kind: "clear" } }, "Reviewed", options))
    await assert.rejects(client.createWebhookWithAvatar("200", { name: "Relay", avatar: { kind: "clear" } }, async () => {}, "Reviewed", options))
  }
  assert.equal(calls, 0)
  assert.equal(callbacks, 0)
  const controller = new AbortController()
  const options: { signal?: AbortSignal } = { signal: controller.signal }
  let sinks = 0
  const lateAbort = webhookAvatarTestClient(async () => {
    const response = jsonResponse(webhookAvatarResponse())
    Object.defineProperty(response, "text", { value: async () => {
      delete options.signal
      Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } })
      controller.abort(new Error("private late cancellation"))
      return JSON.stringify(webhookAvatarResponse())
    } })
    return response
  })
  await assert.rejects(lateAbort.createWebhookWithAvatar("200", { name: "Relay", avatar: { kind: "clear" } }, async () => { sinks++ }, "Reviewed", options), error => {
    assert.equal((error as { webhookId?: string }).webhookId, "300")
    assert.equal((error as { credentialStored?: boolean }).credentialStored, true)
    assert.doesNotMatch(JSON.stringify(error), /private/)
    return true
  })
  assert.equal(sinks, 1)
  assert.equal(callbacks, 0)
}))

test("Discord webhook avatar transports enforce UTF-8 record and inventory bounds with no defaults", () => withWebhookAvatarOfflineTraffic(async () => {
  let text = ""
  let sinks = 0
  const client = webhookAvatarTestClient(async () => new Response(text))
  for (const operation of ["create", "modify", "get", "list"] as const) {
    const invoke = () => operation === "create" ? client.createWebhookWithAvatar("200", { name: "Relay", avatar: { kind: "clear" } }, async () => { sinks++ }, "Reviewed")
      : operation === "modify" ? client.modifyWebhookAvatar("300", { avatar: { kind: "clear" } }, "Reviewed")
      : operation === "get" ? client.getWebhookAvatarState("300") : client.listChannelWebhookAvatarStates("200")
    const cap = operation === "list" ? 2_500_000 : 262_144
    const prefix = (operation === "list" ? "[" : "") + JSON.stringify(webhookAvatarResponse()).slice(0, -1) + ',"unknown":"'
    const suffix = '"}' + (operation === "list" ? "]" : "")
    text = prefix + "a".repeat(cap - Buffer.byteLength(prefix + suffix, "utf8") - 2) + "é" + suffix
    assert.equal(Buffer.byteLength(text, "utf8"), cap)
    await invoke()
    text += " "
    await assert.rejects(invoke, /exceeded its local response bound/)
    text = "{"
    await assert.rejects(invoke)
    text = JSON.stringify(operation === "list" ? [webhookAvatarResponse({ avatar: undefined })] : webhookAvatarResponse({ avatar: undefined }))
    await assert.rejects(invoke)
  }
  assert.ok(sinks > 0)
}))

test("Discord webhook avatar mutations never retry and keep errors numeric and content-free", () => withWebhookAvatarOfflineTraffic(async () => {
  for (const operation of ["create", "modify", "get", "list"] as const) for (const status of [403, 408, 429, 503, "network", "body", "redirect"] as const) {
    let calls = 0
    const observations: RecordedObservation[] = []
    const client = webhookAvatarTestClient(async () => {
      calls++
      if (status === "network") throw new Error("private network detail")
      const response = jsonResponse({ code: "private-code", message: "private provider detail", retry_after: 0.001 }, status === "body" ? 200 : status === "redirect" ? 302 : status)
      if (status === "body") Object.defineProperty(response, "text", { value: async () => { throw new Error("private body detail") } })
      return response
    }, { maxRetries: operation === "create" || operation === "modify" ? 3 : 0, sleep: async () => assert.fail("Unexpected mutation retry"), observer: recordingObserver(observations) })
    const promise = operation === "create" ? client.createWebhookWithAvatar("200", { name: "Relay", avatar: { kind: "clear" } }, async () => assert.fail("No custody on error"), "private audit reason")
      : operation === "modify" ? client.modifyWebhookAvatar("300", { avatar: { kind: "clear" } }, "private audit reason")
      : operation === "get" ? client.getWebhookAvatarState("300") : client.listChannelWebhookAvatarStates("200")
    await assert.rejects(promise, error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(JSON.stringify(error), /private|Relay|test-discord-token/)
      if (error instanceof DiscordApiError) assert.equal(error.code, undefined)
      return true
    })
    assert.equal(calls, 1)
    assert.doesNotMatch(JSON.stringify(observations), /private|Relay|test-discord-token/)
  }
  for (const code of [50013, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, null]) {
    const client = webhookAvatarTestClient(async () => jsonResponse({ code, message: "private" }, 403))
    await assert.rejects(client.getWebhookAvatarState("300"), error => {
      assert.ok(error instanceof DiscordApiError)
      assert.equal(error.code, code === 50013 ? 50013 : undefined)
      return true
    })
  }
}))

test("Discord webhook avatar reads retain bounded GET retry semantics without anonymous fallback", () => withWebhookAvatarOfflineTraffic(async () => {
  for (const list of [false, true]) {
    let calls = 0
    const waits: number[] = []
    const client = webhookAvatarTestClient(async (input, init) => {
      calls++
      assert.equal(init?.method, "GET")
      assert.equal(new Headers(init?.headers).get("Authorization"), `Bot ${TOKEN}`)
      assert.equal(new URL(String(input)).search, "")
      return calls === 1 ? jsonResponse({ retry_after: 0.001, code: 429 }, 429)
        : jsonResponse(list ? [webhookAvatarResponse()] : webhookAvatarResponse())
    }, { maxRetries: 3, sleep: async delay => { waits.push(delay) } })
    await (list ? client.listChannelWebhookAvatarStates("200") : client.getWebhookAvatarState("300"))
    assert.equal(calls, 2)
    assert.deepEqual(waits, [1])
  }
}))

test("Discord webhook avatar mutations reject callback-bearing audit reasons with fixed private errors", () => withWebhookAvatarOfflineTraffic(async () => {
  let callbacks = 0
  let calls = 0
  const client = webhookAvatarTestClient(async () => { calls++; return jsonResponse(webhookAvatarResponse()) })
  const reason = { trim() { callbacks++; throw new Error("private reason callback") } }
  for (const auditReason of [reason, "\ud800", null, " "]) {
    for (const create of [true, false]) await assert.rejects(create
      ? client.createWebhookWithAvatar("200", { name: "Relay", avatar: { kind: "clear" } }, async () => assert.fail("No custody"), auditReason as string)
      : client.modifyWebhookAvatar("300", { avatar: { kind: "clear" } }, auditReason as string), error => {
        assert.ok(error instanceof RangeError)
        assert.equal("cause" in error, false)
        assert.doesNotMatch(error.message, /private|\ud800/)
        return true
      })
  }
  assert.equal(callbacks, 0)
  assert.equal(calls, 0)
}))

async function withInitialOverwriteOfflineTraffic(run: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch
  let globalCalls = 0
  globalThis.fetch = async () => { globalCalls++; throw new Error("Unexpected global fetch in overwrite test") }
  try { await run() } finally { globalThis.fetch = original; assert.equal(globalCalls, 0) }
}
function initialOverwriteTestClient(
  fetchImplementation: NonNullable<ConstructorParameters<typeof DiscordClient>[0]["fetchImplementation"]>,
  options: Partial<ConstructorParameters<typeof DiscordClient>[0]> = {},
): DiscordClient {
  return new DiscordClient({ maxRetries: 0, ...options, apiBaseUrl: "https://initial-overwrite.invalid/api/v10", token: TOKEN,
    fetchImplementation: async (input, init) => {
      assert.equal(new URL(String(input)).hostname, "initial-overwrite.invalid")
      return fetchImplementation(input, init)
    } })
}
function initialOverwriteResponse(): Record<string, unknown> {
  return { id: "300", guild_id: "100", type: 0, parent_id: null, name: "Reviewed", position: 0, permission_overwrites: [] }
}

test("Discord initial overwrite creation sends complete sparse inline policy in one sensitive POST201", () => withInitialOverwriteOfflineTraffic(async () => {
  const requests: Array<{ url: string; body: Record<string, unknown>; method: string | undefined; redirect: RequestInit["redirect"]; reason: string | null }> = []
  const observations: RecordedObservation[] = []
  const client = initialOverwriteTestClient(async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(String(init?.body)), method: init?.method, redirect: init?.redirect, reason: new Headers(init?.headers).get("X-Audit-Log-Reason") })
    return jsonResponse(initialOverwriteResponse(), 201)
  }, { observer: recordingObserver(observations) })
  for (const type of [0, 2, 4, 5, 13, 15, 16]) {
    const input = { name: "Reviewed", type, permissionOverwrites: [{ id: "100", type: 0 as const, allow: "0", deny: "1024" }, { id: "200", type: 1 as const, allow: "4503599627370496", deny: "0" }], position: 0 }
    const response = await client.createGuildChannelWithInitialOverwrites("100", input, "Reviewed / policy")
    assert.equal(response.id, "300")
    assert.deepEqual(requests.at(-1), { url: "https://initial-overwrite.invalid/api/v10/guilds/100/channels", method: "POST", redirect: "error", reason: "Reviewed%20%2F%20policy",
      body: { name: "Reviewed", type, position: 0, permission_overwrites: [{ id: "100", type: 0, allow: "0", deny: "1024" }, { id: "200", type: 1, allow: "4503599627370496", deny: "0" }] } })
  }
  await client.createGuildChannelWithInitialOverwrites("100", { name: "Reviewed", type: 0, permissionOverwrites: [] }, "Reviewed")
  assert.deepEqual(requests.at(-1)?.body, { name: "Reviewed", type: 0, permission_overwrites: [] })
  assert.ok(observations.every(row => row.operation === "create_guild_channel_with_initial_overwrites"))
  assert.doesNotMatch(JSON.stringify(observations), /Reviewed|\/100|test-discord-token/)
  const wrongStatus = initialOverwriteTestClient(async () => jsonResponse(initialOverwriteResponse(), 200))
  await assert.rejects(wrongStatus.createGuildChannelWithInitialOverwrites("100", { name: "Reviewed", type: 0, permissionOverwrites: [] }, "Reviewed"), /unexpected success status/)
}))

test("Discord initial overwrite creation preserves supported nested forum and voice settings", () => withInitialOverwriteOfflineTraffic(async () => {
  const bodies: unknown[] = []
  const client = initialOverwriteTestClient(async (_url, init) => { bodies.push(JSON.parse(String(init?.body))); return jsonResponse(initialOverwriteResponse(), 201) })
  await client.createGuildChannelWithInitialOverwrites("100", { name: "Forum", type: 15, parentId: "400", permissionOverwrites: [], availableTags: [{ name: "Tag", moderated: false, emojiId: null, emojiName: null }], defaultReactionEmoji: { emojiId: "500", emojiName: null }, defaultTagSetting: "match_some", defaultSortOrder: null, defaultForumLayout: 1, defaultAutoArchiveDuration: 1440, defaultThreadRateLimitPerUser: 3, nsfw: false, topic: null, rateLimitPerUser: 2, flags: 16 }, "Reviewed")
  await client.createGuildChannelWithInitialOverwrites("100", { name: "Voice", type: 2, permissionOverwrites: [], bitrate: 96000, userLimit: 10, rtcRegion: null, videoQualityMode: 1 }, "Reviewed")
  assert.deepEqual(bodies, [
    { name: "Forum", type: 15, parent_id: "400", permission_overwrites: [], available_tags: [{ name: "Tag", moderated: false, emoji_id: null, emoji_name: null }], default_reaction_emoji: { emoji_id: "500", emoji_name: null }, default_tag_setting: "match_some", default_sort_order: null, default_forum_layout: 1, default_auto_archive_duration: 1440, default_thread_rate_limit_per_user: 3, nsfw: false, topic: null, rate_limit_per_user: 2, flags: 16 },
    { name: "Voice", type: 2, permission_overwrites: [], bitrate: 96000, user_limit: 10, rtc_region: null, video_quality_mode: 1 },
  ])
}))

test("Discord initial overwrite creation requires exact bounded canonical unique channel-only rows", () => withInitialOverwriteOfflineTraffic(async () => {
  let calls = 0
  const client = initialOverwriteTestClient(async () => { calls++; return jsonResponse(initialOverwriteResponse(), 201) })
  const row = { id: "200", type: 0, allow: "1024", deny: "0" }
  for (const rows of [undefined, null, [{ ...row, allow: null }], [{ ...row, allow: "01024" }], [{ ...row, allow: "1024", deny: "1024" }], [{ ...row, allow: "8" }], [{ ...row, deny: "32", allow: "0" }], [{ ...row, allow: "9223372036854775808" }], [{ ...row, allow: "1".repeat(100_000) }], [{ ...row, id: "0200" }], [{ ...row, type: 2 }], [row, row], [row, { ...row, type: 1 }], [{ ...row, extra: null }], [{ id: "200", type: 0, allow: "0" }]]) {
    await assert.rejects(client.createGuildChannelWithInitialOverwrites("100", { name: "Reviewed", type: 0, permissionOverwrites: rows } as never, "Reviewed"))
  }
  for (const position of [undefined, null, -1, 0.5, 2_147_483_648]) await assert.rejects(client.createGuildChannelWithInitialOverwrites("100", { name: "Reviewed", type: 0, permissionOverwrites: [], position } as never, "Reviewed"))
  assert.equal(calls, 0)
  await client.createGuildChannelWithInitialOverwrites("100", { name: "Reviewed", type: 0, permissionOverwrites: Array.from({ length: 100 }, (_, index) => ({ id: String(1000 + index), type: 0 as const, allow: "0", deny: "0" })) }, "Reviewed")
  assert.equal(calls, 1)
}))

test("Discord initial overwrite creation captures the full graph before options and invokes no hostile callbacks", () => withInitialOverwriteOfflineTraffic(async () => {
  let calls = 0
  let callbacks = 0
  const client = initialOverwriteTestClient(async () => { calls++; return jsonResponse(initialOverwriteResponse(), 201) })
  const row = { id: "200", type: 0, allow: "1024", deny: "0" }
  const getter = Object.defineProperty({ name: "Reviewed", type: 0 }, "permissionOverwrites", { enumerable: true, get() { callbacks++; return [] } })
  const proxy = new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] } })
  const rowGetter = Object.defineProperty({ ...row }, "allow", { enumerable: true, get() { callbacks++; return "1024" } })
  const sparse = new Array(1)
  const serializing = { name: "Reviewed", type: 0, permissionOverwrites: [], toJSON() { callbacks++; return {} } }
  for (const value of [getter, proxy, serializing, { name: "Reviewed", type: 0, permissionOverwrites: [rowGetter] }, { name: "Reviewed", type: 0, permissionOverwrites: sparse }, Object.create({ name: "Reviewed", type: 0, permissionOverwrites: [] })]) await assert.rejects(client.createGuildChannelWithInitialOverwrites("100", value as never, "Reviewed"))
  const signal = new AbortController().signal
  Object.setPrototypeOf(signal, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
  const input = { name: "Reviewed", type: 0, permissionOverwrites: [row] }
  const optionsGetter = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; input.name = "Changed"; return signal } })
  for (const options of [optionsGetter, { signal }, proxy, { authentication: "none" }, { maxResponseBytes: 1e9 }]) await assert.rejects(client.createGuildChannelWithInitialOverwrites("100", input as never, "Reviewed", options))
  const reason = { trim() { callbacks++; throw new Error("private reason") } }
  await assert.rejects(client.createGuildChannelWithInitialOverwrites("100", input as never, reason as never))
  assert.equal(callbacks, 0)
  assert.equal(calls, 0)
  const snapshotClient = initialOverwriteTestClient(async (_url, init) => {
    row.allow = "0"; input.permissionOverwrites.length = 0; input.name = "Changed"
    assert.deepEqual(JSON.parse(String(init?.body)), { name: "Reviewed", type: 0, permission_overwrites: [{ id: "200", type: 0, allow: "1024", deny: "0" }] })
    return jsonResponse(initialOverwriteResponse(), 201)
  })
  await snapshotClient.createGuildChannelWithInitialOverwrites("100", input as never, "Reviewed")
}))

test("Discord initial overwrite creation retains captured cancellation and known ID after a late body", () => withInitialOverwriteOfflineTraffic(async () => {
  const controller = new AbortController()
  const options: { signal?: AbortSignal } = { signal: controller.signal }
  let callbacks = 0
  let calls = 0
  const client = initialOverwriteTestClient(async (_url, init) => {
    calls++
    const response = jsonResponse(initialOverwriteResponse(), 201)
    Object.defineProperty(response, "text", { value: async () => {
      delete options.signal
      Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } })
      Object.defineProperty(controller.signal, "throwIfAborted", { value() { callbacks++ } })
      controller.abort(new Error("private abort reason"))
      assert.equal(init?.signal?.aborted, true)
      return JSON.stringify(initialOverwriteResponse())
    } })
    return response
  })
  await assert.rejects(client.createGuildChannelWithInitialOverwrites("100", { name: "Reviewed", type: 0, permissionOverwrites: [] }, "Reviewed", options), error => {
    assert.equal((error as { channelId?: string }).channelId, "300")
    assert.equal("cause" in (error as object), false)
    assert.doesNotMatch(JSON.stringify(error), /private|Reviewed/)
    return true
  })
  assert.equal(calls, 1)
  assert.equal(callbacks, 0)
  const cancelled = new AbortController();cancelled.abort(new Error("private already-aborted"))
  await assert.rejects(client.createGuildChannelWithInitialOverwrites("100", { name: "Reviewed", type: 0, permissionOverwrites: [] }, "Reviewed", { signal: cancelled.signal }))
  assert.equal(calls, 1)
}))

test("Discord initial overwrite creation bounds and privately captures raw responses with safe known IDs", () => withInitialOverwriteOfflineTraffic(async () => {
  let text = ""
  const client = initialOverwriteTestClient(async () => new Response(text, { status: 201 }))
  const invoke = () => client.createGuildChannelWithInitialOverwrites("100", { name: "Reviewed", type: 0, permissionOverwrites: [] }, "Reviewed")
  const prefix = JSON.stringify(initialOverwriteResponse()).slice(0, -1) + ',"unknown":"'
  text = prefix + "a".repeat(262_144 - prefix.length - 2 - 2) + "é" + '"}'
  assert.equal(Buffer.byteLength(text, "utf8"), 262_144)
  assert.equal((await invoke()).id, "300")
  text += " "
  await assert.rejects(invoke, /exceeded its local response bound/)
  for (const value of [null, [], { id: "300", unknown: { toJSON: "unsupported" } }]) {
    text = JSON.stringify(value)
    await assert.rejects(invoke, error => {
      assert.equal((error as { channelId?: string | null }).channelId, value && !Array.isArray(value) ? "300" : null)
      assert.equal("cause" in (error as object), false)
      return true
    })
  }
  text = "{"
  await assert.rejects(invoke)
}))

test("Discord initial overwrite creation never retries ambiguous errors and retains only safe numeric provider codes", () => withInitialOverwriteOfflineTraffic(async () => {
  for (const status of [403, 408, 429, 503, "network", "body", "redirect"] as const) for (const code of [50013, "private-code"]) {
    let calls = 0
    const observations: RecordedObservation[] = []
    const client = initialOverwriteTestClient(async () => {
      calls++
      if (status === "network") throw new Error("private network")
      const response = jsonResponse({ code, message: "private provider", retry_after: 0.001 }, status === "body" ? 201 : status === "redirect" ? 302 : status)
      if (status === "body") Object.defineProperty(response, "text", { value: async () => { throw new Error("private body") } })
      return response
    }, { maxRetries: 3, sleep: async () => assert.fail("No retry"), observer: recordingObserver(observations) })
    await assert.rejects(client.createGuildChannelWithInitialOverwrites("100", { name: "Reviewed", type: 0, permissionOverwrites: [] }, "private audit reason"), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(JSON.stringify(error), /private|Reviewed|test-discord-token|\/100/)
      if (error instanceof DiscordApiError) assert.equal(error.code, typeof code === "number" ? 50013 : undefined)
      return true
    })
    assert.equal(calls, 1)
    assert.doesNotMatch(JSON.stringify(observations), /private|Reviewed|test-discord-token/)
  }
}))

test("Discord initial overwrite evidence reads stop before aborted callbacks and refuse late body evidence", () => withInitialOverwriteOfflineTraffic(async () => {
  for (const inventory of [false, true]) {
    let calls = 0
    const controller = new AbortController()
    controller.abort(new Error("private preflight cancellation"))
    const client = initialOverwriteTestClient(async () => {
      calls++
      return jsonResponse(inventory ? [initialOverwriteResponse()] : initialOverwriteResponse())
    })
    await assert.rejects(inventory ? client.getGuildChannelCreationInventory("100", { signal: controller.signal }) : client.getCreatedGuildChannel("300", { signal: controller.signal }))
    assert.equal(calls, 0)
    const lateController = new AbortController()
    const options: { signal?: AbortSignal } = { signal: lateController.signal }
    let callbacks = 0
    const lateClient = initialOverwriteTestClient(async () => {
      calls++
      const response = jsonResponse(inventory ? [initialOverwriteResponse()] : initialOverwriteResponse())
      Object.defineProperty(response, "text", { value: async () => {
        delete options.signal
        Object.defineProperty(lateController.signal, "aborted", { get() { callbacks++; return false } })
        lateController.abort(new Error("private late evidence cancellation"))
        return JSON.stringify(inventory ? [initialOverwriteResponse()] : initialOverwriteResponse())
      } })
      return response
    })
    await assert.rejects(inventory ? lateClient.getGuildChannelCreationInventory("100", options) : lateClient.getCreatedGuildChannel("300", options), error => {
      assert.ok(error instanceof Error)
      assert.doesNotMatch(error.message, /private|\/100|\/300/)
      assert.equal("cause" in error, false)
      return true
    })
    assert.equal(calls, 1)
    assert.equal(callbacks, 0)
  }
}))

test("Discord initial overwrite creation caps unique policy rows at100 before dispatch", () => withInitialOverwriteOfflineTraffic(async () => {
  let calls = 0
  const sentRowCounts: number[] = []
  const client = initialOverwriteTestClient(async (_url, init) => {
    calls++
    sentRowCounts.push(JSON.parse(String(init?.body)).permission_overwrites.length)
    return jsonResponse(initialOverwriteResponse(), 201)
  })
  const rows = Array.from({ length: 101 }, (_, index) => ({ id: String(1000 + index), type: 0 as const, allow: "0", deny: "0" }))
  await client.createGuildChannelWithInitialOverwrites("100", { name: "Reviewed", type: 0, permissionOverwrites: rows.slice(0, 100) }, "Reviewed")
  assert.equal(calls, 1)
  assert.deepEqual(sentRowCounts, [100])
  await assert.rejects(client.createGuildChannelWithInitialOverwrites("100", { name: "Reviewed", type: 0, permissionOverwrites: rows }, "Reviewed"), RangeError)
  assert.equal(calls, 1)
}))

async function withStageAssociationOfflineTraffic(run: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("Unexpected global fetch in Stage association test")
  }
  try { await run() } finally {
    globalThis.fetch = original
    assert.equal(calls, 0)
  }
}

function stageAssociationClient(
  fetchImplementation: NonNullable<ConstructorParameters<typeof DiscordClient>[0]["fetchImplementation"]>,
  options: Partial<ConstructorParameters<typeof DiscordClient>[0]> = {},
): DiscordClient {
  return new DiscordClient({
    maxRetries: 0,
    ...options,
    apiBaseUrl: "https://stage-association.invalid/api/v10",
    token: TOKEN,
    fetchImplementation: async (input, init) => {
      assert.equal(new URL(String(input)).hostname, "stage-association.invalid")
      assert.equal(init?.redirect, "error")
      return fetchImplementation(input, init)
    },
  })
}

function stageAssociationResponse(): Record<string, unknown> {
  return { id: "300", channel_id: "200", guild_id: "100", topic: "  cafe\u0301  ", privacy_level: 2, discoverable_disabled: false, guild_scheduled_event_id: "400" }
}

function associatedStageInput() {
  return { channelId: "200", scheduledEventId: "400", topic: "  cafe\u0301  ", sendStartNotification: false }
}

test("Discord Stage association transport sends only the five exact bounded routes and raw payloads", () => withStageAssociationOfflineTraffic(async () => {
  const requests: Array<{ path: string; method: string | undefined; body: unknown; reason: string | null }> = []
  const observations: RecordedObservation[] = []
  const rawEvent = { id: "400", description: null, creator_id: null, unknown: { ordered: [2, 1] } }
  const client = stageAssociationClient(async (url, init) => {
    requests.push({ path: new URL(String(url)).pathname + new URL(String(url)).search, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null, reason: new Headers(init?.headers).get("X-Audit-Log-Reason") })
    if (init?.method === "DELETE") return new Response(null, { status: 204 })
    return jsonResponse(String(url).includes("scheduled-events") ? rawEvent : stageAssociationResponse())
  }, { observer: recordingObserver(observations) })
  assert.deepEqual(await client.createAssociatedStageInstance(associatedStageInput(), "Reviewed / effects"), stageAssociationResponse())
  assert.deepEqual(await client.modifyAssociatedStageInstance("200", { topic: "  cafe\u0301  " }, "Reviewed"), stageAssociationResponse())
  assert.deepEqual(await client.getStageInstanceForAssociation("200"), { kind: "present", raw: stageAssociationResponse() })
  assert.deepEqual(await client.getStageAssociationScheduledEvent("100", "400"), rawEvent)
  await client.deleteAssociatedStageInstance("200", "Reviewed")
  assert.deepEqual(requests, [
    { path: "/api/v10/stage-instances", method: "POST", body: { channel_id: "200", guild_scheduled_event_id: "400", privacy_level: 2, topic: "  cafe\u0301  ", send_start_notification: false }, reason: "Reviewed%20%2F%20effects" },
    { path: "/api/v10/stage-instances/200", method: "PATCH", body: { topic: "  cafe\u0301  " }, reason: "Reviewed" },
    { path: "/api/v10/stage-instances/200", method: "GET", body: null, reason: null },
    { path: "/api/v10/guilds/100/scheduled-events/400", method: "GET", body: null, reason: null },
    { path: "/api/v10/stage-instances/200", method: "DELETE", body: null, reason: "Reviewed" },
  ])
  assert.deepEqual(observations.map(row => row.operation), ["create_associated_stage_instance", "modify_associated_stage_instance", "get_stage_instance_for_association", "get_stage_association_scheduled_event", "delete_associated_stage_instance"])
  assert.doesNotMatch(JSON.stringify(observations), /cafe|Reviewed|\/200|\/400|test-discord-token/)
}))

test("Discord Stage association transport recognizes only numeric404 and numeric10067 as absence", () => withStageAssociationOfflineTraffic(async () => {
  for (const [status, code] of [[404, 10067], [404, 10003], [404, 10070], [404, "10067"], [404, null], [403, 10067]] as const) {
    let calls = 0
    const client = stageAssociationClient(async () => { calls++; return jsonResponse({ code, message: "private provider" }, status) })
    if (status === 404 && code === 10067) assert.deepEqual(await client.getStageInstanceForAssociation("200"), { kind: "absent", status: 404, code: 10067 })
    else await assert.rejects(client.getStageInstanceForAssociation("200"), error => {
      assert.ok(error instanceof DiscordApiError)
      assert.equal(error.code, typeof code === "number" ? code : undefined)
      assert.doesNotMatch(JSON.stringify(error), /private|\/200/)
      return true
    })
    assert.equal(calls, 1)
  }
  const noJson = stageAssociationClient(async () => new Response("private nonJSON", { status: 404 }))
  await assert.rejects(noJson.getStageInstanceForAssociation("200"), DiscordApiError)
}))

test("Discord Stage association transport validates exact own inputs before hostile options with zero callbacks", () => withStageAssociationOfflineTraffic(async () => {
  let calls = 0
  let callbacks = 0
  const client = stageAssociationClient(async () => { calls++; return jsonResponse(stageAssociationResponse()) })
  const getter = Object.defineProperty(associatedStageInput(), "topic", { enumerable: true, get() { callbacks++; return "Changed" } })
  const proxy = new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] } })
  for (const input of [getter, proxy, Object.create(associatedStageInput()), { ...associatedStageInput(), toJSON() { callbacks++; return {} } }, { ...associatedStageInput(), scheduledEventId: "0400" }, { ...associatedStageInput(), channelId: "0200" }, { ...associatedStageInput(), scheduledEventId: undefined }, { ...associatedStageInput(), sendStartNotification: null }, { ...associatedStageInput(), topic: "x".repeat(101) }, { ...associatedStageInput(), topic: "😀".repeat(51) }, { ...associatedStageInput(), topic: "\ud800" }, { ...associatedStageInput(), topic: "\u0000" }, { ...associatedStageInput(), topic: "  " }]) await assert.rejects(client.createAssociatedStageInstance(input as never, "Reviewed"))
  const optionGetter = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
  const signal = new AbortController().signal
  Object.setPrototypeOf(signal, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
  for (const options of [optionGetter, proxy, { signal }, { includeSubscriberCount: true }, { maxResponseBytes: 1e9 }]) await assert.rejects(client.createAssociatedStageInstance(associatedStageInput(), "Reviewed", options as never))
  for (const id of ["0", "0200", "18446744073709551616", "-1"]) {
    await assert.rejects(client.getStageInstanceForAssociation(id))
    await assert.rejects(client.getStageAssociationScheduledEvent("100", id))
    await assert.rejects(client.deleteAssociatedStageInstance(id, "Reviewed"))
  }
  await assert.rejects(client.modifyAssociatedStageInstance("200", { topic: "Reviewed", scheduledEventId: "400" } as never, "Reviewed"))
  await assert.rejects(client.createAssociatedStageInstance(associatedStageInput(), { toString() { callbacks++; return "private" } } as never))
  assert.equal(callbacks, 0)
  assert.equal(calls, 0)
  await client.createAssociatedStageInstance({ ...associatedStageInput(), topic: "😀".repeat(50) }, "Reviewed")
  assert.equal(calls, 1)
}))

test("Discord Stage association transport bounds UTF8 evidence before parsing and retains safe IDs on deeper rejection", () => withStageAssociationOfflineTraffic(async () => {
  for (const event of [false, true]) {
    const maximum = event ? 262_144 : 65_536
    const prefix = '{"id":"300","unknown":"'
    let text = prefix + "x".repeat(maximum - prefix.length - 4) + 'é"}'
    assert.equal(Buffer.byteLength(text), maximum)
    const client = stageAssociationClient(async () => new Response(text, { status: 200 }))
    const invoke = () => event ? client.getStageAssociationScheduledEvent("100", "400") : client.getStageInstanceForAssociation("200")
    await invoke()
    text += " "
    await assert.rejects(invoke, /local response bound/)
  }
  let unknown: unknown = "private"
  for (let depth = 0; depth < 20; depth++) unknown = { unknown }
  for (const raw of [null, [], { id: "300", unknown }, { id: "0300", unknown }]) {
    const client = stageAssociationClient(async () => jsonResponse(raw))
    await assert.rejects(client.createAssociatedStageInstance(associatedStageInput(), "Reviewed"), error => {
      assert.ok(error instanceof Error)
      assert.equal(error.name, "StageAssociationTransportEvidenceError")
      assert.equal((error as unknown as { knownStageInstanceId: string | null }).knownStageInstanceId, raw && !Array.isArray(raw) && raw.id === "300" ? "300" : null)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(JSON.stringify(error), /private|unknown|Reviewed/)
      return true
    })
  }
}))

test("Discord Stage association transport requires exact mutation success statuses and empty204 body", () => withStageAssociationOfflineTraffic(async () => {
  for (const method of ["POST", "PATCH", "DELETE"]) {
    let calls = 0
    const client = stageAssociationClient(async () => { calls++; return jsonResponse(stageAssociationResponse(), method === "DELETE" ? 200 : 201) })
    const invoke = () => method === "POST" ? client.createAssociatedStageInstance(associatedStageInput(), "Reviewed") : method === "PATCH" ? client.modifyAssociatedStageInstance("200", { topic: "Reviewed" }, "Reviewed") : client.deleteAssociatedStageInstance("200", "Reviewed")
    await assert.rejects(invoke, /unexpected success status/)
    assert.equal(calls, 1)
  }
  const client = stageAssociationClient(async () => {
    const response = new Response(null, { status: 204 })
    Object.defineProperty(response, "text", { value: async () => " " })
    return response
  })
  await assert.rejects(client.deleteAssociatedStageInstance("200", "Reviewed"), /unexpected success body/)
}))

test("Discord Stage association transport never retries mutations and suppresses raw error metadata", () => withStageAssociationOfflineTraffic(async () => {
  for (const status of [403, 408, 429, 503, 302, "network", "body"] as const) for (const method of ["POST", "PATCH", "DELETE"]) {
    let calls = 0
    const client = stageAssociationClient(async () => {
      calls++
      if (status === "network") throw new Error("private network cause")
      const response = jsonResponse({ code: "private-code", message: "private provider", retry_after: 0.001 }, status === "body" ? 200 : status)
      if (status === "body") Object.defineProperty(response, "text", { value: async () => { throw new Error("private body") } })
      return response
    }, { maxRetries: 3, sleep: async () => assert.fail("No mutation retry") })
    const invoke = () => method === "POST" ? client.createAssociatedStageInstance(associatedStageInput(), "private audit") : method === "PATCH" ? client.modifyAssociatedStageInstance("200", { topic: "Reviewed" }, "private audit") : client.deleteAssociatedStageInstance("200", "private audit")
    await assert.rejects(invoke, error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(JSON.stringify(error), /private|Reviewed|test-discord-token|\/200/)
      if (error instanceof DiscordApiError) assert.equal(error.code, undefined)
      return true
    })
    assert.equal(calls, 1)
  }
}))

test("Discord Stage association transport captures native cancellation and snapshots before caller mutation", () => withStageAssociationOfflineTraffic(async () => {
  const controller = new AbortController()
  controller.abort(new Error("private early cancellation"))
  let calls = 0
  let callbacks = 0
  const client = stageAssociationClient(async () => { calls++; return jsonResponse(stageAssociationResponse()) })
  for (const invoke of [() => client.createAssociatedStageInstance(associatedStageInput(), "Reviewed", { signal: controller.signal }), () => client.modifyAssociatedStageInstance("200", { topic: "Reviewed" }, "Reviewed", { signal: controller.signal }), () => client.deleteAssociatedStageInstance("200", "Reviewed", { signal: controller.signal }), () => client.getStageInstanceForAssociation("200", { signal: controller.signal }), () => client.getStageAssociationScheduledEvent("100", "400", { signal: controller.signal })]) await assert.rejects(invoke)
  assert.equal(calls, 0)
  for (const event of [false, true]) {
    const late = new AbortController()
    const options: { signal?: AbortSignal } = { signal: late.signal }
    const input = associatedStageInput()
    const lateClient = stageAssociationClient(async (_url, init) => {
      calls++
      input.topic = "Changed"
      if (!event) assert.equal(JSON.parse(String(init?.body)).topic, "  cafe\u0301  ")
      const response = jsonResponse(stageAssociationResponse())
      Object.defineProperty(response, "text", { value: async () => {
        delete options.signal
        Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
        late.abort(new Error("private late cancellation"))
        return JSON.stringify(stageAssociationResponse())
      } })
      return response
    })
    await assert.rejects(event ? lateClient.getStageAssociationScheduledEvent("100", "400", options) : lateClient.createAssociatedStageInstance(input, "Reviewed", options), error => {
      assert.ok(error instanceof Error)
      assert.doesNotMatch(JSON.stringify(error), /private|Changed/)
      if (!event) assert.equal((error as unknown as { knownStageInstanceId: string | null }).knownStageInstanceId, "300")
      return true
    })
  }
  assert.equal(calls, 2)
  assert.equal(callbacks, 0)
}))

test("Discord Stage association transport rejects bounded graph overflow and keeps only numeric provider codes", () => withStageAssociationOfflineTraffic(async () => {
  for (const event of [false, true]) {
    for (const code of [50013, -1, 1.5, "50013", null]) {
      let calls = 0
      const client = stageAssociationClient(async () => {
        calls++
        return jsonResponse({ code, message: "private event or topic" }, 403)
      })
      await assert.rejects(event ? client.getStageAssociationScheduledEvent("100", "400") : client.getStageInstanceForAssociation("200"), error => {
        assert.ok(error instanceof DiscordApiError)
        assert.equal(error.code, code === 50013 ? 50013 : undefined)
        assert.doesNotMatch(JSON.stringify(error), /private|\/200|\/400/)
        return true
      })
      assert.equal(calls, 1)
    }
    for (const raw of [
      { id: "300", values: Array.from({ length: 1001 }, (_, index) => index) },
      { id: "300", values: Object.fromEntries(Array.from({ length: 129 }, (_, index) => [`field${index}`, index])) },
    ]) {
      let calls = 0
      const client = stageAssociationClient(async () => { calls++; return jsonResponse(raw) })
      await assert.rejects(event ? client.getStageAssociationScheduledEvent("100", "400") : client.getStageInstanceForAssociation("200"), error => {
        assert.ok(error instanceof Error)
        assert.equal(error.name, "StageAssociationTransportEvidenceError")
        assert.equal((error as unknown as { reasonCode: string }).reasonCode, event ? "event-response" : "stage-response")
        assert.equal((error as unknown as { knownStageInstanceId: string | null }).knownStageInstanceId, event ? null : "300")
        return true
      })
      assert.equal(calls, 1)
    }
  }
}))

test("Discord Stage association transport refuses non200 read evidence without fallback", () => withStageAssociationOfflineTraffic(async () => {
  for (const event of [false, true]) {
    let calls = 0
    const client = stageAssociationClient(async () => { calls++; return jsonResponse(stageAssociationResponse(), 201) })
    await assert.rejects(event ? client.getStageAssociationScheduledEvent("100", "400") : client.getStageInstanceForAssociation("200"), /unexpected success status/)
    assert.equal(calls, 1)
  }
}))

test("Discord Stage association transport never accepts late-aborted absence or empty DELETE evidence", () => withStageAssociationOfflineTraffic(async () => {
  for (const deletion of [false, true]) {
    const controller = new AbortController()
    let calls = 0
    const client = stageAssociationClient(async () => {
      calls++
      const response = deletion ? new Response(null, { status: 204 }) : jsonResponse({ code: 10067 }, 404)
      Object.defineProperty(response, "text", { value: async () => {
        controller.abort(new Error("private late reason"))
        return deletion ? "" : '{"code":10067}'
      } })
      return response
    })
    await assert.rejects(deletion ? client.deleteAssociatedStageInstance("200", "Reviewed", { signal: controller.signal }) : client.getStageInstanceForAssociation("200", { signal: controller.signal }), error => {
      assert.ok(error instanceof Error)
      assert.equal(error.name, "StageAssociationTransportEvidenceError")
      assert.equal((error as unknown as { reasonCode: string }).reasonCode, "cancelled-after-response")
      assert.doesNotMatch(JSON.stringify(error), /private/)
      return true
    })
    assert.equal(calls, 1)
  }
}))

async function withStageParticipantOfflineTraffic(run: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => { calls++; throw new Error("Unexpected global fetch in Stage participant test") }
  try { await run() } finally { globalThis.fetch = original; assert.equal(calls, 0) }
}

function stageParticipantClient(
  fetchImplementation: NonNullable<ConstructorParameters<typeof DiscordClient>[0]["fetchImplementation"]>,
  options: Partial<ConstructorParameters<typeof DiscordClient>[0]> = {},
): DiscordClient {
  return new DiscordClient({ maxRetries: 0, ...options, apiBaseUrl: "https://stage-participant.invalid/api/v10", token: TOKEN,
    fetchImplementation: async (input, init) => {
      assert.equal(new URL(String(input)).hostname, "stage-participant.invalid")
      assert.equal(init?.redirect, "error")
      return fetchImplementation(input, init)
    } })
}

function stageParticipantResponse(): Record<string, unknown> {
  return { guild_id: "100", channel_id: "200", user_id: "300", session_id: "private-participant-session",
    deaf: false, mute: false, self_deaf: false, self_mute: false, self_video: false, self_stream: null,
    suppress: true, request_to_speak_timestamp: null, member: { user: { id: "300", username: "private-participant-name" } },
    future: { ordered: [2, 1] } }
}

test("Discord Stage participant transport uses exact other-member routes with raw200 and empty204", () => withStageParticipantOfflineTraffic(async () => {
  const requests: Array<{ url: string; method: string | undefined; body: unknown; reason: string | null }> = []
  const observations: RecordedObservation[] = []
  const client = stageParticipantClient(async (url, init) => {
    requests.push({ url: String(url), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null, reason: new Headers(init?.headers).get("X-Audit-Log-Reason") })
    return init?.method === "GET" ? jsonResponse(stageParticipantResponse()) : new Response(null, { status: 204 })
  }, { observer: recordingObserver(observations) })
  assert.deepEqual(await client.getStageParticipantVoiceState("100", "300"), stageParticipantResponse())
  assert.equal(await client.setStageParticipantSuppressed("100", "300", { channelId: "200", suppressed: false }), undefined)
  await client.setStageParticipantSuppressed("100", "300", { channelId: "200", suppressed: true })
  assert.deepEqual(requests, [
    { url: "https://stage-participant.invalid/api/v10/guilds/100/voice-states/300", method: "GET", body: null, reason: null },
    { url: "https://stage-participant.invalid/api/v10/guilds/100/voice-states/300", method: "PATCH", body: { channel_id: "200", suppress: false }, reason: null },
    { url: "https://stage-participant.invalid/api/v10/guilds/100/voice-states/300", method: "PATCH", body: { channel_id: "200", suppress: true }, reason: null },
  ])
  assert.deepEqual(observations.map(row => row.operation), ["get_stage_participant_voice_state", "set_stage_participant_suppressed", "set_stage_participant_suppressed"])
  assert.doesNotMatch(JSON.stringify(observations), /private-participant|\/100|\/300|test-discord-token/)
}))

test("Discord Stage participant transport refuses aliases self routes unknown fields and hostile graphs before callbacks", () => withStageParticipantOfflineTraffic(async () => {
  let calls = 0
  let callbacks = 0
  const client = stageParticipantClient(async () => { calls++; return new Response(null, { status: 204 }) })
  const coercion = { toString() { callbacks++; return "100" } }
  for (const invalid of ["0", "0100", "18446744073709551616", "@me", coercion]) {
    await assert.rejects(client.getStageParticipantVoiceState(invalid as never, "300"))
    await assert.rejects(client.getStageParticipantVoiceState("100", invalid as never))
    await assert.rejects(client.setStageParticipantSuppressed(invalid as never, "300", { channelId: "200", suppressed: false }))
    await assert.rejects(client.setStageParticipantSuppressed("100", invalid as never, { channelId: "200", suppressed: false }))
    await assert.rejects(client.setStageParticipantSuppressed("100", "300", { channelId: invalid, suppressed: false } as never))
  }
  const getter = Object.defineProperty({ channelId: "200" }, "suppressed", { enumerable: true, get() { callbacks++; return false } })
  const proxy = new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] } })
  for (const input of [null, [], proxy, getter, Object.create({ channelId: "200", suppressed: false }),
    { channelId: "200" }, { channelId: "200", suppressed: undefined }, { channelId: null, suppressed: true },
    { channelId: "200", suppressed: "false" }, { channelId: "200", suppressed: null },
    { channelId: "200", suppressed: false, request_to_speak_timestamp: null },
    { channelId: "200", suppressed: false, auditReason: "private reason" },
    { channelId: "200", suppressed: false, toJSON() { callbacks++; return {} } }]) {
    await assert.rejects(client.setStageParticipantSuppressed("100", "300", input as never))
  }
  const optionGetter = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
  const signal = new AbortController().signal
  Object.setPrototypeOf(signal, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
  const ownSignal = new AbortController().signal
  Object.defineProperty(ownSignal, "aborted", { get() { callbacks++; return false } })
  for (const options of [proxy, optionGetter, { signal }, { signal: ownSignal }, { auditReason: "private reason" }, "private reason"]) {
    await assert.rejects(client.setStageParticipantSuppressed("100", "300", { channelId: "200", suppressed: false }, options as never))
    await assert.rejects(client.getStageParticipantVoiceState("100", "300", options as never))
  }
  assert.equal(calls, 0)
  assert.equal(callbacks, 0)
}))

test("Discord Stage participant transport captures immutable input before serialization and exact acknowledgement", () => withStageParticipantOfflineTraffic(async () => {
  const input = { channelId: "200", suppressed: false }
  let calls = 0
  const client = stageParticipantClient(async (_url, init) => {
    calls++
    input.channelId = "201"
    input.suppressed = true
    assert.deepEqual(JSON.parse(String(init?.body)), { channel_id: "200", suppress: false })
    return new Response(null, { status: 204 })
  })
  await client.setStageParticipantSuppressed("100", "300", input)
  assert.equal(calls, 1)
  for (const status of [200, 201, 202]) {
    let attempted = 0
    const invalid = stageParticipantClient(async () => { attempted++; return jsonResponse(stageParticipantResponse(), status) })
    await assert.rejects(invalid.setStageParticipantSuppressed("100", "300", { channelId: "200", suppressed: true }), /unexpected success status/)
    assert.equal(attempted, 1)
  }
  for (const status of [201, 204]) {
    let attempted = 0
    const invalid = stageParticipantClient(async () => {
      attempted++
      return status === 204 ? new Response(null, { status }) : jsonResponse(stageParticipantResponse(), status)
    })
    await assert.rejects(invalid.getStageParticipantVoiceState("100", "300"), /unexpected success status/)
    assert.equal(attempted, 1)
  }
  const body = stageParticipantClient(async () => {
    const response = new Response(null, { status: 204 })
    Object.defineProperty(response, "text", { value: async () => " " })
    return response
  })
  await assert.rejects(body.setStageParticipantSuppressed("100", "300", { channelId: "200", suppressed: true }), /unexpected success body/)
}))

test("Discord Stage participant transport bounds raw UTF8 records before parse without inventing observation fields", () => withStageParticipantOfflineTraffic(async () => {
  const cap = 65_536
  const prefix = '{"user_id":"300","unknown":"'
  let text = prefix + "x".repeat(cap - prefix.length - 4) + 'é"}'
  assert.equal(Buffer.byteLength(text), cap)
  const client = stageParticipantClient(async () => new Response(text, { status: 200 }))
  assert.deepEqual(await client.getStageParticipantVoiceState("100", "300"), JSON.parse(text))
  text += " "
  await assert.rejects(client.getStageParticipantVoiceState("100", "300"), /local response bound/)
  for (const raw of [null, [], "private raw", { session_id: "\ud800", field: "private raw" }, { user_id: "300", future: Array.from({ length: 1001 }, (_, index) => index) }]) {
    text = JSON.stringify(raw)
    await assert.rejects(client.getStageParticipantVoiceState("100", "300"), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(String(error), /private raw/)
      return true
    })
  }
  text = "{"
  await assert.rejects(client.getStageParticipantVoiceState("100", "300"))
  const missingOptional = stageParticipantResponse()
  delete missingOptional.guild_id
  delete missingOptional.self_stream
  text = JSON.stringify(missingOptional)
  const observed = await client.getStageParticipantVoiceState("100", "300")
  assert.equal(Object.hasOwn(observed as object, "guild_id"), false)
  assert.equal(Object.hasOwn(observed as object, "self_stream"), false)
}))

test("Discord Stage participant transport never retries GET or PATCH and sanitizes numeric provider diagnostics", () => withStageParticipantOfflineTraffic(async () => {
  for (const method of ["GET", "PATCH"]) for (const status of [403, 404, 408, 429, 503, 302, "network", "body"] as const) {
    for (const code of [10065, "private participant code", -1, 1.5]) {
      let calls = 0
      const observations: RecordedObservation[] = []
      const client = stageParticipantClient(async () => {
        calls++
        if (status === "network") throw new Error("private participant network")
        const response = jsonResponse({ code, message: "private participant provider", retry_after: 0.001 }, status === "body" ? 200 : status)
        if (status === "body") Object.defineProperty(response, "text", { value: async () => { throw new Error("private participant body") } })
        return response
      }, { maxRetries: 3, sleep: async () => assert.fail("No participant transport retry"), observer: recordingObserver(observations) })
      const invoke = () => method === "GET" ? client.getStageParticipantVoiceState("100", "300") : client.setStageParticipantSuppressed("100", "300", { channelId: "200", suppressed: true })
      await assert.rejects(invoke, error => {
        assert.ok(error instanceof Error)
        assert.equal("cause" in error, false)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /private participant|\/100|\/300|test-discord-token/)
        if (error instanceof DiscordApiError) assert.equal(error.code, code === 10065 ? 10065 : undefined)
        return true
      })
      assert.equal(calls, 1)
      assert.doesNotMatch(JSON.stringify(observations), /private participant|test-discord-token/)
    }
  }
}))

test("Discord Stage participant transport captures original native abort and refuses late response evidence", () => withStageParticipantOfflineTraffic(async () => {
  for (const mutation of [false, true]) {
    const early = new AbortController()
    early.abort(new Error("private participant early abort"))
    let calls = 0
    let callbacks = 0
    const client = stageParticipantClient(async () => { calls++; return mutation ? new Response(null, { status: 204 }) : jsonResponse(stageParticipantResponse()) })
    await assert.rejects(mutation ? client.setStageParticipantSuppressed("100", "300", { channelId: "200", suppressed: false }, { signal: early.signal }) : client.getStageParticipantVoiceState("100", "300", { signal: early.signal }))
    assert.equal(calls, 0)
    const late = new AbortController()
    const options: { signal?: AbortSignal } = { signal: late.signal }
    const delayed = stageParticipantClient(async () => {
      calls++
      const response = mutation ? new Response(null, { status: 204 }) : jsonResponse(stageParticipantResponse())
      Object.defineProperty(response, "text", { value: async () => {
        delete options.signal
        Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
        late.abort(new Error("private participant late abort"))
        return mutation ? "" : JSON.stringify(stageParticipantResponse())
      } })
      return response
    })
    await assert.rejects(mutation ? delayed.setStageParticipantSuppressed("100", "300", { channelId: "200", suppressed: false }, options) : delayed.getStageParticipantVoiceState("100", "300", options), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private participant/)
      return true
    })
    assert.equal(calls, 1)
    assert.equal(callbacks, 0)
  }
}))

test("Discord current Stage transport compiles sparse and compound exact self state without time rebasing", () => withStageParticipantOfflineTraffic(async () => {
  const requests: Array<{ path: string; method: string | undefined; body: unknown; reason: string | null }> = []
  const observations: RecordedObservation[] = []
  const client = stageParticipantClient(async (url, init) => {
    requests.push({ path: new URL(String(url)).pathname, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null, reason: new Headers(init?.headers).get("X-Audit-Log-Reason") })
    return init?.method === "GET" ? jsonResponse(stageParticipantResponse()) : new Response(null, { status: 204 })
  }, { observer: recordingObserver(observations) })
  assert.deepEqual(await client.getCurrentStageVoiceState("100"), stageParticipantResponse())
  for (const input of [
    { channelId: "200", suppressed: false },
    { channelId: "200", suppressed: true },
    { channelId: "200", requestToSpeakTimestamp: null },
    { channelId: "200", requestToSpeakTimestamp: "2037-01-02T05:04:05.123456789+02:00" },
    { channelId: "200", suppressed: false, requestToSpeakTimestamp: "1999-01-02T03:04:05Z" },
    { channelId: "200", suppressed: true, requestToSpeakTimestamp: null },
  ]) assert.equal(await client.setCurrentStageState("100", input), undefined)
  assert.deepEqual(requests.map(row => row.body), [null, { channel_id: "200", suppress: false }, { channel_id: "200", suppress: true },
    { channel_id: "200", request_to_speak_timestamp: null }, { channel_id: "200", request_to_speak_timestamp: "2037-01-02T03:04:05.123456789Z" },
    { channel_id: "200", suppress: false, request_to_speak_timestamp: "1999-01-02T03:04:05.000Z" }, { channel_id: "200", suppress: true, request_to_speak_timestamp: null }])
  assert.ok(requests.every(row => row.path === "/api/v10/guilds/100/voice-states/@me" && row.reason === null))
  assert.deepEqual(requests.map(row => row.method), ["GET", "PATCH", "PATCH", "PATCH", "PATCH", "PATCH", "PATCH"])
  assert.deepEqual(observations.map(row => row.operation), ["get_current_stage_voice_state", ...Array(6).fill("set_current_stage_state")])
  assert.doesNotMatch(JSON.stringify(observations), /private-participant|\/100|\/200|2037-|1999-|test-discord-token/u)
}))

test("Discord current Stage transport rejects empty undefined raw or hostile selectors before HTTP and callbacks", () => withStageParticipantOfflineTraffic(async () => {
  let calls = 0
  let callbacks = 0
  const client = stageParticipantClient(async () => { calls++; return new Response(null, { status: 204 }) })
  const coercion = { toString() { callbacks++; return "100" } }
  for (const invalid of ["0", "0100", "18446744073709551616", "@me", coercion]) {
    await assert.rejects(client.getCurrentStageVoiceState(invalid as never))
    await assert.rejects(client.setCurrentStageState(invalid as never, { channelId: "200", suppressed: false }))
    await assert.rejects(client.setCurrentStageState("100", { channelId: invalid, suppressed: false } as never))
  }
  const getter = Object.defineProperty({ channelId: "200" }, "requestToSpeakTimestamp", { enumerable: true, get() { callbacks++; return null } })
  const proxy = new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] } })
  for (const input of [null, [], proxy, getter, Object.create({ channelId: "200", suppressed: false }),
    { channelId: "200" }, { channelId: "200", suppressed: undefined }, { channelId: "200", requestToSpeakTimestamp: undefined },
    { channelId: "200", suppressed: true, requestToSpeakTimestamp: undefined }, { channelId: "200", suppressed: null },
    { channelId: "200", suppressed: "false" }, { channelId: "200", requestToSpeakTimestamp: "2026-02-30T00:00:00Z" },
    { channelId: "200", requestToSpeakTimestamp: "2030-01-01T00:00:00" }, { channelId: "200", requestToSpeakTimestamp: coercion },
    { channelId: "200", suppressed: false, userId: "300" }, { channelId: "200", suppress: false },
    { channelId: "200", suppressed: false, request_to_speak_timestamp: null }, { channelId: "200", suppressed: false, auditReason: "private reason" },
    { channelId: "200", suppressed: false, toJSON() { callbacks++; return {} } }]) {
    await assert.rejects(client.setCurrentStageState("100", input as never))
  }
  const optionGetter = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
  for (const options of [proxy, optionGetter, { signal: proxy }, { userId: "300" }, "private reason"]) {
    await assert.rejects(client.getCurrentStageVoiceState("100", options as never))
    await assert.rejects(client.setCurrentStageState("100", { channelId: "200", suppressed: false }, options as never))
  }
  assert.equal(callbacks, 0)
  assert.equal(calls, 0)
}))

test("Discord current Stage transport snapshots selected input and requires exact status and empty acknowledgement", () => withStageParticipantOfflineTraffic(async () => {
  const input = { channelId: "200", suppressed: false, requestToSpeakTimestamp: "2037-01-02T05:04:05.123456789+02:00" }
  let calls = 0
  const client = stageParticipantClient(async (_url, init) => {
    calls++
    input.channelId = "201"
    input.suppressed = true
    input.requestToSpeakTimestamp = "2038-01-01T00:00:00Z"
    assert.deepEqual(JSON.parse(String(init?.body)), { channel_id: "200", suppress: false, request_to_speak_timestamp: "2037-01-02T03:04:05.123456789Z" })
    return new Response(null, { status: 204 })
  })
  await client.setCurrentStageState("100", input)
  assert.equal(calls, 1)
  for (const status of [200, 201, 202]) {
    const invalid = stageParticipantClient(async () => jsonResponse(stageParticipantResponse(), status))
    await assert.rejects(invalid.setCurrentStageState("100", { channelId: "200", suppressed: true }), /unexpected success status/u)
  }
  for (const status of [201, 204]) {
    const invalid = stageParticipantClient(async () => status === 204 ? new Response(null, { status }) : jsonResponse(stageParticipantResponse(), status))
    await assert.rejects(invalid.getCurrentStageVoiceState("100"), /unexpected success status/u)
  }
  for (const body of [" ", "{}", "private body"]) {
    const invalid = stageParticipantClient(async () => {
      const response = new Response(null, { status: 204 })
      Object.defineProperty(response, "text", { value: async () => body })
      return response
    })
    await assert.rejects(invalid.setCurrentStageState("100", { channelId: "200", requestToSpeakTimestamp: null }), /unexpected success body/u)
  }
}))

test("Discord current Stage transport bounds accepted raw UTF8 records before JSON and preserves missing evidence", () => withStageParticipantOfflineTraffic(async () => {
  const cap = 65_536
  const prefix = '{"user_id":"300","unknown":"'
  let text = prefix + "x".repeat(cap - prefix.length - 4) + 'é"}'
  assert.equal(Buffer.byteLength(text), cap)
  const client = stageParticipantClient(async () => new Response(text, { status: 200 }))
  assert.deepEqual(await client.getCurrentStageVoiceState("100"), JSON.parse(text))
  text += " "
  await assert.rejects(client.getCurrentStageVoiceState("100"), /local response bound/u)
  for (const raw of [null, [], "private raw", { session_id: "\ud800" }, { future: Array.from({ length: 1_001 }, (_, index) => index) }]) {
    text = JSON.stringify(raw)
    await assert.rejects(client.getCurrentStageVoiceState("100"), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(String(error), /private raw/u)
      return true
    })
  }
  text = "{"
  await assert.rejects(client.getCurrentStageVoiceState("100"))
  text = "{}"
  assert.deepEqual(await client.getCurrentStageVoiceState("100"), {})
  const partial = stageParticipantResponse()
  delete partial.guild_id
  delete partial.self_stream
  text = JSON.stringify(partial)
  assert.deepEqual(await client.getCurrentStageVoiceState("100"), partial)
}))

test("Discord current Stage transport sanitizes errors and never retries reads or mutations", () => withStageParticipantOfflineTraffic(async () => {
  for (const mutation of [false, true]) for (const status of [403, 404, 408, 429, 503, 302, "network", "body"] as const) {
    for (const code of [10065, "private self code", "10065", -1, 1.5]) {
      let calls = 0
      const observations: RecordedObservation[] = []
      const client = stageParticipantClient(async () => {
        calls++
        if (status === "network") throw new Error("private self network")
        const response = jsonResponse({ code, message: "private self provider", retry_after: 0.001 }, status === "body" ? 200 : status)
        if (status === "body") Object.defineProperty(response, "text", { value: async () => { throw new Error("private self body") } })
        return response
      }, { maxRetries: 3, sleep: async () => assert.fail("No self Stage transport retry"), observer: recordingObserver(observations) })
      await assert.rejects(mutation ? client.setCurrentStageState("100", { channelId: "200", suppressed: true }) : client.getCurrentStageVoiceState("100"), error => {
        assert.ok(error instanceof Error)
        assert.equal("cause" in error, false)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /private self|\/100|\/200|test-discord-token/u)
        if (error instanceof DiscordApiError) assert.equal(error.code, code === 10065 ? 10065 : undefined)
        return true
      })
      assert.equal(calls, 1)
      assert.doesNotMatch(JSON.stringify(observations), /private self|test-discord-token/u)
    }
  }
}))

test("Discord current Stage transport retains original native cancellation and rejects late acknowledgement or read evidence", () => withStageParticipantOfflineTraffic(async () => {
  for (const mutation of [false, true]) {
    const early = new AbortController()
    early.abort(new Error("private self early abort"))
    let calls = 0
    let callbacks = 0
    const client = stageParticipantClient(async () => { calls++; return mutation ? new Response(null, { status: 204 }) : jsonResponse(stageParticipantResponse()) })
    await assert.rejects(mutation ? client.setCurrentStageState("100", { channelId: "200", suppressed: false }, { signal: early.signal }) : client.getCurrentStageVoiceState("100", { signal: early.signal }))
    assert.equal(calls, 0)
    const late = new AbortController()
    const options: { signal?: AbortSignal } = { signal: late.signal }
    const delayed = stageParticipantClient(async () => {
      calls++
      const response = mutation ? new Response(null, { status: 204 }) : jsonResponse(stageParticipantResponse())
      Object.defineProperty(response, "text", { value: async () => {
        delete options.signal
        Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
        late.abort(new Error("private self late abort"))
        return mutation ? "" : JSON.stringify(stageParticipantResponse())
      } })
      return response
    })
    await assert.rejects(mutation ? delayed.setCurrentStageState("100", { channelId: "200", suppressed: false }, options) : delayed.getCurrentStageVoiceState("100", options), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private self/u)
      return true
    })
    assert.equal(calls, 1)
    assert.equal(callbacks, 0)
  }
}))

test("Discord current Stage transport refuses altered native signal prototypes and dependency containers without callbacks", () => withStageParticipantOfflineTraffic(async () => {
  let calls = 0
  let callbacks = 0
  const client = stageParticipantClient(async () => { calls++; return new Response(null, { status: 204 }) })
  const prototype = new AbortController().signal
  Object.setPrototypeOf(prototype, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
  const own = new AbortController().signal
  Object.defineProperty(own, "aborted", { get() { callbacks++; return false } })
  const controller = new AbortController()
  AbortSignal.any([controller.signal]).addEventListener("abort", () => undefined)
  const dependency = Reflect.ownKeys(controller.signal).find(key => typeof key === "symbol" && utilTypes.isSet(Object.getOwnPropertyDescriptor(controller.signal, key)?.value))
  assert.ok(dependency)
  Object.defineProperty(controller.signal, dependency, { value: { add() { callbacks++ } } })
  for (const signal of [prototype, own, controller.signal]) {
    await assert.rejects(client.getCurrentStageVoiceState("100", { signal }))
    await assert.rejects(client.setCurrentStageState("100", { channelId: "200", suppressed: false }, { signal }))
  }
  assert.equal(calls, 0)
  assert.equal(callbacks, 0)
}))

async function withMoveSyncOfflineTraffic(run: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => { calls++; throw new Error("Unexpected global fetch in move-sync test") }
  try { await run() } finally { globalThis.fetch = original; assert.equal(calls, 0) }
}

function moveSyncClient(
  fetchImplementation: NonNullable<ConstructorParameters<typeof DiscordClient>[0]["fetchImplementation"]>,
  options: Partial<ConstructorParameters<typeof DiscordClient>[0]> = {},
): DiscordClient {
  return new DiscordClient({ maxRetries: 0, ...options, apiBaseUrl: "https://channel-move-sync.invalid/api/v10", token: TOKEN,
    fetchImplementation: async (input, init) => {
      assert.equal(new URL(String(input)).hostname, "channel-move-sync.invalid")
      assert.equal(init?.redirect, "error")
      return fetchImplementation(input, init)
    } })
}

function moveSyncResponse(): Record<string, unknown> {
  return { id: "200", guild_id: "100", type: 0, parent_id: "300", position: 7, name: "private move channel", topic: "private move topic",
    permission_overwrites: [{ id: "400", type: 0, allow: "1024", deny: "2048" }], future: { private: "private move remainder" } }
}

test("Discord move-sync transport uses bounded exact reads and only combined parent policy PATCH with documented reason", () => withMoveSyncOfflineTraffic(async () => {
  const requests: Array<{ path: string; method: string | undefined; body: unknown; reason: string | null }> = []
  const observations: RecordedObservation[] = []
  const reason = "private move review café / category"
  const client = moveSyncClient(async (url, init) => {
    const path = new URL(String(url)).pathname
    requests.push({ path, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null, reason: new Headers(init?.headers).get("X-Audit-Log-Reason") })
    return jsonResponse(path.endsWith("/channels") ? [moveSyncResponse()] : moveSyncResponse())
  }, { observer: recordingObserver(observations) })
  assert.deepEqual(await client.getChannelForMoveSync("200"), moveSyncResponse())
  assert.deepEqual(await client.getGuildChannelsForMoveSync("100"), [moveSyncResponse()])
  const rows = [{ id: "400", type: 0 as const, allow: "1024", deny: "2048" }, { id: "500", type: 1 as const, allow: "0", deny: "0" }]
  assert.deepEqual(await client.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: rows }, reason), moveSyncResponse())
  await client.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: [] }, reason)
  assert.deepEqual(requests, [
    { path: "/api/v10/channels/200", method: "GET", body: null, reason: null },
    { path: "/api/v10/guilds/100/channels", method: "GET", body: null, reason: null },
    { path: "/api/v10/channels/200", method: "PATCH", body: { parent_id: "300", permission_overwrites: rows }, reason: encodeURIComponent(reason) },
    { path: "/api/v10/channels/200", method: "PATCH", body: { parent_id: "300", permission_overwrites: [] }, reason: encodeURIComponent(reason) },
  ])
  assert.deepEqual(observations.map(row => row.operation), ["get_channel_for_move_sync", "get_guild_channels_for_move_sync", "modify_channel_move_sync", "modify_channel_move_sync"])
  assert.doesNotMatch(JSON.stringify(observations), /private move|\/100|\/200|\/300|test-discord-token/u)
}))

test("Discord move-sync transport requires complete canonical unique known channel permission rows within the local hundred-row bound", () => withMoveSyncOfflineTraffic(async () => {
  let calls = 0
  let callbacks = 0
  const client = moveSyncClient(async () => { calls++; return jsonResponse(moveSyncResponse()) })
  const rows = Array.from({ length: 101 }, (_, index) => ({ id: String(1_000 + index), type: 0 as const, allow: "0", deny: "0" }))
  await client.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: rows.slice(0, 100) }, "Reviewed")
  assert.equal(calls, 1)
  await assert.rejects(client.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: rows }, "Reviewed"))
  const row = { id: "400", type: 0, allow: "0", deny: "0" }
  const sparse: unknown[] = Array(1)
  const getter = Object.defineProperty({ ...row }, "allow", { enumerable: true, get() { callbacks++; return "0" } })
  const indexGetter = Object.defineProperty(Array(1), "0", { enumerable: true, get() { callbacks++; return row } })
  const extra = Object.assign([row], { extra: false })
  const rowProxy = new Proxy(row, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] } })
  for (const invalid of [null, sparse, indexGetter, extra, [getter], [rowProxy], [row, { ...row }], [row, { ...row, type: 1 }],
    [{ ...row, id: "0400" }], [{ ...row, id: "0" }], [{ ...row, id: "18446744073709551616" }], [{ ...row, type: 2 }],
    [{ ...row, type: "0" }], [{ ...row, allow: "00" }], [{ ...row, allow: "-1" }], [{ ...row, allow: "+1" }], [{ ...row, allow: " 0" }],
    [{ ...row, allow: 0 }], [{ ...row, allow: null }], [{ ...row, deny: undefined }], [{ ...row, allow: "8" }],
    [{ ...row, allow: "9223372036854775808" }], [{ ...row, allow: "1024", deny: "1024" }], [{ ...row, allow: "0", extra: false }],
    [{ id: "400", type: 0, allow: "0" }]]) {
    await assert.rejects(client.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: invalid } as never, "Reviewed"))
  }
  assert.equal(calls, 1)
  assert.equal(callbacks, 0)
}))

test("Discord move-sync transport captures exact closed input and native options before callbacks and refuses additional selectors", () => withMoveSyncOfflineTraffic(async () => {
  let calls = 0
  let callbacks = 0
  const client = moveSyncClient(async () => { calls++; return jsonResponse(moveSyncResponse()) })
  const coercion = { toString() { callbacks++; return "200" } }
  for (const id of ["0", "0200", "@me", "18446744073709551616", coercion]) {
    await assert.rejects(client.getChannelForMoveSync(id as never))
    await assert.rejects(client.getGuildChannelsForMoveSync(id as never))
    await assert.rejects(client.modifyChannelMoveSync(id as never, { parentId: "300", permissionOverwrites: [] }, "Reviewed"))
    await assert.rejects(client.modifyChannelMoveSync("200", { parentId: id, permissionOverwrites: [] } as never, "Reviewed"))
  }
  const getter = Object.defineProperty({ permissionOverwrites: [] }, "parentId", { enumerable: true, get() { callbacks++; return "300" } })
  const proxy = new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] } })
  for (const input of [null, [], getter, proxy, Object.create({ parentId: "300", permissionOverwrites: [] }),
    { parentId: null, permissionOverwrites: [] }, { parentId: "300" }, { parentId: "300", permissionOverwrites: undefined },
    { parentId: "300", permissionOverwrites: [], lock_permissions: true }, { parentId: "300", permissionOverwrites: [], position: 0 },
    { parentId: "300", permissionOverwrites: [], name: "private name" }, { parentId: "300", permissionOverwrites: [], toJSON() { callbacks++; return {} } }]) {
    await assert.rejects(client.modifyChannelMoveSync("200", input as never, "Reviewed"))
  }
  for (const reason of [undefined, null, "", " ", "\ud800", "x".repeat(513), coercion]) {
    await assert.rejects(client.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: [] }, reason as never), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      return true
    })
  }
  const optionGetter = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
  const signal = new AbortController().signal
  Object.defineProperty(signal, "aborted", { get() { callbacks++; return false } })
  for (const options of [proxy, optionGetter, { signal }, { lockPermissions: true }, "private reason"]) {
    await assert.rejects(client.getChannelForMoveSync("200", options as never))
    await assert.rejects(client.getGuildChannelsForMoveSync("100", options as never))
    await assert.rejects(client.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: [] }, "Reviewed", options as never))
  }
  assert.equal(callbacks, 0)
  assert.equal(calls, 0)
  const row = { id: "400", type: 0 as const, allow: "1024", deny: "2048" }
  const input = { parentId: "300", permissionOverwrites: [row] }
  const captured = moveSyncClient(async (_url, init) => {
    input.parentId = "301"
    row.allow = "0"
    input.permissionOverwrites.length = 0
    assert.deepEqual(JSON.parse(String(init?.body)), { parent_id: "300", permission_overwrites: [{ id: "400", type: 0, allow: "1024", deny: "2048" }] })
    return jsonResponse(moveSyncResponse())
  })
  await captured.modifyChannelMoveSync("200", input, "Reviewed")
}))

test("Discord move-sync transport enforces distinct UTF8 record and whole-inventory caps before JSON without per-row truncation", () => withMoveSyncOfflineTraffic(async () => {
  const recordCap = 65_536
  const inventoryCap = 8 * 1_024 * 1_024
  const prefix = '{"future":"'
  let text = prefix + "x".repeat(recordCap - prefix.length - 4) + 'é"}'
  assert.equal(Buffer.byteLength(text), recordCap)
  const client = moveSyncClient(async () => new Response(text, { status: 200 }))
  assert.deepEqual(await client.getChannelForMoveSync("200"), JSON.parse(text))
  assert.deepEqual(await client.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: [] }, "Reviewed"), JSON.parse(text))
  text += " "
  await assert.rejects(client.getChannelForMoveSync("200"), /local response bound/u)
  await assert.rejects(client.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: [] }, "Reviewed"), /local response bound/u)
  text = '[' + prefix + "x".repeat(inventoryCap - prefix.length - 6) + 'é"}]'
  assert.equal(Buffer.byteLength(text), inventoryCap)
  const inventory = await client.getGuildChannelsForMoveSync("100") as Array<Record<string, unknown>>
  assert.equal(inventory.length, 1)
  assert.ok(Buffer.byteLength(inventory[0]!.future as string) > recordCap)
  text += " "
  await assert.rejects(client.getGuildChannelsForMoveSync("100"), /local response bound/u)
  text = "[]"
  assert.deepEqual(await client.getGuildChannelsForMoveSync("100"), [])
  for (const raw of [null, [], "private move raw", { future: "\ud800" }]) {
    text = JSON.stringify(raw)
    await assert.rejects(client.getChannelForMoveSync("200"))
    await assert.rejects(client.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: [] }, "Reviewed"))
  }
  for (const raw of [null, {}, [null], [[]], ["private move raw"], Array.from({ length: 1_001 }, () => ({}))]) {
    text = JSON.stringify(raw)
    await assert.rejects(client.getGuildChannelsForMoveSync("100"))
  }
  text = "{"
  await assert.rejects(client.getChannelForMoveSync("200"))
}))

test("Discord move-sync transport requires state-bearing200 and never retries or leaks provider text or coercible codes", () => withMoveSyncOfflineTraffic(async () => {
  for (const method of ["exact", "inventory", "mutation"] as const) for (const status of [201, 204, 302, 403, 408, 429, 503, "network", "body"] as const) {
    for (const code of [50013, "50013", "private move code", -1, 1.5]) {
      let calls = 0
      const observations: RecordedObservation[] = []
      const client = moveSyncClient(async () => {
        calls++
        if (status === "network") throw new Error("private move network")
        if (status === 204) return new Response(null, { status })
        const response = jsonResponse({ code, message: "private move provider", retry_after: 0.001 }, status === "body" ? 200 : status)
        if (status === "body") Object.defineProperty(response, "text", { value: async () => { throw new Error("private move body") } })
        return response
      }, { maxRetries: 3, sleep: async () => assert.fail("No move-sync transport retry"), observer: recordingObserver(observations) })
      const invocation = method === "exact" ? client.getChannelForMoveSync("200") : method === "inventory" ? client.getGuildChannelsForMoveSync("100") : client.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: [] }, "private move reason")
      await assert.rejects(invocation, error => {
        assert.ok(error instanceof Error)
        assert.equal("cause" in error, false)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /private move|\/100|\/200|\/300|test-discord-token/u)
        if (error instanceof DiscordApiError) assert.equal(error.code, code === 50013 ? 50013 : undefined)
        return true
      })
      assert.equal(calls, 1)
      assert.doesNotMatch(JSON.stringify(observations), /private move|test-discord-token/u)
    }
  }
}))

test("Discord move-sync transport preserves original cancellation and refuses late read or mutation evidence", () => withMoveSyncOfflineTraffic(async () => {
  for (const method of ["exact", "inventory", "mutation"] as const) {
    const early = new AbortController()
    early.abort(new Error("private move early reason"))
    let calls = 0
    let callbacks = 0
    const client = moveSyncClient(async () => { calls++; return jsonResponse(method === "inventory" ? [moveSyncResponse()] : moveSyncResponse()) })
    const invoke = (target: DiscordClient, options: { signal?: AbortSignal }) => method === "exact" ? target.getChannelForMoveSync("200", options) : method === "inventory" ? target.getGuildChannelsForMoveSync("100", options) : target.modifyChannelMoveSync("200", { parentId: "300", permissionOverwrites: [] }, "Reviewed", options)
    await assert.rejects(invoke(client, { signal: early.signal }))
    assert.equal(calls, 0)
    const late = new AbortController()
    const options: { signal?: AbortSignal } = { signal: late.signal }
    const delayed = moveSyncClient(async () => {
      calls++
      const response = jsonResponse(method === "inventory" ? [moveSyncResponse()] : moveSyncResponse())
      Object.defineProperty(response, "text", { value: async () => {
        delete options.signal
        Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
        late.abort(new Error("private move late reason"))
        return JSON.stringify(method === "inventory" ? [moveSyncResponse()] : moveSyncResponse())
      } })
      return response
    })
    await assert.rejects(invoke(delayed, options), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private move/u)
      return true
    })
    assert.equal(calls, 1)
    assert.equal(callbacks, 0)
  }
}))

async function withTypeConversionOfflineTraffic(run: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => { calls++; throw new Error("Unexpected global fetch in type-conversion test") }
  try { await run() } finally { globalThis.fetch = original; assert.equal(calls, 0) }
}

function typeConversionClient(
  fetchImplementation: NonNullable<ConstructorParameters<typeof DiscordClient>[0]["fetchImplementation"]>,
  options: Partial<ConstructorParameters<typeof DiscordClient>[0]> = {},
): DiscordClient {
  return new DiscordClient({ maxRetries: 0, ...options, apiBaseUrl: "https://channel-type-conversion.invalid/api/v10", token: TOKEN,
    fetchImplementation: async (input, init) => {
      assert.equal(new URL(String(input)).hostname, "channel-type-conversion.invalid")
      assert.equal(init?.redirect, "error")
      return fetchImplementation(input, init)
    } })
}

const TYPE_CONVERSION_WEBHOOK = { id: "400", type: 1, guild_id: "100", channel_id: "200", application_id: null }

test("Discord type-conversion transport uses exact finite dependency reads and a type-only PATCH", () => withTypeConversionOfflineTraffic(async () => {
  const requests: Array<{ path: string; query: string; method: string | undefined; body: unknown; reason: string | null }> = []
  const observations: RecordedObservation[] = []
  const client = typeConversionClient(async (input, init) => {
    const url = new URL(String(input))
    requests.push({ path: url.pathname, query: url.search, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null,
      reason: new Headers(init?.headers).get("X-Audit-Log-Reason") })
    if (url.pathname.endsWith("/webhooks")) return jsonResponse([{ ...TYPE_CONVERSION_WEBHOOK, token: "private-conversion-token", url: "https://private.invalid/token", avatar: "private-conversion-avatar", user: { username: "private-conversion-profile" } }])
    if (url.pathname.endsWith("/channels")) return jsonResponse([moveSyncResponse()])
    if (url.pathname.includes("/threads/")) return jsonResponse({ threads: [], members: [], has_more: false })
    return jsonResponse(moveSyncResponse())
  }, { observer: recordingObserver(observations) })
  assert.deepEqual(await client.getChannelForTypeConversion("200"), moveSyncResponse())
  assert.deepEqual(await client.getGuildChannelsForTypeConversion("100"), [moveSyncResponse()])
  assert.deepEqual(await client.getActiveThreadsForTypeConversion("100"), { threads: [], members: [], has_more: false })
  assert.deepEqual(await client.getArchivedThreadsForTypeConversion("200", "public"), { threads: [], members: [], has_more: false })
  assert.deepEqual(await client.getArchivedThreadsForTypeConversion("200", "private"), { threads: [], members: [], has_more: false })
  assert.deepEqual(await client.getWebhooksForTypeConversion("200"), [{ id: "400", type: 1, guildId: "100", guildObserved: true, channelId: "200", channelObserved: true, applicationId: null, applicationObserved: true, unknownFieldCount: 0, discardedFieldCount: 4 }])
  await client.modifyChannelTypeConversion("200", { type: 5 }, "private conversion café / reason")
  await client.modifyChannelTypeConversion("200", { type: 0 }, "private conversion café / reason")
  assert.deepEqual(requests, [
    { path: "/api/v10/channels/200", query: "", method: "GET", body: null, reason: null },
    { path: "/api/v10/guilds/100/channels", query: "", method: "GET", body: null, reason: null },
    { path: "/api/v10/guilds/100/threads/active", query: "", method: "GET", body: null, reason: null },
    { path: "/api/v10/channels/200/threads/archived/public", query: "?limit=100", method: "GET", body: null, reason: null },
    { path: "/api/v10/channels/200/threads/archived/private", query: "?limit=100", method: "GET", body: null, reason: null },
    { path: "/api/v10/channels/200/webhooks", query: "", method: "GET", body: null, reason: null },
    { path: "/api/v10/channels/200", query: "", method: "PATCH", body: { type: 5 }, reason: encodeURIComponent("private conversion café / reason") },
    { path: "/api/v10/channels/200", query: "", method: "PATCH", body: { type: 0 }, reason: encodeURIComponent("private conversion café / reason") },
  ])
  assert.deepEqual(observations.map(row => row.operation), ["get_channel_for_type_conversion", "get_guild_channels_for_type_conversion", "get_active_threads_for_type_conversion", "get_archived_threads_for_type_conversion", "get_archived_threads_for_type_conversion", "get_webhooks_for_type_conversion", "modify_channel_type_conversion", "modify_channel_type_conversion"])
  assert.doesNotMatch(JSON.stringify(observations), /private-conversion|private conversion|\/100|\/200|test-discord-token/u)
}))

type TypeConversionTransportMethod = "channel" | "inventory" | "active" | "public" | "private" | "webhooks" | "mutation"
function invokeTypeConversion(client: DiscordClient, method: TypeConversionTransportMethod, options: { signal?: AbortSignal } = {}): Promise<unknown> {
  if (method === "channel") return client.getChannelForTypeConversion("200", options)
  if (method === "inventory") return client.getGuildChannelsForTypeConversion("100", options)
  if (method === "active") return client.getActiveThreadsForTypeConversion("100", options)
  if (method === "public" || method === "private") return client.getArchivedThreadsForTypeConversion("200", method, options)
  if (method === "webhooks") return client.getWebhooksForTypeConversion("200", options)
  return client.modifyChannelTypeConversion("200", { type: 5 }, "private conversion reason", options)
}
function typeConversionPayload(method: TypeConversionTransportMethod): unknown {
  if (method === "inventory") return [moveSyncResponse()]
  if (method === "webhooks") return [TYPE_CONVERSION_WEBHOOK]
  if (method === "active" || method === "public" || method === "private") return { threads: [], members: [], has_more: false }
  return moveSyncResponse()
}
const TYPE_CONVERSION_METHODS: readonly TypeConversionTransportMethod[] = ["channel", "inventory", "active", "public", "private", "webhooks", "mutation"]

test("Discord type-conversion transport closes every selector and options graph before callbacks", () => withTypeConversionOfflineTraffic(async () => {
  let calls = 0
  let callbacks = 0
  const client = typeConversionClient(async () => { calls++; return jsonResponse(moveSyncResponse()) })
  const proxy = new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] } })
  const coercible = { toString() { callbacks++; return "200" } }
  for (const id of ["0", "0200", "18446744073709551616", "@me", "200?limit=1", coercible, proxy]) {
    await assert.rejects(client.getChannelForTypeConversion(id as never))
    await assert.rejects(client.getGuildChannelsForTypeConversion(id as never))
    await assert.rejects(client.getActiveThreadsForTypeConversion(id as never))
    await assert.rejects(client.getArchivedThreadsForTypeConversion(id as never, "public"))
    await assert.rejects(client.getWebhooksForTypeConversion(id as never))
    await assert.rejects(client.modifyChannelTypeConversion(id as never, { type: 5 }, "Reviewed"))
  }
  const typeGetter = Object.defineProperty({}, "type", { enumerable: true, get() { callbacks++; return 5 } })
  const serializer = { type: 5, toJSON() { callbacks++; return { type: 0 } } }
  for (const body of [null, [], proxy, typeGetter, serializer, Object.create({ type: 5 }), { type: undefined }, { type: null }, { type: "5" }, { type: 2 }, { type: 15 }, { type: -0 }, { type: 5, topic: "secret" }, { type: 5, parentId: "300" }, { type: 5, permissionOverwrites: [] }, { type: 5, position: 1 }]) await assert.rejects(client.modifyChannelTypeConversion("200", body as never, "Reviewed"))
  for (const kind of [undefined, null, "joined-private", "private?limit=1", "public/extra", "PUBLIC", proxy, coercible]) await assert.rejects(client.getArchivedThreadsForTypeConversion("200", kind as never))
  for (const reason of [undefined, null, "", " ", "\ud800", "x".repeat(513), proxy, coercible]) await assert.rejects(client.modifyChannelTypeConversion("200", { type: 5 }, reason as never))
  const optionGetter = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
  const signal = new AbortController().signal
  Object.defineProperty(signal, "aborted", { get() { callbacks++; return false } })
  for (const options of [proxy, optionGetter, { signal }, { limit: 1 }, { before: "300" }, { after: "300" }, { reason: "secret" }, { withMember: true }]) {
    for (const method of TYPE_CONVERSION_METHODS) await assert.rejects(invokeTypeConversion(client, method, options as never))
  }
  assert.equal(calls, 0)
  assert.equal(callbacks, 0)
  const input = { type: 5 as 0 | 5 }
  const captured = typeConversionClient(async (_url, init) => {
    input.type = 0
    assert.deepEqual(JSON.parse(String(init?.body)), { type: 5 })
    return jsonResponse(moveSyncResponse())
  })
  await captured.modifyChannelTypeConversion("200", input, "Reviewed")
}))

test("Discord type-conversion transport requires strict200 without redirects retries fallback or private provider error values", () => withTypeConversionOfflineTraffic(async () => {
  for (const method of TYPE_CONVERSION_METHODS) for (const status of [201, 204, 302, 403, 404, 408, 429, 503, "network", "body"] as const) {
    for (const code of [50013, "50013", "private-conversion-code", -1, 1.5]) {
      let calls = 0
      const observations: RecordedObservation[] = []
      const client = typeConversionClient(async () => {
        calls++
        if (status === "network") throw new Error("private-conversion-network")
        if (status === 204) return new Response(null, { status })
        const response = jsonResponse({ code, message: "private-conversion-provider", retry_after: 0.001 }, status === "body" ? 200 : status)
        if (status === "body") Object.defineProperty(response, "text", { value: async () => { throw new Error("private-conversion-body") } })
        return response
      }, { maxRetries: 3, sleep: async () => assert.fail("No type-conversion transport retry"), observer: recordingObserver(observations) })
      await assert.rejects(invokeTypeConversion(client, method), error => {
        assert.ok(error instanceof Error)
        assert.equal("cause" in error, false)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /private.conversion|\/100|\/200|test-discord-token/u)
        if (error instanceof DiscordApiError) assert.equal(error.code, code === 50013 ? 50013 : undefined)
        return true
      })
      assert.equal(calls, 1)
      assert.doesNotMatch(JSON.stringify(observations), /private.conversion|test-discord-token/u)
    }
  }
}))

test("Discord type-conversion transport binds original native cancellation before and after every bounded body read", () => withTypeConversionOfflineTraffic(async () => {
  for (const method of TYPE_CONVERSION_METHODS) {
    let calls = 0
    let callbacks = 0
    const early = new AbortController()
    early.abort(new Error("private-conversion-early"))
    const client = typeConversionClient(async () => { calls++; return jsonResponse(typeConversionPayload(method)) })
    await assert.rejects(invokeTypeConversion(client, method, { signal: early.signal }))
    assert.equal(calls, 0)
    const late = new AbortController()
    const options: { signal?: AbortSignal } = { signal: late.signal }
    const delayed = typeConversionClient(async () => {
      calls++
      const response = jsonResponse(typeConversionPayload(method))
      Object.defineProperty(response, "text", { value: async () => {
        delete options.signal
        Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
        late.abort(new Error("private-conversion-late"))
        return JSON.stringify(typeConversionPayload(method))
      } })
      return response
    })
    await assert.rejects(invokeTypeConversion(delayed, method, options), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-conversion/u)
      return true
    })
    assert.equal(calls, 1)
    assert.equal(callbacks, 0)
  }
}))

test("Discord type-conversion transport applies UTF8 record and whole dependency bounds before JSON without per-row truncation", () => withTypeConversionOfflineTraffic(async () => {
  const recordCap = 65_536
  const dependencyCap = 8 * 1_024 * 1_024
  for (const method of TYPE_CONVERSION_METHODS) {
    const cap = method === "channel" || method === "mutation" ? recordCap : dependencyCap
    const template = method === "inventory" ? [{ future: "" }] : method === "webhooks" ? [{ ...TYPE_CONVERSION_WEBHOOK, future: "" }] : { future: "" }
    const encoded = JSON.stringify(template)
    const replacement = "x".repeat(cap - Buffer.byteLength(encoded) - 2) + "é"
    let text = encoded.replace('"future":""', `"future":"${replacement}"`)
    assert.equal(Buffer.byteLength(text), cap)
    const client = typeConversionClient(async () => new Response(text, { status: 200 }))
    const value = await invokeTypeConversion(client, method)
    if (method === "webhooks") {
      assert.equal((value as Array<{ unknownFieldCount: number }>)[0]?.unknownFieldCount, 1)
      assert.doesNotMatch(JSON.stringify(value), /future|xxxx/u)
    } else assert.deepEqual(value, JSON.parse(text))
    text += " "
    await assert.rejects(invokeTypeConversion(client, method), /local response bound/u)
  }
  for (const method of TYPE_CONVERSION_METHODS) {
    let text = "{"
    const client = typeConversionClient(async () => new Response(text, { status: 200 }))
    for (const raw of [null, "private-conversion-raw", method === "inventory" || method === "webhooks" ? {} : [], { future: "\ud800" }]) {
      text = JSON.stringify(raw)
      await assert.rejects(invokeTypeConversion(client, method))
    }
    text = "{"
    await assert.rejects(invokeTypeConversion(client, method))
  }
}))

test("Discord type-conversion webhook inventory immediately excludes private fields and preserves known survivor presence", () => withTypeConversionOfflineTraffic(async () => {
  let raw: unknown = [
    { ...TYPE_CONVERSION_WEBHOOK, token: "private-conversion-token", url: "private-conversion-url", avatar: "private-conversion-avatar", name: "private-conversion-name", user: { username: "private-conversion-user" }, source_guild: { name: "private-conversion-source" }, source_channel: { name: "private-conversion-source" }, future: "private-conversion-future" },
    { id: "401", type: 2, channel_id: "200" },
    { id: "402", type: 3, guild_id: null, channel_id: null, application_id: null },
  ]
  const client = typeConversionClient(async () => jsonResponse(raw))
  const projected = await client.getWebhooksForTypeConversion("200")
  assert.deepEqual(projected, [
    { id: "400", type: 1, guildId: "100", guildObserved: true, channelId: "200", channelObserved: true, applicationId: null, applicationObserved: true, unknownFieldCount: 1, discardedFieldCount: 7 },
    { id: "401", type: 2, guildId: null, guildObserved: false, channelId: "200", channelObserved: true, applicationId: null, applicationObserved: false, unknownFieldCount: 0, discardedFieldCount: 0 },
    { id: "402", type: 3, guildId: null, guildObserved: true, channelId: null, channelObserved: true, applicationId: null, applicationObserved: true, unknownFieldCount: 0, discardedFieldCount: 0 },
  ])
  assert.doesNotMatch(JSON.stringify(projected), /private-conversion|token|url|avatar|username|source_guild|source_channel/u)
  for (const row of [
    { ...TYPE_CONVERSION_WEBHOOK, id: "0400" }, { ...TYPE_CONVERSION_WEBHOOK, type: 4 },
    { ...TYPE_CONVERSION_WEBHOOK, channel_id: "300" }, { ...TYPE_CONVERSION_WEBHOOK, guild_id: null },
    { id: "400", type: 1, channel_id: "200" }, { ...TYPE_CONVERSION_WEBHOOK, application_id: "01" },
  ]) { raw = [row]; await assert.rejects(client.getWebhooksForTypeConversion("200")) }
  raw = [TYPE_CONVERSION_WEBHOOK, TYPE_CONVERSION_WEBHOOK]
  await assert.rejects(client.getWebhooksForTypeConversion("200"))
  raw = []
  assert.deepEqual(await client.getWebhooksForTypeConversion("200"), [])
}))

test("Discord type-conversion transport accepts exact thread reads without projection and closes bounded provider containers", () => withTypeConversionOfflineTraffic(async () => {
  let raw: unknown = moveSyncResponse()
  const client = typeConversionClient(async () => jsonResponse(raw))
  for (const type of [10, 11, 12]) {
    raw = { id: "600", guild_id: "100", parent_id: "200", type, name: "private-conversion-thread", thread_metadata: { archived: true }, future: { value: "private-conversion-witness" } }
    assert.deepEqual(await client.getChannelForTypeConversion("600"), raw)
  }
  raw = Array.from({ length: 1_001 }, () => ({}))
  await assert.rejects(client.getGuildChannelsForTypeConversion("100"))
  raw = { threads: Array.from({ length: 1_001 }, () => ({})), members: [], has_more: false }
  await assert.rejects(client.getActiveThreadsForTypeConversion("100"))
  await assert.rejects(client.getArchivedThreadsForTypeConversion("200", "public"))
  raw = Array.from({ length: 16 }, (_, index) => ({ ...TYPE_CONVERSION_WEBHOOK, id: String(index + 1_000) }))
  await assert.rejects(client.getWebhooksForTypeConversion("200"))
  raw = [{ id: "401", type: 2 }]
  assert.deepEqual(await client.getWebhooksForTypeConversion("200"), [{ id: "401", type: 2, guildId: null, guildObserved: false, channelId: null, channelObserved: false, applicationId: null, applicationObserved: false, unknownFieldCount: 0, discardedFieldCount: 0 }])
}))

test("Discord type-conversion transport refuses hostile genuine signal prototypes without reflection callbacks", () => withTypeConversionOfflineTraffic(async () => {
  let callbacks = 0
  let calls = 0
  const controller = new AbortController()
  const prototype = new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype }, get() { callbacks++; return undefined }, ownKeys() { callbacks++; return [] } })
  Object.setPrototypeOf(controller.signal, prototype)
  const client = typeConversionClient(async () => { calls++; return jsonResponse(moveSyncResponse()) })
  for (const method of TYPE_CONVERSION_METHODS) await assert.rejects(invokeTypeConversion(client, method, { signal: controller.signal }))
  assert.equal(calls, 0)
  assert.equal(callbacks, 0)
}))

async function withThreadDiscoveryOfflineTraffic(run: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => { calls++; throw new Error("Unexpected global fetch in thread-discovery test") }
  try { await run() } finally { globalThis.fetch = original; assert.equal(calls, 0) }
}

function threadDiscoveryClient(
  fetchImplementation: NonNullable<ConstructorParameters<typeof DiscordClient>[0]["fetchImplementation"]>,
  options: Partial<ConstructorParameters<typeof DiscordClient>[0]> = {},
): DiscordClient {
  return new DiscordClient({ maxRetries: 0, ...options, apiBaseUrl: "https://thread-discovery.invalid/api/v10", token: TOKEN,
    fetchImplementation: async (input, init) => {
      assert.equal(new URL(String(input)).hostname, "thread-discovery.invalid")
      assert.equal(init?.redirect, "error")
      return fetchImplementation(input, init)
    } })
}

const THREAD_DISCOVERY_PAGE = { threads: [], members: [], has_more: false, total_results: 0 }
const THREAD_DISCOVERY_NOT_READY = { code: 110000, message: "private-thread-discovery-index-message", documents_indexed: 0, retry_after: 7 }

test("Discord thread-discovery transport captures actual search200 or202 independently of response field heuristics", () => withThreadDiscoveryOfflineTraffic(async () => {
  const requests: Array<{ path: string; query: string; method: string | undefined }> = []
  let status = 200
  let raw: unknown = THREAD_DISCOVERY_PAGE
  const client = threadDiscoveryClient(async (input, init) => {
    const url = new URL(String(input))
    requests.push({ path: url.pathname, query: url.search, method: init?.method })
    return jsonResponse(raw, status)
  })
  assert.deepEqual(await client.searchThreadsForDiscovery("200", { limit: 25, offset: 0 }), { status: 200, body: THREAD_DISCOVERY_PAGE })
  status = 202
  raw = THREAD_DISCOVERY_NOT_READY
  assert.deepEqual(await client.searchThreadsForDiscovery("200", { limit: 25, offset: 0 }), { status: 202, body: THREAD_DISCOVERY_NOT_READY })
  status = 200
  assert.deepEqual(await client.searchThreadsForDiscovery("200", { limit: 25, offset: 0 }), { status: 200, body: THREAD_DISCOVERY_NOT_READY })
  status = 202
  raw = THREAD_DISCOVERY_PAGE
  assert.deepEqual(await client.searchThreadsForDiscovery("200", { limit: 25, offset: 0 }), { status: 202, body: THREAD_DISCOVERY_PAGE })
  assert.deepEqual(requests, Array.from({ length: 4 }, () => ({ path: "/api/v10/channels/200/threads/search", query: "?limit=25&offset=0", method: "GET" })))
}))

test("Discord thread-discovery transport compiles literal Unicode false zero repeated tags and correctly typed archive cursors", () => withThreadDiscoveryOfflineTraffic(async () => {
  const urls: URL[] = []
  const observations: RecordedObservation[] = []
  let membership = false
  const client = threadDiscoveryClient(async (input, init) => {
    const url = new URL(String(input))
    urls.push(url)
    assert.equal(init?.method, "GET")
    assert.equal(init?.body, undefined)
    assert.equal(new Headers(init?.headers).get("X-Audit-Log-Reason"), null)
    if (membership) return jsonResponse({ id: "200", user_id: "300", join_timestamp: "2026-11-17T00:00:00Z", flags: 0, member: { user: { username: "private-thread-discovery-profile" } }, user: { username: "private-thread-discovery-profile" }, future: "private-thread-discovery-remainder" })
    return jsonResponse(THREAD_DISCOVERY_PAGE)
  }, { observer: recordingObserver(observations) })
  const name = "  cafe\u0301 / 😀 &?+"
  await client.searchThreadsForDiscovery("200", { name, slop: 0, minId: "300", maxId: "900", tagIds: ["500", "600"], tagSetting: "match_some", archived: false, sortBy: "archive_time", sortOrder: "asc", limit: 25, offset: 0 })
  const query = urls[0]!.searchParams
  assert.deepEqual(Object.fromEntries(query), { name, slop: "0", min_id: "300", max_id: "900", tag: "600", tag_setting: "match_some", archived: "false", sort_by: "archive_time", sort_order: "asc", limit: "25", offset: "0" })
  assert.deepEqual(query.getAll("tag"), ["500", "600"])
  await client.searchThreadsForDiscovery("200", { name: "", slop: 0, tagIds: [], archived: false, limit: 1, offset: 9_975 })
  assert.equal(urls[1]!.searchParams.get("name"), "")
  assert.equal(urls[1]!.searchParams.get("archived"), "false")
  assert.equal(urls[1]!.searchParams.get("slop"), "0")
  assert.equal(urls[1]!.searchParams.has("tag"), false)
  const timestamp = "2026-11-17T12:34:56.123456789+05:30"
  await client.getArchivedThreadsForDiscovery("200", { visibility: "public", limit: 100, before: timestamp })
  await client.getArchivedThreadsForDiscovery("200", { visibility: "private", limit: 2, before: timestamp })
  await client.getArchivedThreadsForDiscovery("200", { visibility: "joined-private", limit: 100, before: "700" })
  assert.deepEqual(urls.slice(2).map(url => ({ path: url.pathname, limit: url.searchParams.get("limit"), before: url.searchParams.get("before") })), [
    { path: "/api/v10/channels/200/threads/archived/public", limit: "100", before: timestamp },
    { path: "/api/v10/channels/200/threads/archived/private", limit: "2", before: timestamp },
    { path: "/api/v10/channels/200/users/@me/threads/archived/private", limit: "100", before: "700" },
  ])
  assert.match(urls[2]!.search, /%2B05%3A30/u)
  assert.deepEqual(await client.getChannelForThreadDiscovery("200"), THREAD_DISCOVERY_PAGE)
  assert.deepEqual(await client.getActiveThreadsForDiscovery("100"), THREAD_DISCOVERY_PAGE)
  membership = true
  const member = await client.getThreadMembershipForDiscovery("200", "300")
  assert.deepEqual(member, { id: "200", user_id: "300", join_timestamp: "2026-11-17T00:00:00Z", flags: 0 })
  assert.equal(urls.at(-1)?.pathname, "/api/v10/channels/200/thread-members/300")
  assert.equal(urls.at(-1)?.search, "?with_member=false")
  assert.doesNotMatch(JSON.stringify(member) + JSON.stringify(observations), /private-thread-discovery|cafe|%2B05|\/100|\/200|\/300|test-discord-token/u)
  assert.deepEqual(observations.map(row => row.operation), ["search_threads_for_discovery", "search_threads_for_discovery", "get_archived_threads_for_discovery", "get_archived_threads_for_discovery", "get_archived_threads_for_discovery", "get_channel_for_thread_discovery", "get_active_threads_for_discovery", "get_thread_membership_for_discovery"])
}))

test("Discord thread-discovery actual-status mode cannot be forged through legacy scalar options", () => withThreadDiscoveryOfflineTraffic(async () => {
  let status = 200
  const client = threadDiscoveryClient(async () => jsonResponse({ id: "200", type: 0 }, status))
  for (const successEnvelope of [true, "true", "thread-discovery-search", Symbol("thread-discovery-search")]) {
    assert.deepEqual(await client.getChannel("200", { successEnvelope, expectedSuccessStatuses: [202] } as never), { id: "200", type: 0 })
  }
  status = 202
  assert.deepEqual(await client.getChannel("200", { successEnvelope: true, expectedSuccessStatuses: [200] } as never), { id: "200", type: 0 })
  let callbacks = 0
  const legacyOptions = Object.defineProperties({}, {
    successEnvelope: { enumerable: true, get() { callbacks++; return true } },
    expectedSuccessStatuses: { enumerable: true, get() { callbacks++; return [200] } },
  })
  assert.deepEqual(await client.getChannel("200", legacyOptions), { id: "200", type: 0 })
  assert.equal(callbacks, 0)
  for (const options of [{ successEnvelope: true }, { expectedSuccessStatuses: [200, 202] }]) await assert.rejects(client.searchThreadsForDiscovery("200", { limit: 25, offset: 0 }, options as never))
}))

type ThreadDiscoveryTransportMethod = "parent" | "active" | "public" | "private" | "joined-private" | "membership" | "search"
const THREAD_DISCOVERY_METHODS: readonly ThreadDiscoveryTransportMethod[] = ["parent", "active", "public", "private", "joined-private", "membership", "search"]
function invokeThreadDiscovery(client: DiscordClient, method: ThreadDiscoveryTransportMethod, options: { signal?: AbortSignal } = {}): Promise<unknown> {
  if (method === "parent") return client.getChannelForThreadDiscovery("200", options)
  if (method === "active") return client.getActiveThreadsForDiscovery("100", options)
  if (method === "membership") return client.getThreadMembershipForDiscovery("200", "300", options)
  if (method === "search") return client.searchThreadsForDiscovery("200", { limit: 25, offset: 0 }, options)
  return client.getArchivedThreadsForDiscovery("200", { visibility: method, limit: 100 }, options)
}
function threadDiscoveryRaw(method: ThreadDiscoveryTransportMethod): Record<string, unknown> {
  return method === "membership" ? { id: "200", user_id: "300", join_timestamp: "2026-11-17T00:00:00Z", flags: 0 } : THREAD_DISCOVERY_PAGE
}

test("Discord thread-discovery transport closes every native query selector ID and options without coercion or callbacks", () => withThreadDiscoveryOfflineTraffic(async () => {
  let calls = 0
  let callbacks = 0
  const client = threadDiscoveryClient(async () => { calls++; return jsonResponse(THREAD_DISCOVERY_PAGE) })
  const proxy = new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] } })
  const coercible = { toString() { callbacks++; return "200" } }
  for (const id of ["0", "0200", "18446744073709551616", "@me", "200?name=x", coercible, proxy]) {
    await assert.rejects(client.getChannelForThreadDiscovery(id as never))
    await assert.rejects(client.getActiveThreadsForDiscovery(id as never))
    await assert.rejects(client.getThreadMembershipForDiscovery(id as never, "300"))
    await assert.rejects(client.getThreadMembershipForDiscovery("200", id as never))
    await assert.rejects(client.getArchivedThreadsForDiscovery(id as never, { visibility: "public", limit: 100 }))
    await assert.rejects(client.searchThreadsForDiscovery(id as never, { limit: 25, offset: 0 }))
  }
  const getter = Object.defineProperty({ limit: 25, offset: 0 }, "name", { enumerable: true, get() { callbacks++; return "private" } })
  const hole = Array(1)
  const tagGetter = Object.defineProperty(Array(1), "0", { enumerable: true, get() { callbacks++; return "300" } })
  const base = { limit: 25, offset: 0 }
  for (const input of [null, [], proxy, getter, Object.create(base), { ...base, toJSON() { callbacks++; return {} } },
    {}, { limit: 25 }, { offset: 0 }, { ...base, limit: 0 }, { ...base, limit: 26 }, { ...base, limit: 1.5 }, { ...base, offset: -1 }, { ...base, offset: 9_976 }, { ...base, offset: -0 },
    { ...base, name: "\ud800" }, { ...base, name: "x".repeat(101) }, { ...base, name: undefined }, { ...base, name: null }, { ...base, name: coercible },
    { ...base, slop: -1 }, { ...base, slop: 101 }, { ...base, slop: 1.5 }, { ...base, archived: "false" }, { ...base, archived: null },
    { ...base, minId: "0300" }, { ...base, maxId: "18446744073709551616" }, { ...base, tagIds: "300,400" }, { ...base, tagIds: hole }, { ...base, tagIds: tagGetter },
    { ...base, tagIds: ["300", "300"] }, { ...base, tagIds: Array.from({ length: 21 }, (_, index) => String(index + 300)) }, { ...base, tagSetting: "all" },
    { ...base, sortBy: "name" }, { ...base, sortOrder: "ascending" }, { ...base, guildId: "100" }, { ...base, includeStarterMessages: true },
    { ...base, acknowledgeIncidentalStarterContent: true }, { ...base, continuation: {} }, { ...base, query: {} }, { ...base, tag: "300" }]) await assert.rejects(client.searchThreadsForDiscovery("200", input as never))
  for (const input of [null, proxy, {}, { visibility: "public" }, { visibility: "public", limit: 1 }, { visibility: "private", limit: 101 },
    { visibility: "joined", limit: 100 }, { visibility: "public", limit: 100, before: "300" }, { visibility: "joined-private", limit: 100, before: "2026-11-17T00:00:00Z" },
    { visibility: "public", limit: 100, before: "2026-02-30T00:00:00Z" }, { visibility: "public", limit: 100, before: undefined }, { visibility: "public", limit: 100, after: "300" },
    { visibility: "public", limit: 100, includeActive: true }]) await assert.rejects(client.getArchivedThreadsForDiscovery("200", input as never))
  const optionGetter = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
  const signal = new AbortController().signal
  Object.defineProperty(signal, "aborted", { get() { callbacks++; return false } })
  for (const options of [proxy, optionGetter, { signal }, { successEnvelope: true }, { expectedSuccessStatuses: [200, 202] }, { includeStarterMessages: true }, { limit: 1 }, { before: "300" }]) {
    for (const method of THREAD_DISCOVERY_METHODS) await assert.rejects(invokeThreadDiscovery(client, method, options as never))
  }
  assert.equal(calls, 0)
  assert.equal(callbacks, 0)
}))

test("Discord thread-discovery transport requires exact accepted status and never retries or exposes provider query/body errors", () => withThreadDiscoveryOfflineTraffic(async () => {
  for (const method of THREAD_DISCOVERY_METHODS) for (const status of [201, 204, 302, 403, 404, 408, 429, 503, "network", "body"] as const) {
    for (const code of [50013, "50013", "private-thread-discovery-code", -1, 1.5]) {
      let calls = 0
      const observations: RecordedObservation[] = []
      const client = threadDiscoveryClient(async () => {
        calls++
        if (status === "network") throw new Error("private-thread-discovery-network")
        if (status === 204) return new Response(null, { status })
        const response = jsonResponse({ code, message: "private-thread-discovery-provider", retry_after: 0.001 }, status === "body" ? 200 : status)
        if (status === "body") Object.defineProperty(response, "text", { value: async () => { throw new Error("private-thread-discovery-body") } })
        return response
      }, { maxRetries: 3, sleep: async () => assert.fail("No discovery retries"), observer: recordingObserver(observations) })
      await assert.rejects(invokeThreadDiscovery(client, method), error => {
        assert.ok(error instanceof Error)
        assert.equal("cause" in error, false)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /private-thread-discovery|\/100|\/200|\/300|test-discord-token/u)
        if (error instanceof DiscordApiError) assert.equal(error.code, code === 50013 ? 50013 : undefined)
        return true
      })
      assert.equal(calls, 1)
      assert.doesNotMatch(JSON.stringify(observations), /private-thread-discovery|test-discord-token/u)
    }
  }
  const client = threadDiscoveryClient(async () => jsonResponse(THREAD_DISCOVERY_PAGE, 202))
  for (const method of THREAD_DISCOVERY_METHODS.filter(method => method !== "search")) await assert.rejects(invokeThreadDiscovery(client, method))
}))

test("Discord thread-discovery transport enforces UTF8 caps before JSON without charging its local search envelope twice", () => withThreadDiscoveryOfflineTraffic(async () => {
  for (const method of THREAD_DISCOVERY_METHODS) {
    const cap = method === "parent" || method === "membership" ? 65_536 : 8 * 1_024 * 1_024
    const template = JSON.stringify({ ...threadDiscoveryRaw(method), future: "" })
    let text = template.replace('"future":""', `"future":"${"x".repeat(cap - Buffer.byteLength(template) - 2)}é"`)
    assert.equal(Buffer.byteLength(text), cap)
    const client = threadDiscoveryClient(async () => new Response(text, { status: 200 }))
    const value = await invokeThreadDiscovery(client, method)
    if (method === "search") assert.deepEqual(value, { status: 200, body: JSON.parse(text) })
    else if (method === "membership") assert.deepEqual(value, threadDiscoveryRaw(method))
    else assert.deepEqual(value, JSON.parse(text))
    text += " "
    await assert.rejects(invokeThreadDiscovery(client, method), /local response bound/u)
    for (const raw of [null, [], "private-thread-discovery-raw", { future: "\ud800" }]) { text = JSON.stringify(raw); await assert.rejects(invokeThreadDiscovery(client, method)) }
    text = "{"
    await assert.rejects(invokeThreadDiscovery(client, method))
  }
  let raw: unknown = { id: "200", user_id: "300", join_timestamp: { user: "private-thread-discovery-profile" }, flags: 0 }
  const member = threadDiscoveryClient(async () => jsonResponse(raw))
  await assert.rejects(member.getThreadMembershipForDiscovery("200", "300"))
  raw = { member: { user: "private-thread-discovery-profile" } }
  assert.deepEqual(await member.getThreadMembershipForDiscovery("200", "300"), {})
}))

test("Discord thread-discovery transport retains original native cancellation and rejects hostile signal prototypes", () => withThreadDiscoveryOfflineTraffic(async () => {
  for (const method of THREAD_DISCOVERY_METHODS) {
    let calls = 0
    let callbacks = 0
    const early = new AbortController()
    early.abort(new Error("private-thread-discovery-early"))
    const client = threadDiscoveryClient(async () => { calls++; return jsonResponse(threadDiscoveryRaw(method)) })
    await assert.rejects(invokeThreadDiscovery(client, method, { signal: early.signal }))
    assert.equal(calls, 0)
    const late = new AbortController()
    const options: { signal?: AbortSignal } = { signal: late.signal }
    const delayed = threadDiscoveryClient(async () => {
      calls++
      const response = jsonResponse(threadDiscoveryRaw(method))
      Object.defineProperty(response, "text", { value: async () => {
        delete options.signal
        Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
        late.abort(new Error("private-thread-discovery-late"))
        return JSON.stringify(threadDiscoveryRaw(method))
      } })
      return response
    })
    await assert.rejects(invokeThreadDiscovery(delayed, method, options), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-thread-discovery/u)
      return true
    })
    assert.equal(calls, 1)
    const hostile = new AbortController().signal
    Object.setPrototypeOf(hostile, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
    await assert.rejects(invokeThreadDiscovery(client, method, { signal: hostile }))
    assert.equal(callbacks, 0)
  }
}))

async function withEventInviteOfflineTraffic(run: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch
  let globalCalls = 0
  globalThis.fetch = async () => {
    globalCalls++
    throw new Error("Unexpected global event-invite fetch")
  }
  try {
    await run()
    assert.equal(globalCalls, 0)
  } finally {
    globalThis.fetch = original
  }
}

function eventInviteClient(fetchImplementation: typeof fetch) {
  return new DiscordClient({
    token: "synthetic-event-invite-token",
    apiBaseUrl: "https://event-invite-client.invalid/api/v10",
    fetchImplementation: async (input, options) => {
      assert.equal(new URL(String(input)).hostname, "event-invite-client.invalid")
      assert.equal(options?.redirect, "error")
      return fetchImplementation(input, options)
    },
    maxRetries: 3,
    sleep: async () => assert.fail("A selected event-invite request must never retry"),
  })
}

const EVENT_INVITE_RAW = {
  type: 0,
  code: "synthetic-event-invite-code",
  guild: { id: "100", name: "private-event-invite-guild-profile" },
  guild_id: "100",
  channel: { id: "200", type: 0, name: "private-event-invite-channel-profile" },
  expires_at: "2026-11-18T00:00:00.123456789Z",
  max_age: 60,
  max_uses: 1,
  uses: 0,
  temporary: false,
  inviter: { id: "300", username: "private-event-invite-inviter-profile" },
  created_at: "2026-11-17T00:00:00.123456789Z",
  roles: [],
  guild_scheduled_event: { id: "400", guild_id: "100", future: { untouched: null } },
}
const EVENT_INVITE_INPUT = { maxAgeSeconds: 60, maxUses: 1, roleIds: [], targetUserIds: null, temporaryMembership: false }

test("Discord event-invite transport creates an ordinary finite invite and preserves raw event-query evidence", () => withEventInviteOfflineTraffic(async () => {
  const trace: Array<{ method: string | undefined; path: string; query: string; body: unknown }> = []
  const client = eventInviteClient(async (input, options) => {
    const url = new URL(String(input))
    trace.push({ method: options?.method, path: url.pathname, query: url.search, body: options?.body ? JSON.parse(String(options.body)) : undefined })
    return jsonResponse(EVENT_INVITE_RAW)
  })
  const created = await client.createChannelEventInvite("200", EVENT_INVITE_INPUT, "local event review")
  assert.deepEqual(created, EVENT_INVITE_RAW)
  assert.equal(Object.isFrozen(created), true)
  assert.deepEqual(trace[0], { method: "POST", path: "/api/v10/channels/200/invites", query: "", body: { max_age: 60, max_uses: 1, temporary: false, unique: true } })
  const observed = await client.getEventInvite(EVENT_INVITE_RAW.code, "400")
  assert.deepEqual(observed, EVENT_INVITE_RAW)
  assert.deepEqual(trace[1], { method: "GET", path: "/api/v10/invites/synthetic-event-invite-code", query: "?guild_scheduled_event_id=400", body: undefined })
}))

type EventInviteTransportMethod = "event" | "create" | "resolve" | "status" | "users" | "inventory"
const EVENT_INVITE_METHODS: readonly EventInviteTransportMethod[] = ["event", "create", "resolve", "status", "users", "inventory"]
const EVENT_INVITE_JOB = { status: 2, total_users: 2, processed_users: 2, created_at: "2026-11-17T00:00:00Z", completed_at: "2026-11-17T00:00:01Z", error_message: null }
function eventInviteRaw(method: EventInviteTransportMethod): unknown {
  if (method === "users") return "user_id\n300\n301\n"
  if (method === "status") return EVENT_INVITE_JOB
  if (method === "inventory") return [EVENT_INVITE_RAW]
  return EVENT_INVITE_RAW
}
function invokeEventInvite(client: DiscordClient, method: EventInviteTransportMethod, options: { signal?: AbortSignal } = {}) {
  if (method === "event") return client.getScheduledEventForInvite("100", "400", options)
  if (method === "create") return client.createChannelEventInvite("200", EVENT_INVITE_INPUT, "local event review", options)
  if (method === "resolve") return client.getEventInvite(EVENT_INVITE_RAW.code, "400", options)
  if (method === "status") return client.getEventInviteTargetUsersJobStatus(EVENT_INVITE_RAW.code, options)
  if (method === "users") return client.getEventInviteTargetUserIds(EVENT_INVITE_RAW.code, options)
  return client.listGuildEventInvites("100", options)
}

test("Discord event-invite transport retains complete native events inventory and separate finite acceptance observations", () => withEventInviteOfflineTraffic(async () => {
  for (const method of EVENT_INVITE_METHODS.filter(value => value !== "create" && value !== "resolve")) {
    const calls: Array<{ path: string; query: string; accept: string | null }> = []
    const client = eventInviteClient(async (input, options) => {
      const url = new URL(String(input))
      calls.push({ path: url.pathname, query: url.search, accept: new Headers(options?.headers).get("Accept") })
      const raw = eventInviteRaw(method)
      return typeof raw === "string" ? new Response(raw, { status: 200 }) : jsonResponse(raw)
    })
    const actual = await invokeEventInvite(client, method)
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.query, "")
    if (method === "users") {
      assert.deepEqual(actual, ["300", "301"])
      assert.equal(calls[0]?.path, "/api/v10/invites/synthetic-event-invite-code/target-users")
      assert.equal(calls[0]?.accept, "text/csv")
    } else if (method === "status") {
      assert.deepEqual(actual, { status: 2, totalUsers: 2, processedUsers: 2, createdAt: "2026-11-17T00:00:00.000Z", completedAt: "2026-11-17T00:00:01.000Z", errorPresent: false, unknownFieldCount: 0 })
      assert.equal(calls[0]?.path, "/api/v10/invites/synthetic-event-invite-code/target-users/job-status")
    } else {
      assert.deepEqual(actual, eventInviteRaw(method))
      assert.equal(Object.isFrozen(actual), true)
      assert.equal(calls[0]?.path, method === "event" ? "/api/v10/guilds/100/scheduled-events/400" : "/api/v10/guilds/100/invites")
    }
  }
  const raw = { type: 0, code: EVENT_INVITE_RAW.code, guild_id: "100", guild: { id: "100" }, channel: { id: "200" }, expires_at: null }
  const client = eventInviteClient(async () => jsonResponse(raw))
  const response = await client.getEventInvite(EVENT_INVITE_RAW.code, "400")
  assert.deepEqual(response, raw)
  for (const key of ["roles", "flags", "target_type", "max_age", "temporary", "guild_scheduled_event"]) assert.equal(Object.hasOwn(response as object, key), false)
}))

test("Discord event-invite transport serializes finite exact-user multipart and persistent role selection from its private snapshot", () => withEventInviteOfflineTraffic(async () => {
  const input = { maxAgeSeconds: 600, maxUses: 3, temporaryMembership: false, roleIds: ["500", "501"], targetUserIds: ["300", "301"] }
  let calls = 0
  const client = eventInviteClient(async (url, options) => {
    calls++
    input.roleIds[0] = "999"
    input.targetUserIds[0] = "998"
    assert.equal(options?.method, "POST")
    assert.equal(new Headers(options?.headers).get("X-Audit-Log-Reason"), "local%20event%20review")
    assert.equal(new Headers(options?.headers).has("Content-Type"), false)
    assert.ok(options?.body instanceof FormData)
    assert.deepEqual([...options.body.keys()], ["payload_json", "target_users_file"])
    assert.deepEqual(JSON.parse(String(options.body.get("payload_json"))), { max_age: 600, max_uses: 3, temporary: false, unique: true, role_ids: ["500", "501"] })
    const file = options.body.get("target_users_file")
    assert.ok(file instanceof Blob)
    assert.equal(await file.text(), "user_id\n300\n301\n")
    const serialized = new Request(url, options)
    const parsed = await serialized.formData()
    assert.deepEqual([...parsed.keys()], ["payload_json", "target_users_file"])
    const parsedFile = parsed.get("target_users_file")
    assert.ok(parsedFile instanceof Blob)
    assert.equal(await parsedFile.text(), "user_id\n300\n301\n")
    assert.equal(Object.hasOwn(JSON.parse(String(options.body.get("payload_json"))), "guild_scheduled_event_id"), false)
    return jsonResponse(EVENT_INVITE_RAW)
  })
  await client.createChannelEventInvite("200", input, "local event review")
  assert.equal(calls, 1)
}))

test("Discord event-invite transport refuses hostile graphs canonical aliases finite bypasses and option callbacks before HTTP", () => withEventInviteOfflineTraffic(async () => {
  let calls = 0
  let callbacks = 0
  const client = eventInviteClient(async () => { calls++; return jsonResponse(EVENT_INVITE_RAW) })
  const badInputs: unknown[] = [null, undefined, [], { ...EVENT_INVITE_INPUT, scheduledEventId: "400" }, { ...EVENT_INVITE_INPUT, maxAgeSeconds: 0 }, { ...EVENT_INVITE_INPUT, maxAgeSeconds: 604_801 }, { ...EVENT_INVITE_INPUT, maxUses: 0 }, { ...EVENT_INVITE_INPUT, temporaryMembership: null }, { ...EVENT_INVITE_INPUT, roleIds: ["0500"] }, { ...EVENT_INVITE_INPUT, roleIds: ["18446744073709551616"] }, { ...EVENT_INVITE_INPUT, targetUserIds: ["300", "300"] }, { ...EVENT_INVITE_INPUT, targetUserIds: [] }, { ...EVENT_INVITE_INPUT, roleIds: ["501", "500"] }]
  const accessor = { ...EVENT_INVITE_INPUT }
  Object.defineProperty(accessor, "maxAgeSeconds", { enumerable: true, get() { callbacks++; return 60 } })
  badInputs.push(accessor, new Proxy({ ...EVENT_INVITE_INPUT }, { ownKeys() { callbacks++; return [] } }), Object.assign(Object.create({ future: true }), EVENT_INVITE_INPUT), { ...EVENT_INVITE_INPUT, toJSON() { callbacks++; return EVENT_INVITE_INPUT } }, { ...EVENT_INVITE_INPUT, roleIds: new Array(1) })
  for (const input of badInputs) await assert.rejects(client.createChannelEventInvite("200", input as never, "local event review"))
  for (const id of ["0", "0100", "18446744073709551616", "", "1/../../invites", new Proxy({}, { get() { callbacks++; return () => "100" } })]) {
    await assert.rejects(client.getScheduledEventForInvite(id as never, "400"))
    await assert.rejects(client.getScheduledEventForInvite("100", id as never))
    await assert.rejects(client.getEventInvite(EVENT_INVITE_RAW.code, id as never))
    await assert.rejects(client.listGuildEventInvites(id as never))
  }
  for (const code of ["", ".", "..", "\ud800", "private\ncode", { toString() { callbacks++; return "code" } }]) await assert.rejects(client.getEventInvite(code as never, "400"))
  for (const method of EVENT_INVITE_METHODS) {
    const accessorOptions = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } })
    for (const options of [accessorOptions, { expectedSuccessStatus: 204 }, { authentication: "none" }, { auditReason: "private-event-invite-reason" }, new Proxy({}, { ownKeys() { callbacks++; return [] } })]) await assert.rejects(invokeEventInvite(client, method, options as never))
  }
  assert.equal(callbacks, 0)
  assert.equal(calls, 0)
}))

test("Discord event-invite transport requires exact200 and never retries or leaks bearer codes private provider values or causes", () => withEventInviteOfflineTraffic(async () => {
  for (const method of EVENT_INVITE_METHODS) {
    for (const status of [201, 202, 204, 400, 408, 429, 503]) {
      let calls = 0
      const client = eventInviteClient(async () => {
        calls++
        return status === 204 ? new Response(null, { status }) : jsonResponse({ code: "private-event-invite-provider-code", message: "private-event-invite-provider-message", retry_after: 0.001 }, status)
      })
      await assert.rejects(invokeEventInvite(client, method), error => {
        assert.ok(error instanceof Error)
        assert.equal("cause" in error, false)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /synthetic-event-invite-code|private-event-invite|synthetic-event-invite-token|\/100|\/200|\/400/u)
        if (error instanceof DiscordApiError) assert.equal(error.code, undefined)
        return true
      })
      assert.equal(calls, 1)
    }
    const network = eventInviteClient(async () => { throw new Error("private-event-invite-network-marker") })
    await assert.rejects(invokeEventInvite(network, method), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-event-invite|synthetic-event-invite-code/u)
      return true
    })
  }
}))

test("Discord event-invite transport caps each raw response before JSON and preserves record versus inventory boundaries", () => withEventInviteOfflineTraffic(async () => {
  for (const method of ["event", "create", "resolve", "inventory"] as const) {
    const cap = method === "inventory" ? 8 * 1_024 * 1_024 : 262_144
    const base = method === "inventory" ? [{ future: "" }] : { future: "" }
    const text = JSON.stringify(base).replace('"future":""', `"future":"${"x".repeat(cap - Buffer.byteLength(JSON.stringify(base)) - 2)}é"`)
    assert.equal(Buffer.byteLength(text), cap)
    let value = text
    const client = eventInviteClient(async () => new Response(value, { status: 200 }))
    assert.deepEqual(await invokeEventInvite(client, method), JSON.parse(text))
    value += " "
    await assert.rejects(invokeEventInvite(client, method), /local response bound/u)
    for (const raw of [null, method === "inventory" ? {} : [], "private-event-invite-body", { future: "\ud800" }]) {
      value = JSON.stringify(raw)
      await assert.rejects(invokeEventInvite(client, method))
    }
    value = "{"
    await assert.rejects(invokeEventInvite(client, method))
  }
  for (const method of ["status", "users"] as const) {
    let value = method === "users" ? "user_id\n300\n300\n" : JSON.stringify({ ...EVENT_INVITE_JOB, processed_users: 3 })
    const client = eventInviteClient(async () => new Response(value, { status: 200 }))
    await assert.rejects(invokeEventInvite(client, method))
    value = "x".repeat(4_097)
    if (method === "users") await assert.rejects(invokeEventInvite(client, method), /local response bound/u)
  }
}))

test("Discord event-invite transport preserves private native cancellation before dispatch and after body acceptance", () => withEventInviteOfflineTraffic(async () => {
  for (const method of EVENT_INVITE_METHODS) {
    let calls = 0
    let callbacks = 0
    const early = new AbortController()
    early.abort(new Error("private-event-invite-abort"))
    const client = eventInviteClient(async () => { calls++; return jsonResponse(eventInviteRaw(method)) })
    await assert.rejects(invokeEventInvite(client, method, { signal: early.signal }))
    assert.equal(calls, 0)
    const late = new AbortController()
    const options: { signal?: AbortSignal } = { signal: late.signal }
    const delayed = eventInviteClient(async () => {
      calls++
      const response = new Response(null, { status: 200 })
      Object.defineProperty(response, "text", { value: async () => {
        delete options.signal
        Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
        late.abort(new Error("private-event-invite-abort"))
        const raw = eventInviteRaw(method)
        return typeof raw === "string" ? raw : JSON.stringify(raw)
      } })
      return response
    })
    await assert.rejects(invokeEventInvite(delayed, method, options), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-event-invite/u)
      return true
    })
    assert.equal(calls, 1)
    const hostile = new AbortController().signal
    Object.setPrototypeOf(hostile, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
    await assert.rejects(invokeEventInvite(client, method, { signal: hostile }))
    assert.equal(callbacks, 0)
  }
}))

test("Discord event-invite transport retains only safe numeric provider codes and fixed private route diagnostics", () => withEventInviteOfflineTraffic(async () => {
  for (const method of EVENT_INVITE_METHODS) {
    for (const code of [50013, "50013", -1, 1.5, Number.MAX_SAFE_INTEGER + 1, null]) {
      const observations: RecordedObservation[] = []
      const client = new DiscordClient({ token: "synthetic-event-invite-token", apiBaseUrl: "https://event-invite-client.invalid/api/v10", observer: recordingObserver(observations), fetchImplementation: async input => {
        assert.equal(new URL(String(input)).hostname, "event-invite-client.invalid")
        return jsonResponse({ code, message: "private-event-invite-provider-message" }, 403)
      } })
      await assert.rejects(invokeEventInvite(client, method), error => {
        assert.ok(error instanceof DiscordApiError)
        assert.equal(error.code, code === 50013 ? 50013 : undefined)
        assert.equal("cause" in error, false)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /synthetic-event-invite-code|private-event-invite-provider/u)
        return true
      })
      assert.ok(observations.length > 0)
      assert.doesNotMatch(JSON.stringify(observations), /synthetic-event-invite-code|private-event-invite-provider|synthetic-event-invite-token/u)
    }
  }
}))

test("Discord event-invite selected job timestamps refuse impossible calendars or missing offsets without legacy date normalization", () => withEventInviteOfflineTraffic(async () => {
  for (const field of ["created_at", "completed_at"] as const) {
    for (const value of ["2026-02-31T00:00:00Z", "2026-02-29T00:00:00Z", "2026-11-17T00:00:00", "2026-11-17T00:00:00+24:00", undefined]) {
      let calls = 0
      const client = eventInviteClient(async () => { calls++; return jsonResponse({ ...EVENT_INVITE_JOB, [field]: value }) })
      await assert.rejects(client.getEventInviteTargetUsersJobStatus(EVENT_INVITE_RAW.code), error => {
        assert.ok(error instanceof Error)
        assert.equal("cause" in error, false)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /synthetic-event-invite-code|2026-02-31/u)
        return true
      })
      assert.equal(calls, 1)
    }
  }
  const pending = eventInviteClient(async () => jsonResponse({ ...EVENT_INVITE_JOB, status: 1, completed_at: null }))
  assert.equal((await pending.getEventInviteTargetUsersJobStatus(EVENT_INVITE_RAW.code)).completedAt, null)
  const leap = eventInviteClient(async () => jsonResponse({ ...EVENT_INVITE_JOB, created_at: "2024-02-29T01:00:00+01:00" }))
  assert.equal((await leap.getEventInviteTargetUsersJobStatus(EVENT_INVITE_RAW.code)).createdAt, "2024-02-29T00:00:00.000Z")
}))

test("Discord event-invite selected audit reasons discard invalid Unicode causes before any HTTP request", () => withEventInviteOfflineTraffic(async () => {
  let calls = 0
  const client = eventInviteClient(async () => { calls++; return jsonResponse(EVENT_INVITE_RAW) })
  await assert.rejects(client.createChannelEventInvite("200", EVENT_INVITE_INPUT, "private-event-invite-audit-\ud800"), error => {
    assert.ok(error instanceof RangeError)
    assert.equal("cause" in error, false)
    assert.doesNotMatch(String(error) + JSON.stringify(error), /private-event-invite-audit|URIError/u)
    return true
  })
  assert.equal(calls, 0)
}))

const STREAM_INVITE_INPUT = {
  maxAgeSeconds: 600,
  maxUses: 3,
  temporaryMembership: false,
  roleIds: [] as string[],
  targetUserIds: null as string[] | null,
  specialTarget: { kind: "stream" as const, userId: "400" },
}
const STREAM_INVITE_RAW = {
  type: 0,
  code: "synthetic-stream-invite-code",
  guild: { id: "100", name: "private-stream-invite-guild" },
  guild_id: "100",
  channel: { id: "200", type: 2 },
  target_type: 1,
  target_user: { id: "400", username: "private-stream-invite-subject" },
  expires_at: "2026-11-23T00:10:00.123456789Z",
}
const STREAM_INVITE_VOICE = {
  guild_id: "100", user_id: "400", channel_id: "200", session_id: "private-stream-session",
  self_stream: true, deaf: false, mute: false, self_deaf: false, self_mute: false,
  self_video: false, suppress: false, request_to_speak_timestamp: null,
  member: { user: { id: "400", username: "private-stream-invite-member" } },
}
type StreamInviteTransportMethod = "voice" | "create" | "resolve"
const STREAM_INVITE_METHODS: readonly StreamInviteTransportMethod[] = ["voice", "create", "resolve"]
function streamInviteClient(fetchImplementation: typeof fetch, observer?: ConstructorParameters<typeof DiscordClient>[0]["observer"]) {
  return new DiscordClient({
    token: "synthetic-stream-invite-token", apiBaseUrl: "https://stream-invite-client.invalid/api/v10",
    fetchImplementation: async (input, options) => {
      assert.equal(new URL(String(input)).hostname, "stream-invite-client.invalid")
      assert.equal(options?.redirect, "error")
      assert.equal(new Headers(options.headers).get("Authorization"), "Bot synthetic-stream-invite-token")
      return fetchImplementation(input, options)
    },
    maxRetries: 3,
    sleep: async () => assert.fail("A selected stream-invite request must never retry"),
    ...(observer ? { observer } : {}),
  })
}
function invokeStreamInvite(client: DiscordClient, method: StreamInviteTransportMethod, options: { signal?: AbortSignal } = {}) {
  if (method === "voice") return client.getInviteTargetVoiceState("100", "400", options)
  if (method === "create") return client.createChannelSpecialInvite("200", STREAM_INVITE_INPUT, "local stream review", options)
  return client.getSpecialInvite(STREAM_INVITE_RAW.code, options)
}
function streamInviteRaw(method: StreamInviteTransportMethod): unknown {
  return method === "voice" ? STREAM_INVITE_VOICE : STREAM_INVITE_RAW
}

test("Discord stream-invite transport preserves private raw voice and explicit invite targets on exact query-free routes", () => withEventInviteOfflineTraffic(async () => {
  const trace: Array<{ method: string | undefined; path: string; query: string; body: unknown }> = []
  const client = streamInviteClient(async (input, options) => {
    const url = new URL(String(input))
    trace.push({ method: options?.method, path: url.pathname, query: url.search, body: options?.body ? JSON.parse(String(options.body)) : undefined })
    return jsonResponse(url.pathname.includes("voice-states") ? STREAM_INVITE_VOICE : STREAM_INVITE_RAW)
  })
  assert.equal(typeof client.getInviteTargetVoiceState, "function", "The selected raw voice API must exist")
  for (const method of STREAM_INVITE_METHODS) {
    const observed = await invokeStreamInvite(client, method)
    assert.deepEqual(observed, streamInviteRaw(method))
    assert.equal(Object.isFrozen(observed), true)
    assert.equal(Object.isFrozen((observed as { target_user?: unknown }).target_user ?? (observed as { member: unknown }).member), true)
  }
  assert.deepEqual(trace, [
    { method: "GET", path: "/api/v10/guilds/100/voice-states/400", query: "", body: undefined },
    { method: "POST", path: "/api/v10/channels/200/invites", query: "", body: { max_age: 600, max_uses: 3, temporary: false, unique: true, target_type: 1, target_user_id: "400" } },
    { method: "GET", path: "/api/v10/invites/synthetic-stream-invite-code", query: "", body: undefined },
  ])
  const sparse = { type: 0, code: STREAM_INVITE_RAW.code, guild: { id: "100" }, channel: { id: "200" }, expires_at: null }
  const raw = await streamInviteClient(async () => jsonResponse(sparse)).getSpecialInvite(STREAM_INVITE_RAW.code)
  assert.deepEqual(raw, sparse)
  for (const key of ["target_type", "target_user", "target_application", "roles", "max_age"]) assert.equal(Object.hasOwn(raw as object, key), false)
  const contradictory = { ...STREAM_INVITE_RAW, target_type: 2, target_application: { id: "700" }, target_user_id: "999" }
  assert.deepEqual(await streamInviteClient(async () => jsonResponse(contradictory)).getSpecialInvite(STREAM_INVITE_RAW.code), contradictory)
}))

test("Discord stream-invite transport preserves the independent acceptance and persistent-role payload matrix from captured input", () => withEventInviteOfflineTraffic(async () => {
  for (const acceptance of [null, ["300", "301"]]) {
    for (const roles of [[], ["500", "501"]]) {
      const input = { ...STREAM_INVITE_INPUT, specialTarget: { kind: "stream" as const, userId: "400" }, roleIds: [...roles], targetUserIds: acceptance ? [...acceptance] : null }
      let calls = 0
      const client = streamInviteClient(async (url, options) => {
        calls++
        input.specialTarget.userId = "999"
        input.roleIds[0] = "998"
        if (input.targetUserIds) input.targetUserIds[0] = "997"
        assert.equal(new Headers(options?.headers).get("X-Audit-Log-Reason"), "local%20stream%20review")
        const expected = { max_age: 600, max_uses: 3, temporary: false, unique: true, target_type: 1, target_user_id: "400", ...(roles.length ? { role_ids: roles } : {}) }
        if (acceptance === null) {
          assert.equal(new Headers(options?.headers).get("Content-Type"), "application/json")
          assert.equal(String(options?.body), JSON.stringify(expected))
          assert.deepEqual(JSON.parse(String(options?.body)), expected)
        } else {
          assert.equal(new Headers(options?.headers).has("Content-Type"), false)
          assert.ok(options?.body instanceof FormData)
          assert.deepEqual([...options.body.keys()], ["payload_json", "target_users_file"])
          const serialized = new Request(url, options)
          const parsed = await serialized.formData()
          assert.deepEqual([...parsed.keys()], ["payload_json", "target_users_file"])
          assert.equal(String(parsed.get("payload_json")), JSON.stringify(expected))
          assert.deepEqual(JSON.parse(String(parsed.get("payload_json"))), expected)
          const file = parsed.get("target_users_file")
          assert.ok(file instanceof File)
          assert.equal(file.name, "target-users.csv")
          assert.equal(file.type, "text/csv")
          assert.equal(await file.text(), "user_id\n300\n301\n")
        }
        return jsonResponse(STREAM_INVITE_RAW)
      })
      await client.createChannelSpecialInvite("200", input, "local stream review")
      assert.equal(calls, 1)
    }
  }
}))

test("Discord stream-invite transport refuses closed input and hostile options without callbacks or HTTP", () => withEventInviteOfflineTraffic(async () => {
  let calls = 0, callbacks = 0
  const client = streamInviteClient(async () => { calls++; return jsonResponse(STREAM_INVITE_RAW) })
  const badTargets: unknown[] = [undefined, null, false, {}, { kind: "stream" }, { kind: "application", userId: "400" }, { kind: "stream", userId: "0400" }, { kind: "stream", userId: "18446744073709551616" }, { kind: "stream", userId: "400", acknowledgeStreamExposure: true }, { kind: "stream", userId: "400", applicationId: "500" }, Object.assign(Object.create({ userId: "400" }), { kind: "stream" }), new Proxy({}, { ownKeys() { callbacks++; return [] } }), Object.defineProperty({ kind: "stream" }, "userId", { enumerable: true, get() { callbacks++; return "400" } })]
  const badInputs: unknown[] = [null, undefined, [], ...badTargets.map(specialTarget => ({ ...STREAM_INVITE_INPUT, specialTarget })), { ...STREAM_INVITE_INPUT, target_type: 1 }, { ...STREAM_INVITE_INPUT, eventAssociation: {} }, { ...STREAM_INVITE_INPUT, maxAgeSeconds: 0 }, { ...STREAM_INVITE_INPUT, maxAgeSeconds: 604_801 }, { ...STREAM_INVITE_INPUT, maxUses: 0 }, { ...STREAM_INVITE_INPUT, maxUses: 101 }, { ...STREAM_INVITE_INPUT, temporaryMembership: null }, { ...STREAM_INVITE_INPUT, roleIds: ["0500"] }, { ...STREAM_INVITE_INPUT, roleIds: ["501", "500"] }, { ...STREAM_INVITE_INPUT, roleIds: ["500", "500"] }, { ...STREAM_INVITE_INPUT, targetUserIds: [] }, { ...STREAM_INVITE_INPUT, targetUserIds: ["300", "300"] }, { ...STREAM_INVITE_INPUT, targetUserIds: ["301", "300"] }, new Proxy({}, { ownKeys() { callbacks++; return [] } }), Object.defineProperty({ ...STREAM_INVITE_INPUT }, "maxUses", { enumerable: true, get() { callbacks++; return 3 } }), { ...STREAM_INVITE_INPUT, roleIds: new Array(1) }]
  const absent = { ...STREAM_INVITE_INPUT } as Partial<typeof STREAM_INVITE_INPUT>
  delete absent.specialTarget
  badInputs.push(absent, Object.assign(Object.create({ specialTarget: STREAM_INVITE_INPUT.specialTarget }), { ...STREAM_INVITE_INPUT }), { ...STREAM_INVITE_INPUT, toJSON() { callbacks++; return STREAM_INVITE_INPUT } })
  badInputs.push(
    { ...STREAM_INVITE_INPUT, roleIds: Array.from({ length: 251 }, (_, index) => String(500 + index)) },
    { ...STREAM_INVITE_INPUT, targetUserIds: Array.from({ length: 101 }, (_, index) => String(300 + index)) },
    { ...STREAM_INVITE_INPUT, roleIds: ["500"], temporaryMembership: true },
  )
  for (const input of badInputs) await assert.rejects(client.createChannelSpecialInvite("200", input as never, "local stream review"))
  for (const id of ["0", "0100", "18446744073709551616", "", "1/../../invites", { toString() { callbacks++; return "100" } }]) {
    await assert.rejects(client.getInviteTargetVoiceState(id as never, "400"))
    await assert.rejects(client.getInviteTargetVoiceState("100", id as never))
    await assert.rejects(client.createChannelSpecialInvite(id as never, STREAM_INVITE_INPUT, "local stream review"))
  }
  for (const code of ["", ".", "..", "\ud800", "private\ncode", "x".repeat(257), { toString() { callbacks++; return "code" } }]) await assert.rejects(client.getSpecialInvite(code as never))
  for (const method of STREAM_INVITE_METHODS) {
    for (const options of [{ expectedSuccessStatus: 204 }, { authentication: "none" }, { automaticRateLimitRetry: true }, { body: {} }, { auditReason: "private-stream-invite" }, Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } }), new Proxy({}, { ownKeys() { callbacks++; return [] } }), Object.create({ signal: new AbortController().signal })]) await assert.rejects(invokeStreamInvite(client, method, options as never))
  }
  for (const reason of [undefined, null, "", "x".repeat(513), "private-stream-invite-\ud800"]) await assert.rejects(client.createChannelSpecialInvite("200", STREAM_INVITE_INPUT, reason as never), error => {
    assert.ok(error instanceof Error)
    assert.equal("cause" in error, false)
    assert.doesNotMatch(String(error), /private-stream-invite|URIError/u)
    return true
  })
  assert.equal(callbacks, 0)
  assert.equal(calls, 0)
}))

test("Discord stream-invite transport requires exact200 and sanitizes fixed-route numeric diagnostics without retry", () => withEventInviteOfflineTraffic(async () => {
  for (const method of STREAM_INVITE_METHODS) {
    for (const status of [201, 202, 204, 400, 408, 429, 503]) {
      for (const code of [50013, "50013", -1, 1.5, Number.MAX_SAFE_INTEGER + 1, null]) {
        let calls = 0
        const observations: RecordedObservation[] = []
        const client = streamInviteClient(async () => { calls++; return status === 204 ? new Response(null, { status }) : jsonResponse({ code, message: "private-stream-invite-provider", retry_after: 0.001 }, status) }, recordingObserver(observations))
        await assert.rejects(invokeStreamInvite(client, method), error => {
          assert.ok(error instanceof Error)
          assert.equal("cause" in error, false)
          if (error instanceof DiscordApiError) assert.equal(error.code, code === 50013 ? 50013 : undefined)
          assert.doesNotMatch(String(error) + JSON.stringify(error) + JSON.stringify(observations), /synthetic-stream-invite|private-stream|\/100|\/200|\/400/u)
          return true
        })
        assert.equal(calls, 1)
      }
    }
    for (const bodyFailure of [false, true]) {
      let calls = 0
      const client = streamInviteClient(async () => {
        calls++
        if (!bodyFailure) throw new Error("private-stream-invite-network")
        const response = new Response(null, { status: 200 })
        Object.defineProperty(response, "text", { value: async () => { throw new Error("private-stream-invite-body") } })
        return response
      })
      await assert.rejects(invokeStreamInvite(client, method), error => {
        assert.ok(error instanceof Error)
        assert.equal("cause" in error, false)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /private-stream|synthetic-stream-invite/u)
        return true
      })
      assert.equal(calls, 1)
    }
  }
}))

test("Discord stream-invite transport bounds raw UTF8 records and graph shape without defaulting absent proof", () => withEventInviteOfflineTraffic(async () => {
  for (const method of STREAM_INVITE_METHODS) {
    const cap = method === "voice" ? 65_536 : 262_144
    const body = JSON.stringify({ future: "" }).replace('"future":""', `"future":"${"x".repeat(cap - Buffer.byteLength(JSON.stringify({ future: "" })) - 2)}é"`)
    assert.equal(Buffer.byteLength(body), cap)
    let value = body, calls = 0
    const client = streamInviteClient(async () => { calls++; return new Response(value, { status: 200 }) })
    assert.deepEqual(await invokeStreamInvite(client, method), JSON.parse(body))
    value = body.replace("é", "éx")
    await assert.rejects(invokeStreamInvite(client, method), /local response bound/u)
    for (const raw of [null, [], "private-stream-invite", { future: "\ud800" }, { future: Array.from({ length: 1001 }, () => 0) }, Object.fromEntries(Array.from({ length: 129 }, (_, index) => [String(index), 0]))]) {
      value = JSON.stringify(raw)
      await assert.rejects(invokeStreamInvite(client, method))
    }
    for (const raw of ["", "{malformed", '{"toJSON":"private-stream-invite"}', '{"__proto__":{}}']) {
      value = raw
      await assert.rejects(invokeStreamInvite(client, method))
    }
    let nested: unknown = null
    for (let i = 0; i < 18; i++) nested = { nested }
    value = JSON.stringify(nested)
    await assert.rejects(invokeStreamInvite(client, method))
    assert.equal(calls, 13)
  }
}))

test("Discord stream-invite transport preserves native private cancellation across mutable caller options", () => withEventInviteOfflineTraffic(async () => {
  let callbacks = 0
  for (const method of STREAM_INVITE_METHODS) {
    let calls = 0
    const early = new AbortController()
    early.abort(new Error("private-stream-invite-abort"))
    const client = streamInviteClient(async () => { calls++; return jsonResponse(streamInviteRaw(method)) })
    await assert.rejects(invokeStreamInvite(client, method, { signal: early.signal }))
    assert.equal(calls, 0)
    const late = new AbortController(), options: { signal?: AbortSignal } = { signal: late.signal }
    const delayed = streamInviteClient(async () => {
      calls++
      const response = new Response(null, { status: 200 })
      Object.defineProperty(response, "text", { value: async () => {
        delete options.signal
        Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
        late.abort(new Error("private-stream-invite-abort"))
        return JSON.stringify(streamInviteRaw(method))
      } })
      return response
    })
    await assert.rejects(invokeStreamInvite(delayed, method, options), error => {
      assert.ok(error instanceof Error)
      assert.equal("cause" in error, false)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-stream|synthetic-stream-invite/u)
      return true
    })
    assert.equal(calls, 1)
    const hostile = new AbortController().signal
    Object.setPrototypeOf(hostile, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
    await assert.rejects(invokeStreamInvite(client, method, { signal: hostile }))
  }
  assert.equal(callbacks, 0)
}))

const EMBEDDED_INVITE_INPUT = { ...STREAM_INVITE_INPUT, specialTarget: { kind: "embedded-application" as const, applicationId: "600" } }
const EMBEDDED_APPLICATION_RAW = { id: "600", flags_new: "131072", flags: 131072, name: "private-embedded-application-name", owner: { id: "900", username: "private-embedded-owner" }, future: { unchanged: true } }
const EMBEDDED_INVITE_RAW = { ...STREAM_INVITE_RAW, code: "synthetic-embedded-invite-code", target_type: 2, target_user: null, target_application: EMBEDDED_APPLICATION_RAW }
type EmbeddedInviteTransportMethod = "current" | "target" | "create" | "resolve"
const EMBEDDED_INVITE_METHODS: readonly EmbeddedInviteTransportMethod[] = ["current", "target", "create", "resolve"]
function invokeEmbeddedInvite(client: DiscordClient, method: EmbeddedInviteTransportMethod, options: { signal?: AbortSignal } = {}) {
  if (method === "current") return client.getCurrentApplicationForInvite(options)
  if (method === "target") return client.getInviteTargetApplication("600", options)
  if (method === "create") return client.createChannelSpecialInvite("200", EMBEDDED_INVITE_INPUT, "local embedded review", options)
  return client.getSpecialInvite(EMBEDDED_INVITE_RAW.code, options)
}

test("Discord embedded-invite transport reads current and exact application metadata once without substituting identity or projecting raw proof", () => withEventInviteOfflineTraffic(async () => {
  const trace: Array<{ method: string | undefined; path: string; query: string }> = []
  const client = streamInviteClient(async (input, options) => {
    const url = new URL(String(input))
    trace.push({ method: options?.method, path: url.pathname, query: url.search })
    return jsonResponse(url.pathname.endsWith("/@me") ? { ...EMBEDDED_APPLICATION_RAW, id: "500" } : EMBEDDED_APPLICATION_RAW)
  })
  assert.equal(typeof client.getCurrentApplicationForInvite, "function", "The selected strict current-application API must exist")
  assert.equal(typeof client.getInviteTargetApplication, "function", "The selected strict exact-application API must exist")
  const own = await client.getCurrentApplicationForInvite()
  const other = await client.getInviteTargetApplication("600")
  assert.deepEqual(own, { ...EMBEDDED_APPLICATION_RAW, id: "500" })
  assert.deepEqual(other, EMBEDDED_APPLICATION_RAW)
  assert.equal(Object.isFrozen(own), true)
  assert.equal(Object.isFrozen((other as typeof EMBEDDED_APPLICATION_RAW).owner), true)
  assert.deepEqual(trace, [
    { method: "GET", path: "/api/v10/applications/@me", query: "" },
    { method: "GET", path: "/api/v10/applications/600", query: "" },
  ])
  const unavailable = { id: "600", owner: null }
  assert.deepEqual(await streamInviteClient(async () => jsonResponse(unavailable)).getInviteTargetApplication("600"), unavailable)
}))

test("Discord embedded-invite transport compiles only application targets through each independent acceptance and role combination", () => withEventInviteOfflineTraffic(async () => {
  for (const applicationId of ["500", "600"]) for (const acceptance of [null, ["300", "301"]]) for (const roleIds of [[], ["700", "701"]]) {
    const input = { ...EMBEDDED_INVITE_INPUT, specialTarget: { kind: "embedded-application" as const, applicationId }, roleIds: [...roleIds], targetUserIds: acceptance === null ? null : [...acceptance] }
    let calls = 0
    const client = streamInviteClient(async (url, options) => {
      calls++
      assert.equal(new URL(String(url)).pathname, "/api/v10/channels/200/invites")
      assert.equal(options?.method, "POST")
      input.specialTarget.applicationId = "999"
      input.roleIds[0] = "998"
      if (input.targetUserIds) input.targetUserIds[0] = "997"
      const expected = { max_age: 600, max_uses: 3, temporary: false, unique: true, target_type: 2, target_application_id: applicationId, ...(roleIds.length ? { role_ids: roleIds } : {}) }
      assert.equal(new Headers(options?.headers).get("X-Audit-Log-Reason"), "local%20embedded%20review")
      if (acceptance === null) {
        assert.equal(new Headers(options?.headers).get("Content-Type"), "application/json")
        assert.deepEqual(JSON.parse(String(options?.body)), expected)
      } else {
        assert.equal(new Headers(options?.headers).has("Content-Type"), false)
        assert.ok(options?.body instanceof FormData)
        const parsed = await new Request(url, options).formData()
        assert.deepEqual([...parsed.keys()], ["payload_json", "target_users_file"])
        assert.deepEqual(JSON.parse(String(parsed.get("payload_json"))), expected)
        const file = parsed.get("target_users_file")
        assert.ok(file instanceof File)
        assert.equal(file.name, "target-users.csv")
        assert.equal(file.type, "text/csv")
        assert.equal(await file.text(), "user_id\n300\n301\n")
      }
      return jsonResponse(EMBEDDED_INVITE_RAW)
    })
    assert.deepEqual(await client.createChannelSpecialInvite("200", input, "local embedded review"), EMBEDDED_INVITE_RAW)
    assert.equal(calls, 1)
  }
  const client = streamInviteClient(async input => {
    assert.equal(new URL(String(input)).pathname, "/api/v10/invites/synthetic-embedded-invite-code")
    assert.equal(new URL(String(input)).search, "")
    return jsonResponse(EMBEDDED_INVITE_RAW)
  })
  assert.deepEqual(await client.getSpecialInvite(EMBEDDED_INVITE_RAW.code), EMBEDDED_INVITE_RAW)
}))

test("Discord embedded-invite transport refuses contradictory public hostile and noncanonical selectors before callbacks or HTTP", () => withEventInviteOfflineTraffic(async () => {
  let callbacks = 0, calls = 0
  const client = streamInviteClient(async () => { calls++; return jsonResponse(EMBEDDED_APPLICATION_RAW) })
  for (const specialTarget of [
    { kind: "embedded-application", applicationId: "600", acknowledgeApplicationLaunch: true },
    { kind: "embedded-application", applicationId: "600", userId: "400" },
    { kind: "stream", applicationId: "600", userId: "400" },
    { kind: "embedded-application", applicationId: undefined },
    { kind: "embedded-application", applicationId: "0600" },
    { kind: "embedded-application", applicationId: "18446744073709551616" },
    { kind: "embedded-application" },
    { kind: "future", applicationId: "600" },
    Object.defineProperty({ kind: "embedded-application" }, "applicationId", { enumerable: true, get() { callbacks++; return "600" } }),
    new Proxy({}, { ownKeys() { callbacks++; return [] } }),
    Object.assign(Object.create({ applicationId: "600" }), { kind: "embedded-application" }),
  ]) await assert.rejects(client.createChannelSpecialInvite("200", { ...EMBEDDED_INVITE_INPUT, specialTarget } as never, "local embedded review"))
  for (const input of [
    { ...EMBEDDED_INVITE_INPUT, target_application_id: "600" }, { ...EMBEDDED_INVITE_INPUT, target_type: 2 },
    { ...EMBEDDED_INVITE_INPUT, maxAgeSeconds: 0 }, { ...EMBEDDED_INVITE_INPUT, maxUses: 0 },
    { ...EMBEDDED_INVITE_INPUT, roleIds: ["700"], temporaryMembership: true },
    { ...EMBEDDED_INVITE_INPUT, targetUserIds: ["300", "300"] },
  ]) await assert.rejects(client.createChannelSpecialInvite("200", input as never, "local embedded review"))
  for (const id of ["0", "0600", "18446744073709551616", "@me", "1/../../applications/@me", { toString() { callbacks++; return "600" } }]) await assert.rejects(client.getInviteTargetApplication(id as never))
  for (const method of EMBEDDED_INVITE_METHODS) for (const options of [
    { authentication: "none" }, { expectedSuccessStatus: 204 }, { automaticRateLimitRetry: true }, { body: {} }, { apiBaseUrl: "https://private-embedded.invalid" },
    Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } }),
    new Proxy({}, { ownKeys() { callbacks++; return [] } }), Object.create({ signal: new AbortController().signal }),
  ]) await assert.rejects(invokeEmbeddedInvite(client, method, options as never))
  assert.equal(callbacks, 0)
  assert.equal(calls, 0)
}))

test("Discord embedded-invite transport requires exact200 and keeps only private-route numeric diagnostics without retries", () => withEventInviteOfflineTraffic(async () => {
  for (const method of EMBEDDED_INVITE_METHODS) {
    for (const status of [201, 202, 204, 400, 408, 429, 503]) for (const code of [50013, "50013", -1, 1.5, Number.MAX_SAFE_INTEGER + 1, null]) {
      let calls = 0
      const observations: RecordedObservation[] = []
      const client = streamInviteClient(async () => { calls++; return status === 204 ? new Response(null, { status }) : jsonResponse({ code, message: "private-embedded-provider", retry_after: 0.001 }, status) }, recordingObserver(observations))
      await assert.rejects(invokeEmbeddedInvite(client, method), error => {
        assert.ok(error instanceof Error)
        assert.equal(Object.hasOwn(error, "cause"), false)
        if (error instanceof DiscordApiError) assert.equal(error.code, code === 50013 ? 50013 : undefined)
        assert.doesNotMatch(String(error) + JSON.stringify(error) + JSON.stringify(observations), /private-embedded|synthetic-embedded-invite-code|synthetic-stream-invite-token|\/600/u)
        return true
      })
      assert.equal(calls, 1)
    }
    for (const bodyFailure of [false, true]) {
      let calls = 0
      const client = streamInviteClient(async () => {
        calls++
        if (!bodyFailure) throw new Error("private-embedded-network")
        const response = new Response(null, { status: 200 })
        Object.defineProperty(response, "text", { value: async () => { throw new Error("private-embedded-body") } })
        return response
      })
      await assert.rejects(invokeEmbeddedInvite(client, method), error => {
        assert.ok(error instanceof Error)
        assert.equal(Object.hasOwn(error, "cause"), false)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /private-embedded/u)
        return true
      })
      assert.equal(calls, 1)
    }
  }
}))

test("Discord embedded-invite transport bounds each raw application and invite graph without inventing missing eligibility", () => withEventInviteOfflineTraffic(async () => {
  for (const method of EMBEDDED_INVITE_METHODS) {
    const cap = 262_144, base = JSON.stringify({ future: "" })
    let body = base.replace('"future":""', `"future":"${"x".repeat(cap - Buffer.byteLength(base) - 2)}é"`)
    const client = streamInviteClient(async () => new Response(body, { status: 200 }))
    assert.equal(Buffer.byteLength(body), cap)
    assert.deepEqual(await invokeEmbeddedInvite(client, method), JSON.parse(body))
    body = body.replace("é", "éx")
    await assert.rejects(invokeEmbeddedInvite(client, method), /local response bound/u)
    for (const raw of [null, [], "private-embedded-body", { future: "\ud800" }, { future: Array(1001).fill(null) }, Object.fromEntries(Array.from({ length: 129 }, (_, index) => [String(index), null]))]) {
      body = JSON.stringify(raw)
      await assert.rejects(invokeEmbeddedInvite(client, method))
    }
    for (const raw of ["", "{malformed", '{"toJSON":"private-embedded"}', '{"__proto__":{}}']) { body = raw; await assert.rejects(invokeEmbeddedInvite(client, method)) }
    let nested: unknown = null
    for (let i = 0; i < 18; i++) nested = { nested }
    body = JSON.stringify(nested)
    await assert.rejects(invokeEmbeddedInvite(client, method))
  }
}))

test("Discord embedded-invite transport retains native private cancellation when caller options and abort properties change", () => withEventInviteOfflineTraffic(async () => {
  let callbacks = 0
  for (const method of EMBEDDED_INVITE_METHODS) {
    let calls = 0
    const early = new AbortController()
    early.abort(new Error("private-embedded-abort"))
    const client = streamInviteClient(async () => { calls++; return jsonResponse(EMBEDDED_APPLICATION_RAW) })
    await assert.rejects(invokeEmbeddedInvite(client, method, { signal: early.signal }))
    assert.equal(calls, 0)
    const late = new AbortController(), options: { signal?: AbortSignal } = { signal: late.signal }
    const delayed = streamInviteClient(async () => {
      calls++
      const response = new Response(null, { status: 200 })
      Object.defineProperty(response, "text", { value: async () => {
        delete options.signal
        Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
        late.abort(new Error("private-embedded-abort"))
        return JSON.stringify(EMBEDDED_APPLICATION_RAW)
      } })
      return response
    })
    await assert.rejects(invokeEmbeddedInvite(delayed, method, options), error => {
      assert.ok(error instanceof Error)
      assert.equal(Object.hasOwn(error, "cause"), false)
      assert.doesNotMatch(String(error) + JSON.stringify(error), /private-embedded/u)
      return true
    })
    assert.equal(calls, 1)
  }
  assert.equal(callbacks, 0)
}))

test("Discord special-invite transport never reads an inherited target discriminant before own-key validation", () => withEventInviteOfflineTraffic(async () => {
  let callbacks = 0, calls = 0
  const client = streamInviteClient(async () => { calls++; return jsonResponse(EMBEDDED_INVITE_RAW) })
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, "kind")
  try {
    Object.defineProperty(Object.prototype, "kind", { configurable: true, get() { callbacks++; return "embedded-application" } })
    for (const specialTarget of [{ applicationId: "600" }, { userId: "400" }]) {
      await assert.rejects(client.createChannelSpecialInvite("200", { ...EMBEDDED_INVITE_INPUT, specialTarget } as never, "local embedded review"))
    }
  } finally {
    if (previous) Object.defineProperty(Object.prototype, "kind", previous)
    else Reflect.deleteProperty(Object.prototype, "kind")
  }
  assert.equal(calls, 0)
  assert.equal(callbacks, 0)
}))

const TARGET_AUDIT_CODE = "synthetic-target-audit-capability"
const TARGET_AUDIT_JOB = { status: 3, total_users: 9000, processed_users: 1, created_at: null, completed_at: null, error_message: "private-target-audit-job-error", future: { value: "private-target-audit-unknown" } }
type InviteTargetAuditTransportMethod = "csv" | "job"
const TARGET_AUDIT_METHODS: readonly InviteTargetAuditTransportMethod[] = ["csv", "job"]
function inviteTargetAuditClient(fetchImplementation: typeof fetch, observer?: ConstructorParameters<typeof DiscordClient>[0]["observer"]) {
  return new DiscordClient({
    token: "synthetic-target-audit-token", apiBaseUrl: "https://target-audit-client.invalid/api/v10",
    fetchImplementation: async (input, options) => {
      assert.equal(new URL(String(input)).hostname, "target-audit-client.invalid")
      assert.equal(options?.method, "GET")
      assert.equal(options?.redirect, "error")
      assert.equal(options?.body, undefined)
      assert.equal(new Headers(options?.headers).get("Authorization"), "Bot synthetic-target-audit-token")
      assert.equal(new Headers(options?.headers).get("X-Audit-Log-Reason"), null)
      return fetchImplementation(input, options)
    },
    maxRetries: 3,
    sleep: async () => assert.fail("An invite target-audit read must never retry"),
    ...(observer ? { observer } : {}),
  })
}
function invokeInviteTargetAudit(client: DiscordClient, method: InviteTargetAuditTransportMethod, options: { signal?: AbortSignal } = {}) {
  return method === "csv" ? client.getInviteTargetUsersForAudit(TARGET_AUDIT_CODE, options) : client.getInviteTargetUsersJobStatusForAudit(TARGET_AUDIT_CODE, options)
}

test("Discord invite target-audit transport preserves complete raw CSV and nullable job metadata without creation projections", () => withEventInviteOfflineTraffic(async () => {
  const csv = `"user_id"\r\n${Array.from({ length: 2000 }, (_, index) => `"${100000 + index}"`).join("\r\n")}\r\n`
  const calls: Array<{ method: string | undefined; path: string; query: string; accept: string | null }> = []
  const client = inviteTargetAuditClient(async (input, options) => {
    const url = new URL(String(input))
    calls.push({ method: options?.method, path: url.pathname, query: url.search, accept: new Headers(options?.headers).get("Accept") })
    return url.pathname.endsWith("job-status") ? jsonResponse(TARGET_AUDIT_JOB) : new Response(csv, { status: 200 })
  })
  assert.equal(typeof client.getInviteTargetUsersForAudit, "function", "The bounded raw recipient CSV audit API must exist")
  assert.equal(typeof client.getInviteTargetUsersJobStatusForAudit, "function", "The bounded raw recipient job audit API must exist")
  assert.ok(Buffer.byteLength(csv) > 4096)
  assert.equal(await client.getInviteTargetUsersForAudit(TARGET_AUDIT_CODE), csv)
  const job = await client.getInviteTargetUsersJobStatusForAudit(TARGET_AUDIT_CODE)
  assert.deepEqual(job, TARGET_AUDIT_JOB)
  assert.equal(Object.isFrozen(job), true)
  assert.equal(Object.isFrozen((job as typeof TARGET_AUDIT_JOB).future), true)
  assert.deepEqual(calls, [
    { method: "GET", path: "/api/v10/invites/synthetic-target-audit-capability/target-users", query: "", accept: "text/csv" },
    { method: "GET", path: "/api/v10/invites/synthetic-target-audit-capability/target-users/job-status", query: "", accept: "application/json" },
  ])
  const incomplete = await inviteTargetAuditClient(async () => jsonResponse({ future: null })).getInviteTargetUsersJobStatusForAudit(TARGET_AUDIT_CODE)
  assert.deepEqual(incomplete, { future: null })
  for (const key of ["status", "total_users", "processed_users", "created_at", "completed_at", "error_message"]) assert.equal(Object.hasOwn(incomplete as object, key), false)
  assert.equal(await inviteTargetAuditClient(async () => new Response("user_id\n", { status: 200 })).getInviteTargetUsersForAudit(TARGET_AUDIT_CODE), "user_id\n")
  assert.equal(await inviteTargetAuditClient(async () => new Response("\uFEFFuser_id\n", { status: 200 })).getInviteTargetUsersForAudit(TARGET_AUDIT_CODE), "user_id\n")
}))

test("Discord invite target-audit transport encodes one private path segment and refuses caller overrides before HTTP or callbacks", () => withEventInviteOfflineTraffic(async () => {
  let callbacks = 0, calls = 0
  const client = inviteTargetAuditClient(async input => {
    calls++
    const url = new URL(String(input))
    assert.match(url.pathname, /^\/api\/v10\/invites\/private%2Ftarget%3Fx%3D1%23part\/target-users(?:\/job-status)?$/u)
    assert.equal(url.search, ""); assert.equal(url.hash, "")
    return url.pathname.endsWith("job-status") ? jsonResponse(TARGET_AUDIT_JOB) : new Response("user_id\n", { status: 200 })
  })
  await client.getInviteTargetUsersForAudit("private/target?x=1#part")
  await client.getInviteTargetUsersJobStatusForAudit("private/target?x=1#part")
  assert.equal(calls, 2)
  calls = 0
  for (const code of ["", ".", "..", "\ud800", "private\ncode", "x".repeat(257), { toString() { callbacks++; return TARGET_AUDIT_CODE } }]) {
    await assert.rejects(client.getInviteTargetUsersForAudit(code as never))
    await assert.rejects(client.getInviteTargetUsersJobStatusForAudit(code as never))
  }
  for (const method of TARGET_AUDIT_METHODS) for (const options of [
    { auditReason: "private-target-audit-reason" }, { body: {} }, { query: {} }, { authentication: "none" }, { automaticRateLimitRetry: true }, { expectedSuccessStatus: 204 }, { responseFormat: "json" }, { maxResponseBytes: Infinity },
    Object.create({ signal: new AbortController().signal }), Object.create({ auditReason: "private-target-audit-reason" }),
    Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return new AbortController().signal } }),
    new Proxy({}, { ownKeys() { callbacks++; return [] } }),
  ]) await assert.rejects(invokeInviteTargetAudit(client, method, options as never))
  assert.equal(callbacks, 0); assert.equal(calls, 0)
}))

test("Discord invite target-audit transport enforces exact200 private numeric diagnostics and no request retries", () => withEventInviteOfflineTraffic(async () => {
  for (const method of TARGET_AUDIT_METHODS) {
    for (const status of [201, 202, 204, 400, 408, 429, 503]) for (const code of [50013, "50013", -1, 1.5, Number.MAX_SAFE_INTEGER + 1, null]) {
      let calls = 0
      const observations: RecordedObservation[] = []
      const client = inviteTargetAuditClient(async () => { calls++; return status === 204 ? new Response(null, { status }) : jsonResponse({ code, message: "private-target-audit-provider", retry_after: 0.001 }, status) }, recordingObserver(observations))
      await assert.rejects(invokeInviteTargetAudit(client, method), error => {
        assert.ok(error instanceof Error)
        assert.equal(Object.hasOwn(error, "cause"), false)
        if (error instanceof DiscordApiError) assert.equal(error.code, code === 50013 ? 50013 : undefined)
        assert.doesNotMatch(String(error) + JSON.stringify(error) + JSON.stringify(observations), /private-target-audit|synthetic-target-audit-capability|synthetic-target-audit-token/u)
        return true
      })
      assert.equal(calls, 1)
    }
    for (const bodyFailure of [false, true]) {
      let calls = 0
      const client = inviteTargetAuditClient(async () => {
        calls++
        if (!bodyFailure) throw new Error("private-target-audit-network")
        const response = new Response(null, { status: 200 })
        Object.defineProperty(response, "text", { value: async () => { throw new Error("private-target-audit-body") } })
        return response
      })
      await assert.rejects(invokeInviteTargetAudit(client, method), error => {
        assert.ok(error instanceof Error)
        assert.equal(Object.hasOwn(error, "cause"), false)
        assert.doesNotMatch(String(error) + JSON.stringify(error), /private-target-audit/u)
        return true
      })
      assert.equal(calls, 1)
    }
  }
}))

test("Discord invite target-audit transport applies separate raw CSV and job bounds and rejects hostile decoded graphs", () => withEventInviteOfflineTraffic(async () => {
  let csv = `é${"x".repeat(262144 - 2)}`
  const client = inviteTargetAuditClient(async () => new Response(csv, { status: 200 }))
  assert.equal(Buffer.byteLength(csv), 262144)
  assert.equal(await client.getInviteTargetUsersForAudit(TARGET_AUDIT_CODE), csv)
  csv += "x"
  await assert.rejects(client.getInviteTargetUsersForAudit(TARGET_AUDIT_CODE), /local response bound/u)
  const unpaired = inviteTargetAuditClient(async () => {
    const response = new Response(null, { status: 200 })
    Object.defineProperty(response, "text", { value: async () => "\ud800" })
    return response
  })
  await assert.rejects(unpaired.getInviteTargetUsersForAudit(TARGET_AUDIT_CODE), error => { assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false); return true })
  const base = JSON.stringify({ future: "" }), cap = 65536
  let body = base.replace('"future":""', `"future":"${"x".repeat(cap - Buffer.byteLength(base) - 2)}é"`)
  const jobs = inviteTargetAuditClient(async () => new Response(body, { status: 200 }))
  assert.deepEqual(await jobs.getInviteTargetUsersJobStatusForAudit(TARGET_AUDIT_CODE), JSON.parse(body))
  body = body.replace("é", "éx")
  await assert.rejects(jobs.getInviteTargetUsersJobStatusForAudit(TARGET_AUDIT_CODE), /local response bound/u)
  for (const raw of [null, [], "private-target-audit-body", { future: "\ud800" }, { future: Array(1001).fill(null) }, Object.fromEntries(Array.from({ length: 129 }, (_, index) => [String(index), null]))]) {
    body = JSON.stringify(raw)
    await assert.rejects(jobs.getInviteTargetUsersJobStatusForAudit(TARGET_AUDIT_CODE))
  }
  for (const raw of ["", "{malformed", '{"toJSON":"private-target-audit"}', '{"__proto__":{}}', '{"future":-0}']) { body = raw; await assert.rejects(jobs.getInviteTargetUsersJobStatusForAudit(TARGET_AUDIT_CODE)) }
  let nested: unknown = null
  for (let i = 0; i < 18; i++) nested = { nested }
  body = JSON.stringify(nested)
  await assert.rejects(jobs.getInviteTargetUsersJobStatusForAudit(TARGET_AUDIT_CODE))
}))

test("Discord invite target-audit transport honors private native abort before and after raw response acceptance", () => withEventInviteOfflineTraffic(async () => {
  let callbacks = 0
  for (const method of TARGET_AUDIT_METHODS) {
    let calls = 0
    const early = new AbortController(); early.abort(new Error("private-target-audit-abort"))
    const client = inviteTargetAuditClient(async () => { calls++; return jsonResponse(TARGET_AUDIT_JOB) })
    await assert.rejects(invokeInviteTargetAudit(client, method, { signal: early.signal }))
    assert.equal(calls, 0)
    const late = new AbortController(), options: { signal?: AbortSignal } = { signal: late.signal }
    const delayed = inviteTargetAuditClient(async () => {
      calls++
      const response = new Response(null, { status: 200 })
      Object.defineProperty(response, "text", { value: async () => {
        delete options.signal
        Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
        late.abort(new Error("private-target-audit-abort"))
        return method === "csv" ? "user_id\n100000\n" : JSON.stringify(TARGET_AUDIT_JOB)
      } })
      return response
    })
    await assert.rejects(invokeInviteTargetAudit(delayed, method, options), error => { assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-target-audit/u); return true })
    assert.equal(calls, 1)
    const hostile = new AbortController().signal
    Object.setPrototypeOf(hostile, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
    await assert.rejects(invokeInviteTargetAudit(client, method, { signal: hostile }))
  }
  assert.equal(callbacks, 0)
}))

test("Discord invite target-audit transport does not inherit unselected internal request controls", () => withEventInviteOfflineTraffic(async () => {
  let callbacks = 0, calls = 0
  const responses = [new Response("user_id\n", { status: 200 }), jsonResponse(TARGET_AUDIT_JOB)]
  const client = inviteTargetAuditClient(async () => responses[calls++]!)
  const keys = ["auditReason", "authentication", "automaticRateLimitRetry", "responseFormat"] as const
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(Object.prototype, key)]))
  try {
    for (const key of keys) Object.defineProperty(Object.prototype, key, { configurable: true, get() { callbacks++; return undefined } })
    assert.equal(await client.getInviteTargetUsersForAudit(TARGET_AUDIT_CODE), "user_id\n")
    assert.deepEqual(await client.getInviteTargetUsersJobStatusForAudit(TARGET_AUDIT_CODE), TARGET_AUDIT_JOB)
  } finally {
    for (const key of keys) {
      const original = previous.get(key)
      if (original) Object.defineProperty(Object.prototype, key, original)
      else Reflect.deleteProperty(Object.prototype, key)
    }
  }
  assert.equal(callbacks, 0)
  assert.equal(calls, 2)
}))

const TARGET_CHANGE_CODE = "synthetic-target-change-capability"
const TARGET_CHANGE_RAW_INVITES = [{ code: TARGET_CHANGE_CODE, roles: null, future: { profile: "private-target-change-profile" } }]
type TargetChangeAction = "add" | "remove"
let targetChangeSleepCalls = 0
async function withInviteTargetChangeOfflineTraffic(run: () => Promise<void>): Promise<void> {
  const before = targetChangeSleepCalls
  await withEventInviteOfflineTraffic(run)
  assert.equal(targetChangeSleepCalls, before, "Target-change operations must not schedule a retry")
}
function inviteTargetChangeClient(fetchImplementation: typeof fetch, observer?: ConstructorParameters<typeof DiscordClient>[0]["observer"]) {
  return new DiscordClient({
    token: "synthetic-target-change-token", apiBaseUrl: "https://target-change-client.invalid/api/v10", maxRetries: 3,
    fetchImplementation: async (input, options) => {
      const url = new URL(String(input))
      assert.equal(url.hostname, "target-change-client.invalid"); assert.equal(url.search, ""); assert.equal(url.hash, "")
      assert.equal(options?.redirect, "error")
      assert.equal(new Headers(options?.headers).get("Authorization"), "Bot synthetic-target-change-token")
      assert.equal(new Headers(options?.headers).get("X-Audit-Log-Reason"), null)
      return fetchImplementation(input, options)
    },
    sleep: async () => { targetChangeSleepCalls++; assert.fail("An invite target-change request must never retry") },
    ...(observer ? { observer } : {}),
  })
}
function invokeTargetChange(client: DiscordClient, action: TargetChangeAction = "add", userIds: readonly string[] = ["400"], options: { signal?: AbortSignal } = {}) {
  return client.changeInviteTargetUsersForManagement(TARGET_CHANGE_CODE, { action, userIds }, options)
}

test("Discord invite target-change transport preserves strict raw inventory without projection defaults", () => withInviteTargetChangeOfflineTraffic(async () => {
  let calls = 0
  const client = inviteTargetChangeClient(async (input, options) => {
    calls++; assert.equal(new URL(String(input)).pathname, "/api/v10/guilds/100/invites")
    assert.equal(options?.method, "GET"); assert.equal(options?.body, undefined)
    return jsonResponse(TARGET_CHANGE_RAW_INVITES)
  })
  assert.equal(typeof client.listGuildInvitesForTargetChange, "function", "A strict raw target-change inventory API must exist")
  const result = await client.listGuildInvitesForTargetChange("100")
  assert.deepEqual(result, TARGET_CHANGE_RAW_INVITES)
  const row = (result as typeof TARGET_CHANGE_RAW_INVITES)[0]!
  assert.equal(Object.hasOwn(row, "target_type"), false); assert.equal(Object.hasOwn(row, "target_user"), false)
  assert.equal(Object.hasOwn(row, "max_age"), false); assert.equal(row.roles, null)
  assert.equal(Object.isFrozen(result), true); assert.equal(Object.isFrozen(row.future), true)
  assert.equal(calls, 1)
  assert.deepEqual(await inviteTargetChangeClient(async () => jsonResponse([])).listGuildInvitesForTargetChange("100"), [])
}))

test("Discord invite target-change transport selects one native single or bulk request from captured changed IDs", () => withInviteTargetChangeOfflineTraffic(async () => {
  const calls: Array<{ method: string | undefined; path: string; body: unknown }> = []
  const client = inviteTargetChangeClient(async (input, options) => {
    calls.push({ method: options?.method, path: new URL(String(input)).pathname, body: options?.body === undefined ? null : JSON.parse(String(options.body)) })
    return new Response(null, { status: 204 })
  })
  assert.equal(typeof client.changeInviteTargetUsersForManagement, "function", "A strict native recipient delta API must exist")
  await invokeTargetChange(client, "add", ["400"])
  await invokeTargetChange(client, "remove", ["400"])
  await invokeTargetChange(client, "add", ["401", "400"])
  await invokeTargetChange(client, "remove", ["401", "400"])
  assert.deepEqual(calls, [
    { method: "PUT", path: "/api/v10/invites/synthetic-target-change-capability/target-users/400", body: null },
    { method: "DELETE", path: "/api/v10/invites/synthetic-target-change-capability/target-users/400", body: null },
    { method: "POST", path: "/api/v10/invites/synthetic-target-change-capability/target-users/bulk-add", body: { user_ids: ["400", "401"] } },
    { method: "POST", path: "/api/v10/invites/synthetic-target-change-capability/target-users/bulk-delete", body: { user_ids: ["400", "401"] } },
  ])
  const thousand = Array.from({ length: 1000 }, (_, index) => String(index + 1))
  for (const action of ["add", "remove"] as const) await invokeTargetChange(client, action, [...thousand].reverse())
  assert.deepEqual((calls[4]!.body as { user_ids: string[] }).user_ids, thousand)
  assert.deepEqual((calls[5]!.body as { user_ids: string[] }).user_ids, thousand)
  await client.changeInviteTargetUsersForManagement("private/target?x=1#part", { action: "add", userIds: ["18446744073709551615"] })
  assert.equal(calls[6]!.path, "/api/v10/invites/private%2Ftarget%3Fx%3D1%23part/target-users/18446744073709551615")
}))

test("Discord invite target-change transport refuses unselected fields and hostile inputs before HTTP or callbacks", () => withInviteTargetChangeOfflineTraffic(async () => {
  let calls = 0, callbacks = 0
  const client = inviteTargetChangeClient(async () => { calls++; return new Response(null, { status: 204 }) })
  for (const guildId of ["0", "01", "18446744073709551616", { toString() { callbacks++; return "100" } }]) await assert.rejects(client.listGuildInvitesForTargetChange(guildId as never))
  for (const code of ["", ".", "..", "\ud800", "private\ncode", "x".repeat(257), { toString() { callbacks++; return TARGET_CHANGE_CODE } }]) await assert.rejects(client.changeInviteTargetUsersForManagement(code as never, { action: "add", userIds: ["400"] }))
  for (const input of [
    { action: "replace", userIds: ["400"] }, { action: "add", userIds: [] }, { action: "add", userIds: ["400", "400"] },
    { action: "add", userIds: ["01"] }, { action: "add", userIds: ["0"] }, { action: "add", userIds: ["18446744073709551616"] },
    { action: "add", userIds: Array.from({ length: 1001 }, (_, index) => String(index + 1)) },
    { action: "add", userIds: ["400"], auditReason: "private-target-change-reason" }, { action: "add", userIds: ["400"], roleIds: [] },
    { action: "add", userIds: ["400"], body: {} }, { action: "add", userIds: ["400"], acknowledgePersistentGrants: true },
    Object.create({ action: "add", userIds: ["400"] }),
    Object.defineProperty({ userIds: ["400"] }, "action", { enumerable: true, get() { callbacks++; return "add" } }),
    { action: "add", userIds: [Object.defineProperty({}, "toString", { value() { callbacks++; return "400" } })] },
    new Proxy({}, { ownKeys() { callbacks++; return [] } }),
  ]) await assert.rejects(client.changeInviteTargetUsersForManagement(TARGET_CHANGE_CODE, input as never))
  for (const options of [{ auditReason: "private-target-change-reason" }, { body: {} }, { query: {} }, { authentication: "none" }, { automaticRateLimitRetry: true }, { expectedSuccessStatus: 200 }, { requireEmptySuccessBody: false }, Object.create({ signal: new AbortController().signal }), Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return undefined } }), new Proxy({}, { ownKeys() { callbacks++; return [] } })]) {
    await assert.rejects(client.listGuildInvitesForTargetChange("100", options as never))
    await assert.rejects(invokeTargetChange(client, "add", ["400"], options as never))
  }
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, "action")
  try {
    Object.defineProperty(Object.prototype, "action", { configurable: true, get() { callbacks++; return "add" } })
    await assert.rejects(client.changeInviteTargetUsersForManagement(TARGET_CHANGE_CODE, { userIds: ["400"] } as never))
  } finally { if (previous) Object.defineProperty(Object.prototype, "action", previous); else Reflect.deleteProperty(Object.prototype, "action") }
  assert.equal(callbacks, 0); assert.equal(calls, 0)
}))

test("Discord invite target-change transport enforces exact acknowledgements numeric diagnostics and no retries", () => withInviteTargetChangeOfflineTraffic(async () => {
  for (const selection of ["inventory", "single-add", "single-remove", "bulk-add", "bulk-remove"] as const) {
    const invoke = (client: DiscordClient) => selection === "inventory" ? client.listGuildInvitesForTargetChange("100") : invokeTargetChange(client, selection.endsWith("remove") ? "remove" : "add", selection.startsWith("bulk") ? ["400", "401"] : ["400"])
    for (const status of selection === "inventory" ? [201, 202, 204, 400, 429, 503] : [200, 201, 202, 400, 429, 503]) for (const code of [50013, "private-target-change-code", -1, Number.MAX_SAFE_INTEGER + 1]) {
      let calls = 0
      const observations: RecordedObservation[] = []
      const client = inviteTargetChangeClient(async () => { calls++; return status === 204 ? new Response(null, { status }) : jsonResponse({ code, message: "private-target-change-provider", retry_after: 0.001 }, status) }, recordingObserver(observations))
      await assert.rejects(invoke(client), error => {
        assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false)
        if (error instanceof DiscordApiError) {
          assert.equal(error.code, code === 50013 ? 50013 : undefined)
          const route = selection === "inventory" ? "/guilds/{guild.id}/invites" : selection.startsWith("bulk") ? selection.endsWith("remove") ? "/invites/{invite.code}/target-users/bulk-delete" : "/invites/{invite.code}/target-users/bulk-add" : "/invites/{invite.code}/target-users/{user.id}"
          assert.equal(error.route, route)
        }
        assert.doesNotMatch(String(error) + JSON.stringify(error) + JSON.stringify(observations), /private-target-change|synthetic-target-change-capability|synthetic-target-change-token/u)
        return true
      })
      assert.equal(calls, 1)
    }
    for (const bodyFailure of [false, true]) {
      let calls = 0
      const client = inviteTargetChangeClient(async () => {
        calls++; if (!bodyFailure) throw new Error("private-target-change-network")
        const response = new Response(null, { status: selection === "inventory" ? 200 : 204 })
        Object.defineProperty(response, "text", { value: async () => { throw new Error("private-target-change-body") } }); return response
      })
      await assert.rejects(invoke(client), error => { assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-target-change/u); return true })
      assert.equal(calls, 1)
    }
  }
  for (const body of [" ", "null", "{}", "[]", "private-target-change-body"]) {
    const client = inviteTargetChangeClient(async () => {
      const response = new Response(null, { status: 204 }); Object.defineProperty(response, "text", { value: async () => body }); return response
    })
    for (const action of ["add", "remove"] as const) await assert.rejects(invokeTargetChange(client, action))
  }
}))

test("Discord invite target-change transport bounds complete raw inventory and rejects malformed graphs", () => withInviteTargetChangeOfflineTraffic(async () => {
  let body = JSON.stringify(Array.from({ length: 1000 }, () => ({ optional: null })))
  const client = inviteTargetChangeClient(async () => new Response(body, { status: 200 }))
  assert.equal((await client.listGuildInvitesForTargetChange("100") as unknown[]).length, 1000)
  body = JSON.stringify(Array.from({ length: 1001 }, () => ({})))
  await assert.rejects(client.listGuildInvitesForTargetChange("100"))
  const overhead = Buffer.byteLength('[{"future":""}]')
  body = `[{"future":"${"x".repeat(8388608 - overhead)}"}]`
  assert.equal(Buffer.byteLength(body), 8388608)
  assert.equal((await client.listGuildInvitesForTargetChange("100") as Array<{ future: string }>)[0]!.future.length, 8388608 - overhead)
  body = body.replace('"}]', 'x"}]')
  await assert.rejects(client.listGuildInvitesForTargetChange("100"), /local response bound/u)
  for (const raw of ["", "{malformed", "null", "{}", '[{"future":"\\ud800"}]', '[{"toJSON":"private-target-change"}]', '[{"__proto__":{}}]', '[{"future":-0}]', JSON.stringify([{ future: Array(1001).fill(null) }]), JSON.stringify([Object.fromEntries(Array.from({ length: 129 }, (_, index) => [String(index), null]))])]) { body = raw; await assert.rejects(client.listGuildInvitesForTargetChange("100")) }
  let nested: unknown = null; for (let index = 0; index < 18; index++) nested = { nested }
  body = JSON.stringify([nested]); await assert.rejects(client.listGuildInvitesForTargetChange("100"))
}))

test("Discord invite target-change transport captures native cancellation and immutable input across awaits", () => withInviteTargetChangeOfflineTraffic(async () => {
  let callbacks = 0
  const input = { action: "add" as TargetChangeAction, userIds: ["401", "400"] }, original = new AbortController(), replacement = new AbortController()
  replacement.abort("private-target-change-reason")
  const options: { signal?: AbortSignal } = { signal: original.signal }
  let release!: (response: Response) => void, captured: { method: string | undefined; path: string; body: unknown } | undefined
  const pendingResponse = new Promise<Response>(resolve => { release = resolve })
  const client = inviteTargetChangeClient(async (url, init) => { captured = { method: init?.method, path: new URL(String(url)).pathname, body: JSON.parse(String(init?.body)) }; return pendingResponse })
  const pending = client.changeInviteTargetUsersForManagement(TARGET_CHANGE_CODE, input, options)
  input.action = "remove"; input.userIds.splice(0, 2, "999"); options.signal = replacement.signal
  release(new Response(null, { status: 204 })); await pending
  assert.deepEqual(captured, { method: "POST", path: "/api/v10/invites/synthetic-target-change-capability/target-users/bulk-add", body: { user_ids: ["400", "401"] } })
  for (const inventory of [true, false]) {
    let calls = 0
    const early = new AbortController(); early.abort(new Error("private-target-change-abort"))
    const invoke = (target: DiscordClient, requestOptions: { signal?: AbortSignal }) => inventory ? target.listGuildInvitesForTargetChange("100", requestOptions) : invokeTargetChange(target, "remove", ["400"], requestOptions)
    const unused = inviteTargetChangeClient(async () => { calls++; return new Response(null, { status: 204 }) })
    await assert.rejects(invoke(unused, { signal: early.signal })); assert.equal(calls, 0)
    const late = new AbortController(), lateOptions: { signal?: AbortSignal } = { signal: late.signal }
    const delayed = inviteTargetChangeClient(async () => {
      calls++; const response = new Response(null, { status: inventory ? 200 : 204 })
      Object.defineProperty(response, "text", { value: async () => {
        delete lateOptions.signal; Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
        Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
        late.abort(new Proxy({}, { get() { callbacks++; throw new Error("private-target-change-reason") } }))
        return inventory ? "[]" : ""
      } }); return response
    })
    await assert.rejects(invoke(delayed, lateOptions), error => { assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-target-change/u); return true })
    assert.equal(calls, 1)
  }
  assert.equal(callbacks, 0)
}))

test("Discord invite target-change transport ignores inherited internal controls and never forwards mutation audit headers", () => withInviteTargetChangeOfflineTraffic(async () => {
  let callbacks = 0, calls = 0
  const responses = [jsonResponse(TARGET_CHANGE_RAW_INVITES), new Response(null, { status: 204 }), new Response(null, { status: 204 })]
  const client = inviteTargetChangeClient(async (_input, options) => {
    const index = calls++
    assert.equal(new Headers(options?.headers).get("Content-Type"), index === 2 ? "application/json" : null)
    return responses[index]!
  })
  const keys = ["auditReason", "authentication", "automaticRateLimitRetry", "responseFormat"] as const
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(Object.prototype, key)]))
  try {
    for (const key of keys) Object.defineProperty(Object.prototype, key, { configurable: true, get() { callbacks++; return undefined } })
    assert.deepEqual(await client.listGuildInvitesForTargetChange("100"), TARGET_CHANGE_RAW_INVITES)
    await invokeTargetChange(client, "add", ["400"])
    await invokeTargetChange(client, "remove", ["401", "400"])
  } finally {
    for (const key of keys) { const original = previous.get(key); if (original) Object.defineProperty(Object.prototype, key, original); else Reflect.deleteProperty(Object.prototype, key) }
  }
  assert.equal(calls, 3); assert.equal(callbacks, 0)
  const oversized = inviteTargetChangeClient(async () => {
    const response = new Response(null, { status: 204 }); Object.defineProperty(response, "text", { value: async () => "private-target-change-body".repeat(3000) }); return response
  })
  await assert.rejects(invokeTargetChange(oversized), /local response bound/u)
}))

test("Discord invite target-replacement transport emits one canonical bounded CSV multipart PUT", () => withInviteTargetChangeOfflineTraffic(async () => {
  let calls = 0
  let expectedCsv = "user_id\n400\n401\n"
  let expectedPath = "/api/v10/invites/synthetic-target-change-capability/target-users"
  const client = inviteTargetChangeClient(async (url, init) => {
    calls++
    assert.equal(init?.method, "PUT"); assert.equal(new URL(String(url)).pathname, expectedPath)
    assert.ok(init?.body instanceof FormData)
    assert.equal(new Headers(init.headers).get("Content-Type"), null)
    const request = new Request(String(url), init)
    assert.match(request.headers.get("Content-Type")!, /^multipart\/form-data; boundary=/u)
    const parts = await request.formData()
    assert.deepEqual([...parts.keys()], ["target_users_file"])
    const part = parts.get("target_users_file") as File
    assert.equal(part.name, "target-users.csv"); assert.equal(part.type, "text/csv")
    assert.equal(await part.text(), expectedCsv)
    return new Response(null, { status: 204 })
  })
  assert.equal(typeof client.replaceInviteTargetUsersForManagement, "function", "A typed complete recipient replacement API must exist")
  assert.equal(await client.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ["401", "400"]), undefined)
  for (const count of [1001, 10000]) {
    const ids = Array.from({ length: count }, (_, index) => count === 10000 ? String(18446744073709541616n + BigInt(index)) : String(index + 1))
    expectedCsv = `user_id\n${ids.join("\n")}\n`
    if (count === 10000) assert.equal(Buffer.byteLength(expectedCsv), 210008)
    assert.equal(await client.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, [...ids].reverse()), undefined)
  }
  expectedPath = "/api/v10/invites/private%2Ftarget%3Fx%3D1%23part/target-users"
  expectedCsv = "user_id\n18446744073709551615\n"
  await client.replaceInviteTargetUsersForManagement("private/target?x=1#part", ["18446744073709551615"])
  assert.equal(calls, 4)
}))

test("Discord invite target-replacement transport refuses hostile IDs codes and unselected options before HTTP", () => withInviteTargetChangeOfflineTraffic(async () => {
  let calls = 0, callbacks = 0
  const client = inviteTargetChangeClient(async () => { calls++; return new Response(null, { status: 204 }) })
  const sparse = Array<string>(2); sparse[1] = "400"
  const extra = Object.assign(["400"], { auditReason: "private-target-change-reason" })
  const inherited = ["400"]; Object.setPrototypeOf(inherited, Object.create(Array.prototype))
  const getter = ["400"]; Object.defineProperty(getter, "0", { enumerable: true, get() { callbacks++; return "400" } })
  const ownHook = ["400"]; Object.defineProperty(ownHook, "toJSON", { value() { callbacks++; return ["400"] } })
  for (const ids of [undefined, null, "400", {}, [], ["400", "400"], ["0"], ["01"], ["18446744073709551616"], ["\ud800"], [400], [{ toString() { callbacks++; return "400" } }], sparse, extra, inherited, getter, ownHook, new Proxy(["400"], { get() { callbacks++; return "400" }, ownKeys() { callbacks++; return [] } }), Array.from({ length: 10001 }, (_, index) => String(index + 1))]) {
    await assert.rejects(client.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ids as never))
  }
  for (const code of ["", ".", "..", "\ud800", "private\ncode", "x".repeat(257), { toString() { callbacks++; return TARGET_CHANGE_CODE } }]) await assert.rejects(client.replaceInviteTargetUsersForManagement(code as never, ["400"]))
  for (const options of [{ auditReason: "private-target-change-reason" }, { body: {} }, { multipartBody: new FormData() }, { userIds: ["400"] }, { query: {} }, { authentication: "none" }, { automaticRateLimitRetry: true }, { expectedSuccessStatus: 200 }, { requireEmptySuccessBody: false }, Object.create({ signal: new AbortController().signal }), Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return undefined } }), new Proxy({}, { ownKeys() { callbacks++; return [] } })]) {
    await assert.rejects(client.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ["400"], options as never))
  }
  for (const prototype of [Object.prototype, Array.prototype]) {
    const previous = Object.getOwnPropertyDescriptor(prototype, "toJSON")
    try {
      Object.defineProperty(prototype, "toJSON", { configurable: true, value() { callbacks++; return ["400"] } })
      await assert.rejects(client.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ["400"]))
    } finally { if (previous) Object.defineProperty(prototype, "toJSON", previous); else Reflect.deleteProperty(prototype, "toJSON") }
  }
  assert.equal(calls, 0); assert.equal(callbacks, 0)
}))

test("Discord invite target-replacement transport requires exact empty204 with private numeric diagnostics and no retries", () => withInviteTargetChangeOfflineTraffic(async () => {
  for (const status of [200, 201, 202, 400, 403, 404, 429, 503]) for (const code of [50013, "private-target-change-code", -1, Number.MAX_SAFE_INTEGER + 1]) {
    let calls = 0
    const observations: RecordedObservation[] = []
    const client = inviteTargetChangeClient(async () => { calls++; return jsonResponse({ code, message: "private-target-change-provider", target_users_file: ["private-target-change-invalid-row"], retry_after: 0.001 }, status) }, recordingObserver(observations))
    await assert.rejects(client.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ["400"]), error => {
      assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false)
      if (status >= 400) {
        assert.ok(error instanceof DiscordApiError)
        assert.equal(error.code, code === 50013 ? 50013 : undefined)
        assert.equal(error.route, "/invites/{invite.code}/target-users")
      }
      assert.doesNotMatch(String(error) + JSON.stringify(error) + JSON.stringify(observations), /private-target-change|synthetic-target-change/u)
      return true
    })
    assert.equal(calls, 1)
    assert.equal(observations.length, 1)
    assert.equal(observations[0]!.operation, "replace_invite_target_users_for_management")
    assert.equal(observations[0]!.retries, 0)
  }
  for (const body of [" ", "null", "{}", "[]", "private-target-change-body", "x".repeat(65537)]) {
    let calls = 0
    const client = inviteTargetChangeClient(async () => { calls++; const response = new Response(null, { status: 204 }); Object.defineProperty(response, "text", { value: async () => body }); return response })
    await assert.rejects(client.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ["400"]), error => { assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-target-change|synthetic-target-change/u); return true })
    assert.equal(calls, 1)
  }
}))

test("Discord invite target-replacement transport preserves captured CSV and native options across awaits", () => withInviteTargetChangeOfflineTraffic(async () => {
  let release!: (response: Response) => void
  const response = new Promise<Response>(resolve => { release = resolve })
  const ids = ["401", "400"], original = new AbortController(), replacement = new AbortController()
  replacement.abort("private-target-change-reason")
  const options = { signal: original.signal }
  let capturedBody: FormData | undefined, calls = 0
  const client = inviteTargetChangeClient(async (_url, init) => { calls++; capturedBody = init?.body as FormData; return response })
  const pending = client.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ids, options)
  ids.splice(0, 2, "999"); options.signal = replacement.signal
  release(new Response(null, { status: 204 })); await pending
  assert.equal(await (capturedBody!.get("target_users_file") as File).text(), "user_id\n400\n401\n")
  assert.equal(calls, 1)
}))

test("Discord invite target-replacement transport rejects early late and forged native cancellation without callbacks", () => withInviteTargetChangeOfflineTraffic(async () => {
  let callbacks = 0, calls = 0
  const early = new AbortController(); early.abort(new Proxy({}, { get() { callbacks++; throw new Error("private-target-change-abort") } }))
  const unused = inviteTargetChangeClient(async () => { calls++; return new Response(null, { status: 204 }) })
  await assert.rejects(unused.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ["400"], { signal: early.signal }))
  for (const signal of [{ get aborted() { callbacks++; return false } }, new Proxy(new AbortController().signal, { get() { callbacks++; return false } })]) await assert.rejects(unused.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ["400"], { signal: signal as never }))
  assert.equal(calls, 0)
  const flight = new AbortController()
  const interrupted = inviteTargetChangeClient(async (_url, init) => {
    assert.ok(init?.signal instanceof AbortSignal)
    flight.abort(new Error("private-target-change-flight"))
    assert.equal(init.signal.aborted, true)
    throw init.signal.reason
  })
  await assert.rejects(interrupted.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ["400"], { signal: flight.signal }), error => { assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-target-change/u); return true })
  const late = new AbortController(), options: { signal?: AbortSignal } = { signal: late.signal }
  const client = inviteTargetChangeClient(async () => {
    calls++; const response = new Response(null, { status: 204 })
    Object.defineProperty(response, "text", { value: async () => {
      delete options.signal
      Object.defineProperty(late.signal, "aborted", { get() { callbacks++; return false } })
      Object.defineProperty(late.signal, "throwIfAborted", { value() { callbacks++ } })
      late.abort(new Proxy({}, { get() { callbacks++; throw new Error("private-target-change-abort") } }))
      return ""
    } }); return response
  })
  await assert.rejects(client.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ["400"], options), error => { assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-target-change/u); return true })
  assert.equal(calls, 1); assert.equal(callbacks, 0)
}))

test("Discord invite target-replacement transport redacts network body and inherited request controls", () => withInviteTargetChangeOfflineTraffic(async () => {
  for (const bodyFailure of [false, true]) {
    let calls = 0
    const client = inviteTargetChangeClient(async () => {
      calls++; if (!bodyFailure) throw new Error("private-target-change-network")
      const response = new Response(null, { status: 204 }); Object.defineProperty(response, "text", { value: async () => { throw new Error("private-target-change-body") } }); return response
    })
    await assert.rejects(client.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ["400"]), error => { assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false); assert.doesNotMatch(String(error) + JSON.stringify(error), /private-target-change|synthetic-target-change/u); return true })
    assert.equal(calls, 1)
  }
  let calls = 0, callbacks = 0
  const client = inviteTargetChangeClient(async (_url, init) => { calls++; assert.equal(new Headers(init?.headers).get("Content-Type"), null); assert.deepEqual([...(init?.body as FormData).keys()], ["target_users_file"]); return new Response(null, { status: 204 }) })
  const keys = ["auditReason", "authentication", "automaticRateLimitRetry", "responseFormat"] as const
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(Object.prototype, key)]))
  try {
    for (const key of keys) Object.defineProperty(Object.prototype, key, { configurable: true, get() { callbacks++; return undefined } })
    await client.replaceInviteTargetUsersForManagement(TARGET_CHANGE_CODE, ["400"])
  } finally { for (const key of keys) { const original = previous.get(key); if (original) Object.defineProperty(Object.prototype, key, original); else Reflect.deleteProperty(Object.prototype, key) } }
  assert.equal(calls, 1); assert.equal(callbacks, 0)
}))
