import assert from "node:assert/strict"
import test from "node:test"

import { captureInitialPositionValue, strictInitialPositionLayout, strictInitialPositionInventory, collectInitialPositionEvidence, InitialChannelPositionWatch } from "../src/channel-initial-position.js"
import { GatewayChannelLayoutStore, type GatewayChannelLayoutSnapshot, type GatewayChannelLayoutSource } from "../src/gateway-channel-layout.js"

const GUILD = "100"
const OLD = "200"
const NEW = "300"
const NOW = "2026-11-17T00:00:00.000Z"
function store() {
  const value = new GatewayChannelLayoutStore({ enabled: true, guildIds: new Set([GUILD]), clock: () => new Date(NOW) })
  value.ingestDispatch("GUILD_CREATE", { id: GUILD, channels: [{ id: OLD, type: 0, parent_id: null, position: 0, flags: 0 }] })
  return value
}

test("selected topology captures strict own data without invoking getters, proxies or serialization", () => {
  let callbacks = 0
  const getter = Object.defineProperty({}, "position", { enumerable: true, get() { callbacks++; return 0 } })
  const proxy = new Proxy({}, { getPrototypeOf() { callbacks++; return Object.prototype }, ownKeys() { callbacks++; return [] } })
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic
  for (const input of [getter, proxy, cyclic, Object.create({ position: 0 }), { toJSON() { callbacks++; return {} } }, [ , 1], { [Symbol("private")]: 1 }]) assert.throws(() => captureInitialPositionValue(input))
  assert.equal(callbacks, 0)
  const layout = store().getChannelLayout(GUILD)
  assert.throws(() => strictInitialPositionLayout(Object.create(layout) as GatewayChannelLayoutSnapshot, GUILD))
  assert.throws(() => strictInitialPositionLayout({ ...layout, channels: [{ ...layout.channels[0]!, channelId: "0200" }] }, GUILD))
  assert.throws(() => strictInitialPositionInventory([{ id: OLD, guild_id: GUILD, type: 0, position: 0 }], GUILD))
  const item = { id: OLD, guild_id: GUILD, type: 0, parent_id: null, position: 0 }
  const captured = strictInitialPositionInventory([item], GUILD)
  item.position = 7
  assert.equal(captured[0]?.position, 0)
})

test("HTTP evidence is captured at resolution before the after-layout read can mutate its graph", async () => {
  const value = store()
  const item = { id: OLD, guild_id: GUILD, type: 0, parent_id: null, position: 0 }
  let reads = 0
  const source: GatewayChannelLayoutSource = {
    layoutEnabled: true, getChannelLayoutStatus: () => value.getChannelLayoutStatus(), subscribeChannelLayouts: listener => value.subscribeChannelLayouts(listener),
    getChannelLayout: guildId => { if (++reads === 2) item.position = 9; return value.getChannelLayout(guildId) },
  }
  const result = await collectInitialPositionEvidence(GUILD, source, async () => [item])
  assert.equal(result.channels[0]?.position, 0)
  assert.equal(item.position, 9)
})

test("real Gateway reentrant listeners cannot hide a transient survivor change behind a restored final layout", () => {
  const value = store()
  let changed = false
  value.subscribeChannelLayouts(() => {
    if (changed) return
    changed = true
    value.ingestDispatch("CHANNEL_UPDATE", { guild_id: GUILD, id: OLD, type: 0, parent_id: null, position: 9, flags: 0 })
    value.ingestDispatch("CHANNEL_UPDATE", { guild_id: GUILD, id: OLD, type: 0, parent_id: null, position: 0, flags: 0 })
  })
  const watch = new InitialChannelPositionWatch(value, value.getChannelLayout(GUILD), { parentId: null, type: 0, position: 0 }, 5)
  watch.arm()
  value.ingestDispatch("CHANNEL_CREATE", { guild_id: GUILD, id: NEW, type: 0, parent_id: null, position: 0, flags: 0 })
  assert.equal(value.getChannelLayout(GUILD).channels.find(entry => entry.channelId === OLD)?.position, 0)
  assert.throws(() => watch.expect(NEW))
  watch.close()
})

test("selected watch waits finitely for a new exact entry and honors cancellation", async () => {
  for (const abort of [false, true]) {
    const value = store()
    const watch = new InitialChannelPositionWatch(value, value.getChannelLayout(GUILD), { parentId: null, type: 0, position: 0 }, 5)
    watch.arm(); watch.expect(NEW)
    const controller = new AbortController()
    if (abort) controller.abort()
    await assert.rejects(watch.wait(controller.signal))
    watch.close()
  }
})
