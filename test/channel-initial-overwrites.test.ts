import assert from "node:assert/strict"
import test from "node:test"

import {
  canonicalInitialChannelOverwriteRows,
  captureInitialChannelOverwriteRequestOptions,
  captureInitialChannelOverwriteValue,
  compileInitialChannelOverwrites,
  initialChannelOverwriteRowsEqual,
  normalizeInitialChannelOverwrites,
  type InitialChannelOverwriteSelection,
} from "../src/channel-initial-overwrites.js"

const GUILD = "100"
const BOT = "200"
function compile(selection: InitialChannelOverwriteSelection, parentOverwrites: unknown = [], parentId: string | null = null) {
  return compileInitialChannelOverwrites({ selection, guildId: GUILD, botId: BOT, parentId, parentOverwrites })
}
function row(id: string, type: 0 | 1, allow = "0", deny = "0") { return { id, type, allow, deny } }

test("empty explicit policy remains an explicit empty array and parent replacement needs exact consent", () => {
  assert.deepEqual(compile({ base: "empty", mode: "explicit", targets: [] }).permissionOverwrites, [])
  assert.equal(compile({ base: "empty", mode: "explicit", targets: [] }).parentSyncExpected, null)
  const parent = [row("300", 0, "1024", "2048"), row("400", 1, "0", "1024")]
  assert.throws(() => compile({ base: "empty", mode: "explicit", targets: [] }, parent, "500"))
  assert.throws(() => compile({ base: "parent", mode: "explicit", targets: [] }))
  assert.throws(() => compile({ base: "empty", acknowledgeParentReplacement: true, mode: "explicit", targets: [] }))
  const replaced = compile({ base: "empty", acknowledgeParentReplacement: true, mode: "explicit", targets: [] }, parent, "500")
  assert.equal(replaced.parentReplacementAcknowledged, true)
  assert.equal(replaced.parentSyncExpected, false)
  assert.deepEqual(replaced.permissionOverwrites, [])
  assert.equal(replaced.discardedParentOverwrites.length, 2)
  assert.deepEqual(replaced.requiredRoleScopeIds, ["300"])
  assert.deepEqual(replaced.requiredUserScopeIds, ["400"])
  assert.deepEqual(replaced.requiredMemberIds, ["400"])
  assert.equal(replaced.diffs[1]!.changes[0]!.before, "deny")
})

test("explicit named changes preserve unmentioned parent policy and untouched zero rows", () => {
  const parent = [row("100", 0, "0", "2048"), row("300", 0, "3072", "16384"), row("400", 1), row("500", 0, "0", "1024")]
  const result = compile({ base: "parent", mode: "explicit", targets: [{ target: { kind: "role", roleId: "300" }, changes: [{ permission: "VIEW_CHANNEL", state: "deny" }] }, { target: { kind: "role", roleId: "500" }, changes: [{ permission: "VIEW_CHANNEL", state: "inherit" }] }] }, parent, "600")
  assert.deepEqual(result.permissionOverwrites, [row("100", 0, "0", "2048"), row("300", 0, "2048", "17408"), row("400", 1)])
  assert.deepEqual(result.requiredRoleScopeIds, ["300", "500"])
  assert.equal(result.parentSyncExpected, false)
  assert.deepEqual(result.outgoingPermissionNames, ["VIEW_CHANNEL", "SEND_MESSAGES", "EMBED_LINKS"])
  assert.equal(result.diffs.find(value => value.id === "500")!.after, null)
  assert.deepEqual(compile({ base: "parent", mode: "explicit", targets: [] }, parent, "600").permissionOverwrites, parent)
  assert.equal(compile({ base: "parent", mode: "explicit", targets: [] }, parent, "600").parentSyncExpected, true)
})

test("restricted VIEW clears residual role and member grants while preserving unrelated bits and member denies", () => {
  const parent = [row("100", 0, "1024", "2048"), row("300", 0, "3072"), row("400", 1, "5120"), row("500", 0, "0", "1024"), row("600", 1, "0", "1024"), row("700", 1)]
  const result = compile({ base: "parent", mode: "restricted-view", audience: [{ kind: "role", roleId: "500" }], connectorView: "allow" }, parent, "800")
  assert.deepEqual(result.permissionOverwrites, [row("100", 0, "0", "3072"), row("200", 1, "1024"), row("300", 0, "2048"), row("400", 1, "4096"), row("500", 0, "1024"), row("600", 1, "0", "1024"), row("700", 1)])
  assert.deepEqual(result.residualViewGrantRemovals.map(value => value.id), ["300", "400"])
  assert.deepEqual(result.memberViewDenialIds, ["600"])
  assert.deepEqual(result.requiredRoleScopeIds, ["300", "500"])
  assert.deepEqual(result.requiredUserScopeIds, ["400"])
  assert.deepEqual(result.requiredMemberIds, ["400"])
  assert.equal(result.selectedTargets.some(value => value.target.kind === "connector" && value.id === BOT), true)
})

