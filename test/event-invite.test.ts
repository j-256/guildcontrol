import assert from "node:assert/strict"
import test from "node:test"
import type { DiscordChannel, DiscordPermissionOverwrite } from "../src/types.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"

async function helper() {
  const h = await import("../src/event-invite.js").catch(() => null)
  assert.ok(h, "event invite helper must exist")
  return h
}
const expected = { guildId: "100", scheduledEventId: "200", channelId: "300" }
function event(entityType = 1) {
  return {
    id: "200",
    guild_id: "100",
    channel_id: entityType === 3 ? null : "300",
    name: " cafe\u0301 ",
    description: null,
    creator_id: null,
    image: null,
    scheduled_start_time: "2026-11-17T00:00:00.123456789+00:00",
    scheduled_end_time: entityType === 3 ? "2026-11-18T00:00:00Z" : null,
    status: 1,
    entity_type: entityType,
    entity_id: null,
    privacy_level: 2,
    recurrence_rule: null,
    guild_scheduled_event_exceptions: [],
    entity_metadata: entityType === 3 ? { location: "private location" } : null,
  }
}
function channel(type = 13, overwrites: unknown[] = []): DiscordChannel {
  return {
    id: "300",
    guild_id: "100",
    type,
    flags: 0,
    name: "channel",
    parent_id: null,
    permission_overwrites: overwrites as DiscordPermissionOverwrite[],
  }
}
function roles(permissions = "0") {
  return [{ id: "100", name: "@everyone", position: 0, managed: false, permissions }, {
    id: "500",
    name: "grant",
    position: 1,
    managed: false,
    permissions: P.VIEW_CHANNEL.toString(),
  }]
}
const grant = { id: "100", type: 0, allow: P.VIEW_CHANNEL.toString(), deny: "0" }
function recurrence() {
  return {
    start: "2026-11-17T00:00:00.123456789Z",
    frequency: 2,
    interval: 1,
    by_weekday: [1],
    by_n_weekday: null,
    by_month: null,
    by_month_day: null,
  }
}

test("event invite selection is exact and hostile presence never silently enters legacy", async () => {
  const h = await helper(), selected = { scheduledEventId: "200", acknowledgeEventExposure: true }
  assert.deepEqual(h.normalizeEventInviteAssociation(selected), selected)
  assert.equal(h.hasEventInviteAssociation({}), false)
  assert.equal(h.hasEventInviteAssociation({ eventAssociation: selected }), true)
  let callbacks = 0
  for (
    const raw of [
      new Proxy({}, {
        getPrototypeOf() {
          callbacks++
          return null
        },
        ownKeys() {
          callbacks++
          return []
        },
      }),
      Object.create({ eventAssociation: selected }),
      Object.defineProperty({}, "eventAssociation", {
        get() {
          callbacks++
          return selected
        },
      }),
      { eventAssociation: undefined },
    ]
  ) assert.throws(() => h.hasEventInviteAssociation(raw))
  for (
    const raw of [
      null,
      undefined,
      { ...selected, scheduledEventId: "0" },
      { ...selected, scheduledEventId: "0200" },
      { ...selected, scheduledEventId: "18446744073709551616" },
      { ...selected, acknowledgeEventExposure: false },
      { ...selected, kind: "event" },
    ]
  ) assert.throws(() => h.normalizeEventInviteAssociation(raw))
  assert.equal(callbacks, 0)
})

