import { Client } from "@modelcontextprotocol/client"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { z } from "zod"
import { validateConnectorConfigDocumentPolicy } from "../src/config-operator.js"
import { commands, Sandbox, sandboxInputs } from "./live/harness.js"
import { sandboxPolicy } from "./live/policy.js"

const env = {
  GC_SANDBOX_APPLICATION_ID: "100000000000000001",
  GC_SANDBOX_BOT_ID: "100000000000000002",
  GC_SANDBOX_GUILD_ID: "200000000000000001",
  GC_SANDBOX_CHANNEL_ID: "300000000000000001",
}
const messageId = "400000000000000001"
const planDigest = "hmac-sha256:" + "a".repeat(64)
const client = () => new Client({ name: "offline-sandbox", version: "1" })

test("a live run requires an explicit command and canonical target IDs", () => {
  for (const event of ["test", "toString", "test:live:write", undefined]) {
    assert.throws(() => sandboxInputs({ ...env, npm_lifecycle_event: event }), /opt into live Discord/)
  }
  for (const key of Object.keys(env)) {
    for (const invalid of [undefined, "0", "123\n", "18446744073709551616", "untrusted text"]) {
      assert.throws(() => sandboxInputs({ ...env, npm_lifecycle_event: "test:live", [key]: invalid }),
        { message: "Missing or invalid " + key })
    }
  }
  assert.throws(() => sandboxInputs({ ...env, npm_lifecycle_event: "test:live:cleanup-message-content" }),
    /GC_SANDBOX_MESSAGE_ID/)
})

test("sandbox policies isolate the exact targets and preserve durable evidence for real writes", async t => {
  const directory = await mkdtemp(join(tmpdir(), "guildcontrol-sandbox-policy-"))
  t.after(() => rm(directory, { force: true, recursive: true }))
  const root = await realpath(directory)
  await mkdir(join(root, "invites"), { mode: 0o700 })
  await mkdir(join(root, "attachments"), { mode: 0o700 })
  for (const [event, kind] of Object.entries(commands)) {
    const { target, mode, fixtureId } = sandboxInputs({ ...env, npm_lifecycle_event: event, GC_SANDBOX_MESSAGE_ID: messageId })
    assert.equal(mode, kind)
    assert.equal(fixtureId, kind === "cleanup" || kind === "react" ? messageId : undefined)
    const policy = validateConnectorConfigDocumentPolicy(sandboxPolicy(mode, target, root))
    assert.deepEqual(policy.readScope.guildIds, [target.guildId])
    assert.deepEqual(policy.readScope.channelIds, [target.channelId])
    assert.equal(policy.readScope.guildMode, "allowlist")
    assert.equal(policy.readScope.channelMode, "allowlist")
    assert.equal(policy.notifications.userMentions, "disabled")
    assert.equal(policy.gateway.enabled, mode === "admin")
    const deletion = mode === "cleanup" || mode === "write"
    const messages = deletion || mode === "react"
    assert.equal(policy.tools.toolsets.includes("messages"), messages)
    assert.equal(policy.capabilities.deletions === true, deletion)
    assert.deepEqual(policy.scopes.deleteChannelIds, deletion ? [target.channelId] : undefined)
    assert.equal(policy.storage.auditFile, messages ? undefined : join(root, "activity.jsonl"))
    assert.equal(policy.capabilities.interactions === true, mode === "review" || mode === "write" || mode === "react")
    assert.equal(policy.tools.toolsets.includes("message-writes"), mode === "write")
    if (mode === "cleanup") assert.deepEqual(policy.capabilities, { deletions: true })
  }
})

test("the message commands stop before connecting when stdin is not a terminal", () => {
  for (const event of ["test:live:write-message-content", "test:live:cleanup-message-content"]) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "test/live/sandbox.ts"], {
      env: { ...env, npm_lifecycle_event: event, GC_SANDBOX_MESSAGE_ID: messageId }, encoding: "utf8",
    })
    assert.equal(result.status, 1)
    assert.match(result.stdout + result.stderr, /requires a terminal for signed interactive confirmation/)
  }
})

test("only explicit direct writes can reach the client and a rate-limited write is never replayed", async t => {
  const sdk = client()
  const limited = {
    isError: true,
    structuredContent: { status: "rate-limited", error: { name: "DiscordApiError", statusCode: 429, retryAfterMs: 1 } },
  }
  const mock = t.mock.method(sdk, "callTool", async () => limited)
  for (const mode of Object.values(commands)) {
    const run = new Sandbox(sdk, mode)
    await assert.rejects(run.call("delete_messages", {}, z.unknown()), /Unexpected write/)
    await assert.rejects(run.call("execute_channel_creation", {}, z.unknown()), /Unexpected write/)
    if (mode !== "write") await assert.rejects(run.call("send_message", {}, z.unknown()), /Unexpected write/)
  }
  assert.equal(mock.mock.callCount(), 0)
  const run = new Sandbox(sdk, "write")
  await assert.rejects(run.call("send_message", {}, z.unknown()))
  assert.equal(mock.mock.callCount(), 1)
  assert.equal(run.checked.size, 0)
  await assert.rejects(run.call("get_channel", {}, z.unknown()))
  assert.equal(mock.mock.callCount(), 3)
  assert.equal(run.checked.size, 0)
})