test("inherited positive bot policy needs ordinary user authority beyond separately selected connector VIEW", () => {
  const parent = [row("200", 1, "3072"), row("300", 0, "0", "1024"), row("400", 1, "0", "1024")]
  const untouched = compile({ base: "parent", mode: "explicit", targets: [] }, parent, "500")
  assert.deepEqual(untouched.requiredUserScopeIds, [BOT])
  const selected = compile({ base: "parent", mode: "restricted-view", audience: [], connectorView: "allow" }, parent, "500")
  assert.deepEqual(selected.requiredUserScopeIds, [BOT])
  assert.deepEqual(selected.inheritedPositiveOverwrites[0]!.allow, ["SEND_MESSAGES"])
  assert.deepEqual(compile({ base: "parent", mode: "restricted-view", audience: [], connectorView: "allow" }, [row(BOT, 1, "1024")], "500").requiredUserScopeIds, [])
  assert.deepEqual(compile({ base: "empty", acknowledgeParentReplacement: true, mode: "explicit", targets: [] }, parent, "500").requiredUserScopeIds, [BOT, "400"])
})

test("parent replacement cannot silently remove connector VIEW restrictions without exact authority", () => {
  const parent = [row(BOT, 1, "0", "1024")]
  const selection = { base: "empty", acknowledgeParentReplacement: true, mode: "explicit", targets: [] } as const
  const removed = compile(selection, parent, "500")
  assert.deepEqual(removed.requiredUserScopeIds, [BOT])
  assert.deepEqual(removed.requiredMemberIds, [BOT])
  const explicit = { ...selection, targets: [{ target: { kind: "connector" }, changes: [{ permission: "VIEW_CHANNEL", state: "allow" }] }] } as const
  assert.deepEqual(compile(explicit, parent, "500").requiredUserScopeIds, [])
  assert.deepEqual(compile(explicit, [row(BOT, 1, "0", "3072")], "500").requiredUserScopeIds, [BOT])
  assert.deepEqual(compile(selection, [row(BOT, 1)], "500").requiredUserScopeIds, [BOT])
})

test("logical selectors are exact and connector permits only an explicit VIEW allow", () => {
  for (const selection of [
    { base: "empty", mode: "explicit", targets: [{ target: { kind: "role", roleId: GUILD }, changes: [{ permission: "VIEW_CHANNEL", state: "allow" }] }] },
    { base: "empty", mode: "explicit", targets: [{ target: { kind: "member", userId: BOT }, changes: [{ permission: "VIEW_CHANNEL", state: "allow" }] }] },
    ...["deny", "inherit"].map(state => ({ base: "empty", mode: "explicit", targets: [{ target: { kind: "connector" }, changes: [{ permission: "VIEW_CHANNEL", state }] }] })),
    { base: "empty", mode: "explicit", targets: [{ target: { kind: "connector" }, changes: [{ permission: "SEND_MESSAGES", state: "allow" }] }] },
  ]) assert.throws(() => compile(selection as never))
  assert.deepEqual(compile({ base: "empty", mode: "explicit", targets: [{ target: { kind: "connector" }, changes: [{ permission: "VIEW_CHANNEL", state: "allow" }] }] }).permissionOverwrites, [row(BOT, 1, "1024")])
})

