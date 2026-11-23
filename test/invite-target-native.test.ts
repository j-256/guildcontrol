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

test("native finite target view and private identity retain exact serialized baseline", async () => {
  const n = await import("../src/invite-target-native.js"), { createHash } = await import("node:crypto")
  const handle = n.snapshotInviteTargetNative(raw(), expected)
  assert.equal(createHash("sha256").update(JSON.stringify(n.inviteTargetNativeView(handle))).digest("hex"), "32ea192eb7967964455c5154af29b8d200351bdfef6004feca4b97ddbaf2d8cf")
  assert.equal(createHash("sha256").update(JSON.stringify(n.inviteTargetNativeIdentity(handle))).digest("hex"), "643a926deb1ce044196e59917d5ca3777f83bc5fb1bafcd539891217d50c61c1")
})

test("native target snapshot admits only acknowledged exact never-expiring or unlimited-use policy", async () => {
  const n = await import("../src/invite-target-native.js"), context = { ...expected, acknowledgeReusableInvite: true as const }
  for (const patch of [{ max_age: 0, expires_at: null }, { max_uses: 0, uses: 2147483647 }, { max_age: 0, expires_at: null, max_uses: 0, uses: 0 }]) {
    assert.throws(() => n.snapshotInviteTargetNative({ ...raw(), ...patch }, expected))
    const handle = n.snapshotInviteTargetNative({ ...raw(), ...patch }, context), view = n.inviteTargetNativeView(handle)
    assert.equal(view.maxAgeSeconds, patch.max_age ?? 3600); assert.equal(view.maxUses, patch.max_uses ?? 100); assert.equal(view.expiresAt, patch.max_age === 0 ? null : raw().expires_at)
    assert.deepEqual(Object.keys(view), Object.keys(n.inviteTargetNativeView(n.snapshotInviteTargetNative(raw(), expected))))
    assert.notDeepEqual(n.inviteTargetNativeIdentity(handle), n.inviteTargetNativeIdentity(n.snapshotInviteTargetNative(raw(), expected)))
    if (patch.max_uses === 0) assert.deepEqual(n.inviteTargetNativeIdentity(handle), n.inviteTargetNativeIdentity(n.snapshotInviteTargetNative({ ...raw(), ...patch, uses: patch.uses === 0 ? 1 : 0 }, context)))
  }
  assert.deepEqual(n.inviteTargetNativeIdentity(n.snapshotInviteTargetNative(raw(), context)), n.inviteTargetNativeIdentity(n.snapshotInviteTargetNative(raw(), expected)))
  for (const max_age of [1, 604800]) assert.doesNotThrow(() => n.snapshotInviteTargetNative({ ...raw(), max_age }, expected))
  for (const max_uses of [1, 100]) assert.doesNotThrow(() => n.snapshotInviteTargetNative({ ...raw(), max_uses, uses: 0 }, expected))
})

test("native reusable target snapshot refuses incomplete inconsistent overflow and callback metadata", async () => {
  const n = await import("../src/invite-target-native.js"), context = { ...expected, acknowledgeReusableInvite: true as const }, reusable = { ...raw(), max_age: 0, expires_at: null, max_uses: 0 }
  const invalid: Record<string, unknown>[] = [{ max_age: -0 }, { max_age: -1 }, { max_age: 604801 }, { max_age: null }, { max_age: 0.5 }, { max_age: Number.MAX_SAFE_INTEGER + 1 }, { max_age: 1 }, { expires_at: raw().expires_at }, { expires_at: undefined }, { created_at: "2026-11-24T00:00:00.000Z" }, { max_uses: -0 }, { max_uses: -1 }, { max_uses: 101 }, { max_uses: null }, { uses: -0 }, { uses: -1 }, { uses: 2147483648 }, { uses: 0.5 }, { uses: Number.MAX_SAFE_INTEGER + 1 }, { uses: null }, { roles: null }, { temporary: true, roles: [{ id: "600" }] }, { flags: 1, roles: [{ id: "600" }] }, { target_type: 1 }]
  for (const patch of invalid) assert.throws(() => n.snapshotInviteTargetNative({ ...reusable, ...patch }, context), JSON.stringify(patch))
  for (const key of ["max_age", "max_uses", "uses", "expires_at", "created_at", "roles"]) { const value: Record<string, unknown> = { ...reusable }; delete value[key]; assert.throws(() => n.snapshotInviteTargetNative(value, context), key) }
  assert.throws(() => n.snapshotInviteTargetNative({ ...raw(), expires_at: null }, context))
  let callbacks = 0
  for (const key of ["expires_at", "max_age", "max_uses", "uses"]) {
    const value = Object.defineProperty({ ...reusable }, key, { enumerable: true, get() { callbacks++; throw new Error(CODE) } })
    assert.throws(() => n.snapshotInviteTargetNative(value, context), error => { assert.doesNotMatch(String(error), new RegExp(CODE)); return true })
  }
  const hostile = [Object.defineProperty({ ...expected }, "acknowledgeReusableInvite", { enumerable: true, get() { callbacks++; throw new Error(CODE) } }), new Proxy(context, { ownKeys() { callbacks++; throw new Error(CODE) } }), Object.assign(Object.create({ acknowledgeReusableInvite: true }), expected)]
  for (const value of hostile) assert.throws(() => n.snapshotInviteTargetNative(reusable, value), error => { assert.doesNotMatch(String(error), new RegExp(CODE)); return true })
  for (const value of [false, undefined, null, 1, "true"]) assert.throws(() => n.snapshotInviteTargetNative(reusable, { ...expected, acknowledgeReusableInvite: value } as never))
  assert.equal(callbacks, 0)
})
