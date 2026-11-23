import assert from "node:assert/strict"
import test from "node:test"

const GUILD = "300", CHANNEL = "400", CODE = "private-native-target-code"
const NOW = "2026-11-23T00:30:00.000Z"
function raw() { return { type: 0, code: CODE, guild: { id: GUILD }, guild_id: GUILD, channel: { id: CHANNEL, guild_id: GUILD }, inviter: { id: "500", username: "private-profile" }, created_at: "2026-11-23T00:00:00.123456789Z", expires_at: "2026-11-23T01:00:00.123456789Z", max_age: 3600, max_uses: 100, uses: 2, temporary: false, flags: 0, roles: [] as unknown[] } }
const expected = { guildId: GUILD, channelId: CHANNEL, now: NOW }

test("native target snapshot retains strict finite ordinary invite metadata and private selector presence", async () => {
  const n = await import("../src/invite-target-native.js")
  const source = raw(), handle = n.snapshotInviteTargetNative(source, expected)
  source.roles.push({ id: "600" }); source.code = "changed"
  const view = n.inviteTargetNativeView(handle)
  assert.equal(n.inviteTargetNativeCode(handle), CODE); assert.deepEqual(view.roleIds, [])
  assert.equal(view.uses, 2); assert.equal(view.inviterUserId, "500"); assert.equal(view.createdAt, raw().created_at)
  assert.equal(view.target.kind, "ordinary"); assert.equal(Object.isFrozen(view), true)
  assert.doesNotMatch(JSON.stringify(view), /private-native-target-code|private-profile/)
  assert.notDeepEqual(n.inviteTargetNativeIdentity(handle), n.inviteTargetNativeIdentity(n.snapshotInviteTargetNative({ ...raw(), target_type: null }, expected)))
  const used = n.snapshotInviteTargetNative({ ...raw(), uses: 3 }, expected)
  assert.deepEqual(n.inviteTargetNativeIdentity(handle), n.inviteTargetNativeIdentity(used))
  assert.throws(() => n.inviteTargetNativeView({} as never))
})

test("native target snapshot refuses missing null malformed and unsupported security metadata", async () => {
  const n = await import("../src/invite-target-native.js")
  for (const key of ["type", "code", "guild", "guild_id", "channel", "inviter", "created_at", "expires_at", "max_age", "max_uses", "uses", "temporary", "flags", "roles"]) {
    const value = raw() as Record<string, unknown>; delete value[key]
    assert.throws(() => n.snapshotInviteTargetNative(value, expected), key)
  }
  const invalid = [{ roles: null }, { roles: [{ id: "600" }, { id: "600" }] }, { roles: [{ id: "0600" }] }, { roles: [{ id: "0" }] }, { flags: 2 }, { flags: 1, roles: [{ id: "600" }] }, { flags: undefined }, { max_age: 0 }, { max_uses: 0 }, { uses: 100 }, { uses: -1 }, { type: 1 }, { expires_at: NOW }, { created_at: "2026-11-24T00:00:00.000Z" }, { guild_id: "301" }, { channel: { id: "401" } }, { inviter: null }, { target_type: 1 }, { target_type: 0 }, { target_user: { id: "600" } }, { target_application: { id: "600" } }, { target_channel_id: "600" }, { target_message_id: "600" }, { guild_scheduled_event: { id: "600" } }]
  for (const patch of invalid) assert.throws(() => n.snapshotInviteTargetNative({ ...raw(), ...patch }, expected), JSON.stringify(patch))
  for (const patch of [{ target_type: null }, { target_user: null, target_application: null }, { target_channel_id: null, target_message_id: null, guild_scheduled_event: null }]) assert.doesNotThrow(() => n.snapshotInviteTargetNative({ ...raw(), ...patch }, expected))
})

test("native target snapshot refuses known selector and role aliases and binds explicit absence", async () => {
  const n = await import("../src/invite-target-native.js")
  const baseline = n.inviteTargetNativeIdentity(n.snapshotInviteTargetNative(raw(), expected))
  for (const field of ["target_user_id", "target_application_id", "guild_scheduled_event_id", "role_ids"]) {
    for (const value of field === "role_ids" ? [[], ["600"]] : ["600", 600, {}]) assert.throws(() => n.snapshotInviteTargetNative({ ...raw(), [field]: value }, expected), field)
    const explicitNull = n.snapshotInviteTargetNative({ ...raw(), [field]: null }, expected)
    assert.notDeepEqual(n.inviteTargetNativeIdentity(explicitNull), baseline, field)
    let callbacks = 0
    const hostile = Object.defineProperty(raw(), field, { enumerable: true, get() { callbacks++; throw new Error(CODE) } })
    assert.throws(() => n.snapshotInviteTargetNative(hostile, expected)); assert.equal(callbacks, 0)
  }
})

test("native guest evidence rejects a reported nonvoice partial channel without requiring optional type", async () => {
  const n = await import("../src/invite-target-native.js")
  for (const type of [0, 5, 13, 15, null, "2"]) assert.throws(() => n.snapshotInviteTargetNative({ ...raw(), flags: 1, channel: { id: CHANNEL, type } }, expected))
  for (const channel of [{ id: CHANNEL }, { id: CHANNEL, type: 2 }]) assert.equal(n.inviteTargetNativeView(n.snapshotInviteTargetNative({ ...raw(), flags: 1, channel }, expected)).flags, 1)
  assert.doesNotThrow(() => n.snapshotInviteTargetNative({ ...raw(), channel: { id: CHANNEL, type: 0 } }, expected))
})

test("native target snapshot rejects hostile evidence without caller callbacks or private errors", async () => {
  const n = await import("../src/invite-target-native.js"); let callbacks = 0
  const sources = [Object.create(raw()), new Proxy(raw(), { ownKeys() { callbacks++; throw new Error(CODE) } }), Object.defineProperty(raw(), "roles", { enumerable: true, get() { callbacks++; throw new Error(CODE) } }), { ...raw(), roles: [Object.create({ id: "600" })] }, { ...raw(), channel: Object.defineProperty({}, "id", { enumerable: true, get() { callbacks++; throw new Error(CODE) } }) }]
  for (const value of sources) assert.throws(() => n.snapshotInviteTargetNative(value, expected), error => { assert.doesNotMatch(String(error), new RegExp(CODE)); return true })
  assert.equal(callbacks, 0)
})
