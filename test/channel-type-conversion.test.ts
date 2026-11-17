import assert from "node:assert/strict"
import test from "node:test"
import type {
  GatewayChannelLayoutSnapshot,
  GatewayChannelLayoutSource,
} from "../src/gateway-channel-layout.js"
async function helper() {
  const h = await import("../src/channel-type-conversion.js").catch(() => null)
  assert.ok(h, "contained conversion helper must exist")
  return h
}
const guildId = "100", channelId = "200"
function channel(type = 0) {
  return {
    id: channelId,
    guild_id: guildId,
    type,
    parent_id: null,
    position: 4,
    flags: 0,
    name: "private channel",
    permission_overwrites: [],
    unknown: { secret: "private" },
    last_message_id: "999",
  }
}
function thread(id = "300", type = 11) {
  return {
    id,
    guild_id: guildId,
    parent_id: channelId,
    type,
    flags: 0,
    name: "private thread",
    owner_id: "400",
    thread_metadata: {
      archived: false,
      archive_timestamp: null,
      auto_archive_duration: 1440,
      locked: false,
    },
    message_count: 4,
    member_count: 2,
    total_message_sent: 8,
    member: { user_id: "400" },
    unknown: { private: "value" },
  }
}
function envelope(rows: unknown[] = []) {
  return { threads: rows, members: [], has_more: false }
}
function layout(): GatewayChannelLayoutSnapshot {
  return {
    guildId,
    state: "ready",
    complete: true,
    reason: null,
    revision: 5,
    schemaVersion: 1,
    updatedAt: "2026-11-17T00:00:00.000Z",
    channels: [{ channelId, type: 0, parentChannelId: null, position: 4, obfuscated: false }, {
      channelId: "500",
      type: 99,
      parentChannelId: null,
      position: 7,
      obfuscated: true,
    }],
  }
}
function source() {
  let current = layout(), readHook: (() => void) | null = null
  let reads = 0
  const listeners = new Set<(guildId: string) => void>()
  const api: GatewayChannelLayoutSource = {
    layoutEnabled: true,
    getChannelLayout() {
      reads++
      readHook?.()
      return current
    },
    getChannelLayoutStatus() {
      return {} as never
    },
    subscribeChannelLayouts(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return {
    api,
    get reads() {
      return reads
    },
    get listeners() {
      return listeners.size
    },
    set readHook(value: (() => void) | null) {
      readHook = value
    },
    emit(value: GatewayChannelLayoutSnapshot) {
      current = value
      for (const listener of listeners) listener(guildId)
    },
  }
}
function converted(revision = 6) {
  const value = layout()
  value.revision = revision
  value.updatedAt = "2026-11-17T00:00:01.000Z"
  value.channels = value.channels.map((row) =>
    row.channelId === channelId ? { ...row, type: 5 } : row
  )
  return value
}

test("conversion closed graph and channel management allow exactly type0/5 change", async () => {
  const h = await helper()
  let callbacks = 0
  for (
    const input of [
      new Proxy({}, {
        ownKeys() {
          callbacks++
          return []
        },
      }),
      Object.defineProperty({}, "id", {
        enumerable: true,
        get() {
          callbacks++
          return channelId
        },
      }),
      [,],
      { x: undefined },
      Object.create({ id: channelId }),
    ]
  ) assert.throws(() => h.captureChannelTypeConversionData(input))
  const before = h.snapshotChannelTypeConversionChannel(channel(), guildId, channelId),
    after = h.snapshotChannelTypeConversionChannel(channel(5), guildId, channelId)
  assert.doesNotThrow(() => h.assertChannelTypeConversionManagement(before, after, 5))
  assert.throws(() => h.assertChannelTypeConversionManagement(before, after))
  assert.throws(() => h.assertChannelTypeConversionManagement(before, after, 2 as never))
  for (const field of ["parent_id", "position", "name", "permission_overwrites", "unknown"]) {
    const changed: any = channel(5)
    changed[field] = field === "position"
      ? 9
      : field === "permission_overwrites"
      ? [{ id: guildId, type: 0, allow: "1024", deny: "0" }]
      : field === "unknown"
      ? { secret: "changed" }
      : "999"
    assert.throws(() =>
      h.assertChannelTypeConversionManagement(
        before,
        h.snapshotChannelTypeConversionChannel(changed, guildId, channelId),
        5,
      )
    )
  }
  assert.equal(callbacks, 0)
})

test("conversion thread snapshots preserve management and discard member and named volatility", async () => {
  const h = await helper(),
    before = h.snapshotChannelTypeConversionThread(thread(), {
      guildId,
      channelId,
      threadId: "300",
    })
  assert.equal(before.raw.member, undefined)
  assert.equal(before.raw.message_count, undefined)
  assert.equal(before.discardedMemberObserved, true)
  const changed = thread()
  changed.message_count = 9
  changed.member = { user_id: "999" }
  changed.thread_metadata.archive_timestamp = null
  assert.doesNotThrow(() =>
    h.assertChannelTypeConversionThreadPreserved(
      before,
      h.snapshotChannelTypeConversionThread(changed, { guildId, channelId, threadId: "300" }),
    )
  )
  for (
    const data of [
      { ...thread(), type: 10 },
      { ...thread(), parent_id: "999" },
      { ...thread(), name: "changed" },
      { ...thread(), unknown: { private: "changed" } },
      { ...thread(), thread_metadata: { ...thread().thread_metadata, locked: true } },
    ]
  ) {
    assert.throws(() =>
      h.assertChannelTypeConversionThreadPreserved(
        before,
        h.snapshotChannelTypeConversionThread(data, { guildId, channelId, threadId: "300" }),
      )
    )
  }
})

test("conversion thread family proof is bounded and preserves known IDs through public family change", async () => {
  const h = await helper(),
    before = h.snapshotChannelTypeConversionThreads({
      active: envelope([thread()]),
      publicArchived: envelope(),
      privateArchived: envelope(),
    }, { guildId, channelId, sourceType: 0 })
  assert.deepEqual(before.byId.map((row) => row.id), ["300"])
  assert.equal(before.privateArchived.state, "observed")
  const after = h.snapshotChannelTypeConversionThreads({
    active: envelope(),
    publicArchived: envelope(),
  }, { guildId, channelId, sourceType: 5 })
  assert.equal(after.privateArchived.state, "unobserved")
  assert.doesNotThrow(() =>
    h.assertChannelTypeConversionThreadUnion(before, [before.byId[0]!], after)
  )
  assert.throws(() => h.assertChannelTypeConversionThreadUnion(before, [], after))
  const unexpected = h.snapshotChannelTypeConversionThreads({
    active: envelope([thread("301", 10)]),
    publicArchived: envelope(),
  }, { guildId, channelId, sourceType: 5 })
  assert.throws(() => h.assertChannelTypeConversionThreadUnion(before, before.byId, unexpected))
  for (
    const input of [
      {
        active: envelope(),
        publicArchived: { ...envelope(), has_more: true },
        privateArchived: envelope(),
      },
      { active: envelope(), publicArchived: envelope(), privateArchived: null },
      {
        active: envelope(),
        publicArchived: envelope(
          Array.from(
            { length: 101 },
            (_, i) => ({
              ...thread(String(300 + i)),
              thread_metadata: { ...thread().thread_metadata, archived: true },
            }),
          ),
        ),
        privateArchived: envelope(),
      },
    ]
  ) {
    assert.throws(() =>
      h.snapshotChannelTypeConversionThreads(input, { guildId, channelId, sourceType: 0 })
    )
  }
  assert.throws(() =>
    h.snapshotChannelTypeConversionThreads({
      active: envelope(),
      publicArchived: envelope(),
      privateArchived: envelope(),
    }, { guildId, channelId, sourceType: 5 })
  )
})

test("conversion webhooks retain only exact selected tuple with null omitted provenance", async () => {
  const h = await helper(),
    raw = [{
      id: "600",
      type: 1,
      guild_id: guildId,
      channel_id: channelId,
      application_id: null,
      token: "private-token",
      name: "private",
      avatar: "hash",
      user: { name: "private" },
    }, { id: "601", type: 3, channel_id: null, application_id: "700" }],
    rows = h.projectChannelTypeConversionWebhooks(raw, guildId, channelId)
  assert.equal(rows[1]!.guildObserved, false)
  assert.equal(rows[1]!.channelObserved, true)
  assert.doesNotMatch(JSON.stringify(rows), /private|token|avatar|hash/)
  assert.doesNotThrow(() =>
    h.assertChannelTypeConversionWebhooks(
      rows,
      h.projectChannelTypeConversionWebhooks(
        [{ ...raw[0], token: "different" }, raw[1]],
        guildId,
        channelId,
      ),
    )
  )
  for (
    const changed of [[{ ...raw[0], guild_id: "999" }], [{ ...raw[0], type: 4 }], [raw[0], raw[0]]]
  ) assert.throws(() => h.projectChannelTypeConversionWebhooks(changed, guildId, channelId))
  assert.throws(() =>
    h.assertChannelTypeConversionWebhooks(
      rows,
      h.projectChannelTypeConversionWebhooks(
        [raw[0], { ...raw[1], guild_id: null }],
        guildId,
        channelId,
      ),
    )
  )
})

test("conversion sticky watch pure LAST and final optional proof capture", async () => {
  const h = await helper(),
    s = source(),
    watch = new h.ChannelTypeConversionWatch(s.api, layout(), { channelId, targetType: 5 }, 20)
  watch.arm()
  const reads = s.reads
  watch.assertBeforeDispatch()
  assert.equal(s.reads, reads)
  s.emit(converted())
  await watch.wait()
  watch.assertCurrent(converted())
  const wrong = converted()
  wrong.channels = wrong.channels.map((row) =>
    row.channelId === channelId ? { ...row, position: 9 } : row
  )
  s.readHook = () => {
    wrong.channels = wrong.channels.map((row) =>
      row.channelId === channelId ? { ...row, position: 4 } : row
    )
  }
  assert.throws(() => watch.assertCurrent(wrong))
  watch.close()
  watch.close()
  assert.equal(s.listeners, 0)
  for (const kind of ["gap", "same-revision", "position", "unavailable", "revert"]) {
    const t = source(),
      other = new h.ChannelTypeConversionWatch(t.api, layout(), { channelId, targetType: 5 }, 5)
    other.arm()
    const bad = converted(kind === "gap" ? 7 : kind === "same-revision" ? 5 : 6)
    if (kind === "position") {
      bad.channels = bad.channels.map((row) =>
        row.channelId === channelId ? { ...row, position: 8 } : row
      )
    }
    if (kind === "unavailable") {
      bad.complete = false
      bad.state = "unavailable"
      bad.reason = "guild-unavailable"
    }
    t.emit(bad)
    if (kind === "revert") t.emit({ ...layout(), revision: 7 })
    await assert.rejects(other.wait())
    other.close()
  }
})

test("conversion evidence collector confines provider failures and opaque topology", async () => {
  const h = await helper(), s = source()
  let callbacks = 0
  for (
    const thrown of [
      new Error("private"),
      new Proxy({}, {
        get() {
          callbacks++
          return "private"
        },
        getPrototypeOf() {
          callbacks++
          return null
        },
      }),
    ]
  ) {
    await assert.rejects(
      h.collectChannelTypeConversionEvidence(guildId, s.api, async () => {
        throw thrown
      }),
      (error) => {
        assert.equal((error as any).reasonCode, "layout")
        assert.doesNotMatch(String(error), /private/)
        return true
      },
    )
  }
  assert.equal(callbacks, 0)
  const evidence = await h.collectChannelTypeConversionEvidence(
    guildId,
    s.api,
    async () => [channel()],
  )
  assert.equal(evidence.view.obfuscatedChannelCount, 1)
  assert.equal(evidence.channels.length, 1)
})

test("conversion dependency snapshots use per-response budgets and reject forged aggregate evidence", async () => {
  const h = await helper(),
    padding = "x".repeat(4_300_000),
    a = { ...thread("300"), unknown: padding },
    b = {
      ...thread("301"),
      unknown: padding,
      thread_metadata: { ...thread().thread_metadata, archived: true },
    }
  const evidence = h.snapshotChannelTypeConversionThreads({
    active: envelope([a]),
    publicArchived: envelope([b]),
    privateArchived: envelope(),
  }, { guildId, channelId, sourceType: 0 })
  assert.equal(evidence.byId.length, 2)
  assert.doesNotThrow(() =>
    h.assertChannelTypeConversionThreadUnion(evidence, evidence.byId, evidence)
  )
  assert.throws(() =>
    h.assertChannelTypeConversionThreadUnion({ ...evidence, byId: [] }, [], {
      ...evidence,
      byId: [],
    })
  )
  const duplicate = { ...evidence, byId: [evidence.byId[0]!, evidence.byId[0]!] }
  assert.throws(() =>
    h.assertChannelTypeConversionThreadUnion(duplicate, duplicate.byId, duplicate)
  )
})

test("conversion dependency union binds empty evidence to exact guild and channel", async () => {
  const h = await helper(),
    input = { active: envelope(), publicArchived: envelope(), privateArchived: envelope() },
    before = h.snapshotChannelTypeConversionThreads(input, { guildId, channelId, sourceType: 0 }),
    foreign = h.snapshotChannelTypeConversionThreads(input, {
      guildId: "999",
      channelId: "998",
      sourceType: 0,
    })
  assert.throws(() => h.assertChannelTypeConversionThreadUnion(before, [], foreign))
})

test("conversion dependency raw boundaries refuse accessor Proxy sparse malformed and partial evidence", async () => {
  const h = await helper()
  let callbacks = 0
  const evil = new Proxy({}, {
    ownKeys() {
      callbacks++
      return []
    },
    get() {
      callbacks++
      return "private"
    },
    getPrototypeOf() {
      callbacks++
      return null
    },
  })
  const getter = Object.defineProperty(envelope(), "threads", {
    enumerable: true,
    get() {
      callbacks++
      return []
    },
  })
  for (
    const active of [evil, getter, { threads: [,], members: [], has_more: false }, {
      threads: [],
      members: null,
      has_more: false,
    }, { ...envelope(), first_messages: [{ content: "private" }] }]
  ) {
    assert.throws(() =>
      h.snapshotChannelTypeConversionThreads({
        active,
        publicArchived: envelope(),
        privateArchived: envelope(),
      }, { guildId, channelId, sourceType: 0 })
    )
  }
  for (
    const raw of [
      { ...thread(), type: 99 },
      { ...thread(), owner_id: "01" },
      { ...thread(), flags: 1 << 17 },
      { ...thread(), member: null },
      { ...thread(), thread_metadata: { ...thread().thread_metadata, locked: 0 } },
      { ...thread(), thread_metadata: { ...thread().thread_metadata, auto_archive_duration: 0 } },
      { ...thread(), guild_id: "999" },
    ]
  ) {
    assert.throws(() =>
      h.snapshotChannelTypeConversionThread(raw, { guildId, channelId, threadId: "300" })
    )
  }
  const before = h.snapshotChannelTypeConversionThreads({
    active: envelope([thread()]),
    publicArchived: envelope(),
    privateArchived: envelope(),
  }, { guildId, channelId, sourceType: 0 })
  for (
    const forged of [{ ...before, coverage: { ...before.coverage, atomic: true } }, {
      ...before,
      privateArchived: { state: "unobserved", reason: "announcement-source" },
    }, { ...before, byId: [{ ...before.byId[0], unknownFieldCount: 0 }] }]
  ) {
    assert.throws(() =>
      h.assertChannelTypeConversionThreadUnion(forged as never, before.byId, before)
    )
  }
  assert.throws(() => h.projectChannelTypeConversionWebhooks([evil], guildId, channelId))
  const rows = h.projectChannelTypeConversionWebhooks(
    [{ id: "600", type: 2, guild_id: null, channel_id: channelId }],
    guildId,
    channelId,
  )
  assert.throws(() =>
    h.validateChannelTypeConversionWebhooks(
      [{ ...rows[0], guildObserved: false, guildId: "999" }],
      guildId,
      channelId,
    )
  )
  assert.throws(() =>
    h.validateChannelTypeConversionWebhooks([{ ...rows[0], secret: "private" }], guildId, channelId)
  )
  assert.equal(callbacks, 0)
})

test("conversion dependency row and total-union bounds are exact and never truncated", async () => {
  const h = await helper(),
    archived = (id: string, type: number) => ({
      ...thread(id, type),
      thread_metadata: { ...thread().thread_metadata, archived: true },
    })
  const publicRows = Array.from({ length: 100 }, (_, i) => archived(String(300 + i), 11)),
    privateRows = Array.from({ length: 100 }, (_, i) => archived(String(500 + i), 12)),
    active = Array.from({ length: 800 }, (_, i) => thread(String(1000 + i)))
  const evidence = h.snapshotChannelTypeConversionThreads({
    active: envelope(active),
    publicArchived: envelope(publicRows),
    privateArchived: envelope(privateRows),
  }, { guildId, channelId, sourceType: 0 })
  assert.equal(evidence.byId.length, 1000)
  assert.throws(() =>
    h.snapshotChannelTypeConversionThreads({
      active: envelope([...active, thread("3000")]),
      publicArchived: envelope(publicRows),
      privateArchived: envelope(privateRows),
    }, { guildId, channelId, sourceType: 0 })
  )
  const rows = Array.from(
    { length: 15 },
    (_, i) => ({ id: String(600 + i), type: 1, guild_id: guildId, channel_id: channelId }),
  )
  assert.equal(h.projectChannelTypeConversionWebhooks(rows, guildId, channelId).length, 15)
  assert.throws(() =>
    h.projectChannelTypeConversionWebhooks([...rows, { ...rows[0], id: "900" }], guildId, channelId)
  )
})

test("conversion watch captures reentrancy unarmed updates timeout cancellation and cleanup without private errors", async () => {
  const h = await helper(), s = source()
  s.readHook = () => {
    s.readHook = null
    s.emit(converted())
  }
  assert.throws(() =>
    new h.ChannelTypeConversionWatch(s.api, layout(), { channelId, targetType: 5 }, 5)
  )
  assert.equal(s.listeners, 0)
  const t = source(),
    unarmed = new h.ChannelTypeConversionWatch(t.api, layout(), { channelId, targetType: 5 }, 5)
  t.emit(converted())
  await assert.rejects(unarmed.wait())
  unarmed.close()
  const u = source(),
    timeout = new h.ChannelTypeConversionWatch(u.api, layout(), { channelId, targetType: 5 }, 5)
  timeout.arm()
  await assert.rejects(timeout.wait(), (error) => (error as any).reasonCode === "timeout")
  timeout.close()
  const v = source(),
    cancelled = new h.ChannelTypeConversionWatch(v.api, layout(), { channelId, targetType: 5 }, 10)
  cancelled.arm()
  const controller = new AbortController(), pending = cancelled.wait(controller.signal)
  controller.abort(new Error("private"))
  await assert.rejects(pending, (error) => {
    assert.equal((error as any).reasonCode, "cancelled")
    assert.doesNotMatch(String(error), /private/)
    return true
  })
  v.emit(converted())
  await assert.rejects(cancelled.wait())
  cancelled.close()
  const w = source(),
    close = new h.ChannelTypeConversionWatch(
      {
        ...w.api,
        subscribeChannelLayouts() {
          return () => {
            throw new Error("private cleanup")
          }
        },
      },
      layout(),
      { channelId, targetType: 5 },
      5,
    )
  assert.throws(() => close.close(), (error) => {
    assert.equal((error as any).reasonCode, "cleanup")
    assert.doesNotMatch(String(error), /private/)
    return true
  })
  assert.doesNotThrow(() => close.close())
})

test("conversion limits and options inherit reviewed closed native capture with fixed domain errors", async () => {
  const h = await helper(), limit = h.CHANNEL_TYPE_CONVERSION_LIMITS
  let callbacks = 0
  assert.equal(
    h.captureChannelTypeConversionData({ x: "a".repeat(limit.bytes - 8) }).x.length,
    limit.bytes - 8,
  )
  assert.throws(() => h.captureChannelTypeConversionData({ x: "a".repeat(limit.bytes - 7) }))
  const controller = new AbortController(),
    options = h.captureChannelTypeConversionRequestOptions({ signal: controller.signal })
  assert.equal(Object.isFrozen(options), true)
  assert.notEqual(options.signal, controller.signal)
  controller.abort()
  assert.equal(options.signal!.aborted, true)
  for (
    const value of [
      Object.defineProperty({}, "signal", {
        enumerable: true,
        get() {
          callbacks++
          return controller.signal
        },
      }),
      new Proxy({}, {
        ownKeys() {
          callbacks++
          return []
        },
      }),
    ]
  ) {
    assert.throws(
      () => h.captureChannelTypeConversionRequestOptions(value as never),
      (error) => (error as any).reasonCode === "cancelled",
    )
  }
  for (
    const fn of [
      () => h.captureChannelTypeConversionData({ x: undefined }),
      () => h.canonicalChannelTypeConversionId("01"),
      () => h.canonicalChannelTypeConversionType(2),
    ]
  ) {
    assert.throws(fn, (error) => {
      assert.equal((error as Error).cause, undefined)
      assert.equal((error as Error).name, "ChannelTypeConversionEvidenceError")
      return true
    })
  }
  assert.equal(callbacks, 0)
})

test("conversion direct type normalizer rejects negative zero and coercion without callbacks", async () => {
  const h = await helper()
  let callbacks = 0
  for (
    const value of [
      -0,
      2,
      4,
      13,
      15,
      16,
      "0",
      null,
      undefined,
      {
        valueOf() {
          callbacks++
          return 0
        },
      },
      new Proxy({}, {
        get() {
          callbacks++
          return 0
        },
      }),
    ]
  ) assert.throws(() => h.canonicalChannelTypeConversionType(value))
  assert.equal(h.canonicalChannelTypeConversionType(0), 0)
  assert.equal(h.canonicalChannelTypeConversionType(5), 5)
  assert.equal(callbacks, 0)
})

test("conversion thread capacity diagnostics distinguish proven limits from malformed evidence", async () => {
  const h = await helper()
  const expected = { guildId, channelId, sourceType: 0 as const }
  const archived = (id: string) => ({
    ...thread(id),
    thread_metadata: { ...thread().thread_metadata, archived: true },
  })
  const reason = (code: string) => (error: unknown) => {
    assert.equal((error as Error).name, "ChannelTypeConversionEvidenceError")
    assert.equal((error as any).reasonCode, code)
    assert.equal((error as Error).cause, undefined)
    return true
  }
  for (
    const publicArchived of [
      { ...envelope(), has_more: true },
      envelope(Array.from({ length: 101 }, (_, i) => archived(String(300 + i)))),
    ]
  ) {
    assert.throws(() =>
      h.snapshotChannelTypeConversionThreads({
        active: envelope(),
        publicArchived,
        privateArchived: envelope(),
      }, expected), reason("thread-capacity"))
  }
  assert.throws(
    () =>
      h.snapshotChannelTypeConversionThreads({
        active: envelope(Array.from({ length: 1000 }, (_, i) => thread(String(1000 + i)))),
        publicArchived: envelope([archived("300")]),
        privateArchived: envelope(),
      }, expected),
    reason("thread-capacity"),
  )
  for (
    const publicArchived of [
      { threads: null, members: [], has_more: true },
      { threads: [], has_more: true },
      { ...envelope(), has_more: "true" },
      envelope(Array.from({ length: 101 }, () => archived("300"))),
      envelope(Array.from({ length: 101 }, (_, i) => ({ ...archived(String(300 + i)), type: 99 }))),
    ]
  ) {
    assert.throws(() =>
      h.snapshotChannelTypeConversionThreads({
        active: envelope(),
        publicArchived,
        privateArchived: envelope(),
      }, expected), reason("threads"))
  }
})
