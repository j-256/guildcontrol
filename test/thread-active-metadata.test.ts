import assert from "node:assert/strict"
import test from "node:test"
import { DiscordApiError } from "../src/errors.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ThreadDiscoveryService } from "../src/thread-discovery-service.js"

const guildId = "900", app = "100", bot = "200"
function thread(id: string, parent = "300", type = 11, archived = false) {
  return {
    id,
    guild_id: guildId,
    parent_id: parent,
    type,
    flags: 0,
    name: "Thread " + id,
    thread_metadata: { archived },
  }
}
function fixture(rows: ReturnType<typeof thread>[]) {
  const calls: string[] = [], denied = new Set<string>()
  const client = {
    async getCurrentApplication() {
      calls.push("app")
      return { id: app, bot: { id: bot, bot: true }, flags: 0 }
    },
    async getCurrentUser() {
      return { id: bot, bot: true }
    },
    async getGuild() {
      return { id: guildId, owner_id: "999" }
    },
    async getGuildMember() {
      return { user: { id: bot, bot: true }, roles: [], communication_disabled_until: null }
    },
    async getGuildRoles() {
      return [{
        id: guildId,
        name: "@everyone",
        position: 0,
        permissions: (DISCORD_PERMISSIONS.VIEW_CHANNEL | DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY).toString(),
      }]
    },
    async getChannelForThreadDiscovery(id: string) {
      calls.push("parent/" + id)
      return { id, guild_id: guildId, type: 0, flags: 0, name: "parent", permission_overwrites: [] }
    },
    async getActiveThreadsForDiscovery() {
      calls.push("active")
      return { threads: rows, members: [] }
    },
    async getThreadMembershipForDiscovery(id: string) {
      calls.push("proof/" + id)
      return { id, user_id: bot, flags: 0, join_timestamp: "2026-11-25T00:00:00Z" }
    },
  }
  const policy = {
    assertThreadDiscoveryAllowed(p: { id: string }) {
      if (denied.has(p.id)) throw Error("private-scope")
      return guildId
    },
    channelIdReadable(id: string) {
      return !denied.has(id)
    },
    assertChannelReadable(p: { id: string }) {
      if (denied.has(p.id)) throw Error("private-scope")
      return guildId
    },
  }
  const service = new ThreadDiscoveryService({
    client: client as never,
    policy,
    expectedApplicationId: app,
    expectedBotId: bot,
  })
  const run = async () => {
    assert.equal(typeof service.observeActiveMetadata, "function", "active-only observer must exist")
    return service.observeActiveMetadata(app, bot, { guildId, parentChannelIds: ["300", "301"] })
  }
  return { calls, denied, client, policy, run }
}

test("one active snapshot excludes cross-parent conflicts and unknown metadata and retains live scope witnesses", async () => {
  const f = fixture([
    thread("400"),
    thread("401", "301", 12),
    thread("405", "300", 87),
    thread("402"),
    thread("402", "301"),
    thread("410", "399"),
    thread("411"),
  ])
  f.denied.add("411")
  const result = await f.run()
  assert.deepEqual(result.parents.map((p) => p.rows.map((r) => r.id)), [["400"], ["401"]])
  assert.deepEqual(result.parents.map((p) => [p.observedCount, p.withheldCount]), [[1, 2], [1, 1]])
  assert.ok(result.parents[0]!.reasons.includes("scope-filtered"))
  assert.deepEqual(f.calls.filter((c) => c === "active" || c.startsWith("proof/")), ["active", "proof/401"])
  f.denied.add("405")
  assert.throws(result.assertCurrent, /scope/i)
})

test("conflicting observations cannot expose hidden or foreign-parent counts", async () => {
  const f = fixture([thread("400"), thread("400", "301"), thread("401"), thread("401", "399")])
  f.policy.assertChannelReadable = (row: { id: string; parent_id?: string }) => {
    if (row.id === "400" && row.parent_id === "301") throw Error("private policy")
    return guildId
  }
  const result = await f.run()
  assert.deepEqual(result.parents.map((p) => [p.status, p.observedCount, p.withheldCount]), [["partial", 0, 0], [
    "partial",
    0,
    0,
  ]])
})
test("reported unknown archive duration is withheld while omitted optional metadata remains eligible", async () => {
  const unsupported = { ...thread("400"), thread_metadata: { archived: false, auto_archive_duration: 61 } }
  const f = fixture([unsupported, thread("401")])
  const out = await f.run()
  assert.deepEqual(out.parents[0]?.rows.map((row) => row.id), ["401"])
  assert.deepEqual([
    out.parents[0]?.status,
    out.parents[0]?.observedCount,
    out.parents[0]?.withheldCount,
    out.parents[0]?.reasons,
  ], ["partial", 1, 1, ["unsupported-metadata"]])
})

test("archived rows invalidate their selected parent, and private 401 fails the request", async () => {
  const f = fixture([thread("400"), thread("401", "301", 11, true)])
  assert.deepEqual((await f.run()).parents.map((p) => [p.status, p.observedCount]), [["observed", 1], [
    "unavailable",
    null,
  ]])
  const denied = fixture([thread("402", "300", 12)])
  denied.client.getThreadMembershipForDiscovery = async () => {
    throw new DiscordApiError({ method: "GET", route: "private", status: 401, message: "private" })
  }
  await assert.rejects(
    denied.run(),
    (e) => e instanceof DiscordApiError && e.status === 401 && !String(e).includes("private"),
  )
})
test("final loss of depended-on private management authority and mid-proof cancellation fail the whole request", async () => {
  const f = fixture([thread("401", "301", 12)])
  const roles = f.client.getGuildRoles.bind(f.client)
  let manage = true
  f.client.getGuildRoles = async () =>
    (await roles()).map((r) => ({
      ...r,
      permissions: (BigInt(r.permissions) | (manage ? DISCORD_PERMISSIONS.MANAGE_THREADS : 0n)).toString(),
    }))
  f.client.getActiveThreadsForDiscovery = async () => {
    manage = false
    return { threads: [thread("401", "301", 12)], members: [] }
  }
  await assert.rejects(f.run(), /scope|authority/i)
  const g = fixture([thread("401", "301", 12)])
  g.client.getThreadMembershipForDiscovery = async () => {
    throw new DOMException("private sentinel", "AbortError")
  }
  await assert.rejects(
    g.run(),
    (e) => e instanceof Error && e.name === "AbortError" && !e.message.includes("sentinel"),
  )
})

test("all parents preflight before I/O and deterministic membership proofs share a request-wide limit", async () => {
  const denied = fixture([])
  denied.denied.add("301")
  await assert.rejects(denied.run())
  assert.deepEqual(denied.calls, [])
  const f = fixture(Array.from({ length: 101 }, (_, i) => thread(String(2000 - i), i % 2 ? "300" : "301", 12)))
  const result = await f.run()
  const reads = f.calls.filter((c) => c.startsWith("proof/"))
  assert.equal(reads.length, 100)
  assert.equal(reads[0], "proof/1900")
  assert.equal(reads.at(-1), "proof/1999")
  assert.ok(result.parents.some((p) => p.reasons.includes("membership-proof-bound")))
})
