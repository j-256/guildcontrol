import assert from "node:assert/strict"
import test from "node:test"
import { DiscordApiError } from "../src/errors.js"
import type { MemberExportRecord } from "../src/member-export.js"
import { GuildMemberExportService } from "../src/member-export-service.js"

const policy = { assertGuildAllowed() {}, assertMemberDirectoryAllowed() {} }
const row = (i: number): MemberExportRecord => ({
  userId: String(i),
  roleIds: [],
  bot: null,
  joinedAt: { state: "unreported" },
  pending: null,
  timeoutUntil: { state: "unreported" },
})
const outputMaxBytes = 65536

test("byte stop inside a validated page resumes after the last exported ID without skipping members", async () => {
  const all = Array.from({ length: 130 }, (_, i) => row(i + 1))
  const queries: [string | undefined, number][] = []
  const service = new GuildMemberExportService({
    policy,
    outputMaxBytes,
    async listGuildMemberExportPage(_, after, limit) {
      queries.push([after, limit])
      return all.slice(Number(after ?? 0), Number(after ?? 0) + limit).reverse()
    },
  })
  const ids: string[] = []
  let cursor: string | undefined
  for (;;) {
    const result = await service.collect("1", "2", {
      guildId: "3",
      memberLimit: 100,
      maxBytes: 8192,
      ...(cursor ? { afterUserId: cursor } : {}),
    })
    ids.push(...result.artifact!.document.members.map((r) => r.userId))
    assert.equal(result.coverage.pagesAccepted, 1)
    if (result.coverage.state === "exhausted") break
    assert.equal(result.coverage.state, "byte-limit")
    assert.equal(result.coverage.nextAfterUserId, ids.at(-1))
    cursor = result.coverage.nextAfterUserId!
  }
  assert.deepEqual(ids, all.map((r) => r.userId))
  assert.ok(queries.length > 1)
  assert.ok(queries.every(([, limit]) => limit === 100))
})

test("full and short pages distinguish member, page, empty suffix and failed whole-page admission", async () => {
  const first = Array.from({ length: 1000 }, (_, i) => row(i + 1))
  const unavailable = Error("PRIVATE")
  for (
    const [second, state] of [
      [[], "exhausted"],
      [[row(1001), row(1000)], "invalid-evidence"],
      [unavailable, "provider-unavailable"],
    ] as const
  ) {
    const calls: [string | undefined, number][] = []
    const service = new GuildMemberExportService({
      policy,
      outputMaxBytes: 2097152,
      async listGuildMemberExportPage(_, after, limit) {
        calls.push([after, limit])
        if (!after) return first.slice(0, limit)
        if (second instanceof Error) throw second
        return second
      },
    })
    const result = await service.collect("1", "2", { guildId: "3", memberLimit: 1002 })
    assert.equal(result.coverage.state, state)
    assert.equal(result.coverage.exportedMembers, 1000)
    assert.equal(result.coverage.pagesAccepted, state === "exhausted" ? 2 : 1)
    assert.deepEqual(calls, [[undefined, 1000], ["1000", 2]])
    assert.equal(
      (await service.collect("1", "2", { guildId: "3", memberLimit: 1002, pageLimit: 1 })).coverage.state,
      "page-limit",
    )
    assert.equal((await service.collect("1", "2", { guildId: "3", memberLimit: 4 })).coverage.state, "member-limit")
    const suffix = await service.collect("1", "2", { guildId: "3", afterUserId: "1000" })
    assert.equal(suffix.status, state === "exhausted" ? "ok" : "unavailable")
    assert.equal(suffix.artifact === null, state !== "exhausted")
    assert.equal(suffix.coverage.nextAfterUserId, state === "exhausted" ? null : "1000")
    assert.ok(!JSON.stringify(suffix).includes("PRIVATE"))
  }
})

test("denials, backwards clocks, and cancellation or revocation in the final policy check discard every row", async () => {
  for (const status of [401, 403]) {
    const service = new GuildMemberExportService({
      policy,
      outputMaxBytes,
      async listGuildMemberExportPage() {
        throw new DiscordApiError({ status, method: "GET", route: "PRIVATE", message: "PRIVATE" })
      },
    })
    await assert.rejects(
      service.collect("1", "2", { guildId: "3" }),
      (e: Error) =>
        !String(e).includes("PRIVATE") && !("cause" in e) && e instanceof DiscordApiError && e.status === status,
    )
  }
  for (const fault of ["backward", "cancel", "revoke"]) {
    let samples = 0
    const abort = new AbortController()
    const service = new GuildMemberExportService({
      outputMaxBytes,
      now() {
        samples++
        return new Date(fault === "backward" ? 5 - samples : 5)
      },
      policy: {
        ...policy,
        assertMemberDirectoryAllowed() {
          if (samples !== 2) return
          if (fault === "revoke") throw Error("PRIVATE")
          if (fault === "cancel") abort.abort("PRIVATE")
        },
      },
      async listGuildMemberExportPage() {
        return []
      },
    })
    await assert.rejects(
      service.collect("1", "2", { guildId: "3" }, { signal: abort.signal }),
      (e: Error) =>
        !String(e).includes("PRIVATE") && !("cause" in e) && (fault !== "cancel" || e.name === "AbortError"),
    )
  }
})

test("pinned bot observations reject an explicit contradiction anywhere on a page and retain unknown absence", async () => {
  let marker: boolean | null = false
  const service = new GuildMemberExportService({
    policy,
    outputMaxBytes,
    async listGuildMemberExportPage() {
      return [row(1), { ...row(2), bot: marker }]
    },
  })
  const request = { guildId: "3" }
  const invalid = await service.collect("1", "2", request)
  assert.equal(invalid.coverage.state, "invalid-evidence")
  assert.equal(invalid.artifact, null)
  marker = null
  const valid = await service.collect("1", "2", request)
  assert.equal(valid.artifact?.document.members.at(-1)?.bot, null)
})

test("loss of access after a complete page discards the prefix, including denial during the last awaited read", async () => {
  const page = Array.from({ length: 1000 }, (_, i) => row(i + 1))
  for (const fault of ["http", "scope", "cancel"]) {
    const abort = new AbortController()
    let reads = 0, allowed = true
    const service = new GuildMemberExportService({
      outputMaxBytes: 2097152,
      policy: {
        assertGuildAllowed() {
          if (!allowed) throw Error("PRIVATE")
        },
        assertMemberDirectoryAllowed() {},
      },
      async listGuildMemberExportPage() {
        if (++reads === 1) return page
        if (fault === "http") {
          throw new DiscordApiError({ status: 403, route: "PRIVATE", method: "GET", message: "PRIVATE" })
        }
        if (fault === "scope") {
          allowed = false
        }
        if (fault === "cancel") {
          abort.abort("PRIVATE")
        }
        return []
      },
    })
    await assert.rejects(
      service.collect("1", "2", { guildId: "3", memberLimit: 1001 }, { signal: abort.signal }),
      (e: Error) => !String(e).includes("PRIVATE") && !("cause" in e),
    )
    assert.equal(reads, 2)
  }
})
