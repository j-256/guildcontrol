import assert from "node:assert/strict"
import test from "node:test"

async function helper() {
  const h = await import("../src/embedded-invite.js").catch(() => null)
  assert.ok(h, "embedded invite helper must exist")
  return h
}
const APPLICATION = "300"
const EXPECTED = { applicationId: APPLICATION, metadataSource: "exact-application" as const }
const TARGET_EXPECTED = { guildId: "100", channelId: "200", applicationId: APPLICATION }
const TARGET = { kind: "embedded-application", applicationId: APPLICATION, acknowledgeApplicationLaunch: true }
function application(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: APPLICATION, flags_new: "131072", name: "private-app-name", owner: { id: "500", username: "private-owner" }, team: { icon: "private-team-icon" }, custom_install_url: "https://private-app.invalid", ...changes }
}
function invite(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return { target_type: 2, target_application: application(), guild_id: "100", channel: { id: "200", type: 2, guild_id: "100" }, ...changes }
}

test("embedded selectors keep public acknowledgement separate from the closed transport target", async () => {
  const h = await helper(), selected = h.normalizeEmbeddedInviteTarget(TARGET)
  assert.deepEqual(selected, TARGET)
  assert.equal(Object.isFrozen(selected), true)
  assert.deepEqual(h.normalizeEmbeddedInviteTransportTarget({ kind: "embedded-application", applicationId: APPLICATION }), { kind: "embedded-application", applicationId: APPLICATION })
  assert.deepEqual(h.normalizeEmbeddedInviteExpected(TARGET_EXPECTED), TARGET_EXPECTED)
  for (const value of [null, undefined, false, {}, { kind: "embedded-application", applicationId: APPLICATION }, { ...TARGET, acknowledgeApplicationLaunch: false }, { ...TARGET, kind: "stream" }, { ...TARGET, userId: "400" }, { ...TARGET, extra: undefined }, { ...TARGET, applicationId: "0300" }]) assert.throws(() => h.normalizeEmbeddedInviteTarget(value), h.EmbeddedInviteEvidenceError)
  assert.throws(() => h.normalizeEmbeddedInviteTransportTarget(TARGET))
  assert.throws(() => h.normalizeEmbeddedInviteExpected({ ...TARGET_EXPECTED, metadataSource: "exact-application" }))
  for (const value of ["0", "0300", "+300", "300\n", "18446744073709551616", 300, "\uD800"]) assert.throws(() => h.canonicalEmbeddedInviteId(value))
  assert.equal(h.canonicalEmbeddedInviteId("18446744073709551615"), "18446744073709551615")
})

test("minimal current or exact metadata requires own exact ID and positive explicit application flags", async () => {
  const h = await helper()
  for (const metadataSource of ["current-application", "exact-application"] as const) for (const flags of [{ flags_new: "131072" }, { flags: 131072 }, { flags_new: "131072", flags: 131072 }]) {
    const snapshot = h.snapshotEmbeddedInviteApplication({ id: APPLICATION, ...flags }, { applicationId: APPLICATION, metadataSource })
    const view = h.embeddedInviteApplicationView(snapshot)
    assert.deepEqual(view, { applicationId: APPLICATION, metadataSource, flagSource: "flags_new" in flags ? "flags-new" : "flags", embedded: true, unknownFlagCount: 0, recipientEligibilityVerified: false, guildEligibilityVerified: false, regionEligibilityVerified: false, installationVerified: false, launchVerified: false })
    assert.equal(Object.isFrozen(view), true)
  }
  for (const raw of [{ flags_new: "131072" }, { id: "301", flags_new: "131072" }, { id: "0300", flags_new: "131072" }, { id: APPLICATION }, { id: APPLICATION, flags: null }]) assert.throws(() => h.snapshotEmbeddedInviteApplication(raw, EXPECTED), (error: unknown) => error instanceof h.EmbeddedInviteEvidenceError && error.reasonCode === "eligibility-unavailable")
  for (const raw of [{ id: APPLICATION, flags_new: "0" }, { id: APPLICATION, flags: 0 }, { id: APPLICATION, flags_new: "64", flags: 64 }]) assert.throws(() => h.snapshotEmbeddedInviteApplication(raw, EXPECTED), (error: unknown) => error instanceof h.EmbeddedInviteEvidenceError && error.reasonCode === "not-embedded")
  for (const expected of [{ applicationId: APPLICATION }, { ...EXPECTED, metadataSource: "public-discovery" }, { ...EXPECTED, extra: true }]) assert.throws(() => h.snapshotEmbeddedInviteApplication(application(), expected as never))
})