test("event invite native snapshot preserves required evidence privately and rejects omitted nullable fields", async () => {
  const h = await helper(),
    raw = { ...event(), future: { private: "private-unknown" } },
    snapshot = h.snapshotEventInviteEvent(raw, expected),
    view = h.eventInviteEventView(snapshot)
  assert.equal(view.scheduledEventId, "200")
  assert.equal(view.recurringParent, false)
  assert.doesNotMatch(JSON.stringify(view), /cafe|private-unknown|image|location/)
  const witness = h.eventInviteEventWitness(snapshot)
  assert.equal(witness.scheduled_start_time, raw.scheduled_start_time)
  assert.notEqual(JSON.stringify(witness), "{}")
  assert.equal(Object.isFrozen(witness), true)
  raw.future.private = "changed"
  assert.match(JSON.stringify(witness), /private-unknown/)
  for (
    const field of [
      "id",
      "guild_id",
      "name",
      "description",
      "channel_id",
      "creator_id",
      "image",
      "scheduled_start_time",
      "scheduled_end_time",
      "status",
      "entity_type",
      "entity_id",
      "privacy_level",
      "recurrence_rule",
      "guild_scheduled_event_exceptions",
      "entity_metadata",
    ]
  ) {
    const incomplete: any = event()
    delete incomplete[field]
    assert.throws(() => h.snapshotEventInviteEvent(incomplete, expected), field)
  }
  for (const value of [undefined, null, [null], Array(1)]) {
    assert.throws(() =>
      h.snapshotEventInviteEvent({ ...event(), guild_scheduled_event_exceptions: value }, expected)
    )
  }
  for (const value of [undefined, [], "recurrence"]) {
    assert.throws(() =>
      h.snapshotEventInviteEvent({ ...event(), recurrence_rule: value }, expected)
    )
  }
  for (const forged of [{}, { ...snapshot }, new Proxy(snapshot, {})]) {
    assert.throws(() => h.eventInviteEventWitness(forged as any))
  }
})

test("event invite useful status hosting and external destination obey exact independent contracts", async () => {
  const h = await helper()
  for (const entityType of [1, 2, 3]) {
    for (const status of [1, 2]) {
      const s = h.snapshotEventInviteEvent({ ...event(entityType), status }, expected)
      h.assertEventInviteChannel(s, channel(entityType === 1 ? 13 : entityType === 2 ? 2 : 0))
      if (entityType !== 3) {
        assert.throws(() => h.assertEventInviteChannel(s, channel(0)))
        assert.throws(() =>
          h.snapshotEventInviteEvent({ ...event(entityType), channel_id: "301" }, expected)
        )
      }
      if (entityType === 3) {
        assert.throws(() =>
          h.snapshotEventInviteEvent({ ...event(3), entity_metadata: null }, expected)
        )
      }
    }
  }
  for (const status of [0, 3, 4, 99]) {
    assert.throws(() => h.snapshotEventInviteEvent({ ...event(), status }, expected))
  }
  for (const entity_type of [0, 4, -0]) {
    assert.throws(() => h.snapshotEventInviteEvent({ ...event(), entity_type }, expected))
  }
  for (const entityType of [1, 2]) {
    assert.doesNotThrow(() =>
      h.snapshotEventInviteEvent(
        { ...event(entityType), entity_metadata: { future: "private" } },
        expected,
      )
    )
  }
  assert.throws(() =>
    h.snapshotEventInviteEvent(
      { ...event(), scheduled_start_time: "2026-02-31T00:00:00Z" },
      expected,
    )
  )
  assert.throws(() => h.snapshotEventInviteEvent({ ...event(), privacy_level: 1 }, expected))
})

test("event invite recurring parents and exceptions remain exact without occurrence claims", async () => {
  const h = await helper(),
    r = {
      ...event(),
      recurrence_rule: recurrence(),
      guild_scheduled_event_exceptions: [{
        event_id: "200",
        event_exception_id: "600",
        scheduled_start_time: null,
        scheduled_end_time: "2026-11-18T00:00:00.000000001Z",
        is_canceled: false,
      }],
    },
    s = h.snapshotEventInviteEvent(r, expected)
  assert.equal(h.eventInviteEventView(s).recurringParent, true)
  assert.equal(h.eventInviteEventView(s).occurrenceSelected, false)
  assert.deepEqual(h.eventInviteEventWitness(s).recurrence_rule, r.recurrence_rule)
  assert.throws(() => h.snapshotEventInviteEvent({ ...r, recurrence_rule: {} }, expected))
  assert.throws(() =>
    h.snapshotEventInviteEvent({
      ...r,
      guild_scheduled_event_exceptions: [{
        ...r.guild_scheduled_event_exceptions[0],
        event_id: "999",
      }],
    }, expected)
  )
})

