import assert from "node:assert/strict"
import test from "node:test"
import { readGuildSecurityAuditIdentity } from "../src/guild-security-audit-identity.js"

const expected = { applicationId: "900000000000000001", botId: "900000000000000002" }
function fixture() {
  const calls = { application: 0, bot: 0 }
  const client = {
    async getCurrentApplication() { calls.application++; return { id: expected.applicationId, bot: { id: expected.botId } } },
    async getCurrentUser() { calls.bot++; return { id: expected.botId, bot: true } },
  }
  return { client, calls }
}
test("guild security identity uses fresh independent reads on every invocation", async () => {
  const f = fixture()
  assert.deepEqual(await readGuildSecurityAuditIdentity(f.client, expected, {}), expected)
  assert.deepEqual(await readGuildSecurityAuditIdentity(f.client, expected, {}), expected)
  assert.deepEqual(f.calls, { application: 2, bot: 2 })
})
test("guild security identity captures pins and selected ports before await", async () => {
  const f = fixture()
  const pins = { ...expected }
  const result = readGuildSecurityAuditIdentity(f.client, pins, {})
  pins.botId = "800000000000000001"
  f.client.getCurrentUser = async () => ({ id: pins.botId, bot: true })
  assert.deepEqual(await result, expected)
})
test("guild security identity refuses different or incomplete identities and suppresses provider text", async () => {
  for (const application of [{ id: expected.applicationId }, { id: expected.applicationId, bot: { id: "800000000000000001" } }, { id: "800000000000000001", bot: { id: expected.botId } }]) {
    const f = fixture()
    await assert.rejects(readGuildSecurityAuditIdentity({ ...f.client, getCurrentApplication: async () => application }, expected, {}), /identity is invalid or unavailable/u)
  }
  await assert.rejects(readGuildSecurityAuditIdentity({ ...fixture().client, getCurrentUser: async () => { throw new Error("private provider body") } }, expected, {}), error => error instanceof Error && error.message === "Discord guild security identity is invalid or unavailable" && error.cause === undefined)
})
test("guild security identity rejects accessors and proxies without invoking traps", async () => {
  let calls = 0
  const body = { id: expected.applicationId }
  Object.defineProperty(body, "bot", { get() { calls++; return { id: expected.botId } } })
  await assert.rejects(readGuildSecurityAuditIdentity({ ...fixture().client, getCurrentApplication: async () => body }, expected, {}))
  const proxy = new Proxy(expected, { get() { calls++; return expected.botId } })
  await assert.rejects(readGuildSecurityAuditIdentity(fixture().client, proxy, {}))
  const client = fixture().client
  Object.defineProperty(client.getCurrentUser, "bind", { get() { calls++; throw new Error("private method metadata") } })
  Object.defineProperty(client.getCurrentUser, "length", { get() { calls++; return 0 } })
  Object.defineProperty(client.getCurrentUser, "name", { get() { calls++; return "private method metadata" } })
  assert.deepEqual(await readGuildSecurityAuditIdentity(client, expected, {}), expected)
  assert.equal(calls, 0)
})

test("guild security identity captures each resolved response before a pending sibling can change it", async () => {
  const application = { id: "800000000000000001", bot: { id: expected.botId } }
  let release!: (value: unknown) => void
  const bot = new Promise(resolve => { release = resolve })
  const result = readGuildSecurityAuditIdentity({ getCurrentApplication: async () => application, getCurrentUser: () => bot }, expected, {})
  const rejected = assert.rejects(result, /identity is invalid or unavailable/u)
  await Promise.resolve()
  await Promise.resolve()
  application.id = expected.applicationId
  release({ id: expected.botId, bot: true })
  await rejected
})
test("guild security identity preserves cancellation before and during fresh reads", async () => {
  const f = fixture(), controller = new AbortController()
  controller.abort()
  await assert.rejects(readGuildSecurityAuditIdentity(f.client, expected, { signal: controller.signal }), /abort/iu)
  assert.deepEqual(f.calls, { application: 0, bot: 0 })
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const active = new AbortController()
  const result = readGuildSecurityAuditIdentity({ ...fixture().client, getCurrentUser: async () => { await pending; return { id: expected.botId, bot: true } } }, expected, { signal: active.signal })
  active.abort(new Error("private cancellation reason"))
  release()
  await assert.rejects(result, error => error instanceof DOMException && error.name === "AbortError" && !String(error).includes("private"))
})