function challenge(message = planDigest, key = "confirm_channel_creation") {
  return {
    resultType: "input_required", requestState: "signed-state",
    inputRequests: { [key]: { method: "elicitation/create", params: { message } } },
  }
}

test("sandbox review declines the signed challenge and binds the refusal to the plan", async t => {
  const sdk = client()
  const run = new Sandbox(sdk, "review")
  const args = { guildId: env.GC_SANDBOX_GUILD_ID }
  const params = { name: "execute_channel_creation", arguments: { ...args, planDigest } }
  const calls: unknown[] = []
  t.mock.method(sdk, "request", async (request: unknown) => {
    calls.push(request)
    if (calls.length === 1) return challenge()
    return { structuredContent: { status: "confirmation-declined", planDigest } }
  })
  await assert.rejects(run.review("execute_channel_creation", args, planDigest, async () => true))
  await assert.rejects(run.review("delete_messages", {}, planDigest))
  await run.review("execute_channel_creation", args, planDigest)
  assert.deepEqual(calls, [
    { method: "tools/call", params },
    { method: "tools/call", params: {
      ...params, requestState: "signed-state", inputResponses: { confirm_channel_creation: { action: "decline" } },
    } },
  ])
  assert.deepEqual([...run.declined], ["execute_channel_creation"])
  assert.equal(run.checked.size, 0)
})

test("a throttled confirmation reports only fixed diagnostics and never repeats either request", async t => {
  for (const stage of ["signed confirmation", "refusal"]) {
    const sdk = client()
    const run = new Sandbox(sdk, "review")
    let calls = 0
    t.mock.method(sdk, "request", async () => {
      calls++
      if (stage === "refusal" && calls === 1) return challenge()
      return { isError: true, structuredContent: {
        status: "rate-limited",
        error: { name: "DiscordApiError", message: "private provider text", statusCode: 429, retryAfterMs: 1 },
      } }
    })
    await assert.rejects(run.review("execute_channel_creation", {}, planDigest), {
      message: "Sandbox check failed at execute_channel_creation " + stage + " (DiscordApiError 429)",
    })
    assert.equal(calls, stage === "refusal" ? 2 : 1)
    assert.equal(run.declined.size, 0)
  }
})

test("evidence rejections require the exact error contract and are excluded from successful coverage", async t => {
  const sdk = client()
  const run = new Sandbox(sdk, "admin")
  const error = { name: "GuildCommunityEvidenceError", message: "Discord returned unknown guild Community bot permission bits" }
  const expected = { isError: true, structuredContent: { status: "error", error } }
  let response = expected
  t.mock.method(sdk, "callTool", async () => response)
  for (response of [
    { ...expected, isError: false },
    { ...expected, structuredContent: { status: "error", error: { ...error, message: "unexpected" } } },
    { ...expected, structuredContent: { status: "error", error: { ...error, name: "PolicyError" } } },
  ]) await assert.rejects(run.expectEvidenceError("audit_guild_community", {}))
  assert.equal(run.blocked.size, 0)
  response = expected
  await run.expectEvidenceError("audit_guild_community", {})
  assert.deepEqual([...run.blocked], ["audit_guild_community"])
  assert.equal(run.checked.size + run.declined.size, 0)
  assert.match(run.report(), /Excluded from coverage after expected evidence rejections: audit_guild_community/)
})

test("no approval is requested on missing state, mismatched digest or an unexpected confirmation", async t => {
  for (const initial of [
    { ...challenge(planDigest, "confirm_deletion"), requestState: "" },
    challenge("another plan", "confirm_deletion"),
    challenge(planDigest, "confirm_channel_creation"),
    { ...challenge(), inputRequests: { ...challenge().inputRequests, ...challenge(planDigest, "confirm_deletion").inputRequests } },
    { structuredContent: { status: "completed" } },
  ]) {
    const sdk = client()
    const run = new Sandbox(sdk, "cleanup")
    const mock = t.mock.method(sdk, "request", async () => initial)
    const confirm = t.mock.fn(async () => false)
    await assert.rejects(run.review("delete_messages", { messageIds: [messageId] }, planDigest, confirm))
    assert.equal(confirm.mock.callCount(), 0)
    assert.equal(mock.mock.callCount(), 1)
    assert.equal(run.checked.size + run.declined.size, 0)
  }
})
