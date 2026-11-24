import assert from "node:assert/strict"
import test from "node:test"
import { DiscordClient } from "../src/discord-client.js"
import { DiscordApiError } from "../src/errors.js"

const GUILD = "100000000000000001"
const OWNER = "100000000000000002"
const TOKEN = "synthetic-locale-eligibility-token"
const PRIVATE = "private-locale-provider-detail"
const REASON = "Reviewed / locale"
function guild() {
  return { id: GUILD, owner_id: OWNER, name: "Synthetic guild", features: [], preferred_locale: "de", afk_channel_id: null, afk_timeout: 300, system_channel_id: null, system_channel_flags: 0, verification_level: 2, default_message_notifications: 1, explicit_content_filter: 2, premium_progress_bar_enabled: false }
}
function fixture(context: test.TestContext, fetchImplementation: typeof fetch) {
  let calls = 0, globalCalls = 0, sleeps = 0
  context.mock.method(globalThis, "fetch", async () => { globalCalls++; throw new Error("Unexpected global fetch") })
  context.after(() => { assert.equal(globalCalls, 0); assert.equal(sleeps, 0) })
  const client = new DiscordClient({ token: TOKEN, maxRetries: 3, sleep: async () => { sleeps++; throw new Error("Unexpected retry") }, fetchImplementation: async (input, init) => { calls++; return fetchImplementation(input, init) } })
  return { client, calls: () => calls }
}
function privateFailure(error: unknown): boolean {
  assert.ok(error instanceof Error)
  assert.equal(error.cause, undefined)
  assert.doesNotMatch(String(error) + JSON.stringify(error), /private-locale-provider-detail|synthetic-locale-eligibility-token|Reviewed|100000000000000001/u)
  return true
}

test("selected locale rejects every unexpected successful status even with a plausible guild body", async context => {
  for (const status of [201, 202, 204, 205, 206, 299]) {
    const f = fixture(context, async () => {
      const response = new Response(JSON.stringify(guild()), { status: status === 204 || status === 205 ? 200 : status })
      // An injected contradictory body on a no-content status must not bypass acknowledgement checks
      if (status === 204 || status === 205) Object.defineProperty(response, "status", { value: status })
      return response
    })
    await assert.rejects(f.client.modifyGuildSettings(GUILD, { preferredLocale: "de" }, REASON), privateFailure)
    assert.equal(f.calls(), 1)
  }
})

test("selected locale exact 200 emits one sparse fixed-origin PATCH with an encoded audit reason", async context => {
  const response = guild()
  const f = fixture(context, async (input, init) => {
    assert.equal(String(input), `https://discord.com/api/v10/guilds/${GUILD}`)
    assert.equal(init?.method, "PATCH")
    assert.equal(init?.redirect, "error")
    assert.equal(init?.body, '{"preferred_locale":"de"}')
    const headers = new Headers(init?.headers)
    assert.equal(headers.get("Content-Type"), "application/json")
    assert.equal(headers.get("Authorization"), `Bot ${TOKEN}`)
    assert.equal(headers.get("X-Audit-Log-Reason"), "Reviewed%20%2F%20locale")
    return new Response(JSON.stringify(response), { status: 200 })
  })
  assert.deepEqual(await f.client.modifyGuildSettings(GUILD, { preferredLocale: "de" }, REASON), response)
  assert.equal(f.calls(), 1)
})

test("selected mixed locale input retains exact 200 acknowledgement and only its named setting fields", async context => {
  const f = fixture(context, async (_input, init) => {
    assert.deepEqual(JSON.parse(init?.body as string), { preferred_locale: "de", verification_level: 2 })
    return new Response(JSON.stringify(guild()), { status: 202 })
  })
  await assert.rejects(f.client.modifyGuildSettings(GUILD, { preferredLocale: "de", verificationLevel: 2 }, REASON), privateFailure)
  assert.equal(f.calls(), 1)
})

test("selected locale refuses provider and transport failures once with fixed private diagnostics", async context => {
  for (const status of [400, 403, 408, 429, 503, null]) for (const code of [50013, PRIVATE]) {
    const f = fixture(context, async () => {
      if (status === null) throw new Error(PRIVATE, { cause: new Error(PRIVATE) })
      return new Response(JSON.stringify({ code, message: PRIVATE, retry_after: 0.001 }), { status, statusText: PRIVATE })
    })
    await assert.rejects(f.client.modifyGuildSettings(GUILD, { preferredLocale: "de" }, REASON), error => {
      privateFailure(error)
      if (status !== null) {
        assert.ok(error instanceof DiscordApiError)
        assert.equal(error.status, status)
        assert.equal(error.code, typeof code === "number" ? code : undefined)
        assert.equal(error.route, "/guilds/{guild.id}")
      }
      return true
    })
    assert.equal(f.calls(), 1)
  }
})

test("settings without selected locale preserve generic successful-status behavior and sparse payloads", async context => {
  for (const status of [200, 201, 202, 206]) {
    const response = guild()
    const f = fixture(context, async (_input, init) => {
      assert.equal(init?.body, '{"verification_level":2}')
      return new Response(JSON.stringify(response), { status })
    })
    assert.deepEqual(await f.client.modifyGuildSettings(GUILD, { verificationLevel: 2 }, REASON), response)
    assert.equal(f.calls(), 1)
  }
})

test("selected locale acknowledgement and private diagnostics cannot be overridden by caller options", async context => {
  for (const status of [201, 403]) for (const strictSparse of [false, true]) {
    const f = fixture(context, async () => new Response(JSON.stringify({ ...guild(), code: PRIVATE, message: PRIVATE }), { status }))
    const options = { expectedSuccessStatus: status, diagnosticRoute: PRIVATE, privateDiagnostics: Symbol("guild-locale-private-diagnostics"), suppressFailureCause: false } as never
    await assert.rejects(strictSparse
      ? f.client.modifyGuildSettingsForLocaleReview(GUILD, { verificationLevel: 2 }, REASON, options)
      : f.client.modifyGuildSettings(GUILD, { preferredLocale: "de" }, REASON, options), privateFailure)
    assert.equal(f.calls(), 1)
  }
})

test("locale-review port enforces exact 200 for sparse input with no emitted locale", async context => {
  for (const status of [200, 201, 202, 204, 403]) {
    const f = fixture(context, async (_input, init) => {
      assert.equal(init?.body, '{"verification_level":2}')
      assert.equal(new Headers(init?.headers).get("X-Audit-Log-Reason"), "Reviewed%20%2F%20locale")
      return status === 204 ? new Response(null, { status }) : new Response(JSON.stringify({ ...guild(), code: PRIVATE, message: PRIVATE }), { status })
    })
    assert.equal(typeof f.client.modifyGuildSettingsForLocaleReview, "function", "The sparse locale-review acknowledgement port must exist")
    const operation = f.client.modifyGuildSettingsForLocaleReview(GUILD, { verificationLevel: 2 }, REASON)
    if (status === 200) assert.equal((await operation).preferred_locale, "de")
    else await assert.rejects(operation, privateFailure)
    assert.equal(f.calls(), 1)
  }
})