test("every reported flag source is validated before priority and bit17 disagreement cannot be hidden", async () => {
  const h = await helper()
  const badNew: unknown[] = [undefined, null, false, 131072, "", "0131072", "-1", "+131072", "131072\n", "1.0", "\uD800", "9".repeat(257)]
  for (const flags_new of badNew) assert.throws(() => h.snapshotEmbeddedInviteApplication({ id: APPLICATION, flags_new, flags: 131072 }, EXPECTED))
  for (const flags of [undefined, null, false, "131072", -0, -1, 1.5, Infinity, NaN, 9007199254740992]) assert.throws(() => h.snapshotEmbeddedInviteApplication({ id: APPLICATION, flags_new: "131072", flags }, EXPECTED))
  for (const raw of [{ id: APPLICATION, flags_new: "131072", flags: 0 }, { id: APPLICATION, flags_new: "0", flags: 131072 }]) assert.throws(() => h.snapshotEmbeddedInviteApplication(raw, EXPECTED), (error: unknown) => error instanceof h.EmbeddedInviteEvidenceError && error.reasonCode === "eligibility-unavailable")
  const future = (131072n | (1n << 100n)).toString()
  const view = h.embeddedInviteApplicationView(h.snapshotEmbeddedInviteApplication({ id: APPLICATION, flags_new: future, flags: 131072 }, EXPECTED))
  assert.equal(view.flagSource, "flags-new")
  assert.equal(view.unknownFlagCount, 1)
})

test("unknown flags count against application flags without importing permission bit semantics", async () => {
  const h = await helper()
  const raw = { id: APPLICATION, flags_new: (131072n | 64n | 1024n | (1n << 20n) | (1n << 100n)).toString() }
  const view = h.embeddedInviteApplicationView(h.snapshotEmbeddedInviteApplication(raw, EXPECTED))
  assert.equal(view.unknownFlagCount, 3)
  const legacy = h.embeddedInviteApplicationView(h.snapshotEmbeddedInviteApplication({ id: APPLICATION, flags: Number((1n << 52n) | 131072n | 64n) }, EXPECTED))
  assert.equal(legacy.unknownFlagCount, 1)
  assert.equal(legacy.flagSource, "flags")
  const large = ((10n ** 255n) | 131072n).toString()
  assert.equal(large.length, 256)
  h.snapshotEmbeddedInviteApplication({ id: APPLICATION, flags_new: large }, EXPECTED)
  assert.throws(() => h.snapshotEmbeddedInviteApplication({ id: APPLICATION, flags_new: `${large}0` }, EXPECTED))
})

test("private metadata witnesses retain only authoritative canonical identity source and value", async () => {
  const h = await helper(), raw = application({ flags: 131136 }), snapshot = h.snapshotEmbeddedInviteApplication(raw, EXPECTED)
  raw.flags_new = "0"
  ;(raw.owner as { username: string }).username = "changed-owner"
  assert.deepEqual(h.embeddedInviteApplicationWitness(snapshot), { applicationId: APPLICATION, metadataSource: "exact-application", flagSource: "flags-new", flagValue: "131072" })
  assert.equal(Object.isFrozen(h.embeddedInviteApplicationWitness(snapshot)), true)
  assert.equal(Object.isFrozen(snapshot), true)
  assert.doesNotMatch(JSON.stringify([h.embeddedInviteApplicationView(snapshot), h.embeddedInviteApplicationWitness(snapshot)]), /private-|owner|team|name|icon|url|settings|profile/u)
  const profileChanged = h.snapshotEmbeddedInviteApplication({ id: APPLICATION, flags_new: "131072", flags: 131072, name: "other", owner: null, future: { settings: [1, 2] } }, EXPECTED)
  h.assertEmbeddedInviteApplicationsMatch(snapshot, profileChanged)
  h.assertEmbeddedInviteApplicationsMatch(snapshot, h.snapshotEmbeddedInviteApplication({ id: APPLICATION, flags_new: "131072" }, EXPECTED))
  for (const forged of [{}, { ...snapshot }, Object.create(snapshot), new Proxy(snapshot, {})]) {
    assert.throws(() => h.embeddedInviteApplicationView(forged as never))
    assert.throws(() => h.embeddedInviteApplicationWitness(forged as never))
    assert.throws(() => h.assertEmbeddedInviteApplicationsMatch(snapshot, forged as never))
  }
})

test("metadata freshness detects authoritative source value application and lookup-source drift", async () => {
  const h = await helper(), before = h.snapshotEmbeddedInviteApplication(application(), EXPECTED)
  for (const [raw, expected] of [[{ id: APPLICATION, flags: 131072 }, EXPECTED], [{ id: APPLICATION, flags_new: "131136" }, EXPECTED], [{ id: "301", flags_new: "131072" }, { applicationId: "301", metadataSource: "exact-application" }], [{ id: APPLICATION, flags_new: "131072" }, { applicationId: APPLICATION, metadataSource: "current-application" }]] as const) assert.throws(() => h.assertEmbeddedInviteApplicationsMatch(before, h.snapshotEmbeddedInviteApplication(raw, expected)), (error: unknown) => error instanceof h.EmbeddedInviteEvidenceError && error.reasonCode === "application-drift")
})