test("event invite native and base expansion compare shared evidence without inventing external metadata", async () => {
  const h = await helper(),
    raw = event(3),
    native = h.snapshotEventInviteEvent(raw, expected),
    expansion: any = { ...raw }
  delete expansion.entity_metadata
  h.assertEventInviteExpansion(native, h.snapshotEventInviteExpansion(expansion, expected))
  for (
    const [key, value] of [["channel_id", "999"], ["status", 2], ["name", "different"], [
      "scheduled_start_time",
      "2026-11-17T00:00:00.123456788Z",
    ]]
  ) {
    assert.throws(() =>
      h.assertEventInviteExpansion(
        native,
        h.snapshotEventInviteExpansion({ ...expansion, [key as string]: value }, expected),
      )
    )
  }
  assert.doesNotThrow(() =>
    h.assertEventInviteExpansion(
      native,
      h.snapshotEventInviteExpansion({
        ...expansion,
        scheduled_start_time: "2026-11-17T00:00:00.123456789Z",
      }, expected),
    )
  )
  assert.throws(() => h.snapshotEventInviteEvent(expansion, expected))
})

test("event invite native equality binds unknown text and excludes only volatile expansions", async () => {
  const h = await helper(), before = h.snapshotEventInviteEvent(event(), expected)
  h.assertEventInviteEventsMatch(
    before,
    h.snapshotEventInviteEvent({
      ...event(),
      creator: { id: "900", username: "private" },
      user_count: 50,
      user_rsvp: { private: "changed" },
    }, expected),
  )
  for (
    const delta of [{ name: "changed" }, { future: 1 }, { status: 2 }, { image: "private-cover" }, {
      scheduled_start_time: "2026-11-17T00:00:00.123456788Z",
    }]
  ) {
    assert.throws(() =>
      h.assertEventInviteEventsMatch(
        before,
        h.snapshotEventInviteEvent({ ...event(), ...delta }, expected),
      )
    )
  }
})

test("event invite public view uses everyone alone and external adds no destination visibility veto", async () => {
  const h = await helper(),
    s = h.snapshotEventInviteEvent(event(), expected),
    input = {
      event: s,
      guildId: "100",
      guildOwnerId: "900",
      roles: roles(),
      channel: channel(13, [grant]),
    }
  assert.equal(h.proveEventInvitePublicView(input).viewChannel, true)
  for (
    const ow of [[{ ...grant, id: "500" }], [{ ...grant, id: "700", type: 1 }], [{
      ...grant,
      allow: "0",
      deny: P.VIEW_CHANNEL.toString(),
    }, { ...grant, id: "500" }]]
  ) assert.throws(() => h.proveEventInvitePublicView({ ...input, channel: channel(13, ow) }))
  const deniedMember = h.proveEventInvitePublicView({
    ...input,
    channel: channel(13, [grant, {
      id: "700",
      type: 1,
      allow: "0",
      deny: P.VIEW_CHANNEL.toString(),
    }]),
  })
  assert.equal(deniedMember.memberSpecificOverwritesApplied, false)
  assert.equal(deniedMember.ignoredMemberOverwriteCount, 1)
  assert.equal(deniedMember.recipientEligibilityVerified, false)
  const external = h.proveEventInvitePublicView({
    ...input,
    event: h.snapshotEventInviteEvent(event(3), expected),
    channel: channel(0),
  })
  assert.equal(external.basis, "external-guild-visible")
  assert.equal(external.viewChannel, "not-applicable")
})

