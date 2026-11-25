import assert from "node:assert/strict"
import test from "node:test"
import { guildOverviewDirectChannelType, projectGuildOverviewChannelInventory } from "../src/guild-overview.js"

test("guild direct inventory rejects DM and thread types while retaining unknown numeric types", () => {
  for (const type of [1, 3, 10, 11, 12]) assert.throws(() => guildOverviewDirectChannelType(type))
  assert.deepEqual(projectGuildOverviewChannelInventory([{ id: "8", type: 77, name: "transient" }], "6"), [{
    id: "8",
    type: 77,
    guild_id: "6",
  }])
})

async function candidates() {
  const module = await import("../src/guild-resource-candidates.js").catch(() => null)
  assert.ok(module?.normalizeFindGuildResourcesRequest, "candidate request normalization must exist")
  return module
}

test("candidate requests own defaults, selected bounded prefixes, and unique exact parents", async () => {
  const { normalizeFindGuildResourcesRequest: normalize } = await candidates()
  const base = { guildId: "6", query: "  cafe\u0301 " }
  assert.deepEqual(normalize(base), { guildId: "6", query: "café", kinds: ["channels", "roles"], limit: 10 })
  for (
    const extra of [
      { query: "#" },
      { query: "_- " },
      { query: "\ud900" },
      { query: "\nfoo" },
      { kinds: ["members"], query: "a" },
      { memberLimit: 1 },
      { parentChannelIds: ["7"] },
      { kinds: ["activeThreads"] },
      { kinds: ["activeThreads"], parentChannelIds: ["7", "7"] },
      { kinds: ["channels", "channels"] },
      { limit: 51 },
    ]
  ) assert.throws(() => normalize({ ...base, ...extra }))
  assert.equal(normalize({ ...base, kinds: ["members"], query: "8" }).memberLimit, 25)
})

test("candidate matching ranks alias strength once per resource and preserves pre-cap ambiguity", async () => {
  const { rankGuildResourceCandidates: rank } = await candidates()
  const source = [
    { kind: "member" as const, id: "8", username: "dev", nickname: "Dev Ops", globalName: "dev" },
    { kind: "role" as const, id: "7", name: "dev" },
    { kind: "channel" as const, id: "10", name: "dev" },
    { kind: "thread" as const, id: "11", name: "#DEV" },
    { kind: "channel" as const, id: "14", name: "dev-log" },
    { kind: "channel" as const, id: "13", name: "pre_dev" },
  ]
  const result = rank(source, "dev", 2)
  assert.deepEqual(result.candidates.map((row) => [row.id, row.strength]), [["10", 4], ["7", 4]])
  assert.equal(result.matchedCount, 6)
  assert.equal(result.strongestMatchCount, 3)
  assert.equal(result.truncated, true)
  assert.equal(result.ambiguity, "multiple")
  assert.deepEqual(
    rank(source, "dev", 10).candidates.slice(2).map((row) => [row.matchedAlias, row.strength, row.label]),
    [["globalName", 4, "Dev Ops"], ["name", 3, "#DEV"], ["name", 2, "dev-log"], ["name", 1, "pre_dev"]],
  )
  assert.equal(rank(source, "8", 10).candidates[0]?.matchKind, "exact-id")
  assert.equal(rank(source, "v", 10).matchedCount, 0)
  assert.equal(rank([...source, source[0]!], "dev", 10).matchedCount, 6)
})