test("each invite expansion independently proves embedded eligibility without cross-endpoint flag parity", async () => {
  const h = await helper()
  assert.deepEqual(h.assertEmbeddedInviteTarget(invite(), TARGET_EXPECTED), { ...TARGET_EXPECTED, targetType: 2, basis: "reported-embedded-application-target", eligibility: { applicationId: APPLICATION, flagSource: "flags-new", embedded: true, unknownFlagCount: 0 } })
  const variant = h.assertEmbeddedInviteTarget(invite({ target_application: { id: APPLICATION, flags: 131136 } }), TARGET_EXPECTED)
  assert.deepEqual(variant.eligibility, { applicationId: APPLICATION, flagSource: "flags", embedded: true, unknownFlagCount: 0 })
  const future = h.assertEmbeddedInviteTarget(invite({ target_application: { id: APPLICATION, flags_new: (131072n | (1n << 100n)).toString(), flags: 131072 } }), TARGET_EXPECTED)
  assert.equal(future.eligibility.unknownFlagCount, 1)
  assert.doesNotMatch(JSON.stringify(future), /private-|flagValue|flags_new|owner|team|name|icon|url/u)
  assert.equal(Object.isFrozen(future.eligibility), true)
  for (const target_application of [null, {}, { id: "301", flags_new: "131072" }, { id: APPLICATION }, { id: APPLICATION, flags: 0 }, { id: APPLICATION, flags_new: "131072", flags: 0 }, { id: APPLICATION, flags_new: "131072", flags: null }]) assert.throws(() => h.assertEmbeddedInviteTarget(invite({ target_application }), TARGET_EXPECTED))
})

test("target alias opposite stream and channel message contradictions refuse without guessed fields", async () => {
  const h = await helper()
  for (const patch of [{ target_application_id: APPLICATION }, { target_user: null, target_user_id: null }, { target_channel_id: "200", target_message_id: null }, { channel: { id: "200" } }]) h.assertEmbeddedInviteTarget(invite(patch), TARGET_EXPECTED)
  for (const patch of [{ target_type: 1 }, { target_type: null }, { target_type: 3 }, { target_application_id: "301" }, { target_application_id: null }, { target_user: {} }, { target_user_id: "400" }, { target_channel_id: "201" }, { target_message_id: "500" }, { guild_id: "101" }, { channel: { id: "201" } }, { channel: { id: "200", type: 13 } }, { channel: { id: "200", guild_id: "101" } }]) assert.throws(() => h.assertEmbeddedInviteTarget(invite(patch), TARGET_EXPECTED))
  for (const key of ["target_type", "target_application"]) {
    const raw = invite(); delete raw[key]
    assert.throws(() => h.assertEmbeddedInviteTarget(raw, TARGET_EXPECTED))
  }
})

test("application and invite caps apply per resolution while discarded profile drift does not enter freshness", async () => {
  const h = await helper(), raw = { id: APPLICATION, flags_new: "131072", profile: "" }, overhead = Buffer.byteLength(JSON.stringify(raw))
  const before = h.snapshotEmbeddedInviteApplication({ ...raw, profile: "x".repeat(262144 - overhead - 2) + "é" }, EXPECTED)
  const after = h.snapshotEmbeddedInviteApplication({ ...raw, profile: "y".repeat(262144 - overhead - 2) + "é" }, EXPECTED)
  h.assertEmbeddedInviteApplicationsMatch(before, after)
  assert.throws(() => h.snapshotEmbeddedInviteApplication({ ...raw, profile: "x".repeat(262144 - overhead + 1) }, EXPECTED))
  const rawInvite = invite({ future: "" }), inviteOverhead = Buffer.byteLength(JSON.stringify(rawInvite))
  h.assertEmbeddedInviteTarget({ ...rawInvite, future: "x".repeat(262144 - inviteOverhead) }, TARGET_EXPECTED)
  assert.throws(() => h.assertEmbeddedInviteTarget({ ...rawInvite, future: "x".repeat(262144 - inviteOverhead + 1) }, TARGET_EXPECTED))
})