test("event invite closed graphs options and private URL never invoke caller callbacks", async () => {
  const h = await helper()
  let callbacks = 0
  const hostile = new Proxy({}, {
    get() {
      callbacks++
      return "private"
    },
    getPrototypeOf() {
      callbacks++
      return null
    },
    ownKeys() {
      callbacks++
      return []
    },
  })
  for (
    const value of [
      hostile,
      Object.defineProperty({}, "private", {
        enumerable: true,
        get() {
          callbacks++
          return 1
        },
      }),
      { bad: undefined },
      [1, , 2],
      { bad: -0 },
    ]
  ) assert.throws(() => h.captureEventInviteValue(value))
  const control = new AbortController(),
    opts = h.captureEventInviteRequestOptions({ signal: control.signal })
  assert.equal(Object.isFrozen(opts), true)
  control.abort(hostile)
  assert.equal(opts.signal?.aborted, true)
  const url = h.decorateEventInviteUrl("private/?#&code", "200")
  assert.equal(url, "https://discord.gg/private%2F%3F%23%26code?event=200")
  for (const code of [hostile, ".", "..", "bad\ncode", "\ud800", "x".repeat(257)]) {
    assert.throws(() => h.decorateEventInviteUrl(code, "200"))
  }
  assert.equal(callbacks, 0)
})

test("event invite body caps are independent from generic role and channel graph capture", async () => {
  const h = await helper(),
    raw = { ...event(), padding: "" },
    empty = Buffer.byteLength(JSON.stringify(raw)),
    exact = { ...raw, padding: "x".repeat(h.EVENT_INVITE_LIMITS.eventResponseBytes - empty) }
  assert.doesNotThrow(() => h.snapshotEventInviteEvent(exact, expected))
  assert.throws(() =>
    h.snapshotEventInviteEvent({ ...exact, padding: exact.padding + "x" }, expected)
  )
  const inventory = { roles: [{ private: "x".repeat(300000) }] }
  assert.doesNotThrow(() => h.captureEventInviteValue(inventory))
  const cap = h.EVENT_INVITE_LIMITS.responseBytes
  assert.doesNotThrow(() => h.captureEventInviteValue({ private: "x".repeat(cap - 14) }))
  assert.throws(() => h.captureEventInviteValue({ private: "x".repeat(cap - 13) }))
})

test("event invite exported channel assertion rejects malformed overwrite policy independently", async () => {
  const h = await helper(), s = h.snapshotEventInviteEvent(event(), expected)
  for (
    const rows of [
      [null],
      [{ ...grant, allow: "01" }],
      [{ ...grant, allow: "1024", deny: "1024" }],
      [grant, grant],
      [{ ...grant, type: 2 }],
      [{ ...grant, extra: true }],
    ]
  ) assert.throws(() => h.assertEventInviteChannel(s, channel(13, rows)))
})

test("event invite expansion comparison leaves unknown nested timestamp-like data opaque", async () => {
  const h = await helper(),
    raw = {
      ...event(),
      recurrence_rule: {
        ...recurrence(),
        future: { start: "opaque private start", end: "opaque private end" },
      },
    },
    expanded: any = { ...raw }
  delete expanded.entity_metadata
  const native = h.snapshotEventInviteEvent(raw, expected)
  assert.doesNotThrow(() =>
    h.assertEventInviteExpansion(native, h.snapshotEventInviteExpansion(expanded, expected))
  )
  assert.throws(
    () =>
      h.assertEventInviteExpansion(
        native,
        h.snapshotEventInviteExpansion({
          ...expanded,
          recurrence_rule: { ...raw.recurrence_rule, future: { start: "changed" } },
        }, expected),
      ),
    (e) => {
      assert.equal((e as any).reasonCode, "expansion")
      return true
    },
  )
})