test("strict parent rows preserve zero and ordering but refuse aliases collisions overlaps unknown and nonchannel bits", () => {
  assert.deepEqual(canonicalInitialChannelOverwriteRows([row("400", 1), row("300", 0)]), [row("300", 0), row("400", 1)])
  assert.equal(initialChannelOverwriteRowsEqual([row("400", 1), row("300", 0)], [row("300", 0), row("400", 1)]), true)
  for (const rows of [[{ id: "300", type: 0, allow: "0" }], [row("0300", 0)], [row("300", 0), row("300", 1)], [row("300", 0, "1024", "1024")], [row("300", 0, "8")], [row("300", 0, (1n << 100n).toString())], [row("300", 0, "00")], [row("300", 0, null as never)], Array(1)]) assert.throws(() => canonicalInitialChannelOverwriteRows(rows))
  assert.throws(() => compile({ base: "empty", acknowledgeParentReplacement: true, mode: "explicit", targets: [] }, [row("300", 0, "8")], "500"))
  assert.throws(() => compile({ base: "parent", mode: "explicit", targets: [{ target: { kind: "member", userId: "300" }, changes: [{ permission: "VIEW_CHANNEL", state: "allow" }] }] }, [row("300", 0)], "500"))
})

test("complete final row capacity includes generated everyone and connector rows without dropping untouched zeros", () => {
  const audience = Array.from({ length: 98 }, (_, index) => ({ kind: "role" as const, roleId: String(index + 300) }))
  assert.equal(compile({ base: "empty", mode: "restricted-view", audience, connectorView: "allow" }).permissionOverwrites.length, 100)
  assert.throws(() => compile({ base: "empty", mode: "restricted-view", audience: [...audience, { kind: "role", roleId: "900" }], connectorView: "allow" }))
  const parent = Array.from({ length: 100 }, (_, index) => row(String(index + 300), 0))
  assert.throws(() => compile({ base: "parent", mode: "restricted-view", audience: [], connectorView: "allow" }, parent, "900"))
  assert.equal(compile({ base: "parent", mode: "explicit", targets: [] }, parent, "900").permissionOverwrites.length, 100)
})

test("request graphs and native options are copied before callbacks and retain cancellation", () => {
  let callbacks = 0
  const getter = Object.defineProperty({}, "mode", { enumerable: true, get() { callbacks++; return "explicit" } })
  const proxy = new Proxy({}, { ownKeys() { callbacks++; return [] }, getPrototypeOf() { callbacks++; return Object.prototype } })
  const cycle: Record<string, unknown> = {}; cycle.self = cycle
  const valid = { base: "empty", mode: "explicit", targets: [] }
  for (const value of [getter, proxy, cycle, { ...valid, unknown: undefined }, { ...valid, targets: Array(1) }, { ...valid, toJSON() { callbacks++; return valid } }, { ...valid, acknowledgeParentReplacement: undefined }]) assert.throws(() => normalizeInitialChannelOverwrites(value))
  const captured = captureInitialChannelOverwriteValue(valid)
  valid.mode = "restricted-view"
  assert.equal(captured.mode, "explicit")
  assert.equal(Object.isFrozen(captured), true)
  const controller = new AbortController()
  const options = captureInitialChannelOverwriteRequestOptions({ signal: controller.signal })
  assert.equal(Object.isFrozen(options), true)
  assert.equal(Object.isFrozen(options.signal), false)
  assert.equal(Reflect.set(options, "signal", new AbortController().signal), false)
  Object.defineProperty(controller.signal, "aborted", { get() { callbacks++; return false } })
  controller.abort()
  assert.equal(Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!.call(options.signal), true)
  assert.throws(() => captureInitialChannelOverwriteRequestOptions({ signal: controller.signal }))
  assert.equal(callbacks, 0)
})