test("bounded own capture detaches graphs and rejects hostile shapes without callbacks", async () => {
  const h = await helper(); let callbacks = 0
  const original = { nested: ["exact"] }, frozen = h.captureEmbeddedInviteValue(original), mutable = h.captureEmbeddedInviteData(original)
  original.nested[0] = "changed"
  assert.deepEqual(frozen, { nested: ["exact"] }); assert.deepEqual(mutable, { nested: ["exact"] })
  assert.equal(Object.isFrozen(frozen.nested), true); assert.equal(Object.isFrozen(mutable), false)
  const hostile = [new Proxy({}, { ownKeys() { callbacks++; return [] }, getPrototypeOf() { callbacks++; return Object.prototype } }), Object.defineProperty({}, "flags_new", { enumerable: true, get() { callbacks++; return "131072" } }), Object.create({ flags_new: "131072" }), { toJSON() { callbacks++; return {} } }, [,,], { nested: -0 }, { nested: Infinity }, { nested: "\uD800" }]
  for (const raw of hostile) {
    assert.throws(() => h.captureEmbeddedInviteData(raw))
    assert.throws(() => h.normalizeEmbeddedInviteTarget(raw))
    assert.throws(() => h.snapshotEmbeddedInviteApplication(raw, EXPECTED))
    assert.throws(() => h.assertEmbeddedInviteTarget(raw, TARGET_EXPECTED))
  }
  const signal = new AbortController(), captured = h.captureEmbeddedInviteRequestOptions({ signal: signal.signal })
  assert.notEqual(captured.signal, signal.signal)
  Object.defineProperty(signal.signal, "aborted", { get() { callbacks++; return false } })
  signal.abort(new Proxy({}, { get() { callbacks++; return "private-reason" } }))
  assert.equal(Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!.call(captured.signal), true)
  assert.throws(() => h.captureEmbeddedInviteRequestOptions(Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; return signal.signal } })))
  assert.throws(() => h.captureEmbeddedInviteRequestOptions({ automaticRateLimitRetry: true } as never))
  assert.equal(callbacks, 0)
})

test("generic graph limits stay distinct from the minimized metadata flag limits", async () => {
  const h = await helper(), raw = { text: "" }, overhead = Buffer.byteLength(JSON.stringify(raw))
  h.captureEmbeddedInviteData({ text: "x".repeat(8388608 - overhead) })
  assert.throws(() => h.captureEmbeddedInviteData({ text: "x".repeat(8388608 - overhead + 1) }))
  let nested: unknown = null
  for (let depth = 0; depth < 16; depth++) nested = { child: nested }
  h.captureEmbeddedInviteData(nested); assert.throws(() => h.captureEmbeddedInviteData({ child: nested }))
  h.captureEmbeddedInviteData(Array(1000).fill(null)); assert.throws(() => h.captureEmbeddedInviteData(Array(1001).fill(null)))
  const keys = Object.fromEntries(Array.from({ length: 128 }, (_, index) => [String(index), null]))
  h.captureEmbeddedInviteData(keys); assert.throws(() => h.captureEmbeddedInviteData({ ...keys, extra: null }))
  const nodes = [...Array.from({ length: 523 }, () => Array(1000).fill(null)), Array(763).fill(null)]
  h.captureEmbeddedInviteData(nodes)
  nodes[523]!.push(null)
  assert.throws(() => h.captureEmbeddedInviteData(nodes))
})

test("all failures remain fixed sanitized errors without provider values or raw causes", async () => {
  const h = await helper(), snapshot = h.snapshotEmbeddedInviteApplication(application(), EXPECTED)
  for (const run of [() => h.normalizeEmbeddedInviteTarget({ ...TARGET, applicationId: "private-app-id" }), () => h.snapshotEmbeddedInviteApplication(application({ flags_new: "private-flags" }), EXPECTED), () => h.assertEmbeddedInviteTarget(invite({ target_application: { id: "private-app-id", flags: 0 } }), TARGET_EXPECTED), () => h.embeddedInviteApplicationView({ ...snapshot } as never), () => h.captureEmbeddedInviteRequestOptions({ signal: Object.create(AbortSignal.prototype) } as never)]) assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof h.EmbeddedInviteEvidenceError)
    assert.equal(Object.hasOwn(error, "cause"), false)
    assert.doesNotMatch(String(error) + JSON.stringify(error), /private-|owner|team|300|200|100/u)
    return true
  })
})

test("flag projection never reads inherited nonselected flag sources", async () => {
  const h = await helper(), previous = Object.getOwnPropertyDescriptor(Object.prototype, "flags_new")
  let callbacks = 0
  try {
    Object.defineProperty(Object.prototype, "flags_new", { configurable: true, get() { callbacks++; return "0" } })
    const snapshot = h.snapshotEmbeddedInviteApplication({ id: APPLICATION, flags: 131072 }, EXPECTED)
    assert.equal(h.embeddedInviteApplicationView(snapshot).flagSource, "flags")
    assert.equal(callbacks, 0)
  } finally {
    if (previous) Object.defineProperty(Object.prototype, "flags_new", previous)
    else Reflect.deleteProperty(Object.prototype, "flags_new")
  }
})