test("event invite provider and public-proof boundaries reject hostile fields without reflection", async () => {
  const h = await helper(), snapshot = h.snapshotEventInviteEvent(event(), expected)
  let callbacks = 0
  const proxy = new Proxy({}, {
    get() {
      callbacks++
      return "private"
    },
    ownKeys() {
      callbacks++
      return []
    },
    getPrototypeOf() {
      callbacks++
      return null
    },
  })
  const accessor = Object.defineProperty(event(), "name", {
    enumerable: true,
    get() {
      callbacks++
      return "private"
    },
  })
  for (const raw of [proxy, accessor]) {
    assert.throws(() => h.snapshotEventInviteEvent(raw, expected))
  }
  const input = {
    event: snapshot,
    guildId: "100",
    guildOwnerId: "900",
    roles: roles(),
    channel: channel(13, [grant]),
  }
  assert.throws(() => h.proveEventInvitePublicView(proxy as any))
  assert.throws(() => h.proveEventInvitePublicView({ ...input, roles: proxy as any }))
  assert.throws(() =>
    h.proveEventInvitePublicView(Object.defineProperty(input, "event", {
      enumerable: true,
      get() {
        callbacks++
        return snapshot
      },
    }))
  )
  assert.throws(() =>
    h.captureEventInviteRequestOptions(
      Object.defineProperty({}, "signal", {
        enumerable: true,
        get() {
          callbacks++
          return new AbortController().signal
        },
      }),
    )
  )
  assert.equal(callbacks, 0)
})

test("event invite everyone proof refuses incomplete unknown or contradictory authority evidence", async () => {
  const h = await helper(),
    s = h.snapshotEventInviteEvent(event(), expected),
    input = {
      event: s,
      guildId: "100",
      guildOwnerId: "100",
      roles: roles(),
      channel: channel(13, [grant]),
    }
  assert.equal(h.proveEventInvitePublicView(input).viewChannel, true)
  assert.throws(() => h.proveEventInvitePublicView({ ...input, channel: channel(13) }))
  for (
    const badRoles of [
      roles().slice(1),
      [roles()[0]!, roles()[0]!],
      [{ ...roles()[0]!, permissions: (1n << 63n).toString() }],
      [{ ...roles()[0]!, managed: true }],
      [{ ...roles()[0]!, position: 1 }],
    ]
  ) assert.throws(() => h.proveEventInvitePublicView({ ...input, roles: badRoles }))
  assert.throws(() =>
    h.proveEventInvitePublicView({
      ...input,
      channel: channel(13, [grant, { ...grant, id: "999" }]),
    })
  )
  assert.throws(() => h.assertEventInviteChannel(s, { ...channel(), flags: 2 ** 32 + 2 ** 17 }))
  assert.throws(() => h.assertEventInviteChannel(s, { ...channel(), guild_id: "999" }))
})

test("event invite recurring proof validates dense exception identities and required recurrence shapes", async () => {
  const h = await helper(), rule = recurrence()
  for (
    const key of [
      "start",
      "frequency",
      "interval",
      "by_weekday",
      "by_n_weekday",
      "by_month",
      "by_month_day",
    ]
  ) {
    const r: any = { ...rule }
    delete r[key]
    assert.throws(() => h.snapshotEventInviteEvent({ ...event(), recurrence_rule: r }, expected))
  }
  for (
    const delta of [{ frequency: 99 }, { by_weekday: [1, 1] }, { by_month: [13] }, {
      by_n_weekday: [{ n: 1, day: 7 }],
    }]
  ) {
    assert.throws(() =>
      h.snapshotEventInviteEvent({ ...event(), recurrence_rule: { ...rule, ...delta } }, expected)
    )
  }
  const exception = {
    event_id: "200",
    event_exception_id: "600",
    scheduled_start_time: null,
    scheduled_end_time: null,
    is_canceled: false,
  }
  for (
    const exceptions of [[exception, exception], [{ ...exception, is_canceled: undefined }], [{
      ...exception,
      scheduled_start_time: "2026-02-31T00:00:00Z",
    }]]
  ) {
    assert.throws(() =>
      h.snapshotEventInviteEvent(
        { ...event(), guild_scheduled_event_exceptions: exceptions },
        expected,
      )
    )
  }
})
