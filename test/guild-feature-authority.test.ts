import assert from "node:assert/strict"
import test from "node:test"
import { GuildCommunityService } from "../src/guild-community-service.js"
import { featureFixture } from "./guild-feature-fixture.js"

test("shared authority requires ordinary known bot membership and optional complete structural topology", async () => {
  const { community, state } = featureFixture("/unused")
  const inspect = (requireTopology: boolean) => community.inspectFeatureAuthority("500", "400", "100", { requireTopology })
  assert.equal((await inspect(false)).administrator, true)
  assert.equal(state.channelReads, 0)
  state.channels.push({ id: "303", guild_id: "100", position: 2, type: 99 })
  const evidence = await inspect(true)
  assert.equal(evidence.topology?.opaqueChannelCount, 1)
  assert.equal(evidence.topology?.modeledChannelCount, 2)
  assert.equal(JSON.stringify(evidence).includes("@everyone"), false)
  delete state.channels[0]!.permission_overwrites
  await assert.rejects(inspect(true))
  state.rolePermissions = (1n << 100n).toString()
  await assert.rejects(inspect(false))
})

test("unsupported channel overwrites stay opaque and bind observed structure without requiring modeled roles", async () => {
  const { community, state } = featureFixture("/unused")
  const opaque = { id: "999", type: 99, guild_id: "100", parent_id: null, position: 2,
    permission_overwrites: [{ id: "123", type: 0, allow: "2", deny: "8" }] }
  state.channels.push(opaque)
  const inspect = () => community.inspectFeatureAuthority("500", "400", "100", { requireTopology: true })
  const before = await inspect()
  opaque.permission_overwrites[0]!.allow = "4"
  assert.notEqual((await inspect()).topology?.digest, before.topology?.digest)
})

test("supporting member and role transport errors keep provider text private", async () => {
  const { community, client } = featureFixture("/unused")
  client.getGuildRoles = async () => { throw new Error("private provider role detail") }
  await assert.rejects(community.inspectFeatureAuthority("500", "400", "100", { requireTopology: false }), error =>
    error instanceof Error && !error.message.includes("private provider") && error.cause === undefined)
})

test("Community-only policy cannot authorize any feature evidence request", async () => {
  const fixture = featureFixture("/unused")
  const community = new GuildCommunityService({ ...fixture, policy: {
    assertGuildCommunityAuditable() {}, assertGuildCommunityChangeable() {},
  } })
  for (const requireTopology of [false, true]) {
    await assert.rejects(community.inspectFeatureAuthority("500", "400", "100", { requireTopology }))
  }
  assert.equal(fixture.state.transportCalls, 0)
})

test("feature audit alone reads REST evidence without consulting Community or Gateway", async () => {
  const fixture = featureFixture("/unused")
  const denied = () => { throw new Error("Community audit denied") }
  const community = new GuildCommunityService({ ...fixture,
    layoutSource: { ...fixture.layoutSource, layoutEnabled: false, getChannelLayout() { throw new Error("Unexpected Gateway access") } },
    policy: {
      assertGuildFeatureAuditable(guildId) { assert.equal(guildId, "100") },
      assertGuildCommunityAuditable: denied,
      assertGuildCommunityChangeable: denied,
    },
  })
  const evidence = await community.inspectFeatureAuthority("500", "400", "100", { requireTopology: false })
  assert.equal(evidence.guild.id, "100")
  assert.equal(evidence.topology, null)
  assert.equal(fixture.state.channelReads, 0)
  const calls = fixture.state.transportCalls
  await assert.rejects(community.get("500", "400", "100"), /Community audit denied/)
  assert.equal(fixture.state.transportCalls, calls)
})
