import assert from "node:assert/strict"
import test from "node:test"
import { GuildResourceCandidateService } from "../src/guild-resource-candidate-service.js"
import type { ActiveThreadMetadataObservation } from "../src/thread-discovery.js"
import { ChannelInventoryService } from "../src/channel-inventory-service.js"

async function fixture() {
  const module = await import("../src/guild-resource-candidate-service.js").catch(() => null)
  assert.ok(module?.GuildResourceCandidateService, "candidate service must exist")
  const allowed = new Set(["7", "8", "9"]), calls: string[] = []
  const policy = {
    assertGuildAllowed() {},
    assertMemberDirectoryAllowed() {},
    channelIdReadable(id: string) {
      return allowed.has(id)
    },
    assertThreadDiscoveryAllowed() {
      throw Error("disabled")
    },
    filterChannels<T extends { id: string }>(rows: T[]) {
      return rows.filter((r) => allowed.has(r.id))
    },
  }
  const channels = new ChannelInventoryService({
    policy,
    client: {
      async getGuildChannels() {
        calls.push("channels")
        return [
          { id: "7", guild_id: "5", name: "dev", type: 0 },
          { id: "8", guild_id: "5", name: "ignored", type: 0 },
          { id: "9", guild_id: "5", type: 0 },
          { id: "10", guild_id: "5", name: "dev", type: 0 },
        ]
      },
    },
  })
  const times = [new Date("2026-11-25T12:00:00Z"), new Date("2026-11-25T12:00:01Z")]
  let onRoles = () => {}
  const service = new module.GuildResourceCandidateService({
    policy,
    channels,
    now: () => times.shift()!,
    async getGuildRoles() {
      calls.push("roles")
      onRoles()
      throw Error("private-provider")
    },
  })
  return {
    service,
    allowed,
    calls,
    times,
    onRoles(fn: () => void) {
      onRoles = fn
    },
  }
}

test("default search reports named and withheld direct channels, unavailable roles and no optional reads", async () => {
  const f = await fixture()
  const result = await f.service.find("1", "2", { guildId: "5", query: "dev" })
  assert.deepEqual(result.candidates.map((c) => c.id), ["7"])
  assert.deepEqual([result.coverage.channels.observedCount, result.coverage.channels.withheldCount], [2, 1])
  assert.equal(result.coverage.roles.observedCount, null)
  assert.equal(result.coverage.members.status, "not-requested")
  assert.equal(result.coverage.activeThreads.status, "not-requested")
  assert.deepEqual(f.calls, ["channels", "roles"])
  assert.doesNotMatch(JSON.stringify(result), /private-provider|ignored/)
})
test("unmatched and nameless channel revocation fails the request after later sections", async () => {
  for (const id of ["8", "9"]) {
    const f = await fixture()
    f.onRoles(() => f.allowed.delete(id))
    await assert.rejects(f.service.find("1", "2", { guildId: "5", query: "dev", limit: 1 }), /scope/i)
  }
})
function activeFixture(
  source: () => unknown,
  now = () => new Date(),
  channelIdReadable: (id: string, parentId?: string | null) => boolean = () => true,
) {
  return new GuildResourceCandidateService({
    activeThreads: {
      async observeActiveMetadata() {
        return source() as ActiveThreadMetadataObservation
      },
    },
    policy: {
      assertGuildAllowed() {},
      assertMemberDirectoryAllowed() {},
      assertThreadDiscoveryAllowed() {
        return "5"
      },
      channelIdReadable,
    },
    now,
  })
}
const activeRequest = {
  guildId: "5",
  query: "dev",
  kinds: ["activeThreads"] as const,
  parentChannelIds: ["7", "8"],
}
function observation() {
  return {
    applicationId: "1",
    botUserId: "2",
    guildId: "5",
    assertCurrent() {},
    parents: ["7", "8"].map((parentChannelId, i) => ({
      parentChannelId,
      status: "observed",
      rows: [{ id: String(20 + i), parentChannelId, type: 11, name: "dev-thread" }],
      observedCount: 1,
      withheldCount: 0,
      membershipProofReads: 0,
      reasons: [] as string[],
    })),
  }
}
test("candidate service rejects malformed active observations before admitting nested IDs", async () => {
  type Sample = ReturnType<typeof observation>
  const malformed: Array<(s: Sample) => void> = [
    (s) => {
      s.parents[0]!.rows[0]!.parentChannelId = "8"
    },
    (s) => {
      s.parents[0]!.rows[0]!.id = "0009"
    },
    (s) => {
      s.parents[0]!.rows[0]!.type = 77
    },
    (s) => {
      s.parents[0]!.rows[0]!.name = "bad\u0001"
    },
    (s) => {
      s.parents[1]!.rows[0]!.id = "20"
    },
    (s) => {
      s.parents[0]!.rows.length = 0
    },
    (s) => {
      s.parents[0]!.status = "unavailable"
    },
    (s) => {
      s.parents[0]!.withheldCount = 1
    },
    (s) => {
      s.parents[0]!.reasons = ["untrusted"]
    },
    (s) => {
      s.parents[0]!.membershipProofReads = 101
    },
    (s) => {
      Reflect.deleteProperty(s, "assertCurrent")
    },
    (s) => {
      Object.defineProperty(s, "assertCurrent", {
        get() {
          assert.fail("invoked accessor")
        },
      })
    },
  ]
  for (const breakEvidence of malformed) {
    const sample = observation()
    breakEvidence(sample)
    const result = await activeFixture(() => sample).find("1", "2", activeRequest)
    assert.deepEqual(result.candidates, [])
    assert.deepEqual([result.coverage.activeThreads.status, result.coverage.activeThreads.reasons], [
      "unavailable",
      ["invalid-evidence"],
    ])
  }
})
test("active adapter rows are owned before a bound witness can mutate its source, and final scope loss is sanitized", async () => {
  const sample = observation()
  let calls = 0, revoked = false
  sample.assertCurrent = function () {
    assert.equal(this, sample)
    calls++
    sample.parents[0]!.rows[0]!.name = "changed"
    if (revoked) throw Error("private-scope-sentinel")
  }
  const result = await activeFixture(() => sample).find("1", "2", activeRequest)
  assert.deepEqual(result.candidates.map((c) => c.label), ["dev-thread", "dev-thread"])
  assert.ok(calls > 1)
  let clockCalls = 0
  await assert.rejects(
    activeFixture(() => observationWithWitness(), () => {
      if (++clockCalls === 2) revoked = true
      return new Date()
    }).find("1", "2", activeRequest),
    (e) => e instanceof Error && /scope/i.test(e.message) && !e.message.includes("sentinel"),
  )
  function observationWithWitness() {
    return {
      ...observation(),
      assertCurrent() {
        if (revoked) throw Error("private-scope-sentinel")
      },
    }
  }
})