test("every supported named permission compiles exact allow deny and inherit without masking", () => {
  const permissions = [
    ["CREATE_INSTANT_INVITE", "1"], ["MANAGE_CHANNELS", "16"], ["ADD_REACTIONS", "64"], ["PRIORITY_SPEAKER", "256"], ["STREAM", "512"],
    ["VIEW_CHANNEL", "1024"], ["SEND_MESSAGES", "2048"], ["SEND_TTS_MESSAGES", "4096"], ["MANAGE_MESSAGES", "8192"], ["EMBED_LINKS", "16384"],
    ["ATTACH_FILES", "32768"], ["READ_MESSAGE_HISTORY", "65536"], ["MENTION_EVERYONE", "131072"], ["USE_EXTERNAL_EMOJIS", "262144"],
    ["CONNECT", "1048576"], ["SPEAK", "2097152"], ["MUTE_MEMBERS", "4194304"], ["DEAFEN_MEMBERS", "8388608"], ["MOVE_MEMBERS", "16777216"], ["USE_VAD", "33554432"],
    ["MANAGE_ROLES", "268435456"], ["MANAGE_WEBHOOKS", "536870912"], ["USE_APPLICATION_COMMANDS", "2147483648"], ["REQUEST_TO_SPEAK", "4294967296"], ["MANAGE_EVENTS", "8589934592"],
    ["MANAGE_THREADS", "17179869184"], ["CREATE_PUBLIC_THREADS", "34359738368"], ["CREATE_PRIVATE_THREADS", "68719476736"], ["USE_EXTERNAL_STICKERS", "137438953472"],
    ["SEND_MESSAGES_IN_THREADS", "274877906944"], ["USE_EMBEDDED_ACTIVITIES", "549755813888"], ["USE_SOUNDBOARD", "4398046511104"], ["CREATE_EVENTS", "17592186044416"],
    ["USE_EXTERNAL_SOUNDS", "35184372088832"], ["SEND_VOICE_MESSAGES", "70368744177664"], ["SET_VOICE_CHANNEL_STATUS", "281474976710656"], ["SEND_POLLS", "562949953421312"],
    ["USE_EXTERNAL_APPS", "1125899906842624"], ["PIN_MESSAGES", "2251799813685248"], ["BYPASS_SLOWMODE", "4503599627370496"],
  ] as const
  for (const [permission, bit] of permissions) for (const state of ["allow", "deny", "inherit"] as const) {
    const result = compile({ base: "parent", mode: "explicit", targets: [{ target: { kind: "role", roleId: "300" }, changes: [{ permission, state }] }] }, [row("300", 0, bit)], "500")
    assert.deepEqual(result.permissionOverwrites, state === "inherit" ? [] : [row("300", 0, state === "allow" ? bit : "0", state === "deny" ? bit : "0")], `${permission}:${state}`)
  }
})

test("normalization refuses duplicate or cross-type selector identities and every unsupported spelling", () => {
  const target = { target: { kind: "role", roleId: "300" }, changes: [{ permission: "VIEW_CHANNEL", state: "allow" }] }
  for (const selection of [
    { base: "empty", mode: "explicit", targets: [target, target] },
    { base: "empty", mode: "explicit", targets: [target, { ...target, target: { kind: "member", userId: "300" } }] },
    { base: "empty", mode: "restricted-view", audience: [{ kind: "role", roleId: "300" }, { kind: "member", userId: "300" }], connectorView: "allow" },
    { base: "empty", mode: "explicit", targets: [{ ...target, changes: [...target.changes, ...target.changes] }] },
    { base: "empty", mode: "explicit", targets: [{ ...target, changes: [] }] },
    { base: "empty", mode: "explicit", targets: [{ ...target, changes: [{ permission: "ADMINISTRATOR", state: "allow" }] }] },
    { base: "empty", mode: "explicit", targets: [{ ...target, changes: [{ permission: "VIEW_CHANNEL", state: "ALLOW" }] }] },
    { base: "empty", mode: "restricted-view", audience: [], connectorView: "deny" },
    { base: "parent", acknowledgeParentReplacement: true, mode: "explicit", targets: [] },
  ]) assert.throws(() => normalizeInitialChannelOverwrites(selection))
})

test("strict compiler capture refuses malicious parent graphs and signal prototypes without callbacks or private errors", () => {
  let callbacks = 0
  const proxy = new Proxy(row("300", 0), { ownKeys() { callbacks++; throw new Error("private-marker") }, getPrototypeOf() { callbacks++; throw new Error("private-marker") } })
  const getter = Object.defineProperty(row("300", 0), "allow", { enumerable: true, get() { callbacks++; return "0" } })
  for (const parent of [[proxy], [getter], [{ ...row("300", 0), private: "private-marker" }]]) assert.throws(() => compile({ base: "parent", mode: "explicit", targets: [] }, parent, "500"), error => {
    assert(error instanceof Error)
    assert.equal(error.cause, undefined)
    assert.doesNotMatch(String(error) + JSON.stringify(error), /private-marker|300|500/u)
    return true
  })
  const signal = new AbortController().signal
  Object.setPrototypeOf(signal, new Proxy(AbortSignal.prototype, { getPrototypeOf() { callbacks++; return AbortSignal.prototype } }))
  assert.throws(() => captureInitialChannelOverwriteRequestOptions({ signal }))
  const aborted = new AbortController()
  aborted.abort(new Proxy(new Error("private-marker"), { getPrototypeOf() { callbacks++; throw new Error("private-marker") } }))
  assert.throws(() => captureInitialChannelOverwriteRequestOptions({ signal: aborted.signal }))
  assert.equal(callbacks, 0)
})