test("non-void scope witnesses fail synchronously and native rejections remain handled through the final recheck", async () => {
  let methodReads = 0, unhandled = 0
  const countRejection = () => {
    unhandled++
  }
  const inaccessible = {
    get() {
      methodReads++
      throw Error("unexpected accessor")
    },
  }
  process.on("unhandledRejection", countRejection)
  try {
    for (
      const result of [
        () =>
          Object.defineProperties(Promise.reject(new Error("fixture rejection")), {
            then: inaccessible,
            catch: inaccessible,
          }),
        () => Object.defineProperty({}, "then", inaccessible),
        () => new Promise<void>(() => {}),
      ]
    ) {
      const sample = { ...observation(), assertCurrent: result }
      await assert.rejects(
        activeFixture(() => sample).find("1", "2", activeRequest),
        (error) =>
          error instanceof Error && /scope/i.test(error.message) && !/fixture|accessor/.test(error.message),
      )
    }
    let finalClock = false
    let clockCalls = 0
    const finalOnly = {
      ...observation(),
      assertCurrent() {
        if (finalClock) return Promise.reject(new Error("late fixture rejection"))
      },
    }
    const service = activeFixture(() => finalOnly, () => {
      if (++clockCalls === 2) finalClock = true
      return new Date()
    })
    await assert.rejects(service.find("1", "2", activeRequest), /scope/i)
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(unhandled, 0)
    assert.equal(methodReads, 0)
  } finally {
    process.off("unhandledRejection", countRejection)
  }
})

test("invalid and backwards observation clocks cannot produce results", async () => {
  for (const date of [new Date("invalid"), new Date("2001-01-01T00:00:00Z")]) {
    const f = await fixture()
    f.times[1] = date
    await assert.rejects(f.service.find("1", "2", { guildId: "5", query: "dev" }), /window/i)
  }
})

test("candidate consumer rechecks denied unmatched and capped threads under its own exact row scope", async () => {
  const sample = observation()
  for (const label of ["irrelevant", "dev-thread"]) {
    sample.parents[1]!.rows[0]!.name = label
    for (const late of [false, true]) {
      let clockReads = 0, allowed = late
      sample.assertCurrent = () => { if (clockReads === 2) allowed = false }
      const service = activeFixture(() => sample, () => {
        clockReads++
        return new Date("2026-11-25T00:00:00Z")
      }, (id, parentId) => {
        if (id === "20") return parentId === "7"
        return id === "21" && parentId === "8" && allowed
      })
      await assert.rejects(service.find("1", "2", { ...activeRequest, limit: 1 }), /resource read scope/iu)
    }
  }
})

test("candidate finder refuses delivery when its final exact thread lookup aborts", async () => {
  const controller = new AbortController()
  const reason = new Error("private candidate cancellation")
  let clockReads = 0, finalLookups = 0
  const service = activeFixture(observation, () => {
    clockReads++
    return new Date("2026-11-25T00:00:00Z")
  }, (id, parentId) => {
    if (id === "20" && parentId === "7") return true
    if (id !== "21" || parentId !== "8") return false
    if (clockReads === 2) {
      finalLookups++
      controller.abort(reason)
    }
    return true
  })
  await assert.rejects(
    service.find("1", "2", activeRequest, { signal: controller.signal }),
    (error: Error) => error.name === "AbortError" && error !== reason && error.cause === undefined &&
      !String(error).includes(reason.message),
  )
  assert.equal(finalLookups, 1)
  assert.equal(controller.signal.aborted, true)
})
